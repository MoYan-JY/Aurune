// SPDX-License-Identifier: GPL-3.0-only

import { hexToRgba } from '../stageModeUtils';
import { smoothstep } from './cinemaModeKernels';
import { createMetamorphMode, type MetaFrame, type MetaScene } from './MetamorphStage';
import { mixHex, tintHex } from './livingKernels';
import { land, trackKeys, whip, type TrackKey } from './kineticTypeKernels';
import { arrive, createPlanner, drawOnWall, setBeat, type LinePlan, type SetChar, type WallPlane } from './kineticTypeStage';

const DEEP = '#0f0a22';
const HAZE = '#6a2b4b';
const BONE = '#f6efe0';

interface Slab {
  chars: SetChar[];
  /** Middle of the word and the direction it runs in, seen from above */
  x: number;
  z: number;
  angle: number;
  width: number;
  size: number;
  hero: boolean;
  startMs: number;
  /** When the next word calls the camera away, and how fast */
  leaveMs: number;
  leaveDur: number;
}

interface Stretch {
  slabs: Slab[];
  /** Eye x, z and heading for each word */
  stops: Array<{ ms: number; dur: number; v: [number, number, number] }>;
}

/** Distance along the way between two words, in letter heights */
const PACE = 3.3;
/** Focal length in heights of the lyric area */
const FOCAL = 1.05;

class DepthWalkScene implements MetaScene {
  private readonly planner = createPlanner({ target: 2.6, max: 5.2, minHoldMs: 700, shoveMs: 1000 });
  private readonly stretches = new Map<string, Stretch>();
  /** Words before each line; the way never restarts */
  private counts: number[] = [0];
  private countKey = '';

  private before(f: MetaFrame, lineIdx: number): number {
    if (this.countKey !== f.trackKey) {
      this.countKey = f.trackKey;
      this.counts = [0];
      this.stretches.clear();
    }
    for (let i = this.counts.length; i <= lineIdx; i++) this.counts.push(this.counts[i - 1] + Math.max(1, this.planner.of(f, i - 1).beats.length));
    return this.counts[lineIdx] ?? 0;
  }

  private stretchOf(f: MetaFrame, plan: LinePlan): Stretch {
    const from = f.lines.length > 0 ? this.before(f, plan.lineIdx) : 0;
    const view = f.w / Math.max(1, f.area.height);
    const key = `${plan.lineIdx}|${plan.chars.map((c) => c.char).join('')}|${f.trackKey}|${view.toFixed(2)}`;
    let hit = this.stretches.get(key);
    if (hit) return hit;
    const slabs = plan.beats.map((b, i): Slab => {
      const n = from + i;
      const side = n % 2 ? 1 : -1;
      const size = b.hero && plan.beats.length > 1 ? 1.24 : 1;
      const width = b.width * size;
      const angle = side * (f.portrait ? 0.5 : 0.66);
      return { chars: setBeat(plan, i, -width / 2, 0, size), x: side * (f.portrait ? 0.75 : 1.15), z: n * PACE, angle: -angle, width, size, hero: b.hero, startMs: b.startMs, leaveMs: 9e9, leaveDur: 1 };
    });
    const prevEnd = plan.lineIdx > 0 && f.lines.length > 0 ? this.planner.of(f, plan.lineIdx - 1).endMs : -9e9;
    const stops = plan.beats.map((b, i) => {
      const s = slabs[i];
      const hold = (plan.beats[i + 1]?.startMs ?? b.endMs + 700) - b.startMs;
      const rest = i === 0 ? Math.max(0, b.startMs - prevEnd) : 0;
      const lead = 200 + Math.min(500, rest * 0.7);
      // Far enough back for the word to fill most of the view
      const wide = f.portrait ? 0.84 : 0.6;
      const back = Math.max((s.width * FOCAL * Math.min(1, view / 1.2)) / (wide * Math.min(view, 1.9)), s.size * 1.9);
      const face = s.angle * 0.72;
      return { ms: b.startMs - lead, dur: Math.max(420, Math.min(1150, hold * 0.95 + lead * 0.6)), v: [s.x + Math.sin(face) * back, s.z - Math.cos(face) * back, -face] as [number, number, number] };
    });
    hit = { slabs, stops };
    if (this.stretches.size > 12) this.stretches.clear();
    this.stretches.set(key, hit);
    return hit;
  }

