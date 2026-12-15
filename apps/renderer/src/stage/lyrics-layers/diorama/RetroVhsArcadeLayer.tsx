// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { parseHexRgb } from '../../modes/stageModeUtils';
import { applyPortraitSafeThreeCamera, getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from '../lyricLayerTypes';
import { AudioEnvelopeFilter, evaluateTokenStates, tokenizeSampledLyricState, type LyricToken } from '../../core';
import { usePlayerStore } from '../../../stores/usePlayerStore';
import { resolveSmartDpr } from '../../stagePerfGovernor';
import { buildCrtWallLayout, evaluateVhsTrackingNoise } from '../phase3Kernels';

const CRT_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CRT_FRAG = `
uniform sampler2D uTex;
uniform vec4 uUvRect;
uniform float uTime;
uniform float uTracking;
uniform float uVocal;
uniform float uRoleMode; // 0: wall_main, 1: glyph_closeup, 2: oscilloscope, 3: smpte_bars, 4: cover_spin
uniform float uBeat;
uniform vec3 uAccent;
varying vec2 vUv;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  // Subtle spherical convex CRT glass curvature (gentler on hero lyric screen for crisp readability)
  vec2 c = vUv * 2.0 - 1.0;
  float r2 = dot(c, c);
  float curveK = uRoleMode < 0.5 ? 0.06 : 0.12;
  vec2 curved = c * (1.0 + curveK * r2) * 0.5 + 0.5;
  if (curved.x < 0.0 || curved.x > 1.0 || curved.y < 0.0 || curved.y > 1.0) {
    gl_FragColor = vec4(0.04, 0.04, 0.05, 0.96);
    return;
  }

  // Subtle VHS horizontal tracking tear on line switch / heavy bass
  float tearBand = smoothstep(0.0, 0.12, abs(fract(curved.y - uTime * 1.4) - 0.5));
  float tearScale = uRoleMode < 0.5 ? 0.028 : 0.065;
  float tearShift = (1.0 - tearBand) * uTracking * tearScale * sin(curved.y * 72.0 + uTime * 28.0);
  vec2 uv = vec2(clamp(curved.x + tearShift, 0.0, 1.0), curved.y);

  vec3 col = vec3(0.04, 0.05, 0.07);
  if (uRoleMode < 0.5) {
    // Sub-UV slice of unified lyric wall texture with RGB phosphor split
    vec2 tileUv = vec2(
      mix(uUvRect.x, uUvRect.z, uv.x),
      mix(uUvRect.y, uUvRect.w, uv.y)
    );
    float chroma = 0.0025 + uTracking * 0.008;
    float r = texture2D(uTex, vec2(clamp(tileUv.x + chroma, 0.0, 1.0), tileUv.y)).r;
    float g = texture2D(uTex, tileUv).g;
    float b = texture2D(uTex, vec2(clamp(tileUv.x - chroma, 0.0, 1.0), tileUv.y)).b;
    col = vec3(r, g, b) * (1.05 + uVocal * 0.35);
  } else if (uRoleMode < 1.5) {
    // Close-up center crop of main lyric canvas
    vec2 zoomUv = (uv - 0.5) * 0.48 + 0.5;
    col = texture2D(uTex, zoomUv).rgb * 1.15;
  } else if (uRoleMode < 2.5) {
    // Real-time green CRT oscilloscope trace
    float waveY = 0.5 + 0.24 * sin(uv.x * 16.0 + uTime * 7.0) * (0.4 + uVocal * 0.8)
                      + 0.12 * cos(uv.x * 34.0 - uTime * 11.0) * (0.3 + uBeat * 0.7);
    float d = abs(uv.y - waveY);
    float trace = exp(-(d * d) * 420.0);
    col = vec3(0.02, 0.09, 0.05) + vec3(0.25, 1.0, 0.52) * trace * 1.4;
  } else if (uRoleMode < 3.5) {
    // SMPTE color bars test card (flashes on heavy beat)
    float bar = floor(uv.x * 7.0);
    vec3 c0 = vec3(0.85, 0.85, 0.85);
    vec3 c1 = vec3(0.85, 0.85, 0.12);
    vec3 c2 = vec3(0.12, 0.82, 0.85);
    vec3 c3 = vec3(0.14, 0.82, 0.22);
    vec3 c4 = vec3(0.82, 0.16, 0.82);
    vec3 c5 = vec3(0.86, 0.14, 0.16);
    vec3 c6 = vec3(0.16, 0.22, 0.86);
    col = bar < 0.5 ? c0 : bar < 1.5 ? c1 : bar < 2.5 ? c2 : bar < 3.5 ? c3 : bar < 4.5 ? c4 : bar < 5.5 ? c5 : c6;
    col *= (0.68 + uBeat * 0.42);
  } else {
    // Rotating neon vinyl / accent radar disc
    vec2 dp = uv - 0.5;
    float rad = length(dp);
    float ang = atan(dp.y, dp.x) + uTime * 1.8;
    float rings = smoothstep(0.03, 0.0, abs(fract(rad * 8.0) - 0.5));
    float spoke = smoothstep(0.15, 0.0, abs(sin(ang * 2.0))) * smoothstep(0.42, 0.08, rad);
    col = vec3(0.05, 0.03, 0.08) + uAccent * (rings * 0.45 + spoke * 0.75);
  }

  // CRT scanlines + phosphor subpixel grille + snow tracking static
  float scan = 0.84 + 0.16 * sin(curved.y * 260.0 + uTime * 8.0);
  float snow = hash12(floor(curved * 96.0) + fract(uTime * 19.0)) * uTracking * 0.48;
  float vig = clamp(1.0 - r2 * 0.32, 0.25, 1.0);
  col = (col * scan + vec3(snow)) * vig;

  // Convex glass specular highlight
  vec2 gOff = curved - vec2(0.28, 0.76);
  float glassSpec = exp(-dot(gOff, gOff) * 14.0) * 0.14;
  col += vec3(0.75, 0.92, 1.0) * glassSpec;

  gl_FragColor = vec4(col, 0.98);
}
`;

function formatVhsTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

/**
 * lyric_retro_vhs_arcade — Scheme 15「霓虹音像店 · Retro VHS Arcade」
 * Three.js stacked 9–16 unit CRT monitor television wall (`eco`: flat 3×3 2D grid) where
 * central monitors seamlessly map sub-UV slices of one offscreen lyric canvas, flanked by
 * live green oscilloscope, close-up glyph, and SMPTE color bar monitors with VHS tracking tear.
 */
export const RetroVhsArcadeLayer: React.FC<LyricLayerProps> = (props) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const audioFilter = new AudioEnvelopeFilter();
    const layout = buildCrtWallLayout(props.qualityTier);
    const isEco = props.qualityTier === 'eco';

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: !isEco,
        premultipliedAlpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      renderer = null;
    }
    if (!renderer) return;

    renderer.setClearColor(0x000000, 0);
    renderer.domElement.dataset.testid = 'lyric-layer-retro-vhs-arcade';
    renderer.domElement.style.position = 'absolute';
    renderer.domElement.style.inset = '0';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.pointerEvents = 'none';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.1, 60);
    camera.position.set(0, 0.15, isEco ? 7.6 : 7.2);

    const wallCanvas = document.createElement('canvas');
    wallCanvas.width = 1440;
    wallCanvas.height = 720;
    const wallCtx = wallCanvas.getContext('2d');
    const wallTex = new THREE.CanvasTexture(wallCanvas);
    wallTex.minFilter = THREE.LinearFilter;
    wallTex.magFilter = THREE.LinearFilter;

    const casingGeo = new THREE.BoxGeometry(1, 1, 0.42);
    const casingMat = new THREE.MeshBasicMaterial({ color: '#14161c' });
    const screenGeo = new THREE.PlaneGeometry(0.88, 0.84);

    interface MonitorNode {
      role: (typeof layout)[number]['role'];
      screenMat: THREE.ShaderMaterial;
      group: THREE.Group;
    }

    const monitorNodes: MonitorNode[] = [];
    const roleMap: Record<(typeof layout)[number]['role'], number> = {
      wall_main: 0,
      glyph_closeup: 1,
      oscilloscope: 2,
      smpte_bars: 3,
      cover_spin: 4,
    };

    for (let i = 0; i < layout.length; i++) {
      const spec = layout[i];
      const group = new THREE.Group();
      if (isEco) {
        group.position.set(spec.x, spec.y, 0);
        group.rotation.y = 0;
      } else {
        group.position.set(spec.x, spec.y, spec.z);
        group.rotation.y = spec.yawRad;
      }

      if (!isEco) {
        const box = new THREE.Mesh(casingGeo, casingMat);
        box.scale.set(spec.width, spec.height, 1);
        box.position.z = -0.22;
        group.add(box);
      }

      const screenMat = new THREE.ShaderMaterial({
        vertexShader: CRT_VERT,
        fragmentShader: CRT_FRAG,
        transparent: true,
        uniforms: {
          uTex: { value: wallTex },
          uUvRect: { value: new THREE.Vector4(...spec.uvRect) },
          uTime: { value: 0 },
          uTracking: { value: 0 },
          uVocal: { value: 0.4 },
          uRoleMode: { value: roleMap[spec.role] },
          uBeat: { value: 0 },
          uAccent: { value: new THREE.Color(props.themeAccent || '#e6c37a') },
        },
      });
      const screen = new THREE.Mesh(screenGeo, screenMat);
      const inset = spec.role === 'wall_main' ? 0.94 : 0.90;
      screen.scale.set(spec.width * inset, spec.height * inset, 1);
      group.add(screen);
      scene.add(group);
      monitorNodes.push({ role: spec.role, screenMat, group });
    }

    // No opaque floor slab blocking orthogonal background layers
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
    let cachedLineKey = '';
    let cachedTokens: LyricToken[] = [];
    let lineCutSimSec = -10;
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
        applyPortraitSafeThreeCamera(camera, w, h, 1.32);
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
      const env = audioFilter.update({
        dtSec: dt,
        timeSec: tSec,
        bpm: p.bpm,
        chorusEnergy: p.chorusEnergy,
        stems: p.sampleStemEnergies?.(),
        deterministicSynthetic: isExport,
      });

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const lineKey = `${sampled.activeIdx}|${sampled.activeText}|${sampled.timingRev}|${sampled.fontKey}`;
      const activeLineObj = sampled.activeIdx >= 0 ? sampled.lines[sampled.activeIdx] : null;
      if (lineKey !== cachedLineKey) {
        cachedLineKey = lineKey;
        cachedTokens = tokenizeSampledLyricState(sampled, { chorusEnergy: p.chorusEnergy });
        lineCutSimSec = simSec;
      }

      const cutElapsedSec =
        isExport && activeLineObj
          ? Math.max(0, (sampled.effectiveMs - activeLineObj.startMs) / 1000)
          : Math.max(0, simSec - lineCutSimSec);
      const trackingNoise = evaluateVhsTrackingNoise(
        cutElapsedSec,
        env.bass,
        reducedMotion
      );

      // Paint unified wall lyric canvas (`texWall`)
      if (wallCtx) {
        wallCtx.fillStyle = '#070812';
        wallCtx.fillRect(0, 0, wallCanvas.width, wallCanvas.height);

        // Top-right fluorescent green VHS OSD (`PLAY ▶ 02:45 / HI-FI STEREO`)
        wallCtx.font = '700 26px "JetBrains Mono", "Consolas", monospace';
        wallCtx.fillStyle = '#48ff7a';
        wallCtx.textAlign = 'right';
        wallCtx.textBaseline = 'top';
        wallCtx.fillText(`PLAY ▶ ${formatVhsTime(tSec)}  HI-FI STEREO`, wallCanvas.width - 36, 26);

        wallCtx.textAlign = 'left';
        wallCtx.fillStyle = '#ff4ec6';
        wallCtx.fillText(`AURUNE VHS · CH-${String((Math.max(0, sampled.activeIdx) % 12) + 1).padStart(2, '0')}`, 36, 26);

        if (p.showLyrics && sampled.activeText.trim()) {
          const fsScale = Math.max(0.7, Math.min(1.6, p.fontScale || 1));
          const basePx = Math.round(136 * fsScale);
          const tokenStates = evaluateTokenStates(cachedTokens, sampled.effectiveMs);
          const items = tokenStates.length
            ? tokenStates
            : [
                {
                  token: {
                    id: 'fb',
                    text: sampled.activeText,
                    charStartIdx: 0,
                    startMs: sampled.effectiveMs,
                    endMs: sampled.effectiveMs + 2000,
                    durationMs: 2000,
                    tier: 'hero' as const,
                    weight: 1,
                    preferredDir: 'horizontal' as const,
                    chars: [],
                  },
                  isActive: true,
                  isSung: false,
                  progress: sampled.lineProgress,
                  anticipationProgress: 1,
                  sinceActivationMs: 0,
                },
              ];

          wallCtx.save();
          wallCtx.textAlign = 'left';
          wallCtx.textBaseline = 'middle';
          const measured = items.map((st) => {
            const px = Math.round(basePx * (st.token.tier === 'hero' ? 1.18 : 0.94));
            wallCtx.font = `900 ${px}px ${sampled.fontCss}`;
            const wTxt = wallCtx.measureText(st.token.text).width + px * 0.1;
            return { st, px, wTxt };
          });
          const totalW = measured.reduce((a, b) => a + b.wTxt, 0);
          const fitScale = Math.min(1, (wallCanvas.width * 0.88) / Math.max(1, totalW));

          wallCtx.translate(wallCanvas.width * 0.5, wallCanvas.height * 0.5);
          wallCtx.scale(fitScale, fitScale);
          let curX = -totalW * 0.5;
          for (const m of measured) {
            wallCtx.font = `900 ${m.px}px ${sampled.fontCss}`;
            wallCtx.fillStyle = m.st.isActive
              ? '#ffffff'
              : m.st.isSung
                ? '#4ef6ff'
                : 'rgba(255, 110, 210, 0.55)';
            wallCtx.fillText(m.st.token.text, curX, 0);
            curX += m.wTxt;
          }
          wallCtx.restore();

          if (sampled.translation) {
            wallCtx.font = `600 32px ${sampled.fontCss}`;
            wallCtx.textAlign = 'center';
            wallCtx.textBaseline = 'middle';
            wallCtx.fillStyle = '#ffe56b';
            wallCtx.fillText(sampled.translation, wallCanvas.width * 0.5, wallCanvas.height * 0.82, wallCanvas.width * 0.86);
          }
        }
        wallTex.needsUpdate = true;
      }

      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);
      const [ar, ag, ab] = parseHexRgb(ink.accent);

      for (let i = 0; i < monitorNodes.length; i++) {
        const node = monitorNodes[i];
        node.screenMat.uniforms.uTime.value = simSec + i * 0.13;
        node.screenMat.uniforms.uTracking.value = trackingNoise;
        node.screenMat.uniforms.uVocal.value = env.vocal;
        node.screenMat.uniforms.uBeat.value = env.beatImpulse;
        (node.screenMat.uniforms.uAccent.value as THREE.Color).setRGB(ar / 255, ag / 255, ab / 255);
      }

      // Gentle arcade dolly cruise in front of TV wall
      const cruise = reducedMotion || isEco ? 0 : 1;
      camera.position.set(
        Math.sin(simSec * 0.24) * 0.85 * cruise,
        0.15 + Math.cos(simSec * 0.19) * 0.24 * cruise,
        (isEco ? 7.6 : 7.2) - Math.sin(simSec * 0.15) * 0.45 * cruise
      );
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
      casingGeo.dispose();
      casingMat.dispose();
      screenGeo.dispose();
      for (const m of monitorNodes) {
        m.screenMat.dispose();
      }
      wallTex.dispose();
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
