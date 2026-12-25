// SPDX-License-Identifier: GPL-3.0-only

import { clamp01, smoothstep } from './cinemaModeKernels';
import { hashSigned, hashUnit } from './glyphFxKernels';
import { createMetamorphMode, lineAdvances, paintGlyph, type MetaScene } from './MetamorphStage';
import { createCanvas } from './metamorphEngine';
import { layoutMetaLine } from './metamorphKernels';
import { evalArrival, evalSwell, followGuide, mixHex, tintHex, type GuidePoint } from './livingKernels';

/**
 * 字景相生 04 · 枝头生字 (`blossom_branch`)
 * A bough grows across the sky at the pace of the voice. Every syllable opens on its own twig among
 * a few blossoms, the bough gives under its weight, and a petal lets go.
 */
function createScene(): MetaScene {
  let flower: HTMLCanvasElement | null = null;
  let flowerKey = '';

  const blossom = (petal: string, heart: string): HTMLCanvasElement | null => {
    const key = petal + heart;
    if (flowerKey === key) return flower;
    flowerKey = key;
    flower = createCanvas(128, 128);
    const g = flower?.getContext('2d');
    if (!g) return null;
    g.translate(64, 64);
    for (let k = 0; k < 5; k++) {
      g.save();
      g.rotate((k / 5) * Math.PI * 2);
      const fill = g.createLinearGradient(0, 0, 0, -58);
      fill.addColorStop(0, heart);
      fill.addColorStop(0.45, petal);
      fill.addColorStop(1, mixHex(petal, '#ffffff', 0.55));
      g.fillStyle = fill;
      g.beginPath();
      g.moveTo(0, 0);
      g.bezierCurveTo(-34, -18, -30, -56, -7, -57);
      g.lineTo(0, -49);
      g.lineTo(7, -57);
      g.bezierCurveTo(30, -56, 34, -18, 0, 0);
      g.fill();
      g.restore();
    }
    g.fillStyle = '#f4cf72';
    for (let k = 0; k < 7; k++) {
      g.beginPath();
      g.arc(Math.cos(k * 0.9) * 11, Math.sin(k * 0.9) * 11, 2.6, 0, Math.PI * 2);
      g.fill();
    }
    return flower;
  };

  return {
    draw(f) {
      const { ctx, w, h, area } = f;
      const m = Math.min(area.width, area.height);
      const c = (hex: string, k = 0.12) => tintHex(hex, f.accent, k);
      if (!f.transparentBg) {
        const sky = ctx.createLinearGradient(0, 0, w * 0.3, h);
        sky.addColorStop(0, c('#8fc4b7'));
        sky.addColorStop(1, c('#d5ebdc'));
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);
      }
      const boxes = layoutMetaLine(f.chars, { left: area.left + area.width * 0.03, top: area.top + area.height * 0.04, width: area.width * 0.94, height: area.height * 0.9 }, {
        maxPx: m * 0.21 * f.fontScale,
        advances: lineAdvances(f),
        letterGapEm: 0.26,
        lineHeightEm: 2.05,
        stagger: 0.4,
      });
      if (boxes.length === 0) return;
      const em = boxes[0].fontPx;
      const rows = boxes[boxes.length - 1].row + 1;
      const bark = c('#4a2f2c');
      const petal = c('#f29bb4', 0.18);
      const img = blossom(petal, c('#d9547c', 0.18));
      const ink = c('#3a2230');

      const weight = boxes.map((b) => {
        const cs = f.chars[b.index];
        return b.char.trim() ? evalSwell((f.effectiveMs - cs.startMs) / 1000, (cs.endMs - cs.startMs) / 1000) * f.motion : 0;
      });
      for (let r = 0; r < rows; r++) {
        const own = boxes.map((b, i) => ({ b, i })).filter((e) => e.b.row === r && e.b.char.trim());
        if (own.length === 0) continue;
        const first = own[0].b;
        const last = own[own.length - 1].b;
        const x0 = first.x - em * 1.6;
        const x1 = last.x + em * 0.9;
        const rise = (r % 2 === 0 ? -1 : 1) * em * 0.32;
        const bough = (x: number) => {
          const u = (x - x0) / (x1 - x0);
          let y = first.y + em * 0.78 + rise * (u - 0.5) + Math.sin(u * 5.1 + r * 2 + f.lineIdx) * em * 0.1;
          y += Math.sin(f.groove * 0.5 + u * 2) * em * 0.022 * u * f.motion;
          for (const e of own) {
            const d = (x - e.b.x) / em;
            y += weight[e.i] * em * 0.12 * Math.exp(-d * d * 0.35);
          }
          return y;
        };
        const guide: GuidePoint[] = [{ ms: f.chars[first.index].startMs - 500, x: x0, y: 0 }];
        for (const e of own) guide.push({ ms: f.chars[e.b.index].startMs, x: e.b.x, y: 0 });
        guide.push({ ms: f.chars[last.index].endMs + 200, x: x1, y: 0 });
        // Later boughs come in from the side of the picture before their first word
        const reach = followGuide(guide, f.effectiveMs, 500).x;

        const limb = (to: number, color: string, alpha: number, thick: number) => {
          const steps = 56;
          // Every bough comes in from outside the picture
          const from = Math.min(x0 - em * 2, -em * 0.3);
          const up: Array<[number, number]> = [];
          const down: Array<[number, number]> = [];
          for (let k = 0; k <= steps; k++) {
            const x = from + ((to - from) * k) / steps;
            const t = clamp01((x - from) / (x1 - from));
            const half = em * thick * (1 - 0.82 * t) * Math.min(1, (to - x) / (em * 0.5) + 0.12) * (1 + 0.14 * Math.sin(x / em * 3.1));
            const y = bough(x);
            up.push([x, y - half]);
            down.push([x, y + half]);
          }
          ctx.globalAlpha = alpha;
          ctx.fillStyle = color;
          ctx.beginPath();
          up.forEach(([x, y], k) => (k === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
          down.reverse().forEach(([x, y]) => ctx.lineTo(x, y));
          ctx.closePath();
          ctx.fill();
          ctx.globalAlpha = 1;
        };
        limb(x1, bark, 0.14, 0.05);
        if (reach > x0 + 1) limb(reach, bark, 1, 0.085);

        for (const { b, i } of own) {
          const cs = f.chars[b.index];
          const come = evalArrival(f.effectiveMs, cs.startMs, f.lineEndMs);
          const age = (f.effectiveMs - cs.startMs) / 1000;
          const root = bough(b.x - em * 0.2);
          const y = root - em * (0.8 + 0.04 * hashUnit(b.index));
          const tilt = hashSigned(b.index * 2.7 + 1) * 0.07 * come + Math.sin(f.groove * 0.8 + b.index) * 0.014 * f.motion;
          if (come > 0) {
            ctx.strokeStyle = bark;
            ctx.lineCap = 'round';
            ctx.lineWidth = Math.max(1.5, em * 0.035);
            const side = b.index % 2 === 0 ? -1 : 1;
            ctx.beginPath();
            ctx.moveTo(b.x - em * 0.2, root);
            ctx.quadraticCurveTo(b.x + side * em * 0.2, root - em * 0.2 * come, b.x + side * em * 0.46 * come, root - em * 0.52 * come);
            ctx.stroke();
            if (img) {
              const buds = f.eco ? 2 : 3;
              for (let k = 0; k < buds; k++) {
                const seed = b.index * 9.1 + k * 3.3 + f.lineIdx;
                const open = smoothstep(0.1 + k * 0.16, 1 + k * 0.16, age);
                if (open <= 0) continue;
                const size = em * (0.42 + 0.2 * hashUnit(seed)) * open;
                ctx.save();
                ctx.translate(b.x + side * em * (0.5 - k * 0.5) + hashSigned(seed + 2) * em * 0.08, root - em * (k === 1 ? 0.06 : 0.5 - 0.22 * k));
                ctx.rotate(hashUnit(seed + 4) * 6 + (1 - open) * 0.9);
                ctx.drawImage(img, -size / 2, -size / 2, size, size);
                ctx.restore();
              }
            }
          }
          ctx.save();
          ctx.translate(b.x, y);
          ctx.rotate(tilt);
          const grow = f.motion > 0 ? 0.8 + 0.2 * come + 0.05 * weight[i] : 1;
          ctx.scale(grow, grow);
          paintGlyph(f, { ...b, x: 0, y: 0 }, ink, 0.2 + 0.8 * come);
          ctx.restore();

          // Every other syllable shakes one petal loose
          if (f.motion > 0 && b.index % 2 === 0 && age > 0.5 && age < 6) {
            const t = age - 0.5;
            ctx.save();
            ctx.globalAlpha = 0.9 * smoothstep(0, 0.4, t) * (1 - smoothstep(3.6, 5.4, t));
            ctx.translate(b.x + em * (0.3 + t * 0.26 + Math.sin(t * 1.7 + b.index) * 0.22), root + em * (t * 0.42 - 0.1));
            ctx.rotate(t * 0.8 + b.index);
            ctx.scale(1, 0.55 + 0.35 * Math.sin(t * 2.1));
            ctx.fillStyle = petal;
            ctx.beginPath();
            ctx.ellipse(0, 0, em * 0.075, em * 0.05, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }
      }
    },
    dispose() {
      flower = null;
    },
  };
}

export const BlossomBranchMode = createMetamorphMode({ id: 'blossom_branch', transition: 'dissolve', captionDark: true, createScene });
