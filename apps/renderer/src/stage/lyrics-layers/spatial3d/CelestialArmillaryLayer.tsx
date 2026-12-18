// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { parseHexRgb } from '../../modes/stageModeUtils';
import {
  applyPortraitSafeThreeCamera,
  getInkColors,
  resolveActiveLyricFont,
  sampleLayerLyrics,
  type LyricLayerProps, shouldSkipPausedLyricLayerFrame
} from '../lyricLayerTypes';
import { AudioEnvelopeFilter } from '../../core';
import { beatClockPublisher } from '../../../audio/playbackClock';
import { usePlayerStore } from '../../../stores/usePlayerStore';
import { resolveSmartDpr } from '../../stagePerfGovernor';
import { computeArmillaryRingTargets, slerpQuaternion, type Quat4 } from '../phase3Kernels';

const RING_VERT = `
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewPos;
void main() {
  vUv = uv;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vViewPos = -mvPos.xyz;
  vNormalView = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mvPos;
}
`;

const RING_FRAG = `
uniform sampler2D uTex;
uniform float uIsActive;
uniform float uVocal;
uniform float uChorus;
uniform vec3 uBrassCol;
uniform vec3 uAccent;
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewPos;

void main() {
  vec4 tex = texture2D(uTex, vUv);
  vec3 N = normalize(vNormalView);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(vViewPos);
  vec3 L = normalize(vec3(0.45, 0.72, 0.85));
  vec3 H = normalize(L + V);

  // Brushed brass / ivory-gold MatCap-like anisotropic specular response
  float brush = 0.9 + 0.1 * sin(vUv.y * 120.0);
  float diff = 0.45 + 0.55 * max(dot(N, L), 0.0);
  float spec = pow(max(dot(N, H), 0.0), 28.0) * 0.85;
  float rim = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0, 1.0), 2.2);

  vec3 metal = uBrassCol * brush * diff + vec3(1.0, 0.95, 0.82) * spec;
  metal += uAccent * rim * (0.35 + uChorus * 0.45);

  // Backlit molten-gold glyph transmission from central star core
  float glyphMask = tex.a;
  float activeGlow = tex.b;
  vec3 molten = mix(vec3(1.0, 0.94, 0.76), uAccent + vec3(0.35, 0.25, 0.08), 0.45);
  vec3 finalRgb = mix(metal * 0.58, molten * (1.15 + uVocal * 0.55 * activeGlow), glyphMask);

  float bandAlpha = mix(0.20, 0.96, clamp(glyphMask + smoothstep(0.43, 0.495, abs(vUv.y - 0.5)), 0.0, 1.0));
  bandAlpha *= mix(0.28, 1.0, uIsActive);
  if (!gl_FrontFacing) bandAlpha *= 0.24;

  gl_FragColor = vec4(finalRgb, clamp(bandAlpha, 0.0, 0.98));
}
`;

const STAR_CORE_VERT = `
varying vec3 vNormalView;
varying vec3 vViewPos;
void main() {
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vViewPos = -mvPos.xyz;
  vNormalView = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mvPos;
}
`;

const STAR_CORE_FRAG = `
uniform float uTime;
uniform float uBeat;
uniform vec3 uAccent;
varying vec3 vNormalView;
varying vec3 vViewPos;
void main() {
  vec3 N = normalize(vNormalView);
  vec3 V = normalize(vViewPos);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float coreGlow = pow(ndv, 1.6);
  float rim = pow(clamp(1.0 - ndv, 0.0, 1.0), 2.4);
  float shimmer = 0.92 + 0.08 * sin(uTime * 3.2 + ndv * 6.0);
  vec3 hot = vec3(1.0, 0.96, 0.85);
  vec3 gold = mix(vec3(0.92, 0.72, 0.34), uAccent, 0.5);
  vec3 col = mix(gold * 0.55, hot, coreGlow) * shimmer + gold * rim * (0.85 + uBeat * 0.45);
  float alpha = clamp(0.18 + coreGlow * 0.82 + rim * 0.35, 0.0, 0.96);
  gl_FragColor = vec4(col, alpha);
}
`;

const ROMAN_TICKS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

