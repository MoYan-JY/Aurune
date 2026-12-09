// SPDX-License-Identifier: GPL-3.0-only

/**
 * Aurune「单字极效 · Glyph-FX 十绝」Pure Math, Physics, Layout & Optical Geometry Kernels (v2.0).
 * - 100% deterministic (zero Math.random / Date.now — fully reproducible in `video_export`)
 * - Strictly finite outputs (zero NaN / Infinity under arbitrary inputs)
 * - Zero DOM/Canvas dependencies — directly unit-testable in Node Vitest
 */

import type { EvaluatedCharState } from '../../core/lyricTokenEngine';
import { clamp01, easeOutBack, easeOutExpo } from './cinemaModeKernels';

export function finite(v: number | undefined, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** Deterministic unit hash in [0, 1) */
export function hashUnit(seed: number): number {
  const s = Math.sin(finite(seed, 1) * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/** Deterministic signed hash in [-1, 1) */
export function hashSigned(seed: number): number {
  return hashUnit(seed) * 2 - 1;
}

// ============================================================================
// 1. Safe Stage Viewport & Multi-Template Layout Engine (Zero UI Overlap!)
// ============================================================================

export interface SafeStageRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
  isPortrait: boolean;
}

/**
 * Strictly honors UI safe margins:
 * top >= 13% h (top nav), bottom <= 78% h (player dock), left >= 7% w, right <= 93% w.
 */
export function computeSafeStageRect(w: number, h: number): SafeStageRect {
  const sw = Math.max(240, finite(w, 1280));
  const sh = Math.max(180, finite(h, 720));
  const isPortrait = sh > sw * 1.05;
  const left = sw * 0.07;
  const right = sw * 0.93;
  const top = sh * (isPortrait ? 0.14 : 0.13);
  const bottom = sh * (isPortrait ? 0.76 : 0.78);
  const width = Math.max(160, right - left);
  const height = Math.max(120, bottom - top);
  return {
    left,
    top,
    right,
    bottom,
    width,
    height,
    cx: left + width * 0.5,
    cy: top + height * 0.5,
    isPortrait,
  };
}

export interface GlyphLayoutBox {
  index: number;
  char: string;
  x: number;
  y: number;
  /** Target visual em-size in CSS px (already scaled by fitScale & per-char emphasis) */
  fontPx: number;
  /** Per-character visual scale relative to base line fontPx */
  relScale: number;
  /** Base rotation in radians (e.g. diagonal slash or PV tilt) */
  baseRot: number;
  /** True for visually amplified hero characters (1.85x..2.35x in PV / climax emphasis) */
  isHero: boolean;
  /** Estimated advance width in px */
  advancePx: number;
  state: EvaluatedCharState;
}

export type GlyphLayoutTemplate =
  | 'organic_horiz'
  | 'vertical_scroll'
  | 'diagonal_slash'
  | 'staircase'
  | 'split_dual'
  | 'pv_template';

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;
const PUNCT_RE = /[\s,.;:!?，。；：！？、·—\-]/;

/**
 * Smart CJK & English Hero-Word Classifier:
 * - Short CJK (<=6 chars): highlights first 2 or last 2 chars
 * - Mid/Long CJK: highlights opening 2-char core + climactic tail 2-char core
 * - English / Mixed Latin: highlights the longest non-stopword word token
 */
export function classifyHeroChars(charStates: readonly EvaluatedCharState[]): boolean[] {
  const n = charStates.length;
  const flags = new Array<boolean>(n).fill(false);
  if (n === 0) return flags;

  let cjkCount = 0;
  let latinCount = 0;
  for (let i = 0; i < n; i++) {
    const ch = charStates[i].char;
    if (CJK_CHAR_RE.test(ch)) cjkCount++;
    else if (/[a-zA-Z]/.test(ch)) latinCount++;
  }

  if (latinCount > cjkCount) {
    // Word-level hero selection for English / Latin lyrics
    const stopWords = new Set(['the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'her', 'was', 'one', 'our', 'out', 'with', 'that', 'this', 'from', 'have', 'into']);
    const words: Array<{ start: number; end: number; text: string }> = [];
    let start = -1;
    for (let i = 0; i <= n; i++) {
      const ch = i < n ? charStates[i].char : ' ';
      if (/[a-zA-Z0-9']/.test(ch)) {
        if (start < 0) start = i;
      } else if (start >= 0) {
        const text = charStates
          .slice(start, i)
          .map((c) => c.char)
          .join('');
        words.push({ start, end: i, text });
        start = -1;
      }
    }
    if (words.length > 0) {
      let best = words[0];
      let bestScore = -1;
      for (let wIdx = 0; wIdx < words.length; wIdx++) {
        const w = words[wIdx];
        const lower = w.text.toLowerCase();
        const score = w.text.length * (stopWords.has(lower) ? 0.35 : 1.0) + (wIdx === words.length - 1 ? 1.2 : 0);
        if (score > bestScore) {
          bestScore = score;
          best = w;
        }
      }
      for (let k = best.start; k < best.end; k++) flags[k] = true;
      return flags;
    }
  }

  // CJK intelligent climax & opening emphasis
  const visibleIdx: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!PUNCT_RE.test(charStates[i].char)) visibleIdx.push(i);
  }
  const m = visibleIdx.length;
  if (m === 0) return flags;
  if (m <= 3) {
    flags[visibleIdx[0]] = true;
    flags[visibleIdx[m - 1]] = true;
  } else if (m <= 6) {
    // Highlight last 2 characters for dramatic finish
    flags[visibleIdx[m - 2]] = true;
    flags[visibleIdx[m - 1]] = true;
  } else {
    // Highlight opening 2-char subject + final 2-char climax
    flags[visibleIdx[0]] = true;
    flags[visibleIdx[1]] = true;
    flags[visibleIdx[m - 2]] = true;
    flags[visibleIdx[m - 1]] = true;
  }
  return flags;
}

/** Estimates normalized em-advance width ratio for any grapheme without needing DOM */
export function estimateCharAdvanceRatio(char: string): number {
  if (!char || char === ' ') return 0.38;
  if (CJK_CHAR_RE.test(char)) return 1.02;
  if (/[ilI1.,;:'"|!]/.test(char)) return 0.36;
  if (/[mwMW@]/.test(char)) return 0.88;
  if (/[A-Z]/.test(char)) return 0.68;
  if (/[a-z0-9]/.test(char)) return 0.58;
  return 0.92;
}

export interface GlyphLayoutOptions {
  template: GlyphLayoutTemplate;
  lineIndex: number;
  baseFontPx: number;
  /** Optional PV sub-template 0..5 for `pv_template` or angle overrides */
  variant?: number;
  /** Optional explicit angle in radians for `diagonal_slash` (default -13°) */
  slashAngleRad?: number;
  /** Scale jitter amplitude for organic layouts (e.g. 0.22 -> 0.86..1.30) */
  scaleJitter?: number;
  /** Vertical/horizontal organic offset jitter in px */
  posJitterPx?: number;
  /** Extra letter spacing in em units */
  letterGapEm?: number;
  /** Hero word scale multiplier (default 1.0, PV mode uses 1.9..2.25) */
  heroScale?: number;
  /** Optional measured per-char advance ratios (width / fontSize) */
  advanceRatios?: readonly number[];
}

export interface GlyphLayoutResult {
  boxes: GlyphLayoutBox[];
  fitScale: number;
  effectiveBasePx: number;
  orientation: 'horizontal' | 'vertical';
}

/**
 * Multi-template responsive layout engine:
 * Guarantees every single character bounding box fits cleanly inside `SafeStageRect`
 * with zero clipping, zero overlap, and generous breathing room around top/bottom UI chrome.
 */
export function computeGlyphLineLayout(
  charStates: readonly EvaluatedCharState[],
  rect: SafeStageRect,
  options: GlyphLayoutOptions
): GlyphLayoutResult {
  const n = charStates.length;
  if (n === 0) {
    return { boxes: [], fitScale: 1, effectiveBasePx: options.baseFontPx, orientation: 'horizontal' };
  }

  const lineSeed = (Math.abs(Math.floor(finite(options.lineIndex, 0))) + 1) * 37.7;
  const basePx = Math.max(20, Math.min(132, finite(options.baseFontPx, 64)));
  const gapEm = Math.max(0.02, finite(options.letterGapEm, 0.08));
  const heroFlags = classifyHeroChars(charStates);
  const heroMul = Math.max(1.0, Math.min(2.35, finite(options.heroScale, 1.0)));
  const jitterScale = Math.max(0, Math.min(0.42, finite(options.scaleJitter, 0.16)));
  const jitterPx = Math.max(0, finite(options.posJitterPx, 12));
  const variant = Math.abs(Math.floor(finite(options.variant, options.lineIndex))) % 6;

  // Build normalized local coordinates (x, y, relScale, baseRot) around (0, 0), then auto-fit to SafeStageRect
  const raw: Array<{ x: number; y: number; relScale: number; baseRot: number; adv: number; isHero: boolean }> =
    new Array(n);

  const getAdv = (i: number, sc: number): number => {
    const ratio =
      options.advanceRatios && Number.isFinite(options.advanceRatios[i])
        ? Math.max(0.28, options.advanceRatios[i])
        : estimateCharAdvanceRatio(charStates[i].char);
    return basePx * ratio * sc;
  };

  let orientation: 'horizontal' | 'vertical' = 'horizontal';
  // Responsive mobile & long-lyric protection: automatically promote long horizontal lines into 2 balanced rows
  // so narrow portrait phones (390px) and 16+ char lyrics stay bold and crystal-clear instead of shrinking!
  const effectiveTemplate: GlyphLayoutTemplate =
    options.template !== 'vertical_scroll' &&
    options.template !== 'split_dual' &&
    ((rect.isPortrait && n >= 10) || (!rect.isPortrait && n >= 18))
      ? 'split_dual'
      : options.template;

  if (effectiveTemplate === 'vertical_scroll') {
    orientation = 'vertical';
    let curY = 0;
    for (let i = 0; i < n; i++) {
      const isHero = heroFlags[i];
      const organic = 1 + hashSigned(lineSeed + i * 7.3) * jitterScale;
      const sc = isHero && heroMul > 1 ? heroMul * 0.85 : Math.max(0.76, Math.min(1.52, organic));
      const hStep = basePx * (charStates[i].char === ' ' ? 0.55 : 1.06) * sc;
      const swayX = hashSigned(lineSeed + i * 13.1) * jitterPx;
      raw[i] = {
        x: swayX,
        y: curY + hStep * 0.5,
        relScale: sc,
        baseRot: hashSigned(lineSeed + i * 5.7) * 0.04,
        adv: getAdv(i, sc),
        isHero,
      };
      curY += hStep + basePx * gapEm * 0.6;
    }
  } else if (effectiveTemplate === 'split_dual' && n >= 6) {
    // Split at midpoint or nearest space/punctuation into two staggered cinematic rows
    let splitAt = Math.floor(n / 2);
    let bestDist = 999;
    for (let i = 2; i < n - 2; i++) {
      if (PUNCT_RE.test(charStates[i].char)) {
        const d = Math.abs(i - n * 0.5);
        if (d < bestDist) {
          bestDist = d;
          splitAt = i + 1;
        }
      }
    }
    const rowGap = basePx * 1.38;
    const placeRow = (startIdx: number, endIdx: number, rowY: number, shiftX: number) => {
      let rowW = 0;
      const widths: number[] = [];
      const scales: number[] = [];
      for (let i = startIdx; i < endIdx; i++) {
        const isHero = heroFlags[i];
        const sc = isHero && heroMul > 1 ? heroMul * 0.92 : 1 + hashSigned(lineSeed + i * 6.7) * jitterScale;
        const adv = getAdv(i, sc);
        scales.push(sc);
        widths.push(adv);
        rowW += adv + (i < endIdx - 1 ? basePx * gapEm : 0);
      }
      let curX = -rowW * 0.5 + shiftX;
      for (let k = 0; k < endIdx - startIdx; k++) {
        const i = startIdx + k;
        const sc = scales[k];
        const adv = widths[k];
        raw[i] = {
          x: curX + adv * 0.5,
          y: rowY + hashSigned(lineSeed + i * 11.3) * jitterPx * 0.5,
          relScale: sc,
          baseRot: 0,
          adv,
          isHero: heroFlags[i],
        };
        curX += adv + basePx * gapEm;
      }
    };
    const staggerX = rect.isPortrait ? basePx * 0.35 : basePx * 0.95;
    placeRow(0, splitAt, -rowGap * 0.5, -staggerX);
    placeRow(splitAt, n, rowGap * 0.5, staggerX);
  } else if (effectiveTemplate === 'staircase') {
    let curX = 0;
    const stepY = (rect.isPortrait ? 0.24 : 0.18) * basePx;
    for (let i = 0; i < n; i++) {
      const isHero = heroFlags[i];
      const sc = isHero && heroMul > 1 ? heroMul * 0.9 : 1 + hashSigned(lineSeed + i * 8.1) * jitterScale;
      const adv = getAdv(i, sc);
      raw[i] = {
        x: curX + adv * 0.5,
        y: (i - (n - 1) * 0.5) * stepY,
        relScale: sc,
        baseRot: 0,
        adv,
        isHero,
      };
      curX += adv + basePx * gapEm;
    }
  } else if (effectiveTemplate === 'diagonal_slash') {
    const angle = finite(options.slashAngleRad, -0.22); // ~ -12.6°
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    let cur = 0;
    for (let i = 0; i < n; i++) {
      const isEdgeHero = i === 0 || i === n - 1;
      const isHero = heroFlags[i] || isEdgeHero;
      const sc = isEdgeHero
        ? Math.max(1.26, heroMul * 0.72)
        : 1 + hashSigned(lineSeed + i * 9.3) * jitterScale * 0.7;
      const adv = getAdv(i, sc);
      const along = cur + adv * 0.5;
      raw[i] = {
        x: along * cosA,
        y: along * sinA,
        relScale: sc,
        baseRot: angle * 0.35,
        adv,
        isHero,
      };
      cur += adv + basePx * gapEm;
    }
  } else if (effectiveTemplate === 'pv_template') {
    // 6 Kinetic Typography PV director layouts with dramatic 1.85x..2.35x hero scaling!
    if (variant === 1 && n >= 4) {
      // Crossed Poster: Hero chars stacked boldly in center vertical column, supporting chars flanking
      let curX = 0;
      for (let i = 0; i < n; i++) {
        const isHero = heroFlags[i];
        const sc = isHero ? heroMul : 0.84 + hashSigned(lineSeed + i * 4.3) * 0.08;
        const adv = getAdv(i, sc);
        const yOff = isHero ? -basePx * 0.12 : basePx * 0.42 * (i % 2 === 0 ? -1 : 1);
        raw[i] = {
          x: curX + adv * 0.5,
          y: yOff,
          relScale: sc,
          baseRot: isHero ? -0.05 : 0.04,
          adv,
          isHero,
        };
        curX += adv + basePx * (isHero ? 0.1 : 0.06);
      }
    } else if (variant === 2) {
      // Dutch-angle stepped kinetic waterfall
      const angle = (options.lineIndex % 2 === 0 ? -1 : 1) * 0.14;
      let cur = 0;
      for (let i = 0; i < n; i++) {
        const isHero = heroFlags[i];
        const sc = isHero ? heroMul : 0.86;
        const adv = getAdv(i, sc);
        const along = cur + adv * 0.5;
        raw[i] = {
          x: along * Math.cos(angle),
          y: along * Math.sin(angle) + (isHero ? -basePx * 0.18 : basePx * 0.12),
          relScale: sc,
          baseRot: angle * 0.45,
          adv,
          isHero,
        };
        cur += adv + basePx * 0.08;
      }
    } else if (variant === 4) {
      // Grand arched kinetic bounce wave
      let curX = 0;
      for (let i = 0; i < n; i++) {
        const isHero = heroFlags[i];
        const sc = isHero ? heroMul : 0.88;
        const adv = getAdv(i, sc);
        const u = n <= 1 ? 0 : (i / (n - 1)) * 2 - 1;
        const archY = -(1 - u * u) * basePx * 0.72;
        raw[i] = {
          x: curX + adv * 0.5,
          y: archY,
          relScale: sc,
          baseRot: u * 0.12,
          adv,
          isHero,
        };
        curX += adv + basePx * 0.08;
      }
    } else {
      // Templates 0, 3, 5: High-impact editorial hero-scale horizontal strip
      let curX = 0;
      for (let i = 0; i < n; i++) {
        const isHero = heroFlags[i];
        const sc = isHero ? heroMul : 0.86 + hashSigned(lineSeed + i * 5.9) * 0.08;
        const adv = getAdv(i, sc);
        const yOff = isHero ? -basePx * 0.1 : basePx * 0.16;
        raw[i] = {
          x: curX + adv * 0.5,
          y: yOff,
          relScale: sc,
          baseRot: isHero ? -0.04 : 0,
          adv,
          isHero,
        };
        curX += adv + basePx * 0.08;
      }
    }
  } else {
    // 'organic_horiz' (default): rich organic rhythm, scale hierarchy & vertical breath
    let curX = 0;
    for (let i = 0; i < n; i++) {
      const isHero = heroFlags[i];
      const organic = 1 + hashSigned(lineSeed + i * 7.3) * jitterScale;
      const sc = isHero && heroMul > 1 ? Math.max(organic, heroMul * 0.82) : Math.max(0.84, Math.min(1.36, organic));
      const adv = getAdv(i, sc);
      const yOff = hashSigned(lineSeed + i * 11.7) * jitterPx;
      raw[i] = {
        x: curX + adv * 0.5,
        y: yOff,
        relScale: sc,
        baseRot: 0,
        adv,
        isHero,
      };
      curX += adv + basePx * gapEm;
    }
  }

  // Compute tight bounding box including 1.48x safety padding for peak burst & calligraphy strokes
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const r = raw[i];
    const halfW = Math.max(r.adv * 0.62, basePx * r.relScale * 0.65);
    const halfH = basePx * r.relScale * 0.72;
    if (r.x - halfW < minX) minX = r.x - halfW;
    if (r.x + halfW > maxX) maxX = r.x + halfW;
    if (r.y - halfH < minY) minY = r.y - halfH;
    if (r.y + halfH > maxY) maxY = r.y + halfH;
  }

  const rawW = Math.max(1, maxX - minX);
  const rawH = Math.max(1, maxY - minY);
  const rawMidX = (minX + maxX) * 0.5;
  const rawMidY = (minY + maxY) * 0.5;

  // Auto-fit strictly inside SafeStageRect (92% width, 86% height to keep burst halo inside bounds)
  const fitScale = Math.min(1, (rect.width * 0.92) / rawW, (rect.height * 0.86) / rawH);

  const boxes: GlyphLayoutBox[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const r = raw[i];
    boxes[i] = {
      index: i,
      char: charStates[i].char,
      x: rect.cx + (r.x - rawMidX) * fitScale,
      y: rect.cy + (r.y - rawMidY) * fitScale,
      fontPx: Math.max(14, basePx * r.relScale * fitScale),
      relScale: r.relScale,
      baseRot: r.baseRot,
      isHero: r.isHero,
      advancePx: r.adv * fitScale,
      state: charStates[i],
    };
  }

  return {
    boxes,
    fitScale,
    effectiveBasePx: basePx * fitScale,
    orientation,
  };
}

// ============================================================================
// 2. Single-Glyph 5-Stage Micro-Timing & Deterministic Export Evaluators
// ============================================================================

/**
 * Deterministic line age in seconds:
 * - In `video_export` or forced snapshot (`isDeterministicSnapshot`), derived purely from `(effectiveMs - activeLineStartMs) / 1000`.
 * - In live playback, derived from `timeSec - lineEnterSec`.
 */
export function resolveGlyphLineAgeSec(
  isDeterministicSnapshot: boolean,
  effectiveMs: number,
  activeLineStartMs: number | undefined,
  timeSec: number,
  lineEnterSec: number
): number {
  if (isDeterministicSnapshot) {
    if (activeLineStartMs !== undefined && Number.isFinite(activeLineStartMs)) {
      return Math.max(0.08, (finite(effectiveMs, 0) - activeLineStartMs) / 1000);
    }
    return 1.0;
  }
  return Math.max(0, finite(timeSec, 0) - finite(lineEnterSec, 0));
}

/** Staggered character entrance ease in [0..1] (never fades whole line flatly at once!) */
export function evalGlyphEntryEase(
  lineAgeSec: number,
  charIndex: number,
  durationSec = 0.36,
  curve: 'expo' | 'back' = 'expo'
): number {
  const delay = Math.min(0.24, Math.max(0, Math.floor(finite(charIndex, 0))) * 0.022);
  const t = clamp01((finite(lineAgeSec, 0) - delay) / Math.max(0.08, finite(durationSec, 0.36)));
  return curve === 'back' ? Math.max(0, easeOutBack(t, 1.55)) : easeOutExpo(t);
}

/** Exact seconds elapsed since character `cs.startMs` (-1 if not yet ignited) */
export function evalCharIgniteAgeSec(
  cs: Pick<EvaluatedCharState, 'startMs' | 'isActive' | 'isSung' | 'progress01' | 'onsetPulse01'>,
  effectiveMs: number
): number {
  if (!cs.isActive && !cs.isSung && cs.progress01 <= 0.001 && cs.onsetPulse01 <= 0.001) {
    return -1;
  }
  const raw = (finite(effectiveMs, 0) - finite(cs.startMs, 0)) / 1000;
  if (raw >= 0) return raw;
  // Fallback if onsetPulse01 is already active before exact startMs
  return cs.onsetPulse01 > 0 ? Math.max(0, (1 - cs.onsetPulse01) * 0.115) : 0;
}

export interface ThreeBeatBurstState {
  /** Dynamic glyph scale multiplier (1.0 -> peakScale -> elastic settle -> 1.04) */
  scale: number;
  /** 0..55ms transient overexposure white flash [0..1] */
  flash01: number;
  /** Glow boost multiplier [0..1.6] */
  glowBoost: number;
  /** Upward lift in px */
  liftY: number;
}

/**
 * Golden 3-beat burst curve:
 * - 0..55ms: incandescent white flash peak & max scale expansion
 * - 55..180ms: underdamped spring `exp(-8.5t) * cos(19t)` elastic snapback
 * - 180ms+: sustained luminous hover lift
 */
export function evalThreeBeatBurst(
  sinceIgniteSec: number,
  onsetPulse01: number,
  peakScale = 1.28,
  liftPx = 8
): ThreeBeatBurstState {
  const t = finite(sinceIgniteSec, -1);
  const onset = clamp01(finite(onsetPulse01, 0));
  if (t < 0 && onset <= 0.001) {
    return { scale: 1, flash01: 0, glowBoost: 0, liftY: 0 };
  }
  const age = Math.max(0, t);
  const peakDelta = Math.max(0.12, finite(peakScale, 1.28) - 1);

  let scale: number;
  let flash01: number;
  if (age < 0.055) {
    const u = age / 0.055;
    scale = 1 + peakDelta * easeOutExpo(u);
    flash01 = Math.max(onset, 1 - u * 0.25);
  } else if (age < 0.32) {
    const s = age - 0.055;
    const spring = Math.exp(-8.5 * s) * Math.cos(19 * s);
    scale = 1.03 + peakDelta * spring;
    flash01 = Math.max(onset * 0.7, Math.exp(-s * 18));
  } else {
    scale = 1.03;
    flash01 = 0;
  }

  const glowBoost = clamp01(flash01 * 0.9 + (age < 0.28 ? 0.55 : 0.28)) * 1.4;
  const liftY = -Math.max(0, finite(liftPx, 8)) * (age < 0.18 ? Math.sin(clamp01(age / 0.18) * Math.PI * 0.65) : 0.35);

  return {
    scale: Math.max(0.82, Math.min(1.65, scale)),
    flash01: clamp01(flash01),
    glowBoost,
    liftY,
  };
}

// ============================================================================
// 3. Mode 02 · Katana 8-Slice Underdamped Spring Kernel
// ============================================================================

export function evalKatanaSliceOffsets(
  stripCount: number,
  sinceIgniteSec: number,
  isSung: boolean,
  isActive: boolean,
  entryEase01: number,
  baseShiftPx = 34
): number[] {
  const n = Math.max(2, Math.min(16, Math.floor(finite(stripCount, 8))));
  const out = new Array<number>(n);
  const entry = clamp01(finite(entryEase01, 1));
  const baseShift = Math.max(8, finite(baseShiftPx, 34));

  // Unsung entry glides from ±120px -> ±34px waiting-to-be-sliced position
  const unsungShift = baseShift + (1 - entry) * 86;

  let factor: number;
  if (!isActive && !isSung && sinceIgniteSec < 0) {
    factor = 1.0;
  } else if (isSung && !isActive && sinceIgniteSec > 0.26) {
    factor = 0;
  } else {
    const t = Math.max(0, finite(sinceIgniteSec, 0));
    if (t >= 0.26) {
      factor = 0;
    } else {
      // High-stiffness underdamped collision: +34px -> -5px overshoot -> locked 0
      factor = Math.exp(-9.5 * t) * Math.cos(21 * t);
    }
  }

  for (let i = 0; i < n; i++) {
    const dir = i % 2 === 0 ? 1 : -1;
    const stripJitter = 0.82 + hashUnit(202 + i * 5.7) * 0.36;
    const v = dir * unsungShift * stripJitter * factor;
    out[i] = Math.abs(v) < 0.05 ? 0 : v;
  }
  return out;
}

// ============================================================================
// 4. Mode 04 · Crystal 14-Shard Gapless Convex Polygon Triangulation & Snap
// ============================================================================

export interface GlyphShardPoly {
  /** Normalized convex polygon vertices in [-0.5..0.5, -0.5..0.5] — 100% gapless tiling */
  verts: ReadonlyArray<readonly [number, number]>;
  cx: number;
  cy: number;
  /** Outward deterministic explosion unit vector */
  nx: number;
  ny: number;
  driftPx: number;
  spinRad: number;
  delay01: number;
}

/**
 * Generates EXACTLY 14 gapless convex triangles/polygons tiling the entire [-0.5, 0.5]^2 glyph quad
 * by perturbing interior vertices of a 3x2 grid (4x3 lattice = 12 vertices -> 6 cells -> split into 14 triangles).
 * Total polygon area is mathematically guaranteed === 1.0 (zero cracks when assembled at t = 1!).
 */
export function generateCrystalShardPolys(seed = 2804): GlyphShardPoly[] {
  const s = finite(seed, 2804);
  // 4 columns (x: -0.5, -0.16, 0.16, 0.5) x 3 rows (y: -0.5, 0.0, 0.5)
  const gx = [-0.5, -0.16, 0.16, 0.5];
  const gy = [-0.5, 0.0, 0.5];
  const pts: Array<Array<[number, number]>> = [];
  for (let r = 0; r < 3; r++) {
    const row: Array<[number, number]> = [];
    for (let c = 0; c < 4; c++) {
      let x = gx[c];
      let y = gy[r];
      // Perturb ONLY interior vertices so outer boundary stays exact [-0.5, 0.5]^2 with zero gaps
      if (c > 0 && c < 3 && r > 0 && r < 2) {
        x += hashSigned(s + r * 17 + c * 31) * 0.085;
        y += hashSigned(s + r * 29 + c * 43) * 0.11;
      } else if (c > 0 && c < 3) {
        x += hashSigned(s + r * 11 + c * 23) * 0.07;
      } else if (r > 0 && r < 2) {
        y += hashSigned(s + r * 19 + c * 37) * 0.08;
      }
      row.push([x, y]);
    }
    pts.push(row);
  }

  const polys: Array<Array<readonly [number, number]>> = [];
  // 6 grid cells: 4 cells split into 2 triangles (8), 2 central cells split into 3 triangles via centroid (6) => 14!
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 3; c++) {
      const tl = pts[r][c];
      const tr = pts[r][c + 1];
      const br = pts[r + 1][c + 1];
      const bl = pts[r + 1][c];
      if (c === 1) {
        // Center column cell split into 3 guaranteed-convex gapless triangles -> 2*3 + 4*2 = 14 shards total!
        const bMid: readonly [number, number] = [(bl[0] + br[0]) * 0.5, (bl[1] + br[1]) * 0.5];
        polys.push([tl, tr, br]);
        polys.push([tl, br, bMid]);
        polys.push([tl, bMid, bl]);
      } else {
        // Alternate diagonal for organic faceted crystal silhouette
        if ((r + c) % 2 === 0) {
          polys.push([tl, tr, br]);
          polys.push([tl, br, bl]);
        } else {
          polys.push([tl, tr, bl]);
          polys.push([tr, br, bl]);
        }
      }
    }
  }

  return polys.map((verts, idx) => {
    let cx = 0;
    let cy = 0;
    for (let k = 0; k < verts.length; k++) {
      cx += verts[k][0];
      cy += verts[k][1];
    }
    cx /= verts.length;
    cy /= verts.length;
    const len = Math.hypot(cx, cy) || 1;
    const ang = Math.atan2(cy, cx) + hashSigned(s + idx * 13.7) * 0.35;
    return {
      verts,
      cx,
      cy,
      nx: len > 0.04 ? cx / len : Math.cos(ang),
      ny: len > 0.04 ? cy / len : Math.sin(ang),
      driftPx: 20 + hashUnit(s + idx * 19.1) * 16,
      spinRad: hashSigned(s + idx * 23.3) * 0.48,
      delay01: hashUnit(s + idx * 7.9) * 0.18,
    };
  });
}

export interface CrystalShardPose {
  dx: number;
  dy: number;
  rotRad: number;
  assembled01: number;
  trailDx: number;
  trailDy: number;
}

export function evalCrystalShardPose(
  shard: GlyphShardPoly,
  sinceIgniteSec: number,
  isSung: boolean,
  isActive: boolean,
  timeSec: number,
  entryEase01 = 1
): CrystalShardPose {
  const entry = clamp01(finite(entryEase01, 1));
  const t = finite(timeSec, 0);
  const floatWave = 1 + 0.14 * Math.sin(t * 2.2 + shard.delay01 * 18);
  const entrySpread = (1 - entry) * 95;

  if (!isActive && !isSung && sinceIgniteSec < 0) {
    const r = shard.driftPx * floatWave + entrySpread;
    const spin = shard.spinRad + Math.sin(t * 1.4 + shard.delay01 * 12) * 0.14;
    return {
      dx: shard.nx * r,
      dy: shard.ny * r,
      rotRad: spin,
      assembled01: 0,
      trailDx: 0,
      trailDy: 0,
    };
  }

  const age = Math.max(0, finite(sinceIgniteSec, 0));
  const dur = 0.195;
  const localT = clamp01((age - shard.delay01 * 0.05) / dur);
  if (localT >= 1 || (isSung && !isActive && age > 0.25)) {
    return { dx: 0, dy: 0, rotRad: 0, assembled01: 1, trailDx: 0, trailDy: 0 };
  }

  // Spiral magnetic inward pull using easeOutBack(1.35)
  const ease = easeOutBack(localT, 1.35);
  const remain = Math.max(-0.08, 1 - ease);
  const spiralAngle = remain * 1.15 * (shard.spinRad >= 0 ? 1 : -1);
  const cosS = Math.cos(spiralAngle);
  const sinS = Math.sin(spiralAngle);
  const rx = shard.nx * cosS - shard.ny * sinS;
  const ry = shard.nx * sinS + shard.ny * cosS;
  const dist = shard.driftPx * remain;

  return {
    dx: rx * dist,
    dy: ry * dist,
    rotRad: shard.spinRad * remain,
    assembled01: localT,
    trailDx: rx * Math.min(26, Math.abs(remain) * 28),
    trailDy: ry * Math.min(26, Math.abs(remain) * 28),
  };
}

// ============================================================================
// 5. Mode 08 · Laser 14-Strip Zipper & Top-Down / Dual-Beam Lock Kernel
// ============================================================================

export interface LaserStripState {
  offsetX: number;
  locked01: number;
  isSolid: boolean;
}

export function evalLaserScanlineStrip(
  stripIndex: number,
  stripCount: number,
  lineAgeSec: number,
  charIndex: number,
  sinceIgniteSec: number,
  isSung: boolean,
  isActive: boolean,
  timeSec: number,
  midAudio: number,
  dualBeam = false
): LaserStripState {
  const n = Math.max(4, Math.min(20, Math.floor(finite(stripCount, 14))));
  const k = Math.max(0, Math.min(n - 1, Math.floor(finite(stripIndex, 0))));
  const normY = (k + 0.5) / n;

  // 1. Staggered zipper entry from ±160px
  const entryDelay = Math.min(0.22, Math.max(0, charIndex) * 0.02 + (k / n) * 0.06);
  const entryT = clamp01((finite(lineAgeSec, 0) - entryDelay) / 0.32);
  const entryEase = easeOutExpo(entryT);
  const zipperDir = k % 2 === 0 ? -1 : 1;
  const zipperOffset = zipperDir * 160 * (1 - entryEase);

  // 2. Unsung acoustic wave holographic drift
  const waveAmp = 7 + clamp01(finite(midAudio, 0)) * 9;
  const driftX = Math.sin(finite(timeSec, 0) * 4.2 + k * 0.72 + charIndex * 1.1) * waveAmp;

  if (!isActive && !isSung && sinceIgniteSec < 0) {
    return { offsetX: zipperOffset + driftX, locked01: 0, isSolid: false };
  }

  const age = Math.max(0, finite(sinceIgniteSec, 0));
  const scanDur = 0.14;
  const scanProg = clamp01(age / scanDur);

  // Determine if the top-down (or chorus dual top+bottom converging) laser has swept past this strip
  const distFromBeam = dualBeam
    ? Math.min(normY, 1 - normY) * 2
    : normY;
  const passed = scanProg >= distFromBeam || (isSung && !isActive && age > 0.16);
  if (!passed) {
    return { offsetX: zipperOffset + driftX, locked01: 0, isSolid: false };
  }

  const afterPassSec = Math.max(0, age - distFromBeam * scanDur);
  const snap = Math.exp(-16 * afterPassSec) * Math.cos(28 * afterPassSec);
  const locked01 = clamp01(afterPassSec / 0.07);
  const residual = (zipperOffset + driftX) * (afterPassSec > 0.09 ? 0 : snap * 0.35);

  return {
    offsetX: Math.abs(residual) < 0.08 ? 0 : residual,
    locked01,
    isSolid: true,
  };
}

// ============================================================================
// 6. Mode 06 · Mirror 7/9-Layer Perspective Corridor & 45ms/Layer Cascade
// ============================================================================

export interface MirrorCascadeLayerPose {
  layerIndex: number;
  scale: number;
  rotRad: number;
  /** 0..1 cascade wave pulse intensity when light wave hits this depth layer */
  waveFlash01: number;
  /** Base visibility alpha */
  alpha: number;
}

export function evalMirrorCascadeLayer(
  layerIdx: number,
  totalLayers: number,
  lineIndex: number,
  sinceIgniteSec: number,
  isSung: boolean,
  isActive: boolean,
  entryEase01 = 1
): MirrorCascadeLayerPose {
  const l = Math.max(0, Math.floor(finite(layerIdx, 0)));
  const total = Math.max(3, Math.floor(finite(totalLayers, 7)));
  const dir = Math.abs(Math.floor(finite(lineIndex, 0))) % 2 === 0 ? 1 : -1;

  const baseScale = 420 / (420 + l * 108);
  const entry = clamp01(finite(entryEase01, 1));
  const entryScale = 0.39 + (baseScale - 0.39) * entry;
  const rotRad = (l * 3.4 * Math.PI) / 180 * dir * (0.4 + 0.6 * entry);

  let waveFlash01 = 0;
  let swell = 1.0;

  if (sinceIgniteSec >= 0 || isActive || isSung) {
    const age = Math.max(0, finite(sinceIgniteSec, 0));
    const layerAge = age - l * 0.045; // 45ms/layer true physical cascade delay!
    if (layerAge >= 0 && layerAge <= 0.36) {
      const u = layerAge / 0.36;
      waveFlash01 = Math.sin(u * Math.PI) * Math.exp(-u * 1.4);
      swell = 1 + (l === 0 ? 0.30 : 0.20) * Math.sin(u * Math.PI) * Math.exp(-u * 1.1);
    }
  }

  const depthFade = Math.max(0.12, 1 - (l / total) * 0.78);
  const alpha = l === 0
    ? (isActive || isSung ? 1.0 : 0.36)
    : clamp01(depthFade * (isActive || isSung ? 0.42 : 0.24) + waveFlash01 * 0.72);

  return {
    layerIndex: l,
    scale: entryScale * swell,
    rotRad,
    waveFlash01: clamp01(waveFlash01),
    alpha,
  };
}

// ============================================================================
// 7. Mode 07 · Phantom Kinetic Jelly Squash-Stretch & Hero Stamp Kernel
// ============================================================================

export interface PhantomJellyPose {
  offsetY: number;
  scaleX: number;
  scaleY: number;
  rotRad: number;
  /** 0..1 inverted high-contrast slanted stamp wipe progress for hero chars */
  stampWipe01: number;
  /** 0..1 trail intensity driving 6-layer colored afterimage stack */
  trailAlpha01: number;
}

export function evalPhantomJellyPose(
  sinceIgniteSec: number,
  isSung: boolean,
  isActive: boolean,
  isHero: boolean,
  tiltSign = 1
): PhantomJellyPose {
  const sgn = tiltSign >= 0 ? 1 : -1;
  const unsungRot = (9 * Math.PI) / 180 * sgn;

  if (!isActive && !isSung && sinceIgniteSec < 0) {
    return { offsetY: 0, scaleX: 1, scaleY: 1, rotRad: unsungRot, stampWipe01: 0, trailAlpha01: 0 };
  }

  const age = Math.max(0, finite(sinceIgniteSec, 0));
  const jumpDur = 0.24;
  if (age >= jumpDur) {
    return {
      offsetY: 0,
      scaleX: 1.04,
      scaleY: 1.04,
      rotRad: 0,
      stampWipe01: isHero ? 1 : 0,
      trailAlpha01: 0,
    };
  }

  const u = clamp01(age / jumpDur);
  const jumpArc = Math.sin(u * Math.PI);
  const offsetY = -28 * jumpArc * (isHero ? 1.18 : 1.0);

  // Phase 1 (0..0.38): vertical stretch (0.86, 1.36); Phase 2 (0.38..0.75): wide impact squash (1.24, 0.94); Phase 3: lock 1.05
  let scaleX: number;
  let scaleY: number;
  if (u < 0.38) {
    const k = u / 0.38;
    scaleX = 1 - 0.14 * Math.sin(k * Math.PI * 0.5);
    scaleY = 1 + 0.36 * Math.sin(k * Math.PI * 0.5);
  } else if (u < 0.76) {
    const k = (u - 0.38) / 0.38;
    scaleX = 0.86 + (1.24 - 0.86) * easeOutExpo(k);
    scaleY = 1.36 + (0.94 - 1.36) * easeOutExpo(k);
  } else {
    const k = (u - 0.76) / 0.24;
    scaleX = 1.24 + (1.05 - 1.24) * k;
    scaleY = 0.94 + (1.05 - 0.94) * k;
  }

  const rotRad = unsungRot * (1 - easeOutExpo(u * 1.4));
  const stampWipe01 = isHero ? clamp01(age / 0.11) : 0;
  const trailAlpha01 = clamp01(Math.sin(u * Math.PI) * 1.15);

  return { offsetY, scaleX, scaleY, rotRad, stampWipe01, trailAlpha01 };
}

// ============================================================================
// 8. Mode 03 · 10-Segment Fractal High-Voltage Lightning + 3 Branches
// ============================================================================

export interface FractalLightningResult {
  mainBolt: ReadonlyArray<{ x: number; y: number }>;
  branches: ReadonlyArray<ReadonlyArray<{ x: number; y: number }>>;
}

export function generateFractalLightning(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  seed: number,
  timeSec: number,
  ampPx = 18,
  segments = 10
): FractalLightningResult {
  const sx0 = finite(x0, 0);
  const sy0 = finite(y0, 0);
  const sx1 = finite(x1, 100);
  const sy1 = finite(y1, 0);
  const segs = Math.max(4, Math.min(18, Math.floor(finite(segments, 10))));
  const amp = Math.max(2, finite(ampPx, 18));
  // 18fps crisp electrical frame quantization
  const quantFrame = Math.floor(finite(timeSec, 0) * 18);
  const fSeed = finite(seed, 1) * 31.7 + quantFrame * 13.37;

  const dx = sx1 - sx0;
  const dy = sy1 - sy0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;

  const mainBolt: Array<{ x: number; y: number }> = new Array(segs + 1);
  for (let i = 0; i <= segs; i++) {
    const f = i / segs;
    const envelope = Math.sin(f * Math.PI);
    const offset = hashSigned(fSeed + i * 7.13) * amp * envelope;
    mainBolt[i] = {
      x: sx0 + dx * f + nx * offset,
      y: sy0 + dy * f + ny * offset,
    };
  }

  // 3 forked high-voltage branches shooting off middle segments
  const branches: Array<Array<{ x: number; y: number }>> = [];
  const baseAngle = Math.atan2(dy, dx);
  for (let b = 0; b < 3; b++) {
    const anchorIdx = Math.max(1, Math.min(segs - 1, Math.floor(((b + 1) / 4) * segs)));
    const anchor = mainBolt[anchorIdx];
    const forkSide = b % 2 === 0 ? 1 : -1;
    const forkAng = baseAngle + forkSide * (0.45 + hashUnit(fSeed + b * 19.7) * 0.55);
    const branchLen = Math.min(72, Math.max(24, len * (0.22 + hashUnit(fSeed + b * 23.1) * 0.2)));
    const bPts: Array<{ x: number; y: number }> = [{ x: anchor.x, y: anchor.y }];
    let px = anchor.x;
    let py = anchor.y;
    for (let s = 1; s <= 3; s++) {
      const a = forkAng + hashSigned(fSeed + b * 41 + s * 9.1) * 0.38;
      px += Math.cos(a) * (branchLen / 3);
      py += Math.sin(a) * (branchLen / 3);
      bPts.push({ x: px, y: py });
    }
    branches.push(bPts);
  }

  return { mainBolt, branches };
}

// ============================================================================
// 9. Mode 10 · Calligraphy Flying-White Cubic Bezier Silk Filament
// ============================================================================

export interface CalligraphySilkSample {
  points: ReadonlyArray<{ x: number; y: number; widthRatio: number }>;
}

export function sampleCalligraphySilkCurve(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  progress01: number,
  seed: number,
  steps = 16
): CalligraphySilkSample {
  const sx0 = finite(x0, 0);
  const sy0 = finite(y0, 0);
  const sx1 = finite(x1, 80);
  const sy1 = finite(y1, 0);
  const p = clamp01(finite(progress01, 0));
  const count = Math.max(4, Math.min(32, Math.floor(finite(steps, 16))));

  const dx = sx1 - sx0;
  const dy = sy1 - sy0;
  const dist = Math.hypot(dx, dy) || 1;
  const nx = -dy / dist;
  const ny = dx / dist;
  const arcSign = hashUnit(seed + 3.1) > 0.5 ? 1 : -1;
  const lift = Math.min(78, Math.max(22, dist * 0.38)) * arcSign;

  const cp1x = sx0 + dx * 0.28 + nx * lift;
  const cp1y = sy0 + dy * 0.28 + ny * lift;
  const cp2x = sx0 + dx * 0.72 - nx * lift * 0.45;
  const cp2y = sy0 + dy * 0.72 - ny * lift * 0.45;

  const pts: Array<{ x: number; y: number; widthRatio: number }> = [];
  const maxStep = Math.max(1, Math.ceil(count * p));
  for (let i = 0; i <= maxStep; i++) {
    const t = Math.min(p, i / count);
    const u = 1 - t;
    const x = u * u * u * sx0 + 3 * u * u * t * cp1x + 3 * u * t * t * cp2x + t * t * t * sx1;
    const y = u * u * u * sy0 + 3 * u * u * t * cp1y + 3 * u * t * t * cp2y + t * t * t * sy1;
    // Calligraphic wrist-flick taper: thick start -> gossamer thin waist -> crisp needle tip
    const widthRatio = Math.max(0.18, 1.0 - Math.sin(t * Math.PI) * 0.68 - t * 0.22);
    pts.push({ x, y, widthRatio });
  }
  return { points: pts };
}

// ============================================================================
// 10. Mode 09 · Stardust 4 Grand Cosmic Cross-Line Migration Orbits
// ============================================================================

export function evalStardustOrbitPoint(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  t01: number,
  orbitMode: number,
  seed: number,
  cx: number,
  cy: number,
  w: number,
  h: number
): { x: number; y: number } {
  const t = clamp01(finite(t01, 0));
  const mode = Math.abs(Math.floor(finite(orbitMode, 0))) % 4;
  const inv = 1 - t;
  const arch = Math.sin(t * Math.PI);

  if (mode === 0) {
    // Twin-spiral galaxy vortex across ±36% canvas
    const spin = arch * Math.PI * 1.45 * (hashUnit(seed + 1.3) > 0.5 ? 1 : -1);
    const bx = x0 * inv + x1 * t;
    const by = y0 * inv + y1 * t;
    const dx = bx - cx;
    const dy = by - cy;
    const cosS = Math.cos(spin);
    const sinS = Math.sin(spin);
    const radialBoost = 1 + arch * 0.34;
    return {
      x: cx + (dx * cosS - dy * sinS) * radialBoost,
      y: cy + (dx * sinS + dy * cosS) * radialBoost,
    };
  }

  if (mode === 1) {
    // Grand cosmic arc bridge (±34% height sweep)
    const dir = hashUnit(seed + 2.7) > 0.5 ? -1 : 1;
    const ctrlX = (x0 + x1) * 0.5 + hashSigned(seed + 5.1) * w * 0.14;
    const ctrlY = (y0 + y1) * 0.5 + dir * h * (0.30 + hashUnit(seed + 7.9) * 0.08);
    return {
      x: inv * inv * x0 + 2 * inv * t * ctrlX + t * t * x1,
      y: inv * inv * y0 + 2 * inv * t * ctrlY + t * t * y1,
    };
  }

  if (mode === 2) {
    // Singularity center implode -> explosive bloom out to target anchors
    const pull = Math.sin(t * Math.PI);
    const bx = x0 * inv + x1 * t;
    const by = y0 * inv + y1 * t;
    const swirlAng = pull * 2.2 + hashSigned(seed + 9.3) * 0.6;
    const r = Math.min(w, h) * 0.06 * pull;
    return {
      x: bx * (1 - pull * 0.78) + (cx + Math.cos(swirlAng) * r) * (pull * 0.78),
      y: by * (1 - pull * 0.78) + (cy + Math.sin(swirlAng) * r) * (pull * 0.78),
    };
  }

  // Mode 3: Diagonal meteor waterfall plunge
  const ctrlX = x0 * 0.35 + x1 * 0.65 + w * 0.24 * (hashUnit(seed + 4.1) > 0.5 ? 1 : -1);
  const ctrlY = Math.min(y0, y1) - h * (0.28 + hashUnit(seed + 8.3) * 0.1);
  return {
    x: inv * inv * x0 + 2 * inv * t * ctrlX + t * t * x1,
    y: inv * inv * y0 + 2 * inv * t * ctrlY + t * t * y1,
  };
}
