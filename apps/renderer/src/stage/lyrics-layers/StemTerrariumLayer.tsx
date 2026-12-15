// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { computeStemTerrariumVisuals } from '@meloharbor/shared';
import { computeBeatPulse, resizeCanvasToParent } from '../backgrounds/bgLayerTypes';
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
    let lastTs = performance.now();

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
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      simSec = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? simSec + dt * Math.max(0.25, p.motion) : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);
      const beat = computeBeatPulse(t, p.bpm);

      // Sample real-time 4-stem energies & live StemMixer faders
      const rawEnergy = p.sampleStemEnergies();
      const stemSettings = usePlayerStore.getState().settings.audio.stemMixer;
      const gains = stemSettings?.enabled
        ? stemSettings.gains
        : { vocals: 1, drums: 1, bass: 1, other: 1 };

      // Ensure graceful ambient motion even when paused or silent
      const synthEnergy = {
        vocals: Math.max(rawEnergy.vocals, 0.35 + 0.28 * Math.abs(Math.sin(t * 1.1))),
        drums: Math.max(rawEnergy.drums, beat * 0.85),
        bass: Math.max(rawEnergy.bass, 0.28 + 0.32 * (0.5 + 0.5 * Math.sin(t * 0.85)) + p.chorusEnergy * 0.25),
        other: Math.max(rawEnergy.other, 0.32 + 0.25 * (0.5 + 0.5 * Math.cos(t * 0.7))),
      };

      const visuals = computeStemTerrariumVisuals(
        synthEnergy,
        gains,
        Boolean(stemSettings?.enabled)
      );
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);

      // 1. BASS STEM -> Bottom dark fluid tide rising and rolling with low-end energy
      if (visuals.tideWaveAmplitude > 1) {
        const tideBaseY = height - Math.min(height * 0.34, visuals.tideWaveAmplitude * 2.1 + 28);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(0, height);
        const steps = 42;
        for (let i = 0; i <= steps; i++) {
          const nx = i / steps;
          const wx = nx * width;
          const wave =
            Math.sin(nx * 6.5 + t * 1.45) * (visuals.tideWaveAmplitude * 0.32) +
            Math.cos(nx * 11 - t * 0.9) * 8;
          ctx.lineTo(wx, tideBaseY + wave);
        }
        ctx.lineTo(width, height);
        ctx.closePath();
        const tideGrad = ctx.createLinearGradient(0, tideBaseY - 24, 0, height);
        tideGrad.addColorStop(0, hexToRgba(ink.accent, 0.24));
        tideGrad.addColorStop(0.45, p.lightSurface ? 'rgba(26, 30, 38, 0.36)' : 'rgba(8, 12, 22, 0.72)');
        tideGrad.addColorStop(1, p.lightSurface ? 'rgba(18, 22, 28, 0.62)' : 'rgba(3, 5, 10, 0.92)');
        ctx.fillStyle = tideGrad;
        ctx.fill();
        ctx.restore();
      }

      // 2. DRUMS STEM -> Concentric water ripples & percussive light sparks
      if (visuals.rippleIntensity > 0.26 && t - lastRippleSecRef.current > 0.34) {
        lastRippleSecRef.current = t;
        ripplesRef.current.push({
          x: width * (0.24 + ((Math.sin(t * 17.3) * 0.5 + 0.5) * 0.52)),
          y: height * (0.38 + ((Math.cos(t * 13.7) * 0.5 + 0.5) * 0.34)),
          r: 14,
          alpha: Math.min(0.85, 0.32 + visuals.rippleIntensity * 0.52),
        });
        if (ripplesRef.current.length > 14) ripplesRef.current.shift();
      }
      const aliveRipples: RippleRing[] = [];
      for (const rp of ripplesRef.current) {
        rp.r += dt * (110 + visuals.rippleIntensity * 140);
        rp.alpha -= dt * 0.68;
        if (rp.alpha <= 0.02) continue;
        aliveRipples.push(rp);
        ctx.strokeStyle = hexToRgba(ink.accent, rp.alpha * 0.65);
        ctx.lineWidth = 1.35;
        ctx.beginPath();
        ctx.ellipse(rp.x, rp.y, rp.r * 1.4, rp.r * 0.62, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ripplesRef.current = aliveRipples;

      // 3. OTHER / INSTRUMENTAL STEM -> Drifting firefly filaments orbiting the soundstage
      if (visuals.fireflyCount > 0) {
        ctx.save();
        for (let i = 0; i < visuals.fireflyCount; i++) {
          const ang = t * (0.28 + (i % 5) * 0.09) + i * 1.37;
          const fx = width * 0.5 + Math.cos(ang) * width * (0.16 + ((i * 19) % 28) / 100);
          const fy = height * 0.48 + Math.sin(ang * 1.3 + i) * height * (0.14 + ((i * 13) % 24) / 100);
          const glowR = 2.2 + (i % 3) * 1.1;
          const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, glowR * 4.5);
          g.addColorStop(0, hexToRgba(ink.accent, Math.min(0.95, 0.45 + visuals.fireflyGlow * 0.5)));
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
