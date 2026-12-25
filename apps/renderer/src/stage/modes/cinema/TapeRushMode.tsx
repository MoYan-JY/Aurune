// SPDX-License-Identifier: GPL-3.0-only

import { smoothstep } from './cinemaModeKernels';
import { createMetamorphMode, type MetaFrame, type MetaScene } from './MetamorphStage';
import { mixHex } from './livingKernels';
import { beatMoves, hash01, land, trackKeys, whip, type TrackKey } from './kineticTypeKernels';
import { arrive, beginType, createPlanner, setBeat, type, type LinePlan, type SetChar, type Take } from './kineticTypeStage';

const DESK = '#d8d2ee';
const DESK_LOW = '#c3bbe2';
const TAPES = [
  { base: '#17151d', ink: '#fdf6ea' },
  { base: '#ff5b22', ink: '#1c100b' },
  { base: '#fffaf0', ink: '#17151d' },
  { base: '#2a3fe0', ink: '#fdf6ea' },
] as const;

interface Tape {
  /** Middle of the strip on screen, slope, half its thickness */
  y: number;
  slope: number;
  half: number;
  /** Middle of the word along the strip */
  at: number;
  /** Side the strip is thrown from */
  side: number;
  tone: (typeof TAPES)[number];
  chars: SetChar[];
  width: number;
  px: number;
  start: number;
  dur: number;
}

interface Desk {
  tapes: Tape[];
  keys: TrackKey[];
}

function lay(f: MetaFrame, plan: LinePlan): Desk {
  const { area, w } = f;
  const n = plan.beats.length;
  const weight = plan.beats.map((b) => (b.hero && n > 1 ? 1.5 : 1));
  const total = weight.reduce((s, x) => s + x, 0);
  const pitch = Math.min(area.height / total, area.height * (n > 1 ? 0.36 : 0.44), w * 0.3);
  const moves = beatMoves(plan.beats, 620, 210);
  let y = area.cy - (pitch * total) / 2;
  const first = Math.floor(hash01(plan.lineIdx, 5) * 4);
  const tapes = plan.beats.map((b, i): Tape => {
    const room = pitch * weight[i];
    const px = Math.min(room * 0.62, (area.width * 0.86) / b.width) * Math.min(1.1, f.fontScale);
    const half = Math.max(px * 0.62, room * 0.37);
    // Steep enough to cross at the edges of the desk, never over a word
    const steep = n > 1 ? Math.min(0.085, (room * 0.17) / (w * 0.32)) : 0.09;
    const free = Math.max(0, area.width - b.width * px) / 2;
    const at = n > 1 ? ((i + plan.lineIdx) % 2 ? 1 : -1) * free * (0.25 + 0.4 * hash01(plan.lineIdx, i, 9)) : 0;
    const tape: Tape = {
      y: y + room / 2,
      slope: ((i + plan.lineIdx) % 2 ? 1 : -1) * steep * (0.65 + 0.35 * hash01(plan.lineIdx, i, 2)),
      half,
      at,
      side: (i + plan.lineIdx) % 2 ? 1 : -1,
      tone: TAPES[(first + i) % TAPES.length],
      chars: setBeat(plan, i, -(b.width * px) / 2, px * 0.02, px),
      width: b.width * px,
      px,
      start: moves[i].ms,
      dur: Math.max(380, moves[i].dur),
    };
    y += room;
    return tape;
  });
  const keys = tapes.map((t, i) => ({ ...moves[i], v: [t.at * 0.22, (t.y - area.cy) * 0.22, n > 1 ? 0.07 : 0.02, -t.slope * 0.45] }));
  if (n > 1) keys.push({ ms: Math.max(plan.beats[n - 1].startMs + 420, plan.endMs - 260), dur: 900, v: [0, 0, 0, 0] });
  return { tapes, keys };
}

class TapeRushScene implements MetaScene {
  private readonly planner = createPlanner({ target: 2.8, max: 5.6, minHoldMs: 620, shoveMs: 820 });
  private readonly desks = new Map<string, Desk>();

  private deskOf(f: MetaFrame, plan: LinePlan): Desk {
    const a = f.area;
    const key = `${plan.lineIdx}|${plan.chars.map((c) => c.char).join('')}|${f.trackKey}|${Math.round(a.width)}x${Math.round(a.height)}|${f.fontScale}`;
    let hit = this.desks.get(key);
    if (!hit) {
      hit = lay(f, plan);
      if (this.desks.size > 8) this.desks.clear();
      this.desks.set(key, hit);
    }
    return hit;
  }

