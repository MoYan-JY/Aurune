// SPDX-License-Identifier: GPL-3.0-only

import type {
  AcousticProfile,
  AiProposal,
  AndroidDeviceHealth,
  AppSettings,
  AudioAnalysisRuntimeStatus,
  BatchEnrichProgress,
  DailyRecommendationsResult,
  DisplayTopologyInfo,
  HiFiRuntimeStatus,
  HostCapabilities,
  InstallLocationNotice,
  ListeningLogSummary,
  LocalWeatherInfo,
  MasterFxPresetId,
  MeloModItem,
  ModInspectResult,
  ModSourceTrackCandidate,
  NavidromeConnectionStatus,
  OnboardingGuideKey,
  ParsedLyrics,
  PerformanceTelemetry,
  PlayableAlternativeCandidate,
  Playlist,
  ProviderAccountStatus,
  ProviderDiagnosticReport,
  ProviderId,
  QueueItem,
  QueueOrigin,
  ScanProgressEvent,
  SleepTimerState,
  SongNote,
  SoundscapeRecipeId,
  SoundscapeSettings,
  StageGatewaySettings,
  StageGatewayStatus,
  SyncRunResult,
  SyncStatus,
  Track,
  TrackBeatGrid,
  TrackMoodTheme,
  TrackRhythmEmotionVerdict,
  UpdateChannel,
  UpdateSettings,
  UpdateStateSnapshot,
  VisualSettings,
  WallpaperEngineItem,
  WallpaperRuntimeStatus,
} from '@meloharbor/shared';
import type { PlannedNextTarget, PlaybackQueueSource } from '../../utils/playbackQueuePlanner';
import type { RealtimeAudioMetrics } from '../../audio/AudioCraftEngine';

export type PageId = 'home' | 'library' | 'stage';
export type MeCenterTabId = 'profile' | 'theme' | 'audio' | 'system';

export interface LibraryNavigationTarget {
  tab: 'all' | 'playlists' | 'providers' | 'mod_sources';
  searchKeyword?: string;
  modId?: string;
  nonce: number;
}

export interface MeCenterTarget {
  tab: MeCenterTabId;
  focusAiApiKey?: boolean;
  nonce: number;
}

export interface ToastNotice {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'warn';
  /** A button in the toast, such as 撤销 */
  action?: { label: string; run: () => void };
}

export interface PlayerStoreState {
  ready: boolean;
  page: PageId;
  settings: AppSettings;
  builtinAssets: {
    harborImage: string;
    tideImage: string;
    harborVideo: string;
    demoTracksDir: string;
  };
  gpuInfo: {
    adapter: string;
    isDiscrete: boolean;
    recommendedTier: AppSettings['visual']['qualityTier'];
    gpuClass?: 'discrete' | 'integrated' | 'software';
    isSoftwareRenderer?: boolean;
    onBattery?: boolean;
    hardwareAcceleration?: boolean;
    mobileHealth?: AndroidDeviceHealth;
  };
  androidHealth: AndroidDeviceHealth | null;
  stageDrsScale: number;
  capabilities: HostCapabilities;
  webPendingFolderCount: number;

