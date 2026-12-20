// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  AURUNE_TRAINED_PROFILES,
  buildMasterFxFromPreset,
  computeMasterFxDspParams,
  DEFAULT_MASTER_FX_SETTINGS,
  MASTER_FX_PRESETS,
  normalizeMasterFxPresetId,
  OUTPUT_DEVICE_PROFILES,
  parseAuruneFxPackage,
  parseAutoEqParametricText,
  serializeAuruneFxPackage,
  type FlagshipMasterFxPresetId,
} from '@meloharbor/shared';
import {
  AuruneAae2DspKernel,
  estimateCubic4xTruePeak,
} from '../../apps/renderer/src/audio/AuruneMasterWorklet';
import {
  synthesizeGrandHallBrirSamples,
  synthesizeOutOfHead51StageIrSamples,
  synthesizeVirtual714DomeBrirSamples,
} from '../../apps/renderer/src/audio/MasterEffectsDsp';

const SR = 48000;
const FLAGSHIP_IDS: FlagshipMasterFxPresetId[] = [
  'aurune_viper_pro',
  'aurune_dome_atmos',
  'aurune_aurora_orbit',
  'aurune_velvet_vocal',
  'aurune_stage_x',
  'aurune_harman_lab',
  'aurune_midnight_ref',
  'aurune_speaker_max',
];

/** Deterministic PRNG for reproducible acoustic measurement */
function makeRng(seed = 0x20261206) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

/** Synthesizes a realistic broadband stereo music probe (sub-bass + vocals + wide stereo + air) */
function makeStereoMusicSignal(durationSec: number, sr = SR): { L: Float32Array; R: Float32Array } {
  const n = Math.floor(sr * durationSec);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const rng = makeRng(0xabc12345);
  // Paul Kellet pink noise state per channel
  let b0L = 0, b1L = 0, b2L = 0, b0R = 0, b1R = 0, b2R = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const wL = rng();
    const wR = rng();
    b0L = 0.99765 * b0L + wL * 0.099046;
    b1L = 0.96300 * b1L + wL * 0.2965164;
    b2L = 0.57000 * b2L + wL * 1.0526913;
    const pinkL = (b0L + b1L + b2L + wL * 0.1848) * 0.06;

    b0R = 0.99765 * b0R + wR * 0.099046;
    b1R = 0.96300 * b1R + wR * 0.2965164;
    b2R = 0.57000 * b2R + wR * 1.0526913;
    const pinkR = (b0R + b1R + b2R + wR * 0.1848) * 0.06;

    // Shared center sub-bass + vocal fundamental + slightly decorrelated stereo harmonics
    const sub = 0.14 * Math.sin(2 * Math.PI * 62 * t);
    const vocal = 0.09 * Math.sin(2 * Math.PI * 330 * t) + 0.05 * Math.sin(2 * Math.PI * 1320 * t);
    const padL = 0.05 * Math.sin(2 * Math.PI * 520 * t + 0.2);
    const padR = 0.05 * Math.sin(2 * Math.PI * 523 * t + 1.4);

    L[i] = sub + vocal + padL + 0.72 * pinkL + 0.28 * pinkR;
    R[i] = sub + vocal + padR + 0.72 * pinkR + 0.28 * pinkL;
  }
  return { L, R };
}

/** Simple 2-stage ITU-R BS.1770 K-weighted LUFS measurement (after initial settle offset) */
function measureKWeightedLufs(L: Float32Array, R: Float32Array, startSample: number, sr = SR): number {
  // 60Hz HP + +4dB 1.68kHz HS biquads
  const calc = (type: 'hp' | 'hs', fc: number, gainDb: number) => {
    const w0 = (2 * Math.PI * fc) / sr;
    const cosW = Math.cos(w0), sinW = Math.sin(w0);
    const alpha = sinW / (2 * Math.SQRT1_2);
    const A = Math.pow(10, gainDb / 40);
    if (type === 'hp') {
      const a0 = 1 + alpha;
      return { b0: (1 + cosW) * 0.5 / a0, b1: -(1 + cosW) / a0, b2: (1 + cosW) * 0.5 / a0, a1: -2 * cosW / a0, a2: (1 - alpha) / a0 };
    }
    const sq = 2 * Math.sqrt(A) * alpha;
    const a0 = A + 1 - (A - 1) * cosW + sq;
    return {
      b0: (A * (A + 1 + (A - 1) * cosW + sq)) / a0,
      b1: (-2 * A * (A - 1 + (A + 1) * cosW)) / a0,
      b2: (A * (A + 1 + (A - 1) * cosW - sq)) / a0,
      a1: (2 * (A - 1 - (A + 1) * cosW)) / a0,
      a2: (A + 1 - (A - 1) * cosW - sq) / a0,
    };
  };
  const hp = calc('hp', 60, 0);
  const hs = calc('hs', 1680, 4.0);
  let hp1L = 0, hp2L = 0, hs1L = 0, hs2L = 0;
  let hp1R = 0, hp2R = 0, hs1R = 0, hs2R = 0;
  let sumSq = 0;
  let count = 0;
  for (let i = 0; i < L.length; i++) {
    const xL = L[i], xR = R[i];
    const y1L = hp.b0 * xL + hp1L; hp1L = hp.b1 * xL - hp.a1 * y1L + hp2L; hp2L = hp.b2 * xL - hp.a2 * y1L;
    const y2L = hs.b0 * y1L + hs1L; hs1L = hs.b1 * y1L - hs.a1 * y2L + hs2L; hs2L = hs.b2 * y1L - hs.a2 * y2L;
    const y1R = hp.b0 * xR + hp1R; hp1R = hp.b1 * xR - hp.a1 * y1R + hp2R; hp2R = hp.b2 * xR - hp.a2 * y1R;
    const y2R = hs.b0 * y1R + hs1R; hs1R = hs.b1 * y1R - hs.a1 * y2R + hs2R; hs2R = hs.b2 * y1R - hs.a2 * y2R;
    if (i >= startSample) {
      sumSq += 0.5 * (y2L * y2L + y2R * y2R);
      count++;
    }
  }
  return -0.691 + 10 * Math.log10(Math.max(1e-12, sumSq / Math.max(1, count)));
}

