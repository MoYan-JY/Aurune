// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  FlaskConical,
  Headphones,
  Heart,
  ListMusic,
  ListOrdered,
  Pause,
  Play,
  Puzzle,
  Repeat,
  Repeat1,
  RotateCcw,
  Shuffle,
  Sliders,
  Volume2,
  VolumeX,
  Waves,
} from 'lucide-react';
import type { PlayMode } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { ModSlotHost } from '../mods/ModSlotHost';
import { useModRuntimeSnapshot } from '../mods/modRuntimeBridge';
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
      void stepTrack(dx < 0 ? 1 : -1);
    }
  };

  return (
    <div
      className={`mh-playerbar-wrap mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
      style={{ width: '100%', maxWidth: `min(${barMaxPx}px, ${clampedBarPct}vw)`, margin: '0 auto' }}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <MeloGlass data-testid="player-bar" style={{ padding: '8px 18px 10px' }}>
        {/* Progress Slider with Magnetic Scrub Bar expansion & optional A-B Loop indicator */}
        <div className="mh-scrub-bar" style={{ marginBottom: 4 }}>
          <input
            data-testid="seek-slider"
            className="mh-slider"
            type="range"
            min={0}
            max={Math.max(1, durationSec)}
            step={0.1}
            value={Math.min(positionSec, Math.max(1, durationSec))}
            onChange={(e) => seekTo(Number(e.target.value))}
            style={{ width: '100%' }}
          />
          {loopA !== null && durationSec > 0 && (
            <span
              style={{
                position: 'absolute',
                left: `${(loopA / durationSec) * 100}%`,
                top: -3,
                width: 3,
                height: 10,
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
                top: -3,
                width: 3,
                height: 10,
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
          {/* Left (1fr): Breathing Album Cover + Cross-Dissolving Track Title & Clock */}
          <div
            className="mh-playerbar-info"
            style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, cursor: 'pointer' }}
            onClick={() => navigate('stage')}
          >
            {currentCoverUrl && (
              <img
                key={`cover-${currentTrack?.trackId || 'none'}`}
                src={currentCoverUrl}
                alt={currentTrack?.title || '专辑封面'}
                className={`mh-cover-breathing mh-track-crossfade ${playing ? 'is-playing' : ''}`}
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 8,
                  objectFit: 'cover',
                  border: '1px solid rgba(var(--mh-accent-rgb), 0.35)',
                  flexShrink: 0,
                }}
              />
            )}
            <span
              key={`title-${currentTrack?.trackId || 'no-track'}`}
              data-testid="player-bar-title"
              className="mh-track-crossfade"
              style={{
                fontSize: 'clamp(13.5px, 0.94vw, 16px)',
                fontWeight: 500,
                color: '#f5f5f7',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                maxWidth: 'clamp(130px, 14vw, 230px)',
              }}
            >
              {currentTrack?.title || '未选择曲目'}
            </span>
            <span
              data-testid="player-bar-time"
              style={{ fontSize: 'clamp(11px, 0.8vw, 13.5px)', color: 'var(--mh-mist)', whiteSpace: 'nowrap' }}
            >
              {formatTime(positionSec)} / {formatTime(durationSec)}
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
                  fontSize: 10.5,
                  fontWeight: 700,
                  padding: '2px 7px',
                  borderRadius: 999,
                  border: '1px solid rgba(var(--mh-accent-rgb), 0.68)',
                  background: 'rgba(var(--mh-accent-rgb), 0.22)',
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

          {/* Center (auto, mathematically dead-center!): [Mode] [<] [Icon-Only Gold Circle Play/Pause] [>] [译] */}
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
              {audio.playMode === 'repeat_one' ? (
                <Repeat1 size={15} color="var(--mh-accent)" />
              ) : audio.playMode === 'shuffle' ? (
                <Shuffle size={15} color="var(--mh-accent)" />
              ) : audio.playMode === 'repeat_all' ? (
                <Repeat size={15} color="var(--mh-accent)" />
              ) : (
                <ListOrdered size={15} color="rgba(235,228,214,0.78)" />
              )}
            </button>
            <button
              data-testid="btn-prev"
              className="mh-btn mh-btn-ghost"
              style={{ width: 32, height: 32, padding: 0, justifyContent: 'center', flexShrink: 0 }}
              onClick={() => void stepTrack(-1)}
              title="上一首"
            >
              <ChevronLeft size={19} />
            </button>
            <button
              data-testid="btn-play-toggle"
              className="mh-btn mh-btn-gold"
              style={{
                width: 36,
                height: 36,
                padding: 0,
                borderRadius: '50%',
                justifyContent: 'center',
                flexShrink: 0,
              }}
              onClick={() => void togglePlay()}
              title={playing ? '暂停 (Space)' : '播放 (Space)'}
              aria-label={playing ? '暂停' : '播放'}
            >
              {playing ? (
                <Pause size={16} fill="#000000" />
              ) : (
                <Play size={16} fill="#000000" style={{ marginLeft: 2 }} />
              )}
              <span className="mh-sr-only">{playing ? '暂停' : '播放'}</span>
            </button>
            <button
              data-testid="btn-next"
              className="mh-btn mh-btn-ghost"
              style={{ width: 32, height: 32, padding: 0, justifyContent: 'center', flexShrink: 0 }}
              onClick={() => void stepTrack(1)}
              title="下一首"
            >
              <ChevronRight size={19} />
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
          <div className="mh-playerbar-utils" style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4, flexWrap: 'nowrap', minWidth: 0 }}>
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
              title="Aurune 声学实验室 · AAE-2 六大旗舰音效 / 等响度 A-B (B) / 设备补偿"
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
              <Heart
                size={15}
                fill={currentTrack?.isFavorite ? 'currentColor' : 'none'}
                color={currentTrack?.isFavorite ? '#ff7a8a' : undefined}
              />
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
                {modToolsOpen &&
                  typeof document !== 'undefined' &&
                  createPortal(
                    <div
                      style={{ position: 'fixed', inset: 0, zIndex: 120 }}
                      onClick={() => setModToolsOpen(false)}
                    >
                      <div
                        className="mh-liquid-popover"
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
                        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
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
            <button
              className="mh-btn mh-btn-ghost mh-playerbar-vol"
              style={{ width: 28, height: 28, padding: 0, justifyContent: 'center', flexShrink: 0 }}
              onClick={() => void updateAudioSettings({ muted: !audio.muted })}
              title={audio.muted || audio.volume === 0 ? '音量：取消静音' : '音量：静音'}
              aria-label={audio.muted || audio.volume === 0 ? '取消静音' : '静音'}
            >
              {audio.muted || audio.volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
            <input
              className="mh-slider mh-playerbar-vol"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={audio.muted ? 0 : audio.volume}
              onChange={(e) => void updateAudioSettings({ muted: false, volume: Number(e.target.value) })}
              style={{ width: 'clamp(52px, 4.6vw, 84px)', flexShrink: 0 }}
              title={`音量 ${Math.round(audio.volume * 100)}%`}
            />
          </div>
        </div>
      </MeloGlass>
    </div>
  );
};
