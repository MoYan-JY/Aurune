// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { usePlayerStore } from '../../../stores/usePlayerStore';
import { getCustomFontRevision } from '../../../utils/customFontLoader';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { createSeededRng, hashLayoutSeed } from '../../core/layoutPacker';
import type { StageModeRendererProps } from '../stageModeUtils';
import {
  clamp01,
  computeGravityDripTracks,
  deriveMistThemePalette,
  extractCalligraphicStrokesFromBitmap,
  splitClausePair,
  STROKE_PEN_LIFT,
  type CachedGlyphStrokes,
  type MistThemePalette,
} from './cinemaModeKernels';
import {
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';

const HANDWRITTEN_FONT_STACK =
  '"STXingkai", "华文行楷", "STKaiti", "KaiTi", "楷体", "FZShuTi", "方正舒体", "AuruneCalligraphy", "Segoe Script", "Bradley Hand", cursive';

const GLYPH_STROKE_GRID = 56;
const GLYPH_FONT_RATIO = 0.78;
const glyphStrokeCache = new Map<string, CachedGlyphStrokes>();
let strokeScratchCanvas: HTMLCanvasElement | null = null;

/**
 * Extracts naturally ordered calligraphic strokes via Zhang-Suen skeletonization + distance transform
 * and caches per `(font, character)` so every handwritten glyph draws cleanly stroke-by-stroke at 60 FPS.
 */
function getCalligraphicGlyphStrokes(ch: string, fontStack: string): CachedGlyphStrokes {
  const cacheKey = `${fontStack}:${getCustomFontRevision()}:${ch}`;
  const cached = glyphStrokeCache.get(cacheKey);
  if (cached) return cached;

  if (!strokeScratchCanvas) {
    strokeScratchCanvas = document.createElement('canvas');
    strokeScratchCanvas.width = GLYPH_STROKE_GRID;
    strokeScratchCanvas.height = GLYPH_STROKE_GRID;
  }
  const sCtx = strokeScratchCanvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx) {
    return { strokes: [], totalLength: 0, totalProgressLength: 0 };
  }

  const N = GLYPH_STROKE_GRID;
  sCtx.clearRect(0, 0, N, N);
  sCtx.fillStyle = '#ffffff';
  sCtx.font = `400 ${Math.round(N * GLYPH_FONT_RATIO)}px ${fontStack}`;
  sCtx.textAlign = 'center';
  sCtx.textBaseline = 'middle';
  sCtx.fillText(ch, N * 0.5, N * 0.5);

  const img = sCtx.getImageData(0, 0, N, N).data;
  const ink = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) {
    ink[i] = img[i * 4 + 3] > 68 ? 1 : 0;
  }

  const res = extractCalligraphicStrokesFromBitmap(ink, N, GLYPH_FONT_RATIO);
  if (glyphStrokeCache.size > 320) {
    const firstKey = glyphStrokeCache.keys().next().value;
    if (firstKey !== undefined) glyphStrokeCache.delete(firstKey);
  }
  glyphStrokeCache.set(cacheKey, res);
  return res;
}

/**
 * Paints ONLY the revealed individual stroke segments up to `charProg` using each stroke's
 * measured local brush width (preventing neighboring strokes from leaking early!) and returns
 * the exact live pen-tip coordinate in font-em units (including smooth air-lift glide between strokes).
 */