  // Core data
  tracks: Track[];
  playlists: Playlist[];
  deletedTracks: Track[];
  deletedPlaylists: Playlist[];
  queueItems: QueueItem[];
  playNextQueueIds: Record<string, string>; // trackId -> queueItemId for Play Next add/cancel toggle
  pinnedNextQueueIds: string[]; // queueItemIds manually dragged/reordered into up-next block
  currentQueueItemId: string | null;
  playbackSource: PlaybackQueueSource;
  plannedNextTarget: PlannedNextTarget | null;
  pendingAutoSkip: {
    trackId: string;
    title: string;
    reason: string;
    expiresAtMs: number;
    delayMs: number;
    source?: 'default' | 'mod_no_match';
    minSimilarity?: number;
  } | null;
  currentTrack: Track | null;
  currentCoverUrl: string | null;
  adaptiveCoverHex: string | null;
  currentMoodTheme: TrackMoodTheme | null;
  localWeather: LocalWeatherInfo | null;
  currentAcoustic: AcousticProfile | null;
  currentBeatGrid: TrackBeatGrid | null;
  currentRhythmVerdict: TrackRhythmEmotionVerdict | null;
  analyzingRhythmTrackId: string | null;
  analysisStatus: AudioAnalysisRuntimeStatus | null;
  hifiStatus: HiFiRuntimeStatus | null;
  wallpaperStatus: WallpaperRuntimeStatus | null;
  wallpaperDisplays: DisplayTopologyInfo[];
  wallpaperOccluded: boolean;
  stageGatewayStatus: StageGatewayStatus | null;
  lyrics: ParsedLyrics | null;
  translatingLyrics: boolean;
  trueSyncCalibrating: boolean;
  trackLyricOffsetMs: number;
  activeLyricIndex: number;
  isChorusActive: boolean;
  recentTracks: Track[];
  listeningSummary: ListeningLogSummary | null;
  dailyRecommendations: DailyRecommendationsResult | null;
  dailyRecommendationsLoading: boolean;
  dailyRecommendationsSeed: number;
  providerAccounts: ProviderAccountStatus[];
  wallpaperEngineItems: WallpaperEngineItem[];
  wallpaperEngineRoot: string | null;

  // Four Anti-Race Transaction Locks
  playbackEpoch: number;
  backdropToken: number;
  queueEpoch: number;

  // Live Playback Clock & State
  playing: boolean;
  positionSec: number;
  durationSec: number;
  loopA: number | null;
  loopB: number | null;
  sleepTimer: SleepTimerState;

  // UI Overlays & Panels
  scenePanelOpen: boolean;
  sceneLiveScrubbing: boolean;
  /** Requested section for the settings panel; consumed and cleared on open. */
  scenePanelTab: 'theme' | 'visual' | 'audio' | 'system' | null;
  scenePanelFocusAiApiKey: boolean;
  mePanelOpen: boolean;
  meCenterTarget: MeCenterTarget | null;
  queueOpen: boolean;
  stageDirectoryOpen: boolean;
  commandBarOpen: boolean;
  aiDrawerOpen: boolean;
  perfHudOpen: boolean;
  lyricPosterOpen: boolean;
  stageWorkbenchOpen: boolean;
  stemPopoverOpen: boolean;
  soundscapePopoverOpen: boolean;
  immersivePopoverOpen: boolean;
  acousticLabOpen: boolean;
  songNotesModalOpen: boolean;
  songNotesTargetTrack: Track | null;
  wrappedModalOpen: boolean;
  batchEnrichModalOpen: boolean;
  batchEnrichProgress: BatchEnrichProgress | null;
  navidromeStatus: NavidromeConnectionStatus | null;
  providerDiagnostics: ProviderDiagnosticReport | null;
  syncStatus: SyncStatus | null;
  meloMods: MeloModItem[];
  meloModSafeMode: boolean;
  pendingModInspect: ModInspectResult | null;
  modImportedTracks: Array<{
    modId?: string;
    playlistName: string;
    isFavorite?: boolean;
    addedAt?: string;
    candidate: ModSourceTrackCandidate;
  }>;
  modPlaybackQueue: Array<{ modId: string; candidate: ModSourceTrackCandidate }>;
  modQueueIndex: number;
  modSearchPrefillKeyword: string;
  modSearchPrefillModId: string;
  libraryNavigationTarget: LibraryNavigationTarget | null;
  currentTrackNotes: SongNote[];
  desktopLyricsOpen: boolean;
  desktopLyricsLocked: boolean;
  miniCapsuleOpen: boolean;
  taskbarWidgetOpen: boolean;
  windowMaximized: boolean;
  windowFullscreen: boolean;
  windowMinimized: boolean;
  backdropLuminance: number; // 0 (dark) .. 1 (bright snow)
  scanProgress: ScanProgressEvent | null;

  // AI Copilot 3.0 state
  aiLoading: boolean;
  aiProposal: AiProposal | null;
  aiEnvUndoSnapshot: {
    visual: Pick<VisualSettings, 'scene' | 'startidePreset'>;
    soundscape: SoundscapeSettings;
  } | null;
  aiPreviewActive: boolean;
  aiPreviewTrack: Track | null;
  aiPreviewRemainingSec: number;

