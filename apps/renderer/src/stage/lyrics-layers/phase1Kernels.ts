// SPDX-License-Identifier: GPL-3.0-only

/**
 * Aurune Phase 1 Pure Math, Parametric Geometry & State-Machine Kernels
 *
 * Shared deterministic computational kernels for the 5 Phase 1 flagship kinetic lyric engines:
 * 1. Prism Fracture (Voronoi facet site generation, cell lookup & RGB 3-channel refraction offsets)
 * 2. Möbius Ribbon (Non-orientable parametric surface evaluation, BufferGeometry builder & reading gate)
 * 3. Origami Fold (5 parametric folding topologies & zero-ShadowMap analytical dihedral crease AO)
 * 4. Split-Flap Terminal (12×4 Solari cascade state machine, gravity flip curve & cosine shading)
 * 5. Dadaist Zine Collage (10fps stop-motion clock quantization, deterministic torn paper contours & card styles)
 */

import { createSeededRng, hashLayoutSeed, type LyricTokenTier } from '../core';

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

// ============================================================================
// 1. Prism Fracture — Voronoi Facets & 3-Channel RGB Refraction Kernel
// ============================================================================

export interface VoronoiSite {
  id: number;
  x: number; // [0..1]
  y: number; // [0..1]
  normalX: number; // unit normal component
  normalY: number;
  phase: number;
}

export interface VoronoiLookupResult {
  cellIndex: number;
  distance: number;
  edgeDistance: number;
  normalX: number;
  normalY: number;
}

export interface PrismRefractionOffset {
  rOffset: [number, number];
  gOffset: [number, number];
  bOffset: [number, number];
  dispersionWidth: number;
}

/**
 * Generates deterministic stratified Voronoi crystal facet sites in normalized UV [0..1]^2.
 * Quality tiers map to 26 (ultra), 16 (balanced), and 8 (eco) crystal facets.
 */
export function generateVoronoiSites(count: number, seed = 202604): VoronoiSite[] {
  const n = Math.max(4, Math.min(32, Math.floor(count)));
  const rng = createSeededRng(seed);
  const cols = Math.max(2, Math.ceil(Math.sqrt(n * 1.45)));
  const rows = Math.max(2, Math.ceil(n / cols));
  const sites: VoronoiSite[] = [];

  for (let i = 0; i < n; i++) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const baseX = (c + 0.5) / cols;
    const baseY = (r + 0.5) / rows;
    const x = clamp(baseX + (rng() - 0.5) * (0.68 / cols), 0.04, 0.96);
    const y = clamp(baseY + (rng() - 0.5) * (0.68 / rows), 0.05, 0.95);
    const ang = rng() * Math.PI * 2;
    sites.push({
      id: i,
      x: Number(x.toFixed(4)),
      y: Number(y.toFixed(4)),
      normalX: Number(Math.cos(ang).toFixed(4)),
      normalY: Number(Math.sin(ang).toFixed(4)),
      phase: Number((rng() * Math.PI * 2).toFixed(4)),
    });
  }
  return sites;
}

/** Evaluates nearest Voronoi crystal facet and edge distance at normalized UV (u, v). */
export function findNearestVoronoiCell(
  u: number,
  v: number,
  sites: readonly VoronoiSite[]
): VoronoiLookupResult {
  if (sites.length === 0) {
    return { cellIndex: 0, distance: 0, edgeDistance: 1, normalX: 0, normalY: 0 };
  }
  let bestIdx = 0;
  let bestD = Number.POSITIVE_INFINITY;
  let secondD = Number.POSITIVE_INFINITY;

  for (let i = 0; i < sites.length; i++) {
    const dx = u - sites[i].x;
    const dy = v - sites[i].y;
    const d = Math.hypot(dx, dy);
    if (d < bestD) {
      secondD = bestD;
      bestD = d;
      bestIdx = i;
    } else if (d < secondD) {
      secondD = d;
    }
  }

  const site = sites[bestIdx];
  return {
    cellIndex: bestIdx,
    distance: bestD,
    edgeDistance: Number.isFinite(secondD) ? Math.max(0, secondD - bestD) : 1,
    normalX: site.normalX,
    normalY: site.normalY,
  };
}

/**
 * Computes R (1.05x) / G (1.00x) / B (0.95x) differential glass refraction UV offsets for a facet.
 */
