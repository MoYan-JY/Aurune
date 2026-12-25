// SPDX-License-Identifier: GPL-3.0-only

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Check, Minus, Plus, RotateCcw } from 'lucide-react';
import { usePlayerStore } from '../stores/usePlayerStore';
import { RangeSlider } from '../components/RangeSlider';

const REQUIRED_TAPS = 4;
const MIN_TRIM_MS = -250;
const MAX_TRIM_MS = 450;

function clampTrimMs(ms: number): number {
  return Math.max(MIN_TRIM_MS, Math.min(MAX_TRIM_MS, Math.round(ms)));
}

/**
 * True-Sync v2.2 Same-Chain Audio-Visual Latency Calibrator:
 * - Plays a looped 120 BPM (500ms) in-memory PCM WAV woodblock through the EXACT SAME
 *   `<audio> -> MediaElementAudioSourceNode -> DSP -> setSinkId (Bluetooth/HDMI/DAC)` chain as music!
 * - Renders a 60/120Hz glowing orb sweeping across a center target line locked to acoustic ear-time.
 * - Supports BOTH live visual alignment (±10ms slider/step buttons while watching orb hit the line)
 *   AND predictive steady-beat 4-tap phase measurement (eliminating 200ms reaction-time bias).
 * - Automatically persists calibrated trim per active output device in `deviceLatencyMap`.
 */
