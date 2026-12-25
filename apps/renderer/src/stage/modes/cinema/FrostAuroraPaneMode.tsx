// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { createSeededRng } from '../../core/layoutPacker';
import { evaluateTokenStates, tokenizeLyricLine } from '../../core/lyricTokenEngine';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01, smoothstep } from './cinemaModeKernels';
import {
  buildCinemaPalette,
  drawCinemaWhisperPreview,
  drawSoftLuminousText,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';
import {
  computeAuroraRibbonY,
  evaluateFrostMeltFraction,
  generateFrostCrystalBranches,
  type FrostBranchSegment,
} from './v27StageKernels';
import { fieldAt, VoiceTracker } from './sceneAtmosphere';

interface MeltedLineRecord {
  text: string;
  lineIdx: number;
  startSec: number;
}

/**
 * v2.7 Cinema Stage Mode 02: `frost_aurora_pane` (极光冰窗 · 融霜刻字)
 * - Background: Arctic snow-night window with dual dancing aurora curtains + warm cabin bokeh
 *   + dendritic fractal frost crystals creeping inward from all four glass edges.
 * - Typography: Slender serif + bold focal anchors; vocal heat melts white frost along each
 *   character stroke revealing crisp aurora light through wet dark+bright meniscus edges,
 *   then gradually refreezes exponentially under arctic air.
 * - VFX & Ornaments: High-frequency diamond ice-crystal glitter sparkles, dual-depth falling snow,
 *   and frost-etched corner lattice.
 */
export const FrostAuroraPaneMode: React.FC<StageModeRendererProps> = (props) => {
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
    let rafId = 0;
    const tracker = new VoiceTracker();

    let cachedFrostKey = '';
    let frostBranches: FrostBranchSegment[] = [];
    let lastTrackId = '';
    let lastLineIdx = -999;
    let prevTimeSec = 0;
    let meltedHistory: MeltedLineRecord[] = [];

    const rng = createSeededRng(270202);
    const snowflakes = Array.from({ length: 64 }, () => ({
      nx: rng(),
      ny: rng(),
      depth: rng() > 0.35 ? 1 : 0.45,
      r: 1.1 + rng() * 2.8,
      speed: 0.035 + rng() * 0.065,
      drift: (rng() - 0.5) * 0.03,
      phase: rng() * Math.PI * 2,
    }));
    const glitters = Array.from({ length: 36 }, () => ({
      nx: rng(),
      ny: rng(),
      phase: rng() * Math.PI * 2,
      size: 3 + rng() * 6,
    }));
    const cabinLights = Array.from({ length: 9 }, () => ({
      nx: 0.08 + rng() * 0.84,
      ny: 0.66 + rng() * 0.24,
      r: 28 + rng() * 58,
      alpha: 0.16 + rng() * 0.2,
    }));

    const render = (nowMs: number) => {
      const p = propsRef.current;
      if (!p.active) return;
      if (shouldSkipCinemaFrame(p.surface, p.qualityTier, nowMs, lastPaintedRef, true)) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const { w, h, dpr } = syncCanvasSize(canvas, p.qualityTier, p.surface);
      const motionScale = p.motion <= 0.25 ? 0.22 : Math.min(1.5, p.motion);
      const { timeSec, dtSec } = resolveCinemaFrameTime(
        p.surface,
        p.clock,
        nowMs,
        lastNowRef,
        simElapsedRef,
        p.tuning.speed * (p.motion <= 0.25 ? 0.45 : 1)
      );
      const audio = sampleCinemaAudio(audioFilter, timeSec, dtSec, p.chorusActive, p.tuning.intensity, p.surface);
      const lyricState = sampleStageModeLyrics(p, timeSec);
      const pal = buildCinemaPalette(p.themeAccent);

      const frostKey = `${w}x${h}:${p.qualityTier}`;
      if (frostKey !== cachedFrostKey) {
        cachedFrostKey = frostKey;
        frostBranches = generateFrostCrystalBranches(w, h, 270288, p.qualityTier);
      }

      if (lyricState.trackId !== lastTrackId || timeSec < prevTimeSec - 0.05) {
        lastTrackId = lyricState.trackId;
        meltedHistory = [];
        lastLineIdx = -999;
      }
      prevTimeSec = timeSec;

      const lineIdx = Math.max(0, lyricState.activeIdx);
      if (lineIdx !== lastLineIdx && lyricState.activeText.trim()) {
        lastLineIdx = lineIdx;
        meltedHistory = [
          ...meltedHistory.filter((r) => timeSec - r.startSec < 8.5).slice(-1),
          { text: lyricState.activeText, lineIdx, startSec: timeSec },
        ];
      }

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

      // 1. Arctic Night Sky + Dual Aurora Borealis Curtains + Warm Distant Cabin Bokeh
      if (!p.transparentBg) {
        const sky = ctx.createLinearGradient(0, 0, 0, h);
        sky.addColorStop(0, '#07111e');
        sky.addColorStop(0.55, '#0d1e32');
        sky.addColorStop(1, '#121926');
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);

        // Dual waving aurora borealis sheets
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        const ribbonSteps = p.qualityTier === 'eco' ? 18 : 34;
        for (let layer = 0; layer < 2; layer++) {
          const stripW = w / ribbonSteps;
          for (let i = 0; i < ribbonSteps; i++) {
            const nx = (i + 0.5) / ribbonSteps;
            const ribbon = computeAuroraRibbonY(nx, timeSec * motionScale * 0.7, layer, audio.mid);
            // The curtain above a sung letter brightens and hangs lower
            const lit = fieldAt(voices, nx * w, Math.min(w, h) * 0.2);
            const ny = ribbon.ny + lit * 0.05 * motionScale;
            const intensity = ribbon.intensity * (0.7 + lit * 0.9);
            const bandH = h * (0.28 + intensity * 0.22);
            const topY = ny * h - bandH * 0.45;
            const grad = ctx.createLinearGradient(0, topY, 0, topY + bandH);
            if (layer === 0) {
              grad.addColorStop(0, 'rgba(40, 232, 186, 0)');
              grad.addColorStop(0.45, `rgba(62, 244, 198, ${(intensity * 0.34 * p.tuning.glow).toFixed(3)})`);
              grad.addColorStop(0.8, `rgba(112, 168, 255, ${(intensity * 0.16).toFixed(3)})`);
              grad.addColorStop(1, 'rgba(40, 120, 255, 0)');
            } else {
              grad.addColorStop(0, 'rgba(138, 92, 255, 0)');
              grad.addColorStop(0.48, hexToRgba(pal.accentHex, intensity * 0.26 * p.tuning.glow));
              grad.addColorStop(0.85, `rgba(92, 212, 255, ${(intensity * 0.18).toFixed(3)})`);
              grad.addColorStop(1, 'rgba(60, 120, 220, 0)');
            }
            ctx.fillStyle = grad;
            ctx.fillRect(i * stripW - 1, topY, stripW + 2, bandH);
          }
        }

        // Distant warm snow-village window bokeh
        for (const cl of cabinLights) {
          const lx = cl.nx * w;
          const ly = cl.ny * h;
          const g = ctx.createRadialGradient(lx, ly, 2, lx, ly, cl.r);
          g.addColorStop(0, `rgba(255, 210, 146, ${(cl.alpha * 0.5 * (0.85 + audio.bass * 0.25)).toFixed(3)})`);
          g.addColorStop(1, 'rgba(255, 180, 100, 0)');
          ctx.fillStyle = g;
          ctx.fillRect(lx - cl.r, ly - cl.r, cl.r * 2, cl.r * 2);
        }
        ctx.restore();

        // Translucent frosted glass veil (heavier around border, clearer at core)
        const frostVeil = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.2, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
        frostVeil.addColorStop(0, 'rgba(218, 236, 252, 0.08)');
        frostVeil.addColorStop(0.7, 'rgba(205, 226, 246, 0.14)');
        frostVeil.addColorStop(1, 'rgba(226, 242, 255, 0.3)');
        ctx.fillStyle = frostVeil;
        ctx.fillRect(0, 0, w, h);
      }

      // 2. Background Layer Snowflakes (far depth)
      const snowCount = Math.min(snowflakes.length, Math.round((p.qualityTier === 'eco' ? 24 : 64) * p.tuning.density));
      ctx.save();
      for (let i = 0; i < snowCount; i++) {
        const s = snowflakes[i];
        if (s.depth >= 0.8) continue;
        const sx = ((s.nx + timeSec * s.drift * motionScale + Math.sin(timeSec + s.phase) * 0.01 + 10) % 1) * w;
        const sy = ((s.ny + timeSec * s.speed * motionScale) % 1) * h;
        ctx.fillStyle = 'rgba(232, 245, 255, 0.42)';
        ctx.beginPath();
        ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 3. Fractal Dendritic Ice Frost Branches Creeping From Window Edges
      ctx.save();
      ctx.lineCap = 'round';
      for (const seg of frostBranches) {
        // Frost belongs to the rim of the pane; the middle stays clear for the words
        const rim = Math.min(seg.x1, w - seg.x1, seg.y1, h - seg.y1) / Math.min(w, h);
        const keep = 1 - smoothstep(0.08, 0.3, rim);
        if (keep <= 0.01) continue;
        const alpha = (0.34 - seg.depth * 0.055) * (0.9 + audio.high * 0.2) * keep;
        ctx.strokeStyle = `rgba(226, 244, 255, ${clamp01(alpha).toFixed(3)})`;
        ctx.lineWidth = seg.thickness;
        ctx.beginPath();
        ctx.moveTo(seg.x0, seg.y0);
        ctx.lineTo(seg.x1, seg.y1);
        ctx.stroke();
      }
      ctx.restore();

      // 4. Typography: Thermal Vocal Frost-Melt Carving Refracting Aurora Through Meniscus Edges
      if (p.showLyrics) {
        const serifFont = lyricState.fontCss;
        const basePx = Math.round(Math.min(w, h) * 0.072 * p.tuning.fontScale);

        // Previous phrase exponentially refreezing under cold air
        if (meltedHistory.length > 1) {
          const prev = meltedHistory[0];
          const ageMs = (timeSec - prev.startSec) * 1000;
          const refreezeMelt = evaluateFrostMeltFraction(ageMs, 420, 2200);
          if (refreezeMelt > 0.06) {
            ctx.save();
            ctx.font = `400 ${Math.round(basePx * 0.68)}px ${serifFont}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = `rgba(216, 238, 255, ${(refreezeMelt * 0.34).toFixed(3)})`;
            ctx.fillText(prev.text, w * 0.5, h * 0.34);
            ctx.restore();
          }
        }

        // Active line tokens with slender serif + bold hero melt anchors
        const tokens = tokenizeLyricLine(
          {
            startMs: lyricState.activeLine?.startMs ?? 0,
            endMs: lyricState.activeLine?.endMs ?? 4500,
            text: lyricState.activeText,
            isChorus: p.chorusActive,
            words: lyricState.activeLine?.words,
          },
          { lineIndex: lineIdx, chorusEnergy: audio.chorusEnergy }
        );
        const states = evaluateTokenStates(tokens, lyricState.effectiveMs, 240);

        // Measure token row to keep crisp centered framing
        const tokenWidths: number[] = [];
        let totalW = 0;
        for (const tok of tokens) {
          const isHero = tok.tier === 'hero';
          const px = Math.round(basePx * (isHero ? 1.56 : tok.tier === 'bridge' ? 0.82 : 1.04));
          ctx.font = `${isHero ? 700 : 300} ${px}px ${serifFont}`;
          const tw = ctx.measureText(tok.text).width + px * 0.18;
          tokenWidths.push(tw);
          totalW += tw;
        }
        const fitScale = Math.min(1, (w * 0.84) / Math.max(1, totalW));

        ctx.save();
        ctx.translate(w * 0.5, h * 0.53);
        ctx.scale(fitScale, fitScale);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        let cursorX = -totalW * 0.5;
        for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
          const tok = tokens[tIdx];
          const st = states[tIdx];
          const tw = tokenWidths[tIdx];
          const isHero = tok.tier === 'hero';
          const px = Math.round(basePx * (isHero ? 1.56 : tok.tier === 'bridge' ? 0.82 : 1.04));
          ctx.font = `${isHero ? 700 : 300} ${px}px ${serifFont}`;

          const chars = Array.from(tok.text);
          const charW = tw / Math.max(1, chars.length);

          for (let c = 0; c < chars.length; c++) {
            const ct = tok.chars[c];
            const startMs = ct?.startMs ?? tok.startMs;
            const elapsedMs = lyricState.effectiveMs - startMs;
            const melt = evaluateFrostMeltFraction(elapsedMs, 380, 3600);
            const gx = cursorX + (c + 0.5) * charW;
            const gy = isHero ? -4 : 4;
            tracker.mark(ctx, tok.charStartIdx + c, gx, gy, px);

            if (melt <= 0.03) {
              // Unmelted frosted crystal glyph placeholder
              ctx.fillStyle = `rgba(220, 238, 255, ${(0.42 + st.anticipationProgress * 0.16).toFixed(3)})`;
              ctx.fillText(chars[c], gx, gy);
            } else {
              // 1) Wet ice dark Beer-Lambert rim (upper-left)
              ctx.fillStyle = `rgba(8, 24, 42, ${(0.72 * melt).toFixed(3)})`;
              ctx.fillText(chars[c], gx - 1.8, gy - 1.4);

              // 2) Meniscus bright specular rim (lower-right)
              ctx.fillStyle = `rgba(215, 252, 255, ${(0.58 * melt).toFixed(3)})`;
              ctx.fillText(chars[c], gx + 1.8, gy + 1.6);

              // 3) Melted aurora refraction core fill
              const auroraGrad = ctx.createLinearGradient(gx, gy - px * 0.55, gx, gy + px * 0.55);
              auroraGrad.addColorStop(0, '#ecffff');
              auroraGrad.addColorStop(0.48, isHero ? '#8bfce0' : '#d2f5ff');
              auroraGrad.addColorStop(1, pal.accentHex);

              drawSoftLuminousText(ctx, chars[c], gx, gy, {
                color: '#ffffff',
                glowColor: isHero ? 'rgba(92, 255, 214, 0.6)' : 'rgba(148, 224, 255, 0.85)',
                glowStrength: (isHero ? 0.8 : 0.6) * melt * p.tuning.glow,
                alpha: 0.92,
              });
              ctx.fillStyle = auroraGrad;
              ctx.globalAlpha = 0.88 * melt;
              ctx.fillText(chars[c], gx, gy);
              ctx.globalAlpha = 1;
            }
          }
          cursorX += tw;
        }
        ctx.restore();

        drawCinemaWhisperPreview(ctx, w, h, lyricState.nextText, lyricState.fontCss, 0.25);
      }

      // 5. Foreground Snow + High-Frequency Ice-Crystal Diamond Glitter Sparkles
      ctx.save();
      for (let i = 0; i < snowCount; i++) {
        const s = snowflakes[i];
        if (s.depth < 0.8) continue;
        const sx = ((s.nx + timeSec * s.drift * 1.4 * motionScale + Math.cos(timeSec * 0.8 + s.phase) * 0.016 + 10) % 1) * w;
        const sy = ((s.ny + timeSec * s.speed * 1.35 * motionScale) % 1) * h;
        ctx.fillStyle = 'rgba(242, 250, 255, 0.68)';
        ctx.beginPath();
        ctx.arc(sx, sy, s.r * 1.25, 0, Math.PI * 2);
        ctx.fill();
      }

      const glitterCount = p.qualityTier === 'eco' ? 12 : glitters.length;
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < glitterCount; i++) {
        const g = glitters[i];
        // Prefer edges where frost crystals sit
        const nearEdge = g.nx < 0.22 || g.nx > 0.78 || g.ny < 0.22 || g.ny > 0.78;
        if (!nearEdge && i % 3 !== 0) continue;
        const twinkle = Math.pow(Math.max(0, Math.sin(timeSec * 3.8 + g.phase)), 6) * (0.35 + audio.high * 0.95);
        if (twinkle < 0.14) continue;
        const gx = g.nx * w;
        const gy = g.ny * h;
        const sz = g.size * (0.7 + twinkle * 0.8);
        ctx.strokeStyle = `rgba(220, 252, 255, ${(twinkle * 0.85 * p.tuning.glow).toFixed(3)})`;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(gx - sz, gy);
        ctx.lineTo(gx + sz, gy);
        ctx.moveTo(gx, gy - sz);
        ctx.lineTo(gx, gy + sz);
        ctx.stroke();
      }
      ctx.restore();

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
