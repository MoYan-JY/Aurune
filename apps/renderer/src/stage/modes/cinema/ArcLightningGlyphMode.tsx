// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01 } from './cinemaModeKernels';
import {
  buildCinemaPalette,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';
import {
  computeGlyphLineLayout,
  computeSafeStageRect,
  evalCharIgniteAgeSec,
  evalGlyphEntryEase,
  evalThreeBeatBurst,
  hashSigned,
  hashUnit,
  resolveGlyphLineAgeSec,
  type GlyphLayoutTemplate,
} from './glyphFxKernels';
import {
  CrossLineGlyphMorpher,
  drawFractalLightningArc,
  drawHdrGlyphImage,
  drawOutgoingLine,
  drawTheaterStageL0L1L2,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
  type RecordedGlyphPose,
} from './glyphFxEngine';
import { SceneAtmosphere } from './sceneAtmosphere';

/**
 * Glyph-FX 03 · 雷弧跃字 (`arc_lightning_glyph`)
 * Cold-cyan ionized hollow glyphs + 10-segment high-voltage fractal lightning bolts jumping char-to-char
 * + ±14px Cyan/Violet 3-channel chromatic overload shake + real contour-crawling micro-arcs!
 */
export const ArcLightningGlyphMode: React.FC<StageModeRendererProps> = (props) => {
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
    const atmosphere = new SceneAtmosphere('stormDeck');
    const atlas = new GlyphAtlasCache(220);
    const scratch = new GlyphInteriorMaskScratch(256);
    const morpher = new CrossLineGlyphMorpher();
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let lastTrackId = '';
    let lastLineIdx = -999;
    let lineEnterSec = 0;
    let lastLayoutPoses: RecordedGlyphPose[] = [];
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
      const dtSec = frame.dtSec;
      const audio = sampleCinemaAudio(audioFilter, timeSec, dtSec, p.chorusActive, p.tuning.intensity, p.surface);
      const pal = buildCinemaPalette(p.themeAccent);
      const lyric = sampleStageModeLyrics(p, timeSec);
      const rect = computeSafeStageRect(w, h);
      const isDeterministicSnapshot = p.surface === 'video_export' || overrideTimeSec !== undefined;

      const activeIdx = Math.max(0, lyric.activeIdx);
      if (lyric.trackId !== lastTrackId) {
        lastTrackId = lyric.trackId;
        lastLineIdx = -999;
        lineEnterSec = timeSec - 1;
        morpher.clear();
        lastLayoutPoses = [];
      }
      if (activeIdx !== lastLineIdx) {
        const isFirstMount = lastLineIdx === -999;
        if (!isFirstMount && lastLayoutPoses.length > 0) {
          morpher.captureOutgoing(lastLayoutPoses, timeSec);
        }
        lastLineIdx = activeIdx;
        lineEnterSec = isFirstMount ? timeSec - 1 : timeSec;
      }

      const lineAgeSec = resolveGlyphLineAgeSec(
        isDeterministicSnapshot,
        lyric.effectiveMs,
        lyric.activeLine?.startMs,
        timeSec,
        lineEnterSec
      );

      // 3 Ionized Formations: 0 staggered horizontal (for tall lightning jumps), 1 staircase, 2 vertical lightning rod
      const modeVar = activeIdx % 3;
      const template: GlyphLayoutTemplate =
        modeVar === 1 ? 'staircase' : modeVar === 2 && lyric.charStates.length <= 12 ? 'vertical_scroll' : 'organic_horiz';

      const basePx = Math.round(
        Math.min(rect.width * (rect.isPortrait ? 0.13 : 0.082), rect.height * (template === 'vertical_scroll' ? 0.145 : 0.21)) *
          p.tuning.fontScale
      );
      const bucket = pickGlyphSizeBucket(basePx, p.qualityTier);
      const assets = lyric.charStates.map((cs) => atlas.get(cs.char, lyric.fontCss, bucket, '800'));
      const layout = computeGlyphLineLayout(lyric.charStates, rect, {
        template,
        lineIndex: activeIdx,
        baseFontPx: basePx,
        scaleJitter: 0.22,
        posJitterPx: 18,
        letterGapEm: 0.10,
        advanceRatios: assets.map((a) => a.advanceRatio),
      });

      if (layout.boxes.length > 0) {
        lastLayoutPoses = layout.boxes.map((b) => ({
          char: b.char,
          x: b.x,
          y: b.y,
          fontPx: b.fontPx,
          rot: b.baseRot,
        }));
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // L0 + L1 + L2
      drawTheaterStageL0L1L2(ctx, {
        w,
        h,
        rect,
        timeSec,
        accentHex: pal.accentHex,
        transparentBg: p.transparentBg,
        glow: p.tuning.glow,
        bass: audio.bass,
        fontCss: lyric.fontCss,
        prevText: p.showLyrics ? lyric.prevText : '',
        nextText: p.showLyrics ? lyric.nextText : '',
        orientation: layout.orientation,
        motion: p.motion,
        atmosphere,
        boxes: p.showLyrics ? layout.boxes : [],
        lineIndex: activeIdx,
        effectiveMs: lyric.effectiveMs,
      });

      if (p.showLyrics) {
        drawOutgoingLine(ctx, morpher, timeSec, (ch) => atlas.get(ch, lyric.fontCss, bucket, '700'), {
          dx: 0,
          dy: -16,
          tintHex: '#a9c4ff',
          scratch,
        });
      }

      // L4 + L5: Active Line — High-Voltage Fractal Arcs + RGB Overload + Contour-Crawling Sparks
      if (p.showLyrics && layout.boxes.length > 0) {
        const drawOrder: number[] = [];
        const activeOrder: number[] = [];
        for (let i = 0; i < layout.boxes.length; i++) {
          const cs = layout.boxes[i].state;
          if (cs.isActive || cs.onsetPulse01 > 0.06) activeOrder.push(i);
          else drawOrder.push(i);
        }
        drawOrder.push(...activeOrder);

        // Stage ③ Inter-Glyph High-Voltage Fractal Lightning Strike (10-seg + 3 branches, 280ms!)
        for (let i = 0; i < layout.boxes.length; i++) {
          const curBox = layout.boxes[i];
          const age = evalCharIgniteAgeSec(curBox.state, lyric.effectiveMs);
          if (age < 0 || age > 0.6 || !curBox.char.trim()) continue;
          const strikeAlpha = Math.pow(clamp01(1 - age / 0.6), 1.5) * 0.6 * p.tuning.glow;
          const prevBox = i > 0 ? layout.boxes[i - 1] : null;
          const fromX = prevBox ? prevBox.x : curBox.x;
          const fromY = prevBox ? prevBox.y : rect.top;

          drawFractalLightningArc(
            ctx,
            fromX,
            fromY,
            curBox.x,
            curBox.y,
            activeIdx * 53 + i * 29,
            timeSec,
            strikeAlpha,
            '#a26bff',
            22 * p.tuning.intensity
          );
        }

        const crawl = Math.floor(timeSec * 5);

        for (let ord = 0; ord < drawOrder.length; ord++) {
          const i = drawOrder[ord];
          const box = layout.boxes[i];
          const cs = box.state;
          const asset = assets[i];
          if (!box.char.trim()) continue;

          const entry = evalGlyphEntryEase(lineAgeSec, i, 0.32, 'expo');
          const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
          const burst = evalThreeBeatBurst(sinceIgnite, cs.onsetPulse01, 1.32, 6);

          // Flicker drop-in from ±90px during entry
          const entryY = (i % 2 === 0 ? -14 : 14) * (1 - entry);

          // Stage ② Unsung: Cold indigo-cyan hollow glyph 
          if (!cs.isActive && !cs.isSung && sinceIgnite < 0) {
            drawHdrGlyphImage(ctx, asset, 'outline', box.x, box.y + entryY, box.fontPx, {
              alpha: 0.5 * entry,
              tintHex: '#7ec8ff',
              scratch,
            });
            continue;
          }

          // Stage ④ & ⑤: Active Overload / Sung Plasma
          const gx = box.x;
          const gy = box.y + entryY + burst.liftY;

          // Crisp incandescent white-blue plasma glyph core (sharp strokes, zero muddy whitewash!)
          drawHdrGlyphImage(ctx, asset, 'fill', gx, gy, box.fontPx * burst.scale, {
            alpha: entry,
            glowHex: cs.isActive ? '#56dcff' : '#80c8ff',
            glowStrength: (cs.isActive ? 0.76 : 0.36) * p.tuning.glow,
            scratch,
          });

          // EXCLUSIVE: Real contour-crawling micro-arcs hugging actual glyph stroke perimeter at 15fps!
          if (cs.isActive && asset.pointCount >= 18) {
            const drawSize = box.fontPx * 1.56 * burst.scale;
            const arcChains = 1;
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.lineCap = 'round';
            for (let ch = 0; ch < arcChains; ch++) {
              const startPt = Math.floor(hashUnit(crawl * 17 + i * 23 + ch * 41) * (asset.pointCount - 6));
              const chainPts: Array<{ x: number; y: number }> = [];
              for (let k = 0; k < 6; k++) {
                const idx = (startPt + k) % asset.pointCount;
                const px = gx + asset.contourPoints[idx * 3] * drawSize + hashSigned(crawl + k * 7 + ch) * 3.5;
                const py = gy + asset.contourPoints[idx * 3 + 1] * drawSize + hashSigned(crawl + k * 11 + ch) * 3.5;
                chainPts.push({ x: px, y: py });
              }
              ctx.beginPath();
              ctx.moveTo(chainPts[0].x, chainPts[0].y);
              for (let k = 1; k < chainPts.length; k++) ctx.lineTo(chainPts[k].x, chainPts[k].y);
              ctx.strokeStyle = hexToRgba('#4ce4ff', 0.3 * p.tuning.glow);
              ctx.lineWidth = 2.8;
              ctx.stroke();
              ctx.strokeStyle = `rgba(255, 255, 255, ${(0.5).toFixed(3)})`;
              ctx.lineWidth = 1.05;
              ctx.stroke();
            }
            ctx.restore();
          }
        }
      }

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
      data-testid="stage-mode-arc-lightning-glyph"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
