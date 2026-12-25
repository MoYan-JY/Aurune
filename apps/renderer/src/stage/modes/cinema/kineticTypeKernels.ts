// SPDX-License-Identifier: GPL-3.0-only

/**
 * Aurune「巨字行镜 · Kinetic Type」pure kernels (no DOM, no wall clock, no randomness).
 * Each line becomes a few beats - whole words with a start time - and the camera, the page and the
 * letters all move on curves of the song position alone, so seeking and export repeat exactly.
 */
import type { EvaluatedCharState } from '../../core/lyricTokenEngine';
import { clamp01 } from './cinemaModeKernels';
import { finite } from './glyphFxKernels';

const CJK_RE = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff66-\uff9f]/;
const INK_RE = /[\p{L}\p{N}]/u;
/** Words that carry no picture of their own: never set large, never left to stand alone */
const LIGHT_RE = /^(?:a|an|and|as|at|but|by|for|from|in|is|it|of|on|or|so|that|the|to|with|[\u7684\u4e86\u7740\u8fc7\u5417\u5462\u5427\u4eec\u5f97\u5730\u4e4b\u4e5f\u90fd\u5c31\u800c\u4e0e\u548c\u628a\u88ab\u5728\u662f\u8fd9\u90a3])$/i;
/** Particles that lean on the word before them */
const TAIL_RE = /^[\u7684\u4e86\u7740\u8fc7\u5417\u5462\u5427\u4eec\u5f97\u5730\u4e4b]/;
/** Words that reach for the one after them */
const LEAD_RE = /^(?:a|an|and|as|at|but|by|for|from|in|of|or|the|to|with|my|your|[\u628a\u88ab\u5728\u4ece\u5411\u5bf9\u548c\u4e0e\u7ed9\u4e00\u90fd\u4e5f\u5c31\u8fd8\u53c8\u518d\u4e0d]|[\u8fd9\u90a3\u6bcf\u51e0].?)$/i;
const PAUSE_RE = /[,.;:!?\u3001\u3002\uff0c\uff01\uff1f\uff1b\uff1a\u2026\u2014]/;

export interface WordGroup {
  /** Grapheme range inside the line, without surrounding spaces and pauses */
  from: number;
  to: number;
  /** Sum of the measured advances */
  width: number;
  /** Holds nothing but a function word */
  light?: boolean;
}

/** Grapheme positions where a word starts. CJK falls back to single characters without a segmenter. */
function wordStarts(chars: readonly string[]): Set<number> {
  const starts = new Set<number>([0]);
  const offsets = new Map<number, number>();
  let at = 0;
  chars.forEach((c, i) => {
    offsets.set(at, i);
    at += c.length;
  });
  type Segmenter = { segment(text: string): Iterable<{ index: number }> };
  const Seg = (Intl as unknown as { Segmenter?: new (l: string, o: { granularity: string }) => Segmenter }).Segmenter;
  if (Seg) {
    for (const s of new Seg('zh', { granularity: 'word' }).segment(chars.join(''))) {
      const i = offsets.get(s.index);
      if (i !== undefined) starts.add(i);
    }
  }
  for (let i = 1; i < chars.length; i++) {
    const split = !Seg && (CJK_RE.test(chars[i]) || CJK_RE.test(chars[i - 1]));
    if (/\s/.test(chars[i - 1]) || split) starts.add(i);
    if (!INK_RE.test(chars[i])) starts.delete(i);
  }
  return starts;
}

/**
 * Splits a line into at most `maxGroups` groups of whole words, each near `targetEm` wide.
 * Punctuation is the preferred place to break. Depends on the text alone, never on the time.
 */
