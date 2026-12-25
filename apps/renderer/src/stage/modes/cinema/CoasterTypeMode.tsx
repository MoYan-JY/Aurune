// SPDX-License-Identifier: GPL-3.0-only

/** 过山飞字 (`coaster_type`). Words ride along a track, through loops and over crests, and brake at their places. */

import { createSeededRng } from '../../core/layoutPacker';
import { clamp01, expoOut, inOut, smooth, toWords } from './movableType';
import { atLeast, css, hsl, hue, mix, type Rgb } from './typeColor';
import { emWidth, heroOf, singing, type Spot } from './typeSetting';
import { createTypeStage, type LineView, type TypeFrame, type TypeStyle } from './typeStage';

type Kind = 'loops' | 'waves' | 'arch' | 'valley' | 'climb';
const KINDS: readonly Kind[] = ['loops', 'waves', 'arch', 'climb', 'valley'];

interface Car extends Spot {
  /** Place on the track, px along it */
  s: number;
}
interface Track {
  /** x y angle at even steps */
  pts: Float32Array;
  step: number;
  length: number;
  /** Width of the ground it covers; long sentences need more than the frame */
  wide: number;
  cars: Car[];
  size: number;
  hour: number;
  seed: number;
}

const N = 420;

/** Track across the frame, x and y in 0..1 of its box; it starts and ends far outside. */
export function trackPoint(kind: Kind, k: number, bend: number): [number, number] {
  const x = k;
  switch (kind) {
    case 'loops': {
      // A curve that runs back over itself: two loops between three straights
      const a = k * Math.PI * 4;
      return [x + 0.115 * Math.sin(a), 0.5 + 0.34 * Math.cos(a) * (0.75 + 0.25 * bend) + 0.12 * (k - 0.5)];
    }
    case 'waves':
      return [x, 0.5 + 0.3 * Math.sin(k * Math.PI * 3 + bend * 2)];
    case 'arch':
      return [x, 0.86 - 0.72 * Math.sin(Math.PI * Math.max(0, Math.min(1, k)))];
    case 'valley':
      return [x, 0.12 + 0.74 * Math.sin(Math.PI * Math.max(0, Math.min(1, k)))];
    default:
      return [x, 0.92 - 0.84 * smooth(k * 0.9 + 0.05) + 0.07 * Math.sin(k * 9)];
  }
}

function at(track: Track, s: number): [number, number, number] {
  const f = Math.max(0, Math.min(N - 1.001, s / track.step));
  const i = Math.floor(f);
  const m = f - i;
  const p = track.pts;
  const over = s < 0 ? s : s > track.length ? s - track.length : 0;
  let da = p[i * 3 + 5] - p[i * 3 + 2];
  if (da > Math.PI) da -= Math.PI * 2;
  if (da < -Math.PI) da += Math.PI * 2;
  const a = p[i * 3 + 2] + da * m;
  return [p[i * 3] + (p[i * 3 + 3] - p[i * 3]) * m + Math.cos(a) * over, p[i * 3 + 1] + (p[i * 3 + 4] - p[i * 3 + 1]) * m + Math.sin(a) * over, a];
}

const HOURS: ReadonlyArray<readonly [Rgb, Rgb, Rgb]> = [
  [[52, 38, 110], [214, 84, 120], [255, 178, 108]],
  [[14, 62, 122], [66, 152, 196], [246, 214, 160]],
  [[30, 22, 74], [120, 62, 158], [250, 130, 134]],
  [[10, 78, 92], [50, 158, 142], [250, 216, 138]],
];

