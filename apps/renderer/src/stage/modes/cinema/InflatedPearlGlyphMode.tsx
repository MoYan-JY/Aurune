// SPDX-License-Identifier: GPL-3.0-only

import { parseHexRgb } from '../stageModeUtils';
import { clamp01, easeOutBack, smoothstep } from './cinemaModeKernels';
import { classifyHeroChars, hashUnit } from './glyphFxKernels';
import { createMetamorphMode, lineAdvances, paintBackdrop, type MetaFrame, type MetaScene } from './MetamorphStage';
import { createCanvas, drawSprite, SPRITE_EM } from './metamorphEngine';
import { duskHex, hslToRgb, inflateHeight, layoutMetaLine, rgbToHsl, toneHex } from './metamorphKernels';

/**
 * 字形幻变 04 · 鼓胀珠光 (`inflated_pearl_glyph`)
 * Foil letters lie flat until they are sung, then inflate into glossy pearl balloons. The volume is
 * real: a height map is grown from the strokes and lit per pixel once, then cached as a sprite.
 */
/** One finish per line: a mixed handful of colours reads as clutter */
const HUES: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0.78, 0.62],
  [0, 0.42, 0.86],
  [-20, 0.7, 0.68],
];

/** Outline growth in cells: balloons are a little fatter than the letter they fill */
const growFor = (n: number) => n * 0.0085;

function shadePearl(height: Float32Array, sdf: Float32Array, n: number, hex: string, out: Uint8ClampedArray, puff: number): void {
  const [h0, s0, l0] = rgbToHsl(...parseHexRgb(hex));
  const tone = (l: number, shift = 0) => hslToRgb(h0 + shift, s0, l);
  const lo = tone(l0 * 0.34, -16);
  const mid = tone(l0 * 0.94);
  const hi = tone(Math.min(0.95, l0 + 0.24), 10);
  const grow = growFor(n);
  const norm = Math.hypot(0.4, 0.62, 0.72);
  const [lx, ly, lz] = [-0.4 / norm, -0.62 / norm, 0.72 / norm];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const o = i * 4;
      const cover = clamp01(0.5 - (sdf[i] - grow));
      if (cover <= 0) {
        out[o + 3] = 0;
        continue;
      }
      const gx = (x < n - 1 ? height[i + 1] : 0) - (x > 0 ? height[i - 1] : 0);
      const gy = (y < n - 1 ? height[i + n] : 0) - (y > 0 ? height[i - n] : 0);
      const nx0 = -gx * 0.5 * puff;
      const ny0 = -gy * 0.5 * puff;
      const nz = 1 / Math.sqrt(nx0 * nx0 + ny0 * ny0 + 1);
      const nx = nx0 * nz;
      const ny = ny0 * nz;
      const diff = Math.max(0, nx * lx + ny * ly + nz * lz);
      // Softbox overhead: one long highlight along the upper flank of every tube
      const box = smoothstep(0.34, 0.52, -ny * 0.86 - nx * 0.36) * (1 - smoothstep(0.7, 0.86, -ny * 0.86 - nx * 0.36));
      const spec = Math.pow(Math.max(0, nx * -0.22 + ny * -0.36 + nz * 0.906), 60);
      // Warm bounce from below and a pearl sheen that shifts hue with the viewing angle
      const bounce = smoothstep(0.35, 0.95, ny) * 0.55;
      const rim = Math.pow(1 - nz, 2);
      const irid = Math.sin(nx * 4.6 - ny * 3.1 + 0.8) * 0.5 + 0.5;
      const t = clamp01(0.06 + diff * 0.86) * 2;
      for (let c = 0; c < 3; c++) {
        let v = t < 1 ? lo[c] + (mid[c] - lo[c]) * t : mid[c] + (hi[c] - mid[c]) * (t - 1);
        v += (hi[c] - v) * bounce;
        v += rim * (c === 0 ? 74 * irid : c === 1 ? 40 : 96 * (1 - irid) + 30);
        v += (255 - v) * clamp01((box * 0.62 + spec * 0.85) * puff);
        out[o + c] = v;
      }
      out[o + 3] = cover * 255;
    }
  }
}

interface PearlSprite {
  full: HTMLCanvasElement;
  flat: HTMLCanvasElement;
}

