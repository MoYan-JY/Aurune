// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01, STROKE_PEN_LIFT } from './cinemaModeKernels';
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
  drawDiamondStarburst,
  drawHdrGlyphImage,
  drawTheaterStageL0L1L2,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
  qualityDensityFactor,
  type RecordedGlyphPose,
} from './glyphFxEngine';

/**
 * Glyph-FX 01 · 笔锋流火 (`stroke_trace_ignition`)
 * Real Zhang-Suen calligraphic stroke centerline fire writing + anti-tangent curved sparks
 * + inter-glyph airborne silk arcs + 1.26x finishing starburst + organic horiz/vert alternation.
 */
export const StrokeTraceIgnitionMode: React.FC<StageModeRendererProps> = (props) => {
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
      const dens = qualityDensityFactor(p.qualityTier) * Math.max(0.4, p.tuning.density);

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

      // Even lines: organic staggered horizontal; Odd lines: centered traditional vertical scroll!
      const useVertical = activeIdx % 2 === 1 && lyric.charStates.length <= 13;
      const basePx = Math.round(
        Math.min(rect.width * (rect.isPortrait ? 0.13 : 0.082), rect.height * (useVertical ? 0.145 : 0.21)) *
          p.tuning.fontScale
      );
      const bucket = pickGlyphSizeBucket(basePx, p.qualityTier);
      const assets = lyric.charStates.map((cs) => atlas.get(cs.char, lyric.fontCss, bucket, '700'));
      const layout = computeGlyphLineLayout(lyric.charStates, rect, {
        template: useVertical ? 'vertical_scroll' : 'organic_horiz',
        lineIndex: activeIdx,
        baseFontPx: basePx,
        scaleJitter: 0.24,
        posJitterPx: useVertical ? 11 : 15,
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

      // L0 + L1 + L2: Deep Obsidian Cinema Theater Curtain + Giant Hollow Echo + Restrained Queue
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
        ambientTintHex: chorusBoost > 0.2 ? '#7ad8ff' : pal.accentHex,
      });

      // L3: Cross-Line Glowing Stroke-Silk Comet Migration (±34% grand arcs into new glyphs!)
      if (p.showLyrics) {
        const out = morpher.getOutgoing();
        const exitAge = timeSec >= out.exitStartSec ? timeSec - out.exitStartSec : -1;
        if (out.poses.length > 0 && exitAge >= 0 && exitAge < 0.48) {
          morpher.drawCometMigrationArcs(
            ctx,
            layout.boxes,
            exitAge,
            0.48,
            w,
            h,
            chorusBoost > 0.2 ? '#8ce2ff' : pal.accentHex,
            p.tuning.glow
          );
        }
      }

      // L4 + L5: Active Line — Zhang-Suen Real Calligraphic Fire Stroke Tracing (Active Glyphs Z-Ordered LAST!)
      if (p.showLyrics && layout.boxes.length > 0) {
        const drawOrder: number[] = [];
        const activeOrder: number[] = [];
        for (let i = 0; i < layout.boxes.length; i++) {
          const cs = layout.boxes[i].state;
          if (cs.isActive || cs.onsetPulse01 > 0.08) activeOrder.push(i);
          else drawOrder.push(i);
        }
        drawOrder.push(...activeOrder);

        // Inter-glyph airborne fire-silk arc connecting previous glyph to next glyph's first stroke!
        for (let i = 1; i < layout.boxes.length; i++) {
          const prevBox = layout.boxes[i - 1];
          const curBox = layout.boxes[i];
          const prevP = prevBox.state.progress01;
          const curAge = evalCharIgniteAgeSec(curBox.state, lyric.effectiveMs);
          const linkActive =
            (prevBox.state.isActive && prevP >= 0.72) || (curAge >= 0 && curAge <= 0.14);
          if (!linkActive || !prevBox.char.trim() || !curBox.char.trim()) continue;

          const linkProg = curAge >= 0 ? clamp01(0.55 + (curAge / 0.14) * 0.45) : clamp01((prevP - 0.72) / 0.28 * 0.65);
          const linkAlpha = Math.sin(linkProg * Math.PI) * 0.92 * p.tuning.glow;
          if (linkAlpha <= 0.03) continue;

          const ctrlX = (prevBox.x + curBox.x) * 0.5;
          const ctrlY = Math.min(prevBox.y, curBox.y) - 28;
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.lineCap = 'round';
          ctx.strokeStyle = hexToRgba(chorusBoost > 0.2 ? '#ffae42' : pal.accentHex, linkAlpha * 0.78);
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.moveTo(prevBox.x, prevBox.y);
          ctx.quadraticCurveTo(ctrlX, ctrlY, curBox.x, curBox.y);
          ctx.stroke();
          ctx.strokeStyle = `rgba(255, 253, 245, ${linkAlpha.toFixed(3)})`;
          ctx.lineWidth = 1.3;
          ctx.stroke();
          ctx.restore();
        }

        const flameOuterHex = chorusBoost > 0.25 ? '#ff9f38' : pal.accentHex;
        const sparkCount = Math.max(10, Math.round((chorusBoost > 0.25 ? 26 : 16) * dens));

        for (let ord = 0; ord < drawOrder.length; ord++) {
          const i = drawOrder[ord];
          const box = layout.boxes[i];
          const cs = box.state;
          const asset = assets[i];
          if (!box.char.trim()) continue;

          const entry = evalGlyphEntryEase(lineAgeSec, i, 0.36, 'expo');
          const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
          const burst = evalThreeBeatBurst(sinceIgnite, cs.onsetPulse01, 1.26, 7);
          const breathY = !cs.isActive && !cs.isSung ? Math.sin(timeSec * 1.9 + i * 0.8) * 2.5 : 0;
          const gx = box.x;
          const gy = box.y + breathY + burst.liftY + (1 - entry) * 22;

          // Stage ② Unsung: Crisp cold-silver engraved outline + 1.04x faint positioning echo
          if (!cs.isActive && !cs.isSung && cs.progress01 <= 0.001) {
            ctx.save();
            ctx.translate(gx, gy);
            drawHdrGlyphImage(ctx, asset, 'outline', 0, 0, box.fontPx * 1.04, {
              alpha: 0.11 * entry,
              tintHex: pal.accentHex,
              scratch,
            });
            drawHdrGlyphImage(ctx, asset, 'outline', 0, 0, box.fontPx, {
              alpha: 0.31 * entry,
              tintHex: '#d8e4f4',
              scratch,
            });
            ctx.restore();
            continue;
          }

          // Stage ⑤ Sung: Pure luminous white fill + warm accent glow + subtle rising gold embers
          if (cs.isSung && !cs.isActive) {
            ctx.save();
            ctx.translate(gx, gy);
            drawHdrGlyphImage(ctx, asset, 'fill', 0, 0, box.fontPx * 1.02, {
              alpha: entry,
              glowHex: flameOuterHex,
              glowStrength: 0.42 * p.tuning.glow,
              scratch,
            });
            // 2 gentle rising gold motes from stroke tips
            ctx.globalCompositeOperation = 'lighter';
            for (let m = 0; m < 2; m++) {
              const phase = (timeSec * 0.55 + hashUnit(activeIdx * 17 + i * 5 + m * 11)) % 1;
              const mx = hashSigned(i * 13 + m * 7) * box.fontPx * 0.36;
              const my = -phase * box.fontPx * 0.65;
              const ma = Math.sin(phase * Math.PI) * 0.62 * p.tuning.glow;
              ctx.fillStyle = hexToRgba(flameOuterHex, ma);
              ctx.beginPath();
              ctx.arc(mx, my, 1.5, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
            continue;
          }

          // Stage ④ Singing (ACTIVE): Live Zhang-Suen Stroke-by-Stroke Fire Writing!
          const prog = clamp01(cs.progress01);
          const strokeData = atlas.getGlyphStrokesLazy(asset);
          const cursorLen = prog * strokeData.totalProgressLength;
          const finishBlend = clamp01((prog - 0.80) / 0.20);
          const finishPop = prog >= 0.84 ? 1 + 0.26 * Math.sin(clamp01((prog - 0.84) / 0.16) * Math.PI) : 1;
          const curScale = Math.max(burst.scale, finishPop);

          ctx.save();
          ctx.translate(gx, gy);
          ctx.scale(curScale, curScale);

          // Faint engraved guide outline underneath active stroke writing
          drawHdrGlyphImage(ctx, asset, 'outline', 0, 0, box.fontPx, {
            alpha: (1 - finishBlend * 0.85) * 0.34,
            tintHex: '#d8e4f4',
            scratch,
          });

          // Draw real Zhang-Suen calligraphic centerline strokes up to cursorLen!
          let accLen = 0;
          let tipX = 0;
          let tipY = 0;
          let tipTx = 1;
          let tipTy = 0;
          let hasTip = false;

          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';

          for (let sIdx = 0; sIdx < strokeData.strokes.length; sIdx++) {
            const seg = strokeData.strokes[sIdx];
            if (cursorLen <= accLen) break;
            const localRemain = cursorLen - accLen;
            const segFrac = clamp01(localRemain / Math.max(0.001, seg.length));
            const pts = seg.points;
            if (pts.length >= 2) {
              const drawnPts: Array<{ x: number; y: number; r: number }> = [];
              let walked = 0;
              const targetWalk = seg.length * segFrac;
              drawnPts.push({ x: pts[0].x * box.fontPx, y: pts[0].y * box.fontPx, r: pts[0].r });
              for (let k = 1; k < pts.length; k++) {
                const d = Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y);
                if (walked + d <= targetWalk) {
                  drawnPts.push({ x: pts[k].x * box.fontPx, y: pts[k].y * box.fontPx, r: pts[k].r });
                  walked += d;
                } else {
                  const sub = d > 1e-5 ? clamp01((targetWalk - walked) / d) : 0;
                  const ix = (pts[k - 1].x + (pts[k].x - pts[k - 1].x) * sub) * box.fontPx;
                  const iy = (pts[k - 1].y + (pts[k].y - pts[k - 1].y) * sub) * box.fontPx;
                  drawnPts.push({ x: ix, y: iy, r: pts[k].r });
                  break;
                }
              }

              if (drawnPts.length >= 2) {
                const lastPt = drawnPts[drawnPts.length - 1];
                const prevPt = drawnPts[drawnPts.length - 2];
                const tLen = Math.hypot(lastPt.x - prevPt.x, lastPt.y - prevPt.y) || 1;
                tipX = lastPt.x;
                tipY = lastPt.y;
                tipTx = (lastPt.x - prevPt.x) / tLen;
                tipTy = (lastPt.y - prevPt.y) / tLen;
                hasTip = true;

                const avgR = Math.max(0.055, drawnPts[Math.floor(drawnPts.length * 0.5)].r);
                const pulse = 1 + 0.08 * Math.sin(timeSec * 14 + sIdx * 2.1);

                ctx.beginPath();
                ctx.moveTo(drawnPts[0].x, drawnPts[0].y);
                for (let k = 1; k < drawnPts.length; k++) ctx.lineTo(drawnPts[k].x, drawnPts[k].y);

                // Layer 1: Razor-crisp molten flame sheath hugging exact calligraphic stroke width
                ctx.strokeStyle = hexToRgba(flameOuterHex, 0.62 * p.tuning.glow * (1 - finishBlend * 0.4));
                ctx.lineWidth = Math.max(3.2, Math.min(box.fontPx * 0.16, avgR * box.fontPx * 1.35 * pulse));
                ctx.stroke();

                // Layer 2: Incandescent pure-white core brush stroke
                ctx.strokeStyle = `rgba(255, 252, 240, ${(0.98 * (1 - finishBlend * 0.3)).toFixed(3)})`;
                ctx.lineWidth = Math.max(1.8, Math.min(box.fontPx * 0.085, avgR * box.fontPx * 0.72));
                ctx.stroke();
              }
            }
            accLen += seg.length + STROKE_PEN_LIFT;
          }

          // Live Nib Fire Core + Anti-Tangent Curved Sparks!
          if (hasTip && prog < 0.96) {
            const nibR = (16 + audio.bass * 9) * Math.min(1.4, p.tuning.glow);
            const nibGrad = ctx.createRadialGradient(tipX, tipY, 0, tipX, tipY, nibR);
            nibGrad.addColorStop(0, '#ffffff');
            nibGrad.addColorStop(0.32, 'rgba(255, 224, 138, 0.96)');
            nibGrad.addColorStop(0.7, hexToRgba(flameOuterHex, 0.48));
            nibGrad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = nibGrad;
            ctx.beginPath();
            ctx.arc(tipX, tipY, nibR, 0, Math.PI * 2);
            ctx.fill();

            // 10..16 (Chorus 24) curved sparks thrown along anti-tangent (-tipTx, -tipTy)
            for (let sp = 0; sp < sparkCount; sp++) {
              const sSeed = activeIdx * 97 + i * 31 + sp * 7.3;
              const age = (prog * 3.8 + hashUnit(sSeed)) % 1;
              const spread = hashSigned(sSeed + 2.1) * 0.65;
              const cosS = Math.cos(spread);
              const sinS = Math.sin(spread);
              const vx = (-tipTx * cosS + tipTy * sinS) * (90 + hashUnit(sSeed + 4.3) * 90);
              const vy = (-tipTx * sinS - tipTy * cosS) * (90 + hashUnit(sSeed + 4.3) * 90);
              const sx = tipX + vx * age * 0.36;
              const sy = tipY + vy * age * 0.36 + 52 * age * age;
              const tx = tipX + vx * Math.max(0, age - 0.14) * 0.36;
              const ty = tipY + vy * Math.max(0, age - 0.14) * 0.36 + 52 * Math.pow(Math.max(0, age - 0.14), 2);
              const sa = (1 - age) * 0.92 * p.tuning.glow;
              if (sa <= 0.03) continue;
              ctx.strokeStyle = sp % 3 === 0 ? '#ffffff' : hexToRgba(flameOuterHex, sa);
              ctx.lineWidth = Math.max(1.0, (1 - age) * 2.2);
              ctx.beginPath();
              ctx.moveTo(tx, ty);
              ctx.lineTo(sx, sy);
              ctx.stroke();
            }
          }
          ctx.restore();

          // Smooth lock-in of original high-res calligraphy fillCanvas at stroke completion (zero detail loss!)
          if (finishBlend > 0.02) {
            drawHdrGlyphImage(ctx, asset, 'fill', 0, 0, box.fontPx, {
              alpha: finishBlend,
              glowHex: flameOuterHex,
              glowStrength: (0.85 + burst.glowBoost * 0.5) * p.tuning.glow,
              scratch,
            });
          }

          // 8-ray 26px diamond starburst at stroke completion / onset ignition!
          const starAlpha = Math.max(burst.flash01 * 0.85, prog >= 0.82 ? Math.sin(clamp01((prog - 0.82) / 0.18) * Math.PI) : 0);
          if (starAlpha > 0.06) {
            drawDiamondStarburst(ctx, hasTip ? tipX : 0, hasTip ? tipY : 0, 28 * p.tuning.intensity, starAlpha * p.tuning.glow, flameOuterHex, 8);
          }

          ctx.restore();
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
      data-testid="stage-mode-stroke-trace-ignition"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
