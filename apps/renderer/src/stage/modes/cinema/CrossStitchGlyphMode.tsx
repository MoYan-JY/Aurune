// SPDX-License-Identifier: GPL-3.0-only

import { hexToRgba } from '../stageModeUtils';
import { clamp01 } from './cinemaModeKernels';
import { hashUnit } from './glyphFxKernels';
import { createMetamorphMode, lineAdvances, type MetaFrame, type MetaScene } from './MetamorphStage';
import { createCanvas, SPRITE_EM } from './metamorphEngine';
import { downsampleCoverage, layoutMetaLine, sweepCells, toneHex } from './metamorphKernels';

/**
 * 字形幻变 09 · 千针绣字 (`cross_stitch_glyph`)
 * The voice is a needle: every syllable is embroidered in one sweep, exactly as long as it is sung,
 * on plain dyed cloth. A single row of motifs below keeps count of the line.
 */
interface StitchPlan {
  cells: Int32Array;
  grid: number;
}

/** One stitch: two crossing threads with a dark underside and a lit ridge. */
function stitch(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, dark: string, light: string): void {
  const a = s * 0.4;
  ctx.lineCap = 'round';
  ctx.lineWidth = s * 0.34;
  ctx.strokeStyle = dark;
  ctx.beginPath();
  ctx.moveTo(x - a, y + a);
  ctx.lineTo(x + a, y - a);
  ctx.moveTo(x - a, y - a);
  ctx.lineTo(x + a, y + a);
  ctx.stroke();
  ctx.lineWidth = s * 0.2;
  ctx.strokeStyle = light;
  ctx.beginPath();
  ctx.moveTo(x - a, y - a - s * 0.03);
  ctx.lineTo(x + a, y + a - s * 0.03);
  ctx.stroke();
}

const MOTIF = ['0001000', '0011100', '0110110', '1101011', '0110110', '0011100', '0001000'];

