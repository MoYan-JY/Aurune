// SPDX-License-Identifier: GPL-3.0-only

/**
 * Aurune Phase 2 Pure Math, Physical Optics & Simulation Kernels
 *
 * Deterministic unit-testable computational kernels for the 5 Phase 2 flagship engines:
 * 1. WebGL2 FBO Float/Half-Float Capability Probing & Safe Allocation (< 32MB VRAM cap)
 * 2. Letterpress Matrix (Guillotine 2×2/3×2 lead-block packer + underdamped press spring + roll code)
 * 3. Raindrop Ink Pond (8-wave analytic concentric pond surface + bounded normal & Fresnel fallback)
 * 4. Frost Etch (Procedural dendritic frost noise field + monotonic refreeze decay + meniscus optics)
 * 5. Midnight Commuter (Damped straphanger pendulum + BPM rail jolt + 3-habitat narrative state machine)
 * 6. Oscilloscope Vector (XY Lissajous curve sampler + CRT phosphor exponential decay & cool shift)
 */

import { createSeededRng, hashLayoutSeed, type LyricToken } from '../core';

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

// ============================================================================
// 0. WebGL2 Ping-Pong FBO Capability Probe & Safe Framebuffer Allocation
// ============================================================================

export type FboTextureFormat = 'rgba16f' | 'rgba8';

export interface CheckedFboTarget {
  width: number;
  height: number;
  format: FboTextureFormat;
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  byteSize: number;
}

/**
 * Probes WebGL2 renderable float / half-float FBO support safely without throwing.
 * Falls back cleanly to `'rgba8'` (`UNSIGNED_BYTE`) on older / mobile GPU drivers.
 */
export function probeFloatFboSupport(gl: WebGL2RenderingContext | null): FboTextureFormat {
  if (!gl) return 'rgba8';
  try {
    const extFloat = gl.getExtension('EXT_color_buffer_float');
    const extHalf = gl.getExtension('EXT_color_buffer_half_float');
    if (extFloat || extHalf) {
      return 'rgba16f';
    }
  } catch {
    // ignore extension probe failures
  }
  return 'rgba8';
}

/** Estimates RGBA FBO memory footprint in bytes (used to enforce the < 32MB VRAM guardrail). */
export function estimateFboMemoryBytes(
  width: number,
  height: number,
  targetCount: number,
  format: FboTextureFormat
): number {
  const bytesPerPixel = format === 'rgba16f' ? 8 : 4;
  return Math.max(0, Math.floor(width)) * Math.max(0, Math.floor(height)) * bytesPerPixel * Math.max(1, targetCount);
}

/**
 * Allocates a WebGL2 texture + FBO, verifies `FRAMEBUFFER_COMPLETE`, and automatically
 * downgrades `rgba16f -> rgba8` if the driver rejects half-float rendering.
 */
export function createCheckedFbo(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  preferHalfFloat = true
): CheckedFboTarget | null {
  const w = Math.max(8, Math.floor(width));
  const h = Math.max(8, Math.floor(height));
  const preferred: FboTextureFormat = preferHalfFloat ? probeFloatFboSupport(gl) : 'rgba8';
  const attempts: FboTextureFormat[] = preferred === 'rgba16f' ? ['rgba16f', 'rgba8'] : ['rgba8'];

  for (const fmt of attempts) {
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) {
      if (tex) gl.deleteTexture(tex);
      if (fbo) gl.deleteFramebuffer(fbo);
      continue;
    }

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const internalFormat = fmt === 'rgba16f' ? gl.RGBA16F : gl.RGBA8;
    const type = fmt === 'rgba16f' ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, gl.RGBA, type, null);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (status === gl.FRAMEBUFFER_COMPLETE) {
      return {
        width: w,
        height: h,
        format: fmt,
        fbo,
        tex,
        byteSize: estimateFboMemoryBytes(w, h, 1, fmt),
      };
    }

    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);
  }
  return null;
}

