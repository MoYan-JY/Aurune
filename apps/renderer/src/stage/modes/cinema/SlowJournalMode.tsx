// SPDX-License-Identifier: GPL-3.0-only

/** 慢页诗刊 (`slow_journal`). Pages of a quiet magazine: wide margins, hairlines, and words that rise from behind them. */

import { createSeededRng } from '../../core/layoutPacker';
import { clamp01, inOut, smooth, toWords, type Word } from './movableType';
import { atMost, css, hsl, hue, mix, type Rgb } from './typeColor';
import { emWidth, heroOf, singing, toSpots, type Slab, type Spot } from './typeSetting';
import { createTypeStage, type LineView, type TypeFrame, type TypeStyle } from './typeStage';

type Plan = 'initial' | 'columns' | 'ledger' | 'aside';
const PLANS: readonly Plan[] = ['aside', 'columns', 'initial', 'ledger'];

interface Row {
  spots: Spot[];
  /** The hairline the row rises from: y for rows, x for columns */
  line: number;
  from: number;
  to: number;
  at: number;
}
interface Leaf {
  plan: Plan;
  rows: Row[];
  /** Block of colour on the page */
  plate: { x: number; y: number; w: number; h: number; round: boolean };
  folio: { left: string; right: string; no: string; y: number; size: number; m: number };
  tone: number;
  seed: number;
}

const PAPERS: readonly Rgb[] = [[245, 241, 232], [236, 238, 234], [243, 235, 228], [233, 236, 241]];
const INK: Rgb = [36, 34, 38];

const plateTone = (accent: Rgb, i: number): Rgb => {
  const [h, s] = hue(accent);
  return hsl((h + [0, 188, 336, 218][i % 4]) % 360, Math.min(0.46, 0.22 + s * 0.3), 0.72);
};

function paper(f: Pick<TypeFrame<Leaf>, 'pen' | 't' | 'transparent'>, tone: number): void {
  if (f.transparent) return;
  const { ctx, w, h } = f.pen;
  const base = PAPERS[tone % 4];
  ctx.globalAlpha = 1;
  ctx.fillStyle = css(base);
  ctx.fillRect(0, 0, w, h);
  // Afternoon light through a window crosses the page
  const x = w * (0.5 + 0.3 * Math.sin(f.t * 0.07));
  for (let i = 0; i < 3; i++) {
    const bx = x + (i - 1) * w * 0.2;
    ctx.fillStyle = css(mix(base, [255, 253, 244], 0.85), 0.6);
    ctx.beginPath();
    ctx.moveTo(bx, 0);
    ctx.lineTo(bx + w * 0.13, 0);
    ctx.lineTo(bx + w * 0.13 - h * 0.42, h);
    ctx.lineTo(bx - h * 0.42, h);
    ctx.fill();
  }
}