export function computePrismRefractionOffsets(params: {
  site: VoronoiSite;
  isActiveCell: boolean;
  fractureOffsetUv: number;
  subBass: number;
  beatImpulse: number;
  ecoSingleChannel?: boolean;
}): PrismRefractionOffset {
  const baseAmp = Math.max(0, params.fractureOffsetUv) + clamp(params.subBass, 0, 1) * 0.0045;
  const activeBoost = params.isActiveCell ? 0.007 + clamp(params.beatImpulse, 0, 1) * 0.008 : 0.0012;
  const gx = params.site.normalX * baseAmp;
  const gy = params.site.normalY * baseAmp;

  if (params.ecoSingleChannel) {
    return {
      rOffset: [gx, gy],
      gOffset: [gx, gy],
      bOffset: [gx, gy],
      dispersionWidth: 0,
    };
  }

  // Exact blueprint differential channel scale (R: 1.05x, G: 1.00x, B: 0.95x) + active dispersion split
  const rx = gx * 1.05 + params.site.normalX * activeBoost;
  const ry = gy * 1.05 + params.site.normalY * activeBoost * 0.45;
  const bx = gx * 0.95 - params.site.normalX * activeBoost;
  const by = gy * 0.95 - params.site.normalY * activeBoost * 0.45;

  return {
    rOffset: [rx, ry],
    gOffset: [gx, gy],
    bOffset: [bx, by],
    dispersionWidth: Math.hypot(rx - bx, ry - by),
  };
}

// ============================================================================
// 2. Möbius Ribbon — Parametric 3D Surface & Reading Gate Kernel
// ============================================================================

export interface MobiusPointSample {
  position: [number, number, number];
  normal: [number, number, number];
}

export interface MobiusGeometryBuffers {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  vertexCount: number;
  triangleCount: number;
}

/**
 * Evaluates a point & analytical unit normal on a non-orientable Möbius strip:
 * u ∈ [0, 2π], v ∈ [-halfWidth, +halfWidth].
 */
export function evaluateMobiusPoint(
  u: number,
  v: number,
  majorRadius = 3.2,
  halfWidth = 0.72
): MobiusPointSample {
  const vv = clamp(v, -halfWidth, halfWidth);
  const halfU = u * 0.5;
  const cosU = Math.cos(u);
  const sinU = Math.sin(u);
  const cosHalf = Math.cos(halfU);
  const sinHalf = Math.sin(halfU);

  const ring = majorRadius + vv * cosHalf;
  const x = ring * cosU;
  const y = ring * sinU;
  const z = vv * sinHalf;

  // Partial derivative dP/du
  const dRingDu = -0.5 * vv * sinHalf;
  const duX = dRingDu * cosU - ring * sinU;
  const duY = dRingDu * sinU + ring * cosU;
  const duZ = 0.5 * vv * cosHalf;

  // Partial derivative dP/dv
  const dvX = cosHalf * cosU;
  const dvY = cosHalf * sinU;
  const dvZ = sinHalf;

  // Cross product dP/du × dP/dv
  let nx = duY * dvZ - duZ * dvY;
  let ny = duZ * dvX - duX * dvZ;
  let nz = duX * dvY - duY * dvX;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len;
  ny /= len;
  nz /= len;

  return {
    position: [x, y, z],
    normal: [nx, ny, nz],
  };
}

/**
 * Builds indexed Three.js-ready typed buffers for a parametric Möbius ribbon mesh.
 * Supports quality tier LOD segmentation: 200 (ultra), 120 (balanced), 64 (eco).
 */
