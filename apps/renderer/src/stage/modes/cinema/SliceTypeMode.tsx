// SPDX-License-Identifier: GPL-3.0-only

/** 切片合字 (`slice_type`). Giant letters are cut into slabs which slide in from both sides and lock together. */

import { createSeededRng } from '../../core/layoutPacker';
import { clamp01, expoOut, inOut, toWords, type Word } from './movableType';
import { contrast, css, hsl, hue, mix, type Rgb } from './typeColor';
import { emWidth, singing, type Spot } from './typeSetting';
import { createTypeStage, type LineView, type TypeFrame, type TypeStyle } from './typeStage';

interface Piece {
  /** All characters of the word */
  spots: Spot[];
  x: number;
  y: number;
  w: number;
  h: number;
  at: number;
  /** Cut lines run across (false) or down (true) */
  down: boolean;
  /** Edges of the slices, 0..1 */
  cuts: number[];
  lean: number;
  /** On the coloured half */
  turned: boolean;
}
interface Sheet {
  pieces: Piece[];
  /** Line that parts the two colours: a point and an angle */
  split: { x: number; y: number; a: number };
  pair: number;
  seed: number;
  tilt: number;
}

const pairs = (accent: Rgb): ReadonlyArray<readonly [Rgb, Rgb]> => {
  const [h] = hue(accent);
  const own = hsl(h, 0.82, 0.5);
  const dark: Rgb = [16, 16, 20];
  const light: Rgb = [244, 241, 234];
  return [
    [light, [226, 44, 40]],
    [dark, contrast(own, dark) > 4 ? own : hsl(h, 0.9, 0.68)],
    [[24, 60, 214], [250, 220, 70]],
    [light, dark],
    [[14, 92, 76], [255, 190, 176]],
  ];
};

function sheet(f: Pick<TypeFrame<Sheet>, 'pen' | 't' | 'transparent' | 'bass'>, s: Sheet, a: Rgb, b: Rgb): void {
  if (f.transparent) return;
  const { ctx, w, h } = f.pen;
  const L = Math.hypot(w, h);
  ctx.globalAlpha = 1;
  ctx.fillStyle = css(a);
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  half(ctx, s, w, h, f.t);
  ctx.fillStyle = css(b);
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
  // Thin cuts of the other colour keep passing through both halves
  for (let i = 0; i < 5; i++) {
    const k = (f.t * (0.028 + i * 0.006) + i * 0.23 + s.seed) % 1;
    const off = (k - 0.5) * L * 1.1;
    const x = w / 2 - Math.sin(s.split.a) * off;
    const y = h / 2 + Math.cos(s.split.a) * off;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(s.split.a);
    ctx.globalAlpha = 0.11 * Math.sin(Math.PI * k);
    ctx.fillStyle = css(mix(a, b, 0.5));
    const th = h * (0.012 + 0.03 * ((i * 0.37 + s.seed) % 1)) * (1 + 0.5 * f.bass);
    ctx.fillRect(-L, -th / 2, L * 2, th);
    ctx.restore();
  }
}

function half(ctx: CanvasRenderingContext2D, s: Sheet, w: number, h: number, t: number): void {
  const L = Math.hypot(w, h) * 1.5;
  const c = Math.cos(s.split.a);
  const n = Math.sin(s.split.a);
  const go = Math.sin(t * 0.22 + s.seed * 6) * h * 0.018;
  const x = s.split.x - n * go;
  const y = s.split.y + c * go;
  ctx.beginPath();
  ctx.moveTo(x - c * L, y - n * L);
  ctx.lineTo(x + c * L, y + n * L);
  ctx.lineTo(x + c * L - n * L, y + n * L + c * L);
  ctx.lineTo(x - c * L - n * L, y - n * L + c * L);
  ctx.clip();
}

