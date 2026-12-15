// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { computeBeatPulse, isAndroidBackgroundRuntime, resizeCanvasToParent, type BackgroundLayerProps } from './bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';

interface LightRibbon {
  yFrac: number;
  speed: number;
  length: number;
  hue: string;
  phase: number;
  thickness: number;
}

interface RainDrop {
  x: number;
  y: number;
  r: number;
  vy: number;
  drift: number;
}

interface FogWipeStamp {
  x: number;
  y: number;
  bornSec: number;
  radius: number;
}

const FOG_RECONDENSE_SEC = 8.0;

/**
 * bg_midnight_train — 【视觉独创 2】「雨夜车窗」BPM 流速光带 + 本地天气雨雪 + 鼠标实时擦雾 8s 复凝
 */
export const MidnightTrainBg: React.FC<BackgroundLayerProps> = ({
  active,
  transparentBg,
  motion,
  qualityTier,
  themeAccent,
  clock,
  chorusEnergy,
  weatherSignal,
  bpm = 112,
  surface,
  onFoley,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fogCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wipesRef = useRef<FogWipeStamp[]>([]);
  const lastFoleyMsRef = useRef<number>(0);
  const latestRef = useRef({
    active,
    transparentBg,
    motion,
    qualityTier,
    themeAccent,
    clock,
    chorusEnergy,
    weatherSignal,
    bpm,
    surface,
    onFoley,
  });
  latestRef.current = {
    active,
    transparentBg,
    motion,
    qualityTier,
    themeAccent,
    clock,
    chorusEnergy,
    weatherSignal,
    bpm,
    surface,
    onFoley,
  };

  useEffect(() => {
    const ribbons: LightRibbon[] = Array.from({ length: 24 }, (_, i) => ({
      yFrac: 0.24 + ((i * 37) % 52) / 100,
      speed: 0.42 + (i % 5) * 0.24,
      length: 70 + (i % 6) * 44,
      hue: i % 4 === 0 ? '#ff9d5c' : i % 4 === 1 ? '#70c4ff' : i % 4 === 2 ? '#e6c37a' : '#ff6b8b',
      phase: (i * 0.618) % 1,
      thickness: 2 + (i % 3) * 1.4,
    }));

    const drops: RainDrop[] = Array.from({ length: 78 }, (_, i) => ({
      x: ((i * 73) % 100) / 100,
      y: ((i * 41) % 100) / 100,
      r: 1.4 + (i % 5) * 0.72,
      vy: 0.045 + (i % 7) * 0.022,
      drift: ((i % 3) - 1) * 0.008,
    }));

    let rafId = 0;
    let simSec = 0;
    let lastTs = performance.now();
    let pausedPaintedKey = '';

    // Global passive pointer listener so user can wipe window fog even when lyric overlays sit above canvas!
    const handlePointerMove = (e: PointerEvent) => {
      const p = latestRef.current;
      if (!p.active || p.surface === 'video_export') return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
        return;
      }
      const nx = (e.clientX - rect.left) / Math.max(1, rect.width);
      const ny = (e.clientY - rect.top) / Math.max(1, rect.height);
      wipesRef.current.push({
        x: nx,
        y: ny,
        bornSec: simSec,
        radius: e.buttons > 0 ? 64 : 44,
      });
      if (wipesRef.current.length > 90) {
        wipesRef.current.splice(0, wipesRef.current.length - 90);
      }
      const nowMs = performance.now();
      if (nowMs - lastFoleyMsRef.current > 420 && e.buttons > 0) {
        lastFoleyMsRef.current = nowMs;
        p.onFoley?.('fog_wipe');
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });

    const renderFrame = (forcedSec?: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const p = latestRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const now = performance.now();
      const isPlaying = forcedSec !== undefined || p.clock.isPlaying();
      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'background');
      if (!isPlaying && forcedSec === undefined) {
        const key = `${width}x${height}|${p.transparentBg}|${wipesRef.current.length}`;
        lastTs = now;
        if (pausedPaintedKey === key) return;
        pausedPaintedKey = key;
      } else {
        pausedPaintedKey = '';
      }
      ctx.save();
      ctx.scale(dpr, dpr);

      if (p.transparentBg) {
        ctx.clearRect(0, 0, width, height);
        ctx.restore();
        return;
      }

      const dt = isPlaying ? Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000)) : 0;
      lastTs = now;
      simSec = forcedSec !== undefined ? forcedSec : isPlaying ? simSec + dt * Math.max(0.3, p.motion) : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);
      const bpmRatio = Math.max(0.55, Math.min(2.0, (p.bpm || 112) / 110));
      const beat = isPlaying ? computeBeatPulse(t, p.bpm) : 0;

      // 1. Midnight harbor sky & wet reflection horizon outside train glass
      const sky = ctx.createLinearGradient(0, 0, 0, height);
      sky.addColorStop(0, '#070b14');
      sky.addColorStop(0.52, '#0f1829');
      sky.addColorStop(0.76, '#151e2d');
      sky.addColorStop(1, '#080b12');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, width, height);

      // Subtle coastal skyline silhouette rushing past at BPM pace
      const scrollPx = (t * 68 * bpmRatio * p.motion) % width;
      ctx.fillStyle = 'rgba(5, 8, 15, 0.82)';
      ctx.beginPath();
      ctx.moveTo(0, height * 0.72);
      for (let i = 0; i <= 20; i++) {
        const bx = ((i * (width / 10) - scrollPx) % (width * 2) + width * 2) % (width * 2) - width * 0.5;
        const bh = 36 + ((i * 29) % 88);
        ctx.lineTo(bx, height * 0.72 - bh);
        ctx.lineTo(bx + width / 12, height * 0.72 - bh);
      }
      ctx.lineTo(width, height * 0.72);
      ctx.lineTo(width, height);
      ctx.lineTo(0, height);
      ctx.closePath();
      ctx.fill();

      // 2. Speeding city neon light ribbons synced to BPM
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      for (const rib of ribbons) {
        const prog = (rib.phase + t * rib.speed * bpmRatio * 0.42 * p.motion) % 1.35;
        const x = width * (1.15 - prog);
        const y = rib.yFrac * height;
        const len = rib.length * (0.85 + bpmRatio * 0.35 + p.chorusEnergy * 0.45);
        const g = ctx.createLinearGradient(x, y, x + len, y);
        const col = rib.hue === '#e6c37a' ? p.themeAccent || '#e6c37a' : rib.hue;
        g.addColorStop(0, hexToRgba(col, 0));
        g.addColorStop(0.32, hexToRgba(col, 0.46 + beat * 0.22));
        g.addColorStop(1, hexToRgba(col, 0));
        ctx.strokeStyle = g;
        ctx.lineWidth = rib.thickness * (1 + p.chorusEnergy * 0.35);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + len, y);
        ctx.stroke();

        // Soft circular bokeh halo
        const bokeh = ctx.createRadialGradient(x + len * 0.3, y, 0, x + len * 0.3, y, 22);
        bokeh.addColorStop(0, hexToRgba(col, 0.24));
        bokeh.addColorStop(1, hexToRgba(col, 0));
        ctx.fillStyle = bokeh;
        ctx.beginPath();
        ctx.arc(x + len * 0.3, y, 22, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 3. Frosted condensation fog layer with interactive wipe clearings (8s smooth re-condensation)
      if (!fogCanvasRef.current) {
        fogCanvasRef.current = document.createElement('canvas');
      }
      const fogW = Math.max(160, Math.round(width * 0.5));
      const fogH = Math.max(90, Math.round(height * 0.5));
      const fogCanvas = fogCanvasRef.current;
      if (fogCanvas.width !== fogW || fogCanvas.height !== fogH) {
        fogCanvas.width = fogW;
        fogCanvas.height = fogH;
      }
      const fctx = fogCanvas.getContext('2d');
      if (fctx) {
        fctx.clearRect(0, 0, fogW, fogH);
        const fogGrad = fctx.createLinearGradient(0, 0, 0, fogH);
        fogGrad.addColorStop(0, 'rgba(198, 214, 232, 0.20)');
        fogGrad.addColorStop(0.55, 'rgba(182, 200, 220, 0.14)');
        fogGrad.addColorStop(1, 'rgba(170, 190, 214, 0.24)');
        fctx.fillStyle = fogGrad;
        fctx.fillRect(0, 0, fogW, fogH);

        // Prune expired wipes (> 8s) and erase fresh wipes smoothly
        const activeWipes: FogWipeStamp[] = [];
        fctx.save();
        fctx.globalCompositeOperation = 'destination-out';
        for (const w of wipesRef.current) {
          const age = Math.max(0, simSec - w.bornSec);
          if (age >= FOG_RECONDENSE_SEC) continue;
          activeWipes.push(w);
          const clearStrength = Math.pow(1 - age / FOG_RECONDENSE_SEC, 1.35);
          const wx = w.x * fogW;
          const wy = w.y * fogH;
          const wr = w.radius * 0.55;
          const eraseG = fctx.createRadialGradient(wx, wy, 2, wx, wy, wr);
          eraseG.addColorStop(0, `rgba(0,0,0,${clearStrength.toFixed(3)})`);
          eraseG.addColorStop(1, 'rgba(0,0,0,0)');
          fctx.fillStyle = eraseG;
          fctx.beginPath();
          fctx.arc(wx, wy, wr, 0, Math.PI * 2);
          fctx.fill();
        }
        fctx.restore();
        wipesRef.current = activeWipes;

        ctx.drawImage(fogCanvas, 0, 0, width, height);
      }

      // 4. Weather-synced exterior rain streaks / gravity glass beads / snow
      const weatherKind = p.weatherSignal?.weatherKind || 'rain';
      const isSnow = weatherKind === 'snow';
      const intensity = p.weatherSignal?.intensity ?? 0.72;
      const dropCount = Math.round(drops.length * Math.max(0.45, intensity));

      for (let i = 0; i < dropCount; i++) {
        const d = drops[i];
        const yPos = ((d.y + t * d.vy * (isSnow ? 0.55 : 1.15) * p.motion) % 1.05) * height;
        const xPos =
          (((d.x + (isSnow ? Math.sin(t * 1.4 + i) * 0.025 : t * d.drift - t * 0.06 * bpmRatio)) % 1 + 1) % 1) *
          width;

        if (isSnow) {
          ctx.fillStyle = 'rgba(236, 244, 255, 0.72)';
          ctx.beginPath();
          ctx.arc(xPos, yPos, d.r * 1.15, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Gravity glass water bead with highlight refraction
          ctx.fillStyle = 'rgba(215, 232, 250, 0.34)';
          ctx.beginPath();
          ctx.ellipse(xPos, yPos, d.r * 0.85, d.r * 1.55, -0.18, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
          ctx.beginPath();
          ctx.arc(xPos - d.r * 0.25, yPos - d.r * 0.35, d.r * 0.28, 0, Math.PI * 2);
          ctx.fill();

          // Slanted fast exterior rain streak
          if (i % 2 === 0) {
            ctx.strokeStyle = 'rgba(190, 218, 248, 0.16)';
            ctx.lineWidth = 0.85;
            ctx.beginPath();
            ctx.moveTo(xPos, yPos);
            ctx.lineTo(xPos + 14 * bpmRatio, yPos - 26);
            ctx.stroke();
          }
        }
      }

      // 5. Train cabin window bevel vignette & subtle rhythmic rail pulse
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.strokeRect(18, 18, width - 36, height - 36);

      ctx.restore();
    };

    let lastPaintedMs = 0;
    const isAndroid = isAndroidBackgroundRuntime();
    const loop = (nowMs = performance.now()) => {
      if (latestRef.current.active && latestRef.current.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (isAndroid && lastPaintedMs > 0 && nowMs - lastPaintedMs < 32) return;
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
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
    };
  }, [active, surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="bg-layer-midnight-train"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
