// SPDX-License-Identifier: GPL-3.0-only

import { smoothstep } from './cinemaModeKernels';
import { createMetamorphMode, lineAdvances, paintGlyph, type MetaScene } from './MetamorphStage';
import { roundRectPath } from './metamorphEngine';
import { layoutMetaLine } from './metamorphKernels';
import { buildRoute, evalArrival, evalSwell, followGuide, mixHex, routeAt, tintHex, type GuidePoint } from './livingKernels';

/**
 * 字景相生 07 · 一字一站 (`metro_route`)
 * The lyric is a city line and every syllable a station on it. A small train keeps time with the
 * voice, colours the track behind it, and the map slides past as it travels.
 */
function createScene(): MetaScene {
  return {
    draw(f) {
      const { ctx, w, h, area } = f;
      const m = Math.min(area.width, area.height);
      const c = (hex: string, k = 0.1) => tintHex(hex, f.accent, k);
      const ground = c('#f7c93c');
      const navy = '#1f2a4d';
      const red = '#e2402f';
      const boxes = layoutMetaLine(f.chars, { left: area.left + area.width * 0.06, top: area.top, width: area.width * 0.88, height: area.height }, {
        maxPx: m * 0.2 * f.fontScale,
        advances: lineAdvances(f),
        letterGapEm: 0.34,
        lineHeightEm: 2.25,
      });
      const em = boxes[0]?.fontPx ?? m * 0.18;
      // Each phrase runs on its own level, so the line climbs and drops at 45 degrees between them
      const levelOf = (index: number) => {
        const k = f.phrases.findIndex((p) => index < p.to);
        return ((k < 0 ? f.phrases.length - 1 : k) % 2 === 0 ? -0.2 : 0.2) * em;
      };
      const stops = boxes.filter((b) => b.char.trim()).map((b) => ({ box: b, x: b.x, y: b.y + levelOf(b.index) + em * 0.82 }));

      const points: Array<[number, number]> = [];
      const stopAt: number[] = [];
      stops.forEach((s, i) => {
        const p = stops[i - 1];
        if (!p) points.push([s.x - em * 0.9, s.y]);
        else if (p.box.row !== s.box.row) {
          const mid = p.y + em * 0.46;
          points.push([p.x + em * 0.85, p.y], [p.x + em * 0.85, mid], [s.x - em * 0.85, mid], [s.x - em * 0.85, s.y]);
        } else if (Math.abs(p.y - s.y) > 1) {
          const half = Math.abs(p.y - s.y) / 2;
          points.push([(p.x + s.x) / 2 - half, p.y], [(p.x + s.x) / 2 + half, s.y]);
        }
        stopAt.push(points.length);
        points.push([s.x, s.y]);
      });
      if (stops.length) points.push([stops[stops.length - 1].x + em * 0.9, stops[stops.length - 1].y]);
      const route = buildRoute(points, em * 0.24);
      const guide: GuidePoint[] = stops.length ? [{ ms: f.chars[stops[0].box.index].startMs - 500, x: 0, y: 0 }] : [];
      stops.forEach((s, i) => guide.push({ ms: f.chars[s.box.index].startMs + 120, x: route.stops[stopAt[i]], y: 0 }));
      const gone = followGuide(guide, f.effectiveMs, 480).x;
      const train = routeAt(route, gone);

      if (!f.transparentBg) {
        ctx.fillStyle = ground;
        ctx.fillRect(0, 0, w, h);
        // The town under the line: blocks, one park, one river, sliding against the train
        const slow = stops.length ? followGuide(stops.map((s) => ({ ms: f.chars[s.box.index].startMs, x: s.x, y: s.y })), f.effectiveMs, 2600) : { x: area.cx, y: area.cy };
        const px = (area.cx - slow.x) * 0.12;
        const py = (area.cy - slow.y) * 0.12;
        ctx.save();
        ctx.translate(area.cx + px, area.cy + py);
        ctx.rotate(-Math.PI / 4);
        const cell = m * 0.52;
        ctx.fillStyle = mixHex(ground, '#ffffff', 0.1);
        for (let gx = -5; gx <= 5; gx++) {
          for (let gy = -5; gy <= 5; gy++) {
            const wide = (gx * 3 + gy * 5) % 4 === 0;
            ctx.beginPath();
            roundRectPath(ctx, gx * cell + cell * 0.05, gy * cell + cell * 0.05, cell * (wide ? 0.42 : 0.9), cell * 0.9, cell * 0.08);
            ctx.fill();
          }
        }
        ctx.fillStyle = mixHex(ground, '#6fb56f', 0.42);
        ctx.beginPath();
        roundRectPath(ctx, cell * 1.05, cell * 0.05, cell * 1.9, cell * 0.9, cell * 0.2);
        ctx.fill();
        ctx.strokeStyle = mixHex(ground, '#6cbcdc', 0.6);
        ctx.lineWidth = cell * 0.34;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(-cell * 6, -cell * 1.5);
        ctx.lineTo(-cell * 1.5, -cell * 1.5);
        ctx.lineTo(-cell * 0.4, -cell * 2.6);
        ctx.lineTo(cell * 6, -cell * 2.6);
        ctx.stroke();
        ctx.restore();
      }
      if (stops.length === 0) return;

      const track = (until: number, color: string, width: number) => {
        ctx.beginPath();
        const end = routeAt(route, until);
        for (let i = 0; i < route.x.length && route.len[i] < until; i++) {
          if (i === 0) ctx.moveTo(route.x[i], route.y[i]);
          else ctx.lineTo(route.x[i], route.y[i]);
        }
        ctx.lineTo(end.x, end.y);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      };
      const total = route.len[route.len.length - 1];
      track(total, mixHex(ground, navy, 0.3), em * 0.085);
      if (gone > 0.5) track(gone, navy, em * 0.13);

      for (const s of stops) {
        const cs = f.chars[s.box.index];
        const age = (f.effectiveMs - cs.startMs) / 1000;
        const come = evalArrival(f.effectiveMs, cs.startMs, f.lineEndMs);
        const lit = evalSwell(age, (cs.endMs - cs.startMs) / 1000) * f.motion;
        // The neighbourhood of a station lights up as the train comes in
        if (age > 0 && age < 2.4 && f.motion > 0) {
          const t = age / 2.4;
          ctx.globalAlpha = 0.5 * (1 - t) * (1 - t);
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(s.x, s.y, em * (0.2 + 0.85 * (1 - Math.pow(1 - t, 3))), 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        const r = em * (0.085 + 0.035 * come);
        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.lineWidth = em * 0.05;
        ctx.strokeStyle = come > 0.5 ? navy : mixHex(ground, navy, 0.45);
        ctx.stroke();
        const lift = levelOf(s.box.index) - em * 0.06 * lit;
        paintGlyph(f, s.box, navy, 0.32 + 0.68 * come, 0, lift);
      }

      const len = em * 0.56;
      const show = smoothstep(0, em * 0.4, gone);
      ctx.save();
      ctx.globalAlpha = show;
      ctx.translate(train.x, train.y);
      ctx.rotate(train.angle);
      ctx.fillStyle = red;
      ctx.beginPath();
      roundRectPath(ctx, -len / 2, -em * 0.15, len, em * 0.3, em * 0.12);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      for (let k = 0; k < 3; k++) {
        ctx.beginPath();
        roundRectPath(ctx, -len * 0.36 + k * len * 0.26, -em * 0.075, len * 0.18, em * 0.12, em * 0.02);
        ctx.fill();
      }
      ctx.restore();
    },
  };
}

export const MetroRouteMode = createMetamorphMode({ id: 'metro_route', transition: 'dissolve', captionDark: true, createScene });