  private strip(f: MetaFrame, take: Take, plan: LinePlan, tape: Tape, out: number, alpha: number): void {
    const { ctx, w } = f;
    const still = !f.motion;
    const p = still ? (take.now >= tape.start ? 1 : 0) : (take.now - tape.start) / tape.dur;
    if (p <= 0 || out >= 1 || alpha <= 0.01) return;
    const e = still ? 1 : whip(p);
    const reach = w * 0.78;
    // The loose end runs across the desk; the word rides just behind it
    const head = -reach + reach * 2 * Math.min(1, e * 1.05);
    const tail = -reach + reach * 2 * out;
    const s = tape.side;
    const x0 = s < 0 ? tail : -head;
    const x1 = s < 0 ? head : -tail;
    if (x1 - x0 < 1) return;
    const slide = still ? 0 : -s * (1 - e) * w * 1.05 + s * out * w * 1.5;
    const creep = still ? 0 : -s * Math.min(6, (take.now - tape.start) / 1000) * tape.px * 0.045 * f.motion;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(w / 2, tape.y);
    ctx.rotate(tape.slope);
    if (!f.transparentBg) {
      ctx.fillStyle = 'rgba(48, 36, 88, 0.2)';
      ctx.fillRect(x0 + tape.px * 0.05, -tape.half + tape.px * 0.1, x1 - x0, tape.half * 2);
    }
    ctx.fillStyle = tape.tone.base;
    ctx.fillRect(x0, -tape.half, x1 - x0, tape.half * 2);
    ctx.beginPath();
    ctx.rect(x0, -tape.half, x1 - x0, tape.half * 2);
    ctx.clip();
    // Two hairlines along the edges give the strip its speed
    const line = Math.max(1.5, tape.half * 0.035);
    ctx.fillStyle = mixHex(tape.tone.base, tape.tone.ink, 0.38);
    ctx.fillRect(x0, -tape.half * 0.88, x1 - x0, line);
    ctx.fillRect(x0, tape.half * 0.88 - line, x1 - x0, line);
    beginType(f);
    const ox = tape.at + slide + creep;
    const faint = mixHex(tape.tone.base, tape.tone.ink, 0.09);
    const wait = mixHex(tape.tone.base, tape.tone.ink, 0.3);
    if (!f.eco) {
      // The same word printed on along the strip, almost the colour of the strip itself
      const pitch = tape.width + tape.px * 0.9;
      ctx.fillStyle = faint;
      for (const k of [-2, -1, 1, 2]) {
        if (Math.abs(ox + k * pitch) - tape.width / 2 > reach) continue;
        for (const c of tape.chars) type(ctx, c.char, ox + k * pitch + c.x, c.y, c.px);
      }
    }
    for (const c of tape.chars) {
      const q = still ? (take.now >= c.startMs ? 1 : 0) : arrive(c, take.now);
      const j = land(q, 2.1);
      ctx.fillStyle = q > 0 ? mixHex(wait, tape.tone.ink, Math.min(1, q * 2.4)) : wait;
      const hop = q > 0 && q < 1 ? Math.sin(Math.PI * q) : 0;
      type(ctx, c.char, ox + c.x, c.y - hop * c.px * 0.07, c.px * (q > 0 ? 0.9 + 0.1 * j + hop * 0.08 : 0.9), 1, 1, hop * 0.05 * -s);
    }
    ctx.restore();
  }

  private paint(f: MetaFrame, take: Take, plan: LinePlan, leaving: number, alpha: number): void {
    const { ctx, w } = f;
    const desk = this.deskOf(f, plan);
    if (desk.tapes.length === 0) return;
    const m = f.motion;
    const [x, y, z, roll] = m ? trackKeys(desk.keys, take.now) : [0, 0, 0, 0];
    const age = (take.now - plan.startMs) / 1000;
    ctx.save();
    ctx.translate(w / 2, f.area.cy);
    ctx.scale(1 + z * m, 1 + z * m);
    ctx.rotate((roll + Math.sin(age * 0.5) * 0.006) * m);
    ctx.translate(-w / 2 - x * m, -f.area.cy - y * m);
    desk.tapes.forEach((t, i) => {
      // Pulled off the desk one after the other
      const wait = desk.tapes.length > 1 ? (i / desk.tapes.length) * 0.3 : 0;
      const out = m ? whip((leaving - wait) / 0.68) : 0;
      this.strip(f, take, plan, t, leaving > 0 ? out : 0, alpha);
    });
    ctx.restore();
  }

  draw(f: MetaFrame): void {
    const { ctx, w, h } = f;
    const take = this.planner.take(f);
    if (!f.transparentBg) {
      const g = ctx.createLinearGradient(0, 0, w * 0.4, h);
      g.addColorStop(0, DESK);
      g.addColorStop(1, DESK_LOW);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
    if (take.prev) this.paint(f, take, take.prev, take.u, f.motion ? 1 : 1 - smoothstep(0, 0.6, take.u));
    this.paint(f, take, take.line, take.hold < 1 ? 1 - take.hold : 0, f.motion || !take.prev ? 1 : smoothstep(0.4, 1, take.u));
  }

  dispose(): void {
    this.desks.clear();
    this.planner.clear();
  }
}

/** 斜带飞字: strips of coloured tape shoot across the desk with one word each, and are pulled away again. */
export const TapeRushMode = createMetamorphMode({ id: 'tape_rush', transition: 'take', roomy: true, captionDark: true, createScene: () => new TapeRushScene() });
