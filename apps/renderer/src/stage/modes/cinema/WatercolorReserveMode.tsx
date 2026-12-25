// SPDX-License-Identifier: GPL-3.0-only

import { clamp01, smoothstep } from './cinemaModeKernels';
import { hashSigned, hashUnit } from './glyphFxKernels';
import { createMetamorphMode, lineAdvances, paintGlyph, type MetaScene } from './MetamorphStage';
import { createCanvas } from './metamorphEngine';
import { layoutMetaLine, toneHex } from './metamorphKernels';
import { evalArrival, tintHex } from './livingKernels';

/**
 * 字景相生 06 · 水彩留白 (`watercolor_reserve`)
 * White paper and nothing on it. Each syllable lets one drop of colour run; the wash flows around
 * the letter and leaves it as bare paper, until the washes of a whole line have become a picture.
 */
const HUES = 5;

function createScene(): MetaScene {
  const washes = new Map<string, HTMLCanvasElement>();

  /** One dried drop: many thin glazes with ragged outlines, darker where the pigment gathered */
  const washFor = (color: string, seed: number): HTMLCanvasElement | null => {
    const key = `${color}|${seed}`;
    const hit = washes.get(key);
    if (hit) return hit;
    const n = 300;
    const c = createCanvas(n, n);
    const g = c?.getContext('2d');
    if (!c || !g) return null;
    g.translate(n / 2, n / 2);
    const points = 72;
    const shape = (scale: number, rough: number, salt: number) => {
      g.beginPath();
      for (let i = 0; i <= points; i++) {
        const a = ((i % points) / points) * Math.PI * 2;
        const slow = Math.sin(a * 2 + seed) * 0.09 + Math.sin(a * 3 + seed * 2.3) * 0.07 + Math.sin(a * 5 + seed * 4.1) * 0.045;
        const fine = hashSigned((i % points) * 1.7 + salt * 31 + seed) * rough;
        const r = n * 0.36 * scale * (1 + slow + fine);
        if (i === 0) g.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      g.closePath();
    };
    g.fillStyle = color;
    for (let k = 0; k < 16; k++) {
      g.globalAlpha = 0.075;
      shape(1.08 - k * 0.018, 0.05, k);
      g.fill();
    }
    g.strokeStyle = color;
    g.lineJoin = 'round';
    for (let k = 0; k < 3; k++) {
      g.globalAlpha = 0.16;
      g.lineWidth = 1.2 + k;
      shape(1.01 - k * 0.012, 0.018, 7);
      g.stroke();
    }
    // Backruns: a little clean water pushed into the wash
    g.globalCompositeOperation = 'destination-out';
    for (let k = 0; k < 3; k++) {
      const x = hashSigned(seed * 3.7 + k) * n * 0.2;
      const y = hashSigned(seed * 5.9 + k) * n * 0.2;
      const r = n * (0.08 + hashUnit(seed + k * 2.2) * 0.08);
      const soft = g.createRadialGradient(x, y, 0, x, y, r);
      soft.addColorStop(0, 'rgba(0, 0, 0, 0.2)');
      soft.addColorStop(1, 'rgba(0, 0, 0, 0)');
      g.globalAlpha = 1;
      g.fillStyle = soft;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    if (washes.size > 40) washes.delete(washes.keys().next().value as string);
    washes.set(key, c);
    return c;
  };

  return {
    draw(f) {
      const { ctx, w, h, area } = f;
      const m = Math.min(area.width, area.height);
      const paper = '#fdfcf8';
      if (!f.transparentBg) {
        ctx.fillStyle = paper;
        ctx.fillRect(0, 0, w, h);
      }
      const boxes = layoutMetaLine(f.chars, { left: area.left + area.width * 0.04, top: area.top + area.height * 0.06, width: area.width * 0.92, height: area.height * 0.86 }, {
        maxPx: m * 0.25 * f.fontScale,
        advances: lineAdvances(f),
        letterGapEm: 0.12,
        lineHeightEm: 1.5,
        stagger: 0.5,
      });
      if (boxes.length === 0) return;
      const em = boxes[0].fontPx;
      const n = boxes.length;
      // Each line wanders through neighbouring hues of its own, cool ones and warm ones in turn
      const start = [168, 205, 330, 250][f.lineIdx % 4];
      const colors = Array.from({ length: HUES }, (_, k) =>
        tintHex(toneHex('#ff4040', start + k * (f.lineIdx % 4 === 0 || f.lineIdx % 4 === 2 ? 15 : -15), 0.62, 0.47), f.accent, 0.16)
      );
      const hop = (i: number) => hashSigned(i * 1.9 + f.lineIdx) * em * 0.12;

      ctx.globalCompositeOperation = f.transparentBg ? 'source-over' : 'multiply';
      for (const layer of [0, 1]) {
        for (const box of boxes) {
          if (!box.char.trim()) continue;
          const age = (f.effectiveMs - f.chars[box.index].startMs) / 1000;
          if (age <= 0) continue;
          const hue = Math.min(HUES - 1, Math.floor((box.index / n) * HUES));
          const seed = (box.index * 7 + f.lineIdx * 3) % 6;
          const img = washFor(colors[hue], seed);
          if (!img) continue;
          const y = box.y + hop(box.index);
          // The first glaze runs far and stays pale, the second gathers around the letter
          const t = f.motion > 0 ? 1 - Math.exp(-age * (layer === 0 ? 0.75 : 2.1)) : 1;
          const size = em * (layer === 0 ? 1.5 + 4.6 * t : 0.7 + 1.95 * t);
          const alpha = (layer === 0 ? 0.24 : 0.8) * smoothstep(0, layer === 0 ? 1 : 0.4, age);
          ctx.save();
          ctx.globalAlpha = clamp01(alpha);
          ctx.translate(box.x + (layer === 0 ? hashSigned(box.index * 4.3) * em * 0.8 : 0), y + (layer === 0 ? hashSigned(box.index * 6.1) * em * 0.9 : 0));
          ctx.rotate(hashUnit(box.index * 2.1 + f.lineIdx) * Math.PI * 2);
          ctx.drawImage(img, -size / 2, -size / 2, size, size);
          ctx.restore();
        }
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      for (const box of boxes) {
        const come = evalArrival(f.effectiveMs, f.chars[box.index].startMs, f.lineEndMs);
        const y = hop(box.index);
        paintGlyph(f, box, '#8d97a3', 0.42 * (1 - come), 0, y);
        paintGlyph(f, box, paper, come, 0, y);
      }
    },
    dispose() {
      washes.clear();
    },
  };
}

export const WatercolorReserveMode = createMetamorphMode({ id: 'watercolor_reserve', transition: 'dissolve', captionDark: true, createScene });
