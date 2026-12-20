// SPDX-License-Identifier: GPL-3.0-only

/**
 * TypeScript ABI bridge & runtime wrapper for `crates/aurune-dsp` (Rust -> Single-Threaded SIMD128 WASM).
 *
 * Keeps ABI layout constants 1:1 synchronized with `crates/aurune-dsp/src/aae4.rs` and `src/lib.rs`,
 * packs `ComputedMasterFxDspParams` + 512-tap minimum-phase DDC-v4 FIR taps into flat typed arrays,
 * and exposes `AuruneDspWasmKernel` for direct Node/Web/Worklet execution and parity testing.
 */

import {
  AURUNE_DDC_V3_PROFILES,
  type ComputedMasterFxDspParams,
  type MasterFxTelemetrySnapshot,
  type OutputDeviceProfileId,
  type ParametricFilterBand,
} from '@meloharbor/shared';
import {
  AURUNE_DSP_WASM_ABI_VERSION,
  AURUNE_DSP_WASM_MAX_FRAMES,
  decodeAuruneDspWasmBytes,
} from './auruneDspWasmBinary';

export const WASM_PARAM_COUNT = 56;
export const WASM_MAX_DDC_FILTERS = 16;
export const WASM_DDC_FILTER_STRIDE = 4;
export const WASM_MAX_FIR_TAPS = 512;
export const WASM_TELEMETRY_BUF_LEN = 72;

export const P_IS_BYPASSED = 0;
export const P_LOW_SHELF_DB = 1;
export const P_MUD_CUT_DB = 2;
export const P_PRESENCE_DB = 3;
export const P_FATIGUE_CUT_DB = 4;
export const P_AIR_SHELF_DB = 5;
export const P_DDC_PREAMP_DB = 6;
export const P_HAS_DDC = 7;
export const P_DDC_VIRTUAL_BASS = 8;
export const P_DDC_EXCURSION_PROT = 9;
export const P_DDC_NEARFIELD_WIDTH = 10;
export const P_DDC_EAR_CANAL_DEESS = 11;
export const P_DDC_VOCAL_UNMASK = 12;
export const P_DDC_MUD_DEBOOM = 13;
export const P_DDC_PINNA_CROSSFEED = 14;
export const P_BASS_EXCITER_WET = 15;
export const P_BASS_PUNCH = 16;
export const P_AIR_EXCITER_WET = 17;
export const P_TUBE_WET = 18;
export const P_TUBE_DRY = 19;
export const P_MS_MID_GAIN = 20;
export const P_MS_SIDE_GAIN = 21;
export const P_CLARI_FI_AMOUNT = 22;
export const P_TRANSIENT_ATTACK = 23;
export const P_TRANSIENT_SUSTAIN = 24;
export const P_DE_ESSER_AMOUNT = 25;
export const P_VOCAL_FOCUS = 26;
export const P_MUD_CONTROL = 27;
export const P_CROSSFEED_CROSS = 28;
export const P_CROSSFEED_DIRECT = 29;
export const P_DIFF_SURROUND = 30;
export const P_UPWARD_DETAIL_LIFT = 31;
export const P_VOCAL_POCKET_DUCKING = 32;
export const P_STEM_SPATIAL_SEP = 33;
export const P_ORBIT_SPEED_HZ = 34;
export const P_AUTO_MAKEUP_ENABLED = 35;
export const P_STRICT_LOUDNESS_LOCK = 36;
export const P_VIVID_HEADROOM_DB = 37;
export const P_MAKEUP_GAIN = 38;
export const P_TRUE_PEAK_CEILING_DB = 39;
export const P_MB0_GAIN_DB = 40;
export const P_MB0_THRESH_DB = 41;
export const P_MB0_RATIO = 42;
export const P_MB1_GAIN_DB = 43;
export const P_MB1_THRESH_DB = 44;
export const P_MB1_RATIO = 45;
export const P_MB2_GAIN_DB = 46;
export const P_MB2_THRESH_DB = 47;
export const P_MB2_RATIO = 48;
export const P_MB3_GAIN_DB = 49;
export const P_MB3_THRESH_DB = 50;
export const P_MB3_RATIO = 51;
export const P_DDC_FIR_ACTIVE = 52;
export const P_DDC_FIR_DRY = 53;
export const P_DDC_FIR_WET = 54;
export const P_AB_BYPASS_ACTIVE = 55;

