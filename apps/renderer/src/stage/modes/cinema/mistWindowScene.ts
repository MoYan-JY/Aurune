// SPDX-License-Identifier: GPL-3.0-only

/**
 * What happens at the misted window of `mist_window_ink`, without any drawing:
 * where each character is written, how the drops run, and what goes on outside.
 * All of it is a pure function of time, so seeking and video export give the same picture.
 */

import { createSeededRng } from '../../core/layoutPacker';
import { strokeMoment, type GlyphField, type HandStroke, type InkPoint } from './handwriting';

export const smooth01 = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

// ------------------------------------------------------------------ writing

export interface TimedChar {
  char: string;
  startSec: number;
  endSec: number;
}

export interface PlacedChar extends TimedChar {
  x: number;
  y: number;
  size: number;
  angle: number;
}

const isLatin = (c: string) => /[\u0021-\u024f]/.test(c);
const isPause = (c: string) => /[\s，。、！？；：,.!?;:…—~]/.test(c);
/** Function words are written smaller, the way a hand hurries over them */
const isSmall = (c: string) => /[的了着在是和与又也就都而之]/.test(c);
const plainWidth = (c: string) => (/\s/.test(c) ? 0.34 : /[，。、；：,.;:]/.test(c) ? 0.5 : isLatin(c) ? 0.5 : isSmall(c) ? 0.86 : 1);

/** Breaks a line into rows of a hand-written note: at pauses if possible, never inside a Latin word. */
export function breakRows(chars: readonly string[], rowUnits: number, unit: (c: string) => number = plainWidth): Array<[number, number]> {
  const total = chars.reduce((s, c) => s + unit(c), 0);
  const rows = Math.max(1, Math.ceil(total / rowUnits - 0.12));
  const out: Array<[number, number]> = [];
  let from = 0;
  let left = total;
  for (let r = rows; r > 1 && from < chars.length; r--) {
    const want = left / r;
    let sum = 0;
    let best = -1;
    let score = Infinity;
    for (let i = from; i < chars.length - 1; i++) {
      sum += unit(chars[i]);
      if (isLatin(chars[i]) && isLatin(chars[i + 1]) && !isPause(chars[i])) continue;
      // A row never starts with a particle or a mark
      const bad = isPause(chars[i + 1]) || /[的了着呢吗吧啊]/.test(chars[i + 1]) ? 2 : 0;
      const s = Math.abs(sum - want) + bad - (isPause(chars[i]) ? 2.6 : 0);
      if (s < score) {
        score = s;
        best = i + 1;
      }
    }
    if (best < 0) break;
    out.push([from, best]);
    for (let i = from; i < best; i++) left -= unit(chars[i]);
    from = best;
  }
  out.push([from, chars.length]);
  return out.filter(([a, b]) => chars.slice(a, b).some((c) => c.trim()));
}

