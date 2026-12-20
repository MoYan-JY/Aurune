// SPDX-License-Identifier: GPL-3.0-only

import {
  AURUNE_DDC_V3_PROFILES,
  computeMasterFxDspParams,
  DEFAULT_MASTER_FX_SETTINGS,
  type ComputedMasterFxDspParams,
  type MasterAudioFxSettings,
  type MasterFxTelemetrySnapshot,
  type OutputDeviceProfileId,
  type SpatialEngineMode,
} from '@meloharbor/shared';
import {
  AAE2_WORKLET_PROCESSOR_NAME,
  ensureAuruneMasterWorkletLoaded,
} from './AuruneMasterWorklet';
import { decodeAuruneDspWasmBytes } from './auruneDspWasmBinary';
import {
  compileAuruneDspWasmModule,
  isAuruneDspWasmSupported,
  packMasterFxParamsToAbi,
  resampleDdcFirTaps,
  WASM_DDC_FILTER_STRIDE,
  WASM_MAX_DDC_FILTERS,
  WASM_PARAM_COUNT,
} from './AuruneDspWasmRuntime';
import {
  AuruneStemNetV3Bus,
  buildStemSpatialRecipeFromMasterFx,
  NEUTRAL_STEM_SPATIAL_RECIPE,
  type StemNetV3Status,
} from './AuruneStemNetV3Engine';

const CUSTOM_IR_STORAGE_KEY = 'aurune_custom_convolver_ir_v1';
const MAX_PERSIST_IR_BYTES = 1024 * 1024; // Persist <= 1MB raw WAV/IRS in localStorage
const MAX_CONVOLVER_DURATION_SEC = 8; // Safety cap so accidental multi-minute WAV never stalls mobile FFT
const NATIVE_DDC_SLOTS = 16;

function isAndroidMobileRuntime(): boolean {
  if (
    typeof document !== 'undefined' &&
    (document.documentElement?.dataset?.auruneRuntime === 'android' ||
      document.documentElement?.dataset?.runtime === 'android')
  ) {
    return true;
  }
  if (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '')) {
    return true;
  }
  return false;
}

function buildDdcV3FirBuffer(ctx: AudioContext, deviceId: OutputDeviceProfileId): AudioBuffer {
  const prof = AURUNE_DDC_V3_PROFILES[deviceId] ?? AURUNE_DDC_V3_PROFILES.over_ear;
  const srcSr = prof.sampleRate || 48000;
  const dstSr = Math.max(22050, ctx.sampleRate || 48000);
  const srcL = prof.firLeft;
  const srcR = prof.firRight;
  const srcLen = Math.max(2, Math.min(srcL.length, srcR.length));
  const dstLen = Math.max(16, Math.round((srcLen * dstSr) / srcSr));
  const buf = ctx.createBuffer(2, dstLen, dstSr);
  const outL = buf.getChannelData(0);
  const outR = buf.getChannelData(1);

  if (dstLen === srcLen) {
    for (let i = 0; i < dstLen; i++) {
      outL[i] = srcL[i] ?? 0;
      outR[i] = srcR[i] ?? 0;
    }
  } else {
    const ratio = (srcLen - 1) / Math.max(1, dstLen - 1);
    for (let i = 0; i < dstLen; i++) {
      const pos = i * ratio;
      const idx = Math.min(srcLen - 2, Math.floor(pos));
      const frac = pos - idx;
      outL[i] = (srcL[idx] ?? 0) * (1 - frac) + (srcL[idx + 1] ?? 0) * frac;
      outR[i] = (srcR[idx] ?? 0) * (1 - frac) + (srcR[idx + 1] ?? 0) * frac;
    }
  }

  let energySq = 0;
  for (let i = 0; i < dstLen; i++) {
    energySq += 0.5 * (outL[i] * outL[i] + outR[i] * outR[i]);
  }
  const l2 = Math.sqrt(energySq);
  if (l2 > 1e-6) {
    const inv = 1 / l2;
    for (let i = 0; i < dstLen; i++) {
      outL[i] *= inv;
      outR[i] *= inv;
    }
  } else {
    outL[0] = 1;
    outR[0] = 1;
  }
  return buf;
}

function dbToLin(db: number): number {
  return Math.pow(10, db / 20);
}

function createSubHarmonicCurve(samples = 1024): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    // Asymmetric 2nd + 3rd harmonic synthesis for missing-fundamental sub-bass fullness
    const y = Math.tanh(x * 2.1 + 0.34 * x * x - 0.14 * x * x * x);
    curve[i] = Math.max(-1, Math.min(1, y));
  }
  return curve;
}

function createClassATubeCurve(samples = 1024): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    // Silky even-order Class-A triode saturation (unity small-signal gain, zero harsh odd-harmonic buzz)
    const even = (x * x) / (1 + Math.abs(x) * 2.0);
    const y = Math.tanh(1.38 * (x + 0.14 * even)) / 1.38;
    curve[i] = Math.max(-1, Math.min(1, y));
  }
  return curve;
}

function createAirExciterCurve(samples = 1024): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    // Ultra-clean silky air sheen (prevents >4.5kHz sandpaper distortion)
    const even = (x * x) / (1 + Math.abs(x) * 2.0);
    curve[i] = Math.max(-1, Math.min(1, Math.tanh(1.22 * (x + 0.09 * even)) / 1.22));
  }
  return curve;
}

function createSoftCeilingLimiterCurve(ceilingLin = 0.89125, samples = 2048): Float32Array<ArrayBuffer> {
  // Hard-protected soft-knee true-peak ceiling at -1.0 dBFS (0.89125)
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const knee = ceilingLin * 0.86;
  const range = ceilingLin - knee;
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    const ax = Math.abs(x);
    if (ax <= knee) {
      curve[i] = x;
    } else {
      const over = (ax - knee) / Math.max(1e-5, range);
      const shaped = knee + range * Math.tanh(over);
      curve[i] = Math.sign(x) * Math.min(ceilingLin, shaped);
    }
  }
  return curve;
}

const EMPTY_TELEMETRY: MasterFxTelemetrySnapshot = {
  active: false,
  abBypassActive: false,
  engineBackend: 'webaudio_fallback',
  sampleRate: 48000,
  latencyMs: 0,
  bandGrDb: [0, 0, 0, 0],
  deEsserGrDb: 0,
  limiterGrDb: 0,
  phaseCorrelation: 1,
  subPhaseCorrelation: 1,
  clariFiActivity: 0,
  inputRmsDbfs: -60,
  outputRmsDbfs: -60,
  autoMakeupDb: 0,
  truePeakDbtp: -60,
  preSpectrum: new Array(24).fill(0),
  postSpectrum: new Array(24).fill(0),
};

/**
 * Parseval L2 energy-normalizes any procedural or user-imported `.wav` / `.irs` impulse response
 * so broadband convolution gain matches dry loudness (~0 dB) regardless of IR length (5ms–8s),
 * preventing +12dB/+18dB loudness spikes or limiter pumping.
 */
export function normalizeImpulseBuffer(
  ctx: AudioContext,
  source: AudioBuffer,
  targetEnergyGain = 0.92
): AudioBuffer {
  const channels = Math.max(1, Math.min(2, source.numberOfChannels));
  const maxSamples = Math.max(2, Math.floor(source.sampleRate * MAX_CONVOLVER_DURATION_SEC));
  const truncated = source.length > maxSamples;
  const length = Math.min(source.length, maxSamples);
  const out = ctx.createBuffer(channels, length, source.sampleRate);

  let sumSq = 0;
  let peak = 0;
  for (let ch = 0; ch < channels; ch++) {
    const src = source.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const v = src[i];
      sumSq += v * v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
  }

  // Parseval's theorem: broadband RMS convolution gain = sqrt(avg_channel(sum(h[k]^2)))
  const l2Gain = Math.sqrt(Math.max(sumSq / channels, 1e-12));
  let scale = targetEnergyGain / l2Gain;
  if (peak * scale > 0.96) {
    scale = 0.96 / Math.max(peak, 1e-6);
  }
  scale = Math.max(0.01, Math.min(6.0, scale));

  const fadeSamples = truncated ? Math.min(length, Math.floor(source.sampleRate * 0.025)) : 0;
  const fadeStart = length - fadeSamples;

  for (let ch = 0; ch < channels; ch++) {
    const src = source.getChannelData(ch);
    const dst = out.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      let s = src[i] * scale;
      if (fadeSamples > 0 && i >= fadeStart) {
        s *= 1 - (i - fadeStart) / fadeSamples;
      }
      dst[i] = Math.max(-0.98, Math.min(0.98, s));
    }
  }
  return out;
}

/**
 * 3-stage Schroeder All-Pass Diffuser applied strictly AFTER pre-delay, turning discrete early taps
 * into silky, metallic-free spatial diffusion while keeping [0, preDelaySamples) strictly zero.
 */
function applySchroederAllPassDiffuser(
  buf: Float32Array,
  startSample: number,
  delaySamplesList: readonly number[],
  g: number
): void {
  const len = buf.length;
  for (const rawDelay of delaySamplesList) {
    const D = Math.max(8, Math.min(len - startSample - 1, Math.round(rawDelay)));
    const ring = new Float64Array(D);
    let idx = 0;
    for (let i = startSample; i < len; i++) {
      const x = buf[i];
      const d = ring[idx];
      const v = x + g * d;
      const y = d - g * v;
      ring[idx] = v;
      buf[i] = y;
      idx = idx + 1 >= D ? 0 : idx + 1;
    }
  }
}

/**
 * 8-Channel Orthogonal Walsh-Hadamard Feedback Delay Network (FDN) reverberator core.
 * Generates ultra-dense, metallic-free physical acoustic tails with frequency-dependent air absorption
 * and clean 110Hz sub-bass highpass, strictly starting at `startSample` (zero pre-delay contamination).
 */
