/**
 * T1.1 High-Frequency Playback Clock (Decoupled from React & Zustand State)
 *
 * Driven directly by AudioCraftEngine's rAF loop at native display refresh rate,
 * allowing WebGL / Canvas2D stage renderers and discrete lyric index tracking
 * to sample sub-millisecond playback timestamps with ZERO 60Hz React re-renders.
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
  private durationSec = 0;
  private playing = false;
  private updatedAtPerfMs = 0;
  private listeners = new Set<PlaybackClockListener>();

  public update(positionSec: number, durationSec: number, playing: boolean): void {
    const safePos = Number.isFinite(positionSec) && positionSec >= 0 ? positionSec : 0;
    const safeDur = Number.isFinite(durationSec) && durationSec >= 0 ? durationSec : 0;
    this.positionSec = safePos;
    this.durationSec = safeDur;
    this.playing = playing;
    this.updatedAtPerfMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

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
    const deltaSec = Math.max(0, Math.min(0.06, (now - this.updatedAtPerfMs) / 1000));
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