// ============================================================================
// 1. Letterpress Matrix — Guillotine Lead-Block Grid Packer & Stamp Spring
// ============================================================================

export interface LetterpressBlock {
  token: LyricToken;
  col: number;
  row: number;
  colSpan: number;
  rowSpan: number;
  orientation: 'horizontal' | 'vertical';
}

export interface LetterpressGridLayout {
  cols: number;
  rows: number;
  seed: number;
  blocks: LetterpressBlock[];
}

export interface LetterpressStampKinematics {
  /** Underdamped press scale (k=360, c=22): peaks ~1.16, dips ~0.96, settles at 1.0. */
  scale: number;
  /** Ink roller sweep progress [0..1] along main axis (easeOutQuart). */
  inkSweep: number;
  /** Capillary ink bleed into xuan-paper fibers in px [0..2.2]. */
  inkBleedPx: number;
}

const CJK_NUMS = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

/** Formats a classic lead-type margin stamp such as `卷○三 · 02:14`. */
export function formatTraditionalRollCode(lineIndex: number, timeSec: number): string {
  const num = Math.max(1, Math.floor(lineIndex) + 1);
  const tens = Math.floor((num % 100) / 10);
  const ones = num % 10;
  const roll = tens === 0 ? `○${CJK_NUMS[ones]}` : `${CJK_NUMS[tens]}${CJK_NUMS[ones]}`;
  const safeSec = Math.max(0, Math.floor(Number.isFinite(timeSec) ? timeSec : 0));
  const mm = String(Math.floor(safeSec / 60)).padStart(2, '0');
  const ss = String(safeSec % 60).padStart(2, '0');
  return `卷${roll} · ${mm}:${ss}`;
}

/**
 * Deterministic Guillotine lead-plate grid packer for `lyric_letterpress_matrix`.
 * Hero tokens claim `2×2` or `3×2` breakout horizontal blocks; secondary/bridge tokens
 * occupy `1×1` or `1×2` vertical lead columns. Guarantees zero cell overlap.
 */
export function packLetterpressGuillotineGrid(
  tokens: readonly LyricToken[],
  lineIndex: number,
  lineText: string,
  cols = 6,
  rows = 4
): LetterpressGridLayout {
  const seed = hashLayoutSeed(lineIndex, lineText);
  const safeCols = Math.max(4, Math.floor(cols));
  const safeRows = Math.max(3, Math.floor(rows));
  if (tokens.length === 0) {
    return { cols: safeCols, rows: safeRows, seed, blocks: [] };
  }

  const rng = createSeededRng(seed);
  const occupied = new Uint8Array(safeCols * safeRows);
  const blocks: LetterpressBlock[] = [];

  const isFree = (c: number, r: number, cs: number, rs: number): boolean => {
    if (c < 0 || r < 0 || c + cs > safeCols || r + rs > safeRows) return false;
    for (let y = r; y < r + rs; y++) {
      for (let x = c; x < c + cs; x++) {
        if (occupied[y * safeCols + x]) return false;
      }
    }
    return true;
  };

  const occupy = (c: number, r: number, cs: number, rs: number): void => {
    for (let y = r; y < r + rs; y++) {
      for (let x = c; x < c + cs; x++) {
        occupied[y * safeCols + x] = 1;
      }
    }
  };

  // Place hero blocks first near optical center-right, then fill remaining tokens cleanly
  const order = tokens
    .map((token, idx) => ({ token, idx }))
    .sort((a, b) => {
      const aHero = a.token.tier === 'hero' ? 1 : 0;
      const bHero = b.token.tier === 'hero' ? 1 : 0;
      if (aHero !== bHero) return bHero - aHero;
      return a.idx - b.idx;
    });

  for (const item of order) {
    const tk = item.token;
    const charLen = Array.from(tk.text).length;
    const desiredSpans: Array<[number, number, 'horizontal' | 'vertical']> =
      tk.tier === 'hero'
        ? charLen >= 3
          ? [
              [3, 2, 'horizontal'],
              [2, 2, 'horizontal'],
              [2, 1, 'horizontal'],
              [1, 1, 'horizontal'],
            ]
          : [
              [2, 2, 'horizontal'],
              [2, 1, 'horizontal'],
              [1, 1, 'horizontal'],
            ]
        : charLen >= 2
          ? [
              [1, 2, 'vertical'],
              [2, 1, 'horizontal'],
              [1, 1, 'vertical'],
            ]
          : [[1, 1, 'vertical']];

    let placed = false;
    for (const [cs, rs, orientation] of desiredSpans) {
      // Right-to-left traditional column scan with deterministic vertical offset
      const startRowBias = Math.floor(rng() * Math.max(1, safeRows - rs + 1));
      for (let c = safeCols - cs; c >= 0 && !placed; c--) {
        for (let ro = 0; ro <= safeRows - rs && !placed; ro++) {
          const r = (ro + startRowBias) % (safeRows - rs + 1);
          if (isFree(c, r, cs, rs)) {
            occupy(c, r, cs, rs);
            blocks.push({ token: tk, col: c, row: r, colSpan: cs, rowSpan: rs, orientation });
            placed = true;
          }
        }
      }
      if (placed) break;
    }
  }

  // Restore original reading order for clean animation indexing
  const indexLookup = new Map(tokens.map((t, i) => [t.id, i]));
  blocks.sort((a, b) => (indexLookup.get(a.token.id) ?? 0) - (indexLookup.get(b.token.id) ?? 0));

  return { cols: safeCols, rows: safeRows, seed, blocks };
}

