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
  { id: 'star_waterfall', name: '三体三日', sub: '三日凌空引力环绕' },
  { id: 'lyric_dissolve', name: '词粒消散', sub: '仅歌词 3D 粒子聚合消散' },
  { id: 'astrolabe_clock', name: '时计星盘', sub: '精密星盘封面 · 指针韵律歌词' },
  { id: 'kinetic_editorial', name: '浮光辞境', sub: '文字 PV 艺术排版 · 声律巨幕' },
  { id: 'quantum_sphere', name: '量子球体', sub: '谐振球壳与能级环' },
  { id: 'dna_helix', name: '双螺旋星链', sub: '3D 量子生命螺旋' },
  { id: 'aurora_ribbon', name: '极光丝带', sub: '流动光幕丝绸' },
  { id: 'cyber_cube', name: '超立方矩阵', sub: '四维嵌套晶格与光核' },
  { id: 'tidal_ring', name: '星环轨道', sub: '土星核与三层尘环' },
  { id: 'sound_contour', name: '声波地形', sub: 'FFT 3D 发光波浪海' },
];

interface SpatialParticleUniverseProps {
  preset: StartidePreset;
  active: boolean;
  showLyricsIn3D: boolean;
  particlesEnabled?: boolean;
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
  float depthScale = 290.0 / max(1.6, -mvPosition.z);
  float twinkle = mix(0.84 + 0.16 * sin(uTime * 0.72 + aPhase), 1.0, uCoverMode);
  float baseMul = mix(1.0 + uBass * 0.14, 1.55 + uBass * 0.08, uCoverMode);
  float size = aSize * (baseMul + sWave * 0.82) * twinkle;

  gl_PointSize = clamp(size * depthScale * uPixelRatio, 1.35, 38.0);
  gl_Position = projectionMatrix * mvPosition;

  vColor = mix(aColor, vec3(1.0, 0.96, 0.86), clamp(sWave * 0.78, 0.0, 0.9));
  float depthFade = smoothstep(56.0, 4.5, -mvPosition.z);
  vAlpha = mix(clamp((0.48 + 0.52 * twinkle) * depthFade, 0.14, 0.96), 0.96, uCoverMode);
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

  // Jewel-like pinpoint star core + delicate luminous halo (refined, crisp, never muddy!)
  float halo = pow(smoothstep(0.5, 0.02, d), mix(2.1, 1.05, vCoverMode));
  float hotCore = pow(smoothstep(0.24, 0.0, d), 2.8);
  vec3 starCol = vColor * (0.94 + vGlow * 0.65) + vec3(1.0, 0.98, 0.92) * hotCore * 0.88;
  vec3 coverCol = vColor * (1.02 + vGlow * 0.45);
  vec3 col = mix(starCol, coverCol, vCoverMode);
  float alpha = clamp(halo * 0.86 + hotCore * 0.55, 0.0, 1.0) * vAlpha;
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

// Ultra-HD 320x320 GPU 3D Album Cover Flat Silk Acoustic Wave (airy micro-particles + smooth rhythmic music waves)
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
uniform float uVinylFade;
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
  float beatAmp = 0.08 + uBass * 0.42 + uMid * 0.15;
  float waveA = sin(uvPlane.x * 3.1 - uTime * 1.55 * uMotion + uvPlane.y * 0.9) * beatAmp;
  float waveB = cos(uvPlane.y * 2.6 + uTime * 1.12 * uMotion - uvPlane.x * 0.7) * (beatAmp * 0.56);
  float radialRipple = sin(distC * 5.6 - uTime * 2.25 * uMotion) * (0.032 + uBass * 0.20);
  float waveZ = waveA + waveB + radialRipple;

  // Delicate per-particle airy breathing drift so cover feels gently dispersed & particulate
  float driftX = sin(uTime * 0.58 * uMotion + aSeed * 6.2831) * 0.009;
  float driftY = cos(uTime * 0.50 * uMotion + aSeed * 6.2831) * 0.009;
  float driftZ = sin(uTime * 0.72 * uMotion + aSeed * 12.566) * 0.025;
  vec3 localPos = vec3(position.x + driftX, position.y + driftY, position.z + waveZ + driftZ);

  // Subtle floating breath sway; in Vinyl View gracefully glide LEFT so Cover Relief never overlaps the right-side Vinyl!
  float swayAng = sin(uTime * 0.26 * uMotion) * 0.05;
  float ca = cos(swayAng);
  float sa = sin(swayAng);
  float vinylScale = mix(1.0, 0.70, uVinylFade);
  vec3 pos = vec3(
    (localPos.x * ca - localPos.z * sa) * vinylScale - uVinylFade * 3.15,
    (localPos.y + sin(uTime * 0.48 * uMotion) * 0.035) * vinylScale,
    localPos.x * sa + localPos.z * ca - 1.35 - uVinylFade * 1.15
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
  // Crisp airy 320x320 micro-particles: slightly finer dot diameter with delicate spacing while keeping sharp legibility!
  float cellPx = (uCellWorld / (1.01905 * dist)) * uViewportHeight * uPixelRatio;
  float crestBoost = 1.0 + clamp(waveZ * 0.12, -0.04, 0.08);
  float sizeScale = 1.12 * crestBoost + sWave * 0.32;
  gl_PointSize = clamp(cellPx * sizeScale, 1.1, 14.0);
  gl_Position = projectionMatrix * mvPosition;

  // Subtle crest sheen light catches the rhythmic waves naturally like silk
  float waveSheen = clamp(waveZ * 0.20, 0.0, 0.14);
  vColor = mix(aColor * (1.0 + waveSheen), vec3(1.0, 0.97, 0.9), clamp(sWave * 0.58, 0.0, 0.72));
  vSparkle = clamp(sWave + waveSheen + 0.04 * sin(uTime * 1.1 + aSeed * 6.283), 0.0, 1.0);
}
`;

const COVER_RELIEF_FRAG = `
uniform float uVinylFade;
varying vec3 vColor;
varying float vSparkle;
varying vec2 vPlaneUv;

void main() {
  // Smooth rounded-rectangle framing so the floating cover tapestry has refined Apple-style corners
  vec2 q = abs(vPlaneUv) - vec2(0.84, 0.84);
  float boxDist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.14;
  float frameAlpha = 1.0 - smoothstep(-0.02, 0.025, boxDist);
  if (frameAlpha <= 0.01) discard;

  // Finer circular luminous particle grain for an airy starry-silk texture
  vec2 uv = gl_PointCoord - vec2(0.5);
  float dCircle = length(uv);
  float dSquare = max(abs(uv.x), abs(uv.y));
  float grain = mix(dCircle, dSquare, 0.22);
  if (grain > 0.49) discard;
  float edge = smoothstep(0.49, 0.19, grain);
  vec3 col = vColor * (1.04 + vSparkle * 0.16);
  float baseOpacity = mix(0.92, 0.56, uVinylFade);
  gl_FragColor = vec4(col, edge * frameAlpha * baseOpacity);
}
`;

// Volumetric Three-Body Solar Corona Shader (glowing photosphere + turbulent plasma rays)
const SOLAR_STAR_FRAG = `
uniform float uTime;
uniform float uBass;
uniform float uPhase;
uniform vec3 uColorCore;
uniform vec3 uColorCorona;
varying vec2 vUv;

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  if (r > 1.0) discard;

  float ang = atan(p.y, p.x);
  float rays = 0.78
    + 0.14 * sin(ang * 7.0 + uTime * 0.9 + uPhase)
    + 0.08 * cos(ang * 13.0 - uTime * 1.35 + uPhase * 2.0);
  float core = smoothstep(0.32, 0.04, r);
  float photosphere = smoothstep(0.46, 0.18, r);
  float corona = exp(-r * 3.1) * rays * (0.82 + uBass * 0.26);
  float outerHalo = pow(smoothstep(1.0, 0.22, r), 2.4) * 0.36 * rays;

  vec3 col = uColorCore * (core * 1.45 + photosphere * 0.65)
    + uColorCorona * (corona * 1.15 + outerHalo);
  float alpha = clamp(core + corona * 0.88 + outerHalo * 0.65, 0.0, 0.98) * smoothstep(1.0, 0.82, r);
  gl_FragColor = vec4(col, alpha);
}
`;

// Pure-Lyrics 3D Particle Dissolve & Coalesce Shader (musical alive singing motion + 6 varied dissolve styles + 4 varied enter styles!)
const LYRIC_DISSOLVE_VERT = `
attribute vec3 aScatter;
attribute float aSeed;
attribute vec2 aGlyphUv;
attribute vec3 aColor;
uniform float uTime;
uniform float uBass;
uniform float uMid;
uniform float uProgress; // -1 -> 0 assembling from dust; 0 dynamic singing calligraphy; 0 -> +1 multi-style 3D dissolve!
uniform float uDissolveStyle; // 0: right wind, 1: left wind, 2: radial burst, 3: 3D vortex spiral, 4: starlight rain, 5: phoenix wave shear
uniform float uEnterStyle;    // 0: L->R sweep, 1: R->L sweep, 2: radial coalesce, 3: rising mist
uniform float uPixelRatio;
uniform float uViewportHeight;
uniform float uXShift;
varying vec3 vColor;
varying float vAlpha;
varying float vKeep;
varying float vHeat;
varying float vGlint;

