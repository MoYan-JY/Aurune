// SPDX-License-Identifier: GPL-3.0-only

import {
  computeBinauralStemPositions,
  type BinauralPresetId,
  type SpatialStemKey,
} from '@meloharbor/shared';

export interface BinauralSpatialConfig {
  enabled: boolean;
  preset: BinauralPresetId;
  stageCoupled: boolean;
  customPositions?: Partial<Record<SpatialStemKey, { x: number; z: number }>>;
}

/**
 * A1 BinauralSpatialEngine — Pure WebAudio HRTF 3D Soundstage
 */
export class BinauralSpatialEngine {
  readonly input: GainNode;
  readonly output: GainNode;

  private readonly ctx: AudioContext;
  private readonly bypassGain: GainNode;
  private readonly wetGain: GainNode;
  private readonly panners: Record<SpatialStemKey, PannerNode>;
  private readonly bandGains: Record<SpatialStemKey, GainNode>;
  private readonly bandFilters: BiquadFilterNode[];
  private wetConnected = false;
  private disconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private config: BinauralSpatialConfig = {
    enabled: false,
    preset: 'livehouse_front',
    stageCoupled: true,
  };
  private elapsedSec = 0;
  private chorusEnergy = 0.2;
  private stageYawRad = 0;
  private stagePitchRad = 0;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.bypassGain = ctx.createGain();
    this.wetGain = ctx.createGain();

    this.bypassGain.gain.value = 1;
    this.wetGain.gain.value = 0;

    this.input.connect(this.bypassGain);
    this.bypassGain.connect(this.output);

    const makePanner = () => {
      const p = ctx.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'inverse';
      p.refDistance = 1;
      p.maxDistance = 14;
      p.rolloffFactor = 0.85;
      p.coneInnerAngle = 360;
      return p;
    };

    const bassFilter = ctx.createBiquadFilter();
    bassFilter.type = 'lowpass';
    bassFilter.frequency.value = 210;
    bassFilter.Q.value = 0.7;

    const vocalsFilter = ctx.createBiquadFilter();
    vocalsFilter.type = 'bandpass';
    vocalsFilter.frequency.value = 1250;
    vocalsFilter.Q.value = 0.65;

    const drumsFilter = ctx.createBiquadFilter();
    drumsFilter.type = 'bandpass';
    drumsFilter.frequency.value = 340;
    drumsFilter.Q.value = 0.75;

    const otherFilter = ctx.createBiquadFilter();
    otherFilter.type = 'highpass';
    otherFilter.frequency.value = 2400;
    otherFilter.Q.value = 0.7;

    this.panners = {
      vocals: makePanner(),
      drums: makePanner(),
      bass: makePanner(),
      other: makePanner(),
    };
    this.bandGains = {
      vocals: ctx.createGain(),
      drums: ctx.createGain(),
      bass: ctx.createGain(),
      other: ctx.createGain(),
    };

    this.bandGains.vocals.gain.value = 1.05;
    this.bandGains.drums.gain.value = 0.85;
    this.bandGains.bass.gain.value = 0.95;
    this.bandGains.other.gain.value = 0.9;

    const pairs: Array<[SpatialStemKey, BiquadFilterNode]> = [
      ['vocals', vocalsFilter],
      ['drums', drumsFilter],
      ['bass', bassFilter],
      ['other', otherFilter],
    ];
    this.bandFilters = pairs.map(([, f]) => f);

    for (const [key, filter] of pairs) {
      filter.connect(this.bandGains[key]);
      this.bandGains[key].connect(this.panners[key]);
      this.panners[key].connect(this.wetGain);
    }

    // Do NOT connect input/output of 4x HRTF PannerNodes until enabled (true 0% pull-graph CPU when idle!)
    this.applyPositions();
  }

  private setWetGraphConnected(connect: boolean): void {
    if (this.disconnectTimer) {
      clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
    }
    if (connect) {
      if (!this.wetConnected) {
        for (const f of this.bandFilters) {
          this.input.connect(f);
        }
        this.wetGain.connect(this.output);
        this.wetConnected = true;
      }
      return;
    }
    if (this.wetConnected) {
      this.disconnectTimer = setTimeout(() => {
        this.disconnectTimer = null;
        if (this.config.enabled && this.config.preset !== 'off') return;
        for (const f of this.bandFilters) {
          try {
            this.input.disconnect(f);
          } catch {
            // ignore
          }
        }
        try {
          this.wetGain.disconnect(this.output);
        } catch {
          // ignore
        }
        this.wetConnected = false;
      }, 220);
    }
  }

  updateConfig(next: BinauralSpatialConfig, hifiBypass = false): void {
    this.config = { ...this.config, ...next };
    const active = this.config.enabled && this.config.preset !== 'off' && !hifiBypass;
    if (active) this.setWetGraphConnected(true);
    const now = this.ctx.currentTime;
    this.bypassGain.gain.setTargetAtTime(active ? 0.0 : 1.0, now, 0.045);
    this.wetGain.gain.setTargetAtTime(active ? 1.0 : 0.0, now, 0.045);
    if (!active) this.setWetGraphConnected(false);
    else this.applyPositions();
  }

  setChorusEnergy(energy: number): void {
    this.chorusEnergy = Math.max(0, Math.min(1, energy));
  }

  setStageViewAngle(yawRad: number, pitchRad = 0): void {
    this.stageYawRad = Number.isFinite(yawRad) ? yawRad : 0;
    this.stagePitchRad = Number.isFinite(pitchRad) ? pitchRad : 0;
    if (this.config.enabled && this.config.stageCoupled) {
      this.applyPositions();
    }
  }

  tick(dtSec: number): void {
    if (!this.config.enabled) return;
    this.elapsedSec += dtSec;
    if (this.config.preset === 'orbit_360') {
      this.applyPositions();
    }
  }

  private applyPositions(): void {
    const coords = computeBinauralStemPositions({
      preset: this.config.preset,
      timeSec: this.elapsedSec,
      chorusEnergy: this.chorusEnergy,
      stageYawRad: this.stageYawRad,
      stagePitchRad: this.stagePitchRad,
      stageCoupled: this.config.stageCoupled,
      customPositions: this.config.customPositions,
    });
    const now = this.ctx.currentTime;
    const keys: SpatialStemKey[] = ['vocals', 'drums', 'bass', 'other'];
    for (const key of keys) {
      const p = this.panners[key];
      const c = coords[key];
      if (p.positionX) {
        p.positionX.setTargetAtTime(c.x, now, 0.04);
        p.positionY.setTargetAtTime(c.y, now, 0.04);
        p.positionZ.setTargetAtTime(c.z, now, 0.04);
      } else {
        p.setPosition(c.x, c.y, c.z);
      }
    }
  }

  dispose(): void {
    try {
      this.input.disconnect();
      this.output.disconnect();
    } catch {
      // ignore
    }
  }
}
