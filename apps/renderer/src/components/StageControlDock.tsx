// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Disc,
  Headphones,
  Heart,
  Layers,
  ListMusic,
  ListOrdered,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  BUILTIN_BACKGROUND_LAYERS,
  BUILTIN_LYRIC_LAYERS,
  LYRIC_LAYER_CATEGORIES,
  STAGE_LAYER_COMBINATION_COUNT,
  cycleBackgroundLayer,
  cycleLyricLayer,
  getBackgroundLayerMeta,
  getLyricLayerCategory,
  getLyricLayerMeta,
  getLyricLayersByCategory,
  type LyricLayerCategory,
  type PlayMode,
} from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const MODE_ORDER: PlayMode[] = ['sequence', 'repeat_all', 'repeat_one', 'shuffle'];
const MODE_LABEL: Record<PlayMode, string> = {
  sequence: '顺序播放',
  repeat_all: '列表循环',
  repeat_one: '单曲循环',
  shuffle: '随机播放',
};

/**
 * StageControlDock (v2.1.0):
 * 1. `cinema_dock`: Right-side 232px liquid-frosted floating dock with 1:1 album cover, 5 icon tabs,
 *    loop / cinnabar #B83232 heart / FX row, volume bar, Dual-Row Orthogonal Mix Switcher
 *    (Row 1: Lyric Layer < > + Row 2: Background Material < >), Default/AI Theme/Custom segmented control,
 *    press `F` to collapse to bottom-right micro-pill, auto-hides smoothly after 3s idle.
 * 2. `minimal_pill`: Zero sidebar, bottom-center feathered radial dark mist + 2-line mini lyric preview +
 *    capsule progress bar + tiny bottom-right round restore button.
 * 3. Universal「接下来播放（Up Next）」card sliding in at bottom-left when remaining <= 12s (or previewed).
 */
