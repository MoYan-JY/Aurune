// SPDX-License-Identifier: GPL-3.0-only

import React, { useState } from 'react';
import {
  Disc3,
  Mic,
  MicOff,
  Music2,
  Repeat,
  RotateCcw,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import type { StemGains, StemPresetId } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { MicroGuideCard } from './MicroGuideCard';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { usePlayerStore } from '../stores/usePlayerStore';
import { STEM_PRESET_GAINS } from '../audio/StemMixerWorklet';

const PRESET_LIST: Array<{ id: Exclude<StemPresetId, 'custom'>; label: string; desc: string }> = [
  { id: 'original', label: '原曲平衡', desc: '1:1 零染色直通' },
  { id: 'ktv', label: 'KTV 消人声', desc: '伴奏练唱模式' },
  { id: 'vocals_only', label: '纯人声提取', desc: '清唱扒词精听' },
  { id: 'rhythm_only', label: '鼓贝斯律动', desc: '节拍器扒谱模式' },
];

const STEM_CHANNELS: Array<{ key: keyof StemGains; label: string; accent: string }> = [
  { key: 'vocals', label: '人声 Vocals', accent: '#f3b778' },
  { key: 'drums', label: '鼓组 Drums', accent: '#7ec4e8' },
  { key: 'bass', label: '贝斯 Bass', accent: '#a99bf5' },
  { key: 'other', label: '伴奏 Other', accent: '#7cd4a6' },
];

export const StemMixerPopover: React.FC = () => {
  const open = usePlayerStore((s) => s.stemPopoverOpen);
  const setOpen = usePlayerStore((s) => s.setStemPopoverOpen);
  const audio = usePlayerStore((s) => s.settings.audio);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const loopA = usePlayerStore((s) => s.loopA);
  const loopB = usePlayerStore((s) => s.loopB);
  const analysisStatus = usePlayerStore((s) => s.analysisStatus);
  const isAndroid = usePlayerStore((s) => Boolean(s.capabilities.isAndroid));

  const updateAudioSettings = usePlayerStore((s) => s.updateAudioSettings);
  const applyPitchSemitones = usePlayerStore((s) => s.applyPitchSemitones);
  const replayCurrentLine = usePlayerStore((s) => s.replayCurrentLine);
  const toggleAbLoopPoint = usePlayerStore((s) => s.toggleAbLoopPoint);

  const [renderingPitch, setRenderingPitch] = useState(false);

  const { shouldRender, isExiting } = useAnimatedPresence(open, 170);
  if (!shouldRender) return null;

  const stem = audio.stemMixer ?? {
    enabled: false,
    preset: 'original' as StemPresetId,
    gains: { vocals: 1, drums: 1, bass: 1, other: 1 },
    pitchSemitones: 0,
    useOnnxDemucs: false,
  };

  const setStemPatch = (patch: Partial<typeof stem>) => {
    void updateAudioSettings({
      stemMixer: {
        ...stem,
        ...patch,
        gains: { ...stem.gains, ...(patch.gains ?? {}) },
      },
    });
  };

  const applyPreset = (presetId: Exclude<StemPresetId, 'custom'>) => {
    setStemPatch({
      enabled: presetId !== 'original' ? true : stem.enabled,
      preset: presetId,
      gains: { ...STEM_PRESET_GAINS[presetId] },
    });
  };

  const handlePitchChange = async (semitones: number) => {
    setRenderingPitch(true);
    try {
      await applyPitchSemitones(semitones);
    } finally {
      setRenderingPitch(false);
    }
  };

  const hasDemucsModel = Boolean(
    analysisStatus?.models?.some((m) => m.id === 'demucs_stem_onnx' && m.installed)
  );

  return (
    <>
      <div className="mh-mobile-sheet-backdrop" onClick={() => setOpen(false)} />
      <MeloGlass
        dense
        interactive={false}
        data-testid="stem-mixer-popover"
        className={`mh-presence-popover ${isExiting ? 'is-exiting' : ''}`}
      style={{
        position: 'fixed',
        right: 26,
        bottom: 98,
        width: 392,
        maxWidth: 'calc(100vw - 24px)',
        maxHeight: 'min(78dvh, calc(100dvh - 110px))',
        zIndex: 75,
        padding: 16,
        background: 'rgba(10, 9, 8, 0.84)',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        boxSizing: 'border-box',
      }}
    >
      {/* Pinned Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {stem.preset === 'ktv' && stem.enabled ? (
            <MicOff size={16} color="var(--mh-accent)" style={{ flexShrink: 0 }} />
          ) : (
            <Mic size={16} color="var(--mh-accent)" style={{ flexShrink: 0 }} />
          )}
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: '#fffdf8' }}>
              四轨分轨与练唱扒谱工坊
            </div>
            <div style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>
              {hasDemucsModel && stem.useOnnxDemucs
                ? 'Demucs ONNX 25s 滑窗分轨'
                : 'AuruneVocalNet v2 神经网络人声分离（实时消人声/提纯）'}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <button
            data-testid="stem-enable-toggle"
            className={`mh-btn ${stem.enabled ? 'mh-btn-gold' : 'mh-btn-ghost'}`}
            style={{ fontSize: 11, padding: '4px 10px' }}
            onClick={() => setStemPatch({ enabled: !stem.enabled })}
          >
            {stem.enabled ? '已开启' : '启用分轨'}
          </button>
          <button
            data-testid="stem-close-btn"
            className="mh-btn mh-btn-ghost"
            style={{ padding: 4 }}
            onClick={() => setOpen(false)}
          >
            <X size={15} />
          </button>
        </div>
      </div>

      <div
        data-testid="stem-mixer-scroll-body"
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
        <MicroGuideCard guideKey="stem_mixer" compact />

        {/* 4 Presets */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6 }}>
          {PRESET_LIST.map((p) => (
            <button
              key={p.id}
              data-testid={`stem-preset-${p.id}`}
              className={`mh-btn ${stem.preset === p.id && (stem.enabled || p.id === 'original') ? 'mh-btn-active' : 'mh-btn-ghost'}`}
              style={{ flexDirection: 'column', alignItems: 'flex-start', padding: '7px 10px', gap: 2 }}
              onClick={() => applyPreset(p.id)}
            >
              <span style={{ fontSize: 12, fontWeight: 600 }}>{p.label}</span>
              <span style={{ fontSize: 10, color: 'var(--mh-mist)' }}>{p.desc}</span>
            </button>
          ))}
        </div>

        {/* 4-Channel Stem Faders */}
        <div
          style={{
            padding: 11,
            borderRadius: 14,
            background: 'rgba(255, 255, 255, 0.035)',
            border: '1px solid rgba(255, 255, 255, 0.09)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          {STEM_CHANNELS.map((ch) => {
            const val = stem.gains[ch.key];
            return (
              <label key={ch.key} style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 3 }}>
                <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ color: ch.accent, fontWeight: 500 }}>{ch.label}</span>
                  <span style={{ fontSize: 11, color: '#fffdf8', fontVariantNumeric: 'tabular-nums' }}>
                    {Math.round(val * 100)}%
                  </span>
                </span>
                <input
                  data-testid={`stem-fader-${ch.key}`}
                  className="mh-slider"
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.02}
                  value={val}
                  onChange={(e) =>
                    setStemPatch({
                      enabled: true,
                      preset: 'custom',
                      gains: { ...stem.gains, [ch.key]: Number(e.target.value) },
                    })
                  }
                />
              </label>
            );
          })}
        </div>

        {/* E5 Practice Workshop: Decoupled Semitone Pitch Shift (±6) + Pitch-Preserving Speed (0.5x..1.5x) */}
        <div
          style={{
            padding: 11,
            borderRadius: 14,
            background: 'rgba(var(--mh-accent-rgb), 0.06)',
            border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
            display: 'flex',
            flexDirection: 'column',
            gap: 9,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--mh-accent-soft)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Music2 size={13} color="var(--mh-accent)" /> 练唱 / 扒谱升降调与变速
            </span>
            <span style={{ fontSize: 10, color: 'var(--mh-mist)' }}>
              {analysisStatus?.hasRubberband ? 'FFmpeg librubberband 保共振峰' : '轻量前端实时变调'}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5 }}>
              <span>独立升降调（±6 半音）</span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span data-testid="stem-pitch-value" style={{ color: 'var(--mh-accent)', fontWeight: 600 }}>
                  {stem.pitchSemitones > 0 ? `+${stem.pitchSemitones}` : stem.pitchSemitones} 半音
                </span>
                {stem.pitchSemitones !== 0 && (
                  <button
                    className="mh-btn mh-btn-ghost"
                    style={{ fontSize: 10, padding: '1px 6px' }}
                    onClick={() => void handlePitchChange(0)}
                  >
                    归零
                  </button>
                )}
              </div>
            </div>
            <input
              data-testid="stem-pitch-slider"
              className="mh-slider"
              type="range"
              min={-6}
              max={6}
              step={1}
              disabled={renderingPitch}
              value={stem.pitchSemitones}
              onChange={(e) => void handlePitchChange(Number(e.target.value))}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5 }}>
              <span>保调变速（不跑调）</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ color: '#fffdf8', fontVariantNumeric: 'tabular-nums' }}>
                  {(audio.playbackRate || 1).toFixed(2)}x
                </span>
                {Math.abs((audio.playbackRate || 1) - 1) > 0.01 && (
                  <button
                    type="button"
                    data-testid="stem-speed-reset-btn"
                    className="mh-btn mh-btn-gold"
                    style={{ fontSize: 10.5, padding: '2px 8px', borderRadius: 999 }}
                    onClick={() => void updateAudioSettings({ playbackRate: 1 })}
                  >
                    恢复 1.0x
                  </button>
                )}
              </div>
            </div>
            <input
              data-testid="stem-speed-slider"
              className="mh-slider"
              type="range"
              min={0.5}
              max={1.5}
              step={0.05}
              value={audio.playbackRate || 1}
              onChange={(e) => void updateAudioSettings({ playbackRate: Number(e.target.value) })}
            />
          </div>

          {/* Seamless integration with Single-Line Replay (R) and A-B Loop */}
          <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
            <button
              className="mh-btn mh-btn-ghost"
              style={{ flex: 1, fontSize: 11, padding: '5px 8px' }}
              disabled={!currentTrack}
              onClick={replayCurrentLine}
            >
              <RotateCcw size={12} /> {isAndroid ? '单句重听' : '单句重听 (R)'}
            </button>
            <button
              className={`mh-btn ${loopA !== null ? 'mh-btn-active' : 'mh-btn-ghost'}`}
              style={{ flex: 1, fontSize: 11, padding: '5px 8px' }}
              disabled={!currentTrack}
              onClick={toggleAbLoopPoint}
            >
              <Repeat size={12} /> {loopA === null ? 'A-B 复读' : loopB === null ? '设 B 点' : '关闭 A-B'}
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--mh-mist)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Sparkles size={11} color="var(--mh-accent)" /> 15ms 抗拉链平滑 · 0.95 tanh 软限幅防削波
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Sliders size={11} />
            <Disc3 size={11} />
          </span>
        </div>
      </div>
    </MeloGlass>
    </>
  );
};
