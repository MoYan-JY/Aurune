// SPDX-License-Identifier: GPL-3.0-only

import type { QualityTier } from '@meloharbor/shared';

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function fract(x: number): number {
  return x - Math.floor(x);
}

function hash01(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

// ============================================================================
// 1. Scheme 03 — Moiré Kinetic (Op-Art Grating & AA Stripe Math)
// ============================================================================

export interface MoireGratingParams {
  subBass: number;
  beatPhase: number;
  snareImpulse: number;
  qualityTier: QualityTier;
  reducedMotion: boolean;
}

export interface MoireGratingState {
  frequencyScale: number;
  centerSeparation: number;
  phaseShift: number;
  snareInvertFlash: number;
  barrelK: number;
}

/**
 * Analytic anti-aliased stripe evaluator matching GLSL `fwidth()` derivative AA.
 */
export function evaluateAaStripe(phase: number, dutyCycle: number, filterWidth: number): number {
  const f = fract(phase);
  const fw = Math.max(0.002, Math.min(0.45, filterWidth));
  const duty = clamp(dutyCycle, 0, 1);
  if (duty <= 0.001) return 0;
  if (duty >= 0.999) return 1;
  const rising = smoothstep(0, fw, f);
  const falling = 1 - smoothstep(Math.max(0, duty - fw), Math.min(1, duty + fw), f);
  return clamp(rising * falling, 0, 1);
}

/**
 * Computes Moiré dual-grating parameters with automatic comfort throttling in `eco` / reducedMotion.
 */
export function evaluateMoireGrating(params: MoireGratingParams): MoireGratingState {
  const comfortMode = params.reducedMotion || params.qualityTier === 'eco';
  const frequencyScale = comfortMode ? 0.5 : params.qualityTier === 'balanced' ? 0.8 : 1.0;
  const sub = clamp(params.subBass, 0, 1);
  const centerSeparation = (0.08 + sub * 0.14) * (comfortMode ? 0.45 : 1.0);
  const phaseShift = fract(params.beatPhase) * (comfortMode ? 0.5 : 1.0);
  const snareInvertFlash = comfortMode ? 0 : clamp(params.snareImpulse, 0, 1);
  const barrelK = comfortMode ? 0.025 : 0.06;
  return {
    frequencyScale,
    centerSeparation,
    phaseShift,
    snareInvertFlash,
    barrelK,
  };
}

/**
 * Computes per-word stripe duty cycle: 35% unsung slice -> 100% solid active -> 0% exit.
 */
export function computeMoireDutyCycle(
  wordProgress: number,
  isActive: boolean,
  isSung: boolean,
  exitProgress: number
): number {
  const exit = clamp(exitProgress, 0, 1);
  if (exit > 0) {
    return clamp(1 - exit, 0, 1);
  }
  if (isSung) return 1.0;
  if (isActive) {
    const p = clamp(wordProgress, 0, 1);
    const eased = 1 - Math.pow(1 - p, 3);
    return 0.35 + 0.65 * eased;
  }
  return 0.35;
}

// ============================================================================
// 2. Scheme 04 — Blueprint CAD (Collision-Free Dimension Annotations)
// ============================================================================

export interface CadBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CadDimensionCallout {
  kind: 'width' | 'height' | 'angle';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  labelX: number;
  labelY: number;
  labelBox: CadBox;
  targetValue: number;
  unit: string;
  prefix: string;
}

function boxesOverlap(a: CadBox, b: CadBox, pad = 2): boolean {
  return !(
    a.x + a.width + pad <= b.x ||
    b.x + b.width + pad <= a.x ||
    a.y + a.height + pad <= b.y ||
    b.y + b.height + pad <= a.y
  );
}

/**
 * Solves non-overlapping width, height, and angle CAD callouts around a union bounding box,
 * automatically pushing callout labels outward if they intersect any obstacle token boxes.
 */
export function solveCadDimensionAnnotations(
  unionBox: CadBox,
  obstacles: readonly CadBox[],
  slantDeg = 18.5
): CadDimensionCallout[] {
  const callouts: CadDimensionCallout[] = [];
  const labelW = 78;
  const labelH = 18;

  // 1. Top Width Callout
  let topOffset = 26;
  let topLabelBox: CadBox = {
    x: unionBox.x + unionBox.width * 0.5 - labelW * 0.5,
    y: unionBox.y - topOffset - labelH,
    width: labelW,
    height: labelH,
  };
  for (let iter = 0; iter < 6; iter++) {
    if (!obstacles.some((o) => boxesOverlap(topLabelBox, o, 4))) break;
    topOffset += 20;
    topLabelBox = { ...topLabelBox, y: unionBox.y - topOffset - labelH };
  }
  callouts.push({
    kind: 'width',
    x1: unionBox.x,
    y1: unionBox.y - topOffset,
    x2: unionBox.x + unionBox.width,
    y2: unionBox.y - topOffset,
    labelX: topLabelBox.x + labelW * 0.5,
    labelY: topLabelBox.y + labelH * 0.5,
    labelBox: topLabelBox,
    targetValue: Math.round(unionBox.width),
    unit: 'px',
    prefix: 'W:',
  });

  // 2. Right Height Callout
  let rightOffset = 28;
  let rightLabelBox: CadBox = {
    x: unionBox.x + unionBox.width + rightOffset + 6,
    y: unionBox.y + unionBox.height * 0.5 - labelH * 0.5,
    width: labelW,
    height: labelH,
  };
  for (let iter = 0; iter < 6; iter++) {
    const blocked =
      obstacles.some((o) => boxesOverlap(rightLabelBox, o, 4)) ||
      boxesOverlap(rightLabelBox, topLabelBox, 4);
    if (!blocked) break;
    rightOffset += 22;
    rightLabelBox = { ...rightLabelBox, x: unionBox.x + unionBox.width + rightOffset + 6 };
  }
  callouts.push({
    kind: 'height',
    x1: unionBox.x + unionBox.width + rightOffset,
    y1: unionBox.y,
    x2: unionBox.x + unionBox.width + rightOffset,
    y2: unionBox.y + unionBox.height,
    labelX: rightLabelBox.x + labelW * 0.5,
    labelY: rightLabelBox.y + labelH * 0.5,
    labelBox: rightLabelBox,
    targetValue: Math.round(unionBox.height),
    unit: 'px',
    prefix: 'H:',
  });

  // 3. Bottom-Left Angle Callout
  let bottomOffset = 24;
  let angleLabelBox: CadBox = {
    x: unionBox.x + 8,
    y: unionBox.y + unionBox.height + bottomOffset,
    width: labelW,
    height: labelH,
  };
  for (let iter = 0; iter < 6; iter++) {
    const blocked =
      obstacles.some((o) => boxesOverlap(angleLabelBox, o, 4)) ||
      boxesOverlap(angleLabelBox, topLabelBox, 4) ||
      boxesOverlap(angleLabelBox, rightLabelBox, 4);
    if (!blocked) break;
    bottomOffset += 20;
    angleLabelBox = { ...angleLabelBox, y: unionBox.y + unionBox.height + bottomOffset };
  }
  callouts.push({
    kind: 'angle',
    x1: unionBox.x,
    y1: unionBox.y + unionBox.height,
    x2: unionBox.x + 36,
    y2: unionBox.y + unionBox.height + bottomOffset,
    labelX: angleLabelBox.x + labelW * 0.5,
    labelY: angleLabelBox.y + labelH * 0.5,
    labelBox: angleLabelBox,
    targetValue: Number(Math.abs(slantDeg).toFixed(1)),
    unit: '°',
    prefix: '∠',
  });

  return callouts;
}

/**
 * Rolls numeric CAD telemetry from 000 up to targetValue across 0..240ms.
 */
export function evaluateCadRollupValue(targetValue: number, elapsedSec: number, durationSec = 0.24): number {
  const t = clamp(elapsedSec / Math.max(0.01, durationSec), 0, 1);
  const eased = 1 - Math.pow(1 - t, 3);
  return targetValue * eased;
}

// ============================================================================
// 3. Scheme 07 — Underwater Caustics (Iterative Trig Caustics & Buoyancy)
// ============================================================================

/**
 * Procedural textureless underwater caustic intensity in [0, 1], matching the WebGL2 shader.
 */
export function evaluateProceduralCaustics(
  u: number,
  v: number,
  timeSec: number,
  octaves = 5
): number {
  const steps = Math.max(1, Math.min(6, Math.round(octaves)));
  let px = u * Math.PI * 2 - 250;
  let py = v * Math.PI * 2 - 250;
  let ix = px;
  let iy = py;
  let c = 1.0;
  const inten = 0.0055;
  for (let n = 0; n < steps; n++) {
    const t = timeSec * (1.0 - 3.2 / (n + 1));
    ix = px + Math.cos(t - ix) + Math.sin(t + iy);
    iy = py + Math.sin(t - iy) + Math.cos(t + ix);
    const denomX = Math.sin(ix + t) / inten;
    const denomY = Math.cos(iy + t) / inten;
    const mag = Math.hypot(px / (denomX === 0 ? 1e-4 : denomX), py / (denomY === 0 ? 1e-4 : denomY));
    c += 1.0 / Math.max(0.08, mag);
  }
  c /= steps;
  const raw = clamp(1.17 - Math.pow(clamp(c, 0, 2), 1.4), 0, 1);
  return clamp(Math.pow(raw, 4.2), 0, 1);
}

export function evaluateBuoyantDrift(
  timeSec: number,
  tokenSeed: number,
  reducedMotion: boolean
): { offsetX: number; offsetY: number; tiltRad: number } {
  const amp = reducedMotion ? 0.28 : 1.0;
  const phase = timeSec * 0.6283 + tokenSeed * 1.91;
  return {
    offsetX: Math.sin(phase * 0.7) * 5.5 * amp,
    offsetY: Math.cos(phase) * 8.0 * amp,
    tiltRad: (Math.sin(phase * 0.85) * 2.5 * Math.PI * amp) / 180,
  };
}

// ============================================================================
// 4. Scheme 08 — Ferrofluid Pulse (3D Spike Extrusion & Unit Normals)
// ============================================================================

function trigField3(x: number, y: number, z: number, t: number): number {
  const a = Math.sin(x * 3.4 + t * 1.3) * Math.cos(y * 3.4 - t * 1.1) * Math.sin(z * 3.4 + t * 0.9);
  const b = Math.sin((x + y) * 5.2 - t * 1.6) * Math.cos((y - z) * 4.8 + t * 1.2) * 0.5;
  return a + b;
}

export interface FerrofluidSample {
  radius: number;
  displacement: number;
  normal: [number, number, number];
}

/**
 * Evaluates symmetric ferrofluid magnetic spikes on a unit sphere direction with analytic
 * finite-difference unit normal renormalization.
 */
export function evaluateFerrofluidSurface(
  dirX: number,
  dirY: number,
  dirZ: number,
  timeSec: number,
  spikeAmp: number
): FerrofluidSample {
  const len = Math.hypot(dirX, dirY, dirZ) || 1;
  const nx = dirX / len;
  const ny = dirY / len;
  const nz = dirZ / len;
  const amp = clamp(spikeAmp, 0, 0.75);

  const f0 = Math.max(0, trigField3(nx, ny, nz, timeSec));
  const disp = Math.pow(f0, 1.6) * amp;

  const eps = 0.015;
  const fx = Math.pow(Math.max(0, trigField3(nx + eps, ny, nz, timeSec)), 1.6) * amp - disp;
  const fy = Math.pow(Math.max(0, trigField3(nx, ny + eps, nz, timeSec)), 1.6) * amp - disp;
  const fz = Math.pow(Math.max(0, trigField3(nx, ny, nz + eps, timeSec)), 1.6) * amp - disp;

  const gx = fx / eps;
  const gy = fy / eps;
  const gz = fz / eps;
  const radialDot = gx * nx + gy * ny + gz * nz;
  const tx = gx - radialDot * nx;
  const ty = gy - radialDot * ny;
  const tz = gz - radialDot * nz;

  const px = nx - tx * 0.65;
  const py = ny - ty * 0.65;
  const pz = nz - tz * 0.65;
  const pLen = Math.hypot(px, py, pz) || 1;

  return {
    radius: 1.0 + disp,
    displacement: disp,
    normal: [px / pLen, py / pLen, pz / pLen],
  };
}

export function computeMagneticKerningEm(beatImpulse: number, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  return clamp(beatImpulse, 0, 1) * 0.18;
}

// ============================================================================
// 5. Scheme 09 — Darkroom Silver (Hurter-Driffield S-Curve & Solarization)
// ============================================================================

/**
 * Strictly monotonic Hurter-Driffield silver halide characteristic S-curve mapping
 * normalized exposure [0, 1] -> optical density [0, 1].
 */
export function evaluateHurterDriffieldCurve(exposure01: number, contrastGamma = 5.4): number {
  const x = clamp(exposure01, 0, 1);
  const g = Math.max(1.2, contrastGamma);
  const s0 = 1 / (1 + Math.exp(g * 0.48));
  const s1 = 1 / (1 + Math.exp(-g * 0.52));
  const raw = 1 / (1 + Math.exp(-g * (x - 0.48)));
  return clamp((raw - s0) / Math.max(1e-5, s1 - s0), 0, 1);
}

/**
 * 120ms Sabattier solarization edge flash envelope (disabled in reducedMotion).
 */
export function evaluateSolarizationFlash(
  elapsedSinceBeatSec: number,
  chorusEnergy: number,
  reducedMotion: boolean
): number {
  if (reducedMotion || chorusEnergy < 0.55) return 0;
  if (elapsedSinceBeatSec < 0 || elapsedSinceBeatSec > 0.12) return 0;
  const u = elapsedSinceBeatSec / 0.12;
  return Math.sin(u * Math.PI) * clamp((chorusEnergy - 0.5) * 1.4, 0, 0.72);
}

export function formatFilmEdgeCode(lineIndex: number, timeSec: number): string {
  const frameNo = Math.max(1, (Math.max(0, Math.floor(lineIndex)) % 36) + 1);
  const total = Math.max(0, Math.floor(timeSec));
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `AURUNE HP5 · ${String(frameNo).padStart(2, '0')}A · ${mm}:${ss}`;
}

// ============================================================================
// 6. Scheme 11 — Celestial Armillary (Unit Quaternion Slerp & Ring States)
// ============================================================================

export type Quat4 = [number, number, number, number]; // [x, y, z, w]

export function eulerToQuat(rx: number, ry: number, rz: number): Quat4 {
  const cx = Math.cos(rx * 0.5);
  const sx = Math.sin(rx * 0.5);
  const cy = Math.cos(ry * 0.5);
  const sy = Math.sin(ry * 0.5);
  const cz = Math.cos(rz * 0.5);
  const sz = Math.sin(rz * 0.5);
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ];
}

