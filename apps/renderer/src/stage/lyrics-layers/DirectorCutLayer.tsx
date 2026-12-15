// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { evaluateDirectorCutScene, type LyricLayerId } from '@meloharbor/shared';
import { computeBeatPulse, resizeCanvasToParent } from '../backgrounds/bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from './lyricLayerTypes';
import { PrismEditorialLayer } from './PrismEditorialLayer';
import { KineticHudLayer } from './KineticHudLayer';
import { ShadowCondenseLayer } from './ShadowCondenseLayer';
import { PoeticDriftLayer } from './PoeticDriftLayer';
import { ClockworkAstrolabeLayer } from './ClockworkAstrolabeLayer';
import { DioramaRibbonLayer } from './DioramaRibbonLayer';

type SubMode = Exclude<LyricLayerId, 'lyric_director_cut'>;

/**
 * lyric_director_cut — 「导演分镜」随乐段与 chorusEnergy 自动切换编舞 + 480ms 倒 V 遮罩/光晕过场
 */
export const DirectorCutLayer: React.FC<LyricLayerProps> = (props) => {
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeSceneRef = useRef<SubMode>('lyric_prism_editorial');
  const cutStartSecRef = useRef<number>(-10);
  const [renderedScene, setRenderedScene] = React.useState<SubMode>('lyric_prism_editorial');
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    let rafId = 0;
    let simSec = 0;
    let badgeAlpha = 1;
    let lastTs = performance.now();

    const tick = (forcedSec?: number) => {
      const p = latestRef.current;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      simSec = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? simSec + dt * Math.max(0.25, p.motion) : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);
      const durationSec = Math.max(45, p.clock.getDurationSec() || 180);
      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const energy = Math.max(p.chorusEnergy, sampled.isChorus ? 0.78 : 0.25);

      const decision = evaluateDirectorCutScene({
        progress01: Math.max(0, Math.min(1, (t % durationSec) / durationSec)),
        chorusEnergy: energy,
        isChorus: sampled.isChorus,
        lineIndex: Math.max(0, sampled.activeIdx),
        phraseGapSec: 0.8,
      });

      if (decision.subLyricMode !== activeSceneRef.current) {
        activeSceneRef.current = decision.subLyricMode;
        cutStartSecRef.current = t;
        setRenderedScene(decision.subLyricMode);
        p.onFoley?.('cut_whoosh');
      }

      // Render 480ms inverted-V geometric mask / luminous dissolve transition + director badge
      const canvas = overlayCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'typography');
          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.clearRect(0, 0, width, height);

          const elapsed = Math.max(0, t - cutStartSecRef.current);
          const transDur = decision.transitionDurationMs / 1000;
          if (elapsed < transDur) {
            const u = elapsed / transDur;
            const pulse = Math.sin(u * Math.PI);
            const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);

            // Crisp inverted-V geometric curtain sweep
            const apexY = height * (0.95 - u * 0.9);
            ctx.save();
            ctx.strokeStyle = hexToRgba(ink.accent, pulse * 0.9);
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(0, height);
            ctx.lineTo(width * 0.5, apexY);
            ctx.lineTo(width, height);
            ctx.stroke();

            ctx.fillStyle = hexToRgba(ink.accent, pulse * 0.14);
            ctx.fillRect(0, 0, width, height);
            ctx.restore();
          }

          const targetBadgeAlpha = p.chromeVisible === false ? 0 : 1;
          badgeAlpha =
            forcedSec !== undefined
              ? targetBadgeAlpha
              : badgeAlpha + (targetBadgeAlpha - badgeAlpha) * (1 - Math.exp(-dt * 7.5));

          if (badgeAlpha > 0.01) {
            const beat = computeBeatPulse(t, p.bpm);
            ctx.save();
            ctx.globalAlpha = badgeAlpha;
            ctx.font = `600 11px "Noto Sans SC", monospace`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            const actLabel =
              activeSceneRef.current === 'lyric_kinetic_hud'
                ? 'ACT · 脉冲 HUD'
                : activeSceneRef.current === 'lyric_diorama_ribbon'
                  ? 'ACT · 霓虹走廊'
                  : activeSceneRef.current === 'lyric_clockwork_astrolabe'
                    ? 'ACT · 齿轮星轨'
                    : activeSceneRef.current === 'lyric_shadow_condense'
                      ? 'ACT · 巨影回声'
                      : activeSceneRef.current === 'lyric_poetic_drift'
                        ? 'ACT · 冰青晕环'
                        : 'ACT · 错落刊印';
            const badgeText = `DIRECTOR CUT · ${actLabel}`;
            const badgeY = 82 + beat * 0.4;
            const textW = ctx.measureText(badgeText).width;
            ctx.fillStyle = p.lightSurface ? 'rgba(42, 38, 48, 0.44)' : 'rgba(18, 18, 24, 0.46)';
            ctx.beginPath();
            ctx.roundRect(26, badgeY - 12, textW + 20, 24, 999);
            ctx.fill();
            ctx.strokeStyle = p.lightSurface ? 'rgba(255, 255, 255, 0.34)' : 'rgba(255, 255, 255, 0.16)';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = p.lightSurface ? 'rgba(255, 252, 246, 0.95)' : 'rgba(245, 240, 230, 0.88)';
            ctx.fillText(badgeText, 36, badgeY);
            ctx.restore();
          }

          ctx.restore();
        }
      }
    };

    const pauseGate = { painted: false, sig: '' };
    const loop = () => {
      const p = latestRef.current;
      if (p.active && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (shouldSkipPausedLyricLayerFrame(null, p, pauseGate)) return;
        tick();
      }
    };

    const onExportFrame = (ev: Event) => {
      const detail = (ev as CustomEvent<{ clockMs?: number }>).detail;
      tick((detail?.clockMs ?? 0) / 1000);
    };

    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);
    tick();
    if (latestRef.current.active && latestRef.current.surface !== 'video_export') {
      rafId = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
    };
  }, [props.active, props.surface]);

  return (
    <div
      data-testid="lyric-layer-director-cut"
      data-director-scene={renderedScene}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    >
      {renderedScene === 'lyric_kinetic_hud' ? (
        <KineticHudLayer {...props} layerId="lyric_kinetic_hud" />
      ) : renderedScene === 'lyric_diorama_ribbon' ? (
        <DioramaRibbonLayer {...props} layerId="lyric_diorama_ribbon" />
      ) : renderedScene === 'lyric_clockwork_astrolabe' ? (
        <ClockworkAstrolabeLayer {...props} layerId="lyric_clockwork_astrolabe" />
      ) : renderedScene === 'lyric_shadow_condense' ? (
        <ShadowCondenseLayer {...props} layerId="lyric_shadow_condense" />
      ) : renderedScene === 'lyric_poetic_drift' ? (
        <PoeticDriftLayer {...props} layerId="lyric_poetic_drift" />
      ) : (
        <PrismEditorialLayer {...props} layerId="lyric_prism_editorial" />
      )}
      <canvas
        ref={overlayCanvasRef}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
      />
    </div>
  );
};