export function buildMobiusRibbonBuffers(
  uSegments = 120,
  vSegments = 10,
  majorRadius = 3.2,
  halfWidth = 0.72
): MobiusGeometryBuffers {
  const segU = Math.max(24, Math.floor(uSegments));
  const segV = Math.max(2, Math.floor(vSegments));
  const vertexCount = (segU + 1) * (segV + 1);
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);

  let pOff = 0;
  let uvOff = 0;
  for (let iu = 0; iu <= segU; iu++) {
    const uNorm = iu / segU;
    const u = uNorm * Math.PI * 2;
    for (let iv = 0; iv <= segV; iv++) {
      const vNorm = iv / segV;
      const v = (vNorm * 2 - 1) * halfWidth;
      const sample = evaluateMobiusPoint(u, v, majorRadius, halfWidth);
      positions[pOff] = sample.position[0];
      positions[pOff + 1] = sample.position[1];
      positions[pOff + 2] = sample.position[2];
      normals[pOff] = sample.normal[0];
      normals[pOff + 1] = sample.normal[1];
      normals[pOff + 2] = sample.normal[2];
      pOff += 3;

      uvs[uvOff] = uNorm;
      uvs[uvOff + 1] = vNorm;
      uvOff += 2;
    }
  }

  const triangleCount = segU * segV * 2;
  const indices = new Uint32Array(triangleCount * 3);
  let iOff = 0;
  const stride = segV + 1;
  for (let iu = 0; iu < segU; iu++) {
    for (let iv = 0; iv < segV; iv++) {
      const a = iu * stride + iv;
      const b = (iu + 1) * stride + iv;
      const c = (iu + 1) * stride + (iv + 1);
      const d = iu * stride + (iv + 1);
      indices[iOff++] = a;
      indices[iOff++] = b;
      indices[iOff++] = d;
      indices[iOff++] = b;
      indices[iOff++] = c;
      indices[iOff++] = d;
    }
  }

  return { positions, normals, uvs, indices, vertexCount, triangleCount };
}

/**
 * Circular wrap-around Gaussian optical reading-gate weight on u ∈ [0, 1).
 * Peaks at 1.0 when u == playheadU and rolls off cleanly across the wrap seam.
 */
export function computeReadingGateWeight(u: number, playheadU: number, sigma = 0.085): number {
  const s = Math.max(0.015, sigma);
  const a = ((u % 1) + 1) % 1;
  const b = ((playheadU % 1) + 1) % 1;
  let du = Math.abs(a - b);
  if (du > 0.5) du = 1 - du;
  return Math.exp(-((du / s) * (du / s)));
}

// ============================================================================
// 3. Origami Fold Space — 5 Topologies & Analytical Crease AO Kernel
// ============================================================================

export const ORIGAMI_TOPOLOGIES = ['diagonal', 'accordion', 'trifold', 'envelope', 'diamond'] as const;
export type OrigamiTopologyId = (typeof ORIGAMI_TOPOLOGIES)[number];

export interface OrigamiPanelPose {
  id: string;
  pivot: [number, number, number];
  axis: 'x' | 'y' | 'diag';
  foldAngleRad: number;
  /** Analytical crease ambient occlusion factor in [0.32, 1.0] (zero ShadowMap overhead). */
  creaseAo: number;
  width: number;
  height: number;
  uvRect: [number, number, number, number]; // [u0, v0, u1, v1]
}

export interface OrigamiTopologyState {
  topology: OrigamiTopologyId;
  unfoldEased: number;
  panels: OrigamiPanelPose[];
  totalTriangles: number;
}

/** Easing curve approximating cubic-bezier(0.22, 1, 0.36, 1) for 460ms origami paper unfold. */
export function easeOrigamiUnfold(t: number): number {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3.6);
}

/** Analytical crease AO derived solely from dihedral fold angle (0 rad = flat = 1.0 AO, π rad = folded shut = 0.32). */
export function computeAnalyticalCreaseAo(foldAngleRad: number): number {
  const a = clamp(Math.abs(foldAngleRad), 0, Math.PI);
  const ao = 0.32 + 0.68 * (0.5 + 0.5 * Math.cos(a));
  return Number(clamp(ao, 0.32, 1.0).toFixed(4));
}

export function selectOrigamiTopology(phraseIndex: number): OrigamiTopologyId {
  const idx = ((Math.floor(phraseIndex) % ORIGAMI_TOPOLOGIES.length) + ORIGAMI_TOPOLOGIES.length) % ORIGAMI_TOPOLOGIES.length;
  return ORIGAMI_TOPOLOGIES[idx];
}

export const ORIGAMI_SHEET_WIDTH = 6.4;
export const ORIGAMI_SHEET_HEIGHT = 2.6;

/**
 * Evaluates panel hinge angles & analytical crease AO for all 5 origami topologies (< 50 triangles total).
 * Every panel's dimensions and hinge pivot derive directly from its UV rect on the 6.4 × 2.6 sheet so
 * adjacent leaves connect cleanly along shared creases with zero seam gaps or overlap Z-fighting.
 * `unfoldProgress01`: 0 = freshly folded (180° exposing accent back), 1 = fully unfolded flat sheet.
 */
