import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type {
  LyricLine,
  QualityTier,
  SpatialInteractionMode,
  StartidePreset,
} from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';

export const SPATIAL_PRESET_CATALOG: Array<{
  id: StartidePreset;
  name: string;
  sub: string;
}> = [
  { id: 'nebula_vortex', name: '星云漩涡', sub: '四臂螺旋星海' },
  { id: 'quantum_sphere', name: '量子球体', sub: '脉冲谐振球壳' },
  { id: 'dna_helix', name: '双螺旋星链', sub: '3D 量子生命螺旋' },
  { id: 'aurora_ribbon', name: '极光丝带', sub: '极地流动光幕' },
  { id: 'blackhole_accretion', name: '黑洞吸积盘', sub: '视界光环与喷流' },
  { id: 'star_waterfall', name: '星瀑流星雨', sub: '银河纵深光瀑' },
  { id: 'cyber_cube', name: '超立方矩阵', sub: '全息晶格点阵' },
  { id: 'tidal_ring', name: '星环轨道', sub: '多层行星尘环' },
  { id: 'sound_contour', name: '声波地形', sub: 'FFT 发光波浪海' },
  { id: 'cover_particles', name: '封面浮雕', sub: '专辑封面 3D 微粒' },
];

interface SpatialParticleUniverseProps {
  preset: StartidePreset;
  active: boolean;
  showLyricsIn3D: boolean;
  interactionMode: SpatialInteractionMode;
  transparentBg?: boolean; // true when overlaid on user's custom photo/video!
  motion: number;
  qualityTier: QualityTier;
  coverImageUrl: string;
}

const PARTICLE_VERT = `
attribute float aSize;
attribute float aPhase;
attribute vec3 aColor;
uniform float uTime;
uniform float uPixelRatio;
uniform float uBass;
uniform vec3 uShockOrigin;
uniform float uShockRadius;
uniform float uShockStrength;
varying vec3 vColor;
varying float vAlpha;
varying float vGlow;

void main() {
  vec3 pos = position;

  float sDist = distance(pos, uShockOrigin);
  float sWave = exp(-pow(abs(sDist - uShockRadius) * 1.05, 2.0)) * uShockStrength;
  if (sWave > 0.001 && sDist > 0.001) {
    pos += normalize(pos - uShockOrigin) * sWave * 0.72;
  }

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float depthScale = 300.0 / max(1.6, -mvPosition.z);
  float twinkle = 0.86 + 0.14 * sin(uTime * 0.65 + aPhase);
  float size = aSize * (1.0 + uBass * 0.16 + sWave * 0.85) * twinkle;

  gl_PointSize = clamp(size * depthScale * uPixelRatio, 1.4, 48.0);
  gl_Position = projectionMatrix * mvPosition;

  vColor = mix(aColor, vec3(1.0, 1.0, 1.0), clamp(sWave * 0.82, 0.0, 0.92));
  vAlpha = clamp((0.44 + 0.56 * twinkle) * smoothstep(52.0, 6.0, -mvPosition.z), 0.1, 0.96);
  vGlow = clamp(sWave, 0.0, 1.0);
}
`;

const PARTICLE_FRAG = `
varying vec3 vColor;
varying float vAlpha;
varying float vGlow;

void main() {
  vec2 uv = gl_PointCoord - vec2(0.5);
  float d = length(uv);
  if (d > 0.5) discard;

  float core = smoothstep(0.5, 0.04, d);
  float hot = pow(smoothstep(0.30, 0.0, d), 2.3);
  vec3 col = vColor * (0.86 + vGlow * 0.62) + vec3(1.0, 1.0, 1.0) * hot * 0.78;
  float alpha = pow(core, 1.65) * vAlpha;
  gl_FragColor = vec4(col, alpha);
}
`;

interface LyricPlaneSlot {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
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
}

/**
 * Generates a rich procedural luminous album sleeve canvas when a track has no embedded picture yet,
 * OR renders the user's real album cover photo onto a rounded luminous sleeve card.
 */
