// SPDX-License-Identifier: GPL-3.0-only

/** 热血漫格 (`comic_panels`). A comic page per sentence: each phrase bursts into its own slanted panel. */

import { createSeededRng } from '../../core/layoutPacker';
import { clamp01, expoOut, inOut, smooth, spring, toWords, type Word } from './movableType';
import { css, hsl, hue, mix, type Rgb } from './typeColor';
import { emWidth, fitSlabs, heroOf, rowWidth, singing, toRows, toSpots, type Slab, type Spot } from './typeSetting';
import { createTypeStage, type LineView, type TypeFrame, type TypeStyle } from './typeStage';

type Pt = readonly [number, number];
type Fill = 'rays' | 'dots' | 'speed' | 'flash';

interface Panel {
  /** Corners, clockwise from the top left */
  box: readonly [Pt, Pt, Pt, Pt];
  cx: number;
  cy: number;
  spots: Spot[];
  at: number;
  fill: Fill;
  /** 0 paper, 1 colour, 2 ink */
  tone: 0 | 1 | 2;
  side: number;
  seed: number;
}
interface Page {
  panels: Panel[];
  seed: number;
  tilt: number;
}

const PAPER: Rgb = [250, 247, 238];
const INK: Rgb = [20, 18, 24];

/** Rows of panels, as numbers of panels per row, for each count */
const PLANS: Record<number, ReadonlyArray<readonly number[]>> = {
  1: [[1]],
  2: [[2], [1, 1]],
  3: [[1, 2], [2, 1], [3]],
  4: [[2, 2], [1, 3], [1, 2, 1]],
  5: [[2, 3], [3, 2]],
};

/** Corners of the panels of a page, with one gutter between all of them. */
export function pagePanels(plan: readonly number[], w: number, h: number, gutter: number, margin: number, rand: () => number): Array<readonly [Pt, Pt, Pt, Pt]> {
  const out: Array<readonly [Pt, Pt, Pt, Pt]> = [];
  const heights = plan.map((n) => (n === 1 ? 1.12 : 1) + (rand() - 0.5) * 0.22);
  const sum = heights.reduce((a, b) => a + b, 0);
  const inner = h - margin * 2;
  let y = margin;
  let slope = 0;
  plan.forEach((n, r) => {
    const y1 = r === plan.length - 1 ? h - margin : y + (inner * heights[r]) / sum;
    const next = r === plan.length - 1 ? 0 : (rand() < 0.5 ? -1 : 1) * h * (0.02 + rand() * 0.025);
    const top = (x: number) => y + (r ? gutter / 2 : 0) + slope * ((x / w) * 2 - 1);
    const bottom = (x: number) => y1 - (r === plan.length - 1 ? 0 : gutter / 2) + next * ((x / w) * 2 - 1);
    const widths = Array.from({ length: n }, () => 1 + (rand() - 0.5) * 0.5);
    const total = widths.reduce((a, b) => a + b, 0);
    let x = margin;
    let lean = 0;
    for (let i = 0; i < n; i++) {
      const x1 = i === n - 1 ? w - margin : x + ((w - margin * 2) * widths[i]) / total;
      const nl = i === n - 1 ? 0 : (rand() < 0.5 ? -1 : 1) * w * (0.02 + rand() * 0.025);
      const g0 = i ? gutter / 2 : 0;
      const g1 = i === n - 1 ? 0 : gutter / 2;
      const [a, b, c, d] = [x + lean + g0, x1 + nl - g1, x1 - nl - g1, x - lean + g0];
      out.push([[a, top(a)], [b, top(b)], [c, bottom(c)], [d, bottom(d)]]);
      x = x1;
      lean = nl;
    }
    y = y1;
    slope = next;
  });
  return out;
}

