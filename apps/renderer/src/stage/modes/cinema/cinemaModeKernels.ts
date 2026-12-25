// SPDX-License-Identifier: GPL-3.0-only

/**
 * Pure deterministic math, layout, 3D projection, and VFX kernels for the 12 v2.6 Cinema Stage Modes.
 * Zero DOM/React dependencies — safe for direct Vitest unit testing and deterministic video export.
 */

import { createSeededRng, hashLayoutSeed } from '../../core/layoutPacker';

export function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

export function clampRange(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function easeOutExpo(t: number): number {
  const x = clamp01(t);
  return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
}

export function easeOutBack(t: number, overshoot = 1.70158): number {
  const x = clamp01(t);
  const c3 = overshoot + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + overshoot * Math.pow(x - 1, 2);
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** 1. Sonnet Blueprint: compute transient per-token cyan/magenta chromatic aberration offset in px */
export function computePerTokenChromaPx(sinceActivationMs: number, isHero: boolean, beatImpulse: number): number {
  if (sinceActivationMs < 0) return 0;
  const decay = Math.exp(-sinceActivationMs / 105);
  const basePeak = isHero ? 8.5 : 4.2;
  const beatBoost = beatImpulse * (isHero ? 3.2 : 1.4);
  return Math.max(0, (basePeak + beatBoost) * decay);
}

/** 2. Chroma Construct: 6 architectural curtain template IDs and interlude bouncing ball state */
export type ConstructCurtainKind =
  | 'horizontal_slit'
  | 'nine_grid_spot'
  | 'inverted_triangle'
  | 'film_sprockets'
  | 'dual_arch_screen'
  | 'celestial_oculus';

const CURTAIN_ORDER: readonly ConstructCurtainKind[] = [
  'horizontal_slit',
  'nine_grid_spot',
  'inverted_triangle',
  'film_sprockets',
  'dual_arch_screen',
  'celestial_oculus',
];

export function selectConstructCurtain(lineIndex: number, isInterlude: boolean): ConstructCurtainKind {
  if (isInterlude) return 'celestial_oculus';
  const idx = Math.abs(lineIndex) % (CURTAIN_ORDER.length - 1);
  return CURTAIN_ORDER[idx];
}

export interface InterludeBallState {
  t: number;
  bounceY: number;
  radius: number;
}

export function computeInterludeBouncingBalls(timeSec: number, bpm: number, count = 4): InterludeBallState[] {
  const period = 60 / clampRange(bpm || 112, 55, 200);
  const out: InterludeBallState[] = [];
  for (let i = 0; i < count; i++) {
    const phase = ((timeSec / period) + i * 0.24) % 1;
    const bounceY = Math.abs(Math.sin(phase * Math.PI));
    out.push({
      t: 0.14 + i * 0.21 + phase * 0.08,
      bounceY,
      radius: 4.5 + (i % 2) * 1.5,
    });
  }
  return out;
}

/** 3. Tyndall Carving: 7 volumetric lighting rigs & constellation Bezier morphing positions */
export type TyndallRigKind =
  | 'prism_rainbow'
  | 'aurora_astrolabe'
  | 'top_god_ray'
  | 'dual_uplight'
  | 'constellation_orb'
  | 'concentric_ripples'
  | 'blinds_slats';

const TYNDALL_RIGS: readonly TyndallRigKind[] = [
  'prism_rainbow',
  'top_god_ray',
  'dual_uplight',
  'constellation_orb',
  'concentric_ripples',
  'blinds_slats',
  'aurora_astrolabe',
];

export function selectTyndallRig(lineIndex: number, isInterlude: boolean): TyndallRigKind {
  if (isInterlude) return 'aurora_astrolabe';
  return TYNDALL_RIGS[Math.abs(lineIndex) % (TYNDALL_RIGS.length - 1)];
}

export function evaluateBlindsLightFactor(
  nx: number,
  ny: number,
  timeSec: number,
  slatCount = 9
): number {
  // Diagonal projection from top-left source (-0.08, -0.05)
  const dx = nx + 0.08;
  const dy = ny + 0.05;
  const angle = Math.atan2(dy, dx);
  const wave = Math.sin(angle * slatCount * 2.2 - timeSec * 0.45);
  return 0.28 + 0.72 * smoothstep(-0.25, 0.35, wave);
}

export function sampleQuadBezier(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  t: number
): { x: number; y: number } {
  const u = clamp01(t);
  const inv = 1 - u;
  return {
    x: inv * inv * x0 + 2 * inv * u * cx + u * u * x1,
    y: inv * inv * y0 + 2 * inv * u * cy + u * u * y1,
  };
}

/** 4. Hanabi Pop PV: 6 Japanese pop templates, fractal lightning & gravity weeping-willow fireworks */
export type HanabiTemplateKind =
  | 'retro_notepad'
  | 'lightning_strip'
  | 'lace_ribbon'
  | 'orbit_badges'
  | 'klein_wireframe'
  | 'jigsaw_chain';

const HANABI_TEMPLATES: readonly HanabiTemplateKind[] = [
  'retro_notepad',
  'lightning_strip',
  'lace_ribbon',
  'orbit_badges',
  'klein_wireframe',
  'jigsaw_chain',
];

export function selectHanabiTemplate(lineIndex: number): HanabiTemplateKind {
  return HANABI_TEMPLATES[Math.abs(lineIndex) % HANABI_TEMPLATES.length];
}

export function computeFractalBoltPoints(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  segments: number,
  jitterPx: number,
  quantizedSeed: number
): Array<{ x: number; y: number }> {
  const rng = createSeededRng(quantizedSeed);
  const pts: Array<{ x: number; y: number }> = [];
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const steps = Math.max(2, segments);
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const edgeFade = Math.sin(f * Math.PI);
    const offset = (rng() * 2 - 1) * jitterPx * edgeFade;
    pts.push({
      x: x0 + dx * f + nx * offset,
      y: y0 + dy * f + ny * offset,
    });
  }
  return pts;
}

export interface WillowSparkPoint {
  x: number;
  y: number;
  alpha: number;
  trail: Array<{ x: number; y: number }>;
}

export function computeWeepingWillowBurst(
  cx: number,
  cy: number,
  ageSec: number,
  seed: number,
  sparkCount = 36,
  radiusScale = 1
): WillowSparkPoint[] {
  if (ageSec < 0 || ageSec > 2.4) return [];
  const rng = createSeededRng(seed);
  const gravity = 155 * radiusScale;
  const drag = 1.45;
  const alpha = clamp01(1 - ageSec / 2.25);
  const sparks: WillowSparkPoint[] = [];

  for (let i = 0; i < sparkCount; i++) {
    const angle = (i / sparkCount) * Math.PI * 2 + (rng() - 0.5) * 0.14;
    const speed = (105 + rng() * 145) * radiusScale;
    const vx0 = Math.cos(angle) * speed;
    const vy0 = Math.sin(angle) * speed - 35 * radiusScale;

    const evalAt = (t: number) => {
      const k = (1 - Math.exp(-drag * t)) / drag;
      return {
        x: cx + vx0 * k,
        y: cy + vy0 * k + 0.5 * gravity * t * t * 0.72,
      };
    };

    const head = evalAt(ageSec);
    const trail: Array<{ x: number; y: number }> = [];
    for (let s = 1; s <= 6; s++) {
      const tt = Math.max(0, ageSec - s * 0.045);
      trail.push(evalAt(tt));
    }
    sparks.push({ x: head.x, y: head.y, alpha, trail });
  }
  return sparks;
}

/** 5. Kowloon Diorama: isometric projection & LED glitch row offsets */
export function projectIsoPoint(
  gx: number,
  gy: number,
  gz: number,
  originX: number,
  originY: number,
  tileSize: number
): { x: number; y: number } {
  return {
    x: originX + (gx - gy) * tileSize * 0.866,
    y: originY + (gx + gy) * tileSize * 0.5 - gz * tileSize,
  };
}

export function computeLedGlitchRowShifts(
  transitionAgeMs: number,
  rowCount: number,
  seed: number
): number[] {
  const shifts: number[] = [];
  if (transitionAgeMs < 0 || transitionAgeMs > 260) {
    for (let i = 0; i < rowCount; i++) shifts.push(0);
    return shifts;
  }
  const intensity = Math.exp(-transitionAgeMs / 75);
  const rng = createSeededRng(seed + Math.floor(transitionAgeMs / 24) * 31);
  for (let i = 0; i < rowCount; i++) {
    const trigger = rng() > 0.42 ? 1 : 0;
    shifts.push(trigger * (rng() * 2 - 1) * 24 * intensity);
  }
  return shifts;
}

/** 6. Mist Window Ink: persistent fog re-condensation & gravity rivulet tracks */
export function computeFogPersistenceAlpha(ageSec: number, decayRate = 0.28): number {
  if (ageSec < 0) return 0;
  return clamp01(Math.exp(-ageSec * decayRate));
}

export interface GravityDripTrack {
  x: number;
  yStart: number;
  yEnd: number;
  width: number;
  alpha: number;
}

export function computeGravityDripTracks(
  anchors: Array<{ x: number; y: number; ageSec: number }>,
  seed: number
): GravityDripTrack[] {
  const rng = createSeededRng(seed);
  const tracks: GravityDripTrack[] = [];
  for (const a of anchors) {
    if (a.ageSec <= 0.15) continue;
    const travel = Math.min(260, Math.pow(a.ageSec, 1.35) * (24 + rng() * 38));
    const alpha = computeFogPersistenceAlpha(Math.max(0, a.ageSec - 0.6), 0.34);
    if (alpha <= 0.03) continue;
    tracks.push({
      x: a.x + Math.sin(a.ageSec * 2.1 + rng() * 6) * 1.8,
      yStart: a.y,
      yEnd: a.y + travel,
      width: 2.2 + rng() * 2.4,
      alpha,
    });
  }
  return tracks;
}

/** 7. Risograph Zine: 2D SDF metaball potential & 10fps boiling offset */
export interface MetaballNode {
  x: number;
  y: number;
  r: number;
}

export function evaluateMetaballField(px: number, py: number, nodes: readonly MetaballNode[]): number {
  let sum = 0;
  for (let i = 0; i < nodes.length; i++) {
    const dx = px - nodes[i].x;
    const dy = py - nodes[i].y;
    const d2 = dx * dx + dy * dy + 1e-4;
    sum += (nodes[i].r * nodes[i].r) / d2;
  }
  return sum;
}

export function computeLineBoilOffset(timeSec: number, elementSeed: number, ampPx = 2.2, fps = 10): { dx: number; dy: number } {
  const frame = Math.floor(timeSec * Math.max(1, fps));
  const rng = createSeededRng(elementSeed ^ (frame * 2654435761));
  return {
    dx: (rng() * 2 - 1) * ampPx,
    dy: (rng() * 2 - 1) * ampPx,
  };
}

/** 8. Liquid Silk Wave: S-curve wave glyph placement & tangent angle */
export interface WaveGlyphPose {
  char: string;
  x: number;
  y: number;
  angleRad: number;
  dropOffset: number;
}

export function computeSilkWaveGlyphPoses(
  chars: readonly string[],
  centerX: number,
  centerY: number,
  charStepPx: number,
  timeSec: number,
  amplitudePx: number
): WaveGlyphPose[] {
  const n = chars.length;
  if (n === 0) return [];
  const totalW = (n - 1) * charStepPx;
  const startX = centerX - totalW * 0.5;
  const freq = 0.0068;
  const poses: WaveGlyphPose[] = [];

  for (let i = 0; i < n; i++) {
    const x = startX + i * charStepPx;
    const phase = (x - centerX) * freq + timeSec * 1.15;
    const yWave = Math.sin(phase) * amplitudePx + Math.cos(phase * 0.55 - timeSec * 0.7) * amplitudePx * 0.35;
    const dydx =
      Math.cos(phase) * amplitudePx * freq -
      Math.sin(phase * 0.55 - timeSec * 0.7) * amplitudePx * 0.35 * freq * 0.55;
    // Rhythmic tail cadence drop on long clauses
    const isTailDrop = n >= 7 && i >= n - 2 && i % 2 === 1;
    const dropOffset = isTailDrop ? charStepPx * 0.32 : 0;
    poses.push({
      char: chars[i],
      x,
      y: centerY + yWave + dropOffset,
      angleRad: clampRange(Math.atan(dydx), -0.34, 0.34),
      dropOffset,
    });
  }
  return poses;
}

/** 9. Poster Atlas Wall: deterministic full-song non-chronological typographic wall coordinates */
export interface PosterAtlasClusterNode {
  lineIndex: number;
  text: string;
  worldX: number;
  worldY: number;
  fontScale: number;
  isPullQuote: boolean;
}

export function buildPosterAtlasWall(
  lines: ReadonlyArray<{ text: string }>,
  trackMetaLines: readonly string[]
): PosterAtlasClusterNode[] {
  const nodes: PosterAtlasClusterNode[] = [];
  const total = Math.max(1, lines.length);
  const cols = Math.max(2, Math.ceil(Math.sqrt(total / 2.2)));

  for (let i = 0; i < lines.length; i++) {
    const seed = hashLayoutSeed(i, lines[i].text);
    const rng = createSeededRng(seed);
    const clusterIdx = Math.floor(i / 3);
    const rowInCluster = i % 3;
    const col = clusterIdx % cols;
    const row = Math.floor(clusterIdx / cols);
    const baseX = (col - (cols - 1) * 0.5) * 920 + (rng() - 0.5) * 140;
    const baseY = (row - Math.floor(total / (3 * cols)) * 0.5) * 520 + rowInCluster * 74;

    nodes.push({
      lineIndex: i,
      text: lines[i].text,
      worldX: baseX,
      worldY: baseY,
      fontScale: 1,
      isPullQuote: false,
    });

    // Every 2nd line also projects a giant bleeding pull-quote echo nearby
    if (i % 2 === 0 && lines[i].text.trim().length > 0) {
      nodes.push({
        lineIndex: i,
        text: lines[i].text,
        worldX: baseX + (rng() > 0.5 ? 210 : -260),
        worldY: baseY - 125 + (rng() - 0.5) * 40,
        fontScale: 2.35,
        isPullQuote: true,
      });
    }
  }

  for (let m = 0; m < trackMetaLines.length; m++) {
    const text = trackMetaLines[m].trim();
    if (!text) continue;
    const anchor = nodes[Math.min(nodes.length - 1, m * 3)];
    nodes.push({
      lineIndex: -1 - m,
      text,
      worldX: (anchor?.worldX ?? 0) + 28,
      worldY: (anchor?.worldY ?? 0) + 198,
      fontScale: 0.72,
      isPullQuote: false,
    });
  }
  return nodes;
}

/** 10. Poetic Oblique Duet: split clause pair & organic vertical baseline jitter */
export function splitClausePair(text: string): [string, string] {
  const clean = text.trim();
  if (!clean) return ['', ''];
  const parts = clean.split(/[\s　，,、；;]+/).filter(Boolean);
  if (parts.length >= 2) {
    const mid = Math.ceil(parts.length / 2);
    return [parts.slice(0, mid).join(' '), parts.slice(mid).join(' ')];
  }
  const chars = Array.from(clean);
  if (chars.length <= 5) return [clean, ''];
  const splitAt = Math.ceil(chars.length * 0.5);
  return [chars.slice(0, splitAt).join(''), chars.slice(splitAt).join('')];
}

export function computePoeticBaselineJitters(chars: readonly string[], seed: number, fontSizePx: number): number[] {
  const rng = createSeededRng(seed);
  return chars.map((_, idx) => {
    const dir = idx % 2 === 0 ? -1 : 1;
    const mag = 0.08 + rng() * 0.14;
    return dir * mag * fontSizePx;
  });
}

/** 11. Oblique Ring Scanner: true 3D cylindrical ribbon projection with backside mirror echo */
export interface CylindricalGlyphProjection {
  char: string;
  charIdx: number;
  screenX: number;
  screenY: number;
  scaleX: number;
  scaleY: number;
  zDepth: number;
  focusWeight: number;
  alpha: number;
  isBackside: boolean;
}

export function projectObliqueCylinderGlyphs(
  chars: readonly string[],
  playheadFloat: number,
  radiusPx: number,
  fovPx: number,
  pitchRad = 0.175
): CylindricalGlyphProjection[] {
  const out: CylindricalGlyphProjection[] = [];
  const stepRad = Math.min(0.24, Math.max(0.168, 2.2 / Math.max(6, chars.length)));
  const sinP = Math.sin(pitchRad);
  const cosP = Math.cos(pitchRad);

  for (let i = 0; i < chars.length; i++) {
    const theta = (i - playheadFloat) * stepRad;
    if (Math.abs(theta) > Math.PI * 0.96) continue;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    // Local cylinder point (x along ribbon, z towards viewer)
    const lx = radiusPx * sinT;
    const lz = radiusPx * cosT;
    // Apply slight pitch so backside receding characters peek above front row
    const ry = -lz * sinP;
    const rz = lz * cosP;

    const persp = fovPx / Math.max(120, fovPx - rz);
    const focusWeight = Math.exp(-Math.pow(theta / 0.16, 2));
    const isBackside = cosT < 0;
    const foreshorten = Math.max(0.16, Math.abs(cosT));
    const scaleBoost = isBackside ? 0.78 : 1 + 0.28 * focusWeight;
    const alpha = isBackside
      ? 0.14 + 0.14 * smoothstep(-1, 0, cosT)
      : 0.36 + 0.64 * Math.max(focusWeight, smoothstep(0, 0.6, cosT) * 0.65);

    out.push({
      char: chars[i],
      charIdx: i,
      screenX: lx * persp,
      screenY: ry * persp,
      scaleX: (isBackside ? -1 : 1) * foreshorten * persp * scaleBoost,
      scaleY: persp * scaleBoost,
      zDepth: rz,
      focusWeight: isBackside ? 0 : focusWeight,
      alpha: clamp01(alpha),
      isBackside,
    });
  }

  // Painter's order: far backside first, near front last
  out.sort((a, b) => a.zDepth - b.zDepth);
  return out;
}

/** 12. Pointcloud Tunnel: procedural cube / cylinder / pyramid point-cloud primitives */
export type PointSolidKind = 'cube' | 'cylinder' | 'pyramid';

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export function generatePointCloudSolid(kind: PointSolidKind, density = 6): Point3D[] {
  const pts: Point3D[] = [];
  const n = Math.max(3, Math.min(10, Math.round(density)));

  if (kind === 'cube') {
    for (let a = 0; a < n; a++) {
      const u = (a / (n - 1)) * 2 - 1;
      for (let b = 0; b < n; b++) {
        const v = (b / (n - 1)) * 2 - 1;
        // 6 faces (skip interior duplicates on edges softly)
        pts.push({ x: u, y: v, z: 1 }, { x: u, y: v, z: -1 });
        if (b > 0 && b < n - 1) {
          pts.push({ x: 1, y: u, z: v }, { x: -1, y: u, z: v });
        }
        if (a > 0 && a < n - 1 && b > 0 && b < n - 1) {
          pts.push({ x: u, y: 1, z: v }, { x: u, y: -1, z: v });
        }
      }
    }
    return pts;
  }

  if (kind === 'cylinder') {
    const rings = n + 1;
    const segs = n * 2 + 4;
    for (let r = 0; r < rings; r++) {
      const y = (r / (rings - 1)) * 2 - 1;
      for (let s = 0; s < segs; s++) {
        const ang = (s / segs) * Math.PI * 2;
        pts.push({ x: Math.cos(ang), y, z: Math.sin(ang) });
      }
    }
    return pts;
  }

  // Pyramid (4 triangular faces)
  const apex: Point3D = { x: 0, y: 1.15, z: 0 };
  const base: Point3D[] = [
    { x: -1, y: -0.95, z: -1 },
    { x: 1, y: -0.95, z: -1 },
    { x: 1, y: -0.95, z: 1 },
    { x: -1, y: -0.95, z: 1 },
  ];
  for (let f = 0; f < 4; f++) {
    const b0 = base[f];
    const b1 = base[(f + 1) % 4];
    for (let row = 0; row <= n; row++) {
      const t = row / n;
      const cols = Math.max(1, row + 1);
      for (let col = 0; col < cols; col++) {
        const s = cols === 1 ? 0 : col / (cols - 1);
        const bx = b0.x + (b1.x - b0.x) * s;
        const bz = b0.z + (b1.z - b0.z) * s;
        pts.push({
          x: apex.x + (bx - apex.x) * t,
          y: apex.y + (b0.y - apex.y) * t,
          z: apex.z + (bz - apex.z) * t,
        });
      }
    }
  }
  return pts;
}

/**
 * 13. Mist Window Ink — Calligraphic Zhang-Suen Skeletonizer & Stroke-Order Decomposer
 * Extracts true 1px stroke centerlines with measured Chamfer local stroke widths, preserves
 * crossings (十), flows natural Chinese 横折 / 竖折 corners, enforces left->right & top->bottom
 * writing direction, and orders strokes in traditional calligraphic order (先上后下、先左后右、先横后竖).
 */
export interface StrokePoint {
  /** Normalized glyph x offset in font-em units centered at 0 */
  x: number;
  /** Normalized glyph y offset in font-em units centered at 0 */
  y: number;
  /** Measured local stroke half-width in font-em units from distance transform */
  r: number;
}

export interface StrokeSegment {
  points: StrokePoint[];
  length: number;
}

export interface CachedGlyphStrokes {
  strokes: StrokeSegment[];
  totalLength: number;
  /** Total stroke length including brief natural pen-lift transitions between strokes */
  totalProgressLength: number;
}

export const STROKE_PEN_LIFT = 0.055;

export function extractCalligraphicStrokesFromBitmap(
  ink: Uint8Array,
  N: number,
  fontRatio = 0.78
): CachedGlyphStrokes {
  const totalPx = N * N;

  // 1. Two-pass Chamfer Euclidean Distance Transform (measures exact local stroke half-width)
  const dist = new Float32Array(totalPx);
  for (let i = 0; i < totalPx; i++) {
    dist[i] = ink[i] ? 64 : 0;
  }
  for (let x = 0; x < N; x++) {
    if (ink[x]) dist[x] = 1;
    if (ink[(N - 1) * N + x]) dist[(N - 1) * N + x] = 1;
  }
  for (let y = 0; y < N; y++) {
    if (ink[y * N]) dist[y * N] = 1;
    if (ink[y * N + (N - 1)]) dist[y * N + (N - 1)] = 1;
  }
  for (let y = 1; y < N - 1; y++) {
    const row = y * N;
    for (let x = 1; x < N - 1; x++) {
      const idx = row + x;
      if (!ink[idx]) continue;
      let d = dist[idx];
      const dL = dist[idx - 1] + 1;
      const dU = dist[idx - N] + 1;
      const dUL = dist[idx - N - 1] + 1.414;
      const dUR = dist[idx - N + 1] + 1.414;
      if (dL < d) d = dL;
      if (dU < d) d = dU;
      if (dUL < d) d = dUL;
      if (dUR < d) d = dUR;
      dist[idx] = d;
    }
  }
  for (let y = N - 2; y >= 1; y--) {
    const row = y * N;
    for (let x = N - 2; x >= 1; x--) {
      const idx = row + x;
      if (!ink[idx]) continue;
      let d = dist[idx];
      const dR = dist[idx + 1] + 1;
      const dD = dist[idx + N] + 1;
      const dDR = dist[idx + N + 1] + 1.414;
      const dDL = dist[idx + N - 1] + 1.414;
      if (dR < d) d = dR;
      if (dD < d) d = dD;
      if (dDR < d) d = dDR;
      if (dDL < d) d = dDL;
      dist[idx] = d;
    }
  }

  // 2. Zhang-Suen 2-subiteration morphological thinning -> crisp 1px centerline skeleton
  const skel = new Uint8Array(ink);
  const toRemove = new Uint8Array(totalPx);
  for (let iter = 0; iter < 16; iter++) {
    let changed = false;
    for (let sub = 0; sub < 2; sub++) {
      let rmCount = 0;
      toRemove.fill(0);
      for (let y = 1; y < N - 1; y++) {
        const row = y * N;
        for (let x = 1; x < N - 1; x++) {
          const idx = row + x;
          if (!skel[idx]) continue;
          const p2 = skel[idx - N];
          const p3 = skel[idx - N + 1];
          const p4 = skel[idx + 1];
          const p5 = skel[idx + N + 1];
          const p6 = skel[idx + N];
          const p7 = skel[idx + N - 1];
          const p8 = skel[idx - 1];
          const p9 = skel[idx - N - 1];
          const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (b < 2 || b > 6) continue;
          const a =
            (!p2 && p3 ? 1 : 0) +
            (!p3 && p4 ? 1 : 0) +
            (!p4 && p5 ? 1 : 0) +
            (!p5 && p6 ? 1 : 0) +
            (!p6 && p7 ? 1 : 0) +
            (!p7 && p8 ? 1 : 0) +
            (!p8 && p9 ? 1 : 0) +
            (!p9 && p2 ? 1 : 0);
          if (a !== 1) continue;
          if (sub === 0) {
            if (p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0) continue;
          } else {
            if (p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) continue;
          }
          toRemove[idx] = 1;
          rmCount++;
        }
      }
      if (rmCount > 0) {
        changed = true;
        for (let i = 0; i < totalPx; i++) {
          if (toRemove[i]) skel[i] = 0;
        }
      }
    }
    if (!changed) break;
  }

  // 3. Measure 8-neighbor skeleton degree & collect endpoint-first seeds
  const deg = new Uint8Array(totalPx);
  const endpoints: Array<{ x: number; y: number; key: number }> = [];
  const otherSeeds: Array<{ x: number; y: number; key: number }> = [];
  for (let y = 1; y < N - 1; y++) {
    const row = y * N;
    for (let x = 1; x < N - 1; x++) {
      const idx = row + x;
      if (!skel[idx]) continue;
      const d =
        skel[idx - N] +
        skel[idx - N + 1] +
        skel[idx + 1] +
        skel[idx + N + 1] +
        skel[idx + N] +
        skel[idx + N - 1] +
        skel[idx - 1] +
        skel[idx - N - 1];
      deg[idx] = d;
      const key = y * 1.4 + x * 0.8;
      if (d <= 1) {
        endpoints.push({ x, y, key });
      } else {
        otherSeeds.push({ x, y, key });
      }
    }
  }
  endpoints.sort((a, b) => a.key - b.key);
  otherSeeds.sort((a, b) => a.key - b.key);

  const visited = new Uint8Array(totalPx);
  const rawStrokes: Array<{ pts: Array<{ x: number; y: number; d: number }> }> = [];

  const walkDirection = (
    startX: number,
    startY: number,
    initDx: number,
    initDy: number,
    hasInitDir: boolean,
    includeStart: boolean
  ): Array<{ x: number; y: number; d: number }> => {
    const pts: Array<{ x: number; y: number; d: number }> = [];
    let cx = startX;
    let cy = startY;
    let smoothDx = initDx;
    let smoothDy = initDy;
    let hasDir = hasInitDir;

    for (let step = 0; step < 220; step++) {
      const cIdx = cy * N + cx;
      visited[cIdx] = 1;
      if (step > 0 || includeStart) {
        pts.push({ x: cx, y: cy, d: Math.max(1, dist[cIdx]) });
      }

      let bestX = -1;
      let bestY = -1;
      let bestScore = -1e9;
      let bestCos = 1;

      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (ox === 0 && oy === 0) continue;
          const nx = cx + ox;
          const ny = cy + oy;
          if (nx < 1 || nx >= N - 1 || ny < 1 || ny >= N - 1) continue;
          const nIdx = ny * N + nx;
          if (!skel[nIdx] || visited[nIdx]) continue;

          const stepLen = Math.hypot(ox, oy);
          const udx = ox / stepLen;
          const udy = oy / stepLen;
          let cosT = 1;
          let score = 0;

          if (hasDir) {
            const dNorm = Math.hypot(smoothDx, smoothDy) + 1e-5;
            const pdx = smoothDx / dNorm;
            const pdy = smoothDy / dNorm;
            cosT = udx * pdx + udy * pdy;
            const isHengZhe = pdx > 0.45 && Math.abs(pdy) < 0.55 && udy > 0.52 && udx >= -0.35;
            const isShuZhe = pdy > 0.45 && Math.abs(pdx) < 0.55 && udx > 0.52 && udy >= -0.35;
            if (cosT < 0.18 && !isHengZhe && !isShuZhe) continue;
            score = cosT * 2.4 + (isHengZhe || isShuZhe ? 0.35 : 0) - stepLen * 0.25;
          } else {
            score = (udx >= 0 ? 0.25 : -0.05) + (udy >= 0 ? 0.22 : -0.08) - stepLen * 0.2;
          }

          if (score > bestScore) {
            bestScore = score;
            bestX = nx;
            bestY = ny;
            bestCos = cosT;
          }
        }
      }

      // Bridge cleanly 2px straight ahead across already-visited crossings (e.g. vertical crossing horizontal in 十)
      if (bestX < 0 && hasDir) {
        const dNorm = Math.hypot(smoothDx, smoothDy) + 1e-5;
        const pdx = smoothDx / dNorm;
        const pdy = smoothDy / dNorm;
        for (let oy = -2; oy <= 2; oy++) {
          for (let ox = -2; ox <= 2; ox++) {
            if (Math.abs(ox) < 2 && Math.abs(oy) < 2) continue;
            const nx = cx + ox;
            const ny = cy + oy;
            if (nx < 1 || nx >= N - 1 || ny < 1 || ny >= N - 1) continue;
            const nIdx = ny * N + nx;
            if (!skel[nIdx] || visited[nIdx]) continue;
            const mx = Math.round(cx + ox * 0.5);
            const my = Math.round(cy + oy * 0.5);
            if (!ink[my * N + mx]) continue;
            const stepLen = Math.hypot(ox, oy);
            const cosT = (ox * pdx + oy * pdy) / stepLen;
            if (cosT > 0.72) {
              const score = cosT * 2.2 - stepLen * 0.4;
              if (score > bestScore) {
                bestScore = score;
                bestX = nx;
                bestY = ny;
                bestCos = cosT;
              }
            }
          }
        }
      }

      if (bestX < 0) break;

      const stepDx = bestX - cx;
      const stepDy = bestY - cy;
      if (!hasDir) {
        smoothDx = stepDx;
        smoothDy = stepDy;
        hasDir = true;
      } else if (bestCos < 0.35) {
        smoothDx = stepDx;
        smoothDy = stepDy;
      } else {
        smoothDx = smoothDx * 0.58 + stepDx * 0.42;
        smoothDy = smoothDy * 0.58 + stepDy * 0.42;
      }

      cx = bestX;
      cy = bestY;
    }

    return pts;
  };

  const traceFrom = (sx: number, sy: number, allowBidirectional: boolean) => {
    const startIdx = sy * N + sx;
    if (!skel[startIdx] || visited[startIdx]) return;

    const fwdPts = walkDirection(sx, sy, 0, 0, false, true);
    let pts = fwdPts;

    // For interior seeds (deg >= 2, e.g. curved bars touching junctions at both ends), also extend
    // backward along the opposite tangent so the stroke stays ONE unbroken line instead of splitting!
    if (allowBidirectional && fwdPts.length >= 2) {
      const fdx = fwdPts[1].x - fwdPts[0].x;
      const fdy = fwdPts[1].y - fwdPts[0].y;
      const backPts = walkDirection(sx, sy, -fdx, -fdy, true, false);
      if (backPts.length > 0) {
        backPts.reverse();
        pts = [...backPts, ...fwdPts];
      }
    }

    if (pts.length >= 2) {
      rawStrokes.push({ pts });
    } else if (pts.length === 1 && deg[startIdx] === 0) {
      const p0 = pts[0];
      rawStrokes.push({
        pts: [
          { x: p0.x - 0.5, y: p0.y - 0.5, d: p0.d },
          { x: p0.x + 0.5, y: p0.y + 0.5, d: p0.d },
        ],
      });
    }
  };

  for (const s of endpoints) traceFrom(s.x, s.y, false);
  for (const s of otherSeeds) traceFrom(s.x, s.y, true);

  // 4. Enforce natural calligraphic direction, gently smooth curves, convert to exact font-em units & sort in 笔顺 order
  const emScale = N * fontRatio;
  const halfN = N * 0.5;
  const ordered: Array<{ segment: StrokeSegment; sortKey: number }> = [];

  for (const rs of rawStrokes) {
    const pts = rs.pts;
    const first = pts[0];
    const last = pts[pts.length - 1];
    const vx = last.x - first.x;
    const vy = last.y - first.y;
    const isHoriz = Math.abs(vx) > Math.abs(vy) * 1.15;

    if (isHoriz) {
      if (vx < -1.2) pts.reverse();
    } else {
      if (vy < -1.2) pts.reverse();
    }

    const normPts: StrokePoint[] = [];
    for (let i = 0; i < pts.length; i++) {
      let px = pts[i].x;
      let py = pts[i].y;
      let pd = pts[i].d;
      if (i > 0 && i < pts.length - 1) {
        px = pts[i - 1].x * 0.22 + pts[i].x * 0.56 + pts[i + 1].x * 0.22;
        py = pts[i - 1].y * 0.22 + pts[i].y * 0.56 + pts[i + 1].y * 0.22;
        pd = pts[i - 1].d * 0.25 + pts[i].d * 0.5 + pts[i + 1].d * 0.25;
      }
      normPts.push({
        x: (px + 0.5 - halfN) / emScale,
        y: (py + 0.5 - halfN) / emScale,
        r: Math.max(0.04, Math.min(0.155, (pd + 1.45) / emScale)),
      });
    }

    let len = 0;
    for (let i = 1; i < normPts.length; i++) {
      len += Math.hypot(normPts[i].x - normPts[i - 1].x, normPts[i].y - normPts[i - 1].y);
    }
    if (len < 0.012) continue;

    const pStart = normPts[0];
    const pEnd = normPts[normPts.length - 1];
    const midY = (pStart.y + pEnd.y) * 0.5;
    const isHorizNorm = Math.abs(pEnd.x - pStart.x) > Math.abs(pEnd.y - pStart.y) * 1.18;
    const sortKey = midY * 0.85 + pStart.y * 0.75 + pStart.x * 0.85 - (isHorizNorm ? 0.08 : 0);
    ordered.push({ segment: { points: normPts, length: len }, sortKey });
  }

  ordered.sort((a, b) => a.sortKey - b.sortKey);

  const strokes: StrokeSegment[] = [];
  let totalLength = 0;
  for (const item of ordered) {
    strokes.push(item.segment);
    totalLength += item.segment.length;
  }

  if (strokes.length === 0) {
    strokes.push({
      points: [
        { x: -0.24, y: -0.06, r: 0.075 },
        { x: 0.24, y: 0.06, r: 0.075 },
      ],
      length: 0.495,
    });
    totalLength = 0.495;
  }

  const totalProgressLength = totalLength + Math.max(0, strokes.length - 1) * STROKE_PEN_LIFT;
  return { strokes, totalLength, totalProgressLength };
}
