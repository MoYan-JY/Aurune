// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { resizeCanvasToParent } from '../../backgrounds/bgLayerTypes';
import { hexToRgba } from '../../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from '../lyricLayerTypes';
import { AudioEnvelopeFilter, evaluateTokenStates, tokenizeSampledLyricState, type LyricToken } from '../../core';
import {
  computeRailBounceY,
  evaluateCommuterNarrative,
  stepStraphangerPendulum,
  type StraphangerPendulumState,
} from '../phase2Kernels';

const COMMUTER_FONT = '"Noto Sans SC", "Microsoft YaHei", sans-serif';

/**
 * lyric_midnight_commuter — Aurune 方案 14「夜行电车 · Midnight Commuter」
 * First-person midnight urban commuter rail diorama + 3-habitat narrative relay
 * (window reflection -> passing station lightbox -> coastal bay bridge chorus panorama & orange LED sign) +
 * physical damped swinging straphangers + 5/3/2-layer parallax + 180ms tunnel-exit fluorescent flash.
 */
export const MidnightCommuterLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const audioFilter = new AudioEnvelopeFilter();
    let rafId = 0;
    let simSec = 0;
    let scrollDist = 0;
    let lastTs = performance.now();
    let cachedLineKey = '';
    let cachedTokens: LyricToken[] = [];
    let prevZone: string = 'window_reflection';
    let tunnelElapsedSec = 10;

    // 4 independent physical straphanger pendulums hanging from the cabin handrail
    const handles: StraphangerPendulumState[] = [
      { angleRad: 0.04, angularVel: 0 },
      { angleRad: -0.02, angularVel: 0.1 },
      { angleRad: 0.03, angularVel: -0.06 },
      { angleRad: -0.05, angularVel: 0.04 },
    ];

    const renderFrame = (forcedSec?: number) => {
      const p = latestRef.current;
      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'typography');
      const now = performance.now();
      const dt = forcedSec !== undefined ? 1 / 60 : Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const reducedMotion = p.qualityTier === 'still' || p.motion <= 0.2;
      const motionFactor = p.qualityTier === 'still' ? 0 : Math.max(0.15, p.motion);
      simSec = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? simSec + dt * motionFactor : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      if (!p.showLyrics) {
        ctx.restore();
        return;
      }

      const stems = forcedSec !== undefined ? null : p.sampleStemEnergies();
      const audio = audioFilter.update({
        timeSec: t,
        dtSec: dt,
        bpm: p.bpm,
        chorusEnergy: p.chorusEnergy,
        stems,
        deterministicSynthetic: forcedSec !== undefined || p.surface === 'video_export',
      });

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const commuterFont = sampled.fontCss || COMMUTER_FONT;
      const lineKey = `${sampled.activeIdx}|${sampled.activeText}|${sampled.timingRev}|${sampled.fontKey}`;
      if (lineKey !== cachedLineKey) {
        cachedLineKey = lineKey;
        cachedTokens = tokenizeSampledLyricState(sampled, { chorusEnergy: audio.chorusEnergy });
      }
      const tokenStates = evaluateTokenStates(cachedTokens, sampled.effectiveMs, 260);
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);

      // Evaluate 3-habitat narrative state machine + 180ms tunnel-exit fluorescent flash
      const provisional = evaluateCommuterNarrative({
        chorusEnergy: audio.chorusEnergy,
        lineIndex: Math.max(0, sampled.activeIdx),
        tunnelElapsedSec,
        reducedMotion,
      });
      if (provisional.zone === 'bridge_panorama' && prevZone !== 'bridge_panorama') {
        tunnelElapsedSec = 0;
      } else {
        tunnelElapsedSec = Math.min(10, tunnelElapsedSec + dt);
      }
      prevZone = provisional.zone;

      const narrative = evaluateCommuterNarrative({
        chorusEnergy: audio.chorusEnergy,
        lineIndex: Math.max(0, sampled.activeIdx),
        tunnelElapsedSec,
        reducedMotion,
      });

      if (forcedSec !== undefined) {
        scrollDist = forcedSec * 240 * motionFactor;
      } else {
        scrollDist += dt * 240 * motionFactor * narrative.trainSpeed;
      }

      const bounceY = reducedMotion ? 0 : computeRailBounceY(t, audio.bpm);
      const layerCount = p.qualityTier === 'eco' ? 2 : p.qualityTier === 'balanced' ? 3 : 5;

      // Window opening geometry inside the commuter car frame
      const winX = width * 0.08;
      const winY = height * 0.16;
      const winW = width * 0.84;
      const winH = height * 0.62;

      // 1) Exterior 5/3/2-layer Parallax Scenery clipped to train window
      ctx.save();
      ctx.beginPath();
      ctx.rect(winX, winY, winW, winH);
      ctx.clip();

      // Layer 5 (ultra): Quiet night moon & soft bay horizon glow
      if (layerCount >= 5 && !p.transparentBg) {
        const moonX = winX + winW * 0.82;
        const moonY = winY + winH * 0.22;
        ctx.fillStyle = 'rgba(248, 240, 214, 0.72)';
        ctx.beginPath();
        ctx.arc(moonX, moonY, 18, 0, Math.PI * 2);
        ctx.fill();
      }

      // Layer 4 (ultra): Coastal bay bridge towers & illuminated suspension cables on chorus
      if (layerCount >= 4) {
        const bridgeShift = (scrollDist * 0.18) % 340;
        const horizonY = winY + winH * 0.74 + bounceY * 0.4;
        ctx.strokeStyle = hexToRgba(ink.accent, narrative.zone === 'bridge_panorama' ? 0.56 : 0.2);
        ctx.lineWidth = 1.6;
        for (let bx = winX - bridgeShift; bx < winX + winW + 340; bx += 340) {
          // Suspension tower
          ctx.beginPath();
          ctx.moveTo(bx, horizonY);
          ctx.lineTo(bx, horizonY - winH * 0.42);
          ctx.moveTo(bx + 18, horizonY);
          ctx.lineTo(bx + 18, horizonY - winH * 0.42);
          ctx.moveTo(bx, horizonY - winH * 0.34);
          ctx.lineTo(bx + 18, horizonY - winH * 0.34);
          ctx.stroke();
          // Sweeping catenary cable
          ctx.beginPath();
          ctx.moveTo(bx + 18, horizonY - winH * 0.4);
          ctx.quadraticCurveTo(bx + 170, horizonY - winH * 0.08, bx + 340, horizonY - winH * 0.4);
          ctx.stroke();
          // Illuminated city bridge deck beads
          for (let l = 0; l < 8; l++) {
            ctx.fillStyle = hexToRgba(ink.accent, 0.38 + audio.vocal * 0.45);
            ctx.fillRect(bx + l * 42, horizonY - 4, 8, 2.5);
          }
        }
      }

      // Layer 3 (balanced+): Passing neighborhood skyline / station lightboxes
      if (layerCount >= 3) {
        const cityShift = (scrollDist * 0.48) % 240;
        const baseY = winY + winH * 0.86 + bounceY * 0.6;
        for (let cx = winX - cityShift; cx < winX + winW + 240; cx += 240) {
          const bh = 72 + ((Math.round(cx + cityShift) * 19) % 68);
          ctx.fillStyle = p.transparentBg ? 'rgba(12, 16, 26, 0.35)' : 'rgba(12, 16, 26, 0.68)';
          ctx.fillRect(cx, baseY - bh, 170, bh + 40);
          // Warm apartment windows
          for (let wy = 14; wy < bh - 12; wy += 18) {
            for (let wx = 14; wx < 150; wx += 24) {
              if ((wx + wy) % 3 === 0) {
                ctx.fillStyle = hexToRgba(ink.accent, 0.28 + audio.chorusEnergy * 0.32);
                ctx.fillRect(cx + wx, baseY - bh + wy, 10, 7);
              }
            }
          }
        }
      }

      // Layer 2 (all tiers): High-speed BPM-locked track guardrail & catenary utility poles
      const poleSpacing = 280;
      const poleShift = (scrollDist * 1.15) % poleSpacing;
      ctx.fillStyle = 'rgba(10, 12, 18, 0.66)';
      ctx.fillRect(winX, winY + winH * 0.88 + bounceY, winW, winH * 0.14);
      for (let px = winX - poleShift; px < winX + winW + poleSpacing; px += poleSpacing) {
        ctx.fillRect(px, winY, 10, winH);
      }

      // Layer 1 (ultra+): Angled glass rain streaks across the window
      if (layerCount >= 5) {
        ctx.strokeStyle = 'rgba(220, 236, 255, 0.18)';
        ctx.lineWidth = 1;
        const dropCount = Math.round(28 * (p.densityScale ?? 1));
        for (let d = 0; d < dropCount; d++) {
          const rx = winX + (((d * 97 + scrollDist * 0.35) % winW) + winW) % winW;
          const ry = winY + (((d * 53 + t * 90) % winH) + winH) % winH;
          ctx.beginPath();
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx - 14, ry + 18);
          ctx.stroke();
        }
      }

      // 2) Three-Habitat Narrative Lyric Relay inside the window view!
      const fsScale = p.fontScale ?? 1;
      const basePx = Math.round(Math.min(68, Math.max(30, width * 0.048)) * fsScale);
      const centerWinX = winX + winW * 0.5;
      const centerWinY = winY + winH * 0.48 + bounceY * 0.5;

      if (narrative.zone === 'station_lightbox') {
        // Habitat 2: Passing subway station illuminated lightbox carrying lyrics
        const slideX = reducedMotion ? 0 : (0.5 - sampled.lineProgress) * winW * 0.24;
        const boxW = Math.min(winW * 0.82, 740 * fsScale);
        const boxH = basePx * 2.15;
        const bx = centerWinX + slideX - boxW * 0.5;
        const by = centerWinY - boxH * 0.5;
        ctx.fillStyle = 'rgba(246, 240, 224, 0.9)';
        ctx.fillRect(bx, by, boxW, boxH);
        ctx.fillStyle = hexToRgba(ink.accent, 0.9);
        ctx.fillRect(bx, by, boxW, 6);
        ctx.font = `800 ${Math.round(basePx * 0.86)}px ${commuterFont}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#18191e';
        ctx.fillText(sampled.activeText, centerWinX + slideX, centerWinY + 3, boxW - 36);
      } else if (narrative.zone === 'bridge_panorama') {
        // Habitat 3: Wide warm-white luminous cinema lyrics soaring above bay bridge lights
        ctx.font = `800 ${Math.round(basePx * 1.15)}px ${commuterFont}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(255, 250, 238, 0.96)';
        ctx.fillText(sampled.activeText, centerWinX, centerWinY - 12, winW * 0.86);
        if (sampled.translation) {
          ctx.font = `500 ${Math.max(15, Math.round(basePx * 0.42))}px ${commuterFont}`;
          ctx.fillStyle = hexToRgba(ink.accent, 0.92);
          ctx.fillText(sampled.translation, centerWinX, centerWinY + basePx * 0.82, winW * 0.78);
        }
      } else {
        // Habitat 1: Translucent glass reflection lyrics glowing progressively word-by-word
        const totalChars = Math.max(1, cachedTokens.length);
        let startX = centerWinX - Math.min(winW * 0.72, totalChars * basePx * 1.35) * 0.5;
        const stepX = Math.min(winW * 0.72, totalChars * basePx * 1.35) / totalChars;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let i = 0; i < cachedTokens.length; i++) {
          const tk = cachedTokens[i];
          const st = tokenStates[i];
          const lit = Boolean(st?.isActive || st?.isSung);
          const alpha = lit ? 0.88 + audio.vocal * 0.12 : 0.25 + (st?.anticipationProgress ?? 0) * 0.16;
          ctx.font = `${tk.tier === 'hero' ? 700 : 400} ${Math.round(basePx * (tk.tier === 'hero' ? 1.05 : 0.82))}px ${commuterFont}`;
          ctx.fillStyle = hexToRgba('#f6f3ea', alpha);
          ctx.fillText(tk.text, startX + stepX * (i + 0.5), centerWinY, stepX * 1.15);
        }
        if (sampled.translation) {
          ctx.font = `400 ${Math.max(14, Math.round(basePx * 0.4))}px ${commuterFont}`;
          ctx.fillStyle = 'rgba(240, 236, 228, 0.62)';
          ctx.fillText(sampled.translation, centerWinX, centerWinY + basePx * 0.9, winW * 0.76);
        }
      }

      // 180ms tunnel-exit cold-white fluorescent flash + horizontal speed streaks
      if (narrative.tunnelFlash > 0.01) {
        ctx.fillStyle = `rgba(225, 240, 255, ${(narrative.tunnelFlash * 0.42).toFixed(3)})`;
        ctx.fillRect(winX, winY, winW, winH);
        ctx.strokeStyle = `rgba(255, 255, 255, ${(narrative.speedBlur * 0.45).toFixed(3)})`;
        ctx.lineWidth = 2;
        for (let s = 0; s < 8; s++) {
          const sy = winY + ((s + 0.5) / 8) * winH;
          ctx.beginPath();
          ctx.moveTo(winX, sy);
          ctx.lineTo(winX + winW, sy);
          ctx.stroke();
        }
      }

      ctx.restore(); // End window clip

      // 3) Foreground Commuter Cabin Frame + Orange-Red Dot-Matrix LED Door Sign
      ctx.save();
      ctx.translate(0, bounceY);
      const cabinColor = p.lightSurface ? 'rgba(22, 24, 30, 0.84)' : 'rgba(12, 14, 20, 0.88)';
      ctx.fillStyle = cabinColor;
      // Top ceiling bulkhead, bottom sill, left & right window pillars
      ctx.fillRect(0, 0, width, winY);
      ctx.fillRect(0, winY + winH, width, height - (winY + winH) + 8);
      ctx.fillRect(0, winY, winX, winH);
      ctx.fillRect(winX + winW, winY, width - (winX + winW), winH);

      // Metallic aluminum window bezel trim
      ctx.strokeStyle = 'rgba(215, 222, 235, 0.24)';
      ctx.lineWidth = 3;
      ctx.strokeRect(winX, winY, winW, winH);

      // Orange-red dot-matrix LED station sign above cabin door
      const ledW = Math.min(width * 0.54, 480);
      const ledH = Math.max(24, winY * 0.42);
      const ledX = (width - ledW) * 0.5;
      const ledY = Math.max(10, (winY - ledH) * 0.52);
      ctx.fillStyle = '#090a0c';
      ctx.fillRect(ledX, ledY, ledW, ledH);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.strokeRect(ledX, ledY, ledW, ledH);

      ctx.save();
      ctx.beginPath();
      ctx.rect(ledX + 6, ledY + 2, ledW - 12, ledH - 4);
      ctx.clip();
      const marqueeText = `▶ NEXT STATION: ${sampled.trackTitle} · ${sampled.trackArtist} · ${narrative.zone === 'bridge_panorama' ? 'BAY BRIDGE' : 'MIDNIGHT LINE'}   `;
      ctx.font = `700 ${Math.max(12, Math.round(ledH * 0.54))}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const tw = Math.max(ledW, ctx.measureText(marqueeText).width);
      const scrollX = reducedMotion ? 0 : -((t * 58) % tw);
      ctx.fillStyle = `rgba(255, 118, 52, ${(0.78 + audio.vocal * 0.22).toFixed(3)})`;
      ctx.fillText(marqueeText, ledX + 10 + scrollX, ledY + ledH * 0.52);
      ctx.fillText(marqueeText, ledX + 10 + scrollX + tw, ledY + ledH * 0.52);
      ctx.restore();

      // 4) Physical Damped Swinging Straphangers (θ'' = -(g/L)sin θ - d·θ' + accel)
      if (layerCount >= 3) {
        const railY = winY + 14;
        ctx.strokeStyle = 'rgba(180, 190, 204, 0.35)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(winX + 20, railY);
        ctx.lineTo(winX + winW - 20, railY);
        ctx.stroke();

        const trainAccel = reducedMotion
          ? 0
          : Math.sin(t * 1.4) * 1.2 + (audio.beatImpulse - 0.3) * 3.8;
        const strapLen = Math.min(82, winH * 0.2);

        for (let i = 0; i < handles.length; i++) {
          handles[i] = stepStraphangerPendulum(handles[i], dt, trainAccel * (0.8 + i * 0.14));
          const anchorX = winX + winW * (0.16 + i * 0.225);
          ctx.save();
          ctx.translate(anchorX, railY);
          ctx.rotate(reducedMotion ? 0 : handles[i].angleRad);
          // Strap cord
          ctx.strokeStyle = 'rgba(30, 34, 42, 0.9)';
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(0, strapLen);
          ctx.stroke();
          // Ring grip silhouette
          ctx.strokeStyle = 'rgba(218, 224, 232, 0.62)';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(0, strapLen + 14, 14, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }

      ctx.restore(); // End cabin frame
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
      data-testid="lyric-layer-midnight-commuter"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
