// SPDX-License-Identifier: GPL-3.0-only

import type { LyricTokenDirection } from './lyricTokenEngine';
import { getCustomFontRevision } from '../../utils/customFontLoader';

/** Minimal Canvas2D-compatible surface interface (supports browser HTMLCanvasElement & headless mocks). */
export interface AtlasCanvasLike {
  width: number;
  height: number;
  getContext(contextId: '2d'): AtlasContext2DLike | null;
}

export interface AtlasContext2DLike {
  font: string;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineJoin: CanvasLineJoin;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  clearRect(x: number, y: number, w: number, h: number): void;
  save(): void;
  restore(): void;
  scale(x: number, y: number): void;
  measureText(text: string): { width: number };
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
  strokeText(text: string, x: number, y: number, maxWidth?: number): void;
}

export interface GlyphRenderSpec {
  text: string;
  fontSizePx: number;
  fontWeight?: number | string;
  fontFamily?: string;
  color: string;
  strokeColor?: string;
  strokeWidthPx?: number;
  direction?: LyricTokenDirection;
  dpr?: number;
  paddingPx?: number;
}

export interface GlyphAtlasEntry {
  key: string;
  text: string;
  canvas: AtlasCanvasLike;
  widthPx: number;
  heightPx: number;
  logicalWidth: number;
  logicalHeight: number;
  dpr: number;
  direction: LyricTokenDirection;
  byteSize: number;
  lastUsedTick: number;
  disposed: boolean;
  dispose(): void;
}

export interface GlyphAtlasPoolStats {
  size: number;
  maxEntries: number;
  hits: number;
  misses: number;
  evictions: number;
  totalBytes: number;
}

export interface GlyphAtlasPoolOptions {
  /** Maximum cached entries before LRU eviction (default 64). */
  maxEntries?: number;
  /** Optional custom canvas factory (for OffscreenCanvas or Node Vitest). */
  createCanvas?: () => AtlasCanvasLike;
  /** Optional eviction callback (e.g. to delete corresponding WebGL2 textures). */
  onEvict?: (entry: GlyphAtlasEntry) => void;
}

const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;

function defaultCreateCanvas(): AtlasCanvasLike {
  if (typeof document !== 'undefined') {
    return document.createElement('canvas') as unknown as AtlasCanvasLike;
  }
  throw new Error('GlyphAtlasPool requires a browser DOM or custom createCanvas factory');
}

function buildAtlasKey(spec: GlyphRenderSpec, dpr: number, padding: number): string {
  const dir = spec.direction ?? 'horizontal';
  const weight = spec.fontWeight ?? 700;
  const family = spec.fontFamily ?? '"Noto Sans SC", "Microsoft YaHei", sans-serif';
  return [
    spec.text,
    Math.round(spec.fontSizePx * 10) / 10,
    weight,
    family,
    spec.color,
    spec.strokeColor ?? '',
    spec.strokeWidthPx ?? 0,
    dir,
    dpr.toFixed(2),
    padding,
  ].join('|');
}

/**
 * High-DPI offscreen CJK glyph / lyric-token texture LRU cache pool.
 * - Rasterizes each token once per line transition to a transparent high-DPI canvas
 *   (strictly avoiding per-frame re-measurement or `ctx.shadowBlur`).
 * - Enforces bounded memory via LRU eviction (default 64 entries) and explicit canvas release.
 */
export class GlyphAtlasPool {
  private readonly maxEntries: number;
  private readonly createCanvas: () => AtlasCanvasLike;
  private readonly onEvict?: (entry: GlyphAtlasEntry) => void;
  private readonly cache = new Map<string, GlyphAtlasEntry>();

  private tick = 0;
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private totalBytes = 0;
  private lastFontRev = -1;

  constructor(options: GlyphAtlasPoolOptions = {}) {
    this.maxEntries = Math.max(4, Math.floor(options.maxEntries ?? 64));
    this.createCanvas = options.createCanvas ?? defaultCreateCanvas;
    this.onEvict = options.onEvict;
  }

  public acquire(spec: GlyphRenderSpec): GlyphAtlasEntry {
    const curFontRev = getCustomFontRevision();
    if (this.lastFontRev !== curFontRev) {
      if (this.lastFontRev !== -1) this.clear();
      this.lastFontRev = curFontRev;
    }
    const rawDpr = spec.dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 2);
    const dpr = Math.max(1, Math.min(2.5, Number.isFinite(rawDpr) ? rawDpr : 2));
    const padding = Math.max(2, Math.round(spec.paddingPx ?? Math.max(6, spec.fontSizePx * 0.14)));
    const key = buildAtlasKey(spec, dpr, padding);

    const existing = this.cache.get(key);
    if (existing && !existing.disposed) {
      this.hits += 1;
      existing.lastUsedTick = ++this.tick;
      // Refresh LRU recency
      this.cache.delete(key);
      this.cache.set(key, existing);
      return existing;
    }

