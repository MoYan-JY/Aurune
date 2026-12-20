// SPDX-License-Identifier: GPL-3.0-only
import { readModularSource } from '../helpers/read-module-tree';

import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  APP_SEMVER,
  DEFAULT_UPDATE_SETTINGS,
  type Track,
  type UpdateAppPatchArtifact,
  type UpdateChannelRelease,
} from '@meloharbor/shared';
import {
  DB_APP_VERSION_KV_KEY,
  LibraryDatabase,
  ensurePreUpgradeDbSnapshot,
} from '@meloharbor/library';
import {
  buildAppPatchSwapScript,
  buildPendingRecoveryScript,
  buildPortableZipSwapScript,
} from '../../apps/desktop/src/updater-install.js';
import {
  dismissPendingTransaction,
  executeTransactionRecovery,
  parseRestoreJournal,
  readTextAutoEncoding,
  resolveWindowsUserDataDir,
  scanPendingUpdateTransactions,
} from '../../apps/desktop/src/updater-recovery.js';
import { MeloUpdaterController, selectBestDeliveryForFlavor } from '../../apps/desktop/src/updater.js';
import { parseAndValidateManifest } from '../../apps/desktop/src/updater-verify.js';
import { assertAndroidContinuityPrerequisites } from '../../scripts/build-android-release.mjs';

const REPO_ROOT = path.resolve(__dirname, '..', '..');

