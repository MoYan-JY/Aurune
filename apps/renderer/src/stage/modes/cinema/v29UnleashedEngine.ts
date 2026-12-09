// SPDX-License-Identifier: GPL-3.0-only

/**
 * Aurune v2.9「狂潮十幕 · Kinetic Unleashed」High-Luxury Rendering Primitives Engine.
 * - ZERO `ctx.shadowBlur` in hot paths (120fps silky additive HDR optics)
 * - ZERO `Math.random` / `Date.now` (100% deterministic for `video_export`)
 * - Full `transparentBg` & `themeAccent` adaptation
 */

import type { RectBBox } from '../../core/layoutPacker';
import { hexToRgba } from '../stageModeUtils';
import { clamp01 } from './cinemaModeKernels';
import { finite, hashSigned, hashUnit } from './glyphFxKernels';
import { quinticEaseOut } from './v29UnleashedKernels';

// ============================================================================
// 1. Upgraded Architectural Drafting HUD Overlay (Sonnet Blueprint DNA)
// ============================================================================

export interface ArchitecturalHudTelemetry {
  lineIdx: number;
  charIdx: number;
  activeX?: number;
  activeY?: number;
  labelLeft?: string;
  labelRight?: string;
  showCrosshair?: boolean;
  viewportW?: number;
  viewportH?: number;
}

