// SPDX-License-Identifier: GPL-3.0-only

/** 焦外夜语 (`bokeh_focus`). The words hang at different depths in a night full of lights; focus travels to the one sung. */

import { createSeededRng } from '../../core/layoutPacker';
import { clamp01, inOut, smooth, toWords } from './movableType';
import { css, hsl, hue, mix, type Rgb } from './typeColor';
import { emWidth, fitSlabs, heroOf, rowWidth, singing, toRows, toSpots, type Slab, type Spot } from './typeSetting';
import { createTypeStage, type LineView, type TypeFrame, type TypePen, type TypeStyle } from './typeStage';

interface Deep extends Spot {
  /** -1 near .. 1 far */
  z: number;
}
interface Night {
  spots: Deep[];
  focus: Array<{ at: number; z: number }>;
  seed: number;
}
/** A light beside the road: side and height at distance 1, place along the road 0..1 */
interface Lamp {
  x: number;
  y: number;
  at: number;
  r: number;
  tone: number;
  seed: number;
}

const LAMPS: Lamp[] = (() => {
  const rand = createSeededRng(90417);
  return Array.from({ length: 44 }, (_, i) => {
    const high = i % 3 !== 2;
    return { x: (i % 2 ? 1 : -1) * (0.3 + rand() * 0.55), y: high ? -0.1 - rand() * 0.34 : 0.12 + rand() * 0.16, at: (i + rand() * 0.6) / 44, r: high ? 1 : 0.7, tone: high ? [0, 4, 2, 0, 3][Math.floor(rand() * 5)] : [1, 1, 4][Math.floor(rand() * 3)], seed: rand() };
  });
})();
const FAR = 4.6;
const NEAR = 0.42;

const tonesOf = (accent: Rgb): Rgb[] => {
  const [h] = hue(accent);
  return [[255, 160, 66], [255, 74, 62], hsl(h, 0.9, 0.6), [54, 184, 214], [255, 206, 132]];
};

/** Kept per canvas, and gone with it */
const lampPics = new WeakMap<TypePen, { key: string; pics: HTMLCanvasElement[] }>();
/** Lamps out of focus, one per colour: an even disc with a brighter rim. */
function discs(pen: TypePen, tones: Rgb[]): HTMLCanvasElement[] {
  const key = tones.map((c) => css(c)).join('|');
  const known = lampPics.get(pen);
  if (known?.key === key) return known.pics;
  const pics = tones.map((c) => {
    const d = document.createElement('canvas');
    d.width = d.height = 160;
    const g = d.getContext('2d');
    if (g) {
      const p = g.createRadialGradient(80, 80, 0, 80, 80, 78);
      p.addColorStop(0, css(c, 0.6));
      p.addColorStop(0.84, css(c, 0.68));
      p.addColorStop(0.93, css(mix(c, [255, 255, 255], 0.2), 0.86));
      p.addColorStop(1, css(c, 0));
      g.fillStyle = p;
      g.fillRect(0, 0, 160, 160);
    }
    return d;
  });
  lampPics.set(pen, { key, pics });
  return pics;
}
function focusAt(n: Night, t: number): number {
  const f = n.focus;
  if (!f.length) return 0;
  let z = f[0].z;
  for (let i = 1; i < f.length; i++) z += (f[i].z - f[i - 1].z) * inOut((t - f[i].at + 0.3) / 0.42);
  return z;
}

