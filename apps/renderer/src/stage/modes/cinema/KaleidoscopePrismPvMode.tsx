// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01 } from './cinemaModeKernels';
import {
  buildCinemaPalette,
  drawLiquidSilkBackdrop,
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
  type GlyphLayoutTemplate,
} from './glyphFxKernels';
import {
  drawDiamondStarburst,
  drawGlyphAfterimageStack,
  drawHdrGlyphImage,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
} from './glyphFxEngine';
import {
  classifySyllableWeight,
  computeVelvetRadialRays,
  opticalDecayTail,
  resolveLineChoreography,
} from './v29UnleashedKernels';
import {
  drawSustainedSyllableHalo,
  drawUnleashedInterludeShowcase,
} from './v29UnleashedEngine';

const PRISM_COMET_PALETTE = ['#46eeff', '#c872ff', '#ffd670'] as const;

/**
 * v2.9 Kinetic Unleashed 10 · 星芒万花幕 (`kaleidoscope_prism_pv`)
 * Dynamic-origin 48 feathered velvet radial light-wing rays centered on the active singing glyph (gx, gy)
 * + 6 non-repeating blockbuster PV layouts + 1.48x silky elastic pop + 3-color soft comet trails
 * + 16-petal rotating star-crown behind hero glyphs + sustained rainbow resonance rings!
 */
