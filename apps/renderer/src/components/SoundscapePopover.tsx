// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import { CloudRain, Flame, Sparkles, Volume2, Waves, Wind, Disc3, X } from 'lucide-react';
import type { AmbientSoundId, ReverbRoomId } from '@meloharbor/shared';
import { DEFAULT_APP_SETTINGS } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { usePlayerStore } from '../stores/usePlayerStore';
import {
  AMBIENT_SOUND_CATALOG,
  SOUNDSCAPE_RECIPES,
  SPATIAL_REVERB_ROOMS,
  recommendSoundscapeRecipe,
} from '../audio/SoundscapeMixer';

const ROOM_SHORT_LABEL: Record<string, string> = {
  vinyl_studio: '唱片室',
  harbor_hall: '海湾礼堂',
  vinyl_lounge: '黑胶酒馆',
  concert_hall: '音乐厅',
};

const AMBIENT_ICON: Record<AmbientSoundId, React.ReactNode> = {
  rain: <CloudRain size={13} color="#7ec4e8" />,
  waves: <Waves size={13} color="#72d1c4" />,
  fireplace: <Flame size={13} color="#f5a66d" />,
  night_wind: <Wind size={13} color="#c4c8f0" />,
  vinyl_crackle: <Disc3 size={13} color="#e6c37a" />,
};

