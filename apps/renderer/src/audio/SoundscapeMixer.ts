// SPDX-License-Identifier: GPL-3.0-only

import type {
  AmbientSoundId,
  LocalWeatherInfo,
  ReverbRoomId,
  SoundscapeRecipeId,
  SoundscapeSettings,
  StartidePreset,
} from '@meloharbor/shared';

export interface SpatialReverbSpec {
  id: Exclude<ReverbRoomId, 'off'>;
  label: string;
  desc: string;
  decaySec: number;
  preDelaySec: number;
  dampingHz: number;
  earlyGain: number;
}

export const SPATIAL_REVERB_ROOMS: readonly SpatialReverbSpec[] = [
  {
    id: 'vinyl_studio',
    label: '深夜唱片室',
    desc: '温暖木质近场板式混响 · 1.15s',
    decaySec: 1.15,
    preDelaySec: 0.012,
    dampingHz: 2600,
    earlyGain: 0.22,
  },
  {
    id: 'harbor_hall',
    label: '海湾礼堂',
    desc: '开阔明亮海岸圣堂回声 · 2.65s',
    decaySec: 2.65,
    preDelaySec: 0.03,
    dampingHz: 6200,
    earlyGain: 0.16,
  },
  {
    id: 'vinyl_lounge',
    label: '黑胶酒馆',
    desc: '丝绒暗暖爵士酒馆包覆 · 1.75s',
    decaySec: 1.75,
    preDelaySec: 0.018,
    dampingHz: 1850,
    earlyGain: 0.18,
  },
  {
    id: 'concert_hall',
    label: '金色音乐厅',
    desc: '宏阔交响大厅 3.85s 金色尾韵',
    decaySec: 3.85,
    preDelaySec: 0.045,
    dampingHz: 4400,
    earlyGain: 0.14,
  },
];

export const AMBIENT_SOUND_CATALOG: ReadonlyArray<{
  id: AmbientSoundId;
  label: string;
  sub: string;
}> = [
  { id: 'rain', label: '细雨叩窗', sub: '柔和雨幕白噪' },
  { id: 'waves', label: '海浪潮汐', sub: '慢节奏海岸呼吸' },
  { id: 'fireplace', label: '壁炉微火', sub: '暖色木柴轻响' },
  { id: 'night_wind', label: '深夜港风', sub: '轻柔立体声夜风' },
  { id: 'vinyl_crackle', label: '黑胶底噪', sub: '复古模拟唱针暖感' },
];

export interface SoundscapeRecipeDef {
  id: SoundscapeRecipeId;
  name: string;
  desc: string;
  stageMode: StartidePreset;
  reverbRoom: ReverbRoomId;
  reverbWet: number;
  ambientMix: Record<AmbientSoundId, number>;
  pomodoroMinutes?: number;
  sleepMinutes?: number;
}

export const SOUNDSCAPE_RECIPES: readonly SoundscapeRecipeDef[] = [
  {
    id: 'rainy_monologue',
    name: '雨夜独白',
    desc: '雨窗手笺 + 深夜唱片室混响 + 细雨与黑胶底噪',
    stageMode: 'rain_pane',
    reverbRoom: 'vinyl_studio',
    reverbWet: 0.45,
    ambientMix: { rain: 0.44, waves: 0, fireplace: 0.14, night_wind: 0.1, vinyl_crackle: 0.18 },
  },
  {
    id: 'deep_pomodoro',
    name: '25min 深空番茄钟',
    desc: '静谧极简 + 黑胶酒馆微混响 + 轻雨夜风专注 25 分钟',
    stageMode: 'minimal_still',
    reverbRoom: 'vinyl_lounge',
    reverbWet: 0.38,
    ambientMix: { rain: 0.2, waves: 0, fireplace: 0, night_wind: 0.22, vinyl_crackle: 0.12 },
    pomodoroMinutes: 25,
  },
  {
    id: 'harbor_sleep',
    name: '30min 海港入眠',
    desc: '流光叠影 + 海湾礼堂混响 + 潮汐海浪 + 30 分钟渐弱入眠',
    stageMode: 'echo_scroll',
    reverbRoom: 'harbor_hall',
    reverbWet: 0.5,
    ambientMix: { rain: 0, waves: 0.46, fireplace: 0, night_wind: 0.24, vinyl_crackle: 0 },
    sleepMinutes: 30,
  },
];

