// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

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
  durationSec: number;
  playing: boolean;
  updatedAtPerfMs: number;
}

export type PlaybackClockListener = (snapshot: PlaybackClockSnapshot) => void;

export class PlaybackClock {
  private positionSec = 0;
  private rawPositionSec = 0;
  private durationSec = 0;
  private playing = false;
  private updatedAtPerfMs = 0;
  private listeners = new Set<PlaybackClockListener>();

  public update(positionSec: number, durationSec: number, playing: boolean, forceSnap = false): void {
    const safePos = Number.isFinite(positionSec) && positionSec >= 0 ? positionSec : 0;
    const safeDur = Number.isFinite(durationSec) && durationSec >= 0 ? durationSec : 0;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();

    if (!playing || forceSnap || !this.playing || this.updatedAtPerfMs <= 0 || Math.abs(safeDur - this.durationSec) > 0.25) {
      // Exact snap on pause, seek, play start, track switch, or deterministic export
      this.positionSec = safePos;
      this.rawPositionSec = safePos;
      this.durationSec = safeDur;
      this.playing = playing;
      this.updatedAtPerfMs = now;
    } else if (Math.abs(safePos - this.rawPositionSec) < 0.0005) {
      // Quantized HTMLMediaElement.currentTime repeated on a 144Hz/240Hz rAF tick:
      // Preserve updatedAtPerfMs so getTimeSec() extrapolates smoothly without frame stalling!
      this.durationSec = safeDur;
      if (now - this.updatedAtPerfMs > 340) {
        // Genuine audio buffer stall >340ms: re-anchor cleanly
        this.positionSec = safePos;
        this.updatedAtPerfMs = now;
      }
    } else {
      // Audio clock advanced to a fresh sample: softly phase-lock small drift, hard-snap on seek/loop
      const projected = this.getTimeSec();
      const drift = safePos - projected;
      if (Math.abs(drift) > 0.18) {
        this.positionSec = safePos;
      } else {
        this.positionSec = Math.max(0, projected + drift * 0.35);
      }
      this.rawPositionSec = safePos;
      this.durationSec = safeDur;
      this.updatedAtPerfMs = now;
    }

    if (this.listeners.size > 0) {
      const snap = this.getSnapshot();
      for (const listener of this.listeners) {
        try {
          listener(snap);
        } catch {
          // isolate subscriber faults
        }
      }
    }
  }

  public getTimeSec(): number {
    if (!this.playing || this.updatedAtPerfMs <= 0) {
      return this.positionSec;
    }
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const deltaSec = Math.max(0, Math.min(0.28, (now - this.updatedAtPerfMs) / 1000));
    const projected = this.positionSec + deltaSec;
    return this.durationSec > 0 ? Math.min(this.durationSec, projected) : projected;
  }

  public getDurationSec(): number {
    return this.durationSec;
  }

  public isPlaying(): boolean {
    return this.playing;
  }

  public getSnapshot(): PlaybackClockSnapshot {
    return {
      positionSec: this.getTimeSec(),
      durationSec: this.durationSec,
      playing: this.playing,
      updatedAtPerfMs: this.updatedAtPerfMs,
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
