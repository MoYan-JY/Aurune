// SPDX-License-Identifier: GPL-3.0-only

import { create } from 'zustand';
import { isInstrumentalLyrics } from '../lyrics/instrumental';
import type {
  AcousticProfile,
  AiProposal,
  AppSettings,
  AudioAnalysisRuntimeStatus,
  BatchEnrichProgress,
  DisplayTopologyInfo,
  HiFiRuntimeStatus,
  HostCapabilities,
  InstallLocationNotice,
  ListeningLogSummary,
  LocalWeatherInfo,
  MacMenuBarLyricsMode,
  MasterFxPresetId,
  MeloModItem,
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
  BUILTIN_STAGE_MODE_IDS,
  DEFAULT_APP_SETTINGS,
  DEFAULT_MASTER_FX_SETTINGS,
  analyzeTrackRhythmAndEmotion,
  buildMasterFxFromPreset,
  hasActiveMeloModCapability,
} from '@meloharbor/shared';
import { AudioCraftEngine, type RealtimeAudioMetrics } from '../audio/AudioCraftEngine';
import { beatClockPublisher, playbackClock } from '../audio/playbackClock';
import { SOUNDSCAPE_RECIPES } from '../audio/SoundscapeMixer';
import {
  getStageModeEntry,
  listRegisteredStageModes,
  registerDynamicStageMode,
  unregisterDynamicStageMode,
} from '../stage/registry';

export type PageId = 'home' | 'library' | 'stage';
export type MeCenterTabId = 'profile' | 'theme' | 'audio' | 'system';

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
  };
  capabilities: HostCapabilities;
  webPendingFolderCount: number;

  // Core data
  tracks: Track[];
  playlists: Playlist[];
  deletedTracks: Track[];
  deletedPlaylists: Playlist[];
  queueItems: QueueItem[];
  playNextQueueIds: Record<string, string>; // trackId -> queueItemId for Play Next add/cancel toggle
  currentQueueItemId: string | null;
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
  trackLyricOffsetMs: number;
  activeLyricIndex: number;
  isChorusActive: boolean;
  recentTracks: Track[];
  listeningSummary: ListeningLogSummary | null;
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
    track: Track;
    queueItemId: string;
    sourceProviderName: string;
    reason: string;
    trialUrl: string | null;
    loading: boolean;
    searchedSources: string[];
    candidates: PlayableAlternativeCandidate[];
    pendingListPlay?: {
      trackIds: string[];
      startTrackId: string;
      origin: QueueOrigin;
      goToStage: boolean;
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
  refreshTrackMoodTheme: (force?: boolean) => Promise<void>;
  setActiveVideoElementRef: (el: HTMLVideoElement | null) => void;
  pushToast: (message: string, tone?: ToastNotice['tone']) => void;
  dismissToast: (id: string) => void;

  // Settings & Visual
  updateVisualSettings: (patch: Partial<AppSettings['visual']>) => Promise<void>;
  updateAudioSettings: (patch: Partial<AppSettings['audio']>) => Promise<void>;
  updateDesktopSettings: (patch: Partial<AppSettings['desktop']>) => Promise<void>;
  pickBackgroundImage: () => Promise<void>;
  pickCurrentTrackCover: () => Promise<void>;
  bumpBackdropToken: () => number;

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
  playTrackFromList: (trackIds: string[], startTrackId: string, origin?: QueueOrigin, goToStage?: boolean) => Promise<void>;
  enqueuePlayNext: (trackId: string, title?: string) => Promise<void>;
  playQueueItem: (
    queueItemId: string,
    autoPlay?: boolean,
    startSec?: number,
    options?: {
      allowTrialPreview?: boolean;
      preResolved?: ResolvedPlayableStream;
    }
  ) => Promise<boolean>;
  togglePlay: () => Promise<void>;
  stepTrack: (delta: -1 | 1) => Promise<void>;
  seekTo: (sec: number) => void;
  replayCurrentLine: () => void;
  toggleAbLoopPoint: () => void;
  clearAbLoop: () => void;
  clearQueue: () => Promise<void>;
  removeQueueItem: (queueItemId: string) => Promise<void>;
  reorderQueue: (fromIdx: number, toIdx: number) => Promise<void>;
  toggleFavorite: (trackId: string) => Promise<void>;

  // Providers (M3)
  loginProvider: (provider: ProviderId) => Promise<void>;
  syncProviderPlaylists: (provider: ProviderId) => Promise<void>;
  syncAllProviders: () => Promise<void>;
  logoutProvider: (provider: ProviderId) => Promise<void>;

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
  continuePlayingTrialPreview: () => Promise<void>;
  playAlternativeTrack: (candidate: PlayableAlternativeCandidate) => Promise<void>;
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
    } | null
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

