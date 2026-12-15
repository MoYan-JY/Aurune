// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import {
  drawCoverFit,
  resizeCanvasToParent,
  useCachedCoverImage,
} from '../../backgrounds/bgLayerTypes';
import { hexToRgb } from '../../../utils/coverPalette';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from '../lyricLayerTypes';
import {
  AudioEnvelopeFilter,
  SpringCameraRig,
  createSeededRng,
  evaluateTokenStates,
  fitCameraToBBox,
  hashLayoutSeed,
  packLyricTokens,
  tokenizeSampledLyricState,
  type LyricToken,
  type PackedLyricLayout,
} from '../../core';
import {
  computeZineCardStyle,
  generateTornPaperContour,
  quantizeStopMotionTime,
  type TornPoint,
} from '../phase1Kernels';

function tracePolygon(ctx: CanvasRenderingContext2D, pts: readonly TornPoint[]): void {
  if (pts.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.closePath();
}

/**
 * lyric_zine_collage — Aurune 方案 17「剪报拼贴 · Dadaist Zine Collage」
 * 10fps global stop-motion quantized clock + multi-font colored torn-paper cutouts +
 * procedural 1D-noise torn edges + fluorescent marker highlight swipe + Risograph duotone cover patches.
 */
export const ZineCollageLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const risoCanvas = document.createElement('canvas');
    risoCanvas.width = 256;
    risoCanvas.height = 256;

    const audioFilter = new AudioEnvelopeFilter();
    const cameraRig = new SpringCameraRig('cut');

    let rafId = 0;
    let simSec = 0;
    let lastTs = performance.now();
    let lastStopTick = -1;
    let lastSizeKey = '';
    let lastStyleKey = '';
    let cachedLineKey = '';
    let cachedTokens: LyricToken[] = [];
    let cachedLayout: PackedLyricLayout | null = null;
    let cachedContours: TornPoint[][] = [];
    let cachedRisoKey = '';
    let hasRisoCover = false;
    let coverPatchSeed = 1;
    let prevSnare = 0;

    const buildRisographCover = (img: HTMLImageElement | null, accentHex: string, _inkHex: string) => {
      if (!img || !img.complete || img.naturalWidth <= 0) {
        hasRisoCover = false;
        return;
      }
      const rctx = risoCanvas.getContext('2d');
      if (!rctx) return;
      try {
        rctx.clearRect(0, 0, risoCanvas.width, risoCanvas.height);
        // Preserve authentic full-color album artwork cleanly (never wipe light/pastel covers to flat yellow!)
        drawCoverFit(rctx, img, 0, 0, risoCanvas.width, risoCanvas.height);
        // Whisper-light warm editorial paper print wash so the photo integrates organically with torn zine paper
        const [ar, ag, ab] = hexToRgb(accentHex);
        rctx.save();
        rctx.globalCompositeOperation = 'soft-light';
        rctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 0.14)`;
        rctx.fillRect(0, 0, risoCanvas.width, risoCanvas.height);
        rctx.restore();
        hasRisoCover = true;
      } catch {
        hasRisoCover = false;
      }
    };

    const renderFrame = (forcedSec?: number) => {
      const p = latestRef.current;
      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'typography');
      const now = performance.now();
      const dt = forcedSec !== undefined ? 1 / 60 : Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const reducedMotion = p.qualityTier === 'still' || p.motion <= 0.2;
      const motionFactor = p.qualityTier === 'still' ? 0 : Math.max(0.15, p.motion);
      simSec = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? simSec + dt * motionFactor : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (!p.showLyrics) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        lastStopTick = -1;
        return;
      }

      // Global 10fps stop-motion clock quantization (1/6 repaint load vs 60fps; smooth when reducedMotion)
      const tStop = reducedMotion ? t : quantizeStopMotionTime(t, 10);
      const stopTick = Math.round(tStop * 10);

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const fsScale = p.fontScale ?? 1;
      const baseHeroPx = Math.round(Math.min(126, Math.max(52, width * 0.072)) * fsScale);
      const lineKey = `${sampled.activeIdx}|${sampled.activeText}|${baseHeroPx}|${sampled.timingRev}|${sampled.fontKey}`;
      const lineChanged = lineKey !== cachedLineKey || !cachedLayout;
      const sizeKey = `${width}x${height}@${dpr}`;
      const sizeChanged = sizeKey !== lastSizeKey;
      const coverImgPre = useCachedCoverImage(p.coverImageUrl || '');
      const styleKey = `${p.lightSurface ? 'L' : 'D'}|${p.themeAccent}|${p.coverImageUrl || ''}|${coverImgPre?.complete ? '1' : '0'}|${p.qualityTier}|${sampled.translation}`;
      const styleChanged = styleKey !== lastStyleKey;

      // Skip redundant redraws between 10fps stop-motion ticks unless line, viewport size, or theme style changed
      if (
        !reducedMotion &&
        forcedSec === undefined &&
        !lineChanged &&
        !sizeChanged &&
        !styleChanged &&
        stopTick === lastStopTick
      ) {
        return;
      }
      lastStopTick = stopTick;
      lastSizeKey = sizeKey;
      lastStyleKey = styleKey;

      const stems = forcedSec !== undefined ? null : p.sampleStemEnergies();
      const audio = audioFilter.update({
        timeSec: t,
        dtSec: reducedMotion ? dt : Math.max(dt, 0.1),
        bpm: p.bpm,
        chorusEnergy: p.chorusEnergy,
        stems,
        deterministicSynthetic: forcedSec !== undefined || p.surface === 'video_export',
      });

      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);

      // Update Risograph duotone album cover cache when cover or accent changes
      const coverImg = useCachedCoverImage(p.coverImageUrl || '');
      const risoKey = `${p.coverImageUrl || ''}|${coverImg?.complete ? '1' : '0'}|${ink.accent}`;
      if (risoKey !== cachedRisoKey) {
        cachedRisoKey = risoKey;
        buildRisographCover(coverImg, ink.accent, '#191716');
      }

      if (audio.snareImpulse > 0.62 && prevSnare <= 0.62 && !reducedMotion) {
        coverPatchSeed += 1;
      }
      prevSnare = audio.snareImpulse;

      if (lineChanged) {
        cachedLineKey = lineKey;
        cachedTokens = tokenizeSampledLyricState(sampled, { chorusEnergy: audio.chorusEnergy });
        cachedLayout = packLyricTokens(cachedTokens, {
          lineIndex: Math.max(0, sampled.activeIdx),
          lineText: sampled.activeText,
          baseHeroFontPx: baseHeroPx,
          fontFamily: sampled.fontCss,
          allowVertical: true,
        });
        cachedContours = cachedLayout.boxes.map((box, idx) =>
          generateTornPaperContour(
            box.width + 26,
            box.height + 18,
            hashLayoutSeed(idx, `${cachedLayout!.seed}`),
            4.2,
            9
          )
        );

        const fit = fitCameraToBBox(cachedLayout.unionBBox, width, height, 0.68);
        const jumpSign = (cachedLayout.seed & 1) === 0 ? 1 : -1;
        cameraRig.setTarget(
          {
            pos: fit.targetPos,
            zoom: fit.targetZoom * (audio.chorusEnergy > 0.65 && !reducedMotion ? 1.07 : 1.0),
            rollRad: reducedMotion ? 0 : jumpSign * ((3.5 * Math.PI) / 180),
            mode: reducedMotion ? 'smooth' : 'cut',
          },
          { reducedMotion, motion: p.motion }
        );
        if (forcedSec !== undefined || !reducedMotion) {
          cameraRig.snapToTarget();
        }
      } else if (sizeChanged && cachedLayout) {
        const fit = fitCameraToBBox(cachedLayout.unionBBox, width, height, 0.68);
        cameraRig.setTarget({ pos: fit.targetPos, zoom: fit.targetZoom }, { reducedMotion, motion: p.motion });
        if (!reducedMotion) cameraRig.snapToTarget();
      }

      const cam = cameraRig.step(dt, { reducedMotion, motion: p.motion });
      const layout = cachedLayout;
      if (!layout || layout.boxes.length === 0) return;

      const tokenStates = evaluateTokenStates(cachedTokens, sampled.effectiveMs, 260);
      const microRng = createSeededRng(hashLayoutSeed(Math.floor(tStop * 8), String(layout.seed)));

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      // 1) Risograph Duotone Album Cover Collage Patches (snap-cut on snare/chorus)
      if (hasRisoCover && p.qualityTier !== 'eco') {
        const patchCount = audio.chorusEnergy > 0.6 ? 2 : 1;
        const patchRng = createSeededRng(hashLayoutSeed(coverPatchSeed, String(layout.seed)));
        for (let k = 0; k < patchCount; k++) {
          const pw = Math.min(200, width * 0.16);
          const ph = pw * 0.85;
          const px = k === 0 ? width * (0.14 + patchRng() * 0.08) : width * (0.78 + patchRng() * 0.08);
          const py = k === 0 ? height * (0.24 + patchRng() * 0.14) : height * (0.64 + patchRng() * 0.12);
          const tilt = (patchRng() - 0.5) * 0.24;
          const contour = generateTornPaperContour(pw, ph, hashLayoutSeed(k + 91, String(coverPatchSeed)), 5.0, 8);

          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(tilt);
          // Hard graphic shadow (zero ctx.shadowBlur!)
          ctx.save();
          ctx.translate(7, 8);
          tracePolygon(ctx, contour);
          ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
          ctx.fill();
          ctx.restore();

          // White torn border + clipped Risograph cover
          tracePolygon(ctx, contour);
          ctx.fillStyle = '#f5f1e6';
          ctx.fill();
          ctx.save();
          ctx.clip();
          ctx.drawImage(risoCanvas, -pw * 0.5 + 4, -ph * 0.5 + 4, pw - 8, ph - 8);
          ctx.restore();

          // Translucent masking tape across top corner
          ctx.fillStyle = 'rgba(246, 236, 198, 0.52)';
          ctx.rotate(-0.22);
          ctx.fillRect(-pw * 0.28, -ph * 0.54, pw * 0.56, 14);
          ctx.restore();
        }
      }

      // 2) Apply Zine discrete jump-cut camera transform
      ctx.save();
      ctx.translate(width * 0.5, height * 0.5);
      ctx.rotate(cam.rollRad);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.pos[0], -cam.pos[1]);

      // 3) Render each lyric token as a handmade torn-paper Zine cutout
      for (let i = 0; i < layout.boxes.length; i++) {
        const box = layout.boxes[i];
        const st = tokenStates[i];
        const contour = cachedContours[i];
        if (!st || !contour) continue;

        const isActivated = st.isActive || st.isSung;
        // Stop-motion 2-frame hard slap-on entrance (or smooth fade under reducedMotion)
        let alpha = 1;
        let popScale = 1;
        if (!isActivated) {
          alpha = reducedMotion ? 0.28 + st.anticipationProgress * 0.2 : st.anticipationProgress > 0.35 ? 0.32 : 0.08;
        } else if (reducedMotion) {
          alpha = Math.min(1, 0.45 + (st.sinceActivationMs / 240) * 0.55);
        } else if (st.sinceActivationMs < 180) {
          popScale = st.sinceActivationMs < 90 ? 1.14 : 0.97;
        }
        if (alpha <= 0.05) continue;

        const cardStyle = computeZineCardStyle(i, box.token.tier, layout.seed, p.lightSurface);
        // 8fps handmade stop-motion micro jitter (±0.8°, ±1.5px), zeroed when reducedMotion
        const jx = reducedMotion ? 0 : (microRng() - 0.5) * 3.0;
        const jy = reducedMotion ? 0 : (microRng() - 0.5) * 3.0;
        const jRot = reducedMotion ? 0 : ((microRng() - 0.5) * 1.6 * Math.PI) / 180;

        ctx.save();
        ctx.translate(box.centerX + jx, box.centerY + jy);
        ctx.rotate(cardStyle.tiltRad + jRot);
        if (popScale !== 1) ctx.scale(popScale, popScale);
        ctx.globalAlpha = alpha;

        // Hard offset paper cutout shadow (solid polygon — zero shadowBlur!)
        ctx.save();
        ctx.translate(5, 6);
        tracePolygon(ctx, contour);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
        ctx.fill();
        ctx.restore();

        // Torn paper base card + subtle white rough rim
        tracePolygon(ctx, contour);
        ctx.fillStyle = cardStyle.paperBg;
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 252, 244, 0.55)';
        ctx.lineWidth = 1.6;
        ctx.stroke();

        // Fluorescent highlighter swipe across newly sung / active token (160ms stroke)
        if (isActivated) {
          const swipeP = reducedMotion ? 1 : Math.max(0, Math.min(1, st.sinceActivationMs / 160));
          if (swipeP > 0.02) {
            ctx.fillStyle = cardStyle.highlighterColor;
            const hlW = box.width * 0.94 * swipeP;
            const hlH = box.direction === 'vertical' ? box.height * 0.88 : box.fontSizePx * 0.42;
            if (box.direction === 'vertical') {
              ctx.fillRect(-box.width * 0.25, -box.height * 0.44, box.width * 0.5, hlH * swipeP);
            } else {
              ctx.fillRect(-box.width * 0.47, box.fontSizePx * 0.04, hlW, hlH);
            }
          }
        }

        // Mixed Zine typography (horizontal or vertical), honoring user lyric font selection
        ctx.font = `${cardStyle.fontWeight} ${Math.round(box.fontSizePx)}px ${sampled.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const drawGlyph = (text: string, x: number, y: number) => {
          if (cardStyle.hollowOutline) {
            ctx.strokeStyle = cardStyle.inkColor;
            ctx.lineWidth = Math.max(2, box.fontSizePx * 0.045);
            ctx.strokeText(text, x, y);
          } else {
            ctx.fillStyle = cardStyle.inkColor;
            ctx.fillText(text, x, y);
          }
        };

        if (box.direction === 'vertical') {
          const chars = Array.from(box.token.text);
          const stepY = box.fontSizePx * 1.06;
          const startY = -((chars.length - 1) * stepY) * 0.5;
          for (let c = 0; c < chars.length; c++) {
            drawGlyph(chars[c], 0, startY + c * stepY);
          }
        } else {
          drawGlyph(box.token.text, 0, 1);
        }

        // Translucent adhesive tape strip across top edge
        if (cardStyle.hasTape) {
          ctx.save();
          ctx.translate(0, -box.height * 0.5 - 6);
          ctx.rotate(cardStyle.tapeAngleRad);
          ctx.fillStyle = 'rgba(244, 236, 206, 0.48)';
          ctx.fillRect(-26, -7, 52, 14);
          ctx.restore();
        }

        ctx.restore();
      }

      ctx.restore(); // End camera transform

      // Optional translation pasted on a clean inverted newsprint strip at bottom
      if (sampled.translation) {
        const transPx = Math.max(15, Math.round(18 * fsScale));
        ctx.save();
        ctx.font = `600 ${transPx}px ${sampled.fontCss}`;
        const tw = Math.min(width * 0.78, ctx.measureText(sampled.translation).width + 28);
        const ty = height - 56;
        ctx.translate(width * 0.5, ty);
        ctx.rotate(-0.012);
        ctx.fillStyle = '#181716';
        ctx.fillRect(-tw * 0.5, -transPx * 0.75, tw, transPx * 1.5);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#f8f4ea';
        ctx.fillText(sampled.translation, 0, 1, tw - 16);
        ctx.restore();
      }

      ctx.restore();
    };

    const pauseGate = { painted: false, sig: '' };
    const loop = () => {
      const p = latestRef.current;
      if (p.active && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (shouldSkipPausedLyricLayerFrame(canvasRef.current, p, pauseGate)) return;
        renderFrame();
      }
    };

    const onExportFrame = (ev: Event) => {
      const detail = (ev as CustomEvent<{ clockMs?: number }>).detail;
      renderFrame((detail?.clockMs ?? 0) / 1000);
    };

    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);
    renderFrame();
    if (latestRef.current.active && latestRef.current.surface !== 'video_export') {
      rafId = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
      risoCanvas.width = 0;
      risoCanvas.height = 0;
    };
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="lyric-layer-zine-collage"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
