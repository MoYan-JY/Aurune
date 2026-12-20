// SPDX-License-Identifier: GPL-3.0-only

import {
  resolveVipCrossSourceModConfig,
  selectAutoPlayAlternativeCandidate,
} from '@meloharbor/shared';
import { playerRuntime as rt } from './runtime';
import { PROVIDER_DISPLAY_LABEL } from './lyricHelpers';
import type { PlayerStoreState, StoreGet, StoreSet, StoreSliceCallbacks } from './types';

export function createUpdaterProfileVipSlice(
  set: StoreSet,
  get: StoreGet,
  cb: StoreSliceCallbacks
): Partial<PlayerStoreState> {
  return {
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
    rt.pendingPlayRequestSeq += 1;
    cb.cancelPendingAutoSkip(true);
    cb.cancelPendingVipAutoPlay();
    set({ vipTrialPrompt: null, resolvingTrack: null });
  },

  suspendVipAlternativeAutoPlayTimer: () => {
    cb.suspendPendingVipAutoPlayTimer();
  },

  cancelVipAlternativeAutoPlay: (reason = 'user_button') => {
    cb.cancelPendingVipAutoPlay(reason);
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
    cb.cancelPendingAutoSkip(false);
    cb.cancelPendingVipAutoPlay();
    const myPromptSeq = ++rt.vipPromptSeq;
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
      cb.scheduleUnplayableAutoSkip(track, noMatchReason, options?.expectedEpoch, {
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
        cb.cancelPendingAutoSkip(false);
        cb.cancelPendingVipAutoPlay();
        const delayMs = latestVipCfg.autoPlayDelaySec * 1000;
        const myAutoPlayToken = ++rt.vipAutoPlayToken;
        autoPlayPayload = {
          candidate: autoPlayCandidate,
          expiresAtMs: Date.now() + delayMs,
          delayMs,
          minSimilarity: latestVipCfg.autoPlayMinSimilarity,
        };
        rt.vipAutoPlayTimer = setTimeout(() => {
          rt.vipAutoPlayTimer = null;
          if (rt.vipAutoPlayToken !== myAutoPlayToken) return;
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
            cb.cancelPendingVipAutoPlay();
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
    const myReqSeq = ++rt.pendingPlayRequestSeq;
    cb.cancelPendingAutoSkip(true);
    cb.cancelPendingVipAutoPlay();
    set({ vipTrialPrompt: null, resolvingTrack: null });
    if (prompt.pendingListPlay) {
      const { trackIds, startTrackId, origin, goToStage, playbackSource } = prompt.pendingListPlay;
      const nativeTrackIds = trackIds.filter((id) => !id.startsWith('mod:'));
      if (nativeTrackIds.length === 0) return;
      const snap = await window.meloharbor.queueSetTracks(nativeTrackIds, startTrackId, origin);
      if (rt.pendingPlayRequestSeq !== myReqSeq) return;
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
    const myReqSeq = ++rt.pendingPlayRequestSeq;
    const promptSnap = get().vipTrialPrompt;
    rt.activeAlternativeTrackId = candidate.track.trackId;
    cb.cancelPendingAutoSkip(true);
    cb.cancelPendingVipAutoPlay();
    set({ vipTrialPrompt: null, resolvingTrack: null });
    await get().refreshLibrary();
    if (rt.pendingPlayRequestSeq !== myReqSeq) return;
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
        if (rt.pendingPlayRequestSeq !== myReqSeq) return;
      }
      const prevIds = new Set(get().queueItems.map((q) => q.queueItemId));
      const snap = await window.meloharbor.queueEnqueue([candidate.track.trackId], 'next', 'manual');
      if (rt.pendingPlayRequestSeq !== myReqSeq) return;
      const inserted =
        snap.items.find((q) => !prevIds.has(q.queueItemId) && q.trackId === candidate.track.trackId) ??
        snap.items.find((q) => q.trackId === candidate.track.trackId);
      const latestQueue = get().queueItems;
      const hasModInQueue = latestQueue.some((q) => q.trackId.startsWith('mod:'));
      if (hasModInQueue && inserted) {
        rt.suppressedBackendQueueEpoch = snap.queueEpoch;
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
}
