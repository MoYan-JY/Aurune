// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { SpringCameraRig } from '../../core/springCameraRig';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01, easeOutExpo } from './cinemaModeKernels';
import {
  buildCinemaPalette,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';
import {
  computeGlyphLineLayout,
  computeSafeStageRect,
  evalCharIgniteAgeSec,
  evalGlyphEntryEase,
  hashSigned,
  hashUnit,
  resolveGlyphLineAgeSec,
  sampleCalligraphySilkCurve,
  type GlyphLayoutTemplate,
} from './glyphFxKernels';
import {
  CrossLineGlyphMorpher,
  drawHdrGlyphImage,
  drawTheaterStageL0L1L2,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
  qualityDensityFactor,
  type RecordedGlyphPose,
} from './glyphFxEngine';

/**
 * Glyph-FX 10 · 狂草炸墨 (`ink_splash_calligraphy`)
 * Ultimate Chinese wild-cursive calligraphy spectacle:
 * tapered silver-gold cubic Bezier flying-white silk filaments linking consecutive glyphs
 * + 1.46x / -12° bold brush-slam impact + incandescent white core & liquid-gold halo
 * + multi-layer ink-wash bloom + 14 flung ink & gold-leaf droplets + vermilion seal stamp!
 */
export const InkSplashCalligraphyMode: React.FC<StageModeRendererProps> = (props) => {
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
    const morpher = new CrossLineGlyphMorpher();
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let lastTrackId = '';
    let lastLineIdx = -999;
    let lastSealPunchKey = '';
    let lineEnterSec = 0;
    let lastLayoutPoses: RecordedGlyphPose[] = [];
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
      const dtSec = frame.dtSec;
      const audio = sampleCinemaAudio(audioFilter, timeSec, dtSec, p.chorusActive, p.tuning.intensity, p.surface);
      const pal = buildCinemaPalette(p.themeAccent);
      const lyric = sampleStageModeLyrics(p, timeSec);
      const rect = computeSafeStageRect(w, h);
      const isDeterministicSnapshot = p.surface === 'video_export' || overrideTimeSec !== undefined;
      const chorusBoost = audio.chorusEnergy > 0.55 ? (audio.chorusEnergy - 0.55) / 0.45 : 0;
      const dens = qualityDensityFactor(p.qualityTier) * Math.max(0.45, p.tuning.density);

      const activeIdx = Math.max(0, lyric.activeIdx);
      if (lyric.trackId !== lastTrackId) {
        lastTrackId = lyric.trackId;
        lastLineIdx = -999;
        lineEnterSec = timeSec - 1;
        morpher.clear();
        lastLayoutPoses = [];
      }
      if (activeIdx !== lastLineIdx) {
        const isFirstMount = lastLineIdx === -999;
        if (!isFirstMount && lastLayoutPoses.length > 0) {
          morpher.captureOutgoing(lastLayoutPoses, timeSec);
        }
        lastLineIdx = activeIdx;
        lineEnterSec = isFirstMount ? timeSec - 1 : timeSec;
      }

      const lineAgeSec = resolveGlyphLineAgeSec(
        isDeterministicSnapshot,
        lyric.effectiveMs,
        lyric.activeLine?.startMs,
        timeSec,
        lineEnterSec
      );

      // 3 Master Calligraphy Layouts:
      // 0: Wild vertical cursive scroll (0.78x..1.52x contrast!); 1: -6° grand horizontal banner (1.65x hero); 2: poetic couplet
      const layoutVar = activeIdx % 3;
      const template: GlyphLayoutTemplate =
        layoutVar === 0 && lyric.charStates.length <= 12
          ? 'vertical_scroll'
          : layoutVar === 2 && lyric.charStates.length >= 6
            ? 'split_dual'
            : 'diagonal_slash';

      const basePx = Math.round(
        Math.min(rect.width * (rect.isPortrait ? 0.132 : 0.086), rect.height * (template === 'vertical_scroll' ? 0.148 : 0.21)) *
          p.tuning.fontScale
      );
      const bucket = pickGlyphSizeBucket(basePx * 1.4, p.qualityTier);
      const assets = lyric.charStates.map((cs) => atlas.get(cs.char, lyric.fontCss, bucket, '700'));
      const layout = computeGlyphLineLayout(lyric.charStates, rect, {
        template,
        lineIndex: activeIdx,
        baseFontPx: basePx,
        slashAngleRad: -0.105, // -6° upward calligraphy sweep
        scaleJitter: layoutVar === 0 ? 0.34 : 0.22,
        posJitterPx: layoutVar === 0 ? 14 : 12,
        letterGapEm: 0.08,
        heroScale: layoutVar === 1 ? 1.65 : 1.38,
        advanceRatios: assets.map((a) => a.advanceRatio),
      });

      if (layout.boxes.length > 0) {
        lastLayoutPoses = layout.boxes.map((b) => ({
          char: b.char,
          x: b.x,
          y: b.y,
          fontPx: b.fontPx,
          rot: b.baseRot,
        }));
      }

      // Subtle 2px camera punch when vermilion seal stamps down on line-end / chorus hero!
      let punchX = 0;
      let punchY = 0;
      const lastVisibleIdx = (() => {
        for (let i = layout.boxes.length - 1; i >= 0; i--) {
          if (layout.boxes[i].char.trim()) return i;
        }
        return -1;
      })();
      if (!isDeterministicSnapshot && lastVisibleIdx >= 0) {
        const lastBox = layout.boxes[lastVisibleIdx];
        if (lastBox.state.onsetPulse01 > 0.7) {
          const sKey = `${activeIdx}:${lastVisibleIdx}`;
          if (sKey !== lastSealPunchKey) {
            lastSealPunchKey = sKey;
            camRig.applyImpulse({ posVel: [65, 95, 0] }, { motion: p.motion });
          }
        }
        camRig.setTarget({ pos: [0, 0, 0], zoom: 1, rollRad: 0 }, { motion: p.motion });
        camRig.step(dtSec, { motion: p.motion });
        punchX = Math.max(-3, Math.min(3, camRig.state.pos[0] * 0.14));
        punchY = Math.max(-3, Math.min(3, camRig.state.pos[1] * 0.14));
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // L0 + L1 + L2
      drawTheaterStageL0L1L2(ctx, {
        w,
        h,
        rect,
        timeSec,
        accentHex: pal.accentHex,
        transparentBg: p.transparentBg,
        glow: p.tuning.glow,
        bass: audio.bass,
        chorusBoost,
        echoText: p.showLyrics ? lyric.activeText : '',
        fontCss: lyric.fontCss,
        prevText: p.showLyrics ? lyric.prevText : '',
        nextText: p.showLyrics ? lyric.nextText : '',
        orientation: layout.orientation,
        ambientTintHex: pal.accentHex,
        echoAngleRad: -0.05,
      });

      ctx.save();
      ctx.translate(punchX, punchY);

      // L3: Outgoing Line Dissolves into Drifting Ink-Mist Wisps Floating Up-Right (480ms)!
      if (p.showLyrics) {
        const out = morpher.getOutgoing();
        const exitAge = timeSec >= out.exitStartSec ? timeSec - out.exitStartSec : -1;
        if (out.poses.length > 0 && exitAge >= 0 && exitAge < 0.48) {
          const u = clamp01(exitAge / 0.48);
          const alpha = (1 - u) * (1 - u);
          for (let k = 0; k < out.poses.length; k++) {
            const op = out.poses[k];
            const oAsset = atlas.get(op.char, lyric.fontCss, bucket, '700');
            const driftX = u * (46 + (k % 3) * 14);
            const driftY = -u * (38 + (k % 4) * 12);
            drawHdrGlyphImage(ctx, oAsset, 'outline', op.x + driftX, op.y + driftY, op.fontPx * (1 + u * 0.14), {
              alpha: alpha * 0.55,
              tintHex: '#d4dce8',
              scratch,
            });
          }
        }
      }

      // L4 + L5: Active Line — Flying-White Silk Filaments + 1.46x/-12° Brush Slam + Ink-Wash Bloom + Vermilion Seal!
      if (p.showLyrics && layout.boxes.length > 0) {
        // Stage ③ Flying-White Cubic Bezier Calligraphic Silk Filaments linking consecutive glyphs!
        for (let i = 1; i < layout.boxes.length; i++) {
          const prevBox = layout.boxes[i - 1];
          const curBox = layout.boxes[i];
          if (!prevBox.char.trim() || !curBox.char.trim()) continue;
          const prevP = prevBox.state.progress01;
          const curAge = evalCharIgniteAgeSec(curBox.state, lyric.effectiveMs);
          const showSilk = (prevBox.state.isActive && prevP >= 0.58) || (curAge >= 0 && curAge < 0.34);
          if (!showSilk) continue;

          const silkProg = curAge >= 0 ? 1.0 : clamp01((prevP - 0.58) / 0.42);
          const silkAlpha = curAge >= 0 ? clamp01(1 - curAge / 0.34) * 0.88 : 0.92;
          const drawSilkStrand = (seedOff: number, colHex: string, widthMul: number) => {
            const curve = sampleCalligraphySilkCurve(
              prevBox.x + prevBox.fontPx * 0.24,
              prevBox.y + prevBox.fontPx * 0.22,
              curBox.x - curBox.fontPx * 0.22,
              curBox.y - curBox.fontPx * 0.24,
              silkProg,
              activeIdx * 59 + i * 17 + seedOff,
              16
            );
            if (curve.points.length < 2) return;
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.lineCap = 'round';
            for (let s = 1; s < curve.points.length; s++) {
              const p0 = curve.points[s - 1];
              const p1 = curve.points[s];
              ctx.strokeStyle = hexToRgba(colHex, Math.min(1, silkAlpha * 1.25 * p.tuning.glow));
              ctx.lineWidth = Math.max(1.2, p1.widthRatio * 5.2 * widthMul);
              ctx.beginPath();
              ctx.moveTo(p0.x, p0.y);
              ctx.lineTo(p1.x, p1.y);
              ctx.stroke();
            }
            ctx.restore();
          };

          drawSilkStrand(0, '#fff7dc', 1.0);
          drawSilkStrand(7, pal.accentHex, 0.72);
          if (chorusBoost > 0.22) {
            // Chorus Phase-2: Twin crimson-gold dragon-snake calligraphic strands!
            drawSilkStrand(19, '#ff9248', 0.9);
          }
        }

        const drawOrder: number[] = [];
        const activeOrder: number[] = [];
        for (let i = 0; i < layout.boxes.length; i++) {
          const cs = layout.boxes[i].state;
          if (cs.isActive || cs.onsetPulse01 > 0.06) activeOrder.push(i);
          else drawOrder.push(i);
        }
        drawOrder.push(...activeOrder);

        const dropCount = Math.max(6, Math.round((chorusBoost > 0.25 ? 26 : 14) * dens));

        for (let ord = 0; ord < drawOrder.length; ord++) {
          const i = drawOrder[ord];
          const box = layout.boxes[i];
          const cs = box.state;
          const asset = assets[i];
          if (!box.char.trim()) continue;

          const entry = evalGlyphEntryEase(lineAgeSec, i, 0.38, 'expo');
          const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);

          // Stage ② Unsung: Understated cold-silver xuan-paper hollow calligraphy ghost
          if (!cs.isActive && !cs.isSung && sinceIgnite < 0) {
            ctx.save();
            ctx.translate(box.x, box.y);
            ctx.rotate(box.baseRot);
            drawHdrGlyphImage(ctx, asset, 'outline', 0, 0, box.fontPx, {
              alpha: 0.25 * entry,
              tintHex: '#cfd8e6',
              scratch,
            });
            ctx.restore();
            continue;
          }

          // Stage ④ Bold Brush Slam: 1.46x / -12° -> 1.05x / 0° with underdamped heavy brush impact!
          const slamAge = Math.max(0, sinceIgnite);
          const slamDecay = Math.exp(-slamAge * 10.5) * Math.cos(slamAge * 16.5);
          const slamScale = slamAge < 0.32 ? 1.05 + 0.41 * Math.max(-0.06, slamDecay) : 1.05;
          const slamRot = slamAge < 0.28 ? (-12 * Math.PI) / 180 * Math.exp(-slamAge * 13) : 0;

          // Multi-layer soft Ink-Wash Bloom expanding beneath glyph on brush landing!
          if (slamAge < 0.55) {
            const bloomU = clamp01(slamAge / 0.55);
            const bloomR = box.fontPx * (0.28 + easeOutExpo(bloomU) * 0.72) * p.tuning.intensity;
            const bloomA = (1 - bloomU) * 0.42 * p.tuning.glow;
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            const ig = ctx.createRadialGradient(box.x, box.y, 4, box.x, box.y, bloomR);
            ig.addColorStop(0, hexToRgba(pal.accentHex, bloomA * 0.9));
            ig.addColorStop(0.55, hexToRgba('#ffd880', bloomA * 0.45));
            ig.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = ig;
            ctx.beginPath();
            ctx.arc(box.x, box.y, bloomR, 0, Math.PI * 2);
            ctx.fill();

            // Outer calligraphic ink splash ring
            ctx.strokeStyle = hexToRgba(pal.accentHex, bloomA * 0.75);
            ctx.lineWidth = Math.max(1.0, (1 - bloomU) * 3.2);
            ctx.beginPath();
            ctx.arc(box.x, box.y, bloomR * 0.92, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          // 12..16 (Chorus 26) Flung Luminous Ink Droplets & Gold-Leaf Flakes!
          if (slamAge < 0.48) {
            const dU = clamp01(slamAge / 0.48);
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            for (let d = 0; d < dropCount; d++) {
              const dSeed = activeIdx * 89 + i * 31 + d * 7.3;
              const ang = (d / dropCount) * Math.PI * 2 + hashSigned(dSeed) * 0.45;
              const spd = (55 + hashUnit(dSeed + 2.1) * 115) * p.tuning.intensity;
              const travel = spd * easeOutExpo(dU);
              const px = box.x + Math.cos(ang) * travel;
              const py = box.y + Math.sin(ang) * travel + 26 * dU * dU;
              const r = (1.6 + hashUnit(dSeed + 5.3) * 3.4) * (1 - dU * 0.45);
              const da = (1 - dU) * 0.92 * p.tuning.glow;
              if (d % 3 === 0) {
                // Gold-leaf flake
                ctx.save();
                ctx.translate(px, py);
                ctx.rotate(dU * 4.5 + d);
                ctx.fillStyle = hexToRgba('#ffd672', da);
                ctx.fillRect(-r, -r * 0.6, r * 2, r * 1.2);
                ctx.restore();
              } else {
                // Luminous ink droplet
                ctx.fillStyle = d % 2 === 0 ? `rgba(255, 252, 242, ${da.toFixed(3)})` : hexToRgba(pal.accentHex, da);
                ctx.beginPath();
                ctx.arc(px, py, r, 0, Math.PI * 2);
                ctx.fill();
              }
            }
            ctx.restore();
          }

          // Incandescent Pure-White Core + Liquid-Gold Halo Wild-Cursive Glyph!
          ctx.save();
          ctx.translate(box.x, box.y);
          ctx.rotate(box.baseRot + slamRot);
          // Subtle golden outer calligraphic rim stroke underneath white core
          drawHdrGlyphImage(ctx, asset, 'outline', 0, 0, box.fontPx * slamScale * 1.03, {
            alpha: cs.isActive ? 0.82 : 0.42,
            tintHex: '#ffd268',
            scratch,
          });
          drawHdrGlyphImage(ctx, asset, 'fill', 0, 0, box.fontPx * slamScale, {
            alpha: entry,
            glowHex: cs.isActive ? '#ffe08a' : pal.accentHex,
            glowStrength: (cs.isActive ? 0.72 : 0.35) * p.tuning.glow,
            scratch,
          });
          ctx.restore();

          // Vermilion Cinnabar Seal (`#e84a3c`) stamping down in 80ms beside final glyph (or chorus hero)!
          const shouldStampSeal = i === lastVisibleIdx || (chorusBoost > 0.25 && box.isHero);
          if (shouldStampSeal && slamAge >= 0) {
            const stampU = clamp01(slamAge / 0.08);
            const sealScale = 1.6 - 0.6 * easeOutExpo(stampU);
            const sealSize = Math.max(16, Math.min(30, box.fontPx * 0.34));
            const sx = box.x + box.fontPx * 0.54;
            const sy = box.y + box.fontPx * 0.34;
            ctx.save();
            ctx.translate(sx, sy);
            ctx.scale(sealScale, sealScale);
            ctx.globalAlpha = stampU * 0.94;
            ctx.fillStyle = 'rgba(232, 74, 60, 0.24)';
            ctx.fillRect(-sealSize * 0.5, -sealSize * 0.5, sealSize, sealSize);
            ctx.strokeStyle = '#e84a3c';
            ctx.lineWidth = 1.8;
            ctx.strokeRect(-sealSize * 0.5, -sealSize * 0.5, sealSize, sealSize);
            // Minimalist geometric seal rune strokes inside vermilion frame
            const r = sealSize * 0.26;
            ctx.beginPath();
            ctx.moveTo(-r, -r * 0.6);
            ctx.lineTo(r, -r * 0.6);
            ctx.moveTo(0, -r);
            ctx.lineTo(0, r);
            ctx.moveTo(-r * 0.7, r * 0.6);
            ctx.lineTo(r * 0.7, r * 0.6);
            ctx.stroke();
            ctx.restore();
          }
        }
      }

      ctx.restore(); // end cam punch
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
      data-testid="stage-mode-ink-splash-calligraphy"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
