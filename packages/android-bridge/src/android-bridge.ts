// SPDX-License-Identifier: GPL-3.0-only

import {
  ANDROID_APP_SEMVER,
  ANDROID_APP_VERSION,
  decodeKugouKrcBytes,
  getLocalDateKey,
  normalizeDailySeed,
  isAllowedModFetchUrl,
  isValidSavedWeatherLocation,
  TRUE_SYNC_ALIGNER_VERSION,
  TRUE_SYNC_CACHE_PREFIX,
  type AppSettings,
  type DailyRecommendationsResult,
  type DesktopLyricBroadcast,
  type HostCapabilities,
  type InstallFlavor,
  type LocalWeatherInfo,
  type ModNetFetchRequest,
  type ModNetFetchResponse,
  type ParsedLyrics,
  type PlayableAlternativesResult,
  type Playlist,
  type ProviderAccountStatus,
  type ProviderCooldownStatus,
  type ProviderDiagnosticReport,
  type ProviderId,
  type ProviderStreamResolution,
  type SavedWeatherLocation,
  type SyllableSyncCacheEntry,
  type Track,
  type TranscodeFallbackResult,
  type UpdateChannel,
  type UpdateStateSnapshot,
  type VideoExportResult,
  type WeatherLocationCandidate,
  type WeatherLocationSearchInput,
} from '@meloharbor/shared';
import { autoParseLyrics, buildDedupeKey, hasVerbatimWordLyrics } from '@meloharbor/library/browser';
import {
  createProviderQrSession,
  ProviderGateway,
  type CredentialVaultPort,
  type ProviderCredential,
  type ProviderQrSession,
  type QrAuthProviderId,
} from '@meloharbor/providers';
import {
  fetchWebWeather,
  searchWebWeatherLocations,
  WebBridge,
  type CreateWebBridgeOptions,
  type WeatherJsonFetcher,
} from '@meloharbor/web-bridge';
import {
  resolveNativePlugins,
  type AuruneNativePluginsBundle,
  type NativeMediaStoreTrack,
} from './native-plugins.js';
import { MobileQualityGovernor } from './mobile-governor.js';
import {
  AndroidProviderLibraryStore,
  createAndroidCredentialVault,
  wireAndroidProviderHttpTransport,
  type AndroidQrAuthRequestEvent,
} from './provider-adapter.js';

export interface CreateAndroidBridgeOptions extends CreateWebBridgeOptions {
  plugins?: AuruneNativePluginsBundle;
  flavor?: 'direct' | 'store';
}

const PROVIDER_LOGIN_CONFIG: Record<
  ProviderId,
  { url: string; fallbackUrl?: string; domain: string; cookieDomains: string[] }
> = {
  netease: {
    url: 'https://music.163.com/#/login',
    domain: '.163.com',
    cookieDomains: ['https://music.163.com/', 'https://163.com/'],
  },
  kugou: {
    url: 'https://www.kugou.com/',
    domain: '.kugou.com',
    cookieDomains: ['https://www.kugou.com/', 'https://kugou.com/'],
  },
  qq: {
    url: 'https://y.qq.com/n/ryqq/profile',
    fallbackUrl:
      'https://graph.qq.com/oauth2.0/authorize?response_type=code&client_id=100497308&redirect_uri=https%3A%2F%2Fy.qq.com%2Fportal%2Fwx_redirect.html%3Flogin_type%3D1%26surl%3Dhttps%3A%2F%2Fy.qq.com%2Fn%2Fryqq%2Fprofile&state=state&display=pc',
    domain: '.qq.com',
    cookieDomains: [
      'https://y.qq.com/',
      'https://qq.com/',
      'https://c.y.qq.com/',
      'https://u.y.qq.com/',
    ],
  },
  qishui: {
    url: 'https://creator.douyin.com/',
    fallbackUrl: 'https://www.douyin.com/user/self',
    domain: '.douyin.com',
    cookieDomains: [
      'https://creator.douyin.com/',
      'https://www.douyin.com/',
      'https://music.douyin.com/',
    ],
  },
  navidrome: { url: '', domain: '', cookieDomains: [] },
};

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function isUnknownMeta(v: string | null | undefined): boolean {
  const t = (v ?? '').trim();
  return !t || /^<?unknown>?$/i.test(t) || t === '未知歌手';
}

/**
 * AndroidBridge:
 * Inherits 100% of `WebBridge` (IndexedDB, pure TS DSP/Beat/Key, AI-DJ, Demo seed, Lyrics, Notes, Wrapped, Sync, MeloMod)
 * and transparently bridges the 6 native Kotlin Capacitor plugins:
 * 1. AuruneMediaPlugin (ForegroundService + MediaSession + AudioFocus + Noisy)
 * 2. AuruneLibraryPlugin (MediaStore scan + 127.0.0.1 token Range 206 stream)
 * 3. AuruneNetVaultPlugin (OkHttp zero-CORS fetch + IsolatedAuthActivity + Keystore)
 * 4. AuruneOverlayPlugin (Edge-to-Edge insets + FLAG_NOT_TOUCHABLE floating lyrics + AppWidget)
 * 5. AuruneUpdaterPlugin (Ed25519 manifest-android.json + SHA-256 + direct FileProvider / store redirect)
 * 6. AuruneSystemPlugin (Haptics + WakeLock + Thermal governor + Gallery save/share)
 */
export class AndroidBridge extends WebBridge {
  public readonly plugins: AuruneNativePluginsBundle;
  public readonly governor: MobileQualityGovernor;
  private androidFlavor: 'direct' | 'store';
  private androidVersionName: string = ANDROID_APP_SEMVER;
  private androidDisplayVersion: string = ANDROID_APP_VERSION;
  private floatingLyricsOpen = false;
  private floatingLyricsLocked = true;
  private latestAndroidUpdate: UpdateStateSnapshot | null = null;
  private pendingAndroidUpdateMeta: {
    versionCode: number;
    updateMode: 'delta_patch' | 'full';
    patchArtifact: { fileName: string; size: number; sha256: string; urls: string[]; fileCount: number } | null;
    apkArtifact: { fileName: string; size: number; sha256: string; urls: string[] } | null;
  } | null = null;
  private nativeListenersWired = false;
  private providerGateway: ProviderGateway | null = null;
  private providerVault: CredentialVaultPort | null = null;
  private providerStore: AndroidProviderLibraryStore | null = null;
  private qrModalMounted = false;
  private audioProxyConfig: { baseUrl: string; token: string } | null = null;
  private audioProxyPromise: Promise<{ baseUrl: string; token: string } | null> | null = null;
  private lastSmtcKey = '';
  private lastSmtcStateKey = '';
  private lastSmtcPosSec = 0;
  private lastSmtcSentAt = 0;
  private readonly coverBlobCache = new Map<string, string>();
  private readonly coverInFlight = new Map<string, Promise<string>>();
  private readonly resolvedLocalStreamCache = new Map<string, string>();
  private readonly onlineLyricMissCache = new Set<string>();
  private pendingQrResolvers = new Map<
    string,
    (res: { credential?: ProviderCredential; fallbackToWeb?: boolean; cancelled?: boolean }) => void
  >();

  constructor(options?: CreateAndroidBridgeOptions) {
    super({
      ...options,
      dbName: options?.dbName ?? 'aurune-android-db',
    });
    this.plugins = resolveNativePlugins(options?.plugins);
    this.androidFlavor = options?.flavor ?? 'direct';
    this.governor = new MobileQualityGovernor('balanced');
    this.wireNativeListeners();
    this.initAndroidProviderGateway();
    if (typeof window !== 'undefined') {
      const onViewportChange = () => {
        void this.syncSafeAreaInsets();
      };
      window.addEventListener('orientationchange', onViewportChange, { passive: true });
      window.addEventListener('resize', onViewportChange, { passive: true });
    }
  }

  private initAndroidProviderGateway(): void {
    const netVault = this.plugins.AuruneNetVault;
    if (!netVault) return;
    wireAndroidProviderHttpTransport(netVault);
    this.providerVault = createAndroidCredentialVault(netVault);
    this.providerStore = new AndroidProviderLibraryStore(this.db);
    this.providerGateway = new ProviderGateway(this.providerVault, this.providerStore);
  }

  public androidRegisterQrModalMounted(mounted: boolean): void {
    this.qrModalMounted = mounted;
  }

  public androidCreateQrSession(provider: QrAuthProviderId): ProviderQrSession {
    if (this.plugins.AuruneNetVault) {
      wireAndroidProviderHttpTransport(this.plugins.AuruneNetVault);
    }
    return createProviderQrSession(provider);
  }

  public androidSubmitQrResult(
    requestId: string,
    result: { credential?: ProviderCredential; fallbackToWeb?: boolean; cancelled?: boolean }
  ): void {
    const resolver = this.pendingQrResolvers.get(requestId);
    if (resolver) {
      this.pendingQrResolvers.delete(requestId);
      resolver(result);
    }
  }

  /**
   * One-tap single-phone QR login helper:
   * Saves the generated QR PNG straight to the system MediaStore Gallery (`Pictures/Aurune/`)
   * and immediately launches the corresponding official music/auth app so the user NEVER needs
   * to manually take a screenshot!
   */
  public async androidSaveQrAndOpenApp(
    provider: 'netease' | 'kugou' | 'qq' | 'qishui',
    qrDataUrl?: string,
    targetApp?: 'netease' | 'kugou' | 'qq' | 'wechat' | 'qishui' | 'douyin'
  ): Promise<{ saved: boolean; opened: boolean }> {
    let saved = false;
    if (qrDataUrl && qrDataUrl.startsWith('data:image/') && this.plugins.AuruneSystem?.saveToGallery) {
      const commaIdx = qrDataUrl.indexOf(',');
      if (commaIdx > 0) {
        const b64 = qrDataUrl.slice(commaIdx + 1);
        const mime = qrDataUrl.slice(5, qrDataUrl.indexOf(';')) || 'image/png';
        try {
          const res = await this.plugins.AuruneSystem.saveToGallery({
            base64Data: b64,
            mimeType: mime,
            fileName: `Aurune-${provider}-QR-${Date.now()}.png`,
          });
          saved = Boolean(res?.saved);
        } catch {
          saved = false;
        }
      }
    }

    const explicitMap: Record<NonNullable<typeof targetApp>, { packageNames: string[]; deepLinkUrl?: string }> = {
      netease: { packageNames: ['com.netease.cloudmusic'], deepLinkUrl: 'orpheus://' },
      kugou: { packageNames: ['com.kugou.android', 'com.kugou.android.lite'], deepLinkUrl: 'kugou://' },
      qq: { packageNames: ['com.tencent.mobileqq', 'com.tencent.qqmusic'] },
      wechat: { packageNames: ['com.tencent.mm'] },
      qishui: { packageNames: ['com.luna.music', 'com.ss.android.ugc.aweme'] },
      douyin: { packageNames: ['com.ss.android.ugc.aweme', 'com.ss.android.ugc.aweme.lite'] },
    };
    const defaultMap: Record<typeof provider, { packageNames: string[]; deepLinkUrl?: string }> = {
      netease: explicitMap.netease,
      qq: explicitMap.qq,
      kugou: explicitMap.kugou,
      qishui: explicitMap.douyin,
    };
    const launchCfg = targetApp ? explicitMap[targetApp] : defaultMap[provider];
    let opened = false;
    if (this.plugins.AuruneSystem?.openExternalApp) {
      try {
        const res = await this.plugins.AuruneSystem.openExternalApp(launchCfg);
        opened = Boolean(res?.opened);
      } catch {
        opened = false;
      }
    }
    return { saved, opened };
  }

