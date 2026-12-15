// SPDX-License-Identifier: GPL-3.0-only

import { create } from 'zustand';
import { isInstrumentalLyrics } from '../lyrics/instrumental';
import { LiveBypassVocalAligner, alignLyricsWithAudioUrl } from '../lyrics/vocalOnsetAligner';
import { isAlreadyCalibratedV3, runTrueSyncCalibrationOrAlignment } from '../lyrics/trueSyncPipeline';
import { getModRuntime, resolveModLyricsFallback } from '../mods/modRuntimeBridge';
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
  MacMenuBarLyricsMode,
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
  StageLiveStatePayload,
  StageRemoteCommand,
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
import {
  BUILTIN_LYRIC_LAYERS,
  BUILTIN_STAGE_MODE_IDS,
  buildHybridDailyRecommendations,
  DEFAULT_APP_SETTINGS,
  DEFAULT_MASTER_FX_SETTINGS,
  getLocalDateKey,
  STAGE_MODE_MANIFEST,
  analyzeTrackRhythmAndEmotion,
  buildMasterFxFromPreset,
  computeEffectiveLyricMs,
  computeLyricsStructureHash,
  isAllowedModStreamUrl,
  lyricMsToAudioPosSec,
  mergeTracksBySong,
  resolveLyricFontCss,
  resolveVipCrossSourceModConfig,
  selectAutoPlayAlternativeCandidate,
  selectAutoStageForTrack,
  TRUE_SYNC_ALIGNER_VERSION,
} from '@meloharbor/shared';
import {
  AUTO_SKIP_UNPLAYABLE_DELAY_MS,
  MAX_CONSECUTIVE_AUTO_SKIPS,
  computePinnedNextAfterReorder,
  planManualStepTrack,
  planNextTrack,
  resolveCurrentQueueIndex,
  type PlannedNextTarget,
  type PlaybackQueueSource,
} from '../utils/playbackQueuePlanner';
import { AudioCraftEngine, type RealtimeAudioMetrics } from '../audio/AudioCraftEngine';
import { beatClockPublisher, playbackClock } from '../audio/playbackClock';
import { computeLineTimingRev } from '../stage/core/lyricTokenEngine';
import { SOUNDSCAPE_RECIPES } from '../audio/SoundscapeMixer';
import {
  getStageModeEntry,
  listRegisteredStageModes,
  registerDynamicStageMode,
  unregisterDynamicStageMode,
} from '../stage/registry';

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
}

interface PlayerStoreState {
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
  pushToast: (message: string, tone?: ToastNotice['tone']) => void;
  dismissToast: (id: string) => void;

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

interface ResolvedPlayableStream {
  url: string | null;
  reason?: string;
  isTrial?: boolean;
  playability?: Track['playability'];
  localRedirectTrack?: Track;
}

let audioEngine: AudioCraftEngine | null = null;
let lastSavedPosTs = 0;
let lastSmtcTrackId = '';
let lastSmtcDurationSec = 0;
let lastSmtcSyncedPosSec = 0;
let lastSmtcSyncedAt = 0;
let currentPlayStartedAt = 0;
let currentPlayedTrackId: string | null = null;
let pendingPlayRequestSeq = 0;
let pendingStepQueueItemId: string | null = null;
let vipAutoPlayTimer: ReturnType<typeof setTimeout> | null = null;
let vipAutoPlayToken = 0;
let activeAlternativeTrackId: string | null = null;
const modTakeoverAttemptedEpochs = new Set<number>();
let dailyRecommendReqSeq = 0;
const inFlightFavoriteTrackIds = new Set<string>();
let vipPromptSeq = 0;
const MAX_RECENT_AUTO_STAGE_KEYS = 48;
const recentAutoStageKeys: string[] = [];
let autoStageRotationNonce = 0;
let lastAutoStageTrackId: string | null = null;
let lastAutoStageArchetype: string | null = null;

function computeDiscreteLyricState(
  lyrics: ParsedLyrics | null,
  timeSec: number,
  totalOffsetMs: number
): { activeLyricIndex: number; isChorusActive: boolean } {
  if (!lyrics || lyrics.lines.length === 0) {
    return { activeLyricIndex: -1, isChorusActive: false };
  }
  const tMs = computeEffectiveLyricMs({
    audiblePosSec: timeSec,
    lrcOffsetMs: lyrics.offsetMs,
    audioClipStartMs: lyrics.audioClipStartMs,
    masterShiftMs: lyrics.masterShiftMs,
    userOffsetMs: totalOffsetMs,
  });
  let idx = -1;
  for (let i = 0; i < lyrics.lines.length; i++) {
    if (lyrics.lines[i].startMs <= tMs) idx = i;
    else break;
  }
  const activeLine = idx >= 0 ? lyrics.lines[idx] : null;
  return {
    activeLyricIndex: idx,
    isChorusActive: Boolean(activeLine?.isChorus),
  };
}

function hasStudioVerbatimLyrics(lyrics: ParsedLyrics | null | undefined): boolean {
  if (!lyrics || !Array.isArray(lyrics.lines) || lyrics.lines.length === 0) return false;
  // A21: Heuristic acoustic / live-bypass estimates must NEVER masquerade as authentic studio verbatim timings
  if (
    lyrics.verbatimSource === 'acoustic_estimated' ||
    lyrics.verbatimSource === 'uniform_fallback'
  ) {
    return false;
  }
  let nonEmpty = 0;
  let verbatimLines = 0;
  for (const line of lyrics.lines) {
    if (!line.text || !line.text.trim()) continue;
    nonEmpty++;
    if (Array.isArray(line.words) && line.words.length >= 2) {
      const first = line.words[0];
      const last = line.words[line.words.length - 1];
      if (last.endMs > first.startMs) verbatimLines++;
    }
  }
  return nonEmpty > 0 && verbatimLines / nonEmpty >= 0.4;
}

function mergeVerbatimUpgrade(current: ParsedLyrics | null, upgraded: ParsedLyrics): ParsedLyrics {
  const withProvenance: ParsedLyrics = {
    ...upgraded,
    verbatimSource: upgraded.verbatimSource ?? 'cross_source_verbatim',
    alignmentConfidence: upgraded.alignmentConfidence ?? 1,
  };
  if (!current || current.lines.length === 0) return withProvenance;
  // Preserve existing translations if upgraded lines lack them
  const mergedLines = withProvenance.lines.map((uLine) => {
    if (uLine.translation) return uLine;
    const matched = current.lines.find(
      (c) => Math.abs(c.startMs - uLine.startMs) <= 1800 && c.translation
    );
    return matched?.translation ? { ...uLine, translation: matched.translation } : uLine;
  });
  return {
    ...withProvenance,
    lines: mergedLines,
  };
}

function getLyricLineAt(lyrics: ParsedLyrics | null, timeSec: number, offsetMs: number): {
  current: string;
  next: string;
  translation: string;
  activeLine: ParsedLyrics['lines'][number] | null;
} {
  if (!lyrics || lyrics.lines.length === 0) {
    return { current: '', next: '', translation: '', activeLine: null };
  }
  const { activeLyricIndex: idx } = computeDiscreteLyricState(lyrics, timeSec, offsetMs);
  if (idx < 0) {
    return { current: '', next: lyrics.lines[0]?.text ?? '', translation: '', activeLine: null };
  }
  const activeLine = lyrics.lines[idx];
  return {
    current: activeLine.text,
    next: lyrics.lines[idx + 1]?.text ?? '',
    translation: activeLine.translation ?? '',
    activeLine,
  };
}

function preserveConcurrentTranslations(
  existing: ParsedLyrics | null | undefined,
  incoming: ParsedLyrics
): ParsedLyrics {
  if (!existing || !existing.lines.length || !incoming.lines.length) return incoming;
  let changed = false;
  const mergedLines = incoming.lines.map((line, idx) => {
    const prev = existing.lines[idx];
    if (!prev || prev.text !== line.text) return line;
    const tr = line.translation || prev.translation;
    const rm = line.romaji || prev.romaji;
    if (tr !== line.translation || rm !== line.romaji) {
      changed = true;
      return { ...line, translation: tr, romaji: rm };
    }
    return line;
  });
  return changed ? { ...incoming, lines: mergedLines } : incoming;
}

function pushDesktopLyricAnchor(state: PlayerStoreState, audibleSec: number): void {
  if (!state.desktopLyricsOpen || !state.currentTrack) return;
  const totalOffset = state.settings.visual.lyricOffsetMs + state.trackLyricOffsetMs;
  const instrumentalNow = isInstrumentalLyrics(state.lyrics);
  const lrcLine = instrumentalNow
    ? { current: '', next: '', translation: '', activeLine: null }
    : getLyricLineAt(state.lyrics, audibleSec, totalOffset);
  const effectiveAudibleMs = Math.max(
    0,
    computeEffectiveLyricMs({
      audiblePosSec: audibleSec,
      lrcOffsetMs: state.lyrics?.offsetMs,
      audioClipStartMs: state.lyrics?.audioClipStartMs,
      masterShiftMs: state.lyrics?.masterShiftMs,
      userOffsetMs: totalOffset,
    })
  );
  window.meloharbor.broadcastDesktopLyrics({
    text: lrcLine.current || state.currentTrack.title,
    nextText: instrumentalNow ? state.currentTrack.artist : lrcLine.next,
    translation: instrumentalNow ? '' : (state.settings.visual.showTranslation ? lrcLine.translation : ''),
    title: state.currentTrack.title,
    artist: state.currentTrack.artist,
    playing: state.playing,
    locked: state.desktopLyricsLocked,
    fontSize: state.settings.desktop.desktopLyricsFontSize,
    fontFamily: state.settings.visual.lyricFontFamily || 'system_sans',
    fontCss: resolveLyricFontCss(
      state.settings.visual.lyricFontFamily || 'system_sans',
      state.settings.visual.customFonts
    ),
    lineStartMs: lrcLine.activeLine?.startMs,
    lineEndMs: lrcLine.activeLine?.endMs,
    words: lrcLine.activeLine?.words,
    anchorAudibleMs: effectiveAudibleMs,
    anchorEpochMs: Date.now(),
    playbackRate: playbackClock.getPlaybackRate(),
    timingRev: computeLineTimingRev(lrcLine.activeLine),
  });
}

let activeVocalAlignAbort: AbortController | null = null;
let activeVocalAlignTimer: ReturnType<typeof setTimeout> | null = null;
let activeLiveBypassAligner: LiveBypassVocalAligner | null = null;

function cancelPendingVocalAlignment(): void {
  if (activeVocalAlignTimer !== null) {
    clearTimeout(activeVocalAlignTimer);
    activeVocalAlignTimer = null;
  }
  if (activeVocalAlignAbort) {
    try {
      activeVocalAlignAbort.abort();
    } catch {
      // ignore
    }
    activeVocalAlignAbort = null;
  }
  if (activeLiveBypassAligner) {
    activeLiveBypassAligner.dispose();
    activeLiveBypassAligner = null;
  }
}

const PROVIDER_DISPLAY_LABEL: Record<string, string> = {
  netease: '网易云音乐',
  kugou: '酷狗音乐',
  qq: 'QQ 音乐',
  qishui: '汽水音乐',
  navidrome: 'Navidrome NAS',
  local: '本地曲库',
};

async function resolvePlayableUrl(
  track: Track,
  playbackEpoch: number,
  options?: { skipSilentFallback?: boolean }
): Promise<{
  url: string | null;
  reason?: string;
  isTrial?: boolean;
  playability?: Track['playability'];
  localRedirectTrack?: Track;
}> {
  if (track.source === 'local') {
    if (!track.filePath || track.playability === 'missing_file') {
      return { url: null, reason: '本地音频文件已移动或缺失，请在曲库使用“定位缺失文件”一键找回' };
    }
    const url = await window.meloharbor.toLocalMediaUrl(track.filePath);
    return { url, playability: 'playable' };
  }

  const res = await window.meloharbor.providerResolveStream(track.trackId, playbackEpoch, options);
  if (res.url?.startsWith('local-priority://')) {
    const localId = res.url.replace('local-priority://', '');
    const all = await window.meloharbor.libraryListTracks({ source: 'local' });
    const match = all.tracks.find((t) => t.trackId === localId);
    if (match?.filePath) {
      const localUrl = await window.meloharbor.toLocalMediaUrl(match.filePath);
      return { url: localUrl, reason: res.reason, playability: 'playable', localRedirectTrack: match };
    }
  }
  return {
    url: res.url,
    reason: res.reason,
    isTrial: res.isTrial,
    playability: res.playability,
  };
}

let visualUpdateSeq = 0;
let audioUpdateSeq = 0;
const SETTINGS_PERSIST_DEBOUNCE_MS = 140;
let visualPersistTimer: ReturnType<typeof setTimeout> | null = null;
let pendingVisualPersist: AppSettings['visual'] | null = null;
let pendingVisualSeq = 0;
let visualPersistResolvers: Array<() => void> = [];

let audioPersistTimer: ReturnType<typeof setTimeout> | null = null;
let pendingAudioPersist: AppSettings['audio'] | null = null;
let pendingAudioSeq = 0;
let audioPersistResolvers: Array<() => void> = [];

function flushPendingVisualPersist(setSettings: (updated: AppSettings) => void): void {
  if (visualPersistTimer) {
    clearTimeout(visualPersistTimer);
    visualPersistTimer = null;
  }
  const payload = pendingVisualPersist;
  const seq = pendingVisualSeq;
  const resolvers = visualPersistResolvers;
  pendingVisualPersist = null;
  visualPersistResolvers = [];
  if (!payload) {
    resolvers.forEach((r) => r());
    return;
  }
  void window.meloharbor
    .updateSettings({ visual: payload })
    .then((updated) => {
      if (seq === visualUpdateSeq) {
        setSettings(updated);
      }
    })
    .catch(() => {
      // ignore transient write errors; next update will persist latest state
    })
    .finally(() => {
      resolvers.forEach((r) => r());
    });
}

function flushPendingAudioPersist(setSettings: (updated: AppSettings) => void): void {
  if (audioPersistTimer) {
    clearTimeout(audioPersistTimer);
    audioPersistTimer = null;
  }
  const payload = pendingAudioPersist;
  const seq = pendingAudioSeq;
  const resolvers = audioPersistResolvers;
  pendingAudioPersist = null;
  audioPersistResolvers = [];
  if (!payload) {
    resolvers.forEach((r) => r());
    return;
  }
  void window.meloharbor
    .updateSettings({ audio: payload })
    .then((updated) => {
      if (seq === audioUpdateSeq) {
        setSettings(updated);
      }
    })
    .catch(() => {
      // ignore transient write errors
    })
    .finally(() => {
      resolvers.forEach((r) => r());
    });
}

const MOD_IMPORTED_STORAGE_KEY = 'aurune:mod-imported-tracks:v1';

interface ModImportedTrackEntry {
  modId?: string;
  playlistName: string;
  isFavorite?: boolean;
  addedAt?: string;
  candidate: ModSourceTrackCandidate;
}

function loadPersistedModImportedTracks(): ModImportedTrackEntry[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(MOD_IMPORTED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is ModImportedTrackEntry =>
          Boolean(
            x &&
              typeof x === 'object' &&
              x.candidate &&
              typeof x.candidate.id === 'string' &&
              typeof x.candidate.title === 'string'
          )
      )
      .slice(0, 200);
  } catch {
    return [];
  }
}

function savePersistedModImportedTracks(items: ModImportedTrackEntry[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(MOD_IMPORTED_STORAGE_KEY, JSON.stringify(items.slice(0, 200)));
  } catch {
    // ignore quota errors
  }
}

function extractTrailingSourceLabel(artist?: string): string | undefined {
  const m = String(artist || '').match(/\[([^\]]{1,24})\]\s*$/);
  return m?.[1]?.trim() || undefined;
}

function resolveModTrackOrigin(
  modId: string | undefined,
  candidate: ModSourceTrackCandidate,
  meloMods: MeloModItem[]
): { modId: string; modName: string; sourceLabel?: string; modBadge: string } {
  const cleanModId = (modId || 'external').trim() || 'external';
  const matchedMod = meloMods.find((m) => m.id === cleanModId);
  const manifestShort = matchedMod?.manifest.badgeText?.trim() || matchedMod?.manifest.name?.trim() || '';
  const modName =
    (candidate.modName && candidate.modName.trim()) ||
    manifestShort ||
    (cleanModId !== 'external' ? cleanModId : '扩展 Mod');
  const sourceLabel =
    (candidate.sourceLabel && candidate.sourceLabel.trim()) ||
    extractTrailingSourceLabel(candidate.artist);
  const modBadge =
    (candidate.modBadge && candidate.modBadge.trim()) ||
    (sourceLabel && !modName.includes(sourceLabel) ? `${modName} · ${sourceLabel}` : modName);
  return { modId: cleanModId, modName, sourceLabel, modBadge };
}

function buildProjectedModTrack(
  entry: ModImportedTrackEntry,
  playlistNames: string[],
  isFavorite: boolean,
  meloMods: MeloModItem[]
): Track {
  const origin = resolveModTrackOrigin(entry.modId, entry.candidate, meloMods);
  const cand = entry.candidate;
  const isLossless = Boolean(cand.lossless);
  const codec = (cand.codec || (isLossless ? 'FLAC' : 'STREAM')).toUpperCase();
  const trackId = `mod:${origin.modId}:${cand.id}`;
  return {
    trackId,
    source: 'mod',
    nativeId: cand.id,
    filePath: null,
    contentFingerprint: null,
    dedupeKey: trackId,
    title: (cand.title || 'Mod 扩展曲目').trim(),
    artist: (cand.artist || 'Mod Source').trim(),
    album: (cand.album || origin.modBadge).trim(),
    discNumber: 1,
    trackNumber: 1,
    durationMs: Math.max(0, Number(cand.durationMs) || 0),
    coverCacheKey: cand.coverUrl || null,
    lyricRef: null,
    externalUrl: cand.streamUrl || null,
    audioSpec: {
      codec,
      sampleRate: isLossless ? 44100 : 48000,
      bitDepth: 16,
      bitrate: isLossless ? 960000 : 320000,
      channels: 2,
      lossless: isLossless,
    },
    playability: 'playable',
    isFavorite,
    addedAt: entry.addedAt || new Date().toISOString(),
    providerMeta: {
      modId: origin.modId,
      modName: origin.modName,
      modBadge: origin.modBadge,
      sourceLabel: origin.sourceLabel ?? null,
      playlistName: entry.playlistName,
      playlistNames,
      candidate: cand,
    },
  };
}

/**
 * Projects any Mod's liked/collected tracks generically into Aurune's unified `tracks`
 * (全部歌曲 / 我喜欢的) and `playlists` (歌单) with zero hardcoded Mod IDs.
 */
function mergeWithModLibrary(
  rawTracks: Track[],
  rawPlaylists: Playlist[],
  modImportedTracks: ModImportedTrackEntry[],
  meloMods: MeloModItem[]
): { tracks: Track[]; playlists: Playlist[] } {
  const nativeTracks = rawTracks.filter((t) => t.source !== 'mod');
  const nativePlaylists = rawPlaylists.filter((p) => !p.playlistId.startsWith('modpl:'));

  if (!modImportedTracks.length) {
    return { tracks: nativeTracks, playlists: nativePlaylists };
  }

  const byTrackId = new Map<
    string,
    { entry: ModImportedTrackEntry; playlistNames: Set<string>; isFavorite: boolean }
  >();
  const byPlaylist = new Map<string, Set<string>>();

  for (const entry of modImportedTracks) {
    if (!entry?.candidate?.id || !entry?.candidate?.title) continue;
    const modId = (entry.modId || 'external').trim() || 'external';
    const tid = `mod:${modId}:${entry.candidate.id}`;
    const plName = (entry.playlistName || 'Mod 收藏').trim() || 'Mod 收藏';
    const fav = entry.isFavorite !== false;

    const existing = byTrackId.get(tid);
    if (!existing) {
      byTrackId.set(tid, {
        entry,
        playlistNames: new Set([plName]),
        isFavorite: fav,
      });
    } else {
      existing.playlistNames.add(plName);
      if (fav) existing.isFavorite = true;
    }

    let plSet = byPlaylist.get(plName);
    if (!plSet) {
      plSet = new Set();
      byPlaylist.set(plName, plSet);
    }
    plSet.add(tid);
  }

  const projectedTracks: Track[] = [];
  for (const { entry, playlistNames, isFavorite } of byTrackId.values()) {
    projectedTracks.push(
      buildProjectedModTrack(entry, Array.from(playlistNames), isFavorite, meloMods)
    );
  }

  const nowIso = new Date().toISOString();
  const projectedPlaylists: Playlist[] = [];
  for (const [plName, tidSet] of byPlaylist.entries()) {
    const pid = `modpl:${encodeURIComponent(plName)}`;
    projectedPlaylists.push({
      playlistId: pid,
      name: plName,
      kind: 'custom',
      provider: 'mod',
      providerPlaylistId: null,
      coverOverride: null,
      isPrivate: false,
      trackCount: tidSet.size,
      updatedAt: nowIso,
    });
  }

  return {
    tracks: [...projectedTracks, ...nativeTracks],
    playlists: [...projectedPlaylists, ...nativePlaylists],
  };
}

let lastModLyricEventTs = 0;

// Unified Playback Planner & 6s Unplayable Auto-Skip State
let suppressedBackendQueueEpoch = -1;
let pendingBackendCurrentQid: string | null = null;
let pendingBackendCurrentSeq = 0;
let reorderQueueInFlight = false;
let playHistoryStack: string[] = [];
const MAX_PLAY_HISTORY_STACK = 64;

function clearPendingBackendCurrentQueueItem(): void {
  pendingBackendCurrentSeq += 1;
  pendingBackendCurrentQid = null;
}

function persistBackendCurrentQueueItem(queueItemId: string): void {
  if (!queueItemId || queueItemId.startsWith('modq_')) {
    clearPendingBackendCurrentQueueItem();
    return;
  }
  const seq = ++pendingBackendCurrentSeq;
  pendingBackendCurrentQid = queueItemId;
  void window.meloharbor
    .queueSetCurrent(queueItemId)
    .catch(() => {})
    .finally(() => {
      if (pendingBackendCurrentSeq === seq && pendingBackendCurrentQid === queueItemId) {
        pendingBackendCurrentQid = null;
      }
    });
}
let modSlotSeq = 0;
let autoSkipTimer: ReturnType<typeof setTimeout> | null = null;
let autoSkipToken = 0;
let autoSkipScheduledEpoch = -1;
let autoSkipDismissedEpoch = -1;
let consecutiveAutoSkipCount = 0;
let preloadStandbyTrigger: (() => Promise<void>) | null = null;

function nextModQueueSlotId(trackId: string): string {
  modSlotSeq += 1;
  return `modq_${modSlotSeq}_${trackId}`;
}

function safeDecodeModPlaylistName(playlistId: string): string {
  const raw = playlistId.startsWith('modpl:') ? playlistId.slice('modpl:'.length) : playlistId;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function pushPlayHistorySlot(queueItemId: string | null | undefined, incomingQueueItemId: string | null | undefined): void {
  if (!queueItemId || queueItemId === incomingQueueItemId) return;
  if (playHistoryStack[playHistoryStack.length - 1] === queueItemId) return;
  playHistoryStack.push(queueItemId);
  if (playHistoryStack.length > MAX_PLAY_HISTORY_STACK) {
    playHistoryStack = playHistoryStack.slice(playHistoryStack.length - MAX_PLAY_HISTORY_STACK);
  }
}

function buildSyntheticModTrackFromCandidate(
  modId: string,
  candidate: ModSourceTrackCandidate,
  modImportedTracks: ModImportedTrackEntry[],
  meloMods: MeloModItem[],
  safeStreamUrl?: string | null
): Track {
  const normModId = (modId || 'external').trim() || 'external';
  const nowIso = new Date().toISOString();
  const isLossless = Boolean(candidate.lossless);
  const codecLabel = (candidate.codec || (isLossless ? 'FLAC' : 'STREAM')).toUpperCase();
  const isFavSaved = modImportedTracks.some(
    (x) =>
      ((x.modId || 'external').trim() || 'external') === normModId &&
      x.candidate.id === candidate.id &&
      x.isFavorite !== false
  );
  const modOrigin = resolveModTrackOrigin(normModId, candidate, meloMods);
  return {
    trackId: `mod:${normModId}:${candidate.id}`,
    source: 'mod',
    nativeId: candidate.id,
    filePath: null,
    contentFingerprint: null,
    dedupeKey: `mod:${normModId}:${candidate.id}`,
    title: (candidate.title || 'Mod 扩展曲目').trim(),
    artist: (candidate.artist || 'Mod Source').trim(),
    album: (candidate.album || modOrigin.modBadge).trim(),
    discNumber: 1,
    trackNumber: 1,
    durationMs: Math.max(0, Number(candidate.durationMs) || 0),
    coverCacheKey: candidate.coverUrl || null,
    lyricRef: null,
    externalUrl: safeStreamUrl ?? candidate.streamUrl ?? null,
    audioSpec: {
      codec: codecLabel,
      sampleRate: isLossless ? 44100 : 48000,
      bitDepth: 16,
      bitrate: isLossless ? 960000 : 320000,
      channels: 2,
      lossless: isLossless,
    },
    playability: 'playable',
    isFavorite: isFavSaved,
    addedAt: nowIso,
    providerMeta: {
      modId: modOrigin.modId,
      modName: modOrigin.modName,
      modBadge: modOrigin.modBadge,
      sourceLabel: modOrigin.sourceLabel ?? null,
      candidate: {
        ...candidate,
        modName: modOrigin.modName,
        modBadge: modOrigin.modBadge,
        sourceLabel: modOrigin.sourceLabel,
      },
    },
  };
}

function extractModEntryFromState(
  st: Pick<PlayerStoreState, 'tracks' | 'queueItems' | 'modImportedTracks'>,
  trackId: string,
  hintTrack?: Track | null
): { modId: string; candidate: ModSourceTrackCandidate } | null {
  const tr =
    hintTrack ??
    st.tracks.find((x) => x.trackId === trackId) ??
    st.queueItems.find((q) => q.trackId === trackId)?.track ??
    null;
  const meta = (tr?.providerMeta ?? {}) as Record<string, unknown>;
  if (meta.candidate && typeof meta.candidate === 'object') {
    const mId = typeof meta.modId === 'string' && meta.modId ? meta.modId : 'external';
    return { modId: mId, candidate: meta.candidate as ModSourceTrackCandidate };
  }
  const parts = trackId.split(':');
  const mId = parts[1] || 'external';
  const cId = parts.slice(2).join(':');
  const hit =
    st.modImportedTracks.find(
      (x) => ((x.modId || 'external').trim() || 'external') === mId && x.candidate.id === cId
    ) ?? st.modImportedTracks.find((x) => x.candidate.id === cId);
  if (hit) return { modId: hit.modId || mId, candidate: hit.candidate };
  if (tr) {
    return {
      modId: mId,
      candidate: {
        id: cId || tr.nativeId,
        title: tr.title,
        artist: tr.artist,
        album: tr.album,
        durationMs: tr.durationMs,
        coverUrl: tr.coverCacheKey || undefined,
        streamUrl: tr.externalUrl || undefined,
        lossless: tr.audioSpec?.lossless,
        codec: tr.audioSpec?.codec,
      },
    };
  }
  return null;
}

function buildModScopedQueueItems(
  modId: string,
  anchorCandidate: ModSourceTrackCandidate,
  modImportedTracks: ModImportedTrackEntry[],
  meloMods: MeloModItem[]
): {
  items: QueueItem[];
  startQueueItemId: string;
  ephemeralLeadingSlotId: string | null;
  modEntries: Array<{ modId: string; candidate: ModSourceTrackCandidate }>;
  startModIndex: number;
} {
  const normModId = (modId || 'external').trim() || 'external';
  const nowIso = new Date().toISOString();
  const seenCandIds = new Set<string>();
  const savedForMod: ModSourceTrackCandidate[] = [];
  for (const entry of modImportedTracks) {
    if (!entry?.candidate?.id || !entry?.candidate?.title) continue;
    const entryModId = (entry.modId || 'external').trim() || 'external';
    if (entryModId !== normModId) continue;
    if (seenCandIds.has(entry.candidate.id)) continue;
    seenCandIds.add(entry.candidate.id);
    savedForMod.push(entry.candidate);
  }

  const savedSlots: QueueItem[] = savedForMod.map((cand, idx) => {
    const tr = buildSyntheticModTrackFromCandidate(normModId, cand, modImportedTracks, meloMods);
    return {
      queueItemId: nextModQueueSlotId(tr.trackId),
      trackId: tr.trackId,
      position: idx,
      origin: 'manual',
      aiProposalId: null,
      track: tr,
    };
  });

  const existingIdx = savedForMod.findIndex((c) => c.id === anchorCandidate.id);
  if (existingIdx >= 0) {
    return {
      items: savedSlots,
      startQueueItemId: savedSlots[existingIdx].queueItemId,
      ephemeralLeadingSlotId: null,
      modEntries: savedForMod.map((c) => ({ modId: normModId, candidate: c })),
      startModIndex: existingIdx,
    };
  }

  const anchorTrack = buildSyntheticModTrackFromCandidate(normModId, anchorCandidate, modImportedTracks, meloMods);
  const anchorSlot: QueueItem = {
    queueItemId: nextModQueueSlotId(anchorTrack.trackId),
    trackId: anchorTrack.trackId,
    position: 0,
    origin: 'manual',
    aiProposalId: null,
    track: anchorTrack,
  };
  const allItems: QueueItem[] = [
    anchorSlot,
    ...savedSlots.map((slot, idx) => ({ ...slot, position: idx + 1 })),
  ];
  return {
    items: allItems,
    startQueueItemId: anchorSlot.queueItemId,
    ephemeralLeadingSlotId: savedSlots.length > 0 ? anchorSlot.queueItemId : null,
    modEntries: [
      { modId: normModId, candidate: anchorCandidate },
      ...savedForMod.map((c) => ({ modId: normModId, candidate: c })),
    ],
    startModIndex: 0,
  };
}

function isSamePlannedTarget(a: PlannedNextTarget | null, b: PlannedNextTarget | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'slot' && b.kind === 'slot') {
    return a.queueItemId === b.queueItemId && a.track.trackId === b.track.trackId;
  }
  return a.track.trackId === b.track.trackId;
}

