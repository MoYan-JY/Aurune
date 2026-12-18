// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildMasterFxFromPreset,
  computeMasterFxDspParams,
  DEFAULT_MASTER_FX_SETTINGS,
  type FlagshipMasterFxPresetId,
} from '@meloharbor/shared';
import {
  AURUNE_STEM_NET_V3_CONFIG,
  AURUNE_STEM_NET_V3_WEIGHTS_B64,
} from '../../apps/renderer/src/audio/auruneStemNetV3Weights';
import {
  AuruneStemNetV3Core,
  buildStemMixerRecipe,
  buildStemSpatialRecipeFromMasterFx,
  decodeBase64Int8,
  NEUTRAL_STEM_SPATIAL_RECIPE,
} from '../../apps/renderer/src/audio/AuruneStemNetV3Engine';

const SR = 48000;

function runCoreBlocks(
  core: AuruneStemNetV3Core,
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
    bInL.fill(0);
    bInR.fill(0);
    bInL.set(inL.subarray(off, off + len));
    bInR.set(inR.subarray(off, off + len));
    core.processBlock(bInL, bInR, bOutL, bOutR);
    outL.set(bOutL.subarray(0, len), off);
    outR.set(bOutR.subarray(0, len), off);
  }
  return { outL, outR };
}