function night(f: Pick<TypeFrame<Night>, 'pen' | 't' | 'accent' | 'bass' | 'transparent' | 'low' | 'tuning'>, focus: number, camX: number): void {
  if (f.transparent) return;
  const { ctx, w, h, u } = f.pen;
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#070b18');
  g.addColorStop(0.55, '#10203a');
  g.addColorStop(0.78, '#2a2438');
  g.addColorStop(1, '#0b0d18');
  ctx.globalAlpha = 1;
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const pics = discs(f.pen, tonesOf(f.accent));
  // The road runs toward us: lights leave the far point, grow and slip past on both sides
  const vx = w * 0.5 - camX * 0.25;
  const vy = h * 0.54;
  const glow = ctx.createRadialGradient(vx, vy, 0, vx, vy, Math.max(w, h) * 0.42);
  glow.addColorStop(0, css(tonesOf(f.accent)[2], 0.2 + 0.08 * f.bass));
  glow.addColorStop(1, css(tonesOf(f.accent)[2], 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'lighter';
  const sharp = 1 / (1.5 + focus * 0.7);
  const ordered = LAMPS.map((l, i) => ({ l, i, z: NEAR + (FAR - NEAR) * (1 - ((l.at + f.t * 0.021) % 1)) })).sort((p, q) => q.z - p.z);
  for (const { l, i, z } of ordered) {
    if (f.low && i % 2) continue;
    const px = vx + (l.x / z) * w * 0.95 - (camX * 0.2) / z;
    const py = vy + (l.y / z) * h * 1.05;
    const r = (3.5 / z + 92 * Math.abs(1 / z - sharp) * 0.62) * l.r * u * (1 + 0.08 * f.bass) + 2 * u;
    if (px < -r || px > w + r || py < -r || py > h + r) continue;
    const blink = 0.8 + 0.2 * Math.sin(f.t * (0.5 + l.seed) + l.seed * 20);
    const born = smooth((FAR - z) / 0.7);
    ctx.globalAlpha = Math.min(0.9, blink * born * (0.6 + 0.4 * f.tuning.glow) * Math.min(1, 0.46 + (24 * u) / r));
    ctx.drawImage(pics[l.tone], px - r, py - r, r * 2, r * 2);
    // The road is wet: every lamp stands in it again, drawn out and unsteady
    if (l.y < 0 && !f.low) {
      const ry = vy + (0.3 / z) * h * 1.05 + (vy - py) * 0.45;
      const sway = Math.sin(f.t * 1.6 + l.seed * 30) * r * 0.12;
      ctx.globalAlpha *= 0.3;
      ctx.drawImage(pics[l.tone], px - r * 0.8 + sway, ry - r * 1.9, r * 1.6, r * 5);
    }
  }
  ctx.globalCompositeOperation = 'source-over';
  // The middle is kept dark enough to read on
  const v = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.6);
  v.addColorStop(0, 'rgba(6, 10, 22, 0.24)');
  v.addColorStop(0.7, 'rgba(6, 10, 22, 0.16)');
  v.addColorStop(1, 'rgba(4, 6, 14, 0.6)');
  ctx.globalAlpha = 1;
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, w, h);
}

const cam = (n: Night, t: number, w: number): number => {
  let x = 0;
  let sum = 1e-6;
  for (const g of n.spots) {
    const k = Math.exp(-Math.pow((t - g.startSec) / 0.9, 2)) + 1e-5;
    x += (g.x - w / 2) * k;
    sum += k;
  }
  return (x / sum) * 0.16 + Math.sin(t * 0.21 + n.seed * 9) * w * 0.012;
};

function words(f: Pick<TypeFrame<Night>, 'pen' | 't' | 'accent' | 'tuning'>, view: LineView<Night>, leave: number, enter: number): void {
  const { pen, t } = f;
  const { w, h, u } = pen;
  const n = view.scene;
  const focus = focusAt(n, t);
  const camX = cam(n, t, w);
  const [h0] = hue(f.accent);
  const lit = css(hsl(h0, 0.95, 0.8));
  const warm = css(hsl(h0, 0.9, 0.62));
  const amount = 0.55 + 0.45 * f.tuning.intensity;
  const last = n.spots.length ? n.spots[n.spots.length - 1].endSec : 0;
  const rest = smooth((t - last - 0.1) / 0.8);
  for (const g of [...n.spots].sort((a, b) => b.z - a.z)) {
    const on = singing(g, t, 0.16, 0.7);
    const done = smooth((t - g.startSec + 0.16) / 0.3);
    // Before its turn a word is only a blur of light; afterwards it stays nearly sharp
    const wait = 1 - done;
    const off = Math.abs(g.z - focus);
    const soft = clamp01(Math.max(wait * 0.98, Math.min(0.16, off * 0.16) * (1 - on) * (1 - rest)) * Math.min(1.3, 0.4 + 0.6 * f.tuning.blur) + leave * 1.4 + enter);
    const depth = 1 / (1 + g.z * 0.16);
    const roam = Math.sin(t * 0.55 + g.seed * 6.3) * 5 * u + wait * Math.sin(g.seed * 40) * 46 * u;
    const x = w / 2 + (g.x - w / 2) * depth * (1 + leave * 0.35) - camX * depth * (1 - g.z * 0.45) + roam;
    const y = h / 2 + (g.y - h / 2) * depth * (1 + leave * 0.35) + Math.cos(t * 0.45 + g.seed * 8) * 5 * u + wait * Math.cos(g.seed * 50) * 30 * u;
    const z = depth * (1 + 0.2 * on * amount + 0.55 * leave + wait * 0.35);
    const seen = (0.24 + 0.76 * done) * (1 - smooth((leave - 0.35) / 0.65)) * (1 - enter * 0.7);
    const rot = g.rot + 0.03 * Math.sin(t * 0.4 + g.seed * 12);
    // Dark behind the letters, so that no lamp swallows them
    pen.glyph(g.char, x, y, g.size * 1.1, { color: '#04060c', soft: 2 }, { rot, sx: z, sy: z, alpha: seen * done * (1 - soft) * 0.75 });
    if (on > 0.02) pen.glyph(g.char, x, y, g.size * 1.12, { color: warm, soft: 2 }, { rot, sx: z, sy: z, alpha: seen * on * 0.8 * f.tuning.glow });
    if (soft < 0.98) {
      const a = seen * Math.pow(1 - soft, 1.2);
      pen.glyph(g.char, x, y, g.size, { color: '#f6f3ec' }, { rot, sx: z, sy: z, alpha: a });
      if (on > 0.02) pen.glyph(g.char, x, y, g.size, { color: lit }, { rot, sx: z, sy: z, alpha: a * on });
    }
    if (soft > 0.02) {
      pen.glyph(g.char, x, y, g.size * (1 + 0.1 * soft), { color: wait > 0.5 ? warm : '#f6f3ec', soft: soft > 0.8 ? 2 : 1 }, { rot, sx: z, sy: z, alpha: seen * Math.min(1, soft * 1.5) * 0.85 });
    }
  }
}

