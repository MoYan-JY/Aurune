// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { PendingUpdateRecoveryInfo } from '@meloharbor/shared';

const WINDOWS_RESERVED_SEGMENT_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

/**
 * Validates any relative path inside `restore.jsonl` (supports both `delta_patch` under `resources/`
 * and `full_zip` root app binaries like `Aurune.exe` while strictly blocking traversal/absolute/device paths).
 */
export function isSafeRecoveryRelativePath(rawRel: string): boolean {
  const s = String(rawRel ?? '').replace(/\\/g, '/').trim();
  if (!s || s.startsWith('/') || s.endsWith('/') || /^[A-Za-z]:/.test(s) || /[\0\r\n<>:"|?*]/.test(s)) {
    return false;
  }
  const segments = s.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || WINDOWS_RESERVED_SEGMENT_RE.test(seg)) {
      return false;
    }
  }
  return true;
}

export type UpdateTransactionState =
  | 'applying'
  | 'launching'
  | 'timeout_running'
  | 'failed_rollback'
  | 'rolled_back'
  | 'committed'
  | 'recovered'
  | 'dismissed';

export interface UpdateTransactionMeta {
  schemaVersion: 1;
  txId: string;
  mode: 'full_zip' | 'delta_patch' | 'unknown';
  targetDir: string;
  backupDir: string;
  exePath: string;
  oldVersion: string | null;
  targetVersion: string | null;
  createdAt: string;
  state: UpdateTransactionState;
  childPid?: number | null;
  updatedAt?: string;
  recoveredAt?: string;
}

export interface RestoreJournalRecord {
  path: string;
  existed: boolean;
  root?: string;
  backupSha256?: string | null;
}

export interface RecoveryExecutionResult {
  ok: boolean;
  blockedByRunningProcess?: boolean;
  restoredCount: number;
  deletedCount: number;
  verifiedCount: number;
  failedPaths: string[];
  dbQuickCheck?: string;
  message: string;
}

/**
 * Pure Windows legacy profile resolver (Plan 1 data continuity):
 * Preserves legacy `音栈 MeloHarbor` / `MeloHarbor` / `meloharbor` userData directory on upgrade
 * when the current Aurune userData directory has no library DB or credential vault yet.
 */
export function resolveWindowsUserDataDir(opts: {
  appDataDir: string;
  currentUserData: string;
  argv: string[];
  existsSync?: (p: string) => boolean;
}): string {
  if (opts.argv.some((arg) => arg.startsWith('--user-data-dir'))) {
    return opts.currentUserData;
  }
  const exists = opts.existsSync ?? fs.existsSync;
  const joinPath = (base: string, ...segs: string[]) =>
    base.includes('\\') ? path.win32.join(base, ...segs) : path.join(base, ...segs);
  const hasProfileFiles = (dir: string) =>
    exists(joinPath(dir, 'meloharbor.db')) || exists(joinPath(dir, 'vault.bin'));

  if (hasProfileFiles(opts.currentUserData)) {
    return opts.currentUserData;
  }

  const legacyCandidates = [
    joinPath(opts.appDataDir, '音栈 MeloHarbor'),
    joinPath(opts.appDataDir, 'MeloHarbor'),
    joinPath(opts.appDataDir, 'meloharbor'),
  ];
  const existingLegacy = legacyCandidates.find(
    (dir) => dir.toLowerCase() !== opts.currentUserData.toLowerCase() && hasProfileFiles(dir)
  );
  return existingLegacy ?? opts.currentUserData;
}

export function readTextAutoEncoding(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  // Heuristic for BOM-less UTF-16LE written by older PowerShell Out-File
  if (buf.length >= 4 && buf[1] === 0 && buf[3] === 0) {
    return buf.toString('utf16le');
  }
  return buf.toString('utf8');
}

