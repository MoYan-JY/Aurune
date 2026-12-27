// SPDX-License-Identifier: GPL-3.0-only

import type { GpuInfo } from './gpu-profile.js';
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
  HarborWrappedSummary,
  HiFiRuntimeStatus,
  HostCapabilities,
  ListeningLogSummary,
  LocalWeatherInfo,
  LyricFontFamily,
  LyricWord,
  MeloModItem,
  ModBundlePayload,
  ModCompanionBridgeStatus,
  ModImportOptions,
  ModInspectResult,
  ModManagedRuntimeInfo,
  ModNetFetchRequest,
  ModNetFetchResponse,
  ModRuntimeInstallProgress,
  MeloScenePack,
  NavidromeConnectionStatus,
  NavidromeServerConfig,
  OnnxModelStatus,
  ParsedLyrics,
  PerformanceTelemetry,
  PlayableAlternativesResult,
  Playlist,
  ProviderAccountStatus,
  ProviderCooldownStatus,
  ProviderDiagnosticReport,
  ProviderId,
  ProviderStreamResolution,
  QueueItem,
  QueueOrigin,
  QueueSnapshot,
  RelocateReport,
  SavedWeatherLocation,
  SceneId,
  SleepTimerState,
  SongNote,
  SyncRunResult,
  SyncSettings,
  SyncStatus,
  Track,
  TrackBeatGrid,
  TrackLyricPrefs,
  TrackMoodTheme,
  TrueSyncModelStatus,
  TranscodeFallbackResult,
  WeatherLocationCandidate,
  WeatherLocationSearchInput,
  DisplayTopologyInfo,
  InstallFlavor,
  InstallLocationNotice,
  MacMenuBarLyricsMode,
  StageGatewaySettings,
  StageGatewayStatus,
  StageLiveStatePayload,
  UpdateChannel,
  UpdateSettings,
  UpdateStateSnapshot,
  UserProfileSettings,
  VideoExportCapabilities,
  VideoExportRequest,
  VideoExportResult,
  WallpaperEngineItem,
  WallpaperRuntimeStatus,
  WrappedPeriod,
} from './types.js';

export interface CoreRpcRequest {
  id: string;
  method: string;
  params?: unknown;
}

export interface CoreRpcResponse {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: { code: string; message: string };
}

export interface CoreEventMessage {
  event: string;
  payload: unknown;
}

export interface TrackMetadataPatch {
  title?: string;
  artist?: string;
  album?: string;
  coverFilePath?: string | null;
}

export interface DesktopLyricBroadcast {
  text: string;
  nextText: string;
  translation?: string;
  wordProgress?: number;
  /** Active line timing metadata for 120fps zero-IPC local karaoke gold sweep */
  lineStartMs?: number;
  lineEndMs?: number;
  words?: LyricWord[];
  /** Audible ear-time ms at the instant this broadcast was anchored */
  anchorAudibleMs?: number;
  /** Wall-clock Date.now() ms when anchorAudibleMs was sampled */
  anchorEpochMs?: number;
  /** Active playback speed multiplier (default 1.0) */
  playbackRate?: number;
  /** Lightweight timing revision key for instant hot-refresh when verbatim/aligned words arrive */
  timingRev?: string;
  title: string;
  artist: string;
  playing: boolean;
  locked: boolean;
  fontSize: number;
  fontFamily?: LyricFontFamily;
  /** Resolved CSS font-family stack (supports user-imported custom fonts across overlay windows). */
  fontCss?: string;
}

export interface MiniCapsuleState {
  title: string;
  artist: string;
  coverUrl: string | null;
  playing: boolean;
  positionSec: number;
  durationSec: number;
  currentLyric: string;
}

export interface SmtcTrackPayload {
  title: string;
  artist: string;
  album: string;
  coverPath: string | null;
  playing: boolean;
  positionSec: number;
  durationSec: number;
}

