// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  glyphField,
  handwriteGlyph,
  polylineLength,
  traceGlyphStrokes,
} from '../../apps/renderer/src/stage/modes/cinema/handwriting';
import {
  LIGHT_FLOATS,
  SEGMENT_FLOATS,
  breakRows,
  lineClearness,
  makeRunner,
  placeLine,
  runnerFall,
  runnerPassed,
  VIEWS,
  VIEW_FADE_SEC,
  VIEW_HOLD_SEC,
  VIEW_LOOKS,
  mixTint,
  viewChanges,
  viewLights,
  viewOrder,
  viewsAt,
  writeLine,
  type TimedChar,
  type WrittenGlyph,
} from '../../apps/renderer/src/stage/modes/cinema/mistWindowScene';

const N = 120;
const EM = 92;

function bitmap(rects: Array<[number, number, number, number]>): Uint8Array {
  const ink = new Uint8Array(N * N);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) ink[y * N + x] = 1;
  return ink;
}
const span = (s: Array<{ x: number; y: number }>) => ({
  dx: s[s.length - 1].x - s[0].x,
  dy: s[s.length - 1].y - s[0].y,
});
const timed = (text: string, from = 1, per = 0.3): TimedChar[] =>
  Array.from(text).map((char, i) => ({ char, startSec: from + i * per, endSec: from + (i + 1) * per }));

const crossInk = bitmap([[18, 54, 102, 64], [55, 16, 65, 104]]);
const cross = traceGlyphStrokes(crossInk, N, EM);
const crossGlyph = (): WrittenGlyph => {
  const strokes = handwriteGlyph(cross);
  return { strokes, field: glyphField(crossInk, N, EM, strokes) };
};

describe('霜窗笔迹 · strokes read from a glyph', () => {
  it('reads 十 as two strokes, the flat one first, each in writing direction', () => {
    expect(cross.strokes).toHaveLength(2);
    const [flat, down] = cross.strokes.map(span);
    expect(flat.dx).toBeGreaterThan(0.6);
    expect(Math.abs(flat.dy)).toBeLessThan(0.08);
    expect(down.dy).toBeGreaterThan(0.6);
    expect(Math.abs(down.dx)).toBeLessThan(0.08);
  });

  it('writes the turn of 口 without lifting the finger', () => {
    const mouth = traceGlyphStrokes(bitmap([[25, 25, 95, 34], [25, 86, 95, 95], [25, 25, 34, 95], [86, 25, 95, 95]]), N, EM);
    expect(mouth.strokes.length).toBeGreaterThanOrEqual(2);
    expect(mouth.strokes.length).toBeLessThanOrEqual(3);
    expect(mouth.length).toBeGreaterThan(2.2);
  });

  it('keeps separate dots, which thin down to almost nothing', () => {
    const dots = traceGlyphStrokes(bitmap([[20, 20, 31, 34], [50, 60, 61, 74], [80, 90, 91, 104]]), N, EM);
    expect(dots.strokes).toHaveLength(3);
    for (const s of dots.strokes) expect(polylineLength(s)).toBeGreaterThan(0.05);
  });

  it('survives an empty bitmap', () => {
    expect(traceGlyphStrokes(new Uint8Array(N * N), N, EM).strokes).toEqual([]);
  });
});