function sha256FileSync(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const chunk = Buffer.allocUnsafe(64 * 1024);
    while (true) {
      const n = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (n <= 0) break;
      hash.update(n === chunk.length ? chunk : chunk.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex').toUpperCase();
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

function normalizeNativePath(dirPath: string): string {
  const resolved = path.resolve(dirPath);
  try {
    return typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(resolved) : fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function renameSyncWithWindowsRetry(srcPath: string, destPath: string): void {
  const retryDelaysMs = [40, 100, 220];
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
    try {
      fs.renameSync(srcPath, destPath);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      const isTransient = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
      if (!isTransient || attempt === retryDelaysMs.length) {
        throw err;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, retryDelaysMs[attempt]);
    }
  }
}

function quickCheckSqliteSafe(dbPath: string): { ok: boolean; status: string } {
  const runCheck = (targetPath: string, readOnly: boolean): string => {
    const conn = readOnly ? new DatabaseSync(targetPath, { readOnly: true }) : new DatabaseSync(targetPath);
    try {
      return String(
        (conn.prepare('PRAGMA quick_check').get() as { quick_check?: string } | undefined)?.quick_check ?? ''
      );
    } finally {
      conn.close();
    }
  };
  try {
    const qc = runCheck(dbPath, true);
    return { ok: qc === 'ok', status: qc || 'unknown' };
  } catch {
    // Handle unflushed WAL without -shm cleanly in an isolated staging directory without touching live DB
    const walPath = `${dbPath}-wal`;
    const shmPath = `${dbPath}-shm`;
    const stageDir = path.join(path.dirname(dbPath), `.recovery-qc-${crypto.randomUUID()}`);
    try {
      fs.mkdirSync(stageDir, { recursive: true, mode: 0o700 });
      const stagedDb = path.join(stageDir, path.basename(dbPath));
      fs.copyFileSync(dbPath, stagedDb);
      if (fs.existsSync(walPath)) fs.copyFileSync(walPath, `${stagedDb}-wal`);
      if (fs.existsSync(shmPath)) fs.copyFileSync(shmPath, `${stagedDb}-shm`);
      const qc = runCheck(stagedDb, false);
      return { ok: qc === 'ok', status: qc || 'unknown' };
    } catch (err) {
      return { ok: false, status: `error:${err instanceof Error ? err.message : String(err)}` };
    } finally {
      try {
        fs.rmSync(stageDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 60 });
      } catch {
        // non-fatal
      }
    }
  }
}

function resolveDefaultExePath(targetDir: string): string {
  if (!targetDir) return '';
  if (targetDir.toLowerCase().endsWith('.app')) {
    return path.posix.join(targetDir.replace(/\\/g, '/'), 'Contents', 'MacOS', 'Aurune');
  }
  return path.join(targetDir, 'Aurune.exe');
}

/**
 * Checks whether any live OS process is running from `targetDir` (or matches `childPid`),
 * excluding explicitly allowed PIDs (e.g., an external test harness). Never kills any process.
 */
export function hasRunningProcessesForTarget(
  targetDir: string,
  childPid: number | null | undefined,
  excludePids: number[] = []
): boolean {
  const excluded = new Set(excludePids.filter((p) => Number.isInteger(p) && p > 0));
  if (typeof childPid === 'number' && childPid > 0 && !excluded.has(childPid) && isProcessAlive(childPid)) {
    return true;
  }
  if (!targetDir) {
    return false;
  }
  if (process.platform !== 'win32') {
    try {
      const normPrefix = normalizeNativePath(targetDir).replace(/\/+$/, '');
      const rawPrefix = targetDir.replace(/\/+$/, '');
      const matchesPrefix = (cmdArgs: string, prefix: string): boolean => {
        if (!prefix) return false;
        const trimmed = cmdArgs.trimStart();
        // Match only processes whose executable runs FROM inside targetDir (parity with Windows ExecutablePath.StartsWith)
        return (
          trimmed.startsWith(`${prefix}/`) ||
          trimmed === prefix ||
          trimmed.startsWith(`${prefix} `)
        );
      };
      const res = spawnSync('ps', ['-eo', 'pid=,args='], {
        encoding: 'utf8',
        timeout: 5000,
      });
      if (res.status !== 0 || !res.stdout) return false;
      for (const line of res.stdout.split(/\r?\n/)) {
        const m = /^\s*(\d+)\s+(.*)$/.exec(line);
        if (!m) continue;
        const pid = Number(m[1]);
        if (!Number.isInteger(pid) || pid <= 0 || excluded.has(pid)) continue;
        const cmdArgs = m[2] || '';
        if (matchesPrefix(cmdArgs, normPrefix) || matchesPrefix(cmdArgs, rawPrefix)) {
          return true;
        }
      }
      return false;
    } catch {
      return false;
    }
  }
  try {
    const prefix = `${normalizeNativePath(targetDir).replace(/[\\/]+$/, '')}\\`.toLowerCase();
    const ps = [
      "$ErrorActionPreference='SilentlyContinue'",
      `$prefix = '${prefix.replace(/'/g, "''")}'`,
      `$excl = @(${Array.from(excluded).join(',')})`,
      '$procs = Get-CimInstance -ClassName Win32_Process',
      'foreach ($p in $procs) {',
      '  if (-not $p.ExecutablePath) { continue }',
      '  if ($excl -contains [int]$p.ProcessId) { continue }',
      '  if ($p.ExecutablePath.ToLowerInvariant().StartsWith($prefix)) { Write-Output $p.ProcessId; break }',
      '}',
    ].join('; ');
    const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      encoding: 'utf8',
      timeout: 8000,
      windowsHide: true,
    });
    return res.status === 0 && res.stdout.trim().length > 0;
  } catch {
    return false;
  }
}

function readTxMeta(txDir: string): UpdateTransactionMeta | null {
  const metaPath = path.join(txDir, 'tx-meta.json');
  if (!fs.existsSync(metaPath)) return null;
  try {
    const parsed = JSON.parse(readTextAutoEncoding(metaPath)) as Partial<UpdateTransactionMeta>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.targetDir !== 'string' || !parsed.targetDir.trim()) return null;
    const mode =
      parsed.mode === 'full_zip' || parsed.mode === 'delta_patch' ? parsed.mode : 'unknown';
    const state: UpdateTransactionState =
      parsed.state === 'applying' ||
      parsed.state === 'launching' ||
      parsed.state === 'timeout_running' ||
      parsed.state === 'failed_rollback' ||
      parsed.state === 'rolled_back' ||
      parsed.state === 'committed' ||
      parsed.state === 'recovered' ||
      parsed.state === 'dismissed'
        ? parsed.state
        : 'applying';
    return {
      schemaVersion: 1,
      txId: typeof parsed.txId === 'string' && parsed.txId ? parsed.txId : path.basename(txDir),
      mode,
      targetDir: parsed.targetDir,
      backupDir:
        typeof parsed.backupDir === 'string' && parsed.backupDir.trim()
          ? parsed.backupDir
          : path.join(txDir, 'backup'),
      exePath:
        typeof parsed.exePath === 'string' && parsed.exePath.trim()
          ? parsed.exePath
          : resolveDefaultExePath(parsed.targetDir),
      oldVersion: typeof parsed.oldVersion === 'string' ? parsed.oldVersion : null,
      targetVersion: typeof parsed.targetVersion === 'string' ? parsed.targetVersion : null,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date(0).toISOString(),
      state,
      childPid: typeof parsed.childPid === 'number' && parsed.childPid > 0 ? parsed.childPid : null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
      recoveredAt: typeof parsed.recoveredAt === 'string' ? parsed.recoveredAt : undefined,
    };
  } catch {
    return null;
  }
}

