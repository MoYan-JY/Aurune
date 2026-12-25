// SPDX-License-Identifier: GPL-3.0-only

import { clamp01 } from './cinemaModeKernels';
import { createMetamorphMode, paintBackdrop, type MetaScene } from './MetamorphStage';
import { evalPhraseFocus, layoutElasticCells, toneHex } from './metamorphKernels';

/**
 * 字形幻变 02 · 弹性满版 (`elastic_fullbleed_type`)
 * The line fills the frame as stretched type. The phrase being sung slowly opens into one solid
 * block and its neighbours make room; everything else stays still.
 */
function createScene(): MetaScene {
  return {
    draw(f) {
      const { ctx, bank, fontCss, units } = f;
      paintBackdrop(f, toneHex(f.accent, 0, 0.22, 0.1), '#06070b', f.accent, 0.05);
      if (units.length === 0) return;

      const base = units.map((u) => {
        const m = bank.ink(u.text, fontCss);
        return Math.max(0.6, Math.min(3.4, (m.width / Math.max(0.7, m.height)) * 0.92));
      });
      // The whole phrase opens up together and slowly, not every syllable on its own
      const env = units.map(() => 0);
      f.phrases.forEach((p, k) => env.fill(evalPhraseFocus(f.phrases, k), p.unitFrom, p.unitTo));
      const total = base.reduce((x, y) => x + y, 0);
      const perRow = f.portrait ? 3.2 : 6.6;
      const rows = Math.max(1, Math.min(f.portrait ? 6 : 3, Math.ceil(total / perRow)));
      const side = f.portrait ? f.w * 0.045 : f.area.left * 0.72;
      const gap = Math.max(6, f.w * 0.009);
      const rect = { left: side, top: f.area.top, width: f.w - side * 2, height: f.area.height };
      const cells = layoutElasticCells(base, env, rect, rows, gap);
      const hot = toneHex(f.accent, 0, 0.6, 0.6);

      const shown = f.motion > 0 ? clamp01(f.lineAge / 0.5) : 1;

      const paintCells = (from: number, to: number, color: string, rest: number) => {
        ctx.fillStyle = color;
        for (let k = from; k < to; k++) {
          const cell = cells[k];
          const u = units[cell.unit];
          const lit = u.ageSec < 0 ? 0 : clamp01(u.ageSec / 0.4);
          const padX = cell.w * 0.1;
          const padY = cell.h * 0.12;
          ctx.globalAlpha = (rest + (1 - rest) * lit) * shown;
          bank.fillFitted(ctx, u.text, fontCss, cell.x + padX, cell.y + padY, cell.w - padX * 2, cell.h - padY * 2, { stretch: true, minInkW: 0.34, minInkH: 0.56 });
        }
        ctx.globalAlpha = 1;
      };

      // Cells of one phrase in one row share a block that is wiped in from the left and out to the right,
      // so the type always sits on a solid colour
      for (const p of f.phrases) {
        const e = clamp01(env[p.unitFrom]);
        const leaving = (f.phrases[p.index + 1]?.ageSec ?? -1) >= 0;
        let from = p.unitFrom;
        while (from < p.unitTo) {
          let to = from + 1;
          while (to < p.unitTo && cells[to].y === cells[from].y) to++;
          const x0 = cells[from].x;
          const x1 = cells[to - 1].x + cells[to - 1].w;
          const front = leaving ? x1 - (x1 - x0) * e : x0 + (x1 - x0) * e;
          for (const inside of [false, true]) {
            const l = inside === leaving ? front : x0;
            const r = inside === leaving ? x1 : front;
            if (r - l < 0.5) continue;
            ctx.save();
            ctx.beginPath();
            ctx.rect(l, cells[from].y, r - l, cells[from].h);
            ctx.clip();
            if (inside) {
              ctx.fillStyle = hot;
              ctx.fillRect(l, cells[from].y, r - l, cells[from].h);
            }
            paintCells(from, to, inside ? '#0b0c11' : '#ece8dd', inside ? 0.45 : 0.2);
            ctx.restore();
          }
          from = to;
        }
      }
    },
  };
}

export const ElasticFullbleedTypeMode = createMetamorphMode({
  id: 'elastic_fullbleed_type',
  transition: 'dissolve',
  createScene,
});