describe('霜窗笔迹 · the hand', () => {
  it('writes one stroke after another, with the finger off the glass in between', () => {
    const strokes = handwriteGlyph(cross);
    expect(handwriteGlyph(cross)).toEqual(strokes);
    let t = 0;
    for (const s of strokes) {
      expect(s.from).toBeGreaterThanOrEqual(t);
      expect(s.to).toBeGreaterThan(s.from);
      t = s.to;
    }
    expect(strokes[1].from).toBeGreaterThan(strokes[0].to);
    expect(t).toBeCloseTo(1, 6);
  });

  it('shows the real letterform, uncovered in writing order', () => {
    const { data } = crossGlyph().field!;
    const at = (x: number, y: number) => ({ deep: data[(y * N + x) * 2], when: data[(y * N + x) * 2 + 1] });
    let wrong = 0;
    // Everything but the outline itself, which an even hand may move by a pixel or two
    for (let y = 3; y < N - 3; y++)
      for (let x = 3; x < N - 3; x++) {
        const around = [-3, 0, 3].flatMap((oy) => [-3, 0, 3].map((ox) => crossInk[(y + oy) * N + x + ox]));
        if (around.every((v) => v === around[0]) && at(x, y).deep >= 128 !== (around[0] === 1)) wrong++;
      }
    expect(wrong).toBe(0);
    // Flat stroke from left to right, then the other one from top to bottom
    const order = [at(24, 59), at(60, 59), at(98, 59), at(60, 22), at(60, 98)].map((p) => p.when);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
  });

  it('evens out characters that a font draws much heavier than the others', () => {
    const heavy = bitmap([[18, 48, 102, 70], [49, 16, 71, 104]]);
    const strokes = handwriteGlyph(traceGlyphStrokes(heavy, N, EM));
    const inked = (d: Uint8Array) => d.reduce((s, v, i) => s + (i % 2 === 0 && v >= 128 ? 1 : 0), 0);
    expect(inked(glyphField(heavy, N, EM, strokes).data)).toBeLessThan(heavy.reduce((s, v) => s + v, 0) * 0.94);
  });

  it('keeps a long tapering stroke a stroke: 撇 is not a dot', () => {
    const ink = new Uint8Array(N * N);
    for (let y = 20; y < 100; y++) {
      const mid = 85 - (y - 20) * 0.35 - ((y - 20) * (y - 20)) / 220;
      const r = 7 * (1 - (y - 20) / 95);
      for (let x = 0; x < N; x++) if (Math.abs(x - mid) <= r) ink[y * N + x] = 1;
    }
    const [s, ...rest] = traceGlyphStrokes(ink, N, EM).strokes;
    expect(rest).toHaveLength(0);
    expect(polylineLength(s)).toBeGreaterThan(Math.hypot(s[0].x - s[s.length - 1].x, s[0].y - s[s.length - 1].y) * 1.01);
    expect(s[0].r!).toBeGreaterThan(s[s.length - 1].r!);
  });

  it('never sets the same character twice in quite the same way', () => {
    const [a, b] = writeLine(placeLine(timed('十十'), 0, 1280, 720, 1), 0, crossGlyph).marks;
    expect(a.field.data).toEqual(b.field.data);
    const shape = (m: number[]) => m.slice(2).map((v) => v / Math.hypot(m[2], m[3]));
    expect(shape(a.m)).not.toEqual(shape(b.m));
  });

  it('follows the voice: nothing before a character starts, slower for held notes, never faster than a hand', () => {
    const line = writeLine(placeLine(timed('十十十', 2, 0.05), 0, 1280, 720, 1), 0, crossGlyph);
    const at = (i: number, k: number) => line.segments[i * SEGMENT_FLOATS + k];
    let first = Infinity;
    let last = 0;
    for (let i = 0; i < line.count; i++) {
      expect(at(i, 7)).toBeGreaterThanOrEqual(at(i, 6));
      first = Math.min(first, at(i, 6));
      last = Math.max(last, at(i, 7));
    }
    expect(first).toBeCloseTo(2, 5);
    expect(last).toBeGreaterThan(2.1 + 0.35);
    const held = writeLine(placeLine(timed('十', 0, 1), 0, 1280, 720, 1), 0, crossGlyph);
    expect(held.segments[(held.count - 1) * SEGMENT_FLOATS + 7]).toBeCloseTo(1, 3);
  });
});