  private wireNativeListeners(): void {
    if (this.nativeListenersWired) return;
    this.nativeListenersWired = true;

    this.plugins.AuruneMedia?.addListener?.('mediaCommand', (data) => {
      const command = String(data.command || '');
      if (command === 'toggle' || command === 'play' || command === 'pause' || command === 'next' || command === 'prev') {
        this.emit('playback:command', { command });
      } else if (command === 'seek' && typeof data.value === 'number' && Number.isFinite(data.value)) {
        // Android MediaSessionCompat.Callback.onSeekTo reports milliseconds; renderer seekTo expects seconds
        this.emit('playback:command', { command: 'seek', value: Math.max(0, data.value / 1000) });
      }
    });

    this.plugins.AuruneMedia?.addListener?.('audioNoisy', () => {
      this.emit('playback:command', { command: 'pause' });
    });

    this.plugins.AuruneMedia?.addListener?.('visibilityChanged', (data) => {
      const state = data.state === 'background' ? 'background' : 'foreground';
      const snap = this.governor.setVisibility(state);
      this.emit('android:health', snap);
    });

    this.plugins.AuruneSystem?.addListener?.('thermalChanged', (data) => {
      const snap = this.governor.updateDeviceHealth({
        thermalStatus: typeof data.thermalStatus === 'number' ? data.thermalStatus : undefined,
      });
      this.emit('android:health', snap);
    });

    this.plugins.AuruneSystem?.addListener?.('batteryChanged', (data) => {
      const snap = this.governor.updateDeviceHealth({
        batteryPercent: typeof data.batteryPercent === 'number' ? data.batteryPercent : undefined,
        isCharging: typeof data.isCharging === 'boolean' ? data.isCharging : undefined,
        lowPowerMode: typeof data.lowPowerMode === 'boolean' ? data.lowPowerMode : undefined,
      });
      this.emit('android:health', snap);
    });

    this.plugins.AuruneUpdater?.addListener?.('downloadProgress', (data) => {
      const cur = this.latestAndroidUpdate;
      if (!cur) return;
      const phase = data.phase === 'verifying' ? 'verifying' : 'downloading';
      const received = Number(data.receivedBytes ?? 0);
      const total = Number(data.totalBytes ?? cur.selectedArtifact?.size ?? 0);
      this.latestAndroidUpdate = {
        ...cur,
        status: phase,
        progress: {
          receivedBytes: Number.isFinite(received) && received >= 0 ? received : 0,
          totalBytes: Number.isFinite(total) && total >= 0 ? total : 0,
          percent: Math.max(0, Math.min(100, Number(data.percent ?? 0))),
          bytesPerSec: Number(data.bytesPerSec ?? 0),
          etaSeconds: typeof data.etaSeconds === 'number' && data.etaSeconds >= 0 ? data.etaSeconds : null,
          activeMirrorHost: data.activeMirrorHost || cur.progress?.activeMirrorHost || null,
        },
        error: null,
      };
      this.emit('updater:state', this.latestAndroidUpdate);
    });
  }

