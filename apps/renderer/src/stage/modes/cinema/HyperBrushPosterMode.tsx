// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { getCustomFontRevision } from '../../../utils/customFontLoader';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { packLyricTokens, type PackedLyricLayout } from '../../core/layoutPacker';
import { evaluateTokenStates, tokenizeLyricLine, type LyricToken } from '../../core/lyricTokenEngine';
import { fitCameraToBBox } from '../../core/springCameraRig';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01 } from './cinemaModeKernels';
import {
  buildCinemaPalette,
  drawLiquidSilkBackdrop,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';
import {
  computeSafeStageRect,
  evalCharIgniteAgeSec,
  hashSigned,
  hashUnit,
} from './glyphFxKernels';
import {
  drawGlyphAfterimageStack,
  drawHdrGlyphImage,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
} from './glyphFxEngine';
import {
  classifySyllableWeight,
  opticalDecayTail,
  resolveLineChoreography,
} from './v29UnleashedKernels';
import {
  drawDryBrushRibbon,
  drawHandDrawnFocusCircle,
  drawSustainedSyllableHalo,
  drawUnleashedInterludeShowcase,
} from './v29UnleashedEngine';

const BRUSH_TRAIL_PALETTE = ['#ff5e3a', '#ffd258', '#46e8ff', '#ff4da6', '#ffffff'] as const;

/**
 * v2.9 Kinetic Unleashed 08 · 狂飙泼彩 (`hyper_brush_poster`)
 * 180ms half-screen multi-bristle flying-white dry-brush ribbon sweep (4 rotating luxury colors + Chorus X cross-slash)
 * + 1:4.2 extreme interlocking poster tokens + 1.52x heavy ink slam + 8 dry-brush radial splatters
 * + 160ms hand-drawn luminous focus circle encircling hero glyphs!
 */
export const HyperBrushPosterMode: React.FC<StageModeRendererProps> = (props) => {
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
    const atlas = new GlyphAtlasCache(220);
    const scratch = new GlyphInteriorMaskScratch(256);
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let cachedLineKey = '';
    let cachedTokens: LyricToken[] = [];
    let cachedLayout: PackedLyricLayout | null = null;
    let rafId = 0;

    const renderFrame = (nowMs: number, overrideTimeSec?: number) => {
      const p = propsRef.current;
      if (!p.active) return;
      if (overrideTimeSec === undefined && shouldSkipCinemaFrame(p.surface, p.qualityTier, nowMs, lastPaintedRef, true)) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      const { w, h, dpr } = syncCanvasSize(canvas, p.qualityTier, p.surface);
      const frame = resolveCinemaFrameTime(p.surface, p.clock, nowMs, lastNowRef, simElapsedRef, p.tuning.speed);
      const timeSec = overrideTimeSec ?? frame.timeSec;
      const dtSec = overrideTimeSec !== undefined ? 0 : frame.dtSec;
      const audio = sampleCinemaAudio(audioFilter, timeSec, dtSec, p.chorusActive, p.tuning.intensity, p.surface);
      const pal = buildCinemaPalette(p.themeAccent);
      const lyric = sampleStageModeLyrics(p, timeSec);
      const rect = computeSafeStageRect(w, h);
      const reducedMotion = p.motion <= 0.2;
      const chorusBoost = audio.chorusEnergy > 0.55 ? (audio.chorusEnergy - 0.55) / 0.45 : 0;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      drawLiquidSilkBackdrop(ctx, w, h, timeSec, pal, audio, {
        transparentBg: p.transparentBg,
        intensity: p.tuning.intensity * 0.72,
        ridgeHighlight: 0.48,
      });

      if (!p.showLyrics || !lyric.activeLine || lyric.charStates.length === 0) {
        drawUnleashedInterludeShowcase(ctx, w, h, lyric.trackTitle, lyric.trackArtist, timeSec, pal.accentHex, lyric.fontCss, 'brush');
        ctx.restore();
        if (overrideTimeSec === undefined && p.surface !== 'video_export') {
          rafId = requestAnimationFrame(renderFrame);
        }
        return;
      }

      const activeIdx = Math.max(0, lyric.activeIdx);
      const choreo = resolveLineChoreography(activeIdx, lyric.activeText, lyric.charStates.length, lyric.isChorus);
      const lineAgeSec = Math.max(0, (lyric.effectiveMs - lyric.activeLine.startMs) / 1000);

      // 4 rotating luxury brush ribbon hues: themeAccent / crimson-gold / ice-cyan / carmine
      const brushHues = [pal.accentHex, '#ff8e36', '#42d8ff', '#ff4268'] as const;
      const primaryBrushHex = brushHues[activeIdx % 4];
      const secondaryBrushHex = brushHues[(activeIdx + 2) % 4];

      // 180ms sweeping half-screen dry-brush flying-white ribbon (Chorus upgrades to X dual-color cross-slash!)
      const sweepProg = clamp01(lineAgeSec / 0.18);
      const slashAng = (choreo.tiltSign * (14 + (activeIdx % 3) * 4) * Math.PI) / 180;
      const halfSpan = Math.min(w * 0.44, 520);
      const bx0 = rect.cx - Math.cos(slashAng) * halfSpan * choreo.entrySide;
      const by0 = rect.cy - Math.sin(slashAng) * halfSpan * choreo.entrySide;
      const bx1 = rect.cx + Math.cos(slashAng) * halfSpan * choreo.entrySide;
      const by1 = rect.cy + Math.sin(slashAng) * halfSpan * choreo.entrySide;
      const ribbonW = Math.min(rect.height * 0.42, 185);

      drawDryBrushRibbon(ctx, bx0, by0, bx1, by1, ribbonW, sweepProg, primaryBrushHex, activeIdx * 37 + 11);

      if (chorusBoost > 0.22) {
        const crossProg = clamp01((lineAgeSec - 0.05) / 0.20);
        const crossAng = -slashAng * 1.15;
        const cx0 = rect.cx - Math.cos(crossAng) * halfSpan * 0.92;
        const cy0 = rect.cy - Math.sin(crossAng) * halfSpan * 0.92;
        const cx1 = rect.cx + Math.cos(crossAng) * halfSpan * 0.92;
        const cy1 = rect.cy + Math.sin(crossAng) * halfSpan * 0.92;
        drawDryBrushRibbon(ctx, cx0, cy0, cx1, cy1, ribbonW * 0.65, crossProg, secondaryBrushHex, activeIdx * 53 + 29);
      }

      // 1:4.2 Extreme scale interlocking poster layout via packLyricTokens
      const heroBasePx = Math.round(
        Math.min(rect.width * (rect.isPortrait ? 0.25 : 0.155), rect.height * 0.30) *
          p.tuning.fontScale *
          (choreo.isShortHeroLine ? 1.24 : 1.0)
      );
      const lineKey = `${activeIdx}:${lyric.activeText}:${heroBasePx}:${lyric.timingRev}:${lyric.fontCss}:${getCustomFontRevision()}`;
      if (lineKey !== cachedLineKey) {
        cachedLineKey = lineKey;
        cachedTokens = tokenizeLyricLine(lyric.activeLine, {
          lineIndex: activeIdx,
          chorusEnergy: audio.chorusEnergy,
        });
        cachedLayout = packLyricTokens(cachedTokens, {
          lineIndex: activeIdx,
          lineText: lyric.activeText,
          baseHeroFontPx: heroBasePx,
          fontFamily: lyric.fontCss,
          gapRatio: 0.11,
          allowVertical: true,
        });
      }

      const layout = cachedLayout;
      if (!layout || layout.boxes.length === 0) {
        ctx.restore();
        if (overrideTimeSec === undefined && p.surface !== 'video_export') {
          rafId = requestAnimationFrame(renderFrame);
        }
        return;
      }

      const tokenStates = evaluateTokenStates(cachedTokens, lyric.effectiveMs, 320);
      const fit = fitCameraToBBox(layout.unionBBox, rect.width, rect.height, 0.80);
      const camZoom = Math.max(0.32, Math.min(1.65, fit.targetZoom));

      ctx.save();
      ctx.translate(rect.cx, rect.cy);
      ctx.rotate(reducedMotion ? 0 : choreo.tiltSign * 0.045);
      ctx.scale(camZoom, camZoom);
      ctx.translate(-layout.unionBBox.centerX, -layout.unionBBox.centerY);

      const nonActivePass: number[] = [];
      const activePass: number[] = [];
      for (let bIdx = 0; bIdx < layout.boxes.length; bIdx++) {
        if (tokenStates[bIdx]?.isActive) activePass.push(bIdx);
        else nonActivePass.push(bIdx);
      }
      const boxOrder = [...nonActivePass, ...activePass];

      for (let ord = 0; ord < boxOrder.length; ord++) {
        const bIdx = boxOrder[ord];
        const box = layout.boxes[bIdx];
        const ts = tokenStates[bIdx];
        if (!ts) continue;

        const isHero = box.token.tier === 'hero';
        const chars = box.token.chars;
        const bucket = pickGlyphSizeBucket(box.fontSizePx * camZoom, p.qualityTier);
        const charCount = Math.max(1, chars.length);

        for (let c = 0; c < chars.length; c++) {
          const cs = lyric.charStates[box.token.charStartIdx + c];
          if (!cs || !cs.char.trim()) continue;

          const cx = box.direction === 'vertical' ? box.centerX : box.x + ((c + 0.5) / charCount) * box.width;
          const cy = box.direction === 'vertical' ? box.y + ((c + 0.5) / charCount) * box.height : box.centerY;
          const asset = atlas.get(cs.char, lyric.fontCss, bucket, '900');
          const since = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
          const weight = classifySyllableWeight(Math.max(40, cs.endMs - cs.startMs));

          if (!cs.isActive && !cs.isSung && since < 0) {
            drawHdrGlyphImage(ctx, asset, 'outline', cx, cy, box.fontSizePx, {
              alpha: 0.38,
              tintHex: '#f0f4ff',
              scratch,
            });
            continue;
          }

          const slamTail = opticalDecayTail(since, 0.026, 0.28);
          const peakScale = weight.tier === 'rapid' ? 1.24 : 1.52;
          const curScale = 1 + (peakScale - 1) * slamTail;

          // 8 radiating dry-brush ink splatters shooting out from glyph center on slam!
          if (slamTail > 0.08) {
            const splatU = 1 - slamTail;
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.lineCap = 'round';
            for (let s = 0; s < 8; s++) {
              const sSeed = activeIdx * 67 + (box.token.charStartIdx + c) * 19 + s * 7.1;
              const ang = (s / 8) * Math.PI * 2 + hashSigned(sSeed) * 0.35;
              const r0 = box.fontSizePx * 0.24;
              const r1 = r0 + (42 + hashUnit(sSeed + 2.3) * 78) * splatU * p.tuning.intensity;
              ctx.strokeStyle = hexToRgba(s % 2 === 0 ? primaryBrushHex : '#fff4d6', slamTail * 0.85 * p.tuning.glow);
              ctx.lineWidth = Math.max(1.5, (5.5 - splatU * 3.2) * (isHero ? 1.25 : 0.9));
              ctx.beginPath();
              ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
              ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
              ctx.stroke();
            }
            ctx.restore();
          }

          // 5-layer luminous splatter trails during slam!
          if (slamTail > 0.08 && !reducedMotion) {
            drawGlyphAfterimageStack(
              ctx,
              asset,
              box.fontSizePx,
              Math.min(5, weight.trailCount),
              (frac) => ({
                x: cx - frac * 16 * choreo.entrySide,
                y: cy - frac * 14,
                scaleX: curScale * (1 + frac * 0.08),
                scaleY: curScale * (1 + frac * 0.08),
                rotRad: 0,
              }),
              BRUSH_TRAIL_PALETTE,
              slamTail * 0.68 * p.tuning.glow,
              scratch
            );
          }

          if (weight.tier === 'sustained' && since > 0.14 && (cs.isActive || since < 1.1)) {
            drawSustainedSyllableHalo(ctx, cx, cy, box.fontSizePx * 0.58, since - 0.14, primaryBrushHex, p.tuning.glow);
          }

          drawHdrGlyphImage(ctx, asset, 'fill', cx, cy, box.fontSizePx * curScale, {
            alpha: 1,
            glowHex: cs.isActive ? primaryBrushHex : '#ffe8b8',
            glowStrength: (cs.isActive ? 0.92 : 0.36) * p.tuning.glow,
            scratch,
          });
        }

        // HERO TOKEN: 160ms sweeping hand-drawn luminous focus circle encircling the hero phrase!
        if (isHero && (ts.isActive || ts.isSung)) {
          const heroAge = (lyric.effectiveMs - box.token.startMs) / 1000;
          if (heroAge >= 0) {
            drawHandDrawnFocusCircle(
              ctx,
              box.centerX,
              box.centerY,
              box.width * 0.62,
              box.height * 0.66,
              clamp01(heroAge / 0.16),
              secondaryBrushHex,
              activeIdx * 31 + bIdx * 13
            );
          }
        }
      }

      ctx.restore();
      ctx.restore();
      if (overrideTimeSec === undefined && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    const onExportFrame = (ev: Event) => {
      const detail = (ev as CustomEvent<{ clockMs?: number }>).detail;
      renderFrame(performance.now(), (detail?.clockMs ?? 0) / 1000);
    };
    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);
    if (props.surface !== 'video_export') {
      rafId = requestAnimationFrame(renderFrame);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
      atlas.clear();
    };
  }, [props.active]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="stage-mode-hyper-brush-poster"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
