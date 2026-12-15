// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { computeBeatPulse, resizeCanvasToParent } from '../backgrounds/bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';
import { sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from './lyricLayerTypes';

/**
 * lyric_movable_sundial — 【视觉独创 5】「活字日晷」
 * Tilted xuan-paper movable-type relief tray where unsung characters sit in subtle blind-debossed relief;
 * an oblique volumetric sundial beam sweeps across the active verse, lifting type blocks on beats with
 * real-time dynamic directional long shadows and developing rich pine-soot / cinnabar ink pigment.
 */
export const MovableSundialLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    let rafId = 0;
    let simSec = 0;
    let lastTs = performance.now();

    const renderFrame = (forcedSec?: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const p = latestRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'typography');
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      simSec = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? simSec + dt * Math.max(0.25, p.motion) : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);
      const beat = computeBeatPulse(t, p.bpm);

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const inkPal = p.palette.movableInk;

      // Sweeping sundial light azimuth strictly locked to CanonicalCharTimeline activeCharFloat
      const totalCharStates = Math.max(1, sampled.charStates.length);
      const exactFrac = Math.max(0, Math.min(1, sampled.activeCharFloat / totalCharStates));
      const beamX = width * (0.14 + exactFrac * 0.72);
      const beamY = height * 0.16;

      // 1. Subtle architectural movable-type wooden case grid lines (tilted slightly for sculptural relief)
      ctx.save();
      ctx.translate(width * 0.5, height * 0.5);
      ctx.rotate(-0.025);
      ctx.translate(-width * 0.5, -height * 0.5);

      const cell = 56;
      ctx.strokeStyle = p.lightSurface ? 'rgba(34, 28, 22, 0.085)' : 'rgba(240, 228, 206, 0.085)';
      ctx.lineWidth = 0.8;
      for (let x = width * 0.12; x <= width * 0.88; x += cell) {
        ctx.beginPath();
        ctx.moveTo(x, height * 0.22);
        ctx.lineTo(x, height * 0.78);
        ctx.stroke();
      }
      for (let y = height * 0.22; y <= height * 0.78; y += cell) {
        ctx.beginPath();
        ctx.moveTo(width * 0.12, y);
        ctx.lineTo(width * 0.88, y);
        ctx.stroke();
      }

      // 2. Oblique volumetric sundial light shaft sweeping across the letterpress bed
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const shaftGrad = ctx.createLinearGradient(beamX - 180, beamY, beamX + 180, height * 0.84);
      shaftGrad.addColorStop(0, 'rgba(255, 240, 206, 0.0)');
      shaftGrad.addColorStop(0.5, `rgba(255, 232, 184, ${(0.18 + beat * 0.08 + p.chorusEnergy * 0.09).toFixed(3)})`);
      shaftGrad.addColorStop(1, 'rgba(255, 240, 206, 0.0)');
      ctx.fillStyle = shaftGrad;
      ctx.beginPath();
      ctx.moveTo(beamX - 70, 0);
      ctx.lineTo(beamX + 95, 0);
      ctx.lineTo(beamX + 260, height);
      ctx.lineTo(beamX - 40, height);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      if (!p.showLyrics) {
        ctx.restore();
        ctx.restore();
        return;
      }

      // 3. Movable-type blocks for active verse with dynamic long shadows & exact per-char ink development
      const fsScale = p.fontScale ?? 1;
      const charStates = sampled.charStates;
      const chars = charStates.length > 0 ? charStates.map((c) => c.char) : Array.from(sampled.activeText.replace(/\s+/g, ' '));
      const isNarrowPortrait = width < 560;
      const maxPerRow = isNarrowPortrait && chars.length > 7 ? Math.ceil(chars.length / Math.ceil(chars.length / 7)) : chars.length;
      const rowCount = Math.max(1, Math.ceil(chars.length / Math.max(1, maxPerRow)));
      const gap = isNarrowPortrait ? 6 : 8;
      const rawBlock = Math.min(72, Math.max(36, (width * 0.82) / Math.max(6, maxPerRow + 0.6))) * Math.min(1.42, fsScale);
      const maxFitBlock = (width * 0.88) / Math.max(1, maxPerRow) - gap;
      const blockSize = Math.max(24, Math.min(rawBlock, maxFitBlock));
      const rowPitchY = blockSize + (isNarrowPortrait ? 14 : 18);
      const baseRowY = height * 0.49 - ((rowCount - 1) * rowPitchY) * 0.5;
      const bottomRowY = baseRowY + (rowCount - 1) * rowPitchY;

      chars.forEach((ch, idx) => {
        const rowIdx = Math.floor(idx / Math.max(1, maxPerRow));
        const colIdx = idx % Math.max(1, maxPerRow);
        const charsInThisRow = Math.min(maxPerRow, chars.length - rowIdx * maxPerRow);
        const thisRowW = charsInThisRow * (blockSize + gap) - gap;
        const rowStartX = (width - thisRowW) * 0.5;
        const bx = rowStartX + colIdx * (blockSize + gap) + blockSize * 0.5;
        const rowY = baseRowY + rowIdx * rowPitchY;
        const cs = charStates[idx];
        const charProg = cs ? cs.progress01 : 0;
        const lit = cs ? cs.isSung || cs.isActive || charProg > 0.02 : false;
        const activeHead = cs ? cs.isActive : false;
        const onsetLift = cs ? cs.onsetPulse01 * 5 : 0;
        const elevation = activeHead ? 9 + beat * 6 + onsetLift : lit ? 4.5 * charProg : 1.2;

        // Real-time directional long shadow cast opposite the sweeping sundial beam
        const shadowDx = ((bx - beamX) / Math.max(180, width * 0.4)) * 22 + 8;
        const shadowDy = 10 + elevation * 1.4;

        ctx.save();
        ctx.translate(bx, rowY - elevation);

        // Long cast shadow polygon
        ctx.fillStyle = p.lightSurface ? 'rgba(26, 22, 18, 0.22)' : 'rgba(0, 0, 0, 0.56)';
        ctx.beginPath();
        ctx.roundRect(
          -blockSize * 0.46 + shadowDx * 0.65,
          -blockSize * 0.46 + shadowDy * 0.65,
          blockSize * 0.92,
          blockSize * 0.92,
          5
        );
        ctx.fill();

        // Carved wood / ceramic letterpress die block
        ctx.fillStyle = p.lightSurface
          ? lit
            ? '#f5ede0'
            : '#e6ded0'
          : lit
            ? '#24211d'
            : '#171614';
        ctx.strokeStyle = activeHead
          ? hexToRgba(inkPal.accentGlow, 0.9)
          : p.lightSurface
            ? 'rgba(30, 24, 18, 0.24)'
            : 'rgba(235, 224, 206, 0.22)';
        ctx.lineWidth = activeHead ? 1.6 : 0.9;
        ctx.beginPath();
        ctx.roundRect(-blockSize * 0.46, -blockSize * 0.46, blockSize * 0.92, blockSize * 0.92, 5);
        ctx.fill();
        ctx.stroke();

        // Unsung -> subtle blind-debossed emboss; Swept by sundial -> developed rich ink color!
        ctx.font = `700 ${Math.round(blockSize * 0.62)}px ${sampled.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (lit) {
          ctx.fillStyle = activeHead ? inkPal.accentGlow : p.lightSurface ? inkPal.primaryText : '#f7f1e6';
        } else {
          // Blind debossed xuan relief
          ctx.fillStyle = p.lightSurface ? 'rgba(38, 32, 26, 0.22)' : 'rgba(245, 238, 224, 0.24)';
        }
        ctx.fillText(ch, 0, 1);
        ctx.restore();
      });

      // Unified translation directly underneath the carved movable-type row
      if (sampled.translation) {
        ctx.font = `500 ${Math.round(Math.max(16, blockSize * 0.36))}px ${sampled.fontCss}`;
        ctx.textAlign = 'center';
        ctx.fillStyle = p.lightSurface ? 'rgba(32, 26, 22, 0.82)' : 'rgba(248, 240, 224, 0.88)';
        ctx.fillText(sampled.translation, width * 0.5, bottomRowY + blockSize * 0.92, width * 0.84);
      }

      // Next line preview as quiet blind-debossed letterpress row underneath
      if (sampled.nextText) {
        ctx.font = `500 16px ${sampled.fontCss}`;
        ctx.textAlign = 'center';
        ctx.fillStyle = p.lightSurface ? 'rgba(32, 26, 22, 0.36)' : 'rgba(236, 228, 214, 0.36)';
        ctx.fillText(
          sampled.nextText,
          width * 0.5,
          bottomRowY + blockSize * (sampled.translation ? 1.56 : 1.18),
          width * 0.84
        );
      }

      // Cinnabar stamp seal (Aurune 活字印)
      ctx.strokeStyle = 'rgba(184, 50, 50, 0.72)';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(width * 0.85, height * 0.68, 26, 48);
      ctx.font = `700 10px "Georgia", "Songti SC", serif`;
      ctx.fillStyle = 'rgba(184, 50, 50, 0.85)';
      ctx.textAlign = 'center';
      ctx.fillText('AU', width * 0.85 + 13, height * 0.68 + 18);
      ctx.fillText('✦', width * 0.85 + 13, height * 0.68 + 36);

      ctx.restore();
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
    };
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="lyric-layer-movable-sundial"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
