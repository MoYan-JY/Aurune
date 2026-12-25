// SPDX-License-Identifier: GPL-3.0-only

/** Set pieces for「巨字行镜」scenes that are real places: a whole line composed at once, layers and soft light. */
import { hash01, posterRows } from './kineticTypeKernels';
import { clamp01, smoothstep } from './cinemaModeKernels';
import type { MetaFrame } from './MetamorphStage';
import { createCanvas, META_WEIGHT, type GlyphSprite } from './metamorphEngine';
import { landMs, setBeat, type LinePlan, type SetChar } from './kineticTypeStage';

export interface Composition {
  chars: SetChar[];
  /** Horizontal bands of the picture, one per row, covering the whole height; only without columns */
  bands: Array<{ top: number; bottom: number; y: number; px: number }>;
}

interface Block {
  chars: SetChar[];
  width: number;
}

function rowsOf(plan: LinePlan, from: number, to: number, w: number, h: number, maxPx: number, align: number): Block & { rows: Array<{ y: number; px: number; top: number; bottom: number }> } {
  const rows = posterRows(plan.beats.slice(from, to).map((b) => b.width), w, h, { maxPx, leading: 1.16 });
  const widest = Math.max(0, ...rows.map((r) => r.width));
  const chars: SetChar[] = [];
  rows.forEach((r, i) => {
    // Rows of one block share an edge, or step like a stair
    const slack = widest - r.width;
    let x = align === 0 ? 0 : align === 1 ? slack : rows.length > 1 ? (slack * i) / (rows.length - 1) : slack / 2;
    for (let b = r.from; b < r.to; b++) {
      setBeat(plan, from + b, x, r.y - h / 2, r.px, chars);
      x += (plan.beats[from + b].width + 0.34) * r.px;
    }
  });
  return { chars, width: widest, rows: rows.map((r) => ({ y: r.y - h / 2, px: r.px, top: r.y - h / 2 - r.px * 0.58, bottom: r.y - h / 2 + r.px * 0.58 })) };
}

/**
 * The whole line as one still composition around (cx, cy): rows of clearly different size and, when `columns`
 * is set, a short headline standing upright between them. Reading order is always left to right, top to bottom.
 */
export function composeLine(f: MetaFrame, plan: LinePlan, options: { columns?: boolean; w?: number; h?: number; maxPx?: number } = {}): Composition {
  const { area } = f;
  const w = area.width * (options.w ?? (f.portrait ? 0.92 : 0.8));
  const h = area.height * (options.h ?? (f.portrait ? 0.62 : 0.8));
  const scale = Math.min(1.15, f.fontScale);
  const maxPx = Math.min(h * (options.maxPx ?? 0.5), w * 0.36) * scale;
  const n = plan.beats.length;
  const move = (chars: SetChar[], dx: number, dy: number) => chars.forEach((c) => ((c.x += dx), (c.y += dy)));
  if (n === 0) return { chars: [], bands: [] };

  const hero = plan.beats.findIndex((b) => b.hero);
  if (options.columns && !f.portrait && n > 1 && hero >= 0) {
    const b = plan.beats[hero];
    const ink = plan.chars.slice(b.from, b.to).map((c, i) => ({ c, i: b.from + i })).filter(({ c }) => c.char.trim());
    const tall = ink.length >= 2 && ink.length <= 4 && ink.every(({ i }) => plan.adv[i] > 0.85);
    if (tall && hash01(plan.lineIdx, n, 5) < 0.72) {
      const px = Math.min(h / (ink.length * 1.04), maxPx * 0.92);
      const gap = px * 0.3;
      const room = w - px - gap * ((hero > 0 ? 1 : 0) + (hero < n - 1 ? 1 : 0));
      const wide = (from: number, to: number) => plan.beats.slice(from, to).reduce((s, x) => s + x.width, 0);
      const total = Math.max(0.1, wide(0, hero) + wide(hero + 1, n));
      const side = (from: number, to: number, align: number): Block | null =>
        to > from ? rowsOf(plan, from, to, room * Math.max(0.3, Math.min(hero > 0 && hero < n - 1 ? 0.7 : 1, wide(from, to) / total)), h * 0.78, maxPx * 0.56, align) : null;
      const left = side(0, hero, 1);
      const right = side(hero + 1, n, 0);
      const span = (left ? left.width + gap : 0) + px + (right ? right.width + gap : 0);
      const small = Math.min(...[...(left?.chars ?? []), ...(right?.chars ?? [])].map((c) => c.px));
      if (span <= w * 1.04 && small > h * 0.1) {
        let x = area.cx - span / 2;
        const out: SetChar[] = [];
        const shift = h * 0.1;
        if (left) {
          move(left.chars, x, area.cy - shift);
          out.push(...left.chars);
          x += left.width + gap;
        }
        ink.forEach(({ c, i }, k) =>
          out.push({ index: i, char: c.char, beat: hero, x: x + px / 2, y: area.cy + (k - (ink.length - 1) / 2) * px * 1.04, px, startMs: c.startMs, landMs: landMs(c) })
        );
        x += px + gap;
        if (right) {
          move(right.chars, x, area.cy + shift);
          out.push(...right.chars);
        }
        return { chars: out.sort((a, b) => a.index - b.index), bands: [] };
      }
    }
  }
  const block = rowsOf(plan, 0, n, w, h, maxPx, plan.lineIdx % 3);
  move(block.chars, area.cx - block.width / 2, area.cy);
  const bands = block.rows.map((r, i) => ({
    y: r.y + area.cy,
    px: r.px,
    top: i === 0 ? 0 : (block.rows[i - 1].bottom + r.top) / 2 + area.cy,
    bottom: i === block.rows.length - 1 ? f.h : (r.bottom + block.rows[i + 1].top) / 2 + area.cy,
  }));
  return { chars: block.chars, bands };
}

