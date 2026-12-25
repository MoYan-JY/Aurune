// SPDX-License-Identifier: GPL-3.0-only

import { clamp01, smoothstep } from './cinemaModeKernels';
import { hashUnit } from './glyphFxKernels';
import { createMetamorphMode, type MetaFrame, type MetaScene } from './MetamorphStage';
import { PHRASE_FADE_SEC, posterLook, toneHex, type LyricPhrase } from './metamorphKernels';

/**
 * 字形幻变 01 · 一字一镜 (`glyph_jumpcut_poster`)
 * Each line is one poster: a single colour pair and one large shape. Phrases replace each other in
 * the middle of it while the shape glides to its next resting place. No hard cuts, no flashing.
 */
interface Inks {
  bg: string;
  ink: string;
  hot: string;
}

function resolveInks(palette: number, accent: string): Inks {
  if (palette === 0) return { bg: '#101218', ink: '#f3efe6', hot: toneHex(accent, 0, 0.5, 0.42) };
  if (palette === 1) return { bg: toneHex(accent, 0, 0.42, 0.58), ink: '#14151b', hot: toneHex(accent, 0, 0.48, 0.68) };
  if (palette === 2) return { bg: toneHex(accent, 172, 0.36, 0.17), ink: '#f3efe6', hot: toneHex(accent, 172, 0.38, 0.29) };
  return { bg: '#dcd6c9', ink: '#1b1c22', hot: toneHex(accent, 0, 0.46, 0.7) };
}

/** Big enough to own the frame, small enough to leave air around it */
function paintText(f: MetaFrame, phrase: LyricPhrase, color: string, alpha: number, dy: number): void {
  if (alpha <= 0.004) return;
  const a = f.area;
  const bw = a.width * 0.76;
  const bh = a.height * 0.56;
  f.ctx.globalAlpha = alpha;
  f.ctx.fillStyle = color;
  f.bank.fillFitted(f.ctx, phrase.text, f.fontCss, a.cx - bw / 2, a.cy - bh / 2 + dy, bw, bh);
  f.ctx.globalAlpha = 1;
}

function createScene(): MetaScene {
  return {
    draw(f) {
      const { ctx, w, h, area: a, phrases } = f;
      const look = posterLook(f.lineIdx);
      const inks = resolveInks(look.palette, f.accent);
      if (!f.transparentBg) {
        ctx.fillStyle = inks.bg;
        ctx.fillRect(0, 0, w, h);
      }
      if (phrases.length === 0) return;

      const idx = f.phraseIdx;
      const age = f.motion > 0 && idx > 0 ? Math.max(0, phrases[idx].ageSec) : 9;
      const seat = (k: number, salt: number) => hashUnit(f.lineIdx * 31 + k * 7 + salt) * 2 - 1;
      const glide = smoothstep(0, 0.95, age);
      /** -1..1, moving slowly from one phrase's position to the next */
      const at = (salt: number) => seat(Math.max(0, idx - 1), salt) * (1 - glide) + seat(idx, salt) * glide;
      const m = Math.min(a.width, a.height);
      const breath = 1 + f.beat * 0.008 * f.intensity * f.motion;

      const text = (tone: string) => {
        if (idx > 0) paintText(f, phrases[idx - 1], tone, 1 - smoothstep(0, PHRASE_FADE_SEC * 0.5, age), -age * m * 0.05);
        const come = idx > 0 || f.motion === 0 ? smoothstep(PHRASE_FADE_SEC * 0.25, PHRASE_FADE_SEC, age) : smoothstep(0.05, 0.4, f.lineAge);
        paintText(f, phrases[idx], tone, come, (1 - come) * m * 0.035);
      };

      ctx.fillStyle = inks.hot;
      ctx.beginPath();
      if (look.composition === 0) {
        // A disc behind the words
        ctx.arc(a.cx + at(1) * a.width * 0.2, a.cy + at(2) * m * 0.07, m * 0.42 * breath, 0, Math.PI * 2);
        ctx.fill();
        text(inks.ink);
      } else if (look.composition === 1) {
        // A wide column that drifts sideways
        const cw = w * 0.34;
        ctx.fillRect(a.cx + at(1) * w * 0.2 - cw / 2, 0, cw, h);
        text(inks.ink);
      } else if (look.composition === 2) {
        // One diagonal belt
        ctx.save();
        ctx.translate(a.cx, a.cy + at(1) * m * 0.08);
        ctx.rotate(-0.16);
        ctx.fillRect(-w, -m * 0.27 * breath, w * 2, m * 0.54 * breath);
        ctx.restore();
        text(inks.ink);
      } else if (look.composition === 3) {
        // Two halves with exchanged colours; the seam slides a little
        const seam = a.cy + at(1) * m * 0.12;
        for (const half of [0, 1]) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, half === 0 ? 0 : seam, w, half === 0 ? seam : h - seam);
          ctx.clip();
          if (half === 1) {
            ctx.fillStyle = inks.ink;
            ctx.fillRect(0, seam, w, h - seam);
          }
          text(half === 0 ? inks.ink : inks.bg);
          ctx.restore();
        }
      } else if (look.composition === 4) {
        // Two thin rings
        ctx.strokeStyle = inks.hot;
        ctx.lineWidth = m * 0.02;
        for (const k of [0, 1]) {
          ctx.beginPath();
          ctx.arc(a.cx + at(1) * a.width * 0.12 * (1 - k), a.cy, m * (0.42 + k * 0.26) * breath, 0, Math.PI * 2);
          ctx.stroke();
        }
        text(inks.ink);
      } else {
        // A quarter arc resting in the corner
        ctx.moveTo(0, h);
        ctx.arc(0, h, Math.max(w, h) * (0.48 + at(1) * 0.07) * breath, -Math.PI / 2, 0);
        ctx.fill();
        text(inks.ink);
      }

      // The only small print: a hairline that fills as the line goes on
      const done = clamp01((idx + clamp01(phrases[idx].ageSec / 0.9)) / phrases.length);
      const rail = Math.min(a.width * 0.2, 180);
      ctx.fillStyle = inks.ink;
      ctx.globalAlpha = 0.18;
      ctx.fillRect(a.cx - rail / 2, a.top, rail, 2);
      ctx.globalAlpha = 0.6;
      ctx.fillRect(a.cx - rail / 2, a.top, rail * done, 2);
      ctx.globalAlpha = 1;
    },
  };
}

export const GlyphJumpcutPosterMode = createMetamorphMode({
  id: 'glyph_jumpcut_poster',
  transition: 'dissolve',
  caption: true,
  captionChip: true,
  createScene,
});
