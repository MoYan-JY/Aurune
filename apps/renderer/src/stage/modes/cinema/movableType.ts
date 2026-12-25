// SPDX-License-Identifier: GPL-3.0-only

/**
 * Every sentence is set differently, every word enters differently, and nothing that was sung stands still.
 * Words stay whole and legible all the time. Pure functions of time.
 */

import { createSeededRng } from '../../core/layoutPacker';

export interface TimedChar {
  char: string;
  startSec: number;
  endSec: number;
}

export type Setting = 'scatter' | 'hero' | 'stairs' | 'poster' | 'ribbon' | 'columns';
export type Entrance = 'focus' | 'fall' | 'lift' | 'swing' | 'slam' | 'slide' | 'unfold' | 'grow';
const ENTRANCES: readonly Entrance[] = ['focus', 'fall', 'slide', 'swing', 'lift', 'slam', 'unfold', 'grow'];

export interface KGlyph extends TimedChar {
  /** Middle of the glyph, px */
  x: number;
  y: number;
  size: number;
  rot: number;
  /** Turn it slowly takes on after it was sung */
  drift: number;
  enter: Entrance;
  dir: number;
  word: number;
  hero: boolean;
  /** Which card of a poster sentence it belongs to */
  card: number;
}

export interface KRule {
  x0: number;
  x1: number;
  y: number;
  at: number;
}

export interface KCard {
  start: number;
  end: number;
  cx: number;
  cy: number;
  flow: number;
  ghost: string;
}

export interface KShot {
  setting: Setting;
  glyphs: KGlyph[];
  rules: KRule[];
  cards: KCard[];
  /** 0 night, 1 paper, 2 flood */
  look: number;
  seed: number;
  /** Angle everything in this sentence leans to and leaves along */
  flow: number;
}

export interface Word {
  chars: TimedChar[];
  latin: boolean;
  pause: boolean;
  weight: number;
}

const MARK = /^[，。、！？；：「」『』（）《》,.!?;:…—~"()\-]$/;
/** Scripts whose characters are as wide as they are high; all others are set by their own widths. */
const WIDE = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]|[\ud800-\udbff]/;
const LIGHT = /^(的|了|着|在|是|和|与|又|也|就|都|而|之|把|被|这|那|the|a|an|of|to|and|in|on)$/i;

let segmenter: { segment(text: string): Iterable<{ segment: string }> } | null | undefined;

export function toWords(chars: readonly TimedChar[]): Word[] {
  if (segmenter === undefined) {
    const I = Intl as unknown as { Segmenter?: new (l: string, o: { granularity: string }) => typeof segmenter };
    segmenter = I.Segmenter ? new I.Segmenter('zh', { granularity: 'word' }) : null;
  }
  const text = chars.map((c) => c.char).join('');
  const cuts = segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : chars.map((c) => c.char);
  const out: Word[] = [];
  let at = 0;
  for (const cut of cuts) {
    const n = Array.from(cut).length;
    const part = chars.slice(at, at + n);
    at += n;
    const solid = part.filter((c) => c.char.trim() && !MARK.test(c.char));
    if (solid.length === 0) {
      if (out.length && MARK.test(cut.trim())) out[out.length - 1].pause = true;
      continue;
    }
    const latin = !WIDE.test(solid[0].char);
    // Long words are set in two halves so a sentence never becomes one block
    const step = !latin && solid.length > 3 ? 2 : solid.length;
    for (let i = 0; i < solid.length; i += step) {
      const p = solid.slice(i, i + step);
      const light = LIGHT.test(p.map((c) => c.char).join(''));
      out.push({ chars: p, latin, pause: false, weight: light ? 0.25 : p[p.length - 1].endSec - p[0].startSec + (latin ? 0.05 : 0.12) * p.length });
    }
  }
  return out;
}

const SETTINGS: readonly Setting[] = ['scatter', 'stairs', 'poster', 'hero', 'ribbon', 'columns'];

