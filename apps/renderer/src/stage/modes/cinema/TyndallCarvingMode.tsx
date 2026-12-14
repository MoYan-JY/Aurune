// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { createSeededRng, hashLayoutSeed } from '../../core/layoutPacker';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import {
  clamp01,
  easeOutExpo,
  evaluateBlindsLightFactor,
  sampleQuadBezier,
  selectTyndallRig,
  type TyndallRigKind,
} from './cinemaModeKernels';
import {
  buildCinemaPalette,
  drawCinemaWhisperPreview,
  drawLiquidSilkBackdrop,
  drawSoftLuminousText,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';

interface MorphGlyph {
  char: string;
  x0: number;
  y0: number;
  cx: number;
  cy: number;
  x1: number;
  y1: number;
  delay: number;
}

function drawStarburst(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number): void {
  if (alpha <= 0.02) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = `rgba(255, 250, 238, ${alpha.toFixed(3)})`;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x - r, y);
  ctx.lineTo(x + r, y);
  ctx.moveTo(x, y - r * 0.85);
  ctx.lineTo(x, y + r * 0.85);
  ctx.stroke();
  ctx.restore();
}

function drawVolumetricRig(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  rig: TyndallRigKind,
  timeSec: number,
  accentHex: string,
  energy: number
): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  if (rig === 'prism_rainbow') {
    const colors = [
      'rgba(255, 92, 92, 0.20)',
      'rgba(255, 206, 84, 0.22)',
      'rgba(86, 232, 168, 0.20)',
      'rgba(78, 178, 255, 0.22)',
      'rgba(176, 108, 255, 0.18)',
    ];
    const sweepX = w * (0.42 + Math.sin(timeSec * 0.35) * 0.14);
    for (let i = 0; i < colors.length; i++) {
      ctx.fillStyle = colors[i];
      ctx.beginPath();
      const ox = (i - 2) * 34;
      ctx.moveTo(sweepX + ox - 36, -20);
      ctx.lineTo(sweepX + ox + 36, -20);
      ctx.lineTo(sweepX + ox - w * 0.22 + 90, h + 20);
      ctx.lineTo(sweepX + ox - w * 0.22 - 90, h + 20);
      ctx.closePath();
      ctx.fill();
    }
  } else if (rig === 'top_god_ray') {
    const gx = w * (0.5 + Math.sin(timeSec * 0.28) * 0.08);
    const grad = ctx.createLinearGradient(gx, 0, gx, h);
    grad.addColorStop(0, `rgba(255, 244, 214, ${(0.34 + energy * 0.14).toFixed(3)})`);
    grad.addColorStop(0.55, hexToRgba(accentHex, 0.16 + energy * 0.08));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(gx - w * 0.09, 0);
    ctx.lineTo(gx + w * 0.09, 0);
    ctx.lineTo(gx + w * 0.24, h);
    ctx.lineTo(gx - w * 0.24, h);
    ctx.closePath();
    ctx.fill();
  } else if (rig === 'dual_uplight') {
    for (const side of [-1, 1]) {
      const bx = w * (0.5 + side * 0.24);
      const grad = ctx.createLinearGradient(bx, h, w * 0.5, 0);
      grad.addColorStop(0, hexToRgba(accentHex, 0.34 + energy * 0.14));
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(bx - 52, h);
      ctx.lineTo(bx + 52, h);
      ctx.lineTo(w * 0.5 + side * 180, 0);
      ctx.lineTo(w * 0.5 - side * 180, 0);
      ctx.closePath();
      ctx.fill();
    }
  } else if (rig === 'constellation_orb') {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const r = Math.min(w, h) * (0.22 + energy * 0.04);
    const pts: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + timeSec * 0.25;
      const b = Math.sin(i * 1.7 + timeSec * 0.4);
      pts.push({ x: cx + Math.cos(a) * r * (0.72 + b * 0.28), y: cy + Math.sin(a) * r * 0.85 });
    }
    ctx.strokeStyle = hexToRgba(accentHex, 0.22);
    ctx.lineWidth = 0.9;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        if (Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) < r * 0.95) {
          ctx.beginPath();
          ctx.moveTo(pts[i].x, pts[i].y);
          ctx.lineTo(pts[j].x, pts[j].y);
          ctx.stroke();
        }
      }
    }
  } else if (rig === 'concentric_ripples') {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxR = Math.min(w, h) * 0.44;
    for (let i = 0; i < 6; i++) {
      const f = ((timeSec * 0.22 + i / 6) % 1);
      const alpha = Math.sin(f * Math.PI) * (0.28 + energy * 0.14);
      ctx.strokeStyle = `rgba(255, 240, 206, ${alpha.toFixed(3)})`;
      ctx.lineWidth = 10 + f * 18;
      ctx.beginPath();
      ctx.arc(cx, cy, f * maxR, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (rig === 'blinds_slats') {
    const sx = w * 0.08;
    const sy = h * 0.06;
    // Anamorphic point flare at top-left source
    const flare = ctx.createRadialGradient(sx, sy, 2, sx, sy, 90);
    flare.addColorStop(0, 'rgba(255, 250, 236, 0.92)');
    flare.addColorStop(0.3, hexToRgba(accentHex, 0.36));
    flare.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = flare;
    ctx.fillRect(0, 0, w, h);

    // 9 diagonal Venetian blind rays
    for (let i = 0; i < 9; i++) {
      const ang = 0.22 + i * 0.115 + Math.sin(timeSec * 0.3) * 0.02;
      const spread = 0.038;
      const len = Math.hypot(w, h) * 1.15;
      const grad = ctx.createLinearGradient(sx, sy, sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
      grad.addColorStop(0, 'rgba(255, 246, 224, 0.26)');
      grad.addColorStop(0.65, hexToRgba(accentHex, 0.10));
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + Math.cos(ang - spread) * len, sy + Math.sin(ang - spread) * len);
      ctx.lineTo(sx + Math.cos(ang + spread) * len, sy + Math.sin(ang + spread) * len);
      ctx.closePath();
      ctx.fill();
    }
  } else {
    // Aurora astrolabe + 6 spectral curtain columns
    const hues = [0, 38, 65, 145, 200, 270];
    for (let i = 0; i < hues.length; i++) {
      const lx = w * (0.2 + (i / (hues.length - 1)) * 0.6);
      const grad = ctx.createLinearGradient(lx, 0, lx, h);
      grad.addColorStop(0, `hsla(${hues[i]}, 85%, 68%, 0.18)`);
      grad.addColorStop(0.5, `hsla(${hues[i]}, 85%, 62%, 0.12)`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(lx - 2, 0, 4, h);
    }
  }
  ctx.restore();
}

/**
 * Cinema Stage Mode 03: `tyndall_carving` (绘光刻词)
 * 7 rotating theatrical volumetric god-ray rigs, screen-space multiplicative light carving
 * (dim carved outlines ignite to HDR white + starbursts), and constellation Bezier filament
 * morphing trails between horizontal and vertical phrases.
 */
export const TyndallCarvingMode: React.FC<StageModeRendererProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    if (!props.active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const audioFilter = new AudioEnvelopeFilter();
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let lastTrackId = '';
    let lastLineIdx = -999;
    let transitionStartSec = -10;
    let morphGlyphs: MorphGlyph[] = [];
    let prevPositions: Array<{ char: string; x: number; y: number }> = [];
    let rafId = 0;

    // Pre-seed 90 floating dust motes
    const dustRng = createSeededRng(202603);
    const dust = Array.from({ length: 90 }, () => ({
      nx: dustRng(),
      ny: dustRng(),
      vx: (dustRng() - 0.5) * 0.014,
      vy: -0.008 - dustRng() * 0.015,
      r: 0.9 + dustRng() * 1.9,
      phase: dustRng() * Math.PI * 2,
    }));

    const render = (nowMs: number) => {
      const p = propsRef.current;
      if (!p.active) return;
      if (shouldSkipCinemaFrame(p.surface, p.qualityTier, nowMs, lastPaintedRef, true)) {
        rafId = requestAnimationFrame(render);
        return;
      }
      const { w, h, dpr } = syncCanvasSize(canvas, p.qualityTier, p.surface);
      const { timeSec, dtSec } = resolveCinemaFrameTime(
        p.surface,
        p.clock,
        nowMs,
        lastNowRef,
        simElapsedRef,
        p.tuning.speed
      );
      const audio = sampleCinemaAudio(audioFilter, timeSec, dtSec, p.chorusActive, p.tuning.intensity, p.surface);
      const pal = buildCinemaPalette(p.themeAccent);
      const lyricState = sampleStageModeLyrics(p, timeSec);

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 1. Smoky Celestial Void Backdrop
      drawLiquidSilkBackdrop(ctx, w, h, timeSec * 0.65, pal, audio, {
        transparentBg: p.transparentBg,
        intensity: p.tuning.intensity * 0.55,
        ridgeHighlight: 0.16,
        darkness: 0.45,
      });

      const lineIdx = Math.max(0, lyricState.activeIdx);
      const isInterlude = !lyricState.activeLine;
      const rig = selectTyndallRig(lineIdx, isInterlude);
      const isVertical = lineIdx % 2 === 1;

      // 2. Active Volumetric Lighting Rig
      drawVolumetricRig(ctx, w, h, rig, timeSec, pal.accentHex, audio.chorusEnergy + audio.bass * 0.4);

      // 3. Floating Illuminated Dust Motes
      const dustCount = p.qualityTier === 'eco' ? 35 : p.qualityTier === 'balanced' ? 60 : 90;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < dustCount; i++) {
        const d = dust[i];
        const nx = (d.nx + d.vx * timeSec + 10) % 1;
        const ny = (d.ny + d.vy * timeSec + 10) % 1;
        const twinkle = 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin(timeSec * 2.2 + d.phase), 2);
        const lit = rig === 'blinds_slats' ? evaluateBlindsLightFactor(nx, ny, timeSec) : 0.75;
        ctx.fillStyle = `rgba(255, 248, 232, ${(twinkle * lit * 0.65).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(nx * w, ny * h, d.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 4. Compute Current Glyph Layout + Trigger Constellation Filament Morph on Line Change
      const charStates = lyricState.charStates;
      const chars = charStates.length > 0 ? charStates.map((cs) => cs.char) : Array.from(lyricState.activeText);
      const isPortrait = w < h * 0.92;
      const rawBaseFont = Math.round(Math.min(w, h) * (isVertical ? 0.068 : 0.072) * p.tuning.fontScale);
      const portraitStep = isVertical
        ? Math.min(rawBaseFont * 1.18, (h * (isPortrait ? 0.48 : 0.72)) / Math.max(1, chars.length))
        : Math.min(rawBaseFont * 1.16, (w * 0.82) / Math.max(1, chars.length));
      const baseFont = Math.max(13, Math.min(rawBaseFont, Math.floor(portraitStep * 0.92)));
      const rng = createSeededRng(hashLayoutSeed(lineIdx, lyricState.activeText));
      const targetPos = chars.map((ch, idx) => {
        const scaleJitter = 0.88 + rng() * (isPortrait ? 0.22 : 0.42);
        if (isVertical) {
          const step = Math.min(baseFont * 1.18, (h * (isPortrait ? 0.48 : 0.72)) / Math.max(1, chars.length));
          const sy = h * (isPortrait ? 0.40 : 0.5) - ((chars.length - 1) * step) * 0.5;
          return { char: ch, x: w * 0.5 + (rng() - 0.5) * 10, y: sy + idx * step, scale: scaleJitter };
        }
        const step = Math.min(baseFont * 1.16, (w * 0.82) / Math.max(1, chars.length));
        const sx = w * 0.5 - ((chars.length - 1) * step) * 0.5;
        return { char: ch, x: sx + idx * step, y: h * (isPortrait ? 0.44 : 0.52) + (rng() - 0.5) * 12, scale: scaleJitter };
      });

      if (lyricState.trackId !== lastTrackId) {
        lastTrackId = lyricState.trackId;
        lastLineIdx = -999;
        transitionStartSec = -10;
        morphGlyphs = [];
        prevPositions = [];
      }
      if (lineIdx !== lastLineIdx) {
        if (prevPositions.length > 0 && p.motion > 0.25) {
          const mRng = createSeededRng(hashLayoutSeed(lineIdx, 'morph'));
          morphGlyphs = targetPos.map((tp, i) => {
            const src = prevPositions[i % prevPositions.length];
            const midX = (src.x + tp.x) * 0.5 + (mRng() - 0.5) * w * 0.32;
            const midY = (src.y + tp.y) * 0.5 + (mRng() - 0.5) * h * 0.32;
            return {
              char: tp.char,
              x0: src.x,
              y0: src.y,
              cx: midX,
              cy: midY,
              x1: tp.x,
              y1: tp.y,
              delay: (i / Math.max(1, targetPos.length)) * 0.16,
            };
          });
          transitionStartSec = timeSec;
        }
        lastLineIdx = lineIdx;
        prevPositions = targetPos.map((tp) => ({ char: tp.char, x: tp.x, y: tp.y }));
      }

      if (p.showLyrics) {
        // Giant faint hollow background echo word
        ctx.save();
        ctx.font = `300 ${Math.round(baseFont * 3.1)}px ${lyricState.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.translate(w * 0.5, h * 0.48);
        ctx.rotate(-0.14);
        ctx.strokeStyle = 'rgba(255, 250, 240, 0.08)';
        ctx.lineWidth = 1.2;
        ctx.strokeText(lyricState.activeText.slice(0, 4), 0, 0);
        ctx.restore();

        // Previous & next line quiet flanking echoes (3-line spatial queue)
        ctx.save();
        ctx.font = `300 ${Math.round(baseFont * 0.46)}px ${lyricState.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(232, 236, 244, 0.24)';
        if (lyricState.prevText) {
          ctx.fillText(lyricState.prevText, isVertical ? w * 0.68 : w * 0.5, isVertical ? h * 0.48 : h * 0.34);
        }
        ctx.fillStyle = 'rgba(232, 236, 244, 0.16)';
        if (lyricState.nextText) {
          ctx.fillText(lyricState.nextText, isVertical ? w * 0.32 : w * 0.5, isVertical ? h * 0.54 : h * 0.72);
        }
        ctx.restore();

        // Constellation Bezier Filament Morph Trails during line switch (first 0.75s)
        const transAge = timeSec - transitionStartSec;
        if (transAge >= 0 && transAge < 0.78 && morphGlyphs.length > 0) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          for (const mg of morphGlyphs) {
            const localT = easeOutExpo(clamp01((transAge - mg.delay) / 0.58));
            const trailAlpha = Math.sin(localT * Math.PI) * 0.55;
            if (trailAlpha > 0.02) {
              ctx.strokeStyle = `rgba(255, 250, 240, ${trailAlpha.toFixed(3)})`;
              ctx.lineWidth = 1.1;
              ctx.beginPath();
              for (let s = 0; s <= 10; s++) {
                const st = Math.max(0, localT - (1 - s / 10) * 0.38);
                const pt = sampleQuadBezier(mg.x0, mg.y0, mg.cx, mg.cy, mg.x1, mg.y1, st);
                if (s === 0) ctx.moveTo(pt.x, pt.y);
                else ctx.lineTo(pt.x, pt.y);
              }
              ctx.stroke();
            }
          }
          ctx.restore();
        }

        // Main Carved-by-Light Glyphs locked 1:1 to CanonicalCharTimeline `charStates` (True-Sync v2.2: ZERO pre-lighting!)
        for (let i = 0; i < targetPos.length; i++) {
          const tp = targetPos[i];
          let gx = tp.x;
          let gy = tp.y;
          if (transAge >= 0 && transAge < 0.72 && morphGlyphs[i]) {
            const mg = morphGlyphs[i];
            const localT = easeOutExpo(clamp01((transAge - mg.delay) / 0.55));
            const pt = sampleQuadBezier(mg.x0, mg.y0, mg.cx, mg.cy, mg.x1, mg.y1, localT);
            gx = pt.x;
            gy = pt.y;
          }

          const cs = charStates[i];
          const isCurrent = Boolean(cs?.isActive);
          const isLit = Boolean(cs ? cs.isSung || cs.isActive || cs.progress01 > 0.005 : false);
          const beamLit =
            rig === 'blinds_slats'
              ? evaluateBlindsLightFactor(gx / Math.max(1, w), gy / Math.max(1, h), timeSec)
              : 1;
          const sz = Math.round(baseFont * tp.scale * (isCurrent ? 1.12 : 1));

          ctx.save();
          ctx.font = `${isLit ? 500 : 300} ${sz}px ${lyricState.fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          if (!isLit) {
            // Unlit carved outline glyph waiting in shadow
            ctx.strokeStyle = `rgba(235, 240, 248, ${(0.28 * beamLit).toFixed(3)})`;
            ctx.lineWidth = 1;
            ctx.strokeText(tp.char, gx, gy);
          } else {
            drawSoftLuminousText(ctx, tp.char, gx, gy, {
              color: '#fffdf8',
              glowColor: hexToRgba(pal.accentHex, 0.95),
              glowStrength: (isCurrent ? 1.45 : 0.72) * beamLit * p.tuning.glow,
              alpha: clamp01(0.45 + 0.55 * beamLit),
            });
            if (isCurrent) {
              drawStarburst(ctx, gx, gy - sz * 0.25, 16 + audio.beatImpulse * 14, 0.78 * beamLit);
            }
          }
          ctx.restore();
        }
      }

      // 5. Cinema Viewfinder Corners & Side Diamonds
      ctx.save();
      ctx.strokeStyle = 'rgba(240, 244, 250, 0.28)';
      ctx.lineWidth = 1;
      const m = 28;
      const arm = 18;
      const corners: Array<[number, number, number, number]> = [
        [m, m, 1, 1],
        [w - m, m, -1, 1],
        [m, h - m, 1, -1],
        [w - m, h - m, -1, -1],
      ];
      for (const [cx, cy, dx, dy] of corners) {
        ctx.beginPath();
        ctx.moveTo(cx + dx * arm, cy);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx, cy + dy * arm);
        ctx.stroke();
      }
      for (const sx of [m + 4, w - m - 4]) {
        ctx.beginPath();
        ctx.moveTo(sx, h * 0.5 - 5);
        ctx.lineTo(sx + 5, h * 0.5);
        ctx.lineTo(sx, h * 0.5 + 5);
        ctx.lineTo(sx - 5, h * 0.5);
        ctx.closePath();
        ctx.stroke();
      }
      ctx.restore();

      if (p.showLyrics) {
        drawCinemaWhisperPreview(ctx, w, h, lyricState.nextText, lyricState.fontCss, 0.22);
      }

      ctx.restore();
      if (p.surface !== 'video_export') {
        rafId = requestAnimationFrame(render);
      }
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [props.active, props.surface, props.clock]);

  return <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />;
};
