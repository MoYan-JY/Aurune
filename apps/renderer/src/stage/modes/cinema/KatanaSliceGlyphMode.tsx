// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { SpringCameraRig } from '../../core/springCameraRig';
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
  evalKatanaSliceOffsets,
  evalThreeBeatBurst,
  resolveGlyphLineAgeSec,
  type GlyphLayoutTemplate,
} from './glyphFxKernels';
import {
  CrossLineGlyphMorpher,
  drawHdrGlyphImage,
  drawKatanaCrescentArc,
  drawSlicedGlyphStrip,
  drawTheaterStageL0L1L2,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
  qualityDensityFactor,
  type RecordedGlyphPose,
} from './glyphFxEngine';

/**
 * Glyph-FX 02 · 居合斩字 (`katana_slice_glyph`)
 * 8-strip diagonal sliced hollow glyphs (±34px offset) + 260px ice-white crescent katana slash
 * + 14 tangent sparks + underdamped spring impact slam + 2.8px camera micro-shake
 * + 4 sword formations + sky-splitting full-screen cleave line exit.
 */
export const KatanaSliceGlyphMode: React.FC<StageModeRendererProps> = (props) => {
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
    const camRig = new SpringCameraRig('bouncy');
    const atlas = new GlyphAtlasCache(220);
    const scratch = new GlyphInteriorMaskScratch(256);
    const morpher = new CrossLineGlyphMorpher();
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let lastTrackId = '';
    let lastLineIdx = -999;
    let lastShakeCharKey = '';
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

      // 4 Sword Formations rotating cleanly per line:
      // 0: -13° diagonal charge; 1: vertical sword column; 2: twin-wing converging; 3: split standoff
      const formation = activeIdx % 4;
      const template: GlyphLayoutTemplate =
        formation === 0
          ? 'diagonal_slash'
          : formation === 1 && lyric.charStates.length <= 12
            ? 'vertical_scroll'
            : formation === 3 && lyric.charStates.length >= 6
              ? 'split_dual'
              : 'organic_horiz';

      const basePx = Math.round(
        Math.min(rect.width * (rect.isPortrait ? 0.13 : 0.084), rect.height * (template === 'vertical_scroll' ? 0.145 : 0.21)) *
          p.tuning.fontScale
      );
      const bucket = pickGlyphSizeBucket(basePx, p.qualityTier);
      const assets = lyric.charStates.map((cs) => atlas.get(cs.char, lyric.fontCss, bucket, '800'));
      const layout = computeGlyphLineLayout(lyric.charStates, rect, {
        template,
        lineIndex: activeIdx,
        baseFontPx: basePx,
        slashAngleRad: -0.227, // -13°
        scaleJitter: 0.16,
        posJitterPx: 10,
        letterGapEm: 0.08,
        heroScale: formation === 0 ? 1.36 : 1.18,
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

      // Trigger crisp 2.8px micro-shake impulse on live katana snap impact
      let camShakeX = 0;
      let camShakeY = 0;
      if (isDeterministicSnapshot) {
        const curBox = layout.boxes.find((b) => b.state.isActive);
        if (curBox) {
          const age = evalCharIgniteAgeSec(curBox.state, lyric.effectiveMs);
          if (age >= 0 && age < 0.16) {
            const amp = 2.8 * (1 + chorusBoost * 0.6) * Math.exp(-age * 22);
            camShakeX = Math.sin(age * 95) * amp;
            camShakeY = Math.cos(age * 88) * amp * 0.7;
          }
        }
      } else {
        const curBox = layout.boxes.find((b) => b.state.onsetPulse01 > 0.72);
        const key = curBox ? `${activeIdx}:${curBox.index}` : '';
        if (key && key !== lastShakeCharKey) {
          lastShakeCharKey = key;
          const dir = (curBox!.index % 2 === 0 ? 1 : -1) * (1 + chorusBoost * 0.55);
          camRig.applyImpulse({ posVel: [dir * 120, -dir * 85, 0] }, { motion: p.motion });
        }
        camRig.setTarget({ pos: [0, 0, 0], zoom: 1, rollRad: 0 }, { motion: p.motion });
        camRig.step(dtSec, { motion: p.motion });
        camShakeX = Math.max(-4.5, Math.min(4.5, camRig.state.pos[0] * 0.18));
        camShakeY = Math.max(-4.5, Math.min(4.5, camRig.state.pos[1] * 0.18));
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
        ambientTintHex: '#84d8ff',
        echoAngleRad: -0.22,
      });

      // Apply crisp micro-shake to active theater stage
      ctx.save();
      ctx.translate(camShakeX, camShakeY);

      // L3: Sky-Splitting Full-Screen Silver Diagonal Cleave on Line Exit (440ms)!
      if (p.showLyrics) {
        const out = morpher.getOutgoing();
        const exitAge = timeSec >= out.exitStartSec ? timeSec - out.exitStartSec : -1;
        if (out.poses.length > 0 && exitAge >= 0 && exitAge < 0.44) {
          const u = clamp01(exitAge / 0.44);
          const alpha = (1 - u) * (1 - u);
          const cleaveAngle = -0.34;

          for (let k = 0; k < out.poses.length; k++) {
            const op = out.poses[k];
            const oAsset = atlas.get(op.char, lyric.fontCss, bucket, '800');
            // Upper half flies up-right; lower half drops down-left!
            const splitDist = u * u * 145;
            drawSlicedGlyphStrip(
              ctx,
              oAsset,
              'fill',
              op.x,
              op.y,
              op.fontPx,
              cleaveAngle,
              [splitDist, -splitDist],
              { alpha: alpha * 0.85, scratch }
            );
          }

          // Full-screen sky-splitting white-silver diagonal slash beam!
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          const slashAlpha = Math.sin(clamp01(u * 1.6) * Math.PI) * p.tuning.glow;
          if (slashAlpha > 0.02) {
            ctx.strokeStyle = hexToRgba('#b8ebff', slashAlpha * 0.65);
            ctx.lineWidth = 10 * (1 - u);
            ctx.beginPath();
            ctx.moveTo(0, h * 0.72);
            ctx.lineTo(w, h * 0.24);
            ctx.stroke();

            ctx.strokeStyle = `rgba(255, 255, 255, ${slashAlpha.toFixed(3)})`;
            ctx.lineWidth = 2.6 * (1 - u * 0.5);
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      // L4 + L5: Active Line — 8-Slice Katana Cut & High-Velocity Impact Slam
      if (p.showLyrics && layout.boxes.length > 0) {
        const drawOrder: number[] = [];
        const activeOrder: number[] = [];
        for (let i = 0; i < layout.boxes.length; i++) {
          const cs = layout.boxes[i].state;
          if (cs.isActive || cs.onsetPulse01 > 0.06) activeOrder.push(i);
          else drawOrder.push(i);
        }
        drawOrder.push(...activeOrder);

        // Inter-glyph pre-draw silver sightline sweeping across upcoming glyph center
        const activeFloor = Math.floor(lyric.activeCharFloat);
        if (activeFloor >= 0 && activeFloor + 1 < layout.boxes.length) {
          const curBox = layout.boxes[activeFloor];
          const nxtBox = layout.boxes[activeFloor + 1];
          if (curBox.state.progress01 >= 0.65 && nxtBox.char.trim()) {
            const aimP = clamp01((curBox.state.progress01 - 0.65) / 0.35);
            const aimA = Math.sin(aimP * Math.PI) * 0.72 * p.tuning.glow;
            const cutAng = ((activeFloor + 1) % 2 === 0 ? -28 : 28) * (Math.PI / 180);
            const halfSpan = nxtBox.fontPx * 1.15;
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.strokeStyle = `rgba(230, 246, 255, ${aimA.toFixed(3)})`;
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.moveTo(nxtBox.x - Math.cos(cutAng) * halfSpan, nxtBox.y - Math.sin(cutAng) * halfSpan);
            ctx.lineTo(nxtBox.x + Math.cos(cutAng) * halfSpan, nxtBox.y + Math.sin(cutAng) * halfSpan);
            ctx.stroke();
            ctx.restore();
          }
        }

        const sparkCount = Math.max(6, Math.round((chorusBoost > 0.25 ? 22 : 14) * dens));

        for (let ord = 0; ord < drawOrder.length; ord++) {
          const i = drawOrder[ord];
          const box = layout.boxes[i];
          const cs = box.state;
          const asset = assets[i];
          if (!box.char.trim()) continue;

          const entry = evalGlyphEntryEase(lineAgeSec, i, 0.34, 'expo');
          const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
          const burst = evalThreeBeatBurst(sinceIgnite, cs.onsetPulse01, 1.30, 6);
          const cutAngle = (i % 2 === 0 ? -28 : 28) * (Math.PI / 180);

          // Twin-wing formation 2 adds dramatic ±240px horizontal rush-in
          const wingShift = formation === 2 ? (i < layout.boxes.length * 0.5 ? -240 : 240) * (1 - entry) : 0;
          const gx = box.x + wingShift;
          const gy = box.y + burst.liftY;

          const sliceOffsets = evalKatanaSliceOffsets(8, sinceIgnite, cs.isSung, cs.isActive, entry, 34 * p.tuning.intensity);
          const isSnappedSolid = (cs.isActive || cs.isSung) && sinceIgnite >= 0.085;

          if (!cs.isActive && !cs.isSung && sinceIgnite < 0) {
            // Stage ② Unsung: 8-slice hollow fragments offset ±34px + icy-blue ±44px chill ghost!
            const chillOffsets = sliceOffsets.map((v) => v * 1.28);
            drawSlicedGlyphStrip(ctx, asset, 'outline', gx, gy, box.fontPx, cutAngle, chillOffsets, {
              alpha: 0.22 * entry,
              tintHex: '#7ad8ff',
              scratch,
            });
            drawSlicedGlyphStrip(ctx, asset, 'outline', gx, gy, box.fontPx, cutAngle, sliceOffsets, {
              alpha: 0.42 * entry,
              tintHex: '#e6f0fc',
              scratch,
            });
            continue;
          }

          if (!isSnappedSolid) {
            // 0..85ms High-velocity slamming slices colliding inward!
            drawSlicedGlyphStrip(ctx, asset, 'fill', gx, gy, box.fontPx * burst.scale, cutAngle, sliceOffsets, {
              alpha: 0.96,
              scratch,
            });
          } else {
            // Locked razor-sharp pure-white HDR solid glyph!
            ctx.save();
            ctx.translate(gx, gy);
            ctx.rotate(box.baseRot);
            drawHdrGlyphImage(ctx, asset, 'fill', 0, 0, box.fontPx * burst.scale, {
              alpha: 1,
              glowHex: cs.isActive ? '#a8ecff' : pal.accentHex,
              glowStrength: (cs.isActive ? 1.15 : 0.36) * p.tuning.glow,
              scratch,
            });
            ctx.restore();
          }

          // Glowing diagonal cut-seam weld fading over 280ms after impact
          if (sinceIgnite >= 0.05 && sinceIgnite < 0.34) {
            const seamA = (1 - (sinceIgnite - 0.05) / 0.29) * 0.88 * p.tuning.glow;
            const seamLen = box.fontPx * 0.92;
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.strokeStyle = hexToRgba(pal.accentHex, seamA * 0.72);
            ctx.lineWidth = 3.2;
            ctx.beginPath();
            ctx.moveTo(gx - Math.cos(cutAngle) * seamLen, gy - Math.sin(cutAngle) * seamLen);
            ctx.lineTo(gx + Math.cos(cutAngle) * seamLen, gy + Math.sin(cutAngle) * seamLen);
            ctx.stroke();
            ctx.strokeStyle = `rgba(255, 255, 255, ${seamA.toFixed(3)})`;
            ctx.lineWidth = 1.15;
            ctx.stroke();
            ctx.restore();
          }

          // L5: 0..170ms 260..320px Razor Crescent Katana Slash (+ Chorus X-Cross Dual Blade!)
          if (sinceIgnite >= 0 && sinceIgnite < 0.175) {
            const bladeProg = clamp01(sinceIgnite / 0.175);
            const bladeLen = Math.max(240, Math.min(340, box.fontPx * 3.4));
            drawKatanaCrescentArc(
              ctx,
              gx,
              gy,
              cutAngle,
              bladeLen,
              bladeProg,
              pal.accentHex,
              activeIdx * 67 + i * 19,
              sparkCount
            );
            if (chorusBoost > 0.2) {
              // Chorus Phase-2: Orthogonal X-Cross Twin Katana Slash!
              drawKatanaCrescentArc(
                ctx,
                gx,
                gy,
                cutAngle + Math.PI * 0.5,
                bladeLen * 0.88,
                bladeProg,
                '#7ee4ff',
                activeIdx * 97 + i * 29,
                Math.round(sparkCount * 0.7)
              );
            }
          }
        }
      }

      ctx.restore(); // end camShake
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
      data-testid="stage-mode-katana-slice-glyph"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
