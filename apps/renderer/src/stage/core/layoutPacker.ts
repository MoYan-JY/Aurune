// SPDX-License-Identifier: GPL-3.0-only

import { measureNaturalWidth, prepare } from '@chenglou/pretext';
import type { LyricToken, LyricTokenDirection } from './lyricTokenEngine';

export interface RectBBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
}

export interface PackedTokenBox {
  token: LyricToken;
  x: number;
  y: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  fontSizePx: number;
  direction: LyricTokenDirection;
  rotationRad: number;
}

export interface EchoTextAnchor {
  text: string;
  x: number;
  y: number;
  fontSizePx: number;
  scale: number;
  rotationRad: number;
}

export interface HudDecorationAnchor {
  kind: 'bracket_tl' | 'bracket_tr' | 'bracket_bl' | 'bracket_br' | 'leader_dot' | 'step_bar' | 'dimension_line';
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  label?: string;
}

export interface PackedLyricLayout {
  seed: number;
  boxes: PackedTokenBox[];
  unionBBox: RectBBox;
  echoAnchor: EchoTextAnchor | null;
  hudAnchors: HudDecorationAnchor[];
}

export interface LayoutPackerOptions {
  lineIndex: number;
  lineText: string;
  baseHeroFontPx?: number;
  fontFamily?: string;
  gapRatio?: number;
  allowVertical?: boolean;
  /** Optional custom width measurer for deterministic testing or specialized fonts. */
  measureTextWidth?: (text: string, font: string, fontSizePx: number) => number;
}

const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;

