// SPDX-License-Identifier: GPL-3.0-only

/**
 * Aurune v2.9「狂潮十幕 · Kinetic Unleashed」Pure Math, Choreography & 3D/2D Physics Kernels.
 * - 100% deterministic (zero Math.random / Date.now — exact frame parity in `video_export`)
 * - Strictly finite outputs under arbitrary / adverse inputs (zero NaN / Infinity)
 * - Zero DOM/Canvas dependencies — directly unit-testable in Node Vitest
 */

import type { EvaluatedCharState } from '../../core/lyricTokenEngine';
import { clamp01 } from './cinemaModeKernels';
import {
  classifyHeroChars,
  finite,
  hashSigned,
  hashUnit,
  type SafeStageRect,
} from './glyphFxKernels';

// ============================================================================
// 1. Silky C2 Quintic Easing & Optical Afterglow Decay Curves
// ============================================================================

export function quinticEaseOut(t: number): number {
  const u = clamp01(finite(t, 0));
  const inv = 1 - u;
  return 1 - inv * inv * inv * inv * inv;
}

export function quinticEaseInOut(t: number): number {
  const u = clamp01(finite(t, 0));
  if (u < 0.5) return 16 * u * u * u * u * u;
  const f = -2 * u + 2;
  return 1 - (f * f * f * f * f) * 0.5;
}

/**
 * Silky optical flash & afterglow curve (ZERO harsh 1-frame strobing!):
 * Rapid 28ms rise followed by smooth exponential optical tail `exp(-t / tau)`.
 */
export function opticalDecayTail(ageSec: number, attackSec = 0.028, decayTauSec = 0.28): number {
  const age = finite(ageSec, -1);
  if (age < 0) return 0;
  const atk = Math.max(0.005, finite(attackSec, 0.028));
  const tau = Math.max(0.03, finite(decayTauSec, 0.28));
  if (age < atk) {
    return quinticEaseOut(age / atk);
  }
  return clamp01(Math.exp(-(age - atk) / tau));
}

// ============================================================================
// 2. Anti-Repetition Stage Choreography Director (60 Non-Repeating Combinations)
// ============================================================================

export interface LineChoreographyPlan {
  layoutVariant: number; // 0..4 (guaranteed != prev line)
  cameraMove: number; // 0..3 (guaranteed != prev line)
  burstVariant: number; // 0..2 (guaranteed != prev line)
  entrySide: -1 | 1; // strictly alternates every line
  tiltSign: -1 | 1; // strictly alternates every line
  isShortHeroLine: boolean;
  lengthBucket: 'short' | 'medium' | 'long';
  comboId: number; // 0..59
}

/**
 * Coprime multi-dimensional choreography director:
 * Mathematically guarantees that ANY two adjacent lines `lineIdx` and `lineIdx - 1`
 * NEVER share the same `layoutVariant`, `cameraMove`, `burstVariant`, `entrySide`, or `tiltSign`.
 */
export function resolveLineChoreography(
  lineIdx: number,
  text: string,
  charCount: number,
  isChorus: boolean
): LineChoreographyPlan {
  const idx = Math.max(0, Math.floor(finite(lineIdx, 0)));
  const safeText = typeof text === 'string' ? text : '';
  const len = Math.max(0, Math.floor(finite(charCount, Array.from(safeText).length)));

  // Step delta between idx and idx+1 is +2 or +3 mod 5 -> NEVER 0 mod 5!
  const layoutVariant = (idx * 2 + Math.floor(idx / 5)) % 5;
  // Step delta is +1 or +2 mod 4 -> NEVER 0 mod 4!
  const cameraMove = (idx + Math.floor(idx / 4)) % 4;
  // Step delta is +1 or +2 mod 3 -> NEVER 0 mod 3!
  const burstVariant = (idx + Math.floor(idx / 3)) % 3;

  const entrySide: -1 | 1 = idx % 2 === 0 ? -1 : 1;
  const tiltSign: -1 | 1 = idx % 2 === 0 ? 1 : -1;

  const isShortHeroLine = len > 0 && len <= 5;
  const lengthBucket: 'short' | 'medium' | 'long' =
    len <= 5 ? 'short' : len <= 10 ? 'medium' : 'long';

  const comboId = (layoutVariant * 12 + cameraMove * 3 + burstVariant + (isChorus ? 0 : 0)) % 60;

  return {
    layoutVariant,
    cameraMove,
    burstVariant,
    entrySide,
    tiltSign,
    isShortHeroLine,
    lengthBucket,
    comboId,
  };
}

