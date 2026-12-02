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
  { id: 'nebula_vortex', name: '星云漩涡', sub: '三臂鎏金星海' },
  { id: 'blackhole_accretion', name: '黑洞吸积盘', sub: '视界光环与引力透镜' },
  { id: 'cover_particles', name: '封面浮雕', sub: '专辑封面 3D 微粒韵律声浪' },
  { id: 'quantum_sphere', name: '量子球体', sub: '谐振球壳与能级环' },
  { id: 'dna_helix', name: '双螺旋星链', sub: '3D 量子生命螺旋' },
  { id: 'aurora_ribbon', name: '极光丝带', sub: '流动光幕丝绸' },
  { id: 'star_waterfall', name: '星瀑流星雨', sub: '银河纵深光瀑' },
  { id: 'cyber_cube', name: '超立方矩阵', sub: '双层晶格棱线立方体' },
  { id: 'tidal_ring', name: '星环轨道', sub: '土星核与三层尘环' },
  { id: 'sound_contour', name: '声波地形', sub: 'FFT 3D 发光波浪海' },
];

interface SpatialParticleUniverseProps {
  preset: StartidePreset;
  active: boolean;
  showLyricsIn3D: boolean;
  interactionMode: SpatialInteractionMode;
  transparentBg?: boolean;
  motion: number;
  qualityTier: QualityTier;
  coverImageUrl: string;
  themeAccent?: string;
}

const PARTICLE_VERT = `
attribute float aSize;
attribute float aPhase;
attribute vec3 aColor;
uniform float uTime;
uniform float uPixelRatio;
uniform float uBass;
uniform float uCoverMode;
uniform vec3 uShockOrigin;
uniform float uShockRadius;
uniform float uShockStrength;
varying vec3 vColor;
varying float vAlpha;
varying float vGlow;
varying float vCoverMode;

void main() {
  vec3 pos = position;

  float sDist = distance(pos, uShockOrigin);
  float sWave = exp(-pow(abs(sDist - uShockRadius) * 1.05, 2.0)) * uShockStrength;
  if (sWave > 0.001 && sDist > 0.001) {
    pos += normalize(pos - uShockOrigin) * sWave * 0.72;
  }

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float depthScale = 305.0 / max(1.6, -mvPosition.z);
  float twinkle = mix(0.86 + 0.14 * sin(uTime * 0.65 + aPhase), 1.0, uCoverMode);
  float baseMul = mix(1.0 + uBass * 0.16, 1.55 + uBass * 0.08, uCoverMode);
  float size = aSize * (baseMul + sWave * 0.85) * twinkle;

  gl_PointSize = clamp(size * depthScale * uPixelRatio, 1.6, 54.0);
  gl_Position = projectionMatrix * mvPosition;

  vColor = mix(aColor, vec3(1.0, 0.96, 0.86), clamp(sWave * 0.78, 0.0, 0.9));
  float depthFade = smoothstep(54.0, 5.0, -mvPosition.z);
  vAlpha = mix(clamp((0.46 + 0.54 * twinkle) * depthFade, 0.12, 0.96), 0.96, uCoverMode);
  vGlow = clamp(sWave, 0.0, 1.0);
  vCoverMode = uCoverMode;
}
`;

const PARTICLE_FRAG = `
varying vec3 vColor;
varying float vAlpha;
varying float vGlow;
varying float vCoverMode;

void main() {
  vec2 uv = gl_PointCoord - vec2(0.5);
  float d = length(uv);
  if (d > 0.5) discard;

  float core = smoothstep(0.5, mix(0.04, 0.18, vCoverMode), d);
  float hot = pow(smoothstep(0.30, 0.0, d), 2.3);
  vec3 starCol = vColor * (0.88 + vGlow * 0.62) + vec3(1.0, 0.97, 0.9) * hot * 0.72;
  vec3 coverCol = vColor * (1.02 + vGlow * 0.45);
  vec3 col = mix(starCol, coverCol, vCoverMode);
  float alpha = pow(core, mix(1.6, 1.05, vCoverMode)) * vAlpha;
  gl_FragColor = vec4(col, alpha);
}
`;

// Volumetric translucent gravitational core shader — blends organically over BOTH dark space AND scenic photos!
const BLACKHOLE_CORE_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const BLACKHOLE_CORE_FRAG = `
uniform float uTime;
uniform float uBass;
uniform float uTransparentBg;
uniform vec3 uAccent;
varying vec2 vUv;

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);

  // Subtle relativistic Doppler brightening on approaching left limb
  float doppler = 0.8 + 0.28 * cos(ang + 0.65);

  // Organic swirling plasma turbulence inside the gravitational photon sphere
  float swirl1 = 0.5 + 0.5 * sin(ang * 3.0 - uTime * 0.55 + r * 11.0);
  float swirl2 = 0.5 + 0.5 * cos(ang * 5.0 + uTime * 0.38 - r * 14.0);
  float plasma = mix(swirl1, swirl2, 0.45);

  // Soft translucent obsidian-indigo gravity well (NEVER a harsh opaque pitch-black sticker!)
  float wellMask = smoothstep(0.46, 0.08, r);
  float wellAlpha = wellMask * mix(0.76, 0.46, uTransparentBg);

  // Incandescent double photon ring & gravitational lensing bloom
  float innerRing = exp(-pow((r - 0.41) * 14.5, 2.0)) * (0.85 + 0.35 * plasma + uBass * 0.22) * doppler;
  float outerLens = exp(-pow((r - 0.51) * 7.2, 2.0)) * (0.48 + 0.28 * swirl2) * doppler;
  float corona = smoothstep(0.98, 0.38, r) * (0.24 + 0.14 * plasma);

  // Faint golden dust wisps curving softly across the translucent dark core
  float innerVeil = wellMask * (0.06 + 0.07 * plasma) * smoothstep(0.04, 0.38, r);

  vec3 colCore = vec3(0.04, 0.03, 0.06) + uAccent * innerVeil * 1.4;
  vec3 colHot = mix(uAccent, vec3(1.0, 0.96, 0.86), 0.72);
  vec3 colAmber = mix(vec3(0.86, 0.42, 0.14), uAccent, 0.58);

  vec3 glowCol = colHot * innerRing * 1.25 + colAmber * (outerLens * 0.95 + corona * 0.72);
  float glowAlpha = clamp(innerRing * 0.92 + outerLens * 0.56 + corona * 0.34, 0.0, 0.92);

  // Smoothly composite translucent core + glowing relativistic photon aura
  float outAlpha = clamp(max(wellAlpha, glowAlpha) * smoothstep(1.0, 0.84, r), 0.0, 0.94);
  vec3 finalCol = mix(colCore, glowCol, clamp(glowAlpha * 1.15, 0.0, 1.0));
  gl_FragColor = vec4(finalCol, outAlpha);
}
`;

