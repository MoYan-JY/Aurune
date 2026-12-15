// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { resizeCanvasToParent } from '../../backgrounds/bgLayerTypes';
import { hexToRgba } from '../../modes/stageModeUtils';
import {
  applyPortraitSafeThreeCamera,
  getInkColors,
  resolveActiveLyricFont,
  sampleLayerLyrics,
  type LyricLayerProps, shouldSkipPausedLyricLayerFrame
} from '../lyricLayerTypes';
import {
  AudioEnvelopeFilter,
  evaluateTokenStates,
  resolveStagePaletteUniforms,
  tokenizeSampledLyricState,
  type LyricToken,
} from '../../core';
import {
  ORIGAMI_SHEET_HEIGHT,
  ORIGAMI_SHEET_WIDTH,
  evaluateOrigamiPanels,
  selectOrigamiTopology,
  type OrigamiTopologyId,
} from '../phase1Kernels';

const ORIGAMI_VERT_SRC = `
varying vec2 vUv;
varying vec3 vNormal;
uniform vec4 u_uvRect;

void main() {
  vUv = vec2(
    mix(u_uvRect.x, u_uvRect.z, uv.x),
    mix(u_uvRect.y, u_uvRect.w, uv.y)
  );
  vNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const ORIGAMI_FRAG_SRC = `
precision highp float;
varying vec2 vUv;
varying vec3 vNormal;

uniform sampler2D u_sheetTex;
uniform float u_creaseAo;
uniform float u_vocal;
uniform float u_glowScale;
uniform vec3 u_paperFront;
uniform vec3 u_paperBack;
uniform vec3 u_accent;

float paperGrain(vec2 p) {
  vec2 i = floor(p * 180.0);
  return fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453) - 0.5;
}

