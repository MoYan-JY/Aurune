// SPDX-License-Identifier: GPL-3.0-only

/**
 * Pure deterministic math, physics, optics, and geometry kernels for the 10 v2.7 Cinema Stage Modes.
 * Zero DOM / React dependencies — built for strict Vitest unit testing and deterministic video export.
 */

import type { QualityTier } from '@meloharbor/shared';
import { createSeededRng } from '../../core/layoutPacker';
import { clamp01, clampRange, easeOutExpo } from './cinemaModeKernels';

// ============================================================================
// 1. Ink Lotus Pond (`ink_lotus_pond`) — Shallow Ripples, Koi Trajectory & Ink
// ============================================================================

export interface PondRippleState {
  radius: number;
  alpha: number;
  refractionStrength: number;
  alive: boolean;
}

/**
 * Evaluates a concentric water ripple expanding from a raindrop or vocal onset.
 * Strictly decays monotonically with ageSec >= 0 and dies cleanly after maxAge.
 */
export function evaluatePondRippleRing(
  ageSec: number,
  maxRadius = 220,
  waveSpeed = 118,
  damping = 1.15
): PondRippleState {
  if (!Number.isFinite(ageSec) || ageSec < 0) {
    return { radius: 0, alpha: 0, refractionStrength: 0, alive: false };
  }
  const safeMaxR = Math.max(1, Number.isFinite(maxRadius) ? maxRadius : 220);
  const safeSpeed = Math.max(1, Number.isFinite(waveSpeed) ? waveSpeed : 118);
  const safeDamping = Math.max(0.1, Number.isFinite(damping) ? damping : 1.15);
  const radius = Math.min(safeMaxR, ageSec * safeSpeed);
  const radialFade = clamp01(1 - radius / safeMaxR);
  const alpha = Math.exp(-ageSec * safeDamping) * radialFade;
  const alive = alpha > 0.015 && radius < safeMaxR;
  return {
    radius,
    alpha: alive ? alpha : 0,
    refractionStrength: alive ? alpha * 0.85 : 0,
    alive,
  };
}

export interface PondRippleSource {
  x: number;
  y: number;
  birthSec: number;
  strength: number;
}

/** Multi-source analytic ripple displacement & normal gradient for Fresnel glints. */
export function evaluatePondWaveDisplacement(
  px: number,
  py: number,
  sources: readonly PondRippleSource[],
  timeSec: number
): { dx: number; dy: number; height: number } {
  if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(timeSec)) {
    return { dx: 0, dy: 0, height: 0 };
  }
  let dx = 0;
  let dy = 0;
  let height = 0;
  for (let i = 0; i < sources.length; i++) {
    const s = sources[i];
    if (!Number.isFinite(s.x) || !Number.isFinite(s.y) || !Number.isFinite(s.birthSec)) continue;
    const age = timeSec - s.birthSec;
    if (age < 0 || age > 4.5) continue;
    const vx = px - s.x;
    const vy = py - s.y;
    const dist = Math.hypot(vx, vy) + 0.001;
    const wavefront = age * 110;
    const strength = clampRange(Number.isFinite(s.strength) ? s.strength : 0, 0, 2);
    const envelope = Math.exp(-Math.abs(dist - wavefront) * 0.025) * Math.exp(-age * 0.95) * strength;
    if (envelope < 0.005) continue;
    const phase = dist * 0.14 - age * 8.2;
    const h = Math.sin(phase) * envelope;
    const grad = Math.cos(phase) * envelope;
    height += h;
    dx += (vx / dist) * grad;
    dy += (vy / dist) * grad;
  }
  return { dx, dy, height };
}

export interface KoiPose {
  x: number;
  y: number;
  headingRad: number;
  tailPhase: number;
  scale: number;
}

