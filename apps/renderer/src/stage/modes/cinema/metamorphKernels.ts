// SPDX-License-Identifier: GPL-3.0-only

/**
 * Aurune「字形幻变 · Glyph Metamorphosis」pure kernels (no DOM, no wall clock, no randomness).
 * Everything here is a function of lyric time + seeds, so live playback, seeking and offline
 * video export always land on the same picture.
 */
import type { EvaluatedCharState } from '../../core/lyricTokenEngine';
import { parseHexRgb } from '../stageModeUtils';
import { clamp01 } from './cinemaModeKernels';
import { estimateCharAdvanceRatio, finite } from './glyphFxKernels';

// ---------------------------------------------------------------------------
// Lyric units: one CJK syllable, or one whole word for alphabetic scripts
// ---------------------------------------------------------------------------

const CJK_UNIT_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;
const WORD_CHAR_RE = /[\p{L}\p{M}\p{N}'’]/u;
const VISIBLE_RE = /[\p{L}\p{M}\p{N}\p{S}\p{Extended_Pictographic}]/u;

export interface LyricUnit {
  index: number;
  text: string;
  /** Inclusive / exclusive grapheme range inside the line */
  from: number;
  to: number;
  startMs: number;
  endMs: number;
  /** Seconds since this unit was struck; -1 while it is still ahead */
  ageSec: number;
  /** Seconds since this unit finished; -1 while it is not finished */
  releaseSec: number;
  isActive: boolean;
  isSung: boolean;
}

export function buildLyricUnits(chars: readonly EvaluatedCharState[], effectiveMs: number): LyricUnit[] {
  const units: LyricUnit[] = [];
  const now = finite(effectiveMs, 0);
  let i = 0;
  while (i < chars.length) {
    const ch = chars[i].char;
    if (!VISIBLE_RE.test(ch)) {
      i++;
      continue;
    }
    let to = i + 1;
    if (!CJK_UNIT_RE.test(ch) && WORD_CHAR_RE.test(ch)) {
      while (to < chars.length && WORD_CHAR_RE.test(chars[to].char) && !CJK_UNIT_RE.test(chars[to].char)) to++;
    }
    let text = '';
    for (let k = i; k < to; k++) text += chars[k].char;
    const startMs = finite(chars[i].startMs, 0);
    const endMs = Math.max(startMs + 15, finite(chars[to - 1].endMs, startMs + 15));
    units.push({
      index: units.length,
      text,
      from: i,
      to,
      startMs,
      endMs,
      ageSec: now >= startMs ? (now - startMs) / 1000 : -1,
      releaseSec: now >= endMs ? (now - endMs) / 1000 : -1,
      isActive: now >= startMs && now < endMs,
      isSung: now >= endMs,
    });
    i = to;
  }
  return units;
}

/** Last unit already struck; 0 before the first one so a scene always has something to show. */
export function currentUnitIndex(units: readonly LyricUnit[]): number {
  let cur = 0;
  for (let i = 0; i < units.length; i++) if (units[i].ageSec >= 0) cur = i;
  return cur;
}

/**
 * Before the first line and on instrumental tracks there is no singing to follow, so the title is
 * played as a slow loop instead of freezing the stage.
 */
export function synthesizeTitleChars(
  graphemes: readonly string[],
  timeSec: number
): { chars: EvaluatedCharState[]; effectiveMs: number } {
  const stepMs = 460;
  const total = graphemes.length * stepMs + 2600;
  const now = ((Math.max(0, finite(timeSec, 0)) * 1000) % total) + 0.001;
  const chars = graphemes.map((char, i): EvaluatedCharState => {
    const startMs = i * stepMs;
    const endMs = startMs + stepMs;
    return {
      char,
      startMs,
      endMs,
      progress01: clamp01((now - startMs) / stepMs),
      isActive: now >= startMs && now < endMs,
      isSung: now >= endMs,
      onsetPulse01: now >= startMs && now - startMs < 115 ? 1 - (now - startMs) / 115 : 0,
    };
  });
  return { chars, effectiveMs: now };
}

/** Breaks a sequence into `rows` contiguous groups with the smallest possible widest group. */
export function balancedBreak(widths: readonly number[], rows: number): Array<[number, number]> {
  const n = widths.length;
  if (n === 0) return [];
  const want = Math.max(1, Math.min(n, Math.floor(rows)));
  let lo = Math.max(...widths);
  let hi = widths.reduce((a, b) => a + b, 0);
  const count = (cap: number): number => {
    let c = 1;
    let sum = 0;
    for (const w of widths) {
      if (sum + w > cap + 1e-6 && sum > 0) {
        c++;
        sum = 0;
      }
      sum += w;
    }
    return c;
  };
  for (let it = 0; it < 26; it++) {
    const mid = (lo + hi) / 2;
    if (count(mid) <= want) hi = mid;
    else lo = mid;
  }
  // Among all breaks no wider than that, take the most even one, so no last row holds a lone word
  const cap = hi + 1e-4;
  let bestCost = Infinity;
  let bestRows = want;
  let layer: number[] = new Array(n + 1).fill(Infinity);
  layer[0] = 0;
  const cuts: number[][] = [];
  for (let r = 1; r <= want; r++) {
    const next: number[] = new Array(n + 1).fill(Infinity);
    const from: number[] = new Array(n + 1).fill(0);
    for (let e = 1; e <= n; e++) {
      let sum = 0;
      for (let b = e - 1; b >= 0; b--) {
        sum += widths[b];
        if (sum > cap) break;
        const cost = layer[b] + sum * sum;
        if (cost < next[e]) {
          next[e] = cost;
          from[e] = b;
        }
      }
    }
    cuts.push(from);
    if (next[n] < bestCost) {
      bestCost = next[n];
      bestRows = r;
    }
    layer = next;
  }
  const out: Array<[number, number]> = [];
  let end = n;
  for (let r = bestRows; r > 0 && end > 0; r--) {
    const b = cuts[r - 1][end];
    out.unshift([b, end]);
    end = b;
  }
  return out.length > 0 ? out : [[0, n]];
}

// ---------------------------------------------------------------------------
// Large-scale line layout (size contrast, wrapped rows, vertical columns)
// ---------------------------------------------------------------------------

export interface MetaRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface MetaGlyphBox {
  /** Grapheme index inside the line */
  index: number;
  char: string;
  x: number;
  y: number;
  fontPx: number;
  row: number;
  hero: boolean;
}

export interface MetaLineLayoutOptions {
  maxPx: number;
  /** Per-grapheme size multiplier (1 = body, 1.5+ = headline) */
  scales?: readonly number[];
  advances?: readonly number[];
  vertical?: boolean;
  letterGapEm?: number;
  lineHeightEm?: number;
  /** Shifts alternate rows sideways, as a fraction of the free space */
  stagger?: number;
}

/**
 * Picks the row count that yields the largest type inside `rect`. Words are never broken, spaces
 * at row ends take no room, and every box stays inside the rectangle.
 */
export function layoutMetaLine(
  chars: readonly EvaluatedCharState[],
  rect: MetaRect,
  options: MetaLineLayoutOptions
): MetaGlyphBox[] {
  const n = chars.length;
  if (n === 0) return [];
  const gap = finite(options.letterGapEm, 0.06);
  const lineH = Math.max(1, finite(options.lineHeightEm, 1.22));
  const vertical = Boolean(options.vertical);
  const scaleOf = (i: number) => Math.max(0.4, finite(options.scales?.[i], 1));
  const advOf = (i: number) => {
    const a = options.advances?.[i];
    const ratio = vertical ? 1 : a !== undefined && Number.isFinite(a) ? a : estimateCharAdvanceRatio(chars[i].char);
    return (Math.max(0.2, ratio) + gap) * scaleOf(i);
  };

  // Unbreakable runs: a word (with its trailing punctuation) or a single CJK grapheme
  const runs: Array<{ from: number; to: number; w: number }> = [];
  for (let i = 0; i < n; i++) {
    const ch = chars[i].char;
    const prev = i > 0 ? chars[i - 1].char : '';
    const glue =
      runs.length > 0 &&
      !/\s/.test(prev) &&
      ((WORD_CHAR_RE.test(ch) && !CJK_UNIT_RE.test(ch) && WORD_CHAR_RE.test(prev) && !CJK_UNIT_RE.test(prev)) ||
        !VISIBLE_RE.test(ch));
    if (glue) {
      const r = runs[runs.length - 1];
      r.to = i + 1;
      r.w += advOf(i);
    } else {
      runs.push({ from: i, to: i + 1, w: advOf(i) });
    }
  }

  const along = vertical ? rect.height : rect.width;
  const across = vertical ? rect.width : rect.height;
  const widths = runs.map((r) => r.w);
  let best: { px: number; rows: Array<[number, number]>; heights: number[] } | null = null;
  // Columns shorter than four characters would read as a reversed row
  const maxRows = vertical ? Math.max(1, Math.floor(runs.length / 4)) : 5;
  for (let rows = 1; rows <= Math.min(maxRows, runs.length); rows++) {
    const groups = balancedBreak(widths, rows);
    const heights = groups.map(([a, b]) => {
      let m = 0.6;
      for (let r = a; r < b; r++) for (let i = runs[r].from; i < runs[r].to; i++) m = Math.max(m, scaleOf(i));
      return m * lineH;
    });
    const widest = Math.max(...groups.map(([a, b]) => widths.slice(a, b).reduce((x, y) => x + y, 0)));
    const tall = heights.reduce((x, y) => x + y, 0);
    const px = Math.min(options.maxPx, along / widest, across / tall);
    if (!best || px > best.px * 1.04) best = { px, rows: groups, heights };
  }
  const pick = best!;
  const px = pick.px;

  const tallPx = pick.heights.reduce((x, y) => x + y, 0) * px;
  const out: MetaGlyphBox[] = [];
  let cursor = (across - tallPx) / 2;
  pick.rows.forEach(([a, b], row) => {
    const rowH = pick.heights[row] * px;
    let rowW = 0;
    for (let r = a; r < b; r++) rowW += widths[r] * px;
    const free = Math.max(0, along - rowW);
    const lean = pick.rows.length > 1 ? (row % 2 === 0 ? -1 : 1) * clamp01(finite(options.stagger, 0)) * free * 0.5 : 0;
    let pos = free / 2 + lean;
    for (let r = a; r < b; r++) {
      for (let i = runs[r].from; i < runs[r].to; i++) {
        const adv = advOf(i) * px;
        const mainPos = pos + adv / 2;
        // Vertical text runs right to left, as in traditional CJK setting
        const x = vertical ? rect.left + across - cursor - rowH / 2 : rect.left + mainPos;
        const y = vertical ? rect.top + mainPos : rect.top + cursor + rowH / 2;
        out.push({ index: i, char: chars[i].char, x, y, fontPx: px * scaleOf(i), row, hero: scaleOf(i) > 1.2 });
        pos += adv;
      }
    }
    cursor += rowH;
  });
  return out;
}

// ---------------------------------------------------------------------------
// Motion envelopes
// ---------------------------------------------------------------------------

/** Damped oscillation around 0, starting at 1 (compass needle settling). */
export function evalNeedleSwing(ageSec: number): number {
  const t = Math.max(0, finite(ageSec, 0));
  return Math.exp(-5.4 * t) * Math.cos(21 * t);
}

/** Time a morph may take without swallowing the next syllable when the singer is fast. */
export function morphDurationSec(prevStartMs: number, startMs: number, idealSec: number): number {
  const gap = Math.max(0, finite(startMs, 0) - finite(prevStartMs, 0)) / 1000;
  return Math.max(0.09, Math.min(idealSec, gap > 0 ? gap * 0.85 : idealSec));
}

/** Smooth interpolation across five frequency bands, `u` in [0..1] from bass to air. */
export function sampleBandCurve(
  bands: readonly [number, number, number, number, number],
  u: number
): number {
  const x = clamp01(finite(u, 0)) * 4;
  const i = Math.min(3, Math.floor(x));
  const f = x - i;
  const s = f * f * (3 - 2 * f);
  return clamp01(finite(bands[i], 0) * (1 - s) + finite(bands[i + 1], 0) * s);
}

// ---------------------------------------------------------------------------
// Phrases: the slow clock of the series
// ---------------------------------------------------------------------------

/** Anything that changes the whole picture stays at least this long, so it can be read in comfort. */
export const PHRASE_HOLD_MS = 1200;
/** How long one phrase takes to hand the picture over to the next */
export const PHRASE_FADE_SEC = 0.55;

export interface LyricPhrase extends LyricUnit {
  /** Inclusive / exclusive range of units */
  unitFrom: number;
  unitTo: number;
  /** Unit ranges per row; `text` holds a line break between them */
  rows: Array<[number, number]>;
}

function joinUnits(units: readonly LyricUnit[], from: number, to: number): string {
  let text = units[from].text;
  for (let i = from + 1; i < to; i++) {
    text += (CJK_UNIT_RE.test(units[i - 1].text) && CJK_UNIT_RE.test(units[i].text) ? '' : ' ') + units[i].text;
  }
  return text;
}

/** Sets wide phrases in two or three even rows, so they stay large on a narrow stage. */
export function wrapPhrases(
  phrases: readonly LyricPhrase[],
  units: readonly LyricUnit[],
  widthOf: (text: string) => number,
  maxRowEm: number
): LyricPhrase[] {
  return phrases.map((p) => {
    const widths = units.slice(p.unitFrom, p.unitTo).map((u) => widthOf(u.text) + (CJK_UNIT_RE.test(u.text) ? 0 : 0.28));
    const want = Math.min(3, Math.ceil(widths.reduce((a, b) => a + b, 0) / Math.max(1, maxRowEm) - 0.08));
    if (want < 2 || widths.length < 2) return p;
    const rows = balancedBreak(widths, want).map(([a, b]): [number, number] => [a + p.unitFrom, b + p.unitFrom]);
    return { ...p, rows, text: rows.map(([a, b]) => joinUnits(units, a, b)).join('\n') };
  });
}

/** Joins neighbouring syllables until each group lasts `minHoldMs`; a short rest joins the last group. */
export function groupLyricUnits(units: readonly LyricUnit[], minHoldMs = PHRASE_HOLD_MS): LyricPhrase[] {
  const cuts: number[] = [];
  units.forEach((u, i) => {
    if (i === 0 || u.startMs - units[cuts[cuts.length - 1]].startMs >= minHoldMs) cuts.push(i);
  });
  if (cuts.length > 1 && units[units.length - 1].endMs - units[cuts[cuts.length - 1]].startMs < minHoldMs * 0.6) cuts.pop();
  return cuts.map((from, index) => {
    const to = cuts[index + 1] ?? units.length;
    const first = units[from];
    const last = units[to - 1];
    return {
      index,
      text: joinUnits(units, from, to),
      from: first.from,
      to: last.to,
      unitFrom: from,
      unitTo: to,
      rows: [[from, to]],
      startMs: first.startMs,
      endMs: last.endMs,
      ageSec: first.ageSec,
      releaseSec: last.releaseSec,
      isActive: first.ageSec >= 0 && !last.isSung,
      isSung: last.isSung,
    };
  });
}

/** 0..1 attention on a phrase: eases in at its start and hands over to the next one. */
export function evalPhraseFocus(phrases: readonly LyricPhrase[], index: number, fadeSec = PHRASE_FADE_SEC): number {
  const ease = (age: number) => {
    const t = clamp01(finite(age, -1) / Math.max(0.02, fadeSec));
    return t * t * (3 - 2 * t);
  };
  const here = phrases[index];
  if (!here || here.ageSec < 0) return 0;
  const next = phrases[index + 1];
  return ease(here.ageSec) * (next && next.ageSec >= 0 ? 1 - ease(next.ageSec) : 1);
}

export const POSTER_COMPOSITION_COUNT = 6;
export const POSTER_PALETTE_COUNT = 4;

/** One set per line: colours and composition only change when the line does. */
export function posterLook(lineIndex: number): { composition: number; palette: number } {
  const line = Math.abs(Math.floor(finite(lineIndex, 0)));
  return { composition: line % POSTER_COMPOSITION_COUNT, palette: line % POSTER_PALETTE_COUNT };
}

// ---------------------------------------------------------------------------
// 弹性满版: accordion cells
// ---------------------------------------------------------------------------

export interface ElasticCell {
  unit: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Rows and columns share a fixed frame; whoever is singing takes the room from its neighbours. */
export function layoutElasticCells(
  baseWidths: readonly number[],
  envelopes: readonly number[],
  rect: MetaRect,
  rows: number,
  gapPx: number
): ElasticCell[] {
  const groups = balancedBreak(baseWidths, rows);
  const rowWeights = groups.map(([a, b]) => {
    let m = 0;
    for (let i = a; i < b; i++) m = Math.max(m, clamp01(finite(envelopes[i], 0)));
    return 1 + m * 0.5;
  });
  const rowTotal = rowWeights.reduce((x, y) => x + y, 0);
  const freeH = Math.max(1, rect.height - gapPx * (groups.length - 1));
  const out: ElasticCell[] = [];
  let y = rect.top;
  groups.forEach(([a, b], r) => {
    const h = (freeH * rowWeights[r]) / rowTotal;
    const weights: number[] = [];
    for (let i = a; i < b; i++) weights.push(Math.max(0.2, baseWidths[i]) * (1 + 1.1 * Math.max(0, finite(envelopes[i], 0))));
    const total = weights.reduce((p, q) => p + q, 0);
    const freeW = Math.max(1, rect.width - gapPx * (b - a - 1));
    let x = rect.left;
    for (let i = a; i < b; i++) {
      const w = (freeW * weights[i - a]) / total;
      out.push({ unit: i, x, y, w, h });
      x += w + gapPx;
    }
    y += h + gapPx;
  });
  return out;
}

// ---------------------------------------------------------------------------
// Signed distance fields
// ---------------------------------------------------------------------------

const EDT_INF = 1e12;

function edt1d(f: Float64Array, d: Float64Array, v: Int32Array, z: Float64Array, n: number): void {
  v[0] = 0;
  z[0] = -EDT_INF;
  z[1] = EDT_INF;
  let k = 0;
  for (let q = 1; q < n; q++) {
    let s: number;
    do {
      const r = v[k];
      s = (f[q] - f[r] + q * q - r * r) / (2 * (q - r));
    } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = EDT_INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    d[q] = f[r] + (q - r) * (q - r);
  }
}

function edt2d(grid: Float64Array, w: number, h: number): void {
  const m = Math.max(w, h);
  const f = new Float64Array(m);
  const d = new Float64Array(m);
  const v = new Int32Array(m);
  const z = new Float64Array(m + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
    edt1d(f, d, v, z, h);
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) f[x] = grid[o + x];
    edt1d(f, d, v, z, w);
    for (let x = 0; x < w; x++) grid[o + x] = Math.sqrt(d[x]);
  }
}

/** Antialiasing-aware exact distance in cells; negative inside the ink. */
export function computeSignedDistance(alpha: Uint8Array, w: number, h: number): Float32Array {
  const n = w * h;
  const outer = new Float64Array(n);
  const inner = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = alpha[i] / 255;
    if (a >= 0.996) {
      outer[i] = 0;
      inner[i] = EDT_INF;
    } else if (a <= 0.004) {
      outer[i] = EDT_INF;
      inner[i] = 0;
    } else {
      const d = 0.5 - a;
      outer[i] = d > 0 ? d * d : 0;
      inner[i] = d < 0 ? d * d : 0;
    }
  }
  edt2d(outer, w, h);
  edt2d(inner, w, h);
  const far = w + h;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.max(-far, Math.min(far, outer[i] - inner[i]));
  return out;
}