/** A fixed but irregular order; the same setting never follows itself. */
export function settingFor(line: number, words: number): Setting {
  const round = Math.floor(line / SETTINGS.length);
  const rand = createSeededRng(round * 977 + 31);
  const order = [...SETTINGS];
  for (let i = order.length - 1; i > 0; i--) {
    const k = Math.floor(rand() * (i + 1));
    [order[i], order[k]] = [order[k], order[i]];
  }
  let s = order[line % SETTINGS.length];
  if (words <= 2 && (s === 'stairs' || s === 'ribbon' || s === 'columns')) s = line % 2 ? 'hero' : 'poster';
  if (words > 9 && s === 'hero') s = 'stairs';
  return s;
}

interface Placed {
  word: Word;
  idx: number;
  x: number;
  y: number;
  size: number;
  rot: number;
  vertical?: boolean;
  card?: number;
}

export function setLine(
  chars: readonly TimedChar[],
  lineIdx: number,
  endSec: number,
  w: number,
  h: number,
  scale: number,
  advance: (ch: string) => number,
  force?: Setting
): KShot {
  const words = toWords(chars);
  const rand = createSeededRng(lineIdx * 7919 + chars.length * 13 + 5);
  const setting = force ?? settingFor(lineIdx, words.length);
  const tall = h > w;
  const look = setting === 'poster' ? 1 : [0, 2, 0, 1][(lineIdx * 3 + (setting === 'stairs' ? 1 : 0)) % 4];
  const flow = (rand() - 0.5) * 0.24;
  const shot: KShot = { setting, glyphs: [], rules: [], cards: [], look, seed: rand(), flow };
  if (words.length === 0) return shot;
  const wide = (wd: Word) => wd.chars.reduce((s, c) => s + (wd.latin ? advance(c.char) : 1), 0);
  let hero = 0;
  words.forEach((wd, i) => {
    if (wd.weight + i * 0.001 > words[hero].weight) hero = i;
  });
  const placed: Placed[] = [];
  const S = 1;

  if (setting === 'scatter') {
    const per = Math.max(3, Math.min(tall ? 4.6 : 9, Math.sqrt(words.reduce((s, wd) => s + wide(wd), 0) * (tall ? 1.6 : 4.6))));
    const rows: Placed[][] = [[]];
    let x = 0;
    words.forEach((word, i) => {
      const size = (i === hero ? 1.55 : word.weight === 0.25 ? 0.68 : 0.86 + rand() * 0.42) * S;
      const len = wide(word) * size;
      if (x > 0 && x + len > per) {
        rows.push([]);
        x = 0;
      }
      x += len / 2;
      rows[rows.length - 1].push({ word, idx: i, x, y: (rand() - 0.5) * 0.62, size, rot: (rand() - 0.5) * 0.3 });
      x += len / 2 + 0.24 + rand() * 0.5;
    });
    let y = 0;
    rows.forEach((row) => {
      const big = Math.max(...row.map((p) => p.size));
      const last = row[row.length - 1];
      const span = last.x + (wide(last.word) * last.size) / 2;
      const free = Math.max(0, per - span);
      const how = Math.floor(rand() * 4);
      const from = how === 0 ? 0 : how === 1 ? free : free / 2;
      const spread = how === 3 && row.length > 1 ? free / (row.length - 1) : 0;
      y += big * 0.62;
      row.forEach((p, k) => {
        p.x += (spread ? 0 : from) + spread * k;
        p.y += y;
        placed.push(p);
      });
      y += big * 0.62 + 0.24;
    });
  } else if (setting === 'hero') {
    const main = words[hero];
    const size = Math.min(3.1, (tall ? 4.4 : 7) / wide(main));
    placed.push({ word: main, idx: hero, x: 0, y: 0, size, rot: (rand() - 0.5) * 0.1 });
    const half = (wide(main) * size) / 2;
    const ring = (list: number[], before: boolean) => {
      const n = list.length;
      list.forEach((i, k) => {
        const f = (k + 0.5) / n;
        const s = words[i].weight === 0.25 ? 0.62 : 0.82 + rand() * 0.34;
        // Before the word: from the left over the top. After it: from the right to below.
        const a = before ? Math.PI * (1.08 + 0.72 * f) : Math.PI * (0.02 + 0.78 * f);
        placed.push({
          word: words[i], idx: i, size: s, rot: (rand() - 0.5) * 0.24,
          x: Math.cos(a) * (half + (tall ? 0.5 : 1.7)) * (0.92 + rand() * 0.2),
          y: Math.sin(a) * (size * 0.5 + (tall ? 1.5 : 0.95)) * (0.95 + rand() * 0.2),
        });
      });
    };
    ring(words.map((_, i) => i).filter((i) => i < hero), true);
    ring(words.map((_, i) => i).filter((i) => i > hero), false);
    relax(placed, wide);
  } else if (setting === 'stairs') {
    const rowsN = Math.min(words.length, Math.max(2, Math.min(tall ? 6 : 4, Math.round(words.length / (tall ? 1.5 : 2)))));
    let at = 0;
    let y = 0;
    for (let r = 0; r < rowsN; r++) {
      const left = rowsN - r;
      const avg = (words.length - at) / left;
      const n = r === rowsN - 1 ? words.length - at : Math.max(1, Math.min(words.length - at - (left - 1), Math.round(avg + (rand() - 0.5) * avg)));
      const size = 0.74 + rand() * 0.95;
      const row = words.slice(at, at + n);
      const total = row.reduce((s, wd) => s + wide(wd) * size + 0.22 * size, 0);
      const shift = (r % 2 ? 1 : -1) * (tall ? 0.35 : 0.7 + rand() * 1.3);
      let x = shift - total / 2;
      y += size * 0.6;
      row.forEach((word, k) => {
        const len = wide(word) * size;
        placed.push({ word, idx: at + k, x: x + len / 2, y: y + (rand() - 0.5) * 0.16 * size, size, rot: (rand() - 0.5) * 0.07 });
        x += len + 0.22 * size;
      });
      shot.rules.push({ x0: shift - total / 2 - 0.4, x1: shift + total / 2 + 0.4 + rand() * 2, y: y + size * 0.66, at: row[0].chars[0].startSec - 0.2 });
      y += size * 0.6 + 0.3;
      at += n;
    }
  } else if (setting === 'ribbon') {
    let x = 0;
    words.forEach((word, i) => {
      const size = i === hero ? 1.9 : word.weight === 0.25 ? 0.62 : [0.82, 1.3, 1, 1.5][(i + Math.floor(shot.seed * 4)) % 4];
      const len = wide(word) * size;
      x += len / 2;
      placed.push({ word, idx: i, x, y: (i % 2 ? 0.62 : -0.5) * (0.6 + rand() * 0.7), size, rot: (rand() - 0.5) * 0.12 });
      x += len / 2 + 0.3 + rand() * 0.45;
    });
  } else if (setting === 'columns') {
    const n = Math.min(words.length, Math.max(2, Math.min(tall ? 4 : 6, Math.ceil(words.length / (tall ? 2.2 : 1.7)))));
    let at = 0;
    let x = 0;
    for (let c = 0; c < n; c++) {
      const take = Math.round((words.length - at) / (n - c));
      const col = words.slice(at, at + take);
      const has = hero >= at && hero < at + take;
      const size = has ? 1.5 : 0.8 + rand() * 0.4;
      x -= size * 0.62;
      let y = rand() * 1.9 + (c % 2) * 0.7;
      col.forEach((word, k) => {
        if (word.latin) {
          y += size * 0.5;
          placed.push({ word, idx: at + k, x, y, size: size * 0.62, rot: 0 });
          y += size * 0.65;
        } else {
          y += (word.chars.length * size * 1.04) / 2;
          placed.push({ word, idx: at + k, x, y, size, rot: 0, vertical: true });
          y += (word.chars.length * size * 1.04) / 2 + 0.16;
        }
      });
      x -= size * 0.62 + 0.34;
      at += take;
    }
  } else {
    // Poster: a few words fill the frame, then the next card
    let at = 0;
    while (at < words.length) {
      let to = at + 1;
      const t0 = words[at].chars[0].startSec;
      while (to < words.length && !words[to - 1].pause) {
        const long = words.slice(at, to).reduce((s, wd) => s + wd.chars.length * (wd.latin ? 0.5 : 1), 0);
        if (words[to].chars[0].startSec - t0 >= 1.25 && long >= 2) break;
        if (long >= (tall ? 6 : 8)) break;
        to++;
      }
      // Never leave one light word for a card of its own
      if (words.length - to === 1 && words[to].weight === 0.25) to++;
      const group = words.slice(at, to);
      const card = shot.cards.length;
      const lead = Math.floor(rand() * group.length);
      const sizes = group.map((wd, i) => (wd.weight === 0.25 ? 0.6 : i === lead ? 1.5 : 0.92 + rand() * 0.2));
      const total = group.reduce((s, wd, i) => s + wide(wd) * sizes[i] + 0.1, 0);
      const stack = group.length > 1 && total > (tall ? 2.6 : 6);
      const lines = stack ? [group.slice(0, Math.ceil(group.length / 2)), group.slice(Math.ceil(group.length / 2))] : [group];
      const lens = lines.map((ln, li) => ln.reduce((s, wd, i) => s + wide(wd) * sizes[(li ? lines[0].length : 0) + i] + 0.1, 0));
      const fit = Math.min((w * (tall ? 0.84 : 0.66)) / Math.max(...lens), (h * (stack ? 0.6 : 0.5)) / (stack ? 2.7 : 1.5));
      const cx = w * (0.5 + (rand() - 0.5) * (tall ? 0.04 : 0.16));
      const cy = h * (0.5 + (rand() - 0.5) * 0.12);
      const lean = (rand() - 0.5) * 0.2;
      let g = 0;
      lines.forEach((ln, li) => {
        let x = -lens[li] / 2 + (stack ? (li ? 0.5 : -0.5) : 0);
        ln.forEach((word) => {
          const size = sizes[g];
          const len = wide(word) * size;
          const px = (x + len / 2) * fit;
          const py = ((stack ? (li ? 0.74 : -0.74) : 0) + (1.2 - size) * 0.24) * fit;
          placed.push({
            word, idx: at + g, size: size * fit, rot: lean, card,
            x: cx + px * Math.cos(lean) - py * Math.sin(lean),
            y: cy + px * Math.sin(lean) + py * Math.cos(lean),
          });
          x += len + 0.1;
          g++;
        });
      });
      const next = to < words.length ? words[to].chars[0].startSec - 0.16 : endSec + 9;
      const all = words.map((wd) => wd.chars.map((c) => c.char).join(''));
      shot.cards.push({ start: card === 0 ? t0 - 9 : t0 - 0.16, end: next, cx, cy, flow: flow + (rand() - 0.5) * 0.5, ghost: Array.from(all[to % all.length])[0] });
      at = to;
    }
  }

  // Fit to the frame. Poster cards are already set in pixels; a ribbon runs out of it.
  if (setting !== 'poster') {
    let l = 1e9;
    let r = -1e9;
    let t = 1e9;
    let b = -1e9;
    for (const p of placed) {
      const a = p.vertical ? p.size * 0.5 : (wide(p.word) * p.size) / 2;
      const v = p.vertical ? (p.word.chars.length * p.size * 1.04) / 2 : p.size * 0.5;
      l = Math.min(l, p.x - a);
      r = Math.max(r, p.x + a);
      t = Math.min(t, p.y - v);
      b = Math.max(b, p.y + v);
    }
    const fitW = (w * (tall ? 0.88 : 0.82)) / (r - l);
    const fitH = (h * (tall ? 0.62 : 0.74)) / (b - t);
    const top = h * (tall ? 0.12 : 0.21);
    const k = setting === 'ribbon' ? Math.min(h * 0.19, w * 0.24) * scale : Math.min(fitW, fitH, Math.min(fitW, fitH, top) * Math.max(0.7, scale));
    const slackX = setting === 'ribbon' ? 0 : Math.max(0, w * 0.86 - (r - l) * k);
    const slackY = Math.max(0, h * 0.76 - (b - t) * k);
    const cx = w / 2 + (rand() - 0.5) * slackX * 0.7;
    const cy = h / 2 + (rand() - 0.5) * slackY * 0.6;
    for (const p of placed) {
      p.x = cx + (p.x - (l + r) / 2) * k;
      p.y = cy + (p.y - (t + b) / 2) * k;
      p.size *= k;
    }
    for (const q of shot.rules) {
      q.x0 = cx + (q.x0 - (l + r) / 2) * k;
      q.x1 = cx + (q.x1 - (l + r) / 2) * k;
      q.y = cy + (q.y - (t + b) / 2) * k;
    }
  }

  // Characters inside their words
  let way = Math.floor(rand() * ENTRANCES.length);
  placed.sort((a, b) => a.idx - b.idx);
  for (const p of placed) {
    way = (way + 1 + Math.floor(rand() * 3)) % ENTRANCES.length;
    const enter = p.word.chars.length > 3 && ENTRANCES[way] === 'slam' ? 'lift' : ENTRANCES[way];
    const n = p.word.chars.length;
    let along = p.vertical ? -(n * 1.04) / 2 : -wide(p.word) / 2;
    const loose = setting === 'scatter' || setting === 'hero' ? 1 : setting === 'poster' ? 0.25 : 0.5;
    p.word.chars.forEach((c, i) => {
      const step = p.vertical ? 1.04 : p.word.latin ? advance(c.char) : 1;
      const m = (along + step / 2) * p.size;
      along += step;
      const off = p.word.latin ? 0 : (rand() - 0.5) * 0.13 * loose * p.size;
      const cos = Math.cos(p.rot);
      const sin = Math.sin(p.rot);
      const lx = p.vertical ? off : m;
      const ly = p.vertical ? m : off;
      shot.glyphs.push({
        ...c,
        x: p.x + lx * cos - ly * sin,
        y: p.y + lx * sin + ly * cos,
        size: p.size * (p.word.latin ? 1 : 1 + (rand() - 0.5) * 0.12 * loose),
        rot: p.rot + (p.word.latin ? 0 : (rand() - 0.5) * 0.12 * loose),
        drift: (rand() - 0.5) * 0.36 * loose * (p.word.latin ? 0.25 : 1),
        enter,
        dir: (i + p.idx) % 2 ? 1 : -1,
        word: p.idx,
        hero: p.idx === hero,
        card: p.card ?? 0,
      });
    });
  }
  return shot;
}