  // Performance & Toast
  telemetry: PerformanceTelemetry | null;
  toasts: ToastNotice[];
  activeVideoElementRef: HTMLVideoElement | null;

  // MeloUpdater & User Profile (v2.2.0) + VIP Trial Alternative Prompt & Online Resolving State (v2.3.0)
  updaterState: UpdateStateSnapshot | null;
  updateActionPending: 'checking' | 'downloading' | 'installing' | null;
  updateModalOpen: boolean;
  updateBannerDismissed: boolean;
  platform: string;
  installLocationNotice: InstallLocationNotice | null;
  dismissInstallLocationNotice: () => void;
  userAvatarUrl: string | null;
  resolvingTrack: {
    trackId: string;
    title: string;
    source: Track['source'];
  } | null;
  vipTrialPrompt: {
    open: boolean;
    promptSeq?: number;
    triggerKind?: 'vip_trial' | 'unplayable';
    track: Track;
    queueItemId: string;
    sourceProviderName: string;
    reason: string;
    trialUrl: string | null;
    loading: boolean;
    searchedSources: string[];
    candidates: PlayableAlternativeCandidate[];
    autoPlay?: {
      candidate: PlayableAlternativeCandidate;
      expiresAtMs: number;
      delayMs: number;
      minSimilarity: number;
    } | null;
    autoPlayCancelledReason?: 'user_interaction' | 'user_button' | null;
    autoSkipCancelledReason?: 'user_interaction' | 'user_button' | null;
    pendingListPlay?: {
      trackIds: string[];
      startTrackId: string;
      origin: QueueOrigin;
      goToStage: boolean;
      playbackSource?: PlaybackQueueSource;
      trackHints?: Track[];
    } | null;
  } | null;

  // Actions
  bootstrap: () => Promise<void>;
  navigate: (page: PageId) => void;
  setScenePanelOpen: (open: boolean) => void;
  setSceneLiveScrubbing: (active: boolean) => void;
  openScenePanel: (tab: 'theme' | 'visual' | 'audio' | 'system', options?: { focusAiApiKey?: boolean }) => void;
  consumeScenePanelTab: () => void;
  setMePanelOpen: (open: boolean) => void;
  openMeCenter: (tab: MeCenterTabId, options?: { focusAiApiKey?: boolean }) => void;
  clearMeCenterTarget: () => void;
  setQueueOpen: (open: boolean) => void;
  setStageDirectoryOpen: (open: boolean) => void;
  setCommandBarOpen: (open: boolean) => void;
  setAiDrawerOpen: (open: boolean) => void;
  setPerfHudOpen: (open: boolean) => void;
  setLyricPosterOpen: (open: boolean) => void;
  setStageWorkbenchOpen: (open: boolean) => void;
  setStemPopoverOpen: (open: boolean) => void;
  setSoundscapePopoverOpen: (open: boolean) => void;
  setImmersivePopoverOpen: (open: boolean) => void;
  setAcousticLabOpen: (open: boolean) => void;
  toggleMasterFxAbBypass: () => Promise<void>;
  refreshAnalysisStatus: () => Promise<void>;
  applyPitchSemitones: (semitones: number) => Promise<void>;
  applySoundscapeRecipe: (recipeId: SoundscapeRecipeId) => Promise<void>;
  probeHiFiMpv: (customPath?: string) => Promise<HiFiRuntimeStatus>;
  toggleHiFiMode: (enabled: boolean) => Promise<void>;
  setBackdropLuminance: (lum: number) => void;
  setAdaptiveCoverHex: (hex: string | null) => void;
  setLocalWeather: (weather: LocalWeatherInfo | null) => void;
  adjustTrackLyricOffset: (deltaMs: number) => Promise<void>;
  recalibrateCurrentTrackLyrics: () => Promise<void>;
  startCalibrationBeat: () => Promise<{ ok: boolean; beatPeriodMs: number; startAudioCtxTimeSec: number; getPhaseMs: () => number } | null>;
  stopCalibrationBeat: () => void;
  getActiveOutputDeviceKey: () => string;
  saveCalibratedDeviceLatencyMs: (latencyTrimMs: number) => Promise<void>;
  refreshTrackMoodTheme: (force?: boolean) => Promise<void>;
  setActiveVideoElementRef: (el: HTMLVideoElement | null) => void;
  pushToast: (message: string, tone?: ToastNotice['tone'], action?: ToastNotice['action']) => void;
  dismissToast: (id: string) => void;
  holdToasts: (held: boolean) => void;

