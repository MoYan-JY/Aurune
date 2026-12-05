// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useRef } from 'react';
import { computeBeatPulse, resizeCanvasToParent } from '../backgrounds/bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps } from './lyricLayerTypes';

/**
 * lyric_shadow_condense — 「凝影」10% 巨幅倾斜底影 + 清晰主体句 + 四角散落回声编舞层
 */
export const ShadowCondenseLayer: React.FC<LyricLayerProps> = (props) => {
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
      const text = sampled.activeText;
      const keyword = text.length > 4 ? text.slice(0, 4) : text;

      // 1. Giant 10% opacity tilted background keyword shadow
      ctx.save();
      ctx.translate(width * 0.5, height * 0.5);
      ctx.rotate(-0.11 + Math.sin(t * 0.22) * 0.025);
      const giantSize = Math.round(Math.min(220, Math.max(110, width * 0.165)) * (1 + beat * 0.025));
      ctx.font = `900 ${giantSize}px "Songti SC", "Noto Serif SC", Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = p.lightSurface ? 'rgba(20, 18, 16, 0.10)' : 'rgba(255, 255, 255, 0.10)';
      ctx.fillText(keyword, 0, 0, width * 1.12);
      ctx.restore();

      // 2. Scattered rotated echo phrases in 4 aesthetic corners
      const echoPhrases = [
        sampled.prevText || sampled.trackTitle,
        sampled.nextText || sampled.trackArtist,
        sampled.translation || keyword,
        sampled.trackTitle,
      ];
      const corners: Array<[number, number, number]> = [
        [width * 0.16, height * 0.22, -0.07],
        [width * 0.84, height * 0.24, 0.08],
        [width * 0.18, height * 0.78, 0.06],
        [width * 0.82, height * 0.76, -0.06],
      ];
      ctx.font = `400 15px "Songti SC", "Noto Serif SC", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < corners.length; i++) {
        const [ex, ey, rot] = corners[i];
        ctx.save();
        ctx.translate(ex, ey + Math.sin(t * 0.45 + i * 1.3) * 6);
        ctx.rotate(rot);
        ctx.fillStyle = hexToRgba(ink.primary, 0.22 + p.chorusEnergy * 0.12);
        ctx.fillText(echoPhrases[i], 0, 0, width * 0.28);
        ctx.restore();
      }

      // 3. Crisp centered foreground active phrase condensing into focus
      const fsScale = p.fontScale ?? 1;
      const glowScale = p.glowScale ?? 1;
      const condense = Math.min(1, sampled.lineProgress * 2.4 + 0.25);
      const mainSize = Math.round(Math.min(66, Math.max(36, width * 0.048)) * fsScale);
      ctx.save();
      ctx.font = `600 ${mainSize}px "Songti SC", "Noto Serif SC", "PingFang SC", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.letterSpacing = `${((1 - condense) * 14).toFixed(1)}px`;
      ctx.shadowColor = hexToRgba(ink.accent, Math.min(1, 0.36 * glowScale));
      ctx.shadowBlur = 20 * glowScale;
      ctx.fillStyle = ink.primary;
      ctx.fillText(text, width * 0.5, height * 0.5, width * 0.84);
      ctx.restore();

      if (sampled.translation) {
        ctx.font = `500 ${Math.round(Math.max(18, mainSize * 0.42))}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = hexToRgba(ink.primary, 0.86);
        ctx.fillText(sampled.translation, width * 0.5, height * 0.5 + mainSize * 0.98, width * 0.78);
      }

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
      data-testid="lyric-layer-shadow-condense"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