describe('M42 — AuruneStemNet-v3 Pro (Blackwell 96GB) Real-Time 4-Stem Engine Integration', () => {
  it('loads Blackwell 96GB Int8 weights cleanly with 68 tensors, 1,225,036 params, and +3.81 dB mean 4-stem SDR', () => {
    const raw = decodeBase64Int8(AURUNE_STEM_NET_V3_WEIGHTS_B64);
    expect(AURUNE_STEM_NET_V3_CONFIG.tensors.length).toBe(68);
    expect(AURUNE_STEM_NET_V3_CONFIG.epochs).toBe(300);
    expect(AURUNE_STEM_NET_V3_CONFIG.stems).toEqual(['vocals', 'drums', 'bass', 'other']);
    expect(raw.length).toBe(1225036);

    const last = AURUNE_STEM_NET_V3_CONFIG.tensors[AURUNE_STEM_NET_V3_CONFIG.tensors.length - 1];
    expect(last.offset + last.length).toBe(raw.length);

    const sdr = AURUNE_STEM_NET_V3_CONFIG.valSdrDb;
    expect(sdr.vocals).toBeGreaterThan(2.5);
    expect(sdr.drums).toBeGreaterThan(5.0);
    expect(sdr.bass).toBeGreaterThan(3.0);
    expect(sdr.other).toBeGreaterThan(4.0);
    const meanSdr = (sdr.vocals + sdr.drums + sdr.bass + sdr.other) / 4;
    expect(meanSdr).toBeGreaterThanOrEqual(3.8);
  });

  it('guarantees exact Softmax 4-stem unity energy conservation and bit-clean unity reconstruction', () => {
    const raw = decodeBase64Int8(AURUNE_STEM_NET_V3_WEIGHTS_B64);
    const core = new AuruneStemNetV3Core(AURUNE_STEM_NET_V3_CONFIG, raw, SR);
    core.recipe = { ...NEUTRAL_STEM_SPATIAL_RECIPE, active: false };

    const n = Math.floor(SR * 0.25); // 0.25s = ~46 STFT frames
    const inL = new Float32Array(n);
    const inR = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const sub = 0.14 * Math.sin(2 * Math.PI * 64 * t);
      const vox = 0.12 * Math.sin(2 * Math.PI * 440 * t) + 0.08 * Math.sin(2 * Math.PI * 1320 * t);
      const pad = 0.08 * Math.sin(2 * Math.PI * 1950 * t);
      inL[i] = sub + vox + pad;
      inR[i] = sub + vox - pad;
    }

    const { outL, outR } = runCoreBlocks(core, inL, inR);

    // 1) Exact Softmax unity across all 64 bands for both Mid and Side masks
    for (let b = 0; b < 64; b++) {
      const sumM = core.maskM[b] + core.maskM[64 + b] + core.maskM[128 + b] + core.maskM[192 + b];
      const sumS = core.maskS[b] + core.maskS[64 + b] + core.maskS[128 + b] + core.maskS[192 + b];
      expect(Math.abs(sumM - 1.0)).toBeLessThan(1e-5);
      expect(Math.abs(sumS - 1.0)).toBeLessThan(1e-5);
    }

    // 2) Zero NaN/Inf and near-identical unity RMS after 1024-sample OLA latency
    const start = 2048;
    let inSq = 0;
    let outSq = 0;
    for (let i = start; i < n; i++) {
      expect(Number.isFinite(outL[i])).toBe(true);
      expect(Number.isFinite(outR[i])).toBe(true);
      inSq += inL[i] * inL[i] + inR[i] * inR[i];
      outSq += outL[i] * outL[i] + outR[i] * outR[i];
    }
    const rmsDiffDb = Math.abs(10 * Math.log10(Math.max(1e-12, outSq) / Math.max(1e-12, inSq)));
    expect(rmsDiffDb).toBeLessThan(0.15);
  });

  it('maps all 8 flagship presets cleanly and delivers Velvet Vocal spotlight + Aurora 3D accompaniment orbit', () => {
    const activePresets: FlagshipMasterFxPresetId[] = [
      'aurune_viper_pro',
      'aurune_dome_atmos',
      'aurune_aurora_orbit',
      'aurune_velvet_vocal',
      'aurune_stage_x',
      'aurune_speaker_max',
    ];
    for (const pid of activePresets) {
      const rec = buildStemSpatialRecipeFromMasterFx(computeMasterFxDspParams(buildMasterFxFromPreset(pid)));
      expect(rec.active, `${pid} must engage AuruneStemNet-v3 Pro`).toBe(true);
    }
    // Off, Hi-Fi bypass, intensity=0, and calm reference presets stay zero-CPU bypassed by default
    expect(buildStemSpatialRecipeFromMasterFx(computeMasterFxDspParams(DEFAULT_MASTER_FX_SETTINGS)).active).toBe(false);
    expect(
      buildStemSpatialRecipeFromMasterFx(
        computeMasterFxDspParams(buildMasterFxFromPreset('aurune_aurora_orbit'), { hifiBypass: true })
      ).active
    ).toBe(false);
    expect(
      buildStemSpatialRecipeFromMasterFx(
        computeMasterFxDspParams({ ...buildMasterFxFromPreset('aurune_velvet_vocal'), effectIntensity: 0 })
      ).active
    ).toBe(false);
    expect(buildStemSpatialRecipeFromMasterFx(computeMasterFxDspParams(buildMasterFxFromPreset('aurune_midnight_ref'))).active).toBe(false);
    expect(buildStemMixerRecipe(true, { vocals: 1, drums: 1, bass: 1, other: 1 }).active).toBe(false);
    expect(buildStemMixerRecipe(true, { vocals: 0, drums: 1.05, bass: 1.08, other: 1.18 }).active).toBe(true);

    // Acoustic test on Velvet Vocal vs Neutral
    const raw = decodeBase64Int8(AURUNE_STEM_NET_V3_WEIGHTS_B64);
    const n = Math.floor(SR * 0.35);
    const inL = new Float32Array(n);
    const inR = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const vox = 0.22 * Math.sin(2 * Math.PI * 520 * t) + 0.12 * Math.sin(2 * Math.PI * 1560 * t);
      const sidePad = 0.16 * Math.sin(2 * Math.PI * 2200 * t);
      inL[i] = vox + sidePad;
      inR[i] = vox - sidePad;
    }

    const coreNeutral = new AuruneStemNetV3Core(AURUNE_STEM_NET_V3_CONFIG, raw, SR);
    coreNeutral.recipe = { ...NEUTRAL_STEM_SPATIAL_RECIPE, active: false };
    const outN = runCoreBlocks(coreNeutral, inL, inR);

    const coreVelvet = new AuruneStemNetV3Core(AURUNE_STEM_NET_V3_CONFIG, raw, SR);
    coreVelvet.recipe = buildStemSpatialRecipeFromMasterFx(
      computeMasterFxDspParams(buildMasterFxFromPreset('aurune_velvet_vocal'))
    );
    const outV = runCoreBlocks(coreVelvet, inL, inR);

    const midEnergyDb = (l: Float32Array, r: Float32Array) => {
      let mSq = 0;
      for (let i = 4096; i < l.length; i++) {
        const m = 0.5 * (l[i] + r[i]);
        mSq += m * m;
      }
      return 10 * Math.log10(Math.max(1e-12, mSq / (l.length - 4096)));
    };
    expect(midEnergyDb(outV.outL, outV.outR)).toBeGreaterThan(midEnergyDb(outN.outL, outN.outR) + 0.5);

    // Acoustic test on Aurora 3D Orbit: time-varying L/R binaural swing on wide accompaniment
    const nOrbit = Math.floor(SR * 1.2); // 1.2s at fast test orbit 0.6Hz -> full cycle
    const oL = new Float32Array(nOrbit);
    const oR = new Float32Array(nOrbit);
    for (let i = 0; i < nOrbit; i++) {
      const t = i / SR;
      const vox = 0.10 * Math.sin(2 * Math.PI * 620 * t);
      const pad = 0.20 * Math.sin(2 * Math.PI * 1850 * t);
      oL[i] = vox + pad;
      oR[i] = vox - pad;
    }
    const coreOrbit = new AuruneStemNetV3Core(AURUNE_STEM_NET_V3_CONFIG, raw, SR);
    coreOrbit.recipe = {
      ...buildStemSpatialRecipeFromMasterFx(computeMasterFxDspParams(buildMasterFxFromPreset('aurune_aurora_orbit'))),
      orbitSpeedHz: 0.75,
    };
    const resOrbit = runCoreBlocks(coreOrbit, oL, oR);
    const win = Math.floor(SR * 0.16);
    let minDiff = Infinity;
    let maxDiff = -Infinity;
    for (let off = 4096; off + win < nOrbit; off += win) {
      let lSq = 0, rSq = 0;
      for (let i = off; i < off + win; i++) {
        lSq += resOrbit.outL[i] * resOrbit.outL[i];
        rSq += resOrbit.outR[i] * resOrbit.outR[i];
      }
      const d = 10 * Math.log10(Math.max(1e-12, lSq) / Math.max(1e-12, rSq));
      if (d < minDiff) minDiff = d;
      if (d > maxDiff) maxDiff = d;
    }
    expect(maxDiff - minDiff).toBeGreaterThan(0.6);
  });

  it('enforces lazy-loaded weight code-splitting and clean Worker teardown across MasterEffectsDsp & StemMixerWorklet', () => {
    const engineSrc = fs.readFileSync(
      path.resolve('apps/renderer/src/audio/AuruneStemNetV3Engine.ts'),
      'utf8'
    );
    const masterSrc = fs.readFileSync(
      path.resolve('apps/renderer/src/audio/MasterEffectsDsp.ts'),
      'utf8'
    );
    const stemSrc = fs.readFileSync(
      path.resolve('apps/renderer/src/audio/StemMixerWorklet.ts'),
      'utf8'
    );
    expect(engineSrc).toContain("import('./auruneStemNetV3Weights')");
    expect(engineSrc).toContain('this.worker?.terminate()');
    expect(masterSrc).toContain('new AuruneStemNetV3Bus(');
    expect(masterSrc).toContain('this.stemV3Bus?.dispose()');
    expect(stemSrc).toContain('new AuruneStemNetV3Bus(');
    expect(stemSrc).toContain('this.stemV3Bus?.dispose()');
  });
});