export const bokehFocusStyle: TypeStyle<Night> = {
  weight: 600,
  early: 0.45,
  span: 0.85,
  compose(i) {
    const rand = createSeededRng(i.idx * 2963 + i.chars.length * 53 + 11);
    const list = toWords(i.chars);
    const hero = heroOf(list);
    const tall = i.h > i.w;
    const sizes = list.map((wd, k) => (k === hero ? 1.75 : wd.weight === 0.25 ? 0.62 : 0.78 + rand() * 0.5));
    const rows = list.length ? toRows(list, (k) => sizes[k], rowWidth(list, i.advance, i.w, i.h, 5.4), 0.42, i.advance) : [];
    const slabs: Slab[] = [];
    let y = 0;
    const lean = [-0.9, 0.7, 0, 1.1][((i.idx % 4) + 4) % 4];
    rows.forEach((row, r) => {
      const lastSlab = row[row.length - 1];
      const span = lastSlab.x + (emWidth(lastSlab.word, i.advance) * lastSlab.size) / 2;
      const big = Math.max(...row.map((p) => p.size));
      y += big * 0.6;
      for (const p of row) {
        p.x += -span / 2 + (r - (rows.length - 1) / 2) * lean;
        p.y = y + (big - p.size) * (rand() < 0.5 ? 0.32 : -0.32);
        p.rot = (rand() - 0.5) * 0.07;
        slabs.push(p);
      }
      y += big * 0.6 + 0.14;
    });
    fitSlabs(slabs, { cx: i.w * 0.5, cy: i.h * 0.49, w: i.w * (tall ? 0.7 : 0.7), h: i.h * (tall ? 0.5 : 0.62) }, i.h * (tall ? 0.1 : 0.17) * i.scale, i.advance);
    const depths = list.map((_, k) => (k === hero ? -0.75 : (k % 2 ? 0.75 : -0.2) + (rand() - 0.5) * 0.5));
    const spots = toSpots(slabs, i.advance, rand, hero, 0.05).map((g): Deep => ({ ...g, z: depths[g.word] }));
    const focus = list.map((wd, k) => ({ at: wd.chars[0].startSec, z: depths[k] }));
    return { spots, focus, seed: rand() };
  },
  quiet: (f) => night(f, 0.4, 0),
  frame(f) {
    const { cur, prev, q, pen } = f;
    const e = inOut(q);
    const a = prev ? focusAt(prev.scene, f.t) : 0;
    const b = focusAt(cur.scene, f.t);
    const ca = prev ? cam(prev.scene, f.t, pen.w) : 0;
    const cb = cam(cur.scene, f.t, pen.w);
    night(f, prev ? a + (b - a) * e + Math.sin(Math.PI * q) * 1.1 : b, prev ? ca + (cb - ca) * e : cb);
    if (prev) words(f, prev, Math.max(0.001, q), 0);
    words(f, cur, 0, prev ? 1 - smooth(q * 1.3) : 0);
  },
};

export const BokehFocusMode = createTypeStage(bokehFocusStyle, 'BokehFocusMode');