export interface AuruneDspWasmExports {
  memory: WebAssembly.Memory;
  aurune_dsp_abi_version(): number;
  aurune_dsp_has_simd128(): number;
  aurune_dsp_max_block_frames(): number;
  aurune_dsp_init(sampleRate: number): void;
  aurune_dsp_reset(): void;
  aurune_dsp_in_l_ptr(): number;
  aurune_dsp_in_r_ptr(): number;
  aurune_dsp_out_l_ptr(): number;
  aurune_dsp_out_r_ptr(): number;
  aurune_dsp_params_ptr(): number;
  aurune_dsp_ddc_filters_ptr(): number;
  aurune_dsp_ddc_fir_l_ptr(): number;
  aurune_dsp_ddc_fir_r_ptr(): number;
  aurune_dsp_telemetry_ptr(): number;
  aurune_dsp_apply_params(numDdcFilters: number, firLen: number): void;
  aurune_dsp_process(frames: number): number;
  aurune_dsp_read_telemetry(): void;
}

function biquadKindToCode(type: ParametricFilterBand['type'] | string): number {
  switch (type) {
    case 'peaking':
      return 0;
    case 'lowshelf':
      return 1;
    case 'highshelf':
      return 2;
    case 'lowpass':
      return 3;
    case 'highpass':
      return 4;
    case 'bandpass':
      return 5;
    case 'allpass':
      return 6;
    default:
      return 0;
  }
}

/**
 * Packs `ComputedMasterFxDspParams` into the flat 56-double parameter ABI and
 * up to 16 DDC filter specs (4 doubles each) for zero-overhead WASM handoff.
 */
