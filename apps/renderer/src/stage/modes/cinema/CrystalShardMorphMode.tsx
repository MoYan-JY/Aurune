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
  evalCrystalShardPose,
  evalGlyphEntryEase,
  evalThreeBeatBurst,
  generateCrystalShardPolys,
  hashSigned,
  hashUnit,
  resolveGlyphLineAgeSec,
  type GlyphLayoutTemplate,
} from './glyphFxKernels';
import {
  CrossLineGlyphMorpher,
  drawHdrGlyphImage,
  drawShardPolygons,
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
 * Glyph-FX 04 · 碎晶聚字 (`crystal_shard_morph`)
 * 14 gapless convex polygon stroke shards hovering & rotating (±26px / ±26°) -> spiral magnetic snap
 * -> flawless pure-white diamond solid glyph + 45° internal specular glint + 8-ray starburst + 10 flying diamond flecks!
 */
export const CrystalShardMorphMode: React.FC<StageModeRendererProps> = (props) => {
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
    const atmosphere = new SceneAtmosphere('iceCave');
    const atlas = new GlyphAtlasCache(220);
    const scratch = new GlyphInteriorMaskScratch(256);
    const morpher = new CrossLineGlyphMorpher();
    // Pre-generate 6 deterministic 14-shard convex polygon sets (Zero-GC in hot loop!)
    const shardSets = Array.from({ length: 6 }, (_, s) => generateCrystalShardPolys(2804 + s * 37));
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

      // 3 Crystal Formations: 0 organic horiz, 1 ±9° gallery tilt, 2 vertical ice column
      const modeVar = activeIdx % 3;
      const template: GlyphLayoutTemplate =
        modeVar === 1 ? 'diagonal_slash' : modeVar === 2 && lyric.charStates.length <= 12 ? 'vertical_scroll' : 'organic_horiz';

      const basePx = Math.round(
        Math.min(rect.width * (rect.isPortrait ? 0.13 : 0.082), rect.height * (template === 'vertical_scroll' ? 0.145 : 0.21)) *
          p.tuning.fontScale
      );
      const bucket = pickGlyphSizeBucket(basePx, p.qualityTier);
      const assets = lyric.charStates.map((cs) => atlas.get(cs.char, lyric.fontCss, bucket, '700'));
      const layout = computeGlyphLineLayout(lyric.charStates, rect, {
        template,
        lineIndex: activeIdx,
        baseFontPx: basePx,
        slashAngleRad: (activeIdx % 2 === 0 ? -9 : 9) * (Math.PI / 180),
        scaleJitter: 0.19,
        posJitterPx: 12,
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
          dy: 18,
          tintHex: '#cfeeff',
          scratch,
        });
      }

      // L4 + L5: Active Line — 14-Shard Spiral Magnetic Diamond Assembly!
      if (p.showLyrics && layout.boxes.length > 0) {
        const drawOrder: number[] = [];
        const activeOrder: number[] = [];
        for (let i = 0; i < layout.boxes.length; i++) {
          const cs = layout.boxes[i].state;
          if (cs.isActive || cs.onsetPulse01 > 0.06) activeOrder.push(i);
          else drawOrder.push(i);
        }
        drawOrder.push(...activeOrder);

        const fleckCount = Math.max(2, Math.round(4 * dens));

        for (let ord = 0; ord < drawOrder.length; ord++) {
          const i = drawOrder[ord];
          const box = layout.boxes[i];
          const cs = box.state;
          const asset = assets[i];
          if (!box.char.trim()) continue;

          const entry = evalGlyphEntryEase(lineAgeSec, i, 0.42, 'expo');
          const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
          const burst = evalThreeBeatBurst(sinceIgnite, cs.onsetPulse01, 1.28, 7);
          const shards = shardSets[(activeIdx + i) % shardSets.length];
          // The shards stay close to home, so a waiting line can already be read
          const poses = shards.map((sh) => {
            const s = evalCrystalShardPose(sh, sinceIgnite, cs.isSung, cs.isActive, timeSec, entry);
            return { ...s, dx: s.dx * 0.05, dy: s.dy * 0.05, rotRad: s.rotRad * 0.04 };
          });

          const avgAssembled = poses.reduce((acc, s) => acc + s.assembled01, 0) / shards.length;
          const gx = box.x;
          const gy = box.y + burst.liftY;

          if (!cs.isActive && !cs.isSung && sinceIgnite < 0) {
            // Stage ② Unsung: 14 hovering rotating crystal outline polygons with crisp 0.85px prism edges!
            drawShardPolygons(ctx, asset, 'outline', gx, gy, box.fontPx, shards, poses, {
              alpha: 0.62 * entry,
              edgeColor: 'rgba(206, 240, 255, 0.05)',
              glow: p.tuning.glow,
            });
            continue;
          }

          if (avgAssembled < 0.72) {
            // Stage ④a Spiral Magnetic Pull-In (0..145ms) with icy motion streaks!
            drawShardPolygons(ctx, asset, 'fill', gx, gy, box.fontPx * burst.scale, shards, poses, {
              alpha: 0.96,
              edgeColor: 'rgba(245, 252, 255, 0.3)',
              trailColor: hexToRgba('#8ae4ff', 0.52 * p.tuning.glow),
              glow: p.tuning.glow,
            });
          } else {
            // Stage ④b / ⑤ Seamlessly Assembled Flawless White Diamond Glyph + 45° Internal Specular Band!
            const sheenPhase = cs.isActive
              ? clamp01((sinceIgnite - 0.10) / 0.24)
              : ((timeSec * 0.16 + i * 0.17) % 1);
            const drawSheen = cs.isActive || sheenPhase < 0.28;

            if (drawSheen && asset.fillCanvas) {
              const bandU = cs.isActive ? sheenPhase : sheenPhase / 0.28;
              const masked = scratch.renderMasked(asset.fillCanvas, (sc, sz) => {
                const pos = (bandU * 2.2 - 0.6) * sz;
                const g = sc.createLinearGradient(pos - sz * 0.3, -sz * 0.2, pos + sz * 0.3, sz * 1.2);
                g.addColorStop(0, '#eef7ff');
                g.addColorStop(0.38, '#ffffff');
                g.addColorStop(0.5, chorusBoost > 0.25 ? '#9ef0ff' : pal.accentHex);
                g.addColorStop(0.62, '#ffffff');
                g.addColorStop(1, '#e8f4ff');
                sc.fillStyle = g;
                sc.fillRect(0, 0, sz, sz);
              });
              if (masked) {
                const drawSize = box.fontPx * 1.56 * burst.scale;
                ctx.save();
                ctx.translate(gx, gy);
                ctx.rotate(box.baseRot);
                drawHdrGlyphImage(ctx, asset, 'fill', 0, 0, box.fontPx * burst.scale, {
                  alpha: 0.32,
                  glowHex: cs.isActive ? '#a8eeff' : pal.accentHex,
                  glowStrength: (cs.isActive ? 1.1 : 0.38) * p.tuning.glow,
                  scratch,
                });
                ctx.drawImage(masked, -drawSize * 0.5, -drawSize * 0.5, drawSize, drawSize);
                ctx.restore();
              } else {
                drawHdrGlyphImage(ctx, asset, 'fill', gx, gy, box.fontPx * burst.scale, {
                  alpha: 1,
                  glowHex: '#a8eeff',
                  glowStrength: 0.9 * p.tuning.glow,
                  scratch,
                });
              }
            } else {
              drawHdrGlyphImage(ctx, asset, 'fill', gx, gy, box.fontPx * burst.scale, {
                alpha: 1,
                glowHex: cs.isActive ? '#a8eeff' : pal.accentHex,
                glowStrength: (cs.isActive ? 1.05 : 0.38) * p.tuning.glow,
                scratch,
              });
            }
          }

          // Diamond collision burst (0.08s..0.38s): 8-ray starburst + 10 spinning diamond flecks + chorus prism ray!
          if (sinceIgnite >= 0.08 && sinceIgnite < 0.95) {
            const bProg = clamp01((sinceIgnite - 0.08) / 0.87);
            // 10 spinning tiny diamond flecks bursting outward from seams
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            for (let f = 0; f < fleckCount; f++) {
              const fSeed = activeIdx * 83 + i * 29 + f * 7.7;
              const ang = (f / fleckCount) * Math.PI * 2 + hashSigned(fSeed) * 0.4;
              const dist = (24 + hashUnit(fSeed + 3.1) * 76) * bProg * p.tuning.intensity;
              const fx = gx + Math.cos(ang) * dist;
              const fy = gy + Math.sin(ang) * dist;
              const r = (2.4 + hashUnit(fSeed + 5.7) * 3.4) * (1 - bProg * 0.55);
              const fa = (1 - bProg) * 0.5 * p.tuning.glow;
              ctx.save();
              ctx.translate(fx, fy);
              ctx.rotate(bProg * 6.5 + f);
              ctx.fillStyle = f % 3 === 0 ? hexToRgba(pal.accentHex, fa) : `rgba(230, 250, 255, ${fa.toFixed(3)})`;
              ctx.beginPath();
              ctx.moveTo(0, -r * 1.4);
              ctx.lineTo(r * 0.85, 0);
              ctx.lineTo(0, r * 1.4);
              ctx.lineTo(-r * 0.85, 0);
              ctx.closePath();
              ctx.fill();
              ctx.restore();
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
      data-testid="stage-mode-crystal-shard-morph"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