export const usePlayerStore = create<PlayerStoreState>((set, get) => {
  const suspendPendingAutoSkipTimerInternal = () => {
    if (autoSkipTimer) {
      clearTimeout(autoSkipTimer);
      autoSkipTimer = null;
    }
    autoSkipToken += 1;
    autoSkipScheduledEpoch = -1;
  };

  const cancelPendingAutoSkip = (resetConsecutive = false, markEpochDismissed = false) => {
    suspendPendingAutoSkipTimerInternal();
    if (markEpochDismissed) {
      autoSkipDismissedEpoch = get().playbackEpoch;
    }
    if (resetConsecutive) {
      consecutiveAutoSkipCount = 0;
    }
    if (get().pendingAutoSkip !== null) {
      set({ pendingAutoSkip: null });
    }
  };

  const suspendPendingVipAutoPlayTimer = () => {
    if (vipAutoPlayTimer) {
      clearTimeout(vipAutoPlayTimer);
      vipAutoPlayTimer = null;
    }
    vipAutoPlayToken += 1;
  };

  const cancelPendingVipAutoPlay = (reason?: 'user_interaction' | 'user_button') => {
    suspendPendingVipAutoPlayTimer();
    const cur = get().vipTrialPrompt;
    if (cur && cur.autoPlay) {
      set((s) =>
        s.vipTrialPrompt
          ? {
              vipTrialPrompt: {
                ...s.vipTrialPrompt,
                autoPlay: null,
                autoPlayCancelledReason: reason ?? s.vipTrialPrompt.autoPlayCancelledReason ?? null,
              },
            }
          : s
      );
    }
  };

  const recomputePlannedNext = (options?: { forceReplan?: boolean; triggerPreload?: boolean }): PlannedNextTarget | null => {
    const st = get();
    const nextPlanned = planNextTrack({
      queueItems: st.queueItems,
      currentQueueItemId: st.currentQueueItemId,
      currentTrack: st.currentTrack,
      playMode: st.settings.audio.playMode,
      playbackSource: st.playbackSource,
      allLibraryTracks: st.tracks,
      playNextQueueIds: st.playNextQueueIds,
      pinnedNextQueueIds: st.pinnedNextQueueIds,
      previousPlanned: st.plannedNextTarget,
      forceReplan: options?.forceReplan ?? false,
    });
    if (!isSamePlannedTarget(st.plannedNextTarget, nextPlanned)) {
      set({ plannedNextTarget: nextPlanned });
    }
    if (options?.triggerPreload !== false) {
      void preloadStandbyTrigger?.();
    }
    return nextPlanned;
  };

  const executePlannedTarget = async (
    target: PlannedNextTarget,
    options?: { isAutoSkip?: boolean; isAutoAdvance?: boolean }
  ): Promise<void> => {
    const st = get();
    if (target.kind === 'slot') {
      await st.playQueueItem(target.queueItemId, true, 0, {
        isAutoSkip: options?.isAutoSkip,
        isAutoAdvance: options?.isAutoAdvance,
      });
      return;
    }
    // Transition from header_quick_search into a random song in 「全部歌曲」 (full unified queue!)
    const mergedAll = mergeTracksBySong(st.tracks);
    const allIds = mergedAll.map((e) => e.primary.trackId);
    const orderedIds = allIds.includes(target.track.trackId)
      ? allIds
      : [target.track.trackId, ...allIds];
    await st.playTrackFromList(
      orderedIds,
      target.track.trackId,
      'manual',
      false,
      [target.track],
      {
        playbackSource: { kind: 'unified' },
        isAutoSkip: options?.isAutoSkip,
        isAutoAdvance: options?.isAutoAdvance,
      }
    );
  };

  type PendingListPlayContext = NonNullable<
    NonNullable<PlayerStoreState['vipTrialPrompt']>['pendingListPlay']
  >;

  const pickNextTrackFromPendingList = (
    pendingListPlay: PendingListPlayContext,
    st: PlayerStoreState
  ): { kind: 'library_random'; track: Track } | { kind: 'pending_list'; nextTrackId: string } | null => {
    if (pendingListPlay.playbackSource?.kind === 'header_quick_search') {
      const mergedAll = mergeTracksBySong(st.tracks).map((e) => e.primary);
      const pool = mergedAll.filter((t) => t.trackId !== pendingListPlay.startTrackId);
      const candidates = pool.length > 0 ? pool : mergedAll;
      if (candidates.length === 0) return null;
      const picked = candidates[Math.floor(Math.random() * candidates.length)];
      if (picked.trackId === pendingListPlay.startTrackId && candidates.length <= 1) return null;
      return { kind: 'library_random', track: picked };
    }

    const ids = pendingListPlay.trackIds;
    if (!Array.isArray(ids) || ids.length <= 1) return null;
    const playMode = st.settings.audio.playMode;
    const curIdx = ids.indexOf(pendingListPlay.startTrackId);
    if (playMode === 'shuffle') {
      const distinct = ids.filter((id) => id !== pendingListPlay.startTrackId);
      if (distinct.length === 0) return null;
      const nextTrackId = distinct[Math.floor(Math.random() * distinct.length)];
      return { kind: 'pending_list', nextTrackId };
    }
    if (playMode === 'sequence') {
      const startAt = curIdx >= 0 ? curIdx + 1 : 0;
      for (let i = startAt; i < ids.length; i++) {
        const nextTrackId = ids[i];
        if (nextTrackId && nextTrackId !== pendingListPlay.startTrackId) {
          return { kind: 'pending_list', nextTrackId };
        }
      }
      return null;
    }
    // repeat_all & repeat_one (unplayable skip moves past the broken track, skipping adjacent duplicate IDs)
    const startAt = curIdx >= 0 ? curIdx + 1 : 0;
    for (let step = 0; step < ids.length; step++) {
      const nextTrackId = ids[(startAt + step) % ids.length];
      if (nextTrackId && nextTrackId !== pendingListPlay.startTrackId) {
        return { kind: 'pending_list', nextTrackId };
      }
    }
    return null;
  };

  const executeSkipAfterPrompt = async (
    promptSnap: PlayerStoreState['vipTrialPrompt'],
    options: { isAutoSkip: boolean }
  ): Promise<void> => {
    const latest = get();
    if (promptSnap?.pendingListPlay) {
      const nextFromPending = pickNextTrackFromPendingList(promptSnap.pendingListPlay, latest);
      if (!nextFromPending) {
        set({ playing: false });
        return;
      }
      if (nextFromPending.kind === 'library_random') {
        await executePlannedTarget(
          { kind: 'random_library_track', track: nextFromPending.track },
          { isAutoSkip: options.isAutoSkip, isAutoAdvance: true }
        );
        return;
      }
      await latest.playTrackFromList(
        promptSnap.pendingListPlay.trackIds,
        nextFromPending.nextTrackId,
        promptSnap.pendingListPlay.origin,
        promptSnap.pendingListPlay.goToStage,
        promptSnap.pendingListPlay.trackHints,
        {
          playbackSource: promptSnap.pendingListPlay.playbackSource,
          isAutoSkip: options.isAutoSkip,
          isAutoAdvance: true,
        }
      );
      return;
    }

    if (
      promptSnap?.queueItemId &&
      promptSnap.queueItemId !== latest.currentQueueItemId &&
      latest.queueItems.some((q) => q.queueItemId === promptSnap.queueItemId)
    ) {
      const target = planManualStepTrack({
        delta: 1,
        queueItems: latest.queueItems,
        currentQueueItemId: promptSnap.queueItemId,
        currentTrack: promptSnap.track,
        playMode: latest.settings.audio.playMode,
        playbackSource: latest.playbackSource,
        allLibraryTracks: latest.tracks,
        playNextQueueIds: latest.playNextQueueIds,
        pinnedNextQueueIds: latest.pinnedNextQueueIds,
        previousPlanned: null,
        playHistoryStack,
      });
      if (!target) {
        set({ playing: false });
        return;
      }
      if (target.kind === 'slot') {
        if (options.isAutoSkip && target.queueItemId === promptSnap.queueItemId) {
          set({ playing: false });
          return;
        }
        await latest.playQueueItem(target.queueItemId, true, 0, {
          isAutoSkip: options.isAutoSkip,
          isAutoAdvance: true,
        });
        return;
      }
      await executePlannedTarget(target, { isAutoSkip: options.isAutoSkip, isAutoAdvance: true });
      return;
    }

    await latest.stepTrack(1, { isAutoSkip: options.isAutoSkip });
  };

  const syncPausedTrackOverlays = (track: Track | null, estDurSec: number) => {
    if (!track) return;
    const stNow = get();
    const coverPath = stNow.currentCoverUrl ?? null;
    const pausedPayload = {
      title: track.title,
      artist: track.artist,
      coverUrl: coverPath,
      playing: false,
      positionSec: 0,
      durationSec: estDurSec,
      currentLyric: track.artist,
    };
    if (stNow.miniCapsuleOpen) window.meloharbor.broadcastMiniCapsule(pausedPayload);
    if (stNow.taskbarWidgetOpen) window.meloharbor.broadcastTaskbarWidget(pausedPayload);
    lastSmtcTrackId = track.trackId;
    lastSmtcDurationSec = estDurSec;
    lastSmtcSyncedPosSec = 0;
    lastSmtcSyncedAt = Date.now();
    window.meloharbor.updateSmtc({
      title: track.title,
      artist: track.artist,
      album: track.album,
      coverPath,
      playing: false,
      positionSec: 0,
      durationSec: estDurSec,
    });
  };

  const tryModTakeoverUnplayable = (
    track: Track | null,
    reason: string,
    expectedEpoch: number
  ): boolean => {
    const st = get();
    const vipCfg = resolveVipCrossSourceModConfig(st.meloMods, st.meloModSafeMode);
    if (!vipCfg.active || !vipCfg.takeoverUnplayable || !track || track.source === 'mod') {
      return false;
    }
    if (activeAlternativeTrackId && activeAlternativeTrackId === track.trackId) {
      return false;
    }
    if (modTakeoverAttemptedEpochs.has(expectedEpoch)) {
      return false;
    }
    if (st.vipTrialPrompt?.open && st.vipTrialPrompt.track.trackId === track.trackId) {
      return true;
    }
    modTakeoverAttemptedEpochs.add(expectedEpoch);
    if (modTakeoverAttemptedEpochs.size > 24) {
      const oldest = modTakeoverAttemptedEpochs.values().next().value;
      if (oldest !== undefined) modTakeoverAttemptedEpochs.delete(oldest);
    }
    void get().triggerVipTrialAlternativePrompt(
      track,
      st.currentQueueItemId || '',
      reason || '该曲目暂无版权或无可用音源',
      null,
      null,
      { triggerKind: 'unplayable', expectedEpoch }
    );
    return true;
  };

  const scheduleUnplayableAutoSkip = (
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
  ) => {
    const cleanReason = (reason || '该曲目暂无版权或无可用音源').trim();
    const isModNoMatch = options?.source === 'mod_no_match';
    // If user explicitly cancelled auto-skip for this exact playback epoch, ignore late secondary error callbacks
    if (!isModNoMatch && expectedEpoch !== undefined && autoSkipDismissedEpoch === expectedEpoch) {
      return;
    }
    // If a countdown is ALREADY active for this exact playback epoch (e.g. play() reject followed by
    // audio 'error' / decodeFallback fail), NEVER reset the timer or emit a duplicate toast!
    if (
      !isModNoMatch &&
      autoSkipTimer !== null &&
      expectedEpoch !== undefined &&
      autoSkipScheduledEpoch === expectedEpoch
    ) {
      return;
    }

    if (autoSkipTimer) {
      clearTimeout(autoSkipTimer);
      autoSkipTimer = null;
    }
    autoSkipToken += 1;

    const st = get();
    const failedTrack = track ?? st.currentTrack;
    const title = failedTrack?.title || '当前曲目';

    // If VIP cross-source fallback already found a >=95% match (counting down OR explicitly cancelled by user)
    // for THIS exact track, do NOT overwrite it with a skip-to-next-song countdown!
    if (
      st.vipTrialPrompt?.open &&
      failedTrack &&
      st.vipTrialPrompt.track.trackId === failedTrack.trackId &&
      (st.vipTrialPrompt.autoPlay || st.vipTrialPrompt.autoPlayCancelledReason)
    ) {
      return;
    }
    // While Mod alternative search is actively running for THIS track, never start a premature default 6s skip!
    if (
      !isModNoMatch &&
      st.vipTrialPrompt?.open &&
      failedTrack &&
      st.vipTrialPrompt.track.trackId === failedTrack.trackId &&
      st.vipTrialPrompt.loading
    ) {
      return;
    }

    const effectivePendingList =
      options?.pendingListPlay !== undefined
        ? options.pendingListPlay
        : st.vipTrialPrompt?.open && failedTrack && st.vipTrialPrompt.track.trackId === failedTrack.trackId
          ? (st.vipTrialPrompt.pendingListPlay ?? null)
          : null;

    const anchorQueueItemId =
      options?.anchorQueueItemId ??
      (st.vipTrialPrompt?.open &&
      failedTrack &&
      st.vipTrialPrompt.track.trackId === failedTrack.trackId &&
      st.vipTrialPrompt.queueItemId
        ? st.vipTrialPrompt.queueItemId
        : st.currentQueueItemId);

    let hasDistinctNext = false;
    let poolSize = 1;
    if (effectivePendingList) {
      const nextFromPending = pickNextTrackFromPendingList(effectivePendingList, st);
      hasDistinctNext = Boolean(nextFromPending);
      poolSize =
        effectivePendingList.playbackSource?.kind === 'header_quick_search'
          ? Math.max(1, mergeTracksBySong(st.tracks).length)
          : Math.max(1, effectivePendingList.trackIds.length);
    } else {
      const nextCandidate = planManualStepTrack({
        delta: 1,
        queueItems: st.queueItems,
        currentQueueItemId: anchorQueueItemId,
        currentTrack: failedTrack,
        playMode: st.settings.audio.playMode,
        playbackSource: st.playbackSource,
        allLibraryTracks: st.tracks,
        playNextQueueIds: st.playNextQueueIds,
        pinnedNextQueueIds: st.pinnedNextQueueIds,
        previousPlanned: anchorQueueItemId === st.currentQueueItemId ? st.plannedNextTarget : null,
        playHistoryStack,
      });

      hasDistinctNext =
        Boolean(nextCandidate) &&
        !(nextCandidate!.kind === 'slot' && nextCandidate!.queueItemId === anchorQueueItemId) &&
        !(
          st.playbackSource.kind !== 'header_quick_search' &&
          st.queueItems.length <= 1 &&
          nextCandidate!.track.trackId === failedTrack?.trackId
        );
      poolSize =
        st.playbackSource.kind === 'header_quick_search'
          ? Math.max(1, mergeTracksBySong(st.tracks).length)
          : Math.max(1, st.queueItems.length);
    }

    if (!hasDistinctNext) {
      consecutiveAutoSkipCount = 0;
      set({ pendingAutoSkip: null });
      if (!options?.silentToast) {
        get().pushToast(cleanReason, 'warn');
      }
      return;
    }

    const maxSkips = Math.min(MAX_CONSECUTIVE_AUTO_SKIPS, poolSize);
    if (consecutiveAutoSkipCount >= maxSkips) {
      consecutiveAutoSkipCount = 0;
      set({ pendingAutoSkip: null });
      get().pushToast('连续多首曲目无版权或暂无可用音源，已停止自动跳过', 'warn');
      return;
    }

    const myToken = autoSkipToken;
    const activeModCfg = resolveVipCrossSourceModConfig(st.meloMods, st.meloModSafeMode);
    const defaultDelayMs =
      activeModCfg.active && activeModCfg.autoSkipOnNoMatch
        ? activeModCfg.autoSkipDelaySec * 1000
        : AUTO_SKIP_UNPLAYABLE_DELAY_MS;
    const delayMs =
      typeof options?.delayMsOverride === 'number' && Number.isFinite(options.delayMsOverride)
        ? Math.max(1000, Math.min(30_000, Math.round(options.delayMsOverride)))
        : defaultDelayMs;
    const anchorPromptSeq = options?.anchorPromptSeq;
    autoSkipScheduledEpoch = expectedEpoch ?? st.playbackEpoch;
    set({
      pendingAutoSkip: {
        trackId: failedTrack?.trackId || '',
        title,
        reason: cleanReason,
        expiresAtMs: Date.now() + delayMs,
        delayMs,
        source: isModNoMatch ? 'mod_no_match' : 'default',
        minSimilarity: options?.minSimilarity,
      },
    });
    if (!options?.silentToast) {
      get().pushToast(
        `${cleanReason}（${Math.round(delayMs / 1000)} 秒后无操作将自动跳过《${title}》）`,
        'warn'
      );
    }

    autoSkipTimer = setTimeout(() => {
      autoSkipTimer = null;
      autoSkipScheduledEpoch = -1;
      if (autoSkipToken !== myToken) return;
      const latest = get();
      if (isModNoMatch) {
        const cfgNow = resolveVipCrossSourceModConfig(latest.meloMods, latest.meloModSafeMode);
        if (!cfgNow.active || !cfgNow.autoSkipOnNoMatch) {
          if (latest.pendingAutoSkip !== null) set({ pendingAutoSkip: null });
          return;
        }
      }
      if (anchorPromptSeq !== undefined) {
        if (!latest.vipTrialPrompt?.open || latest.vipTrialPrompt.promptSeq !== anchorPromptSeq) {
          if (latest.pendingAutoSkip !== null) set({ pendingAutoSkip: null });
          return;
        }
      } else if (expectedEpoch !== undefined && latest.playbackEpoch !== expectedEpoch) {
        if (latest.pendingAutoSkip !== null) set({ pendingAutoSkip: null });
        return;
      }
      const promptSnap = latest.vipTrialPrompt;
      consecutiveAutoSkipCount += 1;
      cancelPendingVipAutoPlay();
      set({ pendingAutoSkip: null, vipTrialPrompt: null, resolvingTrack: null });
      void executeSkipAfterPrompt(promptSnap, { isAutoSkip: true });
    }, delayMs);
  };

  return {
  ready: false,
  page: 'home',
  settings: DEFAULT_APP_SETTINGS,
  builtinAssets: {
    harborImage: '',
    tideImage: '',
    harborVideo: '',
    demoTracksDir: '',
  },
  gpuInfo: {
    adapter: 'Hardware GPU',
    isDiscrete: true,
    recommendedTier: 'ultra',
    gpuClass: 'discrete',
    isSoftwareRenderer: false,
    onBattery: false,
    hardwareAcceleration: true,
  },
  androidHealth: null,
  stageDrsScale: 1.0,
  capabilities: {
    runtime: 'electron',
    isMobileViewport: false,
    supportsWinWallpaper: true,
    supportsTaskbarWidget: true,
    supportsNativeLyricsWindow: true,
    supportsDocumentPiP: false,
    supportsFileSystemAccess: false,
    supportsHiFiMpv: true,
    supportsFfmpegExport: true,
    supportsProviders: true,
    supportsDesktopUpdater: true,
    gatewayBaseUrl: null,
  },
  webPendingFolderCount: 0,

  tracks: [],
  playlists: [],
  deletedTracks: [],
  deletedPlaylists: [],
  queueItems: [],
  playNextQueueIds: {},
  pinnedNextQueueIds: [],
  currentQueueItemId: null,
  playbackSource: { kind: 'unified' },
  plannedNextTarget: null,
  pendingAutoSkip: null,
  currentTrack: null,
  currentCoverUrl: null,
  adaptiveCoverHex: null,
  currentMoodTheme: null,
  localWeather: null,
  currentAcoustic: null,
  currentBeatGrid: null,
  currentRhythmVerdict: null,
  analyzingRhythmTrackId: null,
  analysisStatus: null,
  hifiStatus: null,
  wallpaperStatus: null,
  wallpaperDisplays: [],
  wallpaperOccluded: false,
  stageGatewayStatus: null,
  lyrics: null,
  translatingLyrics: false,
  trueSyncCalibrating: false,
  trackLyricOffsetMs: 0,
  activeLyricIndex: -1,
  isChorusActive: false,
  recentTracks: [],
  listeningSummary: null,
  dailyRecommendations: null,
  dailyRecommendationsLoading: false,
  dailyRecommendationsSeed: 0,
  providerAccounts: [],
  wallpaperEngineItems: [],
  wallpaperEngineRoot: null,

  playbackEpoch: 0,
  backdropToken: 1,
  queueEpoch: 1,

  playing: false,
  positionSec: 0,
  durationSec: 0,
  loopA: null,
  loopB: null,
  sleepTimer: { active: false, mode: 'off', endsAtMs: null, fadeOutSec: 10, fading: false },

  scenePanelOpen: false,
  sceneLiveScrubbing: false,
  scenePanelTab: null,
  scenePanelFocusAiApiKey: false,
  mePanelOpen: false,
  meCenterTarget: null,
  queueOpen: false,
  stageDirectoryOpen: false,
  commandBarOpen: false,
  aiDrawerOpen: false,
  perfHudOpen: false,
  lyricPosterOpen: false,
  stageWorkbenchOpen: false,
  stemPopoverOpen: false,
  soundscapePopoverOpen: false,
  immersivePopoverOpen: false,
  acousticLabOpen: false,
  songNotesModalOpen: false,
  songNotesTargetTrack: null,
  wrappedModalOpen: false,
  batchEnrichModalOpen: false,
  batchEnrichProgress: null,
  navidromeStatus: null,
  providerDiagnostics: null,
  syncStatus: null,
  meloMods: [],
  meloModSafeMode: false,
  pendingModInspect: null,
  modImportedTracks: loadPersistedModImportedTracks(),
  modPlaybackQueue: [],
  modQueueIndex: -1,
  modSearchPrefillKeyword: '',
  modSearchPrefillModId: '',
  libraryNavigationTarget: null,
  currentTrackNotes: [],
  desktopLyricsOpen: false,
  desktopLyricsLocked: true,
  miniCapsuleOpen: false,
  taskbarWidgetOpen: false,
  windowMaximized: false,
  windowFullscreen: false,
  windowMinimized: false,
  backdropLuminance: 0.25,
  scanProgress: null,

  aiLoading: false,
  aiProposal: null,
  aiEnvUndoSnapshot: null,
  aiPreviewActive: false,
  aiPreviewTrack: null,
  aiPreviewRemainingSec: 0,

  telemetry: null,
  toasts: [],
  activeVideoElementRef: null,

  updaterState: null,
  updateActionPending: null,
  updateModalOpen: false,
  updateBannerDismissed: false,
  platform: typeof window !== 'undefined' ? window.meloharbor?.platform || '' : '',
  installLocationNotice: null,
  dismissInstallLocationNotice: () => set({ installLocationNotice: null }),
  userAvatarUrl: null,
  resolvingTrack: null,
  vipTrialPrompt: null,

  pushToast: (message, tone = 'info') => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-1), { id, message, tone }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 3600);
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  setBackdropLuminance: (lum) => set({ backdropLuminance: lum }),
  setAdaptiveCoverHex: (hex) => set({ adaptiveCoverHex: hex }),
  setLocalWeather: (weather) => set({ localWeather: weather }),
  setStageWorkbenchOpen: (open) => set({ stageWorkbenchOpen: open }),
  setStemPopoverOpen: (open) =>
    set((s) => ({
      stemPopoverOpen: open,
      soundscapePopoverOpen: open ? false : s.soundscapePopoverOpen,
      immersivePopoverOpen: open ? false : s.immersivePopoverOpen,
    })),
  setSoundscapePopoverOpen: (open) =>
    set((s) => ({
      soundscapePopoverOpen: open,
      stemPopoverOpen: open ? false : s.stemPopoverOpen,
      immersivePopoverOpen: open ? false : s.immersivePopoverOpen,
    })),
  setImmersivePopoverOpen: (open) =>
    set((s) => ({
      immersivePopoverOpen: open,
      stemPopoverOpen: open ? false : s.stemPopoverOpen,
      soundscapePopoverOpen: open ? false : s.soundscapePopoverOpen,
    })),
  setAcousticLabOpen: (open) =>
    set((s) => ({
      acousticLabOpen: open,
      immersivePopoverOpen: open ? false : s.immersivePopoverOpen,
      stemPopoverOpen: open ? false : s.stemPopoverOpen,
      soundscapePopoverOpen: open ? false : s.soundscapePopoverOpen,
    })),
  toggleMasterFxAbBypass: async () => {
    const st = get();
    const cur = {
      ...(DEFAULT_APP_SETTINGS.audio.masterFx!),
      ...(st.settings.audio.masterFx ?? {}),
    };
    const nextAb = !cur.abBypass;
    await st.updateAudioSettings({
      masterFx: { ...cur, abBypass: nextAb },
    });
    st.pushToast(
      nextAb ? '等响度 A/B 对比：当前为「原声直通 (A)」' : '等响度 A/B 对比：已切回「Aurune AAE-2 音效 (B)」',
      'info'
    );
  },
  refreshAnalysisStatus: async () => {
    try {
      const status = await window.meloharbor.analysisGetStatus();
      set({ analysisStatus: status });
    } catch {
      // non-fatal
    }
  },
  applyPitchSemitones: async (semitones) => {
    const st = get();
    const clamped = Math.max(-6, Math.min(6, Math.round(semitones)));
    const curStem = st.settings.audio.stemMixer ?? DEFAULT_APP_SETTINGS.audio.stemMixer!;
    await st.updateAudioSettings({
      stemMixer: {
        ...curStem,
        pitchSemitones: clamped,
      },
    });
    const track = st.currentTrack;
    if (!track || !audioEngine) return;

    if (clamped === 0) {
      audioEngine.applyPitchFallbackSemitones(0);
      if (track.source === 'local' && track.filePath) {
        const origUrl = await window.meloharbor.toLocalMediaUrl(track.filePath);
        await audioEngine.applyPitchShiftedUrl(origUrl);
      }
      st.pushToast('已恢复原调 (0 半音)', 'info');
      return;
    }

    try {
      const res = await window.meloharbor.analysisRenderPitchShift(track.trackId, clamped);
      if (res.ok && res.shiftedUrl) {
        await audioEngine.applyPitchShiftedUrl(res.shiftedUrl);
        st.pushToast(
          `保速升降调已生效：${clamped > 0 ? `+${clamped}` : clamped} 半音 (FFmpeg librubberband)`,
          'success'
        );
        return;
      }
    } catch {
      // fallback below
    }

    audioEngine.applyPitchFallbackSemitones(clamped);
    st.pushToast(
      `已启用实时前端变调：${clamped > 0 ? `+${clamped}` : clamped} 半音`,
      'info'
    );
  },
  applySoundscapeRecipe: async (recipeId) => {
    const st = get();
    const recipe = SOUNDSCAPE_RECIPES.find((r) => r.id === recipeId);
    if (!recipe) return;
    const curSc = st.settings.audio.soundscape ?? DEFAULT_APP_SETTINGS.audio.soundscape!;
    await st.updateAudioSettings({
      soundscape: {
        ...curSc,
        reverbRoom: recipe.reverbRoom,
        reverbWet: recipe.reverbWet,
        ambientMix: { ...recipe.ambientMix },
        activeRecipe: recipe.id,
        keepAmbientOnPause: true,
      },
    });
    await st.updateVisualSettings({
      scene: 'startide',
      startidePreset: recipe.stageMode,
    });
    if (recipe.pomodoroMinutes) {
      await st.setSleepTimer('minutes', recipe.pomodoroMinutes);
    } else if (recipe.sleepMinutes) {
      await st.setSleepTimer('minutes', recipe.sleepMinutes);
    }
    st.pushToast(`已激活港湾沉浸配方「${recipe.name}」`, 'success');
  },
  probeHiFiMpv: async (customPath) => {
    const status = await window.meloharbor.hifiProbeMpv(customPath);
    set({ hifiStatus: status });
    return status;
  },
  toggleHiFiMode: async (enabled) => {
    const st = get();
    const curHiFi = st.settings.audio.hifi ?? DEFAULT_APP_SETTINGS.audio.hifi!;
    if (enabled) {
      const status = await st.probeHiFiMpv();
      if (!status.available) {
        st.pushToast(
          status.lastError ||
            (st.capabilities.isMac
              ? '未探测到本机 mpv（可在终端运行 brew install mpv），继续使用内置 WebAudio 音频引擎'
              : '未探测到本机 mpv.exe，继续使用内置 WebAudio 音频引擎'),
          'warn'
        );
        return;
      }
      await st.updateAudioSettings({ hifi: { ...curHiFi, enabled: true } });
      audioEngine?.pause();
      if (st.currentTrack) {
        const nextSt = await window.meloharbor.hifiLoadAndPlay(
          st.currentTrack.trackId,
          playbackClock.getRawMediaTimeSec()
        );
        set({ hifiStatus: nextSt, playing: nextSt.active });
      }
      st.pushToast(
        st.capabilities.isMac
          ? '已开启 Hi-Fi CoreAudio 独占直通（WebAudio EQ / 分轨 / 声景已自动旁路）'
          : '已开启 Hi-Fi WASAPI 独占直通（WebAudio EQ / 分轨 / 声景已自动旁路）',
        'success'
      );
    } else {
      await st.updateAudioSettings({ hifi: { ...curHiFi, enabled: false } });
      const nextSt = await window.meloharbor.hifiCommand('stop');
      set({ hifiStatus: nextSt, playing: false });
      st.pushToast('已切回内置 WebAudio 精雕音频引擎', 'info');
    }
  },
  setActiveVideoElementRef: (el) => set({ activeVideoElementRef: el }),

  adjustTrackLyricOffset: async (deltaMs) => {
    const st = get();
    if (st.currentTrack) {
      const nextTrackOffset = Math.max(-15000, Math.min(15000, st.trackLyricOffsetMs + deltaMs));
      const audibleSec = playbackClock.getAudibleTimeSec();
      const disc = computeDiscreteLyricState(
        st.lyrics,
        audibleSec,
        st.settings.visual.lyricOffsetMs + nextTrackOffset
      );
      set({
        trackLyricOffsetMs: nextTrackOffset,
        activeLyricIndex: disc.activeLyricIndex,
        isChorusActive: disc.isChorusActive,
      });
      pushDesktopLyricAnchor(get(), audibleSec);
      try {
        await window.meloharbor.lyricsSaveTrackPrefs(st.currentTrack.trackId, {
          offsetMs: nextTrackOffset,
        });
      } catch {
        // non-fatal
      }
      const label =
        Math.abs(nextTrackOffset) >= 1000
          ? `${nextTrackOffset >= 0 ? '+' : ''}${(nextTrackOffset / 1000).toFixed(2)}s`
          : `${nextTrackOffset >= 0 ? '+' : ''}${nextTrackOffset}ms`;
      st.pushToast(`《${st.currentTrack.title}》单曲歌词偏移：${label}`, 'info');
      return;
    }
    const nextGlobal = Math.max(-15000, Math.min(15000, st.settings.visual.lyricOffsetMs + deltaMs));
    await st.updateVisualSettings({ lyricOffsetMs: nextGlobal });
    const label =
      Math.abs(nextGlobal) >= 1000
        ? `${nextGlobal >= 0 ? '+' : ''}${(nextGlobal / 1000).toFixed(2)}s`
        : `${nextGlobal >= 0 ? '+' : ''}${nextGlobal}ms`;
    st.pushToast(`全局歌词偏移：${label}`, 'info');
  },

  recalibrateCurrentTrackLyrics: async () => {
    const st = get();
    const track = st.currentTrack;
    const curLyrics = st.lyrics;
    if (!track || !curLyrics || curLyrics.lines.length === 0) {
      st.pushToast('当前暂无可校准的歌词', 'warn');
      return;
    }
    const targetEpoch = st.playbackEpoch;
    const targetTrackId = track.trackId;
    cancelPendingVocalAlignment();
    set({ trueSyncCalibrating: true });
    const abortCtrl = new AbortController();
    activeVocalAlignAbort = abortCtrl;
    try {
      await window.meloharbor.lyricsClearCalibratedCache?.(targetTrackId).catch(() => {});
      const streamRes = await resolvePlayableUrl(track, targetEpoch);
      if (!streamRes?.url || abortCtrl.signal.aborted || get().playbackEpoch !== targetEpoch) {
        set({ trueSyncCalibrating: false });
        return;
      }
      const isVerb = hasStudioVerbatimLyrics(curLyrics);
      const res = await runTrueSyncCalibrationOrAlignment({
        trackId: targetTrackId,
        audioUrl: streamRes.url,
        provider: track.source,
        lyrics: curLyrics,
        fallbackLineLyrics: curLyrics,
        isVerbatim: isVerb,
        forceRecalibrate: true,
        signal: abortCtrl.signal,
        onPartialLyrics: (partial) => {
          const cur = get();
          if (cur.playbackEpoch !== targetEpoch || cur.currentTrack?.trackId !== targetTrackId) return;
          set({ lyrics: partial });
          pushDesktopLyricAnchor(get(), playbackClock.getAudibleTimeSec());
        },
      });
      if (abortCtrl.signal.aborted || get().playbackEpoch !== targetEpoch) return;
      if (res.lyrics) {
        const audibleNow = playbackClock.getAudibleTimeSec();
        const latest = get();
        const mergedLyrics = preserveConcurrentTranslations(latest.lyrics, res.lyrics);
        const nextDisc = computeDiscreteLyricState(
          mergedLyrics,
          audibleNow,
          latest.settings.visual.lyricOffsetMs + latest.trackLyricOffsetMs
        );
        set({
          lyrics: mergedLyrics,
          activeLyricIndex: nextDisc.activeLyricIndex,
          isChorusActive: nextDisc.isChorusActive,
          trueSyncCalibrating: false,
        });
        pushDesktopLyricAnchor(get(), audibleNow);
        const shift = res.lyrics.masterShiftMs ?? 0;
        const shiftTxt = shift !== 0 ? `（母带校偏 ${shift > 0 ? '+' : ''}${shift}ms）` : '';
        st.pushToast(`音节级同步重校准完成${shiftTxt}`, 'success');
      } else {
        set({ trueSyncCalibrating: false });
        st.pushToast('未能提取当前音频流，请检查网络或切换音源后重试', 'warn');
      }
    } catch {
      if (get().playbackEpoch === targetEpoch) set({ trueSyncCalibrating: false });
    }
  },

  startCalibrationBeat: async () => {
    if (!audioEngine) return null;
    return audioEngine.startCalibrationMetronome();
  },

  stopCalibrationBeat: () => {
    audioEngine?.stopCalibrationMetronome();
  },

  getActiveOutputDeviceKey: () => {
    return audioEngine?.getActiveDeviceKey() || get().settings.audio.outputDeviceId || 'default';
  },

  saveCalibratedDeviceLatencyMs: async (latencyTrimMs) => {
    const clamped = Math.max(-300, Math.min(600, Math.round(latencyTrimMs)));
    const st = get();
    const deviceKey = audioEngine?.getActiveDeviceKey() || st.settings.audio.outputDeviceId || 'default';
    const nextMap = {
      ...(st.settings.audio.deviceLatencyMap ?? {}),
      [deviceKey]: clamped,
    };
    await st.updateAudioSettings({
      outputLatencyTrimMs: clamped,
      deviceLatencyMap: nextMap,
    });
    if (audioEngine) {
      playbackClock.setOutputLatencySec(audioEngine.computeOutputLatencySec());
    }
    pushDesktopLyricAnchor(get(), playbackClock.getAudibleTimeSec());
    st.pushToast(
      `已保存声画延迟校准（${clamped >= 0 ? '+' : ''}${clamped}ms · 设备：${deviceKey === 'default' ? '默认输出' : deviceKey}）`,
      'success'
    );
  },

  refreshTrackMoodTheme: async (force = false) => {
    const st = get();
    const track = st.currentTrack;
    if (!track) return;
    try {
      const theme = await window.meloharbor.themeGenerateForTrack(track.trackId, {
        force,
        fallbackAccent: st.adaptiveCoverHex,
      });
      if (get().currentTrack?.trackId === track.trackId && theme) {
        set({ currentMoodTheme: theme });
      }
    } catch {
      // Seamless fallback to cover adaptive accent or themeAccent
    }
  },

  navigate: (page) =>
    set({
      page,
      scenePanelOpen: false,
  sceneLiveScrubbing: false,
      mePanelOpen: false,
      queueOpen: false,
    }),

  setScenePanelOpen: (open) =>
    set((s) => ({
      scenePanelOpen: open,
      sceneLiveScrubbing: open ? s.sceneLiveScrubbing : false,
      mePanelOpen: open ? false : s.mePanelOpen,
      queueOpen: open ? false : s.queueOpen,
      aiDrawerOpen: open ? false : s.aiDrawerOpen,
    })),

  setSceneLiveScrubbing: (active) => set({ sceneLiveScrubbing: active }),

  setMePanelOpen: (open) =>
    set((s) => ({
      mePanelOpen: open,
      meCenterTarget: open ? s.meCenterTarget : null,
      scenePanelOpen: open ? false : s.scenePanelOpen,
      queueOpen: open ? false : s.queueOpen,
      aiDrawerOpen: open ? false : s.aiDrawerOpen,
    })),

  openScenePanel: (tab, options) =>
    set({
      scenePanelOpen: true,
      scenePanelTab: tab,
      scenePanelFocusAiApiKey: Boolean(options?.focusAiApiKey),
      mePanelOpen: false,
      queueOpen: false,
      aiDrawerOpen: false,
    }),

  consumeScenePanelTab: () => set({ scenePanelTab: null, scenePanelFocusAiApiKey: false }),

  openMeCenter: (tab, options) =>
    set({
      mePanelOpen: true,
      scenePanelOpen: false,
  sceneLiveScrubbing: false,
      queueOpen: false,
      aiDrawerOpen: false,
      meCenterTarget: {
        tab,
        focusAiApiKey: Boolean(options?.focusAiApiKey),
        nonce: Date.now(),
      },
    }),

  clearMeCenterTarget: () => set({ meCenterTarget: null }),

  setQueueOpen: (open) =>
    set((s) => ({
      queueOpen: open,
      scenePanelOpen: open ? false : s.scenePanelOpen,
      mePanelOpen: open ? false : s.mePanelOpen,
      aiDrawerOpen: open ? false : s.aiDrawerOpen,
    })),

  setStageDirectoryOpen: (open) => set({ stageDirectoryOpen: open }),

  setCommandBarOpen: (open) => set({ commandBarOpen: open }),
  setAiDrawerOpen: (open) =>
    set((s) => ({
      aiDrawerOpen: open,
      scenePanelOpen: open ? false : s.scenePanelOpen,
      mePanelOpen: open ? false : s.mePanelOpen,
      queueOpen: open ? false : s.queueOpen,
    })),
  setPerfHudOpen: (open) => set({ perfHudOpen: open }),
  setLyricPosterOpen: (open) => set({ lyricPosterOpen: open }),

  bumpBackdropToken: () => {
    const next = get().backdropToken + 1;
    set({ backdropToken: next });
    return next;
  },

  setStageDrsScale: (scale) => {
    const clamped = Math.max(0.75, Math.min(1.0, Math.round(scale * 100) / 100));
    if (Math.abs(get().stageDrsScale - clamped) >= 0.005) {
      set({ stageDrsScale: clamped });
    }
  },

  bootstrap: async () => {
    if (get().ready) return;
    const boot = await window.meloharbor.getBootstrap();

    // Auto-select quality tier on first boot if autoQualityTier enabled
    let settings = boot.settings;
    if (settings.visual.autoQualityTier && settings.visual.qualityTier !== boot.gpuInfo.recommendedTier) {
      settings = await window.meloharbor.updateSettings({
        visual: { ...settings.visual, qualityTier: boot.gpuInfo.recommendedTier },
      });
    }
    // Always start a fresh app launch at 1.00x natural speed so an accidental speed-slider drag
    // in a previous session NEVER traps users in permanent chipmunk/slow-mo playback!
    if (Math.abs((settings.audio.playbackRate ?? 1) - 1) > 0.005) {
      settings = await window.meloharbor.updateSettings({
        audio: { ...settings.audio, playbackRate: 1 },
      });
    }

    // Sync foreground/background visibility with windowMinimized so WebGL2 3D rendering 100% suspends
    // in Android background (eliminating background audio stuttering!) and resumes immediately on return.
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const syncVisibilityFlag = () => {
        const hidden = Boolean(document.hidden);
        if (get().windowMinimized !== hidden) {
          set({ windowMinimized: hidden });
        }
      };
      const healMinimizedFlag = () => {
        if (!document.hidden && get().windowMinimized) {
          set({ windowMinimized: false });
        }
      };
      document.addEventListener('visibilitychange', syncVisibilityFlag);
      window.addEventListener('focus', healMinimizedFlag);
    }

    playbackClock.subscribe((snap) => {
      const st = get();
      if (!st.lyrics || st.lyrics.lines.length === 0) {
        if (st.activeLyricIndex !== -1 || st.isChorusActive) {
          set({ activeLyricIndex: -1, isChorusActive: false });
        }
        return;
      }
      const totalOffset = st.settings.visual.lyricOffsetMs + st.trackLyricOffsetMs;
      const next = computeDiscreteLyricState(st.lyrics, snap.audiblePositionSec, totalOffset);
      if (next.activeLyricIndex !== st.activeLyricIndex || next.isChorusActive !== st.isChorusActive) {
        const lineChanged = next.activeLyricIndex !== st.activeLyricIndex;
        set({
          activeLyricIndex: next.activeLyricIndex,
          isChorusActive: next.isChorusActive,
        });
        audioEngine?.setChorusEnergy(next.isChorusActive ? 0.9 : 0.14);
        pushDesktopLyricAnchor(get(), snap.audiblePositionSec);
        if (lineChanged) {
          const nowMs = Date.now();
          if (nowMs - lastModLyricEventTs >= 180) {
            lastModLyricEventTs = nowMs;
            const curLine = next.activeLyricIndex >= 0 ? st.lyrics.lines[next.activeLyricIndex] ?? null : null;
            getModRuntime().broadcastEvent('lyrics:line', {
              trackId: st.currentTrack?.trackId ?? null,
              index: next.activeLyricIndex,
              line: curLine
                ? {
                    startMs: curLine.startMs,
                    endMs: curLine.endMs,
                    text: curLine.text,
                    translation: curLine.translation,
                    romaji: curLine.romaji,
                  }
                : null,
            });
          }
        }
      }
    });

    audioEngine = new AudioCraftEngine(settings.audio, {
      onTimeUpdate: (pos, dur) => {
        const state = get();
        set({ positionSec: pos, durationSec: dur });

        // Broadcast to standalone Desktop Lyrics & Mini Capsule overlays using Acoustic Ear-Time
        const audibleSec = playbackClock.getAudibleTimeSec();
        const totalOffset = state.settings.visual.lyricOffsetMs + state.trackLyricOffsetMs;
        const instrumentalNow = isInstrumentalLyrics(state.lyrics);
        const lrcLine = instrumentalNow
          ? { current: '', next: '', translation: '', activeLine: null }
          : getLyricLineAt(state.lyrics, audibleSec, totalOffset);
        if (state.desktopLyricsOpen && state.currentTrack) {
          pushDesktopLyricAnchor(state, audibleSec);
        }
        const miniPayload = state.currentTrack
          ? {
              title: state.currentTrack.title,
              artist: state.currentTrack.artist,
              coverUrl: state.currentCoverUrl,
              playing: state.playing,
              positionSec: pos,
              durationSec: dur,
              currentLyric: lrcLine.current || state.currentTrack.artist,
            }
          : null;
        if (state.miniCapsuleOpen && miniPayload) {
          window.meloharbor.broadcastMiniCapsule(miniPayload);
        }
        if (state.taskbarWidgetOpen && miniPayload) {
          window.meloharbor.broadcastTaskbarWidget(miniPayload);
        }
        // Push live lyric line to macOS top menu bar (notch-safe width enforced in macos-native.ts)
        if (state.capabilities.isMac && state.currentTrack && window.meloharbor.updateMacMenuBarLyric) {
          window.meloharbor.updateMacMenuBarLyric({
            text: lrcLine.current || state.currentTrack.title,
            title: state.currentTrack.title,
            artist: state.currentTrack.artist,
            playing: state.playing,
            preset: state.settings.audio.masterFx?.preset,
          });
        }

        // Sync Android Dynamic Island / MediaSession / SMTC whenever real duration loads (>0),
        // track changes, seek drift occurs, or periodic drift correction is due.
        const now = Date.now();
        if (state.currentTrack) {
          const trackChanged = state.currentTrack.trackId !== lastSmtcTrackId;
          const durChanged = dur > 0 && Math.abs(dur - lastSmtcDurationSec) >= 1;
          const expectedSmtcPos =
            lastSmtcSyncedPosSec + (state.playing && lastSmtcSyncedAt > 0 ? (now - lastSmtcSyncedAt) / 1000 : 0);
          const posDrift = Math.abs(pos - expectedSmtcPos) >= 2.5;
          const periodicDue = state.playing && dur > 0 && now - lastSmtcSyncedAt >= 15000;
          if (trackChanged || durChanged || posDrift || periodicDue) {
            lastSmtcTrackId = state.currentTrack.trackId;
            lastSmtcDurationSec = dur > 0 ? dur : 0;
            lastSmtcSyncedPosSec = pos;
            lastSmtcSyncedAt = now;
            window.meloharbor.updateSmtc({
              title: state.currentTrack.title,
              artist: state.currentTrack.artist,
              album: state.currentTrack.album,
              coverPath: state.currentTrack.coverCacheKey,
              playing: state.playing,
              positionSec: pos,
              durationSec: dur,
            });
          }
        }

        // Persist resume position gently (every 5s in foreground, 30s in background to avoid I/O contention with audio)
        const saveIntervalMs = typeof document !== 'undefined' && document.hidden ? 30000 : 5000;
        if (now - lastSavedPosTs > saveIntervalMs && state.currentTrack) {
          lastSavedPosTs = now;
          void window.meloharbor.updateSettings({
            playback: {
              currentTrackId: state.currentTrack.trackId,
              currentQueueItemId: state.currentQueueItemId,
              positionSec: pos,
            },
          });
        }
      },
      onPlaybackStateChange: (playing) => {
        const st = get();
        if (playing && st.pendingAutoSkip) {
          cancelPendingAutoSkip(true);
        }
        set({ playing });
        if (st.currentTrack) {
          window.meloharbor.updateSmtc({
            title: st.currentTrack.title,
            artist: st.currentTrack.artist,
            album: st.currentTrack.album,
            coverPath: st.currentTrack.coverCacheKey,
            playing,
            positionSec: st.positionSec,
            durationSec: st.durationSec,
          });
        }
      },
      onTrackEnded: async (epoch) => {
        const st = get();
        if (epoch !== st.playbackEpoch) return;

        // Record play history for Harbor Listening Log
        if (currentPlayedTrackId && currentPlayStartedAt > 0) {
          const listenedMs = Math.max(1000, Date.now() - currentPlayStartedAt);
          void window.meloharbor.libraryRecordPlayHistory(
            currentPlayedTrackId,
            st.settings.visual.scene,
            listenedMs
          );
          currentPlayStartedAt = 0;
        }

        await handleNaturalTrackEnded();
      },
      onGaplessAdvanced: async (nextTrack, handoffEpoch) => {
        const st = get();
        const plannedSlotTarget = st.plannedNextTarget;
        const plannedSlot =
          plannedSlotTarget?.kind === 'slot' && plannedSlotTarget.track.trackId === nextTrack.trackId
            ? st.queueItems.find((q) => q.queueItemId === plannedSlotTarget.queueItemId)
            : undefined;
        const matchingItem = plannedSlot ?? st.queueItems.find((q) => q.trackId === nextTrack.trackId);
        if (!matchingItem) return;

        cancelPendingAutoSkip(true);
        pushPlayHistorySlot(st.currentQueueItemId, matchingItem.queueItemId);

        // Immediately cancel any previous vocal-onset alignment, lock epoch, and clear old song's lyrics
        // so Song A's lyrics NEVER linger or scramble during Song B's opening!
        cancelPendingVocalAlignment();
        const nextDurSec = nextTrack.durationMs > 0 ? nextTrack.durationMs / 1000 : 0;
        const instantVerdict = analyzeTrackRhythmAndEmotion({
          track: nextTrack,
          lyrics: null,
          acoustic: null,
          beatGrid: null,
          isChorus: false,
          playing: true,
        });
        set((s) => {
          const nextMap = { ...s.playNextQueueIds };
          for (const [tid, qid] of Object.entries(nextMap)) {
            if (qid === matchingItem.queueItemId) delete nextMap[tid];
          }
          const nextPinned = s.pinnedNextQueueIds.filter((id) => id !== matchingItem.queueItemId);
          return {
            playbackEpoch: handoffEpoch,
            currentQueueItemId: matchingItem.queueItemId,
            playNextQueueIds: nextMap,
            pinnedNextQueueIds: nextPinned,
            currentTrack: nextTrack,
            lyrics: null,
            translatingLyrics: false,
            trackLyricOffsetMs: 0,
            activeLyricIndex: -1,
            isChorusActive: false,
            positionSec: 0,
            durationSec: nextDurSec,
            currentRhythmVerdict: instantVerdict,
            analyzingRhythmTrackId: null,
          };
        });
        recomputePlannedNext({ forceReplan: true, triggerPreload: false });
        currentPlayedTrackId = nextTrack.trackId;
        currentPlayStartedAt = Date.now();
        persistBackendCurrentQueueItem(matchingItem.queueItemId);

        const [lrc, lyricPrefs, acoustic, nextGrid, coverRes] = await Promise.all([
          window.meloharbor.lyricsLoadForTrack(nextTrack.trackId).catch(() => null),
          window.meloharbor.lyricsGetTrackPrefs(nextTrack.trackId).catch(() => null),
          window.meloharbor.libraryGetAcousticProfile(nextTrack.trackId).catch(() => null),
          window.meloharbor.analysisGetBeatGrid(nextTrack.trackId).catch(() => null),
          (async () => {
            let trackWithCover = nextTrack;
            if (!trackWithCover.coverCacheKey || /^https?:\/\//i.test(trackWithCover.coverCacheKey)) {
              try {
                const ensured = await window.meloharbor.libraryEnsureTrackCover(trackWithCover.trackId);
                if (ensured?.coverCacheKey) trackWithCover = ensured;
              } catch {
                // Non-fatal fallback
              }
            }
            const url = trackWithCover.coverCacheKey
              ? await window.meloharbor.toLocalMediaUrl(trackWithCover.coverCacheKey)
              : null;
            return { coverUrl: url, trackWithCover };
          })(),
        ]);

        // Strict epoch guard: if user manually switched tracks during gapless hydration, drop stale update!
        if (get().playbackEpoch !== handoffEpoch) return;

        const trackOffsetMs = lyricPrefs?.offsetMs ?? 0;
        const livePos = playbackClock.getAudibleTimeSec();
        const disc = computeDiscreteLyricState(
          lrc,
          livePos,
          get().settings.visual.lyricOffsetMs + trackOffsetMs
        );
        const nextVerdict = analyzeTrackRhythmAndEmotion({
          track: coverRes.trackWithCover,
          lyrics: lrc,
          acoustic,
          beatGrid: nextGrid,
          isChorus: disc.isChorusActive,
          playing: true,
        });
        beatClockPublisher.setBeatGrid(nextGrid);
        audioEngine?.applyReplayGain(acoustic);
        audioEngine?.updateTrackMetadata(coverRes.trackWithCover, coverRes.coverUrl);
        set({
          currentTrack: coverRes.trackWithCover,
          currentCoverUrl: coverRes.coverUrl,
          currentAcoustic: acoustic,
          currentBeatGrid: nextGrid,
          currentRhythmVerdict: nextVerdict,
          lyrics: lrc,
          trueSyncCalibrating: false,
          trackLyricOffsetMs: trackOffsetMs,
          activeLyricIndex: disc.activeLyricIndex,
          isChorusActive: disc.isChorusActive,
        });
        pushDesktopLyricAnchor(get(), livePos);
        if (get().settings.visual.autoStageMatch) {
          void get().applyAutoStageForCurrentTrack({ silent: true });
        }
        if (get().settings.visual.showTranslation && lrc && lrc.lines.length > 0) {
          void get().translateCurrentTrackLyrics({ silent: true });
        }
        // True-Sync v2.2: Cross-source verbatim complementation + mandatory NCC MasterOffsetCalibrator
        // + coarse-word subdivision + Tier-A CTC / Tier-B Formant+YIN+HPSS fallback (NEVER blindly skip calibration!)
        const visualNow = get().settings.visual;
        const cpuCores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
        const skipHeavyDecode =
          Boolean(get().capabilities.isAndroid) ||
          (visualNow.qualityTier === 'still' && (Boolean(get().gpuInfo.isSoftwareRenderer) || cpuCores <= 2));

        const scheduleGaplessTrueSync = (
          targetLyrics: ParsedLyrics,
          fallbackLines: ParsedLyrics | null,
          isVerbatim: boolean,
          delayMs: number
        ) => {
          if (skipHeavyDecode || !targetLyrics.lines.length || isAlreadyCalibratedV3(targetLyrics)) return;
          const targetTrackId = nextTrack.trackId;
          cancelPendingVocalAlignment();
          const abortCtrl = new AbortController();
          activeVocalAlignAbort = abortCtrl;
          activeVocalAlignTimer = setTimeout(() => {
            activeVocalAlignTimer = null;
            if (abortCtrl.signal.aborted || get().playbackEpoch !== handoffEpoch) return;
            set({ trueSyncCalibrating: true });
            void resolvePlayableUrl(nextTrack, handoffEpoch)
              .then((resolvedStream) => {
                if (!resolvedStream?.url || abortCtrl.signal.aborted || get().playbackEpoch !== handoffEpoch) return null;
                return runTrueSyncCalibrationOrAlignment({
                  trackId: targetTrackId,
                  audioUrl: resolvedStream.url,
                  provider: nextTrack.source,
                  lyrics: targetLyrics,
                  fallbackLineLyrics: fallbackLines,
                  isVerbatim,
                  signal: abortCtrl.signal,
                  onPartialLyrics: (partial) => {
                    const cur = get();
                    if (cur.playbackEpoch !== handoffEpoch || cur.currentTrack?.trackId !== targetTrackId) return;
                    set({ lyrics: partial });
                    pushDesktopLyricAnchor(get(), playbackClock.getAudibleTimeSec());
                  },
                });
              })
              .then((res) => {
                if (abortCtrl.signal.aborted) return;
                const latest = get();
                if (latest.playbackEpoch !== handoffEpoch || latest.currentTrack?.trackId !== targetTrackId) return;
                set({ trueSyncCalibrating: false });
                if (!res?.lyrics) return;
                const audibleNow = playbackClock.getAudibleTimeSec();
                const mergedLyrics = preserveConcurrentTranslations(latest.lyrics, res.lyrics);
                const nextDisc = computeDiscreteLyricState(
                  mergedLyrics,
                  audibleNow,
                  latest.settings.visual.lyricOffsetMs + latest.trackLyricOffsetMs
                );
                set({
                  lyrics: mergedLyrics,
                  activeLyricIndex: nextDisc.activeLyricIndex,
                  isChorusActive: nextDisc.isChorusActive,
                });
                pushDesktopLyricAnchor(get(), audibleNow);
              })
              .catch(() => {
                if (get().playbackEpoch === handoffEpoch) set({ trueSyncCalibrating: false });
              });
          }, delayMs);
        };

        const needsVerbatimUpgrade = !hasStudioVerbatimLyrics(lrc);
        if (needsVerbatimUpgrade && window.meloharbor.lyricsUpgradeVerbatim) {
          const targetTrackId = nextTrack.trackId;
          const baseLineLyrics = lrc;
          void window.meloharbor
            .lyricsUpgradeVerbatim(targetTrackId)
            .then((upgraded) => {
              if (!upgraded || !hasStudioVerbatimLyrics(upgraded)) return;
              const latest = get();
              if (latest.playbackEpoch !== handoffEpoch || latest.currentTrack?.trackId !== targetTrackId) {
                return;
              }
              const merged = mergeVerbatimUpgrade(latest.lyrics, upgraded);
              const audibleNow = playbackClock.getAudibleTimeSec();
              const nextDisc = computeDiscreteLyricState(
                merged,
                audibleNow,
                latest.settings.visual.lyricOffsetMs + latest.trackLyricOffsetMs
              );
              set({
                lyrics: merged,
                activeLyricIndex: nextDisc.activeLyricIndex,
                isChorusActive: nextDisc.isChorusActive,
              });
              pushDesktopLyricAnchor(get(), audibleNow);
              // NEVER skip calibration on cross-source verbatim lyrics: run NCC MasterOffsetCalibrator + coarse-word refinement!
              if (!isAlreadyCalibratedV3(merged)) {
                scheduleGaplessTrueSync(merged, baseLineLyrics, true, 120);
              }
            })
            .catch(() => {});
        }
        if (!skipHeavyDecode && lrc && lrc.lines.length > 0 && !isAlreadyCalibratedV3(lrc)) {
          scheduleGaplessTrueSync(lrc, lrc, !needsVerbatimUpgrade, 900);
        }
        void preloadStandbyTrack();
      },
      onDecodeFallback: async (track, mediaErrorCode, epoch) => {
        if (epoch !== get().playbackEpoch) return null;
        if (track.source !== 'local') return null;
        get().pushToast(
          `检测到音频封装解码受限 (ERR_${mediaErrorCode})，正在调用本机 FFmpeg 自动透明转码续播…`,
          'info'
        );
        try {
          const res = await window.meloharbor.audioTranscodeFallback(track.trackId);
          if (res.ok && res.url && epoch === get().playbackEpoch) {
            get().pushToast(
              `已自动透明转码 (${res.codecFrom || 'RAW'} → ${res.codecTo || 'WAV'}${res.cached ? ' · 命中缓存' : ''}) 并无感续播`,
              'success'
            );
            return res.url;
          }
          if (res.error) {
            get().pushToast(res.error, 'warn');
          }
        } catch {
          // fall through to regular error
        }
        return null;
      },
      onError: (msg, epoch) => {
        if (epoch !== get().playbackEpoch) return;
        set({ playing: false });
        const failedTrack = get().currentTrack;
        const failReason = msg || '该曲目播放异常或暂无可用音源';
        if (!tryModTakeoverUnplayable(failedTrack, failReason, epoch)) {
          const vipCfgNow = resolveVipCrossSourceModConfig(get().meloMods, get().meloModSafeMode);
          scheduleUnplayableAutoSkip(
            failedTrack,
            failReason,
            epoch,
            vipCfgNow.active && vipCfgNow.autoSkipOnNoMatch
              ? { delayMsOverride: vipCfgNow.autoSkipDelaySec * 1000 }
              : undefined
          );
        }
      },
      onPreviewStateChange: (active, track, remainingSec) => {
        set({
          aiPreviewActive: active,
          aiPreviewTrack: track,
          aiPreviewRemainingSec: remainingSec,
        });
      },
    });

    const handleNaturalTrackEnded = async () => {
      const st = get();
      // Cooperative Sleep Timer: end_of_track
      if (st.sleepTimer.active && st.sleepTimer.mode === 'end_of_track') {
        await window.meloharbor.sleepTimerSet({ mode: 'off' });
        set({ playing: false });
        st.pushToast('本曲已播完，睡眠定时已轻柔停止播放', 'info');
        return;
      }

      const mode = st.settings.audio.playMode;
      if (mode === 'repeat_one') {
        if (
          st.currentQueueItemId &&
          st.queueItems.some((q) => q.queueItemId === st.currentQueueItemId)
        ) {
          await st.playQueueItem(st.currentQueueItemId, true, 0);
          return;
        }
        if (st.currentTrack?.trackId.startsWith('mod:')) {
          const curEntry =
            st.modQueueIndex >= 0 && st.modQueueIndex < st.modPlaybackQueue.length
              ? st.modPlaybackQueue[st.modQueueIndex]
              : extractModEntryFromState(st, st.currentTrack.trackId, st.currentTrack);
          if (curEntry) {
            await st.playModTrackCandidate(curEntry.modId, curEntry.candidate, {
              preserveModQueue: true,
              preserveUnifiedQueue: true,
              queueItemId: st.currentQueueItemId,
            });
            return;
          }
        }
        audioEngine?.seek(0);
        void audioEngine?.play();
        return;
      }

      // Always validate `plannedNextTarget` through `planNextTrack(..., forceReplan: false)` so:
      // 1. Valid planned targets (including Shuffle Up-Next card) play identically with zero mismatch;
      // 2. Stale/removed/superseded targets are automatically recomputed against the live queue order!
      const target = planNextTrack({
        queueItems: st.queueItems,
        currentQueueItemId: st.currentQueueItemId,
        currentTrack: st.currentTrack,
        playMode: mode,
        playbackSource: st.playbackSource,
        allLibraryTracks: st.tracks,
        playNextQueueIds: st.playNextQueueIds,
        pinnedNextQueueIds: st.pinnedNextQueueIds,
        previousPlanned: st.plannedNextTarget,
        forceReplan: false,
      });

      // Sleep Timer: end_of_album checks if the planned next track changes album
      if (st.sleepTimer.active && st.sleepTimer.mode === 'end_of_album') {
        if (!target || target.track.album !== st.currentTrack?.album) {
          await window.meloharbor.sleepTimerSet({ mode: 'off' });
          set({ playing: false });
          st.pushToast('本张专辑已播完，睡眠定时已停止播放', 'info');
          return;
        }
      }

      if (!target) {
        set({ playing: false, plannedNextTarget: null });
        return;
      }

      await executePlannedTarget(target, { isAutoAdvance: true });
    };

    audioEngine.bindMediaSessionActions({
      onPlay: () => void get().togglePlay(),
      onPause: () => void get().togglePlay(),
      onPrev: () => void get().stepTrack(-1),
      onNext: () => void get().stepTrack(1),
      onSeek: (sec) => get().seekTo(sec),
    });

    const preloadStandbyTrack = async () => {
      const st = get();
      if (!audioEngine) return;
      if (st.settings.audio.playMode === 'repeat_one') {
        audioEngine.preloadNextTrack(null, null, null, null);
        return;
      }
      const planned = st.plannedNextTarget;
      // Only arm Deck B gapless handoff for in-queue local tracks (`kind === 'slot'`)
      // so `header_quick_search` transitions cleanly into the full 「全部歌曲」 queue via onTrackEnded.
      if (planned?.kind !== 'slot') {
        audioEngine.preloadNextTrack(null, null, null, null);
        return;
      }
      const nextTrack = planned.track;
      if (!nextTrack || nextTrack.source !== 'local' || !nextTrack.filePath || nextTrack.playability === 'missing_file') {
        audioEngine.preloadNextTrack(null, null, null, null);
        return;
      }
      const myEpoch = st.playbackEpoch;
      const expectedSlotId = planned.queueItemId;
      const [nextUrl, nextAcoustic, cachedGrid] = await Promise.all([
        window.meloharbor.toLocalMediaUrl(nextTrack.filePath),
        window.meloharbor.libraryGetAcousticProfile(nextTrack.trackId),
        window.meloharbor.analysisGetBeatGrid(nextTrack.trackId).catch(() => null),
      ]);
      const latestPlanned = get().plannedNextTarget;
      if (
        get().playbackEpoch !== myEpoch ||
        latestPlanned?.kind !== 'slot' ||
        latestPlanned.queueItemId !== expectedSlotId ||
        latestPlanned.track.trackId !== nextTrack.trackId
      ) {
        return;
      }
      audioEngine.preloadNextTrack(nextTrack, nextUrl, nextAcoustic, cachedGrid);
      // If AutoMix 2.0 is active and next track isn't analyzed yet, preemptively schedule with 'transition' priority!
      if (!cachedGrid && st.settings.audio.autoMixEnabled) {
        const remainingMs = Math.max(4000, (st.durationSec - st.positionSec) * 1000);
        void window.meloharbor
          .analysisRequestTrack(nextTrack.trackId, {
            priority: 'transition',
            playbackEpoch: myEpoch,
            deadlineMs: Date.now() + remainingMs,
          })
          .then((grid) => {
            const afterGridPlanned = get().plannedNextTarget;
            if (
              grid &&
              audioEngine &&
              get().playbackEpoch === myEpoch &&
              afterGridPlanned?.kind === 'slot' &&
              afterGridPlanned.queueItemId === expectedSlotId &&
              afterGridPlanned.track.trackId === nextTrack.trackId
            ) {
              audioEngine.preloadNextTrack(nextTrack, nextUrl, nextAcoustic, grid);
            }
          })
          .catch(() => {});
      }
    };
    preloadStandbyTrigger = preloadStandbyTrack;

    beatClockPublisher.setMode(settings.visual.beatFxMode ?? 'analyzed_only');

    const [winState, sleep, analysisSt, hifiSt, wpSt, wpDisplays, gwSt, updaterSt, avatarUrl, pendingFolders] = await Promise.all([
      window.meloharbor.getWindowState(),
      window.meloharbor.sleepTimerGet(),
      window.meloharbor.analysisGetStatus().catch(() => null),
      window.meloharbor.hifiGetStatus().catch(() => null),
      window.meloharbor.wallpaperGetStatus().catch(() => null),
      window.meloharbor.wallpaperGetDisplays().catch(() => []),
      window.meloharbor.stageGatewayGetStatus().catch(() => null),
      window.meloharbor.updaterGetState().catch(() => null),
      settings.profile?.avatarPath
        ? window.meloharbor.toLocalMediaUrl(settings.profile.avatarPath).catch(() => null)
        : Promise.resolve(null),
      window.meloharbor.webGetPendingFolderCount
        ? window.meloharbor.webGetPendingFolderCount().catch(() => 0)
        : Promise.resolve(0),
    ]);

    const resolvedCapabilities: HostCapabilities = boot.capabilities ?? {
      runtime: 'electron',
      isMobileViewport: false,
      supportsWinWallpaper: true,
      supportsTaskbarWidget: true,
      supportsNativeLyricsWindow: true,
      supportsDocumentPiP: false,
      supportsFileSystemAccess: false,
      supportsHiFiMpv: true,
      supportsFfmpegExport: true,
      supportsProviders: true,
      supportsDesktopUpdater: true,
      gatewayBaseUrl: null,
    };

    const isAndroidHost =
      Boolean(resolvedCapabilities.isAndroid) ||
      resolvedCapabilities.runtime === 'android' ||
      boot.platform === 'android';
    const initialAndroidHealth: AndroidDeviceHealth | null =
      boot.gpuInfo?.mobileHealth
        ? {
            ...boot.gpuInfo.mobileHealth,
            isCharging: Boolean(boot.gpuInfo.mobileHealth.isCharging),
          }
        : isAndroidHost
          ? {
              visibility: 'foreground',
              gpuSuspended: false,
              batteryPercent: 100,
              isCharging: false,
              lowPowerMode: false,
              thermalStatus: 0,
              effectiveTier: boot.gpuInfo?.recommendedTier || 'balanced',
              maxDpr: 2.25,
            }
          : null;
    const normalizedGpuInfo = isAndroidHost
      ? { ...boot.gpuInfo, onBattery: false, mobileHealth: initialAndroidHealth ?? undefined }
      : boot.gpuInfo;

    set({
      ready: true,
      settings,
      builtinAssets: boot.builtinAssets,
      gpuInfo: normalizedGpuInfo,
      androidHealth: initialAndroidHealth,
      stageDrsScale: 1.0,
      capabilities: resolvedCapabilities,
      webPendingFolderCount: pendingFolders,
      windowMaximized: winState.maximized,
      windowFullscreen: winState.fullscreen,
      windowMinimized: winState.minimized,
      desktopLyricsLocked: settings.desktop.desktopLyricsLocked,
      taskbarWidgetOpen: resolvedCapabilities.supportsTaskbarWidget && Boolean(settings.desktop.taskbarWidgetEnabled),
      sleepTimer: sleep,
      analysisStatus: analysisSt,
      hifiStatus: hifiSt,
      wallpaperStatus: wpSt,
      wallpaperDisplays: wpDisplays,
      wallpaperOccluded: Boolean(wpSt?.occluded),
      stageGatewayStatus: gwSt,
      updaterState: updaterSt,
      userAvatarUrl: avatarUrl || null,
      platform: boot.platform || window.meloharbor?.platform || '',
      installLocationNotice: boot.installLocationNotice ?? null,
    });
    if (typeof document !== 'undefined' && boot.platform) {
      document.documentElement.dataset.aurunePlatform = boot.platform;
    }

    // On Web / PWA: dismiss splash almost immediately once ready (no 3s desktop wait, no blocking on slow network!)
    if (resolvedCapabilities.runtime !== 'electron') {
      const splashWin = window as unknown as {
        __mhSplashStartTs?: number;
        __mhDismissSplash?: () => void;
      };
      const elapsed = performance.now() - (splashWin.__mhSplashStartTs ?? 0);
      const waitMs = Math.max(0, 350 - elapsed);
      setTimeout(() => {
        if (splashWin.__mhDismissSplash) {
          splashWin.__mhDismissSplash();
        } else {
          document.body.classList.remove('mh-booting');
          const splash = document.getElementById('mh-boot-splash');
          if (splash) splash.classList.add('mh-hidden');
        }
      }, waitMs);
    }

    if (updaterSt?.updatedFromVersion) {
      get().pushToast(`Aurune 已成功升级至 ${updaterSt.currentDisplayVersion}！`, 'success');
    } else if (updaterSt?.error) {
      get().pushToast(updaterSt.error, 'warn');
    }

    await Promise.all([
      get().refreshLibrary(),
      get().refreshQueue(),
      get().refreshAccounts(),
      get().refreshNavidromeStatus(),
      get().refreshSyncStatus(),
      get().refreshMeloMods(),
    ]);

    // Hydrate today's hybrid daily recommendations AFTER library & provider accounts are ready (avoids cold-start empty race!)
    void get().loadDailyRecommendations();

    // Restore last playing track & resume position (paused, ready to continue)
    const snap = get();
    const targetItem =
      snap.queueItems.find((i) => i.queueItemId === settings.playback.currentQueueItemId) ??
      snap.queueItems.find((i) => i.trackId === settings.playback.currentTrackId) ??
      snap.queueItems.find((i) => i.queueItemId === snap.currentQueueItemId) ??
      snap.queueItems[0];
    if (targetItem) {
      await get().playQueueItem(targetItem.queueItemId, false, settings.playback.positionSec || 0);
    }

    // Wire IPC event bus
    window.meloharbor.onEvent('web:capabilitiesChanged', (p) => {
      const nextCaps = p as HostCapabilities;
      if (nextCaps && nextCaps.runtime) {
        set({ capabilities: nextCaps });
      }
    });

    window.meloharbor.onEvent('updater:state', (p) => {
      const nextSnap = p as UpdateStateSnapshot;
      set((s) => ({
        updaterState: nextSnap,
        updateBannerDismissed:
          nextSnap.status === 'available' &&
          s.updaterState?.availableRelease?.version !== nextSnap.availableRelease?.version
            ? false
            : s.updateBannerDismissed,
      }));
    });

    window.meloharbor.onEvent('window:state', (p) => {
      const ws = p as { maximized: boolean; fullscreen: boolean; minimized: boolean };
      set({
        windowMaximized: ws.maximized,
        windowFullscreen: ws.fullscreen,
        windowMinimized: ws.minimized,
      });
    });

    // Android native lifecycle & thermal/battery health bridge (MainActivity + AuruneSystemPlugin -> MobileQualityGovernor):
    // 100% suspends WebGL2 3D rendering in background AND streams real thermalStatus / lowPowerMode / batteryPercent / isCharging
    // so Perceptual Split-DPR, Thermal DRS, and Immersive Micro HUD stay crisp and accurate at 0ms cold-start!
    window.meloharbor.onEvent('android:health', (p) => {
      const snap = p as (Partial<AndroidDeviceHealth> & { suspended?: boolean }) | null;
      if (!snap) return;
      const prev = get().androidHealth;
      const bg =
        snap.gpuSuspended !== undefined || snap.suspended !== undefined || snap.visibility !== undefined
          ? Boolean(snap.gpuSuspended || snap.suspended || snap.visibility === 'background')
          : Boolean(prev?.gpuSuspended);
      const mergedHealth: AndroidDeviceHealth = {
        visibility: bg ? 'background' : 'foreground',
        gpuSuspended: bg,
        batteryPercent:
          typeof snap.batteryPercent === 'number' && Number.isFinite(snap.batteryPercent)
            ? Math.max(0, Math.min(100, Math.round(snap.batteryPercent)))
            : (prev?.batteryPercent ?? 100),
        isCharging:
          typeof snap.isCharging === 'boolean' ? snap.isCharging : (prev?.isCharging ?? false),
        lowPowerMode:
          typeof snap.lowPowerMode === 'boolean' ? snap.lowPowerMode : (prev?.lowPowerMode ?? false),
        thermalStatus:
          typeof snap.thermalStatus === 'number' && Number.isFinite(snap.thermalStatus)
            ? Math.max(0, Math.min(4, Math.round(snap.thermalStatus)))
            : (prev?.thermalStatus ?? 0),
        effectiveTier: snap.effectiveTier ?? prev?.effectiveTier ?? get().settings.visual.qualityTier ?? 'balanced',
        maxDpr:
          typeof snap.maxDpr === 'number' && Number.isFinite(snap.maxDpr)
            ? snap.maxDpr
            : (prev?.maxDpr ?? 2.25),
      };
      set((s) => ({
        windowMinimized: bg,
        androidHealth: mergedHealth,
        gpuInfo: {
          ...s.gpuInfo,
          onBattery: false,
          mobileHealth: mergedHealth,
        },
      }));
    });

    // Cold-start race elimination: actively seed initial batteryPercent / isCharging / lowPowerMode / thermalStatus
    // right after listener registration so micro HUD & governor never wait for the first 1% battery change broadcast.
    if (isAndroidHost && typeof window !== 'undefined') {
      const cap = (
        window as unknown as {
          Capacitor?: {
            Plugins?: {
              AuruneSystem?: {
                getDeviceHealth?: () => Promise<{
                  batteryPercent?: number;
                  isCharging?: boolean;
                  lowPowerMode?: boolean;
                  thermalStatus?: number;
                }>;
              };
            };
          };
        }
      ).Capacitor;
      if (cap?.Plugins?.AuruneSystem?.getDeviceHealth) {
        void cap.Plugins.AuruneSystem.getDeviceHealth()
          .then((h) => {
            if (!h) return;
            const prev = get().androidHealth;
            const seededHealth: AndroidDeviceHealth = {
              visibility: prev?.visibility ?? 'foreground',
              gpuSuspended: Boolean(prev?.gpuSuspended),
              batteryPercent:
                typeof h.batteryPercent === 'number' && Number.isFinite(h.batteryPercent)
                  ? Math.max(0, Math.min(100, Math.round(h.batteryPercent)))
                  : (prev?.batteryPercent ?? 100),
              isCharging: typeof h.isCharging === 'boolean' ? h.isCharging : (prev?.isCharging ?? false),
              lowPowerMode:
                typeof h.lowPowerMode === 'boolean' ? h.lowPowerMode : (prev?.lowPowerMode ?? false),
              thermalStatus:
                typeof h.thermalStatus === 'number' && Number.isFinite(h.thermalStatus)
                  ? Math.max(0, Math.min(4, Math.round(h.thermalStatus)))
                  : (prev?.thermalStatus ?? 0),
              effectiveTier: prev?.effectiveTier ?? get().settings.visual.qualityTier ?? 'balanced',
              maxDpr: prev?.maxDpr ?? 2.25,
            };
            set((s) => ({
              androidHealth: seededHealth,
              gpuInfo: {
                ...s.gpuInfo,
                onBattery: false,
                mobileHealth: seededHealth,
              },
            }));
          })
          .catch(() => undefined);
      }
    }

    window.meloharbor.onEvent('playback:command', (p) => {
      const payload = p as { command?: string; value?: number };
      const cmd = payload?.command;
      if (cmd === 'toggle') void get().togglePlay();
      else if (cmd === 'play') {
        if (!get().playing) void get().togglePlay();
      } else if (cmd === 'pause') {
        if (get().playing) void get().togglePlay();
      } else if (cmd === 'prev') void get().stepTrack(-1);
      else if (cmd === 'next') void get().stepTrack(1);
      else if (cmd === 'seek' && typeof payload?.value === 'number' && Number.isFinite(payload.value)) {
        get().seekTo(payload.value);
      }
    });

    // Sprint 3 (T3.1): Wallpaper Mode status, fullscreen occlusion & bare-desktop mouse ripple bridge
    window.meloharbor.onEvent('wallpaper:status', (raw) => {
      const st = raw as WallpaperRuntimeStatus;
      set({
        wallpaperStatus: st,
        wallpaperOccluded: Boolean(st?.occluded),
        ...(st?.active ? { page: 'stage', scenePanelOpen: false, mePanelOpen: false, queueOpen: false } : {}),
      });
    });

    window.meloharbor.onEvent('wallpaper:occluded', (raw) => {
      const occ = Boolean((raw as { occluded?: boolean })?.occluded);
      set({ wallpaperOccluded: occ });
    });

    // Sprint 4 (E8.2): Batch Enrich live progress
    window.meloharbor.onEvent('library:enrichProgress', (raw) => {
      const prog = raw as BatchEnrichProgress;
      set({ batchEnrichProgress: prog });
    });

    window.meloharbor.onEvent('wallpaper:mouse', (raw) => {
      const ev = raw as { type?: 'move' | 'click'; normX?: number; normY?: number };
      if (typeof ev?.normX === 'number' && typeof ev?.normY === 'number') {
        window.dispatchEvent(new CustomEvent('meloharbor:wallpaperMouse', { detail: ev }));
      }
    });

    // Sprint 3 (T3.3): Open Stage Gateway status & remote command loopback (incl. AI Copilot 3.0!)
    window.meloharbor.onEvent('stageGateway:status', (raw) => {
      set({ stageGatewayStatus: raw as StageGatewayStatus });
    });

    window.meloharbor.onEvent('stageGateway:command', (raw) => {
      const cmd = raw as StageRemoteCommand;
      const st = get();
      if (!cmd?.type) return;
      switch (cmd.type) {
        case 'playback:toggle':
          void st.togglePlay();
          break;
        case 'playback:next':
          void st.stepTrack(1);
          break;
        case 'playback:prev':
          void st.stepTrack(-1);
          break;
        case 'playback:seek':
          st.seekTo(cmd.positionSec);
          break;
        case 'audio:volume':
          void st.updateAudioSettings({ volume: Math.max(0, Math.min(1, cmd.volume)), muted: false });
          break;
        case 'stage:setMode':
          void st.updateVisualSettings({ scene: 'startide', startidePreset: cmd.stageMode });
          break;
        case 'stem:toggleKtv': {
          const curStem = st.settings.audio.stemMixer ?? {
            enabled: false,
            preset: 'original' as const,
            gains: { vocals: 1, drums: 1, bass: 1, other: 1 },
            pitchSemitones: 0,
            useOnnxDemucs: false,
          };
          const turningOn = !(curStem.enabled && curStem.preset === 'ktv');
          void st.updateAudioSettings({
            stemMixer: turningOn
              ? {
                  ...curStem,
                  enabled: true,
                  preset: 'ktv',
                  gains: { vocals: 0.04, drums: 1.08, bass: 1.08, other: 1.08 },
                }
              : {
                  ...curStem,
                  enabled: false,
                  preset: 'original',
                  gains: { vocals: 1, drums: 1, bass: 1, other: 1 },
                },
          });
          break;
        }
        case 'soundscape:setRoom': {
          const curSc: SoundscapeSettings = st.settings.audio.soundscape ?? {
            reverbRoom: 'off',
            reverbWet: 0.42,
            ambientMix: {
              rain: 0,
              waves: 0,
              fireplace: 0,
              night_wind: 0,
              vinyl_crackle: 0,
            },
            keepAmbientOnPause: false,
            activeRecipe: null,
          };
          void st.updateAudioSettings({
            soundscape: { ...curSc, reverbRoom: cmd.room },
          });
          break;
        }
        case 'soundscape:applyRecipe':
          void st.applySoundscapeRecipe(cmd.recipe);
          break;
        case 'wallpaper:toggle':
          void st.toggleWallpaperMode();
          break;
        case 'ai:prompt':
          void (async () => {
            st.pushToast(`手机遥控 AI 副驾：「${cmd.prompt.slice(0, 24)}」`, 'info');
            await st.askAiCopilot(cmd.prompt);
            const prop = get().aiProposal;
            if (prop && !prop.applied) {
              await get().applyAiProposal(prop.candidates.map((c) => c.track.trackId));
            }
          })();
          break;
      }
    });

    // True-Sync v2.2: Silent 1.5s phase anchor heartbeat for standalone Desktop Lyrics window (eliminates long-play drift!)
    setInterval(() => {
      const st = get();
      if (!st.desktopLyricsOpen || !st.playing || !st.currentTrack) return;
      pushDesktopLyricAnchor(st, playbackClock.getAudibleTimeSec());
    }, 1500);

    // Throttled live Stage state publisher (zero work when Stage Gateway is stopped)
    setInterval(() => {
      const st = get();
      const gw = st.stageGatewayStatus;
      if (!gw?.running || (gw.obsClientCount === 0 && gw.remoteClientCount === 0)) return;
      const tSec = playbackClock.getAudibleTimeSec();
      const totalOffset = (st.settings.visual.lyricOffsetMs || 0) + (st.trackLyricOffsetMs || 0);
      const lineSnap = getLyricLineAt(st.lyrics, tSec, totalOffset);
      const curStem = st.settings.audio.stemMixer;
      const curSc = st.settings.audio.soundscape;
      const payload: StageLiveStatePayload = {
        trackId: st.currentTrack?.trackId ?? null,
        title: st.currentTrack?.title ?? 'Aurune',
        artist: st.currentTrack?.artist ?? 'Aurune',
        album: st.currentTrack?.album ?? '',
        coverUrl: st.currentCoverUrl ?? null,
        playing: st.playing,
        positionSec: tSec,
        durationSec: st.durationSec,
        volume: st.settings.audio.muted ? 0 : st.settings.audio.volume,
        stageMode: st.settings.visual.startidePreset,
        scene: st.settings.visual.scene,
        themeAccent: st.adaptiveCoverHex || st.settings.visual.themeAccent || '#e6c37a',
        lyricText: lineSnap.current,
        nextLyricText: lineSnap.next,
        translationText: st.settings.visual.showTranslation ? lineSnap.translation : '',
        isChorusActive: st.isChorusActive,
        ktvActive: Boolean(curStem?.enabled && curStem.preset === 'ktv'),
        reverbRoom: curSc?.reverbRoom ?? 'off',
        wallpaperActive: Boolean(st.wallpaperStatus?.active),
        activeRecipe: curSc?.activeRecipe ?? null,
      };
      window.meloharbor.stageGatewayPublishState(payload);
    }, 350);

    window.meloharbor.onEvent('library:changed', () => {
      void get().refreshLibrary();
    });

    window.meloharbor.onEvent('queue:changed', (p) => {
      const q = p as { queueEpoch: number; items: QueueItem[]; currentQueueItemId: string | null };
      const cur = get();
      if (q.queueEpoch === suppressedBackendQueueEpoch) {
        return;
      }
      // Never allow native-only backend broadcasts to clobber a Mod-scoped playlist queue!
      if (cur.playbackSource.kind === 'mod_source') {
        return;
      }
      const hasModSlots = cur.queueItems.some((item) => item.queueItemId.startsWith('modq_'));
      if (hasModSlots) {
        if (q.queueEpoch <= cur.queueEpoch) return;
        // Reconcile native backend updates (e.g. queueSetCurrent echo, track delete, AI proposal)
        // WITHOUT wiping interleaved `modq_` tracks out of the unified 「全部歌曲」 queue!
        const backendById = new Map(q.items.map((item) => [item.queueItemId, item]));
        const curNativeIds = new Set(
          cur.queueItems.filter((item) => !item.queueItemId.startsWith('modq_')).map((item) => item.queueItemId)
        );
        const sameNativeSet =
          backendById.size === curNativeIds.size &&
          Array.from(curNativeIds).every((id) => backendById.has(id));
        if (sameNativeSet) {
          // Pure `queueSetCurrent` / metadata echo -> advance queueEpoch only, keep unified queue intact!
          set({ queueEpoch: q.queueEpoch });
          return;
        }
        const reconciled: QueueItem[] = [];
        for (const existing of cur.queueItems) {
          if (existing.queueItemId.startsWith('modq_')) {
            reconciled.push(existing);
          } else {
            const fresh = backendById.get(existing.queueItemId);
            if (fresh) reconciled.push(fresh);
          }
        }
        for (const incoming of q.items) {
          if (!curNativeIds.has(incoming.queueItemId)) {
            reconciled.push(incoming);
          }
        }
        const reindexed = reconciled.map((item, idx) => ({ ...item, position: idx }));
        const nextCurId =
          cur.currentQueueItemId && reindexed.some((item) => item.queueItemId === cur.currentQueueItemId)
            ? cur.currentQueueItemId
            : (q.currentQueueItemId && reindexed.some((item) => item.queueItemId === q.currentQueueItemId)
                ? q.currentQueueItemId
                : (reindexed[0]?.queueItemId ?? null));
        const survivingIds = new Set(reindexed.map((item) => item.queueItemId));
        set({
          queueEpoch: q.queueEpoch,
          queueItems: reindexed,
          currentQueueItemId: nextCurId,
          pinnedNextQueueIds: cur.pinnedNextQueueIds.filter(
            (id) => survivingIds.has(id) && id !== nextCurId
          ),
        });
        recomputePlannedNext({ forceReplan: false, triggerPreload: true });
        return;
      }
      if (q.queueEpoch < cur.queueEpoch) return;
      // Guard against out-of-order stale `queueSetCurrent` broadcasts rewinding `currentQueueItemId`
      // during rapid track switches (A -> B) or stale backend cursor echoes!
      let resolvedCurrentQid = q.currentQueueItemId;
      const inFlightTarget = pendingBackendCurrentQid;
      if (
        inFlightTarget &&
        q.currentQueueItemId !== inFlightTarget &&
        q.items.some((item) => item.queueItemId === inFlightTarget)
      ) {
        resolvedCurrentQid = inFlightTarget;
      } else if (
        cur.currentQueueItemId &&
        q.currentQueueItemId !== cur.currentQueueItemId &&
        q.items.some((item) => item.queueItemId === cur.currentQueueItemId) &&
        cur.currentTrack &&
        q.items.find((item) => item.queueItemId === cur.currentQueueItemId)?.trackId === cur.currentTrack.trackId &&
        q.items.length === cur.queueItems.length &&
        q.items.every((item, idx) => item.queueItemId === cur.queueItems[idx]?.queueItemId)
      ) {
        resolvedCurrentQid = cur.currentQueueItemId;
      }
      const validSlotIds = new Set(q.items.map((item) => item.queueItemId));
      const nextPinned = cur.pinnedNextQueueIds.filter(
        (id) => validSlotIds.has(id) && id !== resolvedCurrentQid
      );
      set({
        queueEpoch: q.queueEpoch,
        queueItems: q.items,
        currentQueueItemId: resolvedCurrentQid,
        pinnedNextQueueIds: nextPinned,
      });
      recomputePlannedNext({ forceReplan: false, triggerPreload: true });
    });

    window.meloharbor.onEvent('scan:progress', (p) => {
      const ev = p as ScanProgressEvent;
      set({ scanProgress: ev.done ? null : ev });
    });

    window.meloharbor.onEvent('sleepTimer:changed', (p) => {
      set({ sleepTimer: p as SleepTimerState });
    });

    window.meloharbor.onEvent('sleepTimer:fadeNow', (p) => {
      const fadeSec = Number((p as { fadeOutSec?: number })?.fadeOutSec ?? 10);
      audioEngine?.performSleepFadeOut(fadeSec);
      get().pushToast(`睡眠定时启动：正在 ${fadeSec} 秒内温柔渐弱暂停`, 'info');
    });

    window.meloharbor.onEvent('overlay:lyricsLockChanged', (p) => {
      const locked = Boolean((p as { locked?: boolean })?.locked);
      set({ desktopLyricsLocked: locked });
    });

    window.meloharbor.onEvent('system:crashRecovered', () => {
      get().pushToast('已自动从渲染异常恢复，正在续播先前曲目与进度', 'success');
    });

    window.meloharbor.onEvent('system:gpuReset', () => {
      get().bumpBackdropToken();
      get().pushToast('检测到显卡驱动重置，已无感重建沉浸舞台', 'info');
    });

    window.meloharbor.onEvent('system:powerState', (raw) => {
      const ev = raw as { onBattery?: boolean; suspended?: boolean };
      // Ignore suspend/resume notifications that omit `onBattery` so locking screen or waking on battery
      // NEVER falsely resets `gpuInfo.onBattery` to `false`!
      if (typeof ev?.onBattery !== 'boolean') return;
      const nextBattery = ev.onBattery;
      const prevBattery = Boolean(get().gpuInfo.onBattery);
      set((s) => ({ gpuInfo: { ...s.gpuInfo, onBattery: nextBattery } }));
      if (nextBattery !== prevBattery && get().settings.visual.autoQualityTier) {
        get().pushToast(
          nextBattery
            ? '检测到笔记本电池供电，已自动启用轻薄本低功耗渲染'
            : '已接入电源，画质档位自动恢复',
          'info'
        );
      }
    });

    // Web / Chromium Battery Status API fallback for browser & PWA ultrabooks ONLY.
    // NEVER enable on Android phones/tablets — phones run unplugged by design, and forcing `onBattery: true`
    // would falsely trap Android devices in laptop-battery Eco mode (0.9x blurry canvas)!
    // Android uses native `android:health` (thermalStatus / lowPowerMode / batteryPercent <= 15%) instead.
    if (
      !isAndroidHost &&
      typeof navigator !== 'undefined' &&
      typeof (navigator as Navigator & { getBattery?: () => Promise<{ charging: boolean; addEventListener: (ev: string, fn: () => void) => void }> }).getBattery === 'function'
    ) {
      void (navigator as Navigator & { getBattery: () => Promise<{ charging: boolean; addEventListener: (ev: string, fn: () => void) => void }> })
        .getBattery()
        .then((bat) => {
          const syncBat = () => {
            const onBat = !bat.charging;
            set((s) => (Boolean(s.gpuInfo.onBattery) === onBat ? s : { gpuInfo: { ...s.gpuInfo, onBattery: onBat } }));
          };
          syncBat();
          bat.addEventListener('chargingchange', syncBat);
        })
        .catch(() => {});
    }

    // Sprint 2 IPC events: beat grid updates & Hi-Fi MPV live playback clock
    window.meloharbor.onEvent('analysis:beatGridReady', (p) => {
      const grid = p as TrackBeatGrid;
      if (!grid?.trackId) return;
      const st = get();
      if (st.currentTrack?.trackId === grid.trackId) {
        beatClockPublisher.setBeatGrid(grid);
        audioEngine?.setCurrentBeatGrid(grid);
        const upgradedVerdict = analyzeTrackRhythmAndEmotion({
          track: st.currentTrack,
          lyrics: st.lyrics,
          acoustic: st.currentAcoustic,
          beatGrid: grid,
          moodTheme: st.currentMoodTheme,
          isChorus: st.isChorusActive,
          playing: st.playing,
        });
        set({ currentBeatGrid: grid, currentRhythmVerdict: upgradedVerdict });
        if (st.settings.visual.autoStageMatch && Math.abs((st.currentRhythmVerdict?.bpmUsed ?? 96) - upgradedVerdict.bpmUsed) >= 12) {
          void get().applyAutoStageForCurrentTrack({ silent: true, onlyIfArchetypeChanged: true });
        }
      }
    });

    window.meloharbor.onEvent('hifi:status', (p) => {
      set({ hifiStatus: p as HiFiRuntimeStatus });
    });

    window.meloharbor.onEvent('hifi:clock', (p) => {
      const ev = p as {
        positionSec: number;
        durationSec: number;
        playing: boolean;
        outputLatencySec?: number;
        forceSnap?: boolean;
      };
      const st = get();
      if (!st.settings.audio.hifi?.enabled) return;
      const trimMs = audioEngine?.getActiveDeviceLatencyTrimMs() ?? (st.settings.audio.outputLatencyTrimMs ?? 0);
      const outLatencySec = Math.max(0, (ev.outputLatencySec ?? 0.05) + trimMs / 1000);
      playbackClock.update(ev.positionSec, ev.durationSec, ev.playing, Boolean(ev.forceSnap), {
        outputLatencySec: outLatencySec,
      });
      set({
        positionSec: ev.positionSec,
        durationSec: ev.durationSec,
        playing: ev.playing,
      });
    });

    window.meloharbor.onEvent('hifi:ended', () => {
      if (get().settings.audio.hifi?.enabled) {
        void handleNaturalTrackEnded();
      }
    });

    // macOS native Application Menu / Tray / Dock / Deep Link / open-file events
    window.meloharbor.onEvent('scene:importedFromFile', (p) => {
      const res = p as { imported?: boolean; settings?: AppSettings; pack?: { name?: string }; error?: string };
      if (res?.imported && res.settings) {
        set({ settings: res.settings });
        audioEngine?.applySettings(res.settings.audio);
        get().pushToast(`已从场景包导入「${res.pack?.name || '自定义氛围场景'}」`, 'success');
      } else if (res?.error) {
        get().pushToast(`场景包导入失败：${res.error}`, 'warn');
      }
    });
    window.meloharbor.onEvent('native:openSettings', () => {
      get().openScenePanel('system');
    });
    window.meloharbor.onEvent('native:navigate', (p) => {
      const payload = p as { page?: 'home' | 'library' | 'stage'; modeId?: string | null };
      if (payload?.page) {
        get().navigate(payload.page);
      }
      if (payload?.modeId) {
        void get().updateVisualSettings({
          scene: 'startide',
          stageArchitecture: 'preset',
          startidePreset: payload.modeId as VisualSettings['startidePreset'],
        });
      }
    });
    window.meloharbor.onEvent('native:selectMasterFxPreset', (p) => {
      const payload = p as { preset?: MasterFxPresetId };
      if (payload?.preset && payload.preset !== 'custom') {
        const cur = {
          ...DEFAULT_MASTER_FX_SETTINGS,
          ...(get().settings.audio.masterFx ?? {}),
        };
        const next = buildMasterFxFromPreset(payload.preset, cur);
        void get().updateAudioSettings({ masterFx: next });
      }
    });
    window.meloharbor.onEvent('native:macMenuBarLyricsMode', (p) => {
      const payload = p as { mode?: MacMenuBarLyricsMode };
      if (payload?.mode) {
        set((s) => ({
          settings: {
            ...s.settings,
            desktop: { ...s.settings.desktop, macMenuBarLyricsMode: payload.mode },
          },
        }));
      }
    });
    window.meloharbor.onEvent('library:externalOpened', (p) => {
      const payload = p as { trackIds?: string[] };
      const ids = Array.isArray(payload?.trackIds) ? payload.trackIds.filter(Boolean) : [];
      if (ids.length > 0) {
        void get()
          .refreshLibrary()
          .then(() => get().playTrackFromList(ids, ids[0], 'manual', false));
      }
    });

    // Hold 100% opaque obsidian-gold splash cleanly for 3.0s on Electron desktop (Web already dismissed above)
    if (resolvedCapabilities.runtime === 'electron') {
      const splashWin = window as unknown as {
        __mhSplashStartTs?: number;
        __mhDismissSplash?: () => void;
      };
      const splashElapsed = performance.now() - (splashWin.__mhSplashStartTs ?? 0);
      const splashRemainingMs = Math.max(0, 3000 - splashElapsed);
      setTimeout(() => {
        if (splashWin.__mhDismissSplash) {
          splashWin.__mhDismissSplash();
        } else {
          document.body.classList.remove('mh-booting');
          const splash = document.getElementById('mh-boot-splash');
          if (splash) splash.classList.add('mh-hidden');
        }
      }, splashRemainingMs);
    }

    // Save exact second & flush any debounced visual/audio slider writes on window unload
    window.addEventListener('beforeunload', () => {
      flushPendingVisualPersist((updated) => set({ settings: updated }));
      flushPendingAudioPersist((updated) => set({ settings: updated }));
      const st = get();
      if (st.currentTrack) {
        void window.meloharbor.updateSettings({
          playback: {
            currentTrackId: st.currentTrack.trackId,
            currentQueueItemId: st.currentQueueItemId,
            positionSec: audioEngine?.getCurrentTime() ?? st.positionSec,
          },
        });
      }
    });
  },

  refreshLibrary: async () => {
    const [libRes, playlists, deletedTracks, deletedPlaylists, recent, summary] = await Promise.all([
      window.meloharbor.libraryListTracks(),
      window.meloharbor.playlistList(),
      window.meloharbor.libraryListDeletedTracks(),
      window.meloharbor.playlistListDeleted(),
      window.meloharbor.libraryGetRecentTracks(12),
      window.meloharbor.libraryGetListeningSummary(),
    ]);
    const st = get();
    let updatedCurrent = st.currentTrack;
    let updatedCoverUrl = st.currentCoverUrl;
    if (st.currentTrack) {
      const fresh = libRes.tracks.find((t) => t.trackId === st.currentTrack!.trackId);
      if (fresh) {
        updatedCurrent = fresh;
        if (
          fresh.coverCacheKey &&
          !/^https?:\/\//i.test(fresh.coverCacheKey) &&
          (!st.currentCoverUrl || /^https?:\/\//i.test(st.currentCoverUrl))
        ) {
          try {
            updatedCoverUrl = await window.meloharbor.toLocalMediaUrl(fresh.coverCacheKey);
          } catch {
            // Ignore
          }
        }
      } else if (deletedTracks.some((dt) => dt.trackId === st.currentTrack!.trackId)) {
        updatedCurrent = null;
        updatedCoverUrl = null;
      }
    }
    const merged = mergeWithModLibrary(libRes.tracks, playlists, st.modImportedTracks, st.meloMods);
    if (st.currentTrack?.source === 'mod') {
      const freshMod = merged.tracks.find((t) => t.trackId === st.currentTrack!.trackId);
      if (freshMod) {
        updatedCurrent = { ...st.currentTrack, isFavorite: freshMod.isFavorite, providerMeta: freshMod.providerMeta };
      }
    }
    const deletedIdSet = new Set(deletedTracks.map((dt) => dt.trackId));
    const mergedTrackMap = new Map(merged.tracks.map((t) => [t.trackId, t]));
    const syncedDaily = st.dailyRecommendations
      ? {
          ...st.dailyRecommendations,
          items: st.dailyRecommendations.items
            .filter((item) => !deletedIdSet.has(item.track.trackId))
            .map((item) => {
              const live = mergedTrackMap.get(item.track.trackId);
              return live
                ? { ...item, track: live, isDiscovery: live.isFavorite ? false : item.isDiscovery }
                : item;
            }),
        }
      : null;
    set({
      tracks: merged.tracks,
      playlists: merged.playlists,
      deletedTracks,
      deletedPlaylists,
      recentTracks: recent,
      listeningSummary: summary,
      currentTrack: updatedCurrent,
      currentCoverUrl: updatedCoverUrl,
      dailyRecommendations: syncedDaily,
    });
    if (get().playbackSource.kind === 'header_quick_search' || !get().plannedNextTarget) {
      recomputePlannedNext({ forceReplan: false, triggerPreload: false });
    }
  },

  deleteTracks: async (trackIds, label) => {
    const unique = Array.from(new Set(trackIds.map((id) => String(id || '').trim()).filter(Boolean)));
    if (unique.length === 0) return;
    const idSet = new Set(unique);
    const modTrackIds = unique.filter((id) => id.startsWith('mod:'));
    const nativeTrackIds = unique.filter((id) => !id.startsWith('mod:'));
    const curTrack = get().currentTrack;
    const deletingCurrent = Boolean(curTrack && idSet.has(curTrack.trackId));

    if (modTrackIds.length > 0) {
      const modIdSet = new Set(modTrackIds);
      set((s) => {
        const nextModImported = s.modImportedTracks.filter((x) => {
          const tid = `mod:${(x.modId || 'external').trim() || 'external'}:${x.candidate.id}`;
          return !modIdSet.has(tid);
        });
        savePersistedModImportedTracks(nextModImported);
        const merged = mergeWithModLibrary(s.tracks, s.playlists, nextModImported, s.meloMods);
        return {
          modImportedTracks: nextModImported,
          tracks: merged.tracks,
          playlists: merged.playlists,
        };
      });
    }

    if (nativeTrackIds.length > 0) {
      await window.meloharbor.libraryDeleteTracks(nativeTrackIds);
    }
    if (deletingCurrent) {
      cancelPendingAutoSkip(true);
      cancelPendingVocalAlignment();
      audioEngine?.pause(true);
      playbackClock.reset();
      set({
        playing: false,
        currentTrack: null,
        currentCoverUrl: null,
        lyrics: null,
        translatingLyrics: false,
        trackLyricOffsetMs: 0,
        activeLyricIndex: -1,
        isChorusActive: false,
        positionSec: 0,
        durationSec: 0,
      });
    }
    set((s) => {
      const nextMap = { ...s.playNextQueueIds };
      for (const tid of unique) {
        delete nextMap[tid];
      }
      const hadInQueue = s.queueItems.some((q) => idSet.has(q.trackId));
      const nextQueueItems = hadInQueue
        ? s.queueItems.filter((q) => !idSet.has(q.trackId)).map((q, idx) => ({ ...q, position: idx }))
        : s.queueItems;
      const nextCurQid =
        hadInQueue && s.currentQueueItemId && !nextQueueItems.some((q) => q.queueItemId === s.currentQueueItemId)
          ? null
          : s.currentQueueItemId;
      const survivingIds = new Set(nextQueueItems.map((q) => q.queueItemId));
      return {
        playNextQueueIds: nextMap,
        pinnedNextQueueIds: hadInQueue
          ? s.pinnedNextQueueIds.filter((id) => survivingIds.has(id))
          : s.pinnedNextQueueIds,
        dailyRecommendations: s.dailyRecommendations
          ? {
              ...s.dailyRecommendations,
              items: s.dailyRecommendations.items.filter((item) => !idSet.has(item.track.trackId)),
            }
          : null,
        ...(hadInQueue
          ? {
              queueEpoch: s.queueEpoch + 1,
              queueItems: nextQueueItems,
              currentQueueItemId: nextCurQid,
            }
          : {}),
      };
    });
    await Promise.all([get().refreshLibrary(), get().refreshQueue()]);
    recomputePlannedNext({ forceReplan: false, triggerPreload: true });
    const allWereMod = nativeTrackIds.length === 0 && modTrackIds.length > 0;
    get().pushToast(
      allWereMod
        ? label
          ? `已从扩展 Mod 收藏中移除《${label}》`
          : `已从扩展 Mod 收藏中移除 ${modTrackIds.length} 首歌曲`
        : label
          ? `已将《${label}》移入「已删除」（可随时恢复）`
          : `已将 ${unique.length} 首歌曲移入「已删除」（可随时恢复）`,
      'info'
    );
  },

  restoreTrack: async (trackId) => {
    const restored = await window.meloharbor.libraryRestoreTrack(trackId);
    await get().refreshLibrary();
    if (restored) {
      get().pushToast(`已恢复《${restored.title}》至「全部歌曲」`, 'success');
    }
  },

  permanentlyDeleteTrack: async (trackId) => {
    const target = get().deletedTracks.find((t) => t.trackId === trackId);
    await window.meloharbor.libraryPermanentlyDeleteTrack(trackId);
    set((s) => ({
      dailyRecommendations: s.dailyRecommendations
        ? {
            ...s.dailyRecommendations,
            items: s.dailyRecommendations.items.filter((item) => item.track.trackId !== trackId),
          }
        : null,
    }));
    await Promise.all([get().refreshLibrary(), get().refreshQueue()]);
    get().pushToast(
      target ? `已彻底移除《${target.title}》记录（后续同步仍归入「已删除」）` : '已彻底移除该曲目记录',
      'info'
    );
  },

  deletePlaylist: async (playlistId, name) => {
    if (playlistId.startsWith('modpl:')) {
      const plName = safeDecodeModPlaylistName(playlistId);
      let stoppedCurrent = false;
      set((s) => {
        const nextMod = s.modImportedTracks.filter((x) => x.playlistName !== plName);
        savePersistedModImportedTracks(nextMod);
        const merged = mergeWithModLibrary(s.tracks, s.playlists, nextMod, s.meloMods);
        const survivingModIds = new Set(merged.tracks.filter((t) => t.source === 'mod').map((t) => t.trackId));
        const prunedQueue = s.queueItems
          .filter((q) => !q.trackId.startsWith('mod:') || survivingModIds.has(q.trackId))
          .map((q, idx) => ({ ...q, position: idx }));
        const queueChanged = prunedQueue.length !== s.queueItems.length;
        const curRemoved = Boolean(
          s.currentTrack?.trackId.startsWith('mod:') && !survivingModIds.has(s.currentTrack.trackId)
        );
        if (curRemoved) stoppedCurrent = true;
        return {
          modImportedTracks: nextMod,
          tracks: merged.tracks,
          playlists: merged.playlists,
          ...(queueChanged
            ? {
                queueEpoch: s.queueEpoch + 1,
                queueItems: prunedQueue,
                pinnedNextQueueIds: s.pinnedNextQueueIds.filter((id) =>
                  prunedQueue.some((q) => q.queueItemId === id)
                ),
                currentQueueItemId:
                  s.currentQueueItemId && prunedQueue.some((q) => q.queueItemId === s.currentQueueItemId)
                    ? s.currentQueueItemId
                    : null,
              }
            : {}),
          ...(curRemoved
            ? {
                playing: false,
                currentTrack: null,
                currentCoverUrl: null,
                lyrics: null,
                activeLyricIndex: -1,
                positionSec: 0,
                durationSec: 0,
              }
            : {}),
        };
      });
      if (stoppedCurrent) {
        cancelPendingAutoSkip(true);
        cancelPendingVocalAlignment();
        audioEngine?.pause(true);
        playbackClock.reset();
      }
      recomputePlannedNext({ forceReplan: false, triggerPreload: true });
      get().pushToast(`已删除 Mod 歌单「${name || plName}」`, 'info');
      return;
    }
    const target = get().playlists.find((p) => p.playlistId === playlistId);
    const prevCurrentId = get().currentTrack?.trackId ?? null;
    await window.meloharbor.playlistDelete(playlistId);
    await Promise.all([get().refreshLibrary(), get().refreshQueue()]);
    if (prevCurrentId && !get().currentTrack) {
      cancelPendingVocalAlignment();
      audioEngine?.pause(true);
      playbackClock.reset();
      set({
        playing: false,
        lyrics: null,
        translatingLyrics: false,
        trackLyricOffsetMs: 0,
        activeLyricIndex: -1,
        isChorusActive: false,
        positionSec: 0,
        durationSec: 0,
      });
    }
    get().pushToast(
      `已将歌单「${name || target?.name || '歌单'}」及其专属曲目移入「已删除」（可随时恢复）`,
      'info'
    );
  },

  restorePlaylist: async (playlistId) => {
    const restored = await window.meloharbor.playlistRestore(playlistId);
    await get().refreshLibrary();
    if (restored) {
      get().pushToast(`已恢复歌单「${restored.name}」及其曲目至正常状态`, 'success');
    }
  },

  permanentlyDeletePlaylist: async (playlistId) => {
    const target = get().deletedPlaylists.find((p) => p.playlistId === playlistId);
    await window.meloharbor.playlistPermanentlyDelete(playlistId);
    await Promise.all([get().refreshLibrary(), get().refreshQueue()]);
    get().pushToast(
      target ? `已彻底移除歌单「${target.name}」记录（后续同步仍归入「已删除」）` : '已彻底移除该歌单记录',
      'info'
    );
  },

  restoreAllDeleted: async () => {
    const res = await window.meloharbor.trashRestoreAll();
    await get().refreshLibrary();
    if (res.restoredTracks + res.restoredPlaylists > 0) {
      get().pushToast(
        `已全部恢复：${res.restoredTracks} 首歌曲、${res.restoredPlaylists} 个歌单`,
        'success'
      );
    }
  },

  emptyDeletedTrash: async () => {
    const res = await window.meloharbor.trashEmpty();
    await Promise.all([get().refreshLibrary(), get().refreshQueue()]);
    if (res.deletedTracks + res.deletedPlaylists > 0) {
      get().pushToast(
        `已清空「已删除」：彻底清除 ${res.deletedTracks} 首歌曲、${res.deletedPlaylists} 个歌单记录`,
        'info'
      );
    }
  },

  refreshQueue: async () => {
    const snap = await window.meloharbor.queueGet();
    const cur = get();
    // Preserve Mod-scoped queues cleanly without clobbering them with native-only backend snapshot
    if (cur.playbackSource.kind === 'mod_source') {
      recomputePlannedNext({ forceReplan: false, triggerPreload: true });
      return;
    }
    const hasModSlots = cur.queueItems.some((item) => item.queueItemId.startsWith('modq_'));
    if (hasModSlots) {
      // Reconcile native backend slots (e.g. after deleting a track or playlist) while keeping live `modq_` peers intact!
      const backendById = new Map(snap.items.map((item) => [item.queueItemId, item]));
      const reconciled: QueueItem[] = [];
      for (const existing of cur.queueItems) {
        if (existing.queueItemId.startsWith('modq_')) {
          reconciled.push(existing);
        } else {
          const fresh = backendById.get(existing.queueItemId);
          if (fresh) reconciled.push(fresh);
        }
      }
      const reindexed = reconciled.map((item, idx) => ({ ...item, position: idx }));
      const nextCurId =
        cur.currentQueueItemId && reindexed.some((item) => item.queueItemId === cur.currentQueueItemId)
          ? cur.currentQueueItemId
          : (snap.currentQueueItemId && reindexed.some((item) => item.queueItemId === snap.currentQueueItemId)
              ? snap.currentQueueItemId
              : (reindexed[0]?.queueItemId ?? null));
      const survivingModRecIds = new Set(reindexed.map((item) => item.queueItemId));
      set({
        queueEpoch: Math.max(cur.queueEpoch, snap.queueEpoch),
        queueItems: reindexed,
        currentQueueItemId: nextCurId,
        pinnedNextQueueIds: cur.pinnedNextQueueIds.filter(
          (id) => survivingModRecIds.has(id) && id !== nextCurId
        ),
      });
      recomputePlannedNext({ forceReplan: false, triggerPreload: true });
      return;
    }
    const survivingNativeIds = new Set(snap.items.map((item) => item.queueItemId));
    set({
      queueEpoch: snap.queueEpoch,
      queueItems: snap.items,
      currentQueueItemId: snap.currentQueueItemId,
      pinnedNextQueueIds: cur.pinnedNextQueueIds.filter(
        (id) => survivingNativeIds.has(id) && id !== snap.currentQueueItemId
      ),
    });
    recomputePlannedNext({ forceReplan: false, triggerPreload: true });
  },

  refreshAccounts: async () => {
    const accounts = await window.meloharbor.providerGetAccounts();
    set({ providerAccounts: accounts });
  },

  updateVisualSettings: async (patch) => {
    const cur = get().settings;
    const normalizedPatch: Partial<AppSettings['visual']> = { ...patch };
    // Whenever user explicitly sets a fixed theme accent (preset, color picker, or restore-default),
    // automatically exit AI/cover dynamic color overrides so the chosen theme takes effect immediately!
    if (
      normalizedPatch.themeAccent !== undefined &&
      normalizedPatch.aiThemeEnabled !== true &&
      normalizedPatch.adaptiveCoverAccent !== true
    ) {
      normalizedPatch.aiThemeEnabled = false;
      normalizedPatch.adaptiveCoverAccent = false;
    } else if (normalizedPatch.adaptiveCoverAccent === true && normalizedPatch.aiThemeEnabled !== true) {
      normalizedPatch.aiThemeEnabled = false;
    } else if (normalizedPatch.aiThemeEnabled === true && normalizedPatch.adaptiveCoverAccent !== true) {
      normalizedPatch.adaptiveCoverAccent = false;
    }

    const nextVisual = { ...cur.visual, ...normalizedPatch };
    const seq = ++visualUpdateSeq;
    // Optimistically update store immediately so color pickers, presets & sliders feel instant
    // and rapid consecutive updates never read stale state.
    set((s) => ({
      settings: { ...s.settings, visual: nextVisual },
      ...(nextVisual.adaptiveCoverAccent ? {} : { adaptiveCoverHex: null }),
    }));

    if (
      normalizedPatch.lyricFontFamily !== undefined ||
      normalizedPatch.customFonts !== undefined ||
      normalizedPatch.showTranslation !== undefined ||
      normalizedPatch.lyricOffsetMs !== undefined
    ) {
      const latestSt = get();
      if (latestSt.desktopLyricsOpen && latestSt.currentTrack) {
        pushDesktopLyricAnchor(latestSt, playbackClock.getAudibleTimeSec());
      }
    }

    if (normalizedPatch.beatFxMode !== undefined) {
      beatClockPublisher.setMode(normalizedPatch.beatFxMode);
      const st = get();
      if (normalizedPatch.beatFxMode === 'auto_analyze' && st.currentTrack && !st.currentBeatGrid) {
        void window.meloharbor
          .analysisRequestTrack(st.currentTrack.trackId, {
            priority: 'on_screen',
            playbackEpoch: st.playbackEpoch,
          })
          .catch(() => {});
      }
    }
    // Debounce SQLite disk persistence (140ms) so dragging sliders never triggers 60-120 disk fsyncs/sec!
    pendingVisualPersist = nextVisual;
    pendingVisualSeq = seq;
    if (visualPersistTimer) clearTimeout(visualPersistTimer);
    if (normalizedPatch.autoStageMatch === true && !cur.visual.autoStageMatch) {
      queueMicrotask(() => {
        void get().applyAutoStageForCurrentTrack({ silent: false });
      });
    }
    return new Promise<void>((resolve) => {
      visualPersistResolvers.push(resolve);
      visualPersistTimer = setTimeout(() => {
        flushPendingVisualPersist((updated) => set({ settings: updated }));
      }, SETTINGS_PERSIST_DEBOUNCE_MS);
    });
  },

  applyAutoStageForCurrentTrack: async (options) => {
    const st = get();
    const track = st.currentTrack;
    if (!track) {
      if (!options?.silent) {
        get().pushToast('✨ 已开启自动搭配，开始播放歌曲后将自动匹配最契合的舞台与主题色', 'info');
      }
      return;
    }
    const verdict = st.currentRhythmVerdict;
    const lyricsSample = (st.lyrics?.lines ?? [])
      .slice(0, 12)
      .map((l) => l.text)
      .join(' ');
    const curVis = st.settings.visual;
    const previousStageKey =
      curVis.stageArchitecture === 'layered_mix' && curVis.lyricLayerId
        ? `layered:${curVis.lyricLayerId}`
        : `preset:${curVis.startidePreset}`;
    const isSameTrackRefinement = Boolean(options?.onlyIfArchetypeChanged && lastAutoStageTrackId === track.trackId);
    const nextNonce = isSameTrackRefinement ? autoStageRotationNonce : autoStageRotationNonce + 1;
    const matched = selectAutoStageForTrack({
      trackId: track.trackId,
      title: track.title,
      artist: track.artist,
      album: track.album,
      lyricsSample,
      bpm: verdict?.bpmUsed ?? st.currentBeatGrid?.bpm ?? st.currentAcoustic?.bpm,
      energy: verdict?.energyUsed ?? st.currentAcoustic?.energy,
      brightness: verdict?.brightnessUsed ?? st.currentAcoustic?.brightness,
      vocalness: st.currentAcoustic?.vocalness,
      moodTags: st.currentAcoustic?.moodTags,
      emotionKind: verdict?.emotionKind,
      emotionLabel: verdict?.emotionLabel ?? st.currentMoodTheme?.moodLabel,
      previousPreset: curVis.startidePreset,
      previousStageKey,
      recentStageKeys: recentAutoStageKeys,
      rotationNonce: nextNonce,
      includeLayeredMix: true,
      gpuClass: st.gpuInfo?.gpuClass,
    });
    if (isSameTrackRefinement && matched.archetype === lastAutoStageArchetype) {
      return;
    }
    autoStageRotationNonce = nextNonce;
    lastAutoStageTrackId = track.trackId;
    lastAutoStageArchetype = matched.archetype;
    if (matched.stageKey) {
      const idx = recentAutoStageKeys.indexOf(matched.stageKey);
      if (idx >= 0) recentAutoStageKeys.splice(idx, 1);
      recentAutoStageKeys.push(matched.stageKey);
      if (recentAutoStageKeys.length > MAX_RECENT_AUTO_STAGE_KEYS) {
        recentAutoStageKeys.splice(0, recentAutoStageKeys.length - MAX_RECENT_AUTO_STAGE_KEYS);
      }
    }
    const modeMeta = STAGE_MODE_MANIFEST.find((m) => m.id === matched.startidePreset);
    const lyricLayerMeta = matched.lyricLayerId
      ? BUILTIN_LYRIC_LAYERS.find((l) => l.id === matched.lyricLayerId)
      : undefined;
    const latestVis = get().settings.visual;
    const preserveCustomBackdrop =
      latestVis.scene === 'harbor' &&
      (latestVis.backdropType === 'builtin_video' || Boolean(latestVis.backdropPath && latestVis.backdropPath.trim()));
    const targetScene = preserveCustomBackdrop ? 'harbor' : 'startide';
    const visualUpdate: Partial<VisualSettings> =
      matched.stageArchitecture === 'layered_mix' && matched.backgroundLayerId && matched.lyricLayerId
        ? {
            scene: targetScene,
            stageArchitecture: 'layered_mix',
            backgroundLayerId: matched.backgroundLayerId,
            lyricLayerId: matched.lyricLayerId,
            startidePreset: matched.startidePreset,
            themeAccent: matched.themeAccent,
            aiThemeEnabled: false,
            adaptiveCoverAccent: false,
          }
        : {
            scene: targetScene,
            stageArchitecture: 'preset',
            startidePreset: matched.startidePreset,
            themeAccent: matched.themeAccent,
            aiThemeEnabled: false,
            adaptiveCoverAccent: false,
          };
    await get().updateVisualSettings(visualUpdate);
    if (!options?.silent) {
      const pickedLabel =
        matched.stageArchitecture === 'layered_mix'
          ? lyricLayerMeta?.name || matched.lyricLayerId || modeMeta?.name || matched.startidePreset
          : modeMeta?.name || matched.startidePreset;
      get().pushToast(
        `✨ 自动搭配已选定「${pickedLabel}」· ${matched.reasonLabel}`,
        'info'
      );
    }
  },

  updateAudioSettings: async (patch) => {
    const cur = get().settings;
    const playModeChanged = patch.playMode !== undefined && patch.playMode !== cur.audio.playMode;
    const nextAudio = { ...cur.audio, ...patch };
    const seq = ++audioUpdateSeq;
    audioEngine?.applySettings(nextAudio);
    // Optimistically update UI state immediately so sliders & checkboxes respond in 0ms on Desktop/Web & Android
    set({ settings: { ...cur, audio: nextAudio } });
    if (playModeChanged) {
      recomputePlannedNext({ forceReplan: true, triggerPreload: true });
    }
    pendingAudioPersist = nextAudio;
    pendingAudioSeq = seq;
    if (audioPersistTimer) clearTimeout(audioPersistTimer);
    return new Promise<void>((resolve) => {
      audioPersistResolvers.push(resolve);
      audioPersistTimer = setTimeout(() => {
        flushPendingAudioPersist((updated) => set({ settings: updated }));
      }, SETTINGS_PERSIST_DEBOUNCE_MS);
    });
  },

  updateDesktopSettings: async (patch) => {
    const cur = get().settings;
    const nextDesktop = { ...cur.desktop, ...patch };
    const updated = await window.meloharbor.updateSettings({ desktop: nextDesktop });
    set({
      settings: updated,
      taskbarWidgetOpen: Boolean(updated.desktop.taskbarWidgetEnabled),
    });
    if (patch.taskbarWidgetEnabled !== undefined) {
      await window.meloharbor.toggleTaskbarWidget(Boolean(patch.taskbarWidgetEnabled));
    }
  },

  pickBackgroundImage: async () => {
    const picked = await window.meloharbor.pickFiles('image');
    if (!picked[0]) return;
    await get().updateVisualSettings({
      scene: 'harbor',
      backdropType: 'image',
      backdropPath: picked[0],
      overlayParticlesOnCustom: true,
    });
    get().pushToast('已导入自定义背景图片（支持在背景图上叠加 3D 交互粒子）', 'success');
  },

  pickCurrentTrackCover: async () => {
    const st = get();
    if (!st.currentTrack) {
      st.pushToast('请先选择一首正在播放的歌曲', 'warn');
      return;
    }
    const picked = await window.meloharbor.pickFiles('cover');
    if (!picked[0]) return;
    const updated = await window.meloharbor.libraryUpdateTrackMeta(st.currentTrack.trackId, {
      coverFilePath: picked[0],
    });
    if (updated?.coverCacheKey) {
      const coverUrl = await window.meloharbor.toLocalMediaUrl(updated.coverCacheKey);
      set({ currentTrack: updated, currentCoverUrl: coverUrl });
      await st.refreshLibrary();
      st.pushToast(`已更新《${updated.title}》的专辑封面图片`, 'success');
    }
  },

  importAudioFiles: async () => {
    const picked = await window.meloharbor.pickFiles('audio');
    if (picked.length === 0) return;
    await get().importDroppedPaths(picked);
  },

  importAudioFolder: async () => {
    const picked = await window.meloharbor.pickFiles('folder');
    if (picked.length === 0) return;
    await get().importDroppedPaths(picked);
  },

  importDroppedPaths: async (paths) => {
    const res = window.meloharbor.libraryImportDroppedPaths
      ? await window.meloharbor.libraryImportDroppedPaths(paths)
      : await window.meloharbor.libraryImportPaths(paths);
    await get().refreshLibrary();
    const activeImported = res.tracks.filter((t) => !t.deletedAt);
    const trashedCount = res.tracks.length - activeImported.length;
    const trashNote =
      trashedCount > 0 ? `（另有 ${trashedCount} 首曾删除曲目已自动归入「已删除」）` : '';
    const rejectedCount = 'rejected' in res && typeof res.rejected === 'number' ? res.rejected : 0;
    const rejectedNote =
      rejectedCount > 0 && res.added === 0 && res.updated === 0
        ? '（已拦截非音频或系统根目录路径）'
        : '';
    get().pushToast(
      `导入完成：新增 ${res.added} 首，更新 ${res.updated} 首${trashNote}${rejectedNote}`,
      activeImported.length > 0 && res.added > 0 ? 'success' : 'info'
    );
    if (activeImported.length > 0 && (get().dailyRecommendations?.items.length ?? 0) < 5) {
      void get().loadDailyRecommendations({ forceRefresh: true });
    }
    if (activeImported.length > 0 && get().queueItems.length === 0) {
      await get().playTrackFromList(
        activeImported.map((t) => t.trackId),
        activeImported[0].trackId,
        'manual',
        false
      );
    }
  },

  playTrackFromList: async (
    trackIds,
    startTrackId,
    origin = 'manual',
    goToStage = true,
    trackHints,
    options
  ) => {
    if (trackIds.length === 0) return;
    const myRequestId = ++pendingPlayRequestSeq;
    pendingStepQueueItemId = null;
    clearPendingBackendCurrentQueueItem();
    cancelPendingAutoSkip(!options?.isAutoSkip);
    if (get().vipTrialPrompt && get().vipTrialPrompt!.track.trackId !== startTrackId) {
      cancelPendingVipAutoPlay();
      set({ vipTrialPrompt: null });
    }

    const st = get();
    const nextPlaybackSource: PlaybackQueueSource = options?.playbackSource ?? { kind: 'unified' };
    const candidateTrack =
      st.tracks.find((t) => t.trackId === startTrackId) ??
      st.queueItems.find((q) => q.trackId === startTrackId)?.track ??
      trackHints?.find((t) => t.trackId === startTrackId) ??
      null;

    const isModStartTrack = startTrackId.startsWith('mod:') || candidateTrack?.source === 'mod';

    let preResolved: ResolvedPlayableStream | undefined;
    let unplayableFailureReason: string | null = null;

    // Phase 1 Zero-Corruption Pre-Flight: for online non-Mod tracks, verify VIP/playability BEFORE
    // mutating queue, currentTrack, lyrics, cover, or active playback!
    if (candidateTrack && candidateTrack.source !== 'local' && !isModStartTrack) {
      const vipModCfg = resolveVipCrossSourceModConfig(st.meloMods, st.meloModSafeMode);
      const vipFallbackModActive = vipModCfg.active && vipModCfg.autoPromptOnTrial;
      const unplayableTakeoverActive = vipModCfg.active && vipModCfg.takeoverUnplayable;
      const allowModTakeover = !options?.skipUnplayableTakeover;
      const sourceAccount = st.providerAccounts.find((a) => a.provider === candidateTrack.source) ?? null;
      const likelyVipRestricted =
        allowModTakeover &&
        vipFallbackModActive &&
        !candidateTrack.localLosslessMatchId &&
        (candidateTrack.playability === 'vip_required' || candidateTrack.playability === 'trial_only') &&
        !sourceAccount?.isVip;
      const likelyGeneralUnplayable =
        allowModTakeover &&
        unplayableTakeoverActive &&
        !candidateTrack.localLosslessMatchId &&
        candidateTrack.playability === 'unavailable';
      const likelyPreOpenPrompt = likelyVipRestricted || likelyGeneralUnplayable;

      const pendingListCtx = {
        trackIds,
        startTrackId,
        origin,
        goToStage,
        playbackSource: nextPlaybackSource,
        trackHints,
      };

      if (likelyPreOpenPrompt) {
        // Instant (<20ms) modal pre-open WITHOUT touching currently playing track, lyrics, audio, or queue!
        void get().triggerVipTrialAlternativePrompt(
          candidateTrack,
          '',
          candidateTrack.playabilityReason ||
            (likelyGeneralUnplayable
              ? '该曲目无版权或暂无可用音源'
              : '当前账号非会员，本曲仅支持试听或需会员权益'),
          null,
          pendingListCtx,
          { triggerKind: likelyGeneralUnplayable ? 'unplayable' : 'vip_trial' }
        );
      } else {
        set({
          resolvingTrack: {
            trackId: candidateTrack.trackId,
            title: candidateTrack.title,
            source: candidateTrack.source,
          },
        });
      }

      let resolved: ResolvedPlayableStream;
      try {
        resolved = await resolvePlayableUrl(candidateTrack, get().playbackEpoch + 1, {
          skipSilentFallback: true,
        });
      } catch (err) {
        resolved = {
          url: null,
          playability: 'unavailable',
          reason: err instanceof Error && err.message ? err.message : '音源解析失败或网络异常',
        };
      } finally {
        set((s) => (s.resolvingTrack?.trackId === candidateTrack.trackId ? { resolvingTrack: null } : s));
      }

      if (pendingPlayRequestSeq !== myRequestId) return;

      const hitVipOrTrialLimit =
        !resolved.localRedirectTrack &&
        Boolean(
          resolved.isTrial ||
            resolved.playability === 'trial_only' ||
            resolved.playability === 'vip_required' ||
            (!resolved.url && /会员|VIP|试听|版权/i.test(resolved.reason || ''))
        );
      const hitGeneralUnplayable =
        !resolved.localRedirectTrack && !resolved.url && !hitVipOrTrialLimit;
      const modShouldTakeOver =
        allowModTakeover &&
        ((hitVipOrTrialLimit && vipFallbackModActive) ||
          (hitGeneralUnplayable && unplayableTakeoverActive));

      if (modShouldTakeOver) {
        const triggerKind: 'vip_trial' | 'unplayable' =
          hitVipOrTrialLimit && (Boolean(resolved.url) || /会员|VIP|试听/i.test(resolved.reason || ''))
            ? 'vip_trial'
            : 'unplayable';
        const takeoverReason =
          resolved.reason ||
          (triggerKind === 'vip_trial'
            ? '当前账号非会员，本曲仅支持试听或需会员权益'
            : '该曲目无版权或暂无可用音源');
        const existingPrompt = get().vipTrialPrompt;
        if (existingPrompt && existingPrompt.open && existingPrompt.track.trackId === candidateTrack.trackId) {
          set((s) =>
            s.vipTrialPrompt && s.vipTrialPrompt.track.trackId === candidateTrack.trackId
              ? {
                  vipTrialPrompt: {
                    ...s.vipTrialPrompt,
                    triggerKind,
                    reason: takeoverReason,
                    trialUrl: resolved.url ?? s.vipTrialPrompt.trialUrl,
                  },
                }
              : s
          );
        } else {
          void get().triggerVipTrialAlternativePrompt(
            candidateTrack,
            '',
            takeoverReason,
            resolved.url,
            pendingListCtx,
            { triggerKind }
          );
        }
        // Let triggerVipTrialAlternativePrompt finish searching alternatives first:
        // - >=95% match -> 5s idle auto-plays highest match
        // - no >=95% match -> 5s idle auto-skips to the next track in pendingListCtx
        return;
      }

      if (hitVipOrTrialLimit) {
        // Strict compliance mode (default without external Mod): respect platform account rights —
        // if no playable URL is available, fall through to queue commit + 6s unplayable auto-skip!
        if (!resolved.url) {
          unplayableFailureReason = resolved.reason || '当前账号暂无本曲会员或版权播放权限';
        } else {
          get().pushToast(resolved.reason || '当前账号非会员，本曲仅支持平台试听片段', 'info');
        }
      }

      if (likelyPreOpenPrompt) {
        cancelPendingAutoSkip(false);
        cancelPendingVipAutoPlay();
        set({ vipTrialPrompt: null });
      }

      if (!resolved.url && !unplayableFailureReason) {
        unplayableFailureReason = resolved.reason || '该曲目暂无版权或无可用音源';
      }

      if (resolved.url) {
        preResolved = resolved;
      }
    }

    // Build unified queue preserving exact interleaved order of BOTH native & Mod tracks (Rule 4!)
    const latestSt = get();
    const hasModTracks = trackIds.some((id) => id.startsWith('mod:'));
    const nativeTrackIds = trackIds.filter((id) => !id.startsWith('mod:'));

    const trackLookup = new Map<string, Track>();
    for (const t of latestSt.tracks) trackLookup.set(t.trackId, t);
    for (const q of latestSt.queueItems) {
      if (q.track && !trackLookup.has(q.track.trackId)) trackLookup.set(q.track.trackId, q.track);
    }
    if (trackHints) {
      for (const t of trackHints) {
        if (!trackLookup.has(t.trackId)) trackLookup.set(t.trackId, t);
      }
    }

    try {
      let backendSnap: { queueEpoch: number; items: QueueItem[]; currentQueueItemId: string | null } | null = null;
      if (nativeTrackIds.length > 0) {
        const nativeAnchor =
          !startTrackId.startsWith('mod:') && nativeTrackIds.includes(startTrackId)
            ? startTrackId
            : nativeTrackIds[0];
        backendSnap = await window.meloharbor.queueSetTracks(nativeTrackIds, nativeAnchor, origin);
        if (pendingPlayRequestSeq !== myRequestId) return;
      }

      let unifiedItems: QueueItem[] = [];
      let nextQueueEpoch = backendSnap ? backendSnap.queueEpoch : latestSt.queueEpoch + 1;

      if (hasModTracks) {
        if (backendSnap) {
          suppressedBackendQueueEpoch = backendSnap.queueEpoch;
        }
        const nativePoolByTrackId = new Map<string, QueueItem[]>();
        for (const item of backendSnap?.items ?? []) {
          const bucket = nativePoolByTrackId.get(item.trackId) ?? [];
          bucket.push(item);
          nativePoolByTrackId.set(item.trackId, bucket);
        }
        const nowIso = new Date().toISOString();
        let pos = 0;
        for (const tid of trackIds) {
          if (tid.startsWith('mod:')) {
            let modTrack = trackLookup.get(tid) ?? null;
            if (!modTrack) {
              const entry = extractModEntryFromState(latestSt, tid);
              if (entry) {
                modTrack = buildSyntheticModTrackFromCandidate(
                  entry.modId,
                  entry.candidate,
                  latestSt.modImportedTracks,
                  latestSt.meloMods
                );
              }
            }
            if (modTrack) {
              unifiedItems.push({
                queueItemId: nextModQueueSlotId(modTrack.trackId),
                trackId: modTrack.trackId,
                position: pos++,
                origin,
                aiProposalId: null,
                track: modTrack,
              });
            }
          } else {
            const bucket = nativePoolByTrackId.get(tid);
            const nativeItem = bucket?.shift();
            if (nativeItem) {
              unifiedItems.push({ ...nativeItem, position: pos++ });
            }
          }
        }
      } else if (backendSnap) {
        unifiedItems = backendSnap.items;
      }

      if (unifiedItems.length === 0) return;

      const targetItem =
        (!hasModTracks && backendSnap?.currentQueueItemId
          ? unifiedItems.find((i) => i.queueItemId === backendSnap!.currentQueueItemId)
          : undefined) ??
        unifiedItems.find((i) => i.trackId === startTrackId) ??
        unifiedItems[0];

      const prevQueueItemId = get().currentQueueItemId;
      const prevTrackId = get().currentTrack?.trackId ?? null;
      playHistoryStack = [];

      // Keep legacy modPlaybackQueue mirror synced for pure-Mod lists
      const modMirrorEntries = unifiedItems
        .filter((i) => i.trackId.startsWith('mod:'))
        .map((i) => extractModEntryFromState(latestSt, i.trackId, i.track))
        .filter((x): x is { modId: string; candidate: ModSourceTrackCandidate } => Boolean(x));
      const modMirrorIdx = targetItem.trackId.startsWith('mod:')
        ? unifiedItems
            .filter((i) => i.trackId.startsWith('mod:'))
            .findIndex((i) => i.queueItemId === targetItem.queueItemId)
        : -1;

      if (unplayableFailureReason) {
        cancelPendingVocalAlignment();
        audioEngine?.pause(true);
        const failTrack = targetItem.track ?? candidateTrack;
        const estDurSec = failTrack && failTrack.durationMs > 0 ? failTrack.durationMs / 1000 : 0;
        const failEpoch = audioEngine
          ? audioEngine.beginTrackSwitch(
              Math.max(get().playbackEpoch, audioEngine.getPlaybackEpoch()) + 1,
              0,
              estDurSec,
              false
            )
          : get().playbackEpoch + 1;
        set({
          playbackEpoch: failEpoch,
          queueEpoch: nextQueueEpoch,
          queueItems: unifiedItems,
          playNextQueueIds: {},
          pinnedNextQueueIds: [],
          currentQueueItemId: targetItem.queueItemId,
          playbackSource: nextPlaybackSource,
          plannedNextTarget: null,
          currentTrack: failTrack,
          lyrics: null,
          translatingLyrics: false,
          trackLyricOffsetMs: 0,
          activeLyricIndex: -1,
          isChorusActive: false,
          playing: false,
          positionSec: 0,
          durationSec: estDurSec,
          modPlaybackQueue: modMirrorEntries,
          modQueueIndex: modMirrorIdx,
          aiProposal: null,
        });
        recomputePlannedNext({ forceReplan: true, triggerPreload: true });
        syncPausedTrackOverlays(failTrack, estDurSec);
        scheduleUnplayableAutoSkip(failTrack, unplayableFailureReason, failEpoch);
        return;
      }

      set({
        queueEpoch: nextQueueEpoch,
        queueItems: unifiedItems,
        playNextQueueIds: {},
        pinnedNextQueueIds: [],
        currentQueueItemId: targetItem.queueItemId,
        playbackSource: nextPlaybackSource,
        plannedNextTarget: null,
        modPlaybackQueue: modMirrorEntries,
        modQueueIndex: modMirrorIdx,
        aiProposal: null, // queueEpoch advanced -> stale proposal cleared
      });

      const started = await get().playQueueItem(targetItem.queueItemId, true, 0, {
        preResolved,
        isAutoSkip: options?.isAutoSkip,
        skipHistoryPush: true,
        skipUnplayableTakeover: options?.skipUnplayableTakeover,
      });
      if (started) {
        if (goToStage) set({ page: 'stage' });
      } else if (prevTrackId && !get().pendingAutoSkip) {
        // Restore highlight to the still-playing previous track if target failed pre-flight without committing
        const matchingPrev = unifiedItems.find((i) => i.trackId === prevTrackId);
        set({ currentQueueItemId: matchingPrev?.queueItemId ?? prevQueueItemId });
      }
    } catch (err) {
      get().pushToast(`切换曲目失败：${err instanceof Error ? err.message : String(err)}`, 'warn');
    }
  },

  enqueuePlayNext: async (trackId, title) => {
    const st = get();
    const resolvedTitle =
      title ||
      st.tracks.find((t) => t.trackId === trackId)?.title ||
      st.queueItems.find((q) => q.trackId === trackId)?.track?.title ||
      '该曲目';

    const existingQueueItemId = st.playNextQueueIds[trackId];
    const isStillQueuedNext =
      Boolean(existingQueueItemId) &&
      existingQueueItemId !== st.currentQueueItemId &&
      st.queueItems.some((q) => q.queueItemId === existingQueueItemId);

    // Handle Mod tracks inside unified queueItems (both toggle-add & toggle-cancel!)
    if (trackId.startsWith('mod:')) {
      if (isStillQueuedNext && existingQueueItemId) {
        set((s) => {
          const nextMap = { ...s.playNextQueueIds };
          delete nextMap[trackId];
          const nextItems = s.queueItems
            .filter((q) => q.queueItemId !== existingQueueItemId)
            .map((q, idx) => ({ ...q, position: idx }));
          return {
            queueEpoch: s.queueEpoch + 1,
            queueItems: nextItems,
            playNextQueueIds: nextMap,
            aiProposal: null,
          };
        });
        recomputePlannedNext({ forceReplan: true, triggerPreload: true });
        get().pushToast(`已取消《${resolvedTitle}》的下一首播放`, 'info');
        return;
      }
      const entry = extractModEntryFromState(st, trackId);
      if (entry) {
        get().enqueueModTrack(entry.modId, entry.candidate);
      }
      return;
    }

    const hasModSlots = st.queueItems.some((q) => q.queueItemId.startsWith('modq_'));

    if (isStillQueuedNext && existingQueueItemId) {
      // Cancel Play Next cleanly!
      const snap = await window.meloharbor.queueRemoveItem(existingQueueItemId);
      if (hasModSlots) {
        suppressedBackendQueueEpoch = snap.queueEpoch;
      }
      set((s) => {
        const nextMap = { ...s.playNextQueueIds };
        delete nextMap[trackId];
        const nextItems = hasModSlots
          ? s.queueItems
              .filter((q) => q.queueItemId !== existingQueueItemId)
              .map((q, idx) => ({ ...q, position: idx }))
          : snap.items;
        return {
          queueEpoch: hasModSlots ? Math.max(s.queueEpoch + 1, snap.queueEpoch) : snap.queueEpoch,
          queueItems: nextItems,
          playNextQueueIds: nextMap,
          currentQueueItemId: hasModSlots ? s.currentQueueItemId : snap.currentQueueItemId,
          aiProposal: null,
        };
      });
      recomputePlannedNext({ forceReplan: true, triggerPreload: true });
      get().pushToast(`已取消《${resolvedTitle}》的下一首播放`, 'info');
      return;
    }

    const prevIds = new Set(st.queueItems.map((q) => q.queueItemId));
    const snap = await window.meloharbor.queueEnqueue([trackId], 'next', 'manual');
    const insertedItem =
      snap.items.find((q) => !prevIds.has(q.queueItemId) && q.trackId === trackId) ??
      snap.items.find((q) => q.trackId === trackId && q.queueItemId !== snap.currentQueueItemId);

    if (hasModSlots) {
      suppressedBackendQueueEpoch = snap.queueEpoch;
    }

    set((s) => {
      const nextMap = { ...s.playNextQueueIds };
      if (insertedItem) nextMap[trackId] = insertedItem.queueItemId;
      let nextItems = snap.items;
      if (hasModSlots && insertedItem) {
        const curIdx = resolveCurrentQueueIndex(s.queueItems, s.currentQueueItemId, s.currentTrack);
        const insertAt = curIdx >= 0 ? curIdx + 1 : 0;
        const copy = s.queueItems.filter((q) => q.queueItemId !== insertedItem.queueItemId);
        copy.splice(Math.min(copy.length, insertAt), 0, insertedItem);
        nextItems = copy.map((q, idx) => ({ ...q, position: idx }));
      }
      return {
        queueEpoch: hasModSlots ? Math.max(s.queueEpoch + 1, snap.queueEpoch) : snap.queueEpoch,
        queueItems: nextItems,
        playNextQueueIds: nextMap,
        currentQueueItemId: hasModSlots ? s.currentQueueItemId : snap.currentQueueItemId,
        aiProposal: null,
      };
    });
    recomputePlannedNext({ forceReplan: true, triggerPreload: true });
    // If nothing was playing yet, gently ready the first queued track without abruptly jumping pages
    if (!st.currentTrack && get().queueItems.length > 0) {
      await get().playQueueItem(get().queueItems[0].queueItemId, false, 0);
    }
    get().pushToast(`已将《${resolvedTitle}》添加到下一首播放（再次点击可取消）`, 'success');
  },

  playQueueItem: async (queueItemId, autoPlay = true, startSec = 0, options) => {
    const st = get();
    const item = st.queueItems.find((i) => i.queueItemId === queueItemId);
    const track = item?.track;
    if (!item || !track || !audioEngine) return false;

    cancelPendingAutoSkip(!options?.isAutoSkip);
    if (st.vipTrialPrompt && st.vipTrialPrompt.track.trackId !== track.trackId) {
      cancelPendingVipAutoPlay();
      set({ vipTrialPrompt: null });
    }

    // If user explicitly clicks a track inside a multi-track Play Queue drawer while previously
    // in top-bar `header_quick_search`, exit quick-search override so playback follows the Play Queue!
    if (
      options?.fromQueueDrawer &&
      st.playbackSource.kind === 'header_quick_search' &&
      st.queueItems.length > 1
    ) {
      set({ playbackSource: { kind: 'unified' } });
    }

    // Unified first-class Mod slot playback inside queueItems (Rule 3 & Rule 4!)
    if (track.trackId.startsWith('mod:') || track.source === 'mod') {
      const modEntry = extractModEntryFromState(st, track.trackId, track);
      if (!options?.skipHistoryPush) {
        pushPlayHistorySlot(st.currentQueueItemId, queueItemId);
      }
      set((s) => {
        const nextMap = { ...s.playNextQueueIds };
        for (const [tid, qid] of Object.entries(nextMap)) {
          if (qid === queueItemId) delete nextMap[tid];
        }
        return {
          playNextQueueIds: nextMap,
          pinnedNextQueueIds: s.pinnedNextQueueIds.filter((id) => id !== queueItemId),
        };
      });
      if (!modEntry) {
        const failEpoch = audioEngine.beginTrackSwitch(
          Math.max(get().playbackEpoch, audioEngine.getPlaybackEpoch()) + 1,
          0,
          0,
          false
        );
        audioEngine.pause(true);
        set({
          playbackEpoch: failEpoch,
          currentQueueItemId: queueItemId,
          currentTrack: track,
          playing: false,
          lyrics: null,
          activeLyricIndex: -1,
        });
        recomputePlannedNext({ forceReplan: true, triggerPreload: true });
        scheduleUnplayableAutoSkip(track, `无法定位 Mod 音源《${track.title}》`, failEpoch);
        return false;
      }
      return get().playModTrackCandidate(modEntry.modId, modEntry.candidate, {
        preserveUnifiedQueue: true,
        preserveModQueue: true,
        queueItemId,
        startPositionSec: startSec,
        isAutoSkip: options?.isAutoSkip,
      });
    }

    const myRequestId = ++pendingPlayRequestSeq;
    const interactiveVipCheck = autoPlay && track.source !== 'local' && !options?.allowTrialPreview;

    // Phase 1 Zero-Corruption Pre-Flight:
    // If clicking an online track interactively without a pre-verified stream, resolve & check VIP
    // BEFORE mutating currentTrack, lyrics, cover, playbackEpoch, or pausing the currently playing song!
    let preFlightResolved: ResolvedPlayableStream | null = options?.preResolved ?? null;
    if (interactiveVipCheck && !preFlightResolved) {
      const vipModCfg = resolveVipCrossSourceModConfig(st.meloMods, st.meloModSafeMode);
      const vipFallbackModActive = vipModCfg.active && vipModCfg.autoPromptOnTrial;
      const unplayableTakeoverActive = vipModCfg.active && vipModCfg.takeoverUnplayable;
      const allowModTakeover = !options?.skipUnplayableTakeover;
      const sourceAccount = st.providerAccounts.find((a) => a.provider === track.source) ?? null;
      const likelyVipRestricted =
        allowModTakeover &&
        vipFallbackModActive &&
        !track.localLosslessMatchId &&
        (track.playability === 'vip_required' || track.playability === 'trial_only') &&
        !sourceAccount?.isVip;
      const likelyGeneralUnplayable =
        allowModTakeover &&
        unplayableTakeoverActive &&
        !track.localLosslessMatchId &&
        track.playability === 'unavailable';
      const likelyPreOpenPrompt = likelyVipRestricted || likelyGeneralUnplayable;

      if (likelyPreOpenPrompt) {
        // Instant (<20ms) modal pre-open WITHOUT corrupting current song's audio, lyrics, or metadata!
        void get().triggerVipTrialAlternativePrompt(
          track,
          queueItemId,
          track.playabilityReason ||
            (likelyGeneralUnplayable
              ? '该曲目无版权或暂无可用音源'
              : '当前账号非会员，本曲仅支持试听或需会员权益'),
          null,
          null,
          { triggerKind: likelyGeneralUnplayable ? 'unplayable' : 'vip_trial' }
        );
      } else {
        set({
          resolvingTrack: {
            trackId: track.trackId,
            title: track.title,
            source: track.source,
          },
        });
      }

      let probeResolved: ResolvedPlayableStream;
      try {
        probeResolved = await resolvePlayableUrl(track, get().playbackEpoch + 1, {
          skipSilentFallback: true,
        });
      } catch (err) {
        probeResolved = {
          url: null,
          playability: 'unavailable',
          reason: err instanceof Error && err.message ? err.message : '音源解析失败或网络异常',
        };
      } finally {
        set((s) => (s.resolvingTrack?.trackId === track.trackId ? { resolvingTrack: null } : s));
      }

      if (pendingPlayRequestSeq !== myRequestId) return false;

      const hitVipOrTrialLimit =
        !probeResolved.localRedirectTrack &&
        Boolean(
          probeResolved.isTrial ||
            probeResolved.playability === 'trial_only' ||
            probeResolved.playability === 'vip_required' ||
            (!probeResolved.url && /会员|VIP|试听|版权/i.test(probeResolved.reason || ''))
        );
      const hitGeneralUnplayable =
        !probeResolved.localRedirectTrack && !probeResolved.url && !hitVipOrTrialLimit;
      const modShouldTakeOver =
        allowModTakeover &&
        ((hitVipOrTrialLimit && vipFallbackModActive) ||
          (hitGeneralUnplayable && unplayableTakeoverActive));

      if (modShouldTakeOver) {
        const triggerKind: 'vip_trial' | 'unplayable' =
          hitVipOrTrialLimit && (Boolean(probeResolved.url) || /会员|VIP|试听/i.test(probeResolved.reason || ''))
            ? 'vip_trial'
            : 'unplayable';
        const takeoverReason =
          probeResolved.reason ||
          (triggerKind === 'vip_trial'
            ? '当前账号非会员，本曲仅支持试听或需会员权益'
            : '该曲目无版权或暂无可用音源');

        // When triggered during autoplay / stepping / idle, advance queue pointer onto this unplayable track
        // BEFORE (or alongside) alternative search, WITHOUT starting a premature 6s auto-skip timer!
        const shouldCommitQueueSlot = Boolean(
          options?.isAutoAdvance || options?.isAutoSkip || !st.playing
        );
        let committedFailEpoch: number | undefined;
        if (shouldCommitQueueSlot) {
          if (!options?.skipHistoryPush) {
            pushPlayHistorySlot(get().currentQueueItemId, queueItemId);
          }
          cancelPendingVocalAlignment();
          audioEngine.pause(true);
          const estDurSec = track.durationMs > 0 ? track.durationMs / 1000 : 0;
          committedFailEpoch = audioEngine.beginTrackSwitch(
            Math.max(get().playbackEpoch, audioEngine.getPlaybackEpoch()) + 1,
            0,
            estDurSec,
            false
          );
          set((s) => {
            const nextMap = { ...s.playNextQueueIds };
            for (const [tid, qid] of Object.entries(nextMap)) {
              if (qid === queueItemId) delete nextMap[tid];
            }
            return {
              playbackEpoch: committedFailEpoch!,
              currentQueueItemId: queueItemId,
              playNextQueueIds: nextMap,
              pinnedNextQueueIds: s.pinnedNextQueueIds.filter((id) => id !== queueItemId),
              currentTrack: track,
              lyrics: null,
              translatingLyrics: false,
              trackLyricOffsetMs: 0,
              activeLyricIndex: -1,
              isChorusActive: false,
              playing: false,
              positionSec: 0,
              durationSec: estDurSec,
            };
          });
          recomputePlannedNext({ forceReplan: true, triggerPreload: true });
          syncPausedTrackOverlays(track, estDurSec);
          persistBackendCurrentQueueItem(queueItemId);
        }

        const existingPrompt = get().vipTrialPrompt;
        if (existingPrompt && existingPrompt.open && existingPrompt.track.trackId === track.trackId) {
          set((s) =>
            s.vipTrialPrompt && s.vipTrialPrompt.track.trackId === track.trackId
              ? {
                  vipTrialPrompt: {
                    ...s.vipTrialPrompt,
                    triggerKind,
                    reason: takeoverReason,
                    trialUrl: probeResolved.url ?? s.vipTrialPrompt.trialUrl,
                  },
                }
              : s
          );
        } else {
          void get().triggerVipTrialAlternativePrompt(
            track,
            queueItemId,
            takeoverReason,
            probeResolved.url,
            null,
            { triggerKind, expectedEpoch: committedFailEpoch }
          );
        }
        return false;
      }

      if (hitVipOrTrialLimit) {
        if (!probeResolved.url) {
          if (!options?.skipHistoryPush) {
            pushPlayHistorySlot(get().currentQueueItemId, queueItemId);
          }
          cancelPendingVocalAlignment();
          audioEngine.pause(true);
          const estDurSec = track.durationMs > 0 ? track.durationMs / 1000 : 0;
          const failEpoch = audioEngine.beginTrackSwitch(
            Math.max(get().playbackEpoch, audioEngine.getPlaybackEpoch()) + 1,
            0,
            estDurSec,
            false
          );
          set((s) => {
            const nextMap = { ...s.playNextQueueIds };
            for (const [tid, qid] of Object.entries(nextMap)) {
              if (qid === queueItemId) delete nextMap[tid];
            }
            return {
              playbackEpoch: failEpoch,
              currentQueueItemId: queueItemId,
              playNextQueueIds: nextMap,
              pinnedNextQueueIds: s.pinnedNextQueueIds.filter((id) => id !== queueItemId),
              currentTrack: track,
              lyrics: null,
              translatingLyrics: false,
              trackLyricOffsetMs: 0,
              activeLyricIndex: -1,
              isChorusActive: false,
              playing: false,
              positionSec: 0,
              durationSec: estDurSec,
            };
          });
          recomputePlannedNext({ forceReplan: true, triggerPreload: true });
          syncPausedTrackOverlays(track, estDurSec);
          persistBackendCurrentQueueItem(queueItemId);
          scheduleUnplayableAutoSkip(
            track,
            probeResolved.reason || '当前账号暂无本曲会员或版权播放权限',
            failEpoch
          );
          return false;
        }
        get().pushToast(probeResolved.reason || '当前账号非会员，本曲仅支持平台试听片段', 'info');
      }

      if (likelyPreOpenPrompt) {
        cancelPendingAutoSkip(false);
        cancelPendingVipAutoPlay();
        set({ vipTrialPrompt: null });
      }

      if (!probeResolved.url) {
        if (!options?.skipHistoryPush) {
          pushPlayHistorySlot(get().currentQueueItemId, queueItemId);
        }
        cancelPendingVocalAlignment();
        audioEngine.pause(true);
        const estDurSec = track.durationMs > 0 ? track.durationMs / 1000 : 0;
        const failEpoch = audioEngine.beginTrackSwitch(
          Math.max(get().playbackEpoch, audioEngine.getPlaybackEpoch()) + 1,
          0,
          estDurSec,
          false
        );
        set((s) => {
          const nextMap = { ...s.playNextQueueIds };
          for (const [tid, qid] of Object.entries(nextMap)) {
            if (qid === queueItemId) delete nextMap[tid];
          }
          return {
            playbackEpoch: failEpoch,
            currentQueueItemId: queueItemId,
            playNextQueueIds: nextMap,
            pinnedNextQueueIds: s.pinnedNextQueueIds.filter((id) => id !== queueItemId),
            currentTrack: track,
            lyrics: null,
            translatingLyrics: false,
            trackLyricOffsetMs: 0,
            activeLyricIndex: -1,
            isChorusActive: false,
            playing: false,
            positionSec: 0,
            durationSec: estDurSec,
          };
        });
        recomputePlannedNext({ forceReplan: true, triggerPreload: true });
        syncPausedTrackOverlays(track, estDurSec);
        persistBackendCurrentQueueItem(queueItemId);
        scheduleUnplayableAutoSkip(
          track,
          probeResolved.reason || '该曲目暂无版权或无可用音源',
          failEpoch
        );
        return false;
      }

      preFlightResolved = probeResolved;
    }

    // Phase 2 Atomic Commit: track is local, trial-approved, or already verified full-length playable!
    // Record play history of previous track if played > 3s
    const curBeforeCommit = get();
    if (!options?.skipHistoryPush) {
      pushPlayHistorySlot(curBeforeCommit.currentQueueItemId, queueItemId);
    }
    if (currentPlayedTrackId && currentPlayStartedAt > 0) {
      const elapsed = Date.now() - currentPlayStartedAt;
      if (elapsed > 3000) {
        void window.meloharbor.libraryRecordPlayHistory(
          currentPlayedTrackId,
          curBeforeCommit.settings.visual.scene,
          elapsed
        );
      }
    }

    // Immediately cancel any previous song's deferred vocal alignment & allocate a single unified monotonic epoch!
    cancelPendingVocalAlignment();
    const useCrossfade = autoPlay && curBeforeCommit.playing && curBeforeCommit.settings.audio.crossfadeEnabled;
    const estDurationSec = track.durationMs > 0 ? track.durationMs / 1000 : 0;
    const myEpoch = audioEngine.beginTrackSwitch(
      Math.max(curBeforeCommit.playbackEpoch, audioEngine.getPlaybackEpoch()) + 1,
      startSec,
      estDurationSec,
      useCrossfade
    );

    // Instant synchronous (<0.05ms) initial rhythm & emotion verdict so stage motion updates at t=0 with ZERO blocking!
    const prePlayVerdict = analyzeTrackRhythmAndEmotion({
      track,
      lyrics: null,
      acoustic: null,
      beatGrid: null,
      moodTheme: null,
      isChorus: false,
      playing: autoPlay,
    });
    beatClockPublisher.setBeatGrid(null);
    audioEngine.setCurrentBeatGrid(null);

    // Atomic state reset: clear outgoing song's lyrics, lyric index & offset immediately so old lyrics NEVER bleed!
    cancelPendingVipAutoPlay();
    set((s) => {
      const nextMap = { ...s.playNextQueueIds };
      for (const [tid, qid] of Object.entries(nextMap)) {
        if (qid === queueItemId) delete nextMap[tid];
      }
      return {
        playbackEpoch: myEpoch,
        currentQueueItemId: queueItemId,
        modPlaybackQueue: s.playbackSource.kind === 'mod_source' ? s.modPlaybackQueue : [],
        modQueueIndex: s.playbackSource.kind === 'mod_source' ? s.modQueueIndex : -1,
        currentTrack: track,
        lyrics: null,
        translatingLyrics: false,
        trueSyncCalibrating: false,
        trackLyricOffsetMs: 0,
        activeLyricIndex: -1,
        isChorusActive: false,
        currentBeatGrid: null,
        currentMoodTheme: null,
        currentRhythmVerdict: prePlayVerdict,
        analyzingRhythmTrackId: null,
        playNextQueueIds: nextMap,
        pinnedNextQueueIds: s.pinnedNextQueueIds.filter((id) => id !== queueItemId),
        vipTrialPrompt: null,
        resolvingTrack: null,
        loopA: null,
        loopB: null,
        positionSec: startSec,
        durationSec: estDurationSec,
      };
    });
    // Immediately plan the exact next track so StageControlDock「接下来播放」is 100% locked from t = 0!
    recomputePlannedNext({ forceReplan: true, triggerPreload: false });

    // Persist active queue pointer & fetch non-audio metadata/lyrics/cover/profile IN PARALLEL (NEVER blocks audio start!)
    persistBackendCurrentQueueItem(queueItemId);

    const ensureCoverPromise = async (): Promise<{ coverUrl: string | null; trackWithCover: Track }> => {
      let targetTrack = track;
      // Ensure BOTH local tracks (embedded/sidecar extraction) AND online tracks (remote http/https -> local CORS-free cache!)
      if (!targetTrack.coverCacheKey || /^https?:\/\//i.test(targetTrack.coverCacheKey)) {
        try {
          const updated = await window.meloharbor.libraryEnsureTrackCover(targetTrack.trackId);
          if (updated?.coverCacheKey) {
            targetTrack = updated;
          }
        } catch {
          // Non-fatal fallback
        }
      }
      const url = targetTrack.coverCacheKey
        ? await window.meloharbor.toLocalMediaUrl(targetTrack.coverCacheKey)
        : null;
      return { coverUrl: url, trackWithCover: targetTrack };
    };

    // Start cover hydration immediately in parallel (updates UI + MediaSession as soon as ready)
    let resolvedCoverUrl: string | null = null;
    let effectiveTrack: Track = track;
    void ensureCoverPromise().then((res) => {
      if (get().playbackEpoch !== myEpoch) return;
      resolvedCoverUrl = res.coverUrl;
      set((s) => {
        const cur = s.currentTrack;
        // Preserve latest in-memory isFavorite if user clicked Heart while cover was downloading!
        const mergedTrack =
          cur && cur.trackId === res.trackWithCover.trackId
            ? { ...res.trackWithCover, isFavorite: cur.isFavorite }
            : res.trackWithCover;
        effectiveTrack = mergedTrack;
        return { currentCoverUrl: res.coverUrl, currentTrack: mergedTrack };
      });
      audioEngine?.updateTrackMetadata(effectiveTrack, res.coverUrl);
      if (effectiveTrack.coverCacheKey || res.coverUrl) {
        const latest = get();
        if (latest.playbackEpoch === myEpoch && latest.currentTrack?.trackId === effectiveTrack.trackId) {
          window.meloharbor.updateSmtc({
            title: effectiveTrack.title,
            artist: effectiveTrack.artist,
            album: effectiveTrack.album,
            coverPath: effectiveTrack.coverCacheKey ?? res.coverUrl ?? null,
            playing: latest.playing,
            positionSec: latest.positionSec,
            durationSec: latest.durationSec,
          });
        }
      }
    });

    // Start lyrics + track lyric prefs hydration immediately in parallel (strictly epoch-guarded!)
    let hydratedLyrics: ParsedLyrics | null = null;
    let baseLineLyricsSnapshot: ParsedLyrics | null = null;
    let resolvedAudioUrlForAlign: string | null = null;
    const maybeScheduleVocalAlign = (options?: { delayMs?: number; forceVerbatimCalibration?: boolean }) => {
      if (get().playbackEpoch !== myEpoch) return;
      const curLyricsSnapshot = hydratedLyrics ?? get().lyrics;
      if (!curLyricsSnapshot || curLyricsSnapshot.lines.length === 0 || !resolvedAudioUrlForAlign) return;
      if (isAlreadyCalibratedV3(curLyricsSnapshot)) return;

      const visualNow = get().settings.visual;
      const cpuCores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
      const skipHeavyDecode =
        Boolean(get().capabilities.isAndroid) ||
        (visualNow.qualityTier === 'still' && (Boolean(get().gpuInfo.isSoftwareRenderer) || cpuCores <= 2));
      if (skipHeavyDecode) return;

      const isVerbatimNow = hasStudioVerbatimLyrics(curLyricsSnapshot);
      const targetTrackId = track.trackId;
      const targetUrl = resolvedAudioUrlForAlign;
      const lyricsSnapshot = curLyricsSnapshot;
      const fallbackSnapshot = baseLineLyricsSnapshot;

      cancelPendingVocalAlignment();
      const abortCtrl = new AbortController();
      activeVocalAlignAbort = abortCtrl;
      const delayMs = options?.delayMs ?? (isVerbatimNow ? 260 : 900);
      // Defer heavy AudioContext decode so <audio> buffers & starts with 0ms I/O/CPU contention!
      activeVocalAlignTimer = setTimeout(() => {
        activeVocalAlignTimer = null;
        if (abortCtrl.signal.aborted || get().playbackEpoch !== myEpoch) return;
        set({ trueSyncCalibrating: true });

        // Path A: Verbatim lyrics (cross-source KRC/YRC/QRC/AMLL TTML or local external verbatim)
        // MUST pass through MasterOffsetCalibrator NCC + coarse-word refinement -> persist syllable_sync_v3!
        if (isVerbatimNow || options?.forceVerbatimCalibration || hasStudioVerbatimLyrics(get().lyrics)) {
          const liveLrc = get().lyrics ?? lyricsSnapshot;
          if (isAlreadyCalibratedV3(liveLrc)) {
            set({ trueSyncCalibrating: false });
            return;
          }
          void runTrueSyncCalibrationOrAlignment({
            trackId: targetTrackId,
            audioUrl: targetUrl,
            provider: track.source,
            lyrics: liveLrc,
            fallbackLineLyrics: fallbackSnapshot,
            isVerbatim: hasStudioVerbatimLyrics(liveLrc),
            signal: abortCtrl.signal,
            onPartialLyrics: (partial) => {
              const cur = get();
              if (cur.playbackEpoch !== myEpoch || cur.currentTrack?.trackId !== targetTrackId) return;
              hydratedLyrics = partial;
              set({ lyrics: partial });
              pushDesktopLyricAnchor(get(), playbackClock.getAudibleTimeSec());
            },
          })
            .then((res) => {
              if (abortCtrl.signal.aborted) return;
              const latest = get();
              if (latest.playbackEpoch !== myEpoch || latest.currentTrack?.trackId !== targetTrackId) return;
              set({ trueSyncCalibrating: false });
              if (!res?.lyrics) return;
              const mergedLyrics = preserveConcurrentTranslations(latest.lyrics, res.lyrics);
              hydratedLyrics = mergedLyrics;
              const audibleNow = playbackClock.getAudibleTimeSec();
              const nextDisc = computeDiscreteLyricState(
                mergedLyrics,
                audibleNow,
                latest.settings.visual.lyricOffsetMs + latest.trackLyricOffsetMs
              );
              set({
                lyrics: mergedLyrics,
                activeLyricIndex: nextDisc.activeLyricIndex,
                isChorusActive: nextDisc.isChorusActive,
              });
              pushDesktopLyricAnchor(get(), audibleNow);
            })
            .catch(() => {
              if (get().playbackEpoch === myEpoch) set({ trueSyncCalibrating: false });
            });
          return;
        }

        // Path B: Line-timed lyrics -> Tier-A CTC (if model installed) -> Tier-B Formant+YIN+HPSS (`alignLyricsWithAudioUrl`)
        void (async () => {
          const ctcReady = await window.meloharbor?.trueSyncGetModelStatus?.().then((s) => Boolean(s?.ready)).catch(() => false);
          if (ctcReady && !abortCtrl.signal.aborted) {
            const ctcRes = await runTrueSyncCalibrationOrAlignment({
              trackId: targetTrackId,
              audioUrl: targetUrl,
              provider: track.source,
              lyrics: lyricsSnapshot,
              isVerbatim: false,
              signal: abortCtrl.signal,
              onPartialLyrics: (partial) => {
                const cur = get();
                if (cur.playbackEpoch !== myEpoch || cur.currentTrack?.trackId !== targetTrackId) return;
                hydratedLyrics = partial;
                set({ lyrics: partial });
                pushDesktopLyricAnchor(get(), playbackClock.getAudibleTimeSec());
              },
            });
            if (abortCtrl.signal.aborted) return;
            const latest = get();
            if (latest.playbackEpoch !== myEpoch || latest.currentTrack?.trackId !== targetTrackId) return;
            if (ctcRes.lyrics) {
              hydratedLyrics = ctcRes.lyrics;
              set({ lyrics: ctcRes.lyrics, trueSyncCalibrating: false });
              pushDesktopLyricAnchor(get(), playbackClock.getAudibleTimeSec());
              return;
            }
          }

          const aligned = await alignLyricsWithAudioUrl(targetUrl, lyricsSnapshot, targetTrackId, abortCtrl.signal);
          if (abortCtrl.signal.aborted) return;
          const latest = get();
          if (latest.playbackEpoch !== myEpoch || latest.currentTrack?.trackId !== targetTrackId || !latest.lyrics) {
            return;
          }
          set({ trueSyncCalibrating: false });
          if (hasStudioVerbatimLyrics(latest.lyrics)) return;
          if (!aligned) {
            // Web/Android CORS-blocked fallback: capture live 3-band vocal energies from AudioCraftEngine
            if (audioEngine && !activeLiveBypassAligner) {
              const liveEngine = audioEngine;
              const sampler = new LiveBypassVocalAligner(
                latest.lyrics,
                () => playbackClock.getAudibleTimeSec() * 1000,
                () => get().playing,
                () => liveEngine.sampleVocalBandEnergies(),
                (lineIdx, words) => {
                  const cur = get();
                  if (cur.playbackEpoch !== myEpoch || cur.currentTrack?.trackId !== targetTrackId || !cur.lyrics) {
                    return;
                  }
                  const curLine = cur.lyrics.lines[lineIdx];
                  if (!curLine || (curLine.words && curLine.words.length >= 2)) return;
                  const nextLines = cur.lyrics.lines.slice();
                  nextLines[lineIdx] = { ...curLine, words };
                  set({
                    lyrics: {
                      ...cur.lyrics,
                      lines: nextLines,
                      verbatimSource: 'acoustic_estimated',
                      syllableAlignedBy: 'formant_hpss_dp',
                    },
                  });
                  pushDesktopLyricAnchor(get(), playbackClock.getAudibleTimeSec());
                }
              );
              activeLiveBypassAligner = sampler;
              sampler.start();
            }
            return;
          }
          // Preserve any concurrently loaded translations while applying audio-aligned per-syllable `words`
          const mergedLines = latest.lyrics.lines.map((curLine, idx) => {
            const al = aligned.lines[idx];
            if (al && al.text === curLine.text && al.words && al.words.length > 0 && (!curLine.words || curLine.words.length < 2)) {
              return { ...curLine, words: al.words, startMs: al.startMs, endMs: al.endMs };
            }
            return curLine;
          });
          const finalizedAligned: ParsedLyrics = {
            ...latest.lyrics,
            lines: mergedLines,
            verbatimSource: aligned.verbatimSource ?? 'acoustic_estimated',
            syllableAlignedBy: aligned.syllableAlignedBy ?? 'formant_hpss_dp',
            alignerVersion: TRUE_SYNC_ALIGNER_VERSION,
            audioContentSig: aligned.audioContentSig,
            lyricsHash: computeLyricsStructureHash(aligned),
            alignmentConfidence: aligned.alignmentConfidence,
          };
          hydratedLyrics = finalizedAligned;
          set({ lyrics: finalizedAligned });
          pushDesktopLyricAnchor(get(), playbackClock.getAudibleTimeSec());
          void window.meloharbor
            .lyricsSaveCalibratedCache?.(targetTrackId, {
              lyrics: finalizedAligned,
              audioContentSig: finalizedAligned.audioContentSig,
              lyricsHash: finalizedAligned.lyricsHash,
              masterShiftMs: finalizedAligned.masterShiftMs ?? 0,
              alignerVersion: TRUE_SYNC_ALIGNER_VERSION,
            })
            .catch(() => {});
        })().catch(() => {
          if (get().playbackEpoch === myEpoch) set({ trueSyncCalibrating: false });
        });
      }, delayMs);
    };

    const lyricsHydrationPromise = Promise.all([
      window.meloharbor
        .lyricsLoadForTrack(track.trackId)
        .then(async (loaded) => {
          if (loaded && loaded.lines.length > 0) return loaded;
          if (get().playbackEpoch !== myEpoch) return loaded;
          try {
            const modLrc = await resolveModLyricsFallback(track);
            return modLrc ?? loaded;
          } catch {
            return loaded;
          }
        })
        .catch(() => null),
      window.meloharbor.lyricsGetTrackPrefs(track.trackId).catch(() => null),
    ]).then(([loadedLyrics, lyricPrefs]) => {
      if (get().playbackEpoch !== myEpoch) return null;
      hydratedLyrics = loadedLyrics;
      if (loadedLyrics && !hasStudioVerbatimLyrics(loadedLyrics)) {
        baseLineLyricsSnapshot = loadedLyrics;
      }
      const trackOffsetMs = lyricPrefs?.offsetMs ?? 0;
      const livePosSec = playbackClock.getAudibleTimeSec();
      const disc = computeDiscreteLyricState(
        loadedLyrics,
        livePosSec,
        get().settings.visual.lyricOffsetMs + trackOffsetMs
      );
      set({
        lyrics: loadedLyrics,
        trackLyricOffsetMs: trackOffsetMs,
        activeLyricIndex: disc.activeLyricIndex,
        isChorusActive: disc.isChorusActive,
      });
      pushDesktopLyricAnchor(get(), livePosSec);
      if (get().settings.visual.showTranslation && loadedLyrics && loadedLyrics.lines.length > 0) {
        void get().translateCurrentTrackLyrics({ silent: true });
      }
      // Cross-source studio verbatim lyric complementation (AMLL TTML / KuGou KRC / NetEase YRC / QQ QRC)
      // NEVER blindly cancel calibration on arrival — immediately trigger NCC MasterOffsetCalibrator + coarse-word refinement!
      if (!hasStudioVerbatimLyrics(loadedLyrics) && window.meloharbor.lyricsUpgradeVerbatim) {
        const targetTrackId = track.trackId;
        void window.meloharbor
          .lyricsUpgradeVerbatim(targetTrackId)
          .then((upgraded) => {
            if (!upgraded || !hasStudioVerbatimLyrics(upgraded)) return;
            const latest = get();
            if (latest.playbackEpoch !== myEpoch || latest.currentTrack?.trackId !== targetTrackId) {
              return;
            }
            const merged = mergeVerbatimUpgrade(latest.lyrics, upgraded);
            hydratedLyrics = merged;
            const audibleNow = playbackClock.getAudibleTimeSec();
            const nextDisc = computeDiscreteLyricState(
              merged,
              audibleNow,
              latest.settings.visual.lyricOffsetMs + latest.trackLyricOffsetMs
            );
            set({
              lyrics: merged,
              activeLyricIndex: nextDisc.activeLyricIndex,
              isChorusActive: nextDisc.isChorusActive,
            });
            pushDesktopLyricAnchor(get(), audibleNow);
            if (!isAlreadyCalibratedV3(merged)) {
              maybeScheduleVocalAlign({ delayMs: 120, forceVerbatimCalibration: true });
            }
          })
          .catch(() => {});
      }
      maybeScheduleVocalAlign();
      return loadedLyrics;
    });

    // Start acoustic profile, cached beat grid & mood theme hydration in parallel (ZERO playback blocking!)
    void Promise.all([
      window.meloharbor.libraryGetAcousticProfile(track.trackId).catch(() => null),
      window.meloharbor.themeGetForTrack(track.trackId).catch(() => null),
      window.meloharbor.analysisGetBeatGrid(track.trackId).catch(() => null),
      lyricsHydrationPromise,
    ]).then(([acoustic, cachedTheme, cachedBeatGrid, loadedLyrics]) => {
      if (get().playbackEpoch !== myEpoch) return;
      beatClockPublisher.setBeatGrid(cachedBeatGrid ?? null);
      audioEngine?.setCurrentBeatGrid(cachedBeatGrid ?? null);
      audioEngine?.applyReplayGain(acoustic ?? null);

      const refinedVerdict = analyzeTrackRhythmAndEmotion({
        track: effectiveTrack,
        lyrics: loadedLyrics ?? hydratedLyrics,
        acoustic,
        beatGrid: cachedBeatGrid ?? null,
        moodTheme: cachedTheme ?? null,
        isChorus: get().isChorusActive,
        playing: get().playing,
      });
      set({
        currentAcoustic: acoustic,
        currentBeatGrid: cachedBeatGrid ?? null,
        currentMoodTheme: cachedTheme ?? null,
        currentRhythmVerdict: refinedVerdict,
      });

      const visualNow = get().settings.visual;
      const audioNow = get().settings.audio;
      if (visualNow.autoStageMatch && autoPlay) {
        void get().applyAutoStageForCurrentTrack({ silent: true });
      }
      if (visualNow.aiThemeEnabled && !cachedTheme) {
        void get().refreshTrackMoodTheme(false);
      }

      // Non-blocking background beat-grid analysis (NEVER stalls audio start for 1500ms!)
      const wantsBeatAnalysis =
        !cachedBeatGrid &&
        (visualNow.rhythmEmotionMotionEnabled !== false ||
          visualNow.beatFxMode === 'auto_analyze' ||
          audioNow.autoMixEnabled);
      if (wantsBeatAnalysis) {
        void window.meloharbor
          .analysisRequestTrack(track.trackId, {
            priority: 'on_screen',
            playbackEpoch: myEpoch,
          })
          .then((analyzed) => {
            if (!analyzed || get().playbackEpoch !== myEpoch) return;
            beatClockPublisher.setBeatGrid(analyzed);
            audioEngine?.setCurrentBeatGrid(analyzed);
            const updatedVerdict = analyzeTrackRhythmAndEmotion({
              track: effectiveTrack,
              lyrics: get().lyrics,
              acoustic,
              beatGrid: analyzed,
              moodTheme: get().currentMoodTheme,
              isChorus: get().isChorusActive,
              playing: get().playing,
            });
            set({ currentBeatGrid: analyzed, currentRhythmVerdict: updatedVerdict });
          })
          .catch(() => {});
      }
    });

    // Random stage mode per song when enabled (non-blocking)
    const visualNowAtSwitch = get().settings.visual;
    if (
      !visualNowAtSwitch.autoStageMatch &&
      visualNowAtSwitch.randomModePerSong &&
      autoPlay &&
      curBeforeCommit.currentTrack &&
      curBeforeCommit.currentTrack.trackId !== track.trackId
    ) {
      const pool = BUILTIN_STAGE_MODE_IDS.filter((id) => id !== visualNowAtSwitch.startidePreset);
      if (pool.length > 0) {
        const picked = pool[Math.floor(Math.random() * pool.length)];
        void get().updateVisualSettings({ startidePreset: picked });
      }
    }

    // FAST AUDIO CRITICAL PATH: ONLY resolve the playable URL (0ms if pre-flight already resolved, ~1ms for local!)
    let resolved: ResolvedPlayableStream;
    if (preFlightResolved) {
      resolved = preFlightResolved;
    } else {
      try {
        resolved = await resolvePlayableUrl(
          track,
          myEpoch,
          interactiveVipCheck ? { skipSilentFallback: true } : undefined
        );
      } catch (err) {
        resolved = {
          url: null,
          playability: 'unavailable',
          reason: err instanceof Error && err.message ? err.message : '音源解析失败或网络异常',
        };
      }
    }

    // Anti-race playbackEpoch check: drop stale async resolution immediately!
    if (get().playbackEpoch !== myEpoch) return false;

    if (!options?.skipUnplayableTakeover) {
      activeAlternativeTrackId = null;
    }

    if (!resolved.url) {
      audioEngine.pause(true);
      set({ playing: false });
      const failReason = resolved.reason || '该曲目暂无版权或无可用音源';
      if (options?.skipUnplayableTakeover || !tryModTakeoverUnplayable(track, failReason, myEpoch)) {
        const vipCfgNow = resolveVipCrossSourceModConfig(get().meloMods, get().meloModSafeMode);
        scheduleUnplayableAutoSkip(
          track,
          failReason,
          myEpoch,
          vipCfgNow.active && vipCfgNow.autoSkipOnNoMatch
            ? { delayMsOverride: vipCfgNow.autoSkipDelaySec * 1000 }
            : undefined
        );
      }
      return false;
    }

    resolvedAudioUrlForAlign = resolved.url;
    maybeScheduleVocalAlign();

    if (resolved.localRedirectTrack) {
      get().pushToast(
        resolved.reason || `已优先匹配本地无损版本 (${resolved.localRedirectTrack.audioSpec?.codec || 'LOCAL'})`,
        'success'
      );
    } else if (resolved.isTrial) {
      get().pushToast(resolved.reason || '当前仅平台试听片段', 'warn');
    } else if (resolved.reason) {
      get().pushToast(resolved.reason, 'success');
    }

    // Optional Hi-Fi WASAPI Exclusive Direct Path via external MPV
    const hifiCfg = get().settings.audio.hifi;
    if (hifiCfg?.enabled && get().hifiStatus?.available && autoPlay) {
      audioEngine.pause(true);
      const hSt = await window.meloharbor.hifiLoadAndPlay(track.trackId, startSec);
      if (get().playbackEpoch !== myEpoch) return false;
      set({ hifiStatus: hSt, playing: hSt.active });
      if (!hSt.active) {
        const hifiErr = hSt.lastError || 'Hi-Fi 引擎无法播放该曲目';
        if (options?.skipUnplayableTakeover || !tryModTakeoverUnplayable(track, hifiErr, myEpoch)) {
          const vipCfgNow = resolveVipCrossSourceModConfig(get().meloMods, get().meloModSafeMode);
          scheduleUnplayableAutoSkip(
            track,
            hifiErr,
            myEpoch,
            vipCfgNow.active && vipCfgNow.autoSkipOnNoMatch
              ? { delayMsOverride: vipCfgNow.autoSkipDelaySec * 1000 }
              : undefined
          );
        }
        return false;
      }
      consecutiveAutoSkipCount = 0;
      currentPlayedTrackId = track.trackId;
      currentPlayStartedAt = Date.now();
      void preloadStandbyTrigger?.();
      return true;
    }

    const engineEpoch = await audioEngine.loadAndPlay({
      track,
      url: resolved.url,
      startPositionSec: startSec,
      autoPlay,
      acousticProfile: get().currentAcoustic,
      coverUrl: resolvedCoverUrl,
      useCrossfade,
      expectedEpoch: myEpoch,
    });

    // CRITICAL: NEVER rewind store.playbackEpoch to an older engineEpoch!
    if (get().playbackEpoch !== myEpoch || engineEpoch !== myEpoch) return false;
    consecutiveAutoSkipCount = 0;
    currentPlayedTrackId = track.trackId;
    currentPlayStartedAt = autoPlay ? Date.now() : 0;

    // Pre-arm standby Deck B strictly from `plannedNextTarget` so Up-Next, Gapless, AutoMix & Next stay 100% identical!
    void preloadStandbyTrigger?.();
    return true;
  },

  togglePlay: async () => {
    cancelPendingAutoSkip(true);
    cancelPendingVipAutoPlay('user_interaction');
    const st = get();
    if (!audioEngine) return;
    if (!st.currentTrack) {
      if (st.queueItems.length > 0) {
        await st.playQueueItem(st.queueItems[0].queueItemId, true, 0);
      } else if (st.tracks.length > 0) {
        const mergedIds = mergeTracksBySong(st.tracks).map((e) => e.primary.trackId);
        await st.playTrackFromList(mergedIds, mergedIds[0], 'manual', false);
      } else {
        st.pushToast('曲库为空，请先导入本地音乐或登录音乐平台', 'info');
      }
      return;
    }

    const isModTrack = st.currentTrack.trackId.startsWith('mod:');
    if (!isModTrack && st.settings.audio.hifi?.enabled && st.hifiStatus?.available) {
      if (st.playing) {
        const nextSt = await window.meloharbor.hifiCommand('pause');
        set({ hifiStatus: nextSt, playing: false });
      } else {
        if (!st.hifiStatus.active) {
          const nextSt = await window.meloharbor.hifiLoadAndPlay(st.currentTrack.trackId, st.positionSec);
          set({ hifiStatus: nextSt, playing: nextSt.active });
        } else {
          const nextSt = await window.meloharbor.hifiCommand('play');
          set({ hifiStatus: nextSt, playing: true });
        }
      }
      return;
    }

    if (st.playing) {
      audioEngine.pause();
    } else {
      const canResume = audioEngine.canResumeCurrentDeck(st.currentTrack.trackId);
      let started = false;
      if (canResume) {
        started = await audioEngine.play();
      }
      if (!started) {
        if (
          st.currentQueueItemId &&
          st.queueItems.some((q) => q.queueItemId === st.currentQueueItemId)
        ) {
          await st.playQueueItem(st.currentQueueItemId, true, st.positionSec, { skipHistoryPush: true });
          return;
        }
        if (isModTrack) {
          const curEntry =
            st.modQueueIndex >= 0 && st.modQueueIndex < st.modPlaybackQueue.length
              ? st.modPlaybackQueue[st.modQueueIndex]
              : extractModEntryFromState(st, st.currentTrack.trackId, st.currentTrack);
          if (curEntry) {
            await st.playModTrackCandidate(curEntry.modId, curEntry.candidate, {
              preserveModQueue: true,
              preserveUnifiedQueue: true,
              queueItemId: st.currentQueueItemId,
              startPositionSec: st.positionSec,
            });
          }
          return;
        }
        await st.playTrackFromList(
          [st.currentTrack.trackId],
          st.currentTrack.trackId,
          'manual',
          false
        );
      }
      if (currentPlayStartedAt === 0 && !isModTrack) currentPlayStartedAt = Date.now();
    }
  },

  stepTrack: async (delta, options) => {
    cancelPendingAutoSkip(!options?.isAutoSkip);
    cancelPendingVipAutoPlay('user_interaction');
    const st = get();
    const anchorQueueItemId = pendingStepQueueItemId ?? st.currentQueueItemId;
    const anchorTrack =
      (anchorQueueItemId ? st.queueItems.find((q) => q.queueItemId === anchorQueueItemId)?.track : null) ??
      st.currentTrack;

    const target = planManualStepTrack({
      delta,
      queueItems: st.queueItems,
      currentQueueItemId: anchorQueueItemId,
      currentTrack: anchorTrack,
      playMode: st.settings.audio.playMode,
      playbackSource: st.playbackSource,
      allLibraryTracks: st.tracks,
      playNextQueueIds: st.playNextQueueIds,
      pinnedNextQueueIds: st.pinnedNextQueueIds,
      previousPlanned: pendingStepQueueItemId ? null : st.plannedNextTarget,
      playHistoryStack,
    });

    if (!target) {
      set({ playing: false });
      return;
    }

    if (delta === -1 && target.kind === 'slot' && playHistoryStack.length > 0) {
      const top = playHistoryStack[playHistoryStack.length - 1];
      if (top === target.queueItemId) {
        playHistoryStack.pop();
      }
    }

    if (target.kind === 'slot') {
      if (options?.isAutoSkip && target.queueItemId === st.currentQueueItemId) {
        set({ playing: false });
        return;
      }
      pendingStepQueueItemId = target.queueItemId;
      try {
        await st.playQueueItem(target.queueItemId, true, 0, {
          isAutoSkip: options?.isAutoSkip,
          isAutoAdvance: true,
          skipHistoryPush: delta === -1,
        });
      } finally {
        if (pendingStepQueueItemId === target.queueItemId) {
          pendingStepQueueItemId = null;
        }
      }
      return;
    }

    await executePlannedTarget(target, { isAutoSkip: options?.isAutoSkip, isAutoAdvance: true });
  },

  suspendPendingAutoSkipTimer: () => {
    suspendPendingAutoSkipTimerInternal();
  },

  cancelAutoSkip: (reason) => {
    const hadPending = get().pendingAutoSkip !== null;
    cancelPendingAutoSkip(true, true);
    if (hadPending) {
      if (get().vipTrialPrompt?.open) {
        set((s) =>
          s.vipTrialPrompt
            ? {
                vipTrialPrompt: {
                  ...s.vipTrialPrompt,
                  autoSkipCancelledReason: reason ?? 'user_button',
                },
              }
            : s
        );
      }
      if (reason !== 'user_interaction') {
        get().pushToast('已取消自动跳过', 'info');
      }
    }
  },

  skipNowFromAutoSkip: async () => {
    const promptSnap = get().vipTrialPrompt;
    cancelPendingAutoSkip(true);
    cancelPendingVipAutoPlay();
    set({ vipTrialPrompt: null, resolvingTrack: null });
    await executeSkipAfterPrompt(promptSnap, { isAutoSkip: false });
  },

  seekTo: (sec) => {
    cancelPendingAutoSkip(true);
    cancelPendingVipAutoPlay('user_interaction');
    const st = get();
    if (!st.currentTrack) return;
    const isModTrack = Boolean(st.currentTrack?.trackId.startsWith('mod:'));
    if (!isModTrack && st.settings.audio.hifi?.enabled && st.hifiStatus?.active) {
      void window.meloharbor.hifiCommand('seek', sec);
      playbackClock.update(sec, st.durationSec, st.playing, true);
    } else {
      audioEngine?.seek(sec);
      playbackClock.update(sec, st.durationSec, st.playing, true);
    }
    const disc = computeDiscreteLyricState(
      st.lyrics,
      sec,
      st.settings.visual.lyricOffsetMs + st.trackLyricOffsetMs
    );
    set({
      positionSec: sec,
      activeLyricIndex: disc.activeLyricIndex,
      isChorusActive: disc.isChorusActive,
    });
    if (st.currentTrack) {
      lastSmtcTrackId = st.currentTrack.trackId;
      lastSmtcDurationSec = st.durationSec;
      lastSmtcSyncedPosSec = sec;
      lastSmtcSyncedAt = Date.now();
      window.meloharbor.updateSmtc({
        title: st.currentTrack.title,
        artist: st.currentTrack.artist,
        album: st.currentTrack.album,
        coverPath: st.currentTrack.coverCacheKey,
        playing: st.playing,
        positionSec: sec,
        durationSec: st.durationSec,
      });
    }
  },

  replayCurrentLine: () => {
    const st = get();
    if (!audioEngine) return;
    const t = playbackClock.getAudibleTimeSec();
    if (st.lyrics && st.lyrics.lines.length > 0) {
      const userOffset = st.settings.visual.lyricOffsetMs + st.trackLyricOffsetMs;
      const tMs = computeEffectiveLyricMs({
        audiblePosSec: t,
        lrcOffsetMs: st.lyrics.offsetMs,
        audioClipStartMs: st.lyrics.audioClipStartMs,
        masterShiftMs: st.lyrics.masterShiftMs,
        userOffsetMs: userOffset,
      });
      let idx = -1;
      for (let i = 0; i < st.lyrics.lines.length; i++) {
        if (st.lyrics.lines[i].startMs <= tMs) idx = i;
        else break;
      }
      if (idx >= 0) {
        const target = Math.max(0, lyricMsToAudioPosSec(st.lyrics.lines[idx].startMs, st.lyrics, userOffset) - 0.35);
        st.seekTo(target);
        return;
      }
    }
    st.seekTo(Math.max(0, t - 10));
  },

  toggleAbLoopPoint: () => {
    const st = get();
    if (st.loopA === null) {
      set({ loopA: st.positionSec, loopB: null });
      st.pushToast(`已设定 A 点 (${Math.floor(st.positionSec)}s)，再次点击设定 B 点`, 'info');
    } else if (st.loopB === null) {
      const b = Math.max(st.loopA + 1, st.positionSec);
      audioEngine?.setAbLoop(st.loopA, b);
      set({ loopB: b });
      st.pushToast(`已开启 A-B 复读 (${Math.floor(st.loopA)}s - ${Math.floor(b)}s)`, 'success');
    } else {
      st.clearAbLoop();
      st.pushToast('已关闭 A-B 复读', 'info');
    }
  },

  clearAbLoop: () => {
    audioEngine?.clearAbLoop();
    set({ loopA: null, loopB: null });
  },

  clearQueue: async () => {
    pendingPlayRequestSeq += 1;
    clearPendingBackendCurrentQueueItem();
    cancelPendingAutoSkip(true);
    cancelPendingVipAutoPlay();
    cancelPendingVocalAlignment();
    playHistoryStack = [];
    const snap = await window.meloharbor.queueClear();
    audioEngine?.pause();
    set({
      queueEpoch: snap.queueEpoch,
      queueItems: snap.items,
      playNextQueueIds: {},
      pinnedNextQueueIds: [],
      currentQueueItemId: null,
      playbackSource: { kind: 'unified' },
      plannedNextTarget: null,
      modPlaybackQueue: [],
      modQueueIndex: -1,
      aiProposal: null,
      vipTrialPrompt: null,
      resolvingTrack: null,
      trueSyncCalibrating: false,
    });
    void preloadStandbyTrigger?.();
    get().pushToast('待播队列已清空（您的本地曲库与歌单保持完整）', 'info');
  },

  removeQueueItem: async (queueItemId) => {
    const st = get();
    const isModSlot = queueItemId.startsWith('modq_');
    const hasModSlots = st.queueItems.some((q) => q.queueItemId.startsWith('modq_'));

    if (isModSlot) {
      set((s) => {
        const nextMap = { ...s.playNextQueueIds };
        for (const [tid, qid] of Object.entries(nextMap)) {
          if (qid === queueItemId) delete nextMap[tid];
        }
        const nextItems = s.queueItems
          .filter((q) => q.queueItemId !== queueItemId)
          .map((q, idx) => ({ ...q, position: idx }));
        const nextCurId =
          s.currentQueueItemId === queueItemId ? (nextItems[0]?.queueItemId ?? null) : s.currentQueueItemId;
        return {
          queueEpoch: s.queueEpoch + 1,
          queueItems: nextItems,
          playNextQueueIds: nextMap,
          pinnedNextQueueIds: s.pinnedNextQueueIds.filter((id) => id !== queueItemId),
          currentQueueItemId: nextCurId,
          aiProposal: null,
        };
      });
      recomputePlannedNext({ forceReplan: true, triggerPreload: true });
      return;
    }

    const snap = await window.meloharbor.queueRemoveItem(queueItemId);
    if (hasModSlots) {
      suppressedBackendQueueEpoch = snap.queueEpoch;
    }
    set((s) => {
      const nextMap = { ...s.playNextQueueIds };
      for (const [tid, qid] of Object.entries(nextMap)) {
        if (qid === queueItemId) delete nextMap[tid];
      }
      const nextItems = hasModSlots
        ? s.queueItems
            .filter((q) => q.queueItemId !== queueItemId)
            .map((q, idx) => ({ ...q, position: idx }))
        : snap.items;
      const nextCurId = hasModSlots
        ? s.currentQueueItemId === queueItemId
          ? (nextItems[0]?.queueItemId ?? null)
          : s.currentQueueItemId
        : snap.currentQueueItemId;
      return {
        queueEpoch: hasModSlots ? Math.max(s.queueEpoch + 1, snap.queueEpoch) : snap.queueEpoch,
        queueItems: nextItems,
        playNextQueueIds: nextMap,
        pinnedNextQueueIds: s.pinnedNextQueueIds.filter((id) => id !== queueItemId),
        currentQueueItemId: nextCurId,
        aiProposal: null,
      };
    });
    recomputePlannedNext({ forceReplan: true, triggerPreload: true });
  },

  reorderQueue: async (fromIdx, toIdx) => {
    const st = get();
    if (
      reorderQueueInFlight ||
      fromIdx === toIdx ||
      fromIdx < 0 ||
      toIdx < 0 ||
      fromIdx >= st.queueItems.length ||
      toIdx >= st.queueItems.length
    ) {
      return;
    }
    const movedItem = st.queueItems[fromIdx];
    const pruneMovedPlayNextIfAboveCurrent = (
      nextItems: QueueItem[],
      curQid: string | null,
      curTr: Track | null,
      prevMap: Record<string, string>
    ): Record<string, string> => {
      if (!movedItem) return prevMap;
      const curIdx = resolveCurrentQueueIndex(nextItems, curQid, curTr);
      const movedIdx = nextItems.findIndex((q) => q.queueItemId === movedItem.queueItemId);
      if (curIdx >= 0 && movedIdx >= 0 && movedIdx <= curIdx) {
        const nextMap = { ...prevMap };
        for (const [tid, qid] of Object.entries(nextMap)) {
          if (qid === movedItem.queueItemId) delete nextMap[tid];
        }
        return nextMap;
      }
      return prevMap;
    };

    const hasModSlots = st.queueItems.some((q) => q.queueItemId.startsWith('modq_'));
    if (hasModSlots) {
      const copy = [...st.queueItems];
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      const nextItems = copy.map((q, idx) => ({ ...q, position: idx }));
      const nextPlayNextMap = pruneMovedPlayNextIfAboveCurrent(
        nextItems,
        st.currentQueueItemId,
        st.currentTrack,
        st.playNextQueueIds
      );
      const pinRes = computePinnedNextAfterReorder({
        nextItems,
        movedQueueItemId: moved?.queueItemId,
        currentQueueItemId: st.currentQueueItemId,
        currentTrack: st.currentTrack,
        playNextQueueIds: nextPlayNextMap,
        existingPinnedIds: st.pinnedNextQueueIds,
      });
      set((s) => ({
        queueEpoch: s.queueEpoch + 1,
        queueItems: nextItems,
        playNextQueueIds: nextPlayNextMap,
        pinnedNextQueueIds: pinRes.pinnedNextQueueIds,
        playbackSource:
          s.playbackSource.kind === 'header_quick_search' && nextItems.length > 1
            ? { kind: 'unified' }
            : s.playbackSource,
        aiProposal: null,
      }));
      recomputePlannedNext({ forceReplan: true, triggerPreload: true });
      return { pinnedMovedItem: pinRes.pinnedMovedItem, movedTitle: moved?.track?.title };
    }

    reorderQueueInFlight = true;
    try {
      const snap = await window.meloharbor.queueReorder(fromIdx, toIdx);
      const latest = get();
      // Guard against a slow reorder IPC response overwriting a newer queue replacement/clear/reorder!
      if (snap.queueEpoch < latest.queueEpoch) {
        return;
      }
      const nextPlayNextMap = pruneMovedPlayNextIfAboveCurrent(
        snap.items,
        latest.currentQueueItemId,
        latest.currentTrack,
        latest.playNextQueueIds
      );
      const pinRes = computePinnedNextAfterReorder({
        nextItems: snap.items,
        movedQueueItemId: movedItem?.queueItemId,
        currentQueueItemId: latest.currentQueueItemId,
        currentTrack: latest.currentTrack,
        playNextQueueIds: nextPlayNextMap,
        existingPinnedIds: latest.pinnedNextQueueIds,
      });
      set((s) => ({
        queueEpoch: snap.queueEpoch,
        queueItems: snap.items,
        playNextQueueIds: nextPlayNextMap,
        pinnedNextQueueIds: pinRes.pinnedNextQueueIds,
        playbackSource:
          s.playbackSource.kind === 'header_quick_search' && snap.items.length > 1
            ? { kind: 'unified' }
            : s.playbackSource,
        aiProposal: null,
      }));
      recomputePlannedNext({ forceReplan: true, triggerPreload: true });
      return { pinnedMovedItem: pinRes.pinnedMovedItem, movedTitle: movedItem?.track?.title };
    } finally {
      reorderQueueInFlight = false;
    }
  },

  toggleFavorite: async (trackId, trackHint) => {
    if (inFlightFavoriteTrackIds.has(trackId)) return;
    inFlightFavoriteTrackIds.add(trackId);
    try {
      if (trackId.startsWith('mod:')) {
      const st = get();
      const cur =
        st.currentTrack?.trackId === trackId
          ? st.currentTrack
          : st.tracks.find((t) => t.trackId === trackId) ??
            trackHint ??
            st.queueItems.find((q) => q.trackId === trackId)?.track ??
            null;
      const parts = trackId.split(':');
      const modId = parts[1] || 'external';
      const candId = parts.slice(2).join(':') || cur?.nativeId || trackId;
      const isSameModEntry = (x: ModImportedTrackEntry) =>
        ((x.modId || 'external').trim() || 'external') === modId && x.candidate.id === candId;
      const existingEntries = st.modImportedTracks.filter(isSameModEntry);
      const alreadyFav = existingEntries.some((x) => x.isFavorite !== false);
      const nextFav = !alreadyFav;

      if (nextFav && cur) {
        const meta = (cur.providerMeta ?? {}) as Record<string, unknown>;
        const existingCand = (meta.candidate as ModSourceTrackCandidate | undefined) ?? existingEntries[0]?.candidate;
        const candidate: ModSourceTrackCandidate = {
          ...(existingCand ?? {}),
          id: candId,
          title: cur.title,
          artist: cur.artist,
          album: cur.album,
          durationMs: cur.durationMs,
          coverUrl:
            existingCand?.coverUrl ||
            (st.currentTrack?.trackId === trackId ? st.currentCoverUrl : null) ||
            cur.coverCacheKey ||
            undefined,
          streamUrl: existingCand?.streamUrl || cur.externalUrl || undefined,
          lossless: cur.audioSpec?.lossless,
          codec: cur.audioSpec?.codec,
          sourceLabel:
            existingCand?.sourceLabel ||
            (typeof meta.sourceLabel === 'string' ? meta.sourceLabel : undefined),
          modName:
            existingCand?.modName ||
            (typeof meta.modName === 'string' ? meta.modName : undefined),
          modBadge:
            existingCand?.modBadge ||
            (typeof meta.modBadge === 'string' ? meta.modBadge : undefined),
          favorite: true,
        };
        const origin = resolveModTrackOrigin(modId, candidate, st.meloMods);
        const defaultPlaylist =
          existingEntries[0]?.playlistName || `${origin.modName} 收藏`;
        const entry: ModImportedTrackEntry = {
          modId,
          playlistName: defaultPlaylist,
          isFavorite: true,
          addedAt: existingEntries[0]?.addedAt || new Date().toISOString(),
          candidate: {
            ...candidate,
            modName: origin.modName,
            modBadge: origin.modBadge,
            sourceLabel: origin.sourceLabel,
          },
        };
        const nextList = [
          entry,
          ...st.modImportedTracks.filter((x) => !isSameModEntry(x)),
        ].slice(0, 200);
        savePersistedModImportedTracks(nextList);
        const merged = mergeWithModLibrary(st.tracks, st.playlists, nextList, st.meloMods);
        set({
          modImportedTracks: nextList,
          tracks: merged.tracks,
          playlists: merged.playlists,
          currentTrack:
            st.currentTrack?.trackId === trackId ? { ...st.currentTrack, isFavorite: true } : st.currentTrack,
          dailyRecommendations: st.dailyRecommendations
            ? {
                ...st.dailyRecommendations,
                items: st.dailyRecommendations.items.map((item) =>
                  item.track.trackId === trackId
                    ? { ...item, track: { ...item.track, isFavorite: true }, isDiscovery: false }
                    : item
                ),
              }
            : null,
        });
        st.pushToast(`已喜欢《${cur.title}》（${origin.modBadge}），已同步至「我喜欢的」「全部歌曲」与歌单`, 'success');
      } else {
        const nextList = st.modImportedTracks
          .map((x) => (isSameModEntry(x) ? { ...x, isFavorite: false } : x))
          .filter((x) => {
            if (!isSameModEntry(x)) return true;
            // If it was ONLY created for favorite-only list, remove cleanly; keep explicit custom playlists as non-fav
            return x.playlistName !== '我的喜欢 · Mod' && !x.playlistName.endsWith(' 收藏');
          });
        savePersistedModImportedTracks(nextList);
        const merged = mergeWithModLibrary(st.tracks, st.playlists, nextList, st.meloMods);
        set({
          modImportedTracks: nextList,
          tracks: merged.tracks,
          playlists: merged.playlists,
          currentTrack:
            st.currentTrack?.trackId === trackId ? { ...st.currentTrack, isFavorite: false } : st.currentTrack,
          dailyRecommendations: st.dailyRecommendations
            ? {
                ...st.dailyRecommendations,
                items: st.dailyRecommendations.items.map((item) =>
                  item.track.trackId === trackId
                    ? { ...item, track: { ...item.track, isFavorite: false } }
                    : item
                ),
              }
            : null,
        });
        if (cur) st.pushToast(`已取消喜欢《${cur.title}》`, 'info');
      }
      return;
    }
    const stBefore = get();
    const wasInLibrary = stBefore.tracks.some((t) => t.trackId === trackId);
    const resolvedHint =
      trackHint ??
      (stBefore.currentTrack?.trackId === trackId ? stBefore.currentTrack : undefined) ??
      stBefore.queueItems.find((q) => q.trackId === trackId)?.track ??
      stBefore.dailyRecommendations?.items.find((i) => i.track.trackId === trackId)?.track ??
      stBefore.tracks.find((t) => t.trackId === trackId);
    const updated = await window.meloharbor.libraryToggleFavorite(trackId, resolvedHint ?? undefined);
    if (!updated) {
      get().pushToast('收藏失败：未找到该曲目记录，请重新搜索后再试', 'warn');
      return;
    }
    set((s) => ({
      tracks: s.tracks.some((t) => t.trackId === trackId)
        ? s.tracks.map((t) => (t.trackId === trackId ? updated : t))
        : updated.isFavorite
          ? [updated, ...s.tracks]
          : s.tracks,
      deletedTracks: updated.isFavorite
        ? s.deletedTracks.filter((dt) => dt.trackId !== trackId)
        : s.deletedTracks,
      currentTrack: s.currentTrack?.trackId === trackId ? updated : s.currentTrack,
      queueItems: s.queueItems.map((q) =>
        q.trackId === trackId ? { ...q, track: updated } : q
      ),
      dailyRecommendations: s.dailyRecommendations
        ? {
            ...s.dailyRecommendations,
            items: s.dailyRecommendations.items.map((item) =>
              item.track.trackId === trackId
                ? {
                    ...item,
                    track: updated,
                    isDiscovery: updated.isFavorite ? false : item.isDiscovery,
                  }
                : item
            ),
          }
        : null,
    }));
    if (updated.isFavorite) {
      get().pushToast(
        wasInLibrary
          ? `已收藏《${updated.title}》至「我喜欢的」`
          : `已收藏《${updated.title}》，已加入「我喜欢的」与「全部歌曲」`,
        'success'
      );
    } else {
      get().pushToast(`已取消收藏《${updated.title}》`, 'info');
    }
    } finally {
      inFlightFavoriteTrackIds.delete(trackId);
    }
  },

  // ---- Providers (M3) ----
  loadDailyRecommendations: async (options) => {
    const st = get();
    const todayKey = getLocalDateKey();
    const nextSeed = options?.nextBatch
      ? st.dailyRecommendationsSeed + 1
      : st.dailyRecommendations?.dateKey === todayKey
        ? st.dailyRecommendationsSeed
        : 0;
    const forceRefresh = Boolean(options?.forceRefresh || options?.nextBatch);

    // Coalesce duplicate non-forced calls while an identical fetch is already in-flight
    if (!forceRefresh && st.dailyRecommendationsLoading) {
      return;
    }

    // Skip redundant fetch if today's slate is already loaded and not forcing a refresh
    if (
      !forceRefresh &&
      st.dailyRecommendations &&
      st.dailyRecommendations.dateKey === todayKey &&
      st.dailyRecommendations.items.length > 0
    ) {
      return;
    }

    const reqSeq = ++dailyRecommendReqSeq;
    set({
      dailyRecommendationsLoading: true,
      dailyRecommendationsSeed: nextSeed,
    });
    try {
      const result = window.meloharbor.providerGetDailyRecommendations
        ? await window.meloharbor.providerGetDailyRecommendations({
            forceRefresh,
            seed: nextSeed,
          })
        : buildHybridDailyRecommendations({
            dateKey: todayKey,
            seed: nextSeed,
            libraryTracks: get().tracks,
            recentTrackIds: get().recentTracks.map((t) => t.trackId),
            limit: 20,
          });
      if (dailyRecommendReqSeq !== reqSeq) return;
      set({
        dailyRecommendations: result,
        dailyRecommendationsLoading: false,
        dailyRecommendationsSeed: result.seed,
      });
    } catch {
      if (dailyRecommendReqSeq !== reqSeq) return;
      const latest = get();
      const fallback = buildHybridDailyRecommendations({
        dateKey: todayKey,
        seed: nextSeed,
        libraryTracks: latest.tracks,
        recentTrackIds: latest.recentTracks.map((t) => t.trackId),
        limit: 20,
      });
      set({
        dailyRecommendations: fallback,
        dailyRecommendationsLoading: false,
      });
    }
  },

  loginProvider: async (provider) => {
    try {
      const status = await window.meloharbor.providerOpenLogin(provider);
      await get().refreshAccounts();
      if (status.loggedIn) {
        get().pushToast(`${status.nickname || provider} 登录成功，正在自动同步歌曲与专辑封面…`, 'success');
        await get().syncProviderPlaylists(provider);
        void get().loadDailyRecommendations({ forceRefresh: true });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast(`打开平台登录窗失败：${msg}`, 'warn');
    }
  },

  syncProviderPlaylists: async (provider) => {
    const labelMap: Record<ProviderId, string> = {
      netease: '网易云音乐',
      kugou: '酷狗音乐',
      qq: 'QQ 音乐',
      qishui: '汽水音乐',
      navidrome: 'Navidrome NAS',
    };
    const label = labelMap[provider] || provider;
    const cleanErr = (err: unknown) =>
      String(err instanceof Error ? err.message : err)
        .replace(/^Error invoking remote method '[^']+':\s*/i, '')
        .replace(/^Error:\s*/i, '')
        .trim();
    try {
      const res = await window.meloharbor.providerSyncPlaylists(provider);
      await Promise.all([get().refreshLibrary(), get().refreshAccounts()]);
      const deletedPlCount = res.playlists.filter((p) => Boolean(p.deletedAt)).length;
      const deletedTrackCount = res.routedToTrashTracks ?? 0;
      const activePlCount = Math.max(0, res.playlists.length - deletedPlCount);
      const removedNote =
        res.removedPlaylists && res.removedPlaylists > 0
          ? `，已清理 ${res.removedPlaylists} 个云端已删歌单`
          : '';
      const trashParts: string[] = [];
      if (deletedPlCount > 0) trashParts.push(`${deletedPlCount} 个歌单`);
      if (deletedTrackCount > 0) trashParts.push(`${deletedTrackCount} 首歌曲`);
      const trashNote =
        trashParts.length > 0 ? `（另有 ${trashParts.join('、')} 曾删除项已自动归入「已删除」）` : '';
      if (res.trackCount === 0 && !res.removedPlaylists && deletedTrackCount === 0 && deletedPlCount === 0) {
        get().pushToast(
          `${label}已同步 ${activePlCount} 个歌单，但未拉取到曲目（如账号有歌单请登出后重新扫码授权）`,
          'warn'
        );
      } else {
        get().pushToast(
          `${label}同步完成：${activePlCount} 个歌单，共 ${res.trackCount} 首曲目${removedNote}${trashNote}`,
          'success'
        );
      }
      void get().loadDailyRecommendations({ forceRefresh: true });
    } catch (err) {
      get().pushToast(`${label}同步失败：${cleanErr(err)}`, 'warn');
    }
  },

  syncAllProviders: async () => {
    const labelMap: Record<ProviderId, string> = {
      netease: '网易云',
      kugou: '酷狗',
      qq: 'QQ音乐',
      qishui: '汽水音乐',
      navidrome: 'Navidrome NAS',
    };
    const cleanErr = (err: unknown) =>
      String(err instanceof Error ? err.message : err)
        .replace(/^Error invoking remote method '[^']+':\s*/i, '')
        .replace(/^Error:\s*/i, '')
        .trim();
    const loggedInIds = get()
      .providerAccounts.filter((a) => a.loggedIn)
      .map((a) => a.provider);
    if (loggedInIds.length === 0) {
      get().pushToast('请先登录至少一个音乐平台账号', 'info');
      return;
    }

    get().pushToast(`正在并行同步 ${loggedInIds.map((p) => labelMap[p]).join(' / ')} 歌单…`, 'info');
    const results = await Promise.allSettled(
      loggedInIds.map(async (pid) => ({
        pid,
        res: await window.meloharbor.providerSyncPlaylists(pid),
      }))
    );
    await Promise.all([get().refreshLibrary(), get().refreshAccounts()]);

    const okParts: string[] = [];
    const failParts: string[] = [];
    results.forEach((r, idx) => {
      const pid = loggedInIds[idx];
      if (r.status === 'fulfilled') {
        okParts.push(`${labelMap[pid]} ${r.value.res.trackCount} 首`);
      } else {
        failParts.push(`${labelMap[pid]}（${cleanErr(r.reason)}）`);
      }
    });

    if (okParts.length > 0 && failParts.length === 0) {
      get().pushToast(`全部平台同步完成：${okParts.join(' · ')}`, 'success');
      void get().loadDailyRecommendations({ forceRefresh: true });
    } else if (okParts.length > 0) {
      get().pushToast(`部分同步完成：${okParts.join(' · ')}；失败：${failParts.join('，')}`, 'warn');
      void get().loadDailyRecommendations({ forceRefresh: true });
    } else {
      get().pushToast(`同步失败：${failParts.join('，')}`, 'warn');
    }
  },

  logoutProvider: async (provider) => {
    // Invalidate any pre-logout in-flight playback / VIP countdown / auto-skip / daily recommendations immediately
    pendingPlayRequestSeq += 1;
    cancelPendingAutoSkip(true);
    cancelPendingVipAutoPlay();
    dailyRecommendReqSeq += 1;
    set({
      dailyRecommendations: null,
      dailyRecommendationsLoading: false,
      vipTrialPrompt: null,
      pendingAutoSkip: null,
      resolvingTrack: null,
    });
    const res = await window.meloharbor.providerLogout(provider);
    await Promise.all([
      get().refreshLibrary(),
      get().refreshQueue(),
      get().refreshAccounts(),
      get().refreshNavidromeStatus(),
      get().refreshSyncStatus(),
      get().refreshMeloMods(),
    ]);
    void get().loadDailyRecommendations({ forceRefresh: true });
    get().pushToast(
      `已退出账号并彻底清理 ${res.purgedPlaylists} 个私密/平台歌单与 ${res.purgedTracks} 条缓存曲目`,
      'info'
    );
  },

  logoutAllAccounts: async () => {
    if (!window.meloharbor.systemLogoutAllAndClearCredentials) return null;
    // Cancel any in-flight playback / VIP countdown / auto-skip / daily recommendations before clearing credentials
    pendingPlayRequestSeq += 1;
    cancelPendingAutoSkip(true);
    cancelPendingVipAutoPlay();
    dailyRecommendReqSeq += 1;
    set({
      dailyRecommendations: null,
      dailyRecommendationsLoading: false,
      vipTrialPrompt: null,
      pendingAutoSkip: null,
      resolvingTrack: null,
    });
    const res = await window.meloharbor.systemLogoutAllAndClearCredentials();
    await Promise.all([
      get().refreshLibrary(),
      get().refreshQueue(),
      get().refreshAccounts(),
      get().refreshNavidromeStatus(),
      get().refreshSyncStatus(),
      get().refreshMeloMods(),
    ]);
    void get().loadDailyRecommendations({ forceRefresh: true });
    if (res) {
      get().pushToast(res.message, res.ok ? 'success' : 'warn');
    }
    return res;
  },

  // ---- AI Copilot 2.0 (M4) ----
  askAiCopilot: async (prompt) => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    set({ aiLoading: true, aiDrawerOpen: true, commandBarOpen: false });
    try {
      const st = get();
      const proposal = await window.meloharbor.aiRequestProposal(
        trimmed,
        st.currentTrack?.trackId ?? null,
        st.queueEpoch
      );
      set({ aiProposal: proposal, aiLoading: false });
    } catch (err) {
      set({ aiLoading: false });
      get().pushToast(`AI 副驾分析失败：${(err as Error).message}`, 'warn');
    }
  },

  previewAiCandidate: async (track) => {
    if (!audioEngine) return;
    const resolved = await resolvePlayableUrl(track, get().playbackEpoch);
    if (!resolved.url) {
      get().pushToast(resolved.reason || '该候选曲目无法试听', 'warn');
      return;
    }
    await audioEngine.startPreview(track, resolved.url, get().settings.ai.defaultPreviewSec || 15);
  },

  stopAiPreview: () => {
    audioEngine?.stopPreview(true);
  },

  applyAiProposal: async (trackIds) => {
    const st = get();
    if (!st.aiProposal) return;
    audioEngine?.stopPreview(true);
    const envAction = st.aiProposal.environmentAction;

    // 1. Apply queue tracks if any selected (strictly guarded by queueEpoch!)
    let nextQueueEpoch = st.queueEpoch;
    let nextQueueItems = st.queueItems;
    if (trackIds.length > 0) {
      const res = await window.meloharbor.aiApplyProposal(
        st.aiProposal.proposalId,
        trackIds,
        st.queueEpoch
      );
      if (!res.applied) {
        get().pushToast(res.reason || '旧提案因队列变动已自动作废', 'warn');
        return;
      }
      nextQueueEpoch = res.queue.queueEpoch;
      nextQueueItems = res.queue.items;
    }

    // 2. Apply AI Copilot 3.0 multi-domain environment choreography atomically & save undo snapshot!
    let envSnapshot = st.aiEnvUndoSnapshot;
    if (envAction) {
      const curVisual = get().settings.visual;
      const curSc = get().settings.audio.soundscape ?? DEFAULT_APP_SETTINGS.audio.soundscape!;
      envSnapshot = {
        visual: {
          scene: curVisual.scene,
          startidePreset: curVisual.startidePreset,
        },
        soundscape: structuredClone(curSc),
      };

      if (envAction.stageMode) {
        await get().updateVisualSettings({
          scene: 'startide',
          startidePreset: envAction.stageMode,
        });
      }

      if (envAction.reverbRoom || envAction.ambientMix || envAction.recipe) {
        const recipeDef = envAction.recipe
          ? SOUNDSCAPE_RECIPES.find((r) => r.id === envAction.recipe)
          : undefined;
        const nextAmbient = {
          ...(recipeDef ? recipeDef.ambientMix : curSc.ambientMix),
          ...(envAction.ambientMix ?? {}),
        };
        await get().updateAudioSettings({
          soundscape: {
            ...curSc,
            reverbRoom: envAction.reverbRoom ?? recipeDef?.reverbRoom ?? curSc.reverbRoom,
            reverbWet: envAction.reverbWet ?? recipeDef?.reverbWet ?? curSc.reverbWet,
            ambientMix: nextAmbient,
            activeRecipe: envAction.recipe ?? null,
            keepAmbientOnPause: true,
          },
        });
      }

      if (envAction.sleepTimerMinutes && envAction.sleepTimerMinutes > 0) {
        await get().setSleepTimer('minutes', envAction.sleepTimerMinutes);
      }
    }

    set((s) => ({
      queueEpoch: nextQueueEpoch,
      queueItems: nextQueueItems,
      playbackSource:
        trackIds.length > 0 && s.playbackSource.kind === 'header_quick_search'
          ? { kind: 'unified' }
          : s.playbackSource,
      aiEnvUndoSnapshot: envSnapshot,
      aiProposal: { ...st.aiProposal!, applied: true },
    }));
    recomputePlannedNext({ forceReplan: true, triggerPreload: true });

    const msgParts: string[] = [];
    if (envAction?.summaryLabel) msgParts.push(envAction.summaryLabel);
    if (trackIds.length > 0) msgParts.push(`已安排 ${trackIds.length} 首曲目`);
    get().pushToast(
      `${msgParts.join(' · ') || '已执行 AI 编排'}，随时可一键撤销`,
      'success'
    );
  },

  undoAiProposal: async () => {
    const st = get();
    if (!st.aiProposal) return;

    let nextQueueEpoch = st.queueEpoch;
    let nextQueueItems = st.queueItems;
    if (st.aiProposal.candidates.length > 0) {
      const res = await window.meloharbor.aiUndoProposal(st.aiProposal.proposalId);
      nextQueueEpoch = res.queue.queueEpoch;
      nextQueueItems = res.queue.items;
    }

    // Transactional rollback of multi-domain visual & soundscape changes!
    if (st.aiEnvUndoSnapshot) {
      const snap = st.aiEnvUndoSnapshot;
      await get().updateVisualSettings({
        scene: snap.visual.scene,
        startidePreset: snap.visual.startidePreset,
      });
      await get().updateAudioSettings({
        soundscape: snap.soundscape,
      });
    }

    set({
      queueEpoch: nextQueueEpoch,
      queueItems: nextQueueItems,
      aiEnvUndoSnapshot: null,
      aiProposal: { ...st.aiProposal, applied: false, undone: true },
    });
    recomputePlannedNext({ forceReplan: true, triggerPreload: true });
    get().pushToast('已一键撤销 AI 编排（队列、舞台与声景均已恢复原状）', 'info');
  },

  // ---- Overlays & Sleep Timer (M5) ----
  toggleDesktopLyrics: async () => {
    const open = await window.meloharbor.toggleDesktopLyrics();
    set({ desktopLyricsOpen: open });
    await get().updateDesktopSettings({ desktopLyricsEnabled: open });
  },

  toggleDesktopLyricsLock: async () => {
    const next = !get().desktopLyricsLocked;
    const locked = await window.meloharbor.setDesktopLyricsLocked(next);
    set({ desktopLyricsLocked: locked });
    await get().updateDesktopSettings({ desktopLyricsLocked: locked });
    get().pushToast(locked ? '桌面歌词已锁定（鼠标穿透）' : '桌面歌词已解锁（可自由拖动）', 'info');
  },

  toggleMiniCapsule: async () => {
    const open = await window.meloharbor.toggleMiniCapsule();
    set({ miniCapsuleOpen: open });
    await get().updateDesktopSettings({ miniCapsuleEnabled: open });
  },

  toggleTaskbarWidget: async (forceOpen) => {
    const next = forceOpen !== undefined ? forceOpen : !get().taskbarWidgetOpen;
    const open = await window.meloharbor.toggleTaskbarWidget(next);
    set({ taskbarWidgetOpen: open });
    await get().updateDesktopSettings({ taskbarWidgetEnabled: open });
    get().pushToast(open ? '已开启屏幕下方任务栏小部件' : '已关闭屏幕下方任务栏小部件', 'info');
  },

  translateCurrentTrackLyrics: async (options) => {
    const st = get();
    const track = st.currentTrack;
    if (!track || !st.lyrics || st.lyrics.lines.length === 0) {
      if (!options?.silent) {
        st.pushToast('当前曲目暂无可翻译的歌词', 'info');
      }
      return;
    }
    const targetTrackId = track.trackId;
    const targetEpoch = st.playbackEpoch;
    set({ translatingLyrics: true });
    try {
      const res = await window.meloharbor.lyricsTranslateTrack(targetTrackId, {
        force: options?.force,
      });
      if (get().playbackEpoch !== targetEpoch || get().currentTrack?.trackId !== targetTrackId) return;
      if (res.translated && res.lyrics) {
        // Preserve any real-audio vocal-onset `words` timestamps already aligned for this track
        const latestLyrics = get().lyrics;
        const mergedTranslatedLines = res.lyrics.lines.map((tLine, idx) => {
          const existing = latestLyrics?.lines[idx];
          if ((!tLine.words || tLine.words.length < 2) && existing && existing.text === tLine.text && existing.words && existing.words.length >= 2) {
            return { ...tLine, words: existing.words };
          }
          return tLine;
        });
        set({ lyrics: { ...res.lyrics, lines: mergedTranslatedLines } });
        if (!options?.silent) {
          get().pushToast(res.message || '已加载中文歌词翻译', 'success');
        }
      } else if (!options?.silent && res.message) {
        get().pushToast(res.message, 'info');
      }
    } catch {
      if (!options?.silent) {
        get().pushToast('在线翻译请求失败，请检查网络连接', 'warn');
      }
    } finally {
      if (get().playbackEpoch === targetEpoch && get().currentTrack?.trackId === targetTrackId) {
        set({ translatingLyrics: false });
      }
    }
  },

  toggleLyricTranslation: async () => {
    const st = get();
    const next = !st.settings.visual.showTranslation;
    await st.updateVisualSettings({ showTranslation: next });
    if (!next) {
      get().pushToast('已隐藏歌词翻译', 'info');
      return;
    }
    const curLyrics = get().lyrics;
    if (curLyrics && curLyrics.lines.length > 0) {
      const hasAny = curLyrics.lines.some((l) => Boolean(l.translation?.trim()));
      if (hasAny) {
        get().pushToast('已开启双语歌词翻译', 'success');
        // Silently backfill any remaining untranslated foreign / mixed lines
        void get().translateCurrentTrackLyrics({ silent: true });
      } else {
        get().pushToast('已开启歌词翻译，正在匹配中文译文…', 'info');
        await get().translateCurrentTrackLyrics({ silent: false });
      }
    } else {
      get().pushToast('已开启歌词翻译', 'info');
    }
  },

  setSleepTimer: async (mode, minutes) => {
    const state = await window.meloharbor.sleepTimerSet({ mode, minutes, fadeOutSec: 10 });
    set({ sleepTimer: state });
    if (mode === 'off') get().pushToast('已关闭睡眠定时', 'info');
    else if (mode === 'minutes') get().pushToast(`睡眠定时已设：${minutes} 分钟后 10 秒渐弱暂停`, 'success');
    else if (mode === 'end_of_track') get().pushToast('将在本曲播完后停止播放', 'success');
    else if (mode === 'end_of_album') get().pushToast('将在本张专辑播完后停止播放', 'success');
  },

  scanWallpaperEngine: async (customRoot) => {
    const res = await window.meloharbor.wallpaperEngineScan(customRoot);
    set({
      wallpaperEngineRoot: res.rootPath,
      wallpaperEngineItems: res.items,
    });
    if (res.rootPath && customRoot) {
      await get().updateDesktopSettings({ wallpaperEnginePath: res.rootPath });
    }
  },

  sampleAudioMetrics: () => {
    if (!audioEngine) {
      return { bass: 0, mid: 0, treble: 0, energy: 0, bins: new Uint8Array(1024) };
    }
    return audioEngine.sampleRealtimeMetrics();
  },

  // ---- Sprint 3 (T3.1 / T3.3): Dynamic Wallpaper Mode & Stage Gateway ----
  refreshWallpaperState: async () => {
    const [st, displays] = await Promise.all([
      window.meloharbor.wallpaperGetStatus().catch(() => null),
      window.meloharbor.wallpaperGetDisplays().catch(() => []),
    ]);
    set({
      wallpaperStatus: st,
      wallpaperDisplays: displays,
      wallpaperOccluded: Boolean(st?.occluded),
    });
  },

  toggleWallpaperMode: async (displayId) => {
    const cur = get().wallpaperStatus;
    if (cur?.active) {
      const next = await window.meloharbor.wallpaperDisable();
      set({ wallpaperStatus: next, wallpaperOccluded: false });
      get().pushToast('已退出动态歌词壁纸模式，恢复普通窗口', 'info');
      return;
    }
    const targetId = displayId !== undefined ? displayId : get().settings.desktop.wallpaper?.displayId ?? null;
    const next = await window.meloharbor.wallpaperEnable({ displayId: targetId });
    set({
      wallpaperStatus: next,
      wallpaperOccluded: Boolean(next.occluded),
      ...(next.active ? { page: 'stage', scenePanelOpen: false, mePanelOpen: false, queueOpen: false } : {}),
    });
    if (next.active) {
      get().pushToast('已挂载至 Windows 动态歌词壁纸层（Ctrl+Alt+W 或托盘右键随时退出）', 'success');
    } else if (next.lastError) {
      get().pushToast(next.lastError, 'warn');
    }
  },

  refreshStageGateway: async () => {
    const gw = await window.meloharbor.stageGatewayGetStatus().catch(() => null);
    if (gw) set({ stageGatewayStatus: gw });
  },

  configureStageGateway: async (patch) => {
    const gw = await window.meloharbor.stageGatewayConfigure(patch);
    const updatedSettings = await window.meloharbor.getSettings().catch(() => get().settings);
    set({ stageGatewayStatus: gw, settings: updatedSettings });
    if (gw.lastError) {
      get().pushToast(`Stage 网关异常：${gw.lastError}`, 'warn');
    } else if (gw.running) {
      get().pushToast(
        gw.allowLanRemote
          ? `Stage 开放网关已开启 LAN 手机遥控 (端口 ${gw.port})`
          : `Stage 开放网关已开启本机 OBS 模式 (127.0.0.1:${gw.port})`,
        'success'
      );
    } else {
      get().pushToast('Stage 开放网关已安全关闭', 'info');
    }
  },

  rotateStageGatewayCode: async () => {
    const gw = await window.meloharbor.stageGatewayRotateCode();
    set({ stageGatewayStatus: gw });
    get().pushToast(`已刷新 6 位动态配对码：${gw.pairingCode}`, 'info');
  },

  // ---- Sprint 4 (v2.0.0) Actions ----
  openSongNotesModal: (track) => {
    const target = track ?? get().currentTrack;
    set({ songNotesModalOpen: true, songNotesTargetTrack: target });
    if (target) {
      void get().refreshTrackNotes(target.trackId);
    }
  },

  closeSongNotesModal: () => set({ songNotesModalOpen: false }),

  setWrappedModalOpen: (open) => set({ wrappedModalOpen: open }),

  setBatchEnrichModalOpen: (open) => set({ batchEnrichModalOpen: open }),

  refreshTrackNotes: async (trackId) => {
    const tid = trackId ?? get().songNotesTargetTrack?.trackId ?? get().currentTrack?.trackId;
    if (!tid) {
      set({ currentTrackNotes: [] });
      return;
    }
    const notes = await window.meloharbor.notesList(tid).catch(() => []);
    set({ currentTrackNotes: notes });
  },

  refreshNavidromeStatus: async () => {
    const st = await window.meloharbor.navidromeGetStatus().catch(() => null);
    if (st) set({ navidromeStatus: st });
  },

  refreshSyncStatus: async () => {
    const st = await window.meloharbor.syncGetStatus().catch(() => null);
    if (st) set({ syncStatus: st });
  },

  refreshMeloMods: async () => {
    const res = await window.meloharbor.meloModList().catch(() => ({ safeMode: false, mods: [] }));
    // Sync dynamic stage modes into unified StageModeRegistry!
    for (const entry of listRegisteredStageModes()) {
      if (entry.isDynamic) {
        unregisterDynamicStageMode(entry.meta.id);
      }
    }
    if (!res.safeMode) {
      for (const mod of res.mods) {
        if (!mod.enabled) continue;
        // Only register genuine stage_theme Mods as dynamic 3D/cinema stage presets (never UI/Audio/Lyric v2 Mods!)
        const cats = mod.manifest.categories ?? [];
        const isStageThemeMod =
          mod.manifest.schemaVersion === 2
            ? cats.includes('stage_theme') || Boolean(mod.manifest.theme?.baseStageMode)
            : mod.manifest.kind !== 'feature_mod' ||
              Boolean(mod.manifest.capabilities?.includes('stage_theme'));
        if (!isStageThemeMod) continue;
        const baseModeId = mod.manifest.theme?.baseStageMode || mod.manifest.baseStageMode || 'nebula_vortex';
        const base = getStageModeEntry(baseModeId);
        const modTuning = mod.manifest.theme?.modeTuning ?? mod.manifest.modeTuning ?? {};
        const modAccent = mod.manifest.theme?.accentColor ?? mod.manifest.accentColor;
        registerDynamicStageMode({
          meta: {
            ...base.meta,
            id: mod.stageModeId as typeof base.meta.id,
            name: mod.manifest.name,
            sub: mod.manifest.description || `MeloMod · ${mod.manifest.author}`,
            category: base.meta.category,
            isNewInV15: true,
            defaultTuning: {
              ...base.meta.defaultTuning,
              ...modTuning,
            },
          },
          component: base.component,
          basePresetId: base.meta.id,
          accentOverride: modAccent,
        });
      }
    }
    set((s) => {
      const merged = mergeWithModLibrary(s.tracks, s.playlists, s.modImportedTracks, res.mods);
      return {
        meloMods: res.mods,
        meloModSafeMode: res.safeMode,
        tracks: merged.tracks,
        playlists: merged.playlists,
      };
    });
    const refreshedVipCfg = resolveVipCrossSourceModConfig(res.mods, res.safeMode);
    if (!refreshedVipCfg.active) {
      cancelPendingVipAutoPlay();
      if (get().pendingAutoSkip?.source === 'mod_no_match') {
        cancelPendingAutoSkip(false);
      }
      if (get().vipTrialPrompt?.open) {
        set({ vipTrialPrompt: null });
      }
    } else {
      if (!refreshedVipCfg.autoPlayHighSimilarity) {
        cancelPendingVipAutoPlay();
      }
      if (!refreshedVipCfg.autoSkipOnNoMatch && get().pendingAutoSkip?.source === 'mod_no_match') {
        cancelPendingAutoSkip(false);
      }
    }
  },

  setPendingModInspect: (inspected) => set({ pendingModInspect: inspected }),

  inspectAndPromptModFile: async (filePath) => {
    if (!window.meloharbor?.meloModInspect) {
      const res = await window.meloharbor.meloModImport(filePath);
      if (res.ok) {
        await get().refreshMeloMods();
        get().pushToast(`已导入 Mod「${res.mod?.manifest.name ?? '插件'}」`, 'success');
      } else if (res.error && res.error !== '已取消导入') {
        get().pushToast(res.error, 'warn');
      }
      return;
    }
    const inspected = await window.meloharbor.meloModInspect(filePath);
    if (!inspected.ok || !inspected.manifest) {
      if (inspected.error && inspected.error !== '已取消导入') {
        get().pushToast(inspected.error, 'warn');
      }
      return;
    }
    set({ pendingModInspect: inspected });
  },

  setModSearchPrefillKeyword: (keyword) => set({ modSearchPrefillKeyword: keyword }),
  setModSearchPrefill: (keyword, modId = '') =>
    set({
      modSearchPrefillKeyword: keyword,
      modSearchPrefillModId: modId,
    }),
  navigateToLibraryTab: (target) =>
    set({
      page: 'library',
      ...(target.tab === 'mod_sources'
        ? {
            modSearchPrefillKeyword: target.searchKeyword ?? '',
            modSearchPrefillModId: target.modId ?? '',
          }
        : {}),
      libraryNavigationTarget: {
        ...target,
        nonce: Date.now() + Math.random(),
      },
    }),
  clearLibraryNavigationTarget: () => set({ libraryNavigationTarget: null }),

  playExternalModStream: async ({
    modId,
    candidate,
    streamUrl,
    goToStage = false,
    preserveModQueue = false,
    preserveUnifiedQueue = false,
    queueItemId = null,
    startPositionSec = 0,
    isAutoSkip = false,
  }) => {
    cancelPendingAutoSkip(!isAutoSkip);
    cancelPendingVipAutoPlay();
    if (get().vipTrialPrompt) {
      set({ vipTrialPrompt: null });
    }
    if (!audioEngine) {
      get().pushToast('音频引擎尚未就绪，请稍后再试', 'warn');
      return false;
    }
    const normModId = (modId || 'external').trim() || 'external';
    const cleanUrl = (streamUrl || '').trim();
    const stBefore = get();
    const effectiveQueueItemId = preserveUnifiedQueue
      ? (queueItemId ?? stBefore.currentQueueItemId)
      : queueItemId;

    const disabledMod =
      normModId && normModId !== 'external'
        ? stBefore.meloMods.find((m) => m.id === normModId && !m.enabled)
        : undefined;
    if (disabledMod) {
      const failTrack = buildSyntheticModTrackFromCandidate(
        normModId,
        candidate,
        stBefore.modImportedTracks,
        stBefore.meloMods,
        null
      );
      const failEpoch = audioEngine.beginTrackSwitch(
        Math.max(get().playbackEpoch, audioEngine.getPlaybackEpoch()) + 1,
        0,
        failTrack.durationMs / 1000,
        false
      );
      audioEngine.pause(true);
      set({
        playbackEpoch: failEpoch,
        currentQueueItemId: effectiveQueueItemId,
        currentTrack: failTrack,
        playing: false,
        lyrics: null,
        activeLyricIndex: -1,
      });
      recomputePlannedNext({ forceReplan: true, triggerPreload: true });
      scheduleUnplayableAutoSkip(
        failTrack,
        `该曲目所属扩展 Mod「${disabledMod.manifest.name}」当前已禁用，请先在设置中重新启用后再播放`,
        failEpoch
      );
      return false;
    }
    const matchedMod = stBefore.meloMods.find((m) => m.id === normModId && m.enabled);
    const modPerms = matchedMod?.grantedPermissions ?? matchedMod?.manifest.permissions ?? [];
    const streamCheck = isAllowedModStreamUrl(cleanUrl, modPerms, matchedMod?.manifest.localBridgePorts);
    if (!streamCheck.allowed || !streamCheck.normalizedUrl) {
      const failTrack = buildSyntheticModTrackFromCandidate(
        normModId,
        candidate,
        stBefore.modImportedTracks,
        stBefore.meloMods,
        null
      );
      const failEpoch = audioEngine.beginTrackSwitch(
        Math.max(get().playbackEpoch, audioEngine.getPlaybackEpoch()) + 1,
        0,
        failTrack.durationMs / 1000,
        false
      );
      audioEngine.pause(true);
      set({
        playbackEpoch: failEpoch,
        currentQueueItemId: effectiveQueueItemId,
        currentTrack: failTrack,
        playing: false,
        lyrics: null,
        activeLyricIndex: -1,
      });
      recomputePlannedNext({ forceReplan: true, triggerPreload: true });
      scheduleUnplayableAutoSkip(
        failTrack,
        streamCheck.reason || '安全策略拦截：Mod 音源直链必须为合法 HTTPS 或经授权的本机回环代理地址',
        failEpoch
      );
      return false;
    }
    const safeStreamUrl = streamCheck.normalizedUrl;

    // Pause Hi-Fi mpv engine before playing Mod audio stream to prevent dual-audio overlap!
    if (stBefore.hifiStatus?.active && window.meloharbor?.hifiCommand) {
      try {
        const nextHifi = await window.meloharbor.hifiCommand('pause');
        set({ hifiStatus: nextHifi });
      } catch {
        // ignore
      }
    }

    const syntheticTrack = buildSyntheticModTrackFromCandidate(
      normModId,
      candidate,
      stBefore.modImportedTracks,
      stBefore.meloMods,
      safeStreamUrl
    );

    cancelPendingVocalAlignment();
    currentPlayedTrackId = null;
    currentPlayStartedAt = 0;

    const estDurSec = syntheticTrack.durationMs / 1000;
    const myEpoch = audioEngine.beginTrackSwitch(
      Math.max(get().playbackEpoch, audioEngine.getPlaybackEpoch()) + 1,
      0,
      estDurSec,
      false
    );
    const coverCheck = candidate.coverUrl
      ? isAllowedModStreamUrl(candidate.coverUrl, modPerms, matchedMod?.manifest.localBridgePorts)
      : { allowed: false };
    const rawCoverUrl = coverCheck.allowed && coverCheck.normalizedUrl ? coverCheck.normalizedUrl : null;
    const coverUrl =
      rawCoverUrl && get().capabilities.isAndroid && /^https?:\/\//i.test(rawCoverUrl)
        ? (await window.meloharbor.toLocalMediaUrl(rawCoverUrl).catch(() => rawCoverUrl)) || rawCoverUrl
        : rawCoverUrl;
    if (audioEngine.getPlaybackEpoch() !== myEpoch) return false;

    const nextModQueuePatch = preserveModQueue
      ? {}
      : {
          modPlaybackQueue: [{ modId: normModId, candidate }],
          modQueueIndex: 0,
        };

    // If caller invoked playExternalModStream directly without a unified queue, create a single-slot Mod-scoped queue
    let queuePatch: Partial<PlayerStoreState> = {
      currentQueueItemId: effectiveQueueItemId,
    };
    if (!preserveUnifiedQueue && !effectiveQueueItemId) {
      const slotId = nextModQueueSlotId(syntheticTrack.trackId);
      queuePatch = {
        queueEpoch: get().queueEpoch + 1,
        queueItems: [
          {
            queueItemId: slotId,
            trackId: syntheticTrack.trackId,
            position: 0,
            origin: 'manual',
            aiProposalId: null,
            track: syntheticTrack,
          },
        ],
        currentQueueItemId: slotId,
        playbackSource: { kind: 'mod_source', modId: normModId },
      };
    }

    set({
      playbackEpoch: myEpoch,
      ...queuePatch,
      currentMoodTheme: null,
      currentTrack: syntheticTrack,
      currentCoverUrl: coverUrl,
      lyrics: null,
      translatingLyrics: false,
      trackLyricOffsetMs: 0,
      activeLyricIndex: -1,
      isChorusActive: false,
      positionSec: 0,
      durationSec: estDurSec,
      playing: true,
      ...nextModQueuePatch,
      ...(goToStage ? { page: 'stage' as PageId } : {}),
    });
    recomputePlannedNext({ forceReplan: true, triggerPreload: false });

    // Immediately sync Desktop Lyrics / Mini Capsule / Taskbar Widget / SMTC for the incoming Mod track
    const afterSet = get();
    pushDesktopLyricAnchor(afterSet, 0);
    const initialMiniPayload = {
      title: syntheticTrack.title,
      artist: syntheticTrack.artist,
      coverUrl,
      playing: true,
      positionSec: 0,
      durationSec: estDurSec,
      currentLyric: syntheticTrack.artist,
    };
    if (afterSet.miniCapsuleOpen) window.meloharbor.broadcastMiniCapsule(initialMiniPayload);
    if (afterSet.taskbarWidgetOpen) window.meloharbor.broadcastTaskbarWidget(initialMiniPayload);
    lastSmtcTrackId = syntheticTrack.trackId;
    lastSmtcDurationSec = estDurSec;
    lastSmtcSyncedPosSec = 0;
    lastSmtcSyncedAt = Date.now();
    window.meloharbor.updateSmtc({
      title: syntheticTrack.title,
      artist: syntheticTrack.artist,
      album: syntheticTrack.album,
      coverPath: coverUrl,
      playing: true,
      positionSec: 0,
      durationSec: estDurSec,
    });

    // Broadcast track:changed to running Mods + resolve lyrics asynchronously (preferring owning Mod)
    void (async () => {
      try {
        getModRuntime().broadcastEvent('track:changed', {
          trackId: syntheticTrack.trackId,
          title: syntheticTrack.title,
          artist: syntheticTrack.artist,
          album: syntheticTrack.album,
          durationMs: syntheticTrack.durationMs,
        });
        const modLrc = await resolveModLyricsFallback(syntheticTrack);
        if (modLrc && get().playbackEpoch === myEpoch && get().currentTrack?.trackId === syntheticTrack.trackId) {
          const audibleSec = playbackClock.getAudibleTimeSec();
          const disc = computeDiscreteLyricState(
            modLrc,
            audibleSec,
            get().settings.visual.lyricOffsetMs
          );
          set({
            lyrics: modLrc,
            activeLyricIndex: disc.activeLyricIndex,
            isChorusActive: disc.isChorusActive,
          });
          pushDesktopLyricAnchor(get(), audibleSec);
        }
      } catch {
        // non-fatal
      }
    })();

    const resumePosSec = Number.isFinite(startPositionSec) && startPositionSec > 0.25 ? startPositionSec : 0;
    const canSelfHeal = Boolean(normModId && normModId !== 'external');

    const attemptLoad = async (urlToPlay: string, rethrowOnPlayError: boolean) => {
      let resolvedUrl = urlToPlay;
      if (
        get().capabilities.isAndroid &&
        /^https?:\/\//i.test(urlToPlay) &&
        !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(urlToPlay)
      ) {
        const proxied = await window.meloharbor
          .toLocalMediaUrl(`aurune-audio-proxy:${urlToPlay}`)
          .catch(() => urlToPlay);
        if (proxied) resolvedUrl = proxied;
      }
      return audioEngine!.loadAndPlay({
        track: syntheticTrack,
        url: resolvedUrl,
        startPositionSec: resumePosSec,
        autoPlay: true,
        acousticProfile: null,
        coverUrl,
        useCrossfade: false,
        expectedEpoch: myEpoch,
        rethrowOnPlayError,
      });
    };

    try {
      const engineEpoch = await attemptLoad(safeStreamUrl, canSelfHeal);
      if (get().playbackEpoch !== myEpoch || engineEpoch !== myEpoch) return false;
      consecutiveAutoSkipCount = 0;
      void preloadStandbyTrigger?.();
      get().pushToast(`正在播放 Mod 音源《${syntheticTrack.title}》`, 'success');
      return true;
    } catch (firstErr) {
      if (get().playbackEpoch !== myEpoch) return false;
      // Expired or post-restart stream URL self-healing: retry ONCE by re-resolving fresh URL via owning Mod
      if (canSelfHeal) {
        try {
          get().pushToast(`正在自动刷新《${syntheticTrack.title}》的 Mod 音源直链…`, 'info');
          const freshRaw = await getModRuntime().resolveSourceStream(normModId, candidate.id, candidate);
          if (freshRaw && get().playbackEpoch === myEpoch) {
            const freshCheck = isAllowedModStreamUrl(freshRaw, modPerms, matchedMod?.manifest.localBridgePorts);
            const isLoopbackFresh = Boolean(
              freshCheck.normalizedUrl && /^http:\/\/127\.0\.0\.1:\d+\//.test(freshCheck.normalizedUrl)
            );
            if (
              freshCheck.allowed &&
              freshCheck.normalizedUrl &&
              (freshCheck.normalizedUrl !== safeStreamUrl || isLoopbackFresh)
            ) {
              // Bust browser HTTP cache if retrying the exact same loopback proxy URL after bridge restart
              const retryPlayUrl =
                freshCheck.normalizedUrl === safeStreamUrl
                  ? `${freshCheck.normalizedUrl}${freshCheck.normalizedUrl.includes('?') ? '&' : '?'}_r=${Date.now()}`
                  : freshCheck.normalizedUrl;
              const retryEpoch = await attemptLoad(retryPlayUrl, true);
              if (get().playbackEpoch !== myEpoch || retryEpoch !== myEpoch) return false;
              consecutiveAutoSkipCount = 0;
              void preloadStandbyTrigger?.();
              set((s) => {
                let updatedImports = false;
                const nextImports = s.modImportedTracks.map((entry) => {
                  if (entry.candidate.id === candidate.id && (!entry.modId || entry.modId === normModId)) {
                    updatedImports = true;
                    return {
                      ...entry,
                      candidate: { ...entry.candidate, streamUrl: freshCheck.normalizedUrl! },
                    };
                  }
                  return entry;
                });
                if (updatedImports) {
                  savePersistedModImportedTracks(nextImports);
                }
                const merged = updatedImports
                  ? mergeWithModLibrary(s.tracks, s.playlists, nextImports, s.meloMods)
                  : null;
                return {
                  ...(merged
                    ? {
                        modImportedTracks: nextImports,
                        tracks: merged.tracks,
                        playlists: merged.playlists,
                      }
                    : {}),
                  currentTrack:
                    s.currentTrack?.trackId === syntheticTrack.trackId
                      ? { ...s.currentTrack, externalUrl: freshCheck.normalizedUrl! }
                      : s.currentTrack,
                };
              });
              get().pushToast(`直链已自动刷新并播放《${syntheticTrack.title}》`, 'success');
              return true;
            }
          }
        } catch {
          // fall through to failure auto-skip
        }
      }
      if (get().playbackEpoch !== myEpoch) return false;
      set({ playing: false });
      scheduleUnplayableAutoSkip(
        syntheticTrack,
        `Mod 音源《${syntheticTrack.title}》播放失败或暂无可用音源（${firstErr instanceof Error ? firstErr.message : String(firstErr)}）`,
        myEpoch
      );
      return false;
    }
  },

  playModTrackCandidate: async (modId, candidate, opts = {}) => {
    cancelPendingAutoSkip(!opts.isAutoSkip);
    const normModId = (modId || 'external').trim() || 'external';
    const st = get();

    let resolvedQueueItemId: string | null = opts.queueItemId ?? null;
    if (!opts.preserveUnifiedQueue && !opts.preserveModQueue) {
      // Rule 3: Searching & playing from a Mod audio source stays strictly inside that Mod's playlist!
      const built = buildModScopedQueueItems(
        normModId,
        candidate,
        st.modImportedTracks,
        st.meloMods
      );
      playHistoryStack = [];
      clearPendingBackendCurrentQueueItem();
      resolvedQueueItemId = built.startQueueItemId;
      set({
        queueEpoch: st.queueEpoch + 1,
        queueItems: built.items,
        playNextQueueIds: {},
        pinnedNextQueueIds: [],
        currentQueueItemId: built.startQueueItemId,
        playbackSource: {
          kind: 'mod_source',
          modId: normModId,
          ephemeralLeadingSlotId: built.ephemeralLeadingSlotId,
        },
        plannedNextTarget: null,
        modPlaybackQueue: built.modEntries,
        modQueueIndex: built.startModIndex,
        aiProposal: null,
      });
    } else if (!resolvedQueueItemId) {
      const targetTid = `mod:${normModId}:${candidate.id}`;
      const match = st.queueItems.find((q) => q.trackId === targetTid);
      resolvedQueueItemId = match?.queueItemId ?? st.currentQueueItemId;
    }

    let streamUrl: string | null =
      candidate.streamUrl &&
      (candidate.streamUrl.startsWith('https://') ||
        candidate.streamUrl.startsWith('http://127.0.0.1:') ||
        candidate.streamUrl.startsWith('http://localhost:'))
        ? candidate.streamUrl
        : null;
    if (!streamUrl && normModId && normModId !== 'external') {
      try {
        streamUrl = await getModRuntime().resolveSourceStream(normModId, candidate.id, candidate);
      } catch {
        streamUrl = null;
      }
    }
    if (!streamUrl) {
      const latestSt = get();
      const failedTrack = buildSyntheticModTrackFromCandidate(
        normModId,
        candidate,
        latestSt.modImportedTracks,
        latestSt.meloMods,
        null
      );
      cancelPendingVocalAlignment();
      audioEngine?.pause(true);
      const failEpoch = audioEngine
        ? audioEngine.beginTrackSwitch(
            Math.max(latestSt.playbackEpoch, audioEngine.getPlaybackEpoch()) + 1,
            0,
            failedTrack.durationMs / 1000,
            false
          )
        : latestSt.playbackEpoch + 1;
      set({
        playbackEpoch: failEpoch,
        currentQueueItemId: resolvedQueueItemId,
        currentTrack: failedTrack,
        playing: false,
        lyrics: null,
        activeLyricIndex: -1,
        positionSec: 0,
        durationSec: failedTrack.durationMs / 1000,
      });
      recomputePlannedNext({ forceReplan: true, triggerPreload: true });
      scheduleUnplayableAutoSkip(
        failedTrack,
        `未能解析《${candidate.title}》的可播放音频直链`,
        failEpoch
      );
      return false;
    }
    return get().playExternalModStream({
      modId: normModId,
      candidate,
      streamUrl,
      goToStage: opts.goToStage ?? false,
      preserveModQueue: true,
      preserveUnifiedQueue: true,
      queueItemId: resolvedQueueItemId,
      startPositionSec: opts.startPositionSec ?? 0,
      isAutoSkip: opts.isAutoSkip ?? false,
    });
  },

  playModQueue: async (modId, candidates, startIndex = 0) => {
    cancelPendingAutoSkip(true);
    const normModId = (modId || 'external').trim() || 'external';
    const clean = (candidates || []).filter((c) => Boolean(c && c.id && c.title)).slice(0, 100);
    if (clean.length === 0) return false;
    const idx = Math.max(0, Math.min(clean.length - 1, Math.floor(startIndex)));
    const st = get();
    const nowIso = new Date().toISOString();
    const items: QueueItem[] = clean.map((cand, pos) => {
      const tr = buildSyntheticModTrackFromCandidate(normModId, cand, st.modImportedTracks, st.meloMods);
      return {
        queueItemId: nextModQueueSlotId(tr.trackId),
        trackId: tr.trackId,
        position: pos,
        origin: 'manual',
        aiProposalId: null,
        track: tr,
      };
    });
    playHistoryStack = [];
    clearPendingBackendCurrentQueueItem();
    set({
      queueEpoch: st.queueEpoch + 1,
      queueItems: items,
      playNextQueueIds: {},
      pinnedNextQueueIds: [],
      currentQueueItemId: items[idx].queueItemId,
      playbackSource: { kind: 'mod_source', modId: normModId },
      plannedNextTarget: null,
      modPlaybackQueue: clean.map((c) => ({ modId: normModId, candidate: c })),
      modQueueIndex: idx,
      aiProposal: null,
    });
    return get().playModTrackCandidate(normModId, clean[idx], {
      preserveModQueue: true,
      preserveUnifiedQueue: true,
      queueItemId: items[idx].queueItemId,
    });
  },

  enqueueModTrack: (modId, candidate) => {
    if (!candidate?.id || !candidate?.title) return;
    const normModId = (modId || 'external').trim() || 'external';
    const st = get();
    const tr = buildSyntheticModTrackFromCandidate(normModId, candidate, st.modImportedTracks, st.meloMods);
    const slotId = nextModQueueSlotId(tr.trackId);
    const newSlot: QueueItem = {
      queueItemId: slotId,
      trackId: tr.trackId,
      position: 0,
      origin: 'manual',
      aiProposalId: null,
      track: tr,
    };
    set((s) => {
      const nextModQ = [...s.modPlaybackQueue];
      const modInsertAt = s.modQueueIndex >= 0 ? Math.min(nextModQ.length, s.modQueueIndex + 1) : nextModQ.length;
      nextModQ.splice(modInsertAt, 0, { modId: normModId, candidate });

      const curIdx = resolveCurrentQueueIndex(s.queueItems, s.currentQueueItemId, s.currentTrack);
      const insertAt = curIdx >= 0 ? curIdx + 1 : 0;
      const copy = [...s.queueItems];
      copy.splice(Math.min(copy.length, insertAt), 0, newSlot);
      const nextMap = { ...s.playNextQueueIds, [tr.trackId]: slotId };
      return {
        queueEpoch: s.queueEpoch + 1,
        queueItems: copy.map((q, idx) => ({ ...q, position: idx })),
        playNextQueueIds: nextMap,
        modPlaybackQueue: nextModQ.slice(0, 100),
      };
    });
    recomputePlannedNext({ forceReplan: true, triggerPreload: true });
    get().pushToast(`已将《${candidate.title}》添加到下一首播放`, 'success');
  },

  importExternalModTracks: async (playlistName, tracks, modId) => {
    const cleanName = (playlistName || 'Mod 导入歌单').trim().slice(0, 64);
    const list = Array.isArray(tracks) ? tracks.slice(0, 200) : [];
    if (list.length === 0) return { imported: 0 };

    const stNow = get();
    const nowIso = new Date().toISOString();
    const stagedExternal: ModImportedTrackEntry[] = [];

    // Always preserve each Mod track with its explicit Mod source origin so it joins
    // 全部歌曲 / 我喜欢的 / 歌单 while clearly distinguishable from built-in sources!
    for (const item of list) {
      if (!item || !item.title || !item.id) continue;
      const origin = resolveModTrackOrigin(modId, item, stNow.meloMods);
      stagedExternal.push({
        modId: origin.modId,
        playlistName: cleanName,
        isFavorite: item.favorite !== false,
        addedAt: nowIso,
        candidate: {
          ...item,
          modName: origin.modName,
          modBadge: origin.modBadge,
          sourceLabel: origin.sourceLabel,
        },
      });
    }

    if (stagedExternal.length > 0) {
      set((s) => {
        const seen = new Set(s.modImportedTracks.map((x) => `${x.playlistName}::${x.candidate.id}`));
        const next = [...s.modImportedTracks];
        for (const entry of stagedExternal) {
          const key = `${entry.playlistName}::${entry.candidate.id}`;
          if (!seen.has(key)) {
            seen.add(key);
            next.unshift(entry);
          } else {
            const idx = next.findIndex((x) => `${x.playlistName}::${x.candidate.id}` === key);
            if (idx >= 0) next[idx] = { ...next[idx], ...entry };
          }
        }
        const capped = next.slice(0, 200);
        savePersistedModImportedTracks(capped);
        const merged = mergeWithModLibrary(s.tracks, s.playlists, capped, s.meloMods);
        const curUpdated =
          s.currentTrack?.source === 'mod' &&
          stagedExternal.some((e) => `mod:${e.modId}:${e.candidate.id}` === s.currentTrack!.trackId && e.isFavorite !== false)
            ? { ...s.currentTrack, isFavorite: true }
            : s.currentTrack;
        return {
          modImportedTracks: capped,
          tracks: merged.tracks,
          playlists: merged.playlists,
          currentTrack: curUpdated,
        };
      });
    }

    const totalImported = stagedExternal.length;
    if (totalImported > 0) {
      get().pushToast(
        `已收藏 ${totalImported} 首 Mod 音源曲目至「我喜欢的」「全部歌曲」与歌单「${cleanName}」`,
        'success'
      );
    }
    return { imported: totalImported };
  },

  removeExternalModTrack: (playlistName, candidateId) => {
    set((s) => {
      const next = s.modImportedTracks.filter(
        (x) => !(x.playlistName === playlistName && x.candidate.id === candidateId)
      );
      savePersistedModImportedTracks(next);
      const merged = mergeWithModLibrary(s.tracks, s.playlists, next, s.meloMods);
      const survivingModIds = new Set(merged.tracks.filter((t) => t.source === 'mod').map((t) => t.trackId));
      const prunedQueue = s.queueItems
        .filter((q) => !q.trackId.startsWith('mod:') || survivingModIds.has(q.trackId))
        .map((q, idx) => ({ ...q, position: idx }));
      const queueChanged = prunedQueue.length !== s.queueItems.length;
      return {
        modImportedTracks: next,
        tracks: merged.tracks,
        playlists: merged.playlists,
        ...(queueChanged
          ? {
              queueEpoch: s.queueEpoch + 1,
              queueItems: prunedQueue,
              currentQueueItemId:
                s.currentQueueItemId && prunedQueue.some((q) => q.queueItemId === s.currentQueueItemId)
                  ? s.currentQueueItemId
                  : null,
            }
          : {}),
      };
    });
    recomputePlannedNext({ forceReplan: false, triggerPreload: false });
  },

  clearExternalModTracks: () => {
    savePersistedModImportedTracks([]);
    set((s) => {
      const merged = mergeWithModLibrary(s.tracks, s.playlists, [], s.meloMods);
      const prunedQueue = s.queueItems
        .filter((q) => !q.trackId.startsWith('mod:'))
        .map((q, idx) => ({ ...q, position: idx }));
      const queueChanged = prunedQueue.length !== s.queueItems.length;
      return {
        modImportedTracks: [],
        tracks: merged.tracks,
        playlists: merged.playlists,
        ...(queueChanged
          ? {
              queueEpoch: s.queueEpoch + 1,
              queueItems: prunedQueue,
              currentQueueItemId:
                s.currentQueueItemId && prunedQueue.some((q) => q.queueItemId === s.currentQueueItemId)
                  ? s.currentQueueItemId
                  : null,
            }
          : {}),
      };
    });
    recomputePlannedNext({ forceReplan: false, triggerPreload: false });
  },

  runProviderDiagnostics: async () => {
    const rep = await window.meloharbor.providerRunDiagnostics();
    set({ providerDiagnostics: rep });
    return rep;
  },

  markOnboardingSeen: async (key) => {
    const cur = get().settings.desktop.onboardingSeen ?? {};
    if (cur[key]) return;
    await get().updateDesktopSettings({
      onboardingSeen: { ...cur, [key]: true },
    });
  },

  resetOnboardingGuides: async () => {
    await get().updateDesktopSettings({
      onboardingSeen: {},
    });
    get().pushToast('已重置全部新手微引导，下次打开对应功能将重新提示', 'info');
  },

  // ---- MeloUpdater & User Profile (v2.2.0) ----
  setUpdateModalOpen: (open) => set({ updateModalOpen: open }),
  dismissUpdateBanner: () => set({ updateBannerDismissed: true }),

  refreshUpdaterState: async () => {
    const snap = await window.meloharbor.updaterGetState();
    set({ updaterState: snap });
  },

  checkForUpdates: async (options) => {
    set((s) => ({
      updateActionPending: 'checking',
      updaterState: s.updaterState ? { ...s.updaterState, status: 'checking', error: null } : s.updaterState,
    }));
    try {
      const snap = await window.meloharbor.updaterCheck(options);
      set({
        updaterState: snap,
        updateActionPending: null,
        updateBannerDismissed: snap.status === 'available' ? false : get().updateBannerDismissed,
      });
      if (options?.manual) {
        if (snap.status === 'available' || snap.status === 'ready_to_install') {
          set({ updateModalOpen: true });
        } else if (snap.status === 'up_to_date') {
          get().pushToast(`当前已是最新版本（${snap.currentDisplayVersion}）`, 'success');
        } else if (snap.status === 'error' && snap.error) {
          get().pushToast(snap.error, 'warn');
        }
      }
      return snap;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '检查更新失败，请稍后重试';
      set((s) => ({
        updateActionPending: null,
        updaterState: s.updaterState ? { ...s.updaterState, status: 'error', error: msg } : s.updaterState,
      }));
      if (options?.manual) {
        get().pushToast(msg, 'warn');
      }
      throw err;
    }
  },

  downloadUpdate: async () => {
    set({ updateActionPending: 'downloading' });
    try {
      const snap = await window.meloharbor.updaterDownload();
      set({ updaterState: snap, updateActionPending: null });
      if (snap.status === 'ready_to_install') {
        get().pushToast('更新包校验通过，点击「立即重启完成更新」即可升级', 'success');
      } else if (snap.status === 'error' && snap.error) {
        get().pushToast(snap.error, 'warn');
      }
    } catch (err) {
      set({ updateActionPending: null });
      get().pushToast(err instanceof Error ? err.message : '下载更新失败', 'warn');
    }
  },

  cancelUpdateDownload: async () => {
    const snap = await window.meloharbor.updaterCancelDownload();
    set({ updaterState: snap, updateActionPending: null });
    get().pushToast('已取消下载（已保留本地断点，下次可续传）', 'info');
  },

  installUpdateAndRestart: async () => {
    set({ updateActionPending: 'installing' });
    try {
      const res = await window.meloharbor.updaterInstallAndRestart();
      set({ updateActionPending: null });
      get().pushToast(res.message, res.started ? 'success' : 'info');
    } catch (err) {
      set({ updateActionPending: null });
      get().pushToast(err instanceof Error ? err.message : '启动安装程序失败', 'warn');
    }
  },

  skipAvailableUpdate: async () => {
    const ver = get().updaterState?.availableRelease?.version ?? null;
    const snap = await window.meloharbor.updaterSkipVersion(ver);
    set({ updaterState: snap, updateBannerDismissed: true });
    if (ver) get().pushToast(`已跳过版本 ${ver}`, 'info');
  },

  updateUpdaterSettings: async (patch) => {
    const updated = await window.meloharbor.updaterUpdateSettings(patch);
    set((s) => ({
      settings: {
        ...s.settings,
        desktop: {
          ...s.settings.desktop,
          updater: updated,
        },
      },
    }));
    await get().refreshUpdaterState();
  },

  updateUserProfile: async (patch) => {
    const profile = await window.meloharbor.profileUpdate(patch);
    set((s) => ({
      settings: {
        ...s.settings,
        profile,
      },
    }));
    get().pushToast('个人名片已保存', 'success');
  },

  saveUserAvatarDataUrl: async (dataUrl) => {
    const res = await window.meloharbor.profileSaveAvatarDataUrl(dataUrl);
    if (!res.ok) {
      get().pushToast(res.error || '头像保存失败', 'warn');
      return false;
    }
    set((s) => ({
      settings: {
        ...s.settings,
        profile: res.profile,
      },
      userAvatarUrl: res.avatarUrl,
    }));
    get().pushToast('头像已更新并安全托管至本地', 'success');
    return true;
  },

  clearUserAvatar: async () => {
    const res = await window.meloharbor.profileClearAvatar();
    set((s) => ({
      settings: {
        ...s.settings,
        profile: res.profile,
      },
      userAvatarUrl: null,
    }));
    get().pushToast('已恢复默认头像', 'info');
  },

  importProfileFromProvider: async (provider) => {
    const res = await window.meloharbor.profileImportFromProvider(provider);
    if (!res.ok) {
      get().pushToast(res.message, 'warn');
      return;
    }
    set((s) => ({
      settings: {
        ...s.settings,
        profile: res.profile,
      },
      userAvatarUrl: res.avatarUrl,
    }));
    get().pushToast(res.message, 'success');
  },

  closeVipTrialPrompt: () => {
    // Cancel any in-flight pre-flight request for the dismissed non-VIP track so it never hijacks current playback!
    pendingPlayRequestSeq += 1;
    cancelPendingAutoSkip(true);
    cancelPendingVipAutoPlay();
    set({ vipTrialPrompt: null, resolvingTrack: null });
  },

  suspendVipAlternativeAutoPlayTimer: () => {
    suspendPendingVipAutoPlayTimer();
  },

  cancelVipAlternativeAutoPlay: (reason = 'user_button') => {
    cancelPendingVipAutoPlay(reason);
  },

  triggerVipTrialAlternativePrompt: async (
    track,
    queueItemId,
    reason,
    trialUrl = null,
    pendingListPlay = null,
    options
  ) => {
    const st = get();
    const initialVipCfg = resolveVipCrossSourceModConfig(st.meloMods, st.meloModSafeMode);
    if (!initialVipCfg.active) {
      st.pushToast(reason || `当前账号暂无《${track.title}》的完整会员播放权限`, 'warn');
      return;
    }
    // Never leave a premature auto-skip countdown running while Mod alternative search is in flight!
    cancelPendingAutoSkip(false);
    cancelPendingVipAutoPlay();
    const myPromptSeq = ++vipPromptSeq;
    const providerLabel = PROVIDER_DISPLAY_LABEL[track.source] || track.source;
    const triggerKind: 'vip_trial' | 'unplayable' =
      options?.triggerKind ??
      (trialUrl || /会员|VIP|试听/i.test(reason || '') ? 'vip_trial' : 'unplayable');
    const resolvedReason =
      reason ||
      (triggerKind === 'unplayable'
        ? `《${track.title}》暂无版权或无可用音源，正在跨源检索替代曲目。`
        : `当前登录的 ${providerLabel} 账号非会员，本曲《${track.title}》仅支持试听片段。`);
    set({
      vipTrialPrompt: {
        open: true,
        promptSeq: myPromptSeq,
        triggerKind,
        track,
        queueItemId,
        sourceProviderName: providerLabel,
        reason: resolvedReason,
        trialUrl: trialUrl ?? null,
        loading: true,
        searchedSources: [],
        candidates: [],
        autoPlay: null,
        autoPlayCancelledReason: null,
        autoSkipCancelledReason: null,
        pendingListPlay,
      },
    });

    const maybeScheduleNoMatchSkip = (latestState: PlayerStoreState) => {
      const promptNow = latestState.vipTrialPrompt;
      if (
        !promptNow ||
        !promptNow.open ||
        promptNow.promptSeq !== myPromptSeq ||
        promptNow.track.trackId !== track.trackId
      ) {
        return;
      }
      const cfgNow = resolveVipCrossSourceModConfig(
        latestState.meloMods,
        latestState.meloModSafeMode
      );
      if (!cfgNow.active || !cfgNow.autoSkipOnNoMatch) {
        return;
      }
      const noMatchReason = `未找到相似度 ≥${cfgNow.autoPlayMinSimilarity}% 的可播替代曲目`;
      scheduleUnplayableAutoSkip(track, noMatchReason, options?.expectedEpoch, {
        delayMsOverride: cfgNow.autoSkipDelaySec * 1000,
        source: 'mod_no_match',
        minSimilarity: cfgNow.autoPlayMinSimilarity,
        anchorPromptSeq: myPromptSeq,
        anchorQueueItemId: promptNow.queueItemId || null,
        pendingListPlay: promptNow.pendingListPlay ?? null,
        silentToast: true,
      });
    };

    try {
      const res = await window.meloharbor.providerFindPlayableAlternatives(track.trackId);
      const latestBeforeSet = get();
      if (
        !latestBeforeSet.vipTrialPrompt ||
        !latestBeforeSet.vipTrialPrompt.open ||
        latestBeforeSet.vipTrialPrompt.promptSeq !== myPromptSeq ||
        latestBeforeSet.vipTrialPrompt.track.trackId !== track.trackId
      ) {
        return;
      }

      const latestVipCfg = resolveVipCrossSourceModConfig(
        latestBeforeSet.meloMods,
        latestBeforeSet.meloModSafeMode
      );
      const autoPlayCandidate =
        latestVipCfg.active && latestVipCfg.autoPlayHighSimilarity
          ? selectAutoPlayAlternativeCandidate(res.candidates, {
              minSimilarity: latestVipCfg.autoPlayMinSimilarity,
              preferLocalLossless: latestVipCfg.preferLocalLossless,
            })
          : null;

      let autoPlayPayload: NonNullable<PlayerStoreState['vipTrialPrompt']>['autoPlay'] = null;
      if (autoPlayCandidate) {
        // High-similarity (>=95%) full playable match found: supersede unattended auto-skip
        // so we play THIS song's best matching alternative after 5s of no operation instead of skipping!
        cancelPendingAutoSkip(false);
        cancelPendingVipAutoPlay();
        const delayMs = latestVipCfg.autoPlayDelaySec * 1000;
        const myAutoPlayToken = ++vipAutoPlayToken;
        autoPlayPayload = {
          candidate: autoPlayCandidate,
          expiresAtMs: Date.now() + delayMs,
          delayMs,
          minSimilarity: latestVipCfg.autoPlayMinSimilarity,
        };
        vipAutoPlayTimer = setTimeout(() => {
          vipAutoPlayTimer = null;
          if (vipAutoPlayToken !== myAutoPlayToken) return;
          const latest = get();
          const promptNow = latest.vipTrialPrompt;
          if (
            !promptNow ||
            !promptNow.open ||
            promptNow.promptSeq !== myPromptSeq ||
            promptNow.track.trackId !== track.trackId ||
            promptNow.autoPlay?.candidate.track.trackId !== autoPlayCandidate.track.trackId
          ) {
            return;
          }
          const cfgNow = resolveVipCrossSourceModConfig(latest.meloMods, latest.meloModSafeMode);
          if (!cfgNow.active || !cfgNow.autoPlayHighSimilarity) {
            cancelPendingVipAutoPlay();
            return;
          }
          void latest.playAlternativeTrack(autoPlayCandidate, { triggeredByAutoPlay: true });
        }, delayMs);
      }

      set((s) => {
        if (
          !s.vipTrialPrompt ||
          s.vipTrialPrompt.promptSeq !== myPromptSeq ||
          s.vipTrialPrompt.track.trackId !== track.trackId
        ) {
          return s;
        }
        return {
          vipTrialPrompt: {
            ...s.vipTrialPrompt,
            sourceProviderName: res.sourceProviderName || s.vipTrialPrompt.sourceProviderName,
            loading: false,
            searchedSources: res.searchedSources,
            candidates: res.candidates,
            autoPlay: autoPlayPayload,
            autoPlayCancelledReason: null,
            autoSkipCancelledReason: null,
          },
        };
      });

      // No >=95% match found -> wait autoSkipDelaySec (default 5s) idle then auto-play next track!
      if (!autoPlayCandidate) {
        maybeScheduleNoMatchSkip(get());
      }
    } catch {
      set((s) => {
        if (
          !s.vipTrialPrompt ||
          s.vipTrialPrompt.promptSeq !== myPromptSeq ||
          s.vipTrialPrompt.track.trackId !== track.trackId
        ) {
          return s;
        }
        return {
          vipTrialPrompt: {
            ...s.vipTrialPrompt,
            loading: false,
            autoPlay: null,
            autoSkipCancelledReason: null,
          },
        };
      });
      maybeScheduleNoMatchSkip(get());
    }
  },

  continuePlayingTrialPreview: async () => {
    const prompt = get().vipTrialPrompt;
    if (!prompt) return;
    const myReqSeq = ++pendingPlayRequestSeq;
    cancelPendingAutoSkip(true);
    cancelPendingVipAutoPlay();
    set({ vipTrialPrompt: null, resolvingTrack: null });
    if (prompt.pendingListPlay) {
      const { trackIds, startTrackId, origin, goToStage, playbackSource } = prompt.pendingListPlay;
      const nativeTrackIds = trackIds.filter((id) => !id.startsWith('mod:'));
      if (nativeTrackIds.length === 0) return;
      const snap = await window.meloharbor.queueSetTracks(nativeTrackIds, startTrackId, origin);
      if (pendingPlayRequestSeq !== myReqSeq) return;
      set({
        queueEpoch: snap.queueEpoch,
        queueItems: snap.items,
        playNextQueueIds: {},
        pinnedNextQueueIds: [],
        currentQueueItemId: snap.currentQueueItemId,
        playbackSource: playbackSource ?? { kind: 'unified' },
        plannedNextTarget: null,
        aiProposal: null,
      });
      const targetItem =
        snap.items.find((i) => i.queueItemId === snap.currentQueueItemId) ??
        snap.items.find((i) => i.trackId === startTrackId) ??
        snap.items[0];
      if (targetItem) {
        const started = await get().playQueueItem(targetItem.queueItemId, true, 0, { allowTrialPreview: true });
        if (started && goToStage) set({ page: 'stage' });
      }
      return;
    }
    if (prompt.queueItemId) {
      await get().playQueueItem(prompt.queueItemId, true, 0, { allowTrialPreview: true });
    }
  },

  playAlternativeTrack: async (candidate, options) => {
    const myReqSeq = ++pendingPlayRequestSeq;
    const promptSnap = get().vipTrialPrompt;
    activeAlternativeTrackId = candidate.track.trackId;
    cancelPendingAutoSkip(true);
    cancelPendingVipAutoPlay();
    set({ vipTrialPrompt: null, resolvingTrack: null });
    await get().refreshLibrary();
    if (pendingPlayRequestSeq !== myReqSeq) return;
    const st = get();
    const isAutoAdvance = Boolean(options?.triggeredByAutoPlay);
    let started = true;

    if (promptSnap?.pendingListPlay && promptSnap.pendingListPlay.trackIds.length > 0) {
      const { trackIds, startTrackId, origin, goToStage, playbackSource, trackHints } = promptSnap.pendingListPlay;
      const altId = candidate.track.trackId;
      const nextList = trackIds.map((id) => (id === startTrackId ? altId : id));
      if (!nextList.includes(altId)) nextList.unshift(altId);
      const mergedHints = trackHints && trackHints.length > 0 ? [candidate.track, ...trackHints] : [candidate.track];
      await get().playTrackFromList(nextList, altId, origin, goToStage, mergedHints, {
        playbackSource,
        isAutoAdvance,
        skipUnplayableTakeover: true,
      });
      started = get().currentTrack?.trackId === altId;
    } else if (st.queueItems.length > 0) {
      // Preserve the user's existing playlist queue (including any interleaved Mod tracks!):
      // anchor the backend cursor to the failed track's queue slot BEFORE inserting 'next',
      // so the alternative plays right AFTER the failed slot (never re-triggering the broken song next!).
      const anchorQueueItemId =
        (promptSnap?.queueItemId &&
        st.queueItems.some((q) => q.queueItemId === promptSnap.queueItemId)
          ? promptSnap.queueItemId
          : st.currentQueueItemId) ?? null;
      if (anchorQueueItemId && !anchorQueueItemId.startsWith('modq_')) {
        await window.meloharbor.queueSetCurrent(anchorQueueItemId).catch(() => {});
        if (pendingPlayRequestSeq !== myReqSeq) return;
      }
      const prevIds = new Set(get().queueItems.map((q) => q.queueItemId));
      const snap = await window.meloharbor.queueEnqueue([candidate.track.trackId], 'next', 'manual');
      if (pendingPlayRequestSeq !== myReqSeq) return;
      const inserted =
        snap.items.find((q) => !prevIds.has(q.queueItemId) && q.trackId === candidate.track.trackId) ??
        snap.items.find((q) => q.trackId === candidate.track.trackId);
      const latestQueue = get().queueItems;
      const hasModInQueue = latestQueue.some((q) => q.trackId.startsWith('mod:'));
      if (hasModInQueue && inserted) {
        suppressedBackendQueueEpoch = snap.queueEpoch;
        const curIdx = latestQueue.findIndex((q) => q.queueItemId === anchorQueueItemId);
        const insertAt = curIdx >= 0 ? curIdx + 1 : 0;
        const merged = [
          ...latestQueue.slice(0, insertAt),
          { ...inserted, track: inserted.track ?? candidate.track },
          ...latestQueue.slice(insertAt),
        ].map((item, idx) => ({ ...item, position: idx }));
        set({
          queueEpoch: snap.queueEpoch,
          queueItems: merged,
          aiProposal: null,
        });
      } else {
        set({
          queueEpoch: snap.queueEpoch,
          queueItems: snap.items,
          currentQueueItemId: snap.currentQueueItemId,
          aiProposal: null,
        });
      }
      if (inserted) {
        started = await get().playQueueItem(inserted.queueItemId, true, 0, {
          isAutoAdvance,
          skipUnplayableTakeover: true,
        });
      } else {
        await get().playTrackFromList(
          [candidate.track.trackId],
          candidate.track.trackId,
          'manual',
          false,
          [candidate.track],
          { isAutoAdvance, skipUnplayableTakeover: true }
        );
        started = get().currentTrack?.trackId === candidate.track.trackId;
      }
    } else {
      await get().playTrackFromList(
        [candidate.track.trackId],
        candidate.track.trackId,
        'manual',
        false,
        [candidate.track],
        { isAutoAdvance, skipUnplayableTakeover: true }
      );
      started = get().currentTrack?.trackId === candidate.track.trackId;
    }
    if (!started) return;
    get().pushToast(
      options?.triggeredByAutoPlay
        ? `已自动切换至最高匹配版本（${candidate.matchScore}%）：${candidate.track.title}（${candidate.providerName} · ${candidate.badgeText}）`
        : `已一键切换播放：${candidate.track.title}（${candidate.providerName} · ${candidate.badgeText}）`,
      'success'
    );
  },

  webSetGatewayUrl: async (url) => {
    const clean = url.trim().replace(/\/+$/, '');
    try {
      window.localStorage.setItem('aurune_web_gateway_url', clean);
    } catch {
      // ignore storage quota errors
    }
    if (window.meloharbor.webSetGatewayUrl) {
      const caps = await window.meloharbor.webSetGatewayUrl(clean);
      set({ capabilities: caps });
      await get().refreshAccounts();
      get().pushToast(
        clean ? `已连接伴生网关：${clean}` : '已切换回纯静态 PWA 模式（零服务端依赖）',
        'success'
      );
    }
  },

  webRestoreFolderPermissions: async () => {
    if (!window.meloharbor.webRestoreFolderPermissions) return;
    const res = await window.meloharbor.webRestoreFolderPermissions();
    const pending = window.meloharbor.webGetPendingFolderCount
      ? await window.meloharbor.webGetPendingFolderCount()
      : 0;
    set({ webPendingFolderCount: pending });
    await get().refreshLibrary();
    get().pushToast(
      res.restored > 0
        ? `已恢复 ${res.restored} 个本地音乐目录授权，零复制直读已就绪`
        : '所有本地目录授权均已生效或已跳过',
      res.restored > 0 ? 'success' : 'info'
    );
  },
  };
});
