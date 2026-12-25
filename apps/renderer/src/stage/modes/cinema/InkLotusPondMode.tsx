// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { createSeededRng, hashLayoutSeed } from '../../core/layoutPacker';
import { evaluateTokenStates, tokenizeLyricLine } from '../../core/lyricTokenEngine';
import { hexToRgba, parseHexRgb, type StageModeRendererProps } from '../stageModeUtils';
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
  computeInkDissolveState,
  computeKoiFishPose,
  evaluatePondRippleRing,
  evaluatePondWaveDisplacement,
  type PondRippleSource,
} from './v27StageKernels';

interface DissolvingInkLine {
  text: string;
  lineIdx: number;
  endedSec: number;
  vertical: boolean;
}

/**
 * v2.7 Cinema Stage Mode 01: `ink_lotus_pond` (雨漪墨池 · 水波砚韵)
 * - Background: Deep obsidian mirror pond + real-time multi-source concentric water ripples
 *   + moonlight & cover-tinted lantern reflections + slow double-tail koi silhouettes.
 * - Typography: Alternating flowing cursive vertical columns & poetic scatter; each vocal onset
 *   drops a concentric water ripple at the glyph center while ink blooms crisp, and old phrases
 *   dissolve into drifting water streaks.
 * - VFX & Ornaments: Fresnel gold-glint water highlights, drifting lotus leaves / crimson maple
 *   petals, and a vermilion cinnabar seal stamped on chorus downbeats.
 */