/**
 * Height of a membrane blown up over the ink, in cells. Solving the Poisson equation (rather than
 * using the distance directly) leaves no ridge along the stroke centre: a bar becomes a real tube.
 * `grow` fattens the outline by that many cells.
 */
export function inflateHeight(sdf: Float32Array, w: number, h: number, grow: number, iterations = 44): Float32Array {
  const u = new Float32Array(w * h);
  const cells: number[] = [];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) if (sdf[y * w + x] < grow) cells.push(y * w + x);
  }
  const omega = 1.8;
  for (let it = 0; it < iterations; it++) {
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k];
      u[i] += omega * ((u[i - 1] + u[i + 1] + u[i - w] + u[i + w] + 1) * 0.25 - u[i]);
    }
  }
  for (let k = 0; k < cells.length; k++) u[cells[k]] = Math.sqrt(Math.max(0, 2 * u[cells[k]]));
  return u;
}

// ---------------------------------------------------------------------------
// 千针绣字 / 万针指字: sampling ink onto a coarse grid
// ---------------------------------------------------------------------------

/** Mean coverage [0..1] of each coarse cell. */
export function downsampleCoverage(alpha: Uint8Array, w: number, h: number, cols: number, rows: number): Float32Array {
  const out = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    const y0 = Math.floor((r * h) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((r + 1) * h) / rows));
    for (let c = 0; c < cols; c++) {
      const x0 = Math.floor((c * w) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((c + 1) * w) / cols));
      let sum = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += alpha[y * w + x];
      out[r * cols + c] = sum / ((y1 - y0) * (x1 - x0) * 255);
    }
  }
  return out;
}

