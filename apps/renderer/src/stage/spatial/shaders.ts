// SPDX-License-Identifier: GPL-3.0-only

import { VOICE_FIELD_GLSL } from './worldSky';

export const PARTICLE_VERT = `
${VOICE_FIELD_GLSL}
uniform vec3 uDust;
attribute float aSize;
attribute float aPhase;
attribute vec3 aColor;
uniform float uTime;
uniform float uRhythmPhase;
uniform float uSwayAmp;
uniform float uOverlayDim;
uniform float uPixelRatio;
uniform float uBass;
uniform float uEnergy;
uniform float uBeat;
uniform float uBassDrive;
uniform float uFlux;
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

  // Smooth, non-vertigo music-locked radial breathing & cohesive harmonic wave
  float radialLen = length(pos);
  if (uCoverMode < 0.5 && radialLen > 0.05) {
    float angle = atan(pos.y, pos.x);
    vec3 dir = pos / radialLen;
    float beatDrive = (uBeat * 0.18 + uBassDrive * 0.11) * uSwayAmp;
    float ripple = sin(radialLen * 0.50 - uRhythmPhase * 1.12 + angle * 2.0);
    float crestWave = sin(radialLen * 0.72 - uRhythmPhase * 1.45 + aPhase * 0.18);
    float sway = cos(uRhythmPhase * 0.72 - radialLen * 0.22 + aPhase * 0.16);
    // Gentle outward rhythmic breath + cohesive acoustic wave (calm Z-axis prevents motion sickness)
    pos += dir * (beatDrive * (0.45 + 0.45 * smoothstep(0.5, 5.5, radialLen)) + ripple * (0.022 + uBeat * 0.11 + uBassDrive * 0.075 + uEnergy * 0.04) * uSwayAmp);
    pos.y += (sway * (0.018 + uFlux * 0.07 + uBassDrive * 0.05 + uEnergy * 0.038) + crestWave * uBeat * 0.05) * uSwayAmp;
    pos.z += crestWave * (uBeat * 0.055 + uBassDrive * 0.035) * uSwayAmp;
  }

  float sDist = distance(pos, uShockOrigin);
  float sWave = exp(-pow(abs(sDist - uShockRadius) * 1.05, 2.0)) * uShockStrength;
  if (sWave > 0.001 && sDist > 0.001) {
    pos += normalize(pos - uShockOrigin) * sWave * 0.52;
  }

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float depthScale = 410.0 / max(1.6, -mvPosition.z);
  // Constant-frequency optical shimmer (NEVER multiply uTime by varying audio -> zero phase-jump strobing!)
  float twinkle = mix(0.84 + (0.12 + uBeat * 0.10 + uFlux * 0.08) * sin(uTime * 0.62 + aPhase), 1.0, uCoverMode);
  float baseMul = mix(
    1.0 + (uBeat * 0.28 + uBassDrive * 0.15 + uFlux * 0.11 + uBass * 0.12 + uEnergy * 0.08) * uSwayAmp,
    1.55 + uBeat * 0.10 + uBass * 0.05,
    uCoverMode
  );
  float size = aSize * (baseMul + sWave * 0.62) * twinkle;

  // Vivid anti-aliased stardust orbs clearly visible across all 3D stage formations
  float rawPointPx = size * depthScale * uPixelRatio;
  float minPointPx = max(3.6, 3.0 * uPixelRatio);
  float finalPointPx = clamp(rawPointPx, minPointPx, 44.0);
  float subpixelCoverage = clamp(rawPointPx / minPointPx, 0.68, 1.0);
  float areaFade = mix(subpixelCoverage, 1.0, uCoverMode);

  gl_Position = projectionMatrix * mvPosition;
  // Dust near a sung letter swells and warms, then goes back to rest with it
  vec2 screenUv = gl_Position.xy / max(0.001, gl_Position.w) * 0.5 + 0.5;
  float heard = voiceField(stagePoint(screenUv), 0.2) * (1.0 - uCoverMode);
  finalPointPx = min(48.0, finalPointPx * (1.0 + heard * 0.9));
  gl_PointSize = finalPointPx;

  float rhythmTint = clamp(sWave * 0.68 + (uBeat * 0.28 + uFlux * 0.16 + uBassDrive * 0.12 + uEnergy * 0.08) * uSwayAmp, 0.0, 0.86);
  vColor = mix(aColor, vec3(1.0, 0.96, 0.88), mix(rhythmTint, clamp(sWave * 0.72 + uBeat * 0.08, 0.0, 0.86), uCoverMode));
  vColor = mix(vColor, uDust * (0.72 + heard * 0.5), (1.0 - uCoverMode) * 0.62);
  float depthFade = smoothstep(68.0, 4.2, -mvPosition.z);
  float overlaySoftener = mix(1.0, 0.78, uOverlayDim);
  vAlpha = mix(
    clamp((0.48 + 0.34 * twinkle + uBeat * 0.18 + uBassDrive * 0.10 + uFlux * 0.08) * depthFade * areaFade * overlaySoftener, 0.28, 0.96),
    0.96,
    uCoverMode
  );
  vGlow = clamp(sWave + (1.0 - uCoverMode) * (uBeat * 0.38 + uBassDrive * 0.18 + uFlux * 0.18 + uEnergy * 0.10) * uSwayAmp, 0.0, 1.0);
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

  // Velvety optical bokeh falloff: silky soft-edge stardust (zero harsh grainy specks)
  float largeFactor = smoothstep(4.2, 9.4, vPointSize);
  float softDisk = exp(-d * d * mix(10.0, 8.2, largeFactor)) * smoothstep(0.5, 0.24, d);
  float halo = pow(smoothstep(0.5, 0.02, d), mix(1.65, 2.2, largeFactor));
  float body = mix(softDisk, halo, mix(largeFactor, 1.0, vCoverMode));
  float hotCore = pow(smoothstep(0.24, 0.0, d), 2.8) * largeFactor;

  vec3 starCol = vColor * (1.08 + vGlow * 0.62) + vec3(1.0, 0.98, 0.94) * hotCore * 0.78;
  vec3 coverCol = vColor * (1.02 + vGlow * 0.45);
  vec3 col = mix(starCol, coverCol, vCoverMode);
  float alpha = clamp(body * 0.95 + hotCore * 0.55, 0.0, 1.0) * vAlpha;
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
uniform float uBeat;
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

  // Incandescent double photon ring & gravitational lensing bloom breathing smoothly with drum rhythm
  float ringRadius = 0.41 + uBeat * 0.015;
  float innerRing = exp(-pow((r - ringRadius) * 14.2, 2.0)) * (0.85 + 0.35 * plasma + uBass * 0.20 + uBeat * 0.34) * doppler;
  float outerLens = exp(-pow((r - (0.51 + uBeat * 0.02)) * 7.1, 2.0)) * (0.48 + 0.28 * swirl2 + uBeat * 0.22) * doppler;
  float corona = smoothstep(0.98, 0.38, r) * (0.24 + 0.14 * plasma + uBeat * 0.12);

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
uniform float uBeat;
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
  float rings = 0.5 + 0.5 * sin(r * 34.0 - uTime * 0.4 - uBeat * 0.55);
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

  float alpha = innerFade * outerFade * density * doppler * (0.45 + uBass * 0.14 + uBeat * 0.18);
  gl_FragColor = vec4(col * (0.95 + heat * 0.45 + uBeat * 0.22), clamp(alpha, 0.0, 0.78));
}
`;