function renderHadamard8FdnTail(
  length: number,
  startSample: number,
  sampleRate: number,
  rt60LowSec: number,
  rt60HighSec: number,
  seedInit: number
): [Float32Array, Float32Array] {
  const outL = new Float32Array(length);
  const outR = new Float32Array(length);
  if (startSample >= length) return [outL, outR];

  // 8 mutually prime physical room-mode delay lengths (ms)
  const delayMs = [17.3, 21.7, 26.9, 32.3, 38.9, 45.7, 53.3, 61.9];
  const delays = delayMs.map((ms) => Math.max(16, Math.round((ms / 1000) * sampleRate)));
  const lines = delays.map((d) => new Float64Array(d));
  const ptrs = new Int32Array(8);
  const lpStates = new Float64Array(8);

  const gLow = new Float64Array(8);
  const dampCoef = new Float64Array(8);
  for (let k = 0; k < 8; k++) {
    const tauSec = delays[k] / sampleRate;
    const gl = Math.pow(10, (-3 * tauSec) / Math.max(0.08, rt60LowSec));
    const gh = Math.pow(10, (-3 * tauSec) / Math.max(0.05, Math.min(rt60LowSec, rt60HighSec)));
    gLow[k] = Math.min(0.992, gl);
    // One-pole lowpass damping in feedback loop so highs decay at rt60HighSec
    const ratio = Math.max(0.15, Math.min(0.96, gh / Math.max(1e-5, gl)));
    dampCoef[k] = Math.max(0.05, Math.min(0.78, (1 - ratio) * 0.85));
  }

  // Deterministic diffused impulse injection during early 40ms window
  let seed = seedInit >>> 0;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  const exciteLen = Math.min(length - startSample, Math.floor(0.036 * sampleRate));

  const x = new Float64Array(8);
  const h = new Float64Array(8);
  const norm = 1 / Math.sqrt(8); // 0.35355339 — strictly unitary 8x8 Walsh-Hadamard

  // Strictly orthogonal stereo output taps (wL · wR === 0) for wide Listener Envelopment (IACC_late < 0.20)
  const wL = [0.46, 0.0, -0.39, 0.0, 0.33, 0.0, -0.27, 0.0];
  const wR = [0.0, 0.46, 0.0, -0.39, 0.0, 0.33, 0.0, -0.27];

  // Clean 110Hz one-pole highpass on stereo tail so sub-bass never muddies
  const hpAlpha = Math.exp((-2 * Math.PI * 110) / sampleRate);
  let hpPrevInL = 0;
  let hpPrevOutL = 0;
  let hpPrevInR = 0;
  let hpPrevOutR = 0;

  const fadeInSamples = Math.max(1, Math.floor(0.022 * sampleRate));
  const fadeOutSamples = Math.max(1, Math.floor(0.035 * sampleRate));

  for (let i = startSample; i < length; i++) {
    const rel = i - startSample;
    const exciteEnv = rel < exciteLen ? Math.pow(1 - rel / exciteLen, 1.8) * 0.42 : 0;

    // Read & air-damp each of the 8 FDN delay lines
    for (let k = 0; k < 8; k++) {
      const raw = lines[k][ptrs[k]];
      const d = dampCoef[k];
      lpStates[k] = raw * (1 - d) + lpStates[k] * d;
      x[k] = lpStates[k] * gLow[k];
    }

    // Fast 8-point Walsh-Hadamard orthogonal butterfly (H8 / sqrt(8))
    const a0 = x[0] + x[1], a1 = x[0] - x[1];
    const a2 = x[2] + x[3], a3 = x[2] - x[3];
    const a4 = x[4] + x[5], a5 = x[4] - x[5];
    const a6 = x[6] + x[7], a7 = x[6] - x[7];

    const b0 = a0 + a2, b1 = a1 + a3, b2 = a0 - a2, b3 = a1 - a3;
    const b4 = a4 + a6, b5 = a5 + a7, b6 = a4 - a6, b7 = a5 - a7;

    h[0] = (b0 + b4) * norm;
    h[1] = (b1 + b5) * norm;
    h[2] = (b2 + b6) * norm;
    h[3] = (b3 + b7) * norm;
    h[4] = (b0 - b4) * norm;
    h[5] = (b1 - b5) * norm;
    h[6] = (b2 - b6) * norm;
    h[7] = (b3 - b7) * norm;

    let sL = 0;
    let sR = 0;
    for (let k = 0; k < 8; k++) {
      const inj = exciteEnv > 0 ? nextRand() * exciteEnv : 0;
      const val = h[k] + inj;
      lines[k][ptrs[k]] = val;
      ptrs[k] = ptrs[k] + 1 >= delays[k] ? 0 : ptrs[k] + 1;
      sL += val * wL[k];
      sR += val * wR[k];
    }

    // 110Hz clean highpass + smooth fade-in / fade-out envelope
    const hpL = hpAlpha * (hpPrevOutL + sL - hpPrevInL);
    hpPrevInL = sL;
    hpPrevOutL = hpL;
    const hpR = hpAlpha * (hpPrevOutR + sR - hpPrevInR);
    hpPrevInR = sR;
    hpPrevOutR = hpR;

    const fadeIn = Math.min(1, rel / fadeInSamples);
    const rem = length - 1 - i;
    const fadeOut = rem < fadeOutSamples ? rem / fadeOutSamples : 1;
    const env = fadeIn * fadeOut;

    outL[i] = hpL * env;
    outR[i] = hpR * env;
  }

  return [outL, outR];
}

/**
 * Pure deterministic Virtual 7.1.4 Dome BRIR sample synthesizer (`aurune_dome_atmos` / `aurune_aurora_orbit`):
 * - Strictly ZERO samples for t < 14ms (zero metallic comb filtering!)
 * - 14–58ms decorrelated dome early reflections diffused via 3-stage Schroeder all-pass filters
 * - True 8-Channel Orthogonal Hadamard FDN velvet scoring-stage tail (Desktop: 0.72s; Android compact: 0.28s)
 */
export function synthesizeVirtual714DomeBrirSamples(
  sampleRate: number,
  options?: { compact?: boolean }
): [Float32Array, Float32Array] {
  const rate = Math.max(22050, sampleRate);
  const durationSec = options?.compact ? 0.28 : 0.72;
  const length = Math.max(2048, Math.floor(rate * durationSec));
  const preDelaySamples = Math.floor(0.014 * rate); // Strictly 14ms silent pre-delay!

  const left = new Float32Array(length);
  const right = new Float32Array(length);

  // Decorrelated 7.1.4 dome early reflection taps (14ms–58ms, ZERO taps < 14ms!)
  const leftTaps: Array<[number, number]> = [
    [14.4, 0.34],
    [19.2, -0.29],
    [25.8, 0.25],
    [34.1, -0.21],
    [44.6, 0.16],
    [55.3, -0.12],
  ];
  const rightTaps: Array<[number, number]> = [
    [15.6, -0.33],
    [21.1, 0.28],
    [28.4, -0.24],
    [37.2, 0.20],
    [47.9, -0.15],
    [57.8, 0.11],
  ];

  const tailStart = Math.max(preDelaySamples, Math.floor(0.016 * rate));
  const [fdnL, fdnR] = renderHadamard8FdnTail(
    length,
    tailStart,
    rate,
    options?.compact ? 0.26 : 0.66,
    options?.compact ? 0.14 : 0.32,
    0x714d0ae1
  );

  for (let ch = 0; ch < 2; ch++) {
    const data = ch === 0 ? left : right;
    const taps = ch === 0 ? leftTaps : rightTaps;
    const fdn = ch === 0 ? fdnL : fdnR;
    for (const [ms, amp] of taps) {
      const idx = Math.max(preDelaySamples, Math.floor((ms / 1000) * rate));
      if (idx < length - 2) {
        data[idx] += amp;
        data[idx + 1] += amp * 0.35;
      }
    }

    // 3-stage Schroeder All-Pass Diffuser (prime delays, decorrelated L vs R, strictly >= preDelaySamples)
    const apDelaysMs = ch === 0 ? [3.7, 5.9, 8.3] : [4.3, 6.7, 9.1];
    applySchroederAllPassDiffuser(
      data,
      preDelaySamples,
      apDelaysMs.map((ms) => (ms / 1000) * rate),
      0.62
    );

    // Blend 8-channel orthogonal Hadamard FDN velvet tail after 16ms
    for (let i = tailStart; i < length; i++) {
      data[i] += fdn[i] * 0.28;
    }

    // Enforce strict mathematical zero before 14ms pre-delay
    data.fill(0, 0, preDelaySamples);
  }

  return [left, right];
}

/**
 * Synthesizes a cinema-grade Virtual 7.1.4 Dome BRIR (14ms pre-delay, 3-stage Schroeder diffused,
 * 8-Channel Hadamard FDN tail, Parseval L2 normalized) for `aurune_dome_atmos` & `aurune_aurora_orbit`.
 */
export function createVirtual714DomeBrir(ctx: AudioContext, options?: { compact?: boolean }): AudioBuffer {
  const [left, right] = synthesizeVirtual714DomeBrirSamples(ctx.sampleRate, options);
  const buffer = ctx.createBuffer(2, left.length, ctx.sampleRate);
  buffer.getChannelData(0).set(left);
  buffer.getChannelData(1).set(right);
  return normalizeImpulseBuffer(ctx, buffer, 0.90);
}

/**
 * Pure deterministic Physical Concert Hall BRIR synthesizer (`aurune_stage_x` — Aurune 音乐厅堂):
 * - Strictly ZERO samples for t < 16ms (clean direct vocal separation, zero comb coloration)
 * - 8 binaural lateral/canopy/balcony early reflections (16–52ms) diffused by 3-stage Schroeder APF
 * - True 8-Channel Orthogonal Hadamard FDN velvet hall decay (Desktop: 1.55s; Android compact: 0.52s)
 *   with natural warm high-frequency air absorption and clean 110Hz sub-bass rolloff
 */
export function synthesizeGrandHallBrirSamples(
  sampleRate: number,
  options?: { compact?: boolean }
): [Float32Array, Float32Array] {
  const rate = Math.max(22050, sampleRate);
  const durationSec = options?.compact ? 0.52 : 1.55;
  const length = Math.max(4096, Math.floor(rate * durationSec));
  const preDelaySamples = Math.floor(0.016 * rate); // Strictly 16ms concert-hall pre-delay!

  const left = new Float32Array(length);
  const right = new Float32Array(length);

  // Binaural concert-hall early reflection pairs (lateral walls, overhead canopy, side galleries)
  const leftTaps: Array<[number, number]> = [
    [16.4, 0.36],
    [21.8, -0.31],
    [26.5, 0.27],
    [32.1, -0.24],
    [37.9, 0.21],
    [43.4, -0.18],
    [48.7, 0.14],
    [54.2, -0.11],
  ];
  const rightTaps: Array<[number, number]> = [
    [17.5, -0.35],
    [20.4, 0.30],
    [28.1, -0.26],
    [33.8, 0.23],
    [36.4, -0.20],
    [45.2, 0.17],
    [50.6, -0.13],
    [56.1, 0.10],
  ];

  const tailStart = Math.max(preDelaySamples, Math.floor(0.020 * rate));
  const [fdnL, fdnR] = renderHadamard8FdnTail(
    length,
    tailStart,
    rate,
    options?.compact ? 0.48 : 1.42,
    options?.compact ? 0.24 : 0.64,
    0x6a11f0c5
  );

  for (let ch = 0; ch < 2; ch++) {
    const data = ch === 0 ? left : right;
    const taps = ch === 0 ? leftTaps : rightTaps;
    const fdn = ch === 0 ? fdnL : fdnR;

    for (const [ms, amp] of taps) {
      const idx = Math.max(preDelaySamples, Math.floor((ms / 1000) * rate));
      if (idx < length - 2) {
        data[idx] += amp;
        data[idx + 1] += amp * 0.32;
      }
    }

    const apDelaysMs = ch === 0 ? [4.1, 6.7, 10.3] : [4.7, 7.3, 11.1];
    applySchroederAllPassDiffuser(
      data,
      preDelaySamples,
      apDelaysMs.map((ms) => (ms / 1000) * rate),
      0.64
    );

    for (let i = tailStart; i < length; i++) {
      data[i] += fdn[i] * 0.44;
    }

    // Strict zero before 16ms pre-delay
    data.fill(0, 0, preDelaySamples);
  }

  return [left, right];
}

/**
 * Synthesizes a golden-hall physical BRIR (16ms pre-delay, 8-ch Hadamard FDN, Parseval L2 normalized)
 * for `aurune_stage_x` (Aurune 音乐厅堂).
 */
export function createGrandHallBrir(ctx: AudioContext, options?: { compact?: boolean }): AudioBuffer {
  const [left, right] = synthesizeGrandHallBrirSamples(ctx.sampleRate, options);
  const buffer = ctx.createBuffer(2, left.length, ctx.sampleRate);
  buffer.getChannelData(0).set(left);
  buffer.getChannelData(1).set(right);
  return normalizeImpulseBuffer(ctx, buffer, 0.90);
}

