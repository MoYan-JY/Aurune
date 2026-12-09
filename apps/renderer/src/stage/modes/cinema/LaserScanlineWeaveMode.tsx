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
  evalLaserScanlineStrip,
  evalThreeBeatBurst,
  resolveGlyphLineAgeSec,
  type GlyphLayoutTemplate,
} from './glyphFxKernels';
import {
  CrossLineGlyphMorpher,
  drawDiamondStarburst,
  drawHdrGlyphImage,
  drawSlicedGlyphStrip,
  drawTheaterStageL0L1L2,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
  type RecordedGlyphPose,
} from './glyphFxEngine';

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
        chorusBoost,
        echoText: p.showLyrics ? lyric.activeText : '',
        fontCss: lyric.fontCss,
        prevText: p.showLyrics ? lyric.prevText : '',
        nextText: p.showLyrics ? lyric.nextText : '',
        orientation: layout.orientation,
        ambientTintHex: '#5ce0ff',
      });

      // Subtle holographic optical axis crosshair tick (restrained precision, never noisy)
      if (!p.transparentBg && formVar === 1) {
        ctx.save();
        ctx.strokeStyle = hexToRgba('#74e4ff', 0.13);
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(rect.cx, rect.top + 18);
        ctx.lineTo(rect.cx, rect.bottom - 18);
        ctx.stroke();
        ctx.restore();
      }

      // L3: Outgoing Line Decouples into 14 High-Speed Horizontal Light-Streak Beams Extracting Left/Right!
      if (p.showLyrics) {
        const out = morpher.getOutgoing();
        const exitAge = timeSec >= out.exitStartSec ? timeSec - out.exitStartSec : -1;
        if (out.poses.length > 0 && exitAge >= 0 && exitAge < 0.44) {
          const u = clamp01(exitAge / 0.44);
          const alpha = (1 - u) * (1 - u);
          for (let k = 0; k < out.poses.length; k++) {
            const op = out.poses[k];
            const oAsset = atlas.get(op.char, lyric.fontCss, bucket, '700');
            const outOffsets: number[] = [];
            for (let s = 0; s < stripCount; s++) {
              outOffsets.push((s % 2 === 0 ? -1 : 1) * u * u * 340);
            }
            drawSlicedGlyphStrip(ctx, oAsset, 'fill', op.x, op.y, op.fontPx, 0, outOffsets, {
              alpha: alpha * 0.78,
              tintHex: '#8ceaff',
              scratch,
            });
          }
        }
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

        // Inter-glyph slender diagonal laser-jump filament from previous glyph bottom -> next glyph top!
        const activeFloor = Math.floor(lyric.activeCharFloat);
        if (activeFloor >= 0 && activeFloor + 1 < layout.boxes.length) {
          const curB = layout.boxes[activeFloor];
          const nxtB = layout.boxes[activeFloor + 1];
          const curAge = evalCharIgniteAgeSec(curB.state, lyric.effectiveMs);
          if (curAge >= 0.10 && curAge < 0.24 && nxtB.char.trim()) {
            const jA = Math.sin(clamp01((curAge - 0.10) / 0.14) * Math.PI) * 0.8 * p.tuning.glow;
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.strokeStyle = hexToRgba('#8ceeff', jA);
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(curB.x, curB.y + curB.fontPx * 0.55);
            ctx.lineTo(nxtB.x, nxtB.y - nxtB.fontPx * 0.55);
            ctx.stroke();
            ctx.restore();
          }
        }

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
            offsets[s] = st.offsetX * p.tuning.intensity;
            solidFlags[s] = st.isSolid;
            if (!st.isSolid || Math.abs(offsets[s]) > 0.2) allLocked = false;
          }

          const gx = box.x;
          const gy = box.y + burst.liftY;

          if (allLocked && (cs.isSung || cs.isActive)) {
            // Fully laser-locked crystal pure-white holographic solid glyph!
            const lockAge = Math.max(0, sinceIgnite - 0.14);
            // ±10px -> 0px Cyan/Red RGB convergence focus flash right as laser completes!
            const rgbSplit = lockAge < 0.16 ? 10 * Math.exp(-lockAge * 22) * p.tuning.intensity : 0;
            if (rgbSplit > 0.4) {
              ctx.save();
              ctx.globalCompositeOperation = 'lighter';
              drawHdrGlyphImage(ctx, asset, 'fill', gx - rgbSplit, gy, box.fontPx * burst.scale, {
                alpha: 0.65,
                tintHex: '#42ecff',
                scratch,
              });
              drawHdrGlyphImage(ctx, asset, 'fill', gx + rgbSplit, gy, box.fontPx * burst.scale, {
                alpha: 0.65,
                tintHex: '#ff5278',
                scratch,
              });
              ctx.restore();
            }

            drawHdrGlyphImage(ctx, asset, 'fill', gx, gy, box.fontPx * burst.scale, {
              alpha: 1,
              glowHex: cs.isActive ? '#7cf0ff' : pal.accentHex,
              glowStrength: (cs.isActive ? 1.1 : 0.36) * p.tuning.glow,
              scratch,
            });

            // Precision top & bottom calibration ticks flashing on lock!
            if (lockAge < 0.24) {
              const tickA = (1 - lockAge / 0.24) * 0.85 * p.tuning.glow;
              ctx.save();
              ctx.globalCompositeOperation = 'lighter';
              ctx.strokeStyle = `rgba(210, 248, 255, ${tickA.toFixed(3)})`;
              ctx.lineWidth = 1.2;
              const halfH = box.fontPx * 0.66;
              ctx.beginPath();
              ctx.moveTo(gx - 10, gy - halfH);
              ctx.lineTo(gx + 10, gy - halfH);
              ctx.moveTo(gx - 10, gy + halfH);
              ctx.lineTo(gx + 10, gy + halfH);
              ctx.stroke();
              ctx.restore();
            }
          } else {
            // Unsung floating holographic strips OR Mid-Scanline real-time top-to-bottom lock!
            drawSlicedGlyphStrip(ctx, asset, 'outline', gx, gy, box.fontPx * (cs.isActive ? burst.scale : 1), box.baseRot, offsets, {
              alpha: cs.isActive ? 0.94 : 0.44,
              tintHex: '#66d8ff',
              solidTintHex: '#ffffff',
              stripSolidFlags: solidFlags,
              scratch,
            });
          }

          // Active Razor Horizontal Laser Scanline sweeping Top -> Bottom (Chorus: Dual Converging Beams!)
          if (sinceIgnite >= 0 && sinceIgnite <= 0.16) {
            const scanP = clamp01(sinceIgnite / 0.14);
            const drawSize = box.fontPx * 1.48;
            const beamHalfW = box.fontPx * 0.78;
            const drawLaserAt = (beamY: number) => {
              ctx.save();
              ctx.globalCompositeOperation = 'lighter';
              const g = ctx.createLinearGradient(gx - beamHalfW, beamY, gx + beamHalfW, beamY);
              g.addColorStop(0, 'rgba(110, 232, 255, 0)');
              g.addColorStop(0.2, hexToRgba('#6ee8ff', 0.88 * p.tuning.glow));
              g.addColorStop(0.5, '#ffffff');
              g.addColorStop(0.8, hexToRgba(pal.accentHex, 0.88 * p.tuning.glow));
              g.addColorStop(1, 'rgba(110, 232, 255, 0)');
              ctx.strokeStyle = g;
              ctx.lineWidth = 7.2;
              ctx.beginPath();
              ctx.moveTo(gx - beamHalfW, beamY);
              ctx.lineTo(gx + beamHalfW, beamY);
              ctx.stroke();

              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 2.2;
              ctx.stroke();

              // Crisp starburst endpoints on both ends of the laser bar
              drawDiamondStarburst(ctx, gx - beamHalfW * 0.78, beamY, 14, 0.95 * p.tuning.glow, '#8cf0ff', 4);
              drawDiamondStarburst(ctx, gx + beamHalfW * 0.78, beamY, 14, 0.95 * p.tuning.glow, pal.accentHex, 4);
              ctx.restore();
            };

            if (dualBeam) {
              const topY = gy - drawSize * 0.5 + scanP * drawSize * 0.5;
              const botY = gy + drawSize * 0.5 - scanP * drawSize * 0.5;
              drawLaserAt(topY);
              drawLaserAt(botY);
              if (scanP > 0.82) {
                drawDiamondStarburst(ctx, gx, gy, 32 * p.tuning.intensity, (1 - scanP) * 5 * p.tuning.glow, '#8ceeff', 8);
              }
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
