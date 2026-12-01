import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { LyricLine, QualityTier, StartidePreset } from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';

interface SpatialParticleUniverseProps {
  preset: StartidePreset;
  active: boolean; // false when minimized or Darkroom -> 0% GPU rAF pause!
  showLyricsIn3D: boolean; // true on Stage page -> floats lyrics & optional 3D vinyl inside 3D space!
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

  // Interactive 3D click shockwave radial ripple
  float sDist = distance(pos, uShockOrigin);
  float sWave = exp(-pow(abs(sDist - uShockRadius) * 1.15, 2.0)) * uShockStrength;
  if (sWave > 0.001 && sDist > 0.001) {
    pos += normalize(pos - uShockOrigin) * sWave * 0.95;
  }

  // Proximity highlight near 3D mouse cursor
  float pDist = distance(pos, uPointer3D);
  float pBoost = uPointerActive * smoothstep(3.6, 0.0, pDist);

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float depthScale = 310.0 / max(1.6, -mvPosition.z);
  float twinkle = 0.78 + 0.22 * sin(uTime * 2.1 + aPhase);
  float size = aSize * (1.0 + uBass * 0.35 + pBoost * 0.85 + sWave * 0.9) * twinkle;

  gl_PointSize = clamp(size * depthScale * uPixelRatio, 1.5, 58.0);
  gl_Position = projectionMatrix * mvPosition;

  // Shift color subtly toward bright ice-white near mouse cursor or shockwave
  vColor = mix(aColor, vec3(0.84, 0.97, 1.0), clamp(pBoost * 0.75 + sWave * 0.65, 0.0, 0.92));
  vAlpha = clamp((0.46 + 0.54 * twinkle) * smoothstep(48.0, 6.0, -mvPosition.z), 0.08, 1.0);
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

  // Crisp glowing starlight core + soft cosmic bokeh halo
  float core = smoothstep(0.5, 0.04, d);
  float hot = pow(smoothstep(0.32, 0.0, d), 2.2);
  vec3 col = vColor * (0.85 + vGlow * 0.5) + vec3(0.75, 0.94, 1.0) * hot * 0.85;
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

