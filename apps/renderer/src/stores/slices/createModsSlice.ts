// SPDX-License-Identifier: GPL-3.0-only

import type { ModSourceTrackCandidate, ParsedLyrics, QueueItem, Track } from '@meloharbor/shared';
import {
  buildMasterFxFromPreset,
  isAllowedModStreamUrl,
  mergeTracksBySong,
  resolveVipCrossSourceModConfig,
} from '@meloharbor/shared';
import { resolveCurrentQueueIndex } from '../../utils/playbackQueuePlanner';
import { playbackClock } from '../../audio/playbackClock';
import { getModRuntime, resolveModLyricsFallback } from '../../mods/modRuntimeBridge';
import {
  getStageModeEntry,
  listRegisteredStageModes,
  registerDynamicStageMode,
  unregisterDynamicStageMode,
} from '../../stage/registry';
import { playerRuntime as rt } from './runtime';
import {
  cancelPendingVocalAlignment,
  computeDiscreteLyricState,
  pushDesktopLyricAnchor,
} from './lyricHelpers';
import {
  buildModScopedQueueItems,
  buildSyntheticModTrackFromCandidate,
  clearPendingBackendCurrentQueueItem,
  mergeWithModLibrary,
  nextModQueueSlotId,
  resolveModTrackOrigin,
  savePersistedModImportedTracks,
} from './modLibraryHelpers';
import type { ModImportedTrackEntry, PageId, PlayerStoreState, StoreGet, StoreSet, StoreSliceCallbacks } from './types';

export function createModsSlice(
  set: StoreSet,
  get: StoreGet,
  cb: StoreSliceCallbacks
): Partial<PlayerStoreState> {
  return {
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
      cb.cancelPendingVipAutoPlay();
      if (get().pendingAutoSkip?.source === 'mod_no_match') {
        cb.cancelPendingAutoSkip(false);
      }
      if (get().vipTrialPrompt?.open) {
        set({ vipTrialPrompt: null });
      }
    } else {
      if (!refreshedVipCfg.autoPlayHighSimilarity) {
        cb.cancelPendingVipAutoPlay();
      }
      if (!refreshedVipCfg.autoSkipOnNoMatch && get().pendingAutoSkip?.source === 'mod_no_match') {
        cb.cancelPendingAutoSkip(false);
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
    cb.cancelPendingAutoSkip(!isAutoSkip);
    cb.cancelPendingVipAutoPlay();
    if (get().vipTrialPrompt) {
      set({ vipTrialPrompt: null });
    }
    if (!rt.audioEngine) {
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
      const failEpoch = rt.audioEngine.beginTrackSwitch(
        Math.max(get().playbackEpoch, rt.audioEngine.getPlaybackEpoch()) + 1,
        0,
        failTrack.durationMs / 1000,
        false
      );
      rt.audioEngine.pause(true);
      set({
        playbackEpoch: failEpoch,
        currentQueueItemId: effectiveQueueItemId,
        currentTrack: failTrack,
        playing: false,
        lyrics: null,
        activeLyricIndex: -1,
      });
      cb.recomputePlannedNext({ forceReplan: true, triggerPreload: true });
      cb.scheduleUnplayableAutoSkip(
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
      const failEpoch = rt.audioEngine.beginTrackSwitch(
        Math.max(get().playbackEpoch, rt.audioEngine.getPlaybackEpoch()) + 1,
        0,
        failTrack.durationMs / 1000,
        false
      );
      rt.audioEngine.pause(true);
      set({
        playbackEpoch: failEpoch,
        currentQueueItemId: effectiveQueueItemId,
        currentTrack: failTrack,
        playing: false,
        lyrics: null,
        activeLyricIndex: -1,
      });
      cb.recomputePlannedNext({ forceReplan: true, triggerPreload: true });
      cb.scheduleUnplayableAutoSkip(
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
    rt.currentPlayedTrackId = null;
    rt.currentPlayStartedAt = 0;

    const estDurSec = syntheticTrack.durationMs / 1000;
    const myEpoch = rt.audioEngine.beginTrackSwitch(
      Math.max(get().playbackEpoch, rt.audioEngine.getPlaybackEpoch()) + 1,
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
    if (rt.audioEngine.getPlaybackEpoch() !== myEpoch) return false;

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
    cb.recomputePlannedNext({ forceReplan: true, triggerPreload: false });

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
    rt.lastSmtcTrackId = syntheticTrack.trackId;
    rt.lastSmtcDurationSec = estDurSec;
    rt.lastSmtcSyncedPosSec = 0;
    rt.lastSmtcSyncedAt = Date.now();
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
      return rt.audioEngine!.loadAndPlay({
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
      rt.consecutiveAutoSkipCount = 0;
      void rt.preloadStandbyTrigger?.();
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
              rt.consecutiveAutoSkipCount = 0;
              void rt.preloadStandbyTrigger?.();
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
      cb.scheduleUnplayableAutoSkip(
        syntheticTrack,
        `Mod 音源《${syntheticTrack.title}》播放失败或暂无可用音源（${firstErr instanceof Error ? firstErr.message : String(firstErr)}）`,
        myEpoch
      );
      return false;
    }
  },

  playModTrackCandidate: async (modId, candidate, opts = {}) => {
    cb.cancelPendingAutoSkip(!opts.isAutoSkip);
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
      rt.playHistoryStack = [];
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
      rt.audioEngine?.pause(true);
      const failEpoch = rt.audioEngine
        ? rt.audioEngine.beginTrackSwitch(
            Math.max(latestSt.playbackEpoch, rt.audioEngine.getPlaybackEpoch()) + 1,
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
      cb.recomputePlannedNext({ forceReplan: true, triggerPreload: true });
      cb.scheduleUnplayableAutoSkip(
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
    cb.cancelPendingAutoSkip(true);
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
    rt.playHistoryStack = [];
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
    cb.recomputePlannedNext({ forceReplan: true, triggerPreload: true });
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
    cb.recomputePlannedNext({ forceReplan: false, triggerPreload: false });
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
    cb.recomputePlannedNext({ forceReplan: false, triggerPreload: false });
  },
  };
}