/** Inked cells ordered as one leaning sweep from left to right, so a front crosses the glyph once. */
export function sweepCells(cover: Float32Array, cols: number, rows: number, threshold: number): Int32Array {
  const out: number[] = [];
  for (let i = 0; i < cols * rows; i++) if (cover[i] >= threshold) out.push(i);
  const key = (i: number) => (i % cols) + Math.floor(i / cols) * 0.3;
  return Int32Array.from(out.sort((a, b) => key(a) - key(b) || a - b));
}

// ---------------------------------------------------------------------------
// Line transitions and colour helpers
// ---------------------------------------------------------------------------

export const LINE_FADE_SEC = 0.36;

/** Opacity of the previous line's last picture while the new line comes up underneath. */
export function evalLineFade(lineAgeSec: number): number {
  const u = clamp01(finite(lineAgeSec, 9) / LINE_FADE_SEC);
  // Leaves quickly, so two sentences are never readable on top of each other
  return (1 - u) * (1 - u);
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rr = r / 255;
  const gg = g / 255;
  const bb = b / 255;
  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 1e-6) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === rr ? (gg - bb) / d + (gg < bb ? 6 : 0) : max === gg ? (bb - rr) / d + 2 : (rr - gg) / d + 4;
  return [h * 60, s, l];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hh = (((h % 360) + 360) % 360) / 30;
  const a = clamp01(s) * Math.min(clamp01(l), 1 - clamp01(l));
  const f = (n: number) => {
    const k = (n + hh) % 12;
    return Math.round(255 * (clamp01(l) - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

/** Same hue family as the accent with a chosen shift, saturation and lightness, as `#rrggbb`. */
export function toneHex(accentHex: string, hueShift: number, sat: number, light: number): string {
  const [r, g, b] = parseHexRgb(accentHex);
  const [h, s] = rgbToHsl(r, g, b);
  // A grey accent stays grey instead of turning into an arbitrary red
  const rgb = hslToRgb(h + hueShift, s < 0.06 ? s : sat, light);
  return `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Background companion of an accent: roughly its complement, but never the olive and mustard range,
 * which turns muddy at low lightness.
 */
export function duskHex(accentHex: string, sat: number, light: number, hueOffset = 0): string {
  const [h, s] = rgbToHsl(...parseHexRgb(accentHex));
  let hue = (h + 200) % 360;
  if (hue > 22 && hue < 172) hue = 250;
  const rgb = hslToRgb(hue + hueOffset, s < 0.06 ? 0.08 : sat, light);
  return `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
