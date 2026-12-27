// SPDX-License-Identifier: GPL-3.0-only

import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_MASTER_FX_SETTINGS,
  TRUE_SYNC_ALIGNER_VERSION,
  computeLyricsStructureHash,
} from '@meloharbor/shared';
import { playbackClock } from '../../audio/playbackClock';
import { SOUNDSCAPE_RECIPES } from '../../audio/SoundscapeMixer';
import { runTrueSyncCalibrationOrAlignment } from '../../lyrics/trueSyncPipeline';
import { playerRuntime as rt } from './runtime';
import {
  cancelPendingVocalAlignment,
  computeDiscreteLyricState,
  hasStudioVerbatimLyrics,
  preserveConcurrentTranslations,
  pushDesktopLyricAnchor,
  resolvePlayableUrl,
} from './lyricHelpers';
import type { PlayerStoreState, StoreGet, StoreSet, StoreSliceCallbacks } from './types';

/** Side drawers and player popovers share the right edge, so opening one closes all the others. */
const CLOSED_PANELS = {
  scenePanelOpen: false,
  sceneLiveScrubbing: false,
  mePanelOpen: false,
  queueOpen: false,
  aiDrawerOpen: false,
  stemPopoverOpen: false,
  soundscapePopoverOpen: false,
  immersivePopoverOpen: false,
};

