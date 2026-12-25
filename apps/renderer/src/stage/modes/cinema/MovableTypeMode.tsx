// SPDX-License-Identifier: GPL-3.0-only

/**
 * 百变活字. Every sentence is set in another way and every word arrives in another way.
 * Keeps the id `ridge_line_glyph` of the stage it replaced (叠嶂声脊), so saved choices stay valid.
 */

import { atLeast, atMost, css, hsl, hue, type Rgb } from './typeColor';
import { clamp01, expoOut, inOut, pose, setLine, smooth, type KShot } from './movableType';
import { createTypeStage, type Ink, type LineView, type TypeFrame, type TypeStyle } from './typeStage';

interface Look {
  back: Rgb;
  deep: Rgb;
  glow: Rgb;
  text: Rgb;
  hot: Rgb;
  line: Rgb;
}

/** Night, paper, flood: all three come from the accent colour and the one across from it. */
export function looks(accent: Rgb): Look[] {
  const [h, s0] = hue(accent);
  const s = Math.max(0.45, Math.min(1, s0));
  // Yellow goes dull when it is darkened; it turns towards orange instead
  const warm = h > 35 && h < 75 ? h - 22 : h;
  const cool = h + 165;
  return [
    { back: hsl(cool, 0.42, 0.085), deep: hsl(cool, 0.6, 0.24), glow: hsl(warm, s * 0.8, 0.3), text: [252, 250, 246], hot: atLeast(hsl(h, Math.max(0.8, s), 0.68), 0.4), line: hsl(cool, 0.35, 0.7) },
    { back: hsl(h, 0.35, 0.95), deep: hsl(h, 0.6, 0.86), glow: hsl(cool, 0.5, 0.88), text: hsl(cool, 0.4, 0.1), hot: atMost(hsl(warm - 6, Math.max(0.8, s), 0.46), 0.2), line: hsl(cool, 0.2, 0.35) },
    { back: atLeast(atMost(hsl(warm, Math.max(0.72, s * 0.95), 0.5), 0.23), 0.12), deep: atMost(hsl(warm - 16, Math.max(0.72, s), 0.42), 0.16), glow: atMost(hsl(warm + 12, 0.92, 0.55), 0.3), text: [255, 254, 250], hot: atMost(hsl(cool, 0.5, 0.11), 0.012), line: [255, 246, 226] },
  ];
}

/** Over somebody else's picture only light letters are safe. */
const paletteFor = (accent: Rgb, transparent: boolean): Look[] => {
  const three = looks(accent);
  return transparent ? [three[0], three[0], three[0]] : three;
};
/** The colours of a poster sentence: ground, and the plate that cuts through it */
const posterPair = (shot: KShot): readonly [number, number] => ([[1, 0], [0, 2], [2, 1]] as const)[Math.floor(shot.seed * 3) % 3];