export function evaluateOrigamiPanels(
  topology: OrigamiTopologyId,
  unfoldProgress01: number,
  beatImpulse = 0,
  chorusEnergy = 0
): OrigamiTopologyState {
  const eased = easeOrigamiUnfold(unfoldProgress01);
  // ±1.2° beat elastic micro-wobble (0.0209 rad) + subtle chorus relief opening
  const beatWobble = clamp(beatImpulse, 0, 1) * ((1.2 * Math.PI) / 180);
  const restRelief = clamp(chorusEnergy, 0, 1) * ((7.5 * Math.PI) / 180);
  const remain = 1 - eased;

  const makePanel = (
    id: string,
    uvRect: [number, number, number, number],
    pivotUv: [number, number],
    axis: 'x' | 'y' | 'diag',
    foldAngleRad: number,
    aoAngleRad = foldAngleRad
  ): OrigamiPanelPose => ({
    id,
    pivot: [
      Number(((pivotUv[0] - 0.5) * ORIGAMI_SHEET_WIDTH).toFixed(4)),
      Number(((pivotUv[1] - 0.5) * ORIGAMI_SHEET_HEIGHT).toFixed(4)),
      0,
    ],
    axis,
    foldAngleRad,
    creaseAo: computeAnalyticalCreaseAo(aoAngleRad),
    width: Number(((uvRect[2] - uvRect[0]) * ORIGAMI_SHEET_WIDTH).toFixed(4)),
    height: Number(((uvRect[3] - uvRect[1]) * ORIGAMI_SHEET_HEIGHT).toFixed(4)),
    uvRect,
  });

  const panels: OrigamiPanelPose[] = [];

  if (topology === 'trifold') {
    const leftAngle = remain * Math.PI + restRelief + beatWobble;
    const rightAngle = -(remain * Math.PI * 0.92 + restRelief + beatWobble);
    panels.push(
      makePanel('center', [1 / 3, 0, 2 / 3, 1], [0.5, 0.5], 'y', 0, Math.max(leftAngle, Math.abs(rightAngle)) * 0.45),
      makePanel('left_wing', [0, 0, 1 / 3, 1], [1 / 3, 0.5], 'y', leftAngle),
      makePanel('right_wing', [2 / 3, 0, 1, 1], [2 / 3, 0.5], 'y', rightAngle)
    );
  } else if (topology === 'accordion') {
    const a1 = remain * Math.PI * 0.95 + restRelief * 0.8 + beatWobble;
    const a2 = -(remain * Math.PI * 0.85 + restRelief * 0.6 + beatWobble);
    const a3 = remain * Math.PI * 0.78 + restRelief * 0.5 + beatWobble;
    panels.push(
      makePanel('pleat_0', [0, 0, 0.25, 1], [0.25, 0.5], 'y', a1),
      makePanel('pleat_1', [0.25, 0, 0.5, 1], [0.5, 0.5], 'y', a2 * 0.4, a2 * 0.6),
      makePanel('pleat_2', [0.5, 0, 0.75, 1], [0.5, 0.5], 'y', a2),
      makePanel('pleat_3', [0.75, 0, 1, 1], [0.75, 0.5], 'y', a3)
    );
  } else if (topology === 'envelope') {
    const topFlap = -(remain * Math.PI + restRelief * 0.7 + beatWobble);
    const botFlap = remain * Math.PI * 0.88 + restRelief * 0.5 + beatWobble;
    panels.push(
      makePanel('body', [0, 0.25, 1, 0.75], [0.5, 0.5], 'x', 0, Math.abs(topFlap) * 0.4),
      makePanel('top_flap', [0, 0.75, 1, 1], [0.5, 0.75], 'x', topFlap),
      makePanel('bot_flap', [0, 0, 1, 0.25], [0.5, 0.25], 'x', botFlap)
    );
  } else if (topology === 'diamond') {
    const foldA = remain * Math.PI * 0.96 + restRelief + beatWobble;
    const foldB = -(remain * Math.PI * 0.86 + restRelief + beatWobble);
    panels.push(
      makePanel('quad_tl', [0, 0.5, 0.5, 1], [0.5, 0.5], 'diag', foldA),
      makePanel('quad_tr', [0.5, 0.5, 1, 1], [0.5, 0.5], 'y', foldB),
      makePanel('quad_bl', [0, 0, 0.5, 0.5], [0.5, 0.5], 'x', foldB * 0.7),
      makePanel('quad_br', [0.5, 0, 1, 0.5], [0.5, 0.5], 'diag', foldA * 0.65)
    );
  } else {
    // 'diagonal': classic 2-leaf architectural diagonal fold along center spine
    const foldAngle = remain * Math.PI + restRelief + beatWobble;
    panels.push(
      makePanel('base_leaf', [0, 0, 0.5, 1], [0.5, 0.5], 'diag', 0, foldAngle * 0.45),
      makePanel('fold_leaf', [0.5, 0, 1, 1], [0.5, 0.5], 'diag', foldAngle)
    );
  }

  // Each quad panel uses 2 triangles (front + double-sided material = 2 triangles per panel, always well below 50!)
  return {
    topology,
    unfoldEased: eased,
    panels,
    totalTriangles: panels.length * 2,
  };
}