  draw(f: MetaFrame): void {
    const { ctx, w } = f;
    const take = this.planner.take(f);
    const now = take.now;
    const idx = f.lineIdx;
    const plans: LinePlan[] = [];
    if (f.lines.length === 0) plans.push(take.line);
    else for (let i = Math.max(0, idx - 1); i <= Math.min(f.lines.length - 1, idx + 1); i++) plans.push(this.planner.of(f, i));
    const parts = plans.map((plan) => ({ plan, way: this.stretchOf(f, plan) }));

    const keys: TrackKey[] = parts.flatMap((p) => p.way.stops);
    const eye = keys.length ? (f.motion ? trackKeys(keys, now) : [...keys.reduce((a, k) => (k.ms <= now ? k : a), keys[0]).v]) : [0, -3, 0];
    // Feet keep moving while a word is held
    let step = 0;
    if (f.motion) {
      keys.forEach((k, i) => {
        const next = keys[i + 1];
        if (k.ms <= now) step += smoothstep(k.dur * 0.5, k.dur + 2600, now - k.ms) * 0.42 * (next ? 1 - whip((now - next.ms) / next.dur) : 1);
      });
    }
    const heading = eye[2] + Math.sin(f.timeSec * 0.45) * 0.012 * f.motion;
    const ex = eye[0] + Math.sin(heading) * step + Math.sin(f.timeSec * 0.37) * 0.03 * f.motion;
    const ez = eye[1] + Math.cos(heading) * step;
    const focal = f.area.height * FOCAL * Math.min(1, w / (f.area.height * 1.2));
    const cx = w / 2;
    const cy = f.area.cy;
    const cos = Math.cos(heading);
    const sin = Math.sin(heading);
    const toView = (x: number, z: number): [number, number] => {
      const dx = x - ex;
      const dz = z - ez;
      return [dx * cos - dz * sin, dx * sin + dz * cos];
    };
    const ground = 1.18;
    const accent = tintHex('#ffb35c', f.accent, 0.35);
    if (!f.transparentBg) this.night(f, cy, focal, ground, ez, toView);

    const all = parts.flatMap(({ way }) => way.slabs).sort((a, b) => b.z - a.z);
    // Words that were sung slip past; only the next one is announced in the haze
    const queue = [...all].reverse();
    queue.forEach((s, i) => {
      s.leaveMs = keys[i + 1]?.ms ?? 9e9;
      s.leaveDur = keys[i + 1]?.dur ?? 1;
    });
    const ahead = queue.find((s) => s.startMs > now);
    for (const s of all) {
      const [ox, oz] = toView(s.x, s.z);
      if (oz < -2 || oz > PACE * 5.5) continue;
      const dir = s.angle;
      // Direction of the word turned into the view
      const dx = Math.cos(dir);
      const dz = Math.sin(dir);
      const wall: WallPlane = { ox, oz, rx: dx * cos - dz * sin, rz: dx * sin + dz * cos, cx, cy, focal };
      const past = 1 - smoothstep(0.06, 0.46, (now - s.leaveMs) / s.leaveDur);
      if (past <= 0.01 && oz < PACE * 1.5) continue;
      const near = smoothstep(0.35, 1.3, oz) * past;
      const fog = smoothstep(2.6, PACE * 4.4, oz);
      const shade = Math.round(fog * 7) / 7;
      const px = Math.min(400, (focal / Math.max(0.8, oz)) * s.size * f.dpr);
      for (const c of s.chars) {
        const p = f.motion ? arrive(c, now) : now >= c.startMs ? 1 : 0;
        const lit = p > 0;
        const color = mixHex(lit ? (s.hero ? accent : BONE) : '#b8788e', HAZE, lit ? shade * 0.8 : shade);
        const sprite = f.bank.sprite(c.char, f.fontCss, px, color);
        const e = lit ? land(p, 1.7) : 1;
        const rise = lit ? (1 - e) * 0.22 : 0;
        const step1 = f.eco ? 6 : 4;
        if (!lit) {
          if (s.startMs > now && s !== ahead) continue;
          ctx.globalAlpha = (s === ahead ? 0.24 : 0.5) * near * (1 - fog * 0.6) * take.hold;
          drawOnWall(ctx, sprite, wall, c.x, 0, s.size * 0.98, w, step1);
          continue;
        }
        const a = near * take.hold;
        if (!f.transparentBg && fog < 0.7) {
          // Wet floor: the word again, upside down and faint
          ctx.globalAlpha = a * 0.09 * Math.min(1, p * 2);
          drawOnWall(ctx, sprite, wall, c.x, 2 * ground - rise, s.size * e, w, step1 * 2, true);
        }
        ctx.globalAlpha = a * Math.min(1, p * 3);
        drawOnWall(ctx, sprite, wall, c.x, rise, s.size * (0.72 + 0.28 * e), w, step1);
      }
    }
    ctx.globalAlpha = 1;
  }

