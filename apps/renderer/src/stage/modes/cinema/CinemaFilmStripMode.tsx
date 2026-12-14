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
  computeCountdownDialState,
  computeFilmFrameTelemetry,
  computeReelChangeJitterPx,
} from './v27StageKernels';

/**
 * v2.7 Cinema Stage Mode 04: `cinema_film_strip` (银幕胶卷 · 35mm 放映室)
 * - Background: Dust-lit 35mm projector beam illuminating a warm silver screen + stepping
 *   left/right film sprocket tracks + restrained 24fps projector flicker & silver-halide grain.
 * - Typography: Classic anamorphic cinema subtitles (active line + subtle translation/next line)
 *   + authentic vertical film-gate pull jitter on line change + retro `3 · 2 · 1` countdown leader
 *   during instrumental interludes.
 * - VFX & Ornaments: Occasional vertical film scratches, upper-right changeover Cue Mark dots,
 *   and orange-red edge print (`AURUNE 400TX · 24FPS`).
 */
export const CinemaFilmStripMode: React.FC<StageModeRendererProps> = (props) => {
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
    let lastLineChangeSec = -10;

    const rng = createSeededRng(270404);
    const beamDust = Array.from({ length: 38 }, () => ({
      nx: 0.1 + rng() * 0.8,
      ny: rng(),
      r: 0.8 + rng() * 1.9,
      vx: (rng() - 0.5) * 0.014,
      vy: 0.008 + rng() * 0.015,
    }));

    const render = (nowMs: number) => {
      const p = propsRef.current;
      if (!p.active) return;
      if (shouldSkipCinemaFrame(p.surface, p.qualityTier, nowMs, lastPaintedRef, true)) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const { w, h, dpr } = syncCanvasSize(canvas, p.qualityTier, p.surface);
      const motionScale = p.motion <= 0.25 ? 0.12 : Math.min(1.5, p.motion);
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

      const lineIdx = Math.max(0, lyricState.activeIdx);
      if (lyricState.trackId !== lastTrackId) {
        lastTrackId = lyricState.trackId;
        lastLineIdx = -999;
        lastLineChangeSec = timeSec;
      }
      if (lineIdx !== lastLineIdx || timeSec < lastLineChangeSec) {
        lastLineIdx = lineIdx;
        lastLineChangeSec = timeSec;
      }

      const telemetry = computeFilmFrameTelemetry(timeSec, 24, motionScale);
      const jitterY = computeReelChangeJitterPx((timeSec - lastLineChangeSec) * 1000, motionScale);

      const stripW = Math.max(46, Math.min(76, w * 0.062));
      const frameX = stripW;
      const frameW = Math.max(200, w - stripW * 2);
      const letterboxH = h * 0.115;

      // Determine interlude remaining seconds for retro `3 · 2 · 1` countdown leader
      let interludeRemSec = -1;
      if (lyricState.lines.length > 0 && lyricState.activeIdx < 0) {
        interludeRemSec = (lyricState.lines[0].startMs - lyricState.effectiveMs) / 1000;
      } else if (lyricState.nextLine && lyricState.activeLine) {
        const gapMs = lyricState.nextLine.startMs - lyricState.activeLine.endMs;
        if (gapMs > 3800 && lyricState.effectiveMs > lyricState.activeLine.endMs) {
          interludeRemSec = (lyricState.nextLine.startMs - lyricState.effectiveMs) / 1000;
        }
      }
      const countdown = computeCountdownDialState(interludeRemSec);

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // 1. Background: Warm Silver Screen + Projector Beam Cone + Monochrome Album Wash
      if (!p.transparentBg) {
        ctx.fillStyle = '#09090b';
        ctx.fillRect(0, 0, w, h);

        // Silver screen projection area
        ctx.save();
        ctx.beginPath();
        ctx.rect(frameX, letterboxH, frameW, h - letterboxH * 2);
        ctx.clip();

        const screenGrad = ctx.createRadialGradient(
          w * 0.5,
          h * 0.44,
          Math.min(w, h) * 0.08,
          w * 0.5,
          h * 0.5,
          Math.max(frameW, h) * 0.72
        );
        const lum = Math.round(44 * telemetry.flickerGain);
        screenGrad.addColorStop(0, `rgb(${lum + 14}, ${lum + 10}, ${lum + 2})`);
        screenGrad.addColorStop(0.55, `rgb(${Math.round(lum * 0.52)}, ${Math.round(lum * 0.48)}, ${Math.round(lum * 0.42)})`);
        screenGrad.addColorStop(1, '#0d0c0b');
        ctx.fillStyle = screenGrad;
        ctx.fillRect(frameX, letterboxH, frameW, h - letterboxH * 2);

        // Soft diffused monochrome album cover backdrop projected onto cinema screen
        const coverImg = getCachedStageCover(p.coverImageUrl);
        if (coverImg && coverImg.complete && coverImg.naturalWidth > 0) {
          ctx.save();
          ctx.globalAlpha = 0.22 * telemetry.flickerGain;
          const imgScale = Math.max(frameW / coverImg.naturalWidth, (h - letterboxH * 2) / coverImg.naturalHeight);
          const dw = coverImg.naturalWidth * imgScale;
          const dh = coverImg.naturalHeight * imgScale;
          ctx.drawImage(coverImg, w * 0.5 - dw * 0.5, h * 0.5 - dh * 0.5 + jitterY * 0.5, dw, dh);
          ctx.fillStyle = 'rgba(26, 22, 18, 0.58)';
          ctx.fillRect(frameX, letterboxH, frameW, h - letterboxH * 2);
          ctx.restore();
        }

        // Volumetric projector beam cone descending from top-center booth aperture
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        const beamGrad = ctx.createLinearGradient(w * 0.5, letterboxH, w * 0.5, h - letterboxH);
        beamGrad.addColorStop(0, `rgba(255, 240, 206, ${(0.16 * telemetry.flickerGain * p.tuning.glow).toFixed(3)})`);
        beamGrad.addColorStop(0.65, hexToRgba(pal.accentHex, 0.065 * p.tuning.glow));
        beamGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = beamGrad;
        ctx.beginPath();
        ctx.moveTo(w * 0.41, letterboxH);
        ctx.lineTo(w * 0.59, letterboxH);
        ctx.lineTo(frameX + frameW * 0.96, h - letterboxH);
        ctx.lineTo(frameX + frameW * 0.04, h - letterboxH);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        // Projector beam dust motes
        const dustLimit = p.qualityTier === 'eco' ? 14 : beamDust.length;
        for (let i = 0; i < dustLimit; i++) {
          const d = beamDust[i];
          const dx = ((d.nx + timeSec * d.vx * motionScale + 10) % 1) * w;
          const dy = ((d.ny + timeSec * d.vy * motionScale) % 1) * h;
          ctx.fillStyle = 'rgba(255, 242, 212, 0.24)';
          ctx.beginPath();
          ctx.arc(dx, dy, d.r, 0, Math.PI * 2);
          ctx.fill();
        }

        // Deterministic silver-halide film grain specks & occasional vertical scratches
        const grainRng = createSeededRng(270499 + telemetry.frameNumber * 13);
        const grainCount = p.qualityTier === 'eco' ? 28 : p.qualityTier === 'balanced' ? 68 : 115;
        for (let g = 0; g < grainCount; g++) {
          const gx = frameX + grainRng() * frameW;
          const gy = letterboxH + grainRng() * (h - letterboxH * 2);
          const bright = grainRng() > 0.5;
          ctx.fillStyle = bright ? 'rgba(255, 246, 224, 0.085)' : 'rgba(0, 0, 0, 0.14)';
          ctx.fillRect(gx, gy, 1.5, 1.5);
        }
        if (grainRng() > 0.62 && motionScale > 0.2) {
          const sx = frameX + (0.12 + grainRng() * 0.76) * frameW;
          ctx.strokeStyle = 'rgba(255, 242, 218, 0.16)';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(sx, letterboxH);
          ctx.lineTo(sx + (grainRng() - 0.5) * 4, h - letterboxH);
          ctx.stroke();
        }

        // Retro 35mm Countdown Leader Ring (`3 · 2 · 1`) during instrumental interludes
        if (countdown.visible) {
          const r = Math.min(frameW, h - letterboxH * 2) * 0.24;
          const cx = w * 0.5;
          const cy = h * 0.47;
          ctx.save();
          ctx.strokeStyle = 'rgba(246, 238, 220, 0.62)';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(cx, cy, r * 0.84, 0, Math.PI * 2);
          ctx.stroke();

          // Crosshair & clock radar sweep wedge
          ctx.beginPath();
          ctx.moveTo(cx - r * 1.15, cy);
          ctx.lineTo(cx + r * 1.15, cy);
          ctx.moveTo(cx, cy - r * 1.15);
          ctx.lineTo(cx, cy + r * 1.15);
          ctx.stroke();

          ctx.fillStyle = 'rgba(246, 238, 220, 0.18)';
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.arc(cx, cy, r, -Math.PI * 0.5, -Math.PI * 0.5 + countdown.sweepPhase01 * Math.PI * 2);
          ctx.closePath();
          ctx.fill();

          ctx.font = `700 ${Math.round(r * 1.05)}px monospace`;
          ctx.fillStyle = '#fff5e0';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(countdown.digit), cx, cy + 4);
          ctx.restore();
        }

        // Changeover Cue Mark circle in top-right screen corner
        if (telemetry.cueMarkActive) {
          ctx.strokeStyle = 'rgba(255, 240, 206, 0.72)';
          ctx.fillStyle = 'rgba(18, 16, 14, 0.8)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(frameX + frameW - 34, letterboxH + 34, 11, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        ctx.restore();

        // Top & Bottom Anamorphic Letterbox Frame Borders + Frame-Gate Divider Line
        ctx.fillStyle = '#070709';
        ctx.fillRect(frameX, 0, frameW, letterboxH);
        ctx.fillRect(frameX, h - letterboxH, frameW, letterboxH);
        ctx.strokeStyle = 'rgba(255, 240, 210, 0.14)';
        ctx.lineWidth = 1;
        ctx.strokeRect(frameX + 0.5, letterboxH + 0.5, frameW - 1, h - letterboxH * 2 - 1);

        // Left & Right 35mm Stepping Film Sprocket Strips + Orange-Red Edge Codes
        ctx.fillStyle = '#0d0c0c';
        ctx.fillRect(0, 0, stripW, h);
        ctx.fillRect(w - stripW, 0, stripW, h);

        const holeSpacing = 44;
        const holeOffset = telemetry.sprocketPhase * holeSpacing;
        const holeW = stripW * 0.42;
        const holeH = 22;
        ctx.fillStyle = '#1e1b18';
        ctx.strokeStyle = 'rgba(255, 232, 194, 0.18)';
        ctx.lineWidth = 1;
        for (let y = -holeSpacing + holeOffset; y < h + holeSpacing; y += holeSpacing) {
          // Left sprocket
          ctx.beginPath();
          ctx.roundRect((stripW - holeW) * 0.5, y, holeW, holeH, 4);
          ctx.fill();
          ctx.stroke();
          // Right sprocket
          ctx.beginPath();
          ctx.roundRect(w - stripW + (stripW - holeW) * 0.5, y, holeW, holeH, 4);
          ctx.fill();
          ctx.stroke();
        }

        // Authentic orange-red 35mm film edge imprint
        ctx.save();
        ctx.font = '700 10px monospace';
        ctx.fillStyle = 'rgba(235, 112, 46, 0.78)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.save();
        ctx.translate(stripW * 0.2, h * 0.5);
        ctx.rotate(-Math.PI * 0.5);
        ctx.fillText(`AURUNE 400TX · 24FPS · FR ${String(telemetry.frameNumber).padStart(5, '0')}`, 0, 0);
        ctx.restore();
        ctx.save();
        ctx.translate(w - stripW * 0.2, h * 0.5);
        ctx.rotate(Math.PI * 0.5);
        ctx.fillText(`SAFETY FILM · ${telemetry.timecode}`, 0, 0);
        ctx.restore();
        ctx.restore();
      }

      // 2. Dynamic Center-Stage 35mm Cinema Typography + Traveling Projector Spotlight + Optical Soundtrack Strip
      if (!p.transparentBg) {
        // Animated 35mm optical analog soundtrack waveform scrolling along inner-left gate margin
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 228, 176, 0.36)';
        ctx.lineWidth = 1.4;
        const trackX = frameX + 12;
        ctx.beginPath();
        for (let sy = letterboxH + 14; sy < h - letterboxH - 14; sy += 6) {
          const phase = sy * 0.055 - timeSec * 14 * motionScale;
          const amp = (2.5 + audio.vocal * 6.5 + audio.bass * 3.5) * (0.45 + 0.55 * Math.sin(phase * 0.4));
          const ox = Math.sin(phase) * amp;
          if (sy === letterboxH + 14) ctx.moveTo(trackX + ox, sy);
          else ctx.lineTo(trackX + ox, sy);
        }
        ctx.stroke();
        ctx.restore();
      }

      if (p.showLyrics) {
        const subFont = lyricState.fontCss;
        const activePx = Math.round(Math.min(w, h) * 0.074 * p.tuning.fontScale);
        // Elevated right into the golden center-stage (no longer cramped at the bottom!)
        const stageY = h * 0.47 + jitterY;
        const lineAgeSec = Math.max(0, timeSec - lastLineChangeSec);
        const isPausedStatic = dtSec <= 0 && p.surface !== 'video_export';
        const enterT = p.motion <= 0.25 || isPausedStatic ? 1 : clamp01(lineAgeSec / 0.48);
        const enterEase = 1 - Math.pow(1 - enterT, 3);
        const breathScale = 1 + audio.chorusEnergy * 0.032 + Math.sin(timeSec * 1.4) * 0.008 * motionScale;

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        // Previous line drifting gently upward in warm sepia memory
        if (lyricState.prevText) {
          ctx.font = `400 ${Math.round(activePx * 0.46)}px ${subFont}`;
          const prevLift = (1 - enterEase) * 20;
          ctx.fillStyle = `rgba(242, 234, 218, ${(0.36 * (0.65 + 0.35 * enterEase)).toFixed(3)})`;
          ctx.fillText(lyricState.prevText, w * 0.5, stageY - activePx * 1.55 + prevLift, frameW * 0.82);
        }

        // Active center-stage cinema typography locked 1:1 to CanonicalCharTimeline `charStates`!
        const charStates = lyricState.charStates;
        const chars = charStates.length > 0 ? charStates.map((cs) => cs.char) : Array.from(lyricState.activeText);
        const displayText = chars.join('');
        ctx.font = `700 ${activePx}px ${subFont}`;
        const totalW = ctx.measureText(displayText).width;
        const fitScale = Math.min(1, (frameW * 0.82) / Math.max(1, totalW));

        // Traveling warm halogen spotlight locked to the exact pixel center of the active `charStates[c]` syllable!
        let spotOffsetPx = totalW * 0.5;
        if (charStates.length > 0 && totalW > 0) {
          let accX = 0;
          for (let c = 0; c < chars.length; c++) {
            const cw = ctx.measureText(chars[c]).width;
            const cs = charStates[c];
            if (cs?.isActive) {
              spotOffsetPx = accX + cw * clamp01(0.25 + cs.progress01 * 0.5);
              break;
            }
            if (cs && cs.isSung) {
              spotOffsetPx = accX + cw;
            }
            accX += cw;
          }
        }
        const spotX = w * 0.5 + (spotOffsetPx - totalW * 0.5) * fitScale;
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        const spotGrad = ctx.createRadialGradient(spotX, stageY, 6, spotX, stageY, activePx * 2.4);
        spotGrad.addColorStop(0, `rgba(255, 234, 184, ${(0.22 + audio.vocal * 0.14).toFixed(3)})`);
        spotGrad.addColorStop(0.55, hexToRgba(pal.accentHex, 0.08));
        spotGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = spotGrad;
        ctx.beginPath();
        ctx.arc(spotX, stageY, activePx * 2.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.translate(w * 0.5, stageY);
        ctx.scale(fitScale * breathScale, fitScale * breathScale);

        // Cinema framing accent bars framing the center hero lyric
        const barSpan = Math.min(totalW * 0.6 + 56, frameW * 0.44);
        ctx.fillStyle = `rgba(255, 224, 168, ${(0.28 * enterEase).toFixed(3)})`;
        ctx.fillRect(-barSpan * enterEase, -activePx * 0.82, barSpan * 2 * enterEase, 1.2);
        ctx.fillRect(-barSpan * enterEase, activePx * 0.82, barSpan * 2 * enterEase, 1.2);

        let cursorX = -totalW * 0.5;
        for (let c = 0; c < chars.length; c++) {
          const cw = ctx.measureText(chars[c]).width;
          const charEnter = p.motion <= 0.25 || isPausedStatic ? 1 : clamp01((lineAgeSec - c * 0.026) / 0.38);
          const charEase = 1 - Math.pow(1 - charEnter, 3);
          const cs = charStates[c];
          const charProg = cs ? cs.progress01 : 0;
          const isCur = Boolean(cs?.isActive);
          const isLit = Boolean(cs && (cs.isSung || cs.progress01 >= 0.04));

          const riseY = (1 - charEase) * 24 - (isCur ? 6 * Math.sin(clamp01(charProg) * Math.PI * 0.8 + 0.2) : 0);
          const popScale = isCur ? 1.11 + audio.beatImpulse * 0.04 : 0.92 + 0.08 * charEase;
          const charX = cursorX + cw * 0.5;

          ctx.save();
          ctx.translate(charX, riseY);
          ctx.scale(popScale, popScale);
          ctx.lineWidth = 3.2;
          ctx.strokeStyle = `rgba(10, 9, 8, ${(0.84 * charEase).toFixed(3)})`;
          ctx.strokeText(chars[c], 0, 0);

          drawSoftLuminousText(ctx, chars[c], 0, 0, {
            color: isCur ? '#ffffff' : isLit ? '#fff5dc' : 'rgba(232, 220, 194, 0.52)',
            glowColor: hexToRgba(pal.accentHex, 0.92),
            glowStrength: (isCur ? 1.15 : isLit ? 0.42 : 0) * p.tuning.glow,
            alpha: 0.98 * charEase,
          });
          ctx.restore();
          cursorX += cw;
        }
        ctx.restore();

        // Translation or Next Line cleanly balanced below center stage (well above bottom dock!)
        const secondaryText = lyricState.activeLine?.translation || lyricState.nextText;
        if (secondaryText) {
          ctx.font = `400 ${Math.round(activePx * 0.42)}px ${lyricState.fontCss}`;
          ctx.fillStyle = `rgba(246, 236, 212, ${(0.58 * enterEase).toFixed(3)})`;
          ctx.fillText(secondaryText, w * 0.5, stageY + activePx * 1.48, frameW * 0.82);
        }

        // Top letterbox title bar
        ctx.font = '500 11px monospace';
        ctx.fillStyle = 'rgba(244, 234, 212, 0.48)';
        ctx.fillText(
          `AURUNE SCREENING ROOM  ·  ${lyricState.trackTitle} — ${lyricState.trackArtist}`,
          w * 0.5,
          letterboxH * 0.5
        );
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