/** Runs stereo signal through AuruneAae2DspKernel in realistic 128-sample WebAudio quanta */
function runKernelBlocks(
  kernel: AuruneAae2DspKernel,
  inL: Float32Array,
  inR: Float32Array
): { outL: Float32Array; outR: Float32Array } {
  const n = inL.length;
  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  const q = 128;
  const bInL = new Float32Array(q);
  const bInR = new Float32Array(q);
  const bOutL = new Float32Array(q);
  const bOutR = new Float32Array(q);
  for (let off = 0; off < n; off += q) {
    const len = Math.min(q, n - off);
    bInL.fill(0); bInR.fill(0);
    bInL.set(inL.subarray(off, off + len));
    bInR.set(inR.subarray(off, off + len));
    kernel.processBlock(bInL, bInR, bOutL, bOutR);
    outL.set(bOutL.subarray(0, len), off);
    outR.set(bOutR.subarray(0, len), off);
  }
  return { outL, outR };
}

/** 2nd-order Butterworth highpass energy helper (for measuring >14kHz Clari-Fi restoration) */
function measureHighpassRmsDb(buf: Float32Array, fc: number, startSample: number, sr = SR): number {
  const w0 = (2 * Math.PI * fc) / sr;
  const cosW = Math.cos(w0), sinW = Math.sin(w0);
  const alpha = sinW / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = (1 + cosW) * 0.5 / a0, b1 = -(1 + cosW) / a0, b2 = (1 + cosW) * 0.5 / a0;
  const a1 = -2 * cosW / a0, a2 = (1 - alpha) / a0;
  let z1 = 0, z2 = 0, z3 = 0, z4 = 0, sq = 0, cnt = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const y1 = b0 * x + z1; z1 = b1 * x - a1 * y1 + z2; z2 = b2 * x - a2 * y1;
    const y2 = b0 * y1 + z3; z3 = b1 * y1 - a1 * y2 + z4; z4 = b2 * y1 - a2 * y2;
    if (i >= startSample) { sq += y2 * y2; cnt++; }
  }
  return 10 * Math.log10(Math.max(1e-12, sq / Math.max(1, cnt)));
}

