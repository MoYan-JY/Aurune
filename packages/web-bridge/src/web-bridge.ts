// SPDX-License-Identifier: GPL-3.0-only

import type {
  AcousticProfile,
  AiProposal,
  AiSettings,
  AppSettings,
  AudioAnalysisRuntimeStatus,
  BatchEnrichOptions,
  BatchEnrichPreview,
  BatchEnrichProgress,
  DailyRecommendationsResult,
  DesktopLyricBroadcast,
  DisplayTopologyInfo,
  HarborWrappedSummary,
  HiFiRuntimeStatus,
  HostCapabilities,
  InstallFlavor,
  ListeningLogSummary,
  LocalWeatherInfo,
  MeloHarborBridge,
  MeloModItem,
  MeloModManifest,
  MeloScenePack,
  MiniCapsuleState,
  ModBundlePayload,
  ModImportOptions,
  ModInspectResult,
  ModNetFetchRequest,
  ModNetFetchResponse,
  NavidromeConnectionStatus,
  NavidromeServerConfig,
  OnnxModelStatus,
  ParsedLyrics,
  PerformanceTelemetry,
  PlayableAlternativeCandidate,
  PlayableAlternativesResult,
  Playlist,
  ProviderAccountStatus,
  ProviderCooldownStatus,
  ProviderDiagnosticReport,
  ProviderId,
  ProviderStreamResolution,
  QueueOrigin,
  QueueSnapshot,
  RelocateReport,
  SavedWeatherLocation,
  SceneId,
  SleepTimerState,
  SmtcTrackPayload,
  SongNote,
  StageGatewaySettings,
  StageGatewayStatus,
  StageLiveStatePayload,
  SyllableSyncCacheEntry,
  SyncRunResult,
  SyncSettings,
  SyncStatus,
  Track,
  TrackBeatGrid,
  TrackLyricPrefs,
  TrackMetadataPatch,
  TrackMoodTheme,
  TranscodeFallbackResult,
  UpdateChannel,
  UpdateSettings,
  UpdateStateSnapshot,
  UserProfileSettings,
  VideoExportCapabilities,
  VideoExportRequest,
  VideoExportResult,
  WallpaperEngineItem,
  WallpaperRuntimeStatus,
  WeatherLocationCandidate,
  WeatherLocationSearchInput,
  WrappedPeriod,
} from '@meloharbor/shared';
import {
  APP_SEMVER,
  APP_VERSION,
  buildCrossPlatformMergeKey,
  buildHybridDailyRecommendations,
  DEFAULT_UPDATE_SETTINGS,
  getLocalDateKey,
  normalizeDailySeed,
  classifyGpuHardware,
  executeSafeModNetFetch,
  isAllowedModFetchUrl,
  isValidSavedWeatherLocation,
  isZipMagic,
  MAX_AURUNEMOD_ARCHIVE_BYTES,
  MAX_MOD_CONFIG_STRING_LEN,
  MAX_MOD_KV_TOTAL_BYTES,
  MAX_MOD_SCRIPT_BYTES,
  MOD_SECRET_MASK_SENTINEL,
  parseAuruneModArchive,
  patchMp4Duration,
  resolveModTrustTier,
  pickShareableVisual,
  TRUE_SYNC_ALIGNER_VERSION,
  TRUE_SYNC_CACHE_PREFIX,
  validateAuruneModManifest,
} from '@meloharbor/shared';
import { autoParseLyrics, buildDedupeKey, decodeLyricBytes } from '@meloharbor/library/browser';
import { AiDjService, generateTrackMoodTheme } from '@meloharbor/ai-dj/browser';
import {
  SyncProtocolClient,
  computeRootDigest,
  computeSyncBuckets,
  validateSyncEndpointUrl,
  type SyncRecord,
  type SyncWireHashes,
} from '@meloharbor/sync-protocol';
import { WebDatabase } from './db.js';
import { WebMediaStore } from './media-store.js';
import { WebAudioAnalyzer } from './analyzer.js';
import { WebPlatformAdapters } from './doc-pip.js';
import { fetchWebWeather, searchWebWeatherLocations } from './weather-web.js';
import { md5Hex } from './md5.js';

export interface CreateWebBridgeOptions {
  dbName?: string;
  gatewayBaseUrl?: string | null;
  skipDemoSeed?: boolean;
}

function triggerBrowserDownload(blob: Blob, fileName: string): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return false;
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  } finally {
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }, 2000);
  }
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, b64] = dataUrl.split(',');
  const mimeMatch = /data:([^;]+);base64/i.exec(header || '');
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const binStr = atob(b64 || '');
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function sanitizeMeloModObject(raw: unknown): { ok: boolean; mod?: MeloModItem; error?: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '主题包 JSON 顶层必须为对象' };
  }
  const text = JSON.stringify(raw);
  if (/<script|javascript:|__proto__|constructor|prototype|onerror\s*=|onload\s*=/i.test(text)) {
    return { ok: false, error: '安全沙箱已拦截：主题包包含禁止的脚本或原型注入关键字' };
  }
  const obj = raw as Record<string, unknown>;
  const id = String(obj.id || `mod_${Date.now().toString(36)}`).replace(/[^a-zA-Z0-9_-]/g, '');
  const name = String(obj.name || '').trim();
  const version = String(obj.version || '1.0.0').trim();
  if (!id || !name) {
    return { ok: false, error: '主题包缺少必填字段 id 或 name' };
  }
  const kind: MeloModItem['manifest']['kind'] = obj.kind === 'feature_mod' ? 'feature_mod' : 'stage_theme';
  const validCaps = new Set(['stage_theme', 'vip_cross_source_fallback', 'lyric_pv_export']);
  const capabilities: NonNullable<MeloModItem['manifest']['capabilities']> = [];
  if (Array.isArray(obj.capabilities)) {
    for (const c of obj.capabilities) {
      const s = String(c || '').trim();
      if (!validCaps.has(s)) {
        return { ok: false, error: `包含未受支持的扩展能力声明：${s}` };
      }
      if (!capabilities.includes(s as NonNullable<MeloModItem['manifest']['capabilities']>[number])) {
        capabilities.push(s as NonNullable<MeloModItem['manifest']['capabilities']>[number]);
      }
    }
  }
  if (capabilities.length === 0) capabilities.push('stage_theme');

  const manifest: MeloModItem['manifest'] = {
    schemaVersion: 1 as const,
    id,
    name,
    version,
    author: String(obj.author || '社区创作者').trim(),
    description: String(obj.description || '').trim(),
    kind,
    capabilities,
    baseStageMode: ((obj.baseStageMode ?? obj.baseMode) as MeloModItem['manifest']['baseStageMode']) ?? 'nebula_vortex',
    accentColor:
      typeof (obj.accentColor ?? obj.accent) === 'string' && /^#[0-9a-fA-F]{6}$/.test(String(obj.accentColor ?? obj.accent))
        ? String(obj.accentColor ?? obj.accent)
        : '#e6c37a',
    modeTuning:
      (obj.modeTuning ?? obj.tuning) && typeof (obj.modeTuning ?? obj.tuning) === 'object'
        ? ((obj.modeTuning ?? obj.tuning) as MeloModItem['manifest']['modeTuning'])
        : undefined,
  };
  return {
    ok: true,
    mod: {
      id,
      manifest,
      enabled: true,
      installedAt: new Date().toISOString(),
      sourceFileName: `${id}.json`,
      stageModeId: `mod:${id}`,
    },
  };
}

export class WebBridge implements MeloHarborBridge {
  public readonly db: WebDatabase;
  public readonly media: WebMediaStore;
  public readonly analyzer: WebAudioAnalyzer;
  public readonly adapters: WebPlatformAdapters;
  private readonly aiDj: AiDjService;
  private readonly listeners = new Map<string, Set<(payload: unknown) => void>>();

  private initPromise: Promise<void> | null = null;
  private gatewayBaseUrl = '';
  private desktopLyricsLocked = true;
  private sleepTimerState: SleepTimerState = {
    active: false,
    mode: 'off',
    endsAtMs: null,
    fadeOutSec: 10,
    fading: false,
  };
  private sleepTimerHandle: ReturnType<typeof setTimeout> | null = null;
  private batchEnrichCancelled = false;
  private batchEnrichRunning = false;
  private pwaUpdateAvailable = false;
  private meloModWriteChain: Promise<unknown> = Promise.resolve();

