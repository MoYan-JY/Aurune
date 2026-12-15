// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { computeEscapementStepCurve } from '@meloharbor/shared';
import { computeBeatPulse, resizeCanvasToParent } from '../backgrounds/bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps } from './lyricLayerTypes';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { getCustomFontRevision } from '../../utils/customFontLoader';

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
    let smoothLineIdx = 0;
    let lineIdxInitialized = false;
    let lastTrackKey = '';
    let lastTs = performance.now();
    let lastPaintedMs = 0;
    let lastPausedSig = '';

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
      const playing = p.clock.isPlaying();
      const dt =
        forcedSec !== undefined
          ? 1 / 60
          : playing
            ? Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000))
            : 0;
      lastTs = now;
      simSec = forcedSec !== undefined ? forcedSec : simSec + dt * Math.max(0.25, p.motion);

      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);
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
        // Frozen cleanly on pause (zero gear creep when paused!)
        lastClockSec = null;
      }

      const rawBeat = computeBeatPulse(t, p.bpm);
      smoothBeat =
        forcedSec !== undefined ? rawBeat : smoothBeat + (rawBeat - smoothBeat) * (1 - Math.exp(-dt * 8.5));
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);

      // Left-edge mechanical horology center (compact on portrait phones so right-side lyrics never clip!)
      const isPortrait = width < height * 0.92;
      const wheelCx = isPortrait ? -width * 0.04 : width * 0.06;
      const wheelCy = isPortrait ? height * 0.4 : height * 0.5;
      const mainR = isPortrait
        ? Math.min(width * 0.24, height * 0.24)
        : Math.min(width * 0.34, height * 0.46);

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
      const needleEnd = Math.min(width * (isPortrait ? 0.24 : 0.33), wheelCx + mainR * 1.24);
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
      const textOriginX = needleEnd + (isPortrait ? 14 : 24);
      const maxTextW = Math.max(120, width - textOriginX - (isPortrait ? 18 : 56));

      const fsScale = p.fontScale ?? 1;
      const glowScale = p.glowScale ?? 1;

      if (lines.length === 0) {
        ctx.font = `600 ${Math.round(Math.min(58, width * 0.044) * fsScale)}px ${sampled.fontCss}`;
        ctx.fillStyle = ink.primary;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(sampled.trackTitle, textOriginX, wheelCy, maxTextW);
        ctx.font = `400 ${Math.round(20 * fsScale)}px ${sampled.fontCss}`;
        ctx.fillStyle = ink.secondary;
        ctx.fillText(sampled.trackArtist, textOriginX, wheelCy + Math.round(48 * fsScale), maxTextW);
      } else {
        const targetIdx = activeIdx >= 0 ? activeIdx : 0;
        const trackKey = `${sampled.trackTitle}|${sampled.trackArtist}|${lines.length}`;
        if (
          forcedSec !== undefined ||
          !lineIdxInitialized ||
          trackKey !== lastTrackKey ||
          Math.abs(targetIdx - smoothLineIdx) > 4
        ) {
          smoothLineIdx = targetIdx;
          lineIdxInitialized = true;
          lastTrackKey = trackKey;
        } else if (dt > 0) {
          const glideAlpha = 1 - Math.exp(-dt * 8.2);
          smoothLineIdx += (targetIdx - smoothLineIdx) * glideAlpha;
          if (Math.abs(targetIdx - smoothLineIdx) < 0.0008) {
            smoothLineIdx = targetIdx;
          }
        }

        const baseHeroPx = Math.round(Math.min(56, Math.max(32, width * 0.042)) * fsScale);
        const minIdx = Math.max(0, Math.floor(smoothLineIdx) - 4);
        const maxIdx = Math.min(lines.length - 1, Math.ceil(smoothLineIdx) + 4);

        // Zero ctx.filter blur & zero ctx.shadowBlur (was causing 80%+ GPU via 420 fullscreen Gaussian passes/sec!)
        for (let idx = minIdx; idx <= maxIdx; idx++) {
          const line = lines[idx];
          const rel = idx - smoothLineIdx;
          const absRel = Math.abs(rel);
          if (absRel > 3.5) continue;

          const angleDeg = rel * 13.8;
          const focus = Math.exp(-absRel * absRel * 2.5);
          const edgeFade = Math.max(0, Math.min(1, (3.5 - absRel) / 0.85));
          const alpha = (0.12 + focus * 0.88) * edgeFade;
          if (alpha < 0.015) continue;

          const scale = (0.58 + focus * 0.42) * (1 + focus * (smoothBeat * 0.014 + p.chorusEnergy * 0.03));
          const scaledMaxW = maxTextW / Math.max(0.4, scale);

          ctx.save();
          ctx.translate(wheelCx, wheelCy);
          ctx.rotate((angleDeg * Math.PI) / 180);
          ctx.translate(textOriginX - wheelCx, 0);
          ctx.scale(scale, scale);

          ctx.font = `${focus > 0.55 ? 700 : 400} ${baseHeroPx}px ${sampled.fontCss}`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          const hasTrans = Boolean(line.translation);
          const lineY = hasTrans ? -baseHeroPx * 0.32 : 0;

          if (idx === targetIdx && focus > 0.65) {
            // Crisp character-by-character vocal highlight ("一个字一个字地亮起") without shadowBlur!
            const chars = Array.from(line.text);
            const totalW = ctx.measureText(line.text).width;
            const fit = Math.min(1, scaledMaxW / Math.max(1, totalW));
            const charFloat = sampled.activeCharFloat;
            const activeCharIdx = Math.min(chars.length - 1, Math.max(0, Math.floor(charFloat)));
            ctx.save();
            ctx.scale(fit, fit);
            let cx = 0;
            for (let c = 0; c < chars.length; c++) {
              const cw = ctx.measureText(chars[c]).width;
              const charProg = Math.max(0, Math.min(1, charFloat - c));
              const isCur = c === activeCharIdx;
              const isSung = charProg >= 0.04;
              const popY = isCur ? -4 * Math.sin(Math.min(1, charProg) * Math.PI * 0.8 + 0.2) : 0;

              if (isCur && glowScale > 0.05) {
                ctx.lineJoin = 'round';
                ctx.lineWidth = 4;
                ctx.strokeStyle = hexToRgba(ink.accent, Math.min(0.45, 0.32 * glowScale));
                ctx.globalAlpha = alpha;
                ctx.strokeText(chars[c], cx, lineY + popY);
              }
              ctx.globalAlpha = isSung ? alpha : alpha * 0.42;
              ctx.fillStyle = isCur ? '#ffffff' : ink.primary;
              ctx.fillText(chars[c], cx, lineY + popY);
              cx += cw;
            }
            ctx.restore();
          } else {
            ctx.globalAlpha = alpha;
            ctx.fillStyle = focus > 0.45 ? ink.primary : ink.secondary;
            ctx.fillText(line.text, 0, lineY, scaledMaxW);
          }

          if (hasTrans && line.translation) {
            const transPx = Math.round(baseHeroPx * 0.42);
            ctx.font = `${focus > 0.55 ? 500 : 400} ${transPx}px ${sampled.fontCss}`;
            ctx.globalAlpha = alpha * 0.85;
            ctx.fillStyle = focus > 0.45 ? ink.primary : ink.secondary;
            ctx.fillText(line.translation, 0, baseHeroPx * 0.56, scaledMaxW);
          }
          ctx.restore();
        }
      }

      ctx.restore();
    };

    const loop = (nowMs = performance.now()) => {
      const p = latestRef.current;
      if (p.active && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (typeof document !== 'undefined' && document.hidden) return;
        const playing = p.clock.isPlaying();
        if (!playing && lastPaintedMs > 0) {
          const stNow = usePlayerStore.getState();
          const tSec = Math.round(p.clock.getTimeSec() * 10);
          const sig = `${tSec}|${stNow.currentTrack?.trackId ?? ''}|${stNow.lyrics?.lines.length ?? 0}|${stNow.activeLyricIndex}|${p.themeAccent}|${p.fontScale}|${stNow.settings.visual.lyricFontFamily ?? 'system_sans'}|${getCustomFontRevision()}|${canvasRef.current?.clientWidth}x${canvasRef.current?.clientHeight}`;
          if (sig === lastPausedSig) {
            lastTs = nowMs;
            return;
          }
          lastPausedSig = sig;
        } else if (playing) {
          lastPausedSig = '';
          const minMs = p.qualityTier === 'eco' ? 33 : 20; // Silky 50/30fps -> <10% GPU
          if (lastPaintedMs > 0 && nowMs - lastPaintedMs < minMs) return;
        }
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
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="lyric-layer-clockwork-astrolabe"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
