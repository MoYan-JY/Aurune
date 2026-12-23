// SPDX-License-Identifier: GPL-3.0-only

import type { StemEnergySnapshot } from '@meloharbor/shared';

/** Smoothed per-frame audio feature vector consumed by Aurune backgrounds & kinetic lyric engines. */
export interface StageAudioFrame {
  timeSec: number;
  dtSec: number;
  /** 20–90Hz sub-bass energy [0..1] */
  subBass: number;
  /** 90–250Hz bass / kick body [0..1] */
  bass: number;
  /** 250–2kHz midrange flow [0..1] */
  mid: number;
  /** 800–3.5kHz vocal presence [0..1] */
  vocal: number;
  /** 4k–16kHz air / sparkle [0..1] */
  high: number;
  /** Kick / beat transient impulse [0..1], peaks at onset then decays exponentially. */
  beatImpulse: number;
  /** Snare / clap transient impulse [0..1], peaks at onset then decays exponentially. */
  snareImpulse: number;
  /** DC-removed adaptive low-end rhythmic swell [0..1] (0 at steady plateau, 1 at kick/bassline peaks). */
  bassFlux?: number;
  /** Adaptive full-band rhythmic drive [0..1] (high peak-to-valley contrast across quiet & loud tracks). */
  energyFlux?: number;
  bpm: number;
  /** Beat-locked phase in [0, 1). */
  beatPhase: number;
  /** Chorus energy weight [0..1]. */
  chorusEnergy: number;
  /** Optional stereo time-domain waveforms for oscilloscope / Lissajous visualizers. */
  waveLeft?: Float32Array;
  waveRight?: Float32Array;
}

export interface AudioEnvelopeSampleInput {
  timeSec: number;
  dtSec: number;
  bpm?: number;
  chorusEnergy?: number;
  /** Optional live stem energies from `sampleStemEnergies()`. */
  stems?: StemEnergySnapshot | null;
  /** Optional raw FFT magnitude bins (0..255) from `AudioCraftEngine.sampleRealtimeMetrics()`. */
  fftBins?: Uint8Array | null;
  /** Optional WebAudio sampleRate (defaults to 48000) for accurate frequency-mapped FFT bins. */
  sampleRate?: number;
  /** Optional AnalyserNode fftSize (defaults to fftBins.length * 2) for Android 512 vs Desktop 2048 parity. */
  fftSize?: number;
  /** Optional pre-analyzed TrackBeatGrid pulse sample from `beatClockPublisher.sample()`. */
  beatClock?: {
    beatPulse: number;
    downbeatPulse: number;
    drumPulse: number;
    active: boolean;
  } | null;
  /** Optional live stereo time-domain waveforms. */
  waveLeft?: Float32Array;
  waveRight?: Float32Array;
  /** Force deterministic BPM synthesis (e.g. offline video export or silent preview). */
  deterministicSynthetic?: boolean;
  /** When true, populates `waveLeft` / `waveRight` (synthesized if live waveform absent). */
  includeWaveform?: boolean;
  waveformSize?: number;
}

