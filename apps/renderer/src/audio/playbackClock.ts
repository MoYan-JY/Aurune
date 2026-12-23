// SPDX-License-Identifier: GPL-3.0-only

import type { BeatFxMode, TrackBeatGrid } from '@meloharbor/shared';

/**
 * T1.1 High-Frequency Playback Clock + T2.2 BeatClockPublisher (Decoupled from React & Zustand)
 *
 * Driven directly by AudioCraftEngine's rAF loop (or Hi-Fi MPV IPC clock) at native display
 * refresh rate, allowing all 19 WebGL/Canvas2D stage renderers to sample sub-millisecond
 * playback timestamps and real beat/downbeat/drum transient pulses with ZERO 60Hz React re-renders.
 */

export interface PlaybackClockSnapshot {
  positionSec: number;
  /** Acoustic ear-time position = max(0, positionSec - outputLatencySec) for frame-accurate lyrics */
  audiblePositionSec: number;
  durationSec: number;
  playing: boolean;
  playbackRate: number;
  outputLatencySec: number;
  updatedAtPerfMs: number;
}

export type PlaybackClockListener = (snapshot: PlaybackClockSnapshot) => void;

export interface PlaybackClockUpdateOptions {
  playbackRate?: number;
  outputLatencySec?: number;
  perfNowMs?: number;
}

export class PlaybackClock {
  private positionSec = 0;
  private rawPositionSec = 0;
  private rawUpdatedAtPerfMs = -1;
  private repeatedSinceLastFresh = 0;
  private lastFrameDtSec = 1 / 60;
  private pllFreqTrim = 0;
  private lastEmittedPosSec = 0;
  private lastEmittedAudiblePosSec = 0;
  private lastQueryPerfMs = -1;
  private lastAudibleQueryPerfMs = -1;
  private durationSec = 0;
  private playing = false;
  private playbackRate = 1.0;
  private outputLatencySec = 0;
  private updatedAtPerfMs = -1;
  private listeners = new Set<PlaybackClockListener>();

  public setOutputLatencySec(latencySec: number): void {
    this.outputLatencySec = Number.isFinite(latencySec) && latencySec > 0 ? Math.min(1.5, latencySec) : 0;
    if (!this.playing) {
      this.lastEmittedAudiblePosSec =
        this.outputLatencySec > 0 ? Math.max(0, this.positionSec - this.outputLatencySec) : this.positionSec;
      this.lastAudibleQueryPerfMs = this.updatedAtPerfMs;
    }
  }

  public getOutputLatencySec(): number {
    return this.outputLatencySec;
  }

  public getPlaybackRate(): number {
    return this.playbackRate;
  }