  // Settings & Visual
  updateVisualSettings: (patch: Partial<AppSettings['visual']>) => Promise<void>;
  applyAutoStageForCurrentTrack: (options?: { silent?: boolean; onlyIfArchetypeChanged?: boolean }) => Promise<void>;
  updateAudioSettings: (patch: Partial<AppSettings['audio']>) => Promise<void>;
  updateDesktopSettings: (patch: Partial<AppSettings['desktop']>) => Promise<void>;
  pickBackgroundImage: () => Promise<void>;
  pickCurrentTrackCover: () => Promise<void>;
  bumpBackdropToken: () => number;
  setStageDrsScale: (scale: number) => void;

  // Library & Playlists & Queue
  refreshLibrary: () => Promise<void>;
  refreshQueue: () => Promise<void>;
  refreshAccounts: () => Promise<void>;
  importAudioFiles: () => Promise<void>;
  importAudioFolder: () => Promise<void>;
  importDroppedPaths: (paths: string[]) => Promise<void>;
  deleteTracks: (trackIds: string[], label?: string) => Promise<void>;
  restoreTrack: (trackId: string) => Promise<void>;
  permanentlyDeleteTrack: (trackId: string) => Promise<void>;
  deletePlaylist: (playlistId: string, name?: string) => Promise<void>;
  restorePlaylist: (playlistId: string) => Promise<void>;
  permanentlyDeletePlaylist: (playlistId: string) => Promise<void>;
  restoreAllDeleted: () => Promise<void>;
  emptyDeletedTrash: () => Promise<void>;
  playTrackFromList: (
    trackIds: string[],
    startTrackId: string,
    origin?: QueueOrigin,
    goToStage?: boolean,
    trackHints?: Track[],
    options?: {
      playbackSource?: PlaybackQueueSource;
      isAutoSkip?: boolean;
      isAutoAdvance?: boolean;
      skipUnplayableTakeover?: boolean;
    }
  ) => Promise<void>;
  enqueuePlayNext: (trackId: string, title?: string) => Promise<void>;
  playQueueItem: (
    queueItemId: string,
    autoPlay?: boolean,
    startSec?: number,
    options?: {
      allowTrialPreview?: boolean;
      preResolved?: ResolvedPlayableStream;
      isAutoSkip?: boolean;
      isAutoAdvance?: boolean;
      skipHistoryPush?: boolean;
      skipUnplayableTakeover?: boolean;
      fromQueueDrawer?: boolean;
    }
  ) => Promise<boolean>;
  togglePlay: () => Promise<void>;
  stepTrack: (delta: -1 | 1, options?: { isAutoSkip?: boolean }) => Promise<void>;
  suspendPendingAutoSkipTimer: () => void;
  cancelAutoSkip: (reason?: 'user_interaction' | 'user_button') => void;
  skipNowFromAutoSkip: () => Promise<void>;
  seekTo: (sec: number) => void;
  replayCurrentLine: () => void;
  toggleAbLoopPoint: () => void;
  clearAbLoop: () => void;
  clearQueue: () => Promise<void>;
  removeQueueItem: (queueItemId: string) => Promise<void>;
  /** Puts songs back that were just taken out of the queue; `at` is the place of a single song. */
  restoreQueueItems: (items: QueueItem[], at?: number) => Promise<void>;
  reorderQueue: (fromIdx: number, toIdx: number) => Promise<{ pinnedMovedItem: boolean; movedTitle?: string } | void>;
  toggleFavorite: (trackId: string, trackHint?: Track) => Promise<void>;

  // Providers (M3)
  loginProvider: (provider: ProviderId) => Promise<void>;
  syncProviderPlaylists: (provider: ProviderId) => Promise<void>;
  syncAllProviders: () => Promise<void>;
  logoutProvider: (provider: ProviderId) => Promise<void>;
  logoutAllAccounts: () => Promise<{ ok: boolean; clearedProviders: number; message: string } | null>;
  loadDailyRecommendations: (options?: { forceRefresh?: boolean; nextBatch?: boolean }) => Promise<void>;