describe('霜窗笔迹 · layout', () => {
  const long = '把所有来不及说的话都写进这场雨里面';
  it.each([
    [1280, 720],
    [390, 844],
    [2560, 1080],
  ])('keeps every character on the glass at %ix%i', (w, h) => {
    for (const text of [long, '风起时', '一念焚尽万里长夜，不肯回头', 'We run through the neon midnight'])
      for (const idx of [0, 1, 6, 7]) {
        for (const c of placeLine(timed(text), idx, w, h, 1.1)) {
          expect(c.x - c.size * 0.4).toBeGreaterThan(0);
          expect(c.x + c.size * 0.4).toBeLessThan(w);
          expect(c.y - c.size * 0.5).toBeGreaterThan(0);
          expect(c.y + c.size * 0.5).toBeLessThan(h);
        }
      }
  });

  it('is uneven the way handwriting is, and puts two lines in different places', () => {
    const a = placeLine(timed('等你归来'), 4, 1280, 720, 1);
    const b = placeLine(timed('等你归来'), 5, 1280, 720, 1);
    expect(new Set(a.map((c) => c.size.toFixed(1))).size).toBeGreaterThan(1);
    expect(new Set(a.map((c) => c.angle.toFixed(3))).size).toBeGreaterThan(1);
    expect(Math.min(...b.map((c) => c.y))).toBeGreaterThan(Math.max(...a.map((c) => c.y)));
  });

  it('breaks at a pause and never inside an English word', () => {
    const cn = Array.from('一念焚尽万里长夜，不肯回头');
    expect(breakRows(cn, 8.6).map(([a, b]) => cn.slice(a, b).join(''))[1]).toMatch(/^不肯/);
    const en = Array.from('We run through the neon midnight');
    for (const [a, b] of breakRows(en, 6)) {
      expect(a === 0 || en[a - 1] === ' ').toBe(true);
      expect(b === en.length || en[b - 1] === ' ').toBe(true);
    }
  });

  it('closes an old line before its place is used again', () => {
    expect(lineClearness(5, 6, 10)).toBe(1);
    expect(lineClearness(10, 6, 10)).toBe(0);
    expect(lineClearness(99, null, null)).toBe(1);
    let prev = 1;
    for (let t = 6; t <= 10; t += 0.1) {
      const c = lineClearness(t, 6, 10);
      expect(c).toBeLessThanOrEqual(prev);
      prev = c;
    }
  });
});

