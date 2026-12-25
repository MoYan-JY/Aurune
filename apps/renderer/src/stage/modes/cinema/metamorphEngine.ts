// SPDX-License-Identifier: GPL-3.0-only

/**
 * Shared glyph resources for the「字形幻变」stages: ink metrics, tinted sprites, coverage + distance
 * fields. All caches are bounded, dropped when a font finishes loading, and built under a per-frame
 * budget so a new line never stalls playback.
 */
import { currentGlyphFontRevision } from './glyphFxEngine';
import { computeSignedDistance } from './metamorphKernels';

export const META_WEIGHT = '800';

export function createCanvas(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export interface InkMetrics {
  /** All values in em. `left` and `ascent` are distances from the alphabetic origin. */
  left: number;
  right: number;
  ascent: number;
  descent: number;
  advance: number;
  width: number;
  height: number;
}

export interface GlyphField {
  w: number;
  h: number;
  alpha: Uint8Array;
  /** Distance to the outline in cells, negative inside. Present when requested. */
  sdf: Float32Array | null;
}

export interface GlyphSprite {
  canvas: HTMLCanvasElement;
  /** Sprite side length in em; the glyph's em box centre sits in the middle */
  em: number;
}

const PROBE_PX = 200;
export const SPRITE_EM = 1.5;
/** Row pitch of phrases set in several lines */
export const ROW_EM = 1.2;

export class MetaGlyphBank {
  private readonly probe = createCanvas(8, 8);
  private readonly fieldCanvas = createCanvas(8, 8);
  private readonly metrics = new Map<string, InkMetrics>();
  private readonly fields = new Map<string, GlyphField>();
  private readonly sprites = new Map<string, GlyphSprite>();
  private spriteBytes = 0;
  private fieldCells = 0;
  private fontRevision = -1;
  /** Increments whenever cached bitmaps became stale, so scenes can drop what they derived */
  public revision = 0;
  /** Expensive builds still allowed in this frame */
  public budget = Infinity;

  public beginFrame(budget: number): void {
    this.budget = budget;
    const rev = currentGlyphFontRevision();
    if (rev !== this.fontRevision) {
      if (this.fontRevision !== -1) this.clear();
      this.fontRevision = rev;
      this.revision++;
    }
  }

  public clear(): void {
    this.metrics.clear();
    this.fields.clear();
    this.sprites.clear();
    this.spriteBytes = 0;
    this.fieldCells = 0;
  }

  public ink(text: string, fontCss: string, weight = META_WEIGHT): InkMetrics {
    const key = `${text}|${weight}|${fontCss}`;
    const hit = this.metrics.get(key);
    if (hit) return hit;
    if (text.includes('\n')) {
      // A block of centred rows: as wide as its widest row, measured from the first ascent to the last descent
      const rows = text.split('\n').map((t) => this.ink(t, fontCss, weight));
      const width = Math.max(...rows.map((r) => r.width));
      const ascent = Math.max(0.7, rows[0].ascent);
      const descent = Math.max(0.05, rows[rows.length - 1].descent) + (rows.length - 1) * ROW_EM;
      const block = { left: 0, right: width, ascent, descent, advance: width, width, height: ascent + descent };
      this.metrics.set(key, block);
      return block;
    }
    let out: InkMetrics = { left: 0, right: 1, ascent: 0.85, descent: 0.12, advance: 1, width: 1, height: 0.97 };
    const ctx = this.probe?.getContext('2d');
    if (ctx) {
      ctx.font = `${weight} ${PROBE_PX}px ${fontCss}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      const m = ctx.measureText(text);
      const advance = Math.max(0.1, (m.width || PROBE_PX) / PROBE_PX);
      const num = (v: number | undefined, fallback: number) => (Number.isFinite(v) ? (v as number) / PROBE_PX : fallback);
      const left = -num(m.actualBoundingBoxLeft, 0);
      const right = num(m.actualBoundingBoxRight, advance);
      const ascent = num(m.actualBoundingBoxAscent, 0.85);
      const descent = num(m.actualBoundingBoxDescent, 0.12);
      out = {
        left,
        right,
        ascent,
        descent,
        advance,
        width: Math.max(0.06, right - left),
        height: Math.max(0.06, ascent + descent),
      };
    }
    if (this.metrics.size > 600) this.metrics.clear();
    this.metrics.set(key, out);
    return out;
  }

  /**
   * Coverage of `text` fitted and centred by its real ink box inside a `w` x `h` cell grid.
   * Returns null when this frame's build budget is spent.
   */
  public field(
    text: string,
    fontCss: string,
    w: number,
    h: number,
    options: { boxW: number; boxH: number; centerY?: number; sdf?: boolean; force?: boolean; emBox?: boolean }
  ): GlyphField | null {
    const cy = options.centerY ?? 0.5;
    const key = `${text}|${w}x${h}|${options.boxW.toFixed(3)}x${options.boxH.toFixed(3)}@${cy.toFixed(3)}|${options.emBox ? 1 : 0}|${fontCss}`;
    const hit = this.fields.get(key);
    if (hit && (hit.sdf || !options.sdf)) {
      this.fields.delete(key);
      this.fields.set(key, hit);
      return hit;
    }
    if (this.budget <= 0 && !options.force) return null;
    this.budget--;

    const alpha = new Uint8Array(w * h);
    const canvas = this.fieldCanvas;
    const ctx = canvas?.getContext('2d', { willReadFrequently: true });
    if (canvas && ctx) {
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#ffffff';
      if (options.emBox) {
        // Same placement as sprites: the em box centre in the middle
        const px = h * options.boxH;
        ctx.font = `${META_WEIGHT} ${px}px ${fontCss}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, w / 2, h / 2);
      } else {
        this.fillFitted(ctx, text, fontCss, (w * (1 - options.boxW)) / 2, h * (cy - options.boxH / 2), w * options.boxW, h * options.boxH);
      }
      const data = ctx.getImageData(0, 0, w, h).data;
      for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
    }
    const field: GlyphField = { w, h, alpha, sdf: options.sdf ? computeSignedDistance(alpha, w, h) : null };
    if (hit) this.fieldCells -= hit.w * hit.h;
    this.fields.delete(key);
    this.fields.set(key, field);
    this.fieldCells += w * h;
    // About 12 MB of distance data at most
    while (this.fieldCells > 2_400_000 && this.fields.size > 2) {
      const oldest = this.fields.keys().next().value as string;
      const f = this.fields.get(oldest)!;
      this.fieldCells -= f.w * f.h;
      this.fields.delete(oldest);
    }
    return field;
  }

  /** Solid-colour glyph bitmap. Sizes snap to a few buckets so zooming does not flood the cache. */
  public sprite(char: string, fontCss: string, devicePx: number, color: string): GlyphSprite | null {
    const bucket = devicePx <= 40 ? 40 : devicePx <= 80 ? 80 : devicePx <= 160 ? 160 : devicePx <= 260 ? 260 : 400;
    const key = `${char}|${bucket}|${color}|${fontCss}`;
    const hit = this.sprites.get(key);
    if (hit) {
      this.sprites.delete(key);
      this.sprites.set(key, hit);
      return hit;
    }
    const wide = Math.max(1, this.ink(char, fontCss).advance);
    const em = SPRITE_EM * wide;
    const canvas = createCanvas(bucket * em, bucket * em);
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return null;
    ctx.font = `${META_WEIGHT} ${bucket}px ${fontCss}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(char, canvas.width / 2, canvas.height / 2);
    const sprite: GlyphSprite = { canvas, em };
    this.sprites.set(key, sprite);
    this.spriteBytes += canvas.width * canvas.height * 4;
    while (this.spriteBytes > 40_000_000 && this.sprites.size > 8) {
      const oldest = this.sprites.keys().next().value as string;
      const s = this.sprites.get(oldest)!;
      this.spriteBytes -= s.canvas.width * s.canvas.height * 4;
      this.sprites.delete(oldest);
    }
    return sprite;
  }

  /** Draws text (or centred rows split by line breaks) so its real ink exactly fits the box, keeping proportions. */
  public fillFitted(
    ctx: CanvasRenderingContext2D,
    text: string,
    fontCss: string,
    x: number,
    y: number,
    w: number,
    h: number,
    options: { stretch?: boolean; minInkW?: number; minInkH?: number } = {}
  ): void {
    const m = this.ink(text, fontCss);
    // The floors keep hairline glyphs such as 一 or l from being blown up into solid slabs
    let sx = w / (Math.max(m.width, options.minInkW ?? 0) * PROBE_PX);
    let sy = h / (Math.max(m.height, options.minInkH ?? (options.stretch ? 0 : 0.56)) * PROBE_PX);
    if (!options.stretch) {
      const s = Math.min(sx, sy);
      sx = s;
      sy = s;
    }
    if (!(sx > 0) || !(sy > 0) || !Number.isFinite(sx) || !Number.isFinite(sy)) return;
    const inkW = m.width * PROBE_PX * sx;
    const inkH = m.height * PROBE_PX * sy;
    ctx.save();
    ctx.translate(x + (w - inkW) / 2, y + (h - inkH) / 2);
    ctx.scale(sx, sy);
    ctx.font = `${META_WEIGHT} ${PROBE_PX}px ${fontCss}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const rows = text.split('\n');
    rows.forEach((row, k) => {
      const r = rows.length > 1 ? this.ink(row, fontCss) : m;
      ctx.fillText(row, ((m.width - r.width) / 2 - r.left) * PROBE_PX, (m.ascent + k * ROW_EM) * PROBE_PX);
    });
    ctx.restore();
  }
}

/** Draws a sprite centred on (x, y) at `fontPx`. */
export function drawSprite(
  ctx: CanvasRenderingContext2D,
  sprite: GlyphSprite | null,
  x: number,
  y: number,
  fontPx: number
): void {
  if (!sprite) return;
  const s = fontPx * sprite.em;
  ctx.drawImage(sprite.canvas, x - s / 2, y - s / 2, s, s);
}

/** Adds a rounded rectangle to the path; older Android WebViews have no `roundRect`. */
export function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const c = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.moveTo(x + c, y);
  ctx.arcTo(x + w, y, x + w, y + h, c);
  ctx.arcTo(x + w, y + h, x, y + h, c);
  ctx.arcTo(x, y + h, x, y, c);
  ctx.arcTo(x, y, x + w, y, c);
  ctx.closePath();
}
