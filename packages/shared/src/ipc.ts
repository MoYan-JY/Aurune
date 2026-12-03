import type {
  AcousticProfile,
  AiProposal,
  AiSettings,
  AppSettings,
  AudioAnalysisRuntimeStatus,
  HiFiRuntimeStatus,
  ListeningLogSummary,
  LocalWeatherInfo,
  MeloScenePack,
  OnnxModelStatus,
  ParsedLyrics,
  PerformanceTelemetry,
  Playlist,
  ProviderAccountStatus,
  ProviderId,
  ProviderStreamResolution,
  QueueItem,
  QueueOrigin,
  QueueSnapshot,
  RelocateReport,
  SceneId,
  SleepTimerState,
  Track,
  TrackBeatGrid,
  TrackLyricPrefs,
  TrackMoodTheme,
  DisplayTopologyInfo,
  StageGatewaySettings,
  StageGatewayStatus,
  StageLiveStatePayload,
  VideoExportCapabilities,
  VideoExportRequest,
  VideoExportResult,
  WallpaperEngineItem,
  WallpaperRuntimeStatus,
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
  title: string;
  artist: string;
  playing: boolean;
  locked: boolean;
  fontSize: number;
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
    userDataDir: string;
    gpuInfo: { adapter: string; isDiscrete: boolean; recommendedTier: AppSettings['visual']['qualityTier'] };
  }>;
  windowControl: (action: 'minimize' | 'maximize' | 'unmaximize' | 'toggleMaximize' | 'fullscreen' | 'close' | 'showMain') => Promise<void>;
  getWindowState: () => Promise<{ maximized: boolean; fullscreen: boolean; minimized: boolean }>;
  toggleMiniCapsule: (open?: boolean) => Promise<boolean>;
  toggleDesktopLyrics: (open?: boolean) => Promise<boolean>;
  setDesktopLyricsLocked: (locked: boolean) => Promise<boolean>;
  broadcastDesktopLyrics: (payload: DesktopLyricBroadcast) => void;
  broadcastMiniCapsule: (payload: MiniCapsuleState) => void;
  sendPlaybackCommandFromOverlay: (cmd: 'toggle' | 'prev' | 'next' | 'showMain' | 'toggleLyricsLock' | 'closeMini') => void;
  updateSmtc: (payload: SmtcTrackPayload) => void;
  getTelemetry: () => Promise<PerformanceTelemetry>;
  triggerMemoryTrim: () => Promise<{ trimmed: boolean }>;
  getLocalWeather: (customCity?: string, forceRefresh?: boolean) => Promise<LocalWeatherInfo | null>;

  // Media URL builder & secure file dialogs
  toLocalMediaUrl: (filePath: string) => Promise<string>;
  pickFiles: (kind: 'audio' | 'folder' | 'image' | 'video' | 'meloscene' | 'save_meloscene' | 'save_png' | 'cover') => Promise<string[]>;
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
  libraryToggleFavorite: (trackId: string) => Promise<Track | null>;
  libraryUpdateTrackMeta: (trackId: string, patch: TrackMetadataPatch) => Promise<Track | null>;
  libraryEnsureTrackCover: (trackId: string) => Promise<Track | null>;
  libraryRescanMissingCovers: () => Promise<{ checked: number; extracted: number }>;
  libraryRelocateMissing: (searchFolder: string) => Promise<RelocateReport>;
  libraryAddWatchedFolder: (folder: string) => Promise<string[]>;
  libraryRemoveWatchedFolder: (folder: string) => Promise<string[]>;
  libraryGetAcousticProfile: (trackId: string) => Promise<AcousticProfile | null>;
  libraryTriggerAnalysis: (trackIds?: string[]) => Promise<{ queued: number }>;
  libraryRecordPlayHistory: (trackId: string, sceneUsed: SceneId, listenedMs: number) => Promise<void>;
  libraryGetListeningSummary: () => Promise<ListeningLogSummary>;
  libraryGetRecentTracks: (limit?: number) => Promise<Track[]>;

  playlistList: () => Promise<Playlist[]>;
  playlistCreate: (name: string, coverOverride?: string | null) => Promise<Playlist>;
  playlistRename: (playlistId: string, name: string) => Promise<Playlist | null>;
  playlistDelete: (playlistId: string) => Promise<void>;
  playlistGetTracks: (playlistId: string) => Promise<Track[]>;
  playlistAddTracks: (playlistId: string, trackIds: string[]) => Promise<void>;
  playlistRemoveTrack: (playlistId: string, trackId: string) => Promise<void>;
  playlistReorderTracks: (playlistId: string, orderedTrackIds: string[]) => Promise<void>;

  queueGet: () => Promise<QueueSnapshot>;
  queueSetTracks: (trackIds: string[], startTrackId?: string | null, origin?: QueueOrigin) => Promise<QueueSnapshot>;
  queueEnqueue: (trackIds: string[], mode: 'next' | 'end', origin?: QueueOrigin, aiProposalId?: string | null) => Promise<QueueSnapshot>;
  queueRemoveItem: (queueItemId: string) => Promise<QueueSnapshot>;
  queueReorder: (fromIndex: number, toIndex: number) => Promise<QueueSnapshot>;
  queueClear: () => Promise<QueueSnapshot>;
  queueSetCurrent: (queueItemId: string | null) => Promise<QueueSnapshot>;

  // Lyrics & Per-Track Prefs
  lyricsLoadForTrack: (trackId: string) => Promise<ParsedLyrics | null>;
  lyricsSearchOnlineAndSave: (trackId: string, query?: string) => Promise<{ saved: boolean; lyrics: ParsedLyrics | null; savedPath?: string; message: string }>;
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
  providerSyncPlaylists: (provider: ProviderId) => Promise<{ playlists: Playlist[]; trackCount: number; account: ProviderAccountStatus }>;
  providerSearch: (query: string, providers?: ProviderId[]) => Promise<Track[]>;
  providerResolveStream: (trackId: string, playbackEpoch: number) => Promise<ProviderStreamResolution>;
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
    command: 'play' | 'pause' | 'seek' | 'stop',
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

  // Event Subscriptions
  onEvent: (channel: string, listener: (payload: unknown) => void) => () => void;
}
