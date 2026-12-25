// SPDX-License-Identifier: GPL-3.0-only

import { createMetamorphMode, lineAdvances, type MetaScene } from './MetamorphStage';
import { drawSprite, SPRITE_EM } from './metamorphEngine';
import { layoutMetaLine } from './metamorphKernels';
import { evalArrival, evalRipple, evalSwell, mixHex, tintHex } from './livingKernels';

/**
 * 字景相生 09 · 池影漾字 (`pool_ripple`)
 * Looking down into a swimming pool at noon. The words are painted on its floor; each one that is
 * sung sends a ring across the water that bends the tiles and every other word it passes.
 */
function createScene(): MetaScene {
  return {
    draw(f) {
      const { ctx, w, h, area } = f;
      const m = Math.min(area.width, area.height);
      const c = (hex: string, k = 0.1) => tintHex(hex, f.accent, k);
      const boxes = layoutMetaLine(f.chars, { left: area.left + area.width * 0.02, top: area.top + area.height * 0.02, width: area.width * 0.96, height: area.height * 0.94 }, {
        maxPx: m * 0.27 * f.fontScale,
        advances: lineAdvances(f),
        letterGapEm: 0.2,
        lineHeightEm: 1.5,
        stagger: 0.6,
      });
      const em = boxes[0]?.fontPx ?? m * 0.2;
      const drops = boxes
        .filter((b) => b.char.trim())
        .map((b) => ({ x: b.x, y: b.y, age: (f.effectiveMs - f.chars[b.index].startMs) / 1000 }))
        .filter((d) => d.age > 0 && d.age < 3.6);
      // Fast singing must not cover the pool in rings: only drops with some calm before them are drawn
      const crests: typeof drops = [];
      let lastMs = -Infinity;
      for (const b of boxes) {
        const startMs = f.chars[b.index].startMs;
        if (!b.char.trim() || startMs - lastMs < 620) continue;
        lastMs = startMs;
        const age = (f.effectiveMs - startMs) / 1000;
        if (age > 0 && age < 2.6) crests.push({ x: b.x, y: b.y, age });
      }

      /** Where a point of the pool floor appears once the water above it has bent the light */
      const bent = (x: number, y: number): [number, number] => {
        let dx = Math.sin(y / (m * 0.13) + f.groove * 0.8) * 0.018 + Math.sin(y / (m * 0.31) - f.groove * 0.5 + x / m) * 0.022;
        let dy = Math.sin(x / (m * 0.17) - f.groove * 0.7) * 0.016;
        for (const d of drops) {
          const ex = x - d.x;
          const ey = y - d.y;
          const dist = Math.hypot(ex, ey);
          const push = evalRipple(dist / em, d.age, 1.9, 1.05) * 0.12;
          if (push === 0 || dist < 1) continue;
          dx += (ex / dist) * push;
          dy += (ey / dist) * push;
        }
        return [x + dx * em * f.motion, y + dy * em * f.motion];
      };

      if (!f.transparentBg) {
        const water = ctx.createLinearGradient(0, 0, w * 0.35, h);
        water.addColorStop(0, c('#4fd0d6'));
        water.addColorStop(1, c('#1596b4'));
        ctx.fillStyle = water;
        ctx.fillRect(0, 0, w, h);
      }
      const tile = m * 0.17;
      const step = tile / (f.eco ? 2 : 4);
      const grid = new Path2D();
      const ox = area.cx % tile;
      const oy = area.cy % tile;
      for (let x = ox - tile; x < w + tile; x += tile) {
        for (let y = -step; y <= h + step; y += step) {
          const [px, py] = bent(x, y);
          if (y < 0) grid.moveTo(px, py);
          else grid.lineTo(px, py);
        }
      }
      for (let y = oy - tile; y < h + tile; y += tile) {
        for (let x = -step; x <= w + step; x += step) {
          const [px, py] = bent(x, y);
          if (x < 0) grid.moveTo(px, py);
          else grid.lineTo(px, py);
        }
      }
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
      ctx.lineWidth = Math.max(1.5, m * 0.0045);
      ctx.stroke(grid);

      // Letters are cut into thin bands, and each band is seen through its own bit of water
      const deep = c('#0d6d8c');
      const wavy = (box: (typeof boxes)[number], color: string, alpha: number, shift: number) => {
        if (alpha <= 0.004) return;
        const sprite = f.bank.sprite(box.char, f.fontCss, box.fontPx * f.dpr, color);
        const size = box.fontPx * SPRITE_EM;
        const bands = f.eco ? 8 : 16;
        ctx.globalAlpha = alpha;
        if (f.motion <= 0) {
          drawSprite(ctx, sprite, box.x + shift, box.y + shift, box.fontPx);
          ctx.globalAlpha = 1;
          return;
        }
        for (let k = 0; k < bands; k++) {
          const y0 = box.y - size / 2 + (size * k) / bands;
          const bandH = size / bands;
          const [px, py] = bent(box.x, y0 + bandH / 2);
          ctx.save();
          ctx.beginPath();
          ctx.rect(box.x - size, y0 + shift, size * 2, bandH + 0.4);
          ctx.clip();
          drawSprite(ctx, sprite, px + shift, box.y + (py - y0 - bandH / 2) * 0.4 + shift, box.fontPx);
          ctx.restore();
        }
        ctx.globalAlpha = 1;
      };
      for (const box of boxes) {
        if (!box.char.trim()) continue;
        const cs = f.chars[box.index];
        const come = evalArrival(f.effectiveMs, cs.startMs, f.lineEndMs);
        const lit = evalSwell((f.effectiveMs - cs.startMs) / 1000, (cs.endMs - cs.startMs) / 1000);
        wavy(box, deep, 0.6 - 0.08 * come, box.fontPx * (0.012 + 0.05 * come));
        wavy(box, '#ffffff', come, 0);
        wavy(box, '#fff3a6', lit * 0.75, 0);
      }

      // Sunlight on the crest of every ring
      for (const d of crests) {
        const r = d.age * 1.9 * em;
        const fade = Math.exp(-d.age * 1.5) * Math.min(1, d.age / 0.25) * f.motion;
        if (fade < 0.02) continue;
        for (const [grow, alpha] of [[0, 0.5], [-0.42, 0.2]] as const) {
          const rr = r + grow * em;
          if (rr < em * 0.12) continue;
          ctx.globalAlpha = alpha * fade;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = Math.max(1.5, em * 0.045);
          ctx.beginPath();
          ctx.arc(d.x, d.y, rr, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;

      // One swim ring, pushed about by the same waves
      if (!f.transparentBg) {
        const r = m * 0.085;
        const homeX = f.portrait ? w * 0.78 : w * 0.9;
        const homeY = f.portrait ? h * 0.86 : h * 0.84;
        const [qx, qy] = bent(homeX, homeY);
        const x = qx + Math.sin(f.groove * 0.13) * 0.4 * r + (qx - homeX) * 2;
        const y = qy + Math.cos(f.groove * 0.17) * 0.3 * r + (qy - homeY) * 2;
        ctx.save();
        ctx.translate(x + r * 0.3, y + r * 0.38);
        ctx.strokeStyle = 'rgba(8, 74, 98, 0.3)';
        ctx.lineWidth = r * 0.56;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(f.groove * 0.05);
        for (let k = 0; k < 8; k++) {
          ctx.strokeStyle = k % 2 === 0 ? '#f4553f' : '#fffaf0';
          ctx.lineWidth = r * 0.56;
          ctx.beginPath();
          ctx.arc(0, 0, r * 0.72, (k / 8) * Math.PI * 2 - 0.01, ((k + 1) / 8) * Math.PI * 2 + 0.01);
          ctx.stroke();
        }
        ctx.strokeStyle = mixHex('#ffffff', '#f4553f', 0.1);
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = r * 0.07;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.84, 3.4, 4.7);
        ctx.stroke();
        ctx.restore();
      }
    },
  };
}

export const PoolRippleMode = createMetamorphMode({ id: 'pool_ripple', transition: 'dissolve', captionDark: true, createScene });
