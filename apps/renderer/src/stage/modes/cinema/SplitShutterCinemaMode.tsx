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
  evalKatanaSliceOffsets,
  type GlyphLayoutTemplate,
} from './glyphFxKernels';
import {
  drawHdrGlyphImage,
  drawSlicedGlyphStrip,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
} from './glyphFxEngine';
import {
  buildSplitShutterPanels,
  classifySyllableWeight,
  opticalDecayTail,
  quinticEaseOut,
  resolveLineChoreography,
  type SplitShutterPanel,
} from './v29UnleashedKernels';
import {
  drawSustainedSyllableHalo,
  drawUnleashedInterludeShowcase,
} from './v29UnleashedEngine';

/**
 * v2.9 Kinetic Unleashed 06 · 裂幕分镜 (`split_shutter_cinema`)
 * 6 non-repeating high-contrast tilted cinema split-panel layouts +
 * real-time multi-polygon `ctx.clip()` dual-pass glyph cleaving (incandescent white on dark / obsidian black on bright!)
 * + glowing pulse blades + 6-strip micro-slice rebound + ±18px RGB split + mechanical shutter close/open transitions!
 */
export const SplitShutterCinemaMode: React.FC<StageModeRendererProps> = (props) => {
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

    const tracePoly = (poly: ReadonlyArray<readonly [number, number]>, dx = 0, dy = 0) => {
      ctx.beginPath();
      for (let i = 0; i < poly.length; i++) {
        const px = poly[i][0] + dx;
        const py = poly[i][1] + dy;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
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

      if (!p.showLyrics || !lyric.activeLine || lyric.charStates.length === 0) {
        if (!p.transparentBg) {
          ctx.fillStyle = '#070910';
          ctx.fillRect(0, 0, w, h);
        }
        drawUnleashedInterludeShowcase(ctx, w, h, lyric.trackTitle, lyric.trackArtist, timeSec, pal.accentHex, lyric.fontCss, 'shutter');
        ctx.restore();
        if (overrideTimeSec === undefined && p.surface !== 'video_export') {
          rafId = requestAnimationFrame(renderFrame);
        }
        return;
      }

      const activeIdx = Math.max(0, lyric.activeIdx);
      const choreo = resolveLineChoreography(activeIdx, lyric.activeText, lyric.charStates.length, lyric.isChorus);
      const lineAgeSec = Math.max(0, (lyric.effectiveMs - lyric.activeLine.startMs) / 1000);
      const panelVariant = choreo.comboId % 6;

      // Find peak onset pulse for blade kick!
      let maxOnset = 0;
      for (let i = 0; i < lyric.charStates.length; i++) {
        if (lyric.charStates[i].onsetPulse01 > maxOnset) maxOnset = lyric.charStates[i].onsetPulse01;
      }

      // Silky mechanical shutter open-in offset during first 280ms of each line
      const shutterOpenT = quinticEaseOut(clamp01(lineAgeSec / 0.28));
      const shutterGapPx = (1 - shutterOpenT) * (reducedMotion ? 0 : 72);
      const splitLayout = buildSplitShutterPanels(panelVariant, w, h, maxOnset * p.tuning.intensity);

      // Oversized hero typography deliberately crossing panel blade seams!
      const templates: readonly GlyphLayoutTemplate[] = [
        'pv_template',
        'diagonal_slash',
        'organic_horiz',
        'split_dual',
        'staircase',
      ];
      const basePx = Math.round(
        Math.min(rect.width * (rect.isPortrait ? 0.145 : 0.092), rect.height * 0.24) *
          p.tuning.fontScale *
          (choreo.isShortHeroLine ? 1.25 : 1.0)
      );
      const bucket = pickGlyphSizeBucket(basePx, p.qualityTier);
      const assets = lyric.charStates.map((cs) => atlas.get(cs.char, lyric.fontCss, bucket, '900'));

      const layout = computeGlyphLineLayout(lyric.charStates, rect, {
        template: templates[choreo.layoutVariant],
        lineIndex: activeIdx,
        variant: choreo.layoutVariant,
        baseFontPx: basePx,
        slashAngleRad: choreo.tiltSign * 0.14,
        scaleJitter: 0.22,
        posJitterPx: 10,
        letterGapEm: 0.10,
        heroScale: 1.95,
        advanceRatios: assets.map((a) => a.advanceRatio),
      });

      const drawOrder: number[] = [];
      const activeOrder: number[] = [];
      for (let i = 0; i < layout.boxes.length; i++) {
        if (layout.boxes[i].state.isActive || layout.boxes[i].state.onsetPulse01 > 0.08) activeOrder.push(i);
        else drawOrder.push(i);
      }
      drawOrder.push(...activeOrder);

      // Render each split-shutter panel independently with `ctx.clip()` so glyphs crossing the seam
      // cleave cleanly into incandescent white on obsidian dark vs razor obsidian ink on bright accent!
      const renderPanelPass = (panel: SplitShutterPanel) => {
        const sDx = panel.slideDx * shutterGapPx;
        const sDy = panel.slideDy * shutterGapPx;
        const isInverted = !p.transparentBg && panel.style === 'inverted_bright';

        ctx.save();
        tracePoly(panel.polygon, sDx, sDy);
        ctx.clip();

        // Panel material background (skipped cleanly when transparentBg === true!)
        if (!p.transparentBg) {
          if (panel.style === 'obsidian_glow') {
            const bg = ctx.createLinearGradient(0, 0, w, h);
            bg.addColorStop(0, '#0a0d16');
            bg.addColorStop(1, '#05060b');
            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, w, h);
          } else if (panel.style === 'inverted_bright') {
            const bg = ctx.createLinearGradient(0, 0, w, h);
            bg.addColorStop(0, chorusBoost > 0.25 ? pal.accentHex : '#f1efe8');
            bg.addColorStop(1, chorusBoost > 0.25 ? '#ffd670' : '#ddd8cc');
            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, w, h);
          } else {
            // Accent diagonal raster halftone panel
            ctx.fillStyle = '#0e1320';
            ctx.fillRect(0, 0, w, h);
            ctx.strokeStyle = hexToRgba(pal.accentHex, 0.16);
            ctx.lineWidth = 2;
            ctx.beginPath();
            for (let d = -h; d < w + h; d += 18) {
              ctx.moveTo(d, 0);
              ctx.lineTo(d - h * 0.65, h);
            }
            ctx.stroke();
          }

          // Subtle giant echo watermark inside each panel
          ctx.save();
          ctx.translate(rect.cx + sDx * 0.4, rect.cy + sDy * 0.4);
          ctx.rotate(-0.08 * choreo.tiltSign);
          ctx.font = `900 ${Math.round(Math.min(w * 0.22, h * 0.32))}px ${lyric.fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.strokeStyle = isInverted ? 'rgba(10, 12, 20, 0.08)' : hexToRgba(pal.accentHex, 0.08);
          ctx.lineWidth = 1.4;
          ctx.strokeText(lyric.activeText.slice(0, 6), 0, 0, w * 1.05);
          ctx.restore();
        }

        // Draw all characters in this panel's high-contrast ink polarity!
        for (let ord = 0; ord < drawOrder.length; ord++) {
          const i = drawOrder[ord];
          const box = layout.boxes[i];
          const cs = box.state;
          const asset = assets[i];
          if (!box.char.trim()) continue;

          const entry = evalGlyphEntryEase(lineAgeSec, i, 0.34, 'expo');
          const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
          const weight = classifySyllableWeight(Math.max(40, cs.endMs - cs.startMs));
          const gx = box.x + sDx * 0.22;
          const gy = box.y + sDy * 0.22;

          if (!cs.isActive && !cs.isSung && sinceIgnite < 0) {
            ctx.save();
            ctx.translate(gx, gy);
            ctx.rotate(box.baseRot);
            drawHdrGlyphImage(ctx, asset, 'outline', 0, 0, box.fontPx, {
              alpha: (isInverted ? 0.44 : 0.36) * entry,
              tintHex: isInverted ? '#101420' : '#d0e2f8',
              scratch,
            });
            ctx.restore();
            continue;
          }

          const tail = opticalDecayTail(sinceIgnite, 0.028, 0.28);
          const popScale = 1 + (weight.scaleMul - 1) * tail;
          const chromaPx = 18 * tail * p.tuning.intensity * Math.max(0.4, p.tuning.blur);

          if (!isInverted && weight.tier === 'sustained' && sinceIgnite > 0.14 && (cs.isActive || sinceIgnite < 1.1)) {
            drawSustainedSyllableHalo(ctx, gx, gy, box.fontPx * 0.58, sinceIgnite - 0.14, pal.accentHex, p.tuning.glow);
          }

          // 6-strip micro-slice snap right on onset (<0.18s)
          if (sinceIgnite >= 0 && sinceIgnite < 0.16 && !reducedMotion) {
            const offsets = evalKatanaSliceOffsets(6, sinceIgnite, cs.isSung, cs.isActive, 1, 20 * p.tuning.intensity);
            drawSlicedGlyphStrip(ctx, asset, 'fill', gx, gy, box.fontPx * popScale, box.baseRot + 0.35, offsets, {
              alpha: entry,
              tintHex: isInverted ? '#090b12' : '#ffffff',
              scratch,
            });
            continue;
          }

          ctx.save();
          ctx.translate(gx, gy);
          ctx.rotate(box.baseRot);
          if (chromaPx > 0.8) {
            if (!isInverted) ctx.globalCompositeOperation = 'lighter';
            drawHdrGlyphImage(ctx, asset, 'fill', -chromaPx, 0, box.fontPx * popScale, {
              alpha: (isInverted ? 0.38 : 0.62) * tail,
              tintHex: '#3ceeff',
              scratch,
            });
            drawHdrGlyphImage(ctx, asset, 'fill', chromaPx, 0, box.fontPx * popScale, {
              alpha: (isInverted ? 0.38 : 0.62) * tail,
              tintHex: '#ff4ca8',
              scratch,
            });
            ctx.globalCompositeOperation = 'source-over';
          }

          drawHdrGlyphImage(ctx, asset, 'fill', 0, 0, box.fontPx * popScale, {
            alpha: entry,
            tintHex: isInverted ? '#080a10' : undefined,
            glowHex: isInverted ? undefined : cs.isActive ? pal.accentHex : '#dceeff',
            glowStrength: isInverted ? 0 : (cs.isActive ? 0.88 : 0.34) * p.tuning.glow,
            scratch,
          });
          ctx.restore();
        }

        ctx.restore();
      };

      for (let pIdx = 0; pIdx < splitLayout.panels.length; pIdx++) {
        renderPanelPass(splitLayout.panels[pIdx]);
      }

      // Glowing cinema split-shutter blade seams pulsing on vocal onset!
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let b = 0; b < splitLayout.blades.length; b++) {
        const bl = splitLayout.blades[b];
        ctx.strokeStyle = hexToRgba(pal.accentHex, (0.55 + maxOnset * 0.42) * p.tuning.glow);
        ctx.lineWidth = 5.5 + maxOnset * 4.5;
        ctx.beginPath();
        ctx.moveTo(bl.x0, bl.y0);
        ctx.lineTo(bl.x1, bl.y1);
        ctx.stroke();

        ctx.strokeStyle = `rgba(255, 255, 255, ${(0.88 + maxOnset * 0.12).toFixed(3)})`;
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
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
      data-testid="stage-mode-split-shutter-cinema"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
