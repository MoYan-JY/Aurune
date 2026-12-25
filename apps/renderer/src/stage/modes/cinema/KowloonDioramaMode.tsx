// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { createSeededRng } from '../../core/layoutPacker';
import type { StageModeRendererProps } from '../stageModeUtils';
import { clamp01, computeLedGlitchRowShifts, splitClausePair } from './cinemaModeKernels';
import {
  drawSoftLuminousText,
  findClauseCharOffset,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  splitGraphemes,
  syncCanvasSize,
} from './cinemaStageShared';
import { fieldAt, VoiceTracker } from './sceneAtmosphere';

interface SkylineBuilding {
  nx: number;
  nw: number;
  nh: number;
  kind: 'standard' | 'ifc2' | 'boc' | 'central_plaza' | 'the_center' | 'hkcec';
  accent: string;
  windowSeed: number;
}

const VICTORIA_HARBOUR_SKYLINE: readonly SkylineBuilding[] = [
  { nx: 0.01, nw: 0.055, nh: 0.21, kind: 'standard', accent: '#38bdf8', windowSeed: 11 },
  { nx: 0.07, nw: 0.048, nh: 0.27, kind: 'standard', accent: '#f59e0b', windowSeed: 23 },
  { nx: 0.125, nw: 0.052, nh: 0.34, kind: 'the_center', accent: '#ec4899', windowSeed: 37 },
  { nx: 0.184, nw: 0.044, nh: 0.24, kind: 'standard', accent: '#fbbf24', windowSeed: 41 },
  { nx: 0.235, nw: 0.058, nh: 0.44, kind: 'ifc2', accent: '#7dd3fc', windowSeed: 53 },
  { nx: 0.302, nw: 0.054, nh: 0.26, kind: 'standard', accent: '#34d399', windowSeed: 67 },
  { nx: 0.362, nw: 0.052, nh: 0.29, kind: 'standard', accent: '#f97316', windowSeed: 73 },
  { nx: 0.422, nw: 0.064, nh: 0.42, kind: 'boc', accent: '#e0f2fe', windowSeed: 89 },
  { nx: 0.494, nw: 0.052, nh: 0.23, kind: 'standard', accent: '#a855f7', windowSeed: 97 },
  { nx: 0.554, nw: 0.054, nh: 0.37, kind: 'central_plaza', accent: '#f472b6', windowSeed: 109 },
  { nx: 0.618, nw: 0.115, nh: 0.14, kind: 'hkcec', accent: '#67e8f9', windowSeed: 127 },
  { nx: 0.742, nw: 0.052, nh: 0.28, kind: 'standard', accent: '#fbbf24', windowSeed: 139 },
  { nx: 0.802, nw: 0.058, nh: 0.32, kind: 'standard', accent: '#38bdf8', windowSeed: 151 },
  { nx: 0.868, nw: 0.054, nh: 0.24, kind: 'standard', accent: '#fb7185', windowSeed: 163 },
  { nx: 0.928, nw: 0.068, nh: 0.2, kind: 'standard', accent: '#4ade80', windowSeed: 179 },
];

