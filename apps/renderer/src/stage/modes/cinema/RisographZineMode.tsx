// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { createSeededRng, hashLayoutSeed } from '../../core/layoutPacker';
import type { StageModeRendererProps } from '../stageModeUtils';
import {
  computeLineBoilOffset,
  evaluateMetaballField,
  splitClausePair,
  type MetaballNode,
} from './cinemaModeKernels';
import {
  findClauseCharOffset,
  getCachedStageCover,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  splitGraphemes,
  syncCanvasSize,
} from './cinemaStageShared';
import { VoiceTracker } from './sceneAtmosphere';

/**
 * Cinema Stage Mode 07: `risograph_zine` (隐喻版画)
 * Avant-garde monochrome Risograph & experimental animation stage:
 * woven linen fabric + 45° halftone substrate, organic viscous SDF metaballs revealing
 * posterized monochrome album cover silhouette inside, 10fps boiling lines,
 * Cherenkov/Feynman physics hand-drawn sketches, timecode bracket, hard-cut zoom,
 * and beat-synced black/white polarity inversion.
 */
export const RisographZineMode: React.FC<StageModeRendererProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    if (!props.active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Pre-build woven linen + halftone tile
    const linenTile = document.createElement('canvas');
    linenTile.width = 24;
    linenTile.height = 24;
    const lCtx = linenTile.getContext('2d');
    if (lCtx) {
      lCtx.strokeStyle = 'rgba(0, 0, 0, 0.08)';
      lCtx.lineWidth = 1;
      for (let i = 0; i < 24; i += 4) {
        lCtx.beginPath();
        lCtx.moveTo(i, 0);
        lCtx.lineTo(i, 24);
        lCtx.moveTo(0, i);
        lCtx.lineTo(24, i);
        lCtx.stroke();
      }
      lCtx.fillStyle = 'rgba(0, 0, 0, 0.11)';
      for (let y = 2; y < 24; y += 6) {
        for (let x = 2; x < 24; x += 6) {
          lCtx.beginPath();
          lCtx.arc(x + ((y / 6) % 2) * 3, y, 1.1, 0, Math.PI * 2);
          lCtx.fill();
        }
      }
    }
    const linenPattern = ctx.createPattern(linenTile, 'repeat');

    const audioFilter = new AudioEnvelopeFilter();
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let rafId = 0;
    const tracker = new VoiceTracker();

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

      const lineIdx = Math.max(0, lyricState.activeIdx);
      const invert = p.transparentBg ? true : (p.motion > 0.2 ? (lineIdx % 2 === 1) : false);
      const bgCol = invert ? '#121316' : '#d8d7d3';
      const inkCol = p.transparentBg ? '#f7f6f2' : invert ? '#ecebe7' : '#141518';
      const draftCol = p.transparentBg
        ? 'rgba(247, 246, 242, 0.42)'
        : invert
          ? 'rgba(236, 235, 231, 0.28)'
          : 'rgba(20, 21, 24, 0.28)';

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

      // 1. Risograph Paper / Darkroom Negative Base + Woven Linen Halftone Texture
      if (!p.transparentBg) {
        ctx.fillStyle = bgCol;
        ctx.fillRect(0, 0, w, h);

        // Organic tonal print band across lower half
        ctx.fillStyle = invert ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.07)';
        ctx.beginPath();
        ctx.moveTo(0, h * 0.62);
        ctx.quadraticCurveTo(w * 0.5, h * (0.56 + Math.sin(timeSec * 0.4) * 0.04), w, h * 0.65);
        ctx.lineTo(w, h);
        ctx.lineTo(0, h);
        ctx.closePath();
        ctx.fill();

        if (linenPattern) {
          ctx.save();
          ctx.globalAlpha = invert ? 0.22 : 0.72;
          ctx.fillStyle = linenPattern;
          ctx.fillRect(0, 0, w, h);
          ctx.restore();
        }
      }

      // 2. Viscous 2D SDF Metaballs (Clipped Window Revealing Posterized Monochrome Cover Silhouette!)
      const nodes: MetaballNode[] = [
        {
          x: w * (0.56 + Math.sin(timeSec * 0.65) * 0.08),
          y: h * (0.52 + Math.cos(timeSec * 0.52) * 0.07),
          r: Math.min(w, h) * (0.16 + audio.bass * 0.03),
        },
        {
          x: w * (0.38 + Math.cos(timeSec * 0.58) * 0.09),
          y: h * (0.76 + Math.sin(timeSec * 0.7) * 0.05),
          r: Math.min(w, h) * (0.13 + audio.beatImpulse * 0.025),
        },
        {
          x: w * (0.48 + Math.sin(timeSec * 0.9 + 1.4) * 0.06),
          y: h * (0.64 + Math.cos(timeSec * 0.8 + 0.8) * 0.06),
          r: Math.min(w, h) * 0.1,
        },
      ];

      ctx.save();
      ctx.beginPath();
      // Approximate viscous metaball union contour cleanly via sampled bridge + lobes
      for (const n of nodes) {
        ctx.moveTo(n.x + n.r, n.y);
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      }
      // Check saddle bridge between ball 0 and ball 1 using our pure kernel
      const midX = (nodes[0].x + nodes[1].x) * 0.5;
      const midY = (nodes[0].y + nodes[1].y) * 0.5;
      if (evaluateMetaballField(midX, midY, nodes) > 0.72) {
        const br = Math.min(w, h) * 0.095;
        ctx.moveTo(midX + br, midY);
        ctx.arc(midX, midY, br, 0, Math.PI * 2);
      }
      ctx.fillStyle = invert ? 'rgba(230, 230, 226, 0.24)' : 'rgba(54, 56, 62, 0.3)';
      ctx.fill();

      // Reveal monochrome posterized cover art inside the metaballs
      const coverImg = getCachedStageCover(p.coverImageUrl);
      if (coverImg && coverImg.complete && coverImg.naturalWidth > 0) {
        ctx.save();
        ctx.clip();
        ctx.globalAlpha = invert ? 0.16 : 0.18;
        ctx.filter = 'grayscale(100%) contrast(175%)';
        const scale = Math.max(w / coverImg.naturalWidth, h / coverImg.naturalHeight);
        const dw = coverImg.naturalWidth * scale;
        const dh = coverImg.naturalHeight * scale;
        ctx.drawImage(coverImg, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
        ctx.filter = 'none';
        ctx.restore();
      }
      ctx.restore();

      // 3. 10fps Boiling Hand-Drawn Physics Manuscript Ornaments (Cherenkov Cones + Focus Circle + Bracket)
      const boilAmp = p.motion > 0.2 ? 0.9 : 0;
      const circleBoil = computeLineBoilOffset(timeSec, 901, boilAmp, 10);
      ctx.save();
      ctx.strokeStyle = inkCol;

      // Giant rough hand-drawn focus circle
      ctx.lineWidth = Math.max(1.5, Math.min(w, h) * 0.003);
      const fcX = w * 0.62 + circleBoil.dx;
      const fcY = h * 0.46 + circleBoil.dy;
      const fcR = Math.min(w, h) * (0.37 + audio.beatImpulse * 0.015);
      ctx.beginPath();
      const segs = 44;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const jitter = computeLineBoilOffset(timeSec, 1100 + i, boilAmp * 1.15, 10);
        const px = fcX + Math.cos(a) * fcR + jitter.dx;
        const py = fcY + Math.sin(a) * fcR + jitter.dy;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();

      // Left Archive Bracket + Line Index / Timecode Stamp (`30 / 02:53`)
      const brX = w * 0.19;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(brX + 16, h * 0.08);
      ctx.lineTo(brX, h * 0.08);
      ctx.lineTo(brX, h * 0.92);
      ctx.lineTo(brX + 16, h * 0.92);
      ctx.stroke();

      const mm = Math.floor(Math.max(0, lyricState.effectiveMs) / 60000);
      const ss = Math.floor((Math.max(0, lyricState.effectiveMs) % 60000) / 1000);
      const stamp = `${String(lineIdx + 1).padStart(2, '0')} / ${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
      ctx.save();
      ctx.translate(brX - 14, h * 0.16);
      ctx.rotate(-Math.PI * 0.5);
      ctx.font = '700 13px monospace';
      ctx.fillStyle = inkCol;
      ctx.fillText(stamp, 0, 0);
      ctx.restore();

      // Each pressed letter lets a drop or two of ink fall below it, and the paper soaks it up
      ctx.fillStyle = inkCol;
      for (const v of voices) {
        const dropRng = createSeededRng(hashLayoutSeed(v.index, 'dots'));
        const soak = Math.min(1, v.age / 0.5);
        for (let d = 0; d < 2; d++) {
          const r = v.size * (0.04 + dropRng() * 0.07) * soak * (1 + v.age * 0.12);
          ctx.globalAlpha = v.force * 0.75;
          ctx.beginPath();
          ctx.arc(v.x + (dropRng() - 0.5) * v.size * 0.9, v.y + v.size * (0.72 + dropRng() * 0.5 * soak), r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      ctx.restore();

      // 4. True Vocal-Order Per-Character Ink Press Typography locked 1:1 to CanonicalCharTimeline `charStates`
      if (p.showLyrics && lyricState.activeText.trim()) {
        const [clause1, clause2] = splitClausePair(lyricState.activeText);
        const charStates = lyricState.charStates;
        const chars1 = splitGraphemes(clause1);
        const chars2 = splitGraphemes(clause2);
        const row1StartIdx = findClauseCharOffset(charStates, chars1, 0);
        const row2StartIdx = clause2
          ? findClauseCharOffset(charStates, chars2, row1StartIdx + chars1.length)
          : 0;
        const textBoil = computeLineBoilOffset(timeSec, 4400 + lineIdx, boilAmp, 10);

        const isPortrait = w < h * 0.92;
        const longest = Math.max(chars1.length, chars2.length, 4);
        const availW = w * (isPortrait ? 0.82 : 0.62);
        const sz = Math.max(
          14,
          Math.round(Math.min(Math.min(w, h) * (isPortrait ? 0.088 : 0.108) * p.tuning.fontScale, (availW / longest) * 0.92))
        );
        const accentInk = invert ? '#f43f5e' : '#c81e3a';
        const baseX = isPortrait ? (w - longest * sz * 1.04) * 0.5 : w * 0.23;

        const drawRisoClause = (chars: string[], y: number, charOffset: number, boilSign: number) => {
          if (chars.length === 0) return;
          ctx.font = `800 ${sz}px ${lyricState.fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const step = sz * 1.04;

          for (let c = 0; c < chars.length; c++) {
            const globalIdx = charOffset + c;
            const cs = charStates[globalIdx];
            const isCurrentChar = Boolean(cs?.isActive);
            const isSung = Boolean(cs && (cs.isSung || cs.progress01 >= 0.04));
            const cx = baseX + (c + 0.5) * step + textBoil.dx * boilSign;
            const cy = y + textBoil.dy * boilSign;
            const popScale = isCurrentChar ? 1.05 : 1;
            tracker.mark(ctx, globalIdx, cx, cy, sz);

            ctx.save();
            ctx.translate(cx, cy);
            ctx.scale(popScale, popScale);
            if (isCurrentChar) {
              // Risograph 2-color overprint registration offset echo on the exact currently sung glyph!
              ctx.fillStyle = accentInk;
              ctx.globalAlpha = 0.52;
              ctx.fillText(chars[c], 3.2, 2.4);
              ctx.globalAlpha = 1;
              ctx.fillStyle = inkCol;
              ctx.fillText(chars[c], 0, 0);
              // Hand-drawn kinetic emphasis underline beneath current syllable
              ctx.strokeStyle = accentInk;
              ctx.lineWidth = Math.max(2.5, sz * 0.048);
              ctx.beginPath();
              ctx.moveTo(-sz * 0.42, sz * 0.56);
              ctx.lineTo(sz * 0.42, sz * 0.54);
              ctx.stroke();
            } else if (isSung) {
              ctx.fillStyle = inkCol;
              ctx.fillText(chars[c], 0, 0);
            } else {
              ctx.fillStyle = draftCol;
              ctx.fillText(chars[c], 0, 0);
            }
            ctx.restore();
          }
        };

        ctx.save();
        drawRisoClause(chars1, clause2 ? h * 0.28 : h * 0.44, row1StartIdx, 1);
        if (clause2) {
          drawRisoClause(chars2, h * 0.48, row2StartIdx, -1);
        }
        ctx.restore();
      }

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