// HD 3D Waving Silk Album Cover Base Mesh Shader (zero black sandpaper pinholes, razor-sharp album art!)
export const COVER_SILK_MESH_VERT = `
uniform float uTime;
uniform float uMotion;
uniform float uBass;
uniform float uMid;
uniform float uBeat;
uniform float uFlux;
uniform float uHalfSize;
uniform float uVinylFade;
uniform vec3 uShockOrigin;
uniform float uShockRadius;
uniform float uShockStrength;
varying vec2 vUv;
varying vec2 vPlaneUv;
varying float vWaveZ;
varying float vShock;

void main() {
  vUv = uv;
  vec2 uvPlane = position.xy / max(0.001, uHalfSize);
  vPlaneUv = uvPlane;

  float distC = length(uvPlane);
  float beatAmp = 0.08 + uBass * 0.26 + uBeat * 0.20 + uMid * 0.10;
  float waveA = sin(uvPlane.x * 3.1 - uTime * 1.35 * uMotion + uvPlane.y * 0.9) * beatAmp;
  float waveB = cos(uvPlane.y * 2.6 + uTime * 1.02 * uMotion - uvPlane.x * 0.7) * (beatAmp * 0.52);
  float radialRipple = sin(distC * 5.2 - uTime * 1.95 * uMotion) * (0.028 + uBass * 0.12 + uBeat * 0.16);
  float beatPushZ = exp(-distC * distC * 1.8) * uBeat * 0.14;
  float waveZ = waveA + waveB + radialRipple + beatPushZ;
  vWaveZ = waveZ;

  vec3 localPos = vec3(position.x, position.y + 0.34, position.z + waveZ);

  float swayAng = sin(uTime * 0.26 * uMotion) * 0.05;
  float ca = cos(swayAng);
  float sa = sin(swayAng);
  float vinylScale = mix(1.0, 0.70, uVinylFade);
  vec3 pos = vec3(
    (localPos.x * ca - localPos.z * sa) * vinylScale - uVinylFade * 3.15,
    (localPos.y + sin(uTime * 0.48 * uMotion) * 0.035) * vinylScale,
    localPos.x * sa + localPos.z * ca - 1.38 - uVinylFade * 1.15
  );

  float sDist = distance(pos, uShockOrigin);
  float sWave = exp(-pow(abs(sDist - uShockRadius) * 1.2, 2.0)) * uShockStrength;
  vShock = sWave;
  if (sWave > 0.001 && sDist > 0.001) {
    vec3 dir = normalize(pos - uShockOrigin);
    pos += dir * sWave * 0.36 + vec3(0.0, 0.0, sWave * 0.52);
  }

  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;

export const COVER_SILK_MESH_FRAG = `
uniform sampler2D uCoverTex;
uniform float uVinylFade;
uniform float uHasCover;
varying vec2 vUv;
varying vec2 vPlaneUv;
varying float vWaveZ;
varying float vShock;

