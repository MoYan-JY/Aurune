// SPDX-License-Identifier: GPL-3.0-only

import { create } from 'zustand';
import { isInstrumentalLyrics } from '../lyrics/instrumental';
import { LiveBypassVocalAligner, alignLyricsWithAudioUrl } from '../lyrics/vocalOnsetAligner';
import { isAlreadyCalibratedV3, runTrueSyncCalibrationOrAlignment } from '../lyrics/trueSyncPipeline';
import { getModRuntime, resolveModLyricsFallback } from '../mods/modRuntimeBridge';
import type {
  AcousticProfile,
  AndroidDeviceHealth,
  AppSettings,
  BatchEnrichProgress,
  HiFiRuntimeStatus,
  HostCapabilities,
  LocalWeatherInfo,
  MacMenuBarLyricsMode,
  MasterFxPresetId,
  ModSourceTrackCandidate,
  ParsedLyrics,
  PerformanceTelemetry,
  Playlist,
  QueueItem,
  ScanProgressEvent,
  SleepTimerState,
  SoundscapeSettings,
  StageGatewayStatus,
  StageLiveStatePayload,
  StageRemoteCommand,
  Track,
  TrackBeatGrid,
  UpdateStateSnapshot,
  VisualSettings,
  WallpaperRuntimeStatus,
} from '@meloharbor/shared';
import {
  buildScenePatch,
  currentSceneId,
  pickRandomScene,
  pushRecentScene,
  resolveRandomPool,
  DEFAULT_APP_SETTINGS,
  DEFAULT_MASTER_FX_SETTINGS,
  TRUE_SYNC_ALIGNER_VERSION,
  analyzeTrackRhythmAndEmotion,
  buildMasterFxFromPreset,
  computeEffectiveLyricMs,
  computeLyricsStructureHash,
  lyricMsToAudioPosSec,
  mergeTracksBySong,
  resolveVipCrossSourceModConfig,
} from '@meloharbor/shared';
import {
  AUTO_SKIP_UNPLAYABLE_DELAY_MS,
  MAX_CONSECUTIVE_AUTO_SKIPS,
  computePinnedNextAfterReorder,
  planManualStepTrack,
  planNextTrack,
  resolveCurrentQueueIndex,
  resolvePlaybackResume,
  type PlannedNextTarget,
  type PlaybackQueueSource,
} from '../utils/playbackQueuePlanner';
import { AudioCraftEngine } from '../audio/AudioCraftEngine';
import { beatClockPublisher, playbackClock } from '../audio/playbackClock';
import { getStageModeEntry } from '../stage/registry';
import { playerRuntime as rt } from './slices/runtime';
import { getResumePosition, hifiPlaysCurrentTrack, usesHiFiClock } from './slices/playbackPosition';
import { flushPendingAudioPersist, flushPendingVisualPersist } from './slices/settingsPersist';
import {
  PROVIDER_DISPLAY_LABEL,
  cancelPendingVocalAlignment,
  computeDiscreteLyricState,
  getLyricLineAt,
  hasStudioVerbatimLyrics,
  mergeVerbatimUpgrade,
  preserveConcurrentTranslations,
  pushDesktopLyricAnchor,
  resolvePlayableUrl,
} from './slices/lyricHelpers';
import {
  buildModScopedQueueItems,
  buildSyntheticModTrackFromCandidate,
  clearPendingBackendCurrentQueueItem,
  extractModEntryFromState,
  isSamePlannedTarget,
  loadPersistedModImportedTracks,
  mergeWithModLibrary,
  nextModQueueSlotId,
  persistBackendCurrentQueueItem,
  pushPlayHistorySlot,
  resolveModTrackOrigin,
  safeDecodeModPlaylistName,
  savePersistedModImportedTracks,
} from './slices/modLibraryHelpers';
import { createAudioCalibrationSlice } from './slices/createAudioCalibrationSlice';
import { createLibrarySettingsSlice } from './slices/createLibrarySettingsSlice';
import { createProvidersAiOverlaysSlice } from './slices/createProvidersAiOverlaysSlice';
import { createModsSlice } from './slices/createModsSlice';
import { createUpdaterProfileVipSlice } from './slices/createUpdaterProfileVipSlice';
import type {
  ModImportedTrackEntry,
  PendingListPlayContext,
  PlayerStoreState,
  ResolvedPlayableStream,
  StoreSliceCallbacks,
} from './slices/types';

export type {
  LibraryNavigationTarget,
  MeCenterTabId,
  MeCenterTarget,
  PageId,
  PlayerStoreState,
  ToastNotice,
} from './slices/types';

