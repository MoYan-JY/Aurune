// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { computeBeatPulse, isAndroidBackgroundRuntime, resizeCanvasToParent, type BackgroundLayerProps } from './bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';
import { resolveTargetFrameIntervalMs, shouldSkipThrottledFrame } from '../stagePerfGovernor';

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

interface NormalizedPoint {
  x: number;
  y: number;
}

const UI_CHROME_SELECTOR =
  'button, input, select, textarea, a, [role="slider"], [role="button"], [role="dialog"], [data-stage-ui="true"], [data-testid="app-header-bar"], [data-testid="player-bar"], [data-testid="mobile-bottom-nav"], [data-testid="stage-directory-rail"], [data-testid="stage-song-directory"], [data-testid="stage-cinema-dock"], [data-testid="stage-minimal-pill"], [data-testid="dock-collapsed-pill"], [data-testid="scene-panel"], [data-testid="me-panel"], [data-testid="queue-drawer"], [data-testid="ai-copilot-drawer"], [data-testid="command-bar"], [data-testid="mod-nav-page-launcher"], [data-testid="mod-nav-page-modal"], .mh-liquid-popover, .mh-stage-picker-overlay, .mh-stage-toolbar';

/**
 * bg_midnight_train — 【视觉独创 2】「雨夜车窗」BPM 流速光带 + 本地天气雨雪 + 左键按住擦雾、右键清空笔迹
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
  const wipeMaskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hasWipesRef = useRef<boolean>(false);
  const wipeVersionRef = useRef<number>(0);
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
    let fogPaintedKey = '';
    let isLeftDrawing = false;
    let strokeStarted = false;
    let lastPoint: NormalizedPoint | null = null;
    let suppressNextContextMenu = false;

    const bokehCache = new Map<string, HTMLCanvasElement>();
    const getBokehSprite = (color: string): HTMLCanvasElement => {
      let sprite = bokehCache.get(color);
      if (sprite) return sprite;
      const r = 22;
      const size = r * 2;
      sprite = document.createElement('canvas');
      sprite.width = size;
      sprite.height = size;
      const bctx = sprite.getContext('2d');
      if (bctx) {
        const g = bctx.createRadialGradient(r, r, 0, r, r, r);
        g.addColorStop(0, hexToRgba(color, 0.24));
        g.addColorStop(1, hexToRgba(color, 0));
        bctx.fillStyle = g;
        bctx.beginPath();
        bctx.arc(r, r, r, 0, Math.PI * 2);
        bctx.fill();
      }
      if (bokehCache.size >= 12) bokehCache.clear();
      bokehCache.set(color, sprite);
      return sprite;
    };

    const isInteractiveUiTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof Element)) return false;
      return Boolean(target.closest(UI_CHROME_SELECTOR));
    };

    const ensureMaskCanvas = (fogW: number, fogH: number): HTMLCanvasElement => {
      let mask = wipeMaskCanvasRef.current;
      if (!mask) {
        mask = document.createElement('canvas');
        mask.width = fogW;
        mask.height = fogH;
        wipeMaskCanvasRef.current = mask;
        return mask;
      }
      if (mask.width !== fogW || mask.height !== fogH) {
        let prev: HTMLCanvasElement | null = null;
        if (hasWipesRef.current && mask.width > 0 && mask.height > 0) {
          prev = document.createElement('canvas');
          prev.width = mask.width;
          prev.height = mask.height;
          prev.getContext('2d')?.drawImage(mask, 0, 0);
        }
        mask.width = fogW;
        mask.height = fogH;
        if (prev) {
          mask.getContext('2d')?.drawImage(prev, 0, 0, fogW, fogH);
        }
      }
      return mask;
    };

    const stampStroke = (from: NormalizedPoint, to: NormalizedPoint) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const fogW = Math.max(160, Math.round(rect.width * 0.5));
      const fogH = Math.max(90, Math.round(rect.height * 0.5));
      const mask = ensureMaskCanvas(fogW, fogH);
      const mctx = mask.getContext('2d');
      if (!mctx) return;

      const x0 = from.x * fogW;
      const y0 = from.y * fogH;
      const x1 = to.x * fogW;
      const y1 = to.y * fogH;
      const dx = x1 - x0;
      const dy = y1 - y0;
      const dist = Math.hypot(dx, dy);
      const brushRadius = 28;
      const steps = Math.max(1, Math.min(80, Math.ceil(dist / 6)));

      for (let i = 0; i <= steps; i++) {
        const ratio = steps === 0 ? 1 : i / steps;
        const wx = x0 + dx * ratio;
        const wy = y0 + dy * ratio;
        const g = mctx.createRadialGradient(wx, wy, 2, wx, wy, brushRadius);
        g.addColorStop(0, 'rgba(0,0,0,0.85)');
        g.addColorStop(0.55, 'rgba(0,0,0,0.45)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        mctx.fillStyle = g;
        mctx.beginPath();
        mctx.arc(wx, wy, brushRadius, 0, Math.PI * 2);
        mctx.fill();
      }
      hasWipesRef.current = true;
      wipeVersionRef.current += 1;
    };

    const clearWipes = () => {
      const mask = wipeMaskCanvasRef.current;
      if (mask) {
        const mctx = mask.getContext('2d');
        mctx?.clearRect(0, 0, mask.width, mask.height);
      }
      hasWipesRef.current = false;
      fogPaintedKey = '';
      wipeVersionRef.current += 1;
    };

    const pointInCanvas = (e: { clientX: number; clientY: number }): NormalizedPoint | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      if (
        rect.width <= 0 ||
        rect.height <= 0 ||
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      ) {
        return null;
      }
      return {
        x: (e.clientX - rect.left) / rect.width,
        y: (e.clientY - rect.top) / rect.height,
      };
    };

    const triggerFoley = () => {
      const nowMs = performance.now();
      if (nowMs - lastFoleyMsRef.current > 420) {
        lastFoleyMsRef.current = nowMs;
        latestRef.current.onFoley?.('fog_wipe');
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      const p = latestRef.current;
      if (!p.active || p.surface === 'video_export') return;
      if (isInteractiveUiTarget(e.target)) return;
      const pt = pointInCanvas(e);
      if (!pt) return;

      // Secondary finger tap on touchscreens clears all fog wipe strokes (mirrors right-click on desktop)
      if (e.pointerType !== 'mouse' && e.isPrimary === false) {
        isLeftDrawing = false;
        strokeStarted = false;
        lastPoint = null;
        if (hasWipesRef.current) {
          clearWipes();
          renderFrame();
        }
        return;
      }

      // Right-click clears all fog wipe strokes immediately
      if (e.button === 2) {
        if (hasWipesRef.current) {
          clearWipes();
          suppressNextContextMenu = true;
          renderFrame();
        }
        return;
      }

      // Left button (or primary touch/pen) arms fog wiping; actual stroke starts on drag so plain clicks/taps leave zero stray dots
      if (e.button !== 0) return;
      // On touchscreens, ignore presses within 44px of viewport edges (system gesture / bezel / chrome zones)
      if (e.pointerType !== 'mouse') {
        const canvas = canvasRef.current;
        const rect = canvas?.getBoundingClientRect();
        if (rect) {
          const edgeMargin = 44;
          if (
            e.clientX - rect.left < edgeMargin ||
            rect.right - e.clientX < edgeMargin ||
            e.clientY - rect.top < edgeMargin ||
            rect.bottom - e.clientY < edgeMargin
          ) {
            return;
          }
        }
      }
      isLeftDrawing = true;
      strokeStarted = false;
      lastPoint = pt;
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!isLeftDrawing) return;
      const p = latestRef.current;
      if (!p.active || p.surface === 'video_export') return;
      if (e.pointerType === 'mouse' && (e.buttons & 1) !== 1) {
        isLeftDrawing = false;
        strokeStarted = false;
        lastPoint = null;
        return;
      }
      const pt = pointInCanvas(e);
      if (!pt) {
        lastPoint = null;
        return;
      }
      if (!strokeStarted && lastPoint) {
        const canvas = canvasRef.current;
        const rect = canvas?.getBoundingClientRect();
        const movePx = rect
          ? Math.hypot((pt.x - lastPoint.x) * rect.width, (pt.y - lastPoint.y) * rect.height)
          : 0;
        const dragThresholdPx = e.pointerType === 'mouse' ? 4 : 28;
        if (movePx < dragThresholdPx) return;
        strokeStarted = true;
      }
      stampStroke(lastPoint ?? pt, pt);
      lastPoint = pt;
      triggerFoley();
      if (!p.clock.isPlaying()) {
        renderFrame();
      }
    };

    const stopDrawing = () => {
      isLeftDrawing = false;
      strokeStarted = false;
      lastPoint = null;
    };

    const handleContextMenu = (e: MouseEvent) => {
      const p = latestRef.current;
      if (!p.active || p.surface === 'video_export') return;
      const shouldClear = suppressNextContextMenu || (hasWipesRef.current && !isInteractiveUiTarget(e.target) && Boolean(pointInCanvas(e)));
      if (!shouldClear) return;
      suppressNextContextMenu = false;
      if (hasWipesRef.current) {
        clearWipes();
        renderFrame();
      }
      e.preventDefault();
      e.stopPropagation();
    };

    window.addEventListener('pointerdown', handlePointerDown, { passive: true });
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', stopDrawing, { passive: true });
    window.addEventListener('pointercancel', stopDrawing, { passive: true });
    window.addEventListener('blur', stopDrawing);
    window.addEventListener('contextmenu', handleContextMenu, { capture: true });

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
        const key = `${width}x${height}|${p.transparentBg}|${wipeVersionRef.current}`;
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

      // Subtle coastal skyline silhouette rushing past at BPM pace (clean per-building rects — zero wrap-around diagonal flicker)
      const skylineSpan = Math.max(1, width * 2);
      const scrollPx = ((t * 68 * bpmRatio * p.motion) % skylineSpan + skylineSpan) % skylineSpan;
      const horizonY = height * 0.72;
      const bw = width / 12;
      ctx.fillStyle = 'rgba(5, 8, 15, 0.82)';
      ctx.fillRect(0, horizonY, width, height - horizonY);
      for (let i = 0; i < 20; i++) {
        const bx = ((i * (width / 10) - scrollPx) % skylineSpan + skylineSpan) % skylineSpan - width * 0.5;
        if (bx + bw < 0 || bx > width) continue;
        const bh = 36 + ((i * 29) % 88);
        ctx.fillRect(bx, horizonY - bh, bw, bh + 1);
      }

      // 2. Speeding city neon light ribbons synced to BPM
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      for (const rib of ribbons) {
        const prog = (rib.phase + t * rib.speed * bpmRatio * 0.42 * p.motion) % 1.35;
        const x = width * (1.15 - prog);
        const y = rib.yFrac * height;
        const len = rib.length * (0.85 + bpmRatio * 0.35 + p.chorusEnergy * 0.45);
        if (x + len < -24 || x > width + 24) continue;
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

        // Pre-cached soft circular bokeh halo (zero per-frame createRadialGradient allocation)
        const bokehSprite = getBokehSprite(col);
        ctx.drawImage(bokehSprite, x + len * 0.3 - 22, y - 22, 44, 44);
      }
      ctx.restore();

      // 3. Frosted condensation fog layer with interactive wipe mask (left-hold to wipe, right-click to clear)
      if (!hasWipesRef.current) {
        const fogGrad = ctx.createLinearGradient(0, 0, 0, height);
        fogGrad.addColorStop(0, 'rgba(198, 214, 232, 0.20)');
        fogGrad.addColorStop(0.55, 'rgba(182, 200, 220, 0.14)');
        fogGrad.addColorStop(1, 'rgba(170, 190, 214, 0.24)');
        ctx.fillStyle = fogGrad;
        ctx.fillRect(0, 0, width, height);
      } else {
        if (!fogCanvasRef.current) {
          fogCanvasRef.current = document.createElement('canvas');
        }
        const fogW = Math.max(160, Math.round(width * 0.5));
        const fogH = Math.max(90, Math.round(height * 0.5));
        const fogCanvas = fogCanvasRef.current;
        if (fogCanvas.width !== fogW || fogCanvas.height !== fogH) {
          fogCanvas.width = fogW;
          fogCanvas.height = fogH;
          fogPaintedKey = '';
        }
        const fogKey = `${fogW}x${fogH}|${wipeVersionRef.current}`;
        if (fogPaintedKey !== fogKey) {
          const fctx = fogCanvas.getContext('2d');
          if (fctx) {
            fctx.clearRect(0, 0, fogW, fogH);
            const fogGrad = fctx.createLinearGradient(0, 0, 0, fogH);
            fogGrad.addColorStop(0, 'rgba(198, 214, 232, 0.20)');
            fogGrad.addColorStop(0.55, 'rgba(182, 200, 220, 0.14)');
            fogGrad.addColorStop(1, 'rgba(170, 190, 214, 0.24)');
            fctx.fillStyle = fogGrad;
            fctx.fillRect(0, 0, fogW, fogH);

            const mask = ensureMaskCanvas(fogW, fogH);
            fctx.save();
            fctx.globalCompositeOperation = 'destination-out';
            fctx.drawImage(mask, 0, 0, fogW, fogH);
            fctx.restore();
            fogPaintedKey = fogKey;
          }
        }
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
      const p = latestRef.current;
      if (p.active && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        const isPlaying = p.clock.isPlaying();
        const minIntervalMs = resolveTargetFrameIntervalMs(p.qualityTier, {
          playing: isPlaying,
          surface: p.surface,
          layerRole: 'background',
          isAndroid,
          hidden: typeof document !== 'undefined' && document.hidden,
        });
        if (isPlaying && shouldSkipThrottledFrame(nowMs, lastPaintedMs, minIntervalMs)) return;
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
      clearWipes();
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopDrawing);
      window.removeEventListener('pointercancel', stopDrawing);
      window.removeEventListener('blur', stopDrawing);
      window.removeEventListener('contextmenu', handleContextMenu, { capture: true });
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
