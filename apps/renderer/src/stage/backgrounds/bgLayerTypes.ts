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
import { resolveSmartDpr } from '../stagePerfGovernor';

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
    img.src = url;
    if (imageCache.size > 24) {
      const first = imageCache.keys().next().value;
      if (first) imageCache.delete(first);
    }
    imageCache.set(url, img);
  }
  return imageCache.get(url) ?? null;
}

export function resizeCanvasToParent(
  canvas: HTMLCanvasElement,
  qualityTier: QualityTier,
  surface: StageSurfaceKind
): { width: number; height: number; dpr: number } {
  const rawDpr = window.devicePixelRatio || 1;
  const w = Math.max(320, Math.round(canvas.clientWidth || window.innerWidth || 1280));
  const h = Math.max(180, Math.round(canvas.clientHeight || window.innerHeight || 720));
  const gpuClass = usePlayerStore.getState().gpuInfo?.gpuClass;
  const maxDpr = resolveSmartDpr(qualityTier, w, rawDpr, surface, gpuClass);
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
  const iw = img.naturalWidth || 1;
  const ih = img.naturalHeight || 1;
  const scale = Math.max(dw / iw, dh / ih);
  const sw = dw / scale;
  const sh = dh / scale;
  const sx = (iw - sw) * 0.5;
  const sy = (ih - sh) * 0.5;
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}