function paintProgressiveStrokeMask(
  rCtx: CanvasRenderingContext2D,
  glyph: CachedGlyphStrokes,
  charProg: number,
  halfBox: number,
  scaledFontPx: number
): { tipEmX: number; tipEmY: number; penDown: boolean } {
  let budget = clamp01(charProg) * glyph.totalProgressLength;
  // Smooth end-seal over [0.90..1.0] guarantees bold brush heads & sharp 出锋 tails finish with ZERO snap
  const endSeal = charProg > 0.9 ? 1 + ((charProg - 0.9) / 0.1) * 0.4 : 1;

  let tipEmX = 0;
  let tipEmY = 0;
  let penDown = true;

  rCtx.strokeStyle = '#ffffff';
  rCtx.lineCap = 'round';
  rCtx.lineJoin = 'round';

  for (let sIdx = 0; sIdx < glyph.strokes.length; sIdx++) {
    const st = glyph.strokes[sIdx];
    const pts = st.points;
    if (pts.length === 0) continue;

    if (budget <= 0) break;

    if (budget >= st.length) {
      // Completed stroke: draw full stroke cleanly with measured local thickness
      for (let k = 1; k < pts.length; k++) {
        const p0 = pts[k - 1];
        const p1 = pts[k];
        const avgR = (p0.r + p1.r) * 0.5;
        rCtx.lineWidth = Math.max(6.5, Math.min(scaledFontPx * 0.28, avgR * scaledFontPx * 2.48 * endSeal));
        rCtx.beginPath();
        rCtx.moveTo(halfBox + p0.x * scaledFontPx, halfBox + p0.y * scaledFontPx);
        rCtx.lineTo(halfBox + p1.x * scaledFontPx, halfBox + p1.y * scaledFontPx);
        rCtx.stroke();
      }
      const lastPt = pts[pts.length - 1];
      tipEmX = lastPt.x;
      tipEmY = lastPt.y;
      budget -= st.length;

      // Handle smooth lifted-fingertip glide between consecutive strokes
      if (sIdx + 1 < glyph.strokes.length) {
        if (budget < STROKE_PEN_LIFT) {
          const liftT = clamp01(budget / STROKE_PEN_LIFT);
          const nextStart = glyph.strokes[sIdx + 1].points[0];
          tipEmX = lastPt.x + (nextStart.x - lastPt.x) * liftT;
          tipEmY = lastPt.y + (nextStart.y - lastPt.y) * liftT;
          penDown = false;
          budget = 0;
          break;
        }
        budget -= STROKE_PEN_LIFT;
      }
    } else {
      // Actively drawing stroke: trace segment-by-segment right up to the live fingertip
      let acc = 0;
      tipEmX = pts[0].x;
      tipEmY = pts[0].y;
      for (let k = 1; k < pts.length; k++) {
        const p0 = pts[k - 1];
        const p1 = pts[k];
        const segLen = Math.hypot(p1.x - p0.x, p1.y - p0.y);
        const avgR = (p0.r + p1.r) * 0.5;
        if (acc + segLen <= budget) {
          const distToTip = budget - (acc + segLen);
          const tipTaper = distToTip < 0.05 ? 0.84 + (distToTip / 0.05) * 0.16 : 1;
          rCtx.lineWidth = Math.max(6, Math.min(scaledFontPx * 0.26, avgR * scaledFontPx * 2.42 * tipTaper * endSeal));
          rCtx.beginPath();
          rCtx.moveTo(halfBox + p0.x * scaledFontPx, halfBox + p0.y * scaledFontPx);
          rCtx.lineTo(halfBox + p1.x * scaledFontPx, halfBox + p1.y * scaledFontPx);
          rCtx.stroke();
          acc += segLen;
          tipEmX = p1.x;
          tipEmY = p1.y;
        } else {
          const frac = segLen > 1e-4 ? clamp01((budget - acc) / segLen) : 0;
          const ix = p0.x + (p1.x - p0.x) * frac;
          const iy = p0.y + (p1.y - p0.y) * frac;
          rCtx.lineWidth = Math.max(5.5, Math.min(scaledFontPx * 0.24, avgR * scaledFontPx * 2.1 * endSeal));
          rCtx.beginPath();
          rCtx.moveTo(halfBox + p0.x * scaledFontPx, halfBox + p0.y * scaledFontPx);
          rCtx.lineTo(halfBox + ix * scaledFontPx, halfBox + iy * scaledFontPx);
          rCtx.stroke();
          tipEmX = ix;
          tipEmY = iy;
          break;
        }
      }
      penDown = true;
      budget = 0;
      break;
    }
  }

  return { tipEmX, tipEmY, penDown };
}

/**
 * Pre-bakes a theme-tinted backlit tactile frosted-glass condensation veil (soft billowing steam
 * clouds + dense velvety micro-granular water mist across the window pane).
 * Baked once per resize or theme color change so 60fps per-frame compositing stays ultra-light on GPU.
 */
function bakeCondensationBase(fogCanvas: HTMLCanvasElement, w: number, h: number, pal: MistThemePalette): void {
  const fCtx = fogCanvas.getContext('2d');
  if (!fCtx) return;

  fCtx.clearRect(0, 0, w, h);

  // Theme-tinted backlit steamed-glass veil: luminous pale mist in the center, richer depth toward sash edges
  const radGrad = fCtx.createRadialGradient(
    w * 0.5,
    h * 0.44,
    Math.min(w, h) * 0.08,
    w * 0.5,
    h * 0.5,
    Math.max(w, h) * 0.78
  );
  radGrad.addColorStop(0, pal.fogRadial[0]);
  radGrad.addColorStop(0.52, pal.fogRadial[1]);
  radGrad.addColorStop(1, pal.fogRadial[2]);
  fCtx.fillStyle = radGrad;
  fCtx.fillRect(0, 0, w, h);

  // Soft uneven billowing steam density across the frosted window
  const rng = createSeededRng(20260691);
  for (let i = 0; i < 30; i++) {
    const px = rng() * w;
    const py = rng() * h;
    const rad = (0.08 + rng() * 0.24) * Math.max(w, h);
    const bright = rng() > 0.35;
    const g = fCtx.createRadialGradient(px, py, 2, px, py, rad);
    g.addColorStop(0, bright ? pal.fogCloudBright : pal.fogCloudDeep);
    g.addColorStop(0.55, pal.fogCloudMid);
    g.addColorStop(1, pal.fogCloudZero);
    fCtx.fillStyle = g;
    fCtx.beginPath();
    fCtx.arc(px, py, rad, 0, Math.PI * 2);
    fCtx.fill();
  }

  // Fine velvety frosted-glass micro-granulation (high-frequency micro-condensation dew texture)
  for (let i = 0; i < 4200; i++) {
    const mx = rng() * w;
    const my = rng() * h;
    const mr = 0.32 + rng() * 0.78;
    const bright = rng() > 0.46;
    fCtx.fillStyle = bright ? pal.grainBright : pal.grainDark;
    fCtx.beginPath();
    fCtx.arc(mx, my, mr, 0, Math.PI * 2);
    fCtx.fill();
  }
}

/**
 * Cinema Stage Mode 06: `mist_window_ink` (霜窗笔迹)
 * Photorealistic warm backlit steamed-glass window with tactile fingertip-carved wet calligraphy:
 * - Warm honey-amber tungsten glow softly diffused through fine micro-granular glass condensation
 * - Clean 2-line calligraphic composition (completed previous line above + active stroke-by-stroke line below)
 * - 3-pass optical embossed wet-glass stroke rendering: recessed warm caramel-amber carved trench,
 *   upper-left condensation bevel shadow, and crisp glistening pale-gold bottom-right wet meniscus highlight
 * - Sparse translucent edge water trails along the left & right window flanks + full pause-freeze.
 */