  private withMeloModLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.meloModWriteChain ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(() => fn());
    this.meloModWriteChain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  constructor(options?: CreateWebBridgeOptions) {
    this.db = new WebDatabase(options?.dbName ?? 'aurune-web-db');
    this.media = new WebMediaStore(this.db);
    this.analyzer = new WebAudioAnalyzer(this.db, this.media);
    this.gatewayBaseUrl = (options?.gatewayBaseUrl ?? '').trim().replace(/\/+$/, '');

    this.adapters = new WebPlatformAdapters((cmd, value) => {
      if (cmd === 'toggle' || cmd === 'prev' || cmd === 'next' || cmd === 'seek') {
        this.emit('playback:command', { command: cmd, value });
      } else if (cmd === 'showMain') {
        try {
          window.focus();
        } catch {
          // ignore
        }
      } else if (cmd === 'toggleLyricsLock') {
        this.desktopLyricsLocked = !this.desktopLyricsLocked;
        this.emit('overlay:lyricsLockChanged', { locked: this.desktopLyricsLocked });
      }
    });

    this.aiDj = new AiDjService({
      listAllTracks: () => this.db.getAllTracksSync(),
      getTrackById: (id) => this.db.getTrackByIdSync(id),
      getAcousticProfile: (id) => this.db.getAcousticProfileSync(id),
      listAllAcousticProfiles: () => this.db.listAllAcousticProfilesSync(),
      getTrackBeatGrid: (id) => this.db.getBeatGridSync(id),
      listAllTrackBeatGrids: () => this.db.listAllBeatGridsSync(),
      getQueueSnapshot: () => this.db.getQueueSnapshotSync(),
      enqueueTracks: (trackIds, mode, origin, aiProposalId, opts) =>
        this.db.enqueueTracksSync(trackIds, mode, origin, aiProposalId, opts),
      removeQueueItemsByProposal: (proposalId) => this.db.removeQueueItemsByProposalSync(proposalId),
      searchOnlineTracks: async (q) => (this.gatewayBaseUrl ? this.providerSearch(q) : []),
    });

    // Wire browser fullscreenchange & PWA update events
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      document.addEventListener('fullscreenchange', () => {
        const fs = Boolean(document.fullscreenElement);
        void this.adapters.setWakeLock(fs);
        this.emit('window:state', { maximized: fs, fullscreen: fs, minimized: document.hidden });
      });
      window.addEventListener('aurune:pwaUpdateAvailable', () => {
        this.pwaUpdateAvailable = true;
        this.emit('updater:state', this.buildWebUpdaterSnapshot());
      });
    }
  }

  public async ensureReady(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      await this.db.init();
      if (!this.gatewayBaseUrl) {
        const savedGw = await this.db.getKv<string>('gateway_url');
        if (savedGw) this.gatewayBaseUrl = savedGw.trim().replace(/\/+$/, '');
      }
      await this.db.purgeLegacyBuiltinDemoTracks();
    })();
    return this.initPromise;
  }

  public emit(channel: string, payload: unknown): void {
    const set = this.listeners.get(channel);
    if (!set) return;
    for (const fn of set) {
      try {
        fn(payload);
      } catch {
        // isolate subscriber errors
      }
    }
  }

  public onEvent(channel: string, listener: (payload: unknown) => void): () => void {
    let set = this.listeners.get(channel);
    if (!set) {
      set = new Set();
      this.listeners.set(channel, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }

  // ---- Capabilities & Gateway Helpers ----

  public webGetCapabilities = (): HostCapabilities => {
    const isMobileViewport = typeof window !== 'undefined' ? window.innerWidth <= 820 : false;
    const hasGateway = Boolean(this.gatewayBaseUrl);
    return {
      runtime: hasGateway ? 'web_gateway' : 'web_static',
      isMobileViewport,
      supportsWinWallpaper: false,
      supportsTaskbarWidget: false,
      supportsNativeLyricsWindow: false,
      supportsDocumentPiP: this.adapters.supportsDocumentPiP(),
      supportsFileSystemAccess: this.media.supportsFileSystemAccess(),
      supportsHiFiMpv: false,
      supportsFfmpegExport: false,
      supportsProviders: hasGateway,
      supportsDesktopUpdater: false,
      gatewayBaseUrl: this.gatewayBaseUrl || null,
    };
  };

  public webGetGatewayUrl = (): string => this.gatewayBaseUrl;

  public webSetGatewayUrl = async (url: string): Promise<HostCapabilities> => {
    await this.ensureReady();
    const cleaned = url.trim().replace(/\/+$/, '');
    if (cleaned && !/^https?:\/\//i.test(cleaned)) {
      throw new Error('网关地址必须以 http:// 或 https:// 开头');
    }
    this.gatewayBaseUrl = cleaned;
    if (cleaned) await this.db.setKv('gateway_url', cleaned);
    else await this.db.deleteKv('gateway_url');
    return this.webGetCapabilities();
  };

  public webRestoreFolderPermissions = async () => {
    await this.ensureReady();
    return this.media.restoreFolderPermissions();
  };

  public webGetPendingFolderCount = async (): Promise<number> => {
    await this.ensureReady();
    return this.media.getPendingFolderCount();
  };

  // ---- System & Window ----

  public async getBootstrap() {
    await this.ensureReady();
    const settings = await this.db.getSettings();
    const caps = this.webGetCapabilities();
    return {
      settings,
      protocolToken: 'web-browser-runtime',
      builtinAssets: {
        harborImage: 'web-demo://harbor.jpg',
        tideImage: 'web-demo://tide.jpg',
        harborVideo: 'web-demo://港湾环游.mp4',
        demoTracksDir: './demo',
      },
      appVersion: APP_VERSION,
      platform: 'web',
      userDataDir: 'indexeddb://aurune-web-db',
      gpuInfo: (() => {
        let adapter = '';
        let hasWebgl = false;
        if (typeof document !== 'undefined') {
          try {
            const testCanvas = document.createElement('canvas');
            const gl =
              (testCanvas.getContext('webgl2') as WebGL2RenderingContext | null) ||
              (testCanvas.getContext('webgl') as WebGLRenderingContext | null);
            if (gl) {
              hasWebgl = true;
              const dbg = gl.getExtension('WEBGL_debug_renderer_info');
              if (dbg) {
                adapter = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
              }
              gl.getExtension('WEBGL_lose_context')?.loseContext();
            }
          } catch {
            hasWebgl = false;
          }
        }
        const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 8 : 8;
        const mem =
          typeof navigator !== 'undefined' && typeof (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 'number'
            ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
            : 8;
        if (!hasWebgl) {
          return {
            adapter: 'No WebGL / Software Renderer',
            isDiscrete: false,
            recommendedTier: 'still' as const,
            gpuClass: 'software' as const,
            isSoftwareRenderer: true,
            hardwareAcceleration: false,
          };
        }
        const classified = classifyGpuHardware({
          adapter: adapter || (caps.isMobileViewport ? 'Mobile Integrated GPU' : 'WebGL2 Integrated GPU'),
          hardwareAcceleration: true,
          onBattery: false,
          cpuCores: cores,
          deviceMemoryGb: mem,
        });
        return classified;
      })(),
      capabilities: caps,
    };
  }

  public async windowControl(
    action:
      | 'minimize'
      | 'maximize'
      | 'unmaximize'
      | 'toggleMaximize'
      | 'fullscreen'
      | 'close'
      | 'showMain'
      | 'titlebarDoubleClick'
  ): Promise<void> {
    if (typeof document === 'undefined') return;
    if (action === 'fullscreen' || action === 'toggleMaximize' || action === 'maximize') {
      try {
        if (!document.fullscreenElement) {
          await document.documentElement.requestFullscreen();
        } else if (action !== 'maximize') {
          await document.exitFullscreen();
        }
      } catch {
        // fullscreen may require user gesture
      }
    } else if (action === 'unmaximize' && document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
    }
  }

  public async getWindowState() {
    const fs = typeof document !== 'undefined' && Boolean(document.fullscreenElement);
    return {
      maximized: fs,
      fullscreen: fs,
      minimized: typeof document !== 'undefined' ? Boolean(document.hidden) : false,
    };
  }

  public async toggleMiniCapsule(open?: boolean): Promise<boolean> {
    return this.adapters.toggleMiniCapsule(open);
  }

  public async toggleTaskbarWidget(_open?: boolean): Promise<boolean> {
    return false;
  }

  public async toggleDesktopLyrics(open?: boolean): Promise<boolean> {
    return this.adapters.toggleDesktopLyrics(open);
  }

  public async setDesktopLyricsLocked(locked: boolean): Promise<boolean> {
    this.desktopLyricsLocked = locked;
    this.emit('overlay:lyricsLockChanged', { locked });
    return locked;
  }

  public broadcastDesktopLyrics(payload: DesktopLyricBroadcast): void {
    this.adapters.broadcastDesktopLyrics(payload);
  }

  public broadcastMiniCapsule(payload: MiniCapsuleState): void {
    this.adapters.broadcastMiniCapsule(payload);
  }

  public broadcastTaskbarWidget(_payload: MiniCapsuleState): void {
    // Desktop taskbar widget is Electron-only
  }

  public sendPlaybackCommandFromOverlay(
    cmd: 'toggle' | 'prev' | 'next' | 'seek' | 'showMain' | 'toggleLyricsLock' | 'closeMini' | 'closeTaskbarWidget',
    value?: number
  ): void {
    if (cmd === 'toggle' || cmd === 'prev' || cmd === 'next' || cmd === 'seek') {
      this.emit('playback:command', { command: cmd, value });
    }
  }

  public updateSmtc(payload: SmtcTrackPayload): void {
    void (async () => {
      const coverUrl = payload.coverPath ? await this.toLocalMediaUrl(payload.coverPath) : null;
      this.adapters.updateMediaSession(payload, coverUrl);
    })();
  }

  public async getTelemetry(): Promise<PerformanceTelemetry> {
    const perfMem = (performance as unknown as { memory?: { usedJSHeapSize?: number } })?.memory;
    const heapMb = perfMem?.usedJSHeapSize ? Math.round(perfMem.usedJSHeapSize / (1024 * 1024)) : 0;
    return {
      fps: 60,
      frameTimeMs: 16.6,
      gpuTier: this.webGetCapabilities().isMobileViewport ? 'balanced' : 'ultra',
      memoryRssMb: heapMb,
      rendererHeapMb: heapMb,
      videoDecodingActive: false,
      activeScene: 'startide',
      windowMinimized: typeof document !== 'undefined' ? Boolean(document.hidden) : false,
      crashRecoveryCount: 0,
    };
  }

  public async getGpuAcceleration() {
    return { hardwareAcceleration: true, adapter: 'Browser WebGL2', isDiscrete: !this.webGetCapabilities().isMobileViewport };
  }

  public async setGpuAcceleration(enabled: boolean) {
    return { hardwareAcceleration: enabled };
  }

  public async relaunchApp(): Promise<void> {
    if (typeof window !== 'undefined') window.location.reload();
  }

  public async triggerMemoryTrim() {
    return { trimmed: true };
  }

  public async getLocalWeather(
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

    return fetchWebWeather({
      customCity: effectiveLocation ? undefined : (targetCity || undefined),
      location: effectiveLocation,
      forceRefresh,
      gatewayBaseUrl: this.gatewayBaseUrl || null,
    });
  }

  public async searchWeatherLocations(input: WeatherLocationSearchInput): Promise<WeatherLocationCandidate[]> {
    await this.ensureReady();
    return searchWebWeatherLocations(input);
  }

  // ---- Media URL & File Dialogs ----

  public async toLocalMediaUrl(filePath: string): Promise<string> {
    await this.ensureReady();
    return this.media.resolveMediaUrl(filePath);
  }

  public async pickFiles(
    kind: 'audio' | 'folder' | 'image' | 'video' | 'meloscene' | 'save_meloscene' | 'save_png' | 'cover' | 'melomod'
  ): Promise<string[]> {
    await this.ensureReady();
    return this.media.pickFiles(kind);
  }

  public async saveDataUrlPng(dataUrl: string, defaultName: string): Promise<{ saved: boolean; filePath?: string }> {
    const blob = dataUrlToBlob(dataUrl);
    const name = defaultName || 'Aurune-海报.png';
    const saved = triggerBrowserDownload(blob, name);
    return { saved, filePath: saved ? name : undefined };
  }

  public async copyDataUrlToClipboard(dataUrl: string): Promise<boolean> {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      return false;
    }
    try {
      const blob = dataUrlToBlob(dataUrl);
      await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })]);
      return true;
    } catch {
      return false;
    }
  }

  public async openExternalUrl(url: string): Promise<void> {
    if (typeof window === 'undefined' || typeof url !== 'string') return;
    try {
      const parsed = new URL(url.trim());
      if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) {
        return;
      }
      window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
    } catch {
      // ignore invalid URLs
    }
  }

  public async revealInFolder(_filePath: string): Promise<void> {
    // No OS file manager reveal in browser sandbox
  }

  // ---- Settings & Scene Packs ----

  public async getSettings(): Promise<AppSettings> {
    await this.ensureReady();
    return this.db.getSettings();
  }

  public async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    await this.ensureReady();
    return this.db.updateSettings(patch);
  }

  public async exportScenePack(
    name: string,
    description?: string
  ): Promise<{ saved: boolean; filePath?: string; pack?: MeloScenePack }> {
    await this.ensureReady();
    const settings = await this.db.getSettings();
    const safeName = (name || '我的 Aurune 氛围').trim();
    const visualWithoutPath = pickShareableVisual(settings.visual);
    const pack: MeloScenePack = {
      format: 'meloharbor.scene',
      version: '1.0',
      name: safeName,
      description: description || 'Aurune 视觉与声场场景包（已自动剥离隐私字段）',
      createdAt: new Date().toISOString(),
      visual: {
        ...visualWithoutPath,
        backdropHint:
          settings.visual.backdropType === 'image' || settings.visual.backdropType === 'video'
            ? 'custom_media'
            : undefined,
      },
      eqPreset: settings.audio.eqPreset,
      eqBands: settings.audio.eqBands,
    };
    const fileName = `${safeName.replace(/[\\/:*?"<>|]/g, '_') || 'aurune-scene'}.meloscene`;
    const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
    const saved = triggerBrowserDownload(blob, fileName);
    return { saved, filePath: saved ? fileName : undefined, pack };
  }

  public async importScenePack(
    filePath?: string
  ): Promise<{ imported: boolean; settings?: AppSettings; pack?: MeloScenePack; error?: string }> {
    await this.ensureReady();
    try {
      let ref = filePath;
      if (!ref) {
        const picked = await this.media.pickFiles('meloscene');
        ref = picked[0];
      }
      if (!ref) return { imported: false };
      const file = this.media.consumePickedFile(ref);
      if (!file) return { imported: false, error: '未选择有效的 .meloscene 文件' };
      const pack = JSON.parse(await file.text()) as MeloScenePack;
      if (!pack || pack.format !== 'meloharbor.scene' || !pack.visual) {
        return { imported: false, error: '无效的场景包格式' };
      }
      const current = await this.db.getSettings();
      const { backdropHint: _hint, ...visualFields } = pack.visual;
      const updated = await this.db.updateSettings({
        visual: {
          ...current.visual,
          ...visualFields,
          backdropPath: current.visual.backdropPath,
        },
        ...(pack.eqPreset || pack.eqBands
          ? {
              audio: {
                ...current.audio,
                ...(pack.eqPreset ? { eqPreset: pack.eqPreset } : {}),
                ...(pack.eqBands ? { eqBands: pack.eqBands } : {}),
              },
            }
          : {}),
      });
      return { imported: true, settings: updated, pack };
    } catch (err) {
      return { imported: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  // ---- Library & Playlists & Queue ----

  public async libraryListTracks(query?: {
    search?: string;
    source?: string;
    favoriteOnly?: boolean;
    folder?: string;
    album?: string;
    artist?: string;
    limit?: number;
    offset?: number;
  }) {
    await this.ensureReady();
    return this.db.listTracks(query);
  }

  public async libraryImportPaths(paths: string[]) {
    await this.ensureReady();
    const jobId = `web_scan_${Date.now().toString(36)}`;
    const res = await this.media.importRefs(paths, (p) => {
      this.emit('scan:progress', {
        jobId,
        scanned: p.scanned,
        total: p.total,
        added: p.added,
        updated: 0,
        skipped: 0,
        done: p.done,
        currentFile: p.currentFile,
      });
    });
    if (res.added > 0 || res.updated > 0) {
      this.emit('library:changed', { added: res.added, updated: res.updated });
    }
    return res;
  }

  public async libraryDeleteTrack(trackId: string): Promise<void> {
    await this.ensureReady();
    await this.db.softDeleteTrack(trackId);
    this.emit('library:changed', { deleted: trackId });
    this.emit('queue:changed', this.db.getQueueSnapshotSync());
  }

  public async libraryDeleteTracks(trackIds: string[]): Promise<{ deleted: number }> {
    await this.ensureReady();
    const deleted = await this.db.softDeleteTracks(trackIds);
    this.emit('library:changed', { deletedCount: deleted });
    this.emit('queue:changed', this.db.getQueueSnapshotSync());
    return { deleted };
  }

  public async libraryListDeletedTracks(): Promise<Track[]> {
    await this.ensureReady();
    return this.db.listDeletedTracks();
  }

  public async libraryRestoreTrack(trackId: string): Promise<Track | null> {
    await this.ensureReady();
    const restored = await this.db.restoreTrack(trackId);
    if (restored) this.emit('library:changed', { restored: trackId });
    return restored;
  }

  public async libraryPermanentlyDeleteTrack(trackId: string): Promise<void> {
    await this.ensureReady();
    const t = await this.db.getTrackById(trackId);
    if (t?.filePath) this.media.revokeKey(t.filePath);
    if (t?.coverCacheKey) this.media.revokeKey(t.coverCacheKey);
    await this.db.permanentlyDeleteTrack(trackId);
    this.emit('library:changed', { purged: trackId });
    this.emit('queue:changed', this.db.getQueueSnapshotSync());
  }

  public async libraryToggleFavorite(trackId: string, trackHint?: Track): Promise<Track | null> {
    await this.ensureReady();
    const next = await this.db.toggleFavorite(trackId, trackHint);
    if (next) this.emit('library:changed', { trackId });
    return next;
  }

  public async libraryUpdateTrackMeta(trackId: string, patch: TrackMetadataPatch): Promise<Track | null> {
    await this.ensureReady();
    const next = await this.db.updateTrackMeta(trackId, {
      title: patch.title,
      artist: patch.artist,
      album: patch.album,
      coverCacheKey: patch.coverFilePath !== undefined ? patch.coverFilePath : undefined,
    });
    if (next) this.emit('library:changed', { trackId });
    return next;
  }

  public async libraryEnsureTrackCover(trackId: string): Promise<Track | null> {
    await this.ensureReady();
    return this.db.getTrackById(trackId);
  }

  public async libraryRescanMissingCovers() {
    await this.ensureReady();
    const all = this.db.getAllTracksSync();
    const missing = all.filter((t) => !t.coverCacheKey);
    return { checked: missing.length, extracted: 0, bySource: {} };
  }

  public async libraryRelocateMissing(_searchFolder: string): Promise<RelocateReport> {
    await this.ensureReady();
    const res = await this.webRestoreFolderPermissions();
    return { matched: res.restored, remainingMissing: Math.max(0, res.total - res.restored), relocatedTrackIds: [] };
  }

  public async libraryAddWatchedFolder(folder: string): Promise<string[]> {
    await this.ensureReady();
    const cur = (await this.db.getKv<string[]>('watched_folders')) ?? [];
    if (!cur.includes(folder)) cur.push(folder);
    await this.db.setKv('watched_folders', cur);
    await this.libraryImportPaths([folder]);
    return cur;
  }

  public async libraryRemoveWatchedFolder(folder: string): Promise<string[]> {
    await this.ensureReady();
    const cur = ((await this.db.getKv<string[]>('watched_folders')) ?? []).filter((f) => f !== folder);
    await this.db.setKv('watched_folders', cur);
    return cur;
  }

  public async libraryGetAcousticProfile(trackId: string): Promise<AcousticProfile | null> {
    await this.ensureReady();
    const existing = this.db.getAcousticProfileSync(trackId);
    if (existing) return existing;
    const t = await this.db.getTrackById(trackId);
    if (!t) return null;
    const { profile } = await this.analyzer.analyzeTrack(t, false);
    return profile;
  }

  public async libraryTriggerAnalysis(trackIds?: string[]) {
    await this.ensureReady();
    const targets = trackIds?.length
      ? trackIds.map((id) => this.db.getTrackByIdSync(id)).filter((t): t is Track => Boolean(t))
      : this.db.getAllTracksSync();
    void (async () => {
      for (const t of targets) {
        const res = await this.analyzer.analyzeTrack(t, false);
        if (res.beatGrid) this.emit('analysis:beatGridReady', res.beatGrid);
      }
    })();
    return { queued: targets.length };
  }

  public async libraryRecordPlayHistory(trackId: string, sceneUsed: SceneId, listenedMs: number): Promise<void> {
    await this.ensureReady();
    await this.db.recordPlayHistory(trackId, sceneUsed, listenedMs);
  }

  public async libraryGetListeningSummary(): Promise<ListeningLogSummary> {
    await this.ensureReady();
    return this.db.getListeningSummary();
  }

  public async libraryGetRecentTracks(limit = 12): Promise<Track[]> {
    await this.ensureReady();
    return this.db.getRecentTracks(limit);
  }

  public async playlistList(): Promise<Playlist[]> {
    await this.ensureReady();
    return this.db.listPlaylists();
  }

  public async playlistListDeleted(): Promise<Playlist[]> {
    await this.ensureReady();
    return this.db.listDeletedPlaylists();
  }

  public async playlistCreate(name: string, coverOverride?: string | null): Promise<Playlist> {
    await this.ensureReady();
    return this.db.createPlaylist(name, coverOverride ?? null);
  }

  public async playlistRename(playlistId: string, name: string): Promise<Playlist | null> {
    await this.ensureReady();
    return this.db.renamePlaylist(playlistId, name);
  }

  public async playlistDelete(playlistId: string): Promise<void> {
    await this.ensureReady();
    await this.db.softDeletePlaylist(playlistId);
    this.emit('library:changed', { deletedPlaylist: playlistId });
    this.emit('queue:changed', this.db.getQueueSnapshotSync());
  }

  public async playlistRestore(playlistId: string): Promise<Playlist | null> {
    await this.ensureReady();
    const restored = await this.db.restorePlaylist(playlistId);
    if (restored) this.emit('library:changed', { restoredPlaylist: playlistId });
    return restored;
  }

  public async playlistPermanentlyDelete(playlistId: string): Promise<void> {
    await this.ensureReady();
    await this.db.permanentlyDeletePlaylist(playlistId);
    this.emit('library:changed', { purgedPlaylist: playlistId });
    this.emit('queue:changed', this.db.getQueueSnapshotSync());
  }

  public async trashRestoreAll(): Promise<{ restoredTracks: number; restoredPlaylists: number }> {
    await this.ensureReady();
    const res = await this.db.restoreAllDeleted();
    this.emit('library:changed', { restoredAll: true });
    return res;
  }

  public async trashEmpty(): Promise<{ deletedTracks: number; deletedPlaylists: number }> {
    await this.ensureReady();
    const toPurge = this.db.listDeletedTracks();
    for (const t of toPurge) {
      if (t.filePath) this.media.revokeKey(t.filePath);
      if (t.coverCacheKey) this.media.revokeKey(t.coverCacheKey);
    }
    const res = await this.db.emptyDeletedTrash();
    this.emit('library:changed', { emptiedTrash: true });
    this.emit('queue:changed', this.db.getQueueSnapshotSync());
    return res;
  }

  public async playlistGetTracks(playlistId: string): Promise<Track[]> {
    await this.ensureReady();
    return this.db.getPlaylistTracks(playlistId);
  }

  public async playlistAddTracks(playlistId: string, trackIds: string[]): Promise<void> {
    await this.ensureReady();
    await this.db.addTracksToPlaylist(playlistId, trackIds);
    this.emit('library:changed', { playlistId });
  }

  public async playlistRemoveTrack(playlistId: string, trackId: string): Promise<void> {
    await this.ensureReady();
    await this.db.removeTrackFromPlaylist(playlistId, trackId);
  }

  public async playlistReorderTracks(playlistId: string, orderedTrackIds: string[]): Promise<void> {
    await this.ensureReady();
    await this.db.reorderPlaylistTracks(playlistId, orderedTrackIds);
  }

  public async queueGet(): Promise<QueueSnapshot> {
    await this.ensureReady();
    return this.db.getQueueSnapshotSync();
  }

  public async queueSetTracks(trackIds: string[], startTrackId?: string | null, origin: QueueOrigin = 'manual') {
    await this.ensureReady();
    const snap = await this.db.setQueueTracks(trackIds, startTrackId, origin);
    this.emit('queue:changed', snap);
    return snap;
  }

  public async queueEnqueue(
    trackIds: string[],
    mode: 'next' | 'end',
    origin: QueueOrigin = 'manual',
    aiProposalId?: string | null
  ) {
    await this.ensureReady();
    const snap = await this.db.enqueueTracks(trackIds, mode, origin, aiProposalId ?? null);
    this.emit('queue:changed', snap);
    return snap;
  }

  public async queueRemoveItem(queueItemId: string) {
    await this.ensureReady();
    const snap = await this.db.removeQueueItem(queueItemId);
    this.emit('queue:changed', snap);
    return snap;
  }

  public async queueReorder(fromIndex: number, toIndex: number) {
    await this.ensureReady();
    const snap = await this.db.reorderQueue(fromIndex, toIndex);
    this.emit('queue:changed', snap);
    return snap;
  }

  public async queueClear() {
    await this.ensureReady();
    const snap = await this.db.clearQueue();
    this.emit('queue:changed', snap);
    return snap;
  }

  public async queueSetCurrent(queueItemId: string | null) {
    await this.ensureReady();
    return this.db.setCurrentQueueItem(queueItemId);
  }

  // ---- Lyrics & Per-Track Prefs ----

  public async lyricsLoadForTrack(trackId: string): Promise<ParsedLyrics | null> {
    await this.ensureReady();
    const cachedV3 = await this.db.getKv<SyllableSyncCacheEntry>(`${TRUE_SYNC_CACHE_PREFIX}${trackId}`);
    if (
      cachedV3 &&
      cachedV3.schemaVersion === 3 &&
      cachedV3.alignerVersion === TRUE_SYNC_ALIGNER_VERSION &&
      cachedV3.lyrics?.lines?.length > 0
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
    const cached = await this.db.getCachedLyrics(trackId);
    if (cached) return cached;
    const track = await this.db.getTrackById(trackId);
    if (!track?.lyricRef) return null;
    if (track.lyricRef.startsWith('web-demo://')) {
      const blob = await this.media.readMediaBlob(track.lyricRef);
      if (!blob) return null;
      const text = decodeLyricBytes(new Uint8Array(await blob.arrayBuffer()));
      const parsed = autoParseLyrics(text, { hintFormat: 'lrc' });
      parsed.sourceLabel = track.lyricRef.replace('web-demo://', '');
      await this.db.saveCachedLyrics(trackId, parsed);
      return parsed;
    }
    return null;
  }

  public async lyricsUpgradeVerbatim(trackId: string): Promise<ParsedLyrics | null> {
    await this.ensureReady();
    const cachedV3 = await this.db.getKv<SyllableSyncCacheEntry>(`${TRUE_SYNC_CACHE_PREFIX}${trackId}`);
    if (
      cachedV3 &&
      cachedV3.schemaVersion === 3 &&
      cachedV3.alignerVersion === TRUE_SYNC_ALIGNER_VERSION &&
      cachedV3.lyrics?.lines?.length > 0
    ) {
      return cachedV3.lyrics;
    }
    return null;
  }

  public async lyricsSaveCalibratedCache(
    trackId: string,
    payload: {
      lyrics: ParsedLyrics;
      audioContentSig?: string;
      lyricsHash?: string;
      masterShiftMs?: number;
      alignerVersion?: string;
    }
  ): Promise<{ saved: boolean }> {
    await this.ensureReady();
    if (!trackId || !payload?.lyrics?.lines?.length) return { saved: false };
    const masterShiftMs = Number.isFinite(Number(payload.masterShiftMs))
      ? Math.round(Number(payload.masterShiftMs))
      : Math.round(Number(payload.lyrics.masterShiftMs ?? 0));
    const alignerVersion = payload.alignerVersion || payload.lyrics.alignerVersion || TRUE_SYNC_ALIGNER_VERSION;
    const syllableAlignedBy = payload.lyrics.syllableAlignedBy ?? 'cross_source_calibrated';
    const entry: SyllableSyncCacheEntry = {
      schemaVersion: 3,
      alignerVersion,
      audioContentSig: payload.audioContentSig ?? payload.lyrics.audioContentSig,
      lyricsHash: payload.lyricsHash ?? payload.lyrics.lyricsHash ?? '',
      masterShiftMs,
      syllableAlignedBy,
      savedAt: new Date().toISOString(),
      lyrics: {
        ...payload.lyrics,
        masterShiftMs,
        syllableAlignedBy,
        alignerVersion,
      },
    };
    await this.db.setKv(`${TRUE_SYNC_CACHE_PREFIX}${trackId}`, entry);
    return { saved: true };
  }

  public async lyricsClearCalibratedCache(trackId: string): Promise<{ cleared: boolean }> {
    await this.ensureReady();
    if (!trackId) return { cleared: false };
    await this.db.setKv(`${TRUE_SYNC_CACHE_PREFIX}${trackId}`, null);
    return { cleared: true };
  }

  public async lyricsSearchOnlineAndSave(trackId: string, query?: string) {
    await this.ensureReady();
    const track = await this.db.getTrackById(trackId);
    if (!track) return { saved: false, lyrics: null, message: '未找到对应曲目' };
    if (this.gatewayBaseUrl) {
      try {
        const res = await fetch(`${this.gatewayBaseUrl}/api/lyrics/search`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: query || track.title, artist: track.artist, durationSec: Math.round(track.durationMs / 1000) }),
        });
        if (res.ok) {
          const data = (await res.json()) as { rawLyrics?: string; source?: string };
          if (data.rawLyrics) {
            const parsed = autoParseLyrics(data.rawLyrics);
            parsed.sourceLabel = data.source || '网关联网匹配';
            await this.lyricsClearCalibratedCache(trackId);
            await this.db.saveCachedLyrics(trackId, parsed);
            return { saved: true, lyrics: parsed, message: '已通过伴生网关匹配并缓存歌词' };
          }
        }
      } catch {
        // fall through
      }
    }
    return {
      saved: false,
      lyrics: await this.lyricsLoadForTrack(trackId),
      message: '纯静态网页模式受跨域限制无法直连外部词库；请随音频同目录导入 .lrc/.ttml 或配置可选自托管网关。',
    };
  }

  public async lyricsTranslateTrack(trackId: string, options?: { force?: boolean }) {
    await this.ensureReady();
    const existing = await this.lyricsLoadForTrack(trackId);
    if (!existing || existing.lines.length === 0) {
      return { translated: false, lyrics: existing, source: 'none', count: 0, message: '当前歌曲暂无可翻译歌词' };
    }
    if (!options?.force && existing.lines.some((l) => Boolean(l.translation?.trim()))) {
      return { translated: true, lyrics: existing, source: 'cache', count: existing.lines.length, cached: true, message: '已加载现有双语译文' };
    }
    if (this.gatewayBaseUrl) {
      try {
        const res = await fetch(`${this.gatewayBaseUrl}/api/lyrics/translate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lines: existing.lines.map((l) => l.text) }),
        });
        if (res.ok) {
          const data = (await res.json()) as { translations?: string[]; source?: string };
          if (Array.isArray(data.translations)) {
            let count = 0;
            const merged: ParsedLyrics = {
              ...existing,
              lines: existing.lines.map((l, idx) => {
                const tr = data.translations?.[idx]?.trim();
                if (tr) count += 1;
                return tr ? { ...l, translation: tr } : l;
              }),
            };
            await this.db.saveCachedLyrics(trackId, merged);
            return { translated: count > 0, lyrics: merged, source: data.source || 'gateway', count, message: `已通过伴生网关翻译 ${count} 句歌词` };
          }
        }
      } catch {
        // fall through
      }
    }
    return {
      translated: false,
      lyrics: existing,
      source: 'web_static',
      count: 0,
      message: '纯静态网页模式受 CORS 限制；配置可选伴生网关或导入双语 LRC 即可启用翻译。',
    };
  }

  public async lyricsGetTrackPrefs(trackId: string): Promise<TrackLyricPrefs | null> {
    await this.ensureReady();
    return this.db.getLyricPrefs(trackId);
  }

  public async lyricsSaveTrackPrefs(trackId: string, patch: { offsetMs?: number; preferredSource?: string | null }) {
    await this.ensureReady();
    return this.db.saveLyricPrefs(trackId, patch);
  }

  // ---- AI Mood Themes & AI Copilot ----

  public async themeGetForTrack(trackId: string): Promise<TrackMoodTheme | null> {
    await this.ensureReady();
    return this.db.getTrackTheme(trackId);
  }

  public async themeGenerateForTrack(
    trackId: string,
    options?: { force?: boolean; fallbackAccent?: string | null }
  ): Promise<TrackMoodTheme | null> {
    await this.ensureReady();
    if (!options?.force) {
      const existing = await this.db.getTrackTheme(trackId);
      if (existing) return existing;
    }
    const track = await this.db.getTrackById(trackId);
    if (!track) return null;
    const [settings, lyrics, apiKey] = await Promise.all([
      this.db.getSettings(),
      this.lyricsLoadForTrack(trackId),
      this.db.getKv<string>('ai_api_key'),
    ]);
    const theme = await generateTrackMoodTheme({
      track,
      lyricSample: lyrics?.lines.slice(0, 12).map((l) => l.text).join('\n') ?? '',
      config: settings.ai,
      apiKey,
      fallbackAccentHex: options?.fallbackAccent ?? settings.visual.themeAccent,
    });
    await this.db.saveTrackTheme(theme);
    return theme;
  }

  public async wallpaperEngineScan(_customRoot?: string): Promise<{ rootPath: string | null; items: WallpaperEngineItem[] }> {
    return { rootPath: null, items: [] };
  }

  // ---- Providers (Web Static -> Navidrome only; Web Gateway -> Full 4 platforms) ----

  public async providerGetAccounts(): Promise<ProviderAccountStatus[]> {
    await this.ensureReady();
    if (this.gatewayBaseUrl) {
      try {
        const res = await fetch(`${this.gatewayBaseUrl}/api/providers/accounts`, { credentials: 'include' });
        if (res.ok) return (await res.json()) as ProviderAccountStatus[];
      } catch {
        // fallback below
      }
    }
    const navStatus = await this.navidromeGetStatus();
    const staticNote = '纯静态网页模式受 CORS 限制，配置可选伴生网关或使用 Windows 桌面版即可扫码登录';
    return [
      { provider: 'netease', loggedIn: false, accountEpoch: 0, userId: null, nickname: null, avatarUrl: null, isVip: false, vipLevel: 0, vipLabel: null, expiresAt: null, lastCheckedAt: null, lastError: null, desktopCapabilityNote: staticNote },
      { provider: 'kugou', loggedIn: false, accountEpoch: 0, userId: null, nickname: null, avatarUrl: null, isVip: false, vipLevel: 0, vipLabel: null, expiresAt: null, lastCheckedAt: null, lastError: null, desktopCapabilityNote: staticNote },
      { provider: 'qq', loggedIn: false, accountEpoch: 0, userId: null, nickname: null, avatarUrl: null, isVip: false, vipLevel: 0, vipLabel: null, expiresAt: null, lastCheckedAt: null, lastError: null, desktopCapabilityNote: staticNote },
      { provider: 'qishui', loggedIn: false, accountEpoch: 0, userId: null, nickname: null, avatarUrl: null, isVip: false, vipLevel: 0, vipLabel: null, expiresAt: null, lastCheckedAt: null, lastError: null, desktopCapabilityNote: staticNote },
      {
        provider: 'navidrome',
        loggedIn: navStatus.connected,
        accountEpoch: navStatus.connected ? 1 : 0,
        userId: navStatus.connected ? navStatus.username : null,
        nickname: navStatus.connected ? navStatus.username : null,
        avatarUrl: null,
        isVip: navStatus.connected,
        vipLevel: navStatus.connected ? 1 : 0,
        vipLabel: navStatus.connected ? '私有无损 NAS' : null,
        expiresAt: null,
        lastCheckedAt: new Date().toISOString(),
        lastError: navStatus.lastError,
        desktopCapabilityNote: '支持浏览器 CORS 直连私有 Navidrome / OpenSubsonic 服务器',
      },
    ];
  }

  public async providerOpenLogin(provider: ProviderId): Promise<ProviderAccountStatus> {
    await this.ensureReady();
    if (this.gatewayBaseUrl && provider !== 'navidrome') {
      const res = await fetch(`${this.gatewayBaseUrl}/api/providers/${provider}/qr/create`, {
        method: 'POST',
        credentials: 'include',
      });
      if (res.ok) {
        const data = (await res.json()) as { loginUrl?: string; account?: ProviderAccountStatus };
        if (data.loginUrl && typeof window !== 'undefined') {
          window.open(data.loginUrl, '_blank', 'noopener,noreferrer');
        }
        if (data.account) return data.account;
      }
    }
    const accounts = await this.providerGetAccounts();
    return accounts.find((a) => a.provider === provider) ?? accounts[0];
  }

  public async providerCheckSession(provider: ProviderId): Promise<ProviderAccountStatus> {
    const accounts = await this.providerGetAccounts();
    return accounts.find((a) => a.provider === provider) ?? accounts[0];
  }

  public async providerSyncPlaylists(provider: ProviderId) {
    if (provider === 'navidrome') {
      const res = await this.navidromeSync();
      const account = await this.providerCheckSession('navidrome');
      return { playlists: res.playlists, trackCount: res.trackCount, account };
    }
    if (this.gatewayBaseUrl) {
      const res = await fetch(`${this.gatewayBaseUrl}/api/providers/${provider}/playlists`, { credentials: 'include' });
      if (res.ok) {
        const data = (await res.json()) as { playlists: Playlist[]; tracks?: Track[]; account: ProviderAccountStatus };
        const savedPlaylists: Playlist[] = [];
        for (const p of data.playlists ?? []) {
          const savedPl = await this.db.createPlaylist(p.name, p.coverOverride ?? null, {
            playlistId: p.playlistId,
            kind: 'provider_synced',
            provider,
            providerPlaylistId: p.providerPlaylistId ?? p.playlistId,
            description: p.description ?? null,
            isPrivate: p.isPrivate,
          });
          savedPlaylists.push(savedPl);
        }
        let activeTracks = 0;
        let routedToTrashTracks = 0;
        for (const t of data.tracks ?? []) {
          const saved = await this.db.upsertTrack(t);
          if (saved.deletedAt) routedToTrashTracks += 1;
          else activeTracks += 1;
        }
        this.emit('library:changed', { provider });
        return { playlists: savedPlaylists, trackCount: activeTracks, routedToTrashTracks, account: data.account };
      }
    }
    return { playlists: [], trackCount: 0, account: await this.providerCheckSession(provider) };
  }

  public async providerSearch(query: string, providers?: ProviderId[]): Promise<Track[]> {
    await this.ensureReady();
    if (Array.isArray(providers) && providers.length === 0) {
      return [];
    }
    if (this.gatewayBaseUrl) {
      try {
        const qs = new URLSearchParams({ q: query });
        if (providers?.length) qs.set('providers', providers.join(','));
        const res = await fetch(`${this.gatewayBaseUrl}/api/providers/search?${qs.toString()}`, { credentials: 'include' });
        if (res.ok) {
          const rows = (await res.json()) as Track[];
          const saved: Track[] = [];
          for (const raw of rows) {
            if (!raw?.trackId || !raw?.title) continue;
            // Cache online search hits with inLibrary=false so immediate playback, queueing & favoriting work
            saved.push(await this.db.upsertTrack(raw, { inLibrary: false }));
          }
          return saved;
        }
      } catch {
        // fallback to local + navidrome search
      }
    }
    if (Array.isArray(providers)) {
      const wantSet = new Set(providers);
      const local = await this.db.listTracks({ search: query, limit: 40 });
      return local.tracks.filter((t) => wantSet.has(t.source as ProviderId));
    }
    const local = await this.db.listTracks({ search: query, limit: 40 });
    return local.tracks;
  }

  public async providerResolveStream(
    trackId: string,
    _playbackEpoch: number
  ): Promise<ProviderStreamResolution> {
    await this.ensureReady();
    const track = await this.db.getTrackById(trackId);
    if (!track) {
      return { trackId, provider: 'navidrome', url: null, playability: 'unavailable', isTrial: false, reason: '曲目不存在' };
    }
    const provider: ProviderId =
      track.source === 'local' || track.source === 'mod' ? 'navidrome' : track.source;
    if (track.source === 'navidrome') {
      const cfg = await this.db.getNavidromeConfig();
      if (cfg && cfg.serverUrl && cfg.username && cfg.password) {
        const url = this.buildSubsonicUrl(cfg, 'stream', { id: track.nativeId, format: 'raw' });
        return { trackId, provider: 'navidrome', url, playability: 'playable', isTrial: false };
      }
    }
    if (this.gatewayBaseUrl && track.source !== 'local' && track.source !== 'mod') {
      const url = `${this.gatewayBaseUrl}/api/providers/stream?provider=${encodeURIComponent(track.source)}&id=${encodeURIComponent(track.nativeId)}`;
      return { trackId, provider, url, playability: 'playable', isTrial: false };
    }
    if (track.filePath) {
      const url = await this.toLocalMediaUrl(track.filePath);
      return { trackId, provider, url: url || null, playability: url ? 'playable' : 'missing_file', isTrial: false };
    }
    return {
      trackId,
      provider,
      url: null,
      playability: 'unavailable',
      isTrial: false,
      externalUrl: track.externalUrl ?? undefined,
      reason: '纯静态网页模式无法直连第三方流媒体，请配置伴生网关或下载 Aurune Windows 桌面版',
    };
  }

  protected async hasActiveModCapability(
    capability: 'vip_cross_source_fallback' | 'lyric_pv_export'
  ): Promise<boolean> {
    try {
      const state = await this.meloModList();
      if (state.safeMode) return false;
      return state.mods.some(
        (m) =>
          m.enabled &&
          Array.isArray(m.manifest?.capabilities) &&
          m.manifest.capabilities.includes(capability)
      );
    } catch {
      return false;
    }
  }

  public async providerGetDailyRecommendations(options?: {
    forceRefresh?: boolean;
    seed?: number;
  }): Promise<DailyRecommendationsResult> {
    await this.ensureReady();
    const dateKey = getLocalDateKey();
    const seed = normalizeDailySeed(options?.seed);
    const allTracks = (await this.db.listTracks()).tracks;
    // Use genuine play_history IDs only (zero unplayed library padding!) so scoring & rediscovery reasons are 100% accurate
    const recentTrackIds = await this.db.getRecentPlayedTrackIds(40);
    const onlineCandidates: Array<{
      track: Track;
      reasonText?: string | null;
      reasonKind?: 'provider_daily' | 'artist_discovery';
      sourceTag: string;
    }> = [];

    if (this.gatewayBaseUrl) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);
      try {
        const res = await fetch(`${this.gatewayBaseUrl}/api/providers/daily`, {
          credentials: 'include',
          signal: controller.signal,
        });
        if (res.ok) {
          const payload = (await res.json()) as {
            candidates?: Array<{
              track?: Omit<Track, 'addedAt' | 'dedupeKey'>;
              reasonText?: string | null;
              reasonKind?: 'provider_daily' | 'artist_discovery';
              sourceTag?: string;
            }>;
          };
          const ALLOWED_DAILY_SOURCES = new Set<Track['source']>(['netease', 'kugou', 'qq', 'qishui']);
          for (const c of payload.candidates ?? []) {
            const raw = c?.track;
            if (
              !raw ||
              typeof raw.trackId !== 'string' ||
              !raw.trackId.trim() ||
              raw.trackId.startsWith('mod:') ||
              raw.trackId.startsWith('local:') ||
              !ALLOWED_DAILY_SOURCES.has(raw.source) ||
              typeof raw.title !== 'string' ||
              !raw.title.trim() ||
              raw.playability === 'unavailable'
            ) {
              continue;
            }
            const safeTitle = raw.title.trim().slice(0, 300);
            const safeArtist = (String(raw.artist || '未知歌手').trim() || '未知歌手').slice(0, 300);
            const safeAlbum = (String(raw.album || '未知专辑').trim() || '未知专辑').slice(0, 300);
            const safeDur = Number.isFinite(Number(raw.durationMs)) ? Math.max(0, Math.round(Number(raw.durationMs))) : 0;
            const safeCover =
              typeof raw.coverCacheKey === 'string' && /^https?:\/\//i.test(raw.coverCacheKey.trim())
                ? raw.coverCacheKey.trim().slice(0, 2048)
                : null;
            const safeExternalUrl =
              typeof raw.externalUrl === 'string' && /^https?:\/\//i.test(raw.externalUrl.trim())
                ? raw.externalUrl.trim().slice(0, 2048)
                : null;
            const safeLyricRef =
              typeof raw.lyricRef === 'string' && /^provider:[a-z]+:/i.test(raw.lyricRef.trim())
                ? raw.lyricRef.trim().slice(0, 512)
                : null;
            const candidateTrack: Track = {
                trackId: raw.trackId.trim().slice(0, 256),
                source: raw.source,
                nativeId: String(raw.nativeId || raw.trackId).slice(0, 256),
                filePath: null,
                contentFingerprint: null,
                title: safeTitle,
                artist: safeArtist,
                album: safeAlbum,
                discNumber: Number.isFinite(Number(raw.discNumber)) ? Math.max(1, Math.floor(Number(raw.discNumber))) : 1,
                trackNumber: Number.isFinite(Number(raw.trackNumber)) ? Math.max(0, Math.floor(Number(raw.trackNumber))) : 0,
                durationMs: safeDur,
                audioSpec: raw.audioSpec ?? { codec: 'ONLINE', lossless: false },
                coverCacheKey: safeCover,
                lyricRef: safeLyricRef,
                playability: raw.playability === 'vip_required' || raw.playability === 'trial_only' ? raw.playability : 'playable',
                playabilityReason: typeof raw.playabilityReason === 'string' ? raw.playabilityReason.slice(0, 240) : null,
                externalUrl: safeExternalUrl,
                isFavorite: false,
                deletedAt: null,
                folderPath: null,
                providerMeta: raw.providerMeta ?? null,
                addedAt: new Date().toISOString(),
                dedupeKey: buildDedupeKey(safeTitle, safeArtist, safeDur),
              };
            if (this.db.hasTrackTombstoneSync(candidateTrack)) continue;
            const saved = await this.db.upsertTrack(candidateTrack, { inLibrary: false });
            if (saved.deletedAt || saved.playability === 'unavailable') continue;
            onlineCandidates.push({
              track: saved,
              reasonText: typeof c.reasonText === 'string' ? c.reasonText : null,
              reasonKind: c.reasonKind === 'artist_discovery' ? 'artist_discovery' : 'provider_daily',
              sourceTag: typeof c.sourceTag === 'string' && c.sourceTag.trim() ? c.sourceTag.trim().slice(0, 32) : raw.source,
            });
          }
        }
      } catch {
        // Offline or unreachable gateway falls back cleanly to 100% local library curation
      } finally {
        clearTimeout(timer);
      }
    }

    const built = buildHybridDailyRecommendations({
      dateKey,
      seed,
      onlineCandidates,
      libraryTracks: allTracks,
      recentTrackIds,
      limit: 20,
    });
    if (onlineCandidates.length > 0) {
      await this.db.pruneStaleEphemeralTracks(
        built.items.map((item) => item.track.trackId),
        120
      );
    }
    return built;
  }

  public async providerFindPlayableAlternatives(trackId: string): Promise<PlayableAlternativesResult> {
    await this.ensureReady();
    const track = await this.db.getTrackById(trackId);
    const fallbackTrack: Track = track ?? {
      trackId,
      source: 'local',
      nativeId: trackId,
      filePath: null,
      contentFingerprint: null,
      dedupeKey: '',
      title: '未知曲目',
      artist: 'Aurune',
      album: '',
      discNumber: 1,
      trackNumber: 1,
      durationMs: 0,
      audioSpec: { codec: 'AUDIO', lossless: false },
      coverCacheKey: null,
      lyricRef: null,
      playability: 'unavailable',
      isFavorite: false,
      addedAt: new Date().toISOString(),
    };
    const sourceLabelMap: Record<string, string> = {
      local: '本地曲库',
      navidrome: 'Navidrome NAS',
      netease: '网易云音乐',
      qq: 'QQ 音乐',
      kugou: '酷狗音乐',
      qishui: '汽水音乐',
    };
    const sourceProviderName = sourceLabelMap[fallbackTrack.source] || fallbackTrack.source;
    const vipModEnabled = await this.hasActiveModCapability('vip_cross_source_fallback');
    if (!vipModEnabled) {
      return {
        sourceTrack: fallbackTrack,
        sourceProviderName,
        searchedSources: [],
        candidates: [],
      };
    }

    const searchedSources: string[] = ['本地曲库'];
    const candidates: PlayableAlternativeCandidate[] = [];
    if (track) {
      const [{ tracks: allTracks }, navCfg] = await Promise.all([
        this.db.listTracks(),
        this.db.getNavidromeConfig(),
      ]);
      const navReady = Boolean(navCfg?.serverUrl && navCfg?.username && navCfg?.password);
      const hasNavidrome = navReady && allTracks.some((t) => t.source === 'navidrome' && !t.deletedAt);
      if (hasNavidrome) searchedSources.push('Navidrome NAS');

      const normTitle = (s: string) =>
        String(s || '')
          .toLowerCase()
          .replace(/[\(\[（【][^)\]）】]{1,24}[\)\]）】]/g, '')
          .replace(/[-–—·•_.,!?'":;~`\s]+/g, '')
          .trim();
      const flavorRe =
        /\b(?:live|remix|dj|cover|acoustic|demo|instrumental|karaoke|sped\s*up|slowed|0\.\d+x|1\.\d+x)\b|现场|翻唱|伴奏|纯音乐|电音|降调|升调|钢琴版|女生版|男生版|国语版|粤语版/i;
      const srcMergeKey = buildCrossPlatformMergeKey(track);
      const srcTitle = normTitle(track.title);
      const srcFlavor = flavorRe.test(track.title);
      const srcArtists = String(track.artist || '')
        .toLowerCase()
        .split(/[/,&、，·\s]+/)
        .map((x) => x.trim())
        .filter((x) => x.length >= 2 && x !== '未知歌手' && x !== 'unknown');

      for (const cand of allTracks) {
        if (cand.trackId === track.trackId || cand.deletedAt || cand.playability !== 'playable') continue;
        if (cand.source !== 'local' && !(navReady && cand.source === 'navidrome')) continue;
        if (cand.source === 'local' && !cand.filePath) continue;

        const candTitle = normTitle(cand.title);
        if (!srcTitle || !candTitle) continue;
        const candFlavor = flavorRe.test(cand.title);
        const flavorMismatch = srcFlavor !== candFlavor;
        const durationOk =
          !track.durationMs ||
          !cand.durationMs ||
          Math.abs(track.durationMs - cand.durationMs) <= 12_000;

        let matchScore = 0;
        let matchKind: PlayableAlternativeCandidate['matchKind'] = 'similar_version';
        if (buildCrossPlatformMergeKey(cand) === srcMergeKey && !flavorMismatch && durationOk) {
          matchScore = 100;
          matchKind = cand.source === 'local' ? 'exact_local' : 'exact_vip';
        } else if (candTitle === srcTitle) {
          const candArtistLow = String(cand.artist || '').toLowerCase();
          const artistOverlap = srcArtists.some((tok) => candArtistLow.includes(tok));
          if (artistOverlap && !flavorMismatch && durationOk) {
            matchScore = 96;
            matchKind = cand.source === 'local' ? 'exact_local' : 'exact_vip';
          } else if (artistOverlap) {
            matchScore = 86;
            matchKind = 'similar_version';
          }
        }

        if (matchScore < 60) continue;
        const isLocal = cand.source === 'local';
        const isLossless = Boolean(cand.audioSpec?.lossless);
        candidates.push({
          track: cand,
          providerId: isLocal ? 'local' : 'navidrome',
          providerName: isLocal ? '本地曲库' : 'Navidrome NAS',
          matchKind,
          matchScore,
          badgeText: isLocal
            ? isLossless
              ? '本地无损完整版'
              : '本地完整版'
            : 'NAS 私有曲库完整版',
          reason: isLocal
            ? `本机曲库可播完整音频 (${cand.audioSpec?.codec || 'LOCAL'})`
            : `私有 Navidrome 曲库完整音源 (${cand.audioSpec?.codec || 'NAS'})`,
          streamUrl: isLocal ? `local-priority://${cand.trackId}` : cand.externalUrl || `navidrome://${cand.nativeId}`,
          isVipSource: !isLocal,
          audioSpec: cand.audioSpec,
        });
      }

      candidates.sort((a, b) => {
        if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
        const aScore = (a.providerId === 'local' ? 10 : 5) + (a.audioSpec?.lossless ? 4 : 0);
        const bScore = (b.providerId === 'local' ? 10 : 5) + (b.audioSpec?.lossless ? 4 : 0);
        return bScore - aScore;
      });
    }

    return {
      sourceTrack: fallbackTrack,
      sourceProviderName,
      searchedSources,
      candidates: candidates.slice(0, 8),
    };
  }

  public async providerLogout(provider: ProviderId) {
    await this.ensureReady();
    if (provider === 'navidrome') {
      const r = await this.navidromeDisconnect();
      return { accountEpoch: Date.now(), ...r };
    }
    const purged = await this.db.purgeTracksBySource(provider);
    return { accountEpoch: Date.now(), ...purged };
  }

  // ---- AI Copilot 3.0 ----

  public async aiSetApiKey(apiKey: string) {
    await this.ensureReady();
    const trimmed = apiKey.trim();
    if (trimmed) await this.db.setKv('ai_api_key', trimmed);
    else await this.db.deleteKv('ai_api_key');
    await this.db.updateSettings({ ai: { ...(await this.db.getSettings()).ai, hasApiKey: Boolean(trimmed) } });
    return { saved: true, hasApiKey: Boolean(trimmed) };
  }

  public async aiClearApiKey(): Promise<void> {
    await this.aiSetApiKey('');
  }

  public async aiUpdateConfig(patch: Partial<AiSettings>): Promise<AiSettings> {
    await this.ensureReady();
    const cur = await this.db.getSettings();
    const nextAi: AiSettings = { ...cur.ai, ...patch };
    await this.db.updateSettings({ ai: nextAi });
    return nextAi;
  }

  public async aiRequestProposal(prompt: string, currentTrackId: string | null, queueEpoch: number): Promise<AiProposal> {
    await this.ensureReady();
    const [settings, apiKey] = await Promise.all([this.db.getSettings(), this.db.getKv<string>('ai_api_key')]);
    return this.aiDj.createProposal({
      prompt,
      currentTrackId,
      expectedQueueEpoch: queueEpoch,
      config: settings.ai,
      apiKey,
      verifyLocalDisk: false,
    });
  }

  public async aiApplyProposal(proposalId: string, selectedTrackIds: string[], expectedQueueEpoch: number) {
    await this.ensureReady();
    const res = this.aiDj.applyProposal(proposalId, selectedTrackIds, expectedQueueEpoch);
    this.emit('queue:changed', res.queue);
    return res;
  }

  public async aiUndoProposal(proposalId: string) {
    await this.ensureReady();
    const res = this.aiDj.undoProposal(proposalId);
    this.emit('queue:changed', res.queue);
    return res;
  }

  public async aiInvalidateProposals(newQueueEpoch: number): Promise<void> {
    this.aiDj.invalidateProposalsForEpoch(newQueueEpoch);
  }

  // ---- Sleep Timer ----

  public async sleepTimerSet(config: { mode: SleepTimerState['mode']; minutes?: number; fadeOutSec?: number }) {
    if (this.sleepTimerHandle) {
      clearTimeout(this.sleepTimerHandle);
      this.sleepTimerHandle = null;
    }
    const fadeOutSec = config.fadeOutSec ?? 10;
    if (config.mode === 'off') {
      this.sleepTimerState = { active: false, mode: 'off', endsAtMs: null, fadeOutSec, fading: false };
    } else if (config.mode === 'minutes') {
      const mins = Math.max(1, config.minutes ?? 30);
      const endsAtMs = Date.now() + mins * 60_000;
      this.sleepTimerState = { active: true, mode: 'minutes', endsAtMs, fadeOutSec, fading: false };
      const fadeWait = Math.max(0, endsAtMs - Date.now() - fadeOutSec * 1000);
      this.sleepTimerHandle = setTimeout(() => {
        this.sleepTimerState = { ...this.sleepTimerState, fading: true };
        this.emit('sleepTimer:fadeNow', { fadeOutSec });
        this.emit('sleepTimer:changed', this.sleepTimerState);
      }, fadeWait);
    } else {
      this.sleepTimerState = { active: true, mode: config.mode, endsAtMs: null, fadeOutSec, fading: false };
    }
    this.emit('sleepTimer:changed', this.sleepTimerState);
    return this.sleepTimerState;
  }

  public async sleepTimerGet(): Promise<SleepTimerState> {
    return { ...this.sleepTimerState };
  }

  // ---- Analysis & Hi-Fi (Web OfflineAudioContext) ----

  public async analysisGetBeatGrid(trackId: string): Promise<TrackBeatGrid | null> {
    await this.ensureReady();
    return this.db.getBeatGridSync(trackId);
  }

  public async analysisRequestTrack(
    trackId: string,
    options?: { force?: boolean }
  ): Promise<TrackBeatGrid | null> {
    await this.ensureReady();
    const t = await this.db.getTrackById(trackId);
    if (!t) return null;
    const grid = await this.analyzer.requestBeatGrid(t, Boolean(options?.force));
    if (grid) this.emit('analysis:beatGridReady', grid);
    return grid;
  }

  public async analysisGetStatus(): Promise<AudioAnalysisRuntimeStatus> {
    return {
      ffmpegPath: null,
      ffmpegVersion: null,
      hasRubberband: false,
      workerActive: false,
      rssMb: 0,
      queuedJobs: 0,
      models: [],
    };
  }

  public async analysisSetFfmpegPath(_ffmpegPath: string) {
    return this.analysisGetStatus();
  }

  public async analysisVerifyOrInstallModel(_modelId: OnnxModelStatus['id']) {
    return { ok: false, message: '网页端使用纯 WebAudio + 纯 TS 频谱通量零延迟引擎', status: await this.analysisGetStatus() };
  }

  public async analysisRemoveModel(_modelId: OnnxModelStatus['id']) {
    return this.analysisGetStatus();
  }

  public async analysisRenderPitchShift(_trackId: string, _semitones: number) {
    return { ok: true, method: 'webaudio_fallback' as const, message: '网页端已自动启用纯 WebAudio 实时变调' };
  }

  public async hifiGetStatus(): Promise<HiFiRuntimeStatus> {
    return { available: false, active: false, mpvPath: null, mpvVersion: null, exclusiveActive: false, lastError: null };
  }

  public async hifiProbeMpv(_customPath?: string) {
    return this.hifiGetStatus();
  }

  public async hifiLoadAndPlay(_trackId: string, _startSec?: number) {
    return this.hifiGetStatus();
  }

  public async hifiCommand(_command: 'play' | 'pause' | 'seek' | 'stop' | 'fadeOut', _value?: number) {
    return this.hifiGetStatus();
  }

  // ---- Wallpaper (Web Fullscreen + WakeLock), Video Export (Channel A Fast MP4/WebM), Stage Gateway ----

  public async wallpaperGetDisplays(): Promise<DisplayTopologyInfo[]> {
    return [];
  }

  public async wallpaperGetStatus(): Promise<WallpaperRuntimeStatus> {
    const fs = typeof document !== 'undefined' && Boolean(document.fullscreenElement);
    return {
      supported: false,
      koffiLoaded: false,
      koffiVersion: null,
      active: fs,
      occluded: false,
      architecture: 'unavailable',
      targetDisplayId: null,
      workerWHwnd: null,
      explorerReattachCount: 0,
      lastError: null,
    };
  }

  public async wallpaperEnable(): Promise<WallpaperRuntimeStatus> {
    await this.windowControl('fullscreen');
    return this.wallpaperGetStatus();
  }

  public async wallpaperDisable(): Promise<WallpaperRuntimeStatus> {
    await this.windowControl('unmaximize');
    return this.wallpaperGetStatus();
  }

  public async videoExportGetCapabilities(): Promise<VideoExportCapabilities> {
    return {
      ffmpegAvailable: false,
      ffmpegPath: null,
      ffmpegVersion: null,
      hasRawvideo: false,
      hasH264Nvenc: false,
      hasHevcNvenc: false,
      hasLibx264: false,
      hasProresAlpha: false,
      hasVp9Alpha: false,
    };
  }

  public async videoExportStart(_request: VideoExportRequest): Promise<VideoExportResult> {
    return {
      ok: false,
      jobId: 'web_no_ffmpeg',
      error: '浏览器网页端不支持通道 B 本地 FFmpeg 管线，请使用「通道 A 极速 MP4 / 透明 WebM 浏览器原生导出」或下载 Windows 桌面版',
    };
  }

  public async videoExportCancel() {
    return { cancelled: true };
  }

  public async videoExportSaveFastMp4(params: {
    bytes: Uint8Array;
    durationSec: number;
    defaultFileName: string;
  }): Promise<VideoExportResult> {
    const pvModEnabled = await this.hasActiveModCapability('lyric_pv_export');
    if (!pvModEnabled) {
      return {
        ok: false,
        jobId: 'mod_disabled',
        error: '动态歌词 PV 导出属于外置 Mod 扩展，请在「设置 -> Aurune 开放 Mod 插件中心」导入并启用对应插件。',
      };
    }
    const isWebm = params.defaultFileName.toLowerCase().endsWith('.webm');
    let outBytes = params.bytes instanceof Uint8Array ? params.bytes : new Uint8Array(params.bytes);
    let finalDur = params.durationSec;

    if (!isWebm) {
      try {
        const patched = patchMp4Duration(outBytes, params.durationSec);
        outBytes = patched.bytes;
        if (patched.mvhdDurationSec) finalDur = patched.mvhdDurationSec;
      } catch {
        // fallback to original bytes if container differs
      }
    }

    const blob = new Blob([outBytes as BlobPart], { type: isWebm ? 'video/webm' : 'video/mp4' });
    const fileName = params.defaultFileName || `Aurune-PV.${isWebm ? 'webm' : 'mp4'}`;
    const saved = triggerBrowserDownload(blob, fileName);
    return {
      ok: saved,
      jobId: `web_fast_${Date.now().toString(36)}`,
      outputPath: saved ? fileName : undefined,
      encoderUsed: isWebm ? 'browser-vp9-webm' : 'browser-fast-mp4+mvhd-fix',
      durationSec: finalDur,
      hasAlpha: isWebm,
      error: saved ? undefined : '浏览器下载触发失败',
    };
  }

  public async stageGatewayGetStatus(): Promise<StageGatewayStatus> {
    return {
      running: false,
      port: 19735,
      bindHost: '127.0.0.1',
      allowLanRemote: false,
      pairingCode: '',
      authToken: '',
      obsUrl: '',
      obsTransparentUrl: '',
      remoteLocalUrl: '',
      remoteLanUrl: null,
      lanIp: null,
      qrDataUrl: null,
      obsClientCount: 0,
      remoteClientCount: 0,
      lastError: null,
    };
  }

  public async stageGatewayConfigure(_patch: Partial<StageGatewaySettings>) {
    return this.stageGatewayGetStatus();
  }

  public stageGatewayPublishState(_state: StageLiveStatePayload): void {
    // Desktop local WebSocket server only
  }

  public async stageGatewayRotateCode() {
    return this.stageGatewayGetStatus();
  }

  // ---- Navidrome (CORS-Direct Browser Subsonic v1.16.1), Diagnostics, Notes, Wrapped, Batch Enrich, Sync, MeloMod ----

  private buildSubsonicUrl(cfg: NavidromeServerConfig, endpoint: string, extra?: Record<string, string>): string {
    const base = cfg.serverUrl.trim().replace(/\/+$/, '');
    const salt = 'aurune24';
    const token = md5Hex(`${cfg.password ?? ''}${salt}`);
    const qs = new URLSearchParams({
      u: cfg.username,
      t: token,
      s: salt,
      v: '1.16.1',
      c: 'AuruneWeb',
      f: 'json',
      ...(extra ?? {}),
    });
    return `${base}/rest/${endpoint}.view?${qs.toString()}`;
  }

  public async navidromeGetStatus(): Promise<NavidromeConnectionStatus> {
    await this.ensureReady();
    const cfg = await this.db.getNavidromeConfig();
    if (!cfg || !cfg.serverUrl) {
      return {
        configured: false,
        connected: false,
        serverUrl: '',
        username: '',
        serverName: 'Navidrome NAS',
        serverVersion: null,
        openSubsonic: false,
        extensions: [],
        lastError: null,
      };
    }
    return {
      configured: true,
      connected: true,
      serverUrl: cfg.serverUrl,
      username: cfg.username,
      serverName: cfg.serverName || 'Navidrome NAS',
      serverVersion: 'OpenSubsonic',
      openSubsonic: true,
      extensions: [],
      lastError: null,
    };
  }

  public async navidromeConfigure(config: NavidromeServerConfig): Promise<NavidromeConnectionStatus> {
    await this.ensureReady();
    const cleanedUrl = config.serverUrl.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(cleanedUrl)) {
      return {
        configured: false,
        connected: false,
        serverUrl: cleanedUrl,
        username: config.username,
        serverName: config.serverName || 'Navidrome NAS',
        serverVersion: null,
        openSubsonic: false,
        extensions: [],
        lastError: 'NAS 地址必须以 http:// 或 https:// 开头',
      };
    }
    const normalized: NavidromeServerConfig = { ...config, serverUrl: cleanedUrl };
    try {
      const res = await fetch(this.buildSubsonicUrl(normalized, 'ping'));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { 'subsonic-response'?: { status?: string; serverVersion?: string; openSubsonic?: boolean; error?: { message?: string } } };
      const sr = json['subsonic-response'];
      if (sr?.status !== 'ok') {
        throw new Error(sr?.error?.message || 'Subsonic 认证失败');
      }
      await this.db.saveNavidromeConfig(normalized);
      return {
        configured: true,
        connected: true,
        serverUrl: cleanedUrl,
        username: normalized.username,
        serverName: normalized.serverName || 'Navidrome NAS',
        serverVersion: sr.serverVersion || '1.16.1',
        openSubsonic: Boolean(sr.openSubsonic),
        extensions: [],
        lastError: null,
      };
    } catch (err) {
      return {
        configured: true,
        connected: false,
        serverUrl: cleanedUrl,
        username: normalized.username,
        serverName: normalized.serverName || 'Navidrome NAS',
        serverVersion: null,
        openSubsonic: false,
        extensions: [],
        lastError: `连接失败（请确认 Navidrome 已开启 CORS 允许当前站点）：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  public async navidromeSync() {
    await this.ensureReady();
    const cfg = await this.db.getNavidromeConfig();
    const status = await this.navidromeGetStatus();
    if (!cfg || !cfg.serverUrl) {
      return { playlists: [], trackCount: 0, status };
    }
    let trackCount = 0;
    const syncedPlaylists: Playlist[] = [];
    try {
      const res = await fetch(this.buildSubsonicUrl(cfg, 'getPlaylists'));
      if (res.ok) {
        const data = (await res.json()) as {
          'subsonic-response'?: { playlists?: { playlist?: Array<{ id: string; name: string; songCount?: number }> } };
        };
        const rawPls = data['subsonic-response']?.playlists?.playlist ?? [];
        for (const rpl of rawPls) {
          const pl = await this.db.createPlaylist(rpl.name, null, {
            playlistId: `nav_pl_${rpl.id}`,
            kind: 'provider_synced',
            provider: 'navidrome',
            providerPlaylistId: rpl.id,
          });
          syncedPlaylists.push(pl);
          const detailRes = await fetch(this.buildSubsonicUrl(cfg, 'getPlaylist', { id: rpl.id }));
          if (!detailRes.ok) continue;
          const detail = (await detailRes.json()) as {
            'subsonic-response'?: {
              playlist?: {
                entry?: Array<{
                  id: string;
                  title?: string;
                  artist?: string;
                  album?: string;
                  duration?: number;
                  suffix?: string;
                  bitRate?: number;
                  coverArt?: string;
                }>;
              };
            };
          };
          const entries = detail['subsonic-response']?.playlist?.entry ?? [];
          const ids: string[] = [];
          for (const s of entries) {
            const trackId = `nav_${s.id}`;
            const title = s.title || '未知曲目';
            const artist = s.artist || 'Navidrome';
            const durationMs = Math.round((s.duration ?? 0) * 1000);
            const coverCacheKey = s.coverArt ? this.buildSubsonicUrl(cfg, 'getCoverArt', { id: s.coverArt, size: '512' }) : null;
            await this.db.upsertTrack({
              trackId,
              source: 'navidrome',
              nativeId: s.id,
              filePath: null,
              contentFingerprint: null,
              dedupeKey: buildDedupeKey(title, artist, durationMs),
              title,
              artist,
              album: s.album || 'Navidrome NAS',
              discNumber: 1,
              trackNumber: 1,
              durationMs,
              audioSpec: {
                codec: (s.suffix || 'FLAC').toUpperCase(),
                bitrate: s.bitRate ? s.bitRate * 1000 : undefined,
                lossless: /^(flac|wav|alac|aiff)$/i.test(s.suffix || ''),
              },
              coverCacheKey,
              lyricRef: null,
              playability: 'playable',
              isFavorite: false,
              addedAt: new Date().toISOString(),
            });
            ids.push(trackId);
            trackCount += 1;
          }
          if (ids.length > 0) await this.db.addTracksToPlaylist(pl.playlistId, ids);
        }
      }
      this.emit('library:changed', { source: 'navidrome', trackCount });
    } catch {
      // ignore network error
    }
    return { playlists: syncedPlaylists, trackCount, status: await this.navidromeGetStatus() };
  }

  public async navidromeDisconnect() {
    await this.ensureReady();
    await this.db.saveNavidromeConfig(null);
    const purged = await this.db.purgeTracksBySource('navidrome');
    this.emit('library:changed', { source: 'navidrome', purged });
    return purged;
  }

  public async providerRunDiagnostics(): Promise<ProviderDiagnosticReport> {
    await this.ensureReady();
    const accounts = await this.providerGetAccounts();
    const labelMap: Record<ProviderId, string> = {
      netease: '网易云音乐',
      kugou: '酷狗音乐',
      qq: 'QQ 音乐',
      qishui: '汽水音乐',
      navidrome: 'Navidrome NAS',
    };
    const entries = accounts.map((a) => ({
      provider: a.provider,
      displayName: labelMap[a.provider] ?? a.provider,
      registered: a.provider === 'navidrome' || Boolean(this.gatewayBaseUrl),
      loggedIn: a.loggedIn,
      isVip: a.isVip,
      vipLabel: a.vipLabel,
      reachable: a.loggedIn || Boolean(this.gatewayBaseUrl),
      latencyMs: null,
      cooldownActive: false,
      note:
        a.provider === 'navidrome'
          ? a.loggedIn
            ? 'CORS 直连正常'
            : '未配置 Navidrome NAS'
          : this.gatewayBaseUrl
            ? '经伴生网关代理'
            : '纯静态网页模式（需配置可选伴生网关或使用 Windows 桌面版）',
    }));
    return {
      generatedAt: new Date().toISOString(),
      appVersion: APP_VERSION,
      redacted: true,
      entries,
      summaryText: `# Aurune ${APP_VERSION} 网页端连通性自检报告\n模式：${this.gatewayBaseUrl ? '伴生网关模式' : '纯静态 PWA 模式'}`,
    };
  }

  public async providerGetCooldowns(): Promise<ProviderCooldownStatus[]> {
    return [];
  }

  public async audioTranscodeFallback(_trackId: string): Promise<TranscodeFallbackResult> {
    return { ok: false, error: '浏览器端不支持本地 FFmpeg 转码，请导入浏览器原生支持的 FLAC/WAV/MP3/M4A/OGG/OPUS 音频' };
  }

  // ---- Song Notes & Harbor Wrapped ----

  public async notesList(trackId?: string): Promise<SongNote[]> {
    await this.ensureReady();
    return this.db.listSongNotes(trackId);
  }

  public async notesAdd(params: {
    trackId: string;
    timestampSec: number;
    lyricExcerpt: string;
    content: string;
    moodTag?: string | null;
  }) {
    await this.ensureReady();
    return this.db.addSongNote(params);
  }

  public async notesUpdate(noteId: string, patch: { content?: string; moodTag?: string | null }) {
    await this.ensureReady();
    return this.db.updateSongNote(noteId, patch);
  }

  public async notesDelete(noteId: string): Promise<void> {
    await this.ensureReady();
    await this.db.deleteSongNote(noteId);
  }

  public async notesExportMarkdown(trackId?: string) {
    await this.ensureReady();
    const markdown = await this.db.exportSongNotesMarkdown(trackId);
    const fileName = `Aurune-听歌日记-${new Date().toISOString().slice(0, 10)}.md`;
    const saved = triggerBrowserDownload(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }), fileName);
    return { saved, filePath: saved ? fileName : undefined, markdown };
  }

  public async wrappedGetSummary(period: WrappedPeriod): Promise<HarborWrappedSummary> {
    await this.ensureReady();
    return this.db.getHarborWrappedSummary(period);
  }

  // ---- Batch Enrich ----

  public async batchEnrichPreview(): Promise<BatchEnrichPreview> {
    await this.ensureReady();
    const locals = this.db.getAllTracksSync().filter((t) => t.source === 'local');
    return {
      totalLocalTracks: locals.length,
      missingCovers: locals.filter((t) => !t.coverCacheKey).length,
      missingLyrics: locals.filter((t) => !t.lyricRef).length,
      missingBeatGrid: locals.filter((t) => !this.db.getBeatGridSync(t.trackId)).length,
    };
  }

  public async batchEnrichStart(options: BatchEnrichOptions): Promise<BatchEnrichProgress> {
    await this.ensureReady();
    const jobId = `web_enrich_${Date.now().toString(36)}`;
    this.batchEnrichCancelled = false;
    this.batchEnrichRunning = true;

    const locals = this.db
      .getAllTracksSync()
      .filter((t) => t.source === 'local')
      .slice(0, options.maxTracks ?? 200);
    let processed = 0;
    let beatsFilled = 0;
    let lyricsFilled = 0;

    for (const t of locals) {
      if (this.batchEnrichCancelled) break;
      processed += 1;
      if (options.fillAcousticAndBeat && !this.db.getBeatGridSync(t.trackId)) {
        const g = await this.analyzer.requestBeatGrid(t, false);
        if (g) beatsFilled += 1;
      }
      if (options.fillLyrics && !t.lyricRef && this.gatewayBaseUrl) {
        const r = await this.lyricsSearchOnlineAndSave(t.trackId);
        if (r.saved) lyricsFilled += 1;
      }
      this.emit('library:enrichProgress', {
        jobId,
        running: true,
        cancelled: false,
        done: false,
        processed,
        total: locals.length,
        coversFilled: 0,
        lyricsFilled,
        beatsFilled,
        currentTrackTitle: t.title,
      });
    }

    this.batchEnrichRunning = false;
    const finalProg: BatchEnrichProgress = {
      jobId,
      running: false,
      cancelled: this.batchEnrichCancelled,
      done: true,
      processed,
      total: locals.length,
      coversFilled: 0,
      lyricsFilled,
      beatsFilled,
      message: `网页端批量洗库完成：分析节拍/调性 ${beatsFilled} 首`,
    };
    this.emit('library:enrichProgress', finalProg);
    return finalProg;
  }

  public async batchEnrichCancel() {
    this.batchEnrichCancelled = true;
    return { cancelled: this.batchEnrichRunning };
  }

  // ---- 256-Bucket Merkle Cloud Sync ----

  public async syncGetStatus(): Promise<SyncStatus> {
    await this.ensureReady();
    const settings = await this.db.getSettings();
    const token = await this.db.getKv<string>('sync_token');
    const lastSyncedAt = await this.db.getKv<string>('sync_last_at');
    const lastResult = await this.db.getKv<string>('sync_last_result');
    const records = await this.buildNoteSyncRecords();
    const localBucketDigest = computeRootDigest(computeSyncBuckets(records));
    const e2eePass = await this.db.getKv<string>('sync_e2ee_passphrase');
    return {
      enabled: Boolean(settings.desktop.sync?.enabled),
      endpointUrl: settings.desktop.sync?.endpointUrl ?? '',
      deviceId: settings.desktop.sync?.deviceId || 'aurune-web',
      hasAuthToken: Boolean(token),
      e2eeEnabled: Boolean(e2eePass),
      localBucketDigest,
      localRecordCount: records.length,
      lastSyncedAt,
      lastResult,
      syncing: false,
      autoSyncOnStartup: Boolean(settings.desktop.sync?.autoSyncOnStartup),
    };
  }

  public async syncConfigure(
    patch: Partial<SyncSettings> & { authToken?: string; e2eePassphrase?: string }
  ): Promise<SyncStatus> {
    await this.ensureReady();
    const settings = await this.db.getSettings();
    const rawEndpoint =
      patch.endpointUrl !== undefined
        ? patch.endpointUrl.trim()
        : (settings.desktop.sync?.endpointUrl ?? '');
    const validatedEndpoint = rawEndpoint ? validateSyncEndpointUrl(rawEndpoint) : '';
    if (patch.authToken !== undefined) {
      if (patch.authToken.trim()) await this.db.setKv('sync_token', patch.authToken.trim());
      else await this.db.deleteKv('sync_token');
    }
    if (patch.e2eePassphrase !== undefined) {
      if (patch.e2eePassphrase.trim()) {
        await this.db.setKv('sync_e2ee_passphrase', patch.e2eePassphrase.trim());
      } else {
        await this.db.deleteKv('sync_e2ee_passphrase');
      }
      // Re-check everything on the server, so a passphrase that does not match is reported.
      await this.db.deleteKv('sync_wire_hashes');
    }
    const { authToken: _ignored, e2eePassphrase: _ignoredPass, ...syncPatch } = patch;
    await this.db.updateSettings({
      desktop: {
        ...settings.desktop,
        sync: {
          ...(settings.desktop.sync ?? {
            enabled: false,
            endpointUrl: '',
            deviceId: 'aurune-web',
            hasAuthToken: false,
            e2eeEnabled: false,
            autoSyncOnStartup: false,
          }),
          ...syncPatch,
          endpointUrl: validatedEndpoint,
          enabled:
            patch.enabled !== undefined
              ? Boolean(patch.enabled) && Boolean(validatedEndpoint)
              : Boolean(settings.desktop.sync?.enabled && validatedEndpoint),
          hasAuthToken: Boolean(await this.db.getKv<string>('sync_token')),
          e2eeEnabled: Boolean(await this.db.getKv<string>('sync_e2ee_passphrase')),
        },
      },
    });
    return this.syncGetStatus();
  }

  /** Notes and note deletions, using the same record keys and payload as the desktop app. */
  private async buildNoteSyncRecords(): Promise<SyncRecord[]> {
    const [notes, tombstones] = await Promise.all([this.db.listSongNotes(), this.db.getSongNoteTombstones()]);
    return [
      ...notes.map(
        (n): SyncRecord => ({
          key: `note:${n.noteId}`,
          namespace: 'song_note',
          updatedAt: n.updatedAt,
          payload: {
            noteId: n.noteId,
            trackId: n.trackId,
            timestampSec: n.timestampSec,
            lyricExcerpt: n.lyricExcerpt,
            content: n.content,
            moodTag: n.moodTag ?? null,
            createdAt: n.createdAt,
          },
        })
      ),
      ...Object.entries(tombstones).map(
        ([noteId, deletedAt]): SyncRecord => ({
          key: `note:${noteId}`,
          namespace: 'song_note',
          updatedAt: deletedAt,
          deleted: true,
          payload: {},
        })
      ),
    ];
  }

  public async syncRunNow(): Promise<SyncRunResult> {
    await this.ensureReady();
    const st = await this.syncGetStatus();
    if (!st.endpointUrl) {
      return {
        ok: false,
        pushed: 0,
        pulled: 0,
        divergentBuckets: 0,
        localDigest: st.localBucketDigest,
        syncedAt: new Date().toISOString(),
        error: '未配置云同步服务端地址（强制 HTTPS）',
      };
    }
    try {
      const safeEndpoint = validateSyncEndpointUrl(st.endpointUrl);
      const token = (await this.db.getKv<string>('sync_token')) ?? '';
      const e2eePassphrase = (await this.db.getKv<string>('sync_e2ee_passphrase')) ?? '';
      const client = new SyncProtocolClient({
        endpointUrl: safeEndpoint,
        deviceId: st.deviceId || 'aurune-web',
        authToken: token,
        e2eePassphrase: e2eePassphrase || null,
        wireHashes: await this.db.getKv<SyncWireHashes>('sync_wire_hashes'),
      });
      const res = await client.runSync(await this.buildNoteSyncRecords());
      // This edition only syncs notes. Deletions first: older clients stored a note under a second key.
      const pulledNotes = res.pulled.filter((r) => r.namespace === 'song_note');
      for (const rec of pulledNotes.filter((r) => r.deleted)) {
        await this.db.applySyncedSongNoteDeletion(rec.key.slice(rec.key.indexOf(':') + 1), rec.updatedAt);
      }
      for (const rec of pulledNotes.filter((r) => !r.deleted)) {
        const p = rec.payload as Partial<SongNote>;
        if (!p.noteId || !p.trackId || !p.content) continue;
        await this.db.applySyncedSongNote({
          noteId: String(p.noteId),
          trackId: String(p.trackId),
          timestampSec: Number(p.timestampSec || 0),
          lyricExcerpt: String(p.lyricExcerpt || ''),
          content: String(p.content),
          moodTag: p.moodTag ?? null,
          createdAt: p.createdAt || rec.updatedAt,
          updatedAt: rec.updatedAt,
        });
      }
      await this.db.setKv('sync_wire_hashes', res.wireHashes);
      await this.db.setKv('sync_last_at', res.syncedAt);
      await this.db.setKv('sync_last_result', `已推送 ${res.pushed.length} 条，拉取 ${pulledNotes.length} 条`);
      return {
        ok: res.ok,
        pushed: res.pushed.length,
        pulled: pulledNotes.length,
        divergentBuckets: res.divergentBuckets,
        localDigest: res.localDigest,
        remoteDigest: res.remoteDigest,
        syncedAt: res.syncedAt,
        error: res.error,
      };
    } catch (err) {
      return {
        ok: false,
        pushed: 0,
        pulled: 0,
        divergentBuckets: 0,
        localDigest: st.localBucketDigest,
        syncedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // ---- Aurune Open Mod Framework v2 (100% compatible with v1 .melomod.json + .aurunemod) ----

  private async parsePickedModFile(file: File, fileRef: string): Promise<ModInspectResult & { scriptCode?: string | null }> {
    if (file.size > MAX_AURUNEMOD_ARCHIVE_BYTES) {
      return { ok: false, error: 'Mod 文件体积超过 4 MB 安全上限' };
    }
    const ab = await file.arrayBuffer();
    const bytes = new Uint8Array(ab);
    const fileName = file.name || 'mod.melomod.json';

    if (isZipMagic(bytes) || fileName.toLowerCase().endsWith('.aurunemod')) {
      const parsed = await parseAuruneModArchive(bytes);
      if (!parsed.ok || !parsed.files) {
        return { ok: false, error: parsed.error || '无法解析 .aurunemod 归档包' };
      }
      const manifestBytes = parsed.files['manifest.json'];
      if (!manifestBytes) {
        return { ok: false, error: '.aurunemod 归档包缺少 manifest.json' };
      }
      let manifestRaw: unknown;
      try {
        manifestRaw = JSON.parse(new TextDecoder('utf-8').decode(manifestBytes));
      } catch {
        return { ok: false, error: 'manifest.json 不是合法的 UTF-8 JSON' };
      }
      const check = validateAuruneModManifest(manifestRaw);
      if (!check.valid || !check.manifest) {
        return { ok: false, error: check.error || 'manifest.json 校验失败' };
      }
      let scriptCode: string | null = check.manifest.inlineScript ?? null;
      if (check.manifest.entry) {
        const entryBytes = parsed.files[check.manifest.entry];
        if (!entryBytes) {
          return { ok: false, error: `归档包缺少声明的脚本入口：${check.manifest.entry}` };
        }
        if (entryBytes.byteLength > MAX_MOD_SCRIPT_BYTES) {
          return { ok: false, error: '脚本入口文件超过 512 KB 安全上限' };
        }
        scriptCode = new TextDecoder('utf-8').decode(entryBytes);
      }
      return {
        ok: true,
        filePath: fileRef,
        fileName,
        manifest: check.manifest,
        runtimeFormat: 'archive_v2',
        hasScript: Boolean(scriptCode),
        trustTier: resolveModTrustTier(check.manifest, Boolean(scriptCode)),
        permissions: check.manifest.permissions ?? [],
        networkDomains: check.manifest.networkDomains ?? [],
        categories: check.manifest.categories ?? [],
        scriptCode,
      };
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    } catch {
      return { ok: false, error: '无法解析 JSON：请确认文件为合法 .melomod.json 或 .aurunemod' };
    }
    const check = validateAuruneModManifest(rawJson);
    if (!check.valid || !check.manifest) {
      return { ok: false, error: check.error || '清单校验失败' };
    }
    const scriptCode = check.manifest.inlineScript ?? null;
    return {
      ok: true,
      filePath: fileRef,
      fileName,
      manifest: check.manifest,
      runtimeFormat: check.manifest.schemaVersion === 2 ? 'json_v2' : 'json_v1',
      hasScript: Boolean(scriptCode),
      trustTier: resolveModTrustTier(check.manifest, Boolean(scriptCode)),
      permissions: check.manifest.permissions ?? [],
      networkDomains: check.manifest.networkDomains ?? [],
      categories: check.manifest.categories ?? [],
      scriptCode,
    };
  }

  public getPathForDroppedFile(file: File): string {
    if (!file) return '';
    return this.media.stageExternalFile(file);
  }

  private getModPasswordKeys(manifest: MeloModManifest): Set<string> {
    const keys = new Set<string>();
    for (const f of manifest.settingsSchema ?? []) {
      if (f.type === 'password') keys.add(f.key);
    }
    return keys;
  }

  private async maskModItemForList(mod: MeloModItem): Promise<MeloModItem> {
    const pwKeys = this.getModPasswordKeys(mod.manifest);
    if (pwKeys.size === 0) return mod;
    const secrets = (await this.db.getKv<Record<string, string>>(`mod_secrets:${mod.id}`)) ?? {};
    const secretKeysSet: string[] = [];
    const maskedConfig: Record<string, string | number | boolean> = { ...(mod.manifest.config ?? {}) };
    for (const k of pwKeys) {
      if (secrets[k]) {
        secretKeysSet.push(k);
        maskedConfig[k] = MOD_SECRET_MASK_SENTINEL;
      } else {
        maskedConfig[k] = '';
      }
    }
    return {
      ...mod,
      secretKeysSet,
      manifest: { ...mod.manifest, config: maskedConfig },
    };
  }

  public async meloModList() {
    await this.ensureReady();
    const [settings, mods] = await Promise.all([this.db.getSettings(), this.db.getMeloMods()]);
    const masked = await Promise.all(mods.map((m) => this.maskModItemForList(m)));
    return { safeMode: Boolean(settings.desktop.meloModSafeMode), mods: masked };
  }

  public async meloModInspect(filePath?: string): Promise<ModInspectResult> {
    await this.ensureReady();
    try {
      let ref = filePath;
      if (!ref) {
        const picked = await this.media.pickFiles('melomod');
        ref = picked[0];
      }
      if (!ref) return { ok: false, error: '已取消导入' };
      const file = this.media.peekPickedFile(ref);
      if (!file) return { ok: false, error: '无法读取 Mod 文件' };
      const parsed = await this.parsePickedModFile(file, ref);
      const { scriptCode: _omit, ...safeInspect } = parsed;
      return safeInspect;
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  public async meloModImport(filePath?: string, _options?: ModImportOptions) {
    await this.ensureReady();
    try {
      let ref = filePath;
      if (!ref) {
        const picked = await this.media.pickFiles('melomod');
        ref = picked[0];
      }
      if (!ref) return { ok: false, error: '已取消导入' };
      const file = this.media.consumePickedFile(ref);
      if (!file) return { ok: false, error: '无法读取 Mod 插件文件' };
      const parsed = await this.parsePickedModFile(file, ref);
      if (!parsed.ok || !parsed.manifest) {
        return { ok: false, error: parsed.error || '无效的 Mod 插件包' };
      }
      return await this.withMeloModLock(async () => {
        const settings = await this.db.getSettings();
        const existingMods = await this.db.getMeloMods();
        const prevMod = existingMods.find((m) => m.id === parsed.manifest!.id);

        // Preserve user's customized config & enabled state on upgrade/reinstall
        const pwKeys = this.getModPasswordKeys(parsed.manifest!);
        const schemaByKey = new Map((parsed.manifest!.settingsSchema ?? []).map((f) => [f.key, f]));
        const mergedConfig: Record<string, string | number | boolean> = {
          ...(parsed.manifest!.config ?? {}),
        };
        if (prevMod?.manifest.config) {
          for (const [k, oldVal] of Object.entries(prevMod.manifest.config)) {
            if (pwKeys.has(k)) continue;
            const field = schemaByKey.get(k);
            if (field) {
              if (field.type === 'boolean' && typeof oldVal === 'boolean') mergedConfig[k] = oldVal;
              else if (field.type === 'number' && typeof oldVal === 'number' && Number.isFinite(oldVal)) {
                let clamped = oldVal;
                if (typeof field.min === 'number') clamped = Math.max(field.min, clamped);
                if (typeof field.max === 'number') clamped = Math.min(field.max, clamped);
                mergedConfig[k] = clamped;
              } else if (field.type === 'string' && typeof oldVal === 'string') {
                mergedConfig[k] = oldVal.slice(0, MAX_MOD_CONFIG_STRING_LEN);
              } else if (field.type === 'select' && typeof oldVal === 'string') {
                const validOpts = (field.options ?? []).map((o) => o.value);
                if (validOpts.length === 0 || validOpts.includes(oldVal)) mergedConfig[k] = oldVal;
              }
            } else if (k in mergedConfig && typeof oldVal === typeof mergedConfig[k]) {
              mergedConfig[k] =
                typeof oldVal === 'string' ? oldVal.slice(0, MAX_MOD_CONFIG_STRING_LEN) : oldVal;
            }
          }
        }
        for (const k of pwKeys) mergedConfig[k] = '';

        const manifestForStore: MeloModManifest = {
          ...parsed.manifest!,
          inlineScript: parsed.scriptCode ? undefined : parsed.manifest!.inlineScript,
          config: Object.keys(mergedConfig).length > 0 ? mergedConfig : undefined,
        };
        const modItem: MeloModItem = {
          id: manifestForStore.id,
          manifest: manifestForStore,
          enabled: prevMod ? prevMod.enabled : !settings.desktop.meloModSafeMode,
          installedAt: new Date().toISOString(),
          sourceFileName: parsed.fileName || `${manifestForStore.id}.melomod.json`,
          stageModeId: `mod:${manifestForStore.id}`,
          validationError: null,
          runtimeFormat: parsed.runtimeFormat ?? 'json_v1',
          hasScript: Boolean(parsed.scriptCode),
          trustTier: resolveModTrustTier(manifestForStore, Boolean(parsed.scriptCode)),
          grantedPermissions: manifestForStore.permissions ?? [],
        };
        if (parsed.scriptCode) {
          await this.db.setKv(`mod_script:${modItem.id}`, parsed.scriptCode);
        } else {
          await this.db.setKv(`mod_script:${modItem.id}`, null);
        }
        if (pwKeys.size === 0) {
          await this.db.setKv(`mod_secrets:${modItem.id}`, null);
        }
        const mods = existingMods.filter((m) => m.id !== modItem.id);
        mods.unshift(modItem);
        await this.db.saveMeloMods(mods);
        return { ok: true, mod: await this.maskModItemForList(modItem) };
      });
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  public async meloModGetBundle(modId: string): Promise<ModBundlePayload> {
    await this.ensureReady();
    const { safeMode, mods } = await this.meloModList();
    if (safeMode) return { ok: false, modId, error: '安全模式已启用' };
    const mod = mods.find((m) => m.id === modId && m.enabled);
    if (!mod) return { ok: false, modId, error: 'Mod 不存在或未启用' };
    const scriptCode =
      mod.manifest.inlineScript ?? (await this.db.getKv<string | null>(`mod_script:${modId}`)) ?? null;
    const pwKeys = this.getModPasswordKeys(mod.manifest);
    const secrets =
      pwKeys.size > 0 ? ((await this.db.getKv<Record<string, string>>(`mod_secrets:${modId}`)) ?? {}) : {};
    const resolvedConfig: Record<string, string | number | boolean> = {
      ...(mod.manifest.config ?? {}),
    };
    for (const k of pwKeys) {
      resolvedConfig[k] = secrets[k] ?? '';
    }
    return { ok: true, modId, manifest: mod.manifest, scriptCode, resolvedConfig };
  }

  public async meloModUpdateConfig(
    modId: string,
    patch: Record<string, string | number | boolean>
  ): Promise<{ ok: boolean; mod?: MeloModItem; error?: string }> {
    await this.ensureReady();
    return this.withMeloModLock(async () => {
      let updatedMod: MeloModItem | undefined;
      const rawMods = await this.db.getMeloMods();
      const mods: MeloModItem[] = [];
      for (const m of rawMods) {
        if (m.id !== modId) {
          mods.push(m);
          continue;
        }
        const pwKeys = this.getModPasswordKeys(m.manifest);
        const schemaByKey = new Map((m.manifest.settingsSchema ?? []).map((f) => [f.key, f]));
        const secrets =
          pwKeys.size > 0 ? { ...((await this.db.getKv<Record<string, string>>(`mod_secrets:${modId}`)) ?? {}) } : {};
        let secretsChanged = false;
        const merged: Record<string, string | number | boolean> = { ...(m.manifest.config ?? {}) };
        for (const [k, v] of Object.entries(patch || {})) {
          if (!/^[a-zA-Z0-9_.-]{1,40}$/.test(k)) continue;
          if (pwKeys.has(k)) {
            if (typeof v !== 'string' || v === MOD_SECRET_MASK_SENTINEL) continue;
            if (v === '') {
              delete secrets[k];
              secretsChanged = true;
            } else {
              secrets[k] = v.slice(0, MAX_MOD_CONFIG_STRING_LEN);
              secretsChanged = true;
            }
            merged[k] = '';
            continue;
          }
          const field = schemaByKey.get(k);
          if (typeof v === 'boolean') merged[k] = v;
          else if (typeof v === 'number' && Number.isFinite(v)) {
            let clamped = v;
            if (field?.type === 'number') {
              if (typeof field.min === 'number' && Number.isFinite(field.min)) clamped = Math.max(field.min, clamped);
              if (typeof field.max === 'number' && Number.isFinite(field.max)) clamped = Math.min(field.max, clamped);
            }
            merged[k] = clamped;
          } else if (typeof v === 'string') merged[k] = v.slice(0, MAX_MOD_CONFIG_STRING_LEN);
        }
        if (secretsChanged) {
          await this.db.setKv(
            `mod_secrets:${modId}`,
            Object.keys(secrets).length > 0 ? secrets : null
          );
        }
        updatedMod = { ...m, manifest: { ...m.manifest, config: merged } };
        mods.push(updatedMod);
      }
      if (!updatedMod) return { ok: false, error: '找不到指定的 Mod' };
      await this.db.saveMeloMods(mods);
      return { ok: true, mod: await this.maskModItemForList(updatedMod) };
    });
  }

  public async meloModNetFetch(modId: string, req: ModNetFetchRequest): Promise<ModNetFetchResponse> {
    await this.ensureReady();
    const { safeMode, mods } = await this.meloModList();
    if (safeMode) return { ok: false, status: 403, bodyText: '', error: '安全模式已启用' };
    const mod = mods.find((m) => m.id === modId && m.enabled);
    if (!mod) return { ok: false, status: 403, bodyText: '', error: 'Mod 不存在或未启用' };
    const perms = mod.grantedPermissions ?? mod.manifest.permissions ?? [];
    return executeSafeModNetFetch({
      req,
      validateUrl: (url) =>
        isAllowedModFetchUrl(url, perms, mod.manifest.networkDomains, mod.manifest.localBridgePorts),
      httpsFetch: (input, init) => fetch(input, init),
    });
  }

  private async checkWebModStorageAccess(modId: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const { safeMode, mods } = await this.meloModList();
    if (safeMode) return { ok: false, error: '安全模式已启用，已拒绝 Mod 存储访问' };
    const mod = mods.find((m) => m.id === modId);
    if (!mod) return { ok: false, error: 'Mod 不存在' };
    if (!mod.enabled) return { ok: false, error: 'Mod 未启用，已拒绝存储访问' };
    const perms = mod.grantedPermissions ?? mod.manifest.permissions ?? [];
    if (!perms.includes('storage:kv')) return { ok: false, error: '该 Mod 未获批 storage:kv 权限' };
    return { ok: true };
  }

  public async meloModStorageGet(modId: string, key: string): Promise<unknown> {
    await this.ensureReady();
    if (!/^[a-zA-Z0-9_.:-]{1,64}$/.test(String(key || ''))) return null;
    if (!(await this.checkWebModStorageAccess(modId)).ok) return null;
    const store = (await this.db.getKv<Record<string, unknown>>(`mod_kv:${modId}`)) ?? {};
    return key in store ? store[key] : null;
  }

  public async meloModStorageSet(modId: string, key: string, value: unknown): Promise<{ ok: boolean; error?: string }> {
    await this.ensureReady();
    if (!/^[a-zA-Z0-9_.:-]{1,64}$/.test(key)) return { ok: false, error: 'KV 键名格式非法' };
    return this.withMeloModLock(async () => {
      const access = await this.checkWebModStorageAccess(modId);
      if (!access.ok) return access;
      const store = { ...((await this.db.getKv<Record<string, unknown>>(`mod_kv:${modId}`)) ?? {}) };
      if (value === undefined || value === null) delete store[key];
      else store[key] = value;
      const serialized = JSON.stringify(store);
      if (new TextEncoder().encode(serialized).byteLength > MAX_MOD_KV_TOTAL_BYTES) {
        return { ok: false, error: 'Mod 隔离存储超过 2 MB 安全上限' };
      }
      await this.db.setKv(`mod_kv:${modId}`, store);
      return { ok: true };
    });
  }

  public async meloModStorageRemove(modId: string, key: string): Promise<{ ok: boolean; error?: string }> {
    return this.meloModStorageSet(modId, key, null);
  }

  public async meloModStorageKeys(modId: string): Promise<string[]> {
    await this.ensureReady();
    if (!(await this.checkWebModStorageAccess(modId)).ok) return [];
    const store = (await this.db.getKv<Record<string, unknown>>(`mod_kv:${modId}`)) ?? {};
    return Object.keys(store);
  }

  public async meloModSetEnabled(modId: string, enabled: boolean) {
    await this.ensureReady();
    return this.withMeloModLock(async () => {
      const mods = (await this.db.getMeloMods()).map((m) => (m.id === modId ? { ...m, enabled } : m));
      await this.db.saveMeloMods(mods);
      return this.meloModList();
    });
  }

  public async meloModRemove(modId: string) {
    await this.ensureReady();
    return this.withMeloModLock(async () => {
      const mods = (await this.db.getMeloMods()).filter((m) => m.id !== modId);
      await this.db.saveMeloMods(mods);
      await this.db.setKv(`mod_script:${modId}`, null);
      await this.db.setKv(`mod_kv:${modId}`, null);
      await this.db.setKv(`mod_secrets:${modId}`, null);
      return this.meloModList();
    });
  }

  public async meloModSetSafeMode(safeMode: boolean) {
    await this.ensureReady();
    const settings = await this.db.getSettings();
    await this.db.updateSettings({ desktop: { ...settings.desktop, meloModSafeMode: safeMode } });
    return this.meloModList();
  }

  // ---- PWA Updater (Web replacement for desktop MeloUpdater) ----

  private buildWebUpdaterSnapshot(): UpdateStateSnapshot {
    return {
      status: this.pwaUpdateAvailable ? 'ready_to_install' : 'up_to_date',
      currentVersion: APP_SEMVER,
      currentDisplayVersion: `${APP_VERSION} (Web)`,
      flavor: 'dev' as InstallFlavor,
      channel: 'stable',
      lastCheckedAt: new Date().toISOString(),
      availableRelease: this.pwaUpdateAvailable
        ? {
            version: 'pwa-latest',
            displayVersion: '最新网页版',
            pubDate: new Date().toISOString(),
            highlights: ['检测到新版 Aurune 网页端离线资源已就绪，点击立即刷新生效'],
            changelogMarkdown: '## 新版网页端已就绪\n- 点击立即刷新即可应用最新版本',
            artifacts: {},
          }
        : null,
      selectedArtifact: null,
      updateMode: 'full_package',
      deltaSummary: null,
      downloadedFilePath: null,
      progress: null,
      error: null,
      updatedFromVersion: null,
    };
  }

  public async updaterGetState(): Promise<UpdateStateSnapshot> {
    return this.buildWebUpdaterSnapshot();
  }

  public async updaterCheck(_options?: { manual?: boolean; channel?: UpdateChannel; feedUrls?: string[] }) {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        await reg?.update();
        if (reg?.waiting) this.pwaUpdateAvailable = true;
      } catch {
        // ignore
      }
    }
    const snap = this.buildWebUpdaterSnapshot();
    this.emit('updater:state', snap);
    return snap;
  }

  public async updaterDownload() {
    return this.buildWebUpdaterSnapshot();
  }

  public async updaterCancelDownload() {
    return this.buildWebUpdaterSnapshot();
  }

  public async updaterInstallAndRestart() {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      reg?.waiting?.postMessage({ type: 'SKIP_WAITING' });
    }
    if (typeof window !== 'undefined') window.location.reload();
    return { started: true, mode: 'dev' as InstallFlavor, message: '正在刷新应用最新网页版…' };
  }

  public async updaterSkipVersion(_version: string | null) {
    this.pwaUpdateAvailable = false;
    return this.buildWebUpdaterSnapshot();
  }

  public async updaterUpdateSettings(patch: Partial<UpdateSettings>): Promise<UpdateSettings> {
    await this.ensureReady();
    const s = await this.db.getSettings();
    const next = { ...(s.desktop.updater ?? DEFAULT_UPDATE_SETTINGS), ...patch };
    await this.db.updateSettings({ desktop: { ...s.desktop, updater: next } });
    return next;
  }

  // ---- User Profile (Nickname, Signature & 1:1 Cropped Avatar persisted in IndexedDB Blob) ----

  public async profileUpdate(patch: { nickname?: string; signature?: string }): Promise<UserProfileSettings> {
    await this.ensureReady();
    const s = await this.db.getSettings();
    const next: UserProfileSettings = {
      ...s.profile,
      nickname: patch.nickname !== undefined ? patch.nickname.trim().slice(0, 24) : s.profile.nickname,
      signature: patch.signature !== undefined ? patch.signature.trim().slice(0, 60) : s.profile.signature,
      updatedAt: new Date().toISOString(),
    };
    await this.db.updateSettings({ profile: next });
    return next;
  }

  public async profileSaveAvatarDataUrl(dataUrl: string) {
    await this.ensureReady();
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      return { ok: false, profile: (await this.db.getSettings()).profile, avatarUrl: null, error: '无效的头像图片格式' };
    }
    const blob = dataUrlToBlob(dataUrl);
    if (blob.size > 4 * 1024 * 1024) {
      return { ok: false, profile: (await this.db.getSettings()).profile, avatarUrl: null, error: '头像大小不能超过 4 MB' };
    }
    const blobKey = 'user_avatar';
    const ref = `web-blob://${blobKey}`;
    this.media.revokeKey(ref);
    await this.db.putBlob(blobKey, blob, blob.type || 'image/png');
    const s = await this.db.getSettings();
    const nextProfile: UserProfileSettings = {
      ...s.profile,
      avatarPath: ref,
      updatedAt: new Date().toISOString(),
    };
    await this.db.updateSettings({ profile: nextProfile });
    const avatarUrl = await this.toLocalMediaUrl(ref);
    return { ok: true, profile: nextProfile, avatarUrl };
  }

  public async profileClearAvatar() {
    await this.ensureReady();
    this.media.revokeKey('web-blob://user_avatar');
    await this.db.deleteBlob('user_avatar');
    const s = await this.db.getSettings();
    const nextProfile: UserProfileSettings = {
      ...s.profile,
      avatarPath: null,
      updatedAt: new Date().toISOString(),
    };
    await this.db.updateSettings({ profile: nextProfile });
    return { ok: true, profile: nextProfile };
  }

  public async profileImportFromProvider(_provider?: ProviderId) {
    await this.ensureReady();
    return {
      ok: false,
      profile: (await this.db.getSettings()).profile,
      avatarUrl: null,
      message: '请在个人中心直接上传本地图片裁剪专属头像',
    };
  }
}

export function createWebBridge(options?: CreateWebBridgeOptions): WebBridge {
  return new WebBridge(options);
}