/** Compositions of the lines on screen, laid out once. */
export class ComposeCache {
  private readonly hits = new Map<string, Composition>();
  constructor(private readonly options: Parameters<typeof composeLine>[2] = {}) {}
  of(f: MetaFrame, plan: LinePlan): Composition {
    const a = f.area;
    const key = `${plan.lineIdx}|${plan.startMs}|${plan.chars.map((c) => c.char).join('')}|${f.trackKey}|${Math.round(a.width)}x${Math.round(a.height)}@${Math.round(a.top)}|${f.fontScale}`;
    let hit = this.hits.get(key);
    if (!hit) {
      hit = composeLine(f, plan, this.options);
      if (this.hits.size > 16) this.hits.clear();
      this.hits.set(key, hit);
    }
    return hit;
  }
  clear(): void {
    this.hits.clear();
  }
}

/** Unhurried 0..1 for a letter being sung: it answers on the beat and then takes its time. */
export function wake(c: SetChar, now: number, slow = 1): number {
  const dur = Math.max(520, Math.min(980, c.landMs * 2.2)) * slow;
  const t = clamp01((now - c.startMs + 90) / dur);
  return 1 - (1 - t) ** 3;
}

/** Slow start and slow stop, for cameras and scenery. */
export function glide(t: number): number {
  const v = clamp01(t);
  return v * v * v * (v * (v * 6 - 15) + 10);
}

/** `glide` for a change of line: the new place is reached early, because its first word is already sung. */
export function arriveGlide(u: number): number {
  return glide(clamp01(u) ** 0.72);
}

/** A canvas kept at the size asked for; `begin` clears it and maps CSS pixels. */
export class Layer {
  readonly canvas = createCanvas(8, 8);
  begin(w: number, h: number, scale = 1): CanvasRenderingContext2D | null {
    const ctx = this.canvas?.getContext('2d') ?? null;
    if (!this.canvas || !ctx) return null;
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    } else ctx.clearRect(0, 0, cw, ch);
    ctx.setTransform(cw / w, 0, 0, ch / h, 0, 0);
    return ctx;
  }
}

/** Something painted once and kept until its key changes. */
export class Still {
  private readonly layer = new Layer();
  private key = '';
  of(key: string, w: number, h: number, scale: number, paint: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement | null {
    if (key !== this.key) {
      const ctx = this.layer.begin(w, h, scale);
      if (!ctx) return null;
      this.key = key;
      paint(ctx);
    }
    return this.layer.canvas;
  }
}

/** Blurred glyphs for light and haze, made by shrinking and enlarging; cached per colour. */
export class GlowBank {
  private readonly hits = new Map<string, GlyphSprite>();
  of(f: MetaFrame, char: string, color: string, softness = 3, weight = META_WEIGHT): GlyphSprite | null {
    const key = `${char}|${color}|${softness}|${weight}|${f.fontCss}|${f.trackKey}`;
    const hit = this.hits.get(key);
    if (hit) return hit;
    const em = 2 * Math.max(1, f.bank.ink(char, f.fontCss).advance);
    const size = Math.ceil(64 * em);
    const out = createCanvas(size, size);
    const ctx = out?.getContext('2d');
    if (!out || !ctx) return null;
    ctx.font = `${weight} 64px ${f.fontCss}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(char, size / 2, size / 2);
    soften(out, softness);
    const made = { canvas: out, em };
    if (this.hits.size > 160) this.hits.clear();
    this.hits.set(key, made);
    return made;
  }
  clear(): void {
    this.hits.clear();
  }
}

/** Blurs a canvas in place by halving it `steps` times and growing it back. */
export function soften(canvas: HTMLCanvasElement, steps: number): void {
  const chain: HTMLCanvasElement[] = [canvas];
  for (let i = 0; i < steps; i++) {
    const from = chain[i];
    const to = createCanvas(Math.max(2, Math.ceil(from.width / 2)), Math.max(2, Math.ceil(from.height / 2)));
    const ctx = to?.getContext('2d');
    if (!to || !ctx) return;
    ctx.drawImage(from, 0, 0, to.width, to.height);
    chain.push(to);
  }
  for (let i = steps; i > 0; i--) {
    const ctx = chain[i - 1].getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, chain[i - 1].width, chain[i - 1].height);
    ctx.drawImage(chain[i], 0, 0, chain[i - 1].width, chain[i - 1].height);
  }
}

/** Fine grain that keeps large even surfaces from looking like flat fills. */
export function speckle(ctx: CanvasRenderingContext2D, w: number, h: number, count: number, light: string, dark: string, seed = 1): void {
  for (let i = 0; i < count; i++) {
    const s = 0.5 + hash01(i, seed, 3) * 1.1;
    ctx.fillStyle = i % 2 ? light : dark;
    ctx.fillRect(hash01(i, seed, 1) * w, hash01(i, seed, 2) * h, s, s);
  }
}

/** Fades a passage in and out: 0 before `from`, 1 after `to`. */
export const between = (from: number, to: number, x: number) => smoothstep(from, to, x);