export function normalizeQuat(q: Quat4): Quat4 {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

/**
 * Shortest-arc spherical linear interpolation (Quaternion.slerp) guaranteed to return unit norm.
 */
export function slerpQuaternion(a: Quat4, b: Quat4, tRaw: number): Quat4 {
  const t = clamp(tRaw, 0, 1);
  const qa = normalizeQuat(a);
  let qb = normalizeQuat(b);
  let dot = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3];
  if (dot < 0) {
    dot = -dot;
    qb = [-qb[0], -qb[1], -qb[2], -qb[3]];
  }
  if (dot > 0.9995) {
    return normalizeQuat([
      qa[0] + (qb[0] - qa[0]) * t,
      qa[1] + (qb[1] - qa[1]) * t,
      qa[2] + (qb[2] - qa[2]) * t,
      qa[3] + (qb[3] - qa[3]) * t,
    ]);
  }
  const theta0 = Math.acos(clamp(dot, -1, 1));
  const theta = theta0 * t;
  const sinTheta0 = Math.sin(theta0);
  const s0 = Math.cos(theta) - (dot * Math.sin(theta)) / sinTheta0;
  const s1 = Math.sin(theta) / sinTheta0;
  return normalizeQuat([
    qa[0] * s0 + qb[0] * s1,
    qa[1] * s0 + qb[1] * s1,
    qa[2] * s0 + qb[2] * s1,
    qa[3] * s0 + qb[3] * s1,
  ]);
}

