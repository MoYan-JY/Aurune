// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01 } from './cinemaModeKernels';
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
  evalMirrorCascadeLayer,
  resolveGlyphLineAgeSec,
} from './glyphFxKernels';
import {
  CrossLineGlyphMorpher,
  drawDiamondStarburst,
  drawHdrGlyphImage,
  drawTheaterStageL0L1L2,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
  type RecordedGlyphPose,
} from './glyphFxEngine';

/**
 * Glyph-FX 06 · 千镜叠字 (`mirror_echo_cascade`)
 * 7-layer (Chorus 9-layer) Z-perspective infinite mirror glyph corridor:
 * front layer 0 lunges +30% blazing white, then triggers a true 45ms/layer cascade wave
 * exploding back through 6..8 abyssal mirrored glyph clones + 3.6x fly-through line exit!
 */
export const MirrorEchoCascadeMode: React.FC<StageModeRendererProps> = (props) => {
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
    const morpher = new CrossLineGlyphMorpher();
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let lastTrackId = '';
    let lastLineIdx = -999;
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

      const baseLayers = p.qualityTier === 'eco' ? 5 : p.qualityTier === 'balanced' ? 6 : 7;
      const totalLayers = chorusBoost > 0.25 ? Math.min(9, baseLayers + 2) : baseLayers;

      const basePx = Math.round(
        Math.min(rect.width * (rect.isPortrait ? 0.132 : 0.086), rect.height * 0.22) * p.tuning.fontScale
      );
      const bucket = pickGlyphSizeBucket(basePx, p.qualityTier);
      const assets = lyric.charStates.map((cs) => atlas.get(cs.char, lyric.fontCss, bucket, '700'));
      const layout = computeGlyphLineLayout(lyric.charStates, rect, {
        template: activeIdx % 3 === 2 && lyric.charStates.length >= 6 ? 'split_dual' : 'organic_horiz',
        lineIndex: activeIdx,
        baseFontPx: basePx,
        scaleJitter: 0.14,
        posJitterPx: 10,
        letterGapEm: 0.11,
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
        ambientTintHex: '#82e4ff',
      });

      // Subtle 4 perspective rotating diamond mirror frames reinforcing Z-corridor depth
      if (!p.transparentBg) {
        ctx.save();
        ctx.translate(rect.cx, rect.cy);
        for (let f = 3; f >= 0; f--) {
          const sc = 420 / (420 + f * 155);
          const side = Math.min(rect.width, rect.height) * 0.72 * sc;
          const rot = Math.PI * 0.25 + f * 0.09 * (activeIdx % 2 === 0 ? 1 : -1) + Math.sin(timeSec * 0.4 + f) * 0.03;
          ctx.save();
          ctx.rotate(rot);
          ctx.strokeStyle = hexToRgba(f % 2 === 0 ? '#8ae6ff' : pal.accentHex, (0.09 + audio.bass * 0.05) * p.tuning.glow);
          ctx.lineWidth = 0.9;
          ctx.strokeRect(-side * 0.5, -side * 0.5, side, side);
          ctx.restore();
        }
        ctx.restore();
      }

      // L3: Camera Fly-Through Outgoing Line (1.0x -> 3.6x with 4 transparent motion afterimages!)
      if (p.showLyrics) {
        const out = morpher.getOutgoing();
        const exitAge = timeSec >= out.exitStartSec ? timeSec - out.exitStartSec : -1;
        if (out.poses.length > 0 && exitAge >= 0 && exitAge < 0.48) {
          const u = clamp01(exitAge / 0.48);
          for (let echo = 3; echo >= 0; echo--) {
            const eu = Math.max(0, u - echo * 0.055);
            const zoom = 1 + eu * eu * 2.6;
            const alpha = (1 - eu) * (1 - eu) * (echo === 0 ? 0.75 : 0.24);
            if (alpha <= 0.02) continue;
            for (let k = 0; k < out.poses.length; k++) {
              const op = out.poses[k];
              const oAsset = atlas.get(op.char, lyric.fontCss, bucket, '700');
              const px = rect.cx + (op.x - rect.cx) * zoom;
              const py = rect.cy + (op.y - rect.cy) * zoom;
              drawHdrGlyphImage(ctx, oAsset, echo === 0 ? 'fill' : 'outline', px, py, op.fontPx * zoom, {
                alpha,
                tintHex: echo % 2 === 0 ? '#ffffff' : '#7ae4ff',
                scratch,
              });
            }
          }
        }
      }

      // L4 + L5: Active Line — 7/9-Layer Z-Corridor Cascade (Rendered Far -> Near, Active Chars Z-Ordered LAST!)
      if (p.showLyrics && layout.boxes.length > 0) {
        const drawOrder: number[] = [];
        const activeOrder: number[] = [];
        for (let i = 0; i < layout.boxes.length; i++) {
          const cs = layout.boxes[i].state;
          if (cs.isActive || cs.onsetPulse01 > 0.06) activeOrder.push(i);
          else drawOrder.push(i);
        }
        drawOrder.push(...activeOrder);

        // Render back layers (totalLayers - 1 down to 1) first for authentic deep spatial layering
        for (let layer = totalLayers - 1; layer >= 1; layer--) {
          for (let ord = 0; ord < drawOrder.length; ord++) {
            const i = drawOrder[ord];
            const box = layout.boxes[i];
            const cs = box.state;
            const asset = assets[i];
            if (!box.char.trim()) continue;

            const entry = evalGlyphEntryEase(lineAgeSec, i, 0.44, 'expo');
            const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
            const pose = evalMirrorCascadeLayer(layer, totalLayers, activeIdx, sinceIgnite, cs.isSung, cs.isActive, entry);

            // Dramatic 3D corridor parallax fanning all 7..9 mirror clones cleanly into receding depth!
            const depthDir = activeIdx % 2 === 0 ? 1 : -1;
            const px = rect.cx + (box.x - rect.cx) * pose.scale + layer * 13 * depthDir * p.tuning.intensity;
            const py = rect.cy + (box.y - rect.cy) * pose.scale - layer * 11 * p.tuning.intensity;
            const chorusDualTint = layer % 2 === 0 ? '#b28cff' : '#5eeaff';
            const layerTint = pose.waveFlash01 > 0.12 ? chorusDualTint : cs.isSung ? '#8ec8ff' : '#6c7ea8';

            ctx.save();
            ctx.translate(px, py);
            ctx.rotate(pose.rotRad * (1.25 + chorusBoost * 0.45));
            drawHdrGlyphImage(ctx, asset, 'outline', 0, 0, box.fontPx * pose.scale, {
              alpha: Math.min(0.92, pose.alpha * 1.45),
              tintHex: layerTint,
              glowHex: chorusDualTint,
              glowStrength: (pose.waveFlash01 * 0.95 + (cs.isActive ? 0.32 : 0.12)) * p.tuning.glow,
              scratch,
            });
            ctx.restore();
          }
        }

        // Render Front Layer 0 (Active Chars Drawn LAST!)
        for (let ord = 0; ord < drawOrder.length; ord++) {
          const i = drawOrder[ord];
          const box = layout.boxes[i];
          const cs = box.state;
          const asset = assets[i];
          if (!box.char.trim()) continue;

          const entry = evalGlyphEntryEase(lineAgeSec, i, 0.44, 'expo');
          const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
          const pose0 = evalMirrorCascadeLayer(0, totalLayers, activeIdx, sinceIgnite, cs.isSung, cs.isActive, entry);

          // Stage ③ Lateral ripple pre-glow on next glyph when current glyph fires
          const prevBox = i > 0 ? layout.boxes[i - 1] : null;
          const preRipple = prevBox && prevBox.state.onsetPulse01 > 0.2 ? prevBox.state.onsetPulse01 * 0.22 : 0;

          const lungeY = cs.isActive ? -12 * Math.max(pose0.waveFlash01, 0.35) : 0;
          const px = rect.cx + (box.x - rect.cx) * Math.min(1, entry * 1.05);
          const py = rect.cy + (box.y - rect.cy) * Math.min(1, entry * 1.05) + lungeY;

          if (!cs.isActive && !cs.isSung && sinceIgnite < 0) {
            drawHdrGlyphImage(ctx, asset, 'outline', px, py, box.fontPx * pose0.scale, {
              alpha: (0.36 + preRipple) * entry,
              tintHex: preRipple > 0.05 ? '#a4ecff' : '#d6e6f8',
              scratch,
            });
          } else {
            drawHdrGlyphImage(ctx, asset, 'fill', px, py, box.fontPx * pose0.scale, {
              alpha: entry,
              glowHex: cs.isActive ? '#8ef0ff' : pal.accentHex,
              glowStrength: (cs.isActive ? 0.78 : 0.34) * p.tuning.glow,
              scratch,
            });
            if (pose0.waveFlash01 > 0.22) {
              drawDiamondStarburst(ctx, px, py - box.fontPx * 0.35, 24 * p.tuning.intensity, pose0.waveFlash01 * p.tuning.glow, '#8cf0ff', 4);
            }
          }
        }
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
      data-testid="stage-mode-mirror-echo-cascade"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