export interface MeloHarborBridge {
  // System & Window
  getBootstrap: () => Promise<{
    settings: AppSettings;
    protocolToken: string;
    builtinAssets: {
      harborImage: string;
      tideImage: string;
      harborVideo: string;
      demoTracksDir: string;
    };
    appVersion: string;
    platform: string;
    arch?: string;
    userDataDir: string;
    gpuInfo: GpuInfo;
    capabilities?: HostCapabilities;
    installLocationNotice?: InstallLocationNotice | null;
  }>;
  /** Optional platform/arch readonly metadata (populated by Electron preload) */
  platform?: string;
  arch?: string;
  /** Electron 45 webUtils.getPathForFile wrapper for drag-and-drop (validated strictly in main process) */
  getPathForDroppedFile?: (file: File) => string;
  /** Main-process validated import for drag-and-drop paths (enforces media allowlist & rejects system roots) */
  libraryImportDroppedPaths?: (paths: string[]) => Promise<{ added: number; updated: number; tracks: Track[]; rejected?: number }>;
  /** macOS traffic-light button visibility synced with 3D Stage auto-hide chrome */
  setWindowButtonVisibility?: (visible: boolean) => Promise<void>;
  /** Rebuildable cache cleanup (transcode WAV, Chromium cache, stale updates) */
  systemClearCache?: () => Promise<{ ok: boolean; freedBytes: number; message: string }>;
  /** Export a verified SQLite database backup after WAL checkpoint */
  systemBackupDatabase?: () => Promise<{ ok: boolean; filePath?: string; message: string }>;
  /** Logout all music providers & wipe all stored credentials from OS Keychain/DPAPI vault */
  systemLogoutAllAndClearCredentials?: () => Promise<{ ok: boolean; clearedProviders: number; message: string }>;
  /** macOS SMAppService login item toggle */
  systemSetLaunchAtLogin?: (enabled: boolean) => Promise<{ ok: boolean; enabled: boolean }>;
  /** macOS menu bar notch-safe lyrics display mode */
  systemSetMacMenuBarLyricsMode?: (mode: MacMenuBarLyricsMode) => Promise<{ ok: boolean; mode: MacMenuBarLyricsMode }>;
  /** Push current lyric line to macOS menu bar */
  updateMacMenuBarLyric?: (payload: { text: string; title?: string; artist?: string; playing?: boolean; preset?: string }) => void;
  /** Main-process native binary picker (macOS opens with showHiddenFiles: true at /opt/homebrew/bin) */
  pickExternalBinary?: (tool: 'ffmpeg' | 'mpv') => Promise<string | null>;
  /** Optional Web-only helpers (present on WebBridge, omitted on Electron) */
  webGetCapabilities?: () => HostCapabilities;
  webGetGatewayUrl?: () => string;
  webSetGatewayUrl?: (url: string) => Promise<HostCapabilities>;
  webRestoreFolderPermissions?: () => Promise<{ restored: number; total: number; message: string }>;
  webGetPendingFolderCount?: () => Promise<number>;
  windowControl: (action: 'minimize' | 'maximize' | 'unmaximize' | 'toggleMaximize' | 'fullscreen' | 'close' | 'showMain' | 'titlebarDoubleClick') => Promise<void>;
  getWindowState: () => Promise<{ maximized: boolean; fullscreen: boolean; minimized: boolean }>;
  toggleMiniCapsule: (open?: boolean) => Promise<boolean>;
  toggleTaskbarWidget: (open?: boolean) => Promise<boolean>;
  toggleDesktopLyrics: (open?: boolean) => Promise<boolean>;
  setDesktopLyricsLocked: (locked: boolean) => Promise<boolean>;
  broadcastDesktopLyrics: (payload: DesktopLyricBroadcast) => void;
  broadcastMiniCapsule: (payload: MiniCapsuleState) => void;
  broadcastTaskbarWidget: (payload: MiniCapsuleState) => void;
  sendPlaybackCommandFromOverlay: (
    cmd: 'toggle' | 'prev' | 'next' | 'seek' | 'showMain' | 'toggleLyricsLock' | 'closeMini' | 'closeTaskbarWidget',
    value?: number
  ) => void;
  updateSmtc: (payload: SmtcTrackPayload) => void;
  getTelemetry: () => Promise<PerformanceTelemetry>;
  getGpuAcceleration: () => Promise<{ hardwareAcceleration: boolean; adapter: string; isDiscrete: boolean }>;
  setGpuAcceleration: (enabled: boolean) => Promise<{ hardwareAcceleration: boolean }>;
  relaunchApp: () => Promise<void>;
  triggerMemoryTrim: () => Promise<{ trimmed: boolean }>;
  getLocalWeather: (
    customCity?: string,
    forceRefresh?: boolean,
    locationOverride?: SavedWeatherLocation | null
  ) => Promise<LocalWeatherInfo | null>;
  searchWeatherLocations: (input: WeatherLocationSearchInput) => Promise<WeatherLocationCandidate[]>;