/** Two places on the pane take turns, so a new line never lands on one that is still fading. */
export function placeLine(
  chars: readonly TimedChar[],
  lineIdx: number,
  w: number,
  h: number,
  scale: number,
  advance?: (ch: string) => number
): PlacedChar[] {
  const unit = (c: string) => (advance && isLatin(c) && !isPause(c) ? Math.max(0.26, Math.min(0.95, advance(c) * 1.18 + 0.05)) : plainWidth(c));
  const rand = createSeededRng(lineIdx * 7919 + chars.length * 131 + 17);
  const tall = h > w;
  const rows = breakRows(chars.map((c) => c.char), tall ? 5.4 : 8.6, unit);
  const units = rows.map(([a, b]) => chars.slice(a, b).reduce((s, c) => s + unit(c.char), 0));
  const longest = Math.max(2.2, ...units);
  const slotH = h * (tall ? 0.27 : 0.33);
  const size = Math.min(
    Math.min((w * (tall ? 0.84 : 0.74)) / (longest * 0.98), slotH / (rows.length * 1.08), h * (tall ? 0.098 : 0.2)) * scale,
    (w * 0.84) / (longest * 0.98),
    (slotH * 1.22) / (rows.length * 1.08)
  );
  const upper = lineIdx % 2 === 0;
  const cy = h * (upper ? 0.27 : 0.62) + (rand() - 0.5) * h * 0.02;
  const room = Math.max(0, w * 0.86 - longest * size);
  const cx = w / 2 + (upper ? -1 : 1) * Math.min(room * 0.32, w * 0.07);
  const slope = -(0.022 + rand() * 0.034);
  const out: PlacedChar[] = [];
  rows.forEach(([a, b], r) => {
    const rowW = units[r] * size * 0.98;
    let x = cx - rowW / 2 + (rows.length > 1 ? (r - (rows.length - 1) / 2) * size * 0.42 : 0) + (rand() - 0.5) * size * 0.3;
    // Rows are set in and out, but stay on the glass
    const edge = w * 0.05;
    x = Math.max(edge, Math.min(w - edge - rowW, x));
    const y0 = cy + (r - (rows.length - 1) / 2) * size * 1.1;
    const wave = rand() * 6.28;
    for (let i = a; i < b; i++) {
      const c = chars[i];
      const adv = unit(c.char) * size * 0.98;
      const mid = x + adv / 2;
      x += adv;
      // Nobody writes a comma on a window, the gap says enough
      if (!c.char.trim() || /[，。、；：,.;:]/.test(c.char)) continue;
      const big = isSmall(c.char) || isPause(c.char) ? 0.8 : 0.9 + rand() * 0.24;
      out.push({
        ...c,
        x: mid + (rand() - 0.5) * size * 0.08,
        y: y0 + (mid - cx) * slope + Math.sin(i * 0.9 + wave) * size * 0.045 + (rand() - 0.5) * size * 0.07,
        size: size * big * (isLatin(c.char) ? 1.18 : 1),
        angle: slope + (rand() - 0.5) * 0.09,
      });
    }
  });
  return out;
}

/** Floats per finger segment: ax ay bx by ra rb t0 t1 strength channel */
export const SEGMENT_FLOATS = 10;

/** A character as it is written: its strokes in order, and the letterform they uncover. */
export interface WrittenGlyph {
  strokes: HandStroke[];
  field: GlyphField | null;
}

/** One letterform on the glass. `m` maps em to the pane: x, y, then the two columns of the matrix. */
export interface GlyphMark {
  field: GlyphField;
  m: [number, number, number, number, number, number];
  t0: number;
  t1: number;
}

export interface WrittenLine {
  marks: GlyphMark[];
  /** The same writing as plain strokes, for where letterforms cannot be drawn */
  segments: Float32Array;
  count: number;
  /** Lower stroke ends where water may gather and run down */
  ends: Array<{ x: number; y: number; atSec: number; width: number }>;
}

/** A finger needs time: fast syllables are written a little behind the voice, long notes are not dragged out. */
export function writingWindow(startSec: number, endSec: number): [number, number] {
  return [startSec, startSec + Math.max(0.36, Math.min(1.25, endSec - startSec))];
}

