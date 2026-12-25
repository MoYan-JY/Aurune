// SPDX-License-Identifier: GPL-3.0-only

import { hexToRgba } from '../stageModeUtils';
import { smoothstep } from './cinemaModeKernels';
import { hashUnit } from './glyphFxKernels';
import { createMetamorphMode, paintBackdrop, type MetaFrame, type MetaScene } from './MetamorphStage';
import { createCanvas } from './metamorphEngine';
import { duskHex, sampleBandCurve, toneHex, type LyricPhrase, type MetaRect } from './metamorphKernels';

/**
 * 字形幻变 06 · 叠嶂声脊 (`ridge_line_glyph`)
 * Stacked signal lines, each hiding the one behind it. The phrase being sung rises out of them as a
 * mountain range; the plains around it stay low, dim and slow.
 */
interface PhraseMask {
  key: string;
  cols: number;
  rows: number;
  /** Blurred coverage 0..1 */
  cover: Float32Array;
  /** Unit index per cell, -1 in the gaps */
  owner: Int16Array;
  /** Rows that contain any ink */
  r0: number;
  r1: number;
}

function createScene(): MetaScene {
  let scratch: HTMLCanvasElement | null = null;
  let mask: PhraseMask | null = null;

  const buildMask = (f: MetaFrame, p: LyricPhrase, cols: number, rows: number, region: MetaRect): PhraseMask => {
    const key = `${f.bank.revision}|${f.lineIdx}|${p.unitFrom}|${cols}x${rows}|${f.fontCss}|${p.text}|${Math.round(f.w)}x${Math.round(f.h)}x${Math.round(f.area.height)}`;
    if (mask?.key === key) return mask;
    const cover = new Float32Array(cols * rows);
    const owner = new Int16Array(cols * rows).fill(-1);
    if (!scratch) scratch = createCanvas(cols, rows);
    const ctx = scratch?.getContext('2d', { willReadFrequently: true });
    if (scratch && ctx) {
      scratch.width = cols;
      scratch.height = rows;
      // The grid is anisotropic: scale so the type keeps its proportions on the stage
      const cw = region.width / cols;
      const ch = region.height / rows;
      const rowsOf = p.rows.map(([a, b]) => {
        const row = f.units.slice(a, b);
        const gapEm = row.some((u) => u.text.length > 1) ? 0.34 : 0.12;
        const metrics = row.map((u) => f.bank.ink(u.text, f.fontCss));
        return { from: a, gapEm, metrics, widthEm: metrics.reduce((q, m) => q + m.width, 0) + gapEm * (metrics.length - 1) };
      });
      const pitch = 1.2;
      const tallEm = 0.95 + (rowsOf.length - 1) * pitch;
      const widestEm = Math.max(...rowsOf.map((r) => r.widthEm));
      const px = Math.min((f.area.width * 0.94) / widestEm, (f.area.height * 0.8) / tallEm, Math.min(f.w, f.h) * 0.62) * Math.min(1.1, f.fontScale);
      ctx.setTransform(1 / cw, 0, 0, 1 / ch, 0, 0);
      ctx.fillStyle = '#fff';
      rowsOf.forEach(({ from, gapEm, metrics, widthEm }, line) => {
        let x = f.area.cx - region.left - (widthEm * px) / 2;
        // Baseline-consistent placement so commas and short glyphs stay where they belong
        const baseline = f.area.cy - region.top + f.area.height * 0.05 + (0.36 + (line - (rowsOf.length - 1) / 2) * pitch) * px;
        const top = Math.max(0, Math.floor((baseline - 0.98 * px) / ch));
        const bottom = Math.min(rows, Math.ceil((baseline + 0.22 * px) / ch));
        metrics.forEach((m, k) => {
          const w = m.width * px;
          // The box is the ink itself, so a hairline such as 一 must fill it
          f.bank.fillFitted(ctx, f.units[from + k].text, f.fontCss, x, baseline - m.ascent * px, w, m.height * px, { minInkH: 0 });
          const a = Math.max(0, Math.floor((x - gapEm * px * 0.5) / cw));
          const b = Math.min(cols, Math.ceil((x + w + gapEm * px * 0.5) / cw));
          for (let r = top; r < bottom; r++) owner.fill(from + k, r * cols + a, r * cols + Math.max(a, b));
          x += w + gapEm * px;
        });
      });
      const data = ctx.getImageData(0, 0, cols, rows).data;
      for (let i = 0; i < cover.length; i++) cover[i] = data[i * 4 + 3] / 255;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    // One light horizontal blur gives the slopes; vertical detail must stay crisp to be readable
    const soft = new Float32Array(cover.length);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const l = c > 0 ? cover[i - 1] : 0;
        const rr = c < cols - 1 ? cover[i + 1] : 0;
        soft[i] = cover[i] * 0.6 + (l + rr) * 0.2;
      }
    }
    let r0 = rows;
    let r1 = -1;
    for (let i = 0; i < cover.length; i++) {
      if (cover[i] < 0.2) continue;
      const r = Math.floor(i / cols);
      if (r < r0) r0 = r;
      if (r > r1) r1 = r;
    }
    mask = { key, cols, rows, cover: soft, owner, r0, r1 };
    return mask;
  };

  return {
    draw(f) {
      const { ctx, w, h, units } = f;
      // The lines run across the whole stage; only the type keeps to the lyric area
      const area = { left: 0, top: h * 0.055, width: w, height: h * 0.9, right: w };
      const bgInner = '#0b0d14';
      paintBackdrop(f, bgInner, bgInner, f.accent, 0);
      const cols = f.eco ? 180 : f.portrait ? 200 : 340;
      const rows = Math.round((f.eco ? 56 : 84) * (f.portrait ? 1.4 : 1));
      const crest = toneHex(f.accent, 0, 0.92, 0.76);
      const far = duskHex(f.accent, 0.4, 0.68);

      let phrase: PhraseMask | null = null;
      const lift = new Float32Array(units.length);
      const phraseFrom = f.phrases[f.phraseIdx]?.unitFrom ?? 0;
      if (units.length > 0) {
        // One phrase at a time: the old summit sinks just before the next one rises
        const cur = f.phrases[f.phraseIdx];
        const next = f.phrases[f.phraseIdx + 1];
        phrase = buildMask(f, cur, cols, rows, area);
        const rise = cur.ageSec < 0 ? 0.25 : smoothstep(0, 0.45, cur.ageSec);
        const sink = next ? smoothstep(-0.3, 0, (f.effectiveMs - next.startMs) / 1000) : 0;
        lift.fill(rise * (1 - sink), cur.unitFrom, cur.unitTo);
      }

      const rowH = area.height / rows;
      const peak = rowH * 3.1;
      const dx = area.width / (cols - 1);
      const ys = new Float32Array(cols);
      const sigma = area.width * 0.27;
      const roll = f.groove * 0.5 * f.motion;
      ctx.lineJoin = 'round';
      for (let r = 0; r < rows; r++) {
        const y0 = area.top + (r + 1) * rowH;
        const seed = hashUnit(r * 7.13);
        const seed2 = hashUnit(r * 3.77 + 5);
        for (let c = 0; c < cols; c++) {
          const x = c * dx;
          const u = c / (cols - 1);
          const bell = Math.exp(-Math.pow((x - area.width * (0.5 + (seed - 0.5) * 0.12)) / sigma, 2));
          const band = sampleBandCurve(f.bands, Math.abs(u - 0.5) * 2);
          const n =
            Math.sin(x * 0.034 + seed * 40 + roll) * 0.5 +
            Math.sin(x * 0.071 - seed2 * 60 - roll * 1.4) * 0.32 +
            Math.sin(x * 0.142 + seed * 90 + roll * 0.7) * 0.18;
          let y = Math.max(0, n) * bell * rowH * (0.8 + (band * 1.7 + f.beat * 0.4) * f.intensity);
          if (phrase && r < phrase.rows) {
            const own = phrase.owner[r * cols + c];
            if (own >= 0) {
              const cov = phrase.cover[r * cols + c];
              // The plain calms down around the type so strokes stay legible
              const calm = r >= phrase.r0 - 3 && r <= phrase.r1 + 1 ? 0.12 : 1;
              y = y * calm * (1 - cov) + cov * lift[own] * peak;
            }
          }
          ys[c] = y0 - y;
        }
        // Hide what lies behind this ridge
        ctx.beginPath();
        ctx.moveTo(area.left, y0 + rowH * 1.1);
        for (let c = 0; c < cols; c++) ctx.lineTo(area.left + c * dx, ys[c]);
        ctx.lineTo(area.right, y0 + rowH * 1.1);
        ctx.closePath();
        if (f.transparentBg) ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = bgInner;
        ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
        // Lines fade away from the type, which leaves the frame quiet
        const depth = Math.exp(-Math.pow((y0 - f.area.cy) / (h * 0.3), 2));
        ctx.beginPath();
        for (let c = 0; c < cols; c++) {
          if (c === 0) ctx.moveTo(area.left, ys[0]);
          else ctx.lineTo(area.left + c * dx, ys[c]);
        }
        ctx.strokeStyle = hexToRgba(far, 0.07 + depth * 0.2);
        ctx.lineWidth = 1;
        ctx.stroke();

        if (!phrase || r < phrase.r0 || r > phrase.r1) continue;
        // Sung summits: a second bright stroke only where the characters stand
        for (const pass of [0, 1] as const) {
          let open = false;
          let drawn = false;
          ctx.beginPath();
          for (let c = 0; c < cols; c++) {
            const own = phrase.owner[r * cols + c];
            const cov = own >= 0 ? phrase.cover[r * cols + c] : 0;
            const unit = own >= 0 ? units[own] : null;
            const want = cov > 0.32 && unit !== null && (pass === 0 ? unit.ageSec < 0 : unit.ageSec >= 0);
            if (want) {
              const x = area.left + c * dx;
              if (!open) ctx.moveTo(x, ys[c]);
              else ctx.lineTo(x, ys[c]);
              drawn = true;
            }
            open = want;
          }
          if (!drawn) continue;
          ctx.strokeStyle = pass === 0 ? hexToRgba(crest, 0.45 * lift[phraseFrom]) : hexToRgba(crest, lift[phraseFrom]);
          ctx.lineWidth = Math.max(2, rowH * 0.42);
          ctx.stroke();
        }
      }
      // Fade both ends of the lines into the dark
      if (!f.transparentBg) {
        for (const side of [0, 1]) {
          const x0 = side === 0 ? area.left : area.right;
          const x1 = side === 0 ? area.left + w * 0.09 : area.right - w * 0.09;
          const g = ctx.createLinearGradient(x0, 0, x1, 0);
          g.addColorStop(0, bgInner);
          g.addColorStop(1, 'rgba(11, 13, 20, 0)');
          ctx.fillStyle = g;
          ctx.fillRect(Math.min(x0, x1) - 1, area.top - peak, w * 0.09 + 2, area.height + peak * 2);
        }
      }
    },
    dispose() {
      scratch = null;
      mask = null;
    },
  };
}

export const RidgeLineGlyphMode = createMetamorphMode({
  id: 'ridge_line_glyph',
  transition: 'dissolve',
  caption: true,
  createScene,
});
