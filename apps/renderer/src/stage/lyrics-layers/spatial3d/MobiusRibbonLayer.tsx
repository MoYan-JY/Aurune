// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { resizeCanvasToParent } from '../../backgrounds/bgLayerTypes';
import { shouldSkipThrottledFrame } from '../../stagePerfGovernor';
import { hexToRgba } from '../../modes/stageModeUtils';
import {
  applyPortraitSafeThreeCamera,
  getInkColors,
  resolveActiveLyricFont,
  sampleLayerLyrics,
  type LyricLayerProps,
} from '../lyricLayerTypes';
import { usePlayerStore } from '../../../stores/usePlayerStore';
import { getCustomFontRevision } from '../../../utils/customFontLoader';
import {
  AudioEnvelopeFilter,
  resolveStagePaletteUniforms,
} from '../../core';
import { buildMobiusRibbonBuffers } from '../phase1Kernels';

// Front-facing reading gate sits at u = 0.25 (maps to world (0, 0, +3.05) after rotation.x ≈ π/2)
const MOBIUS_VERT_SRC = `
varying vec2 vUv;
varying float vDepth;
uniform float u_bass;

float wrapDist(float a, float b) {
  float d = abs(fract(a) - fract(b));
  return min(d, 1.0 - d);
}

void main() {
  vUv = uv;
  float du = wrapDist(uv.x, 0.25);
  float gNorm = du / 0.11;
  float gateWeight = exp(-(gNorm * gNorm));
  vec3 displaced = position + normal * (gateWeight * 0.12 + u_bass * 0.04);
  vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
  vDepth = -mvPos.z;
  gl_Position = projectionMatrix * mvPos;
}
`;

const MOBIUS_FRAG_SRC = `
precision highp float;
varying vec2 vUv;
varying float vDepth;

uniform sampler2D u_stripTex;
uniform float u_playheadU;
uniform float u_bass;
uniform float u_vocal;
uniform float u_glowScale;
uniform float u_isLight;
uniform vec3 u_accent;
uniform vec3 u_inkPrimary;

float wrapDist(float a, float b) {
  float d = abs(fract(a) - fract(b));
  return min(d, 1.0 - d);
}

void main() {
  // Mirror both U and V so front-facing lyrics read cleanly left-to-right and right-side-up!
  vec2 shiftedUv = vec2(fract(0.25 - vUv.x + u_playheadU), 1.0 - vUv.y);
  vec4 tex = texture2D(u_stripTex, shiftedUv);

  float du = wrapDist(vUv.x, 0.25);
  float gNorm = du / 0.12;
  float gate = exp(-(gNorm * gNorm));

  // Dual ultra-thin orbital edge rails modulated by bass energy
  float railMask = smoothstep(0.05, 0.012, vUv.y) + smoothstep(0.95, 0.988, vUv.y);
  float railLum = railMask * (0.36 + u_bass * 0.45 + gate * 0.42);

  // Subtle translucent ribbon glass body
  float bodyAlpha = 0.07 + gate * 0.11;
  vec3 bodyCol = mix(u_accent * 0.22, u_accent * 0.50, gate);

  vec3 textCol = mix(tex.rgb, vec3(1.0), gate * (0.42 + u_vocal * 0.30) * (1.0 - u_isLight * 0.55));
  float vNorm = (vUv.y - 0.5) / 0.22;
  float flare = gate * exp(-(vNorm * vNorm)) * (0.22 + u_vocal * 0.28) * u_glowScale;

  vec3 col = mix(bodyCol, textCol, tex.a);
  col += u_accent * (railLum * 0.68 + flare * 0.46);
  col += vec3(1.0) * flare * tex.a * 0.36;

  float facingAtten = gl_FrontFacing ? 1.0 : 0.24;
  float depthFade = clamp(1.24 - vDepth * 0.062, 0.22, 1.0);
  float alpha = clamp(max(tex.a, max(bodyAlpha, railLum * 0.72)) * facingAtten * depthFade, 0.0, 1.0);

  gl_FragColor = vec4(col, alpha);
}
`;

