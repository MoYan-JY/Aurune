// SPDX-License-Identifier: GPL-3.0-only

import type { ProviderId, Track } from '@meloharbor/shared';
import { DEFAULT_APP_SETTINGS, buildHybridDailyRecommendations, getLocalDateKey } from '@meloharbor/shared';
import { SOUNDSCAPE_RECIPES } from '../../audio/SoundscapeMixer';
import { playerRuntime as rt } from './runtime';
import { resolvePlayableUrl } from './lyricHelpers';
import type { PlayerStoreState, StoreGet, StoreSet, StoreSliceCallbacks } from './types';

export function createProvidersAiOverlaysSlice(
  set: StoreSet,
  get: StoreGet,
  cb: StoreSliceCallbacks
): Partial<PlayerStoreState> {
  return {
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

    const reqSeq = ++rt.dailyRecommendReqSeq;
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
      if (rt.dailyRecommendReqSeq !== reqSeq) return;
      set({
        dailyRecommendations: result,
        dailyRecommendationsLoading: false,
        dailyRecommendationsSeed: result.seed,
      });
    } catch {
      if (rt.dailyRecommendReqSeq !== reqSeq) return;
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
    rt.pendingPlayRequestSeq += 1;
    cb.cancelPendingAutoSkip(true);
    cb.cancelPendingVipAutoPlay();
    rt.dailyRecommendReqSeq += 1;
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
    rt.pendingPlayRequestSeq += 1;
    cb.cancelPendingAutoSkip(true);
    cb.cancelPendingVipAutoPlay();
    rt.dailyRecommendReqSeq += 1;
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
    if (!rt.audioEngine) return;
    const resolved = await resolvePlayableUrl(track, get().playbackEpoch);
    if (!resolved.url) {
      get().pushToast(resolved.reason || '该候选曲目无法试听', 'warn');
      return;
    }
    await rt.audioEngine.startPreview(track, resolved.url, get().settings.ai.defaultPreviewSec || 15);
  },

  stopAiPreview: () => {
    rt.audioEngine?.stopPreview(true);
  },

  applyAiProposal: async (trackIds) => {
    const st = get();
    if (!st.aiProposal) return;
    rt.audioEngine?.stopPreview(true);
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
    cb.recomputePlannedNext({ forceReplan: true, triggerPreload: true });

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
    cb.recomputePlannedNext({ forceReplan: true, triggerPreload: true });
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
    if (!rt.audioEngine) {
      return { bass: 0, mid: 0, treble: 0, energy: 0, bins: new Uint8Array(1024) };
    }
    return rt.audioEngine.sampleRealtimeMetrics();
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

  runCloudSync: async () => {
    const res = await window.meloharbor.syncRunNow();
    if (res.ok && res.pulled > 0) {
      // Visual settings may have come from another device; without this the next change here would undo them.
      const settings = await window.meloharbor.getSettings().catch(() => null);
      if (settings) set({ settings });
    }
    await get().refreshSyncStatus();
    return res;
  },
  };
}
