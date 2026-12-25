// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { tokenizeLyricLine } from '../../core/lyricTokenEngine';
import type { StageModeRendererProps } from '../stageModeUtils';
import {
  clamp01,
  computeInterludeBouncingBalls,
  easeOutExpo,
  selectConstructCurtain,
} from './cinemaModeKernels';
import {
  buildCinemaPalette,
  drawCinemaWhisperPreview,
  drawLiquidSilkBackdrop,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';

/**
 * Cinema Stage Mode 02: `chroma_construct` (凝彩构形)
 * Swiss Constructivist & Bauhaus masking curtains revealing flowing fluid beneath,
 * blue-noise dithered gradient edges, optical pinstripe slit ribbon with pixel-level
 * difference inversion, blur-to-sharp character focus reveal, and interlude bouncing spheres.
 */
export const ChromaConstructMode: React.FC<StageModeRendererProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    if (!props.active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Pre-build tiny stipple dither tile (0 per-frame allocation)
    const ditherCanvas = document.createElement('canvas');
    ditherCanvas.width = 48;
    ditherCanvas.height = 48;
    const dCtx = ditherCanvas.getContext('2d');
    if (dCtx) {
      for (let y = 0; y < 48; y += 2) {
        for (let x = 0; x < 48; x += 2) {
          const hash = ((x * 73856093) ^ (y * 19349663)) & 255;
          if (hash > 132) {
            dCtx.fillStyle = hash > 200 ? 'rgba(255,255,255,0.22)' : 'rgba(18,20,24,0.24)';
            dCtx.fillRect(x, y, 1.5, 1.5);
          }
        }
      }
    }
    const ditherPattern = ctx.createPattern(ditherCanvas, 'repeat');

    const audioFilter = new AudioEnvelopeFilter();
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let rafId = 0;

    const render = (nowMs: number) => {
      const p = propsRef.current;
      if (!p.active) return;
      if (shouldSkipCinemaFrame(p.surface, p.qualityTier, nowMs, lastPaintedRef, true)) {
        rafId = requestAnimationFrame(render);
        return;
      }
      const { w, h, dpr } = syncCanvasSize(canvas, p.qualityTier, p.surface);
      const { timeSec, dtSec } = resolveCinemaFrameTime(
        p.surface,
        p.clock,
        nowMs,
        lastNowRef,
        simElapsedRef,
        p.tuning.speed
      );
      const audio = sampleCinemaAudio(audioFilter, timeSec, dtSec, p.chorusActive, p.tuning.intensity, p.surface);
      const pal = buildCinemaPalette(p.themeAccent);
      const lyricState = sampleStageModeLyrics(p, timeSec);

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 1. Underlying silk current (seen through Constructivist cutouts)
      drawLiquidSilkBackdrop(ctx, w, h, timeSec, pal, audio, {
        transparentBg: p.transparentBg,
        intensity: p.tuning.intensity,
        ridgeHighlight: 0.82,
      });

      const lineIdx = Math.max(0, lyricState.activeIdx);
      const isInterlude = !lyricState.activeLine || lyricState.activeText.trim().length === 0;
      const curtain = selectConstructCurtain(lineIdx, isInterlude);
      const lightPaper = curtain === 'horizontal_slit' || curtain === 'film_sprockets' || curtain === 'celestial_oculus';

      // 2. Architectural Cutout Curtain Mask (uses evenodd path to punch real windows to silk underneath)
      if (!p.transparentBg) {
        ctx.save();
        ctx.fillStyle = lightPaper ? '#cacccf' : '#1b1d21';
        ctx.beginPath();
        ctx.rect(0, 0, w, h);

        if (curtain === 'horizontal_slit') {
          const slitH = h * (0.2 + audio.bass * 0.03);
          const slitY = h * 0.14;
          ctx.rect(0, slitY, w, slitH);
        } else if (curtain === 'nine_grid_spot') {
          // Dark curtain with glowing center cell & curved grid lines
          const cellW = w * 0.28;
          const cellH = h * 0.28;
          ctx.rect(w * 0.5 - cellW * 0.5, h * 0.5 - cellH * 0.5, cellW, cellH);
        } else if (curtain === 'inverted_triangle') {
          ctx.moveTo(w * 0.22, 0);
          ctx.lineTo(w * 0.78, 0);
          ctx.lineTo(w * 0.5, h * 0.52);
          ctx.closePath();
        } else if (curtain === 'film_sprockets') {
          // Wide curved cinema frame + left/right sprocket cutouts
          ctx.rect(w * 0.18, h * 0.12, w * 0.64, h * 0.5);
          for (let s = 0; s < 5; s++) {
            const sy = h * (0.14 + s * 0.13);
            ctx.rect(w * 0.035, sy, w * 0.055, h * 0.065);
            ctx.rect(w * 0.91, sy, w * 0.055, h * 0.065);
          }
        } else if (curtain === 'dual_arch_screen') {
          const slitW = w * 0.24;
          ctx.rect(w * 0.5 - slitW * 0.5, 0, slitW, h);
        } else {
          // Celestial oculus right-hand circular window
          const r = Math.min(w, h) * (0.27 + audio.bass * 0.02);
          ctx.moveTo(w * 0.72 + r, h * 0.48);
          ctx.arc(w * 0.72, h * 0.48, r, 0, Math.PI * 2);
        }
        ctx.fill('evenodd');

        // Stipple dither overlay blocks for Risograph/Bauhaus texture
        if (ditherPattern) {
          ctx.fillStyle = ditherPattern;
          ctx.globalAlpha = 0.52;
          ctx.fillRect(0, 0, w, h);
          ctx.globalAlpha = 1;
        }

        // Architectural geometry details per curtain
        ctx.strokeStyle = lightPaper ? 'rgba(20, 22, 26, 0.26)' : 'rgba(244, 246, 252, 0.22)';
        ctx.lineWidth = 1.2;

        if (curtain === 'horizontal_slit') {
          ctx.fillStyle = 'rgba(28, 30, 35, 0.55)';
          ctx.fillRect(w * 0.68, h * 0.06, w * 0.14, h * 0.36);
        } else if (curtain === 'nine_grid_spot') {
          // Barrel-curved 3x3 grid lines
          for (let g = 1; g <= 2; g++) {
            const gx = (w / 3) * g;
            const gy = (h / 3) * g;
            ctx.beginPath();
            ctx.moveTo(gx, 0);
            ctx.quadraticCurveTo(gx + (g === 1 ? -18 : 18), h * 0.5, gx, h);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(0, gy);
            ctx.quadraticCurveTo(w * 0.5, gy + (g === 1 ? -16 : 16), w, gy);
            ctx.stroke();
          }
          // Bright solid center cell behind lyric for crisp inversion contrast
          ctx.fillStyle = '#d4d6da';
          ctx.fillRect(w * 0.36, h * 0.36, w * 0.28, h * 0.28);
        } else if (curtain === 'celestial_oculus') {
          const r = Math.min(w, h) * (0.27 + audio.bass * 0.02);
          ctx.beginPath();
          ctx.arc(w * 0.72, h * 0.48, r + 14, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
          ctx.fillRect(0, h * 0.46, w * 0.54, h * 0.042);

          // Diagonal track + beat-bouncing black spheres
          ctx.beginPath();
          ctx.moveTo(0, h * 0.72);
          ctx.lineTo(w * 0.62, h * 0.94);
          ctx.stroke();
          const balls = computeInterludeBouncingBalls(timeSec, 112, 4);
          ctx.fillStyle = '#14161a';
          for (const b of balls) {
            const bx = w * 0.62 * b.t;
            const by = h * (0.72 + 0.22 * b.t) - b.bounceY * 42;
            ctx.beginPath();
            ctx.arc(bx, by, b.radius, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }

      // 3. Diagonal Optical Pinstripe Slit Ribbon (every odd phrase or chorus)
      const showOpticalSlit = !isInterlude && (lineIdx % 2 === 1 || p.chorusActive);
      const slitAngle = -0.19;
      if (showOpticalSlit) {
        ctx.save();
        ctx.translate(w * 0.5, h * 0.56);
        ctx.rotate(slitAngle);
        const bandH = Math.min(180, h * 0.24);
        ctx.fillStyle = '#dadce0';
        ctx.fillRect(-w * 0.75, -bandH * 0.5, w * 1.5, bandH);

        // Dense optical pinstripes
        ctx.fillStyle = 'rgba(20, 22, 26, 0.24)';
        const step = p.qualityTier === 'eco' ? 8 : 5;
        const drift = (timeSec * 28) % step;
        for (let sx = -w * 0.75 + drift; sx < w * 0.75; sx += step) {
          ctx.fillRect(sx, -bandH * 0.5, 1.8, bandH);
        }
        ctx.restore();
      }

      // 4. Typography with Blur-to-Sharp Focus Reveal + Pixel-Level Difference Inversion
      if (p.showLyrics && !isInterlude) {
        const activeLine = lyricState.activeLine ?? {
          startMs: 0,
          endMs: 5000,
          text: lyricState.activeText,
          isChorus: p.chorusActive,
        };
        const tokens = tokenizeLyricLine(activeLine, {
          lineIndex: lineIdx,
          chorusEnergy: audio.chorusEnergy,
        });

        const baseY =
          curtain === 'horizontal_slit' || curtain === 'film_sprockets'
            ? h * 0.74
            : showOpticalSlit
              ? h * 0.56
              : h * 0.5;
        const heroSize = Math.round(Math.min(w, h) * 0.135 * p.tuning.fontScale);
        const subSize = Math.round(heroSize * 0.56);

        // Measure total run width
        const widths = tokens.map((tok) => {
          const sz = tok.tier === 'hero' ? heroSize : subSize;
          ctx.font = `900 ${sz}px ${lyricState.fontCss}`;
          return ctx.measureText(tok.text).width + sz * 0.12;
        });
        const totalW = widths.reduce((a, b) => a + b, 0);
        const fitScale = Math.min(1, (w * 0.84) / Math.max(1, totalW));

        ctx.save();
        ctx.translate(w * 0.5, baseY);
        if (showOpticalSlit) ctx.rotate(slitAngle * 0.35);
        ctx.scale(fitScale, fitScale);

        let cursorX = -totalW * 0.5;
        for (let i = 0; i < tokens.length; i++) {
          const tok = tokens[i];
          const sz = tok.tier === 'hero' ? heroSize : subSize;
          const tw = widths[i];
          const cx = cursorX + tw * 0.5;
          cursorX += tw;

          const ageMs = lyricState.effectiveMs - tok.startMs;
          const focusP = ageMs < -220 ? 0 : easeOutExpo(clamp01((ageMs + 160) / 260));
          const isLit = focusP > 0.02;

          ctx.save();
          ctx.font = `900 ${sz}px ${lyricState.fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          if (!isLit) {
            // Unsung architectural draft state (never leaves canvas blank before first syllable or when paused!)
            ctx.globalCompositeOperation = 'source-over';
            ctx.fillStyle = p.transparentBg ? 'rgba(0, 0, 0, 0.34)' : 'rgba(0, 0, 0, 0.16)';
            ctx.fillText(tok.text, cx + 3, 3);
            ctx.fillStyle = p.transparentBg
              ? 'rgba(246, 248, 252, 0.44)'
              : lightPaper
                ? 'rgba(22, 24, 28, 0.34)'
                : 'rgba(242, 244, 248, 0.30)';
            ctx.fillText(tok.text, cx, 0);
            ctx.restore();
            continue;
          }

          // Hard offset shadow (signature of `凝彩`)
          ctx.fillStyle = lightPaper && !p.transparentBg ? 'rgba(0, 0, 0, 0.18)' : 'rgba(0, 0, 0, 0.48)';
          ctx.globalAlpha = focusP;
          ctx.fillText(tok.text, cx + 5, 5);

          // Simulate Gaussian defocus -> razor sharp using micro-jittered soft spread while focusing
          if (focusP < 0.92) {
            const spread = (1 - focusP) * 9;
            ctx.globalAlpha = focusP * 0.28;
            ctx.fillStyle = '#ffffff';
            ctx.fillText(tok.text, cx - spread, 0);
            ctx.fillText(tok.text, cx + spread, 0);
            ctx.fillText(tok.text, cx, -spread * 0.7);
            ctx.fillText(tok.text, cx, spread * 0.7);
          }

          // Pixel-level Difference Inversion across blocks & optical pinstripe ribbon (crisp luminous fill on transparent custom backdrops!)
          ctx.globalCompositeOperation = p.transparentBg ? 'source-over' : 'difference';
          ctx.globalAlpha = clamp01(focusP * 1.05);
          ctx.fillStyle = p.transparentBg ? '#ffffff' : '#f2f4f8';
          ctx.fillText(tok.text, cx, 0);
          ctx.restore();
        }
        ctx.restore();
      }

      if (p.showLyrics) {
        drawCinemaWhisperPreview(ctx, w, h, lyricState.nextText, lyricState.fontCss, 0.22);
      }

      ctx.restore();
      if (p.surface !== 'video_export') {
        rafId = requestAnimationFrame(render);
      }
    };

    const onExportFrame = () => render(0);
    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);
    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
    };
  }, [props.active, props.surface, props.clock]);

  return <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />;
};