const TOAST_MS = 3600;
/** A toast with a button stays long enough to be read and reached. */
const ACTION_TOAST_MS = 6500;
const toastTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function createAudioCalibrationSlice(
  set: StoreSet,
  get: StoreGet,
  _cb: StoreSliceCallbacks
): Partial<PlayerStoreState> {
  return {
  pushToast: (message, tone = 'info', action) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    // Two at most. One that offers a way back outlives plain messages
    set((s) => {
      const kept = s.toasts.filter((t) => t.action).pop() ?? s.toasts[s.toasts.length - 1];
      return { toasts: [...(kept ? [kept] : []), action ? { id, message, tone, action } : { id, message, tone }] };
    });
    toastTimers.set(id, setTimeout(() => get().dismissToast(id), action ? ACTION_TOAST_MS : TOAST_MS));
  },

  // A pointer on any toast stops them all: if one above it left, the one being reached for would slide away
  holdToasts: (held) => {
    toastTimers.forEach((timer) => clearTimeout(timer));
    if (held) return;
    for (const { id, action } of get().toasts) {
      toastTimers.set(id, setTimeout(() => get().dismissToast(id), action ? TOAST_MS : TOAST_MS / 2));
    }
  },

  dismissToast: (id) => {
    clearTimeout(toastTimers.get(id));
    toastTimers.delete(id);
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },
  setBackdropLuminance: (lum) => set({ backdropLuminance: lum }),
  setAdaptiveCoverHex: (hex) => set({ adaptiveCoverHex: hex }),
  setLocalWeather: (weather) => set({ localWeather: weather }),
  setStageWorkbenchOpen: (open) => set({ stageWorkbenchOpen: open }),
  setStemPopoverOpen: (open) =>
    set(open ? { ...CLOSED_PANELS, stemPopoverOpen: true } : { stemPopoverOpen: false }),
  setSoundscapePopoverOpen: (open) =>
    set(open ? { ...CLOSED_PANELS, soundscapePopoverOpen: true } : { soundscapePopoverOpen: false }),
  setImmersivePopoverOpen: (open) =>
    set(open ? { ...CLOSED_PANELS, immersivePopoverOpen: true } : { immersivePopoverOpen: false }),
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
    if (!track || !rt.audioEngine) return;

    if (clamped === 0) {
      rt.audioEngine.applyPitchFallbackSemitones(0);
      if (track.source === 'local' && track.filePath) {
        const origUrl = await window.meloharbor.toLocalMediaUrl(track.filePath);
        await rt.audioEngine.applyPitchShiftedUrl(origUrl);
      }
      st.pushToast('已恢复原调 (0 半音)', 'info');
      return;
    }

    try {
      const res = await window.meloharbor.analysisRenderPitchShift(track.trackId, clamped);
      if (res.ok && res.shiftedUrl) {
        await rt.audioEngine.applyPitchShiftedUrl(res.shiftedUrl);
        st.pushToast(
          `保速升降调已生效：${clamped > 0 ? `+${clamped}` : clamped} 半音 (FFmpeg librubberband)`,
          'success'
        );
        return;
      }
    } catch {
      // fallback below
    }

    rt.audioEngine.applyPitchFallbackSemitones(clamped);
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
      rt.audioEngine?.pause();
      if (st.currentTrack) {
        const nextSt = await window.meloharbor.hifiLoadAndPlay(
          st.currentTrack.trackId,
          playbackClock.getRawMediaTimeSec()
        );
        if (get().playbackEpoch === st.playbackEpoch) {
          if (nextSt.active) rt.hifiTrackId = st.currentTrack.trackId;
          set({ hifiStatus: nextSt, playing: nextSt.active });
        }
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
    rt.activeVocalAlignAbort = abortCtrl;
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
    if (!rt.audioEngine) return null;
    return rt.audioEngine.startCalibrationMetronome();
  },

  stopCalibrationBeat: () => {
    rt.audioEngine?.stopCalibrationMetronome();
  },

  getActiveOutputDeviceKey: () => {
    return rt.audioEngine?.getActiveDeviceKey() || get().settings.audio.outputDeviceId || 'default';
  },

  saveCalibratedDeviceLatencyMs: async (latencyTrimMs) => {
    const clamped = Math.max(-300, Math.min(600, Math.round(latencyTrimMs)));
    const st = get();
    const deviceKey = rt.audioEngine?.getActiveDeviceKey() || st.settings.audio.outputDeviceId || 'default';
    const nextMap = {
      ...(st.settings.audio.deviceLatencyMap ?? {}),
      [deviceKey]: clamped,
    };
    await st.updateAudioSettings({
      outputLatencyTrimMs: clamped,
      deviceLatencyMap: nextMap,
    });
    if (rt.audioEngine) {
      playbackClock.setOutputLatencySec(rt.audioEngine.computeOutputLatencySec());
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
    set((s) =>
      open
        ? { ...CLOSED_PANELS, scenePanelOpen: true, sceneLiveScrubbing: s.sceneLiveScrubbing }
        : { scenePanelOpen: false, sceneLiveScrubbing: false }
    ),

  setSceneLiveScrubbing: (active) => set({ sceneLiveScrubbing: active }),

  setMePanelOpen: (open) =>
    set(open ? { ...CLOSED_PANELS, mePanelOpen: true } : { mePanelOpen: false, meCenterTarget: null }),

  openScenePanel: (tab, options) =>
    set({
      ...CLOSED_PANELS,
      scenePanelOpen: true,
      scenePanelTab: tab,
      scenePanelFocusAiApiKey: Boolean(options?.focusAiApiKey),
    }),

  consumeScenePanelTab: () => set({ scenePanelTab: null, scenePanelFocusAiApiKey: false }),

  openMeCenter: (tab, options) =>
    set({
      ...CLOSED_PANELS,
      mePanelOpen: true,
      meCenterTarget: {
        tab,
        focusAiApiKey: Boolean(options?.focusAiApiKey),
        nonce: Date.now(),
      },
    }),

  clearMeCenterTarget: () => set({ meCenterTarget: null }),

  setQueueOpen: (open) =>
    set(open ? { ...CLOSED_PANELS, queueOpen: true } : { queueOpen: false }),

  setStageDirectoryOpen: (open) => set({ stageDirectoryOpen: open }),

  setCommandBarOpen: (open) => set({ commandBarOpen: open }),
  setAiDrawerOpen: (open) =>
    set(open ? { ...CLOSED_PANELS, aiDrawerOpen: true } : { aiDrawerOpen: false }),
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
  };
}