  // Media URL builder & secure file dialogs
  toLocalMediaUrl: (filePath: string) => Promise<string>;
  pickFiles: (kind: 'audio' | 'folder' | 'image' | 'video' | 'meloscene' | 'save_meloscene' | 'save_png' | 'cover' | 'melomod') => Promise<string[]>;
  saveDataUrlPng: (dataUrl: string, defaultName: string) => Promise<{ saved: boolean; filePath?: string }>;
  copyDataUrlToClipboard: (dataUrl: string) => Promise<boolean>;
  openExternalUrl: (url: string) => Promise<void>;
  revealInFolder: (filePath: string) => Promise<void>;

  // Settings & Scene Packs
  getSettings: () => Promise<AppSettings>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  exportScenePack: (name: string, description?: string) => Promise<{ saved: boolean; filePath?: string; pack?: MeloScenePack }>;
  importScenePack: (filePath?: string) => Promise<{ imported: boolean; settings?: AppSettings; pack?: MeloScenePack; error?: string }>;

  // Library & Playlists & Queue
  libraryListTracks: (query?: { search?: string; source?: string; favoriteOnly?: boolean; folder?: string; album?: string; artist?: string; limit?: number; offset?: number }) => Promise<{ tracks: Track[]; total: number }>;
  libraryImportPaths: (paths: string[]) => Promise<{ added: number; updated: number; tracks: Track[] }>;
  libraryDeleteTrack: (trackId: string) => Promise<void>;
  libraryDeleteTracks: (trackIds: string[]) => Promise<{ deleted: number }>;
  libraryListDeletedTracks: () => Promise<Track[]>;
  libraryRestoreTrack: (trackId: string) => Promise<Track | null>;
  libraryPermanentlyDeleteTrack: (trackId: string) => Promise<void>;
  libraryToggleFavorite: (trackId: string, trackHint?: Track) => Promise<Track | null>;
  libraryUpdateTrackMeta: (trackId: string, patch: TrackMetadataPatch) => Promise<Track | null>;
  libraryEnsureTrackCover: (trackId: string) => Promise<Track | null>;
  libraryRescanMissingCovers: () => Promise<{ checked: number; extracted: number; bySource?: Record<string, number> }>;
  libraryRelocateMissing: (searchFolder: string) => Promise<RelocateReport>;
  libraryAddWatchedFolder: (folder: string) => Promise<string[]>;
  libraryRemoveWatchedFolder: (folder: string) => Promise<string[]>;
  libraryGetAcousticProfile: (trackId: string) => Promise<AcousticProfile | null>;
  libraryTriggerAnalysis: (trackIds?: string[]) => Promise<{ queued: number }>;
  libraryRecordPlayHistory: (trackId: string, sceneUsed: SceneId, listenedMs: number) => Promise<void>;
  libraryGetListeningSummary: () => Promise<ListeningLogSummary>;
  libraryGetRecentTracks: (limit?: number) => Promise<Track[]>;

  playlistList: () => Promise<Playlist[]>;
  playlistListDeleted: () => Promise<Playlist[]>;
  playlistCreate: (name: string, coverOverride?: string | null) => Promise<Playlist>;
  playlistRename: (playlistId: string, name: string) => Promise<Playlist | null>;
  playlistDelete: (playlistId: string) => Promise<void>;
  playlistRestore: (playlistId: string) => Promise<Playlist | null>;
  playlistPermanentlyDelete: (playlistId: string) => Promise<void>;
  playlistGetTracks: (playlistId: string) => Promise<Track[]>;
  playlistAddTracks: (playlistId: string, trackIds: string[]) => Promise<void>;
  playlistRemoveTrack: (playlistId: string, trackId: string) => Promise<void>;
  playlistReorderTracks: (playlistId: string, orderedTrackIds: string[]) => Promise<void>;

  trashRestoreAll: () => Promise<{ restoredTracks: number; restoredPlaylists: number }>;
  trashEmpty: () => Promise<{ deletedTracks: number; deletedPlaylists: number }>;

