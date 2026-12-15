// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { computeBeatPulse, resizeCanvasToParent } from '../backgrounds/bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from './lyricLayerTypes';

/**
 * lyric_shadow_condense — 「凝影」10% 巨幅倾斜底影 + 清晰主体句 + 四角散落回声编舞层
 */
export const ShadowCondenseLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    let rafId = 0;
    let simSec = 0;
    let lastTs = performance.now();

    const renderFrame = (forcedSec?: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const p = latestRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'typography');
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      if (!p.showLyrics) {
        ctx.restore();
        return;
      }

      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      simSec = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? simSec + dt * Math.max(0.25, p.motion) : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);
      const beat = computeBeatPulse(t, p.bpm);

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);
      const text = sampled.activeText;
      const keyword = text.length > 4 ? text.slice(0, 4) : text;

      // 1. Giant 10% opacity tilted background keyword shadow
      ctx.save();
      ctx.translate(width * 0.5, height * 0.5);
      ctx.rotate(-0.11 + Math.sin(t * 0.22) * 0.025);
      const giantSize = Math.round(Math.min(220, Math.max(110, width * 0.165)) * (1 + beat * 0.025));
      ctx.font = `900 ${giantSize}px ${sampled.fontCss}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = p.lightSurface ? 'rgba(20, 18, 16, 0.10)' : 'rgba(255, 255, 255, 0.10)';
      ctx.fillText(keyword, 0, 0, width * 1.12);
      ctx.restore();

      // 2. Scattered rotated echo phrases in 4 aesthetic corners
      const echoPhrases = [
        sampled.prevText || sampled.trackTitle,
        sampled.nextText || sampled.trackArtist,
        sampled.translation || keyword,
        sampled.trackTitle,
      ];
      const corners: Array<[number, number, number]> = [
        [width * 0.16, height * 0.22, -0.07],
        [width * 0.84, height * 0.24, 0.08],
        [width * 0.18, height * 0.78, 0.06],
        [width * 0.82, height * 0.76, -0.06],
      ];
      ctx.font = `400 15px ${sampled.fontCss}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < corners.length; i++) {
        const [ex, ey, rot] = corners[i];
        ctx.save();
        ctx.translate(ex, ey + Math.sin(t * 0.45 + i * 1.3) * 6);
        ctx.rotate(rot);
        ctx.fillStyle = hexToRgba(ink.primary, 0.22 + p.chorusEnergy * 0.12);
        ctx.fillText(echoPhrases[i], 0, 0, width * 0.28);
        ctx.restore();
      }

      // 3. Crisp centered foreground active phrase condensing character-by-character via CanonicalCharTimeline
      const fsScale = p.fontScale ?? 1;
      const glowScale = p.glowScale ?? 1;
      const charStates = sampled.charStates;
      const mainSize = Math.round(Math.min(66, Math.max(36, width * 0.048)) * fsScale);
      ctx.save();
      ctx.font = `600 ${mainSize}px ${sampled.fontCss}`;
      ctx.textBaseline = 'middle';

      if (charStates.length > 0) {
        const widths = charStates.map((c) => Math.max(mainSize * 0.34, ctx.measureText(c.char).width));
        const rawTotalW = widths.reduce((a, b) => a + b, 0);
        const fit = rawTotalW > width * 0.84 ? (width * 0.84) / rawTotalW : 1;
        let xCursor = width * 0.5 - (rawTotalW * fit) * 0.5;
        ctx.textAlign = 'center';
        for (let i = 0; i < charStates.length; i++) {
          const cs = charStates[i];
          const cw = widths[i] * fit;
          const cxChar = xCursor + cw * 0.5;
          const prog = cs.progress01;
          const spreadOffset = (i - (charStates.length - 1) * 0.5) * (1 - prog) * 3.5;
          const yLift = -cs.onsetPulse01 * 5 - (cs.isActive ? 2 : 0);

          ctx.save();
          ctx.translate(cxChar + spreadOffset, height * 0.5 + yLift);
          if (fit < 1) ctx.scale(fit, fit);
          ctx.globalAlpha = 0.28 + 0.72 * prog;
          if (cs.isActive || cs.isSung) {
            ctx.shadowColor = hexToRgba(ink.accent, Math.min(1, (cs.isActive ? 0.65 : 0.32) * glowScale));
            ctx.shadowBlur = (cs.isActive ? 24 : 14) * glowScale;
            ctx.fillStyle = cs.isActive ? ink.accent : ink.primary;
          } else {
            ctx.shadowBlur = 0;
            ctx.fillStyle = ink.secondary;
          }
          ctx.fillText(cs.char, 0, 0);
          ctx.restore();

          xCursor += cw;
        }
      } else {
        ctx.textAlign = 'center';
        ctx.shadowColor = hexToRgba(ink.accent, Math.min(1, 0.36 * glowScale));
        ctx.shadowBlur = 20 * glowScale;
        ctx.fillStyle = ink.primary;
        ctx.fillText(text, width * 0.5, height * 0.5, width * 0.84);
      }
      ctx.restore();

      if (sampled.translation) {
        ctx.font = `500 ${Math.round(Math.max(18, mainSize * 0.42))}px ${sampled.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = hexToRgba(ink.primary, 0.86);
        ctx.fillText(sampled.translation, width * 0.5, height * 0.5 + mainSize * 0.98, width * 0.78);
      }

      ctx.restore();
    };

    const pauseGate = { painted: false, sig: '' };
    const loop = () => {
      const p = latestRef.current;
      if (p.active && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (shouldSkipPausedLyricLayerFrame(canvasRef.current, p, pauseGate)) return;
        renderFrame();
      }
    };

    const onExportFrame = (ev: Event) => {
      const detail = (ev as CustomEvent<{ clockMs?: number }>).detail;
      renderFrame((detail?.clockMs ?? 0) / 1000);
    };

    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);
    renderFrame();
    if (latestRef.current.active && latestRef.current.surface !== 'video_export') {
      rafId = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
    };
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="lyric-layer-shadow-condense"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