export const KaleidoscopePrismPvMode: React.FC<StageModeRendererProps> = (props) => {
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
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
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
      const chorusBoost = audio.chorusEnergy > 0.55 ? (audio.chorusEnergy - 0.55) / 0.45 : 0;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      drawLiquidSilkBackdrop(ctx, w, h, timeSec, pal, audio, {
        transparentBg: p.transparentBg,
        intensity: p.tuning.intensity * 0.78,
        ridgeHighlight: 0.60,
      });

      if (!p.showLyrics || !lyric.activeLine || lyric.charStates.length === 0) {
        drawUnleashedInterludeShowcase(ctx, w, h, lyric.trackTitle, lyric.trackArtist, timeSec, pal.accentHex, lyric.fontCss, 'prism');
        ctx.restore();
        if (overrideTimeSec === undefined && p.surface !== 'video_export') {
          rafId = requestAnimationFrame(renderFrame);
        }
        return;
      }

      const activeIdx = Math.max(0, lyric.activeIdx);
      const choreo = resolveLineChoreography(activeIdx, lyric.activeText, lyric.charStates.length, lyric.isChorus);
      const lineAgeSec = Math.max(0, (lyric.effectiveMs - lyric.activeLine.startMs) / 1000);
      const pvStyle = choreo.comboId % 6;

      const templates: readonly GlyphLayoutTemplate[] = [
        'diagonal_slash',
        'pv_template',
        'staircase',
        'split_dual',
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
        template: templates[pvStyle],
        lineIndex: activeIdx,
        variant: pvStyle,
        baseFontPx: basePx,
        slashAngleRad: choreo.tiltSign * 0.15,
        scaleJitter: 0.22,
        posJitterPx: 14,
        letterGapEm: 0.11,
        heroScale: 1.72,
        advanceRatios: assets.map((a) => a.advanceRatio),
      });

      // Dynamic origin = currently singing character (gx, gy)!
      let focusBox = layout.boxes.find((b) => b.state.isActive);
      if (!focusBox) {
        for (let i = layout.boxes.length - 1; i >= 0; i--) {
          if (layout.boxes[i].state.isSung) {
            focusBox = layout.boxes[i];
            break;
          }
        }
      }
      const originX = focusBox ? focusBox.x : rect.cx;
      const originY = focusBox ? focusBox.y : rect.cy;
      const focusAge = focusBox ? evalCharIgniteAgeSec(focusBox.state, lyric.effectiveMs) : -1;
      const focusPulse = Math.max(opticalDecayTail(focusAge, 0.028, 0.34), audio.beatImpulse * 0.65);

      // 1. 48 Feathered Velvet Radial Light-Wing Rays blooming smoothly around active glyph!
      const rayCount = Math.max(24, Math.min(60, Math.round(48 * p.tuning.density)));
      const velvet = computeVelvetRadialRays(
        originX,
        originY,
        w,
        h,
        activeIdx * 31 + 7,
        focusPulse,
        rayCount
      );
      const rayColors = [pal.accentHex, '#6ceaff', '#d88aff'] as const;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const raySpin = reducedMotion ? 0 : timeSec * 0.12 * choreo.tiltSign;
      for (let r = 0; r < velvet.rays.length; r++) {
        const ray = velvet.rays[r];
        const a0 = ray.angleRad + raySpin - ray.halfWidthRad;
        const a1 = ray.angleRad + raySpin + ray.halfWidthRad;
        const ex = originX + Math.cos(ray.angleRad + raySpin) * ray.lengthPx;
        const ey = originY + Math.sin(ray.angleRad + raySpin) * ray.lengthPx;
        const col = rayColors[ray.colorTier];
        const grad = ctx.createLinearGradient(originX, originY, ex, ey);
        grad.addColorStop(0, hexToRgba(col, Math.min(0.45, ray.alpha * 1.8 * p.tuning.glow)));
        grad.addColorStop(0.45, hexToRgba(col, ray.alpha * 0.65 * p.tuning.glow));
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(originX, originY);
        ctx.lineTo(originX + Math.cos(a0) * ray.lengthPx, originY + Math.sin(a0) * ray.lengthPx);
        ctx.lineTo(originX + Math.cos(a1) * ray.lengthPx, originY + Math.sin(a1) * ray.lengthPx);
        ctx.closePath();
        ctx.fill();
      }

      // 2. 16-Petal Rotating Luminous Star-Crown erupting behind active / hero glyph (jewel-rich core so glyph stays 100% crisp!)
      if (focusBox && (focusBox.isHero || focusPulse > 0.25 || chorusBoost > 0.2)) {
        ctx.save();
        ctx.translate(originX, originY);
        ctx.rotate(reducedMotion ? 0 : timeSec * 0.45 * choreo.tiltSign);
        const crownGrad = ctx.createRadialGradient(0, 0, 12, 0, 0, Math.min(w, h) * 0.26);
        crownGrad.addColorStop(0, hexToRgba('#14081e', 0.35));
        crownGrad.addColorStop(0.45, hexToRgba(pal.accentHex, (0.28 + focusPulse * 0.24) * p.tuning.glow));
        crownGrad.addColorStop(0.85, hexToRgba('#ffd880', (0.20 + focusPulse * 0.18) * p.tuning.glow));
        crownGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = crownGrad;
        ctx.beginPath();
        for (let k = 0; k < velvet.crownVerts.length; k++) {
          const vx = velvet.crownVerts[k].x - originX;
          const vy = velvet.crownVerts[k].y - originY;
          if (k === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = hexToRgba('#ffe8b8', (0.28 + focusPulse * 0.34) * p.tuning.glow);
        ctx.lineWidth = 1.15;
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();

      // Subtle graceful camera push & ±8° cinematic tilt
      ctx.save();
      const camPush = 1 + focusPulse * (reducedMotion ? 0 : 0.045);
      const camTilt = reducedMotion ? 0 : choreo.tiltSign * 0.045 * (0.5 + focusPulse * 0.5);
      ctx.translate(rect.cx, rect.cy);
      ctx.rotate(camTilt);
      ctx.scale(camPush, camPush);
      ctx.translate(-rect.cx, -rect.cy);

      const drawOrder: number[] = [];
      const activeOrder: number[] = [];
      for (let i = 0; i < layout.boxes.length; i++) {
        if (layout.boxes[i].state.isActive || layout.boxes[i].state.onsetPulse01 > 0.08) activeOrder.push(i);
        else drawOrder.push(i);
      }
      drawOrder.push(...activeOrder);

      for (let ord = 0; ord < drawOrder.length; ord++) {
        const i = drawOrder[ord];
        const box = layout.boxes[i];
        const cs = box.state;
        const asset = assets[i];
        if (!box.char.trim()) continue;

        const entry = evalGlyphEntryEase(lineAgeSec, i, 0.36, 'back');
        const since = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
        const weight = classifySyllableWeight(Math.max(40, cs.endMs - cs.startMs));
        const gx = box.x + (1 - entry) * 80 * choreo.entrySide;
        const gy = box.y + (1 - entry) * 28 * choreo.tiltSign;

        if (!cs.isActive && !cs.isSung && since < 0) {
          ctx.save();
          ctx.translate(gx, gy);
          ctx.rotate(box.baseRot);
          drawHdrGlyphImage(ctx, asset, 'outline', 0, 0, box.fontPx, {
            alpha: 0.36 * clamp01(entry),
            tintHex: '#d8e8ff',
            scratch,
          });
          ctx.restore();
          continue;
        }

        const tail = opticalDecayTail(since, 0.028, 0.32);
        const popScale = 1 + (weight.scaleMul - 1) * tail;

        // 3-color soft prism comet trails!
        if (tail > 0.07 && !reducedMotion) {
          drawGlyphAfterimageStack(
            ctx,
            asset,
            box.fontPx,
            3,
            (frac) => ({
              x: gx - frac * 18 * choreo.entrySide,
              y: gy + frac * 14 * choreo.tiltSign,
              scaleX: popScale * (1 - frac * 0.06),
              scaleY: popScale * (1 - frac * 0.06),
              rotRad: box.baseRot,
            }),
            PRISM_COMET_PALETTE,
            tail * 0.74 * p.tuning.glow,
            scratch
          );
        }

        // Long-syllable sustained rainbow harmonic star rings (>460ms)
        if (weight.tier === 'sustained' && since > 0.14 && (cs.isActive || since < 1.2)) {
          drawSustainedSyllableHalo(ctx, gx, gy, box.fontPx * 0.64, since - 0.14, '#7cf0ff', p.tuning.glow);
        }

        ctx.save();
        ctx.translate(gx, gy);
        ctx.rotate(box.baseRot);
        // Subtle dark contrast backing halo behind active glyph so white calligraphy strokes stay razor-sharp over rays!
        if (cs.isActive) {
          const dkR = box.fontPx * 0.85 * popScale;
          const dk = ctx.createRadialGradient(0, 0, 4, 0, 0, dkR);
          dk.addColorStop(0, 'rgba(10, 6, 18, 0.62)');
          dk.addColorStop(1, 'rgba(10, 6, 18, 0)');
          ctx.fillStyle = dk;
          ctx.beginPath();
          ctx.arc(0, 0, dkR, 0, Math.PI * 2);
          ctx.fill();
        }
        drawHdrGlyphImage(ctx, asset, 'fill', 0, 0, box.fontPx * popScale, {
          alpha: clamp01(entry),
          glowHex: cs.isActive ? '#8ef0ff' : pal.accentHex,
          glowStrength: (cs.isActive ? 0.56 : 0.32) * p.tuning.glow,
          scratch,
        });
        if (cs.isActive && tail > 0.35) {
          drawDiamondStarburst(ctx, box.fontPx * 0.36, -box.fontPx * 0.36, box.fontPx * 0.34, tail * p.tuning.glow, '#ffe494', 8);
        }
        ctx.restore();
      }

      ctx.restore(); // end cam push/tilt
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
      data-testid="stage-mode-kaleidoscope-prism-pv"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
