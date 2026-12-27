// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Command, Download, FolderCheck, Home, Library, Loader2, Maximize2, Minimize2, Minus, Orbit, RefreshCw, SkipForward, SlidersHorizontal, Sparkles, Square, User, X } from 'lucide-react';
import { getBackgroundLayerMeta, getLyricLayerMeta, resolveLyricFontCss, resolveStageModeMeta } from '@meloharbor/shared';
import { bumpCustomFontRevision, syncCustomFontsToDocument } from './utils/customFontLoader';
import {
  applyPwaUpdate,
  canInstallPwa,
  hasPwaUpdateReady,
  subscribePwaState,
  triggerPwaInstall,
} from './bridge/initBridge';
import { StageBackdrop } from './stage/StageBackdrop';
import { resolveEffectiveVisualTier } from './stage/stagePerfGovernor';
import { HomePage } from './pages/HomePage';
import { LibraryPage } from './pages/LibraryPage';
import { StagePage } from './pages/StagePage';
import { PlayerBar } from './components/PlayerBar';
import { AURUNE_MARK } from './components/auruneMark';
import { HeaderQuickSearch } from './components/HeaderQuickSearch';
import { SectionErrorBoundary } from './components/AppErrorBoundary';
import { ScenePanel } from './components/ScenePanel';
import { MeCenterDrawer } from './components/MeCenterDrawer';
import { QueueDrawer } from './components/QueueDrawer';
import { AiCopilotDrawer } from './components/AiCopilotDrawer';
import { PerformanceHud } from './components/PerformanceHud';
import { CommandBar } from './command-bar/CommandBar';
import { LyricPosterModal } from './lyrics/LyricPosterModal';
import { StageWorkbenchModal } from './components/StageWorkbenchModal';
import { goToAdjacentScene, rerollScene } from './components/scene-library/sceneActions';
import { StemMixerPopover } from './components/StemMixerPopover';
import { SoundscapePopover } from './components/SoundscapePopover';
import { ImmersiveAudioPopover } from './components/ImmersiveAudioPopover';
import { AcousticLabModal } from './components/AcousticLabModal';
import { SongNotesModal } from './components/SongNotesModal';
import { HarborWrappedModal } from './components/HarborWrappedModal';
import { BatchEnrichModal } from './components/BatchEnrichModal';
import { UpdateModal } from './components/UpdateModal';
import { VipTrialAlternativeModal } from './components/VipTrialAlternativeModal';
import { ProviderQrLoginModal } from './components/ProviderQrLoginModal';
import {
  ANDROID_PRIVACY_CONSENT_KEY,
  AndroidPrivacyConsentModal,
  hasAndroidPrivacyConsent,
} from './components/AndroidPrivacyConsentModal';
import { AndroidImmersiveMicroHud } from './components/AndroidImmersiveMicroHud';
import { resolveAndroidImmersiveStageState } from './components/androidImmersiveMicroHudModel';
import { getModRuntime, useModRuntimeSnapshot } from './mods/modRuntimeBridge';
import { ModPermissionConfirmModal } from './mods/ModPermissionConfirmModal';
import { ModSlotHost } from './mods/ModSlotHost';
import { getAudioCraftEngine } from './audio/AudioCraftEngine';
import { beatClockPublisher, playbackClock } from './audio/playbackClock';
import { useAnimatedPresence, useRetainedPresence } from './hooks/useAnimatedPresence';
import { ToastList } from './components/ToastList';
import { HoverTips } from './components/ui/HoverTips';
import { ContextMenuHost, closeContextMenu } from './components/ui/ContextMenu';
import { ShortcutSheet } from './components/ui/ShortcutSheet';
import { usePlayerStore } from './stores/usePlayerStore';
import { scrollActivePageToTop, tapHaptic, useAndroidSheetSwipeDismiss } from './hooks/useMobileUx';
import { extractCoverAccentColor } from './utils/coverPalette';

function isTextEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) {
    const t = (el.type || 'text').toLowerCase();
    return (
      t === 'text' ||
      t === 'search' ||
      t === 'password' ||
      t === 'email' ||
      t === 'url' ||
      t === 'tel' ||
      t === 'number'
    );
  }
  return false;
}

function isArrowNavControl(el: EventTarget | null): boolean {
  if (!(el instanceof Element)) return false;
  if (isTextEditableElement(el)) return true;
  if (el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) return true;
  return Boolean(
    el.closest(
      'input,textarea,select,[data-arrow-nav],[contenteditable=""],[contenteditable="true"],[role="slider"],[role="listbox"],[role="menu"],[role="tablist"],[role="radiogroup"],[role="combobox"]'
    )
  );
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = (hex || '#e6c37a').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return [230, 195, 122];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Left-to-right order of the main navigation. */
const PAGE_ORDER = ['home', 'library', 'stage'];

const UnplayableAutoSkipPill: React.FC = () => {
  const pendingAutoSkip = usePlayerStore((s) => s.pendingAutoSkip);
  const cancelAutoSkip = usePlayerStore((s) => s.cancelAutoSkip);
  const skipNowFromAutoSkip = usePlayerStore((s) => s.skipNowFromAutoSkip);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!pendingAutoSkip) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [pendingAutoSkip]);

  if (!pendingAutoSkip) return null;
  const remainingSec = Math.max(1, Math.ceil((pendingAutoSkip.expiresAtMs - nowMs) / 1000));

  return (
    <div
      data-testid="auto-skip-countdown-pill"
      className="mh-liquid-surface mh-pop-in"
      style={{
        pointerEvents: 'auto',
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        justifyContent: 'center',
        gap: 10,
        padding: '9px 14px',
        borderRadius: 16,
        border: '1px solid rgba(241, 165, 118, 0.52)',
        background: 'linear-gradient(155deg, rgba(46, 28, 18, 0.90), rgba(14, 11, 10, 0.92))',
        boxShadow: '0 16px 38px rgba(0, 0, 0, 0.52)',
        color: '#fffdf8',
        fontSize: 12.5,
        maxWidth: 'min(580px, 92vw)',
      }}
    >
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
        <AlertTriangle size={15} color="#f5be95" style={{ flexShrink: 0 }} />
        <span style={{ lineHeight: 1.4 }}>
          {pendingAutoSkip.reason} · <strong style={{ color: '#f5be95' }}>{remainingSec}s</strong> 后无操作将自动跳过《{pendingAutoSkip.title}》
        </span>
      </div>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
        <button
          type="button"
          data-testid="auto-skip-now-btn"
          className="mh-btn mh-btn-gold"
          style={{ fontSize: 11.5, padding: '4px 10px', borderRadius: 999 }}
          onClick={() => void skipNowFromAutoSkip()}
        >
          <SkipForward size={12} /> 立即下一首
        </button>
        <button
          type="button"
          data-testid="auto-skip-cancel-btn"
          className="mh-btn mh-btn-ghost"
          style={{ fontSize: 11.5, padding: '4px 10px', borderRadius: 999 }}
          onClick={() => cancelAutoSkip()}
        >
          取消跳过
        </button>
      </div>
    </div>
  );
};

