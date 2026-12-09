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
  hashUnit,
  type GlyphLayoutTemplate,
} from './glyphFxKernels';
import {
  drawHdrGlyphImage,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
} from './glyphFxEngine';
import {
  classifySyllableWeight,
  evalFlipMonolithMatrix,
  opticalDecayTail,
  resolveLineChoreography,
  type MonolithFlipAxis,
} from './v29UnleashedKernels';
import {
  drawSustainedSyllableHalo,
  drawUnleashedInterludeShowcase,
} from './v29UnleashedEngine';

/**
 * v2.9 Kinetic Unleashed 09 · 暗金翻碑 (`origami_kinetic_monolith`)
 * Black-gold 3D metallic flip-board monolith matrix (chamfered beveled obsidian plaques + serial IDs)
 * + per-glyph 180° silky elastic overshoot flip (`0° -> 196° -> 180°`) along alternating Y / X / diag axes
 * + 45° sweeping mirror-gold specular glint bar + inverted bright-face floating glyph + corner metallic sparks!
 */
export const OrigamiKineticMonolithMode: React.FC<StageModeRendererProps> = (props) => {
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

    const traceChamferRect = (hw: number, hh: number, cut: number) => {
      const c = Math.min(cut, hw * 0.35, hh * 0.35);
      ctx.beginPath();
      ctx.moveTo(-hw + c, -hh);
      ctx.lineTo(hw - c, -hh);
      ctx.lineTo(hw, -hh + c);
      ctx.lineTo(hw, hh - c);
      ctx.lineTo(hw - c, hh);
      ctx.lineTo(-hw + c, hh);
      ctx.lineTo(-hw, hh - c);
      ctx.lineTo(-hw, -hh + c);
      ctx.closePath();
    };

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
        intensity: p.tuning.intensity * 0.72,
        ridgeHighlight: 0.44,
      });

      if (!p.showLyrics || !lyric.activeLine || lyric.charStates.length === 0) {
        drawUnleashedInterludeShowcase(ctx, w, h, lyric.trackTitle, lyric.trackArtist, timeSec, pal.accentHex, lyric.fontCss, 'monolith');
        ctx.restore();
        if (overrideTimeSec === undefined && p.surface !== 'video_export') {
          rafId = requestAnimationFrame(renderFrame);
        }
        return;
      }

      const activeIdx = Math.max(0, lyric.activeIdx);
      const choreo = resolveLineChoreography(activeIdx, lyric.activeText, lyric.charStates.length, lyric.isChorus);
      const lineAgeSec = Math.max(0, (lyric.effectiveMs - lyric.activeLine.startMs) / 1000);

      // Rotate cleanly across 5 architectural matrix layouts
      const templates: readonly GlyphLayoutTemplate[] = [
        'organic_horiz',
        'split_dual',
        'diagonal_slash',
        'staircase',
        'vertical_scroll',
      ];
      const chosenTemplate: GlyphLayoutTemplate =
        choreo.layoutVariant === 4 && lyric.charStates.length <= 10 ? 'vertical_scroll' : templates[choreo.layoutVariant % 4];

      const basePx = Math.round(
        Math.min(rect.width * (rect.isPortrait ? 0.135 : 0.082), rect.height * 0.21) *
          p.tuning.fontScale *
          (choreo.isShortHeroLine ? 1.24 : 1.0)
      );
      const bucket = pickGlyphSizeBucket(basePx, p.qualityTier);
      const assets = lyric.charStates.map((cs) => atlas.get(cs.char, lyric.fontCss, bucket, '800'));

      const layout = computeGlyphLineLayout(lyric.charStates, rect, {
        template: chosenTemplate,
        lineIndex: activeIdx,
        baseFontPx: basePx,
        slashAngleRad: choreo.tiltSign * 0.12,
        scaleJitter: 0.12,
        posJitterPx: 6,
        letterGapEm: 0.24, // Generous breathing room for 3D beveled metallic monolith plaques!
        heroScale: 1.38,
        advanceRatios: assets.map((a) => Math.max(0.72, a.advanceRatio)),
      });

      const drawOrder: number[] = [];
      const activeOrder: number[] = [];
      for (let i = 0; i < layout.boxes.length; i++) {
        if (layout.boxes[i].state.isActive || layout.boxes[i].state.onsetPulse01 > 0.08) activeOrder.push(i);
        else drawOrder.push(i);
      }
      drawOrder.push(...activeOrder);

      const axes: readonly MonolithFlipAxis[] = ['y', 'x', 'diag'];

      for (let ord = 0; ord < drawOrder.length; ord++) {
        const i = drawOrder[ord];
        const box = layout.boxes[i];
        const cs = box.state;
        const asset = assets[i];
        if (!box.char.trim()) continue;

        // 3 entry dismissal/reveal rhythms: domino wave / center-out / star scatter
        const rhythmKind = activeIdx % 3;
        const delayIdx =
          rhythmKind === 0
            ? i
            : rhythmKind === 1
              ? Math.abs(i - (layout.boxes.length - 1) * 0.5)
              : Math.floor(hashUnit(activeIdx * 23 + i * 11) * layout.boxes.length);
        const entry = evalGlyphEntryEase(lineAgeSec, delayIdx, 0.34, 'expo');

        const since = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
        const weight = classifySyllableWeight(Math.max(40, cs.endMs - cs.startMs));
        const flipAxis = axes[(activeIdx + i) % 3];
        const flipProg = since < 0 ? 0 : cs.isSung && !cs.isActive && since > 0.32 ? 1 : clamp01(since / 0.26);
        const mat = evalFlipMonolithMatrix(reducedMotion ? (flipProg > 0 ? 1 : 0) : flipProg, flipAxis);
        const tail = opticalDecayTail(since, 0.028, 0.30);

        const plaqueW = Math.max(box.advancePx * 1.12, box.fontPx * 1.06);
        const plaqueH = box.fontPx * 1.24;
        const hw = plaqueW * 0.5;
        const hh = plaqueH * 0.5;
        const chamfer = Math.max(6, Math.min(14, plaqueW * 0.14));
        const liftScale = mat.isFrontFace ? 1 + (weight.tier === 'rapid' ? 0.16 : 0.34) * tail : 1;

        if (weight.tier === 'sustained' && since > 0.16 && (cs.isActive || since < 1.1)) {
          drawSustainedSyllableHalo(ctx, box.x, box.y, plaqueW * 0.62, since - 0.16, '#ffd670', p.tuning.glow);
        }

        ctx.save();
        ctx.translate(box.x, box.y - (mat.isFrontFace ? tail * 10 : 0));
        ctx.rotate(box.baseRot);
        ctx.scale(entry, entry);
        // Apply 3D flip perspective matrix (`scaleX, skewY, skewX, scaleY`)
        ctx.transform(mat.scaleX * liftScale, mat.skewY, mat.skewX, mat.scaleY * liftScale, 0, 0);

        // Plaque chamfered metallic body
        traceChamferRect(hw, hh, chamfer);
        if (mat.isFrontFace) {
          // Gleaming Mirror Gilded-Gold / Pure Ivory High-Energy Front Face!
          const fGrad = ctx.createLinearGradient(-hw, -hh, hw, hh);
          if (cs.isActive || chorusBoost > 0.22) {
            fGrad.addColorStop(0, '#fff7dc');
            fGrad.addColorStop(0.5, '#ffd872');
            fGrad.addColorStop(1, pal.accentHex);
          } else {
            fGrad.addColorStop(0, '#f4f0e6');
            fGrad.addColorStop(1, '#d8c49a');
          }
          ctx.fillStyle = fGrad;
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.stroke();

          // 45° flowing metallic specular mirror glint bar sweeping across plaque!
          if (mat.glintPos01 > 0.02 && mat.glintPos01 < 0.98) {
            ctx.save();
            ctx.clip();
            const gShift = -plaqueW * 1.2 + mat.glintPos01 * plaqueW * 2.4;
            const gGrad = ctx.createLinearGradient(gShift - 24, -hh, gShift + 24, hh);
            gGrad.addColorStop(0, 'rgba(255,255,255,0)');
            gGrad.addColorStop(0.5, 'rgba(255,255,255,0.82)');
            gGrad.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = gGrad;
            ctx.fillRect(-hw - 10, -hh - 10, plaqueW + 20, plaqueH + 20);
            ctx.restore();
          }

          // Inverted razor-crisp obsidian character on gilded front face
          drawHdrGlyphImage(ctx, asset, 'fill', 0, 0, box.fontPx * 0.94, {
            alpha: 1,
            tintHex: '#0a0c12',
            scratch,
          });
        } else {
          // Matte Obsidian Black-Metal Back Face + Cold Silver Hollow Glyph + Precision Serial Tag
          const bGrad = ctx.createLinearGradient(-hw, -hh, hw, hh);
          bGrad.addColorStop(0, 'rgba(22, 26, 36, 0.88)');
          bGrad.addColorStop(1, 'rgba(10, 12, 18, 0.94)');
          ctx.fillStyle = bGrad;
          ctx.fill();
          ctx.strokeStyle = hexToRgba(pal.accentHex, 0.36);
          ctx.lineWidth = 1.2;
          ctx.stroke();

          // Miniature etched plaque serial ID in top-left bevel
          ctx.font = '600 9px "Cascadia Mono", "Consolas", monospace';
          ctx.fillStyle = hexToRgba(pal.accentHex, 0.56);
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText(String(i + 1).padStart(2, '0'), -hw + 6, -hh + 5);

          drawHdrGlyphImage(ctx, asset, 'outline', 0, 0, box.fontPx * 0.92, {
            alpha: 0.44,
            tintHex: '#d4e2f6',
            scratch,
          });
        }
        ctx.restore();

        // 4-corner crisp metallic sparks bursting as plaque snaps past 90°!
        if (mat.isFrontFace && tail > 0.16) {
          const spDist = (1 - tail) * 38 * p.tuning.intensity;
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          const dirs: Array<[number, number]> = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
          for (let d = 0; d < 4; d++) {
            const sx = box.x + dirs[d][0] * (hw + spDist);
            const sy = box.y + dirs[d][1] * (hh + spDist);
            ctx.fillStyle = d % 2 === 0 ? `rgba(255, 250, 224, ${(tail * 0.92).toFixed(3)})` : hexToRgba('#ffd46a', tail * 0.92);
            ctx.beginPath();
            ctx.arc(sx, sy, 2.0 * tail + 0.6, 0, Math.PI * 2);
            ctx.fill();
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
      data-testid="stage-mode-origami-kinetic-monolith"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