function leaf(f: Pick<TypeFrame<Leaf>, 'pen' | 't' | 'accent' | 'tuning' | 'transparent' | 'bass'>, view: LineView<Leaf>, leave: number, enter: number): void {
  const { pen, t } = f;
  const { ctx, w, h, u } = pen;
  const s = view.scene;
  const [h0] = hue(f.accent);
  const ink = f.transparent ? '#f7f3ea' : css(INK);
  const hot = f.transparent ? css(hsl(h0, 0.8, 0.78)) : css(atMost(hsl(h0, 0.75, 0.4), 0.16));
  const line = f.transparent ? 'rgba(247, 243, 234, 0.7)' : css(INK, 0.62);
  const since = t - view.from;
  const amount = 0.55 + 0.45 * f.tuning.intensity;
  const seen = (1 - smooth(leave * 1.25)) * smooth(enter * 1.4 - 0.4);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  const z = 1 + 0.03 * (1 - Math.exp(-since * 0.2));
  ctx.scale(z, z);
  ctx.translate(-w / 2, -h / 2);
  // The picture of the page: one soft shape, slowly travelling
  if (!f.transparent) {
    const p = s.plate;
    const grow = inOut(clamp01(since / 1.5));
    ctx.globalAlpha = seen;
    const g = ctx.createLinearGradient(p.x, p.y, p.x + p.w, p.y + p.h);
    const c = plateTone(f.accent, s.tone);
    g.addColorStop(0, css(mix(c, [255, 255, 255], 0.3)));
    g.addColorStop(1, css(c));
    ctx.fillStyle = g;
    const px = p.x + Math.sin(t * 0.17 + s.seed * 7) * 16 * u;
    const py = p.y + Math.cos(t * 0.14 + s.seed * 5) * 14 * u;
    ctx.beginPath();
    if (p.round) ctx.arc(px + p.w / 2, py + p.h / 2, (p.w / 2) * (0.86 + 0.14 * grow) * (1 + 0.012 * f.bass), 0, Math.PI * 2);
    else ctx.rect(px, py + p.h * (1 - grow), p.w, p.h * grow);
    ctx.fill();
  }
  const fo = s.folio;
  ctx.globalAlpha = seen * 0.62 * smooth((since - 0.3) / 1.2);
  ctx.fillStyle = ink;
  ctx.font = `400 ${fo.size}px ${pen.font}`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillText(fo.left, fo.m, fo.y);
  ctx.textAlign = 'right';
  ctx.fillText(fo.no, w - fo.m, fo.y);
  if (fo.right) {
    ctx.textAlign = 'left';
    ctx.fillText(fo.right, fo.m, h - fo.y + fo.size * 0.7);
  }
  const down = s.plan === 'columns';
  s.rows.forEach((r, ri) => {
    const lay = inOut(clamp01((t - r.at + 0.75) / 0.9));
    if (lay <= 0) return;
    ctx.globalAlpha = 0.8 * seen;
    ctx.strokeStyle = line;
    ctx.lineWidth = Math.max(1, 1.25 * u);
    ctx.beginPath();
    const end = r.from + (r.to - r.from) * lay;
    if (down) {
      ctx.moveTo(r.line, r.from);
      ctx.lineTo(r.line, end);
    } else {
      ctx.moveTo(r.from, r.line);
      ctx.lineTo(end, r.line);
    }
    ctx.stroke();
    // Letters come out from behind their line, never past it
    ctx.save();
    ctx.beginPath();
    if (down) ctx.rect(r.line - w * 2, -h, w * 2 - 2 * u, h * 3);
    else ctx.rect(-w, -h, w * 3, r.line + h - 2 * u);
    ctx.clip();
    for (const g of r.spots) {
      const a = t - g.startSec + 0.38;
      if (a <= 0) continue;
      const e = 1 - Math.pow(1 - clamp01(a / 0.85), 3.4);
      const on = singing(g, t, 0.05, 0.9);
      const rise = (1 - e) * g.size * 1.25;
      const sink = inOut(clamp01((leave - ri * 0.05) / 0.8)) * g.size * 1.35;
      const float = Math.sin(t * 0.5 + g.order * 0.6) * 0.012 * g.size - on * 0.045 * g.size * amount;
      const x = g.x + (down ? rise + sink : 0) + (down ? float : 0);
      const y = g.y + (down ? 0 : rise + sink) + (down ? 0 : float);
      const lean = (1 - e) * 0.1;
      const alpha = smooth(enter * 1.4 - 0.4);
      if (f.transparent) pen.glyph(g.char, x, y, g.size * 1.06, { color: '#04060c', soft: 2 }, { rot: lean, alpha: alpha * 0.6 });
      pen.glyph(g.char, x, y, g.size, { color: ink }, { rot: lean, alpha: alpha * (1 - on * 0.95) });
      if (on > 0.02) pen.glyph(g.char, x, y, g.size, { color: hot }, { rot: lean, alpha: alpha * on, sx: 1 + 0.05 * on * amount, sy: 1 + 0.05 * on * amount });
    }
    ctx.restore();
  });
  ctx.restore();
  ctx.globalAlpha = 1;
}

