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
uniform vec3 uPointer3D;
uniform float uPointerActive;
uniform vec3 uShockOrigin;
uniform float uShockRadius;
uniform float uShockStrength;
varying vec3 vColor;
varying float vAlpha;
varying float vGlow;

void main() {
  vec3 pos = position;

  float sDist = distance(pos, uShockOrigin);
  float sWave = exp(-pow(abs(sDist - uShockRadius) * 1.15, 2.0)) * uShockStrength;
  if (sWave > 0.001 && sDist > 0.001) {
    pos += normalize(pos - uShockOrigin) * sWave * 0.95;
  }

  float pDist = distance(pos, uPointer3D);
  float pBoost = uPointerActive * smoothstep(3.8, 0.0, pDist);

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float depthScale = 310.0 / max(1.6, -mvPosition.z);
  float twinkle = 0.78 + 0.22 * sin(uTime * 2.1 + aPhase);
  float size = aSize * (1.0 + uBass * 0.35 + pBoost * 0.9 + sWave * 0.9) * twinkle;

  gl_PointSize = clamp(size * depthScale * uPixelRatio, 1.5, 58.0);
  gl_Position = projectionMatrix * mvPosition;

  vColor = mix(aColor, vec3(0.86, 0.98, 1.0), clamp(pBoost * 0.78 + sWave * 0.65, 0.0, 0.94));
  vAlpha = clamp((0.46 + 0.54 * twinkle) * smoothstep(50.0, 6.0, -mvPosition.z), 0.1, 1.0);
  vGlow = clamp(pBoost + sWave, 0.0, 1.0);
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
  float hot = pow(smoothstep(0.32, 0.0, d), 2.2);
  vec3 col = vColor * (0.88 + vGlow * 0.55) + vec3(0.75, 0.95, 1.0) * hot * 0.85;
  float alpha = pow(core, 1.6) * vAlpha;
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

    // Subtle bottom readability gradient for subtle glass sheen
    const sheen = ctx.createLinearGradient(0, 0, S, S);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
    sheen.addColorStop(0.35, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(1, 'rgba(4, 10, 26, 0.25)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, S, S);
  } else {
    // Procedural Cosmic Album Art keyed deterministically to track title!
    let hash = 0;
    for (let i = 0; i < title.length; i++) hash = (hash * 31 + title.charCodeAt(i)) >>> 0;
    const hue1 = 185 + (hash % 75);
    const hue2 = (hue1 + 65) % 360;

    const bg = ctx.createLinearGradient(0, 0, S, S);
    bg.addColorStop(0, `hsl(${hue1}, 62%, 18%)`);
    bg.addColorStop(0.55, `hsl(${hue2}, 52%, 14%)`);
    bg.addColorStop(1, '#060a18');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, S, S);

    // Luminous holographic nebula orbs
    const g1 = ctx.createRadialGradient(S * 0.34, S * 0.34, 10, S * 0.34, S * 0.34, S * 0.48);
    g1.addColorStop(0, `hsla(${hue1}, 95%, 72%, 0.55)`);
    g1.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, S, S);

    const g2 = ctx.createRadialGradient(S * 0.72, S * 0.68, 10, S * 0.72, S * 0.68, S * 0.42);
    g2.addColorStop(0, `hsla(${hue2}, 90%, 68%, 0.45)`);
    g2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, S, S);

    // Concentric sonic rings
    ctx.strokeStyle = 'rgba(180, 236, 255, 0.26)';
    ctx.lineWidth = 2;
    for (let r = 80; r <= 230; r += 48) {
      ctx.beginPath();
      ctx.arc(S / 2, S * 0.44, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Center typographic emblem + song title & artist
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f2f8ff';
    ctx.shadowColor = 'rgba(124, 232, 255, 0.75)';
    ctx.shadowBlur = 24;
    ctx.font = '600 120px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
    ctx.fillText((title || '音').slice(0, 1), S / 2, S * 0.44);

    ctx.shadowBlur = 12;
    ctx.font = '600 34px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
    ctx.fillStyle = '#eef6ff';
    ctx.fillText(title.slice(0, 14), S / 2, S * 0.78);

    ctx.font = '400 22px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
    ctx.fillStyle = 'rgba(186, 218, 252, 0.85)';
    ctx.fillText((artist || 'MeloHarbor').slice(0, 20), S / 2, S * 0.86);
  }
  ctx.restore();

  // Crisp glowing outer glass rim
  ctx.save();
  ctx.strokeStyle = 'rgba(144, 232, 255, 0.62)';
  ctx.lineWidth = 4;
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
    ctx.fillStyle = params.isActive ? 'rgba(154, 224, 255, 0.85)' : 'rgba(160, 186, 225, 0.52)';
    ctx.shadowColor = 'rgba(2, 6, 18, 0.85)';
    ctx.shadowBlur = 12;
    ctx.fillText(romaText, W / 2, centerY - fontSize * 0.72);
  }

  ctx.font = `${params.isActive ? '600' : '400'} ${fontSize}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;

  if (params.isActive) {
    ctx.shadowColor = params.isHovered ? 'rgba(134, 240, 255, 0.95)' : 'rgba(116, 222, 255, 0.72)';
    ctx.shadowBlur = 32;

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
          ctx.fillStyle = 'rgba(196, 224, 255, 0.45)';
          ctx.fillText(word.text, cursorX, centerY);
        } else {
          const grad = ctx.createLinearGradient(cursorX, 0, cursorX + wWidth, 0);
          grad.addColorStop(0, '#ffffff');
          grad.addColorStop(Math.max(0.01, pct), '#86ecff');
          grad.addColorStop(Math.min(0.99, pct + 0.04), 'rgba(196, 224, 255, 0.45)');
          grad.addColorStop(1, 'rgba(196, 224, 255, 0.45)');
          ctx.fillStyle = grad;
          ctx.fillText(word.text, cursorX, centerY);
        }
        cursorX += wWidth;
      }
      ctx.textAlign = 'center';
    } else {
      const grad = ctx.createLinearGradient(W * 0.2, 0, W * 0.8, 0);
      grad.addColorStop(0, '#eef7ff');
      grad.addColorStop(0.5, '#ffffff');
      grad.addColorStop(1, '#bceeff');
      ctx.fillStyle = grad;
      ctx.fillText(mainText, W / 2, centerY);
    }

    const lineW = Math.min(W * 0.44, Math.max(180, ctx.measureText(mainText).width * 0.42));
    const barGrad = ctx.createLinearGradient(W / 2 - lineW / 2, 0, W / 2 + lineW / 2, 0);
    barGrad.addColorStop(0, 'rgba(124, 232, 255, 0)');
    barGrad.addColorStop(0.5, 'rgba(134, 236, 255, 0.82)');
    barGrad.addColorStop(1, 'rgba(167, 139, 250, 0)');
    ctx.shadowBlur = 12;
    ctx.fillStyle = barGrad;
    ctx.fillRect(W / 2 - lineW / 2, centerY + fontSize * 0.64, lineW, 3);
  } else {
    ctx.shadowColor = 'rgba(2, 6, 18, 0.92)';
    ctx.shadowBlur = 16;
    ctx.fillStyle = params.isHovered ? 'rgba(176, 236, 255, 0.96)' : 'rgba(182, 206, 240, 0.72)';
    ctx.fillText(mainText, W / 2, centerY);
  }

  if (subText) {
    ctx.font = `400 ${params.isActive ? 32 : 24}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;
    ctx.fillStyle = params.isActive ? 'rgba(178, 224, 255, 0.88)' : 'rgba(154, 182, 222, 0.54)';
    ctx.shadowColor = 'rgba(2, 6, 18, 0.85)';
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
  const cCyan = new THREE.Color('#6fe8ff');
  const cBlue = new THREE.Color('#5a8eff');
  const cViolet = new THREE.Color('#a78bfa');
  const cMagenta = new THREE.Color('#e078ff');
  const cEmerald = new THREE.Color('#4ff5c8');
  const cAmber = new THREE.Color('#ffaa64');
  const cWhite = new THREE.Color('#eef9ff');
  const tmpCol = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const u = i / Math.max(1, count - 1);
    let x = 0;
    let y = 0;
    let z = 0;

    if (preset === 'nebula_vortex') {
      const arms = 4;
      const arm = i % arms;
      const radius = 1.4 + Math.pow(Math.random(), 0.72) * 12.8;
      const spin = radius * 0.44 + (arm / arms) * Math.PI * 2;
      const scatter = (Math.random() - 0.5) * (0.65 + radius * 0.19);
      const depthWave = Math.sin(spin * 1.5) * 2.2 + (Math.random() - 0.5) * 6.8;
      x = Math.cos(spin) * radius + scatter;
      y = Math.sin(spin) * radius * 0.56 + (Math.random() - 0.5) * 1.8;
      z = depthWave - 2.2 + (Math.random() < 0.22 ? 5.2 * Math.random() : 0);
      const tCol = Math.min(1, radius / 13.5);
      if (tCol < 0.25) tmpCol.lerpColors(cWhite, cCyan, tCol / 0.25);
      else if (tCol < 0.62) tmpCol.lerpColors(cCyan, cBlue, (tCol - 0.25) / 0.37);
      else tmpCol.lerpColors(cViolet, cMagenta, (tCol - 0.62) / 0.38);
    } else if (preset === 'quantum_sphere') {
      if (i < count * 0.78) {
        const idx = i / (count * 0.78);
        const phi = Math.acos(1 - 2 * idx);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;
        const r = 4.6 + (Math.random() - 0.5) * 0.55;
        x = r * Math.sin(phi) * Math.cos(theta);
        y = r * Math.cos(phi);
        z = r * Math.sin(phi) * Math.sin(theta) - 1.6;
        tmpCol.lerpColors(cCyan, cViolet, (Math.cos(phi) + 1) * 0.5);
      } else {
        const angle = Math.random() * Math.PI * 2;
        const r = 6.2 + Math.random() * 3.8;
        x = Math.cos(angle) * r;
        y = (Math.random() - 0.5) * 0.8 + Math.sin(angle * 2) * 1.1;
        z = Math.sin(angle) * r - 1.6;
        tmpCol.lerpColors(cWhite, cMagenta, Math.random());
      }
    } else if (preset === 'dna_helix') {
      // Sweeping 3D Double-Helix Star Chain + transverse base-pair rungs
      const isRung = i % 6 === 0;
      const tH = (u - 0.5) * 18.0;
      const angle = tH * 0.72;
      const rHelix = 3.2;
      if (isRung) {
        const bridge = (Math.random() - 0.5) * 2;
        x = tH * 0.88;
        y = Math.cos(angle) * rHelix * bridge;
        z = Math.sin(angle) * rHelix * bridge - 1.8;
        tmpCol.lerpColors(cWhite, cEmerald, Math.abs(bridge));
      } else {
        const strand = i % 2 === 0 ? 0 : Math.PI;
        const jitter = (Math.random() - 0.5) * 0.55;
        x = tH * 0.88 + jitter * 0.4;
        y = Math.cos(angle + strand) * rHelix + jitter;
        z = Math.sin(angle + strand) * rHelix + jitter - 1.8;
        tmpCol.copy(strand === 0 ? cCyan : cMagenta);
      }
    } else if (preset === 'aurora_ribbon') {
      // 3D Northern-Lights flowing aurora curtains across deep sky
      const curtain = i % 3;
      const s = (Math.random() - 0.5) * 20;
      const h = (Math.random() - 0.5) * 6.5;
      const wave = Math.sin(s * 0.42 + curtain * 2.1) * 2.2;
      x = s;
      y = h + Math.cos(s * 0.28 + curtain) * 1.3 + (curtain - 1) * 1.4;
      z = wave - 3.0 + (curtain - 1) * 2.4;
      const hNorm = Math.max(0, Math.min(1, (h + 3.2) / 6.4));
      if (hNorm < 0.45) tmpCol.lerpColors(cEmerald, cCyan, hNorm / 0.45);
      else tmpCol.lerpColors(cCyan, cViolet, (hNorm - 0.45) / 0.55);
    } else if (preset === 'blackhole_accretion') {
      // Relativistic Black Hole Accretion Disk + Polar Particle Jets!
      if (i < count * 0.84) {
        const r = 2.15 + Math.pow(Math.random(), 1.35) * 9.5;
        const a = Math.random() * Math.PI * 2;
        const thickness = 0.14 + (r - 2.0) * 0.06;
        x = Math.cos(a) * r;
        y = (Math.random() - 0.5) * thickness + Math.sin(a) * 0.45;
        z = Math.sin(a) * r - 2.0;
        const heat = Math.max(0, 1 - (r - 2.15) / 7.2);
        if (heat > 0.65) tmpCol.lerpColors(cAmber, cWhite, (heat - 0.65) / 0.35);
        else tmpCol.lerpColors(cViolet, cAmber, heat / 0.65);
      } else {
        // Polar plasma jets shooting up & down along Y
        const sign = i % 2 === 0 ? 1 : -1;
        const distY = 1.6 + Math.pow(Math.random(), 0.7) * 9.0;
        const spread = 0.12 + distY * 0.085;
        const a = Math.random() * Math.PI * 2;
        x = Math.cos(a) * spread * Math.random();
        y = sign * distY;
        z = Math.sin(a) * spread * Math.random() - 2.0;
        tmpCol.lerpColors(cWhite, cCyan, Math.min(1, distY / 9.0));
      }
    } else if (preset === 'star_waterfall') {
      // 3D Starfall / Meteor Shower cascading vertically through depth
      x = (Math.random() - 0.5) * 20;
      y = (Math.random() - 0.5) * 14;
      z = (Math.random() - 0.5) * 12 - 2.0;
      const lane = Math.abs(Math.sin(x * 0.45));
      tmpCol.lerpColors(cBlue, lane > 0.6 ? cWhite : cCyan, Math.random());
    } else if (preset === 'cyber_cube') {
      // Nested Rotating 3D Hypercube Lattice Matrix
      const gridN = Math.max(8, Math.round(Math.cbrt(count)));
      const ix = i % gridN;
      const iy = Math.floor(i / gridN) % gridN;
      const iz = Math.floor(i / (gridN * gridN)) % gridN;
      // Emphasize outer shell + inner core lattice
      const scale = 8.4;
      x = (ix / (gridN - 1) - 0.5) * scale;
      y = (iy / (gridN - 1) - 0.5) * scale;
      z = (iz / (gridN - 1) - 0.5) * scale - 2.0;
      const edgeDist = Math.max(Math.abs(x), Math.abs(y), Math.abs(z + 2.0)) / (scale * 0.5);
      tmpCol.lerpColors(cViolet, cCyan, Math.min(1, edgeDist));
    } else if (preset === 'tidal_ring') {
      const band = i % 3;
      const baseR = band === 0 ? 3.2 : band === 1 ? 5.6 : 8.4;
      const angle = Math.random() * Math.PI * 2;
      const r = baseR + (Math.random() - 0.5) * (0.7 + band * 0.45);
      x = Math.cos(angle) * r;
      y = (Math.random() - 0.5) * (0.45 + band * 0.24) + Math.sin(angle * 2) * 0.65;
      z = Math.sin(angle) * r - 1.4;
      tmpCol.copy(band === 0 ? cCyan : band === 1 ? cBlue : cViolet);
    } else if (preset === 'sound_contour') {
      const side = Math.ceil(Math.sqrt(count));
      const row = Math.floor(i / side);
      const col = i % side;
      const gx = (col / Math.max(1, side - 1) - 0.5) * 20;
      const gz = (row / Math.max(1, side - 1) - 0.5) * 15;
      x = gx;
      y = -2.4 + Math.sin(gx * 0.45) * Math.cos(gz * 0.45) * 0.7;
      z = gz - 1.8;
      tmpCol.lerpColors(cBlue, cCyan, Math.max(0, Math.min(1, 0.5 + Math.sin(gx * 0.3) * 0.5)));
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
        z = (lum - 0.4) * 3.4 - 2.4;
        tmpCol.setRGB(Math.min(1, R * 1.15 + 0.12), Math.min(1, G * 1.15 + 0.12), Math.min(1, B * 1.2 + 0.18));
      } else {
        z = Math.sin(x * 0.5) * Math.cos(y * 0.5) * 1.4 - 2.4;
        tmpCol.lerpColors(cCyan, cViolet, u);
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
    renderer.setClearColor(0x03050c, propsRef.current.transparentBg ? 0 : 1);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    if (!propsRef.current.transparentBg) {
      scene.fog = new THREE.FogExp2(0x03050c, 0.022);
    }

    const camera = new THREE.PerspectiveCamera(
      54,
      (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight),
      0.1,
      200
    );
    camera.position.set(0, 0.2, 10.6);

    // SEPARATED 3D GROUPS: Particle Universe vs 3D Spatial Lyrics & Right-Side Vinyl!
    // Allows completely independent mouse interaction (split mode) OR unified linked orbit!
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
      uPointer3D: { value: new THREE.Vector3(999, 999, 999) },
      uPointerActive: { value: 0 },
      uShockOrigin: { value: new THREE.Vector3(0, 0, 0) },
      uShockRadius: { value: 100 },
      uShockStrength: { value: 0 },
    };

    // 1. Deep Background Starfield (hidden when transparent overlay on user photo)
    const bgCount = qualityTier === 'ultra' ? 2000 : qualityTier === 'balanced' ? 1100 : 450;
    const bgPos = new Float32Array(bgCount * 3);
    const bgCol = new Float32Array(bgCount * 3);
    const bgSize = new Float32Array(bgCount);
    const bgPhase = new Float32Array(bgCount);
    for (let i = 0; i < bgCount; i++) {
      const r = 18 + Math.random() * 42;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      bgPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      bgPos[i * 3 + 1] = r * Math.cos(phi);
      bgPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta) - 8;
      const tint = Math.random();
      bgCol[i * 3] = 0.58 + tint * 0.38;
      bgCol[i * 3 + 1] = 0.74 + tint * 0.24;
      bgCol[i * 3 + 2] = 0.96;
      bgSize[i] = 0.055 + Math.random() * 0.11;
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

    // 2. Primary Interactive 3D Audio-Reactive Particle Cloud (10 formations!)
    const count = qualityTier === 'ultra' ? 5400 : qualityTier === 'balanced' ? 3000 : 1400;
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
      pSizes[i] = 0.08 + Math.pow(Math.random(), 2.2) * 0.23;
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

    // Delicate orbital rings belonging to particleGroup
    const ringGeo1 = new THREE.TorusGeometry(6.4, 0.006, 8, 128);
    const ringMat1 = new THREE.MeshBasicMaterial({
      color: 0x6fe8ff,
      transparent: true,
      opacity: 0.16,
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
      color: 0x0b1228,
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
    });
    vinylDiscGroup.add(new THREE.Mesh(discBodyGeo, discBodyMat));

    // Vinyl concentric micro-grooves
    const grooveGeo = new THREE.RingGeometry(1.12, 1.15, 72);
    const grooveMat = new THREE.MeshBasicMaterial({
      color: 0x5886c4,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
    });
    vinylDiscGroup.add(new THREE.Mesh(grooveGeo, grooveMat));

    const grooveGeo2 = new THREE.RingGeometry(1.48, 1.51, 72);
    vinylDiscGroup.add(new THREE.Mesh(grooveGeo2, grooveMat));

    const discRimGeo = new THREE.TorusGeometry(1.83, 0.024, 12, 96);
    const discRimMat = new THREE.MeshBasicMaterial({
      color: 0x7ce8ff,
      transparent: true,
      opacity: 0.72,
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

    // ---- SEPARATED MOUSE / POINTER INTERACTION CONTROLLER ----
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2(99, 99);
    const pointerPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const pointerWorld = new THREE.Vector3(999, 999, 999);
    const pointerLocal = new THREE.Vector3(999, 999, 999);

    const state = {
      // Independent Particle Universe camera/rotation
      pTargetYaw: 0,
      pTargetPitch: 0,
      pCurYaw: 0,
      pCurPitch: 0,
      pTargetZ: 0,
      pCurZ: 0,
      // Independent 3D Lyrics rotation & depth zoom!
      lTargetYaw: 0,
      lTargetPitch: 0,
      lCurYaw: 0,
      lCurPitch: 0,
      lTargetZ: 0,
      lCurZ: 0,

      hoverX: 0,
      hoverY: 0,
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

    const triggerShockwave = (worldPoint: THREE.Vector3) => {
      const localPt = particleGroup.worldToLocal(worldPoint.clone());
      sharedUniforms.uShockOrigin.value.copy(localPt);
      sharedUniforms.uShockRadius.value = 0.01;
      sharedUniforms.uShockStrength.value = 1.0;
    };

    const reset3dView = () => {
      state.pTargetYaw = 0;
      state.pTargetPitch = 0;
      state.pTargetZ = 0;
      state.lTargetYaw = 0;
      state.lTargetPitch = 0;
      state.lTargetZ = 0;
    };

    const onPointerMove = (e: PointerEvent) => {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      const nx = (e.clientX / w) * 2 - 1;
      const ny = -(e.clientY / h) * 2 + 1;
      pointerNdc.set(nx, ny);
      state.hoverX = nx;
      state.hoverY = ny;
      state.pointerInside = true;

      if (state.draggingTarget) {
        const dx = e.clientX - state.lastX;
        const dy = e.clientY - state.lastY;
        if (Math.hypot(e.clientX - state.downX, e.clientY - state.downY) > 5) {
          state.dragMoved = true;
        }
        state.lastX = e.clientX;
        state.lastY = e.clientY;

        if (state.draggingTarget === 'particles' || state.draggingTarget === 'both') {
          state.pTargetYaw = Math.max(-1.45, Math.min(1.45, state.pTargetYaw + dx * 0.0055));
          state.pTargetPitch = Math.max(-0.85, Math.min(0.85, state.pTargetPitch + dy * 0.0044));
        }
        if (state.draggingTarget === 'lyrics' || state.draggingTarget === 'both') {
          state.lTargetYaw = Math.max(-0.95, Math.min(0.95, state.lTargetYaw + dx * 0.0045));
          state.lTargetPitch = Math.max(-0.55, Math.min(0.55, state.lTargetPitch + dy * 0.0038));
        }
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || isInteractiveUiTarget(e.target)) return;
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
        // Split Mode: dragging on 3D lyrics moves lyrics independently; dragging empty space spins particles independently!
        raycaster.setFromCamera(pointerNdc, camera);
        const overLyrics =
          propsRef.current.showLyricsIn3D &&
          lyricsGroup.visible &&
          raycaster.intersectObject(lyricHitZone, false).length > 0;
        state.draggingTarget = overLyrics ? 'lyrics' : 'particles';
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!state.draggingTarget) return;
      const wasClick = !state.dragMoved;
      state.draggingTarget = null;

      if (wasClick && !isInteractiveUiTarget(e.target)) {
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
      const delta = -e.deltaY * 0.0045;
      if (mode === 'split' && state.hoveringLyricZone) {
        state.lTargetZ = Math.max(-3.5, Math.min(3.2, state.lTargetZ + delta));
      } else if (mode === 'linked') {
        state.pTargetZ = Math.max(-4.2, Math.min(3.8, state.pTargetZ + delta));
        state.lTargetZ = Math.max(-3.2, Math.min(3.0, state.lTargetZ + delta * 0.85));
      } else {
        state.pTargetZ = Math.max(-4.5, Math.min(4.2, state.pTargetZ + delta));
      }
    };

    const onResetEvent = () => reset3dView();
    const onPointerLeave = () => {
      state.pointerInside = false;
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
        interactionMode: iMode,
        transparentBg: isTransBg,
        motion: mot,
        coverImageUrl: curCover,
      } = propsRef.current;

      renderer.setClearColor(0x03050c, isTransBg ? 0 : 1);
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

      // Update SEPARATED Particle Group vs 3D Lyrics Group smoothly!
      const pParallaxY = state.hoverX * 0.24;
      const pParallaxX = -state.hoverY * 0.14;
      state.pCurYaw += (state.pTargetYaw + pParallaxY - state.pCurYaw) * 0.085;
      state.pCurPitch += (state.pTargetPitch + pParallaxX - state.pCurPitch) * 0.085;
      state.pCurZ += (state.pTargetZ - state.pCurZ) * 0.09;

      particleGroup.rotation.y = state.pCurYaw + Math.sin(t * 0.12 * mot) * 0.06;
      particleGroup.rotation.x = state.pCurPitch + Math.cos(t * 0.1 * mot) * 0.03;
      particleGroup.position.z = state.pCurZ;

      bgPoints.rotation.y = state.pCurYaw * 0.35 + t * 0.01 * mot;
      bgPoints.rotation.x = state.pCurPitch * 0.3;

      // Independent Lyrics Group transform (stays super calm in split / particles_only mode!)
      const lParallaxScale = iMode === 'particles_only' ? 0 : iMode === 'split' ? 0.04 : 0.18;
      state.lCurYaw += (state.lTargetYaw + state.hoverX * lParallaxScale - state.lCurYaw) * 0.09;
      state.lCurPitch += (state.lTargetPitch - state.hoverY * lParallaxScale - state.lCurPitch) * 0.09;
      state.lCurZ += (state.lTargetZ - state.lCurZ) * 0.09;

      lyricsGroup.rotation.y = state.lCurYaw;
      lyricsGroup.rotation.x = state.lCurPitch;
      lyricsGroup.position.z = state.lCurZ;

      // Project 3D cursor into particleGroup local coordinates for magnetic swirl
      raycaster.setFromCamera(pointerNdc, camera);
      if (state.pointerInside && raycaster.ray.intersectPlane(pointerPlane, pointerWorld)) {
        pointerLocal.copy(particleGroup.worldToLocal(pointerWorld.clone()));
        sharedUniforms.uPointer3D.value.copy(pointerLocal);
        sharedUniforms.uPointerActive.value += (1 - sharedUniforms.uPointerActive.value) * 0.16;
      } else {
        sharedUniforms.uPointerActive.value *= 0.9;
      }

      if (sharedUniforms.uShockStrength.value > 0.005) {
        sharedUniforms.uShockRadius.value += dt * 11.5;
        sharedUniforms.uShockStrength.value *= 0.935;
      } else {
        sharedUniforms.uShockStrength.value = 0;
      }

      sharedUniforms.uTime.value = t;
      sharedUniforms.uBass.value = audio.bass;

      // Animate 10 Particle Formations with real-time FFT + 3D mouse magnetic vortex!
      const posAttr = mainGeo.getAttribute('position') as THREE.BufferAttribute;
      const colAttr = mainGeo.getAttribute('aColor') as THREE.BufferAttribute;
      const pActive = sharedUniforms.uPointerActive.value > 0.08;
      const px = pointerLocal.x;
      const py = pointerLocal.y;
      const pz = pointerLocal.z;

      const isContour = activePreset === 'sound_contour';
      const isWaterfall = activePreset === 'star_waterfall';
      const isAurora = activePreset === 'aurora_ribbon';
      const isBlackhole = activePreset === 'blackhole_accretion';
      const isCube = activePreset === 'cyber_cube';
      const isDna = activePreset === 'dna_helix';

      const spinSpeed = isBlackhole
        ? 0.55 * mot
        : isCube
          ? 0.28 * mot
          : isDna
            ? 0.22 * mot
            : activePreset === 'nebula_vortex'
              ? 0.18 * mot
              : 0.14 * mot;

      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        let tx = targetPos[i3];
        let ty = targetPos[i3 + 1];
        let tz = targetPos[i3 + 2];

        if (isWaterfall) {
          // Cascading galaxy meteor rain!
          const fallSpeed = (2.4 + (i % 5) * 0.65 + audio.energy * 3.2) * mot;
          let fy = ty - ((t * fallSpeed + pPhases[i] * 2) % 14);
          if (fy < -7) fy += 14;
          ty = fy;
          tx += Math.sin(t * 0.8 + pPhases[i]) * 0.18;
        } else if (isAurora) {
          ty += Math.sin(tx * 0.45 + t * 1.4 * mot + pPhases[i] * 0.4) * (0.42 + audio.mid * 1.1);
          tz += Math.cos(tx * 0.32 - t * 0.9 * mot) * (0.55 + audio.bass * 0.9);
        } else if (isContour) {
          const binIdx = Math.min(180, Math.floor((Math.abs(tx) / 10) * 140));
          const fft = (audio.bins[binIdx] ?? 0) / 255;
          ty +=
            Math.sin(tx * 0.55 + t * 1.1 * mot) * Math.cos(tz * 0.5 - t * 0.75 * mot) * (0.45 + audio.bass * 1.1) +
            fft * 1.85;
        } else if (isDna) {
          const ang = t * spinSpeed;
          const ca = Math.cos(ang);
          const sa = Math.sin(ang);
          const ry = ty * ca - (tz + 1.8) * sa;
          const rz = ty * sa + (tz + 1.8) * ca - 1.8;
          ty = ry * (1 + audio.bass * 0.16);
          tz = rz;
        } else {
          const ang = t * spinSpeed * (isBlackhole ? 0.8 + 2.2 / (1 + Math.hypot(tx, tz + 2.0)) : 0.55 + (i % 7) * 0.08);
          const ca = Math.cos(ang);
          const sa = Math.sin(ang);
          const rx = tx * ca - tz * sa;
          const rz = tx * sa + tz * ca;
          const pulse = 1 + audio.bass * 0.15 + Math.sin(t * 1.1 + pPhases[i]) * 0.03 * mot;
          tx = rx * pulse;
          ty = ty * pulse + Math.sin(t * 0.9 + pPhases[i]) * (0.14 + audio.mid * 0.34) * mot;
          tz = rz * pulse;
        }

        velPos[i3] += (tx - curPos[i3]) * 0.06;
        velPos[i3 + 1] += (ty - curPos[i3 + 1]) * 0.06;
        velPos[i3 + 2] += (tz - curPos[i3 + 2]) * 0.06;

        // Interactive 3D Mouse Magnetic Swirl (never suppressed even when lyrics are locked!)
        if (pActive && state.draggingTarget !== 'lyrics') {
          const dx = curPos[i3] - px;
          const dy = curPos[i3 + 1] - py;
          const dz = curPos[i3 + 2] - pz;
          const dSq = dx * dx + dy * dy + dz * dz;
          if (dSq < 12.2 && dSq > 0.001) {
            const dist = Math.sqrt(dSq);
            const force = (1 - dist / 3.5) * 0.18;
            velPos[i3] += (dx / dist) * force * 0.72 - (dy / dist) * force * 0.9;
            velPos[i3 + 1] += (dy / dist) * force * 0.72 + (dx / dist) * force * 0.9;
            velPos[i3 + 2] += (dz / dist) * force * 0.55;
          }
        }

        velPos[i3] *= 0.84;
        velPos[i3 + 1] *= 0.84;
        velPos[i3 + 2] *= 0.84;

        curPos[i3] += velPos[i3];
        curPos[i3 + 1] += velPos[i3 + 1];
        curPos[i3 + 2] += velPos[i3 + 2];

        curCol[i3] += (targetCol[i3] - curCol[i3]) * 0.065;
        curCol[i3 + 1] += (targetCol[i3 + 1] - curCol[i3 + 1]) * 0.065;
        curCol[i3 + 2] += (targetCol[i3 + 2] - curCol[i3 + 2]) * 0.065;
      }
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;

      ring1.rotation.z = t * 0.14 * mot;
      ring1.scale.setScalar(1 + audio.bass * 0.11);

      // ---- 3D Spatial Lyrics + LARGE RIGHT-SIDE 3D VINYL COVER ----
      lyricsGroup.visible = wantLyrics;
      const isVinylMode = wantLyrics && storeState.settings.visual.stageLayout === 'vinyl';
      vinylGroup.visible = isVinylMode;

      if (isVinylMode) {
        // Placed prominently on the RIGHT, large & luminous, tilting gently with lyricsGroup!
        vinylGroup.position.set(3.45, 0.12 + Math.sin(t * 1.1) * 0.08, 0.45 + state.lCurZ * 0.5);
        vinylGroup.rotation.y = -0.24 + state.lCurYaw * 0.45 + Math.sin(t * 0.4) * 0.05;
        vinylGroup.rotation.x = state.lCurPitch * 0.35;
        if (storeState.playing) {
          vinylDiscGroup.rotation.z -= dt * 0.48;
        }
        discRim.scale.setScalar(1 + audio.bass * 0.06);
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

        // Raycast hover check on lyrics hit zone & individual lyric planes
        state.hoveredSlotIdx = -1;
        state.hoveringLyricZone = false;
        if (state.pointerInside && !state.draggingTarget) {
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
          state.draggingTarget ? 'grabbing' : state.hoveredSlotIdx >= 0 ? 'pointer' : 'grab';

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
                : '拖空白处旋转粒子 · 拖歌词区调歌词视角',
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
          const targetY = -delta * (isVinylMode ? 1.15 : 1.32) + (isActive ? Math.sin(t * 1.3) * 0.04 : 0);
          const targetZ = isActive ? 0.65 + audio.bass * 0.22 : -0.8 - Math.pow(absD, 1.3) * 1.1;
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
