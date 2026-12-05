// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

﻿import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Headphones,
  Heart,
  ListMusic,
  Pause,
  Play,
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
  const playing = usePlayerStore((s) => s.playing);
  const positionSec = usePlayerStore((s) => s.positionSec);
  const durationSec = usePlayerStore((s) => s.durationSec);
  const audio = usePlayerStore((s) => s.settings.audio);
  const showTranslation = usePlayerStore((s) => s.settings.visual.showTranslation);
  const translatingLyrics = usePlayerStore((s) => s.translatingLyrics);
  const queueOpen = usePlayerStore((s) => s.queueOpen);
  const stemPopoverOpen = usePlayerStore((s) => s.stemPopoverOpen);
  const soundscapePopoverOpen = usePlayerStore((s) => s.soundscapePopoverOpen);
  const immersivePopoverOpen = usePlayerStore((s) => s.immersivePopoverOpen);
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
  const updateAudioSettings = usePlayerStore((s) => s.updateAudioSettings);
  const toggleLyricTranslation = usePlayerStore((s) => s.toggleLyricTranslation);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  const pushToast = usePlayerStore((s) => s.pushToast);
  const navigate = usePlayerStore((s) => s.navigate);

  const cycleMode = () => {
    const idx = MODE_ORDER.indexOf(audio.playMode);
    const next = MODE_ORDER[(idx + 1) % MODE_ORDER.length];
    void updateAudioSettings({ playMode: next });
  };

  return (
    <div
      className={`mh-playerbar-wrap mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
      style={{ width: '100%', maxWidth: 'min(1880px, 92vw)', margin: '0 auto' }}
    >
      <MeloGlass data-testid="player-bar" style={{ padding: '8px 18px 10px' }}>
        {/* Progress Slider with optional A-B Loop indicator */}
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center', marginBottom: 6 }}>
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
          {/* Left (1fr): Track Title & Clock */}
          <div
            className="mh-playerbar-info"
            style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, cursor: 'pointer' }}
            onClick={() => navigate('stage')}
          >
            <span
              data-testid="player-bar-title"
              style={{
                fontSize: 'clamp(13.5px, 0.94vw, 16px)',
                fontWeight: 500,
                color: '#f5f5f7',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                maxWidth: 'clamp(200px, 18vw, 320px)',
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
              ) : (
                <Repeat size={15} color={audio.playMode === 'repeat_all' ? 'var(--mh-accent)' : 'rgba(235,228,214,0.68)'} />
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
              data-testid="btn-toggle-immersive-audio"
              className={`mh-btn mh-btn-ghost ${
                immersivePopoverOpen ||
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
              title="沉浸：3D 双耳声场 / 物理听音舱 / 副歌呼吸 / 起播仪式"
              aria-label="沉浸：3D 双耳声场 / 物理听音舱 / 副歌呼吸 / 起播仪式"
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
                const willLike = !currentTrack.isFavorite;
                void toggleFavorite(currentTrack.trackId).then(() => {
                  pushToast(willLike ? '已加入「我喜欢的音乐」' : '已从「我喜欢的音乐」移除', 'success');
                });
              }}
              title={currentTrack?.isFavorite ? '取消喜欢' : '喜欢：加入我喜欢的音乐'}
              aria-label={currentTrack?.isFavorite ? '取消喜欢' : '喜欢'}
            >
              <Heart
                size={15}
                fill={currentTrack?.isFavorite ? 'currentColor' : 'none'}
                color={currentTrack?.isFavorite ? '#ff7a8a' : undefined}
              />
            </button>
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
              style={{ width: 'clamp(56px, 5vw, 96px)', flexShrink: 0 }}
              title={`音量 ${Math.round(audio.volume * 100)}%`}
            />
          </div>
        </div>
      </MeloGlass>
    </div>
  );
};