function computeDiscreteLyricState(
  lyrics: ParsedLyrics | null,
  timeSec: number,
  totalOffsetMs: number
): { activeLyricIndex: number; isChorusActive: boolean } {
  if (!lyrics || lyrics.lines.length === 0) {
    return { activeLyricIndex: -1, isChorusActive: false };
  }
  const tMs = timeSec * 1000 - (lyrics.offsetMs + totalOffsetMs);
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

function getLyricLineAt(lyrics: ParsedLyrics | null, timeSec: number, offsetMs: number): {
  current: string;
  next: string;
  translation: string;
} {
  if (!lyrics || lyrics.lines.length === 0) {
    return { current: '', next: '', translation: '' };
  }
  const { activeLyricIndex: idx } = computeDiscreteLyricState(lyrics, timeSec, offsetMs);
  if (idx < 0) {
    return { current: '', next: lyrics.lines[0]?.text ?? '', translation: '' };
  }
  return {
    current: lyrics.lines[idx].text,
    next: lyrics.lines[idx + 1]?.text ?? '',
    translation: lyrics.lines[idx].translation ?? '',
  };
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

export const usePlayerStore = create<PlayerStoreState>((set, get) => ({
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
  },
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
  currentQueueItemId: null,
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
  trackLyricOffsetMs: 0,
  activeLyricIndex: -1,
  isChorusActive: false,
  recentTracks: [],
  listeningSummary: null,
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
          status.lastError || '未探测到本机 mpv.exe，继续使用内置 WebAudio 音频引擎',
          'warn'
        );
        return;
      }
      await st.updateAudioSettings({ hifi: { ...curHiFi, enabled: true } });
      audioEngine?.pause();
      if (st.currentTrack) {
        const nextSt = await window.meloharbor.hifiLoadAndPlay(
          st.currentTrack.trackId,
          playbackClock.getTimeSec()
        );
        set({ hifiStatus: nextSt, playing: nextSt.active });
      }
      st.pushToast('已开启 Hi-Fi WASAPI 独占直通（WebAudio EQ / 分轨 / 声景已自动旁路）', 'success');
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
      const disc = computeDiscreteLyricState(
        st.lyrics,
        playbackClock.getTimeSec(),
        st.settings.visual.lyricOffsetMs + nextTrackOffset
      );
      set({
        trackLyricOffsetMs: nextTrackOffset,
        activeLyricIndex: disc.activeLyricIndex,
        isChorusActive: disc.isChorusActive,
      });
      try {
        await window.meloharbor.lyricsSaveTrackPrefs(st.currentTrack.trackId, {
          offsetMs: nextTrackOffset,
        });
      } catch {
        // non-fatal
      }
      st.pushToast(
        `《${st.currentTrack.title}》单曲歌词偏移：${nextTrackOffset >= 0 ? '+' : ''}${(nextTrackOffset / 1000).toFixed(1)}s`,
        'info'
      );
      return;
    }
    const nextGlobal = Math.max(-15000, Math.min(15000, st.settings.visual.lyricOffsetMs + deltaMs));
    await st.updateVisualSettings({ lyricOffsetMs: nextGlobal });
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
      const next = computeDiscreteLyricState(st.lyrics, snap.positionSec, totalOffset);
      if (next.activeLyricIndex !== st.activeLyricIndex || next.isChorusActive !== st.isChorusActive) {
        set({
          activeLyricIndex: next.activeLyricIndex,
          isChorusActive: next.isChorusActive,
        });
        audioEngine?.setChorusEnergy(next.isChorusActive ? 0.9 : 0.14);
      }
    });

    audioEngine = new AudioCraftEngine(settings.audio, {
      onTimeUpdate: (pos, dur) => {
        const state = get();
        set({ positionSec: pos, durationSec: dur });

        // Broadcast to standalone Desktop Lyrics & Mini Capsule overlays
        const totalOffset = state.settings.visual.lyricOffsetMs + state.trackLyricOffsetMs;
        const instrumentalNow = isInstrumentalLyrics(state.lyrics);
        const lrcLine = instrumentalNow
          ? { current: '', next: '', translation: '' }
          : getLyricLineAt(state.lyrics, pos, totalOffset);
        if (state.desktopLyricsOpen && state.currentTrack) {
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
          });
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

        // Cooperative Sleep Timer: end_of_track / end_of_album
        if (st.sleepTimer.active && st.sleepTimer.mode === 'end_of_track') {
          await window.meloharbor.sleepTimerSet({ mode: 'off' });
          set({ playing: false });
          st.pushToast('本曲已播完，睡眠定时已轻柔停止播放', 'info');
          return;
        }

        const mode = st.settings.audio.playMode;
        if (mode === 'repeat_one' && st.currentQueueItemId) {
          await st.playQueueItem(st.currentQueueItemId, true, 0);
          return;
        }

        const idx = st.queueItems.findIndex((q) => q.queueItemId === st.currentQueueItemId);
        if (idx < 0) return;

        // Sleep Timer: end_of_album checks if next track changes album
        if (st.sleepTimer.active && st.sleepTimer.mode === 'end_of_album') {
          const nextItem = st.queueItems[idx + 1];
          if (!nextItem || nextItem.track?.album !== st.currentTrack?.album) {
            await window.meloharbor.sleepTimerSet({ mode: 'off' });
            set({ playing: false });
            st.pushToast('本张专辑已播完，睡眠定时已停止播放', 'info');
            return;
          }
        }

        if (mode === 'shuffle' && st.queueItems.length > 1) {
          let rand = idx;
          while (rand === idx) rand = Math.floor(Math.random() * st.queueItems.length);
          await st.playQueueItem(st.queueItems[rand].queueItemId, true, 0);
          return;
        }

        if (idx + 1 < st.queueItems.length) {
          await st.playQueueItem(st.queueItems[idx + 1].queueItemId, true, 0);
        } else if (mode === 'repeat_all' && st.queueItems.length > 0) {
          await st.playQueueItem(st.queueItems[0].queueItemId, true, 0);
        } else {
          set({ playing: false });
        }
      },
      onGaplessAdvanced: async (nextTrack) => {
        const st = get();
        const matchingItem = st.queueItems.find((q) => q.trackId === nextTrack.trackId);
        if (matchingItem) {
          await window.meloharbor.queueSetCurrent(matchingItem.queueItemId);
          const lrc = await window.meloharbor.lyricsLoadForTrack(nextTrack.trackId);
          let trackWithCover = nextTrack;
          if (!trackWithCover.coverCacheKey || /^https?:\/\//i.test(trackWithCover.coverCacheKey)) {
            try {
              const ensured = await window.meloharbor.libraryEnsureTrackCover(trackWithCover.trackId);
              if (ensured?.coverCacheKey) trackWithCover = ensured;
            } catch {
              // Non-fatal fallback
            }
          }
          const coverUrl = trackWithCover.coverCacheKey
            ? await window.meloharbor.toLocalMediaUrl(trackWithCover.coverCacheKey)
            : null;
          const acoustic = await window.meloharbor.libraryGetAcousticProfile(nextTrack.trackId);
          const nextGrid = await window.meloharbor.analysisGetBeatGrid(nextTrack.trackId).catch(() => null);
          const nextVerdict = analyzeTrackRhythmAndEmotion({
            track: trackWithCover,
            lyrics: lrc,
            acoustic,
            beatGrid: nextGrid,
            isChorus: false,
            playing: true,
          });
          beatClockPublisher.setBeatGrid(nextGrid);
          set({
            currentQueueItemId: matchingItem.queueItemId,
            currentTrack: trackWithCover,
            currentCoverUrl: coverUrl,
            currentAcoustic: acoustic,
            currentBeatGrid: nextGrid,
            currentRhythmVerdict: nextVerdict,
            lyrics: lrc,
            playbackEpoch: audioEngine?.getPlaybackEpoch() ?? st.playbackEpoch + 1,
          });
          currentPlayedTrackId = nextTrack.trackId;
          currentPlayStartedAt = Date.now();
          if (get().settings.visual.showTranslation && lrc && lrc.lines.length > 0) {
            void get().translateCurrentTrackLyrics({ silent: true });
          }
          void preloadStandbyTrack();
        }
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
        get().pushToast(msg, 'warn');
        set({ playing: false });
      },
      onPreviewStateChange: (active, track, remainingSec) => {
        set({
          aiPreviewActive: active,
          aiPreviewTrack: track,
          aiPreviewRemainingSec: remainingSec,
        });
      },
    });

    audioEngine.bindMediaSessionActions({
      onPlay: () => void get().togglePlay(),
      onPause: () => void get().togglePlay(),
      onPrev: () => void get().stepTrack(-1),
      onNext: () => void get().stepTrack(1),
      onSeek: (sec) => get().seekTo(sec),
    });

    const preloadStandbyTrack = async () => {
      const st = get();
      if (!audioEngine || st.queueItems.length < 2) return;
      const idx = st.queueItems.findIndex((i) => i.queueItemId === st.currentQueueItemId);
      const nextItem = idx >= 0 ? st.queueItems[idx + 1] : null;
      if (!nextItem?.track || nextItem.track.source !== 'local' || !nextItem.track.filePath) {
        audioEngine.preloadNextTrack(null, null, null, null);
        return;
      }
      const [nextUrl, nextAcoustic, cachedGrid] = await Promise.all([
        window.meloharbor.toLocalMediaUrl(nextItem.track.filePath),
        window.meloharbor.libraryGetAcousticProfile(nextItem.track.trackId),
        window.meloharbor.analysisGetBeatGrid(nextItem.track.trackId).catch(() => null),
      ]);
      audioEngine.preloadNextTrack(nextItem.track, nextUrl, nextAcoustic, cachedGrid);
      // If AutoMix 2.0 is active and next track isn't analyzed yet, preemptively schedule with 'transition' priority!
      if (!cachedGrid && st.settings.audio.autoMixEnabled) {
        const remainingMs = Math.max(4000, (st.durationSec - st.positionSec) * 1000);
        void window.meloharbor
          .analysisRequestTrack(nextItem.track.trackId, {
            priority: 'transition',
            playbackEpoch: st.playbackEpoch,
            deadlineMs: Date.now() + remainingMs,
          })
          .then((grid) => {
            if (grid && audioEngine) {
              audioEngine.preloadNextTrack(nextItem.track!, nextUrl, nextAcoustic, grid);
            }
          })
          .catch(() => {});
      }
    };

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

    set({
      ready: true,
      settings,
      builtinAssets: boot.builtinAssets,
      gpuInfo: boot.gpuInfo,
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
    }

    await Promise.all([
      get().refreshLibrary(),
      get().refreshQueue(),
      get().refreshAccounts(),
      get().refreshNavidromeStatus(),
      get().refreshSyncStatus(),
      get().refreshMeloMods(),
    ]);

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

    // Android native lifecycle visibility bridge (MainActivity onPause/onResume -> MobileQualityGovernor):
    // 100% suspends WebGL2 3D rendering in background so background audio never stutters!
    window.meloharbor.onEvent('android:health', (p) => {
      const snap = p as { suspended?: boolean; visibility?: string } | null;
      if (!snap) return;
      const bg = Boolean(snap.suspended || snap.visibility === 'background');
      if (get().windowMinimized !== bg) {
        set({ windowMinimized: bg });
      }
    });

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

    // Throttled live Stage state publisher (zero work when Stage Gateway is stopped)
    setInterval(() => {
      const st = get();
      const gw = st.stageGatewayStatus;
      if (!gw?.running || (gw.obsClientCount === 0 && gw.remoteClientCount === 0)) return;
      const tSec = playbackClock.getTimeSec();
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
      set({
        queueEpoch: q.queueEpoch,
        queueItems: q.items,
        currentQueueItemId: q.currentQueueItemId,
      });
      void preloadStandbyTrack();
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
      }
    });

    window.meloharbor.onEvent('hifi:status', (p) => {
      set({ hifiStatus: p as HiFiRuntimeStatus });
    });

    window.meloharbor.onEvent('hifi:clock', (p) => {
      const ev = p as { positionSec: number; durationSec: number; playing: boolean };
      if (!get().settings.audio.hifi?.enabled) return;
      playbackClock.update(ev.positionSec, ev.durationSec, ev.playing);
      set({
        positionSec: ev.positionSec,
        durationSec: ev.durationSec,
        playing: ev.playing,
      });
    });

    window.meloharbor.onEvent('hifi:ended', () => {
      if (get().settings.audio.hifi?.enabled) {
        void get().stepTrack(1);
      }
    });

    // macOS native Application Menu / Tray / Dock / Deep Link / open-file events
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
    set({
      tracks: libRes.tracks,
      playlists,
      deletedTracks,
      deletedPlaylists,
      recentTracks: recent,
      listeningSummary: summary,
      currentTrack: updatedCurrent,
      currentCoverUrl: updatedCoverUrl,
    });
  },

  deleteTracks: async (trackIds, label) => {
    const unique = Array.from(new Set(trackIds.map((id) => String(id || '').trim()).filter(Boolean)));
    if (unique.length === 0) return;
    const idSet = new Set(unique);
    const curTrack = get().currentTrack;
    const deletingCurrent = Boolean(curTrack && idSet.has(curTrack.trackId));
    await window.meloharbor.libraryDeleteTracks(unique);
    if (deletingCurrent) {
      audioEngine?.pause();
      set({
        playing: false,
        currentTrack: null,
        currentCoverUrl: null,
        lyrics: null,
        activeLyricIndex: -1,
        positionSec: 0,
        durationSec: 0,
      });
    }
    set((s) => {
      const nextMap = { ...s.playNextQueueIds };
      for (const tid of unique) {
        delete nextMap[tid];
      }
      return { playNextQueueIds: nextMap };
    });
    await Promise.all([get().refreshLibrary(), get().refreshQueue()]);
    get().pushToast(
      label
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
    await Promise.all([get().refreshLibrary(), get().refreshQueue()]);
    get().pushToast(
      target ? `已彻底移除《${target.title}》记录（后续同步仍归入「已删除」）` : '已彻底移除该曲目记录',
      'info'
    );
  },

  deletePlaylist: async (playlistId, name) => {
    const target = get().playlists.find((p) => p.playlistId === playlistId);
    const prevCurrentId = get().currentTrack?.trackId ?? null;
    await window.meloharbor.playlistDelete(playlistId);
    await Promise.all([get().refreshLibrary(), get().refreshQueue()]);
    if (prevCurrentId && !get().currentTrack) {
      audioEngine?.pause();
      set({
        playing: false,
        lyrics: null,
        activeLyricIndex: -1,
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
    set({
      queueEpoch: snap.queueEpoch,
      queueItems: snap.items,
      currentQueueItemId: snap.currentQueueItemId,
    });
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
    return new Promise<void>((resolve) => {
      visualPersistResolvers.push(resolve);
      visualPersistTimer = setTimeout(() => {
        flushPendingVisualPersist((updated) => set({ settings: updated }));
      }, SETTINGS_PERSIST_DEBOUNCE_MS);
    });
  },

  updateAudioSettings: async (patch) => {
    const cur = get().settings;
    const nextAudio = { ...cur.audio, ...patch };
    const seq = ++audioUpdateSeq;
    audioEngine?.applySettings(nextAudio);
    // Optimistically update UI state immediately so sliders & checkboxes respond in 0ms on Desktop/Web & Android
    set({ settings: { ...cur, audio: nextAudio } });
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
    if (activeImported.length > 0 && get().queueItems.length === 0) {
      await get().playTrackFromList(
        activeImported.map((t) => t.trackId),
        activeImported[0].trackId,
        'manual',
        false
      );
    }
  },

  playTrackFromList: async (trackIds, startTrackId, origin = 'manual', goToStage = true) => {
    if (trackIds.length === 0) return;
    const st = get();
    const candidateTrack =
      st.tracks.find((t) => t.trackId === startTrackId) ??
      st.queueItems.find((q) => q.trackId === startTrackId)?.track ??
      null;

    let preResolved: ResolvedPlayableStream | undefined;

    // Phase 1 Zero-Corruption Pre-Flight: for online tracks, verify VIP/playability BEFORE
    // mutating queue, currentTrack, lyrics, cover, or active playback!
    if (candidateTrack && candidateTrack.source !== 'local') {
      const myRequestId = ++pendingPlayRequestSeq;
      const vipFallbackModActive = hasActiveMeloModCapability(
        st.meloMods,
        st.meloModSafeMode,
        'vip_cross_source_fallback'
      );
      const sourceAccount = st.providerAccounts.find((a) => a.provider === candidateTrack.source) ?? null;
      const likelyVipRestricted =
        vipFallbackModActive &&
        !candidateTrack.localLosslessMatchId &&
        (candidateTrack.playability === 'vip_required' || candidateTrack.playability === 'trial_only') &&
        !sourceAccount?.isVip;

      const pendingListCtx = { trackIds, startTrackId, origin, goToStage };

      if (likelyVipRestricted) {
        // Instant (<20ms) modal pre-open WITHOUT touching currently playing track, lyrics, audio, or queue!
        void get().triggerVipTrialAlternativePrompt(
          candidateTrack,
          '',
          candidateTrack.playabilityReason || '当前账号非会员，本曲仅支持试听或需会员权益',
          null,
          pendingListCtx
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

      if (hitVipOrTrialLimit) {
        if (!vipFallbackModActive) {
          // Strict compliance mode (default without external Mod): respect platform account rights —
          // never auto-search cross-source free alternatives!
          if (!resolved.url) {
            get().pushToast(resolved.reason || '当前账号暂无本曲会员播放权限', 'warn');
            return;
          }
          get().pushToast(resolved.reason || '当前账号非会员，本曲仅支持平台试听片段', 'info');
        } else {
          const existingPrompt = get().vipTrialPrompt;
          if (existingPrompt && existingPrompt.open && existingPrompt.track.trackId === candidateTrack.trackId) {
            set((s) =>
              s.vipTrialPrompt && s.vipTrialPrompt.track.trackId === candidateTrack.trackId
                ? {
                    vipTrialPrompt: {
                      ...s.vipTrialPrompt,
                      reason: resolved.reason || s.vipTrialPrompt.reason,
                      trialUrl: resolved.url ?? s.vipTrialPrompt.trialUrl,
                    },
                  }
                : s
            );
          } else if (!likelyVipRestricted) {
            void get().triggerVipTrialAlternativePrompt(
              candidateTrack,
              '',
              resolved.reason,
              resolved.url,
              pendingListCtx
            );
          }
          return;
        }
      }

      if (likelyVipRestricted) {
        set({ vipTrialPrompt: null });
      }

      if (!resolved.url) {
        get().pushToast(resolved.reason || '该曲目当前不可播放', 'warn');
        return;
      }

      preResolved = resolved;
    }

    try {
      const snap = await window.meloharbor.queueSetTracks(trackIds, startTrackId, origin);
      const prevQueueItemId = get().currentQueueItemId;
      const prevTrackId = get().currentTrack?.trackId ?? null;
      set({
        queueEpoch: snap.queueEpoch,
        queueItems: snap.items,
        playNextQueueIds: {},
        currentQueueItemId: snap.currentQueueItemId,
        aiProposal: null, // queueEpoch advanced -> stale proposal cleared
      });
      const targetItem =
        snap.items.find((i) => i.queueItemId === snap.currentQueueItemId) ??
        snap.items.find((i) => i.trackId === startTrackId) ??
        snap.items[0];
      if (targetItem) {
        const started = await get().playQueueItem(targetItem.queueItemId, true, 0, { preResolved });
        if (started) {
          if (goToStage) set({ page: 'stage' });
        } else if (prevTrackId) {
          // Restore highlight to the still-playing previous track if target failed pre-flight
          const matchingPrev = snap.items.find((i) => i.trackId === prevTrackId);
          set({ currentQueueItemId: matchingPrev?.queueItemId ?? prevQueueItemId });
        }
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

    if (isStillQueuedNext && existingQueueItemId) {
      // Cancel Play Next cleanly!
      const snap = await window.meloharbor.queueRemoveItem(existingQueueItemId);
      set((s) => {
        const nextMap = { ...s.playNextQueueIds };
        delete nextMap[trackId];
        return {
          queueEpoch: snap.queueEpoch,
          queueItems: snap.items,
          playNextQueueIds: nextMap,
          currentQueueItemId: snap.currentQueueItemId,
          aiProposal: null,
        };
      });
      get().pushToast(`已取消《${resolvedTitle}》的下一首播放`, 'info');
      return;
    }

    const prevIds = new Set(st.queueItems.map((q) => q.queueItemId));
    const snap = await window.meloharbor.queueEnqueue([trackId], 'next', 'manual');
    const insertedItem =
      snap.items.find((q) => !prevIds.has(q.queueItemId) && q.trackId === trackId) ??
      snap.items.find((q) => q.trackId === trackId && q.queueItemId !== snap.currentQueueItemId);

    set((s) => {
      const nextMap = { ...s.playNextQueueIds };
      if (insertedItem) nextMap[trackId] = insertedItem.queueItemId;
      return {
        queueEpoch: snap.queueEpoch,
        queueItems: snap.items,
        playNextQueueIds: nextMap,
        currentQueueItemId: snap.currentQueueItemId,
        aiProposal: null,
      };
    });
    // If nothing was playing yet, gently ready the first queued track without abruptly jumping pages
    if (!st.currentTrack && snap.items.length > 0) {
      await get().playQueueItem(snap.items[0].queueItemId, false, 0);
    }
    get().pushToast(`已将《${resolvedTitle}》添加到下一首播放（再次点击可取消）`, 'success');
  },

  playQueueItem: async (queueItemId, autoPlay = true, startSec = 0, options) => {
    const st = get();
    const item = st.queueItems.find((i) => i.queueItemId === queueItemId);
    const track = item?.track;
    if (!item || !track || !audioEngine) return false;

    const myRequestId = ++pendingPlayRequestSeq;
    const interactiveVipCheck = autoPlay && track.source !== 'local' && !options?.allowTrialPreview;

    // Phase 1 Zero-Corruption Pre-Flight:
    // If clicking an online track interactively without a pre-verified stream, resolve & check VIP
    // BEFORE mutating currentTrack, lyrics, cover, playbackEpoch, or pausing the currently playing song!
    let preFlightResolved: ResolvedPlayableStream | null = options?.preResolved ?? null;
    if (interactiveVipCheck && !preFlightResolved) {
      const vipFallbackModActive = hasActiveMeloModCapability(
        st.meloMods,
        st.meloModSafeMode,
        'vip_cross_source_fallback'
      );
      const sourceAccount = st.providerAccounts.find((a) => a.provider === track.source) ?? null;
      const likelyVipRestricted =
        vipFallbackModActive &&
        !track.localLosslessMatchId &&
        (track.playability === 'vip_required' || track.playability === 'trial_only') &&
        !sourceAccount?.isVip;

      if (likelyVipRestricted) {
        // Instant (<20ms) modal pre-open WITHOUT corrupting current song's audio, lyrics, or metadata!
        void get().triggerVipTrialAlternativePrompt(
          track,
          queueItemId,
          track.playabilityReason || '当前账号非会员，本曲仅支持试听或需会员权益',
          null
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

      if (hitVipOrTrialLimit) {
        if (!vipFallbackModActive) {
          if (!probeResolved.url) {
            get().pushToast(probeResolved.reason || '当前账号暂无本曲会员播放权限', 'warn');
            return false;
          }
          get().pushToast(probeResolved.reason || '当前账号非会员，本曲仅支持平台试听片段', 'info');
        } else {
          const existingPrompt = get().vipTrialPrompt;
          if (existingPrompt && existingPrompt.open && existingPrompt.track.trackId === track.trackId) {
            set((s) =>
              s.vipTrialPrompt && s.vipTrialPrompt.track.trackId === track.trackId
                ? {
                    vipTrialPrompt: {
                      ...s.vipTrialPrompt,
                      reason: probeResolved.reason || s.vipTrialPrompt.reason,
                      trialUrl: probeResolved.url ?? s.vipTrialPrompt.trialUrl,
                    },
                  }
                : s
            );
          } else if (!likelyVipRestricted) {
            void get().triggerVipTrialAlternativePrompt(
              track,
              queueItemId,
              probeResolved.reason,
              probeResolved.url
            );
          }
          return false;
        }
      }

      if (likelyVipRestricted) {
        set({ vipTrialPrompt: null });
      }

      if (!probeResolved.url) {
        get().pushToast(probeResolved.reason || '该曲目当前不可播放', 'warn');
        return false;
      }

      preFlightResolved = probeResolved;
    }

    // Phase 2 Atomic Commit: track is local, trial-approved, or already verified full-length playable!
    // Record play history of previous track if played > 3s
    const curBeforeCommit = get();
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

    // Increment playbackEpoch immediately for strict anti-race protection
    const myEpoch = curBeforeCommit.playbackEpoch + 1;
    set((s) => {
      const nextMap = { ...s.playNextQueueIds };
      for (const [tid, qid] of Object.entries(nextMap)) {
        if (qid === queueItemId) delete nextMap[tid];
      }
      return {
        playbackEpoch: myEpoch,
        currentQueueItemId: queueItemId,
        currentTrack: track,
        playNextQueueIds: nextMap,
        vipTrialPrompt: null,
        resolvingTrack: null,
        loopA: null,
        loopB: null,
        positionSec: startSec,
        durationSec: track.durationMs / 1000,
      };
    });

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

    // For online tracks with remote/missing cover, fetch cover in background so it NEVER delays playback!
    const fastOnlineCoverDeferred =
      track.source !== 'local' && (!track.coverCacheKey || /^https?:\/\//i.test(track.coverCacheKey));

    let deferredCoverUrl: string | null = null;
    if (fastOnlineCoverDeferred) {
      void ensureCoverPromise().then((res) => {
        if (get().playbackEpoch === myEpoch) {
          deferredCoverUrl = res.coverUrl;
          if (res.coverUrl) {
            set({ currentCoverUrl: res.coverUrl, currentTrack: res.trackWithCover });
          }
        }
      });
    }

    const [resolved, lyrics, acoustic, coverRes, lyricPrefs, cachedTheme, cachedBeatGrid] = await Promise.all([
      preFlightResolved
        ? Promise.resolve(preFlightResolved)
        : resolvePlayableUrl(track, myEpoch, interactiveVipCheck ? { skipSilentFallback: true } : undefined),
      window.meloharbor.lyricsLoadForTrack(track.trackId).then(async (loaded) => {
        if (loaded && loaded.lines.length > 0) return loaded;
        try {
          const { resolveModLyricsFallback } = await import('../mods/modRuntimeBridge');
          const modLrc = await resolveModLyricsFallback(track);
          return modLrc ?? loaded;
        } catch {
          return loaded;
        }
      }),
      window.meloharbor.libraryGetAcousticProfile(track.trackId),
      fastOnlineCoverDeferred
        ? Promise.resolve({ coverUrl: null as string | null, trackWithCover: track })
        : ensureCoverPromise(),
      window.meloharbor.lyricsGetTrackPrefs(track.trackId).catch(() => null),
      window.meloharbor.themeGetForTrack(track.trackId).catch(() => null),
      window.meloharbor.analysisGetBeatGrid(track.trackId).catch(() => null),
    ]);
    const coverUrl = coverRes.coverUrl;
    const effectiveTrack = coverRes.trackWithCover;

    // Anti-race playbackEpoch check: drop stale async resolution immediately!
    if (get().playbackEpoch !== myEpoch) return false;

    if (!resolved.url) {
      get().pushToast(resolved.reason || '该曲目当前不可播放', 'warn');
      set({ playing: false });
      return false;
    }

    beatClockPublisher.setBeatGrid(cachedBeatGrid ?? null);
    audioEngine.setCurrentBeatGrid(cachedBeatGrid ?? null);

    const trackOffsetMs = lyricPrefs?.offsetMs ?? 0;
    const initialDiscrete = computeDiscreteLyricState(
      lyrics,
      startSec,
      get().settings.visual.lyricOffsetMs + trackOffsetMs
    );

    const latestCoverUrl = coverUrl ?? deferredCoverUrl;
    const curSettingsNow = get().settings;
    const rhythmAdaptiveEnabled = curSettingsNow.visual.rhythmEmotionMotionEnabled !== false;

    // Pre-Playback Rhythm & Emotion Analysis Stage:
    // Analyze rhythm (BPM / beat grid / lyric cadence) & emotional profile BEFORE starting audio playback,
    // then lock particle pace, dynamics & rhythm verdict immediately so the stage enters in sync with the song!
    let effectiveBeatGrid: TrackBeatGrid | null = cachedBeatGrid ?? null;
    if (rhythmAdaptiveEnabled) {
      set({ analyzingRhythmTrackId: track.trackId });
      if (!effectiveBeatGrid && track.source === 'local' && autoPlay) {
        try {
          const analysisPromise = window.meloharbor
            .analysisRequestTrack(track.trackId, {
              priority: 'on_screen',
              playbackEpoch: myEpoch,
            })
            .catch(() => null);
          const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500));
          const analyzed = await Promise.race([analysisPromise, timeoutPromise]);
          if (get().playbackEpoch !== myEpoch) return false;
          if (analyzed) {
            effectiveBeatGrid = analyzed;
          }
        } catch {
          // non-fatal; falls back cleanly to lyric cadence + acoustic/metadata verdict
        }
      }
    }

    const prePlayVerdict = analyzeTrackRhythmAndEmotion({
      track: effectiveTrack,
      lyrics,
      acoustic,
      beatGrid: effectiveBeatGrid,
      moodTheme: cachedTheme ?? null,
      isChorus: initialDiscrete.isChorusActive,
      playing: autoPlay,
    });

    beatClockPublisher.setBeatGrid(effectiveBeatGrid);
    audioEngine.setCurrentBeatGrid(effectiveBeatGrid);

    set({
      currentTrack: effectiveTrack,
      lyrics,
      trackLyricOffsetMs: trackOffsetMs,
      activeLyricIndex: initialDiscrete.activeLyricIndex,
      isChorusActive: initialDiscrete.isChorusActive,
      currentMoodTheme: cachedTheme ?? null,
      currentAcoustic: acoustic,
      currentBeatGrid: effectiveBeatGrid,
      currentRhythmVerdict: prePlayVerdict,
      analyzingRhythmTrackId: null,
      currentCoverUrl: latestCoverUrl,
    });

    // T2.1/T2.2: Request on-screen beat & key grid asynchronously if still pending
    if (
      !effectiveBeatGrid &&
      (curSettingsNow.visual.beatFxMode === 'auto_analyze' || curSettingsNow.audio.autoMixEnabled)
    ) {
      void window.meloharbor
        .analysisRequestTrack(track.trackId, {
          priority: 'on_screen',
          playbackEpoch: myEpoch,
        })
        .catch(() => {});
    }

    // E3: Random stage mode per song when enabled (skip on initial boot resume)
    const visualNow = get().settings.visual;
    if (visualNow.randomModePerSong && autoPlay && curBeforeCommit.currentTrack && curBeforeCommit.currentTrack.trackId !== track.trackId) {
      const pool = BUILTIN_STAGE_MODE_IDS.filter((id) => id !== visualNow.startidePreset);
      if (pool.length > 0) {
        const picked = pool[Math.floor(Math.random() * pool.length)];
        void get().updateVisualSettings({ startidePreset: picked });
      }
    }

    // T1.4: Generate/hydrate AI dual-state mood theme asynchronously (never blocks playback!)
    if (visualNow.aiThemeEnabled && !cachedTheme) {
      void get().refreshTrackMoodTheme(false);
    }

    // Bilingual lyric translation auto-enrichment (non-blocking, SQLite cached; handles pure foreign & mixed CN+foreign tracks)
    if (visualNow.showTranslation && lyrics && lyrics.lines.length > 0) {
      void get().translateCurrentTrackLyrics({ silent: true });
    }

    if (resolved.localRedirectTrack) {
      get().pushToast(
        resolved.reason || `已优先匹配本地无损版本 (${resolved.localRedirectTrack.audioSpec.codec})`,
        'success'
      );
    } else if (resolved.isTrial) {
      get().pushToast(resolved.reason || '当前仅平台试听片段', 'warn');
    } else if (resolved.reason) {
      get().pushToast(resolved.reason, 'success');
    }

    await window.meloharbor.queueSetCurrent(queueItemId);
    if (get().playbackEpoch !== myEpoch) return false;

    // Optional Hi-Fi WASAPI Exclusive Direct Path via external MPV
    const hifiCfg = get().settings.audio.hifi;
    if (hifiCfg?.enabled && get().hifiStatus?.available && autoPlay) {
      audioEngine.pause();
      const hSt = await window.meloharbor.hifiLoadAndPlay(track.trackId, startSec);
      set({ hifiStatus: hSt, playing: hSt.active });
      currentPlayedTrackId = track.trackId;
      currentPlayStartedAt = Date.now();
      return true;
    }

    const engineEpoch = await audioEngine.loadAndPlay({
      track,
      url: resolved.url,
      startPositionSec: startSec,
      autoPlay,
      acousticProfile: acoustic,
      coverUrl,
      useCrossfade: autoPlay && curBeforeCommit.playing && curBeforeCommit.settings.audio.crossfadeEnabled,
    });

    set({ playbackEpoch: engineEpoch });
    currentPlayedTrackId = track.trackId;
    currentPlayStartedAt = autoPlay ? Date.now() : 0;

    // Pre-arm standby Deck B for true 0ms live-album Gapless or four-state AutoMix 2.0 transition
    const idx = get().queueItems.findIndex((i) => i.queueItemId === queueItemId);
    const nextItem = idx >= 0 ? get().queueItems[idx + 1] : null;
    if (nextItem?.track?.source === 'local' && nextItem.track.filePath) {
      const [nextUrl, nextProf, nextGrid] = await Promise.all([
        window.meloharbor.toLocalMediaUrl(nextItem.track.filePath),
        window.meloharbor.libraryGetAcousticProfile(nextItem.track.trackId),
        window.meloharbor.analysisGetBeatGrid(nextItem.track.trackId).catch(() => null),
      ]);
      if (get().playbackEpoch === engineEpoch) {
        audioEngine.preloadNextTrack(nextItem.track, nextUrl, nextProf, nextGrid);
      }
    } else {
      audioEngine.preloadNextTrack(null, null, null, null);
    }
    return true;
  },

  togglePlay: async () => {
    const st = get();
    if (!audioEngine) return;
    if (!st.currentTrack) {
      if (st.queueItems.length > 0) {
        await st.playQueueItem(st.queueItems[0].queueItemId, true, 0);
      } else if (st.tracks.length > 0) {
        await st.playTrackFromList(
          st.tracks.map((t) => t.trackId),
          st.tracks[0].trackId,
          'manual',
          false
        );
      }
      return;
    }

    if (st.settings.audio.hifi?.enabled && st.hifiStatus?.available) {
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
        if (st.currentQueueItemId) {
          await st.playQueueItem(st.currentQueueItemId, true, st.positionSec);
        } else {
          await st.playTrackFromList(
            [st.currentTrack.trackId],
            st.currentTrack.trackId,
            'manual',
            false
          );
        }
      }
      if (currentPlayStartedAt === 0) currentPlayStartedAt = Date.now();
    }
  },

  stepTrack: async (delta) => {
    const st = get();
    if (st.queueItems.length === 0) return;
    const idx = st.queueItems.findIndex((i) => i.queueItemId === st.currentQueueItemId);
    const nextIdx =
      idx < 0
        ? 0
        : (idx + delta + st.queueItems.length) % st.queueItems.length;
    await st.playQueueItem(st.queueItems[nextIdx].queueItemId, true, 0);
  },

  seekTo: (sec) => {
    const st = get();
    if (st.settings.audio.hifi?.enabled && st.hifiStatus?.active) {
      void window.meloharbor.hifiCommand('seek', sec);
      playbackClock.update(sec, st.durationSec, st.playing, true);
    } else {
      audioEngine?.seek(sec);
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
    const t = playbackClock.getTimeSec();
    if (st.lyrics && st.lyrics.lines.length > 0) {
      const offsetTotal = st.lyrics.offsetMs + st.settings.visual.lyricOffsetMs + st.trackLyricOffsetMs;
      const tMs = t * 1000 - offsetTotal;
      let idx = -1;
      for (let i = 0; i < st.lyrics.lines.length; i++) {
        if (st.lyrics.lines[i].startMs <= tMs) idx = i;
        else break;
      }
      if (idx >= 0) {
        const target = Math.max(0, (st.lyrics.lines[idx].startMs + offsetTotal) / 1000 - 0.35);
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
    const snap = await window.meloharbor.queueClear();
    audioEngine?.pause();
    set({
      queueEpoch: snap.queueEpoch,
      queueItems: snap.items,
      playNextQueueIds: {},
      currentQueueItemId: null,
      aiProposal: null,
    });
    get().pushToast('待播队列已清空（您的本地曲库与歌单保持完整）', 'info');
  },

  removeQueueItem: async (queueItemId) => {
    const snap = await window.meloharbor.queueRemoveItem(queueItemId);
    set((s) => {
      const nextMap = { ...s.playNextQueueIds };
      for (const [tid, qid] of Object.entries(nextMap)) {
        if (qid === queueItemId) delete nextMap[tid];
      }
      return {
        queueEpoch: snap.queueEpoch,
        queueItems: snap.items,
        playNextQueueIds: nextMap,
        currentQueueItemId: snap.currentQueueItemId,
        aiProposal: null,
      };
    });
  },

  reorderQueue: async (fromIdx, toIdx) => {
    const snap = await window.meloharbor.queueReorder(fromIdx, toIdx);
    set({
      queueEpoch: snap.queueEpoch,
      queueItems: snap.items,
      aiProposal: null,
    });
  },

  toggleFavorite: async (trackId) => {
    const updated = await window.meloharbor.libraryToggleFavorite(trackId);
    if (!updated) return;
    set((s) => ({
      tracks: s.tracks.map((t) => (t.trackId === trackId ? updated : t)),
      currentTrack: s.currentTrack?.trackId === trackId ? updated : s.currentTrack,
    }));
  },

  // ---- Providers (M3) ----
  loginProvider: async (provider) => {
    try {
      const status = await window.meloharbor.providerOpenLogin(provider);
      await get().refreshAccounts();
      if (status.loggedIn) {
        get().pushToast(`${status.nickname || provider} 登录成功，正在自动同步歌曲与专辑封面…`, 'success');
        await get().syncProviderPlaylists(provider);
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
    } else if (okParts.length > 0) {
      get().pushToast(`部分同步完成：${okParts.join(' · ')}；失败：${failParts.join('，')}`, 'warn');
    } else {
      get().pushToast(`同步失败：${failParts.join('，')}`, 'warn');
    }
  },

  logoutProvider: async (provider) => {
    const res = await window.meloharbor.providerLogout(provider);
    await Promise.all([
      get().refreshLibrary(),
      get().refreshQueue(),
      get().refreshAccounts(),
      get().refreshNavidromeStatus(),
      get().refreshSyncStatus(),
      get().refreshMeloMods(),
    ]);
    get().pushToast(
      `已退出账号并彻底清理 ${res.purgedPlaylists} 个私密/平台歌单与 ${res.purgedTracks} 条缓存曲目`,
      'info'
    );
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

    set({
      queueEpoch: nextQueueEpoch,
      queueItems: nextQueueItems,
      aiEnvUndoSnapshot: envSnapshot,
      aiProposal: { ...st.aiProposal, applied: true },
    });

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
    set({ translatingLyrics: true });
    try {
      const res = await window.meloharbor.lyricsTranslateTrack(targetTrackId, {
        force: options?.force,
      });
      if (get().currentTrack?.trackId !== targetTrackId) return;
      if (res.translated && res.lyrics) {
        set({ lyrics: res.lyrics });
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
      if (get().currentTrack?.trackId === targetTrackId) {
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
        // Feature-only external mods (e.g. vip_cross_source_fallback / lyric_pv_export) do not register as 3D stage presets!
        const isStageThemeMod =
          mod.manifest.kind !== 'feature_mod' ||
          Boolean(mod.manifest.capabilities?.includes('stage_theme'));
        if (!isStageThemeMod) continue;
        const base = getStageModeEntry(mod.manifest.baseStageMode || 'nebula_vortex');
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
              ...(mod.manifest.modeTuning ?? {}),
            },
          },
          component: base.component,
          basePresetId: base.meta.id,
          accentOverride: mod.manifest.accentColor,
        });
      }
    }
    set({ meloMods: res.mods, meloModSafeMode: res.safeMode });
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
    set({ vipTrialPrompt: null, resolvingTrack: null });
  },

  triggerVipTrialAlternativePrompt: async (
    track,
    queueItemId,
    reason,
    trialUrl = null,
    pendingListPlay = null
  ) => {
    const st = get();
    if (!hasActiveMeloModCapability(st.meloMods, st.meloModSafeMode, 'vip_cross_source_fallback')) {
      st.pushToast(reason || `当前账号暂无《${track.title}》的完整会员播放权限`, 'warn');
      return;
    }
    const providerLabel = PROVIDER_DISPLAY_LABEL[track.source] || track.source;
    set({
      vipTrialPrompt: {
        open: true,
        track,
        queueItemId,
        sourceProviderName: providerLabel,
        reason:
          reason ||
          `当前登录的 ${providerLabel} 账号非会员，本曲《${track.title}》仅支持试听片段。`,
        trialUrl: trialUrl ?? null,
        loading: true,
        searchedSources: [],
        candidates: [],
        pendingListPlay,
      },
    });
    try {
      const res = await window.meloharbor.providerFindPlayableAlternatives(track.trackId);
      set((s) => {
        if (!s.vipTrialPrompt || s.vipTrialPrompt.track.trackId !== track.trackId) return s;
        return {
          vipTrialPrompt: {
            ...s.vipTrialPrompt,
            sourceProviderName: res.sourceProviderName || s.vipTrialPrompt.sourceProviderName,
            loading: false,
            searchedSources: res.searchedSources,
            candidates: res.candidates,
          },
        };
      });
    } catch {
      set((s) => {
        if (!s.vipTrialPrompt || s.vipTrialPrompt.track.trackId !== track.trackId) return s;
        return {
          vipTrialPrompt: {
            ...s.vipTrialPrompt,
            loading: false,
          },
        };
      });
    }
  },

  continuePlayingTrialPreview: async () => {
    const prompt = get().vipTrialPrompt;
    if (!prompt) return;
    pendingPlayRequestSeq += 1;
    set({ vipTrialPrompt: null, resolvingTrack: null });
    if (prompt.pendingListPlay) {
      const { trackIds, startTrackId, origin, goToStage } = prompt.pendingListPlay;
      const snap = await window.meloharbor.queueSetTracks(trackIds, startTrackId, origin);
      set({
        queueEpoch: snap.queueEpoch,
        queueItems: snap.items,
        playNextQueueIds: {},
        currentQueueItemId: snap.currentQueueItemId,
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

  playAlternativeTrack: async (candidate) => {
    pendingPlayRequestSeq += 1;
    set({ vipTrialPrompt: null, resolvingTrack: null });
    await get().refreshLibrary();
    const st = get();
    if (st.queueItems.length > 0) {
      // Preserve the user's existing playlist queue: insert the verified alternative right after current item & play it!
      const prevIds = new Set(st.queueItems.map((q) => q.queueItemId));
      const snap = await window.meloharbor.queueEnqueue([candidate.track.trackId], 'next', 'manual');
      const inserted =
        snap.items.find((q) => !prevIds.has(q.queueItemId) && q.trackId === candidate.track.trackId) ??
        snap.items.find((q) => q.trackId === candidate.track.trackId);
      set({
        queueEpoch: snap.queueEpoch,
        queueItems: snap.items,
        currentQueueItemId: snap.currentQueueItemId,
        aiProposal: null,
      });
      if (inserted) {
        await get().playQueueItem(inserted.queueItemId, true, 0);
      } else {
        await get().playTrackFromList([candidate.track.trackId], candidate.track.trackId, 'manual', false);
      }
    } else {
      await get().playTrackFromList([candidate.track.trackId], candidate.track.trackId, 'manual', false);
    }
    get().pushToast(
      `已一键切换播放：${candidate.track.title}（${candidate.providerName} · ${candidate.badgeText}）`,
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
}));