function backing(f: Pick<TypeFrame<Page>, 'pen' | 't' | 'accent' | 'bass' | 'low'>, p: Panel, born: number, main: Rgb): void {
  const { ctx, w, h, u } = f.pen;
  const { t } = f;
  const xs = p.box.map((c) => c[0]);
  const ys = p.box.map((c) => c[1]);
  const [l, r, top, b] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const R = Math.hypot(r - l, b - top);
  const ground = p.tone === 0 ? PAPER : p.tone === 1 ? main : INK;
  const mark = p.tone === 0 ? mix(PAPER, INK, 0.2) : p.tone === 1 ? mix(main, [255, 255, 255], 0.36) : mix(INK, main, 0.6);
  ctx.globalAlpha = 1;
  ctx.fillStyle = css(ground);
  ctx.fillRect(l - 40, top - 40, r - l + 80, b - top + 80);
  ctx.fillStyle = css(mark);
  // Drawn on threes, like the pages it is after
  const beat = Math.floor(t * 7);
  const wob = (i: number) => {
    const s = Math.sin(i * 127.1 + beat * 31.7 + p.seed * 91) * 43758.5453;
    return s - Math.floor(s);
  };
  const { cx, cy } = p;
  if (p.fill === 'rays') {
    const n = 13;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + t * 0.14 + p.seed * 6;
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * R * 1.3, cy + Math.sin(a) * R * 1.3);
      ctx.lineTo(cx + Math.cos(a + Math.PI / n) * R * 1.3, cy + Math.sin(a + Math.PI / n) * R * 1.3);
    }
    ctx.fill();
  } else if (p.fill === 'dots') {
    const s = (f.low ? 30 : 22) * u;
    ctx.beginPath();
    for (let j = 0, y = top; y < b + s; y += s, j++)
      for (let x = l - ((t * 14 * u) % s) + (j % 2 ? s / 2 : 0); x < r + s; x += s) {
        const k = clamp01((x - l) / (r - l) * 0.5 + (y - top) / (b - top) * 0.7 - 0.25 + 0.08 * Math.sin(t * 0.8));
        const q = s * 0.5 * k;
        if (q < 0.7) continue;
        ctx.moveTo(x + q, y);
        ctx.arc(x, y, q, 0, Math.PI * 2);
      }
    ctx.fill();
  } else if (p.fill === 'speed') {
    const a = (p.seed - 0.5) * 0.6;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(a);
    ctx.beginPath();
    for (let i = 0; i < 26; i++) {
      const y = ((i + 0.5) / 26 - 0.5) * R * 1.15;
      const th = (1.5 + 7 * wob(i)) * u * (0.5 + Math.abs(y / R) * 1.6);
      const len = R * (0.3 + 0.7 * wob(i + 50));
      const x = ((wob(i + 90) + t * 2.1 * p.side) % 1) * R * 2 - R;
      ctx.moveTo(x - len, y);
      ctx.lineTo(x, y - th / 2);
      ctx.lineTo(x + len, y);
      ctx.lineTo(x, y + th / 2);
    }
    ctx.fill();
    ctx.restore();
  } else {
    // Lines of attention: needles from the rim toward the words
    const n = 54;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const a = ((i + wob(i) * 0.7) / n) * Math.PI * 2;
      const near = (0.46 + 0.2 * wob(i + 200)) * (1 - 0.05 * f.bass);
      const th = 0.012 + 0.024 * wob(i + 300);
      const [ex, ey] = [(r - l) * 0.72, (b - top) * 0.72];
      ctx.moveTo(cx + Math.cos(a) * ex * near * 1.25, cy + Math.sin(a) * ey * near * 1.25);
      ctx.lineTo(cx + Math.cos(a - th) * R, cy + Math.sin(a - th) * R);
      ctx.lineTo(cx + Math.cos(a + th) * R, cy + Math.sin(a + th) * R);
    }
    ctx.fill();
  }
  // A white flash as it lands
  const flash = 1 - smooth(born / 0.28);
  if (flash > 0) {
    ctx.fillStyle = css([255, 255, 255], flash * 0.85);
    ctx.fillRect(0, 0, w, h);
  }
}

