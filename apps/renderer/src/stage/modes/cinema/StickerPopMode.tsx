// SPDX-License-Identifier: GPL-3.0-only

/** 贴纸乐园 (`sticker_pop`). Words are die-cut stickers that get slapped on, overlap, wobble and finally fly off. */

import { createSeededRng } from '../../core/layoutPacker';
import { clamp01, expoOut, smooth, spring, toWords } from './movableType';
import { atMost, css, hsl, hue, mix, type Rgb } from './typeColor';
import { boundsOf, emWidth, fitSlabs, heroOf, rowWidth, singing, toRows, toSpots, type Slab, type Spot } from './typeSetting';
import { createTypeStage, type LineView, type TypeFrame, type TypePen, type TypeStyle } from './typeStage';

type Shape = 'letters' | 'pill' | 'tag' | 'burst';
type Charm = 'star' | 'heart' | 'flower' | 'spark' | 'smile';
const CHARMS: readonly Charm[] = ['star', 'heart', 'flower', 'spark', 'smile'];

interface Sticker {
  slab: Slab;
  len: number;
  shape: Shape;
  tone: number;
  at: number;
  end: number;
  spots: Spot[];
  seed: number;
}
interface StickerLine {
  stickers: Sticker[];
  charms: Array<{ x: number; y: number; r: number; kind: Charm; tone: number; at: number; seed: number }>;
  ground: number;
}

/** Yellow and the like are no colour for bare letters on white */
const BARE = 0.22;
const TONES = (accent: Rgb): Rgb[] => {
  const [h] = hue(accent);
  return [hsl(h, 0.92, 0.6), hsl(342, 0.92, 0.66), hsl(46, 0.98, 0.6), hsl(158, 0.62, 0.52), hsl(210, 0.9, 0.62), hsl(268, 0.72, 0.68)];
};
const GROUNDS: ReadonlyArray<readonly [Rgb, Rgb]> = [
  [[255, 214, 226], [255, 235, 240]],
  [[196, 232, 255], [226, 244, 255]],
  [[255, 232, 168], [255, 244, 208]],
  [[205, 240, 220], [230, 249, 238]],
  [[224, 214, 255], [240, 234, 255]],
];
const INK: Rgb = [38, 30, 58];

function shapePath(kind: Shape | Charm, w: number, h: number, seed: number): Path2D {
  const p = new Path2D();
  if (kind === 'pill') p.roundRect(-w / 2, -h / 2, w, h, h / 2);
  else if (kind === 'tag') p.roundRect(-w / 2, -h / 2, w, h, h * 0.16);
  else if (kind === 'star' || kind === 'spark' || kind === 'burst') {
    const n = kind === 'star' ? 5 : kind === 'spark' ? 4 : 14;
    const deep = kind === 'star' ? 0.5 : kind === 'spark' ? 0.32 : 0.86;
    for (let i = 0; i < n * 2; i++) {
      const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2 + (kind === 'burst' ? seed : 0);
      const r = i % 2 ? deep : 1;
      p.lineTo(Math.cos(a) * r * (w / 2), Math.sin(a) * r * (h / 2));
    }
    p.closePath();
  } else if (kind === 'heart') {
    p.moveTo(0, h * 0.42);
    p.bezierCurveTo(-w * 0.72, -h * 0.02, -w * 0.4, -h * 0.62, 0, -h * 0.2);
    p.bezierCurveTo(w * 0.4, -h * 0.62, w * 0.72, -h * 0.02, 0, h * 0.42);
  } else if (kind === 'flower') {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
      p.moveTo(Math.cos(a) * w * 0.27 + w * 0.23, Math.sin(a) * h * 0.27);
      p.arc(Math.cos(a) * w * 0.27, Math.sin(a) * h * 0.27, w * 0.23, 0, Math.PI * 2);
    }
  } else p.arc(0, 0, w / 2, 0, Math.PI * 2);
  return p;
}