function letters(f: Pick<TypeFrame<Sheet>, 'pen' | 't' | 'tuning' | 'bass'>, s: Sheet, ink: string, hot: string, leave: number, order: number, shade: boolean): void {
  const { pen, t } = f;
  const { ctx, w, h } = pen;
  const amount = 0.55 + 0.45 * f.tuning.intensity;
  s.pieces.forEach((p, pi) => {
    const a = t - p.at + 0.24;
    if (a <= 0) return;
    const end = p.spots[p.spots.length - 1].endSec;
    const on = singing({ char: '', startSec: p.at, endSec: end }, t, 0.05, 0.5);
    const n = p.cuts.length - 1;
    if (shade) for (const g of p.spots) pen.glyph(g.char, g.x, g.y, g.size * 1.05, { color: '#04060c', soft: 2 }, { alpha: 0.6 * clamp01((a - 0.25) / 0.4) * (1 - clamp01(leave * 3)) });
    const lx = p.x - p.w / 2;
    const ty = p.y - p.h / 2;
    for (let i = 0; i < n; i++) {
      const dir = (i + pi + order) % 2 ? 1 : -1;
      const e = expoOut((a - i * 0.045) / 0.62);
      const out = inOut(clamp01((leave - ((i + pi) % 5) * 0.05) / 0.75));
      // Never quite still: while the word is sung the slices shear, later they breathe
      const hold = dir * (0.02 * Math.sin(t * 0.9 + pi + i * 0.7) + 0.07 * on * Math.sin((t - p.at) * 5.2 + i)) * p.h * 0.5 * amount;
      // Slices from the free side fly; those from the side already set only appear inside their own window
      const run = Math.min(p.down ? h : w, (p.down ? p.w : p.h) * 2.4);
      const window = dir < 0 && e < 1;
      const off = dir * ((1 - e) * (window ? (p.down ? p.h : p.w) * 1.15 : run) + out * (p.down ? h : w) * 1.2) + hold * e;
      if (e <= 0 || out >= 1) continue;
      ctx.save();
      if (window) {
        ctx.beginPath();
        ctx.rect(lx - p.h * (p.down ? 1 : 0.06), ty - p.w * (p.down ? 0.06 : 1), p.w + p.h * 2, p.h + p.w * 2);
        ctx.clip();
      }
      ctx.translate(p.down ? 0 : off, p.down ? off : 0);
      ctx.beginPath();
      const c0 = p.cuts[i];
      const c1 = p.cuts[i + 1];
      const lean = p.lean;
      const big = Math.max(p.w, p.h);
      if (p.down) {
        const x0 = i === 0 ? lx - big : lx + c0 * p.w;
        const x1 = i === n - 1 ? lx + p.w + big : lx + c1 * p.w + 0.6;
        ctx.moveTo(x0 - lean * p.h, ty - big);
        ctx.lineTo(x1 - lean * p.h, ty - big);
        ctx.lineTo(x1 + lean * p.h, ty + p.h + big);
        ctx.lineTo(x0 + lean * p.h, ty + p.h + big);
      } else {
        const y0 = i === 0 ? ty - big : ty + c0 * p.h;
        const y1 = i === n - 1 ? ty + p.h + big : ty + c1 * p.h + 0.6;
        const d = lean * p.h;
        ctx.moveTo(lx - big, y0 - (i === 0 ? 0 : d));
        ctx.lineTo(lx + p.w + big, y0 + (i === 0 ? 0 : d));
        ctx.lineTo(lx + p.w + big, y1 + (i === n - 1 ? 0 : d));
        ctx.lineTo(lx - big, y1 - (i === n - 1 ? 0 : d));
      }
      ctx.clip();
      for (const g of p.spots) {
        const k = singing(g, t, 0.08, 0.5);
        const z = 1 + 0.09 * k * amount;
        const seen = window ? 1 : Math.min(1, e * 3);
        pen.glyph(g.char, g.x, g.y, g.size, { color: ink }, { sx: z, sy: z, alpha: seen });
        if (k > 0.02) pen.glyph(g.char, g.x, g.y, g.size, { color: hot }, { sx: z, sy: z, alpha: k * seen });
      }
      ctx.restore();
    }
  });
}

