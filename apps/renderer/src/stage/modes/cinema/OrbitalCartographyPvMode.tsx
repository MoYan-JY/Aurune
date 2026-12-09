// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01 } from './cinemaModeKernels';
import {
  buildCinemaPalette,
  drawLiquidSilkBackdrop,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';
import {
  computeSafeStageRect,
  evalCharIgniteAgeSec,
  evalGlyphEntryEase,
} from './glyphFxKernels';
import {
  drawDiamondStarburst,
  drawHdrGlyphImage,
  drawShockwaveRing,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
} from './glyphFxEngine';
import {
  classifySyllableWeight,
  computeOrbitalCartographyLayout,
  opticalDecayTail,
  quinticEaseOut,
  resolveLineChoreography,
} from './v29UnleashedKernels';
import {
  drawSustainedSyllableHalo,
  drawUnleashedInterludeShowcase,
} from './v29UnleashedEngine';

/**
 * v2.9 Kinetic Unleashed 03 · 星图测绘 (`orbital_cartography_pv`)
 * Twin counter-rotating celestial protractor rings + 5 non-repeating polar layouts +
 * 95ms full-screen X/Y laser coordinate lock-on + compass rings + ±16px RGB split + monospace telemetry!
 */
export const OrbitalCartographyPvMode: React.FC<StageModeRendererProps> = (props) => {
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
    const atlas = new GlyphAtlasCache(220);
    const scratch = new GlyphInteriorMaskScratch(256);
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let rafId = 0;

    const renderFrame = (nowMs: number, overrideTimeSec?: number) => {
      const p = propsRef.current;
      if (!p.active) return;
      if (overrideTimeSec === undefined && shouldSkipCinemaFrame(p.surface, p.qualityTier, nowMs, lastPaintedRef, true)) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      const { w, h, dpr } = syncCanvasSize(canvas, p.qualityTier, p.surface);
      const frame = resolveCinemaFrameTime(p.surface, p.clock, nowMs, lastNowRef, simElapsedRef, p.tuning.speed);
      const timeSec = overrideTimeSec ?? frame.timeSec;
      const dtSec = overrideTimeSec !== undefined ? 0 : frame.dtSec;
      const audio = sampleCinemaAudio(audioFilter, timeSec, dtSec, p.chorusActive, p.tuning.intensity, p.surface);
      const pal = buildCinemaPalette(p.themeAccent);
      const lyric = sampleStageModeLyrics(p, timeSec);
      const rect = computeSafeStageRect(w, h);
      const reducedMotion = p.motion <= 0.2;
      const chorusBoost = audio.chorusEnergy > 0.55 ? (audio.chorusEnergy - 0.55) / 0.45 : 0;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      drawLiquidSilkBackdrop(ctx, w, h, timeSec, pal, audio, {
        transparentBg: p.transparentBg,
        intensity: p.tuning.intensity * 0.72,
        ridgeHighlight: 0.46,
      });

      // Layer 1: Giant Counter-Rotating Celestial Protractor Astrolabe Rings
      const outerR = Math.min(rect.width, rect.height) * 0.48;
      const innerR = outerR * 0.70;
      const spin = reducedMotion ? 0 : timeSec * 0.16;

      ctx.save();
      ctx.translate(rect.cx, rect.cy);

      // Outer 72-tick protractor ring
      ctx.save();
      ctx.rotate(spin);
      ctx.strokeStyle = hexToRgba(pal.accentHex, 0.24 + chorusBoost * 0.14);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(0, 0, outerR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      for (let d = 0; d < 72; d++) {
        const a = (d / 72) * Math.PI * 2;
        const len = d % 6 === 0 ? 14 : 6;
        ctx.moveTo(Math.cos(a) * outerR, Math.sin(a) * outerR);
        ctx.lineTo(Math.cos(a) * (outerR - len), Math.sin(a) * (outerR - len));
      }
      ctx.stroke();
      ctx.restore();

      // Inner counter-rotating dashed orbit ring
      ctx.save();
      ctx.rotate(-spin * 1.45);
      ctx.strokeStyle = hexToRgba('#9ae4ff', 0.22 + audio.bass * 0.12);
      ctx.lineWidth = 1.0;
      ctx.setLineDash([8, 7]);
      ctx.beginPath();
      ctx.arc(0, 0, innerR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // Chorus Phase-2: 12 fine celestial meridian scan beams bursting from astrolabe center
      if (chorusBoost > 0.18) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = hexToRgba(pal.accentHex, 0.14 * chorusBoost * p.tuning.glow);
        ctx.lineWidth = 1.0;
        const beamLen = Math.max(w, h) * 0.58;
        ctx.beginPath();
        for (let b = 0; b < 12; b++) {
          const a = (b / 12) * Math.PI * 2 + spin * 0.7;
          ctx.moveTo(Math.cos(a) * 18, Math.sin(a) * 18);
          ctx.lineTo(Math.cos(a) * beamLen, Math.sin(a) * beamLen);
        }
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();

      if (!p.showLyrics || !lyric.activeLine || lyric.charStates.length === 0) {
        drawUnleashedInterludeShowcase(ctx, w, h, lyric.trackTitle, lyric.trackArtist, timeSec, pal.accentHex, lyric.fontCss, 'orbital');
        ctx.restore();
        if (overrideTimeSec === undefined && p.surface !== 'video_export') {
          rafId = requestAnimationFrame(renderFrame);
        }
        return;
      }

      const activeIdx = Math.max(0, lyric.activeIdx);
      const choreo = resolveLineChoreography(activeIdx, lyric.activeText, lyric.charStates.length, lyric.isChorus);
      const lineAgeSec = Math.max(0, (lyric.effectiveMs - lyric.activeLine.startMs) / 1000);
      const poses = computeOrbitalCartographyLayout(lyric.charStates, choreo.layoutVariant, rect, p.tuning.fontScale);

      // Find currently active (or most recently sung) glyph for full-screen X/Y laser coordinate lock!
      let activePoseIdx = poses.findIndex((po) => po.state.isActive);
      if (activePoseIdx < 0) {
        for (let i = poses.length - 1; i >= 0; i--) {
          if (poses[i].state.isSung) {
            activePoseIdx = i;
            break;
          }
        }
      }
      if (activePoseIdx < 0) activePoseIdx = 0;
      const curPose = poses[activePoseIdx];
      const prevPose = activePoseIdx > 0 ? poses[activePoseIdx - 1] : null;

      // Full-screen high-energy X/Y laser coordinate lock lines gliding smoothly in 95ms!
      if (curPose) {
        const curAge = evalCharIgniteAgeSec(curPose.state, lyric.effectiveMs);
        const glideT = quinticEaseOut(clamp01(Math.max(0, curAge) / 0.095));
        const lx = prevPose ? prevPose.x + (curPose.x - prevPose.x) * glideT : curPose.x;
        const ly = prevPose ? prevPose.y + (curPose.y - prevPose.y) * glideT : curPose.y;
        const laserTail = opticalDecayTail(curAge, 0.025, 0.34);

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        // Horizontal & Vertical full-screen tracking laser lines
        const hGrad = ctx.createLinearGradient(0, ly, w, ly);
        hGrad.addColorStop(0, 'rgba(110, 232, 255, 0)');
        hGrad.addColorStop(Math.max(0.05, Math.min(0.95, lx / w)), hexToRgba('#78eeff', (0.68 + laserTail * 0.3) * p.tuning.glow));
        hGrad.addColorStop(1, 'rgba(110, 232, 255, 0)');
        ctx.strokeStyle = hGrad;
        ctx.lineWidth = 1.4 + laserTail * 1.1;
        ctx.beginPath();
        ctx.moveTo(0, ly);
        ctx.lineTo(w, ly);
        ctx.stroke();

        const vGrad = ctx.createLinearGradient(lx, 0, lx, h);
        vGrad.addColorStop(0, 'rgba(110, 232, 255, 0)');
        vGrad.addColorStop(Math.max(0.05, Math.min(0.95, ly / h)), hexToRgba(pal.accentHex, (0.64 + laserTail * 0.32) * p.tuning.glow));
        vGrad.addColorStop(1, 'rgba(110, 232, 255, 0)');
        ctx.strokeStyle = vGrad;
        ctx.beginPath();
        ctx.moveTo(lx, 0);
        ctx.lineTo(lx, h);
        ctx.stroke();

        // Dual expanding compass measurement rings around locked glyph!
        const compR = curPose.fontPx * (0.68 + (1 - laserTail) * 0.42);
        drawShockwaveRing(ctx, lx, ly, compR, (0.42 + laserTail * 0.48) * p.tuning.glow, '#7ceeff', 1.4);
        drawShockwaveRing(ctx, lx, ly, compR * 1.32, (0.24 + laserTail * 0.36) * p.tuning.glow, pal.accentHex, 1.0);

        // Live top-right monospace astrolabe telemetry label
        ctx.font = '600 11px "Cascadia Mono", "Consolas", monospace';
        ctx.fillStyle = hexToRgba('#d8f4ff', 0.84);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        const tagX = Math.min(rect.right - 170, lx + curPose.fontPx * 0.65);
        const tagY = Math.max(rect.top + 16, ly - curPose.fontPx * 0.55);
        ctx.fillText(curPose.telemetryTag, tagX, tagY);
        ctx.restore();
      }

      // Draw faint polar protractor rays connecting center -> each glyph
      ctx.save();
      ctx.strokeStyle = hexToRgba('#a8d4f4', 0.15);
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      for (let i = 0; i < poses.length; i++) {
        ctx.moveTo(poses[i].rayX0, poses[i].rayY0);
        ctx.lineTo(poses[i].rayX1, poses[i].rayY1);
      }
      ctx.stroke();
      ctx.restore();

      // Render glyphs with active Z-ordered LAST
      const drawOrder: number[] = [];
      const activeOrder: number[] = [];
      for (let i = 0; i < poses.length; i++) {
        if (poses[i].state.isActive || poses[i].state.onsetPulse01 > 0.08) activeOrder.push(i);
        else drawOrder.push(i);
      }
      drawOrder.push(...activeOrder);

      for (let ord = 0; ord < drawOrder.length; ord++) {
        const i = drawOrder[ord];
        const po = poses[i];
        const cs = po.state;
        if (!po.char.trim()) continue;

        const entry = evalGlyphEntryEase(lineAgeSec, i, 0.38, 'expo');
        const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
        const weight = classifySyllableWeight(Math.max(40, cs.endMs - cs.startMs));
        const bucket = pickGlyphSizeBucket(po.fontPx, p.qualityTier);
        const asset = atlas.get(po.char, lyric.fontCss, bucket, po.isHero ? '900' : '700');

        const gx = rect.cx + (po.x - rect.cx) * entry;
        const gy = rect.cy + (po.y - rect.cy) * entry;

        // Unsung: Cold-silver CAD outline + miniature target crosshair
        if (!cs.isActive && !cs.isSung && sinceIgnite < 0) {
          ctx.save();
          ctx.translate(gx, gy);
          ctx.rotate(po.rotRad);
          ctx.strokeStyle = 'rgba(180, 214, 245, 0.28)';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(-8, 0); ctx.lineTo(8, 0);
          ctx.moveTo(0, -8); ctx.lineTo(0, 8);
          ctx.stroke();
          drawHdrGlyphImage(ctx, asset, 'outline', 0, 0, po.fontPx, {
            alpha: 0.36 * entry,
            tintHex: '#c8e4ff',
            scratch,
          });
          ctx.restore();
          continue;
        }

        const tail = opticalDecayTail(sinceIgnite, 0.028, 0.30);
        const popScale = 1 + (weight.scaleMul - 1) * tail;
        const chromaPx = 16 * tail * p.tuning.intensity * Math.max(0.4, p.tuning.blur);

        if (weight.tier === 'sustained' && sinceIgnite > 0.14 && (cs.isActive || sinceIgnite < 1.1)) {
          drawSustainedSyllableHalo(ctx, gx, gy, po.fontPx * 0.62, sinceIgnite - 0.14, '#7ceeff', p.tuning.glow);
        }

        ctx.save();
        ctx.translate(gx, gy);
        ctx.rotate(po.rotRad * (1 - tail * 0.5));
        if (chromaPx > 0.7) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          drawHdrGlyphImage(ctx, asset, 'outline', -chromaPx, 0, po.fontPx * popScale, {
            alpha: 0.64 * tail,
            tintHex: '#46ecff',
            scratch,
          });
          drawHdrGlyphImage(ctx, asset, 'outline', chromaPx, 0, po.fontPx * popScale, {
            alpha: 0.64 * tail,
            tintHex: '#ff52b8',
            scratch,
          });
          ctx.restore();
        }
        drawHdrGlyphImage(ctx, asset, 'fill', 0, 0, po.fontPx * popScale, {
          alpha: entry,
          glowHex: cs.isActive ? '#7ceeff' : pal.accentHex,
          glowStrength: (cs.isActive ? 0.88 : 0.34) * p.tuning.glow,
          scratch,
        });
        if (cs.isActive && tail > 0.35) {
          drawDiamondStarburst(ctx, 0, 0, po.fontPx * 0.44, tail * p.tuning.glow, '#9cf4ff', 8);
        }
        ctx.restore();
      }

      ctx.restore();
      if (overrideTimeSec === undefined && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    const onExportFrame = (ev: Event) => {
      const detail = (ev as CustomEvent<{ clockMs?: number }>).detail;
      renderFrame(performance.now(), (detail?.clockMs ?? 0) / 1000);
    };
    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);
    if (props.surface !== 'video_export') {
      rafId = requestAnimationFrame(renderFrame);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
      atlas.clear();
    };
  }, [props.active]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="stage-mode-orbital-cartography-pv"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
