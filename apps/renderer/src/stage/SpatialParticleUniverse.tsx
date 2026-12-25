// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type {
  ParsedLyrics,
  QualityTier,
  SpatialInteractionMode,
  StageModeTuning,
  StageSurfaceKind,
  StageWeatherSignal,
  StartidePreset,
} from '@meloharbor/shared';
import {
  DEFAULT_STAGE_MODE_TUNING,
  STAGE_MODE_MANIFEST,
  computeEffectiveLyricMs,
  resolveLyricFontCss,
} from '@meloharbor/shared';
import { getCustomFontRevision } from '../utils/customFontLoader';
import { usePlayerStore } from '../stores/usePlayerStore';
import { beatClockPublisher, playbackClock, type PlaybackClock } from '../audio/playbackClock';
import { AudioEnvelopeFilter } from './core/audioEnvelopeFilter';
import { resolveSmartDpr, resolveTargetFrameIntervalMs, shouldSkipThrottledFrame } from './stagePerfGovernor';

export const PARTICLE_AUDIO_CALM_PROFILE = {
  bassGain: 0.88,
  midGain: 0.80,
  energyGain: 0.76,
  chorusGain: 0.24,
  beatGain: 0.24,
  bassAttack: 0.15,
  bassRelease: 0.072,
  energySmooth: 0.068,
  maxBass: 0.86,
  maxPulseBass: 0.088,
  flowBassBoost: 0.56,
} as const;

export { SPATIAL_PRESET_CATALOG } from './spatialPresetCatalog';

export interface SpatialParticleUniverseProps {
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
  surface?: StageSurfaceKind;
  clock?: PlaybackClock;
  chorusActive?: boolean;
  weatherSignal?: StageWeatherSignal | null;
  tuning?: StageModeTuning;
  overrideLyrics?: ParsedLyrics | null;
  overrideTrack?: { title: string; artist: string; album?: string } | null;
}

import {
  PARTICLE_VERT,
  PARTICLE_FRAG,
  BLACKHOLE_CORE_VERT,
  BLACKHOLE_CORE_FRAG,
  BLACKHOLE_DISK_FRAG,
  COVER_SILK_MESH_VERT,
  COVER_SILK_MESH_FRAG,
  COVER_RELIEF_VERT,
  COVER_RELIEF_FRAG,
  SOLAR_STAR_FRAG,
  LYRIC_DISSOLVE_VERT,
  LYRIC_DISSOLVE_FRAG,
  LYRIC_SLOT_KARAOKE_VERT,
  LYRIC_SLOT_KARAOKE_FRAG,
} from './spatial/shaders';
import {
  type LyricPlaneSlot,
  sampleLyricTextToParticles,
  renderAstrolabeDialCanvas,
  renderAstrolabeGearCanvas,
  renderAstrolabePointerCanvas,
  renderEditorialFrameCanvas,
  drawEditorialPvCanvas,
  renderFullBleedDiscCoverCanvas,
  renderAlbumSleeveCanvas,
  renderSpotlightBeamCanvas,
  drawLyricSlotCanvas,
} from './spatial/canvases';
import { isInstrumentalLyrics } from '../lyrics/instrumental';
import { computeLineTimingRev, evaluateCanonicalLine } from './core/lyricTokenEngine';

/**
 * Exact closed-form analytical step for a 2nd-order critically damped spring:
 * - Zero velocity discontinuity at t=0 (eliminates robotic snap/jerk!)
 * - Silky S-curve acceleration & feather-soft zero-overshoot landing
 * - 100% frame-rate independent (identical feel at 30Hz, 60Hz, 120Hz, 144Hz)
 */
