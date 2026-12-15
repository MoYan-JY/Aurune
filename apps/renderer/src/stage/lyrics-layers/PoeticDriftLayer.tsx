// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { computeBeatPulse, resizeCanvasToParent } from '../backgrounds/bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from './lyricLayerTypes';

function chunkIntoPoeticPairs(text: string): string[] {
  const clean = (text || '').trim();
  if (!clean) return ['Aurune'];
  if (/^[a-zA-Z0-9\s,'".!?-]+$/.test(clean)) {
    return clean.split(/\s+/).filter(Boolean).slice(0, 6);
  }
  const chars = Array.from(clean.replace(/\s+/g, ''));
  const chunks: string[] = [];
  for (let i = 0; i < chars.length; i += 2) {
    chunks.push(chars.slice(i, i + 2).join(''));
  }
  return chunks.slice(0, 7);
}

/**
 * lyric_poetic_drift — 「诗意浮影」黄金比例 1~2 字散落 + 三重白/冰青/淡青残影 + 0.75px 呼吸细环
 */
export const PoeticDriftLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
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
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);

      // 1. 0.75px breathing poetic fine ring
      const cx = width * 0.5;
      const cy = height * 0.5;
      const ringR = Math.min(width, height) * (0.28 + Math.sin(t * 0.65) * 0.018 + beat * 0.015);
      ctx.strokeStyle = p.lightSurface ? 'rgba(28, 32, 38, 0.24)' : 'rgba(206, 240, 255, 0.34)';
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = hexToRgba(ink.accent, 0.22);
      ctx.beginPath();
      ctx.arc(cx, cy, ringR * 1.14, t * 0.15, t * 0.15 + Math.PI * 1.35);
      ctx.stroke();

      if (!p.showLyrics) {
        ctx.restore();
        return;
      }

      // 2. Golden-ratio drifting 1~2 char clusters with triple white / ice-cyan / pale-cyan ghost trails
      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const chunks = chunkIntoPoeticPairs(sampled.activeText);
      const phi = 1.61803398875;
      const fsScale = p.fontScale ?? 1;
      const baseSize = Math.round(Math.min(68, Math.max(38, width * 0.05)) * fsScale);

      let charCursor = 0;
      const nonSpaceStates = sampled.charStates.filter((c) => !/^\s+$/.test(c.char));
      chunks.forEach((chunk, idx) => {
        const chunkLen = Math.max(1, Array.from(chunk).length);
        let progSum = 0;
        let isChunkActive = false;
        let onset = 0;
        for (let k = 0; k < chunkLen && charCursor + k < nonSpaceStates.length; k++) {
          const cs = nonSpaceStates[charCursor + k];
          progSum += cs.progress01;
          if (cs.isActive) isChunkActive = true;
          if (cs.onsetPulse01 > onset) onset = cs.onsetPulse01;
        }
        charCursor += chunkLen;
        const chunkProg = progSum / chunkLen;

        const ratio = chunks.length <= 1 ? 0.5 : idx / (chunks.length - 1);
        const angle = idx * phi * Math.PI * 0.85 + Math.sin(t * 0.22 + idx) * 0.12;
        const radius = Math.min(width, height) * (0.08 + ratio * 0.21);
        const x = cx + Math.cos(angle) * radius * 1.42;
        const y = cy + Math.sin(angle) * radius * 0.86 + Math.sin(t * 0.75 + idx * 1.1) * 8 - onset * 6;
        const fs = Math.round(baseSize * (idx === 0 ? 1.18 : 0.88 + (idx % 2) * 0.16) * (1 + onset * 0.06));

        ctx.save();
        ctx.globalAlpha = 0.28 + 0.72 * chunkProg;
        ctx.font = `300 ${fs}px ${sampled.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        // Ghost 3: pale cyan drift trail
        ctx.fillStyle = p.lightSurface ? 'rgba(42, 138, 168, 0.18)' : 'rgba(154, 232, 255, 0.24)';
        ctx.fillText(chunk, x + 12, y + 6);
        // Ghost 2: ice cyan intermediate trail
        ctx.fillStyle = p.lightSurface ? 'rgba(30, 110, 140, 0.28)' : 'rgba(202, 245, 255, 0.42)';
        ctx.fillText(chunk, x + 6, y + 3);
        // Core white / accent ink glyph
        ctx.fillStyle = isChunkActive ? ink.accent : ink.primary;
        ctx.fillText(chunk, x, y);
        ctx.restore();
      });

      if (sampled.translation) {
        ctx.font = `300 14px ${sampled.fontCss}`;
        ctx.textAlign = 'center';
        ctx.fillStyle = ink.secondary;
        const isPortrait = width < height * 0.92;
        ctx.fillText(sampled.translation, cx, height * (isPortrait ? 0.62 : 0.84), width * 0.82);
      }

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
      data-testid="lyric-layer-poetic-drift"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