function drawSkylineTower(
  ctx: CanvasRenderingContext2D,
  b: SkylineBuilding,
  w: number,
  h: number,
  horizonY: number,
  timeSec: number,
  audioBass: number,
  chorusEnergy: number,
  /** 0..1 how strongly the letters in front of this tower are sounding; its windows answer */
  lit: number
): void {
  const x = b.nx * w;
  const bw = b.nw * w;
  const bh = b.nh * h;
  const topY = horizonY - bh;

  if (b.kind === 'hkcec') {
    // Iconic Hong Kong Convention & Exhibition Centre sweeping layered gull-wing roofs
    ctx.save();
    for (let layer = 0; layer < 3; layer++) {
      const ly = horizonY - bh * (0.48 + layer * 0.26);
      const span = bw * (1.0 - layer * 0.12);
      const lx = x + (bw - span) * 0.5;
      ctx.fillStyle = layer === 0 ? '#111b2e' : layer === 1 ? '#182942' : '#223a5c';
      ctx.beginPath();
      ctx.moveTo(lx, horizonY);
      ctx.lineTo(lx, ly + bh * 0.22);
      ctx.quadraticCurveTo(lx + span * 0.5, ly - bh * 0.18, lx + span, ly + bh * 0.24);
      ctx.lineTo(lx + span, horizonY);
      ctx.closePath();
      ctx.fill();

      // Glowing turquoise-white edge along the arched wing roof
      ctx.strokeStyle = `rgba(125, 234, 255, ${(0.48 + chorusEnergy * 0.35).toFixed(3)})`;
      ctx.lineWidth = layer === 2 ? 2.2 : 1.4;
      ctx.beginPath();
      ctx.moveTo(lx, ly + bh * 0.22);
      ctx.quadraticCurveTo(lx + span * 0.5, ly - bh * 0.18, lx + span, ly + bh * 0.24);
      ctx.stroke();
    }
    // Warm glass atrium bands below the wings
    ctx.fillStyle = 'rgba(255, 212, 138, 0.36)';
    ctx.fillRect(x + bw * 0.08, horizonY - bh * 0.24, bw * 0.84, bh * 0.14);
    ctx.restore();
    return;
  }

  if (b.kind === 'boc') {
    // Bank of China Tower (中银大厦): unmistakable geometric prism & glowing white-blue X-trusses
    ctx.save();
    const grad = ctx.createLinearGradient(x, topY, x + bw, horizonY);
    grad.addColorStop(0, '#0e192c');
    grad.addColorStop(0.5, '#162740');
    grad.addColorStop(1, '#0b1322');
    ctx.fillStyle = grad;

    // Stepped crystalline silhouette
    ctx.beginPath();
    ctx.moveTo(x, horizonY);
    ctx.lineTo(x, topY + bh * 0.26);
    ctx.lineTo(x + bw * 0.5, topY);
    ctx.lineTo(x + bw, topY + bh * 0.16);
    ctx.lineTo(x + bw, horizonY);
    ctx.closePath();
    ctx.fill();

    // Dual rooftop antennas
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x + bw * 0.42, topY + bh * 0.04);
    ctx.lineTo(x + bw * 0.42, topY - bh * 0.14);
    ctx.moveTo(x + bw * 0.58, topY + bh * 0.04);
    ctx.lineTo(x + bw * 0.58, topY - bh * 0.12);
    ctx.stroke();

    // Signature illuminated geometric diagonal cross-bracing
    const pulse = 0.68 + 0.32 * Math.sin(timeSec * 1.4 + audioBass * 2.5);
    ctx.strokeStyle = `rgba(224, 244, 255, ${(pulse * (0.78 + chorusEnergy * 0.2)).toFixed(3)})`;
    ctx.lineWidth = 1.8;
    const tiers = 4;
    const tierH = (bh * 0.84) / tiers;
    for (let t = 0; t < tiers; t++) {
      const y0 = horizonY - t * tierH;
      const y1 = y0 - tierH;
      const leftX = x + (t === 3 ? bw * 0.18 : 0);
      const rightX = x + bw - (t === 3 ? bw * 0.12 : 0);
      ctx.beginPath();
      ctx.moveTo(leftX, y0);
      ctx.lineTo(rightX, y1);
      ctx.moveTo(rightX, y0);
      ctx.lineTo(leftX, y1);
      ctx.moveTo(leftX, y1);
      ctx.lineTo(rightX, y1);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (b.kind === 'ifc2') {
    // Two IFC (国际金融中心二期): tall tapered obelisk with vertical illuminated fins & crown prongs
    ctx.save();
    const grad = ctx.createLinearGradient(x, topY, x, horizonY);
    grad.addColorStop(0, '#182b47');
    grad.addColorStop(1, '#0b1424');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(x + bw * 0.06, horizonY);
    ctx.lineTo(x + bw * 0.14, topY + bh * 0.08);
    ctx.lineTo(x + bw * 0.24, topY);
    ctx.lineTo(x + bw * 0.76, topY);
    ctx.lineTo(x + bw * 0.86, topY + bh * 0.08);
    ctx.lineTo(x + bw * 0.94, horizonY);
    ctx.closePath();
    ctx.fill();

    // Vertical luminous facade ribs + glowing crown accents
    ctx.strokeStyle = `rgba(147, 217, 255, ${(0.55 + audioBass * 0.3).toFixed(3)})`;
    ctx.lineWidth = 1.4;
    for (let i = 1; i <= 4; i++) {
      const rx = x + bw * (0.2 + i * 0.12);
      ctx.beginPath();
      ctx.moveTo(rx, topY + bh * 0.03);
      ctx.lineTo(rx, horizonY - 4);
      ctx.stroke();
    }
    // Crown light bar
    ctx.fillStyle = `rgba(210, 240, 255, ${(0.75 + chorusEnergy * 0.25).toFixed(3)})`;
    ctx.fillRect(x + bw * 0.24, topY + bh * 0.02, bw * 0.52, 3);
    ctx.restore();
    return;
  }

  if (b.kind === 'central_plaza') {
    // Central Plaza (中环广场): triangular spire + glowing neon time-bar crown
    ctx.save();
    ctx.fillStyle = '#121c31';
    ctx.fillRect(x + bw * 0.08, topY + bh * 0.16, bw * 0.84, bh * 0.84);
    ctx.beginPath();
    ctx.moveTo(x + bw * 0.16, topY + bh * 0.16);
    ctx.lineTo(x + bw * 0.5, topY);
    ctx.lineTo(x + bw * 0.84, topY + bh * 0.16);
    ctx.closePath();
    ctx.fill();
    // Spire needle
    ctx.strokeStyle = '#f472b6';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + bw * 0.5, topY);
    ctx.lineTo(x + bw * 0.5, topY - bh * 0.16);
    ctx.stroke();
    // Horizontal magenta-gold neon tiers
    ctx.fillStyle = 'rgba(244, 114, 182, 0.72)';
    for (let band = 0; band < 4; band++) {
      ctx.fillRect(x + bw * 0.22, topY + bh * (0.12 + band * 0.05), bw * 0.56, 2.2);
    }
    ctx.restore();
  } else {
    // Standard or The Center skyscraper with crisp illuminated window matrix
    ctx.save();
    ctx.fillStyle = b.kind === 'the_center' ? '#13182e' : '#0f1728';
    ctx.fillRect(x, topY, bw, bh);
    if (b.kind === 'the_center') {
      // Iconic color-cycling horizontal neon crown
      const hue = Math.round((timeSec * 8) % 360);
      ctx.strokeStyle = `hsla(${hue}, 92%, 68%, 0.86)`;
      ctx.lineWidth = 2.2;
      for (let tier = 0; tier < 3; tier++) {
        ctx.strokeRect(x + bw * (0.08 + tier * 0.06), topY + tier * 10, bw * (0.84 - tier * 0.12), 6);
      }
      ctx.beginPath();
      ctx.moveTo(x + bw * 0.5, topY);
      ctx.lineTo(x + bw * 0.5, topY - bh * 0.16);
      ctx.stroke();
    } else {
      // Rooftop neon edge strip
      ctx.fillStyle = b.accent;
      ctx.globalAlpha = 0.65 + chorusEnergy * 0.25;
      ctx.fillRect(x + 2, topY, bw - 4, 2.4);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  // Warm & cool office window lights (deterministic seeded grid)
  const rng = createSeededRng(b.windowSeed * 19 + 7);
  const cols = Math.max(3, Math.floor(bw / 10));
  const rows = Math.max(5, Math.floor(bh / 14));
  const cellW = (bw - 8) / cols;
  const cellH = (bh - 18) / rows;
  ctx.save();
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const litRoll = rng();
      if (litRoll < 0.58) continue;
      const shimmer = 0.45 + 0.55 * Math.sin(timeSec * 0.4 + (r * 7 + c * 13) * 0.6);
      ctx.fillStyle = litRoll > 0.84 ? b.accent : litRoll > 0.72 ? '#fde68a' : '#bae6fd';
      ctx.globalAlpha = (0.16 + shimmer * 0.2 + lit * 0.6);
      ctx.fillRect(
        x + 4 + c * cellW + 1,
        topY + 14 + r * cellH + 1,
        Math.max(2, cellW - 3),
        Math.max(2, cellH - 5)
      );
    }
  }
  ctx.restore();
}

