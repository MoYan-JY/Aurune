// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { projectObliqueCylinderGlyphs } from './cinemaModeKernels';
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

interface SongStreamCache {
  key: string;
  chars: string[];
  lineStarts: number[];
  lineLengths: number[];
}

/**
 * Cinema Stage Mode 11: `oblique_ring_scanner` (斜轴光环)
 * True 3D -40° oblique cylindrical lyric carousel with an orthogonal feathered laser playhead:
 * - Indexes the ENTIRE song into a single continuous character stream so advancing from one
 *   lyric sentence to the next glides butter-smoothly around the cylinder with ZERO abrupt jump!
 * - Smooth spring cursor damping + full pause-freeze & deterministic video export.
 */
export const ObliqueRingScannerMode: React.FC<StageModeRendererProps> = (props) => {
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
    const atmosphere = new SceneAtmosphere('orrery');
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let streamCache: SongStreamCache = { key: '', chars: [], lineStarts: [], lineLengths: [] };
    let smoothGlobalCursor = -1;
    let rafId = 0;

    const ensureSongStream = (
      lines: Array<{ text: string }>,
      fallbackTitle: string
    ): SongStreamCache => {
      const key =
        lines.length > 0
          ? `${lines.length}:${lines[0]?.text || ''}:${lines[lines.length - 1]?.text || ''}`
          : `fallback:${fallbackTitle}`;
      if (streamCache.key === key) return streamCache;

      const GAP = '    '; // 4 spaces between consecutive lyric lines for silky breathing transition
      const chars: string[] = [];
      const lineStarts: number[] = [];
      const lineLengths: number[] = [];

      const source = lines.length > 0 ? lines : [{ text: fallbackTitle || 'Aurune' }];
      for (let i = 0; i < source.length; i++) {
        const lineText = (source[i]?.text || '').trim() || ' ';
        const lineChars = Array.from(lineText);
        lineStarts.push(chars.length);
        lineLengths.push(lineChars.length);
        for (const ch of lineChars) chars.push(ch);
        if (i + 1 < source.length) {
          for (const sp of GAP) chars.push(sp);
        }
      }

      streamCache = { key, chars, lineStarts, lineLengths };
      smoothGlobalCursor = -1;
      return streamCache;
    };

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

      // 1. Liquid Silk Backdrop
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

      const cx = w * 0.5;
      const cy = h * 0.5;
      const ribbonTiltRad = -Math.PI * 0.22;

      if (p.showLyrics) {
        const stream = ensureSongStream(lyricState.lines, lyricState.trackTitle);
        const lineIdx = Math.max(0, Math.min(stream.lineStarts.length - 1, lyricState.activeIdx));
        const lineStart = stream.lineStarts[lineIdx] ?? 0;
        const lineLen = Math.max(1, stream.lineLengths[lineIdx] ?? 1);

        // Continuous global playhead across the entire song stream (ZERO snap on sentence boundary!)
        const localFloat = Math.max(0, Math.min(lineLen + 0.6, lyricState.activeCharFloat));
        const targetGlobal = lineStart + localFloat;

        if (
          smoothGlobalCursor < 0 ||
          p.surface === 'video_export' ||
          dtSec <= 0 ||
          Math.abs(targetGlobal - smoothGlobalCursor) > 24
        ) {
          smoothGlobalCursor = targetGlobal;
        } else {
          // Silky critically-damped glide across inter-line spaces and fast vocal runs
          const lerpAlpha = 1 - Math.exp(-dtSec * 8.5);
          smoothGlobalCursor += (targetGlobal - smoothGlobalCursor) * lerpAlpha;
        }

        // Fixed symmetric sliding window around smoothGlobalCursor so characters roll continuously without popping
        const centerIdx = Math.floor(smoothGlobalCursor);
        const winStart = Math.max(0, centerIdx - 14);
        const winEnd = Math.min(stream.chars.length, centerIdx + 16);
        const windowChars = stream.chars.slice(winStart, winEnd);
        const localPlayhead = smoothGlobalCursor - winStart;

        const isPortrait = w < h * 0.92;
        const radiusPx = Math.min(w * (isPortrait ? 0.36 : 0.48), h * 0.42);
        const fovPx = Math.min(w, h) * (isPortrait ? 1.38 : 1.25);
        const projections = projectObliqueCylinderGlyphs(windowChars, localPlayhead, radiusPx, fovPx, 0.285);
        const baseFont = Math.round(Math.min(w, h) * (isPortrait ? 0.056 : 0.062) * p.tuning.fontScale);

        const charStates = lyricState.charStates;
        const activeLineEnd = lineStart + lineLen;
        let peakFocus = 0;
        for (const gp of projections) {
          const gIdx = winStart + gp.charIdx;
          const localIdx = gIdx >= lineStart && gIdx < activeLineEnd ? gIdx - lineStart : -1;
          const cs = localIdx >= 0 && localIdx < charStates.length ? charStates[localIdx] : null;
          const f = cs?.isActive ? Math.max(gp.focusWeight, 0.92) : gp.focusWeight;
          if (f > peakFocus) peakFocus = f;
        }

        // 2. Render Backside & Frontside Cylindrical Glyphs in Painter's Z Order
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(ribbonTiltRad);

        // Subtle orbital cylinder guide rails
        ctx.strokeStyle = 'rgba(244, 246, 252, 0.12)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.ellipse(0, 0, radiusPx * 1.04, radiusPx * 0.24, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.font = `800 ${baseFont}px ${lyricState.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        for (const gp of projections) {
          if (gp.char === ' ' || gp.alpha <= 0.02) continue;
          const gIdx = winStart + gp.charIdx;
          const localIdx = gIdx >= lineStart && gIdx < activeLineEnd ? gIdx - lineStart : -1;
          const cs = localIdx >= 0 && localIdx < charStates.length ? charStates[localIdx] : null;
          const isActiveGlyph = Boolean(cs?.isActive);
          const isSungGlyph = Boolean(cs ? cs.isSung || cs.progress01 > 0.01 : gIdx < lineStart);
          const isBackside = gp.isBackside;
          const effectiveAlpha = isBackside
            ? gp.alpha * 0.24
            : Math.min(1, gp.alpha * (isActiveGlyph ? 1.15 : isSungGlyph ? 1.02 : 0.68));
          if (effectiveAlpha <= 0.025) continue;

          const activePop = !isBackside && isActiveGlyph ? 1.08 + (cs?.onsetPulse01 ?? 0) * 0.08 : 1.0;
          const clampedScaleX = Math.sign(gp.scaleX) * Math.min(1.28, Math.abs(gp.scaleX) * (isBackside ? 0.82 : 0.96) * activePop);
          const clampedScaleY = Math.min(1.28, gp.scaleY * (isBackside ? 0.82 : 0.96) * activePop);
          const verticalSep = isBackside ? -baseFont * 0.45 : baseFont * 0.08;

          ctx.save();
          ctx.translate(gp.screenX, gp.screenY + verticalSep);
          if (localIdx >= 0 && !isBackside) atmosphere.mark(ctx, localIdx, 0, 0, baseFont);
          ctx.scale(clampedScaleX, clampedScaleY);

          const glow =
            !isBackside && (isActiveGlyph || isSungGlyph)
              ? (isActiveGlyph ? 1.32 : 0.42 + gp.focusWeight * 0.35) * p.tuning.glow
              : 0;
          if (!isBackside) {
            ctx.strokeStyle = `rgba(8, 10, 16, ${(0.55 * effectiveAlpha).toFixed(3)})`;
            ctx.lineWidth = 2.4;
            ctx.strokeText(gp.char, 0, 0);
          }
          drawSoftLuminousText(ctx, gp.char, 0, 0, {
            color:
              !isBackside && isActiveGlyph
                ? '#ffffff'
                : isBackside
                  ? 'rgba(205, 214, 232, 0.65)'
                  : isSungGlyph
                    ? 'rgba(248, 250, 255, 0.94)'
                    : 'rgba(206, 214, 230, 0.56)',
            glowColor: hexToRgba(pal.accentHex, 0.9),
            glowStrength: glow,
            alpha: effectiveAlpha,
          });
          ctx.restore();
        }
        ctx.restore();

        // 3. Orthogonal Feathered Laser Playhead Piercing the Active Glyph
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(ribbonTiltRad + Math.PI * 0.5);
        const beamLen = Math.min(w, h) * 0.58;
        const beamGrad = ctx.createLinearGradient(-beamLen * 0.5, 0, beamLen * 0.5, 0);
        const centerBright = 0.22 + peakFocus * 0.12;
        beamGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
        beamGrad.addColorStop(0.42, `rgba(246, 248, 255, ${(centerBright * 0.55).toFixed(3)})`);
        beamGrad.addColorStop(0.5, `rgba(255, 255, 255, ${centerBright.toFixed(3)})`);
        beamGrad.addColorStop(0.58, `rgba(246, 248, 255, ${(centerBright * 0.55).toFixed(3)})`);
        beamGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.strokeStyle = beamGrad;
        ctx.lineWidth = 1.6 + peakFocus * 1.1;
        ctx.beginPath();
        ctx.moveTo(-beamLen * 0.5, 0);
        ctx.lineTo(beamLen * 0.5, 0);
        ctx.stroke();
        ctx.restore();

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