  queueGet: () => Promise<QueueSnapshot>;
  queueSetTracks: (trackIds: string[], startTrackId?: string | null, origin?: QueueOrigin) => Promise<QueueSnapshot>;
  queueEnqueue: (trackIds: string[], mode: 'next' | 'end', origin?: QueueOrigin, aiProposalId?: string | null) => Promise<QueueSnapshot>;
  queueRemoveItem: (queueItemId: string) => Promise<QueueSnapshot>;
  queueReorder: (fromIndex: number, toIndex: number) => Promise<QueueSnapshot>;
  queueClear: () => Promise<QueueSnapshot>;
  queueSetCurrent: (queueItemId: string | null) => Promise<QueueSnapshot>;

  // Lyrics & Per-Track Prefs
  lyricsLoadForTrack: (trackId: string) => Promise<ParsedLyrics | null>;
  /** Cross-source verbatim word-by-word lyrics auto-complementation (KRC/YRC/QRC with strict duration gate & KV cache) */
  lyricsUpgradeVerbatim?: (trackId: string) => Promise<ParsedLyrics | null>;
  /** CORS-free desktop audio fetcher/16kHz downsampler for vocal onset & CTC forced alignment */
  audioFetchForVocalAlign?: (params: {
    trackId?: string;
    url?: string;
    provider?: string;
  }) => Promise<{
    ok: boolean;
    /** Optional raw audio bytes (encoded) when FFmpeg is absent, or raw 16kHz Float32 PCM */
    encodedBytes?: Uint8Array;
    pcmLeft?: Float32Array;
    pcmRight?: Float32Array | null;
    sampleRate?: number;
    audioContentSig?: string;
    error?: string;
  }>;
  /** Persist calibrated / aligned syllable-level lyrics into `syllable_sync_v3:<trackId>` */
  lyricsSaveCalibratedCache?: (
    trackId: string,
    payload: {
      lyrics: ParsedLyrics;
      audioContentSig?: string;
      lyricsHash?: string;
      masterShiftMs?: number;
      alignerVersion?: string;
    }
  ) => Promise<{ saved: boolean }>;
  /** Clear `syllable_sync_v3:<trackId>` cache entry for manual re-calibration */
  lyricsClearCalibratedCache?: (trackId: string) => Promise<{ cleared: boolean }>;
  /** Tier-A neural CTC phoneme forced alignment in core-service (with optional first-30s segment fast pass) */
  lyricsAlignWithCtc?: (params: {
    trackId: string;
    lyrics: ParsedLyrics;
    pcmLeft?: Float32Array | number[];
    pcmRight?: Float32Array | number[] | null;
    sampleRate?: number;
    maxAudioMs?: number;
  }) => Promise<{
    ok: boolean;
    lyrics?: ParsedLyrics;
    engine?: 'ctc_forced_align' | 'unavailable';
    reason?: string;
  }>;
  /** True-Sync v2.2 on-demand INT8 ONNX CTC model status / download / remove (never bundled in installer) */
  trueSyncGetModelStatus?: () => Promise<TrueSyncModelStatus>;
  trueSyncDownloadModel?: () => Promise<TrueSyncModelStatus>;
  trueSyncRemoveModel?: () => Promise<TrueSyncModelStatus>;
  lyricsSearchOnlineAndSave: (trackId: string, query?: string) => Promise<{ saved: boolean; lyrics: ParsedLyrics | null; savedPath?: string; message: string }>;
  lyricsTranslateTrack: (
    trackId: string,
    options?: { force?: boolean }
  ) => Promise<{
    translated: boolean;
    lyrics: ParsedLyrics | null;
    source: string;
    count: number;
    cached?: boolean;
    message: string;
  }>;
  lyricsGetTrackPrefs: (trackId: string) => Promise<TrackLyricPrefs | null>;
  lyricsSaveTrackPrefs: (trackId: string, patch: { offsetMs?: number; preferredSource?: string | null }) => Promise<TrackLyricPrefs>;

  // AI Mood Themes (T1.4)
  themeGetForTrack: (trackId: string) => Promise<TrackMoodTheme | null>;
  themeGenerateForTrack: (trackId: string, options?: { force?: boolean; fallbackAccent?: string | null }) => Promise<TrackMoodTheme | null>;

  // Wallpaper Engine
  wallpaperEngineScan: (customRoot?: string) => Promise<{ rootPath: string | null; items: WallpaperEngineItem[] }>;

