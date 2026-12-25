// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronUp,
  FlaskConical,
  Headphones,
  ListMusic,
  ListOrdered,
  Music2,
  Pause,
  Play,
  Puzzle,
  Repeat,
  Repeat1,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Volume2,
  VolumeX,
  Waves,
} from 'lucide-react';
import type { PlayMode } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { ModSlotHost } from '../mods/ModSlotHost';
import { useModRuntimeSnapshot } from '../mods/modRuntimeBridge';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { FavoriteHeart } from './FavoriteHeart';
import { IconSwap } from './IconSwap';
import { SeekPreview } from './ui/SeekPreview';
import { usePlayerStore } from '../stores/usePlayerStore';
import { tapHaptic, useCompactPhoneMode } from '../hooks/useMobileUx';

const MINI_TRAY_STORAGE_KEY = 'aurune.android.miniPlayerTray.v1';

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

export const PlayerBar: React.FC<{ chromeVisible: boolean }> = ({ chromeVisible }) => {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const currentCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const playing = usePlayerStore((s) => s.playing);
  const positionSec = usePlayerStore((s) => s.positionSec);
  const durationSec = usePlayerStore((s) => s.durationSec);
  const audio = usePlayerStore((s) => s.settings.audio);
  const showTranslation = usePlayerStore((s) => s.settings.visual.showTranslation);
  const playerBarWidthPct = usePlayerStore((s) => s.settings.visual.playerBarWidthPct ?? 82);
  const clampedBarPct = Math.max(58, Math.min(96, Math.round(playerBarWidthPct)));
  const barMaxPx = Math.round(clampedBarPct * 16.5);
  const translatingLyrics = usePlayerStore((s) => s.translatingLyrics);
  const queueOpen = usePlayerStore((s) => s.queueOpen);
  const stemPopoverOpen = usePlayerStore((s) => s.stemPopoverOpen);
  const soundscapePopoverOpen = usePlayerStore((s) => s.soundscapePopoverOpen);
  const immersivePopoverOpen = usePlayerStore((s) => s.immersivePopoverOpen);
  const acousticLabOpen = usePlayerStore((s) => s.acousticLabOpen);
  const loopA = usePlayerStore((s) => s.loopA);
  const loopB = usePlayerStore((s) => s.loopB);

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const stepTrack = usePlayerStore((s) => s.stepTrack);
  const seekTo = usePlayerStore((s) => s.seekTo);
  const replayCurrentLine = usePlayerStore((s) => s.replayCurrentLine);
  const setQueueOpen = usePlayerStore((s) => s.setQueueOpen);
  const setStemPopoverOpen = usePlayerStore((s) => s.setStemPopoverOpen);
  const setSoundscapePopoverOpen = usePlayerStore((s) => s.setSoundscapePopoverOpen);
  const setImmersivePopoverOpen = usePlayerStore((s) => s.setImmersivePopoverOpen);
  const setAcousticLabOpen = usePlayerStore((s) => s.setAcousticLabOpen);
  const updateAudioSettings = usePlayerStore((s) => s.updateAudioSettings);
  const pushToast = usePlayerStore((s) => s.pushToast);
  const toggleLyricTranslation = usePlayerStore((s) => s.toggleLyricTranslation);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  const navigate = usePlayerStore((s) => s.navigate);
  const modSnapshot = useModRuntimeSnapshot();
  const [modToolsOpen, setModToolsOpen] = useState(false);
  const modTools = useAnimatedPresence(modToolsOpen, 170);
  useEffect(() => {
    const win = window as unknown as { __auruneClosePlayerBarPopover?: () => boolean };
    win.__auruneClosePlayerBarPopover = () => {
      if (modToolsOpen) {
        setModToolsOpen(false);
        return true;
      }
      return false;
    };
    return () => {
      delete win.__auruneClosePlayerBarPopover;
    };
  }, [modToolsOpen]);
  const hasPlayerModTools = !modSnapshot.safeMode && modSnapshot.slots['player.tools'].length > 0;

  const touchStartRef = React.useRef<{ x: number; y: number; ignored: boolean } | null>(null);

  // Compact mini-player + persisted tool tray state (Android phone + Mobile Web portrait phone)
  // 'portrait' = mini player + collapsible tray, 'landscape' = single-row cinema dock with inline tools
  const compactMode = useCompactPhoneMode();
  const compactPhone = compactMode !== null;
  const [trayPref, setTrayOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(MINI_TRAY_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const setTrayOpenPersist = (next: boolean) => {
    setTrayOpen(next);
    try {
      localStorage.setItem(MINI_TRAY_STORAGE_KEY, next ? '1' : '0');
    } catch {
      /* ignore */
    }
  };
  const trayOpen = compactMode === 'landscape' || trayPref;
  const toggleTray = () => setTrayOpenPersist(!trayPref);

  // The wheel over the speaker or its slider turns the volume, 4 points a notch
  const utilsRef = React.useRef<HTMLDivElement | null>(null);
  const scrubRef = React.useRef<HTMLDivElement | null>(null);
  const [volumeShown, setVolumeShown] = useState(false);
  useEffect(() => {
    const el = utilsRef.current;
    if (!el) return;
    let timer = 0;
    const onWheel = (e: WheelEvent) => {
      if (!(e.target as Element).closest('.mh-playerbar-vol') || e.deltaY === 0) return;
      e.preventDefault();
      const st = usePlayerStore.getState();
      const now = st.settings.audio.muted ? 0 : st.settings.audio.volume;
      const next = Math.round(Math.max(0, Math.min(1, now + (e.deltaY < 0 ? 0.04 : -0.04))) * 100) / 100;
      void st.updateAudioSettings({ volume: next, muted: next === 0 });
      setVolumeShown(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setVolumeShown(false), 900);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener('wheel', onWheel);
    };
  }, [compactPhone]);

  const cycleMode = () => {
    const idx = MODE_ORDER.indexOf(audio.playMode);
    const next = MODE_ORDER[(idx + 1) % MODE_ORDER.length];
    void updateAudioSettings({ playMode: next });
    pushToast(`播放模式：${MODE_LABEL[next]}`, 'info');
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const isRangeInput = target?.tagName === 'INPUT';
    const t = e.touches[0];
    if (!t) return;
    touchStartRef.current = { x: t.clientX, y: t.clientY, ignored: isRangeInput };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || start.ignored) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (compactPhone) tapHaptic('light');
      void stepTrack(dx < 0 ? 1 : -1);
      return;
    }
    // Compact mini player: vertical swipe up opens the tool tray, swipe down collapses it
    if (compactMode === 'portrait' && Math.abs(dy) >= 28 && Math.abs(dy) > Math.abs(dx) * 1.4) {
      const wantOpen = dy < 0;
      if (wantOpen !== trayOpen) {
        tapHaptic('light');
        setTrayOpenPersist(wantOpen);
      }
    }
  };

  // ===========================================================================
  // Android Portrait Phone: compact "Mini Player" + collapsible tool tray
  // (Desktop / Web / Android landscape & tablets keep the classic bar below untouched)
  // ===========================================================================
  if (compactPhone) {
    const progressPct = durationSec > 0 ? Math.min(100, Math.max(0, (positionSec / durationSec) * 100)) : 0;
    const stemActive = stemPopoverOpen || Boolean(audio.stemMixer?.enabled);
    const soundscapeActive =
      soundscapePopoverOpen ||
      Boolean(
        audio.soundscape &&
          (audio.soundscape.reverbRoom !== 'off' ||
            Object.values(audio.soundscape.ambientMix).some((v) => v > 0.01))
      );
    const labActive =
      acousticLabOpen || Boolean(audio.masterFx && audio.masterFx.preset !== 'off' && !audio.masterFx.abBypass);
    const immersiveActive =
      immersivePopoverOpen ||
      Boolean(audio.masterFx && (audio.masterFx.preset !== 'off' || audio.masterFx.convolverEnabled)) ||
      Boolean(
        audio.immersive &&
          (audio.immersive.binaural?.enabled ||
            audio.immersive.chamber?.mode !== 'off' ||
            audio.immersive.ritual?.breathingSleepEnabled)
      );
    const tool = (
      key: string,
      opts: {
        testId?: string;
        label: string;
        short: string;
        active?: boolean;
        disabled?: boolean;
        onClick: () => void;
        icon: React.ReactNode;
      }
    ) => (
      <button
        key={key}
        type="button"
        data-testid={opts.testId}
        className={`mh-mini-tool ${opts.active ? 'is-active' : ''}`}
        disabled={opts.disabled}
        onClick={() => {
          tapHaptic('light');
          opts.onClick();
        }}
        title={opts.label}
        aria-label={opts.label}
        aria-pressed={opts.active ? true : undefined}
        tabIndex={trayOpen ? 0 : -1}
      >
        <span className="mh-mini-tool-icon">{opts.icon}</span>
        <span className="mh-mini-tool-label">{opts.short}</span>
      </button>
    );
    const artistLine = currentTrack?.artist?.trim() || (currentTrack ? '未知歌手' : '轻点曲目开始聆听');

    return (
      <div
        className={`mh-playerbar-wrap mh-mini-player-wrap mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
        style={{ width: '100%', margin: '0 auto' }}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <MeloGlass
          data-testid="player-bar"
          className={`mh-mini-player ${trayOpen ? 'is-tray-open' : ''} ${playing ? 'is-playing' : ''} ${compactMode === 'landscape' ? 'is-landscape' : 'is-portrait'}`}
          interactive={false}
        >
          {/* Edge-to-edge hairline seek bar (grows on touch for precise scrubbing) */}
          <div className="mh-mini-seek-wrap">
            <input
              data-testid="seek-slider"
              className="mh-mini-seek"
              type="range"
              min={0}
              max={Math.max(1, durationSec)}
              step={0.1}
              value={Math.min(positionSec, Math.max(1, durationSec))}
              onChange={(e) => seekTo(Number(e.target.value))}
              aria-label="播放进度"
              style={{ ['--mh-mini-p' as string]: `${progressPct}%` }}
            />
            {loopA !== null && durationSec > 0 && (
              <span className="mh-mini-loop-mark" style={{ left: `${(loopA / durationSec) * 100}%` }} />
            )}
            {loopB !== null && durationSec > 0 && (
              <span className="mh-mini-loop-mark is-b" style={{ left: `${(loopB / durationSec) * 100}%` }} />
            )}
          </div>

          <div className="mh-mini-body">
          <div data-testid="player-bar-row" className="mh-mini-row">
            <div
              className="mh-playerbar-info mh-mini-info"
              role="button"
              tabIndex={0}
              onClick={() => navigate('stage')}
              title="进入 3D 舞台"
            >
              <div className={`mh-mini-cover ${playing ? 'is-playing' : ''}`}>
                {currentCoverUrl ? (
                  <img
                    key={`cover-${currentTrack?.trackId || 'none'}`}
                    src={currentCoverUrl}
                    alt={currentTrack?.title || '专辑封面'}
                    className="mh-track-crossfade"
                  />
                ) : (
                  <Music2 size={18} />
                )}
                {playing && (
                  <span className="mh-mini-eq" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                )}
              </div>
              <div className="mh-mini-meta">
                <span
                  key={`title-${currentTrack?.trackId || 'no-track'}`}
                  data-testid="player-bar-title"
                  className="mh-mini-title mh-track-crossfade"
                >
                  {currentTrack?.title || '未选择曲目'}
                </span>
                <span className="mh-mini-sub">
                  <span className="mh-mini-artist">{artistLine}</span>
                  <span className="mh-mini-dot">·</span>
                  <span data-testid="player-bar-time" className="mh-mini-time">
                    {formatTime(positionSec)} / {formatTime(durationSec)}
                  </span>
                  {Math.abs((audio.playbackRate || 1) - 1) > 0.01 && (
                    <button
                      type="button"
                      data-testid="player-bar-speed-reset"
                      className="mh-mini-speed"
                      onClick={(e) => {
                        e.stopPropagation();
                        void updateAudioSettings({ playbackRate: 1 });
                      }}
                      title="当前为倍速播放，点击一键恢复 1.00x 原速"
                    >
                      {(audio.playbackRate || 1).toFixed(2)}x ✕
                    </button>
                  )}
                </span>
              </div>
            </div>

            <div data-testid="player-bar-transport" className="mh-mini-transport">
              <button
                type="button"
                data-testid="btn-prev"
                className="mh-mini-btn"
                onClick={() => {
                  tapHaptic('light');
                  void stepTrack(-1);
                }}
                title="上一首"
                aria-label="上一首"
              >
                <SkipBack size={19} fill="currentColor" />
              </button>
              <button
                type="button"
                data-testid="btn-play-toggle"
                className={`mh-mini-play ${playing ? 'is-playing' : ''}`}
                onClick={() => {
                  tapHaptic('medium');
                  void togglePlay();
                }}
                title={playing ? '暂停' : '播放'}
                aria-label={playing ? '暂停' : '播放'}
              >
                <IconSwap id={playing ? 'pause' : 'play'}>
                  {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" style={{ marginLeft: 2 }} />}
                </IconSwap>
                <span className="mh-sr-only">{playing ? '暂停' : '播放'}</span>
              </button>
              <button
                type="button"
                data-testid="btn-next"
                className="mh-mini-btn"
                onClick={() => {
                  tapHaptic('light');
                  void stepTrack(1);
                }}
                title="下一首"
                aria-label="下一首"
              >
                <SkipForward size={19} fill="currentColor" />
              </button>
              <button
                type="button"
                data-testid="btn-mobile-player-tray"
                className={`mh-mini-tray-toggle ${trayOpen ? 'is-open' : ''}`}
                onClick={() => {
                  tapHaptic('light');
                  toggleTray();
                }}
                title={trayOpen ? '收起播放工具' : '展开播放工具'}
                aria-label={trayOpen ? '收起播放工具' : '展开播放工具'}
                aria-expanded={trayOpen}
              >
                <ChevronUp size={18} />
              </button>
            </div>
          </div>

          {/* Collapsible tool tray (swipe up on the player to open, swipe down to close) */}
          <div className="mh-mini-tray" aria-hidden={!trayOpen}>
            <div className="mh-mini-tray-inner">
              <div className="mh-mini-tools" data-testid="player-bar-tools">
                {tool('mode', {
                  short: '模式',
                  testId: 'btn-play-mode',
                  label: `播放模式：${MODE_LABEL[audio.playMode]}（点击切换）`,
                  active: audio.playMode !== 'sequence',
                  onClick: cycleMode,
                  icon: (
                    <IconSwap id={audio.playMode}>
                      {audio.playMode === 'repeat_one' ? (
                        <Repeat1 size={17} />
                      ) : audio.playMode === 'shuffle' ? (
                        <Shuffle size={17} />
                      ) : audio.playMode === 'repeat_all' ? (
                        <Repeat size={17} />
                      ) : (
                        <ListOrdered size={17} />
                      )}
                    </IconSwap>
                  ),
                })}
                {tool('translation', {
                  short: '翻译',
                  testId: 'btn-toggle-translation',
                  label: translatingLyrics ? '正在匹配中文歌词翻译…' : showTranslation ? '歌词翻译：已开启' : '歌词翻译：已关闭',
                  active: showTranslation,
                  onClick: () => void toggleLyricTranslation(),
                  icon: <span className="mh-mini-tool-glyph">{translatingLyrics ? '…' : '译'}</span>,
                })}
                {tool('fav', {
                  short: '喜欢',
                  testId: 'btn-toggle-favorite',
                  label: currentTrack?.isFavorite ? '取消喜欢' : '喜欢',
                  active: Boolean(currentTrack?.isFavorite),
                  disabled: !currentTrack,
                  onClick: () => {
                    if (!currentTrack) return;
                    void toggleFavorite(currentTrack.trackId, currentTrack);
                  },
                  icon: (
                    <FavoriteHeart trackId={currentTrack?.trackId} active={Boolean(currentTrack?.isFavorite)} size={17} activeColor="#ff7a8a" />
                  ),
                })}
                {tool('replay', {
                  short: '重听',
                  label: '单句重听',
                  onClick: replayCurrentLine,
                  icon: <RotateCcw size={17} />,
                })}
                {tool('stem', {
                  short: '分轨',
                  testId: 'btn-toggle-stem-mixer',
                  label: '分轨：四轨人声分离与练唱升降调工坊',
                  active: stemActive,
                  onClick: () => setStemPopoverOpen(!stemPopoverOpen),
                  icon: <Sliders size={17} />,
                })}
                {tool('soundscape', {
                  short: '声景',
                  testId: 'btn-toggle-soundscape',
                  label: '声景：港湾声景配方与空间混响',
                  active: soundscapeActive,
                  onClick: () => setSoundscapePopoverOpen(!soundscapePopoverOpen),
                  icon: <Waves size={17} />,
                })}
                {tool('lab', {
                  short: '实验室',
                  testId: 'btn-open-acoustic-lab',
                  label: 'Aurune 声学实验室',
                  active: labActive,
                  onClick: () => setAcousticLabOpen(!acousticLabOpen),
                  icon: <FlaskConical size={17} />,
                })}
                {tool('immersive', {
                  short: '音效',
                  testId: 'btn-toggle-immersive-audio',
                  label: '大师音效与沉浸声场',
                  active: immersiveActive,
                  onClick: () => setImmersivePopoverOpen(!immersivePopoverOpen),
                  icon: <Headphones size={17} />,
                })}
                {hasPlayerModTools &&
                  tool('mods', {
                  short: '扩展',
                    testId: 'btn-toggle-mod-tools',
                    label: '扩展 Mod 工具',
                    active: modToolsOpen,
                    onClick: () => setModToolsOpen((v) => !v),
                    icon: <Puzzle size={17} />,
                  })}
                {tool('queue', {
                  short: '队列',
                  testId: 'btn-toggle-queue',
                  label: '播放队列',
                  active: queueOpen,
                  onClick: () => setQueueOpen(!queueOpen),
                  icon: <ListMusic size={17} />,
                })}
              </div>
            </div>
          </div>
          </div>
        </MeloGlass>
        {hasPlayerModTools &&
          modTools.shouldRender &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              style={{ position: 'fixed', inset: 0, zIndex: 120, pointerEvents: modTools.isExiting ? 'none' : 'auto' }}
              onClick={() => setModToolsOpen(false)}
            >
              <div
                className={`mh-liquid-popover mh-presence-popover${modTools.isExiting ? ' is-exiting' : ''}`}
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: 'fixed',
                  right: 'calc(12px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px)))',
                  left: 'calc(12px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
                  bottom: compactMode === 'landscape'
                    ? 'calc(max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px)) + 76px)'
                    : 'calc(var(--mh-mobile-nav-height, 0px) + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px)) + 148px)',
                  maxHeight: compactMode === 'landscape' ? 'calc(100dvh - 104px)' : '52dvh',
                  overflow: 'hidden',
                  padding: 12,
                  borderRadius: 18,
                  display: 'flex',
                  flexDirection: 'column',
                  boxSizing: 'border-box',
                }}
              >
                <div
                  style={{
                    flex: '1 1 auto',
                    minHeight: 0,
                    overflowY: 'auto',
                    overscrollBehavior: 'contain',
                    WebkitOverflowScrolling: 'touch',
                    touchAction: 'pan-y',
                  }}
                >
                  <ModSlotHost slot="player.tools" />
                </div>
              </div>
            </div>,
            document.body
          )}
      </div>
    );
  }

  const desktopProgressPct = durationSec > 0 ? Math.min(100, Math.max(0, (positionSec / durationSec) * 100)) : 0;
  const desktopVolPct = audio.muted ? 0 : Math.min(100, Math.max(0, Math.round(audio.volume * 100)));

  return (
    <div
      className={`mh-playerbar-wrap mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
      style={{ width: '100%', maxWidth: `min(${barMaxPx}px, ${clampedBarPct}vw)`, margin: '0 auto' }}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <MeloGlass
        data-testid="player-bar"
        className={`mh-studio-player-bar${playing ? ' is-playing' : ''}`}
        style={{ padding: '7px 18px 10px' }}
      >
        {/* Progressive Hairline Scrub Bar (Opus 5.5 tactile parity) + optional A-B Loop markers */}
        <div ref={scrubRef} className="mh-scrub-bar" style={{ marginBottom: 5 }}>
          <input
            data-testid="seek-slider"
            className="mh-slider mh-studio-seek"
            type="range"
            min={0}
            max={Math.max(1, durationSec)}
            step={0.1}
            value={Math.min(positionSec, Math.max(1, durationSec))}
            onChange={(e) => seekTo(Number(e.target.value))}
            style={{
              width: '100%',
              ['--mh-seek-p' as string]: `${desktopProgressPct.toFixed(2)}%`,
            }}
          />
          <SeekPreview barRef={scrubRef} />
          {loopA !== null && durationSec > 0 && (
            <span
              style={{
                position: 'absolute',
                left: `${(loopA / durationSec) * 100}%`,
                top: 2,
                width: 2.5,
                height: 10,
                borderRadius: 1,
                background: '#d1d1d6',
                pointerEvents: 'none',
              }}
            />
          )}
          {loopB !== null && durationSec > 0 && (
            <span
              style={{
                position: 'absolute',
                left: `${(loopB / durationSec) * 100}%`,
                top: 2,
                width: 2.5,
                height: 10,
                borderRadius: 1,
                background: '#ffffff',
                pointerEvents: 'none',
              }}
            />
          )}
        </div>

        {/* Bottom Controls Row: Strictly Symmetric 3-Column Grid (1fr | auto | 1fr) */}
        <div
          data-testid="player-bar-row"
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)',
            alignItems: 'center',
            gap: 10,
          }}
        >
          {/* Left (1fr): Sculpted Cover Tile (with live 3-bar EQ) + Editorial 2-Line Track Meta */}
          <div
            className="mh-playerbar-info"
            style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0, cursor: 'pointer' }}
            onClick={() => navigate('stage')}
          >
            <div className={`mh-studio-cover${playing ? ' is-playing' : ''}`}>
              {currentCoverUrl ? (
                <img
                  key={`cover-${currentTrack?.trackId || 'none'}`}
                  src={currentCoverUrl}
                  alt={currentTrack?.title || '专辑封面'}
                  className="mh-track-crossfade"
                />
              ) : (
                <Music2 size={16} strokeWidth={1.75} />
              )}
              {playing && (
                <span className="mh-mini-eq" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
              )}
            </div>
            <div className="mh-studio-meta">
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                <span
                  key={`title-${currentTrack?.trackId || 'no-track'}`}
                  data-testid="player-bar-title"
                  className="mh-track-crossfade"
                  style={{
                    fontSize: 'clamp(13.5px, 0.94vw, 15.5px)',
                    fontWeight: 600,
                    color: '#fbf7ef',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    maxWidth: 'clamp(130px, 15vw, 240px)',
                    lineHeight: 1.25,
                  }}
                >
                  {currentTrack?.title || '未选择曲目'}
                </span>
                {Math.abs((audio.playbackRate || 1) - 1) > 0.01 && (
                  <button
                    type="button"
                    data-testid="player-bar-speed-reset"
                    onClick={(e) => {
                      e.stopPropagation();
                      void updateAudioSettings({ playbackRate: 1 });
                    }}
                    title="当前为倍速播放，点击一键恢复 1.00x 原速"
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      padding: '1.5px 6px',
                      borderRadius: 999,
                      border: '1px solid rgba(var(--mh-accent-rgb), 0.62)',
                      background: 'rgba(var(--mh-accent-rgb), 0.2)',
                      color: 'var(--mh-accent-soft)',
                      whiteSpace: 'nowrap',
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    {(audio.playbackRate || 1).toFixed(2)}x ✕
                  </button>
                )}
              </div>
              <div className="mh-studio-sub">
                {currentTrack?.artist && (
                  <>
                    <span className="mh-studio-artist">{currentTrack.artist}</span>
                    <span style={{ opacity: 0.48, flexShrink: 0 }}>·</span>
                  </>
                )}
                <span
                  data-testid="player-bar-time"
                  style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
                >
                  {formatTime(positionSec)} / {formatTime(durationSec)}
                </span>
              </div>
            </div>
          </div>

          {/* Center (auto, mathematically dead-center!): [Mode] [Prev] [Sculpted Gold Play Orb] [Next] [译] */}
          <div
            data-testid="player-bar-transport"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              justifySelf: 'center',
              gap: 8,
            }}
          >
            <button
              data-testid="btn-play-mode"
              className={`mh-btn mh-btn-ghost ${audio.playMode !== 'sequence' ? 'mh-btn-active' : ''}`}
              style={{ width: 32, height: 32, padding: 0, justifyContent: 'center', flexShrink: 0 }}
              onClick={cycleMode}
              title={`播放模式：${MODE_LABEL[audio.playMode]}（点击切换）`}
            >
              <IconSwap id={audio.playMode}>
                {audio.playMode === 'repeat_one' ? (
                  <Repeat1 size={15} color="var(--mh-accent)" />
                ) : audio.playMode === 'shuffle' ? (
                  <Shuffle size={15} color="var(--mh-accent)" />
                ) : audio.playMode === 'repeat_all' ? (
                  <Repeat size={15} color="var(--mh-accent)" />
                ) : (
                  <ListOrdered size={15} color="rgba(235,228,214,0.78)" />
                )}
              </IconSwap>
            </button>
            <button
              data-testid="btn-prev"
              className="mh-btn mh-btn-ghost"
              style={{ width: 32, height: 32, padding: 0, justifyContent: 'center', flexShrink: 0 }}
              onClick={() => void stepTrack(-1)}
              title="上一首"
            >
              <SkipBack size={16} />
            </button>
            <button
              data-testid="btn-play-toggle"
              className="mh-btn mh-btn-gold mh-studio-play"
              style={{
                width: 38,
                height: 38,
                padding: 0,
                borderRadius: '50%',
                justifyContent: 'center',
                flexShrink: 0,
              }}
              onClick={() => void togglePlay()}
              title={playing ? '暂停 (Space)' : '播放 (Space)'}
              aria-label={playing ? '暂停' : '播放'}
            >
              <IconSwap id={playing ? 'pause' : 'play'}>
                {playing ? (
                  <Pause size={16} fill="#19130a" stroke="none" />
                ) : (
                  <Play size={16} fill="#19130a" stroke="none" style={{ marginLeft: 2 }} />
                )}
              </IconSwap>
              <span className="mh-sr-only">{playing ? '暂停' : '播放'}</span>
            </button>
            <button
              data-testid="btn-next"
              className="mh-btn mh-btn-ghost"
              style={{ width: 32, height: 32, padding: 0, justifyContent: 'center', flexShrink: 0 }}
              onClick={() => void stepTrack(1)}
              title="下一首"
            >
              <SkipForward size={16} />
            </button>
            <button
              data-testid="btn-toggle-translation"
              className={`mh-btn mh-btn-ghost ${showTranslation ? 'mh-btn-active' : ''}`}
              style={{
                width: 32,
                height: 32,
                padding: 0,
                justifyContent: 'center',
                flexShrink: 0,
                fontSize: 13,
                fontWeight: 600,
                color: showTranslation ? 'var(--mh-accent)' : 'rgba(235,228,214,0.68)',
              }}
              onClick={() => void toggleLyricTranslation()}
              title={
                translatingLyrics
                  ? '正在匹配中文歌词翻译…'
                  : showTranslation
                    ? '歌词翻译：已开启（点击隐藏）'
                    : '歌词翻译：已关闭（点击开启）'
              }
            >
              {translatingLyrics ? '…' : '译'}
            </button>
          </div>

          {/* Right (1fr): Ultra-clean Icon-Only Utility Dock (labels live cleanly inside hover tooltips!) */}
          <div ref={utilsRef} className="mh-playerbar-utils" style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4, flexWrap: 'nowrap', minWidth: 0 }}>
            <button
              data-testid="btn-toggle-stem-mixer"
              className={`mh-btn mh-btn-ghost ${stemPopoverOpen || audio.stemMixer?.enabled ? 'mh-btn-active' : ''}`}
              style={{ width: 30, height: 30, padding: 0, justifyContent: 'center', flexShrink: 0 }}
              onClick={() => setStemPopoverOpen(!stemPopoverOpen)}
              title="分轨：四轨人声分离与练唱升降调工坊"
              aria-label="分轨：四轨人声分离与练唱升降调工坊"
            >
              <Sliders size={15} />
            </button>
            <button
              data-testid="btn-toggle-soundscape"
              className={`mh-btn mh-btn-ghost ${
                soundscapePopoverOpen ||
                (audio.soundscape &&
                  (audio.soundscape.reverbRoom !== 'off' ||
                    Object.values(audio.soundscape.ambientMix).some((v) => v > 0.01)))
                  ? 'mh-btn-active'
                  : ''
              }`}
              style={{ width: 30, height: 30, padding: 0, justifyContent: 'center', flexShrink: 0 }}
              onClick={() => setSoundscapePopoverOpen(!soundscapePopoverOpen)}
              title="声景：港湾声景配方与空间混响"
              aria-label="声景：港湾声景配方与空间混响"
            >
              <Waves size={15} />
            </button>
            <button
              data-testid="btn-open-acoustic-lab"
              className={`mh-btn mh-btn-ghost ${
                acousticLabOpen ||
                Boolean(
                  audio.masterFx &&
                    audio.masterFx.preset !== 'off' &&
                    !audio.masterFx.abBypass
                )
                  ? 'mh-btn-active'
                  : ''
              }`}
              style={{ width: 30, height: 30, padding: 0, justifyContent: 'center', flexShrink: 0 }}
              onClick={() => setAcousticLabOpen(!acousticLabOpen)}
              title="Aurune 声学实验室 · AAE-4 八大原创旗舰音效 / 等响度 A-B (B) / 设备补偿"
              aria-label="Aurune 声学实验室"
            >
              <FlaskConical size={15} />
            </button>
            <button
              data-testid="btn-toggle-immersive-audio"
              className={`mh-btn mh-btn-ghost ${
                immersivePopoverOpen ||
                Boolean(
                  audio.masterFx &&
                    (audio.masterFx.preset !== 'off' || audio.masterFx.convolverEnabled)
                ) ||
                Boolean(
                  audio.immersive &&
                    (audio.immersive.binaural?.enabled ||
                      audio.immersive.chamber?.mode !== 'off' ||
                      audio.immersive.ritual?.breathingSleepEnabled)
                )
                  ? 'mh-btn-active'
                  : ''
              }`}
              style={{ width: 30, height: 30, padding: 0, justifyContent: 'center', flexShrink: 0 }}
              onClick={() => setImmersivePopoverOpen(!immersivePopoverOpen)}
              title="大师音效 (空间环绕/超重低音/旗舰参考/胆机/BS2B/自定义卷积) & 3D 沉浸声场"
              aria-label="大师音效与沉浸声场"
            >
              <Headphones size={15} />
            </button>
            <button
              className="mh-btn mh-btn-ghost"
              style={{ width: 30, height: 30, padding: 0, justifyContent: 'center', flexShrink: 0 }}
              onClick={replayCurrentLine}
              title="重听：单句重听 (快捷键 R)"
              aria-label="重听：单句重听 (快捷键 R)"
            >
              <RotateCcw size={15} />
            </button>
            <button
              data-testid="btn-toggle-favorite"
              className={`mh-btn mh-btn-ghost ${currentTrack?.isFavorite ? 'mh-btn-active' : ''}`}
              style={{ width: 30, height: 30, padding: 0, justifyContent: 'center', flexShrink: 0 }}
              disabled={!currentTrack}
              onClick={() => {
                if (!currentTrack) return;
                void toggleFavorite(currentTrack.trackId, currentTrack);
              }}
              title={currentTrack?.isFavorite ? '取消收藏' : '收藏：加入「我喜欢的」与「全部歌曲」'}
              aria-label={currentTrack?.isFavorite ? '取消喜欢' : '喜欢'}
            >
              <FavoriteHeart trackId={currentTrack?.trackId} active={Boolean(currentTrack?.isFavorite)} size={15} activeColor="#ff7a8a" />
            </button>
            {hasPlayerModTools && (
              <div style={{ position: 'relative', display: 'inline-flex' }}>
                <button
                  type="button"
                  data-testid="btn-toggle-mod-tools"
                  className={`mh-btn mh-btn-ghost ${modToolsOpen ? 'mh-btn-active' : ''}`}
                  style={{ width: 30, height: 30, padding: 0, justifyContent: 'center', flexShrink: 0 }}
                  onClick={() => setModToolsOpen((v) => !v)}
                  title="已安装的扩展 Mod 工具"
                  aria-label="扩展 Mod 工具"
                >
                  <Puzzle size={15} />
                </button>
                {modTools.shouldRender &&
                  typeof document !== 'undefined' &&
                  createPortal(
                    <div
                      style={{ position: 'fixed', inset: 0, zIndex: 120, pointerEvents: modTools.isExiting ? 'none' : 'auto' }}
                      onClick={() => setModToolsOpen(false)}
                    >
                      <div
                        className={`mh-liquid-popover mh-presence-popover${modTools.isExiting ? ' is-exiting' : ''}`}
                        onClick={(e) => e.stopPropagation()}
                        style={{
                          position: 'fixed',
                          right: 16,
                          bottom: 'calc(var(--mh-mobile-nav-height, 0px) + var(--mh-safe-bottom, 0px) + 104px)',
                          width: 'min(300px, calc(100vw - 24px))',
                          maxHeight: '52dvh',
                          overflow: 'hidden',
                          padding: 12,
                          borderRadius: 18,
                          display: 'flex',
                          flexDirection: 'column',
                        }}
                      >
                        <div
                          style={{
                            flex: '1 1 auto',
                            minHeight: 0,
                            overflowY: 'auto',
                            overscrollBehavior: 'contain',
                            WebkitOverflowScrolling: 'touch',
                            touchAction: 'pan-y',
                          }}
                        >
                          <ModSlotHost slot="player.tools" />
                        </div>
                      </div>
                    </div>,
                    document.body
                  )}
              </div>
            )}
            <button
              data-testid="btn-toggle-queue"
              className={`mh-btn mh-btn-ghost ${queueOpen ? 'mh-btn-active' : ''}`}
              style={{ width: 30, height: 30, padding: 0, justifyContent: 'center', flexShrink: 0 }}
              onClick={() => setQueueOpen(!queueOpen)}
              title="队列：打开当前播放队列"
              aria-label="队列：打开当前播放队列"
            >
              <ListMusic size={15} />
            </button>
            <span className="mh-studio-divider mh-playerbar-vol" aria-hidden="true" />
            <button
              className="mh-btn mh-btn-ghost mh-playerbar-vol"
              style={{ width: 28, height: 28, padding: 0, justifyContent: 'center', flexShrink: 0 }}
              onClick={() => void updateAudioSettings({ muted: !audio.muted })}
              title={audio.muted || audio.volume === 0 ? '音量：取消静音' : '音量：静音'}
              aria-label={audio.muted || audio.volume === 0 ? '取消静音' : '静音'}
            >
              <IconSwap id={audio.muted || audio.volume === 0 ? 'muted' : 'audible'}>
                {audio.muted || audio.volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
              </IconSwap>
            </button>
            <span className={`mh-vol-pct${volumeShown ? ' is-shown' : ''}`} aria-hidden="true">
              {Math.round(desktopVolPct)}%
            </span>
            <input
              className="mh-slider mh-playerbar-vol mh-studio-vol"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={audio.muted ? 0 : audio.volume}
              onChange={(e) => void updateAudioSettings({ muted: false, volume: Number(e.target.value) })}
              style={{
                width: 'clamp(54px, 4.8vw, 86px)',
                flexShrink: 0,
                ['--mh-vol-p' as string]: `${desktopVolPct}%`,
              }}
              aria-label="音量"
              title={`音量 ${Math.round(audio.volume * 100)}%，也可以滚动滚轮`}
            />
          </div>
        </div>
      </MeloGlass>
    </div>
  );
};
