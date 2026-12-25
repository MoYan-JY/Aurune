// SPDX-License-Identifier: GPL-3.0-only

/** 复古彩轨 (`retro_trails`). Words sweep in on arcs and pull a rainbow of five flat colours behind them. */

import { createSeededRng } from '../../core/layoutPacker';
import { clamp01, inOut, smooth, toWords } from './movableType';
import { atLeast, css, hsl, hue, mix, type Rgb } from './typeColor';
import { emWidth, heroOf, rowWidth, singing, toRows, toSpots, type Slab, type Spot } from './typeSetting';
import { createTypeStage, type LineView, type TypeFrame, type TypeStyle } from './typeStage';

type Bend = 'arch' | 'bowl' | 'wave' | 'slant';
const BENDS: readonly Bend[] = ['arch', 'slant', 'bowl', 'wave'];

interface Flight {
  spots: Spot[];
  at: number;
  /** Where the word comes from, relative to its place, and how far the arc bulges */
  dx: number;
  dy: number;
  bulge: number;
}
interface Disco {
  words: Flight[];
  ground: number;
  seed: number;
}

const GROUNDS: readonly Rgb[] = [[64, 30, 34], [22, 62, 66], [84, 40, 22], [48, 34, 72]];
const bands = (accent: Rgb): Rgb[] => {
  const [h] = hue(accent);
  return [[206, 62, 44], [236, 118, 40], [246, 178, 58], [66, 158, 140], mix([54, 104, 136], hsl(h, 0.6, 0.45), 0.35)];
};
const CREAM: Rgb = [255, 241, 212];