  // Providers (M3: NetEase -> KuGou -> QQ)
  providerGetAccounts: () => Promise<ProviderAccountStatus[]>;
  providerOpenLogin: (provider: ProviderId) => Promise<ProviderAccountStatus>;
  providerCheckSession: (provider: ProviderId) => Promise<ProviderAccountStatus>;
  providerSyncPlaylists: (provider: ProviderId) => Promise<{
    playlists: Playlist[];
    trackCount: number;
    removedPlaylists?: number;
    routedToTrashTracks?: number;
    account: ProviderAccountStatus;
  }>;
  providerSearch: (query: string, providers?: ProviderId[]) => Promise<Track[]>;
  providerResolveStream: (
    trackId: string,
    playbackEpoch: number,
    options?: { skipSilentFallback?: boolean }
  ) => Promise<ProviderStreamResolution>;
  providerFindPlayableAlternatives: (trackId: string) => Promise<PlayableAlternativesResult>;
  providerGetDailyRecommendations?: (options?: {
    forceRefresh?: boolean;
    seed?: number;
  }) => Promise<DailyRecommendationsResult>;
  providerLogout: (provider: ProviderId) => Promise<{ accountEpoch: number; purgedPlaylists: number; purgedTracks: number }>;

  // AI Copilot 2.0 (M4)
  aiSetApiKey: (apiKey: string) => Promise<{ saved: boolean; hasApiKey: boolean }>;
  aiClearApiKey: () => Promise<void>;
  aiUpdateConfig: (patch: Partial<AiSettings>) => Promise<AiSettings>;
  aiRequestProposal: (prompt: string, currentTrackId: string | null, queueEpoch: number) => Promise<AiProposal>;
  aiApplyProposal: (proposalId: string, selectedTrackIds: string[], expectedQueueEpoch: number) => Promise<{ applied: boolean; reason?: string; queue: QueueSnapshot }>;
  aiUndoProposal: (proposalId: string) => Promise<{ undone: boolean; queue: QueueSnapshot }>;
  aiInvalidateProposals: (newQueueEpoch: number) => Promise<void>;

  // Sleep Timer
  sleepTimerSet: (config: { mode: SleepTimerState['mode']; minutes?: number; fadeOutSec?: number }) => Promise<SleepTimerState>;
  sleepTimerGet: () => Promise<SleepTimerState>;

  // Sprint 2 (T2.1 / T2.3 / T2.4): Beat/Key Analysis, Optional ONNX Models, Pitch Shift & Hi-Fi WASAPI
  analysisGetBeatGrid: (trackId: string) => Promise<TrackBeatGrid | null>;
  analysisRequestTrack: (
    trackId: string,
    options?: {
      priority?: 'transition' | 'on_screen' | 'background';
      playbackEpoch?: number;
      deadlineMs?: number;
      force?: boolean;
    }
  ) => Promise<TrackBeatGrid | null>;
  analysisGetStatus: () => Promise<AudioAnalysisRuntimeStatus>;
  analysisSetFfmpegPath: (ffmpegPath: string) => Promise<AudioAnalysisRuntimeStatus>;
  analysisVerifyOrInstallModel: (modelId: OnnxModelStatus['id'], localModelPath?: string) => Promise<{ ok: boolean; message: string; status: AudioAnalysisRuntimeStatus }>;
  analysisRemoveModel: (modelId: OnnxModelStatus['id']) => Promise<AudioAnalysisRuntimeStatus>;
  analysisRenderPitchShift: (
    trackId: string,
    semitones: number
  ) => Promise<{ ok: boolean; shiftedUrl?: string; method: 'ffmpeg_rubberband' | 'webaudio_fallback'; message?: string }>;

  hifiGetStatus: () => Promise<HiFiRuntimeStatus>;
  hifiProbeMpv: (customPath?: string) => Promise<HiFiRuntimeStatus>;
  hifiLoadAndPlay: (trackId: string, startSec?: number) => Promise<HiFiRuntimeStatus>;
  hifiCommand: (
    command: 'play' | 'pause' | 'seek' | 'stop' | 'fadeOut',
    value?: number
  ) => Promise<HiFiRuntimeStatus>;

  // Sprint 3 (T3.1 / T3.2 / T3.3): Dynamic Wallpaper Mode, Dual-Channel Video Export & Stage Gateway
  wallpaperGetDisplays: () => Promise<DisplayTopologyInfo[]>;
  wallpaperGetStatus: () => Promise<WallpaperRuntimeStatus>;
  wallpaperEnable: (options?: { displayId?: number | null; skipConfirm?: boolean }) => Promise<WallpaperRuntimeStatus>;
  wallpaperDisable: () => Promise<WallpaperRuntimeStatus>;