export interface AudioEnvelopeFilterConfig {
  /** Fast-attack time constant in seconds (default 0.016s). */
  attackTauSec?: number;
  /** Slow-decay time constant in seconds (default 0.19s). */
  decayTauSec?: number;
  /** Impulse decay time constant in seconds (default 0.09s -> ~140-260ms decay window). */
  impulseDecayTauSec?: number;
  /** Minimum refractory window between consecutive transient triggers (default 0.11s). */
  transientCooldownSec?: number;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampRange(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function asymmetricSmooth(current: number, target: number, dt: number, attackTau: number, decayTau: number): number {
  const tau = target >= current ? Math.max(0.002, attackTau) : Math.max(0.01, decayTau);
  const alpha = 1 - Math.exp(-dt / tau);
  return clamp01(current + (target - current) * alpha);
}

/**
 * Deterministic BPM-locked synthetic band energy & transient generator for offline export
 * or environments where WebAudio live FFT is inactive / silent.
 */
export function synthesizeDeterministicAudioBands(
  timeSec: number,
  bpm = 112,
  chorusEnergy = 0.25
): {
  subBass: number;
  bass: number;
  mid: number;
  vocal: number;
  high: number;
  beatPhase: number;
  kickPulse: number;
  snarePulse: number;
} {
  const safeBpm = clampRange(bpm, 55, 200);
  const safeChorus = clamp01(chorusEnergy);
  const beatPeriod = 60 / safeBpm;
  const beatExact = Math.max(0, timeSec) / beatPeriod;
  const beatPhase = beatExact - Math.floor(beatExact);
  const barPhase = (beatExact * 0.25) - Math.floor(beatExact * 0.25);

  // Kick on every beat (stronger on downbeats 1 & 3)
  const downbeatBoost = barPhase < 0.25 || (barPhase >= 0.5 && barPhase < 0.75) ? 1.0 : 0.78;
  const kickPulse = Math.pow(Math.max(0, 1 - beatPhase * 2.8), 2.2) * downbeatBoost;

  // Snare on backbeats (beats 2 & 4)
  const snarePhaseA = Math.abs(barPhase - 0.25);
  const snarePhaseB = Math.abs(barPhase - 0.75);
  const snareDist = Math.min(snarePhaseA, snarePhaseB) * 4;
  const snarePulse = barPhase >= 0.24 ? Math.pow(Math.max(0, 1 - snareDist * 3.2), 2.4) : 0;

  const subBass = clamp01(0.18 + kickPulse * 0.68 + safeChorus * 0.14);
  const bass = clamp01(0.22 + kickPulse * 0.54 + 0.1 * Math.sin(timeSec * 2.1) + safeChorus * 0.16);
  const mid = clamp01(0.28 + 0.18 * (0.5 + 0.5 * Math.sin(timeSec * 1.45 + 0.7)) + safeChorus * 0.26);
  const vocal = clamp01(
    0.32 +
      0.24 * (0.5 + 0.5 * Math.sin(timeSec * 2.7 + Math.sin(timeSec * 0.8))) +
      safeChorus * 0.24
  );
  const high = clamp01(0.16 + snarePulse * 0.55 + 0.14 * (0.5 + 0.5 * Math.cos(timeSec * 5.2)) + safeChorus * 0.18);

  return { subBass, bass, mid, vocal, high, beatPhase, kickPulse, snarePulse };
}

function extractBandsFromFft(
  bins: Uint8Array,
  sampleRate = 48000,
  fftSize?: number
): {
  subBass: number;
  bass: number;
  mid: number;
  vocal: number;
  high: number;
} {
  const len = bins.length;
  const safeSr = Number.isFinite(sampleRate) && sampleRate >= 8000 ? sampleRate : 48000;
  const safeFft = Number.isFinite(fftSize) && (fftSize ?? 0) >= 64 ? (fftSize as number) : len * 2;
  const binHz = safeSr / safeFft;

  const sampleHzBand = (loHz: number, hiHz: number, peakBlend = 0.35): number => {
    const s = Math.max(1, Math.min(len - 1, Math.round(loHz / binHz)));
    const e = Math.max(s + 1, Math.min(len, Math.round(hiHz / binHz) + 1));
    let sum = 0;
    let peak = 0;
    for (let i = s; i < e; i++) {
      const v = bins[i] / 255;
      sum += v;
      if (v > peak) peak = v;
    }
    const mean = sum / Math.max(1, e - s);
    return clamp01(mean * (1 - peakBlend) + peak * peakBlend);
  };

  // True frequency-mapped bands — accurate across BOTH Desktop (2048 FFT) and Android (512 FFT)
  return {
    subBass: clamp01(sampleHzBand(28, 95, 0.48) * 1.12),
    bass: clamp01(sampleHzBand(40, 185, 0.42) * 1.15),
    mid: clamp01(sampleHzBand(260, 2100, 0.25) * 1.16),
    vocal: clamp01(sampleHzBand(750, 3400, 0.28) * 1.22),
    high: clamp01(sampleHzBand(3200, 12000, 0.34) * 1.35),
  };
}

function extractBandsFromStems(stems: StemEnergySnapshot): {
  subBass: number;
  bass: number;
  mid: number;
  vocal: number;
  high: number;
} {
  const v = clamp01(stems.vocals);
  const d = clamp01(stems.drums);
  const b = clamp01(stems.bass);
  const o = clamp01(stems.other);
  return {
    subBass: clamp01(b * 0.82 + d * 0.28),
    bass: clamp01(b * 0.68 + d * 0.42),
    mid: clamp01(v * 0.48 + o * 0.56),
    vocal: clamp01(v * 0.92 + o * 0.12),
    high: clamp01(d * 0.46 + o * 0.62),
  };
}

/**
 * Five-band Fast-Attack / Slow-Decay audio envelope filter & transient impulse detector.
 * Interfaces cleanly with Aurune's `sampleStemEnergies()` / `AudioCraftEngine` and falls back
 * seamlessly to a deterministic BPM-locked envelope during offline export or silent previews.
 */
export class AudioEnvelopeFilter {
  private readonly attackTau: number;
  private readonly decayTau: number;
  private readonly impulseDecayTau: number;
  private readonly cooldownSec: number;

  private subBass = 0;
  private bass = 0;
  private mid = 0;
  private vocal = 0;
  private high = 0;
  private chorus = 0;

  private beatImpulse = 0;
  private snareImpulse = 0;
  private bassFlux = 0;
  private energyFlux = 0;
  private lowBaseline = 0.2;
  private lowFloor = 0.14;
  private lowFluxPeak = 0.16;
  private snareBaseline = 0.18;
  private energyBaseline = 0.22;
  private energyFluxPeak = 0.16;
  private lastBeatTriggerSec = -10;
  private lastSnareTriggerSec = -10;
  private lastBeatIndex = -1;
  private filteredLow = 0;
  private prevLowEnergy = 0;
  private silentDurationSec = 0;
  private hasSeenLiveSignal = false;

  private synthWaveL: Float32Array | null = null;
  private synthWaveR: Float32Array | null = null;

  constructor(config: AudioEnvelopeFilterConfig = {}) {
    this.attackTau = config.attackTauSec ?? 0.016;
    this.decayTau = config.decayTauSec ?? 0.19;
    this.impulseDecayTau = config.impulseDecayTauSec ?? 0.115;
    this.cooldownSec = config.transientCooldownSec ?? 0.11;
  }

  public reset(): void {
    this.subBass = 0;
    this.bass = 0;
    this.mid = 0;
    this.vocal = 0;
    this.high = 0;
    this.chorus = 0;
    this.beatImpulse = 0;
    this.snareImpulse = 0;
    this.bassFlux = 0;
    this.energyFlux = 0;
    this.lowBaseline = 0.2;
    this.lowFloor = 0.14;
    this.lowFluxPeak = 0.16;
    this.snareBaseline = 0.18;
    this.energyBaseline = 0.22;
    this.energyFluxPeak = 0.16;
    this.lastBeatTriggerSec = -10;
    this.lastSnareTriggerSec = -10;
    this.lastBeatIndex = -1;
    this.filteredLow = 0;
    this.prevLowEnergy = 0;
    this.silentDurationSec = 0;
    this.hasSeenLiveSignal = false;
  }

  public update(input: AudioEnvelopeSampleInput): StageAudioFrame {
    const timeSec = Number.isFinite(input.timeSec) ? Math.max(0, input.timeSec) : 0;
    const dt = clampRange(input.dtSec, 0.001, 0.1);
    const bpm = clampRange(input.bpm ?? 112, 55, 200);
    const targetChorus = clamp01(input.chorusEnergy ?? 0.25);

    const synth = synthesizeDeterministicAudioBands(timeSec, bpm, targetChorus);

    // Determine whether we have non-zero live audio signal
    let rawBands = {
      subBass: synth.subBass,
      bass: synth.bass,
      mid: synth.mid,
      vocal: synth.vocal,
      high: synth.high,
    };
    let usingSynthetic = Boolean(input.deterministicSynthetic);

    if (!usingSynthetic) {
      let liveDetected = false;
      if (input.fftBins && input.fftBins.length >= 64) {
        const fftBands = extractBandsFromFft(input.fftBins, input.sampleRate, input.fftSize);
        const sum = fftBands.subBass + fftBands.bass + fftBands.mid + fftBands.vocal + fftBands.high;
        if (sum > 0.025) {
          rawBands = fftBands;
          liveDetected = true;
        }
      }
      if (!liveDetected && input.stems) {
        const stemSum =
          (input.stems.vocals || 0) +
          (input.stems.drums || 0) +
          (input.stems.bass || 0) +
          (input.stems.other || 0);
        if (stemSum > 0.025) {
          rawBands = extractBandsFromStems(input.stems);
          liveDetected = true;
        }
      }
      if (liveDetected) {
        this.hasSeenLiveSignal = true;
        this.silentDurationSec = 0;
      } else {
        this.silentDurationSec += dt;
        // Brief dramatic silence (<0.42s) inside a live song stays quiet rather than faking metronome hits;
        // sustained zero FFT (e.g. Windows Hi-Fi MPV or silent preview) seamlessly falls back to BPM-locked pulse.
        if (this.hasSeenLiveSignal && this.silentDurationSec < 0.42) {
          rawBands = { subBass: 0, bass: 0, mid: 0, vocal: 0, high: 0 };
        } else {
          usingSynthetic = true;
        }
      }
    }

    if (input.deterministicSynthetic) {
      // Pure stateless function of (timeSec, bpm, chorusEnergy) so random-access seeks in video_export
      // are 100% deterministic with zero IIR state leakage from previously rendered frames.
      this.subBass = synth.subBass;
      this.bass = synth.bass;
      this.mid = synth.mid;
      this.vocal = synth.vocal;
      this.high = synth.high;
      this.chorus = targetChorus;
      this.beatImpulse =
        synth.beatPhase < 0.04 ? clamp01(0.75 + targetChorus * 0.25) : clamp01(synth.kickPulse * 0.85);
      this.snareImpulse = clamp01(synth.snarePulse * 0.88);
      this.bassFlux = clamp01(synth.kickPulse * 0.92 + targetChorus * 0.14);
      this.energyFlux = clamp01(synth.kickPulse * 0.65 + synth.snarePulse * 0.35 + targetChorus * 0.18);
      this.lastBeatIndex = Math.floor((timeSec * bpm) / 60);
    } else {
      // Fast-Attack / Slow-Decay asymmetric smoothing
      this.subBass = asymmetricSmooth(this.subBass, rawBands.subBass, dt, this.attackTau, this.decayTau);
      this.bass = asymmetricSmooth(this.bass, rawBands.bass, dt, this.attackTau, this.decayTau);
      this.mid = asymmetricSmooth(this.mid, rawBands.mid, dt, this.attackTau * 1.2, this.decayTau * 1.15);
      this.vocal = asymmetricSmooth(this.vocal, rawBands.vocal, dt, this.attackTau * 1.1, this.decayTau);
      this.high = asymmetricSmooth(this.high, rawBands.high, dt, this.attackTau * 0.9, this.decayTau * 0.85);
      this.chorus = asymmetricSmooth(this.chorus, targetChorus, dt, 0.22, 0.45);

      // Exponential decay for transient impulses
      const impulseDecay = Math.exp(-dt / this.impulseDecayTau);
      this.beatImpulse *= impulseDecay;
      this.snareImpulse *= impulseDecay;

      const beatIndex = Math.floor((timeSec * bpm) / 60);
      const beatWrapped = this.lastBeatIndex >= 0 && beatIndex !== this.lastBeatIndex;
      this.lastBeatIndex = beatIndex;

      if (usingSynthetic) {
        // Prefer analyzed TrackBeatGrid if active (e.g. Hi-Fi MPV with analyzed beat grid!), else BPM synthesis
        if (input.beatClock?.active) {
          const gridBeat = clamp01(
            Math.max(input.beatClock.beatPulse, input.beatClock.downbeatPulse * 1.08, input.beatClock.drumPulse * 0.92)
          );
          this.beatImpulse = Math.max(this.beatImpulse, gridBeat);
          this.snareImpulse = Math.max(this.snareImpulse, clamp01(input.beatClock.drumPulse * 0.85));
          this.bassFlux = asymmetricSmooth(this.bassFlux, gridBeat, dt, 0.018, 0.14);
          this.energyFlux = asymmetricSmooth(this.energyFlux, clamp01(gridBeat * 0.82 + targetChorus * 0.2), dt, 0.025, 0.18);
        } else {
          if (beatWrapped || synth.beatPhase < 0.04) {
            this.beatImpulse = Math.max(this.beatImpulse, clamp01(0.75 + targetChorus * 0.25));
          } else {
            this.beatImpulse = Math.max(this.beatImpulse, synth.kickPulse * 0.85);
          }
          this.snareImpulse = Math.max(this.snareImpulse, synth.snarePulse * 0.88);
          this.bassFlux = asymmetricSmooth(this.bassFlux, clamp01(synth.kickPulse * 0.92), dt, 0.018, 0.14);
          this.energyFlux = asymmetricSmooth(
            this.energyFlux,
            clamp01(synth.kickPulse * 0.68 + synth.snarePulse * 0.34),
            dt,
            0.024,
            0.17
          );
        }
      } else {
        // Adaptive spectral-flux transient & DC-removed dynamic contrast detector:
        // Works equally well on quiet acoustic ballads AND loud brickwall-mastered EDM,
        // while pre-filtering coarse mobile FFTs (<=1024-pt) to eliminate 15-30Hz sub-bass window beating!
        const rawLowEnergy = rawBands.subBass * 0.62 + rawBands.bass * 0.38;
        const effectiveFft = input.fftBins
          ? Number.isFinite(input.fftSize) && (input.fftSize ?? 0) >= 64
            ? (input.fftSize as number)
            : input.fftBins.length * 2
          : 2048;
        const isCoarseFft = effectiveFft <= 1024;
        const lowPreTau = isCoarseFft ? 0.024 : 0.01;
        const lowPreAlpha = 1 - Math.exp(-dt / lowPreTau);
        this.filteredLow =
          this.prevLowEnergy === 0 && this.filteredLow === 0
            ? rawLowEnergy
            : this.filteredLow + (rawLowEnergy - this.filteredLow) * lowPreAlpha;
        const lowEnergy = this.filteredLow;
        const snareEnergy = rawBands.high * 0.58 + rawBands.mid * 0.42;
        const totalEnergy =
          rawBands.subBass * 0.30 + rawBands.bass * 0.28 + rawBands.mid * 0.24 + rawBands.high * 0.18;

        const baseAlpha = 1 - Math.exp(-dt / 0.34);
        const floorAlpha = lowEnergy < this.lowFloor ? 1 - Math.exp(-dt / 0.12) : 1 - Math.exp(-dt / 1.15);
        const lowFlux = Math.max(0, lowEnergy - this.lowBaseline);
        const lowDeriv = Math.max(0, lowEnergy - this.prevLowEnergy);
        const lowRelFlux = lowFlux / Math.max(0.11, this.lowBaseline);
        const snareFlux = Math.max(0, snareEnergy - this.snareBaseline);
        const snareRelFlux = snareFlux / Math.max(0.10, this.snareBaseline);
        const rawEnergyDelta = Math.max(0, totalEnergy - this.energyBaseline * 0.88);

        this.lowBaseline += (lowEnergy - this.lowBaseline) * baseAlpha;
        this.lowFloor += (lowEnergy - this.lowFloor) * floorAlpha;
        this.snareBaseline += (snareEnergy - this.snareBaseline) * baseAlpha;
        this.energyBaseline += (totalEnergy - this.energyBaseline) * (1 - Math.exp(-dt / 0.45));
        this.prevLowEnergy = lowEnergy;

        // Auto-gain peak normalization (slow decay ~2.2s) removes DC plateau so beat valleys dip cleanly and peaks soar!
        const rawBassExcess = Math.max(0, lowEnergy - this.lowFloor * 0.985);
        this.lowFluxPeak = Math.max(0.09, Math.max(rawBassExcess, this.lowFluxPeak * Math.exp(-dt / 2.2)));
        const derivWeight = isCoarseFft ? 0.45 : 0.95;
        const normBassFlux = clamp01((rawBassExcess / this.lowFluxPeak) * 0.98 + lowDeriv * derivWeight);

        this.energyFluxPeak = Math.max(0.08, Math.max(rawEnergyDelta, this.energyFluxPeak * Math.exp(-dt / 2.2)));
        const normEnergyFlux = clamp01(rawEnergyDelta / this.energyFluxPeak);

        this.bassFlux = asymmetricSmooth(
          this.bassFlux,
          normBassFlux,
          dt,
          isCoarseFft ? 0.032 : 0.016,
          isCoarseFft ? 0.145 : 0.115
        );
        this.energyFlux = asymmetricSmooth(
          this.energyFlux,
          normEnergyFlux,
          dt,
          isCoarseFft ? 0.036 : 0.02,
          isCoarseFft ? 0.175 : 0.145
        );

        // Adaptive kick trigger: fires on crisp absolute flux OR relative surge above DC plateau
        const kickTriggered =
          lowEnergy > 0.11 &&
          (lowFlux > 0.055 || (lowRelFlux > 0.18 && lowFlux > 0.032) || (lowDeriv > 0.065 && lowFlux > 0.024));
        if (kickTriggered && timeSec - this.lastBeatTriggerSec >= this.cooldownSec) {
          const punch = clamp01(0.48 + lowFlux * 2.4 + lowRelFlux * 0.52 + lowDeriv * (isCoarseFft ? 0.75 : 1.15));
          this.beatImpulse = Math.max(this.beatImpulse, punch);
          this.lastBeatTriggerSec = timeSec;
        } else if (normBassFlux > 0.45) {
          // Continuous proportional micro-pulse so basslines & acoustic strums breathe smoothly between hard kicks
          this.beatImpulse = Math.max(this.beatImpulse, clamp01(normBassFlux * (isCoarseFft ? 0.34 : 0.44)));
        }

        const snareTriggered =
          snareEnergy > 0.10 &&
          (snareFlux > 0.055 || (snareRelFlux > 0.22 && snareFlux > 0.03));
        if (snareTriggered && timeSec - this.lastSnareTriggerSec >= this.cooldownSec) {
          const snap = clamp01(0.45 + snareFlux * 2.5 + snareRelFlux * 0.45);
          this.snareImpulse = Math.max(this.snareImpulse, snap);
          this.lastSnareTriggerSec = timeSec;
        }

        // Fuse optional pre-analyzed TrackBeatGrid pulses when available (adds rock-solid downbeat lock!)
        if (input.beatClock?.active) {
          this.beatImpulse = Math.max(
            this.beatImpulse,
            clamp01(input.beatClock.beatPulse * 0.72 + input.beatClock.downbeatPulse * 0.28)
          );
          this.snareImpulse = Math.max(this.snareImpulse, clamp01(input.beatClock.drumPulse * 0.65));
        }
      }
    }

    let waveLeft = input.waveLeft;
    let waveRight = input.waveRight;
    if (input.includeWaveform && (!waveLeft || !waveRight)) {
      const size = Math.max(32, Math.min(1024, input.waveformSize ?? 256));
      if (!this.synthWaveL || this.synthWaveL.length !== size) {
        this.synthWaveL = new Float32Array(size);
        this.synthWaveR = new Float32Array(size);
      }
      const ampL = 0.25 + this.vocal * 0.45 + this.beatImpulse * 0.25;
      const ampR = 0.25 + this.mid * 0.45 + this.snareImpulse * 0.25;
      for (let i = 0; i < size; i++) {
        const u = (i / size) * Math.PI * 2;
        this.synthWaveL[i] =
          Math.sin(u * 2 + timeSec * 4.2) * ampL +
          Math.sin(u * 5 - timeSec * 7.1) * this.high * 0.22;
        this.synthWaveR![i] =
          Math.cos(u * 3 + timeSec * 3.6 + 0.5) * ampR +
          Math.sin(u * 4 + timeSec * 6.4) * this.bass * 0.24;
      }
      waveLeft = this.synthWaveL;
      waveRight = this.synthWaveR!;
    }

    return {
      timeSec,
      dtSec: dt,
      subBass: this.subBass,
      bass: this.bass,
      mid: this.mid,
      vocal: this.vocal,
      high: this.high,
      beatImpulse: clamp01(this.beatImpulse),
      snareImpulse: clamp01(this.snareImpulse),
      bassFlux: clamp01(this.bassFlux),
      energyFlux: clamp01(this.energyFlux),
      bpm,
      beatPhase: synth.beatPhase,
      chorusEnergy: this.chorus,
      ...(waveLeft ? { waveLeft } : {}),
      ...(waveRight ? { waveRight } : {}),
    };
  }
}
