// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import { computeChorusExpansionParams } from '@meloharbor/shared';

/**
 * A3 ChorusAcousticExpander — Dynamic Chorus-Driven M/S Stereo Width & Air/Warmth Bloom
 * - Verse: subtle intimate M/S width convergence (~0.92)
 * - Chorus: smooth expansion up to ~1.28 + 10kHz air shelf & 65Hz warm bass shelf up to +1.5dB
 * - Always positioned upstream of `AudioCraftEngine`'s DynamicsCompressor Limiter (zero clipping!)
 */
export class ChorusAcousticExpander {
  readonly input: GainNode;
  readonly output: GainNode;

  private readonly ctx: AudioContext;
  private readonly splitter: ChannelSplitterNode;
  private readonly merger: ChannelMergerNode;
  private readonly midGain: GainNode;
  private readonly sideGain: GainNode;
  private readonly airShelf: BiquadFilterNode;
  private readonly warmBassShelf: BiquadFilterNode;

  private enabled = true;
  private intensity = 0.72;
  private hifiBypass = false;
  private currentWidth = 1.0;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();

    this.splitter = ctx.createChannelSplitter(2);
    this.merger = ctx.createChannelMerger(2);

    // M = 0.5*(L+R), S = 0.5*(L-R)
    const halfLToM = ctx.createGain();
    const halfRToM = ctx.createGain();
    const halfLToS = ctx.createGain();
    const negHalfRToS = ctx.createGain();
    halfLToM.gain.value = 0.5;
    halfRToM.gain.value = 0.5;
    halfLToS.gain.value = 0.5;
    negHalfRToS.gain.value = -0.5;

    this.midGain = ctx.createGain();
    this.sideGain = ctx.createGain();
    this.midGain.gain.value = 1.0;
    this.sideGain.gain.value = 1.0;

    // Decode: L = M + S, R = M - S
    const sideInvert = ctx.createGain();
    sideInvert.gain.value = -1.0;

    this.airShelf = ctx.createBiquadFilter();
    this.airShelf.type = 'highshelf';
    this.airShelf.frequency.value = 10000;
    this.airShelf.gain.value = 0;

    this.warmBassShelf = ctx.createBiquadFilter();
    this.warmBassShelf.type = 'lowshelf';
    this.warmBassShelf.frequency.value = 65;
    this.warmBassShelf.gain.value = 0;

    this.input.connect(this.splitter);
    this.splitter.connect(halfLToM, 0);
    this.splitter.connect(halfRToM, 1);
    this.splitter.connect(halfLToS, 0);
    this.splitter.connect(negHalfRToS, 1);

    halfLToM.connect(this.midGain);
    halfRToM.connect(this.midGain);
    halfLToS.connect(this.sideGain);
    negHalfRToS.connect(this.sideGain);

    this.midGain.connect(this.merger, 0, 0);
    this.midGain.connect(this.merger, 0, 1);
    this.sideGain.connect(this.merger, 0, 0);
    this.sideGain.connect(sideInvert);
    sideInvert.connect(this.merger, 0, 1);

    this.merger.connect(this.warmBassShelf);
    this.warmBassShelf.connect(this.airShelf);
    this.airShelf.connect(this.output);
  }

  updateConfig(enabled: boolean, intensity: number, hifiBypass = false): void {
    this.enabled = enabled;
    this.intensity = Math.max(0, Math.min(1, intensity));
    this.hifiBypass = hifiBypass;
    if (!this.enabled || this.hifiBypass) {
      this.applyEnergy(0);
    }
  }

  applyEnergy(chorusEnergy: number): number {
    const now = this.ctx.currentTime;
    if (!this.enabled || this.hifiBypass) {
      this.sideGain.gain.setTargetAtTime(1.0, now, 0.08);
      this.airShelf.gain.setTargetAtTime(0.0, now, 0.08);
      this.warmBassShelf.gain.setTargetAtTime(0.0, now, 0.08);
      this.currentWidth = 1.0;
      return 1.0;
    }

    const params = computeChorusExpansionParams(chorusEnergy, true, this.intensity);
    this.sideGain.gain.setTargetAtTime(params.stereoWidth, now, 0.14);
    this.airShelf.gain.setTargetAtTime(params.airShelfGainDb, now, 0.14);
    this.warmBassShelf.gain.setTargetAtTime(params.warmBassGainDb, now, 0.14);
    this.currentWidth = params.stereoWidth;
    return params.stereoWidth;
  }

  getCurrentWidth(): number {
    return this.currentWidth;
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
