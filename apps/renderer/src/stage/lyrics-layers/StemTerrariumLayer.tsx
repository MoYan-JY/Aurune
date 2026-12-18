// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { computeStemTerrariumVisuals } from '@meloharbor/shared';
import { resizeCanvasToParent } from '../backgrounds/bgLayerTypes';
import { AudioEnvelopeFilter } from '../core/audioEnvelopeFilter';
import { beatClockPublisher } from '../../audio/playbackClock';
import { hexToRgba } from '../modes/stageModeUtils';
import { drawVerbatimCenteredLine, getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from './lyricLayerTypes';
import { usePlayerStore } from '../../stores/usePlayerStore';

interface RippleRing {
  x: number;
  y: number;
  r: number;
  alpha: number;
}

/**
 * lyric_stem_terrarium — 【视觉独创 1】「四轨生态」Stem-Driven 4-Track Visual Ecosystem
 * Vocals -> Ink/luminous lyric brush; Drums -> Concentric water ripples & sparks;
 * Bass -> Bottom dark fluid tide; Other -> Drifting golden firefly filaments.
 * Live-linked to StemMixer faders (muting a stem visibly fades its visual ecology in real time!).
 */
export const StemTerrariumLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ripplesRef = useRef<RippleRing[]>([]);
  const lastRippleSecRef = useRef<number>(0);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    let rafId = 0;
    let simSec = 0;
    let fireflyOrbitPhase = 0;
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

      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'typography');
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const now = performance.now();
      const isPlaying = forcedSec !== undefined || p.clock.isPlaying();
      const dt = isPlaying ? Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000)) : 0;
      lastTs = now;
      simSec = forcedSec !== undefined ? forcedSec : isPlaying ? simSec + dt * Math.max(0.25, p.motion) : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);

      const st = usePlayerStore.getState();
      const rtMetrics = forcedSec === undefined && isPlaying ? st.sampleAudioMetrics?.() : null;
      const rawEnergy = p.sampleStemEnergies();
      const env = isPlaying
        ? audioFilter.update({
            timeSec: t,
            dtSec: Math.max(1 / 120, dt || 1 / 60),
            bpm: p.bpm,
            chorusEnergy: p.chorusEnergy,
            fftBins: rtMetrics?.bins ?? null,
            sampleRate: rtMetrics?.sampleRate,
            fftSize: rtMetrics?.fftSize,
            stems: rawEnergy,
            beatClock: forcedSec === undefined ? beatClockPublisher.sample(p.clock) : null,
            deterministicSynthetic: forcedSec !== undefined,
          })
        : null;
      const rawBeat = env ? Math.max(env.beatImpulse, (env.bassFlux ?? 0) * 0.72) : 0;
      const rawShimmer = env ? Math.max(env.snareImpulse, (env.energyFlux ?? 0) * 0.62) : 0;
      if (forcedSec !== undefined) {
        smoothBeat = rawBeat;
        smoothShimmer = rawShimmer;
      } else if (isPlaying) {
        const bAlpha = rawBeat > smoothBeat ? 1 - Math.exp(-dt / 0.048) : 1 - Math.exp(-dt / 0.24);
        const sAlpha = rawShimmer > smoothShimmer ? 1 - Math.exp(-dt / 0.052) : 1 - Math.exp(-dt / 0.22);
        smoothBeat += (rawBeat - smoothBeat) * bAlpha;
        smoothShimmer += (rawShimmer - smoothShimmer) * sAlpha;
        fireflyOrbitPhase += dt * Math.max(0.25, p.motion) * (0.30 + smoothBeat * 0.34 + smoothShimmer * 0.20);
      }
      const beat = smoothBeat;
      const shimmer = smoothShimmer;

      const stemSettings = st.settings.audio.stemMixer;
      const gains = stemSettings?.enabled
        ? stemSettings.gains
        : { vocals: 1, drums: 1, bass: 1, other: 1 };

      // Drive ecosystem directly from live adaptive FFT / stem dynamics (zero static sine floor masking beats!)
      const hasLiveSignal = (rawEnergy.vocals + rawEnergy.drums + rawEnergy.bass + rawEnergy.other) > 0.04;
      const synthEnergy = hasLiveSignal
        ? {
            vocals: Math.min(1, Math.max(rawEnergy.vocals, env?.vocal ?? 0)),
            drums: Math.min(1, Math.max(beat, rawEnergy.drums)),
            bass: Math.min(1, Math.max(env?.bass ?? 0, rawEnergy.bass) * 0.7 + beat * 0.42),
            other: Math.min(1, Math.max(env?.high ?? 0, rawEnergy.other) * 0.7 + shimmer * 0.45),
          }
        : {
            vocals: 0.35 + 0.28 * Math.abs(Math.sin(t * 1.1)),
            drums: beat * 0.92,
            bass: 0.26 + beat * 0.52 + p.chorusEnergy * 0.2,
            other: 0.30 + shimmer * 0.45 + 0.18 * (0.5 + 0.5 * Math.cos(t * 0.7)),
          };

      const visuals = computeStemTerrariumVisuals(
        synthEnergy,
        gains,
        Boolean(stemSettings?.enabled)
      );
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);

      // 1. BASS STEM -> Bottom dark fluid tide rising and rolling with low-end energy
      if (visuals.tideWaveAmplitude > 1) {
        const tideBaseY = height - Math.min(height * 0.36, visuals.tideWaveAmplitude * 2.2 + beat * 26 + 24);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(0, height);
        const steps = 42;
        for (let i = 0; i <= steps; i++) {
          const nx = i / steps;
          const wx = nx * width;
          const wave =
            Math.sin(nx * 6.5 + t * 1.45 + fireflyOrbitPhase * 0.6) * (visuals.tideWaveAmplitude * 0.36 + beat * 16) +
            Math.cos(nx * 11 - t * 0.9) * (8 + beat * 8);
          ctx.lineTo(wx, tideBaseY + wave);
        }
        ctx.lineTo(width, height);
        ctx.closePath();
        const tideGrad = ctx.createLinearGradient(0, tideBaseY - 24, 0, height);
        tideGrad.addColorStop(0, hexToRgba(ink.accent, Math.min(0.45, 0.22 + beat * 0.18)));
        tideGrad.addColorStop(0.45, p.lightSurface ? 'rgba(26, 30, 38, 0.36)' : 'rgba(8, 12, 22, 0.72)');
        tideGrad.addColorStop(1, p.lightSurface ? 'rgba(18, 22, 28, 0.62)' : 'rgba(3, 5, 10, 0.92)');
        ctx.fillStyle = tideGrad;
        ctx.fill();
        ctx.restore();
      }

      // 2. DRUMS STEM -> Concentric water ripples & percussive light sparks triggered on actual beats
      if ((beat > 0.45 || visuals.rippleIntensity > 0.38) && t - lastRippleSecRef.current > 0.22) {
        lastRippleSecRef.current = t;
        ripplesRef.current.push({
          x: width * (0.24 + ((Math.sin(t * 17.3) * 0.5 + 0.5) * 0.52)),
          y: height * (0.38 + ((Math.cos(t * 13.7) * 0.5 + 0.5) * 0.34)),
          r: 14,
          alpha: Math.min(0.92, 0.34 + Math.max(beat, visuals.rippleIntensity) * 0.56),
        });
        if (ripplesRef.current.length > 14) ripplesRef.current.shift();
      }
      const aliveRipples: RippleRing[] = [];
      for (const rp of ripplesRef.current) {
        rp.r += dt * (115 + visuals.rippleIntensity * 145 + beat * 90);
        rp.alpha -= dt * 0.68;
        if (rp.alpha <= 0.02) continue;
        aliveRipples.push(rp);
        ctx.strokeStyle = hexToRgba(ink.accent, rp.alpha * 0.72);
        ctx.lineWidth = 1.35 + beat * 0.9;
        ctx.beginPath();
        ctx.ellipse(rp.x, rp.y, rp.r * 1.4, rp.r * 0.62, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ripplesRef.current = aliveRipples;

      // 3. OTHER / INSTRUMENTAL STEM -> Calm rhythm-breathing firefly filaments orbiting the soundstage
      if (visuals.fireflyCount > 0) {
        ctx.save();
        const radialExpand = 1 + beat * 0.075 + shimmer * 0.035;
        for (let i = 0; i < visuals.fireflyCount; i++) {
          const ang = fireflyOrbitPhase * (0.75 + (i % 5) * 0.22) + i * 1.37;
          const fx = width * 0.5 + Math.cos(ang) * width * (0.16 + ((i * 19) % 28) / 100) * radialExpand;
          const fy = height * 0.48 + Math.sin(ang * 1.3 + i) * height * (0.14 + ((i * 13) % 24) / 100) * radialExpand;
          const glowR = (2.2 + (i % 3) * 1.1) * (0.92 + beat * 0.36 + shimmer * 0.20);
          const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, glowR * 4.5);
          g.addColorStop(0, hexToRgba(ink.accent, Math.min(1, 0.42 + visuals.fireflyGlow * 0.42 + beat * 0.22)));
          g.addColorStop(1, hexToRgba(ink.accent, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(fx, fy, glowR * 4.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // 4. VOCALS STEM -> Ink / Luminous Lyric Brush with vocal-gain driven presence
      if (p.showLyrics) {
        const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
        const fsScale = p.fontScale ?? 1;
        const glowScale = p.glowScale ?? 1;
        const vocalAlpha = Math.max(0.24, Math.min(1, visuals.inkDensity));
        const mainSize = Math.round(
          Math.min(68, Math.max(36, width * 0.048)) * fsScale * visuals.lyricBreathScale
        );

        ctx.save();
        ctx.globalAlpha = vocalAlpha;
        ctx.font = `600 ${mainSize}px ${sampled.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        drawVerbatimCenteredLine(ctx, sampled.charStates, sampled.activeText, width * 0.5, height * 0.48, width * 0.84, {
          sungColor: ink.primary,
          activeColor: ink.accent,
          unsungColor: ink.secondary,
          glowColor: hexToRgba(ink.accent, Math.min(1, (0.42 + visuals.inkDensity * 0.4) * glowScale)),
          glowBlur: (14 + visuals.inkDensity * 22) * glowScale,
        });

        if (sampled.translation || sampled.nextText) {
          ctx.shadowBlur = 0;
          ctx.textBaseline = 'middle';
          ctx.font = `${sampled.translation ? 500 : 400} ${Math.round(sampled.translation ? Math.max(18, mainSize * 0.42) : 19 * fsScale)}px ${sampled.fontCss}`;
          ctx.fillStyle = sampled.translation ? hexToRgba(ink.primary, 0.86) : ink.secondary;
          ctx.fillText(
            sampled.translation || sampled.nextText,
            width * 0.5,
            height * 0.48 + mainSize * (sampled.translation ? 0.98 : 1.12),
            width * 0.78
          );
        }
        ctx.restore();
      }

      // 5. Compact 4-Stem live telemetry pill (top-left) showing live ecology reactivity
      const meters: Array<[string, number]> = [
        ['人声', gains.vocals * synthEnergy.vocals],
        ['鼓点', gains.drums * synthEnergy.drums],
        ['贝斯', gains.bass * synthEnergy.bass],
        ['伴奏', gains.other * synthEnergy.other],
      ];
      ctx.font = `500 11px "Noto Sans SC", monospace`;
      ctx.textAlign = 'left';
      meters.forEach(([label, val], idx) => {
        const mx = 34 + idx * 78;
        const my = 76;
        ctx.fillStyle = hexToRgba(ink.primary, 0.58);
        ctx.fillText(label, mx, my);
        ctx.fillStyle = hexToRgba(ink.primary, 0.14);
        ctx.fillRect(mx, my + 7, 56, 3.5);
        ctx.fillStyle = hexToRgba(ink.accent, 0.88);
        ctx.fillRect(mx, my + 7, Math.min(56, Math.max(0, val * 56)), 3.5);
      });

      ctx.restore();
    };

    const pauseGate = { painted: false, sig: '' };
    const loop = () => {
      const p = latestRef.current;
      if (p.active && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (shouldSkipPausedLyricLayerFrame(canvasRef.current, p, pauseGate)) return;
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
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="lyric-layer-stem-terrarium"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
