// SPDX-License-Identifier: GPL-3.0-only

import { computeChamberDspParams, type AcousticChamberId } from '@meloharbor/shared';

function createSoftEvenHarmonicCurve(amount = 0.24): Float32Array<ArrayBuffer> {
  const n = 2048;
  const buf = new ArrayBuffer(n * 4);
  const curve = new Float32Array(buf);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    // Asymmetric warm analog tape transfer curve (subtle 2nd-order even harmonics + soft ceiling)
    const asym = x + amount * 0.22 * x * x;
    curve[i] = Math.tanh(asym * (1 + amount * 0.9)) / Math.tanh(1 + amount * 0.9);
  }
  return curve;
}

function createProceduralRoomImpulse(ctx: AudioContext, durationSec = 1.7, decay = 2.6): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.max(1024, Math.floor(rate * durationSec));
  const buffer = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, decay);
      const white = Math.random() * 2 - 1;
      // Low-pass damp the reverb tail for authentic warm room/wall acoustics
      lp = lp * 0.72 + white * 0.28;
      data[i] = lp * env * 0.55;
    }
  }
  return buffer;
}

/**
 * A2 AcousticChamberDsp — 5 Physical Acoustic Immersion Chambers
 * - next_room: muffled wall LPF + warm dark hall reverb
 * - car_cabin: midnight rain-cabin radio mid resonance + intimacy
 * - warm_tape: analog tape even-harmonic WaveShaper + 0.15% LFO Wow & Flutter pitch modulation
 * - underwater: deep ocean LPF with interactive `setSurfaced(bool)` hold-to-surface sweep
 * - late_night: Fletcher-Munson equal-loudness bass & air ear-care compensation
 */
export class AcousticChamberDsp {
  readonly input: GainNode;
  readonly output: GainNode;

  private readonly ctx: AudioContext;
  private readonly bypassGain: GainNode;
  private readonly wetBusGain: GainNode;
  private readonly hpf: BiquadFilterNode;
  private readonly lpf: BiquadFilterNode;
  private readonly lowShelf: BiquadFilterNode;
  private readonly highShelf: BiquadFilterNode;
  private readonly shaper: WaveShaperNode;
  private readonly shaperDry: GainNode;
  private readonly shaperWet: GainNode;
  private readonly wowDelay: DelayNode;
  private readonly wowLfo: OscillatorNode;
  private readonly wowDepthGain: GainNode;
  private readonly convolver: ConvolverNode;
  private readonly reverbWetGain: GainNode;
  private readonly directDryGain: GainNode;

  private chamberId: AcousticChamberId = 'off';
  private distance = 0.45;
  private volume = 0.85;
  private underwaterSurfaced = false;
  private hifiBypass = false;
  private wetConnected = false;
  private disconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.bypassGain = ctx.createGain();
    this.wetBusGain = ctx.createGain();
    this.bypassGain.gain.value = 1;
    this.wetBusGain.gain.value = 0;

    this.input.connect(this.bypassGain);
    this.bypassGain.connect(this.output);

    this.hpf = ctx.createBiquadFilter();
    this.hpf.type = 'highpass';
    this.hpf.frequency.value = 20;

    this.lpf = ctx.createBiquadFilter();
    this.lpf.type = 'lowpass';
    this.lpf.frequency.value = 20000;
    this.lpf.Q.value = 0.72;

    this.lowShelf = ctx.createBiquadFilter();
    this.lowShelf.type = 'lowshelf';
    this.lowShelf.frequency.value = 85;
    this.lowShelf.gain.value = 0;

    this.highShelf = ctx.createBiquadFilter();
    this.highShelf.type = 'highshelf';
    this.highShelf.frequency.value = 9500;
    this.highShelf.gain.value = 0;

    // Warm Tape saturation branch
    this.shaper = ctx.createWaveShaper();
    this.shaper.curve = createSoftEvenHarmonicCurve(0.28);
    this.shaper.oversample = '2x';
    this.shaperDry = ctx.createGain();
    this.shaperWet = ctx.createGain();
    this.shaperDry.gain.value = 1;
    this.shaperWet.gain.value = 0;

    // Warm Tape 0.15% Wow & Flutter subtle modulated delay
    this.wowDelay = ctx.createDelay(0.05);
    this.wowDelay.delayTime.value = 0.008;
    this.wowLfo = ctx.createOscillator();
    this.wowLfo.type = 'sine';
    this.wowLfo.frequency.value = 0.55;
    this.wowDepthGain = ctx.createGain();
    this.wowDepthGain.gain.value = 0;
    this.wowLfo.connect(this.wowDepthGain);
    this.wowDepthGain.connect(this.wowDelay.delayTime);
    this.wowLfo.start();