/**
 * Evaluates the Letterpress underdamped press spring (k=360, c=22 -> 1.16 -> 0.96 -> 1.0),
 * ink roller easeOutQuart sweep, and capillary fiber bleed radius (0..2.2px).
 */
export function evaluateLetterpressStampSpring(elapsedSec: number, vocalEnergy = 0.5): LetterpressStampKinematics {
  if (!Number.isFinite(elapsedSec) || elapsedSec <= 0) {
    return { scale: 1.16, inkSweep: 0, inkBleedPx: 0 };
  }
  const t = Math.min(2.0, elapsedSec);
  // Analytical underdamped harmonic solution for k=360, c=22: zeta*wn = 11, wd = sqrt(360 - 121) ≈ 15.46
  const zetaWn = 11.0;
  const wd = Math.sqrt(360 - zetaWn * zetaWn);
  const env = Math.exp(-zetaWn * t);
  const scale = 1.0 + 0.16 * env * (Math.cos(wd * t) - (zetaWn / wd) * 0.45 * Math.sin(wd * t));

  const sweepU = clamp(t / (0.22 - clamp(vocalEnergy, 0, 1) * 0.05), 0, 1);
  const inkSweep = 1 - Math.pow(1 - sweepU, 4); // easeOutQuart
  const inkBleedPx = Number((inkSweep * (1.2 + clamp(vocalEnergy, 0, 1) * 1.0)).toFixed(3));

  return {
    scale: Number(clamp(scale, 0.92, 1.2).toFixed(4)),
    inkSweep: Number(inkSweep.toFixed(4)),
    inkBleedPx,
  };
}

// ============================================================================
// 2. Raindrop Ink Pond — 8-Wave Analytic Concentric Ripple & Normal Fallback
// ============================================================================

export interface PondRippleImpulse {
  x: number; // [0..1]
  y: number; // [0..1]
  startSec: number;
  amp: number; // [0..1]
  wavelength: number; // normalized UV wavelength, e.g. 0.045..0.11
}

export interface PondSurfaceSample {
  height: number;
  normal: [number, number, number];
  fresnel: number;
}

/**
 * Evaluates 8 superposed damped concentric water ripples + analytical surface normal & Fresnel moonlight.
 * Used directly by `eco` tier and whenever float/half-float Ping-Pong FBO is unavailable.
 */