// ============================================================================
// 3. Duration-Aware Syllable Weight Classifier (Rapid / Normal / Sustained)
// ============================================================================

export type SyllableWeightTier = 'rapid' | 'normal' | 'sustained';

export interface SyllableWeightProfile {
  tier: SyllableWeightTier;
  /** Peak scale multiplier: rapid 1.22x, normal 1.42x, sustained 1.48x */
  scaleMul: number;
  /** Recommended afterimage trail count: rapid 2, normal 5, sustained 6 */
  trailCount: number;
  /** Sustained secondary halo intensity [0..1] (>0 only when durationMs > 460ms) */
  sustainGlow01: number;
}

export function classifySyllableWeight(durationMs: number): SyllableWeightProfile {
  const dur = Math.max(40, finite(durationMs, 300));
  if (dur < 190) {
    return {
      tier: 'rapid',
      scaleMul: 1.22,
      trailCount: 2,
      sustainGlow01: 0,
    };
  }
  if (dur <= 460) {
    const t = clamp01((dur - 190) / (460 - 190));
    return {
      tier: 'normal',
      scaleMul: 1.38 + t * 0.10,
      trailCount: 4 + (t > 0.45 ? 1 : 0),
      sustainGlow01: 0,
    };
  }
  const sustainNorm = clamp01((dur - 460) / 520);
  return {
    tier: 'sustained',
    scaleMul: 1.44 + sustainNorm * 0.08,
    trailCount: 6,
    sustainGlow01: 0.45 + sustainNorm * 0.55,
  };
}

// ============================================================================
// 4. Mode 01 · Full-Song 90° Interlocking Architectural Maze World
// ============================================================================

export interface MazeWorldNode {
  lineIndex: number;
  text: string;
  worldX: number;
  worldY: number;
  /** Strictly 0, +PI/2, or -PI/2 so adjacent rooms trigger silky ±90° architectural flips! */
  orientationRad: number;
  scaleTier: number;
  corridorAngleRad: number;
}

export function buildInterlockingMazeWorld(
  lines: ReadonlyArray<{ text: string; isChorus?: boolean }>
): MazeWorldNode[] {
  const count = Math.max(0, lines.length);
  if (count === 0) return [];

  const nodes: MazeWorldNode[] = [];
  let curX = 0;
  let curY = 0;
  // Deterministic 90° turn pattern: 0 -> +90° -> 0 -> -90° -> +90° -> 0 ...
  const turns = [0, Math.PI * 0.5, 0, -Math.PI * 0.5, Math.PI * 0.5, 0, -Math.PI * 0.5];

  for (let i = 0; i < count; i++) {
    const orientationRad = turns[i % turns.length];
    const isChorus = Boolean(lines[i]?.isChorus);
    const scaleTier = isChorus ? 1.18 : 0.96 + hashUnit(i * 19.3 + 7) * 0.14;
    const stepDist = 660 + hashUnit(i * 31.7 + 11) * 180;
    const prevAngle = i === 0 ? 0 : orientationRad + (i % 3 === 0 ? 0.32 : -0.24);

    if (i > 0) {
      curX += Math.cos(prevAngle) * stepDist;
      curY += Math.sin(prevAngle) * stepDist;
    }

    nodes.push({
      lineIndex: i,
      text: lines[i]?.text || '',
      worldX: Number(curX.toFixed(2)),
      worldY: Number(curY.toFixed(2)),
      orientationRad,
      scaleTier,
      corridorAngleRad: prevAngle,
    });
  }
  return nodes;
}

// ============================================================================
// 5. Mode 02 · Full-Song Luxury Zine Collage Wall World
// ============================================================================

export interface ZineWorldNode {
  lineIndex: number;
  text: string;
  worldX: number;
  worldY: number;
  angleRad: number; // -18°..+20°
  scale: number;
  isPullQuote: boolean;
  stickerThemeIdx: number; // 0 = white, 1 = accent, 2 = gilded gold
}