void main() {
  // Refined Apple-style rounded rectangle framing with soft anti-aliased edge
  vec2 q = abs(vPlaneUv) - vec2(0.84, 0.84);
  float boxDist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.14;
  float frameAlpha = 1.0 - smoothstep(-0.015, 0.02, boxDist);
  if (frameAlpha <= 0.01) discard;

  vec3 texCol = uHasCover > 0.5
    ? texture2D(uCoverTex, vUv).rgb
    : mix(vec3(0.18, 0.14, 0.09), vec3(0.88, 0.74, 0.46), clamp(vUv.y * 0.7 + vUv.x * 0.3, 0.0, 1.0));

  // Subtle 3D silk wave sheen + gentle particulate luminous weave (keeps album art 100% HD & recognizable!)
  float sheen = clamp(vWaveZ * 0.22, -0.06, 0.14);
  float microDot = 0.96 + 0.04 * sin(vUv.x * 260.0) * sin(vUv.y * 260.0);
  vec3 col = texCol * (0.98 + sheen) * microDot + vec3(1.0, 0.97, 0.9) * clamp(vShock * 0.38, 0.0, 0.5);

  // Delicate luminous glass rim bevel around the rounded album card
  float rim = smoothstep(-0.045, -0.012, boxDist) * (1.0 - smoothstep(-0.012, 0.015, boxDist));
  col += vec3(1.0, 0.96, 0.88) * rim * 0.22;

  float baseOpacity = mix(0.95, 0.62, uVinylFade);
  gl_FragColor = vec4(col, frameAlpha * baseOpacity);
}
`;

// Ultra-HD 320x320 GPU 3D Album Cover Flat Silk Acoustic Wave (luminous crest shimmer micro-particles over HD silk mesh!)
export const COVER_RELIEF_VERT = `
attribute vec3 aColor;
attribute float aLuma;
attribute float aSeed;
uniform float uTime;
uniform float uMotion;
uniform float uBass;
uniform float uMid;
uniform float uBeat;
uniform float uFlux;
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

  // Smooth continuous flat-plane acoustic silk wave matching the HD silk mesh beneath
  float distC = length(uvPlane);
  float beatAmp = 0.08 + uBass * 0.26 + uBeat * 0.20 + uMid * 0.10;
  float waveA = sin(uvPlane.x * 3.1 - uTime * 1.35 * uMotion + uvPlane.y * 0.9) * beatAmp;
  float waveB = cos(uvPlane.y * 2.6 + uTime * 1.02 * uMotion - uvPlane.x * 0.7) * (beatAmp * 0.52);
  float radialRipple = sin(distC * 5.2 - uTime * 1.95 * uMotion) * (0.028 + uBass * 0.12 + uBeat * 0.16);
  float beatPushZ = exp(-distC * distC * 1.8) * uBeat * 0.14;
  float waveZ = waveA + waveB + radialRipple + beatPushZ;

  // Delicate crest-lifted shimmering stardust motes floating gracefully off the HD waving silk cover
  float edgeMask = smoothstep(0.62, 1.02, max(abs(uvPlane.x), abs(uvPlane.y)));
  float lift = (0.04 + edgeMask * 0.20 + uBeat * 0.16 + uFlux * 0.08 + clamp(waveZ * 0.34, 0.0, 0.22)) * (0.5 + aSeed * 0.72);
  float driftX = sin(uTime * 0.62 * uMotion + aSeed * 6.2831) * (0.02 + edgeMask * 0.15 + uBeat * 0.06);
  float driftY = cos(uTime * 0.54 * uMotion + aSeed * 6.2831) * (0.02 + edgeMask * 0.15 + uBeat * 0.06);
  vec3 localPos = vec3(position.x + driftX, position.y + 0.34 + driftY, position.z + waveZ + lift);

  float swayAng = sin(uTime * 0.26 * uMotion) * 0.05;
  float ca = cos(swayAng);
  float sa = sin(swayAng);
  float vinylScale = mix(1.0, 0.70, uVinylFade);
  vec3 pos = vec3(
    (localPos.x * ca - localPos.z * sa) * vinylScale - uVinylFade * 3.15,
    (localPos.y + sin(uTime * 0.48 * uMotion) * 0.035) * vinylScale,
    localPos.x * sa + localPos.z * ca - 1.32 - uVinylFade * 1.15
  );

  float sDist = distance(pos, uShockOrigin);
  float sWave = exp(-pow(abs(sDist - uShockRadius) * 1.2, 2.0)) * uShockStrength;
  if (sWave > 0.001 && sDist > 0.001) {
    vec3 dir = normalize(pos - uShockOrigin);
    pos += dir * sWave * 0.48 + vec3(0.0, 0.0, sWave * 0.68);
  }

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float dist = max(1.4, -mvPosition.z);
  float cellPx = (uCellWorld / (1.01905 * dist)) * uViewportHeight * uPixelRatio;
  float crestBoost = 1.0 + clamp(waveZ * 0.14, -0.04, 0.14) + uBeat * 0.22 + uFlux * 0.12;
  float sizeScale = 1.48 * crestBoost + sWave * 0.55;
  // Luminous sparks bloom smoothly across wave crests & edges with the rhythm (zero grain at rest!)
  float isSpark = step(0.82 - edgeMask * 0.35 - sWave * 0.4 - uBeat * 0.12 - uFlux * 0.07, aSeed);
  gl_PointSize = isSpark > 0.5 ? clamp(cellPx * sizeScale, 1.8, 10.5) : 0.0;
  gl_Position = projectionMatrix * mvPosition;

  float waveSheen = clamp(waveZ * 0.22 + uBeat * 0.18, 0.0, 0.30);
  vColor = mix(aColor * (1.15 + uBeat * 0.14), vec3(1.0, 0.97, 0.9), clamp(0.28 + sWave * 0.6 + uBeat * 0.14, 0.0, 0.86));
  vSparkle = isSpark * clamp(0.45 + sWave + waveSheen + uFlux * 0.15 + 0.32 * sin(uTime * 1.5 + aSeed * 12.56), 0.0, 1.0);
}
`;

export const COVER_RELIEF_FRAG = `
uniform float uVinylFade;
varying vec3 vColor;
varying float vSparkle;
varying vec2 vPlaneUv;

