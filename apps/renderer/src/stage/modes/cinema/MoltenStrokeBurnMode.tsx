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
} from './glyphFxKernels';
import {
  CrossLineGlyphMorpher,
  drawHdrGlyphImage,
  drawShockwaveRing,
  drawTheaterStageL0L1L2,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
  qualityDensityFactor,
  type RecordedGlyphPose,
} from './glyphFxEngine';

/**
 * Glyph-FX 05 · 炽焰燃字 (`molten_stroke_burn`)
 * Offscreen `source-atop` interior molten lava burning strictly INSIDE actual strokes
 * (#ffffff white-hot -> #ffd269 gold -> #ff641e lava -> #5c1206 ember) + 16 S-spiral rising sparks
 * + parabolic inter-glyph spark jump + 35° hot-wind ember disintegration on line exit!
 */
export const MoltenStrokeBurnMode: React.FC<StageModeRendererProps> = (props) => {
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
    let sparkPhase = 0;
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
      if (isDeterministicSnapshot) {
        sparkPhase = timeSec * 1.65;
      } else {
        sparkPhase += dtSec * (1.5 + chorusBoost * 0.9);
      }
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
      const assets = lyric.charStates.map((cs) => atlas.get(cs.char, lyric.fontCss, bucket, '800'));
      const layout = computeGlyphLineLayout(lyric.charStates, rect, {
        template: useVertical ? 'vertical_scroll' : 'organic_horiz',
        lineIndex: activeIdx,
        baseFontPx: basePx,
        scaleJitter: 0.22,
        posJitterPx: 12,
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
        ambientTintHex: chorusBoost > 0.25 ? '#9ce0ff' : '#ff6824',
      });

      // Subtle restrained molten ember horizon breath line at bottom of safe rect
      if (!p.transparentBg) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const lineG = ctx.createLinearGradient(rect.left, 0, rect.right, 0);
        lineG.addColorStop(0, 'rgba(255, 92, 30, 0)');
        lineG.addColorStop(0.5, hexToRgba(chorusBoost > 0.25 ? '#98e2ff' : '#ff5e1e', (0.28 + audio.bass * 0.22) * p.tuning.glow));
        lineG.addColorStop(1, 'rgba(255, 92, 30, 0)');
        ctx.fillStyle = lineG;
        ctx.fillRect(rect.left, rect.bottom + 8, rect.width, 1.5);
        ctx.restore();
      }

      // L3: 35° Diagonal Hot Wind disintegrating outgoing line into soaring blazing embers!
      if (p.showLyrics) {
        const out = morpher.getOutgoing();
        const exitAge = timeSec >= out.exitStartSec ? timeSec - out.exitStartSec : -1;
        if (out.poses.length > 0 && exitAge >= 0 && exitAge < 0.56) {
          const u = clamp01(exitAge / 0.56);
          const windAng = -35 * (Math.PI / 180);
          const wx = Math.cos(windAng);
          const wy = Math.sin(windAng);

          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          const embersPerChar = Math.max(6, Math.round(14 * dens));
          for (let k = 0; k < out.poses.length; k++) {
            const op = out.poses[k];
            const charU = clamp01((u - k * 0.025) / 0.78);
            if (charU <= 0) continue;
            const oAsset = atlas.get(op.char, lyric.fontCss, bucket, '800');
            if (charU < 0.35) {
              drawHdrGlyphImage(ctx, oAsset, 'fill', op.x + wx * charU * 30, op.y + wy * charU * 30, op.fontPx, {
                alpha: (1 - charU / 0.35) * 0.72,
                tintHex: '#ff7e30',
                scratch,
              });
            }
            for (let e = 0; e < embersPerChar; e++) {
              const eSeed = activeIdx * 61 + k * 23 + e * 7.1;
              const spd = 160 + hashUnit(eSeed) * 260;
              const spread = hashSigned(eSeed + 3.7) * 32;
              const px = op.x + hashSigned(eSeed + 1.1) * op.fontPx * 0.4 + wx * spd * charU + spread * charU;
              const py = op.y + hashSigned(eSeed + 2.3) * op.fontPx * 0.4 + wy * spd * charU;
              const tail = 14 + hashUnit(eSeed + 5.3) * 18;
              const ea = (1 - charU) * 0.92 * p.tuning.glow;
              ctx.strokeStyle = e % 3 === 0 ? `rgba(255, 245, 200, ${ea.toFixed(3)})` : hexToRgba('#ff661c', ea);
              ctx.lineWidth = 1.6;
              ctx.beginPath();
              ctx.moveTo(px, py);
              ctx.lineTo(px - wx * tail, py - wy * tail);
              ctx.stroke();
            }
          }
          ctx.restore();
        }
      }

      // L4 + L5: Active Line — True `source-atop` Interior Molten Lava Stroke Burn!
      if (p.showLyrics && layout.boxes.length > 0) {
        const drawOrder: number[] = [];
        const activeOrder: number[] = [];
        for (let i = 0; i < layout.boxes.length; i++) {
          const cs = layout.boxes[i].state;
          if (cs.isActive || cs.onsetPulse01 > 0.06) activeOrder.push(i);
          else drawOrder.push(i);
        }
        drawOrder.push(...activeOrder);

        // Inter-glyph parabolic crimson-gold spark seed leaping from previous glyph to next!
        const activeFloor = Math.floor(lyric.activeCharFloat);
        if (activeFloor >= 0 && activeFloor + 1 < layout.boxes.length) {
          const curB = layout.boxes[activeFloor];
          const nxtB = layout.boxes[activeFloor + 1];
          if (curB.state.progress01 >= 0.62 && nxtB.char.trim()) {
            const jumpT = clamp01((curB.state.progress01 - 0.62) / 0.38);
            const sx = curB.x + (nxtB.x - curB.x) * jumpT;
            const sy = curB.y + (nxtB.y - curB.y) * jumpT - Math.sin(jumpT * Math.PI) * 34;
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            const sg = ctx.createRadialGradient(sx, sy, 0, sx, sy, 14);
            sg.addColorStop(0, '#ffffff');
            sg.addColorStop(0.45, '#ffd068');
            sg.addColorStop(1, 'rgba(255, 84, 24, 0)');
            ctx.fillStyle = sg;
            ctx.beginPath();
            ctx.arc(sx, sy, 14, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }

        const sparkCount = Math.max(8, Math.round((chorusBoost > 0.25 ? 28 : 16) * dens));

        for (let ord = 0; ord < drawOrder.length; ord++) {
          const i = drawOrder[ord];
          const box = layout.boxes[i];
          const cs = box.state;
          const asset = assets[i];
          if (!box.char.trim()) continue;

          const entry = evalGlyphEntryEase(lineAgeSec, i, 0.38, 'expo');
          const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
          const burst = evalThreeBeatBurst(sinceIgnite, cs.onsetPulse01, 1.26, 7);

          // Meteor glide-in from upper-left on line enter
          const enterShiftX = -48 * (1 - entry);
          const enterShiftY = -56 * (1 - entry);
          const gx = box.x + enterShiftX;
          const gy = box.y + enterShiftY + burst.liftY;

          // Stage ② Unsung: Cold dark-iron crimson double-line engraving + subtle core ember breath
          if (!cs.isActive && !cs.isSung && sinceIgnite < 0) {
            drawHdrGlyphImage(ctx, asset, 'outline', gx, gy, box.fontPx, {
              alpha: 0.34 * entry,
              tintHex: '#9a7060',
              scratch,
            });
            const emberBreath = (0.18 + 0.14 * Math.sin(timeSec * 2.4 + i)) * entry;
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            const eg = ctx.createRadialGradient(gx, gy, 0, gx, gy, box.fontPx * 0.32);
            eg.addColorStop(0, `rgba(255, 92, 32, ${emberBreath.toFixed(3)})`);
            eg.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = eg;
            ctx.beginPath();
            ctx.arc(gx, gy, box.fontPx * 0.32, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
            continue;
          }

          // Stage ④ & ⑤: `GlyphInteriorMaskScratch` `source-atop` Interior Molten Burn!
          const burnProg = cs.isSung && !cs.isActive ? 1.0 : clamp01(Math.max(sinceIgnite / 0.21, cs.progress01 * 1.15));
          const drawSize = box.fontPx * 1.56 * burst.scale;

          const moltenCanvas = scratch.renderMasked(asset.fillCanvas, (sc, sz) => {
            const cxM = sz * 0.5 + Math.sin(timeSec * 3.2 + i) * sz * 0.04;
            const cyM = sz * 0.5 + Math.cos(timeSec * 2.7 + i) * sz * 0.04;
            const burnR = Math.max(4, sz * 0.68 * (0.15 + burnProg * 1.2));
            const grad = sc.createRadialGradient(cxM, cyM, 2, cxM, cyM, burnR);
            if (cs.isSung && !cs.isActive) {
              // Stage ⑤ Luxury forged white-hot core + liquid gold rim
              grad.addColorStop(0, '#fffef8');
              grad.addColorStop(0.55, '#fff5dc');
              grad.addColorStop(0.85, chorusBoost > 0.25 ? '#b4ecff' : '#ffd26a');
              grad.addColorStop(1, chorusBoost > 0.25 ? '#72c8ff' : '#f29f38');
            } else if (chorusBoost > 0.25) {
              // Chorus Phase-2: Supernova White-Hot -> Blazing Gold -> Molten Magma Crimson!
              grad.addColorStop(0, '#ffffff');
              grad.addColorStop(0.28, '#fff1b8');
              grad.addColorStop(0.58, '#ffb238');
              grad.addColorStop(0.86, '#ff4d12');
              grad.addColorStop(1, '#4a0b04');
            } else {
              // Standard molten lava 4-stop interior gradient
              grad.addColorStop(0, '#ffffff');
              grad.addColorStop(0.30, '#ffd269');
              grad.addColorStop(0.64, '#ff641e');
              grad.addColorStop(0.92, '#5c1206');
              grad.addColorStop(1, '#260704');
            }
            sc.fillStyle = grad;
            sc.fillRect(0, 0, sz, sz);
          });

          // Additive exterior heat glow behind glyph (ZERO shadowBlur!)
          drawHdrGlyphImage(ctx, asset, 'fill', gx, gy, box.fontPx * burst.scale, {
            alpha: 0.24,
            glowHex: '#ff7b24',
            glowStrength: (cs.isActive ? 1.25 : 0.44) * p.tuning.glow,
            scratch: undefined,
          });

          if (moltenCanvas) {
            ctx.save();
            ctx.globalAlpha = entry;
            ctx.drawImage(moltenCanvas, gx - drawSize * 0.5, gy - drawSize * 0.5, drawSize, drawSize);
            ctx.restore();
          } else {
            drawHdrGlyphImage(ctx, asset, 'fill', gx, gy, box.fontPx * burst.scale, {
              alpha: entry,
              tintHex: cs.isActive ? '#ffd269' : '#fff6e4',
            });
          }

          // Heat-wave 64px expansion ring on onset!
          if (sinceIgnite >= 0 && sinceIgnite < 0.24) {
            const ringU = sinceIgnite / 0.24;
            drawShockwaveRing(
              ctx,
              gx,
              gy,
              14 + ringU * 64 * p.tuning.intensity,
              (1 - ringU) * 0.78 * p.tuning.glow,
              '#ff9632',
              1.8
            );
          }

          // 14..18 (Chorus 28) S-Spiral Rising Embers emitted from real `contourPoints`!
          if (cs.isActive && asset.pointCount > 0) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            for (let sp = 0; sp < sparkCount; sp++) {
              const sSeed = activeIdx * 101 + i * 37 + sp * 9.3;
              const age = (sparkPhase + hashUnit(sSeed)) % 1;
              const ptIdx = Math.floor(hashUnit(sSeed + 1.9) * asset.pointCount);
              const bx = gx + asset.contourPoints[ptIdx * 3] * drawSize;
              const by = gy + asset.contourPoints[ptIdx * 3 + 1] * drawSize;
              const rise = age * (68 + hashUnit(sSeed + 4.1) * 82) * p.tuning.intensity;
              const sway = Math.sin(age * 9.5 + sSeed) * (8 + age * 14);
              const px = bx + sway;
              const py = by - rise;
              const sa = Math.sin(age * Math.PI) * 0.96 * p.tuning.glow;
              if (sa <= 0.03) continue;
              const emberCol =
                sp % 4 === 0
                  ? `rgba(255, 248, 214, ${sa.toFixed(3)})`
                  : hexToRgba(sp % 2 === 0 ? '#ffd269' : '#ff5e18', sa);
              ctx.strokeStyle = emberCol;
              ctx.lineWidth = Math.max(1.2, (1 - age * 0.5) * 2.5);
              ctx.lineCap = 'round';
              ctx.beginPath();
              ctx.moveTo(px, py);
              ctx.lineTo(px - Math.cos(age * 9.5 + sSeed) * 3.5, py + 7.5);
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
      data-testid="stage-mode-molten-stroke-burn"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