function ground(f: Pick<TypeFrame<Disco>, 'pen' | 't' | 'accent' | 'bass' | 'transparent'>, a: number, b: number, k: number): void {
  if (f.transparent) return;
  const { ctx, w, h } = f.pen;
  const base = mix(GROUNDS[a % 4], GROUNDS[b % 4], k);
  ctx.globalAlpha = 1;
  ctx.fillStyle = css(base);
  ctx.fillRect(0, 0, w, h);
  // Broad rainbow bends that wander across the wall, kept close to the ground colour
  const tones = bands(f.accent);
  const wide = Math.min(w, h) * 0.075;
  for (let n = 0; n < 2; n++) {
    const s = n ? -1 : 1;
    const cx = w * (n ? 0.97 : 0.02) + Math.sin(f.t * 0.16 + n * 2) * w * 0.05;
    const cy = h * (n ? 0.02 : 1.02) + Math.cos(f.t * 0.13 + n) * h * 0.06;
    // Full discs, the widest first: no seams between the colours, no cut ends
    for (let i = tones.length; i >= 0; i--) {
      const r = Math.min(w, h) * (0.3 + 0.025 * Math.sin(f.t * 0.5 * s + n)) + i * wide * (1 + 0.06 * Math.sin(f.t * 0.7 + i * 0.6)) + f.bass * wide * 0.12 * i;
      ctx.fillStyle = i ? css(mix(base, tones[i - 1], 0.42)) : css(base);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** Where a word is on its way in; `k` runs 0..1. */
export function flightOffset(fl: { dx: number; dy: number; bulge: number }, k: number): [number, number] {
  const left = 1 - k;
  const len = Math.hypot(fl.dx, fl.dy) || 1;
  const b = Math.sin(Math.PI * k) * fl.bulge;
  return [fl.dx * left - (fl.dy / len) * b, fl.dy * left + (fl.dx / len) * b];
}

const DUR = 0.85;
const ease = (a: number) => 1 - Math.pow(1 - clamp01(a / DUR), 3);

function drawWords(f: Pick<TypeFrame<Disco>, 'pen' | 't' | 'accent' | 'tuning'>, view: LineView<Disco>, leave: number): void {
  const { pen, t } = f;
  const { ctx, w, u } = pen;
  const tones = bands(f.accent);
  const [h0] = hue(f.accent);
  const hot = css(atLeast(hsl(h0, 0.98, 0.7), 0.52));
  const amount = 0.55 + 0.45 * f.tuning.intensity;
  const inks = tones.map((c) => css(c));
  view.scene.words.forEach((fl, wi) => {
    const a = t - fl.at + 0.32;
    if (a <= 0) return;
    const out = inOut(clamp01((leave - wi * 0.03) / 0.82));
    const place = (age: number, gone: number): [number, number] => {
      const [x, y] = flightOffset(fl, ease(age));
      return [x + (wi % 2 ? -1 : 1) * gone * gone * w * 1.35, y - Math.sin(gone * Math.PI * 0.5) * 120 * u * (wi % 2 ? -1 : 1)];
    };
    const [x, y] = place(a, out);
    for (const g of fl.spots) {
      const on = singing(g, t, 0.1, 0.6);
      const z = 1 + 0.17 * on * amount;
      const bob = Math.sin(t * 1.3 + g.order * 0.45) * 0.022 * g.size;
      // Five colours follow, each a little later: a ribbon in flight, a layered edge at rest
      for (let i = tones.length - 1; i >= 0; i--) {
        const lag = (i + 1) * 0.048;
        const [tx, ty] = leave > 0 ? place(a, inOut(clamp01((leave - wi * 0.03 - lag * 0.55) / 0.82))) : place(a - lag, 0);
        const stack = g.size * (0.026 + 0.034 * on * amount + 0.006 * Math.sin(t * 1.1 + wi)) * (i + 1);
        if (a < lag) continue;
        pen.glyph(g.char, g.x + tx - stack * 0.75, g.y + ty + stack + bob, g.size, { color: inks[i], under: true }, { rot: g.rot, sx: z, sy: z });
      }
      pen.glyph(g.char, g.x + x, g.y + y + bob, g.size, { color: css(CREAM) }, { rot: g.rot, sx: z, sy: z, alpha: clamp01(a / 0.05) });
      if (on > 0.02) pen.glyph(g.char, g.x + x, g.y + y + bob, g.size, { color: hot }, { rot: g.rot, sx: z, sy: z, alpha: on });
    }
  });
  ctx.globalAlpha = 1;
}

export const retroTrailsStyle: TypeStyle<Disco> = {
  weight: 900,
  early: 0.5,
  span: 0.62,
  compose(i) {
    const rand = createSeededRng(i.idx * 7079 + i.chars.length * 13 + 5);
    const words = toWords(i.chars);
    const hero = heroOf(words);
    const tall = i.h > i.w;
    const bend = BENDS[((i.idx % 4) + 4) % 4];
    const rows = words.length ? toRows(words, (k) => (k === hero ? 1.4 : words[k].weight === 0.25 ? 0.8 : 1), rowWidth(words, i.advance, i.w, i.h, 5), 0.34, i.advance) : [];
    const slabs: Slab[] = [];
    let y = 0;
    rows.forEach((row, r) => {
      const last = row[row.length - 1];
      const span = last.x + (emWidth(last.word, i.advance) * last.size) / 2;
      const big = Math.max(...row.map((p) => p.size));
      y += big * 0.6;
      for (const p of row) {
        p.x += -span / 2 + (bend === 'slant' ? (r - (rows.length - 1) / 2) * 0.8 : 0);
        p.y = y + (big - p.size) * 0.34;
        slabs.push(p);
      }
      y += big * 0.62 + 0.12;
    });
    const spots = toSpots(slabs, i.advance, rand, hero);
    // Bend the rows, then fit the bent shape
    const half = Math.max(1, ...spots.map((g) => Math.abs(g.x)));
    for (const g of spots) {
      const n = g.x / half;
      if (bend === 'slant') {
        g.y -= g.x * 0.14;
        g.rot -= 0.14;
      } else if (bend === 'wave') {
        g.y += Math.sin(n * Math.PI) * half * 0.1;
        g.rot += Math.atan(Math.cos(n * Math.PI) * Math.PI * 0.1);
      } else {
        const s = bend === 'arch' ? 1 : -1;
        g.y += s * n * n * half * 0.2;
        g.rot += Math.atan(s * n * 0.4);
      }
    }
    let [l, r2, t0, b0] = [1e9, -1e9, 1e9, -1e9];
    for (const g of spots) {
      l = Math.min(l, g.x - g.size * 0.6);
      r2 = Math.max(r2, g.x + g.size * 0.6);
      t0 = Math.min(t0, g.y - g.size * 0.6);
      b0 = Math.max(b0, g.y + g.size * 0.6);
    }
    const k = Math.min((i.w * 0.82) / Math.max(1, r2 - l), (i.h * (tall ? 0.6 : 0.68)) / Math.max(1, b0 - t0), i.h * (tall ? 0.12 : 0.24) * i.scale);
    for (const g of spots) {
      g.x = i.w / 2 + (g.x - (l + r2) / 2) * k;
      g.y = i.h / 2 + (g.y - (t0 + b0) / 2) * k;
      g.size *= k;
    }
    const flights = words.map((_, n): Flight => {
      const own = spots.filter((g) => g.word === n);
      // From where nothing has been set yet: the right, below, or above for the first row
      const from = [0.1, 1.05, 0.45, 1.5][n % 4] + rand() * 0.25;
      const up = own[0].y < i.h * 0.42 && n % 3 === 2 ? -1 : 1;
      const reach = Math.max(i.w, i.h);
      return {
        spots: own,
        at: own[0].startSec,
        dx: Math.cos(from) * reach * 0.85 + i.w * 0.12,
        dy: up * Math.sin(from) * reach * 0.62,
        bulge: -up * i.h * (0.16 + rand() * 0.14),
      };
    });
    return { words: flights, ground: i.idx + 4, seed: rand() };
  },
  quiet: (f) => ground(f, 0, 0, 0),
  frame(f) {
    const { cur, prev, q, pen } = f;
    const { ctx, w, h } = pen;
    ground(f, prev ? prev.scene.ground : cur.scene.ground, cur.scene.ground, smooth(q));
    const view = (v: LineView<Disco>, leave: number) => {
      ctx.save();
      ctx.translate(w / 2, h / 2);
      const s = 1 + 0.045 * (1 - Math.exp(-(f.t - v.from) * 0.3));
      ctx.scale(s, s);
      ctx.rotate(0.014 * Math.sin(f.t * 0.45 + v.scene.seed * 9));
      ctx.translate(-w / 2, -h / 2);
      drawWords(f, v, leave);
      ctx.restore();
    };
    if (prev) view(prev, Math.max(0.001, q));
    view(cur, 0);
  },
};

export const RetroTrailsMode = createTypeStage(retroTrailsStyle, 'RetroTrailsMode');