  // AI Copilot (M4)
  askAiCopilot: (prompt: string) => Promise<void>;
  previewAiCandidate: (track: Track) => Promise<void>;
  stopAiPreview: () => void;
  applyAiProposal: (trackIds: string[]) => Promise<void>;
  undoAiProposal: () => Promise<void>;

  // Overlays & Sleep Timer (M5)
  toggleDesktopLyrics: () => Promise<void>;
  toggleDesktopLyricsLock: () => Promise<void>;
  toggleMiniCapsule: () => Promise<void>;
  toggleTaskbarWidget: (forceOpen?: boolean) => Promise<void>;
  translateCurrentTrackLyrics: (options?: { force?: boolean; silent?: boolean }) => Promise<void>;
  toggleLyricTranslation: () => Promise<void>;
  setSleepTimer: (mode: SleepTimerState['mode'], minutes?: number) => Promise<void>;
  scanWallpaperEngine: (customRoot?: string) => Promise<void>;
  sampleAudioMetrics: () => RealtimeAudioMetrics;

  // Sprint 3 (T3.1 / T3.3): Dynamic Wallpaper Mode & Stage Gateway
  refreshWallpaperState: () => Promise<void>;
  toggleWallpaperMode: (displayId?: number | null) => Promise<void>;
  refreshStageGateway: () => Promise<void>;
  configureStageGateway: (patch: Partial<StageGatewaySettings>) => Promise<void>;
  rotateStageGatewayCode: () => Promise<void>;

  // Sprint 4 (v2.0.0): Diagnostics, Navidrome, Song Notes, Wrapped, Batch Enrich, Sync, MeloMod & Micro-Guides
  openSongNotesModal: (track?: Track | null) => void;
  closeSongNotesModal: () => void;
  setWrappedModalOpen: (open: boolean) => void;
  setBatchEnrichModalOpen: (open: boolean) => void;
  refreshTrackNotes: (trackId?: string) => Promise<void>;
  refreshNavidromeStatus: () => Promise<void>;
  refreshSyncStatus: () => Promise<void>;
  runCloudSync: () => Promise<SyncRunResult>;
  refreshMeloMods: () => Promise<void>;
  setPendingModInspect: (inspected: ModInspectResult | null) => void;
  inspectAndPromptModFile: (filePath?: string) => Promise<void>;
  setModSearchPrefillKeyword: (keyword: string) => void;
  setModSearchPrefill: (keyword: string, modId?: string) => void;
  navigateToLibraryTab: (target: Omit<LibraryNavigationTarget, 'nonce'>) => void;
  clearLibraryNavigationTarget: () => void;
  playExternalModStream: (params: {
    modId: string;
    candidate: ModSourceTrackCandidate;
    streamUrl: string;
    goToStage?: boolean;
    preserveModQueue?: boolean;
    preserveUnifiedQueue?: boolean;
    queueItemId?: string | null;
    startPositionSec?: number;
    isAutoSkip?: boolean;
  }) => Promise<boolean>;
  playModTrackCandidate: (
    modId: string,
    candidate: ModSourceTrackCandidate,
    opts?: {
      goToStage?: boolean;
      preserveModQueue?: boolean;
      preserveUnifiedQueue?: boolean;
      queueItemId?: string | null;
      startPositionSec?: number;
      isAutoSkip?: boolean;
    }
  ) => Promise<boolean>;
  playModQueue: (
    modId: string,
    candidates: ModSourceTrackCandidate[],
    startIndex?: number
  ) => Promise<boolean>;
  enqueueModTrack: (modId: string, candidate: ModSourceTrackCandidate) => void;
  importExternalModTracks: (
    playlistName: string,
    tracks: ModSourceTrackCandidate[],
    modId?: string
  ) => Promise<{ imported: number }>;
  removeExternalModTrack: (playlistName: string, candidateId: string) => void;
  clearExternalModTracks: () => void;
  runProviderDiagnostics: () => Promise<ProviderDiagnosticReport>;
  markOnboardingSeen: (key: OnboardingGuideKey) => Promise<void>;
  resetOnboardingGuides: () => Promise<void>;

