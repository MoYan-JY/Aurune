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
  evalPhantomJellyPose,
  type GlyphLayoutTemplate,
} from './glyphFxKernels';
import {
  drawGlyphAfterimageStack,
  drawHdrGlyphImage,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
} from './glyphFxEngine';
import { SceneAtmosphere } from './sceneAtmosphere';
import {
  classifySyllableWeight,
  opticalDecayTail,
  resolveLineChoreography,
} from './v29UnleashedKernels';
import {
  drawSilkyMarqueeStreams,
  drawSustainedSyllableHalo,
  drawUnleashedInterludeShowcase,
} from './v29UnleashedEngine';

const BILLBOARD_TRAIL_PALETTE = ['#3eeeff', '#ff4da6', '#ffd662', '#829eff', '#ffffff'] as const;

/**
 * v2.9 Kinetic Unleashed 04 · 暴走巨屏 (`kinetic_billboard_rush`)
 * 3-layer counter-scrolling 3.8x giant neon marquee streams (continuous-integral smooth Turbo boost!)
 * + 6 Shibuya giant-screen cuts (incl. 48%-screen-height active-glyph mega close-up)
 * + soft optical-decay neon lightbox glow + jelly bounce + 5-layer trails + wide LED equalizer bar!
 */
export const KineticBillboardRushMode: React.FC<StageModeRendererProps> = (props) => {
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
    const atmosphere = new SceneAtmosphere('cityBokeh');
    const atlas = new GlyphAtlasCache(220);
    const scratch = new GlyphInteriorMaskScratch(256);
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let scrollAccumPx = 0;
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

      // Continuous-integral silky marquee displacement (ZERO jump frames on beat Turbo surge!)
      const turboVel = (reducedMotion ? 36 : 165 + audio.beatImpulse * 210 + chorusBoost * 95) * Math.max(0.25, p.tuning.speed);
      if (isDeterministic) {
        scrollAccumPx = timeSec * (reducedMotion ? 36 : 185);
      } else {
        scrollAccumPx += dtSec * turboVel;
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

      // One slow marquee line: the song title, or the line to come while a line is sung
      const marqueePool = [lyric.nextText || lyric.trackTitle || 'AURUNE'];
      drawSilkyMarqueeStreams(ctx, w, h, marqueePool, scrollAccumPx * 0.4, pal.accentHex, lyric.fontCss, chorusBoost);

      if (!p.showLyrics || !lyric.activeLine || lyric.charStates.length === 0) {
        drawUnleashedInterludeShowcase(ctx, w, h, lyric.trackTitle, lyric.trackArtist, timeSec, pal.accentHex, lyric.fontCss, 'billboard');
        ctx.restore();
        if (overrideTimeSec === undefined && p.surface !== 'video_export') {
          rafId = requestAnimationFrame(renderFrame);
        }
        return;
      }

      const activeIdx = Math.max(0, lyric.activeIdx);
      const choreo = resolveLineChoreography(activeIdx, lyric.activeText, lyric.charStates.length, lyric.isChorus);
      const lineAgeSec = Math.max(0, (lyric.effectiveMs - lyric.activeLine.startMs) / 1000);
      const cutMode = choreo.comboId % 6;

      // Foreground 6 Shibuya giant-screen cut layouts
      const templates: readonly GlyphLayoutTemplate[] = [
        'pv_template',
        'diagonal_slash',
        'split_dual',
        'staircase',
        'organic_horiz',
        'pv_template',
      ];
      const basePx = Math.round(
        Math.min(rect.width * (rect.isPortrait ? 0.145 : 0.088), rect.height * 0.22) *
          p.tuning.fontScale *
          (choreo.isShortHeroLine ? 1.24 : 1.0)
      );
      const bucket = pickGlyphSizeBucket(basePx, p.qualityTier);
      const assets = lyric.charStates.map((cs) => atlas.get(cs.char, lyric.fontCss, bucket, '900'));

      const layout = computeGlyphLineLayout(lyric.charStates, rect, {
        template: templates[cutMode],
        lineIndex: activeIdx,
        variant: cutMode,
        baseFontPx: basePx,
        slashAngleRad: choreo.tiltSign * 0.16,
        scaleJitter: 0.24,
        posJitterPx: 14,
        letterGapEm: 0.11,
        heroScale: 1.72,
        advanceRatios: assets.map((a) => a.advanceRatio),
      });

      // Cut Mode 1 / 5: Mega 48%-screen-height active character close-up ghost blooming behind the billboard!
      const activeCharBox = layout.boxes.find((b) => b.state.isActive);
      if (activeCharBox && activeCharBox.char.trim() && cutMode === 1) {
        const cAge = evalCharIgniteAgeSec(activeCharBox.state, lyric.effectiveMs);
        const tail = opticalDecayTail(cAge, 0.028, 0.34);
        const megaPx = Math.round(h * 0.48 * (1 + tail * 0.14));
        const megaAsset = atlas.get(activeCharBox.char, lyric.fontCss, 128, '900');
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        drawHdrGlyphImage(ctx, megaAsset, 'outline', rect.cx + choreo.entrySide * 38, rect.cy, megaPx, {
          alpha: (0.1 + tail * 0.1) * p.tuning.glow,
          tintHex: pal.accentHex,
          scratch,
        });
        ctx.restore();
      }

      // Slanted neon widescreen billboard frame backing strip
      ctx.save();
      ctx.translate(rect.cx, rect.cy);
      ctx.rotate(reducedMotion ? 0 : choreo.tiltSign * (cutMode % 2 === 0 ? 0.045 : -0.055));
      const barH = Math.min(rect.height * 0.42, layout.effectiveBasePx * 2.15);
      ctx.fillStyle = hexToRgba('#060812', 0.44);
      ctx.fillRect(-rect.width * 0.54, -barH * 0.5, rect.width * 1.08, barH);
      ctx.strokeStyle = hexToRgba(pal.accentHex, 0.45 + chorusBoost * 0.28);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-rect.width * 0.54, -barH * 0.5); ctx.lineTo(rect.width * 0.54, -barH * 0.5);
      ctx.moveTo(-rect.width * 0.54, barH * 0.5); ctx.lineTo(rect.width * 0.54, barH * 0.5);
      ctx.stroke();
      ctx.restore();

      const drawOrder: number[] = [];
      const activeOrder: number[] = [];
      for (let i = 0; i < layout.boxes.length; i++) {
        if (layout.boxes[i].state.isActive || layout.boxes[i].state.onsetPulse01 > 0.08) activeOrder.push(i);
        else drawOrder.push(i);
      }
      drawOrder.push(...activeOrder);

      // Render glyphs with neon lightbox optical-decay glow + jelly squash-stretch + 5-layer trails!
      for (let ord = 0; ord < drawOrder.length; ord++) {
        const i = drawOrder[ord];
        const box = layout.boxes[i];
        const cs = box.state;
        const asset = assets[i];
        if (!box.char.trim()) continue;

        const entry = evalGlyphEntryEase(lineAgeSec, i, 0.30, 'back');
        const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
        const weight = classifySyllableWeight(Math.max(40, cs.endMs - cs.startMs));
        const jelly = evalPhantomJellyPose(sinceIgnite, cs.isSung, cs.isActive, box.isHero, choreo.tiltSign);
        atmosphere.mark(ctx, i, box.x, box.y, box.fontPx);
        const gx = box.x + choreo.entrySide * 60 * (1 - entry);
        const gy = box.y + jelly.offsetY * (weight.tier === 'rapid' ? 0.6 : 1.15);

        if (!cs.isActive && !cs.isSung && sinceIgnite < 0) {
          ctx.save();
          ctx.translate(gx, gy);
          ctx.rotate(box.baseRot);
          drawHdrGlyphImage(ctx, asset, 'outline', 0, 0, box.fontPx, {
            alpha: 0.40 * clamp01(entry),
            tintHex: '#7be8ff',
            scratch,
          });
          ctx.restore();
          continue;
        }

        const tail = opticalDecayTail(sinceIgnite, 0.028, 0.30);

        // Soft optical-decay neon lightbox glow behind freshly ignited / active glyph (ZERO lingering boxy borders!)
        if (tail > 0.14) {
          const lbW = Math.max(box.advancePx * 1.28, box.fontPx * 0.70);
          const lbH = box.fontPx * 1.16;
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.translate(gx, gy);
          ctx.rotate(box.baseRot);
          ctx.fillStyle = hexToRgba(pal.accentHex, tail * 0.24 * p.tuning.glow);
          ctx.fillRect(-lbW * 0.5, -lbH * 0.5, lbW, lbH);
          ctx.strokeStyle = hexToRgba('#ffffff', tail * 0.3);
          ctx.lineWidth = 1.6;
          ctx.strokeRect(-lbW * 0.5, -lbH * 0.5, lbW, lbH);
          ctx.restore();
        }

        // 5-layer cyan/magenta/gold neon trails
        if (tail > 0.06 && !reducedMotion) {
          drawGlyphAfterimageStack(
            ctx,
            asset,
            box.fontPx,
            Math.min(2, weight.trailCount),
            (frac) => ({
              x: gx - frac * 18 * choreo.entrySide,
              y: gy + frac * 12,
              scaleX: jelly.scaleX,
              scaleY: jelly.scaleY,
              rotRad: box.baseRot,
            }),
            BILLBOARD_TRAIL_PALETTE,
            tail * 0.78 * p.tuning.glow,
            scratch
          );
        }

        if (weight.tier === 'sustained' && sinceIgnite > 0.14 && (cs.isActive || sinceIgnite < 1.1)) {
          drawSustainedSyllableHalo(ctx, gx, gy, box.fontPx * 0.62, sinceIgnite - 0.14, pal.accentHex, p.tuning.glow);
        }

        ctx.save();
        ctx.translate(gx, gy);
        ctx.rotate(box.baseRot);
        ctx.scale(jelly.scaleX, jelly.scaleY);
        drawHdrGlyphImage(ctx, asset, 'fill', 0, 0, box.fontPx, {
          alpha: clamp01(entry),
          glowHex: cs.isActive ? '#6ceeff' : pal.accentHex,
          glowStrength: (cs.isActive ? 0.92 : 0.36) * p.tuning.glow,
          scratch,
        });
        ctx.restore();
      }

      // Bottom wide luminous LED equalizer progress bar strictly inside SafeStageRect!
      const barY = rect.bottom - 14;
      const barW = rect.width * 0.76;
      const barX0 = rect.cx - barW * 0.5;
      const prog = clamp01(lyric.lineProgress);
      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
      ctx.fillRect(barX0, barY, barW, 4);
      const fillGrad = ctx.createLinearGradient(barX0, barY, barX0 + barW * prog, barY);
      fillGrad.addColorStop(0, '#46ecff');
      fillGrad.addColorStop(0.55, pal.accentHex);
      fillGrad.addColorStop(1, '#ffffff');
      ctx.fillStyle = fillGrad;
      ctx.fillRect(barX0, barY - 0.5, barW * prog, 5);
      // Sparkling head flare on LED bar
      ctx.globalCompositeOperation = 'lighter';
      const headX = barX0 + barW * prog;
      const hg = ctx.createRadialGradient(headX, barY + 2, 0, headX, barY + 2, 16);
      hg.addColorStop(0, '#ffffff');
      hg.addColorStop(0.5, hexToRgba(pal.accentHex, 0.65));
      hg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.arc(headX, barY + 2, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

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
      data-testid="stage-mode-kinetic-billboard-rush"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