export function packMasterFxParamsToAbi(
  p: ComputedMasterFxDspParams,
  abBypassActive: boolean,
  outParams: Float64Array,
  outDdc: Float64Array,
  options?: { enableInternalDdcFir?: boolean }
): number {
  const hasDdc = Boolean(p.ddcFilters && p.ddcFilters.length > 0);
  const ph = hasDdc ? p.ddcPhysics : undefined;
  const mb = p.multiband;
  const internalFir = options?.enableInternalDdcFir !== false;

  outParams[P_IS_BYPASSED] = p.isBypassed ? 1 : 0;
  outParams[P_LOW_SHELF_DB] = p.lowShelfDb ?? 0;
  outParams[P_MUD_CUT_DB] = p.mudCutDb ?? 0;
  outParams[P_PRESENCE_DB] = p.presenceDb ?? 0;
  outParams[P_FATIGUE_CUT_DB] = p.fatigueCutDb ?? 0;
  outParams[P_AIR_SHELF_DB] = p.airShelfDb ?? 0;
  outParams[P_DDC_PREAMP_DB] = p.ddcPreampDb ?? 0;
  outParams[P_HAS_DDC] = hasDdc ? 1 : 0;
  outParams[P_DDC_VIRTUAL_BASS] = ph?.virtualBassHarmonic ?? 0;
  outParams[P_DDC_EXCURSION_PROT] = ph?.excursionProtection ?? 0;
  outParams[P_DDC_NEARFIELD_WIDTH] = ph?.nearfieldWidth ?? 0;
  outParams[P_DDC_EAR_CANAL_DEESS] = ph?.earCanalDeEss ?? 0;
  outParams[P_DDC_VOCAL_UNMASK] = ph?.vocalUnmasking ?? 0;
  outParams[P_DDC_MUD_DEBOOM] = ph?.mudDeBoom ?? 0;
  outParams[P_DDC_PINNA_CROSSFEED] = ph?.pinnaCrossfeed ?? 0;
  outParams[P_BASS_EXCITER_WET] = p.bassExciterWet ?? 0;
  outParams[P_BASS_PUNCH] = p.bassPunch ?? 0;
  outParams[P_AIR_EXCITER_WET] = p.airExciterWet ?? 0;
  outParams[P_TUBE_WET] = p.tubeWet ?? 0;
  outParams[P_TUBE_DRY] = p.tubeDry ?? 1;
  outParams[P_MS_MID_GAIN] = p.msMidGain ?? 1;
  outParams[P_MS_SIDE_GAIN] = p.msSideGain ?? 1;
  outParams[P_CLARI_FI_AMOUNT] = p.clariFiAmount ?? 0;
  outParams[P_TRANSIENT_ATTACK] = p.transientAttack ?? 0;
  outParams[P_TRANSIENT_SUSTAIN] = p.transientSustain ?? 0;
  outParams[P_DE_ESSER_AMOUNT] = p.deEsserAmount ?? 0;
  outParams[P_VOCAL_FOCUS] = p.vocalFocus ?? 0;
  outParams[P_MUD_CONTROL] = p.mudControl ?? 0;
  outParams[P_CROSSFEED_CROSS] = p.crossfeedCrossGain ?? 0;
  outParams[P_CROSSFEED_DIRECT] = p.crossfeedDirectGain ?? 1;
  outParams[P_DIFF_SURROUND] = p.diffSurround ?? 0;
  outParams[P_UPWARD_DETAIL_LIFT] = p.upwardDetailLift ?? 0;
  outParams[P_VOCAL_POCKET_DUCKING] = p.vocalPocketDucking ?? 0;
  outParams[P_STEM_SPATIAL_SEP] = p.stemSpatialSeparation ?? 0;
  outParams[P_ORBIT_SPEED_HZ] = p.orbitSpeedHz ?? 0;
  outParams[P_AUTO_MAKEUP_ENABLED] = p.autoMakeupEnabled ?? true ? 1 : 0;
  outParams[P_STRICT_LOUDNESS_LOCK] = p.strictLoudnessLock ? 1 : 0;
  outParams[P_VIVID_HEADROOM_DB] = p.vividHeadroomDb ?? 0;
  outParams[P_MAKEUP_GAIN] = p.makeupGain ?? 1;
  outParams[P_TRUE_PEAK_CEILING_DB] = p.truePeakCeilingDb ?? -1.0;

  outParams[P_MB0_GAIN_DB] = mb?.[0]?.gainDb ?? 0;
  outParams[P_MB0_THRESH_DB] = mb?.[0]?.thresholdDb ?? -16.0;
  outParams[P_MB0_RATIO] = mb?.[0]?.ratio ?? 1;
  outParams[P_MB1_GAIN_DB] = mb?.[1]?.gainDb ?? 0;
  outParams[P_MB1_THRESH_DB] = mb?.[1]?.thresholdDb ?? -17.7;
  outParams[P_MB1_RATIO] = mb?.[1]?.ratio ?? 1;
  outParams[P_MB2_GAIN_DB] = mb?.[2]?.gainDb ?? 0;
  outParams[P_MB2_THRESH_DB] = mb?.[2]?.thresholdDb ?? -17.1;
  outParams[P_MB2_RATIO] = mb?.[2]?.ratio ?? 1;
  outParams[P_MB3_GAIN_DB] = mb?.[3]?.gainDb ?? 0;
  outParams[P_MB3_THRESH_DB] = mb?.[3]?.thresholdDb ?? -20.0;
  outParams[P_MB3_RATIO] = mb?.[3]?.ratio ?? 1;

  outParams[P_DDC_FIR_ACTIVE] = internalFir && p.ddcFirActive ? 1 : 0;
  outParams[P_DDC_FIR_DRY] = internalFir ? (p.ddcFirDry ?? 1) : 1;
  outParams[P_DDC_FIR_WET] = internalFir ? (p.ddcFirWet ?? 0) : 0;
  outParams[P_AB_BYPASS_ACTIVE] = abBypassActive ? 1 : 0;

  const list = p.ddcFilters ?? [];
  const count = Math.min(WASM_MAX_DDC_FILTERS, list.length);
  for (let i = 0; i < count; i++) {
    const f = list[i];
    const base = i * WASM_DDC_FILTER_STRIDE;
    outDdc[base] = biquadKindToCode(f.type);
    outDdc[base + 1] = f.freqHz;
    outDdc[base + 2] = f.gainDb;
    outDdc[base + 3] = f.q;
  }
  return count;
}