/** Smooth closed Lissajous-curve swim trajectory for underwater double-tail koi silhouettes. */
export function computeKoiFishPose(
  timeSec: number,
  koiIndex: number,
  pondW: number,
  pondH: number
): KoiPose {
  const safeT = Number.isFinite(timeSec) ? timeSec : 0;
  const safeIdx = Math.abs(Math.floor(Number.isFinite(koiIndex) ? koiIndex : 0));
  const safeW = Math.max(1, Number.isFinite(pondW) ? pondW : 1280);
  const safeH = Math.max(1, Number.isFinite(pondH) ? pondH : 720);
  const speed = 0.16 + (safeIdx % 3) * 0.035;
  const phase = safeT * speed + safeIdx * 2.15;
  const ax = safeW * (0.28 + (safeIdx % 2) * 0.09);
  const ay = safeH * (0.24 + ((safeIdx + 1) % 2) * 0.08);
  const cx = safeW * (0.5 + (safeIdx % 2 === 0 ? -0.06 : 0.07));
  const cy = safeH * (0.54 + (safeIdx % 3 - 1) * 0.08);

  const x = cx + Math.sin(phase) * ax;
  const y = cy + Math.sin(phase * 1.5 + 0.7) * ay;
  const vx = Math.cos(phase) * ax * speed;
  const vy = Math.cos(phase * 1.5 + 0.7) * ay * speed * 1.5;

  return {
    x,
    y,
    headingRad: Math.atan2(vy, vx),
    tailPhase: safeT * (4.2 + (safeIdx % 2) * 0.8) + safeIdx * 1.3,
    scale: 0.78 + (safeIdx % 3) * 0.16,
  };
}

/** Organic ink-wisp dissolution curve for previously sung lines drifting in water. */
export function computeInkDissolveState(ageAfterLineEndSec: number): {
  alpha: number;
  stretchPx: number;
  blurExpandPx: number;
} {
  if (!Number.isFinite(ageAfterLineEndSec) || ageAfterLineEndSec <= 0) {
    return { alpha: 1, stretchPx: 0, blurExpandPx: 0 };
  }
  const alpha = Math.exp(-ageAfterLineEndSec * 0.72);
  const stretchPx = Math.min(72, ageAfterLineEndSec * 22);
  const blurExpandPx = Math.min(18, ageAfterLineEndSec * 5.2);
  return { alpha: clamp01(alpha), stretchPx, blurExpandPx };
}

// ============================================================================
// 2. Frost Aurora Pane (`frost_aurora_pane`) — Thermal Melt / Refreeze & Fractals
// ============================================================================

/**
 * Computes thermal melt fraction in [0, 1] for frosted window calligraphy:
 * - 0 <= elapsedMs <= heatDurationMs: monotonically rises from 0 to 1 as vocal heat melts frost.
 * - elapsedMs > heatDurationMs: strictly monotonically refreezes back toward 0 via exponential cold decay.
 */
export function evaluateFrostMeltFraction(
  elapsedSinceVocalMs: number,
  heatDurationMs = 420,
  refreezeHalfLifeMs = 2600
): number {
  if (!Number.isFinite(elapsedSinceVocalMs) || elapsedSinceVocalMs <= 0) return 0;
  const safeHeat = Math.max(40, heatDurationMs);
  if (elapsedSinceVocalMs <= safeHeat) {
    return clamp01(easeOutExpo(elapsedSinceVocalMs / safeHeat));
  }
  const coolMs = elapsedSinceVocalMs - safeHeat;
  const safeHalfLife = Math.max(200, refreezeHalfLifeMs);
  return clamp01(Math.pow(0.5, coolMs / safeHalfLife));
}

export interface FrostBranchSegment {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  depth: number;
  thickness: number;
}

