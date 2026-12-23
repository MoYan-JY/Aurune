// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { getCustomFontRevision } from '../../../utils/customFontLoader';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { createSeededRng, packLyricTokens, type PackedLyricLayout } from '../../core/layoutPacker';
import { evaluateTokenStates, tokenizeLyricLine, type LyricToken } from '../../core/lyricTokenEngine';
import { fitCameraToBBox, SpringCameraRig } from '../../core/springCameraRig';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01, computePerTokenChromaPx, easeOutExpo } from './cinemaModeKernels';
import {
  buildCinemaPalette,
  drawCinemaWhisperPreview,
  drawLiquidSilkBackdrop,
  drawSoftLuminousText,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';

function drawFourPetalFlower(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, rot: number, alpha: number): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.strokeStyle = `rgba(242, 245, 252, ${alpha.toFixed(3)})`;
  ctx.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI * 0.5);
    ctx.beginPath();
    ctx.arc(r * 0.52, 0, r * 0.48, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Cinema Stage Mode 01: `sonnet_blueprint` (商籁蓝图)
 * Inspired by Swiss-oriental kinetic typography: pseudo-3D dark gold silk backdrop,
 * 1:4 Hero/Bridge interlocking H/V BBox collage, giant tilted hollow echo stroke,
 * per-token transient cyan/magenta RGB chromatic aberration, and 1px architectural HUD.
 */
export const SonnetBlueprintMode: React.FC<StageModeRendererProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    if (!props.active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const audioFilter = new AudioEnvelopeFilter();
    const camera = new SpringCameraRig('smooth');
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };

    let cachedLineKey = '';
    let cachedTokens: LyricToken[] = [];
    let cachedLayout: PackedLyricLayout | null = null;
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

      // 1. Bespoke Liquid Silk Backdrop
      drawLiquidSilkBackdrop(ctx, w, h, timeSec, pal, audio, {
        transparentBg: p.transparentBg,
        intensity: p.tuning.intensity,
        ridgeHighlight: 0.58,
      });

      // 2. Semantic Tokenization + Deterministic Interlocking BBox Layout
      const lineKey = `${lyricState.activeIdx}:${lyricState.activeText}:${Math.round(p.tuning.fontScale * 100)}:${lyricState.timingRev}:${lyricState.fontCss}:${getCustomFontRevision()}`;
      if (lineKey !== cachedLineKey) {
        cachedLineKey = lineKey;
        const activeLine = lyricState.activeLine ?? {
          startMs: 0,
          endMs: 6000,
          text: lyricState.activeText,
          isChorus: p.chorusActive,
        };
        cachedTokens = tokenizeLyricLine(activeLine, {
          lineIndex: Math.max(0, lyricState.activeIdx),
          chorusEnergy: audio.chorusEnergy,
        });
        const heroPx = Math.round(Math.min(w, h) * 0.19 * p.tuning.fontScale);
        cachedLayout = packLyricTokens(cachedTokens, {
          lineIndex: Math.max(0, lyricState.activeIdx),
          lineText: lyricState.activeText,
          baseHeroFontPx: heroPx,
          fontFamily: lyricState.fontCss,
          gapRatio: 0.14,
          allowVertical: true,
        });
      }

      if (p.showLyrics && cachedLayout && cachedLayout.boxes.length > 0) {
        const states = evaluateTokenStates(cachedTokens, lyricState.effectiveMs, 320);
        const activeTokenIdx = Math.max(
          0,
          states.findIndex((s) => s.isActive) >= 0
            ? states.findIndex((s) => s.isActive)
            : states.reduce((acc, s, idx) => (s.isSung ? idx : acc), 0)
        );
        const focusBox = cachedLayout.boxes[Math.min(cachedLayout.boxes.length - 1, activeTokenIdx)];
        const fit = fitCameraToBBox(cachedLayout.unionBBox, w, h, 0.22);

        const rng = createSeededRng(cachedLayout.seed);
        const subtleRoll = ((rng() - 0.5) * 0.095) * (p.chorusActive ? 1.25 : 0.75);
        const focusX = fit.targetPos[0] * 0.58 + focusBox.centerX * 0.42;
        const focusY = fit.targetPos[1] * 0.58 + focusBox.centerY * 0.42;

        camera.setTarget(
          {
            pos: [focusX, focusY, 0],
            zoom: fit.targetZoom * (0.98 + audio.chorusEnergy * 0.02 * p.tuning.intensity),
            rollRad: subtleRoll,
            mode: 'smooth',
          },
          { motion: p.motion }
        );
        const cam = camera.step(dtSec);

        // Layer A: Parallax 3x Giant Hollow Stroke Echo Word
        if (cachedLayout.echoAnchor) {
          const echo = cachedLayout.echoAnchor;
          ctx.save();
          ctx.translate(w * 0.5 - cam.pos[0] * cam.zoom * 0.62, h * 0.5 - cam.pos[1] * cam.zoom * 0.62);
          ctx.scale(cam.zoom * 0.92, cam.zoom * 0.92);
          ctx.rotate(echo.rotationRad + cam.rollRad * 0.5);
          ctx.font = `800 ${Math.round(echo.fontSizePx * echo.scale)}px ${lyricState.fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.strokeStyle = `rgba(246, 248, 255, ${(0.11 + audio.chorusEnergy * 0.06).toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.strokeText(echo.text, echo.x, echo.y);
          ctx.restore();
        }

        // Layer B: World-space Camera Stage (Architectural Geometry + Interlocking Lyrics + HUD)
        ctx.save();
        ctx.translate(w * 0.5, h * 0.5);
        ctx.rotate(cam.rollRad);
        ctx.scale(cam.zoom, cam.zoom);
        ctx.translate(-cam.pos[0], -cam.pos[1]);

        const ub = cachedLayout.unionBBox;
        const geoR = Math.max(ub.width, ub.height) * 0.52;

        // Large concentric blueprint circles + translucent frosted triangle + rotating diamond
        ctx.strokeStyle = 'rgba(242, 246, 255, 0.16)';
        ctx.lineWidth = 1 / Math.max(0.5, cam.zoom);
        ctx.beginPath();
        ctx.arc(ub.centerX, ub.centerY, geoR * (0.94 + audio.bass * 0.05), 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(ub.centerX, ub.centerY, geoR * 0.72, timeSec * 0.18, timeSec * 0.18 + Math.PI * 1.45);
        ctx.stroke();

        // Frosted accent geometric triangle behind hero zone
        ctx.save();
        ctx.translate(ub.centerX + ub.width * 0.22, ub.centerY - ub.height * 0.08);
        ctx.rotate(Math.sin(timeSec * 0.25) * 0.08);
        ctx.fillStyle = `rgba(236, 240, 248, ${(0.12 + audio.beatImpulse * 0.05).toFixed(3)})`;
        ctx.beginPath();
        const triS = geoR * 0.44;
        ctx.moveTo(0, -triS);
        ctx.lineTo(triS * 0.92, triS * 0.74);
        ctx.lineTo(-triS * 0.92, triS * 0.74);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        // Long horizon hairline + spinning 4-petal flowers
        ctx.strokeStyle = 'rgba(244, 246, 252, 0.14)';
        ctx.beginPath();
        ctx.moveTo(ub.minX - 520, ub.maxY + 42);
        ctx.lineTo(ub.maxX + 520, ub.maxY + 42);
        ctx.stroke();

        drawFourPetalFlower(ctx, ub.maxX + 46, ub.minY - 24, 16, timeSec * 0.7, 0.42);
        drawFourPetalFlower(ctx, ub.minX - 42, ub.maxY + 18, 12, -timeSec * 0.55, 0.34);

        // HUD anchors from layoutPacker (corner brackets, leader dots, step bars)
        for (const hAnchor of cachedLayout.hudAnchors) {
          ctx.strokeStyle = 'rgba(242, 246, 255, 0.36)';
          ctx.fillStyle = 'rgba(242, 246, 255, 0.55)';
          ctx.lineWidth = 1.1 / Math.max(0.5, cam.zoom);
          const arm = 12;
          if (hAnchor.kind === 'bracket_tl') {
            ctx.beginPath();
            ctx.moveTo(hAnchor.x, hAnchor.y + arm);
            ctx.lineTo(hAnchor.x, hAnchor.y);
            ctx.lineTo(hAnchor.x + arm, hAnchor.y);
            ctx.stroke();
          } else if (hAnchor.kind === 'bracket_tr') {
            ctx.beginPath();
            ctx.moveTo(hAnchor.x - arm, hAnchor.y);
            ctx.lineTo(hAnchor.x, hAnchor.y);
            ctx.lineTo(hAnchor.x, hAnchor.y + arm);
            ctx.stroke();
          } else if (hAnchor.kind === 'bracket_bl') {
            ctx.beginPath();
            ctx.moveTo(hAnchor.x, hAnchor.y - arm);
            ctx.lineTo(hAnchor.x, hAnchor.y);
            ctx.lineTo(hAnchor.x + arm, hAnchor.y);
            ctx.stroke();
          } else if (hAnchor.kind === 'bracket_br') {
            ctx.beginPath();
            ctx.moveTo(hAnchor.x - arm, hAnchor.y);
            ctx.lineTo(hAnchor.x, hAnchor.y);
            ctx.lineTo(hAnchor.x, hAnchor.y - arm);
            ctx.stroke();
          } else if (hAnchor.kind === 'leader_dot' && hAnchor.x2 !== undefined && hAnchor.y2 !== undefined) {
            ctx.beginPath();
            ctx.moveTo(hAnchor.x, hAnchor.y);
            ctx.lineTo(hAnchor.x2, hAnchor.y2);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(hAnchor.x2, hAnchor.y2, 3.2, 0, Math.PI * 2);
            ctx.fill();
          } else if (hAnchor.kind === 'step_bar') {
            for (let s = 0; s < 4; s++) {
              const sz = 2.5 + s * 1.4;
              ctx.fillRect(hAnchor.x + s * 11, hAnchor.y + s * 6, sz, sz);
            }
          }
        }

        // Draw every semantic token with anticipation dim -> Expo-out punch + Per-Token transient RGB CA
        for (let i = 0; i < cachedLayout.boxes.length; i++) {
          const box = cachedLayout.boxes[i];
          const st = states[i];
          if (!st) continue;

          const isVisible = st.isSung || st.isActive || st.anticipationProgress > 0.01;
          if (!isVisible) continue;

          const isLit = st.isSung || st.isActive;
          const enterP = isLit ? easeOutExpo(clamp01(st.sinceActivationMs / 220)) : 0;
          const scale = isLit ? 1 + (1 - enterP) * (box.token.tier === 'hero' ? 0.14 : 0.08) : 0.96;
          const slideY = isLit ? (1 - enterP) * 18 : 6;
          const alpha = isLit ? 0.96 : 0.24 + 0.12 * st.anticipationProgress;
          const chromaPx = isLit
            ? computePerTokenChromaPx(st.sinceActivationMs, box.token.tier === 'hero', audio.beatImpulse) *
              p.tuning.intensity *
              (p.motion > 0.25 ? 1 : 0.15)
            : 0;
          const glowStrength = isLit
            ? (st.isActive ? 1.15 : 0.55) * p.tuning.glow * (box.token.tier === 'hero' ? 1.2 : 0.85)
            : 0;

          ctx.save();
          ctx.translate(box.centerX, box.centerY + slideY);
          ctx.scale(scale, scale);

          // Dotted hairline frame around secondary/bridge tokens when lit
          if (isLit && box.token.tier !== 'hero') {
            ctx.save();
            ctx.setLineDash([3, 4]);
            ctx.strokeStyle = 'rgba(244, 246, 252, 0.26)';
            ctx.lineWidth = 1 / Math.max(0.5, cam.zoom);
            ctx.strokeRect(-box.width * 0.54, -box.height * 0.54, box.width * 1.08, box.height * 1.08);
            ctx.restore();
          }

          ctx.font = `${box.token.tier === 'hero' ? 900 : 700} ${Math.round(box.fontSizePx)}px ${lyricState.fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          if (box.direction === 'vertical') {
            const chars = Array.from(box.token.text);
            const step = box.fontSizePx * 1.04;
            const startY = -((chars.length - 1) * step) * 0.5;
            for (let c = 0; c < chars.length; c++) {
              drawSoftLuminousText(ctx, chars[c], 0, startY + c * step, {
                color: isLit ? pal.inkPrimary : pal.inkSecondary,
                glowColor: hexToRgba(pal.accentHex, 0.9),
                glowStrength,
                chromaOffsetPx: chromaPx,
                cyanColor: pal.cyanChroma,
                magentaColor: pal.magentaChroma,
                alpha,
              });
            }
          } else {
            drawSoftLuminousText(ctx, box.token.text, 0, 0, {
              color: isLit ? pal.inkPrimary : pal.inkSecondary,
              glowColor: hexToRgba(pal.accentHex, 0.9),
              glowStrength,
              chromaOffsetPx: chromaPx,
              cyanColor: pal.cyanChroma,
              magentaColor: pal.magentaChroma,
              alpha,
            });
          }
          ctx.restore();
        }
        ctx.restore();
      }

      // Layer C: Minimal Cinema Frame Chrome (vertical badge + corner ticks + whisper preview)
      ctx.save();
      ctx.strokeStyle = 'rgba(244, 246, 252, 0.26)';
      ctx.lineWidth = 1;
      ctx.strokeRect(20, 20, 14, 1);
      ctx.strokeRect(20, 20, 1, 14);
      ctx.strokeRect(w - 34, 20, 14, 1);
      ctx.strokeRect(w - 21, 20, 1, 14);

      ctx.translate(22, h - 38);
      ctx.rotate(-Math.PI * 0.5);
      ctx.font = '500 10px monospace';
      ctx.fillStyle = 'rgba(242, 246, 255, 0.34)';
      ctx.fillText('[ THEME ] AURUNE SONNET BLUEPRINT', 0, 0);
      ctx.restore();

      if (p.showLyrics) {
        drawCinemaWhisperPreview(ctx, w, h, lyricState.nextText, lyricState.fontCss, 0.24);
      }

      ctx.restore();
      if (p.surface !== 'video_export') {
        rafId = requestAnimationFrame(render);
      }
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [props.active, props.surface, props.clock]);

  return <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />;
};