/**
 * Resamples the Blackwell-trained 512-tap minimum-phase DDC-v4 stereo FIR impulse response
 * for `deviceId` to `targetSampleRate` (exact frequency scaling across 44.1 / 48 / 88.2 / 96 / 192 kHz,
 * clamped cleanly to <= 512 taps with a 16-tap cosine tail fade when high-rate truncation occurs).
 */
export function resampleDdcFirTaps(
  deviceId: OutputDeviceProfileId,
  targetSampleRate: number
): { left: Float32Array; right: Float32Array } {
  const prof = AURUNE_DDC_V3_PROFILES[deviceId] ?? AURUNE_DDC_V3_PROFILES.over_ear;
  const srcSr = prof.sampleRate || 48000;
  const dstSr = Math.max(22050, targetSampleRate || 48000);
  const srcL = prof.firLeft;
  const srcR = prof.firRight;
  const srcLen = Math.max(2, Math.min(srcL.length, srcR.length));

  const srcStep = srcSr / dstSr;
  const fullDstLen = Math.max(16, Math.floor((srcLen - 1) / srcStep) + 1);
  const truncated = fullDstLen > WASM_MAX_FIR_TAPS;
  const dstLen = Math.min(WASM_MAX_FIR_TAPS, fullDstLen);

  const left = new Float32Array(dstLen);
  const right = new Float32Array(dstLen);

  if (Math.abs(dstSr - srcSr) < 1 && dstLen === srcLen) {
    for (let i = 0; i < dstLen; i++) {
      left[i] = srcL[i] ?? 0;
      right[i] = srcR[i] ?? 0;
    }
  } else {
    for (let i = 0; i < dstLen; i++) {
      const pos = i * srcStep;
      const idx = Math.min(srcLen - 2, Math.floor(pos));
      const frac = Math.max(0, Math.min(1, pos - idx));
      left[i] = (srcL[idx] ?? 0) * (1 - frac) + (srcL[idx + 1] ?? 0) * frac;
      right[i] = (srcR[idx] ?? 0) * (1 - frac) + (srcR[idx + 1] ?? 0) * frac;
    }
    if (truncated) {
      // Smooth 16-tap half-cosine tail window so 96kHz/192kHz truncation causes zero spectral ringing
      const fadeLen = Math.min(16, dstLen >> 2);
      const fadeStart = dstLen - fadeLen;
      for (let i = 0; i < fadeLen; i++) {
        const w = 0.5 * (1 + Math.cos((Math.PI * (i + 1)) / (fadeLen + 1)));
        left[fadeStart + i] *= w;
        right[fadeStart + i] *= w;
      }
    }
  }

  return { left, right };
}

export function unpackWasmTelemetry(buf: Float64Array, abBypassActiveOverride?: boolean): MasterFxTelemetrySnapshot {
  const pre: number[] = new Array(24);
  const post: number[] = new Array(24);
  for (let b = 0; b < 24; b++) {
    pre[b] = Number((buf[17 + b] || 0).toFixed(3));
    post[b] = Number((buf[41 + b] || 0).toFixed(3));
  }
  return {
    active: buf[0] > 0.5,
    abBypassActive: abBypassActiveOverride !== undefined ? abBypassActiveOverride : buf[1] > 0.5,
    engineBackend: 'audioworklet_rust_wasm',
    sampleRate: Math.round(buf[2] || 48000),
    latencyMs: Number((buf[3] || 0).toFixed(2)),
    bandGrDb: [
      Number((buf[4] || 0).toFixed(2)),
      Number((buf[5] || 0).toFixed(2)),
      Number((buf[6] || 0).toFixed(2)),
      Number((buf[7] || 0).toFixed(2)),
    ],
    deEsserGrDb: Number((buf[8] || 0).toFixed(2)),
    limiterGrDb: Number((buf[9] || 0).toFixed(2)),
    phaseCorrelation: Number((buf[10] || 0).toFixed(3)),
    subPhaseCorrelation: Number((buf[11] || 0).toFixed(3)),
    clariFiActivity: Number((buf[12] || 0).toFixed(3)),
    inputRmsDbfs: Number((buf[13] || -60).toFixed(1)),
    outputRmsDbfs: Number((buf[14] || -60).toFixed(1)),
    autoMakeupDb: Number((buf[15] || 0).toFixed(2)),
    truePeakDbtp: Number((buf[16] || -60).toFixed(2)),
    preSpectrum: pre,
    postSpectrum: post,
  };
}