export const StageControlDock: React.FC<{ chromeVisible: boolean }> = ({ chromeVisible }) => {
  const visual = usePlayerStore((s) => s.settings.visual);
  const audio = usePlayerStore((s) => s.settings.audio);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const currentCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const plannedNextTarget = usePlayerStore((s) => s.plannedNextTarget);
  const playing = usePlayerStore((s) => s.playing);
  const positionSec = usePlayerStore((s) => s.positionSec);
  const durationSec = usePlayerStore((s) => s.durationSec);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const activeLyricIndex = usePlayerStore((s) => s.activeLyricIndex);

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const stepTrack = usePlayerStore((s) => s.stepTrack);
  const seekTo = usePlayerStore((s) => s.seekTo);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  const toggleLyricTranslation = usePlayerStore((s) => s.toggleLyricTranslation);
  const translatingLyrics = usePlayerStore((s) => s.translatingLyrics);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const updateAudioSettings = usePlayerStore((s) => s.updateAudioSettings);
  const setQueueOpen = usePlayerStore((s) => s.setQueueOpen);
  const openSongNotesModal = usePlayerStore((s) => s.openSongNotesModal);
  const setImmersivePopoverOpen = usePlayerStore((s) => s.setImmersivePopoverOpen);
  const setStageWorkbenchOpen = usePlayerStore((s) => s.setStageWorkbenchOpen);
  const openScenePanel = usePlayerStore((s) => s.openScenePanel);
  const refreshTrackMoodTheme = usePlayerStore((s) => s.refreshTrackMoodTheme);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [mixDrawerOpen, setMixDrawerOpen] = useState(false);
  const [lyricCatFilter, setLyricCatFilter] = useState<LyricLayerCategory | 'all'>('all');
  const [forceUpNextPreview, setForceUpNextPreview] = useState(false);
  const [nextCoverUrl, setNextCoverUrl] = useState<string>('');
  const [isMobilePortrait, setIsMobilePortrait] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 768 && window.innerHeight > window.innerWidth : false
  );
  const [mobileDockExpanded, setMobileDockExpanded] = useState<boolean>(false);

  useEffect(() => {
    const onResize = () => {
      const next = window.innerWidth <= 768 && window.innerHeight > window.innerWidth;
      setIsMobilePortrait(next);
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Android Hardware Back hook: collapse mix drawer / expanded portrait Stage sheet before leaving Stage
  useEffect(() => {
    const win = window as unknown as { __auruneCloseStageDock?: () => boolean };
    win.__auruneCloseStageDock = () => {
      if (mixDrawerOpen) {
        setMixDrawerOpen(false);
        return true;
      }
      if (mobileDockExpanded) {
        setMobileDockExpanded(false);
        return true;
      }
      return false;
    };
    return () => {
      delete win.__auruneCloseStageDock;
    };
  }, [mixDrawerOpen, mobileDockExpanded]);

  const chromeStyle = visual.stageChromeStyle || 'classic_bar';
  const dockCollapsed = isMobilePortrait ? !mobileDockExpanded : Boolean(visual.dockCollapsed);
  const bgLayerId = visual.backgroundLayerId || 'bg_porcelain_fold';
  const lyricLayerId = visual.lyricLayerId || 'lyric_diorama_ribbon';
  const bgMeta = getBackgroundLayerMeta(bgLayerId);
  const lyricMeta = getLyricLayerMeta(lyricLayerId);
  const isLightDockSurface = Boolean(bgMeta.lightSurface || lyricMeta.lightSurface);
  const recommendedBgMeta = getBackgroundLayerMeta(lyricMeta.recommendedBgId);
  const filteredLyricLayers = useMemo(
    () => getLyricLayersByCategory(lyricCatFilter),
    [lyricCatFilter]
  );

  // Keyboard shortcut `F` toggles dock collapse when in cinema_dock mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement;
      if (inInput || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() === 'f' && chromeStyle === 'cinema_dock') {
        e.preventDefault();
        void updateVisualSettings({ dockCollapsed: !dockCollapsed });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [chromeStyle, dockCollapsed, updateVisualSettings]);

  // Keep Up-Next preview event listener mounted continuously across chromeStyle transitions (zero drop gap)
  useEffect(() => {
    const onPreviewUpNext = (ev: Event) => {
      const detail = (ev as CustomEvent<{ show?: boolean }>).detail;
      setForceUpNextPreview(detail?.show !== false);
    };
    window.addEventListener('meloharbor:previewUpNext', onPreviewUpNext);
    return () => {
      window.removeEventListener('meloharbor:previewUpNext', onPreviewUpNext);
    };
  }, []);

  // Single source of truth: read `plannedNextTarget` from usePlayerStore so the bottom-left
  // 「接下来播放」card ALWAYS matches the exact next song played by onTrackEnded / Gapless / stepTrack(1)!
  const nextTrack = plannedNextTarget?.track ?? null;

  useEffect(() => {
    let cancelled = false;
    if (!nextTrack?.coverCacheKey) {
      setNextCoverUrl('');
      return;
    }
    void window.meloharbor
      .toLocalMediaUrl(nextTrack.coverCacheKey)
      .then((u) => {
        if (!cancelled) setNextCoverUrl(u || '');
      })
      .catch(() => {
        if (!cancelled) {
          setNextCoverUrl(/^https?:\/\//i.test(nextTrack.coverCacheKey || '') ? nextTrack.coverCacheKey || '' : '');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [nextTrack]);

  const remainingSec = durationSec > 0 ? Math.max(0, durationSec - positionSec) : 999;
  const showUpNext =
    visual.showUpNextToast !== false &&
    audio.playMode !== 'repeat_one' &&
    Boolean(nextTrack) &&
    (forceUpNextPreview || (durationSec > 15 && remainingSec <= 12 && remainingSec > 0.2));

  const activeLineObj =
    lyrics && activeLyricIndex >= 0 && activeLyricIndex < lyrics.lines.length
      ? lyrics.lines[activeLyricIndex]
      : null;
  const activeLineText = activeLineObj?.text || currentTrack?.title || 'Aurune';
  const activeTranslationText =
    visual.showTranslation && activeLineObj?.translation ? activeLineObj.translation : '';
  const nextLineText =
    activeTranslationText ||
    (lyrics && activeLyricIndex >= 0 && activeLyricIndex + 1 < lyrics.lines.length
      ? lyrics.lines[activeLyricIndex + 1].text
      : currentTrack?.artist || '');

  const themeSegment: 'default' | 'ai' | 'custom' = visual.aiThemeEnabled
    ? 'ai'
    : !visual.adaptiveCoverAccent && (visual.themeAccent || '#e6c37a').toLowerCase() === '#e6c37a'
      ? 'default'
      : 'custom';

  const cycleMode = () => {
    const idx = MODE_ORDER.indexOf(audio.playMode);
    const next = MODE_ORDER[(idx + 1) % MODE_ORDER.length];
    void updateAudioSettings({ playMode: next });
    pushToast(`播放模式：${MODE_LABEL[next]}`, 'info');
  };

  const pct = durationSec > 0 ? Math.min(100, (positionSec / durationSec) * 100) : 0;

  return (
    <>
      {/* Universal「接下来播放（Up Next）」Bottom-Left Toast Card (remaining <= 12s; hides in 5s immersive mode) */}
      {showUpNext && nextTrack && (
        <button
          type="button"
          data-testid="up-next-toast"
          className={`mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
          onClick={() => {
            setForceUpNextPreview(false);
            void stepTrack(1);
          }}
          style={{
            position: 'fixed',
            left: 24,
            bottom: chromeStyle === 'classic_bar' ? 106 : 26,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 14px 8px 8px',
            borderRadius: 16,
            background: 'linear-gradient(155deg, rgba(255,255,255,0.10), rgba(12,11,10,0.82))',
            backdropFilter: 'blur(18px) saturate(140%)',
            WebkitBackdropFilter: 'blur(18px) saturate(140%)',
            border: '1px solid rgba(var(--mh-accent-rgb), 0.42)',
            boxShadow: '0 16px 40px rgba(0, 0, 0, 0.54)',
            color: '#fffdf8',
            pointerEvents: chromeVisible ? 'auto' : 'none',
            cursor: 'pointer',
            zIndex: 74,
            maxWidth: 292,
            textAlign: 'left',
          }}
        >
          <div
            style={{
              width: 42,
              height: 42,
              borderRadius: 10,
              overflow: 'hidden',
              background: 'rgba(255,255,255,0.08)',
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {nextCoverUrl ? (
              <img src={nextCoverUrl} alt={nextTrack.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <Disc size={20} color="var(--mh-accent)" />
            )}
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 10.5, color: 'var(--mh-accent)', fontWeight: 600, letterSpacing: '0.06em' }}>
              接下来播放 · {forceUpNextPreview ? '即将切入' : `${Math.ceil(remainingSec)}s`}
            </div>
            <div
              style={{
                fontSize: 12.5,
                fontWeight: 600,
                color: '#fffdf8',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {nextTrack.title}
            </div>
            <div
              style={{
                fontSize: 11,
                color: 'rgba(235, 228, 214, 0.72)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {nextTrack.artist}
            </div>
          </div>
        </button>
      )}

      {/* Mode 1: Right-Side Frosted Floating Cinema Dock + Coordinated Morph Animation with Bottom-Right Pill */}
      {chromeStyle === 'cinema_dock' && (
        <>
          <aside
            data-testid="stage-cinema-dock"
            data-stage-ui="true"
            data-collapsed={dockCollapsed ? 'true' : 'false'}
            aria-hidden={dockCollapsed}
            className={isLightDockSurface ? undefined : 'mh-liquid-surface'}
            style={{
              position: 'fixed',
              right: 20,
              top: 'calc(50% + 22px)',
              width: 344,
              maxWidth: 'calc(100vw - 32px)',
              maxHeight: 'calc(100dvh - 96px)',
              overflowY: 'auto',
              overscrollBehavior: 'contain',
              WebkitOverflowScrolling: 'touch',
              touchAction: 'pan-y',
              padding: 16,
              borderRadius: 22,
              background: isLightDockSurface
                ? 'linear-gradient(155deg, rgba(16, 16, 22, 0.90), rgba(10, 10, 14, 0.94))'
                : undefined,
              backdropFilter: isLightDockSurface ? 'blur(24px) saturate(150%)' : undefined,
              WebkitBackdropFilter: isLightDockSurface ? 'blur(24px) saturate(150%)' : undefined,
              border: isLightDockSurface ? '1px solid rgba(255, 255, 255, 0.24)' : undefined,
              boxShadow: isLightDockSurface
                ? 'inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 18px 42px rgba(0, 0, 0, 0.42)'
                : undefined,
              color: '#fffdf8',
              textShadow: isLightDockSurface ? '0 1px 4px rgba(0, 0, 0, 0.45)' : 'none',
              transformOrigin: 'calc(100% - 14px) calc(100% + 36px)',
              transform: dockCollapsed
                ? 'translateY(calc(50vh - 58px)) scale(0.36, 0.09) translate3d(16px, 0, 0)'
                : 'translateY(-50%) scale(1, 1) translate3d(0, 0, 0)',
              opacity: !dockCollapsed && chromeVisible ? 1 : 0,
              visibility: dockCollapsed ? 'hidden' : 'visible',
              pointerEvents: !dockCollapsed && chromeVisible ? 'auto' : 'none',
              transition: dockCollapsed
                ? 'transform 340ms cubic-bezier(0.4, 0, 0.2, 1), opacity 230ms ease-out, visibility 0ms linear 340ms'
                : 'transform 390ms cubic-bezier(0.22, 1, 0.36, 1), opacity 290ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0ms linear 0ms',
              willChange: 'transform, opacity',
              zIndex: 75,
              display: 'flex',
              flexDirection: 'column',
              gap: 11,
            }}
          >
            {/* Header Row 1: High-contrast mode label + current layer pair */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span
                style={{
                  fontSize: 11.5,
                  fontWeight: 700,
                  color: 'var(--mh-accent-soft)',
                  letterSpacing: '0.05em',
                  whiteSpace: 'nowrap',
                }}
              >
                双层混搭 · {STAGE_LAYER_COMBINATION_COUNT}种
              </span>
              <span
                style={{
                  fontSize: 10.5,
                  color: 'rgba(240, 234, 224, 0.72)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {lyricMeta.shortName} × {bgMeta.shortName}
              </span>
            </div>

            {/* Header Row 2: Enlarged high-contrast primary actions (译 / 返回经典模式 / 箭头+收起) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                data-testid="dock-translation-btn"
                className={`mh-btn ${visual.showTranslation ? 'mh-btn-active' : ''}`}
                style={{
                  padding: '6px 11px',
                  borderRadius: 10,
                  fontSize: 12.5,
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                  background: visual.showTranslation
                    ? 'rgba(var(--mh-accent-rgb), 0.24)'
                    : 'rgba(255, 255, 255, 0.10)',
                  borderColor: visual.showTranslation
                    ? 'rgba(var(--mh-accent-rgb), 0.72)'
                    : 'rgba(255, 255, 255, 0.22)',
                  color: visual.showTranslation ? 'var(--mh-accent-soft)' : '#fffdf8',
                }}
                onClick={() => void toggleLyricTranslation()}
                title={translatingLyrics ? '正在匹配中文歌词翻译…' : '开关双语歌词翻译'}
              >
                {translatingLyrics ? '译…' : '译'}
              </button>
              <button
                type="button"
                data-testid="dock-auto-match-btn"
                className={`mh-btn ${visual.autoStageMatch ? 'mh-btn-active' : ''}`}
                style={{
                  padding: '6px 9px',
                  borderRadius: 10,
                  fontSize: 12,
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                  background: visual.autoStageMatch
                    ? 'rgba(var(--mh-accent-rgb), 0.24)'
                    : 'rgba(255, 255, 255, 0.08)',
                  borderColor: visual.autoStageMatch
                    ? 'rgba(var(--mh-accent-rgb), 0.72)'
                    : 'rgba(255, 255, 255, 0.2)',
                  color: visual.autoStageMatch ? 'var(--mh-accent-soft)' : '#fffdf8',
                }}
                onClick={() => void updateVisualSettings({ autoStageMatch: !visual.autoStageMatch })}
                title="根据歌曲速度、节奏与情感自动搭配最合适的舞台与主题色"
              >
                自动搭配
              </button>
              <button
                type="button"
                data-testid="dock-switch-classic-btn"
                className="mh-btn"
                style={{
                  flex: 1,
                  padding: '6px 10px',
                  borderRadius: 10,
                  fontSize: 12.5,
                  fontWeight: 600,
                  justifyContent: 'center',
                  whiteSpace: 'nowrap',
                  background: 'rgba(var(--mh-accent-rgb), 0.14)',
                  borderColor: 'rgba(var(--mh-accent-rgb), 0.48)',
                  color: '#fff4d6',
                }}
                onClick={() => void updateVisualSettings({ stageChromeStyle: 'classic_bar', stageArchitecture: 'preset' })}
                title="返回经典 3D 舞台与底部播放栏"
              >
                返回经典模式
              </button>
              <button
                type="button"
                data-testid="dock-collapse-btn"
                className="mh-btn"
                style={{
                  padding: '6px 10px',
                  borderRadius: 10,
                  fontSize: 12.5,
                  fontWeight: 600,
                  gap: 4,
                  whiteSpace: 'nowrap',
                  background: 'rgba(255, 255, 255, 0.10)',
                  borderColor: 'rgba(255, 255, 255, 0.24)',
                  color: '#fffdf8',
                }}
                onClick={() => {
                  if (isMobilePortrait) {
                    setMobileDockExpanded(false);
                  } else {
                    void updateVisualSettings({ dockCollapsed: true });
                  }
                }}
                title="收起至右下角胶囊 (快捷键 F)"
              >
                <Minimize2 size={13} />
                <span>收起</span>
              </button>
            </div>

            {/* Album Cover Art (compact 1:1 so full dock + seek bar fits comfortably without scroll) */}
            <div
              className="mh-dock-cover-art"
              style={{
                width: 192,
                height: 192,
                alignSelf: 'center',
                borderRadius: 14,
                overflow: 'hidden',
                background: 'radial-gradient(circle at 30% 25%, rgba(var(--mh-accent-rgb), 0.25), rgba(8,8,10,0.92))',
                border: '1px solid rgba(255,255,255,0.16)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              {currentCoverUrl ? (
                <img
                  src={currentCoverUrl}
                  alt={currentTrack?.title || ''}
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
              ) : (
                <Disc size={54} color="rgba(var(--mh-accent-rgb), 0.65)" />
              )}
            </div>

            {/* Track Meta */}
            <div>
              <div
                style={{
                  fontSize: 13.5,
                  fontWeight: 600,
                  color: '#fffdf8',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {currentTrack?.title || 'Aurune'}
              </div>
              <div
                style={{
                  fontSize: 11.5,
                  color: 'rgba(235, 228, 214, 0.74)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {currentTrack?.artist || '选择曲目开始播放'}
              </div>
            </div>

            {/* Draggable Song Playback Progress Bar (seekable in Dual-Layer Mix mode!) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <input
                data-testid="cinema-dock-seek"
                aria-label="播放进度"
                className="mh-slider"
                type="range"
                min={0}
                max={Math.max(1, durationSec)}
                step={0.1}
                value={Math.min(Math.max(1, durationSec), Math.max(0, positionSec))}
                disabled={durationSec <= 0}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  if (durationSec > 0) seekTo(next);
                }}
                style={{
                  width: '100%',
                  background: `linear-gradient(90deg, var(--mh-accent) ${pct.toFixed(2)}%, rgba(255,255,255,0.22) ${pct.toFixed(2)}%)`,
                }}
              />
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 10.5,
                  color: 'rgba(235, 228, 214, 0.72)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                <span>{formatTime(positionSec)}</span>
                <span>{formatTime(durationSec)}</span>
              </div>
            </div>

            {/* 5 Icon Quick Action Tabs */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4 }}>
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ padding: '6px 0', justifyContent: 'center' }}
                onClick={() => setQueueOpen(true)}
                title="播放队列"
              >
                <ListMusic size={14} />
              </button>
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ padding: '6px 0', justifyContent: 'center' }}
                onClick={() => openSongNotesModal()}
                title="歌曲笔记"
              >
                <BookOpen size={14} />
              </button>
              <button
                type="button"
                data-testid="dock-immersive-audio-btn"
                className="mh-btn mh-btn-ghost"
                style={{ padding: '6px 0', justifyContent: 'center' }}
                onClick={() => setImmersivePopoverOpen(true)}
                title="沉浸听音引擎"
              >
                <Headphones size={14} />
              </button>
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ padding: '6px 0', justifyContent: 'center' }}
                onClick={() => setStageWorkbenchOpen(true)}
                title="视觉实验台"
              >
                <SlidersHorizontal size={14} />
              </button>
              <button
                type="button"
                data-testid="dock-switch-minimal-btn"
                className="mh-btn mh-btn-ghost"
                style={{ padding: '6px 0', justifyContent: 'center' }}
                onClick={() => void updateVisualSettings({ stageChromeStyle: 'minimal_pill' })}
                title="切换极简零侧栏胶囊模式"
              >
                <Layers size={14} />
              </button>
            </div>

            {/* Transport + Loop / Cinnabar #B83232 Favorite Heart */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ padding: 5 }}
                onClick={cycleMode}
                title={`播放模式：${MODE_LABEL[audio.playMode]}（点击切换）`}
              >
                {audio.playMode === 'repeat_one' ? (
                  <Repeat1 size={13} color="var(--mh-accent)" />
                ) : audio.playMode === 'shuffle' ? (
                  <Shuffle size={13} color="var(--mh-accent)" />
                ) : audio.playMode === 'repeat_all' ? (
                  <Repeat size={13} color="var(--mh-accent)" />
                ) : (
                  <ListOrdered size={13} />
                )}
              </button>
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ padding: 5 }}
                onClick={() => void stepTrack(-1)}
                title="上一首"
              >
                <ChevronLeft size={15} />
              </button>
              <button
                type="button"
                className="mh-btn mh-btn-gold"
                style={{ padding: '6px 14px', borderRadius: 999 }}
                onClick={() => void togglePlay()}
                title={playing ? '暂停' : '播放'}
              >
                {playing ? <Pause size={13} fill="#000" /> : <Play size={13} fill="#000" />}
              </button>
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ padding: 5 }}
                onClick={() => void stepTrack(1)}
                title="下一首"
              >
                <ChevronRight size={15} />
              </button>
              <button
                type="button"
                data-testid="dock-heart-btn"
                className="mh-btn mh-btn-ghost"
                style={{ padding: 5 }}
                onClick={() => {
                  if (currentTrack) void toggleFavorite(currentTrack.trackId, currentTrack);
                }}
                title="收藏红心"
              >
                <Heart
                  size={14}
                  color={currentTrack?.isFavorite ? '#B83232' : 'rgba(235,228,214,0.72)'}
                  fill={currentTrack?.isFavorite ? '#B83232' : 'none'}
                />
              </button>
            </div>

            {/* Volume Bar */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ padding: 3 }}
                onClick={() => void updateAudioSettings({ muted: !audio.muted })}
              >
                {audio.muted || audio.volume === 0 ? <VolumeX size={13} /> : <Volume2 size={13} />}
              </button>
              <input
                className="mh-slider"
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={audio.muted ? 0 : audio.volume}
                onChange={(e) => void updateAudioSettings({ muted: false, volume: Number(e.target.value) })}
                style={{ flex: 1 }}
              />
            </div>

            {/* Dual-Row Orthogonal Mix Switcher (Row 1: Lyric Engine < > ; Row 2: Background Material < >) */}
            <div
              style={{
                padding: 8,
                borderRadius: 12,
                background: 'rgba(255, 255, 255, 0.055)',
                border: '1px solid rgba(255, 255, 255, 0.10)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              {/* Row 1: Lyric Choreography Engine */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                <button
                  type="button"
                  data-testid="dock-lyric-prev"
                  className="mh-btn mh-btn-ghost"
                  style={{ padding: 3 }}
                  onClick={() =>
                    void updateVisualSettings({
                      stageArchitecture: 'layered_mix',
                      lyricLayerId: cycleLyricLayer(lyricLayerId, -1),
                    })
                  }
                >
                  <ChevronLeft size={13} />
                </button>
                <button
                  type="button"
                  data-testid="dock-lyric-name"
                  className="mh-btn mh-btn-ghost"
                  style={{ flex: 1, padding: '3px 4px', fontSize: 11.5, justifyContent: 'center' }}
                  onClick={() => setMixDrawerOpen(!mixDrawerOpen)}
                  title={lyricMeta.sub}
                >
                  词 · {lyricMeta.shortName}
                </button>
                <button
                  type="button"
                  data-testid="dock-lyric-next"
                  className="mh-btn mh-btn-ghost"
                  style={{ padding: 3 }}
                  onClick={() =>
                    void updateVisualSettings({
                      stageArchitecture: 'layered_mix',
                      lyricLayerId: cycleLyricLayer(lyricLayerId, 1),
                    })
                  }
                >
                  <ChevronRight size={13} />
                </button>
              </div>

              {/* Row 2: Background Material Layer */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                <button
                  type="button"
                  data-testid="dock-bg-prev"
                  className="mh-btn mh-btn-ghost"
                  style={{ padding: 3 }}
                  onClick={() =>
                    void updateVisualSettings({
                      stageArchitecture: 'layered_mix',
                      backgroundLayerId: cycleBackgroundLayer(bgLayerId, -1),
                    })
                  }
                >
                  <ChevronLeft size={13} />
                </button>
                <button
                  type="button"
                  data-testid="dock-bg-name"
                  className="mh-btn mh-btn-ghost"
                  style={{ flex: 1, padding: '3px 4px', fontSize: 11.5, justifyContent: 'center' }}
                  onClick={() => setMixDrawerOpen(!mixDrawerOpen)}
                  title={bgMeta.sub}
                >
                  景 · {bgMeta.shortName}
                </button>
                <button
                  type="button"
                  data-testid="dock-bg-next"
                  className="mh-btn mh-btn-ghost"
                  style={{ padding: 3 }}
                  onClick={() =>
                    void updateVisualSettings({
                      stageArchitecture: 'layered_mix',
                      backgroundLayerId: cycleBackgroundLayer(bgLayerId, 1),
                    })
                  }
                >
                  <ChevronRight size={13} />
                </button>
              </div>

              {/* Expandable categorized quick selector for all 29 lyric layers & 2×4 background grid */}
              {mixDrawerOpen && (
                <div
                  data-testid="dock-mix-drawer"
                  style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 8 }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span style={{ fontSize: 11.5, fontWeight: 600, color: 'rgba(244,238,224,0.86)' }}>
                      歌词编舞（{filteredLyricLayers.length}/{BUILTIN_LYRIC_LAYERS.length}）
                    </span>
                    <button
                      type="button"
                      data-testid="dock-pair-recommended-bg"
                      className={`mh-btn mh-btn-ghost ${bgLayerId === lyricMeta.recommendedBgId ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 10.5, padding: '3px 8px' }}
                      onClick={() => {
                        void updateVisualSettings({
                          stageArchitecture: 'layered_mix',
                          backgroundLayerId: lyricMeta.recommendedBgId,
                        });
                        pushToast(`已配对推荐背景「${recommendedBgMeta.name}」`, 'info');
                      }}
                      title={`一键切换至当前歌词层的推荐背景：${recommendedBgMeta.name}`}
                    >
                      ✦ 配对·{recommendedBgMeta.shortName}
                    </button>
                  </div>

                  {/* 6-Group Category Filter Tabs */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    <button
                      type="button"
                      data-testid="dock-lyric-cat-all"
                      className={`mh-btn mh-btn-ghost ${lyricCatFilter === 'all' ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 10.5, padding: '4px 8px' }}
                      onClick={() => setLyricCatFilter('all')}
                    >
                      全部
                    </button>
                    {LYRIC_LAYER_CATEGORIES.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        data-testid={`dock-lyric-cat-${cat.id}`}
                        className={`mh-btn mh-btn-ghost ${lyricCatFilter === cat.id ? 'mh-btn-active' : ''}`}
                        style={{ fontSize: 10.5, padding: '4px 8px' }}
                        onClick={() => setLyricCatFilter(cat.id)}
                        title={cat.description}
                      >
                        {cat.shortLabel}
                      </button>
                    ))}
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(2, 1fr)',
                      gap: 6,
                      maxHeight: 224,
                      overflowY: 'auto',
                      paddingRight: 4,
                    }}
                  >
                    {filteredLyricLayers.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`pick-lyric-${item.id}`}
                        className={`mh-btn mh-btn-ghost ${lyricLayerId === item.id ? 'mh-btn-active' : ''}`}
                        style={{ fontSize: 11.5, padding: '6px 9px', justifyContent: 'flex-start' }}
                        onClick={() =>
                          void updateVisualSettings({ stageArchitecture: 'layered_mix', lyricLayerId: item.id })
                        }
                        title={`${item.name} · ${item.sub}`}
                      >
                        {item.shortName}
                      </button>
                    ))}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 }}>
                    <span style={{ fontSize: 11.5, fontWeight: 600, color: 'rgba(244,238,224,0.86)' }}>
                      {BUILTIN_BACKGROUND_LAYERS.length} 套背景材质（2×4 热切）
                    </span>
                    <span style={{ fontSize: 10.5, color: 'rgba(235,228,214,0.62)' }}>
                      {LYRIC_LAYER_CATEGORIES.find((c) => c.id === getLyricLayerCategory(lyricMeta))?.label}
                    </span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5 }}>
                    {BUILTIN_BACKGROUND_LAYERS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`pick-bg-${item.id}`}
                        className={`mh-btn mh-btn-ghost ${bgLayerId === item.id ? 'mh-btn-active' : ''}`}
                        style={{ fontSize: 11, padding: '6px 4px', justifyContent: 'center' }}
                        onClick={() =>
                          void updateVisualSettings({ stageArchitecture: 'layered_mix', backgroundLayerId: item.id })
                        }
                        title={`${item.name} · ${item.sub}`}
                      >
                        {item.shortName}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Segmented Theme Control: 默认 | AI主题 | 自定义 */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
              <button
                type="button"
                className={`mh-btn mh-btn-ghost ${themeSegment === 'default' ? 'mh-btn-active' : ''}`}
                style={{ fontSize: 11, padding: '5px 0', justifyContent: 'center' }}
                onClick={() => {
                  void updateVisualSettings({
                    themeAccent: '#e6c37a',
                    aiThemeEnabled: false,
                    adaptiveCoverAccent: false,
                  });
                  pushToast('已恢复默认「黑金典藏」主题', 'success');
                }}
              >
                默认
              </button>
              <button
                type="button"
                className={`mh-btn mh-btn-ghost ${themeSegment === 'ai' ? 'mh-btn-active' : ''}`}
                style={{ fontSize: 11, padding: '5px 0', justifyContent: 'center' }}
                onClick={() => {
                  void updateVisualSettings({ aiThemeEnabled: true, adaptiveCoverAccent: false });
                  void refreshTrackMoodTheme(false);
                  pushToast('已启用 AI 意境主题联动', 'info');
                }}
              >
                <Sparkles size={10} /> AI主题
              </button>
              <button
                type="button"
                className={`mh-btn mh-btn-ghost ${themeSegment === 'custom' ? 'mh-btn-active' : ''}`}
                style={{ fontSize: 11, padding: '5px 0', justifyContent: 'center' }}
                onClick={() => {
                  void updateVisualSettings({ aiThemeEnabled: false, adaptiveCoverAccent: false });
                  openScenePanel('theme');
                }}
              >
                自定义
              </button>
            </div>
          </aside>

          {/* Mobile Portrait Click-Outside Scrim when Cinema Dock is expanded */}
          {isMobilePortrait && !dockCollapsed && (
            <div
              className="mh-mobile-sheet-backdrop"
              style={{ zIndex: 73 }}
              onClick={() => setMobileDockExpanded(false)}
            />
          )}

          {/* Collapsed Bottom-Right Micro-Pill (Desktop) / Compact Floating Mini-Bar above Bottom Nav (Mobile Portrait) */}
          {isMobilePortrait ? (
            <div
              data-testid="dock-collapsed-pill"
              data-expanded={dockCollapsed ? 'false' : 'true'}
              aria-hidden={!dockCollapsed}
              className="mh-mobile-dock-minibar"
              style={{
                position: 'fixed',
                left: 14,
                right: 14,
                bottom: 'calc(var(--mh-mobile-nav-height, 60px) + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px)) + 20px)',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '6px 10px',
                borderRadius: 999,
                background: 'linear-gradient(155deg, rgba(18, 17, 22, 0.92), rgba(10, 10, 14, 0.96))',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.48)',
                boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 12px 28px rgba(0, 0, 0, 0.45)',
                color: '#fffdf8',
                opacity: dockCollapsed && chromeVisible ? 1 : 0,
                visibility: dockCollapsed ? 'visible' : 'hidden',
                pointerEvents: dockCollapsed && chromeVisible ? 'auto' : 'none',
                transition: 'opacity 220ms ease, transform 240ms ease',
                zIndex: 74,
              }}
            >
              <button
                type="button"
                className="mh-btn mh-btn-gold"
                style={{ width: 34, height: 34, padding: 0, borderRadius: '50%', justifyContent: 'center', flexShrink: 0 }}
                onClick={() => void togglePlay()}
                aria-label={playing ? '暂停' : '播放'}
              >
                {playing ? <Pause size={14} /> : <Play size={14} />}
              </button>
              <button
                type="button"
                onClick={() => setMobileDockExpanded(true)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  background: 'transparent',
                  border: 'none',
                  color: '#fffdf8',
                  fontSize: 12.5,
                  fontWeight: 600,
                  textAlign: 'left',
                  padding: '4px 2px',
                  cursor: 'pointer',
                }}
              >
                <Maximize2 size={13} color="var(--mh-accent)" style={{ flexShrink: 0 }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {lyricMeta.shortName} × {bgMeta.shortName}
                </span>
              </button>
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{
                  padding: '5px 10px',
                  borderRadius: 999,
                  fontSize: 11.5,
                  color: 'var(--mh-accent-soft)',
                  border: '1px solid rgba(var(--mh-accent-rgb), 0.35)',
                  flexShrink: 0,
                }}
                onClick={() => setMobileDockExpanded(true)}
              >
                控台
              </button>
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{
                  padding: '5px 10px',
                  borderRadius: 999,
                  fontSize: 11.5,
                  color: '#fffdf8',
                  border: '1px solid rgba(255, 255, 255, 0.22)',
                  flexShrink: 0,
                }}
                onClick={() => void updateVisualSettings({ stageChromeStyle: 'classic_bar', stageArchitecture: 'preset' })}
              >
                经典
              </button>
            </div>
          ) : (
            <button
              type="button"
              data-testid="dock-collapsed-pill"
              data-expanded={dockCollapsed ? 'false' : 'true'}
              aria-hidden={!dockCollapsed}
              onClick={() => void updateVisualSettings({ dockCollapsed: false })}
              style={{
                position: 'fixed',
                right: 22,
                bottom: 24,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '8px 15px',
                borderRadius: 999,
                background: isLightDockSurface
                  ? 'linear-gradient(155deg, rgba(16, 16, 22, 0.90), rgba(10, 10, 14, 0.94))'
                  : 'linear-gradient(155deg, rgba(255, 255, 255, 0.10), rgba(18, 17, 23, 0.52))',
                backdropFilter: 'blur(24px) saturate(175%)',
                WebkitBackdropFilter: 'blur(24px) saturate(175%)',
                border: isLightDockSurface
                  ? '1px solid rgba(255, 255, 255, 0.26)'
                  : '1px solid rgba(var(--mh-accent-rgb), 0.46)',
                boxShadow: isLightDockSurface
                  ? 'inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 12px 32px rgba(0, 0, 0, 0.36)'
                  : 'inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 14px 36px rgba(0, 0, 0, 0.40)',
                color: '#fffdf8',
                fontSize: 12,
                fontWeight: 600,
                transformOrigin: '100% 50%',
                transform: dockCollapsed
                  ? 'translate3d(0, 0, 0) scale(1)'
                  : 'translate3d(0, -24px, 0) scale(0.76)',
                opacity: dockCollapsed && chromeVisible ? 1 : 0,
                visibility: dockCollapsed ? 'visible' : 'hidden',
                pointerEvents: dockCollapsed && chromeVisible ? 'auto' : 'none',
                transition: dockCollapsed
                  ? 'transform 360ms cubic-bezier(0.22, 1, 0.36, 1) 80ms, opacity 280ms ease-out 80ms, visibility 0ms linear 0ms'
                  : 'transform 240ms cubic-bezier(0.4, 0, 0.2, 1), opacity 180ms ease-in, visibility 0ms linear 240ms',
                willChange: 'transform, opacity',
                cursor: 'pointer',
                zIndex: 75,
              }}
            >
              <Maximize2 size={13} color="var(--mh-accent)" />
              <span>
                {lyricMeta.shortName} × {bgMeta.shortName} (F 展开)
              </span>
            </button>
          )}
        </>
      )}

      {/* Mode 2: Minimal Pill — Zero Sidebar + Bottom-Center Feathered Mist 2-Line Mini Lyric + Capsule Bar + Single Round Button */}
      {chromeStyle === 'minimal_pill' && (
        <>
          <div
            data-testid="stage-minimal-pill"
            className={`${isLightDockSurface ? '' : 'mh-liquid-surface'} mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
            style={{
              position: 'fixed',
              left: '50%',
              bottom: 20,
              transform: 'translateX(-50%)',
              width: 'min(540px, 84vw)',
              padding: '12px 22px 10px',
              borderRadius: 24,
              background: isLightDockSurface
                ? 'linear-gradient(155deg, rgba(16, 16, 22, 0.90), rgba(10, 10, 14, 0.94))'
                : undefined,
              backdropFilter: isLightDockSurface ? 'blur(24px) saturate(150%)' : undefined,
              WebkitBackdropFilter: isLightDockSurface ? 'blur(24px) saturate(150%)' : undefined,
              border: isLightDockSurface ? '1px solid rgba(255, 255, 255, 0.24)' : undefined,
              boxShadow: isLightDockSurface ? '0 14px 36px rgba(0, 0, 0, 0.40)' : undefined,
              overflow: 'hidden',
              textAlign: 'center',
              pointerEvents: 'auto',
              zIndex: 74,
            }}
          >
            {visual.showBottomMiniLyric !== false && (
              <div style={{ marginBottom: 8 }}>
                <div
                  style={{
                    fontSize: 13.5,
                    fontWeight: 600,
                    color: '#fffdf8',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {activeLineText}
                </div>
                {nextLineText && (
                  <div
                    style={{
                      fontSize: 11.5,
                      color: 'rgba(235, 228, 214, 0.62)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {nextLineText}
                  </div>
                )}
              </div>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 10.5, color: 'rgba(240,234,224,0.72)' }}>{formatTime(positionSec)}</span>
              <div
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                  if (durationSec > 0) seekTo(ratio * durationSec);
                }}
                style={{
                  flex: 1,
                  height: 4,
                  borderRadius: 999,
                  background: 'rgba(255,255,255,0.2)',
                  cursor: 'pointer',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${pct}%`,
                    height: '100%',
                    borderRadius: 999,
                    background: 'var(--mh-accent)',
                  }}
                />
              </div>
              <span style={{ fontSize: 10.5, color: 'rgba(240,234,224,0.72)' }}>{formatTime(durationSec)}</span>
            </div>
          </div>

          {/* Single Bottom-Right Round Button (fades cleanly in 5s immersive mode) */}
          <button
            type="button"
            data-testid="minimal-pill-restore-btn"
            className={`mh-liquid-surface mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
            onClick={() => void updateVisualSettings({ stageChromeStyle: 'cinema_dock', dockCollapsed: false })}
            style={{
              position: 'fixed',
              right: 22,
              bottom: 22,
              width: 38,
              height: 38,
              borderRadius: '50%',
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--mh-accent)',
              pointerEvents: chromeVisible ? 'auto' : 'none',
              cursor: 'pointer',
              zIndex: 76,
            }}
            title="打开右侧双排混搭控制坞"
          >
            <Layers size={15} />
          </button>
        </>
      )}
    </>
  );
};