function createScene(): MetaScene {
  const plans = new Map<string, StitchPlan>();
  const finished = new Map<string, HTMLCanvasElement>();
  let revision = -1;
  let cloth: HTMLCanvasElement | null = null;
  let clothKey = '';

  const planFor = (f: MetaFrame, char: string, grid: number): StitchPlan | null => {
    const key = `${char}|${grid}|${f.fontCss}`;
    const hit = plans.get(key);
    if (hit) return hit;
    const cells = Math.round(grid * SPRITE_EM);
    const n = cells * 5;
    const field = f.bank.field(char, f.fontCss, n, n, { boxW: 1, boxH: 1 / SPRITE_EM, emBox: true });
    if (!field) return null;
    const plan = { cells: sweepCells(downsampleCoverage(field.alpha, n, n, cells, cells), cells, cells, 0.42), grid: cells };
    if (plans.size > 200) plans.delete(plans.keys().next().value as string);
    plans.set(key, plan);
    return plan;
  };

  const threadColors = (f: MetaFrame, pick: number): [string, string] => {
    if (pick === 0) return [toneHex(f.accent, 0, 0.6, 0.42), toneHex(f.accent, 0, 0.82, 0.7)];
    if (pick === 1) return ['#b9b0a0', '#fbf6ea'];
    return [toneHex(f.accent, 165, 0.45, 0.4), toneHex(f.accent, 165, 0.6, 0.72)];
  };

  const paintCloth = (f: MetaFrame) => {
    const key = `${f.accent}|${Math.round(f.w)}x${Math.round(f.h)}|${f.dpr}`;
    if (clothKey !== key) {
      clothKey = key;
      cloth = createCanvas(f.w * f.dpr, f.h * f.dpr);
      const g = cloth?.getContext('2d');
      if (g) {
        g.setTransform(f.dpr, 0, 0, f.dpr, 0, 0);
        g.fillStyle = toneHex(f.accent, 188, 0.42, 0.155);
        g.fillRect(0, 0, f.w, f.h);
        // Plain weave: warp and weft as two fine line sets
        g.lineWidth = 1;
        g.strokeStyle = 'rgba(255, 255, 255, 0.016)';
        g.beginPath();
        for (let x = 0; x < f.w; x += 4) {
          g.moveTo(x + 0.5, 0);
          g.lineTo(x + 0.5, f.h);
        }
        g.stroke();
        g.strokeStyle = 'rgba(0, 0, 0, 0.08)';
        g.beginPath();
        for (let y = 0; y < f.h; y += 4) {
          g.moveTo(0, y + 0.5);
          g.lineTo(f.w, y + 0.5);
        }
        g.stroke();
        for (let k = 0; k < 16; k++) {
          const y = f.h * hashUnit(k * 3.7);
          g.strokeStyle = k % 2 ? 'rgba(255, 255, 255, 0.022)' : 'rgba(0, 0, 0, 0.09)';
          g.lineWidth = 1 + hashUnit(k) * 2.4;
          g.beginPath();
          g.moveTo(0, y);
          g.lineTo(f.w, y + (hashUnit(k * 9.1) - 0.5) * 5);
          g.stroke();
        }
        const v = g.createRadialGradient(f.w / 2, f.h * 0.46, Math.min(f.w, f.h) * 0.2, f.w / 2, f.h / 2, Math.max(f.w, f.h) * 0.75);
        v.addColorStop(0, 'rgba(255, 246, 226, 0.07)');
        v.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
        v.addColorStop(1, 'rgba(0, 0, 0, 0.5)');
        g.fillStyle = v;
        g.fillRect(0, 0, f.w, f.h);
      }
    }
    if (cloth) f.ctx.drawImage(cloth, 0, 0, f.w, f.h);
  };

  const glyphBitmap = (f: MetaFrame, char: string, plan: StitchPlan, fontPx: number, tone: number, grid: number): HTMLCanvasElement | null => {
    const px = Math.round(fontPx * SPRITE_EM * f.dpr);
    const key = `${char}|${px}|${tone}|${grid}|${f.accent}|${f.fontCss}`;
    const hit = finished.get(key);
    if (hit) return hit;
    const c = createCanvas(px, px);
    const g = c?.getContext('2d');
    if (!c || !g) return null;
    const s = px / plan.grid;
    if (tone < 0) {
      g.fillStyle = 'rgba(240, 236, 224, 0.78)';
      for (const cell of plan.cells) {
        g.fillRect(((cell % plan.grid) + 0.5) * s - s * 0.17, (Math.floor(cell / plan.grid) + 0.5) * s - s * 0.17, s * 0.34, s * 0.34);
      }
    } else {
      const [dark, light] = threadColors(f, tone);
      for (const cell of plan.cells) stitch(g, ((cell % plan.grid) + 0.5) * s, (Math.floor(cell / plan.grid) + 0.5) * s, s, dark, light);
    }
    if (finished.size > 64) finished.delete(finished.keys().next().value as string);
    finished.set(key, c);
    return c;
  };

  const drawBorder = (f: MetaFrame, y: number, s: number) => {
    const { ctx } = f;
    const done = f.units.length === 0 ? 1 : (f.unitIdx + clamp01(f.units[f.unitIdx].ageSec / 0.5)) / f.units.length;
    const unitW = MOTIF[0].length + 11;
    const reps = Math.ceil(f.w / (unitW * s)) + 1;
    const total = reps * unitW;
    const sewn = total * done;
    const [d0, l0] = threadColors(f, 0);
    const [d1, l1] = threadColors(f, 1);
    for (let col = 0; col < total; col++) {
      const x = col * s + s / 2;
      const lit = col <= sewn;
      const m = col % unitW;
      for (let r = 0; r < MOTIF.length; r++) {
        const on = m < MOTIF[0].length ? MOTIF[r][m] === '1' : r === 3 && m === MOTIF[0].length + 5;
        if (!on) continue;
        const cy = y + (r - 3) * s;
        if (lit) stitch(ctx, x, cy, s, r === 3 ? d1 : d0, r === 3 ? l1 : l0);
        else {
          ctx.fillStyle = 'rgba(240, 236, 224, 0.14)';
          ctx.fillRect(x - s * 0.12, cy - s * 0.12, s * 0.24, s * 0.24);
        }
      }
    }
  };

  return {
    warm(f, char) {
      planFor(f, char, f.eco ? 18 : 22);
    },
    draw(f) {
      const { ctx, area, w, h } = f;
      if (f.bank.revision !== revision) {
        revision = f.bank.revision;
        plans.clear();
        finished.clear();
      }
      if (!f.transparentBg) paintCloth(f);
      const bs = Math.max(5, Math.min(w, h) * 0.0086) * (f.eco ? 1.3 : 1);
      drawBorder(f, Math.min(h - bs * 5, h * (f.portrait ? 0.765 : 0.785) + bs * 4.2), bs);
      if (f.chars.length === 0) return;

      const boxes = layoutMetaLine(
        f.chars,
        { left: area.left, top: area.top + bs * 2.4, width: area.width, height: area.height - bs * 4 },
        {
          maxPx: Math.min(w, h) * 0.28 * f.fontScale,
          advances: lineAdvances(f),
          letterGapEm: 0.12,
          lineHeightEm: 1.24,
          vertical: !f.portrait && f.lineIdx % 3 === 2 && f.chars.length <= 12,
          stagger: 0.2,
        }
      );
      let needle: { x: number; y: number; px: number } | null = null;
      for (const box of boxes) {
        const cs = f.chars[box.index];
        if (!cs.char.trim()) continue;
        const grid = f.eco ? 18 : box.fontPx > 130 ? 27 : 22;
        const plan = planFor(f, cs.char, grid);
        const enter = f.motion > 0 ? clamp01(f.lineAge / 0.5) : 1;
        const size = box.fontPx * SPRITE_EM;
        const left = box.x - size / 2;
        const topY = box.y - size / 2;
        const tone = f.lineIdx % 2;
        if (!plan) {
          ctx.globalAlpha = 0.5 * enter;
          ctx.fillStyle = threadColors(f, tone)[1];
          ctx.font = `800 ${box.fontPx}px ${f.fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(cs.char, box.x, box.y);
          ctx.globalAlpha = 1;
          continue;
        }
        const s = size / plan.grid;
        if (cs.isSung) {
          const bmp = glyphBitmap(f, cs.char, plan, box.fontPx, tone, grid);
          if (bmp) ctx.drawImage(bmp, left, topY, size, size);
        } else {
          const chart = glyphBitmap(f, cs.char, plan, box.fontPx, -1, grid);
          ctx.globalAlpha = enter * 0.5;
          if (chart) ctx.drawImage(chart, left, topY, size, size);
          ctx.globalAlpha = 1;
          if (cs.isActive) {
            const [dark, light] = threadColors(f, tone);
            // Sewing leads the syllable slightly, so the character is legible while it is held
            const want = plan.cells.length * clamp01(Math.pow(cs.progress01, 0.62) * 1.04);
            const done = Math.floor(want);
            for (let k = 0; k < done; k++) {
              const cell = plan.cells[k];
              const fresh = clamp01(1 - (want - k) / 24);
              stitch(ctx, left + ((cell % plan.grid) + 0.5) * s, topY + (Math.floor(cell / plan.grid) + 0.5) * s, s * (1 + fresh * 0.2), dark, light);
            }
            const at = plan.cells[Math.min(plan.cells.length - 1, done)];
            if (at !== undefined) needle = { x: left + ((at % plan.grid) + 0.5) * s, y: box.y + Math.sin(cs.progress01 * Math.PI * 2) * box.fontPx * 0.16, px: box.fontPx };
          }
        }
      }

      if (needle) {
        const { x, y, px } = needle;
        const dip = (0.5 + 0.5 * Math.sin(f.effectiveMs * 0.006)) * px * 0.05 * f.motion;
        const len = Math.max(58, px * 0.56);
        const ang = -0.92 + Math.sin(f.groove * 0.8) * 0.03;
        const tipX = x + Math.cos(ang) * dip;
        const tipY = y + Math.sin(ang) * dip;
        const eyeX = tipX + Math.cos(ang) * len;
        const eyeY = tipY + Math.sin(ang) * len;
        const [, light] = threadColors(f, 1);
        // Trailing thread runs off the frame, swaying with the bass
        const sway = Math.sin(f.groove * 0.6) * 18 * f.motion;
        ctx.lineCap = 'round';
        for (const [lw, color] of [[3.2, 'rgba(0, 0, 0, 0.22)'], [1.5, light]] as const) {
          ctx.strokeStyle = color;
          ctx.lineWidth = lw;
          ctx.beginPath();
          ctx.moveTo(eyeX, eyeY + (lw > 3 ? 3 : 0));
          ctx.bezierCurveTo(eyeX + 90, eyeY - 60 + sway, eyeX + 150, eyeY + 110 - sway, Math.max(eyeX + 260, w + 30), eyeY + 20 + sway);
          ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.36)';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(tipX + 4, tipY + 7);
        ctx.lineTo(eyeX + 4, eyeY + 7);
        ctx.stroke();
        const g = ctx.createLinearGradient(tipX, tipY, eyeX, eyeY);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.5, '#aab4c6');
        g.addColorStop(1, '#f4f7fc');
        ctx.fillStyle = g;
        const nx = -Math.sin(ang);
        const ny = Math.cos(ang);
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(eyeX + nx * 3.1, eyeY + ny * 3.1);
        ctx.lineTo(eyeX + Math.cos(ang) * 4, eyeY + Math.sin(ang) * 4);
        ctx.lineTo(eyeX - nx * 3.1, eyeY - ny * 3.1);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = hexToRgba(f.accent, 0.9);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(eyeX - Math.cos(ang) * 6, eyeY - Math.sin(ang) * 6, 5, 1.3, ang, 0, Math.PI * 2);
        ctx.stroke();
      }
    },
    dispose() {
      plans.clear();
      finished.clear();
      cloth = null;
    },
  };
}

export const CrossStitchGlyphMode = createMetamorphMode({
  id: 'cross_stitch_glyph',
  transition: 'dissolve',
  createScene,
});