    // Procedural dark acoustic room convolver
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = createProceduralRoomImpulse(ctx, 1.65, 2.5);
    this.reverbWetGain = ctx.createGain();
    this.directDryGain = ctx.createGain();
    this.reverbWetGain.gain.value = 0;
    this.directDryGain.gain.value = 1;

    // Chain (disconnected from input until active -> 0% idle Convolver/WaveShaper CPU on audio thread!):
    // input -> [when active] -> hpf -> lpf -> lowShelf -> highShelf -> (shaperDry/Wet) -> wowDelay -> (direct + convolver) -> wetBus -> output
    this.hpf.connect(this.lpf);
    this.lpf.connect(this.lowShelf);
    this.lowShelf.connect(this.highShelf);

    this.highShelf.connect(this.shaperDry);
    this.highShelf.connect(this.shaper);
    this.shaper.connect(this.shaperWet);

    this.shaperDry.connect(this.wowDelay);
    this.shaperWet.connect(this.wowDelay);

    this.wowDelay.connect(this.directDryGain);
    this.wowDelay.connect(this.convolver);
    this.convolver.connect(this.reverbWetGain);

    this.directDryGain.connect(this.wetBusGain);
    this.reverbWetGain.connect(this.wetBusGain);
    // Do NOT connect wetBusGain -> output until active (true 0% pull-graph CPU when idle!)
  }

  private setWetGraphConnected(connect: boolean): void {
    if (this.disconnectTimer) {
      clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
    }
    if (connect) {
      if (!this.wetConnected) {
        this.input.connect(this.hpf);
        this.wetBusGain.connect(this.output);
        this.wetConnected = true;
      }
      return;
    }
    if (this.wetConnected) {
      this.disconnectTimer = setTimeout(() => {
        this.disconnectTimer = null;
        if (this.chamberId !== 'off' && !this.hifiBypass) return;
        try {
          this.input.disconnect(this.hpf);
        } catch {
          // ignore
        }
        try {
          this.wetBusGain.disconnect(this.output);
        } catch {
          // ignore
        }
        this.wetConnected = false;
      }, 240);
    }
  }

  update(params: {
    chamberId: AcousticChamberId;
    distance: number;
    volume?: number;
    hifiBypass?: boolean;
  }): void {
    this.chamberId = params.chamberId;
    this.distance = Math.max(0, Math.min(1, params.distance));
    if (params.volume !== undefined) this.volume = params.volume;
    if (params.hifiBypass !== undefined) this.hifiBypass = params.hifiBypass;
    this.apply();
  }

  setSurfaced(surfaced: boolean): void {
    this.underwaterSurfaced = surfaced;
    if (this.chamberId === 'underwater') {
      this.apply();
    }
  }

  private apply(): void {
    const now = this.ctx.currentTime;
    const active = this.chamberId !== 'off' && !this.hifiBypass;
    if (active) this.setWetGraphConnected(true);
    this.bypassGain.gain.setTargetAtTime(active ? 0 : 1, now, 0.05);
    this.wetBusGain.gain.setTargetAtTime(active ? 1 : 0, now, 0.05);
    if (!active) {
      this.setWetGraphConnected(false);
      return;
    }

    const dsp = computeChamberDspParams({
      mode: this.chamberId,
      distance01: this.distance,
      underwaterSurfaced: this.underwaterSurfaced,
      volume01: this.volume,
    });

    this.hpf.frequency.setTargetAtTime(dsp.highpassHz, now, 0.05);
    this.lpf.frequency.setTargetAtTime(dsp.lowpassHz, now, 0.06);
    this.lowShelf.gain.setTargetAtTime(dsp.warmthShelfDb, now, 0.06);
    this.highShelf.gain.setTargetAtTime(dsp.presencePeakDb, now, 0.06);

    this.shaperWet.gain.setTargetAtTime(dsp.tapeDrive, now, 0.05);
    this.shaperDry.gain.setTargetAtTime(1 - dsp.tapeDrive * 0.6, now, 0.05);
    this.wowDepthGain.gain.setTargetAtTime(dsp.wowFlutterDepthSec, now, 0.08);

    this.reverbWetGain.gain.setTargetAtTime(dsp.reflectionWet, now, 0.06);
    this.directDryGain.gain.setTargetAtTime(Math.max(0.45, 1 - dsp.reflectionWet * 0.42), now, 0.06);
  }

  dispose(): void {
    try {
      this.wowLfo.stop();
      this.input.disconnect();
      this.output.disconnect();
    } catch {
      // ignore
    }
  }
}