/** Pushes words apart until no two overlap. */
function relax(list: Placed[], wide: (wd: Word) => number): void {
  for (let pass = 0; pass < 60; pass++) {
    let moved = false;
    for (let i = 1; i < list.length; i++)
      for (let k = 0; k < i; k++) {
        const a = list[i];
        const b = list[k];
        const ox = (wide(a.word) * a.size + wide(b.word) * b.size) / 2 + 0.3 - Math.abs(a.x - b.x);
        const oy = (a.size + b.size) / 2 + 0.24 - Math.abs(a.y - b.y);
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        const share = k === 0 ? 1 : 0.5;
        if (oy < ox) {
          const s = a.y >= b.y ? 1 : -1;
          a.y += s * oy * share;
          if (k) b.y -= s * oy * 0.5;
        } else {
          const s = a.x >= b.x ? 1 : -1;
          a.x += s * ox * share;
          if (k) b.x -= s * ox * 0.5;
        }
      }
    if (!moved) return;
  }
}

// ------------------------------------------------------------------ motion

export const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x);
export const smooth = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
export const expoOut = (x: number) => (x >= 1 ? 1 : x <= 0 ? 0 : 1 - Math.pow(2, -10 * x));
export const inOut = (x: number) => {
  const t = clamp01(x);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};
