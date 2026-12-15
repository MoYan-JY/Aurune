// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { resizeCanvasToParent } from '../../backgrounds/bgLayerTypes';
import { hexToRgba } from '../../modes/stageModeUtils';
import { getInkColors, resolveActiveLyricFont, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from '../lyricLayerTypes';
import {
  AudioEnvelopeFilter,
  evaluateTokenStates,
  tokenizeSampledLyricState,
  type LyricToken,
} from '../../core';
import {
  SPLIT_FLAP_COLS,
  SPLIT_FLAP_ROWS,
  SplitFlapBoardState,
  evaluateFlapFlipMotion,
  type SplitFlapCell,
} from '../phase1Kernels';

const FLAP_FONT = '"Noto Sans SC", "JetBrains Mono", "Microsoft YaHei", sans-serif';

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function formatFlapClock(sec: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * lyric_split_flap — Aurune 方案 13「机械翻牌 · Split-Flap Terminal」
 * European vintage Solari 12×4 mechanical split-flap matrix with 24ms cascade wave,
 * 4-layer gravity flip + 12% landing bounce, cosine occlusion shading (0.4 + 0.6*cos θ),
 * per-cell top LED spotlight, beat-driven colored blank status flaps & dirty-flagged near-0% idle redraw.
 */
export const SplitFlapLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const board = new SplitFlapBoardState(SPLIT_FLAP_COLS, SPLIT_FLAP_ROWS);
    const audioFilter = new AudioEnvelopeFilter();

    let rafId = 0;
    let simSec = 0;
    let lastTs = performance.now();
    let lastFoleyMs = -1000;
    let lastWaveMs = -1000;
    let lastClockText = '';
    let lastSizeKey = '';
    let lastStyleKey = '';
    let cachedLineKey = '';
    let cachedTokens: LyricToken[] = [];
    let forceRedraw = true;

    const drawSingleFlap = (
      ctx: CanvasRenderingContext2D,
      cell: SplitFlapCell,
      x: number,
      y: number,
      w: number,
      h: number,
      accentHex: string,
      glowScale: number
    ) => {
      const halfH = h * 0.5;
      const midY = y + halfH;
      const radius = Math.max(3, Math.min(7, w * 0.1));
      const baseBg = cell.accentColor ? cell.accentColor : '#151618';
      const baseBgBottom = cell.accentColor ? cell.accentColor : '#1b1d20';
      const charColor = cell.accentColor ? '#ffffff' : '#f4f0e6';
      const fontSize = Math.round(Math.min(w * 0.66, h * 0.58));

      const drawHalfText = (ch: string, isTop: boolean, shade: number, bg: string) => {
        ctx.save();
        roundRectPath(ctx, x, y, w, h, radius);
        ctx.clip();
        ctx.beginPath();
        ctx.rect(x, isTop ? y : midY, w, halfH);
        ctx.clip();

        ctx.fillStyle = bg;
        ctx.fillRect(x, isTop ? y : midY, w, halfH);

        // Apply physical cosine occlusion shading overlay
        if (shade < 0.99) {
          ctx.fillStyle = `rgba(0, 0, 0, ${(1 - shade).toFixed(3)})`;
          ctx.fillRect(x, isTop ? y : midY, w, halfH);
        }

        if (ch && ch !== ' ') {
          ctx.font = `800 ${fontSize}px ${resolveActiveLyricFont().fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = charColor;
          ctx.fillText(ch, x + w * 0.5, midY + 1, w * 0.88);
        }
        ctx.restore();
      };

      // Layer 1 & 2: Static upper target half & static lower current half
      const staticTopChar = cell.isFlipping ? cell.nextChar : cell.currentChar;
      drawHalfText(staticTopChar, true, 0.94, baseBg);
      drawHalfText(cell.currentChar, false, 1.0, baseBgBottom);

      // Layer 3 & 4: Active rotating flap half with 0.4 + 0.6*cos(θ) shading & 12% micro-bounce
      if (cell.isFlipping && cell.flipProgress > 0) {
        const motion = evaluateFlapFlipMotion(cell.flipProgress);
        const scaleY = Math.max(0.03, Math.cos(motion.angleRad));

        ctx.save();
        ctx.translate(0, midY);
        ctx.scale(1, scaleY);
        ctx.translate(0, -midY);
        if (motion.phase === 'top_falling') {
          drawHalfText(cell.currentChar, true, motion.shade, baseBg);
        } else {
          drawHalfText(cell.nextChar, false, motion.shade, baseBgBottom);
        }
        ctx.restore();
      }

      // Center mechanical hinge gap & side axle pins
      ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
      ctx.fillRect(x, midY - 1, w, 2);
      ctx.fillStyle = 'rgba(210, 206, 198, 0.36)';
      ctx.fillRect(x + 1, midY - 2.5, 2.5, 5);
      ctx.fillRect(x + w - 3.5, midY - 2.5, 2.5, 5);

      // Independent recessed top warm-amber/accent LED slot illumination for active sung character
      if (cell.ledGlow > 0.02) {
        const ledAlpha = Math.min(1, cell.ledGlow * glowScale);
        ctx.fillStyle = hexToRgba(accentHex, ledAlpha * 0.92);
        ctx.fillRect(x + w * 0.18, y + 2, w * 0.64, 3);
        const spot = ctx.createLinearGradient(x, y, x, y + h * 0.72);
        spot.addColorStop(0, hexToRgba(accentHex, ledAlpha * 0.34));
        spot.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = spot;
        ctx.fillRect(x, y, w, h * 0.72);
      }

      // Metallic card bezel outline
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      roundRectPath(ctx, x, y, w, h, radius);
      ctx.stroke();
    };

    const renderFrame = (forcedSec?: number) => {
      const p = latestRef.current;
      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'typography');
      const now = performance.now();
      const dt = forcedSec !== undefined ? 1 / 60 : Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const reducedMotion = p.qualityTier === 'still' || p.motion <= 0.2;
      const motionFactor = p.qualityTier === 'still' ? 0 : Math.max(0.15, p.motion);
      simSec = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? simSec + dt * motionFactor : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);
      const nowMs = t * 1000;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (!p.showLyrics) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        forceRedraw = true;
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
      const lineKey = `${sampled.activeIdx}|${sampled.activeText}|${sampled.timingRev}`;
      if (lineKey !== cachedLineKey) {
        cachedLineKey = lineKey;
        cachedTokens = tokenizeSampledLyricState(sampled, { chorusEnergy: audio.chorusEnergy });
      }
      const tokens = cachedTokens;
      const tokenStates = evaluateTokenStates(tokens, sampled.effectiveMs, 260);

      // Mark hero word character indices for colored contrast flap emphasis
      const heroCharSet = new Set<number>();
      let activeCharIdx = -1;
      let charCursor = 0;
      for (let i = 0; i < tokens.length; i++) {
        const tk = tokens[i];
        const st = tokenStates[i];
        const len = Array.from(tk.text).length;
        if (tk.tier === 'hero') {
          for (let k = 0; k < len; k++) heroCharSet.add(charCursor + k);
        }
        if (st?.isActive) {
          activeCharIdx = charCursor + Math.min(len - 1, Math.floor(st.progress * len));
        }
        charCursor += len;
      }

      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);
      const lineScheduled = board.setLyricText(sampled.activeText, nowMs, {
        heroCharIndices: heroCharSet,
        accentHex: ink.accent,
        instant: reducedMotion || forcedSec !== undefined,
      });

      // Throttled tactile mechanical foley callback on fresh phrase cascade (abs handles backward scrubbing)
      if (lineScheduled && !reducedMotion && forcedSec === undefined && Math.abs(nowMs - lastFoleyMs) > 420) {
        lastFoleyMs = nowMs;
        p.onFoley?.('cut_whoosh');
      }

      // Beat / snare blank status flap wave
      if (
        !reducedMotion &&
        p.qualityTier !== 'eco' &&
        (audio.beatImpulse > 0.72 || audio.snareImpulse > 0.65) &&
        Math.abs(nowMs - lastWaveMs) > 580
      ) {
        lastWaveMs = nowMs;
        board.triggerBlankAccentWave(nowMs, Math.max(audio.beatImpulse, audio.snareImpulse));
      }

      const stepRes = board.step(nowMs);
      const ledChanged = board.updateLedSpotlight(activeCharIdx, audio.vocal);
      const clockText = formatFlapClock(t);
      const clockChanged = clockText !== lastClockText;
      const sizeKey = `${width}x${height}@${dpr}`;
      const styleKey = `${p.lightSurface ? 'L' : 'D'}|${ink.accent}|${p.transparentBg ? 'T' : 'O'}|${p.fontScale ?? 1}|${p.glowScale ?? 1}|${sampled.translation}|${sampled.fontKey}`;

      // Dirty-flag idle optimization: skip full canvas repaint when board is completely stationary!
      if (
        !forceRedraw &&
        !lineScheduled &&
        !stepRes.dirty &&
        !ledChanged &&
        !clockChanged &&
        sizeKey === lastSizeKey &&
        styleKey === lastStyleKey
      ) {
        return;
      }
      forceRedraw = false;
      lastClockText = clockText;
      lastSizeKey = sizeKey;
      lastStyleKey = styleKey;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const isPortrait = width < height * 0.92;
      const scaleFactor = Math.max(0.72, Math.min(1.18, p.fontScale ?? 1));
      const boardW = Math.min(width * (isPortrait ? 0.94 : 0.86), 980 * scaleFactor);
      const padX = isPortrait ? 10 : Math.max(18, boardW * 0.032);
      const padY = isPortrait ? 12 : Math.max(18, boardW * 0.032);
      const gapX = isPortrait ? 3 : Math.max(6, boardW * 0.009);
      const gapY = isPortrait ? 6 : Math.max(10, boardW * 0.014);
      const cellW = (boardW - padX * 2 - gapX * (SPLIT_FLAP_COLS - 1)) / SPLIT_FLAP_COLS;
      const cellH = Math.min(
        cellW * (isPortrait ? 1.55 : 1.38),
        (height * (isPortrait ? 0.38 : 0.56) - padY * 2 - gapY * (SPLIT_FLAP_ROWS - 1)) / SPLIT_FLAP_ROWS
      );
      const boardH = padY * 2 + cellH * SPLIT_FLAP_ROWS + gapY * (SPLIT_FLAP_ROWS - 1) + 34;

      const bx = (width - boardW) * 0.5;
      const by = isPortrait ? Math.max(76, height * 0.37 - boardH * 0.5) : (height - boardH) * 0.5;

      // Brushed dark anodized aluminum Solari terminal housing frame
      ctx.fillStyle = p.lightSurface ? 'rgba(26, 27, 30, 0.94)' : 'rgba(18, 19, 22, 0.9)';
      roundRectPath(ctx, bx, by, boardW, boardH, 16);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1.5;
      roundRectPath(ctx, bx, by, boardW, boardH, 16);
      ctx.stroke();

      // Soft warm architectural top spotlight falloff across chassis
      const topLight = ctx.createLinearGradient(bx, by, bx, by + boardH * 0.45);
      topLight.addColorStop(0, 'rgba(255, 232, 194, 0.09)');
      topLight.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = topLight;
      roundRectPath(ctx, bx + 2, by + 2, boardW - 4, boardH * 0.45, 14);
      ctx.fill();

      // Render all 12×4 mechanical split-flap cells
      for (const cell of board.cells) {
        const cx = bx + padX + cell.col * (cellW + gapX);
        const cy = by + padY + cell.row * (cellH + gapY);
        drawSingleFlap(ctx, cell, cx, cy, cellW, cellH, ink.accent, p.glowScale ?? 1);
      }

      // Bottom bar: station route label + mechanical split-flap timer
      const footerY = by + boardH - 20;
      const digits = Array.from(clockText);
      const dw = isPortrait ? 14 : 18;
      const dh = isPortrait ? 18 : 22;
      const dGap = isPortrait ? 2 : 3;
      const timerTotalW = digits.length * (dw + dGap);
      const startX = bx + boardW - padX - timerTotalW;
      ctx.font = `600 ${isPortrait ? 9.5 : 11}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(232, 226, 214, 0.52)';
      ctx.fillText(
        `AURUNE · ${sampled.trackTitle.slice(0, isPortrait ? 14 : 26).toUpperCase()}`,
        bx + padX,
        footerY,
        Math.max(60, startX - (bx + padX) - 8)
      );
      for (let i = 0; i < digits.length; i++) {
        const dx = startX + i * (dw + dGap);
        const dy = footerY - dh * 0.5;
        ctx.fillStyle = '#0e0f11';
        roundRectPath(ctx, dx, dy, dw, dh, 3);
        ctx.fill();
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillRect(dx, footerY - 0.5, dw, 1);
        ctx.font = '700 12px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = ink.accent;
        ctx.fillText(digits[i], dx + dw * 0.5, footerY + 0.5);
      }

      // Optional translation line neatly below terminal frame
      if (sampled.translation) {
        ctx.font = `500 ${Math.max(15, Math.round(18 * scaleFactor))}px ${sampled.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = hexToRgba(ink.primary, 0.85);
        ctx.fillText(sampled.translation, width * 0.5, Math.min(height - 34, by + boardH + 14), boardW);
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
      data-testid="lyric-layer-split-flap"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