export const MistWindowInkMode: React.FC<StageModeRendererProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    if (!props.active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const fogBaseCanvas = document.createElement('canvas');
    const fogLiveCanvas = document.createElement('canvas');
    // Reusable single-glyph progressive stroke-mask & optical bevel tint buffers (ZERO per-frame alloc!)
    const glyphRevealCanvas = document.createElement('canvas');
    glyphRevealCanvas.width = 256;
    glyphRevealCanvas.height = 256;
    const glyphRevealCtx = glyphRevealCanvas.getContext('2d');
    const glyphTintCanvas = document.createElement('canvas');
    glyphTintCanvas.width = 256;
    glyphTintCanvas.height = 256;
    const glyphTintCtx = glyphTintCanvas.getContext('2d');
    let bakedW = 0;
    let bakedH = 0;
    let bakedAccentKey = '';
    let activePalette = deriveMistThemePalette(propsRef.current.themeAccent);

    const audioFilter = new AudioEnvelopeFilter();
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let lastTrackId = '';
    let lastLineIdx = -999;
    let lineStartSec = 0;
    let rafId = 0;

    const rng = createSeededRng(202606);

    // Clinging optical dew beads naturally distributed along left & right glass borders (keeps lyric center clean!)
    const staticBeads = Array.from({ length: 56 }, (_, idx) => {
      const onLeft = idx % 2 === 0;
      const nx = onLeft ? 0.015 + rng() * 0.22 : 0.765 + rng() * 0.22;
      const isHero = idx < 16;
      return {
        nx,
        ny: 0.04 + rng() * 0.92,
        r: isHero ? 2.8 + rng() * 2.2 : 1.15 + rng() * 1.5,
      };
    });

    // Vivid, unmistakable gravity-driven sliding raindrops framing both sides & outer mid-pane
    // with long cleared wet tracks carving cleanly through the steamed glass
    const streamSpecs: Array<{ x: number; hero: boolean }> = [
      { x: 0.042, hero: true },
      { x: 0.092, hero: true },
      { x: 0.148, hero: true },
      { x: 0.212, hero: true },
      { x: 0.285, hero: false },
      { x: 0.352, hero: false },
      { x: 0.118, hero: false },
      { x: 0.648, hero: false },
      { x: 0.715, hero: false },
      { x: 0.788, hero: true },
      { x: 0.852, hero: true },
      { x: 0.908, hero: true },
      { x: 0.958, hero: true },
      { x: 0.882, hero: false },
    ];
    const slidingDrops = streamSpecs.map((spec) => ({
      nx: spec.x + (rng() - 0.5) * 0.014,
      ny: rng(),
      r: spec.hero ? 4.4 + rng() * 2.8 : 3.1 + rng() * 1.7,
      speed: spec.hero ? 0.032 + rng() * 0.028 : 0.02 + rng() * 0.022,
      wiggleFreq: 1.5 + rng() * 1.4,
      wiggleAmp: 1.6 + rng() * 2.8,
      phase: rng() * Math.PI * 2,
    }));

    const renderFrame = (nowMs: number, overrideTimeSec?: number) => {
      const p = propsRef.current;
      if (!p.active) return;

      if (overrideTimeSec === undefined && shouldSkipCinemaFrame(p.surface, p.qualityTier, nowMs, lastPaintedRef, true)) {
        rafId = requestAnimationFrame((ts) => renderFrame(ts));
        return;
      }

      const { w, h, dpr } = syncCanvasSize(canvas, p.qualityTier, p.surface);
      const frame = resolveCinemaFrameTime(
        p.surface,
        p.clock,
        nowMs,
        lastNowRef,
        simElapsedRef,
        p.tuning.speed
      );
      const timeSec = overrideTimeSec ?? frame.timeSec;
      const dtSec = frame.dtSec;
      const audio = sampleCinemaAudio(audioFilter, timeSec, dtSec, p.chorusActive, p.tuning.intensity, p.surface);
      const lyricState = sampleStageModeLyrics(p, timeSec);

      const accentKey = (p.themeAccent || '#e6c37a').trim().toLowerCase();
      if (accentKey !== bakedAccentKey) {
        activePalette = deriveMistThemePalette(accentKey);
      }
      const pal = activePalette;

      const fogW = Math.max(240, Math.round(w * 0.5));
      const fogH = Math.max(160, Math.round(h * 0.5));
      if (fogW !== bakedW || fogH !== bakedH || accentKey !== bakedAccentKey) {
        bakedW = fogW;
        bakedH = fogH;
        bakedAccentKey = accentKey;
        fogBaseCanvas.width = fogW;
        fogBaseCanvas.height = fogH;
        fogLiveCanvas.width = fogW;
        fogLiveCanvas.height = fogH;
        bakeCondensationBase(fogBaseCanvas, fogW, fogH, pal);
      }

      const lineIdx = Math.max(0, lyricState.activeIdx);
      if (lyricState.trackId !== lastTrackId) {
        lastTrackId = lyricState.trackId;
        lastLineIdx = -999;
        lineStartSec = timeSec;
      }
      if (lineIdx !== lastLineIdx) {
        lastLineIdx = lineIdx;
        lineStartSec = timeSec;
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // 1. Theme-Adaptive Backlit Frosted Glass Backdrop (soft ambient lamp halos diffused through steam)
      if (!p.transparentBg) {
        const baseGrad = ctx.createLinearGradient(0, 0, 0, h);
        baseGrad.addColorStop(0, pal.baseStops[0]);
        baseGrad.addColorStop(0.36, pal.baseStops[1]);
        baseGrad.addColorStop(0.72, pal.baseStops[2]);
        baseGrad.addColorStop(1, pal.baseStops[3]);
        ctx.fillStyle = baseGrad;
        ctx.fillRect(0, 0, w, h);

        // Gentle ambient breathing drift (zero motion when paused because timeSec freezes!)
        const driftX = Math.sin(timeSec * 0.16) * w * 0.014;
        const driftY = Math.cos(timeSec * 0.13) * h * 0.012;
        const glowBoost = 1 + audio.mid * 0.06;

        // Upper-left theme-tinted backlit lamp halo
        const leftLamp = ctx.createRadialGradient(
          w * 0.17 + driftX,
          h * 0.25 + driftY,
          Math.min(w, h) * 0.02,
          w * 0.17 + driftX,
          h * 0.25 + driftY,
          w * 0.38 * glowBoost
        );
        leftLamp.addColorStop(0, pal.leftLamp[0]);
        leftLamp.addColorStop(0.42, pal.leftLamp[1]);
        leftLamp.addColorStop(1, pal.leftLamp[2]);
        ctx.fillStyle = leftLamp;
        ctx.fillRect(0, 0, w, h);

        // Upper-right theme-tinted lamp halo
        const rightLamp = ctx.createRadialGradient(
          w * 0.84 - driftX,
          h * 0.27 - driftY,
          Math.min(w, h) * 0.02,
          w * 0.84 - driftX,
          h * 0.27 - driftY,
          w * 0.36 * glowBoost
        );
        rightLamp.addColorStop(0, pal.rightLamp[0]);
        rightLamp.addColorStop(0.45, pal.rightLamp[1]);
        rightLamp.addColorStop(1, pal.rightLamp[2]);
        ctx.fillStyle = rightLamp;
        ctx.fillRect(0, 0, w, h);

        // Soft central backlit diffusion illuminating the carved lyrics
        const centerGlow = ctx.createRadialGradient(
          w * 0.5,
          h * 0.49,
          Math.min(w, h) * 0.04,
          w * 0.5,
          h * 0.5,
          w * 0.48
        );
        centerGlow.addColorStop(0, pal.centerGlow[0]);
        centerGlow.addColorStop(0.6, pal.centerGlow[1]);
        centerGlow.addColorStop(1, pal.centerGlow[2]);
        ctx.fillStyle = centerGlow;
        ctx.fillRect(0, 0, w, h);

        // Soft theme-harmonized corner vignette framing the glass pane
        const vig = ctx.createRadialGradient(w * 0.5, h * 0.48, Math.min(w, h) * 0.25, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
        vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
        vig.addColorStop(0.72, pal.vignette[0]);
        vig.addColorStop(1, pal.vignette[1]);
        ctx.fillStyle = vig;
        ctx.fillRect(0, 0, w, h);
      }

      // 2. Prepare Live Steamed Condensation Overlay & Carve Clear Raindrop Tracks + Handwritten Strokes
      const fogCtx = fogLiveCanvas.getContext('2d');
      const sx = fogW / Math.max(1, w);
      const sy = fogH / Math.max(1, h);

      if (fogCtx && !p.transparentBg) {
        fogCtx.globalCompositeOperation = 'source-over';
        fogCtx.clearRect(0, 0, fogW, fogH);
        fogCtx.drawImage(fogBaseCanvas, 0, 0);
      }

      const dropScale = p.qualityTier === 'eco' ? 0.55 : p.qualityTier === 'balanced' ? 0.8 : 1;
      const activeSliding = Math.max(5, Math.round(slidingDrops.length * dropScale));
      const liveDrops: Array<{
        x: number;
        y: number;
        r: number;
        trailPts: Array<{ x: number; y: number }>;
      }> = [];

      for (let i = 0; i < activeSliding; i++) {
        const sd = slidingDrops[i];
        const rawT = timeSec * sd.speed + sd.ny;
        // Organic stick-slip gravity glide down wet frosted glass
        const stickSlip = rawT + Math.sin(rawT * 9.2 + sd.phase) * 0.014;
        const ny = ((stickSlip % 1.24) + 1.24) % 1.24 - 0.1;
        const x = sd.nx * w + Math.sin(ny * sd.wiggleFreq * Math.PI * 2 + sd.phase) * sd.wiggleAmp;
        const y = ny * h;

        const trailPts: Array<{ x: number; y: number }> = [];
        const trailSteps = 34;
        for (let k = 0; k < trailSteps; k++) {
          const tNy = ny - k * 0.016;
          const tx =
            sd.nx * w +
            Math.sin(tNy * sd.wiggleFreq * Math.PI * 2 + sd.phase) * sd.wiggleAmp +
            Math.cos(tNy * 15 + sd.phase) * 0.9;
          trailPts.push({ x: tx, y: tNy * h });
        }
        liveDrops.push({ x, y, r: sd.r, trailPts });

        if (fogCtx && !p.transparentBg) {
          fogCtx.save();
          fogCtx.globalCompositeOperation = 'destination-out';
          fogCtx.lineCap = 'round';
          fogCtx.lineJoin = 'round';
          for (let k = 1; k < trailPts.length; k++) {
            const fade = clamp01(1 - k / trailPts.length);
            fogCtx.strokeStyle = `rgba(0, 0, 0, ${(fade * 0.92).toFixed(3)})`;
            fogCtx.lineWidth = Math.max(1.8, sd.r * (0.72 + fade * 1.22) * sx);
            fogCtx.beginPath();
            fogCtx.moveTo(trailPts[k - 1].x * sx, trailPts[k - 1].y * sy);
            fogCtx.lineTo(trailPts[k].x * sx, trailPts[k].y * sy);
            fogCtx.stroke();
          }
          // Completely clear the condensation disk right beneath the sliding drop head
          fogCtx.fillStyle = 'rgba(0, 0, 0, 0.96)';
          fogCtx.beginPath();
          fogCtx.ellipse(x * sx, y * sy, sd.r * 1.18 * sx, sd.r * 1.55 * sy, 0, 0, Math.PI * 2);
          fogCtx.fill();
          fogCtx.restore();
        }
      }

      // 3. Plan Clean 2-Line Calligraphic Layout (Completed Previous Line Above + Stroke-by-Stroke Active Line Below)
      const dripAnchors: Array<{ x: number; y: number; ageSec: number }> = [];
      interface StrokeDrawJob {
        ch: string;
        cx: number;
        cy: number;
        fontSize: number;
        charProg: number;
        rowAlpha: number;
        glyph: CachedGlyphStrokes;
      }
      const drawJobs: StrokeDrawJob[] = [];

      // Default to authentic handwriting font when user hasn't picked a specific custom font; honor custom picks!
      const chosenFontId = usePlayerStore.getState().settings.visual.lyricFontFamily || 'system_sans';
      const effectiveFont = chosenFontId === 'system_sans' ? HANDWRITTEN_FONT_STACK : lyricState.fontCss;

      if (p.showLyrics) {
        const activeText = lyricState.activeText.trim() || lyricState.trackTitle;
        const prevText = lyricState.prevText.trim();

        interface RowSpec {
          text: string;
          isActiveRow: boolean;
          rowAlpha: number;
          seedIdx: number;
        }
        const rowSpecs: RowSpec[] = [];
        if (prevText) {
          rowSpecs.push({ text: prevText, isActiveRow: false, rowAlpha: 0.9, seedIdx: Math.max(0, lineIdx - 1) });
          rowSpecs.push({ text: activeText, isActiveRow: true, rowAlpha: 1.0, seedIdx: lineIdx });
        } else {
          const [r1, r2] = Array.from(activeText).length > 12 ? splitClausePair(activeText) : [activeText, ''];
          rowSpecs.push({ text: r1, isActiveRow: true, rowAlpha: 1.0, seedIdx: lineIdx });
          if (r2) rowSpecs.push({ text: r2, isActiveRow: true, rowAlpha: 1.0, seedIdx: lineIdx });
        }

        const measureRowUnits = (txt: string) =>
          Array.from(txt).reduce((acc, ch) => acc + (/[\u0020-\u007e]/.test(ch) ? 0.56 : 1.0), 0);
        const longestUnits = Math.max(...rowSpecs.map((r) => measureRowUnits(r.text)), 5);
        const fontSize = Math.round(
          Math.min(
            Math.min(w, h) * 0.088 * p.tuning.fontScale,
            (w * 0.74) / (longestUnits * 1.04)
          )
        );
        const blockCenterY = h * 0.47;
        const lineAgeSec = Math.max(0, timeSec - lineStartSec);

        // Compute normalized vocal char progress across all visible active-row characters
        const rawTotalChars = Math.max(1, Array.from(activeText).length);
        let totalActiveVisible = 0;
        for (const spec of rowSpecs) {
          if (!spec.isActiveRow) continue;
          for (const ch of Array.from(spec.text)) {
            if (ch.trim()) totalActiveVisible++;
          }
        }
        const scaledCharFloat =
          (lyricState.activeCharFloat / rawTotalChars) * Math.max(1, totalActiveVisible);

        let visibleCursor = 0;
        for (let rIdx = 0; rIdx < rowSpecs.length; rIdx++) {
          const spec = rowSpecs[rIdx];
          const chars = Array.from(spec.text);
          const rowRng = createSeededRng(hashLayoutSeed(spec.seedIdx, spec.text));
          const rowY =
            rowSpecs.length === 2
              ? blockCenterY + (rIdx === 0 ? -fontSize * 0.72 : fontSize * 0.72)
              : blockCenterY;

          // Tight natural calligraphic kerning (~1.01 em for CJK, ~0.56 em for Latin/spaces) matching real handwriting
          const advances = chars.map((ch) => fontSize * (/[\u0020-\u007e]/.test(ch) ? 0.56 : 1.01));
          const totalRowW = advances.reduce((a, b) => a + b, 0);
          let penX = w * 0.5 - totalRowW * 0.5;

          for (let c = 0; c < chars.length; c++) {
            const ch = chars[c];
            const adv = advances[c];
            const cx = penX + adv * 0.5;
            penX += adv;
            if (!ch.trim()) continue;

            let charProg = 1.0;
            if (spec.isActiveRow) {
              const globalIdx = visibleCursor++;
              charProg = clamp01(scaledCharFloat - globalIdx);
              if (charProg <= 0.015) continue;
            }

            const jitterY = (rowRng() - 0.5) * fontSize * 0.032;
            const cy = rowY + jitterY;
            const glyph = getCalligraphicGlyphStrokes(ch, effectiveFont);

            drawJobs.push({
              ch,
              cx,
              cy,
              fontSize,
              charProg,
              rowAlpha: spec.rowAlpha,
              glyph,
            });

            // Wipe steamed condensation pixel-for-pixel along the real handwritten glyph's progressive strokes
            if (fogCtx && !p.transparentBg) {
              if (charProg >= 0.99) {
                // Fast direct destination-out wipe for completed glyphs (zero redundant offscreen blits!)
                fogCtx.save();
                fogCtx.globalCompositeOperation = 'destination-out';
                fogCtx.globalAlpha = 0.72 * spec.rowAlpha;
                fogCtx.fillStyle = '#ffffff';
                fogCtx.font = `400 ${Math.max(10, Math.round(fontSize * sy))}px ${effectiveFont}`;
                fogCtx.textAlign = 'center';
                fogCtx.textBaseline = 'middle';
                fogCtx.fillText(ch, cx * sx, cy * sy);
                fogCtx.restore();
              } else if (glyphRevealCtx) {
                const boxSize = 256;
                const halfBox = boxSize * 0.5;
                const maskScale = Math.min(1.6, (boxSize * 0.68) / Math.max(24, fontSize));
                const scaledFontPx = Math.round(fontSize * maskScale);
                glyphRevealCtx.save();
                glyphRevealCtx.globalCompositeOperation = 'source-over';
                glyphRevealCtx.clearRect(0, 0, boxSize, boxSize);
                paintProgressiveStrokeMask(glyphRevealCtx, glyph, charProg, halfBox, scaledFontPx);
                glyphRevealCtx.globalCompositeOperation = 'source-in';
                glyphRevealCtx.fillStyle = '#ffffff';
                glyphRevealCtx.font = `400 ${scaledFontPx}px ${effectiveFont}`;
                glyphRevealCtx.textAlign = 'center';
                glyphRevealCtx.textBaseline = 'middle';
                glyphRevealCtx.fillText(ch, halfBox, halfBox);
                glyphRevealCtx.restore();

                const drawWorldSpan = boxSize / maskScale;
                fogCtx.save();
                fogCtx.globalCompositeOperation = 'destination-out';
                fogCtx.globalAlpha = 0.72 * spec.rowAlpha;
                fogCtx.drawImage(
                  glyphRevealCanvas,
                  (cx - drawWorldSpan * 0.5) * sx,
                  (cy - drawWorldSpan * 0.5) * sy,
                  drawWorldSpan * sx,
                  drawWorldSpan * sy
                );
                fogCtx.restore();
              }
            }

            if (spec.isActiveRow && charProg >= 0.96 && c % 4 === 2) {
              dripAnchors.push({ x: cx, y: cy + fontSize * 0.4, ageSec: lineAgeSec });
            }
          }
        }
      }

      // 4. Composite Live Steamed Condensation Pane Over Warm Backlit Frosted Glass
      if (!p.transparentBg) {
        ctx.save();
        ctx.drawImage(fogLiveCanvas, 0, 0, w, h);
        ctx.restore();
      }

      // 5. Render Optical Carved-in-Steam Wet-Glass Calligraphy (3-pass wet meniscus bevel + translucent amber trench!)
      for (const job of drawJobs) {
        const { cx, cy, fontSize, charProg, rowAlpha, glyph } = job;
        let tipX = cx;
        let tipY = cy;
        let penDown = true;
        const hasActiveTip = charProg > 0.015 && charProg < 0.99;
        const bevel = Math.max(1.15, fontSize * 0.024);

        if (charProg >= 0.99 || !glyphRevealCtx || !glyphTintCtx) {
          // Fast native-DPI 3-pass embossed wet-glass rendering for completed glyphs (pixel-matched to active pass!)
          ctx.save();
          ctx.globalAlpha = rowAlpha;
          ctx.font = `400 ${fontSize}px ${effectiveFont}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          if (p.transparentBg) {
            ctx.fillStyle = pal.bevelShadow;
            ctx.fillText(job.ch, cx + bevel * 0.9, cy + bevel * 1.1);
            ctx.fillStyle = 'rgba(255, 250, 242, 0.95)';
            ctx.fillText(job.ch, cx, cy);
          } else {
            // Pass A: Crisp glistening theme-tinted bottom-right wet water meniscus ridge
            ctx.fillStyle = pal.meniscusHighlight;
            ctx.fillText(job.ch, cx + bevel * 1.05, cy + bevel * 1.15);
            // Pass B: Subtle upper-left recessed condensation bevel depth
            ctx.fillStyle = pal.bevelShadow;
            ctx.fillText(job.ch, cx - bevel * 0.6, cy - bevel * 0.65);
            // Pass C: Deep translucent theme-tinted clear-glass carved trench interior
            const trenchGrad = ctx.createLinearGradient(cx, cy - fontSize * 0.48, cx, cy + fontSize * 0.48);
            trenchGrad.addColorStop(0, pal.trenchStops[0]);
            trenchGrad.addColorStop(0.5, pal.trenchStops[1]);
            trenchGrad.addColorStop(1, pal.trenchStops[2]);
            ctx.fillStyle = trenchGrad;
            ctx.fillText(job.ch, cx, cy);
          }
          ctx.restore();
        } else {
          const boxSize = 256;
          const halfBox = boxSize * 0.5;
          const maskScale = Math.min(1.6, (boxSize * 0.68) / Math.max(24, fontSize));
          const scaledFontPx = Math.round(fontSize * maskScale);
          const drawWorldSpan = boxSize / maskScale;
          const drawLeft = cx - drawWorldSpan * 0.5;
          const drawTop = cy - drawWorldSpan * 0.5;

          // Build clean single-channel progressive glyph alpha mask (ZERO double-source-in!)
          glyphRevealCtx.save();
          glyphRevealCtx.globalCompositeOperation = 'source-over';
          glyphRevealCtx.clearRect(0, 0, boxSize, boxSize);
          const tip = paintProgressiveStrokeMask(glyphRevealCtx, glyph, charProg, halfBox, scaledFontPx);
          tipX = cx + tip.tipEmX * fontSize;
          tipY = cy + tip.tipEmY * fontSize;
          penDown = tip.penDown;
          // CRITICAL: Exactly ONE `source-in` fillText pass (never strokeText before fillText under source-in!)
          glyphRevealCtx.globalCompositeOperation = 'source-in';
          glyphRevealCtx.font = `400 ${scaledFontPx}px ${effectiveFont}`;
          glyphRevealCtx.textAlign = 'center';
          glyphRevealCtx.textBaseline = 'middle';
          glyphRevealCtx.fillStyle = '#ffffff';
          glyphRevealCtx.fillText(job.ch, halfBox, halfBox);
          glyphRevealCtx.restore();

          const blitTintedMask = (
            fill: string | CanvasGradient,
            offsetX: number,
            offsetY: number,
            alpha: number
          ) => {
            glyphTintCtx.save();
            glyphTintCtx.globalCompositeOperation = 'source-over';
            glyphTintCtx.clearRect(0, 0, boxSize, boxSize);
            glyphTintCtx.drawImage(glyphRevealCanvas, 0, 0);
            glyphTintCtx.globalCompositeOperation = 'source-in';
            glyphTintCtx.fillStyle = fill;
            glyphTintCtx.fillRect(0, 0, boxSize, boxSize);
            glyphTintCtx.restore();

            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.drawImage(glyphTintCanvas, drawLeft + offsetX, drawTop + offsetY, drawWorldSpan, drawWorldSpan);
            ctx.restore();
          };

          if (p.transparentBg) {
            blitTintedMask(pal.bevelShadow, bevel * 0.9, bevel * 1.1, rowAlpha);
            blitTintedMask('rgba(255, 250, 242, 0.95)', 0, 0, rowAlpha);
          } else {
            // Pass A: Crisp glistening theme-tinted bottom-right wet water meniscus ridge pushed aside by fingertip
            blitTintedMask(pal.meniscusHighlight, bevel * 1.05, bevel * 1.15, rowAlpha);
            // Pass B: Subtle upper-left recessed condensation bevel depth
            blitTintedMask(pal.bevelShadow, -bevel * 0.6, -bevel * 0.65, rowAlpha);
            // Pass C: Deep translucent theme-tinted clear-glass carved trench interior
            const trenchGrad = glyphTintCtx.createLinearGradient(0, halfBox - scaledFontPx * 0.48, 0, halfBox + scaledFontPx * 0.48);
            trenchGrad.addColorStop(0, pal.trenchStops[0]);
            trenchGrad.addColorStop(0.5, pal.trenchStops[1]);
            trenchGrad.addColorStop(1, pal.trenchStops[2]);
            blitTintedMask(trenchGrad, 0, 0, rowAlpha);
          }
        }

        // Restrained theme-tinted wet-fingertip dew glint right at the active writing stroke head
        if (hasActiveTip) {
          ctx.save();
          const tipRad = Math.max(7, fontSize * (penDown ? 0.11 : 0.08));
          const tipAlpha = penDown ? 0.68 : 0.34;
          const tipGrad = ctx.createRadialGradient(tipX, tipY, 0.6, tipX, tipY, tipRad);
          tipGrad.addColorStop(0, pal.tipCore(tipAlpha));
          tipGrad.addColorStop(0.45, pal.tipMid(tipAlpha));
          tipGrad.addColorStop(1, pal.tipZero);
          ctx.fillStyle = tipGrad;
          ctx.beginPath();
          ctx.arc(tipX, tipY, tipRad, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // 6. Photorealistic Theme-Tinted 3D Optical Lens Raindrops & Vivid Wet Tracks
      const traceDropPath = (x: number, y: number, r: number, elongated: boolean) => {
        if (!elongated) {
          ctx.beginPath();
          ctx.ellipse(x, y, r, r * 1.1, 0, 0, Math.PI * 2);
          return;
        }
        // True gravity-pulled teardrop Bezier silhouette (tapered wet tail above, plump lower bulb)
        const topY = y - r * 1.85;
        const botY = y + r * 1.28;
        ctx.beginPath();
        ctx.moveTo(x, topY);
        ctx.bezierCurveTo(x + r * 0.38, y - r * 0.9, x + r * 1.12, y - r * 0.05, x + r * 1.0, y + r * 0.45);
        ctx.bezierCurveTo(x + r * 0.92, botY, x - r * 0.92, botY, x - r * 1.0, y + r * 0.45);
        ctx.bezierCurveTo(x - r * 1.12, y - r * 0.05, x - r * 0.38, y - r * 0.9, x, topY);
        ctx.closePath();
      };

      const drawRefractiveRaindrop = (x: number, y: number, r: number, elongated: boolean) => {
        const ry = elongated ? r * 1.48 : r * 1.1;
        // Distinct lower-right 3D contact shadow so the water bead visibly protrudes off the glass
        ctx.save();
        ctx.fillStyle = pal.dropShadow;
        ctx.beginPath();
        ctx.ellipse(x + r * 0.24, y + ry * 0.34, r * 1.02, ry * 0.88, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Optical water-lens refraction dome (dark inverted upper refraction -> clear core -> luminous lower caustic)
        const lensGrad = ctx.createRadialGradient(
          x - r * 0.2,
          y - ry * 0.28,
          r * 0.08,
          x,
          y + ry * 0.22,
          ry * 1.24
        );
        lensGrad.addColorStop(0, pal.dropTopRefract);
        lensGrad.addColorStop(0.54, pal.dropMidGlass);
        lensGrad.addColorStop(0.86, pal.dropBottomCaustic);
        lensGrad.addColorStop(1, pal.dropRim);
        ctx.fillStyle = lensGrad;
        traceDropPath(x, y, r, elongated);
        ctx.fill();

        // Crisp glistening surface-tension meniscus rim
        ctx.strokeStyle = pal.dropRim;
        ctx.lineWidth = Math.max(0.75, r * 0.16);
        ctx.stroke();

        // Bright upper-left specular catchlight + subtle lower-belly caustic focus dot
        if (r >= 1.45) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
          ctx.beginPath();
          ctx.ellipse(
            x - r * 0.3,
            y - ry * (elongated ? 0.16 : 0.28),
            Math.max(0.65, r * 0.24),
            Math.max(0.5, r * 0.16),
            -0.45,
            0,
            Math.PI * 2
          );
          ctx.fill();
        }
        if (elongated && r >= 2.6) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
          ctx.beginPath();
          ctx.arc(x + r * 0.12, y + ry * 0.44, Math.max(0.7, r * 0.18), 0, Math.PI * 2);
          ctx.fill();
        }
      };

      // Occasional glossy gravity dew beads trickling down from completed wet calligraphy strokes
      const drips = computeGravityDripTracks(dripAnchors, lineIdx * 17 + 7);
      ctx.save();
      for (const dr of drips) {
        ctx.strokeStyle = pal.trailChannel(0.32 * dr.alpha);
        ctx.lineWidth = Math.max(1.4, dr.width * 0.65);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(dr.x, dr.yStart);
        ctx.lineTo(dr.x, dr.yEnd);
        ctx.stroke();

        ctx.strokeStyle = pal.dripStroke(0.52 * dr.alpha);
        ctx.lineWidth = Math.max(0.85, dr.width * 0.28);
        ctx.beginPath();
        ctx.moveTo(dr.x + 0.9, dr.yStart);
        ctx.lineTo(dr.x + 0.9, dr.yEnd);
        ctx.stroke();

        drawRefractiveRaindrop(dr.x, dr.yEnd, Math.max(2.3, dr.width * 0.78), true);
      }

      const staticCount = Math.round(staticBeads.length * dropScale);
      for (let i = 0; i < staticCount; i++) {
        const b = staticBeads[i];
        drawRefractiveRaindrop(b.nx * w, b.ny * h, b.r, false);
      }

      for (const sd of liveDrops) {
        // 2-pass vivid carved clear-glass wet channel + glistening highlight rim behind every sliding drop
        for (let k = 1; k < sd.trailPts.length; k++) {
          const fade = clamp01(1 - k / sd.trailPts.length);
          const p0 = sd.trailPts[k - 1];
          const p1 = sd.trailPts[k];

          // Recessed clear-glass moisture channel exposed through mist
          ctx.strokeStyle = pal.trailChannel(fade * 0.42);
          ctx.lineWidth = Math.max(1.3, sd.r * (0.42 + fade * 0.52));
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();

          // Luminous side meniscus wet-sheen highlight edge
          ctx.strokeStyle = pal.trailHighlight(fade * 0.56);
          ctx.lineWidth = Math.max(0.95, sd.r * 0.24 * fade);
          ctx.beginPath();
          ctx.moveTo(p0.x + sd.r * 0.22, p0.y);
          ctx.lineTo(p1.x + sd.r * 0.22, p1.y);
          ctx.stroke();

          // Clinging residual water micro-beads left behind inside the freshly wiped trail
          if (k % 5 === 2 && fade > 0.18) {
            drawRefractiveRaindrop(
              p1.x + (k % 2 === 0 ? 0.6 : -0.6),
              p1.y,
              Math.max(1.35, sd.r * 0.34 * fade),
              false
            );
          }
        }
        drawRefractiveRaindrop(sd.x, sd.y, sd.r, true);
      }
      ctx.restore();

      ctx.restore();
      if (p.surface !== 'video_export' && overrideTimeSec === undefined) {
        rafId = requestAnimationFrame((ts) => renderFrame(ts));
      }
    };

    const onExportFrame = (ev: Event) => {
      const detail = (ev as CustomEvent<{ timeMs?: number }>).detail;
      if (detail && typeof detail.timeMs === 'number') {
        renderFrame(detail.timeMs, detail.timeMs / 1000);
      }
    };
    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);

    rafId = requestAnimationFrame((ts) => renderFrame(ts));
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
    };
  }, [props.active, props.surface, props.clock]);

  return <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />;
};
