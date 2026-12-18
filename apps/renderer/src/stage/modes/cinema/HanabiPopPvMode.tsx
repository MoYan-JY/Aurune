// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { createSeededRng, hashLayoutSeed } from '../../core/layoutPacker';
import { SpringCameraRig } from '../../core/springCameraRig';
import type { StageModeRendererProps } from '../stageModeUtils';
import {
  clamp01,
  computeFractalBoltPoints,
  computeWeepingWillowBurst,
  easeOutBack,
  selectHanabiTemplate,
} from './cinemaModeKernels';
import {
  drawCinemaWhisperPreview,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';

const CANDY_PALETTE = ['#ff7eb6', '#58c4ff', '#ffe066', '#00e5c3', '#fff7ea'] as const;

/**
 * Cinema Stage Mode 04: `hanabi_pop_pv` (夏祭花火)
 * Japanese summer pop Vocaloid PV stage: twilight violet-to-rose sky, shooting stars,
 * tilted giant hollow title/keyword wall, 6 parametric pop card/sticker/bolt/puzzle templates,
 * physics weeping-willow fireworks, alternating ±13° Dutch-angle spring camera, and candy film strip.
 */
export const HanabiPopPvMode: React.FC<StageModeRendererProps> = (props) => {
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
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let lastTrackId = '';
    let lastLineIdx = -999;
    let lineEnterSec = 0;
    let smoothBeat = 0;
    let smoothSnare = 0;
    let rafId = 0;

    const starRng = createSeededRng(202604);
    const stars = Array.from({ length: 64 }, () => ({
      nx: starRng(),
      ny: starRng(),
      r: 0.8 + starRng() * 1.8,
      phase: starRng() * Math.PI * 2,
    }));

    const render = (nowMs: number) => {
      const p = propsRef.current;
      if (!p.active) return;
      if (shouldSkipCinemaFrame(p.surface, p.qualityTier, nowMs, lastPaintedRef, true)) {
        rafId = requestAnimationFrame(render);
        return;
      }
      const { w, h, dpr } = syncCanvasSize(canvas, p.qualityTier, p.surface);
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

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const rawBeat = Math.max(audio.beatImpulse, (audio.bassFlux ?? 0) * 0.72);
      const rawSnare = Math.max(audio.snareImpulse, (audio.energyFlux ?? 0) * 0.6);
      if (dtSec > 0) {
        const bAlpha = rawBeat > smoothBeat ? 1 - Math.exp(-dtSec / 0.048) : 1 - Math.exp(-dtSec / 0.24);
        const sAlpha = rawSnare > smoothSnare ? 1 - Math.exp(-dtSec / 0.052) : 1 - Math.exp(-dtSec / 0.22);
        smoothBeat += (rawBeat - smoothBeat) * bAlpha;
        smoothSnare += (rawSnare - smoothSnare) * sAlpha;
      }
      const beatPulse = smoothBeat;
      const snarePulse = smoothSnare;

      // 1. Twilight Violet -> Rose Summer Night Sky
      if (!p.transparentBg) {
        const sky = ctx.createLinearGradient(0, 0, 0, h);
        sky.addColorStop(0, '#130c24');
        sky.addColorStop(0.58, '#24143b');
        sky.addColorStop(1, '#581f4c');
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);

        // Smooth rhythm-breathing stars + steady shooting stars (zero time*audio phase jitter!)
        for (let i = 0; i < stars.length; i++) {
          const s = stars[i];
          const tw = 0.38 + 0.62 * Math.sin(timeSec * 2.6 + s.phase);
          const alpha = Math.min(1, tw * (0.66 + beatPulse * 0.26 + snarePulse * 0.14));
          ctx.fillStyle = `rgba(255, 248, 255, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(s.nx * w, s.ny * h, s.r * (0.94 + beatPulse * 0.32), 0, Math.PI * 2);
          ctx.fill();
        }

        // Diagonal shooting stars glowing gently with beats (constant velocity -> never stutters!)
        for (let m = 0; m < 3; m++) {
          const phase = ((timeSec * 0.42 + m * 0.37) % 1);
          const mx = w * (0.18 + m * 0.32) - phase * 180;
          const my = h * (0.05 + m * 0.14) + phase * 320;
          const alpha = Math.min(1, Math.sin(phase * Math.PI) * (0.62 + beatPulse * 0.28));
          ctx.strokeStyle = `rgba(255, 245, 255, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 1.5 + beatPulse * 0.65;
          ctx.beginPath();
          ctx.moveTo(mx, my);
          ctx.lineTo(mx + 34 + beatPulse * 10, my - 60 - beatPulse * 16);
          ctx.stroke();
        }
      }

      const lineIdx = Math.max(0, lyricState.activeIdx);
      if (lyricState.trackId !== lastTrackId) {
        lastTrackId = lyricState.trackId;
        lastLineIdx = -999;
        lineEnterSec = timeSec;
      }
      if (lineIdx !== lastLineIdx) {
        lastLineIdx = lineIdx;
        lineEnterSec = timeSec;
        const targetTilt = (lineIdx % 2 === 0 ? -1 : 1) * 0.21;
        camera.setTarget(
          {
            pos: [0, 0, 0],
            zoom: 1.0,
            rollRad: targetTilt,
            mode: 'bouncy',
          },
          { motion: p.motion, maxDutchRollDeg: 14 }
        );
        camera.applyImpulse({ zoomVel: 0.48, rollVel: targetTilt * 1.4 }, { motion: p.motion });
      }
      const cam = camera.step(dtSec);

      // 2. Repeating Tilted Giant Hollow Keyword / Track Title Wall
      const bgWord = lyricState.activeText.trim().slice(0, 2) || lyricState.trackTitle.slice(0, 4);
      ctx.save();
      ctx.translate(w * 0.5, h * 0.5);
      ctx.rotate(-0.18);
      ctx.font = `900 ${Math.round(Math.min(w, h) * 0.11)}px ${lyricState.fontCss}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = 'rgba(255, 224, 244, 0.12)';
      ctx.lineWidth = 1.6;
      const scrollY = (timeSec * 28) % 120;
      for (let col = -1; col <= 1; col += 2) {
        for (let row = -3; row <= 3; row++) {
          const text = col < 0 ? bgWord : lyricState.trackTitle.slice(0, 7);
          ctx.strokeText(text, col * w * 0.34, row * 120 + scrollY);
        }
      }
      ctx.restore();

      // 3. Physics Gravity Weeping-Willow Fireworks (beat-synced glow & gentle breathing bloom)
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const sparkCount = p.qualityTier === 'eco' ? 18 : p.qualityTier === 'balanced' ? 28 : 40;
      const beatCycleSec = Math.max(1.8, Math.min(2.8, (240 / Math.max(65, audio.bpm || 112))));
      const burstLayers = audio.chorusEnergy > 0.62 ? 3 : 2;
      const burstScale = (Math.min(w, h) / 760) * (1 + beatPulse * 0.14 + audio.bass * 0.08);
      for (let b = 0; b < burstLayers; b++) {
        const cycle = beatCycleSec;
        const raw = timeSec + b * (cycle / burstLayers);
        const burstIdx = Math.floor(raw / cycle);
        const age = raw % cycle;
        const bRng = createSeededRng(burstIdx * 911 + b * 37);
        const bx = w * (0.20 + bRng() * 0.60);
        const by = h * (0.16 + bRng() * 0.34);
        const sparks = computeWeepingWillowBurst(bx, by, age, burstIdx * 101 + b, sparkCount, burstScale);
        for (const sp of sparks) {
          const spAlpha = Math.min(1, sp.alpha * (0.72 + beatPulse * 0.28 + snarePulse * 0.12));
          ctx.strokeStyle = `rgba(255, 220, 128, ${spAlpha.toFixed(3)})`;
          ctx.lineWidth = 1.45 + beatPulse * 0.6;
          ctx.beginPath();
          ctx.moveTo(sp.x, sp.y);
          for (const tp of sp.trail) ctx.lineTo(tp.x, tp.y);
          ctx.stroke();
          ctx.fillStyle = `rgba(255, 248, 214, ${Math.min(1, sp.alpha * (0.9 + beatPulse * 0.2)).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, 1.8 + beatPulse * 0.75, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // 4. 6 Parametric Japanese Pop PV Scene Templates inside Dutch-Angle Spring Camera
      if (p.showLyrics) {
        const template = selectHanabiTemplate(lineIdx);
        const charStates = lyricState.charStates;
        const chars =
          charStates.length > 0
            ? charStates.map((cs) => cs.char)
            : Array.from(lyricState.activeText.trim() || lyricState.trackTitle);
        const enterAge = Math.max(0, timeSec - lineEnterSec);
        const popScale = easeOutBack(clamp01(enterAge / 0.32), 1.55);
        const isCharCur = (idx: number) => Boolean(charStates[idx]?.isActive);

        ctx.save();
        ctx.translate(w * 0.5, h * 0.5);
        ctx.rotate(cam.rollRad + Math.sin(timeSec * 1.1) * 0.025 * (p.motion > 0.2 ? 1 : 0));
        ctx.scale(cam.zoom * popScale, cam.zoom * popScale);

        const isPortrait = w < h * 0.92;
        const baseSize = Math.round(Math.min(w, h) * (isPortrait ? 0.062 : 0.072) * p.tuning.fontScale);

        if (template === 'retro_notepad') {
          const boxW = Math.min(w * (isPortrait ? 0.86 : 0.72), Math.max(Math.min(w * 0.82, 380), chars.length * baseSize * 1.18 + 60));
          const boxH = Math.min(h * (isPortrait ? 0.3 : 0.44), baseSize * 3.1);
          // Rotating dotted golden firework ring behind window
          ctx.save();
          ctx.rotate(timeSec * 0.3);
          ctx.setLineDash([4, 10]);
          ctx.strokeStyle = 'rgba(255, 224, 102, 0.65)';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(0, 0, Math.min(w * 0.42, boxH * 0.92), 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();

          // Retro OS notepad window
          ctx.fillStyle = 'rgba(28, 22, 46, 0.84)';
          ctx.strokeStyle = '#ff7eb6';
          ctx.lineWidth = 2.5;
          ctx.fillRect(-boxW * 0.5, -boxH * 0.5, boxW, boxH);
          ctx.strokeRect(-boxW * 0.5, -boxH * 0.5, boxW, boxH);
          ctx.fillStyle = '#58c4ff';
          ctx.fillRect(-boxW * 0.5, -boxH * 0.5, boxW, 28);
          ctx.font = '700 12px monospace';
          ctx.fillStyle = '#151026';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText('♪ lyric.txt', -boxW * 0.5 + 12, -boxH * 0.5 + 14);

          // Arched candy cards
          const step = Math.min(baseSize * 1.16, (boxW - 36) / Math.max(1, chars.length));
          const cardFont = Math.max(12, Math.min(baseSize, Math.floor(step * 0.88)));
          const sx = -((chars.length - 1) * step) * 0.5;
          for (let i = 0; i < chars.length; i++) {
            const x = sx + i * step;
            const archY = -Math.cos(((i / Math.max(1, chars.length - 1)) - 0.5) * Math.PI) * 18 + 14;
            const isCur = isCharCur(i);
            const bgCol = i % 2 === 0 ? '#ffe066' : '#fff7ea';
            ctx.save();
            ctx.translate(x, archY);
            ctx.scale(isCur ? 1.16 : 1, isCur ? 1.16 : 1);
            ctx.fillStyle = bgCol;
            ctx.fillRect(-step * 0.44, -cardFont * 0.56, step * 0.88, cardFont * 1.12);
            ctx.font = `900 ${cardFont}px ${lyricState.fontCss}`;
            ctx.fillStyle = '#1a1330';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(chars[i], 0, 2);
            ctx.restore();
          }
        } else if (template === 'lightning_strip') {
          const step = Math.min(baseSize * 1.08, (h * 0.62) / Math.max(1, chars.length));
          const sy = -((chars.length - 1) * step) * 0.5;
          const qSeed = hashLayoutSeed(lineIdx, 'bolt') + Math.floor(timeSec * 12);
          for (const side of [-1, 1]) {
            const pts = computeFractalBoltPoints(
              side * (baseSize * 0.92),
              sy - 60,
              side * (baseSize * 0.92),
              -sy + 60,
              12,
              18,
              qSeed + side * 19
            );
            ctx.strokeStyle = '#00e5c3';
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            pts.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
            ctx.stroke();
          }
          for (let i = 0; i < chars.length; i++) {
            const y = sy + i * step;
            const isCur = isCharCur(i);
            ctx.fillStyle = CANDY_PALETTE[i % 4];
            ctx.fillRect(-baseSize * 0.56, y - step * 0.44, baseSize * 1.12, step * 0.88);
            ctx.font = `900 ${Math.round(baseSize * (isCur ? 1.12 : 0.92))}px ${lyricState.fontCss}`;
            ctx.fillStyle = '#160f2b';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(chars[i], 0, y + 1);
          }
        } else if (template === 'orbit_badges') {
          // Planetary ellipses + candy circle balloon badges
          ctx.strokeStyle = 'rgba(255, 224, 244, 0.35)';
          ctx.lineWidth = 1.4;
          for (let e = 0; e < 2; e++) {
            ctx.beginPath();
            ctx.ellipse(0, 0, w * (0.28 + e * 0.08), h * (0.22 + e * 0.06), e * 0.4, 0, Math.PI * 2);
            ctx.stroke();
          }
          const step = Math.min(baseSize * 1.32, (w * 0.72) / Math.max(1, chars.length));
          const sx = -((chars.length - 1) * step) * 0.5;
          for (let i = 0; i < chars.length; i++) {
            const x = sx + i * step;
            const y = Math.sin(timeSec * 2.4 + i * 0.9) * 16 + (i % 2 === 0 ? -12 : 14);
            const isCur = isCharCur(i);
            const rad = baseSize * (isCur ? 0.74 : 0.6);
            ctx.fillStyle = CANDY_PALETTE[i % 4];
            ctx.beginPath();
            ctx.arc(x, y, rad, 0, Math.PI * 2);
            ctx.fill();
            ctx.font = `900 ${Math.round(baseSize * 0.86)}px ${lyricState.fontCss}`;
            ctx.fillStyle = '#1b1233';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(chars[i], x, y + 2);
          }
        } else {
          // Lace ribbon / Klein wireframe / Tri-color Jigsaw chain
          const step = Math.min(baseSize * 1.24, (w * 0.76) / Math.max(1, chars.length));
          const sx = -((chars.length - 1) * step) * 0.5;
          if (template === 'lace_ribbon') {
            ctx.setLineDash([7, 7]);
            ctx.strokeStyle = '#ff7eb6';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(-w * 0.55, -baseSize * 0.85);
            ctx.lineTo(w * 0.55, -baseSize * 0.85);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.strokeStyle = '#fff7ea';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(-w * 0.55, baseSize * 0.88);
            ctx.lineTo(w * 0.55, baseSize * 0.88);
            ctx.stroke();
          } else if (template === 'klein_wireframe') {
            ctx.strokeStyle = '#4088ff';
            ctx.lineWidth = 4;
            ctx.strokeRect(sx - step * 0.65, -baseSize * 0.85, chars.length * step + step * 0.3, baseSize * 1.7);
          }

          for (let i = 0; i < chars.length; i++) {
            const x = sx + i * step;
            const isCur = isCharCur(i);
            const bg = CANDY_PALETTE[i % 4];
            ctx.save();
            ctx.translate(x, 0);
            ctx.scale(isCur ? 1.15 : 1, isCur ? 1.15 : 1);
            if (template === 'jigsaw_chain') {
              ctx.fillStyle = bg;
              ctx.fillRect(-step * 0.48, -baseSize * 0.58, step * 0.96, baseSize * 1.16);
              // Interlocking puzzle tab on right edge
              if (i < chars.length - 1) {
                ctx.beginPath();
                ctx.arc(step * 0.48, 0, baseSize * 0.18, 0, Math.PI * 2);
                ctx.fill();
              }
            } else {
              ctx.fillStyle = isCur ? '#00e5c3' : bg;
              ctx.fillRect(-step * 0.45, -baseSize * 0.52, step * 0.9, baseSize * 1.04);
            }
            ctx.font = `900 ${Math.round(baseSize * 0.88)}px ${lyricState.fontCss}`;
            ctx.fillStyle = '#18112e';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(chars[i], 0, 2);
            ctx.restore();
          }
        }
        ctx.restore();
      }

      // 5. Persistent Left Scrolling Candy Film Strip + Top-Left Stamp + Top-Right `H A N A B I`
      const stripH = 26;
      const stripScroll = (timeSec * 48) % (stripH * CANDY_PALETTE.length);
      for (let y = -stripH * CANDY_PALETTE.length; y < h + stripH; y += stripH) {
        const idx = Math.abs(Math.floor(y / stripH)) % CANDY_PALETTE.length;
        ctx.fillStyle = CANDY_PALETTE[idx];
        ctx.fillRect(0, y + stripScroll, 11, stripH - 3);
      }

      ctx.save();
      ctx.fillStyle = '#ff7eb6';
      ctx.beginPath();
      ctx.arc(42, 34, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `800 10px ${lyricState.fontCss}`;
      ctx.fillStyle = '#1a102d';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('烟岚', 42, 34);

      const letters = ['A', 'U', 'R', 'U', 'N', 'E'];
      ctx.font = '700 10px monospace';
      ctx.fillStyle = 'rgba(255, 240, 250, 0.65)';
      letters.forEach((ch, idx) => ctx.fillText(ch, w - 26, 30 + idx * 14));
      ctx.restore();

      if (p.showLyrics) {
        drawCinemaWhisperPreview(ctx, w, h, lyricState.nextText, lyricState.fontCss, 0.24);
      }

      ctx.restore();
      if (p.surface !== 'video_export') {
        rafId = requestAnimationFrame(render);
      }
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [props.active, props.surface, props.clock]);

  return <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />;
};
