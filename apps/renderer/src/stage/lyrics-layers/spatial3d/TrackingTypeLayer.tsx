// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { resizeCanvasToParent } from '../../backgrounds/bgLayerTypes';
import { computeLineTimingRev, type TokenizableLyricLine } from '../../core/lyricTokenEngine';
import {
  isAndroidRuntimeHost,
  resolveTargetFrameIntervalMs,
  shouldSkipThrottledFrame,
} from '../../stagePerfGovernor';
import { usePlayerStore } from '../../../stores/usePlayerStore';
import {
  getInkColors, sampleLayerLyrics, shouldSkipPausedLyricLayerFrame, type LyricLayerProps,
} from '../lyricLayerTypes';
import { planTrackingShots, smooth, trackingCamera, trackingPhase, trackingTransition, type TrackingShot } from './trackingType';

function sparkle(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x, y, x + size * 0.8, y);
  ctx.quadraticCurveTo(x, y, x, y + size);
  ctx.quadraticCurveTo(x, y, x - size * 0.8, y);
  ctx.quadraticCurveTo(x, y, x, y - size);
  ctx.fill();
}

export const TrackingTypeLayer: React.FC<LyricLayerProps> = (props) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !props.active) return;
    const cache = new Map<string, TrackingShot[]>();
    // Pre-rasterized offscreen hero outline sprite cache (avoids 20x calligraphy vector strokeText every frame)
    let heroOutlineCanvas: HTMLCanvasElement | null = null;
    let heroOutlineKey = '';
    const isAndroid = isAndroidRuntimeHost();
    const gate = { painted: false, sig: '' };
    let raf = 0;
    let lastPaintedMs = 0;
    let forceNextPaint = true;
    const epoch = performance.now();
    let lastMotion = -1;
    let lastChrome: boolean | undefined;

    const getHeroOutlineSprite = (char: string, fontCss: string, fontKey: string, strokeColor: string) => {
      const key = `${char}|${fontKey}|${strokeColor}`;
      if (heroOutlineCanvas && heroOutlineKey === key) return heroOutlineCanvas;
      const spriteSize = 512;
      const c = heroOutlineCanvas ?? document.createElement('canvas');
      if (c.width !== spriteSize || c.height !== spriteSize) {
        c.width = spriteSize;
        c.height = spriteSize;
      }
      const sctx = c.getContext('2d');
      if (sctx) {
        sctx.clearRect(0, 0, spriteSize, spriteSize);
        sctx.textAlign = 'center';
        sctx.textBaseline = 'middle';
        sctx.font = `900 260px ${fontCss}`;
        sctx.strokeStyle = strokeColor;
        sctx.lineWidth = 0.85;
        sctx.strokeText(char, spriteSize / 2, spriteSize / 2);
      }
      heroOutlineCanvas = c;
      heroOutlineKey = key;
      return c;
    };

    const paint = () => {
      const p = latest.current;
      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'typography');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      if (!p.showLyrics) return;

      const s = sampleLayerLyrics(p.clock, (performance.now() - epoch) / 1000,
        p.surface, p.overrideLyrics, p.overrideTrack);
      const ms = s.effectiveMs;
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);
      const motion = p.motion <= 0.2 ? 0 : Math.min(1.2, p.motion);
      const portrait = width < height;
      const dock = p.surface === 'main' && p.chromeVisible && width >= 900 ? 240 : 0;
      const w = width - dock;
      const h = height * (p.surface === 'main' && p.chromeVisible ? 0.84 : 1);
      const font = Math.pow(p.fontScale ?? 1, 0.55);
      const cx = w / 2, cy = height * (s.translation ? 0.46 : 0.49);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = ink.primary;
      const line = s.lines[s.activeIdx];
      if (!line || ms < line.startMs) {
        ctx.font = `900 ${Math.min(h * 0.15, w * 0.09)}px ${s.fontCss}`;
        ctx.fillText(s.trackTitle, cx, cy, w * 0.84);
        ctx.font = `500 ${Math.min(h * 0.048, w * 0.05)}px ${s.fontCss}`;
        ctx.fillText(s.trackArtist, cx, cy + h * 0.15, w * 0.75);
        return;
      }

      ctx.font = `900 100px ${s.fontCss}`;
      const phase = trackingPhase(s.lines[0]?.text ?? '');
      const plan = (l: TokenizableLyricLine, i: number, rev: string) => {
        const key = `${phase}|${s.fontKey}|${portrait}|${i}|${rev}|${l.isChorus}|${l.text}`;
        let shots = cache.get(key);
        if (!shots) {
          shots = planTrackingShots(l, i, portrait, c => ctx.measureText(c).width / 100, phase);
          if (cache.size >= 4) cache.delete(cache.keys().next().value!);
          cache.set(key, shots);
        }
        return shots;
      };
      const shots = plan(line, s.activeIdx, s.timingRev);
      if (!shots.length) return;
      let current = 0;
      while (current + 1 < shots.length && shots[current + 1].startMs <= ms) current++;
      const shot = shots[current];
      const transition = trackingTransition(shot, ms, motion);
      const exit = 1 - smooth((ms - line.endMs - 280) / 500);

      const draw = (group: TrackingShot, opacity: number, shift: typeof transition.incoming, time: number) => {
        if (opacity <= 0) return;
        const camera = trackingCamera(group, time, motion);
        const unit = Math.min(h * 0.163 * font, w * 0.17 * font, w * 0.82 / group.width, h * (s.translation ? 0.55 : 0.63) / group.height);
        // Pinhole projection of parallel type planes. Negative z pushes the
        // outline away from the lens, so it drifts more slowly than the ink.
        const focal = Math.max(h, w * 0.65);
        const depth = focal / (camera.zoom * shift.zoom);
        const project = (z: number) => focal / (depth - z * focal);
        // Preserve the full vertical stack while trucking across long lines.
        // The translation has its own reserved band below the camera.
        const half = h * (s.translation ? 0.36 : 0.435);
        const yLimit = Math.max(0, half / (unit * project(0.027)) - group.height / 2
          - Math.abs(Math.sin(camera.roll)) * group.width / 2);
        const drift = camera.driftY * h / (unit * camera.zoom);
        camera.y = Math.max(-yLimit, Math.min(yLimit, camera.y - drift));
        const room = Math.max(0, 0.45 - group.width * unit * project(0.027) / (2 * w));
        const pan = Math.max(-room, Math.min(room, camera.driftX));
        ctx.save();
        ctx.translate(cx + w * (shift.x + pan), cy + h * shift.y);
        ctx.rotate(camera.roll + shift.roll);
        const hero = group.glyphs.find(g => g.hero)!;
        const ornament = smooth((time - hero.startMs) / 300) * opacity;
        if (ornament > 0 && p.qualityTier !== 'eco' && (p.densityScale ?? 1) > 0) {
          const far = project(-0.68);
          ctx.save();
          ctx.globalAlpha = ornament * 0.115;
          ctx.translate((hero.x * 0.38 - camera.x - 1.5) * unit * far, (-1.35 - camera.y) * unit * far);
          const scale = Math.min(h * 1.12, w * 0.88) * far / 65;
          if (isAndroid && p.surface !== 'video_export') {
            const sprite = getHeroOutlineSprite(hero.char, s.fontCss, s.fontKey, ink.primary);
            const drawBox = scale * 100 * (512 / 260);
            ctx.drawImage(sprite, -drawBox / 2, -drawBox / 2, drawBox, drawBox);
          } else {
            ctx.strokeStyle = ink.primary;
            ctx.scale(scale, scale);
            ctx.lineWidth = 1.4 / scale;
            ctx.strokeText(hero.char, 0, 0);
          }
          ctx.restore();
          ctx.save();
          ctx.fillStyle = ink.accent;
          ctx.strokeStyle = ink.accent;
          const x = (hero.x - camera.x) * unit * project(0.027);
          const y = (hero.y - camera.y) * unit * project(0.027);
          const r = hero.size * unit * project(0.027) * 0.55;
          ctx.globalAlpha = 0.6 * ornament;
          ctx.beginPath();
          ctx.moveTo(x - r, y - r);
          ctx.lineTo(x - r * 0.24, y - r);
          ctx.stroke();
          sparkle(ctx, x - r, y - r, Math.max(3, r * 0.065));
          const count = Math.min(12, Math.round(5 * (p.densityScale ?? 1)));
          for (let i = 0; i < count; i++) {
            const phase = i * 2.4 + group.seed + time * 0.00055 * motion;
            ctx.globalAlpha = ornament * (0.43 + 0.3 * Math.sin(phase * 3));
            sparkle(ctx, w * 0.39 * Math.cos(phase) - camera.x * unit * far,
              h * 0.36 * Math.sin(phase) - camera.y * unit * far, 2 + (i % 3) * 1.9);
          }
          ctx.restore();
        }

        for (const g of group.glyphs) {
          if (time < g.startMs || !g.char.trim()) continue;
          const age = time - g.startMs;
          const enter = smooth(age / Math.min(225, Math.max(65, (g.endMs - g.startMs) * 0.68)));
          const distance = (1 - enter) * motion;
          const z = (g.hero ? 0.027 : 0) - (0.08 + group.path.depth) * distance;
          const perspective = project(z);
          const size = unit * g.size * perspective;
          ctx.save();
          ctx.globalAlpha = opacity * (0.12 + 0.88 * enter);
          const travel = g.startMs === group.startMs ? 0 : size * distance * (g.hero ? 0.49 : 0.68);
          ctx.translate((g.x - camera.x) * unit * perspective + g.fromX * travel,
            (g.y - camera.y) * unit * perspective + g.fromY * travel);
          ctx.scale(size / 100, size / 100);
          const shadowDpr = isAndroid && p.surface !== 'video_export' ? Math.min(1.5, dpr) : dpr;
          ctx.shadowColor = ink.shadow;
          ctx.shadowBlur =
            (isAndroid && p.surface !== 'video_export'
              ? Math.min(7, size * 0.05)
              : Math.min(26, size * 0.12)) *
            shadowDpr *
            (p.blurScale ?? 1);
          ctx.shadowOffsetY = size * 0.035 * shadowDpr;
          ctx.fillText(g.char, 0, 0);
          if (age < 280 && p.qualityTier !== 'eco' && (p.glowScale ?? 1) > 0) {
            ctx.globalAlpha *= (1 - smooth(age / 280)) * 0.65;
            ctx.shadowColor = ink.primary;
            ctx.shadowOffsetY = 0;
            ctx.shadowBlur =
              (isAndroid && p.surface !== 'video_export'
                ? Math.min(6, size * 0.04)
                : Math.min(32, size * 0.16)) *
              shadowDpr *
              (p.glowScale ?? 1);
            ctx.fillText(g.char, 0, 0);
          }
          ctx.restore();
        }
        ctx.restore();
      };

      const prior = s.lines[s.activeIdx - 1];
      if (transition.previousAlpha > 0 && motion > 0) {
        const prev = current ? shots[current - 1] :
          prior && plan(prior, s.activeIdx - 1, computeLineTimingRev(prior)).at(-1);
        if (prev) {
          const fade = current ? 1 : 1 - smooth((ms - prior.endMs - 280) / 500);
          draw(prev, transition.previousAlpha * fade, transition.outgoing, Math.min(ms, shot.startMs));
        }
      }
      draw(shot, exit, transition.incoming, ms);
      if (s.translation && exit > 0) {
        ctx.save();
        ctx.globalAlpha = exit * 0.88;
        ctx.font = `500 ${Math.max(13, Math.min(32, h * 0.038 * font, w * 0.045))}px ${s.fontCss}`;
        ctx.shadowColor = ink.shadow;
        ctx.shadowBlur = (isAndroid && p.surface !== 'video_export' ? 3.5 : 6) * (isAndroid && p.surface !== 'video_export' ? Math.min(1.5, dpr) : dpr);
        ctx.fillText(s.translation, cx, cy + h * 0.405, w * 0.86);
        ctx.restore();
      }
    };

    const loop = (nowMs = performance.now()) => {
      raf = requestAnimationFrame(loop);
      const p = latest.current;
      if (lastMotion !== p.motion || lastChrome !== p.chromeVisible) {
        lastChrome = p.chromeVisible;
        lastMotion = p.motion;
        gate.painted = false;
        forceNextPaint = true;
      }
      if (shouldSkipPausedLyricLayerFrame(canvas, p, gate)) return;
      if (!forceNextPaint && isAndroid && p.clock.isPlaying()) {
        const minIntervalMs = resolveTargetFrameIntervalMs(p.qualityTier, {
          playing: true,
          surface: p.surface,
          layerRole: 'stage_2d',
          androidHealth: usePlayerStore.getState().androidHealth,
          isAndroid: true,
        });
        if (shouldSkipThrottledFrame(nowMs, lastPaintedMs, minIntervalMs)) return;
      }
      forceNextPaint = false;
      lastPaintedMs = nowMs;
      paint();
    };
    const invalidate = () => {
      cache.clear();
      heroOutlineKey = '';
      gate.painted = false;
      forceNextPaint = true;
    };
    document.fonts?.addEventListener('loadingdone', invalidate);
    if (props.surface === 'video_export') {
      window.addEventListener('meloharbor:exportRenderFrame', paint);
      paint();
    } else loop();
    return () => {
      cancelAnimationFrame(raf);
      document.fonts?.removeEventListener('loadingdone', invalidate);
      window.removeEventListener('meloharbor:exportRenderFrame', paint);
    };
  }, [props.active, props.surface, props.qualityTier]);

  return <canvas ref={ref} data-testid="lyric-layer-tracking-type"
    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />;
};
