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
import { hexToRgba } from '../modes/stageModeUtils';

/**
 * bg_prism_planes — 「建筑折纸」几何透视切面背景层
 * Morandi inverted-V 1px cutout over soft cover, 45° warm paper plane, low perspective grid & 0.5px diagonal white hairline.
 */
export const PrismPlanesBg: React.FC<BackgroundLayerProps> = ({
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
  const latestRef = useRef({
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
  latestRef.current = {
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

    const renderFrame = (forcedSec?: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const p = latestRef.current;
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
      simSec = forcedSec !== undefined ? forcedSec : simSec + dt * Math.max(0.25, p.motion);
      const t = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? p.clock.getTimeSec() : simSec;
      const beat = computeBeatPulse(t, p.bpm);

      const paper = p.palette.morandiPaper;
      const sway = Math.sin(t * 0.28) * 14 * p.motion;

      // 1. Base Morandi architectural paper backdrop
      const baseGrad = ctx.createLinearGradient(0, 0, width, height);
      baseGrad.addColorStop(0, paper.surface);
      baseGrad.addColorStop(0.58, paper.bg);
      baseGrad.addColorStop(1, '#cfc6b8');
      ctx.fillStyle = baseGrad;
      ctx.fillRect(0, 0, width, height);

      // 2. Inverted-V architectural window cutout revealing soft blurred cover photography
      const apexX = width * 0.48 + sway;
      const apexY = height * 0.12 - beat * 4;
      const leftX = width * 0.08;
      const rightX = width * 0.88;
      const baseY = height * 0.94;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(apexX, apexY);
      ctx.lineTo(rightX, baseY);
      ctx.lineTo(leftX, baseY);
      ctx.closePath();
      ctx.clip();

      const img = useCachedCoverImage(p.coverImageUrl);
      if (img && img.complete && img.naturalWidth > 0) {
        ctx.save();
        ctx.globalAlpha = 0.34 + p.chorusEnergy * 0.14;
        ctx.filter = 'blur(8px) saturate(0.72)';
        drawCoverFit(ctx, img, 0, 0, width, height);
        ctx.restore();
      } else {
        const fillG = ctx.createLinearGradient(leftX, apexY, rightX, baseY);
        fillG.addColorStop(0, hexToRgba(paper.accentGlow, 0.24));
        fillG.addColorStop(1, hexToRgba(paper.primaryText, 0.08));
        ctx.fillStyle = fillG;
        ctx.fillRect(0, 0, width, height);
      }

      // Low-angle perspective architectural floor grid inside cutout
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = 0.65;
      const horizonY = height * 0.66;
      for (let i = -8; i <= 8; i++) {
        ctx.beginPath();
        ctx.moveTo(apexX + i * 24, horizonY);
        ctx.lineTo(apexX + i * 145, height);
        ctx.stroke();
      }
      for (let r = 0; r < 6; r++) {
        const frac = Math.pow(r / 5, 1.55);
        const y = horizonY + frac * (height - horizonY);
        ctx.beginPath();
        ctx.moveTo(leftX, y);
        ctx.lineTo(rightX, y);
        ctx.stroke();
      }
      ctx.restore();

      // 3. 45° folded warm paper plane casting crisp origami shadow
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(width * 0.62 + sway * 0.4, 0);
      ctx.lineTo(width, 0);
      ctx.lineTo(width, height * 0.68);
      ctx.closePath();
      const foldGrad = ctx.createLinearGradient(width * 0.62, 0, width, height * 0.68);
      foldGrad.addColorStop(0, 'rgba(255, 252, 245, 0.42)');
      foldGrad.addColorStop(1, 'rgba(186, 173, 154, 0.24)');
      ctx.fillStyle = foldGrad;
      ctx.fill();
      ctx.restore();

      // 4. Crisp 1px bright inverted-V border & 0.5px diagonal white editorial guideline
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(leftX, baseY);
      ctx.lineTo(apexX, apexY);
      ctx.lineTo(rightX, baseY);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.moveTo(width * 0.04, height * 0.88);
      ctx.lineTo(width * 0.96, height * 0.14);
      ctx.stroke();

      // Editorial corner registration marks ⌜ ⌝ ⌞ ⌟
      const pad = 28;
      const arm = 14;
      ctx.strokeStyle = hexToRgba(paper.primaryText, 0.32);
      ctx.lineWidth = 1;
      const corners: Array<[number, number, number, number]> = [
        [pad, pad, 1, 1],
        [width - pad, pad, -1, 1],
        [pad, height - pad, 1, -1],
        [width - pad, height - pad, -1, -1],
      ];
      for (const [cx, cy, dx, dy] of corners) {
        ctx.beginPath();
        ctx.moveTo(cx, cy + dy * arm);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx + dx * arm, cy);
        ctx.stroke();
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
  }, [active, surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="bg-layer-prism-planes"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