export interface ArmillaryRingTarget {
  ringIndex: number;
  radius: number;
  isActive: boolean;
  quaternion: Quat4;
}

export function computeArmillaryRingTargets(
  ringCount: number,
  activeRingIdx: number,
  chorusEnergy: number,
  timeSec: number,
  reducedMotion: boolean
): ArmillaryRingTarget[] {
  const count = Math.max(2, Math.min(4, ringCount));
  const alignFactor = clamp((chorusEnergy - 0.58) / 0.32, 0, 1); // Planetary Alignment in chorus
  const spinScale = reducedMotion ? 0.25 : 1.0;
  const active = ((activeRingIdx % count) + count) % count;

  const baseTilts: Array<[number, number, number]> = [
    [0.12, 0, 0.04],
    [0.68, 0.42, -0.35],
    [-0.58, -0.52, 0.48],
    [0.82, -0.36, -0.62],
  ];

  const targets: ArmillaryRingTarget[] = [];
  for (let i = 0; i < count; i++) {
    const isActive = i === active;
    const radius = 2.05 + i * 0.46;
    const tilt = baseTilts[i % baseTilts.length];
    const activeTarget = eulerToQuat(0.06, Math.sin(timeSec * 0.25 * spinScale) * 0.14, 0);
    const orbitTilt = eulerToQuat(
      tilt[0] * (1 - alignFactor * 0.85) + Math.sin(timeSec * (0.22 + i * 0.06) * spinScale) * 0.12,
      tilt[1] + timeSec * (0.14 + i * 0.05) * spinScale,
      tilt[2] * (1 - alignFactor * 0.85)
    );
    const alignedQuat = eulerToQuat(0.08 * (i - 1), Math.sin(timeSec * 0.3 * spinScale) * 0.18, 0);
    const quaternion = isActive
      ? activeTarget
      : slerpQuaternion(orbitTilt, alignedQuat, alignFactor);
    targets.push({ ringIndex: i, radius, isActive, quaternion });
  }
  return targets;
}

