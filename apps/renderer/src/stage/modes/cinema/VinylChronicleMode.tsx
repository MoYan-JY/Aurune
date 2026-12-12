// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { createSeededRng } from '../../core/layoutPacker';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01 } from './cinemaModeKernels';
import {
  buildCinemaPalette,
  drawSoftLuminousText,
  getCachedStageCover,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';
import {
  computeVinylTonearmAngleRad,
  computeVuNeedleAngleRad,
} from './v27StageKernels';

/**
 * v2.7 Cinema Stage Mode 03: `vinyl_chronicle` (黑胶纪年 · 唱针光纹)
 * - Background: Deep walnut & brushed gunmetal turntable plinth + spinning vinyl record
 *   with circular cover center label, radial micro-grooves, anisotropic fan sheen,
 *   and metallic tonearm steadily sweeping inward with playback progress.
 * - Typography: Dual-zone choreography — circular orbital lyrics circling the vinyl rim
 *   (magnifying under the stylus azimuth) paired with a crisp editorial liner-notes panel on the right.
 * - VFX & Ornaments: Floating warm vinyl dust motes, warm amber stylus LED, mini retro analog VU meter,
 *   and gentle film vignette.
 */
export const VinylChronicleMode: React.FC<StageModeRendererProps> = (props) => {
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

    // Continuous song-level character stream for silky curved LED marquee along the upper-left vinyl arc
    let arcStreamKey = '';
    let arcStreamChars: string[] = [];
    let arcLineStarts: number[] = [];
    let arcLineLengths: number[] = [];
    let smoothArcCursor = -1;

    const ensureArcStream = (lines: Array<{ text: string }>, fallbackTitle: string) => {
      const key =
        lines.length > 0
          ? `${lines.length}:${lines[0]?.text || ''}:${lines[lines.length - 1]?.text || ''}`
          : `fallback:${fallbackTitle}`;
      if (key === arcStreamKey) return;
      arcStreamKey = key;
      arcStreamChars = [];
      arcLineStarts = [];
      arcLineLengths = [];
      const src = lines.length > 0 ? lines : [{ text: fallbackTitle || 'Aurune' }];
      const sep = '   ·   ';
      for (let i = 0; i < src.length; i++) {
        const txt = (src[i]?.text || '').trim() || ' ';
        const arr = Array.from(txt);
        arcLineStarts.push(arcStreamChars.length);
        arcLineLengths.push(arr.length);
        for (const ch of arr) arcStreamChars.push(ch);
        if (i + 1 < src.length) {
          for (const sp of sep) arcStreamChars.push(sp);
        }
      }
      smoothArcCursor = -1;
    };

    const rng = createSeededRng(270303);
    const dustMotes = Array.from({ length: 34 }, () => ({
      nx: rng(),
      ny: rng(),
      r: 0.8 + rng() * 1.6,
      vx: (rng() - 0.5) * 0.012,
      vy: -0.004 - rng() * 0.008,
      alpha: 0.16 + rng() * 0.34,
    }));

    const render = (nowMs: number) => {
      const p = propsRef.current;
      if (!p.active) return;
      if (shouldSkipCinemaFrame(p.surface, p.qualityTier, nowMs, lastPaintedRef, true)) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const { w, h, dpr } = syncCanvasSize(canvas, p.qualityTier, p.surface);
      const motionScale = p.motion <= 0.25 ? 0.25 : Math.min(1.5, p.motion);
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
      const pal = buildCinemaPalette(p.themeAccent);

      // Compute normalized song progress for tonearm position
      const lastLineEnd = lyricState.lines.length > 0 ? lyricState.lines[lyricState.lines.length - 1].endMs : 180000;
      const trackProgress = clamp01(lyricState.effectiveMs / Math.max(15000, lastLineEnd));

      const isWide = w >= h * 1.15;
      const discCx = isWide ? w * 0.275 : w * 0.5;
      const discCy = isWide ? h * 0.49 : h * 0.285;
      // Refined proportion: sleeker vinyl disc with a prominent circular cover centerpiece
      const discR = isWide
        ? Math.min(w * 0.188, h * 0.285)
        : Math.min(w * 0.23, h * 0.165);

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // 1. Background: Walnut Wood & Brushed Black Metal Turntable Plinth
      if (!p.transparentBg) {
        const plinth = ctx.createLinearGradient(0, 0, w, h);
        plinth.addColorStop(0, '#1d1410');
        plinth.addColorStop(0.5, '#120e0c');
        plinth.addColorStop(1, '#090809');
        ctx.fillStyle = plinth;
        ctx.fillRect(0, 0, w, h);

        // Subtle horizontal brushed walnut / metal grain lines
        ctx.save();
        ctx.strokeStyle = 'rgba(232, 198, 152, 0.032)';
        ctx.lineWidth = 1;
        const grainStep = p.qualityTier === 'eco' ? 14 : 7;
        for (let y = 0; y < h; y += grainStep) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y + Math.sin(y * 0.04) * 2);
          ctx.stroke();
        }
        ctx.restore();

        // Warm studio lamp spotlight over platter
        const lamp = ctx.createRadialGradient(discCx, discCy, discR * 0.2, discCx, discCy, discR * 2.1);
        lamp.addColorStop(0, hexToRgba(pal.accentHex, 0.14 + audio.mid * 0.06));
        lamp.addColorStop(0.6, 'rgba(38, 24, 14, 0.08)');
        lamp.addColorStop(1, 'rgba(0, 0, 0, 0.56)');
        ctx.fillStyle = lamp;
        ctx.fillRect(0, 0, w, h);
      }

      // 2. Spinning Vinyl Platter, Micro-Grooves, Anisotropic Specular Cone & Circular Cover Label
      const spinAngle = timeSec * 1.15 * motionScale; // ~33.3 RPM stylistic pace
      ctx.save();
      ctx.translate(discCx, discCy);

      // Aluminum platter rim beneath vinyl
      ctx.fillStyle = '#222428';
      ctx.beginPath();
      ctx.arc(0, 0, discR * 1.045, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 240, 212, 0.18)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Deep black vinyl body
      const vinylGrad = ctx.createRadialGradient(0, 0, discR * 0.3, 0, 0, discR);
      vinylGrad.addColorStop(0, '#17171a');
      vinylGrad.addColorStop(0.65, '#0b0b0e');
      vinylGrad.addColorStop(1, '#16161b');
      ctx.fillStyle = vinylGrad;
      ctx.beginPath();
      ctx.arc(0, 0, discR, 0, Math.PI * 2);
      ctx.fill();

      // Anisotropic dual specular light wedges breathing gently with rotation
      const sheenAngle = -0.62 + Math.sin(timeSec * 0.9 * motionScale) * 0.08;
      for (let side = 0; side < 2; side++) {
        ctx.save();
        ctx.rotate(sheenAngle + side * Math.PI);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, discR * 0.985, -0.26, 0.26);
        ctx.closePath();
        const fanGrad = ctx.createLinearGradient(0, -discR * 0.35, discR, discR * 0.35);
        fanGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
        fanGrad.addColorStop(0.5, `rgba(255, 246, 232, ${(0.085 + audio.high * 0.055 * p.tuning.glow).toFixed(3)})`);
        fanGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = fanGrad;
        ctx.fill();
        ctx.restore();
      }

      // Fine concentric micro-grooves outside the larger prominent album cover label
      const grooveCount = p.qualityTier === 'eco' ? 16 : p.qualityTier === 'balanced' ? 28 : 40;
      for (let g = 0; g < grooveCount; g++) {
        const r = discR * (0.515 + (g / grooveCount) * 0.455);
        ctx.strokeStyle =
          g % 7 === 0
            ? 'rgba(255, 244, 224, 0.12)'
            : 'rgba(255, 255, 255, 0.045)';
        ctx.lineWidth = g % 7 === 0 ? 1.1 : 0.7;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Rotating center circular album cover label (prominent 49% diameter -> >2x larger artwork!)
      const labelR = discR * 0.49;
      ctx.save();
      ctx.rotate(spinAngle);
      ctx.beginPath();
      ctx.arc(0, 0, labelR, 0, Math.PI * 2);
      ctx.clip();

      const coverImg = getCachedStageCover(p.coverImageUrl);
      if (coverImg && coverImg.complete && coverImg.naturalWidth > 0) {
        ctx.drawImage(coverImg, -labelR, -labelR, labelR * 2, labelR * 2);
      } else {
        const labelGrad = ctx.createLinearGradient(-labelR, -labelR, labelR, labelR);
        labelGrad.addColorStop(0, pal.accentHex);
        labelGrad.addColorStop(1, '#3a2614');
        ctx.fillStyle = labelGrad;
        ctx.fillRect(-labelR, -labelR, labelR * 2, labelR * 2);
      }

      // Gold center label print ring
      ctx.strokeStyle = 'rgba(255, 246, 226, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, labelR * 0.86, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Metallic center spindle pin
      ctx.fillStyle = '#d7d1c4';
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(4, discR * 0.032), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 3. Metallic Tonearm + Warm Amber Stylus Indicator LED
      // Calibrated geometry: stylus tip sweeps strictly over the black grooved vinyl band (r = 0.89*R -> 0.62*R),
      // ALWAYS safely outside the center album cover label (labelR = 0.49*R)!
      const pivotX = discCx + discR * 1.16;
      const pivotY = discCy - discR * 0.74;
      const armAngle = computeVinylTonearmAngleRad(trackProgress);
      const armLen = discR * 1.06;

      ctx.save();
      ctx.translate(pivotX, pivotY);
      // Gimbal pivot base
      ctx.fillStyle = '#2e2d31';
      ctx.strokeStyle = 'rgba(255, 232, 198, 0.32)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(14, discR * 0.1), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Sweeping metallic tonearm tube
      ctx.rotate(Math.PI * 0.5 + armAngle);
      ctx.strokeStyle = '#cbc6bc';
      ctx.lineWidth = Math.max(3, discR * 0.024);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-discR * 0.16, 0);
      ctx.lineTo(armLen * 0.84, 0);
      ctx.lineTo(armLen, discR * 0.06);
      ctx.stroke();

      // Headshell cartridge & warm amber LED glow sitting squarely on the black vinyl grooves
      ctx.fillStyle = '#1b1a1d';
      ctx.fillRect(armLen - 8, discR * 0.025, 18, 9);
      ctx.fillStyle = `rgba(255, 178, 68, ${(0.72 + audio.vocal * 0.28).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(armLen + 2, discR * 0.068, 3.2 + audio.beatImpulse * 1.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 4. Typography Zone A (Curved LED Billboard Marquee on Upper-Left Vinyl Rim) + Zone B (Editorial Liner Sheet)
      if (p.showLyrics) {
        const chars = Array.from(lyricState.activeText.trim() || lyricState.trackTitle);
        const activeFloat = lyricState.activeCharFloat;
        const orbitR = discR * 1.14;
        const arcFontPx = Math.round(Math.max(14, discR * 0.105 * p.tuning.fontScale));

        // Zone A: Curved LED Marquee Window strictly bounded by Left Exit Gate (-0.98π) & Right Entry Gate (-0.44π):
        // Upcoming glyphs fade IN smoothly crossing the right gate, glide leftward along the rim, and fade OUT crossing the left gate!
        ensureArcStream(lyricState.lines, lyricState.trackTitle);
        const curLineIdx = Math.max(0, Math.min(arcLineStarts.length - 1, lyricState.activeIdx));
        const curLineStart = arcLineStarts[curLineIdx] ?? 0;
        const curLineLen = Math.max(1, arcLineLengths[curLineIdx] ?? 1);
        const targetArcCursor = curLineStart + Math.max(0, Math.min(curLineLen + 0.5, activeFloat));

        if (
          smoothArcCursor < 0 ||
          p.surface === 'video_export' ||
          dtSec <= 0 ||
          Math.abs(targetArcCursor - smoothArcCursor) > 22
        ) {
          smoothArcCursor = targetArcCursor;
        } else {
          smoothArcCursor += (targetArcCursor - smoothArcCursor) * (1 - Math.exp(-dtSec * 8.5));
        }

        const leftGateRad = -Math.PI * 0.98;   // Left yellow line (~9 o'clock): characters crossing left fade out smoothly
        const rightGateRad = -Math.PI * 0.44;  // Right yellow line (~11:30 o'clock): characters enter & fade in smoothly
        const centerWindowRad = (leftGateRad + rightGateRad) * 0.5;
        const fadeBandRad = 0.28; // Smooth LED edge fade band on both entry & exit gates
        const charStepRad = 0.125;

        ctx.save();
        // Subtle LED curved ticker boundary accents right at the left & right marquee gates
        for (const gateRad of [leftGateRad, rightGateRad]) {
          const gx0 = discCx + Math.cos(gateRad) * (orbitR - arcFontPx * 0.42);
          const gy0 = discCy + Math.sin(gateRad) * (orbitR - arcFontPx * 0.42);
          const gx1 = discCx + Math.cos(gateRad) * (orbitR + arcFontPx * 0.42);
          const gy1 = discCy + Math.sin(gateRad) * (orbitR + arcFontPx * 0.42);
          ctx.strokeStyle = hexToRgba(pal.accentHex, 0.34);
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(gx0, gy0);
          ctx.lineTo(gx1, gy1);
          ctx.stroke();
        }

        // Render sliding curved LED marquee window of characters around smoothArcCursor
        const winRadiusChars = Math.ceil(((rightGateRad - leftGateRad) * 0.5) / charStepRad) + 3;
        const minIdx = Math.max(0, Math.floor(smoothArcCursor) - winRadiusChars);
        const maxIdx = Math.min(arcStreamChars.length - 1, Math.ceil(smoothArcCursor) + winRadiusChars);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const smoothstep01 = (v: number) => {
          const c = clamp01(v);
          return c * c * (3 - 2 * c);
        };

        for (let idx = minIdx; idx <= maxIdx; idx++) {
          const ch = arcStreamChars[idx];
          if (!ch || ch === ' ') continue;
          const delta = idx - smoothArcCursor;
          const angle = centerWindowRad + delta * charStepRad;
          // Strictly clip outside [leftGateRad, rightGateRad]
          if (angle <= leftGateRad || angle >= rightGateRad) continue;

          // Smooth LED billboard fade-out at left exit gate & fade-in at right entry gate!
          const leftFade = smoothstep01((angle - leftGateRad) / fadeBandRad);
          const rightFade = smoothstep01((rightGateRad - angle) / fadeBandRad);
          const gateAlpha = leftFade * rightFade;
          if (gateAlpha <= 0.015) continue;

          const focus = Math.exp(-(delta * delta) * 0.6);
          const r = orbitR + focus * 6;
          const gx = discCx + Math.cos(angle) * r;
          const gy = discCy + Math.sin(angle) * r;
          const rotRad = angle + Math.PI * 0.5; // Guaranteed upright across [-0.98π, -0.44π]!
          const scale = 0.94 + focus * 0.24;

          ctx.save();
          ctx.translate(gx, gy);
          ctx.rotate(rotRad);
          ctx.scale(scale, scale);
          ctx.font = `${focus > 0.5 ? 700 : 400} ${arcFontPx}px ${lyricState.fontCss}`;
          drawSoftLuminousText(ctx, ch, 0, 0, {
            color: focus > 0.45 ? '#fff8ea' : ch === '·' ? hexToRgba(pal.accentHex, 0.72) : 'rgba(232, 222, 206, 0.72)',
            glowColor: hexToRgba(pal.accentHex, 0.92),
            glowStrength: focus * 1.15 * p.tuning.glow,
            alpha: gateAlpha * (0.55 + focus * 0.45),
          });
          ctx.restore();
        }
        ctx.restore();

        // Zone B: Generous Right-Side Editorial Sleeve Liner Card with spacious airy line spacing
        const cardX = isWide ? w * 0.52 : w * 0.06;
        const cardY = isWide ? h * 0.14 : h * 0.47;
        const cardW = isWide ? w * 0.42 : w * 0.88;
        const cardH = isWide ? h * 0.68 : Math.min(h * 0.175, Math.max(96, h * 0.65 - h * 0.47));

        ctx.save();
        ctx.fillStyle = p.transparentBg ? 'rgba(18, 15, 13, 0.58)' : 'rgba(246, 238, 224, 0.062)';
        ctx.strokeStyle = hexToRgba(pal.accentHex, 0.28);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(cardX, cardY, cardW, cardH, 14);
        ctx.fill();
        ctx.stroke();

        // Sleeve catalog header
        ctx.font = `600 12px monospace`;
        ctx.fillStyle = hexToRgba(pal.accentHex, 0.82);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(`AURUNE PRESSING · 33⅓ RPM · SIDE A`, cardX + 28, cardY + 22);

        // Generous airy vertical rhythm across the full height of the editorial sleeve card
        const linerPx = Math.round(Math.min(48, Math.max(28, cardW * 0.086) * p.tuning.fontScale));
        const subPx = Math.round(linerPx * 0.56);
        const midY = cardY + cardH * 0.5;
        const rowStep = Math.max(linerPx * 1.65, cardH * 0.155);
        const innerX = cardX + 28;
        const innerW = cardW - 56;

        ctx.textBaseline = 'middle';

        // Prev-2 & Prev-1 lines comfortably spaced above active lyric
        const prev2Text =
          lyricState.activeIdx >= 2 ? lyricState.lines[lyricState.activeIdx - 2]?.text || '' : '';
        if (prev2Text && isWide) {
          ctx.font = `400 ${Math.round(subPx * 0.88)}px ${lyricState.fontCss}`;
          ctx.fillStyle = 'rgba(235, 226, 210, 0.24)';
          ctx.fillText(prev2Text, innerX, midY - rowStep * 1.98, innerW);
        }
        if (lyricState.prevText && isWide) {
          ctx.font = `400 ${subPx}px ${lyricState.fontCss}`;
          ctx.fillStyle = 'rgba(235, 226, 210, 0.46)';
          ctx.fillText(lyricState.prevText, innerX, midY - rowStep * 1.04, innerW);
        }

        // Active line rendered per-character locked 1:1 to CanonicalCharTimeline `charStates`
        const charStates = lyricState.charStates;
        const syncedChars = charStates.length > 0 ? charStates.map((cs) => cs.char) : chars;
        ctx.font = `700 ${linerPx}px ${lyricState.fontCss}`;
        const activeMeasured = ctx.measureText(syncedChars.join('')).width;
        const activeFit = Math.min(1, innerW / Math.max(1, activeMeasured));
        ctx.save();
        ctx.translate(innerX, midY);
        ctx.scale(activeFit, activeFit);
        let curX = 0;
        for (let c = 0; c < syncedChars.length; c++) {
          const cw = ctx.measureText(syncedChars[c]).width;
          const cs = charStates[c];
          const isCur = Boolean(cs?.isActive);
          const isLit = Boolean(cs && (cs.isSung || cs.progress01 >= 0.04));
          const popLift = cs ? -cs.onsetPulse01 * 5.5 : 0;
          const popScale = isCur ? 1.07 : 1.0;
          ctx.save();
          ctx.translate(curX + cw * 0.5, popLift);
          ctx.scale(popScale, popScale);
          ctx.textAlign = 'center';
          drawSoftLuminousText(ctx, syncedChars[c], 0, 0, {
            color: isCur ? '#ffffff' : isLit ? '#fff2d6' : 'rgba(232, 222, 206, 0.4)',
            glowColor: hexToRgba(pal.accentHex, 0.9),
            glowStrength: (isCur ? 1.1 : isLit ? 0.45 : 0) * p.tuning.glow,
            alpha: 0.98,
          });
          ctx.restore();
          curX += cw;
        }
        // Subtle warm vocal progress underline with generous offset
        const progRatio = clamp01(activeFloat / Math.max(1, syncedChars.length));
        ctx.fillStyle = hexToRgba(pal.accentHex, 0.58);
        ctx.fillRect(0, linerPx * 0.72, activeMeasured * progRatio, 2.5);
        ctx.restore();

        // Next-1 & Next-2 lines comfortably spaced below active lyric
        if (lyricState.nextText && isWide) {
          ctx.font = `400 ${subPx}px ${lyricState.fontCss}`;
          ctx.fillStyle = 'rgba(235, 226, 210, 0.54)';
          ctx.fillText(lyricState.nextText, innerX, midY + rowStep * 1.04, innerW);
        }
        const next2Text =
          lyricState.activeIdx >= 0 && lyricState.activeIdx + 2 < lyricState.lines.length
            ? lyricState.lines[lyricState.activeIdx + 2]?.text || ''
            : '';
        if (next2Text && isWide) {
          ctx.font = `400 ${Math.round(subPx * 0.88)}px ${lyricState.fontCss}`;
          ctx.fillStyle = 'rgba(235, 226, 210, 0.26)';
          ctx.fillText(next2Text, innerX, midY + rowStep * 1.98, innerW);
        }

        // Track title & artist colophon
        if (isWide) {
          ctx.textBaseline = 'bottom';
          ctx.font = `500 13px ${lyricState.fontCss}`;
          ctx.fillStyle = 'rgba(222, 212, 196, 0.62)';
          ctx.fillText(`${lyricState.trackTitle} — ${lyricState.trackArtist}`, innerX, cardY + cardH - 22, innerW);
        }
        ctx.restore();
      }

      // 5. Ornament: Mini Retro Analog Needle VU Meter + Floating Vinyl Micro-Dust
      const vuW = 114;
      const vuH = 56;
      const vuX = w - vuW - 28;
      const vuY = h - vuH - 26;
      ctx.save();
      ctx.fillStyle = 'rgba(30, 22, 14, 0.72)';
      ctx.strokeStyle = hexToRgba(pal.accentHex, 0.42);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(vuX, vuY, vuW, vuH, 7);
      ctx.fill();
      ctx.stroke();

      // Warm backlit VU scale arc
      const vuCx = vuX + vuW * 0.5;
      const vuCy = vuY + vuH - 8;
      ctx.strokeStyle = 'rgba(255, 218, 152, 0.45)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(vuCx, vuCy, 34, -Math.PI * 0.78, -Math.PI * 0.22);
      ctx.stroke();
      // Red overload zone
      ctx.strokeStyle = 'rgba(242, 82, 62, 0.78)';
      ctx.beginPath();
      ctx.arc(vuCx, vuCy, 34, -Math.PI * 0.34, -Math.PI * 0.22);
      ctx.stroke();

      const needleAngle = computeVuNeedleAngleRad(audio.bass * 0.55 + audio.vocal * 0.45);
      ctx.strokeStyle = '#ffdf9e';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(vuCx, vuCy);
      ctx.lineTo(vuCx + Math.sin(needleAngle) * 36, vuCy - Math.cos(needleAngle) * 36);
      ctx.stroke();

      ctx.font = '700 9px monospace';
      ctx.fillStyle = 'rgba(255, 224, 170, 0.65)';
      ctx.textAlign = 'center';
      ctx.fillText('VU', vuCx, vuY + 14);
      ctx.restore();

      // Warm drifting vinyl dust specks
      const dustCount = p.qualityTier === 'eco' ? 12 : Math.min(dustMotes.length, Math.round(dustMotes.length * p.tuning.density));
      ctx.save();
      for (let i = 0; i < dustCount; i++) {
        const d = dustMotes[i];
        const dx = ((d.nx + timeSec * d.vx * motionScale + 10) % 1) * w;
        const dy = ((d.ny + timeSec * d.vy * motionScale + 10) % 1) * h;
        ctx.fillStyle = `rgba(255, 236, 198, ${(d.alpha * (0.7 + audio.high * 0.4)).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(dx, dy, d.r, 0, Math.PI * 2);
        ctx.fill();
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
