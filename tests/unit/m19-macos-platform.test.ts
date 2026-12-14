// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyGpuHardware,
  DEFAULT_DESKTOP_SETTINGS,
  DEFAULT_MAC_UPDATE_FEED_URLS,
  DEFAULT_UPDATE_SETTINGS,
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
  buildMacPendingRecoveryScript,
  cleanupPostUpdateArtifacts,
  detectInstallFlavor,
  escapePosixSingleQuoted,
  resolveMacAppBundlePath,
} from '../../apps/desktop/src/updater-install.js';
import {
  executeTransactionRecovery,
  scanPendingUpdateTransactions,
} from '../../apps/desktop/src/updater-recovery.js';
import { MeloUpdaterController, selectBestDeliveryForFlavor } from '../../apps/desktop/src/updater.js';
import {
  ALLOWED_HOST_ENV_KEYS,
  buildAllowlistedHostEnv,
  getMacPythonCandidates,
  isPep668ExternallyManagedError,
  ModCompanionBridgeSupervisor,
} from '../../apps/desktop/src/mod-bridge-supervisor.js';
import { MeloModManager } from '../../apps/desktop/src/melomod-loader.js';
import { detectLanIpv4 } from '../../apps/core-service/src/stage-server.js';
import { AuruneAae2DspKernel } from '../../apps/renderer/src/audio/AuruneMasterWorklet.js';
import {
  buildMacElectronBuilderConfig,
  buildMacFirstOpenGuideText,
  resolveNotaryAuthArgs,
  verifyMacBundleGates,
} from '../../scripts/package-mac.mjs';
import { defaultMacBaseUrls } from '../../scripts/build-mac-manifest.mjs';
import {
  isPathInsideRepo,
  signMacManifestOffline,
  validateMacManifestStructure,
} from '../../scripts/sign-mac-manifest-offline.mjs';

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
    it('DEFAULT_MAC_UPDATE_FEED_URLS & build-mac-manifest.mjs avoid /releases/latest/ 404 trap and align on /latest/manifest-mac.json + mac-stable', () => {
      expect(MAC_APP_VERSION).toContain('Beta');
      expect(MAC_APP_SEMVER).toMatch(/^\d+\.\d+\.\d+/);
      expect(DEFAULT_MAC_UPDATE_FEED_URLS.length).toBeGreaterThanOrEqual(4);
      expect(DEFAULT_MAC_UPDATE_FEED_URLS[0]).toBe('https://dl.moyan-aurune.workers.dev/latest/manifest-mac.json');
      for (const u of DEFAULT_MAC_UPDATE_FEED_URLS) {
        expect(u.startsWith('https://')).toBe(true);
        expect(u).not.toContain('/releases/latest/');
        expect(u).toContain('manifest-mac.json');
      }
      expect(DEFAULT_MAC_UPDATE_FEED_URLS.some((u) => u.includes('/releases/download/mac-stable/'))).toBe(true);

      const baseUrls = defaultMacBaseUrls('mac-v3.3.4-beta.0');
      expect(baseUrls[0]).toBe('https://dl.moyan-aurune.workers.dev/download/mac-v3.3.4-beta.0');
      for (const b of baseUrls) {
        expect(b.startsWith('https://')).toBe(true);
        expect(b).not.toContain('/releases/latest/');
      }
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
      expect(patchScript).toContain('codesign -d --entitlements :- "$TARGET_APP"');
      expect(patchScript).toContain('codesign --force --sign - --entitlements "$ENT_PLIST" "$TARGET_APP"');
      expect(patchScript).not.toContain('codesign --force --deep');
      expect(patchScript).toContain('tx-meta.json');
      expect(patchScript).toContain('restore.jsonl');
      expect(patchScript).toContain('--swap-ready=$READY_FILE');
      expect(patchScript).toContain('--update-failed=$_reason');
      expect(patchScript).toContain('timeout_running');
      expect(patchScript).not.toMatch(/\bsudo\b/);
      expect(patchScript).not.toMatch(/\bosascript\b/);
      expect(patchScript).not.toContain('/tmp/');

      const fullScript = buildMacFullZipSwapScript({
        oldPid: 12345,
        targetAppPath: trickyPath,
        verifiedZipPath: '/Users/alice/Library/Application Support/Aurune/updates/Aurune.zip',
        stagingDir: '/Users/alice/Library/Application Support/Aurune/update-recovery/mac-zip-stage-1/extract',
        bakAppPath: "/Applications/我的 音乐'测试/Aurune.app.bak-12345",
        oldVersion: '1.0.0-beta.0',
        targetVersion: '3.3.4-beta.0',
        cleanupTempDir: '/Users/alice/Library/Application Support/Aurune/update-recovery/mac-zip-stage-1',
      });
      expect(fullScript.startsWith('#!/bin/sh\n')).toBe(true);
      expect(fullScript).toContain('ditto -x -k');
      expect(fullScript).toContain('SAME_VOL_NEW=');
      expect(fullScript).toContain('com.aurune.player');
      expect(fullScript).toContain('rollback()');
      expect(fullScript).toContain('tx-meta.json');
      expect(fullScript).toContain('restore.jsonl');
      expect(fullScript).toContain('--swap-ready=$READY_FILE');
      expect(fullScript).toContain('--update-failed=$_reason');
      expect(fullScript).toContain('timeout_running');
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

    it('configures calibrated traffic lights, pure-GPU main window (no vibrancy conflict), AboutPanel, export bounds, panel lyrics, and swap-ready guards in main.ts & App.tsx', () => {
      const mainSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps', 'desktop', 'src', 'main.ts'), 'utf8');
      expect(mainSrc).toContain('trafficLightPosition: isMac ? { x: 20, y: 29 } : undefined');
      expect(mainSrc).not.toContain("vibrancy: isMac ? 'under-window' : undefined");
      expect(mainSrc).not.toContain("visualEffectState: isMac ? 'active' : undefined");
      expect(mainSrc).toContain("backgroundColor: '#09090c'");
      expect(mainSrc).toContain('roundedCorners: isMac ? true : undefined');
      expect(mainSrc).toContain('acceptFirstMouse: isMac ? true : undefined');
      expect(mainSrc).toContain('app.setAboutPanelOptions(');
      expect(mainSrc).toContain('useContentSize: true');
      expect(mainSrc).toContain('enableLargerThanScreen: true');
      expect(mainSrc).toContain("type: process.platform === 'darwin' ? 'panel' : undefined");
      expect(mainSrc).toContain("'--swap-ready='");
      expect(mainSrc).toContain('(?:meloharbor|mac)-(zip-stage|patch-stage|delta-stage)-[0-9]+');
      expect(mainSrc).toContain('buildMacPendingRecoveryScript');
      expect(mainSrc).toContain("case 'titlebarDoubleClick':");
      expect(mainSrc).toContain("getUserDefault('AppleActionOnDoubleClick', 'string')");
      expect(mainSrc).toContain("win.once('leave-full-screen'");
      expect(mainSrc).toContain('win.setWindowButtonVisibility(true)');
      expect(mainSrc).toContain("app.getPath('downloads')");

      const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps', 'renderer', 'src', 'App.tsx'), 'utf8');
      expect(appSrc).toContain('if (!isMac || windowFullscreen) return;');
      expect(appSrc).toContain('marginLeft: isLightStageSurface && isMac && !windowFullscreen ? -16 : 0');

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

  describe('6. v4.1 macOS Release Hardening (Packaging, Mod Python, Recovery, GPU, LAN, 192kHz, CI 8-Gate & Offline Signing)', () => {
    it('Group 1: package-mac.mjs fixes --prepackaged appBundlePath, eliminates --deep signing, wires @electron/osx-sign & dual notarization, isolates trayTemplate, exports .aurunemod/.meloscene UTI, hardens verifyMacBundleGates, and updates NOTICE', () => {
      const cfg = buildMacElectronBuilderConfig({
        stageDir: '/tmp/stage',
        releaseDir: '/tmp/release',
        electronVersion: '45.6.1',
        iconIcns: '/tmp/icon.icns',
        dmgBgPath: '/tmp/dmg-bg.png',
        entitlementsPath: path.join(REPO_ROOT, 'build', 'entitlements.mac.plist'),
        artifactVersionTag: 'Beta-v3.3.4',
        arch: 'arm64',
        firstOpenGuidePath: '/tmp/guide.txt',
        hasAppleDeveloperCert: false,
        hasNotarizeEnv: false,
      });

      expect(cfg.copyright).toBe('Copyright © 2026 MoYan');
      expect(cfg.extraResources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ to: 'renderer/icons', filter: ['aurune-icon-*.png'] }),
          expect.objectContaining({ to: 'assets/brand', filter: ['trayTemplate*.png'] }),
        ])
      );
      const trayExtra = cfg.extraResources.find(
        (r: { to: string; filter?: string[] }) => r.to === 'assets/brand' && r.filter?.includes('trayTemplate*.png')
      );
      expect(trayExtra?.from.replace(/\\/g, '/')).toContain('build/mac-assets/brand');

      const docTypes = cfg.mac.extendInfo.CFBundleDocumentTypes;
      expect(docTypes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            CFBundleTypeExtensions: ['aurunemod'],
            LSItemContentTypes: ['com.aurune.mod'],
          }),
          expect.objectContaining({
            CFBundleTypeExtensions: ['meloscene'],
            LSItemContentTypes: ['com.aurune.scene'],
          }),
        ])
      );
      const utis = cfg.mac.extendInfo.UTExportedTypeDeclarations;
      expect(utis).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            UTTypeIdentifier: 'com.aurune.mod',
            UTTypeConformsTo: ['public.zip-archive', 'public.data'],
          }),
          expect.objectContaining({
            UTTypeIdentifier: 'com.aurune.scene',
            UTTypeConformsTo: ['public.json', 'public.data'],
          }),
        ])
      );

      // Dual notarization auth modes (App Store Connect API Key + Apple ID)
      expect(
        resolveNotaryAuthArgs({
          APPLE_API_KEY: '/tmp/AuthKey.p8',
          APPLE_API_KEY_ID: 'KEY123',
          APPLE_API_ISSUER: 'ISSUER456',
        })
      ).toEqual(['--key', '/tmp/AuthKey.p8', '--key-id', 'KEY123', '--issuer', 'ISSUER456']);
      expect(
        resolveNotaryAuthArgs({
          APPLE_ID: 'dev@example.com',
          APPLE_APP_SPECIFIC_PASSWORD: 'xxxx-yyyy-zzzz',
          APPLE_TEAM_ID: 'TEAM123',
        })
      ).toEqual(['--apple-id', 'dev@example.com', '--password', 'xxxx-yyyy-zzzz', '--team-id', 'TEAM123']);
      expect(resolveNotaryAuthArgs({})).toBeNull();

      // Static source checks on scripts/package-mac.mjs
      const pkgSrc = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'package-mac.mjs'), 'utf8');
      expect(pkgSrc).toContain("'--prepackaged', appBundlePath");
      expect(pkgSrc).not.toContain("'--prepackaged', unpackedParent");
      expect(pkgSrc).toContain('@electron/osx-sign');
      expect(pkgSrc).toContain('adHocSignAppInsideOut');
      expect(pkgSrc).not.toMatch(/codesign['",\s[\]]+--force['",\s[\]]+--deep/);
      expect(pkgSrc).toContain("generateMacTrayTemplatePngs(macAssetsBrandDir)");
      expect(pkgSrc).not.toContain("generateMacTrayTemplatePngs(path.join(rootDir, 'assets', 'brand'))");
      // App-level notarization & stapling must happen BEFORE Phase 2 --prepackaged DMG/ZIP packaging
      expect(pkgSrc.indexOf('notarizeAndStapleMacApp(')).toBeGreaterThan(-1);
      expect(pkgSrc.indexOf('notarizeAndStapleMacApp(')).toBeLessThan(pkgSrc.indexOf("'--prepackaged', appBundlePath"));

      const guide = buildMacFirstOpenGuideText('Beta v3.3.4');
      expect(guide).toContain('Copyright © 2026 MoYan (GPL-3.0-only)');

      const noticeTxt = fs.readFileSync(path.join(REPO_ROOT, 'NOTICE'), 'utf8');
      expect(noticeTxt).toContain('macOS');
      expect(noticeTxt).toContain('.dmg');
      expect(noticeTxt).toContain('.zip');

      // Functional test of verifyMacBundleGates
      const tmp = makeTempDir('aurune-m19-gates-');
      try {
        const fakeApp = path.join(tmp, 'Aurune.app');
        const resDir = path.join(fakeApp, 'Contents', 'Resources');
        const fwLibDir = path.join(
          fakeApp,
          'Contents',
          'Frameworks',
          'Electron Framework.framework',
          'Versions',
          'A',
          'Libraries'
        );
        fs.mkdirSync(path.join(resDir, 'renderer', 'icons'), { recursive: true });
        fs.mkdirSync(fwLibDir, { recursive: true });
        for (const f of ['LICENSE', 'THIRD-PARTY-LICENSES.txt', 'NOTICE', 'DISCLAIMER.md', 'app.asar']) {
          fs.writeFileSync(path.join(resDir, f), 'ok');
        }
        fs.writeFileSync(path.join(resDir, 'renderer', 'app-patch-version.json'), '{}');
        fs.writeFileSync(path.join(resDir, 'renderer', 'icons', 'aurune-icon-256.png'), 'png');
        // Built-in Chromium LGPL libffmpeg.dylib inside Electron Framework MUST be allowed
        fs.writeFileSync(path.join(fwLibDir, 'libffmpeg.dylib'), 'chromium-lgpl');
        expect(() => verifyMacBundleGates(fakeApp)).not.toThrow();

        // Forbidden artifacts must ALL be rejected
        for (const badRel of [
          'Contents/Resources/koffi.node',
          'Contents/Resources/renderer/main.js.map',
          'Contents/Resources/tool.exe',
          'Contents/Resources/native.dll',
          'Contents/Resources/libmpv.2.dylib',
          'Contents/Resources/ffmpeg-7.1',
          'Contents/Resources/rubberband-cli',
        ]) {
          const full = path.join(fakeApp, ...badRel.split('/'));
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, 'bad');
          expect(() => verifyMacBundleGates(fakeApp), `expected gate failure for ${badRel}`).toThrow();
          fs.rmSync(full, { force: true });
        }
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    });

    it('Group 4: Mod Framework v2.1 supervisor includes TMPDIR + Homebrew PATH, guards Xcode CLT stub, and retries PEP 668 isolated --target install', async () => {
      expect(ALLOWED_HOST_ENV_KEYS).toContain('TMPDIR');
      const macEnv = buildAllowlistedHostEnv('darwin');
      expect(macEnv.PATH).toContain('/opt/homebrew/bin');
      expect(macEnv.PATH).toContain('/usr/local/bin');

      const noClt = getMacPythonCandidates({ homeDir: '/Users/alice', hasXcodeClt: false }).map((c) => c.bin);
      expect(noClt[0]).toBe('/opt/homebrew/bin/python3');
      expect(noClt[1]).toBe('/usr/local/bin/python3');
      expect(noClt[2]).toBe('/Library/Frameworks/Python.framework/Versions/Current/bin/python3');
      expect(noClt).toContain('/Users/alice/.pyenv/shims/python3');
      expect(noClt).toContain('/opt/local/bin/python3');
      expect(noClt).not.toContain('/usr/bin/python3');

      const withClt = getMacPythonCandidates({ homeDir: '/Users/alice', hasXcodeClt: true }).map((c) => c.bin);
      expect(withClt[withClt.length - 1]).toBe('/usr/bin/python3');

      expect(isPep668ExternallyManagedError('error: externally-managed-environment\nThis environment is externally managed (PEP 668)')).toBe(true);
      expect(isPep668ExternallyManagedError('Could not find a version that satisfies the requirement foo')).toBe(false);

      // End-to-end mocked PEP 668 retry test ensuring `--target` is strictly preserved!
      const tmp = makeTempDir('aurune-m19-pep668-');
      try {
        const modMgr = new MeloModManager(tmp);
        const modId = 'test-mac-pep668-mod';
        const modRoot = path.join(tmp, 'mods', modId);
        fs.mkdirSync(path.join(modRoot, 'companion'), { recursive: true });
        const scriptPath = path.join(modRoot, 'companion', 'bridge.py');
        fs.writeFileSync(scriptPath, 'print("hello")\n', 'utf8');
        const manifest = {
          id: modId,
          name: 'PEP668 Test Mod',
          version: '1.0.0',
          schemaVersion: 2,
          entry: 'index.js',
          capabilities: ['companion_bridge'],
          companionBridge: {
            runtime: 'python',
            script: 'companion/bridge.py',
            port: 19988,
            healthPath: '/health',
            pipPackages: ['httpx==0.28.1'],
            importCheckModule: 'httpx',
          },
        };
        fs.writeFileSync(path.join(modRoot, 'index.js'), 'export default {};', 'utf8');
        fs.writeFileSync(path.join(modRoot, 'mod.json'), JSON.stringify(manifest), 'utf8');

        const fakeMod = {
          id: modId,
          enabled: true,
          installDir: modRoot,
          installedAt: '2026-12-13T00:00:00.000Z',
          manifest,
        } as unknown as Parameters<typeof modMgr.approveNativeCompanion>[0];

        const pipInvocations: string[][] = [];
        let checkCount = 0;
        const sup = new ModCompanionBridgeSupervisor(
          {
            list: () => ({ safeMode: false, mods: [fakeMod] }),
            getModsDir: () => path.join(tmp, 'mods'),
            hasValidNativeCompanionApproval: () => true,
            getCompanionBridgeScriptPath: () => scriptPath,
            computeInstalledCompanionContentSha256: () => 'a'.repeat(64),
            getIsolatedPyDepsDir: () => path.join(tmp, '_py', modId),
          } as unknown as MeloModManager,
          () => {},
          {
            detectPython: async () => ({ bin: '/opt/homebrew/bin/python3', prefixArgs: [], versionTuple: [3, 12, 8] }),
            isPortFreeFn: async () => true,
            execFileFn: async (_file, args) => {
              if (args.includes('-c')) {
                checkCount += 1;
                // First check fails (deps missing), post-install verification succeeds
                return checkCount === 1
                  ? { ok: false, stdout: '', stderr: 'ModuleNotFoundError: httpx', code: 1 }
                  : { ok: true, stdout: '', stderr: '', code: 0 };
              }
              if (args.includes('pip') && args.includes('install')) {
                pipInvocations.push([...args]);
                if (!args.includes('--break-system-packages')) {
                  return {
                    ok: false,
                    stdout: '',
                    stderr: 'error: externally-managed-environment (PEP 668)',
                    code: 1,
                  };
                }
                return { ok: true, stdout: 'Successfully installed httpx', stderr: '', code: 0 };
              }
              return { ok: true, stdout: '', stderr: '', code: 0 };
            },
            spawnFn: () => {
              const fakeProc = {
                pid: 0,
                stdout: { on: () => {} },
                stderr: { on: () => {} },
                on: (ev: string, cb: (err?: Error) => void) => {
                  if (ev === 'error') queueMicrotask(() => cb(new Error('mock-stop-after-pip')));
                },
                kill: () => true,
              };
              return fakeProc as unknown as ReturnType<typeof import('node:child_process').spawn>;
            },
          }
        );

        await sup.syncAll();
        sup.stopAll(true);

        expect(pipInvocations).toHaveLength(2);
        expect(pipInvocations[0]).toContain('--target');
        expect(pipInvocations[0]).not.toContain('--break-system-packages');
        expect(pipInvocations[1]).toContain('--target');
        expect(pipInvocations[1]).toContain('--break-system-packages');
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    });

    it('Group 5 & 6: buildMacPendingRecoveryScript, cleanupPostUpdateArtifacts allowedTempRoots, and macOS updater-recovery scan + SHA-256 restore', () => {
      const trickyApp = "/Applications/我的 音乐'测试/Aurune.app";
      const recScript = buildMacPendingRecoveryScript({
        oldPid: 43210,
        txDir: '/Users/alice/Library/Application Support/Aurune/update-recovery/mac-patch-stage-9001',
        targetAppPath: trickyApp,
        backupDir: '/Users/alice/Library/Application Support/Aurune/update-recovery/mac-patch-stage-9001/backup',
      });
      expect(recScript.startsWith('#!/bin/sh\n')).toBe(true);
      expect(recScript).toContain("'/Applications/我的 音乐'\\''测试/Aurune.app'");
      expect(recScript).toContain('shasum -a 256');
      expect(recScript).toContain('restore.jsonl');
      expect(recScript).toContain('write_tx_meta "recovered"');
      expect(recScript).toContain('open -n "$TARGET_APP"');
      expect(recScript).not.toMatch(/\bsudo\b/);
      expect(recScript).not.toMatch(/\bosascript\b/);
      expect(recScript).not.toContain('/tmp/');

      // Test cleanupPostUpdateArtifacts with updatesCacheDir: null + allowedTempRoots OUTSIDE os.tmpdir()
      fs.mkdirSync(path.join(REPO_ROOT, 'build'), { recursive: true });
      const nonTmpBase = fs.mkdtempSync(path.join(REPO_ROOT, 'build', 'm19-cleanup-test-'));
      const tmp = makeTempDir('aurune-m19-recovery-');
      try {
        const recoveryRoot = path.join(nonTmpBase, 'update-recovery');
        const updatesRoot = path.join(nonTmpBase, 'updates');
        const tempStage = path.join(recoveryRoot, 'mac-patch-stage-100');
        const outsideDir = path.join(nonTmpBase, 'user-music-do-not-delete');
        fs.mkdirSync(tempStage, { recursive: true });
        fs.mkdirSync(updatesRoot, { recursive: true });
        fs.mkdirSync(outsideDir, { recursive: true });
        fs.writeFileSync(path.join(tempStage, 'tx-meta.json'), '{}');
        fs.writeFileSync(path.join(outsideDir, 'song.flac'), 'keep');

        cleanupPostUpdateArtifacts({
          updatesCacheDir: null,
          allowedTempRoots: [updatesRoot, recoveryRoot],
          cleanupTempDir: tempStage,
        });
        expect(fs.existsSync(tempStage)).toBe(false);

        // Must refuse to delete paths outside os.tmpdir() and allowedTempRoots
        cleanupPostUpdateArtifacts({
          updatesCacheDir: null,
          allowedTempRoots: [updatesRoot, recoveryRoot],
          cleanupTempDir: outsideDir,
        });
        expect(fs.existsSync(outsideDir)).toBe(true);

        // Test updater-recovery scanPendingUpdateTransactions + executeTransactionRecovery for macOS .app
        const appBundle = path.join(tmp, 'Aurune.app');
        const exeFile = path.join(appBundle, 'Contents', 'MacOS', 'Aurune');
        const resHtml = path.join(appBundle, 'Contents', 'Resources', 'renderer', 'index.html');
        const createdJunk = path.join(appBundle, 'Contents', 'Resources', 'renderer', 'new-bad-chunk.js');
        fs.mkdirSync(path.dirname(exeFile), { recursive: true });
        fs.mkdirSync(path.dirname(resHtml), { recursive: true });
        fs.writeFileSync(exeFile, 'macho-bin');
        fs.writeFileSync(resHtml, 'broken-new-html');
        fs.writeFileSync(createdJunk, 'should-be-deleted');

        const txDir = path.join(recoveryRoot, 'mac-patch-stage-2026');
        const bakDir = path.join(txDir, 'backup');
        const bakHtml = path.join(bakDir, 'Contents', 'Resources', 'renderer', 'index.html');
        fs.mkdirSync(path.dirname(bakHtml), { recursive: true });
        fs.writeFileSync(bakHtml, 'original-good-html');
        const goodSha = crypto.createHash('sha256').update('original-good-html').digest('hex').toUpperCase();

        // Also test mac-zip-stage-* discovery
        const zipTxDir = path.join(recoveryRoot, 'mac-zip-stage-2025');
        fs.mkdirSync(zipTxDir, { recursive: true });
        fs.writeFileSync(
          path.join(zipTxDir, 'tx-meta.json'),
          JSON.stringify({
            schemaVersion: 1,
            txId: 'mac-zip-stage-2025',
            mode: 'full_zip',
            targetDir: appBundle,
            backupDir: `${appBundle}.bak`,
            oldVersion: '3.3.3-beta.0',
            targetVersion: '3.3.4-beta.0',
            createdAt: '2026-12-12T00:00:00.000Z',
            state: 'timeout_running',
          })
        );

        fs.writeFileSync(
          path.join(txDir, 'tx-meta.json'),
          JSON.stringify({
            schemaVersion: 1,
            txId: 'mac-patch-stage-2026',
            mode: 'delta_patch',
            targetDir: appBundle,
            backupDir: bakDir,
            // Omit exePath intentionally to test `.app` -> Contents/MacOS/Aurune default!
            oldVersion: '3.3.3-beta.0',
            targetVersion: '3.3.4-beta.0',
            createdAt: '2026-12-13T00:00:00.000Z',
            state: 'timeout_running',
          })
        );
        fs.writeFileSync(
          path.join(txDir, 'restore.jsonl'),
          [
            JSON.stringify({
              path: 'Contents/Resources/renderer/index.html',
              existed: true,
              root: appBundle,
              backupSha256: goodSha,
            }),
            JSON.stringify({
              path: 'Contents/Resources/renderer/new-bad-chunk.js',
              existed: false,
              root: appBundle,
              backupSha256: null,
            }),
          ].join('\n') + '\n'
        );

        const found = scanPendingUpdateTransactions(recoveryRoot, { checkLiveProcess: () => false });
        expect(found.map((f) => f.txId)).toEqual(['mac-patch-stage-2026', 'mac-zip-stage-2025']);

        const recResult = executeTransactionRecovery(txDir, { checkLiveProcess: () => false });
        expect(recResult.ok, recResult.message).toBe(true);
        expect(recResult.restoredCount).toBe(1);
        expect(recResult.deletedCount).toBe(1);
        expect(fs.readFileSync(resHtml, 'utf8')).toBe('original-good-html');
        expect(fs.existsSync(createdJunk)).toBe(false);
        const updatedMeta = JSON.parse(fs.readFileSync(path.join(txDir, 'tx-meta.json'), 'utf8'));
        expect(updatedMeta.state).toBe('recovered');
        expect(updatedMeta.exePath.replace(/\\/g, '/')).toContain('Aurune.app/Contents/MacOS/Aurune');
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
        fs.rmSync(nonTmpBase, { recursive: true, force: true });
      }
    });

    it('Group 7: macOS delta_patch extraction/verification failure automatically falls back to full .zip download', async () => {
      const tmp = makeTempDir('aurune-m19-fallback-');
      try {
        const appBundle = path.join(tmp, 'Aurune.app');
        const resDir = path.join(appBundle, 'Contents', 'Resources');
        const macOsDir = path.join(appBundle, 'Contents', 'MacOS');
        fs.mkdirSync(path.join(resDir, 'renderer'), { recursive: true });
        fs.mkdirSync(macOsDir, { recursive: true });
        fs.writeFileSync(path.join(resDir, 'app.asar'), 'asar-v1');
        fs.writeFileSync(path.join(resDir, 'renderer', 'index.html'), 'old');
        const execPath = path.join(macOsDir, 'Aurune');
        fs.writeFileSync(execPath, 'bin');

        const updatesDir = path.join(tmp, 'updates');
        const recoveryDir = path.join(tmp, 'update-recovery');
        fs.mkdirSync(updatesDir, { recursive: true });
        fs.mkdirSync(recoveryDir, { recursive: true });

        // Corrupt patch file (passes SHA-256 of patch artifact, fails zip-slip/extract!)
        const badPatchBytes = Buffer.from('NOT-A-VALID-ZIP-ARCHIVE');
        const badPatchSha = crypto.createHash('sha256').update(badPatchBytes).digest('hex').toUpperCase();
        const badPatchFile = path.join(updatesDir, 'Aurune-AppPatch.zip');
        fs.writeFileSync(badPatchFile, badPatchBytes);

        const fullZipBytes = Buffer.from('FAKE-FULL-ZIP-PAYLOAD');
        const fullZipSha = crypto.createHash('sha256').update(fullZipBytes).digest('hex').toUpperCase();
        const fetchedUrls: string[] = [];

        const ctrl = new MeloUpdaterController({
          currentVersion: '3.3.3-beta.0',
          currentDisplayVersion: 'Beta v3.3.3',
          currentElectronVersion: '45.6.1',
          platform: 'darwin',
          arch: 'arm64',
          flavor: 'mac_app',
          execPath,
          updatesDir,
          recoveryDir,
          fetchImpl: async (url) => {
            fetchedUrls.push(url);
            // Return 500 on full zip fetch so installAndRestart doesn't try to spawn macOS ditto/open on Windows,
            // while still proving fallbackToFull() switched updateMode to full_package and attempted the full .zip URL!
            return new Response('mirror-unavailable', { status: 503 });
          },
          getSettings: async () => ({ ...DEFAULT_UPDATE_SETTINGS }),
          saveSettings: async (p) => ({ ...DEFAULT_UPDATE_SETTINGS, ...p }),
        });

        const release: UpdateChannelRelease = {
          version: '3.3.4-beta.0',
          displayVersion: 'Beta v3.3.4',
          pubDate: new Date().toISOString(),
          highlights: ['fallback test'],
          changelogMarkdown: '',
          releaseNotesUrl: 'https://github.com/MoYan-JY/Aurune/releases/tag/mac-v3.3.4-beta.0',
          artifacts: {},
          platforms: {
            'darwin-arm64': {
              zip: {
                fileName: 'Aurune-Beta-v3.3.4-macOS-arm64.zip',
                size: fullZipBytes.length,
                sha256: fullZipSha,
                urls: ['https://dl.moyan-aurune.workers.dev/download/mac-v3.3.4-beta.0/Aurune-Beta-v3.3.4-macOS-arm64.zip'],
              },
              app_patch: {
                fileName: 'Aurune-AppPatch.zip',
                size: badPatchBytes.length,
                sha256: badPatchSha,
                urls: ['https://dl.moyan-aurune.workers.dev/download/mac-v3.3.4-beta.0/Aurune-AppPatch.zip'],
                electronVersion: '45.6.1',
                asarSha256: 'A'.repeat(64),
                managedDirs: ['Contents/Resources/renderer'],
                files: [{ path: 'Contents/Resources/renderer/index.html', size: 10, sha256: 'B'.repeat(64) }],
              },
            },
          },
        };

        // Prime controller into ready_to_install delta_patch state
        (ctrl as unknown as { state: Record<string, unknown> }).state = {
          ...ctrl.getState(),
          status: 'ready_to_install',
          availableRelease: release,
          selectedArtifact: release.platforms!['darwin-arm64']!.app_patch,
          updateMode: 'delta_patch',
          downloadedFilePath: badPatchFile,
        };

        await ctrl.installAndRestart();
        expect(ctrl.getState().updateMode).toBe('full_package');
        expect(ctrl.getState().selectedArtifact?.fileName).toBe('Aurune-Beta-v3.3.4-macOS-arm64.zip');
        expect(fetchedUrls).toContain(
          'https://dl.moyan-aurune.workers.dev/download/mac-v3.3.4-beta.0/Aurune-Beta-v3.3.4-macOS-arm64.zip'
        );
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    });

    it('Group 8: classifyGpuHardware accurately classifies Apple Silicon (0x106b, M1-M4, Pro/Max/Ultra) with zero Windows regression', () => {
      // 1. Apple vendorId 0x106b with empty adapter description -> Apple Silicon GPU
      const emptyAppleAc = classifyGpuHardware({
        adapter: '',
        vendorIds: [0x106b],
        hardwareAcceleration: true,
        onBattery: false,
        cpuCores: 8,
        deviceMemoryGb: 16,
      });
      expect(emptyAppleAc.adapter).toBe('Apple Silicon GPU');
      expect(emptyAppleAc.gpuClass).toBe('integrated');
      expect(emptyAppleAc.recommendedTier).toBe('balanced');

      // 2. 8GB M1/M2 MacBook Air on AC -> balanced (NOT wrongly dropped to eco!), on battery -> eco
      const m1AirAc = classifyGpuHardware({
        adapter: 'Apple M1',
        vendorIds: [0x106b],
        hardwareAcceleration: true,
        onBattery: false,
        cpuCores: 8,
        deviceMemoryGb: 8,
      });
      expect(m1AirAc.recommendedTier).toBe('balanced');
      const m1AirBat = classifyGpuHardware({
        adapter: 'Apple M1',
        vendorIds: [0x106b],
        hardwareAcceleration: true,
        onBattery: true,
        cpuCores: 8,
        deviceMemoryGb: 8,
      });
      expect(m1AirBat.recommendedTier).toBe('eco');

      // 3. M1-M4 Pro / Max / Ultra -> ultra on AC, balanced on battery
      for (const chip of ['Apple M1 Pro', 'Apple M2 Max', 'Apple M3 Ultra', 'Apple M4 Pro']) {
        const ac = classifyGpuHardware({ adapter: chip, vendorIds: [0x106b], onBattery: false });
        expect(ac.isDiscrete).toBe(true);
        expect(ac.gpuClass).toBe('discrete');
        expect(ac.recommendedTier).toBe('ultra');
        const bat = classifyGpuHardware({ adapter: chip, vendorIds: [0x106b], onBattery: true });
        expect(bat.recommendedTier).toBe('balanced');
      }

      // 4. High-spec unnamed 0x106b (>=10 cores & >=24GB unified RAM) -> ultra on AC
      const unnamedMax = classifyGpuHardware({
        adapter: '',
        vendorIds: [0x106b],
        onBattery: false,
        cpuCores: 12,
        deviceMemoryGb: 36,
      });
      expect(unnamedMax.adapter).toBe('Apple Silicon GPU');
      expect(unnamedMax.recommendedTier).toBe('ultra');

      // 5. Windows regression guard
      expect(
        classifyGpuHardware({ adapter: 'NVIDIA GeForce RTX 4070', vendorIds: [0x10de], onBattery: false }).recommendedTier
      ).toBe('ultra');
      expect(
        classifyGpuHardware({ adapter: 'Intel(R) UHD Graphics 620', vendorIds: [0x8086], onBattery: false }).recommendedTier
      ).toBe('eco');
      expect(classifyGpuHardware({ adapter: 'Google SwiftShader', hardwareAcceleration: true }).recommendedTier).toBe('still');
    });

    it('Group 9: detectLanIpv4 excludes macOS virtual/VPN/Fake-IP interfaces and prioritizes en0 over en1+', () => {
      const mk = (address: string) => ({
        address,
        netmask: '255.255.255.0',
        family: 'IPv4' as const,
        mac: '00:11:22:33:44:55',
        internal: false,
        cidr: `${address}/24`,
      });
      const picked = detectLanIpv4({
        utun3: [mk('198.18.0.1')],
        bridge100: [mk('192.168.64.1')],
        awdl0: [mk('192.168.2.9')],
        llw0: [mk('192.168.2.10')],
        anpi0: [mk('192.168.99.2')],
        feth0: [mk('192.168.88.2')],
        en1: [mk('192.168.1.99')],
        en0: [mk('192.168.1.88')],
      });
      expect(picked).toBe('192.168.1.88');

      // Only virtual/Fake-IP interfaces present -> returns null (never advertises broken tunnel/AirDrop IP)
      expect(
        detectLanIpv4({
          utun4: [mk('198.18.0.1')],
          awdl0: [mk('192.168.2.9')],
          bridge100: [mk('192.168.64.1')],
          en0: [mk('198.19.0.5')],
        })
      ).toBeNull();
    });

    it('Group 10: AuruneAae2DspKernel handles 192kHz & 384kHz CoreAudio USB DACs stably without clipping lookahead or emitting NaN', () => {
      const kernel192 = new AuruneAae2DspKernel(192000);
      const n = 2048;
      const inL = new Float32Array(n);
      const inR = new Float32Array(n);
      const outL = new Float32Array(n);
      const outR = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        inL[i] = 0.65 * Math.sin((2 * Math.PI * 1000 * i) / 192000);
        inR[i] = 0.65 * Math.cos((2 * Math.PI * 1000 * i) / 192000);
      }
      kernel192.processBlock(inL, inR, outL, outR);
      for (let i = 0; i < n; i++) {
        expect(Number.isFinite(outL[i])).toBe(true);
        expect(Number.isFinite(outR[i])).toBe(true);
        expect(Math.abs(outL[i])).toBeLessThanOrEqual(1.05);
        expect(Math.abs(outR[i])).toBeLessThanOrEqual(1.05);
      }
      expect(kernel192.getTelemetry().latencyMs).toBeCloseTo(2.5, 1);

      // 384kHz * 2.5ms = 960 samples (<= 1024 cap, would have been truncated at 512 before!)
      const kernel384 = new AuruneAae2DspKernel(384000);
      expect(kernel384.getTelemetry().latencyMs).toBeCloseTo(2.5, 1);

      const workletSrc = fs.readFileSync(
        path.join(REPO_ROOT, 'apps', 'renderer', 'src', 'audio', 'AuruneMasterWorklet.ts'),
        'utf8'
      );
      expect(workletSrc).toContain('Math.min(1024, Math.round((this.sampleRate * AAE2_LOOKAHEAD_MS) / 1000))');
      expect(workletSrc).toContain('Math.min(1024, Math.round((this.sr * AAE2_LOOKAHEAD_MS) / 1000))');
    });

    it('Group 12: .github/workflows/mac-release.yml enforces all 8 hard gates (SHA-pinned setup-python 3.12, full-binary lipo, DMG mount + ZIP extract, SQLite PRAGMA quick_check, API Key notarization)', () => {
      const yml = fs.readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'mac-release.yml'), 'utf8');
      expect(yml).toContain("default: 'mac-v3.3.4-beta.0'");
      expect(yml).toContain('actions/setup-python@');
      expect(yml).toContain("python-version: '3.12'");
      expect(yml).toContain('Electron Framework.framework/Electron Framework');
      expect(yml).toContain('Aurune Helper.app/Contents/MacOS/Aurune Helper');
      expect(yml).toContain('codesign --verify --deep --strict');
      expect(yml).toContain('codesign -d --entitlements :-');
      expect(yml).toContain('spctl -a -vv -t exec');
      expect(yml).toContain('hdiutil attach');
      expect(yml).toContain('ditto -x -k');
      expect(yml).toContain('PRAGMA quick_check');
      expect(yml).toContain('runtime-diagnostics.json');
      expect(yml).toContain('APPLE_API_KEY');
      expect(yml).not.toMatch(/^\s*pull_request\s*:/m);
      expect(yml).not.toContain('AURUNE_UPDATE_PRIVATE_KEY');
      expect(yml).not.toContain('MELOHARBOR_UPDATE_PRIVATE_KEY');
      expect(yml).toContain('if: always()');
      expect(yml).toContain('security delete-keychain');

      const usesMatches = [...yml.matchAll(/^\s*uses:\s*([^\s#]+)/gm)].map((m) => m[1]);
      expect(usesMatches.length).toBeGreaterThanOrEqual(5);
      for (const ref of usesMatches) {
        expect(ref).toMatch(/@[0-9a-f]{40}$/);
      }
    });

    it('Group 13: sign-mac-manifest-offline.mjs blocks in-repo private keys, signs exact bytes with ephemeral Ed25519 keys, and catches 1-byte tampering', () => {
      const tmp = makeTempDir('aurune-m19-sign-offline-');
      try {
        // Ephemeral Ed25519 key pair ONLY — never touches real offline release keys!
        const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
        const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
        const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

        const externalKeyPath = path.join(tmp, 'ephemeral-ed25519.pem');
        fs.writeFileSync(externalKeyPath, privPem, 'utf8');

        const manifestPath = path.join(tmp, 'manifest-mac.json');
        const manifestObj = {
          schemaVersion: 1,
          platform: 'darwin',
          generatedAt: '2026-12-13T00:00:00.000Z',
          channels: {
            stable: {
              version: '3.3.4-beta.0',
              displayVersion: 'Beta v3.3.4',
              pubDate: '2026-12-13T00:00:00.000Z',
              releaseNotesUrl: 'https://github.com/MoYan-JY/Aurune/releases/tag/mac-v3.3.4-beta.0',
              highlights: ['macOS test'],
              artifacts: {},
              platforms: {
                'darwin-arm64': {
                  dmg: {
                    fileName: 'Aurune-Beta-v3.3.4-macOS-arm64.dmg',
                    size: 120_000_000,
                    sha256: 'A'.repeat(64),
                    urls: ['https://dl.moyan-aurune.workers.dev/download/mac-v3.3.4-beta.0/Aurune-Beta-v3.3.4-macOS-arm64.dmg'],
                  },
                },
              },
            },
          },
        };
        fs.writeFileSync(manifestPath, JSON.stringify(manifestObj, null, 2) + '\n', 'utf8');

        // 1. Rejects any private key path located inside the Git repository!
        const fakeInRepoKey = path.join(REPO_ROOT, 'package.json');
        expect(isPathInsideRepo(fakeInRepoKey, REPO_ROOT)).toBe(true);
        expect(isPathInsideRepo(externalKeyPath, REPO_ROOT)).toBe(false);
        expect(() =>
          signMacManifestOffline({
            manifestPath,
            privateKeyFile: fakeInRepoKey,
            publicKeyPem: pubPem,
            repoDir: REPO_ROOT,
          })
        ).toThrow(/SECURITY BLOCKED/);

        // 2. Validates manifest structure cleanly
        expect(validateMacManifestStructure(manifestObj).platforms).toEqual(['darwin-arm64']);

        // 3. Signs raw bytes & self-verifies against matching SPKI public key
        const sigOutPath = path.join(tmp, 'manifest-mac.sig');
        const res = signMacManifestOffline({
          manifestPath,
          privateKeyFile: externalKeyPath,
          outPath: sigOutPath,
          publicKeyPem: pubPem,
          repoDir: REPO_ROOT,
        });
        expect(fs.existsSync(res.sigPath)).toBe(true);
        const rawBytes = fs.readFileSync(manifestPath);
        const sigText = fs.readFileSync(res.sigPath, 'utf8').trim();
        expect(verifyManifestSignature(rawBytes, sigText, pubPem)).toBe(true);

        // 4. Tampering 1 byte immediately fails verification
        const tampered = Buffer.from(rawBytes);
        tampered[0] = tampered[0] === 0x7b ? 0x20 : 0x7b;
        expect(verifyManifestSignature(tampered, sigText, pubPem)).toBe(false);

        // 5. Mismatched public key fails self-verification AND deletes invalid .sig file
        const { publicKey: otherPub } = crypto.generateKeyPairSync('ed25519');
        const otherPubPem = otherPub.export({ type: 'spki', format: 'pem' }).toString();
        const badSigPath = path.join(tmp, 'should-be-deleted.sig');
        expect(() =>
          signMacManifestOffline({
            manifestPath,
            privateKeyFile: externalKeyPath,
            outPath: badSigPath,
            publicKeyPem: otherPubPem,
            repoDir: REPO_ROOT,
          })
        ).toThrow(/self-verification FAILED/);
        expect(fs.existsSync(badSigPath)).toBe(false);

        // 6. package.json registers release:sign:mac & docs/macos-build-guide.md exists
        const rootPkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
        expect(rootPkg.scripts['release:sign:mac']).toBe('node scripts/sign-mac-manifest-offline.mjs');
        expect(fs.existsSync(path.join(REPO_ROOT, 'docs', 'macos-build-guide.md'))).toBe(true);
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    });
  });
});
