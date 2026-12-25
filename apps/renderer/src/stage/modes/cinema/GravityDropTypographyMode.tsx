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
  hashSigned,
  hashUnit,
} from './glyphFxKernels';
import {
  CrossLineGlyphMorpher,
  drawGlyphAfterimageStack,
  drawHdrGlyphImage,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
  type RecordedGlyphPose,
} from './glyphFxEngine';
import { SceneAtmosphere } from './sceneAtmosphere';
import {
  classifySyllableWeight,
  evalGravityDropGlyphPose,
  quinticEaseOut,
  resolveLineChoreography,
} from './v29UnleashedKernels';
import {
  drawSustainedSyllableHalo,
  drawUnleashedInterludeShowcase,
} from './v29UnleashedEngine';

const DROP_TRAIL_PALETTE = ['#58e8ff', '#ffd668', '#ff7b3b', '#ffffff', '#ffffff'] as const;

/**
 * v2.9 Kinetic Unleashed 05 · 重锤诗塔 (`gravity_drop_typography`)
 * 5 glowing architectural load-bearing baselines (-7° / +7° / 0° / stepped twin / V-canyon) +
 * deterministic 2D rigid-body gravity drop (g=4200, 2 bounces) + squash-stretch + real neighbor impact tilt (±11°)
 * + impact dust-light arc + 14 impact sparks + vertical downward camera quake + 3 physics exit styles!
 */
