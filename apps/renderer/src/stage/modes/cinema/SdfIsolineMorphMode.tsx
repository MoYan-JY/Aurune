// SPDX-License-Identifier: GPL-3.0-only

import { parseHexRgb } from '../stageModeUtils';
import { clamp01 } from './cinemaModeKernels';
import { createMetamorphMode, paintBackdrop, type MetaFrame, type MetaScene } from './MetamorphStage';
import { createCanvas, type GlyphField } from './metamorphEngine';
import { duskHex, morphDurationSec, toneHex } from './metamorphKernels';

/**
 * 字形幻变 03 · 字场相变 (`sdf_isoline_morph`)
 * One phrase melts into the next through its signed distance field, ringed by a few contour lines
 * that drift slowly outward and fade long before the edge of the stage.
 */
function createScene(): MetaScene {
  let canvas: HTMLCanvasElement | null = null;
  let image: ImageData | null = null;
  let lastText = '';

  const fieldFor = (f: MetaFrame, text: string, gw: number, gh: number, force: boolean): GlyphField | null => {
    const boxH = (f.area.height / f.h) * 0.62;
    return f.bank.field(text, f.fontCss, gw, gh, { boxW: 0.74, boxH, centerY: f.area.cy / f.h, sdf: true, force });
  };

  return {
    draw(f) {
      const { ctx, w, h, phrases } = f;
      paintBackdrop(f, duskHex(f.accent, 0.4, 0.1), '#04060a', f.accent, 0.05);
      if (phrases.length === 0) return;

      const gw = Math.round(Math.min(w / 2.4, f.eco ? 260 : f.detail < 0.9 ? 380 : 500));
      const gh = Math.max(24, Math.round((gw * h) / w));
      const cur = phrases[f.phraseIdx];
      const prev = f.phraseIdx > 0 ? phrases[f.phraseIdx - 1] : null;
      const fromText = prev ? prev.text : f.lineAge < 1 ? lastText : '';
      const dur = morphDurationSec(prev ? prev.startMs : cur.startMs - 1000, cur.startMs, 0.5);
      const u = cur.ageSec < 0 ? 1 : clamp01(cur.ageSec / dur);
      const to = fieldFor(f, cur.text, gw, gh, true);
      const from = u < 1 && fromText && fromText !== cur.text ? fieldFor(f, fromText, gw, gh, false) : null;
      // Prepare the next phrase ahead of its strike
      if (f.phraseIdx + 1 < phrases.length) fieldFor(f, phrases[f.phraseIdx + 1].text, gw, gh, false);
      if (cur.isSung && f.phraseIdx === phrases.length - 1) lastText = cur.text;
      if (!to?.sdf) return;

      if (!canvas || canvas.width !== gw || canvas.height !== gh) {
        canvas = createCanvas(gw, gh);
        image = null;
      }
      const gctx = canvas?.getContext('2d');
      if (!canvas || !gctx) return;
      if (!image) image = gctx.createImageData(gw, gh);
      const px = image.data;
      const a = from?.sdf ?? to.sdf;
      const b = to.sdf;
      const k = u * u * (3 - 2 * u);
      const mixing = Boolean(from?.sdf);
      const [ar, ag, ab] = parseHexRgb(toneHex(f.accent, 0, 0.85, 0.66));
      const [cr, cg, cb] = parseHexRgb(toneHex(f.accent, 150, 0.7, 0.6));
      const cell = w / gw;
      const spacing = Math.max(9, 48 / cell);
      const invSpacing = 1 / spacing;
      const phase = f.groove * 0.16 * f.motion;
      const reach = 1 / (Math.max(gw, gh) * 0.24);
      const lineHalf = 0.5;
      const swell = f.beat * 0.35 * f.intensity * f.motion;
      const glow = Math.min(1.6, f.glow);

      for (let i = 0, o = 0; i < b.length; i++, o += 4) {
        const d = (mixing ? a[i] * (1 - k) + b[i] * k : b[i]) - swell;
        if (d < -0.75) {
          // Ink: near-white core with a thin accent rim
          const rim = Math.max(0, 1 + (d + 0.75) / 3.2);
          px[o] = 250 + (ar - 250) * rim * 0.55;
          px[o + 1] = 249 + (ag - 249) * rim * 0.55;
          px[o + 2] = 244 + (ab - 244) * rim * 0.55;
          px[o + 3] = 255;
          continue;
        }
        const t = d * invSpacing - phase;
        const frac = t - Math.floor(t);
        const near = Math.min(frac, 1 - frac) * spacing;
        let alpha = near < lineHalf + 0.8 ? Math.min(1, lineHalf + 0.8 - near) : 0;
        const fall = Math.max(0, 1 - d * reach);
        alpha *= 0.5 * fall * fall;
        const halo = d < 9 ? (1 - Math.max(0, d) / 9) * 0.2 * glow : 0;
        const edge = d < 0.75 ? (0.75 - d) / 1.5 : 0;
        const mix = Math.min(1, d * reach * 1.25);
        const total = Math.min(1, Math.max(alpha, halo, edge));
        px[o] = edge > 0.5 ? 250 : ar + (cr - ar) * mix;
        px[o + 1] = edge > 0.5 ? 249 : ag + (cg - ag) * mix;
        px[o + 2] = edge > 0.5 ? 244 : ab + (cb - ab) * mix;
        px[o + 3] = total * 255;
      }
      gctx.putImageData(image, 0, 0);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(canvas, 0, 0, w, h);

      // Once the field has settled, lay the crisp outline over it
      const settle = clamp01((u - 0.9) / 0.1);
      if (settle > 0) {
        const boxH = (f.area.height / h) * 0.62;
        ctx.save();
        ctx.globalAlpha = settle;
        ctx.translate(w / 2, f.area.cy);
        ctx.fillStyle = '#fbfaf5';
        f.bank.fillFitted(ctx, cur.text, f.fontCss, -w * 0.37, (-h * boxH) / 2, w * 0.74, h * boxH);
        ctx.restore();
      }
    },
    dispose() {
      canvas = null;
      image = null;
    },
  };
}

export const SdfIsolineMorphMode = createMetamorphMode({
  id: 'sdf_isoline_morph',
  transition: 'own',
  caption: true,
  phraseHoldMs: 1600,
  createScene,
});