export function buildZineCollageWorld(
  lines: ReadonlyArray<{ text: string; isChorus?: boolean }>,
  metaLines: readonly string[] = []
): ZineWorldNode[] {
  const nodes: ZineWorldNode[] = [];
  const count = lines.length;

  let curX = 0;
  let curY = 0;
  for (let i = 0; i < count; i++) {
    const sign = i % 2 === 0 ? 1 : -1;
    const deg = sign * (7 + hashUnit(i * 23.1 + 5) * 12); // ±7°..±19°
    const angleRad = (deg * Math.PI) / 180;
    if (i > 0) {
      curX += 580 + hashSigned(i * 17.3) * 120;
      curY += sign * (210 + hashUnit(i * 29.7) * 130);
    }

    nodes.push({
      lineIndex: i,
      text: lines[i]?.text || '',
      worldX: Number(curX.toFixed(2)),
      worldY: Number(curY.toFixed(2)),
      angleRad,
      scale: lines[i]?.isChorus ? 1.15 : 1.0,
      isPullQuote: false,
      stickerThemeIdx: i % 3,
    });

    // Inject giant 4.2x editorial Pull-Quote posters every 3 lines
    if (i % 3 === 0) {
      const pqText = (lines[i]?.text || '').trim().slice(0, 4);
      if (pqText) {
        nodes.push({
          lineIndex: i,
          text: pqText,
          worldX: Number((curX + 120 * sign).toFixed(2)),
          worldY: Number((curY - 190 * sign).toFixed(2)),
          angleRad: -angleRad * 0.65,
          scale: 3.4,
          isPullQuote: true,
          stickerThemeIdx: (i + 1) % 3,
        });
      }
    }
  }

  // Optional decorative editorial metadata stamps along the wall
  for (let m = 0; m < metaLines.length; m++) {
    const txt = (metaLines[m] || '').trim();
    if (!txt) continue;
    nodes.push({
      lineIndex: -1 - m,
      text: txt,
      worldX: m * 760 - 220,
      worldY: m % 2 === 0 ? -320 : 320,
      angleRad: (m % 2 === 0 ? -10 : 12) * (Math.PI / 180),
      scale: 0.72,
      isPullQuote: true,
      stickerThemeIdx: 2,
    });
  }

  return nodes;
}

// ============================================================================
// 6. Mode 03 · 5-Template Polar Orbital Cartography Layout
// ============================================================================

export interface OrbitalGlyphPose {
  index: number;
  char: string;
  x: number;
  y: number;
  fontPx: number;
  rotRad: number;
  rayX0: number;
  rayY0: number;
  rayX1: number;
  rayY1: number;
  isHero: boolean;
  telemetryTag: string;
  state: EvaluatedCharState;
}

