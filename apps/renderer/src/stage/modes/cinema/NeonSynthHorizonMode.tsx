// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { createSeededRng } from '../../core/layoutPacker';
import { evaluateTokenStates, tokenizeLyricLine } from '../../core/lyricTokenEngine';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01, easeOutExpo } from './cinemaModeKernels';
import {
  buildCinemaPalette,
  drawCinemaWhisperPreview,
  drawSoftLuminousText,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';
import {
  computeSynthSunSlices,
  computeVhsTrackingOffsetPx,
  generateSynthMountainProfile,
  projectSynthGridPoint,
} from './v27StageKernels';

/**
 * v2.7 Cinema Stage Mode 05: `neon_synth_horizon` (落日公路 · 蒸汽波地平线)
 * - Background: 80s Retrowave infinite 3D perspective magenta/electric-cyan neon grid highway
 *   + horizontally sliced blazing sunset disc + dual bass-reactive low-poly wireframe mountain
 *   ranges flanking the highway.
 * - Typography: Italic liquid-chrome metallic specular typography + dual magenta/cyan neon
 *   outlines zooming forward down the perspective road, with beat-triggered VHS horizontal
 *   tracking glitch (automatically disabled in low-motion mode).
 * - VFX & Ornaments: Horizon heat shimmer, fine CRT scanlines, twinkling deep-space stars,
 *   and chorus warp-speed light streaks.
 */
export const NeonSynthHorizonMode: React.FC<StageModeRendererProps> = (props) => {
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
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let rafId = 0;

    const rng = createSeededRng(270505);
    const stars = Array.from({ length: 72 }, () => ({
      nx: rng(),
      ny: rng() * 0.52,
      r: 0.7 + rng() * 1.5,
      phase: rng() * Math.PI * 2,
    }));
    const speedLines = Array.from({ length: 18 }, () => ({
      angle: -Math.PI * 0.85 + rng() * Math.PI * 0.7,
      offset: rng(),
      len: 42 + rng() * 90,
    }));

    const render = (nowMs: number) => {
      const p = propsRef.current;
      if (!p.active) return;
      if (shouldSkipCinemaFrame(p.surface, p.qualityTier, nowMs, lastPaintedRef, true)) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const { w, h, dpr } = syncCanvasSize(canvas, p.qualityTier, p.surface);
      const motionScale = p.motion <= 0.25 ? 0.2 : Math.min(1.5, p.motion);
      const { timeSec, dtSec } = resolveCinemaFrameTime(
        p.surface,
        p.clock,
        nowMs,
        lastNowRef,
        simElapsedRef,
        p.tuning.speed * (p.motion <= 0.25 ? 0.45 : 1)
      );
      const audio = sampleCinemaAudio(audioFilter, timeSec, dtSec, p.chorusActive, p.tuning.intensity, p.surface);
      const lyricState = sampleStageModeLyrics(p, timeSec);
      const pal = buildCinemaPalette(p.themeAccent);

      const horizonY = h * 0.53;
      const sunR = Math.min(w, h) * 0.21;
      const sunCy = horizonY - sunR * 0.34;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // 1. Background: Retrowave Night Sky, Twinkling Stars, Striped Sunset, Wireframe Mountains & 3D Highway Grid
      if (!p.transparentBg) {
        const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
        skyGrad.addColorStop(0, '#090314');
        skyGrad.addColorStop(0.55, '#1c0736');
        skyGrad.addColorStop(0.85, '#4c0d52');
        skyGrad.addColorStop(1, '#8c1d64');
        ctx.fillStyle = skyGrad;
        ctx.fillRect(0, 0, w, horizonY + 2);

        const groundGrad = ctx.createLinearGradient(0, horizonY, 0, h);
        groundGrad.addColorStop(0, '#18052c');
        groundGrad.addColorStop(0.45, '#0b0318');
        groundGrad.addColorStop(1, '#04010a');
        ctx.fillStyle = groundGrad;
        ctx.fillRect(0, horizonY, w, h - horizonY);

        // Deep-space twinkling starfield above horizon
        const starCount = p.qualityTier === 'eco' ? 28 : stars.length;
        for (let i = 0; i < starCount; i++) {
          const s = stars[i];
          const tw = 0.35 + 0.65 * Math.abs(Math.sin(timeSec * 1.9 + s.phase));
          ctx.fillStyle = `rgba(232, 240, 255, ${(tw * 0.78).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(s.nx * w, s.ny * h, s.r, 0, Math.PI * 2);
          ctx.fill();
        }

        // Blazing horizontally sliced Retrowave sun
        ctx.save();
        ctx.beginPath();
        ctx.arc(w * 0.5, sunCy, sunR, 0, Math.PI * 2);
        ctx.clip();

        const sunGrad = ctx.createLinearGradient(0, sunCy - sunR, 0, sunCy + sunR);
        sunGrad.addColorStop(0, '#fff27a');
        sunGrad.addColorStop(0.42, '#ff7a36');
        sunGrad.addColorStop(0.76, '#ff2a85');
        sunGrad.addColorStop(1, '#8c1496');
        ctx.fillStyle = sunGrad;

        const slices = computeSynthSunSlices(sunCy, sunR, timeSec * motionScale, 9);
        for (const sl of slices) {
          ctx.fillRect(w * 0.5 - sunR - 2, sl.yTop, sunR * 2 + 4, sl.yBottom - sl.yTop);
        }
        ctx.restore();

        // Horizon atmospheric magenta-cyan bloom band
        const haze = ctx.createRadialGradient(w * 0.5, horizonY, sunR * 0.2, w * 0.5, horizonY, w * 0.55);
        haze.addColorStop(0, `rgba(255, 68, 168, ${(0.34 + audio.bass * 0.22).toFixed(3)})`);
        haze.addColorStop(0.55, 'rgba(66, 218, 255, 0.12)');
        haze.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = haze;
        ctx.fillRect(0, horizonY - sunR, w, sunR * 2);

        // Bass-reactive flanking low-poly wireframe mountains (left & right shoulders)
        const mountainSegs = p.qualityTier === 'eco' ? 8 : 14;
        for (const side of ['left', 'right'] as const) {
          const ridge = generateSynthMountainProfile(side, timeSec * motionScale, audio.bass, mountainSegs);
          const maxPeakH = h * 0.22;
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(side === 'left' ? 0 : w, horizonY);
          for (const v of ridge) {
            ctx.lineTo(v.nx * w, horizonY - v.heightNorm * maxPeakH);
          }
          ctx.lineTo(side === 'left' ? w * 0.44 : w * 0.56, horizonY);
          ctx.closePath();
          ctx.fillStyle = '#120526';
          ctx.fill();
          ctx.strokeStyle = side === 'left' ? 'rgba(255, 66, 178, 0.78)' : 'rgba(56, 236, 255, 0.78)';
          ctx.lineWidth = 1.6;
          ctx.stroke();

          // Internal wireframe triangulation struts
          ctx.strokeStyle = 'rgba(168, 92, 255, 0.32)';
          ctx.lineWidth = 1;
          for (let i = 1; i < ridge.length - 1; i += 2) {
            const v = ridge[i];
            ctx.beginPath();
            ctx.moveTo(v.nx * w, horizonY - v.heightNorm * maxPeakH);
            ctx.lineTo(v.nx * w + (side === 'left' ? 24 : -24), horizonY);
            ctx.stroke();
          }
          ctx.restore();
        }

        // Infinite 3D Perspective Neon Highway Grid
        ctx.save();
        const zLines = p.qualityTier === 'eco' ? 10 : 18;
        const roadSpeed = (1.6 + audio.chorusEnergy * 1.4) * motionScale;
        const zScroll = (timeSec * roadSpeed) % 1;

        // Horizontal marching perspective cross-bars
        for (let i = 0; i < zLines; i++) {
          const z = 1.0 + (i + (1 - zScroll)) * 0.55;
          const leftPt = projectSynthGridPoint(-6.5, z, horizonY, h, w);
          const rightPt = projectSynthGridPoint(6.5, z, horizonY, h, w);
          if (leftPt.sy > h + 4) continue;
          const depthFade = clamp01(1 - (z - 1) / (zLines * 0.55));
          ctx.strokeStyle = `rgba(255, 58, 174, ${(0.18 + depthFade * 0.62).toFixed(3)})`;
          ctx.lineWidth = 0.8 + depthFade * 1.5;
          ctx.beginPath();
          ctx.moveTo(leftPt.sx, leftPt.sy);
          ctx.lineTo(rightPt.sx, rightPt.sy);
          ctx.stroke();
        }

        // Longitudinal radiating highway lanes
        const laneHalfCount = p.qualityTier === 'eco' ? 5 : 8;
        for (let lx = -laneHalfCount; lx <= laneHalfCount; lx++) {
          const nearPt = projectSynthGridPoint(lx * 0.75, 0.92, horizonY, h, w);
          const farPt = projectSynthGridPoint(lx * 0.75, 11.5, horizonY, h, w);
          const isCenterLane = Math.abs(lx) <= 1;
          ctx.strokeStyle = isCenterLane
            ? `rgba(62, 242, 255, ${(0.58 + audio.beatImpulse * 0.35).toFixed(3)})`
            : 'rgba(218, 66, 255, 0.42)';
          ctx.lineWidth = isCenterLane ? 1.8 : 1.1;
          ctx.beginPath();
          ctx.moveTo(farPt.sx, farPt.sy);
          ctx.lineTo(nearPt.sx, nearPt.sy);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 2. Chorus Warp-Speed Light Streaks radiating from horizon vanishing point
      if (p.chorusActive && motionScale > 0.2) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const sl of speedLines) {
          const prog = (timeSec * 1.65 * motionScale + sl.offset) % 1;
          const r0 = 70 + prog * Math.max(w, h) * 0.58;
          const r1 = r0 + sl.len * (0.4 + prog * 1.1);
          ctx.strokeStyle = `rgba(88, 242, 255, ${((1 - prog) * 0.36 * p.tuning.glow).toFixed(3)})`;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(w * 0.5 + Math.cos(sl.angle) * r0, horizonY + Math.sin(sl.angle) * r0);
          ctx.lineTo(w * 0.5 + Math.cos(sl.angle) * r1, horizonY + Math.sin(sl.angle) * r1);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 3. Typography: Italic Liquid-Chrome Metallic Specular + Magenta/Cyan Neon Outlines + VHS Beat Glitch
      if (p.showLyrics) {
        const tokens = tokenizeLyricLine(
          {
            startMs: lyricState.activeLine?.startMs ?? 0,
            endMs: lyricState.activeLine?.endMs ?? 4500,
            text: lyricState.activeText,
            isChorus: p.chorusActive,
            words: lyricState.activeLine?.words,
          },
          { lineIndex: Math.max(0, lyricState.activeIdx), chorusEnergy: audio.chorusEnergy }
        );
        const states = evaluateTokenStates(tokens, lyricState.effectiveMs, 200);
        const vhsShiftX = computeVhsTrackingOffsetPx(audio.beatImpulse, timeSec, motionScale);
        const basePx = Math.round(Math.min(w, h) * 0.082 * p.tuning.fontScale);

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const widths: number[] = [];
        let totalW = 0;
        for (const tok of tokens) {
          const px = Math.round(basePx * (tok.tier === 'hero' ? 1.38 : 1.0));
          ctx.font = `italic 900 ${px}px ${lyricState.fontCss}`;
          const tw = ctx.measureText(tok.text).width + px * 0.14;
          widths.push(tw);
          totalW += tw;
        }
        const fitScale = Math.min(1, (w * 0.86) / Math.max(1, totalW));

        ctx.translate(w * 0.5, horizonY + h * 0.14);
        ctx.scale(fitScale, fitScale);

        let cursorX = -totalW * 0.5;
        for (let i = 0; i < tokens.length; i++) {
          const tok = tokens[i];
          const st = states[i];
          const tw = widths[i];
          const isHero = tok.tier === 'hero';
          const px = Math.round(basePx * (isHero ? 1.38 : 1.0));
          const isLit = st.isActive || st.isSung;
          const zoomIn = isLit ? easeOutExpo(Math.min(1, st.sinceActivationMs / 240)) : 0;
          const scale = isLit ? 0.68 + zoomIn * 0.32 + (st.isActive ? 0.035 : 0) : 0.86;
          const zLiftY = isLit ? (1 - zoomIn) * -36 * motionScale : -18;

          ctx.save();
          ctx.translate(cursorX + tw * 0.5, zLiftY);
          ctx.scale(scale, scale);
          ctx.font = `italic 900 ${px}px ${lyricState.fontCss}`;

          if (isLit) {
            // Dual magenta/cyan neon offset edge outline (VHS tracking shimmer stays purely on decorative ghost strokes!)
            const ghostShift = vhsShiftX * 0.55;
            ctx.lineWidth = 3.2;
            ctx.strokeStyle = 'rgba(255, 42, 152, 0.86)';
            ctx.strokeText(tok.text, -2.5 - ghostShift, 2.5);
            ctx.strokeStyle = 'rgba(52, 242, 255, 0.88)';
            ctx.strokeText(tok.text, 2.2 + ghostShift, -1.8);

            // Liquid chrome horizon gradient fill (sky blue -> chrome white -> horizon dark -> neon gold/pink)
            const chromeGrad = ctx.createLinearGradient(0, -px * 0.52, 0, px * 0.52);
            chromeGrad.addColorStop(0, '#88f4ff');
            chromeGrad.addColorStop(0.42, '#ffffff');
            chromeGrad.addColorStop(0.52, '#2d124a');
            chromeGrad.addColorStop(0.72, '#ff6ec7');
            chromeGrad.addColorStop(1, pal.accentHex);

            drawSoftLuminousText(ctx, tok.text, 0, 0, {
              color: '#ffffff',
              glowColor: isHero ? 'rgba(255, 58, 174, 0.92)' : 'rgba(62, 240, 255, 0.85)',
              glowStrength: (st.isActive ? 1.55 : 0.75) * p.tuning.glow,
              chromaOffsetPx: Math.abs(vhsShiftX) > 2 ? 4.2 : 0,
              alpha: 0.96,
            });
            ctx.fillStyle = chromeGrad;
            ctx.fillText(tok.text, 0, 0);
          } else {
            ctx.fillStyle = `rgba(218, 198, 255, ${(0.22 + st.anticipationProgress * 0.16).toFixed(3)})`;
            ctx.fillText(tok.text, 0, 0);
          }

          ctx.restore();
          cursorX += tw;
        }
        ctx.restore();

        drawCinemaWhisperPreview(ctx, w, h, lyricState.nextText, lyricState.fontCss, 0.28);
      }

      // 4. Fine CRT Horizontal Scanlines (subtle and skip on transparentBg)
      if (!p.transparentBg && p.qualityTier !== 'eco') {
        ctx.save();
        ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
        for (let y = 0; y < h; y += 4) {
          ctx.fillRect(0, y, w, 1);
        }
        ctx.restore();
      }

      ctx.restore();
      if (p.surface !== 'video_export') {
        rafId = requestAnimationFrame(render);
      }
    };

    const onExportFrame = () => render(0);
    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);
    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
    };
  }, [props.active, props.surface, props.clock]);

  return <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />;
};
