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
  drawSoftLuminousText,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';
import { SceneAtmosphere } from './sceneAtmosphere';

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
    const atmosphere = new SceneAtmosphere('blueprint');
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
      atmosphere.paint(ctx, {
        w,
        h,
        timeSec,
        effectiveMs: lyricState.effectiveMs,
        accentHex: pal.accentHex,
        lineIndex: lyricState.activeIdx,
        states: p.showLyrics ? lyricState.charStates : [],
        transparentBg: p.transparentBg,
        bass: audio.bass,
        glow: p.tuning.glow,
        motion: p.motion,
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
        const fit = fitCameraToBBox(cachedLayout.unionBBox, w, h, w < h ? 0.84 : 0.56);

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

        // Layer B: World-space Camera Stage (Architectural Geometry + Interlocking Lyrics + HUD)
        ctx.save();
        ctx.translate(w * 0.5, h * 0.5);
        ctx.rotate(cam.rollRad);
        ctx.scale(cam.zoom, cam.zoom);
        ctx.translate(-cam.pos[0], -cam.pos[1]);

        // Draw every semantic token with anticipation dim -> Expo-out punch + Per-Token transient RGB CA
        for (let i = 0; i < cachedLayout.boxes.length; i++) {
          const box = cachedLayout.boxes[i];
          const st = states[i];
          if (!st) continue;

                    const isLit = st.isSung || st.isActive;
          const enterP = isLit ? easeOutExpo(clamp01(st.sinceActivationMs / 520)) : 0;
          const scale = isLit ? 1 + (1 - enterP) * (box.token.tier === 'hero' ? 0.14 : 0.08) : 0.96;
          const slideY = isLit ? (1 - enterP) * 18 : 6;
          const alpha = isLit ? 0.96 : 0.36 + 0.12 * st.anticipationProgress;
          const chromaPx = isLit
            ? 0.3 * computePerTokenChromaPx(st.sinceActivationMs, box.token.tier === 'hero', audio.beatImpulse) *
              p.tuning.intensity *
              (p.motion > 0.25 ? 1 : 0.15)
            : 0;
          const glowStrength = isLit
            ? (st.isActive ? 1.15 : 0.55) * p.tuning.glow * (box.token.tier === 'hero' ? 1.2 : 0.85)
            : 0;

          ctx.save();
          ctx.translate(box.centerX, box.centerY + slideY);
          ctx.scale(scale, scale);

          ctx.font = `${box.token.tier === 'hero' ? 900 : 700} ${Math.round(box.fontSizePx)}px ${lyricState.fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          if (box.direction === 'vertical') {
            const chars = Array.from(box.token.text);
            const step = box.fontSizePx * 1.04;
            const startY = -((chars.length - 1) * step) * 0.5;
            for (let c = 0; c < chars.length; c++) {
              atmosphere.mark(ctx, box.token.charStartIdx + c, 0, startY + c * step, box.fontSizePx);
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
            const count = Math.max(1, box.token.chars.length);
            for (let c = 0; c < count; c++) {
              atmosphere.mark(ctx, box.token.charStartIdx + c, ((c + 0.5) / count - 0.5) * box.width, 0, box.fontSizePx);
            }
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