  // MeloUpdater & User Profile (v2.2.0)
  setUpdateModalOpen: (open: boolean) => void;
  dismissUpdateBanner: () => void;
  refreshUpdaterState: () => Promise<void>;
  checkForUpdates: (options?: {
    manual?: boolean;
    channel?: UpdateChannel;
    feedUrls?: string[];
  }) => Promise<UpdateStateSnapshot>;
  downloadUpdate: () => Promise<void>;
  cancelUpdateDownload: () => Promise<void>;
  installUpdateAndRestart: () => Promise<void>;
  skipAvailableUpdate: () => Promise<void>;
  updateUpdaterSettings: (patch: Partial<UpdateSettings>) => Promise<void>;

  updateUserProfile: (patch: { nickname?: string; signature?: string }) => Promise<void>;
  saveUserAvatarDataUrl: (dataUrl: string) => Promise<boolean>;
  clearUserAvatar: () => Promise<void>;
  importProfileFromProvider: (provider?: ProviderId) => Promise<void>;
  webSetGatewayUrl: (url: string) => Promise<void>;
  webRestoreFolderPermissions: () => Promise<void>;

  // VIP Trial Interception & One-Click Playable Alternatives (v2.3.0)
  closeVipTrialPrompt: () => void;
  suspendVipAlternativeAutoPlayTimer: () => void;
  cancelVipAlternativeAutoPlay: (reason?: 'user_interaction' | 'user_button') => void;
  continuePlayingTrialPreview: () => Promise<void>;
  playAlternativeTrack: (
    candidate: PlayableAlternativeCandidate,
    options?: { triggeredByAutoPlay?: boolean }
  ) => Promise<void>;
  triggerVipTrialAlternativePrompt: (
    track: Track,
    queueItemId: string,
    reason?: string,
    trialUrl?: string | null,
    pendingListPlay?: {
      trackIds: string[];
      startTrackId: string;
      origin: QueueOrigin;
      goToStage: boolean;
      playbackSource?: PlaybackQueueSource;
      trackHints?: Track[];
    } | null,
    options?: {
      triggerKind?: 'vip_trial' | 'unplayable';
      expectedEpoch?: number;
    }
  ) => Promise<void>;
}

export interface ResolvedPlayableStream {
  url: string | null;
  reason?: string;
  isTrial?: boolean;
  playability?: Track['playability'];
  localRedirectTrack?: Track;
}

export interface ModImportedTrackEntry {
  modId?: string;
  playlistName: string;
  isFavorite?: boolean;
  addedAt?: string;
  candidate: ModSourceTrackCandidate;
}

export type StoreSet = (
  partial:
    | PlayerStoreState
    | Partial<PlayerStoreState>
    | ((state: PlayerStoreState) => PlayerStoreState | Partial<PlayerStoreState>),
  replace?: false
) => void;

export type StoreGet = () => PlayerStoreState;

export type PendingListPlayContext = NonNullable<
  NonNullable<PlayerStoreState['vipTrialPrompt']>['pendingListPlay']
>;

export interface StoreSliceCallbacks {
  recomputePlannedNext: (options?: { forceReplan?: boolean; triggerPreload?: boolean }) => PlannedNextTarget | null;
  cancelPendingAutoSkip: (resetConsecutive?: boolean, markEpochDismissed?: boolean) => void;
  suspendPendingVipAutoPlayTimer: () => void;
  cancelPendingVipAutoPlay: (reason?: 'user_interaction' | 'user_button') => void;
  scheduleUnplayableAutoSkip: (
    track: Track | null,
    reason: string,
    expectedEpoch?: number,
    options?: {
      delayMsOverride?: number;
      source?: 'default' | 'mod_no_match';
      minSimilarity?: number;
      anchorPromptSeq?: number;
      anchorQueueItemId?: string | null;
      pendingListPlay?: PendingListPlayContext | null;
      silentToast?: boolean;
    }
  ) => void;
  executeSkipAfterPrompt: (
    promptSnap: PlayerStoreState['vipTrialPrompt'],
    options: { isAutoSkip: boolean }
  ) => Promise<void>;
  syncPausedTrackOverlays: (track: Track | null, estDurSec: number) => void;
}