void main() {
  if (vSparkle <= 0.02) discard;
  vec2 uv = gl_PointCoord - vec2(0.5);
  float d = length(uv);
  if (d > 0.50) discard;
  float glow = exp(-d * d * 12.0) * smoothstep(0.50, 0.12, d);
  float baseOpacity = mix(0.68, 0.42, uVinylFade);
  gl_FragColor = vec4(vColor, glow * vSparkle * baseOpacity);
}
`;

// Volumetric Three-Body Solar Corona Shader (glowing photosphere + turbulent plasma rays)
export const SOLAR_STAR_FRAG = `
uniform float uTime;
uniform float uBass;
uniform float uBeat;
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
    + (0.14 + uBeat * 0.06) * sin(ang * 7.0 + uTime * 0.9 + uPhase)
    + (0.08 + uBeat * 0.04) * cos(ang * 13.0 - uTime * 1.35 + uPhase * 2.0);
  float core = smoothstep(0.32 + uBeat * 0.02, 0.04, r);
  float photosphere = smoothstep(0.46 + uBeat * 0.03, 0.18, r);
  float corona = exp(-r * (3.1 - uBeat * 0.28)) * rays * (0.82 + uBass * 0.24 + uBeat * 0.32);
  float outerHalo = pow(smoothstep(1.0, 0.22, r), 2.4) * (0.36 + uBeat * 0.16) * rays;

  vec3 col = uColorCore * (core * (1.45 + uBeat * 0.18) + photosphere * 0.65)
    + uColorCorona * (corona * 1.15 + outerHalo);
  float alpha = clamp(core + corona * 0.88 + outerHalo * 0.65, 0.0, 0.98) * smoothstep(1.0, 0.82, r);
  gl_FragColor = vec4(col, alpha);
}
`;

// Pure-Lyrics 3D Particle Dissolve & Coalesce Shader (musical alive singing motion + per-char True-Sync ignition + 6 dissolve styles + 4 enter styles!)
export const LYRIC_DISSOLVE_VERT = `
attribute vec3 aScatter;
attribute float aSeed;
attribute vec2 aGlyphUv;
attribute vec3 aColor;
attribute float aCharIndex;
uniform float uTime;
uniform float uBass;
uniform float uBeat;
uniform float uMid;
uniform float uProgress; // -1 -> 0 assembling from dust; 0 dynamic singing calligraphy; 0 -> +1 multi-style 3D dissolve!
uniform float uDissolveStyle; // 0: right wind, 1: left wind, 2: radial burst, 3: 3D vortex spiral, 4: starlight rain, 5: phoenix wave shear
uniform float uEnterStyle;    // 0: L->R sweep, 1: R->L sweep, 2: radial coalesce, 3: rising mist
uniform float uPixelRatio;
uniform float uViewportHeight;
uniform float uXShift;
uniform float uActiveCharFloat;
uniform float uCharCount;
uniform vec2 uCharState[64]; // x = exact charStates[i].progress01, y = exact charStates[i].onsetPulse01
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
  // Rock-steady legible calligraphy baseline: gentle continuous buoyancy ONLY (zero audio-beat text shake!)
  // Musical rhythm expresses cleanly through luminous glow, color warmth, and floating edge ember sparks.
  float globalFloatY = sin(uTime * 1.15) * 0.014;
  float subtleWaveY = sin(position.x * 0.42 - uTime * 1.35) * 0.004;
  float subtleWaveZ = cos(position.x * 0.36 - uTime * 1.12) * 0.008;
  float beatBreath = 1.0 + sin(uTime * 1.35) * 0.003;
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
    // Steady singing hold: True-Sync v2.2 per-character condensation & golden ignition locked 1:1 to charStates[i]!
    float breath = sin(uTime * 1.6 + randNoise * 18.84);
    float isEdgeEmber = step(0.968, fract(aSeed * 23.17));
    float emberPhase = fract(uTime * 0.38 + randNoise * 7.13);
    float hasCharTiming = step(0.5, uCharCount);
    float fallbackProg = clamp(uActiveCharFloat - aCharIndex, 0.0, 1.0);
    float fallbackFlash = exp(-pow((aCharIndex + 0.5 - uActiveCharFloat) * 1.45, 2.0));
    int cIdx = int(clamp(floor(aCharIndex + 0.5), 0.0, 63.0));
    vec2 exactCs = uCharState[cIdx];
    float useExact = step(aCharIndex, 63.5) * hasCharTiming;
    float charProg = mix(mix(1.0, fallbackProg, hasCharTiming), exactCs.x, useExact);
    float unsungDrift = (1.0 - charProg) * 0.065;
    float charFlash = mix(hasCharTiming * fallbackFlash, exactCs.y, useExact);

    pos.x += breath * 0.002 + aScatter.x * unsungDrift + isEdgeEmber * emberPhase * aScatter.x * (0.42 + uBeat * 0.16);
    pos.y += cos(uTime * 1.4 + randNoise * 14.0) * 0.002 + aScatter.y * unsungDrift * 0.65 + charFlash * 0.025 + isEdgeEmber * emberPhase * (0.39 + uBass * 0.18 + uBeat * 0.24);
    pos.z += aScatter.z * unsungDrift * 0.8 + charFlash * 0.08 + isEdgeEmber * emberPhase * (0.20 + uBeat * 0.12);
    float baseSteadyAlpha = mix(0.42, 0.98, charProg);
    alpha = mix(baseSteadyAlpha, (1.0 - emberPhase) * (0.68 + uBeat * 0.14), isEdgeEmber);
    heat = isEdgeEmber * emberPhase * (0.78 + uBeat * 0.14) + glint * 0.18 + charFlash * 0.72 + uBeat * 0.08;
    sizeMul = mix(0.84, 1.04, charProg) + charFlash * 0.24 + glint * 0.10 + uBeat * 0.08;
  }

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float dist = max(1.6, -mvPosition.z);
  float basePx = (0.027 / (1.01905 * dist)) * uViewportHeight * uPixelRatio;
  gl_PointSize = clamp(basePx * sizeMul * (1.0 + uBass * 0.06 + uBeat * 0.09), 1.25, 7.2);
  gl_Position = projectionMatrix * mvPosition;

  vec3 emberCol = vec3(1.0, 0.84, 0.48);
  vColor = mix(aColor * (1.06 + uBass * 0.14 + uBeat * 0.14 + glint * 0.24), emberCol, clamp(heat, 0.0, 1.0));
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

