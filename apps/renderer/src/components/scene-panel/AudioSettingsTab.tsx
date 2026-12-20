// SPDX-License-Identifier: GPL-3.0-only

import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Moon, Radio, RefreshCw, Sparkles, Volume2 } from 'lucide-react';
import type { EqPresetId } from '@meloharbor/shared';
import {
  buildMasterFxFromPreset,
  DEFAULT_APP_SETTINGS,
  DEFAULT_MASTER_FX_SETTINGS,
  EQ_FREQUENCIES,
  EQ_PRESETS,
  MASTER_FX_PRESETS,
  STREAM_QUALITY_OPTIONS,
} from '@meloharbor/shared';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { MicroGuideCard } from '../MicroGuideCard';
import { TrueSyncSettingsCard } from './TrueSyncSettingsCard';
import { formatCountdown, SwitchRow } from './shared';

export const AudioSettingsTab: React.FC<{ open: boolean }> = ({ open }) => {
  const settings = usePlayerStore((s) => s.settings);
  const capabilities = usePlayerStore((s) => s.capabilities);
  const sleepTimer = usePlayerStore((s) => s.sleepTimer);
  const analysisStatus = usePlayerStore((s) => s.analysisStatus);
  const hifiStatus = usePlayerStore((s) => s.hifiStatus);
  const updateAudioSettings = usePlayerStore((s) => s.updateAudioSettings);
  const refreshAnalysisStatus = usePlayerStore((s) => s.refreshAnalysisStatus);
  const probeHiFiMpv = usePlayerStore((s) => s.probeHiFiMpv);
  const toggleHiFiMode = usePlayerStore((s) => s.toggleHiFiMode);
  const setSleepTimer = usePlayerStore((s) => s.setSleepTimer);
  const setImmersivePopoverOpen = usePlayerStore((s) => s.setImmersivePopoverOpen);
  const setAcousticLabOpen = usePlayerStore((s) => s.setAcousticLabOpen);
  const setOpen = usePlayerStore((s) => s.setScenePanelOpen);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [lastTimerMinutes, setLastTimerMinutes] = useState(30);
  const [showCustomTimer, setShowCustomTimer] = useState(false);
  const [customTimerMinutes, setCustomTimerMinutes] = useState('45');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [defaultAudioDeviceLabel, setDefaultAudioDeviceLabel] = useState('');

  const refreshAudioOutputDevices = useCallback(async (showFeedback = false) => {
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!md || typeof md.enumerateDevices !== 'function') return;
    try {
      const devs = await md.enumerateDevices();
      const defaultEntry = devs.find((d) => d.kind === 'audiooutput' && d.deviceId === 'default');
      const cleanedDefaultLabel = (defaultEntry?.label || '')
        .replace(/^Default\s*-\s*/i, '')
        .replace(/^默认\s*-\s*/i, '')
        .trim();
      setDefaultAudioDeviceLabel(cleanedDefaultLabel);
      const seen = new Set<string>();
      const cleaned = devs.filter((d) => {
        if (d.kind !== 'audiooutput') return false;
        if (!d.deviceId || d.deviceId === 'default' || d.deviceId === 'communications') return false;
        if (seen.has(d.deviceId)) return false;
        seen.add(d.deviceId);
        return true;
      });
      setAudioDevices(cleaned);
      if (showFeedback) {
        pushToast(`已刷新音频输出接口（共检测到 ${cleaned.length} 个可用输出设备）`, 'info');
      }
    } catch {
      // ignore permission/enumeration errors
    }
  }, [pushToast]);

  useEffect(() => {
    if (!open) return;
    void refreshAudioOutputDevices(false);
    void refreshAnalysisStatus();
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    const onDeviceChange = () => {
      void refreshAudioOutputDevices(false);
    };
    md?.addEventListener?.('devicechange', onDeviceChange);
    return () => {
      md?.removeEventListener?.('devicechange', onDeviceChange);
    };
  }, [open, refreshAnalysisStatus, refreshAudioOutputDevices]);

  useEffect(() => {
    if (!open || !sleepTimer.active) return;
    setNowTick(Date.now());
    const tick = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [open, sleepTimer.active, sleepTimer.endsAtMs]);

  const { audio } = settings;

  return (
            <>
              <div
                data-testid="scene-panel-master-fx-card"
                style={{
                  padding: 12,
                  borderRadius: 14,
                  background:
                    'linear-gradient(145deg, rgba(230, 195, 122, 0.1), rgba(255, 255, 255, 0.03))',
                  border: '1px solid rgba(var(--mh-accent-rgb), 0.3)',
                  marginBottom: 18,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 9 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Sparkles size={14} color="var(--mh-accent)" />
                    <span style={{ fontSize: 13, fontWeight: 600 }}>Aurune SoundCraft · 大师音效</span>
                    {audio.masterFx?.preset === 'custom' && (
                      <span
                        style={{
                          fontSize: 10,
                          padding: '1px 6px',
                          borderRadius: 999,
                          background: 'rgba(var(--mh-accent-rgb), 0.2)',
                          color: '#f6d992',
                        }}
                      >
                        精调中
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      data-testid="scene-panel-open-acoustic-lab-btn"
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 11, padding: '4px 10px' }}
                      onClick={() => {
                        setOpen(false);
                        setAcousticLabOpen(true);
                      }}
                    >
                      打开声学实验室 →
                    </button>
                    <button
                      type="button"
                      data-testid="scene-panel-open-soundcraft-btn"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 11, padding: '4px 10px' }}
                      onClick={() => {
                        setOpen(false);
                        setImmersivePopoverOpen(true);
                      }}
                    >
                      精调 &amp; 脉冲 →
                    </button>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
                  {MASTER_FX_PRESETS.map((p) => {
                    const curFx = { ...DEFAULT_MASTER_FX_SETTINGS, ...(audio.masterFx ?? {}) };
                    const active = curFx.preset === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        data-testid={`scene-master-fx-${p.id}`}
                        className={`mh-btn mh-btn-ghost ${active ? 'mh-btn-active' : ''}`}
                        style={{
                          flexDirection: 'column',
                          alignItems: 'flex-start',
                          gap: 2,
                          padding: '7px 8px',
                          fontSize: 11.5,
                        }}
                        onClick={() =>
                          void updateAudioSettings({
                            masterFx: buildMasterFxFromPreset(p.id, curFx),
                          })
                        }
                      >
                        <span style={{ fontWeight: 600 }}>{p.name}</span>
                        <span style={{ fontSize: 9.5, opacity: 0.68 }}>{p.badge}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mh-scene-group-title">在线播放音质</div>
                <div className="mh-scene-group-desc">默认优先请求平台最高音质（Hi-Res / 母带 / 无损），无对应权益时自动平滑降级</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
                  {STREAM_QUALITY_OPTIONS.map((q) => {
                    const active = (audio.streamQuality || 'max') === q.id;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        data-testid={`stream-quality-${q.id}`}
                        className={`mh-btn ${active ? 'mh-btn-active' : ''}`}
                        style={{
                          position: 'relative',
                          flexDirection: 'column',
                          alignItems: 'flex-start',
                          gap: 3,
                          padding: '10px 12px',
                          background: active
                            ? 'linear-gradient(135deg, rgba(var(--mh-accent-rgb), 0.28), rgba(var(--mh-accent-rgb), 0.12))'
                            : 'rgba(255, 255, 255, 0.035)',
                          border: active
                            ? '1.5px solid var(--mh-accent)'
                            : '1px solid rgba(255, 255, 255, 0.10)',
                          boxShadow: active
                            ? '0 0 0 1px rgba(var(--mh-accent-rgb), 0.35), 0 8px 20px rgba(0, 0, 0, 0.35)'
                            : 'none',
                        }}
                        onClick={() => {
                          void updateAudioSettings({ streamQuality: q.id });
                          pushToast(`在线播放音质已切换为「${q.label}」（下首或重新播放生效）`, 'info');
                        }}
                      >
                        <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                          <span style={{ fontSize: 12.5, fontWeight: active ? 700 : 600, color: active ? '#fffdf8' : 'rgba(244, 240, 232, 0.86)' }}>
                            {q.label}
                          </span>
                          {active && (
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                padding: '1px 7px',
                                borderRadius: 999,
                                background: 'var(--mh-accent)',
                                color: '#14110b',
                                letterSpacing: '0.02em',
                              }}
                            >
                              ✓ 当前
                            </span>
                          )}
                        </div>
                        <span style={{ fontSize: 10.5, opacity: active ? 0.92 : 0.68, color: active ? '#f6e7c6' : undefined }}>{q.desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>均衡器</span>
                  <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={audio.eqEnabled}
                      onChange={(e) => void updateAudioSettings({ eqEnabled: e.target.checked })}
                    />
                    启用 EQ
                  </label>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
                  <select
                    className="mh-eq-select"
                    value={audio.eqPreset}
                    onChange={(e) => {
                      const key = e.target.value as EqPresetId;
                      if (key === 'custom') {
                        void updateAudioSettings({ eqEnabled: true, eqPreset: 'custom' });
                        return;
                      }
                      void updateAudioSettings({
                        eqEnabled: true,
                        eqPreset: key,
                        eqBands: [...EQ_PRESETS[key as Exclude<EqPresetId, 'custom'>].bands],
                      });
                    }}
                  >
                    <option value="custom">自定义</option>
                    {(Object.keys(EQ_PRESETS) as Array<Exclude<EqPresetId, 'custom'>>).map((key) => (
                      <option key={key} value={key}>
                        {EQ_PRESETS[key].label}
                      </option>
                    ))}
                  </select>
                  <button
                    className="mh-btn mh-btn-ghost"
                    style={{ fontSize: 12, padding: '8px 18px' }}
                    onClick={() =>
                      void updateAudioSettings({
                        eqEnabled: true,
                        eqPreset: 'custom',
                        eqBands: EQ_FREQUENCIES.map(() => 0),
                      })
                    }
                  >
                    重置
                  </button>
                </div>

                <div style={{ display: 'flex', gap: 16, opacity: audio.eqEnabled ? 1 : 0.45 }}>
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      height: 150,
                      paddingBottom: 26,
                      fontSize: 11,
                      color: 'rgba(240, 234, 224, 0.45)',
                      textAlign: 'right',
                      flexShrink: 0,
                    }}
                  >
                    <span>+12dB</span>
                    <span>0dB</span>
                    <span>-12dB</span>
                  </div>

                  <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(10, 1fr)', gap: 4 }}>
                    {EQ_FREQUENCIES.map((freq, idx) => (
                      <div key={freq} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 9 }}>
                        <input
                          className="mh-eq-slider"
                          type="range"
                          min={-12}
                          max={12}
                          step={0.5}
                          value={audio.eqBands[idx] ?? 0}
                          onChange={(e) => {
                            const next = [...audio.eqBands];
                            next[idx] = Number(e.target.value);
                            void updateAudioSettings({ eqEnabled: true, eqPreset: 'custom', eqBands: next });
                          }}
                          title={`${freq >= 1000 ? `${freq / 1000}k` : freq}Hz · ${(audio.eqBands[idx] ?? 0).toFixed(1)}dB`}
                        />
                        <span style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>
                          {freq >= 1000 ? `${freq / 1000}k` : freq}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div style={{ marginTop: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div style={{ fontSize: 12, color: 'var(--mh-mist)' }}>增强音效</div>
                  <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>低音</span>
                      <span>
                        {(audio.eqBands[0] ?? 0) > 0 ? '+' : ''}
                        {(audio.eqBands[0] ?? 0).toFixed(1)} dB
                      </span>
                    </span>
                    <input
                      className="mh-slider"
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={audio.eqBands[0] ?? 0}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        const next = [...audio.eqBands];
                        next[0] = v;
                        next[1] = v;
                        void updateAudioSettings({ eqEnabled: true, eqPreset: 'custom', eqBands: next });
                      }}
                    />
                  </label>
                  <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>高音</span>
                      <span>
                        {(audio.eqBands[9] ?? 0) > 0 ? '+' : ''}
                        {(audio.eqBands[9] ?? 0).toFixed(1)} dB
                      </span>
                    </span>
                    <input
                      className="mh-slider"
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={audio.eqBands[9] ?? 0}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        const next = [...audio.eqBands];
                        next[8] = v;
                        next[9] = v;
                        void updateAudioSettings({ eqEnabled: true, eqPreset: 'custom', eqBands: next });
                      }}
                    />
                  </label>
                </div>
              </div>

              <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>播放倍速</span>
                  <span>{audio.playbackRate.toFixed(2)}x</span>
                </span>
                <input
                  className="mh-slider"
                  type="range"
                  min={0.5}
                  max={1.75}
                  step={0.05}
                  value={audio.playbackRate}
                  onChange={(e) => void updateAudioSettings({ playbackRate: Number(e.target.value) })}
                />
              </label>

              <div
                data-testid="audio-output-device-card"
                style={{
                  padding: '12px 14px',
                  borderRadius: 14,
                  background: 'rgba(255, 255, 255, 0.045)',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    marginBottom: 6,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#f5f5f7', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Volume2 size={13} color="var(--mh-accent)" />
                      音频输出接口
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--mh-mist)', marginTop: 2 }}>
                      默认跟随系统当前音频输出，也可手动指定声卡 / 耳机 / USB DAC 热切换
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="refresh-audio-devices-btn"
                    className="mh-btn mh-btn-ghost"
                    style={{ fontSize: 11, padding: '4px 9px', flexShrink: 0 }}
                    onClick={() => void refreshAudioOutputDevices(true)}
                  >
                    刷新设备
                  </button>
                </div>
                {(() => {
                  const activeSinkId = audio.outputDeviceId || 'default';
                  const selectedExists =
                    activeSinkId === 'default' || audioDevices.some((d) => d.deviceId === activeSinkId);
                  return (
                    <select
                      data-testid="audio-output-device-select"
                      value={activeSinkId}
                      onChange={(e) => {
                        const nextId = e.target.value || 'default';
                        void updateAudioSettings({ outputDeviceId: nextId });
                        const matched = audioDevices.find((d) => d.deviceId === nextId);
                        const label =
                          nextId === 'default'
                            ? '跟随系统默认'
                            : nextId === 'communications'
                              ? matched?.label || '系统通信默认设备'
                              : matched?.label || `音频接口 (${nextId.slice(0, 8)})`;
                        pushToast(`已切换音频输出接口：${label}`, 'success');
                      }}
                      style={{
                        width: '100%',
                        padding: '8px 10px',
                        borderRadius: 10,
                        background: 'rgba(18, 18, 22, 0.86)',
                        color: '#f5f5f7',
                        border: '1px solid rgba(255, 255, 255, 0.16)',
                        fontSize: 12.5,
                      }}
                    >
                      <option value="default">
                        {defaultAudioDeviceLabel
                          ? `跟随系统默认（当前：${defaultAudioDeviceLabel}）`
                          : '跟随系统默认（自动切换）'}
                      </option>
                      {!selectedExists && (
                        <option value={activeSinkId}>
                          已选接口（当前离线 · 自动回退系统默认）
                        </option>
                      )}
                      {audioDevices.map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.deviceId === 'communications'
                            ? d.label || '系统通信默认设备'
                            : d.label || `音频接口 (${d.deviceId.slice(0, 8)})`}
                        </option>
                      ))}
                    </select>
                  );
                })()}
              </div>

              <div>
                <div className="mh-scene-group-title">定时关闭</div>

                <div
                  style={{
                    borderRadius: 18,
                    background: 'rgba(255, 255, 255, 0.055)',
                    border: '1px solid rgba(255, 255, 255, 0.07)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '16px 20px',
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: '#f7f4ee' }}>
                      上次定时
                      <Moon size={15} color="var(--mh-accent-soft)" />
                      <span style={{ fontVariantNumeric: 'tabular-nums', letterSpacing: '0.02em' }}>
                        {sleepTimer.active && sleepTimer.endsAtMs
                          ? formatCountdown(Math.max(0, sleepTimer.endsAtMs - nowTick))
                          : `${String(lastTimerMinutes).padStart(2, '0')}:00`}
                      </span>
                    </span>
                    <button
                      className={`mh-switch ${sleepTimer.active && sleepTimer.mode === 'minutes' ? 'is-on' : ''}`}
                      aria-label="定时关闭开关"
                      onClick={() =>
                        void setSleepTimer(
                          sleepTimer.active && sleepTimer.mode === 'minutes' ? 'off' : 'minutes',
                          lastTimerMinutes
                        )
                      }
                    />
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(6, 1fr)',
                      gap: 10,
                      padding: '4px 20px 18px',
                    }}
                  >
                    {[10, 20, 30, 45, 60, 90].map((m) => (
                      <button
                        key={m}
                        className="mh-timer-circle"
                        onClick={() => {
                          setLastTimerMinutes(m);
                          void setSleepTimer('minutes', m);
                        }}
                      >
                        {m}
                      </button>
                    ))}
                  </div>

                  <div style={{ height: 1, background: 'rgba(255, 255, 255, 0.08)' }} />

                  <button
                    style={{
                      width: '100%',
                      padding: '15px 20px',
                      border: 0,
                      background: 'transparent',
                      color: 'rgba(247, 244, 238, 0.86)',
                      fontSize: 14,
                      cursor: 'pointer',
                      textAlign: 'center',
                    }}
                    onClick={() => setShowCustomTimer((v) => !v)}
                  >
                    自定义
                  </button>

                  {showCustomTimer && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 20px 18px' }}>
                      <input
                        type="number"
                        min={1}
                        max={480}
                        value={customTimerMinutes}
                        onChange={(e) => setCustomTimerMinutes(e.target.value)}
                        style={{
                          flex: 1,
                          padding: '9px 12px',
                          borderRadius: 10,
                          border: '1px solid rgba(255,255,255,0.16)',
                          background: 'rgba(0,0,0,0.35)',
                          color: '#f5f5f7',
                          fontSize: 13,
                        }}
                      />
                      <span style={{ fontSize: 12.5, color: 'var(--mh-mist)' }}>分钟</span>
                      <button
                        className="mh-btn mh-btn-gold"
                        style={{ fontSize: 12, padding: '8px 16px' }}
                        onClick={() => {
                          const m = Math.max(1, Math.min(480, Math.round(Number(customTimerMinutes) || 0)));
                          setLastTimerMinutes(m);
                          void setSleepTimer('minutes', m);
                          setShowCustomTimer(false);
                        }}
                      >
                        开始
                      </button>
                    </div>
                  )}
                </div>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    marginTop: 16,
                    fontSize: 12.5,
                    color: 'rgba(247, 244, 238, 0.72)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={sleepTimer.active && sleepTimer.mode === 'end_of_track'}
                    onChange={(e) => void setSleepTimer(e.target.checked ? 'end_of_track' : 'off')}
                  />
                  播完整首歌再停止播放
                </label>
              </div>

              <div>
                <div className="mh-scene-group-title">高级播放引擎</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12.5 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={audio.gaplessEnabled}
                      onChange={(e) => void updateAudioSettings({ gaplessEnabled: e.target.checked })}
                    />
                    现场专辑 Gapless 0ms 真无缝衔接
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={audio.replayGainEnabled}
                      onChange={(e) => void updateAudioSettings({ replayGainEnabled: e.target.checked })}
                    />
                    EBU R128 跨平台响度标准化（目标 {audio.targetLufs} LUFS）
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer' }}>
                    <input
                      data-testid="toggle-automix-v2"
                      type="checkbox"
                      checked={audio.autoMixEnabled}
                      onChange={(e) => void updateAudioSettings({ autoMixEnabled: e.target.checked })}
                    />
                    AutoMix 2.0 真节拍智能过渡（Bass Swap / 踩点切 / 余韵托举）
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={audio.crossfadeEnabled}
                      onChange={(e) => void updateAudioSettings({ crossfadeEnabled: e.target.checked })}
                    />
                    非专辑队列平滑 Crossfade（{audio.crossfadeSec.toFixed(1)}s）
                  </label>
                  {(audio.crossfadeEnabled || audio.autoMixEnabled) && (
                    <input
                      className="mh-slider"
                      type="range"
                      min={1}
                      max={10}
                      step={0.5}
                      value={audio.crossfadeSec}
                      onChange={(e) => void updateAudioSettings({ crossfadeSec: Number(e.target.value) })}
                    />
                  )}
                </div>
              </div>

              {/* True-Sync v2.2 Syllable Sync Status, ±25ms Trim, Calibrator & On-Demand AI CTC Model */}
              <TrueSyncSettingsCard />

              {/* Sprint 2 (T2.1): Local FFmpeg & Optional ONNX Models Runtime Card (Desktop only) */}
              {capabilities.supportsFfmpegExport && (
              <div
                data-testid="analysis-runtime-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>端侧音频分析与可选 ONNX 模型</span>
                  <span style={{ fontSize: 10.5, color: 'var(--mh-accent-soft)' }}>
                    RSS {analysisStatus?.rssMb ?? 0} MB
                  </span>
                </div>
                <div
                  style={{
                    padding: '7px 9px',
                    borderRadius: 10,
                    background: 'rgba(255,255,255,0.04)',
                    border: '1px solid rgba(255,255,255,0.1)',
                    fontSize: 11,
                    color: 'var(--mh-mist)',
                    lineHeight: 1.5,
                  }}
                >
                  <div>
                    本机 FFmpeg：
                    {analysisStatus?.ffmpegPath ? (
                      <span style={{ color: '#9ee8be' }}>
                        已就绪 ({analysisStatus.ffmpegVersion || 'OK'}
                        {analysisStatus.hasRubberband ? ' · librubberband 保速变调可用' : ''})
                      </span>
                    ) : (
                      <span>未探测到外部 FFmpeg（默认内置纯 TS + WebAudio 兜底）</span>
                    )}
                  </div>
                  <div style={{ fontSize: 10, opacity: 0.72 }}>
                    零打包合规隔离：仅运行时外部进程调用，绝不内置捆绑二进制
                  </div>
                </div>
                {analysisStatus?.models && analysisStatus.models.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {analysisStatus.models.map((m) => (
                      <div
                        key={m.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '6px 9px',
                          borderRadius: 9,
                          background: 'rgba(255,255,255,0.04)',
                          border: '1px solid rgba(255,255,255,0.08)',
                          fontSize: 11,
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ color: '#fff', fontWeight: 500 }}>{m.name}</div>
                          <div style={{ fontSize: 10, color: 'var(--mh-mist)' }}>
                            {m.installed ? `已安装校验 (${m.sizeMb} MB)` : '可选导入 · 默认零模型开箱可用'}
                          </div>
                        </div>
                        {m.installed ? (
                          <button
                            className="mh-btn"
                            style={{ fontSize: 10.5, padding: '3px 8px', color: '#ff9fa8' }}
                            onClick={async () => {
                              const st = await window.meloharbor.analysisRemoveModel(m.id);
                              usePlayerStore.setState({ analysisStatus: st });
                              pushToast(`已清理可选模型 ${m.name}`, 'info');
                            }}
                          >
                            清理
                          </button>
                        ) : (
                          <button
                            className="mh-btn"
                            style={{ fontSize: 10.5, padding: '3px 8px' }}
                            onClick={async () => {
                              const r = await window.meloharbor.analysisVerifyOrInstallModel(m.id);
                              usePlayerStore.setState({ analysisStatus: r.status });
                              pushToast(r.message, r.ok ? 'success' : 'info');
                            }}
                          >
                            导入校验
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              )}

              {/* Sprint 2 (T2.4): Optional External MPV WASAPI Exclusive Hi-Fi Mode (Desktop only) */}
              {capabilities.supportsHiFiMpv && (
              <div
                data-testid="hifi-wasapi-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                    {capabilities.isMac
                      ? 'Hi-Fi CoreAudio 独占直通 (可选外部 MPV)'
                      : 'Hi-Fi WASAPI 独占直通 (可选外部 MPV)'}
                  </span>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    {capabilities.isMac && (
                      <button
                        type="button"
                        className="mh-btn mh-btn-ghost"
                        style={{ fontSize: 10.5, padding: '3px 8px' }}
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText('brew install ffmpeg mpv');
                            pushToast('已复制安装命令：brew install ffmpeg mpv', 'success');
                          } catch {
                            pushToast('请在终端运行：brew install ffmpeg mpv', 'info');
                          }
                        }}
                        title="复制 Homebrew 一键安装命令（Aurune 零捆绑外部二进制）"
                      >
                        <Copy size={11} /> 复制 brew 命令
                      </button>
                    )}
                    {window.meloharbor.pickExternalBinary && (
                      <button
                        type="button"
                        className="mh-btn mh-btn-ghost"
                        style={{ fontSize: 10.5, padding: '3px 8px' }}
                        onClick={async () => {
                          try {
                            const picked = await window.meloharbor.pickExternalBinary?.('mpv');
                            if (picked) {
                              const st = await probeHiFiMpv();
                              pushToast(
                                st.available ? `已验证并载入 MPV (${st.mpvVersion || 'OK'})` : '未检测到有效 mpv 可执行文件',
                                st.available ? 'success' : 'warn'
                              );
                            }
                          } catch (err) {
                            pushToast(err instanceof Error ? err.message : '选择 mpv 失败', 'warn');
                          }
                        }}
                      >
                        指定路径
                      </button>
                    )}
                    <button
                      data-testid="btn-probe-mpv"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 10.5, padding: '3px 8px' }}
                      onClick={async () => {
                        const st = await probeHiFiMpv();
                        pushToast(
                          st.available
                            ? `已探测到外部 MPV (${st.mpvVersion || 'OK'})`
                            : st.lastError || (capabilities.isMac ? '未探测到本机 mpv' : '未探测到 mpv.exe'),
                          st.available ? 'success' : 'info'
                        );
                      }}
                    >
                      探测本机 MPV
                    </button>
                  </div>
                </div>
                <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    data-testid="toggle-hifi-wasapi"
                    type="checkbox"
                    checked={Boolean((audio.hifi ?? DEFAULT_APP_SETTINGS.audio.hifi!).enabled)}
                    onChange={(e) => void toggleHiFiMode(e.target.checked)}
                  />
                  {capabilities.isMac
                    ? '启用 CoreAudio 独占直通（Hog Mode · 自动匹配 DAC 物理采样率）'
                    : '启用 WASAPI Exclusive 位精确直通（绕过系统混音器）'}
                </label>
                <div style={{ fontSize: 10.5, color: 'var(--mh-mist)', lineHeight: 1.45 }}>
                  状态：
                  {hifiStatus?.available
                    ? `已就绪 (${hifiStatus.mpvVersion || 'mpv'})`
                    : capabilities.isMac
                      ? '未检测到本机 mpv（可在终端运行 brew install ffmpeg mpv；默认使用内置 WebAudio 引擎）'
                      : '未检测到本机 mpv.exe（默认使用内置 WebAudio 引擎）'}
                  。提示：开启独占直通时，WebAudio 10 段 EQ、分轨人声分离与港湾声景混响将自动旁路以保证母带原样输出。
                </div>
              </div>
              )}
            </>
  );
};