// ============================================================================
// 7. Scheme 15 — Retro VHS Arcade (CRT Wall Sub-UV Tiling & Tracking Tear)
// ============================================================================

export type CrtMonitorRole = 'wall_main' | 'glyph_closeup' | 'oscilloscope' | 'smpte_bars' | 'cover_spin';

export interface CrtMonitorSpec {
  id: number;
  role: CrtMonitorRole;
  x: number; // world X
  y: number; // world Y
  z: number; // world Z
  width: number;
  height: number;
  yawRad: number;
  uvRect: [number, number, number, number]; // [u0, v0, u1, v1]
}

/**
 * Builds deterministic CRT television wall layout (`ultra`: 16 units, `balanced`/`eco`: 9 units).
 * Features a unified central widescreen hero broadcast CRT monitor (`wall_main`, `[0, 0, 1, 1]`)
 * so active lyrics render 100% intact with zero bezel slicing, flanked symmetrically by peripheral
 * CRT monitors displaying live oscilloscopes, SMPTE color bars, close-ups, and neon radar.
 */
export function buildCrtWallLayout(qualityTier: QualityTier): CrtMonitorSpec[] {
  const isUltra = qualityTier === 'ultra';
  const monitors: CrtMonitorSpec[] = [];
  let id = 0;

  // Unified central hero widescreen CRT monitor (zero bezel slicing across lyrics!)
  monitors.push({
    id: id++,
    role: 'wall_main',
    x: 0,
    y: 0.04,
    z: 0.18,
    width: isUltra ? 4.45 : 4.25,
    height: isUltra ? 2.42 : 2.32,
    yawRad: 0,
    uvRect: [0, 0, 1, 1],
  });

  // Peripheral monitors framing the central hero CRT
  const sideRoles: CrtMonitorRole[] = [
    'oscilloscope',
    'glyph_closeup',
    'smpte_bars',
    'cover_spin',
    'oscilloscope',
    'smpte_bars',
    'glyph_closeup',
    'cover_spin',
    'smpte_bars',
    'oscilloscope',
    'cover_spin',
    'glyph_closeup',
    'oscilloscope',
    'smpte_bars',
    'cover_spin',
  ];

  const peripheralPositions: Array<[number, number, number, number, number]> = isUltra
    ? [
        // Left vertical stack (3)
        [-3.22, 1.02, 0.24, 1.32, 0.94],
        [-3.32, -0.02, 0.28, 1.36, 0.96],
        [-3.22, -1.06, 0.24, 1.32, 0.94],
        // Right vertical stack (3)
        [3.22, 1.02, 0.24, 1.32, 0.94],
        [3.32, -0.02, 0.28, 1.36, 0.96],
        [3.22, -1.06, 0.24, 1.32, 0.94],
        // Top row (4)
        [-2.18, 1.98, -0.08, 1.24, 0.84],
        [-0.74, 2.02, -0.06, 1.26, 0.84],
        [0.74, 2.02, -0.06, 1.26, 0.84],
        [2.18, 1.98, -0.08, 1.24, 0.84],
        // Bottom row (5)
        [-2.62, -1.94, 0.14, 1.14, 0.78],
        [-1.32, -1.96, 0.16, 1.18, 0.78],
        [0, -1.98, 0.18, 1.24, 0.78],
        [1.32, -1.96, 0.16, 1.18, 0.78],
        [2.62, -1.94, 0.14, 1.14, 0.78],
      ]
    : [
        // Balanced / Eco: 8 flanking monitors around central hero CRT
        [-3.12, 0.68, 0.2, 1.32, 0.94],
        [-3.12, -0.62, 0.2, 1.32, 0.94],
        [3.12, 0.68, 0.2, 1.32, 0.94],
        [3.12, -0.62, 0.2, 1.32, 0.94],
        [-1.25, 1.88, -0.06, 1.36, 0.86],
        [1.25, 1.88, -0.06, 1.36, 0.86],
        [-1.25, -1.82, 0.12, 1.36, 0.86],
        [1.25, -1.82, 0.12, 1.36, 0.86],
      ];

  for (let i = 0; i < peripheralPositions.length; i++) {
    const [x, y, z, w, h] = peripheralPositions[i];
    monitors.push({
      id: id++,
      role: sideRoles[i % sideRoles.length],
      x,
      y,
      z,
      width: w,
      height: h,
      yawRad: -x * 0.065,
      uvRect: [0, 0, 1, 1],
    });
  }

  return monitors;
}

