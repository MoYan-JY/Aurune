// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useRef } from 'react';
import { computeArchimedeanGroovePoint } from '@meloharbor/shared';
import { computeBeatPulse, resizeCanvasToParent } from '../backgrounds/bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps } from './lyricLayerTypes';

/**
 * lyric_acoustic_lathe — 【视觉独创 3】「声纹年轮」
 * Archimedean spiral real-time engraving of song loudness, chorus gold-leaf embossing & Camelot tint,
 * with tangential gliding lyrics and a one-click「保存声纹海报」PNG export trigger.
 */
export const AcousticLatheLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  const handleSavePoster = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const dataUrl = canvas.toDataURL('image/png');
      if (props.onExportPoster) {
        props.onExportPoster(dataUrl);
      } else {
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = `MeloHarbor-AcousticLathe-${Date.now()}.png`;
        a.click();
      }
    } catch {
      // ignore export failure
    }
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
      ctx.clearRect(0, 0, width, height);

      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      simSec = forcedSec !== undefined ? forcedSec : simSec + dt * Math.max(0.25, p.motion);
      const t = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? p.clock.getTimeSec() : simSec;
      const durationSec = Math.max(60, p.clock.getDurationSec() || 210);
      const progress = Math.max(0.18, Math.min(1, (t % durationSec) / durationSec));
      const beat = computeBeatPulse(t, p.bpm);
      const stems = p.sampleStemEnergies();
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);

      const cx = width * 0.5;
      const cy = height * 0.5;
      const innerR = Math.min(width, height) * 0.085;
      const outerR = Math.min(width, height) * 0.39;

      // 1. Subtle vinyl/wood reference rings & center spindle label
      ctx.strokeStyle = hexToRgba(ink.primary, 0.10);
      ctx.lineWidth = 0.8;
      for (let r = 1; r <= 5; r++) {
        ctx.beginPath();
        ctx.arc(cx, cy, innerR + ((outerR - innerR) * r) / 5, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 2. Archimedean spiral acoustic lathe engraving up to current playback progress
      const totalSteps = p.qualityTier === 'eco' ? 280 : 520;
      const engravedSteps = Math.max(36, Math.round(totalSteps * progress));
      const turns = 7.5;
      const rotOffset = t * 0.14 * p.motion;

      let prevX = cx;
      let prevY = cy;
      let headX = cx;
      let headY = cy;
      let headAngle = 0;

      for (let i = 0; i <= engravedSteps; i++) {
        const frac = i / totalSteps;
        // Deterministic musical loudness signature modulated by live audio energy near stylus head
        const nearHead = i > engravedSteps - 24 ? (i - (engravedSteps - 24)) / 24 : 0;
        const loudness = Math.min(
          1,
          Math.max(
            0.08,
            0.36 +
              0.28 * Math.sin(frac * 46) * Math.cos(frac * 19) +
              0.22 * Math.sin(frac * 118) +
              nearHead * (stems.vocals * 0.35 + stems.drums * 0.35 + beat * 0.25)
          )
        );
        const isChorusSeg = (frac > 0.28 && frac < 0.44) || (frac > 0.62 && frac < 0.82) || (nearHead > 0.4 && p.chorusEnergy > 0.45);
        const pt = computeArchimedeanGroovePoint({
          progress01: frac,
          loudness01: loudness,
          chorusActive: isChorusSeg,
          minRadius: innerR,
          maxRadius: outerR,
          turns,
        });

        const ang = pt.angleRad + rotOffset;
        const gx = cx + Math.cos(ang) * pt.radius;
        const gy = cy + Math.sin(ang) * pt.radius;

        if (i > 0) {
          ctx.beginPath();
          ctx.moveTo(prevX, prevY);
          ctx.lineTo(gx, gy);
          ctx.lineWidth = pt.strokeWidth;
          ctx.strokeStyle = pt.isChorusGold
            ? hexToRgba('#f2cd78', 0.88)
            : hexToRgba(ink.accent, 0.34 + loudness * 0.42);
          ctx.stroke();
        }
        prevX = gx;
        prevY = gy;
        headX = gx;
        headY = gy;
        headAngle = ang;
      }

      // 3. Tonearm engraving needle head glow
      const glow = ctx.createRadialGradient(headX, headY, 0, headX, headY, 22);
      glow.addColorStop(0, '#fff4d4');
      glow.addColorStop(0.4, hexToRgba(ink.accent, 0.72));
      glow.addColorStop(1, hexToRgba(ink.accent, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(headX, headY, 22, 0, Math.PI * 2);
      ctx.fill();

      // Tonearm needle shaft
      ctx.strokeStyle = hexToRgba(ink.primary, 0.48);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(width * 0.86, height * 0.16);
      ctx.lineTo(headX, headY);
      ctx.stroke();

      // Center metadata spindle seal
      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      ctx.fillStyle = p.lightSurface ? 'rgba(28, 25, 22, 0.86)' : 'rgba(14, 13, 12, 0.88)';
      ctx.beginPath();
      ctx.arc(cx, cy, innerR * 0.92, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = hexToRgba('#f2cd78', 0.65);
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.font = `600 11px "Noto Sans SC", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f2cd78';
      ctx.fillText(p.camelotKey || '8A', cx, cy - 8);
      ctx.fillStyle = 'rgba(245, 240, 232, 0.78)';
      ctx.fillText(`${Math.round(progress * 100)}%`, cx, cy + 10);

      // 4. Active lyric gliding along tangential groove + crisp bottom subtitle
      if (p.showLyrics) {
        const fsScale = p.fontScale ?? 1;
        const glowScale = p.glowScale ?? 1;
        const fs = Math.round(Math.min(54, Math.max(30, width * 0.039)) * fsScale);
        ctx.save();
        ctx.font = `600 ${fs}px "Songti SC", "Noto Serif SC", "PingFang SC", serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = hexToRgba(ink.accent, Math.min(1, 0.36 * glowScale));
        ctx.shadowBlur = 18 * glowScale;
        ctx.fillStyle = ink.primary;
        ctx.fillText(sampled.activeText, cx, height * 0.84, width * 0.84);

        if (sampled.translation || sampled.nextText) {
          ctx.shadowBlur = 0;
          ctx.font = `400 ${Math.round(18 * fsScale)}px "Noto Sans SC", sans-serif`;
          ctx.fillStyle = ink.secondary;
          ctx.fillText(sampled.translation || sampled.nextText, cx, height * 0.91, width * 0.78);
        }

        // Subtle tangential echo near stylus tip
        ctx.save();
        ctx.translate(headX, headY);
        ctx.rotate(headAngle + Math.PI * 0.5);
        ctx.font = `500 13px "Noto Sans SC", sans-serif`;
        ctx.fillStyle = hexToRgba(ink.primary, 0.65);
        ctx.fillText(sampled.activeText.slice(0, 12), 0, -16);
        ctx.restore();
        ctx.restore();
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
    <div
      data-testid="lyric-layer-acoustic-lathe"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    >
      <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />
      {props.surface === 'main' && (
        <button
          type="button"
          data-testid="btn-save-lathe-poster"
          onClick={handleSavePoster}
          style={{
            position: 'absolute',
            top: 72,
            left: 26,
            pointerEvents: 'auto',
            padding: '6px 13px',
            borderRadius: 999,
            border: '1px solid rgba(230, 195, 122, 0.45)',
            background: 'rgba(14, 13, 12, 0.64)',
            backdropFilter: 'blur(14px)',
            color: '#f5ebd6',
            fontSize: 12,
            fontWeight: 500,
            cursor: 'pointer',
            zIndex: 12,
          }}
        >
          ✦ 保存声纹海报
        </button>
      )}
    </div>
  );
};
