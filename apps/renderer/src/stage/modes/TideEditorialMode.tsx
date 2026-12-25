// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { resolveLyricFontCss } from '@meloharbor/shared';
import { getCustomFontRevision } from '../../utils/customFontLoader';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { beatClockPublisher } from '../../audio/playbackClock';
import {
  hexToRgba,
  resolveLyricTimeline,
  fitPoeticFontPx,
  wrapPoeticLines,
  type StageModeRendererProps,
} from './stageModeUtils';
import { resolveStageDpr } from './cinema/cinemaStageShared';
import { shouldSkipThrottledFrame } from '../stagePerfGovernor';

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

    let dpr = 1;
    const resize = () => {
      const parent = canvas.parentElement;
      const w = Math.max(260, parent?.clientWidth || window.innerWidth);
      const h = Math.max(180, parent?.clientHeight || window.innerHeight);
      dpr = resolveStageDpr(qualityTier, surface, w, h, 'stage_2d');
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.imageSmoothingEnabled = true;
      if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    };
    resize();
    window.addEventListener('resize', resize);

    let rafId = 0;
    let lastTs = 0;
    let chorusEnergy = 0;
    let smoothBass = 0;
    let prevIdx = -999;
    let turnProgress = 1;
    const startTs = performance.now();
    // Cap 2D editorial canvas to ~45fps (eco 25fps) to eliminate main-thread / GPU contention with WebAudio!
    const minFrameMs = qualityTier === 'eco' ? 40.0 : 22.0;

    const renderStep = (elapsed: number, dt: number) => {
      const p = propsRef.current;
      const st = usePlayerStore.getState();
      const rawAudio = sampleAudioMetrics();
      const beatFx = beatClockPublisher.sample(p.clock);
      const targetBass = Math.min(1, rawAudio.bass + beatFx.beatPulse * 0.18 + beatFx.downbeatPulse * 0.12);
      const bassAlpha = dt > 0 ? 1 - Math.exp(-dt / 0.14) : 1;
      smoothBass += (targetBass - smoothBass) * bassAlpha;
      const audio = {
        ...rawAudio,
        bass: smoothBass,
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
      ctx.save();
      if (p.transparentBg) {
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.36)';
        ctx.lineWidth = 2;
        ctx.strokeRect(padX, padTop + 1, vw - padX * 2, frameH);
      }
      ctx.strokeStyle = hexToRgba(p.themeAccent, (p.transparentBg ? 0.30 : 0.16) + chorusEnergy * 0.16);
      ctx.lineWidth = 1;
      ctx.strokeRect(padX, padTop, vw - padX * 2, frameH);
      ctx.restore();

      // Subtle vertical rule + animated tide sine wave across lower band (zero expensive shadowBlur!)
      ctx.save();
      ctx.beginPath();
      const waveY = padTop + frameH - 22;
      const waveAmp = (4 + audio.bass * 12 + chorusEnergy * 8) * (p.tuning.intensity ?? 1);
      for (let x = padX + 16; x <= vw - padX - 16; x += 14) {
        const phase = (x / vw) * 10 + elapsed * 1.4 * Math.max(0.2, p.motion * (p.tuning.speed ?? 1));
        const y = waveY + Math.sin(phase) * waveAmp;
        if (x === padX + 16) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      if (p.transparentBg) {
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.48)';
        ctx.lineWidth = 2.6;
        ctx.stroke();
      }
      ctx.strokeStyle = hexToRgba(p.themeAccent, (p.transparentBg ? 0.52 : 0.34) + chorusEnergy * 0.32);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();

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
      const trackArtist = p.overrideTrack?.artist || st.currentTrack?.artist || 'Aurune';
      const mainText = activeLine?.text || trackTitle;
      const customFontId = st.settings.visual.lyricFontFamily || 'system_sans';
      const lyricFontFamily =
        customFontId === 'system_sans'
          ? '"Songti SC", "Noto Serif SC", "PingFang SC", serif'
          : resolveLyricFontCss(customFontId, st.settings.visual.customFonts);

      // Top colophon header inside publication frame (0-cost crisp offset shadow instead of software Gaussian blur!)
      ctx.save();
      ctx.font = '600 11px "Inter", "PingFang SC", sans-serif';
      const pageNum =
        timeline.lines.length > 0 && timeline.activeIdx >= 0
          ? `FOLIO ${String(timeline.activeIdx + 1).padStart(2, '0')} / ${String(timeline.lines.length).padStart(2, '0')}`
          : 'FOLIO 01';
      const leftHeader = `${pageNum}   ·   TIDE EDITORIAL`;
      const chorusBadge = wantChorus ? '  ◆ CHORUS' : '';
      const rightHeader = `${trackTitle} — ${trackArtist}${chorusBadge}`;

      ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.textAlign = 'left';
      ctx.fillText(leftHeader, padX + 18, padTop + 25.5);
      ctx.textAlign = 'right';
      ctx.fillText(rightHeader, vw - padX - 18, padTop + 25.5);

      ctx.fillStyle = hexToRgba(p.themeAccent, p.transparentBg ? 0.92 : 0.78);
      ctx.textAlign = 'left';
      ctx.fillText(leftHeader, padX + 18, padTop + 24);
      ctx.textAlign = 'right';
      ctx.fillText(rightHeader, vw - padX - 18, padTop + 24);
      ctx.restore();

      // Oversized hollow stroke watermark glyph behind main verse —
      // Supports both current high-contrast dark-backed outline (`contrast_outline`) & original airy hairline (`classic_subtle`) or `hidden`!
      const centerFrameY = padTop + frameH * 0.48;
      const watermarkStyle = st.settings.visual.editorialWatermarkStyle || 'contrast_outline';
      if (watermarkStyle !== 'hidden') {
        const echoGlyph = mainText.slice(0, 4);
        const echoPx = Math.round(Math.min(vw * 0.21, frameH * 0.56));
        const driftX = Math.sin(elapsed * 0.35 * Math.max(0.2, p.motion)) * 18;
        ctx.save();
        ctx.font = `800 ${echoPx}px ${lyricFontFamily}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.shadowBlur = 0;
        if (watermarkStyle === 'classic_subtle') {
          // Original minimalist single-pass gossamer hairline outline
          ctx.strokeStyle = hexToRgba(
            p.themeAccent,
            Math.min(0.42, ((p.transparentBg ? 0.16 : 0.085) + chorusEnergy * 0.08) * (p.tuning.glow ?? 1))
          );
          ctx.lineWidth = 1.4;
          ctx.strokeText(echoGlyph, vw * 0.52 + driftX, centerFrameY);
        } else {
          // Current high-contrast dual-pass dark contour + crisp luminous theme outline (legible over bright photos)
          ctx.strokeStyle = p.transparentBg ? 'rgba(0, 0, 0, 0.44)' : 'rgba(0, 0, 0, 0.26)';
          ctx.lineWidth = p.transparentBg ? 4.4 : 2.6;
          ctx.strokeText(echoGlyph, vw * 0.52 + driftX, centerFrameY + 2.5);
          ctx.strokeStyle = hexToRgba(
            p.themeAccent,
            Math.min(0.68, ((p.transparentBg ? 0.3 : 0.075) + chorusEnergy * 0.04) * (p.tuning.glow ?? 1))
          );
          ctx.lineWidth = p.transparentBg ? 1.9 : 1.5;
          ctx.strokeText(echoGlyph, vw * 0.52 + driftX, centerFrameY);
        }
        ctx.restore();
      }

      // Main balanced poetic typography with horizontal page-turn wipe
      const maxTextW = Math.max(220, vw - padX * 2 - 96);
      const fontPx = fitPoeticFontPx(
        mainText,
        maxTextW,
        (px) => `700 ${px}px ${lyricFontFamily}`,
        Math.round(Math.max(24, Math.min(128, (st.settings.visual.lyricSize || 62) * 1.08 * (p.tuning.fontScale ?? 1)))),
        3
      );
      const mainFont = `700 ${fontPx}px ${lyricFontFamily}`;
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
      ctx.shadowBlur = 0;

      const lineH = fontPx * 1.36;
      const startY = centerFrameY - ((linesWrapped.length - 1) * lineH) / 2;
      const leftOrigin = padX + 44 + (1 - ease) * 26;

      // Zero-cost layered black drop shadow underneath main lyric (crisp & zero GPU blur stall!)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
      linesWrapped.forEach((seg, idx) => {
        ctx.fillText(seg, leftOrigin + 1, startY + idx * lineH + 5);
      });
      ctx.fillStyle = 'rgba(0, 0, 0, 0.68)';
      linesWrapped.forEach((seg, idx) => {
        ctx.fillText(seg, leftOrigin, startY + idx * lineH + 2.5);
      });

      // Crisp warm-ivory foreground pass
      ctx.fillStyle = '#faf7f0';
      linesWrapped.forEach((seg, idx) => {
        ctx.fillText(seg, leftOrigin, startY + idx * lineH);
      });

      // Accent seal bar beside active poem (with 0-cost offset dark backing)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
      ctx.fillRect(padX + 22, startY - fontPx * 0.38 + 2, 5, linesWrapped.length * lineH * 0.72);
      ctx.fillStyle = p.themeAccent;
      ctx.fillRect(padX + 22, startY - fontPx * 0.38, 4, linesWrapped.length * lineH * 0.72);

      // Bilingual translation (strictly anchored below the last wrapped line so it NEVER overlaps!)
      if (st.settings.visual.showTranslation && activeLine?.translation) {
        ctx.save();
        const transPx = Math.max(14, Math.round(fontPx * 0.34));
        ctx.font = `500 ${transPx}px ${lyricFontFamily}`;
        const lastLineBottomY = startY + (linesWrapped.length - 1) * lineH + fontPx * 0.56;
        const maxTransY = waveY - (st.settings.visual.showNextLine && nextLine ? 52 : 24);
        const transY = Math.min(maxTransY, lastLineBottomY + transPx * 0.65 + 14);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
        ctx.fillText(activeLine.translation, leftOrigin, transY + 2, maxTextW);
        ctx.fillStyle = hexToRgba(p.themeAccent, 0.94);
        ctx.fillText(activeLine.translation, leftOrigin, transY, maxTextW);
        ctx.restore();
      }

      ctx.restore();

      // Next line preview quietly anchored cleanly above tide wave inside frame (0-cost offset black shadow)
      if (st.settings.visual.showNextLine && nextLine) {
        ctx.save();
        ctx.font = `500 14px ${lyricFontFamily}`;
        ctx.textAlign = 'left';
        ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
        ctx.fillText(`NEXT  /  ${nextLine.text}`, padX + 44, waveY - 20.5);
        ctx.fillStyle = p.transparentBg ? 'rgba(246, 248, 252, 0.86)' : 'rgba(224, 228, 236, 0.62)';
        ctx.fillText(`NEXT  /  ${nextLine.text}`, padX + 44, waveY - 22);
        ctx.restore();
      }

      ctx.restore();
    };

    let lastStillSig = '';
    let elapsedSim = 0;
    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      if (surface === 'video_export') return;
      const stNow = usePlayerStore.getState();
      const frozen = qualityTier === 'still' || !stNow.playing;
      if (frozen && lastTs > 0) {
        const sig = `${stNow.currentTrack?.trackId ?? ''}|${Math.round((stNow.positionSec || 0) * 10)}|${stNow.activeLyricIndex}|${stNow.settings.visual.showTranslation}|${stNow.settings.visual.lyricSize}|${stNow.settings.visual.lyricFontFamily ?? 'system_sans'}|${getCustomFontRevision()}|${stNow.settings.visual.editorialWatermarkStyle ?? 'contrast_outline'}|${propsRef.current.themeAccent}`;
        if (sig === lastStillSig) {
          lastTs = now;
          return;
        }
        lastStillSig = sig;
        turnProgress = 1;
        renderStep(elapsedSim, 0.001);
        lastTs = now;
        return;
      }
      if (shouldSkipThrottledFrame(now, lastTs, minFrameMs)) return;
      const dt = Math.min(0.05, Math.max(0.008, (now - (lastTs || now)) / 1000));
      lastTs = now;
      if (!frozen) {
        elapsedSim += dt;
      } else {
        lastStillSig = `${stNow.currentTrack?.trackId ?? ''}|${Math.round((stNow.positionSec || 0) * 10)}|${stNow.activeLyricIndex}|${stNow.settings.visual.showTranslation}|${stNow.settings.visual.lyricSize}|${stNow.settings.visual.lyricFontFamily ?? 'system_sans'}|${getCustomFontRevision()}|${stNow.settings.visual.editorialWatermarkStyle ?? 'contrast_outline'}|${propsRef.current.themeAccent}`;
        turnProgress = 1;
      }
      renderStep(elapsedSim, frozen ? 0.001 : dt);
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