export function writeLine(placed: readonly PlacedChar[], lineIdx: number, trace: (ch: string) => WrittenGlyph | null): WrittenLine {
  const data: number[] = [];
  const marks: GlyphMark[] = [];
  const ends: WrittenLine['ends'] = [];
  placed.forEach((c, i) => {
    const glyph = trace(c.char);
    if (!glyph) return;
    // The letterform stays as its author wrote it. Two 的 differ only the way they do on paper: a touch wider, taller, steeper.
    const rand = createSeededRng(lineIdx * 977 + i * 61 + (c.char.codePointAt(0) ?? 0));
    const lean = (rand() - 0.5) * 0.07;
    const wide = 0.975 + rand() * 0.05;
    const tall = 0.975 + rand() * 0.05;
    const [t0, t1] = writingWindow(c.startSec, c.endSec);
    const cos = Math.cos(c.angle) * c.size;
    const sin = Math.sin(c.angle) * c.size;
    const m: GlyphMark['m'] = [c.x, c.y, wide * cos, wide * sin, -lean * cos - tall * sin, -lean * sin + tall * cos];
    if (glyph.field) marks.push({ field: glyph.field, m, t0, t1 });
    const px = (p: InkPoint) => m[0] + p.x * m[2] + p.y * m[4];
    const py = (p: InkPoint) => m[1] + p.x * m[3] + p.y * m[5];
    const radius = (p: InkPoint) => Math.max(1, (p.r ?? 0.03) * c.size);
    let low = { x: 0, y: -Infinity, atSec: 0, width: 0 };
    for (const st of glyph.strokes) {
      const at = (f: number) => t0 + (t1 - t0) * strokeMoment(st, f);
      let run = 0;
      for (let k = 1; k < st.points.length; k++) {
        const a = st.points[k - 1];
        const b = st.points[k];
        const f0 = Math.min(1, run / st.length);
        run += Math.hypot(b.x - a.x, b.y - a.y);
        data.push(px(a), py(a), px(b), py(b), radius(a), radius(b), at(f0), at(Math.min(1, run / st.length)), 1, 0);
      }
      const last = st.points[st.points.length - 1];
      if (py(last) > low.y) low = { x: px(last), y: py(last), atSec: at(1), width: Math.max(radius(last) * 2, c.size * 0.05) };
    }
    if (low.y > -Infinity) ends.push(low);
  });
  return { marks, segments: new Float32Array(data), count: data.length / SEGMENT_FLOATS, ends };
}

/** How open an earlier line still is: it stays readable for a while, then the breath on the glass closes over it. */
export function lineClearness(nowSec: number, nextStartSec: number | null, afterNextSec: number | null): number {
  if (nextStartSec === null) return 1;
  const span = Math.max(0.5, Math.min(6, (afterNextSec ?? nextStartSec + 6) - nextStartSec));
  return 1 - smooth01((nowSec - nextStartSec - span * 0.35) / (span * 0.6));
}

// ------------------------------------------------------------------ running drops

/** One drop running down the pane: it hangs, gives way, stops again, and leaves smaller beads behind. */
export interface Runner {
  x0: number;
  y0: number;
  r: number;
  bornSec: number;
  stepSec: number;
  /** Distance fallen, sampled every `stepSec` */
  fall: Float32Array;
  phase: number;
  drift: number;
  beads: Array<{ d: number; dx: number; r: number }>;
}

export function makeRunner(seed: number, x0: number, y0: number, r: number, bornSec: number, reach: number, lifeSec: number): Runner {
  const rand = createSeededRng(seed);
  const slips: Array<{ at: number; dur: number; len: number }> = [];
  let at = 0.4 + rand() * 0.8;
  let far = 0;
  while (far < reach && at < lifeSec) {
    const len = reach * (0.05 + rand() * rand() * 0.42);
    const dur = 0.35 + (len / reach) * 2.2 + rand() * 0.5;
    slips.push({ at, dur, len });
    far += len;
    at += dur * 0.85 + 0.15 + rand() * rand() * 1.9;
  }
  const stepSec = 0.1;
  const fall = new Float32Array(Math.ceil(lifeSec / stepSec) + 1);
  for (let i = 0; i < fall.length; i++) {
    const t = i * stepSec;
    let d = t * r * 0.12;
    for (const s of slips) {
      const u = Math.max(0, Math.min(1, (t - s.at) / s.dur));
      d += s.len * (u * u * (3 - 2 * u));
    }
    fall[i] = Math.min(d, reach);
  }
  const beads: Runner['beads'] = [];
  for (let d = r * (2 + rand() * 4); d < reach; d += r * (1.1 + rand() * rand() * 8)) {
    beads.push({ d, dx: (rand() - 0.5) * r * 1.1, r: r * (0.18 + rand() * rand() * 0.5) });
  }
  return { x0, y0, r, bornSec, stepSec, fall, phase: rand() * 6.28, drift: (rand() - 0.5) * 0.09, beads };
}