void main() {
  if (aSeed < 0.0) {
    vKeep = 0.0;
    vAlpha = 0.0;
    vColor = vec3(0.0);
    vHeat = 0.0;
    vGlint = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  vKeep = 1.0;

  vec3 pos = position;
  // Refined dignified singing motion: keep character baseline crisp & level with whisper-gentle buoyancy & micro-breath
  float globalFloatY = sin(uTime * 1.15) * 0.018;
  float subtleWaveY = sin(position.x * 0.42 - uTime * 1.45) * (0.005 + uBass * 0.007);
  float subtleWaveZ = cos(position.x * 0.36 - uTime * 1.15) * (0.010 + uBass * 0.018);
  float beatBreath = 1.0 + uBass * 0.011 + sin(uTime * 1.35) * 0.003;
  pos.x = pos.x * beatBreath + uXShift;
  pos.y = pos.y * beatBreath + globalFloatY + subtleWaveY;
  pos.z += subtleWaveZ;

  // Delicate luminous calligraphy sheen gliding smoothly left-to-right across the lyrics
  float sweepPos = fract(uTime * 0.19) * 1.48 - 0.24;
  float glint = exp(-pow((aGlyphUv.x - sweepPos) * 4.4, 2.0)) * (0.36 + uMid * 0.34);

  float alpha = 0.96;
  float heat = 0.0;
  float sizeMul = 1.0;

  // Radial geometry relative to lyric center (for burst & vortex choreography)
  vec2 centered = vec2(position.x * 0.24, position.y * 1.15);
  float rDist = length(centered);
  vec2 rDir = rDist > 0.001 ? centered / rDist : vec2(1.0, 0.0);
  float randNoise = fract(aSeed * 37.719);

  if (uProgress < -0.001) {
    // Varied multi-style coalescing entry from stardust into crisp lyrics
    float raw = clamp(-uProgress, 0.0, 1.0);
    float delay = aGlyphUv.x * 0.24 + randNoise * 0.10;
    if (uEnterStyle > 0.5 && uEnterStyle < 1.5) {
      delay = (1.0 - aGlyphUv.x) * 0.24 + randNoise * 0.10;
    } else if (uEnterStyle >= 1.5 && uEnterStyle < 2.5) {
      delay = clamp(rDist * 0.20, 0.0, 0.26) + randNoise * 0.08;
    } else if (uEnterStyle >= 2.5) {
      delay = aGlyphUv.y * 0.22 + randNoise * 0.12;
    }
    float p = clamp((raw - delay) / max(0.2, 1.0 - delay), 0.0, 1.0);
    float ease = p * p * (3.0 - 2.0 * p);

    if (uEnterStyle < 0.5) {
      float swirl = sin(p * 4.8 + randNoise * 12.0) * 0.26 * ease;
      pos += vec3(-ease * 1.9 + aScatter.x * ease * 0.9, swirl + aScatter.y * ease * 0.7, ease * 0.85 + aScatter.z * ease * 0.6);
    } else if (uEnterStyle < 1.5) {
      float swirl = cos(p * 4.8 + randNoise * 12.0) * 0.26 * ease;
      pos += vec3(ease * 1.9 - aScatter.x * ease * 0.9, swirl + aScatter.y * ease * 0.7, ease * 0.85 + aScatter.z * ease * 0.6);
    } else if (uEnterStyle < 2.5) {
      pos += vec3(rDir.x * ease * 2.15 + aScatter.x * ease * 0.65, rDir.y * ease * 1.55 + aScatter.y * ease * 0.55, ease * 1.65);
    } else {
      pos += vec3(sin(p * 5.2 + aGlyphUv.x * 9.0) * 0.35 * ease, -ease * 1.65 - aScatter.y * ease * 0.55, ease * 0.65 + aScatter.z * ease * 0.7);
    }
    alpha = (1.0 - ease * 0.94) * 0.97;
    heat = ease * 0.70;
    sizeMul = 1.0 + ease * 0.38;
  } else if (uProgress > 0.001) {
    // 6 distinct non-repetitive 3D particle dissolve choreographies!
    float style = floor(uDissolveStyle + 0.5);
    float stagger = aGlyphUv.x * 0.30 + randNoise * 0.10;
    if (style > 0.5 && style < 1.5) {
      stagger = (1.0 - aGlyphUv.x) * 0.30 + randNoise * 0.10;
    } else if (style >= 1.5 && style < 2.5) {
      stagger = clamp(rDist * 0.24, 0.0, 0.28) + randNoise * 0.10;
    } else if (style >= 2.5 && style < 3.5) {
      stagger = clamp((1.0 - min(1.0, rDist * 0.75)) * 0.26, 0.0, 0.28) + randNoise * 0.10;
    } else if (style >= 3.5 && style < 4.5) {
      stagger = (1.0 - aGlyphUv.y) * 0.26 + randNoise * 0.12;
    } else if (style >= 4.5) {
      stagger = abs(aGlyphUv.x - 0.5) * 0.42 + randNoise * 0.12;
    }
    float p = clamp((uProgress - stagger) / max(0.24, 1.0 - stagger), 0.0, 1.0);
    float pPow = pow(p, 1.28);

    if (style < 0.5) {
      // Style 0: Rightward Silk Wind Sweep
      float curlX = sin(p * 5.8 + randNoise * 14.0 + position.y * 2.5) * 0.34 * p;
      float curlY = cos(p * 4.4 + randNoise * 11.0 + position.x * 1.7) * 0.22 * p;
      pos += aScatter * pPow * 2.4 + vec3(pPow * 1.9 + curlX, pPow * 1.05 + curlY, pPow * 1.05);
    } else if (style < 1.5) {
      // Style 1: Leftward Counter-Wind Drift
      float curlX = cos(p * 5.2 + randNoise * 13.0) * 0.32 * p;
      float curlY = sin(p * 4.6 + position.x * 1.9 + randNoise * 9.0) * 0.24 * p;
      pos += vec3(-pPow * 2.2 - abs(aScatter.x) * pPow * 1.15 + curlX, -pPow * 0.55 + aScatter.y * pPow * 0.85 + curlY, -pPow * 1.25 + aScatter.z * pPow * 0.7);
    } else if (style < 2.5) {
      // Style 2: Radial Supernova Burst
      float burst = 1.25 + randNoise * 1.35;
      pos += vec3(rDir.x * pPow * 2.95 * burst + aScatter.x * pPow * 0.65, rDir.y * pPow * 2.05 * burst + aScatter.y * pPow * 0.55, (randNoise - 0.35) * pPow * 3.1);
    } else if (style < 3.5) {
      // Style 3: 3D Galactic Vortex Spiral
      float theta = pPow * (3.2 + randNoise * 1.8) * (aGlyphUv.x > 0.5 ? 1.0 : -1.0);
      float ca = cos(theta);
      float sa = sin(theta);
      vec2 rel = vec2(position.x, position.y);
      vec2 spun = vec2(rel.x * ca - rel.y * sa, rel.x * sa + rel.y * ca) * (1.0 + pPow * 0.65);
      pos.x = spun.x + uXShift + aScatter.x * pPow * 0.55;
      pos.y = spun.y + pPow * 0.45 + aScatter.y * pPow * 0.55;
      pos.z -= pPow * 2.6 + sin(theta) * 0.55 * p;
    } else if (style < 4.5) {
      // Style 4: Cascading Starlight Rain
      float sway = sin(p * 6.4 + randNoise * 18.0 + position.x * 1.4) * 0.42 * p;
      float drop = p * p * (2.6 + randNoise * 1.8);
      pos += vec3(sway + (randNoise - 0.5) * 0.65 * p, -drop, (randNoise - 0.4) * 1.4 * pPow);
    } else {
      // Style 5: Phoenix Embers & Opposing Harmonic Wave Shear
      float halfSign = aGlyphUv.y > 0.5 ? 1.0 : -1.0;
      float ribbon = sin(position.x * 2.2 + p * 6.5 + randNoise * 8.0) * 0.48 * p;
      pos += vec3(halfSign * pPow * 2.35 + aScatter.x * pPow * 0.65, pPow * 1.75 + ribbon + abs(aScatter.y) * pPow * 0.85, halfSign * pPow * 1.15);
    }

    alpha = (1.0 - smoothstep(0.16, 1.0, p)) * 0.96;
    heat = clamp(p * 1.32, 0.0, 1.0);
    sizeMul = mix(1.0, 0.42, p) + sin(p * 3.14159) * 0.34;
  } else {
    // Steady singing hold: razor-crisp legible characters with whisper-subtle stardust wisp (~3%) & traveling sheen
    float breath = sin(uTime * 1.6 + randNoise * 18.84);
    float isEdgeEmber = step(0.968, fract(aSeed * 23.17));
    float emberPhase = fract(uTime * 0.38 + randNoise * 7.13);
    pos.x += breath * 0.002 + isEdgeEmber * emberPhase * aScatter.x * 0.42;
    pos.y += cos(uTime * 1.4 + randNoise * 14.0) * 0.002 + isEdgeEmber * emberPhase * (0.38 + uBass * 0.18);
    pos.z += isEdgeEmber * emberPhase * 0.20;
    alpha = mix(0.97, (1.0 - emberPhase) * 0.68, isEdgeEmber);
    heat = isEdgeEmber * emberPhase * 0.78 + glint * 0.28;
    sizeMul = 1.0 + glint * 0.14;
  }

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float dist = max(1.6, -mvPosition.z);
  float basePx = (0.027 / (1.01905 * dist)) * uViewportHeight * uPixelRatio;
  gl_PointSize = clamp(basePx * sizeMul * (1.0 + uBass * 0.06), 1.25, 6.8);
  gl_Position = projectionMatrix * mvPosition;

  vec3 emberCol = vec3(1.0, 0.84, 0.48);
  vColor = mix(aColor * (1.06 + uBass * 0.16 + glint * 0.24), emberCol, clamp(heat, 0.0, 1.0));
  vAlpha = alpha;
  vHeat = heat;
  vGlint = glint;
}
`;

const LYRIC_DISSOLVE_FRAG = `
varying vec3 vColor;
varying float vAlpha;
varying float vKeep;
varying float vHeat;
varying float vGlint;

void main() {
  if (vKeep < 0.5 || vAlpha <= 0.01) discard;
  vec2 uv = gl_PointCoord - vec2(0.5);
  float d = length(uv);
  if (d > 0.5) discard;
  float core = smoothstep(0.5, 0.10, d);
  float hot = pow(smoothstep(0.28, 0.0, d), 2.0);
  vec3 col = vColor + vec3(1.0, 0.98, 0.92) * hot * (0.46 + vHeat * 0.36 + vGlint * 0.28);
  gl_FragColor = vec4(col, core * vAlpha);
}
`;

function getThreeBodySunPos(sunIdx: number, t: number, mot: number): [number, number, number] {
  const m = Math.max(0.15, mot);
  if (sunIdx === 0) {
    // Sun Alpha: sweeping golden figure-8 orbit
    const w = t * 0.34 * m;
    return [3.95 * Math.cos(w), 1.55 * Math.sin(w * 2.0), -2.0 + 2.35 * Math.sin(w)];
  }
  if (sunIdx === 1) {
    // Sun Beta: inclined cyan-blue main-sequence companion
    const w = t * 0.42 * m + 2.094;
    return [3.65 * Math.cos(w), 2.15 * Math.sin(w + 0.58), -2.0 + 2.55 * Math.sin(w)];
  }
  // Sun Gamma: counter-inclined crimson dwarf
  const w = t * 0.28 * m + 4.189;
  return [3.45 * Math.cos(w), -1.85 * Math.cos(w * 1.24), -2.0 + 2.25 * Math.sin(w)];
}

function sampleLyricTextToParticles(
  text: string,
  posArr: Float32Array,
  scatterArr: Float32Array,
  seedArr: Float32Array,
  glyphUvArr: Float32Array,
  colArr: Float32Array,
  maxCount: number,
  accentHex: string,
  lyricSize: number
): void {
  const clean = (text || '').trim();
  seedArr.fill(-1);
  if (!clean) return;

  const W = 1680;
  const H = 240;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Consistent uniform typographic sizing across short and long lines!
  let fontSize = Math.max(54, Math.min(82, Math.round(lyricSize * 1.38)));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${fontSize}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;
  while (ctx.measureText(clean).width > W - 110 && fontSize > 36) {
    fontSize -= 2;
    ctx.font = `700 ${fontSize}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;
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
  if (totalPixels === 0) return;

  const [ar, ag, ab] = parseHexToRgb(accentHex);
  const cr = ar / 255;
  const cg = ag / 255;
  const cb = ab / 255;

  const take = Math.min(maxCount, totalPixels);
  const step = totalPixels / take;
  const worldW = 9.2;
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

    // Luminous warm-ivory to champagne-gold horizontal gradient
    const mixAmt = Math.min(1, Math.max(0, (gu - 0.12) * 1.12));
    colArr[i3] = 1.0 * (1 - mixAmt * 0.36) + Math.min(1, cr + 0.14) * (mixAmt * 0.36);
    colArr[i3 + 1] = 0.99 * (1 - mixAmt * 0.36) + Math.min(1, cg + 0.14) * (mixAmt * 0.36);
    colArr[i3 + 2] = 0.96 * (1 - mixAmt * 0.36) + Math.min(1, cb + 0.12) * (mixAmt * 0.36);
  }
}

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