export function evaluateAnalyticPondField(
  u: number,
  v: number,
  timeSec: number,
  ripples: readonly PondRippleImpulse[]
): PondSurfaceSample {
  let h = 0;
  let dhdu = 0;
  let dhdv = 0;
  const maxWaves = Math.min(8, ripples.length);

  for (let i = 0; i < maxWaves; i++) {
    const r = ripples[i];
    const age = timeSec - r.startSec;
    if (age < 0 || age > 4.2) continue;

    const dx = u - r.x;
    const dy = v - r.y;
    const dist = Math.hypot(dx, dy) + 1e-4;
    const speed = 0.24;
    const waveFront = age * speed;
    const band = Math.exp(-Math.pow((dist - waveFront) / Math.max(0.03, r.wavelength * 1.6), 2));
    const decay = Math.exp(-age * 1.15) * band * r.amp;
    if (decay < 0.002) continue;

    const k = (Math.PI * 2) / Math.max(0.025, r.wavelength);
    const phase = k * (dist - waveFront);
    const sinP = Math.sin(phase);
    const cosP = Math.cos(phase);

    h += decay * sinP;
    const dRadial = decay * k * cosP * 0.022;
    dhdu += dRadial * (dx / dist);
    dhdv += dRadial * (dy / dist);
  }

  let nx = -dhdu;
  let ny = -dhdv;
  let nz = 1.0;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len;
  ny /= len;
  nz /= len;

  const fresnel = Math.pow(clamp(1 - nz, 0, 1), 2.2);
  return {
    height: clamp(h, -1.5, 1.5),
    normal: [nx, ny, nz],
    fresnel: clamp(fresnel, 0, 1),
  };
}

// ============================================================================
// 3. Frost Etch — Procedural Dendritic Frost Texture, Refreeze & Meniscus Optics
// ============================================================================

export interface FrostMeniscusResult {
  /** Beer-Lambert wet dark edge absorption factor in [0, 1]. */
  darkRim: number;
  /** Lit-side specular meniscus bright rim factor in [0, 1]. */
  specularRim: number;
}

/**
 * Generates deterministic multi-channel frost texture pixels (`size × size` RGBA):
 * - R: dendritic fractal ice-branch distance growth field
 * - G, B: high-frequency crystal micro-facet normal (encoded 0..255)
 * - A: local frost crystal thickness
 */
export function buildFrostNoisePixels(size = 128, seed = 60612): Uint8Array {
  const s = Math.max(16, Math.min(256, Math.floor(size)));
  const out = new Uint8Array(s * s * 4);
  const rng = createSeededRng(seed);

  // Generate 16 fractal crystal nucleation centers
  const nuclei: Array<{ x: number; y: number; ang: number }> = [];
  for (let i = 0; i < 16; i++) {
    nuclei.push({ x: rng(), y: rng(), ang: rng() * Math.PI * 2 });
  }

  for (let y = 0; y < s; y++) {
    const v = y / s;
    for (let x = 0; x < s; x++) {
      const u = x / s;
      let minBranch = 1.0;
      let gx = 0;
      let gy = 0;

      for (let i = 0; i < nuclei.length; i++) {
        const n = nuclei[i];
        const dx = u - n.x;
        const dy = v - n.y;
        const dist = Math.hypot(dx, dy);
        const theta = Math.atan2(dy, dx) - n.ang;
        // 6-fold hexagonal dendritic snow-crystal symmetry
        const dendrite = 0.5 + 0.5 * Math.cos(theta * 6.0 + dist * 28.0);
        const field = dist * (0.72 + dendrite * 0.45);
        if (field < minBranch) {
          minBranch = field;
          gx = Math.cos(theta * 6.0) * 0.5;
          gy = Math.sin(theta * 6.0) * 0.5;
        }
      }

      const branchVal = clamp(1.0 - minBranch * 2.8, 0, 1);
      const crystalMicro = 0.5 + 0.5 * Math.sin(u * 92.0 + v * 67.0) * Math.cos(u * 53.0 - v * 81.0);
      const thickness = clamp(0.35 + branchVal * 0.48 + crystalMicro * 0.17, 0, 1);

      const idx = (y * s + x) * 4;
      out[idx] = Math.round(branchVal * 255);
      out[idx + 1] = Math.round(clamp(0.5 + gx * 0.45 + (crystalMicro - 0.5) * 0.25, 0, 1) * 255);
      out[idx + 2] = Math.round(clamp(0.5 + gy * 0.45 - (crystalMicro - 0.5) * 0.25, 0, 1) * 255);
      out[idx + 3] = Math.round(thickness * 255);
    }
  }
  return out;
}

