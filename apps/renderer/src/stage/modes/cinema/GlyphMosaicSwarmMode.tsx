// SPDX-License-Identifier: GPL-3.0-only

import { clamp01, smoothstep } from './cinemaModeKernels';
import { hashSigned, hashUnit } from './glyphFxKernels';
import { createMetamorphMode, paintBackdrop, type MetaFrame, type MetaScene } from './MetamorphStage';
import { drawSprite } from './metamorphEngine';
import { duskHex, downsampleCoverage, morphDurationSec, toneHex } from './metamorphKernels';

/**
 * 字形幻变 08 · 万字成字 (`glyph_mosaic_swarm`)
 * One phrase built out of tiny copies of the whole line. When the next phrase begins the crowd
 * drifts over in shallow arcs and settles as the new words.
 */
interface Crowd {
  /** [x, y, coverage] per member in stage px */
  data: Float32Array;
  count: number;
}

const BOX_W = 0.78;
const BOX_H = 0.6;
const EMPTY: Crowd = { data: new Float32Array(0), count: 0 };

function createScene(): MetaScene {
  const crowds = new Map<string, Crowd>();
  let revision = -1;
  let lastText = '';

  const crowdFor = (f: MetaFrame, text: string, cellPx: number, force: boolean): Crowd | null => {
    if (f.bank.revision !== revision) {
      revision = f.bank.revision;
      crowds.clear();
    }
    const cols = Math.max(8, Math.floor(f.area.width / cellPx));
    const rows = Math.max(8, Math.floor(f.area.height / cellPx));
    const key = `${text}|${cols}x${rows}|${f.fontCss}`;
    const hit = crowds.get(key);
    if (hit) return hit;
    const over = 4;
    const field = f.bank.field(text, f.fontCss, cols * over, rows * over, { boxW: BOX_W, boxH: BOX_H, force });
    if (!field) return null;
    const cover = downsampleCoverage(field.alpha, field.w, field.h, cols, rows);
    const x0 = f.area.cx - (cols * cellPx) / 2;
    const y0 = f.area.cy - (rows * cellPx) / 2;
    const out: number[] = [];
    // Reading order, so neighbours travel together and the flight reads as streams
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const v = cover[r * cols + c];
        if (v > 0.24) out.push(x0 + (c + 0.5) * cellPx, y0 + (r + 0.5) * cellPx, v);
      }
    }
    const crowd = { data: Float32Array.from(out), count: out.length / 3 };
    if (crowds.size > 40) crowds.delete(crowds.keys().next().value as string);
    crowds.set(key, crowd);
    return crowd;
  };

  return {
    draw(f) {
      const { ctx, units, phrases, area } = f;
      paintBackdrop(f, duskHex(f.accent, 0.34, 0.13), '#05060a', f.accent, 0.05);
      if (units.length === 0) return;
      const letters = units.flatMap((u) => Array.from(u.text));
      const cellPx = Math.max(f.eco ? 8 : 6.5, Math.min(area.width, area.height * 1.25) / (f.eco ? 44 : 62));

      const cur = phrases[f.phraseIdx];
      const prev = f.phraseIdx > 0 ? phrases[f.phraseIdx - 1] : null;
      const to = crowdFor(f, cur.text, cellPx, true) ?? EMPTY;
      if (f.phraseIdx + 1 < phrases.length) crowdFor(f, phrases[f.phraseIdx + 1].text, cellPx, false);
      const fromText = prev ? prev.text : lastText;
      if (cur.isSung && f.phraseIdx === phrases.length - 1) lastText = cur.text;
      const dur = morphDurationSec(prev ? prev.startMs : cur.startMs - 1000, cur.startMs, 0.7);
      const u = cur.ageSec < 0 ? 1 : clamp01(cur.ageSec / dur);
      const from = u < 1 && fromText ? (crowdFor(f, fromText, cellPx, false) ?? EMPTY) : EMPTY;

      const device = cellPx * f.dpr;
      const warm = toneHex(f.accent, 0, 0.7, 0.66);
      const pale = toneHex(f.accent, 0, 0.7, 0.8);
      const flying = u < 1 && from.count > 0;
      const count = flying ? Math.max(from.count, to.count) : to.count;
      for (let k = 0; k < count; k++) {
        const ti = to.count > 0 ? k % to.count : 0;
        let x = to.data[ti * 3] ?? area.cx;
        let y = to.data[ti * 3 + 1] ?? area.cy;
        let size = 0.62 + 0.5 * (to.data[ti * 3 + 2] ?? 0);
        let alpha = k < to.count ? 1 : 0;
        if (flying) {
          const fi = k % from.count;
          const fx = from.data[fi * 3];
          const fy = from.data[fi * 3 + 1];
          const delay = hashUnit(k * 1.37) * 0.15;
          const v = clamp01((u - delay) / (1 - delay));
          const e = v * v * v * (v * (v * 6 - 15) + 10);
          // Each member bows out sideways on its way, like a turning flock
          const bow = Math.sin(e * Math.PI) * (0.05 + 0.07 * hashUnit(k * 2.11)) * f.motion * (f.phraseIdx % 2 === 0 ? 1 : -1);
          const dx = x - fx;
          const dy = y - fy;
          x = fx + dx * e - dy * bow + hashSigned(k * 3.3) * cellPx * Math.sin(e * Math.PI);
          y = fy + dy * e + dx * bow + hashSigned(k * 4.9) * cellPx * Math.sin(e * Math.PI);
          size *= 1 - 0.3 * Math.sin(e * Math.PI);
          alpha = (k < from.count ? 1 - e : 0) + (k < to.count ? e : 0);
        }
        if (alpha <= 0.02) continue;
        ctx.globalAlpha = Math.min(1, alpha);
        const color = hashUnit(k * 5.7) > 0.6 ? pale : warm;
        drawSprite(ctx, f.bank.sprite(letters[k % letters.length], f.fontCss, device, color), x, y, cellPx * size * 1.08);
      }
      ctx.globalAlpha = 1;

      // A soft silhouette carries the reading; the crowd is its texture
      const solid = (text: string, alpha: number) => {
        if (alpha <= 0.01) return;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = warm;
        const bw = area.width * BOX_W;
        const bh = area.height * BOX_H;
        f.bank.fillFitted(ctx, text, f.fontCss, area.cx - bw / 2, area.cy - bh / 2, bw, bh);
        ctx.globalAlpha = 1;
      };
      if (flying) solid(fromText, 0.4 * (1 - smoothstep(0, 0.35, u)));
      solid(cur.text, 0.4 * (flying ? smoothstep(0.45, 0.9, u) : 1));
    },
    dispose() {
      crowds.clear();
    },
  };
}

export const GlyphMosaicSwarmMode = createMetamorphMode({
  id: 'glyph_mosaic_swarm',
  transition: 'own',
  caption: true,
  phraseHoldMs: 1600,
  createScene,
});
