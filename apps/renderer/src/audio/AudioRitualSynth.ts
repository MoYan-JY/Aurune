// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import { getCamelotScaleFrequencies, type RitualStartMode } from '@meloharbor/shared';

/**
 * A4 AudioRitualSynth — 100% Procedural WebAudio Ritual, 4-7-8 Sleep Sea & Camelot Harmonic Foley
 * Zero external audio samples required:
 * 1. Vinyl needle-drop (0.45s warm cartridge thump + delicate surface crackle) / Cassette engage click
 * 2. 4-7-8 breathing-rhythm sleep ocean surf (4s inhale rise, 7s serene hold, 8s warm exhale sweep)
 * 3. Key-matched harmonic crystal/marimba foley synced to current track's Camelot musical key
 */
export class AudioRitualSynth {
  readonly output: GainNode;
  private readonly ctx: AudioContext;

  private sleepEnabled = false;
  private sleepNoiseNode: AudioBufferSourceNode | null = null;
  private sleepFilter: BiquadFilterNode | null = null;
  private sleepGain: GainNode | null = null;
  private sleepPhaseSec = 0;

  private camelotKey: string | null = '8A';
  private harmonicFoleyEnabled = true;
  private hifiBypass = false;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.output = ctx.createGain();
    this.output.gain.value = 0.72;
  }

  setContextState(opts: {
    camelotKey?: string | null;
    harmonicFoleyEnabled?: boolean;
    sleepBreath478Enabled?: boolean;
    hifiBypass?: boolean;
  }): void {
    if (opts.camelotKey !== undefined) this.camelotKey = opts.camelotKey;
    if (opts.harmonicFoleyEnabled !== undefined) this.harmonicFoleyEnabled = opts.harmonicFoleyEnabled;
    if (opts.hifiBypass !== undefined) this.hifiBypass = opts.hifiBypass;
    if (opts.sleepBreath478Enabled !== undefined) {
      this.setSleepBreathEnabled(opts.sleepBreath478Enabled && !this.hifiBypass);
    } else if (this.hifiBypass && this.sleepEnabled) {
      this.setSleepBreathEnabled(false);
    }
  }

  /** Trigger a 0.45s procedural playback start ritual (vinyl drop or cassette engage). */
  playStartRitual(kind: RitualStartMode): void {
    if (kind === 'off' || this.hifiBypass) return;
    if (this.ctx.state === 'suspended') return;
    const now = this.ctx.currentTime;

    if (kind === 'vinyl_needle') {
      // 1. Soft cartridge tonearm touchdown thump (82Hz -> 44Hz)
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(84, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.11);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      osc.connect(gain);
      gain.connect(this.output);
      osc.start(now);
      osc.stop(now + 0.18);

      // 2. Delicate warm vinyl surface crackle (0.45s)
      const len = Math.floor(this.ctx.sampleRate * 0.45);
      const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          const pop = Math.random() < 0.003 ? (Math.random() * 2 - 1) * 0.55 : 0;
          const hiss = (Math.random() * 2 - 1) * 0.025;
          const fade = Math.sin((i / len) * Math.PI);
          d[i] = (pop + hiss) * fade;
        }
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2600;
      bp.Q.value = 0.9;
      const ng = this.ctx.createGain();
      ng.gain.value = 0.24;
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.output);
      src.start(now);
    } else if (kind === 'tape_engage') {
      // Crisp dual mechanical cassette transport clicks + subtle capstan spin-up hum
      const clickTimes = [0, 0.12];
      for (const offset of clickTimes) {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(offset === 0 ? 420 : 280, now + offset);
        osc.frequency.exponentialRampToValueAtTime(95, now + offset + 0.045);
        g.gain.setValueAtTime(0.16, now + offset);
        g.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.055);
        osc.connect(g);
        g.connect(this.output);
        osc.start(now + offset);
        osc.stop(now + offset + 0.06);
      }
      // Subtle 0.35s capstan motor whir
      const motor = this.ctx.createOscillator();
      const mg = this.ctx.createGain();
      motor.type = 'sine';
      motor.frequency.setValueAtTime(110, now + 0.08);
      motor.frequency.exponentialRampToValueAtTime(175, now + 0.42);
      mg.gain.setValueAtTime(0.0001, now + 0.08);
      mg.gain.linearRampToValueAtTime(0.04, now + 0.2);
      mg.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
      motor.connect(mg);
      mg.connect(this.output);
      motor.start(now + 0.08);
      motor.stop(now + 0.46);
    }
  }

  /** Play Camelot key-matched crystal/marimba interactive micro-foley. */
  playHarmonicFoley(kind: 'fog_wipe' | 'pin_star' | 'cut_whoosh'): void {
    if (!this.harmonicFoleyEnabled || this.hifiBypass) return;
    if (this.ctx.state === 'suspended') return;
    const now = this.ctx.currentTime;
    const scale = getCamelotScaleFrequencies(this.camelotKey);

    if (kind === 'pin_star') {
      // Shimmering 2-note pentatonic crystal chime
      const notes = [scale[2] * 2, scale[4] * 2];
      notes.forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.065);
        g.gain.setValueAtTime(0.0001, now + idx * 0.065);
        g.gain.linearRampToValueAtTime(0.11, now + idx * 0.065 + 0.014);
        g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.065 + 0.65);
        osc.connect(g);
        g.connect(this.output);
        osc.start(now + idx * 0.065);
        osc.stop(now + idx * 0.065 + 0.68);
      });
    } else if (kind === 'fog_wipe') {
      // Warm soft marimba droplet in key
      const freq = scale[Math.floor(Math.random() * scale.length)];
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.065, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
      osc.connect(g);
      g.connect(this.output);
      osc.start(now);
      osc.stop(now + 0.3);
    } else {
      // Soft harmonic wind chime on director cut
      const freq = scale[0] * 1.5;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.04, now + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
      osc.connect(g);
      g.connect(this.output);
      osc.start(now);
      osc.stop(now + 0.36);
    }
  }

  private setSleepBreathEnabled(enabled: boolean): void {
    if (enabled === this.sleepEnabled) return;
    this.sleepEnabled = enabled;
    if (enabled) {
      const len = this.ctx.sampleRate * 4;
      const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        let b0 = 0;
        let b1 = 0;
        let b2 = 0;
        for (let i = 0; i < len; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.997 * b0 + white * 0.029;
          b1 = 0.985 * b1 + white * 0.032;
          b2 = 0.950 * b2 + white * 0.048;
          d[i] = (b0 + b1 + b2 + white * 0.012) * 0.36;
        }
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 380;
      filter.Q.value = 0.85;

      const gain = this.ctx.createGain();
      gain.gain.value = 0.06;

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.output);
      src.start();

      this.sleepNoiseNode = src;
      this.sleepFilter = filter;
      this.sleepGain = gain;
      this.sleepPhaseSec = 0;
    } else {
      try {
        this.sleepNoiseNode?.stop();
        this.sleepNoiseNode?.disconnect();
        this.sleepFilter?.disconnect();
        this.sleepGain?.disconnect();
      } catch {
        // ignore
      }
      this.sleepNoiseNode = null;
      this.sleepFilter = null;
      this.sleepGain = null;
    }
  }

  /** Advance 4-7-8 breathing cycle (19s total: 4s inhale, 7s serene hold, 8s exhale wave). */
  tick(dtSec: number): void {
    if (!this.sleepEnabled || !this.sleepFilter || !this.sleepGain) return;
    this.sleepPhaseSec = (this.sleepPhaseSec + dtSec) % 19;
    let breathEnv = 0;
    if (this.sleepPhaseSec < 4) {
      breathEnv = this.sleepPhaseSec / 4; // 4s inhale
    } else if (this.sleepPhaseSec < 11) {
      breathEnv = 1.0; // 7s serene hold
    } else {
      breathEnv = Math.max(0, 1 - (this.sleepPhaseSec - 11) / 8); // 8s slow exhale
    }
    const now = this.ctx.currentTime;
    this.sleepFilter.frequency.setTargetAtTime(240 + breathEnv * 620, now, 0.2);
    this.sleepGain.gain.setTargetAtTime(0.035 + breathEnv * 0.095, now, 0.2);
  }

  dispose(): void {
    this.setSleepBreathEnabled(false);
    try {
      this.output.disconnect();
    } catch {
      // ignore
    }
  }
}