export function computeOrbitalCartographyLayout(
  chars: readonly EvaluatedCharState[],
  layoutVariant: number,
  safeRect: SafeStageRect,
  fontScale = 1.0
): OrbitalGlyphPose[] {
  const n = chars.length;
  if (n === 0) return [];

  const variant = ((Math.floor(finite(layoutVariant, 0)) % 5) + 5) % 5;
  const fScale = Math.max(0.55, Math.min(1.8, finite(fontScale, 1.0)));
  const minDim = Math.min(safeRect.width, safeRect.height);
  const basePx = Math.max(22, Math.min(82, minDim * (safeRect.isPortrait ? 0.14 : 0.16) * fScale));
  const heroFlags = classifyHeroChars(chars);
  const cx = safeRect.cx;
  const cy = safeRect.cy;
  const poses: OrbitalGlyphPose[] = [];

  for (let i = 0; i < n; i++) {
    const u = n <= 1 ? 0.5 : i / (n - 1);
    const isHero = heroFlags[i];
    let x = cx;
    let y = cy;
    let rotRad = 0;
    let fontPx = basePx * (isHero ? 1.24 : 0.94);

    if (variant === 0) {
      // 0: Giant Polar Fan Ray Arc (-142° .. -38° upper sweep)
      const radius = Math.min(safeRect.width * 0.42, safeRect.height * 0.56);
      const ang = (-144 + u * 108) * (Math.PI / 180);
      x = cx + Math.cos(ang) * radius;
      y = cy + safeRect.height * 0.24 + Math.sin(ang) * radius;
      rotRad = (ang + Math.PI * 0.5) * 0.42;
      fontPx = Math.min(fontPx, (radius * 1.7) / Math.max(3, n));
    } else if (variant === 1) {
      // 1: Hero Core Center + Outer Astrolabe Tangent Ring
      const firstHero = heroFlags.indexOf(true);
      const centerIdx = firstHero >= 0 ? firstHero : 0;
      if (i === centerIdx) {
        x = cx;
        y = cy;
        fontPx = basePx * 1.85;
        rotRad = -0.05;
      } else {
        const ringIdx = i > centerIdx ? i - 1 : i;
        const ringTotal = Math.max(1, n - 1);
        const ang = -Math.PI * 0.75 + (ringIdx / ringTotal) * Math.PI * 1.7;
        const rx = safeRect.width * 0.34;
        const ry = safeRect.height * 0.34;
        x = cx + Math.cos(ang) * rx;
        y = cy + Math.sin(ang) * ry;
        rotRad = Math.sin(ang) * 0.16;
        fontPx = Math.min(basePx * 0.92, (minDim * 1.65) / Math.max(4, n));
      }
    } else if (variant === 2) {
      // 2: Twin Counter-Arcs (Upper sweeping arc + Lower counter-arc)
      const split = Math.ceil(n / 2);
      const isTop = i < split;
      const localCount = isTop ? split : Math.max(1, n - split);
      const localU = localCount <= 1 ? 0.5 : (isTop ? i : i - split) / (localCount - 1);
      const rx = safeRect.width * 0.38;
      const ry = safeRect.height * 0.24;
      const ang = isTop ? Math.PI + localU * Math.PI : localU * Math.PI;
      x = cx + (localU * 2 - 1) * rx;
      y = cy + (isTop ? -ry * 0.65 - Math.sin(localU * Math.PI) * ry * 0.45 : ry * 0.65 + Math.sin(localU * Math.PI) * ry * 0.45);
      rotRad = (localU - 0.5) * (isTop ? 0.18 : -0.18) * (Math.cos(ang) >= 0 ? 1 : 1);
      fontPx = Math.min(fontPx, (safeRect.width * 0.78) / Math.max(3, localCount));
    } else if (variant === 3) {
      // 3: 4-Quadrant Celestial Crosshairs (Horizontal spine + Vertical meridian)
      const split = Math.ceil(n * 0.55);
      if (i < split) {
        const lu = split <= 1 ? 0.5 : i / (split - 1);
        x = cx + (lu * 2 - 1) * safeRect.width * 0.36;
        y = cy - safeRect.height * 0.08 + Math.sin(lu * Math.PI) * -14;
        fontPx = Math.min(fontPx, (safeRect.width * 0.72) / Math.max(3, split));
      } else {
        const vCount = Math.max(1, n - split);
        const lu = vCount <= 1 ? 0.5 : (i - split) / (vCount - 1);
        x = cx + (i % 2 === 0 ? -1 : 1) * 18;
        y = cy + (lu * 2 - 1) * safeRect.height * 0.32 + safeRect.height * 0.06;
        fontPx = Math.min(fontPx * 0.92, (safeRect.height * 0.68) / Math.max(3, vCount));
      }
    } else {
      // 4: Golden Fibonacci Spiral Orbit
      const maxR = Math.min(safeRect.width * 0.38, safeRect.height * 0.36);
      const theta = -Math.PI * 0.85 + u * Math.PI * 2.1;
      const r = maxR * (0.24 + u * 0.76);
      x = cx + Math.cos(theta) * r * (safeRect.width / Math.max(1, safeRect.height) > 1.2 ? 1.18 : 1.0);
      y = cy + Math.sin(theta) * r;
      rotRad = Math.sin(theta) * 0.14;
      fontPx = Math.min(basePx * (0.85 + u * 0.35), (minDim * 1.8) / Math.max(4, n));
    }

    // Clamp safely inside SafeStageRect with half-glyph padding
    const padX = Math.min(fontPx * 0.65, safeRect.width * 0.14);
    const padY = Math.min(fontPx * 0.65, safeRect.height * 0.16);
    x = Math.max(safeRect.left + padX, Math.min(safeRect.right - padX, x));
    y = Math.max(safeRect.top + padY, Math.min(safeRect.bottom - padY, y));

    const dx = x - cx;
    const dy = y - cy;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = dx / dist;
    const ny = dy / dist;

    poses.push({
      index: i,
      char: chars[i].char,
      x,
      y,
      fontPx: Math.max(18, Math.min(118, fontPx)),
      rotRad,
      rayX0: cx + nx * Math.min(28, dist * 0.25),
      rayY0: cy + ny * Math.min(28, dist * 0.25),
      rayX1: x + nx * 28,
      rayY1: y + ny * 28,
      isHero,
      telemetryTag: `POS [${Math.round(x)},${Math.round(y)}] · Δ+${Math.round(118 + (isHero ? 34 : 18))}%`,
      state: chars[i],
    });
  }

  return poses;
}

// ============================================================================
// 7. Mode 05 · Analytic 2D Rigid-Body Gravity Drop & Neighbor Quake Kernel
// ============================================================================

