// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useRef } from 'react';
import { computeBeatPulse, resizeCanvasToParent } from '../backgrounds/bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps } from './lyricLayerTypes';

const POETIC_TAGLINES = [
  '光年之外 · 声波共振',
  '星海一瞬 · 心跳同频',
  '夜色如墨 · 词句生辉',
  '频率校准 · 沉浸无界',
];

/**
 * lyric_kinetic_hud — 「高燃 HUD」2x~3.8x 字号落差 + 左右青品 RGB 色散 + ⌜⌝⌞⌟ 取景框 + 彗尾涟漪/线框花 HUD + 右上意境短句
 */
export const KineticHudLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    let rafId = 0;
    let simSec = 0;
    let hudAlpha = 1;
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

      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      simSec = forcedSec !== undefined ? forcedSec : simSec + dt * Math.max(0.25, p.motion);
      const t = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? p.clock.getTimeSec() : simSec;
      const beat = computeBeatPulse(t, p.bpm);
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);

      const cx = width * 0.5;
      const cy = height * 0.5;

      // 1. Pooled geometric HUD ornaments: wireframe flower + hex radar + comet ripple
      ctx.save();
      ctx.translate(cx, cy);
      ctx.strokeStyle = hexToRgba(ink.accent, 0.24 + beat * 0.22);
      ctx.lineWidth = 0.85;
      const petalR = Math.min(width, height) * (0.22 + beat * 0.03 + p.chorusEnergy * 0.04);
      for (let k = 0; k < 6; k++) {
        ctx.save();
        ctx.rotate((k / 6) * Math.PI * 2 + t * 0.14);
        ctx.beginPath();
        ctx.ellipse(petalR * 0.42, 0, petalR * 0.42, petalR * 0.16, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Comet ripple ring
      const ripplePhase = (t * 0.85) % 1;
      const rippleR = Math.min(width, height) * (0.14 + ripplePhase * 0.34);
      ctx.strokeStyle = hexToRgba(ink.accent, (1 - ripplePhase) * 0.35);
      ctx.beginPath();
      ctx.arc(0, 0, rippleR, 0, Math.PI * 2);
      ctx.stroke();

      // Orbiting comet dot with tail
      const cometAng = t * 1.4;
      const cometR = Math.min(width, height) * 0.32;
      for (let tail = 0; tail < 10; tail++) {
        const a = cometAng - tail * 0.065;
        ctx.fillStyle = hexToRgba(ink.accent, (1 - tail / 10) * 0.65);
        ctx.beginPath();
        ctx.arc(Math.cos(a) * cometR, Math.sin(a) * cometR * 0.62, 2.8 - tail * 0.22, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 2. Top-left poetic HUD tagline & telemetry readout (clears Cinema Dock & smoothly fades in 5s immersive mode)
      const targetHudAlpha = p.chromeVisible === false ? 0 : 1;
      hudAlpha =
        forcedSec !== undefined
          ? targetHudAlpha
          : hudAlpha + (targetHudAlpha - hudAlpha) * (1 - Math.exp(-dt * 7.5));
      if (hudAlpha > 0.01) {
        const tagline = POETIC_TAGLINES[Math.floor(t / 8) % POETIC_TAGLINES.length];
        ctx.save();
        ctx.globalAlpha = hudAlpha;
        ctx.font = `500 12px "Noto Sans SC", monospace`;
        ctx.textAlign = 'left';
        ctx.fillStyle = hexToRgba(ink.primary, 0.74);
        ctx.fillText(`// ${tagline}`, 34, 80);
        ctx.fillStyle = hexToRgba(ink.accent, 0.84);
        ctx.fillText(`BPM ${Math.round(p.bpm || 112)} · ENERGY ${Math.round((0.35 + p.chorusEnergy * 0.65) * 100)}%`, 34, 98);
        ctx.restore();
      }

      if (!p.showLyrics) {
        ctx.restore();
        return;
      }

      // 3. Kinetic contrast typography (2x ~ 3.8x giant hero emphasis + RGB chromatic aberration)
      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const text = sampled.activeText;
      const splitIdx = text.length > 4 ? Math.max(2, Math.floor(text.length * 0.55)) : text.length;
      const leadPart = text.slice(0, splitIdx);
      const climaxPart = text.slice(splitIdx);

      const fsScale = p.fontScale ?? 1;
      const smallPx = Math.round(Math.min(36, Math.max(22, width * 0.026)) * fsScale);
      const giantPx = Math.round(smallPx * (2.35 + p.chorusEnergy * 0.85 + beat * 0.25));
      const rgbShift = 2.2 + beat * 4.5 + p.chorusEnergy * 3.8;

      const drawChromatic = (str: string, x: number, y: number, font: string, maxW: number) => {
        ctx.font = font;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        // Left Cyan channel
        ctx.fillStyle = `rgba(38, 232, 255, ${(0.55 + beat * 0.25).toFixed(3)})`;
        ctx.fillText(str, x - rgbShift, y, maxW);
        // Right Magenta channel
        ctx.fillStyle = `rgba(255, 58, 168, ${(0.55 + beat * 0.25).toFixed(3)})`;
        ctx.fillText(str, x + rgbShift, y, maxW);
        // Crisp Core channel
        ctx.fillStyle = ink.primary;
        ctx.fillText(str, x, y, maxW);
      };

      const hasTrans = Boolean(sampled.translation);
      const heroShiftY = hasTrans ? -smallPx * 0.42 : 0;
      if (climaxPart) {
        ctx.font = `500 ${smallPx}px "Noto Sans SC", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = ink.secondary;
        ctx.fillText(leadPart, cx, cy + heroShiftY - giantPx * 0.62, width * 0.78);
        drawChromatic(climaxPart, cx, cy + heroShiftY + 8, `900 ${giantPx}px "Noto Sans SC", "Microsoft YaHei", sans-serif`, width * 0.82);
      } else {
        drawChromatic(leadPart, cx, cy + heroShiftY, `900 ${giantPx}px "Noto Sans SC", "Microsoft YaHei", sans-serif`, width * 0.82);
      }

      const transPx = Math.max(16, Math.round(smallPx * 0.82));
      if (hasTrans) {
        ctx.font = `500 ${transPx}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = hexToRgba(ink.primary, 0.86);
        ctx.fillText(sampled.translation, cx, cy + heroShiftY + giantPx * 0.64 + 10, width * 0.76);
      }

      // 4. Spring-animated viewfinder corner brackets ⌜ ⌝ ⌞ ⌟ around unified active lyric + translation block
      const boxW = Math.min(width * 0.78, Math.max(260, (climaxPart || leadPart).length * giantPx * 0.92 + 90));
      const boxH = giantPx * 1.65 + (climaxPart ? smallPx * 1.6 : 24) + (hasTrans ? transPx * 1.6 : 0);
      const spring = 1 + beat * 0.045;
      const bw = boxW * spring;
      const bh = boxH * spring;
      const x0 = cx - bw * 0.5;
      const x1 = cx + bw * 0.5;
      const y0 = cy - bh * 0.52;
      const y1 = cy + bh * 0.48;
      const arm = 20;

      ctx.strokeStyle = hexToRgba(ink.accent, 0.86);
      ctx.lineWidth = 2;
      const brackets: Array<[number, number, number, number]> = [
        [x0, y0, 1, 1],
        [x1, y0, -1, 1],
        [x0, y1, 1, -1],
        [x1, y1, -1, -1],
      ];
      for (const [bx, by, dx, dy] of brackets) {
        ctx.beginPath();
        ctx.moveTo(bx, by + dy * arm);
        ctx.lineTo(bx, by);
        ctx.lineTo(bx + dx * arm, by);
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
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="lyric-layer-kinetic-hud"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
