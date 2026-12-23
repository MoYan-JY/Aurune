// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import {
  applyPortraitSafeThreeCamera,
  sampleLayerLyrics,
  shouldSkipPausedLyricLayerFrame,
  type LyricLayerProps,
} from '../lyricLayerTypes';
import { AudioEnvelopeFilter, evaluateTokenStates, tokenizeSampledLyricState, type LyricToken } from '../../core';
import { usePlayerStore } from '../../../stores/usePlayerStore';
import { resolveSmartDpr, resolveTargetFrameIntervalMs, shouldSkipThrottledFrame } from '../../stagePerfGovernor';
import {
  buildUkiyoeScreenPanels,
  computeGoldLeafSheen,
  evaluateVermilionSealStamp,
} from '../phase3Kernels';

const SCREEN_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SCREEN_FRAG = `
uniform sampler2D uTex;
uniform vec2 uSliceU;
uniform float uSheen;
uniform float uTime;
uniform float uTransparentBg;
varying vec2 vUv;

void main() {
  vec2 texUv = vec2(mix(uSliceU.x, uSliceU.y, vUv.x), vUv.y);
  vec4 c = texture2D(uTex, texUv);

  // Square gold-leaf foil tiling seam grid + warm anisotropic directional sheen
  vec2 tile = fract(vec2(vUv.x * 4.0, vUv.y * 8.0));
  float seam = smoothstep(0.03, 0.0, min(tile.x, tile.y)) + smoothstep(0.97, 1.0, max(tile.x, tile.y));
  vec3 goldLeaf = vec3(0.84, 0.70, 0.36) * (0.9 + 0.25 * uSheen);
  goldLeaf += vec3(1.0, 0.92, 0.65) * (uSheen * 0.32 * (0.5 + 0.5 * sin(vUv.y * 9.0 + uTime * 0.6)));
  goldLeaf -= vec3(0.12, 0.09, 0.04) * clamp(seam, 0.0, 1.0);

  // Dark lacquered wooden frame border on top/bottom edges
  float border = step(vUv.y, 0.032) + step(0.968, vUv.y);

  if (uTransparentBg > 0.5) {
    // Transparent export: keep ink calligraphy + vermilion seal + subtle gold dust aura
    float inkAlpha = c.a;
    if (inkAlpha < 0.02) discard;
    gl_FragColor = vec4(c.rgb * (1.0 + uSheen * 0.18), inkAlpha);
    return;
  }

  vec3 paperCol = mix(goldLeaf, vec3(0.14, 0.09, 0.07), clamp(border, 0.0, 1.0));
  vec3 finalRgb = mix(paperCol, c.rgb, clamp(c.a, 0.0, 1.0));
  gl_FragColor = vec4(finalRgb, 0.96);
}
`;

/**
 * lyric_ukiyoe_screen — Scheme 16「浮世折屏 · Ukiyo-e Folding Screen」
 * Three.js 6-panel zig-zag gold-leaf folding screen (`eco`: flattened 2D scroll) with classical
 * right-to-left vertical calligraphy ink strokes (dry-brush feibai texture), 140ms vermilion
 * hanko seal stamp on hero tokens, flowing ukiyo-e clouds/waves, and drifting gold-leaf / maple flakes.
 */
