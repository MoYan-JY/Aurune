// SPDX-License-Identifier: GPL-3.0-only

import type { AppSettings, Playlist, QueueItem, Track, VisualSettings } from '@meloharbor/shared';
import {
  BUILTIN_LYRIC_LAYERS,
  BUILTIN_STAGE_MODE_IDS,
  STAGE_MODE_MANIFEST,
  analyzeTrackRhythmAndEmotion,
  selectAutoStageForTrack,
} from '@meloharbor/shared';
import { beatClockPublisher, playbackClock } from '../../audio/playbackClock';
import { listRegisteredStageModes } from '../../stage/registry';
import {
  MAX_RECENT_AUTO_STAGE_KEYS,
  SETTINGS_PERSIST_DEBOUNCE_MS,
  playerRuntime as rt,
} from './runtime';
import { cancelPendingVocalAlignment, pushDesktopLyricAnchor } from './lyricHelpers';
import {
  mergeWithModLibrary,
  safeDecodeModPlaylistName,
  savePersistedModImportedTracks,
} from './modLibraryHelpers';
import { stopHiFiOutput } from './playbackPosition';
import { flushPendingAudioPersist, flushPendingVisualPersist } from './settingsPersist';
import type { PlayerStoreState, StoreGet, StoreSet, StoreSliceCallbacks } from './types';

export function createLibrarySettingsSlice(
  set: StoreSet,
  get: StoreGet,
  cb: StoreSliceCallbacks
): Partial<PlayerStoreState> {
  return {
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
      cb.recomputePlannedNext({ forceReplan: false, triggerPreload: false });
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
      cb.cancelPendingAutoSkip(true);
      cancelPendingVocalAlignment();
      rt.audioEngine?.pause(true);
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
      await stopHiFiOutput(set, get);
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
    cb.recomputePlannedNext({ forceReplan: false, triggerPreload: true });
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
        cb.cancelPendingAutoSkip(true);
        cancelPendingVocalAlignment();
        rt.audioEngine?.pause(true);
        playbackClock.reset();
      }
      cb.recomputePlannedNext({ forceReplan: false, triggerPreload: true });
      get().pushToast(`已删除 Mod 歌单「${name || plName}」`, 'info');
      return;
    }
    const target = get().playlists.find((p) => p.playlistId === playlistId);
    const prevCurrentId = get().currentTrack?.trackId ?? null;
    await window.meloharbor.playlistDelete(playlistId);
    await Promise.all([get().refreshLibrary(), get().refreshQueue()]);
    if (prevCurrentId && !get().currentTrack) {
      cancelPendingVocalAlignment();
      rt.audioEngine?.pause(true);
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
      await stopHiFiOutput(set, get);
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
      cb.recomputePlannedNext({ forceReplan: false, triggerPreload: true });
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
      cb.recomputePlannedNext({ forceReplan: false, triggerPreload: true });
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
    cb.recomputePlannedNext({ forceReplan: false, triggerPreload: true });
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
    // 「自动搭配」和「每首歌随机」都会在换歌时换场景，只留用户后打开的那个
    if (normalizedPatch.randomModePerSong === true && normalizedPatch.autoStageMatch === undefined) {
      normalizedPatch.autoStageMatch = false;
    } else if (normalizedPatch.autoStageMatch === true && normalizedPatch.randomModePerSong === undefined) {
      normalizedPatch.randomModePerSong = false;
    }

    const nextVisual = { ...cur.visual, ...normalizedPatch };
    const seq = ++rt.visualUpdateSeq;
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
    rt.pendingVisualPersist = nextVisual;
    rt.pendingVisualSeq = seq;
    if (rt.visualPersistTimer) clearTimeout(rt.visualPersistTimer);
    if (normalizedPatch.autoStageMatch === true && !cur.visual.autoStageMatch) {
      queueMicrotask(() => {
        void get().applyAutoStageForCurrentTrack({ silent: false });
      });
    }
    return new Promise<void>((resolve) => {
      rt.visualPersistResolvers.push(resolve);
      rt.visualPersistTimer = setTimeout(() => {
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
    const isSameTrackRefinement = Boolean(options?.onlyIfArchetypeChanged && rt.lastAutoStageTrackId === track.trackId);
    const nextNonce = isSameTrackRefinement ? rt.autoStageRotationNonce : rt.autoStageRotationNonce + 1;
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
      recentStageKeys: rt.recentAutoStageKeys,
      rotationNonce: nextNonce,
      includeLayeredMix: true,
      gpuClass: st.gpuInfo?.gpuClass,
    });
    if (isSameTrackRefinement && matched.archetype === rt.lastAutoStageArchetype) {
      return;
    }
    rt.autoStageRotationNonce = nextNonce;
    rt.lastAutoStageTrackId = track.trackId;
    rt.lastAutoStageArchetype = matched.archetype;
    if (matched.stageKey) {
      const idx = rt.recentAutoStageKeys.indexOf(matched.stageKey);
      if (idx >= 0) rt.recentAutoStageKeys.splice(idx, 1);
      rt.recentAutoStageKeys.push(matched.stageKey);
      if (rt.recentAutoStageKeys.length > MAX_RECENT_AUTO_STAGE_KEYS) {
        rt.recentAutoStageKeys.splice(0, rt.recentAutoStageKeys.length - MAX_RECENT_AUTO_STAGE_KEYS);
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
    const seq = ++rt.audioUpdateSeq;
    rt.audioEngine?.applySettings(nextAudio);
    // Optimistically update UI state immediately so sliders & checkboxes respond in 0ms on Desktop/Web & Android
    set({ settings: { ...cur, audio: nextAudio } });
    if (playModeChanged) {
      cb.recomputePlannedNext({ forceReplan: true, triggerPreload: true });
    }
    rt.pendingAudioPersist = nextAudio;
    rt.pendingAudioSeq = seq;
    if (rt.audioPersistTimer) clearTimeout(rt.audioPersistTimer);
    return new Promise<void>((resolve) => {
      rt.audioPersistResolvers.push(resolve);
      rt.audioPersistTimer = setTimeout(() => {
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
  };
}
