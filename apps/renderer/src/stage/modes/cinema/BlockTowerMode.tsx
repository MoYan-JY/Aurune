// SPDX-License-Identifier: GPL-3.0-only

/** 积木顶字 (`block_tower`). Each new row of toy blocks shoves the whole tower up from below; at the end it topples. */

import { createSeededRng } from '../../core/layoutPacker';
import { clamp01, inOut, smooth, spring, toWords } from './movableType';
import { atMost, css, hsl, hue, mix, type Rgb } from './typeColor';
import { singing, type Spot } from './typeSetting';
import { createTypeStage, type LineView, type TypeFrame, type TypePen, type TypeStyle } from './typeStage';

interface Block extends Spot {
  /** Size in units of the tower */
  bw: number;
  bh: number;
  tone: number;
  /** Side it is pushed in from */
  side: number;
}
interface Row {
  blocks: Block[];
  h: number;
  at: number;
  shift: number;
  tilt: number;
  /** Room it takes sideways, in units */
  span: number;
}
interface Tower {
  rows: Row[];
  /** px of one unit */
  k: number;
  wall: number;
  seed: number;
}

const TONES = (accent: Rgb): Rgb[] => {
  const [h] = hue(accent);
  return [hsl(h, 0.86, 0.56), [236, 84, 72], [252, 190, 54], [56, 150, 214], [70, 178, 128], [246, 240, 226], [240, 132, 168]];
};
const WALLS: ReadonlyArray<readonly [Rgb, Rgb]> = [
  [[250, 226, 188], [236, 190, 140]],
  [[190, 222, 222], [140, 188, 190]],
  [[246, 206, 196], [224, 160, 148]],
  [[206, 212, 240], [160, 168, 214]],
];

/** A block seen slightly from above and from the right. */
function block(pen: TypePen, x: number, y: number, w: number, h: number, d: number, tone: Rgb, lit: number): void {
  const { ctx } = pen;
  const r = Math.min(w, h) * 0.09;
  const face = mix(tone, [255, 255, 255], 0.3 * lit);
  ctx.fillStyle = css(mix(tone, [30, 16, 40], 0.36));
  ctx.beginPath();
  ctx.moveTo(x + w / 2 - r, y - h / 2 + r * 0.3);
  ctx.lineTo(x + w / 2 + d, y - h / 2 - d);
  ctx.lineTo(x + w / 2 + d, y + h / 2 - d);
  ctx.lineTo(x + w / 2 - r, y + h / 2 - r * 0.3);
  ctx.fill();
  ctx.fillStyle = css(mix(face, [255, 255, 255], 0.38));
  ctx.beginPath();
  ctx.moveTo(x - w / 2 + r * 0.4, y - h / 2 + r);
  ctx.lineTo(x - w / 2 + d, y - h / 2 - d);
  ctx.lineTo(x + w / 2 + d, y - h / 2 - d);
  ctx.lineTo(x + w / 2 - r * 0.3, y - h / 2 + r);
  ctx.fill();
  const g = ctx.createLinearGradient(x - w / 2, y - h / 2, x + w / 2, y + h / 2);
  g.addColorStop(0, css(mix(face, [255, 255, 255], 0.16)));
  g.addColorStop(1, css(mix(face, [60, 20, 40], 0.08)));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - h / 2, w, h, r);
  ctx.fill();
  // A groove along the edge of the face
  ctx.strokeStyle = css(mix(tone, [30, 16, 40], 0.3), 0.32);
  ctx.lineWidth = Math.max(1, w * 0.018);
  ctx.beginPath();
  ctx.roundRect(x - w / 2 + r * 1.1, y - h / 2 + r * 1.1, w - r * 2.2, h - r * 2.2, r * 0.7);
  ctx.stroke();
}