  public update(
    positionSec: number,
    durationSec: number,
    playing: boolean,
    forceSnap = false,
    options?: PlaybackClockUpdateOptions
  ): void {
    const safePos = Number.isFinite(positionSec) && positionSec >= 0 ? positionSec : 0;
    const safeDur = Number.isFinite(durationSec) && durationSec >= 0 ? durationSec : 0;
    const now =
      options?.perfNowMs !== undefined && Number.isFinite(options.perfNowMs)
        ? options.perfNowMs
        : typeof performance !== 'undefined'
          ? performance.now()
          : Date.now();

    const prevRate = this.playbackRate;
    if (options?.playbackRate !== undefined && Number.isFinite(options.playbackRate) && options.playbackRate > 0) {
      this.playbackRate = Math.max(0.25, Math.min(4.0, options.playbackRate));
    }
    const incomingLatencySec =
      options?.outputLatencySec !== undefined && Number.isFinite(options.outputLatencySec)
        ? Math.max(0, Math.min(1.5, options.outputLatencySec))
        : null;
    const rateChanged = Math.abs(this.playbackRate - prevRate) > 0.005;

    const dtFrameSec = this.updatedAtPerfMs >= 0 ? Math.max(0, (now - this.updatedAtPerfMs) / 1000) : 0;
    const projected =
      this.playing && this.updatedAtPerfMs >= 0
        ? this.positionSec + Math.min(0.28, dtFrameSec) * prevRate * (1 + this.pllFreqTrim)
        : safePos;
    const rawErr = safePos - projected;

    const isRepeatedQuantizedTick =
      playing &&
      this.playing &&
      !forceSnap &&
      this.updatedAtPerfMs >= 0 &&
      !rateChanged &&
      Math.abs(safeDur - this.durationSec) <= 0.25 &&
      Math.abs(safePos - this.rawPositionSec) < 0.0005;

    const willHardSnap =
      !playing ||
      forceSnap ||
      !this.playing ||
      this.updatedAtPerfMs < 0 ||
      rateChanged ||
      Math.abs(safeDur - this.durationSec) > 0.25 ||
      (!isRepeatedQuantizedTick && Math.abs(rawErr) > 0.55);

    if (incomingLatencySec !== null) {
      if (willHardSnap) {
        this.outputLatencySec = incomingLatencySec;
      } else {
        // Slew-limit ALL live outputLatency changes during continuous playback (including first 0 -> N ms
        // measurement or mid-song Bluetooth connect) at <= 12% of frame dt so audible lyrics NEVER freeze or jump backwards!
        const maxLatStep = Math.max(0.0005, Math.min(0.004, dtFrameSec * 0.12));
        const latDiff = incomingLatencySec - this.outputLatencySec;
        this.outputLatencySec += Math.max(-maxLatStep, Math.min(maxLatStep, latDiff));
      }
    }

    // Hard-Snap on pause, seek, track switch, rate change, duration change, or large fresh discontinuity (> 550ms)
    if (willHardSnap) {
      this.positionSec = safePos;
      this.rawPositionSec = safePos;
      this.rawUpdatedAtPerfMs = now;
      this.repeatedSinceLastFresh = 0;
      this.pllFreqTrim = 0;
      this.lastEmittedPosSec = safePos;
      this.lastEmittedAudiblePosSec = this.outputLatencySec > 0 ? Math.max(0, safePos - this.outputLatencySec) : safePos;
      this.lastQueryPerfMs = now;
      this.lastAudibleQueryPerfMs = now;
      this.durationSec = safeDur;
      this.playing = playing;
      this.updatedAtPerfMs = now;
    } else if (isRepeatedQuantizedTick) {
      // Quantized HTMLMediaElement.currentTime repeated on high-refresh 60Hz/120Hz/240Hz rAF
      // (Android Chromium WebView updates currentTime every ~200-250ms):
      // Coast smoothly on the 2nd-order PLL clock with strict monotonicity!
      this.durationSec = safeDur;
      this.repeatedSinceLastFresh += 1;
      if (now - this.rawUpdatedAtPerfMs > 650) {
        // Genuine audio buffer stall >650ms: re-anchor cleanly
        this.positionSec = safePos;
        this.rawUpdatedAtPerfMs = now;
        this.pllFreqTrim = 0;
        this.lastEmittedPosSec = safePos;
        this.lastEmittedAudiblePosSec = this.outputLatencySec > 0 ? Math.max(0, safePos - this.outputLatencySec) : safePos;
        this.lastQueryPerfMs = now;
        this.lastAudibleQueryPerfMs = now;
        this.updatedAtPerfMs = now;
      } else {
        const clamped = safeDur > 0 ? Math.min(safeDur, projected) : projected;
        const mono = Math.max(this.lastEmittedPosSec, clamped);
        this.positionSec = mono;
        this.lastEmittedPosSec = mono;
        this.lastQueryPerfMs = Math.max(this.lastQueryPerfMs, now);
        this.updatedAtPerfMs = now;
        if (dtFrameSec > 0.001 && dtFrameSec < 0.1) {
          this.lastFrameDtSec = this.lastFrameDtSec * 0.75 + dtFrameSec * 0.25;
        }
      }
    } else {
      // True-Sync v2.2 Monotonic 2nd-Order PLL:
      // Absorbs ±25ms Chromium IPC / staircase jitter with <1.8ms single-frame phase step,
      // compensates polling quantization phase lag, and guarantees strict monotonicity!
      const effectivePollDt = dtFrameSec > 0.001 ? dtFrameSec : this.lastFrameDtSec;
      const halfPollLagSec =
        this.repeatedSinceLastFresh > 0
          ? 0.25 * Math.min(0.012, Math.max(0.002, effectivePollDt)) * this.playbackRate
          : 0;
      const targetPos = safePos + halfPollLagSec;
      const err = targetPos - projected;

      // Critically-damped 2nd-order phase/frequency correction (single-frame step strictly < 1.8ms)
      const MAX_PHASE_STEP_SEC = 0.0016;
      const phaseStep = Math.max(-MAX_PHASE_STEP_SEC, Math.min(MAX_PHASE_STEP_SEC, err * 0.075));
      this.pllFreqTrim = Math.max(-0.015, Math.min(0.015, this.pllFreqTrim * 0.985 + err * 0.004));

      let nextPos = projected + phaseStep;
      if (safeDur > 0) nextPos = Math.min(safeDur, nextPos);
      nextPos = Math.max(this.lastEmittedPosSec, nextPos);

      this.positionSec = nextPos;
      this.lastEmittedPosSec = nextPos;
      this.lastQueryPerfMs = Math.max(this.lastQueryPerfMs, now);
      this.rawPositionSec = safePos;
      this.rawUpdatedAtPerfMs = now;
      this.repeatedSinceLastFresh = 0;
      this.durationSec = safeDur;
      this.updatedAtPerfMs = now;
      if (dtFrameSec > 0.001 && dtFrameSec < 0.1) {
        this.lastFrameDtSec = this.lastFrameDtSec * 0.75 + dtFrameSec * 0.25;
      }
    }

    if (this.listeners.size > 0) {
      const snap = this.getSnapshot(now);
      for (const listener of this.listeners) {
        try {
          listener(snap);
        } catch {
          // isolate subscriber faults
        }
      }
    }
  }

