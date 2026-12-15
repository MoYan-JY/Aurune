// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  AURUNE_UNIFIED_ED25519_PUBLIC_KEY_PEM,
  AndroidBridge,
  MobileQualityGovernor,
  createAndroidBridge,
  isAllowedAndroidUpdateUrl,
  isSafeApkFileName,
  isValidSha256Hex,
  parseAndroidManifestForwardCompat,
  resolveAndroidUpdateDecision,
  verifyAndroidManifestSignature,
  type AuruneNativePluginsBundle,
} from '@meloharbor/android-bridge';
import { buildAndSignAndroidManifest, isPathInsideRepo } from '../../scripts/build-android-manifest.mjs';

function createMockPlugins(flavor: 'direct' | 'store' = 'direct') {
  const listeners = new Map<string, Array<(data: Record<string, unknown>) => void>>();
  const addListener = (eventName: string, fn: (data: Record<string, unknown>) => void) => {
    const list = listeners.get(eventName) ?? [];
    list.push(fn);
    listeners.set(eventName, list);
    return Promise.resolve({ remove: async () => undefined });
  };

  const mediaStart = vi.fn(async () => ({ ok: true }));
  const mediaUpdate = vi.fn(async () => ({ ok: true }));
  const mediaStop = vi.fn(async () => ({ ok: true }));
  const scanMediaStore = vi.fn(async () => ({
    tracks: [
      {
        mediaStoreId: '10042',
        title: '星潮测试无损',
        artist: 'Aurune Band',
        album: 'Android Hi-Res',
        durationMs: 215000,
        mimeType: 'audio/flac',
        sizeBytes: 34_800_000,
        contentUri: 'content://media/external/audio/media/10042',
        streamUrl: 'http://127.0.0.1:48821/stream/10042?token=deadbeef',
        relativePath: 'Music/星潮测试无损.flac',
        lyricContent: '[00:01.00]海风吹过星潮',
      },
    ],
  }));
  const toggleFloatingLyrics = vi.fn(async (opts: { open?: boolean; locked?: boolean }) => ({
    open: opts.open ?? true,
    locked: opts.locked ?? true,
  }));
  const setFloatingLyricsLocked = vi.fn(async (opts: { locked: boolean }) => ({ locked: opts.locked }));
  const updateFloatingLyrics = vi.fn(async () => ({ ok: true }));
  const updateAppWidget = vi.fn(async () => ({ ok: true }));
  const saveCredential = vi.fn(async () => ({ saved: true }));
  const clearCredential = vi.fn(async () => ({ cleared: true }));
  const downloadAndVerifyApk = vi.fn(async (opts: { fileName: string }) => ({
    ok: true,
    filePath: `/data/user/0/com.meloharbor.aurune/cache/updates/${opts.fileName}`,
  }));
  const installVerifiedApk = vi.fn(async () => ({ ok: true }));
  const openStorePage = vi.fn(async () => ({ ok: true }));
  const saveToGallery = vi.fn(async (opts: { fileName: string }) => ({
    saved: true,
    uri: `content://media/external/images/media/${opts.fileName}`,
  }));
  const openExternalApp = vi.fn(async (opts: { packageNames: string[] }) => ({
    opened: true,
    packageName: opts.packageNames[0],
  }));

  const plugins: AuruneNativePluginsBundle = {
    AuruneMedia: {
      startForegroundPlayback: mediaStart,
      updateMetadata: mediaUpdate,
      stopForegroundPlayback: mediaStop,
      addListener,
    },
    AuruneLibrary: {
      requestAudioPermission: vi.fn(async () => ({ granted: true })),
      scanMediaStore,
      pickSafAudioFiles: vi.fn(async () => ({ tracks: [] })),
      getStreamServerInfo: vi.fn(async () => ({ baseUrl: 'http://127.0.0.1:48821', token: 'deadbeef' })),
    },
    AuruneNetVault: {
      nativeFetch: vi.fn(async (req: { url: string }) => {
        if (req.url.includes('/api/nuser/account/get')) {
          return {
            status: 200,
            ok: true,
            headers: {},
            bodyText: JSON.stringify({
              code: 200,
              account: { id: 9001, vipType: 11 },
              profile: { userId: 9001, nickname: 'MoYan', avatarUrl: 'https://p1.music.126.net/avatar.jpg', vipType: 11 },
            }),
          };
        }
        if (req.url.includes('/api/user/playlist')) {
          return {
            status: 200,
            ok: true,
            headers: {},
            bodyText: JSON.stringify({
              code: 200,
              more: false,
              playlist: [{ id: 88001, name: '我喜欢的音乐', coverImgUrl: 'https://p1.music.126.net/pl.jpg', specialType: 5 }],
            }),
          };
        }
        if (req.url.includes('/api/v6/playlist/detail')) {
          return {
            status: 200,
            ok: true,
            headers: {},
            bodyText: JSON.stringify({
              code: 200,
              playlist: {
                id: 88001,
                tracks: [
                  {
                    id: 5001,
                    name: '海屿星潮',
                    ar: [{ name: 'Aurune' }],
                    al: { name: '黑金典藏', picUrl: 'https://p1.music.126.net/c.jpg' },
                    dt: 210000,
                    fee: 0,
                  },
                ],
                trackIds: [{ id: 5001 }],
              },
            }),
          };
        }
        if (req.url.includes('/api/song/enhance/player/url')) {
          return {
            status: 200,
            ok: true,
            headers: {},
            bodyText: JSON.stringify({
              code: 200,
              data: [{ id: 5001, url: 'http://m701.music.126.net/test.mp3', br: 320000, type: 'mp3' }],
            }),
          };
        }
        return { status: 200, ok: true, headers: {}, bodyText: '{"city":"青岛"}' };
      }),
      openIsolatedLogin: vi.fn(async () => ({
        loggedIn: true,
        cookieHeader: 'MUSIC_U=mock_token_1234567890; __csrf=abc123',
        userId: '9001',
        nickname: 'MoYan',
      })),
      saveCredential,
      getCredential: vi.fn(async () => ({
        exists: true,
        cookieHeader: 'MUSIC_U=mock_token_1234567890; __csrf=abc123',
        metaJson: JSON.stringify({
          provider: 'netease',
          cookieHeader: 'MUSIC_U=mock_token_1234567890; __csrf=abc123',
          userId: '9001',
          updatedAt: new Date().toISOString(),
        }),
      })),
      clearCredential,
    },
    AuruneOverlay: {
      getSafeAreaInsets: vi.fn(async () => ({ top: 44, bottom: 28, left: 0, right: 0 })),
      checkOverlayPermission: vi.fn(async () => ({ granted: true })),
      requestOverlayPermission: vi.fn(async () => ({ granted: true })),
      toggleFloatingLyrics,
      setFloatingLyricsLocked,
      updateFloatingLyrics,
      updateAppWidget,
    },
    AuruneUpdater: {
      getFlavorInfo: vi.fn(async () => ({
        flavor,
        versionName: '1.0.0-beta.0',
        versionCode: 10000,
        abi: 'arm64-v8a',
      })),
      checkUpdate: vi.fn(async () => ({
        status: 'available' as const,
        currentVersion: '1.0.0-beta.0',
        availableVersion: '1.1.0',
        displayVersion: 'v1.1.0',
        forceUpdate: false,
        highlights: ['Android 1.1.0 性能优化'],
        flavor,
        apkUrl: 'https://github.com/MoYan-JY/Aurune/releases/download/android-v1.1.0/Aurune-Android-1.1.0-direct-arm64-v8a.apk',
        apkSha256: 'a'.repeat(64),
        apkSize: 12_000_000,
        storeUrl: 'https://play.google.com/store/apps/details?id=com.meloharbor.aurune',
      })),
      downloadAndVerifyApk,
      installVerifiedApk,
      openStorePage,
    },
    AuruneSystem: {
      hapticFeedback: vi.fn(async () => undefined),
      setKeepScreenOn: vi.fn(async (opts: { enabled: boolean }) => ({ enabled: opts.enabled })),
      setImmersiveMode: vi.fn(async (opts: { enabled: boolean }) => ({ enabled: opts.enabled })),
      getDeviceHealth: vi.fn(async () => ({ batteryPercent: 86, isCharging: true, lowPowerMode: false, thermalStatus: 0 })),
      saveToGallery,
      shareMedia: vi.fn(async () => ({ shared: true })),
      openExternalApp,
      addListener,
    },
  };

  return {
    plugins,
    emitNative: (event: string, data: Record<string, unknown>) => {
      for (const fn of listeners.get(event) ?? []) fn(data);
    },
    spies: {
      mediaStart,
      mediaUpdate,
      scanMediaStore,
      toggleFloatingLyrics,
      setFloatingLyricsLocked,
      updateFloatingLyrics,
      updateAppWidget,
      saveCredential,
      clearCredential,
      downloadAndVerifyApk,
      installVerifiedApk,
      openStorePage,
      saveToGallery,
      openExternalApp,
    },
  };
}

