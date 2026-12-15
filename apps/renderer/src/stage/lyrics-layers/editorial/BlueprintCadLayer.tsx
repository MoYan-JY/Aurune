// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { resizeCanvasToParent } from '../../backgrounds/bgLayerTypes';
import { hexToRgba } from '../../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from '../lyricLayerTypes';
import {
  AudioEnvelopeFilter,
  SpringCameraRig,
  evaluateTokenStates,
  fitCameraToBBox,
  packLyricTokens,
  tokenizeSampledLyricState,
  type LyricToken,
  type PackedLyricLayout,
} from '../../core';
import { evaluateCadRollupValue, solveCadDimensionAnnotations, type CadBox } from '../phase3Kernels';

const CAD_FONT = '"Noto Sans SC", "Microsoft YaHei", sans-serif';
const CAD_MONO = '"JetBrains Mono", "Consolas", monospace';

/**
 * lyric_blueprint_cad — Scheme 04「经纬蓝图 · Blueprint CAD」
 * 24px engineering coordinate grid + camera-coupled top/left pixel rulers + dashed pre-lock
 * cursor -> 80ms stroke outline -> solid fill + collision-free pixel dimension callouts
 * (`W / H / ∠` numeric rollup) + real `bpm / camelotKey` telemetry + chorus 45° cross-hatch
 * & top-right 3-band stem radar.
 */