  /**
   * Raw media decoder timeline (for progress bar UI, A-B loops, and deterministic 0-latency video export).
   */
  public getRawMediaTimeSec(perfNowMs?: number): number {
    if (!this.playing || this.updatedAtPerfMs < 0) {
      return this.positionSec;
    }
    const now =
      perfNowMs !== undefined && Number.isFinite(perfNowMs)
        ? perfNowMs
        : typeof performance !== 'undefined'
          ? performance.now()
          : Date.now();
    const deltaSec = Math.max(0, Math.min(0.28, (now - this.updatedAtPerfMs) / 1000));
    const projected = this.positionSec + deltaSec * this.playbackRate * (1 + this.pllFreqTrim);
    const clamped = this.durationSec > 0 ? Math.min(this.durationSec, projected) : projected;
    if (now >= this.lastQueryPerfMs) {
      const mono = Math.max(this.lastEmittedPosSec, clamped);
      this.lastEmittedPosSec = mono;
      this.lastQueryPerfMs = now;
      return mono;
    }
    return clamped;
  }

  /**
   * Acoustic Ear-Time Clock: exact timestamp of the audio wave reaching the listener's ears
   * (`rawMediaTime - outputLatencySec`). Enforces strict forward monotonicity during continuous
   * playback so Android output-latency fluctuations NEVER twitch karaoke highlights backwards!
   */
  public getAudibleTimeSec(perfNowMs?: number): number {
    const now =
      perfNowMs !== undefined && Number.isFinite(perfNowMs)
        ? perfNowMs
        : typeof performance !== 'undefined'
          ? performance.now()
          : Date.now();
    const raw = this.getRawMediaTimeSec(now);
    const candidate = this.outputLatencySec > 0 ? Math.max(0, raw - this.outputLatencySec) : raw;
    if (!this.playing || this.updatedAtPerfMs < 0) {
      return candidate;
    }
    if (now >= this.lastAudibleQueryPerfMs) {
      const mono = Math.max(this.lastEmittedAudiblePosSec, candidate);
      this.lastEmittedAudiblePosSec = mono;
      this.lastAudibleQueryPerfMs = now;
      return mono;
    }
    return candidate;
  }