describe('霜窗笔迹 · rain and what is outside', () => {
  it('lets a drop only ever run down, with pauses, and knows when it passed a point', () => {
    const run = makeRunner(5, 100, 0, 8, 3, 700, 20);
    let prev = 0;
    let fastest = 0;
    let slowest = Infinity;
    for (let t = 3; t < 23; t += 0.1) {
      const d = runnerFall(run, t);
      expect(d).toBeGreaterThanOrEqual(prev - 1e-4);
      if (d > 5 && d < 690) {
        fastest = Math.max(fastest, d - prev);
        slowest = Math.min(slowest, d - prev);
      }
      prev = d;
    }
    expect(fastest).toBeGreaterThan(slowest * 4);
    expect(runnerFall(run, 0)).toBe(0);
    for (const d of [20, 90, 200]) expect(runnerFall(run, runnerPassed(run, d))).toBeCloseTo(d, 0);
    expect(runnerPassed(run, 9999)).toBe(Infinity);
  });

  it('lights every place the same way for the same second, and moves what is out there', () => {
    const size = 160 * LIGHT_FLOATS;
    const seen: string[] = [];
    for (const kind of VIEWS) {
      const a = new Float32Array(size);
      const b = new Float32Array(size);
      const n = viewLights(kind, 12.5, 12.5, [1, 0.8, 0.5], a);
      expect(viewLights(kind, 12.5, 12.5, [1, 0.8, 0.5], b), kind).toBe(n);
      expect(b, kind).toEqual(a);
      expect(n, kind).toBeGreaterThan(20);
      expect(n, kind).toBeLessThan(160);
      expect(a.every(Number.isFinite), kind).toBe(true);
      viewLights(kind, 15, 15, [1, 0.8, 0.5], b);
      expect(b, `${kind} moves`).not.toEqual(a);
      b.fill(0);
      viewLights(kind, 12.5, 12.5, [0.3, 0.7, 1], b);
      expect(b, `${kind} takes the theme colour`).not.toEqual(a);
      expect(viewLights(kind, 12.5, 12.5, [1, 0.8, 0.5], b, true), kind).toBeLessThanOrEqual(n);
      expect(viewLights(kind, 12.5, 12.5, [1, 0.8, 0.5], b, false, 0.46), kind).toBeGreaterThan(5);
      seen.push(VIEW_LOOKS[kind].tint.join());
    }
    expect(new Set(seen).size).toBe(VIEWS.length);
  });

  it('changes the view with a new line, at most every half minute, and shows every place before one comes back', () => {
    const starts = Array.from({ length: 60 }, (_, i) => 3 + i * 4.1);
    const changes = viewChanges(starts);
    expect(changes.length).toBeGreaterThan(6);
    for (let i = 1; i < changes.length; i++) {
      expect(changes[i] - changes[i - 1]).toBeGreaterThanOrEqual(VIEW_HOLD_SEC);
      expect(starts).toContain(changes[i]);
    }
    const order = viewOrder(5);
    expect(new Set(order)).toEqual(new Set(VIEWS));
    expect(viewOrder(5)).toEqual(order);
    expect([1, 2, 3, 4].some((k) => viewOrder(k)[0] !== order[0])).toBe(true);
    let before = viewsAt(0, changes, order);
    expect(before).toHaveLength(1);
    for (let t = 0; t < 420; t += 0.1) {
      const now = viewsAt(t, changes, order);
      expect(now.reduce((s, v) => s + v.gain, 0)).toBeCloseTo(1, 6);
      // Never a cut: the share of a place changes little from one moment to the next
      for (const v of now) {
        const was = before.find((o) => o.kind === v.kind)?.gain ?? 0;
        expect(Math.abs(v.gain - was)).toBeLessThan(0.1);
        expect(v.sinceSec).toBeGreaterThanOrEqual(0);
      }
      for (const c of mixTint(now)) expect(c).toBeLessThan(0.75);
      before = now;
    }
    expect(viewsAt(changes[1] + VIEW_FADE_SEC / 2, changes, order).map((v) => v.kind)).toEqual([order[0], order[1]]);
    // Without lyrics it goes on by the clock
    expect(new Set([10, 50, 90, 130].map((t) => viewsAt(t, [0], order)[0].kind)).size).toBe(4);
  });

  it('keeps the rain on the outer face: under the breath and behind the writing', () => {
    const gl = readFileSync(resolve(process.cwd(), 'apps/renderer/src/stage/modes/cinema/mistWindowGl.ts'), 'utf8');
    const inner = gl.slice(gl.indexOf('const SCENE_FS'), gl.indexOf('interface Target'));
    expect(inner).not.toMatch(/u_drops|u_beads/);
    expect(inner).toContain('u_outside');
    const plain = readFileSync(resolve(process.cwd(), 'apps/renderer/src/stage/modes/cinema/mistWindowFallback.ts'), 'utf8');
    expect(plain.indexOf('f.dropCount')).toBeLessThan(plain.indexOf('ctx.drawImage(layer'));
  });

  it('ships its pen hand with the licence that lets it be shipped', () => {
    const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
    expect(read('apps/renderer/src/stage/modes/cinema/MistWindowInkMode.tsx')).toContain('\'"AuruneHandwriting", ');
    expect(read('apps/renderer/src/styles/global.css')).toMatch(/'AuruneHandwriting';\s+src: url\('\.\.\/assets\/fonts\/LongCang-Regular\.woff2'\)/);
    expect(readFileSync(resolve(process.cwd(), 'apps/renderer/src/assets/fonts/LongCang-Regular.woff2')).subarray(0, 4).toString()).toBe('wOF2');
    for (const p of ['apps/renderer/src/assets/fonts/OFL.txt', 'THIRD-PARTY-LICENSES.txt']) {
      for (const name of ['Long Cang', 'Ma Shan Zheng', 'ZCOOL KuaiLe', 'SIL OPEN FONT LICENSE']) expect(read(p), p).toContain(name);
    }
  });

  it('stays repeatable for video export', () => {
    for (const file of ['MistWindowInkMode.tsx', 'handwriting.ts', 'mistWindowScene.ts', 'mistWindowGl.ts', 'mistWindowFallback.ts']) {
      const src = readFileSync(resolve(process.cwd(), 'apps/renderer/src/stage/modes/cinema', file), 'utf8');
      expect(src, file).not.toMatch(/Math\.random\(|Date\.now\(|performance\.now\(|shadowBlur/);
    }
  });
});
