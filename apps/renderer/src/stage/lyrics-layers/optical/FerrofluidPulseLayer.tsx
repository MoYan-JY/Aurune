// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { usePlayerStore } from '../../../stores/usePlayerStore';
import { resolveLyricFontCss } from '@meloharbor/shared';
import { getCustomFontRevision } from '../../../utils/customFontLoader';
import { AudioEnvelopeFilter } from '../../core';
import { resolveSmartDpr, shouldSkipThrottledFrame } from '../../stagePerfGovernor';
import { applyPortraitSafeThreeCamera, getInkColors, sampleLayerLyrics, type LyricLayerProps } from '../lyricLayerTypes';

const OUTER_RING_COUNT = 96;
const INNER_RING_COUNT = 64;
const TOTAL_SPIRES = OUTER_RING_COUNT + INNER_RING_COUNT;
const WAVE_SEGMENTS = 144;
const SPARK_COUNT = 96;

// Custom GLSL Shader for Luminous Mirror-Stage Frequency Blades (obsidian base -> molten accent -> incandescent crown)
const BLADE_VERT_SRC = `
varying vec2 vUv;
varying vec3 vColor;
varying float vNormY;
void main() {
  vUv = uv;
  #ifdef USE_INSTANCING_COLOR
    vColor = instanceColor;
  #else
    vColor = vec3(0.95, 0.78, 0.45);
  #endif
  // BoxGeometry centered at y=0, shifted +0.5 so local y runs [0..1]
  vNormY = clamp(position.y, 0.0, 1.0);
  vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

const BLADE_FRAG_SRC = `
uniform float uOpacity;
uniform float uIsReflection;
uniform float uGlow;
varying vec2 vUv;
varying vec3 vColor;
varying float vNormY;
void main() {
  float h = vNormY;
  // Refined low-glare gradient: grounded obsidian base -> rich accent body -> soft warm pearl crest
  vec3 baseCol = vColor * 0.12;
  vec3 midCol = vColor * 0.66;
  vec3 tipCol = mix(vColor * 0.94, vec3(1.0, 0.95, 0.86), 0.24);
  vec3 col = mix(baseCol, midCol, smoothstep(0.0, 0.58, h));
  col = mix(col, tipCol, smoothstep(0.62, 0.98, h));

  // Subtle horizontal metallic rib highlight along blade edges
  float edgeGlow = pow(abs(vUv.x - 0.5) * 2.0, 3.2) * 0.11;
  col += vColor * edgeGlow * (0.35 + h * 0.65);

  // Delicate luminous crown crest (controlled luminance — never clips to flat white!)
  float cap = smoothstep(0.90, 1.0, h) * (0.13 + min(0.22, uGlow * 0.10));
  col += mix(vColor, vec3(1.0, 0.96, 0.88), 0.52) * cap;

  float reflFade = uIsReflection > 0.5 ? (1.0 - smoothstep(0.0, 0.92, h)) * 0.24 : 1.0;
  float alpha = uOpacity * reflFade * (0.36 + 0.64 * smoothstep(0.0, 0.24, h));
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.90));
}
`;

// Custom GLSL Shader for Reflective Obsidian Sonar Stage Floor + Expanding Acoustic Shockwave Ripples
const FLOOR_VERT_SRC = `
varying vec2 vUv;
void main() {
  vUv = uv * 2.0 - 1.0;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FLOOR_FRAG_SRC = `
uniform float uTime;
uniform float uBass;
uniform float uChorus;
uniform float uPulseWave;
uniform vec3 uAccent;
varying vec2 vUv;
void main() {
  float r = length(vUv);
  if (r > 1.0) discard;
  float ang = atan(vUv.y, vUv.x);

  // Sleek dark-mirror obsidian stage reflection base
  float discFade = smoothstep(1.0, 0.25, r);
  vec3 col = vec3(0.03, 0.035, 0.05) + uAccent * (0.06 + uBass * 0.05) * exp(-r * 2.6);

  // Fine concentric acoustic sonar rings
  float ringWave = sin(r * 46.0 - uTime * 2.4) * 0.5 + 0.5;
  float fineRings = pow(ringWave, 14.0) * smoothstep(0.95, 0.14, r) * 0.24;

  // Dual structural orbit tracks beneath the inner & outer spire rings (r ≈ 0.36 & r ≈ 0.59)
  float trackInner = exp(-pow((r - 0.355) * 44.0, 2.0)) * (0.55 + uBass * 0.45);
  float trackOuter = exp(-pow((r - 0.585) * 48.0, 2.0)) * (0.45 + uChorus * 0.4);

  // Beat-triggered luminous expanding acoustic shockwave ring across the floor
  float shockR = fract(uPulseWave) * 0.92 + 0.08;
  float shockRing = exp(-pow((r - shockR) * 26.0, 2.0)) * (1.0 - fract(uPulseWave)) * (0.55 + uBass * 0.65);

  // Subtle 24-spoke radial acoustic compass lines
  float spokes = pow(abs(cos(ang * 12.0)), 28.0) * smoothstep(0.96, 0.2, r) * 0.14;

  col += uAccent * (fineRings + trackInner * 0.72 + trackOuter * 0.6 + spokes);
  col += mix(uAccent, vec3(1.0, 0.97, 0.9), 0.55) * (shockRing + trackInner * 0.28);

  float alpha = clamp(discFade * 0.78 + trackInner * 0.35 + shockRing * 0.4, 0.0, 0.92);
  gl_FragColor = vec4(col, alpha);
}
`;

// Custom GLSL Shader for Central Floating Holographic Acoustic Energy Core (SphereGeometry, smooth Fresnel plasma)
const CORE_VERT_SRC = `
uniform float uTime;
uniform float uBass;
uniform float uVocal;
varying vec3 vNormal;
varying vec3 vViewPos;
varying float vDisp;
void main() {
  vec3 n = normalize(normal);
  float w1 = sin(position.x * 4.2 + uTime * 2.2) * cos(position.y * 4.4 - uTime * 1.8);
  float w2 = sin((position.z * 5.0 - position.y * 3.2) + uTime * 2.9);
  float disp = (w1 * 0.6 + w2 * 0.4) * (0.045 + uBass * 0.14 + uVocal * 0.08);
  vDisp = disp;
  vec3 displaced = position + n * disp;
  vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
  vNormal = normalize(normalMatrix * n);
  vViewPos = -mvPos.xyz;
  gl_Position = projectionMatrix * mvPos;
}
`;

const CORE_FRAG_SRC = `
uniform vec3 uAccent;
uniform float uBass;
uniform float uVocal;
varying vec3 vNormal;
varying vec3 vViewPos;
varying float vDisp;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(vViewPos);
  float ndotv = max(dot(N, V), 0.0);
  float fresnel = pow(1.0 - ndotv, 2.6);
  vec3 innerCol = uAccent * (0.14 + uVocal * 0.25);
  vec3 rimCol = mix(uAccent, vec3(1.0, 0.97, 0.9), 0.62) * (0.85 + uBass * 0.65);
  vec3 crestCol = vec3(1.0, 0.96, 0.88) * clamp(vDisp * 5.5, 0.0, 0.65);
  vec3 col = innerCol + rimCol * fresnel + crestCol;
  float alpha = clamp(0.32 + fresnel * 0.66 + uBass * 0.12, 0.0, 0.96);
  gl_FragColor = vec4(col, alpha);
}
`;

// Soft circular bokeh ember shader for rising spatial sparks (zero ugly square dots!)
const SPARK_VERT_SRC = `
attribute float aSize;
uniform float uPixelRatio;
varying float vAlpha;
void main() {
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPos;
  float dist = max(2.0, -mvPos.z);
  gl_PointSize = clamp((aSize * 22.0 / dist) * uPixelRatio, 2.0, 14.0);
  vAlpha = clamp(1.0 - smoothstep(3.2, 7.6, position.y), 0.0, 1.0) * smoothstep(-1.0, 0.4, position.y);
}
`;

const SPARK_FRAG_SRC = `
uniform vec3 uColor;
varying float vAlpha;
void main() {
  vec2 uv = gl_PointCoord - vec2(0.5);
  float d = length(uv);
  if (d > 0.5) discard;
  float core = exp(-d * d * 14.0);
  vec3 col = mix(uColor, vec3(1.0, 0.98, 0.92), core * 0.65);
  gl_FragColor = vec4(col, core * vAlpha * 0.82);
}
`;

/**
 * lyric_ferrofluid_pulse — Aurune 「光律声场 · Spatial Acoustic Sanctuary」
 * Concert-grade 3D audio-reactive architectural sculpture:
 * - Dual concentric glowing blade rings (96 outer + 64 inner) with custom GLSL obsidian-to-incandescent shader
 * - Real-time mirrored wet-obsidian stage floor reflections (second InstancedMesh reflection pass)
 * - Custom GLSL concentric sonar floor + beat-expanding acoustic shockwave ripples
 * - Central floating holographic Fresnel acoustic energy orb + dual tilted gyroscopic orbital rings
 * - Live stereo harmonic waveform halo + rising bokeh embers + vocal-onset popping lyrics
 * - Single-draw InstancedMesh (lightweight GPU), 100% deterministic `video_export`, complete pause-freeze.
 */
export const FerrofluidPulseLayer: React.FC<LyricLayerProps> = (props) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: latestRef.current.qualityTier !== 'eco',
        alpha: true,
        powerPreference: 'default',
        preserveDrawingBuffer: latestRef.current.surface === 'video_export',
      });
    } catch {
      renderer = null;
    }
    if (!renderer) return;

    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.position = 'absolute';
    renderer.domElement.style.inset = '0';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.pointerEvents = 'none';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 100);
    camera.position.set(0, 3.65, 11.4);
    camera.lookAt(0, 0.85, 0);

    const stageGroup = new THREE.Group();
    stageGroup.position.set(0, -1.85, 0);
    scene.add(stageGroup);

    // 1. Reflective Obsidian Acoustic Sonar Stage Floor (custom GLSL)
    const floorGeo = new THREE.CircleGeometry(7.8, 72);
    floorGeo.rotateX(-Math.PI * 0.5);
    const floorUniforms = {
      uTime: { value: 0 },
      uBass: { value: 0 },
      uChorus: { value: 0 },
      uPulseWave: { value: 0 },
      uAccent: { value: new THREE.Color('#e6c37a') },
    };
    const floorMat = new THREE.ShaderMaterial({
      vertexShader: FLOOR_VERT_SRC,
      fragmentShader: FLOOR_FRAG_SRC,
      uniforms: floorUniforms,
      transparent: true,
      depthWrite: false,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.position.y = -0.02;
    stageGroup.add(floorMesh);

    // 2. Dual Concentric Luminous Frequency Blade Rings + Mirrored Stage Floor Reflections (InstancedMesh)
    const bladeGeo = new THREE.BoxGeometry(0.068, 1.0, 0.18);
    bladeGeo.translate(0, 0.5, 0);

    const bladeUniforms = {
      uOpacity: { value: 0.84 },
      uIsReflection: { value: 0.0 },
      uGlow: { value: 0.85 },
    };
    const bladeMat = new THREE.ShaderMaterial({
      vertexShader: BLADE_VERT_SRC,
      fragmentShader: BLADE_FRAG_SRC,
      uniforms: bladeUniforms,
      transparent: true,
      depthWrite: true,
    });
    const bladesMesh = new THREE.InstancedMesh(bladeGeo, bladeMat, TOTAL_SPIRES);
    bladesMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    stageGroup.add(bladesMesh);

    const reflUniforms = {
      uOpacity: { value: 0.38 },
      uIsReflection: { value: 1.0 },
      uGlow: { value: 0.6 },
    };
    const reflMat = new THREE.ShaderMaterial({
      vertexShader: BLADE_VERT_SRC,
      fragmentShader: BLADE_FRAG_SRC,
      uniforms: reflUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const reflMesh = new THREE.InstancedMesh(bladeGeo, reflMat, TOTAL_SPIRES);
    reflMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    stageGroup.add(reflMesh);

    // Precompute blade coordinates & logarithmic FFT bin mapping for outer (R=4.55) and inner (R=2.76) rings
    interface BladeMeta {
      x: number;
      z: number;
      angle: number;
      ring: 0 | 1;
      ringLocalIdx: number;
      ringCount: number;
      symU: number;
      binStart: number;
      binEnd: number;
      tiltGain: number;
      smoothH: number;
    }
    const bladesMeta: BladeMeta[] = [];
    for (let i = 0; i < OUTER_RING_COUNT; i++) {
      // Shift by +PI/2 so symU=0 (sub-bass/kick) sits front-center facing camera and mirrors symmetrically left/right
      const angle = (i / OUTER_RING_COUNT) * Math.PI * 2 + Math.PI * 0.5;
      const r = 4.55;
      const halfNorm = (i / OUTER_RING_COUNT) * 2;
      const symU = halfNorm <= 1 ? halfNorm : 2 - halfNorm;
      // Logarithmic 28Hz -> 6.2kHz mapping across 48 stereo-mirrored bands (~21.5Hz/bin @ 2048 FFT)
      const binStart = Math.max(1, Math.floor(1.3 * Math.pow(215, symU)));
      const nextU = Math.min(1, symU + 1 / (OUTER_RING_COUNT * 0.45));
      const binEnd = Math.max(binStart + 1, Math.min(480, Math.ceil(1.3 * Math.pow(215, nextU))));
      const tiltGain = 0.82 + Math.pow(symU, 0.62) * 0.88;
      bladesMeta.push({
        x: Math.cos(angle) * r,
        z: Math.sin(angle) * r,
        angle,
        ring: 0,
        ringLocalIdx: i,
        ringCount: OUTER_RING_COUNT,
        symU,
        binStart,
        binEnd,
        tiltGain,
        smoothH: 0.18,
      });
    }
    for (let i = 0; i < INNER_RING_COUNT; i++) {
      const angle = (i / INNER_RING_COUNT) * Math.PI * 2 + Math.PI * 0.5 + Math.PI / INNER_RING_COUNT;
      const r = 2.76;
      const halfNorm = (i / INNER_RING_COUNT) * 2;
      // Counter-mirrored vocal/mid/treble spectrum (180Hz -> 9.8kHz) so inner & outer rings interleave dynamically
      const symU = 1 - (halfNorm <= 1 ? halfNorm : 2 - halfNorm);
      const binStart = Math.max(6, Math.floor(8.5 * Math.pow(52, symU)));
      const nextU = Math.min(1, symU + 1 / (INNER_RING_COUNT * 0.45));
      const binEnd = Math.max(binStart + 1, Math.min(520, Math.ceil(8.5 * Math.pow(52, nextU))));
      const tiltGain = 0.94 + Math.pow(symU, 0.58) * 0.95;
      bladesMeta.push({
        x: Math.cos(angle) * r,
        z: Math.sin(angle) * r,
        angle,
        ring: 1,
        ringLocalIdx: i,
        ringCount: INNER_RING_COUNT,
        symU,
        binStart,
        binEnd,
        tiltGain,
        smoothH: 0.2,
      });
    }
    const rawTargets = new Float32Array(TOTAL_SPIRES);
    const barBaseline = new Float32Array(TOTAL_SPIRES);

    // 3. Central Floating Holographic Acoustic Energy Core + Dual Tilted Gyroscopic Orbital Rings
    const coreGeo = new THREE.SphereGeometry(0.92, 36, 24);
    const coreUniforms = {
      uTime: { value: 0 },
      uBass: { value: 0 },
      uVocal: { value: 0 },
      uAccent: { value: new THREE.Color('#e6c37a') },
    };
    const coreMat = new THREE.ShaderMaterial({
      vertexShader: CORE_VERT_SRC,
      fragmentShader: CORE_FRAG_SRC,
      uniforms: coreUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    coreMesh.position.y = 1.15;
    stageGroup.add(coreMesh);

    const gyroGeo1 = new THREE.TorusGeometry(1.42, 0.016, 12, 96);
    const gyroMat1 = new THREE.MeshBasicMaterial({
      color: 0xffdf9e,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const gyroRing1 = new THREE.Mesh(gyroGeo1, gyroMat1);
    gyroRing1.position.y = 1.15;
    gyroRing1.rotation.set(Math.PI * 0.36, 0.2, 0.3);
    stageGroup.add(gyroRing1);

    const gyroGeo2 = new THREE.TorusGeometry(1.76, 0.013, 10, 96);
    const gyroMat2 = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const gyroRing2 = new THREE.Mesh(gyroGeo2, gyroMat2);
    gyroRing2.position.y = 1.15;
    gyroRing2.rotation.set(-Math.PI * 0.32, -0.4, 0.55);
    stageGroup.add(gyroRing2);

    // 4. Dual Layered Live 3D Circular Harmonic Waveform Halos
    const wavePos = new Float32Array(WAVE_SEGMENTS * 3);
    const waveGeo = new THREE.BufferGeometry();
    waveGeo.setAttribute('position', new THREE.BufferAttribute(wavePos, 3));
    const waveMat = new THREE.LineBasicMaterial({
      color: 0xfff0cc,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const waveLoop = new THREE.LineLoop(waveGeo, waveMat);
    stageGroup.add(waveLoop);

    const waveOuterPos = new Float32Array(WAVE_SEGMENTS * 3);
    const waveOuterGeo = new THREE.BufferGeometry();
    waveOuterGeo.setAttribute('position', new THREE.BufferAttribute(waveOuterPos, 3));
    const waveOuterMat = new THREE.LineBasicMaterial({
      color: 0xe6c37a,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const waveOuterLoop = new THREE.LineLoop(waveOuterGeo, waveOuterMat);
    stageGroup.add(waveOuterLoop);

    // 5. Rising Soft Bokeh Acoustic Sparks
    const sparkPos = new Float32Array(SPARK_COUNT * 3);
    const sparkSizes = new Float32Array(SPARK_COUNT);
    const sparkMeta: Array<{ baseAngle: number; radius: number; speed: number; phase: number }> = [];
    for (let i = 0; i < SPARK_COUNT; i++) {
      const a = (i / SPARK_COUNT) * Math.PI * 2 + (i % 7) * 0.37;
      const r = 1.2 + ((i * 31) % 100) * 0.042;
      sparkMeta.push({ baseAngle: a, radius: r, speed: 0.32 + (i % 5) * 0.14, phase: (i * 0.173) % 1 });
      sparkPos[i * 3] = Math.cos(a) * r;
      sparkPos[i * 3 + 1] = ((i * 0.19) % 6.2);
      sparkPos[i * 3 + 2] = Math.sin(a) * r;
      sparkSizes[i] = 1.2 + (i % 4) * 0.55;
    }
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
    sparkGeo.setAttribute('aSize', new THREE.BufferAttribute(sparkSizes, 1));
    const sparkUniforms = {
      uPixelRatio: { value: 1 },
      uColor: { value: new THREE.Color('#ffdf9e') },
    };
    const sparkMat = new THREE.ShaderMaterial({
      vertexShader: SPARK_VERT_SRC,
      fragmentShader: SPARK_FRAG_SRC,
      uniforms: sparkUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sparkPoints = new THREE.Points(sparkGeo, sparkMat);
    stageGroup.add(sparkPoints);

    // 6. Luminous Cinema Lyric Plane Floating Above the Energy Core
    const lyricCanvas = document.createElement('canvas');
    lyricCanvas.width = 1280;
    lyricCanvas.height = 512;
    const lyricCtx = lyricCanvas.getContext('2d');
    const lyricTex = new THREE.CanvasTexture(lyricCanvas);
    lyricTex.minFilter = THREE.LinearFilter;
    lyricTex.magFilter = THREE.LinearFilter;
    lyricTex.colorSpace = THREE.SRGBColorSpace;

    const lyricGeo = new THREE.PlaneGeometry(10.6, 4.24);
    const lyricMat = new THREE.MeshBasicMaterial({
      map: lyricTex,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    const lyricMesh = new THREE.Mesh(lyricGeo, lyricMat);
    lyricMesh.position.set(0, 2.22, 0.8);
    lyricMesh.renderOrder = 20;
    scene.add(lyricMesh);

    const audioFilter = new AudioEnvelopeFilter();
    const dummy = new THREE.Object3D();
    const tmpColor = new THREE.Color();
    const accentColor = new THREE.Color('#e6c37a');
    const secondaryColor = new THREE.Color('#64d2ff');
    const peakColor = new THREE.Color('#ffffff');

    let contextLost = false;
    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
    };
    const onContextRestored = () => {
      contextLost = false;
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    let rafId = 0;
    let lastWallMs = performance.now();
    let lastSimSec = 0;
    let simSec = 0;
    let pulseWaveAccum = 0;
    let prevSubEnergy = 0;
    let prevMidEnergy = 0;
    let prevHighEnergy = 0;
    let beatPunch = 0;
    let snarePunch = 0;
    let peakFollower = 0.44;
    let seenLiveAudio = false;
    let lastW = 0;
    let lastH = 0;
    let lastDpr = 0;
    let smoothScrollIdx = 0;
    let lastLyricKey = '';
    let lastPausedSig = '';

    const renderFrame = (forcedSec?: number, exportFps = 60) => {
      if (!renderer || contextLost) return;
      const p = latestRef.current;
      const w = container.clientWidth || window.innerWidth || 1280;
      const h = container.clientHeight || window.innerHeight || 720;
      const st = usePlayerStore.getState();
      const dpr = resolveSmartDpr(
        p.qualityTier,
        w,
        window.devicePixelRatio || 1,
        p.surface,
        st.gpuInfo?.gpuClass,
        { viewportH: h, layerRole: 'stage_3d', androidHealth: st.androidHealth, drsScale: st.stageDrsScale }
      );
      if (w !== lastW || h !== lastH || dpr !== lastDpr) {
        lastW = w;
        lastH = h;
        lastDpr = dpr;
        renderer.setPixelRatio(dpr);
        renderer.setSize(w, h, false);
        applyPortraitSafeThreeCamera(camera, w, h, 1.18);
        sparkUniforms.uPixelRatio.value = dpr;
      }

      const isExport = p.surface === 'video_export' || forcedSec !== undefined;
      const isPlaying = isExport || p.clock.isPlaying();
      const tSec = forcedSec ?? p.clock.getTimeSec();
      let dt: number;
      if (isExport) {
        dt = lastSimSec > 0 ? Math.max(0.001, Math.min(0.05, Math.abs(tSec - lastSimSec) || 1 / exportFps)) : 1 / exportFps;
        simSec = tSec;
      } else {
        const nowMs = performance.now();
        dt = isPlaying ? Math.max(0.001, Math.min(0.05, (nowMs - lastWallMs) / 1000)) : 0;
        lastWallMs = nowMs;
        simSec += dt * Math.max(0.2, p.motion);
      }
      lastSimSec = tSec;

      // Sample real-time WebAudio 1024-bin FFT spectrum whenever playing live (deterministic fallback in video_export)
      const stState = usePlayerStore.getState();
      const rtAudio = !isExport && isPlaying ? stState.sampleAudioMetrics() : null;
      const fftBins = rtAudio && rtAudio.bins && rtAudio.bins.length >= 64 ? rtAudio.bins : null;
      let hasLiveFft = false;
      if (fftBins) {
        let probeSum = 0;
        const probeEnd = Math.min(fftBins.length, 200);
        for (let k = 1; k < probeEnd; k += 3) probeSum += fftBins[k];
        if (probeSum > 24) {
          seenLiveAudio = true;
          hasLiveFft = true;
        } else if (seenLiveAudio && stState.playing && p.surface !== 'workbench') {
          // Preserve real musical silence drops instead of snapping to synthetic beats during quiet breaks
          hasLiveFft = true;
        }
      }

      const env = audioFilter.update({
        dtSec: dt || 1 / 60,
        timeSec: tSec,
        bpm: p.bpm,
        chorusEnergy: p.chorusEnergy,
        fftBins: hasLiveFft ? fftBins : null,
        stems: p.sampleStemEnergies?.(),
        deterministicSynthetic: isExport,
        includeWaveform: true,
        waveformSize: 128,
      });

      const liveWave: Float32Array | null = isPlaying ? (env.waveLeft ?? null) : null;

      // Instantaneous spectral flux & volume-independent AGC peak follower so BOTH quiet ballads & loud EDM
      // punch sharply on beat even behind WebAudio's post-volume AnalyserNode (smoothingTimeConstant=0.72..0.78)
      const binScale = fftBins ? fftBins.length / 1024 : 1;
      if (hasLiveFft && fftBins && dt > 0) {
        const maxIdx = fftBins.length - 1;
        const subEnd = Math.max(2, Math.min(maxIdx, Math.round(10 * binScale)));
        let subSum = 0;
        for (let b = 1; b <= subEnd; b++) subSum += fftBins[b];
        const subNow = subSum / (subEnd * 255);

        const midStart = Math.max(2, Math.min(maxIdx, Math.round(18 * binScale)));
        const midEnd = Math.max(midStart + 1, Math.min(fftBins.length, Math.round(96 * binScale)));
        const midStep = Math.max(1, Math.round(2 * binScale));
        let midSum = 0;
        let midCount = 0;
        for (let b = midStart; b < midEnd; b += midStep) {
          midSum += fftBins[b];
          midCount++;
        }
        const midNow = midSum / (Math.max(1, midCount) * 255);

        const highStart = Math.max(midEnd, Math.min(maxIdx, Math.round(96 * binScale)));
        const highEnd = Math.max(highStart + 1, Math.min(fftBins.length, Math.round(260 * binScale)));
        const highStep = Math.max(1, Math.round(4 * binScale));
        let highSum = 0;
        let highCount = 0;
        for (let b = highStart; b < highEnd; b += highStep) {
          highSum += fftBins[b];
          highCount++;
        }
        const highNow = highSum / (Math.max(1, highCount) * 255);

        const peakEnd = Math.max(2, Math.min(fftBins.length, Math.round(320 * binScale)));
        const peakStep = Math.max(1, Math.round(2 * binScale));
        let framePeak = 0;
        for (let b = 1; b < peakEnd; b += peakStep) {
          const v = fftBins[b] / 255;
          if (v > framePeak) framePeak = v;
        }
        // Volume-independent AGC floor (0.12) keeps bars lively even at 15%-50% listening volume
        peakFollower = Math.max(0.12, Math.min(0.98, Math.max(framePeak, peakFollower * Math.exp(-dt * 0.72))));

        // Slow 300ms rolling baseline exposes true beat transients cleanly through analyser smoothing (0.78)
        const baseAlpha = 1 - Math.exp(-dt * 3.1);
        const kickRatio = Math.max(0, (subNow - prevSubEnergy) / Math.max(0.045, prevSubEnergy * 0.7 + peakFollower * 0.28));
        const midRatio = Math.max(0, (midNow - prevMidEnergy) / Math.max(0.04, prevMidEnergy * 0.7 + peakFollower * 0.28));
        const highRatio = Math.max(0, (highNow - prevHighEnergy) / Math.max(0.035, prevHighEnergy * 0.7 + peakFollower * 0.28));
        prevSubEnergy += (subNow - prevSubEnergy) * baseAlpha;
        prevMidEnergy += (midNow - prevMidEnergy) * baseAlpha;
        prevHighEnergy += (highNow - prevHighEnergy) * baseAlpha;

        beatPunch = Math.min(1.5, Math.max(beatPunch * Math.exp(-dt * 9.5), kickRatio * 2.15 + env.beatImpulse * 0.85));
        snarePunch = Math.min(
          1.4,
          Math.max(snarePunch * Math.exp(-dt * 11.2), highRatio * 2.2 + midRatio * 1.15 + env.snareImpulse * 0.78)
        );
      } else if (isExport || dt > 0) {
        beatPunch = env.beatImpulse;
        snarePunch = env.snareImpulse;
      }

      const accentHex = p.themeAccent || '#e6c37a';
      accentColor.set(accentHex);
      // Harmonious complementary cool-cyan/violet highlight for dual-ring spectral contrast
      const hsl = { h: 0, s: 0, l: 0 };
      accentColor.getHSL(hsl);
      secondaryColor.setHSL((hsl.h + 0.44) % 1, Math.min(0.85, hsl.s + 0.15), Math.min(0.72, Math.max(0.55, hsl.l)));

      floorUniforms.uTime.value = simSec;
      floorUniforms.uBass.value = isPlaying ? Math.min(1.4, env.bass + beatPunch * 0.55) : 0;
      floorUniforms.uChorus.value = isPlaying ? env.chorusEnergy : 0;
      floorUniforms.uAccent.value.copy(accentColor);
      if (dt > 0) {
        pulseWaveAccum += dt * (0.34 + beatPunch * 1.45 + env.bass * 0.52);
      }
      floorUniforms.uPulseWave.value = pulseWaveAccum;

      coreUniforms.uTime.value = simSec;
      coreUniforms.uBass.value = isPlaying ? Math.min(1.4, env.bass + beatPunch * 0.5) : 0;
      coreUniforms.uVocal.value = isPlaying ? Math.min(1.3, env.vocal + snarePunch * 0.35) : 0;
      coreUniforms.uAccent.value.copy(accentColor);
      const coreScale = 1 + (isPlaying ? env.subBass * 0.2 + beatPunch * 0.24 : 0);
      coreMesh.scale.setScalar(coreScale);

      gyroMat1.color.copy(accentColor).lerp(peakColor, 0.35);
      gyroMat2.color.copy(secondaryColor).lerp(peakColor, 0.45);
      gyroRing1.rotation.y = simSec * 0.55;
      gyroRing1.rotation.z = 0.3 + Math.sin(simSec * 0.4) * 0.25;
      gyroRing1.scale.setScalar(1 + (isPlaying ? env.mid * 0.12 + beatPunch * 0.14 : 0));
      gyroRing2.rotation.x = -Math.PI * 0.32 + Math.cos(simSec * 0.35) * 0.18;
      gyroRing2.rotation.y = -simSec * 0.42;
      gyroRing2.scale.setScalar(1 + (isPlaying ? env.high * 0.12 + snarePunch * 0.14 : 0));

      bladeUniforms.uGlow.value = (p.glowScale ?? 1.0) * (0.72 + (isPlaying ? beatPunch * 0.24 : 0));
      waveMat.color.copy(accentColor).lerp(peakColor, 0.35);
      waveOuterMat.color.copy(secondaryColor).lerp(accentColor, 0.5);
      sparkUniforms.uColor.value.copy(accentColor).lerp(peakColor, 0.25);

      const motionScale = p.motion < 0.25 ? 0.2 : Math.min(1.4, p.motion);
      // Gentle amphitheater sway keeps stereo bass/mid/treble mirror facing the viewer while still feeling 3D alive
      const spinAngle = Math.sin(simSec * 0.11 * motionScale) * 0.36;

      // Pass 1: Compute real-time per-band FFT target height + per-bar transient onset flux for all 160 blades
      const densityClamp = Math.max(0.55, Math.min(1.3, p.densityScale ?? 1));
      const barBaseAlpha = dt > 0 ? 1 - Math.exp(-dt * 3.6) : 0;
      const adaptiveFloor = 0.015 + peakFollower * 0.075;
      for (let i = 0; i < TOTAL_SPIRES; i++) {
        const meta = bladesMeta[i];
        let rawTargetH = 0.12;

        if (hasLiveFft && fftBins) {
          let maxBin = 0;
          let sumBin = 0;
          const bStart = Math.max(1, Math.min(fftBins.length - 1, Math.floor(meta.binStart * binScale)));
          const bEnd = Math.max(bStart + 1, Math.min(fftBins.length, Math.ceil(meta.binEnd * binScale)));
          const count = Math.max(1, bEnd - bStart);
          for (let b = bStart; b < bEnd; b++) {
            const val = fftBins[b];
            if (val > maxBin) maxBin = val;
            sumBin += val;
          }
          // Peak-weighted FFT sampling + per-bar onset velocity keeps height refined beneath the floating lyrics
          const bandRaw = (maxBin * 0.68 + (sumBin / count) * 0.32) / 255;
          const tilted = Math.max(0, bandRaw * meta.tiltGain - adaptiveFloor);
          const norm = Math.max(0, Math.min(1.32, tilted / Math.max(0.11, peakFollower * 0.88)));
          const barFlux = Math.max(0, norm - barBaseline[i]);
          if (dt > 0) {
            barBaseline[i] += (norm - barBaseline[i]) * barBaseAlpha;
          }

          const sustainBody = Math.pow(norm, 1.85) * (meta.ring === 0 ? 0.96 : 0.78);
          const transientSpike = Math.pow(Math.min(1.35, barFlux * 2.4), 1.18) * (meta.ring === 0 ? 0.92 : 0.76);

          const rhythmBoost =
            meta.ring === 0
              ? beatPunch * Math.exp(-meta.symU * 2.3) * 0.54 +
                snarePunch * Math.exp(-Math.pow((meta.symU - 0.62) * 3.1, 2)) * 0.36
              : snarePunch * Math.exp(-Math.pow((meta.symU - 0.45) * 2.8, 2)) * 0.4 +
                beatPunch * 0.2 * (0.35 + norm);

          rawTargetH = (0.1 + sustainBody + transientSpike + rhythmBoost) * densityClamp;
        } else {
          // Deterministic BPM-locked 5-band spectrum synthesis (used during offline video_export or silent preview)
          const u = meta.symU;
          const subZone = Math.exp(-Math.pow(u * 4.5, 2)) * (env.subBass * 1.15 + beatPunch * 0.95);
          const bassZone = Math.exp(-Math.pow((u - 0.22) * 4.2, 2)) * (env.bass * 1.1 + beatPunch * 0.65);
          const midZone = Math.exp(-Math.pow((u - 0.48) * 3.8, 2)) * (env.mid * 0.95 + env.vocal * 0.55);
          const vocalZone = Math.exp(-Math.pow((u - 0.7) * 4.0, 2)) * (env.vocal * 1.05 + snarePunch * 0.6);
          const highZone = Math.exp(-Math.pow((u - 0.92) * 4.5, 2)) * (env.high * 1.05 + snarePunch * 0.85);
          const wIdx = liveWave && liveWave.length > 0 ? Math.floor(u * (liveWave.length - 1)) : 0;
          const wavePunch = liveWave ? Math.abs(liveWave[wIdx] ?? 0) * 0.62 : 0;
          const detSpec = subZone + bassZone + midZone + vocalZone + highZone + wavePunch;
          rawTargetH = (0.11 + Math.pow(Math.min(1.5, detSpec), 1.28) * (meta.ring === 0 ? 1.05 : 0.86)) * densityClamp;
        }

        rawTargets[i] = rawTargetH;
      }

      // Pass 2: Light ring-local 3-tap contour blend + punchy asymmetric Fast-Attack / Gravity-Decay physics
      const attackK = dt > 0 ? 1 - Math.exp(-dt * 36) : 0;
      const decayK = dt > 0 ? 1 - Math.exp(-dt * 7.2) : 0;
      for (let i = 0; i < TOTAL_SPIRES; i++) {
        const meta = bladesMeta[i];
        const ringBase = meta.ring === 0 ? 0 : OUTER_RING_COUNT;
        const leftIdx = ringBase + ((meta.ringLocalIdx - 1 + meta.ringCount) % meta.ringCount);
        const rightIdx = ringBase + ((meta.ringLocalIdx + 1) % meta.ringCount);
        const targetH = rawTargets[i] * 0.74 + (rawTargets[leftIdx] + rawTargets[rightIdx]) * 0.13;

        if (isExport) {
          meta.smoothH = targetH;
        } else if (dt > 0) {
          const k = targetH > meta.smoothH ? attackK : decayK;
          meta.smoothH += (targetH - meta.smoothH) * k;
        }
        const hVal = Math.max(0.1, Math.min(1.95, meta.smoothH));

        // Upright glowing blade
        dummy.position.set(meta.x, 0, meta.z);
        dummy.rotation.set(0, -meta.angle, 0);
        dummy.scale.set(meta.ring === 0 ? 1.0 : 0.82, hVal, meta.ring === 0 ? 1.0 : 0.85);
        dummy.updateMatrix();
        bladesMesh.setMatrixAt(i, dummy.matrix);

        // Mirrored floor reflection blade (inverted downward cleanly under the glass stage floor!)
        dummy.position.set(meta.x, -0.02, meta.z);
        dummy.scale.set(meta.ring === 0 ? 1.0 : 0.82, -hVal * 0.52, meta.ring === 0 ? 1.0 : 0.85);
        dummy.updateMatrix();
        reflMesh.setMatrixAt(i, dummy.matrix);

        const energyNorm = Math.min(1, hVal / 1.85);
        tmpColor.copy(meta.ring === 0 ? accentColor : secondaryColor);
        tmpColor.lerp(accentColor, meta.ring === 0 ? 0 : 0.35);
        tmpColor.lerp(peakColor, Math.pow(energyNorm, 1.95) * 0.28);
        bladesMesh.setColorAt(i, tmpColor);
        reflMesh.setColorAt(i, tmpColor);
      }
      bladesMesh.instanceMatrix.needsUpdate = true;
      reflMesh.instanceMatrix.needsUpdate = true;
      if (bladesMesh.instanceColor) bladesMesh.instanceColor.needsUpdate = true;
      if (reflMesh.instanceColor) reflMesh.instanceColor.needsUpdate = true;

      // Update dual 3D circular harmonic waveform halos driven by live FFT & beat transients
      const wAttr = waveGeo.getAttribute('position') as THREE.BufferAttribute;
      const wOutAttr = waveOuterGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < WAVE_SEGMENTS; i++) {
        const u = i / WAVE_SEGMENTS;
        const ang = u * Math.PI * 2 + Math.PI * 0.5;
        const sym = u <= 0.5 ? u * 2 : (1 - u) * 2;
        const fftRipple =
          hasLiveFft && fftBins
            ? ((fftBins[Math.min(fftBins.length - 1, Math.max(1, Math.floor((2 + sym * 160) * binScale)))] / 255) - 0.18) * 1.15
            : 0;
        const wSample = liveWave && liveWave.length > 0 ? liveWave[Math.floor(u * (liveWave.length - 1))] ?? 0 : 0;
        const rIn = 3.58 + fftRipple * 0.42 + wSample * 0.3 + beatPunch * 0.14;
        const yIn = 0.82 + fftRipple * 0.45 + wSample * 0.28 + snarePunch * 0.12;
        wAttr.setXYZ(i, Math.cos(ang) * rIn, yIn, Math.sin(ang) * rIn);

        const rOut = 5.25 + beatPunch * 0.2 + Math.sin(ang * 4 + simSec * 2.2) * (0.08 + env.bass * 0.18);
        const yOut = 0.36 + Math.cos(ang * 5 + simSec * 1.9) * (0.09 + env.bass * 0.2) + fftRipple * 0.22;
        wOutAttr.setXYZ(i, Math.cos(ang) * rOut, yOut, Math.sin(ang) * rOut);
      }
      wAttr.needsUpdate = true;
      wOutAttr.needsUpdate = true;

      // Update rising bokeh embers
      const sAttr = sparkGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < SPARK_COUNT; i++) {
        const sm = sparkMeta[i];
        const life = (simSec * sm.speed * 0.24 + sm.phase) % 1;
        const ang = sm.baseAngle + simSec * 0.12;
        const r = sm.radius + Math.sin(simSec * 1.2 + i) * 0.24 + beatPunch * 0.14;
        sAttr.setXYZ(i, Math.cos(ang) * r, life * 7.2 - 0.1, Math.sin(ang) * r);
      }
      sAttr.needsUpdate = true;
      sparkPoints.visible = p.qualityTier !== 'eco';

      stageGroup.rotation.y = spinAngle;
      if (dt > 0) {
        // Keep the 3D camera rock-steady (decoupled from beatPunch) so floating lyrics never bob vertically
        camera.position.x = Math.sin(simSec * 0.16 * motionScale) * 0.85;
        camera.position.y = 3.65 + Math.cos(simSec * 0.2 * motionScale) * 0.24;
        camera.lookAt(0, 0.85, 0);
      }

      // 7. Crisp Floating Vocal-Synced Lyrics Above the Energy Sanctuary
      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const targetIdx = Math.max(0, sampled.activeIdx);
      if (isExport || dt <= 0 || Math.abs(targetIdx - smoothScrollIdx) > 6) {
        smoothScrollIdx = targetIdx;
      } else {
        smoothScrollIdx += (targetIdx - smoothScrollIdx) * (1 - Math.exp(-dt * 10));
      }

      const activeCharFloat = sampled.activeCharFloat;
      const charQ = Math.round(activeCharFloat * 8);
      const scrollQ = Math.round(smoothScrollIdx * 24);
      const fontId = usePlayerStore.getState().settings.visual.lyricFontFamily || 'system_sans';
      const customFonts = usePlayerStore.getState().settings.visual.customFonts;
      const lyricKey = `${p.showLyrics}|${sampled.activeIdx}|${sampled.activeText}|${charQ}|${scrollQ}|${accentHex}|${p.lightSurface}|${p.fontScale}|${fontId}|${getCustomFontRevision()}`;

      if (lyricCtx && lyricKey !== lastLyricKey) {
        lastLyricKey = lyricKey;
        const cw = lyricCanvas.width;
        const ch = lyricCanvas.height;
        lyricCtx.clearRect(0, 0, cw, ch);

        if (p.showLyrics) {
          const ink = getInkColors(p.lightSurface, p.palette, accentHex);
          const fontCss = resolveLyricFontCss(fontId, customFonts);
          const fontScale = p.fontScale ?? 1;
          const lines = sampled.lines;
          const activeLineIdx = sampled.activeIdx;
          const basePx = Math.round(56 * fontScale);
          const rowGap = Math.round(78 * fontScale);
          const centerY = ch * 0.48;

          lyricCtx.textBaseline = 'middle';
          for (let offset = -2; offset <= 2; offset++) {
            const idx = activeLineIdx + offset;
            const text =
              idx >= 0 && idx < lines.length
                ? lines[idx].text
                : offset === 0
                  ? sampled.activeText
                  : '';
            if (!text) continue;

            const deltaFromCenter = idx - smoothScrollIdx;
            const y = centerY + deltaFromCenter * rowGap;
            if (y < -60 || y > ch + 60) continue;

            const isHero = offset === 0;
            const distAbs = Math.abs(deltaFromCenter);
            const alpha = isHero ? 1.0 : Math.max(0.08, 0.52 - distAbs * 0.18);
            const px = isHero ? basePx : Math.round(basePx * Math.max(0.58, 0.72 - distAbs * 0.05));

            lyricCtx.save();
            lyricCtx.globalAlpha = alpha;
            lyricCtx.font = `${isHero ? 800 : 500} ${px}px ${fontCss}`;

            if (isHero) {
              const charStates = sampled.charStates;
              const chars = charStates.length > 0 ? charStates.map((cs) => cs.char) : Array.from(text);
              const measuredW = lyricCtx.measureText(chars.join('')).width;
              const fit = Math.min(1, (cw * 0.88) / Math.max(1, measuredW));
              lyricCtx.translate(cw * 0.5, y);
              lyricCtx.scale(fit, fit);
              let cursorX = -measuredW * 0.5;

              for (let c = 0; c < chars.length; c++) {
                const glyphW = lyricCtx.measureText(chars[c]).width;
                const cs = charStates[c];
                const isLit = Boolean(cs && (cs.isSung || cs.progress01 > 0.005));
                const isCur = Boolean(cs?.isActive);
                const popY = cs ? -cs.onsetPulse01 * 9 : 0;
                const popScale = isCur ? 1.11 : 1.0;

                lyricCtx.save();
                lyricCtx.translate(cursorX + glyphW * 0.5, popY);
                lyricCtx.scale(popScale, popScale);
                lyricCtx.textAlign = 'center';

                // Crisp luminous stroke halo (zero shadowBlur!)
                if (isCur || isLit) {
                  lyricCtx.strokeStyle = isCur ? accentHex : 'rgba(255, 245, 222, 0.25)';
                  lyricCtx.lineWidth = isCur ? 5 : 2.5;
                  lyricCtx.lineJoin = 'round';
                  lyricCtx.strokeText(chars[c], 0, 0);
                }
                lyricCtx.fillStyle = isCur ? '#ffffff' : isLit ? ink.primary : 'rgba(232, 236, 244, 0.36)';
                lyricCtx.fillText(chars[c], 0, 0);
                lyricCtx.restore();
                cursorX += glyphW;
              }
            } else {
              lyricCtx.textAlign = 'center';
              lyricCtx.fillStyle = ink.secondary;
              lyricCtx.fillText(text, cw * 0.5, y, cw * 0.84);
            }
            lyricCtx.restore();
          }
          lyricTex.needsUpdate = true;
        }
      }

      lyricMesh.visible = p.showLyrics;
      renderer.render(scene, camera);
    };

    const onExportFrame = (ev: Event) => {
      const detail = (ev as CustomEvent<{ clockMs?: number; fps?: number }>).detail;
      if (!detail || typeof detail.clockMs !== 'number') return;
      renderFrame(detail.clockMs / 1000, detail.fps ?? 60);
    };
    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);

    let lastPaintedMs = 0;
    const loop = (nowMs = performance.now()) => {
      const p = latestRef.current;
      if (p.active && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (typeof document !== 'undefined' && document.hidden) return;
        const playing = p.clock.isPlaying();
        if (!playing && lastPaintedMs > 0) {
          const stNow = usePlayerStore.getState();
          const sig = `${Math.round(p.clock.getTimeSec() * 10)}|${stNow.currentTrack?.trackId ?? ''}|${stNow.lyrics?.lines.length ?? 0}|${stNow.activeLyricIndex}|${p.themeAccent}|${p.fontScale}|${p.showLyrics}|${p.lightSurface}|${stNow.settings.visual.lyricFontFamily ?? 'system_sans'}|${getCustomFontRevision()}|${container.clientWidth}x${container.clientHeight}`;
          if (sig === lastPausedSig) {
            lastWallMs = nowMs;
            return;
          }
          lastPausedSig = sig;
        } else if (playing) {
          lastPausedSig = '';
          const minMs = p.qualityTier === 'eco' ? 33.3 : 16.7;
          if (shouldSkipThrottledFrame(nowMs, lastPaintedMs, minMs)) return;
        }
        lastPaintedMs = nowMs;
        renderFrame();
      }
    };

    renderFrame();
    if (latestRef.current.active && latestRef.current.surface !== 'video_export') {
      rafId = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
      renderer?.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer?.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      floorGeo.dispose();
      floorMat.dispose();
      bladeGeo.dispose();
      bladeMat.dispose();
      reflMat.dispose();
      coreGeo.dispose();
      coreMat.dispose();
      gyroGeo1.dispose();
      gyroMat1.dispose();
      gyroGeo2.dispose();
      gyroMat2.dispose();
      waveGeo.dispose();
      waveMat.dispose();
      waveOuterGeo.dispose();
      waveOuterMat.dispose();
      sparkGeo.dispose();
      sparkMat.dispose();
      lyricGeo.dispose();
      lyricMat.dispose();
      lyricTex.dispose();
      renderer?.dispose();
      if (renderer?.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [props.active, props.surface]);

  return (
    <div
      ref={containerRef}
      data-testid="lyric-layer-ferrofluid-pulse"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'hidden', pointerEvents: 'none' }}
    />
  );
};
