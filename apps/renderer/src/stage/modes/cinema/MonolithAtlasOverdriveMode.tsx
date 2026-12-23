// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { getCustomFontRevision } from '../../../utils/customFontLoader';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { packLyricTokens, type PackedLyricLayout } from '../../core/layoutPacker';
import { evaluateTokenStates, tokenizeLyricLine, type LyricToken } from '../../core/lyricTokenEngine';
import { fitCameraToBBox, SpringCameraRig } from '../../core/springCameraRig';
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
  hashUnit,
} from './glyphFxKernels';
import {
  drawDiamondStarburst,
  drawHdrGlyphImage,
  GlyphAtlasCache,
  GlyphInteriorMaskScratch,
  pickGlyphSizeBucket,
} from './glyphFxEngine';
import {
  buildInterlockingMazeWorld,
  classifySyllableWeight,
  opticalDecayTail,
  quinticEaseOut,
  resolveLineChoreography,
  type MazeWorldNode,
} from './v29UnleashedKernels';
import {
  drawArchitecturalHudOverlay,
  drawSustainedSyllableHalo,
  drawUnleashedInterludeShowcase,
} from './v29UnleashedEngine';

/**
 * v2.9 Kinetic Unleashed 01 · 巨构狂想 (`monolith_atlas_overdrive`)
 * Full-song 90° interlocking architectural maze + silky ±90° bouncy camera whip-rotations (`maxDutchRollDeg: 96`)
 * + 1:4 H/V interlocking tokens + 1.62x heavy slam + ±20px cyan/magenta RGB split + drafting HUD + 45° architectural hatching!
 */