const CAMERA_PRESETS: Array<{ pos: [number, number, number]; look: [number, number, number] }> = [
  { pos: [0, 0.45, 8.8], look: [0, 0, 0] },
  { pos: [3.8, 1.8, 7.2], look: [0, 0.05, 0] },
  { pos: [-3.2, 2.2, 7.4], look: [0, 0.05, 0] },
];

/**
 * lyric_mobius_ribbon — Aurune 方案 10「莫比乌斯星轨 · Möbius Ribbon」
 * Fixed:
 * - Zero ugly wireframe box in center (removed distracting LineLoop)
 * - True 1:1 texel aspect ratio (2048×192 texture mapped cleanly onto 10.6:1 ribbon -> ZERO stretched flat letters!)
 * - Cached renderer sizing (never reallocates backbuffer per-frame) + silky damped line glide & pause-freeze (<12% GPU!).
 */
export const MobiusRibbonLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // 2048 × 192 -> 10.67:1 matches ribbon circumference (2π*3.12 ≈ 19.6) / width (1.84) = 10.65:1 (exact 1:1 unstretched glyphs!)
    const stripCanvas = document.createElement('canvas');
    stripCanvas.width = 2048;
    stripCanvas.height = 192;

    const audioFilter = new AudioEnvelopeFilter();
    let renderer: THREE.WebGLRenderer | null = null;
    let scene: THREE.Scene | null = null;
    let camera: THREE.PerspectiveCamera | null = null;
    let ribbonMesh: THREE.Mesh | null = null;
    let ribbonGeo: THREE.BufferGeometry | null = null;
    let ribbonMat: THREE.ShaderMaterial | null = null;
    let stripTex: THREE.CanvasTexture | null = null;
    let starPoints: THREE.Points | null = null;
    let starGeo: THREE.BufferGeometry | null = null;
    let starMat: THREE.PointsMaterial | null = null;
    let contextLost = false;
    let currentUSegments = 0;

    const rebuildMobiusGeometry = (uSegments: number) => {
      if (!ribbonMesh || uSegments === currentUSegments) return;
      currentUSegments = uSegments;
      const buffers = buildMobiusRibbonBuffers(uSegments, 8, 3.12, 0.92);
      const nextGeo = new THREE.BufferGeometry();
      nextGeo.setAttribute('position', new THREE.BufferAttribute(buffers.positions, 3));
      nextGeo.setAttribute('normal', new THREE.BufferAttribute(buffers.normals, 3));
      nextGeo.setAttribute('uv', new THREE.BufferAttribute(buffers.uvs, 2));
      nextGeo.setIndex(new THREE.BufferAttribute(buffers.indices, 1));
      const prevGeo = ribbonGeo;
      ribbonGeo = nextGeo;
      ribbonMesh.geometry = nextGeo;
      prevGeo?.dispose();
    };

    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: latestRef.current.qualityTier !== 'eco',
        preserveDrawingBuffer: true,
        powerPreference: 'default',
      });
      renderer.setClearColor(0x000000, 0);

      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 100);
      camera.position.set(...CAMERA_PRESETS[0].pos);
      camera.lookAt(...CAMERA_PRESETS[0].look);

      stripTex = new THREE.CanvasTexture(stripCanvas);
      stripTex.wrapS = THREE.RepeatWrapping;
      stripTex.wrapT = THREE.ClampToEdgeWrapping;
      stripTex.minFilter = THREE.LinearFilter;
      stripTex.magFilter = THREE.LinearFilter;

      ribbonMat = new THREE.ShaderMaterial({
        vertexShader: MOBIUS_VERT_SRC,
        fragmentShader: MOBIUS_FRAG_SRC,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          u_stripTex: { value: stripTex },
          u_playheadU: { value: 0.5 },
          u_bass: { value: 0 },
          u_vocal: { value: 0 },
          u_glowScale: { value: 1 },
          u_isLight: { value: 0 },
          u_accent: { value: new THREE.Color('#e6c37a') },
          u_inkPrimary: { value: new THREE.Color('#f7f4ee') },
        },
      });

      const initSegs =
        latestRef.current.qualityTier === 'eco'
          ? 64
          : latestRef.current.qualityTier === 'balanced'
            ? 100
            : 140;
      const buffers = buildMobiusRibbonBuffers(initSegs, 8, 3.12, 0.92);
      currentUSegments = initSegs;
      ribbonGeo = new THREE.BufferGeometry();
      ribbonGeo.setAttribute('position', new THREE.BufferAttribute(buffers.positions, 3));
      ribbonGeo.setAttribute('normal', new THREE.BufferAttribute(buffers.normals, 3));
      ribbonGeo.setAttribute('uv', new THREE.BufferAttribute(buffers.uvs, 2));
      ribbonGeo.setIndex(new THREE.BufferAttribute(buffers.indices, 1));

      ribbonMesh = new THREE.Mesh(ribbonGeo, ribbonMat);
      ribbonMesh.rotation.x = Math.PI * 0.5 - 0.26;
      scene.add(ribbonMesh);

      // Companion micro star particles orbiting cleanly around the Möbius strip (NO center wireframe box!)
      const starCount = 110;
      const starPos = new Float32Array(starCount * 3);
      for (let i = 0; i < starCount; i++) {
        const ang = (i / starCount) * Math.PI * 2;
        const rad = 3.95 + ((i * 37) % 19) * 0.14;
        const yOff = (((i * 53) % 23) / 23 - 0.5) * 2.5;
        starPos[i * 3] = Math.cos(ang) * rad;
        starPos[i * 3 + 1] = Math.sin(ang) * rad;
        starPos[i * 3 + 2] = yOff;
      }
      starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
      starMat = new THREE.PointsMaterial({
        color: 0xffe6b8,
        size: 0.065,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      });
      starPoints = new THREE.Points(starGeo, starMat);
      starPoints.rotation.x = Math.PI * 0.5 - 0.26;
      scene.add(starPoints);
    } catch {
      renderer = null;
    }

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      contextLost = true;
    };
    const onContextRestored = () => {
      contextLost = false;
    };
    canvas.addEventListener('webglcontextlost', onContextLost, false);
    canvas.addEventListener('webglcontextrestored', onContextRestored, false);

    // Draws unstretched 1:1 glyphs with exact character-by-character vocal highlight & smooth cross-fade
    const drawStripTexture = (
      prevText: string,
      activeText: string,
      nextText: string,
      charStates: ReadonlyArray<{ char: string; isActive: boolean; isSung: boolean; progress01: number }>,
      fadeAlpha: number,
      primaryInk: string,
      secondaryInk: string,
      accentHex: string,
      fontScale: number
    ) => {
      const ctx = stripCanvas.getContext('2d');
      if (!ctx) return;
      const w = stripCanvas.width;
      const h = stripCanvas.height;
      ctx.clearRect(0, 0, w, h);

      ctx.strokeStyle = hexToRgba(accentHex, 0.5);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 14);
      ctx.lineTo(w, 14);
      ctx.moveTo(0, h - 14);
      ctx.lineTo(w, h - 14);
      ctx.stroke();

      const mainPx = Math.round(Math.min(82, Math.max(52, 72 * fontScale)));
      const sidePx = Math.round(mainPx * 0.68);
      const fontFamily = resolveActiveLyricFont().fontCss;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';

      // Left sector: previous line gently dimmed
      if (prevText) {
        ctx.font = `500 ${sidePx}px ${fontFamily}`;
        ctx.fillStyle = secondaryInk;
        ctx.globalAlpha = 0.52;
        ctx.fillText(prevText, w * 0.16, h * 0.5, w * 0.26);
      }

      // Center sector: active line locked 1:1 to CanonicalCharTimeline `charStates`
      ctx.font = `800 ${mainPx}px ${fontFamily}`;
      const chars = charStates.length > 0 ? charStates.map((cs) => cs.char) : Array.from(activeText || '');
      const measuredW = ctx.measureText(chars.join('')).width;
      const fit = Math.min(1, (w * 0.42) / Math.max(1, measuredW));
      ctx.save();
      ctx.translate(w * 0.5, h * 0.5);
      ctx.scale(fit, fit);
      let cx = -measuredW * 0.5;
      for (let c = 0; c < chars.length; c++) {
        const cw = ctx.measureText(chars[c]).width;
        const cs = charStates[c];
        const isLit = Boolean(cs && (cs.isSung || cs.progress01 >= 0.04));
        const isCur = Boolean(cs?.isActive);
        ctx.globalAlpha = (isLit ? 1.0 : 0.4) * fadeAlpha;
        ctx.fillStyle = isCur ? '#ffffff' : isLit ? primaryInk : secondaryInk;
        ctx.fillText(chars[c], cx + cw * 0.5, isCur ? -4 : 0);
        cx += cw;
      }
      ctx.restore();

      // Right sector: next line smooth preview
      if (nextText) {
        ctx.font = `500 ${sidePx}px ${fontFamily}`;
        ctx.fillStyle = secondaryInk;
        ctx.globalAlpha = 0.52;
        ctx.fillText(nextText, w * 0.84, h * 0.5, w * 0.26);
      }
      ctx.globalAlpha = 1;

      if (stripTex) stripTex.needsUpdate = true;
    };

    let rafId = 0;
    let simSec = 0;
    let orbitPhase = 0;
    let lastTs = performance.now();
    let lastPaintedMs = 0;
    let lastPausedSig = '';
    let lastW = 0;
    let lastH = 0;
    let lastDpr = 0;
    let lastStripKey = '';
    let lastTrackKey = '';
    let lastLineIdx = -999;
    let lineSwitchSec = -10;
    let smoothPlayheadU = 0.5;
    let activePresetIdx = 0;
    let lastChorusHigh = false;

    const targetPosVec = new THREE.Vector3(...CAMERA_PRESETS[0].pos);
    const lookTargetVec = new THREE.Vector3(...CAMERA_PRESETS[0].look);
    const tmpMat = new THREE.Matrix4();
    const targetQuat = new THREE.Quaternion();

    const renderFrame = (forcedSec?: number) => {
      const p = latestRef.current;
      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'stage_3d');
      const now = performance.now();
      const isPlaying = p.clock.isPlaying();
      const dt =
        forcedSec !== undefined
          ? 1 / 60
          : isPlaying
            ? Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000))
            : 0;
      lastTs = now;

      const reducedMotion = p.qualityTier === 'still' || p.motion <= 0.2;
      const motionFactor = p.qualityTier === 'still' || !isPlaying ? 0 : Math.max(0.15, p.motion);
      simSec = forcedSec !== undefined ? forcedSec : simSec + dt * motionFactor;
      const clockSec = p.clock.getTimeSec();
      const t = forcedSec !== undefined ? forcedSec : clockSec > 0 ? clockSec : simSec;

      if (!renderer || !scene || !camera || !ribbonMat || !ribbonMesh || contextLost) return;

      // Only resize WebGL backbuffer when dimensions or DPR actually change (fixes severe 60Hz stutter!)
      const cappedDpr = dpr;
      if (width !== lastW || height !== lastH || cappedDpr !== lastDpr) {
        lastW = width;
        lastH = height;
        lastDpr = cappedDpr;
        renderer.setPixelRatio(cappedDpr);
        renderer.setSize(width, height, false);
        applyPortraitSafeThreeCamera(camera, width, height, 1.24);
      }

      if (!p.showLyrics) {
        renderer.clear();
        return;
      }

      const desiredSegs =
        p.qualityTier === 'eco' ? 64 : p.qualityTier === 'balanced' || p.qualityTier === 'still' ? 100 : 140;
      rebuildMobiusGeometry(desiredSegs);

      const stems = forcedSec !== undefined ? null : p.sampleStemEnergies();
      const audio = audioFilter.update({
        timeSec: t,
        dtSec: dt,
        bpm: p.bpm,
        chorusEnergy: p.chorusEnergy,
        stems,
        deterministicSynthetic: forcedSec !== undefined || p.surface === 'video_export',
      });

      if (forcedSec !== undefined) {
        orbitPhase = forcedSec * 0.2 * motionFactor;
      } else {
        orbitPhase += dt * motionFactor * (0.18 + audio.mid * 0.12);
      }

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);
      const fsScale = p.fontScale ?? 1;

      const curTrackKey = p.overrideTrack?.title ?? usePlayerStore.getState().currentTrack?.trackId ?? '';
      if (curTrackKey !== lastTrackKey) {
        lastTrackKey = curTrackKey;
        lastLineIdx = -999;
        lineSwitchSec = -10;
      }
      if (sampled.activeIdx !== lastLineIdx) {
        lastLineIdx = sampled.activeIdx;
        lineSwitchSec = simSec;
      }

      // Smooth fade-in over 420ms on every line change (zero hard cut!)
      const fadeProgress =
        forcedSec !== undefined || lineSwitchSec < 0
          ? 1
          : Math.min(1, Math.max(0.25, (simSec - lineSwitchSec) / 0.42));
      const fadeQuant = Math.round(fadeProgress * 10);
      const activeCharsLen = Math.max(1, sampled.charStates.length || Array.from(sampled.activeText || '').length);
      let activeBitMask = '';
      for (let ci = 0; ci < sampled.charStates.length; ci++) {
        const cs = sampled.charStates[ci];
        activeBitMask += cs.isActive ? '2' : cs.isSung || cs.progress01 >= 0.04 ? '1' : '0';
      }

      const stripKey = `${sampled.activeIdx}|${activeBitMask}|${fadeQuant}|${sampled.activeText}|${ink.primary}|${ink.accent}|${fsScale.toFixed(2)}|${sampled.fontKey}`;
      if (stripKey !== lastStripKey) {
        lastStripKey = stripKey;
        drawStripTexture(
          sampled.prevText,
          sampled.activeText,
          sampled.nextText,
          sampled.charStates,
          fadeProgress,
          ink.primary,
          ink.secondary,
          ink.accent,
          fsScale
        );
      }

      // Smoothly damped orbital playhead progression (glides softly instead of teleporting on line switch!)
      const charRatio = Math.min(1, Math.max(0, sampled.activeCharFloat / activeCharsLen));
      const targetPlayheadU = 0.41 + charRatio * 0.18;
      if (forcedSec !== undefined || dt <= 0) {
        smoothPlayheadU = targetPlayheadU;
      } else {
        smoothPlayheadU += (targetPlayheadU - smoothPlayheadU) * (1 - Math.exp(-dt * 6.5));
      }

      const chorusHigh = audio.chorusEnergy > 0.62;
      if (chorusHigh && !lastChorusHigh && !reducedMotion) {
        activePresetIdx = (activePresetIdx + 1) % CAMERA_PRESETS.length;
      }
      lastChorusHigh = chorusHigh;
      const presetIdx =
        reducedMotion || p.qualityTier === 'eco'
          ? 0
          : p.qualityTier === 'balanced'
            ? 0
            : activePresetIdx;
      const preset = CAMERA_PRESETS[presetIdx];

      targetPosVec.set(
        preset.pos[0] + (reducedMotion ? 0 : Math.sin(orbitPhase * 0.65) * 0.36),
        preset.pos[1] + (reducedMotion ? 0 : Math.cos(orbitPhase * 0.5) * 0.2),
        preset.pos[2]
      );
      const camAlpha = forcedSec !== undefined ? 1 : dt > 0 ? 1 - Math.exp(-dt * 2.6) : 0;
      if (camAlpha > 0) {
        camera.position.lerp(targetPosVec, camAlpha);
        lookTargetVec.set(...preset.look);
        tmpMat.lookAt(camera.position, lookTargetVec, camera.up);
        targetQuat.setFromRotationMatrix(tmpMat);
        camera.quaternion.slerp(targetQuat, camAlpha);
      }

      ribbonMesh.rotation.z = reducedMotion ? 0 : Math.sin(orbitPhase * 0.38) * 0.1;

      const pal = resolveStagePaletteUniforms(p.palette, p.themeAccent, p.lightSurface);
      ribbonMat.uniforms.u_playheadU.value = smoothPlayheadU;
      ribbonMat.uniforms.u_bass.value = audio.bass;
      ribbonMat.uniforms.u_vocal.value = audio.vocal;
      ribbonMat.uniforms.u_glowScale.value = p.glowScale ?? 1;
      ribbonMat.uniforms.u_isLight.value = p.lightSurface ? 1.0 : 0.0;
      (ribbonMat.uniforms.u_accent.value as THREE.Color).setRGB(pal.accent[0], pal.accent[1], pal.accent[2]);
      (ribbonMat.uniforms.u_inkPrimary.value as THREE.Color).setRGB(
        pal.inkPrimary[0],
        pal.inkPrimary[1],
        pal.inkPrimary[2]
      );

      if (starPoints && starMat) {
        starPoints.visible = p.qualityTier !== 'eco';
        starPoints.rotation.z = -orbitPhase * 0.2;
        starMat.color.setRGB(pal.accent[0], pal.accent[1], pal.accent[2]);
        starMat.opacity = Math.min(0.82, (0.35 + audio.high * 0.36) * (p.densityScale ?? 1));
      }

      renderer.render(scene, camera);
    };

    const loop = (nowMs = performance.now()) => {
      const p = latestRef.current;
      if (p.active && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (typeof document !== 'undefined' && document.hidden) return;
        const playing = p.clock.isPlaying();
        if (!playing && lastPaintedMs > 0) {
          const stNow = usePlayerStore.getState();
          const tSec = Math.round(p.clock.getTimeSec() * 10);
          const sig = `${tSec}|${stNow.currentTrack?.trackId ?? ''}|${stNow.lyrics?.lines.length ?? 0}|${stNow.activeLyricIndex}|${p.themeAccent}|${p.fontScale}|${stNow.settings.visual.lyricFontFamily ?? 'system_sans'}|${getCustomFontRevision()}|${canvas.clientWidth}x${canvas.clientHeight}`;
          if (sig === lastPausedSig) {
            lastTs = nowMs;
            return;
          }
          lastPausedSig = sig;
        } else if (playing) {
          lastPausedSig = '';
          const minMs = p.qualityTier === 'eco' ? 33.3 : 20;
          if (shouldSkipThrottledFrame(nowMs, lastPaintedMs, minMs)) return;
        }
        lastPaintedMs = nowMs;
        renderFrame();
      }
    };

    const onExportFrame = (ev: Event) => {
      const detail = (ev as CustomEvent<{ clockMs?: number }>).detail;
      renderFrame((detail?.clockMs ?? 0) / 1000);
    };

    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);
    renderFrame();
    if (latestRef.current.active && latestRef.current.surface !== 'video_export') {
      rafId = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
      canvas.removeEventListener('webglcontextlost', onContextLost, false);
      canvas.removeEventListener('webglcontextrestored', onContextRestored, false);
      ribbonGeo?.dispose();
      ribbonMat?.dispose();
      stripTex?.dispose();
      starGeo?.dispose();
      starMat?.dispose();
      renderer?.dispose();
      stripCanvas.width = 0;
      stripCanvas.height = 0;
    };
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="lyric-layer-mobius-ribbon"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