describe('M15 Aurune Acoustic Engine v3 (AAE-3) — Hard Psychoacoustic Verification Gates', () => {
  it('exposes all 8 original trademark-free flagship presets + 6 output devices + legacy ID compatibility', () => {
    const presetIds = MASTER_FX_PRESETS.map((p) => p.id);
    expect(presetIds).toEqual(['off', ...FLAGSHIP_IDS]);
    expect(OUTPUT_DEVICE_PROFILES.map((d) => d.id)).toEqual([
      'in_ear',
      'over_ear',
      'laptop_speaker',
      'phone_speaker',
      'desktop_monitors',
      'car_audio',
    ]);
    // Legacy v1 preset IDs transparently resolve to AAE-2 flagships
    expect(normalizeMasterFxPresetId('cinema_surround')).toBe('aurune_stage_x');
    expect(normalizeMasterFxPresetId('pulse_bass')).toBe('aurune_viper_pro');
    expect(normalizeMasterFxPresetId('harman_target')).toBe('aurune_harman_lab');
    expect(normalizeMasterFxPresetId('bs2b_studio')).toBe('aurune_midnight_ref');
    for (const id of FLAGSHIP_IDS) {
      expect(AURUNE_TRAINED_PROFILES[id].epochs).toBeGreaterThan(0);
      expect(AURUNE_TRAINED_PROFILES[id].metrics.loudnessDeltaLu).toBeLessThanOrEqual(0.35);
    }
  });

  it('GATE 1 — Equal-Loudness Fairness: strict lock matches dry bypass within <= 0.35 LU & vivid mode never droops vocals/bass (<5ms latency)', () => {
    const { L, R } = makeStereoMusicSignal(2.6, SR);
    const settle = Math.floor(SR * 1.1);
    const dryLufs = measureKWeightedLufs(L, R, settle, SR);

    for (const pid of FLAGSHIP_IDS) {
      // 1) Strict Equal-Loudness A/B Lock Mode -> <= 0.35 LU
      const strictKernel = new AuruneAae2DspKernel(SR);
      const strictSettings = { ...buildMasterFxFromPreset(pid), strictLoudnessLock: true };
      strictKernel.updateParams(computeMasterFxDspParams(strictSettings, { volumeNorm: 0.65 }));
      const strictOut = runKernelBlocks(strictKernel, L, R);
      const strictLufs = measureKWeightedLufs(strictOut.outL, strictOut.outR, settle, SR);
      const strictDeltaLu = Math.abs(strictLufs - dryLufs);
      const telem = strictKernel.getTelemetry();

      expect(strictDeltaLu, `${pid} exceeded 0.35 LU strict lock gate (got ${strictDeltaLu.toFixed(3)} LU)`).toBeLessThanOrEqual(0.35);
      expect(telem.latencyMs).toBeLessThan(5.0);

      // 2) Default Vivid Mode (200Hz-3.2kHz Mid-Backbone) -> never gets pulled down by -2..-3 dB!
      const vividKernel = new AuruneAae2DspKernel(SR);
      vividKernel.updateParams(computeMasterFxDspParams(buildMasterFxFromPreset(pid), { volumeNorm: 0.65 }));
      const vividOut = runKernelBlocks(vividKernel, L, R);
      const vividLufs = measureKWeightedLufs(vividOut.outL, vividOut.outR, settle, SR);
      expect(vividLufs - dryLufs, `${pid} vivid mode sagged too far below dry`).toBeGreaterThan(-0.85);
    }
  });

  it('GATE 2 — Absolute Zero Clipping: -0.1 dBFS full-scale sub-bass stress stays <= -0.95 dBTP with zero NaN/Inf/DC', () => {
    const n = Math.floor(SR * 1.6);
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    const fullAmp = Math.pow(10, -0.1 / 20); // -0.1 dBFS!
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const beat = Math.sin(2 * Math.PI * 52 * t) * 0.72 + Math.sin(2 * Math.PI * 2400 * t) * 0.28;
      L[i] = Math.max(-fullAmp, Math.min(fullAmp, beat * 1.15));
      R[i] = Math.max(-fullAmp, Math.min(fullAmp, beat * 1.15));
    }

    const kernel = new AuruneAae2DspKernel(SR);
    const extreme = buildMasterFxFromPreset('aurune_viper_pro');
    extreme.bassBoost = 1.0;
    extreme.clarity = 1.0;
    kernel.updateParams(computeMasterFxDspParams(extreme, { volumeNorm: 1.0 }));
    const { outL, outR } = runKernelBlocks(kernel, L, R);

    let maxTp = 0;
    let sumL = 0, sumR = 0;
    for (let i = 4; i < n; i++) {
      expect(Number.isFinite(outL[i])).toBe(true);
      expect(Number.isFinite(outR[i])).toBe(true);
      const tpL = estimateCubic4xTruePeak(outL[i - 3], outL[i - 2], outL[i - 1], outL[i]);
      const tpR = estimateCubic4xTruePeak(outR[i - 3], outR[i - 2], outR[i - 1], outR[i]);
      if (tpL > maxTp) maxTp = tpL;
      if (tpR > maxTp) maxTp = tpR;
      if (i > SR * 0.5) { sumL += outL[i]; sumR += outR[i]; }
    }
    const maxTpDbtp = 20 * Math.log10(Math.max(1e-9, maxTp));
    const dcL = Math.abs(sumL / (n - SR * 0.5));
    const dcR = Math.abs(sumR / (n - SR * 0.5));

    expect(maxTpDbtp, `True-Peak exceeded -0.95 dBTP: ${maxTpDbtp.toFixed(2)}`).toBeLessThanOrEqual(-0.95);
    expect(dcL).toBeLessThan(0.005);
    expect(dcR).toBeLessThan(0.005);
  });

  it('GATE 3 — Mono Compatibility & Sub-Bass Phase Lock: all 8 profiles maintain corr >= +0.45, mono loss < 2.5dB, sub corr >= +0.98', () => {
    const { L, R } = makeStereoMusicSignal(1.8, SR);
    const start = Math.floor(SR * 0.6);

    for (const pid of FLAGSHIP_IDS) {
      const kernel = new AuruneAae2DspKernel(SR);
      kernel.updateParams(computeMasterFxDspParams(buildMasterFxFromPreset(pid)));
      const { outL, outR } = runKernelBlocks(kernel, L, R);

      let lr = 0, ll = 1e-12, rr = 1e-12, monoSq = 0, stereoSq = 0;
      for (let i = start; i < outL.length; i++) {
        const l = outL[i], r = outR[i];
        lr += l * r; ll += l * l; rr += r * r;
        const m = 0.5 * (l + r);
        monoSq += m * m;
        stereoSq += 0.5 * (l * l + r * r);
      }
      const corr = lr / Math.sqrt(ll * rr);
      const monoLossDb = 10 * Math.log10(Math.max(1e-12, stereoSq) / Math.max(1e-12, monoSq));
      const telem = kernel.getTelemetry();

      expect(corr, `${pid} mono correlation dropped below +0.45: ${corr.toFixed(3)}`).toBeGreaterThanOrEqual(0.45);
      expect(monoLossDb, `${pid} mono fold energy loss >= 2.5 dB: ${monoLossDb.toFixed(2)} dB`).toBeLessThan(2.5);
      expect(telem.subPhaseCorrelation, `${pid} sub (<110Hz) phase lock failed`).toBeGreaterThanOrEqual(0.98);
    }
  });

  it('GATE 4 — Clari-Fi Lossless Protection (<0.2dB silent on full-band) vs Lossy 14kHz Activation', () => {
    const n = Math.floor(SR * 1.4);
    const settle = Math.floor(SR * 0.5);
    const rng = makeRng(0x99887766);

    // 1) Full-band lossless white+pink broadband signal (plenty of natural >14kHz content)
    const fullL = new Float32Array(n);
    const fullR = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const v = rng() * 0.14;
      fullL[i] = v;
      fullR[i] = v;
    }

    // Configure Clari-Fi ONLY (flat voicing/sliders & zero DDC so we isolate pure Clari-Fi coloration!)
    const clariOnlySettings = {
      ...DEFAULT_MASTER_FX_SETTINGS,
      preset: 'custom' as const,
      advanced: { clariFiAmount: 0.9, autoMakeupEnabled: false },
    };
    const clariParams = {
      ...computeMasterFxDspParams(clariOnlySettings),
      ddcFilters: [],
      ddcPreampDb: 0,
    };

    const kLossless = new AuruneAae2DspKernel(SR);
    kLossless.updateParams(clariParams);
    const resLossless = runKernelBlocks(kLossless, fullL, fullR);
    const inHfFull = measureHighpassRmsDb(fullL, 14500, settle, SR);
    const outHfFull = measureHighpassRmsDb(resLossless.outL, 14500, settle, SR);
    expect(kLossless.getTelemetry().clariFiActivity).toBeLessThan(0.05);
    expect(Math.abs(outHfFull - inHfFull)).toBeLessThan(0.25);

    // 2) Simulated 128kbps MP3: strong 8.2kHz band, ZERO >14kHz content (brickwall cutoff!)
    const lossyL = new Float32Array(n);
    const lossyR = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const v = 0.14 * Math.sin(2 * Math.PI * 8200 * t) + 0.08 * Math.sin(2 * Math.PI * 1000 * t);
      lossyL[i] = v;
      lossyR[i] = v;
    }
    const kLossy = new AuruneAae2DspKernel(SR);
    kLossy.updateParams(clariParams);
    const resLossy = runKernelBlocks(kLossy, lossyL, lossyR);
    const inHfLossy = measureHighpassRmsDb(lossyL, 14500, settle, SR);
    const outHfLossy = measureHighpassRmsDb(resLossy.outL, 14500, settle, SR);
    // Exact DFT bin check at 16,400 Hz (2nd harmonic of 8,200 Hz) proves genuine >14kHz harmonic synthesis!
    const measureToneDb = (buf: Float32Array, freqHz: number) => {
      let re = 0, im = 0, cnt = 0;
      const w = (2 * Math.PI * freqHz) / SR;
      for (let i = settle; i < buf.length; i++) {
        re += buf[i] * Math.cos(w * i);
        im += buf[i] * Math.sin(w * i);
        cnt++;
      }
      const mag = (2 / Math.max(1, cnt)) * Math.hypot(re, im);
      return 20 * Math.log10(Math.max(1e-9, mag));
    };
    const in2ndHarmDb = measureToneDb(lossyL, 16400);
    const out2ndHarmDb = measureToneDb(resLossy.outL, 16400);
    expect(kLossy.getTelemetry().clariFiActivity).toBeGreaterThan(0.35);
    expect(outHfLossy - inHfLossy).toBeGreaterThan(1.2);
    expect(out2ndHarmDb - in2ndHarmDb).toBeGreaterThan(25.0);
  });

  it('GATE 5 — AutoEQ Parametric Parser & .aurunefx v2 Recipe Serialization/Validation', () => {
    const sampleAutoEq = `
      # Sennheiser HD650 AutoEQ (MIT)
      Preamp: -4.6 dB
      Filter 1: ON LSC Fc 105 Hz Gain 3.2 dB Q 0.71
      Filter 2: ON PK Fc 240 Hz Gain -1.4 dB Q 1.35
      Filter 3: OFF PK Fc 500 Hz Gain 9.0 dB Q 1.00
      Filter 4: ON HSC Fc 10000 Hz Gain -1.2 dB Q 0.71
    `;
    const eq = parseAutoEqParametricText(sampleAutoEq);
    expect(eq.ok).toBe(true);
    expect(eq.preampDb).toBe(-4.6);
    expect(eq.filters.length).toBe(3); // OFF filter ignored
    expect(eq.filters[0]).toEqual({ type: 'lowshelf', freqHz: 105, gainDb: 3.2, q: 0.71 });
    expect(eq.filters[2].type).toBe('highshelf');

    const badEq = parseAutoEqParametricText('random garbage text');
    expect(badEq.ok).toBe(false);

    // .aurunefx round-trip & sanitization
    const orig = buildMasterFxFromPreset('aurune_dome_atmos');
    orig.outputDevice = 'in_ear';
    const serialized = serializeAuruneFxPackage({ name: '测试穹顶', author: 'MoYan', settings: orig });
    const parsed = parseAuruneFxPackage(serialized);
    expect(parsed.ok).toBe(true);
    expect(parsed.pkg?.schema).toBe('aurunefx/v2');
    expect(parsed.pkg?.settings.preset).toBe('aurune_dome_atmos');
    expect(parsed.pkg?.settings.outputDevice).toBe('in_ear');

    // Invalid schema rejected
    expect(parseAuruneFxPackage('{"schema":"bad/v1"}').ok).toBe(false);
  });

  it('GATE 6 — Phase-Aligned LR4 Flatness: neutral pass-through stays strictly within < +-0.08 dB across 20Hz-20kHz', () => {
    // All gains/dynamics/widening strictly neutral, auto-makeup disabled -> pure 2-tier all-pass LR4 tree!
    const neutralSettings = {
      ...DEFAULT_MASTER_FX_SETTINGS,
      preset: 'custom' as const,
      effectIntensity: 1.0,
      advanced: {
        clariFiAmount: 0,
        transientAttack: 0,
        transientSustain: 0,
        bassPunch: 0,
        deEsserAmount: 0,
        vocalFocus: 0,
        mudControl: 0,
        spatialHeight: 0,
        diffSurround: 0,
        iso226Loudness: 0,
        autoMakeupEnabled: false,
        truePeakCeilingDb: -1.0,
        multiband: [
          { thresholdDb: -16, ratio: 1.0, attackMs: 14, releaseMs: 120, gainDb: 0 },
          { thresholdDb: -18, ratio: 1.0, attackMs: 16, releaseMs: 130, gainDb: 0 },
          { thresholdDb: -17, ratio: 1.0, attackMs: 10, releaseMs: 100, gainDb: 0 },
          { thresholdDb: -20, ratio: 1.0, attackMs: 6, releaseMs: 80, gainDb: 0 },
        ] as [
          { thresholdDb: number; ratio: number; attackMs: number; releaseMs: number; gainDb: number },
          { thresholdDb: number; ratio: number; attackMs: number; releaseMs: number; gainDb: number },
          { thresholdDb: number; ratio: number; attackMs: number; releaseMs: number; gainDb: number },
          { thresholdDb: number; ratio: number; attackMs: number; releaseMs: number; gainDb: number },
        ],
      },
    };
    const neutralParams = {
      ...computeMasterFxDspParams(neutralSettings, { volumeNorm: 0.75 }),
      ddcFilters: [],
      ddcPreampDb: 0,
    };
    expect(neutralParams.isBypassed).toBe(false);

    // Explicitly probe every crossover (110, 450, 4500 Hz) plus extreme edges (20 Hz & 19.5 kHz)!
    const probeFreqs = [20, 40, 80, 110, 220, 450, 1000, 2200, 4500, 7500, 10000, 14000, 17500, 19500];
    const settle = Math.floor(SR * 0.25);
    const measLen = Math.floor(SR * 0.5); // Exact 10 cycles @ 20Hz -> zero windowing ripple!
    const n = settle + measLen;

    for (const fc of probeFreqs) {
      const inL = new Float32Array(n);
      const inR = new Float32Array(n);
      const w = (2 * Math.PI * fc) / SR;
      for (let i = 0; i < n; i++) {
        const s = 0.2 * Math.sin(w * i);
        inL[i] = s;
        inR[i] = s;
      }
      const kernel = new AuruneAae2DspKernel(SR);
      kernel.updateParams(neutralParams);
      const { outL } = runKernelBlocks(kernel, inL, inR);

      let inSq = 0, outSq = 0;
      for (let i = settle; i < n; i++) {
        inSq += inL[i] * inL[i];
        outSq += outL[i] * outL[i];
      }
      const errDb = 10 * Math.log10(Math.max(1e-12, outSq) / Math.max(1e-12, inSq));
      expect(
        Math.abs(errDb),
        `Neutral LR4 phase-comb error at ${fc}Hz exceeded +-0.08 dB (got ${errDb.toFixed(4)} dB)`
      ).toBeLessThan(0.08);
    }
  });

  it('GATE 7 — Perceptual Distinctness, Anti-Collapse & Inter-Profile Separation Matrix + effectIntensity Scaling', () => {
    // 1) Anti-collapse parameter bounds check on all 6 RTX 4070 trained profiles
    for (const pid of FLAGSHIP_IDS) {
      const prof = AURUNE_TRAINED_PROFILES[pid];
      expect(prof.advanced.deEsserAmount, `${pid} deEsser out of [0.10, 0.35]`).toBeGreaterThanOrEqual(0.10);
      expect(prof.advanced.deEsserAmount, `${pid} deEsser out of [0.10, 0.35]`).toBeLessThanOrEqual(0.35);
      expect(prof.advanced.transientSustain, `${pid} transientSustain collapsed`).toBeGreaterThanOrEqual(-0.08);
      expect(prof.advanced.transientSustain, `${pid} transientSustain out of range`).toBeLessThanOrEqual(0.25);
    }

    // 2) Verify effectIntensity (0..1.5) scales cleanly & monotonically
    const p0 = computeMasterFxDspParams({ ...buildMasterFxFromPreset('aurune_dome_atmos'), effectIntensity: 0 });
    const p50 = computeMasterFxDspParams({ ...buildMasterFxFromPreset('aurune_dome_atmos'), effectIntensity: 0.5 });
    const p100 = computeMasterFxDspParams({ ...buildMasterFxFromPreset('aurune_dome_atmos'), effectIntensity: 1.0 });
    const p150 = computeMasterFxDspParams({ ...buildMasterFxFromPreset('aurune_dome_atmos'), effectIntensity: 1.5 });
    expect(p0.isBypassed).toBe(true);
    expect(p50.lowShelfDb).toBeLessThan(p100.lowShelfDb);
    expect(p100.lowShelfDb).toBeLessThan(p150.lowShelfDb);
    expect(p50.msSideGain).toBeLessThan(p100.msSideGain);
    expect(p100.msSideGain).toBeLessThanOrEqual(p150.msSideGain);
    expect(p150.msSideGain).toBeLessThanOrEqual(2.35);
    expect(p50.cinemaReverbWet).toBeLessThan(p100.cinemaReverbWet);
    expect(p100.cinemaReverbWet).toBeLessThan(p150.cinemaReverbWet);

    // 3) Measure real 48kHz acoustic fingerprints for all 6 profiles on a stereo music + kick/snare probe
    const { L, R } = makeStereoMusicSignal(1.8, SR);
    // Inject rhythmic kick (65Hz) + snare (1.8kHz) burst transients every 0.35s so transient punch is exercised!
    for (let i = 0; i < L.length; i++) {
      const t = i / SR;
      const beatPhase = t % 0.35;
      if (beatPhase < 0.045) {
        const env = Math.exp(-beatPhase / 0.012);
        const kick = 0.22 * env * Math.sin(2 * Math.PI * 65 * t);
        const snare = 0.14 * Math.exp(-beatPhase / 0.008) * Math.sin(2 * Math.PI * 1850 * t);
        L[i] += kick + snare;
        R[i] += kick + snare * 0.85;
      }
    }
    const settle = Math.floor(SR * 0.65);

    const measureBandDb = (sig: Float32Array, fHz: number) => {
      let re = 0, im = 0, cnt = 0;
      const w = (2 * Math.PI * fHz) / SR;
      for (let i = settle; i < sig.length; i++) {
        re += sig[i] * Math.cos(w * i);
        im += sig[i] * Math.sin(w * i);
        cnt++;
      }
      return 20 * Math.log10(Math.max(1e-9, (2 / Math.max(1, cnt)) * Math.hypot(re, im)));
    };
    const measureSideDb = (lBuf: Float32Array, rBuf: Float32Array) => {
      let sq = 0, cnt = 0;
      for (let i = settle; i < lBuf.length; i++) {
        const s = 0.5 * (lBuf[i] - rBuf[i]);
        sq += s * s;
        cnt++;
      }
      return 10 * Math.log10(Math.max(1e-12, sq / Math.max(1, cnt)));
    };

    const drySub = measureBandDb(L, 68);
    const dryVoc = measureBandDb(L, 1200);
    const drySide = measureSideDb(L, R);
    const dryAir = measureHighpassRmsDb(L, 8000, settle, SR);

    const fingerprints: Record<FlagshipMasterFxPresetId, number[]> = {} as Record<FlagshipMasterFxPresetId, number[]>;
    const sideBoosts: Record<string, number> = {};

    for (const pid of FLAGSHIP_IDS) {
      const kernel = new AuruneAae2DspKernel(SR);
      const dsp = computeMasterFxDspParams(buildMasterFxFromPreset(pid), { volumeNorm: 0.65 });
      kernel.updateParams(dsp);
      const { outL, outR } = runKernelBlocks(kernel, L, R);

      const dSub = measureBandDb(outL, 68) - drySub;
      const dVoc = measureBandDb(outL, 1200) - dryVoc;
      const dAir = measureHighpassRmsDb(outL, 8000, settle, SR) - dryAir;
      const dSide = measureSideDb(outL, outR) - drySide;
      sideBoosts[pid] = dSide;

      // Every profile must have unmistakable audible divergence from dry bypass!
      const distFromDry = Math.hypot(dSub, dVoc, dAir, dSide, dsp.cinemaReverbWet * 6, dsp.bassPunch * 4);
      expect(distFromDry, `${pid} too close to dry bypass (${distFromDry.toFixed(2)})`).toBeGreaterThan(2.2);

      fingerprints[pid] = [
        dSub,
        dAir,
        dSide,
        dsp.cinemaReverbWet * 8.0,
        dsp.transientAttack * 4.0,
        dsp.bassPunch * 4.0,
        dsp.crossfeedCrossGain * 10.0,
        dsp.tubeWet * 5.0,
        dsp.upwardDetailLift * 4.0,
        dsp.vocalPocketDucking * 4.0,
        dsp.stemSpatialSeparation * 4.0,
        dsp.orbitSpeedHz * 14.0,
      ];
    }

    // Specific flagship signature gates:
    // - Dome Atmos (Aurune 穹顶声景): wide Side expansion (>= +1.5 dB vs dry while keeping phase-safe mono corr)
    expect(sideBoosts['aurune_dome_atmos'], `Dome Atmos Side boost < +1.5 dB (${sideBoosts['aurune_dome_atmos'].toFixed(2)})`).toBeGreaterThanOrEqual(1.5);
    // - Midnight Care (Aurune 极夜护耳): noticeably narrower / warmer than Dome Atmos & Prism Master!
    expect(sideBoosts['aurune_midnight_ref']).toBeLessThan(sideBoosts['aurune_dome_atmos'] - 2.5);
    // - Grand Hall (Aurune 音乐厅堂): high Sub+Mid punch (bassPunch + positive warm transientAttack) & Grand Hall FDN IR
    const stageX = computeMasterFxDspParams(buildMasterFxFromPreset('aurune_stage_x'));
    expect(stageX.transientAttack).toBeGreaterThanOrEqual(0.02);
    expect(stageX.bassPunch).toBeGreaterThanOrEqual(0.5);
    expect(stageX.spatialMode).toBe('grand_hall_ir');
    // - Prism Master (Aurune 棱镜母带): strongest bass + air sheen + upward detail lift
    const prism = computeMasterFxDspParams(buildMasterFxFromPreset('aurune_viper_pro'));
    expect(prism.lowShelfDb).toBeGreaterThanOrEqual(3.8);
    expect(prism.airShelfDb).toBeGreaterThanOrEqual(2.0);
    expect(prism.upwardDetailLift).toBeGreaterThanOrEqual(0.05);

    // Pairwise Inter-Profile Separation Matrix: ALL 28 pairs (i < j) must be audibly distinct!
    for (let i = 0; i < FLAGSHIP_IDS.length; i++) {
      for (let j = i + 1; j < FLAGSHIP_IDS.length; j++) {
        const a = fingerprints[FLAGSHIP_IDS[i]];
        const b = fingerprints[FLAGSHIP_IDS[j]];
        let sumSq = 0;
        for (let k = 0; k < a.length; k++) sumSq += (a[k] - b[k]) ** 2;
        const dist = Math.sqrt(sumSq);
        expect(
          dist,
          `Profiles ${FLAGSHIP_IDS[i]} and ${FLAGSHIP_IDS[j]} are too similar (dist=${dist.toFixed(2)})`
        ).toBeGreaterThan(1.0);
      }
    }
  });

  it('GATE 8 — Spatial IR Zero-First-10ms Anti-Comb-Filter + 150% Max-Intensity Full-Scale True-Peak <= -0.95 dBTP', () => {
    // 1) Verify both Virtual 7.1.4 Dome BRIR and Out-of-Head 5.1 Stage IR have STRICT ZERO energy in first 10ms!
    const tenMsSamples = Math.floor(0.010 * SR);
    for (const [name, synth, compact] of [
      ['Virtual 7.1.4 Dome BRIR (Desktop)', synthesizeVirtual714DomeBrirSamples, false],
      ['Virtual 7.1.4 Dome BRIR (Android Compact)', synthesizeVirtual714DomeBrirSamples, true],
      ['Physical Grand Hall FDN BRIR (Desktop)', synthesizeGrandHallBrirSamples, false],
      ['Physical Grand Hall FDN BRIR (Android Compact)', synthesizeGrandHallBrirSamples, true],
      ['Out-of-Head 5.1 Stage IR (Desktop)', synthesizeOutOfHead51StageIrSamples, false],
      ['Out-of-Head 5.1 Stage IR (Android Compact)', synthesizeOutOfHead51StageIrSamples, true],
    ] as const) {
      const [irL, irR] = synth(SR, { compact });
      let maxFirst10ms = 0;
      for (let i = 0; i < tenMsSamples; i++) {
        const a = Math.max(Math.abs(irL[i]), Math.abs(irR[i]));
        if (a > maxFirst10ms) maxFirst10ms = a;
      }
      expect(maxFirst10ms, `${name} contains metallic comb impulse within first 10ms!`).toBe(0);

      // Verify non-zero diffused energy after pre-delay & healthy L/R decorrelation
      let lr = 0, ll = 1e-12, rr = 1e-12;
      for (let i = tenMsSamples; i < irL.length; i++) {
        lr += irL[i] * irR[i];
        ll += irL[i] * irL[i];
        rr += irR[i] * irR[i];
      }
      expect(ll).toBeGreaterThan(0.01);
      expect(rr).toBeGreaterThan(0.01);
      const irCorr = Math.abs(lr / Math.sqrt(ll * rr));
      expect(irCorr, `${name} L/R channels not sufficiently decorrelated (${irCorr.toFixed(3)})`).toBeLessThan(0.35);
    }

    // 2) Full-scale -0.1 dBFS stress test at 150% MAXIMUM effectIntensity -> strictly <= -0.95 dBTP, zero NaN/DC!
    const n = Math.floor(SR * 1.4);
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    const fullAmp = Math.pow(10, -0.1 / 20);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const beat = Math.sin(2 * Math.PI * 58 * t) * 0.7 + Math.sin(2 * Math.PI * 2600 * t) * 0.3;
      L[i] = Math.max(-fullAmp, Math.min(fullAmp, beat * 1.2));
      R[i] = Math.max(-fullAmp, Math.min(fullAmp, beat * 1.2));
    }
    const maxShock = {
      ...buildMasterFxFromPreset('aurune_viper_pro'),
      effectIntensity: 1.5,
      bassBoost: 1.0,
      clarity: 1.0,
    };
    const kernel = new AuruneAae2DspKernel(SR);
    kernel.updateParams(computeMasterFxDspParams(maxShock, { volumeNorm: 1.0 }));
    const { outL, outR } = runKernelBlocks(kernel, L, R);

    let maxTp = 0;
    for (let i = 4; i < n; i++) {
      expect(Number.isFinite(outL[i])).toBe(true);
      expect(Number.isFinite(outR[i])).toBe(true);
      const tp = Math.max(
        estimateCubic4xTruePeak(outL[i - 3], outL[i - 2], outL[i - 1], outL[i]),
        estimateCubic4xTruePeak(outR[i - 3], outR[i - 2], outR[i - 1], outR[i])
      );
      if (tp > maxTp) maxTp = tp;
    }
    const maxTpDbtp = 20 * Math.log10(Math.max(1e-9, maxTp));
    expect(maxTpDbtp, `150% max-shock True-Peak exceeded -0.95 dBTP: ${maxTpDbtp.toFixed(2)}`).toBeLessThanOrEqual(-0.95);
  });

  it('GATE 9 — AAE-3 Core Upgrades (Upward Micro-Detail, Vocal Pocket, 3D Orbit, .aurunefx Voicing) & Zero Commercial Trademarks', () => {
    // 1) Zero commercial trademark names anywhere in user-facing preset metadata
    const forbiddenTrademarkRe = /蝰蛇|杜比|哈曼|DTS|丽音|黑钻|臻音|超清母带|沉浸环绕|HiFi现场|Dolby|Harman|Viper/i;
    for (const p of MASTER_FX_PRESETS) {
      const joined = `${p.name} | ${p.badge} | ${p.benchmark} | ${p.subtitle}`;
      expect(joined, `Commercial trademark leaked in preset ${p.id}: ${joined}`).not.toMatch(forbiddenTrademarkRe);
    }
    expect(normalizeMasterFxPresetId('aurune_prism_master')).toBe('aurune_viper_pro');
    expect(normalizeMasterFxPresetId('aurune_celestial_dome')).toBe('aurune_dome_atmos');
    expect(normalizeMasterFxPresetId('aurune_grand_hall')).toBe('aurune_stage_x');
    expect(normalizeMasterFxPresetId('aurune_reference_curve')).toBe('aurune_harman_lab');

    // 2) Upward Micro-Detail Compression lifts quiet -36 dBFS detail while keeping -65 dBFS noise floor gated
    const nShort = Math.floor(SR * 0.9);
    const settleShort = Math.floor(SR * 0.35);
    const makeTone = (amp: number, freqHz: number) => {
      const L = new Float32Array(nShort);
      const R = new Float32Array(nShort);
      for (let i = 0; i < nShort; i++) {
        const v = amp * Math.sin((2 * Math.PI * freqHz * i) / SR);
        L[i] = v;
        R[i] = v;
      }
      return { L, R };
    };
    const rmsDb = (buf: Float32Array, from: number) => {
      let sq = 0;
      for (let i = from; i < buf.length; i++) sq += buf[i] * buf[i];
      return 10 * Math.log10(Math.max(1e-14, sq / Math.max(1, buf.length - from)));
    };
    const baseCustom = {
      ...DEFAULT_MASTER_FX_SETTINGS,
      preset: 'custom' as const,
      advanced: { ...DEFAULT_MASTER_FX_SETTINGS.advanced, autoMakeupEnabled: false },
    };
    const pUpwardOff = computeMasterFxDspParams({ ...baseCustom, advanced: { ...baseCustom.advanced, upwardDetailLift: 0 } });
    const pUpwardOn = computeMasterFxDspParams({ ...baseCustom, advanced: { ...baseCustom.advanced, upwardDetailLift: 0.85 } });

    const quietDetail = makeTone(Math.pow(10, -34 / 20), 2200);
    const kUpOff = new AuruneAae2DspKernel(SR); kUpOff.updateParams(pUpwardOff);
    const kUpOn = new AuruneAae2DspKernel(SR); kUpOn.updateParams(pUpwardOn);
    const outQuietOff = runKernelBlocks(kUpOff, quietDetail.L, quietDetail.R);
    const outQuietOn = runKernelBlocks(kUpOn, quietDetail.L, quietDetail.R);
    expect(rmsDb(outQuietOn.outL, settleShort) - rmsDb(outQuietOff.outL, settleShort)).toBeGreaterThan(0.5);

    const noiseFloor = makeTone(Math.pow(10, -66 / 20), 2200);
    const kNfOff = new AuruneAae2DspKernel(SR); kNfOff.updateParams(pUpwardOff);
    const kNfOn = new AuruneAae2DspKernel(SR); kNfOn.updateParams(pUpwardOn);
    const outNfOff = runKernelBlocks(kNfOff, noiseFloor.L, noiseFloor.R);
    const outNfOn = runKernelBlocks(kNfOn, noiseFloor.L, noiseFloor.R);
    expect(rmsDb(outNfOn.outL, settleShort) - rmsDb(outNfOff.outL, settleShort)).toBeLessThan(0.25);

    // 3) Vocal Pocket Accompaniment Unmasking elevates Center Vocal relative to Side Accompaniment
    const vpL = new Float32Array(nShort);
    const vpR = new Float32Array(nShort);
    for (let i = 0; i < nShort; i++) {
      const t = i / SR;
      const vocal = 0.22 * Math.sin(2 * Math.PI * 1150 * t); // Center (L = R)
      const acomp = 0.14 * Math.sin(2 * Math.PI * 1950 * t); // Wide Side (L = +a, R = -a)
      vpL[i] = vocal + acomp;
      vpR[i] = vocal - acomp;
    }
    const pVpOff = computeMasterFxDspParams({ ...baseCustom, advanced: { ...baseCustom.advanced, vocalPocketDucking: 0 } });
    const pVpOn = computeMasterFxDspParams({ ...baseCustom, advanced: { ...baseCustom.advanced, vocalPocketDucking: 0.9 } });
    const kVpOff = new AuruneAae2DspKernel(SR); kVpOff.updateParams(pVpOff);
    const kVpOn = new AuruneAae2DspKernel(SR); kVpOn.updateParams(pVpOn);
    const resVpOff = runKernelBlocks(kVpOff, vpL, vpR);
    const resVpOn = runKernelBlocks(kVpOn, vpL, vpR);
    const midSideRatioDb = (l: Float32Array, r: Float32Array) => {
      let mSq = 0, sSq = 0;
      for (let i = settleShort; i < l.length; i++) {
        const m = 0.5 * (l[i] + r[i]);
        const s = 0.5 * (l[i] - r[i]);
        mSq += m * m;
        sSq += s * s;
      }
      return 10 * Math.log10(Math.max(1e-12, mSq) / Math.max(1e-12, sSq));
    };
    expect(midSideRatioDb(resVpOn.outL, resVpOn.outR) - midSideRatioDb(resVpOff.outL, resVpOff.outR)).toBeGreaterThan(1.5);

    // 4) Accompaniment-Only 3D Binaural Orbit modulates L/R balance dynamically while locking sub-bass >= +0.98
    const nOrbit = Math.floor(SR * 3.2);
    const oL = new Float32Array(nOrbit);
    const oR = new Float32Array(nOrbit);
    for (let i = 0; i < nOrbit; i++) {
      const t = i / SR;
      const sub = 0.15 * Math.sin(2 * Math.PI * 60 * t);
      const vocal = 0.10 * Math.sin(2 * Math.PI * 950 * t);
      const pad = 0.12 * Math.sin(2 * Math.PI * 1650 * t);
      oL[i] = sub + vocal + pad;
      oR[i] = sub + vocal - pad;
    }
    const kOrbit = new AuruneAae2DspKernel(SR);
    kOrbit.updateParams(computeMasterFxDspParams(buildMasterFxFromPreset('aurune_aurora_orbit')));
    const resOrbit = runKernelBlocks(kOrbit, oL, oR);
    // Compare L-vs-R RMS imbalance across 0.25s windows over one orbit cycle -> must swing both left & right!
    const win = Math.floor(SR * 0.25);
    let minLrDiffDb = Infinity;
    let maxLrDiffDb = -Infinity;
    for (let off = Math.floor(SR * 0.4); off + win < nOrbit; off += win) {
      let lSq = 0, rSq = 0;
      for (let i = off; i < off + win; i++) {
        lSq += resOrbit.outL[i] * resOrbit.outL[i];
        rSq += resOrbit.outR[i] * resOrbit.outR[i];
      }
      const diffDb = 10 * Math.log10(Math.max(1e-12, lSq) / Math.max(1e-12, rSq));
      if (diffDb < minLrDiffDb) minLrDiffDb = diffDb;
      if (diffDb > maxLrDiffDb) maxLrDiffDb = diffDb;
    }
    expect(maxLrDiffDb - minLrDiffDb).toBeGreaterThan(0.8);
    expect(kOrbit.getTelemetry().subPhaseCorrelation).toBeGreaterThanOrEqual(0.98);

    // 5) .aurunefx customVoicing + customSpatialMode + AAE-3 params survive round-trip & override preset defaults
    const customRecipe = buildMasterFxFromPreset('aurune_viper_pro');
    customRecipe.customSpatialMode = 'grand_hall_ir';
    customRecipe.customVoicing = {
      lowShelfDb: 5.5,
      mudCutDb: -3.2,
      presenceDb: 2.8,
      airShelfDb: 4.1,
      fatigueCutDb: -1.9,
    };
    customRecipe.advanced = {
      ...customRecipe.advanced,
      upwardDetailLift: 0.77,
      vocalPocketDucking: 0.66,
      stemSpatialSeparation: 0.55,
      orbitSpeedHz: 0.12,
    };
    const packed = serializeAuruneFxPackage({ name: '自定义棱镜母带', author: 'MoYan', settings: customRecipe });
    const unpacked = parseAuruneFxPackage(packed);
    expect(unpacked.ok).toBe(true);
    expect(unpacked.pkg?.settings.customSpatialMode).toBe('grand_hall_ir');
    expect(unpacked.pkg?.settings.customVoicing?.lowShelfDb).toBeCloseTo(5.5, 2);
    expect(unpacked.pkg?.settings.advanced?.upwardDetailLift).toBeCloseTo(0.77, 2);
    expect(unpacked.pkg?.settings.advanced?.vocalPocketDucking).toBeCloseTo(0.66, 2);
    expect(unpacked.pkg?.settings.advanced?.stemSpatialSeparation).toBeCloseTo(0.55, 2);
    expect(unpacked.pkg?.settings.advanced?.orbitSpeedHz).toBeCloseTo(0.12, 2);

    const computedCustom = computeMasterFxDspParams(unpacked.pkg!.settings);
    expect(computedCustom.spatialMode).toBe('grand_hall_ir');
    expect(computedCustom.lowShelfDb).toBeGreaterThan(5.0);
    expect(computedCustom.upwardDetailLift).toBeCloseTo(0.77, 2);
  });

  it('GATE 10 — AuruneDDC-v3 Pro: 6-device 512-tap Minimum-Phase FIR + 10-band IIR + standalone bypass fix + Missing-Fundamental Virtual Bass', () => {
    const { L, R } = makeStereoMusicSignal(1.8, SR);
    const settle = Math.floor(SR * 0.6);

    for (const dev of OUTPUT_DEVICE_PROFILES) {
      expect(dev.filters.length).toBe(10);
      expect(dev.firTaps).toBe(512);
      expect(dev.firLeft.length).toBe(512);
      expect(dev.firRight.length).toBe(512);
      expect(dev.metrics.compensatedErrorDb).toBeLessThan(dev.metrics.rawSpectralErrorDb);

      // Verify minimum-phase causal concentration (first 32 taps carry >= 85% of total impulse energy -> zero pre-ringing!)
      let headSq = 0;
      let totalSq = 0;
      for (let i = 0; i < dev.firLeft.length; i++) {
        const e = 0.5 * (dev.firLeft[i] * dev.firLeft[i] + dev.firRight[i] * dev.firRight[i]);
        totalSq += e;
        if (i < 32) headSq += e;
      }
      expect(Math.sqrt(totalSq)).toBeCloseTo(1.0, 2);
      expect(headSq / Math.max(1e-9, totalSq)).toBeGreaterThan(0.85);

      // Non-reference devices MUST activate standalone even when MasterFX preset === 'off'!
      const standalone = computeMasterFxDspParams({
        ...DEFAULT_MASTER_FX_SETTINGS,
        preset: 'off',
        outputDevice: dev.id,
      });
      if (dev.id === 'over_ear') {
        expect(standalone.isBypassed).toBe(true);
      } else {
        expect(standalone.isBypassed).toBe(false);
        expect(standalone.ddcFilters.length).toBe(10);
        expect(standalone.ddcFirActive).toBe(true);
        expect(standalone.ddcFirWet + standalone.ddcFirDry).toBeCloseTo(1.0, 3);
      }

      // Run full AAE-3 kernel with device active -> True-Peak <= -0.95 dBTP & Sub mono lock >= 0.98
      const activeSettings =
        dev.id === 'over_ear'
          ? buildMasterFxFromPreset('aurune_harman_lab')
          : { ...DEFAULT_MASTER_FX_SETTINGS, preset: 'off' as const, outputDevice: dev.id };
      const k = new AuruneAae2DspKernel(SR);
      k.updateParams(computeMasterFxDspParams(activeSettings));
      const { outL, outR } = runKernelBlocks(k, L, R);
      let maxTp = 0;
      for (let i = settle; i < outL.length; i++) {
        const tp = Math.max(
          estimateCubic4xTruePeak(outL[i - 3], outL[i - 2], outL[i - 1], outL[i]),
          estimateCubic4xTruePeak(outR[i - 3], outR[i - 2], outR[i - 1], outR[i])
        );
        if (tp > maxTp) maxTp = tp;
      }
      expect(20 * Math.log10(Math.max(1e-9, maxTp))).toBeLessThanOrEqual(-0.95);
    }

    // Verify phone_speaker cuts physical 60Hz sub-excursion while synthesizing genuine 120Hz/180Hz missing-fundamental harmonics!
    const nSub = Math.floor(SR * 1.2);
    const subOnlyL = new Float32Array(nSub);
    const subOnlyR = new Float32Array(nSub);
    for (let i = 0; i < nSub; i++) {
      const s = 0.28 * Math.sin((2 * Math.PI * 60 * i) / SR);
      subOnlyL[i] = s;
      subOnlyR[i] = s;
    }
    const kPhone = new AuruneAae2DspKernel(SR);
    kPhone.updateParams(
      computeMasterFxDspParams({ ...DEFAULT_MASTER_FX_SETTINGS, preset: 'off', outputDevice: 'phone_speaker' })
    );
    const phoneOut = runKernelBlocks(kPhone, subOnlyL, subOnlyR);
    const toneDb = (buf: Float32Array, fHz: number) => {
      let re = 0, im = 0, cnt = 0;
      const w = (2 * Math.PI * fHz) / SR;
      for (let i = Math.floor(SR * 0.4); i < buf.length; i++) {
        re += buf[i] * Math.cos(w * i);
        im += buf[i] * Math.sin(w * i);
        cnt++;
      }
      return 20 * Math.log10(Math.max(1e-9, (2 / Math.max(1, cnt)) * Math.hypot(re, im)));
    };
    // Input had ONLY 60Hz (-11 dBFS) and -180 dBFS at 120Hz/180Hz -> phone DDC-v3 synthesizes strong 120Hz & 180Hz virtual bass!
    expect(toneDb(phoneOut.outL, 120) - toneDb(subOnlyL, 120)).toBeGreaterThan(25.0);
    expect(toneDb(phoneOut.outL, 180) - toneDb(subOnlyL, 180)).toBeGreaterThan(25.0);
  });
});
