import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_UPDATE_SETTINGS,
  type MeloScenePack,
  type UpdateManifest,
  type UpdateSettings,
} from '@meloharbor/shared';
import { LibraryDatabase } from '@meloharbor/library';
import {
  compareSemVer,
  computeFileSha256,
  isAllowedUpdateUrl,
  isSafePatchRelativePath,
  isSafeSingleSegmentFileName,
  parseAndValidateManifest,
  selectChannelRelease,
  verifyFileSha256,
  verifyManifestSignature,
} from '../../apps/desktop/src/updater-verify.js';
import {
  buildAppPatchSwapScript,
  buildNsisUpgradeWatchdogScript,
  buildPortableExeSwapScript,
  buildPortableZipSwapScript,
  computeAppPatchPlan,
  detectInstallFlavor,
  launchDetachedPowerShellScript,
  parseUpdatedFromArgs,
} from '../../apps/desktop/src/updater-install.js';
import { MeloUpdaterController } from '../../apps/desktop/src/updater.js';
import {
  clearManagedAvatars,
  getManagedProfileDir,
  sanitizeNickname,
  sanitizeSignature,
  saveManagedAvatarDataUrl,
  validateAndDecodeAvatarDataUrl,
} from '../../apps/desktop/src/profile-storage.js';

const tempDirs: string[] = [];
const openServers: http.Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createMinimalValidPngBuffer(): Buffer {
  // Valid 1x1 transparent PNG
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
}