function drawing(f: Pick<TypeFrame<KShot>, 'pen' | 't' | 'accent' | 'bass' | 'tuning' | 'transparent' | 'low'>) {
  const { pen, t } = f;
  const { ctx, w, h, u } = pen;
  const palette = paletteFor(f.accent, f.transparent);
  const amount = 0.55 + 0.45 * f.tuning.intensity;

  /** Plates and lines behind the words of one card or sentence. */
  const backdrop = (look: Look, since: number, ghost: string, flow: number, seed: number, plate: Path2D | null, other: Look) => {
    if (f.transparent) return;
    ctx.fillStyle = css(look.back);
    ctx.fillRect(-w, -h, w * 3, h * 3);
    // Two slow pools of light keep the ground from being flat
    for (let i = 0; i < 2; i++) {
      const gx = w * (0.5 + 0.42 * Math.sin(t * (0.13 + i * 0.05) + seed * 9 + i * 2.6));
      const gy = h * (0.5 + 0.4 * Math.cos(t * (0.11 + i * 0.04) + seed * 5 + i * 1.7));
      const gr = Math.max(w, h) * (0.5 + 0.08 * f.bass);
      const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
      const pool = i ? look.glow : look.deep;
      g.addColorStop(0, css(pool, 0.9));
      g.addColorStop(1, css(pool, 0));
      ctx.fillStyle = g;
      ctx.fillRect(-w, -h, w * 3, h * 3);
    }
    // Broad currents, moving all the time
    for (let i = 0; i < (f.low ? 2 : 4); i++) {
      const y0 = h * (f.low ? 0.25 + i * 0.5 : 0.12 + i * 0.26);
      const th = h * (0.1 + 0.05 * Math.sin(t * 0.2 + i));
      const wave = (x: number, k: number) =>
        y0 + Math.tan(flow) * (x - w / 2) + h * 0.12 * Math.sin(x / w * 3.1 + t * (0.22 + i * 0.04) + seed * 11 + i * 1.7) + h * 0.05 * Math.sin(x / w * 7 - t * 0.31 + i + k);
      ctx.fillStyle = css(i % 2 ? look.glow : look.deep, (look === palette[0] ? 0.34 : 0.4) * Math.min(1.3, 0.4 + 0.6 * f.tuning.density));
      ctx.beginPath();
      for (let x = -w * 0.1; x <= w * 1.11; x += w / 24) ctx.lineTo(x, wave(x, 0) - th);
      for (let x = w * 1.1; x >= -w * 0.11; x -= w / 24) ctx.lineTo(x, wave(x, 0.9) + th * Math.sin(x / w * 2.4 + i + t * 0.17));
      ctx.fill();
    }
    if (plate) {
      ctx.fillStyle = css(other.back);
      ctx.fill(plate);
    }
    // One giant character far behind, sliding against the words
    if (ghost) {
      ctx.save();
      const far = 1 - expoOut(since / 0.9);
      ctx.translate(w * (0.5 + 0.24 * (seed > 0.5 ? 1 : -1)) - (since * 9 + far * 160) * u, h * 0.5 + since * 3 * u);
      ctx.rotate(flow * 0.7 + (seed - 0.5) * 0.3);
      ctx.globalAlpha = look === palette[1] ? 0.06 : 0.085;
      ctx.font = `${pen.weight} ${Math.round(Math.max(w, h) * 0.72)}px ${pen.font}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = css(look.text);
      ctx.fillText(ghost, 0, 0);
      ctx.restore();
    }
    // Hairlines along the flow, drawn as the words arrive
    ctx.strokeStyle = css(look.line, 0.5);
    ctx.lineWidth = Math.max(1, 1.3 * u);
    const run = expoOut(since / 1.1);
    for (let i = 0; i < 2; i++) {
      const y = h * (i ? 0.88 : 0.12) + Math.sin(seed * 20 + i) * h * 0.03;
      const x0 = i ? w * 1.02 : -w * 0.02;
      const len = w * (0.34 + 0.3 * seed) * run * (i ? -1 : 1);
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x0 + len, y + Math.tan(flow) * len);
      ctx.stroke();
    }
  };

  const letters = (shot: KShot, look: Look, card: number, soften: number) => {
    const text = css(look.text);
    const hot = css(look.hot);
    const night = look === palette[0];
    const last = Math.max(...shot.glyphs.filter((g) => g.card === card).map((g) => g.endSec));
    let mx = 0;
    let my = 0;
    let n = 0;
    for (const g of shot.glyphs)
      if (g.card === card) {
        mx += g.x;
        my += g.y;
        n++;
      }
    mx /= n || 1;
    my /= n || 1;
    // When all is sung the words slowly draw apart
    const open = 1 + 0.06 * (1 - Math.exp(-Math.max(0, t - last) * 0.5)) * amount;
    for (const g of shot.glyphs) {
      if (g.card !== card) continue;
      const k = pose(g, t, amount);
      if (!k) continue;
      const size = g.size;
      const x = mx + (g.x - mx) * open + k.dx * size;
      const y = my + (g.y - my) * open + k.dy * size;
      const blur = Math.min(1, Math.max(k.blur * Math.min(1.4, 0.4 + 0.6 * f.tuning.blur), soften));
      const passed = 1 - 0.16 * smooth((t - g.endSec) / 0.6) * (1 - k.sung);
      const put = (dx: number, alpha: number) => {
        ctx.save();
        ctx.translate(x + dx, y);
        ctx.rotate(g.rot + k.rot);
        ctx.scale(k.sx, k.sy);
        if (k.sung > 0.02 && dx === 0 && blur < 0.5) {
          pen.stamp(g.char, size * 1.08, { color: hot, soft: 2 }, alpha * k.sung * (night ? 0.75 : 0.32) * (0.6 + 0.4 * f.tuning.glow), k.sx);
        }
        if (blur < 0.98) {
          pen.stamp(g.char, size, { color: text }, alpha * passed * (1 - blur), k.sx);
          if (k.sung > 0.02) {
            pen.stamp(g.char, size, { color: hot }, alpha * (1 - blur) * k.sung, k.sx);
          }
        }
        if (blur > 0.02) {
          pen.stamp(g.char, size, { color: text, soft: 1 }, alpha * Math.min(1, blur * 1.3) * 0.8, k.sx);
        }
        ctx.restore();
      };
      if (Math.abs(k.trail) > 0.03) for (let i = 3; i > 0; i--) put(k.trail * size * 0.22 * i, k.alpha * 0.16 * (4 - i) * 0.7);
      put(0, k.alpha);
    }
  };

  const drawShot = (view: LineView<KShot>, soften: number) => {
    const { scene: shot, from } = view;
    if (!shot.glyphs.length) return;
    const base = palette[shot.look];
    const since = Math.max(0, t - from);
    ctx.save();
    // The camera never stops: a quick arrival, then a slow push
    const push = 1 + 0.05 * (1 - Math.exp(-since * 0.35)) + 0.06 * (1 - expoOut(since / 0.6)) + f.bass * 0.012 * f.tuning.intensity;
    let fx = 0;
    let fy = 0;
    if (shot.setting === 'ribbon') {
      let sum = 1e-6;
      for (const g of shot.glyphs) {
        const mid = (g.startSec + Math.min(g.endSec, g.startSec + 0.8)) / 2;
        const q = Math.exp(-Math.pow((t - mid) / 0.55, 2)) + (g === shot.glyphs[t > g.endSec ? shot.glyphs.length - 1 : 0] ? 1e-4 : 0);
        fx += (g.x - w / 2) * q;
        fy += (g.y - h / 2) * q;
        sum += q;
      }
      // A short sentence needs no travelling: all of it stays in view
      const left = Math.min(...shot.glyphs.map((g) => g.x - g.size));
      const right = Math.max(...shot.glyphs.map((g) => g.x + g.size));
      const need = clamp01((right - left - w * 0.7) / (w * 0.5));
      fx = (fx / sum) * need;
      fy = (fy / sum) * 0.35 * need;
    }
    const roll = shot.flow * 0.12 + 0.02 * Math.sin(t * 0.3 + shot.seed * 9);

    if (shot.setting === 'poster') {
      const ci = Math.max(0, shot.cards.findIndex((c) => t < c.end));
      const c = shot.cards[ci] ?? shot.cards[shot.cards.length - 1];
      const at = ci === 0 ? from : c.start;
      const into = Math.max(0, t - at);
      const [ground, cut] = posterPair(shot);
      const look = palette[ground];
      const other = palette[cut];
      // A plate cuts through the words; inside it their colour turns over
      const plate = new Path2D();
      const e = expoOut(into / 0.55);
      const a = c.flow + (ci % 2 ? 0.5 : -0.35);
      const L = Math.hypot(w, h);
      const wide = (ci % 2 ? 0.34 : 0.62) * h * (0.35 + 0.65 * e);
      const off = (ci % 2 ? 0.02 : 0.42) * h + into * 5 * u;
      const nx = -Math.sin(a);
      const ny = Math.cos(a);
      const ex = Math.cos(a) * L;
      const ey = Math.sin(a) * L;
      const px = w / 2 + nx * off + (1 - e) * w * 0.5 * (ci % 2 ? 1 : -1);
      const py = h / 2 + ny * off;
      plate.moveTo(px - ex - nx * wide * 0.5, py - ey - ny * wide * 0.5);
      plate.lineTo(px + ex - nx * wide * 0.5, py + ey - ny * wide * 0.5);
      plate.lineTo(px + ex + nx * wide * 0.5, py + ey + ny * wide * 0.5);
      plate.lineTo(px - ex + nx * wide * 0.5, py - ey + ny * wide * 0.5);
      plate.closePath();
      backdrop(look, into, c.ghost, c.flow, (shot.seed * 7 + ci * 0.37) % 1, plate, other);
      const zoom = 1 + 0.16 * (1 - expoOut(into / 0.45)) + 0.03 * into;
      const cam = () => {
        ctx.translate(w / 2, h / 2);
        ctx.scale(zoom, zoom);
        ctx.translate(-w / 2 - Math.cos(c.flow) * into * 10 * u, -h / 2);
      };
      const outside = new Path2D();
      outside.rect(-w, -h, w * 3, h * 3);
      outside.addPath(plate);
      for (const [area, l] of [[outside, look], [plate, other]] as const) {
        ctx.save();
        if (!f.transparent) ctx.clip(area, 'evenodd');
        cam();
        letters(shot, l, ci, soften);
        ctx.restore();
        if (f.transparent) break;
      }
    } else {
      const ghost = shot.setting !== 'stairs' ? shot.glyphs.find((g) => g.hero)?.char ?? '' : '';
      backdrop(base, since, ghost, shot.flow, shot.seed, null, base);
      ctx.translate(w / 2, h / 2);
      ctx.rotate(roll);
      ctx.scale(push, push);
      ctx.translate(-w / 2 - fx, -h / 2 - fy);
      for (const r of shot.rules) {
        const e = expoOut((t - r.at) / 0.9);
        if (e <= 0) continue;
        ctx.strokeStyle = css(base.line, 0.75);
        ctx.lineWidth = Math.max(1, 1.5 * u);
        ctx.beginPath();
        ctx.moveTo(r.x0, r.y);
        ctx.lineTo(r.x0 + (r.x1 - r.x0) * e, r.y);
        ctx.moveTo(r.x0, r.y - 9 * u);
        ctx.lineTo(r.x0, r.y + 9 * u);
        ctx.stroke();
      }
      // The heaviest word sends a ring out when it lands
      const top = shot.glyphs.find((g) => g.hero);
      const hit = top ? t - top.startSec - 0.06 : -1;
      if (top && hit > 0 && hit < 1.3) {
        const all2 = shot.glyphs.filter((g) => g.hero);
        const mx = all2.reduce((s, g) => s + g.x, 0) / all2.length;
        const my = all2.reduce((s, g) => s + g.y, 0) / all2.length;
        for (const [lag, wd] of [[0, 5], [0.13, 1.6]] as const) {
          const e = expoOut((hit - lag) / 1.1);
          if (e <= 0) continue;
          ctx.globalAlpha = (1 - e) * 0.9;
          ctx.strokeStyle = css(base.hot);
          ctx.lineWidth = wd * u;
          ctx.beginPath();
          ctx.arc(mx, my, top.size * (0.5 + 1.5 * e), 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      letters(shot, base, 0, soften);
    }
    ctx.restore();
  };

  return { palette, backdrop, drawShot };
}

export const movableTypeStyle: TypeStyle<KShot> = {
  weight: 800,
  early: 0.3,
  span: 0.5,
  compose: (i) => setLine(i.chars, Math.max(0, i.idx), i.endSec, i.w, i.h, i.scale, i.advance, i.idx < 0 ? 'hero' : undefined),
  quiet(f) {
    const { palette, backdrop } = drawing(f);
    backdrop(palette[0], 9, '', 0.06, 0.37, null, palette[0]);
  },
  inks(scene, accent, transparent) {
    const look = paletteFor(accent, transparent)[scene.setting === 'poster' ? posterPair(scene)[0] : scene.look];
    const soft: Ink = { color: css(look.hot), soft: 2 };
    return scene.glyphs.flatMap((g) => [
      [g.char, { color: css(look.text) }, g.size * 1.2],
      [g.char, { color: css(look.hot) }, g.size * 1.2],
      [g.char, soft, g.size],
    ] as Array<[string, Ink, number]>);
  },
  frame(f) {
    const { palette, drawShot } = drawing(f);
    const { ctx, w, h } = f.pen;
    const { cur, prev, q } = f;
    if (!prev) {
      drawShot(cur, 0);
      return;
    }
    const way = ((cur.idx * 7) % 3 + 3) % 3;
    const e = inOut(q);
    if (way === 0) {
      // Pushed out by the next one
      const down = cur.idx % 2 === 0;
      for (const [v, off] of [[prev, -e], [cur, 1 - e]] as const) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(down ? 0 : off * w, down ? off * h : 0, w, h);
        ctx.clip();
        ctx.translate(down ? 0 : off * w, down ? off * h : 0);
        drawShot(v, Math.min(0.5, Math.sin(Math.PI * q) * 0.5));
        ctx.restore();
      }
    } else if (way === 1) {
      // Grows out of focus, through the colour of the next one, and into it
      const first = e < 0.5;
      const z = first ? 1 + e * 0.5 : 1;
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.scale(z, z);
      ctx.translate(-w / 2, -h / 2);
      if (first) drawShot(prev, Math.min(1, e * 2.4));
      else drawShot(cur, 0.8 * (1 - e) * 2);
      ctx.restore();
      if (!f.transparent) {
        ctx.fillStyle = css(palette[cur.scene.look].back, smooth(1 - Math.abs(e - 0.5) * 2));
        ctx.fillRect(0, 0, w, h);
      }
    } else {
      // A slanted band sweeps over and leaves the new sentence behind it
      drawShot(prev, 0);
      const s = -0.25 + 1.5 * e;
      const lean = 0.18 * h;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(-w, 0);
      ctx.lineTo(s * w + lean, 0);
      ctx.lineTo(s * w - lean, h);
      ctx.lineTo(-w, h);
      ctx.clip();
      drawShot(cur, 0);
      ctx.restore();
      if (!f.transparent) {
        const b = 0.2 * Math.sin(Math.PI * q) * w;
        ctx.fillStyle = css(palette[2].back);
        ctx.beginPath();
        ctx.moveTo(s * w + lean, 0);
        ctx.lineTo(s * w + lean + b, 0);
        ctx.lineTo(s * w - lean + b, h);
        ctx.lineTo(s * w - lean, h);
        ctx.fill();
      }
    }
  },
};

export const MovableTypeMode = createTypeStage(movableTypeStyle, 'MovableTypeMode');
