// SPDX-License-Identifier: GPL-3.0-only
// M43 — Quantitative Particle Rhythm & Beat Reactivity Verification Suite

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeFrequencyMappedBands } from '../../apps/renderer/src/audio/AudioCraftEngine';
import { AudioEnvelopeFilter } from '../../apps/renderer/src/stage/core/audioEnvelopeFilter';

const REPO_ROOT = path.resolve(__dirname, '../..');
const readRepo = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

function makeToneFftBins(fftSize: number, sampleRate: number, freqHz: number, levelByte: number): Uint8Array {
  const bins = new Uint8Array(fftSize / 2);
  const binHz = sampleRate / fftSize;
  const center = Math.max(1, Math.min(bins.length - 1, Math.round(freqHz / binHz)));
  bins[center] = levelByte;
  if (center - 1 >= 1) bins[center - 1] = Math.round(levelByte * 0.72);
  if (center + 1 < bins.length) bins[center + 1] = Math.round(levelByte * 0.72);
  return bins;
}

function makeBandFloorFftBins(
  fftSize: number,
  sampleRate: number,
  bands: { lowByte: number; midByte: number; highByte: number }
): Uint8Array {
  const bins = new Uint8Array(fftSize / 2);
  const binHz = sampleRate / fftSize;
  for (let i = 1; i < bins.length; i++) {
    const hz = i * binHz;
    if (hz >= 30 && hz <= 185) bins[i] = bands.lowByte;
    else if (hz > 220 && hz <= 2400) bins[i] = bands.midByte;
    else if (hz > 2800 && hz <= 12000) bins[i] = bands.highByte;
  }
  return bins;
}