export interface GravityDropPose {
  /** Vertical offset relative to baseline (negative = above baseline in air, 0 = resting on floor) */
  offsetY: number;
  scaleX: number;
  scaleY: number;
  /** Neighbor impact tilt angle in radians (±11° max) */
  tiltRad: number;
  /** 0..1 dust ring & spark burst right after first floor impact */
  impactBurst01: number;
  /** Camera downward slam quake offset in px (0..10px) */
  camQuakeY: number;
  /** True once glyph has hit the floor at least once */
  hasLanded: boolean;
  /** Vertical trail stretch factor [0..1] during free-fall */
  fallTrail01: number;
}

/**
 * Pure analytic deterministic 2D rigid-body gravity solver (`g = 4200 px/s^2`, `restitution = 0.42`):
 * Drops from `dropHeight` -> hits floor at ~125ms -> squashes `(1.28, 0.74)` -> 2 crisp bounces -> settles!
 */
export function evalGravityDropGlyphPose(
  sinceOnsetSec: number,
  charIdx: number,
  isHero: boolean,
  baseY: number,
  weightTier: SyllableWeightTier,
  neighborImpact01 = 0
): GravityDropPose {
  const age = finite(sinceOnsetSec, -1);
  const idx = Math.floor(finite(charIdx, 0));
  const nImp = clamp01(finite(neighborImpact01, 0));
  const dropH = weightTier === 'rapid' ? 165 : isHero ? 300 : 250;
  const g = 4200;
  // Time to reach floor under uniform gravity: t1 = sqrt(2h / g) (~0.11s..0.13s -> wait: sqrt(500/4200)=0.345s, scale time 2.6x for crisp 125ms slam!)
  const tScaled = age * 2.65;
  const tImpact1 = Math.sqrt((2 * dropH) / g);
  const vImpact1 = g * tImpact1;
  const restitution = weightTier === 'rapid' ? 0.34 : 0.42;

  const neighborTilt = nImp * ((idx % 2 === 0 ? 1 : -1) * 11 * Math.PI) / 180;

  if (age < 0) {
    // Hovering ready above baseline waiting for vocal onset
    const hoverWave = Math.sin(finite(baseY, 360) * 0.01 + idx * 1.1) * 5;
    return {
      offsetY: -dropH + hoverWave,
      scaleX: 0.94,
      scaleY: 1.06,
      tiltRad: neighborTilt * 0.25,
      impactBurst01: 0,
      camQuakeY: 0,
      hasLanded: false,
      fallTrail01: 0,
    };
  }

  if (tScaled < tImpact1) {
    // Free fall phase with aerodynamic vertical stretch!
    const fell = 0.5 * g * tScaled * tScaled;
    const frac = clamp01(tScaled / tImpact1);
    return {
      offsetY: -(dropH - fell),
      scaleX: 0.92 - frac * 0.10,
      scaleY: 1.08 + frac * 0.22,
      tiltRad: 0,
      impactBurst01: 0,
      camQuakeY: 0,
      hasLanded: false,
      fallTrail01: frac,
    };
  }

  // Post-impact bounce 1 & bounce 2
  const dt1 = tScaled - tImpact1;
  const v1 = vImpact1 * restitution;
  const durB1 = (2 * v1) / g;

  const v2 = v1 * restitution;
  const durB2 = (2 * v2) / g;

  let offsetY = 0;
  if (dt1 < durB1) {
    const h1 = v1 * dt1 - 0.5 * g * dt1 * dt1;
    offsetY = -Math.max(0, h1);
  } else if (dt1 < durB1 + durB2) {
    const dt2 = dt1 - durB1;
    const h2 = v2 * dt2 - 0.5 * g * dt2 * dt2;
    offsetY = -Math.max(0, h2);
  } else {
    offsetY = 0;
  }

  // Real elapsed seconds since first floor hit
  const realAfterHit = Math.max(0, age - tImpact1 / 2.65);

  // Squash & stretch impulse right on floor contact: (1.28, 0.74) -> spring settle (1, 1)
  const squashEnv = Math.exp(-realAfterHit * 18) * Math.cos(realAfterHit * 24);
  const heroMul = isHero ? 1.15 : 1.0;
  const scaleX = 1 + 0.28 * squashEnv * heroMul;
  const scaleY = 1 - 0.26 * squashEnv * heroMul;

  const impactBurst01 = realAfterHit < 0.36 ? 1 - realAfterHit / 0.36 : 0;
  const camQuakeY =
    realAfterHit < 0.22
      ? Math.sin(realAfterHit * 44) * Math.exp(-realAfterHit * 16) * (isHero ? 9.5 : 5.5)
      : 0;

  return {
    offsetY,
    scaleX: Math.max(0.72, Math.min(1.42, scaleX)),
    scaleY: Math.max(0.68, Math.min(1.38, scaleY)),
    tiltRad: neighborTilt,
    impactBurst01: clamp01(impactBurst01),
    camQuakeY,
    hasLanded: true,
    fallTrail01: 0,
  };
}

