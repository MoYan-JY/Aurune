// SPDX-License-Identifier: GPL-3.0-only

/**
 * Aurune scene atmospheres: one world of its own for every letter-effect stage.
 *
 * These stages used to share two backdrops, so they looked alike and the picture ignored the song.
 * Here each stage names a kind; the painter draws that place and lets every sung letter move it.
 * A scene marks where its letters stand while it draws them, and the atmosphere answers from there.
 * Everything is a function of lyric time, so exported videos match what is seen while playing.
 */
import { hexToRgba } from '../stageModeUtils';
import { clamp01, smoothstep } from './cinemaModeKernels';
import { hashUnit } from './glyphFxKernels';
import { evalRipple, mixHex, tintHex } from './livingKernels';

const TAU = Math.PI * 2;

export interface AtmosphereCharState {
  startMs: number;
  isActive: boolean;
  isSung: boolean;
}

export interface VoiceInput {
  w: number;
  h: number;
  effectiveMs: number;
  lineIndex: number;
  states: readonly AtmosphereCharState[];
}

export interface AtmosphereInput extends VoiceInput {
  timeSec: number;
  accentHex: string;
  transparentBg?: boolean;
  bass?: number;
  glow?: number;
  /** 0..1, how far the scenery may move; colour and light always answer */
  motion?: number;
}

/** A sung letter as the scenery sees it. */
export interface Voice {
  x: number;
  y: number;
  size: number;
  /** Seconds since the letter was struck */
  age: number;
  /** Order of the letter inside its line */
  index: number;
  /** 0..1 how strongly the scenery is still moved by it */
  force: number;
}

interface Place {
  x: number;
  y: number;
  size: number;
}

/** Slow rise while the letter is sung, then a long release, so quick lines never make the scene flicker. */
export function evalVoiceForce(ageSec: number): number {
  if (!(ageSec > 0) || ageSec > 3.4) return 0;
  return smoothstep(0, 0.5, ageSec) * (1 - smoothstep(0.9, 3.4, ageSec));
}

/** How strongly all voices together touch position x; never above 1, however fast the line is. */
export function fieldAt(voices: readonly Voice[], x: number, reach: number): number {
  let rest = 1;
  for (const v of voices) {
    const u = (x - v.x) / reach;
    if (u < 2.6 && u > -2.6) rest *= 1 - v.force * Math.exp(-u * u) * 0.8;
  }
  return 1 - rest;
}

export function fieldAt2(voices: readonly Voice[], x: number, y: number, reach: number): number {
  let rest = 1;
  for (const v of voices) {
    const d = ((x - v.x) ** 2 + (y - v.y) ** 2) / (reach * reach);
    if (d < 6.8) rest *= 1 - v.force * Math.exp(-d) * 0.8;
  }
  return 1 - rest;
}

export function voiceShare(voices: readonly Voice[]): number {
  let sum = 0;
  for (const v of voices) sum += v.force;
  return 1 / Math.max(1, sum / 2.4);
}

interface Frame {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  /** Shorter side, the unit for everything that must fit both orientations */
  u: number;
  t: number;
  accent: string;
  bass: number;
  glow: number;
  motion: number;
  voices: readonly Voice[];
  /** 1 on slow lines, less when many letters sound at once, so their light never piles up */
  share: number;
}

type Painter = (f: Frame) => void;

function sky(f: Frame, ...stops: string[]): void {
  const g = f.ctx.createLinearGradient(0, 0, 0, f.h);
  stops.forEach((c, i) => g.addColorStop(i / Math.max(1, stops.length - 1), c));
  f.ctx.fillStyle = g;
  f.ctx.fillRect(0, 0, f.w, f.h);
}

function halo(f: Frame, x: number, y: number, r: number, hex: string, alpha: number): void {
  if (alpha <= 0.004 || r <= 1) return;
  const g = f.ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, hexToRgba(hex, alpha));
  g.addColorStop(0.45, hexToRgba(hex, alpha * 0.42));
  g.addColorStop(1, hexToRgba(hex, 0));
  f.ctx.fillStyle = g;
  f.ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

/** A horizontal gradient that is `calm` everywhere and leans to `lit` where letters are being sung. */
function litAcross(f: Frame, calm: string, lit: string, reach: number, base = 0, gain = 1): CanvasGradient {
  const g = f.ctx.createLinearGradient(0, 0, f.w, 0);
  for (let i = 0; i <= 14; i++) {
    g.addColorStop(i / 14, mixHex(calm, lit, base + fieldAt(f.voices, (i / 14) * f.w, reach) * gain));
  }
  return g;
}

function curve(f: Frame, steps: number, y: (x: number, u: number) => number): void {
  f.ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const x = (u * 1.04 - 0.02) * f.w;
    if (i === 0) f.ctx.moveTo(x, y(x, u));
    else f.ctx.lineTo(x, y(x, u));
  }
}

function closeBelow(f: Frame): void {
  f.ctx.lineTo(f.w * 1.02, f.h + 4);
  f.ctx.lineTo(-f.w * 0.02, f.h + 4);
  f.ctx.closePath();
}

/** Closed wobbling loop, the shape of ink, islands and stones. */
function loop(f: Frame, x: number, y: number, r: number, seed: number, wobble: number, squash = 1): void {
  f.ctx.beginPath();
  for (let i = 0; i <= 40; i++) {
    const a = (i / 40) * TAU;
    const k = 1 + wobble * (Math.sin(a * 2 + seed) * 0.6 + Math.sin(a * 3 + seed * 2.3) * 0.4 + Math.sin(a * 5 + seed * 1.7) * 0.18);
    const px = x + Math.cos(a) * r * k;
    const py = y + Math.sin(a) * r * k * squash;
    if (i === 0) f.ctx.moveTo(px, py);
    else f.ctx.lineTo(px, py);
  }
}

const rand = (i: number, k: number) => hashUnit(i * 12.97 + k * 78.23 + 3.1);

