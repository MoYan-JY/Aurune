// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildMasterFxFromPreset,
  computeMasterFxDspParams,
  DEFAULT_MASTER_FX_SETTINGS,
  type FlagshipMasterFxPresetId,
  type OutputDeviceProfileId,
} from '@meloharbor/shared';
import {
  AuruneAae2DspKernel,
  buildAuruneMasterWorkletSource,
  estimateCubic4xTruePeak,
} from '../../apps/renderer/src/audio/AuruneMasterWorklet';
import {
  AURUNE_DSP_WASM_ABI_VERSION,
  AURUNE_DSP_WASM_BYTE_LENGTH,
  AURUNE_DSP_WASM_SHA256,
  AURUNE_DSP_WASM_SIMD128,
  decodeAuruneDspWasmBytes,
} from '../../apps/renderer/src/audio/auruneDspWasmBinary';
import {
  AuruneDspWasmKernel,
  compileAuruneDspWasmModule,
  isAuruneDspWasmSupported,
  packMasterFxParamsToAbi,
  resampleDdcFirTaps,
  WASM_DDC_FILTER_STRIDE,
  WASM_MAX_DDC_FILTERS,
  WASM_PARAM_COUNT,
} from '../../apps/renderer/src/audio/AuruneDspWasmRuntime';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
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

const OUTPUT_DEVICES: OutputDeviceProfileId[] = [
  'in_ear',
  'over_ear',
  'laptop_speaker',
  'phone_speaker',
  'desktop_monitors',
  'car_audio',
];

function makeStereoMusicProbe(durationSec: number, sr = SR): { L: Float32Array; R: Float32Array } {
  const n = Math.floor(sr * durationSec);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  let s = 0x20261220 >>> 0;
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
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

    const sub = 0.14 * Math.sin(2 * Math.PI * 62 * t);
    const vocal = 0.09 * Math.sin(2 * Math.PI * 330 * t) + 0.05 * Math.sin(2 * Math.PI * 1320 * t);
    const padL = 0.05 * Math.sin(2 * Math.PI * 520 * t + 0.2);
    const padR = 0.05 * Math.sin(2 * Math.PI * 523 * t + 1.4);

    L[i] = sub + vocal + padL + 0.72 * pinkL + 0.28 * pinkR;
    R[i] = sub + vocal + padR + 0.72 * pinkR + 0.28 * pinkL;
  }
  return { L, R };
}

function measureRms(buf: Float32Array, start = 0): number {
  let sum = 0;
  const count = Math.max(1, buf.length - start);
  for (let i = start; i < buf.length; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / count);
}

