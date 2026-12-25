// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { SpringCameraRig } from '../../core/springCameraRig';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { buildPosterAtlasWall, clamp01, type PosterAtlasClusterNode } from './cinemaModeKernels';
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
import { SceneAtmosphere } from './sceneAtmosphere';

/**
 * Cinema Stage Mode 09: `poster_atlas_wall` (巨幕诗墙)
 * High-energy kinetic magazine poster wall:
 * - Snappy spring whip-pan camera with alternating Dutch roll tilt & rhythmic beat-zoom punch
 * - Per-character spring bounce pop ("一个字一个字地往外蹦") synced directly to real vocal onset (`activeCharFloat`)
 * - Vibrant accent highlight underline sweep + kinetic burst ticks + parallax wireframe stars & orbital arcs
 * - Full pause-freeze & deterministic video export.
 */
export const PosterAtlasWallMode: React.FC<StageModeRendererProps> = (props) => {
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
    const atmosphere = new SceneAtmosphere('brickWall');
    const camera = new SpringCameraRig('bouncy');
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let cachedAtlasKey = '';
    let atlasNodes: PosterAtlasClusterNode[] = [];
    let rafId = 0;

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
      const pal = buildCinemaPalette(p.themeAccent);
      const lyricState = sampleStageModeLyrics(p, timeSec);

      const atlasKey = `${lyricState.lines.length}:${lyricState.trackTitle}:${lyricState.trackArtist}`;
      if (atlasKey !== cachedAtlasKey) {
        cachedAtlasKey = atlasKey;
        const srcLines =
          lyricState.lines.length > 0
            ? lyricState.lines
            : [{ text: lyricState.trackTitle }, { text: lyricState.trackArtist }];
        atlasNodes = buildPosterAtlasWall(srcLines, [
          `演：${lyricState.trackArtist}`,
          lyricState.trackAlbum ? `辑：${lyricState.trackAlbum}` : '',
        ]);
      }

      const activeIdx = Math.max(0, lyricState.activeIdx);
      const activeNode =
        atlasNodes.find((n) => !n.isPullQuote && n.lineIndex === activeIdx) ?? atlasNodes[0];

      // Energetic dynamic camera: whip-pan across clusters + subtle alternating Dutch roll + punchy beat zoom!
      const motionActive = p.motion > 0.2 ? 1 : 0;
      const activeCharsLen = Math.max(1, Array.from(activeNode?.text || '').length);
      const activeProgress = clamp01(lyricState.activeCharFloat / activeCharsLen);
      const driftX = (activeProgress - 0.35) * 95 * motionActive + Math.sin(timeSec * 0.42) * 26 * motionActive;
      const driftY = Math.cos(timeSec * 0.36) * 14 * motionActive;
      const targetRoll = ((activeIdx % 2 === 0 ? 1 : -1) * 0.036 + Math.sin(timeSec * 0.7) * 0.012) * motionActive;

      if (activeNode) {
        const isPortrait = w < h * 0.92;
        const centerOffsetX = isPortrait ? 0 : 205;
        const baseZoom = isPortrait
          ? Math.min(w / 920, h / 780)
          : Math.min(w, h) / 735;
        camera.setTarget(
          {
            pos: [activeNode.worldX + centerOffsetX + driftX * (isPortrait ? 0.35 : 1), activeNode.worldY + driftY, 0],
            // Keep lyric camera zoom rock-steady (beat energy expresses on wireframe stars & glow without shaking text!)
            zoom: Math.max(0.24, baseZoom * (1.02 + audio.chorusEnergy * 0.02)),
            rollRad: isPortrait ? targetRoll * 0.45 : targetRoll,
            mode: 'bouncy',
          },
          { motion: p.motion }
        );
      }
      let cam = camera.step(dtSec > 0 ? dtSec : 0.0001);
      if (dtSec <= 0) {
        // When user seeks or switches tracks while paused, snap camera cleanly to the sought line
        for (let step = 0; step < 14; step++) {
          cam = camera.step(0.12);
        }
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 1. Liquid Silk Backdrop
      atmosphere.paint(ctx, {
        w,
        h,
        timeSec,
        effectiveMs: lyricState.effectiveMs,
        accentHex: pal.accentHex,
        lineIndex: lyricState.activeIdx,
        states: p.showLyrics ? lyricState.charStates : [],
        transparentBg: p.transparentBg,
        bass: audio.bass,
        glow: p.tuning.glow,
        motion: p.motion,
      });

      // 3. Full-Song Spatial Typography Wall + Energetic Per-Character Spring Pop!
      if (p.showLyrics) {
        const basePx = Math.round(46 * p.tuning.fontScale);
        ctx.save();
        ctx.translate(w * 0.5, h * 0.5);
        ctx.rotate(cam.rollRad);
        ctx.scale(cam.zoom, cam.zoom);
        ctx.translate(-cam.pos[0], -cam.pos[1]);

        for (const node of atlasNodes) {
          // The wall itself is the background now; big quotes behind the lyric only made it hard to read
          if (node.isPullQuote) continue;
          if (
            Math.abs(node.worldX - cam.pos[0]) > w / Math.max(0.3, cam.zoom) + 920 ||
            Math.abs(node.worldY - cam.pos[1]) > h / Math.max(0.3, cam.zoom) + 540
          ) {
            continue;
          }

          const sz = Math.round(basePx * node.fontScale);
          const isActiveLine = !node.isPullQuote && node.lineIndex === activeIdx;

          ctx.save();
          ctx.font = `800 ${sz}px ${lyricState.fontCss}`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';

          if (isActiveLine) {
            // Energetic character-by-character spring pop locked 1:1 to CanonicalCharTimeline `charStates`!
            const charStates = lyricState.charStates;
            const chars = charStates.length > 0 ? charStates.map((cs) => cs.char) : Array.from(node.text);
            let cx = node.worldX;
            const totalW = ctx.measureText(chars.join('')).width;

            // Kinetic accent underline ribbon sweeping pixel-accurately beneath exact active `charStates[c]`!
            let ribbonSweepPx = 0;
            for (let c = 0; c < chars.length; c++) {
              const cw = ctx.measureText(chars[c]).width;
              const cs = charStates[c];
              if (!cs || cs.progress01 <= 0) break;
              ribbonSweepPx += cw * clamp01(cs.progress01);
              if (cs.progress01 < 0.999) break;
            }
            const ribbonGrad = ctx.createLinearGradient(node.worldX, 0, node.worldX + Math.max(1, totalW), 0);
            ribbonGrad.addColorStop(0, hexToRgba(pal.accentHex, 0.25));
            ribbonGrad.addColorStop(0.85, hexToRgba(pal.accentHex, 0.92));
            ribbonGrad.addColorStop(1, '#ffffff');
            ctx.fillStyle = ribbonGrad;
            ctx.fillRect(node.worldX, node.worldY + sz * 0.62, Math.min(totalW, ribbonSweepPx), 4.5);

            for (let c = 0; c < chars.length; c++) {
              const ch = chars[c];
              const cw = ctx.measureText(ch).width;
              const cs = charStates[c];
              const isSung = Boolean(cs && (cs.isSung || cs.progress01 > 0.005));
              const isCaret = Boolean(cs?.isActive);

              // Spring-overshoot bounce right as each individual character triggers!
              let popScale = 1.0;
              let popOffsetY = 0;
              let popTiltRad = 0;
              if (isSung && cs) {
                const age = Math.min(1.8, Math.max(0, (lyricState.effectiveMs - cs.startMs) / 420));
                // A small hop that settles softly
                const springWave = Math.exp(-age * 4.2) * Math.sin(age * 11.5);
                const impactKick = Math.exp(-age * 6.5);
                popScale = 1.0 + impactKick * 0.1 + springWave * 0.03 + (isCaret ? 0.04 : 0);
                popOffsetY = -impactKick * sz * 0.1 + springWave * sz * 0.02;
                popTiltRad = ((c % 2 === 0 ? 1 : -1) * impactKick * 0.03) * motionActive;
              } else {
                // Waiting characters sit slightly recessed & poised to spring up
                popScale = 0.96;
                popOffsetY = sz * 0.08;
              }

              atmosphere.mark(ctx, c, cx + cw * 0.5, node.worldY, sz);
              ctx.save();
              ctx.translate(cx + cw * 0.5, node.worldY + popOffsetY);
              ctx.rotate(popTiltRad);
              ctx.scale(popScale, popScale);

              if (isCaret) {
                // Kinetic glowing accent badge behind the live popping syllable + radial flash
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                const glowGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, sz * 0.95);
                glowGrad.addColorStop(0, hexToRgba(pal.accentHex, 0.68));
                glowGrad.addColorStop(0.55, hexToRgba(pal.accentHex, 0.22));
                glowGrad.addColorStop(1, 'rgba(255,255,255,0)');
                ctx.fillStyle = glowGrad;
                ctx.beginPath();
                ctx.arc(0, 0, sz * 0.95, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();

                ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
                ctx.beginPath();
                ctx.roundRect(-cw * 0.55 - 3, -sz * 0.58, cw * 1.1 + 6, sz * 1.16, 8);
                ctx.fill();

                ctx.fillStyle = '#141210';
                ctx.textAlign = 'center';
                ctx.fillText(ch, 0, 0);
              } else {
                ctx.textAlign = 'center';
                drawSoftLuminousText(ctx, ch, 0, 0, {
                  color: isSung ? '#ffffff' : 'rgba(232, 236, 244, 0.3)',
                  glowColor: hexToRgba(pal.accentHex, 0.85),
                  glowStrength: isSung ? 0.52 * p.tuning.glow : 0,
                  alpha: isSung ? 1 : 0.62,
                });
              }
              ctx.restore();
              cx += cw;
            }
          } else {
            // Surrounding context lines softly dimmed so hero line explodes with clarity
            const distLines = Math.abs(node.lineIndex - activeIdx);
            const alpha = node.lineIndex < 0 ? 0.42 : clamp01(0.3 - distLines * 0.08);
            ctx.fillStyle = `rgba(236, 236, 232, ${Math.max(0.08, alpha).toFixed(3)})`;
            ctx.fillText(node.text, node.worldX, node.worldY);
          }
          ctx.restore();
        }
        ctx.restore();

        drawCinemaWhisperPreview(ctx, w, h, lyricState.nextText, lyricState.fontCss, 0.24);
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