export const AudioLatencyCalibrator: React.FC = () => {
  const audioSettings = usePlayerStore((s) => s.settings.audio);
  const getActiveOutputDeviceKey = usePlayerStore((s) => s.getActiveOutputDeviceKey);
  const saveCalibratedDeviceLatencyMs = usePlayerStore((s) => s.saveCalibratedDeviceLatencyMs);
  const startCalibrationBeat = usePlayerStore((s) => s.startCalibrationBeat);
  const stopCalibrationBeat = usePlayerStore((s) => s.stopCalibrationBeat);

  const [calibrating, setCalibrating] = useState(false);
  const [beatPhase01, setBeatPhase01] = useState(0.5);
  const [hitFlash, setHitFlash] = useState(false);
  const [tapDeltas, setTapDeltas] = useState<number[]>([]);
  const [resultMs, setResultMs] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sessionRef = useRef<{
    beatPeriodMs: number;
    getPhaseMs: () => number;
    startedAtMs: number;
  } | null>(null);
  const rafRef = useRef<number | null>(null);
  const liveTrimRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const startSeqRef = useRef<number>(0);

  const deviceKey = getActiveOutputDeviceKey();
  const rememberedTrimMs =
    (audioSettings.deviceLatencyMap && typeof audioSettings.deviceLatencyMap[deviceKey] === 'number'
      ? audioSettings.deviceLatencyMap[deviceKey]
      : audioSettings.outputLatencyTrimMs) ?? 0;

  liveTrimRef.current = rememberedTrimMs;

  const stopSession = useCallback(() => {
    startSeqRef.current += 1;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    sessionRef.current = null;
    stopCalibrationBeat();
    if (mountedRef.current) {
      setCalibrating(false);
      setHitFlash(false);
      setBeatPhase01(0.5);
    }
  }, [stopCalibrationBeat]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopSession();
    };
  }, [stopSession]);

  const applyTrimMs = useCallback(
    (nextMs: number) => {
      const clamped = clampTrimMs(nextMs);
      liveTrimRef.current = clamped;
      setResultMs(clamped);
      void saveCalibratedDeviceLatencyMs(clamped);
    },
    [saveCalibratedDeviceLatencyMs]
  );

  const startCalibration = useCallback(async () => {
    stopSession();
    const mySeq = ++startSeqRef.current;
    setErrorMsg(null);
    setTapDeltas([]);
    setResultMs(null);

    const handle = await startCalibrationBeat();
    // Guard against unmount or cancellation while `startCalibrationBeat()` was awaiting
    if (!mountedRef.current || mySeq !== startSeqRef.current) {
      if (handle?.ok) stopCalibrationBeat();
      return;
    }
    if (!handle || !handle.ok) {
      setErrorMsg('无法启动主音频链节拍，请检查音频输出设备');
      return;
    }

    sessionRef.current = {
      beatPeriodMs: handle.beatPeriodMs || 500,
      getPhaseMs: handle.getPhaseMs,
      startedAtMs: performance.now(),
    };
    setCalibrating(true);

    const loop = () => {
      if (!mountedRef.current || mySeq !== startSeqRef.current) return;
      const sess = sessionRef.current;
      if (!sess) return;
      const period = Math.max(200, sess.beatPeriodMs);
      const phaseMs = sess.getPhaseMs();
      // Map beat hit (phaseMs = 0 or period) to EXACT center (x = 0.5) of the visual bar:
      // signedMs in [-period/2, +period/2), normalized to [0, 1) where 0.5 = exact acoustic click!
      const signedMs = phaseMs > period * 0.5 ? phaseMs - period : phaseMs;
      const pos01 = 0.5 + signedMs / period;
      setBeatPhase01(pos01);
      setHitFlash(Math.abs(signedMs) < 38);
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
  }, [startCalibrationBeat, stopCalibrationBeat, stopSession]);

  const recordTap = useCallback(() => {
    const sess = sessionRef.current;
    if (!calibrating || !sess) return;
    // Allow 1 brief warmup beat (500ms) so the user entrains to the steady 120 BPM groove
    if (performance.now() - sess.startedAtMs < 420) return;

    const period = Math.max(200, sess.beatPeriodMs);
    const phaseMs = sess.getPhaseMs();
    // Circular signed error in [-period/2, +period/2]:
    // Positive signedErrMs means user heard the beat AFTER our modeled ear-time -> real device latency is HIGHER!
    const signedErrMs = phaseMs > period * 0.5 ? phaseMs - period : phaseMs;
    const clampedErr = Math.max(-240, Math.min(240, Math.round(signedErrMs)));

    setTapDeltas((prev) => {
      const next = [...prev, clampedErr];
      if (next.length >= REQUIRED_TAPS) {
        const sorted = [...next].sort((a, b) => a - b);
        const trimmedMedianDelta = Math.round((sorted[1] + sorted[2]) / 2);
        const calibrated = clampTrimMs(liveTrimRef.current + trimmedMedianDelta);
        applyTrimMs(calibrated);
        stopSession();
      }
      return next;
    });
  }, [applyTrimMs, calibrating, stopSession]);

  useEffect(() => {
    if (!calibrating) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.code === 'Space' || ev.key === 'Enter') {
        ev.preventDefault();
        ev.stopPropagation();
        recordTap();
      } else if (ev.key === 'ArrowLeft') {
        ev.preventDefault();
        ev.stopPropagation();
        applyTrimMs(liveTrimRef.current - 10);
      } else if (ev.key === 'ArrowRight') {
        ev.preventDefault();
        ev.stopPropagation();
        applyTrimMs(liveTrimRef.current + 10);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        stopSession();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [applyTrimMs, calibrating, recordTap, stopSession]);

  const shortDeviceLabel =
    deviceKey && deviceKey !== 'default'
      ? deviceKey.length > 20
        ? `${deviceKey.slice(0, 18)}…`
        : deviceKey
      : '系统默认设备';

  return (
    <div
      data-testid="stage-latency-calibrator"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 7,
        padding: '9px 10px',
        borderRadius: 12,
        background: 'rgba(255, 255, 255, 0.05)',
        border: '1px solid rgba(255, 255, 255, 0.10)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'rgba(255,252,244,0.88)' }}>
          <Activity size={13} color="var(--mh-accent)" />
          主链同源声画校准
        </span>
        <span
          style={{
            fontSize: 11,
            color: rememberedTrimMs !== 0 ? 'var(--mh-accent-soft)' : 'var(--mh-mist)',
            fontVariantNumeric: 'tabular-nums',
          }}
          title={`已按输出设备独立记忆：${deviceKey}`}
        >
          {rememberedTrimMs >= 0 ? `+${rememberedTrimMs}ms` : `${rememberedTrimMs}ms`}
        </span>
      </div>

      <div style={{ fontSize: 10.5, color: 'var(--mh-mist)', display: 'flex', justifyContent: 'space-between', gap: 6 }}>
        <span>设备：{shortDeviceLabel}</span>
        <span>120 BPM · ±10ms</span>
      </div>

      {!calibrating ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            data-testid="stage-calibrator-start"
            className="mh-btn"
            style={{ flex: 1, fontSize: 11.5, padding: '5px 8px', justifyContent: 'center' }}
            onClick={() => void startCalibration()}
          >
            启动光球视听校准
          </button>
          {rememberedTrimMs !== 0 && (
            <button
              type="button"
              className="mh-btn mh-btn-ghost"
              style={{ padding: '5px 7px', fontSize: 11 }}
              onClick={() => applyTrimMs(0)}
              title="重置当前输出设备延迟校准为 0ms"
            >
              <RotateCcw size={11} />
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          {/* Visual Glowing Orb Collision Track (center line = exact acoustic beat hit) */}
          <div
            data-testid="stage-calibrator-orb-track"
            style={{
              position: 'relative',
              height: 30,
              borderRadius: 999,
              background: 'rgba(8, 10, 16, 0.75)',
              border: `1px solid ${hitFlash ? 'var(--mh-accent)' : 'rgba(255, 255, 255, 0.14)'}`,
              overflow: 'hidden',
              boxShadow: hitFlash ? '0 0 14px rgba(var(--mh-accent-rgb), 0.45)' : 'none',
              transition: 'border-color 60ms linear, box-shadow 60ms linear',
            }}
          >
            {/* Center target strike line */}
            <div
              style={{
                position: 'absolute',
                left: '50%',
                top: 3,
                bottom: 3,
                width: 2,
                transform: 'translateX(-50%)',
                borderRadius: 2,
                background: hitFlash ? '#ffffff' : 'var(--mh-accent)',
                boxShadow: hitFlash ? '0 0 10px #ffffff' : '0 0 6px var(--mh-accent)',
              }}
            />
            {/* Glowing orb synced to same-chain 120 BPM ear-time phase */}
            <div
              style={{
                position: 'absolute',
                left: `${Math.max(4, Math.min(96, beatPhase01 * 100)).toFixed(2)}%`,
                top: '50%',
                width: hitFlash ? 16 : 12,
                height: hitFlash ? 16 : 12,
                borderRadius: '50%',
                transform: 'translate(-50%, -50%)',
                background: hitFlash ? '#ffffff' : 'var(--mh-accent)',
                boxShadow: hitFlash
                  ? '0 0 16px #ffffff, 0 0 28px var(--mh-accent)'
                  : '0 0 10px var(--mh-accent)',
              }}
            />
          </div>

          {/* Live ±10ms Visual Micro-Trim Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <button
              type="button"
              className="mh-btn mh-btn-ghost"
              style={{ padding: '4px 6px', fontSize: 10.5 }}
              onClick={() => applyTrimMs(rememberedTrimMs - 10)}
              title="减少 10ms 输出延迟补偿"
            >
              <Minus size={11} /> 10
            </button>
            <RangeSlider
              aria-label="声画延迟微调（毫秒）"
              min={MIN_TRIM_MS}
              max={MAX_TRIM_MS}
              step={10}
              value={rememberedTrimMs}
              onChange={(e) => applyTrimMs(Number(e.target.value))}
              style={{ flex: 1, cursor: 'pointer' }}
            />
            <button
              type="button"
              className="mh-btn mh-btn-ghost"
              style={{ padding: '4px 6px', fontSize: 10.5 }}
              onClick={() => applyTrimMs(rememberedTrimMs + 10)}
              title="增加 10ms 输出延迟补偿"
            >
              <Plus size={11} /> 10
            </button>
          </div>

          {/* Predictive Steady-Beat Entrainment Tap (4 taps -> circular phase median) */}
          <button
            type="button"
            data-testid="stage-calibrator-tap"
            className="mh-btn mh-btn-active"
            style={{
              width: '100%',
              padding: '7px 10px',
              fontSize: 11.5,
              justifyContent: 'center',
              boxShadow: hitFlash ? '0 0 14px var(--mh-accent)' : 'none',
            }}
            onClick={recordTap}
          >
            跟拍预判点按 / 空格 ({tapDeltas.length}/{REQUIRED_TAPS})
          </button>

          <button
            type="button"
            className="mh-btn mh-btn-ghost"
            style={{ fontSize: 11, padding: '3px 8px', justifyContent: 'center' }}
            onClick={stopSession}
          >
            完成并停止节拍
          </button>
        </div>
      )}

      {errorMsg && (
        <div style={{ fontSize: 10.5, color: '#ff9b8f' }}>{errorMsg}</div>
      )}

      {resultMs !== null && !calibrating && (
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--mh-accent-soft)' }}>
          <Check size={12} /> 已为当前设备生效：{resultMs >= 0 ? `+${resultMs}ms` : `${resultMs}ms`}
        </div>
      )}
    </div>
  );
};