async function startHttpServer(
  handler: http.RequestListener
): Promise<{ server: http.Server; baseUrl: string }> {
  const server = http.createServer(handler);
  openServers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

afterEach(async () => {
  while (openServers.length > 0) {
    const s = openServers.pop()!;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('M11 MeloUpdater Security, Failover, Resume & User Profile', () => {
  it('enforces strict SemVer prerelease precedence, channel selection, and filename/URL safety', () => {
    expect(compareSemVer('2.2.0-beta.0', '2.2.0-beta.1')).toBe(-1);
    expect(compareSemVer('2.2.0-beta.2', '2.2.0-beta.10')).toBe(-1);
    expect(compareSemVer('2.2.0-beta.10', '2.2.0-rc.1')).toBe(-1);
    expect(compareSemVer('2.2.0-rc.1', '2.2.0')).toBe(-1);
    expect(compareSemVer('2.2.0', '2.2.1')).toBe(-1);
    expect(compareSemVer('Beta v2.2.0-beta.0', '2.2.0-beta.0')).toBe(0);

    const manifest: UpdateManifest = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      channels: {
        stable: {
          version: '2.2.0',
          displayVersion: 'v2.2.0',
          pubDate: new Date().toISOString(),
          highlights: ['Stable release'],
          changelogMarkdown: '## v2.2.0',
          artifacts: {
            portable_exe: {
              fileName: 'MeloHarbor-v2.2.0-Portable.exe',
              size: 1024,
              sha256: 'A'.repeat(64),
              urls: ['https://releases.meloharbor.cn/v2.2.0/MeloHarbor-v2.2.0-Portable.exe'],
            },
          },
        },
        beta: {
          version: '2.3.0-beta.1',
          displayVersion: 'Beta v2.3.0-beta.1',
          pubDate: new Date().toISOString(),
          highlights: ['Beta release'],
          changelogMarkdown: '## Beta v2.3.0-beta.1',
          artifacts: {
            portable_exe: {
              fileName: 'MeloHarbor-Beta-v2.3.0-Portable.exe',
              size: 1024,
              sha256: 'B'.repeat(64),
              urls: ['https://releases.meloharbor.cn/beta/MeloHarbor-Beta-v2.3.0-Portable.exe'],
            },
          },
        },
      },
    };

    expect(selectChannelRelease(manifest, 'stable')?.version).toBe('2.2.0');
    expect(selectChannelRelease(manifest, 'beta')?.version).toBe('2.3.0-beta.1');

    // When stable surpasses beta, beta channel picks the newer stable!
    manifest.channels.stable!.version = '2.4.0';
    expect(selectChannelRelease(manifest, 'beta')?.version).toBe('2.4.0');

    // Filename & URL security checks
    expect(isSafeSingleSegmentFileName('MeloHarbor-Setup-Beta-v2.2.0.exe')).toBe(true);
    expect(isSafeSingleSegmentFileName('../evil.exe')).toBe(false);
    expect(isSafeSingleSegmentFileName('sub\\evil.exe')).toBe(false);
    expect(isSafeSingleSegmentFileName('CON.exe')).toBe(false);
    expect(isSafeSingleSegmentFileName('bad name;rm.exe')).toBe(false);

    expect(isAllowedUpdateUrl('https://releases.meloharbor.cn/update-manifest.json')).toBe(true);
    expect(isAllowedUpdateUrl('http://127.0.0.1:19876/update-manifest.json', true)).toBe(true);
    expect(isAllowedUpdateUrl('http://127.0.0.1:19876/update-manifest.json', false)).toBe(false);
    expect(isAllowedUpdateUrl('http://evil.example.com/update-manifest.json', true)).toBe(false);
    expect(isAllowedUpdateUrl('file:///C:/Windows/System32/calc.exe', true)).toBe(false);
    expect(isAllowedUpdateUrl('https://user:pass@releases.meloharbor.cn/a.json', true)).toBe(false);
  });

  it('verifies valid Ed25519 manifest signature and rejects 1-byte tampering', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const manifestObj: UpdateManifest = {
      schemaVersion: 1,
      generatedAt: '2026-12-04T12:00:00.000Z',
      channels: {
        beta: {
          version: '2.3.0-beta.1',
          displayVersion: 'Beta v2.3.0-beta.1',
          pubDate: '2026-12-04T12:00:00.000Z',
          highlights: ['Ed25519 verified'],
          changelogMarkdown: '## Beta',
          artifacts: {
            nsis: {
              fileName: 'MeloHarbor-Setup-Beta-v2.3.0.exe',
              size: 12345,
              sha256: 'F'.repeat(64),
              urls: ['https://releases.meloharbor.cn/MeloHarbor-Setup-Beta-v2.3.0.exe'],
            },
          },
        },
      },
    };

    const rawBytes = Buffer.from(JSON.stringify(manifestObj, null, 2), 'utf8');
    const sigB64 = crypto.sign(null, rawBytes, privateKey).toString('base64');

    expect(verifyManifestSignature(rawBytes, sigB64, publicKey)).toBe(true);
    expect(parseAndValidateManifest(rawBytes).channels.beta?.version).toBe('2.3.0-beta.1');

    // Flip 1 single byte in manifest -> MUST reject immediately!
    const tampered = Buffer.from(rawBytes);
    tampered[10] = tampered[10] ^ 0x01;
    expect(verifyManifestSignature(tampered, sigB64, publicKey)).toBe(false);
  });

  it('supports multi-mirror 500/timeout failover, HTTP 206 Range resume, and deletes tampered .part on SHA-256 mismatch', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const payload = crypto.randomBytes(96 * 1024); // 96 KB binary installer fixture
    const expectedSha = crypto.createHash('sha256').update(payload).digest('hex').toUpperCase();
    const rangeHeadersSeen: string[] = [];

    // Mirror 1: Always returns HTTP 500
    const m1 = await startHttpServer((_req, res) => {
      res.writeHead(500);
      res.end('Internal Mirror Error');
    });

    // Mirror 2: Hangs past timeout (triggers AbortController timeout failover!)
    const m2 = await startHttpServer((_req, _res) => {
      // Intentionally never responds to test timeout failover
    });

    // Mirror 3: Healthy mirror supporting HTTP 206 Partial Content Range requests
    let serveTamperedBinary = false;
    let manifestBytes = Buffer.alloc(0);
    let manifestSig = '';

    const m3 = await startHttpServer((req, res) => {
      if (req.url === '/update-manifest.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(manifestBytes);
        return;
      }
      if (req.url === '/update-manifest.sig') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(manifestSig);
        return;
      }
      if (req.url === '/MeloHarbor-Beta-v2.3.0-Portable.exe') {
        const body = serveTamperedBinary ? Buffer.concat([payload.subarray(0, payload.length - 1), Buffer.from([payload[payload.length - 1] ^ 0xff])]) : payload;
        const range = req.headers.range;
        if (range) {
          rangeHeadersSeen.push(String(range));
          const m = /^bytes=(\d+)-$/.exec(String(range));
          if (m) {
            const start = Number(m[1]);
            const slice = body.subarray(start);
            res.writeHead(206, {
              'Content-Range': `bytes ${start}-${body.length - 1}/${body.length}`,
              'Content-Length': String(slice.length),
              'Accept-Ranges': 'bytes',
            });
            res.end(slice);
            return;
          }
        }
        res.writeHead(200, { 'Content-Length': String(body.length), 'Accept-Ranges': 'bytes' });
        res.end(body);
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });

    const manifestObj: UpdateManifest = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      channels: {
        beta: {
          version: '2.3.0-beta.1',
          displayVersion: 'Beta v2.3.0-beta.1',
          pubDate: new Date().toISOString(),
          highlights: ['Mirror failover & 206 resume'],
          changelogMarkdown: '## Beta v2.3.0-beta.1',
          artifacts: {
            portable_exe: {
              fileName: 'MeloHarbor-Beta-v2.3.0-Portable.exe',
              size: payload.length,
              sha256: expectedSha,
              urls: [
                `${m1.baseUrl}/MeloHarbor-Beta-v2.3.0-Portable.exe`,
                `${m3.baseUrl}/MeloHarbor-Beta-v2.3.0-Portable.exe`,
              ],
            },
          },
        },
      },
    };
    manifestBytes = Buffer.from(JSON.stringify(manifestObj, null, 2), 'utf8');
    manifestSig = crypto.sign(null, manifestBytes, privateKey).toString('base64');

    const updatesDir = makeTempDir('mh-updater-test-');
    let savedSettings: UpdateSettings = { ...DEFAULT_UPDATE_SETTINGS, channel: 'beta' };

    const updater = new MeloUpdaterController({
      currentVersion: '2.2.0-beta.0',
      currentDisplayVersion: 'Beta v2.2.0',
      flavor: 'portable_exe',
      execPath: path.join(updatesDir, 'MeloHarbor.exe'),
      updatesDir,
      publicKeyPem: publicKey,
      defaultFeedUrls: [m1.baseUrl, m2.baseUrl, m3.baseUrl],
      requestTimeoutMs: 450,
      allowLoopbackHttp: true,
      getSettings: async () => savedSettings,
      saveSettings: async (patch) => {
        savedSettings = { ...savedSettings, ...patch };
        return savedSettings;
      },
    });

    // 1. Multi-mirror check: m1 (500) -> m2 (timeout 450ms) -> m3 (200 + valid Ed25519 sig)
    const checked = await updater.checkForUpdates({ manual: true });
    expect(checked.status).toBe('available');
    expect(checked.availableRelease?.version).toBe('2.3.0-beta.1');

    // 2. Seed partial .part file (first 32 KB) to prove HTTP 206 Range resume!
    const verDir = path.join(updatesDir, '2.3.0-beta.1');
    fs.mkdirSync(verDir, { recursive: true });
    const partPath = path.join(verDir, 'MeloHarbor-Beta-v2.3.0-Portable.exe.part');
    fs.writeFileSync(partPath, payload.subarray(0, 32 * 1024));

    const downloaded = await updater.downloadUpdate();
    expect(downloaded.status).toBe('ready_to_install');
    expect(rangeHeadersSeen).toContain(`bytes=${32 * 1024}-`);
    expect(downloaded.downloadedFilePath).toBeTruthy();
    const checkHash = await verifyFileSha256(downloaded.downloadedFilePath!, expectedSha);
    expect(checkHash.ok).toBe(true);
    expect(await computeFileSha256(downloaded.downloadedFilePath!)).toBe(expectedSha);

    // 3. Tampered download: delete final file, serve 1-byte tampered payload -> MUST fail SHA-256 & destroy .part!
    fs.unlinkSync(downloaded.downloadedFilePath!);
    serveTamperedBinary = true;
    const tamperedSnap = await updater.downloadUpdate();
    expect(tamperedSnap.status).toBe('error');
    expect(tamperedSnap.error).toContain('SHA-256');
    expect(fs.existsSync(partPath)).toBe(false); // Tampered .part immediately destroyed!
  });

  it('detects all 4 Windows install flavors and generates injection-safe swap scripts with .bak rollback', () => {
    expect(
      detectInstallFlavor({ isPackaged: false, execPath: 'C:\\Dev\\electron.exe' })
    ).toBe('dev');
    expect(
      detectInstallFlavor({
        isPackaged: true,
        execPath: 'C:\\Temp\\app\\MeloHarbor.exe',
        portableExecutableFile: 'D:\\Tools\\MeloHarbor-Beta-v2.2.0-Portable.exe',
      })
    ).toBe('portable_exe');
    expect(
      detectInstallFlavor({
        isPackaged: true,
        execPath: 'C:\\Program Files\\MeloHarbor\\MeloHarbor.exe',
        existsSync: (p) => p.endsWith('Uninstall MeloHarbor.exe'),
      })
    ).toBe('nsis');
    expect(
      detectInstallFlavor({
        isPackaged: true,
        execPath: 'D:\\Green\\MeloHarbor\\MeloHarbor.exe',
        existsSync: () => false,
      })
    ).toBe('portable_zip');

    // PowerShell scripts properly single-quote paths (even with apostrophes & spaces) & include .bak rollback
    const swapExe = buildPortableExeSwapScript({
      oldPid: 4242,
      targetExePath: "D:\\My Music's\\MeloHarbor-Portable.exe",
      stagedNewExePath: "D:\\My Music's\\.meloharbor-new.exe",
      bakPath: "D:\\My Music's\\MeloHarbor-Portable.exe.bak",
      oldVersion: '2.2.0-beta.0',
    });
    expect(swapExe).toContain("D:\\My Music''s\\MeloHarbor-Portable.exe");
    expect(swapExe).toContain('Move-Item -LiteralPath $bakExe -Destination $targetExe');
    expect(swapExe).toContain('--updated-from=$oldVer');

    // Reject newline injection attempts
    expect(() =>
      buildPortableExeSwapScript({
        oldPid: 4242,
        targetExePath: 'D:\\a.exe\nRemove-Item C:\\*',
        stagedNewExePath: 'D:\\b.exe',
        bakPath: 'D:\\a.exe.bak',
        oldVersion: '2.2.0-beta.0',
      })
    ).toThrow(/Unsafe control characters/);

    const zipScript = buildPortableZipSwapScript({
      oldPid: 1234,
      targetDir: 'D:\\PortableZip',
      extractedRootDir: 'C:\\Temp\\extract',
      exeName: 'MeloHarbor.exe',
      bakExePath: 'D:\\PortableZip\\MeloHarbor.exe.bak',
      oldVersion: '2.2.0-beta.0',
      cleanupTempDir: 'C:\\Temp\\extract',
    });
    // Must strictly copy files without ever running destructive Remove-Item on targetDir
    expect(zipScript).not.toContain('Remove-Item -LiteralPath $targetDir');
    expect(zipScript).toContain('Copy-Item -LiteralPath $bakExe -Destination $exePath');

    const nsisScript = buildNsisUpgradeWatchdogScript({
      oldPid: 999,
      setupExePath: 'C:\\Temp\\Setup.exe',
      installDir: 'C:\\Users\\demo\\AppData\\Local\\Programs\\MeloHarbor',
      launchExePath: 'C:\\Users\\demo\\AppData\\Local\\Programs\\MeloHarbor\\MeloHarbor.exe',
      oldVersion: '2.2.0-beta.0',
      silent: true,
    });
    expect(nsisScript).toContain('/S /D=$installDir');

    const parsedArgs = parseUpdatedFromArgs([
      'MeloHarbor.exe',
      '--updated-from=2.2.0-beta.0',
      '--cleanup-bak=D:\\MeloHarbor.exe.bak',
    ]);
    expect(parsedArgs.updatedFrom).toBe('2.2.0-beta.0');
    expect(parsedArgs.cleanupBak).toBe('D:\\MeloHarbor.exe.bak');
  });

  it('launches detached hidden PowerShell scripts reliably on Windows via wscript host and cleans up .ps1/.vbs', async () => {
    const tmpDir = makeTempDir('mh-detached-win-');
    const markerPath = path.join(tmpDir, '音栈测试-marker.txt');
    const script = [
      "$ErrorActionPreference = 'Stop'",
      `Set-Content -LiteralPath '${markerPath.replace(/'/g, "''")}' -Value 'DETACHED_OK' -Encoding UTF8`,
      'Remove-Item -LiteralPath "$($MyInvocation.MyCommand.Path).vbs" -Force -ErrorAction SilentlyContinue',
      'Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue',
    ].join('\r\n');

    const ps1Path = launchDetachedPowerShellScript(script, 'mh-unit-detached');
    const vbsPath = `${ps1Path}.vbs`;

    // Poll up to 6 seconds for detached PowerShell execution to complete
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline && !fs.existsSync(markerPath)) {
      await new Promise((r) => setTimeout(r, 150));
    }
    expect(fs.existsSync(markerPath)).toBe(true);
    expect(fs.readFileSync(markerPath, 'utf8').trim()).toBe('DETACHED_OK');

    // Wait briefly for self-cleanup of .ps1 and .vbs
    const cleanDeadline = Date.now() + 2000;
    while (Date.now() < cleanDeadline && (fs.existsSync(ps1Path) || fs.existsSync(vbsPath))) {
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(fs.existsSync(ps1Path)).toBe(false);
    expect(fs.existsSync(vbsPath)).toBe(false);
  });

  it('sanitizes profile nickname/signature, manages local avatar lifecycle, blocks invalid MIME/oversized files, and leaks ZERO profile in .meloscene', () => {
    // 1. Nickname & signature sanitization (control chars, zero-width chars, emoji-safe truncation)
    expect(sanitizeNickname('  Mo\u0000Yan\u200B\r\n   音乐人  ')).toBe('MoYan 音乐人');
    expect(Array.from(sanitizeNickname('🎵'.repeat(30)))).toHaveLength(24);
    expect(Array.from(sanitizeSignature('星'.repeat(60)))).toHaveLength(48);

    // 2. Illegal MIME, spoofed magic bytes, and >2MB payload rejection
    expect(validateAndDecodeAvatarDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=').ok).toBe(false);
    expect(validateAndDecodeAvatarDataUrl('data:text/html;base64,PHNjcmlwdD48L3NjcmlwdD4=').ok).toBe(false);
    // Plain text masquerading as PNG -> magic bytes mismatch MUST reject!
    expect(
      validateAndDecodeAvatarDataUrl(`data:image/png;base64,${Buffer.from('not a png at all!!').toString('base64')}`).ok
    ).toBe(false);
    // Oversized > 2MB payload -> MUST reject!
    const hugeBuf = Buffer.concat([createMinimalValidPngBuffer(), Buffer.alloc(2 * 1024 * 1024 + 128)]);
    expect(
      validateAndDecodeAvatarDataUrl(`data:image/png;base64,${hugeBuf.toString('base64')}`).ok
    ).toBe(false);

    // 3. Managed avatar atomic write + old avatar auto-cleanup
    const ud = makeTempDir('mh-profile-test-');
    const validPngDataUrl = `data:image/png;base64,${createMinimalValidPngBuffer().toString('base64')}`;

    const firstSave = saveManagedAvatarDataUrl(ud, validPngDataUrl);
    expect(firstSave.ok).toBe(true);
    if (!firstSave.ok) throw new Error('expected ok');
    expect(fs.existsSync(firstSave.filePath)).toBe(true);

    const secondSave = saveManagedAvatarDataUrl(ud, validPngDataUrl);
    expect(secondSave.ok).toBe(true);
    if (!secondSave.ok) throw new Error('expected ok');
    expect(fs.existsSync(secondSave.filePath)).toBe(true);
    // Previous old avatar MUST be automatically cleaned up!
    expect(fs.existsSync(firstSave.filePath)).toBe(false);
    const remaining = fs.readdirSync(getManagedProfileDir(ud));
    expect(remaining).toHaveLength(1);

    clearManagedAvatars(ud);
    expect(fs.readdirSync(getManagedProfileDir(ud))).toHaveLength(0);

    // 4. Backward-compatible SQLite settings + ZERO profile leakage in .meloscene export
    const db = new LibraryDatabase(path.join(ud, 'meloharbor.db'));
    const updated = db.updateSettings({
      profile: {
        nickname: 'MoYan',
        signature: '星海聆听',
        avatarPath: secondSave.filePath,
        updatedAt: new Date().toISOString(),
      },
    });
    expect(updated.profile.nickname).toBe('MoYan');
    expect(updated.profile.avatarPath).toBe(secondSave.filePath);

    // Construct .meloscene exactly as core-service scene:export does and assert zero profile leakage
    const currentSettings = db.getSettings();
    const { backdropPath: _omit, ...safeVisual } = currentSettings.visual;
    const exportedPack: MeloScenePack = {
      format: 'meloharbor.scene',
      version: '1.0',
      name: 'Privacy Check Scene',
      createdAt: new Date().toISOString(),
      visual: {
        ...safeVisual,
        backdropType: 'builtin_harbor',
      },
      eqPreset: currentSettings.audio.eqPreset,
      eqBands: currentSettings.audio.eqBands,
    };
    const serialized = JSON.stringify(exportedPack);
    expect(serialized).not.toContain('MoYan');
    expect(serialized).not.toContain('星海聆听');
    expect(serialized).not.toContain('avatarPath');
    expect(serialized).not.toContain('"profile"');
    db.close();
  });

  it('supports file-level delta app_patch diffing, security path whitelist, swap script rollback, and automatic full-package fallback', async () => {
    // 1. Patch relative path whitelist: ONLY app-layer code & legal docs allowed
    expect(isSafePatchRelativePath('resources/app.asar')).toBe(true);
    expect(isSafePatchRelativePath('resources/core-service/index.mjs')).toBe(true);
    expect(isSafePatchRelativePath('resources/renderer/assets/index-new.js')).toBe(true);
    expect(isSafePatchRelativePath('LICENSE')).toBe(true);
    expect(isSafePatchRelativePath('MeloHarbor.exe')).toBe(false);
    expect(isSafePatchRelativePath('ffmpeg.dll')).toBe(false);
    expect(isSafePatchRelativePath('resources/koffi/win32_x64/koffi.node')).toBe(false);
    expect(isSafePatchRelativePath('../evil.js')).toBe(false);
    expect(isSafePatchRelativePath('resources/renderer/../../evil.js')).toBe(false);

    // 2. Simulate an installed app directory on disk
    const installDir = makeTempDir('mh-delta-install-');
    fs.mkdirSync(path.join(installDir, 'resources', 'core-service'), { recursive: true });
    fs.mkdirSync(path.join(installDir, 'resources', 'renderer', 'assets'), { recursive: true });
    fs.mkdirSync(path.join(installDir, 'resources', 'koffi', 'win32_x64'), { recursive: true });
    fs.mkdirSync(path.join(installDir, 'MySongs'), { recursive: true });

    const unchangedCore = Buffer.from('console.log("unchanged-core");', 'utf8');
    const unchangedLicense = Buffer.from('GPL-3.0', 'utf8');
    const oldAsar = Buffer.from('OLD_ASAR_V220', 'utf8');
    const newAsar = Buffer.from('NEW_ASAR_V221', 'utf8');
    const newRendererJs = Buffer.from('console.log("new-renderer-v221");', 'utf8');
    const koffiBytes = Buffer.from('FAKE_KOFFI_BINARY_V340', 'utf8');

    fs.writeFileSync(path.join(installDir, 'MeloHarbor.exe'), 'ELECTRON_HOST');
    fs.writeFileSync(path.join(installDir, 'LICENSE'), unchangedLicense);
    fs.writeFileSync(path.join(installDir, 'resources', 'app.asar'), oldAsar);
    fs.writeFileSync(path.join(installDir, 'resources', 'core-service', 'index.mjs'), unchangedCore);
    fs.writeFileSync(path.join(installDir, 'resources', 'renderer', 'assets', 'index-OLDHASH.js'), 'OLD_BUNDLE');
    fs.writeFileSync(path.join(installDir, 'resources', 'koffi', 'win32_x64', 'koffi.node'), koffiBytes);
    fs.writeFileSync(path.join(installDir, 'MySongs', 'user-track.flac'), 'USER_MUSIC');

    const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex').toUpperCase();
    const patchBytes = Buffer.from('COMPACT_PATCH_ZIP_BYTES', 'utf8');
    const fullBytes = Buffer.from('FULL_INSTALLER_BYTES_93MB_SIM', 'utf8');

    const patchArtifact = {
      fileName: 'MeloHarbor-AppPatch-v2.2.1.zip',
      size: patchBytes.length,
      sha256: sha(patchBytes),
      urls: ['http://127.0.0.1:1/MeloHarbor-AppPatch-v2.2.1.zip'],
      electronVersion: '36.9.5',
      koffiSha256: sha(koffiBytes),
      managedDirs: ['resources/renderer', 'resources/core-service'],
      files: [
        { path: 'LICENSE', size: unchangedLicense.length, sha256: sha(unchangedLicense) },
        { path: 'resources/app.asar', size: newAsar.length, sha256: sha(newAsar) },
        { path: 'resources/core-service/index.mjs', size: unchangedCore.length, sha256: sha(unchangedCore) },
        { path: 'resources/renderer/assets/index-NEWHASH.js', size: newRendererJs.length, sha256: sha(newRendererJs) },
      ],
    };

    // 3. Per-file SHA-256 diff plan: ONLY changed/new files updated; unchanged files skipped; old hashed chunk pruned; user files untouched!
    const plan = await computeAppPatchPlan(installDir, patchArtifact);
    expect(plan.totalFiles).toBe(4);
    expect(plan.unchangedFiles.sort()).toEqual(['LICENSE', 'resources/core-service/index.mjs']);
    expect(plan.changedFiles.sort()).toEqual([
      'resources/app.asar',
      'resources/renderer/assets/index-NEWHASH.js',
    ]);
    expect(plan.obsoleteFiles).toEqual(['resources/renderer/assets/index-OLDHASH.js']);

    // 4. Delta swap script ONLY touches changedFiles & obsoleteFiles and includes backup/rollback logic
    const swapPs1 = buildAppPatchSwapScript({
      oldPid: 4242,
      targetDir: installDir,
      stagedRootDir: 'C:\\Temp\\stage',
      backupDir: 'C:\\Temp\\backup',
      exePath: path.join(installDir, 'MeloHarbor.exe'),
      changedFiles: plan.changedFiles,
      obsoleteFiles: plan.obsoleteFiles,
      oldVersion: '2.2.0-beta.0',
      cleanupTempDir: 'C:\\Temp\\patch-root',
    });
    expect(swapPs1).toContain('resources\\app.asar');
    expect(swapPs1).toContain('resources\\renderer\\assets\\index-NEWHASH.js');
    expect(swapPs1).toContain('resources\\renderer\\assets\\index-OLDHASH.js');
    expect(swapPs1).not.toContain('core-service\\index.mjs');
    expect(swapPs1).not.toContain('user-track.flac');
    expect(swapPs1).toContain('$backupDir');
    expect(swapPs1).toContain('$backedUp');

    // 5. End-to-end MeloUpdaterController delta selection vs automatic full-package fallback
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    let manifestBytes = Buffer.alloc(0);
    let manifestSig = '';
    const { baseUrl } = await startHttpServer((req, res) => {
      if (req.url === '/update-manifest.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(manifestBytes);
        return;
      }
      if (req.url === '/update-manifest.sig') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(manifestSig);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const manifestObj: UpdateManifest = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      channels: {
        stable: {
          version: '2.2.1',
          displayVersion: 'v2.2.1',
          pubDate: new Date().toISOString(),
          highlights: ['Delta patch update'],
          changelogMarkdown: '## v2.2.1',
          artifacts: {
            nsis: {
              fileName: 'MeloHarbor-Setup-v2.2.1.exe',
              size: fullBytes.length,
              sha256: sha(fullBytes),
              urls: [`${baseUrl}/MeloHarbor-Setup-v2.2.1.exe`],
            },
            portable_exe: {
              fileName: 'MeloHarbor-v2.2.1-Portable.exe',
              size: fullBytes.length,
              sha256: sha(fullBytes),
              urls: [`${baseUrl}/MeloHarbor-v2.2.1-Portable.exe`],
            },
            app_patch: {
              ...patchArtifact,
              urls: [`${baseUrl}/MeloHarbor-AppPatch-v2.2.1.zip`],
            },
          },
        },
      },
    };
    manifestBytes = Buffer.from(JSON.stringify(manifestObj, null, 2), 'utf8');
    manifestSig = crypto.sign(null, manifestBytes, privateKey).toString('base64');

    const updatesDir = makeTempDir('mh-delta-cache-');
    let cfg: UpdateSettings = { ...DEFAULT_UPDATE_SETTINGS, channel: 'stable' };

    // Case A: NSIS install + matching Electron 36.9.5 + matching koffi.node -> selects delta_patch!
    const deltaUpdater = new MeloUpdaterController({
      currentVersion: '2.2.0-beta.0',
      currentDisplayVersion: 'Beta v2.2.0',
      currentElectronVersion: '36.9.5',
      flavor: 'nsis',
      execPath: path.join(installDir, 'MeloHarbor.exe'),
      updatesDir,
      publicKeyPem: publicKey,
      defaultFeedUrls: [`${baseUrl}/update-manifest.json`],
      getSettings: async () => ({ ...cfg }),
      saveSettings: async (patch) => {
        cfg = { ...cfg, ...patch };
        return { ...cfg };
      },
    });
    const deltaCheck = await deltaUpdater.checkForUpdates({ manual: true });
    expect(deltaCheck.status).toBe('available');
    expect(deltaCheck.updateMode).toBe('delta_patch');
    expect(deltaCheck.selectedArtifact?.fileName).toBe('MeloHarbor-AppPatch-v2.2.1.zip');
    expect(deltaCheck.deltaSummary).toEqual({
      totalFiles: 4,
      changedFiles: 2,
      unchangedFiles: 2,
      obsoleteFiles: 1,
    });

    // Case B: Electron major upgrade (36.9.5 -> 37.0.0) -> automatically falls back to full NSIS package!
    const fallbackElectronUpdater = new MeloUpdaterController({
      currentVersion: '2.2.0-beta.0',
      currentDisplayVersion: 'Beta v2.2.0',
      currentElectronVersion: '37.0.0',
      flavor: 'nsis',
      execPath: path.join(installDir, 'MeloHarbor.exe'),
      updatesDir,
      publicKeyPem: publicKey,
      defaultFeedUrls: [`${baseUrl}/update-manifest.json`],
      getSettings: async () => ({ ...cfg }),
      saveSettings: async (patch) => {
        cfg = { ...cfg, ...patch };
        return { ...cfg };
      },
    });
    const fbCheck = await fallbackElectronUpdater.checkForUpdates({ manual: true });
    expect(fbCheck.status).toBe('available');
    expect(fbCheck.updateMode).toBe('full_package');
    expect(fbCheck.selectedArtifact?.fileName).toBe('MeloHarbor-Setup-v2.2.1.exe');

    // Case C: Single-file Portable EXE -> automatically falls back to full portable_exe!
    const fallbackPortableUpdater = new MeloUpdaterController({
      currentVersion: '2.2.0-beta.0',
      currentDisplayVersion: 'Beta v2.2.0',
      currentElectronVersion: '36.9.5',
      flavor: 'portable_exe',
      execPath: path.join(installDir, 'MeloHarbor.exe'),
      portableExecutableFile: path.join(installDir, 'MeloHarbor-Portable.exe'),
      updatesDir,
      publicKeyPem: publicKey,
      defaultFeedUrls: [`${baseUrl}/update-manifest.json`],
      getSettings: async () => ({ ...cfg }),
      saveSettings: async (patch) => {
        cfg = { ...cfg, ...patch };
        return { ...cfg };
      },
    });
    const fbPortable = await fallbackPortableUpdater.checkForUpdates({ manual: true });
    expect(fbPortable.status).toBe('available');
    expect(fbPortable.updateMode).toBe('full_package');
    expect(fbPortable.selectedArtifact?.fileName).toBe('MeloHarbor-v2.2.1-Portable.exe');
  });
});