export const MonolithAtlasOverdriveMode: React.FC<StageModeRendererProps> = (props) => {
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
    const camera = new SpringCameraRig('bouncy');
    const atlas = new GlyphAtlasCache(220);
    const scratch = new GlyphInteriorMaskScratch(256);
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };

    let mazeKey = '';
    let mazeNodes: MazeWorldNode[] = [];
    let cachedLineKey = '';
    let cachedTokens: LyricToken[] = [];
    let cachedLayout: PackedLyricLayout | null = null;
    let lastLineIdx = -999;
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
      const isDeterministic = p.surface === 'video_export' || overrideTimeSec !== undefined;
      const chorusBoost = audio.chorusEnergy > 0.55 ? (audio.chorusEnergy - 0.55) / 0.45 : 0;

      // Build full-song 90° architectural maze world
      const nextMazeKey = `${lyric.trackId}:${lyric.lines.length}`;
      if (nextMazeKey !== mazeKey) {
        mazeKey = nextMazeKey;
        mazeNodes = buildInterlockingMazeWorld(
          lyric.lines.length > 0 ? lyric.lines : [{ text: lyric.trackTitle || 'AURUNE' }]
        );
        lastLineIdx = -999;
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // L0: Silky dark architectural liquid silk backdrop
      drawLiquidSilkBackdrop(ctx, w, h, timeSec, pal, audio, {
        transparentBg: p.transparentBg,
        intensity: p.tuning.intensity * 0.85,
        ridgeHighlight: 0.52,
      });

      // Interlude showcase when no active lyric line
      if (!p.showLyrics || !lyric.activeLine || lyric.charStates.length === 0) {
        drawUnleashedInterludeShowcase(ctx, w, h, lyric.trackTitle, lyric.trackArtist, timeSec, pal.accentHex, lyric.fontCss, 'maze');
        ctx.restore();
        if (overrideTimeSec === undefined && p.surface !== 'video_export') {
          rafId = requestAnimationFrame(renderFrame);
        }
        return;
      }

      const activeIdx = Math.max(0, lyric.activeIdx);
      const choreo = resolveLineChoreography(activeIdx, lyric.activeText, lyric.charStates.length, lyric.isChorus);
      const activeRoom = mazeNodes[Math.min(mazeNodes.length - 1, activeIdx)] ?? mazeNodes[0];

      // Build 1:4 interlocking architectural layout for current line
      const heroBasePx = Math.round(
        Math.min(rect.width * (rect.isPortrait ? 0.24 : 0.145), rect.height * 0.29) *
          p.tuning.fontScale *
          (choreo.isShortHeroLine ? 1.24 : 1.0)
      );
      const lineKey = `${activeIdx}:${lyric.activeText}:${heroBasePx}:${lyric.timingRev}:${lyric.fontCss}:${getCustomFontRevision()}`;
      if (lineKey !== cachedLineKey) {
        cachedLineKey = lineKey;
        cachedTokens = tokenizeLyricLine(lyric.activeLine, {
          lineIndex: activeIdx,
          chorusEnergy: audio.chorusEnergy,
        });
        cachedLayout = packLyricTokens(cachedTokens, {
          lineIndex: activeIdx,
          lineText: lyric.activeText,
          baseHeroFontPx: heroBasePx,
          fontFamily: lyric.fontCss,
          gapRatio: 0.12,
          allowVertical: true,
        });
      }

      const layout = cachedLayout;
      if (!layout || layout.boxes.length === 0) {
        ctx.restore();
        if (overrideTimeSec === undefined && p.surface !== 'video_export') {
          rafId = requestAnimationFrame(renderFrame);
        }
        return;
      }

      const tokenStates = evaluateTokenStates(cachedTokens, lyric.effectiveMs, 320);
      const activeTokIdx = Math.max(
        0,
        tokenStates.findIndex((s) => s.isActive) >= 0
          ? tokenStates.findIndex((s) => s.isActive)
          : tokenStates.reduce((acc, s, idx) => (s.isSung ? idx : acc), 0)
      );
      const focusBox = layout.boxes[Math.min(layout.boxes.length - 1, activeTokIdx)];

      // Fit packed monolith tightly into safe stage rect (respecting top 13% & bottom 22%)
      const fit = fitCameraToBBox(layout.unionBBox, rect.width, rect.height, 0.72);
      const roomAngle = reducedMotion ? 0 : activeRoom.orientationRad;
      const lineAgeSec = Math.max(0, (lyric.effectiveMs - lyric.activeLine.startMs) / 1000);

      // Compute silky camera target — passing maxDutchRollDeg: 96 so ±90° architectural flips NEVER get clamped to 15°!
      const camSafety = { motion: p.motion, reducedMotion, maxDutchRollDeg: 96, maxCruiseRollDeg: 96 };
      const targetX = activeRoom.worldX + focusBox.centerX * 0.22;
      const targetY = activeRoom.worldY + focusBox.centerY * 0.22;
      const zoomMul = choreo.cameraMove === 0 ? 1.0 : choreo.cameraMove === 1 ? 0.94 : 0.98 + audio.chorusEnergy * 0.02;
      const targetZoom = Math.max(0.32, Math.min(1.52, fit.targetZoom * zoomMul));
      // Target roll smoothly aligns screen to current 90° architectural room!
      const subtleTilt = reducedMotion ? 0 : choreo.tiltSign * 0.045;
      const targetRoll = reducedMotion ? 0 : -roomAngle + subtleTilt;

      if (activeIdx !== lastLineIdx) {
        if (lastLineIdx !== -999 && !reducedMotion && !isDeterministic) {
          camera.applyImpulse(
            {
              posVel: [choreo.entrySide * 180, -90, 0],
              zoomVel: 0.45,
              rollVel: choreo.tiltSign * 1.1,
            },
            camSafety
          );
        }
        lastLineIdx = activeIdx;
      }

      camera.setTarget(
        {
          pos: [targetX, targetY, 0],
          zoom: targetZoom,
          rollRad: targetRoll,
          mode: 'bouncy',
        },
        camSafety
      );

      let cam = camera.state;
      if (isDeterministic) {
        // Deterministic silky transition interpolation for video_export & frame snapshots
        const prevNode = activeIdx > 0 ? mazeNodes[Math.min(mazeNodes.length - 1, activeIdx - 1)] : null;
        const transT = quinticEaseOut(clamp01(lineAgeSec / 0.42));
        const prevRoll = prevNode && !reducedMotion ? -prevNode.orientationRad : targetRoll;
        const prevX = prevNode ? prevNode.worldX : targetX;
        const prevY = prevNode ? prevNode.worldY : targetY;
        const overshootZoom = lineAgeSec < 0.35 ? 1 - Math.sin(clamp01(lineAgeSec / 0.35) * Math.PI) * 0.14 : 1;
        cam = {
          ...camera.state,
          pos: [prevX + (targetX - prevX) * transT, prevY + (targetY - prevY) * transT, 0],
          zoom: targetZoom * overshootZoom,
          rollRad: prevRoll + (targetRoll - prevRoll) * transT,
        };
      } else {
        cam = camera.step(dtSec > 0 ? dtSec : 0.0001, camSafety);
        if (dtSec <= 0) {
          for (let s = 0; s < 14; s++) cam = camera.step(0.08, camSafety);
        }
      }

      // Layer 1 (0.52x Parallax): Giant 3.5x Hollow Architectural Echo Watermark
      if (layout.echoAnchor) {
        const echo = layout.echoAnchor;
        ctx.save();
        ctx.translate(rect.cx - (cam.pos[0] - activeRoom.worldX) * cam.zoom * 0.52, rect.cy - (cam.pos[1] - activeRoom.worldY) * cam.zoom * 0.52);
        ctx.rotate(cam.rollRad * 0.48 + echo.rotationRad);
        ctx.scale(cam.zoom * 0.95, cam.zoom * 0.95);
        ctx.font = `900 ${Math.round(echo.fontSizePx * 2.9)}px ${lyric.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = hexToRgba(pal.accentHex, (0.075 + chorusBoost * 0.05) * Math.min(1.4, p.tuning.glow));
        ctx.lineWidth = 1.6 / Math.max(0.4, cam.zoom);
        ctx.strokeText(echo.text, 0, 0);
        ctx.restore();
      }

      // Layer 2 (1.0x World Camera Space): Full-Song 90° Architectural Maze Corridors + Active Monolith
      ctx.save();
      ctx.translate(rect.cx, rect.cy);
      ctx.rotate(cam.rollRad);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.pos[0], -cam.pos[1]);

      // Architectural maze corridor grid lines & neighboring room ghost posters
      const startRoom = Math.max(0, activeIdx - 2);
      const endRoom = Math.min(mazeNodes.length - 1, activeIdx + 2);
      ctx.save();
      ctx.strokeStyle = hexToRgba(pal.accentHex, 0.16);
      ctx.lineWidth = 1.3 / Math.max(0.4, cam.zoom);
      ctx.beginPath();
      for (let r = startRoom; r < endRoom; r++) {
        ctx.moveTo(mazeNodes[r].worldX, mazeNodes[r].worldY);
        ctx.lineTo(mazeNodes[r + 1].worldX, mazeNodes[r + 1].worldY);
      }
      ctx.stroke();

      for (let r = startRoom; r <= endRoom; r++) {
        if (r === activeIdx) continue;
        const rn = mazeNodes[r];
        ctx.save();
        ctx.translate(rn.worldX, rn.worldY);
        ctx.rotate(rn.orientationRad);
        ctx.font = `800 54px ${lyric.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = hexToRgba('#d8e6ff', 0.14);
        ctx.lineWidth = 1.2 / Math.max(0.4, cam.zoom);
        ctx.strokeText(rn.text.slice(0, 12), 0, 0);
        ctx.restore();
      }
      ctx.restore();

      // Active 90° Room Coordinate Frame
      ctx.save();
      ctx.translate(activeRoom.worldX, activeRoom.worldY);
      ctx.rotate(roomAngle);

      // Architectural HUD overlay (double-arrow dimension ruler, 4-petal emblem, telemetry)
      drawArchitecturalHudOverlay(ctx, layout.unionBBox, cam.zoom, timeSec, pal.accentHex, {
        lineIdx: activeIdx,
        charIdx: Math.floor(lyric.activeCharFloat),
        activeX: focusBox.centerX,
        activeY: focusBox.centerY,
        labelRight: `ROT ${Math.round((roomAngle * 180) / Math.PI)}° · GRID ${choreo.layoutVariant + 1}/5`,
        showCrosshair: true,
        viewportW: w,
        viewportH: h,
      });

      // Render every token with per-character True-Sync timing, active glyphs Z-ordered LAST!
      const nonActivePass: number[] = [];
      const activePass: number[] = [];
      for (let bIdx = 0; bIdx < layout.boxes.length; bIdx++) {
        const ts = tokenStates[bIdx];
        if (ts?.isActive) activePass.push(bIdx);
        else nonActivePass.push(bIdx);
      }
      const boxOrder = [...nonActivePass, ...activePass];

      for (let ord = 0; ord < boxOrder.length; ord++) {
        const bIdx = boxOrder[ord];
        const box = layout.boxes[bIdx];
        const ts = tokenStates[bIdx];
        if (!ts) continue;

        const isHero = box.token.tier === 'hero';
        const chars = box.token.chars;
        const charStartIdx = box.token.charStartIdx;

        // 45° Architectural diagonal hatching backdrop behind sung/active HERO boxes
        if (isHero && (ts.isActive || ts.isSung)) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(box.x - 10, box.y - 10, box.width + 20, box.height + 20);
          ctx.clip();
          ctx.strokeStyle = hexToRgba(pal.accentHex, ts.isActive ? 0.24 : 0.11);
          ctx.lineWidth = 1.2 / Math.max(0.4, cam.zoom);
          const diagSpan = box.width + box.height + 40;
          ctx.beginPath();
          for (let d = -box.height - 20; d < diagSpan; d += 12) {
            ctx.moveTo(box.x + d, box.y - 12);
            ctx.lineTo(box.x + d - box.height - 24, box.y + box.height + 12);
          }
          ctx.stroke();
          ctx.restore();
        }

        // Dashed blueprint box frame for unsung tokens
        if (!ts.isActive && !ts.isSung) {
          ctx.save();
          ctx.strokeStyle = hexToRgba('#c4d8f2', 0.22);
          ctx.lineWidth = 1 / Math.max(0.4, cam.zoom);
          ctx.setLineDash([4 / Math.max(0.4, cam.zoom), 4 / Math.max(0.4, cam.zoom)]);
          ctx.strokeRect(box.x, box.y, box.width, box.height);
          ctx.restore();
        }

        // Render each character inside the packed token box using GlyphAtlasCache (28% safe calligraphy padding!)
        const bucket = pickGlyphSizeBucket(box.fontSizePx * cam.zoom, p.qualityTier);
        const charCountInTok = Math.max(1, chars.length);

        for (let c = 0; c < chars.length; c++) {
          const globalCharIdx = charStartIdx + c;
          const cs = lyric.charStates[globalCharIdx];
          if (!cs || !cs.char.trim()) continue;

          const cx =
            box.direction === 'vertical'
              ? box.centerX
              : box.x + ((c + 0.5) / charCountInTok) * box.width;
          const cy =
            box.direction === 'vertical'
              ? box.y + ((c + 0.5) / charCountInTok) * box.height
              : box.centerY;

          const asset = atlas.get(cs.char, lyric.fontCss, bucket, isHero ? '900' : '700');
          const sinceIgnite = evalCharIgniteAgeSec(cs, lyric.effectiveMs);
          const weight = classifySyllableWeight(Math.max(40, cs.endMs - cs.startMs));

          if (!cs.isActive && !cs.isSung && sinceIgnite < 0) {
            drawHdrGlyphImage(ctx, asset, 'outline', cx, cy, box.fontSizePx, {
              alpha: 0.34,
              tintHex: '#c8daf0',
              scratch,
            });
            continue;
          }

          // Heavy 1.62x -> 1.0x quintic architectural monolith slam + ±20px cyan/magenta RGB tear!
          const slamTail = opticalDecayTail(sinceIgnite, 0.028, 0.26);
          const peakScale = weight.tier === 'rapid' ? 1.24 : isHero ? 1.62 : weight.scaleMul;
          const curScale = 1 + (peakScale - 1) * slamTail;
          const chromaPx = (isHero ? 20 : 14) * slamTail * p.tuning.intensity * Math.max(0.35, p.tuning.blur);

          // Sustained long-syllable secondary glowing architectural halo (>460ms)
          if (weight.tier === 'sustained' && sinceIgnite > 0.14 && (cs.isActive || sinceIgnite < 1.1)) {
            drawSustainedSyllableHalo(ctx, cx, cy, box.fontSizePx * 0.56, sinceIgnite - 0.14, pal.accentHex, p.tuning.glow);
          }

          if (chromaPx > 0.8) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            drawHdrGlyphImage(ctx, asset, 'fill', cx - chromaPx, cy, box.fontSizePx * curScale, {
              alpha: 0.56 * slamTail,
              tintHex: '#3ceeff',
              scratch,
            });
            drawHdrGlyphImage(ctx, asset, 'fill', cx + chromaPx, cy, box.fontSizePx * curScale, {
              alpha: 0.56 * slamTail,
              tintHex: '#ff4ca8',
              scratch,
            });
            ctx.restore();
          }

          drawHdrGlyphImage(ctx, asset, 'fill', cx, cy, box.fontSizePx * curScale, {
            alpha: 1,
            glowHex: cs.isActive ? pal.accentHex : '#d8e8ff',
            glowStrength: (cs.isActive ? 0.92 : 0.34) * p.tuning.glow,
            scratch,
          });

          // 4-corner drafting target ticks flashing on slam onset!
          if (slamTail > 0.18) {
            const halfR = box.fontSizePx * 0.58 * curScale;
            const tk = 8 / Math.max(0.4, cam.zoom);
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.strokeStyle = hexToRgba('#ffffff', slamTail * 0.88);
            ctx.lineWidth = 1.5 / Math.max(0.4, cam.zoom);
            ctx.beginPath();
            ctx.moveTo(cx - halfR, cy - halfR + tk); ctx.lineTo(cx - halfR, cy - halfR); ctx.lineTo(cx - halfR + tk, cy - halfR);
            ctx.moveTo(cx + halfR - tk, cy - halfR); ctx.lineTo(cx + halfR, cy - halfR); ctx.lineTo(cx + halfR, cy - halfR + tk);
            ctx.moveTo(cx - halfR, cy + halfR - tk); ctx.lineTo(cx - halfR, cy + halfR); ctx.lineTo(cx - halfR + tk, cy + halfR);
            ctx.moveTo(cx + halfR - tk, cy + halfR); ctx.lineTo(cx + halfR, cy + halfR); ctx.lineTo(cx + halfR, cy + halfR - tk);
            ctx.stroke();
            if (isHero && slamTail > 0.45) {
              drawDiamondStarburst(ctx, cx, cy, box.fontSizePx * 0.42, slamTail * p.tuning.glow, pal.accentHex, 8);
            }
            ctx.restore();
          }
        }
      }

      ctx.restore(); // end activeRoom
      ctx.restore(); // end camera world

      // Layer 3 (1.28x Foreground Parallax): Subtle floating architectural dust sparks
      if (p.particlesEnabled !== false) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const pCount = Math.max(8, Math.round(18 * p.tuning.density));
        for (let k = 0; k < pCount; k++) {
          const px = ((hashUnit(k * 17.3 + 3) * w + timeSec * (24 + k * 2) * (k % 2 === 0 ? 1 : -1)) % w + w) % w;
          const py = ((hashUnit(k * 29.7 + 9) * h - timeSec * (14 + k)) % h + h) % h;
          ctx.fillStyle = hexToRgba(k % 3 === 0 ? pal.accentHex : '#d8eeff', (0.18 + chorusBoost * 0.22) * p.tuning.glow);
          ctx.fillRect(px, py, 2.2, 2.2);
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
      data-testid="stage-mode-monolith-atlas-overdrive"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
