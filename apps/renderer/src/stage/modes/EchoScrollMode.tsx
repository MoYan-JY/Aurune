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
 * Clean-Room Original Mode: `echo_scroll` (流光叠影)
 * Multi-depth cinema lyric stack with critically-damped spring camera tracking,
 * soft-focus atmospheric falloff, progressive karaoke light sweep, and chorus golden ribbons.
 */
export const EchoScrollMode: React.FC<StageModeRendererProps> = ({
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
    let cameraIdx = 0;
    let cameraVel = 0;
    let chorusEnergy = 0;
    const startTs = performance.now();
    const minFrameMs = qualityTier === 'eco' ? 40.0 : 22.0;

    const renderStep = (elapsed: number, dt: number) => {
      const p = propsRef.current;
      const st = usePlayerStore.getState();
      const rawAudio = sampleAudioMetrics();
      const beatFx = beatClockPublisher.sample(p.clock);
      const audio = {
        ...rawAudio,
        bass: Math.min(1, rawAudio.bass + beatFx.beatPulse * 0.24 + beatFx.downbeatPulse * 0.16),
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
      chorusEnergy += ((wantChorus ? 1 : 0) - chorusEnergy) * Math.min(1, dt * 3.2);

      // Exact analytical 2nd-order critically damped spring camera (zero initial jerk, liquid silk glide!)
      const targetCam = Math.max(0, timeline.activeIdx);
      if (Math.abs(targetCam - cameraIdx) > 5) {
        cameraIdx = targetCam;
        cameraVel = 0;
      } else {
        const omega = 4.6 * Math.max(0.55, Math.min(1.5, p.tuning.speed ?? 1));
        const x = cameraIdx - targetCam;
        const exp = Math.exp(-omega * dt);
        const c2 = cameraVel + omega * x;
        cameraIdx = targetCam + (x + c2 * dt) * exp;
        cameraVel = (c2 - omega * (x + c2 * dt)) * exp;
      }

      const W = canvas.width;
      const H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      ctx.save();
      ctx.scale(dpr, dpr);
      const vw = W / dpr;
      const vh = H / dpr;

      if (!p.transparentBg) {
        const bg = ctx.createRadialGradient(vw * 0.5, vh * 0.45, 30, vw * 0.5, vh * 0.5, Math.max(vw, vh) * 0.72);
        bg.addColorStop(0, hexToRgba(p.themeAccent, 0.14 + chorusEnergy * 0.14));
        bg.addColorStop(0.55, '#0b0d14');
        bg.addColorStop(1, '#040508');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, vw, vh);
      }

      // Luminous drifting horizontal echo ribbons reacting to bass & chorus
      const ribbonCount = Math.round(3 + (p.tuning.density ?? 1) * 2);
      for (let i = 0; i < ribbonCount; i++) {
        const ry = vh * (0.24 + i * 0.14) + Math.sin(elapsed * 0.5 + i * 1.4) * 18 * p.motion;
        const grad = ctx.createLinearGradient(0, ry, vw, ry);
        grad.addColorStop(0, 'rgba(0,0,0,0)');
        grad.addColorStop(0.5, hexToRgba(p.themeAccent, (0.06 + audio.bass * 0.08 + chorusEnergy * 0.1) * (p.tuning.glow ?? 1)));
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, ry - 18, vw, 36);
      }

      if (!p.showLyrics) {
        ctx.restore();
        return;
      }

      const lines = timeline.lines;
      const baseFontPx = Math.round(
        Math.max(24, Math.min(122, (st.settings.visual.lyricSize || 62) * 1.04 * (p.tuning.fontScale ?? 1)))
      );
      // Narrow screens wrap most verses onto two rows, so the scroll needs more air between them
      const rowSpacing = Math.max(82, baseFontPx * (vw < 640 ? 2.75 : 2.4));

      if (lines.length === 0) {
        const title = p.overrideTrack?.title || st.currentTrack?.title || '流光叠影';
        const artist = p.overrideTrack?.artist || st.currentTrack?.artist || 'Aurune';
        const fallbackFont = resolveLyricFontCss(
          st.settings.visual.lyricFontFamily,
          st.settings.visual.customFonts
        );
        ctx.font = `700 ${baseFontPx}px ${fallbackFont}`;
        ctx.fillStyle = '#faf7f2';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(title, vw / 2, vh * 0.46);
        ctx.font = `400 16px ${fallbackFont}`;
        ctx.fillStyle = hexToRgba(p.themeAccent, 0.82);
        ctx.fillText(artist, vw / 2, vh * 0.46 + baseFontPx * 0.95);
        ctx.restore();
        return;
      }

      const centerIdx = Math.round(cameraIdx);
      const startI = Math.max(0, centerIdx - 4);
      const endI = Math.min(lines.length - 1, centerIdx + 4);

      for (let i = startI; i <= endI; i++) {
        const line = lines[i];
        const dist = i - cameraIdx;
        const absDist = Math.abs(dist);
        const focus = Math.max(0, 1 - absDist * 0.85);
        const y = vh * 0.47 + dist * rowSpacing;
        if (y < -80 || y > vh + 80) continue;

        const scale = 0.72 + focus * 0.34 + (focus > 0.7 ? chorusEnergy * 0.05 : 0);
        const alpha = Math.max(0.12, Math.pow(1 - Math.min(1, absDist / 4.2), 1.55));
        const echoFontFamily = resolveLyricFontCss(
          st.settings.visual.lyricFontFamily,
          st.settings.visual.customFonts
        );
        // Rows are broken once, at the largest size a verse reaches, so nothing re-wraps while it glides
        const rowW = Math.min(vw * 0.84, 1180);
        const peakFont = (px: number) => `700 ${px}px ${echoFontFamily}`;
        const peakPx = fitPoeticFontPx(line.text, rowW, peakFont, Math.round(baseFontPx * 1.1), 2);
        const wrapped = wrapPoeticLines(line.text, rowW, peakFont(peakPx), peakPx, 2);
        const fontPx = Math.round((peakPx / 1.1) * scale);
        const font = `${focus > 0.5 ? 700 : 500} ${fontPx}px ${echoFontFamily}`;

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = font;
        ctx.shadowBlur = 0;

        // Soft ghost echo shadow on focused line (zero-cost offset pass, no per-frame Canvas2D filter/shadowBlur!)
        if (focus > 0.55) {
          ctx.fillStyle = hexToRgba(p.themeAccent, (0.22 + chorusEnergy * 0.25) * focus);
          const echoShift = Math.sin(elapsed * 1.4) * 5;
          wrapped.forEach((seg, si) => {
            ctx.fillText(seg, vw / 2 + echoShift, y + (si - (wrapped.length - 1) / 2) * fontPx * 1.24 + 4);
          });
        }

        // Crisp 0-cost offset black drop shadow underneath each line (eliminates Skia Gaussian blur frame spikes!)
        ctx.fillStyle = `rgba(0, 0, 0, ${(focus > 0.65 ? 0.68 : alpha * 0.72).toFixed(3)})`;
        const shadowDy = focus > 0.65 ? 3 : 2;
        wrapped.forEach((seg, si) => {
          ctx.fillText(seg, vw / 2, y + (si - (wrapped.length - 1) / 2) * fontPx * 1.24 + shadowDy);
        });

        if (focus > 0.65) {
          const sweepGrad = ctx.createLinearGradient(vw * 0.2, y, vw * 0.8, y);
          const prog = Math.max(0.08, Math.min(0.95, timeline.lineProgress));
          sweepGrad.addColorStop(0, '#fffdf7');
          sweepGrad.addColorStop(prog, '#fff7e0');
          sweepGrad.addColorStop(Math.min(1, prog + 0.14), hexToRgba(p.themeAccent, 0.92));
          sweepGrad.addColorStop(1, 'rgba(235, 240, 248, 0.84)');
          ctx.fillStyle = sweepGrad;
        } else {
          ctx.fillStyle = `rgba(226, 232, 242, ${(alpha * 0.92).toFixed(3)})`;
        }

        wrapped.forEach((seg, si) => {
          ctx.fillText(seg, vw / 2, y + (si - (wrapped.length - 1) / 2) * fontPx * 1.24);
        });

        if (focus > 0.6 && st.settings.visual.showTranslation && line.translation) {
          const transPx = Math.max(13, Math.round(baseFontPx * 0.34));
          ctx.font = `500 ${transPx}px ${echoFontFamily}`;
          const lastLineBottomY = y + ((wrapped.length - 1) / 2) * fontPx * 1.24 + fontPx * 0.56;
          const transY = lastLineBottomY + transPx * 0.65 + 12;
          ctx.fillStyle = `rgba(0, 0, 0, ${(0.72 * focus).toFixed(3)})`;
          ctx.fillText(line.translation, vw / 2, transY + 2, vw * 0.84);
          ctx.fillStyle = hexToRgba(p.themeAccent, 0.92 * focus);
          ctx.fillText(line.translation, vw / 2, transY, vw * 0.84);
        }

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
        const sig = `${stNow.currentTrack?.trackId ?? ''}|${Math.round((stNow.positionSec || 0) * 10)}|${stNow.activeLyricIndex}|${stNow.settings.visual.showTranslation}|${stNow.settings.visual.lyricSize}|${stNow.settings.visual.lyricFontFamily ?? 'system_sans'}|${getCustomFontRevision()}|${propsRef.current.themeAccent}`;
        if (sig === lastStillSig) {
          lastTs = now;
          return;
        }
        lastStillSig = sig;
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
        lastStillSig = `${stNow.currentTrack?.trackId ?? ''}|${Math.round((stNow.positionSec || 0) * 10)}|${stNow.activeLyricIndex}|${stNow.settings.visual.showTranslation}|${stNow.settings.visual.lyricSize}|${stNow.settings.visual.lyricFontFamily ?? 'system_sans'}|${getCustomFontRevision()}|${propsRef.current.themeAccent}`;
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
      data-preset="echo_scroll"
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