describe('M14: Android Edition Bridge, MobileQualityGovernor & Independent Ed25519 Updater', () => {
  it('exposes Android HostCapabilities and wires all 6 native Kotlin plugins cleanly', async () => {
    const { plugins, spies, emitNative } = createMockPlugins('direct');
    const bridge = createAndroidBridge({ plugins, flavor: 'direct', skipDemoSeed: true, dbName: 'test-android-1' });
    expect(bridge).toBeInstanceOf(AndroidBridge);

    const boot = await bridge.getBootstrap();
    expect(boot.appVersion).toBe('Beta v2.3.8');
    expect(boot.gpuInfo?.mobileHealth?.batteryPercent).toBe(86);
    expect(boot.gpuInfo?.mobileHealth?.isCharging).toBe(true);
    expect(boot.platform).toBe('android');
    expect(boot.capabilities.runtime).toBe('android');
    expect(boot.capabilities.isAndroid).toBe(true);
    expect(boot.capabilities.androidFlavor).toBe('direct');
    expect(boot.capabilities.supportsFloatingLyrics).toBe(true);
    expect(boot.capabilities.supportsMediaStoreScan).toBe(true);
    expect(boot.capabilities.supportsHiFiMpv).toBe(false);
    expect(boot.capabilities.supportsFfmpegExport).toBe(false);

    // Plugin 1: ForegroundService + MediaSession + Widget sync + headphone noisy pause + ms->sec seek
    const receivedCommands: Array<{ command: string; value?: number }> = [];
    bridge.onEvent('playback:command', (p) => receivedCommands.push(p as { command: string; value?: number }));
    bridge.updateSmtc({
      title: '星潮序曲',
      artist: 'Aurune',
      album: 'Harbor',
      coverPath: null,
      playing: true,
      positionSec: 12,
      durationSec: 180,
    });
    expect(spies.mediaStart).toHaveBeenCalledTimes(1);
    expect(spies.updateAppWidget).toHaveBeenCalledTimes(1);
    emitNative('audioNoisy', {});
    emitNative('mediaCommand', { command: 'seek', value: 90_000 });
    expect(receivedCommands).toEqual([
      { command: 'pause' },
      { command: 'seek', value: 90 },
    ]);

    // Plugin 2: MediaStore scan + sibling lyric auto-import
    const imported = await bridge.libraryImportPaths(['__android_mediastore__']);
    expect(spies.scanMediaStore).toHaveBeenCalledTimes(1);
    expect(imported.added).toBe(1);
    expect(imported.tracks[0].audioSpec.lossless).toBe(true);
    expect(imported.tracks[0].filePath).toContain('http://127.0.0.1:48821/stream/10042?token=');

    // Plugin 3: Isolated login + Keystore credential save + ProviderGateway playlist sync + HTTPS stream upgrade + 3-layer logout wipe
    const acc = await bridge.providerOpenLogin('netease');
    expect(spies.saveCredential).toHaveBeenCalledTimes(1);
    expect(acc.loggedIn).toBe(true);
    expect(acc.nickname).toBe('MoYan');
    const synced = await bridge.providerSyncPlaylists('netease');
    expect(synced.playlists.length).toBeGreaterThanOrEqual(1);
    expect(synced.trackCount).toBe(1);
    const stream = await bridge.providerResolveStream('netease:5001', 1);
    expect(stream.playability).toBe('playable');
    expect(stream.url).toBe('https://m701.music.126.net/test.mp3');
    await bridge.providerLogout('netease');
    expect(spies.clearCredential).toHaveBeenCalledWith({ provider: 'netease' });

    // Plugin 4: Touch-through floating lyrics
    const opened = await bridge.toggleDesktopLyrics(true);
    expect(opened).toBe(true);
    expect(spies.toggleFloatingLyrics).toHaveBeenCalledWith({ open: true, locked: true });
    bridge.broadcastDesktopLyrics({
      text: '海风吹过星潮',
      nextText: '下一句',
      title: '星潮测试无损',
      artist: 'Aurune Band',
      playing: true,
      locked: true,
      fontSize: 28,
    });
    expect(spies.updateFloatingLyrics).toHaveBeenCalledTimes(1);
    const unlocked = await bridge.setDesktopLyricsLocked(false);
    expect(unlocked).toBe(false);

    // Plugin 6: Gallery save & One-tap save QR + open official music app (no manual screenshot!)
    const posterRes = await bridge.saveDataUrlPng('data:image/png;base64,iVBORw0KGgo=', 'poster.png');
    expect(posterRes.saved).toBe(true);
    expect(spies.saveToGallery).toHaveBeenCalledTimes(1);

    const qrOpenRes = await bridge.androidSaveQrAndOpenApp('kugou', 'data:image/png;base64,iVBORw0KGgo=');
    expect(qrOpenRes.saved).toBe(true);
    expect(qrOpenRes.opened).toBe(true);
    expect(spies.openExternalApp).toHaveBeenCalledWith(
      expect.objectContaining({ packageNames: expect.arrayContaining(['com.kugou.android']) })
    );

    // Regression invariants for real-device Android bug fixes:
    const repoRoot = path.resolve(__dirname, '../..');
    // 1. MediaPlaybackService must NOT steal AudioFocus from WebView Chromium <audio>
    const mediaSvcKt = fs
      .readFileSync(
        path.join(repoRoot, 'apps/android/android/app/src/main/java/com/meloharbor/aurune/playback/MediaPlaybackService.kt'),
        'utf8'
      )
      .replace(/\/\/.*$/gm, '');
    expect(mediaSvcKt).not.toMatch(/audioManager\.requestAudioFocus\s*\(/);
    // 2. AndroidManifest declares <queries> for one-tap official music app launch on Android 11+
    const manifestXml = fs.readFileSync(
      path.join(repoRoot, 'apps/android/android/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    expect(manifestXml).toContain('<queries>');
    expect(manifestXml).toContain('com.netease.cloudmusic');
    expect(manifestXml).toContain('com.kugou.android');
    expect(manifestXml).toContain('com.ss.android.ugc.aweme');
    // 3. Global CSS removes Android blue tap highlight box
    const globalCss = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/styles/global.css'), 'utf8');
    expect(globalCss).toContain('-webkit-tap-highlight-color: transparent');
    // 4. LyricStage renders 3D preset popover via Portal so mobile overflow-x toolbar never clips it
    const lyricStageTsx = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/lyrics/LyricStage.tsx'), 'utf8');
    expect(lyricStageTsx).toContain('createPortal');
    expect(lyricStageTsx).toContain('data-testid="stage-preset-popover"');
    // 5. LibraryPage provides compact mobile Master-Detail playlist back navigation
    const libraryPageTsx = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/pages/LibraryPage.tsx'), 'utf8');
    expect(libraryPageTsx).toContain('playlists-mobile-back-btn');
  });

  it('enforces MobileQualityGovernor 100% zero-GPU suspend in background and thermal/battery downgrade', () => {
    const gov = new MobileQualityGovernor('ultra');

    // Foreground healthy -> Retina-sharp DPR <= 2.25
    const fg = gov.getSnapshot();
    expect(fg.gpuSuspended).toBe(false);
    expect(fg.maxDpr).toBeGreaterThanOrEqual(2.0);
    expect(fg.maxDpr).toBeLessThanOrEqual(2.25);
    expect(fg.effectiveTier).toBe('ultra');

    // Background -> 100% zero-GPU stop
    const bg = gov.setVisibility('background');
    expect(bg.gpuSuspended).toBe(true);
    expect(bg.effectiveTier).toBe('still');
    expect(bg.maxDpr).toBe(1);

    // Foreground resumed -> restores healthy tier
    const resumed = gov.setVisibility('foreground');
    expect(resumed.gpuSuspended).toBe(false);
    expect(resumed.effectiveTier).toBe('ultra');

    // Light thermal (status 1) -> balanced
    const lightWarm = gov.updateDeviceHealth({ thermalStatus: 1 });
    expect(lightWarm.effectiveTier).toBe('balanced');

    // Moderate/Severe thermal (status 2..4) -> eco + DPR <= 1.5
    const warm = gov.updateDeviceHealth({ thermalStatus: 3 });
    expect(warm.effectiveTier).toBe('eco');
    expect(warm.maxDpr).toBeLessThanOrEqual(1.5);

    // Cooled down + low battery (12%) -> eco
    const lowBat = gov.updateDeviceHealth({ thermalStatus: 0, batteryPercent: 12, lowPowerMode: false });
    expect(lowBat.effectiveTier).toBe('eco');
  });

  it('verifies Ed25519 signature, rejects 1-byte tampering, ignores unknown forward-compat fields, and enforces channels.stable', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

    // Forward-compatible manifest containing future unknown extension fields
    const forwardManifest = {
      schemaVersion: 1,
      platform: 'android',
      futureTopLevelField: { rolloutPercent: 50, platforms: ['android', 'harmonyos'] },
      channels: {
        stable: {
          version: '2.5.0',
          versionCode: 20500,
          displayVersion: 'v2.5.0',
          pubDate: '2026-12-06T00:00:00Z',
          minAndroidSdk: 26,
          forceUpdate: false,
          highlights: ['新架构测试'],
          futureChannelMetadata: { experimentId: 'exp_99' },
          storeUrls: {
            googlePlay: 'https://play.google.com/store/apps/details?id=com.meloharbor.aurune',
          },
          artifacts: {
            'arm64-v8a': {
              fileName: 'Aurune-Android-2.5.0-direct-arm64-v8a.apk',
              size: 29_400_000,
              sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
              urls: ['https://github.com/MoYan-JY/MeloHarbor/releases/download/android-v2.5.0/Aurune-Android-2.5.0-direct-arm64-v8a.apk'],
            },
            'arm64-v9a-future': {
              fileName: 'Aurune-Android-2.5.0-future.apk',
              size: 1234,
              sha256: 'f'.repeat(64),
              urls: ['https://github.com/MoYan-JY/MeloHarbor/releases/download/android-v2.5.0/Aurune-Android-2.5.0-future.apk'],
            },
          },
        },
      },
    };

    const rawJson = JSON.stringify(forwardManifest, null, 2);
    const bytes = new TextEncoder().encode(rawJson);
    const sigBase64 = crypto.sign(null, Buffer.from(bytes), privateKey).toString('base64');

    // Valid signature passes
    expect(await verifyAndroidManifestSignature(bytes, sigBase64, pubPem)).toBe(true);

    // 1-byte tamper MUST fail
    const tampered = new Uint8Array(bytes);
    tampered[tampered.length - 3] ^= 0x01;
    expect(await verifyAndroidManifestSignature(tampered, sigBase64, pubPem)).toBe(false);

    // Forward-compat parser succeeds cleanly ignoring unknown fields
    const parsed = parseAndroidManifestForwardCompat(rawJson);
    expect(parsed.ok).toBe(true);
    expect(parsed.release?.version).toBe('2.5.0');
    expect(parsed.artifact?.fileName).toBe('Aurune-Android-2.5.0-direct-arm64-v8a.apk');

    // Missing channels.stable MUST fail even if channels.beta exists (AGENTS.md Section 1)
    const betaOnly = JSON.stringify({
      schemaVersion: 1,
      platform: 'android',
      channels: {
        beta: forwardManifest.channels.stable,
      },
    });
    const betaParsed = parseAndroidManifestForwardCompat(betaOnly);
    expect(betaParsed.ok).toBe(false);
    expect(betaParsed.error).toContain('channels.stable');
  });

  it('strictly separates direct (FileProvider APK) vs store (redirect only) flavors and enforces HTTPS/SHA-256/filename guards', async () => {
    // Transport & filename & SHA-256 guards
    expect(isAllowedAndroidUpdateUrl('https://github.com/MoYan-JY/MeloHarbor/releases/latest/download/a.apk')).toBe(true);
    expect(isAllowedAndroidUpdateUrl('http://127.0.0.1:8080/a.apk', true)).toBe(true);
    expect(isAllowedAndroidUpdateUrl('http://evil.example.com/a.apk', true)).toBe(false);
    expect(isAllowedAndroidUpdateUrl('https://user:pass@github.com/a.apk', true)).toBe(false);
    expect(isSafeApkFileName('Aurune-Android-2.4.1-direct-arm64-v8a.apk')).toBe(true);
    expect(isSafeApkFileName('../evil.apk')).toBe(false);
    expect(isSafeApkFileName('not-apk.exe')).toBe(false);
    expect(isValidSha256Hex('a'.repeat(64))).toBe(true);
    expect(isValidSha256Hex('short')).toBe(false);

    const parsed = parseAndroidManifestForwardCompat(
      JSON.stringify({
        schemaVersion: 1,
        platform: 'android',
        channels: {
          stable: {
            version: '2.5.0',
            versionCode: 20500,
            displayVersion: 'v2.5.0',
            pubDate: '2026-12-06T00:00:00Z',
            minAndroidSdk: 26,
            storeUrls: { googlePlay: 'https://play.google.com/store/apps/details?id=com.meloharbor.aurune' },
            artifacts: {
              'arm64-v8a': {
                fileName: 'Aurune-Android-2.5.0-direct-arm64-v8a.apk',
                size: 25_000_000,
                sha256: 'b'.repeat(64),
                urls: ['https://github.com/MoYan-JY/MeloHarbor/releases/download/android-v2.5.0/Aurune-Android-2.5.0-direct-arm64-v8a.apk'],
              },
            },
          },
        },
      })
    );
    expect(parsed.ok).toBe(true);

    const directDecision = resolveAndroidUpdateDecision({
      flavor: 'direct',
      currentVersionCode: 20401,
      release: parsed.release!,
      artifact: parsed.artifact!,
    });
    expect(directDecision.action).toBe('download_and_fileprovider_install');

    const storeDecision = resolveAndroidUpdateDecision({
      flavor: 'store',
      currentVersionCode: 20401,
      release: parsed.release!,
      artifact: parsed.artifact!,
    });
    expect(storeDecision.action).toBe('open_store_page');
    expect(storeDecision.targetUrl).toContain('play.google.com');

    // Verify store-flavor AndroidBridge NEVER calls downloadAndVerifyApk or installVerifiedApk
    const storeMock = createMockPlugins('store');
    const storeBridge = createAndroidBridge({ plugins: storeMock.plugins, flavor: 'store', skipDemoSeed: true, dbName: 'test-android-store' });
    await storeBridge.getBootstrap();
    await storeBridge.updaterCheck();
    await storeBridge.updaterDownload();
    await storeBridge.updaterInstallAndRestart();
    expect(storeMock.spies.downloadAndVerifyApk).not.toHaveBeenCalled();
    expect(storeMock.spies.installVerifiedApk).not.toHaveBeenCalled();
    expect(storeMock.spies.openStorePage).toHaveBeenCalled();

    // Verify direct-flavor AndroidBridge downloads & installs via FileProvider
    const directMock = createMockPlugins('direct');
    const directBridge = createAndroidBridge({ plugins: directMock.plugins, flavor: 'direct', skipDemoSeed: true, dbName: 'test-android-direct' });
    await directBridge.getBootstrap();
    await directBridge.updaterCheck();
    const dlState = await directBridge.updaterDownload();
    expect(dlState.status).toBe('ready_to_install');
    expect(directMock.spies.downloadAndVerifyApk).toHaveBeenCalledTimes(1);
    const inst = await directBridge.updaterInstallAndRestart();
    expect(inst.started).toBe(true);
    expect(directMock.spies.installVerifiedApk).toHaveBeenCalledTimes(1);
  });

  it('signs and verifies manifest-android.json via build-android-manifest.mjs and audits Kotlin/Gradle compliance', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-android-manifest-'));
    try {
      const dummyApk = path.join(tmpDir, 'Aurune-Android-2.4.1-beta.0-direct-arm64-v8a.apk');
      fs.writeFileSync(dummyApk, Buffer.from('PK\x03\x04aurune-dummy-apk-payload-2.4.1'));
      const { privateKey } = crypto.generateKeyPairSync('ed25519');
      const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

      const out = buildAndSignAndroidManifest({
        apkPath: dummyApk,
        version: '2.4.1-beta.0',
        versionCode: 20401,
        displayVersion: 'Beta v2.4.1',
        baseUrls: ['https://github.com/MoYan-JY/MeloHarbor/releases/download/android-v2.4.1'],
        highlights: ['Android 原生端首发'],
        privateKeyPem: privPem,
        outDir: tmpDir,
      });

      const manifestBytes = fs.readFileSync(out.manifestPath);
      const sigText = fs.readFileSync(out.sigPath, 'utf8').trim();
      expect(await verifyAndroidManifestSignature(new Uint8Array(manifestBytes), sigText, out.publicKeyPem)).toBe(true);

      const parsed = parseAndroidManifestForwardCompat(manifestBytes.toString('utf8'));
      expect(parsed.ok).toBe(true);
      expect(parsed.artifact?.sha256).toBe(out.sha256);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // Security check: repo-internal key path must be flagged
    expect(isPathInsideRepo(path.resolve('scripts/fake.pem'))).toBe(true);
    expect(isPathInsideRepo(path.resolve('..', 'MeloHarbor-Release-Keys', 'meloharbor-update-private.pem'))).toBe(false);

    // Static audit: unified Ed25519 SPKI public key in Kotlin matches TypeScript verbatim
    const ktVerifier = fs.readFileSync(
      path.resolve('apps/android/android/app/src/main/java/com/meloharbor/aurune/updater/Ed25519ManifestVerifier.kt'),
      'utf8'
    );
    const spkiCore = AURUNE_UNIFIED_ED25519_PUBLIC_KEY_PEM.split('\n')[1].trim();
    expect(ktVerifier).toContain(spkiCore);

    // Static audit: main manifest excludes REQUEST_INSTALL_PACKAGES; direct adds it; store strips it
    const mainManifest = fs.readFileSync(path.resolve('apps/android/android/app/src/main/AndroidManifest.xml'), 'utf8');
    const directManifest = fs.readFileSync(path.resolve('apps/android/android/app/src/direct/AndroidManifest.xml'), 'utf8');
    const storeManifest = fs.readFileSync(path.resolve('apps/android/android/app/src/store/AndroidManifest.xml'), 'utf8');
    expect(mainManifest).not.toContain('android.permission.REQUEST_INSTALL_PACKAGES');
    expect(directManifest).toContain('android.permission.REQUEST_INSTALL_PACKAGES');
    expect(directManifest).toContain('androidx.core.content.FileProvider');
    expect(storeManifest).toContain('tools:node="remove"');

    // Static audit: capacitor.config.ts MUST keep captureInput: false so Android IME / Gboard / Chinese typing works
    const capCfg = fs.readFileSync(path.resolve('apps/android/capacitor.config.ts'), 'utf8');
    expect(capCfg).toContain('captureInput: false');

    // Static audit: proguard-rules.pro MUST keep com.getcapacitor.** and @PermissionCallback / @ActivityCallback
    const proguard = fs.readFileSync(path.resolve('apps/android/android/app/proguard-rules.pro'), 'utf8');
    expect(proguard).toContain('-keep class com.getcapacitor.**');
    expect(proguard).toContain('@com.getcapacitor.annotation.PermissionCallback');
    expect(proguard).toContain('@com.getcapacitor.annotation.ActivityCallback');

    // Static audit: IsolatedAuthDialog fixes tablet 25%-squeeze bug, enables popup windows & auto-polls QQ/NetEase cookies
    const isolatedAuth = fs.readFileSync(
      path.resolve('apps/android/android/app/src/main/java/com/meloharbor/aurune/network/IsolatedAuthDialog.kt'),
      'utf8'
    );
    expect(isolatedAuth).toContain('loadWithOverviewMode = !isWideTablet');
    expect(isolatedAuth).toContain('setSupportMultipleWindows(true)');
    expect(isolatedAuth).toContain('qm_keyst');
    expect(isolatedAuth).toContain('MUSIC_U');

    // Static audit: MainActivity resumes WebView & SpatialParticleUniverse handles webglcontextlost (zero black screen on cancel!)
    const mainAct = fs.readFileSync(
      path.resolve('apps/android/android/app/src/main/java/com/meloharbor/aurune/MainActivity.kt'),
      'utf8'
    );
    expect(mainAct).toContain('resumeTimers()');
    const spatial = fs.readFileSync(path.resolve('apps/renderer/src/stage/SpatialParticleUniverse.tsx'), 'utf8');
    expect(spatial).toContain('webglcontextlost');
    expect(spatial).toContain('webglcontextrestored');

    // Static audit: all 4 GPL-3.0-only compliance notices bundled into Android assets
    for (const notice of ['LICENSE', 'THIRD-PARTY-LICENSES.txt', 'NOTICE', 'DISCLAIMER.md']) {
      expect(fs.existsSync(path.resolve('apps/android/android/app/src/main/assets/notices', notice))).toBe(true);
    }

    // Static audit: Beta v1.2.3 real-device regression guards (QR capture, QQ/WeChat selector, Qishui dual buttons, IDB recovery, mobile full-row play)
    const isolatedDialog = fs.readFileSync(
      path.resolve('apps/android/android/app/src/main/java/com/meloharbor/aurune/network/IsolatedAuthDialog.kt'),
      'utf8'
    );
    expect(isolatedDialog).toContain('存码打开 QQ');
    expect(isolatedDialog).toContain('存码打开微信');
    expect(isolatedDialog).toContain('switchQqTabAndSaveQr');
    expect(isolatedDialog).toContain('PixelCopy.request');
    expect(isolatedDialog).toContain('frameQrBitmapWithWhiteQuietZone');
    expect(isolatedDialog).toContain('isAlgorithmicDarkeningAllowed = false');

    const qrModal = fs.readFileSync(path.resolve('apps/renderer/src/components/ProviderQrLoginModal.tsx'), 'utf8');
    expect(qrModal).toContain('buildCrispPaddedQrDataUrl');
    expect(qrModal).toContain('allowWebFallback: false');
    expect(qrModal).toContain('存码打开抖音');
    expect(qrModal).toContain('存码打开汽水');
    expect(qrModal).toContain('visibilitychange');

    const libPage = fs.readFileSync(path.resolve('apps/renderer/src/pages/LibraryPage.tsx'), 'utf8');
    expect(libPage).toContain('if (isCompactViewport) {');
    expect(libPage).toContain('playEntryTrack(entry);');
    expect(libPage).toContain('void playTrackFromList(playListIds, targetId, origin, false);');
  });

  it('WebDatabase transparently recovers when Android WebView closes an IDBDatabase connection', async () => {
    const { WebDatabase } = await import('../../packages/web-bridge/src/db.js');
    const prevIdb = (globalThis as Record<string, unknown>).indexedDB;
    let reopenCount = 0;
    let recoveredWrites = 0;
    const storeData = new Map<string, unknown>();
    const fakeHealthyDb = {
      objectStoreNames: { contains: () => true },
      transaction: () => {
        const tx: Record<string, unknown> = {
          oncomplete: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onabort: null as (() => void) | null,
          objectStore: () => ({
            put: (row: { key?: string }) => {
              recoveredWrites += 1;
              if (row && typeof row.key === 'string') storeData.set(row.key, row);
              queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
            },
            get: (key: string) => {
              const req: Record<string, unknown> = { result: storeData.get(key), onsuccess: null, onerror: null };
              queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
              return req;
            },
          }),
        };
        return tx;
      },
      close: vi.fn(),
    };
    (globalThis as Record<string, unknown>).indexedDB = {
      open: () => {
        reopenCount += 1;
        const req: Record<string, unknown> = { result: fakeHealthyDb, onsuccess: null, onerror: null };
        queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
        return req;
      },
    };
    try {
      const db = new WebDatabase('test-idb-closing-recovery');
      // Simulate an Android WebView background suspension where IDBDatabase.transaction() throws
      // "Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing."
      let closingTxCalls = 0;
      const fakeClosingDb = {
        transaction: () => {
          closingTxCalls += 1;
          const err = new Error("Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing.");
          err.name = 'InvalidStateError';
          throw err;
        },
        close: vi.fn(),
      };
      (db as unknown as { idb: unknown }).idb = fakeClosingDb;

      // Must NOT throw; must close stale handle, reopen a fresh IDBDatabase, and succeed!
      const payload = new Uint8Array([1, 2, 3, 4]);
      await expect(db.putBlob('recovery-key', payload, 'application/octet-stream')).resolves.toBeUndefined();
      expect(closingTxCalls).toBe(1);
      expect(fakeClosingDb.close).toHaveBeenCalledTimes(1);
      expect(reopenCount).toBe(1);
      expect(recoveredWrites).toBe(1);
      const rec = await db.getBlob('recovery-key');
      expect(rec?.key).toBe('recovery-key');
      expect(rec?.mimeType).toBe('application/octet-stream');
      expect(rec?.blob).toBeTruthy();
    } finally {
      if (prevIdb === undefined) {
        delete (globalThis as Record<string, unknown>).indexedDB;
      } else {
        (globalThis as Record<string, unknown>).indexedDB = prevIdb;
      }
    }
  });

  it('isolates Android online search results from 全部歌曲/已删除, auto-promotes on favorite/playlist, guards virtual mod:* IDs, and keeps mobile search/weather accessible', async () => {
    const { WebDatabase } = await import('../../packages/web-bridge/src/db.js');
    const { AndroidProviderLibraryStore } = await import('../../packages/android-bridge/src/provider-adapter.js');

    const db = new WebDatabase(`test-android-search-iso-${Date.now()}`);
    await db.init();
    const store = new AndroidProviderLibraryStore(db);

    // 1. Existing library track stays in 全部歌曲
    store.upsertTrack({
      trackId: 'netease:lib1',
      source: 'netease',
      nativeId: 'lib1',
      filePath: null,
      contentFingerprint: null,
      title: '已在库曲目',
      artist: 'Aurune',
      album: 'Library',
      discNumber: 1,
      trackNumber: 1,
      durationMs: 210_000,
      audioSpec: { codec: 'FLAC', lossless: true },
      coverCacheKey: null,
      lyricRef: null,
      playability: 'playable',
      isFavorite: false,
    });

    // 2. Ephemeral online search hits (inLibrary: false) MUST NOT pollute 全部歌曲 or 已删除
    store.upsertTrack(
      {
        trackId: 'netease:search1',
        source: 'netease',
        nativeId: 'search1',
        filePath: null,
        contentFingerprint: null,
        title: '全网搜试听曲A',
        artist: '歌手A',
        album: '专辑A',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 200_000,
        audioSpec: { codec: 'MP3', lossless: false },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        isFavorite: false,
      },
      { inLibrary: false }
    );
    store.upsertTrack(
      {
        trackId: 'qq:search2',
        source: 'qq',
        nativeId: 'search2',
        filePath: null,
        contentFingerprint: null,
        title: '全网搜试听曲B',
        artist: '歌手B',
        album: '专辑B',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 205_000,
        audioSpec: { codec: 'MP3', lossless: false },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        isFavorite: false,
      },
      { inLibrary: false }
    );
    // Re-searching an existing library track MUST NOT downgrade it out of 全部歌曲
    store.upsertTrack(
      {
        trackId: 'netease:lib1',
        source: 'netease',
        nativeId: 'lib1',
        filePath: null,
        contentFingerprint: null,
        title: '已在库曲目',
        artist: 'Aurune',
        album: 'Library',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 210_000,
        audioSpec: { codec: 'FLAC', lossless: true },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        isFavorite: false,
      },
      { inLibrary: false }
    );
    await store.flush();

    expect((await db.listTracks()).tracks.map((t) => t.trackId)).toEqual(['netease:lib1']);
    expect(db.listDeletedTracks()).toEqual([]);
    // Still directly retrievable & queueable for playback
    expect(db.getTrackByIdSync('netease:search1')?.title).toBe('全网搜试听曲A');
    const q = await db.setQueueTracks(['netease:search1', 'mod:demo:999'], 'netease:search1', 'manual');
    expect(q.items.map((i) => i.trackId)).toEqual(['netease:search1']);

    // 3. Favoriting search1 auto-promotes it into 全部歌曲 & 我喜欢的
    const fav = await db.toggleFavorite('netease:search1');
    expect(fav?.isFavorite).toBe(true);
    expect((await db.listTracks()).tracks.map((t) => t.trackId).sort()).toEqual(['netease:lib1', 'netease:search1']);

    // 4. Adding search2 to a playlist auto-promotes it into 全部歌曲 while skipping virtual mod:* IDs
    const pl = await db.createPlaylist('安卓新歌单');
    await db.addTracksToPlaylist(pl.playlistId, ['qq:search2', 'mod:demo:999']);
    await db.addTracksToPlaylist('modpl:virtual', ['qq:search2']);
    expect((await db.getPlaylistTracks(pl.playlistId)).map((t) => t.trackId)).toEqual(['qq:search2']);
    expect((await db.listTracks()).tracks.map((t) => t.trackId).sort()).toEqual([
      'netease:lib1',
      'netease:search1',
      'qq:search2',
    ]);
    expect(await db.toggleFavorite('mod:demo:999')).toBeNull();

    // 5. Explicit empty provider list returns [] cleanly on AndroidBridge
    const { plugins } = createMockPlugins('direct');
    const bridge = createAndroidBridge({ plugins, flavor: 'direct', skipDemoSeed: true, dbName: `test-android-empty-search-${Date.now()}` });
    await bridge.getBootstrap();
    expect(await bridge.providerSearch('稻香', [])).toEqual([]);

    // 6. Static regression guards for mobile search, weather forecast clamping, and Android Back integration
    const headerQuickSearchTsx = fs.readFileSync(
      path.resolve('apps/renderer/src/components/HeaderQuickSearch.tsx'),
      'utf8'
    );
    expect(headerQuickSearchTsx).not.toContain('mh-mobile-hide');
    expect(headerQuickSearchTsx).toContain('__auruneCloseQuickSearch');
    expect(headerQuickSearchTsx).toContain('mh-quick-search-mobile-sheet');

    const weatherWidgetTsx = fs.readFileSync(
      path.resolve('apps/renderer/src/components/LocalTimeWeatherWidget.tsx'),
      'utf8'
    );
    expect(weatherWidgetTsx).toContain('__auruneCloseWeatherPopover');
    expect(weatherWidgetTsx).toContain('mh-weather-forecast-popover');

    const appTsx = fs.readFileSync(path.resolve('apps/renderer/src/App.tsx'), 'utf8');
    expect(appTsx).toContain('__auruneCloseQuickSearch');
    expect(appTsx).toContain('__auruneCloseWeatherPopover');

    const mobileCss = fs.readFileSync(path.resolve('apps/renderer/src/styles/mobile.css'), 'utf8');
    expect(mobileCss).toContain('.mh-weather-forecast-popover');
    expect(mobileCss).toContain('.mh-quick-search-mobile-sheet');
  });

  it('Audit Hardening Regression: scoped logout, native Ed25519 trust anchor, SSRF guard, store script-Mod ban, updaterSkipVersion, and AGENTS.md compliance', async () => {
    // 1. Native Kotlin P0 security & stability static invariants
    const netVaultKt = fs.readFileSync(
      path.resolve('apps/android/android/app/src/main/java/com/meloharbor/aurune/network/AuruneNetVaultPlugin.kt'),
      'utf8'
    );
    expect(netVaultKt).not.toContain('deleteAllData()');
    expect(netVaultKt).not.toContain('removeAllCookies(');
    expect(netVaultKt).toContain('deleteOrigin(');
    expect(netVaultKt).toContain('SafeNetworkGuard.PUBLIC_ONLY_DNS');
    expect(netVaultKt).toContain('executeWithSafeRedirects');

    const proxyKt = fs.readFileSync(
      path.resolve('apps/android/android/app/src/main/java/com/meloharbor/aurune/network/LocalAudioProxyServer.kt'),
      'utf8'
    );
    expect(proxyKt).toContain('SafeNetworkGuard.PUBLIC_ONLY_DNS');
    expect(proxyKt).toContain('MessageDigest.isEqual');
    expect(proxyKt).toContain('headersSent');
    expect(proxyKt).not.toContain('Access-Control-Allow-Origin: *');

    const updaterKt = fs.readFileSync(
      path.resolve('apps/android/android/app/src/main/java/com/meloharbor/aurune/updater/AuruneUpdaterPlugin.kt'),
      'utf8'
    );
    expect(updaterKt).toContain('lastVerifiedRelease');
    expect(updaterKt).toContain('lastVerifiedApkSha256');
    expect(updaterKt).toContain('KEY_BACKUP_VERSION_CODE');
    expect(updaterKt).not.toContain('MoYan-JY/MeloHarbor');

    const verifierKt = fs.readFileSync(
      path.resolve('apps/android/android/app/src/main/java/com/meloharbor/aurune/updater/Ed25519ManifestVerifier.kt'),
      'utf8'
    );
    expect(verifierKt).not.toContain('MoYan-JY/MeloHarbor');

    const widgetKt = fs.readFileSync(
      path.resolve('apps/android/android/app/src/main/java/com/meloharbor/aurune/overlay/AuruneAppWidgetProvider.kt'),
      'utf8'
    );
    expect(widgetKt).not.toContain('MediaPlaybackService.onMediaCommand');

    const manifestXml = fs.readFileSync(
      path.resolve('apps/android/android/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    expect(manifestXml).not.toContain('IsolatedAuthActivity');

    // 2. AndroidBridge updaterSkipVersion stays in Android channel & never leaks Web Beta v3.3.0
    const { plugins } = createMockPlugins('direct');
    const bridge = createAndroidBridge({
      plugins,
      flavor: 'direct',
      skipDemoSeed: true,
      dbName: `test-android-audit-${Date.now()}`,
    });
    const boot = await bridge.getBootstrap();
    expect(boot.userDataDir).toBe('indexeddb://aurune-android-db');
    const skipped = await bridge.updaterSkipVersion('2.4.0-beta.0');
    expect(skipped.status).toBe('up_to_date');
    expect(skipped.currentDisplayVersion).toContain('Android direct');
    expect(skipped.currentDisplayVersion).not.toContain('(Web)');

    // 3. Android manifest verifier parses webPatch & resolves delta_patch when nativeMinVersionCode <= current
    const parsedPatch = parseAndroidManifestForwardCompat(
      JSON.stringify({
        schemaVersion: 1,
        platform: 'android',
        channels: {
          stable: {
            version: '2.3.0-beta.0',
            versionCode: 20300,
            displayVersion: 'Beta v2.3.0',
            pubDate: '2026-12-11T00:00:00Z',
            webPatch: {
              fileName: 'Aurune-Android-Beta-v2.3.0-web-patch.zip',
              size: 1200000,
              sha256: 'a'.repeat(64),
              nativeMinVersionCode: 20200,
              fileCount: 12,
              urls: ['https://dl.moyan-aurune.workers.dev/latest/Aurune-Android-Beta-v2.3.0-web-patch.zip'],
            },
            artifacts: {
              'arm64-v8a': {
                fileName: 'Aurune-Android-Beta-v2.3.0-direct-arm64-v8a.apk',
                size: 15800000,
                sha256: 'b'.repeat(64),
                urls: ['https://dl.moyan-aurune.workers.dev/latest/Aurune-Android-Beta-v2.3.0-direct-arm64-v8a.apk'],
              },
            },
          },
        },
      })
    );
    expect(parsedPatch.ok).toBe(true);
    expect(parsedPatch.webPatch?.fileCount).toBe(12);
    const deltaDec = resolveAndroidUpdateDecision({
      flavor: 'direct',
      currentVersionCode: 20200,
      currentNativeVersionCode: 20200,
      release: parsedPatch.release!,
      artifact: parsedPatch.artifact!,
      webPatch: parsedPatch.webPatch,
    });
    expect(deltaDec.action).toBe('delta_patch');
    const storeDec = resolveAndroidUpdateDecision({
      flavor: 'store',
      currentVersionCode: 20200,
      currentNativeVersionCode: 20200,
      release: parsedPatch.release!,
      artifact: parsedPatch.artifact!,
      webPatch: parsedPatch.webPatch,
    });
    expect(storeDec.action).toBe('open_store_page');

    // 4. Android NOTICE & copyright compliance
    const androidNotice = fs.readFileSync(
      path.resolve('apps/android/android/app/src/main/assets/notices/NOTICE'),
      'utf8'
    );
    expect(androidNotice).toContain('Copyright © 2026 · 作者：MoYan');
    expect(androidNotice).not.toContain('Setup.exe');
    expect(androidNotice).not.toContain('LICENSE.electron.txt');

    const androidThirdParty = fs.readFileSync(
      path.resolve('apps/android/android/app/src/main/assets/notices/THIRD-PARTY-LICENSES.txt'),
      'utf8'
    );
    expect(androidThirdParty).toContain('@capacitor/android');
    expect(androidThirdParty).toContain('OkHttp');
    expect(androidThirdParty).toContain('BouncyCastle');
    expect(androidThirdParty).not.toContain('electron@');

    // 5. Dynamic store script-Mod ban & touch scroll fix
    const modBridgeTs = fs.readFileSync(path.resolve('apps/renderer/src/mods/modRuntimeBridge.ts'), 'utf8');
    expect(modBridgeTs).toContain('allowScriptMods: () => !isStoreBuildRestricted()');

    const queueDrawerTsx = fs.readFileSync(path.resolve('apps/renderer/src/components/QueueDrawer.tsx'), 'utf8');
    expect(queueDrawerTsx).toContain("ev.pointerType === 'touch'");
  });

  it('streams live isCharging & batteryPercent changes through MobileQualityGovernor and AndroidBridge', async () => {
    const { plugins, emitNative } = createMockPlugins('direct');
    const bridge = createAndroidBridge({ plugins, flavor: 'direct', skipDemoSeed: true, dbName: 'test-android-charging' });

    const boot = await bridge.getBootstrap();
    expect(boot.gpuInfo?.mobileHealth?.batteryPercent).toBe(86);
    expect(boot.gpuInfo?.mobileHealth?.isCharging).toBe(true);

    const emitted: Array<{ batteryPercent?: number; isCharging?: boolean; lowPowerMode?: boolean }> = [];
    bridge.onEvent('android:health', (snap) => {
      emitted.push(snap as { batteryPercent?: number; isCharging?: boolean; lowPowerMode?: boolean });
    });

    // Unplug charger & drop to 12%
    emitNative('batteryChanged', { batteryPercent: 12, isCharging: false, lowPowerMode: false });
    expect(emitted.at(-1)).toMatchObject({ batteryPercent: 12, isCharging: false, lowPowerMode: false });
    expect(bridge.governor.getSnapshot()).toMatchObject({ batteryPercent: 12, isCharging: false, effectiveTier: 'eco' });

    // Reconnect charger at 100%
    emitNative('batteryChanged', { batteryPercent: 100, isCharging: true, lowPowerMode: false });
    expect(emitted.at(-1)).toMatchObject({ batteryPercent: 100, isCharging: true, lowPowerMode: false });
    expect(bridge.governor.getSnapshot()).toMatchObject({ batteryPercent: 100, isCharging: true, effectiveTier: 'balanced' });
  });
});