/**
 * Monotonic frame-rate-independent frost refreeze decay (`mask *= 0.994` per 60Hz frame).
 */
export function stepFrostRefreezeMask(currentMask: number, dtSec: number, decayPer60Hz = 0.994): number {
  const m = clamp(currentMask, 0, 1);
  const dt = clamp(dtSec, 0, 0.2);
  const factor = Math.pow(clamp(decayPer60Hz, 0.85, 0.9999), dt * 60);
  return clamp(m * factor, 0, 1);
}

/**
 * Dual-layer meniscus optics along melted frost stroke boundary:
 * - Beer-Lambert dark wet absorption rim on back-lit edge
 * - Specular meniscus bright highlight on side facing street/aurora light
 */
export function computeFrostMeniscusOptical(
  maskVal: number,
  gradX: number,
  gradY: number,
  lightDirX = 0.65,
  lightDirY = -0.76
): FrostMeniscusResult {
  const m = clamp(maskVal, 0, 1);
  // Meniscus exists right along the melt boundary (0.12 < m < 0.82)
  const rimBand = Math.exp(-Math.pow((m - 0.44) / 0.22, 2));
  const gLen = Math.hypot(gradX, gradY);
  if (gLen < 1e-4) {
    return { darkRim: rimBand * 0.25, specularRim: 0 };
  }
  const dot = (gradX / gLen) * lightDirX + (gradY / gLen) * lightDirY;
  return {
    darkRim: clamp(rimBand * Math.max(0, -dot * 0.85 + 0.2), 0, 1),
    specularRim: clamp(rimBand * Math.pow(Math.max(0, dot), 1.6), 0, 1),
  };
}

// ============================================================================
// 4. Midnight Commuter — Physical Pendulum Straphanger & 3-Habitat Narrative
// ============================================================================

export interface StraphangerPendulumState {
  angleRad: number;
  angularVel: number;
}

export type CommuterNarrativeZone = 'window_reflection' | 'station_lightbox' | 'bridge_panorama';

export interface CommuterNarrativeState {
  zone: CommuterNarrativeZone;
  /** 180ms tunnel-exit cold-white fluorescent flash intensity [0..1] (always 0 in reducedMotion). */
  tunnelFlash: number;
  /** Horizontal speed-blur intensity [0..1] during tunnel exit. */
  speedBlur: number;
  /** Train cruising speed multiplier. */
  trainSpeed: number;
}

/**
 * Advances a physical damped straphanger handle pendulum:
 * θ'' = -(g/L) * sin(θ) - damping * θ' + trainAccel
 * Uses sub-stepping (<= 1/120s) for rock-solid numerical stability across refresh rates.
 */
export function stepStraphangerPendulum(
  state: StraphangerPendulumState,
  dtSec: number,
  trainAccel: number,
  gravityOverLength = 14.0,
  damping = 1.65
): StraphangerPendulumState {
  const totalDt = clamp(dtSec, 0, 0.1);
  if (totalDt <= 0) return { ...state };

  let theta = clamp(state.angleRad, -0.75, 0.75);
  let omega = clamp(state.angularVel, -6, 6);
  const accel = clamp(trainAccel, -12, 12);

  const steps = Math.max(1, Math.ceil(totalDt / (1 / 120)));
  const h = totalDt / steps;
  for (let i = 0; i < steps; i++) {
    const alpha = -gravityOverLength * Math.sin(theta) - damping * omega + accel;
    omega += alpha * h;
    theta = clamp(theta + omega * h, -0.68, 0.68);
  }
  return { angleRad: theta, angularVel: omega };
}

