// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useRef } from 'react';
import {
  computeBeatPulse,
  drawCoverFit,
  resizeCanvasToParent,
  useCachedCoverImage,
  type BackgroundLayerProps,
} from './bgLayerTypes';
import { hexToRgb } from '../../utils/coverPalette';

/**
 * bg_halftone_paper — 「漫迹」印刷纸半调渐溶背景层
 * Warm editorial printing paper grain + subtle cover halftone stipple matrix dissolving bottom-up.
 */
export const HalftonePaperBg: React.FC<BackgroundLayerProps> = ({
  active,
  transparentBg,
  motion,
  qualityTier,
  coverImageUrl,
  palette,
  clock,
  chorusEnergy,
  bpm = 112,
  surface,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const cachedKeyRef = useRef<string>('');
  const latestPropsRef = useRef({
    active,
    transparentBg,
    motion,
    qualityTier,
    coverImageUrl,
    palette,
    clock,
    chorusEnergy,
    bpm,
    surface,
  });
  latestPropsRef.current = {
    active,
    transparentBg,
    motion,
    qualityTier,
    coverImageUrl,
    palette,
    clock,
    chorusEnergy,
    bpm,
    surface,
  };

  useEffect(() => {
    let rafId = 0;
    let simSec = 0;
    let lastTs = performance.now();

    const buildStippleCache = (img: HTMLImageElement | null, accentHex: string) => {
      if (!offscreenRef.current) {
        offscreenRef.current = document.createElement('canvas');
      }
      const gridW = 96;
      const gridH = 54;
      const off = offscreenRef.current;
      off.width = gridW;
      off.height = gridH;
      const octx = off.getContext('2d');
      if (!octx) return null;

      if (img && img.complete && img.naturalWidth > 0) {
        drawCoverFit(octx, img, 0, 0, gridW, gridH);
      } else {
        const [r, g, b] = hexToRgb(accentHex);
        const grad = octx.createRadialGradient(gridW * 0.62, gridH * 0.34, 4, gridW * 0.5, gridH * 0.5, gridW * 0.72);
        grad.addColorStop(0, `rgb(${Math.round(r * 0.55)}, ${Math.round(g * 0.55)}, ${Math.round(b * 0.55)})`);
        grad.addColorStop(1, 'rgb(225, 218, 206)');
        octx.fillStyle = grad;
        octx.fillRect(0, 0, gridW, gridH);
      }
      return octx.getImageData(0, 0, gridW, gridH);
    };

    let stippleData: ImageData | null = null;

    const renderFrame = (forcedSec?: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const p = latestPropsRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface);
      ctx.save();
      ctx.scale(dpr, dpr);

      if (p.transparentBg) {
        ctx.clearRect(0, 0, width, height);
        ctx.restore();
        return;
      }

      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      if (forcedSec !== undefined) {
        simSec = forcedSec;
      } else {
        simSec += dt * Math.max(0.25, p.motion);
      }
      const t = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? p.clock.getTimeSec() : simSec;
      const beat = computeBeatPulse(t, p.bpm);

      // 1. Editorial warm printing paper base
      const paper = p.palette.morandiPaper;
      const bgGrad = ctx.createLinearGradient(0, 0, width, height);
      bgGrad.addColorStop(0, paper.surface);
      bgGrad.addColorStop(0.55, paper.bg);
      bgGrad.addColorStop(1, '#ddd4c5');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);

      // 2. Refresh stipple matrix when cover changes
      const img = useCachedCoverImage(p.coverImageUrl);
      const cacheKey = `${p.coverImageUrl}|${img?.complete ? '1' : '0'}|${paper.accent}`;
      if (cacheKey !== cachedKeyRef.current || !stippleData) {
        stippleData = buildStippleCache(img, paper.accent);
        cachedKeyRef.current = cacheKey;
      }

      // 3. Render bottom-up dissolving halftone dot raster (angled editorial print screen)
      if (stippleData) {
        const cols = stippleData.width;
        const rows = stippleData.height;
        const data = stippleData.data;
        const step = p.qualityTier === 'eco' ? 2 : 1;
        const cellW = width / cols;
        const cellH = height / rows;
        const [inkR, inkG, inkB] = hexToRgb(paper.primaryText);
        const [accR, accG, accB] = hexToRgb(paper.accent);

        for (let y = 0; y < rows; y += step) {
          const ny = y / rows;
          // Dissolve smoothly toward bottom so foreground typography breathes cleanly
          const dissolveBand = 1 - Math.max(0, (ny - 0.52) * 1.95);
          if (dissolveBand <= 0.02) continue;

          for (let x = 0; x < cols; x += step) {
            const idx = (y * cols + x) * 4;
            const lum = (0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]) / 255;
            const darkness = Math.max(0, 1 - lum);
            const wave =
              0.5 +
              0.5 *
                Math.sin(x * 0.24 + y * 0.17 + t * 0.55) *
                Math.cos(x * 0.11 - y * 0.21 + t * 0.35);
            const dissolveMask = Math.max(0, Math.min(1, dissolveBand + (wave - 0.5) * 0.32));
            const radius =
              Math.max(cellW, cellH) *
              step *
              0.44 *
              darkness *
              dissolveMask *
              (0.88 + beat * 0.14 + p.chorusEnergy * 0.16);
            if (radius < 0.55) continue;

            const px = (x + (y % 2 === 0 ? 0.3 : 0.8)) * cellW;
            const py = (y + 0.5) * cellH;
            const blend = Math.min(1, p.chorusEnergy * 0.55 + (1 - ny) * 0.25);
            const r = Math.round(inkR * (1 - blend) + accR * blend);
            const g = Math.round(inkG * (1 - blend) + accG * blend);
            const b = Math.round(inkB * (1 - blend) + accB * blend);
            ctx.fillStyle = `rgba(${r},${g},${b},${(0.14 + darkness * 0.22 * dissolveMask).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(px, py, radius, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // 4. Fine editorial print border marks & subtle paper fiber lines
      ctx.strokeStyle = 'rgba(28, 26, 23, 0.075)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 6; i++) {
        const y = height * (0.14 + i * 0.15) + Math.sin(t * 0.18 + i) * 4;
        ctx.beginPath();
        ctx.moveTo(width * 0.06, y);
        ctx.lineTo(width * 0.94, y);
        ctx.stroke();
      }

      // Corner paper vignette
      const vig = ctx.createRadialGradient(width * 0.5, height * 0.5, Math.min(width, height) * 0.34, width * 0.5, height * 0.5, Math.max(width, height) * 0.72);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, 'rgba(30, 24, 18, 0.13)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, width, height);

      ctx.restore();
    };

    const loop = () => {
      if (latestPropsRef.current.active && latestPropsRef.current.surface !== 'video_export') {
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
    if (latestPropsRef.current.active && latestPropsRef.current.surface !== 'video_export') {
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
      data-testid="bg-layer-halftone-paper"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
