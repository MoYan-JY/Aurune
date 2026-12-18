// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  buildMasterFxFromPreset,
  computeMasterFxDspParams,
  DEFAULT_MASTER_FX_SETTINGS,
  MASTER_FX_PRESETS,
} from '@meloharbor/shared';
import { normalizeImpulseBuffer } from '../../apps/renderer/src/audio/MasterEffectsDsp';

describe('M15 Aurune SoundCraft Master FX DSP', () => {
  it('defines all 8 flagship acoustic presets + bypass with complete bounded parameters', () => {
    const ids = MASTER_FX_PRESETS.map((p) => p.id);
    expect(ids).toEqual([
      'off',
      'aurune_viper_pro',
      'aurune_dome_atmos',
      'aurune_aurora_orbit',
      'aurune_velvet_vocal',
      'aurune_stage_x',
      'aurune_harman_lab',
      'aurune_midnight_ref',
      'aurune_speaker_max',
    ]);
    for (const p of MASTER_FX_PRESETS) {
      expect(p.name.length).toBeGreaterThan(0);
      expect(p.subtitle.length).toBeGreaterThan(0);
      expect(p.params.bassBoost).toBeGreaterThanOrEqual(0);
      expect(p.params.bassBoost).toBeLessThanOrEqual(1);
      expect(p.params.stereoWidth).toBeGreaterThanOrEqual(0);
      expect(p.params.stereoWidth).toBeLessThanOrEqual(1);
    }
  });

  it('guarantees zero-coloration true bypass when off or when Hi-Fi WASAPI exclusive mode is active', () => {
    const offParams = computeMasterFxDspParams(DEFAULT_MASTER_FX_SETTINGS);
    expect(offParams.isBypassed).toBe(true);
    expect(offParams.makeupGain).toBe(1);
    expect(offParams.msSideGain).toBe(1);
    expect(offParams.bassExciterWet).toBe(0);
    expect(offParams.tubeWet).toBe(0);
    expect(offParams.crossfeedCrossGain).toBe(0);

    const hifiBypassed = computeMasterFxDspParams(buildMasterFxFromPreset('pulse_bass'), {
      hifiBypass: true,
      hasCustomIrLoaded: true,
    });
    expect(hifiBypassed.isBypassed).toBe(true);
    expect(hifiBypassed.makeupGain).toBe(1);
    expect(hifiBypassed.customConvolverWet).toBe(0);
  });

  it('produces distinct studio-tuned acoustic profiles (both AAE-2 flagship & legacy alias IDs) with loudness-matched makeup gain', () => {
    const cinema = computeMasterFxDspParams(buildMasterFxFromPreset('cinema_surround'));
    expect(cinema.isBypassed).toBe(false);
    expect(cinema.resolvedPreset).toBe('aurune_stage_x');
    expect(cinema.msSideGain).toBeGreaterThan(1.1);
    expect(cinema.cinemaReverbWet).toBeGreaterThan(0.08);
    expect(cinema.makeupGain).toBeGreaterThan(0.65);
    expect(cinema.makeupGain).toBeLessThanOrEqual(1.0);

    const pulse = computeMasterFxDspParams(buildMasterFxFromPreset('pulse_bass'));
    expect(pulse.resolvedPreset).toBe('aurune_viper_pro');
    expect(pulse.bassExciterWet).toBeGreaterThan(0.15);
    expect(pulse.mudCutDb).toBeLessThan(-0.5);
    expect(pulse.makeupGain).toBeLessThan(0.95);

    const harman = computeMasterFxDspParams(buildMasterFxFromPreset('harman_target'));
    expect(harman.resolvedPreset).toBe('aurune_harman_lab');
    expect(harman.lowShelfDb).toBeGreaterThan(1.5);
    expect(harman.presenceDb).toBeGreaterThan(1.0);

    const midnight = computeMasterFxDspParams(buildMasterFxFromPreset('aurune_midnight_ref'));
    expect(midnight.crossfeedCrossGain).toBeGreaterThan(0.08);
    expect(midnight.tubeWet).toBeGreaterThan(0.02);
  });

  it('uses equal-power wet/dry mixing for custom .wav/.irs convolver and ignores unloaded IR', () => {
    const unloaded = computeMasterFxDspParams(
      { ...DEFAULT_MASTER_FX_SETTINGS, convolverEnabled: true, convolverMix: 0.5 },
      { hasCustomIrLoaded: false }
    );
    expect(unloaded.isBypassed).toBe(true);
    expect(unloaded.customConvolverWet).toBe(0);

    const loaded = computeMasterFxDspParams(
      { ...DEFAULT_MASTER_FX_SETTINGS, convolverEnabled: true, convolverMix: 0.5 },
      { hasCustomIrLoaded: true }
    );
    expect(loaded.isBypassed).toBe(false);
    const powerSum =
      loaded.customConvolverWet * loaded.customConvolverWet +
      loaded.customConvolverDry * loaded.customConvolverDry;
    expect(powerSum).toBeCloseTo(1.0, 2);
  });

  it('safely clamps out-of-range and NaN slider values without leaking NaN to WebAudio nodes', () => {
    const bad = computeMasterFxDspParams({
      preset: 'custom',
      bassBoost: Number.NaN,
      clarity: 99,
      stereoWidth: -10,
      tubeWarmth: Number.POSITIVE_INFINITY,
      crossfeed: 5,
      surroundReverb: -2,
    });
    for (const val of Object.values(bad)) {
      if (typeof val === 'number') {
        expect(Number.isFinite(val)).toBe(true);
      }
    }
    expect(bad.msSideGain).toBe(0); // Clamped to clean mono
  });

  it('Parseval L2 normalizes short Dirac IRs and long 10s reverb IRs without loudness spikes or OOM', () => {
    const makeFakeBuffer = (channels: number, length: number, sampleRate: number) => {
      const arrays = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData: (c: number) => arrays[c],
      } as unknown as AudioBuffer;
    };
    const fakeCtx = {
      createBuffer: (ch: number, len: number, sr: number) => makeFakeBuffer(ch, len, sr),
    } as unknown as AudioContext;

    // 1) Pure 1-sample Dirac delta inside a 48000-sample buffer -> L2 energy should equal 0.92 (zero +24dB blowup!)
    const dirac = makeFakeBuffer(2, 48000, 48000);
    dirac.getChannelData(0)[0] = 1.0;
    dirac.getChannelData(1)[0] = 1.0;
    const normDirac = normalizeImpulseBuffer(fakeCtx, dirac, 0.92);
    expect(normDirac.getChannelData(0)[0]).toBeCloseTo(0.92, 2);

    // 2) Loud 10-second reverb tail -> clamped to 8s safety ceiling & L2 energy normalized to ~0.92
    const longIr = makeFakeBuffer(2, 48000 * 10, 48000);
    for (let i = 0; i < longIr.length; i++) {
      const v = 0.25 * Math.exp(-i / (48000 * 1.5));
      longIr.getChannelData(0)[i] = v;
      longIr.getChannelData(1)[i] = -v;
    }
    const normLong = normalizeImpulseBuffer(fakeCtx, longIr, 0.92);
    expect(normLong.length).toBe(48000 * 8); // Safety capped at 8s
    let sumSq = 0;
    const ch0 = normLong.getChannelData(0);
    for (let i = 0; i < ch0.length; i++) sumSq += ch0[i] * ch0[i];
    expect(Math.sqrt(sumSq)).toBeCloseTo(0.92, 1);
  });
});
