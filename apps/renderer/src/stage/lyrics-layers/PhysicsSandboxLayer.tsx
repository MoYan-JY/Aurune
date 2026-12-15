// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { stepPhysicsSandboxBodies, type PhysicsWordBody } from '@meloharbor/shared';
import { computeBeatPulse, resizeCanvasToParent } from '../backgrounds/bgLayerTypes';
import { hexToRgba } from '../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from './lyricLayerTypes';

function splitSemanticChunks(text: string): string[] {
  const clean = (text || '').trim();
  if (!clean) return ['Aurune', '星尘', '词境'];
  if (/^[a-zA-Z0-9\s,'".!?-]+$/.test(clean)) {
    return clean.split(/\s+/).filter(Boolean).slice(0, 10);
  }
  const chars = Array.from(clean.replace(/\s+/g, ''));
  const chunks: string[] = [];
  for (let i = 0; i < chars.length; i += 2) {
    chunks.push(chars.slice(i, i + 2).join(''));
  }
  return chunks.slice(0, 10);
}

/**
 * lyric_physics_sandbox — 【视觉独创 4】「物理沙盒」微重力语义词块刚体
 * Drum hits scatter word blocks; gentle gravity pulls them back; pointer sweeps fling them;
 * 0.6s long-press on any word block pins it as a star and persists it directly into SQLite `song_notes`!
 */
export const PhysicsSandboxLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bodiesRef = useRef<PhysicsWordBody[]>([]);
  const lastTextRef = useRef<string>('');
  const pointerRef = useRef<{ x: number; y: number; vx: number; vy: number; down: boolean }>({
    x: -999,
    y: -999,
    vx: 0,
    vy: 0,
    down: false,
  });
  const holdRef = useRef<{ bodyId: string | null; startMs: number; pinnedTriggered: boolean }>({
    bodyId: null,
    startMs: 0,
    pinnedTriggered: false,
  });
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const buildBodiesForText = (text: string, width: number, height: number) => {
      const existingPinned = bodiesRef.current.filter((b) => b.pinned).slice(-4);
      const chunks = splitSemanticChunks(text);
      const spacing = Math.min(110, (width * 0.72) / Math.max(1, chunks.length));
      const startX = width * 0.5 - ((chunks.length - 1) * spacing) * 0.5;
      const fresh: PhysicsWordBody[] = chunks.map((word, idx) => ({
        id: `w-${idx}-${word}`,
        text: word,
        x: startX + idx * spacing + (Math.sin(idx * 3.1) * 10),
        y: height * 0.48 + (Math.cos(idx * 2.4) * 16),
        vx: (idx - chunks.length / 2) * 14,
        vy: -18 + (idx % 3) * 10,
        homeX: startX + idx * spacing,
        homeY: height * 0.48 + ((idx % 2) * 2 - 1) * 14,
        radius: Math.max(30, word.length * 16),
        mass: 1.0,
        pinned: false,
        rotation: 0,
        vr: 0,
      }));
      bodiesRef.current = [...existingPinned, ...fresh];
    };

    const findBodyAt = (px: number, py: number): PhysicsWordBody | null => {
      for (let i = bodiesRef.current.length - 1; i >= 0; i--) {
        const b = bodiesRef.current[i];
        const dx = px - b.x;
        const dy = py - b.y;
        if (dx * dx + dy * dy <= (b.radius + 14) * (b.radius + 14)) {
          return b;
        }
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      const canvas = canvasRef.current;
      if (!canvas || !latestRef.current.active || latestRef.current.surface !== 'main') return;
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      pointerRef.current.down = true;
      pointerRef.current.x = px;
      pointerRef.current.y = py;
      const hit = findBodyAt(px, py);
      if (hit) {
        holdRef.current = { bodyId: hit.id, startMs: performance.now(), pinnedTriggered: false };
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const canvas = canvasRef.current;
      if (!canvas || !latestRef.current.active || latestRef.current.surface !== 'main') return;
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const vx = (px - pointerRef.current.x) * 16;
      const vy = (py - pointerRef.current.y) * 16;
      pointerRef.current.x = px;
      pointerRef.current.y = py;
      pointerRef.current.vx = vx;
      pointerRef.current.vy = vy;

      // Sweep fling impulse on nearby unpinned word blocks
      if (Math.hypot(vx, vy) > 40) {
        for (const b of bodiesRef.current) {
          if (b.pinned) continue;
          const dist = Math.hypot(b.x - px, b.y - py);
          if (dist < b.radius + 36) {
            b.vx += vx * 0.45;
            b.vy += vy * 0.45;
          }
        }
      }
    };

    const onPointerUp = () => {
      pointerRef.current.down = false;
      holdRef.current = { bodyId: null, startMs: 0, pinnedTriggered: false };
    };

    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });

    let rafId = 0;
    let simSec = 0;
    let lastTs = performance.now();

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
      const dt = Math.min(0.04, Math.max(0.008, (now - lastTs) / 1000));
      lastTs = now;
      simSec = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? simSec + dt * Math.max(0.25, p.motion) : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);
      const beat = computeBeatPulse(t, p.bpm);
      const stems = p.sampleStemEnergies();
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      if (sampled.activeText !== lastTextRef.current || bodiesRef.current.length === 0) {
        lastTextRef.current = sampled.activeText;
        buildBodiesForText(sampled.activeText, width, height);
      }

      // Check 0.6s long-press star pin trigger -> persist into SQLite song_notes!
      if (
        pointerRef.current.down &&
        holdRef.current.bodyId &&
        !holdRef.current.pinnedTriggered &&
        now - holdRef.current.startMs >= 600
      ) {
        holdRef.current.pinnedTriggered = true;
        const target = bodiesRef.current.find((b) => b.id === holdRef.current.bodyId);
        if (target) {
          target.pinned = true;
          target.vx = 0;
          target.vy = 0;
          p.onFoley?.('pin_star');
          p.onPinWordNote?.(target.text, p.clock.getTimeSec());
        }
      }

      // Advance deterministic 2D rigid-body sandbox
      bodiesRef.current = stepPhysicsSandboxBodies(bodiesRef.current, dt, {
        beatImpulse: Math.max(beat > 0.72 ? beat : 0, stems.drums > 0.65 ? stems.drums : 0),
        centerX: width * 0.5,
        centerY: height * 0.48,
        pointer: {
          x: pointerRef.current.x,
          y: pointerRef.current.y,
          vx: pointerRef.current.vx,
          vy: pointerRef.current.vy,
          active: pointerRef.current.down,
        },
        bounds: { width, height },
      });

      if (!p.showLyrics) {
        ctx.restore();
        return;
      }

      // Subtle spring tether constellation lines between neighboring word blocks
      ctx.strokeStyle = hexToRgba(ink.accent, 0.16);
      ctx.lineWidth = 0.8;
      for (let i = 0; i < bodiesRef.current.length - 1; i++) {
        const a = bodiesRef.current[i];
        const b = bodiesRef.current[i + 1];
        if (a.pinned || b.pinned) continue;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }

      // Render each semantic word block capsule
      const fsScale = p.fontScale ?? 1;
      const wordFontPx = Math.round(31 * fsScale);
      for (const b of bodiesRef.current) {
        ctx.save();
        ctx.translate(b.x, b.y);
        const pillW = Math.max(Math.round(86 * fsScale), Math.round(b.text.length * wordFontPx * 1.18 + 34));
        const pillH = Math.round(58 * fsScale);

        ctx.fillStyle = b.pinned
          ? hexToRgba(ink.accent, 0.28)
          : p.lightSurface
            ? 'rgba(255, 252, 246, 0.76)'
            : 'rgba(18, 17, 16, 0.68)';
        ctx.strokeStyle = b.pinned ? '#f6d47d' : hexToRgba(ink.accent, 0.45);
        ctx.lineWidth = b.pinned ? 1.8 : 1.0;

        ctx.beginPath();
        ctx.roundRect(-pillW * 0.5, -pillH * 0.5, pillW, pillH, Math.round(pillH * 0.5));
        ctx.fill();
        ctx.stroke();

        // Hold-to-pin circular progress ring
        if (pointerRef.current.down && holdRef.current.bodyId === b.id && !b.pinned) {
          const holdFrac = Math.min(1, (now - holdRef.current.startMs) / 600);
          ctx.strokeStyle = '#f6d47d';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(0, 0, pillH * 0.68, -Math.PI / 2, -Math.PI / 2 + holdFrac * Math.PI * 2);
          ctx.stroke();
        }

        ctx.font = `600 ${wordFontPx}px ${sampled.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = b.pinned ? '#fff7dc' : ink.primary;
        ctx.fillText(b.pinned ? `★ ${b.text}` : b.text, 0, 1);
        ctx.restore();
      }

      const isPortrait = width < height * 0.92;
      // Unified bilingual translation line right below the floating word constellation
      if (sampled.translation) {
        ctx.font = `500 ${Math.round(Math.max(15, (isPortrait ? 17 : 22) * fsScale))}px ${sampled.fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = hexToRgba(ink.primary, 0.86);
        ctx.fillText(sampled.translation, width * 0.5, height * (isPortrait ? 0.59 : 0.68), width * 0.84);
      }

      // Interactive hint caption (hidden on portrait mobile where PlayerBar occupies bottom zone)
      if (!isPortrait) {
        ctx.font = `400 12px "Noto Sans SC", sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillStyle = ink.secondary;
        ctx.fillText('滑过词块拨动弹飞 · 长按 0.6s 钉星并写入歌曲笔记', width * 0.5, height * 0.84);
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
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
    };
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="lyric-layer-physics-sandbox"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
