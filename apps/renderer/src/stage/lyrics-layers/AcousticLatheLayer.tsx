// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { computeArchimedeanGroovePoint } from '@meloharbor/shared';
import { computeBeatPulse, resizeCanvasToParent } from '../backgrounds/bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';
import { drawVerbatimCenteredLine, getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from './lyricLayerTypes';

/**
 * lyric_acoustic_lathe — 【视觉独创 3】「声纹年轮」
 * Archimedean spiral real-time engraving of song loudness, chorus gold-leaf embossing & Camelot tint,
 * with tangential gliding lyrics and a one-click「保存声纹海报」PNG export trigger.
 */
export const AcousticLatheLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  const handleSavePoster = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const dataUrl = canvas.toDataURL('image/png');
      if (props.onExportPoster) {
        props.onExportPoster(dataUrl);
      } else {
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = `Aurune-AcousticLathe-${Date.now()}.png`;
        a.click();
      }
    } catch {
      // ignore export failure
    }
  };

  useEffect(() => {
    let rafId = 0;
    let simSec = 0;
    let rotAngle = 0;
    let smoothEnergy = 0.25;
    let smoothBeat = 0;
    let smoothProgress = 0.18;
    let progressInitialized = false;
    let lastTs = performance.now();

    const drawSmoothCurve = (ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>) => {
      if (pts.length < 2) return;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      if (pts.length === 2) {
        ctx.lineTo(pts[1].x, pts[1].y);
      } else {
        for (let i = 1; i < pts.length - 1; i++) {
          const midX = (pts[i].x + pts[i + 1].x) * 0.5;
          const midY = (pts[i].y + pts[i + 1].y) * 0.5;
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
        }
        const last = pts[pts.length - 1];
        ctx.lineTo(last.x, last.y);
      }
      ctx.stroke();
    };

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

      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const playing = p.clock.isPlaying();
      simSec = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? simSec + dt * Math.max(0.25, p.motion) : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);
      const durationSec = Math.max(60, p.clock.getDurationSec() || 210);
      const targetProgress = Math.max(0.18, Math.min(1, (t % durationSec) / durationSec));
      const rawBeat = computeBeatPulse(t, p.bpm);
      const stems = p.sampleStemEnergies();
      const rawEnergy = Math.min(1, stems.vocals * 0.45 + stems.drums * 0.35 + stems.bass * 0.2);

      // Frame-rate independent low-pass smoothing (silky 60–240Hz without stutter or hopping)
      if (forcedSec !== undefined) {
        rotAngle = forcedSec * 0.12 * p.motion;
        smoothEnergy = rawEnergy;
        smoothBeat = rawBeat;
        smoothProgress = targetProgress;
        progressInitialized = true;
      } else {
        const spinRate = (playing ? 0.12 : 0.05) * Math.max(0.3, p.motion);
        rotAngle += dt * spinRate;
        const energyAlpha = 1 - Math.exp(-dt * 4.5);
        smoothEnergy += (rawEnergy - smoothEnergy) * energyAlpha;
        smoothBeat += (rawBeat - smoothBeat) * (1 - Math.exp(-dt * 5.0));
        if (!progressInitialized || Math.abs(targetProgress - smoothProgress) > 0.08) {
          smoothProgress = targetProgress;
          progressInitialized = true;
        } else {
          smoothProgress += (targetProgress - smoothProgress) * (1 - Math.exp(-dt * 10.0));
        }
      }

      const progress = smoothProgress;
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);

      const isPortrait = width < height * 0.92;
      const cx = width * 0.5;
      const cy = isPortrait ? height * 0.31 : height * 0.5;
      const innerR = Math.min(width, height) * (isPortrait ? 0.072 : 0.085);
      const outerR = isPortrait
        ? Math.min(width * 0.36, height * 0.19)
        : Math.min(width, height) * 0.39;

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // 1. Subtle vinyl reference rings
      ctx.strokeStyle = hexToRgba(ink.primary, 0.075);
      ctx.lineWidth = 0.75;
      for (let r = 1; r <= 5; r++) {
        ctx.beginPath();
        ctx.arc(cx, cy, innerR + ((outerR - innerR) * r) / 5, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 2. Smooth high-resolution Archimedean spiral engraving (exact fractional tip, zero step hopping)
      const turns = 7.5;
      const totalSteps = p.qualityTier === 'eco' ? 540 : 960;
      const rotOffset = rotAngle;

      // Subtle unengraved full-disc lacquer guide groove
      const guidePts: Array<{ x: number; y: number }> = [];
      const guideSteps = p.qualityTier === 'eco' ? 240 : 420;
      for (let i = 0; i <= guideSteps; i++) {
        const frac = i / guideSteps;
        const ang = frac * turns * Math.PI * 2 + rotOffset;
        const rad = innerR + (outerR - innerR) * frac;
        guidePts.push({ x: cx + Math.cos(ang) * rad, y: cy + Math.sin(ang) * rad });
      }
      ctx.strokeStyle = hexToRgba(ink.primary, 0.075);
      ctx.lineWidth = 0.85;
      drawSmoothCurve(ctx, guidePts);

      // Compute continuous engraved spiral points including exact fractional endpoint at `progress`
      const exactSteps = progress * totalSteps;
      const wholeSteps = Math.max(24, Math.floor(exactSteps));
      const basePts: Array<{ x: number; y: number }> = [];
      const chorusRuns: Array<Array<{ x: number; y: number }>> = [];
      let activeChorusRun: Array<{ x: number; y: number }> | null = null;

      const samplePoint = (frac: number) => {
        const distToHead = Math.max(0, progress - frac);
        const nearHead = distToHead < 0.045 ? Math.pow(1 - distToHead / 0.045, 2) : 0;
        const loudness = Math.min(
          0.95,
          Math.max(
            0.18,
            0.42 +
              0.14 * Math.sin(frac * 18) * Math.cos(frac * 7) +
              0.08 * Math.sin(frac * 29) +
              nearHead * (smoothEnergy * 0.22 + smoothBeat * 0.07)
          )
        );
        const isChorusSeg =
          (frac > 0.28 && frac < 0.44) ||
          (frac > 0.62 && frac < 0.82) ||
          (nearHead > 0.55 && p.chorusEnergy > 0.5);
        const pt = computeArchimedeanGroovePoint({
          progress01: frac,
          loudness01: loudness,
          chorusActive: isChorusSeg,
          minRadius: innerR,
          maxRadius: outerR,
          turns,
        });
        const ang = pt.angleRad + rotOffset;
        return {
          x: cx + Math.cos(ang) * pt.radius,
          y: cy + Math.sin(ang) * pt.radius,
          ang,
          isChorusGold: pt.isChorusGold,
        };
      };

      let headX = cx;
      let headY = cy;
      let headAngle = 0;

      for (let i = 0; i <= wholeSteps; i++) {
        const frac = i / totalSteps;
        if (frac >= progress) break;
        const sp = samplePoint(frac);
        const xy = { x: sp.x, y: sp.y };
        basePts.push(xy);
        if (sp.isChorusGold) {
          if (!activeChorusRun) {
            activeChorusRun = [];
            chorusRuns.push(activeChorusRun);
          }
          activeChorusRun.push(xy);
        } else {
          activeChorusRun = null;
        }
      }

      // Append exact fractional stylus tip so the engraving glides smoothly every single frame
      const tip = samplePoint(progress);
      const tipXy = { x: tip.x, y: tip.y };
      basePts.push(tipXy);
      if (tip.isChorusGold && activeChorusRun) {
        activeChorusRun.push(tipXy);
      }
      headX = tip.x;
      headY = tip.y;
      headAngle = tip.ang;

      // Single continuous uniform groove pass (zero thickness notches or polygonal kinks)
      ctx.strokeStyle = hexToRgba(ink.accent, 0.58);
      ctx.lineWidth = 1.45;
      drawSmoothCurve(ctx, basePts);

      // Refined warm gold-leaf chorus embossing pass (uniform smooth highlight)
      ctx.strokeStyle = hexToRgba('#eed088', 0.86);
      ctx.lineWidth = 1.95;
      for (const run of chorusRuns) {
        if (run.length >= 2) {
          drawSmoothCurve(ctx, run);
        }
      }

      // 3. Soft, glare-free tonearm engraving needle jewel
      const glowRadius = 13;
      const glow = ctx.createRadialGradient(headX, headY, 0, headX, headY, glowRadius);
      glow.addColorStop(0, 'rgba(255, 246, 224, 0.62)');
      glow.addColorStop(0.42, hexToRgba('#e6c37a', 0.28));
      glow.addColorStop(1, hexToRgba('#e6c37a', 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(headX, headY, glowRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 248, 232, 0.88)';
      ctx.beginPath();
      ctx.arc(headX, headY, 2.2, 0, Math.PI * 2);
      ctx.fill();

      // Tonearm needle shaft
      ctx.strokeStyle = hexToRgba(ink.primary, 0.36);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(width * 0.86, height * 0.16);
      ctx.lineTo(headX, headY);
      ctx.stroke();

      // Center metadata spindle seal
      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      ctx.fillStyle = p.lightSurface ? 'rgba(28, 25, 22, 0.86)' : 'rgba(14, 13, 12, 0.88)';
      ctx.beginPath();
      ctx.arc(cx, cy, innerR * 0.92, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = hexToRgba('#f2cd78', 0.65);
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.font = `600 11px "Noto Sans SC", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f2cd78';
      ctx.fillText(p.camelotKey || '8A', cx, cy - 8);
      ctx.fillStyle = 'rgba(245, 240, 232, 0.78)';
      ctx.fillText(`${Math.round(progress * 100)}%`, cx, cy + 10);

      // 4. Active lyric gliding along tangential groove + crisp bottom subtitle
      if (p.showLyrics) {
        const fsScale = p.fontScale ?? 1;
        const glowScale = p.glowScale ?? 1;
        const fs = Math.round(Math.min(54, Math.max(isPortrait ? 22 : 30, width * (isPortrait ? 0.056 : 0.039))) * fsScale);
        const lyricY = isPortrait ? height * 0.56 : height * 0.84;
        const subY = isPortrait ? height * 0.615 : height * 0.91;
        ctx.save();
        ctx.font = `600 ${fs}px ${sampled.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        drawVerbatimCenteredLine(ctx, sampled.charStates, sampled.activeText, cx, lyricY, width * 0.86, {
          sungColor: ink.primary,
          activeColor: ink.accent,
          unsungColor: ink.secondary,
          glowColor: hexToRgba(ink.accent, Math.min(1, 0.45 * glowScale)),
          glowBlur: 18 * glowScale,
        });

        if (sampled.translation || sampled.nextText) {
          ctx.shadowBlur = 0;
          ctx.font = `400 ${Math.round((isPortrait ? 14 : 18) * fsScale)}px ${sampled.fontCss}`;
          ctx.fillStyle = ink.secondary;
          ctx.fillText(sampled.translation || sampled.nextText, cx, subY, width * 0.84);
        }

        // Subtle tangential echo near stylus tip
        ctx.save();
        ctx.translate(headX, headY);
        ctx.rotate(headAngle + Math.PI * 0.5);
        ctx.font = `500 13px ${sampled.fontCss}`;
        ctx.fillStyle = hexToRgba(ink.primary, 0.65);
        ctx.fillText(sampled.activeText.slice(0, 12), 0, -16);
        ctx.restore();
        ctx.restore();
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
    <div
      data-testid="lyric-layer-acoustic-lathe"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    >
      <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />
      {props.surface === 'main' && (
        <button
          type="button"
          data-testid="btn-save-lathe-poster"
          className={`mh-chrome-fade ${props.chromeVisible === false ? 'mh-chrome-hidden' : ''}`}
          onClick={handleSavePoster}
          style={{
            position: 'absolute',
            top: 72,
            left: 26,
            pointerEvents: props.chromeVisible === false ? 'none' : 'auto',
            padding: '6px 13px',
            borderRadius: 999,
            border: '1px solid rgba(230, 195, 122, 0.45)',
            background: 'rgba(14, 13, 12, 0.64)',
            backdropFilter: 'blur(14px)',
            color: '#f5ebd6',
            fontSize: 12,
            fontWeight: 500,
            cursor: 'pointer',
            zIndex: 12,
          }}
        >
          ✦ 保存声纹海报
        </button>
      )}
    </div>
  );
};