  private night(f: MetaFrame, cy: number, focal: number, ground: number, ez: number, toView: (x: number, z: number) => [number, number]): void {
    const { ctx, w, h } = f;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, DEEP);
    g.addColorStop(Math.min(0.9, cy / h), HAZE);
    g.addColorStop(Math.min(0.94, cy / h + 0.04), '#2a1535');
    g.addColorStop(1, DEEP);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // Two rows of thin lamps carry the walking speed
    const gap = PACE / 2;
    const first = Math.floor((ez - 1) / gap);
    for (let i = first + 12; i >= first; i--) {
      for (const side of [-1, 1]) {
        const [x, z] = toView(side * 4.4, i * gap);
        if (z < 0.5) continue;
        const k = focal / z;
        const sx = w / 2 + x * k;
        if (sx < -40 || sx > w + 40) continue;
        const a = (1 - smoothstep(4, gap * 11, z)) * smoothstep(0.5, 1.6, z);
        const thick = Math.max(1, 0.035 * k);
        const top = cy - 2.1 * k;
        const foot = cy + ground * k;
        const beam = ctx.createLinearGradient(0, top, 0, foot);
        beam.addColorStop(0, 'rgba(255, 176, 138, 0)');
        beam.addColorStop(0.7, `rgba(255, 176, 138, ${(0.46 * a).toFixed(3)})`);
        beam.addColorStop(1, `rgba(255, 226, 200, ${(0.8 * a).toFixed(3)})`);
        ctx.fillStyle = beam;
        ctx.fillRect(sx - thick / 2, top, thick, foot - top);
        const pool = ctx.createLinearGradient(0, foot, 0, foot + 0.9 * k);
        pool.addColorStop(0, `rgba(255, 176, 138, ${(0.24 * a).toFixed(3)})`);
        pool.addColorStop(1, 'rgba(255, 176, 138, 0)');
        ctx.fillStyle = pool;
        ctx.fillRect(sx - thick, foot, thick * 2, 0.9 * k);
      }
    }
    // Light at the end of the way
    const [lx, lz] = toView(0, ez + 40);
    const x = w / 2 + (lx / Math.max(1, lz)) * focal;
    const glow = ctx.createRadialGradient(x, cy, 2, x, cy, Math.max(w, h) * 0.5);
    glow.addColorStop(0, hexToRgba('#ff8f5e', 0.3 * Math.min(1.2, f.glow)));
    glow.addColorStop(1, hexToRgba('#ff8f5e', 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  }

  dispose(): void {
    this.stretches.clear();
    this.planner.clear();
  }
}

/** 字阵穿行: words stand left and right of an endless way; the camera walks on and turns to each. */
export const DepthWalkMode = createMetamorphMode({ id: 'depth_walk', transition: 'take', roomy: true, createScene: () => new DepthWalkScene() });
