// SPDX-License-Identifier: GPL-3.0-only

/** Shared staging for「巨字行镜 · Kinetic Type」: line plans, hand-over timing, big glyphs and glyphs on planes. */
import type { EvaluatedCharState } from '../../core/lyricTokenEngine';
import { clamp01, smoothstep } from './cinemaModeKernels';
import type { MetaFrame } from './MetamorphStage';
import { META_WEIGHT, type GlyphSprite } from './metamorphEngine';
import { evalShove, planBeats, shoveWindow, type Beat } from './kineticTypeKernels';

export interface LinePlan {
  lineIdx: number;
  chars: readonly EvaluatedCharState[];
  /** Advance of every grapheme, em */
  adv: readonly number[];
  beats: Beat[];
  startMs: number;
  endMs: number;
}

export interface Take {
  /** Line that is leaving, or null while one simply plays */
  prev: LinePlan | null;
  line: LinePlan;
  /** 0..1 progress of the hand-over; 1 while a line simply plays */
  u: number;
  /** Fades the looping title out before it starts over; 1 for lines */
  hold: number;
  now: number;
}

export interface PlanOptions {
  /** Preferred and largest width of one beat, em */
  target: number;
  max: number;
  minHoldMs?: number;
  /** Length of the hand-over */
  shoveMs: number;
}

/** Plans lines once and tells which of them are on screen. */
export function createPlanner(options: PlanOptions) {
  const cache = new Map<string, LinePlan>();
  const build = (f: MetaFrame, chars: readonly EvaluatedCharState[], lineIdx: number): LinePlan => {
    const adv = chars.map((c) => (c.char.trim() ? f.bank.ink(c.char, f.fontCss).advance + 0.02 : 0.3));
    const beats = planBeats(chars, adv, lineIdx, options.target, options.max, options.minHoldMs);
    return { lineIdx, chars, adv, beats, startMs: chars[0]?.startMs ?? 0, endMs: chars[chars.length - 1]?.endMs ?? 0 };
  };
  const of = (f: MetaFrame, lineIdx: number): LinePlan => {
    const titled = f.lines.length === 0;
    const key = titled ? `t|${f.chars.map((c) => c.char).join('')}|${f.trackKey}` : `${lineIdx}|${f.trackKey}`;
    let plan = cache.get(key);
    const chars = titled ? f.chars : f.charsOf(lineIdx);
    // The same track may be loaded again with other timing; the array of its letters tells
    if (!plan || (!titled && plan.chars !== chars)) {
      plan = build(f, chars, lineIdx);
      if (cache.size > 400) cache.clear();
      cache.set(key, plan);
    }
    return plan;
  };
  /** Moment from which `lineIdx` has the picture to itself */
  const settledMs = (f: MetaFrame, lineIdx: number): number => {
    if (f.lines.length === 0 || lineIdx <= 0) return -9e9;
    const a = of(f, lineIdx - 1);
    const b = of(f, lineIdx);
    return shoveWindow(b.startMs, b.startMs - a.endMs, options.shoveMs, Math.min(b.startMs - a.startMs, b.endMs - b.startMs + 700)).end;
  };
  const take = (f: MetaFrame): Take => {
    const now = f.effectiveMs;
    const here = of(f, f.lineIdx);
    if (f.lines.length === 0) return { prev: null, line: here, u: 1, hold: 1 - smoothstep(1500, 2450, now - here.endMs), now };
    const shove = (a: LinePlan, b: LinePlan) =>
      evalShove(now, b.startMs, b.startMs - a.endMs, options.shoveMs, Math.min(b.startMs - a.startMs, b.endMs - b.startMs + 700));
    if (f.lineIdx + 1 < f.lines.length) {
      const next = of(f, f.lineIdx + 1);
      const v = next.chars.length > 0 ? shove(here, next) : 0;
      if (v > 0) return { prev: here, line: next, u: v, hold: 1, now };
    }
    if (f.lineIdx > 0) {
      const prev = of(f, f.lineIdx - 1);
      const u = shove(prev, here);
      if (u < 1) return { prev, line: here, u, hold: 1, now };
    }
    return { prev: null, line: here, u: 1, hold: 1, now };
  };
  return { of, take, settledMs, clear: () => cache.clear() };
}

export interface SetChar {
  index: number;
  char: string;
  beat: number;
  x: number;
  y: number;
  px: number;
  startMs: number;
  /** How long this letter takes to land */
  landMs: number;
}

/** How long a letter takes to arrive: calm on held notes, never slower than the singer. */
export function landMs(c: EvaluatedCharState): number {
  return Math.max(200, Math.min(460, (c.endMs - c.startMs) * 1.25));
}