    this.misses += 1;
    const entry = this.rasterizeEntry(key, spec, dpr, padding);
    this.cache.set(key, entry);
    this.totalBytes += entry.byteSize;
    this.enforceLimit();
    return entry;
  }

  public has(spec: GlyphRenderSpec): boolean {
    const rawDpr = spec.dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 2);
    const dpr = Math.max(1, Math.min(2.5, Number.isFinite(rawDpr) ? rawDpr : 2));
    const padding = Math.max(2, Math.round(spec.paddingPx ?? Math.max(6, spec.fontSizePx * 0.14)));
    const key = buildAtlasKey(spec, dpr, padding);
    const existing = this.cache.get(key);
    return Boolean(existing && !existing.disposed);
  }

  public deleteKey(key: string): boolean {
    const entry = this.cache.get(key);
    if (!entry) return false;
    this.cache.delete(key);
    this.releaseEntry(entry);
    return true;
  }

  public getStats(): GlyphAtlasPoolStats {
    return {
      size: this.cache.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      totalBytes: this.totalBytes,
    };
  }

  public clear(): void {
    for (const entry of this.cache.values()) {
      this.releaseEntry(entry);
    }
    this.cache.clear();
    this.totalBytes = 0;
  }

  public dispose(): void {
    this.clear();
  }

  private enforceLimit(): void {
    while (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.cache.get(oldestKey);
      this.cache.delete(oldestKey);
      if (oldest) {
        this.evictions += 1;
        this.releaseEntry(oldest);
      }
    }
  }

  private releaseEntry(entry: GlyphAtlasEntry): void {
    if (entry.disposed) return;
    this.totalBytes = Math.max(0, this.totalBytes - entry.byteSize);
    try {
      this.onEvict?.(entry);
    } catch {
      // Ignore callback error during cleanup
    }
    entry.dispose();
  }

  private rasterizeEntry(
    key: string,
    spec: GlyphRenderSpec,
    dpr: number,
    padding: number
  ): GlyphAtlasEntry {
    const canvas = this.createCanvas();
    const ctx = canvas.getContext('2d');
    const dir: LyricTokenDirection = spec.direction ?? 'horizontal';
    const fontWeight = spec.fontWeight ?? 700;
    const fontFamily = spec.fontFamily ?? '"Noto Sans SC", "Microsoft YaHei", sans-serif';
    const font = `${fontWeight} ${Math.round(spec.fontSizePx)}px ${fontFamily}`;
    const chars = Array.from(spec.text || ' ');

    let logicalW: number;
    let logicalH: number;

    if (dir === 'vertical') {
      const charW = spec.fontSizePx * 1.12;
      logicalW = Math.ceil(charW + padding * 2);
      logicalH = Math.ceil(Math.max(1, chars.length) * spec.fontSizePx * 1.08 + padding * 2);
    } else {
      let measuredW = 0;
      if (ctx) {
        ctx.font = font;
        const m = ctx.measureText(spec.text);
        if (m && Number.isFinite(m.width) && m.width > 0) {
          measuredW = m.width;
        }
      }
      if (measuredW <= 0) {
        for (const ch of chars) {
          measuredW += CJK_RE.test(ch) ? spec.fontSizePx * 1.02 : spec.fontSizePx * 0.58;
        }
      }
      logicalW = Math.ceil(Math.max(spec.fontSizePx * 0.6, measuredW) + padding * 2);
      logicalH = Math.ceil(spec.fontSizePx * 1.24 + padding * 2);
    }

    const widthPx = Math.max(2, Math.ceil(logicalW * dpr));
    const heightPx = Math.max(2, Math.ceil(logicalH * dpr));
    canvas.width = widthPx;
    canvas.height = heightPx;

    if (ctx) {
      ctx.save();
      ctx.clearRect(0, 0, widthPx, heightPx);
      ctx.scale(dpr, dpr);
      ctx.font = font;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';

      if (dir === 'vertical') {
        const stepY = spec.fontSizePx * 1.08;
        const startY = padding + stepY * 0.5;
        const cx = logicalW * 0.5;
        for (let i = 0; i < chars.length; i++) {
          const cy = startY + i * stepY;
          if (spec.strokeColor && (spec.strokeWidthPx ?? 0) > 0) {
            ctx.strokeStyle = spec.strokeColor;
            ctx.lineWidth = spec.strokeWidthPx!;
            ctx.strokeText(chars[i], cx, cy);
          }
          ctx.fillStyle = spec.color;
          ctx.fillText(chars[i], cx, cy);
        }
      } else {
        const cx = logicalW * 0.5;
        const cy = logicalH * 0.5;
        if (spec.strokeColor && (spec.strokeWidthPx ?? 0) > 0) {
          ctx.strokeStyle = spec.strokeColor;
          ctx.lineWidth = spec.strokeWidthPx!;
          ctx.strokeText(spec.text, cx, cy);
        }
        ctx.fillStyle = spec.color;
        ctx.fillText(spec.text, cx, cy);
      }

      ctx.restore();
    }

    const byteSize = widthPx * heightPx * 4;
    const entry: GlyphAtlasEntry = {
      key,
      text: spec.text,
      canvas,
      widthPx,
      heightPx,
      logicalWidth: logicalW,
      logicalHeight: logicalH,
      dpr,
      direction: dir,
      byteSize,
      lastUsedTick: ++this.tick,
      disposed: false,
      dispose() {
        if (entry.disposed) return;
        entry.disposed = true;
        // Release backing pixel store immediately
        try {
          canvas.width = 0;
          canvas.height = 0;
        } catch {
          // ignore mock canvas immutability
        }
      },
    };
    return entry;
  }
}