/** Deterministic FNV-1a 32-bit hash for scrub-consistent kinetic typography layouts. */
export function hashLayoutSeed(lineIndex: number, text: string): number {
  const input = `${lineIndex}|${text || ''}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic Mulberry32 PRNG producing values in [0, 1). */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let sharedMeasureCanvas: HTMLCanvasElement | null = null;

function defaultMeasureTextWidth(text: string, font: string, fontSizePx: number): number {
  if (!text) return 0;
  // 1. Prefer @chenglou/pretext zero-DOM-reflow width measurement
  try {
    const prepared = prepare(text, font);
    const w = measureNaturalWidth(prepared);
    if (Number.isFinite(w) && w > 0) return w;
  } catch {
    // Fallback below in headless / SSR / Canvas-only contexts
  }

  // 2. Offscreen Canvas2D fallback when in browser
  try {
    if (typeof document !== 'undefined') {
      if (!sharedMeasureCanvas) {
        sharedMeasureCanvas = document.createElement('canvas');
      }
      const ctx = sharedMeasureCanvas.getContext('2d');
      if (ctx) {
        ctx.font = font;
        const measured = ctx.measureText(text).width;
        if (Number.isFinite(measured) && measured > 0) return measured;
      }
    }
  } catch {
    // Fallback below
  }

  // 3. Pure metric heuristic fallback (Node / Vitest)
  let est = 0;
  for (const ch of text) {
    est += CJK_RE.test(ch) ? fontSizePx * 1.02 : fontSizePx * 0.58;
  }
  return Math.max(fontSizePx * 0.5, est);
}

/** Checks whether two axis-aligned boxes overlap (strictly excluding touching edges within epsilon). */
export function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  padding = 0
): boolean {
  const eps = 1e-4;
  return (
    a.x - padding < b.x + b.width - eps &&
    a.x + a.width + padding > b.x + eps &&
    a.y - padding < b.y + b.height - eps &&
    a.y + a.height + padding > b.y + eps
  );
}

function computeUnionBBox(boxes: readonly PackedTokenBox[]): RectBBox {
  if (boxes.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0, centerX: 0, centerY: 0 };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const b of boxes) {
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }
  const width = Math.max(0, maxX - minX);
  const height = Math.max(0, maxY - minY);
  return {
    minX,
    minY,
    maxX,
    maxY,
    width,
    height,
    centerX: minX + width * 0.5,
    centerY: minY + height * 0.5,
  };
}

function measureTokenDimensions(
  token: LyricToken,
  fontSizePx: number,
  direction: LyricTokenDirection,
  fontFamily: string,
  measureFn: (text: string, font: string, fontSizePx: number) => number
): { width: number; height: number } {
  const weightNum = token.tier === 'hero' ? 900 : token.tier === 'secondary' ? 700 : 500;
  const font = `${weightNum} ${Math.round(fontSizePx)}px ${fontFamily}`;
  const chars = Array.from(token.text);

  if (direction === 'vertical') {
    const colW = Math.max(fontSizePx * 1.14, measureFn(chars[0] || '字', font, fontSizePx) * 1.12);
    const colH = Math.max(fontSizePx * 1.15, chars.length * fontSizePx * 1.08);
    return { width: Number(colW.toFixed(2)), height: Number(colH.toFixed(2)) };
  }

  const rawW = measureFn(token.text, font, fontSizePx);
  const width = Math.max(fontSizePx * 0.65, rawW + fontSizePx * 0.14);
  const height = fontSizePx * 1.18;
  return { width: Number(width.toFixed(2)), height: Number(height.toFixed(2)) };
}

function pushOutCollisions(
  candidate: { x: number; y: number; width: number; height: number },
  placed: readonly PackedTokenBox[],
  gap: number
): { x: number; y: number } {
  let x = candidate.x;
  let y = candidate.y;
  const w = candidate.width;
  const h = candidate.height;

  for (let iter = 0; iter < 24; iter++) {
    let collided = false;
    for (const other of placed) {
      if (!rectsOverlap({ x, y, width: w, height: h }, other, gap * 0.5)) continue;
      collided = true;
      const moveRight = other.x + other.width + gap - x;
      const moveLeft = other.x - gap - w - x;
      const moveDown = other.y + other.height + gap - y;
      const moveUp = other.y - gap - h - y;

      const options: Array<[number, number, number]> = [
        [Math.abs(moveRight), moveRight, 0],
        [Math.abs(moveDown), 0, moveDown],
        [Math.abs(moveLeft), moveLeft, 0],
        [Math.abs(moveUp), 0, moveUp],
      ];
      options.sort((a, b) => a[0] - b[0]);
      x += options[0][1];
      y += options[0][2];
    }
    if (!collided) return { x, y };
  }

  // Guaranteed non-overlapping fallback: place cleanly outside union right or bottom edge
  const union = computeUnionBBox(placed);
  if (union.width <= union.height * 1.55) {
    return { x: union.maxX + gap, y: union.minY };
  }
  return { x: union.minX, y: union.maxY + gap };
}

/**
 * Deterministic recursive BBox 90° horizontal/vertical interlocking anti-collision packer.
 * - Seeded solely by `hashLayoutSeed(lineIndex, lineText)` so timeline scrubbing reproduces
 *   100% identical typography geometry.
 * - Guarantees zero AABB overlap among all returned token boxes.
 * - Produces unified `unionBBox`, hollow giant-text echo anchor, and 1px HUD ornament anchors.
 */
export function packLyricTokens(
  tokens: readonly LyricToken[],
  options: LayoutPackerOptions
): PackedLyricLayout {
  const seed = hashLayoutSeed(options.lineIndex, options.lineText);
  if (tokens.length === 0) {
    return {
      seed,
      boxes: [],
      unionBBox: computeUnionBBox([]),
      echoAnchor: null,
      hudAnchors: [],
    };
  }

  const rng = createSeededRng(seed);
  const baseHeroPx = Math.max(24, options.baseHeroFontPx ?? 128);
  const fontFamily = options.fontFamily ?? '"Noto Sans SC", "Microsoft YaHei", sans-serif';
  const gapRatio = Math.max(0.06, Math.min(0.4, options.gapRatio ?? 0.14));
  const allowVertical = options.allowVertical !== false;
  const measureFn = options.measureTextWidth ?? defaultMeasureTextWidth;

  const placed: PackedTokenBox[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const scale =
      token.tier === 'hero'
        ? 1.0
        : token.tier === 'secondary'
          ? 0.56
          : 0.36;
    const fontSizePx = Number((baseHeroPx * scale).toFixed(2));
    const gap = Math.max(4, fontSizePx * gapRatio);

    const hasCjk = CJK_RE.test(token.text);
    const charLen = Array.from(token.text).length;
    const canBeVertical = allowVertical && hasCjk && charLen >= 2 && charLen <= 5;

    let direction: LyricTokenDirection = 'horizontal';
    if (canBeVertical) {
      if (i > 0 && token.tier === 'hero') {
        // Flip orthogonal to previous box to build L-shaped architectural interlocking
        const prevDir = placed[i - 1].direction;
        direction = prevDir === 'horizontal' ? 'vertical' : 'horizontal';
      } else if (token.preferredDir === 'vertical') {
        direction = 'vertical';
      } else if (i > 0 && placed[i - 1].direction === 'horizontal' && token.tier === 'secondary' && rng() < 0.32) {
        direction = 'vertical';
      }
    }

    const { width, height } = measureTokenDimensions(token, fontSizePx, direction, fontFamily, measureFn);

    let posX = 0;
    let posY = 0;

    if (i === 0) {
      posX = -width * 0.5;
      posY = -height * 0.5;
    } else {
      const prev = placed[i - 1];
      // 4 golden snap edges around previous box
      const candidates: Array<{ x: number; y: number; bias: number }> = [
        // 1. Right-top aligned
        { x: prev.x + prev.width + gap, y: prev.y, bias: direction === 'vertical' ? 0.1 : 0.0 },
        // 2. Bottom-left aligned
        { x: prev.x, y: prev.y + prev.height + gap, bias: 0.08 },
        // 3. Right-bottom interlocking snap (great for 90° L-locks)
        {
          x: prev.x + prev.width + gap,
          y: prev.y + prev.height - height,
          bias: direction !== prev.direction ? -0.12 : 0.16,
        },
        // 4. Top-right aligned
        { x: prev.x + prev.width - width, y: prev.y - height - gap, bias: 0.22 },
      ];

      // Deterministic jitter order preference without breaking layout stability
      const jitterOrder = rng() * 0.06;
      let bestPos: { x: number; y: number } | null = null;
      let bestScore = Number.POSITIVE_INFINITY;

      for (const cand of candidates) {
        const collides = placed.some((p) => rectsOverlap({ x: cand.x, y: cand.y, width, height }, p, gap * 0.5));
        if (collides) continue;

        const trialUnion = computeUnionBBox([
          ...placed,
          {
            token,
            x: cand.x,
            y: cand.y,
            width,
            height,
            centerX: cand.x + width * 0.5,
            centerY: cand.y + height * 0.5,
            fontSizePx,
            direction,
            rotationRad: 0,
          },
        ]);
        // Favor cinema-friendly 16:9 / 1.65 aspect ratio compactness
        const aspect = trialUnion.width / Math.max(1, trialUnion.height);
        const aspectPenalty = Math.abs(aspect - 1.65) * 180;
        const areaPenalty = (trialUnion.width + trialUnion.height) * 0.35;
        const score = aspectPenalty + areaPenalty + cand.bias * 120 + jitterOrder * 10;
        if (score < bestScore) {
          bestScore = score;
          bestPos = { x: cand.x, y: cand.y };
        }
      }

      if (bestPos) {
        posX = bestPos.x;
        posY = bestPos.y;
      } else {
        // Fallback: start from the best-biased edge and resolve collisions deterministically
        const seedCand = candidates[Math.floor(rng() * candidates.length)];
        const resolved = pushOutCollisions({ x: seedCand.x, y: seedCand.y, width, height }, placed, gap);
        posX = resolved.x;
        posY = resolved.y;
      }
    }

    placed.push({
      token,
      x: Number(posX.toFixed(2)),
      y: Number(posY.toFixed(2)),
      width,
      height,
      centerX: Number((posX + width * 0.5).toFixed(2)),
      centerY: Number((posY + height * 0.5).toFixed(2)),
      fontSizePx,
      direction,
      rotationRad: 0,
    });
  }

  // Re-center the entire cluster cleanly around world origin (0, 0)
  const rawUnion = computeUnionBBox(placed);
  const shiftX = -rawUnion.centerX;
  const shiftY = -rawUnion.centerY;
  const centered: PackedTokenBox[] = placed.map((b) => ({
    ...b,
    x: Number((b.x + shiftX).toFixed(2)),
    y: Number((b.y + shiftY).toFixed(2)),
    centerX: Number((b.centerX + shiftX).toFixed(2)),
    centerY: Number((b.centerY + shiftY).toFixed(2)),
  }));

  const unionBBox = computeUnionBBox(centered);

  // Pick primary hero box for hollow giant-text echo anchor (offset -0.2w, -0.15h, scale 2.8, rot -9deg)
  const primaryHero = centered.find((b) => b.token.tier === 'hero') ?? centered[0];
  const echoAnchor: EchoTextAnchor | null = primaryHero
    ? {
        text: primaryHero.token.text,
        x: Number((primaryHero.centerX - primaryHero.width * 0.2).toFixed(2)),
        y: Number((primaryHero.centerY - primaryHero.height * 0.15).toFixed(2)),
        fontSizePx: primaryHero.fontSizePx,
        scale: 2.8,
        rotationRad: Number(((-9 * Math.PI) / 180).toFixed(4)),
      }
    : null;

  // Build 1px HUD ornament anchors (viewfinder brackets, ballistic leader dot, stair-step ticks & dimension line)
  const pad = Math.max(18, baseHeroPx * 0.22);
  const bx0 = Number((unionBBox.minX - pad).toFixed(2));
  const by0 = Number((unionBBox.minY - pad).toFixed(2));
  const bx1 = Number((unionBBox.maxX + pad).toFixed(2));
  const by1 = Number((unionBBox.maxY + pad).toFixed(2));

  const hudAnchors: HudDecorationAnchor[] = [
    { kind: 'bracket_tl', x: bx0, y: by0 },
    { kind: 'bracket_tr', x: bx1, y: by0 },
    { kind: 'bracket_bl', x: bx0, y: by1 },
    { kind: 'bracket_br', x: bx1, y: by1 },
    {
      kind: 'leader_dot',
      x: primaryHero ? primaryHero.x - 14 : bx0,
      y: primaryHero ? primaryHero.centerY : by0,
      x2: bx0 - 28,
      y2: by0 + 8,
    },
    {
      kind: 'step_bar',
      x: bx1 + 10,
      y: by1 - 24,
      x2: bx1 + 10,
      y2: by1,
    },
    {
      kind: 'dimension_line',
      x: bx0,
      y: by1 + 14,
      x2: bx1,
      y2: by1 + 14,
      label: `W:${Math.round(unionBBox.width)} H:${Math.round(unionBBox.height)}`,
    },
  ];

  return {
    seed,
    boxes: centered,
    unionBBox,
    echoAnchor,
    hudAnchors,
  };
}