function createScene(): MetaScene {
  const pearls = new Map<string, PearlSprite>();
  let revision = -1;
  let bubble: HTMLCanvasElement | null = null;
  let bubbleKey = '';

  const pearlFor = (f: MetaFrame, char: string, hex: string): PearlSprite | null => {
    if (f.bank.revision !== revision) {
      revision = f.bank.revision;
      pearls.clear();
    }
    const n = f.eco ? 144 : f.detail < 0.9 ? 176 : 224;
    const key = `${char}|${hex}|${n}|${f.fontCss}`;
    const hit = pearls.get(key);
    if (hit) return hit;
    if (f.bank.budget <= 0) return null;
    // Latin capitals can be wider than one em; sprites reserve 1.5em which covers every single glyph
    const field = f.bank.field(char, f.fontCss, n, n, { boxW: 1, boxH: 1 / SPRITE_EM, sdf: true, emBox: true });
    if (!field?.sdf) return null;
    const height = inflateHeight(field.sdf, n, n, growFor(n), 34);
    const make = (puff: number, tint: string): HTMLCanvasElement | null => {
      const c = createCanvas(n, n);
      const g = c?.getContext('2d');
      if (!c || !g) return null;
      const img = g.createImageData(n, n);
      shadePearl(height, field.sdf!, n, tint, img.data, puff);
      g.putImageData(img, 0, 0);
      return c;
    };
    const full = make(1, hex);
    const flat = make(0.22, duskHex(f.accent, 0.22, 0.54));
    if (!full || !flat) return null;
    if (pearls.size > 70) pearls.delete(pearls.keys().next().value as string);
    const sprite = { full, flat };
    pearls.set(key, sprite);
    return sprite;
  };

  const drawBubbles = (f: MetaFrame) => {
    const key = f.accent;
    if (!bubble || bubbleKey !== key) {
      bubbleKey = key;
      bubble = createCanvas(128, 128);
      const g = bubble?.getContext('2d');
      if (g) {
        const body = g.createRadialGradient(46, 40, 4, 64, 64, 62);
        body.addColorStop(0, '#ffffff');
        body.addColorStop(0.16, toneHex(key, 8, 0.7, 0.82));
        body.addColorStop(0.62, toneHex(key, 0, 0.7, 0.5));
        body.addColorStop(0.92, toneHex(key, -20, 0.6, 0.24));
        body.addColorStop(1, toneHex(key, 120, 0.6, 0.55));
        g.fillStyle = body;
        g.beginPath();
        g.arc(64, 64, 62, 0, Math.PI * 2);
        g.fill();
      }
    }
    if (!bubble) return;
    const count = Math.round(5 * f.detail);
    for (let k = 0; k < count; k++) {
      const depth = hashUnit(k * 7.7 + 3);
      const r = Math.min(f.w, f.h) * (0.02 + depth * 0.05);
      const rise = (hashUnit(k * 3.1) + f.groove * (0.005 + depth * 0.008) * f.motion) % 1;
      const x = f.w * hashUnit(k * 5.3 + 1) + Math.sin(f.groove * 0.2 + k) * 14 * f.motion;
      const y = f.h * (1.1 - rise * 1.2);
      f.ctx.globalAlpha = 0.07 + depth * 0.13;
      f.ctx.drawImage(bubble, x - r, y - r, r * 2, r * 2);
    }
    f.ctx.globalAlpha = 1;
  };

  const hueFor = (f: MetaFrame, lineIdx: number) => toneHex(f.accent, ...HUES[lineIdx % HUES.length]);

  return {
    warm(f, char) {
      pearlFor(f, char, hueFor(f, f.lineIdx + 1));
    },
    draw(f) {
      const { ctx, area } = f;
      paintBackdrop(f, duskHex(f.accent, 0.42, 0.24), duskHex(f.accent, 0.46, 0.07, 14), toneHex(f.accent, -20, 0.8, 0.6), 0.06);
      drawBubbles(f);
      if (f.chars.length === 0) return;

      const heroes = classifyHeroChars(f.chars);
      const latin = /[a-z]/i.test(f.chars.map((c) => c.char).join(''));
      const boxes = layoutMetaLine(f.chars, area, {
        maxPx: Math.min(f.w, f.h) * 0.26 * f.fontScale,
        scales: heroes.map((v) => (v ? (latin ? 1.1 : 1.22) : 1)),
        advances: lineAdvances(f),
        letterGapEm: 0.08,
        lineHeightEm: 1.2,
        stagger: 0.25,
      });
      // Upcoming glyphs are shaded a little at a time before they are needed
      const order = boxes.slice().sort((a, b) => Number(f.chars[a.index].isActive) - Number(f.chars[b.index].isActive));
      for (const box of order) {
        const cs = f.chars[box.index];
        if (!cs.char.trim()) continue;
        const age = cs.isActive || cs.isSung ? Math.max(0, (f.effectiveMs - cs.startMs) / 1000) : -1;
        const hex = hueFor(f, f.lineIdx);
        const enter = f.motion > 0 ? smoothstep(0, 0.5, f.lineAge) : 1;
        const fill = age < 0 ? 0 : easeOutBack(clamp01(age / 0.55), 0.9);
        const wobble = age >= 0 ? Math.exp(-age * 4) * Math.sin(age * 9) * 0.035 * f.motion : 0;
        const seed = f.lineIdx * 13 + box.index;
        const bob = age < 0 ? 0 : Math.sin(f.groove * 0.7 + seed * 0.5) * box.fontPx * 0.014 * f.motion;
        const scale = 0.94 + 0.08 * fill;
        const size = box.fontPx * SPRITE_EM * scale;
        const sprite = pearlFor(f, cs.char, hex);
        ctx.save();
        ctx.translate(box.x, box.y + bob);
        ctx.scale(1 + wobble, 1 - wobble);
        if (sprite) {
          if (fill > 0.02) {
            // A soft drop shadow (a low-resolution sprite) lifts the balloon off the backdrop
            ctx.globalAlpha = 0.32 * clamp01(fill);
            drawSprite(ctx, f.bank.sprite(cs.char, f.fontCss, 40, '#000000'), box.fontPx * 0.05, box.fontPx * 0.1, box.fontPx * scale * 1.05);
          }
          if (fill < 1) {
            ctx.globalAlpha = (age < 0 ? 0.6 : 0.6 * clamp01(1 - fill)) * enter;
            ctx.drawImage(sprite.flat, -size / 2, -size / 2, size, size);
          }
          if (fill > 0) {
            ctx.globalAlpha = clamp01(fill * 1.6);
            ctx.drawImage(sprite.full, -size / 2, -size / 2, size, size);
          }
        } else {
          ctx.globalAlpha = 1;
          ctx.fillStyle = age < 0 ? 'rgba(220, 224, 236, 0.4)' : hex;
          ctx.font = `800 ${box.fontPx * scale}px ${f.fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(cs.char, 0, 0);
        }
        ctx.restore();
      }
    },
    dispose() {
      pearls.clear();
      bubble = null;
    },
  };
}

export const InflatedPearlGlyphMode = createMetamorphMode({
  id: 'inflated_pearl_glyph',
  transition: 'dissolve',
  createScene,
});
