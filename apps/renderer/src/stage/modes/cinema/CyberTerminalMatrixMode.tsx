// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { createSeededRng } from '../../core/layoutPacker';
import { hexToRgba, parseHexRgb, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01 } from './cinemaModeKernels';
import {
  drawSoftLuminousText,
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';
import { decodeCipherText, formatHexSpectrumRow } from './v27StageKernels';

/**
 * v2.7 Cinema Stage Mode 07: `cyber_terminal_matrix` (终端协议 · 黑客矩阵)
 * - Background: Multi-pane precision hacker terminal — low-contrast matrix glyph rain,
 *   scrolling bottom hexadecimal audio spectrum stream, corner mini waveform scope bars,
 *   and system telemetry status header.
 * - Typography: Hardcore left-aligned monospace terminal stream; active lines enter via
 *   deterministic cipher scramble decode (`decodeCipherText`) + blinking block cursor
 *   + reverse-highlighted `[CHORUS // SYNC]` banner on chorus sections.
 * - VFX & Ornaments: Fine CRT scanlines, adaptive phosphor palette (emerald / amber / cyan
 *   blended from `themeAccent`), and beat-reactive packet impulse bars.
 */
export const CyberTerminalMatrixMode: React.FC<StageModeRendererProps> = (props) => {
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

    let lastTrackId = '';
    let lastLineIdx = -999;
    let lastLineChangeSec = 0;

    const rng = createSeededRng(270707);
    const rainCols = Array.from({ length: 42 }, (_, i) => ({
      colFrac: (i + 0.5) / 42,
      speed: 0.14 + rng() * 0.24,
      offset: rng(),
      len: 7 + Math.floor(rng() * 11),
      seed: Math.floor(rng() * 9999),
    }));
    const rainGlyphs = '0123456789ABCDEF<>[]{}/\\$#@%*+-=AURUNE';

    const render = (nowMs: number) => {
      const p = propsRef.current;
      if (!p.active) return;
      if (shouldSkipCinemaFrame(p.surface, p.qualityTier, nowMs, lastPaintedRef, true)) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const { w, h, dpr } = syncCanvasSize(canvas, p.qualityTier, p.surface);
      const motionScale = p.motion <= 0.25 ? 0.2 : Math.min(1.5, p.motion);
      const { timeSec, dtSec } = resolveCinemaFrameTime(
        p.surface,
        p.clock,
        nowMs,
        lastNowRef,
        simElapsedRef,
        p.tuning.speed * (p.motion <= 0.25 ? 0.5 : 1)
      );
      const audio = sampleCinemaAudio(audioFilter, timeSec, dtSec, p.chorusActive, p.tuning.intensity, p.surface, {
        includeWaveform: true,
        waveformSize: 96,
      });
      const lyricState = sampleStageModeLyrics(p, timeSec);

      const lineIdx = Math.max(0, lyricState.activeIdx);
      if (lyricState.trackId !== lastTrackId) {
        lastTrackId = lyricState.trackId;
        lastLineIdx = -999;
        lastLineChangeSec = timeSec;
      }
      if (lineIdx !== lastLineIdx || timeSec < lastLineChangeSec) {
        lastLineIdx = lineIdx;
        lastLineChangeSec = timeSec;
      }

      // Adaptive phosphor tint (leans toward vivid emerald/cyan/amber anchored by themeAccent)
      const [ar, ag, ab] = parseHexRgb(p.themeAccent || '#38e898');
      const pr = Math.round(ar * 0.55 + 24);
      const pg = Math.min(255, Math.round(ag * 0.65 + 112));
      const pb = Math.round(ab * 0.55 + 48);
      const phosphorHex = `#${pr.toString(16).padStart(2, '0')}${pg.toString(16).padStart(2, '0')}${pb.toString(16).padStart(2, '0')}`;

      const pad = Math.max(18, Math.min(34, w * 0.028));
      const headerH = 38;
      const footerH = Math.max(82, h * 0.145);
      const mainTop = pad + headerH + 10;
      const mainH = Math.max(120, h - mainTop - footerH - pad - 10);

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // 1. Background: Deep Terminal Obsidian + Low-Contrast Matrix Character Rain + Multi-Pane Frames
      if (!p.transparentBg) {
        ctx.fillStyle = '#040907';
        ctx.fillRect(0, 0, w, h);

        // Low-contrast matrix rain columns
        const colStep = p.qualityTier === 'eco' ? 2 : 1;
        ctx.save();
        ctx.font = '600 12px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let i = 0; i < rainCols.length; i += colStep) {
          const col = rainCols[i];
          const x = col.colFrac * w;
          const headY = ((timeSec * col.speed * motionScale + col.offset) % 1.25) * h;
          for (let k = 0; k < col.len; k++) {
            const gy = headY - k * 15;
            if (gy < -16 || gy > h + 16) continue;
            const alpha = (1 - k / col.len) * (k === 0 ? 0.32 : 0.13) * p.tuning.density;
            const gIdx = Math.abs((col.seed + k * 7 + Math.floor(timeSec * 6)) | 0) % rainGlyphs.length;
            ctx.fillStyle = `rgba(${pr}, ${pg}, ${pb}, ${clamp01(alpha).toFixed(3)})`;
            ctx.fillText(rainGlyphs[gIdx], x, gy);
          }
        }
        ctx.restore();

        // Multi-pane terminal window borders
        ctx.save();
        ctx.strokeStyle = hexToRgba(phosphorHex, 0.34);
        ctx.fillStyle = 'rgba(3, 10, 7, 0.72)';
        ctx.lineWidth = 1.2;

        // Top telemetry header pane
        ctx.fillRect(pad, pad, w - pad * 2, headerH);
        ctx.strokeRect(pad, pad, w - pad * 2, headerH);

        // Main lyric stream pane
        ctx.fillRect(pad, mainTop, w - pad * 2, mainH);
        ctx.strokeRect(pad, mainTop, w - pad * 2, mainH);

        // Bottom hex spectrum stream (left 68%) + mini waveform oscilloscope (right 30%)
        const bottomY = mainTop + mainH + 10;
        const hexW = (w - pad * 2) * 0.67;
        const scopeX = pad + hexW + 10;
        const scopeW = w - pad - scopeX;
        ctx.fillRect(pad, bottomY, hexW, footerH);
        ctx.strokeRect(pad, bottomY, hexW, footerH);
        ctx.fillRect(scopeX, bottomY, scopeW, footerH);
        ctx.strokeRect(scopeX, bottomY, scopeW, footerH);
        ctx.restore();

        // Header telemetry text (bounded maxWidth to prevent narrow-screen overlap)
        const headerHalfW = Math.max(80, (w - pad * 2 - 42) * 0.5);
        ctx.save();
        ctx.font = '600 11.5px monospace';
        ctx.fillStyle = hexToRgba(phosphorHex, 0.88);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          `AURUNE://SYS.TTY-09  |  TRACK: ${lyricState.trackTitle.slice(0, 24)}  |  BPM ${Math.round(audio.bpm)}`,
          pad + 14,
          pad + headerH * 0.5,
          headerHalfW
        );
        ctx.textAlign = 'right';
        ctx.fillText(
          `VOCAL ${(audio.vocal * 100).toFixed(0)}% · BASS ${(audio.bass * 100).toFixed(0)}% · ${p.chorusActive ? 'SYNC_LOCK' : 'STREAM'}`,
          w - pad - 14,
          pad + headerH * 0.5,
          headerHalfW
        );

        // Bottom-left scrolling hexadecimal audio spectrum dump
        const rowCount = Math.max(3, Math.floor((footerH - 16) / 16));
        ctx.textAlign = 'left';
        ctx.font = '500 11px monospace';
        for (let r = 0; r < rowCount; r++) {
          const rowStr = formatHexSpectrumRow(timeSec, audio.bass, audio.mid, audio.high, r);
          const rowAlpha = 0.42 + (r / Math.max(1, rowCount - 1)) * 0.44;
          ctx.fillStyle = `rgba(${pr}, ${pg}, ${pb}, ${rowAlpha.toFixed(3)})`;
          ctx.fillText(rowStr, pad + 14, bottomY + 14 + r * 15, hexW - 28);
        }

        // Bottom-right corner mini waveform scope + beat packet pulse bar
        if (audio.waveLeft && scopeW > 48) {
          ctx.strokeStyle = hexToRgba(phosphorHex, 0.9);
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          const pts = Math.min(48, audio.waveLeft.length);
          for (let i = 0; i < pts; i++) {
            const x = scopeX + 10 + (i / (pts - 1)) * (scopeW - 20);
            const y = bottomY + footerH * 0.52 - audio.waveLeft[i] * (footerH * 0.32);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();

          // Beat impulse packet meter bar at bottom of mini scope
          const meterW = (scopeW - 20) * clamp01(0.18 + audio.beatImpulse * 0.82);
          ctx.fillStyle = hexToRgba(phosphorHex, 0.68);
          ctx.fillRect(scopeX + 10, bottomY + footerH - 12, meterW, 4);
        }
        ctx.restore();
      }

      // 2. Typography: Left-Aligned Monospace Terminal Stream + Cipher Scramble Decode + Blinking Cursor
      if (p.showLyrics) {
        const monoFont = lyricState.fontCss || `"Cascadia Mono", "Consolas", "JetBrains Mono", "Microsoft YaHei", monospace`;
        const activePx = Math.round(Math.min(w, h) * 0.058 * p.tuning.fontScale);
        const textX = pad + 28;
        const maxTextW = Math.max(180, w - pad * 2 - 56);
        const midY = mainTop + mainH * 0.52;

        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';

        // Chorus reverse-highlight terminal tag `[CHORUS // SYNC]`
        if (p.chorusActive) {
          const badgeY = midY - activePx * 1.95;
          ctx.fillStyle = hexToRgba(phosphorHex, 0.92);
          ctx.fillRect(textX, badgeY - 12, 162, 24);
          ctx.font = `700 12px ${monoFont}`;
          ctx.fillStyle = '#04100a';
          ctx.fillText(' [CHORUS // SYNC] ', textX + 6, badgeY + 1);
        }

        // Previous 2 history lines rendered as completed command logs
        const prevIdx2 = lyricState.activeIdx - 2;
        if (prevIdx2 >= 0 && lyricState.lines[prevIdx2]) {
          ctx.font = `400 ${Math.round(activePx * 0.46)}px ${monoFont}`;
          ctx.fillStyle = `rgba(${pr}, ${pg}, ${pb}, 0.28)`;
          ctx.fillText(`$ ${lyricState.lines[prevIdx2].text}`, textX, midY - activePx * 1.38, maxTextW);
        }
        if (lyricState.prevText) {
          ctx.font = `500 ${Math.round(activePx * 0.52)}px ${monoFont}`;
          ctx.fillStyle = `rgba(${pr}, ${pg}, ${pb}, 0.48)`;
          ctx.fillText(`> ${lyricState.prevText}`, textX, midY - activePx * 0.88, maxTextW);
        }

        // Active line with cipher scramble decode locked 1:1 to CanonicalCharTimeline (ZERO 0.55s speedup!)
        const totalChars = Math.max(1, lyricState.charStates.length);
        const decodeProgress = clamp01(lyricState.activeCharFloat / totalChars);
        const decodedText = decodeCipherText(lyricState.activeText, decodeProgress, timeSec, 2707 + lineIdx * 17);
        const linePrefix = '>> ';

        ctx.font = `700 ${activePx}px ${monoFont}`;
        const rawW = ctx.measureText(linePrefix + decodedText).width;
        const fitScale = Math.min(1, maxTextW / Math.max(1, rawW + activePx * 0.8));

        ctx.save();
        ctx.translate(textX, midY);
        ctx.scale(fitScale, fitScale);

        drawSoftLuminousText(ctx, linePrefix + decodedText, 0, 0, {
          color: '#edfff5',
          glowColor: hexToRgba(phosphorHex, 0.95),
          glowStrength: (0.85 + audio.vocal * 0.75) * p.tuning.glow,
          alpha: 0.98,
        });

        // Solid blinking block terminal cursor
        const cursorVisible = Math.floor(timeSec * 3.2) % 2 === 0 || audio.beatImpulse > 0.5;
        if (cursorVisible) {
          ctx.fillStyle = phosphorHex;
          ctx.fillRect(rawW + 6, -activePx * 0.44, activePx * 0.42, activePx * 0.88);
        }
        ctx.restore();

        // Next line queued in buffer preview
        if (lyricState.nextText) {
          ctx.font = `400 ${Math.round(activePx * 0.46)}px ${monoFont}`;
          ctx.fillStyle = `rgba(${pr}, ${pg}, ${pb}, 0.36)`;
          ctx.fillText(`# NEXT_BUF: ${lyricState.nextText}`, textX, midY + activePx * 1.08, maxTextW);
        }
        ctx.restore();
      }

      // 3. Fine CRT Scanlines (disabled on transparentBg / eco)
      if (!p.transparentBg && p.qualityTier !== 'eco') {
        ctx.save();
        ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
        for (let y = 0; y < h; y += 3) {
          ctx.fillRect(0, y, w, 1);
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