// Tilted volumetric swirling accretion disk plane (additive plasma streaks + concentric golden bands)
const BLACKHOLE_DISK_FRAG = `
uniform float uTime;
uniform float uBass;
uniform vec3 uAccent;
varying vec2 vUv;

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  if (r < 0.21 || r > 0.98) discard;
  float ang = atan(p.y, p.x);

  // Multi-arm logarithmic spiral plasma bands
  float spiralA = 0.5 + 0.5 * sin(ang * 2.0 - log(max(r, 0.05)) * 9.5 - uTime * 0.48);
  float spiralB = 0.5 + 0.5 * sin(ang * 4.0 - log(max(r, 0.05)) * 14.0 - uTime * 0.32 + 1.4);
  float rings = 0.5 + 0.5 * sin(r * 34.0 - uTime * 0.4);
  float density = (0.45 + 0.55 * spiralA) * (0.62 + 0.38 * spiralB) * (0.72 + 0.28 * rings);

  // Radial envelope: luminous inner ISCO edge fading smoothly to gossamer outer wisps
  float innerFade = smoothstep(0.21, 0.30, r);
  float outerFade = pow(smoothstep(0.98, 0.28, r), 1.65);
  float doppler = 0.78 + 0.30 * cos(ang + 0.55);

  float heat = smoothstep(0.86, 0.24, r);
  vec3 colInner = mix(uAccent, vec3(1.0, 0.95, 0.84), 0.78);
  vec3 colMid = mix(vec3(0.95, 0.62, 0.24), uAccent, 0.52);
  vec3 colOuter = vec3(0.55, 0.24, 0.14);

  vec3 col = heat > 0.55
    ? mix(colMid, colInner, (heat - 0.55) / 0.45)
    : mix(colOuter, colMid, heat / 0.55);

  float alpha = innerFade * outerFade * density * doppler * (0.46 + uBass * 0.16);
  gl_FragColor = vec4(col * (0.95 + heat * 0.45), clamp(alpha, 0.0, 0.72));
}
`;

// Ultra-HD 36,864-particle GPU 3D Album Cover Flat Silk Acoustic Wave (smooth rhythmic music waves, zero eerie face distortion!)
const COVER_RELIEF_VERT = `
attribute vec3 aColor;
attribute float aLuma;
attribute float aSeed;
uniform float uTime;
uniform float uMotion;
uniform float uBass;
uniform float uMid;
uniform float uPixelRatio;
uniform float uViewportHeight;
uniform float uCellWorld;
uniform float uHalfSize;
uniform vec3 uShockOrigin;
uniform float uShockRadius;
uniform float uShockStrength;
varying vec3 vColor;
varying float vSparkle;
varying vec2 vPlaneUv;

void main() {
  vec2 uvPlane = position.xy / max(0.001, uHalfSize); // -1..1 across square cover
  vPlaneUv = uvPlane;

  // Smooth continuous flat-plane acoustic silk wave dancing to the music rhythm (NO luminance face warping!)
  float distC = length(uvPlane);
  float beatAmp = 0.08 + uBass * 0.44 + uMid * 0.16;
  float waveA = sin(uvPlane.x * 3.1 - uTime * 1.55 * uMotion + uvPlane.y * 0.9) * beatAmp;
  float waveB = cos(uvPlane.y * 2.6 + uTime * 1.12 * uMotion - uvPlane.x * 0.7) * (beatAmp * 0.58);
  float radialRipple = sin(distC * 5.6 - uTime * 2.25 * uMotion) * (0.035 + uBass * 0.22);
  float waveZ = waveA + waveB + radialRipple;

  vec3 localPos = vec3(position.x, position.y, waveZ);

  // Subtle floating breath sway (keeps portrait proud, readable, and graceful!)
  float swayAng = sin(uTime * 0.26 * uMotion) * 0.055;
  float ca = cos(swayAng);
  float sa = sin(swayAng);
  vec3 pos = vec3(
    localPos.x * ca - localPos.z * sa,
    localPos.y + sin(uTime * 0.48 * uMotion) * 0.035,
    localPos.x * sa + localPos.z * ca - 1.35
  );

  // Interactive single-click 3D liquid shockwave radiating across the silk particle sheet
  float sDist = distance(pos, uShockOrigin);
  float sWave = exp(-pow(abs(sDist - uShockRadius) * 1.2, 2.0)) * uShockStrength;
  if (sWave > 0.001 && sDist > 0.001) {
    vec3 dir = normalize(pos - uShockOrigin);
    pos += dir * sWave * 0.36 + vec3(0.0, 0.0, sWave * 0.52);
  }

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float dist = max(1.4, -mvPosition.z);
  // Exact perspective projection of cell size so 192x192 micro-particles render crystal-clear with rhythmic sparkle!
  float cellPx = (uCellWorld / (1.01905 * dist)) * uViewportHeight * uPixelRatio;
  float crestBoost = 1.0 + clamp(waveZ * 0.22, -0.06, 0.16);
  float sizeScale = 1.14 * crestBoost + sWave * 0.48;
  gl_PointSize = clamp(cellPx * sizeScale, 1.8, 26.0);
  gl_Position = projectionMatrix * mvPosition;

  // Subtle crest sheen light catches the rhythmic waves naturally like silk
  float waveSheen = clamp(waveZ * 0.24, 0.0, 0.18);
  vColor = mix(aColor * (1.0 + waveSheen), vec3(1.0, 0.97, 0.9), clamp(sWave * 0.62, 0.0, 0.75));
  vSparkle = clamp(sWave + waveSheen + 0.04 * sin(uTime * 1.1 + aSeed * 6.283), 0.0, 1.0);
}
`;