export function splitWordGroups(
  chars: readonly string[],
  advances: readonly number[],
  targetEm: number,
  maxGroups: number
): WordGroup[] {
  const starts = [...wordStarts(chars)].sort((a, b) => a - b);
  const words = starts
    .map((from, k) => {
      const end = starts[k + 1] ?? chars.length;
      let a = from;
      let b = end;
      while (a < b && !INK_RE.test(chars[a])) a++;
      while (b > a && !INK_RE.test(chars[b - 1])) b--;
      let width = 0;
      for (let i = a; i < b; i++) width += Math.max(0.1, finite(advances[i], 1));
      const text = chars.slice(a, b).join('');
      return { from: a, to: b, width, text, cjk: CJK_RE.test(text), pause: chars.slice(b, end).some((c) => PAUSE_RE.test(c)) };
    })
    .filter((w) => w.to > w.from);
  const n = words.length;
  if (n === 0) return [];
  const total = words.reduce((s, w) => s + w.width, 0);
  const groups = Math.max(1, Math.min(n, maxGroups, Math.round(total / Math.max(0.5, targetEm))));
  const ideal = total / groups;
  // Segmenters may cut 这场 in two, so a measure word still counts as reaching with the word before it
  const reaches = (i: number) => LEAD_RE.test(words[i].text) || (i > 0 && words[i].text.length === 1 && /^[\u8fd9\u90a3\u6bcf\u51e0]$/.test(words[i - 1].text));
  // Fewest ragged widths overall; cost[g][k] = best way to set the first k words in g groups
  const cost = Array.from({ length: groups + 1 }, () => new Array<number>(n + 1).fill(Infinity));
  const back = Array.from({ length: groups + 1 }, () => new Array<number>(n + 1).fill(0));
  cost[0][0] = 0;
  for (let g = 1; g <= groups; g++) {
    for (let k = g; k <= n; k++) {
      let width = 0;
      for (let a = k - 1; a >= g - 1; a--) {
        width += words[a].width;
        const inner = words.slice(a, k - 1).filter((w) => w.pause).length;
        const len = words[k - 1].to - words[a].from;
        // Verse is read in pairs, so an odd group only wins when the words ask for it
        const odd = words[a].cjk && words[k - 1].cjk && len % 2 ? (len > 1 ? 0.2 : 0.35) : 0;
        const weak = (a > 0 && TAIL_RE.test(words[a].text) ? 0.8 : 0) + (k - a === 1 && LIGHT_RE.test(words[a].text) ? 0.7 : 0) + (k < n && reaches(k - 1) ? 0.6 : 0);
        const c = cost[g - 1][a] + ((width - ideal) / ideal) ** 2 + inner * 0.6 + odd + weak;
        if (c < cost[g][k]) {
          cost[g][k] = c;
          back[g][k] = a;
        }
      }
    }
  }
  const out: WordGroup[] = [];
  // One group fewer when that spares a word from being torn off
  const best = groups > 2 && cost[groups - 1][n] < cost[groups][n] ? groups - 1 : groups;
  for (let g = best, k = n; g > 0; g--) {
    const a = back[g][k];
    let width = 0;
    for (let i = words[a].from; i < words[k - 1].to; i++) width += Math.max(0.1, finite(advances[i], 1));
    out.unshift({ from: words[a].from, to: words[k - 1].to, width, light: k - a === 1 && LIGHT_RE.test(words[a].text) });
    k = a;
  }
  return out;
}

/** One group of a line is set large. The choice rotates with the line and avoids very wide groups. */
export function headlineGroup(groups: readonly WordGroup[], lineIdx: number): number {
  if (groups.length < 2) return 0;
  const order = groups.map((g, i) => ({ i, rank: g.width + ((i * 7 + lineIdx * 5) % 4) * 0.55 + (g.light || g.width < 1.2 ? 9 : 0) }));
  order.sort((a, b) => a.rank - b.rank || a.i - b.i);
  return order[0].i;
}

export interface Beat {
  /** Grapheme range inside the line, without surrounding spaces and pauses */
  from: number;
  to: number;
  startMs: number;
  /** When its last letter ends */
  endMs: number;
  /** Sum of the measured advances, em */
  width: number;
  /** The one word of the line that is set larger or in the second colour */
  hero: boolean;
}

/**
 * Cuts a line into beats of whole words. Neighbours sung faster than `minHoldMs` are joined as long
 * as they stay below `maxEm`, so the camera never has to chase single syllables.
 */
export function planBeats(
  chars: readonly EvaluatedCharState[],
  advances: readonly number[],
  lineIdx: number,
  targetEm: number,
  maxEm: number,
  minHoldMs = 640
): Beat[] {
  const groups = splitWordGroups(chars.map((c) => c.char), advances, targetEm, 9);
  const beats: Beat[] = [];
  for (const g of groups) {
    const beat = { from: g.from, to: g.to, startMs: chars[g.from].startMs, endMs: chars[g.to - 1].endMs, width: g.width, hero: false };
    const last = beats[beats.length - 1];
    const joined = last ? last.width + beat.width + (g.from > last.to ? 0.3 : 0) : 0;
    if (last && joined <= maxEm && beat.startMs - last.startMs < minHoldMs) {
      last.to = beat.to;
      last.endMs = beat.endMs;
      last.width = joined;
    } else beats.push(beat);
  }
  if (beats.length > 1) {
    const hero = headlineGroup(beats.map((b, i) => ({ from: b.from, to: b.to, width: b.width, light: groups.some((g) => g.light && g.from === b.from && g.to === beats[i].to) })), lineIdx);
    beats[hero].hero = true;
  } else if (beats.length === 1) beats[0].hero = true;
  return beats;
}

/** A thrown camera: leaves at once, covers most of the way early, then glides to a stop. */
export function whip(t: number): number {
  const v = clamp01(finite(t, 0)) ** 0.66;
  return v * v * v * (v * (v * 6 - 15) + 10);
}

/** 0..1 with a small overshoot, for letters that land with weight. */
export function land(t: number, over = 1.2): number {
  const v = clamp01(finite(t, 0)) - 1;
  return 1 + (over + 1) * v * v * v + over * v * v;
}