export function runnerFall(run: Runner, nowSec: number): number {
  const f = (nowSec - run.bornSec) / run.stepSec;
  if (f <= 0) return 0;
  const i = Math.floor(f);
  if (i >= run.fall.length - 1) return run.fall[run.fall.length - 1];
  return run.fall[i] + (run.fall[i + 1] - run.fall[i]) * (f - i);
}

/** When the drop passed a point on its way, in seconds; Infinity if it never gets there. */
export function runnerPassed(run: Runner, d: number): number {
  const f = run.fall;
  if (d > f[f.length - 1]) return Infinity;
  let lo = 0;
  let hi = f.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (f[mid] >= d) hi = mid;
    else lo = mid;
  }
  const span = f[hi] - f[lo];
  return run.bornSec + (lo + (span > 1e-6 ? (d - f[lo]) / span : 0)) * run.stepSec;
}

export function runnerX(run: Runner, d: number): number {
  const k = d / (run.r * 9);
  return run.x0 + d * run.drift + (Math.sin(k * 0.55 + run.phase) - Math.sin(run.phase)) * run.r * 1.3 + Math.sin(k * 1.9 + run.phase * 2) * run.r * 0.35;
}

// ------------------------------------------------------------------ what is outside

/** Floats per light: x y rx ry red green blue strength (x, y in 0..1 of the view, radii in view heights) */
export const LIGHT_FLOATS = 8;

type Rgb = readonly [number, number, number];
const SODIUM: Rgb = [1, 0.62, 0.27];
const HEAD: Rgb = [1, 0.95, 0.84];
const TAIL: Rgb = [1, 0.13, 0.09];
const WARM: Rgb = [1, 0.74, 0.42];

/** The places the window looks out on. The number is what the shader calls them. */
export const VIEWS = ['street', 'train', 'harbour', 'dusk', 'morning', 'fair'] as const;
export type ViewKind = (typeof VIEWS)[number];

export interface ViewLook {
  /** Colour the mist takes on from the light outside */
  tint: Rgb;
  /** Top, horizon and ground, for the plain version */
  sky: readonly [Rgb, Rgb, Rgb];
}
export const VIEW_LOOKS: Readonly<Record<ViewKind, ViewLook>> = {
  street: { tint: [0.33, 0.5, 0.74], sky: [[0.04, 0.07, 0.15], [0.13, 0.19, 0.31], [0.03, 0.05, 0.1]] },
  train: { tint: [0.3, 0.52, 0.55], sky: [[0.03, 0.08, 0.12], [0.12, 0.24, 0.27], [0.02, 0.05, 0.06]] },
  harbour: { tint: [0.25, 0.42, 0.66], sky: [[0.02, 0.05, 0.13], [0.08, 0.2, 0.32], [0.02, 0.07, 0.13]] },
  dusk: { tint: [0.6, 0.39, 0.48], sky: [[0.2, 0.15, 0.34], [0.78, 0.42, 0.36], [0.14, 0.08, 0.16]] },
  morning: { tint: [0.42, 0.52, 0.5], sky: [[0.3, 0.42, 0.42], [0.5, 0.58, 0.48], [0.12, 0.2, 0.17]] },
  fair: { tint: [0.5, 0.38, 0.72], sky: [[0.08, 0.05, 0.18], [0.24, 0.13, 0.32], [0.05, 0.03, 0.1]] },
};

/** A new view may come after this many seconds, and takes this long to replace the old one. */
export const VIEW_HOLD_SEC = 24;
export const VIEW_FADE_SEC = 5;

