// SPDX-License-Identifier: GPL-3.0-only

import * as THREE from 'three';
import type { LyricLine } from '@meloharbor/shared';
import { splitGraphemes } from '../core/lyricTokenEngine';

export interface CharUvSpan {
  leftUv: number;
  rightUv: number;
  lineRow: 0 | 1;
}

export interface LyricSlotLayoutMetrics {
  charUvX: CharUvSpan[];
  rowCount: number;
  /** WebGL vUv.y [bottom, top] band for main row 0 */
  row1Band: [number, number];
  /** WebGL vUv.y [bottom, top] band for main row 1 ([0, 0] if single row) */
  row2Band: [number, number];
}

export function sampleLyricTextToParticles(
  text: string,
  posArr: Float32Array,
  scatterArr: Float32Array,
  seedArr: Float32Array,
  glyphUvArr: Float32Array,
  colArr: Float32Array,
  maxCount: number,
  accentHex: string,
  lyricSize: number,
  charIdxArr?: Float32Array,
  fontFamilyCss?: string
): number {
  const clean = (text || '').trim();
  seedArr.fill(-1);
  if (charIdxArr) charIdxArr.fill(0);
  if (!clean) return 0;

  const W = 1920;
  const H = 340;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return 0;

  // Responsive typographic sizing that scales genuinely up to cinema-large lyricSize (28..140px)
  let fontSize = Math.max(46, Math.min(168, Math.round(lyricSize * 1.48)));
  const lyricFont =
    fontFamilyCss || '"Segoe UI Variable Display", "SF Pro Display", "PingFang SC", "Microsoft YaHei UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${fontSize}px ${lyricFont}`;
  while (ctx.measureText(clean).width > W - 100 && fontSize > 38) {
    fontSize -= 2;
    ctx.font = `700 ${fontSize}px ${lyricFont}`;
  }

  // Measure per-grapheme horizontal pixel boundaries so every particle records its exact `aCharIndex`
  const graphemes = splitGraphemes(clean);
  const totalMeasuredW = Math.max(1, ctx.measureText(clean).width);
  const textLeftX = W / 2 - totalMeasuredW / 2;
  const charRightEdges: number[] = [];
  let prefix = '';
  for (let c = 0; c < graphemes.length; c++) {
    prefix += graphemes[c];
    charRightEdges.push(textLeftX + ctx.measureText(prefix).width);
  }

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(clean, W / 2, H / 2);

  const imgData = ctx.getImageData(0, 0, W, H).data;
  const pixels: number[] = [];
  let minX = W;
  let maxX = 0;
  let minY = H;
  let maxY = 0;
  for (let y = 0; y < H; y += 2) {
    for (let x = 0; x < W; x += 2) {
      if (imgData[(y * W + x) * 4 + 3] > 55) {
        pixels.push(x, y);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const totalPixels = pixels.length / 2;
  if (totalPixels === 0) return graphemes.length;

  const [ar, ag, ab] = parseHexToRgb(accentHex);
  const cr = ar / 255;
  const cg = ag / 255;
  const cb = ab / 255;

  const take = Math.min(maxCount, totalPixels);
  const step = totalPixels / take;
  const sizeRatio = Math.max(0.84, Math.min(1.42, lyricSize / 58));
  const worldW = 9.4 * sizeRatio;
  const worldH = (H / W) * worldW;
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);

  for (let i = 0; i < take; i++) {
    const pIdx = Math.min(totalPixels - 1, Math.floor(i * step)) * 2;
    const px = pixels[pIdx];
    const py = pixels[pIdx + 1];
    const u = px / W;
    const v = py / H;
    const gu = (px - minX) / spanX;
    const gv = 1 - (py - minY) / spanY; // 0 bottom .. 1 top

    const i3 = i * 3;
    const i2 = i * 2;
    posArr[i3] = (u - 0.5) * worldW + (Math.random() - 0.5) * 0.012;
    posArr[i3 + 1] = -(v - 0.5) * worldH + (Math.random() - 0.5) * 0.012;
    posArr[i3 + 2] = 0.65 + (Math.random() - 0.5) * 0.04;

    // 3D dispersion direction vector modulated dynamically by each shader dissolve style
    scatterArr[i3] = 0.25 + (Math.random() - 0.3) * 1.2;
    scatterArr[i3 + 1] = 0.35 + Math.random() * 1.1;
    scatterArr[i3 + 2] = (Math.random() - 0.35) * 1.45;

    seedArr[i] = Math.max(0.001, Math.min(0.999, gu * 0.62 + Math.random() * 0.38));
    glyphUvArr[i2] = gu;
    glyphUvArr[i2 + 1] = gv;

    if (charIdxArr && charRightEdges.length > 0) {
      // Binary search for exact grapheme index owning pixel X
      let lo = 0;
      let hi = charRightEdges.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (px <= charRightEdges[mid]) hi = mid;
        else lo = mid + 1;
      }
      charIdxArr[i] = lo;
    }

    // Luminous warm-ivory to champagne-gold horizontal gradient
    const mixAmt = Math.min(1, Math.max(0, (gu - 0.12) * 1.12));
    colArr[i3] = 1.0 * (1 - mixAmt * 0.36) + Math.min(1, cr + 0.14) * (mixAmt * 0.36);
    colArr[i3 + 1] = 0.99 * (1 - mixAmt * 0.36) + Math.min(1, cg + 0.14) * (mixAmt * 0.36);
    colArr[i3 + 2] = 0.96 * (1 - mixAmt * 0.36) + Math.min(1, cb + 0.12) * (mixAmt * 0.36);
  }
  return graphemes.length;
}

export interface LyricPlaneSlot {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  renderedKey: string;
  lineIndex: number;
  startMs: number;
  currentY: number;
  currentZ: number;
  currentScale: number;
  currentOpacity: number;
  springPos: number;
  springVel: number;
  springReady: boolean;
  layoutMetrics?: LyricSlotLayoutMetrics;
}

export function renderSpotlightBeamCanvas(canvas: HTMLCanvasElement, accentHex: string): void {
  const W = canvas.width;
  const H = canvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const [ar, ag, ab] = parseHexToRgb(accentHex);
  ctx.clearRect(0, 0, W, H);
  const grad = ctx.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, 0)`);
  grad.addColorStop(0.28, `rgba(${ar}, ${ag}, ${ab}, 0.72)`);
  grad.addColorStop(0.5, 'rgba(255, 252, 244, 0.96)');
  grad.addColorStop(0.72, `rgba(${ar}, ${ag}, ${ab}, 0.72)`);
  grad.addColorStop(1, `rgba(${ar}, ${ag}, ${ab}, 0)`);
  ctx.save();
  ctx.shadowColor = `rgba(${ar}, ${ag}, ${ab}, 0.9)`;
  ctx.shadowBlur = 16;
  ctx.fillStyle = grad;
  ctx.fillRect(W * 0.08, H * 0.5 - 2, W * 0.84, 4);
  ctx.restore();
}

export function parseHexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '#e6c37a').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return [230, 195, 122];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function renderAstrolabeDialCanvas(canvas: HTMLCanvasElement, accentHex: string): void {
  const S = canvas.width;
  const cx = S / 2;
  const cy = S / 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const [ar, ag, ab] = parseHexToRgb(accentHex);
  ctx.clearRect(0, 0, S, S);

  // Translucent obsidian horology bezel backing ring so fine ticks stay crisp over bright photos
  ctx.save();
  const bg = ctx.createRadialGradient(cx, cy, S * 0.28, cx, cy, S * 0.46);
  bg.addColorStop(0, 'rgba(8, 7, 6, 0.72)');
  bg.addColorStop(0.75, 'rgba(10, 9, 7, 0.58)');
  bg.addColorStop(1, 'rgba(6, 5, 4, 0)');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(cx, cy, S * 0.46, 0, Math.PI * 2);
  ctx.fill();

  // Outer & inner hairline compass circles
  ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.55)`;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(cx, cy, S * 0.435, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.28)`;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(cx, cy, S * 0.355, 0, Math.PI * 2);
  ctx.stroke();

  // Dashed astronomical azimuth ring
  ctx.save();
  ctx.setLineDash([8, 12]);
  ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.42)`;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(cx, cy, S * 0.395, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 120 precision vernier ticks + 60 minute ticks + 12 cardinal hour diamonds
  for (let i = 0; i < 120; i++) {
    const ang = (i / 120) * Math.PI * 2;
    const isHour = i % 10 === 0;
    const isMin = i % 2 === 0;
    const rOuter = S * 0.432;
    const rInner = isHour ? S * 0.368 : isMin ? S * 0.402 : S * 0.417;
    ctx.strokeStyle = isHour
      ? `rgba(255, 250, 236, 0.94)`
      : isMin
        ? `rgba(${ar}, ${ag}, ${ab}, 0.62)`
        : `rgba(${ar}, ${ag}, ${ab}, 0.26)`;
    ctx.lineWidth = isHour ? 3.2 : isMin ? 1.8 : 1.1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * rInner, cy + Math.sin(ang) * rInner);
    ctx.lineTo(cx + Math.cos(ang) * rOuter, cy + Math.sin(ang) * rOuter);
    ctx.stroke();

    if (isHour) {
      const rx = cx + Math.cos(ang) * (S * 0.342);
      const ry = cy + Math.sin(ang) * (S * 0.342);
      ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 0.92)`;
      ctx.beginPath();
      ctx.arc(rx, ry, i % 30 === 0 ? 5.5 : 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

export function renderAstrolabeGearCanvas(canvas: HTMLCanvasElement, accentHex: string): void {
  const S = canvas.width;
  const cx = S / 2;
  const cy = S / 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const [ar, ag, ab] = parseHexToRgb(accentHex);
  ctx.clearRect(0, 0, S, S);

  ctx.save();
  // Precision machined outer escapement ring with 72 golden gear teeth
  const rBase = S * 0.448;
  const rTip = S * 0.472;
  ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.52)`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < 72; i++) {
    const a0 = (i / 72) * Math.PI * 2;
    const a1 = ((i + 0.35) / 72) * Math.PI * 2;
    const a2 = ((i + 0.55) / 72) * Math.PI * 2;
    const a3 = ((i + 0.9) / 72) * Math.PI * 2;
    const pts: Array<[number, number]> = [
      [cx + Math.cos(a0) * rBase, cy + Math.sin(a0) * rBase],
      [cx + Math.cos(a1) * rTip, cy + Math.sin(a1) * rTip],
      [cx + Math.cos(a2) * rTip, cy + Math.sin(a2) * rTip],
      [cx + Math.cos(a3) * rBase, cy + Math.sin(a3) * rBase],
    ];
    if (i === 0) ctx.moveTo(pts[0][0], pts[0][1]);
    else ctx.lineTo(pts[0][0], pts[0][1]);
    ctx.lineTo(pts[1][0], pts[1][1]);
    ctx.lineTo(pts[2][0], pts[2][1]);
    ctx.lineTo(pts[3][0], pts[3][1]);
  }
  ctx.closePath();
  ctx.stroke();

  // Four subtle celestial orbital crescent arcs & star diamonds
  for (let q = 0; q < 4; q++) {
    const baseAng = q * (Math.PI / 2) + Math.PI / 4;
    ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.36)`;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(cx, cy, S * 0.486, baseAng - 0.32, baseAng + 0.32);
    ctx.stroke();

    const sx = cx + Math.cos(q * (Math.PI / 2)) * (S * 0.484);
    const sy = cy + Math.sin(q * (Math.PI / 2)) * (S * 0.484);
    ctx.fillStyle = '#fff9eb';
    ctx.shadowColor = `rgba(${ar}, ${ag}, ${ab}, 0.9)`;
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(sx, sy, 5.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function renderAstrolabePointerCanvas(canvas: HTMLCanvasElement, accentHex: string): void {
  const W = canvas.width;
  const H = canvas.height;
  const cy = H / 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const [ar, ag, ab] = parseHexToRgb(accentHex);
  ctx.clearRect(0, 0, W, H);

  ctx.save();
  const grad = ctx.createLinearGradient(16, cy, W - 28, cy);
  grad.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, 0.25)`);
  grad.addColorStop(0.28, `rgba(${ar}, ${ag}, ${ab}, 0.88)`);
  grad.addColorStop(0.82, '#fffbf0');
  grad.addColorStop(1, `rgba(${ar}, ${ag}, ${ab}, 0)`);

  ctx.shadowColor = `rgba(${ar}, ${ag}, ${ab}, 0.9)`;
  ctx.shadowBlur = 18;
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(20, cy - 3);
  ctx.lineTo(W - 44, cy - 1.4);
  ctx.lineTo(W - 14, cy);
  ctx.lineTo(W - 44, cy + 1.4);
  ctx.lineTo(20, cy + 3);
  ctx.closePath();
  ctx.fill();

  // Luminous sightline diamond bead near tip
  ctx.fillStyle = '#fffdf7';
  ctx.beginPath();
  ctx.moveTo(W - 64, cy);
  ctx.lineTo(W - 52, cy - 9);
  ctx.lineTo(W - 40, cy);
  ctx.lineTo(W - 52, cy + 9);
  ctx.closePath();
  ctx.fill();

  // Compass pivot jewel at dial edge
  ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.92)`;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(26, cy, 10, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#fffdf7';
  ctx.beginPath();
  ctx.arc(26, cy, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function renderEditorialFrameCanvas(canvas: HTMLCanvasElement, accentHex: string): void {
  const W = canvas.width;
  const H = canvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const [ar, ag, ab] = parseHexToRgb(accentHex);
  ctx.clearRect(0, 0, W, H);

  ctx.save();
  const padX = 110;
  const padY = 86;
  const arm = 54;
  ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.44)`;
  ctx.lineWidth = 2;

  // 4 Swiss-editorial corner registration brackets
  const corners: Array<[number, number, number, number]> = [
    [padX, padY, 1, 1],
    [W - padX, padY, -1, 1],
    [padX, H - padY, 1, -1],
    [W - padX, H - padY, -1, -1],
  ];
  for (const [x, y, sx, sy] of corners) {
    ctx.beginPath();
    ctx.moveTo(x + sx * arm, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + sy * arm);
    ctx.stroke();
  }

  // Subtle horizontal golden rule wisps left & right of center
  const leftGrad = ctx.createLinearGradient(padX, 0, padX + 260, 0);
  leftGrad.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, 0.35)`);
  leftGrad.addColorStop(1, `rgba(${ar}, ${ag}, ${ab}, 0)`);
  ctx.strokeStyle = leftGrad;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(padX, H / 2);
  ctx.lineTo(padX + 260, H / 2);
  ctx.stroke();

  const rightGrad = ctx.createLinearGradient(W - padX, 0, W - padX - 260, 0);
  rightGrad.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, 0.35)`);
  rightGrad.addColorStop(1, `rgba(${ar}, ${ag}, ${ab}, 0)`);
  ctx.strokeStyle = rightGrad;
  ctx.beginPath();
  ctx.moveTo(W - padX, H / 2);
  ctx.lineTo(W - padX - 260, H / 2);
  ctx.stroke();

  // Minimal editorial coordinate watermark neatly tucked inside upper safe margin (never clipped by bottom PlayerBar!)
  ctx.font = '500 18px "Segoe UI Variable Display", monospace';
  ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 0.48)`;
  ctx.textAlign = 'left';
  ctx.fillText('AURUNE // TYPOGRAPHY PV', padX + 18, padY + 28);
  ctx.textAlign = 'right';
  ctx.fillText('EDITION 3D · SOUNDSTAGE', W - padX - 18, padY + 28);
  ctx.restore();
}

export function splitEditorialPoeticLine(text: string): [string, string] {
  const clean = text.trim();
  if (clean.length <= 13) return [clean, ''];
  // Prefer natural double-space / punctuation pause near center
  const mid = Math.floor(clean.length / 2);
  let bestSplit = -1;
  let bestDist = 999;
  for (let i = 3; i < clean.length - 3; i++) {
    const ch = clean[i];
    if (' ,，、。！？!?·—'.includes(ch)) {
      const d = Math.abs(i - mid);
      if (d < bestDist) {
        bestDist = d;
        bestSplit = i;
      }
    }
  }
  if (bestSplit > 0 && bestDist <= Math.ceil(clean.length * 0.3)) {
    const a = clean.slice(0, bestSplit).trim();
    const b = clean.slice(bestSplit + 1).trim();
    if (a && b) return [a, b];
  }
  return [clean, ''];
}

export function drawEditorialPvCanvas(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  params: {
    text: string;
    translation: string;
    eyebrow: string;
    lyricSize: number;
    accentHex: string;
    fontFamilyCss?: string;
  }
): void {
  const W = canvas.width;
  const H = canvas.height;
  const [ar, ag, ab] = parseHexToRgb(params.accentHex);
  ctx.clearRect(0, 0, W, H);
  if (!params.text) return;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Top spaced editorial eyebrow (track title & line counter)
  if (params.eyebrow) {
    ctx.font = '500 24px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
    ctx.fillStyle = `rgba(${Math.min(255, ar + 30)}, ${Math.min(255, ag + 30)}, ${Math.min(255, ab + 30)}, 0.84)`;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 2;
    ctx.fillText(params.eyebrow, W / 2, H * 0.17);
    ctx.shadowOffsetY = 0;
  }

  const [partA, partB] = splitEditorialPoeticLine(params.text);
  const hasTwoLines = Boolean(partB);
  const fontFamily =
    params.fontFamilyCss || '"STZhongsong", "Songti SC", "Georgia", "Segoe UI Variable Display", "Microsoft YaHei UI", serif';
  let fontPx = Math.max(58, Math.min(176, Math.round(params.lyricSize * (hasTwoLines ? 1.48 : 1.66))));
  ctx.font = `700 ${fontPx}px ${fontFamily}`;
  const longest = partA.length >= partB.length ? partA : partB;
  while (ctx.measureText(longest).width > W - 140 && fontPx > 44) {
    fontPx -= 3;
    ctx.font = `700 ${fontPx}px ${fontFamily}`;
  }

  const drawCalligraphy = (lineStr: string, yPos: number, goldenEmph: boolean) => {
    // Grounded soft black drop shadow underneath for crisp contrast over bright backgrounds
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.88)';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 5;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fillText(lineStr, W / 2, yPos);
    ctx.restore();

    // Soft bloom pass
    ctx.save();
    ctx.shadowColor = `rgba(${ar}, ${ag}, ${ab}, ${goldenEmph ? 0.88 : 0.65})`;
    ctx.shadowBlur = 46;
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 0.9)`;
    ctx.fillText(lineStr, W / 2, yPos);
    ctx.restore();

    // Luminous crisp foreground pass with black contour shadow
    ctx.save();
    const grad = ctx.createLinearGradient(W * 0.22, 0, W * 0.78, 0);
    if (goldenEmph) {
      grad.addColorStop(0, `rgb(${Math.min(255, ar + 54)}, ${Math.min(255, ag + 52)}, ${Math.min(255, ab + 44)})`);
      grad.addColorStop(0.5, '#fffdf7');
      grad.addColorStop(1, `rgb(${ar}, ${ag}, ${ab})`);
    } else {
      grad.addColorStop(0, '#fffdf8');
      grad.addColorStop(0.6, '#ffffff');
      grad.addColorStop(1, `rgb(${Math.min(255, ar + 45)}, ${Math.min(255, ag + 45)}, ${Math.min(255, ab + 40)})`);
    }
    ctx.shadowColor = 'rgba(0, 0, 0, 0.82)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = grad;
    ctx.fillText(lineStr, W / 2, yPos);
    ctx.restore();
  };

  const hasTrans = Boolean(params.translation && params.translation.trim());
  if (hasTwoLines) {
    drawCalligraphy(partA, hasTrans ? H * 0.34 : H * 0.40, false);
    drawCalligraphy(partB, hasTrans ? H * 0.52 : H * 0.60, true);
  } else {
    drawCalligraphy(partA, hasTrans ? H * 0.40 : H * 0.48, false);
  }

  // Translation sits directly beneath the original lyric as ONE unified bilingual unit, ABOVE the golden divider
  if (hasTrans && params.translation) {
    let transPx = 36;
    ctx.font = `500 ${transPx}px ${fontFamily}`;
    while (ctx.measureText(params.translation).width > W - 180 && transPx > 24) {
      transPx -= 2;
      ctx.font = `500 ${transPx}px ${fontFamily}`;
    }
    const transY = hasTwoLines ? H * 0.64 : H * 0.56;
    ctx.save();
    ctx.fillStyle = `rgba(${Math.min(255, ar + 64)}, ${Math.min(255, ag + 62)}, ${Math.min(255, ab + 54)}, 0.94)`;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.88)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    ctx.fillText(params.translation, W / 2, transY);
    ctx.restore();
  }

  // Refined luminous golden signature divider + center diamond (cleanly beneath the unified bilingual pair)
  const ruleY = hasTrans ? (hasTwoLines ? H * 0.77 : H * 0.70) : hasTwoLines ? H * 0.74 : H * 0.66;
  const ruleW = Math.min(620, Math.max(240, ctx.measureText(longest).width * 0.52));
  const rGrad = ctx.createLinearGradient(W / 2 - ruleW / 2, 0, W / 2 + ruleW / 2, 0);
  rGrad.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, 0)`);
  rGrad.addColorStop(0.42, `rgba(${ar}, ${ag}, ${ab}, 0.72)`);
  rGrad.addColorStop(0.5, '#fffdf7');
  rGrad.addColorStop(0.58, `rgba(${ar}, ${ag}, ${ab}, 0.72)`);
  rGrad.addColorStop(1, `rgba(${ar}, ${ag}, ${ab}, 0)`);
  ctx.fillStyle = rGrad;
  ctx.fillRect(W / 2 - ruleW / 2, ruleY, ruleW, 2.2);

  ctx.fillStyle = '#fffdf7';
  ctx.beginPath();
  ctx.moveTo(W / 2, ruleY - 6);
  ctx.lineTo(W / 2 + 6, ruleY + 1);
  ctx.lineTo(W / 2, ruleY + 8);
  ctx.lineTo(W / 2 - 6, ruleY + 1);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

export function renderFullBleedDiscCoverCanvas(
  canvas: HTMLCanvasElement,
  title: string,
  artist: string,
  accentHex: string,
  img?: HTMLImageElement | null
): void {
  const S = canvas.width;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const [ar, ag, ab] = parseHexToRgb(accentHex);
  ctx.clearRect(0, 0, S, S);

  if (img && img.naturalWidth > 0) {
    const scale = Math.max(S / img.naturalWidth, S / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.drawImage(img, (S - dw) / 2, (S - dh) / 2, dw, dh);

    // Subtle analog paper-label sheen so rotation is even more tactile and luxurious
    const sheen = ctx.createLinearGradient(0, 0, S, S);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.10)');
    sheen.addColorStop(0.45, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(1, 'rgba(0, 0, 0, 0.22)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, S, S);
  } else {
    const bg = ctx.createRadialGradient(S * 0.42, S * 0.36, 12, S * 0.5, S * 0.5, S * 0.62);
    bg.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, 0.48)`);
    bg.addColorStop(0.55, '#19150f');
    bg.addColorStop(1, '#080706');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, S, S);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff9eb';
    ctx.font = '600 132px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
    ctx.fillText((title || '音').slice(0, 1), S / 2, S * 0.45);
    ctx.font = '500 28px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
    ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 0.85)`;
    ctx.fillText((artist || 'Aurune').slice(0, 16), S / 2, S * 0.72);
  }
}

export function renderAlbumSleeveCanvas(
  canvas: HTMLCanvasElement,
  title: string,
  artist: string,
  accentHex: string,
  img?: HTMLImageElement | null
): void {
  const S = canvas.width;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const [ar, ag, ab] = parseHexToRgb(accentHex);
  ctx.clearRect(0, 0, S, S);

  ctx.save();
  const inset = 8;
  const rad = 46;
  ctx.beginPath();
  ctx.roundRect(inset, inset, S - inset * 2, S - inset * 2, rad);
  ctx.clip();

  if (img && img.naturalWidth > 0) {
    const scale = Math.max((S - inset * 2) / img.naturalWidth, (S - inset * 2) / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.drawImage(img, (S - dw) / 2, (S - dh) / 2, dw, dh);

    const sheen = ctx.createLinearGradient(0, 0, S, S);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
    sheen.addColorStop(0.35, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(1, 'rgba(0, 0, 0, 0.24)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, S, S);
  } else {
    // Luxury Black-Gold Obsidian Album Sleeve Fallback
    const bg = ctx.createLinearGradient(0, 0, S, S);
    bg.addColorStop(0, '#1a1712');
    bg.addColorStop(0.55, '#0e0c09');
    bg.addColorStop(1, '#040404');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, S, S);

    const g1 = ctx.createRadialGradient(S * 0.34, S * 0.32, 10, S * 0.34, S * 0.32, S * 0.54);
    g1.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, 0.24)`);
    g1.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, S, S);

    ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.24)`;
    ctx.lineWidth = 2;
    for (let r = 80; r <= 230; r += 48) {
      ctx.beginPath();
      ctx.arc(S / 2, S * 0.44, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = `rgb(${Math.min(255, ar + 26)}, ${Math.min(255, ag + 26)}, ${Math.min(255, ab + 24)})`;
    ctx.shadowColor = `rgba(${ar}, ${ag}, ${ab}, 0.48)`;
    ctx.shadowBlur = 24;
    ctx.font = '500 118px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
    ctx.fillText((title || '音').slice(0, 1), S / 2, S * 0.44);

    ctx.shadowBlur = 10;
    ctx.font = '600 34px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
    ctx.fillStyle = '#faf6ee';
    ctx.fillText(title.slice(0, 14), S / 2, S * 0.78);

    ctx.font = '400 22px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
    ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 0.78)`;
    ctx.fillText((artist || 'Aurune').slice(0, 20), S / 2, S * 0.86);
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.52)`;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.roundRect(inset, inset, S - inset * 2, S - inset * 2, rad);
  ctx.stroke();
  ctx.restore();
}

export function drawLyricSlotCanvas(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  params: {
    line: LyricLine | null;
    fallbackTitle: string;
    fallbackSub: string;
    isActive: boolean;
    isHovered: boolean;
    effectiveMs: number;
    lyricSize: number;
    showTranslation: boolean;
    showRomaji: boolean;
    accentHex: string;
    fontFamilyCss?: string;
    continuousMode?: boolean;
    /** Exact fraction (0.32..0.94) of canvas width visible inside the camera frustum / non-vinyl safe corridor */
    maxTextRatio?: number;
  }
): LyricSlotLayoutMetrics {
  const emptyMetrics: LyricSlotLayoutMetrics = {
    charUvX: [],
    rowCount: 0,
    row1Band: [0, 1],
    row2Band: [0, 0],
  };
  const W = canvas.width;
  const H = canvas.height;
  const [ar, ag, ab] = parseHexToRgb(params.accentHex);
  ctx.clearRect(0, 0, W, H);

  const mainText = params.line ? params.line.text : params.fallbackTitle;
  const subText = params.line
    ? params.showTranslation && params.line.translation
      ? params.line.translation
      : ''
    : params.fallbackSub;
  const romaText = params.line && params.showRomaji && params.line.romaji ? params.line.romaji : '';

  if (!mainText) return emptyMetrics;

  // Compute exact safe horizontal pixel budget so NO lyric EVER clips off screen or collides with 3D Vinyl/Astrolabe!
  const safeRatio = Math.max(0.24, Math.min(0.94, params.maxTextRatio ?? 0.92));
  const maxMainPx = Math.max(280, Math.round(W * safeRatio));
  const maxSubPx = Math.max(260, maxMainPx - 20);

  const splitBalancedTwoLines = (text: string): [string, string] => {
    const clean = text.trim();
    const mid = Math.floor(clean.length / 2);
    // Prefer splitting at a natural space or punctuation near the middle
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 2; i < clean.length - 2; i++) {
      const ch = clean[i];
      if (ch === ' ' || ch === '，' || ch === ',' || ch === '、' || ch === '·' || ch === '—') {
        const d = Math.abs(i - mid);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
    }
    if (bestIdx > 0 && bestDist <= Math.max(6, clean.length * 0.34)) {
      const sep = clean[bestIdx];
      const left = (sep === ' ' ? clean.slice(0, bestIdx) : clean.slice(0, bestIdx + 1)).trim();
      const right = clean.slice(bestIdx + 1).trim();
      if (left && right) return [left, right];
    }
    return [clean.slice(0, mid).trim(), clean.slice(mid).trim()];
  };

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // In continuousMode, ALL visible lines render once at full crisp resolution so GPU scale/opacity/color
  // transitions glide at 60-144Hz with ZERO mid-flight font-size jump or texture redraw hitch!
  const useFullStyle = Boolean(params.continuousMode) || params.isActive;
  // Cap max font size cleanly when translation/romaji is present so original + translation NEVER overlap!
  const activePx = subText
    ? romaText
      ? Math.max(36, Math.min(104, Math.round(params.lyricSize * 1.18)))
      : Math.max(38, Math.min(118, Math.round(params.lyricSize * 1.28)))
    : Math.max(40, Math.min(180, Math.round(params.lyricSize * 1.46)));
  const inactivePx = Math.round(activePx * 0.72);
  let fontSize = useFullStyle ? activePx : inactivePx;
  const lyricFont =
    params.fontFamilyCss || '"Segoe UI Variable Display", "SF Pro Display", "PingFang SC", "Microsoft YaHei UI", sans-serif';
  const setMainFont = (px: number) => {
    ctx.font = `${useFullStyle ? '600' : '400'} ${px}px ${lyricFont}`;
  };
  setMainFont(fontSize);

  // Smoothly auto-fit font size down to a comfortable single-line floor before wrapping ultra-long lines
  const minSingleLinePx = Math.max(26, Math.round(activePx * 0.42));
  while (ctx.measureText(mainText).width > maxMainPx && fontSize > minSingleLinePx) {
    fontSize -= 2;
    setMainFont(fontSize);
  }

  // If a very long sentence still exceeds safe width at minSingleLinePx, wrap cleanly onto 2 balanced lines!
  let mainLines: string[] = [mainText];
  if (ctx.measureText(mainText).width > maxMainPx && mainText.length >= 10) {
    const [l1, l2] = splitBalancedTwoLines(mainText);
    mainLines = [l1, l2];
    fontSize = Math.min(
      Math.max(fontSize, Math.round(activePx * 0.58)),
      subText ? Math.round(activePx * 0.68) : Math.round(activePx * 0.76)
    );
    setMainFont(fontSize);
    while (
      Math.max(ctx.measureText(l1).width, ctx.measureText(l2).width) > maxMainPx &&
      fontSize > 20
    ) {
      fontSize -= 2;
      setMainFont(fontSize);
    }
  } else {
    while (ctx.measureText(mainText).width > maxMainPx && fontSize > 18) {
      fontSize -= 2;
      setMainFont(fontSize);
    }
  }

  let subPx = subText
    ? useFullStyle
      ? Math.max(24, Math.min(46, Math.round(fontSize * 0.44)))
      : Math.max(20, Math.min(36, Math.round(fontSize * 0.40)))
    : 0;
  if (subText) {
    ctx.font = `${useFullStyle ? '500' : '400'} ${subPx}px ${lyricFont}`;
    while (ctx.measureText(subText).width > maxSubPx && subPx > 16) {
      subPx -= 2;
      ctx.font = `${useFullStyle ? '500' : '400'} ${subPx}px ${lyricFont}`;
    }
  }
  let romaPx = romaText ? Math.max(20, Math.min(40, Math.round(fontSize * 0.32))) : 0;
  if (romaText) {
    ctx.font = `400 ${romaPx}px ${lyricFont}`;
    while (ctx.measureText(romaText).width > maxSubPx && romaPx > 14) {
      romaPx -= 2;
      ctx.font = `400 ${romaPx}px ${lyricFont}`;
    }
  }
  const lineGap = mainLines.length > 1 ? Math.round(fontSize * 0.22) : 0;
  const mainBlockH = fontSize * mainLines.length + lineGap * (mainLines.length - 1);
  const gapMainSub = subText ? Math.max(14, Math.round(fontSize * 0.22)) : 0;
  const gapRomaMain = romaText ? Math.max(10, Math.round(fontSize * 0.16)) : 0;
  const totalBlockH =
    mainBlockH +
    (subText ? gapMainSub + subPx : 0) +
    (romaText ? gapRomaMain + romaPx : 0);
  const blockTopY = Math.max(14, (H - totalBlockH) / 2);
  const firstMainCenterY = blockTopY + (romaText ? romaPx + gapRomaMain : 0) + fontSize * 0.5;
  const mainLineYs = mainLines.map((_, idx) => firstMainCenterY + idx * (fontSize + lineGap));
  const mainBottomY = mainLineYs[mainLineYs.length - 1] + fontSize * 0.5;

  if (romaText) {
    ctx.font = `400 ${romaPx}px ${lyricFont}`;
    ctx.fillStyle = useFullStyle ? `rgba(${ar}, ${ag}, ${ab}, 0.85)` : 'rgba(218, 212, 200, 0.46)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.90)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    ctx.fillText(romaText, W / 2, blockTopY + romaPx * 0.5, maxSubPx);
    ctx.shadowOffsetY = 0;
  }

  setMainFont(fontSize);

  // Measure normalized horizontal UV bounds `charUvX[]` for zero-redraw 120fps GPU karaoke sweep!
  const charUvX: CharUvSpan[] = [];
  for (let rowIdx = 0; rowIdx < mainLines.length; rowIdx++) {
    const rowStr = mainLines[rowIdx];
    const rowGraphemes = splitGraphemes(rowStr);
    const rawW = Math.max(1, ctx.measureText(rowStr).width);
    const renderedW = Math.min(rawW, maxMainPx);
    const scaleX = renderedW / rawW;
    const leftEdgePx = W / 2 - renderedW / 2;
    let prefix = '';
    let prevRightPx = leftEdgePx;
    for (let g = 0; g < rowGraphemes.length; g++) {
      prefix += rowGraphemes[g];
      const nextRightPx = leftEdgePx + ctx.measureText(prefix).width * scaleX;
      charUvX.push({
        leftUv: Math.max(0, Math.min(1, prevRightPx / W)),
        rightUv: Math.max(0, Math.min(1, nextRightPx / W)),
        lineRow: rowIdx === 0 ? 0 : 1,
      });
      prevRightPx = nextRightPx;
    }
  }
  const halfBandPx = fontSize * 0.62;
  const toUvBand = (centerY: number): [number, number] => {
    const topPx = Math.max(0, centerY - halfBandPx);
    const botPx = Math.min(H, centerY + halfBandPx);
    // WebGL vUv.y = 1 at top (y=0), 0 at bottom (y=H)
    return [Math.max(0, 1 - botPx / H), Math.min(1, 1 - topPx / H)];
  };
  const row1Band: [number, number] = toUvBand(mainLineYs[0]);
  const row2Band: [number, number] = mainLines.length > 1 ? toUvBand(mainLineYs[1]) : [0, 0];

  const drawMainLines = () => {
    for (let i = 0; i < mainLines.length; i++) {
      ctx.fillText(mainLines[i], W / 2, mainLineYs[i], maxMainPx);
    }
  };

  if (useFullStyle) {
    const drawActiveText = () => {
      const grad = ctx.createLinearGradient(W * 0.2, 0, W * 0.8, 0);
      grad.addColorStop(0, '#fffbf2');
      grad.addColorStop(0.5, '#ffffff');
      grad.addColorStop(1, `rgb(${Math.min(255, ar + 36)}, ${Math.min(255, ag + 36)}, ${Math.min(255, ab + 36)})`);
      ctx.fillStyle = grad;
      drawMainLines();
    };

    // Pass 0: Grounded subtle black drop shadow underneath so lyrics remain legible on bright custom photos
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.86)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 5;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
    drawMainLines();
    ctx.restore();

    // Pass 1: Wide ethereal golden bloom halo
    ctx.save();
    ctx.shadowColor = params.isHovered
      ? `rgba(${ar}, ${ag}, ${ab}, 0.95)`
      : `rgba(${ar}, ${ag}, ${ab}, 0.72)`;
    ctx.shadowBlur = 42;
    ctx.globalAlpha = 0.68;
    ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 0.85)`;
    drawMainLines();
    ctx.restore();

    // Pass 2: Tight bright ivory-white core luminescence
    ctx.save();
    ctx.shadowColor = 'rgba(255, 250, 236, 0.76)';
    ctx.shadowBlur = 16;
    drawActiveText();
    ctx.restore();

    // Pass 3: Razor-crisp foreground readability with subtle black contour shadow over any background
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.82)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    drawActiveText();
    ctx.restore();
  } else {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = params.isHovered
      ? `rgba(${Math.min(255, ar + 45)}, ${Math.min(255, ag + 45)}, ${Math.min(255, ab + 45)}, 0.96)`
      : 'rgba(242, 236, 224, 0.68)';
    drawMainLines();
    ctx.restore();
  }

  let subBottomY = mainBottomY + fontSize * 0.04;
  if (subText) {
    ctx.font = `${useFullStyle ? '500' : '400'} ${subPx}px ${lyricFont}`;
    const subY = Math.min(H - subPx * 0.65 - 10, mainBottomY + gapMainSub + subPx * 0.5);
    subBottomY = subY + subPx * 0.52;

    if (useFullStyle) {
      // Unified golden-ivory bloom + crisp black drop shadow for high-contrast bilingual readability
      ctx.save();
      ctx.shadowColor = `rgba(${ar}, ${ag}, ${ab}, 0.52)`;
      ctx.shadowBlur = 22;
      ctx.fillStyle = `rgba(${Math.min(255, ar + 64)}, ${Math.min(255, ag + 60)}, ${Math.min(255, ab + 50)}, 0.92)`;
      ctx.fillText(subText, W / 2, subY, maxSubPx);
      ctx.restore();

      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.88)';
      ctx.shadowBlur = 11;
      ctx.shadowOffsetY = 3;
      ctx.fillStyle = `rgba(${Math.min(255, ar + 74)}, ${Math.min(255, ag + 70)}, ${Math.min(255, ab + 60)}, 0.95)`;
      ctx.fillText(subText, W / 2, subY, maxSubPx);
      ctx.restore();
    } else {
      ctx.save();
      ctx.fillStyle = 'rgba(224, 218, 206, 0.62)';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.86)';
      ctx.shadowBlur = 11;
      ctx.shadowOffsetY = 2;
      ctx.fillText(subText, W / 2, subY, maxSubPx);
      ctx.restore();
    }
  }

  // Only bake underline in non-continuous legacy slots (continuousMode uses dedicated GPU beam mesh!)
  if (useFullStyle && !params.continuousMode && params.isActive) {
    const lineW = Math.min(W * 0.42, Math.max(170, ctx.measureText(mainText).width * 0.42));
    const barY = Math.min(H - 12, subBottomY + 14);
    const barGrad = ctx.createLinearGradient(W / 2 - lineW / 2, 0, W / 2 + lineW / 2, 0);
    barGrad.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, 0)`);
    barGrad.addColorStop(0.35, `rgba(${ar}, ${ag}, ${ab}, 0.75)`);
    barGrad.addColorStop(0.5, 'rgba(255, 252, 244, 0.96)');
    barGrad.addColorStop(0.65, `rgba(${ar}, ${ag}, ${ab}, 0.75)`);
    barGrad.addColorStop(1, `rgba(${ar}, ${ag}, ${ab}, 0)`);
    ctx.save();
    ctx.shadowColor = `rgba(${ar}, ${ag}, ${ab}, 0.9)`;
    ctx.shadowBlur = 18;
    ctx.fillStyle = barGrad;
    ctx.fillRect(W / 2 - lineW / 2, barY, lineW, 2.8);
    ctx.restore();
  }

  ctx.restore();
  return {
    charUvX,
    rowCount: mainLines.length,
    row1Band,
    row2Band,
  };
}

