// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { isAndroidBackgroundRuntime, resizeCanvasToParent, type BackgroundLayerProps } from './bgLayerTypes';
import { AudioEnvelopeFilter } from '../core/audioEnvelopeFilter';
import { beatClockPublisher } from '../../audio/playbackClock';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { hexToRgba } from '../modes/stageModeUtils';

interface StarPoint {
  x: number;
  y: number;
  r: number;
  twinklePhase: number;
  twinkleSpeed: number;
  depth: number;
}

function createStarField(count: number): StarPoint[] {
  const out: StarPoint[] = [];
  for (let i = 0; i < count; i++) {
    const s1 = Math.sin(i * 127.1 + 311.7) * 43758.5453;
    const s2 = Math.sin(i * 269.5 + 183.3) * 43758.5453;
    const s3 = Math.sin(i * 419.2 + 74.1) * 43758.5453;
    out.push({
      x: s1 - Math.floor(s1),
      y: s2 - Math.floor(s2),
      r: 0.55 + Math.pow(s3 - Math.floor(s3), 2.8) * 1.9,
      twinklePhase: (s3 - Math.floor(s3)) * Math.PI * 2,
      twinkleSpeed: 0.8 + (i % 7) * 0.35,
      depth: 0.25 + (i % 5) * 0.18,
    });
  }
  return out;
}

/**
 * bg_starfield_void — 「星野」纯黑深空微点星野 + 星图细线背景层
 */
