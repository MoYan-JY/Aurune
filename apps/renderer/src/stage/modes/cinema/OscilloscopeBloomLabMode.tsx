// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import type { StageModeRendererProps } from '../stageModeUtils';
import { clamp01 } from './cinemaModeKernels';
import {
  drawSoftLuminousText,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';
import {
  evaluatePhosphorDecayColor,
  sampleWaveformVoltageOffset,
} from './v27StageKernels';

interface PhosphorGhostLine {
  text: string;
  endedSec: number;
}

/**
 * v2.7 Cinema Stage Mode 10: `oscilloscope_bloom_lab` (声纹实验室 · 利萨茹示波)
 * - Background: Retro analog CRT dark-emerald phosphor display + precision `10×8` cm graticule
 *   (with `0.2`-div minor ticks along both center axes) + silky harmonic Lissajous figure
 *   driven smoothly by stereo vocal/bass/mid envelopes (clean, musical, never noisy scribble).
 * - Typography: Ultra-crisp high-resolution vector font outlined and illuminated cleanly by a
 *   real-time scanning electron beam (`lyricState.activeCharFloat` locked to audio vocal onsets),
 *   paired with subtle leading-edge laser spark and real CRT phosphor exponential decay.
 * - VFX & Ornaments: Four-corner monospace oscilloscope telemetry (`CH1: 500mV · XY MODE · BPM`),
 *   concave CRT glass reflection sheen, and dark bezel vignette.
 */
export const OscilloscopeBloomLabMode: React.FC<StageModeRendererProps> = (props) => {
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
    let lastLineText = '';
    let prevTimeSec = 0;
    let ghostLines: PhosphorGhostLine[] = [];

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
      const audio = sampleCinemaAudio(audioFilter, timeSec, dtSec, p.chorusActive, p.tuning.intensity, p.surface, {
        includeWaveform: true,
        waveformSize: p.qualityTier === 'eco' ? 128 : 192,
      });
      const lyricState = sampleStageModeLyrics(p, timeSec);

      if (lyricState.trackId !== lastTrackId || timeSec < prevTimeSec - 0.05) {
        lastTrackId = lyricState.trackId;
        ghostLines = [];
        lastLineIdx = -999;
        lastLineText = '';
      }
      prevTimeSec = timeSec;

      const lineIdx = Math.max(0, lyricState.activeIdx);
      if (lineIdx !== lastLineIdx && lyricState.activeText.trim()) {
        if (lastLineText) {
          ghostLines = [...ghostLines.filter((g) => timeSec - g.endedSec < 2.2).slice(-1), { text: lastLineText, endedSec: timeSec }];
        }
        lastLineIdx = lineIdx;
        lastLineText = lyricState.activeText;
      }

      const cx = w * 0.5;
      const cy = h * 0.5;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // 1. Background: Analog CRT Dark-Emerald Phosphor Screen + 10×8 Precision cm Graticule
      if (!p.transparentBg) {
        const crtGrad = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.08, cx, cy, Math.max(w, h) * 0.72);
        crtGrad.addColorStop(0, '#072219');
        crtGrad.addColorStop(0.62, '#04140e');
        crtGrad.addColorStop(1, '#010705');
        ctx.fillStyle = crtGrad;
        ctx.fillRect(0, 0, w, h);

        // Precision 10 × 8 cm division graticule
        const gridW = w * 0.88;
        const gridH = h * 0.8;
        const gx0 = (w - gridW) * 0.5;
        const gy0 = (h - gridH) * 0.5;
        const stepX = gridW / 10;
        const stepY = gridH / 8;

        ctx.save();
        ctx.strokeStyle = 'rgba(72, 232, 162, 0.13)';
        ctx.lineWidth = 1;
        for (let i = 0; i <= 10; i++) {
          const x = gx0 + i * stepX;
          ctx.beginPath();
          ctx.moveTo(x, gy0);
          ctx.lineTo(x, gy0 + gridH);
          ctx.stroke();
        }
        for (let j = 0; j <= 8; j++) {
          const y = gy0 + j * stepY;
          ctx.beginPath();
          ctx.moveTo(gx0, y);
          ctx.lineTo(gx0 + gridW, y);
          ctx.stroke();
        }

        // Center X & Y reticle axes with 0.2-division minor calibration ticks
        ctx.strokeStyle = 'rgba(94, 248, 178, 0.30)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(gx0, cy);
        ctx.lineTo(gx0 + gridW, cy);
        ctx.moveTo(cx, gy0);
        ctx.lineTo(cx, gy0 + gridH);
        ctx.stroke();

        for (let i = 0; i <= 50; i++) {
          const tx = gx0 + i * (stepX * 0.2);
          ctx.beginPath();
          ctx.moveTo(tx, cy - 3.5);
          ctx.lineTo(tx, cy + 3.5);
          ctx.stroke();
        }
        for (let j = 0; j <= 40; j++) {
          const ty = gy0 + j * (stepY * 0.2);
          ctx.beginPath();
          ctx.moveTo(cx - 3.5, ty);
          ctx.lineTo(cx + 3.5, ty);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 2. Silky Harmonic XY Lissajous Geometric Ribbon (clean musical phase-locked figure — zero chaotic scribble!)
      const lissRx = Math.min(w, h) * 0.31 * (0.9 + audio.bass * 0.18);
      const lissRy = Math.min(w, h) * 0.26 * (0.9 + audio.vocal * 0.18);
      const lissSegs = p.qualityTier === 'eco' ? 96 : 168;
      const harmonicA = 3;
      const harmonicB = p.chorusActive ? 4 : 2;
      const phaseDrift = timeSec * 0.42 * motionScale;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      const echoPasses = p.qualityTier === 'eco' ? 1 : 3;
      for (let pass = echoPasses - 1; pass >= 0; pass--) {
        const decay = evaluatePhosphorDecayColor(pass * 0.32, 1.7);
        const pPhase = phaseDrift - pass * 0.14;
        const scale = 1 - pass * 0.05;

        ctx.beginPath();
        for (let i = 0; i <= lissSegs; i++) {
          const u = (i / lissSegs) * Math.PI * 2;
          const microWave = sampleWaveformVoltageOffset(audio.waveLeft, i / lissSegs, 3.2 * audio.vocal * motionScale);
          const lx = Math.sin(u * harmonicA + pPhase) * lissRx * scale;
          const ly = Math.sin(u * harmonicB + pPhase * 0.65 + Math.PI * 0.25) * lissRy * scale + microWave;
          if (i === 0) ctx.moveTo(cx + lx, cy + ly);
          else ctx.lineTo(cx + lx, cy + ly);
        }

        // Soft phosphor glow envelope
        ctx.strokeStyle = `rgba(${decay.r}, ${decay.g}, ${decay.b}, ${(decay.alpha * 0.22 * p.tuning.glow).toFixed(3)})`;
        ctx.lineWidth = 5.2 - pass * 1.2;
        ctx.stroke();

        // Crisp luminous core trace
        ctx.strokeStyle =
          pass === 0
            ? `rgba(176, 255, 218, ${(0.64 * p.tuning.glow).toFixed(3)})`
            : `rgba(${decay.r}, ${decay.g}, ${decay.b}, ${(decay.alpha * 0.34).toFixed(3)})`;
        ctx.lineWidth = pass === 0 ? 1.45 : 0.95;
        ctx.stroke();
      }
      ctx.restore();

      // 3. Typography: Crystal-Clear High-Resolution Vector Laser Typography (100% Legible!)
      if (p.showLyrics) {
        const fontPx = Math.round(Math.min(w, h) * 0.088 * p.tuning.fontScale);
        const fontSpec = `600 ${fontPx}px ${lyricState.fontCss}`;

        // Decaying old phosphor ghost line (white -> emerald -> dark green)
        for (const ghost of ghostLines) {
          const decay = evaluatePhosphorDecayColor(timeSec - ghost.endedSec, 1.55);
          if (decay.alpha <= 0.03) continue;
          ctx.save();
          ctx.font = `500 ${Math.round(fontPx * 0.56)}px ${lyricState.fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = `rgba(${decay.r}, ${decay.g}, ${decay.b}, ${(decay.alpha * 0.42).toFixed(3)})`;
          ctx.fillText(ghost.text, cx, cy - fontPx * 1.18, w * 0.82);
          ctx.restore();
        }

        // Active line locked 1:1 to CanonicalCharTimeline `charStates`
        const charStates = lyricState.charStates;
        const chars =
          charStates.length > 0
            ? charStates.map((cs) => cs.char)
            : Array.from(lyricState.activeText.trim() || lyricState.trackTitle);
        const activeText = chars.join('');

        ctx.save();
        ctx.font = fontSpec;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const rawW = ctx.measureText(activeText).width;
        const fitScale = Math.min(1, (w * 0.84) / Math.max(1, rawW));

        ctx.translate(cx, cy);
        ctx.scale(fitScale, fitScale);

        let cursorX = -rawW * 0.5;
        let beamTipX: number | null = null;
        let beamTipY: number | null = null;

        for (let c = 0; c < chars.length; c++) {
          const ch = chars[c];
          const cw = ctx.measureText(ch).width;
          const gx = cursorX + cw * 0.5;
          const cs = charStates[c];
          const charProg = cs ? cs.progress01 : 0;
          const isWriting = Boolean(cs?.isActive) && charProg > 0.01 && charProg < 0.995;

          // Subtle faint unscanned blueprint outline
          ctx.strokeStyle = 'rgba(72, 232, 162, 0.22)';
          ctx.lineWidth = 1.25;
          ctx.strokeText(ch, gx, 0);

          if (charProg > 0.02) {
            const vibY = isWriting
              ? sampleWaveformVoltageOffset(audio.waveLeft, (c * 11) / Math.max(1, chars.length * 11), 2.4 * audio.vocal * motionScale)
              : 0;

            // Progressive directional sweep clip revealing the crisp high-resolution vector glyph
            ctx.save();
            ctx.beginPath();
            const padBox = fontPx * 0.68;
            if (isWriting) {
              // Diagonal calligraphy write-order sweep polygon (top-left -> bottom-right)
              const sweepDiag = (charProg * 2.15 - 0.1) * padBox * 2;
              const x0 = gx - padBox;
              const y0 = -padBox;
              ctx.moveTo(x0, y0);
              ctx.lineTo(x0 + sweepDiag, y0);
              ctx.lineTo(x0, y0 + sweepDiag);
              ctx.closePath();

              // Track pinpoint laser tip along the active writing diagonal inside the character box
              const tipU = clamp01(charProg);
              beamTipX = gx + (tipU - 0.5) * cw * 0.72 + Math.sin(tipU * Math.PI * 3) * cw * 0.16;
              beamTipY = (tipU - 0.5) * fontPx * 0.62 + Math.cos(tipU * Math.PI * 4) * fontPx * 0.12;
            } else {
              ctx.rect(gx - padBox, -padBox, padBox * 2, padBox * 2);
            }
            ctx.clip();

            // 1) Luminous emerald outer laser outline
            ctx.lineJoin = 'round';
            ctx.strokeStyle = `rgba(68, 252, 174, ${(0.55 * p.tuning.glow).toFixed(3)})`;
            ctx.lineWidth = 4.2;
            ctx.strokeText(ch, gx, vibY);

            // 2) Crisp pure vector interior + incandescent white-mint core stroke
            drawSoftLuminousText(ctx, ch, gx, vibY, {
              color: isWriting ? '#ffffff' : '#eafff5',
              glowColor: 'rgba(64, 248, 168, 0.9)',
              glowStrength: (isWriting ? 1.15 : 0.55) * p.tuning.glow,
              alpha: 0.98,
            });
            ctx.restore();
          }

          cursorX += cw;
        }

        // Blazing electron-beam writing hot spot + faint steering ray
        if (beamTipX !== null && beamTipY !== null) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = 'rgba(136, 255, 206, 0.26)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, fontPx * 1.45);
          ctx.lineTo(beamTipX, beamTipY);
          ctx.stroke();

          const spotGrad = ctx.createRadialGradient(beamTipX, beamTipY, 1, beamTipX, beamTipY, 20);
          spotGrad.addColorStop(0, 'rgba(255, 255, 255, 1)');
          spotGrad.addColorStop(0.35, 'rgba(110, 255, 188, 0.78)');
          spotGrad.addColorStop(1, 'rgba(62, 246, 164, 0)');
          ctx.fillStyle = spotGrad;
          ctx.beginPath();
          ctx.arc(beamTipX, beamTipY, 20, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
      }

      // 4. Four-Corner Monospace Instrument Readouts (bounded maxWidth) + Concave CRT Glass & Vignette
      const cornerMaxW = Math.max(90, w * 0.44);
      ctx.save();
      ctx.font = '600 11px monospace';
      ctx.fillStyle = 'rgba(118, 248, 188, 0.74)';
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText(`CH1: 500mV/DIV · XY MODE · HARMONIC LOCK`, 24, 22, cornerMaxW);
      ctx.textAlign = 'right';
      ctx.fillText(`BPM ${Math.round(audio.bpm)} · 48kHz · AURUNE CRT-LAB`, w - 24, 22, cornerMaxW);

      ctx.textBaseline = 'bottom';
      ctx.textAlign = 'left';
      ctx.fillText(`TRIG: ${p.chorusActive ? 'CHORUS_HIGH' : 'AUTO_SYNC'}`, 24, h - 22, cornerMaxW);
      ctx.textAlign = 'right';
      ctx.fillText(`PHOSPHOR P31 · ${(audio.vocal * 2.4).toFixed(2)} Vpp`, w - 24, h - 22, cornerMaxW);

      if (!p.transparentBg) {
        const glassSheen = ctx.createLinearGradient(0, 0, w * 0.45, h * 0.42);
        glassSheen.addColorStop(0, 'rgba(210, 255, 236, 0.055)');
        glassSheen.addColorStop(0.45, 'rgba(210, 255, 236, 0.012)');
        glassSheen.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = glassSheen;
        ctx.fillRect(0, 0, w, h);

        const vig = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.34, cx, cy, Math.max(w, h) * 0.76);
        vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
        vig.addColorStop(1, 'rgba(0, 4, 2, 0.62)');
        ctx.fillStyle = vig;
        ctx.fillRect(0, 0, w, h);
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
