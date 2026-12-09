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
  drawShockwaveRing,
  drawTheaterStageL0L1L2,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
  type RecordedGlyphPose,
} from './glyphFxEngine';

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
        chorusBoost,
        echoText: p.showLyrics ? lyric.activeText : '',
        fontCss: lyric.fontCss,
        prevText: p.showLyrics ? lyric.prevText : '',
        nextText: p.showLyrics ? lyric.nextText : '',
        orientation: layout.orientation,
        ambientTintHex: '#52c8ff',
      });

      // L3: High-Voltage Chain Discharge shattering outgoing line into radial electric filaments!
      if (p.showLyrics) {
        const out = morpher.getOutgoing();
        const exitAge = timeSec >= out.exitStartSec ? timeSec - out.exitStartSec : -1;
        if (out.poses.length > 0 && exitAge >= 0 && exitAge < 0.46) {
          const u = clamp01(exitAge / 0.46);
          const alpha = (1 - u) * p.tuning.glow;
          for (let k = 1; k < out.poses.length; k++) {
            drawFractalLightningArc(
              ctx,
              out.poses[k - 1].x,
              out.poses[k - 1].y,
              out.poses[k].x,
              out.poses[k].y,
              activeIdx * 71 + k * 13,
              timeSec,
              alpha * 0.9,
              '#66ddff',
              22
            );
          }
          // Outward radial shatter filaments from each outgoing glyph
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          for (let k = 0; k < out.poses.length; k++) {
            const op = out.poses[k];
            for (let r = 0; r < 4; r++) {
              const ang = (r / 4) * Math.PI * 2 + hashUnit(k * 17 + r * 5) * 0.9;
              const dist = 18 + u * 110;
              ctx.strokeStyle = hexToRgba('#78e2ff', alpha * 0.65);
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.moveTo(op.x + Math.cos(ang) * (dist * 0.45), op.y + Math.sin(ang) * (dist * 0.45));
              ctx.lineTo(op.x + Math.cos(ang) * dist, op.y + Math.sin(ang) * dist);
              ctx.stroke();
            }
          }
          ctx.restore();
        }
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
          if (age < 0 || age > 0.28 || !curBox.char.trim()) continue;
          const strikeAlpha = clamp01(1 - age / 0.28) * Math.max(0.95, p.tuning.glow);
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
          if (chorusBoost > 0.2) {
            // Chorus Phase-2: Twin intertwined dragon-lightning bolt + 96px EMP shockwave ring!
            drawFractalLightningArc(
              ctx,
              fromX,
              fromY,
              curBox.x,
              curBox.y,
              activeIdx * 97 + i * 41 + 7,
              timeSec + 0.03,
              strikeAlpha * 0.92,
              '#4ce8ff',
              28 * p.tuning.intensity
            );
            drawShockwaveRing(ctx, curBox.x, curBox.y, 18 + (age / 0.28) * 96, strikeAlpha * 0.78, '#5ce2ff', 2.0);
          }
        }

        const q12 = Math.floor(timeSec * 12);
        const q15 = Math.floor(timeSec * 15);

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
          const entryY = (i % 2 === 0 ? -90 : 90) * (1 - entry);
          const entryFlicker = entry < 0.9 ? (hashUnit(q12 * 13 + i * 7) > 0.25 ? 1 : 0.35) : 1;

          // Stage ② Unsung: Cold indigo-cyan hollow glyph with 12fps ±1.5px ionized micro-jitter
          if (!cs.isActive && !cs.isSung && sinceIgnite < 0) {
            const jx = hashSigned(q12 * 19 + i * 11) * 1.5;
            const jy = hashSigned(q12 * 23 + i * 17) * 1.5;
            drawHdrGlyphImage(ctx, asset, 'outline', box.x + jx, box.y + entryY + jy, box.fontPx, {
              alpha: 0.36 * entry * entryFlicker,
              tintHex: '#7ec8ff',
              scratch,
            });
            continue;
          }

          // Stage ④ & ⑤: Active Overload / Sung Plasma
          const shockDecay = sinceIgnite >= 0 && sinceIgnite < 0.22 ? Math.exp(-sinceIgnite * 12) : 0;
          const vibX = hashSigned(q15 * 31 + i * 7) * 5 * shockDecay * p.tuning.intensity;
          const vibY = hashSigned(q15 * 37 + i * 13) * 5 * shockDecay * p.tuning.intensity;
          const gx = box.x + vibX;
          const gy = box.y + entryY + burst.liftY + vibY;

          // ±14px -> 0px Cyan & Electric Violet 3-channel overload chromatic split!
          const chromaPx = 14 * shockDecay * Math.max(0.45, p.tuning.blur) * p.tuning.intensity;
          if (chromaPx > 0.6) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            drawHdrGlyphImage(ctx, asset, 'outline', gx - chromaPx, gy, box.fontPx * burst.scale, {
              alpha: 0.78 * shockDecay,
              tintHex: '#3ce8ff',
              scratch,
            });
            drawHdrGlyphImage(ctx, asset, 'outline', gx + chromaPx, gy, box.fontPx * burst.scale, {
              alpha: 0.78 * shockDecay,
              tintHex: '#b46eff',
              scratch,
            });
            ctx.restore();
          }

          // Crisp incandescent white-blue plasma glyph core (sharp strokes, zero muddy whitewash!)
          drawHdrGlyphImage(ctx, asset, 'fill', gx, gy, box.fontPx * burst.scale, {
            alpha: entry,
            glowHex: cs.isActive ? '#56dcff' : '#80c8ff',
            glowStrength: (cs.isActive ? 0.76 : 0.36) * p.tuning.glow,
            scratch,
          });

          // EXCLUSIVE: Real contour-crawling micro-arcs hugging actual glyph stroke perimeter at 15fps!
          if ((cs.isActive || (cs.isSung && audio.beatImpulse > 0.65)) && asset.pointCount >= 18) {
            const drawSize = box.fontPx * 1.56 * burst.scale;
            const arcChains = cs.isActive ? 3 : 1;
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.lineCap = 'round';
            for (let ch = 0; ch < arcChains; ch++) {
              const startPt = Math.floor(hashUnit(q15 * 17 + i * 23 + ch * 41) * (asset.pointCount - 6));
              const chainPts: Array<{ x: number; y: number }> = [];
              for (let k = 0; k < 6; k++) {
                const idx = (startPt + k) % asset.pointCount;
                const px = gx + asset.contourPoints[idx * 3] * drawSize + hashSigned(q15 + k * 7 + ch) * 3.5;
                const py = gy + asset.contourPoints[idx * 3 + 1] * drawSize + hashSigned(q15 + k * 11 + ch) * 3.5;
                chainPts.push({ x: px, y: py });
              }
              ctx.beginPath();
              ctx.moveTo(chainPts[0].x, chainPts[0].y);
              for (let k = 1; k < chainPts.length; k++) ctx.lineTo(chainPts[k].x, chainPts[k].y);
              ctx.strokeStyle = hexToRgba('#4ce4ff', (cs.isActive ? 0.65 : 0.35) * p.tuning.glow);
              ctx.lineWidth = 2.8;
              ctx.stroke();
              ctx.strokeStyle = `rgba(255, 255, 255, ${(cs.isActive ? 0.94 : 0.55).toFixed(3)})`;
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