/** Deterministic dendritic ice-crystal frost branches creeping inward from window perimeter edges. */
export function generateFrostCrystalBranches(
  w: number,
  h: number,
  seed: number,
  qualityTier: QualityTier
): FrostBranchSegment[] {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 10 || h <= 10) return [];
  const rng = createSeededRng(Number.isFinite(seed) ? seed : 270288);
  const maxDepth = qualityTier === 'eco' ? 2 : qualityTier === 'balanced' ? 3 : 4;
  const rootsPerEdge = qualityTier === 'eco' ? 3 : qualityTier === 'balanced' ? 5 : 7;
  const segments: FrostBranchSegment[] = [];

  const grow = (x: number, y: number, angle: number, length: number, depth: number) => {
    if (depth > maxDepth || length < 8) return;
    const x1 = x + Math.cos(angle) * length;
    const y1 = y + Math.sin(angle) * length;
    segments.push({
      x0: x,
      y0: y,
      x1,
      y1,
      depth,
      thickness: Math.max(0.6, (maxDepth - depth + 1) * 0.72),
    });
    if (depth === maxDepth) return;
    const spread = 0.42 + rng() * 0.24;
    const nextLen = length * (0.62 + rng() * 0.14);
    grow(x1, y1, angle - spread, nextLen, depth + 1);
    grow(x1, y1, angle + spread, nextLen, depth + 1);
    if (depth <= 1 && rng() > 0.45) {
      grow(x1, y1, angle + (rng() - 0.5) * 0.2, nextLen * 0.88, depth + 1);
    }
  };

  const baseLen = Math.min(w, h) * 0.14;
  // Top & bottom borders
  for (let i = 0; i < rootsPerEdge; i++) {
    const t = (i + 0.5) / rootsPerEdge + (rng() - 0.5) * 0.08;
    const lenScale = 0.72 + rng() * 0.52;
    grow(t * w, 0, Math.PI * 0.5 + (rng() - 0.5) * 0.35, baseLen * lenScale, 0);
    grow(t * w, h, -Math.PI * 0.5 + (rng() - 0.5) * 0.35, baseLen * lenScale, 0);
  }
  // Left & right borders
  const sideRoots = Math.max(2, Math.floor(rootsPerEdge * 0.75));
  for (let i = 0; i < sideRoots; i++) {
    const t = (i + 0.5) / sideRoots + (rng() - 0.5) * 0.08;
    const lenScale = 0.75 + rng() * 0.48;
    grow(0, t * h, (rng() - 0.5) * 0.35, baseLen * lenScale, 0);
    grow(w, t * h, Math.PI + (rng() - 0.5) * 0.35, baseLen * lenScale, 0);
  }
  return segments;
}

/** Dual-layer undulating aurora borealis ribbon vertical coordinate & glow modulation. */
export function computeAuroraRibbonY(
  nx: number,
  timeSec: number,
  layerIndex: number,
  midEnergy: number
): { ny: number; intensity: number } {
  const speed = layerIndex === 0 ? 0.42 : 0.29;
  const freq = layerIndex === 0 ? 4.4 : 6.2;
  const baseY = layerIndex === 0 ? 0.32 : 0.44;
  const wave =
    Math.sin(nx * freq + timeSec * speed + layerIndex * 1.8) * 0.085 +
    Math.cos(nx * freq * 1.7 - timeSec * speed * 0.8) * 0.042;
  const lift = midEnergy * 0.055 * (layerIndex === 0 ? -1 : 0.7);
  const intensity = clamp01(0.42 + 0.38 * Math.sin(nx * 5.2 - timeSec * 0.6 + layerIndex) + midEnergy * 0.26);
  return {
    ny: clampRange(baseY + wave + lift, 0.08, 0.78),
    intensity,
  };
}

// ============================================================================
// 3. Vinyl Chronicle (`vinyl_chronicle`) — Tonearm Sweep, Arc Lyrics & VU Meter
// ============================================================================

/**
 * Strictly monotonic tonearm tracking angle (radians) sweeping inward from
 * outer lead-in groove (progress = 0) to inner run-out groove (progress = 1).
 */
export function computeVinylTonearmAngleRad(trackProgress01: number): number {
  const p = clamp01(Number.isFinite(trackProgress01) ? trackProgress01 : 0);
  // Sweeps strictly across the black vinyl grooved band (outer 0.89*R -> inner 0.62*R), never touching the center cover label!
  const outerRad = 0.24;
  const innerRad = 0.50;
  return outerRad + (innerRad - outerRad) * p;
}

export interface VinylArcGlyphPose {
  char: string;
  x: number;
  y: number;
  rotationRad: number;
  needleProximity: number;
  scale: number;
}

/** Places lyric characters on an outer circular orbit around the spinning vinyl record. */
export function computeVinylArcGlyphPoses(
  chars: readonly string[],
  centerX: number,
  centerY: number,
  orbitRadius: number,
  activeFloat: number,
  stylusAngleRad = -0.35
): VinylArcGlyphPose[] {
  const n = chars.length;
  if (n === 0) return [];
  const stepRad = Math.min(0.145, (Math.PI * 0.88) / Math.max(4, n));
  const focusIdx = clampRange(activeFloat, 0, Math.max(0, n - 1));
  const out: VinylArcGlyphPose[] = [];

  for (let i = 0; i < n; i++) {
    const delta = i - focusIdx;
    const angle = stylusAngleRad + delta * stepRad;
    const proximity = Math.exp(-(delta * delta) * 0.55);
    const r = orbitRadius + proximity * 9;
    out.push({
      char: chars[i],
      x: centerX + Math.cos(angle) * r,
      y: centerY + Math.sin(angle) * r,
      rotationRad: angle + Math.PI * 0.5,
      needleProximity: clamp01(proximity),
      scale: 0.92 + proximity * 0.34,
    });
  }
  return out;
}

