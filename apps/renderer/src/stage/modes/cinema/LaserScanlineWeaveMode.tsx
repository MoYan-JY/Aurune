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
  LASER_SCAN_SEC,
  computeGlyphLineLayout,
  computeSafeStageRect,
  evalCharIgniteAgeSec,
  evalLaserScanlineStrip,
  evalThreeBeatBurst,
  resolveGlyphLineAgeSec,
  type GlyphLayoutTemplate,
} from './glyphFxKernels';
import {
  CrossLineGlyphMorpher,
  drawHdrGlyphImage,
  drawSlicedGlyphStrip,
  drawOutgoingLine,
  drawTheaterStageL0L1L2,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
  type RecordedGlyphPose,
} from './glyphFxEngine';
import { SceneAtmosphere } from './sceneAtmosphere';

/**
 * Glyph-FX 08 · 光栅织字 (`laser_scanline_weave`)
 * 14 sharp horizontal raster strips zipper-interleaving from ±160px into acoustic holographic drift;
 * a razor incandescent horizontal laser sweeps top-to-bottom in 140ms (Chorus: dual converging beams!)
 * snapping each strip into crystal-sharp solid white + ±10px RGB focus flash + speed-beam exit!
 */
export const LaserScanlineWeaveMode: React.FC<StageModeRendererProps> = (props) => {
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
    const atmosphere = new SceneAtmosphere('warpThreads');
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
      const chorusBoost = audio.chorusEnergy > 0.55 ? (audio.chorusEnergy - 0.55) / 0.45 : 0;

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

      // 4 Precision Holographic Formations
      const formVar = activeIdx % 4;
      const template: GlyphLayoutTemplate =
        formVar === 1 && lyric.charStates.length >= 6
          ? 'split_dual'
          : formVar === 2 && lyric.charStates.length <= 12
            ? 'vertical_scroll'
            : formVar === 3
              ? 'diagonal_slash'
              : 'organic_horiz';

      const basePx = Math.round(
        Math.min(rect.width * (rect.isPortrait ? 0.13 : 0.084), rect.height * (template === 'vertical_scroll' ? 0.145 : 0.21)) *
          p.tuning.fontScale
      );
      const bucket = pickGlyphSizeBucket(basePx, p.qualityTier);
      const assets = lyric.charStates.map((cs) => atlas.get(cs.char, lyric.fontCss, bucket, '700'));
      const layout = computeGlyphLineLayout(lyric.charStates, rect, {
        template,
        lineIndex: activeIdx,
        baseFontPx: basePx,
        slashAngleRad: -0.105, // -6° precision tech tilt
        scaleJitter: 0.12,
        posJitterPx: 8,
        letterGapEm: 0.09,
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

      const stripCount = p.qualityTier === 'eco' ? 10 : 14;
      const dualBeam = chorusBoost > 0.22;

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
          dy: -14,
          tintHex: '#8ceadc',
          scratch,
        });
      }

      // L4 + L5: Active Line — 14-Strip Zipper + Real-Time Top-Down Laser Lock-In!
      if (p.showLyrics && layout.boxes.length > 0) {
        const drawOrder: number[] = [];
        const activeOrder: number[] = [];
        for (let i = 0; i < layout.boxes.length; i++) {
          const cs = layout.boxes[i].state;
          if (cs.isActive || cs.onsetPulse01 > 0.06) activeOrder.push(i);
          else drawOrder.push(i);
        }
        drawOrder.push(...activeOrder);

        for (let ord = 0; ord < drawOrder.length; ord++) {
          const i = drawOrder[ord];
          const box = layout.boxes[i];
          const cs = box.state;
          const asset = assets[i];
          if (!box.char.trim()) continue;

          const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
          const burst = evalThreeBeatBurst(sinceIgnite, cs.onsetPulse01, 1.24, 5);
          const offsets = new Array<number>(stripCount);
          const solidFlags = new Array<boolean>(stripCount);
          let allLocked = true;

          for (let s = 0; s < stripCount; s++) {
            const st = evalLaserScanlineStrip(
              s,
              stripCount,
              lineAgeSec,
              i,
              sinceIgnite,
              cs.isSung,
              cs.isActive,
              timeSec,
              audio.mid,
              dualBeam
            );
            offsets[s] = st.offsetX * p.tuning.intensity * 0.07;
            solidFlags[s] = st.isSolid;
            if (!st.isSolid || Math.abs(offsets[s]) > 0.2) allLocked = false;
          }

          const gx = box.x;
          const gy = box.y + burst.liftY;

          if (allLocked && (cs.isSung || cs.isActive)) {
            // Fully laser-locked crystal pure-white holographic solid glyph!
            drawHdrGlyphImage(ctx, asset, 'fill', gx, gy, box.fontPx * burst.scale, {
              alpha: 1,
              glowHex: cs.isActive ? '#7cf0ff' : pal.accentHex,
              glowStrength: (cs.isActive ? 1.1 : 0.36) * p.tuning.glow,
              scratch,
            });

          } else {
            // Unsung floating holographic strips OR Mid-Scanline real-time top-to-bottom lock!
            drawSlicedGlyphStrip(ctx, asset, 'outline', gx, gy, box.fontPx * (cs.isActive ? burst.scale : 1), box.baseRot, offsets, {
              alpha: cs.isActive ? 0.94 : 0.6,
              tintHex: '#66d8ff',
              solidTintHex: '#ffffff',
              stripSolidFlags: solidFlags,
              scratch,
            });
          }

          // Active Razor Horizontal Laser Scanline sweeping Top -> Bottom (Chorus: Dual Converging Beams!)
          if (sinceIgnite >= 0 && sinceIgnite <= LASER_SCAN_SEC) {
            const scanP = clamp01(sinceIgnite / LASER_SCAN_SEC);
            const drawSize = box.fontPx * 1.48;
            const beamHalfW = box.fontPx * 0.78;
            const drawLaserAt = (beamY: number) => {
              ctx.save();
              ctx.globalCompositeOperation = 'lighter';
              const g = ctx.createLinearGradient(gx - beamHalfW, beamY, gx + beamHalfW, beamY);
              g.addColorStop(0, 'rgba(110, 232, 255, 0)');
              g.addColorStop(0.2, hexToRgba('#6ee8ff', 0.45 * p.tuning.glow));
              g.addColorStop(0.5, '#ffffff');
              g.addColorStop(0.8, hexToRgba(pal.accentHex, 0.45 * p.tuning.glow));
              g.addColorStop(1, 'rgba(110, 232, 255, 0)');
              ctx.strokeStyle = g;
              ctx.lineWidth = 3.4;
              ctx.beginPath();
              ctx.moveTo(gx - beamHalfW, beamY);
              ctx.lineTo(gx + beamHalfW, beamY);
              ctx.stroke();

              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 1.1;
              ctx.stroke();

              ctx.restore();
            };

            if (dualBeam) {
              const topY = gy - drawSize * 0.5 + scanP * drawSize * 0.5;
              const botY = gy + drawSize * 0.5 - scanP * drawSize * 0.5;
              drawLaserAt(topY);
              drawLaserAt(botY);
            } else {
              const beamY = gy - drawSize * 0.5 + scanP * drawSize;
              drawLaserAt(beamY);
            }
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
      data-testid="stage-mode-laser-scanline-weave"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
