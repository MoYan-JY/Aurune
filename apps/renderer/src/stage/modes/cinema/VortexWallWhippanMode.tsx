// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { SpringCameraRig } from '../../core/springCameraRig';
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
  hashSigned,
} from './glyphFxKernels';
import {
  drawDiamondStarburst,
  drawHdrGlyphImage,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
} from './glyphFxEngine';
import {
  classifySyllableWeight,
  opticalDecayTail,
  projectCylindricalWallPoint,
  quinticEaseOut,
  resolveLineChoreography,
} from './v29UnleashedKernels';
import {
  drawSustainedSyllableHalo,
  drawUnleashedInterludeShowcase,
} from './v29UnleashedEngine';

/**
 * v2.9 Kinetic Unleashed 07 · 穹壁飞镜 (`vortex_wall_whippan`)
 * 360° cylindrical giant-screen lyric wall (R=1150px) + silky FPV yaw whip-pans (55°..140°)
 * + active glyphs detaching along 3D inner normal to lunge 1.48x straight toward camera
 * + glowing wall recess + 4 taut perspective light filaments + chorus vertical equalizer pillars!
 */
export const VortexWallWhippanMode: React.FC<StageModeRendererProps> = (props) => {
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
    const camRig = new SpringCameraRig('bouncy');
    const atlas = new GlyphAtlasCache(220);
    const scratch = new GlyphInteriorMaskScratch(256);
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let lastLineIdx = -999;
    let rafId = 0;

    // Deterministic cylindrical yaw anchor for any line index (alternating 62°..118° sweeps!)
    const lineYawRad = (idx: number): number => {
      let acc = 0;
      for (let k = 1; k <= idx; k++) {
        const dir = k % 2 === 1 ? 1 : -1;
        const deg = 64 + ((k * 23) % 52);
        acc += (dir * deg * Math.PI) / 180;
      }
      return acc;
    };

    const linePitchY = (idx: number): number => ((idx % 3) - 1) * 95;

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
      const isDeterministic = p.surface === 'video_export' || overrideTimeSec !== undefined;
      const chorusBoost = audio.chorusEnergy > 0.55 ? (audio.chorusEnergy - 0.55) / 0.45 : 0;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      drawLiquidSilkBackdrop(ctx, w, h, timeSec, pal, audio, {
        transparentBg: p.transparentBg,
        intensity: p.tuning.intensity * 0.78,
        ridgeHighlight: 0.54,
      });

      const fov = Math.min(w, h) * (rect.isPortrait ? 1.12 : 1.15);
      const radius = Math.max(520, fov * 1.38);

      if (!p.showLyrics || !lyric.activeLine || lyric.charStates.length === 0) {
        drawUnleashedInterludeShowcase(ctx, w, h, lyric.trackTitle, lyric.trackArtist, timeSec, pal.accentHex, lyric.fontCss, 'vortex');
        ctx.restore();
        if (overrideTimeSec === undefined && p.surface !== 'video_export') {
          rafId = requestAnimationFrame(renderFrame);
        }
        return;
      }

      const activeIdx = Math.max(0, lyric.activeIdx);
      const choreo = resolveLineChoreography(activeIdx, lyric.activeText, lyric.charStates.length, lyric.isChorus);
      const lineAgeSec = Math.max(0, (lyric.effectiveMs - lyric.activeLine.startMs) / 1000);

      // FPV Yaw stored in camRig.pos[0] (radians * 1000) & Pitch Y in camRig.pos[1]
      const targetYaw = lineYawRad(activeIdx);
      const targetPitchY = reducedMotion ? 0 : linePitchY(activeIdx);
      const targetRoll = reducedMotion ? 0 : choreo.tiltSign * 0.055;
      const camSafety = { motion: p.motion, reducedMotion, maxDutchRollDeg: 14 };

      if (activeIdx !== lastLineIdx) {
        if (lastLineIdx !== -999 && !reducedMotion && !isDeterministic) {
          camRig.applyImpulse({ zoomVel: 0.4, rollVel: choreo.tiltSign * 0.35 }, camSafety);
        }
        lastLineIdx = activeIdx;
      }

      camRig.setTarget(
        { pos: [targetYaw * 1000, targetPitchY, 0], zoom: 1 + audio.chorusEnergy * 0.02, rollRad: targetRoll, mode: 'bouncy' },
        camSafety
      );

      let camYaw = targetYaw;
      let camPitchY = targetPitchY;
      let camRoll = targetRoll;
      if (isDeterministic) {
        const prevYaw = activeIdx > 0 ? lineYawRad(activeIdx - 1) : targetYaw;
        const prevPitch = activeIdx > 0 && !reducedMotion ? linePitchY(activeIdx - 1) : targetPitchY;
        const t = quinticEaseOut(clamp01(lineAgeSec / 0.42));
        camYaw = prevYaw + (targetYaw - prevYaw) * t;
        camPitchY = prevPitch + (targetPitchY - prevPitch) * t;
      } else {
        const st = camRig.step(dtSec > 0 ? dtSec : 0.0001, camSafety);
        if (dtSec <= 0) {
          for (let s = 0; s < 14; s++) camRig.step(0.08, camSafety);
        }
        camYaw = st.pos[0] / 1000;
        camPitchY = st.pos[1];
        camRoll = st.rollRad;
      }

      ctx.save();
      ctx.translate(rect.cx, rect.cy);
      ctx.rotate(camRoll);

      // 1. 360° Cylindrical Architectural Latitude & Longitude Grid Ribs + Chorus Equalizer Pillars
      const latLevels = [-260, -130, 0, 130, 260];
      ctx.strokeStyle = hexToRgba(pal.accentHex, 0.16 + chorusBoost * 0.10);
      ctx.lineWidth = 1.0;
      for (let li = 0; li < latLevels.length; li++) {
        const ly = latLevels[li] - camPitchY;
        ctx.beginPath();
        let started = false;
        for (let step = -18; step <= 18; step++) {
          const yawOff = (step / 18) * (Math.PI * 0.44);
          const pr = projectCylindricalWallPoint(yawOff, ly, radius, fov, 0);
          if (!pr.visible) continue;
          if (!started) { ctx.moveTo(pr.screenX, pr.screenY); started = true; }
          else ctx.lineTo(pr.screenX, pr.screenY);
        }
        ctx.stroke();
      }

      // Vertical meridian ribs + Chorus equalizer light columns!
      const ribStepRad = Math.PI / 12;
      const baseRibIdx = Math.floor(camYaw / ribStepRad);
      for (let r = baseRibIdx - 6; r <= baseRibIdx + 6; r++) {
        const yawOff = r * ribStepRad - camYaw;
        const pTop = projectCylindricalWallPoint(yawOff, -340 - camPitchY, radius, fov, 0);
        const pBot = projectCylindricalWallPoint(yawOff, 340 - camPitchY, radius, fov, 0);
        if (!pTop.visible || !pBot.visible) continue;
        ctx.strokeStyle = hexToRgba('#a4d4f8', 0.14 * pTop.horizForeshorten);
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.moveTo(pTop.screenX, pTop.screenY);
        ctx.lineTo(pBot.screenX, pBot.screenY);
        ctx.stroke();

        if (chorusBoost > 0.18) {
          const eqH = (80 + Math.abs(Math.sin(timeSec * 4.5 + r * 1.7)) * 220 * (0.4 + audio.bass)) * chorusBoost;
          const pEq = projectCylindricalWallPoint(yawOff, 260 - eqH - camPitchY, radius, fov, 0);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = hexToRgba(pal.accentHex, 0.38 * pBot.horizForeshorten * p.tuning.glow);
          ctx.lineWidth = 3.2 * pBot.scale;
          ctx.beginPath();
          ctx.moveTo(pBot.screenX, pBot.screenY);
          ctx.lineTo(pEq.screenX, pEq.screenY);
          ctx.stroke();
          ctx.restore();
        }
      }

      // 2. Neighboring Lyric Lines curved around the 360° Cylinder Wall (visible during whip-pan!)
      const minLine = Math.max(0, activeIdx - 2);
      const maxLine = Math.min(lyric.lines.length - 1, activeIdx + 2);
      for (let lIdx = minLine; lIdx <= maxLine; lIdx++) {
        if (lIdx === activeIdx) continue;
        const nYaw = lineYawRad(lIdx) - camYaw;
        if (Math.abs(nYaw) > Math.PI * 0.45) continue;
        const ny = (reducedMotion ? 0 : linePitchY(lIdx)) - camPitchY;
        const pr = projectCylindricalWallPoint(nYaw, ny, radius, fov, 0);
        if (!pr.visible) continue;
        ctx.save();
        ctx.translate(pr.screenX, pr.screenY);
        ctx.scale(pr.scale * pr.horizForeshorten, pr.scale);
        ctx.font = `800 68px ${lyric.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = hexToRgba('#d8e8ff', 0.22 * pr.horizForeshorten);
        ctx.lineWidth = 1.6;
        ctx.strokeText((lyric.lines[lIdx]?.text || '').slice(0, 12), 0, 0);
        ctx.restore();
      }

      // 3. Active Line Characters Mapped panoramically onto the Cylindrical Arc — Lunging Forward Along 3D Normal!
      const nChars = lyric.charStates.length;
      const maxPerRow = rect.isPortrait ? 8 : 14;
      const useTwoRows = nChars > maxPerRow;
      const rowSplit = useTwoRows ? Math.ceil(nChars / 2) : nChars;
      const effectiveRowCount = useTwoRows ? Math.max(rowSplit, nChars - rowSplit) : nChars;
      const maxSpanYaw = rect.isPortrait ? 0.66 : 0.84;
      const spanYaw = Math.min(maxSpanYaw, Math.max(0.32, effectiveRowCount * (rect.isPortrait ? 0.068 : 0.086)));
      const projectedArcSpanPx = 2 * Math.tan(spanYaw * 0.5) * fov;
      const maxCharStepPx = (projectedArcSpanPx / Math.max(4, effectiveRowCount * 0.92)) / Math.max(0.45, fov / radius);
      const baseFontPx = Math.max(
        26,
        Math.round(
          Math.min(
            maxCharStepPx,
            rect.width * (rect.isPortrait ? 0.165 : 0.102),
            rect.height * 0.25
          ) *
            p.tuning.fontScale *
            (choreo.isShortHeroLine ? 1.24 : 1.0)
        )
      );
      const bucket = pickGlyphSizeBucket(baseFontPx, p.qualityTier);
      const rowGapLocalY = baseFontPx * 1.18;

      const drawOrder: number[] = [];
      const activeOrder: number[] = [];
      for (let i = 0; i < nChars; i++) {
        if (lyric.charStates[i].isActive || lyric.charStates[i].onsetPulse01 > 0.08) activeOrder.push(i);
        else drawOrder.push(i);
      }
      drawOrder.push(...activeOrder);

      for (let ord = 0; ord < drawOrder.length; ord++) {
        const i = drawOrder[ord];
        const cs = lyric.charStates[i];
        if (!cs.char.trim()) continue;

        const isRow1 = useTwoRows && i >= rowSplit;
        const localIdx = isRow1 ? i - rowSplit : i;
        const localLen = isRow1 ? Math.max(1, nChars - rowSplit) : Math.max(1, rowSplit);
        const u = localLen <= 1 ? 0.5 : localIdx / (localLen - 1);
        const rowSpan = Math.min(spanYaw, Math.max(0.28, localLen * (rect.isPortrait ? 0.068 : 0.086)));
        const charYawOff = (targetYaw - camYaw) + (u - 0.5) * rowSpan;
        const rowOffsetY = useTwoRows ? (isRow1 ? rowGapLocalY * 0.62 : -rowGapLocalY * 0.62) : 0;
        const arcSlopeY = (u - 0.5) * choreo.tiltSign * (rect.isPortrait ? 24 : 56) + hashSigned(activeIdx * 17 + i * 7) * (rect.isPortrait ? 8 : 14);
        const charLocalY = (targetPitchY - camPitchY) + rowOffsetY + arcSlopeY;

        const wallPr = projectCylindricalWallPoint(charYawOff, charLocalY, radius, fov, 0);
        if (!wallPr.visible) continue;

        const since = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
        const weight = classifySyllableWeight(Math.max(40, cs.endMs - cs.startMs));
        const asset = atlas.get(cs.char, lyric.fontCss, bucket, '900');

        // Unsung: Perspective-foreshortened hollow glyph hugging the curved cylinder wall
        if (!cs.isActive && !cs.isSung && since < 0) {
          ctx.save();
          ctx.translate(wallPr.screenX, wallPr.screenY);
          ctx.scale(wallPr.horizForeshorten, 1);
          drawHdrGlyphImage(ctx, asset, 'outline', 0, 0, baseFontPx * wallPr.scale, {
            alpha: 0.36 * wallPr.horizForeshorten,
            tintHex: '#cce4ff',
            scratch,
          });
          ctx.restore();
          continue;
        }

        // ACTIVE / SUNG: Detaches from cylinder wall along 3D inner normal toward camera!
        const lungeTail = opticalDecayTail(since, 0.028, 0.34);
        const sustainedHold = cs.isActive ? 0.58 : cs.isSung ? 0.22 : 0;
        const pushFactor = Math.max(lungeTail, sustainedHold) * (weight.tier === 'rapid' ? 0.65 : 1.0);
        const pushPx = (reducedMotion ? 80 : 380) * pushFactor * p.tuning.intensity;
        const frontPr = projectCylindricalWallPoint(charYawOff, charLocalY, radius, fov, pushPx);
        const drawPx = Math.min(rect.height * 0.44, baseFontPx * frontPr.scale * (1 + lungeTail * 0.16));

        // 3a. Glowing hollow wall recess left behind + 4 perspective light tether filaments!
        if (pushPx > 30) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.translate(wallPr.screenX, wallPr.screenY);
          ctx.scale(wallPr.horizForeshorten, 1);
          drawHdrGlyphImage(ctx, asset, 'outline', 0, 0, baseFontPx * wallPr.scale, {
            alpha: 0.34 * pushFactor,
            tintHex: pal.accentHex,
            scratch,
          });
          ctx.restore();

          // 4 perspective corner filaments linking wall recess -> lunging foreground glyph!
          const hwW = baseFontPx * wallPr.scale * 0.38;
          const hwF = drawPx * 0.38;
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = hexToRgba(pal.accentHex, 0.62 * pushFactor * p.tuning.glow);
          ctx.lineWidth = 1.45;
          const corners: Array<[number, number]> = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
          ctx.beginPath();
          for (let c = 0; c < 4; c++) {
            const [sx, sy] = corners[c];
            ctx.moveTo(wallPr.screenX + sx * hwW * wallPr.horizForeshorten, wallPr.screenY + sy * hwW);
            ctx.lineTo(frontPr.screenX + sx * hwF, frontPr.screenY + sy * hwF);
          }
          ctx.stroke();
          ctx.restore();
        }

        if (weight.tier === 'sustained' && since > 0.14 && (cs.isActive || since < 1.1)) {
          drawSustainedSyllableHalo(ctx, frontPr.screenX, frontPr.screenY, drawPx * 0.62, since - 0.14, pal.accentHex, p.tuning.glow);
        }

        // 3b. Foreground lunging incandescent HDR glyph!
        ctx.save();
        ctx.translate(frontPr.screenX, frontPr.screenY);
        ctx.scale(0.65 + frontPr.horizForeshorten * 0.35, 1);
        drawHdrGlyphImage(ctx, asset, 'fill', 0, 0, drawPx, {
          alpha: 1,
          glowHex: cs.isActive ? '#7ef0ff' : pal.accentHex,
          glowStrength: (cs.isActive ? 0.96 : 0.38) * p.tuning.glow,
          scratch,
        });
        if (cs.isActive && lungeTail > 0.35) {
          drawDiamondStarburst(ctx, 0, 0, drawPx * 0.45, lungeTail * p.tuning.glow, '#9cf4ff', 8);
        }
        ctx.restore();
      }

      ctx.restore(); // end cylinder center + roll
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
      data-testid="stage-mode-vortex-wall-whippan"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
