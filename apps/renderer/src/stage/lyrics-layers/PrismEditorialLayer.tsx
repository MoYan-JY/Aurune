// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useRef } from 'react';
import { computeSteppedEditorialTokens } from '@meloharbor/shared';
import { computeBeatPulse, resizeCanvasToParent } from '../backgrounds/bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps } from './lyricLayerTypes';

/**
 * lyric_prism_editorial — 「阶梯宋体」1.0x ~ 2.4x 渐进放大宋体排版 + 精准偏移暗影
 */
export const PrismEditorialLayer: React.FC<LyricLayerProps> = (props) => {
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

      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface);
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      if (!p.showLyrics) {
        ctx.restore();
        return;
      }

      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      simSec = forcedSec !== undefined ? forcedSec : simSec + dt * Math.max(0.25, p.motion);
      const t = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? p.clock.getTimeSec() : simSec;
      const beat = computeBeatPulse(t, p.bpm);

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);
      const fsScale = p.fontScale ?? 1;
      const basePx = Math.max(28, Math.min(48, width * 0.036)) * fsScale;
      const tokens = computeSteppedEditorialTokens(sampled.activeText, basePx);

      // Compute total stepped row width for centered editorial balance
      const measurements = tokens.map((tk) => {
        const fontSize = Math.round(tk.fontPx * (1 + beat * 0.022));
        ctx.font = `${tk.weight} ${fontSize}px "Songti SC", "Noto Serif SC", "STSong", Georgia, serif`;
        return { tk, fontSize, w: ctx.measureText(tk.token).width + fontSize * 0.16 };
      });
      const totalW = measurements.reduce((acc, m) => acc + m.w, 0);
      const fitScale = totalW > width * 0.84 ? (width * 0.84) / totalW : 1;

      let cursorX = (width - totalW * fitScale) * 0.5;
      const baselineY = height * 0.54;

      // Subtle architectural baseline rule beneath stepped tokens
      ctx.strokeStyle = hexToRgba(ink.primary, 0.16);
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(width * 0.12, baselineY + 22);
      ctx.lineTo(width * 0.88, baselineY + 22);
      ctx.stroke();

      for (let i = 0; i < measurements.length; i++) {
        const item = measurements[i];
        const fs = Math.max(16, Math.round(item.fontSize * fitScale));
        const reveal = Math.max(0, Math.min(1, (sampled.lineProgress * 1.45 - i * 0.12) * 2.2));
        const yLift = (1 - reveal) * 14 - (item.tk.emphasis ? fs * 0.08 : 0);

        ctx.save();
        ctx.font = `${item.tk.weight} ${fs}px "Songti SC", "Noto Serif SC", "STSong", Georgia, serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.globalAlpha = 0.28 + 0.72 * reveal;

        // Crisp editorial offset drop-shadow
        ctx.fillStyle = p.lightSurface ? 'rgba(20, 18, 16, 0.16)' : 'rgba(0, 0, 0, 0.52)';
        ctx.fillText(item.tk.token, cursorX + 3, baselineY + yLift + 4);

        ctx.fillStyle = item.tk.emphasis ? ink.accent : ink.primary;
        ctx.fillText(item.tk.token, cursorX, baselineY + yLift);
        ctx.restore();

        cursorX += item.w * fitScale;
      }

      // Editorial issue tag & translation line
      ctx.font = `400 ${Math.round(17 * fsScale)}px "Noto Sans SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = ink.secondary;
      ctx.fillText(
        sampled.translation || sampled.nextText || `${sampled.trackTitle} — ${sampled.trackArtist}`,
        width * 0.5,
        baselineY + 58,
        width * 0.8
      );

      ctx.restore();
    };

    const loop = () => {
      if (latestRef.current.active && latestRef.current.surface !== 'video_export') {
        renderFrame();
        rafId = requestAnimationFrame(loop);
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
      data-testid="lyric-layer-prism-editorial"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