// ============================================================================
// 8. Mode 06 · 6-Template High-Contrast Split-Shutter Cinema Panels
// ============================================================================

export type ShutterPanelStyle = 'obsidian_glow' | 'inverted_bright' | 'accent_raster';

export interface SplitShutterPanel {
  polygon: ReadonlyArray<readonly [number, number]>;
  style: ShutterPanelStyle;
  /** Direction vector for mechanical shutter close/open animation */
  slideDx: number;
  slideDy: number;
}

export interface SplitShutterLayout {
  panels: SplitShutterPanel[];
  blades: Array<{ x0: number; y0: number; x1: number; y1: number }>;
}

export function buildSplitShutterPanels(
  variant: number,
  w: number,
  h: number,
  kick01 = 0
): SplitShutterLayout {
  const sw = Math.max(240, finite(w, 1280));
  const sh = Math.max(180, finite(h, 720));
  const v = ((Math.floor(finite(variant, 0)) % 6) + 6) % 6;
  const kick = clamp01(finite(kick01, 0)) * 18;

  if (v === 0) {
    // 0: Dramatic Diagonal Dual Split
    const topX = sw * 0.58 + kick;
    const botX = sw * 0.40 - kick;
    return {
      panels: [
        { polygon: [[0, 0], [topX, 0], [botX, sh], [0, sh]], style: 'obsidian_glow', slideDx: -1, slideDy: 0 },
        { polygon: [[topX, 0], [sw, 0], [sw, sh], [botX, sh]], style: 'inverted_bright', slideDx: 1, slideDy: 0 },
      ],
      blades: [{ x0: topX, y0: 0, x1: botX, y1: sh }],
    };
  }

  if (v === 1) {
    // 1: Triple Diagonal Slash Ribbons
    const a1 = sw * 0.34 - kick;
    const b1 = sw * 0.22 - kick;
    const a2 = sw * 0.74 + kick;
    const b2 = sw * 0.60 + kick;
    return {
      panels: [
        { polygon: [[0, 0], [a1, 0], [b1, sh], [0, sh]], style: 'obsidian_glow', slideDx: -1, slideDy: 0 },
        { polygon: [[a1, 0], [a2, 0], [b2, sh], [b1, sh]], style: 'inverted_bright', slideDx: 0, slideDy: -1 },
        { polygon: [[a2, 0], [sw, 0], [sw, sh], [b2, sh]], style: 'accent_raster', slideDx: 1, slideDy: 0 },
      ],
      blades: [
        { x0: a1, y0: 0, x1: b1, y1: sh },
        { x0: a2, y0: 0, x1: b2, y1: sh },
      ],
    };
  }

  if (v === 2) {
    // 2: Slanted 4-Quadrant Cinema Cross
    const cx = sw * 0.5;
    const cy = sh * 0.48;
    const tiltX = sw * 0.07 + kick;
    const tiltY = sh * 0.06;
    return {
      panels: [
        { polygon: [[0, 0], [cx + tiltX, 0], [cx, cy], [0, cy - tiltY]], style: 'obsidian_glow', slideDx: -1, slideDy: -1 },
        { polygon: [[cx + tiltX, 0], [sw, 0], [sw, cy + tiltY], [cx, cy]], style: 'inverted_bright', slideDx: 1, slideDy: -1 },
        { polygon: [[0, cy - tiltY], [cx, cy], [cx - tiltX, sh], [0, sh]], style: 'accent_raster', slideDx: -1, slideDy: 1 },
        { polygon: [[cx, cy], [sw, cy + tiltY], [sw, sh], [cx - tiltX, sh]], style: 'obsidian_glow', slideDx: 1, slideDy: 1 },
      ],
      blades: [
        { x0: cx + tiltX, y0: 0, x1: cx - tiltX, y1: sh },
        { x0: 0, y0: cy - tiltY, x1: sw, y1: cy + tiltY },
      ],
    };
  }

  if (v === 3) {
    // 3: Center Diamond Perspective Aperture Window
    const cx = sw * 0.5;
    const cy = sh * 0.48;
    const rx = sw * 0.29 + kick;
    const ry = sh * 0.34 + kick * 0.6;
    const diamond: Array<readonly [number, number]> = [
      [cx, cy - ry],
      [cx + rx, cy],
      [cx, cy + ry],
      [cx - rx, cy],
    ];
    return {
      panels: [
        { polygon: [[0, 0], [sw, 0], [sw, sh], [0, sh]], style: 'obsidian_glow', slideDx: 0, slideDy: 0 },
        { polygon: diamond, style: 'inverted_bright', slideDx: 0, slideDy: -1 },
      ],
      blades: [
        { x0: diamond[0][0], y0: diamond[0][1], x1: diamond[1][0], y1: diamond[1][1] },
        { x0: diamond[1][0], y0: diamond[1][1], x1: diamond[2][0], y1: diamond[2][1] },
        { x0: diamond[2][0], y0: diamond[2][1], x1: diamond[3][0], y1: diamond[3][1] },
        { x0: diamond[3][0], y0: diamond[3][1], x1: diamond[0][0], y1: diamond[0][1] },
      ],
    };
  }

  if (v === 4) {
    // 4: Horizontal Stepped Cinema Strip
    const y1 = sh * 0.36 - kick * 0.5;
    const y2 = sh * 0.64 + kick * 0.5;
    return {
      panels: [
        { polygon: [[0, 0], [sw, 0], [sw, y1 + 36], [0, y1 - 36]], style: 'accent_raster', slideDx: 0, slideDy: -1 },
        { polygon: [[0, y1 - 36], [sw, y1 + 36], [sw, y2 + 36], [0, y2 - 36]], style: 'inverted_bright', slideDx: 1, slideDy: 0 },
        { polygon: [[0, y2 - 36], [sw, y2 + 36], [sw, sh], [0, sh]], style: 'obsidian_glow', slideDx: 0, slideDy: 1 },
      ],
      blades: [
        { x0: 0, y0: y1 - 36, x1: sw, y1: y1 + 36 },
        { x0: 0, y0: y2 - 36, x1: sw, y1: y2 + 36 },
      ],
    };
  }

  // 5: Chevron / Folded Dual Curtain
  const midX = sw * 0.52 + kick;
  const peakX = sw * 0.42 - kick;
  const cy = sh * 0.48;
  return {
    panels: [
      { polygon: [[0, 0], [midX, 0], [peakX, cy], [midX, sh], [0, sh]], style: 'obsidian_glow', slideDx: -1, slideDy: 0 },
      { polygon: [[midX, 0], [sw, 0], [sw, sh], [midX, sh], [peakX, cy]], style: 'inverted_bright', slideDx: 1, slideDy: 0 },
    ],
    blades: [
      { x0: midX, y0: 0, x1: peakX, y1: cy },
      { x0: peakX, y0: cy, x1: midX, y1: sh },
    ],
  };
}