export interface TrackKey {
  /** The move towards this key begins here... */
  ms: number;
  /** ...and takes this long */
  dur: number;
  v: readonly number[];
}

/**
 * Follows timed keys. Every move keeps its own curve and overlapping moves add up, so a quick word
 * bends the camera path instead of cutting it short.
 */
export function trackKeys(keys: readonly TrackKey[], nowMs: number): number[] {
  if (keys.length === 0) return [];
  const out = [...keys[0].v];
  for (let k = 1; k < keys.length; k++) {
    if (keys[k].ms >= nowMs) break;
    const e = whip((nowMs - keys[k].ms) / Math.max(1, keys[k].dur));
    for (let i = 0; i < out.length; i++) out[i] += (keys[k].v[i] - keys[k - 1].v[i]) * e;
  }
  return out;
}

/** Start and length of the camera move towards each beat. It leads the voice a little. */
export function beatMoves(beats: readonly Beat[], longestMs: number, leadMs = 170): Array<{ ms: number; dur: number }> {
  return beats.map((b, i) => {
    const hold = (beats[i + 1]?.startMs ?? b.endMs + 600) - b.startMs;
    return { ms: b.startMs - leadMs, dur: Math.max(340, Math.min(longestMs, hold * 0.95)) };
  });
}

/**
 * Progress 0..1 of one line pushing the last one away around `boundaryMs`. It uses the rest before
 * the new line when there is one, and shortens between very short lines.
 */
export function evalShove(nowMs: number, boundaryMs: number, restMs: number, totalMs: number, shortestLineMs: number): number {
  const { start, end } = shoveWindow(boundaryMs, restMs, totalMs, shortestLineMs);
  return clamp01((finite(nowMs, 0) - start) / (end - start));
}

/** When that hand-over begins and ends. */
export function shoveWindow(boundaryMs: number, restMs: number, totalMs: number, shortestLineMs: number): { start: number; end: number } {
  const total = Math.max(240, Math.min(totalMs, finite(shortestLineMs, 9e9) * 0.45));
  const start = finite(boundaryMs, 0) - Math.min(total * 0.6, Math.max(0, finite(restMs, 0)) * 0.85);
  return { start, end: start + total };
}

export interface PosterRow {
  /** Beat range on this row */
  from: number;
  to: number;
  px: number;
  /** Middle of the row and its left edge, inside the rectangle */
  y: number;
  left: number;
  width: number;
}

/**
 * Sets the beats of a line as a poster: every row runs the full measure, so short words turn huge
 * beside long ones. Picks the break that fills the rectangle best.
 */
export function posterRows(widths: readonly number[], w: number, h: number, options: { gap?: number; leading?: number; maxPx?: number } = {}): PosterRow[] {
  const n = widths.length;
  if (n === 0 || !(w > 0) || !(h > 0)) return [];
  const gap = options.gap ?? 0.34;
  const leading = options.leading ?? 1.08;
  const maxPx = options.maxPx ?? h * 0.62;
  let best: { score: number; rows: Array<[number, number]>; sizes: number[]; scale: number } | null = null;
  for (let mask = 0; mask < 1 << Math.min(8, n - 1); mask++) {
    const rows: Array<[number, number]> = [];
    let from = 0;
    for (let i = 0; i < n; i++) {
      if (i === n - 1 || mask & (1 << i)) {
        rows.push([from, i + 1]);
        from = i + 1;
      }
    }
    const em = rows.map(([a, b]) => widths.slice(a, b).reduce((s, x) => s + x, 0) + (b - a - 1) * gap);
    const sizes = em.map((x) => Math.min(maxPx, w / Math.max(0.4, x)));
    const tall = sizes.reduce((s, x) => s + x * leading, 0);
    const scale = Math.min(1, h / tall);
    const area = sizes.reduce((s, x, i) => s + x * x * em[i], 0) * scale * scale;
    const contrast = Math.max(...sizes) / Math.min(...sizes);
    // Slabs of very different size read as one poster only up to a point
    const score = (area / (w * h)) * (1 + 0.16 * Math.min(1, contrast - 1) - 0.12 * Math.max(0, contrast - 2.4));
    if (!best || score > best.score) best = { score, rows, sizes, scale };
  }
  const { rows, sizes, scale } = best!;
  const out: PosterRow[] = [];
  let y = (h - sizes.reduce((s, x) => s + x * scale * leading, 0)) / 2;
  rows.forEach(([a, b], r) => {
    const px = sizes[r] * scale;
    const width = (widths.slice(a, b).reduce((s, x) => s + x, 0) + (b - a - 1) * gap) * px;
    out.push({ from: a, to: b, px, y: y + (px * leading) / 2, left: (w - width) / 2, width });
    y += px * leading;
  });
  return out;
}

/** Repeatable value 0..1 for a grid position. */
export function hash01(a: number, b = 0, c = 0): number {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