export function drawArchitecturalHudOverlay(
  ctx: CanvasRenderingContext2D,
  bbox: RectBBox,
  camZoom: number,
  timeSec: number,
  accentHex: string,
  telemetry: ArchitecturalHudTelemetry
): void {
  const z = Math.max(0.25, finite(camZoom, 1));
  const lw = 1.15 / z;
  const pad = 22 / z;
  const x0 = bbox.minX - pad;
  const y0 = bbox.minY - pad;
  const x1 = bbox.maxX + pad;
  const y1 = bbox.maxY + pad;

  ctx.save();
  ctx.lineWidth = lw;

  // 1. Dashed architectural target bounding frame
  ctx.strokeStyle = hexToRgba(accentHex, 0.24);
  ctx.setLineDash([6 / z, 5 / z]);
  ctx.strokeRect(x0, y0, Math.max(4, x1 - x0), Math.max(4, y1 - y0));
  ctx.setLineDash([]);

  // 2. Crisp corner L-brackets + target crosshairs
  const arm = 18 / z;
  ctx.strokeStyle = hexToRgba('#f4f7ff', 0.62);
  ctx.beginPath();
  ctx.moveTo(x0, y0 + arm); ctx.lineTo(x0, y0); ctx.lineTo(x0 + arm, y0);
  ctx.moveTo(x1 - arm, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + arm);
  ctx.moveTo(x0, y1 - arm); ctx.lineTo(x0, y1); ctx.lineTo(x0 + arm, y1);
  ctx.moveTo(x1 - arm, y1); ctx.lineTo(x1, y1); ctx.lineTo(x1, y1 - arm);
  ctx.stroke();

  // 3. Double-arrow pixel dimension ruler along bottom edge
  const rulerY = y1 + 14 / z;
  const arr = 6 / z;
  ctx.strokeStyle = hexToRgba(accentHex, 0.56);
  ctx.beginPath();
  ctx.moveTo(x0, rulerY);
  ctx.lineTo(x1, rulerY);
  ctx.moveTo(x0 + arr, rulerY - arr * 0.6); ctx.lineTo(x0, rulerY); ctx.lineTo(x0 + arr, rulerY + arr * 0.6);
  ctx.moveTo(x1 - arr, rulerY - arr * 0.6); ctx.lineTo(x1, rulerY); ctx.lineTo(x1 - arr, rulerY + arr * 0.6);
  ctx.stroke();

  // 4. Rotating 4-petal Swiss cartographic flower emblem at top-right corner
  const flR = 11 / z;
  ctx.save();
  ctx.translate(x1 + 16 / z, y0 - 4 / z);
  ctx.rotate(timeSec * 0.55);
  ctx.strokeStyle = hexToRgba('#ffffff', 0.52);
  ctx.lineWidth = lw;
  for (let p = 0; p < 4; p++) {
    ctx.rotate(Math.PI * 0.5);
    ctx.beginPath();
    ctx.arc(flR * 0.5, 0, flR * 0.45, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // 5. Monospace drafting telemetry readout
  const fontPx = Math.max(9, Math.round(11 / z));
  ctx.font = `600 ${fontPx}px "Cascadia Mono", "Consolas", monospace`;
  ctx.fillStyle = hexToRgba('#eef4ff', 0.68);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const leftText = telemetry.labelLeft || `SEC.${String(telemetry.lineIdx + 1).padStart(2, '0')} · W:${Math.round(bbox.width)} H:${Math.round(bbox.height)}`;
  ctx.fillText(leftText, x0, rulerY + 5 / z);

  if (telemetry.labelRight) {
    ctx.textAlign = 'right';
    ctx.fillStyle = hexToRgba(accentHex, 0.82);
    ctx.fillText(telemetry.labelRight, x1, y0 - fontPx - 6 / z);
  }

  // 6. Optional full-span active laser crosshair lines
  if (telemetry.showCrosshair && Number.isFinite(telemetry.activeX) && Number.isFinite(telemetry.activeY)) {
    const ax = telemetry.activeX!;
    const ay = telemetry.activeY!;
    const span = Math.max(telemetry.viewportW || 1600, telemetry.viewportH || 1000) / z;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = hexToRgba(accentHex, 0.34);
    ctx.lineWidth = lw * 1.1;
    ctx.beginPath();
    ctx.moveTo(ax - span, ay);
    ctx.lineTo(ax + span, ay);
    ctx.moveTo(ax, ay - span);
    ctx.lineTo(ax, ay + span);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

// ============================================================================
// 2. Gilded Torn-Edge Slanted Sticker Plate (Luxury Zine Collage DNA)
// ============================================================================

export function drawGildedTornSticker(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  fillHex: string,
  accentHex: string,
  alpha: number,
  sweep01: number
): void {
  const a = clamp01(finite(alpha, 1));
  if (a <= 0.01) return;
  const sw = Math.max(12, finite(w, 80));
  const sh = Math.max(12, finite(h, 80));
  const s = finite(seed, 17);
  const hw = sw * 0.5;
  const hh = sh * 0.5;
  const teeth = 7;

  ctx.save();
  ctx.globalAlpha = a;
  ctx.transform(1, 0, -0.11, 1, 0, 0);

  // Build deterministic torn-paper polygon along left & right edges
  ctx.beginPath();
  ctx.moveTo(-hw, -hh);
  ctx.lineTo(hw, -hh);
  for (let i = 1; i < teeth; i++) {
    const ty = -hh + (i / teeth) * sh;
    const jag = hashSigned(s + i * 13.7) * Math.min(7, sw * 0.08);
    ctx.lineTo(hw + jag, ty);
  }
  ctx.lineTo(hw, hh);
  ctx.lineTo(-hw, hh);
  for (let i = teeth - 1; i >= 1; i--) {
    const ty = -hh + (i / teeth) * sh;
    const jag = hashSigned(s + i * 29.3 + 5) * Math.min(7, sw * 0.08);
    ctx.lineTo(-hw + jag, ty);
  }
  ctx.closePath();

  // Fill main luxury sticker card
  ctx.fillStyle = fillHex;
  ctx.fill();

  // Subtle gilded gold foil micro-border
  ctx.strokeStyle = hexToRgba(accentHex, 0.85);
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Silky diagonal specular foil sweep across sticker surface
  const swp = clamp01(finite(sweep01, 0));
  if (swp > 0.02 && swp < 0.98) {
    ctx.save();
    ctx.clip();
    const gx = -hw * 1.4 + swp * sw * 1.8;
    const grad = ctx.createLinearGradient(gx - 28, -hh, gx + 28, hh);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.5, 'rgba(255,248,220,0.48)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(-hw - 12, -hh - 6, sw + 24, sh + 12);
    ctx.restore();
  }

  ctx.restore();
}

// ============================================================================
// 3. Dry-Brush Flying-White Ribbon & Hand-Drawn Focus Circle (Mode 08)
// ============================================================================

export function drawDryBrushRibbon(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  widthPx: number,
  progress01: number,
  colorHex: string,
  seed: number
): void {
  const prog = quinticEaseOut(progress01);
  if (prog <= 0.01) return;

  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy) || 1;
  const nx = -dy / dist;
  const ny = dx / dist;
  const strands = 15;
  const halfW = Math.max(8, finite(widthPx, 96)) * 0.5;

  ctx.save();
  ctx.lineCap = 'round';
  for (let s = 0; s < strands; s++) {
    const frac = strands <= 1 ? 0 : (s / (strands - 1)) * 2 - 1;
    const lateral = frac * halfW + hashSigned(seed + s * 11.1) * (halfW * 0.18);
    const strandDelay = hashUnit(seed + s * 7.3) * 0.16;
    const localP = clamp01((prog - strandDelay) / (1 - strandDelay));
    if (localP <= 0.01) continue;

    // Authentic organic staggered bristle starts & feathery flying-white split tips!
    const edgeWeight = Math.max(0.15, 1 - Math.abs(frac) * 0.78);
    const startTrim = hashUnit(seed + s * 13.7) * 0.14 * (1 - edgeWeight * 0.5);
    const endTrim = (1 - hashUnit(seed + s * 17.3) * 0.22 * (1 - edgeWeight * 0.45)) * localP;
    if (endTrim <= startTrim + 0.03) continue;

    const thickness = Math.max(1.8, (halfW * 2 / strands) * (0.65 + hashUnit(seed + s * 19.7) * 1.15) * edgeWeight);
    const alpha = (0.24 + edgeWeight * 0.54) * (0.78 + hashUnit(seed + s * 23.3) * 0.22);

    const sx = x0 + dx * startTrim + nx * lateral;
    const sy = y0 + dy * startTrim + ny * lateral;
    const ex = x0 + dx * endTrim + nx * (lateral + hashSigned(seed + s * 41.3) * 10);
    const ey = y0 + dy * endTrim + ny * (lateral + hashSigned(seed + s * 43.7) * 10);
    const mx = (sx + ex) * 0.5 + nx * hashSigned(seed + s * 31.1) * 14;
    const my = (sy + ey) * 0.5 + ny * hashSigned(seed + s * 37.7) * 14;

    const g = ctx.createLinearGradient(sx, sy, ex, ey);
    g.addColorStop(0, hexToRgba(colorHex, alpha * 0.15));
    g.addColorStop(0.14, hexToRgba(colorHex, alpha));
    g.addColorStop(0.82, hexToRgba(colorHex, alpha * 0.92));
    g.addColorStop(1, hexToRgba(colorHex, 0));

    // Subtle flying-white bristle skips on outer strands for authentic dry-brush grain
    if (Math.abs(frac) > 0.52) {
      ctx.setLineDash([28 + hashUnit(seed + s * 5.9) * 34, 8 + hashUnit(seed + s * 9.1) * 14]);
    } else {
      ctx.setLineDash([]);
    }

    ctx.strokeStyle = g;
    ctx.lineWidth = thickness;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(mx, my, ex, ey);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.restore();
}

export function drawHandDrawnFocusCircle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  progress01: number,
  colorHex: string,
  seed: number
): void {
  const prog = quinticEaseOut(progress01);
  if (prog <= 0.01) return;

  const steps = 48;
  const maxStep = Math.max(3, Math.floor(steps * prog));
  const totalArc = Math.PI * 2.18;

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let pass = 0; pass < 2; pass++) {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= maxStep; i++) {
      const f = i / steps;
      const ang = -Math.PI * 0.72 + f * totalArc;
      const wobble = 1 + Math.sin(ang * 3 + seed + pass * 1.9) * 0.055 + Math.cos(ang * 2 - seed) * 0.025;
      pts.push([
        cx + Math.cos(ang) * rx * wobble * (1 + pass * 0.035),
        cy + Math.sin(ang) * ry * wobble * (1 - pass * 0.025),
      ]);
    }
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) {
      const midX = (pts[i][0] + pts[i + 1][0]) * 0.5;
      const midY = (pts[i][1] + pts[i + 1][1]) * 0.5;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], midX, midY);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0], last[1]);
    ctx.strokeStyle = pass === 0 ? hexToRgba(colorHex, 0.82) : 'rgba(255, 253, 245, 0.90)';
    ctx.lineWidth = pass === 0 ? 5.0 : 1.9;
    ctx.stroke();
  }
  ctx.restore();
}

