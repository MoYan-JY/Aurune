// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { resizeCanvasToParent } from '../backgrounds/bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from './lyricLayerTypes';
import {
  AudioEnvelopeFilter,
  GlyphAtlasPool,
  SpringCameraRig,
  evaluateTokenStates,
  fitCameraToBBox,
  packLyricTokens,
  tokenizeSampledLyricState,
  type LyricToken,
  type PackedLyricLayout,
} from '../core';

const POETIC_TAGLINES = [
  '光年之外 · 声波共振',
  '星海一瞬 · 心跳同频',
  '夜色如墨 · 词句生辉',
  '频率校准 · 沉浸无界',
];

const HUD_FONT_FAMILY = '"Noto Sans SC", "Microsoft YaHei", sans-serif';

/**
 * lyric_kinetic_hud — Aurune 「高燃星标 HUD」
 * Powered by the Phase 0 Stage Core (`lyricTokenEngine`, `layoutPacker`, `springCameraRig`,
 * `audioEnvelopeFilter`, `glyphAtlasPool`):
 * - Zero 60Hz React setState, zero `ctx.shadowBlur`
 * - Deterministic 90° H/V interlocking BBox packing + hollow giant-text echo + 1px HUD anchors
 * - Per-token 200ms transient RGB chromatic aberration + 260ms anticipation pre-placement
 * - Preserves lyric/camera/audio state across hot-swapped orthogonal backgrounds with zero flicker
 */