let cachedSimdSupport: boolean | null = null;
let cachedCompiledModulePromise: Promise<WebAssembly.Module | null> | null = null;

/**
 * Checks whether the current JavaScript / WebView / Electron / Node runtime
 * supports compiling and executing the single-threaded SIMD128 `aurune-dsp` WASM binary.
 */
export function isAuruneDspWasmSupported(): boolean {
  if (cachedSimdSupport !== null) return cachedSimdSupport;
  try {
    if (typeof WebAssembly === 'undefined' || typeof WebAssembly.validate !== 'function') {
      cachedSimdSupport = false;
      return false;
    }
    const bytes = decodeAuruneDspWasmBytes();
    cachedSimdSupport = WebAssembly.validate(bytes);
    return cachedSimdSupport;
  } catch {
    cachedSimdSupport = false;
    return false;
  }
}

/**
 * Asynchronously compiles and caches the `aurune-dsp` WebAssembly.Module once on the main thread
 * (avoids Chromium/WebKit 4 KB synchronous compilation caps and keeps the real-time AudioWorklet
 * render thread 100% free of JIT compilation stalls).
 */
export function compileAuruneDspWasmModule(): Promise<WebAssembly.Module | null> {
  if (!isAuruneDspWasmSupported()) {
    return Promise.resolve(null);
  }
  if (!cachedCompiledModulePromise) {
    cachedCompiledModulePromise = (async () => {
      try {
        if (typeof WebAssembly.compile !== 'function') return null;
        const bytes = decodeAuruneDspWasmBytes();
        return await WebAssembly.compile(bytes);
      } catch {
        return null;
      }
    })();
  }
  return cachedCompiledModulePromise;
}

/**
 * Direct synchronous Rust WASM DSP kernel instance (primarily for unit tests,
 * psychoacoustic gate verification, offline parity checks, and throughput benchmarks).
 */
export class AuruneDspWasmKernel {
  public readonly sampleRate: number;
  public readonly abiVersion: number;
  public readonly hasSimd128: boolean;
  public readonly maxBlockFrames: number;

  private readonly exp: AuruneDspWasmExports;
  private readonly inL: Float32Array;
  private readonly inR: Float32Array;
  private readonly outL: Float32Array;
  private readonly outR: Float32Array;
  private readonly paramsBuf: Float64Array;
  private readonly ddcBuf: Float64Array;
  private readonly firLBuf: Float32Array;
  private readonly firRBuf: Float32Array;
  private readonly telBuf: Float64Array;

