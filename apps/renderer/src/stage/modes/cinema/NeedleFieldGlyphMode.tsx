// SPDX-License-Identifier: GPL-3.0-only

import { hexToRgba } from '../stageModeUtils';
import { clamp01, smoothstep } from './cinemaModeKernels';
import { hashSigned } from './glyphFxKernels';
import { createMetamorphMode, lineAdvances, paintBackdrop, type MetaFrame, type MetaScene } from './MetamorphStage';
import { SPRITE_EM } from './metamorphEngine';
import { evalNeedleSwing, layoutMetaLine, toneHex, type MetaGlyphBox } from './metamorphKernels';

/**
 * 字形幻变 05 · 万针指字 (`needle_field_glyph`)
 * A sparse field of compass needles drifts behind the line. A sung syllable settles its own needles
 * along the strokes, and every phrase sends one slow wave through the field.
 */
interface NeedleGlyph {
  /** [x, y, strokeAngle, jitter] per needle in em around the glyph centre */
  data: Float32Array;
  count: number;
}

function createScene(): MetaScene {
  const glyphs = new Map<string, NeedleGlyph>();
  let revision = -1;

  const needlesFor = (f: MetaFrame, char: string, grid: number): NeedleGlyph | null => {
    if (f.bank.revision !== revision) {
      revision = f.bank.revision;
      glyphs.clear();
    }
    const key = `${char}|${grid}|${f.fontCss}`;
    const hit = glyphs.get(key);
    if (hit) return hit;
    const n = 132;
    const field = f.bank.field(char, f.fontCss, n, n, { boxW: 1, boxH: 1 / SPRITE_EM, sdf: true, emBox: true });
    if (!field?.sdf) return null;
    const sdf = field.sdf;
    const out: number[] = [];
    const cells = Math.round(grid * SPRITE_EM);
    for (let r = 0; r < cells; r++) {
      for (let c = 0; c < cells; c++) {
        const seed = r * 97 + c * 13;
        const x = ((c + 0.5 + (r % 2 === 0 ? 0.25 : -0.25)) / cells) * n;
        const y = ((r + 0.5) / cells) * n;
        const xi = Math.max(1, Math.min(n - 2, Math.round(x)));
        const yi = Math.max(1, Math.min(n - 2, Math.round(y)));
        const i = yi * n + xi;
        if (sdf[i] > 0.1) continue;
        // Needles lie along the stroke: perpendicular to the distance gradient
        const gx = sdf[i + 1] - sdf[i - 1];
        const gy = sdf[i + n] - sdf[i - n];
        const angle = Math.hypot(gx, gy) > 0.12 ? Math.atan2(gx, -gy) : 0;
        out.push((x / n - 0.5) * SPRITE_EM, (y / n - 0.5) * SPRITE_EM, angle, hashSigned(seed));
      }
    }
    const glyph = { data: Float32Array.from(out), count: out.length / 4 };
    if (glyphs.size > 160) glyphs.delete(glyphs.keys().next().value as string);
    glyphs.set(key, glyph);
    return glyph;
  };

  const gridFor = (f: MetaFrame, fontPx: number) => (f.eco ? 20 : fontPx > 150 ? 34 : 27);

  return {
    warm(f, char) {
      needlesFor(f, char, gridFor(f, 0));
    },
    draw(f) {
      const { ctx, w, h, area } = f;
      paintBackdrop(f, '#10131b', '#05060a', f.accent, 0.05);
      const hot = toneHex(f.accent, 0, 0.75, 0.64);
      const crest = toneHex(f.accent, 0, 0.8, 0.78);
      const flow = (x: number, y: number) =>
        Math.sin(x * 0.0042 + f.groove * 0.16 * f.motion) * 1.1 +
        Math.cos(y * 0.0056 - f.groove * 0.12 * f.motion) * 1.0 +
        Math.sin((x + y) * 0.0021 + f.groove * 0.08 * f.motion) * 0.7;

      const boxes: MetaGlyphBox[] = f.chars.length
        ? layoutMetaLine(f.chars, area, {
            maxPx: Math.min(w, h) * 0.3 * f.fontScale,
            advances: lineAdvances(f),
            letterGapEm: 0.1,
            lineHeightEm: 1.24,
            vertical: !f.portrait && f.lineIdx % 4 === 3 && f.chars.length <= 10,
            stagger: 0.2,
          })
        : [];

      // One slow wave per phrase turns the field towards the word being sung
      const magnets: Array<{ x: number; y: number; front: number; amp: number }> = [];
      for (const p of f.phrases) {
        if (p.ageSec < 0 || p.ageSec > 2.6) continue;
        const own = boxes.filter((b) => b.index >= p.from && b.index < p.to);
        if (own.length === 0) continue;
        magnets.push({
          x: own.reduce((sum, b) => sum + b.x, 0) / own.length,
          y: own.reduce((sum, b) => sum + b.y, 0) / own.length,
          front: p.ageSec * Math.max(w, h) * 0.34,
          amp: Math.exp(-p.ageSec * 1.1) * clamp01(p.ageSec / 0.3),
        });
      }

      const spacing = Math.min(46, Math.max(28, Math.min(w, h) * 0.056)) * (f.eco ? 1.35 : 1) / Math.sqrt(Math.max(0.6, Math.min(1.3, f.density)));
      const len = spacing * 0.27;
      // Four brightness bins keep the whole field at four stroke calls
      const bins: Path2D[] | null = typeof Path2D === 'undefined' ? null : [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
      if (bins) {
        for (let y = spacing / 2; y < h; y += spacing) {
          for (let x = spacing / 2; x < w; x += spacing) {
            // Leave the letters' own ground clear
            let covered = false;
            for (const b of boxes) {
              const reach = b.fontPx * 0.52;
              if (Math.abs(b.x - x) < reach && Math.abs(b.y - y) < reach) {
                covered = true;
                break;
              }
            }
            if (covered) continue;
            let angle = flow(x, y);
            let light = 0;
            for (const m of magnets) {
              const dx = m.x - x;
              const dy = m.y - y;
              const dist = Math.sqrt(dx * dx + dy * dy);
              const band = 1 - Math.abs(dist - m.front) / 220;
              if (band <= 0) continue;
              const pull = band * m.amp;
              let turn = Math.atan2(dy, dx) - angle;
              turn = Math.atan2(Math.sin(turn), Math.cos(turn));
              angle += turn * Math.min(1, pull);
              light = Math.max(light, pull);
            }
            const bin = light > 0.55 ? 3 : light > 0.25 ? 2 : light > 0.07 ? 1 : 0;
            const l = len * (1 + light * 0.25);
            const cx = Math.cos(angle) * l;
            const cy = Math.sin(angle) * l;
            bins[bin].moveTo(x - cx, y - cy);
            bins[bin].lineTo(x + cx, y + cy);
          }
        }
        ctx.lineCap = 'round';
        const alphas = [0.12, 0.18, 0.27, 0.38];
        for (let b = 0; b < 4; b++) {
          ctx.strokeStyle = b === 0 ? `rgba(196, 208, 230, ${alphas[0]})` : hexToRgba(hot, alphas[b] * Math.min(1.1, 0.4 + f.glow * 0.6));
          ctx.lineWidth = 1.2 + b * 0.15;
          ctx.stroke(bins[b]);
        }
      }

      for (const box of boxes) {
        const cs = f.chars[box.index];
        if (!cs.char.trim()) continue;
        const lit = cs.isActive || cs.isSung;
        const age = lit ? Math.max(0, (f.effectiveMs - cs.startMs) / 1000) : -1;
        const grid = gridFor(f, box.fontPx);
        const glyph = lit ? needlesFor(f, cs.char, grid) : null;
        const enter = clamp01(f.lineAge / 0.5);

        // A quiet solid underlay carries legibility; the needles carry the drama
        ctx.globalAlpha = enter;
        ctx.font = `800 ${box.fontPx}px ${f.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = lit ? hexToRgba(hot, 0.2 + 0.3 * clamp01(age / 0.4)) : 'rgba(200, 210, 230, 0.2)';
        ctx.fillText(cs.char, box.x, box.y);
        if (glyph) {
          const nl = (box.fontPx / grid) * 0.66;
          const snap = smoothstep(0, 0.45, age);
          const swing = evalNeedleSwing(age) * 0.4 * f.motion;
          ctx.beginPath();
          for (let k = 0; k < glyph.count; k++) {
            const x = box.x + glyph.data[k * 4] * box.fontPx;
            const y = box.y + glyph.data[k * 4 + 1] * box.fontPx;
            const jit = glyph.data[k * 4 + 3];
            const rest = flow(x, y) + jit * 0.9;
            const target = glyph.data[k * 4 + 2] + swing * (0.7 + 0.5 * jit);
            const angle = rest * (1 - snap) + target * snap;
            const cx = Math.cos(angle) * nl;
            const cy = Math.sin(angle) * nl;
            ctx.moveTo(x - cx, y - cy);
            ctx.lineTo(x + cx, y + cy);
          }
          ctx.lineCap = 'round';
          ctx.lineWidth = Math.max(1, (box.fontPx / grid) * 0.4);
          ctx.strokeStyle = hexToRgba(crest, clamp01(age / 0.3));
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    },
    dispose() {
      glyphs.clear();
    },
  };
}

export const NeedleFieldGlyphMode = createMetamorphMode({
  id: 'needle_field_glyph',
  transition: 'dissolve',
  createScene,
});