export const BlueprintCadLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const audioFilter = new AudioEnvelopeFilter();
    const cameraRig = new SpringCameraRig('smooth');

    let rafId = 0;
    let lastWallMs = performance.now();
    let lastSimSec = 0;
    let simSec = 0;
    let cachedLineKey = '';
    let cachedTokens: LyricToken[] = [];
    let cachedLayout: PackedLyricLayout | null = null;
    let prevGhostLayout: PackedLyricLayout | null = null;
    let lineStartSec = 0;
    let lastViewportW = 0;
    let lastViewportH = 0;

    const renderFrame = (forcedSec?: number, exportFps = 60) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const p = latestRef.current;
      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'typography');
      if (width < 4 || height < 4) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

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
      const stems = p.sampleStemEnergies?.() ?? { vocals: 0.45, drums: 0.38, bass: 0.36, other: 0.4 };
      const env = audioFilter.update({
        dtSec: dt,
        timeSec: tSec,
        bpm: p.bpm,
        chorusEnergy: p.chorusEnergy,
        stems,
        deterministicSynthetic: isExport,
      });

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const viewportChanged = Math.abs(width - lastViewportW) > 1 || Math.abs(height - lastViewportH) > 1;
      const cadFont = sampled.fontCss || CAD_FONT;
      const lineKey = `${sampled.activeIdx}|${sampled.activeText}|${sampled.timingRev}|${sampled.fontKey}`;
      const fsScale = Math.max(0.7, Math.min(1.8, p.fontScale || 1));

      if (lineKey !== cachedLineKey || viewportChanged) {
        if (lineKey !== cachedLineKey && cachedLayout) {
          prevGhostLayout = cachedLayout;
          lineStartSec = simSec;
        }
        cachedLineKey = lineKey;
        lastViewportW = width;
        lastViewportH = height;
        cachedTokens = tokenizeSampledLyricState(sampled, { chorusEnergy: p.chorusEnergy });
        const basePx = Math.round(Math.min(width * 0.075, height * 0.13) * fsScale);
        cachedLayout = packLyricTokens(cachedTokens, {
          lineIndex: Math.max(0, sampled.activeIdx),
          lineText: sampled.activeText,
          baseHeroFontPx: basePx,
          fontFamily: cadFont,
          allowVertical: true,
        });
        const fit = fitCameraToBBox(cachedLayout.unionBBox, width, height, 0.68);
        cameraRig.setTarget(
          {
            pos: fit.targetPos,
            zoom: fit.targetZoom,
            rollRad: reducedMotion ? 0 : ((sampled.activeIdx % 3) - 1) * 0.015,
            mode: 'smooth',
          },
          { reducedMotion, motion: p.motion }
        );
        if (isExport) {
          cameraRig.snapToTarget();
        }
      }

      const cam = cameraRig.step(dt, { reducedMotion, motion: p.motion });
      const camX = cam.pos[0];
      const camY = cam.pos[1];

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);
      const gridColor = p.lightSurface ? '#1A3B5C' : '#6CC8FF';
      const primaryStroke = p.lightSurface ? '#0D2137' : '#ECF8FF';
      const accentStroke = ink.accent;

      // Subtle Prussian blueprint wash ONLY when non-transparent
      if (!p.transparentBg && !p.lightSurface) {
        ctx.fillStyle = 'rgba(11, 27, 46, 0.34)';
        ctx.fillRect(0, 0, width, height);
      }

      // 1. 24px Engineering Coordinate Grid + beat-wave crosshair pulses
      const gridStep = 24;
      const ox = ((-camX * 0.45) % gridStep + gridStep) % gridStep;
      const oy = ((-camY * 0.45) % gridStep + gridStep) % gridStep;

      if (!p.transparentBg || p.qualityTier !== 'eco') {
        ctx.save();
        ctx.lineWidth = 0.75;
        ctx.strokeStyle = hexToRgba(gridColor, p.transparentBg ? 0.12 : 0.16);
        ctx.beginPath();
        for (let x = Math.round(ox) + 0.5; x < width; x += gridStep) {
          ctx.moveTo(x, 22);
          ctx.lineTo(x, height);
        }
        for (let y = Math.round(oy) + 0.5; y < height; y += gridStep) {
          ctx.moveTo(22, y);
          ctx.lineTo(width, y);
        }
        ctx.stroke();

        // Major 120px crosshairs pulsing outward on beat
        const majorStep = gridStep * 5;
        const mox = ((-camX * 0.45) % majorStep + majorStep) % majorStep;
        const moy = ((-camY * 0.45) % majorStep + majorStep) % majorStep;
        const cx = width * 0.5;
        const cy = height * 0.5;
        const waveR = env.beatPhase * Math.hypot(width, height) * 0.55;
        for (let x = mox; x < width; x += majorStep) {
          for (let y = moy; y < height; y += majorStep) {
            const dist = Math.hypot(x - cx, y - cy);
            const pulse = Math.exp(-Math.pow((dist - waveR) / 90, 2)) * env.beatImpulse;
            ctx.strokeStyle = hexToRgba(pulse > 0.2 ? accentStroke : gridColor, 0.22 + pulse * 0.65);
            ctx.beginPath();
            ctx.moveTo(x - 4, y + 0.5);
            ctx.lineTo(x + 4, y + 0.5);
            ctx.moveTo(x + 0.5, y - 4);
            ctx.lineTo(x + 0.5, y + 4);
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // 2. Top & Left Live Scrolling Pixel Rulers
      ctx.save();
      ctx.strokeStyle = hexToRgba(gridColor, 0.45);
      ctx.fillStyle = hexToRgba(gridColor, 0.68);
      ctx.font = `500 9.5px ${CAD_MONO}`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(22, 22.5);
      ctx.lineTo(width, 22.5);
      ctx.moveTo(22.5, 22);
      ctx.lineTo(22.5, height);
      ctx.stroke();

      const rulerStep = 48;
      for (let x = 24; x < width; x += rulerStep) {
        const worldPx = Math.round(x + camX);
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 14);
        ctx.lineTo(x + 0.5, 22);
        ctx.stroke();
        if (x % 96 === 24) {
          ctx.fillText(String(worldPx), x + 3, 12);
        }
      }
      for (let y = 36; y < height; y += rulerStep) {
        const worldPy = Math.round(y + camY);
        ctx.beginPath();
        ctx.moveTo(14, y + 0.5);
        ctx.lineTo(22, y + 0.5);
        ctx.stroke();
        if (y % 96 === 36) {
          ctx.save();
          ctx.translate(11, y + 2);
          ctx.rotate(-Math.PI * 0.5);
          ctx.fillText(String(worldPy), 0, 0);
          ctx.restore();
        }
      }
      ctx.restore();

      // 3. Camera-Transformed CAD Drafting Space
      if (p.showLyrics && cachedLayout) {
        const tokenStates = evaluateTokenStates(cachedTokens, sampled.effectiveMs);
        const stateById = new Map(tokenStates.map((s) => [s.token.id, s]));
        const activeLineObj = sampled.activeIdx >= 0 ? sampled.lines[sampled.activeIdx] : null;
        const lineElapsed =
          isExport && activeLineObj
            ? Math.max(0, (sampled.effectiveMs - activeLineObj.startMs) / 1000)
            : Math.max(0, simSec - lineStartSec);

        ctx.save();
        ctx.translate(width * 0.5, height * 0.5);
        ctx.rotate(cam.rollRad);
        ctx.scale(cam.zoom, cam.zoom);
        ctx.translate(-camX, -camY);

        // Previous line ghost blueprint drafting trace (12% opacity)
        if (prevGhostLayout && p.qualityTier !== 'eco') {
          ctx.save();
          ctx.translate(-34, -26);
          ctx.strokeStyle = hexToRgba(gridColor, 0.14);
          ctx.lineWidth = 0.9;
          for (const b of prevGhostLayout.boxes) {
            ctx.save();
            ctx.translate(b.x + b.width * 0.5, b.y + b.height * 0.5);
            if (b.direction === 'vertical') ctx.rotate(Math.PI * 0.5);
            ctx.font = `700 ${b.fontSizePx}px ${cadFont}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.strokeText(b.token.text, 0, 0);
            ctx.restore();
          }
          ctx.restore();
        }

        // Chorus 45° diagonal cross-hatch fill behind union box
        const ub = cachedLayout.unionBBox;
        if (p.chorusEnergy > 0.55) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(ub.minX - 10, ub.minY - 10, ub.width + 20, ub.height + 20);
          ctx.clip();
          ctx.strokeStyle = hexToRgba(accentStroke, 0.18 * p.chorusEnergy);
          ctx.lineWidth = 0.85;
          const hatchGap = 12;
          ctx.beginPath();
          for (let d = -ub.height - 20; d < ub.width + ub.height + 40; d += hatchGap) {
            ctx.moveTo(ub.minX - 10 + d, ub.minY - 10);
            ctx.lineTo(ub.minX - 10 + d - (ub.height + 20), ub.minY + ub.height + 10);
          }
          ctx.stroke();
          ctx.restore();
        }

        // Token drafting: dashed pre-lock box -> 80ms stroke outline -> solid fill
        const obstacles: CadBox[] = [];
        for (const box of cachedLayout.boxes) {
          obstacles.push({ x: box.x, y: box.y, width: box.width, height: box.height });
          const st = stateById.get(box.token.id);
          const isAnticipating = (st?.anticipationProgress ?? 0) > 0 && !(st?.isActive || st?.isSung);
          const isActive = st?.isActive ?? false;
          const isSung = st?.isSung ?? false;
          const wordProgress = st?.progress ?? 0;

          // Dashed 0.75px bounding frame + corner + crosshairs
          ctx.save();
          ctx.setLineDash([4, 3]);
          ctx.lineWidth = 0.75;
          ctx.strokeStyle = hexToRgba(
            isActive ? accentStroke : gridColor,
            isActive ? 0.8 : isAnticipating ? 0.58 : 0.25
          );
          ctx.strokeRect(box.x, box.y, box.width, box.height);
          ctx.setLineDash([]);
          ctx.restore();

          // Four corner + marks
          const corners: Array<[number, number]> = [
            [box.x, box.y],
            [box.x + box.width, box.y],
            [box.x, box.y + box.height],
            [box.x + box.width, box.y + box.height],
          ];
          ctx.strokeStyle = hexToRgba(isActive ? accentStroke : gridColor, 0.72);
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (const [cx0, cy0] of corners) {
            ctx.moveTo(cx0 - 3, cy0);
            ctx.lineTo(cx0 + 3, cy0);
            ctx.moveTo(cx0, cy0 - 3);
            ctx.lineTo(cx0, cy0 + 3);
          }
          ctx.stroke();

          ctx.save();
          ctx.translate(box.x + box.width * 0.5, box.y + box.height * 0.5);
          if (box.direction === 'vertical') ctx.rotate(Math.PI * 0.5);
          ctx.font = `${box.token.tier === 'hero' ? 800 : 600} ${box.fontSizePx}px ${cadFont}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          // Outline pass (0..80ms)
          const strokeAlpha = isSung || isActive ? 0.92 : isAnticipating ? 0.45 : 0.28;
          ctx.lineWidth = box.token.tier === 'hero' ? 1.5 : 1.05;
          ctx.strokeStyle = hexToRgba(isActive ? accentStroke : primaryStroke, strokeAlpha);
          ctx.strokeText(box.token.text, 0, 0);

          // Solid fill pass (after initial outline)
          const fillAlpha = isSung
            ? 0.95
            : isActive
              ? Math.min(1, Math.max(0, (wordProgress - 0.15) / 0.35))
              : 0;
          if (fillAlpha > 0.01) {
            ctx.fillStyle = hexToRgba(isActive && box.token.tier === 'hero' ? accentStroke : primaryStroke, fillAlpha);
            ctx.fillText(box.token.text, 0, 0);
          }
          ctx.restore();
        }

        // Collision-free Dimension Callouts (`W / H / ∠`) with numeric rollup
        const slantDeg = Math.abs((cam.rollRad * 180) / Math.PI) + (p.chorusEnergy > 0.55 ? 18.5 : 0);
        const callouts = solveCadDimensionAnnotations(
          { x: ub.minX, y: ub.minY, width: ub.width, height: ub.height },
          obstacles,
          slantDeg || 18.5
        );

        ctx.save();
        ctx.font = `500 12px ${CAD_MONO}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const c of callouts) {
          const val = evaluateCadRollupValue(c.targetValue, lineElapsed, 0.24);
          const formatted =
            c.kind === 'angle' ? `${c.prefix}${val.toFixed(1)}${c.unit}` : `${c.prefix}${Math.round(val).toString().padStart(3, '0')}${c.unit}`;
          ctx.strokeStyle = hexToRgba(gridColor, 0.65);
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(c.x1, c.y1);
          ctx.lineTo(c.x2, c.y2);
          ctx.stroke();

          ctx.fillStyle = hexToRgba(accentStroke, 0.92);
          ctx.fillText(formatted, c.labelX, c.labelY);
        }
        ctx.restore();
        ctx.restore();

        // Translation subtitle below union frame
        if (sampled.translation) {
          ctx.save();
          ctx.font = `500 ${Math.max(14, Math.round(18 * fsScale))}px ${cadFont}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = hexToRgba(primaryStroke, 0.78);
          ctx.fillText(sampled.translation, width * 0.5, height - 42, width * 0.78);
          ctx.restore();
        }
      }

      // 4. Bottom-Left Real BPM / Camelot Key Telemetry Box
      ctx.save();
      ctx.font = `500 11px ${CAD_MONO}`;
      ctx.fillStyle = hexToRgba(gridColor, 0.85);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      const bpmTxt = `${Math.round(p.bpm || 112)} BPM`;
      const keyTxt = p.camelotKey || '8A';
      ctx.fillText(`AURUNE CAD // ${bpmTxt} · KEY ${keyTxt} · SCALE ${cam.zoom.toFixed(2)}×`, 34, height - 16);
      ctx.restore();

      // 5. Top-Right Mini 3-Band Stem Radar (disabled in eco tier)
      if (p.qualityTier !== 'eco') {
        const rx = width - 62;
        const ry = 66;
        const rMax = 30;
        ctx.save();
        ctx.strokeStyle = hexToRgba(gridColor, 0.35);
        ctx.lineWidth = 0.8;
        for (const frac of [0.5, 1.0]) {
          ctx.beginPath();
          ctx.arc(rx, ry, rMax * frac, 0, Math.PI * 2);
          ctx.stroke();
        }
        const axes = [
          { ang: -Math.PI * 0.5, val: stems.vocals, label: 'VOC' },
          { ang: Math.PI / 6, val: stems.drums, label: 'DRM' },
          { ang: (5 * Math.PI) / 6, val: stems.bass, label: 'BAS' },
        ];
        ctx.beginPath();
        axes.forEach((ax, i) => {
          const rr = rMax * (0.25 + 0.75 * Math.max(0, Math.min(1, ax.val)));
          const px = rx + Math.cos(ax.ang) * rr;
          const py = ry + Math.sin(ax.ang) * rr;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
        ctx.fillStyle = hexToRgba(accentStroke, 0.28);
        ctx.fill();
        ctx.strokeStyle = hexToRgba(accentStroke, 0.88);
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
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
    };
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="lyric-layer-blueprint-cad"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