// ============================================================================
// 4. Silky 3-Layer Continuous-Integral Neon Marquee Streams (Mode 04)
// ============================================================================

export function drawSilkyMarqueeStreams(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  texts: readonly string[],
  scrollAccumPx: number,
  accentHex: string,
  fontCss: string,
  chorusBoost: number
): void {
  const safeTexts = texts.length > 0 ? texts : ['AURUNE · KINETIC UNLEASHED'];
  const layers = [
    { yFrac: 0.20, dir: -1, speedMul: 0.72, scaleH: 0.22, alpha: 0.085 + chorusBoost * 0.05 },
    { yFrac: 0.50, dir: 1, speedMul: 1.05, scaleH: 0.30, alpha: 0.105 + chorusBoost * 0.065 },
    { yFrac: 0.80, dir: -1, speedMul: 0.86, scaleH: 0.21, alpha: 0.08 + chorusBoost * 0.045 },
  ];

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (let l = 0; l < layers.length; l++) {
    const cfg = layers[l];
    const fontPx = Math.max(42, Math.round(Math.min(w * 0.16, h * cfg.scaleH)));
    const phrase = `${safeTexts[l % safeTexts.length]}   ✦   ${safeTexts[(l + 1) % safeTexts.length]}   ✦   `;
    ctx.font = `900 ${fontPx}px ${fontCss}`;
    const spanW = Math.max(w * 0.9, ctx.measureText(phrase).width);
    const rawShift = (finite(scrollAccumPx, 0) * cfg.speedMul * cfg.dir) % spanW;
    const startX = rawShift > 0 ? rawShift - spanW : rawShift;
    const y = h * cfg.yFrac;

    ctx.strokeStyle = hexToRgba(l === 1 ? accentHex : '#9ae4ff', cfg.alpha);
    ctx.lineWidth = l === 1 ? 1.8 : 1.25;
    for (let x = startX; x < w + spanW; x += spanW) {
      ctx.strokeText(phrase, x, y);
    }
  }
  ctx.restore();
}

