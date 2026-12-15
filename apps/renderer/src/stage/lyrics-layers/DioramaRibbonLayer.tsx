// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { applyCrispCanvas2dQuality, computeBeatPulse, resizeCanvasToParent } from '../backgrounds/bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';
import { applyPortraitSafeThreeCamera, getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from './lyricLayerTypes';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { resolveSmartDpr } from '../stagePerfGovernor';

/**
 * lyric_diorama_ribbon — 「3D 镜台」Three.js 3D 景深点阵走廊 + 弧面粗黑体光晕歌词编舞层
 * Combines a Three.js dotted architectural cylinder/arch corridor with a crisp 2D curved ribbon overlay
 * featuring coral/accent progressive ignition, horizontal blur exit & faint keyword echoes.
 */
export const DioramaRibbonLayer: React.FC<LyricLayerProps> = (props) => {
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const textCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const glCanvas = glCanvasRef.current;
    const textCanvas = textCanvasRef.current;
    if (!glCanvas || !textCanvas) return;

    let renderer: THREE.WebGLRenderer | null = null;
    let scene: THREE.Scene | null = null;
    let camera: THREE.PerspectiveCamera | null = null;
    let corridorGroup: THREE.Group | null = null;
    let dotsMat: THREE.PointsMaterial | null = null;
    let ringGeos: THREE.BufferGeometry[] = [];
    let ringMats: THREE.Material[] = [];

    try {
      renderer = new THREE.WebGLRenderer({
        canvas: glCanvas,
        alpha: true,
        antialias: true,
        preserveDrawingBuffer: true,
      });
      renderer.setClearColor(0x000000, 0);
      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.1, 120);
      camera.position.set(0, 0.25, 9.2);

      corridorGroup = new THREE.Group();
      scene.add(corridorGroup);

      // Clean-room 3D depth-of-field dotted architectural cylinders & arch rings
      const dotPositions: number[] = [];
      for (let zIdx = 0; zIdx < 16; zIdx++) {
        const z = 4 - zIdx * 2.2;
        const radius = 3.4 + (zIdx % 3) * 0.45;
        const samples = 44;
        for (let k = 0; k < samples; k++) {
          const ang = (k / samples) * Math.PI * 2;
          dotPositions.push(Math.cos(ang) * radius, Math.sin(ang) * radius * 0.72, z);
        }
        // Subtle arch wireframes every 3 slices
        if (zIdx % 3 === 0) {
          const ringGeo = new THREE.RingGeometry(radius - 0.02, radius, 64);
          const ringMat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.08,
            side: THREE.DoubleSide,
          });
          const ring = new THREE.Mesh(ringGeo, ringMat);
          ring.position.z = z;
          ring.scale.set(1, 0.72, 1);
          corridorGroup.add(ring);
          ringGeos.push(ringGeo);
          ringMats.push(ringMat);
        }
      }

      const dotsGeo = new THREE.BufferGeometry();
      dotsGeo.setAttribute('position', new THREE.Float32BufferAttribute(dotPositions, 3));
      dotsMat = new THREE.PointsMaterial({
        color: 0xf6e6d4,
        size: 0.085,
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
      });
      const dots = new THREE.Points(dotsGeo, dotsMat);
      corridorGroup.add(dots);
      ringGeos.push(dotsGeo);
      ringMats.push(dotsMat);
    } catch {
      renderer = null;
    }

    let rafId = 0;
    let simSec = 0;
    let lastTs = performance.now();

    const renderFrame = (forcedSec?: number) => {
      const p = latestRef.current;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      simSec = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? simSec + dt * Math.max(0.25, p.motion) : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);
      const beat = computeBeatPulse(t, p.bpm);

      const { width, height, dpr } = resizeCanvasToParent(textCanvas, p.qualityTier, p.surface, 'typography');

      // 1. Render Three.js 3D dotted diorama corridor (budgeted independently at 'stage_3d')
      if (renderer && scene && camera && corridorGroup && dotsMat) {
        const st = usePlayerStore.getState();
        const glDpr = resolveSmartDpr(
          p.qualityTier,
          width,
          window.devicePixelRatio || 1,
          p.surface,
          st.gpuInfo?.gpuClass,
          { viewportH: height, layerRole: 'stage_3d', androidHealth: st.androidHealth, drsScale: st.stageDrsScale }
        );
        renderer.setPixelRatio(glDpr);
        renderer.setSize(width, height, false);
        applyPortraitSafeThreeCamera(camera, width, height, 1.25);

        corridorGroup.position.z = (t * 1.45 * p.motion) % 4.4;
        corridorGroup.rotation.z = Math.sin(t * 0.24) * 0.09;
        camera.position.x = Math.sin(t * 0.31) * 0.45 * p.motion;
        camera.position.y = 0.15 + Math.cos(t * 0.26) * 0.22 * p.motion;
        camera.lookAt(0, 0, -6);

        dotsMat.color.set(p.lightSurface ? '#332f2a' : p.palette.porcelainGlow.accentGlow || '#f6a892');
        dotsMat.opacity = (p.lightSurface ? 0.34 : 0.52) + beat * 0.18 + p.chorusEnergy * 0.16;
        renderer.render(scene, camera);
      }

      // 2. Render curved 3D ribbon typography with coral glow ignition & horizontal blur exit
      const ctx = textCanvas.getContext('2d');
      if (!ctx) return;
      applyCrispCanvas2dQuality(ctx);
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      if (!p.showLyrics) {
        ctx.restore();
        return;
      }

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);
      const coralGlow = p.palette.porcelainGlow.accentGlow || '#ff8d72';
      const activeText = sampled.activeText;
      const charStates = sampled.charStates;
      const chars = charStates.length > 0 ? charStates.map((c) => c.char) : Array.from(activeText);
      const prog = sampled.lineProgress;

      // Faint receding background keyword echo (zero ctx.filter software blur for silky mobile FPS!)
      if (sampled.prevText) {
        ctx.save();
        ctx.font = `900 ${Math.round(Math.min(72, width * 0.056))}px ${sampled.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = p.lightSurface ? 'rgba(24,22,20,0.065)' : 'rgba(255,255,255,0.065)';
        ctx.fillText(sampled.prevText, width * 0.5 - prog * 36, height * 0.34, width * 0.82);
        ctx.restore();
      }

      const fsScale = p.fontScale ?? 1;
      const glowScale = p.glowScale ?? 1;
      const blurScale = p.blurScale ?? 1;

      // Curved arc ribbon for active heavy geometric sans characters
      const cx = width * 0.5;
      const cy = height * 0.52;
      const baseSize = Math.round(
        Math.min(76, Math.max(36, (width * 0.76) / Math.max(6, chars.length * 0.88))) *
          fsScale *
          (1 + beat * 0.035 + p.chorusEnergy * 0.06)
      );
      const exitRatio = prog > 0.86 ? (prog - 0.86) / 0.14 : 0;
      const totalSpan = Math.min(width * 0.84, chars.length * baseSize * 1.04);
      const stepX = totalSpan / Math.max(1, chars.length);

      ctx.save();
      if (exitRatio > 0.05 && blurScale > 0.05) {
        ctx.filter = `blur(${(exitRatio * 7 * blurScale).toFixed(1)}px)`;
        ctx.globalAlpha = Math.max(0.18, 1 - exitRatio * 0.82);
      }

      for (let i = 0; i < chars.length; i++) {
        const u = chars.length <= 1 ? 0 : i / (chars.length - 1) - 0.5; // -0.5 .. 0.5
        const cs = charStates[i];
        const charProg = cs ? cs.progress01 : 0;
        const lit = cs ? cs.isSung || cs.isActive || charProg > 0.02 : false;
        const activeHead = cs ? cs.isActive : false;
        const onsetBounce = cs ? cs.onsetPulse01 * 5 : 0;

        const x = cx + u * totalSpan + exitRatio * 68 + stepX * 0.05;
        // Parabolic 3D cylinder curve displacement & perspective scale
        const arcY = cy + u * u * 74 - (activeHead ? 6 + beat * 4 + onsetBounce : 0);
        const perspScale = 1 - Math.abs(u) * 0.18 + (activeHead ? 0.09 + onsetBounce * 0.008 : 0);
        const rot = u * 0.24;

        ctx.save();
        ctx.translate(x, arcY);
        ctx.rotate(rot);
        ctx.scale(perspScale, perspScale);
        ctx.font = `900 ${baseSize}px ${sampled.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        if (activeHead || (lit && p.chorusEnergy > 0.45)) {
          ctx.shadowColor = hexToRgba(coralGlow, Math.min(1, 0.86 * glowScale));
          ctx.shadowBlur = 26 * glowScale;
          ctx.fillStyle = activeHead ? '#fff7f2' : ink.primary;
        } else if (lit) {
          ctx.shadowColor = hexToRgba(coralGlow, Math.min(1, 0.34 * glowScale));
          ctx.shadowBlur = 12 * glowScale;
          ctx.fillStyle = ink.primary;
        } else {
          ctx.shadowBlur = 0;
          ctx.fillStyle = ink.secondary;
        }
        ctx.fillText(chars[i], 0, 0);
        ctx.restore();
      }
      ctx.restore();

      // Translation / next line whisper underneath the curved ribbon
      const subText = sampled.translation || sampled.nextText;
      if (subText) {
        ctx.font = `500 ${Math.round(Math.max(18, baseSize * 0.36))}px ${sampled.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = ink.secondary;
        ctx.fillText(subText, cx, cy + Math.max(82, baseSize * 1.25), width * 0.78);
      }

      ctx.restore();
    };

    const pauseGate = { painted: false, sig: '' };
    const loop = () => {
      const p = latestRef.current;
      if (p.active && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (shouldSkipPausedLyricLayerFrame(textCanvasRef.current, p, pauseGate)) return;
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
      ringGeos.forEach((g) => g.dispose());
      ringMats.forEach((m) => m.dispose());
      renderer?.dispose();
    };
  }, [props.active, props.surface]);

  return (
    <div
      data-testid="lyric-layer-diorama-ribbon"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    >
      <canvas ref={glCanvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />
      <canvas ref={textCanvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />
    </div>
  );
};