/**
 * Cinema Stage Mode 05: `kowloon_diorama` (维港夜影 — Hong Kong Victoria Harbour Night Panorama)
 * Iconic Victoria Harbour skyline (IFC2, Bank of China Tower, Central Plaza, HKCEC gull-wing roof,
 * The Center), Victoria Peak misty silhouette, Symphony of Lights beams, shimmering harbour water
 * reflections, gliding Star Ferry with golden cabin lights, and panoramic harbour LED lyrics
 * synchronized character-by-character to real vocal onset timing.
 */
export const KowloonDioramaMode: React.FC<StageModeRendererProps> = (props) => {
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
    let lastTrackId = '';
    let lastLineIdx = -999;
    let lineSwitchSec = -10;
    let rafId = 0;
    const tracker = new VoiceTracker();

    const starRng = createSeededRng(2026852);
    const stars = Array.from({ length: 54 }, () => ({
      nx: starRng(),
      ny: starRng() * 0.42,
      r: 0.7 + starRng() * 1.4,
      phase: starRng() * Math.PI * 2,
    }));
    const rainDrops = Array.from({ length: 28 }, () => ({
      nx: starRng(),
      ny: starRng(),
      speed: 0.65 + starRng() * 0.55,
      len: 12 + starRng() * 16,
    }));

    const renderFrame = (nowMs: number, overrideTimeSec?: number) => {
      const p = propsRef.current;
      if (!p.active) return;
      if (shouldSkipCinemaFrame(p.surface, p.qualityTier, nowMs, lastPaintedRef, true)) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }
      const { w, h, dpr } = syncCanvasSize(canvas, p.qualityTier, p.surface);
      const frame = resolveCinemaFrameTime(
        p.surface,
        p.clock,
        nowMs,
        lastNowRef,
        simElapsedRef,
        p.tuning.speed
      );
      const timeSec = overrideTimeSec ?? frame.timeSec;
      const dtSec = frame.dtSec;
      const audio = sampleCinemaAudio(audioFilter, timeSec, dtSec, p.chorusActive, p.tuning.intensity, p.surface);
      const lyricState = sampleStageModeLyrics(p, timeSec);

      const lineIdx = Math.max(0, lyricState.activeIdx);
      if (lyricState.trackId !== lastTrackId) {
        lastTrackId = lyricState.trackId;
        lastLineIdx = -999;
        lineSwitchSec = -10;
      }
      if (lineIdx !== lastLineIdx) {
        lastLineIdx = lineIdx;
        lineSwitchSec = timeSec;
      }

      const horizonY = h * 0.62;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const voices = tracker.listen(ctx, {
        w,
        h,
        effectiveMs: lyricState.effectiveMs,
        lineIndex: lyricState.activeIdx,
        states: p.showLyrics ? lyricState.charStates : [],
      });

      // 1. Deep Victoria Harbour Night Sky + Distant Stars
      if (!p.transparentBg) {
        const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
        skyGrad.addColorStop(0, '#050914');
        skyGrad.addColorStop(0.55, '#0c1932');
        skyGrad.addColorStop(0.86, '#182b4a');
        skyGrad.addColorStop(1, '#263859');
        ctx.fillStyle = skyGrad;
        ctx.fillRect(0, 0, w, horizonY + 2);

        // Subtle harbor twilight glow behind Central skyline
        const cityGlow = ctx.createRadialGradient(w * 0.44, horizonY, 10, w * 0.44, horizonY, w * 0.58);
        cityGlow.addColorStop(0, 'rgba(56, 189, 248, 0.22)');
        cityGlow.addColorStop(0.45, 'rgba(245, 158, 11, 0.11)');
        cityGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = cityGlow;
        ctx.fillRect(0, 0, w, horizonY + 2);

        // Crisp high-altitude stars
        ctx.fillStyle = '#e2f1ff';
        for (const st of stars) {
          ctx.globalAlpha = 0.22 + 0.52 * (0.5 + 0.5 * Math.sin(timeSec * 1.6 + st.phase));
          ctx.beginPath();
          ctx.arc(st.nx * w, st.ny * h, st.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      // 2. Victoria Peak (太平山) Misty Mountain Silhouette + Hillside Lights
      ctx.save();
      ctx.fillStyle = p.transparentBg ? 'rgba(8, 15, 28, 0.52)' : '#091224';
      ctx.beginPath();
      ctx.moveTo(0, horizonY);
      ctx.lineTo(0, horizonY - h * 0.16);
      ctx.quadraticCurveTo(w * 0.18, horizonY - h * 0.34, w * 0.34, horizonY - h * 0.29);
      ctx.quadraticCurveTo(w * 0.56, horizonY - h * 0.22, w * 0.78, horizonY - h * 0.27);
      ctx.quadraticCurveTo(w * 0.92, horizonY - h * 0.21, w, horizonY - h * 0.14);
      ctx.lineTo(w, horizonY);
      ctx.closePath();
      ctx.fill();

      // Peak Tower subtle golden crescent light on Victoria Peak ridge
      const peakX = w * 0.28;
      const peakY = horizonY - h * 0.285;
      ctx.fillStyle = 'rgba(254, 215, 136, 0.72)';
      ctx.fillRect(peakX - 10, peakY, 20, 4);
      ctx.fillRect(peakX - 6, peakY + 4, 12, 3);
      ctx.restore();

      // 3. Symphony of Lights ("幻彩咏香江") Sweeping Skyline Beams
      if (p.motion > 0.12) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        const beamOrigins = [
          { nx: 0.264, color: 'rgba(56, 189, 248, 0.07)', phase: 0.2 },
          { nx: 0.454, color: 'rgba(167, 243, 208, 0.06)', phase: 1.5 },
        ];
        const beamBoost = 0.75 + audio.mid * 0.55 + audio.chorusEnergy * 0.45;
        for (const bm of beamOrigins) {
          const bx = bm.nx * w;
          const by = horizonY - h * 0.26;
          const sweepAngle = -Math.PI * 0.5 + Math.sin(timeSec * 0.15 + bm.phase) * 0.48;
          const len = h * 0.62;
          const ex = bx + Math.cos(sweepAngle) * len;
          const ey = by + Math.sin(sweepAngle) * len;
          const beamGrad = ctx.createLinearGradient(bx, by, ex, ey);
          beamGrad.addColorStop(0, bm.color);
          beamGrad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = beamGrad;
          ctx.globalAlpha = clamp01(beamBoost);
          ctx.beginPath();
          ctx.moveTo(bx - 4, by);
          ctx.lineTo(ex - 42, ey);
          ctx.lineTo(ex + 42, ey);
          ctx.lineTo(bx + 4, by);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }

      // 4. Iconic Hong Kong Island Skyline (Two IFC, Bank of China, Central Plaza, HKCEC, The Center)
      for (const b of VICTORIA_HARBOUR_SKYLINE) {
        drawSkylineTower(ctx, b, w, h, horizonY, timeSec, audio.bass, audio.chorusEnergy, fieldAt(voices, (b.nx + b.nw * 0.5) * w, w * 0.08));
      }

      // The place name, small and quiet at the waterline
      ctx.save();
      ctx.font = `600 ${Math.max(10, Math.round(h * 0.013))}px ${lyricState.fontCss}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = 'rgba(125, 211, 252, 0.4)';
      ctx.fillText('VICTORIA HARBOUR · 香江夜色', w * 0.03, horizonY - 6);
      ctx.restore();

      // 5. Victoria Harbour Shimmering Water Surface & Skyline Light Reflections
      if (!p.transparentBg) {
        const waterGrad = ctx.createLinearGradient(0, horizonY, 0, h);
        waterGrad.addColorStop(0, '#0c1c36');
        waterGrad.addColorStop(0.35, '#071327');
        waterGrad.addColorStop(1, '#030812');
        ctx.fillStyle = waterGrad;
        ctx.fillRect(0, horizonY, w, h - horizonY);
      }

      // Waterfront seawall bright rim
      ctx.fillStyle = 'rgba(186, 230, 253, 0.34)';
      ctx.fillRect(0, horizonY, w, 2);

      // Animated water reflection columns under every skyscraper
      const rippleRows = p.qualityTier === 'eco' ? 12 : p.qualityTier === 'balanced' ? 18 : 24;
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      for (const b of VICTORIA_HARBOUR_SKYLINE) {
        const bx = b.nx * w;
        const bw = b.nw * w;
        const lit = fieldAt(voices, bx + bw * 0.5, w * 0.08);
        const reflectH = Math.min(h - horizonY - 12, b.nh * h * 0.72);
        for (let r = 0; r < rippleRows; r++) {
          const t = r / rippleRows;
          const ry = horizonY + 5 + t * reflectH;
          const waveX = Math.sin(timeSec * 0.9 + r * 0.9 + b.windowSeed) * (4 + t * 14);
          const barW = bw * (0.55 + 0.45 * Math.sin(timeSec * 0.7 + r * 1.3 + b.windowSeed));
          ctx.fillStyle = b.accent;
          ctx.globalAlpha = (1 - t) * (0.12 + audio.mid * 0.06 + lit * 0.4);
          ctx.fillRect(bx + (bw - barW) * 0.5 + waveX, ry, barW, Math.max(1.5, 2.6 * (1 - t * 0.4)));
        }
      }
      ctx.restore();

      // 6. Gliding Star Ferry (天星小轮) Across Victoria Harbour
      const ferryProg = (timeSec * 0.028 + 0.18) % 1.24 - 0.12;
      const fx = ferryProg * w;
      const fy = horizonY + (h - horizonY) * 0.38 + Math.sin(timeSec * 2.2) * 1.5;
      ctx.save();
      // Glowing water wake behind ferry
      const wakeGrad = ctx.createLinearGradient(fx - 135, fy + 8, fx, fy + 8);
      wakeGrad.addColorStop(0, 'rgba(125, 211, 252, 0)');
      wakeGrad.addColorStop(1, 'rgba(186, 230, 253, 0.34)');
      ctx.strokeStyle = wakeGrad;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(fx - 130, fy + 10);
      ctx.lineTo(fx - 16, fy + 7);
      ctx.moveTo(fx - 110, fy + 5);
      ctx.lineTo(fx - 18, fy + 6);
      ctx.stroke();

      // Iconic green lower hull & cream upper deck
      ctx.fillStyle = '#14532d';
      ctx.beginPath();
      ctx.moveTo(fx - 26, fy + 2);
      ctx.lineTo(fx + 28, fy + 2);
      ctx.lineTo(fx + 22, fy + 9);
      ctx.lineTo(fx - 22, fy + 9);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#f1f5f9';
      ctx.fillRect(fx - 20, fy - 7, 40, 9);
      // Warm amber glowing cabin portholes
      ctx.fillStyle = '#fde047';
      for (let wIdx = 0; wIdx < 6; wIdx++) {
        ctx.fillRect(fx - 17 + wIdx * 6, fy - 4, 4, 4);
      }
      // Roof mast & green starboard light
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(fx - 3, fy - 12, 6, 5);
      ctx.fillStyle = '#4ade80';
      ctx.beginPath();
      ctx.arc(fx + 23, fy - 1, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 7. Panoramic Harbour Skyline Neon Lyric Display (Real Vocal-Onset Char Sync)
      if (p.showLyrics && lyricState.activeText.trim()) {
        const [row1, row2] = splitClausePair(lyricState.activeText);
        const charStates = lyricState.charStates;
        const chars1 = splitGraphemes(row1);
        const chars2 = splitGraphemes(row2);
        const row1StartIdx = findClauseCharOffset(charStates, chars1, 0);
        const row2StartIdx = row2 ? findClauseCharOffset(charStates, chars2, row1StartIdx + chars1.length) : 0;
        const glitchMs = (timeSec - lineSwitchSec) * 1000;
        const shifts = p.motion > 0.2 ? computeLedGlitchRowShifts(glitchMs, 6, lineIdx * 47) : [0, 0, 0, 0, 0, 0];

        const centerY = h * 0.23;
        const maxWidth = w * 0.78;
        const longestRow = Math.max(chars1.length, chars2.length, 4);
        const fontSize = Math.round(
          Math.min(
            Math.min(w, h) * 0.088 * p.tuning.fontScale,
            (maxWidth / longestRow) * 0.92
          )
        );

        // Subtle translucent obsidian harbour HUD glass ribbon behind lyrics for razor-sharp contrast
        const panelH = row2 ? fontSize * 2.55 : fontSize * 1.55;
        const panelW = Math.min(w * 0.84, longestRow * fontSize * 1.12 + 64);
        ctx.save();
        const glassGrad = ctx.createLinearGradient(w * 0.5 - panelW * 0.5, centerY, w * 0.5 + panelW * 0.5, centerY);
        glassGrad.addColorStop(0, 'rgba(6, 14, 28, 0.06)');
        glassGrad.addColorStop(0.14, 'rgba(6, 14, 28, 0.34)');
        glassGrad.addColorStop(0.86, 'rgba(6, 14, 28, 0.34)');
        glassGrad.addColorStop(1, 'rgba(6, 14, 28, 0.06)');
        ctx.fillStyle = glassGrad;
        ctx.fillRect(w * 0.5 - panelW * 0.5, centerY - panelH * 0.5, panelW, panelH);

        // Thin luminous neon top & bottom horizon hairlines
        ctx.fillStyle = 'rgba(125, 211, 252, 0.45)';
        ctx.fillRect(w * 0.5 - panelW * 0.36, centerY - panelH * 0.5, panelW * 0.72, 1.5);
        ctx.fillStyle = 'rgba(251, 191, 36, 0.42)';
        ctx.fillRect(w * 0.5 - panelW * 0.36, centerY + panelH * 0.5 - 1.5, panelW * 0.72, 1.5);

        const drawHarbourRow = (chars: string[], y: number, offset: number) => {
          if (chars.length === 0) return;
          ctx.font = `800 ${fontSize}px ${lyricState.fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const step = fontSize * 1.08;
          const startX = w * 0.5 - ((chars.length - 1) * step) * 0.5;
          for (let c = 0; c < chars.length; c++) {
            const globalIdx = offset + c;
            const cs = charStates[globalIdx];
            const charProg = cs ? cs.progress01 : 0;
            const isActiveChar = Boolean(cs?.isActive);
            const isSungOrActive = Boolean(cs && (cs.isSung || cs.progress01 > 0.04));
            const shift = shifts[c % shifts.length] * 0.12;
            const cx = startX + c * step + shift;
            const lift = isActiveChar ? -4 * (0.4 + 0.6 * Math.sin(charProg * Math.PI)) : 0;
            const scale = isActiveChar ? 1.09 : 1;

            ctx.save();
            tracker.mark(ctx, globalIdx, cx, y, fontSize);
            ctx.translate(cx, y + lift);
            ctx.scale(scale, scale);
            if (isSungOrActive) {
              const coreColor = isActiveChar ? '#fff9e6' : '#ffd27d';
              const glowColor = isActiveChar ? 'rgba(56, 189, 248, 0.85)' : 'rgba(245, 158, 11, 0.52)';
              drawSoftLuminousText(ctx, chars[c], 0, 0, {
                color: coreColor,
                glowColor,
                glowStrength: (isActiveChar ? 0.8 : 0.4) * p.tuning.glow,
                alpha: 0.72 + 0.28 * charProg,
              });
            } else {
              ctx.fillStyle = 'rgba(203, 218, 238, 0.6)';
              ctx.fillText(chars[c], 0, 0);
            }
            ctx.restore();
          }
        };

        if (row2) {
          drawHarbourRow(chars1, centerY - fontSize * 0.62, row1StartIdx);
          drawHarbourRow(chars2, centerY + fontSize * 0.62, row2StartIdx);
        } else {
          drawHarbourRow(chars1, centerY, row1StartIdx);
        }
        ctx.restore();

        // Warm reflected lyric shimmer shimmering onto the harbour water below!
        const refGrad = ctx.createRadialGradient(
          w * 0.5,
          horizonY + (h - horizonY) * 0.25,
          8,
          w * 0.5,
          horizonY + (h - horizonY) * 0.25,
          panelW * 0.48
        );
        refGrad.addColorStop(0, 'rgba(251, 191, 36, 0.16)');
        refGrad.addColorStop(0.6, 'rgba(56, 189, 248, 0.08)');
        refGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = refGrad;
        ctx.fillRect(0, horizonY, w, (h - horizonY) * 0.6);
      }

      // Next-line misty harbour whisper cleanly above bottom controls
      if (p.showLyrics && lyricState.nextText) {
        ctx.save();
        ctx.font = `500 ${Math.max(14, Math.round(Math.min(w, h) * 0.022))}px ${lyricState.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(224, 240, 255, 0.56)';
        ctx.fillText(lyricState.nextText, w * 0.5, h * (w < h * 0.92 ? 0.62 : 0.8), w * 0.86);
        ctx.restore();
      }

      // 8. Delicate Slanted Harbour Drizzle (Subtle Atmospheric Depth)
      if (p.motion > 0.15) {
        const dropCount = p.qualityTier === 'eco' ? 12 : p.qualityTier === 'balanced' ? 20 : 28;
        ctx.save();
        ctx.strokeStyle = 'rgba(205, 228, 255, 0.2)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 0; i < dropCount; i++) {
          const r = rainDrops[i];
          const rx = ((r.nx - timeSec * r.speed * 0.1 + 10) % 1) * w;
          const ry = ((r.ny + timeSec * r.speed * 0.85) % 1) * h;
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx - r.len * 0.14, ry + r.len);
        }
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
      if (p.surface !== 'video_export' && overrideTimeSec === undefined) {
        rafId = requestAnimationFrame((ts) => renderFrame(ts));
      }
    };

    const onExportFrame = (ev: Event) => {
      const detail = (ev as CustomEvent<{ clockMs?: number }>).detail;
      if (detail && typeof detail.clockMs === 'number') {
        renderFrame(detail.clockMs, detail.clockMs / 1000);
      }
    };
    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);

    rafId = requestAnimationFrame((ts) => renderFrame(ts));
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
    };
  }, [props.active, props.surface, props.clock]);

  return <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />;
};
