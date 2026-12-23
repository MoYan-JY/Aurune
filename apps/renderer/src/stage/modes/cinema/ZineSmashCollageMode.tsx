// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { SpringCameraRig } from '../../core/springCameraRig';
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
  drawGlyphAfterimageStack,
  drawHdrGlyphImage,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
} from './glyphFxEngine';
import {
  buildZineCollageWorld,
  classifySyllableWeight,
  opticalDecayTail,
  quinticEaseOut,
  resolveLineChoreography,
  type ZineWorldNode,
} from './v29UnleashedKernels';
import {
  drawGildedTornSticker,
  drawSustainedSyllableHalo,
  drawUnleashedInterludeShowcase,
} from './v29UnleashedEngine';

const ZINE_TRAIL_PALETTE = ['#46ecff', '#c86cff', '#ffd86e', '#ffffff'] as const;

/**
 * v2.9 Kinetic Unleashed 02 · 流金潮壁 (`zine_smash_collage`)
 * Luxury tilted collage poster wall (-18°..+20°) + silky coaster camera swoops +
 * per-glyph quintic bounce (-36px / 1.48x / ±14°) + gilded torn-edge inverted sticker plates + 4-layer trails!
 */
export const ZineSmashCollageMode: React.FC<StageModeRendererProps> = (props) => {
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
    const camera = new SpringCameraRig('bouncy');
    const atlas = new GlyphAtlasCache(220);
    const scratch = new GlyphInteriorMaskScratch(256);
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };

    let wallKey = '';
    let wallNodes: ZineWorldNode[] = [];
    let lastLineIdx = -999;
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

      const nextWallKey = `${lyric.trackId}:${lyric.lines.length}`;
      if (nextWallKey !== wallKey) {
        wallKey = nextWallKey;
        wallNodes = buildZineCollageWorld(
          lyric.lines.length > 0 ? lyric.lines : [{ text: lyric.trackTitle || 'AURUNE' }],
          [`AURUNE // ${lyric.trackArtist || 'LIVE'}`, `ISSUE NO.${String(lyric.lines.length).padStart(2, '0')}`]
        );
        lastLineIdx = -999;
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // L0: Rich obsidian silk editorial backdrop + subtle diagonal gilded foil bands
      drawLiquidSilkBackdrop(ctx, w, h, timeSec, pal, audio, {
        transparentBg: p.transparentBg,
        intensity: p.tuning.intensity * 0.8,
        ridgeHighlight: 0.62,
      });

      if (!p.showLyrics || !lyric.activeLine || lyric.charStates.length === 0) {
        drawUnleashedInterludeShowcase(ctx, w, h, lyric.trackTitle, lyric.trackArtist, timeSec, pal.accentHex, lyric.fontCss, 'zine');
        ctx.restore();
        if (overrideTimeSec === undefined && p.surface !== 'video_export') {
          rafId = requestAnimationFrame(renderFrame);
        }
        return;
      }

      const activeIdx = Math.max(0, lyric.activeIdx);
      const choreo = resolveLineChoreography(activeIdx, lyric.activeText, lyric.charStates.length, lyric.isChorus);
      const activeWallNode =
        wallNodes.find((n) => !n.isPullQuote && n.lineIndex === activeIdx) ?? wallNodes[0];
      const lineAgeSec = Math.max(0, (lyric.effectiveMs - lyric.activeLine.startMs) / 1000);

      // 4 coprime coaster camera moves (pull-back swoop / slanted rail / twist push / diagonal cut)
      const camSafety = { motion: p.motion, reducedMotion, maxDutchRollDeg: 22 };
      const targetAngle = reducedMotion ? 0 : activeWallNode.angleRad * 0.55;
      const swoopDip = lineAgeSec < 0.34 ? Math.sin(clamp01(lineAgeSec / 0.34) * Math.PI) * (choreo.cameraMove === 0 ? -0.18 : 0.14) : 0;
      const targetZoom = 1.0 + swoopDip + audio.chorusEnergy * 0.015;

      if (activeIdx !== lastLineIdx) {
        if (lastLineIdx !== -999 && !reducedMotion && !isDeterministic) {
          camera.applyImpulse(
            {
              posVel: [choreo.entrySide * 220, choreo.tiltSign * 95, 0],
              zoomVel: choreo.cameraMove === 0 ? -0.8 : 0.55,
              rollVel: choreo.tiltSign * 0.42,
            },
            camSafety
          );
        }
        lastLineIdx = activeIdx;
      }

      camera.setTarget(
        {
          pos: [activeWallNode.worldX, activeWallNode.worldY, 0],
          zoom: targetZoom,
          rollRad: -targetAngle,
          mode: 'bouncy',
        },
        camSafety
      );

      let cam = camera.state;
      if (isDeterministic) {
        const prevNode = wallNodes.find((n) => !n.isPullQuote && n.lineIndex === activeIdx - 1);
        const t = quinticEaseOut(clamp01(lineAgeSec / 0.38));
        const px = prevNode ? prevNode.worldX : activeWallNode.worldX;
        const py = prevNode ? prevNode.worldY : activeWallNode.worldY;
        const pr = prevNode && !reducedMotion ? -prevNode.angleRad * 0.55 : -targetAngle;
        cam = {
          ...camera.state,
          pos: [px + (activeWallNode.worldX - px) * t, py + (activeWallNode.worldY - py) * t, 0],
          zoom: targetZoom,
          rollRad: pr + (-targetAngle - pr) * t,
        };
      } else {
        cam = camera.step(dtSec > 0 ? dtSec : 0.0001, camSafety);
        if (dtSec <= 0) {
          for (let s = 0; s < 14; s++) cam = camera.step(0.08, camSafety);
        }
      }

      // Layer 1 (0.55x Parallax): Flowing luxury gilded diagonal ribbon + neighboring zine pull-quotes
      ctx.save();
      ctx.translate(rect.cx, rect.cy);
      ctx.rotate(cam.rollRad * 0.65);
      ctx.scale(cam.zoom * 0.94, cam.zoom * 0.94);
      ctx.translate(-cam.pos[0] * 0.55, -cam.pos[1] * 0.55);

      // Luminous silk stream weaving through poster anchors
      ctx.strokeStyle = hexToRgba(pal.accentHex, 0.24 + chorusBoost * 0.16);
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      const nonPq = wallNodes.filter((n) => !n.isPullQuote);
      for (let i = 0; i < nonPq.length; i++) {
        const nx = nonPq[i].worldX * 0.55;
        const ny = nonPq[i].worldY * 0.55;
        if (i === 0) ctx.moveTo(nx, ny);
        else {
          const prev = nonPq[i - 1];
          ctx.quadraticCurveTo((prev.worldX * 0.55 + nx) * 0.5, prev.worldY * 0.55 - 80, nx, ny);
        }
      }
      ctx.stroke();

      // Giant tilted hollow Pull-Quotes & neighboring magazine headlines
      for (let i = 0; i < wallNodes.length; i++) {
        const wn = wallNodes[i];
        if (!wn.isPullQuote && wn.lineIndex === activeIdx) continue;
        const dx = wn.worldX * 0.55 - cam.pos[0] * 0.55;
        const dy = wn.worldY * 0.55 - cam.pos[1] * 0.55;
        if (Math.hypot(dx, dy) > Math.max(w, h) * 1.15) continue;

        ctx.save();
        ctx.translate(wn.worldX * 0.55, wn.worldY * 0.55);
        ctx.rotate(wn.angleRad);
        const fPx = Math.round(52 * wn.scale);
        ctx.font = `900 ${fPx}px ${lyric.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = hexToRgba(wn.isPullQuote ? pal.accentHex : '#e0e8f8', wn.isPullQuote ? 0.13 : 0.16);
        ctx.lineWidth = 1.6;
        ctx.strokeText(wn.text.slice(0, 10), 0, 0);
        ctx.restore();
      }
      ctx.restore();

      // Layer 2: Active Line — Luxury Zine Collage Layout (strictly inside SafeStageRect, non-repeating template!)
      const templates: readonly GlyphLayoutTemplate[] = [
        'diagonal_slash',
        'pv_template',
        'staircase',
        'split_dual',
        'organic_horiz',
      ];
      const template = choreo.isShortHeroLine ? 'pv_template' : templates[choreo.layoutVariant];
      const basePx = Math.round(
        Math.min(rect.width * (rect.isPortrait ? 0.145 : 0.088), rect.height * 0.22) *
          p.tuning.fontScale *
          (choreo.isShortHeroLine ? 1.24 : 1.0)
      );
      const bucket = pickGlyphSizeBucket(basePx, p.qualityTier);
      const assets = lyric.charStates.map((cs) => atlas.get(cs.char, lyric.fontCss, bucket, '800'));

      const layout = computeGlyphLineLayout(lyric.charStates, rect, {
        template,
        lineIndex: activeIdx,
        variant: choreo.layoutVariant,
        baseFontPx: basePx,
        slashAngleRad: choreo.tiltSign * (11 * Math.PI) / 180,
        scaleJitter: 0.22,
        posJitterPx: 14,
        letterGapEm: 0.12,
        heroScale: 1.55,
        advanceRatios: assets.map((a) => a.advanceRatio),
      });

      const drawOrder: number[] = [];
      const activeOrder: number[] = [];
      for (let i = 0; i < layout.boxes.length; i++) {
        const cs = layout.boxes[i].state;
        if (cs.isActive || cs.onsetPulse01 > 0.08) activeOrder.push(i);
        else drawOrder.push(i);
      }
      drawOrder.push(...activeOrder);

      // Subtle tilted golden-foil editorial stripe behind active phrase
      ctx.save();
      ctx.translate(rect.cx, rect.cy);
      ctx.rotate(reducedMotion ? 0 : choreo.tiltSign * 0.065);
      const stripeH = Math.max(12, layout.effectiveBasePx * 0.24);
      const stripeGrad = ctx.createLinearGradient(-rect.width * 0.5, 0, rect.width * 0.5, 0);
      stripeGrad.addColorStop(0, 'rgba(255,255,255,0)');
      stripeGrad.addColorStop(0.25, hexToRgba(pal.accentHex, 0.16 + chorusBoost * 0.12));
      stripeGrad.addColorStop(0.75, hexToRgba('#ffd872', 0.18 + chorusBoost * 0.12));
      stripeGrad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = stripeGrad;
      ctx.fillRect(-rect.width * 0.52, -stripeH * 0.5, rect.width * 1.04, stripeH);
      ctx.restore();

      const stickerColors = ['#f8f7f2', pal.accentHex, '#ffd670'] as const;

      // Pass 1 (Underlay): Gilded Torn-Edge Slanted Sticker Plates so adjacent letters NEVER occlude each other!
      for (let ord = 0; ord < drawOrder.length; ord++) {
        const i = drawOrder[ord];
        const box = layout.boxes[i];
        const cs = box.state;
        if (!box.char.trim()) continue;
        const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
        if (!cs.isActive && !cs.isSung && sinceIgnite < 0) continue;

        const entry = evalGlyphEntryEase(lineAgeSec, i, 0.34, 'back');
        const weight = classifySyllableWeight(Math.max(40, cs.endMs - cs.startMs));
        const bounceTail = opticalDecayTail(sinceIgnite, 0.028, 0.28);
        const popY = -36 * bounceTail * (weight.tier === 'rapid' ? 0.58 : 1.0);
        const popScale = 1 + (weight.scaleMul - 1) * bounceTail;
        const headTilt = (reducedMotion ? 0 : ((i % 2 === 0 ? 1 : -1) * 14 * Math.PI) / 180) * bounceTail;
        const stickerAlpha = cs.isActive ? 0.96 : box.isHero || chorusBoost > 0.2 ? 0.88 : 0.72;
        const stickerHex = stickerColors[(activeIdx + i) % 3];
        const cardW = Math.max(box.advancePx * 1.24, box.fontPx * 0.56);
        const cardH = box.fontPx * 1.14;
        const entryOffX = choreo.entrySide * 110 * (1 - entry);

        ctx.save();
        ctx.translate(box.x + entryOffX, box.y + popY + (1 - entry) * 42 * choreo.tiltSign);
        ctx.rotate(box.baseRot + headTilt);
        ctx.scale(popScale, popScale);
        drawGildedTornSticker(
          ctx,
          cardW,
          cardH,
          activeIdx * 41 + i * 17,
          stickerHex,
          '#ffd87a',
          stickerAlpha * clamp01(entry),
          clamp01(sinceIgnite / 0.38)
        );
        ctx.restore();
      }

      // Pass 2 (Foreground): Colored 4-layer trails + ultra-sharp inverted obsidian / HDR glyph ink!
      for (let ord = 0; ord < drawOrder.length; ord++) {
        const i = drawOrder[ord];
        const box = layout.boxes[i];
        const cs = box.state;
        const asset = assets[i];
        if (!box.char.trim()) continue;

        const entry = evalGlyphEntryEase(lineAgeSec, i, 0.34, 'back');
        const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
        const weight = classifySyllableWeight(Math.max(40, cs.endMs - cs.startMs));
        const entryOffX = choreo.entrySide * 110 * (1 - entry);
        const entryOffY = choreo.tiltSign * 42 * (1 - entry);

        if (!cs.isActive && !cs.isSung && sinceIgnite < 0) {
          ctx.save();
          ctx.translate(box.x + entryOffX, box.y + entryOffY);
          ctx.rotate(box.baseRot + choreo.tiltSign * 0.09);
          drawHdrGlyphImage(ctx, asset, 'outline', 0, 0, box.fontPx, {
            alpha: 0.38 * clamp01(entry),
            tintHex: '#e2ecfa',
            scratch,
          });
          ctx.restore();
          continue;
        }

        const bounceTail = opticalDecayTail(sinceIgnite, 0.028, 0.28);
        const popY = -36 * bounceTail * (weight.tier === 'rapid' ? 0.58 : 1.0);
        const popScale = 1 + (weight.scaleMul - 1) * bounceTail;
        const headTilt = (reducedMotion ? 0 : ((i % 2 === 0 ? 1 : -1) * 14 * Math.PI) / 180) * bounceTail;
        const gx = box.x + entryOffX;
        const gy = box.y + popY + entryOffY;

        // 4-layer silky colored motion trails during bounce
        if (bounceTail > 0.08 && !reducedMotion) {
          drawGlyphAfterimageStack(
            ctx,
            asset,
            box.fontPx,
            Math.min(4, weight.trailCount),
            (frac) => ({
              x: gx - frac * 14 * choreo.entrySide,
              y: gy + frac * 22,
              scaleX: popScale * (1 - frac * 0.08),
              scaleY: popScale * (1 - frac * 0.08),
              rotRad: box.baseRot + headTilt * (1 - frac * 0.35),
            }),
            ZINE_TRAIL_PALETTE,
            bounceTail * 0.72 * p.tuning.glow,
            scratch
          );
        }

        // Sustained long-syllable gilded orbiting silk halo (>460ms)
        if (weight.tier === 'sustained' && sinceIgnite > 0.14 && (cs.isActive || sinceIgnite < 1.1)) {
          drawSustainedSyllableHalo(ctx, gx, gy, box.fontPx * 0.62, sinceIgnite - 0.14, '#ffd872', p.tuning.glow);
        }

        // Razor-sharp inverted obsidian ink sitting atop the gilded torn-edge sticker!
        ctx.save();
        ctx.translate(gx, gy);
        ctx.rotate(box.baseRot + headTilt);
        ctx.scale(popScale, popScale);
        drawHdrGlyphImage(ctx, asset, 'fill', 0, 0, box.fontPx, {
          alpha: clamp01(entry),
          tintHex: '#0a0c14',
          scratch,
        });
        ctx.restore();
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
      data-testid="stage-mode-zine-smash-collage"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