/**
 * lyric_celestial_armillary — Scheme 11「浑天星仪 · Celestial Armillary」
 * Three.js 2–4 nested open-ended brushed-brass/ivory-gold armillary rings with Roman numerals,
 * 420ms quaternion slerp gyro alignment on phrase change, backlit molten-gold word glow from
 * the pulsing central star core, and chorus Planetary Alignment flattening.
 */
export const CelestialArmillaryLayer: React.FC<LyricLayerProps> = (props) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const audioFilter = new AudioEnvelopeFilter();
    const ringCount = props.qualityTier === 'ultra' ? 4 : props.qualityTier === 'balanced' ? 3 : 2;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: props.qualityTier !== 'eco',
        premultipliedAlpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      renderer = null;
    }
    if (!renderer) return;

    renderer.setClearColor(0x000000, 0);
    renderer.domElement.dataset.testid = 'lyric-layer-celestial-armillary';
    renderer.domElement.style.position = 'absolute';
    renderer.domElement.style.inset = '0';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.pointerEvents = 'none';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 60);
    camera.position.set(0, 0.42, 8.6);

    // Central pulsing volumetric star core with limb-darkening & soft golden corona
    const coreGeo = new THREE.SphereGeometry(0.42, 36, 36);
    const coreMat = new THREE.ShaderMaterial({
      vertexShader: STAR_CORE_VERT,
      fragmentShader: STAR_CORE_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uBeat: { value: 0 },
        uAccent: { value: new THREE.Color(props.themeAccent || '#e6c37a') },
      },
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    scene.add(coreMesh);

    interface RingEntry {
      geo: THREE.CylinderGeometry;
      mat: THREE.ShaderMaterial;
      mesh: THREE.Mesh;
      canvas: HTMLCanvasElement;
      ctx: CanvasRenderingContext2D | null;
      tex: THREE.CanvasTexture;
      radius: number;
      height: number;
      currentQuat: Quat4;
      lastTextKey: string;
    }

    const rings: RingEntry[] = [];
    for (let i = 0; i < ringCount; i++) {
      const radius = 2.15 + i * 0.52;
      const height = 0.92 - i * 0.05;
      const geo = new THREE.CylinderGeometry(radius, radius, height, 96, 1, true);
      // Align texture u=0.25 dead-center facing +Z camera (CylinderGeometry defaults u=0 at +Z)
      geo.rotateY(-Math.PI * 0.5);
      const canvas = document.createElement('canvas');
      canvas.width = 2048;
      canvas.height = 256;
      const ctx = canvas.getContext('2d');
      const tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = THREE.RepeatWrapping;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;

      const mat = new THREE.ShaderMaterial({
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
        uniforms: {
          uTex: { value: tex },
          uIsActive: { value: i === 0 ? 1 : 0 },
          uVocal: { value: 0.4 },
          uChorus: { value: 0.2 },
          uBrassCol: { value: new THREE.Color('#c8a25a') },
          uAccent: { value: new THREE.Color(props.themeAccent || '#e6c37a') },
        },
      });
      const mesh = new THREE.Mesh(geo, mat);
      scene.add(mesh);
      rings.push({
        geo,
        mat,
        mesh,
        canvas,
        ctx,
        tex,
        radius,
        height,
        currentQuat: [0, 0, 0, 1],
        lastTextKey: '',
      });
    }

    // Optional celestial constellation star points (ultra tier)
    let starGeo: THREE.BufferGeometry | null = null;
    let starMat: THREE.PointsMaterial | null = null;
    if (props.qualityTier === 'ultra') {
      const count = 120;
      const pts = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const theta = ((i * 2.39996) % (Math.PI * 2));
        const phi = Math.acos(1 - (2 * (i + 0.5)) / count);
        const r = 4.6 + (i % 5) * 0.35;
        pts[i * 3] = r * Math.sin(phi) * Math.cos(theta);
        pts[i * 3 + 1] = r * Math.cos(phi);
        pts[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      }
      starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
      starMat = new THREE.PointsMaterial({
        color: '#f3d99d',
        size: 0.055,
        transparent: true,
        opacity: 0.65,
      });
      scene.add(new THREE.Points(starGeo, starMat));
    }

    const paintRingTexture = (
      entry: RingEntry,
      text: string,
      progress: number,
      showLyrics: boolean,
      fontScale: number
    ) => {
      const ctx = entry.ctx;
      if (!ctx) return;
      const w = entry.canvas.width;
      const h = entry.canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Top & bottom meridian rails + Roman degree graduations
      ctx.strokeStyle = 'rgba(255, 240, 200, 0.85)';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(0, 14);
      ctx.lineTo(w, 14);
      ctx.moveTo(0, h - 14);
      ctx.lineTo(w, h - 14);
      ctx.stroke();

      ctx.font = '600 18px "Times New Roman", serif';
      ctx.fillStyle = 'rgba(255, 232, 180, 0.78)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let k = 0; k < 12; k++) {
        const x = (k / 12) * w + w / 24;
        ctx.fillText(ROMAN_TICKS[k], x, 34);
        ctx.fillRect(x - 1, h - 30, 2, 14);
      }

      if (showLyrics && text.trim()) {
        // Exact geometric aspect compensation: pre-scale X by texAspect / cylinderAspect so CJK
        // characters wrap around the 3D cylinder with 1:1 un-squashed natural serif proportions!
        const texAspect = w / h;
        const cylAspect = (2 * Math.PI * entry.radius) / Math.max(0.2, entry.height);
        const aspectCompX = Math.max(0.28, Math.min(1.0, texAspect / cylAspect));

        const px = Math.round(Math.min(126, 108 * Math.max(0.75, Math.min(1.45, fontScale))));
        ctx.font = `700 ${px}px ${resolveActiveLyricFont().fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        // Repeat twice around the ring circumference (u=0.25 front, u=0.75 back)
        for (const cx of [w * 0.25, w * 0.75]) {
          const chars = Array.from(text);
          const rawWidths = chars.map((ch) => (ctx.measureText(ch).width + 10) * aspectCompX);
          const totalW = rawWidths.reduce((a, b) => a + b, 0);
          const fitScale = Math.min(1, (w * 0.36) / Math.max(1, totalW));
          let curX = cx - (totalW * fitScale) * 0.5;
          const activeCharIdx = Math.floor(progress * chars.length);

          chars.forEach((ch, idx) => {
            const isLit = idx <= activeCharIdx;
            const isCurrent = idx === activeCharIdx;
            const slotW = rawWidths[idx] * fitScale;
            ctx.save();
            ctx.translate(curX + slotW * 0.5, h * 0.54);
            ctx.scale(aspectCompX * fitScale, fitScale);
            ctx.fillStyle = isCurrent
              ? 'rgba(255, 255, 255, 1.0)'
              : isLit
                ? 'rgba(255, 238, 200, 0.96)'
                : 'rgba(255, 220, 160, 0.48)';
            ctx.fillText(ch, 0, 0);
            ctx.restore();
            curX += slotW;
          });
        }
      }

      entry.tex.needsUpdate = true;
    };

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
    let lastWidth = 0;
    let lastHeight = 0;
    let lastDpr = 0;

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
      if (w !== lastWidth || h !== lastHeight || dpr !== lastDpr) {
        lastWidth = w;
        lastHeight = h;
        lastDpr = dpr;
        renderer.setPixelRatio(dpr);
        renderer.setSize(w, h, false);
        applyPortraitSafeThreeCamera(camera, w, h, 1.18);
      }

      const isExport = p.surface === 'video_export' || forcedSec !== undefined;
      const tSec = forcedSec ?? p.clock.getTimeSec();
      let dt: number;
      if (isExport) {
        dt = lastSimSec > 0 ? Math.max(0.001, Math.min(0.05, Math.abs(tSec - lastSimSec) || 1 / exportFps)) : 1 / exportFps;
        simSec = tSec;
      } else {
        const nowMs = performance.now();
        dt = Math.max(0.001, Math.min(0.05, (nowMs - lastWallMs) / 1000));
        lastWallMs = nowMs;
        if (p.clock.isPlaying()) { simSec += dt * Math.max(0.25, p.motion); }
      }
      lastSimSec = tSec;

      const reducedMotion = p.motion < 0.35;
      const rtMetrics = !isExport && p.clock.isPlaying() ? usePlayerStore.getState().sampleAudioMetrics?.() : null;
      const env = audioFilter.update({
        dtSec: dt,
        timeSec: tSec,
        bpm: p.bpm,
        chorusEnergy: p.chorusEnergy,
        fftBins: rtMetrics?.bins ?? null,
        sampleRate: rtMetrics?.sampleRate,
        fftSize: rtMetrics?.fftSize,
        stems: p.sampleStemEnergies?.(),
        beatClock: !isExport && p.clock.isPlaying() ? beatClockPublisher.sample(p.clock) : null,
        deterministicSynthetic: isExport,
      });

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const activeRingIdx = Math.max(0, sampled.activeIdx) % ringCount;
      const targets = computeArmillaryRingTargets(
        ringCount,
        activeRingIdx,
        p.chorusEnergy,
        simSec,
        reducedMotion
      );

      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);
      const [ar, ag, ab] = parseHexRgb(ink.accent);
      const slerpStep = isExport ? 1 : 1 - Math.exp(-dt / 0.14); // ~420ms gyro settle

      // Pulse central volumetric star core gently with the groove
      const armBeat = Math.max(env.beatImpulse, (env.bassFlux ?? 0) * 0.72);
      const coreScale = 0.92 + armBeat * 0.16 + env.bass * 0.07 + p.chorusEnergy * 0.12;
      coreMesh.scale.setScalar(coreScale);
      coreMat.uniforms.uTime.value = simSec;
      coreMat.uniforms.uBeat.value = armBeat * 0.72;
      (coreMat.uniforms.uAccent.value as THREE.Color).setRGB(ar / 255, ag / 255, ab / 255);

      for (let i = 0; i < rings.length; i++) {
        const ring = rings[i];
        const target = targets[i];
        ring.currentQuat = slerpQuaternion(ring.currentQuat, target.quaternion, slerpStep);
        ring.mesh.quaternion.set(
          ring.currentQuat[0],
          ring.currentQuat[1],
          ring.currentQuat[2],
          ring.currentQuat[3]
        );
        // Vernier degree progression on beat
        const ringText =
          i === activeRingIdx
            ? sampled.activeText
            : i === (activeRingIdx + 1) % ringCount
              ? sampled.nextText || sampled.trackTitle
              : sampled.prevText || sampled.trackArtist;
        const progressBucket = Math.round((i === activeRingIdx ? sampled.lineProgress : 0.5) * 60);
        const textKey = `${ringText}|${i === activeRingIdx ? sampled.timingRev : 'bg'}|${progressBucket}|${p.showLyrics}|${Math.round((p.fontScale || 1) * 10)}|${sampled.fontKey}`;
        if (textKey !== ring.lastTextKey) {
          ring.lastTextKey = textKey;
          paintRingTexture(
            ring,
            ringText,
            i === activeRingIdx ? sampled.lineProgress : 0.5,
            p.showLyrics,
            p.fontScale || 1
          );
        }

        ring.mat.uniforms.uIsActive.value = i === activeRingIdx ? 1.0 : 0.0;
        ring.mat.uniforms.uVocal.value = env.vocal;
        ring.mat.uniforms.uChorus.value = p.chorusEnergy;
        (ring.mat.uniforms.uAccent.value as THREE.Color).setRGB(ar / 255, ag / 255, ab / 255);
      }

      // Gentle celestial camera orbit
      const camAng = Math.sin(simSec * 0.16) * (reducedMotion ? 0.06 : 0.22);
      camera.position.set(Math.sin(camAng) * 8.2, 0.35 + Math.cos(simSec * 0.18) * 0.25, Math.cos(camAng) * 8.2);
      camera.lookAt(0, 0, 0);

      renderer.render(scene, camera);
    };

    const pauseGate = { painted: false, sig: '' };
    const loop = () => {
      const p = latestRef.current;
      if (p.active && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (shouldSkipPausedLyricLayerFrame(null, p, pauseGate)) return;
        renderFrame();
      }
    };

    const onExportFrame = (ev: Event) => {
      const detail = (ev as CustomEvent<{ clockMs?: number; fps?: number }>).detail;
      renderFrame((detail?.clockMs ?? 0) / 1000, detail?.fps || 60);
    };

    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);
    renderFrame();
    if (latestRef.current.active && latestRef.current.surface !== 'video_export') {
      rafId = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
      renderer?.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer?.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      coreGeo.dispose();
      coreMat.dispose();
      for (const r of rings) {
        r.geo.dispose();
        r.mat.dispose();
        r.tex.dispose();
      }
      starGeo?.dispose();
      starMat?.dispose();
      renderer?.dispose();
      if (renderer?.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [props.active, props.surface, props.qualityTier]);

  return (
    <div
      ref={hostRef}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    />
  );
};