// ============================================================================
// 5. Long-Syllable Secondary Resonance Halo (> 460ms Sustained Vocal Bloom)
// ============================================================================

export function drawSustainedSyllableHalo(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  sustainAgeSec: number,
  accentHex: string,
  glowMul = 1.0
): void {
  const age = finite(sustainAgeSec, -1);
  if (age <= 0) return;

  const baseR = Math.max(18, finite(radius, 48));
  const glow = Math.max(0.2, Math.min(2.0, finite(glowMul, 1)));

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  // Dual softly expanding harmonic resonance rings
  for (let ring = 0; ring < 2; ring++) {
    const phase = (age * 0.85 + ring * 0.45) % 1;
    const r = baseR * (0.72 + quinticEaseOut(phase) * 1.15);
    const a = Math.sin(phase * Math.PI) * 0.46 * glow;
    if (a <= 0.02) continue;
    ctx.strokeStyle = ring === 0 ? hexToRgba(accentHex, a) : `rgba(255, 250, 232, ${(a * 0.85).toFixed(3)})`;
    ctx.lineWidth = ring === 0 ? 1.8 : 1.1;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Twin orbiting gold & silver silk arcs spiraling gracefully around the sustained glyph
  for (let arc = 0; arc < 2; arc++) {
    const dir = arc === 0 ? 1 : -1;
    const startA = age * 2.2 * dir + arc * Math.PI;
    const r = baseR * (0.86 + arc * 0.22 + Math.sin(age * 3.1 + arc) * 0.06);
    const alpha = Math.min(0.68, Math.min(1, age * 2.2) * 0.56 * glow);
    ctx.strokeStyle = arc === 0 ? hexToRgba(accentHex, alpha) : `rgba(240, 248, 255, ${alpha.toFixed(3)})`;
    ctx.lineWidth = 2.0;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(x, y, r, startA, startA + Math.PI * 0.65);
    ctx.stroke();

    // Bright starlight tip bead at arc head
    const tipA = startA + Math.PI * 0.65;
    const tx = x + Math.cos(tipA) * r;
    const ty = y + Math.sin(tipA) * r;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(tx, ty, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

// ============================================================================
// 6. Cinema Opening-Credits Interlude Showcase (Zero Dead Black Screen!)
// ============================================================================

export type InterludeShowcaseStyle =
  | 'maze'
  | 'zine'
  | 'orbital'
  | 'billboard'
  | 'gravity'
  | 'shutter'
  | 'vortex'
  | 'brush'
  | 'monolith'
  | 'prism';

export function drawUnleashedInterludeShowcase(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  title: string,
  artist: string,
  timeSec: number,
  accentHex: string,
  fontCss: string,
  styleKind: InterludeShowcaseStyle
): void {
  const cx = w * 0.5;
  const cy = h * 0.47;
  const safeTitle = (title || 'AURUNE').trim();
  const safeArtist = (artist || 'KINETIC UNLEASHED').trim();
  const minDim = Math.min(w, h);
  const titlePx = Math.max(28, Math.min(92, Math.round(minDim * 0.115)));

  ctx.save();
  // Giant breathing hollow watermark behind title
  ctx.save();
  ctx.translate(cx + Math.sin(timeSec * 0.35) * 18, cy);
  ctx.rotate(Math.sin(timeSec * 0.22) * 0.045);
  ctx.font = `900 ${Math.round(titlePx * 2.4)}px ${fontCss}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = hexToRgba(accentHex, 0.09);
  ctx.lineWidth = 1.6;
  ctx.strokeText(safeTitle.slice(0, 8), 0, 0, w * 1.05);
  ctx.restore();

  // Style-specific geometric centerpiece cruising smoothly during instrumental break
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = hexToRgba(accentHex, 0.26);
  ctx.lineWidth = 1.25;
  if (styleKind === 'orbital' || styleKind === 'prism' || styleKind === 'vortex') {
    const r = minDim * 0.28;
    ctx.rotate(timeSec * 0.25);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    const boxW = Math.min(w * 0.62, 560);
    const boxH = minDim * 0.26;
    ctx.rotate(Math.sin(timeSec * 0.28) * 0.03);
    ctx.strokeRect(-boxW * 0.5, -boxH * 0.5, boxW, boxH);
  }
  ctx.restore();

  // Crisp luminous track title + subtle artist credit
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${titlePx}px ${fontCss}`;
  ctx.fillStyle = 'rgba(255, 253, 248, 0.90)';
  ctx.fillText(safeTitle, cx, cy - 10, w * 0.80);

  ctx.font = `600 ${Math.max(13, Math.round(titlePx * 0.28))}px ${fontCss}`;
  ctx.fillStyle = hexToRgba(accentHex, 0.82);
  ctx.fillText(`✦  ${safeArtist}  ✦`, cx, cy + titlePx * 0.72, w * 0.76);
  ctx.restore();
}