/** Moments at which the view changes: always with the beginning of a line, never sooner than `hold` seconds apart. */
export function viewChanges(lineStarts: readonly number[], hold = VIEW_HOLD_SEC): number[] {
  const out = [0];
  for (const at of lineStarts) if (at - out[out.length - 1] >= hold) out.push(at);
  return out;
}

/** Every song has its own order of places; all six come round before one is seen again. */
export function viewOrder(seed: number): ViewKind[] {
  const rand = createSeededRng(seed);
  const list: ViewKind[] = [...VIEWS];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export interface ShownView {
  kind: ViewKind;
  /** Share of the picture, the shares of all shown views add up to 1 */
  gain: number;
  sinceSec: number;
}

export function viewsAt(nowSec: number, changes: readonly number[], order: readonly ViewKind[]): ShownView[] {
  let i = changes.length - 1;
  while (i > 0 && changes[i] > nowSec) i--;
  // A long stretch without lines goes on changing by the clock
  const step = VIEW_HOLD_SEC * 1.5;
  const more = i === changes.length - 1 ? Math.max(0, Math.floor((nowSec - changes[i]) / step)) : 0;
  const from = changes[i] + more * step;
  const k = i + more;
  const since = nowSec - from;
  const kind = order[k % order.length];
  const q = k === 0 ? 1 : smooth01(since / VIEW_FADE_SEC);
  if (q >= 1) return [{ kind, gain: 1, sinceSec: since }];
  const before = more > 0 ? step : changes[i] - (changes[i - 1] ?? 0);
  return [
    { kind: order[(k - 1) % order.length], gain: 1 - q, sinceSec: before + since },
    { kind, gain: q, sinceSec: since },
  ];
}

export function mixTint(views: readonly ShownView[]): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  for (const v of views) VIEW_LOOKS[v.kind].tint.forEach((c, i) => (out[i] += c * v.gain));
  return out;
}

type Put = (x: number, y: number, rx: number, ry: number, c: Rgb, a: number) => void;
/** `round`: width of a circle one view height across, as a share of x */
type Painter = (put: Put, t: number, since: number, accent: Rgb, few: boolean, rand: () => number, round: number) => void;

const wrap = (v: number) => ((v % 1) + 1) % 1;
const VX = 0.57;
const VY = 0.47;

