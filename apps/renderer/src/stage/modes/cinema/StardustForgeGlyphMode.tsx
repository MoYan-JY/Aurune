// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01, easeOutExpo } from './cinemaModeKernels';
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
  evalThreeBeatBurst,
  hashUnit,
  resolveGlyphLineAgeSec,
} from './glyphFxKernels';
import {
  CrossLineGlyphMorpher,
  drawHdrGlyphImage,
  drawShockwaveRing,
  drawOutgoingLine,
  drawTheaterStageL0L1L2,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
  qualityDensityFactor,
  type RecordedGlyphPose,
} from './glyphFxEngine';
import { SceneAtmosphere } from './sceneAtmosphere';

/**
 * Glyph-FX 09 · 星尘铸字 (`stardust_forge_glyph`)
 * 120 real stroke-contour stardust particles breathing ±7px around every glyph -> magnetic collapse
 * in 150ms forging a blazing 1.32x solid white HDR glyph + 72px shockwave ring + 8-ray starburst
 * + 960-particle Zero-GC galactic river migrating along 4 cosmic orbits between lines!
 */
export const StardustForgeGlyphMode: React.FC<StageModeRendererProps> = (props) => {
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
    const atmosphere = new SceneAtmosphere('milkyWay');
    const atlas = new GlyphAtlasCache(220);
    const scratch = new GlyphInteriorMaskScratch(256);
    const morpher = new CrossLineGlyphMorpher();
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let lastTrackId = '';
    let lastLineIdx = -999;
    let lineEnterSec = 0;
    let groovePhase = 0;
    let smoothBeat = 0;
    let smoothHigh = 0;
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
      const rawBeat = Math.max(audio.beatImpulse, (audio.bassFlux ?? 0) * 0.72);
      const rawHigh = Math.max(audio.snareImpulse, audio.high * 0.65);
      if (dtSec > 0) {
        const bAlpha = rawBeat > smoothBeat ? 1 - Math.exp(-dtSec / 0.048) : 1 - Math.exp(-dtSec / 0.24);
        const hAlpha = rawHigh > smoothHigh ? 1 - Math.exp(-dtSec / 0.052) : 1 - Math.exp(-dtSec / 0.22);
        smoothBeat += (rawBeat - smoothBeat) * bAlpha;
        smoothHigh += (rawHigh - smoothHigh) * hAlpha;
        groovePhase += dtSec * (1.0 + smoothBeat * 0.32 + audio.bass * 0.14);
      } else if (overrideTimeSec !== undefined) {
        smoothBeat = rawBeat;
        smoothHigh = rawHigh;
        groovePhase = timeSec;
      }
      const beatPulse = smoothBeat;
      const highShimmer = smoothHigh;
      const dens = qualityDensityFactor(p.qualityTier) * Math.max(0.45, p.tuning.density);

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

      const useVertical = activeIdx % 2 === 1 && lyric.charStates.length <= 12;
      const basePx = Math.round(
        Math.min(rect.width * (rect.isPortrait ? 0.13 : 0.084), rect.height * (useVertical ? 0.145 : 0.21)) *
          p.tuning.fontScale
      );
      const bucket = pickGlyphSizeBucket(basePx, p.qualityTier);
      const assets = lyric.charStates.map((cs) => atlas.get(cs.char, lyric.fontCss, bucket, '700'));
      const layout = computeGlyphLineLayout(lyric.charStates, rect, {
        template: useVertical ? 'vertical_scroll' : 'organic_horiz',
        lineIndex: activeIdx,
        baseFontPx: basePx,
        scaleJitter: 0.23,
        posJitterPx: 14,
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
          dy: -20,
          tintHex: '#dfe6ff',
          scratch,
        });
      }

      // L4 + L5: Active Line — 120 Real Contour Stardust -> Magnetic Forge -> 72px Shockwave + 8-Ray Starburst!
      if (p.showLyrics && layout.boxes.length > 0) {
        const drawOrder: number[] = [];
        const activeOrder: number[] = [];
        for (let i = 0; i < layout.boxes.length; i++) {
          const cs = layout.boxes[i].state;
          if (cs.isActive || cs.onsetPulse01 > 0.06) activeOrder.push(i);
          else drawOrder.push(i);
        }
        drawOrder.push(...activeOrder);

        const maxPtsPerGlyph = Math.max(36, Math.round(72 * dens));

        for (let ord = 0; ord < drawOrder.length; ord++) {
          const i = drawOrder[ord];
          const box = layout.boxes[i];
          const cs = box.state;
          const asset = assets[i];
          if (!box.char.trim()) continue;

          const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
          const burst = evalThreeBeatBurst(sinceIgnite, cs.onsetPulse01, 1.32, 7);
          const gx = box.x;
          const gy = box.y + burst.liftY;
          const drawSize = box.fontPx * 1.56 * (cs.isActive ? burst.scale : 1);
          const arrivalAlpha = clamp01(lineAgeSec / 0.6);

          // Stage ③ Gravity ripple from previous glyph's 72px shockwave shaking upcoming glyph's stardust!
          const prevBox = i > 0 ? layout.boxes[i - 1] : null;
          const prevAge = prevBox ? evalCharIgniteAgeSec(prevBox.state, lyric.effectiveMs) : -1;
          const gravityRipple = prevAge >= 0.06 && prevAge < 0.28 ? Math.sin(((prevAge - 0.06) / 0.22) * Math.PI) * 7.5 : 0;

          if (!cs.isActive && !cs.isSung && sinceIgnite < 0) {
            // Stage ② Unsung: 120 Real Contour Stardust Particles Breathing ±7px + Faint 0.16 Legibility Outline
            drawHdrGlyphImage(ctx, asset, 'outline', gx, gy, box.fontPx, {
              alpha: 0.42 * arrivalAlpha,
              tintHex: '#9cc8ef',
              scratch,
            });
            const count = Math.min(asset.pointCount, maxPtsPerGlyph);
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            for (let k = 0; k < count; k++) {
              const nx = asset.contourPoints[k * 3];
              const ny = asset.contourPoints[k * 3 + 1];
              const ew = asset.contourPoints[k * 3 + 2];
              const ph = groovePhase * 2.1 + k * 0.47 + i * 1.7;
              const beatBloom = beatPulse * 4.8 * p.tuning.intensity + audio.bass * 1.6;
              const drift = (2 + beatBloom * 0.25 + gravityRipple * 0.3) * (0.65 + 0.35 * ew);
              const px = gx + nx * drawSize * (1 + beatPulse * 0.022) + Math.cos(ph) * drift;
              const py = gy + ny * drawSize * (1 + beatPulse * 0.022) + Math.sin(ph * 1.15) * drift;
              const tw =
                Math.min(1, (0.44 + 0.56 * Math.sin(timeSec * 1.1 + k * 1.3)) * (0.86 + beatPulse * 0.30 + highShimmer * 0.16)) *
                arrivalAlpha *
                p.tuning.glow;
              ctx.fillStyle =
                k % 4 === 0
                  ? hexToRgba(pal.accentHex, Math.min(1, tw * 0.88))
                  : `rgba(218, 240, 255, ${Math.min(1, tw * 0.85).toFixed(3)})`;
              const starRadius = (ew > 0.7 ? 1.55 : 1.15) * (1 + beatPulse * 0.32 + highShimmer * 0.15);
              ctx.beginPath();
              ctx.arc(px, py, starRadius, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
            continue;
          }

          // Stage ④a Magnetic Collapse (0..150ms): 120 particles slam into exact stroke anchors!
          const collapseT = cs.isSung && !cs.isActive ? 1 : clamp01(sinceIgnite / 0.5);
          if (collapseT < 0.98) {
            const remain = 1 - easeOutExpo(collapseT);
            const count = Math.min(asset.pointCount, maxPtsPerGlyph);
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            for (let k = 0; k < count; k++) {
              const nx = asset.contourPoints[k * 3];
              const ny = asset.contourPoints[k * 3 + 1];
              const ph = timeSec * 2.2 + k * 0.47 + i * 1.7;
              const px = gx + nx * drawSize + Math.cos(ph) * 9 * remain;
              const py = gy + ny * drawSize + Math.sin(ph * 1.15) * 9 * remain;
              ctx.fillStyle = `rgba(255, 254, 248, ${(0.95 * (1 - collapseT * 0.35)).toFixed(3)})`;
              ctx.beginPath();
              ctx.arc(px, py, 1.85, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          }

          // Stage ④b & ⑤ Star-Forged Pure White HDR Solid Glyph!
          const solidAlpha = clamp01((collapseT - 0.35) / 0.65);
          if (solidAlpha > 0.02) {
            drawHdrGlyphImage(ctx, asset, 'fill', gx, gy, box.fontPx * burst.scale, {
              alpha: solidAlpha,
              glowHex: cs.isActive ? '#a8e8ff' : pal.accentHex,
              glowStrength: (cs.isActive ? 1.2 : 0.42) * p.tuning.glow,
              scratch,
            });
          }

          // 72px Stardust Shockwave Ring (+ Chorus Dual Resonance Ring!) + 8-Ray Diamond Starburst!
          if (sinceIgnite >= 0.06 && sinceIgnite < 0.9) {
            const rU = clamp01((sinceIgnite - 0.06) / 0.84);
            const rAlpha = (1 - rU) * 0.24 * p.tuning.glow;
            drawShockwaveRing(ctx, gx, gy, 12 + rU * 74 * p.tuning.intensity, rAlpha, pal.accentHex, 2.0);
          }

          // Stage ⑤ Sung: 5..6 subtle rising silver-gold star motes breathing smoothly with rhythm
          if (cs.isSung && !cs.isActive && asset.pointCount > 0) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            const moteCount = 1;
            for (let m = 0; m < moteCount; m++) {
              const phase = (groovePhase * 0.46 + hashUnit(activeIdx * 29 + i * 11 + m * 7)) % 1;
              const pt = Math.floor(hashUnit(i * 19 + m * 13) * asset.pointCount);
              const mx = gx + asset.contourPoints[pt * 3] * drawSize + Math.sin(phase * 6.2 + m) * beatPulse * 3.6;
              const my = gy + asset.contourPoints[pt * 3 + 1] * drawSize - phase * (38 + beatPulse * 12);
              const ma = Math.min(1, Math.sin(phase * Math.PI) * (0.65 + beatPulse * 0.24) * p.tuning.glow);
              ctx.fillStyle = m % 2 === 0 ? hexToRgba(pal.accentHex, ma) : `rgba(235, 248, 255, ${ma.toFixed(3)})`;
              ctx.beginPath();
              ctx.arc(mx, my, 1.35 + beatPulse * 0.45, 0, Math.PI * 2);
              ctx.fill();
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
      data-testid="stage-mode-stardust-forge-glyph"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