/** Analog VU meter needle deflection angle in radians (-0.72 rad to +0.72 rad). */
export function computeVuNeedleAngleRad(energy01: number): number {
  const e = clamp01(energy01);
  return -0.72 + Math.pow(e, 0.85) * 1.44;
}

// ============================================================================
// 4. Cinema Film Strip (`cinema_film_strip`) — 24fps Frame Count, Jitter & Dial
// ============================================================================

export interface FilmFrameTelemetry {
  frameNumber: number;
  timecode: string;
  sprocketPhase: number;
  flickerGain: number;
  cueMarkActive: boolean;
}

/** Deterministic 35mm cinema telemetry (24fps frame index, SMPTE code, sprocket phase & projector flicker). */
export function computeFilmFrameTelemetry(
  timeSec: number,
  fps = 24,
  motionScale = 1
): FilmFrameTelemetry {
  const safeTime = Math.max(0, Number.isFinite(timeSec) ? timeSec : 0);
  const safeFps = Math.max(12, Math.round(fps));
  const frameNumber = Math.floor(safeTime * safeFps);
  const ff = frameNumber % safeFps;
  const totalSec = Math.floor(frameNumber / safeFps);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  const pad2 = (v: number) => String(v).padStart(2, '0');
  const timecode = `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}:${pad2(ff)}`;

  const sprocketPhase = (safeTime * 4.5) % 1;
  const flickerWave =
    Math.sin(frameNumber * 1.91) * 0.5 + Math.cos(frameNumber * 3.17) * 0.5;
  const flickerAmp = motionScale > 0.25 ? 0.028 * clamp01(motionScale) : 0.004;
  const flickerGain = 1 + flickerWave * flickerAmp;

  // Classic changeover cue mark dot flashes briefly every 8 seconds for 4 frames
  const cueCycle = frameNumber % (safeFps * 8);
  const cueMarkActive = cueCycle >= safeFps * 8 - 4;

  return { frameNumber, timecode, sprocketPhase, flickerGain, cueMarkActive };
}

/** Damped vertical film-gate pull jitter on lyric line changeover. */
export function computeReelChangeJitterPx(sinceLineChangeMs: number, motionScale = 1): number {
  if (motionScale <= 0.15 || sinceLineChangeMs < 0 || sinceLineChangeMs > 280) return 0;
  const decay = Math.exp(-sinceLineChangeMs / 68);
  return Math.sin(sinceLineChangeMs * 0.085) * 9.5 * decay * clampRange(motionScale, 0, 1.4);
}

export interface CountdownDialState {
  visible: boolean;
  digit: 3 | 2 | 1;
  sweepPhase01: number;
}

/** Retro 35mm leader countdown (`3 · 2 · 1`) shown cleanly during instrumental interludes. */
export function computeCountdownDialState(interludeRemainingSec: number): CountdownDialState {
  if (!Number.isFinite(interludeRemainingSec) || interludeRemainingSec <= 0 || interludeRemainingSec > 3.2) {
    return { visible: false, digit: 1, sweepPhase01: 0 };
  }
  const clamped = clampRange(interludeRemainingSec, 0.001, 3.0);
  const digit = (clamped > 2 ? 3 : clamped > 1 ? 2 : 1) as 3 | 2 | 1;
  const sweepPhase01 = clamp01(1 - (clamped - Math.floor(clamped === 3 ? 2.999 : clamped)));
  return { visible: true, digit, sweepPhase01 };
}

// ============================================================================
// 5. Neon Synth Horizon (`neon_synth_horizon`) — 3D Perspective Grid & Mountains
// ============================================================================

export interface ProjectedSynthPoint {
  sx: number;
  sy: number;
  depthScale: number;
}

/**
 * Perspective projection of a 3D Retrowave road-grid coordinate (worldX, worldZ > 0)
 * onto 2D viewport coordinates. As worldZ decreases toward camera, sy moves monotonically
 * from horizonY toward groundBottomY and depthScale increases.
 */
