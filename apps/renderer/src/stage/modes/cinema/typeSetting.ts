// SPDX-License-Identifier: GPL-3.0-only

/** Setting helpers of the 百变活字 stages: words to slabs, slabs to rows, rows to the frame, slabs to glyphs. */

import { smooth, type TimedChar, type Word } from './movableType';

export type Advance = (ch: string) => number;

/** A word at a place. Size 1 = one em; x and y are its middle. */
export interface Slab {
  word: Word;
  idx: number;
  x: number;
  y: number;
  size: number;
  rot: number;
  /** Set downwards, one character under the other */
  down?: boolean;
}

export interface Spot extends TimedChar {
  x: number;
  y: number;
  size: number;
  rot: number;
  word: number;
  /** Place inside the word, and how many there are */
  at: number;
  of: number;
  order: number;
  seed: number;
  hero: boolean;
}

export const emWidth = (word: Word, advance: Advance): number => word.chars.reduce((s, c) => s + (word.latin ? advance(c.char) : 1), 0);

export const wordText = (word: Word): string => word.chars.map((c) => c.char).join('');

/** The word that carries the sentence. */
export function heroOf(words: readonly Word[]): number {
  let hero = 0;
  words.forEach((wd, i) => {
    if (wd.weight + i * 0.001 > words[hero].weight) hero = i;
  });
  return hero;
}

/** Breaks words into rows no wider than `per` em; every row starts at x = 0 and lies on y = 0. */
export function toRows(words: readonly Word[], size: (i: number) => number, per: number, gap: number, advance: Advance): Slab[][] {
  const rows: Slab[][] = [[]];
  let x = 0;
  words.forEach((word, idx) => {
    const s = size(idx);
    const len = emWidth(word, advance) * s;
    if (x > 0 && x + len > per) {
      rows.push([]);
      x = 0;
    }
    rows[rows.length - 1].push({ word, idx, x: x + len / 2, y: 0, size: s, rot: 0 });
    x += len + gap * (word.latin ? 1.5 : 1);
  });
  return rows;
}

/** Row width that gives a sentence of this length a good shape for the frame. */
export function rowWidth(words: readonly Word[], advance: Advance, w: number, h: number, wide = 4.4): number {
  const total = words.reduce((s, wd) => s + emWidth(wd, advance), 0);
  const longest = Math.max(...words.map((wd) => emWidth(wd, advance)));
  return Math.max(longest * 1.05, 2.4, Math.sqrt(total * wide * Math.min(1.4, (w / h) * 0.62)));
}

export interface Bounds {
  l: number;
  r: number;
  t: number;
  b: number;
}

export function boundsOf(slabs: readonly Slab[], advance: Advance): Bounds {
  const o = { l: 1e9, r: -1e9, t: 1e9, b: -1e9 };
  for (const p of slabs) {
    const len = (p.down ? p.word.chars.length * 1.04 : emWidth(p.word, advance)) * p.size;
    const c = Math.abs(Math.cos(p.rot));
    const s = Math.abs(Math.sin(p.rot));
    const [a, b] = p.down ? [p.size / 2, len / 2] : [len / 2, p.size / 2];
    const hw = a * c + b * s;
    const hh = a * s + b * c;
    o.l = Math.min(o.l, p.x - hw);
    o.r = Math.max(o.r, p.x + hw);
    o.t = Math.min(o.t, p.y - hh);
    o.b = Math.max(o.b, p.y + hh);
  }
  return o;
}

/** Scales to a box around (cx, cy), no larger than `most` px per em. Returns the px of one em. */
export function fitSlabs(slabs: Slab[], box: { cx: number; cy: number; w: number; h: number }, most: number, advance: Advance): number {
  if (!slabs.length) return 1;
  const o = boundsOf(slabs, advance);
  const k = Math.min(box.w / (o.r - o.l), box.h / (o.b - o.t), most);
  for (const p of slabs) {
    p.x = box.cx + (p.x - (o.l + o.r) / 2) * k;
    p.y = box.cy + (p.y - (o.t + o.b) / 2) * k;
    p.size *= k;
  }
  return k;
}

export function toSpots(slabs: readonly Slab[], advance: Advance, rand: () => number, hero: number, loose = 0): Spot[] {
  const out: Spot[] = [];
  [...slabs]
    .sort((a, b) => a.idx - b.idx)
    .forEach((p) => {
      const n = p.word.chars.length;
      let along = p.down ? -(n * 1.04) / 2 : -emWidth(p.word, advance) / 2;
      const c = Math.cos(p.rot);
      const s = Math.sin(p.rot);
      p.word.chars.forEach((ch, i) => {
        const step = p.down ? 1.04 : p.word.latin ? advance(ch.char) : 1;
        const m = (along + step / 2) * p.size;
        along += step;
        const off = p.word.latin ? 0 : (rand() - 0.5) * loose * p.size;
        const [lx, ly] = p.down ? [off, m] : [m, off];
        out.push({
          ...ch,
          x: p.x + lx * c - ly * s,
          y: p.y + lx * s + ly * c,
          size: p.size,
          rot: p.rot + (p.word.latin ? 0 : (rand() - 0.5) * loose),
          word: p.idx,
          at: i,
          of: n,
          order: out.length,
          seed: rand(),
          hero: p.idx === hero,
        });
      });
    });
  return out;
}

/** 0..1, the character is being sung. Never shorter than a third of a second, however fast the voice. */
export function singing(g: TimedChar, t: number, lead = 0.1, tail = 0.45): number {
  const end = Math.max(g.endSec, g.startSec + 0.28);
  return smooth((t - g.startSec + lead) / 0.16) * (1 - smooth((t - end) / tail));
}