function measureCorrelation(a: Float32Array, b: Float32Array, start = 0): number {
  let ab = 0, aa = 1e-18, bb = 1e-18;
  for (let i = start; i < a.length; i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return ab / Math.sqrt(aa * bb);
}

describe('M44 — Step 0 Modular Architecture & Step 1 aurune-dsp Rust SIMD128 WASM Engine', () => {
  it('verifies standalone single-threaded SIMD128 WASM binary has ZERO JS host imports and ZERO SharedArrayBuffer', () => {
    expect(isAuruneDspWasmSupported()).toBe(true);
    expect(AURUNE_DSP_WASM_ABI_VERSION).toBe(1);
    expect(AURUNE_DSP_WASM_SIMD128).toBe(true);
    expect(AURUNE_DSP_WASM_SHA256).toMatch(/^[0-9a-f]{64}$/);

    const bytes = decodeAuruneDspWasmBytes();
    expect(bytes.byteLength).toBe(AURUNE_DSP_WASM_BYTE_LENGTH);
    expect(bytes.byteLength).toBeGreaterThan(20_000);
    expect(bytes.byteLength).toBeLessThan(150_000); // Zero-BSS compact single-file binary

    const mod = new WebAssembly.Module(bytes);
    // Strict zero-import contract: no WASI, no JS glue, no SharedArrayBuffer memory import -> 100% COOP/COEP-free!
    expect(WebAssembly.Module.imports(mod)).toEqual([]);

    const kernel = new AuruneDspWasmKernel(SR);
    expect(kernel.abiVersion).toBe(1);
    expect(kernel.hasSimd128).toBe(true);
    expect(kernel.maxBlockFrames).toBe(4096);
  });

  it('achieves near-bit-exact parity (correlation > 0.9999, RMS diff < 0.02 dB) with JS AuruneAae2DspKernel across ALL 8 flagship presets', () => {
    const probe = makeStereoMusicProbe(1.2, SR);
    const n = probe.L.length;

    for (const presetId of FLAGSHIP_IDS) {
      const settings = buildMasterFxFromPreset(presetId);
      const params = computeMasterFxDspParams(settings);

      const jsKernel = new AuruneAae2DspKernel(SR);
      jsKernel.updateParams(params);
      const jsOutL = new Float32Array(n);
      const jsOutR = new Float32Array(n);

      const wasmKernel = new AuruneDspWasmKernel(SR);
      wasmKernel.updateParams(params, { enableInternalDdcFir: false });
      const wasmOutL = new Float32Array(n);
      const wasmOutR = new Float32Array(n);

      for (let off = 0; off < n; off += 128) {
        const end = Math.min(n, off + 128);
        const inL = probe.L.subarray(off, end);
        const inR = probe.R.subarray(off, end);
        jsKernel.processBlock(inL, inR, jsOutL.subarray(off, end), jsOutR.subarray(off, end));
        wasmKernel.processBlock(inL, inR, wasmOutL.subarray(off, end), wasmOutR.subarray(off, end));
      }

      const settle = Math.floor(SR * 0.25);
      const corrL = measureCorrelation(jsOutL, wasmOutL, settle);
      const corrR = measureCorrelation(jsOutR, wasmOutR, settle);
      const rmsDiffDbL = 20 * Math.log10((measureRms(wasmOutL, settle) + 1e-12) / (measureRms(jsOutL, settle) + 1e-12));
      const rmsDiffDbR = 20 * Math.log10((measureRms(wasmOutR, settle) + 1e-12) / (measureRms(jsOutR, settle) + 1e-12));

      expect(corrL, `${presetId} L correlation`).toBeGreaterThan(0.9999);
      expect(corrR, `${presetId} R correlation`).toBeGreaterThan(0.9999);
      expect(Math.abs(rmsDiffDbL), `${presetId} L RMS parity`).toBeLessThan(0.02);
      expect(Math.abs(rmsDiffDbR), `${presetId} R RMS parity`).toBeLessThan(0.02);

      const tel = wasmKernel.getTelemetry(false);
      expect(tel.engineBackend).toBe('audioworklet_rust_wasm');
      expect(tel.active).toBe(true);
      expect(tel.sampleRate).toBe(SR);
      expect(tel.subPhaseCorrelation).toBeGreaterThanOrEqual(0.98);
    }
  });

  it('passes core psychoacoustic gates directly on compiled Rust SIMD128 WASM (Zero-Clip <= -0.95 dBTP, Sub-Mono >= +0.98, 512-tap DDC-v4 FIR across all 6 devices)', () => {
    const probe = makeStereoMusicProbe(1.0, SR);
    const n = probe.L.length;

    // 1. Hot full-scale stress + NaN/Inf injection with integrated 512-tap DDC-v4 FIR across all 6 output devices
    for (const dev of OUTPUT_DEVICES) {
      const settings = {
        ...buildMasterFxFromPreset('aurune_viper_pro'),
        outputDevice: dev,
        ddcEnabled: true,
      };
      const params = computeMasterFxDspParams(settings);
      const wasmKernel = new AuruneDspWasmKernel(SR);
      wasmKernel.updateParams(params, { enableInternalDdcFir: true });

      const hotL = new Float32Array(n);
      const hotR = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        hotL[i] = Math.max(-0.99, Math.min(0.99, probe.L[i] * 3.8));
        hotR[i] = Math.max(-0.99, Math.min(0.99, probe.R[i] * 3.8));
      }
      hotL[512] = Number.NaN;
      hotR[513] = Number.POSITIVE_INFINITY;
      hotL[514] = Number.NEGATIVE_INFINITY;

      const outL = new Float32Array(n);
      const outR = new Float32Array(n);
      for (let off = 0; off < n; off += 128) {
        const end = Math.min(n, off + 128);
        wasmKernel.processBlock(
          hotL.subarray(off, end),
          hotR.subarray(off, end),
          outL.subarray(off, end),
          outR.subarray(off, end)
        );
      }

      let maxTp = 0;
      for (let i = 0; i < n; i++) {
        expect(Number.isFinite(outL[i]), `${dev} L finite @${i}`).toBe(true);
        expect(Number.isFinite(outR[i]), `${dev} R finite @${i}`).toBe(true);
        if (i >= 3) {
          const tpL = estimateCubic4xTruePeak(outL[i - 3], outL[i - 2], outL[i - 1], outL[i]);
          const tpR = estimateCubic4xTruePeak(outR[i - 3], outR[i - 2], outR[i - 1], outR[i]);
          if (tpL > maxTp) maxTp = tpL;
          if (tpR > maxTp) maxTp = tpR;
        }
      }
      const tpDbtp = 20 * Math.log10(Math.max(1e-9, maxTp));
      expect(tpDbtp, `${dev} + 512-tap FIR true peak`).toBeLessThanOrEqual(-0.95);

      const tel = wasmKernel.getTelemetry(false);
      expect(tel.subPhaseCorrelation, `${dev} sub-mono lock`).toBeGreaterThanOrEqual(0.98);
    }

    // 2. Neutral bypass preserves exact dry audio
    const bypassKernel = new AuruneDspWasmKernel(SR);
    bypassKernel.updateParams(computeMasterFxDspParams(DEFAULT_MASTER_FX_SETTINGS));
    const bL = new Float32Array(256);
    const bR = new Float32Array(256);
    bypassKernel.processBlock(probe.L.subarray(0, 256), probe.R.subarray(0, 256), bL, bR);
    for (let i = 0; i < 256; i++) {
      expect(bL[i]).toBeCloseTo(probe.L[i], 6);
      expect(bR[i]).toBeCloseTo(probe.R[i], 6);
    }
  });

  it('executes live AudioWorkletProcessor source string backed by pre-compiled Rust SIMD128 WebAssembly.Module (zero audio-thread compile stall) and async fallback with pending-params replay', async () => {
    const src = buildAuruneMasterWorkletSource();
    let registeredCtor: any = null;

    class FakeAudioWorkletProcessor {
      port = {
        onmessage: null as ((ev: { data: any }) => void) | null,
        postMessage: (msg: any) => this.posted.push(msg),
      };
      posted: any[] = [];
    }

    const runner = new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', src);
    runner(
      FakeAudioWorkletProcessor,
      (_name: string, ctor: any) => {
        registeredCtor = ctor;
      },
      SR
    );
    expect(registeredCtor).toBeTypeOf('function');

    // 1. Pre-compiled WebAssembly.Module path (instant sync Instance, zero compilation on audio thread!)
    const compiledMod = await compileAuruneDspWasmModule();
    expect(compiledMod).toBeInstanceOf(WebAssembly.Module);
    const wasmBytes = decodeAuruneDspWasmBytes().slice();
    const proc = new registeredCtor({ processorOptions: { wasmModule: compiledMod, wasmBytes } });
    expect(proc.posted.some((m: any) => m?.type === 'wasmReady' && m.ready === true && m.simd128 === true)).toBe(true);

    const params = computeMasterFxDspParams({
      ...buildMasterFxFromPreset('aurune_aurora_orbit'),
      outputDevice: 'over_ear',
      ddcEnabled: true,
    });
    const packedParams = new Float64Array(WASM_PARAM_COUNT);
    const packedDdc = new Float64Array(WASM_MAX_DDC_FILTERS * WASM_DDC_FILTER_STRIDE);
    const numDdc = packMasterFxParamsToAbi(params, false, packedParams, packedDdc, {
      enableInternalDdcFir: true,
    });
    const taps = resampleDdcFirTaps('over_ear', SR);
    proc.port.onmessage?.({
      data: {
        type: 'params',
        params,
        packedParams,
        packedDdc,
        numDdc,
        firL: taps.left,
        firR: taps.right,
        abBypassActive: false,
      },
    });

    const probe = makeStereoMusicProbe(0.1, SR);
    const outL = new Float32Array(128);
    const outR = new Float32Array(128);
    for (let block = 0; block < 24; block++) {
      const off = (block * 128) % (probe.L.length - 128);
      const ok = proc.process(
        [[probe.L.subarray(off, off + 128), probe.R.subarray(off, off + 128)]],
        [[outL, outR]]
      );
      expect(ok).toBe(true);
    }

    const telMsg = proc.posted.find((m: any) => m?.type === 'telemetry');
    expect(telMsg).toBeDefined();
    expect(telMsg.snapshot.engineBackend).toBe('audioworklet_rust_wasm');
    expect(telMsg.snapshot.active).toBe(true);
    expect(telMsg.snapshot.truePeakDbtp).toBeLessThanOrEqual(-0.9);

    // 2. Async rawBytes-only path + pending params replay before async instantiate resolves
    const procAsync = new registeredCtor({ processorOptions: { wasmBytes: decodeAuruneDspWasmBytes().slice() } });
    procAsync.port.onmessage?.({
      data: {
        type: 'params',
        params,
        packedParams,
        packedDdc,
        numDdc,
        firL: taps.left,
        firR: taps.right,
        abBypassActive: false,
      },
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(procAsync.posted.some((m: any) => m?.type === 'wasmReady' && m.ready === true)).toBe(true);
    for (let block = 0; block < 22; block++) {
      procAsync.process([[probe.L.subarray(0, 128), probe.R.subarray(0, 128)]], [[outL, outR]]);
    }
    const asyncTel = procAsync.posted.find((m: any) => m?.type === 'telemetry');
    expect(asyncTel?.snapshot.engineBackend).toBe('audioworklet_rust_wasm');
    expect(asyncTel?.snapshot.active).toBe(true);
  });

  it('enforces CSP wasm-unsafe-eval (without unsafe-eval), UB-free SIMD read_unaligned, and exact 44.1/48/96/192kHz FIR pitch-preserving resampling', () => {
    // 1. index.html CSP strictly permits WebAssembly (`'wasm-unsafe-eval'`) while keeping JS eval blocked!
    const html = fs.readFileSync(path.join(REPO_ROOT, 'apps/renderer/index.html'), 'utf8');
    expect(html).toContain("'wasm-unsafe-eval'");
    expect(html).not.toContain("'unsafe-eval'");

    // 2. Rust SIMD128 FIR uses ptr::read_unaligned (zero 16-byte alignment UB on 4-byte ring shifts)
    const firRs = fs.readFileSync(path.join(REPO_ROOT, 'crates/aurune-dsp/src/fir.rs'), 'utf8');
    expect(firRs).toContain('core::ptr::read_unaligned');
    expect(firRs).not.toContain('v128_load(');

    // 3. True sample-rate FIR resampling at 44.1 / 48 / 96 / 192 kHz (zero octave pitch-shift at 96kHz!)
    const taps48 = resampleDdcFirTaps('over_ear', 48000);
    const taps96 = resampleDdcFirTaps('over_ear', 96000);
    const taps44 = resampleDdcFirTaps('over_ear', 44100);
    expect(taps48.left.length).toBe(512);
    expect(taps96.left.length).toBe(512);
    expect(taps44.left.length).toBeLessThan(480);
    // At 96kHz (2x 48kHz), tap[2] corresponds to pos=1.0 -> exact taps48[1], NOT taps48[2]!
    expect(taps96.left[2]).toBeCloseTo(taps48.left[1], 5);
    expect(taps96.left[1]).toBeCloseTo(0.5 * (taps48.left[0] + taps48.left[1]), 5);

    // 4. Multi-sample-rate WASM execution (44.1kHz, 96kHz, 192kHz) zero-NaN & <= -0.95 dBTP
    for (const rate of [44100, 96000, 192000]) {
      const k = new AuruneDspWasmKernel(rate);
      const p = computeMasterFxDspParams({
        ...buildMasterFxFromPreset('aurune_viper_pro'),
        outputDevice: 'over_ear',
        ddcEnabled: true,
      });
      k.updateParams(p, { enableInternalDdcFir: true });
      const probe = makeStereoMusicProbe(0.25, rate);
      const outL = new Float32Array(probe.L.length);
      const outR = new Float32Array(probe.R.length);
      for (let off = 0; off + 128 <= probe.L.length; off += 128) {
        k.processBlock(
          probe.L.subarray(off, off + 128),
          probe.R.subarray(off, off + 128),
          outL.subarray(off, off + 128),
          outR.subarray(off, off + 128)
        );
      }
      let peak = 0;
      for (let i = 0; i < outL.length; i++) {
        expect(Number.isFinite(outL[i])).toBe(true);
        expect(Number.isFinite(outR[i])).toBe(true);
        const a = Math.max(Math.abs(outL[i]), Math.abs(outR[i]));
        if (a > peak) peak = a;
      }
      expect(20 * Math.log10(Math.max(1e-9, peak))).toBeLessThanOrEqual(-0.95);
    }

    // 5. Extreme decoder spike (+-1e30, NaN, +-Inf) + corrupted NaN/extreme DDC filter immunity
    const stressKernel = new AuruneDspWasmKernel(SR);
    const corrupted = computeMasterFxDspParams({
      ...buildMasterFxFromPreset('aurune_viper_pro'),
      outputDevice: 'over_ear',
      ddcEnabled: true,
    });
    corrupted.ddcPreampDb = 9999;
    corrupted.lowShelfDb = 9999;
    corrupted.ddcFilters = [
      { type: 'peaking', freqHz: Number.NaN, gainDb: 12, q: 1.0 },
      { type: 'lowshelf', freqHz: 100, gainDb: 99999, q: Number.NaN },
    ];
    stressKernel.updateParams(corrupted, { enableInternalDdcFir: true });
    const spikeL = new Float32Array(128).fill(0.2);
    const spikeR = new Float32Array(128).fill(0.2);
    spikeL[5] = 1e30;
    spikeR[6] = -1e30;
    spikeL[7] = Number.NaN;
    spikeR[8] = Number.POSITIVE_INFINITY;
    const sOutL = new Float32Array(128);
    const sOutR = new Float32Array(128);
    stressKernel.processBlock(spikeL, spikeR, sOutL, sOutR);
    for (let i = 0; i < 128; i++) {
      expect(Number.isFinite(sOutL[i])).toBe(true);
      expect(Number.isFinite(sOutR[i])).toBe(true);
    }
    // Recovery on subsequent normal audio block
    const cleanProbe = makeStereoMusicProbe(0.05, SR);
    const recL = new Float32Array(128);
    const recR = new Float32Array(128);
    stressKernel.processBlock(cleanProbe.L.subarray(0, 128), cleanProbe.R.subarray(0, 128), recL, recR);
    let recSq = 0;
    for (let i = 0; i < 128; i++) {
      expect(Number.isFinite(recL[i])).toBe(true);
      expect(Number.isFinite(recR[i])).toBe(true);
      recSq += recL[i] * recL[i];
    }
    expect(recSq).toBeGreaterThan(1e-6);

    // 6. AudioCraftEngine dry-bypass respects standalone AutoEQ & DDC device; MasterEffectsDsp resets bypass telemetry & retries wasmBytes on clone failure
    const audioEngineSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/renderer/src/audio/AudioCraftEngine.ts'), 'utf8');
    expect(audioEngineSrc).toContain('masterFx.autoEqEnabled');
    expect(audioEngineSrc).toContain("masterFx.outputDevice !== 'over_ear'");
    const masterDspSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/renderer/src/audio/MasterEffectsDsp.ts'), 'utf8');
    expect(masterDspSrc).toContain('createNode(wasmBytesCopy ? { wasmBytes: wasmBytesCopy } : undefined)');
    expect(masterDspSrc).toContain('this.latestTelemetry.active || this.latestTelemetry.abBypassActive');
  });

  it('benchmarks Rust SIMD128 WASM (AAE-4 + 512-tap FIR) well under 2.67ms real-time quantum budget and confirms Step 0 modular boundaries', () => {
    const probe = makeStereoMusicProbe(3.0, SR); // 3 seconds of 48kHz stereo audio = 1,125 blocks of 128 samples
    const n = probe.L.length;
    const params = computeMasterFxDspParams({
      ...buildMasterFxFromPreset('aurune_viper_pro'),
      outputDevice: 'over_ear',
      ddcEnabled: true,
    });

    const jsKernel = new AuruneAae2DspKernel(SR);
    jsKernel.updateParams(params);
    const wasmAaeOnly = new AuruneDspWasmKernel(SR);
    wasmAaeOnly.updateParams(params, { enableInternalDdcFir: false });
    const wasmWithFir = new AuruneDspWasmKernel(SR);
    wasmWithFir.updateParams(params, { enableInternalDdcFir: true });

    const outL = new Float32Array(128);
    const outR = new Float32Array(128);

    // Warmup
    for (let off = 0; off < 4096; off += 128) {
      jsKernel.processBlock(probe.L.subarray(off, off + 128), probe.R.subarray(off, off + 128), outL, outR);
      wasmAaeOnly.processBlock(probe.L.subarray(off, off + 128), probe.R.subarray(off, off + 128), outL, outR);
      wasmWithFir.processBlock(probe.L.subarray(off, off + 128), probe.R.subarray(off, off + 128), outL, outR);
    }

    const t0 = performance.now();
    for (let off = 0; off + 128 <= n; off += 128) {
      jsKernel.processBlock(probe.L.subarray(off, off + 128), probe.R.subarray(off, off + 128), outL, outR);
    }
    const jsMs = performance.now() - t0;

    const t1 = performance.now();
    for (let off = 0; off + 128 <= n; off += 128) {
      wasmAaeOnly.processBlock(probe.L.subarray(off, off + 128), probe.R.subarray(off, off + 128), outL, outR);
    }
    const wasmAaeMs = performance.now() - t1;

    const t2 = performance.now();
    for (let off = 0; off + 128 <= n; off += 128) {
      wasmWithFir.processBlock(probe.L.subarray(off, off + 128), probe.R.subarray(off, off + 128), outL, outR);
    }
    const wasmFirMs = performance.now() - t2;

    console.log(
      `[M44 Benchmark 3.0s @ 48kHz stereo (1125 quanta)] JS AAE-4=${jsMs.toFixed(1)}ms | Rust WASM AAE-4=${wasmAaeMs.toFixed(1)}ms (${(jsMs / Math.max(0.1, wasmAaeMs)).toFixed(2)}x) | Rust SIMD128 WASM AAE-4+512-tap FIR=${wasmFirMs.toFixed(1)}ms (RT load=${((wasmFirMs / 3000) * 100).toFixed(2)}%)`
    );

    // Real-time audio load for full AAE-4 + 512-tap stereo FIR MUST stay well below 25% of 3000ms budget
    expect(wasmAaeMs).toBeLessThan(600);
    expect(wasmFirMs).toBeLessThan(750);

    // Step 0 modularization structural invariants (God files cleanly decomposed!)
    const mainLines = fs.readFileSync(path.join(REPO_ROOT, 'apps/desktop/src/main.ts'), 'utf8').split(/\r?\n/).length;
    const panelLines = fs.readFileSync(path.join(REPO_ROOT, 'apps/renderer/src/components/ScenePanel.tsx'), 'utf8').split(/\r?\n/).length;
    const storeLines = fs.readFileSync(path.join(REPO_ROOT, 'apps/renderer/src/stores/usePlayerStore.ts'), 'utf8').split(/\r?\n/).length;

    expect(mainLines).toBeLessThan(2500); // Down from 4,113
    expect(panelLines).toBeLessThan(350); // Down from 6,004
    expect(storeLines).toBeLessThan(4500); // Down from 8,381

    expect(fs.readdirSync(path.join(REPO_ROOT, 'apps/desktop/src/ipc')).length).toBeGreaterThanOrEqual(6);
    expect(fs.readdirSync(path.join(REPO_ROOT, 'apps/renderer/src/components/scene-panel')).length).toBeGreaterThanOrEqual(10);
    expect(fs.readdirSync(path.join(REPO_ROOT, 'apps/renderer/src/stores/slices')).length).toBeGreaterThanOrEqual(10);
  });
});