function room(f: Pick<TypeFrame<Tower>, 'pen' | 't' | 'transparent' | 'accent'>, a: number, b: number, k: number): void {
  if (f.transparent) return;
  const { ctx, w, h, u } = f.pen;
  const wall = mix(WALLS[a % 4][0], WALLS[b % 4][0], k);
  const dark = mix(WALLS[a % 4][1], WALLS[b % 4][1], k);
  ctx.globalAlpha = 1;
  ctx.fillStyle = css(wall);
  ctx.fillRect(0, 0, w, h);
  // Sun from a window wanders over the wall
  const sx = w * (0.16 + 0.04 * Math.sin(f.t * 0.12));
  ctx.fillStyle = css(mix(wall, [255, 252, 232], 0.6), 0.75);
  for (let i = 0; i < 2; i++)
    for (let j = 0; j < 2; j++) {
      const x = sx + i * w * 0.19 + j * w * 0.045;
      const y = h * (0.1 + j * 0.31);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w * 0.165, y + h * 0.05);
      ctx.lineTo(x + w * 0.205, y + h * 0.32);
      ctx.lineTo(x + w * 0.04, y + h * 0.27);
      ctx.fill();
    }
  // Leaves move in that light
  ctx.fillStyle = css(dark, 0.2);
  for (let i = 0; i < 9; i++) {
    const s = Math.sin(f.t * 0.8 + i * 1.3);
    ctx.beginPath();
    ctx.ellipse(sx + w * (0.05 + 0.055 * i) + s * 9 * u, h * (0.16 + 0.07 * ((i * 5) % 7)) + s * 5 * u, 40 * u, 13 * u, 0.6 + 0.25 * s + i, 0, Math.PI * 2);
    ctx.fill();
  }
  const fy = h * 0.86;
  ctx.fillStyle = css(dark);
  ctx.fillRect(0, fy, w, h - fy);
  ctx.fillStyle = css(mix(dark, [255, 255, 255], 0.3));
  ctx.fillRect(0, fy, w, 5 * u);
  // Shapes left lying about
  const tones = TONES(f.accent);
  const s = Math.min(w, h) * 0.1;
  const lie = (x: number, tone: Rgb, draw: (c: Path2D) => void, rot: number) => {
    const p = new Path2D();
    draw(p);
    ctx.save();
    ctx.translate(x, fy + s * 0.34);
    ctx.fillStyle = css(mix(dark, [40, 20, 40], 0.5), 0.35);
    ctx.beginPath();
    ctx.ellipse(s * 0.12, s * 0.06, s * 0.95, s * 0.13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.rotate(rot);
    ctx.translate(s * 0.09, -s * 0.09);
    ctx.fillStyle = css(mix(tone, [30, 16, 40], 0.34));
    ctx.fill(p, 'evenodd');
    ctx.translate(-s * 0.09, s * 0.09);
    ctx.fillStyle = css(tone);
    ctx.fill(p, 'evenodd');
    ctx.restore();
  };
  lie(w * 0.1, tones[3], (c) => {
    c.moveTo(-s * 0.9, 0);
    c.lineTo(-s * 0.9, -s * 1.1);
    c.lineTo(s * 0.9, -s * 1.1);
    c.lineTo(s * 0.9, 0);
    c.lineTo(s * 0.45, 0);
    c.arc(0, 0, s * 0.45, 0, Math.PI, true);
    c.closePath();
  }, 0);
  lie(w * 0.9, tones[2], (c) => {
    c.moveTo(-s * 0.8, 0);
    c.lineTo(0, -s * 1.25);
    c.lineTo(s * 0.8, 0);
    c.closePath();
  }, 0);
  if (w > h) lie(w * 0.81, tones[1], (c) => c.arc(0, -s * 0.42, s * 0.42, 0, Math.PI * 2), 0);
}