// ============================================================================
// 4. Split-Flap Terminal — 12×4 Solari Cascade State Machine & Gravity Flip
// ============================================================================

export const SPLIT_FLAP_COLS = 12;
export const SPLIT_FLAP_ROWS = 4;
export const SPLIT_FLAP_STATUS_COLORS = ['#d94a38', '#e5a93c', '#2d9b84', '#3f7cc4'] as const;

const FLAP_DRUM_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789·—★◆';

export interface FlapFlipMotion {
  /** Phase: 'top_falling' (0..0.5) or 'bottom_landing' (0.5..1.0). */
  phase: 'top_falling' | 'bottom_landing';
  /** Angle in radians for the currently rotating half-flap [0..π/2]. */
  angleRad: number;
  /** Cosine shading multiplier in [0.4, 1.0]: 0.4 + 0.6 * cos(θ). */
  shade: number;
  /** 12% micro-bounce displacement near landing (0..0.12). */
  bounceScale: number;
}

/** Exact blueprint Solari mechanical flap shading curve: 0.4 + 0.6 * cos(θ). */
export function computeFlapShade(angleRad: number): number {
  const a = clamp(Math.abs(angleRad), 0, Math.PI * 0.5);
  return Number((0.4 + 0.6 * Math.cos(a)).toFixed(4));
}

/**
 * Evaluates single-page 55ms Solari gravity flip kinematics:
 * - [0.0, 0.5): top flap accelerates from 0° → 90°
 * - [0.5, 1.0]: bottom flap drops from 90° → 0° with a 12% damped micro-bounce upon landing
 */
export function evaluateFlapFlipMotion(progress01: number): FlapFlipMotion {
  const p = clamp(progress01, 0, 1);
  if (p < 0.5) {
    const u = p * 2; // 0..1
    const angleRad = (u * u) * (Math.PI * 0.5);
    return {
      phase: 'top_falling',
      angleRad,
      shade: computeFlapShade(angleRad),
      bounceScale: 0,
    };
  }
  const u = (p - 0.5) * 2; // 0..1
  // Gravity drop settles by u = 0.84, followed by 12% elastic micro-bounce on [0.84..1.0]
  if (u <= 0.84) {
    const fall = u / 0.84;
    const angleRad = (1 - Math.pow(fall, 1.65)) * (Math.PI * 0.5);
    return {
      phase: 'bottom_landing',
      angleRad,
      shade: computeFlapShade(angleRad),
      bounceScale: 0,
    };
  }
  const b = (u - 0.84) / 0.16; // 0..1
  const bounce = Math.sin(b * Math.PI) * 0.12;
  const angleRad = bounce * (Math.PI * 0.5);
  return {
    phase: 'bottom_landing',
    angleRad,
    shade: computeFlapShade(angleRad),
    bounceScale: Number(bounce.toFixed(4)),
  };
}

export interface SplitFlapCell {
  row: number;
  col: number;
  currentChar: string;
  nextChar: string;
  targetChar: string;
  remainingFlips: number;
  flipStartMs: number;
  flipDurationMs: number;
  flipProgress: number; // 0..1 when flipping, 0 when resting
  isFlipping: boolean;
  /** Non-empty hex color for decorative status flaps or emphasized hero flaps. */
  accentColor: string | null;
  /** Top LED illumination intensity [0..1] for currently sung character. */
  ledGlow: number;
}

/**
 * 12×4 Solari Split-Flap Terminal deterministic state machine with 24ms cascade wave
 * and dirty-flag idle optimization (near 0% CPU redraw when resting).
 */
