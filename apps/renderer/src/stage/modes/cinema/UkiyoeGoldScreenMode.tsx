// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { createSeededRng } from '../../core/layoutPacker';
import { evaluateTokenStates, tokenizeLyricLine } from '../../core/lyricTokenEngine';
import type { StageModeRendererProps } from '../stageModeUtils';
import { clamp01, easeOutExpo } from './cinemaModeKernels';
import {
  drawSoftLuminousText,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';
import { computeByobuPanelMetrics } from './v27StageKernels';
import { fieldAt, VoiceTracker } from './sceneAtmosphere';

/**
 * v2.7 Cinema Stage Mode 08: `ukiyoe_gold_screen` (浮世金屏 · 祥云折画)
 * - Background: Six-panel zigzag antique gold-leaf folding Byobu screen with square foil seam
 *   sheen & directional crease shadows + layered Ukiyo-e indigo/jade waves, distant mountain peak,
 *   and drifting auspicious scroll clouds.
 * - Typography: Bold classical calligraphy arranged strictly right-to-left in vertical columns
 *   + dry-brush reveal + enlarged hero imagery token stamped cleanly with a vermilion seal chop.
 * - VFX & Ornaments: Falling gold-leaf flecks & crimson maple leaves, classical vertical title/artist
 *   colophon inscription on the left edge panel.
 */
export const UkiyoeGoldScreenMode: React.FC<StageModeRendererProps> = (props) => {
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
    const tracker = new VoiceTracker();

    const rng = createSeededRng(270808);
    const leaves = Array.from({ length: 28 }, () => ({
      nx: rng(),
      ny: rng(),
      vx: -0.012 - rng() * 0.016,
      vy: 0.018 + rng() * 0.025,
      rot: rng() * Math.PI * 2,
      vRot: (rng() - 0.5) * 1.4,
      size: 4 + rng() * 6,
      isGoldFleck: rng() > 0.42,
    }));

    const drawAuspiciousCloud = (x: number, y: number, scale: number, alpha: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      ctx.fillStyle = `rgba(255, 244, 212, ${alpha.toFixed(3)})`;
      ctx.strokeStyle = `rgba(164, 118, 42, ${(alpha * 0.9).toFixed(3)})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-64, 12);
      ctx.bezierCurveTo(-60, -14, -28, -18, -12, -4);
      ctx.bezierCurveTo(-4, -26, 32, -24, 38, -2);
      ctx.bezierCurveTo(58, -12, 76, 2, 64, 14);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    };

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

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const voices = tracker.listen(ctx, {
        w,
        h,
        effectiveMs: lyricState.effectiveMs,
        lineIndex: lyricState.activeIdx,
        states: p.showLyrics ? lyricState.charStates : [],
      });

      // 1. Background: Six-Panel Antique Gold-Leaf Folding Byobu Screen + Ukiyo-e Waves, Peak & Clouds
      if (!p.transparentBg) {
        ctx.fillStyle = '#18130d';
        ctx.fillRect(0, 0, w, h);

        const panels = computeByobuPanelMetrics(6, w, h, timeSec * 0.36 * motionScale, motionScale);

        // Render each folded gold-leaf panel polygon with metallic gradient + foil tile grid
        for (const panel of panels) {
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(panel.x0, panel.topLeftY);
          ctx.lineTo(panel.x1, panel.topRightY);
          ctx.lineTo(panel.x1, panel.bottomRightY);
          ctx.lineTo(panel.x0, panel.bottomLeftY);
          ctx.closePath();

          // The leaf behind a sung letter catches the light
          const sheen = Math.min(1.5, panel.goldSheen + fieldAt(voices, (panel.x0 + panel.x1) * 0.5, w * 0.1) * 0.55);
          const rHi = Math.min(255, Math.round(196 + sheen * 52));
          const gHi = Math.min(255, Math.min(238, Math.round(154 + sheen * 54)));
          const bHi = Math.min(255, Math.round(72 + sheen * 44));
          const rLo = Math.round(128 + sheen * 34);
          const gLo = Math.round(96 + sheen * 28);
          const bLo = Math.round(38 + sheen * 20);

          const goldGrad = ctx.createLinearGradient(panel.x0, 0, panel.x1, h);
          goldGrad.addColorStop(0, `rgb(${rHi}, ${gHi}, ${bHi})`);
          goldGrad.addColorStop(0.55, `rgb(${Math.round((rHi + rLo) * 0.5)}, ${Math.round((gHi + gLo) * 0.5)}, ${Math.round((bHi + bLo) * 0.5)})`);
          goldGrad.addColorStop(1, `rgb(${rLo}, ${gLo}, ${bLo})`);
          ctx.fillStyle = goldGrad;
          ctx.fill();

          // Clip inside panel for antique square gold-foil tile seam grid
          ctx.clip();
          const foilStep = p.qualityTier === 'eco' ? 64 : 42;
          ctx.strokeStyle = 'rgba(112, 78, 26, 0.16)';
          ctx.lineWidth = 0.8;
          for (let gx = panel.x0; gx <= panel.x1; gx += foilStep) {
            ctx.beginPath();
            ctx.moveTo(gx, 0);
            ctx.lineTo(gx, h);
            ctx.stroke();
          }
          for (let gy = 0; gy <= h; gy += foilStep) {
            ctx.beginPath();
            ctx.moveTo(panel.x0, gy);
            ctx.lineTo(panel.x1, gy);
            ctx.stroke();
          }

          // Vertical fold shadow near panel hinge
          const hingeGrad = ctx.createLinearGradient(panel.x0, 0, panel.x0 + (panel.x1 - panel.x0) * 0.25, 0);
          hingeGrad.addColorStop(0, `rgba(28, 18, 6, ${panel.foldShadow.toFixed(3)})`);
          hingeGrad.addColorStop(1, 'rgba(28, 18, 6, 0)');
          ctx.fillStyle = hingeGrad;
          ctx.fillRect(panel.x0, 0, panel.x1 - panel.x0, h);
          ctx.restore();

          // Dark lacquered wooden frame trim around each panel
          ctx.strokeStyle = '#251a10';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(panel.x0, panel.topLeftY);
          ctx.lineTo(panel.x1, panel.topRightY);
          ctx.lineTo(panel.x1, panel.bottomRightY);
          ctx.lineTo(panel.x0, panel.bottomLeftY);
          ctx.closePath();
          ctx.stroke();
        }

        // Distant Ukiyo-e Mount Fuji silhouette (Prussian indigo + snow cap)
        const peakX = w * 0.34;
        const peakBaseY = h * 0.86;
        const peakTopY = h * 0.6;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(peakX - w * 0.26, peakBaseY);
        ctx.quadraticCurveTo(peakX - w * 0.08, peakTopY + h * 0.14, peakX - 24, peakTopY);
        ctx.lineTo(peakX + 24, peakTopY);
        ctx.quadraticCurveTo(peakX + w * 0.08, peakTopY + h * 0.14, peakX + w * 0.26, peakBaseY);
        ctx.closePath();
        const mtGrad = ctx.createLinearGradient(peakX, peakTopY, peakX, peakBaseY);
        mtGrad.addColorStop(0, '#f5efe0');
        mtGrad.addColorStop(0.24, '#244864');
        mtGrad.addColorStop(1, '#12293d');
        ctx.fillStyle = mtGrad;
        ctx.fill();

        // Layered Ukiyo-e Prussian-jade rolling waves along bottom border
        for (let layer = 0; layer < 3; layer++) {
          const waveY = h * (0.78 + layer * 0.06);
          const amp = 12 + layer * 4 + audio.bass * 5 * motionScale;
          ctx.beginPath();
          ctx.moveTo(0, h);
          for (let x = 0; x <= w + 24; x += 24) {
            const wy =
              waveY +
              Math.sin(x * 0.012 + timeSec * (0.4 + layer * 0.12) * motionScale + layer * 1.6) * amp +
              Math.cos(x * 0.025 - timeSec * 0.6 * motionScale) * (amp * 0.35) -
              fieldAt(voices, x, w * 0.06) * Math.min(w, h) * (0.045 - layer * 0.012) * motionScale;
            ctx.lineTo(x, wy);
          }
          ctx.lineTo(w, h);
          ctx.closePath();
          ctx.fillStyle =
            layer === 0 ? 'rgba(22, 64, 84, 0.72)' : layer === 1 ? 'rgba(18, 84, 92, 0.84)' : 'rgba(12, 42, 62, 0.92)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(246, 238, 214, 0.52)';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }

        // Drifting golden auspicious clouds
        const cloudCount = p.qualityTier === 'eco' ? 3 : 5;
        for (let c = 0; c < cloudCount; c++) {
          const cx = ((c * 0.24 + timeSec * 0.018 * motionScale) % 1.24 - 0.12) * w;
          const cy = h * (0.17 + (c % 3) * 0.1);
          drawAuspiciousCloud(cx, cy, 0.85 + (c % 2) * 0.35, 0.42);
        }
        ctx.restore();
      }

      // 2. Typography: Classical Right-to-Left Vertical Calligraphy + Hero Seal Stamp + Colophon
      if (p.showLyrics) {
        const calligFont = lyricState.fontCss;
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
        const states = evaluateTokenStates(tokens, lyricState.effectiveMs, 220);

        const isPortrait = w < h * 0.92;
        const basePx = Math.round(Math.min(w, h) * (isPortrait ? 0.062 : 0.072) * p.tuning.fontScale);
        const colSpacing = Math.min(basePx * 1.65, (w * (isPortrait ? 0.66 : 0.62)) / Math.max(1, tokens.length));
        const startRightX = w * (isPortrait ? 0.54 : 0.5) + ((tokens.length - 1) * colSpacing) * 0.5;

        let sealX = w * 0.2;
        let sealY = h * 0.62;
        let sealPunch = 1;
        let hasLitHero = false;

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
          const tok = tokens[tIdx];
          const st = states[tIdx];
          const isHero = tok.tier === 'hero';
          const chars = Array.from(tok.text);
          const rawPx = Math.round(basePx * (isHero ? 1.36 : tok.tier === 'bridge' ? 0.84 : 1.04));
          const maxColH = h * (isPortrait ? 0.48 : 0.74);
          const px = Math.max(14, Math.min(rawPx, Math.floor(colSpacing * 0.82), Math.floor(maxColH / Math.max(1, chars.length * 1.04))));

          // Strict right-to-left classical vertical reading order
          const colX = startRightX - tIdx * colSpacing;
          const totalColH = chars.length * px * 1.04;
          const startY = h * (isPortrait ? 0.39 : 0.46) - totalColH * 0.5 + px * 0.5;

          ctx.font = `700 ${px}px ${calligFont}`;

          for (let c = 0; c < chars.length; c++) {
            const ct = tok.chars[c];
            const startMs = ct?.startMs ?? tok.startMs;
            const sinceMs = lyricState.effectiveMs - startMs;
            const isLit = sinceMs >= 0 || st.isSung;
            const reveal = isLit ? easeOutExpo(clamp01(sinceMs / 420 + 0.1)) : 0;

            const gy = startY + c * px * 1.04;
            if (isHero && c === chars.length - 1) {
              sealX = colX - px * 0.68;
              sealY = gy + px * 0.16;
              hasLitHero = isLit;
              sealPunch = sinceMs >= 0 && sinceMs < 420 ? 1.12 - easeOutExpo(sinceMs / 420) * 0.12 : 1;
            }

            tracker.mark(ctx, tok.charStartIdx + c, colX, gy, px);
            ctx.save();
            ctx.translate(colX, gy);
            const inkScale = isLit ? 0.9 + reveal * 0.1 : 0.94;
            ctx.scale(inkScale, inkScale);

            if (isLit) {
              // Sumi black ink on gold screen; luminous warm gold-parchment ink on transparent dark overlays
              drawSoftLuminousText(ctx, chars[c], 0, 0, {
                color: p.transparentBg ? '#fff4d6' : '#17120c',
                glowColor: p.transparentBg ? 'rgba(230, 178, 86, 0.9)' : 'rgba(255, 240, 198, 0.85)',
                glowStrength: (isHero ? 0.85 : 0.45) * p.tuning.glow,
                alpha: 0.96,
              });
              // Dry-brush feibai highlight accent slash on active character
              if (sinceMs >= 0 && sinceMs < 260) {
                ctx.fillStyle = 'rgba(255, 238, 192, 0.22)';
                ctx.fillRect(-px * 0.35, -2, px * 0.7, 2.5);
              }
            } else {
              ctx.fillStyle = p.transparentBg
                ? `rgba(248, 228, 186, ${(0.28 + st.anticipationProgress * 0.16).toFixed(3)})`
                : `rgba(42, 30, 16, ${(0.46 + st.anticipationProgress * 0.14).toFixed(3)})`;
              ctx.fillText(chars[c], 0, 0);
            }
            ctx.restore();
          }
        }

        // Vermilion Seal-Script Chop (`金屏`) stamped decisively beside hero word (clear of far-left colophon)
        if (hasLitHero) {
          ctx.save();
          ctx.translate(Math.max(w * 0.14, sealX), Math.min(h - 76, sealY));
          ctx.scale(sealPunch, sealPunch);
          ctx.fillStyle = '#c42b23';
          ctx.strokeStyle = '#f8dfca';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.roundRect(-16, -16, 32, 32, 3);
          ctx.fill();
          ctx.stroke();
          ctx.font = `700 11px "STSong", "KaiTi", serif`;
          ctx.fillStyle = '#fff3e6';
          ctx.fillText('金', 0, -5.5);
          ctx.fillText('屏', 0, 6.5);
          ctx.restore();
        }

        // Classical vertical colophon inscription on far-left panel
        const colophonX = w * 0.085;
        const colophonText = Array.from(`${lyricState.trackTitle.slice(0, 8)}·${lyricState.trackArtist.slice(0, 6)}`);
        ctx.font = `600 13px ${calligFont}`;
        ctx.fillStyle = p.transparentBg ? 'rgba(248, 232, 194, 0.74)' : 'rgba(34, 24, 14, 0.68)';
        for (let i = 0; i < colophonText.length; i++) {
          ctx.fillText(colophonText[i], colophonX, h * 0.18 + i * 18);
        }
        ctx.restore();
      }

      // 3. Drifting Gold-Leaf Flecks & Crimson Maple Leaves
      const leafLimit = p.qualityTier === 'eco' ? 10 : Math.min(leaves.length, Math.round(leaves.length * p.tuning.density));
      ctx.save();
      for (let i = 0; i < leafLimit; i++) {
        const lf = leaves[i];
        const lx = ((lf.nx + timeSec * lf.vx * motionScale + 10) % 1) * w;
        const ly = ((lf.ny + timeSec * lf.vy * motionScale + Math.sin(timeSec + i) * 0.02) % 1) * h;
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(lf.rot + timeSec * lf.vRot * motionScale);
        if (lf.isGoldFleck) {
          ctx.fillStyle = `rgba(255, 224, 132, ${(0.55 + audio.high * 0.35).toFixed(3)})`;
          ctx.fillRect(-lf.size * 0.45, -lf.size * 0.45, lf.size * 0.9, lf.size * 0.9);
        } else {
          ctx.fillStyle = 'rgba(196, 44, 34, 0.76)';
          ctx.beginPath();
          ctx.ellipse(0, 0, lf.size * 0.95, lf.size * 0.45, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      ctx.restore();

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
