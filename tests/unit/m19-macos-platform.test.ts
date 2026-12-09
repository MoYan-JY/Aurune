// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DESKTOP_SETTINGS,
  DEFAULT_MAC_UPDATE_FEED_URLS,
  MAC_APP_SEMVER,
  MAC_APP_VERSION,
  type UpdateChannelRelease,
  type UpdateManifest,
} from '@meloharbor/shared';
import { LibraryDatabase } from '@meloharbor/library';
import {
  buildLocalFileUrl,
  checkFreeDiskSpace,
  clampWindowBoundsToDisplays,
  createDeepLinkRateLimiter,
  createOpenFileBatchQueue,
  detectMacInstallLocationNotice,
  formatMacMenuBarLyric,
  getPlatformChromeUserAgent,
  isAllowedExternalUrl,
  isAllowedProviderLoginNavigation,
  isAllowedSessionPermission,
  parseSafeAuruneDeepLink,
  resolveRebuildableCacheRoot,
  sanitizeLogText,
} from '../../apps/desktop/src/macos-security.js';
import {
  allowLocalFile,
  allowRootDirectory,
  authorizeDroppedOrOpenedPaths,
  createLocalProtocolPolicy,
  isForbiddenRootDirectory,
  validateRequestedPath,
} from '../../apps/desktop/src/protocol-core.js';
import {
  buildMpvExclusiveArgs,
  createPrivateMpvIpcEndpoint,
  getDefaultMpvCandidates,
  sanitizeCoreAudioDeviceName,
} from '../../apps/desktop/src/hifi-engine.js';
import {
  buildFfmpegVideoExportArgs,
  getDefaultFfmpegCandidates,
} from '../../apps/desktop/src/video-export.js';
import {
  isSafeManagedPatchDir,
  isSafePatchRelativePath,
  parseAndValidateManifest,
  parseCodesignInfo,
  validateZipEntryNames,
  verifyMacSignatureContinuity,
  verifyManifestSignature,
} from '../../apps/desktop/src/updater-verify.js';
import {
  buildMacAppPatchSwapScript,
  buildMacFullZipSwapScript,
  detectInstallFlavor,
  escapePosixSingleQuoted,
  resolveMacAppBundlePath,
} from '../../apps/desktop/src/updater-install.js';
import { selectBestDeliveryForFlavor } from '../../apps/desktop/src/updater.js';
import {
  buildMacElectronBuilderConfig,
  buildMacFirstOpenGuideText,
} from '../../scripts/package-mac.mjs';