export const SoundscapePopover: React.FC = () => {
  const open = usePlayerStore((s) => s.soundscapePopoverOpen);
  const setOpen = usePlayerStore((s) => s.setSoundscapePopoverOpen);
  const audio = usePlayerStore((s) => s.settings.audio);
  const localWeather = usePlayerStore((s) => s.localWeather);
  const updateAudioSettings = usePlayerStore((s) => s.updateAudioSettings);
  const applySoundscapeRecipe = usePlayerStore((s) => s.applySoundscapeRecipe);

  const { shouldRender, isExiting } = useAnimatedPresence(open, 170);
  if (!shouldRender) return null;

  const sc = audio.soundscape ?? DEFAULT_APP_SETTINGS.audio.soundscape!;
  const weatherRec = recommendSoundscapeRecipe(localWeather);

  const patchSoundscape = (patch: Partial<typeof sc>) => {
    void updateAudioSettings({
      soundscape: {
        ...sc,
        ...patch,
      },
    });
  };

  const setAmbientLevel = (id: AmbientSoundId, val: number) => {
    patchSoundscape({
      activeRecipe: null,
      ambientMix: {
        ...sc.ambientMix,
        [id]: val,
      },
    });
  };

  const resetAllSoundscape = () => {
    patchSoundscape({
      reverbRoom: 'off',
      reverbWet: 0.28,
      activeRecipe: null,
      ambientMix: { rain: 0, waves: 0, fireplace: 0, night_wind: 0, vinyl_crackle: 0 },
    });
  };

  return (
    <>
      <div className="mh-mobile-sheet-backdrop" onClick={() => setOpen(false)} />
      <MeloGlass
        dense
        interactive={false}
        data-testid="soundscape-popover"
        className={`mh-presence-popover ${isExiting ? 'is-exiting' : ''}`}
      style={{
        position: 'fixed',
        right: 26,
        bottom: 98,
        width: 416,
        maxWidth: 'calc(100vw - 24px)',
        maxHeight: 'calc(100dvh - 156px)',
        zIndex: 74,
        padding: 16,
        background: 'rgba(10, 9, 8, 0.82)',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        boxSizing: 'border-box',
      }}
    >
      {/* Pinned Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Volume2 size={16} color="var(--mh-accent)" />
          <span style={{ fontSize: 15, fontWeight: 600, color: '#ffffff' }}>港湾声景与空间混响</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            data-testid="soundscape-reset-btn"
            className="mh-btn mh-btn-ghost"
            style={{ fontSize: 11, padding: '3px 8px' }}
            onClick={resetAllSoundscape}
          >
            一键归零
          </button>
          <button
            className="mh-btn mh-btn-ghost"
            style={{ padding: 4 }}
            onClick={() => setOpen(false)}
            title="关闭声景浮层"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      <div
        data-testid="soundscape-scroll-body"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          flex: '1 1 auto',
          minHeight: 0,
          overflowY: 'auto',
          overscrollBehavior: 'contain',
          WebkitOverflowScrolling: 'touch',
          touchAction: 'pan-y',
          paddingRight: 2,
        }}
      >

        {/* Weather-Aware Smart Recipe Recommendation */}
        {weatherRec && (
          <div
            style={{
              padding: '8px 11px',
              borderRadius: 11,
              background: 'rgba(var(--mh-accent-rgb), 0.14)',
              border: '1px solid rgba(var(--mh-accent-rgb), 0.34)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              fontSize: 11,
            }}
          >
            <span style={{ color: '#fffdf8', lineHeight: 1.4 }}>
              <Sparkles size={12} color="var(--mh-accent)" style={{ verticalAlign: -2, marginRight: 5 }} />
              依当地天气推荐「{weatherRec.name}」：{weatherRec.desc}
            </span>
            <button
              data-testid="soundscape-weather-rec-btn"
              className="mh-btn mh-btn-gold"
              style={{ fontSize: 11, padding: '3px 9px', flexShrink: 0 }}
              onClick={() => void applySoundscapeRecipe(weatherRec.id)}
            >
              启用
            </button>
          </div>
        )}

        {/* One-Click Harbor Immersion Recipes */}
        <div>
          <div style={{ fontSize: 11, color: 'var(--mh-mist)', marginBottom: 6 }}>
            一键港湾沉浸配方（联动场景 + 混响 + 环境声）
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
            {SOUNDSCAPE_RECIPES.map((r) => {
              const active = sc.activeRecipe === r.id;
              return (
                <button
                  key={r.id}
                  data-testid={`soundscape-recipe-${r.id}`}
                  className={`mh-btn ${active ? 'mh-btn-active' : ''}`}
                  style={{
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    padding: '8px 9px',
                    gap: 3,
                    textAlign: 'left',
                  }}
                  onClick={() => void applySoundscapeRecipe(r.id)}
                  title={r.desc}
                >
                  <span style={{ fontSize: 12, fontWeight: 600, color: '#ffffff' }}>{r.name}</span>
                  <span style={{ fontSize: 10, color: 'var(--mh-mist)', lineHeight: 1.3 }}>
                    {r.pomodoroMinutes
                      ? `${r.pomodoroMinutes}m 番茄钟`
                      : r.sleepMinutes
                        ? `${r.sleepMinutes}m 渐弱入眠`
                        : '雨窗唱片室'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Spatial IR Convolver Reverb */}
        <div
          style={{
            padding: 10,
            borderRadius: 12,
            background: 'rgba(255, 255, 255, 0.04)',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: '#ffffff' }}>空间卷积混响 (Spatial IR)</span>
            <span style={{ fontSize: 11, color: 'var(--mh-accent-soft)' }}>
              {sc.reverbRoom === 'off' ? '直通关闭' : `干湿比 ${Math.round(sc.reverbWet * 100)}%`}
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 5 }}>
            <button
              data-testid="reverb-room-off"
              className={`mh-btn ${sc.reverbRoom === 'off' ? 'mh-btn-active' : ''}`}
              style={{ fontSize: 11, padding: '5px 4px' }}
              onClick={() => patchSoundscape({ reverbRoom: 'off', activeRecipe: null })}
            >
              关闭
            </button>
            {SPATIAL_REVERB_ROOMS.map((room) => (
              <button
                key={room.id}
                data-testid={`reverb-room-${room.id}`}
                className={`mh-btn ${sc.reverbRoom === room.id ? 'mh-btn-active' : ''}`}
                style={{ fontSize: 10.5, padding: '5px 3px' }}
                onClick={() =>
                  patchSoundscape({
                    reverbRoom: room.id as ReverbRoomId,
                    reverbWet: sc.reverbRoom === 'off' && sc.reverbWet < 0.35 ? 0.44 : sc.reverbWet,
                    activeRecipe: null,
                  })
                }
                title={room.desc}
              >
                {ROOM_SHORT_LABEL[room.id] ?? room.label}
              </button>
            ))}
          </div>
          {sc.reverbRoom !== 'off' && (
            <input
              data-testid="reverb-wet-slider"
              className="mh-slider"
              type="range"
              min={0.05}
              max={0.75}
              step={0.01}
              value={sc.reverbWet}
              onChange={(e) => patchSoundscape({ reverbWet: Number(e.target.value) })}
            />
          )}
        </div>

        {/* Procedural WebAudio Ambient Layers */}
        <div
          style={{
            padding: 10,
            borderRadius: 12,
            background: 'rgba(255, 255, 255, 0.04)',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: '#ffffff' }}>程序化环境声层（零资源膨胀）</span>
            <label style={{ fontSize: 11, color: 'var(--mh-mist)', display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={sc.keepAmbientOnPause}
                onChange={(e) => patchSoundscape({ keepAmbientOnPause: e.target.checked })}
              />
              暂停仍陪伴
            </label>
          </div>
          {AMBIENT_SOUND_CATALOG.map((item) => {
            const val = sc.ambientMix[item.id] ?? 0;
            return (
              <div key={item.id} style={{ display: 'grid', gridTemplateColumns: '98px 1fr 34px', alignItems: 'center', gap: 8 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#f5f5f7' }}>
                  {AMBIENT_ICON[item.id]}
                  {item.label}
                </span>
                <input
                  data-testid={`ambient-slider-${item.id}`}
                  className="mh-slider"
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={val}
                  onChange={(e) => setAmbientLevel(item.id, Number(e.target.value))}
                />
                <span style={{ fontSize: 11, color: val > 0.01 ? 'var(--mh-accent-soft)' : 'var(--mh-mist)', textAlign: 'right' }}>
                  {Math.round(val * 100)}%
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </MeloGlass>
    </>
  );
};