export class SplitFlapBoardState {
  public readonly cols: number;
  public readonly rows: number;
  public readonly cells: SplitFlapCell[];
  private lastLineSignature = '';
  private waveCounter = 0;

  constructor(cols = SPLIT_FLAP_COLS, rows = SPLIT_FLAP_ROWS) {
    this.cols = cols;
    this.rows = rows;
    this.cells = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        this.cells.push({
          row: r,
          col: c,
          currentChar: ' ',
          nextChar: ' ',
          targetChar: ' ',
          remainingFlips: 0,
          flipStartMs: 0,
          flipDurationMs: 55,
          flipProgress: 0,
          isFlipping: false,
          accentColor: null,
          ledGlow: 0,
        });
      }
    }
  }

  /** Wraps text neatly onto the 12×4 board, scheduling 24ms-per-column cascade flips for changed cells. */
  public setLyricText(
    text: string,
    nowMs: number,
    options: { heroCharIndices?: ReadonlySet<number>; accentHex?: string; instant?: boolean } = {}
  ): boolean {
    const clean = (text || '').trim();
    const sig = `${clean}|${options.accentHex || ''}`;
    if (sig === this.lastLineSignature) return false;
    this.lastLineSignature = sig;

    const chars = Array.from(clean);
    const totalSlots = this.cols * this.rows;
    const gridChars = new Array<string>(totalSlots).fill(' ');
    const gridHero = new Array<boolean>(totalSlots).fill(false);

    // Center lyric cleanly across middle rows (rows 1-2 for short lines, rows 0-3 for longer lines)
    const linesNeeded = Math.max(1, Math.min(this.rows, Math.ceil(chars.length / this.cols)));
    const startRow = linesNeeded <= 2 ? 1 : 0;
    let charIdx = 0;
    for (let r = startRow; r < Math.min(this.rows, startRow + linesNeeded); r++) {
      const sliceLen = Math.min(this.cols, chars.length - charIdx);
      const padLeft = Math.floor((this.cols - sliceLen) * 0.5);
      for (let i = 0; i < sliceLen; i++) {
        const slot = r * this.cols + padLeft + i;
        gridChars[slot] = chars[charIdx];
        gridHero[slot] = Boolean(options.heroCharIndices?.has(charIdx));
        charIdx++;
      }
    }

    let scheduledAny = false;
    for (let idx = 0; idx < totalSlots; idx++) {
      const cell = this.cells[idx];
      const nextTarget = gridChars[idx];
      const nextAccent = gridHero[idx] ? options.accentHex || '#d94a38' : null;
      if (cell.targetChar === nextTarget && cell.accentColor === nextAccent && !cell.isFlipping) {
        continue;
      }
      cell.targetChar = nextTarget;
      cell.accentColor = nextAccent;

      if (options.instant) {
        cell.currentChar = nextTarget;
        cell.nextChar = nextTarget;
        cell.remainingFlips = 0;
        cell.isFlipping = false;
        cell.flipProgress = 0;
        scheduledAny = true;
        continue;
      }

      // 24ms cascade per column + 18ms per row, 3..5 flips at 55ms each
      const flips = 3 + ((cell.col + cell.row) % 3);
      cell.remainingFlips = flips;
      cell.flipDurationMs = 55;
      cell.flipStartMs = nowMs + cell.col * 24 + cell.row * 18;
      cell.nextChar = flips > 1 ? this.pickIntermediateChar(idx, flips) : nextTarget;
      cell.isFlipping = true;
      cell.flipProgress = 0;
      scheduledAny = true;
    }
    return scheduledAny;
  }

  /** Triggers decorative colored status flaps on blank cells in sync with kick/snare beats. */
  public triggerBlankAccentWave(nowMs: number, intensity: number): void {
    if (intensity < 0.35) return;
    this.waveCounter += 1;
    const targetRow = this.waveCounter % 2 === 0 ? 0 : this.rows - 1;
    const color = SPLIT_FLAP_STATUS_COLORS[this.waveCounter % SPLIT_FLAP_STATUS_COLORS.length];
    for (let c = 0; c < this.cols; c++) {
      const cell = this.cells[targetRow * this.cols + c];
      if (cell.targetChar !== ' ' || cell.isFlipping) continue;
      if ((c + this.waveCounter) % 3 !== 0) continue;
      cell.accentColor = color;
      cell.remainingFlips = 2;
      cell.flipDurationMs = 55;
      cell.flipStartMs = nowMs + c * 22;
      cell.nextChar = ' ';
      cell.isFlipping = true;
      cell.flipProgress = 0;
    }
  }

  /** Updates per-cell LED spotlight intensities based on active sung character index & vocal energy. */
  public updateLedSpotlight(activeCharIdx: number, vocalEnergy: number): boolean {
    let changed = false;
    let charCounter = 0;
    for (const cell of this.cells) {
      let targetLed = 0;
      if (cell.targetChar !== ' ') {
        const dist = Math.abs(charCounter - activeCharIdx);
        if (dist === 0) targetLed = 0.72 + clamp(vocalEnergy, 0, 1) * 0.28;
        else if (dist === 1) targetLed = 0.25 + clamp(vocalEnergy, 0, 1) * 0.12;
        charCounter++;
      }
      if (Math.abs(cell.ledGlow - targetLed) > 0.015) {
        cell.ledGlow = targetLed;
        changed = true;
      }
    }
    return changed;
  }

  /** Advances mechanical flip kinematics and reports dirty state + active flip count. */
  public step(nowMs: number): { dirty: boolean; activeFlips: number } {
    let dirty = false;
    let activeFlips = 0;

    for (let idx = 0; idx < this.cells.length; idx++) {
      const cell = this.cells[idx];
      if (!cell.isFlipping) continue;

      if (nowMs < cell.flipStartMs) {
        activeFlips += 1;
        continue;
      }

      const elapsed = nowMs - cell.flipStartMs;
      const flipsCompleted = Math.floor(elapsed / cell.flipDurationMs);

      if (flipsCompleted >= cell.remainingFlips) {
        cell.currentChar = cell.targetChar;
        cell.nextChar = cell.targetChar;
        cell.remainingFlips = 0;
        cell.flipProgress = 0;
        cell.isFlipping = false;
        dirty = true;
        continue;
      }

      if (flipsCompleted > 0) {
        cell.remainingFlips -= flipsCompleted;
        cell.flipStartMs += flipsCompleted * cell.flipDurationMs;
        cell.currentChar = cell.nextChar;
        cell.nextChar =
          cell.remainingFlips > 1 ? this.pickIntermediateChar(idx, cell.remainingFlips) : cell.targetChar;
      }

      cell.flipProgress = clamp((nowMs - cell.flipStartMs) / cell.flipDurationMs, 0, 1);
      activeFlips += 1;
      dirty = true;
    }

    return { dirty, activeFlips };
  }

  private pickIntermediateChar(cellIdx: number, step: number): string {
    const pick = (cellIdx * 7 + step * 13) % FLAP_DRUM_CHARS.length;
    return FLAP_DRUM_CHARS[pick];
  }
}