const REPO_ROOT = path.resolve(__dirname, '../..');

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('M19 — macOS Platform Architecture & Four Security Domains (v3.2)', () => {
  describe('1. Entitlements, Electron 45 Fuses, Info.plist & Zero-Secret CI Guardrails', () => {
    it('build/entitlements.mac.plist enforces ultra-minimal Hardened Runtime permissions', () => {
      const plistPath = path.join(REPO_ROOT, 'build', 'entitlements.mac.plist');
      expect(fs.existsSync(plistPath)).toBe(true);
      const rawXml = fs.readFileSync(plistPath, 'utf8');
      const xml = rawXml.replace(/<!--[\s\S]*?-->/g, '');
      const keys = [...xml.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]);

      // Exact minimal entitlement set ONLY
      expect(keys).toEqual([
        'com.apple.security.cs.allow-jit',
        'com.apple.security.cs.allow-unsigned-executable-memory',
        'com.apple.security.network.client',
        'com.apple.security.network.server',
      ]);

      // Strictly forbidden dangerous / privacy-invasive entitlements
      expect(xml).not.toContain('com.apple.security.cs.disable-library-validation');
      expect(xml).not.toContain('com.apple.security.cs.allow-dyld-environment-variables');
      expect(xml).not.toContain('com.apple.security.get-task-allow');
      expect(xml).not.toContain('com.apple.security.device.audio-input');
      expect(xml).not.toContain('com.apple.security.device.microphone');
      expect(xml).not.toContain('com.apple.security.device.camera');
      expect(xml).not.toContain('com.apple.security.device.bluetooth');
    });

    it('package-mac.mjs configures Info.plist securely, enables 6 Fuses with resetAdHocDarwinSignature, and uses precise quarantine guidance', () => {
      const cfg = buildMacElectronBuilderConfig({
        stageDir: '/tmp/stage',
        releaseDir: '/tmp/release',
        electronVersion: '45.6.1',
        iconIcns: '/tmp/icon.icns',
        dmgBgPath: '/tmp/dmg-bg.png',
        entitlementsPath: path.join(REPO_ROOT, 'build', 'entitlements.mac.plist'),
        artifactVersionTag: 'Beta-v1.0.0',
        arch: 'arm64',
        firstOpenGuidePath: '/tmp/guide.txt',
        hasAppleDeveloperCert: false,
        hasNotarizeEnv: false,
      });

      expect(cfg.appId).toBe('com.aurune.player');
      expect(cfg.productName).toBe('Aurune');
      expect(cfg.mac.hardenedRuntime).toBe(true);
      expect(cfg.mac.extendInfo.LSMinimumSystemVersion).toBe('12.0');
      expect(cfg.mac.extendInfo.LSApplicationCategoryType).toBe('public.app-category.music');
      expect(cfg.mac.extendInfo.NSHighResolutionCapable).toBe(true);
      expect(cfg.mac.extendInfo.NSRequiresAquaSystemAppearance).toBe(false);
      expect(cfg.mac.extendInfo.NSPrefersDisplaySafeAreaCompatibilityMode).toBe(false);
      expect(cfg.mac.extendInfo.NSSupportsAutomaticGraphicsSwitching).toBe(true);
      expect(cfg.mac.extendInfo.NSQuitAlwaysKeepsWindows).toBe(false);
      expect(cfg.mac.extendInfo.NSLocalNetworkUsageDescription).toContain('Aurune');
      expect(cfg.mac.extendInfo.NSAppTransportSecurity).toEqual({ NSAllowsLocalNetworking: true });
      expect((cfg.mac.extendInfo.NSAppTransportSecurity as Record<string, unknown>).NSAllowsArbitraryLoads).toBeUndefined();
      expect(cfg.mac.extendInfo.CFBundleURLTypes[0].CFBundleURLSchemes).toEqual(['aurune']);
      expect(cfg.mac.extendInfo.CFBundleDocumentTypes.length).toBeGreaterThanOrEqual(1);
      expect(cfg.mac.extendInfo.CFBundleDocumentTypes[0].CFBundleTypeExtensions).toEqual(
        expect.arrayContaining(['flac', 'mp3', 'wav', 'm4a', 'aiff'])
      );

      // Verify Electron 45 Security Fuses + resetAdHocDarwinSignature in package-mac.mjs source
      const pkgScript = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'package-mac.mjs'), 'utf8');
      expect(pkgScript).toContain('resetAdHocDarwinSignature: true');
      expect(pkgScript).toContain('FuseV1Options.RunAsNode');
      expect(pkgScript).toContain('FuseV1Options.EnableCookieEncryption');
      expect(pkgScript).toContain('FuseV1Options.EnableNodeOptionsEnvironmentVariable');
      expect(pkgScript).toContain('FuseV1Options.EnableNodeCliInspectArguments');
      expect(pkgScript).toContain('FuseV1Options.EnableEmbeddedAsarIntegrityValidation');
      expect(pkgScript).toContain('FuseV1Options.OnlyLoadAppFromAsar');
      expect(pkgScript).toContain('getCurrentFuseWire');

      // Verify community first-open guidance uses ONLY precise quarantine removal (NEVER xattr -cr)
      const guide = buildMacFirstOpenGuideText(MAC_APP_VERSION);
      expect(guide).toContain('隐私与安全性');
      expect(guide).toContain('xattr -d -r com.apple.quarantine /Applications/Aurune.app');
      expect(guide).not.toContain('xattr -cr');

      // Monochrome template tray icons exist on disk
      expect(fs.existsSync(path.join(REPO_ROOT, 'assets', 'brand', 'trayTemplate.png'))).toBe(true);
      expect(fs.existsSync(path.join(REPO_ROOT, 'assets', 'brand', 'trayTemplate@2x.png'))).toBe(true);
    });

    it('.github/workflows/mac-release.yml enforces zero-secret PR isolation, SHA-pinned Actions, offline Ed25519 key red line, and 8s real launch smoke test', () => {
      const wfPath = path.join(REPO_ROOT, '.github', 'workflows', 'mac-release.yml');
      expect(fs.existsSync(wfPath)).toBe(true);
      const yml = fs.readFileSync(wfPath, 'utf8');

      expect(yml).toContain('runs-on: macos-14');
      expect(yml).not.toMatch(/^\s*pull_request\s*:/m);
      expect(yml).not.toContain('AURUNE_UPDATE_PRIVATE_KEY');
      expect(yml).not.toContain('MELOHARBOR_UPDATE_PRIVATE_KEY');
      expect(yml).toContain('draft: true');
      expect(yml).toContain('--unsigned');
      expect(yml).toContain('if: always()');
      expect(yml).toContain('delete-keychain');
      expect(yml).toContain('lipo -info');
      expect(yml).toContain('codesign --verify');
      expect(yml).toContain('sleep 8');

      // Every `uses:` action must be pinned to a full 40-char commit SHA (no floating @v4 tags!)
      const usesMatches = [...yml.matchAll(/^\s*uses:\s*([^\s#]+)/gm)].map((m) => m[1]);
      expect(usesMatches.length).toBeGreaterThanOrEqual(4);
      for (const ref of usesMatches) {
        expect(ref).toMatch(/@[0-9a-f]{40}$/);
      }
    });
  });

  describe('2. Four Security Domains (Deep Links, External URLs, Permissions, Path & Log Privacy)', () => {
    it('buildLocalFileUrl produces standards-compliant 3-slash file:// URLs (fixes macOS 4-slash bug)', () => {
      const sample = buildLocalFileUrl(path.join(REPO_ROOT, 'apps', 'renderer', 'dist', 'index.html'), 'stage');
      expect(sample.startsWith('file:///')).toBe(true);
      expect(sample.startsWith('file:////')).toBe(false);
      expect(sample.endsWith('#stage')).toBe(true);
    });

    it('parseSafeAuruneDeepLink strictly enforces allowlist and blocks injection / query / traversal / >512B', () => {
      expect(parseSafeAuruneDeepLink('aurune://focus')).toEqual({ ok: true, kind: 'focus' });
      expect(parseSafeAuruneDeepLink('aurune://playback/toggle')).toEqual({
        ok: true,
        kind: 'playback',
        command: 'toggle',
      });
      expect(parseSafeAuruneDeepLink('aurune://playback/next')).toEqual({
        ok: true,
        kind: 'playback',
        command: 'next',
      });
      expect(parseSafeAuruneDeepLink('aurune://stage/open')).toEqual({
        ok: true,
        kind: 'stage',
        action: 'open',
      });
      expect(parseSafeAuruneDeepLink('aurune://stage/mode/nebula_vortex')).toEqual({
        ok: true,
        kind: 'stage',
        action: 'mode',
        modeId: 'nebula_vortex',
      });

      // Attack payloads must ALL fail closed
      const malicious = [
        'aurune://open/file?path=/etc/passwd',
        'aurune://playback/toggle?token=leak',
        'aurune://focus#xss',
        'aurune://stage/mode/../../etc/passwd',
        'aurune://stage/mode/evil%2Fpath',
        'aurune://http://evil.com/pwn',
        'aurune://user:pass@focus',
        'https://github.com/MoYan-JY/Aurune',
        `aurune://stage/mode/${'a'.repeat(600)}`,
      ];
      for (const url of malicious) {
        expect(parseSafeAuruneDeepLink(url).ok).toBe(false);
      }
    });

    it('deep link rate limiter & open-file batch queue enforce anti-DoS ceilings', () => {
      const allow = createDeepLinkRateLimiter(3, 1000);
      expect(allow(1000)).toBe(true);
      expect(allow(1100)).toBe(true);
      expect(allow(1200)).toBe(true);
      expect(allow(1300)).toBe(false);
      expect(allow(2100)).toBe(true);

      const flushed: string[][] = [];
      const queue = createOpenFileBatchQueue((batch) => flushed.push(batch), { delayMs: 20, maxBatch: 5 });
      for (let i = 0; i < 12; i += 1) {
        queue.push(`/Users/alice/Music/track-${i}.flac`);
      }
      queue.flushNow();
      expect(flushed).toHaveLength(1);
      expect(flushed[0]).toHaveLength(5);
      queue.dispose();
    });

    it('isAllowedExternalUrl allows only https and loopback http, blocking file/smb/afp/applescript/javascript', () => {
      expect(isAllowedExternalUrl('https://github.com/MoYan-JY/Aurune')).toBe(true);
      expect(isAllowedExternalUrl('http://127.0.0.1:19735/stage')).toBe(true);
      expect(isAllowedExternalUrl('http://localhost:8080/')).toBe(true);

      const forbidden = [
        'file:///etc/passwd',
        'smb://192.168.1.5/share',
        'afp://nas.local/music',
        'applescript://com.apple.scripteditor',
        'javascript:alert(1)',
        'data:text/html,<script>alert(1)</script>',
        'http://evil.example.com/phish',
        'https://user:secret@github.com/MoYan-JY/Aurune',
      ];
      for (const bad of forbidden) {
        expect(isAllowedExternalUrl(bad)).toBe(false);
      }
    });

    it('deny-by-default Chromium session permissions protect AirPods HFP and isolate provider login partitions', () => {
      expect(isAllowedSessionPermission('fullscreen', true)).toBe(true);
      expect(isAllowedSessionPermission('clipboard-sanitized-write', true)).toBe(true);
      expect(isAllowedSessionPermission('speaker-selection', true)).toBe(true);
      expect(isAllowedSessionPermission('media', true)).toBe(false);
      expect(isAllowedSessionPermission('geolocation', true)).toBe(false);
      expect(isAllowedSessionPermission('usb', true)).toBe(false);
      expect(isAllowedSessionPermission('hid', true)).toBe(false);
      expect(isAllowedSessionPermission('bluetooth', true)).toBe(false);
      expect(isAllowedSessionPermission('openExternal', true)).toBe(false);

      // Provider login partitions deny EVERYTHING
      expect(isAllowedSessionPermission('fullscreen', false)).toBe(false);
      expect(isAllowedSessionPermission('clipboard-sanitized-write', false)).toBe(false);
      expect(isAllowedSessionPermission('speaker-selection', false)).toBe(false);
      expect(isAllowedSessionPermission('media', false)).toBe(false);

      // Provider login navigation allowlist
      expect(isAllowedProviderLoginNavigation('https://music.163.com/login')).toBe(true);
      expect(isAllowedProviderLoginNavigation('https://y.qq.com/portal/profile.html')).toBe(true);
      expect(isAllowedProviderLoginNavigation('https://evil.phishing.example/login')).toBe(false);
      expect(isAllowedProviderLoginNavigation('http://music.163.com/login')).toBe(false);
      expect(isAllowedProviderLoginNavigation('file:///etc/passwd')).toBe(false);
    });

    it('sanitizeLogText redacts macOS /Users/<user>, Windows user paths, Cookies, Bearer tokens, and Subsonic credentials', () => {
      const raw =
        'Error at /Users/moyan/Music/secret.flac Cookie: MUSIC_U=abcdef12345 Authorization: Bearer eyJhbGciOi ' +
        'url=https://nas.local/rest/ping?u=admin&t=deadbeef&s=salt123 obsToken=tok999';
      const clean = sanitizeLogText(raw);
      expect(clean).not.toContain('/Users/moyan/');
      expect(clean).toContain('/Users/<user>/');
      expect(clean).not.toContain('abcdef12345');
      expect(clean).not.toContain('eyJhbGciOi');
      expect(clean).not.toContain('deadbeef');
      expect(clean).not.toContain('salt123');
      expect(clean).not.toContain('tok999');
    });

    it('detects DMG /Volumes and Gatekeeper /AppTranslocation launches, clamps multi-display bounds, and separates macOS Caches', () => {
      expect(
        detectMacInstallLocationNotice('/Volumes/Aurune 1.0.0/Aurune.app/Contents/MacOS/Aurune', 'darwin')?.kind
      ).toBe('dmg_volume');
      expect(
        detectMacInstallLocationNotice(
          '/private/var/folders/xx/T/AppTranslocation/ABCD-1234/d/Aurune.app/Contents/MacOS/Aurune',
          'darwin'
        )?.kind
      ).toBe('app_translocation');
      expect(
        detectMacInstallLocationNotice('/Applications/Aurune.app/Contents/MacOS/Aurune', 'darwin')
      ).toBeNull();
      expect(
        detectMacInstallLocationNotice('C:\\Program Files\\Aurune\\Aurune.exe', 'win32')
      ).toBeNull();

      // Unplugged 4K monitor off-screen coordinate gets clamped to primary display
      const clamped = clampWindowBoundsToDisplays(
        { x: 4200, y: 1800, width: 1400, height: 900 },
        [{ x: 0, y: 25, width: 1728, height: 1080 }],
        { x: 0, y: 25, width: 1728, height: 1080 }
      );
      expect(clamped.x).toBeGreaterThanOrEqual(0);
      expect(clamped.y).toBeGreaterThanOrEqual(25);
      expect(clamped.x + clamped.width).toBeLessThanOrEqual(1728);

      // macOS rebuildable cache root separation
      expect(
        resolveRebuildableCacheRoot('/Users/alice/Library/Application Support/Aurune', 'darwin', '/Users/alice')
      ).toContain('com.aurune.player');
      expect(checkFreeDiskSpace(REPO_ROOT, 1).ok).toBe(true);
    });

    it('protocol-core forbids system/home root drops, handles NFC/NFD & realpath, and isolates NTFS ADS check to win32', () => {
      // System & home roots strictly blocked
      for (const root of ['/', '~', '/Users', '/Users/alice', '/System', '/Library', '/Applications', '/Volumes']) {
        expect(isForbiddenRootDirectory(root, { platform: 'darwin', homeDir: '/Users/alice' })).toBe(true);
      }
      expect(isForbiddenRootDirectory('/Users/alice/Music', { platform: 'darwin', homeDir: '/Users/alice' })).toBe(false);
      expect(isForbiddenRootDirectory('C:\\', { platform: 'win32', homeDir: 'C:\\Users\\alice' })).toBe(true);
      expect(isForbiddenRootDirectory('C:\\Users\\alice', { platform: 'win32', homeDir: 'C:\\Users\\alice' })).toBe(true);
      expect(isForbiddenRootDirectory('C:\\Users\\alice\\Music', { platform: 'win32', homeDir: 'C:\\Users\\alice' })).toBe(false);

      // Create temp directory with a valid FLAC file + non-audio file to test authorizeDroppedOrOpenedPaths
      const dir = makeTempDir('aurune-m19-proto-');
      try {
        const musicDir = path.join(dir, 'Music');
        fs.mkdirSync(musicDir, { recursive: true });
        const flacPath = path.join(musicDir, 'caf\u00e9.flac');
        const txtPath = path.join(musicDir, 'notes.txt');
        fs.writeFileSync(flacPath, 'fake-flac');
        fs.writeFileSync(txtPath, 'secret');

        const darwinPolicy = createLocalProtocolPolicy([], 'darwin');
        expect(allowRootDirectory(darwinPolicy, '/')).toBe(false);
        expect(allowRootDirectory(darwinPolicy, '/Users/alice')).toBe(false);

        const auth = authorizeDroppedOrOpenedPaths(darwinPolicy, [flacPath, txtPath, '/Users/alice']);
        expect(auth.acceptedPaths).toEqual([path.resolve(flacPath)]);
        expect(auth.rejectedPaths).toContain(txtPath);
        expect(auth.rejectedPaths).toContain('/Users/alice');

        // NFD-encoded request matches NFC-registered file!
        const nfdFlacPath = path.join(musicDir, 'cafe\u0301.flac');
        allowLocalFile(darwinPolicy, flacPath);
        const nfdCheck = validateRequestedPath(darwinPolicy, nfdFlacPath);
        expect(nfdCheck.ok).toBe(true);

        // Win32 still rejects NTFS `:` ADS streams
        const winPolicy = createLocalProtocolPolicy([musicDir], 'win32');
        const adsCheck = validateRequestedPath(winPolicy, `${flacPath}:hidden.flac`);
        expect(adsCheck.ok).toBe(false);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe('3. CoreAudio Exclusive, 0o700 Private mpv Socket, VideoToolbox & macOS UX Helpers', () => {
    it('builds safe CoreAudio exclusive mpv arguments and blocks CLI flag injection', () => {
      expect(getDefaultMpvCandidates('darwin')).toContain('/opt/homebrew/bin/mpv');
      expect(getDefaultMpvCandidates('darwin')).toContain('/Applications/mpv.app/Contents/MacOS/mpv');
      expect(getDefaultFfmpegCandidates('darwin')).toContain('/opt/homebrew/bin/ffmpeg');

      expect(sanitizeCoreAudioDeviceName('AppleUSBAudioEngine:DAC')).toBe('coreaudio/AppleUSBAudioEngine:DAC');
      expect(sanitizeCoreAudioDeviceName('--script=/tmp/evil.lua')).toBe('auto');
      expect(sanitizeCoreAudioDeviceName('DAC;rm -rf /')).toBe('coreaudio/DACrm -rf /');

      const args = buildMpvExclusiveArgs({
        pipeName: '/tmp/ah-test/s.sock',
        exclusiveMode: true,
        audioDevice: 'USB DAC 192k',
        platform: 'darwin',
      });
      expect(args).toContain('--ao=coreaudio');
      expect(args).toContain('--audio-exclusive=yes');
      expect(args).toContain('--coreaudio-change-physical-format=yes');
      expect(args).toContain('--audio-device=coreaudio/USB DAC 192k');
    });

    it('createPrivateMpvIpcEndpoint uses isolated 0o700 directory under 104 bytes on darwin (never bare /tmp/*.sock)', () => {
      const ep = createPrivateMpvIpcEndpoint('darwin');
      try {
        expect(ep.cleanupDir).toBeTruthy();
        expect(path.dirname(ep.socketPath)).toBe(ep.cleanupDir);
        expect(path.dirname(ep.socketPath)).not.toBe('/tmp');
        expect(Buffer.byteLength(ep.socketPath, 'utf8')).toBeLessThan(104);
        expect(fs.existsSync(ep.cleanupDir!)).toBe(true);
      } finally {
        if (ep.cleanupDir) {
          fs.rmSync(ep.cleanupDir, { recursive: true, force: true });
        }
      }
    });

    it('prioritizes Apple Silicon h264_videotoolbox before h264_nvenc/libx264 and supports CPU fallback', () => {
      const baseCaps = {
        ffmpegAvailable: true,
        ffmpegPath: '/opt/homebrew/bin/ffmpeg',
        ffmpegVersion: '7.1',
        hasRawvideo: true,
        hasH264Nvenc: true,
        hasHevcNvenc: false,
        hasH264VideoToolbox: true,
        hasHevcVideoToolbox: true,
        hasLibx264: true,
        hasProresAlpha: true,
        hasVp9Alpha: true,
      };
      const hw = buildFfmpegVideoExportArgs({
        width: 1920,
        height: 1080,
        fps: 60,
        format: 'mp4_nvenc',
        outputPath: '/tmp/out.mp4',
        caps: baseCaps,
      });
      expect(hw.encoderUsed).toBe('h264_videotoolbox');
      expect(hw.args).toContain('h264_videotoolbox');

      const cpu = buildFfmpegVideoExportArgs({
        width: 1920,
        height: 1080,
        fps: 60,
        format: 'mp4_nvenc',
        outputPath: '/tmp/out.mp4',
        caps: baseCaps,
        forceCpuH264: true,
      });
      expect(cpu.encoderUsed).toBe('libx264');
      expect(cpu.args).toContain('libx264');
    });

    it('provides macOS Chrome UA and notch-safe menu bar lyric formatting', () => {
      expect(getPlatformChromeUserAgent('darwin')).toContain('Macintosh; Intel Mac OS X');
      expect(getPlatformChromeUserAgent('win32')).toContain('Windows NT 10.0');

      expect(formatMacMenuBarLyric('这是一段很长的中文测试歌词用来验证刘海屏保护', 'off')).toBe('');
      const compact = formatMacMenuBarLyric('这是一段很长的中文测试歌词用来验证刘海屏保护', 'compact');
      expect(compact.endsWith('…')).toBe(true);
      expect(compact.length).toBeLessThanOrEqual(9);
      const wide = formatMacMenuBarLyric('短歌词测试', 'wide');
      expect(wide).toBe('短歌词测试');

      expect(DEFAULT_DESKTOP_SETTINGS.macMenuBarLyricsMode).toBe('off');
      expect(DEFAULT_DESKTOP_SETTINGS.pauseOnAudioDeviceDisconnect).toBe(true);
      expect(DEFAULT_DESKTOP_SETTINGS.launchAtLogin).toBe(false);
    });
  });

  describe('4. Independent Anti-404 macOS Updater, ASAR Dual-Track, Zip-Slip, Anti-Signature-Strip & POSIX Atomic Swap', () => {
    it('DEFAULT_MAC_UPDATE_FEED_URLS avoids /releases/latest/ 404 trap and points to Cloudflare /mac/ + mac-latest', () => {
      expect(MAC_APP_VERSION).toContain('Beta');
      expect(MAC_APP_SEMVER).toMatch(/^\d+\.\d+\.\d+/);
      expect(DEFAULT_MAC_UPDATE_FEED_URLS.length).toBeGreaterThanOrEqual(4);
      expect(DEFAULT_MAC_UPDATE_FEED_URLS[0]).toContain('/mac/manifest-mac.json');
      for (const u of DEFAULT_MAC_UPDATE_FEED_URLS) {
        expect(u.startsWith('https://')).toBe(true);
        expect(u).not.toContain('/releases/latest/');
        expect(u).toContain('manifest-mac.json');
      }
      expect(DEFAULT_MAC_UPDATE_FEED_URLS.some((u) => u.includes('/releases/download/mac-latest/'))).toBe(true);
    });

    it('verifies Ed25519 manifest-mac.json with platforms[darwin-arm64|x64], camelCase fileName, unknown forward fields, and Contents/Resources whitelist', () => {
      const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
      const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
      const sha = 'A'.repeat(64);
      const asarSha = 'B'.repeat(64);

      const manifestObj: UpdateManifest & { futureExtension?: { note: string } } = {
        schemaVersion: 1,
        platform: 'darwin',
        generatedAt: new Date().toISOString(),
        futureExtension: { note: 'forward-compatible unknown field' },
        channels: {
          stable: {
            version: '1.0.1-beta.0',
            displayVersion: 'Beta v1.0.1',
            pubDate: new Date().toISOString(),
            highlights: ['macOS release test'],
            changelogMarkdown: 'macOS release test',
            releaseNotesUrl: 'https://github.com/MoYan-JY/Aurune/releases/tag/mac-v1.0.1',
            artifacts: {},
            platforms: {
              'darwin-arm64': {
                dmg: {
                  fileName: 'Aurune-Beta-v1.0.1-macOS-arm64.dmg',
                  size: 120_000_000,
                  sha256: sha,
                  urls: ['https://github.com/MoYan-JY/Aurune/releases/download/mac-v1.0.1/Aurune-Beta-v1.0.1-macOS-arm64.dmg'],
                },
                zip: {
                  fileName: 'Aurune-Beta-v1.0.1-macOS-arm64.zip',
                  size: 115_000_000,
                  sha256: sha,
                  urls: ['https://github.com/MoYan-JY/Aurune/releases/download/mac-v1.0.1/Aurune-Beta-v1.0.1-macOS-arm64.zip'],
                },
                app_patch: {
                  fileName: 'Aurune-Beta-v1.0.1-macOS-arm64-AppPatch.zip',
                  size: 4_000_000,
                  sha256: sha,
                  urls: ['https://github.com/MoYan-JY/Aurune/releases/download/mac-v1.0.1/Aurune-Beta-v1.0.1-macOS-arm64-AppPatch.zip'],
                  electronVersion: '45.6.1',
                  asarSha256: asarSha,
                  managedDirs: ['Contents/Resources/renderer', 'Contents/Resources/core-service'],
                  files: [
                    { path: 'Contents/Resources/renderer/index.html', size: 1024, sha256: sha },
                    { path: 'Contents/Resources/core-service/index.mjs', size: 2048, sha256: sha },
                  ],
                },
              },
              'darwin-x64': {
                dmg: {
                  fileName: 'Aurune-Beta-v1.0.1-macOS-x64.dmg',
                  size: 122_000_000,
                  sha256: sha,
                  urls: ['https://github.com/MoYan-JY/Aurune/releases/download/mac-v1.0.1/Aurune-Beta-v1.0.1-macOS-x64.dmg'],
                },
              },
            },
          },
        },
      };

      const raw = Buffer.from(JSON.stringify(manifestObj), 'utf8');
      const sig = crypto.sign(null, raw, privateKey).toString('base64');
      expect(verifyManifestSignature(raw, sig, pubPem)).toBe(true);
      const verified = parseAndValidateManifest(raw, false);
      expect(verified.platform).toBe('darwin');
      expect(verified.channels.stable?.platforms?.['darwin-arm64']?.app_patch?.asarSha256).toBe(asarSha);
      expect(verified.channels.stable?.platforms?.['darwin-x64']?.dmg?.fileName).toBe(
        'Aurune-Beta-v1.0.1-macOS-x64.dmg'
      );

      // Patch path whitelist checks: allows renderer & core-service, NEVER Contents/Resources/app.asar or Mach-O binaries!
      expect(isSafePatchRelativePath('Contents/Resources/renderer/index.html')).toBe(true);
      expect(isSafePatchRelativePath('Contents/Resources/core-service/index.mjs')).toBe(true);
      expect(isSafePatchRelativePath('Contents/Resources/LICENSE')).toBe(true);
      expect(isSafePatchRelativePath('Contents/Resources/app.asar')).toBe(false);
      expect(isSafePatchRelativePath('Contents/MacOS/Aurune')).toBe(false);
      expect(isSafePatchRelativePath('../evil.sh')).toBe(false);
      expect(isSafeManagedPatchDir('Contents/Resources/renderer')).toBe(true);
      expect(isSafeManagedPatchDir('Contents/MacOS')).toBe(false);
    });

    it('detectInstallFlavor and selectBestDeliveryForFlavor implement ASAR-aware macOS dual-track logic accurately', async () => {
      expect(resolveMacAppBundlePath('/Applications/Aurune.app/Contents/MacOS/Aurune')).toBe('/Applications/Aurune.app');
      expect(
        detectInstallFlavor({
          isPackaged: true,
          platform: 'darwin',
          execPath: '/Volumes/Aurune/Aurune.app/Contents/MacOS/Aurune',
          isDirWritable: () => true,
        })
      ).toBe('mac_readonly');
      expect(
        detectInstallFlavor({
          isPackaged: true,
          platform: 'darwin',
          execPath: '/private/var/folders/x/T/AppTranslocation/123/d/Aurune.app/Contents/MacOS/Aurune',
          isDirWritable: () => true,
        })
      ).toBe('mac_readonly');
      expect(
        detectInstallFlavor({
          isPackaged: true,
          platform: 'darwin',
          execPath: '/Applications/Aurune.app/Contents/MacOS/Aurune',
          isDirWritable: () => true,
        })
      ).toBe('mac_app');

      // Construct temporary fake .app bundle with real app.asar to verify ASAR-aware delta vs full zip fallback
      const tmp = makeTempDir('aurune-m19-app-');
      try {
        const appBundle = path.join(tmp, 'Aurune.app');
        const resDir = path.join(appBundle, 'Contents', 'Resources');
        const macOsDir = path.join(appBundle, 'Contents', 'MacOS');
        fs.mkdirSync(path.join(resDir, 'renderer'), { recursive: true });
        fs.mkdirSync(macOsDir, { recursive: true });
        const asarPath = path.join(resDir, 'app.asar');
        fs.writeFileSync(asarPath, 'asar-binary-v1');
        const asarSha = crypto.createHash('sha256').update('asar-binary-v1').digest('hex').toUpperCase();
        fs.writeFileSync(path.join(resDir, 'renderer', 'index.html'), 'old-html');
        const execPath = path.join(macOsDir, 'Aurune');
        fs.writeFileSync(execPath, 'fake-bin');

        const sha = 'C'.repeat(64);
        const release: UpdateChannelRelease = {
          version: '1.0.1-beta.0',
          displayVersion: 'Beta v1.0.1',
          pubDate: new Date().toISOString(),
          highlights: ['test'],
          changelogMarkdown: 'test',
          releaseNotesUrl: 'https://github.com/MoYan-JY/Aurune/releases/tag/mac-v1.0.1',
          artifacts: {},
          platforms: {
            'darwin-arm64': {
              dmg: { fileName: 'Aurune.dmg', size: 100, sha256: sha, urls: ['https://example.com/a.dmg'] },
              zip: { fileName: 'Aurune.zip', size: 100, sha256: sha, urls: ['https://example.com/a.zip'] },
              app_patch: {
                fileName: 'Aurune-AppPatch.zip',
                size: 10,
                sha256: sha,
                urls: ['https://example.com/p.zip'],
                electronVersion: '45.6.1',
                asarSha256: asarSha,
                managedDirs: ['Contents/Resources/renderer'],
                files: [
                  { path: 'Contents/Resources/renderer/index.html', size: 99, sha256: 'D'.repeat(64) },
                ],
              },
            },
          },
        };

        // 1. Ad-hoc + writable + matching Electron & asarSha256 -> delta_patch
        const deltaPick = await selectBestDeliveryForFlavor(release, {
          flavor: 'mac_app',
          execPath,
          currentElectronVersion: '45.6.1',
          arch: 'arm64',
          isMacFormallySigned: false,
        });
        expect(deltaPick.updateMode).toBe('delta_patch');
        expect(deltaPick.artifact?.fileName).toBe('Aurune-AppPatch.zip');

        // 2. Formally Apple Developer signed -> MUST fallback to full .zip (never mutate sealed bundle!)
        const signedPick = await selectBestDeliveryForFlavor(release, {
          flavor: 'mac_app',
          execPath,
          currentElectronVersion: '45.6.1',
          arch: 'arm64',
          isMacFormallySigned: true,
        });
        expect(signedPick.updateMode).toBe('full_package');
        expect(signedPick.artifact?.fileName).toBe('Aurune.zip');

        // 3. asarSha256 mismatch -> MUST fallback to full .zip
        const mismatchRelease: UpdateChannelRelease = {
          ...release,
          platforms: {
            'darwin-arm64': {
              ...release.platforms!['darwin-arm64'],
              app_patch: {
                ...release.platforms!['darwin-arm64']!.app_patch!,
                asarSha256: 'F'.repeat(64),
              },
            },
          },
        };
        const asarMismatchPick = await selectBestDeliveryForFlavor(mismatchRelease, {
          flavor: 'mac_app',
          execPath,
          currentElectronVersion: '45.6.1',
          arch: 'arm64',
          isMacFormallySigned: false,
        });
        expect(asarMismatchPick.updateMode).toBe('full_package');
        expect(asarMismatchPick.artifact?.fileName).toBe('Aurune.zip');

        // 4. Read-only (/Volumes or /AppTranslocation) -> .dmg fallback
        const readonlyPick = await selectBestDeliveryForFlavor(release, {
          flavor: 'mac_readonly',
          execPath: '/Volumes/Aurune/Aurune.app/Contents/MacOS/Aurune',
          currentElectronVersion: '45.6.1',
          arch: 'arm64',
        });
        expect(readonlyPick.updateMode).toBe('full_package');
        expect(readonlyPick.artifact?.fileName).toBe('Aurune.dmg');
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    });

    it('blocks Zip-Slip entries and enforces Anti-Signature-Strip Team ID continuity guard', () => {
      expect(validateZipEntryNames(['Aurune.app/Contents/Info.plist', 'Aurune.app/Contents/MacOS/Aurune']).ok).toBe(true);
      expect(validateZipEntryNames(['../../../etc/passwd']).ok).toBe(false);
      expect(validateZipEntryNames(['/Applications/Evil.app/x']).ok).toBe(false);
      expect(validateZipEntryNames(['Aurune.app\\Contents\\evil']).ok).toBe(false);

      const formalCurrent = parseCodesignInfo(
        'Identifier=com.aurune.player\nAuthority=Developer ID Application: Studio (ABCD123456)\nTeamIdentifier=ABCD123456\n'
      );
      expect(formalCurrent).toEqual({ signed: true, adHoc: false, teamId: 'ABCD123456' });

      const adHocCandidate = parseCodesignInfo(
        'Identifier=com.aurune.player\nSignature=adhoc\nTeamIdentifier=not set\n'
      );
      expect(adHocCandidate).toEqual({ signed: true, adHoc: true, teamId: null });

      const differentTeam = parseCodesignInfo(
        'Identifier=com.aurune.player\nAuthority=Developer ID Application: Evil (ZZZZ999999)\nTeamIdentifier=ZZZZ999999\n'
      );

      // Formal -> same Team ID passes
      expect(verifyMacSignatureContinuity({ current: formalCurrent, candidate: formalCurrent }).ok).toBe(true);
      // Formal -> Ad-hoc BLOCKED (Anti-Signature-Strip!)
      expect(verifyMacSignatureContinuity({ current: formalCurrent, candidate: adHocCandidate }).ok).toBe(false);
      // Formal -> Different Team ID BLOCKED
      expect(verifyMacSignatureContinuity({ current: formalCurrent, candidate: differentTeam }).ok).toBe(false);
      // Ad-hoc -> Ad-hoc or Formal upgrade passes
      expect(verifyMacSignatureContinuity({ current: adHocCandidate, candidate: adHocCandidate }).ok).toBe(true);
      expect(verifyMacSignatureContinuity({ current: adHocCandidate, candidate: formalCurrent }).ok).toBe(true);
    });

    it('generates hardened POSIX /bin/sh swap scripts with Chinese/space/quote escaping, zero sudo/osascript/tmp, ditto, and rollback', () => {
      const trickyPath = "/Applications/我的 音乐'测试/Aurune.app";
      expect(escapePosixSingleQuoted(trickyPath)).toBe("'/Applications/我的 音乐'\\''测试/Aurune.app'");

      const patchScript = buildMacAppPatchSwapScript({
        oldPid: 12345,
        targetAppPath: trickyPath,
        stagedRootDir: '/Users/alice/Library/Application Support/Aurune/updates/patch-stage',
        backupDir: '/Users/alice/Library/Application Support/Aurune/updates/patch-bak',
        changedFiles: ['Contents/Resources/renderer/index.html'],
        obsoleteFiles: ['Contents/Resources/renderer/old-chunk.js'],
        oldVersion: '1.0.0-beta.0',
        cleanupTempDir: '/Users/alice/Library/Application Support/Aurune/updates/patch-1',
      });
      expect(patchScript.startsWith('#!/bin/sh\n')).toBe(true);
      expect(patchScript).toContain("'/Applications/我的 音乐'\\''测试/Aurune.app'");
      expect(patchScript).toContain('com.aurune.player');
      expect(patchScript).toContain('assert_no_symlink');
      expect(patchScript).toContain('rollback()');
      expect(patchScript).toContain('codesign --force --deep --sign -');
      expect(patchScript).not.toMatch(/\bsudo\b/);
      expect(patchScript).not.toMatch(/\bosascript\b/);
      expect(patchScript).not.toContain('/tmp/');

      const fullScript = buildMacFullZipSwapScript({
        oldPid: 12345,
        targetAppPath: trickyPath,
        verifiedZipPath: '/Users/alice/Library/Application Support/Aurune/updates/Aurune.zip',
        stagingDir: '/Users/alice/Library/Application Support/Aurune/updates/full-stage',
        bakAppPath: "/Applications/我的 音乐'测试/Aurune.app.bak-12345",
        oldVersion: '1.0.0-beta.0',
        cleanupTempDir: '/Users/alice/Library/Application Support/Aurune/updates/full-1',
      });
      expect(fullScript.startsWith('#!/bin/sh\n')).toBe(true);
      expect(fullScript).toContain('ditto -x -k');
      expect(fullScript).toContain('SAME_VOL_NEW=');
      expect(fullScript).toContain('com.aurune.player');
      expect(fullScript).toContain('rollback()');
      expect(fullScript).toContain('open -n "$TARGET_APP"');
      expect(fullScript).not.toMatch(/\bsudo\b/);
      expect(fullScript).not.toMatch(/\bosascript\b/);
      expect(fullScript).not.toContain('/tmp/');
    });

    it('LibraryDatabase supports WAL checkpoint truncate and rotating pre-update backups (max 3 copies)', () => {
      const dir = makeTempDir('aurune-m19-db-');
      let db: LibraryDatabase | null = null;
      try {
        const dbPath = path.join(dir, 'library.sqlite');
        db = new LibraryDatabase(dbPath);
        expect(db.walCheckpointTruncate()).toBe(true);

        const b1 = db.createPreUpdateBackup(dir, '1.0.0', 3);
        const b2 = db.createPreUpdateBackup(dir, '1.0.1', 3);
        const b3 = db.createPreUpdateBackup(dir, '1.0.2', 3);
        const b4 = db.createPreUpdateBackup(dir, '1.0.3', 3);

        expect(b1.ok && b2.ok && b3.ok && b4.ok).toBe(true);
        expect(b4.filePath && fs.existsSync(b4.filePath)).toBe(true);
        const backupsDir = path.join(dir, 'backups');
        const files = fs.readdirSync(backupsDir).filter((f) => f.endsWith('.db'));
        expect(files.length).toBeLessThanOrEqual(3);
        expect([b1, b2, b3, b4].every((r) => Boolean(r.filePath?.includes('backups')))).toBe(true);

        const exportPath = path.join(dir, 'manual-export.db');
        const expRes = db.exportBackupToFile(exportPath);
        expect(expRes.ok).toBe(true);
        expect(fs.existsSync(exportPath)).toBe(true);
        expect(fs.statSync(exportPath).size).toBeGreaterThan(0);
      } finally {
        db?.close();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe('5. Native macOS Polish, Login OAuth Hardening, Safe Save Dialogs & 120Hz ProMotion Regression Guards', () => {
    it('allows official HTTPS NetEase/QQ OAuth & captcha domains while blocking HTTP and arbitrary hosts', () => {
      const allowed = [
        'https://dun.163.com/v2/check',
        'https://login.netease.com/oauth2/authorize',
        'https://ssl.ptlogin2.qq.com/ptqrshow',
        'https://graph.qq.com/oauth2.0/authorize',
        'https://res.wx.qq.com/connect/zh_CN/htmledition/js/wxLogin.js',
        'https://auth.tencent.com/verify',
        'https://imgcache.gtimg.cn/ptlogin/ver/1/captcha.png',
        'https://passport.126.com/login',
      ];
      for (const u of allowed) {
        expect(isAllowedProviderLoginNavigation(u)).toBe(true);
      }

      const blocked = [
        'http://login.netease.com/oauth2/authorize',
        'http://auth.tencent.com/verify',
        'https://evil-tencent.com/login',
        'https://netease.com.phish.example/login',
        'javascript:alert(1)',
      ];
      for (const u of blocked) {
        expect(isAllowedProviderLoginNavigation(u)).toBe(false);
      }
    });

    it('guards will-redirect and attaches native Cut/Copy/Paste context menu in provider-login.ts', () => {
      const src = fs.readFileSync(path.join(REPO_ROOT, 'apps', 'desktop', 'src', 'provider-login.ts'), 'utf8');
      expect(src).toContain('attachLoginContextMenu');
      expect(src).toContain("on('will-redirect'");
      expect(src).toContain("popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))");
    });

    it('enables macOS vibrancy, acceptFirstMouse, double-click titlebar zoom, fullscreen-safe close, and writable Downloads save paths in main.ts', () => {
      const mainSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps', 'desktop', 'src', 'main.ts'), 'utf8');
      expect(mainSrc).toContain("vibrancy: isMac ? 'under-window' : undefined");
      expect(mainSrc).toContain("visualEffectState: isMac ? 'active' : undefined");
      expect(mainSrc).toContain('roundedCorners: isMac ? true : undefined');
      expect(mainSrc).toContain('acceptFirstMouse: isMac ? true : undefined');
      expect(mainSrc).toContain("case 'titlebarDoubleClick':");
      expect(mainSrc).toContain("getUserDefault('AppleActionOnDoubleClick', 'string')");
      expect(mainSrc).toContain("win.once('leave-full-screen'");
      expect(mainSrc).toContain('win.setWindowButtonVisibility(true)');
      expect(mainSrc).toContain("app.getPath('downloads')");

      const menuSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps', 'desktop', 'src', 'macos-native.ts'), 'utf8');
      expect(menuSrc).toContain("accelerator: 'Command+1'");
      expect(menuSrc).toContain("accelerator: 'Command+2'");
      expect(menuSrc).toContain("accelerator: 'Command+3'");
      expect(menuSrc).toContain("role: 'close'");
    });

    it('unlocks true 120Hz ProMotion VSync in SpatialParticleUniverse.tsx and syncs macOS Control Center MediaSession position state', () => {
      const stageSrc = fs.readFileSync(
        path.join(REPO_ROOT, 'apps', 'renderer', 'src', 'stage', 'SpatialParticleUniverse.tsx'),
        'utf8'
      );
      expect(stageSrc).toContain("const minFrameMs = qualityTier === 'eco' ? 31.5 : 0;");
      expect(stageSrc).toContain('Math.exp(-12.0 * dt)');

      const audioSrc = fs.readFileSync(
        path.join(REPO_ROOT, 'apps', 'renderer', 'src', 'audio', 'AudioCraftEngine.ts'),
        'utf8'
      );
      expect(audioSrc).toContain('setPositionState');
      expect(audioSrc).toContain('updateMediaSessionPositionState');
    });
  });
});