/** Subtle BPM-locked rail-joint vertical bump displacement in px. */
export function computeRailBounceY(timeSec: number, bpm = 112): number {
  const safeBpm = clamp(bpm, 55, 200);
  const period = 60 / safeBpm;
  const phase = ((timeSec % period) + period) % period / period;
  const jointA = Math.exp(-Math.pow((phase - 0.08) / 0.04, 2));
  const jointB = Math.exp(-Math.pow((phase - 0.19) / 0.035, 2)) * 0.65;
  return Number(((jointA + jointB) * 2.4).toFixed(3));
}

/**
 * Evaluates the 3-habitat commuter narrative relay:
 * - Verse: window_reflection
 * - Pre-chorus / station approach: station_lightbox
 * - Chorus: bridge_panorama (with 180ms tunnel-exit fluorescent flash unless reducedMotion)
 */
export function evaluateCommuterNarrative(params: {
  chorusEnergy: number;
  lineIndex: number;
  tunnelElapsedSec: number;
  reducedMotion?: boolean;
}): CommuterNarrativeState {
  const c = clamp(params.chorusEnergy, 0, 1);
  let zone: CommuterNarrativeZone = 'window_reflection';
  if (c >= 0.6) {
    zone = 'bridge_panorama';
  } else if (c >= 0.42 || params.lineIndex % 5 === 4) {
    zone = 'station_lightbox';
  }

  const inFlashWindow =
    !params.reducedMotion && params.tunnelElapsedSec >= 0 && params.tunnelElapsedSec < 0.18;
  const tunnelFlash = inFlashWindow
    ? clamp(Math.sin((params.tunnelElapsedSec / 0.18) * Math.PI), 0, 1)
    : 0;

  return {
    zone,
    tunnelFlash: Number(tunnelFlash.toFixed(4)),
    speedBlur: params.reducedMotion ? 0 : Number((tunnelFlash * 0.85).toFixed(4)),
    trainSpeed: zone === 'bridge_panorama' ? 1.45 : zone === 'station_lightbox' ? 1.18 : 0.92,
  };
}

// ============================================================================
// 5. Oscilloscope Vector — XY Lissajous Sampler & CRT Phosphor Persistence
// ============================================================================

export interface LissajousPoint {
  x: number; // [-1..1]
  y: number; // [-1..1]
}

/**
 * Downsamples stereo time-domain L/R waveforms into bounded XY Lissajous points
 * (`1024` ultra / `512` balanced / `256` eco).
 */
export function sampleLissajousCurve(
  waveLeft: Float32Array | readonly number[] | undefined,
  waveRight: Float32Array | readonly number[] | undefined,
  targetPoints = 512
): LissajousPoint[] {
  const count = Math.max(16, Math.min(1024, Math.floor(targetPoints)));
  if (!waveLeft || !waveRight || waveLeft.length === 0 || waveRight.length === 0) {
    return [];
  }
  const srcLen = Math.min(waveLeft.length, waveRight.length);
  const out: LissajousPoint[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const idx = Math.min(srcLen - 1, Math.floor((i / count) * srcLen));
    out[i] = {
      x: clamp(waveLeft[idx], -1, 1),
      y: clamp(waveRight[idx], -1, 1),
    };
  }
  return out;
}

/**
 * Exact CRT phosphor persistence attenuation factor per frame: `fade = exp(-dt * decayRate)` (blueprint default 3.8).
 */
export function computePhosphorDecayFactor(dtSec: number, decayRate = 3.8): number {
  const dt = clamp(dtSec, 0, 0.25);
  const rate = Math.max(0.2, decayRate);
  return Number(Math.exp(-dt * rate).toFixed(5));
}