/** A wet street at night: lamps to the vanishing point, shop signs, a crossing light, traffic. */
const street: Painter = (put, nowSec, _since, accent, few, rand) => {
  // Windows far up the street
  for (let i = 0; i < (few ? 26 : 46); i++) {
    const side = rand() < 0.5 ? -1 : 1;
    const away = 0.07 + rand() * 0.5;
    const y = VY - 0.02 - rand() * (0.1 + away * 0.75);
    const warm = rand();
    const c: Rgb = warm < 0.55 ? WARM : warm < 0.8 ? [0.55, 0.74, 1] : accent;
    const flick = 0.75 + 0.25 * Math.sin(nowSec * (0.1 + rand() * 0.25) + rand() * 6.28);
    put(VX + side * away, y, 0.014 + away * 0.024, 0.014 + away * 0.024, c, (0.1 + rand() * 0.26) * flick);
  }
  // Two rows of street lamps running to the vanishing point, each with its smear on the wet road
  for (let i = 0; i < 7; i++) {
    const z = 1 / (1 + i * 0.62);
    for (const side of [-1, 1]) {
      const x = VX + side * 0.56 * z;
      const r = 0.013 + 0.048 * z;
      put(x, VY - 0.36 * z, r, r, SODIUM, 0.62 + 0.3 * z);
      put(x - side * 0.03 * z, VY + 0.26 * z, r * 0.95, r * 3.6, SODIUM, 0.13 + 0.05 * z);
    }
  }
  // Shop signs in the colour of the theme
  for (let i = 0; i < 9; i++) {
    const side = i % 3 === 2 ? 1 : -1;
    const x = VX + side * (0.17 + ((i * 0.37 + rand() * 0.2) % 1) * 0.4);
    const y = VY - 0.02 + (rand() - 0.5) * 0.16;
    const r = 0.03 + rand() * 0.034;
    const a = 0.5 + rand() * 0.3;
    const breath = 0.86 + 0.14 * Math.sin(nowSec * 0.5 + i * 1.7);
    put(x, y, r, r, accent, a * breath);
    put(x, VY + 0.2 + rand() * 0.16, r, r * 3.2, accent, a * 0.32 * breath);
  }
  // The crossing light changes every few seconds
  const cycle = wrap(nowSec / 21) * 21;
  const red = cycle < 11 ? smooth01(cycle / 0.4) * (1 - smooth01((cycle - 10.6) / 0.4)) : 0;
  const green = cycle >= 11 ? smooth01((cycle - 11) / 0.4) * (1 - smooth01((cycle - 20.6) / 0.4)) : 0;
  put(VX + 0.13, VY - 0.13, 0.026, 0.026, TAIL, 0.85 * red);
  put(VX + 0.13, VY - 0.085, 0.026, 0.026, [0.2, 1, 0.66], 0.7 * green);
  put(VX + 0.12, VY + 0.13, 0.024, 0.09, red > green ? TAIL : [0.2, 1, 0.66], 0.24 * Math.max(red, green));
  // Cars: white lamps come towards us on the left, red ones leave on the right
  for (let i = 0; i < 6; i++) {
    const comes = i % 2 === 0;
    const u = wrap((nowSec + rand() * 40) / (13 + rand() * 9));
    const z = comes ? 0.05 + u * u * 1.05 : 0.05 + (1 - u) * (1 - u) * 1.05;
    const show = smooth01(u / 0.12) * (1 - smooth01((u - 0.88) / 0.12));
    const x = VX + (comes ? -0.3 : 0.27) * z;
    const y = VY + 0.24 * z;
    const gap = 0.052 * z;
    const r = 0.01 + 0.034 * z;
    const c = comes ? HEAD : TAIL;
    for (const s of [-1, 1]) {
      put(x + s * gap, y, r, r, c, (comes ? 0.62 : 0.8) * show);
      put(x + s * gap, y + 0.13 * z, r * 0.9, r * 3.4, c, 0.22 * show);
    }
  }
};

/** From a night train: a far town that hardly moves, villages, and now and then a platform lamp close by. */
const train: Painter = (put, t, _since, accent, few, rand) => {
  for (let i = 0; i < (few ? 18 : 30); i++) {
    const x = wrap(rand() - t * 0.006) * 1.3 - 0.15;
    const r = 0.007 + rand() * 0.009;
    put(x, 0.555 - rand() * rand() * 0.07, r, r, rand() < 0.7 ? WARM : [0.62, 0.86, 1], 0.34 + rand() * 0.3);
  }
  // A few houses together, then dark fields again
  for (let v = 0; v < 4; v++) {
    const at = wrap((v + rand() * 0.6) / 4 - t * 0.02) * 1.6 - 0.3;
    for (let i = 0; i < 5; i++) {
      const r = 0.015 + rand() * 0.012;
      put(at + (rand() - 0.5) * 0.17, 0.61 + (rand() - 0.5) * 0.05, r, r, i === 0 ? accent : WARM, 0.5 + rand() * 0.3);
    }
  }
  for (let i = 0; i < 2; i++) {
    const x = 1.5 - wrap(t / 19 + i * 0.5) * 2;
    put(x, 0.3, 0.062, 0.062, i ? [0.74, 0.96, 0.9] : SODIUM, 0.66);
    put(x, 0.8, 0.055, 0.17, i ? [0.74, 0.96, 0.9] : SODIUM, 0.12);
  }
};