function drawTower(f: Pick<TypeFrame<Tower>, 'pen' | 't' | 'accent' | 'tuning' | 'transparent'>, view: LineView<Tower>, leave: number): void {
  const { pen, t } = f;
  const { ctx, w, h } = pen;
  const { rows, k: unit, seed } = view.scene;
  const tones = TONES(f.accent);
  const amount = 0.55 + 0.45 * f.tuning.intensity;
  const floor = h * 0.9;
  // Heights that are in, with the shove of each new row
  const grown = rows.map((r) => spring(t - r.at + 0.16, 15, 0.52));
  let total = 0;
  rows.forEach((r, i) => (total += r.h * (i ? smooth((t - r.at + 0.42) / 0.36) : 1)));
  // The view draws back as the tower gets higher
  const wide = Math.max(2.4, ...rows.map((r) => r.span));
  const zoom = Math.min(1.5, (h * 0.78) / Math.max(h * 0.4, total * unit), (w * 0.92) / (wide * unit));
  let shake = 0;
  for (const r of rows) {
    const a = t - r.at - 0.02;
    if (a > 0 && a < 0.8) shake += Math.exp(-a * 7) * Math.sin(a * 34) * 0.018;
  }
  const sway = 0.008 * Math.sin(t * 1.1 + seed * 9) * amount;
  ctx.save();
  ctx.translate(w / 2, floor);
  ctx.scale(zoom, zoom);
  if (!f.transparent && total > 0) {
    ctx.globalAlpha = 0.28 * (1 - leave);
    ctx.fillStyle = '#3a1e30';
    ctx.beginPath();
    ctx.ellipse(unit * 0.35, unit * 0.04, unit * (rows[Math.max(0, grown.filter((g) => g > 0).length - 1)].span * 0.5), unit * 0.17, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  let below = 0;
  const lifted: number[] = [];
  for (let i = rows.length - 1; i >= 0; i--) {
    lifted[i] = below;
    below += rows[i].h * Math.max(0, grown[i]);
  }
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (grown[i] <= 0) continue;
    const y = -(lifted[i] + r.h / 2) * unit;
    const high = lifted[i] / Math.max(1, below);
    for (const b of [...r.blocks].sort((p, q) => p.x - q.x)) {
      const a = t - (Math.min(b.startSec, r.at + 0.9) - 0.16);
      if (a <= 0) continue;
      const e = spring(a, 13, 0.66);
      const on = singing(b, t);
      const jump = on * 0.17 * amount;
      let x = (r.shift + b.x) * unit + b.side * (1 - e) * unit * 5 + (sway + shake) * -y * 1.4;
      let yy = y + (r.h - b.bh) * 0.5 * unit - jump * unit;
      let rot = r.tilt + (sway + shake) * 0.8 + b.side * (1 - e) * 0.5 + b.rot * (1 + 0.5 * on);
      if (leave > 0) {
        // It goes over like a tree: the top first and farthest
        const go = clamp01((leave - (1 - high) * 0.22 - b.seed * 0.05) / 0.72);
        const dir = seed > 0.5 ? 1 : -1;
        x += dir * go * unit * (1.5 + high * 4.5 + b.seed * 2);
        yy += go * go * (h * 0.75 - y) - go * unit * 1.1;
        rot += dir * go * (1.6 + b.seed * 3);
      }
      ctx.save();
      ctx.translate(x, yy);
      ctx.rotate(rot);
      const z = (0.75 + 0.25 * e) * (1 + 0.09 * on * amount);
      ctx.scale(z, z);
      ctx.globalAlpha = clamp01(a / 0.08);
      const tone = tones[b.tone % tones.length];
      block(pen, 0, 0, b.bw * unit * 0.965, b.bh * unit * 0.965, unit * 0.13, tone, on);
      const light = tone[0] * 0.3 + tone[1] * 0.59 + tone[2] * 0.11 > 170;
      const ink = light ? css(atMost(tone, 0.05)) : '#fffdf4';
      const size = Math.min(b.bh, b.bw * (b.of && b.char.length ? 1 : 1)) * unit * 0.76;
      // Cut into the wood: a dark edge above, a light one below
      pen.stamp(b.char, size, { color: light ? '#ffffff' : css(mix(tone, [30, 10, 40], 0.5)) }, 0.55);
      ctx.translate(0, light ? -size * 0.02 : -size * 0.03);
      pen.stamp(b.char, size, { color: ink }, 1);
      ctx.restore();
    }
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

export const blockTowerStyle: TypeStyle<Tower> = {
  face: '"AuruneRounded", "YouYuan", "幼圆", "Yuanti SC", "PingFang SC", "Microsoft YaHei", sans-serif',
  weight: 700,
  early: 0.34,
  span: 0.9,
  compose(i) {
    const rand = createSeededRng(i.idx * 3571 + i.chars.length * 41 + 7);
    const words = toWords(i.chars);
    const tall = i.h > i.w;
    const chars = words.reduce((s, wd) => s + wd.chars.length * (wd.latin ? 0.6 : 1), 0);
    const per = tall ? Math.max(3, Math.min(4.6, chars / 4)) : Math.max(2.4, Math.min(8, Math.sqrt(chars * 2.5)));
    const rows: Row[] = [];
    let tone = Math.floor(rand() * 7);
    let order = 0;
    let row: Array<{ word: number; at: number }> = [];
    let len = 0;
    const flush = () => {
      if (!row.length) return;
      const hgt = 0.92 + rand() * 0.42;
      const blocks: Block[] = [];
      let x = 0;
      for (const r of row) {
        const wd = words[r.word];
        tone += 1 + Math.floor(rand() * 3);
        wd.chars.forEach((c, n) => {
          const bw = wd.latin ? Math.max(0.62, i.advance(c.char) + 0.24) * hgt * 0.92 : hgt * (0.94 + rand() * 0.2);
          blocks.push({
            ...c, x: x + bw / 2, y: 0, size: 1, rot: (rand() - 0.5) * 0.05, word: r.word, at: n, of: wd.chars.length, order: order++, seed: rand(), hero: false,
            bw, bh: wd.latin ? hgt : hgt * (0.9 + rand() * 0.1), tone: tone + (n % 2) * 2, side: x < len / 2 ? -1 : 1,
          });
          x += bw;
        });
        x += wd.latin ? 0.42 : 0.12;
      }
      for (const b of blocks) b.x -= x / 2;
      const shift = (rows.length % 2 ? 1 : -1) * rand() * 0.45;
      rows.push({ blocks, h: hgt, at: blocks[0].startSec, shift, span: x + Math.abs(shift) * 2 + 0.5, tilt: (rand() - 0.5) * 0.035 });
      row = [];
      len = 0;
    };
    words.forEach((wd, k) => {
      const l = wd.chars.length * (wd.latin ? 0.75 : 1.05);
      if (len > 0 && len + l > per) flush();
      row.push({ word: k, at: 0 });
      len += l;
      if (wd.pause && len > per * 0.5) flush();
    });
    flush();
    const wide = Math.max(1, ...rows.map((r) => r.blocks.reduce((s, b) => s + b.bw, 0) + Math.abs(r.shift) * 2 + 0.4));
    const high = rows.reduce((s, r) => s + r.h, 0);
    const k = Math.min((i.w * 0.9) / wide, Math.max((i.h * 0.78) / Math.max(1, high), 0), i.h * (tall ? 0.13 : 0.27)) * Math.min(1.1, Math.max(0.75, i.scale));
    return { rows, k, wall: i.idx + 4, seed: rand() };
  },
  quiet: (f) => room(f, 0, 0, 0),
  frame(f) {
    const { cur, prev, q } = f;
    room(f, prev ? prev.scene.wall : cur.scene.wall, cur.scene.wall, inOut(q));
    drawTower(f, cur, 0);
    if (prev) drawTower(f, prev, Math.max(0.001, q));
  },
};

export const BlockTowerMode = createTypeStage(blockTowerStyle, 'BlockTowerMode');