/** A damped spring let go at 0, on its way to 1. */
export function spring(t: number, speed: number, damping: number): number {
  if (t <= 0) return 0;
  const wd = speed * Math.sqrt(1 - damping * damping);
  return 1 - Math.exp(-damping * speed * t) * (Math.cos(wd * t) + ((damping * speed) / wd) * Math.sin(wd * t));
}

export interface KPose {
  dx: number;
  dy: number;
  sx: number;
  sy: number;
  rot: number;
  alpha: number;
  blur: number;
  /** Trail behind a fast glyph: direction and strength */
  trail: number;
  /** 0..1, being sung */
  sung: number;
}

export const LEAD = 0.13;

export function pose(g: KGlyph, t: number, amount: number): KPose | null {
  const a = t - (g.startSec - LEAD);
  if (a <= 0) return null;
  const p: KPose = { dx: 0, dy: 0, sx: 1, sy: 1, rot: 0, alpha: clamp01(a / 0.1), blur: 0, trail: 0, sung: 0 };
  const e = spring(a, 13.5, 0.62);
  const soft = spring(a, 11, 0.8);
  const left = 1 - e;
  switch (g.enter) {
    case 'focus':
      p.sx = p.sy = 0.45 + 0.55 * e;
      p.blur = 1 - smooth(a / 0.3);
      p.dx = 0.5 * g.dir * (1 - soft);
      p.dy = 0.3 * (1 - soft);
      p.rot = 0.35 * left * g.dir;
      break;
    case 'fall': {
      const f = clamp01(a / 0.24);
      const b = Math.max(0, a - 0.24);
      p.dy = -1.9 * (1 - f * f) - 0.22 * Math.abs(Math.sin(b * 11)) * Math.exp(-b * 7);
      const sq = a > 0.24 ? Math.exp(-b * 9) * Math.cos(b * 20) : -0.6 * f;
      p.sy = 1 - 0.3 * sq;
      p.sx = 1 + 0.2 * sq;
      break;
    }
    case 'lift':
      p.dy = 1.35 * left;
      p.sy = 1 + 0.5 * Math.max(0, 1 - soft);
      p.sx = 1 - 0.22 * Math.max(0, 1 - soft);
      p.blur = 0.5 * (1 - smooth(a / 0.2));
      break;
    case 'swing': {
      // Hangs from its upper corner and swings in
      const s = Math.exp(-a * 5.2) * Math.cos(a * 11);
      p.rot = 1.5 * s * g.dir;
      p.dx = Math.sin(p.rot) * 0.42;
      p.dy = -(1 - Math.cos(p.rot)) * 0.42;
      p.sx = p.sy = 0.7 + 0.3 * soft;
      break;
    }
    case 'slam': {
      const f = clamp01(a / 0.17);
      const b = Math.max(0, a - 0.17);
      p.sx = p.sy = 1 + 1.9 * (1 - f * f) - (a > 0.17 ? 0.12 * Math.exp(-b * 9) * Math.cos(b * 24) : 0);
      p.blur = 0.8 * (1 - f);
      p.rot = 0.22 * (1 - f) * g.dir;
      break;
    }
    case 'slide':
      p.dx = 2.6 * g.dir * (1 - expoOut(a / 0.5));
      p.trail = p.dx;
      p.sx = 1 + 0.35 * (1 - expoOut(a / 0.4));
      break;
    case 'unfold':
      p.sx = Math.max(0.02, spring(a, 14, 0.5));
      p.rot = 0.12 * left * g.dir;
      break;
    default:
      p.sy = Math.max(0.02, spring(a, 14, 0.5));
      p.dy = 0.5 * (1 - p.sy);
  }
  // Sung: larger and lit, then it lets go
  const end = Math.max(g.endSec, g.startSec + 0.28);
  p.sung = smooth(a / 0.16) * (1 - smooth((t - end) / 0.5));
  const swell = 1 + 0.26 * p.sung * amount;
  p.sx *= swell;
  p.sy *= swell;
  // Afterwards it keeps turning, too slowly to notice, for as long as it is there
  const after = Math.max(0, t - end);
  p.rot += g.drift * (1 - Math.exp(-after * 0.28)) * amount;
  p.dy += 0.03 * Math.sin(t * 1.1 + g.x * 0.013) * amount;
  return p;
}
