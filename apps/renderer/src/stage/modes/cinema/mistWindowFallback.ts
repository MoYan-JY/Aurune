// SPDX-License-Identifier: GPL-3.0-only

/** The misted window without WebGL2: same scene data, painted with plain canvas calls. */

import { DROP_FLOATS, type MistFrame } from './mistWindowGl';
import { LIGHT_FLOATS, SEGMENT_FLOATS, VIEW_LOOKS } from './mistWindowScene';

let layer: HTMLCanvasElement | null = null;

export function drawMistFallback(ctx: CanvasRenderingContext2D, f: MistFrame): void {
  const { w, h } = f;
  const rgb = (r: number, g: number, b: number, a: number) =>
    `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${Math.min(1, a).toFixed(3)})`;
  if (!f.transparent) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    for (const v of f.views) {
      const [top, horizon, ground] = VIEW_LOOKS[v.kind].sky;
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, rgb(...top, 1));
      sky.addColorStop(0.54, rgb(...horizon, 1));
      sky.addColorStop(0.62, rgb(...ground, 1));
      sky.addColorStop(1, rgb(...ground, 1));
      ctx.globalAlpha = v.gain;
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < v.lightCount; i++) {
        const [x, y, rx, ry, r, g, b, a] = v.lights.subarray(i * LIGHT_FLOATS, (i + 1) * LIGHT_FLOATS);
        const smear = ry > rx * 1.5;
        ctx.save();
        ctx.translate(x * w, y * h);
        ctx.scale(rx * h, ry * h);
        const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        glow.addColorStop(0, rgb(r, g, b, a * (smear ? 0.5 : 0.7)));
        glow.addColorStop(smear ? 0.4 : 0.92, rgb(r, g, b, a * (smear ? 0.25 : 0.8)));
        glow.addColorStop(1, rgb(r, g, b, 0));
        ctx.fillStyle = glow;
        ctx.fillRect(-1, -1, 2, 2);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // Rain is on the outer face: painted before the breath, so it lies behind the writing
  for (let i = 0; i < f.dropCount; i++) {
    const [x, y, r] = f.drops.subarray(i * DROP_FLOATS, (i + 1) * DROP_FLOATS);
    const g = ctx.createLinearGradient(0, y - r, 0, y + r);
    g.addColorStop(0, 'rgba(8, 14, 28, 0.62)');
    g.addColorStop(0.6, 'rgba(70, 96, 134, 0.42)');
    g.addColorStop(1, 'rgba(226, 238, 255, 0.72)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  if (!layer) layer = document.createElement('canvas');
  const lw = Math.ceil(w);
  const lh = Math.ceil(h);
  if (layer.width !== lw || layer.height !== lh) {
    layer.width = lw;
    layer.height = lh;
  }
  const fog = layer.getContext('2d');
  if (!fog) return;
  const stroke = (data: Float32Array, count: number, now: number, clear: number, widen: number) => {
    for (let i = 0; i < count; i++) {
      const [ax, ay, bx, by, ra, , t0, t1, s, face] = data.subarray(i * SEGMENT_FLOATS, (i + 1) * SEGMENT_FLOATS);
      if (now <= t0 || face === 2) continue;
      const k = Math.min(1, (now - t0) / Math.max(1e-4, t1 - t0));
      // Thinner instead of paler, or the joints of the line would show
      fog.lineWidth = ra * 2 * Math.min(1, s * clear) + widen;
      fog.beginPath();
      fog.moveTo(ax, ay);
      fog.lineTo(ax + (bx - ax) * k, ay + (by - ay) * k);
      fog.stroke();
    }
  };
  fog.globalCompositeOperation = 'source-over';
  fog.clearRect(0, 0, lw, lh);
  fog.lineCap = 'round';
  const [tr, tg, tb] = f.tint;
  fog.fillStyle = rgb(tr * 0.9 + 0.06, tg * 0.9 + 0.06, tb * 0.9 + 0.06, f.transparent ? 0.5 : 0.72);
  fog.fillRect(0, 0, lw, lh);
  fog.strokeStyle = 'rgba(235, 244, 255, 0.55)';
  for (const l of f.lines) stroke(l.segments, l.count, l.nowSec, l.clear, 2.4);
  fog.globalCompositeOperation = 'destination-out';
  fog.strokeStyle = '#000';
  stroke(f.trails, f.trailCount, 1, 0.7, 0);
  for (const l of f.lines) stroke(l.segments, l.count, l.nowSec, l.clear, 0);
  fog.globalCompositeOperation = 'source-over';
  // The word has to stay darker than the breath around it, whatever stands behind
  fog.strokeStyle = 'rgba(6, 10, 20, 0.62)';
  for (const l of f.lines) stroke(l.segments, l.count, l.nowSec, l.clear, -0.6);
  ctx.drawImage(layer, 0, 0, w, h);
}