  constructor(sampleRate = 48000, wasmBytes?: Uint8Array<ArrayBuffer>) {
    this.sampleRate = Math.max(22050, sampleRate);
    const bytes = wasmBytes ?? decodeAuruneDspWasmBytes();
    const mod = new WebAssembly.Module(bytes);
    const inst = new WebAssembly.Instance(mod, {});
    const exp = inst.exports as unknown as AuruneDspWasmExports;
    this.exp = exp;

    this.abiVersion = exp.aurune_dsp_abi_version();
    if (this.abiVersion !== AURUNE_DSP_WASM_ABI_VERSION) {
      throw new Error(`aurune-dsp ABI mismatch: got v${this.abiVersion}, expected v${AURUNE_DSP_WASM_ABI_VERSION}`);
    }
    this.hasSimd128 = exp.aurune_dsp_has_simd128() === 1;
    this.maxBlockFrames = exp.aurune_dsp_max_block_frames() || AURUNE_DSP_WASM_MAX_FRAMES;

    exp.aurune_dsp_init(this.sampleRate);

    const buf = exp.memory.buffer;
    this.inL = new Float32Array(buf, exp.aurune_dsp_in_l_ptr(), this.maxBlockFrames);
    this.inR = new Float32Array(buf, exp.aurune_dsp_in_r_ptr(), this.maxBlockFrames);
    this.outL = new Float32Array(buf, exp.aurune_dsp_out_l_ptr(), this.maxBlockFrames);
    this.outR = new Float32Array(buf, exp.aurune_dsp_out_r_ptr(), this.maxBlockFrames);
    this.paramsBuf = new Float64Array(buf, exp.aurune_dsp_params_ptr(), WASM_PARAM_COUNT);
    this.ddcBuf = new Float64Array(
      buf,
      exp.aurune_dsp_ddc_filters_ptr(),
      WASM_MAX_DDC_FILTERS * WASM_DDC_FILTER_STRIDE
    );
    this.firLBuf = new Float32Array(buf, exp.aurune_dsp_ddc_fir_l_ptr(), WASM_MAX_FIR_TAPS);
    this.firRBuf = new Float32Array(buf, exp.aurune_dsp_ddc_fir_r_ptr(), WASM_MAX_FIR_TAPS);
    this.telBuf = new Float64Array(buf, exp.aurune_dsp_telemetry_ptr(), WASM_TELEMETRY_BUF_LEN);
  }

  public reset(): void {
    this.exp.aurune_dsp_reset();
  }

  public updateParams(
    next: ComputedMasterFxDspParams,
    options?: {
      abBypassActive?: boolean;
      enableInternalDdcFir?: boolean;
      firLeft?: Float32Array | null;
      firRight?: Float32Array | null;
    }
  ): void {
    const numDdc = packMasterFxParamsToAbi(
      next,
      Boolean(options?.abBypassActive),
      this.paramsBuf,
      this.ddcBuf,
      { enableInternalDdcFir: options?.enableInternalDdcFir ?? false }
    );
    let firLen = -1;
    if (options?.firLeft && options?.firRight) {
      const n = Math.min(WASM_MAX_FIR_TAPS, options.firLeft.length, options.firRight.length);
      this.firLBuf.set(options.firLeft.subarray(0, n), 0);
      this.firRBuf.set(options.firRight.subarray(0, n), 0);
      firLen = n;
    } else if (options?.enableInternalDdcFir && next.ddcFirActive) {
      const resampled = resampleDdcFirTaps(next.outputDevice, this.sampleRate);
      this.firLBuf.set(resampled.left, 0);
      this.firRBuf.set(resampled.right, 0);
      firLen = resampled.left.length;
    }
    this.exp.aurune_dsp_apply_params(numDdc, firLen);
  }

  public processBlock(
    inL: Float32Array,
    inR: Float32Array,
    outL: Float32Array,
    outR: Float32Array
  ): void {
    const total = Math.min(inL.length, inR.length, outL.length, outR.length);
    let offset = 0;
    while (offset < total) {
      const chunk = Math.min(this.maxBlockFrames, total - offset);
      this.inL.set(inL.subarray(offset, offset + chunk), 0);
      this.inR.set(inR.subarray(offset, offset + chunk), 0);
      this.exp.aurune_dsp_process(chunk);
      outL.set(this.outL.subarray(0, chunk), offset);
      outR.set(this.outR.subarray(0, chunk), offset);
      offset += chunk;
    }
  }

  public getTelemetry(abBypassActive = false): MasterFxTelemetrySnapshot {
    this.exp.aurune_dsp_read_telemetry();
    return unpackWasmTelemetry(this.telBuf, abBypassActive);
  }
}