function sha256(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeTrack(id: string, title: string, filePath: string, fav = false): Track {
  return {
    trackId: id,
    source: 'local',
    nativeId: id,
    filePath,
    contentFingerprint: `fp-${id}`,
    title,
    artist: '测试歌手',
    album: '升级验收专辑',
    discNumber: 1,
    trackNumber: 1,
    durationMs: 215000,
    audioSpec: { codec: 'FLAC', sampleRate: 44100, bitDepth: 16, channels: 2, lossless: true },
    coverCacheKey: 'cover-demo.jpg',
    lyricRef: null,
    playability: 'playable',
    playabilityReason: null,
    isFavorite: fav,
    addedAt: '2026-12-01T00:00:00.000Z',
  };
}

describe('M32 P0 Upgrade Continuity, Failure Recovery & Release Feed Gates', () => {
  for (const delta of [false, true]) {
    for (const fault of [false, true]) {
      it.runIf(process.platform === 'win32')(
        `Windows ${delta ? 'delta' : 'full'} ${fault ? 'rollback' : 'commit'} preserves library, personal media & zero-write on unchanged files`,
        () => {
          const root = makeTempDir('Aurune 验收 ');
          const targetDir = path.join(root, '测试 old 目录');
          const cleanupTempDir = path.join(root, 'meloharbor-patch-stage-1001');
          const src = path.join(cleanupTempDir, 'new');
          const changedFiles = ['resources/renderer/a.js', 'resources/renderer/b.js', 'resources/renderer/unchanged.js'];
          const removed = 'resources/renderer/old.js';
          const put = (base: string, file: string, value: string) => {
            const f = path.join(base, file);
            fs.mkdirSync(path.dirname(f), { recursive: true });
            fs.writeFileSync(f, value, 'utf8');
            return f;
          };
          try {
            put(src, changedFiles[0], 'new-a');
            put(src, changedFiles[1], 'new-b');
            put(src, changedFiles[2], 'same-content');

            put(targetDir, changedFiles[0], 'original-a');
            const unchangedTarget = put(targetDir, changedFiles[2], 'same-content');
            const oldStamp = new Date('2024-01-01T00:00:00.000Z');
            fs.utimesSync(unchangedTarget, oldStamp, oldStamp);
            const mtimeBefore = fs.statSync(unchangedTarget).mtimeMs;

            put(targetDir, removed, 'original-old');
            put(targetDir, 'meloharbor.db', 'user-db-bytes');
            put(targetDir, '音乐/我的歌.flac', 'personal-flac');
            put(targetDir, '背景/自定义循环.mp4', 'personal-mp4');

            const common = {
              oldPid: 2147483646,
              targetDir,
              oldVersion: '3.3.1-beta.0',
              targetVersion: '3.3.4-beta.0',
              cleanupTempDir,
              readyTimeoutSteps: 4,
            };
            const script = delta
              ? buildAppPatchSwapScript({
                  ...common,
                  stagedRootDir: src,
                  backupDir: path.join(cleanupTempDir, 'backup'),
                  exePath: path.join(targetDir, 'Aurune.exe'),
                  changedFiles,
                  obsoleteFiles: [removed],
                })
              : buildPortableZipSwapScript({
                  ...common,
                  extractedRootDir: src,
                  exeName: 'Aurune.exe',
                  bakExePath: path.join(root, 'old.bak'),
                });
            const ps = script.replace(
              /^\s*\$child = Start-Process .+$/m,
              fault
                ? "\n throw 'simulated launch failure'"
                : "\n $child = [PSCustomObject]@{HasExited=$false; Id=999999}; [IO.File]::WriteAllText($ready,'{\"ready\":true}')"
            );
            const scriptPath = path.join(root, 'transaction.ps1');
            fs.writeFileSync(scriptPath, '\uFEFF' + ps);
            const result = spawnSync(
              'powershell.exe',
              [
                '-NoProfile',
                '-NonInteractive',
                '-Command',
                ps.replaceAll('$MyInvocation.MyCommand.Path', "'" + scriptPath.replaceAll("'", "''") + "'"),
              ],
              { encoding: 'utf8', timeout: 30000 }
            );
            const failure = path.join(cleanupTempDir, 'failure.txt');
            const failDetail = fs.existsSync(failure) ? readTextAutoEncoding(failure) : '';
            expect(result.status, result.stderr + failDetail).toBe(fault ? 1 : 0);
            if (fault) {
              expect(failDetail).toContain('simulated launch failure');
            }
            // Personal files & DB NEVER touched
            expect(fs.readFileSync(path.join(targetDir, 'meloharbor.db'), 'utf8')).toBe('user-db-bytes');
            expect(fs.readFileSync(path.join(targetDir, '音乐/我的歌.flac'), 'utf8')).toBe('personal-flac');
            expect(fs.readFileSync(path.join(targetDir, '背景/自定义循环.mp4'), 'utf8')).toBe('personal-mp4');
            // Unchanged file strictly ZERO write (identical mtime!)
            expect(fs.statSync(unchangedTarget).mtimeMs).toBe(mtimeBefore);
            expect(fs.readFileSync(unchangedTarget, 'utf8')).toBe('same-content');
            // Changed / created / obsolete assertions
            expect(fs.readFileSync(path.join(targetDir, changedFiles[0]), 'utf8')).toBe(fault ? 'original-a' : 'new-a');
            expect(fs.existsSync(path.join(targetDir, changedFiles[1]))).toBe(!fault);
            expect(fs.existsSync(path.join(targetDir, removed))).toBe(fault || !delta);
          } finally {
            fs.rmSync(root, { recursive: true, force: true });
          }
        },
        40000
      );
    }
  }

  it.runIf(process.platform === 'win32')(
    'Timeout while child stays alive (white screen / no renderer.ready) exits 2 without killing child, discovers pending recovery, blocks overwrite while running, then recovers & verifies once stopped',
    async () => {
      const root = makeTempDir('Aurune 超时恢复 ');
      const targetDir = path.join(root, '安装 目录');
      const recoveryRoot = path.join(root, 'update-recovery');
      const txDir = path.join(recoveryRoot, 'meloharbor-patch-stage-2002');
      const src = path.join(txDir, 'extracted');
      const backupDir = path.join(txDir, 'backup');
      let sleeper: ReturnType<typeof spawn> | null = null;
      try {
        fs.mkdirSync(path.join(targetDir, 'resources', 'renderer'), { recursive: true });
        fs.mkdirSync(path.join(src, 'resources', 'renderer'), { recursive: true });
        fs.writeFileSync(path.join(targetDir, 'Aurune.exe'), 'old-exe-v331', 'utf8');
        fs.writeFileSync(path.join(targetDir, 'resources', 'renderer', 'index.js'), 'old-renderer-v331', 'utf8');
        fs.writeFileSync(path.join(targetDir, '个人歌单笔记.txt'), 'keep-me-intact', 'utf8');
        fs.writeFileSync(path.join(src, 'resources', 'renderer', 'index.js'), 'broken-whitescreen-v332', 'utf8');
        fs.writeFileSync(path.join(src, 'resources', 'renderer', 'extra.js'), 'new-extra-v332', 'utf8');

        // Spawn a real live child process that never writes renderer.ready (simulating white screen after load)
        sleeper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { windowsHide: true });
        const livePid = sleeper.pid!;

        const script = buildAppPatchSwapScript({
          oldPid: 2147483646,
          targetDir,
          stagedRootDir: src,
          backupDir,
          exePath: path.join(targetDir, 'Aurune.exe'),
          changedFiles: ['resources/renderer/index.js', 'resources/renderer/extra.js'],
          obsoleteFiles: [],
          oldVersion: '3.3.1-beta.0',
          targetVersion: '3.3.4-beta.0',
          cleanupTempDir: txDir,
          readyTimeoutSteps: 3,
        });
        const ps = script.replace(
          /^\s*\$child = Start-Process .+$/m,
          `\n $child = Get-Process -Id ${livePid}`
        );
        const scriptPath = path.join(root, 'timeout-tx.ps1');
        fs.writeFileSync(scriptPath, '\uFEFF' + ps);
        const result = spawnSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            ps.replaceAll('$MyInvocation.MyCommand.Path', "'" + scriptPath.replaceAll("'", "''") + "'"),
          ],
          { encoding: 'utf8', timeout: 30000 }
        );

        // Exit code MUST be 2, running child MUST NOT be killed, failure.txt + restore.jsonl + tx-meta.json preserved!
        expect(result.status).toBe(2);
        expect(sleeper.exitCode).toBeNull();
        expect(readTextAutoEncoding(path.join(txDir, 'failure.txt'))).toContain('Startup unconfirmed');
        const journal = parseRestoreJournal(path.join(txDir, 'restore.jsonl'));
        expect(journal).toHaveLength(2);
        expect(journal[0].backupSha256).toBe(sha256('old-renderer-v331'));

        // Next startup scan discovers unfinished transaction and detects live child process!
        const pendingWhileAlive = scanPendingUpdateTransactions(recoveryRoot);
        expect(pendingWhileAlive).toHaveLength(1);
        expect(pendingWhileAlive[0].state).toBe('timeout_running');
        expect(pendingWhileAlive[0].childPid).toBe(livePid);
        expect(pendingWhileAlive[0].processStillRunning).toBe(true);

        // Refuses to overwrite while new process is still running!
        const blocked = executeTransactionRecovery(txDir);
        expect(blocked.ok).toBe(false);
        expect(blocked.blockedByRunningProcess).toBe(true);
        expect(fs.readFileSync(path.join(targetDir, 'resources', 'renderer', 'index.js'), 'utf8')).toBe(
          'broken-whitescreen-v332'
        );

        // Stop simulated hung process -> recovery now succeeds, restores old files, removes new files, verifies SHA-256!
        sleeper.kill();
        await new Promise((r) => sleeper?.once('exit', r));
        sleeper = null;

        const recovered = executeTransactionRecovery(txDir);
        expect(recovered.ok).toBe(true);
        expect(recovered.restoredCount).toBe(1);
        expect(recovered.deletedCount).toBe(1);
        expect(recovered.verifiedCount).toBe(2);
        expect(fs.readFileSync(path.join(targetDir, 'resources', 'renderer', 'index.js'), 'utf8')).toBe(
          'old-renderer-v331'
        );
        expect(fs.existsSync(path.join(targetDir, 'resources', 'renderer', 'extra.js'))).toBe(false);
        expect(fs.readFileSync(path.join(targetDir, '个人歌单笔记.txt'), 'utf8')).toBe('keep-me-intact');
        // No longer pending after verified recovery
        expect(scanPendingUpdateTransactions(recoveryRoot)).toHaveLength(0);
      } finally {
        if (sleeper && sleeper.exitCode === null) sleeper.kill();
        fs.rmSync(root, { recursive: true, force: true });
      }
    },
    40000
  );

  it.runIf(process.platform === 'win32')(
    'Mid-replace power loss & interrupted recovery are repeatable (idempotent) and verify SQLite quick_check + PowerShell self-recovery script',
    () => {
      const root = makeTempDir('Aurune 断电恢复 ');
      const targetDir = path.join(root, '绿色 便携版');
      const recoveryRoot = path.join(root, 'update-recovery');
      const txDir = path.join(recoveryRoot, 'meloharbor-zip-stage-3003');
      const backupDir = path.join(txDir, 'backup');
      const dbPath = path.join(root, 'userData', 'meloharbor.db');
      try {
        // Seed valid SQLite library DB for post-recovery verification
        const lib = new LibraryDatabase(dbPath);
        lib.upsertTrack(makeTrack('t-power-1', '同名曲', path.join(root, '音乐', '同名曲.flac'), true));
        lib.close();

        fs.mkdirSync(path.join(targetDir, 'resources', 'renderer'), { recursive: true });
        fs.mkdirSync(path.join(backupDir, 'resources', 'renderer'), { recursive: true });
        fs.writeFileSync(path.join(targetDir, 'Aurune.exe'), 'new-partial-exe', 'utf8');
        fs.writeFileSync(path.join(backupDir, 'Aurune.exe'), 'old-good-exe', 'utf8');
        fs.writeFileSync(path.join(targetDir, 'resources', 'renderer', 'app.js'), 'new-partial-app', 'utf8');
        fs.writeFileSync(path.join(backupDir, 'resources', 'renderer', 'app.js'), 'old-good-app', 'utf8');
        fs.writeFileSync(path.join(targetDir, 'resources', 'renderer', 'brandnew.js'), 'half-written', 'utf8');
        fs.writeFileSync(path.join(targetDir, '非程序个人文件.mp4'), 'my-video-bytes', 'utf8');

        // Simulate power dying mid-apply with a truncated trailing JSON line
        fs.writeFileSync(
          path.join(txDir, 'tx-meta.json'),
          JSON.stringify({
            schemaVersion: 1,
            txId: 'meloharbor-zip-stage-3003',
            mode: 'full_zip',
            targetDir,
            backupDir,
            exePath: path.join(targetDir, 'Aurune.exe'),
            oldVersion: '3.3.1-beta.0',
            targetVersion: '3.3.4-beta.0',
            createdAt: new Date().toISOString(),
            state: 'applying',
            childPid: null,
          }),
          'utf8'
        );
        fs.writeFileSync(
          path.join(txDir, 'restore.jsonl'),
          [
            JSON.stringify({ path: 'Aurune.exe', existed: true, root: targetDir, backupSha256: sha256('old-good-exe') }),
            JSON.stringify({
              path: 'resources/renderer/app.js',
              existed: true,
              root: targetDir,
              backupSha256: sha256('old-good-app'),
            }),
            JSON.stringify({ path: 'resources/renderer/brandnew.js', existed: false, root: targetDir, backupSha256: null }),
            '{"path":"truncated-power-loss',
          ].join('\n'),
          'utf8'
        );

        // Attempt 1: interrupted halfway by simulated lock on Aurune.exe -> keeps state failed_rollback & backup intact
        const firstTry = executeTransactionRecovery(txDir, {
          checkLiveProcess: () => false,
          verifyLibraryDbPath: dbPath,
          faultOnRelPath: 'Aurune.exe',
        });
        expect(firstTry.ok).toBe(false);
        expect(firstTry.failedPaths).toEqual(['Aurune.exe']);
        expect(scanPendingUpdateTransactions(recoveryRoot, { checkLiveProcess: () => false })).toHaveLength(1);

        // Attempt 2: repeatable retry completes remaining file cleanly and passes SHA-256 + SQLite quick_check!
        const secondTry = executeTransactionRecovery(txDir, {
          checkLiveProcess: () => false,
          verifyLibraryDbPath: dbPath,
        });
        expect(secondTry.ok).toBe(true);
        expect(secondTry.dbQuickCheck).toBe('ok');
        expect(fs.readFileSync(path.join(targetDir, 'Aurune.exe'), 'utf8')).toBe('old-good-exe');
        expect(fs.readFileSync(path.join(targetDir, 'resources', 'renderer', 'app.js'), 'utf8')).toBe('old-good-app');
        expect(fs.existsSync(path.join(targetDir, 'resources', 'renderer', 'brandnew.js'))).toBe(false);
        expect(fs.readFileSync(path.join(targetDir, '非程序个人文件.mp4'), 'utf8')).toBe('my-video-bytes');

        // Also exercise detached PowerShell self-recovery script end-to-end
        fs.writeFileSync(path.join(targetDir, 'Aurune.exe'), 'corrupt-again', 'utf8');
        const psRec = buildPendingRecoveryScript({
          oldPid: 2147483646,
          txDir,
          targetDir,
          backupDir,
          exePath: path.join(targetDir, 'Aurune.exe'),
        }).replace('Start-Process -FilePath $exePath', "Write-Output 'relaunch_skipped'");
        const psPath = path.join(root, 'recover.ps1');
        fs.writeFileSync(psPath, '\uFEFF' + psRec);
        const recRun = spawnSync(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', psRec.replaceAll('$MyInvocation.MyCommand.Path', "'" + psPath.replaceAll("'", "''") + "'")],
          { encoding: 'utf8', timeout: 30000 }
        );
        expect(recRun.status, recRun.stderr).toBe(0);
        expect(fs.readFileSync(path.join(targetDir, 'Aurune.exe'), 'utf8')).toBe('old-good-exe');
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    },
    40000
  );

  it('SQLite pre-upgrade snapshot handles unflushed WAL (missing -shm), restores cleanly to isolated dir, and NEVER falsely triggers on brand-new 3.3.2 2nd launch', () => {
    const root = makeTempDir('Aurune WAL 快照 ');
    try {
      // 1. Fresh install 3.3.2: 1st launch creates DB + stamps APP_SEMVER; 2nd launch MUST NOT create aurune-before-3.3.4.db!
      const freshDir = path.join(root, '新装 目录');
      const freshDbPath = path.join(freshDir, 'meloharbor.db');
      const launch1Snap = ensurePreUpgradeDbSnapshot({
        userDataDir: freshDir,
        dbPath: freshDbPath,
        currentSemVer: APP_SEMVER,
        snapshotFileName: 'aurune-before-3.3.4.db',
      });
      expect(launch1Snap.created).toBe(false);
      expect(launch1Snap.skippedReason).toBe('fresh_install');

      const freshDb = new LibraryDatabase(freshDbPath);
      freshDb.setKv(DB_APP_VERSION_KV_KEY, APP_SEMVER);
      freshDb.upsertTrack(makeTrack('fresh-1', '新装测试曲', path.join(root, 'fresh.flac')));
      freshDb.close();

      const launch2Snap = ensurePreUpgradeDbSnapshot({
        userDataDir: freshDir,
        dbPath: freshDbPath,
        currentSemVer: APP_SEMVER,
        snapshotFileName: 'aurune-before-3.3.4.db',
      });
      expect(launch2Snap.created).toBe(false);
      expect(launch2Snap.skippedReason).toBe('same_version_already_recorded');
      expect(fs.existsSync(path.join(freshDir, 'backups', 'aurune-before-3.3.4.db'))).toBe(false);

      // 2. Legacy 3.3.1 DB with duplicate-title tracks, favorites, ordered playlist, history, settings & UNFLUSHED WAL (no -shm)!
      const legacyDir = path.join(root, '旧版 3.3.1 资料');
      const legacyDbPath = path.join(legacyDir, 'meloharbor.db');
      const rawWalDir = path.join(root, '未落盘 WAL 资料');
      fs.mkdirSync(rawWalDir, { recursive: true });
      const rawWalDbPath = path.join(rawWalDir, 'meloharbor.db');
      const legacyDb = new LibraryDatabase(legacyDbPath);
      let holdReader: DatabaseSync | null = null;
      let plId = '';
      try {
        const t1 = makeTrack('dup-1', '夜曲', path.join(root, '音乐 空间', '夜曲-录音室.flac'), true);
        const t2 = makeTrack('dup-2', '夜曲', path.join(root, '音乐 空间', '夜曲-现场版.flac'), false);
        legacyDb.upsertTrack(t1);
        legacyDb.upsertTrack(t2);
        const pl = legacyDb.createPlaylist({ name: '我的中文收藏歌单', description: '顺序必须完全一致' });
        plId = pl.playlistId;
        legacyDb.addTracksToPlaylist(plId, [t2.trackId, t1.trackId]);
        legacyDb.recordPlayHistory(t1.trackId, 'vinyl_still', 92000);
        legacyDb.updateSettings({
          visual: {
            ...legacyDb.getSettings().visual,
            customBackgroundPath: path.join(root, '背景 视频', '海浪循环.mp4'),
          },
        });
        // Force active unflushed WAL transaction by keeping a reader open on a separate conn while writing, then copy db + wal ONLY!
        holdReader = new DatabaseSync(legacyDbPath);
        holdReader.exec('BEGIN');
        holdReader.prepare('SELECT count(*) FROM tracks').get();
        const t3 = makeTrack('wal-only-3', '仅在WAL里的歌', path.join(root, '音乐 空间', 'wal.flac'), true);
        legacyDb.upsertTrack(t3);
        legacyDb.addTracksToPlaylist(plId, [t3.trackId]);

        // Copy live db + -wal WITHOUT -shm into rawWalDir (simulating unclean crash before WAL checkpoint!)
        fs.copyFileSync(legacyDbPath, rawWalDbPath);
        expect(fs.existsSync(`${legacyDbPath}-wal`)).toBe(true);
        expect(fs.statSync(`${legacyDbPath}-wal`).size).toBeGreaterThan(0);
        fs.copyFileSync(`${legacyDbPath}-wal`, `${rawWalDbPath}-wal`);
      } finally {
        try { holdReader?.exec('ROLLBACK'); } catch { /* ignore */ }
        try { holdReader?.close(); } catch { /* ignore */ }
        try { legacyDb.close(); } catch { /* ignore */ }
      }

      const liveWalHashBefore = sha256(fs.readFileSync(`${rawWalDbPath}-wal`));
      const snap = ensurePreUpgradeDbSnapshot({
        userDataDir: rawWalDir,
        dbPath: rawWalDbPath,
        currentSemVer: APP_SEMVER,
        snapshotFileName: 'aurune-before-3.3.4.db',
      });
      expect(snap.created).toBe(true);
      expect(snap.usedWalStagingCopy).toBe(true);
      expect(snap.quickCheck).toBe('ok');
      // Live WAL untouched during snapshot!
      expect(sha256(fs.readFileSync(`${rawWalDbPath}-wal`))).toBe(liveWalHashBefore);

      // Copy snapshot into a completely separate isolated directory and verify ALL playlists, order, favorites, WAL track & settings!
      const restoredDir = path.join(root, '独立恢复 目录');
      fs.mkdirSync(restoredDir, { recursive: true });
      const restoredDbPath = path.join(restoredDir, 'meloharbor.db');
      fs.copyFileSync(snap.snapshotPath!, restoredDbPath);

      const restoredDb = new LibraryDatabase(restoredDbPath);
      try {
        const health = restoredDb.checkIntegrityHealth();
        expect(health.ok).toBe(true);
        expect(health.quickCheck).toBe('ok');
        expect(health.trackCount).toBe(3);
        const restoredTracks = restoredDb.listTracks().tracks;
        expect(restoredTracks.map((x) => x.trackId).sort()).toEqual(['dup-1', 'dup-2', 'wal-only-3']);
        expect(restoredTracks.find((x) => x.trackId === 'dup-1')?.isFavorite).toBe(true);
        expect(restoredTracks.find((x) => x.trackId === 'wal-only-3')?.title).toBe('仅在WAL里的歌');
        const plTracks = restoredDb.getPlaylistTracks(plId);
        expect(plTracks.map((x) => x.trackId)).toEqual(['dup-2', 'dup-1', 'wal-only-3']);
        expect(restoredDb.getSettings().visual.customBackgroundPath).toContain('海浪循环.mp4');
      } finally {
        restoredDb.close();
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('Legacy Windows userData resolver selects legacy MeloHarbor profile only when Aurune profile has no DB/vault and respects --user-data-dir', () => {
    const existing = new Set<string>([
      path.win32.join('C:\\Users\\Test\\AppData\\Roaming', 'MeloHarbor', 'meloharbor.db').toLowerCase(),
    ]);
    const existsSync = (p: string) => existing.has(p.toLowerCase());

    // Respects explicit --user-data-dir
    expect(
      resolveWindowsUserDataDir({
        appDataDir: 'C:\\Users\\Test\\AppData\\Roaming',
        currentUserData: 'D:\\Isolated\\Profile',
        argv: ['Aurune.exe', '--user-data-dir=D:\\Isolated\\Profile'],
        existsSync,
      })
    ).toBe('D:\\Isolated\\Profile');

    // Picks legacy MeloHarbor when Aurune folder is empty
    expect(
      resolveWindowsUserDataDir({
        appDataDir: 'C:\\Users\\Test\\AppData\\Roaming',
        currentUserData: 'C:\\Users\\Test\\AppData\\Roaming\\Aurune',
        argv: ['Aurune.exe'],
        existsSync,
      })
    ).toBe(path.win32.join('C:\\Users\\Test\\AppData\\Roaming', 'MeloHarbor'));

    // Keeps Aurune when Aurune already has meloharbor.db
    existing.add(path.win32.join('C:\\Users\\Test\\AppData\\Roaming', 'Aurune', 'meloharbor.db').toLowerCase());
    expect(
      resolveWindowsUserDataDir({
        appDataDir: 'C:\\Users\\Test\\AppData\\Roaming',
        currentUserData: 'C:\\Users\\Test\\AppData\\Roaming\\Aurune',
        argv: ['Aurune.exe'],
        existsSync,
      })
    ).toBe('C:\\Users\\Test\\AppData\\Roaming\\Aurune');
  });

  it('Updater enforces backup-failure abort, single-attempt full fallback on corrupt patch, .part deletion & strict delta eligibility gates', async () => {
    const root = makeTempDir('Aurune 更新门禁 ');
    const installDir = path.join(root, 'app');
    const updatesDir = path.join(root, 'updates');
    const recoveryDir = path.join(root, 'update-recovery');
    fs.mkdirSync(path.join(installDir, 'resources', 'renderer'), { recursive: true });
    fs.mkdirSync(path.join(installDir, 'resources', 'koffi', 'win32_x64'), { recursive: true });

    const koffiBytes = Buffer.from('koffi-binary-v1');
    const koffiSha = sha256(koffiBytes);
    fs.writeFileSync(path.join(installDir, 'resources', 'koffi', 'win32_x64', 'koffi.node'), koffiBytes);
    fs.writeFileSync(
      path.join(installDir, 'resources', 'renderer', 'app-patch-version.json'),
      JSON.stringify({
        schemaVersion: 1,
        version: '3.3.4-beta.0',
        displayVersion: 'Beta v3.3.4',
        electronVersion: '45.6.1',
        desktopCodeSha256: 'A'.repeat(64),
      }),
      'utf8'
    );
    fs.writeFileSync(path.join(installDir, 'Aurune.exe'), 'exe-stub');

    const patchPayload = Buffer.from('fake-patch-zip-bytes');
    const fullPayload = Buffer.from('fake-full-zip-bytes');
    const patchArtifact: UpdateAppPatchArtifact = {
      fileName: 'Aurune-AppPatch-Beta-v3.3.4.zip',
      size: patchPayload.length,
      sha256: sha256(patchPayload),
      electronVersion: '45.6.1',
      koffiSha256: koffiSha,
      desktopCodeSha256: 'A'.repeat(64),
      managedDirs: ['resources/renderer'],
      files: [{ path: 'resources/renderer/a.js', size: 4, sha256: sha256('new1') }],
      urls: [],
    };
    const releaseBase: UpdateChannelRelease = {
      version: '3.3.4-beta.0',
      displayVersion: 'Beta v3.3.4',
      pubDate: '2026-12-11T10:00:00.000Z',
      changelogMarkdown: 'test',
      artifacts: {
        app_patch: patchArtifact,
        portable_zip: {
          fileName: 'Aurune-Beta-v3.3.4-Windows-Portable.zip',
          size: fullPayload.length,
          sha256: sha256(fullPayload),
          urls: [],
        },
      },
    };

    // 1. Strict delta gates: matching host -> delta_patch; mismatched desktopCodeSha256 / koffi / Electron -> full_package!
    const matchSel = await selectBestDeliveryForFlavor(releaseBase, {
      flavor: 'portable_zip',
      execPath: path.join(installDir, 'Aurune.exe'),
      currentElectronVersion: '45.6.1',
    });
    expect(matchSel.updateMode).toBe('delta_patch');

    const mismatchDesktop = await selectBestDeliveryForFlavor(
      {
        ...releaseBase,
        artifacts: {
          ...releaseBase.artifacts,
          app_patch: { ...patchArtifact, desktopCodeSha256: 'B'.repeat(64) },
        },
      },
      {
        flavor: 'portable_zip',
        execPath: path.join(installDir, 'Aurune.exe'),
        currentElectronVersion: '45.6.1',
      }
    );
    expect(mismatchDesktop.updateMode).toBe('full_package');

    const mismatchElectron = await selectBestDeliveryForFlavor(releaseBase, {
      flavor: 'portable_zip',
      execPath: path.join(installDir, 'Aurune.exe'),
      currentElectronVersion: '46.0.0',
    });
    expect(mismatchElectron.updateMode).toBe('full_package');

    // 2. Live local HTTP server: serve CORRUPT patch (triggers .part delete + single full fallback) and CORRUPT full -> stops cleanly after 1 fallback!
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    let patchReqs = 0;
    let fullReqs = 0;
    let serveValidFull = false;
    let signedManifestRaw = '';
    let signedSigB64 = '';

    const srv = http.createServer((req, res) => {
      if (req.url === '/update-manifest.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(signedManifestRaw);
        return;
      }
      if (req.url === '/update-manifest.sig') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(signedSigB64);
        return;
      }
      if (req.url?.includes('AppPatch')) {
        patchReqs++;
        res.writeHead(200);
        res.end(Buffer.from('CORRUPTED_PATCH_DATA'));
        return;
      }
      if (req.url?.includes('Portable.zip')) {
        fullReqs++;
        res.writeHead(200);
        res.end(serveValidFull ? fullPayload : Buffer.from('CORRUPTED_FULL_DATA'));
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const port = (srv.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const manifestObj = {
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        futureUnknownField: { nested: true },
        channels: {
          stable: {
            ...releaseBase,
            futureChannelFlag: 'ignored-safely',
            artifacts: {
              app_patch: { ...patchArtifact, urls: [`${base}/${patchArtifact.fileName}`] },
              portable_zip: {
                ...releaseBase.artifacts.portable_zip!,
                urls: [`${base}/${releaseBase.artifacts.portable_zip!.fileName}`],
              },
            },
          },
        },
      };
      signedManifestRaw = JSON.stringify(manifestObj);
      signedSigB64 = crypto.sign(null, Buffer.from(signedManifestRaw, 'utf8'), privateKey).toString('base64');

      // Forward-compat parser safely ignores unknown future fields
      const parsed = parseAndValidateManifest(Buffer.from(signedManifestRaw, 'utf8'));
      expect(parsed.channels.stable?.version).toBe('3.3.4-beta.0');

      let backupFailed = true;
      let quitCalled = false;
      const ctrl = new MeloUpdaterController({
        currentVersion: '3.3.2-beta.0',
        currentDisplayVersion: 'Beta v3.3.2',
        currentElectronVersion: '45.6.1',
        flavor: 'portable_zip',
        execPath: path.join(installDir, 'Aurune.exe'),
        updatesDir,
        recoveryDir,
        publicKeyPem: pubPem,
        allowLoopbackHttp: true,
        defaultFeedUrls: [`${base}/update-manifest.json`],
        getSettings: async () => ({ ...DEFAULT_UPDATE_SETTINGS }),
        saveSettings: async (p) => ({ ...DEFAULT_UPDATE_SETTINGS, ...p }),
        ensureBackup: async () => {
          if (backupFailed) throw new Error('disk_readonly_backup_denied');
        },
        onQuitForInstall: () => {
          quitCalled = true;
        },
      });

      const chk = await ctrl.checkForUpdates({ manual: true });
      expect(chk.status).toBe('available');
      expect(chk.updateMode).toBe('delta_patch');

      // Corrupt patch -> deletes .part -> falls back to full ONCE -> corrupt full -> deletes .part -> error (no loop!)
      const dlFail = await ctrl.downloadUpdate();
      expect(dlFail.status).toBe('error');
      expect(dlFail.updateMode).toBe('full_package');
      expect(patchReqs).toBe(1);
      expect(fullReqs).toBe(1);
      expect(fs.existsSync(path.join(updatesDir, '3.3.4-beta.0', `${patchArtifact.fileName}.part`))).toBe(false);
      expect(
        fs.existsSync(path.join(updatesDir, '3.3.4-beta.0', `${releaseBase.artifacts.portable_zip!.fileName}.part`))
      ).toBe(false);

      // Now serve valid full zip -> ready_to_install -> ensureBackup failure MUST abort before touching installDir or quitting!
      serveValidFull = true;
      const dlOk = await ctrl.downloadUpdate();
      expect(dlOk.status).toBe('ready_to_install');

      const instBlocked = await ctrl.installAndRestart();
      expect(instBlocked.started).toBe(false);
      expect(instBlocked.message).toContain('备份验证失败');
      expect(quitCalled).toBe(false);
      expect(fs.readFileSync(path.join(installDir, 'Aurune.exe'), 'utf8')).toBe('exe-stub');
    } finally {
      srv.closeAllConnections?.();
      await new Promise<void>((r) => srv.close(() => r()));
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('Android continuity release gate refuses missing keystore/lineage, 3-factor health check blocks white-screen commit, and mirror worker isolates platform streams', () => {
    // 1. Missing continuity keys/lineage MUST immediately throw
    const emptyDir = makeTempDir('aurune-empty-keys-');
    try {
      expect(() =>
        assertAndroidContinuityPrerequisites({ keysDir: emptyDir, userHome: emptyDir, androidHome: emptyDir })
      ).toThrow(/ABORTED: Missing required continuity signing keys/);
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }

    // 2. 3-factor health check static gate in main.ts & App.tsx
    const mainSrc = readModularSource(REPO_ROOT, 'apps/desktop/src/main.ts');
    expect(mainSrc).toMatch(/ipcMain\.handle\(\s*'app:confirmInteractiveReady'/);
    expect(mainSrc).toContain("callCore('db:healthCheck')");
    expect(mainSrc).not.toContain("fs.writeFileSync(marker, 'ready'");

    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps', 'renderer', 'src', 'App.tsx'), 'utf8');
    expect(appSrc).toContain('appConfirmInteractiveReady');
    expect(appSrc).toContain('hasInteractiveControls');

    // 3. Mirror worker platform isolation: win-stable vs android-stable vs fixed tags
    const workerSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'tools', 'aurune-cf-mirror-worker', 'src', 'worker.js'),
      'utf8'
    );
    expect(workerSrc).toContain("'update-manifest':'win'");
    expect(workerSrc).toContain("'manifest-android':'android'");
    expect(workerSrc).toContain("stream + '-stable'");

    // 4. Android web-patch excludes Cloudflare Pages metadata (_headers/_redirects/_routes.json) stripped by aapt2
    const androidManifestScript = fs.readFileSync(
      path.join(REPO_ROOT, 'scripts', 'build-android-manifest.mjs'),
      'utf8'
    );
    expect(androidManifestScript).toContain("'_headers'");
    const androidReleaseScript = fs.readFileSync(
      path.join(REPO_ROOT, 'scripts', 'build-android-release.mjs'),
      'utf8'
    );
    expect(androidReleaseScript).toContain('wwwIdx.equals(apkPubIdx)');
  });

  it('Red-team hardening: dismiss/recover interrupted tx without tx-meta.json, handle corrupt DB safely, and preserve phased-rollout fallback in mirror worker', async () => {
    const root = makeTempDir('Aurune 红队复核 ');
    try {
      // 1. Power-loss interrupted tx WITHOUT tx-meta.json MUST be discoverable AND dismissible
      const recRoot = path.join(root, 'update-recovery');
      const txDir = path.join(recRoot, 'meloharbor-zip-stage-777');
      const appDir = path.join(root, 'app');
      const bakDir = path.join(txDir, 'backup');
      fs.mkdirSync(path.join(appDir, 'resources'), { recursive: true });
      fs.mkdirSync(path.join(bakDir, 'resources'), { recursive: true });
      fs.writeFileSync(path.join(appDir, 'Aurune.exe'), 'old-exe');
      fs.writeFileSync(path.join(appDir, 'resources', 'a.js'), 'corrupted-new');
      fs.writeFileSync(path.join(bakDir, 'resources', 'a.js'), 'clean-old');
      fs.writeFileSync(
        path.join(txDir, 'restore.jsonl'),
        JSON.stringify({
          path: 'resources/a.js',
          existed: true,
          root: appDir,
          backupSha256: sha256('clean-old'),
        }) + '\n',
        'utf8'
      );

      expect(scanPendingUpdateTransactions(recRoot, { checkLiveProcess: () => false })).toHaveLength(1);

      // Corrupt library DB during recovery MUST return ok:false with failedPaths:['meloharbor.db'], NEVER throw!
      const badDb = path.join(root, 'corrupt.db');
      fs.writeFileSync(badDb, 'NOT_A_SQLITE_FILE');
      const badRec = executeTransactionRecovery(txDir, {
        checkLiveProcess: () => false,
        verifyLibraryDbPath: badDb,
      });
      expect(badRec.ok).toBe(false);
      expect(badRec.failedPaths).toContain('meloharbor.db');
      expect(fs.readFileSync(path.join(appDir, 'resources', 'a.js'), 'utf8')).toBe('clean-old');

      // Remove tx-meta.json again to test dismissPendingTransaction when tx-meta.json never existed
      fs.rmSync(path.join(txDir, 'tx-meta.json'), { force: true });
      expect(dismissPendingTransaction(txDir)).toBe(true);
      expect(scanPendingUpdateTransactions(recRoot, { checkLiveProcess: () => false })).toHaveLength(0);

      // 2. Mirror worker phased-rollout 404 fallback + malformed URL 404 (no 500 crash)
      const workerMod = (await import('../../tools/aurune-cf-mirror-worker/src/worker.js')) as {
        default: { fetch: (req: Request) => Promise<Response> };
      };
      const origFetch = globalThis.fetch;
      const requestedUrls: string[] = [];
      globalThis.fetch = (async (input: string | URL | Request) => {
        const u = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        requestedUrls.push(u);
        if (u.includes('/download/win-stable/update-manifest.json')) {
          return new Response('{"win":"3.3.2"}', { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (u.includes('/download/android-stable/manifest-android.json')) {
          return new Response('Not Found', { status: 404 });
        }
        if (u.includes('/releases/latest/download/manifest-android.json')) {
          return new Response('{"android":"2.3.0-legacy"}', { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('Not Found', { status: 404 });
      }) as typeof fetch;

      try {
        // Phased rollout: only win-stable published -> Windows gets win-stable, Android falls back to legacy /releases/latest/download/!
        const winResp = await workerMod.default.fetch(new Request('https://dl.moyan-aurune.workers.dev/latest/update-manifest.json'));
        expect(winResp.status).toBe(200);
        expect(await winResp.text()).toContain('3.3.2');

        const andResp = await workerMod.default.fetch(new Request('https://dl.moyan-aurune.workers.dev/latest/manifest-android.json'));
        expect(andResp.status).toBe(200);
        expect(await andResp.text()).toContain('2.3.0-legacy');
        expect(requestedUrls.some((u) => u.includes('/download/android-stable/manifest-android.json'))).toBe(true);
        expect(requestedUrls.some((u) => u.includes('/releases/latest/download/manifest-android.json'))).toBe(true);

        // Malformed percent encoding MUST return clean 404, not 500
        const badPct = await workerMod.default.fetch(new Request('https://dl.moyan-aurune.workers.dev/latest/%E0%A4%A'));
        expect(badPct.status).toBe(404);
      } finally {
        globalThis.fetch = origFetch;
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