// ============================================================================
// 9. Mode 07 · 360° Cylindrical Inner-Wall 3D Projection Kernel
// ============================================================================

export interface CylindricalWallProjection {
  screenX: number;
  screenY: number;
  scale: number;
  /** Depth in camera space (positive = in front of camera) */
  depthZ: number;
  /** Perspective foreshortening ratio on horizontal width */
  horizForeshorten: number;
  visible: boolean;
}

export function projectCylindricalWallPoint(
  yawOffsetRad: number,
  localY: number,
  radius = 1150,
  fov = 820,
  forwardPushPx = 0
): CylindricalWallProjection {
  const yaw = finite(yawOffsetRad, 0);
  const y = finite(localY, 0);
  const R = Math.max(300, finite(radius, 1150));
  const F = Math.max(240, finite(fov, 820));
  const push = Math.max(0, Math.min(R * 0.62, finite(forwardPushPx, 0)));

  const effR = R - push;
  // Camera sits at origin (0, 0, 0) looking down +Z toward inner cylinder surface
  const worldX = Math.sin(yaw) * effR;
  const worldZ = Math.cos(yaw) * effR;

  if (worldZ <= 140) {
    return { screenX: 0, screenY: 0, scale: 0, depthZ: worldZ, horizForeshorten: 0, visible: false };
  }

  const scale = F / worldZ;
  return {
    screenX: worldX * scale,
    screenY: y * scale,
    scale,
    depthZ: worldZ,
    horizForeshorten: Math.max(0.22, Math.cos(yaw)),
    visible: Math.abs(yaw) < Math.PI * 0.47,
  };
}

// ============================================================================
// 10. Mode 09 · 3D Flip Monolith Matrix (`0° -> 196° overshoot -> 180°`)
// ============================================================================