function renderAlbumSleeveCanvas(
  canvas: HTMLCanvasElement,
  title: string,
  artist: string,
  img?: HTMLImageElement | null
): void {
  const S = canvas.width;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, S, S);

  ctx.save();
  // Rounded album sleeve clip
  const rad = 42;
  ctx.beginPath();
  ctx.roundRect(14, 14, S - 28, S - 28, rad);
  ctx.clip();

  if (img && img.naturalWidth > 0) {
    // Aspect-fill real album cover
    const scale = Math.max((S - 28) / img.naturalWidth, (S - 28) / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.drawImage(img, (S - dw) / 2, (S - dh) / 2, dw, dh);

    // Subtle glass sheen
    const sheen = ctx.createLinearGradient(0, 0, S, S);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
    sheen.addColorStop(0.35, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(1, 'rgba(0, 0, 0, 0.28)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, S, S);
  } else {
    // Minimalist Obsidian & Brushed Titanium Album Sleeve (neutral Apple Dark aesthetic)
    const bg = ctx.createLinearGradient(0, 0, S, S);
    bg.addColorStop(0, '#1c1c1e');
    bg.addColorStop(0.55, '#111113');
    bg.addColorStop(1, '#050506');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, S, S);

    // Subtle silver-pearl radial luminescence
    const g1 = ctx.createRadialGradient(S * 0.34, S * 0.32, 10, S * 0.34, S * 0.32, S * 0.52);
    g1.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
    g1.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, S, S);

    const g2 = ctx.createRadialGradient(S * 0.72, S * 0.7, 10, S * 0.72, S * 0.7, S * 0.44);
    g2.addColorStop(0, 'rgba(210, 210, 220, 0.09)');
    g2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, S, S);

    // Concentric subtle acoustic rings
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1.8;
    for (let r = 80; r <= 230; r += 48) {
      ctx.beginPath();
      ctx.arc(S / 2, S * 0.44, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Center typographic emblem + song title & artist
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(255, 255, 255, 0.28)';
    ctx.shadowBlur = 22;
    ctx.font = '500 118px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
    ctx.fillText((title || '音').slice(0, 1), S / 2, S * 0.44);

    ctx.shadowBlur = 10;
    ctx.font = '600 34px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
    ctx.fillStyle = '#f5f5f7';
    ctx.fillText(title.slice(0, 14), S / 2, S * 0.78);

    ctx.font = '400 22px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
    ctx.fillStyle = 'rgba(235, 235, 245, 0.62)';
    ctx.fillText((artist || 'MeloHarbor').slice(0, 20), S / 2, S * 0.86);
  }
  ctx.restore();

  // Crisp Apple hairline glass rim
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(14, 14, S - 28, S - 28, rad);
  ctx.stroke();
  ctx.restore();
}

function drawLyricSlotCanvas(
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
  }
): void {
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const mainText = params.line ? params.line.text : params.fallbackTitle;
  const subText = params.line
    ? params.showTranslation && params.line.translation
      ? params.line.translation
      : ''
    : params.fallbackSub;
  const romaText = params.line && params.showRomaji && params.line.romaji ? params.line.romaji : '';

  if (!mainText) return;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const basePx = Math.max(46, Math.min(96, Math.round(params.lyricSize * 1.48)));
  let fontSize = params.isActive ? basePx : Math.round(basePx * 0.72);
  ctx.font = `${params.isActive ? '600' : '400'} ${fontSize}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;

  while (ctx.measureText(mainText).width > W - 120 && fontSize > 32) {
    fontSize -= 4;
    ctx.font = `${params.isActive ? '600' : '400'} ${fontSize}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;
  }

  const centerY = subText && romaText ? H * 0.5 : subText ? H * 0.43 : romaText ? H * 0.56 : H * 0.5;

  if (romaText) {
    ctx.font = `400 28px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;
    ctx.fillStyle = params.isActive ? 'rgba(245, 245, 247, 0.76)' : 'rgba(210, 210, 220, 0.44)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = 12;
    ctx.fillText(romaText, W / 2, centerY - fontSize * 0.72);
  }

  ctx.font = `${params.isActive ? '600' : '400'} ${fontSize}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;

  if (params.isActive) {
    ctx.shadowColor = params.isHovered ? 'rgba(255, 255, 255, 0.62)' : 'rgba(255, 255, 255, 0.34)';
    ctx.shadowBlur = 26;

    if (params.line?.words && params.line.words.length > 0) {
      const totalWidth = ctx.measureText(mainText).width;
      const startX = (W - totalWidth) / 2;
      let cursorX = startX;
      ctx.textAlign = 'left';
      for (const word of params.line.words) {
        const wWidth = ctx.measureText(word.text).width;
        const dur = Math.max(1, word.endMs - word.startMs);
        const pct =
          params.effectiveMs <= word.startMs
            ? 0
            : params.effectiveMs >= word.endMs
              ? 1
              : (params.effectiveMs - word.startMs) / dur;
        if (pct >= 1) {
          ctx.fillStyle = '#ffffff';
          ctx.fillText(word.text, cursorX, centerY);
        } else if (pct <= 0) {
          ctx.fillStyle = 'rgba(235, 235, 245, 0.36)';
          ctx.fillText(word.text, cursorX, centerY);
        } else {
          const grad = ctx.createLinearGradient(cursorX, 0, cursorX + wWidth, 0);
          grad.addColorStop(0, '#ffffff');
          grad.addColorStop(Math.max(0.01, pct), '#f5f5f7');
          grad.addColorStop(Math.min(0.99, pct + 0.04), 'rgba(235, 235, 245, 0.36)');
          grad.addColorStop(1, 'rgba(235, 235, 245, 0.36)');
          ctx.fillStyle = grad;
          ctx.fillText(word.text, cursorX, centerY);
        }
        cursorX += wWidth;
      }
      ctx.textAlign = 'center';
    } else {
      const grad = ctx.createLinearGradient(W * 0.2, 0, W * 0.8, 0);
      grad.addColorStop(0, '#f0f0f3');
      grad.addColorStop(0.5, '#ffffff');
      grad.addColorStop(1, '#e5e5ea');
      ctx.fillStyle = grad;
      ctx.fillText(mainText, W / 2, centerY);
    }

    const lineW = Math.min(W * 0.38, Math.max(150, ctx.measureText(mainText).width * 0.38));
    const barGrad = ctx.createLinearGradient(W / 2 - lineW / 2, 0, W / 2 + lineW / 2, 0);
    barGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
    barGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.62)');
    barGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.shadowBlur = 10;
    ctx.fillStyle = barGrad;
    ctx.fillRect(W / 2 - lineW / 2, centerY + fontSize * 0.64, lineW, 2.5);
  } else {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
    ctx.shadowBlur = 16;
    ctx.fillStyle = params.isHovered ? 'rgba(255, 255, 255, 0.92)' : 'rgba(235, 235, 245, 0.54)';
    ctx.fillText(mainText, W / 2, centerY);
  }

  if (subText) {
    ctx.font = `400 ${params.isActive ? 32 : 24}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;
    ctx.fillStyle = params.isActive ? 'rgba(235, 235, 245, 0.78)' : 'rgba(200, 200, 210, 0.45)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = 12;
    ctx.fillText(subText, W / 2, centerY + fontSize * 0.92);
  }

  ctx.restore();
}

function computeFormationTargets(
  preset: StartidePreset,
  count: number,
  outPos: Float32Array,
  outCol: Float32Array,
  coverPixels?: { cols: number; rows: number; data: Uint8ClampedArray } | null
): void {
  // Refined Obsidian / Monochrome Starlight & Subtle Metallic Palette
  const cPure = new THREE.Color('#ffffff');
  const cPearl = new THREE.Color('#e5e5ea');
  const cSilver = new THREE.Color('#a1a1aa');
  const cGraphite = new THREE.Color('#636366');
  const cChampagne = new THREE.Color('#e6dfd5');
  const cWarmGold = new THREE.Color('#e8c89e');
  const cAuroraMint = new THREE.Color('#c8e6dc');
  const tmpCol = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const u = i / Math.max(1, count - 1);
    let x = 0;
    let y = 0;
    let z = 0;

    if (preset === 'nebula_vortex') {
      // Sculptural, calm, well-ordered 3-arm minimalist star galaxy on pitch black
      if (i < count * 0.86) {
        const arms = 3;
        const arm = i % arms;
        const radius = 1.6 + Math.pow((i / (count * 0.86)), 0.78) * 11.4;
        const spin = radius * 0.36 + (arm / arms) * Math.PI * 2;
        const scatter = (Math.random() - 0.5) * (0.26 + radius * 0.08);
        const depthWave = Math.sin(spin) * 1.15 + (Math.random() - 0.5) * 1.5;
        x = Math.cos(spin) * radius + scatter;
        y = Math.sin(spin) * radius * 0.5 + (Math.random() - 0.5) * 0.65;
        z = depthWave - 2.4;
        const tCol = Math.min(1, radius / 12.6);
        if (tCol < 0.28) tmpCol.lerpColors(cPure, cPearl, tCol / 0.28);
        else if (tCol < 0.68) tmpCol.lerpColors(cPearl, cSilver, (tCol - 0.28) / 0.4);
        else tmpCol.lerpColors(cSilver, cGraphite, (tCol - 0.68) / 0.32);
      } else {
        // Delicate distant ambient star dust halo
        const a = Math.random() * Math.PI * 2;
        const r = 4.0 + Math.random() * 11.5;
        x = Math.cos(a) * r;
        y = (Math.random() - 0.5) * 8.0;
        z = Math.sin(a) * r * 0.5 - 3.5;
        tmpCol.lerpColors(cSilver, cChampagne, Math.random());
      }
    } else if (preset === 'quantum_sphere') {
      if (i < count * 0.8) {
        const idx = i / (count * 0.8);
        const phi = Math.acos(1 - 2 * idx);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;
        const r = 4.65 + (Math.random() - 0.5) * 0.24;
        x = r * Math.sin(phi) * Math.cos(theta);
        y = r * Math.cos(phi);
        z = r * Math.sin(phi) * Math.sin(theta) - 1.8;
        tmpCol.lerpColors(cPure, cSilver, (Math.cos(phi) + 1) * 0.5);
      } else {
        const angle = (i / (count * 0.2)) * Math.PI * 2;
        const r = 6.6 + (Math.random() - 0.5) * 0.6;
        x = Math.cos(angle) * r;
        y = Math.sin(angle * 2) * 0.55 + (Math.random() - 0.5) * 0.22;
        z = Math.sin(angle) * r - 1.8;
        tmpCol.lerpColors(cPearl, cChampagne, Math.random());
      }
    } else if (preset === 'dna_helix') {
      const isRung = i % 7 === 0;
      const tH = (u - 0.5) * 17.6;
      const angle = tH * 0.66;
      const rHelix = 3.0;
      if (isRung) {
        const bridge = (Math.random() - 0.5) * 2;
        x = tH * 0.88;
        y = Math.cos(angle) * rHelix * bridge;
        z = Math.sin(angle) * rHelix * bridge - 2.0;
        tmpCol.lerpColors(cPure, cSilver, Math.abs(bridge));
      } else {
        const strand = i % 2 === 0 ? 0 : Math.PI;
        const jitter = (Math.random() - 0.5) * 0.26;
        x = tH * 0.88 + jitter * 0.3;
        y = Math.cos(angle + strand) * rHelix + jitter;
        z = Math.sin(angle + strand) * rHelix + jitter - 2.0;
        tmpCol.copy(strand === 0 ? cPure : cChampagne);
      }
    } else if (preset === 'aurora_ribbon') {
      const curtain = i % 3;
      const s = (Math.random() - 0.5) * 19.5;
      const h = (Math.random() - 0.5) * 5.8;
      const wave = Math.sin(s * 0.38 + curtain * 2.1) * 2.0;
      x = s;
      y = h + Math.cos(s * 0.24 + curtain) * 1.1 + (curtain - 1) * 1.2;
      z = wave - 3.2 + (curtain - 1) * 2.2;
      const hNorm = Math.max(0, Math.min(1, (h + 2.9) / 5.8));
      if (hNorm < 0.5) tmpCol.lerpColors(cAuroraMint, cPearl, hNorm / 0.5);
      else tmpCol.lerpColors(cPearl, cSilver, (hNorm - 0.5) / 0.5);
    } else if (preset === 'blackhole_accretion') {
      // Interstellar-inspired Gargantua warm-champagne & silver accretion disk on pure black!
      if (i < count * 0.85) {
        const r = 2.25 + Math.pow(Math.random(), 1.4) * 9.0;
        const a = Math.random() * Math.PI * 2;
        const thickness = 0.08 + (r - 2.1) * 0.04;
        x = Math.cos(a) * r;
        y = (Math.random() - 0.5) * thickness + Math.sin(a) * 0.38;
        z = Math.sin(a) * r - 2.2;
        const heat = Math.max(0, 1 - (r - 2.25) / 6.8);
        if (heat > 0.6) tmpCol.lerpColors(cWarmGold, cPure, (heat - 0.6) / 0.4);
        else tmpCol.lerpColors(cGraphite, cWarmGold, heat / 0.6);
      } else {
        const sign = i % 2 === 0 ? 1 : -1;
        const distY = 1.8 + Math.pow(Math.random(), 0.72) * 8.2;
        const spread = 0.09 + distY * 0.065;
        const a = Math.random() * Math.PI * 2;
        x = Math.cos(a) * spread * Math.random();
        y = sign * distY;
        z = Math.sin(a) * spread * Math.random() - 2.2;
        tmpCol.lerpColors(cPure, cSilver, Math.min(1, distY / 8.5));
      }
    } else if (preset === 'star_waterfall') {
      x = (Math.random() - 0.5) * 19.5;
      y = (Math.random() - 0.5) * 14;
      z = (Math.random() - 0.5) * 11 - 2.2;
      const lane = Math.abs(Math.sin(x * 0.42));
      tmpCol.lerpColors(cSilver, lane > 0.55 ? cPure : cPearl, Math.random());
    } else if (preset === 'cyber_cube') {
      const gridN = Math.max(8, Math.round(Math.cbrt(count)));
      const ix = i % gridN;
      const iy = Math.floor(i / gridN) % gridN;
      const iz = Math.floor(i / (gridN * gridN)) % gridN;
      const scale = 8.2;
      x = (ix / (gridN - 1) - 0.5) * scale;
      y = (iy / (gridN - 1) - 0.5) * scale;
      z = (iz / (gridN - 1) - 0.5) * scale - 2.2;
      const edgeDist = Math.max(Math.abs(x), Math.abs(y), Math.abs(z + 2.2)) / (scale * 0.5);
      tmpCol.lerpColors(cGraphite, cPure, Math.min(1, edgeDist));
    } else if (preset === 'tidal_ring') {
      const band = i % 3;
      const baseR = band === 0 ? 3.3 : band === 1 ? 5.7 : 8.4;
      const angle = (i / count) * Math.PI * 2 * 18 + Math.random() * 0.12;
      const r = baseR + (Math.random() - 0.5) * (0.38 + band * 0.25);
      x = Math.cos(angle) * r;
      y = (Math.random() - 0.5) * (0.22 + band * 0.12) + Math.sin(angle * 2) * 0.42;
      z = Math.sin(angle) * r - 1.6;
      tmpCol.copy(band === 0 ? cPure : band === 1 ? cPearl : cSilver);
    } else if (preset === 'sound_contour') {
      const side = Math.ceil(Math.sqrt(count));
      const row = Math.floor(i / side);
      const col = i % side;
      const gx = (col / Math.max(1, side - 1) - 0.5) * 19.5;
      const gz = (row / Math.max(1, side - 1) - 0.5) * 14.5;
      x = gx;
      y = -2.3 + Math.sin(gx * 0.42) * Math.cos(gz * 0.42) * 0.55;
      z = gz - 2.0;
      tmpCol.lerpColors(cSilver, cPure, Math.max(0, Math.min(1, 0.5 + Math.sin(gx * 0.28) * 0.5)));
    } else {
      // cover_particles
      const sideX = Math.ceil(Math.sqrt(count * 1.4));
      const sideY = Math.ceil(count / sideX);
      const cx = i % sideX;
      const cy = Math.floor(i / sideX);
      x = (cx / Math.max(1, sideX - 1) - 0.5) * 12.5;
      y = -(cy / Math.max(1, sideY - 1) - 0.5) * 8.0;
      if (coverPixels && coverPixels.cols > 0 && coverPixels.rows > 0) {
        const px = Math.min(coverPixels.cols - 1, Math.floor((cx / sideX) * coverPixels.cols));
        const py = Math.min(coverPixels.rows - 1, Math.floor((cy / sideY) * coverPixels.rows));
        const pIdx = (py * coverPixels.cols + px) * 4;
        const R = coverPixels.data[pIdx] / 255;
        const G = coverPixels.data[pIdx + 1] / 255;
        const B = coverPixels.data[pIdx + 2] / 255;
        const lum = 0.2126 * R + 0.7152 * G + 0.0722 * B;
        z = (lum - 0.4) * 3.0 - 2.4;
        tmpCol.setRGB(Math.min(1, R * 1.12 + 0.1), Math.min(1, G * 1.12 + 0.1), Math.min(1, B * 1.12 + 0.1));
      } else {
        z = Math.sin(x * 0.45) * Math.cos(y * 0.45) * 1.2 - 2.4;
        tmpCol.lerpColors(cPure, cSilver, u);
      }
    }

    outPos[i * 3] = x;
    outPos[i * 3 + 1] = y;
    outPos[i * 3 + 2] = z;

    outCol[i * 3] = tmpCol.r;
    outCol[i * 3 + 1] = tmpCol.g;
    outCol[i * 3 + 2] = tmpCol.b;
  }
}

export const SpatialParticleUniverse: React.FC<SpatialParticleUniverseProps> = ({
  preset,
  active,
  showLyricsIn3D,
  interactionMode,
  transparentBg = false,
  motion,
  qualityTier,
  coverImageUrl,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const sampleAudioMetrics = usePlayerStore((s) => s.sampleAudioMetrics);

  const propsRef = useRef({
    preset,
    showLyricsIn3D,
    interactionMode,
    transparentBg,
    motion,
    coverImageUrl,
  });
  propsRef.current = {
    preset,
    showLyricsIn3D,
    interactionMode,
    transparentBg,
    motion,
    coverImageUrl,
  };

  useEffect(() => {
    const container = hostRef.current;
    if (!container || !active) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: qualityTier === 'ultra',
        alpha: true,
        powerPreference: qualityTier === 'eco' ? 'low-power' : 'high-performance',
      });
    } catch {
      return;
    }

    const dpr =
      qualityTier === 'ultra'
        ? Math.min(window.devicePixelRatio || 1, 2)
        : qualityTier === 'balanced'
          ? Math.min(window.devicePixelRatio || 1, 1.4)
          : 1;
    renderer.setPixelRatio(dpr);
    renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    renderer.setClearColor(0x000000, propsRef.current.transparentBg ? 0 : 1);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    if (!propsRef.current.transparentBg) {
      scene.fog = new THREE.FogExp2(0x000000, 0.02);
    }

    const camera = new THREE.PerspectiveCamera(
      54,
      (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight),
      0.1,
      200
    );
    camera.position.set(0, 0.2, 10.6);

    // SEPARATED 3D GROUPS: Particle Universe vs 3D Spatial Lyrics & Right-Side Vinyl!
    const particleGroup = new THREE.Group();
    const lyricsGroup = new THREE.Group();
    const vinylGroup = new THREE.Group();
    scene.add(particleGroup);
    scene.add(lyricsGroup);
    scene.add(vinylGroup);

    const disposables: Array<{ dispose: () => void }> = [];

    const sharedUniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: dpr },
      uBass: { value: 0 },
      uShockOrigin: { value: new THREE.Vector3(0, 0, 0) },
      uShockRadius: { value: 100 },
      uShockStrength: { value: 0 },
    };

    // 1. Quiet Deep Background Starfield (neutral pure starlight on pitch black)
    const bgCount = qualityTier === 'ultra' ? 1600 : qualityTier === 'balanced' ? 900 : 400;
    const bgPos = new Float32Array(bgCount * 3);
    const bgCol = new Float32Array(bgCount * 3);
    const bgSize = new Float32Array(bgCount);
    const bgPhase = new Float32Array(bgCount);
    for (let i = 0; i < bgCount; i++) {
      const r = 18 + Math.random() * 44;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      bgPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      bgPos[i * 3 + 1] = r * Math.cos(phi);
      bgPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta) - 8;
      const lum = 0.62 + Math.random() * 0.36;
      bgCol[i * 3] = lum;
      bgCol[i * 3 + 1] = lum;
      bgCol[i * 3 + 2] = Math.min(1, lum + 0.02);
      bgSize[i] = 0.048 + Math.random() * 0.09;
      bgPhase[i] = Math.random() * Math.PI * 2;
    }
    const bgGeo = new THREE.BufferGeometry();
    bgGeo.setAttribute('position', new THREE.BufferAttribute(bgPos, 3));
    bgGeo.setAttribute('aColor', new THREE.BufferAttribute(bgCol, 3));
    bgGeo.setAttribute('aSize', new THREE.BufferAttribute(bgSize, 1));
    bgGeo.setAttribute('aPhase', new THREE.BufferAttribute(bgPhase, 1));
    const bgMat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      uniforms: sharedUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const bgPoints = new THREE.Points(bgGeo, bgMat);
    bgPoints.visible = !propsRef.current.transparentBg;
    scene.add(bgPoints);
    disposables.push(bgGeo, bgMat);

    // 2. Primary Calm Click-Interactive 3D Particle Cloud (10 sculptural formations)
    const count = qualityTier === 'ultra' ? 4600 : qualityTier === 'balanced' ? 2600 : 1200;
    const curPos = new Float32Array(count * 3);
    const velPos = new Float32Array(count * 3);
    const curCol = new Float32Array(count * 3);
    const targetPos = new Float32Array(count * 3);
    const targetCol = new Float32Array(count * 3);
    const pSizes = new Float32Array(count);
    const pPhases = new Float32Array(count);

    computeFormationTargets(propsRef.current.preset, count, targetPos, targetCol);
    curPos.set(targetPos);
    curCol.set(targetCol);

    for (let i = 0; i < count; i++) {
      pSizes[i] = 0.072 + Math.pow(Math.random(), 2.3) * 0.19;
      pPhases[i] = Math.random() * Math.PI * 2;
    }

    const mainGeo = new THREE.BufferGeometry();
    mainGeo.setAttribute('position', new THREE.BufferAttribute(curPos, 3));
    mainGeo.setAttribute('aColor', new THREE.BufferAttribute(curCol, 3));
    mainGeo.setAttribute('aSize', new THREE.BufferAttribute(pSizes, 1));
    mainGeo.setAttribute('aPhase', new THREE.BufferAttribute(pPhases, 1));
    const mainMat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      uniforms: sharedUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mainCloud = new THREE.Points(mainGeo, mainMat);
    particleGroup.add(mainCloud);
    disposables.push(mainGeo, mainMat);

    // Whisper-thin neutral silver orbital ring belonging to particleGroup
    const ringGeo1 = new THREE.TorusGeometry(6.5, 0.0045, 8, 128);
    const ringMat1 = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.09,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring1 = new THREE.Mesh(ringGeo1, ringMat1);
    ring1.rotation.set(Math.PI * 0.44, 0.18, 0);
    particleGroup.add(ring1);
    disposables.push(ringGeo1, ringMat1);

    // 3. Native 3D Spatial Lyrics Corridor (9 high-DPI planes inside lyricsGroup)
    const SLOT_COUNT = 9;
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const planeGeo = new THREE.PlaneGeometry(8.4, 1.22);
    disposables.push(planeGeo);

    // Invisible raycast hit zone behind lyricsGroup so dragging anywhere near lyrics manipulates lyrics independently in split mode!
    const lyricZoneGeo = new THREE.PlaneGeometry(8.6, 6.8);
    const lyricZoneMat = new THREE.MeshBasicMaterial({ visible: false });
    const lyricHitZone = new THREE.Mesh(lyricZoneGeo, lyricZoneMat);
    lyricHitZone.position.set(0, 0, -0.3);
    lyricsGroup.add(lyricHitZone);
    disposables.push(lyricZoneGeo, lyricZoneMat);

    const lyricSlots: LyricPlaneSlot[] = [];
    for (let i = 0; i < SLOT_COUNT; i++) {
      const canvas = document.createElement('canvas');
      canvas.width = 1536;
      canvas.height = 224;
      const ctx = canvas.getContext('2d')!;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.minFilter = THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.anisotropy = Math.min(8, maxAniso);

      const material = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(planeGeo, material);
      mesh.userData = { slotIndex: i };
      lyricsGroup.add(mesh);
      disposables.push(texture, material);

      lyricSlots.push({
        mesh,
        material,
        canvas,
        ctx,
        texture,
        renderedKey: '',
        lineIndex: -1,
        startMs: 0,
        currentY: 0,
        currentZ: -4,
        currentScale: 0.75,
        currentOpacity: 0,
      });
    }

    // 4. LARGE RIGHT-SIDE 3D ALBUM COVER SLEEVE + SPINNING HOLOGRAPHIC VINYL DISC!
    vinylGroup.visible = false;

    const sleeveCanvas = document.createElement('canvas');
    sleeveCanvas.width = 768;
    sleeveCanvas.height = 768;
    const sleeveTexture = new THREE.CanvasTexture(sleeveCanvas);
    sleeveTexture.colorSpace = THREE.SRGBColorSpace;
    sleeveTexture.anisotropy = Math.min(8, maxAniso);
    renderAlbumSleeveCanvas(sleeveCanvas, 'MeloHarbor', '3D Spatial');
    sleeveTexture.needsUpdate = true;

    // Large glowing rounded album sleeve (3.9 x 3.9 units!)
    const sleeveGeo = new THREE.PlaneGeometry(3.9, 3.9);
    const sleeveMat = new THREE.MeshBasicMaterial({
      map: sleeveTexture,
      transparent: true,
      side: THREE.DoubleSide,
    });
    const sleeveMesh = new THREE.Mesh(sleeveGeo, sleeveMat);
    sleeveMesh.position.set(-0.35, 0, 0.25);
    vinylGroup.add(sleeveMesh);

    // Spinning grooved holographic vinyl peeking out to the right behind the cover sleeve!
    const vinylDiscGroup = new THREE.Group();
    vinylDiscGroup.position.set(1.25, 0, -0.05);
    vinylGroup.add(vinylDiscGroup);

    const discBodyGeo = new THREE.RingGeometry(0.68, 1.82, 72);
    const discBodyMat = new THREE.MeshBasicMaterial({
      color: 0x0e0e10,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
    });
    vinylDiscGroup.add(new THREE.Mesh(discBodyGeo, discBodyMat));

    // Vinyl concentric micro-grooves (brushed dark titanium)
    const grooveGeo = new THREE.RingGeometry(1.12, 1.15, 72);
    const grooveMat = new THREE.MeshBasicMaterial({
      color: 0x6e6e73,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
    });
    vinylDiscGroup.add(new THREE.Mesh(grooveGeo, grooveMat));

    const grooveGeo2 = new THREE.RingGeometry(1.48, 1.51, 72);
    vinylDiscGroup.add(new THREE.Mesh(grooveGeo2, grooveMat));

    const discRimGeo = new THREE.TorusGeometry(1.83, 0.018, 12, 96);
    const discRimMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
    });
    const discRim = new THREE.Mesh(discRimGeo, discRimMat);
    vinylDiscGroup.add(discRim);

    // Vinyl center artwork label using the EXACT same crisp cover texture!
    const centerLabelGeo = new THREE.CircleGeometry(0.7, 48);
    const centerLabelMat = new THREE.MeshBasicMaterial({
      map: sleeveTexture,
      side: THREE.DoubleSide,
    });
    const centerLabel = new THREE.Mesh(centerLabelGeo, centerLabelMat);
    centerLabel.position.z = 0.01;
    vinylDiscGroup.add(centerLabel);

    disposables.push(
      sleeveTexture,
      sleeveGeo,
      sleeveMat,
      discBodyGeo,
      discBodyMat,
      grooveGeo,
      grooveGeo2,
      grooveMat,
      discRimGeo,
      discRimMat,
      centerLabelGeo,
      centerLabelMat
    );

    // ---- CLICK-ONLY PARTICLE INTERACTION & SEPARATED 3D LYRIC CONTROLLER ----
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2(99, 99);
    const pointerPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const pointerWorld = new THREE.Vector3(999, 999, 999);

    const state = {
      // Independent Particle Universe rotation (zero hover movement!)
      pTargetYaw: 0,
      pTargetPitch: 0,
      pCurYaw: 0,
      pCurPitch: 0,
      pTargetZ: 0,
      pCurZ: 0,
      // Independent 3D Lyrics rotation & depth zoom (zero hover movement!)
      lTargetYaw: 0,
      lTargetPitch: 0,
      lCurYaw: 0,
      lCurPitch: 0,
      lTargetZ: 0,
      lCurZ: 0,

      pointerDownActive: false,
      draggingTarget: null as null | 'particles' | 'lyrics' | 'both',
      dragMoved: false,
      downX: 0,
      downY: 0,
      lastX: 0,
      lastY: 0,
      pointerInside: false,
      hoveredSlotIdx: -1,
      hoveringLyricZone: false,
    };

    const isInteractiveUiTarget = (el: EventTarget | null): boolean => {
      if (!(el instanceof Element)) return false;
      return Boolean(
        el.closest(
          'button, input, select, textarea, a, [data-testid="scene-panel"], [data-testid="queue-drawer"], [data-testid="ai-copilot-drawer"], [data-testid="command-bar"], [data-testid="player-bar"], [data-testid="library-page"], [data-stage-ui="true"], header'
        )
      );
    };

    // Single-click shockwave: glowing spherical ripple + gentle localized radial particle bloom!
    const triggerShockwave = (worldPoint: THREE.Vector3) => {
      const localPt = particleGroup.worldToLocal(worldPoint.clone());
      sharedUniforms.uShockOrigin.value.copy(localPt);
      sharedUniforms.uShockRadius.value = 0.01;
      sharedUniforms.uShockStrength.value = 1.0;

      // Apply a refined one-shot radial impulse to nearby particles (only on click!)
      const ox = localPt.x;
      const oy = localPt.y;
      const oz = localPt.z;
      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        const dx = curPos[i3] - ox;
        const dy = curPos[i3 + 1] - oy;
        const dz = curPos[i3 + 2] - oz;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < 22.0 && dSq > 0.002) {
          const dist = Math.sqrt(dSq);
          const impulse = (1 - dist / 4.7) * 0.24;
          velPos[i3] += (dx / dist) * impulse;
          velPos[i3 + 1] += (dy / dist) * impulse;
          velPos[i3 + 2] += (dz / dist) * impulse * 0.7;
        }
      }
    };

    const reset3dView = () => {
      state.pTargetYaw = 0;
      state.pTargetPitch = 0;
      state.pTargetZ = 0;
      state.lTargetYaw = 0;
      state.lTargetPitch = 0;
      state.lTargetZ = 0;
    };

    const updateNdc = (clientX: number, clientY: number) => {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      pointerNdc.set((clientX / w) * 2 - 1, -(clientY / h) * 2 + 1);
    };

    const onPointerMove = (e: PointerEvent) => {
      updateNdc(e.clientX, e.clientY);
      state.pointerInside = true;

      if (state.pointerDownActive) {
        if (Math.hypot(e.clientX - state.downX, e.clientY - state.downY) > 8) {
          state.dragMoved = true;
        }
        if (state.draggingTarget && state.dragMoved) {
          const dx = e.clientX - state.lastX;
          const dy = e.clientY - state.lastY;
          if (state.draggingTarget === 'particles' || state.draggingTarget === 'both') {
            state.pTargetYaw = Math.max(-1.35, Math.min(1.35, state.pTargetYaw + dx * 0.0042));
            state.pTargetPitch = Math.max(-0.75, Math.min(0.75, state.pTargetPitch + dy * 0.0034));
          }
          if (state.draggingTarget === 'lyrics' || state.draggingTarget === 'both') {
            state.lTargetYaw = Math.max(-0.9, Math.min(0.9, state.lTargetYaw + dx * 0.0038));
            state.lTargetPitch = Math.max(-0.5, Math.min(0.5, state.lTargetPitch + dy * 0.0032));
          }
        }
        state.lastX = e.clientX;
        state.lastY = e.clientY;
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || isInteractiveUiTarget(e.target)) return;
      updateNdc(e.clientX, e.clientY);
      state.pointerDownActive = true;
      state.dragMoved = false;
      state.downX = e.clientX;
      state.downY = e.clientY;
      state.lastX = e.clientX;
      state.lastY = e.clientY;

      const mode = propsRef.current.interactionMode;
      if (mode === 'linked') {
        state.draggingTarget = 'both';
      } else if (mode === 'particles_only') {
        state.draggingTarget = 'particles';
      } else {
        // Default Split Mode: particles ONLY react to single-click (never dragged/followed wildly);
        // dragging directly over the 3D lyrics zone adjusts 3D lyrics perspective independently!
        raycaster.setFromCamera(pointerNdc, camera);
        const overLyrics =
          propsRef.current.showLyricsIn3D &&
          lyricsGroup.visible &&
          raycaster.intersectObject(lyricHitZone, false).length > 0;
        state.draggingTarget = overLyrics ? 'lyrics' : null;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!state.pointerDownActive) return;
      const wasClick = !state.dragMoved;
      state.pointerDownActive = false;
      state.draggingTarget = null;

      if (wasClick && !isInteractiveUiTarget(e.target)) {
        updateNdc(e.clientX, e.clientY);
        raycaster.setFromCamera(pointerNdc, camera);
        if (propsRef.current.showLyricsIn3D && lyricsGroup.visible) {
          const hits = raycaster.intersectObjects(
            lyricSlots.filter((s) => s.mesh.visible && s.currentOpacity > 0.12).map((s) => s.mesh),
            false
          );
          if (hits.length > 0) {
            const slotIdx = hits[0].object.userData.slotIndex as number;
            const slot = lyricSlots[slotIdx];
            if (slot && slot.lineIndex >= 0) {
              const st = usePlayerStore.getState();
              const offsetTotal = (st.lyrics?.offsetMs ?? 0) + st.settings.visual.lyricOffsetMs;
              st.seekTo(Math.max(0, (slot.startMs + offsetTotal) / 1000));
              triggerShockwave(hits[0].point);
              return;
            }
          }
        }
        if (raycaster.ray.intersectPlane(pointerPlane, pointerWorld)) {
          triggerShockwave(pointerWorld);
        }
      }
    };

    const onDoubleClick = (e: MouseEvent) => {
      if (isInteractiveUiTarget(e.target)) return;
      reset3dView();
    };

    const onWheel = (e: WheelEvent) => {
      if (isInteractiveUiTarget(e.target) || !propsRef.current.showLyricsIn3D) return;
      const mode = propsRef.current.interactionMode;
      const delta = -e.deltaY * 0.004;
      if (mode === 'split') {
        if (state.hoveringLyricZone) {
          state.lTargetZ = Math.max(-3.2, Math.min(3.0, state.lTargetZ + delta));
        }
      } else if (mode === 'linked') {
        state.pTargetZ = Math.max(-4.0, Math.min(3.6, state.pTargetZ + delta));
        state.lTargetZ = Math.max(-3.0, Math.min(2.8, state.lTargetZ + delta * 0.85));
      } else {
        state.pTargetZ = Math.max(-4.2, Math.min(3.8, state.pTargetZ + delta));
      }
    };

    const onResetEvent = () => reset3dView();
    const onPointerLeave = () => {
      state.pointerInside = false;
      state.pointerDownActive = false;
      state.draggingTarget = null;
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('dblclick', onDoubleClick);
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('blur', onPointerLeave);
    window.addEventListener('meloharbor:reset3dView', onResetEvent);

    const onResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = Math.max(1, container.clientHeight || window.innerHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    // Sync cover image -> both the Large Right-Side 3D Vinyl Sleeve AND cover_particles formation!
    let lastCoverKey = '';
    const syncCoverVisuals = (url: string, title: string, artist: string, forceFormation: boolean) => {
      const key = `${url}|${title}|${artist}`;
      if (key === lastCoverKey && !forceFormation) return;
      lastCoverKey = key;

      if (!url) {
        renderAlbumSleeveCanvas(sleeveCanvas, title, artist, null);
        sleeveTexture.needsUpdate = true;
        return;
      }

      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        renderAlbumSleeveCanvas(sleeveCanvas, title, artist, img);
        sleeveTexture.needsUpdate = true;
        if (propsRef.current.preset === 'cover_particles') {
          const cols = 72;
          const rows = 48;
          const c = document.createElement('canvas');
          c.width = cols;
          c.height = rows;
          const c2 = c.getContext('2d');
          if (c2) {
            c2.drawImage(img, 0, 0, cols, rows);
            const data = c2.getImageData(0, 0, cols, rows).data;
            computeFormationTargets('cover_particles', count, targetPos, targetCol, { cols, rows, data });
          }
        }
      };
      img.onerror = () => {
        renderAlbumSleeveCanvas(sleeveCanvas, title, artist, null);
        sleeveTexture.needsUpdate = true;
      };
      img.src = url;
    };

    let activePreset = propsRef.current.preset;
    let rafId = 0;
    let lastRender = 0;
    const minFrameMs = qualityTier === 'eco' ? 33.3 : 16.0;
    const startTs = performance.now();

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      if (qualityTier === 'still' && lastRender > 0) return;
      if (now - lastRender < minFrameMs) return;
      const dt = Math.min(0.05, Math.max(0.008, (now - (lastRender || now)) / 1000));
      lastRender = now;

      const t = (now - startTs) / 1000;
      const {
        preset: wantPreset,
        showLyricsIn3D: wantLyrics,
        transparentBg: isTransBg,
        motion: mot,
        coverImageUrl: curCover,
      } = propsRef.current;

      renderer.setClearColor(0x000000, isTransBg ? 0 : 1);
      bgPoints.visible = !isTransBg;

      const storeState = usePlayerStore.getState();
      const curTitle = storeState.currentTrack?.title || 'MeloHarbor';
      const curArtist = storeState.currentTrack?.artist || '3D Spatial';

      if (wantPreset !== activePreset) {
        activePreset = wantPreset;
        computeFormationTargets(activePreset, count, targetPos, targetCol);
        if (activePreset === 'cover_particles') {
          syncCoverVisuals(curCover, curTitle, curArtist, true);
        }
      } else {
        syncCoverVisuals(curCover, curTitle, curArtist, false);
      }

      const audio = sampleAudioMetrics();

      // ZERO hover parallax! Particle & lyric groups remain serene and rock-steady unless explicitly interacted with.
      state.pCurYaw += (state.pTargetYaw - state.pCurYaw) * 0.08;
      state.pCurPitch += (state.pTargetPitch - state.pCurPitch) * 0.08;
      state.pCurZ += (state.pTargetZ - state.pCurZ) * 0.08;

      particleGroup.rotation.y = state.pCurYaw;
      particleGroup.rotation.x = state.pCurPitch;
      particleGroup.position.z = state.pCurZ;

      bgPoints.rotation.y = state.pCurYaw * 0.25 + t * 0.002 * mot;
      bgPoints.rotation.x = state.pCurPitch * 0.2;

      state.lCurYaw += (state.lTargetYaw - state.lCurYaw) * 0.09;
      state.lCurPitch += (state.lTargetPitch - state.lCurPitch) * 0.09;
      state.lCurZ += (state.lTargetZ - state.lCurZ) * 0.09;

      lyricsGroup.rotation.y = state.lCurYaw;
      lyricsGroup.rotation.x = state.lCurPitch;
      lyricsGroup.position.z = state.lCurZ;

      // Expand & decay click-triggered shockwave smoothly
      if (sharedUniforms.uShockStrength.value > 0.004) {
        sharedUniforms.uShockRadius.value += dt * 7.6;
        sharedUniforms.uShockStrength.value *= 0.955;
      } else {
        sharedUniforms.uShockStrength.value = 0;
      }

      sharedUniforms.uTime.value = t;
      sharedUniforms.uBass.value = audio.bass;

      // Calm, stately, coherent 3D particle motion (~6x slower, zero differential shear chaos!)
      const posAttr = mainGeo.getAttribute('position') as THREE.BufferAttribute;
      const colAttr = mainGeo.getAttribute('aColor') as THREE.BufferAttribute;

      const isContour = activePreset === 'sound_contour';
      const isWaterfall = activePreset === 'star_waterfall';
      const isAurora = activePreset === 'aurora_ribbon';
      const isBlackhole = activePreset === 'blackhole_accretion';
      const isCube = activePreset === 'cyber_cube';
      const isDna = activePreset === 'dna_helix';

      const spinSpeed = isBlackhole
        ? 0.055 * mot
        : isDna
          ? 0.042 * mot
          : isCube
            ? 0.032 * mot
            : activePreset === 'nebula_vortex'
              ? 0.024 * mot
              : activePreset === 'cover_particles'
                ? 0.016 * mot
                : 0.022 * mot;

      const sharedAng = t * spinSpeed;
      const sharedCa = Math.cos(sharedAng);
      const sharedSa = Math.sin(sharedAng);
      const unifiedPulse = 1 + audio.bass * 0.055 + Math.sin(t * 0.35 * mot) * 0.012;

      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        let tx = targetPos[i3];
        let ty = targetPos[i3 + 1];
        let tz = targetPos[i3 + 2];

        if (isWaterfall) {
          const fallSpeed = (0.42 + (i % 4) * 0.1 + audio.energy * 0.35) * mot;
          let fy = ty - ((t * fallSpeed + pPhases[i] * 2) % 14);
          if (fy < -7) fy += 14;
          ty = fy;
          tx += Math.sin(t * 0.25 + pPhases[i]) * 0.06;
        } else if (isAurora) {
          ty += Math.sin(tx * 0.38 + t * 0.28 * mot + pPhases[i] * 0.2) * (0.28 + audio.mid * 0.45);
          tz += Math.cos(tx * 0.26 - t * 0.2 * mot) * (0.34 + audio.bass * 0.4);
        } else if (isContour) {
          const binIdx = Math.min(180, Math.floor((Math.abs(tx) / 10) * 140));
          const fft = (audio.bins[binIdx] ?? 0) / 255;
          ty +=
            Math.sin(tx * 0.45 + t * 0.3 * mot) * Math.cos(tz * 0.42 - t * 0.22 * mot) * (0.26 + audio.bass * 0.45) +
            fft * 1.15;
        } else if (isDna) {
          const ry = ty * sharedCa - (tz + 2.0) * sharedSa;
          const rz = ty * sharedSa + (tz + 2.0) * sharedCa - 2.0;
          ty = ry * (1 + audio.bass * 0.06);
          tz = rz;
        } else if (isBlackhole) {
          const rPlane = Math.hypot(tx, tz + 2.2);
          const ang = t * spinSpeed * (0.65 + 0.85 / (1 + rPlane * 0.5));
          const ca = Math.cos(ang);
          const sa = Math.sin(ang);
          const rx = tx * ca - (tz + 2.2) * sa;
          const rz = tx * sa + (tz + 2.2) * ca - 2.2;
          tx = rx * unifiedPulse;
          ty = ty * unifiedPulse;
          tz = rz;
        } else {
          // Coherent solid-body majestic drift — keeps galaxy arms, sphere, rings & cube crisp and serene!
          const rx = tx * sharedCa - tz * sharedSa;
          const rz = tx * sharedSa + tz * sharedCa;
          tx = rx * unifiedPulse;
          ty = ty * unifiedPulse;
          tz = rz * unifiedPulse;
        }

        velPos[i3] += (tx - curPos[i3]) * 0.045;
        velPos[i3 + 1] += (ty - curPos[i3 + 1]) * 0.045;
        velPos[i3 + 2] += (tz - curPos[i3 + 2]) * 0.045;

        velPos[i3] *= 0.86;
        velPos[i3 + 1] *= 0.86;
        velPos[i3 + 2] *= 0.86;

        curPos[i3] += velPos[i3];
        curPos[i3 + 1] += velPos[i3 + 1];
        curPos[i3 + 2] += velPos[i3 + 2];

        curCol[i3] += (targetCol[i3] - curCol[i3]) * 0.05;
        curCol[i3 + 1] += (targetCol[i3 + 1] - curCol[i3 + 1]) * 0.05;
        curCol[i3 + 2] += (targetCol[i3 + 2] - curCol[i3 + 2]) * 0.05;
      }
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;

      ring1.rotation.z = t * 0.018 * mot;
      ring1.scale.setScalar(1 + audio.bass * 0.04);

      // ---- 3D Spatial Lyrics + LARGE RIGHT-SIDE 3D VINYL COVER ----
      lyricsGroup.visible = wantLyrics;
      const isVinylMode = wantLyrics && storeState.settings.visual.stageLayout === 'vinyl';
      vinylGroup.visible = isVinylMode;

      if (isVinylMode) {
        vinylGroup.position.set(3.45, 0.12 + Math.sin(t * 0.55) * 0.04, 0.45 + state.lCurZ * 0.5);
        vinylGroup.rotation.y = -0.22 + state.lCurYaw * 0.45;
        vinylGroup.rotation.x = state.lCurPitch * 0.35;
        if (storeState.playing) {
          vinylDiscGroup.rotation.z -= dt * 0.28;
        }
        discRim.scale.setScalar(1 + audio.bass * 0.03);
      }

      if (wantLyrics) {
        const { lyrics, positionSec, currentTrack, settings } = storeState;
        const offsetTotal = (lyrics?.offsetMs ?? 0) + settings.visual.lyricOffsetMs;
        const effectiveMs = positionSec * 1000 - offsetTotal;
        const lines = lyrics?.lines ?? [];

        let activeIdx = -1;
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].startMs <= effectiveMs) activeIdx = i;
          else break;
        }

        // Raycast hover check ONLY for clickable 3D lyric cursor feedback (never disturbs particles!)
        state.hoveredSlotIdx = -1;
        state.hoveringLyricZone = false;
        if (state.pointerInside && !state.draggingTarget) {
          raycaster.setFromCamera(pointerNdc, camera);
          state.hoveringLyricZone = raycaster.intersectObject(lyricHitZone, false).length > 0;
          const hits = raycaster.intersectObjects(
            lyricSlots.filter((s) => s.mesh.visible && s.currentOpacity > 0.15).map((s) => s.mesh),
            false
          );
          if (hits.length > 0) {
            state.hoveredSlotIdx = hits[0].object.userData.slotIndex as number;
          }
        }
        container.style.cursor =
          state.draggingTarget ? 'grabbing' : state.hoveredSlotIdx >= 0 ? 'pointer' : 'default';

        // In Right-Side Vinyl mode, 3D Lyrics glide cleanly to the LEFT (-2.35) so cover & lyrics never collide!
        const xShift = isVinylMode ? -2.35 : 0;
        lyricHitZone.position.x = xShift;
        const midSlot = Math.floor(SLOT_COUNT / 2);

        for (let s = 0; s < SLOT_COUNT; s++) {
          const slot = lyricSlots[s];
          const delta = s - midSlot;
          const lineIdx = lines.length > 0 ? activeIdx + delta : delta === 0 ? 0 : -1;

          if (lines.length > 0 && (lineIdx < 0 || lineIdx >= lines.length)) {
            slot.mesh.visible = false;
            slot.lineIndex = -1;
            continue;
          }
          if (lines.length === 0 && delta !== 0) {
            slot.mesh.visible = false;
            slot.lineIndex = -1;
            continue;
          }
          if (!settings.visual.showNextLine && delta !== 0) {
            slot.mesh.visible = false;
            continue;
          }

          slot.mesh.visible = true;
          const lineObj = lines.length > 0 ? lines[lineIdx] : null;
          slot.lineIndex = lines.length > 0 ? lineIdx : -1;
          slot.startMs = lineObj?.startMs ?? 0;

          const isActive = delta === 0;
          const isHovered = state.hoveredSlotIdx === s;
          const wordTick = isActive && lineObj?.words?.length ? Math.floor(effectiveMs / 40) : 0;
          const key = `${lineIdx}|${isActive}|${isHovered}|${wordTick}|${settings.visual.lyricSize}|${settings.visual.showTranslation}|${settings.visual.showRomaji}|${currentTrack?.trackId ?? ''}|${lineObj?.text ?? ''}`;

          if (slot.renderedKey !== key) {
            slot.renderedKey = key;
            drawLyricSlotCanvas(slot.ctx, slot.canvas, {
              line: lineObj,
              fallbackTitle: currentTrack?.title || '音栈 MeloHarbor · 3D 空间声场',
              fallbackSub: currentTrack
                ? `${currentTrack.artist}  ·  ${currentTrack.album}`
                : '单击星域触发波纹 · 点击歌词跳转',
              isActive,
              isHovered,
              effectiveMs,
              lyricSize: settings.visual.lyricSize,
              showTranslation: settings.visual.showTranslation,
              showRomaji: settings.visual.showRomaji,
            });
            slot.texture.needsUpdate = true;
          }

          const absD = Math.abs(delta);
          const targetY = -delta * (isVinylMode ? 1.15 : 1.32) + (isActive ? Math.sin(t * 0.5) * 0.018 : 0);
          const targetZ = isActive ? 0.65 + audio.bass * 0.08 : -0.8 - Math.pow(absD, 1.3) * 1.1;
          const targetScale = isActive ? (isVinylMode ? 0.92 : 1.1) : Math.max(0.56, 0.82 - absD * 0.08);
          const targetOpacity = isActive ? 1.0 : Math.max(0.1, 0.64 - absD * 0.14);

          slot.currentY += (targetY - slot.currentY) * 0.14;
          slot.currentZ += (targetZ - slot.currentZ) * 0.14;
          slot.currentScale += (targetScale - slot.currentScale) * 0.14;
          slot.currentOpacity += (targetOpacity - slot.currentOpacity) * 0.14;

          slot.mesh.position.set(xShift, slot.currentY, slot.currentZ);
          slot.mesh.rotation.set(delta * 0.1, isVinylMode ? 0.12 : 0, 0);
          slot.mesh.scale.setScalar(slot.currentScale);
          slot.material.opacity = slot.currentOpacity;
        }
      } else {
        container.style.cursor = 'default';
      }

      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('dblclick', onDoubleClick);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('blur', onPointerLeave);
      window.removeEventListener('meloharbor:reset3dView', onResetEvent);
      window.removeEventListener('resize', onResize);
      for (const d of disposables) d.dispose();
      renderer.dispose();
      container.innerHTML = '';
    };
  }, [active, qualityTier, sampleAudioMetrics]);

  return (
    <div
      ref={hostRef}
      data-testid="startide-3d-stage"
      data-spatial-3d="true"
      data-lyrics-3d={showLyricsIn3D ? 'true' : 'false'}
      data-interaction-mode={interactionMode}
      data-preset={preset}
      style={{
        position: 'absolute',
        inset: 0,
      }}
    />
  );
};