function draw(f: TypeFrame<Sheet>, view: LineView<Sheet>, leave: number): void {
  const { ctx, w, h } = f.pen;
  const s = view.scene;
  const all = pairs(f.accent);
  const [a, b] = f.transparent ? ([[20, 20, 24], [248, 246, 240]] as const) : all[s.pair % all.length];
  sheet(f, s, a, b);
  const [h0] = hue(f.accent);
  // The sung word takes a colour that stands off its own ground
  const pop = (g: Rgb, own: Rgb): string => {
    const choice: Rgb[] = [hsl(h0, 0.98, 0.62), hsl(h0, 0.95, 0.42), [255, 255, 255], [14, 14, 18], [232, 40, 48], [30, 70, 220]];
    const apart = (x: Rgb, y: Rgb) => Math.abs(x[0] - y[0]) + Math.abs(x[1] - y[1]) + Math.abs(x[2] - y[2]);
    return css(choice.reduce((best, c) => {
      const worth = (c0: Rgb) => (contrast(c0, g) >= 3 ? 1000 : contrast(c0, g) * 100) + Math.min(330, apart(c0, own)) - 60 * choice.indexOf(c0);
      return worth(c) > worth(best) ? c : best;
    }));
  };
  const body = (ink: string, hot: string) => {
    ctx.save();
    ctx.translate(w / 2, h / 2);
    const z = 1 + 0.05 * (1 - Math.exp(-(f.t - view.from) * 0.3)) + 0.01 * f.bass;
    ctx.scale(z, z);
    ctx.rotate(s.tilt);
    ctx.translate(-w / 2, -h / 2);
    letters(f, s, ink, hot, leave, view.idx & 1, f.transparent);
    ctx.restore();
  };
  if (f.transparent) {
    body(css(b), pop([20, 20, 24], b));
    return;
  }
  body(css(b), pop(a, b));
  ctx.save();
  half(ctx, s, w, h, f.t);
  ctx.fillStyle = css(b);
  ctx.globalAlpha = 1;
  ctx.fillRect(0, 0, w, h);
  body(css(a), pop(b, a));
  ctx.restore();
}

