// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useRef } from 'react';
import { computeEscapementStepCurve } from '@meloharbor/shared';
import { computeBeatPulse, resizeCanvasToParent } from '../backgrounds/bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps } from './lyricLayerTypes';

function drawWireframeGear(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  teeth: number,
  angle: number,
  strokeStyle: string,
  lineWidth = 1.1
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Gear perimeter with crisp trapezoidal teeth
  ctx.beginPath();
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.22;
    const a2 = a0 + step * 0.48;
    const a3 = a0 + step * 0.72;
    const p0x = Math.cos(a0) * innerR;
    const p0y = Math.sin(a0) * innerR;
    if (i === 0) ctx.moveTo(p0x, p0y);
    else ctx.lineTo(p0x, p0y);
    ctx.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR);
    ctx.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
    ctx.lineTo(Math.cos(a3) * innerR, Math.sin(a3) * innerR);
  }
  ctx.closePath();
  ctx.stroke();

  // Concentric calibration rings & radial spokes
  ctx.beginPath();
  ctx.arc(0, 0, innerR * 0.76, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, innerR * 0.24, 0, Math.PI * 2);
  ctx.stroke();

  for (let s = 0; s < 6; s++) {
    const ang = (s / 6) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(ang) * innerR * 0.24, Math.sin(ang) * innerR * 0.24);
    ctx.lineTo(Math.cos(ang) * innerR * 0.76, Math.sin(ang) * innerR * 0.76);
    ctx.stroke();
  }
  ctx.restore();
}