// Zero-Redraw 120fps GPU Fragment Shader for 3D Spatial Lyric Corridor & Orbit-Ring Planes
export const LYRIC_SLOT_KARAOKE_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const LYRIC_SLOT_KARAOKE_FRAG = `
uniform sampler2D uMap;
uniform vec3 uColor;
uniform float uOpacity;
uniform float uSingActive;
uniform float uRow1SplitUv;
uniform float uRow2SplitUv;
uniform vec2 uRow1Band; // (bottomUv, topUv) in WebGL vUv.y space
uniform vec2 uRow2Band; // (bottomUv, topUv) in WebGL vUv.y space (0,0 when single row)
uniform vec3 uAccentColor;
uniform float uOnsetPulse;
varying vec2 vUv;

void main() {
  vec4 tex = texture2D(uMap, vUv);
  if (tex.a <= 0.004 || uOpacity <= 0.004) discard;

  vec3 col = tex.rgb * uColor;
  float alpha = tex.a * uOpacity;

  if (uSingActive > 0.01) {
    float inRow1 = step(uRow1Band.x, vUv.y) * step(vUv.y, uRow1Band.y);
    float hasRow2 = step(0.001, uRow2Band.y - uRow2Band.x);
    float inRow2 = hasRow2 * step(uRow2Band.x, vUv.y) * step(vUv.y, uRow2Band.y);
    float inLyricBand = clamp(inRow1 + inRow2, 0.0, 1.0);

    if (inLyricBand > 0.5) {
      float splitUv = inRow2 > 0.5 ? uRow2SplitUv : uRow1SplitUv;
      float feather = 0.012;
      float sungMask = smoothstep(splitUv + feather, splitUv - feather, vUv.x);
      float edgeGlow = exp(-pow((vUv.x - splitUv) * 32.0, 2.0)) * step(0.005, splitUv) * step(splitUv, 0.995);

      // Unsung syllables stay cool mist; sung syllables ignite in warm luminous gold
      vec3 unsungCol = col * 0.80;
      vec3 sungCol = col * (1.06 + uAccentColor * 0.16) + uAccentColor * (edgeGlow * (0.34 + uOnsetPulse * 0.28));
      col = mix(col, mix(unsungCol, sungCol, sungMask), uSingActive);
      alpha *= mix(1.0, mix(0.62, 1.0, sungMask), uSingActive);
    }
  }

  gl_FragColor = vec4(col, alpha);
}
`;

