// SPDX-License-Identifier: GPL-3.0-only

import type {
  BackgroundLayerId,
  QualityTier,
  StageSurfaceKind,
  StageWeatherSignal,
  StemEnergySnapshot,
} from '@meloharbor/shared';
import type { PlaybackClock } from '../../audio/playbackClock';
import type { EditorialPaletteBundle } from '../../utils/coverPalette';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { resolveSmartDpr, type StageLayerRole } from '../stagePerfGovernor';

export interface BackgroundLayerProps {
  layerId: BackgroundLayerId;
  active: boolean;
  transparentBg: boolean;
  motion: number;
  qualityTier: QualityTier;
  coverImageUrl: string;
  nextCoverImageUrl?: string;
  remainingSec?: number;
  themeAccent: string;
  palette: EditorialPaletteBundle;
  nextPalette?: EditorialPaletteBundle | null;
  clock: PlaybackClock;
  chorusEnergy: number;
  weatherSignal: StageWeatherSignal | null;
  bpm?: number;
  surface: StageSurfaceKind;
  sampleStemEnergies?: () => StemEnergySnapshot;
  onFoley?: (kind: 'fog_wipe' | 'pin_star' | 'cut_whoosh') => void;
  /** When true (e.g., Android paired with a 3D WebGL lyric layer), prefer Canvas2D over a second WebGL2 context. */
  preferCanvas2d?: boolean;
}

export function isAndroidBackgroundRuntime(): boolean {
  return typeof document !== 'undefined' && document.documentElement?.dataset?.auruneRuntime === 'android';
}

const imageCache = new Map<string, HTMLImageElement>();

export function upgradeStageCoverUrl(url: string): string {
  if (!url) return url;
  // Upgrade legacy 300px/500px QQ covers to crisp 800x800 for full-screen stage vinyl/backdrops
  if (/y\.gtimg\.cn\/music\/photo_new\/T002R(?:300x300|500x500)M000/i.test(url)) {
    return url.replace(/T002R(?:300x300|500x500)M000/i, 'T002R800x800M000');
  }
  // Upgrade tiny Kugou 150px/240px covers to crisp 400px (with automatic fallback in useCachedCoverImage)
  if (/kugou\.com\/stdmusic\/(?:150|240)\//i.test(url)) {
    return url.replace(/\/stdmusic\/(?:150|240)\//i, '/stdmusic/400/');
  }
  return url;
}

export function useCachedCoverImage(url: string): HTMLImageElement | null {
  if (!url || typeof Image === 'undefined') return null;
  const existing = imageCache.get(url);
  if (existing && existing.complete && existing.naturalWidth > 0) {
    return existing;
  }
  if (!existing) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    const upgraded = upgradeStageCoverUrl(url);
    if (upgraded !== url) {
      img.onerror = () => {
        img.onerror = null;
        img.src = url;
      };
    }
    img.src = upgraded;
    if (imageCache.size > 24) {
      const first = imageCache.keys().next().value;
      if (first) imageCache.delete(first);
    }
    imageCache.set(url, img);
  }
  return imageCache.get(url) ?? null;
}

export function applyCrispCanvas2dQuality(ctx: CanvasRenderingContext2D): void {
  ctx.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in ctx) {
    ctx.imageSmoothingQuality = 'high';
  }
}

export function resizeCanvasToParent(
  canvas: HTMLCanvasElement,
  qualityTier: QualityTier,
  surface: StageSurfaceKind,
  layerRole: StageLayerRole = 'background'
): { width: number; height: number; dpr: number } {
  const rawDpr = window.devicePixelRatio || 1;
  const w = Math.max(320, Math.round(canvas.clientWidth || window.innerWidth || 1280));
  const h = Math.max(180, Math.round(canvas.clientHeight || window.innerHeight || 720));
  const st = usePlayerStore.getState();
  const gpuClass = st.gpuInfo?.gpuClass;
  const maxDpr = resolveSmartDpr(qualityTier, w, rawDpr, surface, gpuClass, {
    viewportH: h,
    layerRole,
    androidHealth: st.androidHealth,
    drsScale: st.stageDrsScale,
  });
  const pw = Math.round(w * maxDpr);
  const ph = Math.round(h * maxDpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  return { width: w, height: h, dpr: maxDpr };
}

export function computeBeatPulse(timeSec: number, bpm = 112): number {
  const period = 60 / Math.max(55, Math.min(200, bpm || 112));
  const phase = (timeSec % period) / period;
  return Math.pow(Math.max(0, 1 - phase * 2.2), 2.1);
}

export function drawCoverFit(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void {
  applyCrispCanvas2dQuality(ctx);
  const iw = img.naturalWidth || 1;
  const ih = img.naturalHeight || 1;
  const scale = Math.max(dw / iw, dh / ih);
  const sw = dw / scale;
  const sh = dh / scale;
  const sx = (iw - sw) * 0.5;
  const sy = (ih - sh) * 0.5;
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}