// ============================================================================
// 5. Dadaist Zine Collage — 10fps Stop-Motion & Torn Paper Contour Kernel
// ============================================================================

export interface TornPoint {
  x: number;
  y: number;
}

export interface ZineCardStyle {
  fontFamily: string;
  fontWeight: number;
  hollowOutline: boolean;
  paperBg: string;
  inkColor: string;
  highlighterColor: string;
  tiltRad: number;
  hasTape: boolean;
  tapeAngleRad: number;
}

const ZINE_FONTS = [
  { family: '"Noto Sans SC", "Microsoft YaHei", sans-serif', weight: 900, hollow: false },
  { family: '"Noto Serif SC", "Songti SC", Georgia, serif', weight: 800, hollow: false },
  { family: '"KaiTi", "STKaiti", "Noto Serif SC", cursive', weight: 700, hollow: false },
  { family: '"Noto Sans SC", sans-serif', weight: 900, hollow: true },
  { family: '"JetBrains Mono", "Consolas", monospace', weight: 700, hollow: false },
] as const;

const ZINE_SWATCHES_DARK = [
  { paperBg: '#e8dcc4', inkColor: '#171513', hl: 'rgba(255, 234, 46, 0.56)' }, // Kraft / Newsprint
  { paperBg: '#f6ea48', inkColor: '#141414', hl: 'rgba(255, 58, 138, 0.45)' }, // Neon yellow sticky
  { paperBg: '#171618', inkColor: '#faf6ee', hl: 'rgba(255, 224, 52, 0.42)' }, // Inverted black strip
  { paperBg: '#d9d5cc', inkColor: '#1b1a18', hl: 'rgba(255, 72, 118, 0.48)' }, // Magazine grey
] as const;