export function recommendSoundscapeRecipe(weather?: LocalWeatherInfo | null, hour?: number): SoundscapeRecipeDef {
  const h = hour ?? new Date().getHours();
  if (weather && (weather.icon === 'rain' || weather.icon === 'drizzle' || weather.icon === 'storm')) {
    return SOUNDSCAPE_RECIPES[0]; // 雨夜独白
  }
  if (h >= 22 || h < 5 || (weather && !weather.isDay && weather.icon === 'moon')) {
    return SOUNDSCAPE_RECIPES[2]; // 海港入眠
  }
  return SOUNDSCAPE_RECIPES[1]; // 深空番茄钟
}

/**
 * Generates a pure procedural stereo Spatial Impulse Response (zero audio file bloat)
 * using deterministic PRNG velvet-noise early reflections + smoothly damped exponential tail.
 */
export function buildProceduralImpulseResponse(
  ctx: BaseAudioContext,
  spec: SpatialReverbSpec
): AudioBuffer {
  const sr = ctx.sampleRate;
  const length = Math.max(sr * 0.25, Math.round(sr * (spec.decaySec + spec.preDelaySec)));
  const buf = ctx.createBuffer(2, length, sr);

  // Deterministic LCG PRNG so IRs sound consistently pristine
  let seed =
    spec.id.split('').reduce((acc, ch) => (acc * 131 + ch.charCodeAt(0)) >>> 0, 2166136261) || 1;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  const preSamples = Math.round(spec.preDelaySec * sr);
  const attackSamples = Math.max(64, Math.round(0.008 * sr));
  const baseLpAlpha = Math.min(0.95, (2 * Math.PI * spec.dampingHz) / (sr + 2 * Math.PI * spec.dampingHz));

  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    let lpState = 0;
    let hpPrevIn = 0;
    let hpState = 0;

    // 1. Lush stereo-decorrelated diffuse exponential reverb tail (no giant spikes starving ConvolverNode normalization!)
    const tailLen = Math.max(1, length - preSamples);
    for (let i = preSamples; i < length; i++) {
      const rel = i - preSamples;
      const t = rel / tailLen;
      const rise = rel < attackSamples ? rel / attackSamples : 1.0;
      // Smooth RT60-like decay curve (~ -60 dB at end) with progressive high-frequency air absorption
      const env = rise * Math.exp(-t * 4.6) * Math.pow(1 - t, 0.85);
      const raw = rand() * env;
      const dynAlpha = Math.max(0.03, baseLpAlpha * (1 - t * 0.65));
      lpState += (raw - lpState) * dynAlpha;
      // Gentle 110Hz high-pass keeps reverb tail airy & prevents sub-bass mud
      hpState = 0.985 * (hpState + lpState - hpPrevIn);
      hpPrevIn = lpState;
      data[i] += hpState * 0.92;
    }

    // 2. Soft clustered architectural early reflections (balanced with tail so room size is immediately palpable)
    const taps = [0.009, 0.016, 0.024, 0.035, 0.048, 0.064];
    taps.forEach((tapSec, idx) => {
      const center = preSamples + Math.round((tapSec + ch * 0.0031) * sr);
      const amp = spec.earlyGain * Math.pow(0.78, idx) * (idx % 2 === 0 ? 1 : -1);
      // Soft 5-sample bell spread avoids metallic comb ringing
      for (let k = -2; k <= 2; k++) {
        const pos = center + k;
        if (pos >= 0 && pos < length) {
          const w = 1 - Math.abs(k) * 0.28;
          data[pos] += amp * w * 0.42;
        }
      }
    });
  }

  return buf;
}

interface AmbientLayerNodes {
  source: AudioBufferSourceNode;
  gain: GainNode;
  lfo?: OscillatorNode;
  lfoGain?: GainNode;
}

/**
 * E6 Procedural Soundscape & Spatial IR Reverb Mixer:
 * - Parallel Dry/Wet ConvolverNode send bus for 4 architectural rooms
 * - Independent 5-layer procedural ambient bed connected directly to destination
 *   so ambient rain/waves/fireplace keep soothing even when music is paused!
 */
export class SoundscapeMixer {
  private ctx: AudioContext;
  public readonly musicInput: GainNode;
  public readonly musicOutput: GainNode;

