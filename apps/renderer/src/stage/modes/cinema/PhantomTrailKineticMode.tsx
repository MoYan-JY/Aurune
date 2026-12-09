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
  evalPhantomJellyPose,
  resolveGlyphLineAgeSec,
} from './glyphFxKernels';
import {
  drawGlyphAfterimageStack,
  drawHdrGlyphImage,
  drawTheaterStageL0L1L2,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
} from './glyphFxEngine';

const PHANTOM_TRAIL_PALETTE = ['#48d1ff', '#7c8dff', '#a875ff', '#ff94b8', '#ffd166', '#ffffff'] as const;

/**
 * Glyph-FX 07 · 幻影疾字 (`phantom_trail_kinetic`)
 * Cinema Kinetic Typography PV masterpiece:
 * smart 1.85x..2.35x hero-word hierarchy + jelly squash-stretch leap (-28px)
 * + 6-layer (Chorus 7-layer) Cyan->Violet->Gold->White motion afterimages
 * + 8° slanted high-contrast inverted hero stamp + 6 PV storyboard templates + SpringCameraRig whip-pan!
 */
export const PhantomTrailKineticMode: React.FC<StageModeRendererProps> = (props) => {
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
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let lastTrackId = '';
    let lastLineIdx = -999;
    let lineEnterSec = 0;
    let outgoingText = '';
    let outgoingExitSec = -999;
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
        outgoingText = '';
        outgoingExitSec = -999;
      }
      if (activeIdx !== lastLineIdx) {
        const isFirstMount = lastLineIdx === -999;
        if (!isFirstMount && lyric.prevText) {
          outgoingText = lyric.prevText;
          outgoingExitSec = timeSec;
          // Whip-pan impulse on line change!
          const whipDir = activeIdx % 2 === 0 ? 1 : -1;
          camRig.applyImpulse(
            { posVel: [whipDir * 240, -60, 0], zoomVel: 0.65, rollVel: whipDir * 0.35 },
            { motion: p.motion }
          );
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

      // 6 Director PV Storyboard Templates
      const pvVariant = activeIdx % 6;
      const targetRollRad = pvVariant === 2 ? (activeIdx % 2 === 0 ? -0.14 : 0.14) : pvVariant === 5 ? 0.04 : 0;
      const targetZoom = pvVariant === 2 ? 1.1 : pvVariant === 5 ? 1.06 : 1.0;

      let camX = 0;
      let camY = 0;
      let camZoom = targetZoom;
      let camRoll = targetRollRad;
      if (!isDeterministicSnapshot) {
        camRig.setTarget(
          { pos: [0, 0, 0], zoom: targetZoom, rollRad: targetRollRad, mode: 'bouncy' },
          { motion: p.motion, maxDutchRollDeg: 11 }
        );
        camRig.step(dtSec, { motion: p.motion, maxDutchRollDeg: 11 });
        camX = Math.max(-42, Math.min(42, camRig.state.pos[0] * 0.25));
        camY = Math.max(-24, Math.min(24, camRig.state.pos[1] * 0.25));
        camZoom = Math.max(0.92, Math.min(1.16, camRig.state.zoom));
        camRoll = camRig.state.rollRad;
      } else {
        const settle = Math.exp(-lineAgeSec * 9);
        camRoll = targetRollRad * (1 - settle * 0.4);
        camZoom = 1 + (targetZoom - 1) + settle * 0.08;
      }

      const basePx = Math.round(
        Math.min(rect.width * (rect.isPortrait ? 0.115 : 0.072), rect.height * 0.19) * p.tuning.fontScale
      );
      const bucket = pickGlyphSizeBucket(basePx * 1.85, p.qualityTier);
      const assets = lyric.charStates.map((cs) => atlas.get(cs.char, lyric.fontCss, bucket, '900'));
      const layout = computeGlyphLineLayout(lyric.charStates, rect, {
        template: 'pv_template',
        variant: pvVariant,
        lineIndex: activeIdx,
        baseFontPx: basePx,
        heroScale: rect.isPortrait ? 1.85 : 2.15,
        letterGapEm: 0.08,
        advanceRatios: assets.map((a) => a.advanceRatio),
      });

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
        ambientTintHex: pal.accentHex,
        echoAngleRad: -0.09,
      });

      // Apply SpringCameraRig director whip-pan & Dutch roll around safe center
      ctx.save();
      ctx.translate(rect.cx + camX, rect.cy + camY);
      ctx.rotate(camRoll);
      ctx.scale(camZoom, camZoom);
      ctx.translate(-rect.cx, -rect.cy);

      // L3: High-speed directional whip-exit of outgoing line with 3 colored streak ghosts
      if (p.showLyrics && outgoingText) {
        const exitAge = timeSec >= outgoingExitSec ? timeSec - outgoingExitSec : -1;
        if (exitAge >= 0 && exitAge < 0.36) {
          const u = clamp01(exitAge / 0.36);
          const dir = activeIdx % 2 === 0 ? -1 : 1;
          const shift = dir * u * u * w * 0.42;
          const alpha = (1 - u) * (1 - u);
          ctx.save();
          ctx.font = `900 ${Math.round(basePx * 1.1)}px ${lyric.fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.globalCompositeOperation = 'lighter';
          for (let g = 2; g >= 1; g--) {
            ctx.fillStyle = hexToRgba(PHANTOM_TRAIL_PALETTE[g], alpha * 0.28);
            ctx.fillText(outgoingText, rect.cx + shift - dir * g * 24, rect.cy, rect.width * 0.88);
          }
          ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.72).toFixed(3)})`;
          ctx.fillText(outgoingText, rect.cx + shift, rect.cy, rect.width * 0.88);
          ctx.restore();
        } else if (exitAge >= 0.36) {
          outgoingText = '';
        }
      }

      // L4 + L5: Active Line — 6-Layer Colored Afterimage Trails + Jelly Squash-Stretch + Slanted Hero Stamp!
      if (p.showLyrics && layout.boxes.length > 0) {
        const baseTrailLayers = p.qualityTier === 'eco' ? 4 : p.qualityTier === 'balanced' ? 5 : 6;
        const trailLayers = chorusBoost > 0.25 ? Math.min(7, baseTrailLayers + 1) : baseTrailLayers;

        // Kinetic baseline momentum runner bar shooting forward under sung words
        const clampedF = Math.min(layout.boxes.length - 1, Math.max(0, lyric.activeCharFloat));
        const headBox = layout.boxes[Math.floor(clampedF)];
        const firstBox = layout.boxes[0];
        if (headBox && firstBox) {
          const barY = Math.min(rect.bottom - 18, Math.max(headBox.y, firstBox.y) + headBox.fontPx * 0.62);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          const barGrad = ctx.createLinearGradient(firstBox.x - 20, barY, headBox.x + 20, barY);
          barGrad.addColorStop(0, hexToRgba('#48d1ff', 0.25));
          barGrad.addColorStop(0.55, hexToRgba('#a875ff', 0.62 * p.tuning.glow));
          barGrad.addColorStop(1, '#ffffff');
          ctx.fillStyle = barGrad;
          ctx.fillRect(
            Math.min(firstBox.x, headBox.x) - 12,
            barY,
            Math.max(24, Math.abs(headBox.x - firstBox.x) + 24),
            2.4
          );
          ctx.restore();
        }

        const drawOrder: number[] = [];
        const activeOrder: number[] = [];
        for (let i = 0; i < layout.boxes.length; i++) {
          const cs = layout.boxes[i].state;
          if (cs.isActive || cs.onsetPulse01 > 0.06) activeOrder.push(i);
          else drawOrder.push(i);
        }
        drawOrder.push(...activeOrder);

        // Pass 1 (Underlay): Draw ALL Hero Inverted Slanted Stamp Plates FIRST so adjacent Latin/CJK hero letters
        // merge into one seamless neon kinetic ribbon and NEVER occlude neighboring letters!
        for (let ord = 0; ord < drawOrder.length; ord++) {
          const i = drawOrder[ord];
          const box = layout.boxes[i];
          const cs = box.state;
          if (!box.char.trim() || !box.isHero) continue;
          const entry = evalGlyphEntryEase(lineAgeSec, i, 0.32, 'back');
          const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
          if (!cs.isActive && !cs.isSung && sinceIgnite < 0) continue;
          const tiltSign = i % 2 === 0 ? -1 : 1;
          const jelly = evalPhantomJellyPose(sinceIgnite, cs.isSung, cs.isActive, box.isHero, tiltSign);
          if (jelly.stampWipe01 <= 0.05 || (!cs.isActive && chorusBoost <= 0.15)) continue;
          let enterDx = 0;
          let enterDy = 0;
          if (pvVariant === 0) enterDx = -220 * (1 - entry);
          else if (pvVariant === 3) enterDx = (i < layout.boxes.length * 0.5 ? -160 : 160) * (1 - entry);
          else enterDy = -110 * (1 - entry);
          const gx = box.x + enterDx;
          const gy = box.y + enterDy + jelly.offsetY;
          const cardW = Math.max(box.advancePx * 1.24, box.fontPx * 0.44);
          const cardH = box.fontPx * 1.08;
          const wipeW = cardW * jelly.stampWipe01;
          ctx.save();
          ctx.translate(gx, gy);
          ctx.rotate(box.baseRot + jelly.rotRad);
          ctx.scale(jelly.scaleX, jelly.scaleY);
          ctx.transform(1, 0, -0.14, 1, 0, 0);
          ctx.fillStyle = cs.isActive ? '#ffffff' : pal.accentHex;
          ctx.globalAlpha = 0.96 * clamp01(entry);
          ctx.fillRect(-cardW * 0.5, -cardH * 0.5, wipeW, cardH);
          ctx.restore();
        }

        // Pass 2 (Foreground): Draw all glyphs & trails cleanly ON TOP of hero stamp underlay!
        for (let ord = 0; ord < drawOrder.length; ord++) {
          const i = drawOrder[ord];
          const box = layout.boxes[i];
          const cs = box.state;
          const asset = assets[i];
          if (!box.char.trim()) continue;

          const entry = evalGlyphEntryEase(lineAgeSec, i, 0.32, 'back');
          const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
          const tiltSign = i % 2 === 0 ? -1 : 1;
          const jelly = evalPhantomJellyPose(sinceIgnite, cs.isSung, cs.isActive, box.isHero, tiltSign);

          // Storyboard directional high-speed brake-in offsets (±220px for template 0, split shutter for template 3)
          let enterDx = 0;
          let enterDy = 0;
          if (pvVariant === 0) {
            enterDx = (box.isHero ? -220 : 220) * (1 - entry);
          } else if (pvVariant === 3) {
            enterDx = (i < layout.boxes.length * 0.5 ? -160 : 160) * (1 - entry);
          } else {
            enterDy = (box.isHero ? -110 : 85) * (1 - entry);
          }

          const gx = box.x + enterDx;
          const gy = box.y + enterDy + jelly.offsetY;

          // 6-Layer Colored Motion Afterimages on BOTH entry brake AND singing jelly jump!
          const entryTrail = entry < 0.94 ? (1 - entry) * 0.9 : 0;
          const totalTrailAlpha = Math.max(entryTrail, jelly.trailAlpha01) * p.tuning.glow;
          if (totalTrailAlpha > 0.04) {
            drawGlyphAfterimageStack(
              ctx,
              asset,
              box.fontPx,
              trailLayers,
              (frac) => {
                if (jelly.trailAlpha01 >= entryTrail && sinceIgnite >= 0) {
                  const pastPose = evalPhantomJellyPose(
                    Math.max(0, sinceIgnite - frac * 0.075),
                    cs.isSung,
                    cs.isActive,
                    box.isHero,
                    tiltSign
                  );
                  return {
                    x: box.x - frac * 14 * tiltSign,
                    y: box.y + pastPose.offsetY,
                    scaleX: pastPose.scaleX,
                    scaleY: pastPose.scaleY,
                    rotRad: box.baseRot + pastPose.rotRad,
                  };
                }
                return {
                  x: gx - enterDx * frac * 0.45,
                  y: gy - enterDy * frac * 0.45,
                  scaleX: 1,
                  scaleY: 1,
                  rotRad: box.baseRot + jelly.rotRad,
                };
              },
              PHANTOM_TRAIL_PALETTE,
              totalTrailAlpha,
              scratch
            );
          }

          // Stage ② Unsung: Bold tilted ±9° poster outline
          if (!cs.isActive && !cs.isSung && sinceIgnite < 0) {
            ctx.save();
            ctx.translate(gx, gy);
            ctx.rotate(box.baseRot + jelly.rotRad);
            drawHdrGlyphImage(ctx, asset, 'outline', 0, 0, box.fontPx, {
              alpha: 0.36 * clamp01(entry),
              tintHex: box.isHero ? pal.accentHex : '#d8e4f6',
              scratch,
            });
            ctx.restore();
            continue;
          }

          // Chorus / Template 5: 2.8x Expanding Hollow Hero Shockwave Flash behind Hero Character!
          if (box.isHero && sinceIgnite >= 0 && sinceIgnite < 0.32 && (pvVariant === 5 || chorusBoost > 0.2)) {
            const waveU = sinceIgnite / 0.32;
            const waveScale = 1.0 + waveU * 1.8;
            drawHdrGlyphImage(ctx, asset, 'outline', gx, gy, box.fontPx * waveScale, {
              alpha: (1 - waveU) * 0.58 * p.tuning.glow,
              tintHex: pal.accentHex,
              scratch,
            });
          }

          // HERO INVERTED GLYPH INK (stamp plate already drawn cleanly in Pass 1 underlay!)
          const showInvertedStamp = box.isHero && jelly.stampWipe01 > 0.05 && (cs.isActive || chorusBoost > 0.15);
          ctx.save();
          ctx.translate(gx, gy);
          ctx.rotate(box.baseRot + jelly.rotRad);
          ctx.scale(jelly.scaleX, jelly.scaleY);

          if (showInvertedStamp) {
            // Inverted razor-crisp obsidian character over high-contrast stamp card!
            drawHdrGlyphImage(ctx, asset, 'fill', 0, 0, box.fontPx, {
              alpha: 1,
              tintHex: '#06080f',
              scratch,
            });
          } else {
            drawHdrGlyphImage(ctx, asset, 'fill', 0, 0, box.fontPx, {
              alpha: 1,
              glowHex: cs.isActive ? '#56dcff' : pal.accentHex,
              glowStrength: (cs.isActive ? 1.15 : 0.38) * p.tuning.glow,
              scratch,
            });
          }
          ctx.restore();
        }
      }

      ctx.restore(); // end camRig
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
      data-testid="stage-mode-phantom-trail-kinetic"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