function sky(f: Pick<TypeFrame<Track>, 'pen' | 't' | 'transparent' | 'low'>, a: number, b: number, k: number): void {
  if (f.transparent) return;
  const { ctx, w, h, u } = f.pen;
  const tone = (i: 0 | 1 | 2) => mix(HOURS[a % HOURS.length][i], HOURS[b % HOURS.length][i], k);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, css(tone(0)));
  g.addColorStop(0.58, css(tone(1)));
  g.addColorStop(1, css(tone(2)));
  ctx.globalAlpha = 1;
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // The sun stands elsewhere in every sentence
  const spot = (n: number): [number, number] => [[0.74, 0.62], [0.24, 0.56], [0.52, 0.66], [0.84, 0.46]][n % 4] as [number, number];
  const sx = w * (spot(a)[0] + (spot(b)[0] - spot(a)[0]) * k + 0.03 * Math.sin(f.t * 0.06));
  const sy = h * (spot(a)[1] + (spot(b)[1] - spot(a)[1]) * k);
  const sun = ctx.createRadialGradient(sx, sy, 0, sx, sy, h * 0.5);
  sun.addColorStop(0, css(mix(tone(2), [255, 250, 226], 0.7), 0.95));
  sun.addColorStop(0.24, css(mix(tone(2), [255, 244, 214], 0.5), 0.9));
  sun.addColorStop(0.255, css(tone(2), 0.35));
  sun.addColorStop(1, css(tone(2), 0));
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, w, h);
  // Hills run by at three speeds
  for (let i = 0; i < 3; i++) {
    const y0 = h * (0.72 + i * 0.1);
    const go = f.t * (7 + i * 13) * -u;
    ctx.fillStyle = css(mix(mix(tone(1), tone(0), 0.35 + i * 0.3), [12, 8, 30], i * 0.16));
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w + 20; x += w / (f.low ? 24 : 48)) {
      const q = (x + go) / (w * 0.36);
      ctx.lineTo(x, y0 - h * (0.07 - i * 0.012) * (Math.sin(q * 2.1 + i * 2) + 0.5 * Math.sin(q * 4.7 + i)));
    }
    ctx.lineTo(w, h);
    ctx.fill();
  }
}

function drawTrack(f: Pick<TypeFrame<Track>, 'pen' | 't' | 'accent' | 'tuning'>, view: LineView<Track>, leave: number, build: number): void {
  const { pen, t } = f;
  const { ctx, u } = pen;
  const { scene: tr } = view;
  const [h0] = hue(f.accent);
  const hot = css(atLeast(hsl(h0, 0.95, 0.68), 0.5));
  const amount = 0.55 + 0.45 * f.tuning.intensity;
  // Rails and sleepers, laid against the way of the train and taken up behind it
  const from = tr.length * (1 - build);
  const to = tr.length * (1 - inOut(leave));
  const under = tr.size * 0.66;
  const alpha = 1 - smooth((leave - 0.7) / 0.3);
  const rail = (off: number, wide: number, color: string, a: number) => {
    ctx.globalAlpha = a * alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = wide;
    ctx.beginPath();
    let begun = false;
    for (let s = from; s <= to; s += tr.step * 1.5) {
      const [x, y, r] = at(tr, s);
      const px = x - Math.sin(r) * off;
      const py = y + Math.cos(r) * off;
      if (begun) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
      begun = true;
    }
    ctx.stroke();
  };
  ctx.lineCap = 'round';
  ctx.globalAlpha = 0.62 * alpha;
  ctx.strokeStyle = 'rgba(255, 246, 232, 0.8)';
  ctx.lineWidth = 2.4 * u;
  ctx.beginPath();
  for (let s = Math.ceil(from / (20 * u)) * 20 * u; s < to; s += 20 * u) {
    const [x, y, r] = at(tr, s);
    ctx.moveTo(x - Math.sin(r) * under, y + Math.cos(r) * under);
    ctx.lineTo(x - Math.sin(r) * (under + 11 * u), y + Math.cos(r) * (under + 11 * u));
  }
  ctx.stroke();
  rail(under, 4.2 * u, '#fff6e6', 0.95);
  rail(under + 11 * u, 2.2 * u, '#fff6e6', 0.7);

  for (const c of tr.cars) {
    const a = t - (c.startSec - 0.42);
    if (a <= 0) continue;
    // Arrives fast from far behind, brakes, then creeps on
    const dur = 0.95;
    const e = 1 - Math.pow(1 - clamp01(a / dur), 3.2);
    // The train comes from the right end, first word first, so nothing runs over what already stands
    const back = Math.min(tr.length - c.s + tr.size * 2, tr.size * 13);
    const creep = Math.max(0, a - dur) * 2.4 * u;
    const off = leave * leave * tr.length * 1.7;
    const s = c.s + back * (1 - e) - creep - off;
    const [x, y, r] = at(tr, s);
    const speed = (1 - clamp01(a / dur)) * 1 + Math.min(1, leave * 1.6);
    const on = singing(c, t);
    const z = 1 + (c.hero ? 0.34 : 0.24) * on * amount;
    const jump = tr.size * (0.16 * on * amount + 0.02 * Math.sin(t * 2.4 + c.order));
    const px = x + Math.sin(r) * jump;
    const py = y - Math.cos(r) * jump;
    const shown = clamp01(a / 0.12) * (1 - smooth((leave - 0.75) / 0.25));
    // Speed leaves ghosts behind on the track
    if (speed > 0.12) {
      for (let i = 3; i > 0; i--) {
        const [gx, gy, gr] = at(tr, s + i * tr.size * 0.5 * speed);
        pen.glyph(c.char, gx, gy, tr.size, { color: '#fffaf0' }, { rot: gr, alpha: shown * 0.13 * (4 - i) * Math.min(1, speed * 1.5) });
      }
    }
    pen.glyph(c.char, px + 3 * u, py + 5 * u, tr.size, { color: '#1a1030' }, { rot: r, sx: z * (1 + 0.25 * speed), sy: z, alpha: shown * 0.32 });
    if (on > 0.02) pen.glyph(c.char, px, py, tr.size, { color: hot, soft: 2 }, { rot: r, sx: z * 1.1, sy: z * 1.1, alpha: shown * on * 0.6 * f.tuning.glow });
    pen.glyph(c.char, px, py, tr.size, { color: '#fffaf0' }, { rot: r, sx: z * (1 + 0.25 * speed), sy: z, alpha: shown });
    // Rimmed, so that it also stands out before the sun
    if (on > 0.02) pen.glyph(c.char, px, py, tr.size, { color: hot, edge: 0.05, edgeColor: '#3a1840' }, { rot: r, sx: z * (1 + 0.25 * speed), sy: z, alpha: shown * on });
  }
  ctx.globalAlpha = 1;
}