const COVER_RELIEF_FRAG = `
varying vec3 vColor;
varying float vSparkle;
varying vec2 vPlaneUv;

void main() {
  // Smooth rounded-rectangle framing so the floating cover tapestry has refined Apple-style corners
  vec2 q = abs(vPlaneUv) - vec2(0.84, 0.84);
  float boxDist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.14;
  float frameAlpha = 1.0 - smoothstep(-0.02, 0.025, boxDist);
  if (frameAlpha <= 0.01) discard;

  vec2 uv = gl_PointCoord - vec2(0.5);
  float d = length(uv);
  if (d > 0.5) discard;
  float edge = smoothstep(0.5, 0.22, d);
  vec3 col = vColor * (1.02 + vSparkle * 0.18);
  gl_FragColor = vec4(col, edge * frameAlpha * 0.96);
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

function parseHexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '#e6c37a').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return [230, 195, 122];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function renderAlbumSleeveCanvas(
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
  const rad = 42;
  ctx.beginPath();
  ctx.roundRect(14, 14, S - 28, S - 28, rad);
  ctx.clip();

  if (img && img.naturalWidth > 0) {
    const scale = Math.max((S - 28) / img.naturalWidth, (S - 28) / img.naturalHeight);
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
    ctx.fillText((artist || 'MeloHarbor').slice(0, 20), S / 2, S * 0.86);
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.45)`;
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
    accentHex: string;
  }
): void {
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
    ctx.fillStyle = params.isActive ? `rgba(${ar}, ${ag}, ${ab}, 0.85)` : 'rgba(218, 212, 200, 0.46)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = 12;
    ctx.fillText(romaText, W / 2, centerY - fontSize * 0.72);
  }

  ctx.font = `${params.isActive ? '600' : '400'} ${fontSize}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;

  if (params.isActive) {
    ctx.shadowColor = params.isHovered
      ? `rgba(${ar}, ${ag}, ${ab}, 0.78)`
      : `rgba(${ar}, ${ag}, ${ab}, 0.45)`;
    ctx.shadowBlur = 28;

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
          ctx.fillStyle = '#fffdf8';
          ctx.fillText(word.text, cursorX, centerY);
        } else if (pct <= 0) {
          ctx.fillStyle = 'rgba(235, 228, 214, 0.36)';
          ctx.fillText(word.text, cursorX, centerY);
        } else {
          const grad = ctx.createLinearGradient(cursorX, 0, cursorX + wWidth, 0);
          grad.addColorStop(0, '#fffdf8');
          grad.addColorStop(Math.max(0.01, pct), `rgb(${ar}, ${ag}, ${ab})`);
          grad.addColorStop(Math.min(0.99, pct + 0.04), 'rgba(235, 228, 214, 0.36)');
          grad.addColorStop(1, 'rgba(235, 228, 214, 0.36)');
          ctx.fillStyle = grad;
          ctx.fillText(word.text, cursorX, centerY);
        }
        cursorX += wWidth;
      }
      ctx.textAlign = 'center';
    } else {
      const grad = ctx.createLinearGradient(W * 0.2, 0, W * 0.8, 0);
      grad.addColorStop(0, '#fffaf0');
      grad.addColorStop(0.5, '#ffffff');
      grad.addColorStop(1, `rgb(${Math.min(255, ar + 30)}, ${Math.min(255, ag + 30)}, ${Math.min(255, ab + 30)})`);
      ctx.fillStyle = grad;
      ctx.fillText(mainText, W / 2, centerY);
    }

    const lineW = Math.min(W * 0.38, Math.max(150, ctx.measureText(mainText).width * 0.38));
    const barGrad = ctx.createLinearGradient(W / 2 - lineW / 2, 0, W / 2 + lineW / 2, 0);
    barGrad.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, 0)`);
    barGrad.addColorStop(0.5, `rgba(${ar}, ${ag}, ${ab}, 0.82)`);
    barGrad.addColorStop(1, `rgba(${ar}, ${ag}, ${ab}, 0)`);
    ctx.shadowBlur = 12;
    ctx.fillStyle = barGrad;
    ctx.fillRect(W / 2 - lineW / 2, centerY + fontSize * 0.64, lineW, 2.5);
  } else {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
    ctx.shadowBlur = 16;
    ctx.fillStyle = params.isHovered
      ? `rgba(${Math.min(255, ar + 40)}, ${Math.min(255, ag + 40)}, ${Math.min(255, ab + 40)}, 0.95)`
      : 'rgba(235, 230, 220, 0.52)';
    ctx.fillText(mainText, W / 2, centerY);
  }

  if (subText) {
    ctx.font = `400 ${params.isActive ? 32 : 24}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;
    ctx.fillStyle = params.isActive ? `rgba(${Math.min(255, ar + 45)}, ${Math.min(255, ag + 45)}, ${Math.min(255, ab + 45)}, 0.86)` : 'rgba(205, 200, 190, 0.45)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = 12;
    ctx.fillText(subText, W / 2, centerY + fontSize * 0.92);
  }

  ctx.restore();
}

function rotatePointX(y: number, z: number, angle: number): [number, number] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [y * c - z * s, y * s + z * c];
}

function rotatePointZ(x: number, y: number, angle: number): [number, number] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [x * c - y * s, x * s + y * c];
}

function computeFormationTargets(
  preset: StartidePreset,
  count: number,
  outPos: Float32Array,
  outCol: Float32Array,
  accentHex: string,
  coverPixels?: { cols: number; rows: number; data: Uint8ClampedArray } | null
): void {
  const cPure = new THREE.Color('#fffdf7');
  const cAccent = new THREE.Color(accentHex || '#e6c37a');
  const cAccentLight = cAccent.clone().lerp(cPure, 0.48);
  const cAccentDeep = cAccent.clone().multiplyScalar(0.46);
  const cAmberHot = new THREE.Color('#ffb54a');
  const cAmberDeep = new THREE.Color('#b85418');
  const cAurora = new THREE.Color('#9be3c8');
  const tmpCol = new THREE.Color();

  // Precompute 12 edges of unit cube for crisp hypercube wireframe
  const cubeEdges: Array<[[number, number, number], [number, number, number]]> = [
    [[-1, -1, -1], [1, -1, -1]], [[1, -1, -1], [1, 1, -1]], [[1, 1, -1], [-1, 1, -1]], [[-1, 1, -1], [-1, -1, -1]],
    [[-1, -1, 1], [1, -1, 1]], [[1, -1, 1], [1, 1, 1]], [[1, 1, 1], [-1, 1, 1]], [[-1, 1, 1], [-1, -1, 1]],
    [[-1, -1, -1], [-1, -1, 1]], [[1, -1, -1], [1, -1, 1]], [[1, 1, -1], [1, 1, 1]], [[-1, 1, -1], [-1, 1, 1]],
  ];

  for (let i = 0; i < count; i++) {
    const u = i / Math.max(1, count - 1);
    let x = 0;
    let y = 0;
    let z = 0;

    if (preset === 'nebula_vortex') {
      // Sculptural tilted 3-arm Black-Gold Spiral Galaxy (angled cleanly toward viewer!)
      if (i < count * 0.14) {
        // Luminous golden galactic nucleus
        const r = Math.pow(Math.random(), 1.6) * 2.1;
        const a = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        x = r * Math.sin(phi) * Math.cos(a);
        y = r * Math.cos(phi) * 0.45;
        z = r * Math.sin(phi) * Math.sin(a);
        tmpCol.lerpColors(cPure, cAccentLight, r / 2.1);
      } else if (i < count * 0.9) {
        const arms = 3;
        const arm = i % arms;
        const tArm = (i - count * 0.14) / (count * 0.76);
        const radius = 1.5 + Math.pow(tArm, 0.74) * 10.6;
        const spin = radius * 0.42 + (arm / arms) * Math.PI * 2;
        const spread = (Math.random() - 0.5) * (0.28 + radius * 0.085);
        const lx = Math.cos(spin) * radius + spread;
        const ly = (Math.random() - 0.5) * (0.35 + radius * 0.05);
        const lz = Math.sin(spin) * radius + (Math.random() - 0.5) * (0.28 + radius * 0.085);
        // Tilt toward camera so spiral arms look sweeping and iconic
        const [ry, rz] = rotatePointX(ly, lz, 0.68);
        const [rx, ry2] = rotatePointZ(lx, ry, -0.18);
        x = rx;
        y = ry2;
        z = rz - 2.2;
        const tCol = Math.min(1, radius / 11.8);
        if (tCol < 0.35) tmpCol.lerpColors(cPure, cAccent, tCol / 0.35);
        else tmpCol.lerpColors(cAccent, cAccentDeep, (tCol - 0.35) / 0.65);
      } else {
        const a = Math.random() * Math.PI * 2;
        const r = 4.5 + Math.random() * 10.0;
        x = Math.cos(a) * r;
        y = (Math.random() - 0.5) * 7.2;
        z = Math.sin(a) * r * 0.5 - 3.6;
        tmpCol.lerpColors(cAccentLight, cAccentDeep, Math.random());
      }
    } else if (preset === 'blackhole_accretion') {
      // CINEMATIC LUMINOUS ACCRETION DISK:
      // 74% multi-arm logarithmic swirling golden-amber accretion disk + 26% curved gravitational-lensing photon arches
      if (i < count * 0.74) {
        const f = i / (count * 0.74);
        const arm = i % 4;
        const r = 1.65 + Math.pow(f, 1.42) * 7.2;
        const spiralAngle = Math.log(r) * 2.8 + (arm / 4) * Math.PI * 2 + f * Math.PI * 2 * 18;
        const jitterA = (Math.random() - 0.5) * (0.28 + (r - 1.6) * 0.045);
        const a = spiralAngle + jitterA;
        const thickness = 0.06 + Math.pow((r - 1.6) / 7.2, 1.3) * 0.34;
        const lx = Math.cos(a) * r;
        const ly = (Math.random() - 0.5) * thickness;
        const lz = Math.sin(a) * r;
        const [ry, rz] = rotatePointX(ly, lz, 0.44);
        const [rx, ry2] = rotatePointZ(lx, ry, -0.16);
        x = rx;
        y = ry2;
        z = rz - 1.4;
        const heat = Math.max(0, 1 - (r - 1.65) / 6.4);
        if (heat > 0.65) tmpCol.lerpColors(cAccentLight, cPure, (heat - 0.65) / 0.35);
        else if (heat > 0.3) tmpCol.lerpColors(cAmberHot, cAccentLight, (heat - 0.3) / 0.35);
        else tmpCol.lerpColors(cAmberDeep, cAmberHot, heat / 0.3);
      } else {
        // Upper & Lower Curved Gravitational-Lensing Einstein Photon Halos (harmonious crescent arcs)
        const isUpper = i % 2 === 0;
        const rArch = 1.62 + Math.pow(Math.random(), 1.9) * 1.55;
        const theta = (Math.random() * 0.9 + 0.05) * Math.PI;
        const lx = Math.cos(theta) * rArch * 1.12;
        const ly = (isUpper ? 1 : -1) * Math.sin(theta) * rArch * (isUpper ? 1.02 : 0.84);
        const lz = -0.25 - Math.sin(theta) * 0.72 + (Math.random() - 0.5) * 0.2;
        const [rx, ry] = rotatePointZ(lx, ly, -0.16);
        x = rx;
        y = ry;
        z = lz - 1.4;
        const edgeHeat = Math.max(0, 1 - (rArch - 1.62) / 1.55);
        tmpCol.lerpColors(cAccent, cPure, edgeHeat * 0.84);
      }
    } else if (preset === 'cover_particles') {
      // TRUE 1:1 SQUARE HIGH-DEFINITION 3D ALBUM COVER RELIEF!
      const side = Math.ceil(Math.sqrt(count));
      const cx = i % side;
      const cy = Math.floor(i / side);
      const sizeWorld = 7.4;
      x = (cx / Math.max(1, side - 1) - 0.5) * sizeWorld;
      y = -(cy / Math.max(1, side - 1) - 0.5) * sizeWorld;
      if (coverPixels && coverPixels.cols > 0 && coverPixels.rows > 0) {
        const px = Math.min(coverPixels.cols - 1, Math.floor((cx / side) * coverPixels.cols));
        const py = Math.min(coverPixels.rows - 1, Math.floor((cy / side) * coverPixels.rows));
        const pIdx = (py * coverPixels.cols + px) * 4;
        const R = coverPixels.data[pIdx] / 255;
        const G = coverPixels.data[pIdx + 1] / 255;
        const B = coverPixels.data[pIdx + 2] / 255;
        const lum = 0.2126 * R + 0.7152 * G + 0.0722 * B;
        z = (lum - 0.35) * 2.2 - 1.4;
        // Preserve authentic vivid album colors so the cover portrait is crystal clear!
        tmpCol.setRGB(
          Math.min(1, Math.pow(R, 0.9) * 1.08 + 0.04),
          Math.min(1, Math.pow(G, 0.9) * 1.08 + 0.04),
          Math.min(1, Math.pow(B, 0.9) * 1.08 + 0.04)
        );
      } else {
        z = Math.sin(x * 0.55) * Math.cos(y * 0.55) * 0.9 - 1.4;
        tmpCol.lerpColors(cAccentLight, cAccentDeep, u);
      }
    } else if (preset === 'quantum_sphere') {
      // Geodesic Fibonacci Sphere + 2 Crisp Orthogonal Energy Rings
      if (i < count * 0.72) {
        const idx = i / (count * 0.72);
        const phi = Math.acos(1 - 2 * idx);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;
        const r = 3.85 + (Math.random() - 0.5) * 0.14;
        x = r * Math.sin(phi) * Math.cos(theta);
        y = r * Math.cos(phi);
        z = r * Math.sin(phi) * Math.sin(theta) - 1.6;
        tmpCol.lerpColors(cPure, cAccent, (Math.cos(phi) + 1) * 0.5);
      } else {
        const isRingA = i % 2 === 0;
        const angle = (i / (count * 0.28)) * Math.PI * 2;
        const r = isRingA ? 5.65 : 6.45;
        const lx = Math.cos(angle) * r;
        const ly = (Math.random() - 0.5) * 0.12;
        const lz = Math.sin(angle) * r;
        const [ry, rz] = rotatePointX(ly, lz, isRingA ? 0.52 : -0.64);
        const [rx, ry2] = rotatePointZ(lx, ry, isRingA ? 0.28 : -0.35);
        x = rx;
        y = ry2;
        z = rz - 1.6;
        tmpCol.copy(isRingA ? cAccentLight : cAccent);
      }
    } else if (preset === 'dna_helix') {
      const isRung = i % 6 === 0;
      const tH = (u - 0.5) * 16.4;
      const angle = tH * 0.7;
      const rHelix = 2.65;
      let lx = 0;
      let ly = 0;
      let lz = 0;
      if (isRung) {
        const bridge = (Math.random() - 0.5) * 2;
        lx = tH * 0.88;
        ly = Math.cos(angle) * rHelix * bridge;
        lz = Math.sin(angle) * rHelix * bridge;
        tmpCol.lerpColors(cPure, cAccentLight, Math.abs(bridge));
      } else {
        const strand = i % 2 === 0 ? 0 : Math.PI;
        const jitter = (Math.random() - 0.5) * 0.18;
        lx = tH * 0.88;
        ly = Math.cos(angle + strand) * rHelix + jitter;
        lz = Math.sin(angle + strand) * rHelix + jitter;
        tmpCol.copy(strand === 0 ? cPure : cAccent);
      }
      const [rx, ry] = rotatePointZ(lx, ly, 0.22);
      x = rx;
      y = ry;
      z = lz - 1.8;
    } else if (preset === 'aurora_ribbon') {
      const curtain = i % 3;
      const s = (Math.random() - 0.5) * 19.0;
      const h = (Math.random() - 0.5) * 5.6;
      const wave = Math.sin(s * 0.4 + curtain * 2.1) * 2.2;
      x = s;
      y = h + Math.cos(s * 0.26 + curtain) * 1.15 + (curtain - 1) * 1.1;
      z = wave - 3.0 + (curtain - 1) * 2.0;
      const hNorm = Math.max(0, Math.min(1, (h + 2.8) / 5.6));
      if (hNorm < 0.48) tmpCol.lerpColors(cAurora, cAccentLight, hNorm / 0.48);
      else tmpCol.lerpColors(cAccentLight, cAccent, (hNorm - 0.48) / 0.52);
    } else if (preset === 'star_waterfall') {
      x = (Math.random() - 0.5) * 19.0;
      y = (Math.random() - 0.5) * 14.0;
      z = (Math.random() - 0.5) * 10.0 - 2.0;
      const lane = Math.abs(Math.sin(x * 0.45));
      tmpCol.lerpColors(cAccent, lane > 0.55 ? cPure : cAccentLight, Math.random());
    } else if (preset === 'cyber_cube') {
      // Crisp Dual-Nested 3D Tesseract / Wireframe Hypercube (outer edges + inner edges + diagonal struts!)
      const isOuter = i < count * 0.58;
      const isInner = !isOuter && i < count * 0.88;
      let lx = 0;
      let ly = 0;
      let lz = 0;
      if (isOuter || isInner) {
        const edge = cubeEdges[i % cubeEdges.length];
        const tEdge = Math.random();
        const half = isOuter ? 3.55 : 1.75;
        const jitter = (Math.random() - 0.5) * 0.08;
        lx = (edge[0][0] + (edge[1][0] - edge[0][0]) * tEdge) * half + jitter;
        ly = (edge[0][1] + (edge[1][1] - edge[0][1]) * tEdge) * half + jitter;
        lz = (edge[0][2] + (edge[1][2] - edge[0][2]) * tEdge) * half + jitter;
        tmpCol.copy(isOuter ? cAccentLight : cPure);
      } else {
        // 8 diagonal tesseract struts connecting inner & outer corners!
        const cornerIdx = i % 8;
        const sx = cornerIdx & 1 ? 1 : -1;
        const sy = cornerIdx & 2 ? 1 : -1;
        const sz = cornerIdx & 4 ? 1 : -1;
        const tStrut = Math.random();
        const half = 1.75 + tStrut * (3.55 - 1.75);
        lx = sx * half;
        ly = sy * half;
        lz = sz * half;
        tmpCol.lerpColors(cPure, cAccent, tStrut);
      }
      // Isometric 3D tilt so cube geometry is immediately unmistakable!
      const [ry, rz] = rotatePointX(ly, lz, 0.48);
      const [rx, ry2] = rotatePointZ(lx, ry, 0.25);
      x = rx;
      y = ry2;
      z = rz - 1.8;
    } else if (preset === 'tidal_ring') {
      // Iconic Saturn-like Glowing Planet Core + 3 Crisp Steeply Tilted Concentric Rings!
      if (i < count * 0.24) {
        const idx = i / (count * 0.24);
        const phi = Math.acos(1 - 2 * idx);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;
        const r = 1.85;
        x = r * Math.sin(phi) * Math.cos(theta);
        y = r * Math.cos(phi);
        z = r * Math.sin(phi) * Math.sin(theta) - 1.6;
        tmpCol.lerpColors(cPure, cAccent, (Math.cos(phi) + 1) * 0.5);
      } else {
        const band = i % 3;
        const baseR = band === 0 ? 3.2 : band === 1 ? 5.2 : 7.6;
        const angle = (i / count) * Math.PI * 2 * 23 + Math.random() * 0.08;
        const r = baseR + (Math.random() - 0.5) * (0.42 + band * 0.22);
        const lx = Math.cos(angle) * r;
        const ly = (Math.random() - 0.5) * 0.1;
        const lz = Math.sin(angle) * r;
        const [ry, rz] = rotatePointX(ly, lz, 0.62);
        const [rx, ry2] = rotatePointZ(lx, ry, -0.22);
        x = rx;
        y = ry2;
        z = rz - 1.6;
        tmpCol.copy(band === 0 ? cPure : band === 1 ? cAccentLight : cAccent);
      }
    } else {
      // sound_contour: Tilted 3D Perspective Topographic FFT Wave Terrain!
      const side = Math.ceil(Math.sqrt(count));
      const row = Math.floor(i / side);
      const col = i % side;
      const gx = (col / Math.max(1, side - 1) - 0.5) * 18.0;
      const gz = (row / Math.max(1, side - 1) - 0.5) * 12.0;
      const gy = -1.6 + Math.sin(gx * 0.48) * Math.cos(gz * 0.45) * 0.65;
      const [ry, rz] = rotatePointX(gy, gz, 0.34);
      x = gx;
      y = ry;
      z = rz - 2.2;
      tmpCol.lerpColors(cAccentDeep, cAccentLight, Math.max(0, Math.min(1, 0.5 + Math.sin(gx * 0.32) * 0.5)));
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
  themeAccent = '#e6c37a',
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
    themeAccent,
  });
  propsRef.current = {
    preset,
    showLyricsIn3D,
    interactionMode,
    transparentBg,
    motion,
    coverImageUrl,
    themeAccent,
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
      scene.fog = new THREE.FogExp2(0x000000, 0.018);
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
      uCoverMode: { value: propsRef.current.preset === 'cover_particles' ? 1 : 0 },
      uShockOrigin: { value: new THREE.Vector3(0, 0, 0) },
      uShockRadius: { value: 100 },
      uShockStrength: { value: 0 },
    };

    // 1. Quiet Distant Background Starfield
    const bgCount = qualityTier === 'ultra' ? 1500 : qualityTier === 'balanced' ? 850 : 380;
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
      const lum = 0.56 + Math.random() * 0.4;
      bgCol[i * 3] = lum;
      bgCol[i * 3 + 1] = lum * 0.96;
      bgCol[i * 3 + 2] = lum * 0.88;
      bgSize[i] = 0.046 + Math.random() * 0.085;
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
      uniforms: {
        ...sharedUniforms,
        uCoverMode: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const bgPoints = new THREE.Points(bgGeo, bgMat);
    bgPoints.visible = !propsRef.current.transparentBg;
    scene.add(bgPoints);
    disposables.push(bgGeo, bgMat);

    // 2. Primary 3D Particle Cloud (4624 = 68x68 square for crisp album cover relief!)
    const count = qualityTier === 'ultra' ? 4624 : qualityTier === 'balanced' ? 2500 : 1225;
    const curPos = new Float32Array(count * 3);
    const velPos = new Float32Array(count * 3);
    const curCol = new Float32Array(count * 3);
    const targetPos = new Float32Array(count * 3);
    const targetCol = new Float32Array(count * 3);
    const pSizes = new Float32Array(count);
    const pPhases = new Float32Array(count);

    computeFormationTargets(
      propsRef.current.preset,
      count,
      targetPos,
      targetCol,
      propsRef.current.themeAccent
    );
    curPos.set(targetPos);
    curCol.set(targetCol);

    for (let i = 0; i < count; i++) {
      pSizes[i] = 0.08 + Math.pow(Math.random(), 2.2) * 0.16;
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

    // 2A. Dedicated Ultra-HD GPU 3D Album Cover Micro-Particle Relief (192x192 = 36,864 pts on ultra!)
    const coverSide = qualityTier === 'ultra' ? 192 : qualityTier === 'balanced' ? 144 : 96;
    const coverCount = coverSide * coverSide;
    const coverWorldSize = 7.6;
    const coverBasePos = new Float32Array(coverCount * 3);
    const coverColors = new Float32Array(coverCount * 3);
    const coverLumas = new Float32Array(coverCount);
    const coverSeeds = new Float32Array(coverCount);

    for (let i = 0; i < coverCount; i++) {
      const cx = i % coverSide;
      const cy = Math.floor(i / coverSide);
      coverBasePos[i * 3] = (cx / Math.max(1, coverSide - 1) - 0.5) * coverWorldSize;
      coverBasePos[i * 3 + 1] = -(cy / Math.max(1, coverSide - 1) - 0.5) * coverWorldSize;
      coverBasePos[i * 3 + 2] = 0;
      coverColors[i * 3] = 0.9;
      coverColors[i * 3 + 1] = 0.76;
      coverColors[i * 3 + 2] = 0.48;
      coverLumas[i] = 0.4;
      coverSeeds[i] = Math.random();
    }

    const coverReliefUniforms = {
      uTime: sharedUniforms.uTime,
      uMotion: { value: propsRef.current.motion },
      uBass: sharedUniforms.uBass,
      uMid: { value: 0 },
      uPixelRatio: sharedUniforms.uPixelRatio,
      uViewportHeight: { value: container.clientHeight || window.innerHeight },
      uCellWorld: { value: coverWorldSize / Math.max(1, coverSide - 1) },
      uHalfSize: { value: coverWorldSize * 0.5 },
      uShockOrigin: sharedUniforms.uShockOrigin,
      uShockRadius: sharedUniforms.uShockRadius,
      uShockStrength: sharedUniforms.uShockStrength,
    };

    const coverReliefGeo = new THREE.BufferGeometry();
    coverReliefGeo.setAttribute('position', new THREE.BufferAttribute(coverBasePos, 3));
    coverReliefGeo.setAttribute('aColor', new THREE.BufferAttribute(coverColors, 3));
    coverReliefGeo.setAttribute('aLuma', new THREE.BufferAttribute(coverLumas, 1));
    coverReliefGeo.setAttribute('aSeed', new THREE.BufferAttribute(coverSeeds, 1));
    const coverReliefMat = new THREE.ShaderMaterial({
      vertexShader: COVER_RELIEF_VERT,
      fragmentShader: COVER_RELIEF_FRAG,
      uniforms: coverReliefUniforms,
      transparent: true,
      depthWrite: true,
    });
    const coverReliefCloud = new THREE.Points(coverReliefGeo, coverReliefMat);
    coverReliefCloud.visible = propsRef.current.preset === 'cover_particles';
    particleGroup.add(coverReliefCloud);
    disposables.push(coverReliefGeo, coverReliefMat);

    // 2B. Volumetric Translucent Gravitational Core & Luminous Swirling Plasma Accretion Disk
    const blackholeCoreGroup = new THREE.Group();
    blackholeCoreGroup.position.set(0, 0, -1.4);
    blackholeCoreGroup.rotation.z = -0.16;
    blackholeCoreGroup.visible = propsRef.current.preset === 'blackhole_accretion';
    particleGroup.add(blackholeCoreGroup);

    const blackholeUniforms = {
      uTime: sharedUniforms.uTime,
      uBass: sharedUniforms.uBass,
      uTransparentBg: { value: propsRef.current.transparentBg ? 1 : 0 },
      uAccent: { value: new THREE.Color(propsRef.current.themeAccent || '#e6c37a') },
    };

    const bhCoreGeo = new THREE.PlaneGeometry(6.6, 6.6);
    const bhCoreMat = new THREE.ShaderMaterial({
      vertexShader: BLACKHOLE_CORE_VERT,
      fragmentShader: BLACKHOLE_CORE_FRAG,
      uniforms: blackholeUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const bhCoreMesh = new THREE.Mesh(bhCoreGeo, bhCoreMat);
    blackholeCoreGroup.add(bhCoreMesh);

    const bhDiskGeo = new THREE.PlaneGeometry(14.8, 14.8);
    const bhDiskMat = new THREE.ShaderMaterial({
      vertexShader: BLACKHOLE_CORE_VERT,
      fragmentShader: BLACKHOLE_DISK_FRAG,
      uniforms: blackholeUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const bhDiskMesh = new THREE.Mesh(bhDiskGeo, bhDiskMat);
    bhDiskMesh.rotation.x = Math.PI * 0.5 - 0.44;
    blackholeCoreGroup.add(bhDiskMesh);
    disposables.push(bhCoreGeo, bhCoreMat, bhDiskGeo, bhDiskMat);

    // Subtle accent orbital ring (hidden during blackhole & cover_particles so those stay ultra crisp!)
    const ringGeo1 = new THREE.TorusGeometry(6.5, 0.0045, 8, 128);
    const ringMat1 = new THREE.MeshBasicMaterial({
      color: new THREE.Color(propsRef.current.themeAccent || '#e6c37a'),
      transparent: true,
      opacity: 0.14,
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

    // Compact hit zone tightly hugging the 3D lyrics so outer 3D space cleanly drags particles in split mode!
    const lyricZoneGeo = new THREE.PlaneGeometry(6.4, 4.2);
    const lyricZoneMat = new THREE.MeshBasicMaterial({ visible: false });
    const lyricHitZone = new THREE.Mesh(lyricZoneGeo, lyricZoneMat);
    lyricHitZone.position.set(0, 0, -0.2);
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

    // 4. LARGE RIGHT-SIDE 3D ALBUM COVER SLEEVE + SPINNING VINYL DISC!
    vinylGroup.visible = false;

    const sleeveCanvas = document.createElement('canvas');
    sleeveCanvas.width = 768;
    sleeveCanvas.height = 768;
    const sleeveTexture = new THREE.CanvasTexture(sleeveCanvas);
    sleeveTexture.colorSpace = THREE.SRGBColorSpace;
    sleeveTexture.anisotropy = Math.min(8, maxAniso);
    renderAlbumSleeveCanvas(sleeveCanvas, 'MeloHarbor', '3D Spatial', propsRef.current.themeAccent);
    sleeveTexture.needsUpdate = true;

    const sleeveGeo = new THREE.PlaneGeometry(3.95, 3.95);
    const sleeveMat = new THREE.MeshBasicMaterial({
      map: sleeveTexture,
      transparent: true,
      side: THREE.DoubleSide,
    });
    const sleeveMesh = new THREE.Mesh(sleeveGeo, sleeveMat);
    sleeveMesh.position.set(-0.35, 0, 0.25);
    vinylGroup.add(sleeveMesh);

    const vinylDiscGroup = new THREE.Group();
    vinylDiscGroup.position.set(1.25, 0, -0.05);
    vinylGroup.add(vinylDiscGroup);

    const discBodyGeo = new THREE.RingGeometry(0.68, 1.82, 72);
    const discBodyMat = new THREE.MeshBasicMaterial({
      color: 0x0d0c0a,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
    });
    vinylDiscGroup.add(new THREE.Mesh(discBodyGeo, discBodyMat));

    const grooveGeo = new THREE.RingGeometry(1.12, 1.15, 72);
    const grooveMat = new THREE.MeshBasicMaterial({
      color: 0x7c6f56,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
    });
    vinylDiscGroup.add(new THREE.Mesh(grooveGeo, grooveMat));

    const grooveGeo2 = new THREE.RingGeometry(1.48, 1.51, 72);
    vinylDiscGroup.add(new THREE.Mesh(grooveGeo2, grooveMat));

    const discRimGeo = new THREE.TorusGeometry(1.83, 0.018, 12, 96);
    const discRimMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(propsRef.current.themeAccent || '#e6c37a'),
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
    });
    const discRim = new THREE.Mesh(discRimGeo, discRimMat);
    vinylDiscGroup.add(discRim);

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

    // ---- SEPARATED DRAG + CLICK-ONLY SHOCKWAVE CONTROLLER (ZERO HOVER CHAOS!) ----
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2(99, 99);
    const pointerPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const pointerWorld = new THREE.Vector3(999, 999, 999);

    const state = {
      pTargetYaw: 0,
      pTargetPitch: 0,
      pCurYaw: 0,
      pCurPitch: 0,
      pTargetZ: 0,
      pCurZ: 0,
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
          'button, input, select, textarea, a, [data-testid="scene-panel"], [data-testid="me-panel"], [data-testid="queue-drawer"], [data-testid="ai-copilot-drawer"], [data-testid="command-bar"], [data-testid="player-bar"], [data-testid="library-page"], [data-stage-ui="true"], header'
        )
      );
    };

    const triggerShockwave = (worldPoint: THREE.Vector3) => {
      const localPt = particleGroup.worldToLocal(worldPoint.clone());
      sharedUniforms.uShockOrigin.value.copy(localPt);
      sharedUniforms.uShockRadius.value = 0.01;
      sharedUniforms.uShockStrength.value = 1.0;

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
          const impulse = (1 - dist / 4.7) * 0.22;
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

      // ZERO hover perturbation! Only responds while mouse button is explicitly pressed & dragged!
      if (state.pointerDownActive) {
        if (Math.hypot(e.clientX - state.downX, e.clientY - state.downY) > 6) {
          state.dragMoved = true;
        }
        if (state.draggingTarget && state.dragMoved) {
          const dx = e.clientX - state.lastX;
          const dy = e.clientY - state.lastY;
          if (state.draggingTarget === 'particles' || state.draggingTarget === 'both') {
            state.pTargetYaw = Math.max(-2.2, Math.min(2.2, state.pTargetYaw + dx * 0.0052));
            state.pTargetPitch = Math.max(-1.05, Math.min(1.05, state.pTargetPitch + dy * 0.0044));
          }
          if (state.draggingTarget === 'lyrics' || state.draggingTarget === 'both') {
            state.lTargetYaw = Math.max(-0.95, Math.min(0.95, state.lTargetYaw + dx * 0.0042));
            state.lTargetPitch = Math.max(-0.55, Math.min(0.55, state.lTargetPitch + dy * 0.0036));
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
        // Split Mode: drag on 3D lyrics zone -> moves lyrics only; drag anywhere else -> rotates 3D particles only!
        raycaster.setFromCamera(pointerNdc, camera);
        const overLyrics =
          propsRef.current.showLyricsIn3D &&
          lyricsGroup.visible &&
          raycaster.intersectObject(lyricHitZone, false).length > 0;
        state.draggingTarget = overLyrics ? 'lyrics' : 'particles';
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
      const delta = -e.deltaY * 0.0042;
      if (mode === 'split') {
        if (state.hoveringLyricZone) {
          state.lTargetZ = Math.max(-3.2, Math.min(3.0, state.lTargetZ + delta));
        } else {
          state.pTargetZ = Math.max(-4.2, Math.min(3.8, state.pTargetZ + delta));
        }
      } else if (mode === 'linked') {
        state.pTargetZ = Math.max(-4.2, Math.min(3.8, state.pTargetZ + delta));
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
      coverReliefUniforms.uViewportHeight.value = h;
    };
    window.addEventListener('resize', onResize);

    // Reliable Cover Image Cache -> powers BOTH 3D Vinyl Sleeve AND Ultra-HD 36k 3D Cover Particles Relief!
    let lastCoverKey = '';
    let loadedCoverImg: HTMLImageElement | null = null;
    let loadedCoverUrl = '';
    let coverLoadSeq = 0;

    const sampleCanvasIntoCoverParticles = (source: CanvasImageSource) => {
      try {
        const c = document.createElement('canvas');
        c.width = coverSide;
        c.height = coverSide;
        const c2 = c.getContext('2d');
        if (!c2) return;
        // Center-crop square cover aspect cleanly so portraits never stretch!
        const sw =
          source instanceof HTMLImageElement
            ? source.naturalWidth || source.width
            : source instanceof HTMLCanvasElement
              ? source.width
              : coverSide;
        const sh =
          source instanceof HTMLImageElement
            ? source.naturalHeight || source.height
            : source instanceof HTMLCanvasElement
              ? source.height
              : coverSide;
        const minSide = Math.max(1, Math.min(sw, sh));
        const sx = (sw - minSide) / 2;
        const sy = (sh - minSide) / 2;
        c2.drawImage(source, sx, sy, minSide, minSide, 0, 0, coverSide, coverSide);
        const data = c2.getImageData(0, 0, coverSide, coverSide).data;

        const colAttr = coverReliefGeo.getAttribute('aColor') as THREE.BufferAttribute;
        const lumaAttr = coverReliefGeo.getAttribute('aLuma') as THREE.BufferAttribute;
        for (let i = 0; i < coverCount; i++) {
          const p = i * 4;
          const R = data[p] / 255;
          const G = data[p + 1] / 255;
          const B = data[p + 2] / 255;
          const luma = 0.2126 * R + 0.7152 * G + 0.0722 * B;
          // Preserve vivid crisp sRGB portrait detail without washing out highlights or muddying faces
          coverColors[i * 3] = Math.min(1, Math.pow(R, 0.94) * 1.05 + 0.02);
          coverColors[i * 3 + 1] = Math.min(1, Math.pow(G, 0.94) * 1.05 + 0.02);
          coverColors[i * 3 + 2] = Math.min(1, Math.pow(B, 0.94) * 1.05 + 0.02);
          coverLumas[i] = luma;
        }
        colAttr.needsUpdate = true;
        lumaAttr.needsUpdate = true;
      } catch {
        // Keep existing cover relief safely
      }
    };

    const syncCoverVisuals = (
      url: string,
      title: string,
      artist: string,
      accent: string,
      forceFormation: boolean
    ) => {
      const key = `${url}|${title}|${artist}|${accent}`;
      if (key === lastCoverKey && !forceFormation) return;
      lastCoverKey = key;

      if (!url) {
        coverLoadSeq += 1;
        loadedCoverImg = null;
        loadedCoverUrl = '';
        renderAlbumSleeveCanvas(sleeveCanvas, title, artist, accent, null);
        sleeveTexture.needsUpdate = true;
        sampleCanvasIntoCoverParticles(sleeveCanvas);
        return;
      }

      // If this exact URL is already loaded cleanly in memory, apply synchronously!
      if (loadedCoverImg && loadedCoverUrl === url && loadedCoverImg.naturalWidth > 0) {
        renderAlbumSleeveCanvas(sleeveCanvas, title, artist, accent, loadedCoverImg);
        sleeveTexture.needsUpdate = true;
        sampleCanvasIntoCoverParticles(loadedCoverImg);
        return;
      }

      const mySeq = ++coverLoadSeq;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.referrerPolicy = 'no-referrer';
      img.onload = () => {
        if (mySeq !== coverLoadSeq) return;
        loadedCoverImg = img;
        loadedCoverUrl = url;
        renderAlbumSleeveCanvas(sleeveCanvas, title, artist, accent, img);
        sleeveTexture.needsUpdate = true;
        sampleCanvasIntoCoverParticles(img);
      };
      img.onerror = () => {
        if (mySeq !== coverLoadSeq) return;
        loadedCoverImg = null;
        loadedCoverUrl = '';
        renderAlbumSleeveCanvas(sleeveCanvas, title, artist, accent, null);
        sleeveTexture.needsUpdate = true;
        sampleCanvasIntoCoverParticles(sleeveCanvas);
      };
      img.src = url;
    };

    let activePreset = propsRef.current.preset;
    let activeAccent = propsRef.current.themeAccent;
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
        themeAccent: curAccent,
      } = propsRef.current;

      renderer.setClearColor(0x000000, isTransBg ? 0 : 1);
      bgPoints.visible = !isTransBg;

      const storeState = usePlayerStore.getState();
      const curTitle = storeState.currentTrack?.title || 'MeloHarbor';
      const curArtist = storeState.currentTrack?.artist || '3D Spatial';

      const presetChanged = wantPreset !== activePreset;
      const accentChanged = curAccent !== activeAccent;
      if (presetChanged || accentChanged) {
        activePreset = wantPreset;
        activeAccent = curAccent;
        ringMat1.color.set(curAccent || '#e6c37a');
        discRimMat.color.set(curAccent || '#e6c37a');
        blackholeUniforms.uAccent.value.set(curAccent || '#e6c37a');

        if (activePreset === 'cover_particles') {
          syncCoverVisuals(curCover, curTitle, curArtist, curAccent, true);
        } else {
          computeFormationTargets(activePreset, count, targetPos, targetCol, curAccent);
          syncCoverVisuals(curCover, curTitle, curArtist, curAccent, false);
        }
      } else {
        syncCoverVisuals(curCover, curTitle, curArtist, curAccent, false);
      }

      blackholeUniforms.uTransparentBg.value = isTransBg ? 1 : 0;

      // Toggle dedicated Black Hole singularity, Ultra-HD 36k Cover Relief, and orbital guide ring cleanly
      const isBlackhole = activePreset === 'blackhole_accretion';
      const isCoverRelief = activePreset === 'cover_particles';
      blackholeCoreGroup.visible = isBlackhole;
      coverReliefCloud.visible = isCoverRelief;
      mainCloud.visible = !isCoverRelief;
      ring1.visible = !isBlackhole && !isCoverRelief;
      coverReliefUniforms.uMotion.value = mot;

      // Switch blending smoothly so album cover particles display true vibrant colors!
      const wantBlending = isCoverRelief ? THREE.NormalBlending : THREE.AdditiveBlending;
      if (mainMat.blending !== wantBlending) {
        mainMat.blending = wantBlending;
        mainMat.needsUpdate = true;
      }
      sharedUniforms.uCoverMode.value += ((isCoverRelief ? 1 : 0) - sharedUniforms.uCoverMode.value) * 0.12;

      const audio = sampleAudioMetrics();

      // ZERO hover parallax! Smoothly eases ONLY to user's deliberate drag/wheel targets!
      state.pCurYaw += (state.pTargetYaw - state.pCurYaw) * 0.085;
      state.pCurPitch += (state.pTargetPitch - state.pCurPitch) * 0.085;
      state.pCurZ += (state.pTargetZ - state.pCurZ) * 0.085;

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

      if (sharedUniforms.uShockStrength.value > 0.004) {
        sharedUniforms.uShockRadius.value += dt * 7.6;
        sharedUniforms.uShockStrength.value *= 0.955;
      } else {
        sharedUniforms.uShockStrength.value = 0;
      }

      sharedUniforms.uTime.value = t;
      sharedUniforms.uBass.value = audio.bass;
      coverReliefUniforms.uMid.value = audio.mid;

      if (isBlackhole) {
        const corePulse = 1 + audio.bass * 0.04;
        bhCoreMesh.scale.setScalar(corePulse);
        bhDiskMesh.scale.setScalar(1 + audio.bass * 0.055);
      }

      // Animate 10 Sculptural Formations smoothly & calmly
      const posAttr = mainGeo.getAttribute('position') as THREE.BufferAttribute;
      const colAttr = mainGeo.getAttribute('aColor') as THREE.BufferAttribute;

      const isContour = activePreset === 'sound_contour';
      const isWaterfall = activePreset === 'star_waterfall';
      const isAurora = activePreset === 'aurora_ribbon';
      const isCube = activePreset === 'cyber_cube';
      const isDna = activePreset === 'dna_helix';

      const spinSpeed = isBlackhole
        ? 0.075 * mot
        : isDna
          ? 0.042 * mot
          : isCube
            ? 0.036 * mot
            : activePreset === 'nebula_vortex'
              ? 0.024 * mot
              : 0.022 * mot;

      const sharedAng = t * spinSpeed;
      const sharedCa = Math.cos(sharedAng);
      const sharedSa = Math.sin(sharedAng);
      const unifiedPulse = 1 + audio.bass * 0.05 + Math.sin(t * 0.35 * mot) * 0.01;
      const coverSwayAng = Math.sin(t * 0.28 * mot) * 0.14;
      const coverCa = Math.cos(coverSwayAng);
      const coverSa = Math.sin(coverSwayAng);

      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        let tx = targetPos[i3];
        let ty = targetPos[i3 + 1];
        let tz = targetPos[i3 + 2];

        if (isCoverRelief) {
          // Keep Album Cover facing the viewer cleanly with gentle living 3D breathing sway!
          const cz = tz + 1.4;
          const rx = tx * coverCa - cz * coverSa;
          const rz = tx * coverSa + cz * coverCa - 1.4;
          tx = rx;
          ty = ty + Math.sin(t * 0.5) * 0.04;
          tz = rz + audio.bass * 0.18;
        } else if (isWaterfall) {
          const fallSpeed = (0.42 + (i % 4) * 0.1 + audio.energy * 0.32) * mot;
          let fy = ty - ((t * fallSpeed + pPhases[i] * 2) % 14);
          if (fy < -7) fy += 14;
          ty = fy;
          tx += Math.sin(t * 0.25 + pPhases[i]) * 0.06;
        } else if (isAurora) {
          ty += Math.sin(tx * 0.38 + t * 0.28 * mot + pPhases[i] * 0.2) * (0.28 + audio.mid * 0.42);
          tz += Math.cos(tx * 0.26 - t * 0.2 * mot) * (0.34 + audio.bass * 0.38);
        } else if (isContour) {
          const binIdx = Math.min(180, Math.floor((Math.abs(tx) / 9) * 140));
          const fft = (audio.bins[binIdx] ?? 0) / 255;
          ty +=
            Math.sin(tx * 0.45 + t * 0.3 * mot) * Math.cos(tz * 0.42 - t * 0.22 * mot) * (0.26 + audio.bass * 0.45) +
            fft * 1.15;
        } else if (isDna) {
          const ry = ty * sharedCa - (tz + 1.8) * sharedSa;
          const rz = ty * sharedSa + (tz + 1.8) * sharedCa - 1.8;
          ty = ry * (1 + audio.bass * 0.05);
          tz = rz;
        } else if (isBlackhole) {
          // Swirl the multi-arm accretion disk (first 74%) with gentle Keplerian shear; keep Einstein lensing arches aligned!
          if (i < count * 0.74) {
            const cz = tz + 1.4;
            const rPlane = Math.hypot(tx, cz);
            const ang = t * spinSpeed * (0.42 + 0.72 / (1 + rPlane * 0.45));
            const ca = Math.cos(ang);
            const sa = Math.sin(ang);
            const rx = tx * ca - cz * sa;
            const rz = tx * sa + cz * ca - 1.4;
            tx = rx * unifiedPulse;
            ty = ty * unifiedPulse;
            tz = rz;
          } else {
            tx *= unifiedPulse;
            ty *= unifiedPulse;
          }
        } else {
          // Coherent solid-body rotation around each formation's center so shapes stay crisp & sculptural!
          const zCenter = activePreset === 'nebula_vortex' ? -2.2 : activePreset === 'cyber_cube' ? -1.8 : -1.6;
          const cz = tz - zCenter;
          const rx = tx * sharedCa - cz * sharedSa;
          const rz = tx * sharedSa + cz * sharedCa + zCenter;
          tx = rx * unifiedPulse;
          ty = ty * unifiedPulse;
          tz = rz;
        }

        velPos[i3] += (tx - curPos[i3]) * 0.055;
        velPos[i3 + 1] += (ty - curPos[i3 + 1]) * 0.055;
        velPos[i3 + 2] += (tz - curPos[i3 + 2]) * 0.055;

        velPos[i3] *= 0.85;
        velPos[i3 + 1] *= 0.85;
        velPos[i3 + 2] *= 0.85;

        curPos[i3] += velPos[i3];
        curPos[i3 + 1] += velPos[i3 + 1];
        curPos[i3 + 2] += velPos[i3 + 2];

        curCol[i3] += (targetCol[i3] - curCol[i3]) * 0.075;
        curCol[i3 + 1] += (targetCol[i3 + 1] - curCol[i3 + 1]) * 0.075;
        curCol[i3 + 2] += (targetCol[i3 + 2] - curCol[i3 + 2]) * 0.075;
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
          state.draggingTarget ? 'grabbing' : state.hoveredSlotIdx >= 0 ? 'pointer' : 'grab';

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
          const key = `${lineIdx}|${isActive}|${isHovered}|${wordTick}|${settings.visual.lyricSize}|${settings.visual.showTranslation}|${settings.visual.showRomaji}|${curAccent}|${currentTrack?.trackId ?? ''}|${lineObj?.text ?? ''}`;

          if (slot.renderedKey !== key) {
            slot.renderedKey = key;
            drawLyricSlotCanvas(slot.ctx, slot.canvas, {
              line: lineObj,
              fallbackTitle: currentTrack?.title || '音栈 MeloHarbor · 3D 空间声场',
              fallbackSub: currentTrack
                ? `${currentTrack.artist}  ·  ${currentTrack.album}`
                : '按住拖空白转粒子 · 拖歌词区调歌词 · 单击光波',
              isActive,
              isHovered,
              effectiveMs,
              lyricSize: settings.visual.lyricSize,
              showTranslation: settings.visual.showTranslation,
              showRomaji: settings.visual.showRomaji,
              accentHex: curAccent,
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
        container.style.cursor = state.draggingTarget ? 'grabbing' : 'grab';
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