export const App: React.FC = () => {
  const bootstrap = usePlayerStore((s) => s.bootstrap);
  const page = usePlayerStore((s) => s.page);
  // Which way the navigation moved, so the new page can come in from that side (0 = first page shown)
  const [pageNav, setPageNav] = useState<{ page: typeof page; dir: -1 | 0 | 1 }>({ page, dir: 0 });
  if (pageNav.page !== page) {
    setPageNav({ page, dir: PAGE_ORDER.indexOf(page) > PAGE_ORDER.indexOf(pageNav.page) ? 1 : -1 });
  }
  const playing = usePlayerStore((s) => s.playing);
  const scenePanelOpen = usePlayerStore((s) => s.scenePanelOpen);
  const sceneLiveScrubbing = usePlayerStore((s) => s.sceneLiveScrubbing);
  const mePanelOpen = usePlayerStore((s) => s.mePanelOpen);
  const queueOpen = usePlayerStore((s) => s.queueOpen);
  const stageDirectoryOpen = usePlayerStore((s) => s.stageDirectoryOpen);
  const commandBarOpen = usePlayerStore((s) => s.commandBarOpen);
  const aiDrawerOpen = usePlayerStore((s) => s.aiDrawerOpen);
  const lyricPosterOpen = usePlayerStore((s) => s.lyricPosterOpen);
  const stageWorkbenchOpen = usePlayerStore((s) => s.stageWorkbenchOpen);
  const stemPopoverOpen = usePlayerStore((s) => s.stemPopoverOpen);
  const soundscapePopoverOpen = usePlayerStore((s) => s.soundscapePopoverOpen);
  const immersivePopoverOpen = usePlayerStore((s) => s.immersivePopoverOpen);
  const acousticLabOpen = usePlayerStore((s) => s.acousticLabOpen);
  const songNotesModalOpen = usePlayerStore((s) => s.songNotesModalOpen);
  const wrappedModalOpen = usePlayerStore((s) => s.wrappedModalOpen);
  const batchEnrichModalOpen = usePlayerStore((s) => s.batchEnrichModalOpen);
  const updateModalOpen = usePlayerStore((s) => s.updateModalOpen);
  const vipTrialPromptOpen = usePlayerStore((s) => Boolean(s.vipTrialPrompt?.open));
  const resolvingTrack = usePlayerStore((s) => s.resolvingTrack);
  const closeVipTrialPrompt = usePlayerStore((s) => s.closeVipTrialPrompt);
  const updateBannerDismissed = usePlayerStore((s) => s.updateBannerDismissed);
  const updaterState = usePlayerStore((s) => s.updaterState);
  const userProfile = usePlayerStore((s) => s.settings.profile);
  const userAvatarUrl = usePlayerStore((s) => s.userAvatarUrl);
  const capabilities = usePlayerStore((s) => s.capabilities);
  const platform = usePlayerStore((s) => s.platform);
  const isMac = platform === 'darwin' || capabilities.isMac === true;
  const installLocationNotice = usePlayerStore((s) => s.installLocationNotice);
  const dismissInstallLocationNotice = usePlayerStore((s) => s.dismissInstallLocationNotice);
  const pauseOnAudioDeviceDisconnect = usePlayerStore(
    (s) => s.settings.desktop.pauseOnAudioDeviceDisconnect !== false
  );
  const webPendingFolderCount = usePlayerStore((s) => s.webPendingFolderCount);
  const webRestoreFolderPermissions = usePlayerStore((s) => s.webRestoreFolderPermissions);
  const isWebRuntime = capabilities.runtime === 'web_static' || capabilities.runtime === 'web_gateway';
  const isAndroidRuntime = capabilities.runtime === 'android' || platform === 'android';
  const [androidPrivacyPromptDismissed, setAndroidPrivacyPromptDismissed] = useState<boolean>(() =>
    hasAndroidPrivacyConsent()
  );
  const privacyPrompt = useAnimatedPresence(isAndroidRuntime && !androidPrivacyPromptDismissed, 175);
  const meloMods = usePlayerStore((s) => s.meloMods);
  const meloModSafeMode = usePlayerStore((s) => s.meloModSafeMode);
  const pendingModInspect = usePlayerStore((s) => s.pendingModInspect);
  const shownModInspect = useRetainedPresence(pendingModInspect);
  const setPendingModInspect = usePlayerStore((s) => s.setPendingModInspect);
  const inspectAndPromptModFile = usePlayerStore((s) => s.inspectAndPromptModFile);
  const refreshMeloMods = usePlayerStore((s) => s.refreshMeloMods);
  const pushToast = usePlayerStore((s) => s.pushToast);
  const playingForMods = usePlayerStore((s) => s.playing);
  const modCurrentTrack = usePlayerStore((s) => s.currentTrack);
  const modSnapshot = useModRuntimeSnapshot();
  const [modNavModalOpen, setModNavModalOpen] = useState(false);
  const modNavPresence = useAnimatedPresence(modNavModalOpen, 175);
  const [activeModNavId, setActiveModNavId] = useState<string>('');
  const [modInstalling, setModInstalling] = useState(false);
  const modNavModalOpenRef = useRef(false);
  modNavModalOpenRef.current = modNavModalOpen;
  const appliedModCssKeysRef = useRef<string[]>([]);

  useEffect(() => {
    void getModRuntime()
      .syncMods(meloMods, meloModSafeMode)
      .then(async () => {
        const statuses = await window.meloharbor?.meloModGetBridgeStatuses?.().catch(() => []);
        if (Array.isArray(statuses)) {
          for (const st of statuses) {
            getModRuntime().pushCompanionStatus(st);
          }
        }
      });
  }, [meloMods, meloModSafeMode]);

  useEffect(() => {
    const unsub = window.meloharbor?.onMeloModOpenFile?.((filePath) => {
      if (filePath) void inspectAndPromptModFile(filePath);
    });
    return () => {
      unsub?.();
    };
  }, [inspectAndPromptModFile]);

  useEffect(() => {
    const onOpenModNav = (ev: Event) => {
      const detail = (ev as CustomEvent<{ modId?: string }>).detail;
      if (detail?.modId) {
        setActiveModNavId(detail.modId);
      }
      setModNavModalOpen(true);
    };
    window.addEventListener('aurune:open-mod-nav', onOpenModNav);
    return () => {
      window.removeEventListener('aurune:open-mod-nav', onOpenModNav);
    };
  }, []);

  useEffect(() => {
    if (modNavModalOpen && modSnapshot.navPages.length === 0) {
      setModNavModalOpen(false);
    }
  }, [modNavModalOpen, modSnapshot.navPages.length]);

  useEffect(() => {
    getModRuntime().broadcastEvent(
      'track:changed',
      modCurrentTrack
        ? {
            trackId: modCurrentTrack.trackId,
            title: modCurrentTrack.title,
            artist: modCurrentTrack.artist,
            album: modCurrentTrack.album,
            source: modCurrentTrack.source,
            durationMs: modCurrentTrack.durationMs,
            audioSpec: modCurrentTrack.audioSpec,
          }
        : null
    );
  }, [modCurrentTrack?.trackId]);

  useEffect(() => {
    getModRuntime().broadcastEvent('playback:state', {
      isPlaying: playingForMods,
      trackId: modCurrentTrack?.trackId ?? null,
    });
  }, [playingForMods, modCurrentTrack?.trackId]);

  // Conditional ~15Hz audio:telemetry broadcast — zero overhead unless a running stage.canvas Mod exists
  const hasRunningStageCanvasMod =
    !modSnapshot.safeMode &&
    meloMods.some(
      (m) =>
        m.enabled &&
        m.manifest.slots?.some((s) => s.slot === 'stage.canvas') &&
        modSnapshot.statuses[m.id]?.state === 'running'
    );
  useEffect(() => {
    if (!playingForMods || !hasRunningStageCanvasMod) return;
    const runtime = getModRuntime();
    if (!runtime.hasActiveStageCanvasMod()) return;
    const timer = window.setInterval(() => {
      if (!runtime.hasActiveStageCanvasMod()) return;
      const engine = getAudioCraftEngine();
      const m = engine?.sampleRealtimeMetrics();
      const beatSample = beatClockPublisher.sample();
      const timeSec = playbackClock.getAudibleTimeSec();
      const bass = m ? m.bass : 0;
      const mid = m ? m.mid : 0;
      const high = m ? m.treble : 0;
      const rms = m ? m.energy : 0;
      const beat = beatSample.active ? beatSample.beatPulse : Math.min(1, bass * 1.1);
      runtime.broadcastEvent('audio:telemetry', {
        bass: Number(bass.toFixed(4)),
        mid: Number(mid.toFixed(4)),
        high: Number(high.toFixed(4)),
        rms: Number(rms.toFixed(4)),
        beat: Number(beat.toFixed(4)),
        timeSec: Number(timeSec.toFixed(3)),
      });
    }, 66);
    return () => {
      window.clearInterval(timer);
    };
  }, [playingForMods, hasRunningStageCanvasMod]);
  const [pwaInstallable, setPwaInstallable] = useState(() => canInstallPwa());
  const [pwaUpdateReady, setPwaUpdateReady] = useState(() => hasPwaUpdateReady());

  useEffect(() => {
    if (!isWebRuntime) return;
    return subscribePwaState(() => {
      setPwaInstallable(canInstallPwa());
      setPwaUpdateReady(hasPwaUpdateReady());
    });
  }, [isWebRuntime]);
  const setUpdateModalOpen = usePlayerStore((s) => s.setUpdateModalOpen);
  const dismissUpdateBanner = usePlayerStore((s) => s.dismissUpdateBanner);
  const hifiStatus = usePlayerStore((s) => s.hifiStatus);
  const wallpaperActive = usePlayerStore((s) => Boolean(s.wallpaperStatus?.active));
  const stageChromeStyle = usePlayerStore((s) => s.settings.visual.stageChromeStyle || 'classic_bar');
  const stageArchitecture = usePlayerStore((s) => s.settings.visual.stageArchitecture || 'preset');
  const dockCollapsed = usePlayerStore((s) => Boolean(s.settings.visual.dockCollapsed));
  const startidePreset = usePlayerStore((s) => s.settings.visual.startidePreset || 'nebula_vortex');
  const backgroundLayerId = usePlayerStore((s) => s.settings.visual.backgroundLayerId || 'bg_porcelain_fold');
  const lyricLayerId = usePlayerStore((s) => s.settings.visual.lyricLayerId || 'lyric_diorama_ribbon');
  const visualQualityTier = usePlayerStore((s) => s.settings.visual.qualityTier || 'balanced');
  const autoQualityTier = usePlayerStore((s) => s.settings.visual.autoQualityTier !== false);
  const gpuInfo = usePlayerStore((s) => s.gpuInfo);
  const androidHealth = usePlayerStore((s) => s.androidHealth);
  const backdropLuminance = usePlayerStore((s) => s.backdropLuminance);

  // Mirror active performance tier & hardware class onto <html> for zero-blur Ultrabook/No-GPU CSS optimizations.
  // Android phones NEVER trigger laptop battery-eco merely for running unplugged; only native thermal/lowPowerMode governs them.
  const effectivePerfTier = resolveEffectiveVisualTier({
    qualityTier: visualQualityTier,
    autoQualityTier,
    isAndroid: isAndroidRuntime,
    gpuInfo,
    androidHealth,
  });

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.dataset.perfTier = effectivePerfTier;
    root.dataset.gpuClass = gpuInfo?.gpuClass || (gpuInfo?.isDiscrete ? 'discrete' : 'integrated');
    root.dataset.onBattery = !isAndroidRuntime && gpuInfo?.onBattery ? 'true' : 'false';
  }, [effectivePerfTier, gpuInfo?.gpuClass, gpuInfo?.isDiscrete, gpuInfo?.onBattery, isAndroidRuntime]);
  const isAnyLightBackdrop =
    (stageArchitecture === 'layered_mix' &&
      (Boolean(getBackgroundLayerMeta(backgroundLayerId).lightSurface) ||
        Boolean(getLyricLayerMeta(lyricLayerId).lightSurface))) ||
    (stageArchitecture !== 'layered_mix' && Boolean(resolveStageModeMeta(startidePreset).lightSurface)) ||
    backdropLuminance > 0.52;
  const isLightStageSurface = page === 'stage' && isAnyLightBackdrop;

  // Sync light-stage state to CSS root & Android native status bar icons (dark ink on light paper!)
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.lightStage = isLightStageSurface ? 'true' : 'false';
      document.documentElement.dataset.lightBackdrop = isLightStageSurface ? 'true' : 'false';
    }
    const overlayPlugin = (
      window as unknown as {
        Capacitor?: { Plugins?: { AuruneOverlay?: { setLightStatusBars?: (opts: { light: boolean }) => Promise<unknown> } } };
      }
    ).Capacitor?.Plugins?.AuruneOverlay;
    void overlayPlugin?.setLightStatusBars?.({ light: isLightStageSurface })?.catch?.(() => undefined);
  }, [isLightStageSurface]);
  const hideBottomPlayerBar = wallpaperActive || (page === 'stage' && stageChromeStyle !== 'classic_bar');
  const perfHudOpen = usePlayerStore((s) => s.perfHudOpen);
  const windowFullscreen = usePlayerStore((s) => s.windowFullscreen);
  const autoHideSec = usePlayerStore((s) => s.settings.visual.autoHideControlsSec);
  const themeAccent = usePlayerStore((s) => s.settings.visual.themeAccent);
  const adaptiveCoverAccent = usePlayerStore((s) => s.settings.visual.adaptiveCoverAccent);
  const aiThemeEnabled = usePlayerStore((s) => s.settings.visual.aiThemeEnabled);
  const currentMoodTheme = usePlayerStore((s) => s.currentMoodTheme);
  const currentCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const adaptiveCoverHex = usePlayerStore((s) => s.adaptiveCoverHex);
  const setAdaptiveCoverHex = usePlayerStore((s) => s.setAdaptiveCoverHex);
  const glassOpacity = usePlayerStore((s) => s.settings.visual.glassOpacity);
  const glassBlur = usePlayerStore((s) => s.settings.visual.glassBlur);
  const lyricFontFamily = usePlayerStore((s) => s.settings.visual.lyricFontFamily);
  const customFonts = usePlayerStore((s) => s.settings.visual.customFonts);

  const navigate = usePlayerStore((s) => s.navigate);
  const setScenePanelOpen = usePlayerStore((s) => s.setScenePanelOpen);
  const setMePanelOpen = usePlayerStore((s) => s.setMePanelOpen);
  const setQueueOpen = usePlayerStore((s) => s.setQueueOpen);
  const setStageDirectoryOpen = usePlayerStore((s) => s.setStageDirectoryOpen);
  const setCommandBarOpen = usePlayerStore((s) => s.setCommandBarOpen);
  const setAiDrawerOpen = usePlayerStore((s) => s.setAiDrawerOpen);
  const setLyricPosterOpen = usePlayerStore((s) => s.setLyricPosterOpen);
  const setStageWorkbenchOpen = usePlayerStore((s) => s.setStageWorkbenchOpen);
  const setStemPopoverOpen = usePlayerStore((s) => s.setStemPopoverOpen);
  const setSoundscapePopoverOpen = usePlayerStore((s) => s.setSoundscapePopoverOpen);
  const setAcousticLabOpen = usePlayerStore((s) => s.setAcousticLabOpen);
  const toggleMasterFxAbBypass = usePlayerStore((s) => s.toggleMasterFxAbBypass);
  const closeSongNotesModal = usePlayerStore((s) => s.closeSongNotesModal);
  const setWrappedModalOpen = usePlayerStore((s) => s.setWrappedModalOpen);
  const setBatchEnrichModalOpen = usePlayerStore((s) => s.setBatchEnrichModalOpen);
  const setPerfHudOpen = usePlayerStore((s) => s.setPerfHudOpen);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const replayCurrentLine = usePlayerStore((s) => s.replayCurrentLine);
  const importDroppedPaths = usePlayerStore((s) => s.importDroppedPaths);

  const [chromeVisible, setChromeVisible] = useState(true);
  const chromeVisibleRef = useRef(true);
  chromeVisibleRef.current = chromeVisible;
  const lastActivityRef = useRef(Date.now());
  const hoverHoldRef = useRef(false);
  const manualImmersiveRef = useRef(false);
  const navTrackRef = useRef<HTMLDivElement | null>(null);
  const navBtnRefs = useRef<Record<'home' | 'library' | 'stage', HTMLButtonElement | null>>({
    home: null,
    library: null,
    stage: null,
  });
  const [navPillStyle, setNavPillStyle] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const appReady = usePlayerStore((s) => s.ready);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const shortcutsOpenRef = useRef(false);
  shortcutsOpenRef.current = shortcutsOpen;

  // Popovers grow out of the button that opened them: remember where the last press was
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      document.documentElement.style.setProperty('--mh-from-x', `${Math.round(e.clientX)}px`);
    };
    const openShortcuts = () => setShortcutsOpen(true);
    window.addEventListener('pointerdown', onDown, { capture: true, passive: true });
    window.addEventListener('aurune:open-shortcuts', openShortcuts);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('aurune:open-shortcuts', openShortcuts);
    };
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // 3-factor interactive health ACK for transactional updater swaps:
  // Fires ONLY after bootstrap() sets store.ready=true AND interactive DOM buttons + text are mounted
  // (uses setTimeout instead of rAF so occluded/background windows never falsely time out, while
  // white screens or crashed React mounts still strictly fail to send the ACK).
  const interactiveReadySentRef = useRef(false);
  useEffect(() => {
    if (!appReady || interactiveReadySentRef.current) return;
    let cancelled = false;
    let attempts = 0;
    const probe = () => {
      if (cancelled || interactiveReadySentRef.current) return;
      attempts++;
      const rootEl = document.getElementById('root');
      const st = usePlayerStore.getState();
      const hasInteractiveControls = Boolean(rootEl?.querySelector('button, [role="button"]'));
      const hasMountedUi = Boolean(
        st.ready &&
          rootEl &&
          rootEl.childElementCount > 0 &&
          rootEl.innerText.trim().length > 0 &&
          hasInteractiveControls
      );
      if (hasMountedUi) {
        interactiveReadySentRef.current = true;
        void window.meloharbor?.appConfirmInteractiveReady?.({
          mountedRoot: true,
          page: st.page,
        });
        return;
      }
      if (attempts < 16) {
        window.setTimeout(probe, 250);
      }
    };
    const timer = window.setTimeout(probe, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [appReady]);

  // Subscribe to Mod companion bridge lifecycle events (auto-start / auto-stop / pip install / error)
  // and surface immediate in-app toast popups + refresh Mod runtime status pills.
  useEffect(() => {
    const unsub = window.meloharbor?.onMeloModBridgeStatus?.((status) => {
      getModRuntime().pushCompanionStatus(status);
      const tone =
        status.state === 'running'
          ? 'success'
          : status.state === 'error'
            ? 'warn'
            : 'info';
      usePlayerStore.getState().pushToast(status.message, tone);
      if (status.state === 'running' || status.state === 'stopped') {
        void usePlayerStore.getState().refreshMeloMods();
      }
    });
    return () => {
      unsub?.();
    };
  }, []);

  // Shared-Element Morph Pill measurement for top navigation (Home / Library / 3D Stage)
  useEffect(() => {
    const updatePill = () => {
      const container = navTrackRef.current;
      const activeBtn = navBtnRefs.current[page];
      if (!container || !activeBtn) return;
      const cRect = container.getBoundingClientRect();
      const bRect = activeBtn.getBoundingClientRect();
      setNavPillStyle({
        left: bRect.left - cRect.left,
        width: bRect.width,
        ready: bRect.width > 0,
      });
    };
    updatePill();
    window.addEventListener('resize', updatePill);
    return () => window.removeEventListener('resize', updatePill);
  }, [page, isMac, windowFullscreen]);

  // Auto-pause on headphone / USB DAC / AirPods disconnect to prevent embarrassing speaker blast
  useEffect(() => {
    if (!pauseOnAudioDeviceDisconnect) return;
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!md || typeof md.enumerateDevices !== 'function') return;

    let prevOutputIds: Set<string> | null = null;
    let active = true;

    const snapshotOutputs = async (): Promise<Set<string>> => {
      try {
        const list = await md.enumerateDevices();
        return new Set(
          list
            .filter((d) => d.kind === 'audiooutput')
            .map((d) => d.deviceId || d.label)
            .filter(Boolean)
        );
      } catch {
        return new Set();
      }
    };

    void snapshotOutputs().then((ids) => {
      if (active) prevOutputIds = ids;
    });

    const onDeviceChange = () => {
      void snapshotOutputs().then((nextIds) => {
        if (!active) return;
        const removed =
          prevOutputIds !== null &&
          Array.from(prevOutputIds).some((id) => !nextIds.has(id));
        prevOutputIds = nextIds;
        if (removed) {
          const st = usePlayerStore.getState();
          if (st.playing) {
            void st.togglePlay();
            st.pushToast('检测到音频输出设备已断开，已自动暂停播放以防公放', 'info');
          }
        }
      });
    };

    md.addEventListener?.('devicechange', onDeviceChange);
    return () => {
      active = false;
      md.removeEventListener?.('devicechange', onDeviceChange);
    };
  }, [pauseOnAudioDeviceDisconnect]);

  // Android native hardware Back button / edge swipe-back handler:
  // 1) Closes top-most open modal/drawer/popover first
  // 2) Navigates back to Home from Library or Stage
  // 3) Requires double-back within 2000ms on clean Home before minimizing (keeps background playback alive)
  const lastHomeBackAtRef = useRef<number>(0);
  useEffect(() => {
    const win = window as unknown as {
      __auruneHandleAndroidBack?: () => boolean;
      __auruneHandleAndroidForward?: () => boolean;
      __auruneCloseQrModal?: () => boolean;
      __auruneCloseQuickSearch?: () => boolean;
      __auruneCloseWeatherPopover?: () => boolean;
      __auruneCloseStagePopovers?: () => boolean;
      __auruneCloseHomeOverlay?: () => boolean;
      __auruneCloseLibraryOverlay?: () => boolean;
      __auruneCloseAvatarCrop?: () => boolean;
      __auruneCloseStageDock?: () => boolean;
      __auruneClosePlayerBarPopover?: () => boolean;
    };
    win.__auruneHandleAndroidBack = () => {
      // Mandatory first-launch privacy consent modal (z-index 9999): consume Back strictly
      if (document.querySelector('[data-testid="android-privacy-consent-modal"]')) return true;
      const st = usePlayerStore.getState();
      // Mandatory force-update modal: consume Back without dismissing or falling through
      if (st.updateModalOpen) {
        if (!st.updaterState?.availableRelease?.forceUpdate) {
          st.setUpdateModalOpen(false);
        }
        return true;
      }
      if (closeContextMenu()) return true;
      if (shortcutsOpenRef.current) { setShortcutsOpen(false); return true; }
      if (win.__auruneCloseQrModal?.()) return true;
      if (win.__auruneCloseQuickSearch?.()) return true;
      if (win.__auruneCloseWeatherPopover?.()) return true;
      if (win.__auruneCloseStagePopovers?.()) return true;
      if (win.__auruneCloseLibraryOverlay?.()) return true;
      if (win.__auruneCloseAvatarCrop?.()) return true;
      if (win.__auruneClosePlayerBarPopover?.()) return true;
      if (st.pendingModInspect) { st.setPendingModInspect(null); return true; }
      if (modNavModalOpenRef.current) { setModNavModalOpen(false); return true; }
      if (st.acousticLabOpen) { st.setAcousticLabOpen(false); return true; }
      if (st.vipTrialPrompt?.open) { st.closeVipTrialPrompt(); return true; }
      if (st.immersivePopoverOpen) { st.setImmersivePopoverOpen(false); return true; }
      if (st.commandBarOpen) { st.setCommandBarOpen(false); return true; }
      if (st.scenePanelOpen) { st.setScenePanelOpen(false); return true; }
      if (st.stageWorkbenchOpen) { st.setStageWorkbenchOpen(false); return true; }
      if (st.wrappedModalOpen) { st.setWrappedModalOpen(false); return true; }
      if (st.batchEnrichModalOpen) { st.setBatchEnrichModalOpen(false); return true; }
      if (st.songNotesModalOpen) { st.closeSongNotesModal(); return true; }
      if (win.__auruneCloseHomeOverlay?.()) return true;
      if (st.lyricPosterOpen) { st.setLyricPosterOpen(false); return true; }
      if (st.queueOpen) { st.setQueueOpen(false); return true; }
      if (st.aiDrawerOpen) { st.setAiDrawerOpen(false); return true; }
      if (st.stemPopoverOpen) { st.setStemPopoverOpen(false); return true; }
      if (st.soundscapePopoverOpen) { st.setSoundscapePopoverOpen(false); return true; }
      if (win.__auruneCloseStageDock?.()) return true;
      if (st.stageDirectoryOpen) { st.setStageDirectoryOpen(false); return true; }
      if (st.mePanelOpen) { st.setMePanelOpen(false); return true; }
      if (st.page !== 'home') {
        lastHomeBackAtRef.current = 0;
        st.navigate('home');
        return true;
      }
      const now = Date.now();
      if (now - lastHomeBackAtRef.current > 2000) {
        lastHomeBackAtRef.current = now;
        st.pushToast('再按一次返回桌面（后台继续播放）', 'info');
        return true;
      }
      return false;
    };
    win.__auruneHandleAndroidForward = () => {
      const st = usePlayerStore.getState();
      if (st.page === 'home') { st.navigate('library'); return true; }
      if (st.page === 'library') { st.navigate('stage'); return true; }
      return false;
    };
    return () => {
      delete win.__auruneHandleAndroidBack;
      delete win.__auruneHandleAndroidForward;
    };
  }, []);

  // Detect external mouse/trackpad & hardware keyboard dynamically (Android tablets, DeX, Chromebook, Web, Desktop):
  // - Enables desktop hover states, Ctrl+K command bar button, horizontal mouse wheel scrolling,
  //   and clean non-editable right-click suppression on Android WebView.
  useEffect(() => {
    const root = document.documentElement;
    // Use primary (pointer: fine) rather than (any-pointer: fine) so stylus-capable Android tablets
    // (Galaxy Tab / Xiaomi Pad / MatePad) stay in clean touch mode until a real mouse or keyboard is used.
    const finePointerMq =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(pointer: fine)')
        : null;
    const syncPointerMedia = () => {
      if (finePointerMq?.matches) {
        root.dataset.aurunePointer = 'true';
      }
    };
    syncPointerMedia();
    finePointerMq?.addEventListener?.('change', syncPointerMedia);

    const onPointerInput = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') {
        if (root.dataset.aurunePointer !== 'true') {
          root.dataset.aurunePointer = 'true';
        }
      }
    };

    const onPhysicalKeyHint = (e: KeyboardEvent) => {
      if (
        e.key === 'Tab' ||
        e.key === 'Escape' ||
        e.key === 'F11' ||
        e.key.startsWith('Arrow') ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      ) {
        if (root.dataset.auruneHwKeyboard !== 'true') {
          root.dataset.auruneHwKeyboard = 'true';
        }
      }
    };

    // Assist vertical mouse wheel over horizontal-only toolbars/strips (e.g. .mh-stage-toolbar)
    // MacBook Trackpad fix (N6): yield immediately whenever native horizontal deltaX is present!
    const onHorizontalWheelAssist = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) > 0) return;
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const start = e.target instanceof Element ? e.target : null;
      const horiz = start?.closest('.mh-stage-toolbar, [data-horizontal-wheel="true"]') as HTMLElement | null;
      if (!horiz) return;
      if (horiz.scrollWidth > horiz.clientWidth + 2 && horiz.scrollHeight <= horiz.clientHeight + 2) {
        horiz.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    };

    // On Android WebView with external mouse, suppress unwanted browser context menus on non-editable UI chrome
    // while keeping native right-click copy/paste inside text inputs and StagePage's custom note menu.
    const onAndroidContextMenu = (e: MouseEvent) => {
      if (root.dataset.auruneRuntime !== 'android') return;
      if (e.defaultPrevented) return;
      if (isTextEditableElement(e.target)) return;
      e.preventDefault();
    };

    window.addEventListener('pointermove', onPointerInput, { passive: true });
    window.addEventListener('pointerdown', onPointerInput, { passive: true });
    window.addEventListener('keydown', onPhysicalKeyHint, { passive: true });
    window.addEventListener('wheel', onHorizontalWheelAssist, { passive: false });
    window.addEventListener('contextmenu', onAndroidContextMenu);
    return () => {
      finePointerMq?.removeEventListener?.('change', syncPointerMedia);
      window.removeEventListener('pointermove', onPointerInput);
      window.removeEventListener('pointerdown', onPointerInput);
      window.removeEventListener('keydown', onPhysicalKeyHint);
      window.removeEventListener('wheel', onHorizontalWheelAssist);
      window.removeEventListener('contextmenu', onAndroidContextMenu);
    };
  }, []);

  // Extract luminous accent color dynamically from current album cover when 「封面取色」 is enabled!
  useEffect(() => {
    if (!adaptiveCoverAccent || !currentCoverUrl) {
      setAdaptiveCoverHex(null);
      return;
    }
    let cancelled = false;
    void extractCoverAccentColor(currentCoverUrl).then((hex) => {
      if (!cancelled) setAdaptiveCoverHex(hex);
    });
    return () => {
      cancelled = true;
    };
  }, [adaptiveCoverAccent, currentCoverUrl, setAdaptiveCoverHex]);

  // Unified Theme Token Pipeline: merges Built-in / AI / Cover Accent with active `stage_theme` Mod
  // in ONE deterministic effect (eliminating CSS variable overwrite races & restoring cleanly on disable/SafeMode).
  useEffect(() => {
    const root = document.documentElement.style;
    for (const prevKey of appliedModCssKeysRef.current) {
      root.removeProperty(prevKey);
    }
    appliedModCssKeysRef.current = [];

    const activeThemeMod = !meloModSafeMode
      ? meloMods.find(
          (m) =>
            m.enabled &&
            ((m.manifest.categories ?? []).includes('stage_theme') ||
              m.manifest.kind === 'stage_theme' ||
              Boolean(m.manifest.theme?.cssVariables || m.manifest.cssVariables))
        )
      : undefined;
    const modAccentRaw = activeThemeMod?.manifest.theme?.accentColor ?? activeThemeMod?.manifest.accentColor;
    const modAccentValid = modAccentRaw && /^#[0-9a-fA-F]{6}$/.test(modAccentRaw) ? modAccentRaw : null;

    const accent =
      modAccentValid
        ? modAccentValid
        : aiThemeEnabled && currentMoodTheme?.dark?.accent
          ? currentMoodTheme.dark.accent
          : adaptiveCoverAccent && adaptiveCoverHex
            ? adaptiveCoverHex
            : themeAccent || '#e6c37a';
    const [r, g, b] = hexToRgbTuple(accent);
    const sr = Math.min(255, Math.round(r + (255 - r) * 0.45));
    const sg = Math.min(255, Math.round(g + (255 - g) * 0.45));
    const sb = Math.min(255, Math.round(b + (255 - b) * 0.45));
    root.setProperty('--mh-accent', accent);
    root.setProperty('--mh-accent-rgb', `${r}, ${g}, ${b}`);
    root.setProperty('--mh-accent-soft', `rgb(${sr}, ${sg}, ${sb})`);
    root.setProperty('--mh-smoke-alpha', String(typeof glassOpacity === 'number' ? glassOpacity : 0.02));
    root.setProperty('--mh-glass-blur', `${typeof glassBlur === 'number' ? glassBlur : 4}px`);
    const resolvedFontCss = resolveLyricFontCss(lyricFontFamily, customFonts);
    root.setProperty('--mh-lyric-font', resolvedFontCss);
    // Eagerly trigger bundled OFL @font-face decoding (AuruneCalligraphy / AuruneRounded) for Canvas2D/WebGL layers
    if (typeof document !== 'undefined' && document.fonts && typeof document.fonts.load === 'function') {
      const wantsBundled =
        resolvedFontCss.includes('AuruneCalligraphy')
          ? 'AuruneCalligraphy'
          : resolvedFontCss.includes('AuruneRounded')
            ? 'AuruneRounded'
            : '';
      if (wantsBundled) {
        void Promise.all([
          document.fonts.load(`400 32px "${wantsBundled}"`),
          document.fonts.load(`600 32px "${wantsBundled}"`),
        ])
          .then(() => {
            bumpCustomFontRevision();
          })
          .catch(() => {});
      }
    }

    if (activeThemeMod) {
      const vars = activeThemeMod.manifest.theme?.cssVariables ?? activeThemeMod.manifest.cssVariables;
      const coreManaged = new Set([
        '--mh-accent',
        '--mh-accent-rgb',
        '--mh-accent-soft',
        '--mh-smoke-alpha',
        '--mh-glass-blur',
        '--mh-lyric-font',
      ]);
      const extraKeys: string[] = [];
      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          if (k.startsWith('--mh-')) {
            root.setProperty(k, v);
            if (!coreManaged.has(k) && !extraKeys.includes(k)) {
              extraKeys.push(k);
            }
          }
        }
      }
      appliedModCssKeysRef.current = extraKeys;
    }
  }, [
    themeAccent,
    adaptiveCoverAccent,
    adaptiveCoverHex,
    aiThemeEnabled,
    currentMoodTheme,
    glassOpacity,
    glassBlur,
    lyricFontFamily,
    customFonts,
    meloMods,
    meloModSafeMode,
  ]);

  // Synchronize user-imported custom fonts (.ttf/.otf/.woff/.woff2) from IndexedDB into document.fonts
  useEffect(() => {
    void syncCustomFontsToDocument(customFonts);
  }, [customFonts]);

  const isAndroidDomRuntime =
    typeof document !== 'undefined' && document.documentElement?.dataset?.auruneRuntime === 'android';
  const isAndroidHost = isAndroidRuntime || isAndroidDomRuntime;
  // Android portrait bottom sheets: drag the grab-handle down to dismiss
  useAndroidSheetSwipeDismiss(isAndroidHost);
  const handleMobileNavTap = (target: 'home' | 'library' | 'stage' | 'me') => {
    tapHaptic('light');
    if (target === 'me') {
      setMePanelOpen(!mePanelOpen);
      return;
    }
    // Re-tapping the active tab scrolls its content back to the top (native tab-bar convention)
    if (page === target && !mePanelOpen) {
      scrollActivePageToTop();
      return;
    }
    setMePanelOpen(false);
    navigate(target);
  };
  const hasBlockingOverlay =
    scenePanelOpen ||
    mePanelOpen ||
    queueOpen ||
    stageDirectoryOpen ||
    commandBarOpen ||
    aiDrawerOpen ||
    lyricPosterOpen ||
    stageWorkbenchOpen ||
    stemPopoverOpen ||
    soundscapePopoverOpen ||
    immersivePopoverOpen ||
    acousticLabOpen ||
    songNotesModalOpen ||
    wrappedModalOpen ||
    batchEnrichModalOpen ||
    updateModalOpen ||
    vipTrialPromptOpen ||
    modNavModalOpen ||
    (isAndroidHost && !androidPrivacyPromptDismissed);

  useEffect(() => {
    const isAndroidNow = () =>
      isAndroidRuntime ||
      (typeof document !== 'undefined' && document.documentElement?.dataset?.auruneRuntime === 'android');
    const isLandscapePhoneStage = () =>
      page === 'stage' &&
      typeof window !== 'undefined' &&
      window.innerWidth > window.innerHeight &&
      window.innerHeight <= 560;
    const isTouchImmersiveStage = () =>
      page === 'stage' && (isAndroidNow() || isLandscapePhoneStage());
    const isStagePopoverDomOpen = () =>
      typeof document !== 'undefined' &&
      Boolean(
        document.querySelector(
          '[data-testid="stage-preset-popover"], [data-testid="stage-tools-popover"], .mh-stage-picker-overlay, .mh-liquid-popover'
        )
      );

    if (page !== 'stage' || hasBlockingOverlay) {
      manualImmersiveRef.current = false;
      setChromeVisible(true);
    }

    let tapStart: { x: number; y: number; time: number; wasChromeVisible: boolean; onStageCanvas: boolean } | null = null;

    const wake = (ev?: Event) => {
      if (ev && 'pointerType' in ev && (ev as PointerEvent).pointerType !== 'mouse') {
        hoverHoldRef.current = false;
      }
      manualImmersiveRef.current = false;
      lastActivityRef.current = Date.now();
      setChromeVisible(true);
    };

    const onPointerDown = (ev: PointerEvent) => {
      // Ignore secondary touch fingers during multi-touch pinch/zoom so 3D gestures never toggle immersion
      if (ev.isPrimary === false) {
        tapStart = null;
        return;
      }
      if (ev.pointerType !== 'mouse') {
        hoverHoldRef.current = false;
      }
      const target = ev.target as HTMLElement | null;
      const onUiChrome = Boolean(
        target?.closest(
          '[data-stage-ui="true"], [data-testid="app-header-bar"], [data-testid="player-bar"], [data-testid="mobile-bottom-nav"], [data-testid="stage-directory-rail"], [data-testid="stage-cinema-dock"], [data-testid="stage-minimal-pill"], [data-testid="dock-collapsed-pill"], [data-testid="scene-panel"], [data-testid="me-panel"], [data-testid="queue-drawer"], [data-testid="ai-copilot-drawer"], [data-testid="command-bar"], [data-testid="stage-workbench-modal"], [data-testid="lyric-poster-modal"], [data-testid="song-notes-modal"], [data-testid="harbor-wrapped-modal"], [data-testid="acoustic-lab-modal"], [data-testid="update-modal"], [data-testid="vip-trial-modal"], [data-testid="android-privacy-consent-modal"], button, input, select, textarea, a, [role="slider"], [role="button"], [role="dialog"], .mh-liquid-popover, .mh-stage-picker-overlay, .mh-stage-toolbar'
        )
      );
      if (isTouchImmersiveStage() && !onUiChrome && !hasBlockingOverlay && !isStagePopoverDomOpen()) {
        tapStart = {
          x: ev.clientX,
          y: ev.clientY,
          time: Date.now(),
          wasChromeVisible: chromeVisibleRef.current,
          onStageCanvas: true,
        };
        if (!chromeVisibleRef.current) {
          manualImmersiveRef.current = false;
          lastActivityRef.current = Date.now();
          setChromeVisible(true);
        }
        return;
      }
      tapStart = null;
      wake(ev);
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (!tapStart || !tapStart.onStageCanvas) return;
      const dx = Math.abs(ev.clientX - tapStart.x);
      const dy = Math.abs(ev.clientY - tapStart.y);
      const dt = Date.now() - tapStart.time;
      const wasVisible = tapStart.wasChromeVisible;
      tapStart = null;
      if (dx < 14 && dy < 14 && dt < 360) {
        if (wasVisible && !hasBlockingOverlay && !isStagePopoverDomOpen()) {
          // Single tap on empty stage canvas enters pure immersive mode (all Android form factors + landscape phone)
          manualImmersiveRef.current = true;
          lastActivityRef.current = 0;
          setChromeVisible(false);
        } else {
          manualImmersiveRef.current = false;
          lastActivityRef.current = Date.now();
          setChromeVisible(true);
        }
      }
    };

    const onMouseMove = (ev: MouseEvent) => {
      // Ignore synthetic mousemove fired by touch taps on mobile WebViews
      if (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches) {
        return;
      }
      wake(ev);
    };

    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('wheel', wake, { passive: true });
    window.addEventListener('keydown', wake);

    const timer = setInterval(() => {
      const isLayeredMixStage = page === 'stage' && stageArchitecture === 'layered_mix';
      const landscapeStage = isLandscapePhoneStage();
      const stagePopoverOpen = isStagePopoverDomOpen();
      const hardHold = page !== 'stage' || hasBlockingOverlay || stagePopoverOpen;
      if (hardHold) {
        manualImmersiveRef.current = false;
        setChromeVisible(true);
        return;
      }
      if (manualImmersiveRef.current) {
        setChromeVisible(false);
        return;
      }
      const softHold =
        (!isLayeredMixStage && !landscapeStage && !playing) ||
        (!isLayeredMixStage && !landscapeStage && hoverHoldRef.current);
      if (softHold) {
        setChromeVisible(true);
      } else {
        const idleMs = Date.now() - lastActivityRef.current;
        const hideThresholdMs = landscapeStage
          ? playing
            ? Math.min(3000, Math.max(1.5, autoHideSec || 3) * 1000)
            : 4500
          : isLayeredMixStage
            ? 5000
            : Math.max(1.5, autoHideSec || 3) * 1000;
        setChromeVisible(idleMs < hideThresholdMs);
      }
    }, 250);

    return () => {
      clearInterval(timer);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('wheel', wake);
      window.removeEventListener('keydown', wake);
    };
  }, [page, stageArchitecture, playing, isAndroidRuntime, hasBlockingOverlay, autoHideSec]);

  const effectiveChromeVisible = wallpaperActive ? false : chromeVisible;
  const { isAndroidImmersiveStage, wantSystemImmersive, showMicroHud, hideMobileBottomNav } =
    resolveAndroidImmersiveStageState({
      isAndroid: isAndroidHost,
      page,
      effectiveChromeVisible,
      hasBlockingOverlay,
      windowFullscreen,
    });

  // Unified Android Native Immersive Fullscreen (Portrait / Landscape / Foldable / Tablet):
  // Hides Android status bar & navigation bar whenever Stage enters pure immersive mode,
  // and immediately restores them when waking controls, opening any modal/drawer, or leaving Stage
  // so the OS status bar and 12dp micro HUD NEVER double-display on any transition frame.
  const lastImmersiveSentRef = useRef<boolean | null>(null);
  useEffect(() => {
    const isAndroidNow =
      isAndroidHost ||
      (typeof document !== 'undefined' && document.documentElement?.dataset?.auruneRuntime === 'android');
    if (!isAndroidNow) return;
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.auruneImmersive = wantSystemImmersive ? 'true' : 'false';
    }
    if (lastImmersiveSentRef.current !== wantSystemImmersive) {
      lastImmersiveSentRef.current = wantSystemImmersive;
      const cap = (
        window as unknown as {
          Capacitor?: { Plugins?: { AuruneSystem?: { setImmersiveMode?: (opts: { enabled: boolean }) => Promise<unknown> } } };
        }
      ).Capacitor;
      void cap?.Plugins?.AuruneSystem?.setImmersiveMode?.({ enabled: wantSystemImmersive }).catch(() => {});
    }
  }, [isAndroidHost, wantSystemImmersive]);

  useEffect(() => {
    const onNativeImmersive = (ev: Event) => {
      const enabled = Boolean((ev as CustomEvent<{ enabled?: boolean }>).detail?.enabled);
      lastImmersiveSentRef.current = enabled;
    };
    window.addEventListener('aurune:nativeImmersiveChanged', onNativeImmersive);
    return () => {
      window.removeEventListener('aurune:nativeImmersiveChanged', onNativeImmersive);
      if (!isAndroidHost) return;
      if (typeof document !== 'undefined') {
        document.documentElement.dataset.auruneImmersive = 'false';
      }
      const cap = (
        window as unknown as {
          Capacitor?: { Plugins?: { AuruneSystem?: { setImmersiveMode?: (opts: { enabled: boolean }) => Promise<unknown> } } };
        }
      ).Capacitor;
      void cap?.Plugins?.AuruneSystem?.setImmersiveMode?.({ enabled: false }).catch(() => {});
    };
  }, [isAndroidHost]);

  useEffect(() => {
    const isSpaceKey = (e: KeyboardEvent) =>
      (e.code === 'Space' || e.key === ' ') && !e.ctrlKey && !e.metaKey && !e.altKey;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inTextEditable = isTextEditableElement(target) || isTextEditableElement(document.activeElement);
      const inFormControl = inTextEditable || target instanceof HTMLSelectElement;

      // Dedicated hardware media keys (Bluetooth/USB keyboards on Android, Chromebook, Windows, Web)
      if (e.key === 'MediaPlayPause') {
        e.preventDefault();
        if (!e.repeat) void togglePlay();
        return;
      }
      if (e.key === 'MediaTrackNext') {
        e.preventDefault();
        if (!e.repeat) void usePlayerStore.getState().stepTrack(1);
        return;
      }
      if (e.key === 'MediaTrackPrevious') {
        e.preventDefault();
        if (!e.repeat) void usePlayerStore.getState().stepTrack(-1);
        return;
      }
      if (e.key === 'MediaStop') {
        e.preventDefault();
        const st = usePlayerStore.getState();
        if (st.playing) void st.togglePlay();
        return;
      }

      // Global Spacebar Play/Pause Lock:
      // Unless actively typing inside a text input / textarea / IME composition, Spacebar
      // strictly and exclusively toggles playback (never clicks focused buttons or toggles chips).
      if (isSpaceKey(e)) {
        if (e.isComposing || e.keyCode === 229 || inTextEditable) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) {
          void togglePlay();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandBarOpen(!commandBarOpen);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setPerfHudOpen(!perfHudOpen);
        return;
      }

      // macOS native shortcuts: ⌘, (Settings), ⌘F (Search), ⌘W (Close overlay -> hide window), ⌘⌫ (Move to Trash)
      if (isMac && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        if (e.key === ',') {
          e.preventDefault();
          // On Electron macOS the native Application Menu (`Command+,`) already dispatches `native:openSettings`;
          // open idempotently to the System tab rather than toggling `!scenePanelOpen` to avoid double-fire close flicker!
          if (!scenePanelOpen) {
            usePlayerStore.getState().openScenePanel('system');
          } else if (capabilities.runtime !== 'electron') {
            setScenePanelOpen(false);
          }
          return;
        }
        if (e.key.toLowerCase() === 'f') {
          e.preventDefault();
          setCommandBarOpen(true);
          return;
        }
        if (e.key.toLowerCase() === 'w') {
          e.preventDefault();
          const closeHomeOverlay = (window as unknown as { __auruneCloseHomeOverlay?: () => boolean })
            .__auruneCloseHomeOverlay;
          if (pendingModInspect) setPendingModInspect(null);
          else if (modNavModalOpen) setModNavModalOpen(false);
          else if (acousticLabOpen) setAcousticLabOpen(false);
          else if (vipTrialPromptOpen) closeVipTrialPrompt();
          else if (updateModalOpen && !updaterState?.availableRelease?.forceUpdate) setUpdateModalOpen(false);
          else if (immersivePopoverOpen) usePlayerStore.getState().setImmersivePopoverOpen(false);
          else if (commandBarOpen) setCommandBarOpen(false);
          else if (scenePanelOpen) setScenePanelOpen(false);
          else if (stageWorkbenchOpen) setStageWorkbenchOpen(false);
          else if (wrappedModalOpen) setWrappedModalOpen(false);
          else if (batchEnrichModalOpen) setBatchEnrichModalOpen(false);
          else if (songNotesModalOpen) closeSongNotesModal();
          else if (closeHomeOverlay?.()) { /* closed home daily recommendations modal (zIndex 91) */ }
          else if (lyricPosterOpen) setLyricPosterOpen(false);
          else if (stemPopoverOpen) setStemPopoverOpen(false);
          else if (soundscapePopoverOpen) setSoundscapePopoverOpen(false);
          else if (mePanelOpen) setMePanelOpen(false);
          else if (queueOpen) setQueueOpen(false);
          else if (stageDirectoryOpen) setStageDirectoryOpen(false);
          else if (aiDrawerOpen) setAiDrawerOpen(false);
          else void window.meloharbor.windowControl('close');
          return;
        }
        if (e.key === 'Backspace' && !inTextEditable && page === 'library') {
          const cur = usePlayerStore.getState().currentTrack;
          if (cur) {
            e.preventDefault();
            void usePlayerStore.getState().deleteTracks([cur.trackId], cur.title);
            return;
          }
        }
      }

      // Track skip shortcuts:
      // - macOS: ⌘←/→ or ⌥←/→ (avoids conflict with macOS Mission Control Ctrl+←/→!)
      // - Windows/Linux/Web: Ctrl+←/→ or Alt+←/→
      const trackSkipModifier = isMac
        ? (e.metaKey || e.altKey) && !e.ctrlKey && !e.shiftKey
        : (e.ctrlKey || e.altKey) && !e.metaKey && !e.shiftKey;
      if (trackSkipModifier && !inTextEditable) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          if (!e.repeat) void usePlayerStore.getState().stepTrack(-1);
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          if (!e.repeat) void usePlayerStore.getState().stepTrack(1);
          return;
        }
      }

      // A menu or the shortcut table is always the topmost layer
      if (e.key === 'Escape' && (closeContextMenu() || shortcutsOpenRef.current)) {
        e.preventDefault();
        setShortcutsOpen(false);
        return;
      }

      if (e.key === 'Escape') {
        if (
          target?.closest?.('[data-testid="header-quick-search"]') ||
          (document.activeElement as HTMLElement | null)?.closest?.('[data-testid="header-quick-search"]')
        ) {
          return;
        }
        if (inTextEditable) {
          e.preventDefault();
          (document.activeElement as HTMLElement | null)?.blur?.();
          return;
        }
        e.preventDefault();
        if (updateModalOpen && updaterState?.availableRelease?.forceUpdate) return;
        const closeHooks = window as unknown as {
          __auruneCloseQrModal?: () => boolean;
          __auruneCloseWeatherPopover?: () => boolean;
          __auruneCloseStagePopovers?: () => boolean;
          __auruneCloseLibraryOverlay?: () => boolean;
          __auruneCloseAvatarCrop?: () => boolean;
          __auruneClosePlayerBarPopover?: () => boolean;
          __auruneCloseHomeOverlay?: () => boolean;
        };
        const closeHomeOverlay = closeHooks.__auruneCloseHomeOverlay;
        if (closeHooks.__auruneCloseQrModal?.()) { /* closed QR auth modal */ }
        else if (closeHooks.__auruneCloseAvatarCrop?.()) { /* closed avatar crop modal */ }
        else if (closeHooks.__auruneCloseStagePopovers?.()) { /* closed portaled stage popover (presets/tools/import/sync) */ }
        else if (closeHooks.__auruneCloseWeatherPopover?.()) { /* closed weather forecast popover */ }
        else if (closeHooks.__auruneCloseLibraryOverlay?.()) { /* closed library overlay modal */ }
        else if (closeHooks.__auruneClosePlayerBarPopover?.()) { /* closed player bar popover */ }
        else if (pendingModInspect) setPendingModInspect(null);
        else if (modNavModalOpen) setModNavModalOpen(false);
        else if (acousticLabOpen) setAcousticLabOpen(false);
        else if (vipTrialPromptOpen) closeVipTrialPrompt();
        else if (updateModalOpen && !updaterState?.availableRelease?.forceUpdate) setUpdateModalOpen(false);
        else if (immersivePopoverOpen) usePlayerStore.getState().setImmersivePopoverOpen(false);
        else if (commandBarOpen) setCommandBarOpen(false);
        else if (scenePanelOpen) setScenePanelOpen(false);
        else if (stageWorkbenchOpen) setStageWorkbenchOpen(false);
        else if (wrappedModalOpen) setWrappedModalOpen(false);
        else if (batchEnrichModalOpen) setBatchEnrichModalOpen(false);
        else if (songNotesModalOpen) closeSongNotesModal();
        else if (closeHomeOverlay?.()) { /* closed home daily recommendations modal (zIndex 91) */ }
        else if (lyricPosterOpen) setLyricPosterOpen(false);
        else if (stemPopoverOpen) setStemPopoverOpen(false);
        else if (soundscapePopoverOpen) setSoundscapePopoverOpen(false);
        else if (mePanelOpen) setMePanelOpen(false);
        else if (queueOpen) setQueueOpen(false);
        else if (stageDirectoryOpen) setStageDirectoryOpen(false);
        else if (aiDrawerOpen) setAiDrawerOpen(false);
        else if (windowFullscreen) void window.meloharbor.windowControl('fullscreen');
        else if (page !== 'home') navigate('home');
        return;
      }

      if (inFormControl || e.isComposing || e.keyCode === 229) return;

      const inArrowControl =
        isArrowNavControl(target) || isArrowNavControl(document.activeElement);
      const anyOverlayOpen =
        Boolean(pendingModInspect) ||
        modNavModalOpen ||
        commandBarOpen ||
        acousticLabOpen ||
        scenePanelOpen ||
        mePanelOpen ||
        queueOpen ||
        aiDrawerOpen ||
        stageDirectoryOpen ||
        songNotesModalOpen ||
        wrappedModalOpen ||
        batchEnrichModalOpen ||
        stageWorkbenchOpen ||
        lyricPosterOpen ||
        stemPopoverOpen ||
        soundscapePopoverOpen ||
        immersivePopoverOpen ||
        vipTrialPromptOpen ||
        updateModalOpen ||
        Boolean(typeof document !== 'undefined' && document.querySelector('[data-testid="home-daily-modal"]'));

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === '?') {
          e.preventDefault();
          setShortcutsOpen(!shortcutsOpenRef.current);
          return;
        }

        // Quick search shortcut '/' (ideal on Android keyboards where Ctrl+K may be intercepted by OEM shortcuts)
        if (e.key === '/' && !e.shiftKey) {
          e.preventDefault();
          setCommandBarOpen(true);
          return;
        }

        // ArrowLeft / ArrowRight -> seek -5s / +5s (yields to sliders, selects, inputs, and open modals)
        if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !inArrowControl && !anyOverlayOpen) {
          const st = usePlayerStore.getState();
          if (st.currentTrack && st.durationSec > 0) {
            e.preventDefault();
            const delta = e.key === 'ArrowRight' ? 5 : -5;
            st.seekTo(Math.max(0, Math.min(st.durationSec, st.positionSec + delta)));
            return;
          }
        }

        // ArrowUp / ArrowDown -> volume +/- 5% (yields to sliders, selects, inputs, and scrollable drawers/modals)
        if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !inArrowControl && !anyOverlayOpen) {
          e.preventDefault();
          const st = usePlayerStore.getState();
          const curVol = st.settings.audio.muted ? 0 : st.settings.audio.volume;
          const nextVol = Math.round(Math.max(0, Math.min(1, curVol + (e.key === 'ArrowUp' ? 0.05 : -0.05))) * 100) / 100;
          void st.updateAudioSettings({ volume: nextVol, muted: nextVol === 0 });
          return;
        }

        if (e.key.toLowerCase() === 'm') {
          e.preventDefault();
          const st = usePlayerStore.getState();
          void st.updateAudioSettings({ muted: !st.settings.audio.muted });
          return;
        }
      }

      if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        replayCurrentLine();
      } else if (e.key.toLowerCase() === 'b' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        void toggleMasterFxAbBypass();
      } else if (e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey && !e.altKey && page === 'stage') {
        e.preventDefault();
        usePlayerStore.getState().openSongNotesModal();
      } else if (
        page === 'stage' &&
        !anyOverlayOpen &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.key === '[' || e.key === ']' || e.key.toLowerCase() === 's')
      ) {
        // 舞台页：[ 上一个场景 · ] 下一个场景 · S 随机换一个
        e.preventDefault();
        if (e.repeat) return;
        if (e.key === '[') goToAdjacentScene(-1);
        else if (e.key === ']') goToAdjacentScene(1);
        else rerollScene();
      } else if (e.key === 'F11') {
        e.preventDefault();
        void window.meloharbor.windowControl('fullscreen');
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (!isSpaceKey(e)) return;
      const target = e.target as HTMLElement | null;
      const inTextEditable = isTextEditableElement(target) || isTextEditableElement(document.activeElement);
      if (e.isComposing || e.keyCode === 229 || inTextEditable) return;
      // Prevent native <button> activation on Space keyup
      e.preventDefault();
      e.stopPropagation();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [
    commandBarOpen,
    modNavModalOpen,
    pendingModInspect,
    setPendingModInspect,
    acousticLabOpen,
    updateModalOpen,
    updaterState,
    songNotesModalOpen,
    wrappedModalOpen,
    batchEnrichModalOpen,
    vipTrialPromptOpen,
    closeVipTrialPrompt,
    stemPopoverOpen,
    soundscapePopoverOpen,
    immersivePopoverOpen,
    stageWorkbenchOpen,
    lyricPosterOpen,
    mePanelOpen,
    scenePanelOpen,
    queueOpen,
    stageDirectoryOpen,
    aiDrawerOpen,
    windowFullscreen,
    perfHudOpen,
    page,
    isMac,
    setCommandBarOpen,
    setAcousticLabOpen,
    setUpdateModalOpen,
    closeSongNotesModal,
    setWrappedModalOpen,
    setBatchEnrichModalOpen,
    setStemPopoverOpen,
    setSoundscapePopoverOpen,
    setStageWorkbenchOpen,
    setLyricPosterOpen,
    setMePanelOpen,
    setScenePanelOpen,
    setQueueOpen,
    setStageDirectoryOpen,
    setAiDrawerOpen,
    setPerfHudOpen,
    navigate,
    togglePlay,
    replayCurrentLine,
  ]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files);
    const modPaths: string[] = [];
    const audioPaths: string[] = [];
    for (const f of files) {
      const p = window.meloharbor.getPathForDroppedFile?.(f) || (f as File & { path?: string }).path || '';
      if (!p) continue;
      const lower = (f.name || p).toLowerCase();
      if (lower.endsWith('.aurunemod') || lower.endsWith('.melomod.json')) {
        modPaths.push(p);
      } else {
        audioPaths.push(p);
      }
    }
    if (modPaths.length > 0) {
      void inspectAndPromptModFile(modPaths[0]);
    }
    if (audioPaths.length > 0) {
      void importDroppedPaths(audioPaths);
    }
  };

  // Sync macOS native traffic-light buttons with 3D Stage auto-hide chrome visibility (never override AppKit in fullscreen)
  useEffect(() => {
    if (!isMac || windowFullscreen) return;
    void window.meloharbor.setWindowButtonVisibility?.(effectiveChromeVisible);
  }, [isMac, windowFullscreen, effectiveChromeVisible]);

  return (
    <div
      data-wallpaper-mode={wallpaperActive ? 'true' : 'false'}
      style={{
        position: 'relative',
        width: '100vw',
        height: '100dvh',
        overflow: 'hidden',
        cursor: page === 'stage' && !effectiveChromeVisible ? 'none' : 'default',
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      {/* Persistent Shared 3D Spatial Particle Universe (NEVER unmounts!) */}
      <SectionErrorBoundary
        label="舞台背景"
        resetKey={`${stageArchitecture}:${startidePreset}:${backgroundLayerId}:${lyricLayerId}`}
        silentFallback={
          <div
            data-testid="stage-backdrop-error-fallback"
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 0,
              pointerEvents: 'none',
              background:
                'radial-gradient(ellipse 75% 65% at 50% 42%, rgba(230, 195, 122, 0.14) 0%, #0b0d14 58%, #040508 100%)',
            }}
          />
        }
      >
        <StageBackdrop chromeVisible={effectiveChromeVisible} />
      </SectionErrorBoundary>

      {/* Dark Velvet Contrast Scrim on Home/Library when a Light Paper stage layer is active,
          so white-gold Home & Library typography ALWAYS maintains >= 10:1 legibility! */}
      {page !== 'stage' && isAnyLightBackdrop && (
        <div
          aria-hidden="true"
          data-testid="light-backdrop-page-scrim"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 5,
            background:
              'radial-gradient(circle at 50% 25%, rgba(16, 15, 20, 0.72), rgba(8, 8, 12, 0.86))',
            pointerEvents: 'none',
          }}
        />
      )}

      {/* Main Foreground Chrome Shell (pointerEvents: none on shell so empty space reaches 3D canvas!) */}
      <div
        className="mh-app-shell"
        data-page={page}
        data-nav-dir={pageNav.dir}
        style={{
          position: 'relative',
          zIndex: 10,
          width: '100%',
          height: '100%',
          display: 'grid',
          gridTemplateRows: wallpaperActive ? '0px 1fr 0px' : 'clamp(52px, 3.6vw, 64px) 1fr clamp(82px, 5.4vw, 96px)',
          padding: wallpaperActive ? 0 : '10px 26px 14px',
          pointerEvents: 'none',
        }}
      >
        {/* Frameless Cosmic Titlebar & Navigation (auto-hidden in Windows Dynamic Wallpaper Mode) */}
        <header
          data-testid="app-header-bar"
          data-light-backdrop={isLightStageSurface ? 'true' : 'false'}
          className={`app-drag mh-chrome-fade ${effectiveChromeVisible ? '' : 'mh-chrome-hidden'}`}
          onDoubleClick={(e) => {
            if (!isMac) return;
            const target = e.target as Element | null;
            if (target?.closest('.app-no-drag, button, input, a')) return;
            void window.meloharbor.windowControl('titlebarDoubleClick');
          }}
          onPointerEnter={(e) => {
            if (e.pointerType === 'mouse') hoverHoldRef.current = true;
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === 'mouse') hoverHoldRef.current = false;
          }}
          style={{
            position: 'relative',
            zIndex: 70,
            display: wallpaperActive ? 'none' : 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            pointerEvents: wallpaperActive ? 'none' : 'auto',
            borderRadius: isLightStageSurface ? 16 : 0,
            marginLeft: isLightStageSurface && isMac && !windowFullscreen ? -16 : 0,
            padding: isLightStageSurface ? '0 14px' : 0,
            background: isLightStageSurface
              ? 'linear-gradient(180deg, rgba(18, 17, 23, 0.84) 0%, rgba(12, 11, 16, 0.88) 100%)'
              : 'transparent',
            backdropFilter: isLightStageSurface ? 'blur(24px) saturate(150%)' : 'none',
            WebkitBackdropFilter: isLightStageSurface ? 'blur(24px) saturate(150%)' : 'none',
            border: isLightStageSurface ? '1px solid rgba(255, 255, 255, 0.20)' : '1px solid transparent',
            boxShadow: isLightStageSurface
              ? 'inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 10px 28px rgba(0, 0, 0, 0.28)'
              : 'none',
            textShadow: isLightStageSurface ? '0 1px 4px rgba(0, 0, 0, 0.45)' : 'none',
            transition:
              'opacity var(--mh-chrome-ms, 260ms) var(--ease-spring-gentle), translate var(--mh-chrome-ms, 260ms) var(--ease-spring-gentle), background 240ms ease, border-color 240ms ease, box-shadow 240ms ease, padding 240ms ease',
          }}
        >
          <div
            className="app-no-drag mh-header-left"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              paddingLeft: isMac && !windowFullscreen ? 78 : 0,
              transition: 'padding-left 280ms var(--ease-spring-fluid)',
            }}
          >
            <div
              className="mh-brand-btn"
              style={{ display: 'flex', alignItems: 'center', gap: 10, marginRight: 16, cursor: 'pointer' }}
              onClick={() => navigate('home')}
            >
              <svg width="28" height="28" viewBox="0 0 36 36" fill="none" aria-hidden="true">
                {AURUNE_MARK.rings.map((ring) => (
                  <circle
                    key={ring.r}
                    cx="18"
                    cy="18"
                    r={ring.r}
                    stroke="var(--mh-accent)"
                    strokeOpacity={ring.opacity}
                    strokeWidth={ring.width}
                  />
                ))}
                <path
                  d={AURUNE_MARK.letter.d}
                  stroke="var(--mh-accent)"
                  strokeWidth={AURUNE_MARK.letter.width}
                  strokeLinecap="butt"
                  strokeLinejoin="miter"
                />
                <path
                  d={AURUNE_MARK.orbitBack.d}
                  stroke="var(--mh-accent)"
                  strokeOpacity={AURUNE_MARK.orbitBack.opacity}
                  strokeWidth={AURUNE_MARK.orbitBack.width}
                  strokeLinecap="round"
                />
                <path
                  d={AURUNE_MARK.orbitFront.d}
                  stroke="var(--mh-accent)"
                  strokeWidth={AURUNE_MARK.orbitFront.width}
                  strokeLinecap="round"
                />
                <circle
                  cx={AURUNE_MARK.star.cx}
                  cy={AURUNE_MARK.star.cy}
                  r={AURUNE_MARK.star.r}
                  fill="var(--mh-accent-soft)"
                />
              </svg>
              <span
                className="mh-brand-wordmark"
                style={{
                  fontWeight: 500,
                  fontSize: 'clamp(17px, 1.18vw, 22px)',
                  letterSpacing: 3.2,
                  color: 'var(--mh-accent-soft)',
                }}
              >
                AURUNE
              </span>
            </div>

            <div ref={navTrackRef} className="mh-nav-morph-track">
              {navPillStyle.ready && (
                <span
                  aria-hidden="true"
                  className="mh-nav-morph-pill"
                  style={{
                    transform: `translate3d(${navPillStyle.left}px, 0, 0)`,
                    width: navPillStyle.width,
                  }}
                />
              )}
              <button
                ref={(el) => {
                  navBtnRefs.current.home = el;
                }}
                data-testid="nav-home"
                className={`mh-btn mh-nav-tab-btn ${page === 'home' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                style={{ fontSize: 'clamp(12.5px, 0.88vw, 15.5px)' }}
                onClick={() => navigate('home')}
              >
                主页
              </button>
              <button
                ref={(el) => {
                  navBtnRefs.current.library = el;
                }}
                data-testid="nav-library"
                className={`mh-btn mh-nav-tab-btn ${page === 'library' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                style={{ fontSize: 'clamp(12.5px, 0.88vw, 15.5px)' }}
                onClick={() => navigate('library')}
              >
                曲库
              </button>
              <button
                ref={(el) => {
                  navBtnRefs.current.stage = el;
                }}
                data-testid="nav-stage"
                className={`mh-btn mh-nav-tab-btn ${page === 'stage' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                style={{ fontSize: 'clamp(12.5px, 0.88vw, 15.5px)' }}
                onClick={() => navigate('stage')}
              >
                3D 舞台
              </button>
            </div>

            <SectionErrorBoundary label="快捷搜索" compact>
              <HeaderQuickSearch />
            </SectionErrorBoundary>
          </div>

          <div className="app-no-drag mh-header-right" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {hifiStatus?.active && (
              <span
                data-testid="hifi-master-badge"
                style={{
                  fontSize: 10.5,
                  padding: '3px 9px',
                  borderRadius: 999,
                  background: 'rgba(var(--mh-accent-rgb), 0.2)',
                  border: '1px solid rgba(var(--mh-accent-rgb), 0.52)',
                  color: 'var(--mh-accent-soft)',
                  letterSpacing: 0.4,
                  fontWeight: 600,
                }}
                title={
                  isMac
                    ? 'Hi-Fi CoreAudio 独占位精确直通已启用（WebAudio DSP 已旁路）'
                    : 'Hi-Fi WASAPI 独占位精确直通已启用（WebAudio DSP 已旁路）'
                }
              >
                Hi-Fi {hifiStatus.exclusiveActive ? (isMac ? 'CoreAudio 独占' : 'WASAPI 独占') : '直通'}
                {hifiStatus.sampleRate ? ` · ${Math.round(hifiStatus.sampleRate / 1000)}kHz` : ''}
                {hifiStatus.bitDepth ? `/${hifiStatus.bitDepth}bit` : ''}
              </span>
            )}
            <button
              data-testid="nav-command-bar"
              className="mh-btn mh-btn-ghost mh-mobile-hide"
              style={{ fontSize: 'clamp(12px, 0.84vw, 15px)' }}
              onClick={() => setCommandBarOpen(true)}
              title={isMac ? '全局命令条 (⌘K)' : '全局命令条 (Ctrl+K)'}
            >
              <Command size={14} color="var(--mh-accent)" /> {isMac ? '⌘K' : 'Ctrl+K'}
            </button>
            <button
              data-testid="nav-ai-copilot"
              className={`mh-btn ${aiDrawerOpen ? 'mh-btn-active' : 'mh-btn-ghost'}`}
              style={{ fontSize: 'clamp(12px, 0.84vw, 15px)', color: 'var(--mh-accent-soft)' }}
              onClick={() => setAiDrawerOpen(!aiDrawerOpen)}
              title="AI 副驾"
            >
              <Sparkles size={14} color="var(--mh-accent)" /> <span className="mh-mobile-hide-label">AI 副驾</span>
            </button>
            <button
              data-testid="nav-scene-panel"
              className={`mh-btn ${scenePanelOpen ? 'mh-btn-active' : 'mh-btn-ghost'}`}
              style={{ fontSize: 'clamp(12px, 0.84vw, 15px)' }}
              onClick={() => setScenePanelOpen(!scenePanelOpen)}
              title="空间调景与设置"
            >
              <SlidersHorizontal size={14} /> <span className="mh-mobile-hide-label">空间调景&amp;设置</span>
            </button>
            <button
              data-testid="nav-me-center"
              className={`mh-btn ${mePanelOpen ? 'mh-btn-active' : ''}`}
              style={{
                position: 'relative',
                fontSize: 'clamp(12px, 0.84vw, 15px)',
                padding: userAvatarUrl ? '4px 12px 4px 6px' : '6px 12px',
                borderRadius: 999,
                color: 'var(--mh-accent-soft)',
                borderColor: 'rgba(var(--mh-accent-rgb), 0.38)',
                maxWidth: 186,
              }}
              onClick={() => setMePanelOpen(!mePanelOpen)}
              title="我的 · 个人中心、主题调色与全部设置"
            >
              {userAvatarUrl ? (
                <img
                  data-testid="nav-me-avatar"
                  src={userAvatarUrl}
                  alt={userProfile?.nickname || '头像'}
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: '50%',
                    objectFit: 'cover',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.6)',
                    flexShrink: 0,
                  }}
                />
              ) : (
                <User size={13} color="var(--mh-accent)" />
              )}
              <span
                data-testid="nav-me-nickname"
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  maxWidth: 96,
                }}
              >
                {userProfile?.nickname
                  ? Array.from(userProfile.nickname).length > 8
                    ? `${Array.from(userProfile.nickname).slice(0, 8).join('')}…`
                    : userProfile.nickname
                  : '我的'}
              </span>
              {(updaterState?.status === 'available' || updaterState?.status === 'ready_to_install') && (
                <span
                  data-testid="updater-nav-dot"
                  title={`发现新版本 ${updaterState.availableRelease?.displayVersion ?? ''}`}
                  style={{
                    position: 'absolute',
                    top: 2,
                    right: 3,
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: 'var(--mh-accent)',
                    boxShadow: '0 0 8px var(--mh-accent)',
                  }}
                />
              )}
            </button>
            {isWebRuntime && webPendingFolderCount > 0 && (
              <button
                data-testid="web-restore-folders-btn"
                className="mh-btn"
                style={{ fontSize: 12, padding: '5px 10px', borderColor: 'rgba(var(--mh-accent-rgb), 0.45)' }}
                onClick={() => void webRestoreFolderPermissions()}
                title="一键恢复已导入本地音乐目录的浏览器直读授权"
              >
                <FolderCheck size={13} color="var(--mh-accent)" /> 恢复目录 ({webPendingFolderCount})
              </button>
            )}
            {isWebRuntime && pwaUpdateReady && (
              <button
                data-testid="web-pwa-update-btn"
                className="mh-btn mh-btn-gold"
                style={{ fontSize: 12, padding: '5px 10px', borderRadius: 999 }}
                onClick={() => applyPwaUpdate()}
                title="检测到网页端新版本，点击立即刷新生效"
              >
                <RefreshCw size={12} /> 刷新新版
              </button>
            )}
            {isWebRuntime && pwaInstallable && (
              <button
                data-testid="web-pwa-install-btn"
                className="mh-btn mh-mobile-hide"
                style={{ fontSize: 12, padding: '5px 10px', borderRadius: 999 }}
                onClick={() => void triggerPwaInstall()}
                title="将 Aurune 安装为独立桌面 / 手机 PWA 应用"
              >
                <Download size={12} color="var(--mh-accent)" /> 安装 PWA
              </button>
            )}
            {isWebRuntime && (
              <button
                data-testid="web-download-desktop-btn"
                className="mh-btn mh-btn-ghost mh-mobile-hide"
                style={{ fontSize: 12, padding: '5px 10px', color: 'var(--mh-accent-soft)' }}
                onClick={() => void window.meloharbor.openExternalUrl('https://github.com/MoYan-JY/Aurune/releases/latest')}
                title="下载 Aurune Windows 完整版（解锁 Win11 动态壁纸、任务栏歌词、四平台扫码与 RTX NVENC 导出）"
              >
                <Download size={13} color="var(--mh-accent)" /> 下载桌面版
              </button>
            )}
            <button
              className="mh-btn mh-btn-ghost mh-mobile-hide"
              onClick={() => void window.meloharbor.windowControl('fullscreen')}
              title={isMac ? '全屏 (⌃⌘F)' : '全屏 (F11)'}
            >
              {windowFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
            {capabilities.runtime === 'electron' && !isMac && (
              <>
                <button
                  className="mh-btn mh-btn-ghost"
                  style={{ padding: '6px 9px' }}
                  onClick={() => void window.meloharbor.windowControl('minimize')}
                  title="最小化"
                >
                  <Minus size={14} />
                </button>
                <button
                  className="mh-btn mh-btn-ghost"
                  style={{ padding: '6px 9px' }}
                  onClick={() => void window.meloharbor.windowControl('toggleMaximize')}
                  title="最大化/还原"
                >
                  <Square size={12} />
                </button>
                <button
                  className="mh-btn mh-btn-ghost"
                  style={{ padding: '6px 9px' }}
                  onClick={() => void window.meloharbor.windowControl('close')}
                  title="关闭"
                >
                  <X size={15} />
                </button>
              </>
            )}
          </div>
        </header>

        {/* Active View */}
        <main
          style={{
            minHeight: 0,
            overflow: 'hidden',
            position: 'relative',
            pointerEvents: page === 'library' && !sceneLiveScrubbing ? 'auto' : 'none',
            opacity: sceneLiveScrubbing && page !== 'stage' ? 0 : 1,
            transition: 'opacity 160ms ease',
          }}
        >
          <SectionErrorBoundary label={page === 'library' ? '曲库' : page === 'stage' ? '3D 舞台' : '主页'} resetKey={page}>
            {page === 'home' && <HomePage />}
            {page === 'library' && <LibraryPage />}
            {page === 'stage' && <StagePage chromeVisible={effectiveChromeVisible} />}
          </SectionErrorBoundary>
        </main>

        {/* Bottom Spatial Glass Playback Bar (auto-hidden in Windows Dynamic Wallpaper or Cinema Dock / Minimal Pill Stage) */}
        <footer
          onPointerEnter={(e) => {
            if (e.pointerType === 'mouse') hoverHoldRef.current = true;
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === 'mouse') hoverHoldRef.current = false;
          }}
          style={{
            display: hideBottomPlayerBar ? 'none' : 'flex',
            alignItems: 'flex-end',
            pointerEvents: hideBottomPlayerBar ? 'none' : 'auto',
          }}
        >
          <SectionErrorBoundary label="播放栏" compact>
            <PlayerBar chromeVisible={effectiveChromeVisible} />
          </SectionErrorBoundary>
        </footer>
      </div>

      {/* Mobile Portrait Floating Apple iOS 26 Liquid Glass 4-Tab Navigation Capsule */}
      {!wallpaperActive && (() => {
        const activeNavIdx = mePanelOpen ? 3 : page === 'library' ? 1 : page === 'stage' ? 2 : 0;
        return (
        <nav
          data-testid="mobile-bottom-nav"
          className={`mh-mobile-bottom-nav mh-chrome-fade ${hideMobileBottomNav ? 'mh-chrome-hidden mh-mobile-nav-hidden' : ''}`}
          aria-label="移动端主导航"
          aria-hidden={hideMobileBottomNav}
          style={{ ['--mh-nav-idx' as string]: activeNavIdx }}
        >
          <span className="mh-mobile-nav-lens" aria-hidden="true" />
          <button
            type="button"
            data-testid="mobile-nav-home"
            className={`mh-mobile-nav-btn ${page === 'home' && !mePanelOpen ? 'is-active' : ''}`}
            aria-current={page === 'home' && !mePanelOpen ? 'page' : undefined}
            onClick={() => handleMobileNavTap('home')}
          >
            <Home size={19} />
            <span>主页</span>
          </button>
          <button
            type="button"
            data-testid="mobile-nav-library"
            className={`mh-mobile-nav-btn ${page === 'library' && !mePanelOpen ? 'is-active' : ''}`}
            aria-current={page === 'library' && !mePanelOpen ? 'page' : undefined}
            onClick={() => handleMobileNavTap('library')}
          >
            <Library size={19} />
            <span>曲库</span>
          </button>
          <button
            type="button"
            data-testid="mobile-nav-stage"
            className={`mh-mobile-nav-btn ${page === 'stage' && !mePanelOpen ? 'is-active' : ''}`}
            aria-current={page === 'stage' && !mePanelOpen ? 'page' : undefined}
            onClick={() => handleMobileNavTap('stage')}
          >
            <Orbit size={19} />
            <span>舞台</span>
          </button>
          <button
            type="button"
            data-testid="mobile-nav-me"
            className={`mh-mobile-nav-btn ${mePanelOpen ? 'is-active' : ''}`}
            aria-current={mePanelOpen ? 'page' : undefined}
            onClick={() => handleMobileNavTap('me')}
          >
            <User size={19} />
            <span>我的</span>
          </button>
        </nav>
        );
      })()}

      {/* Android Immersive Stage 12dp / 46% Top-Corner Micro Clock & Ring Battery HUD */}
      {isAndroidHost && (
        <AndroidImmersiveMicroHud
          visible={showMicroHud}
          isLightStageSurface={isLightStageSurface}
        />
      )}

      {/* Drawers, Command Bar, Poster Modal & Diagnostics HUD */}
      <SectionErrorBoundary label="浮层面板" compact>
        <ScenePanel />
        <MeCenterDrawer />
        <QueueDrawer />
        <AiCopilotDrawer />
        <CommandBar />
        <LyricPosterModal />
        <StageWorkbenchModal />
        <StemMixerPopover />
        <SoundscapePopover />
        <ImmersiveAudioPopover />
        <SongNotesModal />
        <HarborWrappedModal />
        <BatchEnrichModal />
        <UpdateModal />
        <VipTrialAlternativeModal />
        <PerformanceHud />
        <ContextMenuHost />
        <ShortcutSheet open={shortcutsOpen} isMac={isMac} onClose={() => setShortcutsOpen(false)} />
        <HoverTips />
      </SectionErrorBoundary>

      {/* Gentle macOS /Volumes/ or /AppTranslocation/ drag-to-Applications guidance banner */}
      {!wallpaperActive && installLocationNotice && (
        <div
          data-testid="mac-install-location-banner"
          className="mh-pop-in"
          style={{
            position: 'fixed',
            top: 66,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 74,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            maxWidth: 'min(92vw, 740px)',
            padding: '8px 14px',
            borderRadius: 14,
            background: 'linear-gradient(155deg, rgba(255,255,255,0.12), rgba(14,12,9,0.84))',
            backdropFilter: 'blur(18px) saturate(145%)',
            WebkitBackdropFilter: 'blur(18px) saturate(145%)',
            border: '1px solid rgba(var(--mh-accent-rgb), 0.5)',
            boxShadow: '0 16px 40px rgba(0, 0, 0, 0.52)',
            color: '#fffdf8',
            fontSize: 12,
            pointerEvents: 'auto',
          }}
        >
          <Sparkles size={14} color="var(--mh-accent)" style={{ flexShrink: 0 }} />
          <span style={{ lineHeight: 1.5 }}>{installLocationNotice.message}</span>
          <button
            type="button"
            className="mh-btn mh-btn-ghost"
            style={{ padding: 3, flexShrink: 0 }}
            onClick={dismissInstallLocationNotice}
            title="知道了"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Pending Update Recovery Banner (surfaced when a prior swap timed out or was interrupted) */}
      {!wallpaperActive && !updateModalOpen && updaterState?.pendingRecovery && (
        <div
          data-testid="updater-recovery-banner"
          className="mh-liquid-surface mh-pop-in mh-notice-rise"
          style={{
            position: 'fixed',
            bottom: 152,
            right: 26,
            zIndex: 74,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 12px 8px 14px',
            borderRadius: 999,
            overflow: 'hidden',
            color: '#fff4e0',
            border: '1px solid rgba(251, 191, 36, 0.5)',
            fontSize: 12,
            pointerEvents: 'auto',
          }}
        >
          <span>检测到上次未完成的更新事务（已保留备份）</span>
          <button
            data-testid="updater-recovery-open-btn"
            className="mh-btn mh-btn-gold"
            style={{ fontSize: 11, padding: '3px 10px', borderRadius: 999 }}
            onClick={() => setUpdateModalOpen(true)}
          >
            查看并恢复
          </button>
        </div>
      )}

      {/* Unobtrusive Non-Modal Update Pill Banner (Never interrupts listening) */}
      {!wallpaperActive &&
        !updateBannerDismissed &&
        !updateModalOpen &&
        updaterState?.availableRelease &&
        (updaterState.status === 'available' || updaterState.status === 'ready_to_install') && (
          <div
            data-testid="updater-toast-banner"
            className="mh-liquid-surface mh-pop-in mh-notice-rise"
            style={{
              position: 'fixed',
              bottom: 102,
              right: 26,
              zIndex: 72,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '8px 12px 8px 14px',
              borderRadius: 999,
              overflow: 'hidden',
              color: '#fffdf8',
              fontSize: 12,
              pointerEvents: 'auto',
            }}
          >
            <Sparkles size={14} color="var(--mh-accent)" />
            <span>
              {updaterState.status === 'ready_to_install'
                ? `新版本 ${updaterState.availableRelease.displayVersion} 已就绪`
                : `发现新版本 ${updaterState.availableRelease.displayVersion}`}
            </span>
            <button
              data-testid="updater-banner-open-btn"
              className="mh-btn mh-btn-gold"
              style={{ fontSize: 11, padding: '3px 10px', borderRadius: 999 }}
              onClick={() => setUpdateModalOpen(true)}
            >
              查看详情
            </button>
            {!updaterState.availableRelease.forceUpdate && (
              <button
                className="mh-btn mh-btn-ghost"
                style={{ padding: 2 }}
                onClick={dismissUpdateBanner}
                title="稍后提醒"
              >
                <X size={13} />
              </button>
            )}
          </div>
        )}

      {/* Instant Non-Blocking Online Track Resolving Indicator (zero "frozen app" perception!) */}
      {!wallpaperActive && resolvingTrack && !vipTrialPromptOpen && (
        <div
          data-testid="resolving-track-pill"
          className="mh-liquid-surface mh-pop-in"
          style={{
            position: 'fixed',
            top: 66,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 118,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '7px 16px',
            borderRadius: 999,
            overflow: 'hidden',
            color: '#fffdf8',
            fontSize: 12,
            fontWeight: 500,
            pointerEvents: 'none',
          }}
        >
          <Loader2 size={14} color="var(--mh-accent)" className="mh-spin" />
          <span>正在加载音源《{resolvingTrack.title}》…</span>
        </div>
      )}

      {/* Android In-App Official Provider QR Login Modal (NetEase / KuGou / Qishui) */}
      <ProviderQrLoginModal />

      {/* Android First-Launch Privacy Policy Consent Gate (blocks background network checks before consent) */}
      {privacyPrompt.shouldRender && (
        <AndroidPrivacyConsentModal
          isExiting={privacyPrompt.isExiting}
          onAccept={() => {
            try {
              localStorage.setItem(ANDROID_PRIVACY_CONSENT_KEY, 'accepted');
            } catch {
              // ignore
            }
            setAndroidPrivacyPromptDismissed(true);
          }}
          onOfflineOnly={() => {
            setAndroidPrivacyPromptDismissed(true);
          }}
        />
      )}

      {/* Aurune Acoustic Engine v2 (AAE-2) Mastering Lab Modal */}
      <AcousticLabModal />

      {/* Mod Framework v2.1 Floating Nav Page Launcher & Multi-Tab Modal (synced with 3D Stage auto-hide chrome) */}
      {!wallpaperActive && effectiveChromeVisible && modSnapshot.navPages.length > 0 && !modNavModalOpen && (() => {
        const isCinemaDockStage =
          page === 'stage' && stageArchitecture === 'layered_mix' && stageChromeStyle === 'cinema_dock';
        const isMinimalPillStage =
          page === 'stage' && stageArchitecture === 'layered_mix' && stageChromeStyle === 'minimal_pill';
        const modLauncherRight = isCinemaDockStage && !dockCollapsed ? 378 : 22;
        const modLauncherBottom = hideBottomPlayerBar
          ? (isCinemaDockStage && dockCollapsed) || isMinimalPillStage
            ? 72
            : 24
          : 108;
        return (
          <button
            type="button"
            data-testid="mod-nav-page-launcher"
            className="mh-btn mh-liquid-surface"
            onClick={() => setModNavModalOpen(true)}
            style={{
              position: 'fixed',
              right: modLauncherRight,
              bottom: modLauncherBottom,
              zIndex: 68,
              padding: '7px 14px',
              borderRadius: 999,
              fontSize: 12,
              transition: 'right 260ms cubic-bezier(0.22, 1, 0.36, 1), bottom 260ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          >
            <Sparkles size={13} color="var(--mh-accent)" />
            <span>
              {modSnapshot.navPages.length > 1
                ? `Mod 扩展 (${modSnapshot.navPages.length})`
                : modSnapshot.navPages[0]?.title || 'Mod 扩展'}
            </span>
          </button>
        );
      })()}
      {shownModInspect.value && (
        <ModPermissionConfirmModal
          inspected={shownModInspect.value}
          isExiting={shownModInspect.isExiting}
          existingMod={
            meloMods.find((m) => m.id === shownModInspect.value?.manifest?.id) ?? null
          }
          installing={modInstalling}
          onCancel={() => setPendingModInspect(null)}
          onConfirm={async (importOptions) => {
            if (!pendingModInspect) return;
            setModInstalling(true);
            try {
              const res = await window.meloharbor.meloModImport(
                pendingModInspect.filePath,
                importOptions
              );
              if (res.ok && res.mod) {
                await refreshMeloMods();
                pushToast(`已授权并安全安装 Mod「${res.mod.manifest.name}」`, 'success');
                setPendingModInspect(null);
              } else if (res.error) {
                pushToast(res.error, 'warn');
              }
            } finally {
              setModInstalling(false);
            }
          }}
        />
      )}
      {modNavPresence.shouldRender && modSnapshot.navPages.length > 0 && (() => {
        const selectedNav =
          modSnapshot.navPages.find((p) => p.modId === activeModNavId) ?? modSnapshot.navPages[0];
        return (
          <div
            data-testid="mod-nav-page-modal"
            className={`mh-presence-scrim${modNavPresence.isExiting ? ' is-exiting' : ''}`}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 135,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding:
                'calc(12px + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(12px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(12px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(12px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
              boxSizing: 'border-box',
              background: 'rgba(6, 6, 8, 0.65)',
              backdropFilter: 'blur(12px)',
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setModNavModalOpen(false);
            }}
          >
            <div
              className={`mh-liquid-popover mh-presence-modal${modNavPresence.isExiting ? ' is-exiting' : ''}`}
              style={{
                width: '100%',
                maxWidth: 640,
                maxHeight: 'min(86dvh, 100%)',
                overflow: 'hidden',
                borderRadius: 22,
                padding: 18,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
                boxSizing: 'border-box',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: '#fffdf8' }}>
                  {selectedNav?.title || 'Mod 扩展页面'}
                </div>
                <button
                  type="button"
                  className="mh-btn mh-btn-ghost"
                  style={{ padding: 4 }}
                  onClick={() => setModNavModalOpen(false)}
                >
                  <X size={15} />
                </button>
              </div>
              {modSnapshot.navPages.length > 1 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, flexShrink: 0 }}>
                  {modSnapshot.navPages.map((pg) => {
                    const isCur = pg.modId === selectedNav?.modId;
                    return (
                      <button
                        key={`${pg.modId}:${pg.slotId}`}
                        type="button"
                        data-testid={`mod-nav-tab-${pg.modId}`}
                        className={`mh-btn ${isCur ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                        style={{ fontSize: 11.5, padding: '4px 11px', borderRadius: 999 }}
                        onClick={() => setActiveModNavId(pg.modId)}
                      >
                        {pg.title || pg.modName}
                      </button>
                    );
                  })}
                </div>
              )}
              <div
                style={{
                  flex: '1 1 auto',
                  minHeight: 0,
                  overflowY: 'auto',
                  overscrollBehavior: 'contain',
                  WebkitOverflowScrolling: 'touch',
                  touchAction: 'pan-y',
                  paddingRight: 2,
                }}
              >
                <ModSlotHost slot="nav.page" modIdFilter={selectedNav?.modId} />
              </div>
            </div>
          </div>
        );
      })()}

      {/* Toast Notifications & 6s Unplayable Auto-Skip Countdown Pill (Transparent Black-Gold Glass) */}
      <div
        className="mh-toast-stack"
        style={{
          position: 'fixed',
          top: 64,
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 120,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 6,
          pointerEvents: 'none',
        }}
      >
        {!wallpaperActive && !vipTrialPromptOpen && <UnplayableAutoSkipPill />}
        <ToastList />
      </div>
    </div>
  );
};
