// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { createSeededRng } from '../../core/layoutPacker';
import { evaluateTokenStates, tokenizeLyricLine } from '../../core/lyricTokenEngine';
import { hexToRgba, parseHexRgb, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01 } from './cinemaModeKernels';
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
import { buildRoseWindowRings, computeRoseStainedLightBeam } from './v27StageKernels';
import { fieldAt2, VoiceTracker } from './sceneAtmosphere';

/**
 * v2.7 Cinema Stage Mode 06: `cathedral_stained_glass` (彩窗圣殿 · 玫瑰花窗)
 * - Background: Slowly rotating Gothic symmetrical mandala rose window framed by heavy dark
 *   lead cames, tinting stained-glass cells dynamically from `themeAccent` and analogous jewel
 *   tones while casting diagonal Tyndall colored god-rays through the nave.
 * - Typography: Dignified classical carved serif centered inside the rose oculus; unsung glyphs
 *   rest as shadowed lead reliefs, igniting with gilded sacred luminescence and stained-glass
 *   rim halos as vocals pass through.
 * - VFX & Ornaments: Floating golden motes suspended in volumetric sunbeams, beat-breathing
 *   lead framework, and full-window chorus prismatic burst.
 */
export const CathedralStainedGlassMode: React.FC<StageModeRendererProps> = (props) => {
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

    const rng = createSeededRng(270606);
    const goldMotes = Array.from({ length: 46 }, () => ({
      nx: rng(),
      ny: rng(),
      vx: 0.004 + rng() * 0.008,
      vy: 0.006 + rng() * 0.012,
      r: 0.9 + rng() * 2.1,
      phase: rng() * Math.PI * 2,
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
        p.tuning.speed * (p.motion <= 0.25 ? 0.4 : 1)
      );
      const audio = sampleCinemaAudio(audioFilter, timeSec, dtSec, p.chorusActive, p.tuning.intensity, p.surface);
      const lyricState = sampleStageModeLyrics(p, timeSec);
      const pal = buildCinemaPalette(p.themeAccent);
      const [ar, ag, ab] = parseHexRgb(p.themeAccent || '#e6c37a');

      const cx = w * 0.5;
      const cy = h * 0.49;
      const breathScale = 1 + audio.beatImpulse * 0.008 * motionScale;
      const roseR = Math.min(w, h) * 0.44 * breathScale;
      const rotationRad = timeSec * 0.03 * motionScale;
      const sunAzimuth = -0.68 + Math.sin(timeSec * 0.22 * motionScale) * 0.35;

      // Jewel-tone stained glass palette anchored to themeAccent
      const jewelPalette = [
        [ar, ag, ab],
        [Math.min(255, Math.round(ar * 0.45 + 150)), Math.round(ag * 0.32 + 34), Math.min(255, Math.round(ab * 0.4 + 68))],
        [Math.round(ar * 0.22 + 36), Math.min(255, Math.round(ag * 0.65 + 95)), Math.min(255, Math.round(ab * 0.8 + 135))],
        [Math.min(255, Math.round(ar * 0.72 + 75)), Math.min(255, Math.round(ag * 0.58 + 52)), Math.round(ab * 0.2 + 24)],
        [Math.round(ar * 0.38 + 86), Math.round(ag * 0.28 + 46), Math.min(255, Math.round(ab * 0.72 + 120))],
      ];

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

      // 1. Background: Gothic Stone Nave & Symmetrical Stained-Glass Rose Window
      if (!p.transparentBg) {
        const stoneGrad = ctx.createRadialGradient(cx, cy, roseR * 0.22, cx, cy, Math.max(w, h) * 0.82);
        stoneGrad.addColorStop(0, '#16121b');
        stoneGrad.addColorStop(0.65, '#0b0910');
        stoneGrad.addColorStop(1, '#040407');
        ctx.fillStyle = stoneGrad;
        ctx.fillRect(0, 0, w, h);

        // Pointed Gothic arch masonry framing outside the rose window
        ctx.save();
        ctx.strokeStyle = 'rgba(220, 198, 168, 0.08)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, roseR * 1.08, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy, roseR * 1.14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        // Symmetrical 3-tier rose window stained glass petals
        const petalsCount = p.qualityTier === 'eco' ? 8 : 12;
        const petals = buildRoseWindowRings(petalsCount, roseR, rotationRad);

        ctx.save();
        ctx.translate(cx, cy);
        for (const petal of petals) {
          const beam = computeRoseStainedLightBeam(petal.angleRad, sunAzimuth, audio.vocal, audio.chorusEnergy);
          const colorIdx = (petal.index + petal.ring * 2) % jewelPalette.length;
          const [jr, jg, jb] = jewelPalette[colorIdx];
          const a0 = petal.angleRad - petal.spanRad * 0.46;
          const a1 = petal.angleRad + petal.spanRad * 0.46;
          // A pane is quiet until a letter near it is sung
          const paneR = (petal.innerR + petal.outerR) * 0.5;
          const sung = fieldAt2(voices, cx + Math.cos(petal.angleRad) * paneR, cy + Math.sin(petal.angleRad) * paneR, roseR * 0.42);
          const litAlpha = clamp01((0.14 + beam * 0.2 + sung * 0.55) * p.tuning.glow);

          // Luminous jewel glass fill
          ctx.beginPath();
          ctx.arc(0, 0, petal.outerR, a0, a1);
          ctx.arc(0, 0, petal.innerR, a1, a0, true);
          ctx.closePath();
          ctx.fillStyle = `rgba(${jr}, ${jg}, ${jb}, ${litAlpha.toFixed(3)})`;
          ctx.fill();

          // Heavy dark cathedral lead came outline
          ctx.strokeStyle = '#09080c';
          ctx.lineWidth = petal.ring === 2 ? 2.4 : 3.2;
          ctx.stroke();

          // Fine interior gold tracery arc on outer medallions
          if (petal.ring === 2 && p.qualityTier !== 'eco') {
            const midR = (petal.innerR + petal.outerR) * 0.5;
            const mx = Math.cos(petal.angleRad) * midR;
            const my = Math.sin(petal.angleRad) * midR;
            ctx.strokeStyle = `rgba(255, 240, 204, ${(beam * 0.35).toFixed(3)})`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(mx, my, (petal.outerR - petal.innerR) * 0.32, 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        // Inner velvet oculus darkening behind typography for crisp contrast
        const coreShadow = ctx.createRadialGradient(0, 0, 12, 0, 0, roseR * 0.68);
        coreShadow.addColorStop(0, 'rgba(8, 6, 12, 0.8)');
        coreShadow.addColorStop(0.7, 'rgba(8, 6, 12, 0.5)');
        coreShadow.addColorStop(1, 'rgba(8, 6, 12, 0)');
        ctx.fillStyle = coreShadow;
        ctx.beginPath();
        ctx.arc(0, 0, roseR * 0.68, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // The nave falls into shade along the lyric, so long lines read as well as short ones
        const shadeH = Math.min(w, h) * 0.17;
        const shade = ctx.createLinearGradient(0, cy - shadeH, 0, cy + shadeH);
        shade.addColorStop(0, 'rgba(8, 6, 12, 0)');
        shade.addColorStop(0.32, 'rgba(8, 6, 12, 0.6)');
        shade.addColorStop(0.68, 'rgba(8, 6, 12, 0.6)');
        shade.addColorStop(1, 'rgba(8, 6, 12, 0)');
        ctx.fillStyle = shade;
        ctx.fillRect(0, cy - shadeH, w, shadeH * 2);

        // Diagonal Tyndall volumetric colored light beams streaming across the sanctuary
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        const rayCount = p.qualityTier === 'eco' ? 2 : 3;
        for (let r = 0; r < rayCount; r++) {
          const offset = (r - (rayCount - 1) * 0.5) * (roseR * 0.68);
          const [jr, jg, jb] = jewelPalette[r % jewelPalette.length];
          const rayGrad = ctx.createLinearGradient(cx + offset - 80, cy - roseR * 0.6, cx + offset + 220, h);
          const rayAlpha = (0.05 + audio.vocal * 0.03 + (p.chorusActive ? 0.02 : 0)) * p.tuning.glow;
          rayGrad.addColorStop(0, `rgba(${jr}, ${jg}, ${jb}, ${clamp01(rayAlpha).toFixed(3)})`);
          rayGrad.addColorStop(0.65, `rgba(${jr}, ${jg}, ${jb}, ${(rayAlpha * 0.35).toFixed(3)})`);
          rayGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

          ctx.fillStyle = rayGrad;
          ctx.beginPath();
          ctx.moveTo(cx + offset - 28, cy - roseR * 0.45);
          ctx.lineTo(cx + offset + 28, cy - roseR * 0.45);
          ctx.lineTo(cx + offset + 240, h + 20);
          ctx.lineTo(cx + offset + 115, h + 20);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }

      // 2. Floating Golden Dust Motes in Sanctuary Light Beams
      const moteLimit = p.qualityTier === 'eco' ? 16 : Math.min(goldMotes.length, Math.round(goldMotes.length * p.tuning.density));
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < moteLimit; i++) {
        const m = goldMotes[i];
        const mx = ((m.nx + timeSec * m.vx * motionScale) % 1) * w;
        const my = ((m.ny + timeSec * m.vy * motionScale) % 1) * h;
        const shimmer = 0.25 + 0.75 * Math.abs(Math.sin(timeSec * 1.7 + m.phase));
        ctx.fillStyle = hexToRgba(pal.accentHex, shimmer * 0.45 * p.tuning.glow);
        ctx.beginPath();
        ctx.arc(mx, my, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 3. Typography: Dignified Carved Classical Serif Centered in the Rose Oculus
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
        const states = evaluateTokenStates(tokens, lyricState.effectiveMs, 240);
        const serifFont = lyricState.fontCss;
        const basePx = Math.round(Math.min(w, h) * 0.072 * p.tuning.fontScale);

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const widths: number[] = [];
        let totalW = 0;
        for (const tok of tokens) {
          const px = Math.round(basePx * (tok.tier === 'hero' ? 1.36 : 1.0));
          ctx.font = `700 ${px}px ${serifFont}`;
          const tw = ctx.measureText(tok.text).width + px * 0.14;
          widths.push(tw);
          totalW += tw;
        }
        const fitScale = Math.min(1, (w * 0.82) / Math.max(1, totalW));

        ctx.translate(cx, cy);
        ctx.scale(fitScale, fitScale);

        // Previous line softly floating above the sanctuary phrase
        if (lyricState.prevText) {
          ctx.font = `400 ${Math.round(basePx * 0.46)}px ${serifFont}`;
          ctx.fillStyle = 'rgba(232, 220, 202, 0.34)';
          ctx.fillText(lyricState.prevText, 0, -basePx * 1.45, w * 0.72 / fitScale);
        }

        let cursorX = -totalW * 0.5;
        for (let i = 0; i < tokens.length; i++) {
          const tok = tokens[i];
          const st = states[i];
          const tw = widths[i];
          const isHero = tok.tier === 'hero';
          const px = Math.round(basePx * (isHero ? 1.36 : 1.0));
          const isLit = st.isActive || st.isSung;
          ctx.font = `700 ${px}px ${serifFont}`;

          const gx = cursorX + tw * 0.5;
          const count = Math.max(1, tok.chars.length);
          for (let c = 0; c < count; c++) {
            tracker.mark(ctx, tok.charStartIdx + c, cursorX + ((c + 0.5) / count) * tw, 0, px);
          }
          // Dark leaded stone carving relief shadow
          ctx.fillStyle = 'rgba(6, 4, 10, 0.76)';
          ctx.fillText(tok.text, gx + 2, 3);

          if (isLit) {
            const [jr, jg, jb] = jewelPalette[i % jewelPalette.length];
            const gildGrad = ctx.createLinearGradient(gx, -px * 0.5, gx, px * 0.5);
            gildGrad.addColorStop(0, '#fffdf4');
            gildGrad.addColorStop(0.55, '#ffe5a8');
            gildGrad.addColorStop(1, pal.accentHex);

            drawSoftLuminousText(ctx, tok.text, gx, 0, {
              color: '#fffbf0',
              glowColor: `rgba(${jr}, ${jg}, ${jb}, 0.92)`,
              glowStrength: (st.isActive ? 0.8 : 0.4) * p.tuning.glow,
              alpha: 0.98,
            });
            ctx.fillStyle = gildGrad;
            ctx.fillText(tok.text, gx, 0);
          } else {
            ctx.fillStyle = `rgba(176, 166, 184, ${(0.55 + st.anticipationProgress * 0.16).toFixed(3)})`;
            ctx.fillText(tok.text, gx, 0);
          }
          cursorX += tw;
        }
        ctx.restore();

        drawCinemaWhisperPreview(ctx, w, h, lyricState.nextText, lyricState.fontCss, 0.25);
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
