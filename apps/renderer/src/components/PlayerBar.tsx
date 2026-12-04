import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Headphones,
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
  Subtitles,
  PictureInPicture2,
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
  const queueOpen = usePlayerStore((s) => s.queueOpen);
  const stemPopoverOpen = usePlayerStore((s) => s.stemPopoverOpen);
  const soundscapePopoverOpen = usePlayerStore((s) => s.soundscapePopoverOpen);
  const immersivePopoverOpen = usePlayerStore((s) => s.immersivePopoverOpen);
  const desktopLyricsOpen = usePlayerStore((s) => s.desktopLyricsOpen);
  const miniCapsuleOpen = usePlayerStore((s) => s.miniCapsuleOpen);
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
  const toggleDesktopLyrics = usePlayerStore((s) => s.toggleDesktopLyrics);
  const toggleMiniCapsule = usePlayerStore((s) => s.toggleMiniCapsule);
  const navigate = usePlayerStore((s) => s.navigate);

  const cycleMode = () => {
    const idx = MODE_ORDER.indexOf(audio.playMode);
    const next = MODE_ORDER[(idx + 1) % MODE_ORDER.length];
    void updateAudioSettings({ playMode: next });
  };

  return (
    <div
      className={`mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
      style={{ width: '100%', maxWidth: 'min(1380px, 88vw)', margin: '0 auto' }}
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

        {/* Bottom Controls Row */}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(160px, 0.9fr) auto minmax(360px, 1.4fr)', alignItems: 'center', gap: 10 }}>
          {/* Left: Track Title & Clock */}
          <div
            style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, cursor: 'pointer' }}
            onClick={() => navigate('stage')}
          >
            <span
              data-testid="player-bar-title"
              style={{
                fontSize: 14,
                fontWeight: 500,
                color: '#f5f5f7',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                maxWidth: 180,
              }}
            >
              {currentTrack?.title || '未选择曲目'}
            </span>
            <span data-testid="player-bar-time" style={{ fontSize: 11, color: 'var(--mh-mist)', whiteSpace: 'nowrap' }}>
              {formatTime(positionSec)} / {formatTime(durationSec)}
            </span>
          </div>

          {/* Center: Transport Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              data-testid="btn-prev"
              className="mh-btn mh-btn-ghost"
              style={{ padding: '6px 8px' }}
              onClick={() => void stepTrack(-1)}
              title="上一首"
            >
              <ChevronLeft size={19} />
            </button>
            <button
              data-testid="btn-play-toggle"
              className="mh-btn mh-btn-gold"
              style={{ minWidth: 74, padding: '7px 16px' }}
              onClick={() => void togglePlay()}
            >
              {playing ? <Pause size={15} fill="#000000" /> : <Play size={15} fill="#000000" />}
              {playing ? '暂停' : '播放'}
            </button>
            <button
              data-testid="btn-next"
              className="mh-btn mh-btn-ghost"
              style={{ padding: '6px 8px' }}
              onClick={() => void stepTrack(1)}
              title="下一首"
            >
              <ChevronRight size={19} />
            </button>
            <button
              className="mh-btn mh-btn-ghost"
              style={{ fontSize: 12, padding: '5px 9px' }}
              onClick={cycleMode}
              title={`切换循环模式（当前：${MODE_LABEL[audio.playMode]}）`}
            >
              {audio.playMode === 'repeat_one' ? (
                <Repeat1 size={14} color="var(--mh-accent)" />
              ) : audio.playMode === 'shuffle' ? (
                <Shuffle size={14} color="var(--mh-accent)" />
              ) : (
                <Repeat size={14} color={audio.playMode === 'repeat_all' ? 'var(--mh-accent)' : 'rgba(235,228,214,0.62)'} />
              )}
              <span style={{ fontSize: 11 }}>{MODE_LABEL[audio.playMode]}</span>
            </button>
          </div>

          {/* Right: StemMixer, Soundscape, Replay, Overlays, Queue, Volume */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4, flexWrap: 'nowrap' }}>
            <button
              data-testid="btn-toggle-stem-mixer"
              className={`mh-btn mh-btn-ghost ${stemPopoverOpen || audio.stemMixer?.enabled ? 'mh-btn-active' : ''}`}
              style={{ fontSize: 11.5, padding: '5px 7px', whiteSpace: 'nowrap', flexShrink: 0 }}
              onClick={() => setStemPopoverOpen(!stemPopoverOpen)}
              title="四轨人声分离与练唱升降调工坊"
            >
              <Sliders size={13} /> 分轨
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
              style={{ fontSize: 11.5, padding: '5px 7px', whiteSpace: 'nowrap', flexShrink: 0 }}
              onClick={() => setSoundscapePopoverOpen(!soundscapePopoverOpen)}
              title="港湾声景配方与空间混响"
            >
              <Waves size={13} /> 声景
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
              style={{ fontSize: 11.5, padding: '5px 7px', whiteSpace: 'nowrap', flexShrink: 0 }}
              onClick={() => setImmersivePopoverOpen(!immersivePopoverOpen)}
              title="沉浸听音：3D 双耳声场 / 物理听音舱 / 副歌呼吸 / 起播仪式"
            >
              <Headphones size={13} /> 沉浸
            </button>
            <button
              className="mh-btn mh-btn-ghost"
              style={{ fontSize: 11.5, padding: '5px 7px', whiteSpace: 'nowrap', flexShrink: 0 }}
              onClick={replayCurrentLine}
              title="单句重听 (快捷键 R)"
            >
              <RotateCcw size={13} /> 重听
            </button>
            <button
              className={`mh-btn mh-btn-ghost ${desktopLyricsOpen ? 'mh-btn-active' : ''}`}
              style={{ padding: 6, flexShrink: 0 }}
              onClick={() => void toggleDesktopLyrics()}
              title="桌面悬浮歌词"
            >
              <Subtitles size={14} />
            </button>
            <button
              className={`mh-btn mh-btn-ghost ${miniCapsuleOpen ? 'mh-btn-active' : ''}`}
              style={{ padding: 6, flexShrink: 0 }}
              onClick={() => void toggleMiniCapsule()}
              title="迷你悬浮胶囊窗"
            >
              <PictureInPicture2 size={14} />
            </button>
            <button
              data-testid="btn-toggle-queue"
              className={`mh-btn mh-btn-ghost ${queueOpen ? 'mh-btn-active' : ''}`}
              style={{ fontSize: 11.5, padding: '5px 7px', whiteSpace: 'nowrap', flexShrink: 0 }}
              onClick={() => setQueueOpen(!queueOpen)}
            >
              <ListMusic size={14} /> 队列
            </button>
            <button
              className="mh-btn mh-btn-ghost"
              style={{ padding: 5, flexShrink: 0 }}
              onClick={() => void updateAudioSettings({ muted: !audio.muted })}
            >
              {audio.muted || audio.volume === 0 ? <VolumeX size={14} /> : <Volume2 size={14} />}
            </button>
            <input
              className="mh-slider"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={audio.muted ? 0 : audio.volume}
              onChange={(e) => void updateAudioSettings({ muted: false, volume: Number(e.target.value) })}
              style={{ width: 62, flexShrink: 0 }}
              title={`音量 ${Math.round(audio.volume * 100)}%`}
            />
          </div>
        </div>
      </MeloGlass>
    </div>
  );
};