export function projectSynthGridPoint(
  worldX: number,
  worldZ: number,
  horizonY: number,
  groundBottomY: number,
  viewportW: number,
  fovScale = 1.45
): ProjectedSynthPoint {
  const safeX = Number.isFinite(worldX) ? worldX : 0;
  const safeZ = Math.max(0.15, Number.isFinite(worldZ) ? worldZ : 1);
  const safeHorizonY = Number.isFinite(horizonY) ? horizonY : 360;
  const safeBottomY = Number.isFinite(groundBottomY) ? groundBottomY : safeHorizonY + 360;
  const safeW = Math.max(1, Number.isFinite(viewportW) ? viewportW : 1280);
  const safeFov = Math.max(0.2, Number.isFinite(fovScale) ? fovScale : 1.45);
  const depthScale = 1 / safeZ;
  const sx = safeW * 0.5 + safeX * safeW * 0.34 * safeFov * depthScale;
  const groundSpan = Math.max(20, safeBottomY - safeHorizonY);
  const sy = safeHorizonY + groundSpan * Math.min(1.6, depthScale * 0.92);
  return { sx, sy, depthScale };
}

export interface SynthMountainVertex {
  nx: number;
  heightNorm: number;
}

/** Flanking wireframe mountain skyline profile reacting to bass while preserving center highway corridor. */
export function generateSynthMountainProfile(
  side: 'left' | 'right',
  timeSec: number,
  bassEnergy: number,
  segments = 14
): SynthMountainVertex[] {
  const count = Math.max(4, segments);
  const out: SynthMountainVertex[] = [];
  for (let i = 0; i <= count; i++) {
    const t = i / count; // 0 = outer edge, 1 = inner highway shoulder
    const nx = side === 'left' ? t * 0.44 : 1 - t * 0.44;
    // Envelope drops cleanly to 0 near the central neon highway shoulder (t -> 1)
    const corridorMask = Math.sin(clamp01(1 - t) * Math.PI * 0.85);
    const ridge =
      0.42 +
      0.34 * Math.abs(Math.sin(i * 1.45 + (side === 'left' ? 0.4 : 2.1))) +
      0.24 * Math.abs(Math.cos(i * 2.35 - timeSec * 0.22));
    const heightNorm = clamp01(ridge * corridorMask * (0.68 + bassEnergy * 0.55));
    out.push({ nx, heightNorm });
  }
  return out;
}

export interface SynthSunSlice {
  yTop: number;
  yBottom: number;
}

/** Horizontal striped slices of a classic 80s Retrowave sunset disc. */
export function computeSynthSunSlices(
  sunCenterY: number,
  sunRadius: number,
  timeSec: number,
  sliceCount = 8
): SynthSunSlice[] {
  const out: SynthSunSlice[] = [];
  const topY = sunCenterY - sunRadius;
  const diam = sunRadius * 2;
  const scroll = (timeSec * 0.14) % 1;
  for (let i = 0; i < sliceCount; i++) {
    const t0 = i / sliceCount;
    const t1 = (i + 1) / sliceCount;
    // Upper half solid, lower half progressively wider horizontal cutouts
    const lowerFactor = clamp01((t0 - 0.34) / 0.66);
    const gap = lowerFactor * (diam / sliceCount) * (0.44 + 0.08 * Math.sin(scroll * Math.PI * 2 + i));
    const yTop = topY + t0 * diam;
    const yBottom = Math.max(yTop + 1, topY + t1 * diam - gap);
    out.push({ yTop, yBottom });
  }
  return out;
}

/** Transient VHS horizontal tracking glitch offset on heavy beats (disabled in low motion). */
export function computeVhsTrackingOffsetPx(
  beatImpulse: number,
  timeSec: number,
  motionScale: number
): number {
  if (motionScale <= 0.25 || beatImpulse < 0.55) return 0;
  const pulse = clamp01((beatImpulse - 0.55) / 0.45);
  return Math.sin(timeSec * 67.3) * 14 * pulse * clamp01(motionScale);
}

// ============================================================================
// 6. Cathedral Stained Glass (`cathedral_stained_glass`) — Rose Window Symmetry
// ============================================================================

export interface RoseWindowPetal {
  ring: 0 | 1 | 2;
  index: number;
  angleRad: number;
  spanRad: number;
  innerR: number;
  outerR: number;
  hueOffsetDeg: number;
}

/**
 * Generates exact rotationally symmetric Gothic rose-window leaded glass cells
 * across 3 concentric tiers (inner trefoil, middle lancets, outer medallions).
 */