/** A bay with a long bridge, its cables hung with lamps, a ferry crossing and beacons on the towers. */
const harbour: Painter = (put, t, _since, accent, few, rand) => {
  const deck = 0.5;
  const towers = [0.3, 0.74];
  const cable = (x: number) => {
    const [a, b] = towers;
    const u = x < a ? (a - x) / 0.32 : x > b ? (x - b) / 0.32 : Math.min(x - a, b - x) / ((b - a) / 2);
    return deck - 0.26 * Math.pow(1 - Math.min(1, u), 1.9) - 0.015;
  };
  const n = few ? 26 : 38;
  for (let i = 0; i <= n; i++) {
    const x = -0.02 + (i / n) * 1.04;
    const glow = 0.5 + 0.2 * Math.sin(t * 0.7 - i * 0.5);
    put(x, cable(x), 0.0105, 0.0105, [0.86, 0.94, 1], glow);
    if (i % 2 === 0) {
      put(x, deck + 0.004, 0.012, 0.012, SODIUM, 0.55);
      put(x, deck + 0.12, 0.013, 0.075, SODIUM, 0.13);
    }
  }
  towers.forEach((x, i) => {
    const on = 0.35 + 0.65 * smooth01(Math.sin(t * 1.3 + i * 2.4) * 1.6);
    put(x, deck - 0.3, 0.022, 0.022, TAIL, 0.85 * on);
    put(x, deck + 0.2, 0.02, 0.11, accent, 0.26);
  });
  // The other shore
  for (let i = 0; i < 18; i++) {
    const r = 0.008 + rand() * 0.008;
    put(rand(), deck + 0.016 - rand() * 0.03, r, r, rand() < 0.3 ? accent : WARM, 0.24 + rand() * 0.24);
  }
  const boat = 1.2 - wrap(t / 70) * 1.5;
  for (let i = 0; i < 7; i++) {
    put(boat + (i - 3) * 0.02, 0.655 - (i > 1 && i < 5 ? 0.024 : 0), 0.015, 0.015, i === 0 ? [0.3, 1, 0.6] : WARM, 0.66);
    put(boat + (i - 3) * 0.02, 0.73, 0.014, 0.06, WARM, 0.12);
  }
};

/** The sun has just gone; below the hills a small town switches its lamps on one after another. */
const dusk: Painter = (put, t, since, accent, few, rand) => {
  for (let i = 0; i < (few ? 30 : 52); i++) {
    const x = rand();
    const near = rand();
    const y = 0.68 + near * 0.2 + 0.02 * Math.sin(x * 9);
    const on = smooth01((since - 1 - rand() * 20) / 1.6);
    const r = 0.01 + near * 0.022;
    put(x, y, r, r, rand() < 0.16 ? accent : WARM, on * (0.4 + rand() * 0.36) * (0.92 + 0.08 * Math.sin(t * 0.8 + i)));
  }
  // A plane, very far
  const u = wrap(t / 46 + 0.2);
  put(u * 1.2 - 0.1, 0.26 - u * 0.1, 0.008, 0.008, HEAD, 0.4 + 0.3 * Math.sin(t * 2.4));
};

/** A park in the first light: sun through wet leaves, a path, somebody passing with an umbrella. */
const morning: Painter = (put, t, _since, accent, few, rand) => {
  for (let i = 0; i < (few ? 26 : 44); i++) {
    const left = rand() < 0.5;
    const edge = Math.pow(rand(), 1.4) * 0.42;
    const sway = Math.sin(t * (0.25 + rand() * 0.3) + rand() * 6.28);
    const r = 0.014 + rand() * 0.036;
    const leaf: Rgb = rand() < 0.5 ? [0.62, 0.86, 0.36] : [0.94, 0.9, 0.55];
    put((left ? edge : 1 - edge) + sway * 0.008, rand() * 0.5 + sway * 0.005, r, r, leaf, (0.14 + rand() * 0.24) * (0.7 + 0.3 * sway));
  }
  put(0.62, 0.2, 0.12, 0.12, [1, 0.95, 0.78], 0.16);
  for (let i = 0; i < 3; i++) {
    const u = wrap(t / (44 + i * 9) + rand());
    const x = i % 2 ? 1.15 - u * 1.3 : u * 1.3 - 0.15;
    const c: Rgb = i === 0 ? accent : i === 1 ? [1, 0.45, 0.32] : [1, 0.82, 0.3];
    put(x, 0.6 + i * 0.03, 0.04 + i * 0.008, 0.034 + i * 0.007, c, 0.6);
    put(x, 0.75 + i * 0.03, 0.03, 0.09, c, 0.1);
  }
};