const PAINTERS = {
  /** 流光缎影: lengths of silk laid over each other; the cloth lifts and shines where a letter is sung. */
  silkFolds(f) {
    const { ctx, w, h, u, t, voices, motion } = f;
    const deep = tintHex('#2a1420', f.accent, 0.12);
    const sheen = tintHex('#e8c4b8', f.accent, 0.4);
    sky(f, deep, '#180b14');
    for (let k = 0; k < 6; k++) {
      const base = h * (0.16 + k * 0.155);
      const edge = (x: number) =>
        base +
        Math.sin((x / w) * 4.4 + k * 1.3 + t * 0.12 * motion) * u * 0.06 +
        Math.sin((x / w) * 9.1 - k * 2.1 - t * 0.08 * motion) * u * 0.018 -
        fieldAt(voices, x, u * 0.13) * u * 0.05 * motion;
      const g = ctx.createLinearGradient(0, base - u * 0.09, 0, base + u * 0.3);
      g.addColorStop(0, mixHex(deep, sheen, 0.34 - k * 0.025));
      g.addColorStop(0.24, mixHex(deep, sheen, 0.13));
      g.addColorStop(1, mixHex('#180b14', deep, 0.5));
      ctx.fillStyle = g;
      curve(f, 64, edge);
      closeBelow(f);
      ctx.fill();
      ctx.strokeStyle = litAcross(f, mixHex(deep, sheen, 0.3), sheen, u * 0.15, 0, 0.8);
      ctx.lineWidth = 1.4;
      curve(f, 64, edge);
      ctx.stroke();
    }
  },

  /** 笔画点燃: an arcade at night; the niche behind a sung letter is lit by a candle. */
  arcade(f) {
    const { ctx, w, h, u, t, voices } = f;
    sky(f, '#1a100b', '#24160e', '#120a07');
    const flame = tintHex('#e0913f', f.accent, 0.35);
    const n = w > h ? 7 : 4;
    const step = w / n;
    const floor = h * 0.86;
    for (let i = 0; i < n; i++) {
      const cx = (i + 0.5) * step;
      const lit = fieldAt(voices, cx, step * 0.62);
      const half = step * 0.36;
      const top = floor - Math.min(h * 0.6, half * 3.6);
      ctx.beginPath();
      ctx.moveTo(cx - half, floor);
      ctx.lineTo(cx - half, top);
      ctx.arc(cx, top, half, Math.PI, 0);
      ctx.lineTo(cx + half, floor);
      ctx.closePath();
      const g = ctx.createLinearGradient(0, top - half, 0, floor);
      g.addColorStop(0, mixHex('#170d08', '#5a341a', lit * 0.75));
      g.addColorStop(1, mixHex('#2a190f', '#8a5226', lit * 0.85));
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = hexToRgba('#d6a878', 0.1 + lit * 0.2);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      const flick = 1 + Math.sin(t * 3.1 + i * 2) * 0.05 * f.motion;
      halo(f, cx, floor - u * 0.03, step * (0.5 + lit * 0.35) * flick, flame, 0.07 + lit * 0.3);
    }
    ctx.fillStyle = litAcross(f, '#1a0f09', '#70421f', step * 0.7, 0, 0.7);
    ctx.fillRect(0, floor, w, h - floor);
  },

  /** 刀光碎切: moonlit bamboo; the nearest stalks give way to a letter and let a few leaves go. */
  bamboo(f) {
    const { ctx, w, h, u, t, voices, motion } = f;
    sky(f, '#0c2329', '#0a1a1f', '#050d10');
    const mx = w * 0.76;
    const my = h * 0.3;
    halo(f, mx, my, u * 0.62, '#7fb0b0', 0.16);
    ctx.fillStyle = '#31545a';
    ctx.beginPath();
    ctx.arc(mx, my, u * 0.19, 0, TAU);
    ctx.fill();
    const n = w > h ? 11 : 7;
    for (let i = 0; i < n; i++) {
      const near = i % 3 === 0;
      const x = ((i + 0.5 + (rand(i, 1) - 0.5) * 0.7) / n) * w;
      const push = fieldAt(voices, x, u * 0.16) * motion;
      const lean = (rand(i, 2) - 0.5) * u * 0.1 + Math.sin(t * 0.35 + i * 1.7) * u * 0.008 + (i % 2 ? 1 : -1) * push * u * 0.05;
      const thick = u * (near ? 0.021 : 0.011);
      ctx.strokeStyle = near ? mixHex('#0b1d20', '#1f4a48', push) : mixHex('#12303a', '#2d6460', push);
      ctx.lineWidth = thick;
      ctx.beginPath();
      ctx.moveTo(x, h + 4);
      ctx.quadraticCurveTo(x, h * 0.5, x + lean, -4);
      ctx.stroke();
      ctx.strokeStyle = near ? '#06141a' : '#0a1f26';
      ctx.lineWidth = Math.max(1, u * 0.002);
      for (let k = 1; k < 6; k++) {
        const v = k / 6 + rand(i, 3) * 0.05;
        const px = x + lean * v * v;
        ctx.beginPath();
        ctx.moveTo(px - thick * 0.6, h * (1 - v));
        ctx.lineTo(px + thick * 0.6, h * (1 - v));
        ctx.stroke();
      }
    }
    for (const v of voices) {
      if (v.age > 3.2) continue;
      for (let k = 0; k < 2; k++) {
        const s = v.index * 7 + k;
        const p = v.age / 3.2;
        const lx = v.x + (rand(s, 4) - 0.5) * u * 0.16 + Math.sin(v.age * 1.8 + s) * u * 0.02;
        const ly = v.y + v.size * 0.4 + p * u * 0.26;
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(0.6 + Math.sin(v.age * 1.5 + s) * 0.7);
        ctx.globalAlpha = 0.5 * v.force;
        ctx.fillStyle = '#8cc4b2';
        ctx.beginPath();
        ctx.ellipse(0, 0, u * 0.016, u * 0.0036, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    }
  },

  /** 电弧游字: a cloud deck lit from inside wherever the song strikes. */
  stormDeck(f) {
    const { ctx, w, h, u, t, voices, motion } = f;
    sky(f, '#1b1a30', '#12132a', '#090a18');
    for (const v of voices) halo(f, v.x, h * 0.16, u * 0.42, '#8f9dff', v.force * 0.3 * f.share);
    for (let row = 0; row < 4; row++) {
      const top = row < 2;
      const baseY = top ? h * (0.13 + row * 0.07) : h * (0.93 - (row - 2) * 0.08);
      const r = u * (0.12 - (row % 2) * 0.025);
      const calm = ['#20213f', '#191a35', '#0f1026', '#161730'][row];
      ctx.fillStyle = litAcross(f, calm, top ? '#6a74c4' : '#2d3164', u * 0.24, 0, top ? 0.72 : 0.5);
      ctx.beginPath();
      if (top) ctx.rect(0, 0, w, baseY);
      else ctx.rect(0, baseY, w, h - baseY);
      const n = Math.ceil(w / (r * 1.05)) + 2;
      const drift = ((t * 4 * (row % 2 ? 1 : -1) * motion) % (r * 1.05)) - r;
      for (let i = 0; i < n; i++) {
        const x = i * r * 1.05 + drift;
        const rr = r * (0.72 + 0.24 * Math.sin(i * 1.9 + row * 2));
        ctx.moveTo(x + rr, baseY);
        ctx.arc(x, baseY, rr, 0, TAU);
      }
      ctx.fill();
    }
  },

  /** 碎晶聚字: the wall of an ice cave; facets around a sung letter catch the light. */
  iceCave(f) {
    const { ctx, w, h, u, t, voices } = f;
    sky(f, '#0d2a3c', '#0a1f2e');
    const cell = u * 0.21;
    const cols = Math.ceil(w / cell) + 1;
    const rows = Math.ceil(h / cell) + 1;
    const px = (i: number, j: number) => (i - 0.5 + (rand(i * 31 + j, 1) - 0.5) * 0.7) * cell;
    const py = (i: number, j: number) => (j - 0.5 + (rand(i * 31 + j, 2) - 0.5) * 0.7) * cell;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        for (let k = 0; k < 2; k++) {
          const a = k ? [i + 1, j] : [i, j];
          const c = k ? [i + 1, j + 1] : [i + 1, j];
          const d = [i, j + 1];
          const x = (px(a[0], a[1]) + px(c[0], c[1]) + px(d[0], d[1])) / 3;
          const y = (py(a[0], a[1]) + py(c[0], c[1]) + py(d[0], d[1])) / 3;
          const tone = rand(i * 53 + j * 7 + k, 3);
          const slow = 0.5 + 0.5 * Math.sin(t * 0.22 + tone * 9);
          const edge = clamp01(Math.hypot(x / w - 0.5, y / h - 0.5) * 1.5);
          const lit = fieldAt2(voices, x, y, u * 0.24);
          ctx.fillStyle = mixHex(mixHex('#0c2637', '#1f5166', tone * 0.4 + edge * 0.35 + slow * 0.1), '#6fb4c9', lit * (0.3 + tone * 0.35));
          ctx.beginPath();
          ctx.moveTo(px(a[0], a[1]), py(a[0], a[1]));
          ctx.lineTo(px(c[0], c[1]), py(c[0], c[1]));
          ctx.lineTo(px(d[0], d[1]), py(d[0], d[1]));
          ctx.closePath();
          ctx.fill();
        }
      }
    }
  },

  /** 熔金烙字: a lava river between dark ridges, welling up under each letter. */
  lavaRiver(f) {
    const { ctx, w, h, u, t, voices, motion } = f;
    sky(f, '#1c0d10', '#2f1412', '#48190f', '#1a0906');
    const line = h * 0.8;
    const ridge = (x: number, s: number, amp: number) =>
      Math.sin((x / w) * 5.2 + s) * amp + Math.sin((x / w) * 11 + s * 2.1) * amp * 0.45 + Math.sin((x / w) * 23 + s) * amp * 0.15;
    ctx.fillStyle = '#241011';
    curve(f, 40, (x) => h * 0.66 + ridge(x, 1.4, u * 0.045));
    closeBelow(f);
    ctx.fill();
    const surface = (x: number) =>
      line + Math.sin((x / w) * 7 + t * 0.25 * motion) * u * 0.008 - fieldAt(voices, x, u * 0.11) * u * 0.05 * motion;
    ctx.fillStyle = litAcross(f, '#7c2408', '#ee8a3a', u * 0.2, 0.06);
    curve(f, 60, surface);
    closeBelow(f);
    ctx.fill();
    ctx.globalCompositeOperation = 'lighter';
    for (const v of voices) halo(f, v.x, line, u * 0.32, '#ff7a26', v.force * 0.2 * f.glow * f.share);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#120706';
    curve(f, 48, (x) => h * 0.865 + ridge(x, 4.1, u * 0.026));
    closeBelow(f);
    ctx.fill();
  },

  /** 镜域回廊: a lake at blue hour; every letter lets its light fall across the water. */
  stillLake(f) {
    const { ctx, w, h, u, t, voices, motion } = f;
    const shore = h * 0.66;
    sky(f, '#0a2230', '#174354', '#0a1d28');
    const hill = (x: number, s: number) => u * (0.05 + 0.045 * Math.sin((x / w) * 4.4 + s) + 0.02 * Math.sin((x / w) * 10 + s * 3));
    ctx.fillStyle = '#0d2b38';
    curve(f, 40, (x) => shore - hill(x, 0.6) - u * 0.03);
    ctx.lineTo(w * 1.02, shore);
    ctx.lineTo(-w * 0.02, shore);
    ctx.fill();
    const g = ctx.createLinearGradient(0, shore, 0, h);
    g.addColorStop(0, '#123c4b');
    g.addColorStop(1, '#071822');
    ctx.fillStyle = g;
    ctx.fillRect(0, shore, w, h - shore);
    const light = tintHex('#bfe6ea', f.accent, 0.25);
    for (const v of voices) {
      if (v.force < 0.02) continue;
      halo(f, v.x, shore, u * 0.2, light, v.force * 0.14 * f.share);
      for (let k = 0; k < 11; k++) {
        const d = k / 11;
        const y = shore + u * 0.012 + d * (h - shore) * 0.92;
        const half = v.size * (0.42 - d * 0.16) * (0.65 + 0.35 * Math.sin(k * 2.4 + t * 1.3 * motion + v.index));
        ctx.fillStyle = hexToRgba(light, v.force * (0.34 - d * 0.26) * (0.4 + 0.6 * f.share));
        ctx.fillRect(v.x - half + Math.sin(k * 1.7 + t * 0.9 * motion) * u * 0.008 * (1 + d), y, half * 2, u * 0.0034);
      }
    }
    ctx.fillStyle = hexToRgba('#d5eef0', 0.05);
    for (let i = 0; i < 26; i++) {
      const d = rand(i, 1);
      const x = (((rand(i, 2) + t * 0.004 * motion) % 1) * 1.2 - 0.1) * w;
      ctx.fillRect(x, shore + d * d * (h - shore), u * (0.05 + 0.12 * d), 1.2);
    }
  },

  /** 幻影拖影: car lights in a long exposure; the traces brighten where the song passes. */
  lightTrails(f) {
    const { ctx, w, h, u, t, voices, motion } = f;
    sky(f, '#1a1226', '#1f1424', '#0f0a16');
    const vx = w * 0.82;
    const vy = h * 0.4;
    halo(f, vx, vy, u * 0.5, '#b0607c', 0.2);
    const tones = ['#d98a4e', '#c65a72', '#8c6ad0', '#e0b070'];
    ctx.lineCap = 'round';
    for (let i = 0; i < 18; i++) {
      const s = i / 17;
      const y0 = h * (0.58 + s * 0.66);
      const tone = tones[i % 4];
      const breathe = 0.5 + 0.5 * Math.sin(t * 0.4 * motion + i * 1.3);
      const g = ctx.createLinearGradient(0, 0, vx, 0);
      for (let k = 0; k <= 10; k++) {
        const lit = fieldAt(voices, (k / 10) * vx, u * 0.17);
        g.addColorStop(k / 10, hexToRgba(tone, 0.07 + breathe * 0.05 + lit * 0.5 * (1 - s * 0.4)));
      }
      ctx.strokeStyle = g;
      ctx.lineWidth = u * (0.002 + s * 0.006);
      ctx.beginPath();
      ctx.moveTo(-10, y0);
      ctx.bezierCurveTo(w * 0.36, h * (0.6 + s * 0.34), w * 0.62, h * (0.47 + s * 0.1), vx, vy);
      ctx.stroke();
    }
  },

  /** 激光织字: warp threads of a loom that part around the letter being sung. */
  warpThreads(f) {
    const { ctx, w, h, u, t, voices, motion } = f;
    sky(f, '#072426', '#0a2f30', '#04171a');
    const n = w > h ? 54 : 32;
    const lit = tintHex('#7fe0cf', f.accent, 0.25);
    ctx.lineWidth = Math.max(1, u * 0.0016);
    for (let i = 0; i <= n; i++) {
      const x0 = (i / n) * w;
      const near = fieldAt(voices, x0, u * 0.1);
      ctx.strokeStyle = hexToRgba(mixHex('#2c6b68', lit, near), 0.24 + near * 0.5);
      ctx.beginPath();
      for (let k = 0; k <= 24; k++) {
        const y = (k / 24) * h;
        let dx = Math.sin(y / (u * 0.4) + t * 0.5 * motion + i * 0.3) * u * 0.002;
        for (const v of voices) {
          if (v.force < 0.02) continue;
          const side = x0 - v.x;
          const reach = v.size * 0.9;
          const e = Math.exp(-((side / reach) ** 2) - ((y - v.y) / (v.size * 1.1)) ** 2);
          dx += Math.tanh(side / (reach * 0.3)) * e * v.size * 0.42 * v.force * motion;
        }
        if (k === 0) ctx.moveTo(x0 + dx, y);
        else ctx.lineTo(x0 + dx, y);
      }
      ctx.stroke();
    }
  },

  /** 星尘铸字: the milky way; each letter hangs one star and the line becomes a constellation. */
  milkyWay(f) {
    const { ctx, w, h, u, t, voices } = f;
    sky(f, '#0b0f2c', '#131a40', '#070a1c');
    for (let i = 0; i < 9; i++) {
      const s = i / 8;
      halo(f, w * s, h * (0.82 - s * 0.62) + Math.sin(i * 2.1) * u * 0.04, u * (0.3 + 0.08 * Math.sin(i * 1.7)), i % 2 ? '#5a5fb4' : '#8a6aa6', 0.13);
    }
    for (let i = 0; i < 120; i++) {
      const s = rand(i, 1);
      const inBand = i % 3 !== 0;
      const x = s * w;
      const y = inBand ? h * (0.82 - s * 0.62) + (rand(i, 2) + rand(i, 4) - 1) * u * 0.3 : rand(i, 2) * h;
      const tw = 0.6 + 0.4 * Math.sin(t * (0.5 + rand(i, 5)) + i);
      ctx.fillStyle = hexToRgba('#dfe6ff', (0.14 + rand(i, 3) * 0.4) * tw);
      const r = u * (0.0008 + rand(i, 6) * 0.0016);
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    let px = 0;
    let py = 0;
    let last = -1;
    const star = tintHex('#ffe9b8', f.accent, 0.25);
    for (const v of voices) {
      const x = v.x;
      const y = Math.max(h * 0.07, v.y - v.size * (1.15 + rand(v.index, 7) * 0.9));
      const on = Math.max(v.force, 0.35 * smoothstep(0, 0.5, v.age) * (1 - smoothstep(5, 8, v.age)));
      if (last >= 0 && v.index === last + 1) {
        const k = smoothstep(0, 0.6, v.age);
        ctx.strokeStyle = hexToRgba(star, on * 0.42);
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + (x - px) * k, py + (y - py) * k);
        ctx.stroke();
      }
      halo(f, x, y, u * 0.045 * (0.6 + v.force), star, on * 0.6 * (0.35 + 0.65 * f.share));
      ctx.fillStyle = hexToRgba('#fffaf0', on);
      ctx.beginPath();
      ctx.arc(x, y, u * 0.0034, 0, TAU);
      ctx.fill();
      px = x;
      py = y;
      last = v.index;
    }
  },

  /** 狂草泼墨: celadon water in the washing bowl; each letter lets one drop of ink open. */
  celadonBowl(f) {
    const { ctx, w, h, u, t, voices, motion } = f;
    sky(f, '#1c3a31', '#234539', '#12271f');
    for (let i = 0; i < 4; i++) {
      const x = w * (0.16 + i * 0.23) + Math.sin(t * 0.11 + i * 2) * u * 0.05 * motion;
      const y = h * (i % 2 ? 0.78 : 0.2) + Math.cos(t * 0.09 + i) * u * 0.04 * motion;
      halo(f, x, y, u * 0.42, '#0a1712', 0.5);
    }
    for (const v of voices) {
      if (v.age > 4.4) continue;
      const p = 1 - Math.exp(-v.age * 0.9);
      const fade = smoothstep(0, 0.35, v.age) * (1 - smoothstep(1.4, 4.4, v.age));
      halo(f, v.x, v.y, v.size * (0.7 + p * 0.9), '#07120e', fade * 0.5 * f.share);
      loop(f, v.x, v.y, v.size * (0.4 + p * 0.85), v.index * 1.9 + v.age * 0.12, 0.08 + p * 0.12);
      ctx.strokeStyle = hexToRgba('#a9cdb9', fade * 0.2);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  },

  /** 重锤诗塔: layered red earth; the strata under a landing letter give way and spring back. */
  strata(f) {
    const { ctx, w, h, u, voices, motion } = f;
    sky(f, '#2b1614', '#3a1c16', '#200f0c');
    halo(f, w * 0.22, h * 0.22, u * 0.5, '#c06a42', 0.12);
    const tones = ['#4a2318', '#5c2c1b', '#43201a', '#6a3620', '#381a15', '#4e261a', '#2b1310'];
    const top = h * 0.74;
    const n = tones.length;
    for (let i = 0; i < n; i++) {
      const d = i / n;
      const y0 = top + d * (h - top);
      const soft = 1 - d;
      ctx.fillStyle = litAcross(f, tones[i], '#b86a3c', u * 0.13, 0, 0.55 * soft);
      curve(f, 72, (x) => {
        let y = y0 + Math.sin((x / w) * 6 + i * 1.3) * u * 0.006 + Math.sin((x / w) * 2.3 + i) * u * 0.008;
        for (const v of voices) {
          const a = Math.max(0, v.age - i * 0.05);
          y += evalRipple(Math.abs(x - v.x), a, u * 0.3, u * 0.3) * u * 0.018 * soft * motion;
          y += Math.exp(-(((x - v.x) / (u * 0.13)) ** 2)) * v.force * u * 0.022 * soft * motion;
        }
        return y;
      });
      closeBelow(f);
      ctx.fill();
    }
  },

  /** 飞白狂刷: fresh paint along the top edge of the canvas; it runs further where the song presses. */
  wetPaint(f) {
    const { ctx, w, h, u, t, voices } = f;
    sky(f, '#2a1428', '#22101f', '#150a15');
    const hues = ['#8f3f4a', '#a8693a', '#5a3f78', '#356a76', '#7c3a66'];
    const n = w > h ? 26 : 16;
    const step = w / n;
    for (let layer = 0; layer < 2; layer++) {
      for (let i = 0; i <= n; i++) {
        const s = i + layer * 41;
        const x = (i + (layer ? 0.5 : 0)) * step;
        const lit = fieldAt(voices, x, u * 0.12);
        const len = h * (0.03 + rand(s, 1) * 0.045 + layer * 0.01) + lit * h * 0.045 + Math.sin(t * 0.2 + s) * u * 0.004;
        const r = step * (0.3 + rand(s, 2) * 0.28);
        ctx.fillStyle = mixHex(mixHex(hues[(i + layer * 2) % 5], '#1c0f1c', layer ? 0.42 : 0.68), '#f0c28a', lit * 0.24);
        ctx.beginPath();
        ctx.moveTo(x - r, -2);
        ctx.lineTo(x - r, len);
        ctx.arc(x, len, r, Math.PI, 0, true);
        ctx.lineTo(x + r, -2);
        ctx.fill();
      }
      ctx.fillStyle = layer ? '#4a2436' : '#2f1a2c';
      ctx.fillRect(0, 0, w, h * (layer ? 0.018 : 0.036));
    }
  },

  /** 巨幕横流: a rainy crossing out of focus; lamps switch on as the lyric walks past them. */
  cityBokeh(f) {
    const { ctx, w, h, u, t, voices, motion } = f;
    sky(f, '#0e1730', '#15203c', '#0a0f1f');
    const tones = ['#e6a35a', '#d9657a', '#6fa8dc', '#f0d08a'];
    const n = w > h ? 24 : 16;
    for (let i = 0; i < n; i++) {
      const x = ((i + rand(i, 1)) / n) * w * 1.04 - w * 0.02 + Math.sin(t * 0.12 + i) * u * 0.006 * motion;
      const y = h * (0.74 + rand(i, 2) * 0.24);
      const r = u * (0.022 + rand(i, 3) * 0.042);
      const lit = fieldAt(voices, x, u * 0.15);
      const tone = tones[Math.floor(rand(i, 4) * 4)];
      ctx.fillStyle = hexToRgba(tone, 0.1 + lit * 0.38);
      ctx.beginPath();
      ctx.arc(x, y, r * (1 + lit * 0.12), 0, TAU);
      ctx.fill();
      ctx.strokeStyle = hexToRgba(tone, 0.12 + lit * 0.3);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  },

  /** 折界迷城: concrete slabs in raking light; the one behind a letter rises out of the row. */
  slabs(f) {
    const { ctx, w, h, u, t, voices, motion } = f;
    sky(f, '#26302f', '#1b2423', '#0f1615');
    const n = w > h ? 11 : 6;
    const step = w / n;
    for (let row = 0; row < 2; row++) {
      for (let i = -1; i <= n; i++) {
        const x = (i + (row ? 0 : 0.5)) * step;
        const lit = fieldAt(voices, x + step * 0.5, step * 0.7);
        const top = h * (row ? 0.62 : 0.3) - rand(i + row * 23, 1) * h * 0.18 - lit * h * 0.05 * motion + Math.sin(t * 0.15 + i) * u * 0.003;
        const g = ctx.createLinearGradient(x, 0, x + step, 0);
        g.addColorStop(0, mixHex(row ? '#2c3836' : '#26312f', '#8fa79c', lit * 0.5));
        g.addColorStop(0.8, mixHex(row ? '#19211f' : '#1c2523', '#4d625b', lit * 0.45));
        g.addColorStop(1, '#0d1312');
        ctx.fillStyle = g;
        ctx.fillRect(x, top, step + 1, h - top);
        ctx.fillStyle = hexToRgba('#dce8dd', 0.07 + lit * 0.22);
        ctx.fillRect(x, top, step, Math.max(1, u * 0.002));
      }
    }
    const shade = ctx.createLinearGradient(0, h * 0.5, 0, h);
    shade.addColorStop(0, 'rgba(8, 13, 12, 0)');
    shade.addColorStop(1, 'rgba(8, 13, 12, 0.8)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, h * 0.5, w, h * 0.5);
  },

  /** 斜环巡字: an orrery; every letter wakes one planet on its orbit. */
  orrery(f) {
    const { ctx, w, h, u, t, voices, motion } = f;
    sky(f, '#0a2a35', '#0c3340', '#061a22');
    const cx = w * 0.5;
    const cy = h * 0.5;
    halo(f, cx, cy, u * 0.7, '#2f7f8e', 0.2);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.5);
    const tones = ['#e4c98f', '#8fd0cf', '#d99a7c', '#b7c6e8', '#a7c79a'];
    for (let i = 0; i < 6; i++) {
      const rx = u * (0.34 + i * 0.13);
      const ry = rx * 0.42;
      const a = rand(i, 1) * TAU + t * (0.05 - i * 0.006) * motion;
      let lit = 0;
      for (const v of voices) if (v.index % 6 === i) lit = Math.max(lit, v.force);
      ctx.strokeStyle = hexToRgba('#9fd6d6', 0.13 + lit * 0.3);
      ctx.lineWidth = 1 + lit;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, TAU);
      ctx.stroke();
      const x = Math.cos(a) * rx;
      const y = Math.sin(a) * ry;
      const tone = tones[i % 5];
      halo(f, x, y, u * 0.1, tone, 0.06 + lit * 0.4);
      ctx.fillStyle = mixHex('#2c5560', tone, 0.35 + lit * 0.65);
      ctx.beginPath();
      ctx.arc(x, y, u * (0.01 + rand(i, 3) * 0.012) * (1 + lit * 0.35), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  },

  /** 星轨罗盘: a night sea chart; new islands surface with their depth lines under each letter. */
  seaChart(f) {
    const { ctx, w, h, u, voices } = f;
    sky(f, '#0a2140', '#0d2a4e', '#07172d');
    ctx.strokeStyle = 'rgba(160, 200, 232, 0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = (w / 2) % (u * 0.2); x < w; x += u * 0.2) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = (h / 2) % (u * 0.2); y < h; y += u * 0.2) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
    const lands = [
      [0.06, 0.9, 0.3],
      [0.95, 0.12, 0.26],
      [0.9, 0.95, 0.2],
    ];
    lands.forEach(([lx, ly, lr], i) => {
      for (let k = 4; k >= 0; k--) {
        loop(f, w * lx, h * ly, u * (lr * 0.45 + k * 0.05), i * 2.1 + 0.6, 0.16, 0.8);
        if (k === 0) {
          ctx.fillStyle = '#1c3f58';
          ctx.fill();
        }
        ctx.strokeStyle = `rgba(150, 200, 230, ${(0.24 - k * 0.04).toFixed(3)})`;
        ctx.stroke();
      }
    });
    const sand = tintHex('#d8c493', f.accent, 0.3);
    for (const v of voices) {
      if (v.age > 4) continue;
      const fade = smoothstep(0, 0.4, v.age) * (1 - smoothstep(1.4, 4, v.age));
      for (let k = 0; k < 3; k++) {
        const grow = smoothstep(k * 0.18, 0.9 + k * 0.3, v.age);
        loop(f, v.x, v.y, v.size * (0.5 + k * 0.3) * (0.6 + 0.4 * grow), v.index * 1.7, 0.13, 0.86);
        if (k === 0) {
          ctx.fillStyle = hexToRgba('#2d6478', fade * 0.6);
          ctx.fill();
        }
        ctx.strokeStyle = hexToRgba(sand, fade * grow * (0.4 - k * 0.11));
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
    }
  },

  /** 斜风诗行: dusk after rain; bands of cloud warm up and a petal leaves each letter. */
  duskWind(f) {
    const { ctx, w, h, u, t, voices, motion } = f;
    sky(f, '#1c2848', '#34325a', '#5c4058', '#7a4d50');
    for (let i = 0; i < 6; i++) {
      const y = h * (0.12 + i * 0.155);
      const lit = i > 1 ? 0.4 : 0.22;
      ctx.fillStyle = litAcross(f, mixHex('#2c3358', '#7d5260', i / 5), '#d99a86', u * 0.3, 0, lit);
      const drift = t * 0.006 * (1 + i * 0.2) * motion + i;
      curve(f, 48, (x) => y + Math.sin((x / w) * 3.1 + drift * 3 + i * 2.2) * u * 0.028);
      for (let k = 48; k >= 0; k--) {
        const x = ((k / 48) * 1.04 - 0.02) * w;
        const thick = u * 0.052 * Math.max(0, Math.sin((x / w) * 2.2 + drift * 2 + i * 1.4));
        ctx.lineTo(x, y + Math.sin((x / w) * 3.1 + drift * 3 + i * 2.2) * u * 0.028 + thick);
      }
      ctx.globalAlpha = 0.62;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    for (const v of voices) {
      if (v.age > 3.4) continue;
      const x = v.x + v.age * u * 0.075 + Math.sin(v.age * 1.6 + v.index) * u * 0.012;
      const y = v.y + v.size * 0.3 + v.age * u * 0.05;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(v.age * 0.9 + v.index);
      ctx.globalAlpha = v.force * 0.75;
      ctx.fillStyle = '#f2c3b4';
      ctx.beginPath();
      ctx.ellipse(0, 0, u * 0.0085, u * 0.0044, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  },

  /** 海报图集墙: a brick wall after dark; a spotlight walks along with the lyric. */
  brickWall(f) {
    const { ctx, w, h, u, voices } = f;
    sky(f, '#2a1717', '#331b19', '#1d0f0f');
    const bh = u * 0.062;
    const bw = bh * 2.5;
    let sx = 0;
    let sy = 0;
    let sum = 0;
    for (const v of voices) {
      sx += v.x * v.force;
      sy += v.y * v.force;
      sum += v.force;
    }
    const on = clamp01(sum);
    const cx = sum > 0 ? sx / sum : w * 0.5;
    const cy = sum > 0 ? sy / sum : h * 0.5;
    for (let j = 0; j * bh < h; j++) {
      for (let i = -1; i * bw < w; i++) {
        const x = i * bw + (j % 2 ? bw / 2 : 0);
        const y = j * bh;
        const d = Math.hypot((x + bw / 2 - cx) / (u * 0.62), (y + bh / 2 - cy) / (u * 0.34));
        const lit = on * Math.exp(-d * d) * 0.55;
        ctx.fillStyle = mixHex(mixHex('#301a18', '#46261f', rand(i * 7 + j * 31, 1)), '#a8624a', lit);
        ctx.fillRect(x + 1, y + 1, bw - 2, bh - 2);
      }
    }
  },

  /** 十四行蓝图: drafting paper; a compass circle and its centre marks are drawn around each letter. */
  blueprint(f) {
    const { ctx, w, h, u, voices } = f;
    sky(f, '#123a66', '#0f3159', '#0a2443');
    const cell = u * 0.05;
    for (let pass = 0; pass < 2; pass++) {
      const step = cell * (pass ? 5 : 1);
      ctx.strokeStyle = `rgba(186, 218, 248, ${pass ? 0.12 : 0.045})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = (w / 2) % step; x < w; x += step) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (let y = (h / 2) % step; y < h; y += step) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();
    }
    for (const v of voices) {
      if (v.age > 4) continue;
      const fade = 1 - smoothstep(1.6, 4, v.age);
      const r = v.size * 0.82;
      const p = smoothstep(0, 0.9, v.age);
      ctx.strokeStyle = `rgba(200, 228, 255, ${(0.44 * fade).toFixed(3)})`;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(v.x, v.y, r, -Math.PI / 2, -Math.PI / 2 + TAU * p);
      ctx.stroke();
      ctx.strokeStyle = `rgba(200, 228, 255, ${(0.2 * fade * p).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(v.x - r * 1.35 * p, v.y);
      ctx.lineTo(v.x + r * 1.35 * p, v.y);
      ctx.moveTo(v.x, v.y - r * 1.35 * p);
      ctx.lineTo(v.x, v.y + r * 1.35 * p);
      ctx.stroke();
    }
  },

  /** 丁达尔光刻: a misty forest; each letter wakes a few fireflies between the trunks. */
  forest(f) {
    const { ctx, w, h, u, t, voices, motion } = f;
    sky(f, '#1b3324', '#17301f', '#0a170f');
    for (let row = 0; row < 3; row++) {
      const n = (w > h ? 6 : 4) - row;
      for (let i = 0; i < n; i++) {
        const x = ((i + 0.2 + rand(i + row * 13, 1) * 0.6) / n) * w;
        const half = u * (0.012 + row * 0.011) * (0.8 + rand(i + row * 13, 2) * 0.5);
        const lit = fieldAt(voices, x, u * 0.14);
        ctx.fillStyle = mixHex(['#20402b', '#142c1c', '#0a1910'][row], '#5f8a55', lit * (0.3 - row * 0.08));
        ctx.beginPath();
        ctx.moveTo(x - half * 0.7, -2);
        ctx.lineTo(x + half * 0.7, -2);
        ctx.quadraticCurveTo(x + half * 0.8, h * 0.7, x + half * 1.9, h + 2);
        ctx.lineTo(x - half * 1.9, h + 2);
        ctx.quadraticCurveTo(x - half * 0.8, h * 0.7, x - half * 0.7, -2);
        ctx.fill();
      }
      const mist = ctx.createLinearGradient(0, h * 0.5, 0, h);
      mist.addColorStop(0, 'rgba(120, 160, 128, 0)');
      mist.addColorStop(1, 'rgba(120, 160, 128, 0.07)');
      ctx.fillStyle = mist;
      ctx.fillRect(0, h * 0.5, w, h * 0.5);
    }
    const fly = tintHex('#f0e08a', f.accent, 0.25);
    for (const v of voices) {
      if (v.age > 3.4) continue;
      const swarm = f.share > 0.6 ? 2 : v.index % 2;
      for (let k = 0; k < swarm; k++) {
        const s = v.index * 5 + k;
        const x = v.x + (rand(s, 1) - 0.5) * u * 0.2 + Math.sin(v.age * 1.1 + s) * u * 0.02 * motion;
        const y = v.y + (rand(s, 2) - 0.2) * u * 0.16 - v.age * u * 0.03 + Math.sin(t * 0.8 + s) * u * 0.004;
        halo(f, x, y, u * 0.03, fly, v.force * 0.55);
        ctx.fillStyle = hexToRgba('#fffbe0', v.force * 0.9);
        ctx.beginPath();
        ctx.arc(x, y, u * 0.0024, 0, TAU);
        ctx.fill();
      }
    }
  },

  /** 环幕急旋: slow spiral arms; the arm passing a letter lights up around it. */
  spiralArms(f) {
    const { ctx, w, h, u, t, voices, motion } = f;
    sky(f, '#251540', '#2e1a4c', '#150b26');
    const cx = w * 0.5;
    const cy = h * 0.5;
    halo(f, cx, cy, u * 0.55, '#8a5ad0', 0.16);
    const lit = tintHex('#e2b4ff', f.accent, 0.3);
    const reach = Math.hypot(w, h) * 0.56;
    ctx.lineCap = 'round';
    for (let arm = 0; arm < 4; arm++) {
      let px = 0;
      let py = 0;
      for (let i = 0; i <= 34; i++) {
        const k = i / 34;
        const r = u * 0.1 + k * k * reach;
        const a = arm * (TAU / 4) + k * 3.4 - t * 0.03 * motion;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r * 0.72;
        if (i > 0) {
          const near = fieldAt2(voices, x, y, u * 0.2);
          ctx.strokeStyle = mixHex(mixHex('#2b1848', '#3a2260', k), lit, near * 0.42);
          ctx.lineWidth = u * (0.008 + k * 0.05);
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(x, y);
          ctx.stroke();
        }
        px = x;
        py = y;
      }
    }
  },

  /** 撕贴狂想: big sheets of torn colour paper; the sheet under a letter lifts off the board. */
  cutPaper(f) {
    const { ctx, w, h, u, t, voices, motion } = f;
    sky(f, '#12383a', '#0f3032', '#0b2224');
    const sheets: Array<[number, number, number, number, string]> = [
      [0.1, 0.2, 0.3, 0.34, '#1b4a4b'],
      [0.36, 0.86, 0.34, 0.26, '#5e4822'],
      [0.62, 0.12, 0.32, 0.26, '#5f3029'],
      [0.9, 0.46, 0.24, 0.44, '#24504c'],
      [0.82, 0.92, 0.28, 0.24, '#4a2c3b'],
      [0.04, 0.78, 0.2, 0.36, '#263f58'],
    ];
    sheets.forEach(([sx, sy, sw, sh, tone], i) => {
      const x = sx * w;
      const y = sy * h;
      const lift = fieldAt(voices, x, w * sw * 0.5) * motion;
      ctx.save();
      ctx.translate(x, y - lift * u * 0.018);
      ctx.rotate((rand(i, 1) - 0.5) * 0.34 + lift * 0.03 + Math.sin(t * 0.14 + i) * 0.004);
      for (let pass = 0; pass < 2; pass++) {
        const off = pass ? 0 : u * (0.006 + lift * 0.022);
        ctx.fillStyle = pass ? mixHex(tone, '#f0d9a8', lift * 0.22) : 'rgba(3, 14, 15, 0.42)';
        ctx.beginPath();
        for (let k = 0; k < 44; k++) {
          const e = k / 11;
          const side = Math.floor(e);
          const q = e - side;
          const jag = (rand(i * 50 + k, 2) - 0.5) * u * 0.014;
          const hw = w * sw * 0.5;
          const hh = h * sh * 0.5;
          const ex = side === 0 ? -hw + q * 2 * hw : side === 1 ? hw + jag : side === 2 ? hw - q * 2 * hw : -hw + jag;
          const ey = side === 0 ? -hh + jag : side === 1 ? -hh + q * 2 * hh : side === 2 ? hh + jag : hh - q * 2 * hh;
          if (k === 0) ctx.moveTo(ex + off, ey + off);
          else ctx.lineTo(ex + off, ey + off);
        }
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    });
  },
} satisfies Record<string, Painter>;

export type AtmosphereKind = keyof typeof PAINTERS;
export const ATMOSPHERE_KINDS = Object.keys(PAINTERS) as AtmosphereKind[];

interface Lingering {
  place: Place;
  startMs: number;
  index: number;
}

/** Remembers where the letters of a scene stand and tells which of them are sounding. */
export class VoiceTracker {
  private readonly places = new Map<number, Place>();
  private lineIndex = -1;
  private starts: number[] = [];
  private lingering: Lingering[] = [];
  private lastMs = 0;
  private base = 1;

  /**
   * Tells the scenery where letter `index` stands. Call it while the letter is drawn; the current
   * canvas transform is taken into account, so scenes with a camera need nothing extra.
   */
  mark(ctx: CanvasRenderingContext2D | null, index: number, x: number, y: number, size: number): void {
    const m = typeof ctx?.getTransform === 'function' ? ctx.getTransform() : null;
    if (m && Number.isFinite(m.a) && Number.isFinite(m.e)) {
      const k = Math.hypot(m.a, m.b) / this.base;
      this.places.set(index, {
        x: (m.a * x + m.c * y + m.e) / this.base,
        y: (m.b * x + m.d * y + m.f) / this.base,
        size: size * k,
      });
    } else {
      this.places.set(index, { x, y, size });
    }
  }

  /** Call once per frame, before the letters are drawn. Without a canvas, places are taken as given. */
  listen(ctx: CanvasRenderingContext2D | null, input: VoiceInput): Voice[] {
    const m = typeof ctx?.getTransform === 'function' ? ctx.getTransform() : null;
    this.base = m && m.a > 0 ? m.a : 1;
    return this.collect(input);
  }

  private collect(input: VoiceInput): Voice[] {
    const { w, h, effectiveMs, states, lineIndex } = input;
    // A seek is not a line change: nothing of the old place may linger
    if (effectiveMs < this.lastMs - 40 || effectiveMs > this.lastMs + 2500) {
      this.lingering = [];
      if (lineIndex !== this.lineIndex) this.places.clear();
    }
    if (lineIndex !== this.lineIndex) {
      this.starts.forEach((startMs, index) => {
        const place = this.places.get(index);
        if (place && effectiveMs - startMs > 0) this.lingering.push({ place, startMs, index });
      });
      this.places.clear();
      this.lineIndex = lineIndex;
    }
    this.lastMs = effectiveMs;
    this.starts = states.map((s) => s.startMs);
    this.lingering = this.lingering.filter((l) => effectiveMs - l.startMs < 3400).slice(-24);

    const voices: Voice[] = this.lingering.map((l) => {
      const age = (effectiveMs - l.startMs) / 1000;
      return { ...l.place, age, index: l.index, force: evalVoiceForce(age) };
    });
    const n = states.length;
    for (let i = 0; i < n; i++) {
      const s = states[i];
      const age = (effectiveMs - s.startMs) / 1000;
      if (!(s.isActive || s.isSung) || !(age > 0) || age > 8) continue;
      // Until the scene has drawn this line once, letters are assumed to stand evenly in the middle
      const place = this.places.get(i) ?? {
        x: w * (0.5 + ((i + 0.5) / n - 0.5) * 0.7),
        y: h * 0.5,
        size: Math.min(w, h) * 0.09,
      };
      voices.push({ ...place, age, index: i, force: evalVoiceForce(age) });
    }
    return voices;
  }
}

export class SceneAtmosphere extends VoiceTracker {
  constructor(private readonly kind: AtmosphereKind) {
    super();
  }

  paint(ctx: CanvasRenderingContext2D, input: AtmosphereInput): void {
    const voices = this.listen(ctx, input);
    ctx.clearRect(0, 0, input.w, input.h);
    if (input.transparentBg) return;
    ctx.save();
    PAINTERS[this.kind]({
      ctx,
      w: input.w,
      h: input.h,
      u: Math.min(input.w, input.h),
      t: input.timeSec,
      accent: input.accentHex,
      bass: clamp01(input.bass ?? 0),
      glow: Math.min(1.4, Math.max(0, input.glow ?? 1)),
      motion: clamp01(input.motion ?? 1),
      voices,
      share: voiceShare(voices),
    });
    ctx.restore();
  }
}