export const KineticHudLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const audioFilter = new AudioEnvelopeFilter();
    const cameraRig = new SpringCameraRig('smooth');
    const glyphPool = new GlyphAtlasPool({ maxEntries: 64 });

    let rafId = 0;
    let simSec = 0;
    let hudAlpha = 1;
    let lastTs = performance.now();

    let cachedLineKey = '';
    let cachedTokens: LyricToken[] = [];
    let cachedLayout: PackedLyricLayout | null = null;
    let beatArmed = true;
    let lastBeatImpulseSec = -10;
    let lastViewportW = 0;
    let lastViewportH = 0;

    const renderFrame = (forcedSec?: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const p = latestRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'typography');
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const now = performance.now();
      const dt = forcedSec !== undefined ? 1 / 60 : Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const reducedMotion = p.qualityTier === 'still' || p.motion <= 0.2;
      const motionFactor = p.qualityTier === 'still' ? 0 : Math.max(0.15, p.motion);
      simSec = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? simSec + dt * motionFactor : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);

      const stems = forcedSec !== undefined ? null : p.sampleStemEnergies();
      const audio = audioFilter.update({
        timeSec: t,
        dtSec: dt,
        bpm: p.bpm,
        chorusEnergy: p.chorusEnergy,
        stems,
        deterministicSynthetic: forcedSec !== undefined || p.surface === 'video_export',
      });

      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);
      const cx = width * 0.5;
      const cy = height * 0.5;

      // 1. Pooled geometric HUD ornaments: wireframe flower + comet ripple driven by StageAudioFrame
      ctx.save();
      ctx.translate(cx, cy);
      ctx.strokeStyle = hexToRgba(ink.accent, 0.22 + audio.beatImpulse * 0.22);
      ctx.lineWidth = 0.9;
      const petalR = Math.min(width, height) * (0.22 + audio.subBass * 0.035 + audio.chorusEnergy * 0.045);
      const petalCount = p.qualityTier === 'eco' ? 4 : 6;
      for (let k = 0; k < petalCount; k++) {
        ctx.save();
        ctx.rotate((k / petalCount) * Math.PI * 2 + t * (reducedMotion ? 0.03 : 0.14));
        ctx.beginPath();
        ctx.ellipse(petalR * 0.42, 0, petalR * 0.42, petalR * 0.16, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Beat-phase locked ripple ring
      const rippleR = Math.min(width, height) * (0.14 + audio.beatPhase * 0.34);
      ctx.strokeStyle = hexToRgba(ink.accent, (1 - audio.beatPhase) * 0.34);
      ctx.beginPath();
      ctx.arc(0, 0, rippleR, 0, Math.PI * 2);
      ctx.stroke();

      // Orbiting comet dot with tail
      if (p.qualityTier !== 'eco') {
        const cometAng = t * (reducedMotion ? 0.35 : 1.35);
        const cometR = Math.min(width, height) * 0.32;
        for (let tail = 0; tail < 10; tail++) {
          const a = cometAng - tail * 0.065;
          ctx.fillStyle = hexToRgba(ink.accent, (1 - tail / 10) * 0.62);
          ctx.beginPath();
          ctx.arc(Math.cos(a) * cometR, Math.sin(a) * cometR * 0.62, 2.6 - tail * 0.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // 2. Top-left poetic HUD tagline & telemetry readout (clears Cinema Dock & smoothly fades in immersive mode)
      const targetHudAlpha = p.chromeVisible === false ? 0 : 1;
      hudAlpha =
        forcedSec !== undefined
          ? targetHudAlpha
          : hudAlpha + (targetHudAlpha - hudAlpha) * (1 - Math.exp(-dt * 7.5));
      if (hudAlpha > 0.01) {
        const tagline = POETIC_TAGLINES[Math.floor(t / 8) % POETIC_TAGLINES.length];
        ctx.save();
        ctx.globalAlpha = hudAlpha;
        ctx.font = `500 12px "Noto Sans SC", monospace`;
        ctx.textAlign = 'left';
        ctx.fillStyle = hexToRgba(ink.primary, 0.74);
        ctx.fillText(`// ${tagline}`, 34, 80);
        ctx.fillStyle = hexToRgba(ink.accent, 0.84);
        ctx.fillText(
          `BPM ${Math.round(audio.bpm)} · VOCAL ${Math.round(audio.vocal * 100)}% · ENERGY ${Math.round(
            (0.32 + audio.chorusEnergy * 0.68) * 100
          )}%`,
          34,
          98
        );
        ctx.restore();
      }

      if (!p.showLyrics) {
        ctx.restore();
        return;
      }

      // 3. Tokenize & deterministically pack active lyric line (cached per line & base hero font size)
      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const fsScale = p.fontScale ?? 1;
      const baseHeroPx = Math.round(Math.min(138, Math.max(54, width * 0.078)) * fsScale);
      const hudFont = sampled.fontCss || HUD_FONT_FAMILY;
      const lineKey = `${sampled.activeIdx}|${sampled.activeText}|${baseHeroPx}|${sampled.timingRev}|${sampled.fontKey}`;

      const lineChanged = lineKey !== cachedLineKey || !cachedLayout;
      if (lineChanged) {
        cachedLineKey = lineKey;
        cachedTokens = tokenizeSampledLyricState(sampled, { chorusEnergy: audio.chorusEnergy });
        cachedLayout = packLyricTokens(cachedTokens, {
          lineIndex: Math.max(0, sampled.activeIdx),
          lineText: sampled.activeText,
          baseHeroFontPx: baseHeroPx,
          fontFamily: hudFont,
          allowVertical: true,
        });

        const fit = fitCameraToBBox(cachedLayout.unionBBox, width, height, 0.68);
        const dutchSign = (cachedLayout.seed & 1) === 0 ? 1 : -1;
        const targetRollRad =
          audio.chorusEnergy > 0.55 ? dutchSign * ((5.5 * Math.PI) / 180) : dutchSign * ((1.8 * Math.PI) / 180);

        cameraRig.setTarget(
          {
            pos: fit.targetPos,
            zoom: fit.targetZoom,
            rollRad: targetRollRad,
            mode: audio.chorusEnergy > 0.6 ? 'bouncy' : 'smooth',
          },
          { reducedMotion, motion: p.motion }
        );
        if (forcedSec !== undefined) {
          cameraRig.snapToTarget();
        }
        lastViewportW = width;
        lastViewportH = height;
      } else if (cachedLayout && (width !== lastViewportW || height !== lastViewportH)) {
        // Re-fit zoom only when viewport dimensions actually change
        lastViewportW = width;
        lastViewportH = height;
        const fit = fitCameraToBBox(cachedLayout.unionBBox, width, height, 0.68);
        cameraRig.setTarget(
          { pos: fit.targetPos, zoom: fit.targetZoom },
          { reducedMotion, motion: p.motion }
        );
      }

      // Trigger subtle spring zoom punch on fresh kick transient (hysteresis + 480ms cooldown prevents audio tremor!)
      if (audio.beatImpulse < 0.42) {
        beatArmed = true;
      } else if (beatArmed && audio.beatImpulse > 0.72 && t - lastBeatImpulseSec >= 0.48 && !reducedMotion) {
        beatArmed = false;
        lastBeatImpulseSec = t;
        cameraRig.applyImpulse({ zoomVel: 0.16 + audio.chorusEnergy * 0.12 }, { reducedMotion, motion: p.motion });
      }

      const cam = cameraRig.step(dt, { reducedMotion, motion: p.motion });
      const layout = cachedLayout;
      if (!layout || layout.boxes.length === 0) {
        ctx.restore();
        return;
      }

      const tokenStates = evaluateTokenStates(cachedTokens, sampled.effectiveMs, 260);
      const hasTrans = Boolean(sampled.translation);
      const transOffsetY = hasTrans ? -14 : 0;

      // Apply 2.5D virtual camera transform
      ctx.save();
      ctx.translate(cx, cy + transOffsetY);
      ctx.rotate(cam.rollRad);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.pos[0], -cam.pos[1]);

      // 3a. Hollow giant-text echo behind primary hero (no shadowBlur!)
      if (layout.echoAnchor && p.qualityTier !== 'eco') {
        const echo = layout.echoAnchor;
        ctx.save();
        ctx.translate(echo.x, echo.y);
        ctx.rotate(echo.rotationRad);
        ctx.font = `900 ${Math.round(echo.fontSizePx * echo.scale * 0.56)}px ${hudFont}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = hexToRgba(ink.accent, 0.08 + audio.chorusEnergy * 0.06);
        ctx.lineWidth = 1.4;
        ctx.strokeText(echo.text, 0, 0);
        ctx.restore();
      }

      // 3b. Render packed tokens from GlyphAtlasPool with 260ms anticipation & 200ms per-token transient RGB CA
      const cyanColor = 'rgba(38, 232, 255, 0.72)';
      const magentaColor = 'rgba(255, 58, 168, 0.72)';

      for (let i = 0; i < layout.boxes.length; i++) {
        const box = layout.boxes[i];
        const st = tokenStates[i];
        if (!st) continue;

        const isActivated = st.isActive || st.isSung;
        // 25%–38% anticipation visibility before startMs; crisp full alpha on activation
        const alpha = isActivated
          ? 1.0
          : 0.24 + st.anticipationProgress * 0.16;

        // Per-token punch-in scale & transient RGB chromatic aberration decaying exponentially in ~200ms
        const sinceSec = st.sinceActivationMs >= 0 ? st.sinceActivationMs / 1000 : -1;
        const transient = sinceSec >= 0 ? Math.exp(-sinceSec / 0.085) : 0;
        const punchScale =
          !reducedMotion && sinceSec >= 0 && sinceSec < 0.28
            ? 1 + transient * (box.token.tier === 'hero' ? 0.14 : 0.08)
            : 1;
        const rgbShift =
          !reducedMotion && transient > 0.03
            ? transient * (box.token.tier === 'hero' ? 8.0 : 4.5) * (0.85 + audio.beatImpulse * 0.35)
            : 0;

        const weightNum = box.token.tier === 'hero' ? 900 : box.token.tier === 'secondary' ? 700 : 500;
        const tokenColor = isActivated ? ink.primary : ink.secondary;

        const primaryEntry = glyphPool.acquire({
          text: box.token.text,
          fontSizePx: box.fontSizePx,
          fontWeight: weightNum,
          fontFamily: hudFont,
          color: tokenColor,
          direction: box.direction,
          dpr,
        });

        ctx.save();
        ctx.translate(box.centerX, box.centerY);
        if (punchScale !== 1) ctx.scale(punchScale, punchScale);
        ctx.globalAlpha = alpha;

        // Localized transient RGB split ONLY for freshly activated token (settled tokens stay razor sharp)
        if (rgbShift > 0.45 && p.qualityTier !== 'eco') {
          const cyanEntry = glyphPool.acquire({
            text: box.token.text,
            fontSizePx: box.fontSizePx,
            fontWeight: weightNum,
            fontFamily: hudFont,
            color: cyanColor,
            direction: box.direction,
            dpr,
          });
          const magentaEntry = glyphPool.acquire({
            text: box.token.text,
            fontSizePx: box.fontSizePx,
            fontWeight: weightNum,
            fontFamily: hudFont,
            color: magentaColor,
            direction: box.direction,
            dpr,
          });

          ctx.globalAlpha = alpha * Math.min(0.82, transient * 0.9);
          ctx.drawImage(
            cyanEntry.canvas as unknown as CanvasImageSource,
            -cyanEntry.logicalWidth * 0.5 - rgbShift,
            -cyanEntry.logicalHeight * 0.5,
            cyanEntry.logicalWidth,
            cyanEntry.logicalHeight
          );
          ctx.drawImage(
            magentaEntry.canvas as unknown as CanvasImageSource,
            -magentaEntry.logicalWidth * 0.5 + rgbShift,
            -magentaEntry.logicalHeight * 0.5,
            magentaEntry.logicalWidth,
            magentaEntry.logicalHeight
          );
          ctx.globalAlpha = alpha;
        }

        ctx.drawImage(
          primaryEntry.canvas as unknown as CanvasImageSource,
          -primaryEntry.logicalWidth * 0.5,
          -primaryEntry.logicalHeight * 0.5,
          primaryEntry.logicalWidth,
          primaryEntry.logicalHeight
        );
        ctx.restore();
      }

      // 4. 1px HUD ornament anchors (viewfinder brackets, ballistic leader dot, stair-step blocks, dimension line)
      const arm = 18;
      ctx.strokeStyle = hexToRgba(ink.accent, 0.82);
      ctx.fillStyle = hexToRgba(ink.accent, 0.85);
      ctx.lineWidth = 1.5;

      for (const anchor of layout.hudAnchors) {
        if (anchor.kind === 'bracket_tl') {
          ctx.beginPath();
          ctx.moveTo(anchor.x, anchor.y + arm);
          ctx.lineTo(anchor.x, anchor.y);
          ctx.lineTo(anchor.x + arm, anchor.y);
          ctx.stroke();
        } else if (anchor.kind === 'bracket_tr') {
          ctx.beginPath();
          ctx.moveTo(anchor.x, anchor.y + arm);
          ctx.lineTo(anchor.x, anchor.y);
          ctx.lineTo(anchor.x - arm, anchor.y);
          ctx.stroke();
        } else if (anchor.kind === 'bracket_bl') {
          ctx.beginPath();
          ctx.moveTo(anchor.x, anchor.y - arm);
          ctx.lineTo(anchor.x, anchor.y);
          ctx.lineTo(anchor.x + arm, anchor.y);
          ctx.stroke();
        } else if (anchor.kind === 'bracket_br') {
          ctx.beginPath();
          ctx.moveTo(anchor.x, anchor.y - arm);
          ctx.lineTo(anchor.x, anchor.y);
          ctx.lineTo(anchor.x - arm, anchor.y);
          ctx.stroke();
        } else if (anchor.kind === 'leader_dot' && anchor.x2 !== undefined && anchor.y2 !== undefined) {
          ctx.save();
          ctx.lineWidth = 1;
          ctx.strokeStyle = hexToRgba(ink.primary, 0.5);
          ctx.beginPath();
          ctx.moveTo(anchor.x2, anchor.y2);
          ctx.lineTo(anchor.x, anchor.y);
          ctx.stroke();
          ctx.fillStyle = ink.primary;
          ctx.beginPath();
          ctx.arc(anchor.x, anchor.y, 2.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else if (anchor.kind === 'step_bar' && p.qualityTier !== 'eco') {
          ctx.save();
          for (let s = 0; s < 4; s++) {
            const sq = 5 - s * 0.9;
            ctx.fillStyle = hexToRgba(ink.accent, 0.85 - s * 0.16);
            ctx.fillRect(anchor.x, anchor.y + s * 6.5, sq, sq);
          }
          ctx.restore();
        } else if (
          anchor.kind === 'dimension_line' &&
          anchor.x2 !== undefined &&
          anchor.y2 !== undefined &&
          anchor.label
        ) {
          ctx.save();
          ctx.lineWidth = 0.8;
          ctx.strokeStyle = hexToRgba(ink.primary, 0.28);
          ctx.beginPath();
          ctx.moveTo(anchor.x, anchor.y);
          ctx.lineTo(anchor.x2, anchor.y2);
          ctx.stroke();
          ctx.font = '500 10px monospace';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'top';
          ctx.fillStyle = hexToRgba(ink.primary, 0.48);
          ctx.fillText(anchor.label, anchor.x2, anchor.y + 4);
          ctx.restore();
        }
      }

      ctx.restore(); // End camera transform

      // Optional translation line anchored cleanly below viewfinder
      if (hasTrans) {
        const transPx = Math.max(15, Math.round(Math.min(26, width * 0.02) * fsScale));
        ctx.save();
        ctx.font = `500 ${transPx}px ${hudFont}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = hexToRgba(ink.primary, 0.86);
        const transY = Math.min(height - 46, cy + layout.unionBBox.height * 0.5 * cam.zoom + 38);
        ctx.fillText(sampled.translation, cx, transY, width * 0.78);
        ctx.restore();
      }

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
      glyphPool.dispose();
    };
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="lyric-layer-kinetic-hud"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