export const coasterTypeStyle: TypeStyle<Track> = {
  face: '"AuruneRounded", "YouYuan", "幼圆", "Yuanti SC", "PingFang SC", "Microsoft YaHei", sans-serif',
  weight: 700,
  early: 0.42,
  span: 0.95,
  compose(i) {
    const rand = createSeededRng(i.idx * 4657 + i.chars.length * 29 + 1);
    const words = toWords(i.chars);
    const tall = i.h > i.w;
    const lens = words.map((wd) => emWidth(wd, i.advance));
    const total = lens.reduce((s, v) => s + v + 0.5, 0);
    let kind = KINDS[(((i.idx * 2 + 1) % KINDS.length) + KINDS.length) % KINDS.length];
    if (tall && kind === 'loops') kind = 'waves';
    const bend = rand();
    const wide = tall ? i.w : i.w * Math.max(1, Math.min(1.75, total / (kind === 'loops' ? 8 : 10.5)));
    const track: Track = { pts: new Float32Array(N * 3), step: 1, length: 1, wide, cars: [], size: 10, hour: i.idx + 40, seed: rand() };
    // On a tall screen the track goes down the page in turns
    const point = (k: number): [number, number] => {
      if (tall && total > 5) {
        // Only the runs from left to right can be read; the turns between them carry no words
        const turns = total > 10 ? 5 : 3;
        const v = k * turns;
        return [i.w * (0.5 - 0.37 * Math.cos(v * Math.PI)), i.h * (0.2 + 0.56 * k + 0.035 * Math.sin(v * Math.PI * 2))];
      }
      const [x, y] = trackPoint(kind, k, bend);
      const box = tall ? 0.24 : 0.6;
      return [wide * (-0.08 + 1.16 * x), i.h * ((tall ? 0.48 : 0.45) - box / 2 + box * y)];
    };
    const fine = 2400;
    const px = new Float32Array(fine + 1);
    const py = new Float32Array(fine + 1);
    const ps = new Float32Array(fine + 1);
    for (let k = 0; k <= fine; k++) {
      const [x, y] = point(k / fine);
      px[k] = x;
      py[k] = y;
      ps[k] = k ? ps[k - 1] + Math.hypot(x - px[k - 1], y - py[k - 1]) : 0;
    }
    track.length = ps[fine];
    track.step = track.length / (N - 1);
    for (let n = 0, k = 0; n < N; n++) {
      while (k < fine - 1 && ps[k + 1] < n * track.step) k++;
      track.pts[n * 3] = px[k];
      track.pts[n * 3 + 1] = py[k];
      track.pts[n * 3 + 2] = Math.atan2(py[k + 1] - py[k], px[k + 1] - px[k]);
    }
    // Words stop only where they can be read: inside the frame, not upside down, not too steep
    const steep = kind === 'loops' ? 0.95 : 1.15;
    const free = (n: number, m: number) => {
      const x = track.pts[n * 3];
      const y = track.pts[n * 3 + 1];
      return Math.abs(track.pts[n * 3 + 2]) < steep && x > m && x < wide - m && y > m && y < i.h - m;
    };
    const hero = heroOf(words);
    let size = Math.min(i.h * (tall ? 0.1 : 0.185), i.w * 0.17) * i.scale;
    for (let pass = 0; pass < 30; pass++, size *= 0.93) {
      const cars: Car[] = [];
      let s = 0;
      let ok = true;
      const clear = (a: number, b: number) => {
        for (let n = Math.floor(a / track.step); n <= Math.ceil(b / track.step); n++) if (n < 0 || n >= N || !free(n, size * 0.62)) return n;
        return -1;
      };
      for (let k = 0; k < words.length && ok; k++) {
        const len = lens[k] * size * 1.06;
        for (;;) {
          if (s + len > track.length) {
            ok = false;
            break;
          }
          const hit = clear(s, s + len);
          if (hit < 0) break;
          s = Math.max(s + track.step, (hit + 1) * track.step);
        }
        if (!ok) break;
        let q = s;
        words[k].chars.forEach((c, n) => {
          const adv = (words[k].latin ? i.advance(c.char) : 1) * size * 1.06;
          cars.push({ ...c, x: 0, y: 0, size, rot: 0, word: k, at: n, of: words[k].chars.length, order: cars.length, seed: rand(), hero: k === hero, s: q + adv / 2 });
          q += adv;
        });
        s += len + size * 0.42;
      }
      if (!ok) continue;
      // Use the whole track: spread what is left over
      const end = cars.length ? cars[cars.length - 1].s : 0;
      const start = cars.length ? cars[0].s : 0;
      const slack = (track.length - end - size) - start;
      if (kind !== 'loops' && !(tall && total > 5)) for (const c of cars) c.s += Math.max(0, slack) * 0.5;
      track.cars = cars;
      break;
    }
    track.size = size;
    return track;
  },
  quiet: (f) => sky(f, 0, 0, 0),
  frame(f) {
    const { cur, prev, q, pen } = f;
    const { ctx, w, h } = pen;
    sky(f, prev ? prev.scene.hour : cur.scene.hour, cur.scene.hour, smooth(q));
    const view = (v: LineView<Track>, leave: number) => {
      // The camera leans into the direction of travel
      const now = v.scene.cars.filter((c) => c.startSec <= f.t);
      const head = now.length ? now[now.length - 1] : v.scene.cars[0];
      const next = head ? v.scene.cars[Math.min(v.scene.cars.length - 1, head.order + 1)] : undefined;
      let x = v.scene.wide / 2;
      let y = h / 2;
      if (head && next) {
        const k = head === next ? 1 : inOut(clamp01((f.t - head.startSec) / Math.max(0.15, next.startSec - head.startSec)));
        [x, y] = at(v.scene, head.s + (next.s - head.s) * k);
      }
      const { wide, cars } = v.scene;
      const end = cars.length ? cars[cars.length - 1].endSec : 0;
      // A long sentence is followed word by word; when it is sung the camera draws back to all of it
      const all = wide > w ? smooth((f.t - end - 0.05) / 0.9) : 0;
      const near = (1.03 + 0.05 * expoOut((f.t - v.from) / 2)) * (1 + (w / wide / 1.04 - 1) * all);
      const half = w / 2 / near;
      const lead = Math.max(half * 0.94, Math.min(wide - half * 0.94, x + w * 0.1));
      const cx = wide > w ? lead + (wide / 2 - lead) * all : w / 2 + (x - w / 2) * 0.045;
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.scale(near, near);
      ctx.rotate(((x - wide / 2) / wide) * -0.05 * (1 - all) + 0.008 * Math.sin(f.t * 0.7));
      ctx.translate(-cx, -h / 2 - (y - h / 2) * 0.06);
      drawTrack(f, v, leave, leave > 0 ? 1 : v === cur && prev ? inOut(q) : v.idx < 0 || v.from === 0 ? inOut(clamp01(f.t / 1.2)) : 1);
      ctx.restore();
    };
    if (prev) view(prev, Math.max(0.001, q));
    view(cur, 0);
  },
};

export const CoasterTypeMode = createTypeStage(coasterTypeStyle, 'CoasterTypeMode');