/** A fair by the river: the big wheel turns, strings of bulbs hang between the stalls. */
const fair: Painter = (put, t, _since, accent, few, rand, round) => {
  const cx = 0.66;
  const cy = 0.39;
  const radius = 0.27;
  const n = few ? 16 : 24;
  const tones: Rgb[] = [accent, [1, 0.42, 0.62], [1, 0.8, 0.4], [0.5, 0.78, 1]];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + t * 0.09;
    put(cx + Math.cos(a) * radius * round, cy + Math.sin(a) * radius, 0.021, 0.021, tones[i % 4], 0.6 + 0.2 * Math.sin(t * 0.9 + i));
    if (i % 3 === 0) for (const k of [0.33, 0.66]) put(cx + Math.cos(a) * radius * k * round, cy + Math.sin(a) * radius * k, 0.01, 0.01, HEAD, 0.34);
  }
  put(cx, cy, 0.034, 0.034, HEAD, 0.5);
  for (let row = 0; row < 2; row++) {
    const count = few ? 12 : 17;
    for (let i = 0; i < count; i++) {
      const u = i / (count - 1);
      const sag = 0.07 * Math.abs(Math.sin(u * Math.PI * (row ? 2 : 3)));
      put(u * 1.04 - 0.02, 0.16 + row * 0.5 + sag * (row ? 0.6 : 1) + 0.004 * Math.sin(t * 0.8 + i), 0.013 + row * 0.006, 0.013 + row * 0.006, WARM, 0.4 + 0.18 * Math.sin(t * 0.6 + i * 1.3));
    }
  }
  for (let i = 0; i < 9; i++) {
    const r = 0.026 + rand() * 0.024;
    put(rand(), 0.78 + rand() * 0.08, r, r * (i % 3 ? 1 : 2.6), tones[i % 4], i % 3 ? 0.34 : 0.14);
  }
};

const PAINTERS: Record<ViewKind, Painter> = { street, train, harbour, dusk, morning, fair };

/** The lamps of a view, seen through a lens that is focused on the glass: every one is a soft disc. */
export function viewLights(kind: ViewKind, nowSec: number, sinceSec: number, accent: Rgb, out: Float32Array, few = false, aspect = 16 / 9): number {
  // An upright screen shows the middle of the view, not the whole of it squeezed together
  const spread = Math.max(1, Math.min(2.6, 1.25 / aspect));
  const shrink = aspect < 1.25 ? 0.62 + 0.38 * Math.max(0, (aspect - 0.45) / 0.8) : 1;
  let n = 0;
  const put: Put = (x, y, rx, ry, c, a) => {
    if (a <= 0.003 || (n + 1) * LIGHT_FLOATS > out.length) return;
    const wide = VX + (x - VX) * spread;
    if (wide + (rx * shrink) / aspect < 0 || wide - (rx * shrink) / aspect > 1) return;
    out.set([wide, y, rx * shrink, ry * shrink, c[0], c[1], c[2], a], n * LIGHT_FLOATS);
    n++;
  };
  PAINTERS[kind](put, nowSec, sinceSec, accent, few, createSeededRng(4207), shrink / aspect / spread);
  return n;
}