function renderAstrolabeDialCanvas(canvas: HTMLCanvasElement, accentHex: string): void {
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

function renderAstrolabeGearCanvas(canvas: HTMLCanvasElement, accentHex: string): void {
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

function renderAstrolabePointerCanvas(canvas: HTMLCanvasElement, accentHex: string): void {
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

function renderEditorialFrameCanvas(canvas: HTMLCanvasElement, accentHex: string): void {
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
  ctx.fillText('MELOHARBOR // TYPOGRAPHY PV', padX + 18, padY + 28);
  ctx.textAlign = 'right';
  ctx.fillText('EDITION 3D · SOUNDSTAGE', W - padX - 18, padY + 28);
  ctx.restore();
}

function splitEditorialPoeticLine(text: string): [string, string] {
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

function drawEditorialPvCanvas(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  params: {
    text: string;
    translation: string;
    eyebrow: string;
    lyricSize: number;
    accentHex: string;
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
    ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
    ctx.shadowBlur = 10;
    ctx.fillText(params.eyebrow, W / 2, H * 0.17);
  }

  const [partA, partB] = splitEditorialPoeticLine(params.text);
  const hasTwoLines = Boolean(partB);
  const fontFamily = '"STZhongsong", "Songti SC", "Georgia", "Segoe UI Variable Display", "Microsoft YaHei UI", serif';
  let fontPx = Math.max(66, Math.min(96, Math.round(params.lyricSize * (hasTwoLines ? 1.42 : 1.56))));
  ctx.font = `700 ${fontPx}px ${fontFamily}`;
  const longest = partA.length >= partB.length ? partA : partB;
  while (ctx.measureText(longest).width > W - 180 && fontPx > 44) {
    fontPx -= 3;
    ctx.font = `700 ${fontPx}px ${fontFamily}`;
  }

  const drawCalligraphy = (lineStr: string, yPos: number, goldenEmph: boolean) => {
    // Soft bloom pass
    ctx.save();
    ctx.shadowColor = `rgba(${ar}, ${ag}, ${ab}, ${goldenEmph ? 0.88 : 0.65})`;
    ctx.shadowBlur = 46;
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 0.9)`;
    ctx.fillText(lineStr, W / 2, yPos);
    ctx.restore();

    // Luminous crisp foreground pass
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
    ctx.shadowColor = 'rgba(0, 0, 0, 0.62)';
    ctx.shadowBlur = 12;
    ctx.fillStyle = grad;
    ctx.fillText(lineStr, W / 2, yPos);
    ctx.restore();
  };

  if (hasTwoLines) {
    drawCalligraphy(partA, H * 0.40, false);
    drawCalligraphy(partB, H * 0.60, true);
  } else {
    drawCalligraphy(partA, H * 0.48, false);
  }

  // Refined luminous golden signature divider + center diamond
  const ruleY = hasTwoLines ? H * 0.74 : H * 0.66;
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

  if (params.translation) {
    ctx.font = '400 32px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
    ctx.fillStyle = `rgba(${Math.min(255, ar + 55)}, ${Math.min(255, ag + 55)}, ${Math.min(255, ab + 48)}, 0.88)`;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = 12;
    ctx.fillText(params.translation, W / 2, ruleY + 46);
  }

  ctx.restore();
}

function renderFullBleedDiscCoverCanvas(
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
    ctx.fillText((artist || 'MeloHarbor').slice(0, 16), S / 2, S * 0.72);
  }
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
    ctx.fillText((artist || 'MeloHarbor').slice(0, 20), S / 2, S * 0.86);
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

  // Uniform balanced typographic scale so short (4-char) and long (22-char) lines never wildly jump in size!
  const activePx = Math.max(46, Math.min(72, Math.round(params.lyricSize * 1.22)));
  const inactivePx = Math.round(activePx * 0.76);
  let fontSize = params.isActive ? activePx : inactivePx;
  ctx.font = `${params.isActive ? '600' : '400'} ${fontSize}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;

  while (ctx.measureText(mainText).width > W - 120 && fontSize > 34) {
    fontSize -= 2;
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
    // Unified luminous active lyric with multi-pass champagne-gold bloom (no word-by-word scan dimming by default)
    const drawActiveText = () => {
      const grad = ctx.createLinearGradient(W * 0.2, 0, W * 0.8, 0);
      grad.addColorStop(0, '#fffbf2');
      grad.addColorStop(0.5, '#ffffff');
      grad.addColorStop(1, `rgb(${Math.min(255, ar + 36)}, ${Math.min(255, ag + 36)}, ${Math.min(255, ab + 36)})`);
      ctx.fillStyle = grad;
      ctx.fillText(mainText, W / 2, centerY);
    };

    // Pass 1: Wide ethereal golden bloom halo
    ctx.save();
    ctx.shadowColor = params.isHovered
      ? `rgba(${ar}, ${ag}, ${ab}, 0.95)`
      : `rgba(${ar}, ${ag}, ${ab}, 0.72)`;
    ctx.shadowBlur = 46;
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 0.85)`;
    ctx.fillText(mainText, W / 2, centerY);
    ctx.restore();

    // Pass 2: Tight bright ivory-white core luminescence
    ctx.save();
    ctx.shadowColor = 'rgba(255, 250, 236, 0.78)';
    ctx.shadowBlur = 18;
    drawActiveText();
    ctx.restore();

    // Pass 3: Razor-crisp foreground stroke readability over any bright background
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.58)';
    ctx.shadowBlur = 8;
    drawActiveText();
    ctx.restore();

    // Glowing luminous underline light-beam
    const lineW = Math.min(W * 0.42, Math.max(170, ctx.measureText(mainText).width * 0.42));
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
    ctx.fillRect(W / 2 - lineW / 2, centerY + fontSize * 0.64, lineW, 2.8);
    ctx.restore();
  } else {
    ctx.save();
    ctx.shadowColor = params.isHovered
      ? `rgba(${ar}, ${ag}, ${ab}, 0.75)`
      : `rgba(${ar}, ${ag}, ${ab}, 0.28)`;
    ctx.shadowBlur = params.isHovered ? 24 : 14;
    ctx.fillStyle = params.isHovered
      ? `rgba(${Math.min(255, ar + 45)}, ${Math.min(255, ag + 45)}, ${Math.min(255, ab + 45)}, 0.96)`
      : 'rgba(242, 236, 224, 0.60)';
    ctx.fillText(mainText, W / 2, centerY);
    ctx.restore();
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
  const cAurora = new THREE.Color('#82e6c8');
  const cIce = new THREE.Color('#a8d4ff');
  const cViolet = new THREE.Color('#bba0ff');
  const tmpCol = new THREE.Color();

  // Precompute 12 edges + 8 vertices of unit cube for precision architectural hypercube sculpture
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
      // Gallery-grade 3-arm Logarithmic Spiral Galaxy with incandescent core, dust ridges & champagne star-halo
      if (i < count * 0.16) {
        const r = Math.pow(Math.random(), 1.8) * 2.25;
        const a = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        x = r * Math.sin(phi) * Math.cos(a);
        y = r * Math.cos(phi) * 0.42;
        z = r * Math.sin(phi) * Math.sin(a) - 2.0;
        tmpCol.lerpColors(cPure, cAccentLight, r / 2.25);
      } else if (i < count * 0.88) {
        const arms = 3;
        const arm = i % arms;
        const tArm = (i - count * 0.16) / (count * 0.72);
        const radius = 1.4 + Math.pow(tArm, 0.72) * 10.2;
        const isRidge = i % 3 !== 0; // 2/3 tight luminous core arm, 1/3 gossamer trailing dust veil
        const spin = radius * 0.46 + (arm / arms) * Math.PI * 2 + (isRidge ? 0 : 0.24);
        const spreadAmp = isRidge ? 0.18 + radius * 0.045 : 0.52 + radius * 0.12;
        const lx = Math.cos(spin) * radius + (Math.random() - 0.5) * spreadAmp;
        const ly = (Math.random() - 0.5) * (isRidge ? 0.22 + radius * 0.035 : 0.6 + radius * 0.06);
        const lz = Math.sin(spin) * radius + (Math.random() - 0.5) * spreadAmp;
        const [ry, rz] = rotatePointX(ly, lz, 0.66);
        const [rx, ry2] = rotatePointZ(lx, ry, -0.18);
        x = rx;
        y = ry2;
        z = rz - 2.0;
        const tCol = Math.min(1, radius / 11.4);
        if (tCol < 0.3) tmpCol.lerpColors(cPure, cAccentLight, tCol / 0.3);
        else if (tCol < 0.7) tmpCol.lerpColors(cAccentLight, cAccent, (tCol - 0.3) / 0.4);
        else tmpCol.lerpColors(cAccent, isRidge ? cIce : cAccentDeep, (tCol - 0.7) / 0.3);
      } else {
        const a = Math.random() * Math.PI * 2;
        const r = 3.8 + Math.random() * 9.8;
        const lx = Math.cos(a) * r;
        const ly = (Math.random() - 0.5) * 6.2;
        const lz = Math.sin(a) * r * 0.55;
        x = lx;
        y = ly;
        z = lz - 3.2;
        tmpCol.lerpColors(cAccentLight, cIce, Math.random() * 0.55);
      }
    } else if (preset === 'blackhole_accretion') {
      // Gargantua Cinematic Accretion Disk: inner incandescent photon sparks + 4-arm Keplerian disk + Einstein lensing arches
      if (i < count * 0.14) {
        // Razor-crisp inner photon-ring sparks hugging the event horizon
        const a = (i / (count * 0.14)) * Math.PI * 2 + (Math.random() - 0.5) * 0.05;
        const r = 1.66 + Math.pow(Math.random(), 2.2) * 0.32;
        const [rx, ry] = rotatePointZ(Math.cos(a) * r, Math.sin(a) * r, -0.16);
        x = rx;
        y = ry;
        z = -1.4 + (Math.random() - 0.5) * 0.14;
        tmpCol.lerpColors(cPure, cAccentLight, Math.random() * 0.5);
      } else if (i < count * 0.76) {
        const f = (i - count * 0.14) / (count * 0.62);
        const arm = i % 4;
        const r = 1.72 + Math.pow(f, 1.38) * 7.2;
        const spiralAngle = Math.log(r) * 3.1 + (arm / 4) * Math.PI * 2 + f * Math.PI * 2 * 16;
        const jitterA = (Math.random() - 0.5) * (0.22 + (r - 1.7) * 0.04);
        const a = spiralAngle + jitterA;
        const thickness = 0.05 + Math.pow((r - 1.7) / 7.2, 1.35) * 0.30;
        const lx = Math.cos(a) * r;
        const ly = (Math.random() - 0.5) * thickness;
        const lz = Math.sin(a) * r;
        const [ry, rz] = rotatePointX(ly, lz, 0.44);
        const [rx, ry2] = rotatePointZ(lx, ry, -0.16);
        x = rx;
        y = ry2;
        z = rz - 1.4;
        const heat = Math.max(0, 1 - (r - 1.72) / 6.6);
        if (heat > 0.65) tmpCol.lerpColors(cAccentLight, cPure, (heat - 0.65) / 0.35);
        else if (heat > 0.3) tmpCol.lerpColors(cAmberHot, cAccentLight, (heat - 0.3) / 0.35);
        else tmpCol.lerpColors(cAmberDeep, cAmberHot, heat / 0.3);
      } else {
        // Upper & Lower Curved Gravitational-Lensing Einstein Photon Halos
        const isUpper = i % 2 === 0;
        const rArch = 1.66 + Math.pow(Math.random(), 2.1) * 1.45;
        const theta = (Math.random() * 0.88 + 0.06) * Math.PI;
        const lx = Math.cos(theta) * rArch * 1.12;
        const ly = (isUpper ? 1 : -1) * Math.sin(theta) * rArch * (isUpper ? 1.02 : 0.84);
        const lz = -0.22 - Math.sin(theta) * 0.68 + (Math.random() - 0.5) * 0.16;
        const [rx, ry] = rotatePointZ(lx, ly, -0.16);
        x = rx;
        y = ry;
        z = lz - 1.4;
        const edgeHeat = Math.max(0, 1 - (rArch - 1.66) / 1.45);
        tmpCol.lerpColors(cAccent, cPure, edgeHeat * 0.86);
      }
    } else if (preset === 'cover_particles') {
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
        z = -1.4;
        tmpCol.setRGB(
          Math.min(1, Math.pow(R, 0.92) * 1.06 + 0.03),
          Math.min(1, Math.pow(G, 0.92) * 1.06 + 0.03),
          Math.min(1, Math.pow(B, 0.92) * 1.06 + 0.03)
        );
      } else {
        z = -1.4;
        tmpCol.lerpColors(cAccentLight, cAccentDeep, u);
      }
    } else if (preset === 'quantum_sphere') {
      // Concentric Dual-Shell Geodesic Dyson Sphere + Meridian Arcs + 3 Tilted Gyroscopic Energy Rings
      if (i < count * 0.22) {
        // Luminous inner quantum nucleus shell
        const idx = i / (count * 0.22);
        const phi = Math.acos(1 - 2 * idx);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;
        const r = 1.95 + (Math.random() - 0.5) * 0.08;
        x = r * Math.sin(phi) * Math.cos(theta);
        y = r * Math.cos(phi);
        z = r * Math.sin(phi) * Math.sin(theta) - 1.6;
        tmpCol.lerpColors(cPure, cAccentLight, (Math.cos(phi) + 1) * 0.45);
      } else if (i < count * 0.68) {
        // Outer crystalline geodesic sphere + subtle latitude bands
        const idx = (i - count * 0.22) / (count * 0.46);
        const phi = Math.acos(1 - 2 * idx);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;
        const bandHighlight = Math.abs(Math.sin(phi * 6)) < 0.14;
        const r = 3.85 + (bandHighlight ? 0.06 : 0) + (Math.random() - 0.5) * 0.06;
        x = r * Math.sin(phi) * Math.cos(theta);
        y = r * Math.cos(phi);
        z = r * Math.sin(phi) * Math.sin(theta) - 1.6;
        tmpCol.copy(bandHighlight ? cPure : cAccent).lerp(cIce, bandHighlight ? 0.18 : 0.08);
      } else {
        // 3 mutually tilted gossamer gyroscopic rings
        const ringIdx = i % 3;
        const angle = ((i - count * 0.68) / (count * 0.32)) * Math.PI * 2 * 3;
        const r = ringIdx === 0 ? 5.15 : ringIdx === 1 ? 5.95 : 6.75;
        const lx = Math.cos(angle) * r + (Math.random() - 0.5) * 0.07;
        const ly = (Math.random() - 0.5) * 0.07;
        const lz = Math.sin(angle) * r + (Math.random() - 0.5) * 0.07;
        const tiltX = ringIdx === 0 ? 0.55 : ringIdx === 1 ? -0.68 : 1.15;
        const tiltZ = ringIdx === 0 ? 0.26 : ringIdx === 1 ? -0.38 : 0.58;
        const [ry, rz] = rotatePointX(ly, lz, tiltX);
        const [rx, ry2] = rotatePointZ(lx, ry, tiltZ);
        x = rx;
        y = ry2;
        z = rz - 1.6;
        tmpCol.copy(ringIdx === 0 ? cPure : ringIdx === 1 ? cAccentLight : cIce);
      }
    } else if (preset === 'dna_helix') {
      // Sculptural Quantized Double Helix: 2 glowing braided phosphate strands + 28 crisp discrete base-pair rungs + junction nodes!
      if (i < count * 0.64) {
        const strand = i % 2 === 0 ? 0 : Math.PI;
        const tLocal = (i / (count * 0.64) - 0.5) * 16.4;
        const angle = tLocal * 0.68;
        const rHelix = 2.55;
        // Thin braided ribbon thickness for silky architectural depth
        const subAngle = (i % 5) * 1.256;
        const tubeR = 0.11;
        const lx = tLocal * 0.88;
        const ly = Math.cos(angle + strand) * rHelix + Math.cos(subAngle) * tubeR;
        const lz = Math.sin(angle + strand) * rHelix + Math.sin(subAngle) * tubeR;
        const [rx, ry] = rotatePointZ(lx, ly, 0.22);
        x = rx;
        y = ry;
        z = lz - 1.8;
        tmpCol.lerpColors(strand === 0 ? cPure : cAccent, strand === 0 ? cAccentLight : cIce, 0.32);
      } else if (i < count * 0.90) {
        // 28 discrete evenly spaced base-pair rungs (crisp architectural ladder, zero random fog!)
        const rungCount = 28;
        const rungIdx = i % rungCount;
        const tRung = ((rungIdx + 0.5) / rungCount - 0.5) * 15.6;
        const angle = tRung * 0.68;
        const bridge = (Math.random() - 0.5) * 2;
        const rHelix = 2.52;
        const lx = tRung * 0.88 + (Math.random() - 0.5) * 0.04;
        const ly = Math.cos(angle) * rHelix * bridge;
        const lz = Math.sin(angle) * rHelix * bridge;
        const [rx, ry] = rotatePointZ(lx, ly, 0.22);
        x = rx;
        y = ry;
        z = lz - 1.8;
        tmpCol.lerpColors(cAccentLight, bridge >= 0 ? cPure : cIce, Math.abs(bridge) * 0.72);
      } else {
        // Luminous nucleotide junction light-beads at each rung anchor
        const rungCount = 28;
        const rungIdx = i % rungCount;
        const strand = (Math.floor(i / rungCount) % 2) * Math.PI;
        const tRung = ((rungIdx + 0.5) / rungCount - 0.5) * 15.6;
        const angle = tRung * 0.68;
        const rHelix = 2.55;
        const lx = tRung * 0.88 + (Math.random() - 0.5) * 0.14;
        const ly = Math.cos(angle + strand) * rHelix + (Math.random() - 0.5) * 0.14;
        const lz = Math.sin(angle + strand) * rHelix + (Math.random() - 0.5) * 0.14;
        const [rx, ry] = rotatePointZ(lx, ly, 0.22);
        x = rx;
        y = ry;
        z = lz - 1.8;
        tmpCol.copy(cPure);
      }
    } else if (preset === 'aurora_ribbon') {
      // 4 Flowing Silk-Curtain Aurora Waves with crisp vertical magnetic light striations & emerald-gold-violet spectrum
      const curtain = i % 4;
      const tCurtain = Math.floor(i / 4) / Math.max(1, Math.floor(count / 4));
      const s = (tCurtain - 0.5) * 20.0 + (Math.random() - 0.5) * 0.16;
      // Quantized vertical shimmer columns along the curtain
      const vFrac = Math.pow(Math.random(), 0.78); // denser luminous lower hem, gossamer rising crown
      const h = (vFrac - 0.42) * 5.8;
      const wave =
        Math.sin(s * 0.34 + curtain * 1.55) * 2.1 +
        Math.cos(s * 0.18 - curtain * 0.9) * 1.1;
      x = s;
      y = h + Math.cos(s * 0.24 + curtain * 1.2) * 0.95 + (curtain - 1.5) * 0.65;
      z = wave - 2.6 + (curtain - 1.5) * 1.45;
      if (vFrac < 0.25) tmpCol.lerpColors(cPure, cAurora, vFrac / 0.25);
      else if (vFrac < 0.65) tmpCol.lerpColors(cAurora, cAccentLight, (vFrac - 0.25) / 0.4);
      else tmpCol.lerpColors(cAccentLight, cViolet, (vFrac - 0.65) / 0.35);
    } else if (preset === 'star_waterfall') {
      // THREE-BODY TRI-SOLAR ORBITAL SYSTEM (三体·三日环绕): 3 incandescent orbiting suns + sweeping 3D figure-8 trails + Trisolaris crystal planet!
      const pCorona = count * 0.36;
      const pTrail = count * 0.78;
      const pPlanet = count * 0.92;
      const cSunGold = new THREE.Color('#ffcf6b');
      const cSunBlue = new THREE.Color('#80d4ff');
      const cSunRed = new THREE.Color('#ff724c');

      if (i < pCorona) {
        // Dense coronal photosphere shells & flare prominences anchored on the 3 suns
        const sunIdx = i % 3;
        const [sx, sy, sz] = getThreeBodySunPos(sunIdx, 0, 1);
        const baseR = sunIdx === 0 ? 0.88 : sunIdx === 1 ? 0.68 : 0.56;
        const shellR = baseR * (0.45 + Math.pow(Math.random(), 0.72) * 0.95);
        const a = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        x = sx + shellR * Math.sin(phi) * Math.cos(a);
        y = sy + shellR * Math.cos(phi);
        z = sz + shellR * Math.sin(phi) * Math.sin(a);
        const sc = sunIdx === 0 ? cSunGold : sunIdx === 1 ? cSunBlue : cSunRed;
        tmpCol.lerpColors(cPure, sc, Math.min(1, shellR / (baseR * 1.3)));
      } else if (i < pTrail) {
        // Sweeping luminous figure-8 / three-body orbital ribbons trailing behind each sun!
        const sunIdx = i % 3;
        const frac = (i - pCorona) / Math.max(1, pTrail - pCorona);
        const [tx0, ty0, tz0] = getThreeBodySunPos(sunIdx, -frac * 5.2, 1);
        const spread = 0.06 + frac * 0.28;
        x = tx0 + (Math.random() - 0.5) * spread;
        y = ty0 + (Math.random() - 0.5) * spread;
        z = tz0 + (Math.random() - 0.5) * spread;
        const sc = sunIdx === 0 ? cSunGold : sunIdx === 1 ? cSunBlue : cSunRed;
        tmpCol.lerpColors(cPure, sc, 0.35 + frac * 0.6);
      } else if (i < pPlanet) {
        // Trisolaris planet + fine tilted golden ring orbiting the shared gravitational center
        const localIdx = i - pTrail;
        const localTotal = Math.max(1, pPlanet - pTrail);
        if (localIdx < localTotal * 0.55) {
          const idx = localIdx / (localTotal * 0.55);
          const phi = Math.acos(1 - 2 * idx);
          const theta = Math.PI * (1 + Math.sqrt(5)) * localIdx;
          const r = 0.44;
          x = r * Math.sin(phi) * Math.cos(theta);
          y = r * Math.cos(phi);
          z = r * Math.sin(phi) * Math.sin(theta) - 2.0;
          tmpCol.lerpColors(cIce, cPure, 0.45);
        } else {
          const ang = Math.random() * Math.PI * 2;
          const r = 0.68 + Math.random() * 0.44;
          const lx = Math.cos(ang) * r;
          const ly = (Math.random() - 0.5) * 0.03;
          const lz = Math.sin(ang) * r;
          const [ry, rz] = rotatePointX(ly, lz, 0.62);
          x = lx;
          y = ry;
          z = rz - 2.0;
          tmpCol.lerpColors(cAccent, cPure, 0.5);
        }
      } else {
        // Subtle deep gravitational stardust halo
        const r = 4.6 + Math.random() * 4.4;
        const a = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        x = r * Math.sin(phi) * Math.cos(a);
        y = r * Math.cos(phi) * 0.72;
        z = r * Math.sin(phi) * Math.sin(a) - 2.0;
        tmpCol.lerpColors(cAccentDeep, cAccentLight, Math.random());
      }
    } else if (preset === 'lyric_dissolve') {
      // Background formation stays quiescent (hidden during lyric_dissolve mode)
      x = 0;
      y = 0;
      z = -20;
      tmpCol.copy(cAccent);
    } else if (preset === 'astrolabe_clock' || preset === 'kinetic_editorial') {
      // Serene perimeter constellation stardust ring framing Typography PV stages without cluttering lyrics!
      const angle = (i / Math.max(1, count)) * Math.PI * 2 * 19 + Math.random() * 0.24;
      const r = 4.8 + Math.pow(Math.random(), 0.78) * 7.6;
      const lx = Math.cos(angle) * r;
      const ly = (Math.random() - 0.5) * 7.2;
      const lz = Math.sin(angle) * r * 0.55 - 3.6;
      x = lx;
      y = ly;
      z = lz;
      tmpCol.lerpColors(cAccentDeep, i % 5 === 0 ? cPure : cAccentLight, Math.random() * 0.85);
    } else if (preset === 'cyber_cube') {
      // ARCHITECTURAL 4D TESSERACT SANCTUARY (triple nested golden-ratio cubes + vertex light-beads + subtle crystal face lattice + equatorial calibration ring!)
      const p0 = count * 0.28; // Outer cube crisp double-rail edges
      const p1 = count * 0.50; // Middle golden-ratio cube rotated 45 deg around Y
      const p2 = count * 0.64; // Inner hyper-core cube
      const p3 = count * 0.78; // 8 diagonal 4D hyper-struts + central singularity core
      const p4 = count * 0.86; // Luminous corner vertex star-nodes
      const p5 = count * 0.93; // Subtle crystal face grid lattice (restrained & clean!)
      let lx = 0;
      let ly = 0;
      let lz = 0;

      if (i < p0) {
        const edge = cubeEdges[i % cubeEdges.length];
        const tEdge = Math.random();
        const rail = i % 2 === 0 ? 3.85 : 3.72; // crisp beveled double-rail
        const jitter = (Math.random() - 0.5) * 0.035;
        lx = (edge[0][0] + (edge[1][0] - edge[0][0]) * tEdge) * rail + jitter;
        ly = (edge[0][1] + (edge[1][1] - edge[0][1]) * tEdge) * rail + jitter;
        lz = (edge[0][2] + (edge[1][2] - edge[0][2]) * tEdge) * rail + jitter;
        tmpCol.lerpColors(cAccent, cPure, Math.abs(tEdge - 0.5) * 1.4);
      } else if (i < p1) {
        // Middle nested cube rotated 45° for sacred diamond-cube crystal geometry!
        const edge = cubeEdges[i % cubeEdges.length];
        const tEdge = Math.random();
        const half = 2.48;
        const cx = (edge[0][0] + (edge[1][0] - edge[0][0]) * tEdge) * half;
        const cy = (edge[0][1] + (edge[1][1] - edge[0][1]) * tEdge) * half;
        const cz = (edge[0][2] + (edge[1][2] - edge[0][2]) * tEdge) * half;
        const c45 = Math.SQRT1_2;
        lx = cx * c45 - cz * c45;
        ly = cy;
        lz = cx * c45 + cz * c45;
        tmpCol.lerpColors(cAccentLight, cIce, 0.28);
      } else if (i < p2) {
        const edge = cubeEdges[i % cubeEdges.length];
        const tEdge = Math.random();
        const half = 1.26;
        lx = (edge[0][0] + (edge[1][0] - edge[0][0]) * tEdge) * half;
        ly = (edge[0][1] + (edge[1][1] - edge[0][1]) * tEdge) * half;
        lz = (edge[0][2] + (edge[1][2] - edge[0][2]) * tEdge) * half;
        tmpCol.lerpColors(cPure, cAccentLight, 0.4);
      } else if (i < p3) {
        if (i % 5 === 0) {
          // Central incandescent quantum core gem
          const r = Math.pow(Math.random(), 1.5) * 0.55;
          const a = Math.random() * Math.PI * 2;
          const phi = Math.acos(2 * Math.random() - 1);
          lx = r * Math.sin(phi) * Math.cos(a);
          ly = r * Math.cos(phi);
          lz = r * Math.sin(phi) * Math.sin(a);
          tmpCol.copy(cPure);
        } else {
          // 8 diagonal tesseract hyper-struts connecting inner <-> outer vertices
          const cornerIdx = i % 8;
          const sx = cornerIdx & 1 ? 1 : -1;
          const sy = cornerIdx & 2 ? 1 : -1;
          const sz = cornerIdx & 4 ? 1 : -1;
          const tStrut = Math.random();
          const half = 1.26 + tStrut * (3.85 - 1.26);
          lx = sx * half;
          ly = sy * half;
          lz = sz * half;
          tmpCol.lerpColors(cPure, cAccent, tStrut);
        }
      } else if (i < p4) {
        // Luminous precision light-beads at all 16 inner & outer corners
        const isOuterCorner = i % 2 === 0;
        const cornerIdx = Math.floor(i / 2) % 8;
        const half = isOuterCorner ? 3.85 : 1.26;
        const sx = cornerIdx & 1 ? 1 : -1;
        const sy = cornerIdx & 2 ? 1 : -1;
        const sz = cornerIdx & 4 ? 1 : -1;
        const r = Math.pow(Math.random(), 1.8) * 0.22;
        const a = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        lx = sx * half + r * Math.sin(phi) * Math.cos(a);
        ly = sy * half + r * Math.cos(phi);
        lz = sz * half + r * Math.sin(phi) * Math.sin(a);
        tmpCol.copy(cPure);
      } else if (i < p5) {
        // Delicate architectural crosshairs on the 6 faces of the outer cube (clean, zero clutter!)
        const face = i % 6;
        const tLine = (Math.random() - 0.5) * 2 * 3.82;
        const axis = Math.floor(i / 6) % 2;
        const uCoord = axis === 0 ? tLine : 0;
        const vCoord = axis === 1 ? tLine : 0;
        const h = 3.82;
        if (face === 0) { lx = uCoord; ly = vCoord; lz = h; }
        else if (face === 1) { lx = uCoord; ly = vCoord; lz = -h; }
        else if (face === 2) { lx = h; ly = uCoord; lz = vCoord; }
        else if (face === 3) { lx = -h; ly = uCoord; lz = vCoord; }
        else if (face === 4) { lx = uCoord; ly = h; lz = vCoord; }
        else { lx = uCoord; ly = -h; lz = vCoord; }
        tmpCol.lerpColors(cAccentDeep, cAccentLight, 0.55);
      } else {
        // Sleek equatorial calibration halo orbiting the hypercube
        const a = ((i - p5) / Math.max(1, count - p5)) * Math.PI * 2;
        const r = 5.95 + (Math.random() - 0.5) * 0.08;
        lx = Math.cos(a) * r;
        ly = (Math.random() - 0.5) * 0.06;
        lz = Math.sin(a) * r;
        tmpCol.lerpColors(cAccent, cPure, 0.45);
      }

      const [ry, rz] = rotatePointX(ly, lz, 0.44);
      const [rx, ry2] = rotatePointZ(lx, ry, 0.22);
      x = rx;
      y = ry2;
      z = rz - 1.8;
    } else if (preset === 'tidal_ring') {
      // Sculpted Saturnian Planet with Equatorial Cloud Bands + 4 Concentric Rings with Crisp Cassini Division + 3 Orbiting Moonlets
      if (i < count * 0.24) {
        const idx = i / (count * 0.24);
        const phi = Math.acos(1 - 2 * idx);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;
        const r = 1.92;
        x = r * Math.sin(phi) * Math.cos(theta);
        y = r * Math.cos(phi) * 0.92; // authentic oblate planetary elegance
        z = r * Math.sin(phi) * Math.sin(theta) - 1.6;
        const band = 0.5 + 0.5 * Math.sin(phi * 10);
        tmpCol.lerpColors(cAccent, cPure, band * 0.68);
      } else if (i < count * 0.96) {
        // 4 Rings with genuine Cassini dark gap between r=4.85 and r=5.45!
        const band = i % 4;
        const ringRanges: Array<[number, number]> = [
          [2.75, 3.55], // Inner C ring
          [3.65, 4.85], // Dense luminous B ring
          [5.48, 6.65], // Crisp outer A ring (after Cassini gap!)
          [7.05, 7.65], // Gossamer F ring
        ];
        const [rMin, rMax] = ringRanges[band];
        const angle = (i / count) * Math.PI * 2 * 31 + Math.random() * 0.05;
        const r = rMin + Math.random() * (rMax - rMin);
        const lx = Math.cos(angle) * r;
        const ly = (Math.random() - 0.5) * 0.06;
        const lz = Math.sin(angle) * r;
        const [ry, rz] = rotatePointX(ly, lz, 0.6);
        const [rx, ry2] = rotatePointZ(lx, ry, -0.22);
        x = rx;
        y = ry2;
        z = rz - 1.6;
        tmpCol.copy(band === 1 ? cPure : band === 2 ? cAccentLight : band === 0 ? cAccent : cIce);
      } else {
        // 3 delicate glowing shepherd moonlets
        const moonIdx = i % 3;
        const mAng = moonIdx * 2.15 + 0.4;
        const mR = moonIdx === 0 ? 5.16 : moonIdx === 1 ? 6.85 : 8.15;
        const rDot = Math.pow(Math.random(), 1.6) * 0.24;
        const a = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const lx = Math.cos(mAng) * mR + rDot * Math.sin(phi) * Math.cos(a);
        const ly = rDot * Math.cos(phi);
        const lz = Math.sin(mAng) * mR + rDot * Math.sin(phi) * Math.sin(a);
        const [ry, rz] = rotatePointX(ly, lz, 0.6);
        const [rx, ry2] = rotatePointZ(lx, ry, -0.22);
        x = rx;
        y = ry2;
        z = rz - 1.6;
        tmpCol.copy(cPure);
      }
    } else {
      // sound_contour: Architectural 100x100 Concentric Harmonic Wave Amphitheater
      const side = Math.ceil(Math.sqrt(count));
      const row = Math.floor(i / side);
      const col = i % side;
      const gx = (col / Math.max(1, side - 1) - 0.5) * 19.0;
      const gz = (row / Math.max(1, side - 1) - 0.5) * 13.0;
      const radial = Math.hypot(gx * 0.72, gz);
      const gy = -1.7 + Math.cos(radial * 0.85) * 0.48 * Math.exp(-radial * 0.08) + Math.sin(gx * 0.42) * 0.28;
      const [ry, rz] = rotatePointX(gy, gz, 0.36);
      x = gx;
      y = ry;
      z = rz - 2.2;
      const crest = Math.max(0, Math.min(1, 0.52 + Math.cos(radial * 0.85) * 0.48));
      tmpCol.lerpColors(cAccentDeep, crest > 0.72 ? cPure : cAccentLight, crest);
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
  particlesEnabled = true,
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
    particlesEnabled,
    interactionMode,
    transparentBg,
    motion,
    coverImageUrl,
    themeAccent,
  });
  propsRef.current = {
    preset,
    showLyricsIn3D,
    particlesEnabled,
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

    // 2. Primary 3D Architectural Particle Cloud (10,000 ultra-fine luminous points on ultra!)
    const count = qualityTier === 'ultra' ? 10000 : qualityTier === 'balanced' ? 5625 : 2500;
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
      // Refined jewel-like micro-star distribution (crisp filigree + rare bright anchor stars)
      pSizes[i] = 0.052 + Math.pow(Math.random(), 2.8) * 0.135;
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

    // 2A. Dedicated Ultra-HD 320x320 (102,400 micro-particles!) GPU 3D Album Cover Silk Wave Tapestry
    const coverSide = qualityTier === 'ultra' ? 320 : qualityTier === 'balanced' ? 224 : 144;
    const coverCount = coverSide * coverSide;
    const coverWorldSize = 7.6;
    const coverBasePos = new Float32Array(coverCount * 3);
    const coverColors = new Float32Array(coverCount * 3);
    const coverLumas = new Float32Array(coverCount);
    const coverSeeds = new Float32Array(coverCount);

    const cellStep = coverWorldSize / Math.max(1, coverSide - 1);
    for (let i = 0; i < coverCount; i++) {
      const cx = i % coverSide;
      const cy = Math.floor(i / coverSide);
      // Airy sub-cell organic dispersion breaks grid lines and gives delicate tactile micro-particle breathing room
      const jx = (Math.random() - 0.5) * cellStep * 0.56;
      const jy = (Math.random() - 0.5) * cellStep * 0.56;
      const jz = (Math.random() - 0.5) * 0.075;
      coverBasePos[i * 3] = (cx / Math.max(1, coverSide - 1) - 0.5) * coverWorldSize + jx;
      coverBasePos[i * 3 + 1] = -(cy / Math.max(1, coverSide - 1) - 0.5) * coverWorldSize + jy;
      coverBasePos[i * 3 + 2] = jz;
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
      uVinylFade: { value: 0 },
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
      depthWrite: false,
    });
    const coverReliefCloud = new THREE.Points(coverReliefGeo, coverReliefMat);
    coverReliefCloud.renderOrder = 2;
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

    // 2C. Three-Body Tri-Solar Volumetric Glowing Suns + Tilted Gravitational Orbit Guides!
    const threeBodyGroup = new THREE.Group();
    threeBodyGroup.visible =
      propsRef.current.particlesEnabled && propsRef.current.preset === 'star_waterfall';
    particleGroup.add(threeBodyGroup);

    const sunSpecs: Array<{
      size: number;
      core: string;
      corona: string;
      phase: number;
      ringRadius: number;
      tiltX: number;
      tiltY: number;
    }> = [
      { size: 2.85, core: '#fff9e6', corona: '#ffb03a', phase: 0.0, ringRadius: 4.15, tiltX: 1.15, tiltY: 0.24 },
      { size: 2.30, core: '#f0fbff', corona: '#56b8ff', phase: 2.1, ringRadius: 3.85, tiltX: 0.72, tiltY: -0.52 },
      { size: 1.98, core: '#fff1e6', corona: '#ff643c', phase: 4.2, ringRadius: 3.55, tiltX: 1.48, tiltY: 0.68 },
    ];
    const sunMeshes: THREE.Mesh[] = [];
    for (const spec of sunSpecs) {
      const sGeo = new THREE.PlaneGeometry(spec.size, spec.size);
      const sMat = new THREE.ShaderMaterial({
        vertexShader: BLACKHOLE_CORE_VERT,
        fragmentShader: SOLAR_STAR_FRAG,
        uniforms: {
          uTime: sharedUniforms.uTime,
          uBass: sharedUniforms.uBass,
          uPhase: { value: spec.phase },
          uColorCore: { value: new THREE.Color(spec.core) },
          uColorCorona: { value: new THREE.Color(spec.corona) },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const sMesh = new THREE.Mesh(sGeo, sMat);
      sMesh.renderOrder = 5;
      threeBodyGroup.add(sMesh);
      sunMeshes.push(sMesh);
      disposables.push(sGeo, sMat);

      const orbitGeo = new THREE.TorusGeometry(spec.ringRadius, 0.0055, 6, 128);
      const orbitMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(spec.corona),
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const orbitMesh = new THREE.Mesh(orbitGeo, orbitMat);
      orbitMesh.position.set(0, 0, -2.0);
      orbitMesh.rotation.set(spec.tiltX, spec.tiltY, 0);
      threeBodyGroup.add(orbitMesh);
      disposables.push(orbitGeo, orbitMat);
    }

    // Precompute deterministic per-particle local offsets for Three-Body corona & Trisolaris planet so orbits never jitter
    const threeBodySeedA = new Float32Array(count);
    const threeBodySeedB = new Float32Array(count);
    const threeBodySeedR = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      threeBodySeedA[i] = Math.random() * Math.PI * 2;
      threeBodySeedB[i] = Math.acos(2 * Math.random() - 1);
      threeBodySeedR[i] = 0.42 + Math.pow(Math.random(), 0.75) * 0.92;
    }

    // 2D. Pure-Lyrics 3D Particle Dissolve Dual-Buffer System (alive musical singing + 6 varied dissolve styles + 4 varied enter styles!)
    const dissolveMaxPts = qualityTier === 'ultra' ? 12000 : qualityTier === 'balanced' ? 6800 : 3400;
    interface DissolveBufferSlot {
      points: THREE.Points;
      geo: THREE.BufferGeometry;
      mat: THREE.ShaderMaterial;
      posArr: Float32Array;
      scatterArr: Float32Array;
      seedArr: Float32Array;
      glyphUvArr: Float32Array;
      colArr: Float32Array;
      progress: number;
      mode: 'idle' | 'entering' | 'steady' | 'dissolving';
    }
    const dissolveSlots: DissolveBufferSlot[] = [];
    for (let s = 0; s < 2; s++) {
      const posArr = new Float32Array(dissolveMaxPts * 3);
      const scatterArr = new Float32Array(dissolveMaxPts * 3);
      const seedArr = new Float32Array(dissolveMaxPts).fill(-1);
      const glyphUvArr = new Float32Array(dissolveMaxPts * 2);
      const colArr = new Float32Array(dissolveMaxPts * 3);
      const dGeo = new THREE.BufferGeometry();
      dGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      dGeo.setAttribute('aScatter', new THREE.BufferAttribute(scatterArr, 3));
      dGeo.setAttribute('aSeed', new THREE.BufferAttribute(seedArr, 1));
      dGeo.setAttribute('aGlyphUv', new THREE.BufferAttribute(glyphUvArr, 2));
      dGeo.setAttribute('aColor', new THREE.BufferAttribute(colArr, 3));
      const dMat = new THREE.ShaderMaterial({
        vertexShader: LYRIC_DISSOLVE_VERT,
        fragmentShader: LYRIC_DISSOLVE_FRAG,
        uniforms: {
          uTime: sharedUniforms.uTime,
          uBass: sharedUniforms.uBass,
          uMid: { value: 0 },
          uProgress: { value: 0 },
          uDissolveStyle: { value: 0 },
          uEnterStyle: { value: 0 },
          uPixelRatio: sharedUniforms.uPixelRatio,
          uViewportHeight: { value: container.clientHeight || window.innerHeight },
          uXShift: { value: 0 },
        },
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      const pts = new THREE.Points(dGeo, dMat);
      pts.renderOrder = 22;
      pts.visible = false;
      lyricsGroup.add(pts);
      disposables.push(dGeo, dMat);
      dissolveSlots.push({
        points: pts,
        geo: dGeo,
        mat: dMat,
        posArr,
        scatterArr,
        seedArr,
        glyphUvArr,
        colArr,
        progress: 0,
        mode: 'idle',
      });
    }
    let activeDissolveSlot = 0;
    let lastDissolveTextKey = '';
    let lastDissolveStyle = -1;
    let lastEnterStyle = -1;

    // Subtle accent orbital ring (hidden during blackhole, three-body, cover_particles & lyric_dissolve!)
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

    // 3. Native 3D Spatial Lyrics Corridor (9 wide high-DPI luminous bloom planes inside lyricsGroup)
    const SLOT_COUNT = 9;
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const planeGeo = new THREE.PlaneGeometry(9.6, 1.44);
    disposables.push(planeGeo);

    // Compact hit zone tightly hugging the 3D lyrics so outer 3D space cleanly drags particles in split mode!
    const lyricZoneGeo = new THREE.PlaneGeometry(6.8, 4.2);
    const lyricZoneMat = new THREE.MeshBasicMaterial({ visible: false });
    const lyricHitZone = new THREE.Mesh(lyricZoneGeo, lyricZoneMat);
    lyricHitZone.position.set(0, 0, -0.2);
    lyricsGroup.add(lyricHitZone);
    disposables.push(lyricZoneGeo, lyricZoneMat);

    const lyricSlots: LyricPlaneSlot[] = [];
    for (let i = 0; i < SLOT_COUNT; i++) {
      const canvas = document.createElement('canvas');
      canvas.width = 1920;
      canvas.height = 288;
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
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(planeGeo, material);
      mesh.renderOrder = 20;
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

    // 4. LARGE RIGHT-SIDE 3D ALBUM COVER SLEEVE + HALF-PEEK SPINNING VINYL (outer 1/3 black grooves + inner 2/3 rotating cover!)
    vinylGroup.visible = false;

    const sleeveCanvas = document.createElement('canvas');
    sleeveCanvas.width = 768;
    sleeveCanvas.height = 768;
    const sleeveTexture = new THREE.CanvasTexture(sleeveCanvas);
    sleeveTexture.colorSpace = THREE.SRGBColorSpace;
    sleeveTexture.anisotropy = Math.min(8, maxAniso);
    renderAlbumSleeveCanvas(sleeveCanvas, 'MeloHarbor', '3D Spatial', propsRef.current.themeAccent);
    sleeveTexture.needsUpdate = true;

    const discCoverCanvas = document.createElement('canvas');
    discCoverCanvas.width = 512;
    discCoverCanvas.height = 512;
    const discCoverTexture = new THREE.CanvasTexture(discCoverCanvas);
    discCoverTexture.colorSpace = THREE.SRGBColorSpace;
    discCoverTexture.anisotropy = Math.min(8, maxAniso);
    renderFullBleedDiscCoverCanvas(discCoverCanvas, 'MeloHarbor', '3D Spatial', propsRef.current.themeAccent);
    discCoverTexture.needsUpdate = true;

    // Sleeve right edge sits at x = -0.38 + 1.92 = +1.54; placing vinylDiscGroup at x = +1.48 exposes cleanly HALF (50%) of the circular disc!
    // Outer radius R = 1.72 -> inner 2/3 full-bleed rotating cover = 1.15 (66.8%), outer 1/3 grooved black vinyl = 1.14..1.72 (33.2%)!
    const vinylDiscGroup = new THREE.Group();
    vinylDiscGroup.position.set(1.48, 0, -0.05);
    vinylGroup.add(vinylDiscGroup);

    const discBodyGeo = new THREE.RingGeometry(1.13, 1.72, 96);
    const discBodyMat = new THREE.MeshBasicMaterial({
      color: 0x0b0b0d,
      transparent: true,
      opacity: 0.98,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const discBodyMesh = new THREE.Mesh(discBodyGeo, discBodyMat);
    discBodyMesh.renderOrder = 11;
    vinylDiscGroup.add(discBodyMesh);

    // Subtle opposing vinyl sheen wedges on the outer 1/3 black band so its spin catches studio light
    const sheenWedgeGeo1 = new THREE.RingGeometry(1.15, 1.70, 32, 1, 0.25, 0.58);
    const sheenWedgeGeo2 = new THREE.RingGeometry(1.15, 1.70, 32, 1, Math.PI + 0.25, 0.58);
    const sheenWedgeMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.085,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const sheenWedge1 = new THREE.Mesh(sheenWedgeGeo1, sheenWedgeMat);
    sheenWedge1.renderOrder = 12;
    const sheenWedge2 = new THREE.Mesh(sheenWedgeGeo2, sheenWedgeMat);
    sheenWedge2.renderOrder = 12;
    vinylDiscGroup.add(sheenWedge1, sheenWedge2);

    const grooveMat = new THREE.MeshBasicMaterial({
      color: 0x9b8a68,
      transparent: true,
      opacity: 0.34,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const grooveGeo = new THREE.RingGeometry(1.26, 1.278, 96);
    const grooveMesh1 = new THREE.Mesh(grooveGeo, grooveMat);
    grooveMesh1.renderOrder = 12;
    vinylDiscGroup.add(grooveMesh1);

    const grooveGeo2 = new THREE.RingGeometry(1.40, 1.418, 96);
    const grooveMesh2 = new THREE.Mesh(grooveGeo2, grooveMat);
    grooveMesh2.renderOrder = 12;
    vinylDiscGroup.add(grooveMesh2);

    const grooveGeo3 = new THREE.RingGeometry(1.55, 1.568, 96);
    const grooveMesh3 = new THREE.Mesh(grooveGeo3, grooveMat);
    grooveMesh3.renderOrder = 12;
    vinylDiscGroup.add(grooveMesh3);

    const discRimGeo = new THREE.TorusGeometry(1.725, 0.015, 12, 96);
    const discRimMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(propsRef.current.themeAccent || '#e6c37a'),
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
    });
    const discRim = new THREE.Mesh(discRimGeo, discRimMat);
    discRim.renderOrder = 12;
    vinylDiscGroup.add(discRim);

    // Inner 2/3 full-bleed spinning album cover fill (r = 1.15 / 1.72 = 66.8%)
    const centerLabelGeo = new THREE.CircleGeometry(1.15, 72);
    const centerLabelMat = new THREE.MeshBasicMaterial({
      map: discCoverTexture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const centerLabel = new THREE.Mesh(centerLabelGeo, centerLabelMat);
    centerLabel.position.z = 0.01;
    centerLabel.renderOrder = 13;
    vinylDiscGroup.add(centerLabel);

    // Crisp hairline gold bezel separating inner 2/3 cover & outer 1/3 black vinyl
    const labelBezelGeo = new THREE.RingGeometry(1.135, 1.16, 72);
    const labelBezelMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(propsRef.current.themeAccent || '#e6c37a'),
      transparent: true,
      opacity: 0.55,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const labelBezel = new THREE.Mesh(labelBezelGeo, labelBezelMat);
    labelBezel.position.z = 0.012;
    labelBezel.renderOrder = 13;
    vinylDiscGroup.add(labelBezel);

    // Subtle turntable center spindle hole
    const spindleHoleGeo = new THREE.CircleGeometry(0.085, 32);
    const spindleHoleMat = new THREE.MeshBasicMaterial({
      color: 0x09090b,
      transparent: true,
      opacity: 0.94,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const spindleHole = new THREE.Mesh(spindleHoleGeo, spindleHoleMat);
    spindleHole.position.z = 0.015;
    spindleHole.renderOrder = 13;
    vinylDiscGroup.add(spindleHole);

    const sleeveGeo = new THREE.PlaneGeometry(3.84, 3.84);
    const sleeveMat = new THREE.MeshBasicMaterial({
      map: sleeveTexture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const sleeveMesh = new THREE.Mesh(sleeveGeo, sleeveMat);
    sleeveMesh.position.set(-0.38, 0, 0.25);
    sleeveMesh.renderOrder = 14;
    vinylGroup.add(sleeveMesh);

    disposables.push(
      sleeveTexture,
      discCoverTexture,
      sleeveGeo,
      sleeveMat,
      discBodyGeo,
      discBodyMat,
      sheenWedgeGeo1,
      sheenWedgeGeo2,
      sheenWedgeMat,
      grooveGeo,
      grooveGeo2,
      grooveGeo3,
      grooveMat,
      discRimGeo,
      discRimMat,
      centerLabelGeo,
      centerLabelMat,
      labelBezelGeo,
      labelBezelMat,
      spindleHoleGeo,
      spindleHoleMat
    );

    // 5. CLEAN-ROOM TYPOGRAPHY PV STAGE A: ASTROLABE CLOCKWORK DIAL (「时计星盘」)
    const astrolabeGroup = new THREE.Group();
    astrolabeGroup.visible = false;
    scene.add(astrolabeGroup);

    const astrolabeDialCanvas = document.createElement('canvas');
    astrolabeDialCanvas.width = 1024;
    astrolabeDialCanvas.height = 1024;
    renderAstrolabeDialCanvas(astrolabeDialCanvas, propsRef.current.themeAccent);
    const astrolabeDialTex = new THREE.CanvasTexture(astrolabeDialCanvas);
    astrolabeDialTex.colorSpace = THREE.SRGBColorSpace;
    astrolabeDialTex.anisotropy = Math.min(8, maxAniso);

    const astrolabeGearCanvas = document.createElement('canvas');
    astrolabeGearCanvas.width = 1024;
    astrolabeGearCanvas.height = 1024;
    renderAstrolabeGearCanvas(astrolabeGearCanvas, propsRef.current.themeAccent);
    const astrolabeGearTex = new THREE.CanvasTexture(astrolabeGearCanvas);
    astrolabeGearTex.colorSpace = THREE.SRGBColorSpace;
    astrolabeGearTex.anisotropy = Math.min(8, maxAniso);

    const astrolabePointerCanvas = document.createElement('canvas');
    astrolabePointerCanvas.width = 512;
    astrolabePointerCanvas.height = 96;
    renderAstrolabePointerCanvas(astrolabePointerCanvas, propsRef.current.themeAccent);
    const astrolabePointerTex = new THREE.CanvasTexture(astrolabePointerCanvas);
    astrolabePointerTex.colorSpace = THREE.SRGBColorSpace;

    const astroGearGeo = new THREE.PlaneGeometry(5.55, 5.55);
    const astroGearMat = new THREE.MeshBasicMaterial({
      map: astrolabeGearTex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const astroGearMesh = new THREE.Mesh(astroGearGeo, astroGearMat);
    astroGearMesh.renderOrder = 10;
    astrolabeGroup.add(astroGearMesh);

    const astroDialGeo = new THREE.PlaneGeometry(5.05, 5.05);
    const astroDialMat = new THREE.MeshBasicMaterial({
      map: astrolabeDialTex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const astroDialMesh = new THREE.Mesh(astroDialGeo, astroDialMat);
    astroDialMesh.position.z = 0.01;
    astroDialMesh.renderOrder = 11;
    astrolabeGroup.add(astroDialMesh);

    const astroCoverGeo = new THREE.CircleGeometry(1.48, 72);
    const astroCoverMat = new THREE.MeshBasicMaterial({
      map: discCoverTexture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const astroCoverMesh = new THREE.Mesh(astroCoverGeo, astroCoverMat);
    astroCoverMesh.position.z = 0.02;
    astroCoverMesh.renderOrder = 12;
    astrolabeGroup.add(astroCoverMesh);

    const astroBezelGeo = new THREE.TorusGeometry(1.50, 0.024, 12, 96);
    const astroBezelMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(propsRef.current.themeAccent || '#e6c37a'),
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
    });
    const astroBezelMesh = new THREE.Mesh(astroBezelGeo, astroBezelMat);
    astroBezelMesh.position.z = 0.025;
    astroBezelMesh.renderOrder = 12;
    astrolabeGroup.add(astroBezelMesh);

    const astroPointerGeo = new THREE.PlaneGeometry(1.92, 0.36);
    const astroPointerMat = new THREE.MeshBasicMaterial({
      map: astrolabePointerTex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const astroPointerMesh = new THREE.Mesh(astroPointerGeo, astroPointerMat);
    astroPointerMesh.position.set(2.38, 0, 0.04);
    astroPointerMesh.renderOrder = 14;
    astrolabeGroup.add(astroPointerMesh);

    disposables.push(
      astrolabeDialTex,
      astrolabeGearTex,
      astrolabePointerTex,
      astroGearGeo,
      astroGearMat,
      astroDialGeo,
      astroDialMat,
      astroCoverGeo,
      astroCoverMat,
      astroBezelGeo,
      astroBezelMat,
      astroPointerGeo,
      astroPointerMat
    );

    // 6. CLEAN-ROOM TYPOGRAPHY PV STAGE B: KINETIC EDITORIAL PV (「浮光辞境」)
    const editorialGroup = new THREE.Group();
    editorialGroup.visible = false;
    lyricsGroup.add(editorialGroup);

    const editorialFrameCanvas = document.createElement('canvas');
    editorialFrameCanvas.width = 1920;
    editorialFrameCanvas.height = 1080;
    renderEditorialFrameCanvas(editorialFrameCanvas, propsRef.current.themeAccent);
    const editorialFrameTex = new THREE.CanvasTexture(editorialFrameCanvas);
    editorialFrameTex.colorSpace = THREE.SRGBColorSpace;

    const editorialFrameGeo = new THREE.PlaneGeometry(12.2, 6.6);
    const editorialFrameMat = new THREE.MeshBasicMaterial({
      map: editorialFrameTex,
      transparent: true,
      opacity: 0.78,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const editorialFrameMesh = new THREE.Mesh(editorialFrameGeo, editorialFrameMat);
    editorialFrameMesh.position.set(0, 0.12, -0.35);
    editorialFrameMesh.renderOrder = 15;
    editorialFrameMesh.visible = false;
    scene.add(editorialFrameMesh);

    const editorialPvCanvas = document.createElement('canvas');
    editorialPvCanvas.width = 2048;
    editorialPvCanvas.height = 640;
    const editorialPvCtx = editorialPvCanvas.getContext('2d')!;
    const editorialPvTex = new THREE.CanvasTexture(editorialPvCanvas);
    editorialPvTex.colorSpace = THREE.SRGBColorSpace;
    editorialPvTex.minFilter = THREE.LinearFilter;
    editorialPvTex.magFilter = THREE.LinearFilter;
    editorialPvTex.anisotropy = Math.min(8, maxAniso);

    const editorialEchoGeo = new THREE.PlaneGeometry(14.6, 4.56);
    const editorialEchoMat = new THREE.MeshBasicMaterial({
      map: editorialPvTex,
      transparent: true,
      opacity: 0.11,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const editorialEchoMesh = new THREE.Mesh(editorialEchoGeo, editorialEchoMat);
    editorialEchoMesh.position.set(0, 0.1, -1.15);
    editorialEchoMesh.renderOrder = 18;
    editorialGroup.add(editorialEchoMesh);

    const editorialMainGeo = new THREE.PlaneGeometry(11.4, 3.56);
    const editorialMainMat = new THREE.MeshBasicMaterial({
      map: editorialPvTex,
      transparent: true,
      opacity: 1,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const editorialMainMesh = new THREE.Mesh(editorialMainGeo, editorialMainMat);
    editorialMainMesh.position.set(0, 0.05, 0.65);
    editorialMainMesh.renderOrder = 21;
    editorialGroup.add(editorialMainMesh);

    let lastEditorialKey = '';

    disposables.push(
      editorialFrameTex,
      editorialFrameGeo,
      editorialFrameMat,
      editorialPvTex,
      editorialEchoGeo,
      editorialEchoMat,
      editorialMainGeo,
      editorialMainMat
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
      for (const ds of dissolveSlots) {
        ds.mat.uniforms.uViewportHeight.value = h;
      }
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
        renderFullBleedDiscCoverCanvas(discCoverCanvas, title, artist, accent, null);
        discCoverTexture.needsUpdate = true;
        sampleCanvasIntoCoverParticles(sleeveCanvas);
        return;
      }

      // If this exact URL is already loaded cleanly in memory, apply synchronously!
      if (loadedCoverImg && loadedCoverUrl === url && loadedCoverImg.naturalWidth > 0) {
        renderAlbumSleeveCanvas(sleeveCanvas, title, artist, accent, loadedCoverImg);
        sleeveTexture.needsUpdate = true;
        renderFullBleedDiscCoverCanvas(discCoverCanvas, title, artist, accent, loadedCoverImg);
        discCoverTexture.needsUpdate = true;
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
        renderFullBleedDiscCoverCanvas(discCoverCanvas, title, artist, accent, img);
        discCoverTexture.needsUpdate = true;
        sampleCanvasIntoCoverParticles(img);
      };
      img.onerror = () => {
        if (mySeq !== coverLoadSeq) return;
        loadedCoverImg = null;
        loadedCoverUrl = '';
        renderAlbumSleeveCanvas(sleeveCanvas, title, artist, accent, null);
        sleeveTexture.needsUpdate = true;
        renderFullBleedDiscCoverCanvas(discCoverCanvas, title, artist, accent, null);
        discCoverTexture.needsUpdate = true;
        sampleCanvasIntoCoverParticles(sleeveCanvas);
      };
      img.src = url;
    };

    let activePreset = propsRef.current.preset;
    let activeAccent = propsRef.current.themeAccent;
    let prevActiveLineIdx = -999;
    let prevTrackIdForLyrics = '';
    let lineShiftProgress = 1;
    let lineShiftDir = 1;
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
        particlesEnabled: showBgParticles,
        transparentBg: isTransBg,
        motion: mot,
        coverImageUrl: curCover,
        themeAccent: curAccent,
      } = propsRef.current;

      renderer.setClearColor(0x000000, isTransBg ? 0 : 1);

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
        labelBezelMat.color.set(curAccent || '#e6c37a');
        astroBezelMat.color.set(curAccent || '#e6c37a');
        blackholeUniforms.uAccent.value.set(curAccent || '#e6c37a');
        if (accentChanged) {
          renderAstrolabeDialCanvas(astrolabeDialCanvas, curAccent);
          astrolabeDialTex.needsUpdate = true;
          renderAstrolabeGearCanvas(astrolabeGearCanvas, curAccent);
          astrolabeGearTex.needsUpdate = true;
          renderAstrolabePointerCanvas(astrolabePointerCanvas, curAccent);
          astrolabePointerTex.needsUpdate = true;
          renderEditorialFrameCanvas(editorialFrameCanvas, curAccent);
          editorialFrameTex.needsUpdate = true;
          lastEditorialKey = '';
        }

        if (activePreset === 'cover_particles') {
          syncCoverVisuals(curCover, curTitle, curArtist, curAccent, true);
        } else {
          computeFormationTargets(activePreset, count, targetPos, targetCol, curAccent);
          syncCoverVisuals(curCover, curTitle, curArtist, curAccent, false);
        }
        if (activePreset === 'lyric_dissolve') {
          lastDissolveTextKey = '';
        }
      } else {
        syncCoverVisuals(curCover, curTitle, curArtist, curAccent, false);
      }

      blackholeUniforms.uTransparentBg.value = isTransBg ? 1 : 0;

      // Toggle Black Hole, Three-Body Suns, Cover Relief, Pure-Lyric Dissolve, Typography PV & Global 3D Particle Switch cleanly!
      const isBlackhole = activePreset === 'blackhole_accretion';
      const isCoverRelief = activePreset === 'cover_particles';
      const isThreeBody = activePreset === 'star_waterfall';
      const isLyricDissolve = activePreset === 'lyric_dissolve';
      const isAstrolabe = activePreset === 'astrolabe_clock';
      const isEditorial = activePreset === 'kinetic_editorial';
      const renderBgField = Boolean(showBgParticles) && !isLyricDissolve;

      bgPoints.visible = !isTransBg && renderBgField;
      blackholeCoreGroup.visible = renderBgField && isBlackhole;
      threeBodyGroup.visible = renderBgField && isThreeBody;
      coverReliefCloud.visible = renderBgField && isCoverRelief;
      mainCloud.visible = renderBgField && !isCoverRelief;
      ring1.visible =
        renderBgField && !isBlackhole && !isCoverRelief && !isThreeBody && !isAstrolabe && !isEditorial;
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

      if (renderBgField && isBlackhole) {
        const corePulse = 1 + audio.bass * 0.04;
        bhCoreMesh.scale.setScalar(corePulse);
        bhDiskMesh.scale.setScalar(1 + audio.bass * 0.055);
      }

      // Live Three-Body Tri-Solar Orbital Choreography (3 real-time glowing suns!)
      const liveSunPos: Array<[number, number, number]> = [
        getThreeBodySunPos(0, t, mot),
        getThreeBodySunPos(1, t, mot),
        getThreeBodySunPos(2, t, mot),
      ];
      if (renderBgField && isThreeBody) {
        const invParentQ = particleGroup.quaternion.clone().invert().multiply(camera.quaternion);
        for (let s = 0; s < 3; s++) {
          const [sx, sy, sz] = liveSunPos[s];
          sunMeshes[s].position.set(sx, sy, sz);
          sunMeshes[s].quaternion.copy(invParentQ);
          sunMeshes[s].scale.setScalar(1 + audio.bass * 0.1 + Math.sin(t * 1.4 + s * 2.1) * 0.04);
        }
      }

      // Skip heavy 10,000-particle CPU update whenever background particles are OFF or hidden!
      if (mainCloud.visible) {
        const posAttr = mainGeo.getAttribute('position') as THREE.BufferAttribute;
        const colAttr = mainGeo.getAttribute('aColor') as THREE.BufferAttribute;

        const isContour = activePreset === 'sound_contour';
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
        const pCorona = count * 0.36;
        const pTrail = count * 0.78;
        const pPlanet = count * 0.92;
        const planetAng = t * 0.52 * Math.max(0.2, mot);
        const planetCx = Math.cos(planetAng) * 1.25;
        const planetCy = Math.sin(planetAng * 1.3) * 0.45;
        const planetCz = -2.0 + Math.sin(planetAng) * 1.15;

        for (let i = 0; i < count; i++) {
          const i3 = i * 3;
          let tx = targetPos[i3];
          let ty = targetPos[i3 + 1];
          let tz = targetPos[i3 + 2];

          if (isThreeBody) {
            if (i < pCorona) {
              // Live coronal photosphere shell riding around each of the 3 orbiting suns
              const sunIdx = i % 3;
              const [sx, sy, sz] = liveSunPos[sunIdx];
              const baseR = (sunIdx === 0 ? 0.88 : sunIdx === 1 ? 0.68 : 0.56) * (1 + audio.bass * 0.14);
              const r = baseR * threeBodySeedR[i];
              const a = threeBodySeedA[i] + t * (0.45 + sunIdx * 0.15) * mot;
              const phi = threeBodySeedB[i];
              tx = sx + r * Math.sin(phi) * Math.cos(a);
              ty = sy + r * Math.cos(phi);
              tz = sz + r * Math.sin(phi) * Math.sin(a);
            } else if (i < pTrail) {
              // Sweeping luminous orbital light ribbon trailing behind each moving sun
              const sunIdx = i % 3;
              const frac = (i - pCorona) / Math.max(1, pTrail - pCorona);
              const lag = frac * 5.2;
              const [rx, ry, rz] = getThreeBodySunPos(sunIdx, t - lag, mot);
              const wisp = (0.04 + frac * 0.24) * Math.sin(pPhases[i] * 3.1 + t * 0.6);
              tx = rx + wisp;
              ty = ry + Math.cos(pPhases[i] * 2.7) * (0.04 + frac * 0.2);
              tz = rz + Math.sin(pPhases[i] * 1.9) * (0.04 + frac * 0.2);
            } else if (i < pPlanet) {
              // Orbiting Trisolaris crystal planet + tilted ring in the gravitational center
              tx = targetPos[i3] + planetCx;
              ty = targetPos[i3 + 1] + planetCy;
              tz = (targetPos[i3 + 2] + 2.0) + planetCz;
            } else {
              // Slow majestic cosmic background rotation
              const cz = tz + 2.0;
              tx = tx * sharedCa - cz * sharedSa;
              tz = tx * sharedSa + cz * sharedCa - 2.0;
            }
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
            if (i >= count * 0.14 && i < count * 0.76) {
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
            const zCenter = activePreset === 'nebula_vortex' ? -2.2 : activePreset === 'cyber_cube' ? -1.8 : -1.6;
            const cz = tz - zCenter;
            const rx = tx * sharedCa - cz * sharedSa;
            const rz = tx * sharedSa + cz * sharedCa + zCenter;
            tx = rx * unifiedPulse;
            ty = ty * unifiedPulse;
            tz = rz;
          }

          const stiffness = isThreeBody ? 0.14 : 0.055;
          const damping = isThreeBody ? 0.78 : 0.85;
          velPos[i3] += (tx - curPos[i3]) * stiffness;
          velPos[i3 + 1] += (ty - curPos[i3 + 1]) * stiffness;
          velPos[i3 + 2] += (tz - curPos[i3 + 2]) * stiffness;

          velPos[i3] *= damping;
          velPos[i3 + 1] *= damping;
          velPos[i3 + 2] *= damping;

          curPos[i3] += velPos[i3];
          curPos[i3 + 1] += velPos[i3 + 1];
          curPos[i3 + 2] += velPos[i3 + 2];

          curCol[i3] += (targetCol[i3] - curCol[i3]) * 0.075;
          curCol[i3 + 1] += (targetCol[i3 + 1] - curCol[i3 + 1]) * 0.075;
          curCol[i3 + 2] += (targetCol[i3 + 2] - curCol[i3 + 2]) * 0.075;
        }
        posAttr.needsUpdate = true;
        colAttr.needsUpdate = true;
      }

      ring1.rotation.z = t * 0.018 * mot;
      ring1.scale.setScalar(1 + audio.bass * 0.04);

      // ---- 3D Spatial Lyrics + LARGE RIGHT-SIDE 3D VINYL COVER + TYPOGRAPHY PV STAGES + PURE LYRIC PARTICLE DISSOLVE ----
      lyricsGroup.visible = wantLyrics;
      const showAstrolabeStage = wantLyrics && isAstrolabe;
      const showEditorialStage = wantLyrics && isEditorial;
      const isVinylMode =
        wantLyrics && !showAstrolabeStage && !showEditorialStage && storeState.settings.visual.stageLayout === 'vinyl';
      vinylGroup.visible = isVinylMode;
      astrolabeGroup.visible = showAstrolabeStage;
      editorialGroup.visible = showEditorialStage;
      editorialFrameMesh.visible = showEditorialStage;
      // Gently glide Cover Relief LEFT in Vinyl View so it never overlaps the right-side album cover!
      coverReliefUniforms.uVinylFade.value +=
        ((isVinylMode ? 1 : 0) - coverReliefUniforms.uVinylFade.value) * 0.14;

      if (isVinylMode) {
        // Shifted gracefully inward so the half-peeking right vinyl disc clears the right-edge 歌曲目录 pill cleanly!
        vinylGroup.position.set(2.88, 0.12 + Math.sin(t * 0.55) * 0.04, 0.45 + state.lCurZ * 0.5);
        vinylGroup.rotation.y = -0.20 + state.lCurYaw * 0.45;
        vinylGroup.rotation.x = state.lCurPitch * 0.35;
        if (storeState.playing) {
          vinylDiscGroup.rotation.z -= dt * 0.52;
        }
        discRim.scale.setScalar(1 + audio.bass * 0.025);
      }

      if (showAstrolabeStage) {
        astrolabeGroup.position.set(-3.32, 0.08 + Math.sin(t * 0.5) * 0.04, 0.35 + state.lCurZ * 0.45);
        astrolabeGroup.rotation.y = 0.14 + state.lCurYaw * 0.4;
        astrolabeGroup.rotation.x = state.lCurPitch * 0.3;
        const speedMul = storeState.playing ? 1.0 : 0.25;
        astroGearMesh.rotation.z -= dt * 0.22 * speedMul * Math.max(0.25, mot);
        astroDialMesh.rotation.z += dt * 0.11 * speedMul * Math.max(0.25, mot);
        if (storeState.playing) {
          astroCoverMesh.rotation.z -= dt * 0.34;
        }
        astroBezelMesh.scale.setScalar(1 + audio.bass * 0.025);
        astroPointerMesh.scale.x = 1 + audio.bass * 0.05;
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

        // Expressive Line-Change Transition Animation Trigger (physical glide + pitch settle + luminous pop!)
        const curTrackId = currentTrack?.trackId ?? '';
        const lineStepY = isVinylMode ? 1.15 : 1.32;
        if (curTrackId !== prevTrackIdForLyrics) {
          prevTrackIdForLyrics = curTrackId;
          prevActiveLineIdx = activeIdx;
          lineShiftProgress = 0;
          lineShiftDir = 1;
        } else if (activeIdx !== prevActiveLineIdx) {
          const dir = activeIdx >= prevActiveLineIdx ? 1 : -1;
          lineShiftDir = dir;
          lineShiftProgress = 0;
          prevActiveLineIdx = activeIdx;
          // Shift each slot's Y smoothly from the outgoing neighbor position so lines physically flow upward/downward!
          for (let s = 0; s < SLOT_COUNT; s++) {
            lyricSlots[s].currentY -= dir * lineStepY * 0.88;
          }
        }
        lineShiftProgress = Math.min(1, lineShiftProgress + dt * 2.15);
        const easeOut = 1 - Math.pow(1 - lineShiftProgress, 3);
        const transitionPop = Math.sin(lineShiftProgress * Math.PI);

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

        const xShift = isVinylMode ? -2.62 : showAstrolabeStage ? 2.28 : 0;
        lyricHitZone.position.x = xShift;
        const midSlot = Math.floor(SLOT_COUNT / 2);

        // Update Kinetic Editorial PV centerpiece when in `kinetic_editorial` mode!
        if (showEditorialStage) {
          const activeLineObj = activeIdx >= 0 && lines[activeIdx] ? lines[activeIdx] : null;
          const pvText =
            activeLineObj?.text || currentTrack?.title || '音栈 MeloHarbor · 浮光辞境';
          const pvTrans =
            activeLineObj && settings.visual.showTranslation && activeLineObj.translation
              ? activeLineObj.translation
              : !activeLineObj && currentTrack
                ? `${currentTrack.artist}  ·  ${currentTrack.album}`
                : '';
          const counter =
            lines.length > 0 && activeIdx >= 0
              ? `${String(activeIdx + 1).padStart(2, '0')} / ${String(lines.length).padStart(2, '0')}`
              : 'LIVE';
          const pvEyebrow = currentTrack
            ? `${counter}   ·   ${currentTrack.title.slice(0, 22)}   —   ${currentTrack.artist.slice(0, 18)}`
            : `${counter}   ·   MELOHARBOR SOUNDSTAGE`;
          const edKey = `${curTrackId}|${activeIdx}|${pvText}|${pvTrans}|${settings.visual.lyricSize}|${curAccent}`;
          if (edKey !== lastEditorialKey) {
            lastEditorialKey = edKey;
            drawEditorialPvCanvas(editorialPvCtx, editorialPvCanvas, {
              text: pvText,
              translation: pvTrans,
              eyebrow: pvEyebrow,
              lyricSize: settings.visual.lyricSize,
              accentHex: curAccent,
            });
            editorialPvTex.needsUpdate = true;
          }
          editorialMainMesh.position.set(
            Math.sin(t * 0.65) * 0.06,
            0.05 + Math.cos(t * 0.9) * 0.045 + (1 - easeOut) * -lineShiftDir * 0.35,
            0.65 + audio.bass * 0.14 + transitionPop * 0.25
          );
          editorialMainMesh.rotation.set(
            lineShiftDir * (1 - easeOut) * 0.16,
            Math.sin(t * 0.42) * 0.035,
            Math.sin(t * 0.55) * 0.008
          );
          editorialMainMesh.scale.setScalar(0.94 + 0.06 * easeOut + audio.bass * 0.03 + transitionPop * 0.045);
          editorialMainMat.opacity = 0.35 + 0.65 * easeOut;

          editorialEchoMesh.position.set(
            -Math.sin(t * 0.48) * 0.22,
            0.14 + Math.cos(t * 0.36) * 0.12,
            -1.25
          );
          editorialEchoMesh.scale.setScalar(1.0 + audio.bass * 0.04);
          editorialEchoMat.opacity = (0.07 + 0.06 * easeOut) * (isTransBg ? 0.72 : 1.0);
          editorialFrameMat.opacity = 0.78 + audio.bass * 0.14;
        }

        // Update Pure-Lyrics 3D Particle Dissolve Dual Buffers when in `lyric_dissolve` mode!
        if (isLyricDissolve) {
          const activeText =
            (activeIdx >= 0 && lines[activeIdx]?.text) ||
            currentTrack?.title ||
            '音栈 MeloHarbor · 词粒消散';
          const textKey = `${curTrackId}|${activeIdx}|${activeText}|${settings.visual.lyricSize}|${curAccent}`;
          if (textKey !== lastDissolveTextKey) {
            const wasEmpty = lastDissolveTextKey === '';
            lastDissolveTextKey = textKey;

            if (!wasEmpty) {
              const oldSlot = dissolveSlots[activeDissolveSlot];
              // Pick a distinct dissolve choreography guaranteed different from the previous line!
              let nextDissolve = Math.floor(Math.random() * 6);
              if (nextDissolve === lastDissolveStyle) {
                nextDissolve = (nextDissolve + 1 + Math.floor(Math.random() * 4)) % 6;
              }
              lastDissolveStyle = nextDissolve;
              oldSlot.mat.uniforms.uDissolveStyle.value = nextDissolve;
              oldSlot.mode = 'dissolving';
              oldSlot.progress = 0.005;
              activeDissolveSlot = 1 - activeDissolveSlot;
            }
            const nextSlot = dissolveSlots[activeDissolveSlot];
            let nextEnter = Math.floor(Math.random() * 4);
            if (nextEnter === lastEnterStyle) {
              nextEnter = (nextEnter + 1) % 4;
            }
            lastEnterStyle = nextEnter;
            nextSlot.mat.uniforms.uEnterStyle.value = nextEnter;
            sampleLyricTextToParticles(
              activeText,
              nextSlot.posArr,
              nextSlot.scatterArr,
              nextSlot.seedArr,
              nextSlot.glyphUvArr,
              nextSlot.colArr,
              dissolveMaxPts,
              curAccent,
              settings.visual.lyricSize
            );
            (nextSlot.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
            (nextSlot.geo.getAttribute('aScatter') as THREE.BufferAttribute).needsUpdate = true;
            (nextSlot.geo.getAttribute('aSeed') as THREE.BufferAttribute).needsUpdate = true;
            (nextSlot.geo.getAttribute('aGlyphUv') as THREE.BufferAttribute).needsUpdate = true;
            (nextSlot.geo.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
            nextSlot.mode = 'entering';
            nextSlot.progress = wasEmpty ? -0.32 : -0.95;
          }

          for (const ds of dissolveSlots) {
            ds.mat.uniforms.uXShift.value = xShift;
            ds.mat.uniforms.uMid.value = audio.mid;
            if (ds.mode === 'entering') {
              ds.progress = Math.min(0, ds.progress + dt * 1.75);
              if (ds.progress >= 0) {
                ds.progress = 0;
                ds.mode = 'steady';
              }
              ds.points.visible = true;
              ds.mat.uniforms.uProgress.value = ds.progress;
            } else if (ds.mode === 'steady') {
              ds.points.visible = true;
              ds.mat.uniforms.uProgress.value = 0;
            } else if (ds.mode === 'dissolving') {
              ds.progress = Math.min(1, ds.progress + dt * 0.68);
              ds.mat.uniforms.uProgress.value = ds.progress;
              if (ds.progress >= 1) {
                ds.mode = 'idle';
                ds.points.visible = false;
              } else {
                ds.points.visible = true;
              }
            } else {
              ds.points.visible = false;
            }
          }
        } else {
          for (const ds of dissolveSlots) {
            ds.points.visible = false;
          }
        }

        for (let s = 0; s < SLOT_COUNT; s++) {
          const slot = lyricSlots[s];
          const delta = s - midSlot;
          const lineIdx = lines.length > 0 ? activeIdx + delta : delta === 0 ? 0 : -1;

          // In `lyric_dissolve` mode, ONLY lyrics are 3D dissolving particles (keep optional faint next-line hint below)
          if (isLyricDissolve && (delta === 0 || delta < 0 || delta > 1)) {
            slot.mesh.visible = false;
            slot.lineIndex = -1;
            continue;
          }
          // In `kinetic_editorial` mode, editorialMainMesh renders delta===0; keep only subtle prev/next whispers!
          if (showEditorialStage && (delta === 0 || Math.abs(delta) > 1)) {
            slot.mesh.visible = false;
            slot.lineIndex = -1;
            continue;
          }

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
          const key = `${lineIdx}|${isActive}|${isHovered}|${settings.visual.lyricSize}|${settings.visual.showTranslation}|${settings.visual.showRomaji}|${curAccent}|${currentTrack?.trackId ?? ''}|${lineObj?.text ?? ''}`;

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
          const targetY = showEditorialStage
            ? delta < 0
              ? 2.48
              : -2.42
            : -delta * lineStepY + (isActive ? Math.sin(t * 0.5) * 0.018 : 0);
          const targetZ = isActive
            ? 0.65 + audio.bass * 0.08 + transitionPop * 0.32
            : -0.8 - Math.pow(absD, 1.3) * 1.1;
          const baseScale = isActive
            ? isVinylMode || showAstrolabeStage
              ? 0.92
              : 1.08
            : showEditorialStage
              ? 0.68
              : Math.max(0.56, 0.82 - absD * 0.08);
          const targetScale = isActive
            ? baseScale * (0.9 + 0.1 * easeOut + transitionPop * 0.075)
            : baseScale;
          const targetOpacity = isActive
            ? 0.42 + 0.58 * easeOut
            : isLyricDissolve
              ? 0.28
              : showEditorialStage
                ? delta > 0
                  ? 0.34
                  : 0.24
                : Math.max(0.1, 0.64 - absD * 0.14);

          slot.currentY += (targetY - slot.currentY) * 0.17;
          slot.currentZ += (targetZ - slot.currentZ) * 0.16;
          slot.currentScale += (targetScale - slot.currentScale) * 0.18;
          slot.currentOpacity += (targetOpacity - slot.currentOpacity) * 0.16;

          const activePitchKick = isActive ? lineShiftDir * (1 - easeOut) * 0.24 : 0;
          const astroArcX = showAstrolabeStage ? -Math.pow(absD, 1.32) * 0.28 : 0;
          slot.mesh.position.set(xShift + astroArcX, slot.currentY, slot.currentZ);
          slot.mesh.rotation.set(
            delta * 0.1 + activePitchKick,
            isVinylMode ? 0.12 : showAstrolabeStage ? -0.10 : 0,
            0
          );
          slot.mesh.scale.setScalar(slot.currentScale);
          slot.material.opacity = slot.currentOpacity;
        }
      } else {
        for (const ds of dissolveSlots) {
          ds.points.visible = false;
        }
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
      data-particles-enabled={particlesEnabled ? 'true' : 'false'}
      data-interaction-mode={interactionMode}
      data-preset={preset}
      style={{
        position: 'absolute',
        inset: 0,
      }}
    />
  );
};