function writeTxMetaAtomic(txDir: string, meta: UpdateTransactionMeta): void {
  const metaPath = path.join(txDir, 'tx-meta.json');
  const tmpPath = `${metaPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(meta, null, 2) + '\n', {
    encoding: 'utf8',
    mode: 0o600,
  });
  try {
    renameSyncWithWindowsRetry(tmpPath, metaPath);
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(metaPath, 0o600);
      } catch {
        // non-fatal
      }
    }
  } finally {
    if (fs.existsSync(tmpPath)) {
      fs.rmSync(tmpPath, { force: true });
    }
  }
}

export function parseRestoreJournal(journalPath: string): RestoreJournalRecord[] {
  if (!fs.existsSync(journalPath)) return [];
  const raw = readTextAutoEncoding(journalPath);
  const entries: RestoreJournalRecord[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (typeof obj.path !== 'string' || !obj.path.trim()) continue;
      const normRel = obj.path.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!isSafeRecoveryRelativePath(normRel)) continue;
      entries.push({
        path: normRel,
        existed: Boolean(obj.existed),
        root: typeof obj.root === 'string' ? obj.root : undefined,
        backupSha256:
          typeof obj.backupSha256 === 'string' && /^[0-9a-f]{64}$/i.test(obj.backupSha256.trim())
            ? obj.backupSha256.trim().toUpperCase()
            : null,
      });
    } catch {
      // Ignore truncated trailing line if power died mid-append
    }
  }
  return entries;
}

const TERMINAL_STATES = new Set<UpdateTransactionState>(['committed', 'recovered', 'rolled_back', 'dismissed']);

/**
 * Scans `<recoveryRootDir>` for incomplete or unconfirmed update swap transactions so next startup
 * can prompt and execute safe, repeatable recovery.
 */
export function scanPendingUpdateTransactions(
  recoveryRootDir: string,
  opts?: {
    excludePids?: number[];
    checkLiveProcess?: (targetDir: string, childPid: number | null) => boolean;
  }
): PendingUpdateRecoveryInfo[] {
  if (!recoveryRootDir || !fs.existsSync(recoveryRootDir)) return [];
  const results: PendingUpdateRecoveryInfo[] = [];

  for (const dirent of fs.readdirSync(recoveryRootDir, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue;
    if (
      !/^(?:meloharbor|mac)-(zip-stage|patch-stage|delta-stage)-[0-9]+$/i.test(dirent.name) &&
      !dirent.name.startsWith('tx-')
    ) {
      continue;
    }
    const txDir = path.join(recoveryRootDir, dirent.name);
    const meta = readTxMeta(txDir);
    const journalPath = path.join(txDir, 'restore.jsonl');
    const failurePath = path.join(txDir, 'failure.txt');
    const journal = parseRestoreJournal(journalPath);

    if (meta && TERMINAL_STATES.has(meta.state)) {
      continue;
    }
    // Synthesize minimal metadata if power died after journal writes started without tx-meta.json
    const targetDir = meta?.targetDir || journal.find((j) => j.root)?.root || '';
    if (!targetDir && journal.length === 0) {
      continue;
    }
    if (!meta && journal.length === 0 && !fs.existsSync(failurePath)) {
      continue;
    }

    const backupDir = meta?.backupDir || path.join(txDir, 'backup');
    const failureReason = fs.existsSync(failurePath)
      ? readTextAutoEncoding(failurePath).trim().slice(0, 600) || null
      : null;
    const childPid = meta?.childPid ?? null;
    const processStillRunning = targetDir
      ? opts?.checkLiveProcess
        ? opts.checkLiveProcess(targetDir, childPid)
        : hasRunningProcessesForTarget(targetDir, childPid, opts?.excludePids)
      : false;

    const mappedState: PendingUpdateRecoveryInfo['state'] =
      meta?.state === 'timeout_running' ||
      meta?.state === 'failed_rollback' ||
      meta?.state === 'launching' ||
      meta?.state === 'applying'
        ? meta.state
        : 'interrupted';

    results.push({
      txId: meta?.txId || dirent.name,
      txDir,
      mode: meta?.mode ?? (dirent.name.includes('patch') ? 'delta_patch' : 'full_zip'),
      state: mappedState,
      targetDir,
      oldVersion: meta?.oldVersion ?? null,
      targetVersion: meta?.targetVersion ?? null,
      createdAt: meta?.createdAt ?? null,
      failureReason,
      journalEntryCount: journal.length,
      backupExists: fs.existsSync(backupDir),
      processStillRunning,
      childPid,
    });
  }

  return results.sort((a, b) => (b.createdAt || b.txId).localeCompare(a.createdAt || a.txId));
}

function resolveContainedTarget(targetDir: string, relPosix: string): string | null {
  if (!isSafeRecoveryRelativePath(relPosix)) return null;
  const resolvedRoot = path.resolve(targetDir);
  const resolvedDest = path.resolve(resolvedRoot, ...relPosix.split('/'));
  const rel = path.relative(resolvedRoot, resolvedDest);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return resolvedDest;
}

/**
 * Checks whether any existing path component under `rootDir` along `relPosix` (including the final entry)
 * is a symbolic link, preventing symlink-traversal overwrites or deletions during recovery.
 */
function hasSymlinkInRelativePath(rootDir: string, relPosix: string): boolean {
  let cursor = path.resolve(rootDir);
  try {
    if (fs.existsSync(cursor) && fs.lstatSync(cursor).isSymbolicLink()) {
      return true;
    }
  } catch {
    return true;
  }
  for (const seg of relPosix.split('/')) {
    if (!seg) continue;
    cursor = path.join(cursor, seg);
    try {
      const lst = fs.lstatSync(cursor);
      if (lst.isSymbolicLink()) return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        break;
      }
      return true;
    }
  }
  return false;
}

function atomicCopyFileSync(srcPath: string, destPath: string): void {
  const srcLstat = fs.lstatSync(srcPath);
  if (srcLstat.isSymbolicLink() || !srcLstat.isFile()) {
    throw new Error('Refusing to restore non-regular or symlink backup file');
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const stagePath = `${destPath}.recover-${crypto.randomUUID()}.tmp`;
  try {
    fs.copyFileSync(srcPath, stagePath);
    if (sha256FileSync(srcPath) !== sha256FileSync(stagePath)) {
      throw new Error('Staged recovery file SHA-256 mismatch');
    }
    renameSyncWithWindowsRetry(stagePath, destPath);
  } finally {
    if (fs.existsSync(stagePath)) {
      fs.rmSync(stagePath, { force: true });
    }
  }
}

/**
 * Repeatable, verified recovery executor for an incomplete/timed-out Windows swap transaction:
 * 1. Strictly refuses to overwrite while the new/target process is still running.
 * 2. Deduplicates `restore.jsonl` preserving earliest pre-transaction state (100% idempotent).
 * 3. Removes newly created app files and atomically restores backed-up files with SHA-256 verification.
 * 4. Never touches user personal files outside `restore.jsonl`.
 * 5. Verifies `exePath` (and optional SQLite library DB `PRAGMA quick_check`) before marking `recovered`.
 */
export function executeTransactionRecovery(
  txDir: string,
  opts?: {
    excludePids?: number[];
    checkLiveProcess?: (targetDir: string, childPid: number | null) => boolean;
    verifyLibraryDbPath?: string;
    faultOnRelPath?: string;
  }
): RecoveryExecutionResult {
  const meta = readTxMeta(txDir);
  const journalPath = path.join(txDir, 'restore.jsonl');
  const rawJournal = parseRestoreJournal(journalPath);
  const targetDir = meta?.targetDir || rawJournal.find((j) => j.root)?.root || '';
  const backupDir = meta?.backupDir || path.join(txDir, 'backup');
  const exePath = meta?.exePath || resolveDefaultExePath(targetDir);

  if (!targetDir) {
    return {
      ok: false,
      restoredCount: 0,
      deletedCount: 0,
      verifiedCount: 0,
      failedPaths: [],
      message: '恢复清单缺少目标安装目录信息，已停止写入以避免误操作。',
    };
  }

  const childPid = meta?.childPid ?? null;
  const stillRunning = opts?.checkLiveProcess
    ? opts.checkLiveProcess(targetDir, childPid)
    : hasRunningProcessesForTarget(targetDir, childPid, opts?.excludePids);

  if (stillRunning) {
    return {
      ok: false,
      blockedByRunningProcess: true,
      restoredCount: 0,
      deletedCount: 0,
      verifiedCount: 0,
      failedPaths: [],
      message: '检测到新版或目标目录中的 Aurune 进程仍在运行，已禁止强制覆盖。请先完全退出运行中的进程后再重试恢复。',
    };
  }

  // Deduplicate keeping FIRST entry per path (true pre-transaction baseline) so recovery is idempotent & repeatable
  const uniqueOrder: RestoreJournalRecord[] = [];
  const seen = new Set<string>();
  for (const entry of rawJournal) {
    const key = entry.path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueOrder.push(entry);
  }

  let restoredCount = 0;
  let deletedCount = 0;
  let verifiedCount = 0;
  const failedPaths: string[] = [];

  for (const entry of [...uniqueOrder].reverse()) {
    const destPath = resolveContainedTarget(targetDir, entry.path);
    if (!destPath || hasSymlinkInRelativePath(targetDir, entry.path)) {
      failedPaths.push(entry.path);
      continue;
    }
    try {
      if (opts?.faultOnRelPath && opts.faultOnRelPath.toLowerCase() === entry.path.toLowerCase()) {
        throw new Error(`Simulated recovery interruption on ${entry.path}`);
      }
      if (!entry.existed) {
        if (fs.existsSync(destPath)) {
          fs.rmSync(destPath, { force: true });
          deletedCount++;
        }
        if (fs.existsSync(destPath)) {
          failedPaths.push(entry.path);
        } else {
          verifiedCount++;
        }
      } else {
        const bakPath = resolveContainedTarget(backupDir, entry.path);
        if (!bakPath || hasSymlinkInRelativePath(backupDir, entry.path) || !fs.existsSync(bakPath)) {
          failedPaths.push(entry.path);
          continue;
        }
        const bakSha = sha256FileSync(bakPath);
        if (entry.backupSha256 && bakSha !== entry.backupSha256) {
          failedPaths.push(entry.path);
          continue;
        }
        const expectedSha = entry.backupSha256 || bakSha;
        // Idempotent zero-write if already cleanly restored in a prior attempt
        if (fs.existsSync(destPath) && sha256FileSync(destPath) === expectedSha) {
          verifiedCount++;
          continue;
        }
        atomicCopyFileSync(bakPath, destPath);
        const restoredSha = sha256FileSync(destPath);
        if (restoredSha !== expectedSha) {
          failedPaths.push(entry.path);
          continue;
        }
        restoredCount++;
        verifiedCount++;
      }
    } catch {
      failedPaths.push(entry.path);
    }
  }

  // Post-recovery checks: target executable must exist if recorded and any supplied library DB must pass quick_check
  if (exePath && uniqueOrder.length > 0 && !fs.existsSync(exePath)) {
    failedPaths.push(path.basename(exePath));
  }

  let dbQuickCheck: string | undefined;
  if (opts?.verifyLibraryDbPath && fs.existsSync(opts.verifyLibraryDbPath)) {
    const check = quickCheckSqliteSafe(opts.verifyLibraryDbPath);
    dbQuickCheck = check.status;
    if (!check.ok) {
      failedPaths.push('meloharbor.db');
    }
  }

  const nextMeta: UpdateTransactionMeta = meta ?? {
    schemaVersion: 1,
    txId: path.basename(txDir),
    mode: 'unknown',
    targetDir,
    backupDir,
    exePath,
    oldVersion: null,
    targetVersion: null,
    createdAt: new Date().toISOString(),
    state: 'failed_rollback',
    childPid: null,
  };

  if (failedPaths.length === 0) {
    writeTxMetaAtomic(txDir, {
      ...nextMeta,
      state: 'recovered',
      updatedAt: new Date().toISOString(),
      recoveredAt: new Date().toISOString(),
    });
    return {
      ok: true,
      restoredCount,
      deletedCount,
      verifiedCount,
      failedPaths: [],
      dbQuickCheck,
      message: `恢复并校验完成：已还原 ${restoredCount} 个旧版文件、清理 ${deletedCount} 个新增文件（全部 ${verifiedCount} 项通过 SHA-256 校验）。`,
    };
  }

  writeTxMetaAtomic(txDir, {
    ...nextMeta,
    state: 'failed_rollback',
    updatedAt: new Date().toISOString(),
  });
  return {
    ok: false,
    restoredCount,
    deletedCount,
    verifiedCount,
    failedPaths,
    dbQuickCheck,
    message: `部分文件未能恢复（${failedPaths.length} 项：${failedPaths.slice(0, 3).join(', ')}），备份与日志已完整保留，可关闭占用程序后重复执行恢复。`,
  };
}

export function dismissPendingTransaction(txDir: string): boolean {
  if (!txDir || !fs.existsSync(txDir)) return false;
  const existing = readTxMeta(txDir);
  if (existing) {
    writeTxMetaAtomic(txDir, {
      ...existing,
      state: 'dismissed',
      updatedAt: new Date().toISOString(),
    });
    return true;
  }
  const journal = parseRestoreJournal(path.join(txDir, 'restore.jsonl'));
  const hasFailure = fs.existsSync(path.join(txDir, 'failure.txt'));
  if (journal.length === 0 && !hasFailure) return false;
  const targetDir = journal.find((j) => j.root)?.root || txDir;
  writeTxMetaAtomic(txDir, {
    schemaVersion: 1,
    txId: path.basename(txDir),
    mode: path.basename(txDir).includes('patch') ? 'delta_patch' : 'full_zip',
    targetDir,
    backupDir: path.join(txDir, 'backup'),
    exePath: resolveDefaultExePath(targetDir),
    oldVersion: null,
    targetVersion: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    state: 'dismissed',
    childPid: null,
  });
  return true;
}