const ZINE_SWATCHES_LIGHT = [
  { paperBg: '#1b1918', inkColor: '#f7f3eb', hl: 'rgba(255, 228, 48, 0.46)' }, // High-contrast inverted strip
  { paperBg: '#f7ea52', inkColor: '#141312', hl: 'rgba(255, 58, 128, 0.44)' }, // Fluorescent sticky
  { paperBg: '#e3d2b4', inkColor: '#1e1915', hl: 'rgba(255, 92, 64, 0.45)' }, // Kraft paper
  { paperBg: '#f2efe8', inkColor: '#191817', hl: 'rgba(54, 214, 232, 0.44)' }, // Newsprint cut
] as const;

/** Global stop-motion cadence quantization (default 10fps): t_stop = floor(t * 10) / 10. */
export function quantizeStopMotionTime(timeSec: number, fps = 10): number {
  const safeFps = Math.max(1, Number.isFinite(fps) ? fps : 10);
  const safeT = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0;
  return Math.floor(safeT * safeFps) / safeFps;
}

/**
 * Generates a deterministic procedural 1D-noise torn-paper polygon contour centered at (0, 0).
 */
export function generateTornPaperContour(
  width: number,
  height: number,
  seed: number,
  jaggedAmp = 4.2,
  stepsPerEdge = 10
): TornPoint[] {
  const hw = Math.max(8, width * 0.5);
  const hh = Math.max(8, height * 0.5);
  const steps = Math.max(3, Math.floor(stepsPerEdge));
  const amp = clamp(jaggedAmp, 0.5, 14);
  const rng = createSeededRng(seed >>> 0);
  const pts: TornPoint[] = [];

  const jitter = () => (rng() - 0.5) * 2 * amp;

  // Top edge (left -> right)
  for (let i = 0; i < steps; i++) {
    const u = i / steps;
    pts.push({ x: Number((-hw + u * hw * 2).toFixed(2)), y: Number((-hh + jitter()).toFixed(2)) });
  }
  // Right edge (top -> bottom)
  for (let i = 0; i < steps; i++) {
    const u = i / steps;
    pts.push({ x: Number((hw + jitter()).toFixed(2)), y: Number((-hh + u * hh * 2).toFixed(2)) });
  }
  // Bottom edge (right -> left)
  for (let i = 0; i < steps; i++) {
    const u = i / steps;
    pts.push({ x: Number((hw - u * hw * 2).toFixed(2)), y: Number((hh + jitter()).toFixed(2)) });
  }
  // Left edge (bottom -> top)
  for (let i = 0; i < steps; i++) {
    const u = i / steps;
    pts.push({ x: Number((-hw + jitter()).toFixed(2)), y: Number((hh - u * hh * 2).toFixed(2)) });
  }
  return pts;
}

/** Deterministically assigns mixed Zine typography, colored paper swatch, ±7° tilt & tape accents. */
export function computeZineCardStyle(
  tokenIndex: number,
  tier: LyricTokenTier,
  lineSeed: number,
  lightSurface: boolean
): ZineCardStyle {
  const cardSeed = hashLayoutSeed(tokenIndex + 17, String(lineSeed));
  const rng = createSeededRng(cardSeed);
  const fontIdx = tier === 'hero' ? (cardSeed % 2 === 0 ? 0 : 1) : cardSeed % ZINE_FONTS.length;
  const f = ZINE_FONTS[fontIdx];
  const swatches = lightSurface ? ZINE_SWATCHES_LIGHT : ZINE_SWATCHES_DARK;
  const sw = swatches[(cardSeed >>> 3) % swatches.length];
  const tiltDeg = (rng() * 2 - 1) * 7.0; // ±7° handmade paste angle
  const tapeDeg = (rng() * 2 - 1) * 18.0;

  return {
    fontFamily: f.family,
    fontWeight: f.weight,
    hollowOutline: f.hollow && tier !== 'hero',
    paperBg: sw.paperBg,
    inkColor: sw.inkColor,
    highlighterColor: sw.hl,
    tiltRad: Number(((tiltDeg * Math.PI) / 180).toFixed(4)),
    hasTape: tier === 'hero' || rng() > 0.48,
    tapeAngleRad: Number(((tapeDeg * Math.PI) / 180).toFixed(4)),
  };
}