/** Letters of one beat along a baseline that starts at `left`; `y` is their middle. */
export function setBeat(plan: LinePlan, beat: number, left: number, y: number, px: number, out: SetChar[] = []): SetChar[] {
  const b = plan.beats[beat];
  let x = left;
  for (let i = b.from; i < b.to; i++) {
    const w = plan.adv[i] * px;
    const c = plan.chars[i];
    if (c.char.trim()) out.push({ index: i, char: c.char, beat, x: x + w / 2, y, px, startMs: c.startMs, landMs: landMs(c) });
    x += w;
  }
  return out;
}

/** 0..1 arrival of one letter; it starts a touch early so it stands on the beat. */
export function arrive(c: { startMs: number; landMs: number }, now: number, leadMs = 50): number {
  return clamp01((now - c.startMs + leadMs) / c.landMs);
}

/** Prepares the context for `type`. Letters are vector text, so they stay sharp at any zoom. */
export function beginType(f: MetaFrame): void {
  f.ctx.font = `${META_WEIGHT} 100px ${f.fontCss}`;
  f.ctx.textAlign = 'center';
  f.ctx.textBaseline = 'middle';
}

/** One letter centred on (x, y) in the current transform and fill. */
export function type(ctx: CanvasRenderingContext2D, char: string, x: number, y: number, px: number, sx = 1, sy = 1, turn = 0): void {
  const k = px / 100;
  if (!(Math.abs(k * sx) > 1e-5) || !(Math.abs(k * sy) > 1e-5)) return;
  ctx.save();
  ctx.translate(x, y);
  if (turn) ctx.rotate(turn);
  ctx.scale(k * sx, k * sy);
  ctx.fillText(char, 0, 0);
  ctx.restore();
}

/** A vertical wall: a point at `u` along it is (ox + u*rx, oz + u*rz) in view space, z pointing away. */
export interface WallPlane {
  ox: number;
  oz: number;
  rx: number;
  rz: number;
  /** Screen position of the eye axis, and pixels per unit at distance 1 */
  cx: number;
  cy: number;
  focal: number;
}

/**
 * Paints a glyph standing on a wall in true perspective, column by column on whole pixels, so
 * neighbouring columns meet without a seam even when translucent. `v` runs downwards from the eye.
 */
export function drawOnWall(
  ctx: CanvasRenderingContext2D,
  sprite: GlyphSprite | null,
  wall: WallPlane,
  u: number,
  v: number,
  size: number,
  viewW: number,
  step = 4,
  flipV = false
): void {
  if (!sprite || !(size > 0)) return;
  const half = (size * sprite.em) / 2;
  const near = 0.06;
  let a = u - half;
  let b = u + half;
  // Cut away what lies behind the eye
  const za = wall.oz + a * wall.rz;
  const zb = wall.oz + b * wall.rz;
  if (za < near && zb < near) return;
  if (za < near) a = (near - wall.oz) / wall.rz;
  if (zb < near) b = (near - wall.oz) / wall.rz;
  const at = (p: number) => wall.cx + (wall.focal * (wall.ox + p * wall.rx)) / (wall.oz + p * wall.rz);
  const xa = at(a);
  const xb = at(b);
  if (!(xb - xa > 0.6)) return;
  const x0 = Math.max(-step, Math.floor(xa / step) * step);
  const x1 = Math.min(viewW + step, xb);
  const sw = sprite.canvas.width;
  const sh = sprite.canvas.height;
  const solve = (x: number) => {
    const t = (x - wall.cx) / wall.focal;
    return (wall.ox - t * wall.oz) / (t * wall.rz - wall.rx);
  };
  if (flipV) {
    ctx.save();
    ctx.scale(1, -1);
  }
  for (let x = x0; x < x1; x += step) {
    const l = Math.max(x, xa);
    const r = Math.min(x + step, xb);
    if (r - l < 0.05) continue;
    const ul = solve(l);
    const ur = solve(r);
    const um = (ul + ur) / 2;
    const k = wall.focal / (wall.oz + um * wall.rz);
    if (!(k > 0) || !Number.isFinite(k)) continue;
    const sl = Math.max(0, ((ul - u + half) / (half * 2)) * sw);
    const sr = Math.min(sw, ((ur - u + half) / (half * 2)) * sw);
    if (sr - sl < 0.01) continue;
    const top = wall.cy + (v - half) * k;
    const tall = half * 2 * k;
    ctx.drawImage(sprite.canvas, sl, 0, sr - sl, sh, l, flipV ? -(top + tall) : top, r - l, tall);
  }
  if (flipV) ctx.restore();
}