export const slowJournalStyle: TypeStyle<Leaf> = {
  face: '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "SimSun", "宋体", Georgia, serif',
  weight: 500,
  early: 0.5,
  span: 1,
  compose(i) {
    const rand = createSeededRng(i.idx * 9043 + i.chars.length * 19 + 13);
    const words = toWords(i.chars);
    const hero = heroOf(words);
    const { w, h } = i;
    const tall = h > w;
    const u = Math.min(w, h * 1.5) / 1000;
    const latin = words.some((wd) => wd.latin);
    const total = words.reduce((s, wd) => s + emWidth(wd, i.advance), 0);
    let plan = PLANS[((i.idx % 4) + 4) % 4];
    if ((plan === 'columns' && latin) || (plan === 'initial' && (total < 4 || latin))) plan = 'ledger';
    const m = w * (tall ? 0.1 : 0.09);
    const rows: Row[] = [];
    const chunk = (list: readonly Word[], per: number): Word[][] => {
      const out: Word[][] = [[]];
      let len = 0;
      for (const wd of list) {
        const l = emWidth(wd, i.advance);
        if (len > 0 && len + l > per) {
          out.push([]);
          len = 0;
        }
        out[out.length - 1].push(wd);
        len += l + (wd.latin ? 0.3 : 0.06);
      }
      return out;
    };
    const longest = Math.max(1, ...words.map((wd) => emWidth(wd, i.advance)));
    let order = 0;
    const lay = (list: Word[], x: number, y: number, size: number, down: boolean, track: number): { spots: Spot[]; len: number } => {
      const slabs: Slab[] = [];
      let at = 0;
      for (const word of list) {
        const l = (down ? word.chars.length * 1.04 : emWidth(word, i.advance)) * size;
        slabs.push(down ? { word, idx: words.indexOf(word), x, y: y + at + l / 2, size, rot: 0, down } : { word, idx: words.indexOf(word), x: x + at + l / 2, y, size, rot: 0 });
        at += l + size * (word.latin ? 0.3 : track);
      }
      return { spots: toSpots(slabs, i.advance, rand, hero).map((g) => ({ ...g, order: order++ })), len: at };
    };
    let plate: Leaf['plate'] = { x: w * 0.6, y: h * 0.2, w: Math.min(w, h) * 0.5, h: Math.min(w, h) * 0.5, round: true };
    if (words.length) {
      if (plan === 'columns') {
        const per = Math.max(longest, tall ? 6 : 5);
        const parts = chunk(words, per);
        const most = Math.max(...parts.map((p) => p.reduce((s, wd) => s + wd.chars.length * 1.04 + 0.1, 0)));
        const size = Math.min((h * 0.6) / most, (w * (tall ? 0.72 : 0.6)) / (parts.length * 1.62), h * (tall ? 0.1 : total < 6 ? 0.165 : 0.135)) * i.scale;
        const step = size * 1.62;
        const right = w * (tall ? 0.5 : 0.56) + (parts.length * step) / 2;
        parts.forEach((p, k) => {
          const x = right - step * (k + 0.5);
          const y = h * 0.19 + (k % 2 ? size * 0.6 : 0);
          const { spots, len } = lay(p, x, y, size, true, 0.1);
          rows.push({ spots, line: x + size * 0.68, from: h * 0.13, to: Math.max(y + len, h * 0.62), at: spots[0].startSec });
        });
        plate = { x: w * 0.08, y: h * 0.34, w: w * (tall ? 0.3 : 0.2), h: h * 0.5, round: false };
      } else {
        const room = plan === 'initial' ? 0.5 : plan === 'aside' ? 0.62 : 0.8;
        const per = Math.max(longest, Math.sqrt(total * (tall ? 1.9 : plan === 'ledger' ? 4.6 : 3.8)));
        const first = plan === 'initial' ? words[0].chars[0] : null;
        const rest = first ? [{ ...words[0], chars: words[0].chars.slice(1) }, ...words.slice(1)].filter((wd) => wd.chars.length) : words;
        const parts = chunk(rest, per);
        const wide = Math.max(...parts.map((p) => p.reduce((s, wd) => s + emWidth(wd, i.advance) + (wd.latin ? 0.3 : 0.06), 0)));
        const lead = 1.62;
        const cap = h * (tall ? 0.085 : plan === 'aside' ? 0.15 : 0.13) * (total < 6 ? 1.4 : 1);
        const size = Math.min((w * (tall ? 0.8 : room)) / wide, (h * 0.62) / (parts.length * lead), cap) * Math.min(1.12, i.scale);
        const block = parts.length * size * lead;
        const big = Math.min(h * (tall ? 0.24 : 0.5), w * 0.34);
        const top = tall && first ? h * 0.24 + big : plan === 'aside' ? h * 0.8 - block : (h - block) / 2 + h * 0.02;
        const x0 = first ? (tall ? m : m + big * 1.12) : plan === 'aside' ? m : (w - wide * size) / 2;
        if (first) {
          const y = tall ? h * 0.2 + big * 0.5 : h * 0.5;
          rows.push({
            spots: [{ ...first, x: m + big * 0.5, y, size: big, rot: 0, word: 0, at: 0, of: 1, order: order++, seed: rand(), hero: true }],
            line: y + big * 0.6, from: m, to: m + big, at: first.startSec,
          });
        }
        parts.forEach((p, k) => {
          const y = top + (k + 0.5) * size * lead;
          const shift = plan === 'ledger' ? 0 : plan === 'aside' ? k * size * (tall ? 0.35 : 0.7) : 0;
          const x = plan === 'ledger' && k % 2 ? x0 + (wide * size - p.reduce((s, wd) => s + (emWidth(wd, i.advance) + (wd.latin ? 0.3 : 0.06)) * size, 0)) : x0 + shift;
          const { spots, len } = lay(p, Math.min(x, w - m * 0.6 - p.reduce((s, wd) => s + emWidth(wd, i.advance) * size, 0)), y, size, false, 0.06);
          rows.push({ spots, line: y + size * 0.66, from: plan === 'ledger' ? x0 : x, to: plan === 'ledger' ? x0 + wide * size : x + Math.max(len, w * 0.3), at: spots[0].startSec });
        });
        if (plan === 'initial') plate = { x: tall ? w * 0.46 : w * 0.7, y: tall ? h * 0.12 : h * 0.1, w: w * (tall ? 0.46 : 0.2), h: h * (tall ? 0.22 : 0.44), round: false };
        else if (plan === 'aside') plate = { x: w * (tall ? 0.36 : 0.62), y: h * 0.1, w: Math.min(w, h) * 0.58, h: Math.min(w, h) * 0.58, round: true };
        else plate = { x: (w - Math.min(w, h) * 0.72) / 2, y: h / 2 - Math.min(w, h) * 0.36, w: Math.min(w, h) * 0.72, h: Math.min(w, h) * 0.72, round: true };
      }
    }
    const cut = (s: string) => (Array.from(s).length > 22 ? `${Array.from(s).slice(0, 21).join('')}…` : s);
    return {
      plan,
      rows,
      plate,
      folio: { left: i.idx < 0 ? '' : cut(i.title), right: cut(i.artist), no: i.idx < 0 ? '' : String(i.idx + 1).padStart(2, '0'), y: h * 0.085, size: Math.max(11, 17 * u), m },
      tone: i.idx + 4,
      seed: rand(),
    };
  },
  quiet: (f) => paper(f, 0),
  frame(f) {
    const { cur, prev, q, pen } = f;
    const { ctx, w, h } = pen;
    const e = inOut(q);
    if (!prev) {
      paper(f, cur.scene.tone);
      leaf(f, cur, 0, 1);
      return;
    }
    if (f.transparent) {
      leaf(f, prev, q, 1);
      leaf(f, cur, 0, q);
      return;
    }
    // The next page is drawn over this one from the right
    paper(f, prev.scene.tone);
    ctx.save();
    ctx.translate(-w * 0.16 * e, 0);
    leaf(f, prev, q * 0.8, 1);
    ctx.restore();
    const x = w * (1 - e);
    const sh = ctx.createLinearGradient(x - w * 0.06, 0, x, 0);
    sh.addColorStop(0, 'rgba(60, 50, 44, 0)');
    sh.addColorStop(1, 'rgba(60, 50, 44, 0.2)');
    ctx.globalAlpha = 1 - e * 0.6;
    ctx.fillStyle = sh;
    ctx.fillRect(x - w * 0.06, 0, w * 0.06, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, 0, w, h);
    ctx.clip();
    paper(f, cur.scene.tone);
    ctx.translate(x * 0.5, 0);
    leaf(f, cur, 0, 1);
    ctx.restore();
  },
};

export const SlowJournalMode = createTypeStage(slowJournalStyle, 'SlowJournalMode');