function stepCriticallyDampedSpring(
  pos: number,
  vel: number,
  target: number,
  omega: number,
  dt: number
): [number, number] {
  const x = pos - target;
  const exp = Math.exp(-omega * dt);
  const c2 = vel + omega * x;
  const nextPos = target + (x + c2 * dt) * exp;
  const nextVel = (c2 - omega * (x + c2 * dt)) * exp;
  return [nextPos, nextVel];
}
import { computeFormationTargets, getThreeBodySunPos } from './spatial/formations';
import { createWorldSky } from './spatial/worldSky';
import { VoiceTracker, type Voice } from './modes/cinema/sceneAtmosphere';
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
  surface = 'main',
  clock = playbackClock,
  chorusActive = false,
  weatherSignal = null,
  tuning = DEFAULT_STAGE_MODE_TUNING,
  overrideLyrics = null,
  overrideTrack = null,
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
    surface,
    clock,
    chorusActive,
    weatherSignal,
    tuning,
    overrideLyrics,
    overrideTrack,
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
    surface,
    clock,
    chorusActive,
    weatherSignal,
    tuning,
    overrideLyrics,
    overrideTrack,
  };

  useEffect(() => {
    const container = hostRef.current;
    if (!container || !active) return;

    const isAndroidRuntime =
      typeof document !== 'undefined' && document.documentElement.dataset.auruneRuntime === 'android';

    const initW = container.clientWidth || window.innerWidth || 393;
    const initH = Math.max(1, container.clientHeight || window.innerHeight || 873);
    const computeStageDpr = (w = initW, h = initH) => {
      const raw = window.devicePixelRatio || 1;
      if (isAndroidRuntime) {
        const st = usePlayerStore.getState();
        return resolveSmartDpr(qualityTier, w, raw, propsRef.current.surface, st.gpuInfo?.gpuClass, {
          viewportH: h,
          layerRole: 'stage_3d',
          androidHealth: st.androidHealth,
          drsScale: st.stageDrsScale,
        });
      }
      if (qualityTier === 'ultra') return Math.min(raw, 1.75);
      if (qualityTier === 'balanced') return Math.min(raw, 1.25);
      return 1;
    };
    let currentDpr = computeStageDpr(initW, initH);
    // Mobile smart AA: when DPR >= 1.65 natural pixel density already kills stair-stepping without MSAA overhead;
    // when DPR < 1.65 (e.g., wide Android tablets) and not in eco, enable lightweight MSAA for clean 3D silhouettes.
    const enableAntialias = isAndroidRuntime
      ? currentDpr < 1.65 && qualityTier !== 'eco'
      : qualityTier !== 'eco';

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: enableAntialias,
        alpha: true,
        powerPreference: isAndroidRuntime || qualityTier === 'eco' ? 'low-power' : 'high-performance',
      });
    } catch {
      return;
    }

    const dpr = currentDpr;
    renderer.setPixelRatio(dpr);
    renderer.setSize(initW, initH);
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

    // The place this stage happens in, and the ear that tells it which letters are sounding
    const worldSky = createWorldSky(qualityTier !== 'eco' && !(isAndroidRuntime && qualityTier !== 'ultra'));
    scene.add(worldSky.mesh);
    lyricsGroup.add(worldSky.shade);
    disposables.push(worldSky);
    const voiceTracker = new VoiceTracker();
    const voicePoint = new THREE.Vector3();

    const sharedUniforms = {
      uTime: { value: 0 },
      uRhythmPhase: { value: 0 },
      uSwayAmp: { value: 0.85 },
      uOverlayDim: { value: propsRef.current.transparentBg ? 1 : 0 },
      uPixelRatio: { value: dpr },
      uBass: { value: 0 },
      uEnergy: { value: 0 },
      uBeat: { value: 0 },
      uBassDrive: { value: 0 },
      uFlux: { value: 0 },
      uCoverMode: { value: propsRef.current.preset === 'cover_particles' ? 1 : 0 },
      uShockOrigin: { value: new THREE.Vector3(0, 0, 0) },
      uShockRadius: { value: 100 },
      uShockStrength: { value: 0 },
      ...worldSky.voiceUniforms,
    };

    // 1. Quiet Distant Background Starfield (curated sparse anchor stars — never noisy clutter!)
    const bgCount = isAndroidRuntime
      ? (qualityTier === 'ultra' ? 180 : 100)
      : (qualityTier === 'ultra' ? 320 : qualityTier === 'balanced' ? 210 : 120);
    const bgPos = new Float32Array(bgCount * 3);
    const bgCol = new Float32Array(bgCount * 3);
    const bgSize = new Float32Array(bgCount);
    const bgPhase = new Float32Array(bgCount);
    for (let i = 0; i < bgCount; i++) {
      const r = 20 + Math.random() * 44;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      bgPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      bgPos[i * 3 + 1] = r * Math.cos(phi);
      bgPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta) - 9;
      const lum = 0.62 + Math.random() * 0.36;
      bgCol[i * 3] = lum;
      bgCol[i * 3 + 1] = lum * 0.96;
      bgCol[i * 3 + 2] = lum * 0.88;
      bgSize[i] = 0.095 + Math.pow(Math.random(), 1.8) * 0.16;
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

    // 2. Primary 3D Architectural Particle Cloud (curated breathable gallery density — right-sized for mobile GPUs!)
    const count = isAndroidRuntime
      ? (qualityTier === 'ultra' ? 1100 : qualityTier === 'balanced' ? 680 : 420)
      : (qualityTier === 'ultra' ? 2600 : qualityTier === 'balanced' ? 1750 : 950);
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
      // Rich optical hierarchy: vivid luminous particles clearly visible across every 3D formation!
      const isAnchorStar = i % 6 === 0;
      pSizes[i] = isAnchorStar
        ? 0.175 + Math.random() * 0.125
        : 0.092 + Math.pow(Math.random(), 1.65) * 0.088;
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

    // 2A. Dedicated HD 3D Waving Silk Album Cover + Shimmering Crest Micro-Particles (zero sandpaper holes!)
    const coverSide = isAndroidRuntime
      ? qualityTier === 'ultra'
        ? 320
        : qualityTier === 'balanced'
          ? 240
          : 180
      : qualityTier === 'ultra'
        ? 320
        : qualityTier === 'balanced'
          ? 224
          : 144;
    const coverCount = coverSide * coverSide;
    const coverWorldSize = 8.4;
    const coverBasePos = new Float32Array(coverCount * 3);
    const coverColors = new Float32Array(coverCount * 3);
    const coverLumas = new Float32Array(coverCount);
    const coverSeeds = new Float32Array(coverCount);

    const cellStep = coverWorldSize / Math.max(1, coverSide - 1);
    for (let i = 0; i < coverCount; i++) {
      const cx = i % coverSide;
      const cy = Math.floor(i / coverSide);
      const jx = (Math.random() - 0.5) * cellStep * 0.14;
      const jy = (Math.random() - 0.5) * cellStep * 0.14;
      const jz = (Math.random() - 0.5) * 0.03;
      coverBasePos[i * 3] = (cx / Math.max(1, coverSide - 1) - 0.5) * coverWorldSize + jx;
      coverBasePos[i * 3 + 1] = -(cy / Math.max(1, coverSide - 1) - 0.5) * coverWorldSize + jy;
      coverBasePos[i * 3 + 2] = jz;
      coverColors[i * 3] = 0.9;
      coverColors[i * 3 + 1] = 0.76;
      coverColors[i * 3 + 2] = 0.48;
      coverLumas[i] = 0.4;
      coverSeeds[i] = Math.random();
    }

    const coverSilkCanvas = document.createElement('canvas');
    coverSilkCanvas.width = 1024;
    coverSilkCanvas.height = 1024;
    const coverSilkTexture = new THREE.CanvasTexture(coverSilkCanvas);
    coverSilkTexture.colorSpace = THREE.SRGBColorSpace;
    coverSilkTexture.minFilter = THREE.LinearFilter;
    coverSilkTexture.magFilter = THREE.LinearFilter;
    coverSilkTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy?.() || 1);

    const coverReliefUniforms = {
      uTime: sharedUniforms.uTime,
      uMotion: { value: propsRef.current.motion },
      uBass: sharedUniforms.uBass,
      uMid: { value: 0 },
      uBeat: sharedUniforms.uBeat,
      uFlux: sharedUniforms.uFlux,
      uPixelRatio: sharedUniforms.uPixelRatio,
      uViewportHeight: { value: container.clientHeight || window.innerHeight },
      uCellWorld: { value: coverWorldSize / Math.max(1, coverSide - 1) },
      uHalfSize: { value: coverWorldSize * 0.5 },
      uVinylFade: { value: 0 },
      uShockOrigin: sharedUniforms.uShockOrigin,
      uShockRadius: sharedUniforms.uShockRadius,
      uShockStrength: sharedUniforms.uShockStrength,
      uCoverTex: { value: coverSilkTexture },
      uHasCover: { value: 0 },
    };

    const coverSilkGeo = new THREE.PlaneGeometry(coverWorldSize, coverWorldSize, 80, 80);
    const coverSilkMat = new THREE.ShaderMaterial({
      vertexShader: COVER_SILK_MESH_VERT,
      fragmentShader: COVER_SILK_MESH_FRAG,
      uniforms: coverReliefUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const coverSilkMesh = new THREE.Mesh(coverSilkGeo, coverSilkMat);
    coverSilkMesh.renderOrder = 1;
    coverSilkMesh.visible = propsRef.current.preset === 'cover_particles';
    particleGroup.add(coverSilkMesh);
    disposables.push(coverSilkTexture, coverSilkGeo, coverSilkMat);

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
      blending: THREE.AdditiveBlending,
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
      uBeat: sharedUniforms.uBeat,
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
          uBeat: sharedUniforms.uBeat,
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
      charIdxArr: Float32Array;
      charCount: number;
      /** Half the width of the sampled verse in world units */
      halfW: number;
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
      const charIdxArr = new Float32Array(dissolveMaxPts);
      const dGeo = new THREE.BufferGeometry();
      dGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      dGeo.setAttribute('aScatter', new THREE.BufferAttribute(scatterArr, 3));
      dGeo.setAttribute('aSeed', new THREE.BufferAttribute(seedArr, 1));
      dGeo.setAttribute('aGlyphUv', new THREE.BufferAttribute(glyphUvArr, 2));
      dGeo.setAttribute('aColor', new THREE.BufferAttribute(colArr, 3));
      dGeo.setAttribute('aCharIndex', new THREE.BufferAttribute(charIdxArr, 1));
      const dMat = new THREE.ShaderMaterial({
        vertexShader: LYRIC_DISSOLVE_VERT,
        fragmentShader: LYRIC_DISSOLVE_FRAG,
        uniforms: {
          uTime: sharedUniforms.uTime,
          uBass: sharedUniforms.uBass,
          uBeat: sharedUniforms.uBeat,
          uMid: { value: 0 },
          uProgress: { value: 0 },
          uDissolveStyle: { value: 0 },
          uEnterStyle: { value: 0 },
          uPixelRatio: sharedUniforms.uPixelRatio,
          uViewportHeight: { value: container.clientHeight || window.innerHeight },
          uXShift: { value: 0 },
          uActiveCharFloat: { value: 999 },
          uCharCount: { value: 0 },
          uCharState: { value: Array.from({ length: 64 }, () => new THREE.Vector2(1, 0)) },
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
        charIdxArr,
        charCount: 0,
        halfW: 0,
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
    const planeGeo = new THREE.PlaneGeometry(10.6, 2.12);
    disposables.push(planeGeo);

    // Invisible hit zone hugging the 3D lyrics (moves with lyricsGroup so panned lyrics stay grabbable!)
    const lyricZoneGeo = new THREE.PlaneGeometry(10.0, 5.4);
    const lyricZoneMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      colorWrite: false,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    const lyricHitZone = new THREE.Mesh(lyricZoneGeo, lyricZoneMat);
    lyricHitZone.position.set(0, 0, 0.35);
    lyricsGroup.add(lyricHitZone);
    disposables.push(lyricZoneGeo, lyricZoneMat);

    const lyricSlots: LyricPlaneSlot[] = [];
    for (let i = 0; i < SLOT_COUNT; i++) {
      const canvas = document.createElement('canvas');
      canvas.width = 1920;
      canvas.height = 384;
      const ctx = canvas.getContext('2d')!;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.generateMipmaps = true;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.anisotropy = Math.min(8, maxAniso);

      const material = new THREE.ShaderMaterial({
        vertexShader: LYRIC_SLOT_KARAOKE_VERT,
        fragmentShader: LYRIC_SLOT_KARAOKE_FRAG,
        uniforms: {
          uMap: { value: texture },
          uColor: { value: new THREE.Color(1, 1, 1) },
          uOpacity: { value: 0 },
          uSingActive: { value: 0 },
          uRow1SplitUv: { value: 1 },
          uRow2SplitUv: { value: 1 },
          uRow1Band: { value: new THREE.Vector2(0, 1) },
          uRow2Band: { value: new THREE.Vector2(0, 0) },
          uAccentColor: { value: new THREE.Color(propsRef.current.themeAccent || '#e6c37a') },
          uOnsetPulse: { value: 0 },
        },
        transparent: true,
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
        springPos: 0,
        springVel: 0,
        springReady: false,
      });
    }

    // Dedicated GPU-smooth luminous underline beam beneath the active spotlight lyric
    const beamCanvas = document.createElement('canvas');
    beamCanvas.width = 512;
    beamCanvas.height = 32;
    renderSpotlightBeamCanvas(beamCanvas, propsRef.current.themeAccent || '#e6c37a');
    const beamTex = new THREE.CanvasTexture(beamCanvas);
    beamTex.colorSpace = THREE.SRGBColorSpace;
    const beamGeo = new THREE.PlaneGeometry(3.4, 0.22);
    const beamMat = new THREE.MeshBasicMaterial({
      map: beamTex,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const spotlightBeamMesh = new THREE.Mesh(beamGeo, beamMat);
    spotlightBeamMesh.renderOrder = 21;
    spotlightBeamMesh.visible = false;
    lyricsGroup.add(spotlightBeamMesh);
    disposables.push(beamTex, beamGeo, beamMat);

    // 4. LARGE RIGHT-SIDE 3D ALBUM COVER SLEEVE + HALF-PEEK SPINNING VINYL (outer 1/3 black grooves + inner 2/3 rotating cover!)
    vinylGroup.visible = false;

    const sleeveCanvas = document.createElement('canvas');
    sleeveCanvas.width = 768;
    sleeveCanvas.height = 768;
    const sleeveTexture = new THREE.CanvasTexture(sleeveCanvas);
    sleeveTexture.colorSpace = THREE.SRGBColorSpace;
    sleeveTexture.anisotropy = Math.min(8, maxAniso);
    renderAlbumSleeveCanvas(sleeveCanvas, 'Aurune', '3D Spatial', propsRef.current.themeAccent);
    sleeveTexture.needsUpdate = true;

    const discCoverCanvas = document.createElement('canvas');
    discCoverCanvas.width = 512;
    discCoverCanvas.height = 512;
    const discCoverTexture = new THREE.CanvasTexture(discCoverCanvas);
    discCoverTexture.colorSpace = THREE.SRGBColorSpace;
    discCoverTexture.anisotropy = Math.min(8, maxAniso);
    renderFullBleedDiscCoverCanvas(discCoverCanvas, 'Aurune', '3D Spatial', propsRef.current.themeAccent);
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
      lTargetX: 0,
      lTargetY: 0,
      lCurX: 0,
      lCurY: 0,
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

    const syncTransformAttrs = () => {
      container.dataset.lyricPanX = state.lTargetX.toFixed(3);
      container.dataset.lyricPanY = state.lTargetY.toFixed(3);
      container.dataset.particleYaw = state.pTargetYaw.toFixed(3);
      container.dataset.particlePitch = state.pTargetPitch.toFixed(3);
    };
    syncTransformAttrs();

    const isInteractiveUiTarget = (el: EventTarget | null): boolean => {
      if (!(el instanceof Element)) return false;
      if (propsRef.current.surface !== 'main' && !container.contains(el)) return true;
      return Boolean(
        el.closest(
          'button, input, select, textarea, a, [data-testid="scene-panel"], [data-testid="me-panel"], [data-testid="queue-drawer"], [data-testid="ai-copilot-drawer"], [data-testid="command-bar"], [data-testid="player-bar"], [data-testid="library-page"], [data-testid="stage-song-directory"], [data-testid="song-notes-modal"], [data-testid="harbor-wrapped-modal"], [data-testid="batch-enrich-modal"], [data-testid="lyric-poster-modal"], [data-stage-ui="true"], header'
        )
      );
    };

    const hitTestLyrics = (): boolean => {
      if (!propsRef.current.showLyricsIn3D || !lyricsGroup.visible) return false;
      lyricsGroup.updateMatrixWorld(true);
      raycaster.setFromCamera(pointerNdc, camera);
      if (raycaster.intersectObject(lyricHitZone, false).length > 0) return true;
      if (
        editorialGroup.visible &&
        editorialMainMesh.visible &&
        raycaster.intersectObject(editorialMainMesh, false).length > 0
      ) {
        return true;
      }
      const visibleSlotMeshes: THREE.Object3D[] = [];
      for (let i = 0; i < SLOT_COUNT; i++) {
        const slot = lyricSlots[i];
        if (slot.mesh.visible && (slot.material.uniforms.uOpacity.value as number) > 0.1) {
          visibleSlotMeshes.push(slot.mesh);
        }
      }
      if (visibleSlotMeshes.length > 0 && raycaster.intersectObjects(visibleSlotMeshes, false).length > 0) {
        if (vinylGroup.visible) {
          vinylGroup.updateMatrixWorld(true);
          if (raycaster.intersectObjects([sleeveMesh, discBodyMesh, centerLabel], false).length > 0) {
            return false;
          }
        }
        return true;
      }
      return false;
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
      state.lTargetX = 0;
      state.lTargetY = 0;
      state.lTargetYaw = 0;
      state.lTargetPitch = 0;
      state.lTargetZ = 0;
      syncTransformAttrs();
    };

    const updateNdc = (clientX: number, clientY: number) => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, rect.width || window.innerWidth);
      const h = Math.max(1, rect.height || window.innerHeight);
      pointerNdc.set(((clientX - rect.left) / w) * 2 - 1, -((clientY - rect.top) / h) * 2 + 1);
    };

    let pointerDirty = false;
    const onPointerMove = (e: PointerEvent) => {
      updateNdc(e.clientX, e.clientY);
      state.pointerInside = true;
      pointerDirty = true;

      // ZERO hover perturbation! Only responds while mouse button is explicitly pressed & dragged!
      if (state.pointerDownActive) {
        if (!state.dragMoved && Math.hypot(e.clientX - state.downX, e.clientY - state.downY) > 4) {
          state.dragMoved = true;
          state.lastX = state.downX;
          state.lastY = state.downY;
        }
        if (state.draggingTarget && state.dragMoved) {
          const dx = e.clientX - state.lastX;
          const dy = e.clientY - state.lastY;
          if (state.draggingTarget === 'particles' || state.draggingTarget === 'both') {
            state.pTargetYaw = Math.max(-2.2, Math.min(2.2, state.pTargetYaw + dx * 0.0052));
            state.pTargetPitch = Math.max(-1.05, Math.min(1.05, state.pTargetPitch + dy * 0.0044));
            window.dispatchEvent(
              new CustomEvent('meloharbor:stageViewAngle', {
                detail: { yawRad: state.pTargetYaw, pitchRad: state.pTargetPitch },
              })
            );
          }
          if (state.draggingTarget === 'lyrics') {
            // Split Mode: exact 1:1 screen-to-world panning of the 3D lyrics plane!
            const viewH = Math.max(1, container.clientHeight || window.innerHeight);
            const dist = Math.max(2.0, camera.position.z - (state.lCurZ + 0.65));
            const visibleH = 2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
            const unitsPerPx = visibleH / viewH;
            const visibleW = visibleH * camera.aspect;
            const maxPanX = Math.max(4.8, visibleW * 0.48);
            const maxPanY = Math.max(3.4, visibleH * 0.44);
            state.lTargetX = Math.max(-maxPanX, Math.min(maxPanX, state.lTargetX + dx * unitsPerPx));
            state.lTargetY = Math.max(-maxPanY, Math.min(maxPanY, state.lTargetY - dy * unitsPerPx));
          } else if (state.draggingTarget === 'both') {
            state.lTargetYaw = Math.max(-0.95, Math.min(0.95, state.lTargetYaw + dx * 0.0042));
            state.lTargetPitch = Math.max(-0.55, Math.min(0.55, state.lTargetPitch + dy * 0.0036));
          }
          state.lastX = e.clientX;
          state.lastY = e.clientY;
        }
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
        // Split Mode: drag on 3D lyrics -> smoothly pans lyrics in X/Y; drag blank space -> rotates 3D particles!
        state.draggingTarget = hitTestLyrics() ? 'lyrics' : 'particles';
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!state.pointerDownActive) return;
      const wasClick = !state.dragMoved;
      state.pointerDownActive = false;
      state.draggingTarget = null;
      syncTransformAttrs();

      if (wasClick && !isInteractiveUiTarget(e.target)) {
        updateNdc(e.clientX, e.clientY);
        raycaster.setFromCamera(pointerNdc, camera);
        // Click triggers a refined spatial particle shockwave only (click-lyric-to-seek intentionally disabled!)
        if (raycaster.ray.intersectPlane(pointerPlane, pointerWorld)) {
          triggerShockwave(pointerWorld);
        }
      }
    };

    let pointerInteractionRev = 0;
    const onDoubleClick = (e: MouseEvent) => {
      if (isInteractiveUiTarget(e.target)) return;
      pointerInteractionRev += 1;
      reset3dView();
    };

    const onWheel = (e: WheelEvent) => {
      if (isInteractiveUiTarget(e.target) || !propsRef.current.showLyricsIn3D) return;
      pointerInteractionRev += 1;
      updateNdc(e.clientX, e.clientY);
      const mode = propsRef.current.interactionMode;
      const delta = -e.deltaY * 0.0042;
      if (mode === 'split') {
        if (hitTestLyrics()) {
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

    const onResetEvent = () => {
      pointerInteractionRev += 1;
      reset3dView();
    };
    const onWallpaperMouse = (ev: Event) => {
      const detail = (ev as CustomEvent<{ type?: 'move' | 'click'; normX?: number; normY?: number }>).detail;
      if (!detail || typeof detail.normX !== 'number' || typeof detail.normY !== 'number') return;
      const nx = Math.max(0, Math.min(1, detail.normX));
      const ny = Math.max(0, Math.min(1, detail.normY));
      pointerNdc.set(nx * 2 - 1, -(ny * 2 - 1));
      state.pointerInside = true;
      if (detail.type === 'move') {
        // Gentle parallax gaze toward cursor on bare desktop (never aggressive)
        state.pTargetYaw = (nx - 0.5) * 0.24;
        state.pTargetPitch = (ny - 0.5) * 0.14;
      } else if (detail.type === 'click') {
        raycaster.setFromCamera(pointerNdc, camera);
        if (raycaster.ray.intersectPlane(pointerPlane, pointerWorld)) {
          triggerShockwave(pointerWorld);
        }
      }
    };
    const onPointerLeave = () => {
      state.pointerInside = false;
      pointerDirty = false;
      state.hoveringLyricZone = false;
      state.pointerDownActive = false;
      state.draggingTarget = null;
      syncTransformAttrs();
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('dblclick', onDoubleClick);
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('blur', onPointerLeave);
    window.addEventListener('meloharbor:reset3dView', onResetEvent);
    window.addEventListener('meloharbor:wallpaperMouse', onWallpaperMouse);

    const onResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = Math.max(1, container.clientHeight || window.innerHeight);
      const nextDpr = computeStageDpr(w, h);
      currentDpr = nextDpr;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(nextDpr);
      renderer.setSize(w, h);
      sharedUniforms.uPixelRatio.value = nextDpr;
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

        // Paint crisp native 1024x1024 square-cropped album artwork directly into the 3D waving silk texture!
        const silkCtx = coverSilkCanvas.getContext('2d');
        if (silkCtx) {
          silkCtx.clearRect(0, 0, 1024, 1024);
          silkCtx.drawImage(source, sx, sy, minSide, minSide, 0, 0, 1024, 1024);
          coverSilkTexture.needsUpdate = true;
          coverReliefUniforms.uHasCover.value = 1;
        }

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
    let colorLerpActive = false;
    let prevActiveLineIdx = -999;
    let prevTrackIdForLyrics = '';
    let orbitActivePos = 0;
    let orbitActiveVel = 0;
    let orbitInitialized = false;
    let beamAccentRendered = propsRef.current.themeAccent || '#e6c37a';
    let lineShiftProgress = 1;
    let lineShiftDir = 1;
    let chorusEnergy = 0;
    let smoothBass = 0;
    let smoothMid = 0;
    let smoothEnergy = 0;
    let smoothBeat = 0;
    let smoothBassDrive = 0;
    let smoothFlux = 0;
    let lastAutoBeatShockSec = -10;
    let lastRhythmTrackId = '';
    const rhythmFilter = new AudioEnvelopeFilter({
      attackTauSec: 0.014,
      decayTauSec: 0.165,
      impulseDecayTauSec: 0.135,
      transientCooldownSec: 0.12,
    });
    let liveEmotionArousal = 0.42;
    let flowPhase = 0;
    let rhythmPhase = 0;
    let verdictPaceCur = 1.0;
    let verdictPulseCur = 1.0;
    let verdictSwayCur = 0.85;
    let rafId = 0;
    let lastRender = 0;
    let simTimeSec = 0;
    // Unlock native 120Hz ProMotion / 144Hz VSync cadence for balanced & ultra tiers (zero skipped frames on MacBook Pro!)
    const minFrameMs = qualityTier === 'eco' ? 31.5 : 0;

    const renderFrame = (t: number, dt: number) => {
      const {
        preset: wantPreset,
        showLyricsIn3D: wantLyrics,
        particlesEnabled: showBgParticles,
        transparentBg: isTransBg,
        motion: rawMot,
        coverImageUrl: curCover,
        themeAccent: curAccent,
        clock: activeClock,
        chorusActive: chorusFlag,
        weatherSignal: weatherSig,
        tuning: modeTuning,
        overrideLyrics: customLyrics,
        overrideTrack: customTrack,
      } = propsRef.current;

      // E2: Smooth chorus energy ignition (0..1) + E3 speed/intensity tuning
      const targetChorus = chorusFlag ? 1 : 0;
      chorusEnergy += (targetChorus - chorusEnergy) * Math.min(1, dt * 3.2);
      const speedScale = modeTuning?.speed ?? 1;
      const intensityScale = modeTuning?.intensity ?? 1;
      const glowScale = modeTuning?.glow ?? 1;
      const fontScale = modeTuning?.fontScale ?? 1;
      const weatherSpeedBoost = weatherSig?.weatherKind === 'storm' ? 1.2 : weatherSig?.weatherKind === 'snow' ? 0.85 : 1.0;
      const mot = rawMot * speedScale * weatherSpeedBoost * (1 + chorusEnergy * 0.34);

      renderer.setClearColor(0x000000, isTransBg ? 0 : 1);
      bgPoints.visible = !isTransBg;
      blackholeUniforms.uTransparentBg.value = isTransBg ? 1 : 0;
      if (isTransBg) {
        if (scene.fog) scene.fog = null;
      } else if (!scene.fog) {
        scene.fog = new THREE.FogExp2(0x000000, 0.018);
      }

      const storeState = usePlayerStore.getState();
      const curTitle = customTrack?.title || storeState.currentTrack?.title || 'Aurune';
      const curArtist = customTrack?.artist || storeState.currentTrack?.artist || '3D Spatial';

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
          colorLerpActive = true;
          if (accentChanged) {
            // Immediate visual response when user changes theme accent (full snap in still mode, 65% instant jump + silky settle otherwise)
            const snapFactor = qualityTier === 'still' ? 1.0 : 0.65;
            for (let ci = 0; ci < count * 3; ci++) {
              curCol[ci] += (targetCol[ci] - curCol[ci]) * snapFactor;
            }
            (mainGeo.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
            if (qualityTier === 'still') colorLerpActive = false;
          }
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
      const isOrbitRing = activePreset === 'orbit_ring';
      const renderBgField = Boolean(showBgParticles) && !isLyricDissolve;

      bgPoints.visible = !isTransBg && renderBgField;
      blackholeCoreGroup.visible = renderBgField && isBlackhole;
      threeBodyGroup.visible = renderBgField && isThreeBody;
      coverSilkMesh.visible = renderBgField && isCoverRelief;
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

      const rawAudio = sampleAudioMetrics();
      const beatFx = beatClockPublisher.sample(activeClock);
      const curTrackIdForRhythm = storeState.currentTrack?.trackId ?? '';
      if (curTrackIdForRhythm !== lastRhythmTrackId) {
        lastRhythmTrackId = curTrackIdForRhythm;
        rhythmFilter.reset();
        lastAutoBeatShockSec = -10;
      }
      const verdict = storeState.currentRhythmVerdict;
      const acousticEnergy = verdict?.energyUsed ?? storeState.currentAcoustic?.energy ?? 0.45;
      const rhythmAdaptiveOn = storeState.settings.visual.rhythmEmotionMotionEnabled !== false;
      const targetVerdictPace = rhythmAdaptiveOn && verdict ? verdict.motionScale : 1.0;
      const targetVerdictPulse = rhythmAdaptiveOn && verdict ? verdict.pulseScale : 1.0;
      const targetVerdictSway = rhythmAdaptiveOn && verdict ? verdict.swayScale : 0.85;
      const verdictLerp = Math.min(1, dt * 1.4);
      verdictPaceCur += (targetVerdictPace - verdictPaceCur) * verdictLerp;
      verdictPulseCur += (targetVerdictPulse - verdictPulseCur) * verdictLerp;
      verdictSwayCur += (targetVerdictSway - verdictSwayCur) * verdictLerp;

      const resolvedBpm = verdict?.bpmUsed ?? storeState.currentBeatGrid?.bpm ?? storeState.currentAcoustic?.bpm ?? 96;
      const tempoHz = rhythmAdaptiveOn ? Math.max(0.9, Math.min(2.8, resolvedBpm / 60)) : 1.4;
      const acousticTempoMul = rhythmAdaptiveOn
        ? Math.max(0.68, Math.min(1.42, resolvedBpm / 98))
        : 1.0;
      const playingFactor = storeState.playing ? 1.0 : 0.22;
      const calm = PARTICLE_AUDIO_CALM_PROFILE;

      // Adaptive spectral-flux + TrackBeatGrid transient detector (removes flat DC plateau so beats visibly breathe!)
      const rhythmFrame =
        storeState.playing && dt > 0
          ? rhythmFilter.update({
              timeSec: t,
              dtSec: dt,
              bpm: resolvedBpm,
              chorusEnergy,
              fftBins: rawAudio.bins,
              sampleRate: rawAudio.sampleRate,
              fftSize: rawAudio.fftSize,
              beatClock: beatFx,
            })
          : null;
      const liveBeatRaw = rhythmFrame ? rhythmFrame.beatImpulse : 0;
      const liveBassDriveRaw = rhythmFrame ? (rhythmFrame.bassFlux ?? 0) : 0;
      const liveFluxRaw = rhythmFrame
        ? Math.max(rhythmFrame.snareImpulse, (rhythmFrame.energyFlux ?? 0) * 0.72)
        : 0;

      // Smooth real-time musical phrase arousal (~1.6s musical EMA) layered cleanly over the pre-play rhythm & emotion verdict!
      const instantArousal = Math.min(
        1,
        rawAudio.energy * 0.56 +
          rawAudio.bass * 0.32 +
          Math.max(beatFx.beatPulse, liveBeatRaw) * 0.34 +
          Math.max(beatFx.drumPulse, liveFluxRaw) * 0.22 +
          chorusEnergy * 0.28
      );
      const targetArousal = storeState.playing ? instantArousal : 0.15;
      liveEmotionArousal += (targetArousal - liveEmotionArousal) * Math.min(1, dt * 1.15);
      const liveEmotionPaceMul = rhythmAdaptiveOn
        ? (0.76 + liveEmotionArousal * 0.52) * verdictPaceCur
        : 1.0;
      const liveEmotionPulseMul = rhythmAdaptiveOn
        ? (0.78 + liveEmotionArousal * 0.46) * verdictPulseCur
        : 1.0;

      // Silky elastic groove envelopes driven to GPU shaders (musical swell + exhale — never jerky or dizzying!)
      // Android mobile uses slightly silkier attack/release time constants to keep 3D particle motion plush & jitter-free.
      const beatTarget = Math.min(0.95, liveBeatRaw * intensityScale * Math.max(0.75, liveEmotionPulseMul));
      const bassDriveTarget = Math.min(0.95, liveBassDriveRaw * intensityScale * Math.max(0.75, liveEmotionPulseMul));
      const fluxTarget = Math.min(0.95, liveFluxRaw * intensityScale * Math.max(0.75, liveEmotionPulseMul));
      const beatAtkTau = isAndroidRuntime ? 0.085 : 0.048;
      const beatRelTau = isAndroidRuntime ? 0.28 : 0.24;
      const driveAtkTau = isAndroidRuntime ? 0.095 : 0.055;
      const driveRelTau = isAndroidRuntime ? 0.30 : 0.26;
      const fluxAtkTau = isAndroidRuntime ? 0.085 : 0.050;
      const fluxRelTau = isAndroidRuntime ? 0.26 : 0.22;
      const beatAlpha = beatTarget > smoothBeat ? 1 - Math.exp(-dt / beatAtkTau) : 1 - Math.exp(-dt / beatRelTau);
      const driveAlpha = bassDriveTarget > smoothBassDrive ? 1 - Math.exp(-dt / driveAtkTau) : 1 - Math.exp(-dt / driveRelTau);
      const fluxAlpha = fluxTarget > smoothFlux ? 1 - Math.exp(-dt / fluxAtkTau) : 1 - Math.exp(-dt / fluxRelTau);
      smoothBeat += (beatTarget - smoothBeat) * beatAlpha;
      smoothBassDrive += (bassDriveTarget - smoothBassDrive) * driveAlpha;
      smoothFlux += (fluxTarget - smoothFlux) * fluxAlpha;

      // Gentle, musical breathing envelope modulated by pre-play rhythm verdict + live spectral-flux beat pulses
      const chorusLift = chorusEnergy * calm.chorusGain * intensityScale * liveEmotionPulseMul;
      const beatLift =
        (Math.max(beatFx.beatPulse, liveBeatRaw) * calm.beatGain +
          beatFx.downbeatPulse * 0.06 +
          Math.max(beatFx.drumPulse, liveFluxRaw) * 0.05) *
        intensityScale *
        liveEmotionPulseMul;
      const effectiveRawBass = rhythmFrame ? Math.max(rawAudio.bass, rhythmFrame.subBass * 0.85) : rawAudio.bass;
      const effectiveRawMid = rhythmFrame ? Math.max(rawAudio.mid, rhythmFrame.mid) : rawAudio.mid;
      const effectiveRawEnergy = rhythmFrame
        ? Math.max(rawAudio.energy, rhythmFrame.bass * 0.45 + rhythmFrame.mid * 0.35 + rhythmFrame.high * 0.2)
        : rawAudio.energy;
      const targetBass = Math.min(
        calm.maxBass * 1.12,
        effectiveRawBass * calm.bassGain * intensityScale * liveEmotionPulseMul + chorusLift + beatLift
      );
      const targetMid = Math.min(
        calm.maxBass * 1.10,
        effectiveRawMid * calm.midGain * intensityScale * liveEmotionPulseMul + chorusLift * 0.42 + liveFluxRaw * 0.10
      );
      const targetEnergy = Math.min(
        0.82,
        (effectiveRawEnergy * calm.energyGain + acousticEnergy * 0.14 * playingFactor) * intensityScale * liveEmotionPulseMul +
          chorusLift * 0.38 +
          beatLift * 0.28
      );
      const dt60 = Math.max(0.15, Math.min(2.4, dt * 60));
      const normAlpha = (k: number) => 1 - Math.pow(1 - k, dt60);
      const bassRate = targetBass > smoothBass ? (isAndroidRuntime ? calm.bassAttack * 0.65 : calm.bassAttack) : calm.bassRelease;
      smoothBass += (targetBass - smoothBass) * normAlpha(bassRate);
      smoothMid += (targetMid - smoothMid) * normAlpha(targetMid > smoothMid ? (isAndroidRuntime ? 0.075 : 0.10) : 0.055);
      smoothEnergy += (targetEnergy - smoothEnergy) * normAlpha(calm.energySmooth);

      const audio = {
        ...rawAudio,
        bass: smoothBass,
        mid: smoothMid,
        energy: smoothEnergy,
      };
      // Steady, comfortable orbital glide & groove-locked wave phase (no sudden spin-braking vertigo!)
      flowPhase +=
        dt *
        mot *
        acousticTempoMul *
        liveEmotionPaceMul *
        (0.64 + smoothEnergy * 0.22 + smoothBass * calm.flowBassBoost + smoothBeat * 0.32 + smoothBassDrive * 0.18 + chorusEnergy * 0.16);
      rhythmPhase +=
        dt *
        tempoHz *
        Math.PI *
        (0.46 + smoothBeat * 0.22 + smoothBassDrive * 0.12) *
        (storeState.playing ? 1.0 : 0.32) *
        Math.max(0.35, speedScale);

      // Rare, whisper-gentle concentric halo ripple only on heavy downbeat accents (manual clicks remain full strength!)
      if (
        storeState.playing &&
        renderBgField &&
        mot > 0.2 &&
        liveBeatRaw > 0.84 &&
        t - lastAutoBeatShockSec > 1.85 &&
        sharedUniforms.uShockStrength.value < 0.08
      ) {
        lastAutoBeatShockSec = t;
        sharedUniforms.uShockOrigin.value.set(0, 0, activePreset === 'blackhole_accretion' ? -1.4 : -1.8);
        sharedUniforms.uShockRadius.value = 0.35;
        sharedUniforms.uShockStrength.value = Math.min(0.24, (0.12 + liveBeatRaw * 0.12) * intensityScale);
      }

      // ZERO hover parallax! Smoothly eases ONLY to user's deliberate drag/wheel targets (dt-normalized across 30/60/90/120Hz)!
      const dragEase = normAlpha(0.085);
      state.pCurYaw += (state.pTargetYaw - state.pCurYaw) * dragEase;
      state.pCurPitch += (state.pTargetPitch - state.pCurPitch) * dragEase;
      state.pCurZ += (state.pTargetZ - state.pCurZ) * dragEase;

      // Keep camera-Z & distant starfield rock-steady (prevents vestibular zoom-pumping dizziness!)
      particleGroup.rotation.y = state.pCurYaw;
      particleGroup.rotation.x = state.pCurPitch;
      particleGroup.position.z = state.pCurZ;

      bgPoints.rotation.y = state.pCurYaw * 0.25 + flowPhase * 0.0034;
      bgPoints.rotation.x = state.pCurPitch * 0.2 + Math.sin(t * 0.22) * (0.005 + smoothEnergy * 0.006);
      bgPoints.scale.setScalar(1);

      const lyricPanEase = normAlpha(state.draggingTarget === 'lyrics' ? 0.28 : 0.14);
      const lyricRotEase = normAlpha(0.09);
      state.lCurX += (state.lTargetX - state.lCurX) * lyricPanEase;
      state.lCurY += (state.lTargetY - state.lCurY) * lyricPanEase;
      state.lCurYaw += (state.lTargetYaw - state.lCurYaw) * lyricRotEase;
      state.lCurPitch += (state.lTargetPitch - state.lCurPitch) * lyricRotEase;
      state.lCurZ += (state.lTargetZ - state.lCurZ) * lyricRotEase;

      lyricsGroup.rotation.y = state.lCurYaw;
      lyricsGroup.rotation.x = state.lCurPitch;
      lyricsGroup.position.set(state.lCurX, state.lCurY, state.lCurZ);

      if (sharedUniforms.uShockStrength.value > 0.004) {
        sharedUniforms.uShockRadius.value += dt * 6.2;
        sharedUniforms.uShockStrength.value *= Math.pow(0.955, dt60);
      } else {
        sharedUniforms.uShockStrength.value = 0;
      }

      sharedUniforms.uTime.value = t;
      sharedUniforms.uRhythmPhase.value = rhythmPhase;
      sharedUniforms.uSwayAmp.value = Math.max(0.42, Math.min(1.40, verdictSwayCur * intensityScale));
      sharedUniforms.uOverlayDim.value = isTransBg ? 1.0 : 0.0;
      sharedUniforms.uBass.value = audio.bass;
      sharedUniforms.uEnergy.value = audio.energy;
      sharedUniforms.uBeat.value = smoothBeat;
      sharedUniforms.uBassDrive.value = smoothBassDrive;
      sharedUniforms.uFlux.value = smoothFlux;
      coverReliefUniforms.uMid.value = audio.mid;

      if (renderBgField && isBlackhole) {
        const corePulse = 1 + audio.bass * 0.025 + smoothBeat * 0.065 + smoothBassDrive * 0.03;
        bhCoreMesh.scale.setScalar(corePulse);
        bhDiskMesh.scale.setScalar(1 + audio.bass * 0.032 + smoothBeat * 0.085 + chorusEnergy * 0.025);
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
          const bandPulse = s === 0 ? smoothBeat * 0.10 : s === 1 ? smoothFlux * 0.085 : smoothBassDrive * 0.08;
          sunMeshes[s].scale.setScalar(1 + audio.bass * 0.035 + bandPulse + Math.sin(t * 1.1 + s * 2.1) * 0.015);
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
          ? 0.070
          : isDna
            ? 0.042
            : isCube
              ? 0.034
              : activePreset === 'nebula_vortex'
                ? 0.030
                : 0.024;

        const sharedAng = flowPhase * spinSpeed;
        const sharedCa = Math.cos(sharedAng);
        const sharedSa = Math.sin(sharedAng);
        const unifiedPulse =
          1 +
          audio.bass * calm.maxPulseBass +
          smoothBeat * 0.058 +
          smoothBassDrive * 0.032 +
          audio.energy * 0.016 +
          chorusEnergy * 0.014 +
          Math.sin(t * 0.42 * mot) * 0.006;
        const swayAmp = (0.014 + audio.energy * 0.022 + audio.mid * 0.018 + smoothFlux * 0.038 + smoothBeat * 0.026) * verdictSwayCur;
        const contourBinCount = Math.max(1, audio.bins.length);
        const contourSr = audio.sampleRate ?? 48000;
        const contourFft = audio.fftSize ?? contourBinCount * 2;
        const contourBinHz = Math.max(1, contourSr / Math.max(64, contourFft));
        const pCorona = count * 0.36;
        const pTrail = count * 0.78;
        const pPlanet = count * 0.92;
        const planetAng = flowPhase * 0.42;
        const planetCx = Math.cos(planetAng) * 1.25;
        const planetCy = Math.sin(planetAng * 1.3) * 0.45;
        const planetCz = -2.0 + Math.sin(planetAng) * 1.15;
        let maxColorDelta = 0;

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
              const sunBeat = sunIdx === 0 ? smoothBeat * 0.11 : sunIdx === 1 ? smoothFlux * 0.09 : smoothBassDrive * 0.09;
              const baseR = (sunIdx === 0 ? 0.88 : sunIdx === 1 ? 0.68 : 0.56) * (1 + audio.bass * 0.045 + sunBeat);
              const r = baseR * threeBodySeedR[i];
              const a = threeBodySeedA[i] + flowPhase * (0.34 + sunIdx * 0.11);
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
              const wisp = (0.035 + frac * 0.16 + smoothBeat * 0.05) * Math.sin(pPhases[i] * 3.1 + flowPhase * 0.52);
              tx = rx + wisp;
              ty = ry + Math.cos(pPhases[i] * 2.7 + flowPhase * 0.40) * (0.035 + frac * 0.14 + smoothFlux * 0.045);
              tz = rz + Math.sin(pPhases[i] * 1.9) * (0.035 + frac * 0.14);
            } else if (i < pPlanet) {
              // Orbiting Trisolaris crystal planet + tilted ring in the gravitational center
              const pBeatScale = 1 + smoothBeat * 0.05;
              tx = targetPos[i3] * pBeatScale + planetCx;
              ty = targetPos[i3 + 1] * pBeatScale + planetCy;
              tz = (targetPos[i3 + 2] + 2.0) * pBeatScale + planetCz;
            } else {
              // Slow majestic cosmic background rotation
              const cz = tz + 2.0;
              tx = (tx * sharedCa - cz * sharedSa) * (1 + smoothBeat * 0.025);
              tz = tx * sharedSa + cz * sharedCa - 2.0;
            }
          } else if (isAurora) {
            ty +=
              Math.sin(tx * 0.38 + flowPhase * 0.28 + pPhases[i] * 0.22) *
              (0.16 + audio.mid * 0.16 + smoothBeat * 0.18 + smoothFlux * 0.11);
            tz += Math.cos(tx * 0.26 - flowPhase * 0.20) * (0.18 + audio.bass * 0.14 + smoothBassDrive * 0.14);
          } else if (isContour) {
            // Logarithmic frequency mapping (40Hz..6500Hz) accurate on both Desktop (2048 FFT) & Android (512 FFT)
            const normX = Math.min(1, Math.abs(tx) / 9);
            const targetHz = 40 * Math.pow(160, normX);
            const binIdx = Math.max(1, Math.min(contourBinCount - 1, Math.round(targetHz / contourBinHz)));
            const fft = (audio.bins[binIdx] ?? 0) / 255;
            ty +=
              Math.sin(tx * 0.45 + flowPhase * 0.26) *
                Math.cos(tz * 0.42 - flowPhase * 0.18) *
                (0.14 + audio.bass * 0.16 + smoothBassDrive * 0.18) +
              fft * (0.52 + smoothBeat * 0.24);
          } else if (isDna) {
            const ry = ty * sharedCa - (tz + 1.8) * sharedSa;
            const rz = ty * sharedSa + (tz + 1.8) * sharedCa - 1.8;
            const dnaBreath = 1 + audio.bass * 0.025 + smoothBeat * 0.058 + smoothBassDrive * 0.032;
            ty = ry * dnaBreath + Math.sin(tx * 0.72 + rhythmPhase * 0.9) * (0.03 + smoothFlux * 0.06);
            tz = (rz + 1.8) * dnaBreath - 1.8;
          } else if (isBlackhole) {
            if (i >= count * 0.14 && i < count * 0.76) {
              const cz = tz + 1.4;
              const rPlane = Math.hypot(tx, cz);
              const ang = flowPhase * spinSpeed * (0.48 + 0.78 / (1 + rPlane * 0.45));
              const ca = Math.cos(ang);
              const sa = Math.sin(ang);
              const rx = tx * ca - cz * sa;
              const rz = tx * sa + cz * ca - 1.4;
              tx = rx * unifiedPulse;
              ty = ty * unifiedPulse + Math.sin(pPhases[i] * 1.4 + flowPhase * 0.58) * swayAmp * 0.65;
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
            ty = ty * unifiedPulse + Math.sin(pPhases[i] * 1.6 + flowPhase * 0.65) * swayAmp;
            tz = rz;
          }

          // Sub-stepped dt-normalized spring integration (refresh-rate invariant across 30/40/60/90/120Hz Android & Desktop!)
          const stiffness = isThreeBody ? 0.14 : 0.078;
          const damping = isThreeBody ? 0.78 : 0.83;
          const springSteps = dt60 > 1.05 ? 2 : 1;
          const hStep = dt60 / springSteps;
          const stiffH = stiffness * hStep;
          const dampH = Math.pow(damping, hStep);
          let vx = velPos[i3];
          let vy = velPos[i3 + 1];
          let vz = velPos[i3 + 2];
          let px = curPos[i3];
          let py = curPos[i3 + 1];
          let pz = curPos[i3 + 2];
          for (let s = 0; s < springSteps; s++) {
            vx = (vx + (tx - px) * stiffH) * dampH;
            vy = (vy + (ty - py) * stiffH) * dampH;
            vz = (vz + (tz - pz) * stiffH) * dampH;
            px += vx * hStep;
            py += vy * hStep;
            pz += vz * hStep;
          }
          velPos[i3] = vx;
          velPos[i3 + 1] = vy;
          velPos[i3 + 2] = vz;
          curPos[i3] = px;
          curPos[i3 + 1] = py;
          curPos[i3 + 2] = pz;

          if (colorLerpActive) {
            const colorEase = normAlpha(0.085);
            const dr = targetCol[i3] - curCol[i3];
            const dg = targetCol[i3 + 1] - curCol[i3 + 1];
            const db = targetCol[i3 + 2] - curCol[i3 + 2];
            curCol[i3] += dr * colorEase;
            curCol[i3 + 1] += dg * colorEase;
            curCol[i3 + 2] += db * colorEase;
            const d = Math.abs(dr) + Math.abs(dg) + Math.abs(db);
            if (d > maxColorDelta) maxColorDelta = d;
          }
        }
        posAttr.needsUpdate = true;
        if (colorLerpActive) {
          colAttr.needsUpdate = true;
          if (maxColorDelta < 0.002) {
            colorLerpActive = false;
          }
        }
      }

      ring1.rotation.z = flowPhase * (isOrbitRing ? 0.068 : 0.020);
      ring1.scale.setScalar(
        (isOrbitRing ? 1.18 : 1.0) + audio.bass * 0.05 * glowScale + smoothBeat * 0.065 + smoothBassDrive * 0.03 + chorusEnergy * 0.06
      );
      ringMat1.opacity = Math.min(0.34, 0.13 + smoothBeat * 0.12 + smoothFlux * 0.05 + chorusEnergy * 0.04);

      // ---- 3D Spatial Lyrics + LARGE RIGHT-SIDE 3D VINYL COVER + TYPOGRAPHY PV STAGES + PURE LYRIC PARTICLE DISSOLVE ----
      lyricsGroup.visible = wantLyrics;
      let voices: Voice[] = [];
      worldSky.shade.visible = false;
      const showAstrolabeStage = wantLyrics && isAstrolabe;
      const showEditorialStage = wantLyrics && isEditorial;
      const isVinylMode =
        wantLyrics &&
        !showAstrolabeStage &&
        !showEditorialStage &&
        !isOrbitRing &&
        storeState.settings.visual.stageLayout === 'vinyl';
      vinylGroup.visible = isVinylMode;
      astrolabeGroup.visible = showAstrolabeStage;
      editorialGroup.visible = showEditorialStage;
      editorialFrameMesh.visible = showEditorialStage;
      // Responsive viewport aspect fit: keeps 3D Vinyl, Astrolabe, Cover Relief & Lyrics 100% inside portrait screens
      // while ensuring 3D lyrics remain bold and comfortably readable on 1080x2340 portrait phones!
      const viewAspect = Math.max(0.36, camera.aspect || 1);
      const isPortraitView = viewAspect < 0.96;
      const portraitFit = viewAspect < 1.18 ? Math.max(0.46, Math.min(1.0, viewAspect / 1.18)) : 1.0;
      const lyricPortraitFit = viewAspect < 1.18 ? Math.max(0.76, Math.min(1.0, (viewAspect / 1.18) * 1.65)) : 1.0;

      // Gently glide Cover Relief LEFT in Vinyl View so it never overlaps the right-side album cover!
      coverReliefUniforms.uVinylFade.value +=
        ((isVinylMode && !isPortraitView ? 1 : 0) - coverReliefUniforms.uVinylFade.value) * 0.14;
      const coverScaleVal = isPortraitView ? Math.min(1.0, portraitFit * 1.16) : 1.0;
      coverSilkMesh.scale.setScalar(coverScaleVal);
      coverReliefCloud.scale.setScalar(coverScaleVal);

      if (isVinylMode) {
        if (isPortraitView) {
          // Portrait phone & portrait tablet: center 3D album sleeve + spinning vinyl cleanly ABOVE lyrics!
          const vinylPortraitScale = Math.max(0.52, Math.min(0.76, portraitFit * 0.92));
          vinylGroup.position.set(-0.34 * vinylPortraitScale, 1.62 + Math.sin(t * 0.55) * 0.035, 0.35 + state.lCurZ * 0.4);
          vinylGroup.scale.setScalar(vinylPortraitScale);
          vinylGroup.rotation.y = -0.06 + state.lCurYaw * 0.35;
        } else {
          // Landscape desktop & tablet: right-side floating 3D vinyl clearing the right-edge 歌曲目录 pill
          vinylGroup.position.set(2.88, 0.12 + Math.sin(t * 0.55) * 0.04, 0.45 + state.lCurZ * 0.5);
          vinylGroup.scale.setScalar(1.0);
          vinylGroup.rotation.y = -0.20 + state.lCurYaw * 0.45;
        }
        vinylGroup.rotation.x = state.lCurPitch * 0.35;
        if (storeState.playing) {
          vinylDiscGroup.rotation.z -= dt * 0.52;
        }
        discRim.scale.setScalar(1 + audio.bass * 0.025);
      }

      if (showAstrolabeStage) {
        if (isPortraitView) {
          const astroPortraitScale = Math.max(0.50, Math.min(0.74, portraitFit * 0.88));
          astrolabeGroup.position.set(0, 1.72 + Math.sin(t * 0.5) * 0.035, 0.30 + state.lCurZ * 0.4);
          astrolabeGroup.scale.setScalar(astroPortraitScale);
          astrolabeGroup.rotation.y = state.lCurYaw * 0.35;
        } else {
          astrolabeGroup.position.set(-3.32, 0.08 + Math.sin(t * 0.5) * 0.04, 0.35 + state.lCurZ * 0.45);
          astrolabeGroup.scale.setScalar(1.0);
          astrolabeGroup.rotation.y = 0.14 + state.lCurYaw * 0.4;
        }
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
        const { lyrics: storeLyrics, currentTrack: storeTrack, settings, trackLyricOffsetMs } = storeState;
        const lyrics = customLyrics ?? storeLyrics;
        const currentTrack = customTrack
          ? {
              trackId: 'workbench_sim',
              title: customTrack.title,
              artist: customTrack.artist,
              album: customTrack.album ?? '视觉调参实验台',
            }
          : storeTrack;
        const isVideoExport = propsRef.current.surface === 'video_export';
        const isInstrumental = isInstrumentalLyrics(lyrics);
        const rawLines = isInstrumental ? [] : (lyrics?.lines ?? []);
        const positionSec =
          customLyrics && !isVideoExport
            ? (t * 0.65) % Math.max(4, ((rawLines[rawLines.length - 1]?.endMs ?? 12000) + 1500) / 1000)
            : isVideoExport
              ? activeClock.getRawMediaTimeSec()
              : activeClock.getAudibleTimeSec();
        const effectiveMs = computeEffectiveLyricMs({
          audiblePosSec: positionSec,
          lrcOffsetMs: lyrics?.offsetMs,
          audioClipStartMs: lyrics?.audioClipStartMs,
          masterShiftMs: lyrics?.masterShiftMs,
          userOffsetMs: customLyrics ? 0 : settings.visual.lyricOffsetMs + trackLyricOffsetMs,
        });
        const effectiveLyricSize = Math.round(settings.visual.lyricSize * fontScale);
        const lyricFontId = settings.visual.lyricFontFamily || 'system_sans';
        const lyricFontRev = getCustomFontRevision();
        const lyricFontCss = resolveLyricFontCss(lyricFontId, settings.visual.customFonts);
        const lines = rawLines;

        let activeIdx = -1;
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].startMs <= effectiveMs) activeIdx = i;
          else break;
        }

        const activeLyricLine = activeIdx >= 0 ? lines[activeIdx] : null;
        const activeCanon = activeLyricLine ? evaluateCanonicalLine(activeLyricLine, effectiveMs, activeLyricLine.text) : null;
        voices = voiceTracker.listen(null, {
          w: 1,
          h: 1,
          effectiveMs,
          lineIndex: activeIdx,
          states: activeCanon?.chars ?? [],
        });

        // Expressive Line-Change Transition Animation Trigger (physical glide + pitch settle + luminous pop!)
        const curTrackId = currentTrack?.trackId ?? '';
        const hasActiveTranslations =
          settings.visual.showTranslation && lines.some((l) => Boolean(l.translation?.trim()));
        const lyricScaleBoost = Math.max(0.84, Math.min(1.42, effectiveLyricSize / 64));
        const lineStepY =
          (isVinylMode ? 1.24 : 1.40) *
          (hasActiveTranslations ? 1.44 : 1.0) *
          Math.max(1.0, lyricScaleBoost * 1.08);
        const targetOrbitIdx = lines.length > 0 ? Math.max(0, activeIdx) : 0;
        let hardResetSprings = false;
        if (curTrackId !== prevTrackIdForLyrics) {
          prevTrackIdForLyrics = curTrackId;
          prevActiveLineIdx = activeIdx;
          orbitActivePos = targetOrbitIdx;
          orbitActiveVel = 0;
          orbitInitialized = true;
          hardResetSprings = true;
          lineShiftProgress = 0;
          lineShiftDir = 1;
        } else if (activeIdx !== prevActiveLineIdx) {
          const dir = activeIdx >= prevActiveLineIdx ? 1 : -1;
          lineShiftDir = dir;
          lineShiftProgress = 0;
          prevActiveLineIdx = activeIdx;
        }
        // Analytical 2nd-order critically-damped master cursor spring (zero initial jerk, liquid zero-overshoot glide!)
        if (!orbitInitialized || Math.abs(targetOrbitIdx - orbitActivePos) > 4.5) {
          orbitActivePos = targetOrbitIdx;
          orbitActiveVel = 0;
          orbitInitialized = true;
          hardResetSprings = true;
        } else {
          const [nPos, nVel] = stepCriticallyDampedSpring(
            orbitActivePos,
            orbitActiveVel,
            targetOrbitIdx,
            4.8,
            dt
          );
          orbitActivePos = nPos;
          orbitActiveVel = nVel;
          if (Math.abs(targetOrbitIdx - orbitActivePos) < 0.0005 && Math.abs(orbitActiveVel) < 0.001) {
            orbitActivePos = targetOrbitIdx;
            orbitActiveVel = 0;
          }
        }
        if (hardResetSprings) {
          for (let s = 0; s < SLOT_COUNT; s++) {
            lyricSlots[s].springReady = false;
            lyricSlots[s].springVel = 0;
          }
        }
        if (beamAccentRendered !== curAccent) {
          beamAccentRendered = curAccent;
          renderSpotlightBeamCanvas(beamCanvas, curAccent);
          beamTex.needsUpdate = true;
        }
        lineShiftProgress = Math.min(1, lineShiftProgress + dt * 2.15);
        const easeOut = 1 - Math.pow(1 - lineShiftProgress, 3);
        const transitionPop = Math.sin(lineShiftProgress * Math.PI);

        // Compute exact camera frustum safe corridor so EVERY lyric line auto-fits strictly inside screen
        // AND never clips off the left/right edges or overlaps the 3D Vinyl / Astrolabe artwork!
        const distToActiveLyric = Math.max(4.0, camera.position.z - 0.72);
        const halfVisW =
          Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * distToActiveLyric * viewAspect;

        let xShift = 0;
        let availLyricWorldW = halfVisW * (isPortraitView ? 1.72 : 1.82);
        if (!isPortraitView && isVinylMode) {
          const leftBound = -halfVisW * 0.93;
          const vinylLeftEdge = vinylGroup.position.x - 2.30; // sleeve left edge
          const rightBound = Math.max(leftBound + 2.8, vinylLeftEdge - 0.28);
          xShift = (leftBound + rightBound) * 0.5;
          availLyricWorldW = Math.max(2.8, rightBound - leftBound);
        } else if (!isPortraitView && showAstrolabeStage) {
          const astroRightEdge = astrolabeGroup.position.x + 2.55;
          const rightBound = halfVisW * 0.93;
          const leftBound = Math.min(rightBound - 2.8, astroRightEdge + 0.28);
          xShift = (leftBound + rightBound) * 0.5;
          availLyricWorldW = Math.max(2.8, rightBound - leftBound);
        }

        // Must match the EXACT rendered active slot scale (using lyricPortraitFit + chorus peak headroom!)
        // so drawLyricSlotCanvas auto-fits font size strictly inside the real visible screen width on phones!
        const maxActiveSlotScale =
          (isVinylMode || showAstrolabeStage ? 0.96 : 1.14) * lyricScaleBoost * lyricPortraitFit;
        const maxTextRatio =
          Math.round(
            Math.max(0.26, Math.min(0.92, availLyricWorldW / (10.6 * Math.max(0.35, maxActiveSlotScale)))) *
              50
          ) / 50;

        const yPortraitShift = isPortraitView && (isVinylMode || showAstrolabeStage) ? -1.32 : 0;
        lyricHitZone.position.set(xShift, yPortraitShift, 0.35);
        lyricHitZone.scale.set(
          Math.max(0.42, Math.min(1.0, availLyricWorldW / 10.0)),
          1.0,
          1.0
        );

        state.hoveredSlotIdx = -1;
        if (!state.pointerInside || state.draggingTarget) {
          state.hoveringLyricZone = false;
        } else if (pointerDirty) {
          // Only invoke Three.js Raycaster when pointer actually moved (saves 60-144Hz wasted raycasts!)
          pointerDirty = false;
          state.hoveringLyricZone = hitTestLyrics();
        }
        const nextCursor = state.draggingTarget
          ? 'grabbing'
          : propsRef.current.interactionMode === 'split' && state.hoveringLyricZone
            ? 'move'
            : 'grab';
        if (container.style.cursor !== nextCursor) {
          container.style.cursor = nextCursor;
          renderer.domElement.style.cursor = nextCursor;
        }
        const midSlot = Math.floor(SLOT_COUNT / 2);

        // Update Kinetic Editorial PV centerpiece when in `kinetic_editorial` mode!
        if (showEditorialStage) {
          const activeLineObj = activeIdx >= 0 && lines[activeIdx] ? lines[activeIdx] : null;
          const pvText =
            activeLineObj?.text || currentTrack?.title || 'Aurune · 浮光辞境';
          const pvTrans =
            activeLineObj && settings.visual.showTranslation && activeLineObj.translation
              ? activeLineObj.translation
              : !activeLineObj && currentTrack
                ? currentTrack.artist || ''
                : '';
          const counter =
            lines.length > 0 && activeIdx >= 0
              ? `${String(activeIdx + 1).padStart(2, '0')} / ${String(lines.length).padStart(2, '0')}`
              : 'LIVE';
          const pvEyebrow = currentTrack
            ? `${counter}   ·   ${currentTrack.title.slice(0, 22)}   —   ${currentTrack.artist.slice(0, 18)}`
            : `${counter}   ·   AURUNE SOUNDSTAGE`;
          const edKey = `${curTrackId}|${activeIdx}|${pvText}|${pvTrans}|${settings.visual.lyricSize}|${lyricFontId}|${lyricFontRev}|${curAccent}`;
          if (edKey !== lastEditorialKey) {
            lastEditorialKey = edKey;
            drawEditorialPvCanvas(editorialPvCtx, editorialPvCanvas, {
              text: pvText,
              translation: pvTrans,
              eyebrow: pvEyebrow,
              lyricSize: settings.visual.lyricSize,
              accentHex: curAccent,
              fontFamilyCss: lyricFontId === 'system_sans' ? undefined : lyricFontCss,
            });
            editorialPvTex.needsUpdate = true;
          }
          editorialMainMesh.position.set(
            Math.sin(t * 0.65) * 0.06,
            0.05 + Math.cos(t * 0.9) * 0.045 + (1 - easeOut) * -lineShiftDir * 0.35,
            0.65 + chorusEnergy * 0.10 + transitionPop * 0.25
          );
          editorialMainMesh.rotation.set(
            lineShiftDir * (1 - easeOut) * 0.16,
            Math.sin(t * 0.42) * 0.035,
            Math.sin(t * 0.55) * 0.008
          );
          editorialMainMesh.scale.setScalar(
            (0.94 + 0.06 * easeOut + transitionPop * 0.045) * portraitFit
          );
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
            'Aurune · 词粒消散';
          const textKey = `${curTrackId}|${activeIdx}|${activeText}|${settings.visual.lyricSize}|${lyricFontId}|${lyricFontRev}|${curAccent}`;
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
            nextSlot.charCount = sampleLyricTextToParticles(
              activeText,
              nextSlot.posArr,
              nextSlot.scatterArr,
              nextSlot.seedArr,
              nextSlot.glyphUvArr,
              nextSlot.colArr,
              dissolveMaxPts,
              curAccent,
              settings.visual.lyricSize,
              nextSlot.charIdxArr,
              lyricFontCss
            );
            (nextSlot.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
            (nextSlot.geo.getAttribute('aScatter') as THREE.BufferAttribute).needsUpdate = true;
            (nextSlot.geo.getAttribute('aSeed') as THREE.BufferAttribute).needsUpdate = true;
            (nextSlot.geo.getAttribute('aGlyphUv') as THREE.BufferAttribute).needsUpdate = true;
            (nextSlot.geo.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
            (nextSlot.geo.getAttribute('aCharIndex') as THREE.BufferAttribute).needsUpdate = true;
            let halfW = 0;
            for (let i = 0; i < dissolveMaxPts; i++) halfW = Math.max(halfW, Math.abs(nextSlot.posArr[i * 3]));
            nextSlot.halfW = halfW;
            nextSlot.mode = 'entering';
            nextSlot.progress = wasEmpty ? -0.32 : -0.95;
          }

          const activeDissolveLine = activeIdx >= 0 ? lines[activeIdx] : null;
          const activeDissolveCanon = evaluateCanonicalLine(activeDissolveLine, effectiveMs, activeText);

          for (let dsIdx = 0; dsIdx < dissolveSlots.length; dsIdx++) {
            const ds = dissolveSlots[dsIdx];
            // Long verses shrink to the width of the screen instead of running off a portrait phone
            ds.points.scale.setScalar(Math.min(1, (availLyricWorldW * 0.5) / Math.max(0.1, ds.halfW)));
            ds.mat.uniforms.uXShift.value = xShift;
            ds.mat.uniforms.uMid.value = audio.mid;
            if (dsIdx === activeDissolveSlot && activeDissolveLine && ds.charCount > 0) {
              ds.mat.uniforms.uActiveCharFloat.value = activeDissolveCanon.activeCharFloat;
              ds.mat.uniforms.uCharCount.value = ds.charCount;
              const charStateArr = ds.mat.uniforms.uCharState.value as THREE.Vector2[];
              const cLen = activeDissolveCanon.chars.length;
              for (let ci = 0; ci < 64; ci++) {
                const cs = ci < cLen ? activeDissolveCanon.chars[ci] : null;
                if (cs) {
                  charStateArr[ci].set(cs.progress01, cs.isActive ? Math.max(0.55, cs.onsetPulse01) : cs.onsetPulse01);
                } else {
                  charStateArr[ci].set(1, 0);
                }
              }
            } else {
              ds.mat.uniforms.uActiveCharFloat.value = 999;
              ds.mat.uniforms.uCharCount.value = 0;
            }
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

        const useContinuousRing = !isLyricDissolve && !showEditorialStage;
        if (!useContinuousRing && activeCanon) {
          // These two set the whole line in the middle; letter places follow from its length
          const widths = activeCanon.chars.map((c) => ((c.char.codePointAt(0) ?? 0) > 0x2e7f ? 0.62 : 0.34));
          const full = widths.reduce((sum, v) => sum + v, 0);
          const fit = Math.min(1, availLyricWorldW / Math.max(0.1, full)) / (halfVisW * 2);
          let pen = 0.5 - full * fit * 0.5;
          widths.forEach((v, i) => {
            voiceTracker.mark(null, i, pen + v * fit * 0.5, 0.5, 0.06);
            pen += v * fit;
          });
        }

        if (useContinuousRing) {
          // Unified Silk-Spring Continuous Ring Engine (powers `orbit_ring` 星轨环词 + ALL 3D spatial modes!):
          // 1. Every lyric stays bound to its stable ring mesh (`lineIdx mod SLOT_COUNT`) — zero slot swapping!
          // 2. Every slot is drawn ONCE at full luminous resolution (`continuousMode: true`) — zero mid-flight font/glow pop!
          // 3. Per-slot analytical 2nd-order critically-damped spring with gentle cascade wave (`omega` gradient)
          //    moves each lyric smoothly from its exact prior position to its new position with v0=0 and zero overshoot!
          const usedSlots = new Array<boolean>(SLOT_COUNT).fill(false);
          const centerIdx = lines.length > 0 ? Math.round(orbitActivePos) : 0;
          const orbitWave = Math.sin(t * 0.24 * Math.max(0.2, mot)) * 0.028;
          const radiusX = 5.15;
          const radiusZ = 3.1;
          const orbitStepY =
            0.96 * (hasActiveTranslations ? 1.16 : 1.0) * Math.max(0.95, lyricScaleBoost * 0.96);

          let spotlightFocusPeak = 0;
          let spotlightX = xShift;
          let spotlightY = 0;
          let spotlightZ = 0.72;
          let spotlightScale = 1;

          for (let offset = -midSlot; offset <= midSlot; offset++) {
            const lineIdx = lines.length > 0 ? centerIdx + offset : offset === 0 ? 0 : -1;
            if (lines.length > 0 && (lineIdx < 0 || lineIdx >= lines.length)) continue;
            if (lines.length === 0 && offset !== 0) continue;
            if (!settings.visual.showNextLine && lineIdx !== targetOrbitIdx) continue;

            const slotIdx = ((lineIdx % SLOT_COUNT) + SLOT_COUNT) % SLOT_COUNT;
            if (usedSlots[slotIdx]) continue;
            usedSlots[slotIdx] = true;

            const slot = lyricSlots[slotIdx];
            const lineObj = lines.length > 0 ? lines[lineIdx] : null;
            const targetDelta = lines.length > 0 ? lineIdx - targetOrbitIdx : 0;

            // Initialize spring smoothly when a slot binds to a brand-new lyric line
            if (!slot.springReady || slot.lineIndex !== (lines.length > 0 ? lineIdx : -1)) {
              const incomingOffset =
                hardResetSprings || lines.length === 0
                  ? targetDelta
                  : targetDelta + (targetDelta >= 0 ? 0.6 : -0.6);
              slot.springPos = incomingOffset;
              slot.springVel = 0;
              slot.springReady = true;
            } else {
              // Subtle silk cascade: spotlight line responds crisply (~4.9 rad/s), outer lines trail like silk (~3.9 rad/s)!
              const cascadeOmega = Math.max(3.6, 4.95 - Math.abs(targetDelta) * 0.24);
              const [sp, sv] = stepCriticallyDampedSpring(
                slot.springPos,
                slot.springVel,
                targetDelta,
                cascadeOmega,
                dt
              );
              slot.springPos = sp;
              slot.springVel = sv;
            }

            slot.mesh.visible = true;
            slot.lineIndex = lines.length > 0 ? lineIdx : -1;
            slot.startMs = lineObj?.startMs ?? 0;

            const contDelta = slot.springPos;
            const absD = Math.abs(contDelta);
            // Smooth C2 quintic smootherstep (even gentler brightness/scale curve than cubic!)
            const u = Math.max(0, Math.min(1, 1 - absD / 1.15));
            const focusSmooth = u * u * u * (u * (u * 6 - 15) + 10);

            const isHovered = state.hoveredSlotIdx === slotIdx;
            const key = `silk|${lineIdx}|${isHovered}|${effectiveLyricSize}|${lyricFontId}|${lyricFontRev}|${maxTextRatio}|${settings.visual.showTranslation}|${settings.visual.showRomaji}|${curAccent}|${currentTrack?.trackId ?? ''}|${lineObj?.text ?? ''}|${lineObj?.translation ?? ''}|${lineObj?.romaji ?? ''}`;

            if (slot.renderedKey !== key) {
              slot.renderedKey = key;
              slot.layoutMetrics = drawLyricSlotCanvas(slot.ctx, slot.canvas, {
                line: lineObj,
                fallbackTitle: currentTrack?.title || 'Aurune · 3D 空间声场',
                fallbackSub: currentTrack
                  ? currentTrack.artist || ''
                  : '按住歌词平移 · 拖空白转粒子 · 单击光波',
                isActive: true,
                isHovered,
                effectiveMs,
                lyricSize: effectiveLyricSize,
                showTranslation: settings.visual.showTranslation,
                showRomaji: settings.visual.showRomaji,
                accentHex: curAccent,
                fontFamilyCss: lyricFontCss,
                continuousMode: true,
                maxTextRatio,
              });
              slot.texture.needsUpdate = true;
              const lm = slot.layoutMetrics;
              (slot.material.uniforms.uRow1Band.value as THREE.Vector2).set(lm.row1Band[0], lm.row1Band[1]);
              (slot.material.uniforms.uRow2Band.value as THREE.Vector2).set(lm.row2Band[0], lm.row2Band[1]);
            }

            // Silky fade at the two outer ends of the 9-line window so entering/exiting lines never pop
            // Only the neighbours stay in sight: a longer column hid the scene behind text nobody reads
            const edgeFade = Math.max(0, Math.min(1, (1.95 - absD) / 0.75));

            // Smooth GPU color tint: warm mist silver (0.70) -> pure luminous white-gold (1.0)
            const tint = isHovered ? 1.0 : 0.70 + 0.30 * focusSmooth;
            (slot.material.uniforms.uColor.value as THREE.Color).setRGB(tint, tint * 0.99, tint * 0.97);
            (slot.material.uniforms.uAccentColor.value as THREE.Color).set(curAccent || '#e6c37a');

            // Zero-redraw 120fps GPU Fragment Shader karaoke sweep driven by CanonicalCharTimeline!
            const isActiveSlotLine = Boolean(lineObj) && lineIdx === activeIdx && focusSmooth > 0.35;
            if (isActiveSlotLine && lineObj && slot.layoutMetrics && slot.layoutMetrics.charUvX.length > 0) {
              const canon = evaluateCanonicalLine(lineObj, effectiveMs, lineObj.text);
              const spans = slot.layoutMetrics.charUvX;
              let row1Split = 0;
              let row2Split = 0;
              let peakOnset = 0;
              let ci = 0;
              for (let si = 0; si < spans.length; si++) {
                const span = spans[si];
                while (
                  ci < canon.chars.length &&
                  spans.length < canon.chars.length &&
                  /^\s+$/.test(canon.chars[ci].char) &&
                  si > 0 &&
                  span.lineRow !== spans[si - 1].lineRow
                ) {
                  ci++;
                }
                const cs = canon.chars[Math.min(canon.chars.length - 1, ci)];
                ci++;
                if (!cs) continue;
                if (cs.onsetPulse01 > peakOnset) peakOnset = cs.onsetPulse01;
                if (cs.progress01 >= 0.999) {
                  if (span.lineRow === 0) row1Split = span.rightUv;
                  else row2Split = span.rightUv;
                } else if (cs.progress01 > 0) {
                  const uv = span.leftUv + (span.rightUv - span.leftUv) * cs.progress01;
                  if (span.lineRow === 0) row1Split = uv;
                  else row2Split = uv;
                  break;
                } else {
                  break;
                }
              }
              slot.material.uniforms.uSingActive.value = focusSmooth;
              slot.material.uniforms.uRow1SplitUv.value = row1Split;
              slot.material.uniforms.uRow2SplitUv.value = row2Split;
              slot.material.uniforms.uOnsetPulse.value = peakOnset;
            } else {
              slot.material.uniforms.uSingActive.value = 0;
              slot.material.uniforms.uRow1SplitUv.value = 1;
              slot.material.uniforms.uRow2SplitUv.value = 1;
              slot.material.uniforms.uOnsetPulse.value = 0;
            }

            if (isOrbitRing) {
              const orbitAng = contDelta * 0.48 + orbitWave;
              const orbitX = Math.sin(orbitAng) * radiusX;
              const orbitY =
                -contDelta * orbitStepY +
                Math.sin(orbitAng * 1.4) * 0.28 +
                focusSmooth * Math.sin(t * 0.7) * 0.025;
              const orbitZ =
                Math.cos(orbitAng) * radiusZ -
                2.15 +
                focusSmooth * (0.56 + chorusEnergy * 0.22);

              const inactiveScale = Math.max(0.46, 0.74 - absD * 0.085) * Math.min(1.18, lyricScaleBoost);
              const activeScale = (1.06 + chorusEnergy * 0.08) * lyricScaleBoost;
              const smoothScale = (inactiveScale + (activeScale - inactiveScale) * focusSmooth) * lyricPortraitFit;

              const inactiveOpacity = Math.max(0.12, 0.56 - absD * 0.13);
              const smoothOpacity = (inactiveOpacity + (1.0 - inactiveOpacity) * focusSmooth) * edgeFade;

              slot.currentY = orbitY + yPortraitShift;
              slot.currentZ = orbitZ;
              slot.currentScale = smoothScale;
              slot.currentOpacity = smoothOpacity;

              slot.mesh.position.set(orbitX * portraitFit, orbitY + yPortraitShift, orbitZ);
              slot.mesh.rotation.set(
                contDelta * 0.075,
                -orbitAng * 0.42,
                -orbitAng * 0.055
              );
              slot.mesh.scale.setScalar(smoothScale);
              slot.material.uniforms.uOpacity.value = smoothOpacity;

              if (focusSmooth > spotlightFocusPeak) {
                const slotHasSub = Boolean(
                  lineObj ? settings.visual.showTranslation && lineObj.translation?.trim() : currentTrack
                );
                spotlightFocusPeak = focusSmooth;
                spotlightX = orbitX * portraitFit;
                spotlightY = orbitY + yPortraitShift - (slotHasSub ? 0.68 : 0.56) * smoothScale;
                spotlightZ = orbitZ + 0.02;
                spotlightScale = smoothScale;
              }
            } else {
              // All standard 3D spatial corridor modes (Nebula, Blackhole, Quantum Sphere, Cyber Cube, Vinyl, Astrolabe...)
              const astroArcX = showAstrolabeStage && !isPortraitView ? -Math.pow(absD, 1.32) * 0.28 : 0;
              const posX = xShift + astroArcX;
              const posY =
                yPortraitShift +
                -contDelta * lineStepY * (isPortraitView ? Math.max(0.72, portraitFit) : 1.0) +
                focusSmooth * Math.sin(t * 0.55) * 0.02;
              const inactiveZ = -0.82 - Math.pow(absD, 1.28) * 1.05;
              // Keep active lyric depth rock-steady against audio.bass so perspective text NEVER vibrates/shimmers!
              const activeZ = 0.68 + chorusEnergy * 0.18;
              const posZ = inactiveZ + (activeZ - inactiveZ) * focusSmooth;

              const inactiveScale = Math.max(0.48, 0.72 - absD * 0.075) * Math.min(1.18, lyricScaleBoost);
              const activeScale = (isVinylMode || showAstrolabeStage ? 0.94 : 1.08) * lyricScaleBoost;
              const smoothScale = (inactiveScale + (activeScale - inactiveScale) * focusSmooth) * lyricPortraitFit;

              const inactiveOpacity = Math.max(0.10, 0.62 - absD * 0.12);
              const smoothOpacity = (inactiveOpacity + (1.0 - inactiveOpacity) * focusSmooth) * edgeFade;

              slot.currentY = posY;
              slot.currentZ = posZ;
              slot.currentScale = smoothScale;
              slot.currentOpacity = smoothOpacity;

              slot.mesh.position.set(posX, posY, posZ);
              slot.mesh.rotation.set(
                contDelta * 0.09,
                isPortraitView ? 0 : isVinylMode ? 0.12 : showAstrolabeStage ? -0.10 : 0,
                0
              );
              slot.mesh.scale.setScalar(smoothScale);
              slot.material.uniforms.uOpacity.value = smoothOpacity;

              if (focusSmooth > spotlightFocusPeak) {
                const slotHasSub = Boolean(
                  lineObj ? settings.visual.showTranslation && lineObj.translation?.trim() : currentTrack
                );
                spotlightFocusPeak = focusSmooth;
                spotlightX = posX;
                spotlightY = posY - (slotHasSub ? 0.68 : 0.56) * smoothScale;
                spotlightZ = posZ + 0.02;
                spotlightScale = smoothScale;
              }
            }
          }

          for (let s = 0; s < SLOT_COUNT; s++) {
            if (!usedSlots[s]) {
              lyricSlots[s].mesh.visible = false;
              lyricSlots[s].lineIndex = -1;
              lyricSlots[s].springReady = false;
            }
          }

          // Where each letter of the sung line stands on the screen
          const sungSlot = activeIdx >= 0 ? lyricSlots.find((s) => s.mesh.visible && s.lineIndex === activeIdx) : undefined;
          if (sungSlot?.layoutMetrics && activeCanon) {
            sungSlot.mesh.updateWorldMatrix(true, false);
            const { charUvX, row1Band, row2Band } = sungSlot.layoutMetrics;
            const skipped = activeCanon.chars.length - charUvX.length;
            charUvX.forEach((span, i) => {
              const band = span.lineRow === 0 ? row1Band : row2Band;
              voicePoint.set(((span.leftUv + span.rightUv) * 0.5 - 0.5) * 10.6, ((band[0] + band[1]) * 0.5 - 0.5) * 2.12, 0);
              voicePoint.applyMatrix4(sungSlot.mesh.matrixWorld).project(camera);
              const index = span.lineRow === 1 && skipped > 0 ? i + skipped : i;
              voiceTracker.mark(null, index, voicePoint.x * 0.5 + 0.5, voicePoint.y * 0.5 + 0.5, 0.06);
            });
            // Bright stages dim a little behind the words
            const shadeStrength = isCoverRelief ? 0.62 : isBlackhole || isThreeBody ? 0.42 : 0;
            if (shadeStrength > 0 && charUvX.length > 0) {
              const left = Math.min(...charUvX.map((c) => c.leftUv));
              const right = Math.max(...charUvX.map((c) => c.rightUv));
              worldSky.shade.visible = true;
              worldSky.shade.position.copy(sungSlot.mesh.position);
              worldSky.shade.rotation.copy(sungSlot.mesh.rotation);
              worldSky.shade.scale.set((right - left) * 10.6 * sungSlot.currentScale * 1.5, 2.3 * sungSlot.currentScale, 1);
              (worldSky.shade.material as THREE.ShaderMaterial).uniforms.uStrength.value =
                shadeStrength * Math.max(0, sungSlot.currentOpacity * 1.6 - 0.6);
            }
          }

          spotlightBeamMesh.visible = spotlightFocusPeak > 0.08;
          if (spotlightBeamMesh.visible) {
            spotlightBeamMesh.position.set(spotlightX, spotlightY, spotlightZ);
            spotlightBeamMesh.scale.set(spotlightScale * (0.72 + 0.28 * spotlightFocusPeak), 1, 1);
            beamMat.opacity = spotlightFocusPeak * (0.42 + chorusEnergy * 0.16);
          }
        } else {
        spotlightBeamMesh.visible = false;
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
          (slot.material.uniforms.uColor.value as THREE.Color).setRGB(1, 1, 1);
          slot.material.uniforms.uSingActive.value = 0;
          const lineObj = lines.length > 0 ? lines[lineIdx] : null;
          slot.lineIndex = lines.length > 0 ? lineIdx : -1;
          slot.startMs = lineObj?.startMs ?? 0;

          const isActive = delta === 0;
          const isHovered = state.hoveredSlotIdx === s;
          const key = `${lineIdx}|${isActive}|${isHovered}|${effectiveLyricSize}|${lyricFontId}|${lyricFontRev}|${maxTextRatio}|${settings.visual.showTranslation}|${settings.visual.showRomaji}|${curAccent}|${currentTrack?.trackId ?? ''}|${lineObj?.text ?? ''}|${lineObj?.translation ?? ''}|${lineObj?.romaji ?? ''}`;

          if (slot.renderedKey !== key) {
            slot.renderedKey = key;
            slot.layoutMetrics = drawLyricSlotCanvas(slot.ctx, slot.canvas, {
              line: lineObj,
              fallbackTitle: currentTrack?.title || 'Aurune · 3D 空间声场',
              fallbackSub: currentTrack
                ? currentTrack.artist || ''
                : '按住拖空白转粒子 · 拖歌词区调歌词 · 单击光波',
              isActive,
              isHovered,
              effectiveMs,
              lyricSize: effectiveLyricSize,
              showTranslation: settings.visual.showTranslation,
              showRomaji: settings.visual.showRomaji,
              accentHex: curAccent,
              fontFamilyCss: lyricFontCss,
              maxTextRatio,
            });
            slot.texture.needsUpdate = true;
            const lm = slot.layoutMetrics;
            (slot.material.uniforms.uRow1Band.value as THREE.Vector2).set(lm.row1Band[0], lm.row1Band[1]);
            (slot.material.uniforms.uRow2Band.value as THREE.Vector2).set(lm.row2Band[0], lm.row2Band[1]);
          }

          const absD = Math.abs(delta);

          const targetY = showEditorialStage
            ? delta < 0
              ? 2.48
              : -2.42
            : -delta * lineStepY + (isActive ? Math.sin(t * 0.5) * 0.018 : 0);
          const targetZ = isActive
            ? 0.65 + chorusEnergy * 0.18 + transitionPop * 0.32
            : -0.8 - Math.pow(absD, 1.3) * 1.1;
          const baseScale = isActive
            ? (isVinylMode || showAstrolabeStage ? 0.94 : 1.08) * lyricScaleBoost
            : (showEditorialStage ? 0.68 : Math.max(0.56, 0.82 - absD * 0.08)) * Math.min(1.2, lyricScaleBoost);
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

          slot.currentY += (targetY - slot.currentY) * normAlpha(0.17);
          slot.currentZ += (targetZ - slot.currentZ) * normAlpha(0.16);
          const scaleAlpha = 1 - Math.exp(-12.0 * dt);
          const opacityAlpha = 1 - Math.exp(-10.5 * dt);
          slot.currentScale += (targetScale - slot.currentScale) * scaleAlpha;
          slot.currentOpacity += (targetOpacity - slot.currentOpacity) * opacityAlpha;

          const activePitchKick = isActive ? lineShiftDir * (1 - easeOut) * 0.24 : 0;
          const astroArcX = showAstrolabeStage ? -Math.pow(absD, 1.32) * 0.28 : 0;
          slot.mesh.position.set(xShift + astroArcX, slot.currentY, slot.currentZ);
          slot.mesh.rotation.set(
            delta * 0.1 + activePitchKick,
            isVinylMode ? 0.12 : showAstrolabeStage ? -0.10 : 0,
            0
          );
          slot.mesh.scale.setScalar(slot.currentScale);
          slot.material.uniforms.uOpacity.value = slot.currentOpacity;
        }
        }
      } else {
        spotlightBeamMesh.visible = false;
        for (const ds of dissolveSlots) {
          ds.points.visible = false;
        }
        const nextCursor = state.draggingTarget ? 'grabbing' : 'grab';
        if (container.style.cursor !== nextCursor) {
          container.style.cursor = nextCursor;
          renderer.domElement.style.cursor = nextCursor;
        }
      }

      worldSky.update({
        preset: activePreset,
        visible: !isTransBg && Boolean(showBgParticles),
        timeSec: t,
        aspect: camera.aspect || 1,
        glow: glowScale,
        voices,
      });
      renderer.render(scene, camera);
    };

    let lastStillSig = '';
    let gpuSuspended = false;
    let contextLost = false;
    const onGpuSuspend = (ev: Event) => {
      const detail = (ev as CustomEvent<{ suspended?: boolean }>).detail;
      const nextSuspended = Boolean(detail?.suspended);
      const wasSuspended = gpuSuspended;
      gpuSuspended = nextSuspended;
      if (wasSuspended && !nextSuspended && !contextLost) {
        lastRender = 0;
        lastStillSig = '';
        requestAnimationFrame(() => {
          if (!gpuSuspended && !contextLost) {
            renderFrame(simTimeSec, 0.001);
          }
        });
      }
    };
    const onDocVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        gpuSuspended = false;
        if (!contextLost) {
          lastRender = 0;
          lastStillSig = '';
          requestAnimationFrame(() => {
            if (!gpuSuspended && !contextLost) {
              renderFrame(simTimeSec, 0.001);
            }
          });
        }
      }
    };
    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      contextLost = true;
    };
    const onContextRestored = () => {
      contextLost = false;
      gpuSuspended = false;
      lastRender = 0;
      lastStillSig = '';
      onResize();
      requestAnimationFrame(() => {
        renderFrame(simTimeSec, 0.001);
      });
    };
    window.addEventListener('aurune:gpuSuspend', onGpuSuspend);
    document.addEventListener('visibilitychange', onDocVisibility);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored, false);

    const buildFrozenSig = (stNow: ReturnType<typeof usePlayerStore.getState>) => {
      const revNow = computeLineTimingRev(
        stNow.activeLyricIndex >= 0 ? stNow.lyrics?.lines[stNow.activeLyricIndex] : null
      );
      const curProps = propsRef.current;
      const draggingKey = state.draggingTarget
        ? `${state.draggingTarget}:${state.pTargetYaw.toFixed(3)},${state.pTargetPitch.toFixed(3)},${state.lTargetYaw.toFixed(3)},${state.lTargetPitch.toFixed(3)}`
        : '';
      const vpW = container.clientWidth || window.innerWidth;
      const vpH = container.clientHeight || window.innerHeight;
      return `${stNow.currentTrack?.trackId ?? ''}|${Math.round((stNow.positionSec || 0) * 20)}|${stNow.lyrics?.lines.length ?? 0}|${stNow.activeLyricIndex}|${revNow}|${stNow.settings.visual.showTranslation}|${stNow.settings.visual.lyricSize}|${stNow.settings.visual.lyricFontFamily ?? 'system_sans'}|${getCustomFontRevision()}|${curProps.preset}|${curProps.coverImageUrl}|${propsRef.current.themeAccent}|${curProps.showLyricsIn3D ? 1 : 0}|${curProps.particlesEnabled ? 1 : 0}|${curProps.transparentBg ? 1 : 0}|${pointerInteractionRev}|${draggingKey}|${vpW}x${vpH}`;
    };

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      if (gpuSuspended || contextLost) return;
      if (propsRef.current.surface === 'video_export') return;
      const stLive = usePlayerStore.getState();
      const workbenchSim =
        propsRef.current.surface === 'workbench' && Boolean(propsRef.current.overrideLyrics);
      const effectivePlaying = workbenchSim || (stLive.playing && propsRef.current.clock.isPlaying());
      const dynamicMinFrameMs = Math.max(
        minFrameMs,
        resolveTargetFrameIntervalMs(qualityTier, {
          playing: effectivePlaying,
          hidden: typeof document !== 'undefined' ? Boolean(document.hidden) : false,
          onBattery: Boolean(stLive.gpuInfo?.onBattery),
          gpuClass: stLive.gpuInfo?.gpuClass,
          surface: propsRef.current.surface,
          layerRole: 'stage_3d',
          androidHealth: stLive.androidHealth,
          freezeOnPause: true,
        })
      );

      // Live DRS / Thermal resolution adaptation on Android without tearing down WebGL context
      if (isAndroidRuntime) {
        const curW = container.clientWidth || window.innerWidth || 393;
        const curH = Math.max(1, container.clientHeight || window.innerHeight || 873);
        const desiredDpr = computeStageDpr(curW, curH);
        if (Math.abs(desiredDpr - currentDpr) >= 0.02) {
          onResize();
        }
      }

      // Complete 0-FPS freeze when paused or in still tier (no 4 FPS stutter!), while still
      // repainting instantaneously on seek, track/theme/preset/font change, resize, or 3D camera drag.
      if (!Number.isFinite(dynamicMinFrameMs)) {
        lastRender = now;
        const sig = buildFrozenSig(stLive);
        if (lastStillSig === sig && lastStillSig !== '') return;
        lastStillSig = sig;
        renderFrame(simTimeSec, 0.001);
        return;
      }

      lastStillSig = '';
      if (shouldSkipThrottledFrame(now, lastRender, dynamicMinFrameMs)) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - (lastRender || now)) / 1000));
      lastRender = now;
      simTimeSec += dt;
      renderFrame(simTimeSec, dt);
    };

    const onExportRenderFrame = (ev: Event) => {
      if (propsRef.current.surface !== 'video_export') return;
      const detail = (ev as CustomEvent<{ clockMs?: number; fps?: number }>).detail;
      const clockSec = Math.max(0, Number(detail?.clockMs ?? 0) / 1000);
      const exportFps = Math.max(15, Number(detail?.fps ?? 60));
      renderFrame(clockSec, 1 / exportFps);
    };
    window.addEventListener('meloharbor:exportRenderFrame', onExportRenderFrame);

    if (propsRef.current.surface === 'video_export') {
      renderFrame(propsRef.current.clock.getTimeSec(), 1 / 60);
    } else {
      rafId = requestAnimationFrame(animate);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('aurune:gpuSuspend', onGpuSuspend);
      document.removeEventListener('visibilitychange', onDocVisibility);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportRenderFrame);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('dblclick', onDoubleClick);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('blur', onPointerLeave);
      window.removeEventListener('meloharbor:reset3dView', onResetEvent);
      window.removeEventListener('meloharbor:wallpaperMouse', onWallpaperMouse);
      window.removeEventListener('resize', onResize);
      for (const d of disposables) d.dispose();
      renderer.dispose();
      try {
        renderer.forceContextLoss();
      } catch {
        // Non-fatal on headless/software renderers
      }
      container.innerHTML = '';
    };
  }, [active, qualityTier, sampleAudioMetrics]);

  return (
    <div
      ref={hostRef}
      data-testid={surface === 'main' ? 'startide-3d-stage' : `stage-surface-${surface}`}
      data-surface={surface}
      data-spatial-3d="true"
      data-lyrics-3d={showLyricsIn3D ? 'true' : 'false'}
      data-particles-enabled={particlesEnabled ? 'true' : 'false'}
      data-interaction-mode={interactionMode}
      data-preset={preset}
      style={{
        position: 'absolute',
        inset: 0,
        touchAction: 'none',
        userSelect: 'none',
      }}
    />
  );
};