  videoExportGetCapabilities: () => Promise<VideoExportCapabilities>;
  videoExportStart: (request: VideoExportRequest) => Promise<VideoExportResult>;
  videoExportCancel: (jobId?: string) => Promise<{ cancelled: boolean }>;
  videoExportSaveFastMp4: (params: {
    bytes: Uint8Array;
    durationSec: number;
    defaultFileName: string;
    explicitPath?: string;
  }) => Promise<VideoExportResult>;

  stageGatewayGetStatus: () => Promise<StageGatewayStatus>;
  stageGatewayConfigure: (patch: Partial<StageGatewaySettings>) => Promise<StageGatewayStatus>;
  stageGatewayPublishState: (state: StageLiveStatePayload) => void;
  stageGatewayRotateCode: () => Promise<StageGatewayStatus>;

  // Sprint 4 (v2.0.0): Provider Reliability, Navidrome NAS, Transcode Fallback, Song Notes, Wrapped, Batch Enrich, Sync & MeloMod
  providerRunDiagnostics: () => Promise<ProviderDiagnosticReport>;
  providerGetCooldowns: () => Promise<ProviderCooldownStatus[]>;
  navidromeGetStatus: () => Promise<NavidromeConnectionStatus>;
  navidromeConfigure: (config: NavidromeServerConfig) => Promise<NavidromeConnectionStatus>;
  navidromeSync: () => Promise<{ playlists: Playlist[]; trackCount: number; status: NavidromeConnectionStatus }>;
  navidromeDisconnect: () => Promise<{ purgedPlaylists: number; purgedTracks: number }>;
  audioTranscodeFallback: (trackId: string) => Promise<TranscodeFallbackResult>;

  notesList: (trackId?: string) => Promise<SongNote[]>;
  notesAdd: (params: { trackId: string; timestampSec: number; lyricExcerpt: string; content: string; moodTag?: string | null }) => Promise<SongNote>;
  notesUpdate: (noteId: string, patch: { content?: string; moodTag?: string | null }) => Promise<SongNote | null>;
  notesDelete: (noteId: string) => Promise<void>;
  notesExportMarkdown: (trackId?: string) => Promise<{ saved: boolean; filePath?: string; markdown: string }>;

  wrappedGetSummary: (period: WrappedPeriod) => Promise<HarborWrappedSummary>;

  batchEnrichPreview: () => Promise<BatchEnrichPreview>;
  batchEnrichStart: (options: BatchEnrichOptions) => Promise<BatchEnrichProgress>;
  batchEnrichCancel: () => Promise<{ cancelled: boolean }>;

  syncGetStatus: () => Promise<SyncStatus>;
  syncConfigure: (
    patch: Partial<SyncSettings> & { authToken?: string; e2eePassphrase?: string }
  ) => Promise<SyncStatus>;
  syncRunNow: () => Promise<SyncRunResult>;