export const usePlayerStore = create<PlayerStoreState>((set, get) => {
  const suspendPendingAutoSkipTimerInternal = () => {
    if (rt.autoSkipTimer) {
      clearTimeout(rt.autoSkipTimer);
      rt.autoSkipTimer = null;
    }
    rt.autoSkipToken += 1;
    rt.autoSkipScheduledEpoch = -1;
  };

  const cancelPendingAutoSkip = (resetConsecutive = false, markEpochDismissed = false) => {
    suspendPendingAutoSkipTimerInternal();
    if (markEpochDismissed) {
      rt.autoSkipDismissedEpoch = get().playbackEpoch;
    }
    if (resetConsecutive) {
      rt.consecutiveAutoSkipCount = 0;
    }
    if (get().pendingAutoSkip !== null) {
      set({ pendingAutoSkip: null });
    }
  };

  const suspendPendingVipAutoPlayTimer = () => {
    if (rt.vipAutoPlayTimer) {
      clearTimeout(rt.vipAutoPlayTimer);
      rt.vipAutoPlayTimer = null;
    }
    rt.vipAutoPlayToken += 1;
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
      void rt.preloadStandbyTrigger?.();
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
        playHistoryStack: rt.playHistoryStack,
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
    rt.lastSmtcTrackId = track.trackId;
    rt.lastSmtcDurationSec = estDurSec;
    rt.lastSmtcSyncedPosSec = 0;
    rt.lastSmtcSyncedAt = Date.now();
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
    if (rt.activeAlternativeTrackId && rt.activeAlternativeTrackId === track.trackId) {
      return false;
    }
    if (rt.modTakeoverAttemptedEpochs.has(expectedEpoch)) {
      return false;
    }
    if (st.vipTrialPrompt?.open && st.vipTrialPrompt.track.trackId === track.trackId) {
      return true;
    }
    rt.modTakeoverAttemptedEpochs.add(expectedEpoch);
    if (rt.modTakeoverAttemptedEpochs.size > 24) {
      const oldest = rt.modTakeoverAttemptedEpochs.values().next().value;
      if (oldest !== undefined) rt.modTakeoverAttemptedEpochs.delete(oldest);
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
    if (!isModNoMatch && expectedEpoch !== undefined && rt.autoSkipDismissedEpoch === expectedEpoch) {
      return;
    }
    // If a countdown is ALREADY active for this exact playback epoch (e.g. play() reject followed by
    // audio 'error' / decodeFallback fail), NEVER reset the timer or emit a duplicate toast!
    if (
      !isModNoMatch &&
      rt.autoSkipTimer !== null &&
      expectedEpoch !== undefined &&
      rt.autoSkipScheduledEpoch === expectedEpoch
    ) {
      return;
    }

    if (rt.autoSkipTimer) {
      clearTimeout(rt.autoSkipTimer);
      rt.autoSkipTimer = null;
    }
    rt.autoSkipToken += 1;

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
        playHistoryStack: rt.playHistoryStack,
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
      rt.consecutiveAutoSkipCount = 0;
      set({ pendingAutoSkip: null });
      if (!options?.silentToast) {
        get().pushToast(cleanReason, 'warn');
      }
      return;
    }

    const maxSkips = Math.min(MAX_CONSECUTIVE_AUTO_SKIPS, poolSize);
    if (rt.consecutiveAutoSkipCount >= maxSkips) {
      rt.consecutiveAutoSkipCount = 0;
      set({ pendingAutoSkip: null });
      get().pushToast('连续多首曲目无版权或暂无可用音源，已停止自动跳过', 'warn');
      return;
    }

    const myToken = rt.autoSkipToken;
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
    rt.autoSkipScheduledEpoch = expectedEpoch ?? st.playbackEpoch;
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
    // No message here: the countdown pill (or the VIP dialog) already says why and when, with a way to stop it

    rt.autoSkipTimer = setTimeout(() => {
      rt.autoSkipTimer = null;
      rt.autoSkipScheduledEpoch = -1;
      if (rt.autoSkipToken !== myToken) return;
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
      rt.consecutiveAutoSkipCount += 1;
      cancelPendingVipAutoPlay();
      set({ pendingAutoSkip: null, vipTrialPrompt: null, resolvingTrack: null });
      void executeSkipAfterPrompt(promptSnap, { isAutoSkip: true });
    }, delayMs);
  };

  const sliceCallbacks: StoreSliceCallbacks = {
    recomputePlannedNext,
    cancelPendingAutoSkip,
    suspendPendingVipAutoPlayTimer,
    cancelPendingVipAutoPlay,
    scheduleUnplayableAutoSkip,
    executeSkipAfterPrompt,
    syncPausedTrackOverlays,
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

    ...(createAudioCalibrationSlice(set, get, sliceCallbacks) as Pick<
      PlayerStoreState,
      | 'pushToast'
      | 'dismissToast'
      | 'holdToasts'
      | 'setBackdropLuminance'
      | 'setAdaptiveCoverHex'
      | 'setLocalWeather'
      | 'setStageWorkbenchOpen'
      | 'setStemPopoverOpen'
      | 'setSoundscapePopoverOpen'
      | 'setImmersivePopoverOpen'
      | 'setAcousticLabOpen'
      | 'toggleMasterFxAbBypass'
      | 'refreshAnalysisStatus'
      | 'applyPitchSemitones'
      | 'applySoundscapeRecipe'
      | 'probeHiFiMpv'
      | 'toggleHiFiMode'
      | 'setActiveVideoElementRef'
      | 'adjustTrackLyricOffset'
      | 'recalibrateCurrentTrackLyrics'
      | 'startCalibrationBeat'
      | 'stopCalibrationBeat'
      | 'getActiveOutputDeviceKey'
      | 'saveCalibratedDeviceLatencyMs'
      | 'refreshTrackMoodTheme'
      | 'navigate'
      | 'setScenePanelOpen'
      | 'setSceneLiveScrubbing'
      | 'setMePanelOpen'
      | 'openScenePanel'
      | 'consumeScenePanelTab'
      | 'openMeCenter'
      | 'clearMeCenterTarget'
      | 'setQueueOpen'
      | 'setStageDirectoryOpen'
      | 'setCommandBarOpen'
      | 'setAiDrawerOpen'
      | 'setPerfHudOpen'
      | 'setLyricPosterOpen'
      | 'bumpBackdropToken'
      | 'setStageDrsScale'
    >),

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
        rt.audioEngine?.setChorusEnergy(next.isChorusActive ? 0.9 : 0.14);
        pushDesktopLyricAnchor(get(), snap.audiblePositionSec);
        if (lineChanged) {
          const nowMs = Date.now();
          if (nowMs - rt.lastModLyricEventTs >= 180) {
            rt.lastModLyricEventTs = nowMs;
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

    // Progress goes to the overlays, system media controls and the saved resume position.
    // Called by whichever player is audible: the WebAudio clock or the external Hi-Fi player's clock.
    const publishProgress = (pos: number, dur: number, force = false) => {
      const state = get();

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
        const trackChanged = state.currentTrack.trackId !== rt.lastSmtcTrackId;
        const durChanged = dur > 0 && Math.abs(dur - rt.lastSmtcDurationSec) >= 1;
        const expectedSmtcPos =
          rt.lastSmtcSyncedPosSec + (state.playing && rt.lastSmtcSyncedAt > 0 ? (now - rt.lastSmtcSyncedAt) / 1000 : 0);
        const posDrift = Math.abs(pos - expectedSmtcPos) >= 2.5;
        const periodicDue = state.playing && dur > 0 && now - rt.lastSmtcSyncedAt >= 15000;
        if (force || trackChanged || durChanged || posDrift || periodicDue) {
          rt.lastSmtcTrackId = state.currentTrack.trackId;
          rt.lastSmtcDurationSec = dur > 0 ? dur : 0;
          rt.lastSmtcSyncedPosSec = pos;
          rt.lastSmtcSyncedAt = now;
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
      if ((force || now - rt.lastSavedPosTs > saveIntervalMs) && state.currentTrack) {
        rt.lastSavedPosTs = now;
        void window.meloharbor.updateSettings({
          playback: {
            currentTrackId: state.currentTrack.trackId,
            currentQueueItemId: state.currentQueueItemId,
            positionSec: pos,
          },
        });
      }
    };

    rt.audioEngine = new AudioCraftEngine(settings.audio, {
      onTimeUpdate: (pos, dur) => {
        // A paused WebAudio deck can still tick after switching to MPV, whose own clock reports the progress.
        if (usesHiFiClock(get())) return;
        set({ positionSec: pos, durationSec: dur });
        publishProgress(pos, dur);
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

        recordFinishedPlay();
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
        rt.currentPlayedTrackId = nextTrack.trackId;
        rt.currentPlayStartedAt = Date.now();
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
        rt.audioEngine?.applyReplayGain(acoustic);
        rt.audioEngine?.updateTrackMetadata(coverRes.trackWithCover, coverRes.coverUrl);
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
          rt.activeVocalAlignAbort = abortCtrl;
          rt.activeVocalAlignTimer = setTimeout(() => {
            rt.activeVocalAlignTimer = null;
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

    const recordFinishedPlay = () => {
      const st = get();
      // Record play history for Harbor Listening Log
      if (rt.currentPlayedTrackId && rt.currentPlayStartedAt > 0) {
        const listenedMs = Math.max(1000, Date.now() - rt.currentPlayStartedAt);
        void window.meloharbor.libraryRecordPlayHistory(
          rt.currentPlayedTrackId,
          st.settings.visual.scene,
          listenedMs
        );
        rt.currentPlayStartedAt = 0;
      }
    };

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
        if (st.currentTrack && usesHiFiClock(st)) {
          const hSt = await window.meloharbor.hifiLoadAndPlay(st.currentTrack.trackId, 0);
          if (get().playbackEpoch === st.playbackEpoch) set({ hifiStatus: hSt, playing: hSt.active });
          return;
        }
        rt.audioEngine?.seek(0);
        void rt.audioEngine?.play();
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

    rt.audioEngine.bindMediaSessionActions({
      onPlay: () => void get().togglePlay(),
      onPause: () => void get().togglePlay(),
      onPrev: () => void get().stepTrack(-1),
      onNext: () => void get().stepTrack(1),
      onSeek: (sec) => get().seekTo(sec),
    });

    const preloadStandbyTrack = async () => {
      const st = get();
      if (!rt.audioEngine) return;
      if (st.settings.audio.playMode === 'repeat_one') {
        rt.audioEngine.preloadNextTrack(null, null, null, null);
        return;
      }
      const planned = st.plannedNextTarget;
      // Only arm Deck B gapless handoff for in-queue local tracks (`kind === 'slot'`)
      // so `header_quick_search` transitions cleanly into the full 「全部歌曲」 queue via onTrackEnded.
      if (planned?.kind !== 'slot') {
        rt.audioEngine.preloadNextTrack(null, null, null, null);
        return;
      }
      const nextTrack = planned.track;
      if (!nextTrack || nextTrack.source !== 'local' || !nextTrack.filePath || nextTrack.playability === 'missing_file') {
        rt.audioEngine.preloadNextTrack(null, null, null, null);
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
      rt.audioEngine.preloadNextTrack(nextTrack, nextUrl, nextAcoustic, cachedGrid);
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
              rt.audioEngine &&
              get().playbackEpoch === myEpoch &&
              afterGridPlanned?.kind === 'slot' &&
              afterGridPlanned.queueItemId === expectedSlotId &&
              afterGridPlanned.track.trackId === nextTrack.trackId
            ) {
              rt.audioEngine.preloadNextTrack(nextTrack, nextUrl, nextAcoustic, grid);
            }
          })
          .catch(() => {});
      }
    };
    rt.preloadStandbyTrigger = preloadStandbyTrack;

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
    const resume = resolvePlaybackResume(snap.queueItems, snap.currentQueueItemId, settings.playback);
    if (resume) {
      await get().playQueueItem(resume.queueItemId, false, resume.positionSec);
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

    const sync = get().syncStatus;
    if (sync?.enabled && sync.endpointUrl && sync.autoSyncOnStartup) {
      // After startup work has settled. Failures show up in the sync card instead of interrupting playback.
      setTimeout(() => void get().runCloudSync().catch(() => undefined), 8000);
    }

    window.meloharbor.onEvent('queue:changed', (p) => {
      const q = p as { queueEpoch: number; items: QueueItem[]; currentQueueItemId: string | null };
      const cur = get();
      if (q.queueEpoch === rt.suppressedBackendQueueEpoch) {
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
      const inFlightTarget = rt.pendingBackendCurrentQid;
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
      const st = get();
      if (st.hifiStatus?.active && usesHiFiClock(st)) {
        void window.meloharbor.hifiCommand('fadeOut', fadeSec).catch(() => {
          get().pushToast('未能暂停 Hi-Fi 播放，请手动暂停', 'warn');
        });
        // A Mod song that took over during the fade plays through the built-in engine
        setTimeout(() => {
          if (get().playing && !usesHiFiClock(get())) rt.audioEngine?.pause();
        }, fadeSec * 1000 + 200);
      } else {
        rt.audioEngine?.performSleepFadeOut(fadeSec);
      }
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
        rt.audioEngine?.setCurrentBeatGrid(grid);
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
      const next = p as HiFiRuntimeStatus;
      const st = get();
      if (st.hifiStatus?.active && !next.active && usesHiFiClock(st)) {
        // The session ended by itself (system sleep, MPV exit): keep its position so playback can continue from there
        rt.hifiHeldEpoch = st.playbackEpoch;
        playbackClock.update(st.positionSec, st.durationSec, false, true);
        set({ hifiStatus: next, playing: false });
        if (hifiPlaysCurrentTrack(st)) {
          publishProgress(st.positionSec, st.durationSec, true);
        }
        return;
      }
      set({ hifiStatus: next });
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
      // Until the next song is loaded, MPV still reports the previous one: neither show nor save that as the new song's progress
      if (!hifiPlaysCurrentTrack(st)) return;
      const trimMs = rt.audioEngine?.getActiveDeviceLatencyTrimMs() ?? (st.settings.audio.outputLatencyTrimMs ?? 0);
      const outLatencySec = Math.max(0, (ev.outputLatencySec ?? 0.05) + trimMs / 1000);
      playbackClock.update(ev.positionSec, ev.durationSec, ev.playing, Boolean(ev.forceSnap), {
        outputLatencySec: outLatencySec,
      });
      set({
        positionSec: ev.positionSec,
        durationSec: ev.durationSec,
        playing: ev.playing,
      });
      const now = Date.now();
      // A paused player reports only when something changed (pause, seek), so that report is saved at once
      if (!ev.playing || now - rt.lastHiFiPublishTs >= 250) {
        rt.lastHiFiPublishTs = now;
        publishProgress(ev.positionSec, ev.durationSec, !ev.playing);
      }
    });

    window.meloharbor.onEvent('hifi:ended', () => {
      const st = get();
      if (!hifiPlaysCurrentTrack(st)) return;
      recordFinishedPlay();
      void handleNaturalTrackEnded();
    });

    // Like the built-in engine, the external player falls silent as soon as another song takes over,
    // also when that song turns out to be unplayable
    usePlayerStore.subscribe((state, prev) => {
      if (state.playbackEpoch === prev.playbackEpoch || !prev.hifiStatus?.active) return;
      void window.meloharbor.hifiCommand('pause').catch(() => undefined);
    });

    // macOS native Application Menu / Tray / Dock / Deep Link / open-file events
    window.meloharbor.onEvent('scene:importedFromFile', (p) => {
      const res = p as { imported?: boolean; settings?: AppSettings; pack?: { name?: string }; error?: string };
      if (res?.imported && res.settings) {
        set({ settings: res.settings });
        rt.audioEngine?.applySettings(res.settings.audio);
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

    // The opening on Electron desktop needs this long to tell its story (Web already dismissed above)
    if (resolvedCapabilities.runtime === 'electron') {
      const splashWin = window as unknown as {
        __mhSplashStartTs?: number;
        __mhDismissSplash?: () => void;
      };
      const openWhenTold = () => {
        // Asked again each time: the clock is set to the first picture, which may come after this point
        const splashRemainingMs = 3300 - (performance.now() - (splashWin.__mhSplashStartTs ?? 0));
        if (splashRemainingMs > 16) {
          setTimeout(openWhenTold, splashRemainingMs);
          return;
        }
        if (splashWin.__mhDismissSplash) {
          splashWin.__mhDismissSplash();
        } else {
          document.body.classList.remove('mh-booting');
          const splash = document.getElementById('mh-boot-splash');
          if (splash) splash.classList.add('mh-hidden');
        }
      };
      openWhenTold();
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
            positionSec: getResumePosition(st, rt.audioEngine),
          },
        });
      }
    });
  },


    ...(createLibrarySettingsSlice(set, get, sliceCallbacks) as Pick<
      PlayerStoreState,
      | 'refreshLibrary'
      | 'deleteTracks'
      | 'restoreTrack'
      | 'permanentlyDeleteTrack'
      | 'deletePlaylist'
      | 'restorePlaylist'
      | 'permanentlyDeletePlaylist'
      | 'restoreAllDeleted'
      | 'emptyDeletedTrash'
      | 'refreshQueue'
      | 'refreshAccounts'
      | 'updateVisualSettings'
      | 'applyAutoStageForCurrentTrack'
      | 'updateAudioSettings'
      | 'updateDesktopSettings'
      | 'pickBackgroundImage'
      | 'pickCurrentTrackCover'
      | 'importAudioFiles'
      | 'importAudioFolder'
      | 'importDroppedPaths'
    >),

  playTrackFromList: async (
    trackIds,
    startTrackId,
    origin = 'manual',
    goToStage = true,
    trackHints,
    options
  ) => {
    if (trackIds.length === 0) return;
    const myRequestId = ++rt.pendingPlayRequestSeq;
    rt.pendingStepQueueItemId = null;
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

      if (rt.pendingPlayRequestSeq !== myRequestId) return;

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
        if (rt.pendingPlayRequestSeq !== myRequestId) return;
      }

      let unifiedItems: QueueItem[] = [];
      let nextQueueEpoch = backendSnap ? backendSnap.queueEpoch : latestSt.queueEpoch + 1;

      if (hasModTracks) {
        if (backendSnap) {
          rt.suppressedBackendQueueEpoch = backendSnap.queueEpoch;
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
      rt.playHistoryStack = [];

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
        rt.audioEngine?.pause(true);
        const failTrack = targetItem.track ?? candidateTrack;
        const estDurSec = failTrack && failTrack.durationMs > 0 ? failTrack.durationMs / 1000 : 0;
        const failEpoch = rt.audioEngine
          ? rt.audioEngine.beginTrackSwitch(
              Math.max(get().playbackEpoch, rt.audioEngine.getPlaybackEpoch()) + 1,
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
        rt.suppressedBackendQueueEpoch = snap.queueEpoch;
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
      rt.suppressedBackendQueueEpoch = snap.queueEpoch;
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
    if (!item || !track || !rt.audioEngine) return false;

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
        const failEpoch = rt.audioEngine.beginTrackSwitch(
          Math.max(get().playbackEpoch, rt.audioEngine.getPlaybackEpoch()) + 1,
          0,
          0,
          false
        );
        rt.audioEngine.pause(true);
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

    const myRequestId = ++rt.pendingPlayRequestSeq;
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

      if (rt.pendingPlayRequestSeq !== myRequestId) return false;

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
          rt.audioEngine.pause(true);
          const estDurSec = track.durationMs > 0 ? track.durationMs / 1000 : 0;
          committedFailEpoch = rt.audioEngine.beginTrackSwitch(
            Math.max(get().playbackEpoch, rt.audioEngine.getPlaybackEpoch()) + 1,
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
          rt.audioEngine.pause(true);
          const estDurSec = track.durationMs > 0 ? track.durationMs / 1000 : 0;
          const failEpoch = rt.audioEngine.beginTrackSwitch(
            Math.max(get().playbackEpoch, rt.audioEngine.getPlaybackEpoch()) + 1,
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
        rt.audioEngine.pause(true);
        const estDurSec = track.durationMs > 0 ? track.durationMs / 1000 : 0;
        const failEpoch = rt.audioEngine.beginTrackSwitch(
          Math.max(get().playbackEpoch, rt.audioEngine.getPlaybackEpoch()) + 1,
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
    if (rt.currentPlayedTrackId && rt.currentPlayStartedAt > 0) {
      const elapsed = Date.now() - rt.currentPlayStartedAt;
      if (elapsed > 3000) {
        void window.meloharbor.libraryRecordPlayHistory(
          rt.currentPlayedTrackId,
          curBeforeCommit.settings.visual.scene,
          elapsed
        );
      }
    }

    // Immediately cancel any previous song's deferred vocal alignment & allocate a single unified monotonic epoch!
    cancelPendingVocalAlignment();
    const useCrossfade = autoPlay && curBeforeCommit.playing && curBeforeCommit.settings.audio.crossfadeEnabled;
    const estDurationSec = track.durationMs > 0 ? track.durationMs / 1000 : 0;
    const myEpoch = rt.audioEngine.beginTrackSwitch(
      Math.max(curBeforeCommit.playbackEpoch, rt.audioEngine.getPlaybackEpoch()) + 1,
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
    rt.audioEngine.setCurrentBeatGrid(null);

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
      rt.audioEngine?.updateTrackMetadata(effectiveTrack, res.coverUrl);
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
      rt.activeVocalAlignAbort = abortCtrl;
      const delayMs = options?.delayMs ?? (isVerbatimNow ? 260 : 900);
      // Defer heavy AudioContext decode so <audio> buffers & starts with 0ms I/O/CPU contention!
      rt.activeVocalAlignTimer = setTimeout(() => {
        rt.activeVocalAlignTimer = null;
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
            if (rt.audioEngine && !rt.activeLiveBypassAligner) {
              const liveEngine = rt.audioEngine;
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
              rt.activeLiveBypassAligner = sampler;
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
      rt.audioEngine?.setCurrentBeatGrid(cachedBeatGrid ?? null);
      rt.audioEngine?.applyReplayGain(acoustic ?? null);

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
            rt.audioEngine?.setCurrentBeatGrid(analyzed);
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
      const picked = pickRandomScene(resolveRandomPool(visualNowAtSwitch), currentSceneId(visualNowAtSwitch));
      if (picked) {
        void get().updateVisualSettings({
          ...buildScenePatch(picked),
          recentScenes: pushRecentScene(visualNowAtSwitch.recentScenes, picked),
        });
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
      rt.activeAlternativeTrackId = null;
    }

    if (!resolved.url) {
      rt.audioEngine.pause(true);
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
      rt.audioEngine.pause(true);
      const hSt = await window.meloharbor.hifiLoadAndPlay(track.trackId, startSec);
      if (get().playbackEpoch !== myEpoch) return false;
      if (hSt.active) rt.hifiTrackId = track.trackId;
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
      rt.consecutiveAutoSkipCount = 0;
      rt.currentPlayedTrackId = track.trackId;
      rt.currentPlayStartedAt = Date.now();
      void rt.preloadStandbyTrigger?.();
      return true;
    }

    const engineEpoch = await rt.audioEngine.loadAndPlay({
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
    rt.consecutiveAutoSkipCount = 0;
    rt.currentPlayedTrackId = track.trackId;
    rt.currentPlayStartedAt = autoPlay ? Date.now() : 0;

    // Pre-arm standby Deck B strictly from `plannedNextTarget` so Up-Next, Gapless, AutoMix & Next stay 100% identical!
    void rt.preloadStandbyTrigger?.();
    return true;
  },

  togglePlay: async () => {
    cancelPendingAutoSkip(true);
    cancelPendingVipAutoPlay('user_interaction');
    const st = get();
    if (!rt.audioEngine) return;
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
        // The external player may still hold an earlier song, e.g. after one that could not be played
        if (!st.hifiStatus.active || !hifiPlaysCurrentTrack(st)) {
          const nextSt = await window.meloharbor.hifiLoadAndPlay(st.currentTrack.trackId, st.positionSec);
          // Another song was chosen while this one was loading
          if (get().playbackEpoch !== st.playbackEpoch) return;
          if (nextSt.active) rt.hifiTrackId = st.currentTrack.trackId;
          set({ hifiStatus: nextSt, playing: nextSt.active });
        } else {
          const nextSt = await window.meloharbor.hifiCommand('play');
          set({ hifiStatus: nextSt, playing: true });
        }
      }
      return;
    }

    if (st.playing) {
      rt.audioEngine.pause();
    } else {
      const canResume = rt.audioEngine.canResumeCurrentDeck(st.currentTrack.trackId);
      let started = false;
      if (canResume) {
        started = await rt.audioEngine.play();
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
      if (rt.currentPlayStartedAt === 0 && !isModTrack) rt.currentPlayStartedAt = Date.now();
    }
  },

  stepTrack: async (delta, options) => {
    cancelPendingAutoSkip(!options?.isAutoSkip);
    cancelPendingVipAutoPlay('user_interaction');
    const st = get();
    const anchorQueueItemId = rt.pendingStepQueueItemId ?? st.currentQueueItemId;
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
      previousPlanned: rt.pendingStepQueueItemId ? null : st.plannedNextTarget,
      playHistoryStack: rt.playHistoryStack,
    });

    if (!target) {
      set({ playing: false });
      return;
    }

    if (delta === -1 && target.kind === 'slot' && rt.playHistoryStack.length > 0) {
      const top = rt.playHistoryStack[rt.playHistoryStack.length - 1];
      if (top === target.queueItemId) {
        rt.playHistoryStack.pop();
      }
    }

    if (target.kind === 'slot') {
      if (options?.isAutoSkip && target.queueItemId === st.currentQueueItemId) {
        set({ playing: false });
        return;
      }
      rt.pendingStepQueueItemId = target.queueItemId;
      try {
        await st.playQueueItem(target.queueItemId, true, 0, {
          isAutoSkip: options?.isAutoSkip,
          isAutoAdvance: true,
          skipHistoryPush: delta === -1,
        });
      } finally {
        if (rt.pendingStepQueueItemId === target.queueItemId) {
          rt.pendingStepQueueItemId = null;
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
      rt.audioEngine?.seek(sec);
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
      rt.lastSmtcTrackId = st.currentTrack.trackId;
      rt.lastSmtcDurationSec = st.durationSec;
      rt.lastSmtcSyncedPosSec = sec;
      rt.lastSmtcSyncedAt = Date.now();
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
    if (!rt.audioEngine) return;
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
      rt.audioEngine?.setAbLoop(st.loopA, b);
      set({ loopB: b });
      st.pushToast(`已开启 A-B 复读 (${Math.floor(st.loopA)}s - ${Math.floor(b)}s)`, 'success');
    } else {
      st.clearAbLoop();
      st.pushToast('已关闭 A-B 复读', 'info');
    }
  },

  clearAbLoop: () => {
    rt.audioEngine?.clearAbLoop();
    set({ loopA: null, loopB: null });
  },

  clearQueue: async () => {
    const before = get();
    rt.pendingPlayRequestSeq += 1;
    clearPendingBackendCurrentQueueItem();
    cancelPendingAutoSkip(true);
    cancelPendingVipAutoPlay();
    cancelPendingVocalAlignment();
    rt.playHistoryStack = [];
    const snap = await window.meloharbor.queueClear();
    const usingMpv =
      before.settings.audio.hifi?.enabled &&
      before.hifiStatus?.active &&
      !before.currentTrack?.trackId.startsWith('mod:');
    if (!usingMpv) rt.audioEngine?.pause();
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
    void rt.preloadStandbyTrigger?.();
    // Apply the cleared queue immediately, even if the separate MPV command fails.
    if (usingMpv && before.playing && get().playbackEpoch === before.playbackEpoch) {
      try {
        const hifiStatus = await window.meloharbor.hifiCommand('pause');
        if (get().playbackEpoch === before.playbackEpoch) set({ hifiStatus, playing: false });
      } catch {
        get().pushToast('未能暂停 Hi-Fi 播放，请手动暂停', 'warn');
      }
    }
    const removed = before.queueItems;
    // Songs streamed by a Mod live only in this window's queue and cannot be put back from here
    const canUndo = removed.length > 0 && !removed.some((q) => q.queueItemId.startsWith('modq_'));
    get().pushToast(
      '待播队列已清空，曲库和歌单不受影响',
      'info',
      canUndo
        ? {
            label: '撤销',
            run: () =>
              void get()
                .restoreQueueItems(removed)
                .then(() => {
                  if (before.playing && !get().playing) void get().togglePlay();
                }),
          }
        : undefined
    );
  },

  restoreQueueItems: async (items, at) => {
    if (items.length === 0) return;
    const wasEmpty = get().queueItems.length === 0;
    let snap: Awaited<ReturnType<typeof window.meloharbor.queueSetTracks>>;
    if (wasEmpty) {
      snap = await window.meloharbor.queueSetTracks(
        items.map((q) => q.trackId),
        get().currentTrack?.trackId ?? null,
        items[0].origin
      );
    } else {
      snap = await window.meloharbor.queueEnqueue(items.map((q) => q.trackId), 'end', items[0].origin);
      const last = snap.items.length - 1;
      if (items.length === 1 && at !== undefined && at < last) {
        snap = await window.meloharbor.queueReorder(last, Math.max(0, at));
      }
    }
    set((s) => ({
      queueEpoch: snap.queueEpoch,
      queueItems: snap.items,
      currentQueueItemId: wasEmpty ? snap.currentQueueItemId : s.currentQueueItemId,
      aiProposal: null,
    }));
    recomputePlannedNext({ forceReplan: true, triggerPreload: true });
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
      rt.suppressedBackendQueueEpoch = snap.queueEpoch;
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
      rt.reorderQueueInFlight ||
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

    rt.reorderQueueInFlight = true;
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
      rt.reorderQueueInFlight = false;
    }
  },

  toggleFavorite: async (trackId, trackHint) => {
    if (rt.inFlightFavoriteTrackIds.has(trackId)) return;
    rt.inFlightFavoriteTrackIds.add(trackId);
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
      rt.inFlightFavoriteTrackIds.delete(trackId);
    }
  },

  // ---- Providers (M3) ----

    ...(createProvidersAiOverlaysSlice(set, get, sliceCallbacks) as Pick<
      PlayerStoreState,
      | 'loadDailyRecommendations'
      | 'loginProvider'
      | 'syncProviderPlaylists'
      | 'syncAllProviders'
      | 'logoutProvider'
      | 'logoutAllAccounts'
      | 'askAiCopilot'
      | 'previewAiCandidate'
      | 'stopAiPreview'
      | 'applyAiProposal'
      | 'undoAiProposal'
      | 'toggleDesktopLyrics'
      | 'toggleDesktopLyricsLock'
      | 'toggleMiniCapsule'
      | 'toggleTaskbarWidget'
      | 'translateCurrentTrackLyrics'
      | 'toggleLyricTranslation'
      | 'setSleepTimer'
      | 'scanWallpaperEngine'
      | 'sampleAudioMetrics'
      | 'refreshWallpaperState'
      | 'toggleWallpaperMode'
      | 'refreshStageGateway'
      | 'configureStageGateway'
      | 'rotateStageGatewayCode'
      | 'openSongNotesModal'
      | 'closeSongNotesModal'
      | 'setWrappedModalOpen'
      | 'setBatchEnrichModalOpen'
      | 'refreshTrackNotes'
      | 'refreshNavidromeStatus'
      | 'refreshSyncStatus'
      | 'runCloudSync'
    >),

    ...(createModsSlice(set, get, sliceCallbacks) as Pick<
      PlayerStoreState,
      | 'refreshMeloMods'
      | 'setPendingModInspect'
      | 'inspectAndPromptModFile'
      | 'setModSearchPrefillKeyword'
      | 'setModSearchPrefill'
      | 'navigateToLibraryTab'
      | 'clearLibraryNavigationTarget'
      | 'playExternalModStream'
      | 'playModTrackCandidate'
      | 'playModQueue'
      | 'enqueueModTrack'
      | 'importExternalModTracks'
      | 'removeExternalModTrack'
      | 'clearExternalModTracks'
    >),

    ...(createUpdaterProfileVipSlice(set, get, sliceCallbacks) as Pick<
      PlayerStoreState,
      | 'runProviderDiagnostics'
      | 'markOnboardingSeen'
      | 'resetOnboardingGuides'
      | 'setUpdateModalOpen'
      | 'dismissUpdateBanner'
      | 'refreshUpdaterState'
      | 'checkForUpdates'
      | 'downloadUpdate'
      | 'cancelUpdateDownload'
      | 'installUpdateAndRestart'
      | 'skipAvailableUpdate'
      | 'updateUpdaterSettings'
      | 'updateUserProfile'
      | 'saveUserAvatarDataUrl'
      | 'clearUserAvatar'
      | 'importProfileFromProvider'
      | 'closeVipTrialPrompt'
      | 'suspendVipAlternativeAutoPlayTimer'
      | 'cancelVipAlternativeAutoPlay'
      | 'triggerVipTrialAlternativePrompt'
      | 'continuePlayingTrialPreview'
      | 'playAlternativeTrack'
      | 'webSetGatewayUrl'
      | 'webRestoreFolderPermissions'
    >),
  };
});