export function buildRoseWindowRings(
  petalsCount = 12,
  outerRadius = 260,
  rotationRad = 0
): RoseWindowPetal[] {
  const count = Math.max(6, Math.round(Number.isFinite(petalsCount) ? petalsCount : 12));
  const safeRadius = Math.max(10, Number.isFinite(outerRadius) ? outerRadius : 260);
  const safeRot = Number.isFinite(rotationRad) ? rotationRad : 0;
  const step = (Math.PI * 2) / count;
  const out: RoseWindowPetal[] = [];

  const tiers: Array<{ ring: 0 | 1 | 2; r0: number; r1: number; mult: number; phase: number }> = [
    { ring: 0, r0: safeRadius * 0.14, r1: safeRadius * 0.36, mult: 1, phase: 0 },
    { ring: 1, r0: safeRadius * 0.38, r1: safeRadius * 0.72, mult: 1, phase: step * 0.5 },
    { ring: 2, r0: safeRadius * 0.74, r1: safeRadius * 0.98, mult: 2, phase: 0 },
  ];

  for (const tier of tiers) {
    const n = count * tier.mult;
    const span = (Math.PI * 2) / n;
    for (let i = 0; i < n; i++) {
      const angleRad = safeRot + tier.phase + i * span;
      out.push({
        ring: tier.ring,
        index: i,
        angleRad,
        spanRad: span,
        innerR: tier.r0,
        outerR: tier.r1,
        hueOffsetDeg: ((i * 37 + tier.ring * 64) % 180) - 90,
      });
    }
  }
  return out;
}

/** Volumetric god-ray beam transmittance through a rose window petal. */
export function computeRoseStainedLightBeam(
  petalAngleRad: number,
  sunAzimuthRad: number,
  vocalEnergy: number,
  chorusEnergy: number
): number {
  const align = 0.5 + 0.5 * Math.cos(petalAngleRad - sunAzimuthRad);
  return clamp01(0.18 + Math.pow(align, 2.2) * (0.48 + vocalEnergy * 0.24 + chorusEnergy * 0.22));
}

// ============================================================================
// 7. Cyber Terminal Matrix (`cyber_terminal_matrix`) — Cipher Decode & Hex Dump
// ============================================================================

const CIPHER_GLYPHS = '0123456789ABCDEF#$%&*+=<>?@[]{}~^';

/**
 * Deterministic character-by-character cipher scramble decode:
 * - progress01 <= 0: all non-whitespace characters show scrambled cipher glyphs
 * - 0 < progress01 < 1: leading characters lock monotonically to targetText while frontier scrambles
 * - progress01 >= 1: returns exact targetText verbatim
 */
export function decodeCipherText(
  targetText: string,
  progress01: number,
  timeSec: number,
  seed = 1337
): string {
  const chars = Array.from(targetText);
  if (chars.length === 0) return '';
  const p = clamp01(progress01);
  if (p >= 1) return targetText;

  const lockedCount = Math.floor(p * chars.length);
  const tick = Math.floor(Math.max(0, timeSec) * 18);
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (i < lockedCount || /\s/.test(ch)) {
      out += ch;
    } else {
      const hash = Math.abs((seed * 31 + i * 131 + tick * 17) | 0);
      out += CIPHER_GLYPHS[hash % CIPHER_GLYPHS.length];
    }
  }
  return out;
}

/** Deterministic real-time hex telemetry row for the bottom spectrum stream pane. */
export function formatHexSpectrumRow(
  timeSec: number,
  bass: number,
  mid: number,
  high: number,
  rowIndex: number
): string {
  const tick = Math.floor(Math.max(0, timeSec) * 12) + rowIndex;
  const addr = ((0x4000 + tick * 16) & 0xffff).toString(16).toUpperCase().padStart(4, '0');
  const bytes: string[] = [];
  for (let b = 0; b < 8; b++) {
    const band = b < 3 ? bass : b < 6 ? mid : high;
    const raw = Math.round(clamp01(band * 0.72 + 0.28 * Math.abs(Math.sin(tick * 0.7 + b * 1.9))) * 255);
    bytes.push(raw.toString(16).toUpperCase().padStart(2, '0'));
  }
  return `0x${addr} :: ${bytes.join(' ')}`;
}

// ============================================================================
// 8. Ukiyoe Gold Screen (`ukiyoe_gold_screen`) — 6-Panel Byobu Fold Lighting
// ============================================================================