  private syncSafeAreaInsets(): Promise<void> {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.auruneRuntime = 'android';
    }
    if (typeof document === 'undefined' || !this.plugins.AuruneOverlay) return Promise.resolve();
    return this.plugins.AuruneOverlay.getSafeAreaInsets()
      .then((insets) => {
        const style = document.documentElement.style;
        style.setProperty('--mh-safe-top', `${Math.max(0, insets.top)}px`);
        style.setProperty('--mh-safe-bottom', `${Math.max(0, insets.bottom)}px`);
        style.setProperty('--mh-safe-left', `${Math.max(0, insets.left)}px`);
        style.setProperty('--mh-safe-right', `${Math.max(0, insets.right)}px`);
        if (typeof insets.stableTop === 'number' && Number.isFinite(insets.stableTop)) {
          style.setProperty('--mh-stable-safe-top', `${Math.max(0, insets.stableTop)}px`);
        }
        if (typeof insets.stableBottom === 'number' && Number.isFinite(insets.stableBottom)) {
          style.setProperty('--mh-stable-safe-bottom', `${Math.max(0, insets.stableBottom)}px`);
        }
        if (typeof insets.cutoutTop === 'number' && Number.isFinite(insets.cutoutTop)) {
          style.setProperty('--mh-cutout-top', `${Math.max(0, insets.cutoutTop)}px`);
        }
        if (typeof insets.cutoutLeft === 'number' && Number.isFinite(insets.cutoutLeft)) {
          style.setProperty('--mh-cutout-left', `${Math.max(0, insets.cutoutLeft)}px`);
        }
        if (typeof insets.cutoutRight === 'number' && Number.isFinite(insets.cutoutRight)) {
          style.setProperty('--mh-cutout-right', `${Math.max(0, insets.cutoutRight)}px`);
        }
      })
      .catch(() => {
        // fallback to CSS env(safe-area-inset-*)
      });
  }

  public override webGetCapabilities = (): HostCapabilities => {
    const isMobileViewport = typeof window !== 'undefined' ? window.innerWidth <= 1024 : true;
    return {
      runtime: 'android',
      isMobileViewport,
      isAndroid: true,
      androidFlavor: this.androidFlavor,
      supportsWinWallpaper: false,
      supportsTaskbarWidget: false,
      supportsNativeLyricsWindow: false,
      supportsFloatingLyrics: true,
      supportsMediaStoreScan: Boolean(this.plugins.AuruneLibrary),
      supportsNativeShare: Boolean(this.plugins.AuruneSystem),
      supportsDocumentPiP: false,
      supportsFileSystemAccess: false,
      supportsHiFiMpv: false,
      supportsFfmpegExport: false,
      supportsProviders: Boolean(this.plugins.AuruneNetVault),
      supportsDesktopUpdater: false,
      gatewayBaseUrl: null,
    };
  };

  public override async getBootstrap() {
    if (this.plugins.AuruneUpdater) {
      try {
        const info = await this.plugins.AuruneUpdater.getFlavorInfo();
        this.androidFlavor = info.flavor === 'store' ? 'store' : 'direct';
        if (info.versionName) this.androidVersionName = info.versionName;
        if (info.activeWebPatchDisplayVersion) {
          this.androidDisplayVersion = info.activeWebPatchDisplayVersion;
        }
        // Confirm healthy startup so crash-loop rollback guard clears cleanly
        void this.plugins.AuruneUpdater.confirmWebPatchHealthy?.().catch(() => undefined);
      } catch {
        // default direct
      }
    }
    if (this.plugins.AuruneSystem) {
      try {
        const health = await this.plugins.AuruneSystem.getDeviceHealth();
        this.governor.updateDeviceHealth(health);
      } catch {
        // default healthy
      }
    }
    await this.syncSafeAreaInsets();
    void this.ensureAudioProxyConfig();

    const base = await super.getBootstrap();
    if (base.settings?.visual?.autoQualityTier === false && base.settings?.visual?.qualityTier) {
      this.governor.setUserPreferredTier(base.settings.visual.qualityTier);
    }
    const healthSnap = this.governor.getSnapshot();
    const effectiveTier = healthSnap.effectiveTier;
    return {
      ...base,
      userDataDir: 'indexeddb://aurune-android-db',
      appVersion: this.androidDisplayVersion || ANDROID_APP_VERSION,
      platform: 'android',
      capabilities: this.webGetCapabilities(),
      gpuInfo: {
        adapter: 'Android WebGL2 Mobile GPU',
        isDiscrete: false,
        gpuClass: 'integrated' as const,
        onBattery: false,
        recommendedTier: effectiveTier,
        mobileHealth: healthSnap,
      },
    };
  }

  public override async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const updated = await super.updateSettings(patch);
    if (patch.visual?.qualityTier) {
      const snap = this.governor.setUserPreferredTier(updated.visual.qualityTier);
      this.emit('android:health', snap);
    }
    return updated;
  }

  // ---- Plugin 1: AuruneMediaPlugin (ForegroundService + MediaSession) ----

  public override updateSmtc(payload: {
    title: string;
    artist: string;
    album: string;
    coverPath: string | null;
    playing: boolean;
    positionSec: number;
    durationSec: number;
  }): void {
    super.updateSmtc(payload);
    // Keep Android MediaSession / Dynamic Island duration & seek position 100% accurate
    // while throttling redundant steady-state IPC so background audio threads never stutter!
    const durSec = Math.max(0, Number.isFinite(payload.durationSec) ? payload.durationSec : 0);
    const posSec = Math.max(0, Number.isFinite(payload.positionSec) ? payload.positionSec : 0);
    const stateKey = `${payload.title}|${payload.artist}|${payload.coverPath ?? ''}|${payload.playing ? 1 : 0}`;
    const smtcKey = `${stateKey}|${Math.round(durSec)}`;
    const now = Date.now();
    const expectedPos = this.lastSmtcPosSec + (payload.playing && this.lastSmtcSentAt > 0 ? (now - this.lastSmtcSentAt) / 1000 : 0);
    const seeked = Math.abs(posSec - expectedPos) >= 1.8;
    if (smtcKey === this.lastSmtcKey && !seeked && now - this.lastSmtcSentAt < 4000) {
      return;
    }
    const stateChanged = stateKey !== this.lastSmtcStateKey;
    this.lastSmtcKey = smtcKey;
    this.lastSmtcStateKey = stateKey;
    this.lastSmtcPosSec = posSec;
    this.lastSmtcSentAt = now;

    let resolvedCoverForSmtc = payload.coverPath;
    if (
      resolvedCoverForSmtc &&
      /^https?:\/\//i.test(resolvedCoverForSmtc) &&
      !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(resolvedCoverForSmtc) &&
      this.audioProxyConfig
    ) {
      const safeCoverUrl = resolvedCoverForSmtc.replace(/^http:\/\//i, 'https://');
      resolvedCoverForSmtc = `${this.audioProxyConfig.baseUrl}/proxy-image?token=${encodeURIComponent(this.audioProxyConfig.token)}&url=${encodeURIComponent(safeCoverUrl)}`;
    } else if (resolvedCoverForSmtc && /^(?:web-demo|web-blob|blob):/i.test(resolvedCoverForSmtc)) {
      resolvedCoverForSmtc = null;
    }

    const meta = {
      title: payload.title,
      artist: payload.artist,
      album: payload.album,
      coverUrl: resolvedCoverForSmtc,
      playing: payload.playing,
      positionMs: Math.round(posSec * 1000),
      durationMs: Math.round(durSec * 1000),
    };
    if (payload.playing && stateChanged) {
      void this.plugins.AuruneMedia?.startForegroundPlayback(meta).catch(() => undefined);
    } else {
      void this.plugins.AuruneMedia?.updateMetadata(meta).catch(() => undefined);
    }
    if (stateChanged) {
      void this.plugins.AuruneSystem?.setKeepScreenOn({ enabled: payload.playing }).catch(() => undefined);
      void this.plugins.AuruneOverlay?.updateAppWidget({
        title: payload.title,
        artist: payload.artist,
        lyric: '',
        playing: payload.playing,
      }).catch(() => undefined);
    }
  }

  // ---- Plugin 2: AuruneLibraryPlugin (MediaStore Scan + Range 206 Local Stream Bridge) ----

  private mapNativeTrack(nt: NativeMediaStoreTrack): Track {
    const extMatch = /\.([a-z0-9]+)$/i.exec(nt.relativePath || nt.title || '');
    const ext = (extMatch?.[1] || 'audio').toUpperCase();
    const lossless = ['FLAC', 'WAV', 'ALAC', 'APE', 'AIFF'].includes(ext);
    let cleanTitle = (nt.title || '').trim() || '未知曲目';
    let cleanArtist = isUnknownMeta(nt.artist) ? '' : (nt.artist || '').trim();
    if (!cleanArtist) {
      const dashMatch = /^(.{1,40}?)\s*[-–—]\s*(.{1,100})$/.exec(cleanTitle);
      if (dashMatch && !/^\d{1,3}$/.test(dashMatch[1].trim())) {
        cleanArtist = dashMatch[1].trim();
        cleanTitle = dashMatch[2].trim();
      }
    }
    const cleanAlbum = isUnknownMeta(nt.album) ? '手机本地曲库' : (nt.album || '').trim();
    return {
      trackId: `android_ms_${nt.mediaStoreId}`,
      source: 'local',
      nativeId: nt.mediaStoreId,
      // Persist durable contentUri for SAF tracks so playback survives app restarts (ephemeral streamUrl ports change!)
      filePath: nt.mediaStoreId.startsWith('saf_')
        ? (nt.contentUri || nt.streamUrl)
        : (nt.streamUrl || nt.contentUri),
      contentFingerprint: `ms_${nt.mediaStoreId}_${nt.sizeBytes}`,
      dedupeKey: buildDedupeKey(cleanTitle, cleanArtist || '未知歌手', nt.durationMs),
      title: cleanTitle,
      artist: cleanArtist || '未知歌手',
      album: cleanAlbum,
      discNumber: 1,
      trackNumber: 1,
      durationMs: Math.max(0, nt.durationMs || 0),
      audioSpec: {
        codec: ext === 'WAV' ? 'PCM' : ext,
        container: ext,
        lossless,
      },
      coverCacheKey: nt.coverUrl ?? null,
      lyricRef: nt.lyricContent ? `android-inline-lrc://${nt.mediaStoreId}` : null,
      playability: 'playable',
      isFavorite: false,
      addedAt: new Date().toISOString(),
      folderPath: nt.relativePath || '手机本地音乐',
      providerMeta: {
        contentUri: nt.contentUri,
        mediaStoreId: nt.mediaStoreId,
        mimeType: nt.mimeType,
      },
    };
  }

  public async androidScanMediaStore(mode: 'mediastore' | 'saf' = 'mediastore'): Promise<{ added: number; updated: number; total: number; tracks: Track[] }> {
    await this.ensureReady();
    if (!this.plugins.AuruneLibrary) {
      return { added: 0, updated: 0, total: this.db.getAllTracksSync().length, tracks: [] };
    }
    let tracksFromNative: NativeMediaStoreTrack[] = [];
    if (mode === 'saf') {
      tracksFromNative = (await this.plugins.AuruneLibrary.pickSafAudioFiles()).tracks ?? [];
    } else {
      const perm = await this.plugins.AuruneLibrary.requestAudioPermission();
      tracksFromNative = perm.granted
        ? (await this.plugins.AuruneLibrary.scanMediaStore()).tracks ?? []
        : (await this.plugins.AuruneLibrary.pickSafAudioFiles()).tracks ?? [];
    }

    let added = 0;
    let updated = 0;
    const importedTracks: Track[] = [];
    const seenIds = new Set<string>();
    for (const nt of tracksFromNative) {
      const track = this.mapNativeTrack(nt);
      seenIds.add(track.trackId);
      const existed = this.db.getTrackByIdSync(track.trackId);
      await this.db.upsertTrack(track);
      if (nt.lyricContent) {
        await this.db.setKv(`raw_lyric:${track.trackId}`, nt.lyricContent);
      }
      importedTracks.push(track);
      if (existed) updated += 1;
      else added += 1;
    }

    // Prune stale MediaStore entries (e.g. removed files, DRM .kgm.flac, or filtered ringtones)
    if (mode === 'mediastore' && seenIds.size > 0) {
      const existingAll = this.db.getAllTracksSync();
      for (const old of existingAll) {
        if (old.source === 'local' && old.trackId.startsWith('android_ms_') && !seenIds.has(old.trackId)) {
          await this.db.permanentlyDeleteTrack(old.trackId);
        }
      }
    }

    this.resolvedLocalStreamCache.clear();
    this.emit('library:changed', { added, updated, source: mode === 'saf' ? 'android_saf' : 'android_mediastore' });
    return { added, updated, total: this.db.getAllTracksSync().length, tracks: importedTracks };
  }

  public override async libraryImportPaths(paths: string[]): Promise<{ added: number; updated: number; tracks: Track[] }> {
    if (this.plugins.AuruneLibrary) {
      if (paths?.[0] === '__android_saf__') {
        const res = await this.androidScanMediaStore('saf');
        return { added: res.added, updated: res.updated, tracks: res.tracks };
      }
      if (!paths || paths.length === 0 || paths[0] === '__android_mediastore__') {
        const res = await this.androidScanMediaStore('mediastore');
        return { added: res.added, updated: res.updated, tracks: res.tracks };
      }
    }
    return super.libraryImportPaths(paths);
  }

  public override async pickFiles(
    kind: 'audio' | 'folder' | 'image' | 'video' | 'meloscene' | 'save_meloscene' | 'save_png' | 'cover' | 'melomod'
  ): Promise<string[]> {
    if (this.plugins.AuruneLibrary) {
      if (kind === 'audio') return ['__android_saf__'];
      if (kind === 'folder') return ['__android_mediastore__'];
    }
    return super.pickFiles(kind);
  }

  // ---- Plugin 3: AuruneNetVaultPlugin (OkHttp zero-CORS + In-App QR / IsolatedAuth + Keystore + ProviderGateway) ----

  private async openWebViewProviderLogin(provider: ProviderId): Promise<ProviderCredential | null> {
    const netVault = this.plugins.AuruneNetVault;
    if (!netVault || provider === 'navidrome') return null;
    const cfg = PROVIDER_LOGIN_CONFIG[provider];
    const res = await netVault.openIsolatedLogin({
      provider,
      loginUrl: cfg.url,
      fallbackUrl: cfg.fallbackUrl,
      cookieDomain: cfg.domain,
      cookieDomains: cfg.cookieDomains,
    });
    if (res.loggedIn && res.cookieHeader) {
      return {
        provider,
        cookieHeader: res.cookieHeader,
        userId: res.userId || undefined,
        updatedAt: new Date().toISOString(),
      };
    }
    return null;
  }

  private async openInAppQrLogin(
    provider: QrAuthProviderId
  ): Promise<{ credential?: ProviderCredential; fallbackToWeb?: boolean; cancelled?: boolean }> {
    const requestId = `qr_${provider}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    return new Promise((resolve) => {
      this.pendingQrResolvers.set(requestId, resolve);
      const evt: AndroidQrAuthRequestEvent = { requestId, provider };
      this.emit('android:qrAuthRequest', evt);
    });
  }

  public override async providerGetAccounts(): Promise<ProviderAccountStatus[]> {
    if (!this.plugins.AuruneNetVault || !this.providerGateway) {
      return super.providerGetAccounts();
    }
    await this.ensureReady();
    const base = await super.providerGetAccounts();
    const navidromeAcc = base.find((a) => a.provider === 'navidrome');
    const results: ProviderAccountStatus[] = [];
    for (const pid of ['netease', 'kugou', 'qq', 'qishui'] as const) {
      try {
        const status = await this.providerGateway.checkSession(pid);
        results.push({
          ...status,
          desktopCapabilityNote: 'Android 原生 OkHttp 免 CORS + Keystore AES-256-GCM 硬件加密存储',
        });
      } catch {
        const fallback = base.find((a) => a.provider === pid);
        if (fallback) results.push(fallback);
      }
    }
    if (navidromeAcc) results.push(navidromeAcc);
    return results;
  }

  public override async providerCheckSession(provider: ProviderId): Promise<ProviderAccountStatus> {
    if (provider === 'navidrome' || !this.providerGateway) {
      return super.providerCheckSession(provider);
    }
    await this.ensureReady();
    const status = await this.providerGateway.checkSession(provider);
    return {
      ...status,
      desktopCapabilityNote: 'Android 原生 OkHttp 免 CORS + Keystore AES-256-GCM 硬件加密存储',
    };
  }

  public override async libraryEnsureTrackCover(trackId: string): Promise<Track | null> {
    await this.ensureReady();
    const track = await this.db.getTrackById(trackId);
    if (!track) return null;
    if (track.coverCacheKey) return track;
    if (this.providerGateway) {
      try {
        const remoteCover = await this.providerGateway.findCoverUrlForTrack(track);
        if (remoteCover) {
          const updated: Track = { ...track, coverCacheKey: remoteCover };
          await this.db.upsertTrack(updated, { inLibrary: false });
          return updated;
        }
      } catch {
        // Non-fatal fallback
      }
    }
    return track;
  }

  public override async libraryRescanMissingCovers(): Promise<{
    checked: number;
    extracted: number;
    bySource: Record<string, number>;
  }> {
    await this.ensureReady();
    // Only scan active in-library tracks so soft-deleted or ephemeral search-cache tracks
    // (`inLibrary: false`) are NEVER accidentally promoted into `全部歌曲` during cover hydration!
    const all = (await this.db.listTracks()).tracks;
    const missing = all.filter((t) => !t.coverCacheKey);
    if (!this.providerGateway || missing.length === 0) {
      return { checked: missing.length, extracted: 0, bySource: {} };
    }
    let extracted = 0;
    const bySource: Record<string, number> = {};
    // Cap per-batch online cover lookups to 40 so UI stays responsive on mobile
    const batch = missing.slice(0, 40);
    for (const track of batch) {
      try {
        const url = await this.providerGateway.findCoverUrlForTrack(track);
        if (url) {
          await this.db.upsertTrack({ ...track, coverCacheKey: url }, { inLibrary: true });
          extracted += 1;
          bySource[track.source] = (bySource[track.source] ?? 0) + 1;
        }
      } catch {
        // Continue cleanly
      }
    }
    if (extracted > 0) {
      this.emit('library:changed', { source: 'cover_hydrate', updated: extracted });
    }
    return { checked: batch.length, extracted, bySource };
  }

  public override async toLocalMediaUrl(filePath: string): Promise<string> {
    const raw = (filePath || '').trim();
    if (!raw) return '';

    // Re-bind Android MediaStore / SAF local audio streams onto the CURRENT live ephemeral
    // LocalMediaStreamServer port & capability token so playback works 100% across app restarts!
    const resolveFn = this.plugins.AuruneLibrary?.resolveContentUriStream;
    if (typeof resolveFn === 'function') {
      const isContentUri = raw.startsWith('content://');
      const loopbackStreamMatch = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/stream\/([^/?#]+)/i.exec(raw);
      if (isContentUri || loopbackStreamMatch) {
        const cached = this.resolvedLocalStreamCache.get(raw);
        if (cached) return cached;
        try {
          const mediaStoreId = loopbackStreamMatch?.[1] ? decodeURIComponent(loopbackStreamMatch[1]) : undefined;
          let resolvedContentUri: string | undefined = isContentUri ? raw : undefined;
          if (!resolvedContentUri && mediaStoreId && !/^\d+$/.test(mediaStoreId)) {
            const storedTrack = this.db.getTrackByIdSync(`android_ms_${mediaStoreId}`);
            const metaUri = (storedTrack?.providerMeta as { contentUri?: string } | undefined)?.contentUri;
            if (typeof metaUri === 'string' && metaUri.startsWith('content://')) {
              resolvedContentUri = metaUri;
            }
          }
          const resolved = await resolveFn(
            resolvedContentUri ? { contentUri: resolvedContentUri, mediaStoreId } : { mediaStoreId }
          );
          if (resolved && resolved.ok !== false && resolved.streamUrl) {
            if (this.resolvedLocalStreamCache.size >= 512) {
              const oldestKey = this.resolvedLocalStreamCache.keys().next().value;
              if (oldestKey !== undefined) this.resolvedLocalStreamCache.delete(oldestKey);
            }
            this.resolvedLocalStreamCache.set(raw, resolved.streamUrl);
            return resolved.streamUrl;
          }
        } catch {
          // Fall through cleanly
        }
      }
    }

    if (raw.startsWith('aurune-audio-proxy:')) {
      const inner = raw.slice('aurune-audio-proxy:'.length).trim();
      if (/^https?:\/\//i.test(inner) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(inner)) {
        const safeAudioUrl = inner.replace(/^http:\/\//i, 'https://');
        const proxyCfg = await this.ensureAudioProxyConfig();
        if (proxyCfg) {
          return `${proxyCfg.baseUrl}/proxy-audio?token=${encodeURIComponent(proxyCfg.token)}&url=${encodeURIComponent(safeAudioUrl)}`;
        }
      }
      return inner;
    }

    if (
      /^https?:\/\//i.test(raw) &&
      !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(raw)
    ) {
      const safeUrl = raw.replace(/^http:\/\//i, 'https://');
      // Fast path: 0ms loopback disk-cached binary proxy (zero Base64, zero blob revocation, full CORS for WebGL2!)
      const proxyCfg = await this.ensureAudioProxyConfig();
      if (proxyCfg) {
        return `${proxyCfg.baseUrl}/proxy-image?token=${encodeURIComponent(proxyCfg.token)}&url=${encodeURIComponent(safeUrl)}`;
      }
      // Fallback for unit/mock environments without getAudioProxyConfig
      if (typeof this.plugins.AuruneNetVault?.fetchImageBase64 === 'function') {
        const cached = this.coverBlobCache.get(safeUrl);
        if (cached) {
          this.coverBlobCache.delete(safeUrl);
          this.coverBlobCache.set(safeUrl, cached);
          return cached;
        }
        const existing = this.coverInFlight.get(safeUrl);
        if (existing) return existing;
        const task = (async (): Promise<string> => {
          try {
            const res = await this.plugins.AuruneNetVault!.fetchImageBase64!({ url: safeUrl });
            if (res?.ok && res.base64) {
              const bin = atob(res.base64);
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              const blob = new Blob([bytes], { type: res.mimeType || 'image/jpeg' });
              const blobUrl = URL.createObjectURL(blob);
              if (this.coverBlobCache.size >= 160) {
                const oldest = this.coverBlobCache.entries().next().value;
                if (oldest) {
                  this.coverBlobCache.delete(oldest[0]);
                  try {
                    URL.revokeObjectURL(oldest[1]);
                  } catch {
                    // ignore
                  }
                }
              }
              this.coverBlobCache.set(safeUrl, blobUrl);
              return blobUrl;
            }
          } catch {
            // fallback
          }
          return safeUrl;
        })().finally(() => {
          this.coverInFlight.delete(safeUrl);
        });
        this.coverInFlight.set(safeUrl, task);
        return task;
      }
      return safeUrl;
    }
    return super.toLocalMediaUrl(filePath);
  }

  public override async providerOpenLogin(provider: ProviderId): Promise<ProviderAccountStatus> {
    if (this.plugins.AuruneNetVault && this.providerVault && provider !== 'navidrome') {
      await this.ensureReady();
      let cred: ProviderCredential | null = null;

      // KuGou (appid=1005) and Qishui (Douyin Car-Protocol) use instant in-app official QR auth;
      // NetEase (music.163.com/#/login) and QQ (y.qq.com/n/ryqq/profile) use our zero-black-screen
      // in-Activity IsolatedAuthDialog (matching Desktop Electron 100% — avoids NetEase QR type=1/3 risk control!).
      if (
        (provider === 'kugou' || provider === 'qishui') &&
        this.qrModalMounted
      ) {
        const qrRes = await this.openInAppQrLogin(provider);
        if (qrRes.credential) {
          cred = qrRes.credential;
        } else if (qrRes.fallbackToWeb) {
          cred = await this.openWebViewProviderLogin(provider);
        }
      } else {
        cred = await this.openWebViewProviderLogin(provider);
      }

      if (cred) {
        await this.providerVault.saveCredential(cred);
        void this.plugins.AuruneSystem?.hapticFeedback({ style: 'medium' }).catch(() => undefined);
      }
      return this.providerCheckSession(provider);
    }
    return super.providerOpenLogin(provider);
  }

  public override async providerSyncPlaylists(provider: ProviderId): Promise<{
    playlists: Playlist[];
    trackCount: number;
    removedPlaylists?: number;
    account: ProviderAccountStatus;
  }> {
    if (provider === 'navidrome' || !this.providerGateway || !this.providerStore) {
      return super.providerSyncPlaylists(provider);
    }
    await this.ensureReady();
    const res = await this.providerGateway.syncPlaylists(provider);
    await this.providerStore.flush();
    this.emit('library:changed', {
      source: provider,
      added: res.trackCount,
      playlists: res.playlists.length,
    });
    return res;
  }

  public override async providerSearch(query: string, providers?: ProviderId[]): Promise<Track[]> {
    if (!this.providerGateway || !this.providerStore) {
      return super.providerSearch(query, providers);
    }
    await this.ensureReady();
    const targets = Array.isArray(providers)
      ? providers.filter((p) => p !== 'navidrome')
      : (['netease', 'kugou', 'qq', 'qishui'] as ProviderId[]);
    if (targets.length === 0) return [];
    const results = await this.providerGateway.search(query, targets, 'explicit');
    await this.providerStore.flush();
    return results;
  }

  private async ensureAudioProxyConfig(): Promise<{ baseUrl: string; token: string } | null> {
    if (this.audioProxyConfig) return this.audioProxyConfig;
    if (this.audioProxyPromise) return this.audioProxyPromise;
    const fn = this.plugins.AuruneNetVault?.getAudioProxyConfig;
    if (typeof fn !== 'function') return null;
    this.audioProxyPromise = (async () => {
      try {
        const cfg = await fn();
        if (cfg?.baseUrl && cfg?.token) {
          this.audioProxyConfig = cfg;
          return cfg;
        }
      } catch {
        // Non-fatal fallback
      }
      return null;
    })().finally(() => {
      this.audioProxyPromise = null;
    });
    return this.audioProxyPromise;
  }

  private async wrapRemoteAudioStreamUrl(rawUrl: string, provider: string): Promise<string> {
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return rawUrl;
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(rawUrl)) return rawUrl;
    const cfg = await this.ensureAudioProxyConfig();
    if (cfg) {
      return `${cfg.baseUrl}/proxy-audio?token=${encodeURIComponent(cfg.token)}&provider=${encodeURIComponent(provider)}&url=${encodeURIComponent(rawUrl)}`;
    }
    return rawUrl.replace(/^http:\/\//i, 'https://');
  }

  public override async providerResolveStream(
    trackId: string,
    playbackEpoch: number,
    options?: { skipSilentFallback?: boolean }
  ): Promise<ProviderStreamResolution> {
    await this.ensureReady();
    const track = await this.db.getTrackById(trackId);
    if (!track || track.source === 'local' || track.source === 'navidrome' || !this.providerGateway) {
      return super.providerResolveStream(trackId, playbackEpoch);
    }
    const [settings, vipModEnabled] = await Promise.all([
      this.db.getSettings(),
      this.hasActiveModCapability('vip_cross_source_fallback'),
    ]);
    const res = await this.providerGateway.resolveStream(trackId, {
      preferLocalLossless: settings.desktop.preferredLocalLossless,
      crossSourceFallback: options?.skipSilentFallback
        ? false
        : vipModEnabled && settings.desktop.crossSourceFallbackEnabled === true,
      preferredQuality: settings.audio.streamQuality ?? 'max',
    });
    await this.providerStore?.flush();
    // Route remote online streams through Android's loopback OkHttp Range-206 Audio Proxy
    // so WebView NEVER sends `Referer: https://localhost/` (which triggers HTTP 403 on Qishui 365yg.com & NetEase CDNs)
    // and ALWAYS delivers `Access-Control-Allow-Origin: *` for `<audio crossOrigin="anonymous">` + WebAudio FFT/EQ!
    if (res.url && /^https?:\/\//i.test(res.url) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(res.url)) {
      const proxied = await this.wrapRemoteAudioStreamUrl(res.url, res.provider || track.source);
      return { ...res, url: proxied };
    }
    return res;
  }

  public override async providerGetDailyRecommendations(options?: {
    forceRefresh?: boolean;
    seed?: number;
  }): Promise<DailyRecommendationsResult> {
    await this.ensureReady();
    if (!this.providerGateway) {
      return super.providerGetDailyRecommendations(options);
    }
    const dateKey = getLocalDateKey();
    const seed = normalizeDailySeed(options?.seed);
    const cacheKey = `daily_recommendations_v1:${dateKey}:${seed}`;
    if (!options?.forceRefresh) {
      const cached = await this.db.getKv<DailyRecommendationsResult>(cacheKey);
      if (cached && cached.dateKey === dateKey && Array.isArray(cached.items) && cached.items.length > 0) {
        // Expire offline-only fallback caches after 5 minutes when an online provider is logged in, so returning online self-heals!
        const generatedMs = Date.parse(cached.generatedAt || '');
        const hasCachedOnlineSource = (cached.sourcesUsed ?? []).some((s) => s !== '港湾曲库');
        const offlineDegradedStale =
          !hasCachedOnlineSource &&
          (!Number.isFinite(generatedMs) || Date.now() - generatedMs > 5 * 60_000) &&
          (await this.providerGateway.hasAnyLoggedInOnlineProvider());
        if (!offlineDegradedStale) {
          // Strictly drop corrupted, purged, or soft-deleted entries so logout / corrupt KV leaves zero ghosts or crashes
          const liveItems = cached.items
            .map((item) => {
              const tid = item?.track?.trackId;
              if (typeof tid !== 'string' || !tid) return null;
              const live = this.db.getTrackByIdSync(tid);
              if (!live || live.deletedAt) return null;
              return {
                ...item,
                track: live,
                isDiscovery: live.isFavorite ? false : item.isDiscovery,
              };
            })
            .filter((x): x is NonNullable<typeof x> => Boolean(x));
          const minSurvive = Math.min(5, cached.items.length);
          if (liveItems.length >= minSurvive) {
            return { ...cached, items: liveItems };
          }
        }
      }
    }
    const allTracks = (await this.db.listTracks()).tracks;
    const recentTrackIds = await this.db.getRecentPlayedTrackIds(40);
    const epochSigBefore = this.providerGateway.getAccountEpochSignature();
    const res = await this.providerGateway.fetchDailyRecommendations({
      libraryTracks: allTracks,
      recentTrackIds,
      dateKey,
      seed,
      limit: 20,
    });
    await this.providerStore?.flush();
    // Skip KV write if any account logged out / changed mid-flight so stale private recommendations are never cached
    if (res.items.length > 0 && this.providerGateway.getAccountEpochSignature() === epochSigBefore) {
      await this.db.setKv(cacheKey, res);
      await this.db.deleteKvByPrefix('daily_recommendations_v1:', cacheKey);
      await this.db.pruneStaleEphemeralTracks(
        res.items.map((item) => item.track.trackId),
        120
      );
    }
    return res;
  }

  public override async providerFindPlayableAlternatives(trackId: string): Promise<PlayableAlternativesResult> {
    await this.ensureReady();
    const vipModEnabled = await this.hasActiveModCapability('vip_cross_source_fallback');
    if (!vipModEnabled || !this.providerGateway) {
      return super.providerFindPlayableAlternatives(trackId);
    }
    const res = await this.providerGateway.findPlayableAlternatives(trackId);
    await this.providerStore?.flush();
    return res;
  }

  private parseGatewayLyricPayload(fetched: ParsedLyrics, fallbackLabel: string): ParsedLyrics {
    if (fetched.lines.length > 0 || !fetched.raw) return fetched;
    try {
      const payload = JSON.parse(fetched.raw) as {
        primary?: string;
        translation?: string;
        romaji?: string;
        hintFormat?: ParsedLyrics['format'];
      };
      if (payload.primary) {
        const normalized = autoParseLyrics(payload.primary, {
          translationRaw: payload.translation,
          romajiRaw: payload.romaji,
          hintFormat: payload.hintFormat,
        });
        normalized.sourceLabel = fetched.sourceLabel || fallbackLabel;
        if (typeof fetched.offsetMs === 'number' && fetched.offsetMs !== 0) {
          normalized.offsetMs = (normalized.offsetMs || 0) + fetched.offsetMs;
        }
        if (typeof fetched.audioClipStartMs === 'number' && fetched.audioClipStartMs > 0) {
          normalized.audioClipStartMs = fetched.audioClipStartMs;
        }
        if (typeof fetched.masterShiftMs === 'number' && Number.isFinite(fetched.masterShiftMs)) {
          normalized.masterShiftMs = fetched.masterShiftMs;
        }
        if (fetched.syllableAlignedBy) {
          normalized.syllableAlignedBy = fetched.syllableAlignedBy;
        }
        return normalized;
      }
    } catch {
      const fallbackParsed = autoParseLyrics(fetched.raw);
      fallbackParsed.sourceLabel = fetched.sourceLabel || fallbackLabel;
      return fallbackParsed;
    }
    return fetched;
  }

  private isCachedLyricEditionMismatched(
    track: Track | null | undefined,
    lyrics: ParsedLyrics | null | undefined
  ): boolean {
    if (!track || !lyrics || !lyrics.lines?.length) return false;
    // Never discard user-edited or local sibling file lyrics
    if (lyrics.sourceLabel && /本地|手动|自定义|导入/.test(lyrics.sourceLabel)) {
      return false;
    }
    const flavorChecks: Array<[string, RegExp]> = [
      ['live', /\b(?:live|concert|unplugged|tour)\b|现场版?|演唱会|音乐会/i],
      ['remix', /\b(?:remix|dj|mashup|sped\s*up|slowed|nightcore)\b|dj版|dj\s*版|djah|电音版?|加速版?|降调版?|慢速版?|蹦迪/i],
      ['instrumental', /\b(?:instrumental|karaoke|off\s*vocal|inst\.?)\b|纯音乐|伴奏版?|无人声/i],
      ['acoustic', /\b(?:acoustic|stripped)\b|弹唱版?|木吉他|不插电/i],
      ['cover', /(?:\(|（|\[|【)\s*(?:cover|翻唱版?|原唱)\s*(?:\)|）|\]|】)|\bcover\b|翻唱版|原唱\s*[:：]/i],
      ['variant', /合唱版|女生版|男生版|粤语版|英文版|日文版|国语版|戏腔版|唢呐版|钢琴版/i],
    ];
    const stripCopyright = (s: string) =>
      s.replace(/(?:未经)?著作权人许可[^。\n]*|不得翻唱[^。\n]*|翻录或使用|版权所有[^。\n]*/g, ' ');
    const getFlavors = (s: string) => {
      const cleaned = stripCopyright(s);
      return flavorChecks.filter(([, re]) => re.test(cleaned)).map(([k]) => k);
    };
    const targetFlavors = new Set(
      getFlavors(`${track.title ?? ''} ${track.artist ?? ''} ${track.album ?? ''}`)
    );
    const headerSample = [
      ...(lyrics.credits ?? []).slice(0, 6),
      ...lyrics.lines.slice(0, 6).map((l) => l.text),
    ].join(' ');
    for (const f of getFlavors(headerSample)) {
      if (!targetFlavors.has(f)) return true;
    }
    // Duration sanity guard: if track is >30s and the cached online lyric extends >18s past track end
    // (e.g. a 230s studio lyric cached for a 172s acoustic edit), invalidate and re-match!
    if (track.durationMs > 30_000) {
      const lastLine = lyrics.lines[lyrics.lines.length - 1];
      const lyricEndMs = lastLine?.endMs ?? lastLine?.startMs ?? 0;
      if (lyricEndMs > track.durationMs + 18_000) {
        return true;
      }
    }
    return false;
  }

  public override async lyricsLoadForTrack(trackId: string): Promise<ParsedLyrics | null> {
    await this.ensureReady();
    const track = await this.db.getTrackById(trackId);
    const cachedV3 = await this.db.getKv<SyllableSyncCacheEntry>(`${TRUE_SYNC_CACHE_PREFIX}${trackId}`);
    if (
      cachedV3 &&
      cachedV3.schemaVersion === 3 &&
      cachedV3.alignerVersion === TRUE_SYNC_ALIGNER_VERSION &&
      cachedV3.lyrics?.lines?.length > 0 &&
      hasVerbatimWordLyrics(cachedV3.lyrics) &&
      !this.isCachedLyricEditionMismatched(track, cachedV3.lyrics)
    ) {
      return {
        ...cachedV3.lyrics,
        masterShiftMs: cachedV3.masterShiftMs ?? cachedV3.lyrics.masterShiftMs ?? 0,
        syllableAlignedBy: cachedV3.syllableAlignedBy ?? cachedV3.lyrics.syllableAlignedBy,
        audioContentSig: cachedV3.audioContentSig ?? cachedV3.lyrics.audioContentSig,
        lyricsHash: cachedV3.lyricsHash ?? cachedV3.lyrics.lyricsHash,
        alignerVersion: cachedV3.alignerVersion,
      };
    }
    const cachedRaw = await super.lyricsLoadForTrack(trackId);
    const cached =
      cachedRaw && !this.isCachedLyricEditionMismatched(track, cachedRaw) ? cachedRaw : null;
    if (cached && cached.lines.length > 0) return cached;

    // Check inline local lyrics captured from Android MediaStore sibling .krc/.qrc/.yrc/.lrc
    const rawLocal = await this.db.getKv<string>(`raw_lyric:${trackId}`);
    if (rawLocal && rawLocal.trim()) {
      let text = rawLocal;
      let hintFormat: ParsedLyrics['format'] | undefined;
      if (rawLocal.startsWith('krc1-b64:')) {
        try {
          const decoded = decodeKugouKrcBytes(base64ToBytes(rawLocal.slice('krc1-b64:'.length)));
          if (decoded) {
            text = decoded;
            hintFormat = 'krc';
          }
        } catch {
          // fall through
        }
      }
      const parsed = autoParseLyrics(text, hintFormat ? { hintFormat } : undefined);
      parsed.sourceLabel = hasVerbatimWordLyrics(parsed) ? '手机本地逐字歌词' : '手机本地歌词';
      if (hasVerbatimWordLyrics(parsed)) {
        parsed.syllableAlignedBy = 'native_verbatim';
        await this.lyricsSaveCalibratedCache(trackId, { lyrics: parsed, masterShiftMs: 0 });
      }
      await this.db.saveCachedLyrics(trackId, parsed);
      return parsed;
    }

    if (!track || !this.providerGateway) {
      return cached;
    }

    // For local / Navidrome tracks on Android without sibling lyrics, automatically match online
    // (KuGou KRC / NetEase YRC / QQ QRC verbatim preferred, synced LRC fallback) via native OkHttp!
    if (track.source === 'local' || track.source === 'navidrome') {
      if (this.onlineLyricMissCache.has(trackId) || !track.title?.trim()) {
        return cached;
      }
      try {
        const matched = await this.providerGateway.findOnlineLyricsForTrack({
          title: track.title,
          artist: track.artist,
          album: track.album,
          durationMs: track.durationMs,
        });
        if (matched) {
          const normalized = this.parseGatewayLyricPayload(matched, '在线联网匹配歌词');
          if (normalized.lines.length > 0) {
            const isVerbatim = hasVerbatimWordLyrics(normalized);
            normalized.sourceLabel = isVerbatim
              ? `真逐字 · ${matched.sourceLabel || '在线歌词'}`
              : (matched.sourceLabel || '在线同步歌词');
            if (isVerbatim) {
              normalized.verbatimSource = 'cross_source_verbatim';
              normalized.syllableAlignedBy = matched.syllableAlignedBy ?? 'native_verbatim';
            }
            await this.db.saveCachedLyrics(trackId, normalized);
            return normalized;
          }
        }
        if (this.onlineLyricMissCache.size >= 512) {
          const oldestMiss = this.onlineLyricMissCache.values().next().value;
          if (oldestMiss !== undefined) this.onlineLyricMissCache.delete(oldestMiss);
        }
        this.onlineLyricMissCache.add(trackId);
      } catch {
        // Non-fatal on offline / flaky network
      }
      return cached;
    }

    try {
      const fetched = await this.providerGateway.fetchLyrics(trackId);
      if (!fetched) return cached;
      const normalized = this.parseGatewayLyricPayload(fetched, `${track.source} 在线歌词`);
      if (normalized.lines.length > 0) {
        if (hasVerbatimWordLyrics(normalized)) {
          normalized.verbatimSource = normalized.verbatimSource ?? 'native_platform';
          normalized.syllableAlignedBy = normalized.syllableAlignedBy ?? 'native_verbatim';
        }
        await this.db.saveCachedLyrics(trackId, normalized);
        return normalized;
      }
    } catch {
      // Fall back cleanly if online lyrics are temporarily unreachable
    }
    return cached;
  }

  public override async lyricsSearchOnlineAndSave(trackId: string, query?: string) {
    await this.ensureReady();
    const track = await this.db.getTrackById(trackId);
    if (!track) return { saved: false, lyrics: null, message: '未找到对应曲目' };
    if (!this.providerGateway) return super.lyricsSearchOnlineAndSave(trackId, query);
    this.onlineLyricMissCache.delete(trackId);
    try {
      const matched = await this.providerGateway.findOnlineLyricsForTrack({
        title: (query || track.title || '').trim(),
        artist: query ? undefined : track.artist,
        album: track.album,
        durationMs: track.durationMs,
      });
      if (matched) {
        const parsed = this.parseGatewayLyricPayload(matched, '在线联网匹配歌词');
        if (parsed.lines.length > 0) {
          const isVerbatim = hasVerbatimWordLyrics(parsed);
          parsed.sourceLabel = isVerbatim
            ? `真逐字 · ${matched.sourceLabel || '在线歌词'}`
            : (matched.sourceLabel || '在线同步歌词');
          if (isVerbatim) {
            parsed.verbatimSource = 'cross_source_verbatim';
            parsed.syllableAlignedBy = matched.syllableAlignedBy ?? 'native_verbatim';
          }
          await this.lyricsClearCalibratedCache(trackId);
          await this.db.saveCachedLyrics(trackId, parsed);
          return {
            saved: true,
            lyrics: parsed,
            message: isVerbatim ? `已联网匹配并缓存真逐字歌词（${parsed.sourceLabel}）` : `已联网匹配并缓存同步歌词（${parsed.sourceLabel}）`,
          };
        }
      }
    } catch {
      // Fall through cleanly
    }
    return {
      saved: false,
      lyrics: await this.db.getCachedLyrics(trackId),
      message: '暂未匹配到该曲目的在线歌词，可尝试点击编辑手动输入歌名重搜',
    };
  }

  public override async audioTranscodeFallback(_trackId: string): Promise<TranscodeFallbackResult> {
    return {
      ok: false,
      error: '该音频可能为平台 DRM 加密格式（如 .kgm/.qmc/.ncm）或已从本机移除，Android 端仅支持标准无加密 FLAC/MP3/WAV/M4A/OGG/OPUS 音频',
    };
  }

  public override async lyricsUpgradeVerbatim(trackId: string): Promise<ParsedLyrics | null> {
    await this.ensureReady();
    const track = await this.db.getTrackById(trackId);
    const cacheKey = `syllable_sync_v3:${trackId}`;
    const existingV3 = await this.db.getKv<SyllableSyncCacheEntry>(cacheKey);
    if (
      existingV3 &&
      existingV3.schemaVersion === 3 &&
      existingV3.alignerVersion === 'true-sync-v2.2' &&
      existingV3.lyrics?.lines?.length > 0 &&
      hasVerbatimWordLyrics(existingV3.lyrics) &&
      !this.isCachedLyricEditionMismatched(track, existingV3.lyrics)
    ) {
      return existingV3.lyrics;
    }
    if (!this.providerGateway) return null;
    if (!track || !track.title?.trim()) return null;
    try {
      const crossRaw = await this.providerGateway.findVerbatimLyricsForTrack({
        title: track.title,
        artist: track.artist,
        album: track.album,
        durationMs: track.durationMs,
      });
      if (!crossRaw?.raw) return null;
      let parsed: ParsedLyrics;
      try {
        const payload = JSON.parse(crossRaw.raw) as {
          primary?: string;
          translation?: string;
          romaji?: string;
          hintFormat?: ParsedLyrics['format'];
        };
        parsed = autoParseLyrics(payload.primary || crossRaw.raw, {
          translationRaw: payload.translation,
          romajiRaw: payload.romaji,
          hintFormat: payload.hintFormat,
        });
      } catch {
        parsed = autoParseLyrics(crossRaw.raw);
      }
      if (!hasVerbatimWordLyrics(parsed)) return null;
      if (typeof crossRaw.offsetMs === 'number' && crossRaw.offsetMs !== 0) {
        parsed.offsetMs = (parsed.offsetMs || 0) + crossRaw.offsetMs;
      }
      if (typeof crossRaw.audioClipStartMs === 'number' && crossRaw.audioClipStartMs > 0) {
        parsed.audioClipStartMs = crossRaw.audioClipStartMs;
      }
      parsed.sourceLabel = crossRaw.sourceLabel
        ? `跨源真逐字 · ${crossRaw.sourceLabel}`
        : '跨源真逐字歌词';
      parsed.verbatimSource = 'cross_source_verbatim';
      if (crossRaw.syllableAlignedBy) {
        parsed.syllableAlignedBy = crossRaw.syllableAlignedBy;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  public override async providerRunDiagnostics(): Promise<ProviderDiagnosticReport> {
    if (!this.providerGateway) {
      return super.providerRunDiagnostics();
    }
    await this.ensureReady();
    return this.providerGateway.runDiagnostics();
  }

  public override async providerGetCooldowns(): Promise<ProviderCooldownStatus[]> {
    if (!this.providerGateway) {
      return super.providerGetCooldowns();
    }
    return this.providerGateway.getCooldownStatuses();
  }

  public override async providerLogout(provider: ProviderId) {
    if (this.providerGateway && this.providerStore && provider !== 'navidrome') {
      await this.ensureReady();
      const res = await this.providerGateway.logout(provider);
      await this.providerStore.flush();
      const dbPurged = await this.db.purgeTracksBySource(provider);
      this.emit('library:changed', { source: provider, purged: dbPurged.purgedTracks });
      return {
        accountEpoch: res.accountEpoch,
        purgedPlaylists: Math.max(res.purgedPlaylists, dbPurged.purgedPlaylists),
        purgedTracks: Math.max(res.purgedTracks, dbPurged.purgedTracks),
      };
    }
    if (this.plugins.AuruneNetVault && provider !== 'navidrome') {
      await this.plugins.AuruneNetVault.clearCredential({ provider });
    }
    return super.providerLogout(provider);
  }

  private createNativeWeatherFetcher(): WeatherJsonFetcher | null {
    const netVault = this.plugins.AuruneNetVault;
    if (!netVault) return null;
    return async <T>(url: string, timeoutMs = 5500): Promise<T | null> => {
      try {
        const res = await netVault.nativeFetch({ url, method: 'GET', timeoutMs });
        if (res.ok && res.bodyText) {
          return JSON.parse(res.bodyText) as T;
        }
      } catch {
        // fall back to WebView fetch below
      }
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          const r = await fetch(url, { signal: ctrl.signal });
          if (!r.ok) return null;
          return (await r.json()) as T;
        } finally {
          clearTimeout(timer);
        }
      } catch {
        return null;
      }
    };
  }

  public override async getLocalWeather(
    customCity?: string,
    forceRefresh?: boolean,
    locationOverride?: SavedWeatherLocation | null
  ): Promise<LocalWeatherInfo | null> {
    await this.ensureReady();
    const currentSettings = await this.getSettings();
    const targetCity = (customCity ?? '').trim();
    const savedLoc = isValidSavedWeatherLocation(currentSettings.desktop.weatherLocation)
      ? currentSettings.desktop.weatherLocation
      : null;

    let effectiveLocation: SavedWeatherLocation | null = null;
    if (locationOverride === null) {
      effectiveLocation = null;
    } else if (isValidSavedWeatherLocation(locationOverride)) {
      effectiveLocation = locationOverride;
    } else if (savedLoc && (!targetCity || targetCity === savedLoc.city || targetCity === currentSettings.desktop.weatherCity.trim())) {
      effectiveLocation = savedLoc;
    }

    if (!effectiveLocation && !targetCity) {
      if (currentSettings.desktop.weatherLocationEnabled !== true) {
        return null;
      }
    }

    const nativeFetchJson = this.createNativeWeatherFetcher();
    if (nativeFetchJson) {
      const weather = await fetchWebWeather({
        customCity: effectiveLocation ? undefined : (targetCity || undefined),
        location: effectiveLocation,
        forceRefresh,
        customFetchJson: nativeFetchJson,
      });
      if (weather) return weather;
    }
    return super.getLocalWeather(targetCity || undefined, forceRefresh, effectiveLocation);
  }

  public override async searchWeatherLocations(
    input: WeatherLocationSearchInput
  ): Promise<WeatherLocationCandidate[]> {
    await this.ensureReady();
    const nativeFetchJson = this.createNativeWeatherFetcher();
    if (nativeFetchJson) {
      try {
        const rows = await searchWebWeatherLocations(input, { customFetchJson: nativeFetchJson });
        if (rows.length > 0) return rows;
      } catch {
        // fallback below
      }
    }
    return super.searchWeatherLocations(input);
  }

  // ---- Plugin 4: AuruneOverlayPlugin (Floating Touch-Through Lyrics + Widget) ----

  public override async toggleDesktopLyrics(open?: boolean): Promise<boolean> {
    if (!this.plugins.AuruneOverlay) return super.toggleDesktopLyrics(open);
    const nextOpen = open !== undefined ? open : !this.floatingLyricsOpen;
    if (nextOpen) {
      const perm = await this.plugins.AuruneOverlay.checkOverlayPermission();
      if (!perm.granted) {
        await this.plugins.AuruneOverlay.requestOverlayPermission();
      }
    }
    const res = await this.plugins.AuruneOverlay.toggleFloatingLyrics({
      open: nextOpen,
      locked: this.floatingLyricsLocked,
    });
    this.floatingLyricsOpen = res.open;
    this.floatingLyricsLocked = res.locked;
    return this.floatingLyricsOpen;
  }

  public override async setDesktopLyricsLocked(locked: boolean): Promise<boolean> {
    if (!this.plugins.AuruneOverlay) return super.setDesktopLyricsLocked(locked);
    const res = await this.plugins.AuruneOverlay.setFloatingLyricsLocked({ locked });
    this.floatingLyricsLocked = res.locked;
    this.emit('overlay:lyricsLockChanged', { locked: this.floatingLyricsLocked });
    return this.floatingLyricsLocked;
  }

  public override broadcastDesktopLyrics(payload: DesktopLyricBroadcast): void {
    super.broadcastDesktopLyrics(payload);
    if (!this.plugins.AuruneOverlay) return;
    if (this.floatingLyricsOpen) {
      void this.plugins.AuruneOverlay.updateFloatingLyrics({
        currentLine: payload.text,
        translation: payload.translation,
        nextLine: payload.nextText,
        trackTitle: payload.title,
        trackArtist: payload.artist,
        playing: payload.playing,
      }).catch(() => undefined);
    }
  }

  // ---- Plugin 5: AuruneUpdaterPlugin (Independent manifest-android.json + Ed25519 + Incremental WebPatch + Full APK Fallback) ----

  private buildDefaultAndroidUpdateState(): UpdateStateSnapshot {
    if (this.latestAndroidUpdate) return this.latestAndroidUpdate;
    const dispVer = this.androidDisplayVersion || ANDROID_APP_VERSION;
    return {
      status: 'idle',
      currentVersion: this.androidVersionName,
      currentDisplayVersion: `${dispVer} (Android ${this.androidFlavor})`,
      flavor: 'nsis',
      channel: 'stable',
      lastCheckedAt: null,
      availableRelease: null,
      selectedArtifact: null,
      updateMode: undefined,
      deltaSummary: null,
      downloadedFilePath: null,
      progress: null,
      error: null,
      updatedFromVersion: null,
    };
  }

  public override async updaterGetState(): Promise<UpdateStateSnapshot> {
    return this.buildDefaultAndroidUpdateState();
  }

  public override async updaterCheck(options?: {
    manual?: boolean;
    channel?: UpdateChannel;
    feedUrls?: string[];
  }): Promise<UpdateStateSnapshot> {
    if (!options?.manual && typeof localStorage !== 'undefined') {
      let consented = false;
      try {
        consented = localStorage.getItem('aurune_android_privacy_consent_v1') === 'accepted';
      } catch {
        consented = false;
      }
      if (!consented) {
        return this.buildDefaultAndroidUpdateState();
      }
    }
    if (!this.plugins.AuruneUpdater) return super.updaterCheck(options);
    const dispVer = this.androidDisplayVersion || ANDROID_APP_VERSION;
    const explicitUrls = options?.feedUrls?.filter((u) => typeof u === 'string' && u.trim().length > 0);
    let customUrls = explicitUrls && explicitUrls.length > 0 ? explicitUrls : undefined;
    if (!customUrls) {
      try {
        const persisted = await this.getSettings();
        const saved = persisted?.desktop?.updater?.customFeedUrls?.filter(
          (u): u is string => typeof u === 'string' && u.trim().length > 0
        );
        if (saved && saved.length > 0) {
          customUrls = saved;
        }
      } catch {
        // Fallback to native default feed list if settings store is not yet ready
      }
    }
    const res = await this.plugins.AuruneUpdater.checkUpdate(
      customUrls && customUrls.length > 0 ? { manifestUrls: customUrls } : undefined
    );
    if (res.flavor === 'store' || res.flavor === 'direct') {
      this.androidFlavor = res.flavor;
    }
    const now = new Date().toISOString();
    if (res.status === 'available' && res.availableVersion) {
      const apkUrls =
        Array.isArray(res.apkUrls) && res.apkUrls.length > 0
          ? res.apkUrls
          : res.apkUrl
            ? [res.apkUrl]
            : [];
      const apkArtifact =
        res.flavor === 'direct' && apkUrls.length > 0 && res.apkSha256
          ? {
              fileName: res.apkFileName || `Aurune-Android-${res.availableVersion}-arm64-v8a.apk`,
              size: res.apkSize ?? 0,
              sha256: res.apkSha256,
              urls: apkUrls,
            }
          : null;
      const patchUrls = Array.isArray(res.patchUrls) ? res.patchUrls.filter(Boolean) : [];
      const patchArtifact =
        res.flavor === 'direct' &&
        res.updateMode === 'delta_patch' &&
        patchUrls.length > 0 &&
        res.patchSha256 &&
        res.patchFileName
          ? {
              fileName: res.patchFileName,
              size: res.patchSize ?? 0,
              sha256: res.patchSha256,
              urls: patchUrls,
              fileCount: res.patchFileCount ?? 0,
            }
          : null;

      const effectiveMode: 'delta_patch' | 'full_package' = patchArtifact ? 'delta_patch' : 'full_package';
      this.pendingAndroidUpdateMeta = {
        versionCode: res.availableVersionCode ?? 0,
        updateMode: patchArtifact ? 'delta_patch' : 'full',
        patchArtifact,
        apkArtifact,
      };

      const nextSnap: UpdateStateSnapshot = {
        status: 'available',
        currentVersion: res.currentVersion || this.androidVersionName,
        currentDisplayVersion: `${dispVer} (Android ${res.flavor})`,
        flavor: 'nsis',
        channel: 'stable',
        lastCheckedAt: now,
        availableRelease: {
          version: res.availableVersion,
          displayVersion: res.displayVersion || res.availableVersion,
          pubDate: now,
          forceUpdate: Boolean(res.forceUpdate),
          releaseNotesUrl:
            res.flavor === 'store'
              ? res.storeUrl || res.releaseNotesUrl
              : res.releaseNotesUrl || res.storeUrl,
          highlights: res.highlights ?? [],
          changelogMarkdown: (res.highlights ?? []).map((h) => `- ${h}`).join('\n'),
          artifacts: {},
        },
        selectedArtifact: patchArtifact
          ? {
              fileName: patchArtifact.fileName,
              size: patchArtifact.size,
              sha256: patchArtifact.sha256,
              urls: patchArtifact.urls,
            }
          : apkArtifact,
        updateMode: effectiveMode,
        deltaSummary: patchArtifact
          ? {
              totalFiles: patchArtifact.fileCount,
              changedFiles: patchArtifact.fileCount,
              unchangedFiles: 0,
              obsoleteFiles: 0,
            }
          : null,
        downloadedFilePath: null,
        progress: null,
        error: null,
        updatedFromVersion: null,
      };
      this.latestAndroidUpdate = nextSnap;
    } else if (res.status === 'error') {
      const errMsg = res.error ?? '检查安卓更新失败';
      const isSigFailure = errMsg.includes('Ed25519') || errMsg.includes('签名');
      if (!options?.manual && !isSigFailure) {
        // Silent background startup check offline: stay quietly idle without polluting Settings with red errors
        this.latestAndroidUpdate = {
          ...this.buildDefaultAndroidUpdateState(),
          status: this.latestAndroidUpdate?.availableRelease ? this.latestAndroidUpdate.status : 'idle',
          lastCheckedAt: now,
          error: null,
        };
      } else {
        this.pendingAndroidUpdateMeta = null;
        this.latestAndroidUpdate = {
          ...this.buildDefaultAndroidUpdateState(),
          status: 'error',
          lastCheckedAt: now,
          error: errMsg,
        };
      }
    } else {
      this.pendingAndroidUpdateMeta = null;
      this.latestAndroidUpdate = {
        ...this.buildDefaultAndroidUpdateState(),
        status: 'up_to_date',
        availableRelease: null,
        selectedArtifact: null,
        updateMode: undefined,
        deltaSummary: null,
        downloadedFilePath: null,
        lastCheckedAt: now,
        error: null,
      };
    }
    const finalSnap = this.latestAndroidUpdate!;
    this.emit('updater:state', finalSnap);
    return finalSnap;
  }

  public override async updaterSkipVersion(version: string | null): Promise<UpdateStateSnapshot> {
    const trimmed = String(version || '').trim();
    if (typeof localStorage !== 'undefined') {
      try {
        if (trimmed) {
          localStorage.setItem('aurune_android_skipped_version', trimmed);
        } else {
          localStorage.removeItem('aurune_android_skipped_version');
        }
      } catch {
        // ignore storage quota errors
      }
    }
    this.pendingAndroidUpdateMeta = null;
    const skippedSnap: UpdateStateSnapshot = {
      ...this.buildDefaultAndroidUpdateState(),
      status: 'up_to_date',
      availableRelease: null,
      selectedArtifact: null,
      updateMode: undefined,
      deltaSummary: null,
      downloadedFilePath: null,
      progress: null,
      error: null,
    };
    this.latestAndroidUpdate = skippedSnap;
    this.emit('updater:state', skippedSnap);
    return skippedSnap;
  }

  public override async openExternalUrl(url: string): Promise<void> {
    const clean = String(url || '').trim();
    if (!/^https:\/\//i.test(clean)) return;
    if (typeof this.plugins.AuruneSystem?.openExternalUrl === 'function') {
      try {
        const res = await this.plugins.AuruneSystem.openExternalUrl({ url: clean });
        if (res?.ok) return;
      } catch {
        // fallback below
      }
    }
    if (typeof this.plugins.AuruneUpdater?.openStorePage === 'function') {
      try {
        const res = await this.plugins.AuruneUpdater.openStorePage({ url: clean });
        if (res?.ok) return;
      } catch {
        // fallback below
      }
    }
    await super.openExternalUrl(clean);
  }

  public override async updaterCancelDownload(): Promise<UpdateStateSnapshot> {
    await this.plugins.AuruneUpdater?.cancelDownload?.().catch(() => undefined);
    const st = this.buildDefaultAndroidUpdateState();
    const cancelledSnap: UpdateStateSnapshot = {
      ...st,
      status: st.availableRelease ? 'available' : 'idle',
      progress: null,
      error: null,
    };
    this.latestAndroidUpdate = cancelledSnap;
    this.emit('updater:state', cancelledSnap);
    return cancelledSnap;
  }

  public override async updaterDownload(): Promise<UpdateStateSnapshot> {
    const st = this.buildDefaultAndroidUpdateState();
    if (!this.plugins.AuruneUpdater || !st.availableRelease) return st;

    // Store flavor NEVER downloads APKs or patches — redirects strictly to app store page (AGENTS.md Section 3.2)
    if (this.androidFlavor === 'store') {
      const storeUrl = st.availableRelease.releaseNotesUrl || 'https://play.google.com/store/apps/details?id=com.meloharbor.aurune';
      const opened = await this.plugins.AuruneUpdater.openStorePage({ url: storeUrl });
      if (!opened.ok) return (this.latestAndroidUpdate = { ...st, status: 'error', error: '请在安装 Aurune 的原应用商店检查更新' });
      return st;
    }

    const meta = this.pendingAndroidUpdateMeta;
    let activeBaseState: UpdateStateSnapshot = st;
    const initialSize = st.selectedArtifact?.size ?? 0;
    this.latestAndroidUpdate = {
      ...activeBaseState,
      status: 'downloading',
      progress: {
        receivedBytes: 0,
        totalBytes: initialSize,
        percent: 0,
        bytesPerSec: 0,
        etaSeconds: null,
        activeMirrorHost: null,
      },
      error: null,
    };
    this.emit('updater:state', this.latestAndroidUpdate);

    // 1) Try Incremental Business-Layer Web Patch first when eligible
    if (
      meta?.updateMode === 'delta_patch' &&
      meta.patchArtifact &&
      this.plugins.AuruneUpdater.downloadAndStageWebPatch
    ) {
      const patchRes = await this.plugins.AuruneUpdater.downloadAndStageWebPatch({
        url: meta.patchArtifact.urls[0],
        urls: meta.patchArtifact.urls,
        sha256: meta.patchArtifact.sha256,
        fileName: meta.patchArtifact.fileName,
        versionCode: meta.versionCode,
      });
      if (patchRes.ok && patchRes.stagedPath) {
        const changed = patchRes.changedFiles ?? meta.patchArtifact.fileCount;
        const unchanged = patchRes.unchangedFiles ?? 0;
        const obsolete = patchRes.removedFiles ?? 0;
        const readyPatchSnap: UpdateStateSnapshot = {
          ...this.buildDefaultAndroidUpdateState(),
          status: 'ready_to_install',
          updateMode: 'delta_patch',
          deltaSummary: {
            totalFiles: changed + unchanged,
            changedFiles: changed,
            unchangedFiles: unchanged,
            obsoleteFiles: obsolete,
          },
          downloadedFilePath: patchRes.stagedPath,
          progress: null,
          error: null,
        };
        this.latestAndroidUpdate = readyPatchSnap;
        this.emit('updater:state', readyPatchSnap);
        return readyPatchSnap;
      }
      // If user explicitly cancelled, do not auto-fallback
      if (patchRes.error?.includes('取消')) {
        const cancelSnap: UpdateStateSnapshot = {
          ...activeBaseState,
          status: 'available',
          progress: null,
          error: null,
        };
        this.latestAndroidUpdate = cancelSnap;
        this.emit('updater:state', cancelSnap);
        return cancelSnap;
      }
      // Otherwise seamlessly fall back to full APK if available!
      if (!meta.apkArtifact) {
        const errSnap: UpdateStateSnapshot = {
          ...activeBaseState,
          status: 'error',
          progress: null,
          error: patchRes.error || '增量补丁下载或校验失败',
        };
        this.latestAndroidUpdate = errSnap;
        this.emit('updater:state', errSnap);
        return errSnap;
      }
      meta.updateMode = 'full';
      activeBaseState = {
        ...activeBaseState,
        updateMode: 'full_package',
        selectedArtifact: meta.apkArtifact,
        deltaSummary: null,
      };
      this.latestAndroidUpdate = {
        ...activeBaseState,
        status: 'downloading',
        progress: {
          receivedBytes: 0,
          totalBytes: meta.apkArtifact.size,
          percent: 0,
          bytesPerSec: 0,
          etaSeconds: null,
          activeMirrorHost: null,
        },
        error: null,
      };
      this.emit('updater:state', this.latestAndroidUpdate);
    }

    // 2) Full APK Download + Streaming SHA-256 Verification
    const art = meta?.apkArtifact ?? activeBaseState.selectedArtifact;
    if (!art || !art.urls[0]) return activeBaseState;
    const dl = await this.plugins.AuruneUpdater.downloadAndVerifyApk({
      url: art.urls[0],
      urls: art.urls,
      sha256: art.sha256,
      fileName: art.fileName,
    });
    let finalDlSnap: UpdateStateSnapshot;
    if (dl.ok && dl.filePath) {
      finalDlSnap = {
        ...this.buildDefaultAndroidUpdateState(),
        status: 'ready_to_install',
        updateMode: 'full_package',
        selectedArtifact: art,
        deltaSummary: null,
        downloadedFilePath: dl.filePath,
        progress: null,
        error: null,
      };
    } else if (dl.error?.includes('取消')) {
      finalDlSnap = {
        ...activeBaseState,
        status: 'available',
        progress: null,
        error: null,
      };
    } else {
      finalDlSnap = {
        ...activeBaseState,
        status: 'error',
        progress: null,
        error: dl.error || 'APK 下载或 SHA-256 校验失败',
      };
    }
    this.latestAndroidUpdate = finalDlSnap;
    this.emit('updater:state', finalDlSnap);
    return finalDlSnap;
  }

  public override async updaterInstallAndRestart(): Promise<{ started: boolean; mode: InstallFlavor; message: string }> {
    const st = this.buildDefaultAndroidUpdateState();
    if (!this.plugins.AuruneUpdater) {
      return { started: false, mode: 'dev', message: 'Android 原生更新插件不可用' };
    }
    if (this.androidFlavor === 'store') {
      const storeUrl = st.availableRelease?.releaseNotesUrl || 'https://play.google.com/store/apps/details?id=com.meloharbor.aurune';
      const r = await this.plugins.AuruneUpdater.openStorePage({ url: storeUrl });
      return {
        started: r.ok,
        mode: 'nsis',
        message: r.ok ? '已跳转应用商店更新页面' : '无法打开应用商店页面',
      };
    }
    if (!st.downloadedFilePath) {
      return { started: false, mode: 'nsis', message: '请先下载并通过 SHA-256 校验后再安装' };
    }

    // Incremental Web Patch hot-reload path
    if (
      st.updateMode === 'delta_patch' &&
      this.plugins.AuruneUpdater.applyStagedWebPatch &&
      st.availableRelease
    ) {
      const applied = await this.plugins.AuruneUpdater.applyStagedWebPatch({
        stagedPath: st.downloadedFilePath,
        version: st.availableRelease.version,
        versionCode: this.pendingAndroidUpdateMeta?.versionCode ?? 0,
        displayVersion: st.availableRelease.displayVersion,
      });
      if (applied.ok) {
        this.androidVersionName = st.availableRelease.version;
        this.androidDisplayVersion = st.availableRelease.displayVersion;
        return {
          started: true,
          mode: 'nsis',
          message: `增量补丁校验生效，正在热重载升级至 ${st.availableRelease.displayVersion}…`,
        };
      }
      return {
        started: false,
        mode: 'nsis',
        message: applied.error || '应用增量补丁失败',
      };
    }

    // Full APK FileProvider system installer path
    const inst = await this.plugins.AuruneUpdater.installVerifiedApk({ filePath: st.downloadedFilePath });
    return {
      started: inst.ok,
      mode: 'nsis',
      message: inst.ok ? '已通过系统 FileProvider 调起 APK 安装器' : (inst.error || '拉起安装器失败'),
    };
  }

  // ---- Plugin 6: AuruneSystemPlugin (Gallery Save / Haptics / Share) ----

  public override async saveDataUrlPng(dataUrl: string, defaultFileName: string): Promise<{ saved: boolean; filePath?: string }> {
    if (this.plugins.AuruneSystem && dataUrl.startsWith('data:')) {
      const [header, b64] = dataUrl.split(',');
      const mime = /data:([^;]+);base64/i.exec(header || '')?.[1] || 'image/png';
      const res = await this.plugins.AuruneSystem.saveToGallery({
        base64Data: b64 || '',
        mimeType: mime,
        fileName: defaultFileName || 'aurune-poster.png',
      });
      if (res.saved) {
        void this.plugins.AuruneSystem.hapticFeedback({ style: 'light' }).catch(() => undefined);
        return { saved: true, filePath: res.uri || defaultFileName };
      }
    }
    return super.saveDataUrlPng(dataUrl, defaultFileName);
  }

  public override async videoExportSaveFastMp4(params: {
    bytes: Uint8Array;
    durationSec: number;
    defaultFileName: string;
  }): Promise<VideoExportResult> {
    const pvModEnabled = await this.hasActiveModCapability('lyric_pv_export');
    if (!pvModEnabled) {
      return super.videoExportSaveFastMp4(params);
    }
    if (this.plugins.AuruneSystem) {
      const mime = params.defaultFileName.toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4';
      const b64 = bytesToBase64(params.bytes instanceof Uint8Array ? params.bytes : new Uint8Array(params.bytes));
      const res = await this.plugins.AuruneSystem.saveToGallery({
        base64Data: b64,
        mimeType: mime,
        fileName: params.defaultFileName,
      });
      if (res.saved) {
        void this.plugins.AuruneSystem.hapticFeedback({ style: 'medium' }).catch(() => undefined);
        return {
          ok: true,
          jobId: `android_video_${Date.now().toString(36)}`,
          outputPath: res.uri || params.defaultFileName,
          encoderUsed: 'android-webview-mediarecorder',
          durationSec: params.durationSec,
        };
      }
    }
    return super.videoExportSaveFastMp4(params);
  }

  public override async meloModNetFetch(
    modId: string,
    req: ModNetFetchRequest
  ): Promise<ModNetFetchResponse> {
    await this.ensureReady();
    if (!this.plugins.AuruneNetVault) {
      return super.meloModNetFetch(modId, req);
    }
    const { safeMode, mods } = await this.meloModList();
    if (safeMode) return { ok: false, status: 403, bodyText: '', error: '安全模式已启用' };
    const mod = mods.find((m) => m.id === modId && m.enabled);
    if (!mod) return { ok: false, status: 403, bodyText: '', error: 'Mod 不存在或未启用' };
    const perms = mod.grantedPermissions ?? mod.manifest.permissions ?? [];
    const urlCheck = isAllowedModFetchUrl(
      String(req?.url || ''),
      perms,
      mod.manifest.networkDomains,
      mod.manifest.localBridgePorts
    );
    if (!urlCheck.allowed || !urlCheck.normalizedUrl) {
      return { ok: false, status: 403, bodyText: '', error: urlCheck.reason || '权限或白名单拒绝' };
    }
    const rawMethod = String(req?.method || 'GET').toUpperCase();
    const method: NonNullable<ModNetFetchRequest['method']> =
      rawMethod === 'POST' || rawMethod === 'PUT' || rawMethod === 'DELETE' || rawMethod === 'HEAD'
        ? rawMethod
        : 'GET';
    const safeHeaders: Record<string, string> = { Accept: 'application/json, text/plain, */*' };
    if (req?.headers && typeof req.headers === 'object') {
      for (const [k, v] of Object.entries(req.headers)) {
        const lk = k.toLowerCase();
        if (lk === 'cookie' || lk === 'host' || lk === 'origin' || lk === 'referer') {
          continue;
        }
        const maxValLen = lk === 'authorization' ? 1024 : 300;
        safeHeaders[k] = String(v ?? '').slice(0, maxValLen);
      }
    }
    try {
      let currentUrl = urlCheck.normalizedUrl;
      let currentMethod = method;
      let currentHeaders: Record<string, string> = { ...safeHeaders };
      let currentBody =
        (method === 'POST' || method === 'PUT' || method === 'DELETE') && typeof req?.body === 'string'
          ? req.body.slice(0, 64 * 1024)
          : undefined;
      const timeoutMs = Math.min(25000, Math.max(1000, Number(req?.timeoutMs) || 8000));

      for (let hop = 0; hop <= 5; hop += 1) {
        const res = await this.plugins.AuruneNetVault.nativeFetch({
          url: currentUrl,
          method: currentMethod,
          headers: currentHeaders,
          body: currentBody,
          timeoutMs,
          followRedirects: false,
          maxBodyBytes: 512 * 1024,
        });
        const status = Number(res.status || 0);
        const loc = res.headers?.location || res.headers?.Location;
        if (status >= 300 && status < 400 && loc) {
          if (hop >= 5) {
            return { ok: false, status, bodyText: '', error: '重定向次数超过上限' };
          }
          let nextUrlStr: string;
          try {
            nextUrlStr = new URL(loc, currentUrl).toString();
          } catch {
            return { ok: false, status: 403, bodyText: '', error: '非法重定向目标地址' };
          }
          const hopCheck = isAllowedModFetchUrl(
            nextUrlStr,
            perms,
            mod.manifest.networkDomains,
            mod.manifest.localBridgePorts
          );
          if (!hopCheck.allowed || !hopCheck.normalizedUrl) {
            return {
              ok: false,
              status: 403,
              bodyText: '',
              error: hopCheck.reason || '安全策略拦截：重定向目标未在白名单内',
            };
          }
          const prevOrigin = new URL(currentUrl).origin;
          const nextOrigin = new URL(hopCheck.normalizedUrl).origin;
          if (prevOrigin !== nextOrigin) {
            const stripped: Record<string, string> = {};
            for (const [k, v] of Object.entries(currentHeaders)) {
              if (k.toLowerCase() !== 'authorization') stripped[k] = v;
            }
            currentHeaders = stripped;
          }
          if (status === 303 || ((status === 301 || status === 302) && currentMethod === 'POST')) {
            currentMethod = 'GET';
            currentBody = undefined;
          }
          currentUrl = hopCheck.normalizedUrl;
          continue;
        }
        return {
          ok: Boolean(res.ok),
          status,
          contentType: res.headers?.['content-type'] || undefined,
          bodyText: String(res.bodyText || '').slice(0, 512 * 1024),
        };
      }
      return { ok: false, status: 0, bodyText: '', error: '重定向次数超过上限' };
    } catch (err) {
      return { ok: false, status: 0, bodyText: '', error: err instanceof Error ? err.message : String(err) };
    }
  }

  public diagnosticsReportRendererError(payload: {
    source: string;
    message: string;
    stack?: string;
    componentStack?: string;
    route?: string;
  }): void {
    try {
      console.error(
        `[AuruneRendererDiag] source=${payload.source} route=${payload.route || ''} message=${payload.message}`,
        payload.stack || '',
        payload.componentStack || ''
      );
    } catch {
      // non-fatal
    }
  }
}

export function createAndroidBridge(options?: CreateAndroidBridgeOptions): AndroidBridge {
  return new AndroidBridge(options);
}
