// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01, computeSilkWaveGlyphPoses, easeOutBack } from './cinemaModeKernels';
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
 * Cinema Stage Mode 08: `liquid_silk_wave` (流光缎影)
 * Ultra-minimal luxury liquid silk stage: long folds of accent-tinted silk that lift
 * under each sung letter, bold sans glyphs riding an undulating Bezier
 * wave curve with tangent tilt & tail cadence drops, luminous pop-in bloom, and defocus dissolve.
 */
export const LiquidSilkWaveMode: React.FC<StageModeRendererProps> = (props) => {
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
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let smoothMid = 0;
    let rafId = 0;
    const atmosphere = new SceneAtmosphere('silkFolds');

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

      // 1. Folds of silk that lift under every sung letter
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

      // 2. Undulating S-Wave Curved Path Lyrics with Luminous Pop-in & Tail Defocus Dissolve
      if (p.showLyrics) {
        const chars = Array.from(lyricState.activeText.trim() || lyricState.trackTitle);
        const rawBaseFont = Math.round(Math.min(w, h) * 0.082 * p.tuning.fontScale);
        const charStep = Math.min(rawBaseFont * 1.08, (w * 0.82) / Math.max(1, chars.length));
        const baseFont = Math.max(13, Math.min(rawBaseFont, Math.floor(charStep * 0.94)));
        const midAlpha = dtSec > 0 ? 1 - Math.exp(-dtSec / 0.22) : 1;
        smoothMid += (audio.mid - smoothMid) * midAlpha;
        const waveAmp = (14 + smoothMid * 10) * (p.motion > 0.2 ? 1 : 0.15);

        const poses = computeSilkWaveGlyphPoses(chars, w * 0.5, w < h ? h * 0.44 : h * 0.5, charStep, timeSec, waveAmp);
        const progressFloat = lyricState.activeCharFloat;
        // Gentle defocus dissolve near end of phrase
        const exitFade = lyricState.lineProgress > 0.94 ? clamp01(1 - (lyricState.lineProgress - 0.94) / 0.06) : 1;

        for (let i = 0; i < poses.length; i++) {
          const pose = poses[i];
          const cs = lyricState.charStates[i];
          atmosphere.mark(ctx, i, pose.x, pose.y, baseFont);
          const localReveal = cs ? cs.progress01 : clamp01(progressFloat - i);
          if (localReveal <= 0.01) continue;

          const isCurrent = cs ? cs.isActive : Math.abs(i - progressFloat) < 0.7;
          const pop = easeOutBack(localReveal, 0.5);
          const activeScale = pop * (isCurrent ? 1.06 : 1.0);
          const alpha = clamp01(localReveal * exitFade);
          const glowStrength = (isCurrent ? 0.8 : 0.3) * p.tuning.glow * alpha;

          ctx.save();
          ctx.translate(pose.x, pose.y);
          ctx.rotate(pose.angleRad);
          ctx.scale(activeScale, activeScale);
          ctx.font = `900 ${baseFont}px ${lyricState.fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          // Soft entrance / exit optical defocus spread
          const defocus = (1 - localReveal) * 8 + (1 - exitFade) * 12;
          if (defocus > 0.6) {
            ctx.globalAlpha = alpha * 0.28;
            ctx.fillStyle = '#fffdf8';
            ctx.fillText(pose.char, -defocus, 0);
            ctx.fillText(pose.char, defocus, 0);
          }

          drawSoftLuminousText(ctx, pose.char, 0, 0, {
            color: '#fffefb',
            glowColor: hexToRgba(pal.accentHex, 0.92),
            glowStrength,
            alpha,
          });
          ctx.restore();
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
