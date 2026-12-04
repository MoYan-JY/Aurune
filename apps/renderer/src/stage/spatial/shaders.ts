// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

export const PARTICLE_VERT = `
attribute float aSize;
attribute float aPhase;
attribute vec3 aColor;
uniform float uTime;
uniform float uPixelRatio;
uniform float uBass;
uniform float uEnergy;
uniform float uCoverMode;
uniform vec3 uShockOrigin;
uniform float uShockRadius;
uniform float uShockStrength;
varying vec3 vColor;
varying float vAlpha;
varying float vGlow;
varying float vCoverMode;
varying float vPointSize;

void main() {
  vec3 pos = position;

  // Balanced, musical breathing ripple (moderate-lively rhythm responsiveness; disabled in Cover Relief mode)
  float radialLen = length(pos);
  if (uCoverMode < 0.5 && radialLen > 0.05) {
    float ripple = sin(radialLen * 0.66 - uTime * (0.94 + uEnergy * 0.50) + aPhase * 0.5);
    float sway = cos(uTime * (0.62 + uEnergy * 0.36) + aPhase);
    vec3 dir = pos / radialLen;
    pos += dir * ripple * (uBass * 0.15 + uEnergy * 0.065);
    pos.y += sway * (0.028 + uEnergy * 0.068 + uBass * 0.058);
  }

  float sDist = distance(pos, uShockOrigin);
  float sWave = exp(-pow(abs(sDist - uShockRadius) * 1.05, 2.0)) * uShockStrength;
  if (sWave > 0.001 && sDist > 0.001) {
    pos += normalize(pos - uShockOrigin) * sWave * 0.72;
  }

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float depthScale = 290.0 / max(1.6, -mvPosition.z);
  // Gentle slow shimmer only; small particles stay rock-steady (never rapid strobing)
  float twinkleSpeed = 0.44 + uEnergy * 0.24;
  float twinkle = mix(0.88 + (0.12 + uBass * 0.07) * sin(uTime * twinkleSpeed + aPhase), 1.0, uCoverMode);
  float baseMul = mix(1.0 + uBass * 0.30 + uEnergy * 0.14, 1.55 + uBass * 0.06, uCoverMode);
  float size = aSize * (baseMul + sWave * 0.85) * twinkle;

  // Energy-preserving sub-pixel anti-aliasing: clamp minimum point diameter >= 2.8px
  // and compensate perceived smallness via smooth area-weighted alpha fade (eliminates small-particle flicker!)
  float rawPointPx = size * depthScale * uPixelRatio;
  float minPointPx = max(2.8, 2.5 * uPixelRatio);
  float finalPointPx = clamp(rawPointPx, minPointPx, 38.0);
  float subpixelCoverage = clamp(rawPointPx / minPointPx, 0.42, 1.0);
  float areaFade = mix(subpixelCoverage * subpixelCoverage, 1.0, uCoverMode);

  gl_PointSize = finalPointPx;
  gl_Position = projectionMatrix * mvPosition;

  float rhythmTint = clamp(sWave * 0.78 + uBass * 0.24 + uEnergy * 0.13, 0.0, 0.92);
  vColor = mix(aColor, vec3(1.0, 0.96, 0.86), mix(rhythmTint, clamp(sWave * 0.78, 0.0, 0.9), uCoverMode));
  float depthFade = smoothstep(56.0, 4.5, -mvPosition.z);
  vAlpha = mix(clamp((0.52 + 0.48 * twinkle + uBass * 0.11) * depthFade * areaFade, 0.10, 0.98), 0.96, uCoverMode);
  vGlow = clamp(sWave + (1.0 - uCoverMode) * (uBass * 0.28 + uEnergy * 0.16), 0.0, 1.0);
  vCoverMode = uCoverMode;
  vPointSize = finalPointPx;
}
`;

export const PARTICLE_FRAG = `
varying vec3 vColor;
varying float vAlpha;
varying float vGlow;
varying float vCoverMode;
varying float vPointSize;

void main() {
  vec2 uv = gl_PointCoord - vec2(0.5);
  float d = length(uv);
  if (d > 0.5) discard;

  // Size-adaptive anti-aliased Gaussian starlight:
  // Small particles (< 6px) use a smooth continuous Gaussian disk without sub-pixel pinpoint hotCore
  // so they NEVER pop/flicker on pixel boundaries; larger particles retain a crisp luminous core!
  float largeFactor = smoothstep(3.4, 8.2, vPointSize);
  float softDisk = exp(-d * d * mix(11.5, 9.0, largeFactor)) * smoothstep(0.5, 0.34, d);
  float halo = pow(smoothstep(0.5, 0.02, d), mix(1.45, 2.05, largeFactor));
  float body = mix(softDisk, halo, mix(largeFactor, 1.0, vCoverMode));
  float hotCore = pow(smoothstep(0.26, 0.0, d), 2.5) * largeFactor;

  vec3 starCol = vColor * (0.94 + vGlow * 0.65) + vec3(1.0, 0.98, 0.92) * hotCore * 0.82;
  vec3 coverCol = vColor * (1.02 + vGlow * 0.45);
  vec3 col = mix(starCol, coverCol, vCoverMode);
  float alpha = clamp(body * 0.88 + hotCore * 0.48, 0.0, 1.0) * vAlpha;
  gl_FragColor = vec4(col, alpha);
}
`;

// Volumetric translucent gravitational core shader — blends organically over BOTH dark space AND scenic photos!
export const BLACKHOLE_CORE_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const BLACKHOLE_CORE_FRAG = `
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
export const BLACKHOLE_DISK_FRAG = `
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
export const COVER_RELIEF_VERT = `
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

export const COVER_RELIEF_FRAG = `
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
export const SOLAR_STAR_FRAG = `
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
export const LYRIC_DISSOLVE_VERT = `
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

export const LYRIC_DISSOLVE_FRAG = `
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