export interface ByobuPanelMetric {
  index: number;
  x0: number;
  x1: number;
  topLeftY: number;
  topRightY: number;
  bottomLeftY: number;
  bottomRightY: number;
  foldSign: 1 | -1;
  goldSheen: number;
  foldShadow: number;
}

/**
 * Computes 6-panel zigzag Byobu folding screen geometry, directional gold-leaf sheen,
 * and crease shading from a moving gallery lamp azimuth.
 */
export function computeByobuPanelMetrics(
  panelCount: number,
  viewportW: number,
  viewportH: number,
  lightPhaseRad: number,
  motionScale = 1
): ByobuPanelMetric[] {
  const count = Math.max(2, Math.round(Number.isFinite(panelCount) ? panelCount : 6));
  const safeW = Math.max(1, Number.isFinite(viewportW) ? viewportW : 1280);
  const safeH = Math.max(1, Number.isFinite(viewportH) ? viewportH : 720);
  const safePhase = Number.isFinite(lightPhaseRad) ? lightPhaseRad : 0;
  const panelW = safeW / count;
  const marginY = safeH * 0.055;
  const zigzagDepth = safeH * 0.032 * clampRange(Number.isFinite(motionScale) ? motionScale : 1, 0.35, 1.2);
  const out: ByobuPanelMetric[] = [];

  for (let i = 0; i < count; i++) {
    const foldSign = (i % 2 === 0 ? 1 : -1) as 1 | -1;
    const x0 = i * panelW;
    const x1 = (i + 1) * panelW;
    const leftForward = i % 2 === 0;
    const rightForward = (i + 1) % 2 === 0;
    const topLeftY = marginY + (leftForward ? 0 : zigzagDepth);
    const topRightY = marginY + (rightForward ? 0 : zigzagDepth);
    const bottomLeftY = safeH - marginY - (leftForward ? 0 : zigzagDepth);
    const bottomRightY = safeH - marginY - (rightForward ? 0 : zigzagDepth);

    // Panel surface normal tilts +/- 26 deg along X
    const normalAngle = foldSign * 0.45;
    const lampAngle = Math.sin(safePhase) * 0.95;
    const lambert = clamp01(Math.cos(normalAngle - lampAngle));
    const goldSheen = clamp01(0.35 + Math.pow(lambert, 2.4) * 0.65);
    const foldShadow = clamp01(0.14 + (1 - lambert) * 0.34);

    out.push({
      index: i,
      x0,
      x1,
      topLeftY,
      topRightY,
      bottomLeftY,
      bottomRightY,
      foldSign,
      goldSheen,
      foldShadow,
    });
  }
  return out;
}

// ============================================================================
// 9. Origami Prism Theatre (`origami_prism_theatre`) — Analytic AO & 180° Fold
// ============================================================================

export interface OrigamiLightingState {
  faceShade: number;
  creaseAo: number;
  showBackAccent: boolean;
  projectedWidthScale: number;
}

/**
 * Analytic Lambertian shade & crease ambient occlusion for an origami paper facet folding
 * smoothly from 0 rad (front paper face) through PI/2 (edge-on) to PI (back accent face).
 */
export function evaluateOrigamiFoldLighting(
  foldAngleRad: number,
  lightAzimuthRad = 0.55
): OrigamiLightingState {
  const theta = clampRange(Number.isFinite(foldAngleRad) ? foldAngleRad : 0, 0, Math.PI);
  const showBackAccent = theta > Math.PI * 0.5;
  const projectedWidthScale = Math.max(0.06, Math.abs(Math.cos(theta)));
  // Crease AO is deepest (darkest) around 90 deg perpendicular fold and cleanest when flat
  const steepness = Math.sin(theta);
  const creaseAo = clampRange(1 - steepness * 0.58, 0.25, 1.0);
  // Directional light on rotating paper normal
  const normalDot = Math.abs(Math.cos(theta - lightAzimuthRad * 0.45));
  const faceShade = clampRange(0.45 + normalDot * 0.55, 0.25, 1.0);
  return {
    faceShade,
    creaseAo,
    showBackAccent,
    projectedWidthScale,
  };
}