function ground(f: Pick<TypeFrame<StickerLine>, 'pen' | 't' | 'bass' | 'transparent' | 'low'>, tone: number): void {
  if (f.transparent) return;
  const { ctx, w, h, u } = f.pen;
  const [a, b] = GROUNDS[tone % GROUNDS.length];
  ctx.globalAlpha = 1;
  ctx.fillStyle = css(a);
  ctx.fillRect(0, 0, w, h);
  // A sheet of dots; a swell runs through their sizes
  const step = (f.low ? 74 : 56) * u;
  ctx.fillStyle = css(b);
  ctx.beginPath();
  const shift = (f.t * 11 * u) % step;
  for (let j = -1; j * step < h + step; j++)
    for (let i = -1; i * step < w + step * 2; i++) {
      const x = i * step + (j % 2 ? step / 2 : 0) - shift;
      const y = j * step - shift * 0.5;
      const s = Math.sin(x / (190 * u) + y / (260 * u) - f.t * 1.25);
      const r = step * (0.15 + 0.15 * s + 0.05 * f.bass);
      if (r < 0.6) continue;
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
  ctx.fill();
}

function drawCharm(pen: TypePen, c: StickerLine['charms'][number], t: number, tones: Rgb[], fall: number): void {
  const a = t - c.at;
  if (a <= 0) return;
  const { ctx } = pen;
  const s = spring(a, 15, 0.45) * (1 + 0.05 * Math.sin(t * 2.2 + c.seed * 9));
  ctx.save();
  ctx.translate(c.x + fall * (c.seed - 0.5) * 300 * pen.u, c.y + fall * fall * pen.h * 1.2 - fall * 160 * pen.u);
  ctx.rotate((c.seed - 0.5) * 0.7 + 0.16 * Math.sin(t * 1.3 + c.seed * 7) + fall * 3 * (c.seed - 0.5));
  ctx.scale(s, s);
  const path = shapePath(c.kind, c.r * 2, c.r * 2, 0);
  ctx.lineJoin = 'round';
  ctx.globalAlpha = 0.16;
  ctx.strokeStyle = ctx.fillStyle = css(INK);
  ctx.lineWidth = c.r * 0.34;
  ctx.translate(c.r * 0.08, c.r * 0.14);
  ctx.stroke(path);
  ctx.translate(-c.r * 0.08, -c.r * 0.14);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#fff';
  ctx.stroke(path);
  ctx.fillStyle = css(tones[c.tone % tones.length]);
  ctx.fill(path);
  if (c.kind === 'smile' || c.kind === 'flower') {
    if (c.kind === 'flower') {
      ctx.fillStyle = '#fff6cf';
      ctx.beginPath();
      ctx.arc(0, 0, c.r * 0.34, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = ctx.fillStyle = css(INK);
      ctx.lineWidth = c.r * 0.13;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, c.r * 0.05, c.r * 0.5, 0.25, Math.PI - 0.25);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-c.r * 0.33, -c.r * 0.22, c.r * 0.11, 0, Math.PI * 2);
      ctx.arc(c.r * 0.33, -c.r * 0.22, c.r * 0.11, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawLine(f: Pick<TypeFrame<StickerLine>, 'pen' | 't' | 'accent' | 'tuning'>, view: LineView<StickerLine>, leave: number): void {
  const { pen, t } = f;
  const { ctx, u, h } = pen;
  const tones = TONES(f.accent);
  const amount = 0.55 + 0.45 * f.tuning.intensity;
  view.scene.charms.forEach((c, i) => drawCharm(pen, c, t, tones, clamp01((leave - 0.02 * i) / 0.8)));
  view.scene.stickers.forEach((s, i) => {
    const a = t - (s.at - 0.13);
    if (a <= 0) return;
    const { size } = s.slab;
    const tone = tones[s.tone % tones.length];
    // Slapped on: comes large from above, lands flat, wobbles
    const land = clamp01(a / 0.16);
    const b = Math.max(0, a - 0.16);
    const wob = Math.exp(-b * 6) * Math.sin(b * 24);
    const lift = 1 - land * land;
    const word = singing({ char: '', startSec: s.at, endSec: s.end }, t, 0.1, 0.5);
    const zoom = 1 + 0.42 * lift + 0.06 * word * amount;
    const fall = clamp01((leave - i * 0.035) / 0.85);
    const x = s.slab.x + fall * (s.seed - 0.5) * 520 * u;
    const y = s.slab.y + fall * fall * h * 1.35 - fall * 190 * u;
    ctx.save();
    ctx.translate(x, y + Math.sin(t * 1.15 + s.seed * 9) * 3 * u);
    ctx.rotate(s.slab.rot + 0.35 * lift * (s.seed > 0.5 ? 1 : -1) + 0.05 * wob + 0.02 * Math.sin(t * 0.9 + s.seed * 11) * amount + fall * (s.seed - 0.5) * 3.4);
    ctx.scale(zoom * (1 + 0.1 * wob), zoom * (1 - 0.12 * wob));
    const seen = clamp01(a / 0.07);
    const away = size * (0.05 + 0.5 * lift + 0.25 * Math.min(1, fall * 4));
    const letters = s.shape === 'letters';
    if (!letters) {
      const path = shapePath(s.shape, (s.len + (s.shape === 'burst' ? 1.05 : 0.62)) * size, size * (s.shape === 'burst' ? 1.95 : 1.34), s.seed);
      ctx.lineJoin = 'round';
      ctx.lineWidth = size * 0.17;
      ctx.save();
      ctx.translate(away * 0.45, away);
      ctx.globalAlpha = 0.17 * seen * (1 - 0.5 * lift);
      ctx.strokeStyle = ctx.fillStyle = css(INK);
      ctx.fill(path);
      ctx.stroke(path);
      ctx.restore();
      ctx.globalAlpha = seen;
      ctx.strokeStyle = '#fff';
      ctx.stroke(path);
      ctx.fillStyle = css(tone);
      ctx.fill(path);
      // A gloss runs over it now and then
      ctx.save();
      ctx.clip(path);
      const run = ((t * 0.34 + s.seed) % 1) * 3 - 1;
      ctx.globalAlpha = 0.3 * seen;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      const gx = run * s.len * size;
      ctx.moveTo(gx, -size);
      ctx.lineTo(gx + size * 0.42, -size);
      ctx.lineTo(gx - size * 0.35, size);
      ctx.lineTo(gx - size * 0.77, size);
      ctx.fill();
      ctx.restore();
    }
    const text = letters ? css(atMost(mix(tone, INK, tone[0] > 220 && tone[1] > 150 ? 0.62 : 0.08), BARE)) : css(INK);
    const place = (g: Spot): [number, number, number] => {
      // One after another they hop as they are sung
      const hop = singing(g, t, 0.1, 0.3);
      const inX = (g.x - s.slab.x) * Math.cos(s.slab.rot) + (g.y - s.slab.y) * Math.sin(s.slab.rot);
      const inY = -(g.x - s.slab.x) * Math.sin(s.slab.rot) + (g.y - s.slab.y) * Math.cos(s.slab.rot);
      return [inX, inY - 0.16 * hop * size * amount, 1 + 0.14 * hop * amount];
    };
    if (letters) {
      for (const g of s.spots) {
        const [gx, gy, z] = place(g);
        pen.glyph(g.char, gx + away * 0.45, gy + away, size, { color: css(INK), edge: 0.17, edgeColor: css(INK), under: true }, { alpha: 0.17 * seen, sx: z, sy: z, rot: g.rot - s.slab.rot });
      }
      for (const g of s.spots) {
        const [gx, gy, z] = place(g);
        pen.glyph(g.char, gx, gy, size, { color: '#fff', edge: 0.17, edgeColor: '#fff', under: true }, { alpha: seen, sx: z, sy: z, rot: g.rot - s.slab.rot });
      }
    }
    for (const g of s.spots) {
      const [gx, gy, z] = place(g);
      pen.glyph(g.char, gx, gy, size, { color: letters ? text : '#fff', edge: letters ? 0 : 0.075, edgeColor: css(INK) }, { alpha: seen, sx: z, sy: z, rot: g.rot - s.slab.rot });
    }
    ctx.restore();
  });
}

export const stickerPopStyle: TypeStyle<StickerLine> = {
  face: '"AuruneRounded", "YouYuan", "幼圆", "Yuanti SC", "PingFang SC", "Microsoft YaHei", sans-serif',
  weight: 700,
  early: 0.32,
  span: 0.95,
  compose(i) {
    const rand = createSeededRng(i.idx * 6113 + i.chars.length * 17 + 3);
    const words = toWords(i.chars);
    const hero = heroOf(words);
    const tall = i.h > i.w;
    const sizes = words.map((wd, k) => (k === hero ? 1.5 : wd.weight === 0.25 ? 0.72 : 0.92 + rand() * 0.34));
    const rows = words.length ? toRows(words, (k) => sizes[k], rowWidth(words, i.advance, i.w, i.h, 6), 0.62, i.advance) : [];
    const slabs: Slab[] = [];
    let y = 0;
    rows.forEach((row, r) => {
      const last = row[row.length - 1];
      // The heaviest sticker is wider than its word
      const room = row.some((p) => p.idx === hero) && row.length > 1 ? 0.42 : 0;
      for (const p of row) p.x += p.idx === hero ? room : p.idx > hero ? room * 2 : 0;
      const span = last.x + (emWidth(last.word, i.advance) * last.size) / 2 + (last.idx === hero ? room : 0);
      const big = Math.max(...row.map((p) => p.size));
      y += big * (row.some((p) => p.idx === hero) ? 0.86 : 0.74);
      row.forEach((p, k) => {
        p.x += -span / 2 + (r % 2 ? 0.45 : -0.45) + (rand() - 0.5) * 0.2;
        p.y = y + ((k + r) % 2 ? 0.17 : -0.17) + (rand() - 0.5) * 0.14;
        p.rot = ((k + r) % 2 ? 1 : -1) * (0.05 + rand() * 0.13);
        slabs.push(p);
      });
      y += big * (row.some((p) => p.idx === hero) ? 0.84 : 0.72);
    });
    fitSlabs(slabs, { cx: i.w * (0.5 + (rand() - 0.5) * (tall ? 0 : 0.08)), cy: i.h * 0.5, w: i.w * (tall ? 0.82 : 0.78), h: i.h * (tall ? 0.58 : 0.7) }, i.h * (tall ? 0.115 : 0.23) * i.scale, i.advance);
    const spots = toSpots(slabs, i.advance, rand, hero, 0.05);
    const first = Math.floor(rand() * 6);
    const stickers = slabs.map((slab, k): Sticker => {
      const own = spots.filter((g) => g.word === slab.idx);
      const len = emWidth(slab.word, i.advance);
      const pick = rand();
      const shape: Shape = slab.idx === hero ? (len <= 2.2 && pick < 0.6 ? 'burst' : 'letters') : pick < 0.42 ? 'letters' : pick < 0.74 ? 'pill' : 'tag';
      return { slab, len, shape, tone: first + [0, 2, 4, 1, 3, 5][k % 6], at: own[0].startSec, end: own[own.length - 1].endSec, spots: own, seed: rand() };
    });
    const charms: StickerLine['charms'] = [];
    if (slabs.length) {
      const b = boundsOf(slabs, i.advance);
      const u = Math.min(i.w, i.h * 1.5) / 1000;
      stickers.forEach((s, k) => {
        if (k % 2 && stickers.length > 3) return;
        const side = k % 4 < 2 ? -1 : 1;
        const a = (0.12 + rand() * 0.3) * Math.PI * (rand() < 0.5 ? 1 : -1);
        charms.push({
          x: Math.max(50 * u, Math.min(i.w - 50 * u, (b.l + b.r) / 2 + side * Math.cos(a) * ((b.r - b.l) / 2 + 70 * u))),
          y: Math.max(50 * u, Math.min(i.h - 50 * u, (b.t + b.b) / 2 + Math.sin(a) * ((b.b - b.t) / 2 + 80 * u))),
          r: (22 + rand() * 20) * u,
          kind: CHARMS[Math.floor(rand() * CHARMS.length)],
          tone: s.tone + 2,
          at: s.at + 0.12,
          seed: rand(),
        });
      });
    }
    return { stickers, charms, ground: Math.floor(rand() * GROUNDS.length) + i.idx * 2 + 2 };
  },
  quiet: (f) => ground(f, 1),
  frame(f) {
    const { cur, prev, q, pen } = f;
    const { ctx, w, h } = pen;
    ground(f, prev ? prev.scene.ground : cur.scene.ground);
    if (prev && !f.transparent) {
      // The new sheet is laid over the old one from the corner
      const e = expoOut(q * 1.25);
      ctx.save();
      ctx.beginPath();
      ctx.arc(cur.idx % 2 ? w : 0, h, Math.hypot(w, h) * e, 0, Math.PI * 2);
      ctx.clip();
      ground(f, cur.scene.ground);
      ctx.restore();
    }
    if (prev) drawLine(f, prev, q);
    ctx.save();
    const push = 1 + 0.035 * smooth((f.t - cur.from) / 9);
    ctx.translate(w / 2, h / 2);
    ctx.scale(push, push);
    ctx.translate(-w / 2, -h / 2);
    drawLine(f, cur, 0);
    ctx.restore();
  },
};

export const StickerPopMode = createTypeStage(stickerPopStyle, 'StickerPopMode');