  /** Alias for raw media time (backwards-compatible with progress/seek callers). */
  public getTimeSec(perfNowMs?: number): number {
    return this.getRawMediaTimeSec(perfNowMs);
  }

  public getDurationSec(): number {
    return this.durationSec;
  }

  public isPlaying(): boolean {
    return this.playing;
  }

  public getSnapshot(perfNowMs?: number): PlaybackClockSnapshot {
    const now =
      perfNowMs !== undefined && Number.isFinite(perfNowMs)
        ? perfNowMs
        : typeof performance !== 'undefined'
          ? performance.now()
          : Date.now();
    const raw = this.getRawMediaTimeSec(now);
    const audible = this.getAudibleTimeSec(now);
    return {
      positionSec: raw,
      audiblePositionSec: audible,
      durationSec: this.durationSec,
      playing: this.playing,
      playbackRate: this.playbackRate,
      outputLatencySec: this.outputLatencySec,
      updatedAtPerfMs: Math.max(0, this.updatedAtPerfMs),
    };
  }

  public subscribe(listener: PlaybackClockListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public reset(): void {
    this.update(0, 0, false);
  }
}

export interface AcousticOutputLatencyInput {
  baseLatencySec?: number | null;
  outputLatencySec?: number | null;
  configuredLatencyHintSec?: number;
  dspChainLatencySec?: number;
  deviceUserTrimMs?: number;
  displayLeadSec?: number;
}

/**
 * Pure Acoustic Ear-Time Latency Estimator (True-Sync Engine v1.0):
 * Computes total hardware DAC + audio buffer + DSP group delay + per-device Bluetooth trim
 * minus display compositing lead (10ms) so visuals land on the exact millisecond sound hits the eardrum.
 */
export function computeAcousticOutputLatencySec(input: AcousticOutputLatencyInput): number {
  const baseLat =
    typeof input.baseLatencySec === 'number' && Number.isFinite(input.baseLatencySec) && input.baseLatencySec >= 0
      ? input.baseLatencySec
      : 0.012;
  const fallbackOut =
    typeof input.configuredLatencyHintSec === 'number' && Number.isFinite(input.configuredLatencyHintSec)
      ? Math.max(0, input.configuredLatencyHintSec)
      : 0.08;
  const outLat =
    typeof input.outputLatencySec === 'number' && Number.isFinite(input.outputLatencySec) && input.outputLatencySec > 0
      ? input.outputLatencySec
      : fallbackOut;
  const dspLat =
    typeof input.dspChainLatencySec === 'number' && Number.isFinite(input.dspChainLatencySec) && input.dspChainLatencySec >= 0
      ? input.dspChainLatencySec
      : 0;
  const trimSec =
    typeof input.deviceUserTrimMs === 'number' && Number.isFinite(input.deviceUserTrimMs)
      ? input.deviceUserTrimMs / 1000
      : 0;
  const leadSec =
    typeof input.displayLeadSec === 'number' && Number.isFinite(input.displayLeadSec)
      ? input.displayLeadSec
      : 0.01;
  return Math.max(0, Math.min(1.5, baseLat + outLat + dspLat + trimSec - leadSec));
}

export const playbackClock = new PlaybackClock();

export interface BeatPulseSample {
  beatPulse: number; // 0..1 crisp beat transient decay
  downbeatPulse: number; // 0..1 strong bar-1 accent
  drumPulse: number; // 0..1 percussive onset transient
  phase01: number; // 0..1 position inside current beat
  bpm: number;
  active: boolean;
}

function findLatestTimestampBefore(arr: readonly number[], t: number): { idx: number; elapsed: number } {
  if (arr.length === 0 || t < arr[0]) return { idx: -1, elapsed: Number.POSITIVE_INFINITY };
  let lo = 0;
  let hi = arr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (arr[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  return { idx: lo, elapsed: Math.max(0, t - arr[lo]) };
}

/**
 * T2.2 Real-Beat Visual Pulse Publisher (Zero React Re-renders):
 * Evaluates smooth exponential decay pulses (0..1) from the active track's `TrackBeatGrid`
 * against the high-frequency `PlaybackClock`, respecting the 3-state `BeatFxMode` switch.
 */
export class BeatClockPublisher {
  private grid: TrackBeatGrid | null = null;
  private mode: BeatFxMode = 'analyzed_only';
  private smoothBeat = 0;
  private smoothDownbeat = 0;

  public setBeatGrid(grid: TrackBeatGrid | null): void {
    this.grid = grid;
    if (!grid) {
      this.smoothBeat = 0;
      this.smoothDownbeat = 0;
    }
  }

  public getBeatGrid(): TrackBeatGrid | null {
    return this.grid;
  }

  public setMode(mode: BeatFxMode): void {
    this.mode = mode;
    if (mode === 'off') {
      this.smoothBeat = 0;
      this.smoothDownbeat = 0;
    }
  }

  public getMode(): BeatFxMode {
    return this.mode;
  }

  public sample(clock: PlaybackClock = playbackClock): BeatPulseSample {
    if (this.mode === 'off' || !this.grid || !clock.isPlaying()) {
      this.smoothBeat *= 0.84;
      this.smoothDownbeat *= 0.84;
      return {
        beatPulse: this.smoothBeat > 0.004 ? this.smoothBeat : 0,
        downbeatPulse: this.smoothDownbeat > 0.004 ? this.smoothDownbeat : 0,
        drumPulse: 0,
        phase01: 0,
        bpm: this.grid?.bpm ?? 0,
        active: false,
      };
    }

    const t = clock.getTimeSec();
    const { beats, downbeats, drumOnsets, bpm } = this.grid;

    const bHit = findLatestTimestampBefore(beats, t);
    const rawBeat = bHit.idx >= 0 ? Math.exp(-bHit.elapsed / 0.135) : 0;

    const dbHit = findLatestTimestampBefore(downbeats, t);
    const rawDownbeat = dbHit.idx >= 0 ? Math.exp(-dbHit.elapsed / 0.22) : 0;

    const drHit = drumOnsets?.length ? findLatestTimestampBefore(drumOnsets, t) : { idx: -1, elapsed: 99 };
    const rawDrum = drHit.idx >= 0 ? Math.exp(-drHit.elapsed / 0.095) : 0;

    let phase01 = 0;
    if (bHit.idx >= 0) {
      const period =
        bHit.idx + 1 < beats.length
          ? Math.max(0.2, beats[bHit.idx + 1] - beats[bHit.idx])
          : 60 / Math.max(60, bpm || 100);
      phase01 = Math.max(0, Math.min(1, bHit.elapsed / period));
    }

    // Fast attack, smooth exponential release (never jitters)
    this.smoothBeat = rawBeat > this.smoothBeat ? rawBeat : this.smoothBeat + (rawBeat - this.smoothBeat) * 0.28;
    this.smoothDownbeat =
      rawDownbeat > this.smoothDownbeat
        ? rawDownbeat
        : this.smoothDownbeat + (rawDownbeat - this.smoothDownbeat) * 0.22;

    return {
      beatPulse: Math.max(0, Math.min(1, this.smoothBeat)),
      downbeatPulse: Math.max(0, Math.min(1, this.smoothDownbeat)),
      drumPulse: Math.max(0, Math.min(1, rawDrum)),
      phase01,
      bpm: bpm || 100,
      active: true,
    };
  }
}

export const beatClockPublisher = new BeatClockPublisher();