function page(f: Pick<TypeFrame<Page>, 'pen' | 't' | 'accent' | 'bass' | 'tuning' | 'transparent' | 'low'>, view: LineView<Page>): void {
  const { pen, t } = f;
  const { ctx, w, h, u } = pen;
  const [h0] = hue(f.accent);
  // The page colour goes round: the accent, its opposite, its neighbour
  const main = hsl((h0 + [0, 172, 318][((view.idx % 3) + 3) % 3]) % 360, 0.88, 0.56);
  const amount = 0.55 + 0.45 * f.tuning.intensity;
  if (!f.transparent) {
    ctx.globalAlpha = 1;
    ctx.fillStyle = css(PAPER);
    ctx.fillRect(0, 0, w, h);
  }
  ctx.save();
  ctx.translate(w / 2, h / 2);
  const z = 1 + 0.035 * (1 - Math.exp(-(t - view.from) * 0.25));
  ctx.scale(z, z);
  ctx.rotate(view.scene.tilt + 0.005 * Math.sin(t * 0.6));
  ctx.translate(-w / 2, -h / 2);
  if (!f.transparent) {
    // The page is ruled beforehand: empty frames wait for their picture
    const ruled = new Path2D();
    for (const p of view.scene.panels) {
      p.box.forEach(([x, y], i) => (i ? ruled.lineTo(x, y) : ruled.moveTo(x, y)));
      ruled.closePath();
    }
    ctx.fillStyle = css(mix(PAPER, INK, 0.045));
    ctx.fill(ruled);
    ctx.strokeStyle = css(INK, 0.2);
    ctx.lineWidth = 2 * u;
    ctx.stroke(ruled);
  }
  for (const p of view.scene.panels) {
    const a = t - p.at + 0.22;
    if (a <= 0) continue;
    const e = expoOut(a / 0.42);
    const hit = Math.max(0, a - 0.2);
    const shake = Math.exp(-hit * 11) * Math.sin(hit * 58) * 7 * u * amount;
    const last = p.spots.length ? p.spots[p.spots.length - 1].endSec : p.at;
    const on = singing({ char: '', startSec: p.at, endSec: last }, t, 0.1, 0.35);
    ctx.save();
    ctx.translate(p.cx + p.side * (1 - e) * w * 0.55 + shake, p.cy + shake * 0.6);
    const s = 0.92 + 0.08 * e + 0.014 * on;
    ctx.scale(s, s);
    ctx.translate(-p.cx, -p.cy);
    const path = new Path2D();
    p.box.forEach(([x, y]) => path.lineTo(x, y));
    path.closePath();
    if (!f.transparent) {
      ctx.save();
      ctx.clip(path);
      backing(f, p, a - 0.12, main);
      ctx.restore();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = css(INK);
      ctx.lineJoin = 'miter';
      ctx.lineWidth = (6 + 2.5 * on) * u;
      ctx.stroke(path);
    }
    ctx.restore();
  }
  // Letters lie above all frames, so nothing cuts them
  for (const p of view.scene.panels) {
    const fill = p.tone === 1 ? '#fffdf5' : p.tone === 2 ? css(main) : css(INK);
    const rim = p.tone === 0 ? '#fffdf5' : css(INK);
    const over = p.tone === 1 ? css(mix(main, [255, 250, 140], 0.82)) : p.tone === 2 ? '#fffdf5' : '#dc1e32';
    for (const g of p.spots) {
      const a = t - g.startSec + 0.13;
      if (a <= 0) continue;
      const e = clamp01(a / 0.15);
      const b = Math.max(0, a - 0.15);
      const wob = Math.exp(-b * 9) * Math.sin(b * 34);
      const on = singing(g, t, 0.05, 0.4);
      const zoom = (1 + 0.7 * (1 - e * e) + 0.1 * wob + 0.12 * on * amount) * (e < 1 ? 1 : spring(b + 0.35, 14, 0.7));
      const jx = Math.sin(t * 1.4 + g.seed * 20) * 0.012 * g.size;
      const jy = Math.cos(t * 1.2 + g.seed * 14) * 0.014 * g.size;
      const o = { rot: g.rot + 0.05 * wob + 0.012 * Math.sin(t + g.seed * 9), sx: zoom, sy: zoom };
      const seen = clamp01(a / 0.06);
      pen.glyph(g.char, g.x + jx + g.size * 0.055, g.y + jy + g.size * 0.065, g.size, { color: css(INK), edge: 0.085, edgeColor: css(INK), under: true }, { ...o, alpha: seen * (p.tone === 0 ? 0.22 : 1) });
      pen.glyph(g.char, g.x + jx, g.y + jy, g.size, { color: fill, edge: 0.085, edgeColor: rim }, { ...o, alpha: seen });
      if (on > 0.02) pen.glyph(g.char, g.x + jx, g.y + jy, g.size, { color: over }, { ...o, alpha: seen * on });
    }
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

/** Splits a sentence into as many phrases as the page has panels. */
function phrases(words: readonly Word[], most: number): Word[][] {
  const total = words.reduce((s, wd) => s + wd.chars.length * (wd.latin ? 0.45 : 1), 0);
  const want = Math.max(1, Math.min(most, words.length, Math.round(total / 3.3 + 0.35)));
  const out: Word[][] = [[]];
  let len = 0;
  words.forEach((wd, i) => {
    const l = wd.chars.length * (wd.latin ? 0.45 : 1);
    const left = words.length - i;
    if (len > 0 && out.length < want && (len + l * 0.5 > total / want || left <= want - out.length || words[i - 1].pause)) {
      out.push([]);
      len = 0;
    }
    out[out.length - 1].push(wd);
    len += l;
  });
  return out;
}

export const comicPanelsStyle: TypeStyle<Page> = {
  weight: 900,
  early: 0.3,
  span: 0.6,
  compose(i) {
    const rand = createSeededRng(i.idx * 5227 + i.chars.length * 37 + 2);
    const words = toWords(i.chars);
    const tall = i.h > i.w;
    const u = Math.min(i.w, i.h * 1.5) / 1000;
    const parts = words.length ? phrases(words, 5) : [];
    const n = Math.max(1, parts.length);
    const plans = PLANS[n];
    let plan = plans[(((i.idx + 1) % plans.length) + plans.length) % plans.length];
    if (tall) plan = n <= 3 ? Array.from({ length: n }, () => 1) : n === 4 ? [1, 2, 1] : [1, 2, 1, 1];
    const boxes = pagePanels(plan, i.w, i.h, 20 * u, 26 * u, rand);
    const fills: Fill[] = ['flash', 'dots', 'rays', 'speed'];
    const first = Math.floor(rand() * 4);
    const tones: Array<0 | 1 | 2> = i.idx % 2 ? [1, 0, 2] : [0, 1, 2];
    let order = 0;
    const panels = parts.map((part, k): Panel => {
      const box = boxes[k];
      const cx = box.reduce((s, c) => s + c[0], 0) / 4;
      const cy = box.reduce((s, c) => s + c[1], 0) / 4;
      const bw = Math.min(box[1][0], box[2][0]) - Math.max(box[0][0], box[3][0]);
      const bh = Math.min(box[2][1], box[3][1]) - Math.max(box[0][1], box[1][1]);
      const hero = heroOf(part);
      const upright = bh > bw * 1.25 && part.every((wd) => !wd.latin);
      const slabs: Slab[] = [];
      if (upright) {
        let y = 0;
        part.forEach((word, idx) => {
          const size = idx === hero ? 1.2 : 1;
          slabs.push({ word, idx, x: (idx - (part.length - 1) / 2) * -0.35, y: y + (word.chars.length * 1.04 * size) / 2, size, rot: 0, down: true });
          y += word.chars.length * 1.04 * size + 0.12;
        });
      } else {
        let y = 0;
        // One row or more, whichever lets the letters be larger
        const size = (q: number) => (q === hero && part.length > 1 ? 1.3 : 1);
        const lens = (rs: Slab[][]) => Math.max(...rs.map((r) => r[r.length - 1].x + (emWidth(r[r.length - 1].word, i.advance) * r[r.length - 1].size) / 2));
        const best = [1e9, rowWidth(part, i.advance, bw, bh, 3.4), 2.7]
          .map((per) => toRows(part, size, per, 0.16, i.advance))
          .reduce((x, r) => (Math.min(bw / lens(r), bh / (r.length * 1.35)) > Math.min(bw / lens(x), bh / (x.length * 1.35)) * 1.02 ? r : x));
        best.forEach((row, r, all) => {
          const l = row[row.length - 1];
          const span = l.x + (emWidth(l.word, i.advance) * l.size) / 2;
          const big = Math.max(...row.map((q) => q.size));
          y += big * 0.55;
          for (const q of row) {
            q.x += -span / 2 + (all.length > 1 ? (r % 2 ? 0.25 : -0.25) : 0);
            q.y = y;
            slabs.push(q);
          }
          y += big * 0.55;
        });
      }
      const slant = upright ? 0 : (rand() < 0.5 ? -1 : 1) * (0.02 + rand() * 0.06);
      fitSlabs(slabs, { cx, cy, w: bw * 0.84, h: bh * 0.8 }, i.h * (tall ? 0.16 : 0.42) * i.scale, i.advance);
      for (const q of slabs) {
        const [dx, dy] = [q.x - cx, q.y - cy];
        q.x = cx + dx * Math.cos(slant) - dy * Math.sin(slant);
        q.y = cy + dx * Math.sin(slant) + dy * Math.cos(slant);
        q.rot = slant;
      }
      const spots = toSpots(slabs, i.advance, rand, hero, 0.07).map((g) => ({ ...g, order: order++ }));
      return { box, cx, cy, spots, at: part[0].chars[0].startSec, fill: fills[(first + k) % 4], tone: tones[k % 3], side: cx < i.w / 2 ? -1 : 1, seed: rand() };
    });
    return { panels, seed: rand(), tilt: (rand() - 0.5) * 0.012 };
  },
  quiet(f) {
    if (f.transparent) return;
    const { w, h, ctx } = f.pen;
    const [h0] = hue(f.accent);
    backing(f, { box: [[0, 0], [w, 0], [w, h], [0, h]], cx: w / 2, cy: h / 2, spots: [], at: 0, fill: 'rays', tone: 2, side: 1, seed: 0.4 }, 9, mix(INK, hsl(h0, 0.8, 0.5), 0.35));
    ctx.globalAlpha = 1;
  },
  frame(f) {
    const { cur, prev, q, pen } = f;
    const { ctx, w, h, u } = pen;
    if (!prev) {
      page(f, cur);
      return;
    }
    // The old page is flung away, the next one lies under it
    const e = inOut(q);
    const dir = cur.idx % 2 ? 1 : -1;
    page(f, cur);
    ctx.save();
    ctx.translate(dir * e * e * w * 1.25, e * h * 0.08);
    ctx.translate(w / 2, h * 1.5);
    ctx.rotate(dir * e * 0.34);
    ctx.translate(-w / 2, -h * 1.5);
    if (!f.transparent) {
      ctx.globalAlpha = 0.28 * Math.min(1, e * 6);
      ctx.fillStyle = '#000';
      ctx.fillRect(-dir * 26 * u, 14 * u, w, h);
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.clip();
    } else ctx.globalAlpha = 1 - e;
    page(f, prev);
    ctx.restore();
  },
};

export const ComicPanelsMode = createTypeStage(comicPanelsStyle, 'ComicPanelsMode');
