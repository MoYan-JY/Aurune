// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { createSeededRng } from '../../core/layoutPacker';
import { SpringCameraRig } from '../../core/springCameraRig';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import {
  clamp01,
  easeOutBack,
  easeOutExpo,
  generatePointCloudSolid,
  smoothstep,
  type Point3D,
  type PointSolidKind,
} from './cinemaModeKernels';
import {
  buildCinemaPalette,
  drawSoftLuminousText,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';

interface TunnelSolidInstance {
  kind: PointSolidKind;
  x: number;
  y: number;
  baseZ: number;
  scale: number;
  rotSpeedX: number;
  rotSpeedY: number;
  phase: number;
}

/**
 * Cinema Stage Mode 12: `pointcloud_tunnel` (点阵穹廊)
 * Original Aurune holographic star-corridor & kinetic typography theatre:
 * - Deep celestial nebula + receding hexagonal holographic portal frames + dual-wing 3D point-cloud solids
 * - Zero text overlap: outgoing phrase runs a crisp 420ms exit choreography before vanishing;
 *   next preview sits cleanly on a dedicated lower horizon rail
 * - 4 distinct rotating entrance & exit choreographies (Kerning Converge/Scatter, Aperture Split/Lift,
 *   Harmonic Wave Cascade, Prism Depth Focus/Dissolve) synced to real vocal-onset `activeCharFloat`.
 */
export const PointcloudTunnelMode: React.FC<StageModeRendererProps> = (props) => {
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
    const camera = new SpringCameraRig('smooth');
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let lastTrackId = '';
    let lastLineIdx = -999;
    let lineEnterSec = 0;
    let beatTravelAccum = 0;
    let beatSpinAccum = 0;
    let smoothBeat = 0;
    let smoothSnare = 0;
    let outgoingLine: { text: string; idx: number; exitStartSec: number } | null = null;
    let rafId = 0;

    // Reusable point-cloud solid geometries (Zero-GC infinite tunnel pool)
    const density = props.qualityTier === 'eco' ? 4 : props.qualityTier === 'balanced' ? 5 : 6;
    const solidsMap: Record<PointSolidKind, Point3D[]> = {
      cube: generatePointCloudSolid('cube', density),
      cylinder: generatePointCloudSolid('cylinder', density),
      pyramid: generatePointCloudSolid('pyramid', density),
    };

    // Distant deep-space starfield streaks for parallax warp feel
    const starRng = createSeededRng(20261212);
    const warpStars = Array.from({ length: 72 }, () => ({
      angle: starRng() * Math.PI * 2,
      radius: 180 + starRng() * 760,
      baseZ: starRng() * 2400,
      tint: starRng() > 0.5,
    }));

    const kinds: PointSolidKind[] = ['cube', 'pyramid', 'cylinder'];
    const tunnelDepth = 2400;
    const instances: TunnelSolidInstance[] = [];
    for (let pair = 0; pair < 6; pair++) {
      const k = kinds[pair % kinds.length];
      const z = 260 + pair * (tunnelDepth / 6);
      const laneX = 480 + (pair % 3) * 145;
      const laneY = ((pair % 3) - 1) * 150;
      for (const side of [-1, 1]) {
        instances.push({
          kind: k,
          x: side * laneX,
          y: laneY,
          baseZ: z,
          scale: 68 + (pair % 2) * 22,
          rotSpeedX: 0.24 + (pair % 3) * 0.08,
          rotSpeedY: (0.32 + (pair % 2) * 0.1) * side,
          phase: pair * 1.15,
        });
      }
    }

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
      const pal = buildCinemaPalette(p.themeAccent);
      const lyricState = sampleStageModeLyrics(p, timeSec);

      const activeIdx = Math.max(0, lyricState.activeIdx);
      if (lyricState.trackId !== lastTrackId) {
        lastTrackId = lyricState.trackId;
        lastLineIdx = -999;
        lineEnterSec = timeSec;
        outgoingLine = null;
      }
      if (activeIdx !== lastLineIdx) {
        if (lastLineIdx >= 0 && lyricState.prevText) {
          outgoingLine = {
            text: lyricState.prevText,
            idx: lastLineIdx,
            exitStartSec: timeSec,
          };
        }
        lastLineIdx = activeIdx;
        lineEnterSec = timeSec;
      }

      const zStep = 540;
      const targetCamZ = activeIdx * zStep + lyricState.lineProgress * zStep * 0.22;
      camera.setTarget(
        {
          pos: [Math.sin(timeSec * 0.42) * 24, Math.cos(timeSec * 0.34) * 14, targetCamZ],
          zoom: 1,
          rollRad: Math.sin(timeSec * 0.48) * 0.032,
          mode: 'smooth',
        },
        { motion: p.motion, maxCruiseRollDeg: 5 }
      );
      const cam = camera.step(dtSec);

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const cx = w * 0.5;
      const cy = h * 0.48;
      const fov = Math.min(w, h) * 0.92;
      const cosRoll = Math.cos(cam.rollRad);
      const sinRoll = Math.sin(cam.rollRad);
      const rawBeat = Math.max(audio.beatImpulse, (audio.bassFlux ?? 0) * 0.72);
      const rawSnare = Math.max(audio.snareImpulse, (audio.energyFlux ?? 0) * 0.6);
      if (dtSec > 0) {
        const bAlpha = rawBeat > smoothBeat ? 1 - Math.exp(-dtSec / 0.048) : 1 - Math.exp(-dtSec / 0.24);
        const sAlpha = rawSnare > smoothSnare ? 1 - Math.exp(-dtSec / 0.052) : 1 - Math.exp(-dtSec / 0.22);
        smoothBeat += (rawBeat - smoothBeat) * bAlpha;
        smoothSnare += (rawSnare - smoothSnare) * sAlpha;
        beatTravelAccum += dtSec * (smoothBeat * 115 + audio.bass * 45) * Math.max(0.35, p.tuning.speed);
        beatSpinAccum += dtSec * (smoothBeat * 0.42 + smoothSnare * 0.24) * Math.max(0.35, p.tuning.speed);
      } else if (overrideTimeSec !== undefined) {
        smoothBeat = rawBeat;
        smoothSnare = rawSnare;
      }
      const beatPulse = smoothBeat;
      const snarePulse = smoothSnare;
      const travelZ = cam.pos[2] * 0.85 + timeSec * 125 + beatTravelAccum;

      // 1. Original Aurune Deep Cosmic-Cyber Portal Backdrop (Distinct from silk ribbon!)
      if (!p.transparentBg) {
        const bgGrad = ctx.createRadialGradient(cx, cy, 12, cx, cy, Math.max(w, h) * 0.78);
        bgGrad.addColorStop(0, '#131829');
        bgGrad.addColorStop(0.42, '#0a0d19');
        bgGrad.addColorStop(1, '#04050a');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, w, h);

        // Dual aurora nebula glow flanking horizon wings blooming smoothly with kicks & snare shimmer
        const leftGlow = ctx.createRadialGradient(w * 0.18, h * 0.42, 10, w * 0.18, h * 0.42, w * (0.35 + beatPulse * 0.06));
        leftGlow.addColorStop(0, hexToRgba(pal.accentHex, 0.14 + audio.bass * 0.07 + beatPulse * 0.10));
        leftGlow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = leftGlow;
        ctx.fillRect(0, 0, w, h);

        const rightGlow = ctx.createRadialGradient(w * 0.82, h * 0.56, 10, w * 0.82, h * 0.56, w * (0.35 + snarePulse * 0.05));
        rightGlow.addColorStop(0, `rgba(56, 189, 248, ${(0.11 + audio.mid * 0.06 + snarePulse * 0.09).toFixed(3)})`);
        rightGlow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = rightGlow;
        ctx.fillRect(0, 0, w, h);
      }

      // 2. Receding Holographic Hexagonal Depth Portals (breathing gently on beats!)
      ctx.save();
      const portalCount = p.qualityTier === 'eco' ? 6 : 10;
      const portalGap = tunnelDepth / portalCount;
      for (let i = 0; i < portalCount; i++) {
        const relZ = ((i * portalGap - travelZ) % tunnelDepth + tunnelDepth) % tunnelDepth;
        if (relZ < 110 || relZ > tunnelDepth - 80) continue;
        const persp = fov / relZ;
        const rad = (520 + beatPulse * 28 + audio.bass * 12) * persp;
        if (rad > Math.max(w, h) * 1.4) continue;
        const alpha = smoothstep(110, 420, relZ) * (1 - smoothstep(tunnelDepth * 0.52, tunnelDepth - 80, relZ));
        const rot = cam.rollRad * 0.6 + i * 0.12 + timeSec * 0.06 + beatSpinAccum * 0.08;
        ctx.strokeStyle = i % 2 === 0
          ? hexToRgba(pal.accentHex, alpha * (0.28 + beatPulse * 0.24))
          : `rgba(125, 211, 252, ${(alpha * (0.22 + snarePulse * 0.18)).toFixed(3)})`;
        ctx.lineWidth = Math.max(0.8, Math.min(2.6, persp * (1.8 + beatPulse * 0.65)));
        ctx.beginPath();
        for (let v = 0; v <= 6; v++) {
          const a = rot + (v / 6) * Math.PI * 2;
          const vx = cx + Math.cos(a) * rad;
          const vy = cy + Math.sin(a) * rad * 0.72;
          if (v === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.stroke();
      }
      ctx.restore();

      // 3. Warp Star Streaks & Dual-Wing 3D Point-Cloud Geometric Solids (comfortable groove pulse!)
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      const starLimit = p.qualityTier === 'eco' ? 32 : warpStars.length;
      const starTailLen = 75 + beatPulse * 68 + audio.bass * 24;
      for (let s = 0; s < starLimit; s++) {
        const st = warpStars[s];
        const relZ = ((st.baseZ - travelZ * 1.35) % tunnelDepth + tunnelDepth) % tunnelDepth;
        if (relZ < 90 || relZ > tunnelDepth - 100) continue;
        const p1 = fov / relZ;
        const p2 = fov / (relZ + starTailLen);
        const radBeat = st.radius * (1 + beatPulse * 0.03);
        const wx = Math.cos(st.angle) * radBeat - cam.pos[0] * 0.4;
        const wy = Math.sin(st.angle) * radBeat * 0.72 - cam.pos[1] * 0.4;
        const alpha = smoothstep(90, 320, relZ) * (1 - smoothstep(tunnelDepth * 0.5, tunnelDepth - 100, relZ));
        ctx.strokeStyle = st.tint
          ? hexToRgba(pal.accentHex, Math.min(1, alpha * (0.50 + beatPulse * 0.28)))
          : `rgba(214, 236, 255, ${Math.min(1, alpha * (0.46 + snarePulse * 0.26)).toFixed(3)})`;
        ctx.lineWidth = Math.max(0.8, p1 * (1.1 + beatPulse * 0.42));
        ctx.beginPath();
        ctx.moveTo(cx + wx * p1, cy + wy * p1);
        ctx.lineTo(cx + wx * p2, cy + wy * p2);
        ctx.stroke();
      }

      const solidBeatScale = 1 + beatPulse * 0.12 + audio.bass * 0.06;
      for (const inst of instances) {
        const relZ = ((inst.baseZ - travelZ) % tunnelDepth + tunnelDepth) % tunnelDepth;
        if (relZ < 110 || relZ > tunnelDepth - 80) continue;
        const depthFog = smoothstep(110, 380, relZ) * (1 - smoothstep(tunnelDepth * 0.56, tunnelDepth - 80, relZ));
        if (depthFog <= 0.02) continue;

        const pts = solidsMap[inst.kind];
        const rx = timeSec * inst.rotSpeedX + beatSpinAccum * 0.22 + inst.phase;
        const ry = timeSec * inst.rotSpeedY + beatSpinAccum * 0.28 * (inst.rotSpeedY >= 0 ? 1 : -1) + inst.phase * 0.7;
        const cxR = Math.cos(rx);
        const sxR = Math.sin(rx);
        const cyR = Math.cos(ry);
        const syR = Math.sin(ry);
        const liveScale = inst.scale * solidBeatScale;

        ctx.fillStyle = `rgba(232, 242, 255, ${Math.min(1, depthFog * (0.60 + beatPulse * 0.26 + snarePulse * 0.12)).toFixed(3)})`;
        for (let i = 0; i < pts.length; i++) {
          const pt = pts[i];
          const x1 = pt.x * cyR - pt.z * syR;
          const z1 = pt.x * syR + pt.z * cyR;
          const y2 = pt.y * cxR - z1 * sxR;
          const z2 = pt.y * sxR + z1 * cxR;

          const wx = inst.x + x1 * liveScale - cam.pos[0];
          const wy = inst.y + y2 * liveScale - cam.pos[1];
          const wz = relZ + z2 * liveScale;
          if (wz < 45) continue;

          const persp = fov / wz;
          const sx = wx * persp;
          const sy = wy * persp;
          const px = cx + sx * cosRoll - sy * sinRoll;
          const py = cy + sx * sinRoll + sy * cosRoll;
          const dotR = Math.max(1.2, Math.min(3.8, persp * (1.7 + beatPulse * 0.65 + snarePulse * 0.28)));
          ctx.fillRect(px - dotR * 0.5, py - dotR * 0.5, dotR, dotR);
        }
      }
      ctx.restore();

      // 4. Non-Overlapping Original Aurune Kinetic Typography (4 Rotating Enter/Exit Choreographies!)
      if (p.showLyrics) {
        const baseFont = Math.round(Math.min(w, h) * 0.078 * p.tuning.fontScale);
        const reduced = p.motion < 0.25;

        // A) Outgoing Line Rapid Clean Exit Choreography (lasts 420ms -> vanishes cleanly, ZERO overlap!)
        if (outgoingLine && !reduced) {
          const exitT = clamp01((timeSec - outgoingLine.exitStartSec) / 0.42);
          if (exitT < 0.99) {
            const exitStyle = outgoingLine.idx % 4;
            const chars = Array.from(outgoingLine.text);
            const alphaOut = (1 - exitT) * (1 - exitT) * 0.72;
            ctx.save();
            ctx.font = `800 ${baseFont}px ${lyricState.fontCss}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const totalW = ctx.measureText(outgoingLine.text).width;
            const fit = Math.min(1, (w * 0.78) / Math.max(1, totalW));
            ctx.translate(cx, cy);
            ctx.scale(fit, fit);

            let cursorX = -totalW * 0.5;
            for (let c = 0; c < chars.length; c++) {
              const cw = ctx.measureText(chars[c]).width;
              const charMid = cursorX + cw * 0.5;
              const relNorm = chars.length > 1 ? c / (chars.length - 1) - 0.5 : 0;
              let dx = 0;
              let dy = 0;
              let sc = 1;
              if (exitStyle === 0) {
                // Scatter outward into space
                dx = relNorm * exitT * 260;
                dy = -exitT * 85 - Math.abs(relNorm) * exitT * 45;
                sc = 1 + exitT * 0.28;
              } else if (exitStyle === 1) {
                // Lift through upper aperture
                dy = -exitT * 145;
                sc = 1 - exitT * 0.22;
              } else if (exitStyle === 2) {
                // Diagonal cascade drift right-downward
                const delay = clamp01(exitT * 1.4 - (c / Math.max(1, chars.length)) * 0.35);
                dx = delay * 90;
                dy = delay * 115;
                sc = 1 - delay * 0.2;
              } else {
                // Zoom dissolve toward viewer
                dx = charMid * exitT * 0.55;
                dy = -exitT * 40;
                sc = 1 + exitT * 0.48;
              }
              ctx.save();
              ctx.translate(charMid + dx, dy);
              ctx.scale(sc, sc);
              ctx.fillStyle = `rgba(220, 232, 250, ${alphaOut.toFixed(3)})`;
              ctx.fillText(chars[c], 0, 0);
              ctx.restore();
              cursorX += cw;
            }
            ctx.restore();
          } else {
            outgoingLine = null;
          }
        }

        // B) Active Hero Line locked 1:1 to CanonicalCharTimeline `charStates`
        const charStates = lyricState.charStates;
        const chars =
          charStates.length > 0
            ? charStates.map((cs) => cs.char)
            : Array.from(lyricState.activeText.trim() || lyricState.trackTitle);
        const text = chars.join('');
        const enterAge = Math.max(0, timeSec - lineEnterSec);
        const enterStyle = activeIdx % 4;

        ctx.save();
        ctx.font = `900 ${baseFont}px ${lyricState.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const totalW = ctx.measureText(text).width;
        const fitScale = Math.min(1, (w * 0.78) / Math.max(1, totalW));

        ctx.translate(cx, cy);
        ctx.scale(fitScale, fitScale);

        // Clean aperture clip for Style 1 (Iris Split Reveal)
        if (enterStyle === 1 && !reduced && enterAge < 0.52) {
          const iris = easeOutExpo(enterAge / 0.52);
          const halfSpan = (totalW * 0.58 + 80) * iris;
          ctx.beginPath();
          ctx.rect(-halfSpan, -baseFont * 1.4, halfSpan * 2, baseFont * 2.8);
          ctx.clip();
        }

        let cursorX = -totalW * 0.5;
        let reticleX = 0;
        let reticleY = -baseFont * 0.74;

        for (let c = 0; c < chars.length; c++) {
          const cw = ctx.measureText(chars[c]).width;
          const baseCharX = cursorX + cw * 0.5;
          const relNorm = chars.length > 1 ? c / (chars.length - 1) - 0.5 : 0;
          const charDelay = c * 0.032;
          const charEnterT = reduced ? 1 : clamp01((enterAge - charDelay) / 0.44);
          const enterEase = easeOutExpo(charEnterT);

          let dx = 0;
          let dy = 0;
          let sc = 1;
          let charAlpha = 1;

          if (!reduced && charEnterT < 1) {
            if (enterStyle === 0) {
              // 0: Kinetic Kerning Converge from outer wings
              dx = relNorm * (1 - enterEase) * 240;
              sc = 0.84 + 0.16 * enterEase;
              charAlpha = enterEase;
            } else if (enterStyle === 1) {
              // 1: Aperture Split Reveal with slight horizontal push
              dx = relNorm * (1 - enterEase) * 55;
              charAlpha = clamp01(enterEase * 1.25);
            } else if (enterStyle === 2) {
              // 2: Harmonic Wave Cascade rising with spring bounce
              const spring = easeOutBack(charEnterT, 1.35);
              dy = (1 - spring) * 68;
              sc = 0.78 + 0.22 * clamp01(spring);
              charAlpha = clamp01(charEnterT * 1.4);
            } else {
              // 3: Prism Depth Focus landing smoothly from far Z
              sc = 0.55 + 0.45 * enterEase;
              dy = (1 - enterEase) * -32;
              charAlpha = enterEase;
            }
          }

          // Exact vocal-onset per-character kinetic lift & luminous pop from CanonicalCharTimeline
          const cs = charStates[c];
          const charProg = cs ? cs.progress01 : 0;
          const isActiveChar = Boolean(cs?.isActive);
          const isSung = Boolean(cs && (cs.isSung || cs.progress01 >= 0.04));
          const vocalLift = isActiveChar ? -8 * Math.sin(clamp01(charProg) * Math.PI * 0.75 + 0.25) : isSung ? -2 : 0;
          const vocalScale = isActiveChar ? 1.12 + audio.beatImpulse * 0.04 : 1;

          const fx = baseCharX + dx;
          const fy = dy + vocalLift;
          if (isActiveChar) {
            reticleX = fx;
            reticleY = fy - baseFont * 0.76;
          }

          ctx.save();
          ctx.translate(fx, fy);
          ctx.scale(sc * vocalScale, sc * vocalScale);
          // Subtle dark shadow contour for guaranteed legibility
          ctx.strokeStyle = `rgba(4, 6, 14, ${(0.62 * charAlpha).toFixed(3)})`;
          ctx.lineWidth = 3;
          ctx.strokeText(chars[c], 0, 0);

          drawSoftLuminousText(ctx, chars[c], 0, 0, {
            color: isActiveChar ? '#ffffff' : isSung ? '#f4f7ff' : 'rgba(188, 202, 228, 0.44)',
            glowColor: isActiveChar ? hexToRgba(pal.accentHex, 0.96) : 'rgba(125, 211, 252, 0.65)',
            glowStrength: (isActiveChar ? 1.35 : isSung ? 0.42 : 0) * p.tuning.glow,
            alpha: charAlpha,
          });
          ctx.restore();
          cursorX += cw;
        }

        // Orbiting micro-diamond vocal anchor reticle floating cleanly above active syllable
        ctx.save();
        ctx.translate(reticleX, reticleY);
        ctx.rotate(Math.PI * 0.25 + timeSec * 1.6);
        ctx.fillStyle = hexToRgba(pal.accentHex, 0.9);
        ctx.fillRect(-5, -5, 10, 10);
        ctx.restore();
        ctx.restore();

        // C) Next Preview Line on Dedicated Lower Horizon Rail (NEVER overlaps hero text!)
        if (lyricState.nextText) {
          ctx.save();
          const nextY = h * (w < h * 0.92 ? 0.61 : 0.76);
          const nextFont = Math.max(15, Math.round(Math.min(w, h) * 0.025));
          ctx.font = `500 ${nextFont}px ${lyricState.fontCss}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = 'rgba(206, 222, 248, 0.48)';
          ctx.fillText(`NEXT  ·  ${lyricState.nextText}`, cx, nextY, w * 0.74);
          ctx.restore();
        }
      }

      ctx.restore();
      if (p.surface !== 'video_export' && overrideTimeSec === undefined) {
        rafId = requestAnimationFrame((ts) => renderFrame(ts));
      }
    };

    const onExportFrame = (ev: Event) => {
      const detail = (ev as CustomEvent<{ timeMs?: number }>).detail;
      if (detail && typeof detail.timeMs === 'number') {
        renderFrame(detail.timeMs, detail.timeMs / 1000);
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
