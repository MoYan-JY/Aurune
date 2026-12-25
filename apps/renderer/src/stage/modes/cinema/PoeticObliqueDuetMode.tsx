// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { hashLayoutSeed } from '../../core/layoutPacker';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01, computePoeticBaselineJitters, smoothstep, splitClausePair } from './cinemaModeKernels';
import {
  buildCinemaPalette,
  drawCinemaWhisperPreview,
  drawSoftLuminousText,
  findClauseCharOffset,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  splitGraphemes,
  syncCanvasSize,
} from './cinemaStageShared';
import { SceneAtmosphere } from './sceneAtmosphere';

/**
 * Cinema Stage Mode 10: `poetic_oblique_duet` (素影诗笺)
 * Pure art-house cinema subtitle minimalism: locked static camera against a rich liquid silk
 * backdrop, intelligent two-clause split dynamically alternating between upright crisp light
 * sans and -13° ultra-light oblique italic with organic wave baseline jitter, plus feathered
 * left-to-right character reveal and gentle 500ms cross-dissolve.
 */
export const PoeticObliqueDuetMode: React.FC<StageModeRendererProps> = (props) => {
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
    const atmosphere = new SceneAtmosphere('duskWind');
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let lastTrackId = '';
    let lastLineIdx = -999;
    let exitingText = '';
    let exitStartSec = -10;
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

      const lineIdx = Math.max(0, lyricState.activeIdx);
      if (lyricState.trackId !== lastTrackId) {
        lastTrackId = lyricState.trackId;
        lastLineIdx = -999;
        exitingText = '';
        exitStartSec = -10;
      }
      if (lineIdx !== lastLineIdx) {
        if (lastLineIdx >= 0 && lyricState.prevText) {
          exitingText = lyricState.prevText;
          exitStartSec = timeSec;
        }
        lastLineIdx = lineIdx;
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 1. 100% Pure Liquid Silk Backdrop (zero HUD clutter)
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

      if (p.showLyrics) {
        const fontSize = Math.round(Math.min(w, h) * 0.068 * p.tuning.fontScale);
        const lineGap = fontSize * 1.48;

        const drawClause = (
          text: string,
          y: number,
          isObliqueStaggered: boolean,
          revealProgress: number,
          globalAlpha: number,
          seed: number,
          firstCharIdx = -1
        ) => {
          if (!text || globalAlpha <= 0.01) return;
          const chars = splitGraphemes(text);
          const jitters = isObliqueStaggered ? computePoeticBaselineJitters(chars, seed, fontSize) : chars.map(() => 0);

          const step = Math.min(fontSize * (isObliqueStaggered ? 1.14 : 1.06), (w * 0.84) / Math.max(1, chars.length));
          const fitFont = Math.max(13, Math.min(fontSize, Math.floor(step * 0.94)));
          ctx.save();
          ctx.font = `${isObliqueStaggered ? 200 : 300} ${fitFont}px ${lyricState.fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          const startX = w * 0.5 - ((chars.length - 1) * step) * 0.5;
          const featherWindow = 0.24;

          for (let i = 0; i < chars.length; i++) {
            const normIdx = i / Math.max(1, chars.length);
            const charAlpha = smoothstep(normIdx - featherWindow, normIdx + featherWindow * 0.6, revealProgress) * globalAlpha;
            if (charAlpha <= 0.015) continue;

            const cx = startX + i * step;
            const cy = y + jitters[i];
            if (firstCharIdx >= 0) atmosphere.mark(ctx, firstCharIdx + i, cx, cy, fitFont);
            ctx.save();
            ctx.translate(cx, cy);
            if (isObliqueStaggered) {
              // Authentic -13° poetic italic slant
              ctx.transform(1, 0, -0.23, 1, 0, 0);
            }
            drawSoftLuminousText(ctx, chars[i], 0, 0, {
              color: '#f7f8fb',
              glowColor: hexToRgba(pal.accentHex, 0.72),
              glowStrength: 0.48 * p.tuning.glow * charAlpha,
              alpha: clamp01(charAlpha),
            });
            ctx.restore();
          }
          ctx.restore();
        };

        // Outgoing cross-dissolve (500ms)
        const exitAge = timeSec - exitStartSec;
        if (exitingText && exitAge >= 0 && exitAge < 0.52) {
          const fadeOut = clamp01(1 - exitAge / 0.52);
          const [e1, e2] = splitClausePair(exitingText);
          const eObliqueTop = (Math.max(0, lineIdx - 1) % 3) === 2;
          drawClause(e1, e2 ? h * 0.5 - lineGap * 0.5 : h * 0.5, eObliqueTop, 1.3, fadeOut * 0.55, lineIdx * 13);
          if (e2) drawClause(e2, h * 0.5 + lineGap * 0.5, !eObliqueTop, 1.3, fadeOut * 0.55, lineIdx * 29);
        }

        // Current active pair: dynamically alternate whether top or bottom clause is oblique-staggered
        const [c1, c2] = splitClausePair(lyricState.activeText);
        const obliqueOnTop = (lineIdx % 3) === 2;
        const seed = hashLayoutSeed(lineIdx, lyricState.activeText);

        // Compute exact clause progress directly from CanonicalCharTimeline `charStates` (grapheme-exact!)
        const charStates = lyricState.charStates;
        const c1Chars = splitGraphemes(c1);
        const c2Chars = c2 ? splitGraphemes(c2) : [];
        const c1Len = Math.max(1, c1Chars.length);
        const c2Len = c2Chars.length;
        const c1Start = findClauseCharOffset(charStates, c1Chars, 0);
        const c2Start = c2Len > 0 ? findClauseCharOffset(charStates, c2Chars, c1Start + c1Chars.length) : 0;
        const avgSliceProg = (start: number, len: number): number => {
          if (len <= 0 || charStates.length === 0) return 0;
          let sum = 0;
          for (let i = 0; i < len; i++) {
            sum += charStates[start + i]?.progress01 ?? 0;
          }
          return clamp01(sum / len);
        };
        const c1Reveal = charStates.length > 0 ? avgSliceProg(c1Start, c1Len) : clamp01(lyricState.activeCharFloat / c1Len);
        const c2Reveal = c2Len > 0 ? avgSliceProg(c2Start, c2Len) : 0;

        drawClause(c1, c2 ? h * 0.5 - lineGap * 0.5 : h * 0.5, obliqueOnTop, c1Reveal, 1, seed, c1Start);
        if (c2) {
          drawClause(c2, h * 0.5 + lineGap * 0.5, !obliqueOnTop, c2Reveal, 1, seed + 71, c2Start);
        }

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