export const sliceTypeStyle: TypeStyle<Sheet> = {
  weight: 900,
  early: 0.26,
  span: 0.62,
  compose(i) {
    const rand = createSeededRng(i.idx * 8017 + i.chars.length * 7 + 9);
    const words = toWords(i.chars);
    const tall = i.h > i.w;
    const plan = (((i.idx * 2) % 3) + 3) % 3;
    const total = words.reduce((s, wd) => s + emWidth(wd, i.advance), 0);
    const upright = plan === 1 && !tall && total <= 14 && words.every((wd) => !wd.latin);
    const pieces: Piece[] = [];
    let order = 0;
    const put = (wd: Word, idx: number, x: number, y: number, size: number, down: boolean) => {
      const spots: Spot[] = [];
      const len = down ? wd.chars.length * size : emWidth(wd, i.advance) * size;
      let at = 0;
      wd.chars.forEach((c, n) => {
        const step = down ? size : (wd.latin ? i.advance(c.char) : 1) * size;
        spots.push({ ...c, x: down ? x : x - len / 2 + at + step / 2, y: down ? y - len / 2 + at + step / 2 : y, size, rot: 0, word: idx, at: n, of: wd.chars.length, order: order++, seed: rand(), hero: false });
        at += step;
      });
      const n = size > i.h * 0.24 ? 4 : 3;
      const cuts = [0];
      for (let k = 1; k < n; k++) cuts.push(k / n + (rand() - 0.5) * 0.12);
      cuts.push(1);
      pieces.push({ spots, x, y, w: down ? size : len, h: down ? len : size, at: wd.chars[0].startSec, down, cuts, lean: (rand() - 0.5) * (down ? 0.05 : 0.16), turned: false });
    };
    if (words.length) {
      const bw = i.w * 0.84;
      const bh = i.h * (tall ? 0.62 : 0.76);
      const groups: number[][] = [[]];
      // Rows (or columns) of similar length: each is then blown up to fill the measure
      const want = upright ? Math.max(1, Math.round(Math.sqrt((total * bw) / bh))) : Math.max(1, Math.min(5, Math.round(Math.sqrt((total * bh) / bw) * (tall ? 1.05 : 1.12))));
      let len = 0;
      words.forEach((wd, k) => {
        const e = emWidth(wd, i.advance);
        if (len > 0 && len + e * 0.5 > total / want && groups.length < want) {
          groups.push([]);
          len = 0;
        }
        groups[groups.length - 1].push(k);
        len += e;
      });
      const gap = 0.16;
      const lens = groups.map((g) => g.reduce((s, k) => s + emWidth(words[k], i.advance) + (words[k].latin ? gap * 1.7 : gap), -gap));
      const across = upright ? bh : bw;
      const along = upright ? bw : bh;
      const cap = (upright ? 0.86 : tall ? 0.24 : 0.5) * i.h;
      let sizes = lens.map((l) => Math.min(across / l, cap));
      const lead = 1.06;
      const sum = sizes.reduce((s, v) => s + v * lead, 0);
      if (sum > along) sizes = sizes.map((v) => (v * along) / sum);
      sizes = sizes.map((v) => v * Math.min(1.05, i.scale));
      const used = sizes.reduce((s, v) => s + v * lead, 0);
      let at = -used / 2;
      groups.forEach((g, r) => {
        const size = sizes[r];
        const slack = Math.max(0, across - lens[r] * size);
        const side = plan === 2 ? (r % 2 ? 0.5 : -0.5) : r % 2 ? 0.3 : -0.3;
        let m = -(lens[r] * size) / 2 + slack * side;
        const mid = at + (size * lead) / 2;
        for (const k of g) {
          const l = emWidth(words[k], i.advance) * size;
          if (upright) put(words[k], k, i.w / 2 - mid, i.h / 2 + m + l / 2, size, true);
          else put(words[k], k, i.w / 2 + m + l / 2, i.h / 2 + mid, size, false);
          m += l + size * (words[k].latin ? gap * 1.7 : gap);
        }
        at += size * lead;
      });
    }
    const a = [0.02 + rand() * 0.1, Math.PI / 2 - 0.16 - rand() * 0.2, -0.5 - rand() * 0.25][plan];
    return {
      pieces,
      split: { x: i.w * (0.42 + rand() * 0.18), y: i.h * (0.46 + rand() * 0.1), a },
      pair: i.idx + 5,
      seed: rand(),
      tilt: plan === 2 ? -0.05 : 0,
    };
  },
  quiet(f) {
    const all = pairs(f.accent);
    sheet(f, { pieces: [], split: { x: f.pen.w * 0.5, y: f.pen.h * 0.5, a: -0.5 }, pair: 0, seed: 0.3, tilt: 0 }, all[1][0], mix(all[1][0], all[1][1], 0.4));
  },
  frame(f) {
    const { cur, prev, q, pen } = f;
    const { ctx, w, h } = pen;
    if (!prev) {
      draw(f, cur, 0);
      return;
    }
    draw(f, prev, f.transparent ? Math.max(0.001, q) : 0);
    if (f.transparent) {
      draw(f, cur, 0);
      return;
    }
    // The picture itself is cut: strips of the next sheet slide over it
    const n = 6;
    for (let i = 0; i < n; i++) {
      const e = inOut(clamp01((q - i * 0.05) / 0.72));
      if (e <= 0) continue;
      const dir = i % 2 ? 1 : -1;
      ctx.save();
      ctx.beginPath();
      ctx.rect(dir * (1 - e) * w, (h * i) / n - 0.5, w, h / n + 1);
      ctx.clip();
      ctx.translate(dir * (1 - e) * w, 0);
      draw(f, cur, 0);
      ctx.restore();
    }
  },
};

export const SliceTypeMode = createTypeStage(sliceTypeStyle, 'SliceTypeMode');