  // Responsive font size scaled to crisp 1536px Retina canvas
  const basePx = Math.max(46, Math.min(96, Math.round(params.lyricSize * 1.48)));
  let fontSize = params.isActive ? basePx : Math.round(basePx * 0.72);
  ctx.font = `${params.isActive ? '600' : '400'} ${fontSize}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;

  // Auto-shrink cleanly if a line is very long so it never clips horizontally
  while (ctx.measureText(mainText).width > W - 120 && fontSize > 34) {
    fontSize -= 4;
    ctx.font = `${params.isActive ? '600' : '400'} ${fontSize}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;
  }

  const centerY = subText && romaText ? H * 0.5 : subText ? H * 0.43 : romaText ? H * 0.56 : H * 0.5;

  // Optional romaji above
  if (romaText) {
    ctx.font = `400 28px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;
    ctx.fillStyle = params.isActive ? 'rgba(154, 224, 255, 0.85)' : 'rgba(160, 186, 225, 0.52)';
    ctx.shadowColor = 'rgba(2, 6, 18, 0.85)';
    ctx.shadowBlur = 12;
    ctx.fillText(romaText, W / 2, centerY - fontSize * 0.72);
  }

  // Restore main lyric font
  ctx.font = `${params.isActive ? '600' : '400'} ${fontSize}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;

  if (params.isActive) {
    // Soft luminous spatial cyan-violet glow behind active 3D lyric
    ctx.shadowColor = params.isHovered ? 'rgba(134, 240, 255, 0.95)' : 'rgba(116, 222, 255, 0.68)';
    ctx.shadowBlur = 32;

    // Word-by-word karaoke gradient fill if words exist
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

    // Subtle luminous hairline accent beneath active 3D lyric
    const lineW = Math.min(W * 0.44, Math.max(180, ctx.measureText(mainText).width * 0.42));
    const barGrad = ctx.createLinearGradient(W / 2 - lineW / 2, 0, W / 2 + lineW / 2, 0);
    barGrad.addColorStop(0, 'rgba(124, 232, 255, 0)');
    barGrad.addColorStop(0.5, 'rgba(134, 236, 255, 0.78)');
    barGrad.addColorStop(1, 'rgba(167, 139, 250, 0)');
    ctx.shadowBlur = 12;
    ctx.fillStyle = barGrad;
    ctx.fillRect(W / 2 - lineW / 2, centerY + fontSize * 0.64, lineW, 3);
  } else {
    ctx.shadowColor = 'rgba(2, 6, 18, 0.9)';
    ctx.shadowBlur = 16;
    ctx.fillStyle = params.isHovered ? 'rgba(176, 236, 255, 0.96)' : 'rgba(182, 206, 240, 0.68)';
    ctx.fillText(mainText, W / 2, centerY);
  }

  // Optional translation / artist subtitle below
  if (subText) {
    ctx.font = `400 ${params.isActive ? 32 : 24}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;
    ctx.fillStyle = params.isActive ? 'rgba(178, 224, 255, 0.88)' : 'rgba(154, 182, 222, 0.52)';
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
  const cMagenta = new THREE.Color('#d978ff');
  const cWhite = new THREE.Color('#e8f7ff');
  const tmpCol = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const u = i / Math.max(1, count - 1);
    let x = 0;
    let y = 0;
    let z = 0;

    if (preset === 'nebula_vortex') {
      // Sweeping 3D spiral galaxy & volumetric cosmic corridor wrapping around z=0 lyrics
      const arms = 4;
      const arm = i % arms;
      const radius = 1.4 + Math.pow(Math.random(), 0.72) * 12.8;
      const spin = radius * 0.44 + (arm / arms) * Math.PI * 2;
      const scatter = (Math.random() - 0.5) * (0.65 + radius * 0.19);
      const depthWave = Math.sin(spin * 1.5) * 2.2 + (Math.random() - 0.5) * 6.8;

      x = Math.cos(spin) * radius + scatter;
      y = Math.sin(spin) * radius * 0.56 + (Math.random() - 0.5) * 1.8;
      // Leave a gentle focal clear pocket right around (0,0,0) while still letting foreground/background particles drift through!
      z = depthWave - 2.0 + (Math.random() < 0.24 ? 5.6 * Math.random() : 0);

      const tCol = Math.min(1, radius / 13.5);
      if (tCol < 0.25) tmpCol.lerpColors(cWhite, cCyan, tCol / 0.25);
      else if (tCol < 0.62) tmpCol.lerpColors(cCyan, cBlue, (tCol - 0.25) / 0.37);
      else tmpCol.lerpColors(cViolet, cMagenta, (tCol - 0.62) / 0.38);
    } else if (preset === 'quantum_sphere') {
      // Golden-angle Fibonacci 3D quantum sphere shell + orbiting satellite rings
      if (i < count * 0.78) {
        const idx = i / (count * 0.78);
        const phi = Math.acos(1 - 2 * idx);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;
        const r = 4.6 + (Math.random() - 0.5) * 0.55;
        x = r * Math.sin(phi) * Math.cos(theta);
        y = r * Math.cos(phi);
        z = r * Math.sin(phi) * Math.sin(theta) - 1.2;
        tmpCol.lerpColors(cCyan, cViolet, (Math.cos(phi) + 1) * 0.5);
      } else {
        const angle = Math.random() * Math.PI * 2;
        const r = 6.2 + Math.random() * 3.8;
        x = Math.cos(angle) * r;
        y = (Math.random() - 0.5) * 0.8 + Math.sin(angle * 2) * 1.1;
        z = Math.sin(angle) * r - 1.2;
        tmpCol.lerpColors(cWhite, cMagenta, Math.random());
      }
    } else if (preset === 'tidal_ring') {
      const band = i % 3;
      const baseR = band === 0 ? 3.1 : band === 1 ? 5.4 : 8.2;
      const angle = Math.random() * Math.PI * 2;
      const r = baseR + (Math.random() - 0.5) * (0.7 + band * 0.45);
      x = Math.cos(angle) * r;
      y = (Math.random() - 0.5) * (0.45 + band * 0.24) + Math.sin(angle * 2) * 0.65;
      z = Math.sin(angle) * r - 1.0;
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
        z = (lum - 0.4) * 3.2 - 2.2;
        tmpCol.setRGB(Math.min(1, R * 1.15 + 0.12), Math.min(1, G * 1.15 + 0.12), Math.min(1, B * 1.2 + 0.18));
      } else {
        z = Math.sin(x * 0.5) * Math.cos(y * 0.5) * 1.4 - 2.2;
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

/**
 * Spatial 3D Particle Universe + Native Three.js 3D Spatial Lyrics Engine:
 * - Full-screen interactive 3D particle universe shared persistently across Home, Library & Stage
 * - Real-time mouse 3D magnetic particle swirl, click shockwaves, drag-to-orbit camera, wheel zoom
 * - Synchronized lyrics floating natively inside the SAME 3D scene (with particles floating in front & behind!)
 * - Raycast click directly on any 3D lyric plane to seek playback!
 */
export const SpatialParticleUniverse: React.FC<SpatialParticleUniverseProps> = ({
  preset,
  active,
  showLyricsIn3D,
  motion,
  qualityTier,
  coverImageUrl,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const sampleAudioMetrics = usePlayerStore((s) => s.sampleAudioMetrics);

  // Refs synced without tearing down the WebGL context!
  const propsRef = useRef({ preset, showLyricsIn3D, motion, coverImageUrl });
  propsRef.current = { preset, showLyricsIn3D, motion, coverImageUrl };

  const targetFormationRef = useRef<{
    preset: StartidePreset;
    pos: Float32Array;
    col: Float32Array;
  } | null>(null);

  const coverTextureRef = useRef<THREE.Texture | null>(null);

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
    renderer.setClearColor(0x03050c, 1);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x03050c, 0.024);

    const camera = new THREE.PerspectiveCamera(
      54,
      (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight),
      0.1,
      200
    );
    camera.position.set(0, 0.3, 10.6);

    const worldGroup = new THREE.Group();
    scene.add(worldGroup);

    const disposables: Array<{ dispose: () => void }> = [];

    // 1. Deep Volumetric Background Starfield
    const bgCount = qualityTier === 'ultra' ? 2200 : qualityTier === 'balanced' ? 1200 : 500;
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
      const tint = Math.random();
      bgCol[i * 3] = 0.58 + tint * 0.38;
      bgCol[i * 3 + 1] = 0.74 + tint * 0.24;
      bgCol[i * 3 + 2] = 0.96;
      bgSize[i] = 0.06 + Math.random() * 0.12;
      bgPhase[i] = Math.random() * Math.PI * 2;
    }
    const bgGeo = new THREE.BufferGeometry();
    bgGeo.setAttribute('position', new THREE.BufferAttribute(bgPos, 3));
    bgGeo.setAttribute('aColor', new THREE.BufferAttribute(bgCol, 3));
    bgGeo.setAttribute('aSize', new THREE.BufferAttribute(bgSize, 1));
    bgGeo.setAttribute('aPhase', new THREE.BufferAttribute(bgPhase, 1));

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

    const bgMat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      uniforms: sharedUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const bgPoints = new THREE.Points(bgGeo, bgMat);
    scene.add(bgPoints);
    disposables.push(bgGeo, bgMat);

    // 2. Primary Interactive 3D Audio-Reactive Particle Cloud (with velocity spring physics!)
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
    targetFormationRef.current = { preset: propsRef.current.preset, pos: targetPos, col: targetCol };

    for (let i = 0; i < count; i++) {
      pSizes[i] = 0.08 + Math.pow(Math.random(), 2.2) * 0.24;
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
    worldGroup.add(mainCloud);
    disposables.push(mainGeo, mainMat);

    // 3. Subtle Luminous Spatial Orbital Rings (ultra-fine hairlines so zoom-in stays crystal clean)
    const ringGeo1 = new THREE.TorusGeometry(6.4, 0.007, 8, 128);
    const ringMat1 = new THREE.MeshBasicMaterial({
      color: 0x6fe8ff,
      transparent: true,
      opacity: 0.18,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring1 = new THREE.Mesh(ringGeo1, ringMat1);
    ring1.rotation.set(Math.PI * 0.44, 0.18, 0);
    worldGroup.add(ring1);

    const ringGeo2 = new THREE.TorusGeometry(8.1, 0.006, 8, 128);
    const ringMat2 = new THREE.MeshBasicMaterial({
      color: 0xa78bfa,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring2 = new THREE.Mesh(ringGeo2, ringMat2);
    ring2.rotation.set(-Math.PI * 0.36, -0.26, 0.14);
    worldGroup.add(ring2);
    disposables.push(ringGeo1, ringMat1, ringGeo2, ringMat2);

    // 4. Native Three.js 3D Spatial Lyrics Corridor (9 floating high-DPI planes inside 3D space!)
    const lyricsGroup = new THREE.Group();
    worldGroup.add(lyricsGroup);

    const SLOT_COUNT = 9; // activeIdx - 4 .. activeIdx + 4
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const planeGeo = new THREE.PlaneGeometry(8.6, 1.24);
    disposables.push(planeGeo);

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

    // 5. Floating 3D Holographic Vinyl / Album Disc (shown inside 3D space when stageLayout === 'vinyl'!)
    const vinylGroup = new THREE.Group();
    vinylGroup.visible = false;
    worldGroup.add(vinylGroup);

    const discOuterGeo = new THREE.RingGeometry(1.15, 2.15, 64);
    const discOuterMat = new THREE.MeshBasicMaterial({
      color: 0x0b1224,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
    });
    const discOuter = new THREE.Mesh(discOuterGeo, discOuterMat);
    vinylGroup.add(discOuter);

    const discRimGeo = new THREE.TorusGeometry(2.18, 0.025, 12, 96);
    const discRimMat = new THREE.MeshBasicMaterial({
      color: 0x7ce8ff,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
    });
    const discRim = new THREE.Mesh(discRimGeo, discRimMat);
    vinylGroup.add(discRim);

    const discLabelGeo = new THREE.CircleGeometry(1.16, 64);
    const discLabelMat = new THREE.MeshBasicMaterial({
      color: 0x1a2848,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
    });
    const discLabel = new THREE.Mesh(discLabelGeo, discLabelMat);
    discLabel.position.z = 0.01;
    vinylGroup.add(discLabel);
    disposables.push(discOuterGeo, discOuterMat, discRimGeo, discRimMat, discLabelGeo, discLabelMat);

    // ---- Mouse & Touch 3D Interaction State ----
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2(99, 99);
    const pointerPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const pointerWorld = new THREE.Vector3(999, 999, 999);
    const pointerLocal = new THREE.Vector3(999, 999, 999);

    const camState = {
      targetYaw: 0,
      targetPitch: 0,
      curYaw: 0,
      curPitch: 0,
      targetZoom: 10.6,
      curZoom: 10.6,
      hoverX: 0,
      hoverY: 0,
      dragging: false,
      dragMoved: false,
      downX: 0,
      downY: 0,
      lastX: 0,
      lastY: 0,
      pointerInside: false,
      hoveredSlotIdx: -1,
    };

    const isInteractiveUiTarget = (el: EventTarget | null): boolean => {
      if (!(el instanceof Element)) return false;
      return Boolean(
        el.closest(
          'button, input, select, textarea, a, [data-testid="scene-panel"], [data-testid="queue-drawer"], [data-testid="ai-copilot-drawer"], [data-testid="command-bar"], [data-testid="player-bar"], [data-testid="library-page"], header'
        )
      );
    };

    const triggerShockwave = (worldPoint: THREE.Vector3) => {
      const localPt = worldGroup.worldToLocal(worldPoint.clone());
      sharedUniforms.uShockOrigin.value.copy(localPt);
      sharedUniforms.uShockRadius.value = 0.01;
      sharedUniforms.uShockStrength.value = 1.0;
    };

    const onPointerMove = (e: PointerEvent) => {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      const nx = (e.clientX / w) * 2 - 1;
      const ny = -(e.clientY / h) * 2 + 1;
      pointerNdc.set(nx, ny);
      camState.hoverX = nx;
      camState.hoverY = ny;
      camState.pointerInside = true;

      if (camState.dragging) {
        const dx = e.clientX - camState.lastX;
        const dy = e.clientY - camState.lastY;
        if (Math.hypot(e.clientX - camState.downX, e.clientY - camState.downY) > 5) {
          camState.dragMoved = true;
        }
        camState.lastX = e.clientX;
        camState.lastY = e.clientY;
        camState.targetYaw = Math.max(-1.25, Math.min(1.25, camState.targetYaw + dx * 0.0052));
        camState.targetPitch = Math.max(-0.72, Math.min(0.72, camState.targetPitch + dy * 0.0042));
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || isInteractiveUiTarget(e.target)) return;
      camState.dragging = true;
      camState.dragMoved = false;
      camState.downX = e.clientX;
      camState.downY = e.clientY;
      camState.lastX = e.clientX;
      camState.lastY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!camState.dragging) return;
      const wasClick = !camState.dragMoved;
      camState.dragging = false;

      if (wasClick && !isInteractiveUiTarget(e.target)) {
        // Raycast 3D lyrics first -> click any 3D lyric line in space to seek!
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
        // Otherwise emit a 3D energy shockwave at clicked 3D coordinates!
        if (raycaster.ray.intersectPlane(pointerPlane, pointerWorld)) {
          triggerShockwave(pointerWorld);
        }
      }
    };

    const onDoubleClick = (e: MouseEvent) => {
      if (isInteractiveUiTarget(e.target)) return;
      // Double-click empty space to smoothly recenter 3D camera orbit & zoom
      camState.targetYaw = 0;
      camState.targetPitch = 0;
      camState.targetZoom = 10.6;
    };

    const onWheel = (e: WheelEvent) => {
      if (isInteractiveUiTarget(e.target)) return;
      if (!propsRef.current.showLyricsIn3D) return;
      camState.targetZoom = Math.max(5.6, Math.min(16.8, camState.targetZoom + e.deltaY * 0.0055));
    };

    const onPointerLeave = () => {
      camState.pointerInside = false;
      camState.dragging = false;
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('dblclick', onDoubleClick);
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('blur', onPointerLeave);

    const onResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = Math.max(1, container.clientHeight || window.innerHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    // Cover image sampler for cover_particles preset + 3D holographic vinyl disc
    let lastCoverLoaded = '';
    const syncCoverImage = (url: string, forceFormation: boolean) => {
      if (!url || (url === lastCoverLoaded && !forceFormation)) return;
      lastCoverLoaded = url;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        // Update 3D vinyl texture
        const tex = new THREE.Texture(img);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        coverTextureRef.current?.dispose();
        coverTextureRef.current = tex;
        discLabelMat.map = tex;
        discLabelMat.color.setHex(0xffffff);
        discLabelMat.needsUpdate = true;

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
      const { preset: wantPreset, showLyricsIn3D: wantLyrics, motion: mot, coverImageUrl: curCover } =
        propsRef.current;

      // Smooth morph if user switched 3D formation preset
      if (wantPreset !== activePreset) {
        activePreset = wantPreset;
        computeFormationTargets(activePreset, count, targetPos, targetCol);
        if (activePreset === 'cover_particles' && curCover) {
          syncCoverImage(curCover, true);
        }
      } else if (curCover && curCover !== lastCoverLoaded) {
        syncCoverImage(curCover, false);
      }

      const audio = sampleAudioMetrics();
      const storeState = usePlayerStore.getState();

      // Update camera orbit + gentle mouse parallax + wheel zoom
      const parallaxYaw = camState.hoverX * 0.22;
      const parallaxPitch = -camState.hoverY * 0.14;
      camState.curYaw += (camState.targetYaw + parallaxYaw - camState.curYaw) * 0.085;
      camState.curPitch += (camState.targetPitch + parallaxPitch - camState.curPitch) * 0.085;
      camState.curZoom += (camState.targetZoom - camState.curZoom) * 0.09;

      // Orbit entire 3D universe (particles + 3D lyrics + 3D vinyl together!)
      worldGroup.rotation.y = camState.curYaw + Math.sin(t * 0.12 * mot) * 0.06;
      worldGroup.rotation.x = camState.curPitch + Math.cos(t * 0.1 * mot) * 0.03;
      camera.position.z = camState.curZoom;
      bgPoints.rotation.y = camState.curYaw * 0.4 + t * 0.012 * mot;
      bgPoints.rotation.x = camState.curPitch * 0.35;

      // Project 3D mouse cursor onto focal plane for real-time magnetic particle interaction
      raycaster.setFromCamera(pointerNdc, camera);
      if (camState.pointerInside && raycaster.ray.intersectPlane(pointerPlane, pointerWorld)) {
        pointerLocal.copy(worldGroup.worldToLocal(pointerWorld.clone()));
        sharedUniforms.uPointer3D.value.copy(pointerLocal);
        sharedUniforms.uPointerActive.value += (1 - sharedUniforms.uPointerActive.value) * 0.16;
      } else {
        sharedUniforms.uPointerActive.value *= 0.9;
      }

      // Advance click shockwave ripple
      if (sharedUniforms.uShockStrength.value > 0.005) {
        sharedUniforms.uShockRadius.value += dt * 11.5;
        sharedUniforms.uShockStrength.value *= 0.935;
      } else {
        sharedUniforms.uShockStrength.value = 0;
      }

      sharedUniforms.uTime.value = t;
      sharedUniforms.uBass.value = audio.bass;

      // Update 3D particle cloud: formation morphing + live FFT motion + 3D mouse magnetic vortex!
      const posAttr = mainGeo.getAttribute('position') as THREE.BufferAttribute;
      const colAttr = mainGeo.getAttribute('aColor') as THREE.BufferAttribute;
      const pActive = sharedUniforms.uPointerActive.value > 0.08;
      const px = pointerLocal.x;
      const py = pointerLocal.y;
      const pz = pointerLocal.z;
      const isContour = activePreset === 'sound_contour';
      const spinSpeed = activePreset === 'nebula_vortex' ? 0.18 * mot : activePreset === 'tidal_ring' ? 0.24 * mot : 0.09 * mot;

      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        let tx = targetPos[i3];
        let ty = targetPos[i3 + 1];
        let tz = targetPos[i3 + 2];

        // Gentle orbital rotation & audio breathing
        if (isContour) {
          const binIdx = Math.min(180, Math.floor((Math.abs(tx) / 10) * 140));
          const fft = (audio.bins[binIdx] ?? 0) / 255;
          ty +=
            Math.sin(tx * 0.55 + t * 1.1 * mot) * Math.cos(tz * 0.5 - t * 0.75 * mot) * (0.45 + audio.bass * 1.1) +
            fft * 1.85;
        } else {
          const ang = t * spinSpeed * (0.55 + (i % 7) * 0.08);
          const ca = Math.cos(ang);
          const sa = Math.sin(ang);
          const rx = tx * ca - tz * sa;
          const rz = tx * sa + tz * ca;
          const pulse = 1 + audio.bass * 0.14 + Math.sin(t * 1.1 + pPhases[i]) * 0.03 * mot;
          tx = rx * pulse;
          ty = ty * pulse + Math.sin(t * 0.9 + pPhases[i]) * (0.14 + audio.mid * 0.36) * mot;
          tz = rz * pulse;
        }

        // Spring towards dynamic target
        velPos[i3] += (tx - curPos[i3]) * 0.055;
        velPos[i3 + 1] += (ty - curPos[i3 + 1]) * 0.055;
        velPos[i3 + 2] += (tz - curPos[i3 + 2]) * 0.055;

        // Interactive 3D Mouse Magnetic Swirl + Gentle Repulsion
        if (pActive) {
          const dx = curPos[i3] - px;
          const dy = curPos[i3 + 1] - py;
          const dz = curPos[i3 + 2] - pz;
          const dSq = dx * dx + dy * dy + dz * dz;
          if (dSq < 11.5 && dSq > 0.001) {
            const dist = Math.sqrt(dSq);
            const force = (1 - dist / 3.4) * 0.16;
            // Repel slightly + swirl tangentially around cursor!
            velPos[i3] += (dx / dist) * force * 0.75 - (dy / dist) * force * 0.85;
            velPos[i3 + 1] += (dy / dist) * force * 0.75 + (dx / dist) * force * 0.85;
            velPos[i3 + 2] += (dz / dist) * force * 0.6;
          }
        }

        // Velocity damping
        velPos[i3] *= 0.84;
        velPos[i3 + 1] *= 0.84;
        velPos[i3 + 2] *= 0.84;

        curPos[i3] += velPos[i3];
        curPos[i3 + 1] += velPos[i3 + 1];
        curPos[i3 + 2] += velPos[i3 + 2];

        // Smooth color morph
        curCol[i3] += (targetCol[i3] - curCol[i3]) * 0.06;
        curCol[i3 + 1] += (targetCol[i3 + 1] - curCol[i3 + 1]) * 0.06;
        curCol[i3 + 2] += (targetCol[i3 + 2] - curCol[i3 + 2]) * 0.06;
      }
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;

      // Subtle breathing orbital rings
      ring1.rotation.z = t * 0.14 * mot;
      ring1.scale.setScalar(1 + audio.bass * 0.12);
      ring2.rotation.z = -t * 0.1 * mot;
      ring2.scale.setScalar(1 + audio.mid * 0.1);

      // ---- Update 3D Spatial Lyrics & Optional 3D Vinyl Inside 3D World ----
      lyricsGroup.visible = wantLyrics;
      const isVinylMode = wantLyrics && storeState.settings.visual.stageLayout === 'vinyl';
      vinylGroup.visible = isVinylMode;

      if (isVinylMode) {
        vinylGroup.position.set(-3.55, 0.25 + Math.sin(t * 1.1) * 0.12, 0.35);
        vinylGroup.rotation.y = 0.28 + Math.sin(t * 0.45) * 0.08;
        if (storeState.playing) {
          discLabel.rotation.z -= dt * 0.42;
          discRim.rotation.z += dt * 0.3;
        }
        discRim.scale.setScalar(1 + audio.bass * 0.08);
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

        // Raycast hover check on 3D lyric planes
        camState.hoveredSlotIdx = -1;
        if (camState.pointerInside && !camState.dragging) {
          const hits = raycaster.intersectObjects(
            lyricSlots.filter((s) => s.mesh.visible && s.currentOpacity > 0.15).map((s) => s.mesh),
            false
          );
          if (hits.length > 0) {
            camState.hoveredSlotIdx = hits[0].object.userData.slotIndex as number;
          }
        }
        container.style.cursor =
          camState.dragging ? 'grabbing' : camState.hoveredSlotIdx >= 0 ? 'pointer' : 'grab';

        const xShift = isVinylMode ? 1.85 : 0;
        const midSlot = Math.floor(SLOT_COUNT / 2);

        for (let s = 0; s < SLOT_COUNT; s++) {
          const slot = lyricSlots[s];
          const delta = s - midSlot; // -4..+4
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
          const isHovered = camState.hoveredSlotIdx === s;
          // Quantize word-by-word refresh to ~25Hz only for active karaoke line
          const wordTick = isActive && lineObj?.words?.length ? Math.floor(effectiveMs / 40) : 0;
          const key = `${lineIdx}|${isActive}|${isHovered}|${wordTick}|${settings.visual.lyricSize}|${settings.visual.showTranslation}|${settings.visual.showRomaji}|${currentTrack?.trackId ?? ''}|${lineObj?.text ?? ''}`;

          if (slot.renderedKey !== key) {
            slot.renderedKey = key;
            drawLyricSlotCanvas(slot.ctx, slot.canvas, {
              line: lineObj,
              fallbackTitle: currentTrack?.title || '音栈 MeloHarbor · 3D 空间声场',
              fallbackSub: currentTrack
                ? `${currentTrack.artist}  ·  ${currentTrack.album}`
                : '拖动鼠标旋转 3D 星海 · 滚轮缩放景深',
              isActive,
              isHovered,
              effectiveMs,
              lyricSize: settings.visual.lyricSize,
              showTranslation: settings.visual.showTranslation,
              showRomaji: settings.visual.showRomaji,
            });
            slot.texture.needsUpdate = true;
          }

          // Graceful 3D Curved Corridor Positioning (depth Z + perspective tilt!)
          const absD = Math.abs(delta);
          const targetY = -delta * (isVinylMode ? 1.15 : 1.32) + (isActive ? Math.sin(t * 1.4) * 0.045 : 0);
          const targetZ = isActive ? 0.65 + audio.bass * 0.25 : -0.8 - Math.pow(absD, 1.32) * 1.15;
          const targetScale = isActive ? (isVinylMode ? 0.96 : 1.12) : Math.max(0.56, 0.84 - absD * 0.08);
          const targetOpacity = isActive ? 1.0 : Math.max(0.08, 0.62 - absD * 0.14);

          slot.currentY += (targetY - slot.currentY) * 0.14;
          slot.currentZ += (targetZ - slot.currentZ) * 0.14;
          slot.currentScale += (targetScale - slot.currentScale) * 0.14;
          slot.currentOpacity += (targetOpacity - slot.currentOpacity) * 0.14;

          slot.mesh.position.set(xShift, slot.currentY, slot.currentZ);
          slot.mesh.rotation.set(delta * 0.11, isVinylMode ? -0.14 : 0, 0);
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
      window.removeEventListener('resize', onResize);
      coverTextureRef.current?.dispose();
      coverTextureRef.current = null;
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
      data-preset={preset}
      style={{
        position: 'absolute',
        inset: 0,
      }}
    />
  );
};