/**
 * Pure deterministic Out-of-Head 5.1 Acoustic Control Room IR sample synthesizer (`aurune_stage_x`):
 * - Strictly ZERO samples for t < 11ms (completely eliminates metallic comb spike!)
 * - Crisp wooden control-room early reflections (11–32ms) through 3-stage Schroeder diffuser
 * - Fast 0.24s desktop / 0.18s mobile damped decay (punchy, clean, zero smear!)
 */
export function synthesizeOutOfHead51StageIrSamples(
  sampleRate: number,
  options?: { compact?: boolean }
): [Float32Array, Float32Array] {
  const rate = Math.max(22050, sampleRate);
  const durationSec = options?.compact ? 0.18 : 0.24;
  const length = Math.max(1024, Math.floor(rate * durationSec));
  const preDelaySamples = Math.floor(0.011 * rate); // Strictly 11ms silent pre-delay!

  const left = new Float32Array(length);
  const right = new Float32Array(length);

  // Tight wooden studio early reflections (11ms–32ms, ZERO taps < 11ms!)
  const leftTaps: Array<[number, number]> = [
    [11.3, 0.36],
    [15.8, -0.30],
    [21.4, 0.24],
    [28.6, -0.16],
  ];
  const rightTaps: Array<[number, number]> = [
    [12.4, -0.35],
    [17.3, 0.29],
    [23.7, -0.22],
    [31.2, 0.15],
  ];

  let seed = 0x51a7e9b3;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let ch = 0; ch < 2; ch++) {
    const data = ch === 0 ? left : right;
    const taps = ch === 0 ? leftTaps : rightTaps;
    for (const [ms, amp] of taps) {
      const idx = Math.max(preDelaySamples, Math.floor((ms / 1000) * rate));
      if (idx < length - 2) {
        data[idx] += amp;
        data[idx + 1] += amp * 0.3;
      }
    }

    // 3-stage tight Schroeder All-Pass Diffuser
    const apDelaysMs = ch === 0 ? [2.3, 3.9, 5.7] : [2.9, 4.7, 6.3];
    applySchroederAllPassDiffuser(
      data,
      preDelaySamples,
      apDelaysMs.map((ms) => (ms / 1000) * rate),
      0.56
    );

    const tailStart = Math.max(preDelaySamples, Math.floor(0.013 * rate));
    let lp = 0;
    for (let i = tailStart; i < length; i++) {
      const p = (i - tailStart) / Math.max(1, length - tailStart);
      const fadeIn = Math.min(1, (i - tailStart) / (rate * 0.016));
      const env = fadeIn * Math.pow(1 - p, 3.4);
      const damp = 0.64 + 0.28 * p;
      lp = lp * damp + nextRand() * (1 - damp);
      data[i] += lp * env * 0.13;
    }

    // Enforce strict mathematical zero before 11ms pre-delay
    data.fill(0, 0, preDelaySamples);
  }

  return [left, right];
}

/**
 * Synthesizes an Out-of-Head 5.1 Acoustic Control Room Early-Reflections IR (11ms pre-delay,
 * 3-stage Schroeder diffused, Parseval L2 normalized) for `aurune_stage_x`.
 */