export const InkLotusPondMode: React.FC<StageModeRendererProps> = (props) => {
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

    let lastTrackId = '';
    let lastLineIdx = -999;
    let lastLitCharKey = '';
    let lastLineText = '';
    let lastSealStampSec = -10;
    let prevTimeSec = 0;
    const ripples: PondRippleSource[] = [];
    let dissolvingLines: DissolvingInkLine[] = [];

    const rng = createSeededRng(270101);
    const petals = Array.from({ length: 22 }, () => ({
      nx: rng(),
      ny: rng(),
      vx: 0.008 + rng() * 0.012,
      vy: 0.003 + rng() * 0.008,
      rot: rng() * Math.PI * 2,
      vRot: (rng() - 0.5) * 0.45,
      size: 6 + rng() * 10,
      isLotusLeaf: rng() > 0.72,
    }));
    const glintSeeds = Array.from({ length: 42 }, () => ({
      nx: 0.06 + rng() * 0.88,
      ny: 0.08 + rng() * 0.84,
      phase: rng() * Math.PI * 2,
    }));

    const drawKoiSilhouette = (
      x: number,
      y: number,
      heading: number,
      tailPhase: number,
      scale: number,
      accentHex: string,
      isGold: boolean
    ) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(heading);
      ctx.scale(scale, scale);

      const wag = Math.sin(tailPhase) * 9;
      const bodyGrad = ctx.createLinearGradient(28, 0, -48, 0);
      if (isGold) {
        bodyGrad.addColorStop(0, hexToRgba(accentHex, 0.28));
        bodyGrad.addColorStop(0.55, 'rgba(218, 86, 58, 0.22)');
        bodyGrad.addColorStop(1, 'rgba(180, 62, 42, 0.05)');
      } else {
        bodyGrad.addColorStop(0, 'rgba(210, 224, 232, 0.16)');
        bodyGrad.addColorStop(0.6, 'rgba(112, 134, 146, 0.12)');
        bodyGrad.addColorStop(1, 'rgba(72, 92, 108, 0.03)');
      }

      // Sleek koi torso
      ctx.fillStyle = bodyGrad;
      ctx.beginPath();
      ctx.moveTo(30, 0);
      ctx.bezierCurveTo(18, -14, -14, -11, -34, wag * 0.45);
      ctx.bezierCurveTo(-14, 11, 18, 14, 30, 0);
      ctx.fill();

      // Pectoral fins
      ctx.beginPath();
      ctx.moveTo(8, -7);
      ctx.quadraticCurveTo(-2, -24, -12, -13);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(8, 7);
      ctx.quadraticCurveTo(-2, 24, -12, 13);
      ctx.closePath();
      ctx.fill();

      // Double flowing veil tail
      ctx.beginPath();
      ctx.moveTo(-31, wag * 0.4);
      ctx.quadraticCurveTo(-48, wag - 13, -58, wag * 1.25 - 6);
      ctx.quadraticCurveTo(-44, wag * 0.85, -34, wag * 0.45);
      ctx.quadraticCurveTo(-48, wag + 13, -58, wag * 1.25 + 6);
      ctx.quadraticCurveTo(-44, wag * 0.85, -31, wag * 0.4);
      ctx.fill();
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
      const pal = buildCinemaPalette(p.themeAccent);
      const [ar, ag, ab] = parseHexRgb(p.themeAccent || '#e6c37a');

      // Reset temporal state cleanly on track switch or backward seek / out-of-order export jump
      if (lyricState.trackId !== lastTrackId || timeSec < prevTimeSec - 0.05) {
        lastTrackId = lyricState.trackId;
        ripples.length = 0;
        dissolvingLines = [];
        lastSealStampSec = -10;
        lastLineIdx = -999;
        lastLitCharKey = '';
        lastLineText = '';
      }
      prevTimeSec = timeSec;

      const lineIdx = Math.max(0, lyricState.activeIdx);
      if (lineIdx !== lastLineIdx && lyricState.activeText.trim()) {
        if (lastLineText) {
          dissolvingLines = [
            ...dissolvingLines.filter((d) => timeSec - d.endedSec < 3.6).slice(-1),
            {
              text: lastLineText,
              lineIdx: Math.max(0, lastLineIdx),
              endedSec: timeSec,
              vertical: lastLineIdx % 2 === 0,
            },
          ];
        }
        lastLineIdx = lineIdx;
        lastLineText = lyricState.activeText;
        lastLitCharKey = '';
      }

      // Deterministic ambient rain drops + bass edge ripples
      const ambientDropTick = Math.floor(timeSec * (p.qualityTier === 'eco' ? 1.1 : 2.1));
      if (ripples.length === 0 || (timeSec - ripples[ripples.length - 1].birthSec > 1.6 && p.qualityTier !== 'eco')) {
        const dropRng = createSeededRng(270199 + ambientDropTick * 37);
        ripples.push({
          x: (0.12 + dropRng() * 0.76) * w,
          y: (0.14 + dropRng() * 0.72) * h,
          birthSec: timeSec,
          strength: 0.45 + audio.bass * 0.35,
        });
      }
      if (audio.beatImpulse > 0.72 && p.chorusActive && timeSec - lastSealStampSec > 1.4) {
        lastSealStampSec = timeSec;
      }
      // Prune expired ripples
      while (ripples.length > 18 || (ripples.length > 0 && timeSec - ripples[0].birthSec > 4.2)) {
        ripples.shift();
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // 1. Background: Obsidian Mirror Pond + Moonlight/Lantern Reflections + Koi Silhouettes
      if (!p.transparentBg) {
        const bgGrad = ctx.createRadialGradient(w * 0.52, h * 0.36, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.85);
        bgGrad.addColorStop(0, `rgb(${Math.round(14 + ar * 0.06)}, ${Math.round(22 + ag * 0.06)}, ${Math.round(28 + ab * 0.07)})`);
        bgGrad.addColorStop(0.55, '#090d11');
        bgGrad.addColorStop(1, '#040608');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, w, h);

        // Diffused moonlight & warm lantern reflections shimmering vertically on water
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        const moonX = w * 0.24;
        const moonY = h * 0.22;
        const moonGrad = ctx.createRadialGradient(moonX, moonY, 8, moonX, moonY, Math.min(w, h) * 0.38);
        moonGrad.addColorStop(0, 'rgba(220, 236, 250, 0.22)');
        moonGrad.addColorStop(0.45, 'rgba(130, 168, 198, 0.08)');
        moonGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = moonGrad;
        ctx.fillRect(0, 0, w, h);

        const lanternX = w * 0.78;
        const lanternY = h * 0.26;
        const lanternGrad = ctx.createRadialGradient(lanternX, lanternY, 10, lanternX, lanternY, Math.min(w, h) * 0.42);
        lanternGrad.addColorStop(0, hexToRgba(pal.accentHex, 0.26 + audio.mid * 0.1));
        lanternGrad.addColorStop(0.48, hexToRgba(pal.accentHex, 0.08));
        lanternGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = lanternGrad;
        ctx.fillRect(0, 0, w, h);

        // Rippled horizontal light shimmer streaks on pond surface
        const streakCount = p.qualityTier === 'eco' ? 8 : 16;
        for (let i = 0; i < streakCount; i++) {
          const sy = h * (0.28 + (i / streakCount) * 0.62);
          const sw = 44 + Math.sin(timeSec * 1.3 + i * 2.1) * 26;
          const sx = (i % 2 === 0 ? moonX : lanternX) + Math.sin(timeSec * 1.1 + i * 1.4) * 28 * motionScale;
          ctx.fillStyle =
            i % 2 === 0
              ? `rgba(218, 234, 248, ${(0.045 + audio.high * 0.03).toFixed(3)})`
              : hexToRgba(pal.accentHex, 0.055 + audio.mid * 0.035);
          ctx.fillRect(sx - sw * 0.5, sy, sw, 1.5);
        }
        ctx.restore();

        // Underwater translucent koi silhouettes gliding beneath the ink surface
        const koiCount = p.qualityTier === 'eco' ? 1 : p.qualityTier === 'balanced' ? 2 : 3;
        for (let k = 0; k < koiCount; k++) {
          const pose = computeKoiFishPose(timeSec, k, w, h);
          drawKoiSilhouette(pose.x, pose.y, pose.headingRad, pose.tailPhase, pose.scale, pal.accentHex, k === 0);
        }
      }

      // 2. Concentric Water Ripples + Fresnel Specular Gold Glints
      ctx.save();
      for (const src of ripples) {
        const age = timeSec - src.birthSec;
        for (let ring = 0; ring < 2; ring++) {
          const rState = evaluatePondRippleRing(age - ring * 0.16, Math.min(w, h) * 0.34, 118, 1.18);
          if (!rState.alive) continue;
          ctx.strokeStyle =
            ring === 0
              ? hexToRgba(pal.accentHex, rState.alpha * 0.42 * p.tuning.glow)
              : `rgba(210, 232, 246, ${(rState.alpha * 0.24).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.8, (2.2 - ring * 0.55) * rState.alpha);
          ctx.beginPath();
          ctx.ellipse(src.x, src.y, rState.radius, rState.radius * 0.72, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Wave-displaced Fresnel gold sparkle specks across the pond
      const glintLimit = p.qualityTier === 'eco' ? 14 : Math.round(glintSeeds.length * Math.min(1.4, p.tuning.density));
      for (let i = 0; i < Math.min(glintSeeds.length, glintLimit); i++) {
        const gs = glintSeeds[i];
        const gx = gs.nx * w;
        const gy = gs.ny * h;
        const disp = evaluatePondWaveDisplacement(gx, gy, ripples, timeSec);
        const sparkle = clamp01(Math.abs(disp.height) * 1.45 + Math.max(0, Math.sin(timeSec * 2.2 + gs.phase)) * 0.22 * audio.high);
        if (sparkle < 0.14) continue;
        ctx.fillStyle = hexToRgba(pal.accentHex, sparkle * 0.55 * p.tuning.glow);
        ctx.beginPath();
        ctx.arc(gx + disp.dx * 12, gy + disp.dy * 8, 1.1 + sparkle * 1.9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 3. Drifting Lotus Leaves & Crimson Maple Petals
      const petalLimit = p.qualityTier === 'eco' ? 8 : Math.min(petals.length, Math.round(petals.length * p.tuning.density));
      ctx.save();
      for (let i = 0; i < petalLimit; i++) {
        const pt = petals[i];
        const px = ((pt.nx + timeSec * pt.vx * motionScale) % 1.12 - 0.06) * w;
        const py = ((pt.ny + timeSec * pt.vy * motionScale + Math.sin(timeSec * 0.7 + i) * 0.015) % 1.12 - 0.06) * h;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(pt.rot + timeSec * pt.vRot * motionScale);
        if (pt.isLotusLeaf) {
          ctx.fillStyle = 'rgba(34, 72, 62, 0.34)';
          ctx.strokeStyle = 'rgba(126, 178, 152, 0.22)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(0, 0, pt.size * 1.45, 0.18, Math.PI * 2 - 0.18);
          ctx.lineTo(0, 0);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillStyle = 'rgba(196, 56, 48, 0.56)';
          ctx.beginPath();
          ctx.ellipse(0, 0, pt.size * 0.78, pt.size * 0.38, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      ctx.restore();

      // 4. Typography: Dissolving Past Lines + Flowing Cursive Vertical/Scattered Active Lyrics
      if (p.showLyrics) {
        const basePx = Math.round(Math.min(w, h) * 0.078 * p.tuning.fontScale);
        const calligFont = lyricState.fontCss;

        // A) Previous line dissolving into water streaks
        for (const old of dissolvingLines) {
          const diss = computeInkDissolveState(timeSec - old.endedSec);
          if (diss.alpha <= 0.03) continue;
          const oldChars = Array.from(old.text).slice(0, 14);
          ctx.save();
          ctx.font = `600 ${Math.round(basePx * 0.76)}px ${calligFont}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const sx = old.vertical ? w * 0.22 : w * 0.5;
          for (let c = 0; c < oldChars.length; c++) {
            const cx = old.vertical ? sx : sx + (c - (oldChars.length - 1) * 0.5) * basePx * 0.84;
            const cy = old.vertical
              ? h * 0.24 + c * basePx * 0.84 + diss.stretchPx * 0.5
              : h * 0.68 + diss.stretchPx * 0.45 + Math.sin(c + timeSec) * 4;
            ctx.fillStyle = `rgba(196, 214, 224, ${(diss.alpha * 0.24).toFixed(3)})`;
            ctx.fillText(oldChars[c], cx + diss.blurExpandPx * 0.35, cy);
            ctx.fillText(oldChars[c], cx - diss.blurExpandPx * 0.35, cy + diss.stretchPx * 0.12);
          }
          ctx.restore();
        }

        // B) Active Line — Alternate Vertical Cursive Columns & Poetic Horizontal Scatter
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
        // Columns only while each token gets one of its own; longer lines flow like stepping stones
        const isPortrait = w < h * 0.92;
        const isVertical = lineIdx % 2 === 0 && tokens.length <= 5 && !/[A-Za-z]{2}/.test(lyricState.activeText);
        const tokenPx = tokens.map((tok) => basePx * (tok.tier === 'hero' ? 1.38 : tok.tier === 'bridge' ? 0.84 : 1.04));
        ctx.font = `700 100px ${calligFont}`;
        const tokenW = tokens.map((tok, i) => Math.max(tokenPx[i] * 0.3, (ctx.measureText(tok.text).width / 100) * tokenPx[i]) + basePx * 0.16);
        const fullW = tokenW.reduce((sum, v) => sum + v, 0);
        const rowCount = Math.max(1, Math.min(isPortrait ? 3 : 2, Math.ceil(fullW / (w * 0.8))));
        const rowOf: number[] = [];
        const rowW = new Array<number>(rowCount).fill(0);
        let walked = 0;
        for (const tw of tokenW) {
          const row = Math.min(rowCount - 1, Math.floor(((walked + tw * 0.5) / Math.max(1, fullW)) * rowCount));
          rowOf.push(row);
          rowW[row] += tw;
          walked += tw;
        }
        const flowScale = Math.min(1, (w * 0.8) / Math.max(1, ...rowW));
        const rowPen = rowW.map((v) => w * 0.5 - v * flowScale * 0.5);
        const lineRng = createSeededRng(hashLayoutSeed(lineIdx, lyricState.activeText));

        let sealX = w * 0.78;
        let sealY = h * 0.62;

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
          const tok = tokens[tIdx];
          const st = states[tIdx];
          const isHero = tok.tier === 'hero';
          const chars = Array.from(tok.text);
          const fontPx = isVertical
            ? Math.max(14, Math.min(tokenPx[tIdx], (h * (isPortrait ? 0.46 : 0.62)) / Math.max(1, chars.length * 1.05), (w * 0.38) / Math.max(1, tokens.length - 1)))
            : Math.max(12, tokenPx[tIdx] * flowScale);

          // Right-to-left classical vertical columns vs staggered horizontal river stones
          const colX = isVertical
            ? w * 0.74 - (tIdx / Math.max(1, tokens.length - 1 || 1)) * w * 0.48 + (lineRng() - 0.5) * 12
            : rowPen[rowOf[tIdx]] + tokenW[tIdx] * flowScale * 0.5;
          rowPen[rowOf[tIdx]] += tokenW[tIdx] * flowScale;
          const baseY = isVertical
            ? h * (isPortrait ? 0.39 : 0.5) - ((chars.length - 1) * fontPx * 0.52) + (lineRng() - 0.5) * 20
            : h * (isPortrait ? 0.42 : 0.47) + (rowOf[tIdx] - (rowCount - 1) * 0.5) * basePx * 1.7 + (tIdx % 2 === 0 ? -0.09 : 0.09) * basePx;

          ctx.font = `${isHero ? 700 : 600} ${fontPx}px ${calligFont}`;

          // Real advances, so Latin words are not spaced like Chinese characters
          const adv = chars.map((ch) => Math.max(fontPx * 0.22, ctx.measureText(ch).width));
          const wordW = adv.reduce((sum, v) => sum + v, 0);
          let pen = -wordW * 0.5;
          const charX = adv.map((v) => {
            pen += v;
            return pen - v * 0.5;
          });

          for (let c = 0; c < chars.length; c++) {
            const charTiming = tok.chars[c];
            const charStart = charTiming?.startMs ?? tok.startMs;
            const charEnd = charTiming?.endMs ?? tok.endMs;
            const sinceMs = lyricState.effectiveMs - charStart;
            const charProg =
              sinceMs <= 0
                ? 0
                : charEnd > charStart
                  ? clamp01(sinceMs / Math.max(80, charEnd - charStart))
                  : 1;
            const isLit = sinceMs >= 0 || st.isSung;
            const isActiveChar = sinceMs >= 0 && lyricState.effectiveMs <= charEnd + 120;

            const gx = isVertical ? colX : colX + charX[c];
            const gy = isVertical ? baseY + c * fontPx * 1.05 : baseY;

            // Inject concentric water ripple right at glyph center when vocal strikes this character
            const charKey = `${lineIdx}:${tIdx}:${c}`;
            if (isActiveChar && charKey !== lastLitCharKey) {
              lastLitCharKey = charKey;
              ripples.push({
                x: gx,
                y: gy,
                birthSec: timeSec,
                strength: isHero ? 1.0 : 0.72,
              });
            }
            if (isHero && c === chars.length - 1) {
              sealX = gx + fontPx * 0.68;
              sealY = gy + fontPx * 0.36;
            }

            const disp = evaluatePondWaveDisplacement(gx, gy, ripples, timeSec);
            const bloom = isLit ? easeOutExpo(Math.max(0.25, charProg)) : 0;
            const scale = isLit ? 0.84 + bloom * 0.16 + (isActiveChar ? 0.08 * audio.vocal : 0) : 0.94;
            const alpha = isLit ? 0.96 : 0.5 + 0.2 * st.anticipationProgress;

            ctx.save();
            ctx.translate(gx + disp.dx * 5 * motionScale, gy + disp.dy * 4 * motionScale);
            ctx.scale(scale, scale);

            // Soft ink-bleed halo beneath newly landed calligraphy stroke
            if (isLit) {
              ctx.fillStyle = `rgba(8, 12, 16, ${(0.38 * bloom).toFixed(3)})`;
              ctx.fillText(chars[c], 3, 4);
            }

            drawSoftLuminousText(ctx, chars[c], 0, 0, {
              color: isLit ? '#f6f2e8' : 'rgba(182, 198, 210, 0.8)',
              glowColor: isHero ? hexToRgba(pal.accentHex, 0.95) : 'rgba(202, 228, 245, 0.8)',
              glowStrength: isLit ? (isActiveChar ? 0.8 : 0.3) * p.tuning.glow : 0,
              alpha,
            });
            ctx.restore();
          }
        }
        ctx.restore();

        // 5. Ornament: Vermilion Cinnabar Seal Stamp (`墨池`) on Chorus Downbeats
        const sealAge = timeSec - lastSealStampSec;
        if (p.chorusActive || (sealAge >= 0 && sealAge < 3.5)) {
          const punch = sealAge >= 0 && sealAge < 0.25 ? 1.24 - easeOutExpo(sealAge / 0.25) * 0.24 : 1;
          const sealAlpha = p.chorusActive ? 0.88 : clamp01(1 - sealAge / 3.5) * 0.82;
          ctx.save();
          ctx.translate(Math.min(w - 58, sealX), Math.min(h - 90, sealY));
          ctx.scale(punch, punch);
          ctx.globalAlpha = sealAlpha;
          ctx.fillStyle = '#c83428';
          ctx.strokeStyle = '#f3d8cf';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.roundRect(-16, -16, 32, 32, 4);
          ctx.fill();
          ctx.stroke();
          ctx.font = `700 11px "KaiTi", "STSong", serif`;
          ctx.fillStyle = '#fff5ee';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('墨', 0, -5.5);
          ctx.fillText('韵', 0, 6.5);
          ctx.restore();
        }

        drawCinemaWhisperPreview(ctx, w, h, lyricState.nextText, lyricState.fontCss, 0.24);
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