function drawFivePointStarWheel(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  angle: number,
  strokeStyle: string
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? radius : radius * 0.42;
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
    if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

/**
 * lyric_clockwork_astrolabe — 「时计」机械星盘齿合 + 3 点钟指针 + 径向扇形柔焦歌词编舞层
 */
export const ClockworkAstrolabeLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    let rafId = 0;
    let simSec = 0;
    let phaseSec = 0;
    let lastClockSec: number | null = null;
    let smoothBeat = 0;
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

      const playing = p.clock.isPlaying();
      const t = forcedSec !== undefined ? forcedSec : playing ? p.clock.getTimeSec() : simSec;
      if (forcedSec !== undefined) {
        phaseSec = forcedSec;
      } else if (playing) {
        if (lastClockSec !== null) {
          const dc = t - lastClockSec;
          phaseSec += dc >= -0.02 && dc <= 0.15 ? Math.max(0, dc) : dt;
        } else {
          phaseSec += dt;
        }
        lastClockSec = t;
      } else {
        lastClockSec = null;
        phaseSec += dt * 0.72;
      }

      const rawBeat = computeBeatPulse(t, p.bpm);
      smoothBeat =
        forcedSec !== undefined ? rawBeat : smoothBeat + (rawBeat - smoothBeat) * (1 - Math.exp(-dt * 8.5));
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);

      // Left-edge mechanical horology center
      const wheelCx = width * 0.06;
      const wheelCy = height * 0.5;
      const mainR = Math.min(width * 0.34, height * 0.46);

      // Swiss mechanical escapement: crisp advance, gentle overshoot past target tooth, elastic recoil settle
      const rawBpm = p.bpm || 96;
      const tickBpm = rawBpm > 118 ? rawBpm * 0.5 : Math.max(54, rawBpm);
      const tickPos = phaseSec * (tickBpm / 60);
      const stepIdx = Math.floor(tickPos);
      const stepFrac = tickPos - stepIdx;
      const easedStep = computeEscapementStepCurve(stepFrac);
      const starEasedStep = computeEscapementStepCurve(Math.min(1, stepFrac * 1.08));
      const toothStepRad = ((Math.PI * 2) / 36) * Math.max(0.55, Math.min(1.4, p.motion));
      const tickAngle = (stepIdx + easedStep) * toothStepRad;
      const starAngle = (stepIdx + starEasedStep) * toothStepRad * 1.4;

      const wirePrimary = p.lightSurface ? 'rgba(28, 26, 23, 0.34)' : 'rgba(244, 240, 232, 0.30)';
      const wireSoft = p.lightSurface ? 'rgba(28, 26, 23, 0.16)' : 'rgba(244, 240, 232, 0.14)';

      // 1. Interlocking main astrolabe wheel + planetary sub-gears (exact tooth ratios) + 5-point star wheel
      drawWireframeGear(ctx, wheelCx, wheelCy, mainR, mainR * 0.91, 36, tickAngle, wirePrimary, 1.15);
      drawWireframeGear(
        ctx,
        wheelCx + mainR * 0.52,
        wheelCy - mainR * 0.46,
        mainR * 0.34,
        mainR * 0.29,
        18,
        -tickAngle * (36 / 18),
        wireSoft,
        1.0
      );
      drawWireframeGear(
        ctx,
        wheelCx + mainR * 0.48,
        wheelCy + mainR * 0.52,
        mainR * 0.28,
        mainR * 0.23,
        14,
        -tickAngle * (36 / 14),
        wireSoft,
        1.0
      );
      drawFivePointStarWheel(
        ctx,
        wheelCx + mainR * 0.26,
        wheelCy,
        mainR * 0.24,
        starAngle,
        hexToRgba(ink.accent, 0.52)
      );

      // Astrolabe degree tick arc around outer rim
      ctx.strokeStyle = wireSoft;
      ctx.lineWidth = 0.8;
      for (let d = -65; d <= 65; d += 5) {
        const rad = (d * Math.PI) / 180;
        const r0 = mainR * 1.05;
        const r1 = mainR * (d % 15 === 0 ? 1.11 : 1.075);
        ctx.beginPath();
        ctx.moveTo(wheelCx + Math.cos(rad) * r0, wheelCy + Math.sin(rad) * r0);
        ctx.lineTo(wheelCx + Math.cos(rad) * r1, wheelCy + Math.sin(rad) * r1);
        ctx.stroke();
      }

      // 2. Crisp 3-o'clock indicator needle `────>` locked to active horizontal lyric line
      const needleStart = wheelCx + mainR * 0.96;
      const needleEnd = Math.min(width * 0.33, wheelCx + mainR * 1.24);
      ctx.strokeStyle = ink.accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(needleStart, wheelCy);
      ctx.lineTo(needleEnd, wheelCy);
      ctx.stroke();
      ctx.fillStyle = ink.accent;
      ctx.beginPath();
      ctx.moveTo(needleEnd + 7, wheelCy);
      ctx.lineTo(needleEnd - 2, wheelCy - 4.5);
      ctx.lineTo(needleEnd - 2, wheelCy + 4.5);
      ctx.closePath();
      ctx.fill();

      if (!p.showLyrics) {
        ctx.restore();
        return;
      }

      // 3. Radial fanned progressive-blur lyrics rotating smoothly around left wheel axis
      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const lines = sampled.lines;
      const activeIdx = sampled.activeIdx;
      const textOriginX = needleEnd + 24;
      const maxTextW = Math.max(240, width - textOriginX - 56);

      const fsScale = p.fontScale ?? 1;
      const glowScale = p.glowScale ?? 1;
      const blurScale = p.blurScale ?? 1;

      if (lines.length === 0) {
        ctx.font = `600 ${Math.round(Math.min(58, width * 0.044) * fsScale)}px "Songti SC", "Noto Serif SC", Georgia, serif`;
        ctx.fillStyle = ink.primary;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(sampled.trackTitle, textOriginX, wheelCy, maxTextW);
        ctx.font = `400 ${Math.round(20 * fsScale)}px "Noto Sans SC", sans-serif`;
        ctx.fillStyle = ink.secondary;
        ctx.fillText(sampled.trackArtist, textOriginX, wheelCy + Math.round(48 * fsScale), maxTextW);
      } else {
        const centerIdx = activeIdx >= 0 ? activeIdx : 0;
        for (let offset = -3; offset <= 3; offset++) {
          const idx = centerIdx + offset;
          if (idx < 0 || idx >= lines.length) continue;
          const line = lines[idx];
          const smoothOffset = offset - (offset === 0 ? 0 : sampled.lineProgress * 0.14);
          const angleDeg = smoothOffset * 14.5;
          const dist = Math.abs(offset);
          const isCurrent = offset === 0;
          const fontSize = isCurrent
            ? Math.round(Math.min(58, Math.max(32, width * 0.042)) * fsScale * (1 + smoothBeat * 0.022 + p.chorusEnergy * 0.05))
            : Math.round(Math.min(34, Math.max(20, width * 0.025)) * fsScale);
          const alpha = isCurrent ? 0.98 : Math.max(0.18, 0.64 - dist * 0.16);

          ctx.save();
          ctx.translate(wheelCx, wheelCy);
          ctx.rotate((angleDeg * Math.PI) / 180);
          ctx.translate(textOriginX - wheelCx, 0);

          if (!isCurrent && dist >= 1 && blurScale > 0.05) {
            ctx.filter = `blur(${(dist * 1.35 * blurScale).toFixed(1)}px)`;
          }
          ctx.font = `${isCurrent ? 600 : 400} ${fontSize}px "Songti SC", "Noto Serif SC", "PingFang SC", serif`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.globalAlpha = alpha;
          ctx.fillStyle = isCurrent ? ink.primary : ink.secondary;
          if (isCurrent) {
            ctx.shadowColor = hexToRgba(ink.accent, Math.min(1, 0.36 * glowScale));
            ctx.shadowBlur = 18 * glowScale;
          }
          const hasTrans = Boolean(line.translation);
          ctx.fillText(line.text, 0, hasTrans ? -fontSize * 0.22 : 0, maxTextW);

          if (hasTrans && line.translation) {
            ctx.shadowBlur = isCurrent ? 10 * glowScale : 0;
            ctx.font = `${isCurrent ? 500 : 400} ${Math.round(fontSize * 0.46)}px "Noto Sans SC", sans-serif`;
            ctx.fillStyle = isCurrent ? hexToRgba(ink.primary, 0.88) : ink.secondary;
            ctx.fillText(line.translation, 0, fontSize * 0.44, maxTextW);
          }
          ctx.restore();
        }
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
      data-testid="lyric-layer-clockwork-astrolabe"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