export const UkiyoeScreenLayer: React.FC<LyricLayerProps> = (props) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const audioFilter = new AudioEnvelopeFilter();
    const panelsSpec = buildUkiyoeScreenPanels(props.qualityTier, 0.28, 1.28, 3.1);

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
    renderer.domElement.dataset.testid = 'lyric-layer-ukiyoe-screen';
    renderer.domElement.style.position = 'absolute';
    renderer.domElement.style.inset = '0';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.pointerEvents = 'none';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.1, 50);
    camera.position.set(0, 0.05, 6.4);

    // Unified 6-panel calligraphy artwork texture (1440x720 crisp & GPU-efficient)
    const scrollCanvas = document.createElement('canvas');
    scrollCanvas.width = 1440;
    scrollCanvas.height = 720;
    const scrollCtx = scrollCanvas.getContext('2d');
    const scrollTex = new THREE.CanvasTexture(scrollCanvas);
    scrollTex.minFilter = THREE.LinearFilter;
    scrollTex.magFilter = THREE.LinearFilter;

    const panelGeo = new THREE.PlaneGeometry(1.28, 3.1);
    const panelMats: THREE.ShaderMaterial[] = [];

    for (const spec of panelsSpec) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: SCREEN_VERT,
        fragmentShader: SCREEN_FRAG,
        transparent: true,
        side: THREE.DoubleSide,
        uniforms: {
          uTex: { value: scrollTex },
          uSliceU: { value: new THREE.Vector2(spec.u0, spec.u1) },
          uSheen: { value: 0.5 },
          uTime: { value: 0 },
          uTransparentBg: { value: props.transparentBg ? 1 : 0 },
        },
      });
      const mesh = new THREE.Mesh(panelGeo, mat);
      mesh.position.set(spec.centerX, 0, spec.centerZ);
      mesh.rotation.y = spec.yawRad;
      scene.add(mesh);
      panelMats.push(mat);
    }

    // Drifting gold-leaf & crimson maple particles (ultra & balanced tiers)
    const flakeCount = props.qualityTier === 'ultra' ? 72 : props.qualityTier === 'balanced' ? 32 : 0;
    let flakeGeo: THREE.BufferGeometry | null = null;
    let flakeMat: THREE.PointsMaterial | null = null;
    let flakePositions: Float32Array | null = null;
    if (flakeCount > 0) {
      flakePositions = new Float32Array(flakeCount * 3);
      const colors = new Float32Array(flakeCount * 3);
      for (let i = 0; i < flakeCount; i++) {
        flakePositions[i * 3] = ((i * 1.73) % 8.4) - 4.2;
        flakePositions[i * 3 + 1] = ((i * 2.19) % 4.0) - 2.0;
        flakePositions[i * 3 + 2] = 0.65 + (i % 5) * 0.22;
        const isMaple = i % 3 === 0;
        colors[i * 3] = isMaple ? 0.85 : 0.98;
        colors[i * 3 + 1] = isMaple ? 0.22 : 0.82;
        colors[i * 3 + 2] = isMaple ? 0.16 : 0.34;
      }
      flakeGeo = new THREE.BufferGeometry();
      flakeGeo.setAttribute('position', new THREE.BufferAttribute(flakePositions, 3));
      flakeGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      flakeMat = new THREE.PointsMaterial({
        size: 0.085,
        vertexColors: true,
        transparent: true,
        opacity: 0.82,
      });
      scene.add(new THREE.Points(flakeGeo, flakeMat));
    }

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
    let outgoingTokens: LyricToken[] = [];
    let lineTransitionStartSec = -10;
    let smoothedPanX = 0;
    let heroStampSec = -10;
    let lastHeroId = '';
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
        applyPortraitSafeThreeCamera(camera, w, h, 1.38);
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
      if (lineKey !== cachedLineKey) {
        if (cachedTokens.length > 0) {
          outgoingTokens = cachedTokens;
          lineTransitionStartSec = isExport ? tSec : simSec;
        }
        cachedLineKey = lineKey;
        cachedTokens = tokenizeSampledLyricState(sampled, { chorusEnergy: p.chorusEnergy });
        lastHeroId = '';
      }

      const tokenStates = evaluateTokenStates(cachedTokens, sampled.effectiveMs);
      const activeHero = tokenStates.find((st) => st.token.tier === 'hero' && (st.isActive || st.isSung));
      if (activeHero && activeHero.token.id !== lastHeroId) {
        lastHeroId = activeHero.token.id;
        heroStampSec = isExport ? tSec - activeHero.sinceActivationMs / 1000 : simSec;
      }

      // Silky 0.68s line cross-dissolve & scroll glide progression
      const transAge = Math.max(0, (isExport ? tSec : simSec) - lineTransitionStartSec);
      const transT = Math.min(1, transAge / 0.68);
      const easeInOut = transT * transT * (3 - 2 * transT);
      const incomingAlphaMul = outgoingTokens.length > 0 ? 0.2 + 0.8 * easeInOut : 1;
      const incomingDriftX = outgoingTokens.length > 0 && !reducedMotion ? (1 - easeInOut) * 42 : 0;

      // Paint classical right-to-left vertical calligraphy + flowing ukiyo-e waves + vermilion seal
      if (scrollCtx) {
        const cw = scrollCanvas.width;
        const ch = scrollCanvas.height;
        scrollCtx.clearRect(0, 0, cw, ch);

        // Flowing ukiyo-e wave crests & cloud silhouettes driven by mid/high
        if (!p.transparentBg) {
          const waveDrift = simSec * (0.45 + (env.mid + env.high) * 0.85) * (reducedMotion ? 0.3 : 1);
          scrollCtx.save();
          for (let layer = 0; layer < 2; layer++) {
            scrollCtx.beginPath();
            const baseY = ch * (0.78 + layer * 0.08);
            scrollCtx.moveTo(0, ch);
            for (let x = 0; x <= cw; x += 28) {
              const crest =
                Math.sin(x * 0.012 + waveDrift * (1 + layer * 0.35)) * 22 +
                Math.cos(x * 0.028 - waveDrift * 1.3) * 10;
              scrollCtx.lineTo(x, baseY + crest);
            }
            scrollCtx.lineTo(cw, ch);
            scrollCtx.closePath();
            scrollCtx.fillStyle = layer === 0 ? 'rgba(26, 48, 72, 0.42)' : 'rgba(15, 29, 46, 0.56)';
            scrollCtx.fill();
            scrollCtx.strokeStyle = 'rgba(252, 244, 224, 0.42)';
            scrollCtx.lineWidth = 2;
            scrollCtx.stroke();
          }
          scrollCtx.restore();
        }

        const fsScale = Math.max(0.7, Math.min(1.5, p.fontScale || 1));

        // Outgoing previous-line calligraphy smoothly gliding leftward & dissolving out (zero hard-cut!)
        if (p.showLyrics && outgoingTokens.length > 0 && transT < 0.99) {
          const outAlpha = (1 - easeInOut) * (1 - easeInOut);
          const outDriftX = reducedMotion ? 0 : -easeInOut * 68;
          const outCols = Math.min(6, Math.max(1, outgoingTokens.length));
          const colBuckets: LyricToken[][] = Array.from({ length: outCols }, () => []);
          outgoingTokens.forEach((tok, idx) => {
            colBuckets[Math.min(outCols - 1, Math.floor((idx * outCols) / outgoingTokens.length))].push(tok);
          });
          scrollCtx.save();
          scrollCtx.textAlign = 'center';
          scrollCtx.textBaseline = 'middle';
          colBuckets.forEach((colItems, colFromRight) => {
            const colX = cw - (colFromRight + 0.5) * (cw / outCols) + outDriftX;
            const hasHero = colItems.some((s) => s.tier === 'hero');
            const totalCharsInCol = colItems.reduce((acc, s) => acc + Array.from(s.text).length, 0);
            const fontPx = Math.round(
              Math.min(hasHero ? 100 : 64, (ch * 0.62) / Math.max(1, totalCharsInCol * 0.92)) * fsScale
            );
            const stepY = Math.min(fontPx * 1.06, (ch * 0.64) / Math.max(1, totalCharsInCol));
            let cursorY = ch * 0.18 + Math.max(0, (ch * 0.64 - totalCharsInCol * stepY) * 0.35);
            for (const tok of colItems) {
              const isHero = tok.tier === 'hero';
              const tokFontPx = Math.round(fontPx * (isHero ? 1.08 : 0.92));
              scrollCtx.font = `700 ${tokFontPx}px ${sampled.fontCss}`;
              scrollCtx.fillStyle = p.transparentBg
                ? `rgba(250, 240, 215, ${(0.88 * outAlpha).toFixed(3)})`
                : `rgba(22, 18, 16, ${(0.88 * outAlpha).toFixed(3)})`;
              for (const chStr of Array.from(tok.text)) {
                scrollCtx.fillText(chStr, colX, cursorY);
                cursorY += stepY;
              }
            }
          });
          scrollCtx.restore();
        }

        if (p.showLyrics && sampled.activeText.trim()) {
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
                    preferredDir: 'vertical' as const,
                    chars: [],
                  },
                  isActive: true,
                  isSung: false,
                  progress: sampled.lineProgress,
                  anticipationProgress: 1,
                  sinceActivationMs: 0,
                },
              ];

          // Classical right-to-left column placement across at most 6 screen panels
          const colCount = Math.min(6, Math.max(1, items.length));
          const columns: Array<typeof items> = Array.from({ length: colCount }, () => []);
          items.forEach((st, idx) => {
            const colBucket = Math.min(colCount - 1, Math.floor((idx * colCount) / items.length));
            columns[colBucket].push(st);
          });
          scrollCtx.textAlign = 'center';
          scrollCtx.textBaseline = 'middle';

          columns.forEach((colItems, colFromRight) => {
            const colX = cw - (colFromRight + 0.5) * (cw / colCount) + incomingDriftX;
            const hasHero = colItems.some((s) => s.token.tier === 'hero');
            const totalCharsInCol = colItems.reduce((acc, s) => acc + Array.from(s.token.text).length, 0);
            const fontPx = Math.round(
              Math.min(hasHero ? 100 : 64, (ch * 0.62) / Math.max(1, totalCharsInCol * 0.92)) * fsScale
            );
            const stepY = Math.min(fontPx * 1.06, (ch * 0.64) / Math.max(1, totalCharsInCol));
            let cursorY = ch * 0.18 + Math.max(0, (ch * 0.64 - totalCharsInCol * stepY) * 0.35);

            for (const st of colItems) {
              const isHero = st.token.tier === 'hero';
              const chars = Array.from(st.token.text);
              const tokFontPx = Math.round(fontPx * (isHero ? 1.08 : 0.92));
              scrollCtx.font = `700 ${tokFontPx}px ${sampled.fontCss}`;

              let lastCharY = cursorY;
              chars.forEach((chStr, charInTokIdx) => {
                const cy = cursorY;
                lastCharY = cy;
                // Exact per-character vocal-onset ink-brush progression from evaluateTokenStates
                const smoothCharFill =
                  st.charProgresses && charInTokIdx < st.charProgresses.length
                    ? st.charProgresses[charInTokIdx]
                    : st.progress;
                const charAlpha = (0.16 + 0.82 * smoothCharFill) * incomingAlphaMul;
                const inkDropY = reducedMotion ? 0 : (1 - smoothCharFill) * -6;

                scrollCtx.fillStyle = p.transparentBg
                  ? `rgba(250, 240, 215, ${charAlpha.toFixed(3)})`
                  : `rgba(22, 18, 16, ${charAlpha.toFixed(3)})`;
                scrollCtx.fillText(chStr, colX, cy + inkDropY);

                if (isHero && smoothCharFill > 0.35) {
                  scrollCtx.strokeStyle = p.transparentBg
                    ? `rgba(235, 198, 118, ${(0.38 * smoothCharFill * incomingAlphaMul).toFixed(3)})`
                    : `rgba(58, 42, 24, ${(0.28 * smoothCharFill * incomingAlphaMul).toFixed(3)})`;
                  scrollCtx.lineWidth = 1.4;
                  scrollCtx.strokeText(chStr, colX + 2, cy + 1.4 + inkDropY);
                }
                cursorY += stepY;
              });

              // Vermilion Hanko Seal Stamp beside completed/active Hero token
              if (isHero && (st.isActive || st.isSung)) {
                const stampElapsed = isExport
                  ? Math.max(0, st.sinceActivationMs / 1000)
                  : Math.max(0, simSec - heroStampSec);
                const stamp = evaluateVermilionSealStamp(stampElapsed);
                const sealSize = 42 * stamp.scale;
                const sx = colX - tokFontPx * 0.62;
                const sy = Math.min(ch * 0.84, lastCharY + 14);
                scrollCtx.save();
                scrollCtx.translate(sx, sy);
                scrollCtx.globalAlpha = stamp.alpha * incomingAlphaMul;
                scrollCtx.fillStyle = '#B83232';
                scrollCtx.fillRect(-sealSize * 0.5, -sealSize * 0.5, sealSize, sealSize);
                scrollCtx.strokeStyle = '#f8e9d2';
                scrollCtx.lineWidth = 1.8;
                scrollCtx.strokeRect(-sealSize * 0.42, -sealSize * 0.42, sealSize * 0.84, sealSize * 0.84);
                scrollCtx.font = `700 ${Math.round(sealSize * 0.48)}px "Noto Serif SC", serif`;
                scrollCtx.fillStyle = '#fff5e6';
                scrollCtx.fillText('音', 0, 1);
                scrollCtx.restore();
              }
            }
          });

          // Previous line faded into ancient ink shadow on far-left panel
          if (sampled.prevText) {
            scrollCtx.save();
            scrollCtx.font = `500 26px ${sampled.fontCss}`;
            scrollCtx.fillStyle = p.transparentBg ? 'rgba(240, 224, 190, 0.24)' : 'rgba(32, 24, 18, 0.24)';
            scrollCtx.fillText(sampled.prevText.slice(0, 18), cw * 0.14, ch * 0.88);
            scrollCtx.restore();
          }
        }
        scrollTex.needsUpdate = true;
      }

      // Update panel directional gold-leaf sheen & transparent flag
      const lightAzimuth = Math.sin(simSec * 0.35) * 0.95;
      for (let i = 0; i < panelsSpec.length; i++) {
        const sheen = computeGoldLeafSheen(panelsSpec[i].normal, lightAzimuth) + env.beatImpulse * 0.18;
        panelMats[i].uniforms.uSheen.value = Math.min(1, sheen);
        panelMats[i].uniforms.uTime.value = simSec;
        panelMats[i].uniforms.uTransparentBg.value = p.transparentBg ? 1 : 0;
      }

      // Deterministic drifting gold-leaf / crimson maple particles
      if (flakeGeo && flakePositions) {
        const driftAmp = reducedMotion ? 0.25 : 1.0;
        for (let i = 0; i < flakeCount; i++) {
          const baseX = ((i * 1.73) % 8.4) - 4.2;
          const baseY = ((i * 2.19) % 4.0) - 2.0;
          const x = ((baseX + simSec * (0.28 + (i % 4) * 0.08) * driftAmp + 4.2) % 8.4) - 4.2;
          const y = ((baseY - simSec * (0.34 + (i % 3) * 0.1) * driftAmp + 2.0) % 4.0 + 4.0) % 4.0 - 2.0;
          flakePositions[i * 3] = x + Math.sin(simSec * 1.4 + i) * 0.14;
          flakePositions[i * 3 + 1] = y;
        }
        (flakeGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      }

      // Smoothly damped camera pan (eliminates abrupt 1.15-unit jump on every lyric line switch!)
      const targetPanX = reducedMotion
        ? 0
        : Math.sin(simSec * 0.22) * 0.28 + (0.5 - sampled.lineProgress) * 0.36;
      if (isExport) {
        smoothedPanX = targetPanX;
      } else {
        smoothedPanX += (targetPanX - smoothedPanX) * (1 - Math.exp(-dt * 3.2));
      }
      camera.position.set(smoothedPanX, 0.06, props.qualityTier === 'eco' ? 6.6 : 6.35);
      camera.lookAt(smoothedPanX * 0.35, 0, 0);

      renderer.render(scene, camera);
    };

    let lastPaintedMs = 0;
    const pauseGate = { painted: false, sig: '' };
    const loop = (nowMs = performance.now()) => {
      const p = latestRef.current;
      if (p.active && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (shouldSkipPausedLyricLayerFrame(null, p, pauseGate)) return;
        const stLive = usePlayerStore.getState();
        const isLivePlaying = (p.surface === 'workbench' && Boolean(p.overrideLyrics)) || (stLive.playing && p.clock.isPlaying());
        if (isLivePlaying) {
          const minInterval = resolveTargetFrameIntervalMs(p.qualityTier, {
            playing: true,
            hidden: typeof document !== 'undefined' ? Boolean(document.hidden) : false,
            onBattery: Boolean(stLive.gpuInfo?.onBattery),
            gpuClass: stLive.gpuInfo?.gpuClass,
            surface: p.surface,
            layerRole: 'stage_3d',
            androidHealth: stLive.androidHealth,
            freezeOnPause: true,
          });
          if (shouldSkipThrottledFrame(nowMs, lastPaintedMs, minInterval)) return;
        }
        lastPaintedMs = nowMs;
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
      panelGeo.dispose();
      for (const m of panelMats) m.dispose();
      scrollTex.dispose();
      flakeGeo?.dispose();
      flakeMat?.dispose();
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