  private dryGain: GainNode;
  private wetGain: GainNode;
  private convolver: ConvolverNode;
  private convolverConnected = false;
  private convolverDisconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private irCache = new Map<ReverbRoomId, AudioBuffer>();
  private currentRoom: ReverbRoomId = 'off';

  private ambientBus: GainNode;
  private ambientLayers = new Map<AmbientSoundId, AmbientLayerNodes>();
  private settings: SoundscapeSettings;
  private musicPlaying = false;

  constructor(ctx: AudioContext, destination: AudioNode, initial: SoundscapeSettings) {
    this.ctx = ctx;
    this.settings = structuredClone(initial);

    this.musicInput = ctx.createGain();
    this.musicOutput = ctx.createGain();
    this.dryGain = ctx.createGain();
    this.wetGain = ctx.createGain();
    this.convolver = ctx.createConvolver();

    this.dryGain.gain.value = 1;
    this.wetGain.gain.value = 0;

    // Signal graph: musicInput -> dryGain -> musicOutput
    // Convolver & wetGain stay disconnected until a reverb room is active (true 0% pull-graph FFT load!)
    this.musicInput.connect(this.dryGain);
    this.dryGain.connect(this.musicOutput);

    // Ambient soundscape bus routes directly to destination (independent of music deck pause!)
    this.ambientBus = ctx.createGain();
    this.ambientBus.gain.value = 0.55;
    this.ambientBus.connect(destination);

    this.applySettings(initial);
  }

  public setMusicPlaying(playing: boolean): void {
    this.musicPlaying = playing;
    this.updateAmbientMasterGate();
  }

  private updateAmbientMasterGate(): void {
    const now = this.ctx.currentTime;
    const anyActive = Object.values(this.settings.ambientMix).some((v) => v > 0.01);
    const shouldPlay = anyActive && (this.musicPlaying || this.settings.keepAmbientOnPause);
    this.ambientBus.gain.setTargetAtTime(shouldPlay ? 0.58 : 0, now, 0.18);
  }

  private ensureAmbientLayer(kind: AmbientSoundId): AmbientLayerNodes {
    const existing = this.ambientLayers.get(kind);
    if (existing) return existing;

    const sr = this.ctx.sampleRate;
    const loopSec = 4;
    const len = sr * loopSec;
    const buf = this.ctx.createBuffer(2, len, sr);

    // Synthesize zero-seam looping procedural noise texture tailored per environment
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, brown = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        // Paul Kellet pink-noise approximation
        b0 = 0.99765 * b0 + white * 0.099046;
        b1 = 0.963 * b1 + white * 0.2965164;
        b2 = 0.57 * b2 + white * 1.0526913;
        const pink = (b0 + b1 + b2 + white * 0.1848) * 0.14;
        brown = Math.max(-1, Math.min(1, (brown + white * 0.025) * 0.996));

        if (kind === 'rain') {
          const drop = Math.random() > 0.9992 ? (Math.random() - 0.5) * 0.7 : 0;
          d[i] = pink * 0.85 + drop;
        } else if (kind === 'waves') {
          d[i] = brown * 0.72 + pink * 0.32;
        } else if (kind === 'fireplace') {
          const pop = Math.random() > 0.9994 ? (Math.random() - 0.5) * 1.15 : 0;
          d[i] = brown * 0.65 + pop;
        } else if (kind === 'night_wind') {
          d[i] = pink * 0.7;
        } else {
          // vinyl_crackle
          const dust = Math.random() > 0.99965 ? (Math.random() - 0.5) * 0.9 : 0;
          d[i] = pink * 0.16 + dust;
        }
      }
      // Crossfade first & last 2048 samples for completely seamless loop
      const xfade = Math.min(2048, len >> 3);
      for (let i = 0; i < xfade; i++) {
        const t = i / xfade;
        d[i] = d[i] * t + d[len - xfade + i] * (1 - t);
      }
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    const layerGain = this.ctx.createGain();
    layerGain.gain.value = 0;

    let lfo: OscillatorNode | undefined;
    let lfoGain: GainNode | undefined;