export const GravityDropTypographyMode: React.FC<StageModeRendererProps> = (props) => {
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
    const atmosphere = new SceneAtmosphere('strata');
    const atlas = new GlyphAtlasCache(220);
    const scratch = new GlyphInteriorMaskScratch(256);
    const morpher = new CrossLineGlyphMorpher();
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let lastTrackId = '';
    let lastLineIdx = -999;
    let lastPoses: RecordedGlyphPose[] = [];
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
      const isDeterministic = p.surface === 'video_export' || overrideTimeSec !== undefined;
      const chorusBoost = audio.chorusEnergy > 0.55 ? (audio.chorusEnergy - 0.55) / 0.45 : 0;

      const activeIdx = Math.max(0, lyric.activeIdx);
      if (lyric.trackId !== lastTrackId || isDeterministic) {
        if (lyric.trackId !== lastTrackId) lastTrackId = lyric.trackId;
        if (isDeterministic) {
          morpher.clear();
          lastPoses = [];
          lastLineIdx = activeIdx;
        } else {
          lastLineIdx = -999;
          morpher.clear();
          lastPoses = [];
        }
      }
      if (!isDeterministic && activeIdx !== lastLineIdx) {
        if (lastLineIdx !== -999 && lastPoses.length > 0) {
          morpher.captureOutgoing(lastPoses, timeSec);
        }
        lastLineIdx = activeIdx;
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      atmosphere.paint(ctx, {
        w,
        h,
        timeSec,
        effectiveMs: lyric.effectiveMs,
        accentHex: pal.accentHex,
        lineIndex: lyric.activeIdx,
        states: p.showLyrics ? lyric.charStates : [],
        transparentBg: p.transparentBg,
        bass: audio.bass,
        glow: p.tuning.glow,
        motion: p.motion,
      });

      if (!p.showLyrics || !lyric.activeLine || lyric.charStates.length === 0) {
        drawUnleashedInterludeShowcase(ctx, w, h, lyric.trackTitle, lyric.trackArtist, timeSec, pal.accentHex, lyric.fontCss, 'gravity');
        ctx.restore();
        if (overrideTimeSec === undefined && p.surface !== 'video_export') {
          rafId = requestAnimationFrame(renderFrame);
        }
        return;
      }

      const choreo = resolveLineChoreography(activeIdx, lyric.activeText, lyric.charStates.length, lyric.isChorus);
      // 5 architectural baseline shapes!
      const baseVariant = choreo.layoutVariant; // 0: -7°, 1: +7°, 2: 0° flat, 3: stepped twin, 4: V-canyon
      const floorCenterY = rect.top + rect.height * 0.66;
      const basePx = Math.round(
        Math.min(rect.width * (rect.isPortrait ? 0.14 : 0.086), rect.height * 0.22) *
          p.tuning.fontScale *
          (choreo.isShortHeroLine ? 1.24 : 1.0)
      );
      const bucket = pickGlyphSizeBucket(basePx, p.qualityTier);
      const assets = lyric.charStates.map((cs) => atlas.get(cs.char, lyric.fontCss, bucket, '900'));

      const layout = computeGlyphLineLayout(lyric.charStates, rect, {
        template: 'organic_horiz',
        lineIndex: activeIdx,
        baseFontPx: basePx,
        scaleJitter: 0.14,
        posJitterPx: 0,
        letterGapEm: 0.12,
        heroScale: 1.68,
        advanceRatios: assets.map((a) => a.advanceRatio),
      });

      // Compute exact floor Y along the active architectural baseline for any x (supporting 2-tier stacked tower on long wrapped lines!)
      const maxBoxY = layout.boxes.reduce((acc, b) => Math.max(acc, b.y), -Infinity);
      const minBoxY = layout.boxes.reduce((acc, b) => Math.min(acc, b.y), Infinity);
      const hasMultiRows = maxBoxY - minBoxY > Math.max(18, basePx * 0.55);
      const evalFloorY = (x: number): number => {
        const normX = (x - rect.cx) / Math.max(1, rect.width * 0.5);
        if (baseVariant === 0) return floorCenterY + normX * rect.height * -0.11;
        if (baseVariant === 1) return floorCenterY + normX * rect.height * 0.11;
        if (baseVariant === 3) return floorCenterY + (normX < 0 ? -24 : 24);
        if (baseVariant === 4) return floorCenterY + Math.abs(normX) * rect.height * -0.14 + 24;
        return floorCenterY;
      };
      const evalCharDeckY = (box: (typeof layout.boxes)[number]): number => {
        const baseFloor = evalFloorY(box.x);
        if (!hasMultiRows) return baseFloor;
        // Upper wrapped rows stack cleanly as an upper poetry-tower tier above the lower beam!
        return baseFloor + (box.y - maxBoxY);
      };

      // Pre-evaluate first pass of gravity drop poses to gather total vertical camera quake & neighbor impacts!
      const rawImpacts = new Array<number>(layout.boxes.length).fill(0);
      let totalQuakeY = 0;
      for (let i = 0; i < layout.boxes.length; i++) {
        const box = layout.boxes[i];
        const cs = box.state;
        const since = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
        const wgt = classifySyllableWeight(Math.max(40, cs.endMs - cs.startMs));
        const probe = evalGravityDropGlyphPose(since, i, box.isHero, evalFloorY(box.x), wgt.tier, 0);
        rawImpacts[i] = probe.impactBurst01;
        totalQuakeY += probe.camQuakeY;
      }
      totalQuakeY = reducedMotion ? 0 : Math.max(-10, Math.min(12, totalQuakeY * p.tuning.intensity));

      // Apply downward slam camera quake!
      ctx.save();
      ctx.translate(0, totalQuakeY);

      // Outgoing line 3-mode physics dismissal (0: baseline collapse fall / 1: anti-gravity float / 2: slope slide)
      const out = morpher.getOutgoing();
      const exitAge = timeSec >= out.exitStartSec ? timeSec - out.exitStartSec : -1;
      if (out.poses.length > 0 && exitAge >= 0 && exitAge < 0.48) {
        const u = clamp01(exitAge / 0.48);
        const dismissKind = activeIdx % 3;
        for (let i = 0; i < out.poses.length; i++) {
          const op = out.poses[i];
          if (!op.char.trim()) continue;
          const oAsset = atlas.get(op.char, lyric.fontCss, pickGlyphSizeBucket(op.fontPx, p.qualityTier), '800');
          let ox = op.x;
          let oy = op.y;
          let rot = op.rot;
          if (dismissKind === 0) {
            oy += u * u * 380;
            rot += hashSigned(i * 19) * u * 0.9;
          } else if (dismissKind === 1) {
            oy -= quinticEaseOut(u) * 260;
            ox += hashSigned(i * 13) * u * 90;
          } else {
            ox += choreo.entrySide * u * u * 420;
            oy += u * u * 110;
          }
          ctx.save();
          ctx.translate(ox, oy);
          ctx.rotate(rot);
          drawHdrGlyphImage(ctx, oAsset, 'outline', 0, 0, op.fontPx, {
            alpha: (1 - u) * 0.48,
            tintHex: pal.accentHex,
            scratch,
          });
          ctx.restore();
        }
      }

      // Draw glowing load-bearing architectural baseline beam!
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const xStart = rect.left;
      const xEnd = rect.right;
      ctx.beginPath();
      const beamSteps = 24;
      for (let s = 0; s <= beamSteps; s++) {
        const bx = xStart + (s / beamSteps) * (xEnd - xStart);
        const by = evalFloorY(bx);
        if (s === 0) ctx.moveTo(bx, by);
        else ctx.lineTo(bx, by);
      }
      ctx.strokeStyle = hexToRgba(pal.accentHex, 0.52 + chorusBoost * 0.25);
      ctx.lineWidth = 4.5;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 253, 245, 0.88)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();

      // Record resting floor poses for outgoing transition
      lastPoses = layout.boxes.map((b) => ({
        char: b.char,
        x: b.x,
        y: evalCharDeckY(b) - b.fontPx * 0.46,
        fontPx: b.fontPx,
        rot: 0,
      }));

      // Render glyphs (active Z-ordered LAST!)
      const drawOrder: number[] = [];
      const activeOrder: number[] = [];
      for (let i = 0; i < layout.boxes.length; i++) {
        if (layout.boxes[i].state.isActive || layout.boxes[i].state.onsetPulse01 > 0.08) activeOrder.push(i);
        else drawOrder.push(i);
      }
      drawOrder.push(...activeOrder);

      const sparkCount = Math.max(6, Math.round(14 * p.tuning.density));

      for (let ord = 0; ord < drawOrder.length; ord++) {
        const i = drawOrder[ord];
        const box = layout.boxes[i];
        const cs = box.state;
        const asset = assets[i];
        if (!box.char.trim()) continue;
        atmosphere.mark(ctx, i, box.x, evalCharDeckY(box) - box.fontPx * 0.46, box.fontPx);

        const since = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
        const weight = classifySyllableWeight(Math.max(40, cs.endMs - cs.startMs));
        const neighborImpact = Math.max(
          i > 0 ? rawImpacts[i - 1] : 0,
          i < layout.boxes.length - 1 ? rawImpacts[i + 1] : 0
        );
        const floorY = evalCharDeckY(box);
        const drop = evalGravityDropGlyphPose(since, i, box.isHero, floorY, weight.tier, neighborImpact);
        const restY = floorY - box.fontPx * 0.46;
        const gx = box.x;
        const gy = Math.max(rect.top + box.fontPx * 0.52, restY + drop.offsetY);

        // Unsung: Hovering faintly in the sky above the baseline waiting to drop!
        if (!cs.isActive && !cs.isSung && since < 0) {
          ctx.save();
          ctx.translate(gx, gy);
          ctx.rotate(drop.tiltRad);
          // Faint vertical plumb drop guide line
          ctx.strokeStyle = hexToRgba('#a8d2f4', 0.14);
          ctx.lineWidth = 0.9;
          ctx.setLineDash([4, 6]);
          ctx.beginPath();
          ctx.moveTo(0, box.fontPx * 0.45);
          ctx.lineTo(0, Math.max(10, floorY - gy));
          ctx.stroke();
          ctx.setLineDash([]);
          drawHdrGlyphImage(ctx, asset, 'outline', 0, 0, box.fontPx, {
            alpha: 0.34,
            tintHex: '#d4e6fa',
            scratch,
          });
          ctx.restore();
          continue;
        }

        // 5-layer vertical motion trail during gravity slam free-fall!
        if (drop.fallTrail01 > 0.05 && !reducedMotion) {
          drawGlyphAfterimageStack(
            ctx,
            asset,
            box.fontPx,
            Math.min(5, weight.trailCount),
            (frac) => ({
              x: gx,
              y: gy - frac * 54 * drop.fallTrail01,
              scaleX: drop.scaleX,
              scaleY: drop.scaleY,
              rotRad: 0,
            }),
            DROP_TRAIL_PALETTE,
            drop.fallTrail01 * 0.78 * p.tuning.glow,
            scratch
          );
        }

        // Impact arc dust-light wave + 14 golden-white floor sparks!
        if (drop.impactBurst01 > 0.04) {
          const u = 1 - drop.impactBurst01;
          const arcR = (26 + quinticEaseOut(u) * (box.isHero ? 120 : 72)) * p.tuning.intensity;
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = hexToRgba(pal.accentHex, drop.impactBurst01 * 0.82 * p.tuning.glow);
          ctx.lineWidth = 2.4 * drop.impactBurst01;
          ctx.beginPath();
          ctx.arc(gx, floorY, arcR, Math.PI * 1.05, Math.PI * 1.95);
          ctx.stroke();

          for (let sp = 0; sp < sparkCount; sp++) {
            const sSeed = activeIdx * 71 + i * 29 + sp * 11.3;
            const ang = -Math.PI * (0.12 + hashUnit(sSeed) * 0.76);
            const spd = (55 + hashUnit(sSeed + 3.1) * 115) * (box.isHero ? 1.35 : 1.0);
            const sx = gx + Math.cos(ang) * spd * u;
            const sy = floorY + Math.sin(ang) * spd * u + 120 * u * u;
            ctx.fillStyle = sp % 2 === 0 ? `rgba(255, 253, 240, ${(drop.impactBurst01 * 0.92).toFixed(3)})` : hexToRgba(pal.accentHex, drop.impactBurst01 * 0.9);
            ctx.beginPath();
            ctx.arc(sx, sy, 2.2 * drop.impactBurst01 + 0.6, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        if (weight.tier === 'sustained' && since > 0.16 && (cs.isActive || since < 1.1)) {
          drawSustainedSyllableHalo(ctx, gx, gy, box.fontPx * 0.60, since - 0.16, pal.accentHex, p.tuning.glow);
        }

        ctx.save();
        ctx.translate(gx, gy);
        ctx.rotate(drop.tiltRad);
        ctx.scale(drop.scaleX, drop.scaleY);
        drawHdrGlyphImage(ctx, asset, 'fill', 0, 0, box.fontPx, {
          alpha: 1,
          glowHex: cs.isActive ? pal.accentHex : '#dceaff',
          glowStrength: (cs.isActive ? 0.92 : 0.36) * p.tuning.glow,
          scratch,
        });
        ctx.restore();
      }

      ctx.restore(); // end quake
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
      data-testid="stage-mode-gravity-drop-typography"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