export function evaluateVhsTrackingNoise(
  elapsedSinceCutSec: number,
  bass: number,
  reducedMotion: boolean
): number {
  const cutBurst =
    elapsedSinceCutSec >= 0 && elapsedSinceCutSec <= 0.16
      ? Math.sin((1 - elapsedSinceCutSec / 0.16) * Math.PI * 0.5)
      : 0;
  const bassTear = clamp(bass - 0.55, 0, 0.45) * 0.55;
  const raw = clamp(cutBurst * 0.9 + bassTear, 0, 1);
  return reducedMotion ? raw * 0.2 : raw;
}

// ============================================================================
// 8. Scheme 16 — Ukiyo-e Folding Screen (6-Panel Zig-Zag Geometry & Gold Sheen)
// ============================================================================

export interface UkiyoePanelGeometry {
  panelIndex: number; // 0..5 left-to-right (classical reading order runs 5 -> 0)
  centerX: number;
  centerZ: number;
  yawRad: number;
  width: number;
  height: number;
  u0: number;
  u1: number;
  normal: [number, number, number];
}

/**
 * Builds 6 seamlessly connected zig-zag folding screen panels (zero gaps at hinges).
 * In `eco` tier, fold angle flattens to 0 for 2D scroll rendering.
 */
export function buildUkiyoeScreenPanels(
  qualityTier: QualityTier,
  foldAngleRad = 0.28,
  panelWidth = 1.28,
  panelHeight = 3.1
): UkiyoePanelGeometry[] {
  const count = 6;
  const angle = qualityTier === 'eco' ? 0 : clamp(foldAngleRad, 0, 0.65);
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const projectedStepX = panelWidth * cosA;
  const totalWidth = projectedStepX * count;
  const startX = -totalWidth * 0.5;

  const panels: UkiyoePanelGeometry[] = [];
  let edgeZ = 0;
  for (let i = 0; i < count; i++) {
    const sign = i % 2 === 0 ? 1 : -1; // alternating zig-zag fold
    const yawRad = angle === 0 ? 0 : sign * angle;
    const nextEdgeZ = angle === 0 ? 0 : edgeZ - sign * panelWidth * sinA;
    const centerX = startX + (i + 0.5) * projectedStepX;
    const centerZ = (edgeZ + nextEdgeZ) * 0.5;
    // Outward normal of panel rotated by yawRad around Y: (+sin(yaw), 0, +cos(yaw))
    const nx = Math.sin(yawRad);
    const nz = Math.cos(yawRad);
    panels.push({
      panelIndex: i,
      centerX,
      centerZ,
      yawRad,
      width: panelWidth,
      height: panelHeight,
      u0: i / count,
      u1: (i + 1) / count,
      normal: [nx, 0, nz],
    });
    edgeZ = nextEdgeZ;
  }

  return panels;
}

/**
 * Computes anisotropic gold-leaf directional sheen in [0, 1] for a panel normal against moving light.
 */
export function computeGoldLeafSheen(
  panelNormal: [number, number, number],
  lightAzimuthRad: number
): number {
  const lx = Math.sin(lightAzimuthRad);
  const lz = Math.cos(lightAzimuthRad);
  const dot = clamp(panelNormal[0] * lx + panelNormal[2] * lz, 0, 1);
  return clamp(Math.pow(dot, 3.0), 0, 1);
}

/**
 * 140ms vermilion hanko seal stamp scale curve (`1.35 -> 1.0`) and opacity.
 */
export function evaluateVermilionSealStamp(elapsedSec: number): { scale: number; alpha: number } {
  if (elapsedSec < 0) return { scale: 1.35, alpha: 0 };
  const t = clamp(elapsedSec / 0.14, 0, 1);
  const eased = 1 - Math.pow(1 - t, 3);
  return {
    scale: 1.35 - 0.35 * eased,
    alpha: clamp(t * 2.2, 0, 1),
  };
}