/** Physical 180° fold transition angle (radians) with subtle beat micro-bounce (±1.2°). */
export function computeOrigamiFlipProgress(
  sinceLineChangeMs: number,
  beatImpulse: number,
  motionScale = 1,
  foldDurationMs = 520
): number {
  const microBounceRad = (beatImpulse * 1.2 * Math.PI) / 180 * clamp01(motionScale);
  if (motionScale <= 0.15) return 0;
  if (sinceLineChangeMs < 0 || sinceLineChangeMs >= foldDurationMs) {
    return microBounceRad;
  }
  const t = clamp01(sinceLineChangeMs / Math.max(120, foldDurationMs));
  // Smooth bell from 0 -> PI -> 0 over foldDurationMs so new face reveals flash of accent back
  return Math.sin(t * Math.PI) * Math.PI * 0.72 + microBounceRad;
}

// ============================================================================
// 10. Oscilloscope Bloom Lab (`oscilloscope_bloom_lab`) — Bounded XY Lissajous
// ============================================================================

export interface LissajousPoint {
  x: number;
  y: number;
}

/**
 * Projects stereo waveform buffers (waveLeft, waveRight) onto strictly bounded CRT screen XY
 * coordinates centered at (centerX, centerY) within +/- (radiusX, radiusY).
 */
export function buildLissajousLabPoints(
  waveLeft: Float32Array | readonly number[] | undefined,
  waveRight: Float32Array | readonly number[] | undefined,
  centerX: number,
  centerY: number,
  radiusX: number,
  radiusY: number,
  chorusEnergy = 0.25,
  maxPoints = 192
): LissajousPoint[] {
  const lenL = waveLeft?.length ?? 0;
  const lenR = waveRight?.length ?? 0;
  const count = Math.min(maxPoints, lenL, lenR);
  if (count <= 1 || !waveLeft || !waveRight) return [];

  const safeCx = Number.isFinite(centerX) ? centerX : 0;
  const safeCy = Number.isFinite(centerY) ? centerY : 0;
  const safeRx = Math.max(1, Number.isFinite(radiusX) ? radiusX : 100);
  const safeRy = Math.max(1, Number.isFinite(radiusY) ? radiusY : 100);
  const gain = 0.82 + clamp01(Number.isFinite(chorusEnergy) ? chorusEnergy : 0.25) * 0.16;
  const stride = Math.max(1, Math.floor(Math.min(lenL, lenR) / count));
  const out: LissajousPoint[] = [];

  for (let i = 0; i < count; i++) {
    const idx = Math.min(Math.min(lenL, lenR) - 1, i * stride);
    const rawL = Number.isFinite(waveLeft[idx]) ? waveLeft[idx] : 0;
    const rawR = Number.isFinite(waveRight[idx]) ? waveRight[idx] : 0;
    const lx = clampRange(rawL * gain, -1, 1);
    const ry = clampRange(rawR * gain, -1, 1);
    out.push({
      x: safeCx + lx * safeRx,
      y: safeCy - ry * safeRy,
    });
  }
  return out;
}

export interface PhosphorDecaySample {
  alpha: number;
  r: number;
  g: number;
  b: number;
}

/** Real CRT phosphor persistence decay: incandescent white-mint -> vivid emerald -> deep dark green. */
export function evaluatePhosphorDecayColor(ageSec: number, decayRate = 1.65): PhosphorDecaySample {
  const age = Math.max(0, Number.isFinite(ageSec) ? ageSec : 0);
  const alpha = clamp01(Math.exp(-age * Math.max(0.2, decayRate)));
  // Hot white flash fades quickly into pure emerald phosphor
  const hot = Math.exp(-age * 4.8);
  const r = Math.round(32 + hot * 212);
  const g = Math.round(145 + alpha * 110);
  const b = Math.round(62 + hot * 165);
  return { alpha, r, g, b };
}

/** Samples live normal-direction audio voltage displacement for scanning electron-beam lyric strokes. */
export function sampleWaveformVoltageOffset(
  wave: Float32Array | readonly number[] | undefined,
  normalizedIdx: number,
  amplitudePx: number
): number {
  if (!wave || wave.length === 0) return 0;
  const safeNorm = Number.isFinite(normalizedIdx) ? normalizedIdx : 0;
  const safeAmp = Number.isFinite(amplitudePx) ? amplitudePx : 0;
  const idx = Math.floor(clamp01(safeNorm) * (wave.length - 1));
  const raw = Number.isFinite(wave[idx]) ? wave[idx] : 0;
  const sample = clampRange(raw, -1, 1);
  return sample * safeAmp;
}