export type MonolithFlipAxis = 'y' | 'x' | 'diag';

export interface FlipMonolithMatrix {
  scaleX: number;
  scaleY: number;
  skewX: number;
  skewY: number;
  /** True once flipped past 90° showing front gilded/bright mirror face */
  isFrontFace: boolean;
  /** 0..1 position of sweeping 45° metallic specular glint bar */
  glintPos01: number;
  angleDeg: number;
}

export function evalFlipMonolithMatrix(
  flipProgress01: number,
  axis: MonolithFlipAxis = 'y'
): FlipMonolithMatrix {
  const p = clamp01(finite(flipProgress01, 0));
  // Silky 0° -> 196° elastic overshoot -> 180° settle
  let angleDeg: number;
  if (p <= 0) {
    angleDeg = 0;
  } else if (p >= 1) {
    angleDeg = 180;
  } else {
    const ease = quinticEaseOut(p);
    const overshoot = p > 0.45 ? Math.sin(((p - 0.45) / 0.55) * Math.PI) * 16 * (1 - p * 0.35) : 0;
    angleDeg = ease * 180 + overshoot;
  }

  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const isFrontFace = angleDeg >= 90;
  const absCos = Math.max(0.06, Math.abs(cosA));

  let scaleX = 1;
  let scaleY = 1;
  let skewX = 0;
  let skewY = 0;

  if (axis === 'y') {
    scaleX = absCos;
    skewY = sinA * 0.16;
  } else if (axis === 'x') {
    scaleY = absCos;
    skewX = sinA * 0.16;
  } else {
    scaleX = 0.35 + absCos * 0.65;
    scaleY = 0.35 + absCos * 0.65;
    skewX = sinA * 0.18;
    skewY = -sinA * 0.18;
  }

  const glintPos01 = isFrontFace ? clamp01((p - 0.38) / 0.58) : 0;

  return {
    scaleX,
    scaleY,
    skewX,
    skewY,
    isFrontFace,
    glintPos01,
    angleDeg,
  };
}

// ============================================================================
// 11. Mode 10 · Dynamic-Origin Velvet Radial Rays & 16-Petal Star Crown
// ============================================================================

export interface VelvetRadialRay {
  angleRad: number;
  halfWidthRad: number;
  lengthPx: number;
  alpha: number;
  colorTier: 0 | 1 | 2;
}

export interface VelvetRaysResult {
  rays: VelvetRadialRay[];
  crownVerts: ReadonlyArray<{ x: number; y: number }>;
}

export function computeVelvetRadialRays(
  originX: number,
  originY: number,
  w: number,
  h: number,
  seed: number,
  pulse01: number,
  count = 48
): VelvetRaysResult {
  const ox = finite(originX, 640);
  const oy = finite(originY, 360);
  const sw = Math.max(240, finite(w, 1280));
  const sh = Math.max(180, finite(h, 720));
  const s = finite(seed, 2910);
  const pulse = clamp01(finite(pulse01, 0));
  const n = Math.max(12, Math.min(72, Math.floor(finite(count, 48))));
  const maxDist = Math.hypot(sw, sh) * (0.72 + pulse * 0.24);

  const rays: VelvetRadialRay[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const baseAngle = (i / n) * Math.PI * 2;
    const jitter = hashSigned(s + i * 11.3) * 0.028;
    const lenScale = 0.55 + hashUnit(s + i * 17.9) * 0.45;
    const halfWidthRad = (0.012 + hashUnit(s + i * 23.1) * 0.022) * (1 + pulse * 0.28);
    rays[i] = {
      angleRad: baseAngle + jitter,
      halfWidthRad,
      lengthPx: maxDist * lenScale,
      alpha: (0.06 + hashUnit(s + i * 7.7) * 0.09) * (0.65 + pulse * 0.85),
      colorTier: (i % 3) as 0 | 1 | 2,
    };
  }

  // 16-petal rotating star-crown vertices around active hero glyph
  const petals = 16;
  const outerR = Math.min(sw, sh) * (0.16 + pulse * 0.09);
  const innerR = outerR * 0.44;
  const crownVerts: Array<{ x: number; y: number }> = new Array(petals * 2);
  for (let k = 0; k < petals * 2; k++) {
    const r = k % 2 === 0 ? outerR : innerR;
    const a = (k / (petals * 2)) * Math.PI * 2 + s * 0.15;
    crownVerts[k] = {
      x: ox + Math.cos(a) * r,
      y: oy + Math.sin(a) * r,
    };
  }

  return { rays, crownVerts };
}
