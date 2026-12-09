// SPDX-License-Identifier: GPL-3.0-only

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Check, RotateCcw } from 'lucide-react';
import { usePlayerStore } from '../stores/usePlayerStore';

const BEAT_INTERVAL_MS = 600;
const REQUIRED_TAPS = 4;

/**
 * Lightweight 4-Tap Audio-Visual Latency Calibrator:
 * Plays 4 steady 600ms WebAudio metronome ticks and measures the user's tap phase offset
 * (trimmed median) to calibrate Bluetooth / HDMI / DAC ear-time latency per output device.
 */
export const AudioLatencyCalibrator: React.FC = () => {
  const audioSettings = usePlayerStore((s) => s.settings.audio);
  const getActiveOutputDeviceKey = usePlayerStore((s) => s.getActiveOutputDeviceKey);
  const saveCalibratedDeviceLatencyMs = usePlayerStore((s) => s.saveCalibratedDeviceLatencyMs);

  const [calibrating, setCalibrating] = useState(false);
  const [pulseOn, setPulseOn] = useState(false);
  const [tapOffsets, setTapOffsets] = useState<number[]>([]);
  const [resultMs, setResultMs] = useState<number | null>(null);

  const ctxRef = useRef<AudioContext | null>(null);
  const timerRef = useRef<number | null>(null);
  const beatTimesRef = useRef<number[]>([]);

  const deviceKey = getActiveOutputDeviceKey();
  const rememberedTrimMs =
    (audioSettings.deviceLatencyMap && typeof audioSettings.deviceLatencyMap[deviceKey] === 'number'
      ? audioSettings.deviceLatencyMap[deviceKey]
      : audioSettings.outputLatencyTrimMs) ?? 0;

  const stopSession = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (ctxRef.current) {
      void ctxRef.current.close().catch(() => {});
      ctxRef.current = null;
    }
    setCalibrating(false);
    setPulseOn(false);
  }, []);

  useEffect(() => () => stopSession(), [stopSession]);

  const playClick = useCallback((ctx: AudioContext) => {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.045);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  }, []);

  const startCalibration = useCallback(() => {
    stopSession();
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    ctxRef.current = ctx;
    beatTimesRef.current = [];
    setTapOffsets([]);
    setResultMs(null);
    setCalibrating(true);

    const triggerBeat = () => {
      const nowPerf = performance.now();
      beatTimesRef.current.push(nowPerf);
      if (beatTimesRef.current.length > 16) beatTimesRef.current.shift();
      playClick(ctx);
      setPulseOn(true);
      window.setTimeout(() => setPulseOn(false), 110);
    };

    triggerBeat();
    timerRef.current = window.setInterval(triggerBeat, BEAT_INTERVAL_MS);
  }, [playClick, stopSession]);

  const recordTap = useCallback(() => {
    if (!calibrating) return;
    const beats = beatTimesRef.current;
    if (beats.length === 0) return;

    const tapPerf = performance.now();
    // Signed distance to nearest scheduled beat in [-300ms, +300ms]
    let nearestDelta = 0;
    let bestAbs = Infinity;
    for (let i = beats.length - 1; i >= Math.max(0, beats.length - 4); i--) {
      const d = tapPerf - beats[i];
      if (Math.abs(d) < bestAbs) {
        bestAbs = Math.abs(d);
        nearestDelta = d;
      }
    }
    const clamped = Math.max(-250, Math.min(450, Math.round(nearestDelta)));
    setTapOffsets((prev) => {
      const next = [...prev, clamped];
      if (next.length >= REQUIRED_TAPS) {
        const sorted = [...next].sort((a, b) => a - b);
        // Trimmed mean of inner two samples for 4 taps
        const median = Math.round((sorted[1] + sorted[2]) / 2);
        setResultMs(median);
        stopSession();
        void saveCalibratedDeviceLatencyMs(median);
      }
      return next;
    });
  }, [calibrating, saveCalibratedDeviceLatencyMs, stopSession]);

  useEffect(() => {
    if (!calibrating) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.code === 'Space' || ev.key === 'Enter') {
        ev.preventDefault();
        ev.stopPropagation();
        recordTap();
      } else if (ev.key === 'Escape') {
        stopSession();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [calibrating, recordTap, stopSession]);

  return (
    <div
      data-testid="stage-latency-calibrator"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        padding: '8px 10px',
        borderRadius: 12,
        background: 'rgba(255, 255, 255, 0.05)',
        border: '1px solid rgba(255, 255, 255, 0.10)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'rgba(255,252,244,0.88)' }}>
          <Activity size={13} color="var(--mh-accent)" />
          设备声画校准
        </span>
        <span
          style={{
            fontSize: 11,
            color: rememberedTrimMs !== 0 ? 'var(--mh-accent-soft)' : 'var(--mh-mist)',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {rememberedTrimMs >= 0 ? `+${rememberedTrimMs}ms` : `${rememberedTrimMs}ms`}
        </span>
      </div>

      {!calibrating ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            data-testid="stage-calibrator-start"
            className="mh-btn"
            style={{ flex: 1, fontSize: 11.5, padding: '5px 8px', justifyContent: 'center' }}
            onClick={startCalibration}
          >
            4 次击拍一键校准
          </button>
          {rememberedTrimMs !== 0 && (
            <button
              type="button"
              className="mh-btn mh-btn-ghost"
              style={{ padding: '5px 7px', fontSize: 11 }}
              onClick={() => void saveCalibratedDeviceLatencyMs(0)}
              title="重置当前输出设备延迟校准为 0ms"
            >
              <RotateCcw size={11} />
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <button
            type="button"
            data-testid="stage-calibrator-tap"
            className="mh-btn mh-btn-active"
            style={{
              width: '100%',
              padding: '8px 10px',
              fontSize: 12,
              justifyContent: 'center',
              boxShadow: pulseOn ? '0 0 18px var(--mh-accent)' : 'none',
              transform: pulseOn ? 'scale(1.02)' : 'scale(1)',
              transition: 'transform 70ms ease, box-shadow 70ms ease',
            }}
            onClick={recordTap}
          >
            听节拍点击 / 按空格 ({tapOffsets.length}/{REQUIRED_TAPS})
          </button>
          <button
            type="button"
            className="mh-btn mh-btn-ghost"
            style={{ fontSize: 11, padding: '3px 8px', justifyContent: 'center' }}
            onClick={stopSession}
          >
            取消校准
          </button>
        </div>
      )}

      {resultMs !== null && !calibrating && (
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--mh-accent-soft)' }}>
          <Check size={12} /> 已生效：{resultMs >= 0 ? `+${resultMs}ms` : `${resultMs}ms`}
        </div>
      )}
    </div>
  );
};