export const StarfieldVoidBg: React.FC<BackgroundLayerProps> = ({
  active,
  transparentBg,
  motion,
  qualityTier,
  themeAccent,
  clock,
  chorusEnergy,
  bpm = 112,
  surface,
  sampleStemEnergies,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const starsRef = useRef<StarPoint[] | null>(null);
  const latestRef = useRef({ active, transparentBg, motion, qualityTier, themeAccent, clock, chorusEnergy, bpm, surface, sampleStemEnergies });
  latestRef.current = { active, transparentBg, motion, qualityTier, themeAccent, clock, chorusEnergy, bpm, surface, sampleStemEnergies };

  useEffect(() => {
    if (!starsRef.current) {
      starsRef.current = createStarField(220);
    }
    let rafId = 0;
    let simSec = 0;
    let warpDrift = 0;
    let smoothBeat = 0;
    let smoothShimmer = 0;
    let lastTs = performance.now();
    const audioFilter = new AudioEnvelopeFilter({
      attackTauSec: 0.022,
      decayTauSec: 0.21,
      impulseDecayTauSec: 0.17,
      transientCooldownSec: 0.13,
    });

    const renderFrame = (forcedSec?: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const p = latestRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'background');
      ctx.save();
      ctx.scale(dpr, dpr);

      if (p.transparentBg) {
        ctx.clearRect(0, 0, width, height);
        ctx.restore();
        return;
      }

      const now = performance.now();
      const isPlaying = forcedSec !== undefined || p.clock.isPlaying();
      const dt = isPlaying ? Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000)) : 0;
      lastTs = now;
      simSec = forcedSec !== undefined ? forcedSec : isPlaying ? simSec + dt * Math.max(0.25, p.motion) : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);

      const st = usePlayerStore.getState();
      const rtMetrics = forcedSec === undefined && isPlaying ? st.sampleAudioMetrics?.() : null;
      const beatClk = forcedSec === undefined && isPlaying ? beatClockPublisher.sample(p.clock) : null;
      const env = isPlaying
        ? audioFilter.update({
            timeSec: t,
            dtSec: Math.max(1 / 120, dt || 1 / 60),
            bpm: p.bpm,
            chorusEnergy: p.chorusEnergy,
            fftBins: rtMetrics?.bins ?? null,
            sampleRate: rtMetrics?.sampleRate,
            fftSize: rtMetrics?.fftSize,
            stems: forcedSec === undefined ? p.sampleStemEnergies?.() : null,
            beatClock: beatClk,
            deterministicSynthetic: forcedSec !== undefined,
          })
        : null;
      const rawBeat = env ? Math.max(env.beatImpulse, (env.bassFlux ?? 0) * 0.72) : 0;
      const rawShimmer = env ? Math.max(env.snareImpulse, (env.energyFlux ?? 0) * 0.62) : 0;
      const bass = env ? env.bass : 0;
      if (forcedSec !== undefined) {
        smoothBeat = rawBeat;
        smoothShimmer = rawShimmer;
      } else if (isPlaying) {
        const bAlpha = rawBeat > smoothBeat ? 1 - Math.exp(-dt / 0.048) : 1 - Math.exp(-dt / 0.24);
        const sAlpha = rawShimmer > smoothShimmer ? 1 - Math.exp(-dt / 0.052) : 1 - Math.exp(-dt / 0.22);
        smoothBeat += (rawBeat - smoothBeat) * bAlpha;
        smoothShimmer += (rawShimmer - smoothShimmer) * sAlpha;
        warpDrift += dt * Math.max(0.25, p.motion) * (0.0028 + smoothBeat * 0.0038 + bass * 0.0020);
      }
      const beat = smoothBeat;
      const shimmer = smoothShimmer;

      // 1. Pure obsidian cosmos with live rhythm-blooming nebula core
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);

      const nebula = ctx.createRadialGradient(
        width * 0.52,
        height * 0.48,
        12,
        width * 0.52,
        height * 0.48,
        Math.max(width, height) * (0.55 + beat * 0.08 + bass * 0.035)
      );
      nebula.addColorStop(0, hexToRgba(p.themeAccent || '#e6c37a', 0.065 + beat * 0.095 + bass * 0.04 + p.chorusEnergy * 0.05));
      nebula.addColorStop(0.55, 'rgba(14, 18, 28, 0.22)');
      nebula.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = nebula;
      ctx.fillRect(0, 0, width, height);

      // 2. Crisp orbital astrometry wireframe rings breathing gently with the groove
      const cx = width * 0.5;
      const cy = height * 0.5;
      const baseR = Math.min(width, height) * (0.355 + beat * 0.022 + bass * 0.01);
      ctx.strokeStyle = `rgba(255, 255, 255, ${(0.065 + beat * 0.065 + shimmer * 0.025).toFixed(3)})`;
      ctx.lineWidth = 0.65 + beat * 0.35;
      for (let k = 0; k < 3; k++) {
        ctx.beginPath();
        ctx.ellipse(
          cx,
          cy,
          baseR * (0.72 + k * 0.28),
          baseR * (0.34 + k * 0.14),
          -0.22 + k * 0.14 + (t * 0.012 + warpDrift * 1.1) * (k % 2 === 0 ? 1 : -1),
          0,
          Math.PI * 2
        );
        ctx.stroke();
      }

      // 3. Multi-scale calm rhythm-breathing starfield (stable anchor + silky luminous glow pulse!)
      const stars = starsRef.current ?? [];
      const count = p.qualityTier === 'eco' ? Math.min(110, stars.length) : stars.length;
      const radialPulseScale = 1 + beat * 0.016;
      for (let i = 0; i < count; i++) {
        const s = stars[i];
        const driftX = (s.x + warpDrift * s.depth + (forcedSec !== undefined ? t * 0.0028 * s.depth * p.motion : 0)) % 1;
        const rawX = driftX * width;
        const rawY = s.y * height;
        const sx = cx + (rawX - cx) * (1 + (radialPulseScale - 1) * s.depth);
        const sy = cy + (rawY - cy) * (1 + (radialPulseScale - 1) * s.depth);
        const tw = 0.44 + 0.56 * Math.sin(t * s.twinkleSpeed + s.twinklePhase);
        const alpha = Math.min(1, tw * (0.58 + beat * 0.30 + shimmer * 0.15 + p.chorusEnergy * 0.16));
        ctx.fillStyle = i % 11 === 0 ? hexToRgba(p.themeAccent, alpha) : `rgba(248, 250, 255, ${alpha.toFixed(3)})`;
        const starR = s.r * (0.90 + beat * 0.30 * s.depth + shimmer * 0.14);
        ctx.beginPath();
        ctx.arc(sx, sy, starR, 0, Math.PI * 2);
        ctx.fill();

        // Crisp 4-point diffraction cross flares gently on bright stars & beats
        if ((s.r > 1.80 || (s.r > 1.48 && beat > 0.50)) && alpha > 0.65) {
          ctx.strokeStyle =
            i % 11 === 0
              ? hexToRgba(p.themeAccent, alpha * (0.38 + beat * 0.24))
              : `rgba(255, 255, 255, ${(alpha * (0.34 + beat * 0.24)).toFixed(3)})`;
          ctx.lineWidth = 0.6 + beat * 0.28;
          const arm = starR * (3.0 + beat * 1.4 + shimmer * 0.7);
          ctx.beginPath();
          ctx.moveTo(sx - arm, sy);
          ctx.lineTo(sx + arm, sy);
          ctx.moveTo(sx, sy - arm);
          ctx.lineTo(sx, sy + arm);
          ctx.stroke();
        }
      }

      ctx.restore();
    };

    let lastPaintedMs = 0;
    let lastPausedSig = '';
    const isAndroid = isAndroidBackgroundRuntime();
    const loop = (nowMs = performance.now()) => {
      const p = latestRef.current;
      if (p.active && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (typeof document !== 'undefined' && document.hidden) return;
        const playing = p.clock.isPlaying();
        if (!playing && lastPaintedMs > 0) {
          const canvas = canvasRef.current;
          const sig = `${p.themeAccent}|${p.transparentBg ? 1 : 0}|${canvas?.clientWidth ?? 0}x${canvas?.clientHeight ?? 0}`;
          if (sig === lastPausedSig) {
            lastTs = nowMs;
            return;
          }
          lastPausedSig = sig;
        } else if (playing) {
          lastPausedSig = '';
          if (isAndroid && lastPaintedMs > 0 && nowMs - lastPaintedMs < 30.5) return;
        }
        lastPaintedMs = nowMs;
        renderFrame();
      }
    };

    const onExportFrame = (ev: Event) => {
      const detail = (ev as CustomEvent<{ clockMs?: number }>).detail;
      renderFrame((detail?.clockMs ?? 0) / 1000);
    };

    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);
    renderFrame();
    if (latestRef.current.active && latestRef.current.surface !== 'video_export') {
      rafId = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
    };
  }, [active, surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="bg-layer-starfield-void"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