void main() {
  vec3 lightDir = normalize(vec3(-0.35, 0.55, 0.78));
  vec3 n = gl_FrontFacing ? normalize(vNormal) : -normalize(vNormal);
  float diff = max(dot(n, lightDir), 0.0);
  float lighting = (0.58 + 0.42 * diff) * u_creaseAo;
  float fiber = paperGrain(vUv) * 0.032;

  if (!gl_FrontFacing) {
    // Bold editorial accent color exposed on the folded reverse face during 180° unfold
    vec3 backCol = (u_paperBack + fiber) * lighting;
    // Subtle fold edge bevel sheen
    float edgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
    backCol += vec3(0.08) * (1.0 - smoothstep(0.0, 0.035, edgeDist));
    gl_FragColor = vec4(clamp(backCol, 0.0, 1.0), 0.96);
    return;
  }

  vec4 inkSample = texture2D(u_sheetTex, vUv);
  // Subtle warm subsurface paper translucency driven by vocal energy
  vec3 basePaper = u_paperFront + u_accent * (0.04 + u_vocal * 0.07 * u_glowScale) + fiber;
  vec3 frontCol = mix(basePaper, inkSample.rgb, inkSample.a) * lighting;

  // Delicate architectural crease vignette near fold hinges
  float creaseShadow = mix(1.0, 0.84, (1.0 - u_creaseAo) * 1.15);
  frontCol *= creaseShadow;

  gl_FragColor = vec4(clamp(frontCol, 0.0, 1.0), 0.96);
}
`;

const MAX_ORIGAMI_PANELS = 4;

interface PanelSlot {
  pivotGroup: THREE.Group;
  mesh: THREE.Mesh;
  geo: THREE.PlaneGeometry;
  mat: THREE.ShaderMaterial;
}

/**
 * lyric_origami_fold — Aurune 方案 12「折纸建筑 · Origami Fold Space」
 * Three.js ultra-lightweight (< 50 triangles) hierarchical folding sculpture with 5 rotating topologies,
 * 460ms 180° unfold revealing theme-accent back paper, zero-ShadowMap analytical crease AO,
 * and telephoto 28° architectural framing.
 */
export const OrigamiFoldLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const sheetCanvas = document.createElement('canvas');
    sheetCanvas.width = 1024;
    sheetCanvas.height = 512;

    const audioFilter = new AudioEnvelopeFilter();
    let renderer: THREE.WebGLRenderer | null = null;
    let scene: THREE.Scene | null = null;
    let camera: THREE.PerspectiveCamera | null = null;
    let rootGroup: THREE.Group | null = null;
    let sheetTex: THREE.CanvasTexture | null = null;
    const panelSlots: PanelSlot[] = [];
    let contextLost = false;

    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        preserveDrawingBuffer: true,
      });
      renderer.setClearColor(0x000000, 0);

      scene = new THREE.Scene();
      // Telephoto architectural photography camera (FOV 28°)
      camera = new THREE.PerspectiveCamera(28, 16 / 9, 0.1, 80);
      camera.position.set(0, 0.25, 13.6);
      camera.lookAt(0, 0, 0);

      rootGroup = new THREE.Group();
      scene.add(rootGroup);

      sheetTex = new THREE.CanvasTexture(sheetCanvas);
      sheetTex.minFilter = THREE.LinearFilter;
      sheetTex.magFilter = THREE.LinearFilter;

      for (let i = 0; i < MAX_ORIGAMI_PANELS; i++) {
        const pivotGroup = new THREE.Group();
        const geo = new THREE.PlaneGeometry(1, 1, 1, 1); // 2 triangles per panel -> max 8 triangles total!
        const mat = new THREE.ShaderMaterial({
          vertexShader: ORIGAMI_VERT_SRC,
          fragmentShader: ORIGAMI_FRAG_SRC,
          side: THREE.DoubleSide,
          transparent: true,
          uniforms: {
            u_sheetTex: { value: sheetTex },
            u_uvRect: { value: new THREE.Vector4(0, 0, 1, 1) },
            u_creaseAo: { value: 1.0 },
            u_vocal: { value: 0 },
            u_glowScale: { value: 1 },
            u_paperFront: { value: new THREE.Color('#efe9de') },
            u_paperBack: { value: new THREE.Color('#c86d54') },
            u_accent: { value: new THREE.Color('#e6c37a') },
          },
        });
        const mesh = new THREE.Mesh(geo, mat);
        pivotGroup.add(mesh);
        rootGroup.add(pivotGroup);
        panelSlots.push({ pivotGroup, mesh, geo, mat });
      }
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

    const paintSheet = (
      tokens: readonly LyricToken[],
      effectiveMs: number,
      translation: string,
      inkColor: string,
      accentHex: string,
      fontScale: number,
      lightSurface: boolean
    ) => {
      const ctx = sheetCanvas.getContext('2d');
      if (!ctx) return;
      const w = sheetCanvas.width;
      const h = sheetCanvas.height;
      ctx.clearRect(0, 0, w, h);

      // Subtle architectural fold drafting guide ticks on sheet margins
      ctx.strokeStyle = hexToRgba(inkColor, 0.14);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(28, 28, w - 56, h - 56);

      const states = evaluateTokenStates(tokens, effectiveMs, 280);
      const basePx = Math.round(Math.min(104, Math.max(46, 82 * fontScale)));
      const subPx = Math.round(basePx * 0.62);
      const fontFamily = resolveActiveLyricFont().fontCss;

      // Measure & layout tokens cleanly centered on the paper sheet
      const measured = tokens.map((tok, idx) => {
        const px = tok.tier === 'hero' ? basePx : subPx;
        const weight = tok.tier === 'hero' ? 700 : 500;
        ctx.font = `${weight} ${px}px ${fontFamily}`;
        const tw = ctx.measureText(tok.text).width + px * 0.12;
        return { tok, st: states[idx], px, weight, tw };
      });

      const totalW = measured.reduce((acc, m) => acc + m.tw, 0);
      const scaleFit = totalW > w * 0.82 ? (w * 0.82) / totalW : 1;
      let cursorX = w * 0.5 - totalW * 0.5 * scaleFit;
      const cy = translation ? h * 0.45 : h * 0.5;

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (const item of measured) {
        const drawW = item.tw * scaleFit;
        const cx = cursorX + drawW * 0.5;
        const px = Math.round(item.px * scaleFit);
        ctx.font = `${item.weight} ${px}px ${fontFamily}`;

        const isLit = Boolean(item.st?.isActive || item.st?.isSung);
        if (!isLit) {
          // Pencil-draft unsung state: delicate faint outline + ghost fill
          const draftAlpha = 0.16 + (item.st?.anticipationProgress ?? 0) * 0.18;
          ctx.strokeStyle = hexToRgba(inkColor, draftAlpha + 0.12);
          ctx.lineWidth = 1.2;
          ctx.strokeText(item.tok.text, cx, cy);
          ctx.fillStyle = hexToRgba(inkColor, draftAlpha * 0.45);
          ctx.fillText(item.tok.text, cx, cy);
        } else {
          // Rich printmaking ink fill + warm subsurface accent underline for hero word
          ctx.fillStyle = item.tok.tier === 'hero' && !lightSurface ? accentHex : inkColor;
          ctx.fillText(item.tok.text, cx, cy);
          if (item.st?.isActive) {
            ctx.fillStyle = hexToRgba(accentHex, 0.65);
            ctx.fillRect(cx - drawW * 0.42, cy + px * 0.54, drawW * 0.84, 3);
          }
        }
        cursorX += drawW;
      }

      if (translation) {
        ctx.font = `500 ${Math.max(20, Math.round(28 * fontScale))}px ${fontFamily}`;
        ctx.fillStyle = hexToRgba(inkColor, 0.64);
        ctx.fillText(translation, w * 0.5, h * 0.72, w * 0.78);
      }

      if (sheetTex) sheetTex.needsUpdate = true;
    };

    let rafId = 0;
    let simSec = 0;
    let swayPhase = 0;
    let lastTs = performance.now();
    let cachedLineKey = '';
    let cachedTokens: LyricToken[] = [];
    let phraseCount = 0;
    let activeTopology: OrigamiTopologyId = 'diagonal';
    let unfoldElapsedSec = 1;
    let lastPaintBucket = -1;

    const diagAxis = new THREE.Vector3(0.7071, 0.7071, 0).normalize();
    const xAxis = new THREE.Vector3(1, 0, 0);
    const yAxis = new THREE.Vector3(0, 1, 0);

    const renderFrame = (forcedSec?: number) => {
      const p = latestRef.current;
      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'stage_3d');
      const now = performance.now();
      const dt = forcedSec !== undefined ? 1 / 60 : Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const reducedMotion = p.qualityTier === 'still' || p.motion <= 0.2;
      const motionFactor = p.qualityTier === 'still' ? 0 : Math.max(0.15, p.motion);
      simSec = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? simSec + dt * motionFactor : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);

      if (!renderer || !scene || !camera || !rootGroup || contextLost) return;
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
      applyPortraitSafeThreeCamera(camera, width, height, 1.32);

      if (!p.showLyrics) {
        renderer.clear();
        return;
      }

      const stems = forcedSec !== undefined ? null : p.sampleStemEnergies();
      const audio = audioFilter.update({
        timeSec: t,
        dtSec: dt,
        bpm: p.bpm,
        chorusEnergy: p.chorusEnergy,
        stems,
        deterministicSynthetic: forcedSec !== undefined || p.surface === 'video_export',
      });

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const lineKey = `${sampled.activeIdx}|${sampled.activeText}|${sampled.timingRev}|${sampled.fontKey}`;
      const lineChanged = lineKey !== cachedLineKey;
      if (lineChanged) {
        cachedLineKey = lineKey;
        cachedTokens = tokenizeSampledLyricState(sampled, { chorusEnergy: audio.chorusEnergy });
        phraseCount += 1;
        activeTopology = selectOrigamiTopology(sampled.activeIdx >= 0 ? sampled.activeIdx : phraseCount);
        unfoldElapsedSec = forcedSec !== undefined ? 0.46 : 0;
        lastPaintBucket = -1;
      } else if (forcedSec === undefined) {
        unfoldElapsedSec = Math.min(0.46, unfoldElapsedSec + dt);
      }

      // Refresh lyric sheet texture at ~15Hz or on phrase change (keeps CPU ultra low)
      const paintBucket = Math.floor(sampled.effectiveMs / 65);
      const ink = getInkColors(true, p.palette, p.themeAccent); // Paper sheet front is warm matte paper -> dark charcoal ink
      const sheetInk = p.lightSurface ? ink.primary : '#1d1b18';
      const accentHex = p.themeAccent || p.palette.morandiPaper.accent;
      if (lineChanged || paintBucket !== lastPaintBucket) {
        lastPaintBucket = paintBucket;
        paintSheet(
          cachedTokens,
          sampled.effectiveMs,
          sampled.translation,
          sheetInk,
          accentHex,
          p.fontScale ?? 1,
          p.lightSurface
        );
      }

      // 460ms monotonic unfold progress (survives backward scrubbing cleanly; instant flat under reducedMotion)
      const unfoldProgress = reducedMotion ? 1.0 : Math.max(0, Math.min(1, unfoldElapsedSec / 0.46));
      const topoState = evaluateOrigamiPanels(
        activeTopology,
        unfoldProgress,
        reducedMotion ? 0 : audio.beatImpulse,
        audio.chorusEnergy
      );

      const palLight = resolveStagePaletteUniforms(p.palette, p.themeAccent, true);
      const palDark = resolveStagePaletteUniforms(p.palette, p.themeAccent, false);
      const frontPaperColor = p.lightSurface ? palLight.bgMid : [0.93, 0.9, 0.84];
      const backAccentColor = palDark.accent;

      for (let i = 0; i < panelSlots.length; i++) {
        const slot = panelSlots[i];
        const panel = topoState.panels[i];
        if (!panel) {
          slot.pivotGroup.visible = false;
          continue;
        }
        slot.pivotGroup.visible = true;
        slot.pivotGroup.position.set(panel.pivot[0], panel.pivot[1], panel.pivot[2]);
        slot.pivotGroup.quaternion.identity();
        const axisVec = panel.axis === 'x' ? xAxis : panel.axis === 'y' ? yAxis : diagAxis;
        slot.pivotGroup.quaternion.setFromAxisAngle(axisVec, panel.foldAngleRad);

        // Exact sheet-coordinate offset relative to hinge pivot -> zero seam gap or Z-fighting
        const cxOffset =
          ((panel.uvRect[0] + panel.uvRect[2]) * 0.5 - 0.5) * ORIGAMI_SHEET_WIDTH - panel.pivot[0];
        const cyOffset =
          ((panel.uvRect[1] + panel.uvRect[3]) * 0.5 - 0.5) * ORIGAMI_SHEET_HEIGHT - panel.pivot[1];
        slot.mesh.position.set(cxOffset, cyOffset, 0);
        slot.mesh.scale.set(panel.width, panel.height, 1);

        const u = slot.mat.uniforms;
        (u.u_uvRect.value as THREE.Vector4).set(...panel.uvRect);
        u.u_creaseAo.value = panel.creaseAo;
        u.u_vocal.value = audio.vocal;
        u.u_glowScale.value = p.glowScale ?? 1;
        (u.u_paperFront.value as THREE.Color).setRGB(frontPaperColor[0], frontPaperColor[1], frontPaperColor[2]);
        (u.u_paperBack.value as THREE.Color).setRGB(backAccentColor[0], backAccentColor[1], backAccentColor[2]);
        (u.u_accent.value as THREE.Color).setRGB(backAccentColor[0], backAccentColor[1], backAccentColor[2]);
      }

      // Subtle architectural presentation tilt (monotonic phase avoids jumps when motion slider changes)
      if (forcedSec !== undefined) {
        swayPhase = forcedSec * 0.25 * motionFactor;
      } else {
        swayPhase += dt * motionFactor * 0.25;
      }
      rootGroup.rotation.y = reducedMotion ? 0 : Math.sin(swayPhase) * 0.14;
      rootGroup.rotation.x = reducedMotion ? 0.04 : 0.06 + Math.cos(swayPhase * 0.76) * 0.05;

      renderer.render(scene, camera);
    };

    const pauseGate = { painted: false, sig: '' };
    const loop = () => {
      const p = latestRef.current;
      if (p.active && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (shouldSkipPausedLyricLayerFrame(canvasRef.current, p, pauseGate)) return;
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
      for (const slot of panelSlots) {
        slot.geo.dispose();
        slot.mat.dispose();
      }
      sheetTex?.dispose();
      renderer?.dispose();
      sheetCanvas.width = 0;
      sheetCanvas.height = 0;
    };
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="lyric-layer-origami-fold"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
