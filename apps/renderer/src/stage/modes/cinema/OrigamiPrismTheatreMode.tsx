// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { evaluateTokenStates, tokenizeLyricLine } from '../../core/lyricTokenEngine';
import { hexToRgba, parseHexRgb, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01, easeOutExpo } from './cinemaModeKernels';
import {
  drawSoftLuminousText,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';
import { computeOrigamiFlipProgress, evaluateOrigamiFoldLighting } from './v27StageKernels';
import { fieldAt2, VoiceTracker } from './sceneAtmosphere';

/**
 * v2.7 Cinema Stage Mode 09: `origami_prism_theatre` (折纸剧场 · 莫兰迪光影)
 * - Background: Multi-faceted architectural origami backdrop — warm pearl-ivory & Morandi stone
 *   paper front faces paired with bold `themeAccent` reverse facets, analytically shaded with
 *   Lambertian light and crease Ambient Occlusion (`evaluateOrigamiFoldLighting`).
 * - Typography: Architectural modern sans/serif pairing; line transitions fold paper planes
 *   through a 180° physical crease exposing a flash of the accent underside while glyphs press
 *   from graphite draft lines into rich printmaking ink with soft backlit paper warmth.
 * - VFX & Ornaments: Fine cotton-rag paper texture, beat-triggered ±1.2° angular light bounce,
 *   and minimalist architectural millimeter rulers.
 */
export const OrigamiPrismTheatreMode: React.FC<StageModeRendererProps> = (props) => {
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

    let lastTrackId = '';
    let lastLineIdx = -999;
    let lastLineChangeSec = -10;
    let outgoingRecord: { text: string; idx: number; startSec: number } | null = null;

    const render = (nowMs: number) => {
      const p = propsRef.current;
      if (!p.active) return;
      if (shouldSkipCinemaFrame(p.surface, p.qualityTier, nowMs, lastPaintedRef, true)) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const { w, h, dpr } = syncCanvasSize(canvas, p.qualityTier, p.surface);
      const motionScale = p.motion <= 0.25 ? 0.14 : Math.min(1.5, p.motion);
      const { timeSec, dtSec } = resolveCinemaFrameTime(
        p.surface,
        p.clock,
        nowMs,
        lastNowRef,
        simElapsedRef,
        p.tuning.speed
      );
      const audio = sampleCinemaAudio(audioFilter, timeSec, dtSec, p.chorusActive, p.tuning.intensity, p.surface);
      const lyricState = sampleStageModeLyrics(p, timeSec);
      const [ar, ag, ab] = parseHexRgb(p.themeAccent || '#d47e54');

      const lineIdx = Math.max(0, lyricState.activeIdx);
      if (lyricState.trackId !== lastTrackId) {
        lastTrackId = lyricState.trackId;
        lastLineIdx = -999;
        lastLineChangeSec = timeSec;
        outgoingRecord = null;
      }
      if (lineIdx !== lastLineIdx || timeSec < lastLineChangeSec) {
        if (lastLineIdx >= 0 && lyricState.prevText && timeSec >= lastLineChangeSec) {
          outgoingRecord = { text: lyricState.prevText, idx: lastLineIdx, startSec: timeSec };
        }
        lastLineIdx = lineIdx;
        lastLineChangeSec = timeSec;
      }

      const isPausedStatic = dtSec <= 0 && p.surface !== 'video_export';
      const elapsedLineMs = isPausedStatic ? 600 : Math.max(0, (timeSec - lastLineChangeSec) * 1000);
      const choreoStyle = lineIdx % 3; // 0: Vertical Pleat Unfold, 1: Horizontal Gate-Fold Peel, 2: Diagonal Fan Paper-Cut
      const flipRad = computeOrigamiFlipProgress(elapsedLineMs, audio.beatImpulse, motionScale, 520);
      const foldLight = evaluateOrigamiFoldLighting(flipRad, 0.55 + Math.sin(timeSec * 0.4) * 0.2);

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

      // 1. Background: Architectural Faceted Morandi Origami Wall + Analytic Crease AO
      if (!p.transparentBg) {
        ctx.fillStyle = '#ece7df';
        ctx.fillRect(0, 0, w, h);

        // Faceted diamond / accordion origami mesh (warm Morandi stone vs subtle accent back-folds)
        const cols = p.qualityTier === 'eco' ? 4 : 6;
        const rows = p.qualityTier === 'eco' ? 3 : 4;
        const cw = w / cols;
        const ch = h / rows;
        const lightAzimuth = 0.5 + Math.sin(timeSec * 0.35 * motionScale) * 0.4;

        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const x0 = c * cw;
            const y0 = r * ch;
            const xm = x0 + cw * 0.5;
            const ym = y0 + ch * 0.5;

            // Subtle breathing angle per facet + beat micro-bounce
            const localAngle =
              0.24 +
              ((r + c) % 2) * 0.32 +
              Math.sin(timeSec * 0.55 * motionScale + c * 0.8 + r * 1.1) * 0.14 +
              audio.beatImpulse * 0.02 * motionScale;
            // Facets around a sung letter turn towards the accent light
            const lit = fieldAt2(voices, xm, ym, Math.max(cw, ch) * 1.05);
            const flA = evaluateOrigamiFoldLighting(localAngle, lightAzimuth);
            const flB = evaluateOrigamiFoldLighting(localAngle + 0.38, lightAzimuth);

            const drawTri = (
              p1: [number, number],
              p2: [number, number],
              p3: [number, number],
              shade: number,
              ao: number,
              accentFace: boolean
            ) => {
              ctx.beginPath();
              ctx.moveTo(p1[0], p1[1]);
              ctx.lineTo(p2[0], p2[1]);
              ctx.lineTo(p3[0], p3[1]);
              ctx.closePath();
              const k = shade * (0.76 + ao * 0.24);
              if (accentFace) {
                const rr = Math.round((ar * 0.58 + 108) * k);
                const gg = Math.round((ag * 0.58 + 102) * k);
                const bb = Math.round((ab * 0.58 + 96) * k);
                ctx.fillStyle = `rgb(${rr}, ${gg}, ${bb})`;
              } else {
                const base = Math.round(244 * k);
                ctx.fillStyle = `rgb(${base}, ${Math.round(base * 0.975)}, ${Math.round(base * 0.945)})`;
              }
              ctx.fill();
              if (lit > 0.02) {
                ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, ${(lit * 0.42 * shade).toFixed(3)})`;
                ctx.fill();
              }
              ctx.strokeStyle = `rgba(98, 92, 86, ${(0.12 + (1 - ao) * 0.18).toFixed(3)})`;
              ctx.lineWidth = 0.8;
              ctx.stroke();
            };

            const isAccentCorner = (r === 0 && c === cols - 1) || (r === rows - 1 && c === 0) || (p.chorusActive && (r + c) % 5 === 0);
            drawTri([x0, y0], [x0 + cw, y0], [xm, ym], flA.faceShade, flA.creaseAo, isAccentCorner);
            drawTri([x0 + cw, y0], [x0 + cw, y0 + ch], [xm, ym], flB.faceShade, flB.creaseAo, false);
            drawTri([x0 + cw, y0 + ch], [x0, y0 + ch], [xm, ym], flA.faceShade * 0.94, flA.creaseAo, false);
            drawTri([x0, y0 + ch], [x0, y0], [xm, ym], flB.faceShade * 0.97, flB.creaseAo, isAccentCorner);
          }
        }

        // Subtle cotton-rag paper fibers & minimalist architectural millimeter ruler ticks
        ctx.save();
        ctx.strokeStyle = 'rgba(54, 50, 48, 0.22)';
        ctx.lineWidth = 1;
        for (let x = 36; x < w - 36; x += 24) {
          const longTick = (x - 36) % 120 === 0;
          ctx.beginPath();
          ctx.moveTo(x, 18);
          ctx.lineTo(x, longTick ? 28 : 23);
          ctx.moveTo(x, h - 18);
          ctx.lineTo(x, h - (longTick ? 28 : 23));
          ctx.stroke();
        }
        ctx.font = '600 10px monospace';
        ctx.fillStyle = 'rgba(64, 58, 54, 0.56)';
        ctx.textAlign = 'left';
        ctx.fillText(`AURUNE // FOLD ${(flipRad * (180 / Math.PI)).toFixed(1)}°`, 36, 42);
        ctx.textAlign = 'right';
        ctx.fillText(`AO ${foldLight.creaseAo.toFixed(2)} · MORANDI PAPER`, w - 36, 42);
        ctx.restore();
      }

      // 2. Central Origami Folding Stage Card (3 Distinct Rotating Tactile Paper-Craft Animations!)
      const cardW = Math.min(w * 0.84, 960);
      const cardH = Math.min(h * 0.46, 340);
      const cardCx = w * 0.5;
      const cardCy = h * 0.48;
      const enterT = p.motion <= 0.25 || isPausedStatic ? 1 : clamp01(elapsedLineMs / 500);
      const enterEase = easeOutExpo(enterT);

      // Subtle floating geometric origami paper shards around stage on musical swells
      if (p.motion > 0.2 && !p.transparentBg) {
        const shardCount = p.qualityTier === 'eco' ? 2 : 4;
        ctx.save();
        for (let s = 0; s < shardCount; s++) {
          const sx = ((s * 0.137 + timeSec * 0.025 * (s % 2 === 0 ? 1 : -1) + 1) % 1) * w;
          const sy = ((s * 0.213 + Math.sin(timeSec * 0.45 + s * 1.7) * 0.06 + 1) % 1) * h;
          const size = 10 + (s % 4) * 6;
          const rot = timeSec * (0.1 + (s % 3) * 0.05) + s * 1.1;
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(rot);
          ctx.fillStyle = s % 3 === 0 ? hexToRgba(p.themeAccent || '#d47e54', 0.28 + audio.chorusEnergy * 0.22) : 'rgba(255, 252, 246, 0.42)';
          ctx.beginPath();
          ctx.moveTo(0, -size);
          ctx.lineTo(size * 0.86, size * 0.55);
          ctx.lineTo(-size * 0.72, size * 0.35);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
      }

      ctx.save();
      ctx.translate(cardCx, cardCy);

      // Soft cast shadow beneath folding origami panel
      if (!p.transparentBg) {
        ctx.fillStyle = `rgba(48, 42, 38, ${(0.13 * foldLight.creaseAo).toFixed(3)})`;
        ctx.beginPath();
        ctx.roundRect(-cardW * 0.5 + 12, -cardH * 0.5 + 16, cardW, cardH, 4);
        ctx.fill();
      }

      // Apply style-specific 3D paper-craft transformation on the stage sheet
      if (choreoStyle === 0) {
        // Style 0: Classic Vertical Pleat Unfold
        ctx.scale(1, Math.max(0.18, foldLight.projectedWidthScale));
      } else if (choreoStyle === 1) {
        // Style 1: Horizontal Gate-Fold Brochure Swing
        const gateScaleX = 0.28 + 0.72 * enterEase;
        ctx.scale(gateScaleX, 1);
      } else {
        // Style 2: Diagonal Fan Paper-Cut Settle
        const fanTilt = (1 - enterEase) * (lineIdx % 2 === 0 ? -0.095 : 0.095);
        ctx.rotate(fanTilt);
        ctx.translate(0, (1 - enterEase) * 26);
        const fanScale = 0.88 + 0.12 * enterEase;
        ctx.scale(fanScale, fanScale);
      }

      if (!p.transparentBg) {
        if (choreoStyle === 0 && foldLight.showBackAccent) {
          ctx.fillStyle = `rgb(${Math.round(ar * foldLight.faceShade)}, ${Math.round(ag * foldLight.faceShade)}, ${Math.round(ab * foldLight.faceShade)})`;
        } else {
          const paperShade = Math.round(252 * foldLight.faceShade);
          ctx.fillStyle = `rgb(${paperShade}, ${Math.round(paperShade * 0.985)}, ${Math.round(paperShade * 0.96)})`;
        }
        ctx.fillRect(-cardW * 0.5, -cardH * 0.5, cardW, cardH);

        // Crease AO shadow tailored to active fold style (horizontal vs vertical book crease vs diagonal fan crease)
        if (choreoStyle === 1) {
          const vGrad = ctx.createLinearGradient(-cardW * 0.5, 0, cardW * 0.5, 0);
          vGrad.addColorStop(0, 'rgba(0,0,0,0)');
          vGrad.addColorStop(0.49, `rgba(45, 38, 34, ${(0.22 * (1 - enterEase * 0.45)).toFixed(3)})`);
          vGrad.addColorStop(0.51, 'rgba(255, 252, 245, 0.34)');
          vGrad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = vGrad;
          ctx.fillRect(-cardW * 0.5, -cardH * 0.5, cardW, cardH);
        } else {
          const aoGrad = ctx.createLinearGradient(0, -cardH * 0.5, 0, cardH * 0.5);
          aoGrad.addColorStop(0, 'rgba(0,0,0,0)');
          aoGrad.addColorStop(0.49, `rgba(45, 38, 34, ${((1 - foldLight.creaseAo) * 0.24).toFixed(3)})`);
          aoGrad.addColorStop(0.51, 'rgba(255, 252, 245, 0.28)');
          aoGrad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = aoGrad;
          ctx.fillRect(-cardW * 0.5, -cardH * 0.5, cardW, cardH);
        }

        // Crisp accent corner dog-ear triangle fold
        ctx.fillStyle = hexToRgba(p.themeAccent || '#d47e54', 0.86);
        ctx.beginPath();
        ctx.moveTo(cardW * 0.5 - 38, -cardH * 0.5);
        ctx.lineTo(cardW * 0.5, -cardH * 0.5);
        ctx.lineTo(cardW * 0.5, -cardH * 0.5 + 38);
        ctx.closePath();
        ctx.fill();
      }

      // 2B. Outgoing Phrase Tactile Exit Fold (glides/folds smoothly out over 380ms so transitions feel rich!)
      if (p.showLyrics && outgoingRecord && p.motion > 0.25) {
        const outT = clamp01((timeSec - outgoingRecord.startSec) / 0.38);
        if (outT < 0.99) {
          const outEase = 1 - Math.pow(1 - outT, 2);
          const outStyle = outgoingRecord.idx % 3;
          const outAlpha = (1 - outEase) * 0.45;
          ctx.save();
          if (outStyle === 0) {
            ctx.translate(0, -outEase * 52);
            ctx.scale(1, Math.max(0.15, 1 - outEase * 0.7));
          } else if (outStyle === 1) {
            ctx.translate(outEase * 74, -outEase * 16);
            ctx.scale(Math.max(0.2, 1 - outEase * 0.6), 1);
          } else {
            ctx.translate(-outEase * 48, -outEase * 42);
            ctx.rotate(-outEase * 0.08);
          }
          ctx.font = `600 ${Math.round(Math.min(cardW, cardH) * 0.16 * p.tuning.fontScale)}px ${lyricState.fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = p.transparentBg
            ? `rgba(244, 240, 232, ${outAlpha.toFixed(3)})`
            : `rgba(62, 56, 52, ${outAlpha.toFixed(3)})`;
          ctx.fillText(outgoingRecord.text, 0, 0, cardW * 0.82);
          ctx.restore();
        } else {
          outgoingRecord = null;
        }
      }

      // 3. Typography: Architectural Sans/Serif Mix Pressing From Graphite Draft to Printmaking Ink
      if (p.showLyrics && (p.transparentBg || !foldLight.showBackAccent || choreoStyle !== 0)) {
        const tokens = tokenizeLyricLine(
          {
            startMs: lyricState.activeLine?.startMs ?? 0,
            endMs: lyricState.activeLine?.endMs ?? 4500,
            text: lyricState.activeText,
            isChorus: p.chorusActive,
            words: lyricState.activeLine?.words,
          },
          { lineIndex: lineIdx, chorusEnergy: audio.chorusEnergy }
        );
        const states = evaluateTokenStates(tokens, lyricState.effectiveMs, 220);

        const basePx = Math.round(Math.min(cardW, cardH) * 0.2 * p.tuning.fontScale);
        const serifFont = lyricState.fontCss;
        const sansFont = lyricState.fontCss;

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const widths: number[] = [];
        let totalW = 0;
        for (const tok of tokens) {
          const isHero = tok.tier === 'hero';
          const px = Math.round(basePx * (isHero ? 1.34 : 0.96));
          ctx.font = `${isHero ? 700 : 500} ${px}px ${isHero ? serifFont : sansFont}`;
          const tw = ctx.measureText(tok.text).width + px * 0.14;
          widths.push(tw);
          totalW += tw;
        }
        const fitScale = Math.min(1, (cardW * 0.88) / Math.max(1, totalW));

        ctx.save();
        ctx.scale(fitScale, fitScale);
        let cursorX = -totalW * 0.5;

        for (let i = 0; i < tokens.length; i++) {
          const tok = tokens[i];
          const st = states[i];
          const tw = widths[i];
          const isHero = tok.tier === 'hero';
          const px = Math.round(basePx * (isHero ? 1.34 : 0.96));
          const isLit = st.isActive || st.isSung || st.progress > 0.04;
          const press = isLit ? easeOutExpo(Math.max(st.progress, clamp01(st.sinceActivationMs / 460 + 0.1))) : 0;

          // Per-token varied entrance motion matching the active origami choreography style!
          const tokEnter = p.motion <= 0.25 || isPausedStatic ? 1 : clamp01((elapsedLineMs - i * 48) / 360);
          const tokEase = easeOutExpo(tokEnter);
          let dx = 0;
          let dy = 0;
          let rot = 0;
          if (choreoStyle === 0) {
            dy = (1 - tokEase) * 28;
          } else if (choreoStyle === 1) {
            const sideSign = i < tokens.length * 0.5 ? -1 : 1;
            dx = sideSign * (1 - tokEase) * 44;
          } else {
            dy = (1 - tokEase) * (i % 2 === 0 ? -30 : 30);
            rot = (1 - tokEase) * (i % 2 === 0 ? -0.14 : 0.14);
          }

          const isCurrentToken = st.isActive;
          const gx = cursorX + tw * 0.5 + dx;
          const gy = dy - (isCurrentToken ? 4 * press : 0);
          const count = Math.max(1, tok.chars.length);
          for (let c = 0; c < count; c++) {
            tracker.mark(ctx, tok.charStartIdx + c, cursorX + ((c + 0.5) / count) * tw, 0, px);
          }

          ctx.save();
          ctx.translate(gx, gy);
          ctx.rotate(rot);
          ctx.scale(isCurrentToken ? 1.06 : 1, isCurrentToken ? 1.06 : 1);
          ctx.font = `${isHero ? 700 : 500} ${px}px ${isHero ? serifFont : sansFont}`;

          if (isLit) {
            drawSoftLuminousText(ctx, tok.text, 0, 0, {
              color: p.transparentBg ? '#f7f4ee' : '#24211f',
              glowColor: hexToRgba(p.themeAccent || '#d47e54', 0.65),
              glowStrength: (isCurrentToken ? 0.85 : 0.3) * press * p.tuning.glow,
              alpha: 0.96 * tokEase,
            });
            if (isHero || isCurrentToken) {
              ctx.fillStyle = hexToRgba(p.themeAccent || '#d47e54', (isHero ? 0.82 : 0.55) * press * tokEase);
              ctx.fillRect(-tw * 0.42, px * 0.56, tw * 0.84 * press, isHero ? 3 : 2);
            }
          } else {
            ctx.strokeStyle = p.transparentBg
              ? `rgba(240, 236, 228, ${(0.38 * tokEase).toFixed(3)})`
              : `rgba(92, 86, 80, ${(0.6 * tokEase).toFixed(3)})`;
            ctx.lineWidth = 1.1;
            ctx.strokeText(tok.text, 0, 0);
          }
          ctx.restore();

          cursorX += tw;
        }
        ctx.restore();

        // Next line preview printed cleanly near bottom of paper card
        if (lyricState.nextText) {
          ctx.font = `400 13px ${sansFont}`;
          ctx.fillStyle = p.transparentBg ? 'rgba(244, 240, 232, 0.55)' : 'rgba(96, 88, 82, 0.56)';
          ctx.fillText(lyricState.nextText, 0, cardH * 0.34, cardW * 0.82);
        }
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
