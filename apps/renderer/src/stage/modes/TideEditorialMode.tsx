// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useRef } from 'react';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { beatClockPublisher } from '../../audio/playbackClock';
import {
  hexToRgba,
  resolveLyricTimeline,
  wrapPoeticLines,
  type StageModeRendererProps,
} from './stageModeUtils';

/**
 * Clean-Room Original Mode: `tide_editorial` (潮汐诗稿)
 * Publication-grade Swiss-oriental typography canvas featuring hairline editorial grids,
 * hollow oversized display stroke echo, balanced `@chenglou/pretext` CJK phrase breaks,
 * smooth page-turn line transitions, and E2 chorus gold-seal ignition.
 */
export const TideEditorialMode: React.FC<StageModeRendererProps> = ({
  active,
  showLyrics,
  transparentBg = false,
  motion,
  qualityTier,
  themeAccent,
  surface,
  clock,
  chorusActive,
  weatherSignal,
  tuning,
  overrideLyrics,
  overrideTrack,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sampleAudioMetrics = usePlayerStore((s) => s.sampleAudioMetrics);

  const propsRef = useRef({
    showLyrics,
    transparentBg,
    motion,
    themeAccent,
    clock,
    chorusActive,
    weatherSignal,
    tuning,
    overrideLyrics,
    overrideTrack,
  });
  propsRef.current = {
    showLyrics,
    transparentBg,
    motion,
    themeAccent,
    clock,
    chorusActive,
    weatherSignal,
    tuning,
    overrideLyrics,
    overrideTrack,
  };

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = qualityTier === 'ultra' ? Math.min(window.devicePixelRatio || 1, 2) : 1.3;
    const resize = () => {
      const parent = canvas.parentElement;
      const w = Math.max(260, parent?.clientWidth || window.innerWidth);
      const h = Math.max(180, parent?.clientHeight || window.innerHeight);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    };
    resize();
    window.addEventListener('resize', resize);

    let rafId = 0;
    let lastTs = 0;
    let chorusEnergy = 0;
    let prevIdx = -999;
    let turnProgress = 1;
    const startTs = performance.now();
    const minFrameMs = qualityTier === 'eco' ? 33.3 : 16.0;

    const renderStep = (elapsed: number, dt: number) => {
      const p = propsRef.current;
      const st = usePlayerStore.getState();
      const rawAudio = sampleAudioMetrics();
      const beatFx = beatClockPublisher.sample(p.clock);
      const audio = {
        ...rawAudio,
        bass: Math.min(1, rawAudio.bass + beatFx.beatPulse * 0.26 + beatFx.downbeatPulse * 0.18),
      };

      const timeline = resolveLyricTimeline({
        lyrics: st.lyrics,
        overrideLyrics: p.overrideLyrics,
        clock: p.clock,
        globalOffsetMs: st.settings.visual.lyricOffsetMs,
        trackOffsetMs: st.trackLyricOffsetMs,
        simElapsedSec: elapsed,
        surface,
      });

      const wantChorus = p.chorusActive || timeline.isChorus;
      chorusEnergy += ((wantChorus ? 1 : 0) - chorusEnergy) * Math.min(1, dt * 3.4);

      if (timeline.activeIdx !== prevIdx) {
        prevIdx = timeline.activeIdx;
        turnProgress = 0;
      }
      turnProgress = Math.min(1, turnProgress + dt * 1.55 * Math.max(0.4, p.tuning.speed ?? 1));
      const ease = turnProgress * turnProgress * turnProgress * (turnProgress * (turnProgress * 6 - 15) + 10);

      const W = canvas.width;
      const H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      ctx.save();
      ctx.scale(dpr, dpr);
      const vw = W / dpr;
      const vh = H / dpr;

      // Rich editorial charcoal-ink backdrop when opaque
      if (!p.transparentBg) {
        const bgGrad = ctx.createLinearGradient(0, 0, vw, vh);
        bgGrad.addColorStop(0, p.weatherSignal?.isDay ? '#12161e' : '#08090d');
        bgGrad.addColorStop(0.55, '#0e1118');
        bgGrad.addColorStop(1, '#06070a');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, vw, vh);

        // Soft tide glow along bottom horizon
        const rad = ctx.createRadialGradient(
          vw * 0.5,
          vh * 0.72,
          20,
          vw * 0.5,
          vh * 0.72,
          Math.max(vw, vh) * 0.65
        );
        rad.addColorStop(0, hexToRgba(p.themeAccent, (0.14 + chorusEnergy * 0.16 + audio.bass * 0.08) * (p.tuning.glow ?? 1)));
        rad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = rad;
        ctx.fillRect(0, 0, vw, vh);
      }

      // Editorial Swiss architectural margin grid (respects main-stage toolbar & player bar clearance!)
      const padX = Math.max(36, vw * 0.065);
      const padTop = surface === 'main' ? Math.max(78, vh * 0.115) : Math.max(24, vh * 0.08);
      const padBottom = surface === 'main' ? Math.max(158, vh * 0.22) : Math.max(32, vh * 0.11);
      const frameH = Math.max(120, vh - padTop - padBottom);
      ctx.strokeStyle = hexToRgba(p.themeAccent, 0.16 + chorusEnergy * 0.16);
      ctx.lineWidth = 1;
      ctx.strokeRect(padX, padTop, vw - padX * 2, frameH);

      // Subtle vertical rule + animated tide sine wave across lower band
      ctx.beginPath();
      const waveY = padTop + frameH - 22;
      const waveAmp = (4 + audio.bass * 12 + chorusEnergy * 8) * (p.tuning.intensity ?? 1);
      for (let x = padX + 16; x <= vw - padX - 16; x += 12) {
        const phase = (x / vw) * 10 + elapsed * 1.4 * Math.max(0.2, p.motion * (p.tuning.speed ?? 1));
        const y = waveY + Math.sin(phase) * waveAmp;
        if (x === padX + 16) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = hexToRgba(p.themeAccent, 0.34 + chorusEnergy * 0.32);
      ctx.stroke();

      if (!p.showLyrics) {
        ctx.restore();
        return;
      }

      const activeLine = timeline.activeIdx >= 0 ? timeline.lines[timeline.activeIdx] : null;
      const nextLine =
        timeline.activeIdx + 1 >= 0 && timeline.activeIdx + 1 < timeline.lines.length
          ? timeline.lines[timeline.activeIdx + 1]
          : null;
      const trackTitle = p.overrideTrack?.title || st.currentTrack?.title || '潮汐诗稿';
      const trackArtist = p.overrideTrack?.artist || st.currentTrack?.artist || 'MeloHarbor';
      const mainText = activeLine?.text || trackTitle;

      // Top colophon header inside publication frame
      ctx.font = '600 11px "Inter", "PingFang SC", sans-serif';
      ctx.fillStyle = hexToRgba(p.themeAccent, 0.78);
      ctx.textAlign = 'left';
      const pageNum =
        timeline.lines.length > 0 && timeline.activeIdx >= 0
          ? `FOLIO ${String(timeline.activeIdx + 1).padStart(2, '0')} / ${String(timeline.lines.length).padStart(2, '0')}`
          : 'FOLIO 01';
      ctx.fillText(`${pageNum}   ·   TIDE EDITORIAL`, padX + 18, padTop + 24);

      ctx.textAlign = 'right';
      const chorusBadge = wantChorus ? '  ◆ CHORUS' : '';
      ctx.fillText(`${trackTitle} — ${trackArtist}${chorusBadge}`, vw - padX - 18, padTop + 24);

      // Oversized hollow stroke watermark glyph behind main verse
      const centerFrameY = padTop + frameH * 0.48;
      const echoGlyph = mainText.slice(0, 4);
      const echoPx = Math.round(Math.min(vw * 0.21, frameH * 0.56));
      ctx.save();
      ctx.font = `800 ${echoPx}px "Songti SC", "PingFang SC", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = hexToRgba(p.themeAccent, (0.09 + chorusEnergy * 0.1) * (p.tuning.glow ?? 1));
      ctx.lineWidth = 1.5;
      const driftX = Math.sin(elapsed * 0.35 * Math.max(0.2, p.motion)) * 18;
      ctx.strokeText(echoGlyph, vw * 0.52 + driftX, centerFrameY);
      ctx.restore();

      // Main balanced poetic typography with horizontal page-turn wipe
      const fontPx = Math.round(
        Math.max(24, Math.min(128, (st.settings.visual.lyricSize || 62) * 1.08 * (p.tuning.fontScale ?? 1)))
      );
      const mainFont = `700 ${fontPx}px "Songti SC", "Noto Serif SC", "PingFang SC", serif`;
      const maxTextW = Math.max(220, vw - padX * 2 - 96);
      const linesWrapped = wrapPoeticLines(mainText, maxTextW, mainFont, fontPx, 3);

      ctx.save();
      // Page-turn clip reveal
      const revealW = padX + (vw - padX * 2) * (0.12 + 0.88 * ease);
      ctx.beginPath();
      ctx.rect(padX, padTop + 34, revealW - padX, frameH - 58);
      ctx.clip();

      ctx.font = mainFont;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = hexToRgba(p.themeAccent, (0.28 + chorusEnergy * 0.42) * (p.tuning.glow ?? 1));
      ctx.shadowBlur = (14 + chorusEnergy * 24) * (p.tuning.glow ?? 1);
      ctx.fillStyle = '#faf7f0';

      const lineH = fontPx * 1.36;
      const startY = centerFrameY - ((linesWrapped.length - 1) * lineH) / 2;
      const leftOrigin = padX + 44 + (1 - ease) * 26;
      linesWrapped.forEach((seg, idx) => {
        ctx.fillText(seg, leftOrigin, startY + idx * lineH);
      });

      // Accent seal dot beside active poem
      ctx.fillStyle = p.themeAccent;
      ctx.fillRect(padX + 22, startY - fontPx * 0.38, 4, linesWrapped.length * lineH * 0.72);

      // Bilingual translation (strictly anchored below the last wrapped line so it NEVER overlaps!)
      if (st.settings.visual.showTranslation && activeLine?.translation) {
        ctx.shadowBlur = 0;
        const transPx = Math.max(14, Math.round(fontPx * 0.34));
        ctx.font = `400 ${transPx}px "Inter", "PingFang SC", sans-serif`;
        ctx.fillStyle = hexToRgba(p.themeAccent, 0.88);
        const lastLineBottomY = startY + (linesWrapped.length - 1) * lineH + fontPx * 0.56;
        const maxTransY = waveY - (st.settings.visual.showNextLine && nextLine ? 52 : 24);
        const transY = Math.min(maxTransY, lastLineBottomY + transPx * 0.65 + 14);
        ctx.fillText(activeLine.translation, leftOrigin, transY, maxTextW);
      }

      ctx.restore();

      // Next line preview quietly anchored cleanly above tide wave inside frame
      if (st.settings.visual.showNextLine && nextLine) {
        ctx.font = `400 14px "PingFang SC", sans-serif`;
        ctx.fillStyle = 'rgba(224, 228, 236, 0.52)';
        ctx.textAlign = 'left';
        ctx.fillText(`NEXT  /  ${nextLine.text}`, padX + 44, waveY - 22);
      }

      ctx.restore();
    };

    let lastStillSig = '';
    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      if (surface === 'video_export') return;
      if (qualityTier === 'still' && lastTs > 0) {
        const stNow = usePlayerStore.getState();
        const sig = `${stNow.currentTrack?.trackId ?? ''}|${stNow.activeLyricIndex}|${stNow.settings.visual.showTranslation}|${stNow.settings.visual.lyricSize}|${propsRef.current.themeAccent}`;
        if (sig === lastStillSig) return;
        lastStillSig = sig;
        turnProgress = 1;
        renderStep((now - startTs) / 1000, 0.016);
        return;
      }
      if (now - lastTs < minFrameMs) return;
      const dt = Math.min(0.05, Math.max(0.008, (now - (lastTs || now)) / 1000));
      lastTs = now;
      if (qualityTier === 'still') {
        const stNow = usePlayerStore.getState();
        lastStillSig = `${stNow.currentTrack?.trackId ?? ''}|${stNow.activeLyricIndex}|${stNow.settings.visual.showTranslation}|${stNow.settings.visual.lyricSize}|${propsRef.current.themeAccent}`;
        turnProgress = 1;
      }
      renderStep((now - startTs) / 1000, dt);
    };

    const onExportFrame = (ev: Event) => {
      if (surface !== 'video_export') return;
      const detail = (ev as CustomEvent<{ clockMs?: number; fps?: number }>).detail;
      renderStep(Math.max(0, Number(detail?.clockMs ?? 0) / 1000), 1 / Math.max(15, Number(detail?.fps ?? 60)));
    };
    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);

    if (surface === 'video_export') {
      renderStep(propsRef.current.clock.getTimeSec(), 1 / 60);
    } else {
      rafId = requestAnimationFrame(render);
    }
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
      window.removeEventListener('resize', resize);
    };
  }, [active, qualityTier, sampleAudioMetrics, surface]);

  return (
    <div
      data-testid={surface === 'main' ? 'startide-3d-stage' : `stage-surface-${surface}`}
      data-surface={surface}
      data-preset="tide_editorial"
      data-chorus={chorusActive ? 'true' : 'false'}
      style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}
    >
      <canvas
        ref={canvasRef}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }}
      />
    </div>
  );
};