  meloModList: () => Promise<{ safeMode: boolean; mods: MeloModItem[] }>;
  meloModInspect?: (filePath?: string) => Promise<ModInspectResult>;
  meloModImport: (
    filePath?: string,
    options?: ModImportOptions
  ) => Promise<{ ok: boolean; mod?: MeloModItem; error?: string }>;
  meloModSetNativeApproval?: (
    modId: string,
    approved: boolean
  ) => Promise<{ ok: boolean; mod?: MeloModItem; error?: string }>;
  meloModSetEnabled: (modId: string, enabled: boolean) => Promise<{ safeMode: boolean; mods: MeloModItem[] }>;
  meloModRemove: (modId: string) => Promise<{ safeMode: boolean; mods: MeloModItem[] }>;
  meloModSetSafeMode: (safeMode: boolean) => Promise<{ safeMode: boolean; mods: MeloModItem[] }>;
  meloModGetBundle?: (modId: string) => Promise<ModBundlePayload>;
  meloModUpdateConfig?: (
    modId: string,
    patch: Record<string, string | number | boolean>
  ) => Promise<{ ok: boolean; mod?: MeloModItem; error?: string }>;
  meloModNetFetch?: (modId: string, req: ModNetFetchRequest) => Promise<ModNetFetchResponse>;
  meloModStorageGet?: (modId: string, key: string) => Promise<unknown>;
  meloModStorageSet?: (modId: string, key: string, value: unknown) => Promise<{ ok: boolean; error?: string }>;
  meloModStorageRemove?: (modId: string, key: string) => Promise<{ ok: boolean; error?: string }>;
  meloModStorageKeys?: (modId: string) => Promise<string[]>;
  meloModGetBridgeStatuses?: () => Promise<ModCompanionBridgeStatus[]>;
  meloModRestartBridge?: (modId: string) => Promise<{ ok: boolean; error?: string }>;
  meloModGetBridgeLogs?: (modId: string) => Promise<string[]>;
  onMeloModBridgeStatus?: (cb: (status: ModCompanionBridgeStatus) => void) => () => void;
  // Portable runtimes for Mod companion services (desktop only)
  meloModGetManagedRuntimes?: () => Promise<ModManagedRuntimeInfo[]>;
  meloModInstallRuntime?: (req: {
    runtime: 'python';
    versionRange?: string;
    modId?: string;
  }) => Promise<{ ok: boolean; runtime?: ModManagedRuntimeInfo; error?: string; cancelled?: boolean }>;
  meloModCancelRuntimeInstall?: (runtime?: 'python') => Promise<{ ok: boolean }>;
  meloModSelectCustomRuntimePath?: (req: {
    runtime: 'python';
    modId?: string;
    clear?: boolean;
  }) => Promise<{ ok: boolean; path?: string | null; version?: string; error?: string; cancelled?: boolean }>;
  meloModRemoveManagedRuntime?: (req: {
    runtime: 'python';
    version?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onMeloModRuntimeInstallProgress?: (cb: (progress: ModRuntimeInstallProgress) => void) => () => void;
  onMeloModOpenFile?: (cb: (filePath: string) => void) => () => void;

  // MeloUpdater (v2.2.0): Unified Online Check & One-Click Update
  updaterGetState: () => Promise<UpdateStateSnapshot>;
  updaterCheck: (options?: {
    manual?: boolean;
    channel?: UpdateChannel;
    feedUrls?: string[];
  }) => Promise<UpdateStateSnapshot>;
  updaterDownload: () => Promise<UpdateStateSnapshot>;
  updaterCancelDownload: () => Promise<UpdateStateSnapshot>;
  updaterInstallAndRestart: () => Promise<{ started: boolean; mode: InstallFlavor; message: string }>;
  updaterSkipVersion: (version: string | null) => Promise<UpdateStateSnapshot>;
  updaterUpdateSettings: (patch: Partial<UpdateSettings>) => Promise<UpdateSettings>;
  updaterRecoverPending?: (txId?: string) => Promise<{
    ok: boolean;
    blockedByRunningProcess?: boolean;
    restoredCount: number;
    deletedCount: number;
    verifiedCount: number;
    message: string;
    state?: UpdateStateSnapshot;
  }>;
  updaterDismissPendingRecovery?: (txId?: string) => Promise<UpdateStateSnapshot>;
  appConfirmInteractiveReady?: (proof?: {
    mountedRoot?: boolean;
    page?: string;
  }) => Promise<{ ok: boolean; readyMarkerWritten: boolean; reason?: string }>;

  // User Profile (v2.2.0): Custom Nickname, Signature & Managed Local Avatar
  profileUpdate: (patch: { nickname?: string; signature?: string }) => Promise<UserProfileSettings>;
  profileSaveAvatarDataUrl: (dataUrl: string) => Promise<{
    ok: boolean;
    profile: UserProfileSettings;
    avatarUrl: string | null;
    error?: string;
  }>;
  profileClearAvatar: () => Promise<{ ok: boolean; profile: UserProfileSettings }>;
  profileImportFromProvider: (provider?: ProviderId) => Promise<{
    ok: boolean;
    profile: UserProfileSettings;
    avatarUrl: string | null;
    sourceProvider?: ProviderId;
    message: string;
  }>;

  // Renderer Error & Crash Diagnostics (v3.3.2+)
  diagnosticsReportRendererError?: (payload: {
    source: string;
    message: string;
    stack?: string;
    componentStack?: string;
    route?: string;
  }) => void;

  // Event Subscriptions
  onEvent: (channel: string, listener: (payload: unknown) => void) => () => void;
}
