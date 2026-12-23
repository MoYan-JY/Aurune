// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import {
  computeBeatPulse,
  drawCoverFit,
  isAndroidBackgroundRuntime,
  resizeCanvasToParent,
  useCachedCoverImage,
  type BackgroundLayerProps,
} from './bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';

/**
 * bg_monet_canvas — 「莫奈」炭灰点阵画布背景层
 * Charcoal-gray atmospheric radial wash + concentric micro-dot halftone rings + 0.5px diagonal white line.
 */
export const MonetCanvasBg: React.FC<BackgroundLayerProps> = ({
  active,
  transparentBg,
  motion,
  qualityTier,
  coverImageUrl,
  themeAccent,
  clock,
  chorusEnergy,
  bpm = 112,
  surface,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef({ active, transparentBg, motion, qualityTier, coverImageUrl, themeAccent, clock, chorusEnergy, bpm, surface });
  latestRef.current = { active, transparentBg, motion, qualityTier, coverImageUrl, themeAccent, clock, chorusEnergy, bpm, surface };

  useEffect(() => {
    let rafId = 0;
    let simSec = 0;
    let lastTs = performance.now();
    let pausedPaintedKey = '';
    // Pre-downscaled tiny offscreen cover cache eliminates 60fps fullscreen GPU blur overhead
    let blurredCoverCanvas: HTMLCanvasElement | null = null;
    let blurredCoverKey = '';

    const renderFrame = (forcedSec?: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const p = latestRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const now = performance.now();
      const isPlaying = forcedSec !== undefined || p.clock.isPlaying();
      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'background');

      if (!isPlaying && forcedSec === undefined) {
        const key = `${width}x${height}|${p.coverImageUrl}|${p.themeAccent}|${p.transparentBg}`;
        lastTs = now;
        if (pausedPaintedKey === key) return;
        pausedPaintedKey = key;
      } else {
        pausedPaintedKey = '';
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      if (p.transparentBg) {
        ctx.clearRect(0, 0, width, height);
        ctx.restore();
        return;
      }

      const dt = isPlaying ? Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000)) : 0;
      lastTs = now;
      simSec = forcedSec !== undefined ? forcedSec : isPlaying ? simSec + dt * Math.max(0.25, p.motion) : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);
      const beat = isPlaying ? computeBeatPulse(t, p.bpm) : 0;

      // 1. Charcoal painterly radial wash
      const grad = ctx.createRadialGradient(
        width * 0.44,
        height * 0.42,
        20,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.72
      );
      grad.addColorStop(0, '#2a2c31');
      grad.addColorStop(0.56, '#1a1b1f');
      grad.addColorStop(1, '#0d0e11');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // 2. Soft impressionist cover watermark (tiny cached low-res draw -> silky blur with ~0% GPU!)
      const img = useCachedCoverImage(p.coverImageUrl);
      if (img && img.complete && img.naturalWidth > 0) {
        const coverKey = `${p.coverImageUrl}|${img.naturalWidth}x${img.naturalHeight}`;
        if (coverKey !== blurredCoverKey || !blurredCoverCanvas) {
          blurredCoverKey = coverKey;
          if (!blurredCoverCanvas) {
            blurredCoverCanvas = document.createElement('canvas');
            blurredCoverCanvas.width = 48;
            blurredCoverCanvas.height = 48;
          }
          const bctx = blurredCoverCanvas.getContext('2d');
          if (bctx) {
            bctx.clearRect(0, 0, 48, 48);
            bctx.drawImage(img, 0, 0, 48, 48);
          }
        }
        ctx.save();
        ctx.globalAlpha = 0.14 + (isPlaying ? p.chorusEnergy * 0.08 : 0);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(blurredCoverCanvas, 0, 0, width, height);
        ctx.restore();
      }

      // 3. Concentric micro-dot radial halftone matrix
      const cx = width * 0.5;
      const cy = height * 0.5;
      const maxR = Math.min(width, height) * 0.52;
      const rings = p.qualityTier === 'eco' ? 7 : 12;
      for (let rIdx = 1; rIdx <= rings; rIdx++) {
        const radius = (rIdx / rings) * maxR * (1 + beat * 0.02);
        const dots = 24 + rIdx * 8;
        const rot = t * (rIdx % 2 === 0 ? 0.045 : -0.032) * p.motion;
        for (let d = 0; d < dots; d++) {
          const ang = (d / dots) * Math.PI * 2 + rot;
          const x = cx + Math.cos(ang) * radius;
          const y = cy + Math.sin(ang) * radius;
          const fade = 1 - rIdx / (rings + 2);
          ctx.fillStyle =
            rIdx === Math.floor(rings * 0.5)
              ? hexToRgba(p.themeAccent || '#e6c37a', 0.16 + p.chorusEnergy * 0.15)
              : `rgba(232, 234, 240, ${(0.07 + fade * 0.12).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(x, y, 0.9 + fade * 0.55, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 4. Crisp 0.5px diagonal white guideline
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.moveTo(width * 0.08, height * 0.92);
      ctx.lineTo(width * 0.92, height * 0.08);
      ctx.stroke();

      ctx.restore();
    };

    let lastPaintedMs = 0;
    const isAndroid = isAndroidBackgroundRuntime();
    const loop = (nowMs = performance.now()) => {
      if (latestRef.current.active && latestRef.current.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (isAndroid && lastPaintedMs > 0 && nowMs - lastPaintedMs < 30.5) return;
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
      data-testid="bg-layer-monet-canvas"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