    if (kind === 'rain') {
      filter.type = 'bandpass';
      filter.frequency.value = 1800;
      filter.Q.value = 0.55;
    } else if (kind === 'waves') {
      filter.type = 'lowpass';
      filter.frequency.value = 540;
      lfo = this.ctx.createOscillator();
      lfo.frequency.value = 0.12; // ~8.3s gentle ocean tide cycle
      lfoGain = this.ctx.createGain();
      lfoGain.gain.value = 260;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      lfo.start();
    } else if (kind === 'fireplace') {
      filter.type = 'lowpass';
      filter.frequency.value = 1200;
    } else if (kind === 'night_wind') {
      filter.type = 'bandpass';
      filter.frequency.value = 460;
      filter.Q.value = 1.6;
      lfo = this.ctx.createOscillator();
      lfo.frequency.value = 0.17;
      lfoGain = this.ctx.createGain();
      lfoGain.gain.value = 190;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      lfo.start();
    } else {
      filter.type = 'highpass';
      filter.frequency.value = 950;
    }

    src.connect(filter);
    filter.connect(layerGain);
    layerGain.connect(this.ambientBus);
    src.start();

    const nodes: AmbientLayerNodes = { source: src, gain: layerGain, lfo, lfoGain };
    this.ambientLayers.set(kind, nodes);
    return nodes;
  }

  public applySettings(next: SoundscapeSettings): void {
    this.settings = structuredClone(next);
    const now = this.ctx.currentTime;

    // 1. Spatial IR Convolver room & lush equal-power dry/wet mix (true disconnect when off -> 0% idle FFT load!)
    if (this.convolverDisconnectTimer) {
      clearTimeout(this.convolverDisconnectTimer);
      this.convolverDisconnectTimer = null;
    }
    if (next.reverbRoom !== this.currentRoom) {
      this.currentRoom = next.reverbRoom;
      if (next.reverbRoom !== 'off') {
        let ir = this.irCache.get(next.reverbRoom);
        if (!ir) {
          const spec = SPATIAL_REVERB_ROOMS.find((r) => r.id === next.reverbRoom);
          if (spec) {
            ir = buildProceduralImpulseResponse(this.ctx, spec);
            this.irCache.set(next.reverbRoom, ir);
          }
        }
        if (ir) {
          // Swap in a fresh ConvolverNode so Chromium immediately engages the new room IR cleanly
          if (this.convolverConnected) {
            try {
              this.musicInput.disconnect(this.convolver);
              this.convolver.disconnect();
            } catch {
              // ignore
            }
          }
          const nextConv = this.ctx.createConvolver();
          nextConv.normalize = true;
          nextConv.buffer = ir;
          this.musicInput.connect(nextConv);
          nextConv.connect(this.wetGain);
          if (!this.convolverConnected) {
            this.wetGain.connect(this.musicOutput);
          }
          this.convolver = nextConv;
          this.convolverConnected = true;
        }
      } else if (this.convolverConnected) {
        this.convolverDisconnectTimer = setTimeout(() => {
          this.convolverDisconnectTimer = null;
          if (this.currentRoom !== 'off') return;
          try {
            this.musicInput.disconnect(this.convolver);
            this.convolver.disconnect();
            this.wetGain.disconnect(this.musicOutput);
          } catch {
            // ignore
          }
          this.convolverConnected = false;
        }, 220);
      }
    }

    const wet = next.reverbRoom === 'off' ? 0 : Math.max(0, Math.min(0.85, next.reverbWet));
    const dry = next.reverbRoom === 'off' ? 1 : Math.max(0.32, Math.cos(wet * Math.PI * 0.44));
    const wetSend = next.reverbRoom === 'off' ? 0 : wet * 1.75;
    this.dryGain.gain.setTargetAtTime(dry, now, 0.045);
    this.wetGain.gain.setTargetAtTime(wetSend, now, 0.045);

    // 2. Ambient layers (lazy-instantiate only when gain > 0.01 to keep idle CPU ~0%!)
    (Object.keys(next.ambientMix) as AmbientSoundId[]).forEach((kind) => {
      const level = Math.max(0, Math.min(1, next.ambientMix[kind] ?? 0));
      if (level > 0.01) {
        const layer = this.ensureAmbientLayer(kind);
        layer.gain.gain.setTargetAtTime(level * 0.48, now, 0.14);
      } else {
        const existing = this.ambientLayers.get(kind);
        if (existing) {
          existing.gain.gain.setTargetAtTime(0, now, 0.14);
        }
      }
    });

    this.updateAmbientMasterGate();
  }

  public dispose(): void {
    for (const layer of this.ambientLayers.values()) {
      try {
        layer.source.stop();
        layer.lfo?.stop();
      } catch {
        // ignore
      }
    }
    this.ambientLayers.clear();
  }
}