describe('M43 — Particle Modes Music Rhythm & Beat Reactivity', () => {
  it('accurately isolates 60Hz kick, 1kHz vocal, and 6kHz hi-hat on BOTH Desktop (2048 FFT) and Android (512 FFT)', () => {
    for (const fftSize of [2048, 512]) {
      const sr = 48000;

      const kickBins = makeToneFftBins(fftSize, sr, 65, 240);
      const kick = computeFrequencyMappedBands(kickBins, sr, fftSize);
      expect(kick.subBass, `fftSize=${fftSize} kick subBass`).toBeGreaterThan(0.5);
      expect(kick.bass, `fftSize=${fftSize} kick bass`).toBeGreaterThan(0.42);
      expect(kick.mid, `fftSize=${fftSize} kick mid`).toBe(0);
      expect(kick.treble, `fftSize=${fftSize} kick treble`).toBe(0);

      const vocalBins = makeToneFftBins(fftSize, sr, 1000, 230);
      const vocal = computeFrequencyMappedBands(vocalBins, sr, fftSize);
      expect(vocal.subBass, `fftSize=${fftSize} vocal must not leak into subBass`).toBe(0);
      expect(vocal.bass, `fftSize=${fftSize} vocal must not leak into bass`).toBe(0);
      expect(vocal.mid, `fftSize=${fftSize} vocal mid`).toBeGreaterThan(0.22);
      expect(vocal.treble, `fftSize=${fftSize} vocal treble`).toBe(0);

      const hihatBins = makeToneFftBins(fftSize, sr, 6000, 230);
      const hihat = computeFrequencyMappedBands(hihatBins, sr, fftSize);
      expect(hihat.bass, `fftSize=${fftSize} hihat bass`).toBe(0);
      expect(hihat.treble, `fftSize=${fftSize} hihat treble`).toBeGreaterThan(0.28);
    }
  });

  it('breaks flat DC bass plateau on loud EDM tracks and maintains >2.5x peak-to-valley rhythm contrast', () => {
    const filter = new AudioEnvelopeFilter({
      attackTauSec: 0.014,
      decayTauSec: 0.165,
      impulseDecayTauSec: 0.135,
      transientCooldownSec: 0.12,
    });

    const dt = 1 / 60;
    const beatPeriodSec = 60 / 128; // 128 BPM (~0.46875s per beat)
    let peakBeatImpulse = 0;
    let peakBassFlux = 0;
    let valleyBassFlux = 1;

    // Run 4 full beats with a high DC bass floor (148/255 ≈ 0.58) and crisp kick hits (218/255 ≈ 0.85)
    for (let f = 0; f < 160; f++) {
      const t = f * dt;
      const inBeat = t % beatPeriodSec;
      const isKick = inBeat < 0.055;
      const bins = makeBandFloorFftBins(2048, 48000, {
        lowByte: isKick ? 218 : 148,
        midByte: 118,
        highByte: Math.abs(inBeat - beatPeriodSec * 0.5) < 0.03 ? 195 : 86,
      });
      const out = filter.update({
        timeSec: t,
        dtSec: dt,
        bpm: 128,
        chorusEnergy: 0.6,
        fftBins: bins,
        sampleRate: 48000,
        fftSize: 2048,
      });
      if (f >= 45) {
        if (isKick) {
          peakBeatImpulse = Math.max(peakBeatImpulse, out.beatImpulse);
          peakBassFlux = Math.max(peakBassFlux, out.bassFlux ?? 0);
        } else if (inBeat > beatPeriodSec * 0.68 && inBeat < beatPeriodSec * 0.92) {
          valleyBassFlux = Math.min(valleyBassFlux, out.bassFlux ?? 1);
        }
      }
    }

    expect(peakBeatImpulse).toBeGreaterThan(0.58);
    expect(peakBassFlux).toBeGreaterThan(0.65);
    expect(valleyBassFlux).toBeLessThan(0.28);
    expect(peakBassFlux / Math.max(0.01, valleyBassFlux)).toBeGreaterThan(2.5);
  });

  it('triggers clear beat impulses on quieter acoustic/pop songs AND handles Hi-Fi silent-FFT beatClock fallback cleanly', () => {
    const filter = new AudioEnvelopeFilter();
    const dt = 1 / 60;

    // 1. Quiet acoustic track: low floor 42/255 (~0.16) -> strum kick 88/255 (~0.35)
    let quietPeakBeat = 0;
    for (let f = 0; f < 75; f++) {
      const t = f * dt;
      const isStrum = f >= 30 && f <= 33;
      const bins = makeBandFloorFftBins(512, 48000, {
        lowByte: isStrum ? 88 : 42,
        midByte: 55,
        highByte: 40,
      });
      const out = filter.update({
        timeSec: t,
        dtSec: dt,
        bpm: 96,
        fftBins: bins,
        sampleRate: 48000,
        fftSize: 512,
      });
      if (isStrum) quietPeakBeat = Math.max(quietPeakBeat, out.beatImpulse);
    }
    expect(quietPeakBeat).toBeGreaterThan(0.45);

    // 2. Brief 120ms dramatic silence gap stays quiet (does not fabricate fake synthetic hits immediately)
    const zeroBins = new Uint8Array(256);
    let briefSilenceBeat = 0;
    for (let f = 75; f < 82; f++) {
      const out = filter.update({
        timeSec: f * dt,
        dtSec: dt,
        bpm: 96,
        fftBins: zeroBins,
        sampleRate: 48000,
        fftSize: 512,
      });
      briefSilenceBeat = out.beatImpulse;
    }
    expect(briefSilenceBeat).toBeLessThan(0.45);

    // 3. Sustained >0.5s zero FFT (e.g. Windows Hi-Fi MPV mode) falls back smoothly to active beatClock
    let hifiFallbackBeat = 0;
    for (let f = 82; f < 130; f++) {
      const out = filter.update({
        timeSec: f * dt,
        dtSec: dt,
        bpm: 120,
        fftBins: zeroBins,
        sampleRate: 48000,
        fftSize: 512,
        beatClock: { beatPulse: 0.92, downbeatPulse: 0.88, drumPulse: 0.7, active: true },
      });
      hifiFallbackBeat = Math.max(hifiFallbackBeat, out.beatImpulse);
    }
    expect(hifiFallbackBeat).toBeGreaterThan(0.8);
  });

  it('wires pre-volume analyser, GPU shader beat uniforms, and live rhythm across all particle stage modes', () => {
    const engineSrc = readRepo('apps/renderer/src/audio/AudioCraftEngine.ts');
    expect(engineSrc).toContain('analyser.smoothingTimeConstant = 0.45;');
    expect(engineSrc).toContain('limiter.connect(analyser);');
    expect(engineSrc).toContain('analyser.connect(masterGain);');
    expect(engineSrc).toContain('masterGain.connect(ctx.destination);');
    expect(engineSrc).toContain('computeFrequencyMappedBands(this.freqBins');

    const shadersSrc = readRepo('apps/renderer/src/stage/spatial/shaders.ts');
    expect(shadersSrc).toContain('uniform float uBeat;');
    expect(shadersSrc).toContain('uniform float uBassDrive;');
    expect(shadersSrc).toContain('uniform float uFlux;');
    // Anti-vertigo & zero phase-whiplash guard: NEVER multiply uTime by varying audio uniform!
    expect(shadersSrc).not.toContain('uTime * twinkleSpeed');
    // uBeat must be present in PARTICLE_VERT, BLACKHOLE_CORE_FRAG, BLACKHOLE_DISK_FRAG, COVER_SILK_MESH_VERT, COVER_RELIEF_VERT, SOLAR_STAR_FRAG, LYRIC_DISSOLVE_VERT
    expect((shadersSrc.match(/uniform float uBeat;/g) || []).length).toBeGreaterThanOrEqual(7);

    const spuSrc = readRepo('apps/renderer/src/stage/SpatialParticleUniverse.tsx');
    expect(spuSrc).toContain('const rhythmFilter = new AudioEnvelopeFilter(');
    expect(spuSrc).toContain('sharedUniforms.uBeat.value = smoothBeat;');
    expect(spuSrc).toContain('sharedUniforms.uBassDrive.value = smoothBassDrive;');
    expect(spuSrc).toContain('sharedUniforms.uFlux.value = smoothFlux;');
    expect(spuSrc).toContain('lastAutoBeatShockSec');
    // Anti-vertigo guard: keep 3D world Z-depth & distant starfield horizon rock-steady (no zoom pumping!)
    expect(spuSrc).toContain('particleGroup.position.z = state.pCurZ;');
    expect(spuSrc).toContain('bgPoints.scale.setScalar(1);');

    const cinemaShared = readRepo('apps/renderer/src/stage/modes/cinema/cinemaStageShared.ts');
    expect(cinemaShared).toContain('fftBins: surface === \'video_export\' ? null : (metrics?.bins ?? null)');
    expect(cinemaShared).toContain('beatClock');
    expect(cinemaShared).toContain('resolvedBpm');

    const starfield = readRepo('apps/renderer/src/stage/backgrounds/StarfieldVoidBg.tsx');
    expect(starfield).toContain('new AudioEnvelopeFilter(');
    expect(starfield).toContain('rtMetrics?.bins');

    const tunnel = readRepo('apps/renderer/src/stage/modes/cinema/PointcloudTunnelMode.tsx');
    expect(tunnel).toContain('beatTravelAccum');
    expect(tunnel).toContain('solidBeatScale');

    const stardust = readRepo('apps/renderer/src/stage/modes/cinema/StardustForgeGlyphMode.tsx');
    expect(stardust).toContain('beatBloom');
    expect(stardust).toContain('groovePhase');
    expect(stardust).not.toContain('timeSec * (2.2 + audio.bass');
    expect(stardust).not.toContain('timeSec * (0.72 + beatPulse');

    const hanabi = readRepo('apps/renderer/src/stage/modes/cinema/HanabiPopPvMode.tsx');
    expect(hanabi).toContain('burstScale');
    expect(hanabi).toContain('beatPulse');
    expect(hanabi).not.toContain('timeSec * (0.42 + audio.bass');
  });
});