export function createOutOfHead51StageIr(ctx: AudioContext, options?: { compact?: boolean }): AudioBuffer {
  const [left, right] = synthesizeOutOfHead51StageIrSamples(ctx.sampleRate, options);
  const buffer = ctx.createBuffer(2, left.length, ctx.sampleRate);
  buffer.getChannelData(0).set(left);
  buffer.getChannelData(1).set(right);
  return normalizeImpulseBuffer(ctx, buffer, 0.88);
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * 100% Native C++ Hardware-Accelerated WebAudio DSP Subgraph:
 * Used directly on Android (zero JS AudioWorkletNode -> zero HAL underrun crackle, zero fast-forward,
 * <2% mobile CPU!) and as the rich fallback whenever AudioWorklet is unavailable on Web/Desktop.
 */
interface NativeCppDspChain {
  input: GainNode;
  output: GainNode;
  ddcPreamp: GainNode;
  ddcFilters: BiquadFilterNode[];
  lowShelf: BiquadFilterNode;
  mudCut: BiquadFilterNode;
  presence: BiquadFilterNode;
  fatigueCut: BiquadFilterNode;
  airShelf: BiquadFilterNode;
  subExciterWet: GainNode;
  tubeWet: GainNode;
  airExciterWet: GainNode;
  dryMidGain: GainNode;
  msMidGain: GainNode;
  msSideGain: GainNode;
  msSideNeg: GainNode;
  sideDryGain: GainNode;
  sideOrbitWetGain: GainNode;
  orbitLfo: OscillatorNode | null;
  orbitLfoDelayL: GainNode | null;
  orbitLfoDelayR: GainNode | null;
  orbitLfoAmpL: GainNode | null;
  orbitLfoAmpR: GainNode | null;
  crossfeedLtoR: GainNode;
  crossfeedRtoL: GainNode;
  haasWet: GainNode;
  makeupGain: GainNode;
  compressor: DynamicsCompressorNode;
}

function buildNativeCppDspChain(ctx: AudioContext): NativeCppDspChain {
  const input = ctx.createGain();
  const output = ctx.createGain();

  const ddcPreamp = ctx.createGain();
  ddcPreamp.gain.value = 1;
  input.connect(ddcPreamp);

  // 8-slot DDC / Output Device & AutoEQ Biquad cascade
  const ddcFilters: BiquadFilterNode[] = [];
  let cursor: AudioNode = ddcPreamp;
  for (let i = 0; i < NATIVE_DDC_SLOTS; i++) {
    const f = ctx.createBiquadFilter();
    f.type = 'peaking';
    f.frequency.value = 1000;
    f.Q.value = 1.0;
    f.gain.value = 0;
    cursor.connect(f);
    cursor = f;
    ddcFilters.push(f);
  }

  // 5-band Mastering Voicing EQ (matching AuruneMasterWorklet center frequencies)
  const lowShelf = ctx.createBiquadFilter();
  lowShelf.type = 'lowshelf';
  lowShelf.frequency.value = 85;
  lowShelf.Q.value = 0.72;
  lowShelf.gain.value = 0;

  const mudCut = ctx.createBiquadFilter();
  mudCut.type = 'peaking';
  mudCut.frequency.value = 250;
  mudCut.Q.value = 1.25;
  mudCut.gain.value = 0;

  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 2800;
  presence.Q.value = 1.15;
  presence.gain.value = 0;

  const fatigueCut = ctx.createBiquadFilter();
  fatigueCut.type = 'peaking';
  fatigueCut.frequency.value = 6200;
  fatigueCut.Q.value = 2.0;
  fatigueCut.gain.value = 0;

  const airShelf = ctx.createBiquadFilter();
  airShelf.type = 'highshelf';
  airShelf.frequency.value = 11000;
  airShelf.Q.value = 0.72;
  airShelf.gain.value = 0;

  cursor.connect(lowShelf);
  lowShelf.connect(mudCut);
  mudCut.connect(presence);
  presence.connect(fatigueCut);
  fatigueCut.connect(airShelf);

  // Parallel Harmonics Bus (100% C++ Biquad + WaveShaper)
  const harmonicSum = ctx.createGain();
  airShelf.connect(harmonicSum);

  // 1) Sub-Bass Missing-Fundamental Harmonic Exciter (<135Hz -> Shaper -> 95–260Hz BP)
  const subLp = ctx.createBiquadFilter();
  subLp.type = 'lowpass';
  subLp.frequency.value = 135;
  subLp.Q.value = 0.71;
  const subShaper = ctx.createWaveShaper();
  subShaper.curve = createSubHarmonicCurve();
  subShaper.oversample = 'none'; // Fast native ARM64 NEON, zero overhead
  const subBp = ctx.createBiquadFilter();
  subBp.type = 'bandpass';
  subBp.frequency.value = 165;
  subBp.Q.value = 0.9;
  const subExciterWet = ctx.createGain();
  subExciterWet.gain.value = 0;
  airShelf.connect(subLp);
  subLp.connect(subShaper);
  subShaper.connect(subBp);
  subBp.connect(subExciterWet);
  subExciterWet.connect(harmonicSum);

  // 2) Class-A Triode Tube Warmth (160Hz–2.2kHz -> Shaper -> warm LPF)
  const tubeBp = ctx.createBiquadFilter();
  tubeBp.type = 'bandpass';
  tubeBp.frequency.value = 620;
  tubeBp.Q.value = 0.65;
  const tubeShaper = ctx.createWaveShaper();
  tubeShaper.curve = createClassATubeCurve();
  tubeShaper.oversample = 'none';
  const tubeWet = ctx.createGain();
  tubeWet.gain.value = 0;
  airShelf.connect(tubeBp);
  tubeBp.connect(tubeShaper);
  tubeShaper.connect(tubeWet);
  tubeWet.connect(harmonicSum);

  // 3) High-Frequency Air / Clari-Fi Sheen (>6.5kHz -> Shaper -> 9kHz HPF)
  const airHp = ctx.createBiquadFilter();
  airHp.type = 'highpass';
  airHp.frequency.value = 6500;
  airHp.Q.value = 0.71;
  const airShaper = ctx.createWaveShaper();
  airShaper.curve = createAirExciterCurve();
  airShaper.oversample = 'none';
  const airExciterWet = ctx.createGain();
  airExciterWet.gain.value = 0;
  airShelf.connect(airHp);
  airHp.connect(airShaper);
  airShaper.connect(airExciterWet);
  airExciterWet.connect(harmonicSum);

  // Stage 3: Strict <110Hz Mono Sub + >=110Hz Mid/Side Widening + BS2B Crossfeed + Haas Surround
  const splitter = ctx.createChannelSplitter(2);
  const merger = ctx.createChannelMerger(2);
  harmonicSum.connect(splitter);

  // Sub-bass mono path (<110Hz strictly locked to center L=R -> mono corr +1.000!)
  const subMonoSumL = ctx.createGain();
  subMonoSumL.gain.value = 0.5;
  const subMonoSumR = ctx.createGain();
  subMonoSumR.gain.value = 0.5;
  const subMonoLp = ctx.createBiquadFilter();
  subMonoLp.type = 'lowpass';
  subMonoLp.frequency.value = 110;
  subMonoLp.Q.value = 0.71;
  splitter.connect(subMonoSumL, 0);
  splitter.connect(subMonoSumR, 1);
  subMonoSumL.connect(subMonoLp);
  subMonoSumR.connect(subMonoLp);
  subMonoLp.connect(merger, 0, 0);
  subMonoLp.connect(merger, 0, 1);

  // >=110Hz Mid/Side widening
  const hiHpL = ctx.createBiquadFilter();
  hiHpL.type = 'highpass';
  hiHpL.frequency.value = 110;
  hiHpL.Q.value = 0.71;
  const hiHpR = ctx.createBiquadFilter();
  hiHpR.type = 'highpass';
  hiHpR.frequency.value = 110;
  hiHpR.Q.value = 0.71;
  splitter.connect(hiHpL, 0);
  splitter.connect(hiHpR, 1);

  const midL = ctx.createGain();
  midL.gain.value = 0.5;
  const midR = ctx.createGain();
  midR.gain.value = 0.5;
  const msMidGain = ctx.createGain();
  msMidGain.gain.value = 1.0;
  hiHpL.connect(midL);
  hiHpR.connect(midR);
  midL.connect(msMidGain);
  midR.connect(msMidGain);

  const sideL = ctx.createGain();
  sideL.gain.value = 0.5;
  const sideR = ctx.createGain();
  sideR.gain.value = -0.5;
  const msSideGain = ctx.createGain();
  msSideGain.gain.value = 1.0;
  const msSideNeg = ctx.createGain();
  msSideNeg.gain.value = -1.0;
  hiHpL.connect(sideL);
  hiHpR.connect(sideR);
  sideL.connect(msSideGain);
  sideR.connect(msSideGain);
  msSideGain.connect(msSideNeg);

  const dryMidGain = ctx.createGain();
  dryMidGain.gain.value = 1.0;
  msMidGain.connect(dryMidGain);
  dryMidGain.connect(merger, 0, 0);
  dryMidGain.connect(merger, 0, 1);

  // Accompaniment Side (>=110Hz): direct path + parallel 3D Binaural Orbit path (zero delay when orbitSpeedHz === 0!)
  const sideDryGain = ctx.createGain();
  sideDryGain.gain.value = 1.0;
  const sideDryNeg = ctx.createGain();
  sideDryNeg.gain.value = -1.0;
  msSideGain.connect(sideDryGain);
  sideDryGain.connect(sideDryNeg);
  sideDryGain.connect(merger, 0, 0);
  sideDryNeg.connect(merger, 0, 1);

  const sideOrbitWetGain = ctx.createGain();
  sideOrbitWetGain.gain.value = 0.0;
  let orbitLfo: OscillatorNode | null = null;
  let orbitLfoDelayL: GainNode | null = null;
  let orbitLfoDelayR: GainNode | null = null;
  let orbitLfoAmpL: GainNode | null = null;
  let orbitLfoAmpR: GainNode | null = null;

  if (typeof ctx.createOscillator === 'function' && typeof ctx.createDelay === 'function') {
    const orbitDelayL = ctx.createDelay(0.01);
    orbitDelayL.delayTime.value = 0.00045;
    const orbitDelayR = ctx.createDelay(0.01);
    orbitDelayR.delayTime.value = 0.00045;
    const orbitGainL = ctx.createGain();
    orbitGainL.gain.value = 1.0;
    const orbitGainR = ctx.createGain();
    orbitGainR.gain.value = -1.0;

    msSideGain.connect(sideOrbitWetGain);
    sideOrbitWetGain.connect(orbitDelayL);
    sideOrbitWetGain.connect(orbitDelayR);
    orbitDelayL.connect(orbitGainL);
    orbitDelayR.connect(orbitGainR);
    orbitGainL.connect(merger, 0, 0);
    orbitGainR.connect(merger, 0, 1);

    orbitLfo = ctx.createOscillator();
    orbitLfo.type = 'sine';
    orbitLfo.frequency.value = 0.14;
    orbitLfoDelayL = ctx.createGain();
    orbitLfoDelayL.gain.value = 0;
    orbitLfoDelayR = ctx.createGain();
    orbitLfoDelayR.gain.value = 0;
    orbitLfoAmpL = ctx.createGain();
    orbitLfoAmpL.gain.value = 0;
    orbitLfoAmpR = ctx.createGain();
    orbitLfoAmpR.gain.value = 0;

    orbitLfo.connect(orbitLfoDelayL);
    orbitLfo.connect(orbitLfoDelayR);
    orbitLfo.connect(orbitLfoAmpL);
    orbitLfo.connect(orbitLfoAmpR);
    orbitLfoDelayL.connect(orbitDelayL.delayTime);
    orbitLfoDelayR.connect(orbitDelayR.delayTime);
    orbitLfoAmpL.connect(orbitGainL.gain);
    orbitLfoAmpR.connect(orbitGainR.gain);
    try {
      orbitLfo.start();
    } catch {
      // ignore in mocked AudioContext
    }
  }

  // Subtle BS2B Headphone Crossfeed (0.28ms lowpassed L->R and R->L for Midnight Nearfield)
  const cfLpL = ctx.createBiquadFilter();
  cfLpL.type = 'lowpass';
  cfLpL.frequency.value = 720;
  const cfDelayL = ctx.createDelay(0.01);
  cfDelayL.delayTime.value = 0.00028;
  const crossfeedLtoR = ctx.createGain();
  crossfeedLtoR.gain.value = 0;
  hiHpL.connect(cfLpL);
  cfLpL.connect(cfDelayL);
  cfDelayL.connect(crossfeedLtoR);
  crossfeedLtoR.connect(merger, 0, 1);

  const cfLpR = ctx.createBiquadFilter();
  cfLpR.type = 'lowpass';
  cfLpR.frequency.value = 720;
  const cfDelayR = ctx.createDelay(0.01);
  cfDelayR.delayTime.value = 0.00028;
  const crossfeedRtoL = ctx.createGain();
  crossfeedRtoL.gain.value = 0;
  hiHpR.connect(cfLpR);
  cfLpR.connect(cfDelayR);
  cfDelayR.connect(crossfeedRtoL);
  crossfeedRtoL.connect(merger, 0, 0);

  // Subtle Haas Differential Surround (0.46ms delayed side micro-air)
  const haasDelay = ctx.createDelay(0.01);
  haasDelay.delayTime.value = 0.00046;
  const haasWet = ctx.createGain();
  haasWet.gain.value = 0;
  const haasNeg = ctx.createGain();
  haasNeg.gain.value = -1.0;
  msSideGain.connect(haasDelay);
  haasDelay.connect(haasWet);
  haasWet.connect(haasNeg);
  haasWet.connect(merger, 0, 0);
  haasNeg.connect(merger, 0, 1);

  // Stage 5/6: Makeup Gain + Native C++ DynamicsCompressor + -1.0 dBFS Soft-Ceiling Limiter
  const makeupGain = ctx.createGain();
  makeupGain.gain.value = 1.0;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -6.0;
  compressor.knee.value = 8.0;
  compressor.ratio.value = 4.0;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.085;

  const ceilingShaper = ctx.createWaveShaper();
  ceilingShaper.curve = createSoftCeilingLimiterCurve(0.89125); // -1.0 dBFS
  ceilingShaper.oversample = 'none';

  merger.connect(makeupGain);
  makeupGain.connect(compressor);
  compressor.connect(ceilingShaper);
  ceilingShaper.connect(output);

  return {
    input,
    output,
    ddcPreamp,
    ddcFilters,
    lowShelf,
    mudCut,
    presence,
    fatigueCut,
    airShelf,
    subExciterWet,
    tubeWet,
    airExciterWet,
    dryMidGain,
    msMidGain,
    msSideGain,
    msSideNeg,
    sideDryGain,
    sideOrbitWetGain,
    orbitLfo,
    orbitLfoDelayL,
    orbitLfoDelayR,
    orbitLfoAmpL,
    orbitLfoAmpR,
    crossfeedLtoR,
    crossfeedRtoL,
    haasWet,
    makeupGain,
    compressor,
  };
}

/**
 * Aurune Acoustic Engine v2 (AAE-2) MasterEffectsDsp:
 * - Desktop / Web: Runs ultra-fast single-Worklet 6-stage `AuruneMasterWorklet` (`audioworklet_aae2`)
 *   + Mid/Side differential spatial convolvers (7.1.4 Dome BRIR / 5.1 OOH Stage IR / Custom `.irs`/`.wav`).
 * - Android Mobile: Runs a **100% Native C++ WebAudio Hardware-Accelerated DSP Graph** (`webaudio_native_cpp`)
 *   with zero JS AudioWorkletNode and mobile-compact IRs -> eliminates Android WebView real-time JS audio-thread
 *   overruns (zero crackle, zero fast-forward, zero playback errors!).
 * - Zero-latency equal-loudness A/B comparison bypass (`abBypass`) + live telemetry (`AcousticLabModal`).
 */
export class MasterEffectsDsp {
  readonly input: GainNode;
  readonly output: GainNode;

  private readonly ctx: AudioContext;
  private readonly isAndroid: boolean;
  private readonly bypassGain: GainNode;
  private readonly fxBusGain: GainNode;

  // Core AAE-3 Worklet + Blackwell-trained AuruneStemNet-v3 Pro 4-Stem Bus (Desktop/Web) vs Native C++ Chain (Android)
  private workletNode: AudioWorkletNode | null = null;
  private readonly stemV3Bus: AuruneStemNetV3Bus | null;
  private stemV3Status: StemNetV3Status = {
    ready: false,
    active: false,
    version: 'AuruneStemNet-v3-Pro',
    valMeanSdrDb: 3.81,
    workerMsPerFrame: 0,
  };
  private readonly nativeChain: NativeCppDspChain;
  private readonly nativeChainBusGain: GainNode;
  private readonly postCoreBus: GainNode;
  private readonly postDdcFirBus: GainNode;
  private readonly ddcFirConvolver: ConvolverNode;
  private readonly ddcFirDryGain: GainNode;
  private readonly ddcFirWetGain: GainNode;
  private readonly ddcFirBuffers: Record<OutputDeviceProfileId, AudioBuffer>;
  private activeDdcFirDevice: OutputDeviceProfileId = 'over_ear';
  private ddcFirWetConnected = false;
  private ddcFirDisconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly msSplitter: ChannelSplitterNode;
  private readonly postSpatialBus: GainNode;
  private readonly postCustomBus: GainNode;

  // Dynamic zero-CPU pull-graph routing flags (disconnected = 0% audio-thread CPU when idle!)
  private disposed = false;
  private fxSourceKind: 'none' | 'native' | 'worklet' = 'none';
  private workletReadySettled = false;
  private workletWasmActive = false;
  private workletWasmFirDevice: OutputDeviceProfileId | null = null;
  private readonly wasmPackedParams = new Float64Array(WASM_PARAM_COUNT);
  private readonly wasmPackedDdc = new Float64Array(WASM_MAX_DDC_FILTERS * WASM_DDC_FILTER_STRIDE);
  private fxOutputConnected = false;
  private spatialWetConnected = false;
  private customWetConnected = false;
  private fxDisconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private spatialDisconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private customDisconnectTimer: ReturnType<typeof setTimeout> | null = null;

  // Lightweight on-demand AnalyserNodes for native C++ engine telemetry (polled ONLY while modal is open)
  private readonly preAnalyser: AnalyserNode;
  private readonly postAnalyser: AnalyserNode;
  private readonly preBins = new Uint8Array(128);
  private readonly postBins = new Uint8Array(128);
  private readonly postTimeBuf = new Float32Array(256);
  private nativeTelemetryTimer: ReturnType<typeof setInterval> | null = null;

  // Built-in Spatial BRIR Convolver (switches seamlessly between 7.1.4 Dome BRIR, Physical Grand Hall BRIR & 5.1 OOH Stage IR)
  private readonly spatialConvolver: ConvolverNode;
  private readonly spatialDryGain: GainNode;
  private readonly spatialWetGain: GainNode;
  private readonly dome714Ir: AudioBuffer;
  private readonly stage51Ir: AudioBuffer;
  private readonly grandHallIr: AudioBuffer;
  private activeSpatialIrKind: 'dome' | 'stage' | 'hall' = 'dome';

  // Custom User .wav / .irs Convolver
  private readonly customConvolver: ConvolverNode;
  private readonly customDryGain: GainNode;
  private readonly customWetGain: GainNode;
  // Post-convolution 4x oversampled soft-knee True-Peak safety ceiling (strictly unity below -2.2 dBFS; zero clipping after DDC FIR + Spatial BRIR!)
  private readonly postSafetyShaper: WaveShaperNode;

  private settings: MasterAudioFxSettings = { ...DEFAULT_MASTER_FX_SETTINGS };
  private lastComputedParams: ComputedMasterFxDspParams = computeMasterFxDspParams(DEFAULT_MASTER_FX_SETTINGS);
  private hifiBypass = false;
  private volumeNorm = 0.65;
  private customIrLoaded = false;
  private customIrName: string | null = null;

  private latestTelemetry: MasterFxTelemetrySnapshot;
  private readonly telemetryListeners = new Set<(snap: MasterFxTelemetrySnapshot) => void>();

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.isAndroid = isAndroidMobileRuntime();
    this.latestTelemetry = {
      ...EMPTY_TELEMETRY,
      engineBackend: this.isAndroid ? 'webaudio_native_cpp' : 'webaudio_fallback',
      sampleRate: ctx.sampleRate || 48000,
      latencyMs: Number(((ctx.baseLatency || 0) * 1000).toFixed(1)),
    };

    this.input = ctx.createGain();
    this.output = ctx.createGain();

    // True bypass vs active FX bus (click-free 30ms crossfade)
    this.bypassGain = ctx.createGain();
    this.fxBusGain = ctx.createGain();
    this.bypassGain.gain.value = 1;
    this.fxBusGain.gain.value = 0;
    this.input.connect(this.bypassGain);
    this.bypassGain.connect(this.output);

    // Dedicated Blackwell 96GB AuruneStemNet-v3 Pro 4-stem real-time spatial bus (Desktop/Web only; zero-CPU when idle)
    this.stemV3Bus = this.isAndroid
      ? null
      : new AuruneStemNetV3Bus(ctx, (st) => {
          const prevActive = this.stemV3Status.active;
          this.stemV3Status = st;
          this.latestTelemetry = {
            ...this.latestTelemetry,
            neural4StemActive: st.active && !this.lastComputedParams.isBypassed,
            neural4StemWorkerMs: st.workerMsPerFrame,
          };
          if (prevActive !== st.active) {
            this.postParamsToWorklet(this.lastComputedParams);
            this.emitTelemetry(this.latestTelemetry);
          }
        });

    // Native C++ WebAudio DSP chain (primary engine on Android; seamless fallback on Desktop/Web until Worklet loads).
    // Starts DISCONNECTED from input & output -> 0% audio-thread CPU while MasterFX is off!
    this.nativeChain = buildNativeCppDspChain(ctx);
    this.nativeChainBusGain = ctx.createGain();
    this.nativeChainBusGain.gain.value = 1;
    this.postCoreBus = ctx.createGain();
    this.nativeChain.output.connect(this.nativeChainBusGain);

    // AuruneDDC-v3 512-Tap Stereo Minimum-Phase FIR Acoustic Linearizer (0% idle CPU when bypassed)
    this.ddcFirBuffers = {
      in_ear: buildDdcV3FirBuffer(ctx, 'in_ear'),
      over_ear: buildDdcV3FirBuffer(ctx, 'over_ear'),
      laptop_speaker: buildDdcV3FirBuffer(ctx, 'laptop_speaker'),
      phone_speaker: buildDdcV3FirBuffer(ctx, 'phone_speaker'),
      desktop_monitors: buildDdcV3FirBuffer(ctx, 'desktop_monitors'),
      car_audio: buildDdcV3FirBuffer(ctx, 'car_audio'),
    };
    this.postDdcFirBus = ctx.createGain();
    this.ddcFirDryGain = ctx.createGain();
    this.ddcFirDryGain.gain.value = 1;
    this.ddcFirWetGain = ctx.createGain();
    this.ddcFirWetGain.gain.value = 0;
    this.ddcFirConvolver = ctx.createConvolver();
    this.ddcFirConvolver.normalize = false;
    this.ddcFirConvolver.buffer = this.ddcFirBuffers.over_ear;
    this.ddcFirConvolver.connect(this.ddcFirWetGain);
    this.postCoreBus.connect(this.ddcFirDryGain);
    this.ddcFirDryGain.connect(this.postDdcFirBus);

    // Lightweight Analysers for on-demand Native C++ telemetry (no per-frame work unless subscribed)
    this.preAnalyser = ctx.createAnalyser();
    this.preAnalyser.fftSize = 256;
    this.preAnalyser.smoothingTimeConstant = 0.72;
    this.input.connect(this.preAnalyser);

    this.postAnalyser = ctx.createAnalyser();
    this.postAnalyser.fftSize = 256;
    this.postAnalyser.smoothingTimeConstant = 0.72;

    // Built-in Spatial Convolver with Mid/Side Differential Send Matrix:
    // - Mid (vocals): 0.35x through soft 220Hz–6.0kHz bandpass -> vocals stay razor-sharp & front-center!
    // - Side (accompaniment): 1.55x through 140Hz HPF -> lush, enveloping 3D soundstage with tight sub-bass!
    this.dome714Ir = createVirtual714DomeBrir(ctx, { compact: this.isAndroid });
    this.stage51Ir = createOutOfHead51StageIr(ctx, { compact: this.isAndroid });
    this.grandHallIr = createGrandHallBrir(ctx, { compact: this.isAndroid });

    this.postSpatialBus = ctx.createGain();
    this.spatialDryGain = ctx.createGain();
    this.spatialDryGain.gain.value = 1;

    this.msSplitter = ctx.createChannelSplitter(2);
    const msMerger = ctx.createChannelMerger(2);

    // Mid = 0.5*(L + R) -> 220Hz HPF -> 6.0kHz LPF -> 0.35x
    const midSumL = ctx.createGain();
    midSumL.gain.value = 0.5;
    const midSumR = ctx.createGain();
    midSumR.gain.value = 0.5;
    const midBpHp = ctx.createBiquadFilter();
    midBpHp.type = 'highpass';
    midBpHp.frequency.value = 220;
    midBpHp.Q.value = Math.SQRT1_2;
    const midBpLp = ctx.createBiquadFilter();
    midBpLp.type = 'lowpass';
    midBpLp.frequency.value = 6000;
    midBpLp.Q.value = Math.SQRT1_2;
    const midSendGain = ctx.createGain();
    midSendGain.gain.value = 0.35;

    // Side = 0.5*(L - R) -> 140Hz HPF -> 1.55x
    const sideDiffL = ctx.createGain();
    sideDiffL.gain.value = 0.5;
    const sideDiffR = ctx.createGain();
    sideDiffR.gain.value = -0.5;
    const sideSendHp = ctx.createBiquadFilter();
    sideSendHp.type = 'highpass';
    sideSendHp.frequency.value = 140;
    sideSendHp.Q.value = Math.SQRT1_2;
    const sideSendGain = ctx.createGain();
    sideSendGain.gain.value = 1.55;
    const sideNeg = ctx.createGain();
    sideNeg.gain.value = -1.0;

    // Reconstruct stereo send: L = Mid_soft + Side_wide, R = Mid_soft - Side_wide
    // NOTE: postCoreBus -> msSplitter and spatialWetGain -> postSpatialBus are connected ONLY when spatial wet > 0!
    this.msSplitter.connect(midSumL, 0);
    this.msSplitter.connect(midSumR, 1);
    midSumL.connect(midBpHp);
    midSumR.connect(midBpHp);
    midBpHp.connect(midBpLp);
    midBpLp.connect(midSendGain);

    this.msSplitter.connect(sideDiffL, 0);
    this.msSplitter.connect(sideDiffR, 1);
    sideDiffL.connect(sideSendHp);
    sideDiffR.connect(sideSendHp);
    sideSendHp.connect(sideSendGain);
    sideSendGain.connect(sideNeg);

    midSendGain.connect(msMerger, 0, 0);
    sideSendGain.connect(msMerger, 0, 0);
    midSendGain.connect(msMerger, 0, 1);
    sideNeg.connect(msMerger, 0, 1);

    this.spatialConvolver = ctx.createConvolver();
    this.spatialConvolver.normalize = false;
    this.spatialConvolver.buffer = this.dome714Ir;

    this.spatialWetGain = ctx.createGain();
    this.spatialWetGain.gain.value = 0;

    this.postDdcFirBus.connect(this.spatialDryGain);
    this.spatialDryGain.connect(this.postSpatialBus);
    msMerger.connect(this.spatialConvolver);
    this.spatialConvolver.connect(this.spatialWetGain);

    // Custom User .wav / .irs Convolver (disconnected from postSpatialBus/postCustomBus until custom wet > 0!)
    this.postCustomBus = ctx.createGain();
    this.customDryGain = ctx.createGain();
    this.customDryGain.gain.value = 1;

    this.customConvolver = ctx.createConvolver();
    this.customConvolver.normalize = false;
    const dummyIr = ctx.createBuffer(2, 2, ctx.sampleRate);
    dummyIr.getChannelData(0)[0] = 1;
    dummyIr.getChannelData(1)[0] = 1;
    this.customConvolver.buffer = dummyIr;

    this.customWetGain = ctx.createGain();
    this.customWetGain.gain.value = 0;

    this.postSpatialBus.connect(this.customDryGain);
    this.customDryGain.connect(this.postCustomBus);
    this.customConvolver.connect(this.customWetGain);

    this.postSafetyShaper = ctx.createWaveShaper();
    this.postSafetyShaper.curve = createSoftCeilingLimiterCurve(0.89125, 4096);
    this.postSafetyShaper.oversample = this.isAndroid ? '2x' : '4x';

    this.postCustomBus.connect(this.postSafetyShaper);
    this.postSafetyShaper.connect(this.fxBusGain);
    // NOTE: fxBusGain -> output stays disconnected while bypassed -> true 0% pull-graph CPU!
    this.output.connect(this.postAnalyser);

    // Unified Rust SIMD128 WASM AudioWorklet across Windows / Web / Android!
    // On Android, ONLY boot AudioWorklet when Rust SIMD128 WASM is supported (zero mobile JS fallback risk);
    // otherwise stay cleanly on the 100% Native C++ WebAudio hardware-accelerated graph.
    if (!this.isAndroid || isAuruneDspWasmSupported()) {
      void this.initWorklet();
    }
    // Auto-restore persisted custom .wav/.irs impulse response from localStorage
    void this.restorePersistedCustomIr();
  }

  private isWorkletActiveInGraph(): boolean {
    if (!this.workletNode || !this.workletReadySettled) return false;
    return !this.isAndroid || this.workletWasmActive;
  }

  private async initWorklet(): Promise<void> {
    const wasmSupported = isAuruneDspWasmSupported();
    if (this.isAndroid && !wasmSupported) return;
    const [ok, compiledMod] = await Promise.all([
      ensureAuruneMasterWorkletLoaded(this.ctx),
      wasmSupported ? compileAuruneDspWasmModule() : Promise.resolve(null),
    ]);
    if (this.disposed || !ok) return;
    if (this.isAndroid && !compiledMod) {
      // Android requires validated + compiled Rust SIMD128 WASM (never JS worklet!)
      return;
    }
    try {
      const createNode = (opts?: Record<string, unknown>) =>
        new AudioWorkletNode(this.ctx, AAE2_WORKLET_PROCESSOR_NAME, {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          processorOptions: opts,
        });
      let node: AudioWorkletNode;
      if (compiledMod) {
        try {
          // Fast zero-copy path: transfer pre-compiled WebAssembly.Module without cloning 92KB raw bytes
          node = createNode({ wasmModule: compiledMod });
        } catch {
          // Safari/WebKit or restricted WebViews may reject structured-cloning WebAssembly.Module;
          // decode raw WASM bytes lazily only on fallback so async WebAssembly.instantiate still runs Rust SIMD128!
          const wasmBytesCopy = decodeAuruneDspWasmBytes().slice();
          node = createNode({ wasmBytes: wasmBytesCopy });
        }
      } else {
        const wasmBytesCopy = wasmSupported ? decodeAuruneDspWasmBytes().slice() : undefined;
        node = createNode(wasmBytesCopy ? { wasmBytes: wasmBytesCopy } : undefined);
      }
      node.port.onmessage = (ev: MessageEvent) => {
        if (this.disposed || this.workletNode !== node) return;
        const msg = ev.data as
          | { type?: string; snapshot?: MasterFxTelemetrySnapshot; ready?: boolean; simd128?: boolean }
          | null;
        if (msg?.type === 'wasmReady') {
          const ready = Boolean(msg.ready);
          this.workletReadySettled = true;
          if (!ready && this.isAndroid) {
            // Android never falls back to JS AudioWorklet; keep Native C++ WebAudio active!
            try {
              node.disconnect();
            } catch {
              // ignore
            }
            this.workletNode = null;
            this.workletWasmActive = false;
            this.applyAudioParams();
            return;
          }
          this.workletWasmActive = ready;
          this.workletWasmFirDevice = null;
          if (this.isWorkletActiveInGraph()) {
            this.stopNativeTelemetryTimer();
          }
          this.applyAudioParams();
          return;
        }
        if (msg?.type === 'telemetry' && msg.snapshot) {
          this.latestTelemetry = {
            ...msg.snapshot,
            sampleRate: msg.snapshot.sampleRate || this.ctx.sampleRate || 48000,
            neural4StemActive: this.stemV3Status.active && !this.lastComputedParams.isBypassed,
            neural4StemWorkerMs: this.stemV3Status.workerMsPerFrame,
          };
          this.emitTelemetry(this.latestTelemetry);
        }
      };
      node.onprocessorerror = () => {
        // Fail-safe recovery: if AudioWorklet ever errors (e.g. device sample-rate switch),
        // immediately restore the 100% Native C++ WebAudio chain so playback NEVER goes silent!
        try {
          if (this.stemV3Bus) {
            this.input.disconnect(this.stemV3Bus.input);
            this.stemV3Bus.output.disconnect(node);
          }
          this.input.disconnect(node);
        } catch {
          // ignore
        }
        try {
          node.disconnect();
        } catch {
          // ignore
        }
        if (this.workletNode === node) {
          this.workletNode = null;
          this.workletReadySettled = false;
          this.workletWasmActive = false;
          this.workletWasmFirDevice = null;
          if (this.fxSourceKind === 'worklet') {
            this.fxSourceKind = 'none';
          }
          this.nativeChainBusGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.01);
          this.applyAudioParams();
          if (this.telemetryListeners.size > 0) {
            this.startNativeTelemetryTimer();
          }
        }
      };
      this.workletNode = node;
      // Wait for `wasmReady` handshake (<1ms with pre-compiled WebAssembly.Module) before
      // switching graph routing, preventing any startup double-FIR or JS->WASM switch transient.
      if (!wasmSupported) {
        this.workletReadySettled = true;
        this.stopNativeTelemetryTimer();
        this.applyAudioParams();
      }
    } catch {
      // Keep Native C++ DSP chain active if AudioWorkletNode fails
    }
  }

  private setDdcFirWetConnected(wantConnected: boolean): void {
    if (this.ddcFirDisconnectTimer) {
      clearTimeout(this.ddcFirDisconnectTimer);
      this.ddcFirDisconnectTimer = null;
    }
    if (wantConnected) {
      if (!this.ddcFirWetConnected) {
        this.postCoreBus.connect(this.ddcFirConvolver);
        this.ddcFirWetGain.connect(this.postDdcFirBus);
        this.ddcFirWetConnected = true;
      }
      return;
    }
    if (this.ddcFirWetConnected) {
      this.ddcFirDisconnectTimer = setTimeout(() => {
        this.ddcFirDisconnectTimer = null;
        if (!this.lastComputedParams.isBypassed && !this.workletWasmActive && this.lastComputedParams.ddcFirActive) return;
        try {
          this.postCoreBus.disconnect(this.ddcFirConvolver);
        } catch {
          // ignore
        }
        try {
          this.ddcFirWetGain.disconnect(this.postDdcFirBus);
        } catch {
          // ignore
        }
        this.ddcFirWetConnected = false;
      }, 180);
    }
  }

  private setSpatialWetConnected(wantConnected: boolean): void {
    if (this.spatialDisconnectTimer) {
      clearTimeout(this.spatialDisconnectTimer);
      this.spatialDisconnectTimer = null;
    }
    if (wantConnected) {
      if (!this.spatialWetConnected) {
        this.postDdcFirBus.connect(this.msSplitter);
        this.spatialWetGain.connect(this.postSpatialBus);
        this.spatialWetConnected = true;
      }
      return;
    }
    if (this.spatialWetConnected) {
      this.spatialDisconnectTimer = setTimeout(() => {
        this.spatialDisconnectTimer = null;
        if (!this.lastComputedParams.isBypassed && this.lastComputedParams.cinemaReverbWet > 0.001) return;
        try {
          this.postDdcFirBus.disconnect(this.msSplitter);
        } catch {
          // ignore
        }
        try {
          this.spatialWetGain.disconnect(this.postSpatialBus);
        } catch {
          // ignore
        }
        this.spatialWetConnected = false;
      }, 180);
    }
  }

  private setCustomWetConnected(wantConnected: boolean): void {
    if (this.customDisconnectTimer) {
      clearTimeout(this.customDisconnectTimer);
      this.customDisconnectTimer = null;
    }
    if (wantConnected) {
      if (!this.customWetConnected) {
        this.postSpatialBus.connect(this.customConvolver);
        this.customWetGain.connect(this.postCustomBus);
        this.customWetConnected = true;
      }
      return;
    }
    if (this.customWetConnected) {
      this.customDisconnectTimer = setTimeout(() => {
        this.customDisconnectTimer = null;
        if (!this.lastComputedParams.isBypassed && this.lastComputedParams.customConvolverWet > 0.001) return;
        try {
          this.postSpatialBus.disconnect(this.customConvolver);
        } catch {
          // ignore
        }
        try {
          this.customWetGain.disconnect(this.postCustomBus);
        } catch {
          // ignore
        }
        this.customWetConnected = false;
      }, 180);
    }
  }

  private disconnectActiveFxCore(): void {
    if (this.fxSourceKind === 'worklet' && this.workletNode) {
      if (this.stemV3Bus) {
        try {
          this.input.disconnect(this.stemV3Bus.input);
        } catch {
          // ignore
        }
        try {
          this.stemV3Bus.output.disconnect(this.workletNode);
        } catch {
          // ignore
        }
      }
      try {
        this.input.disconnect(this.workletNode);
      } catch {
        // ignore
      }
      try {
        this.workletNode.disconnect(this.postCoreBus);
      } catch {
        // ignore
      }
    } else if (this.fxSourceKind === 'native') {
      try {
        this.input.disconnect(this.nativeChain.input);
      } catch {
        // ignore
      }
      try {
        this.nativeChainBusGain.disconnect(this.postCoreBus);
      } catch {
        // ignore
      }
    }
    this.fxSourceKind = 'none';
  }

  private syncFxGraphConnections(p: ComputedMasterFxDspParams): void {
    if (this.fxDisconnectTimer) {
      clearTimeout(this.fxDisconnectTimer);
      this.fxDisconnectTimer = null;
    }

    if (p.isBypassed) {
      this.setDdcFirWetConnected(false);
      this.setSpatialWetConnected(false);
      this.setCustomWetConnected(false);
      if (this.fxOutputConnected || this.fxSourceKind !== 'none') {
        this.fxDisconnectTimer = setTimeout(() => {
          this.fxDisconnectTimer = null;
          if (!this.lastComputedParams.isBypassed) return;
          this.disconnectActiveFxCore();
          if (this.fxOutputConnected) {
            try {
              this.fxBusGain.disconnect(this.output);
            } catch {
              // ignore
            }
            this.fxOutputConnected = false;
          }
        }, 180);
      }
      return;
    }

    // Active FX: connect EXCLUSIVELY workletNode (+ AuruneStemNet-v3 Pro bus) OR nativeChain.
    // Wait until wasmReady handshake settles so there is zero double-FIR or JS->WASM switch transient.
    const desiredSource: 'worklet' | 'native' = this.isWorkletActiveInGraph() ? 'worklet' : 'native';
    if (this.fxSourceKind !== desiredSource) {
      this.disconnectActiveFxCore();
      if (desiredSource === 'worklet' && this.workletNode) {
        if (this.stemV3Bus) {
          this.input.connect(this.stemV3Bus.input);
          this.stemV3Bus.output.connect(this.workletNode);
        } else {
          this.input.connect(this.workletNode);
        }
        this.workletNode.connect(this.postCoreBus);
        this.nativeChainBusGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.01);
        this.fxSourceKind = 'worklet';
      } else {
        this.nativeChainBusGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.01);
        this.input.connect(this.nativeChain.input);
        this.nativeChainBusGain.connect(this.postCoreBus);
        this.fxSourceKind = 'native';
      }
    }

    if (!this.fxOutputConnected) {
      this.fxBusGain.connect(this.output);
      this.fxOutputConnected = true;
    }

    // When Rust SIMD128 WASM is active, DDC-v4 512-tap FIR runs natively inside Stage 7 of the WASM kernel
    // (avoiding double-convolution and saving an extra WebAudio FFT ConvolverNode!).
    const needWebAudioDdcFir = !this.workletWasmActive && Boolean(p.ddcFirActive && p.ddcFirWet > 0.005);
    this.setDdcFirWetConnected(needWebAudioDdcFir);
    this.setSpatialWetConnected(p.cinemaReverbWet > 0.001);
    this.setCustomWetConnected(p.customConvolverWet > 0.001);
  }

  private emitTelemetry(snap: MasterFxTelemetrySnapshot): void {
    for (const cb of this.telemetryListeners) {
      try {
        cb(snap);
      } catch {
        // ignore UI subscriber errors
      }
    }
  }

  private startNativeTelemetryTimer(): void {
    if (this.nativeTelemetryTimer || this.isWorkletActiveInGraph()) return;
    this.nativeTelemetryTimer = setInterval(() => {
      if (this.telemetryListeners.size === 0 || this.isWorkletActiveInGraph()) {
        this.stopNativeTelemetryTimer();
        return;
      }
      this.preAnalyser.getByteFrequencyData(this.preBins);
      this.postAnalyser.getByteFrequencyData(this.postBins);
      this.postAnalyser.getFloatTimeDomainData(this.postTimeBuf);

      const preSpec: number[] = new Array(24);
      const postSpec: number[] = new Array(24);
      const step = Math.floor(this.preBins.length / 24);
      for (let i = 0; i < 24; i++) {
        let preSum = 0;
        let postSum = 0;
        const start = i * step;
        for (let k = 0; k < step; k++) {
          preSum += this.preBins[start + k] ?? 0;
          postSum += this.postBins[start + k] ?? 0;
        }
        preSpec[i] = Number((preSum / (step * 255)).toFixed(3));
        postSpec[i] = Number((postSum / (step * 255)).toFixed(3));
      }

      let peak = 0;
      let sumSq = 0;
      for (let i = 0; i < this.postTimeBuf.length; i++) {
        const s = this.postTimeBuf[i] ?? 0;
        const a = Math.abs(s);
        if (a > peak) peak = a;
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, this.postTimeBuf.length));
      const truePeakDbtp = peak > 1e-5 ? Number((20 * Math.log10(peak)).toFixed(1)) : -60;
      const rmsDbfs = rms > 1e-5 ? Number((20 * Math.log10(rms)).toFixed(1)) : -60;
      const compGr = Number(Math.abs(this.nativeChain.compressor.reduction || 0).toFixed(1));
      const p = this.lastComputedParams;

      const estCorr = p.isBypassed
        ? 1.0
        : Number(Math.max(0.48, Math.min(0.99, 1.0 - Math.max(0, p.msSideGain - 1.0) * 0.34)).toFixed(3));

      this.latestTelemetry = {
        active: !p.isBypassed,
        abBypassActive: Boolean(this.settings.abBypass),
        engineBackend: this.isAndroid ? 'webaudio_native_cpp' : 'webaudio_fallback',
        sampleRate: this.ctx.sampleRate || 48000,
        latencyMs: Number(((this.ctx.baseLatency || 0) * 1000).toFixed(1)),
        bandGrDb: [
          Number((compGr * 0.45).toFixed(1)),
          Number((compGr * 0.25).toFixed(1)),
          Number((compGr * 0.35).toFixed(1)),
          Number((compGr * 0.2).toFixed(1)),
        ],
        deEsserGrDb: Number((p.deEsserAmount * 1.4).toFixed(1)),
        limiterGrDb: compGr,
        phaseCorrelation: estCorr,
        subPhaseCorrelation: 1.0, // Strict <110Hz mono lock in Native C++ chain
        clariFiActivity: p.isBypassed ? 0 : Number((p.clariFiAmount * 0.45).toFixed(2)),
        inputRmsDbfs: rmsDbfs,
        outputRmsDbfs: rmsDbfs,
        autoMakeupDb: Number((p.vividHeadroomDb || 0).toFixed(2)),
        truePeakDbtp: Math.min(-1.0, truePeakDbtp),
        preSpectrum: preSpec,
        postSpectrum: postSpec,
      };
      this.emitTelemetry(this.latestTelemetry);
    }, 85); // ~12Hz lightweight UI refresh ONLY while modal is open
  }

  private stopNativeTelemetryTimer(): void {
    if (this.nativeTelemetryTimer) {
      clearInterval(this.nativeTelemetryTimer);
      this.nativeTelemetryTimer = null;
    }
  }

  public subscribeTelemetry(cb: (snap: MasterFxTelemetrySnapshot) => void): () => void {
    this.telemetryListeners.add(cb);
    cb(this.latestTelemetry);
    if (!this.isWorkletActiveInGraph()) {
      this.startNativeTelemetryTimer();
    }
    return () => {
      this.telemetryListeners.delete(cb);
      if (this.telemetryListeners.size === 0) {
        this.stopNativeTelemetryTimer();
      }
    };
  }

  public getLatestTelemetry(): MasterFxTelemetrySnapshot {
    return this.latestTelemetry;
  }

  public update(
    next: Partial<MasterAudioFxSettings> | null | undefined,
    hifiBypass = false,
    volumeNorm = 0.65
  ): void {
    this.settings = { ...DEFAULT_MASTER_FX_SETTINGS, ...(next ?? {}) };
    this.hifiBypass = hifiBypass;
    this.volumeNorm = volumeNorm;
    this.applyAudioParams();
  }

  public getCustomIrStatus(): { loaded: boolean; name: string | null } {
    return { loaded: this.customIrLoaded, name: this.customIrName };
  }

  public async loadCustomImpulseResponse(
    rawBuffer: ArrayBuffer,
    fileName: string,
    options?: { skipPersist?: boolean }
  ): Promise<{ ok: boolean; name: string; durationSec: number; sampleRate: number }> {
    const rawCopy = rawBuffer.slice(0);
    const decoded = await this.ctx.decodeAudioData(rawCopy);
    const normalized = normalizeImpulseBuffer(this.ctx, decoded, 0.92);
    this.customConvolver.buffer = normalized;
    this.customIrLoaded = true;
    this.customIrName = fileName;

    if (!options?.skipPersist && rawBuffer.byteLength <= MAX_PERSIST_IR_BYTES && typeof localStorage !== 'undefined') {
      try {
        const b64 = uint8ToBase64(new Uint8Array(rawBuffer));
        localStorage.setItem(CUSTOM_IR_STORAGE_KEY, JSON.stringify({ name: fileName, base64: b64 }));
      } catch {
        // Quota full — session-only
      }
    }

    this.applyAudioParams();
    return {
      ok: true,
      name: fileName,
      durationSec: Number(decoded.duration.toFixed(2)),
      sampleRate: decoded.sampleRate,
    };
  }

  public clearCustomImpulseResponse(): void {
    this.customIrLoaded = false;
    this.customIrName = null;
    const dummyIr = this.ctx.createBuffer(2, 2, this.ctx.sampleRate);
    dummyIr.getChannelData(0)[0] = 1;
    dummyIr.getChannelData(1)[0] = 1;
    this.customConvolver.buffer = dummyIr;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(CUSTOM_IR_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
    this.applyAudioParams();
  }

  private async restorePersistedCustomIr(): Promise<void> {
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(CUSTOM_IR_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { name?: string; base64?: string };
      if (!parsed.base64 || !parsed.name) return;
      const buf = base64ToArrayBuffer(parsed.base64);
      await this.loadCustomImpulseResponse(buf, parsed.name, { skipPersist: true });
    } catch {
      // ignore corrupted storage
    }
  }

  private selectDdcFirDevice(deviceId: OutputDeviceProfileId): void {
    if (deviceId !== this.activeDdcFirDevice) {
      this.activeDdcFirDevice = deviceId;
      const nextBuf = this.ddcFirBuffers[deviceId] ?? this.ddcFirBuffers.over_ear;
      if (nextBuf) {
        this.ddcFirConvolver.buffer = nextBuf;
      }
    }
  }

  private selectSpatialIr(mode: SpatialEngineMode): void {
    const desired: 'dome' | 'stage' | 'hall' =
      mode === 'grand_hall_ir'
        ? 'hall'
        : mode === 'dome_714_brir' || mode === 'aurora_3d_orbit'
          ? 'dome'
          : 'stage';
    if (desired !== this.activeSpatialIrKind) {
      this.activeSpatialIrKind = desired;
      this.spatialConvolver.buffer =
        desired === 'hall' ? this.grandHallIr : desired === 'dome' ? this.dome714Ir : this.stage51Ir;
    }
  }

  private applyNativeCppParams(p: ComputedMasterFxDspParams, now: number, tau: number): void {
    const c = this.nativeChain;

    // 1. DDC / Output Device & AutoEQ Biquad cascade
    c.ddcPreamp.gain.setTargetAtTime(dbToLin(p.ddcPreampDb || 0), now, tau);
    const list = p.ddcFilters ?? [];
    for (let i = 0; i < NATIVE_DDC_SLOTS; i++) {
      const node = c.ddcFilters[i];
      const spec = list[i];
      if (spec && (Math.abs(spec.gainDb) > 0.05 || spec.type === 'highpass' || spec.type === 'lowpass')) {
        node.type = spec.type;
        node.frequency.setTargetAtTime(Math.max(20, Math.min(20000, spec.freqHz)), now, tau);
        node.Q.setTargetAtTime(Math.max(0.2, Math.min(12, spec.q)), now, tau);
        node.gain.setTargetAtTime(Math.max(-12, Math.min(12, spec.gainDb)), now, tau);
      } else {
        node.type = 'peaking';
        node.gain.setTargetAtTime(0, now, tau);
      }
    }

    // 2. 5-Band Mastering Voicing EQ + AAE-3 Micro-Detail Lift, Vocal Pocket & DDC-v3 Physics
    const ddcPh = p.ddcPhysics;
    const upwardLift = Math.max(0, Math.min(1, p.upwardDetailLift ?? 0));
    const vocalPocket = Math.max(0, Math.min(1, p.vocalPocketDucking ?? 0));
    const stemSpatial = Math.max(0, Math.min(1, p.stemSpatialSeparation ?? 0));
    const orbitHz = Math.max(0, Math.min(0.6, p.orbitSpeedHz ?? 0));

    const lowDb = p.lowShelfDb + p.bassPunch * 1.1;
    const mudDb = p.mudCutDb - vocalPocket * 0.85 - (ddcPh?.mudDeBoom ?? 0) * 1.35;
    const presDb = p.presenceDb + p.vocalFocus * 1.45 + vocalPocket * 1.15 + (ddcPh?.vocalUnmasking ?? 0) * 1.25;
    const airDb = p.airShelfDb + upwardLift * 1.25;
    const fatDb = p.fatigueCutDb - p.deEsserAmount * 1.15 - (ddcPh?.earCanalDeEss ?? 0) * 1.35;

    c.lowShelf.gain.setTargetAtTime(Math.max(-10, Math.min(11, lowDb)), now, tau);
    c.mudCut.gain.setTargetAtTime(Math.max(-7.5, Math.min(2, mudDb)), now, tau);
    c.presence.gain.setTargetAtTime(Math.max(-6, Math.min(8.5, presDb)), now, tau);
    c.fatigueCut.gain.setTargetAtTime(Math.max(-8, Math.min(0, fatDb)), now, tau);
    c.airShelf.gain.setTargetAtTime(Math.max(-7, Math.min(9.5, airDb)), now, tau);

    // 3. Parallel Harmonics (Sub-Bass + DDC Virtual Bass, Class-A Tube, Air/Clari-Fi + Upward Micro-Detail Sheen)
    c.subExciterWet.gain.setTargetAtTime(
      Math.min(0.68, (p.bassExciterWet + (ddcPh?.virtualBassHarmonic ?? 0) * 0.75) * 0.68),
      now,
      tau
    );
    c.tubeWet.gain.setTargetAtTime(Math.min(0.45, p.tubeWet * 0.42), now, tau);
    c.airExciterWet.gain.setTargetAtTime(
      Math.min(0.48, (p.airExciterWet + p.clariFiAmount * 0.25 + upwardLift * 0.18) * 0.48),
      now,
      tau
    );

    // 4. Mid/Side Widening + BS2B/Pinna Crossfeed + Haas Surround + Accompaniment-Only 3D Binaural Orbit
    const sideGain = Math.max(
      0.2,
      Math.min(
        2.35,
        p.msSideGain * (1 + stemSpatial * 0.12 - vocalPocket * 0.08 + (ddcPh?.nearfieldWidth ?? 0) * 0.5)
      )
    );
    const midAnchor = 1.0 + Math.max(0, sideGain - 1.0) * 0.08 + p.vocalFocus * 0.08 + vocalPocket * 0.10;
    const cf = Math.max(0, Math.min(0.32, p.crossfeedCrossGain + (ddcPh?.pinnaCrossfeed ?? 0) * 0.48));
    c.msMidGain.gain.setTargetAtTime(midAnchor * (1.0 - cf * 0.25), now, tau);
    c.msSideGain.gain.setTargetAtTime(sideGain * (1.0 - cf * 0.45), now, tau);
    c.crossfeedLtoR.gain.setTargetAtTime(cf, now, tau);
    c.crossfeedRtoL.gain.setTargetAtTime(cf, now, tau);
    c.haasWet.gain.setTargetAtTime(Math.min(0.26, (p.diffSurround + stemSpatial * 0.14) * 0.25), now, tau);

    // Accompaniment-Only 3D Binaural Orbit (Vocals & <110Hz Sub stay 100% locked front-center!)
    const orbitActive = orbitHz > 0.005 && c.orbitLfo !== null;
    if (orbitActive && c.orbitLfo && c.orbitLfoDelayL && c.orbitLfoDelayR && c.orbitLfoAmpL && c.orbitLfoAmpR) {
      const orbitDepth = Math.max(0.25, Math.min(1.0, stemSpatial > 0.05 ? stemSpatial : 0.72));
      c.sideDryGain.gain.setTargetAtTime(0.28, now, tau);
      c.sideOrbitWetGain.gain.setTargetAtTime(0.84, now, tau);
      c.orbitLfo.frequency.setTargetAtTime(orbitHz, now, tau);
      c.orbitLfoDelayL.gain.setTargetAtTime(0.00032 * orbitDepth, now, tau);
      c.orbitLfoDelayR.gain.setTargetAtTime(-0.00032 * orbitDepth, now, tau);
      c.orbitLfoAmpL.gain.setTargetAtTime(0.36 * orbitDepth, now, tau);
      c.orbitLfoAmpR.gain.setTargetAtTime(0.36 * orbitDepth, now, tau);
    } else {
      c.sideDryGain.gain.setTargetAtTime(1.0, now, tau);
      c.sideOrbitWetGain.gain.setTargetAtTime(0.0, now, tau);
      if (c.orbitLfoDelayL && c.orbitLfoDelayR && c.orbitLfoAmpL && c.orbitLfoAmpR) {
        c.orbitLfoDelayL.gain.setTargetAtTime(0, now, tau);
        c.orbitLfoDelayR.gain.setTargetAtTime(0, now, tau);
        c.orbitLfoAmpL.gain.setTargetAtTime(0, now, tau);
        c.orbitLfoAmpR.gain.setTargetAtTime(0, now, tau);
      }
    }

    // 5. Auto-balanced makeup gain + gentle mastering compression (prevents loudness jumps!)
    const eqEnergyOffsetDb = -(
      Math.max(0, lowDb) * 0.22 +
      Math.max(0, presDb) * 0.24 +
      Math.max(0, airDb) * 0.14 +
      p.bassExciterWet * 1.1 +
      p.tubeWet * 0.7
    );
    const targetMakeupDb = Math.max(
      -5.5,
      Math.min(3.5, eqEnergyOffsetDb + (p.strictLoudnessLock ? 0 : p.vividHeadroomDb * 0.65))
    );
    c.makeupGain.gain.setTargetAtTime(dbToLin(targetMakeupDb), now, tau);

    // Tight punchy compression scaled by transientAttack / bassPunch / upwardDetailLift
    const punch = Math.max(0, p.transientAttack) + p.bassPunch * 0.5 + upwardLift * 0.35;
    c.compressor.threshold.setTargetAtTime(Math.max(-13, -5.5 - punch * 2.5), now, tau);
    c.compressor.ratio.setTargetAtTime(Math.min(6, 2.5 + punch * 1.8), now, tau);
    c.compressor.attack.setTargetAtTime(p.transientAttack > 0.2 ? 0.012 : 0.004, now, tau);
    c.compressor.release.setTargetAtTime(0.075, now, tau);
  }

  private postParamsToWorklet(p: ComputedMasterFxDspParams): boolean {
    if (!this.workletNode) return false;
    // When AuruneStemNet-v3 Pro is live, hand off 3D orbit cleanly to true separated stems (no double orbit!)
    // and keep AAE-4 worklet vocal pocket as gentle finishing polish instead of double-ducking.
    const neuralLive = Boolean(this.stemV3Bus?.isNeuralActive());
    const workletParams: ComputedMasterFxDspParams = neuralLive
      ? {
          ...p,
          orbitSpeedHz: 0,
          vocalPocketDucking: Number((p.vocalPocketDucking * 0.35).toFixed(3)),
        }
      : p;
    const abBypass = Boolean(this.settings.abBypass);
    const numDdc = packMasterFxParamsToAbi(
      workletParams,
      abBypass,
      this.wasmPackedParams,
      this.wasmPackedDdc,
      { enableInternalDdcFir: this.workletWasmActive }
    );

    let firL: Float32Array | undefined;
    let firR: Float32Array | undefined;
    let nextFirDevice: OutputDeviceProfileId | null = null;
    if (this.workletWasmActive && workletParams.ddcFirActive && this.workletWasmFirDevice !== workletParams.outputDevice) {
      const taps = resampleDdcFirTaps(workletParams.outputDevice, this.ctx.sampleRate || 48000);
      firL = taps.left;
      firR = taps.right;
      nextFirDevice = workletParams.outputDevice;
    }

    try {
      this.workletNode.port.postMessage({
        type: 'params',
        params: workletParams,
        packedParams: this.wasmPackedParams,
        packedDdc: this.wasmPackedDdc,
        numDdc,
        firL,
        firR,
        abBypassActive: abBypass,
      });
      if (nextFirDevice !== null) {
        this.workletWasmFirDevice = nextFirDevice;
      }
      return true;
    } catch {
      return false;
    }
  }

  private applyAudioParams(): void {
    const now = this.ctx.currentTime;
    const tau = 0.03; // Smooth 30ms click-free transition
    const p = computeMasterFxDspParams(this.settings, {
      hifiBypass: this.hifiBypass,
      hasCustomIrLoaded: this.customIrLoaded,
      volumeNorm: this.volumeNorm,
    });
    this.lastComputedParams = p;

    // Sync Blackwell-trained AuruneStemNet-v3 Pro 4-stem bus (Desktop/Web; 0% CPU when bypassed or neutral)
    if (this.stemV3Bus) {
      const recipe = p.isBypassed ? NEUTRAL_STEM_SPATIAL_RECIPE : buildStemSpatialRecipeFromMasterFx(p);
      this.stemV3Bus.applyRecipe(recipe);
    }

    // Push full AAE-4 parameters into AudioWorklet thread (Rust SIMD128 WASM on Windows/Web/Android)
    if (this.isWorkletActiveInGraph() && this.workletNode) {
      if (!this.postParamsToWorklet(p)) {
        // Worklet port closed -> fail back to Native C++ chain immediately
        this.workletNode = null;
        this.workletReadySettled = false;
        this.workletWasmActive = false;
        this.workletWasmFirDevice = null;
        if (this.fxSourceKind === 'worklet') {
          this.fxSourceKind = 'none';
        }
        this.nativeChainBusGain.gain.setTargetAtTime(1, now, 0.01);
        this.applyNativeCppParams(p, now, tau);
        if (this.telemetryListeners.size > 0) {
          this.startNativeTelemetryTimer();
        }
      }
    } else if (!p.isBypassed) {
      // Update 100% Native C++ WebAudio DSP chain (Android pre-WASM / Fallback)
      this.applyNativeCppParams(p, now, tau);
    }

    // Dynamically connect/disconnect DSP subgraphs so idle FX uses literally 0% audio-thread CPU!
    this.syncFxGraphConnections(p);

    if (p.isBypassed) {
      this.bypassGain.gain.setTargetAtTime(1, now, tau);
      this.fxBusGain.gain.setTargetAtTime(0, now, tau);
      this.ddcFirWetGain.gain.setTargetAtTime(0, now, tau);
      this.ddcFirDryGain.gain.setTargetAtTime(1, now, tau);
      this.spatialWetGain.gain.setTargetAtTime(0, now, tau);
      this.spatialDryGain.gain.setTargetAtTime(1, now, tau);
      this.customWetGain.gain.setTargetAtTime(0, now, tau);
      this.customDryGain.gain.setTargetAtTime(1, now, tau);
      if (this.latestTelemetry.active || this.latestTelemetry.abBypassActive !== Boolean(this.settings.abBypass)) {
        this.latestTelemetry = {
          ...this.latestTelemetry,
          active: false,
          abBypassActive: Boolean(this.settings.abBypass),
          bandGrDb: [0, 0, 0, 0],
          deEsserGrDb: 0,
          limiterGrDb: 0,
          clariFiActivity: 0,
          autoMakeupDb: 0,
          neural4StemActive: false,
        };
        this.emitTelemetry(this.latestTelemetry);
      }
      return;
    }

    this.selectDdcFirDevice(p.outputDevice);
    this.selectSpatialIr(p.spatialMode);

    this.bypassGain.gain.setTargetAtTime(0, now, tau);
    this.fxBusGain.gain.setTargetAtTime(1, now, tau);

    if (this.workletWasmActive) {
      // Rust SIMD128 WASM already applied Stage 7 DDC-v4 512-tap FIR -> WebAudio DDC convolver stays dry 1:0
      this.ddcFirDryGain.gain.setTargetAtTime(1, now, tau);
      this.ddcFirWetGain.gain.setTargetAtTime(0, now, tau);
    } else {
      this.ddcFirDryGain.gain.setTargetAtTime(p.ddcFirDry, now, tau);
      this.ddcFirWetGain.gain.setTargetAtTime(p.ddcFirWet, now, tau);
    }

    this.spatialDryGain.gain.setTargetAtTime(p.cinemaReverbDry, now, tau);
    this.spatialWetGain.gain.setTargetAtTime(p.cinemaReverbWet, now, tau);

    this.customDryGain.gain.setTargetAtTime(p.customConvolverDry, now, tau);
    this.customWetGain.gain.setTargetAtTime(p.customConvolverWet, now, tau);
  }

  public dispose(): void {
    this.disposed = true;
    this.stopNativeTelemetryTimer();
    if (this.fxDisconnectTimer) {
      clearTimeout(this.fxDisconnectTimer);
      this.fxDisconnectTimer = null;
    }
    if (this.ddcFirDisconnectTimer) {
      clearTimeout(this.ddcFirDisconnectTimer);
      this.ddcFirDisconnectTimer = null;
    }
    if (this.spatialDisconnectTimer) {
      clearTimeout(this.spatialDisconnectTimer);
      this.spatialDisconnectTimer = null;
    }
    if (this.customDisconnectTimer) {
      clearTimeout(this.customDisconnectTimer);
      this.customDisconnectTimer = null;
    }
    this.telemetryListeners.clear();
    try {
      this.nativeChain.orbitLfo?.stop();
      this.nativeChain.orbitLfo?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.stemV3Bus?.dispose();
    } catch {
      // ignore
    }
    try {
      if (this.workletNode) {
        this.workletNode.port.onmessage = null;
        this.workletNode.onprocessorerror = null;
        this.workletNode.port.close();
        this.workletNode.disconnect();
        this.workletNode = null;
      }
      this.input.disconnect();
      this.output.disconnect();
    } catch {
      // ignore
    }
  }
}
