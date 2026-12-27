// SPDX-License-Identifier: GPL-3.0-only

import type {
  AcousticProfile,
  AudioSettings,
  MasterFxTelemetrySnapshot,
  StemEnergySnapshot,
  Track,
  TrackBeatGrid,
} from '@meloharbor/shared';
import { DEFAULT_APP_SETTINGS, EQ_FREQUENCIES } from '@meloharbor/shared';
import { computeAcousticOutputLatencySec, playbackClock } from './playbackClock';
import { planAutomixTransition, type AutomixTransitionPlan } from './automixPlanner';
import { NativeStemMixerBus } from './StemMixerWorklet';
import { SoundscapeMixer } from './SoundscapeMixer';
import { BinauralSpatialEngine } from './BinauralSpatialEngine';
import { AcousticChamberDsp } from './AcousticChamberDsp';
import { ChorusAcousticExpander } from './ChorusAcousticExpander';
import { AudioRitualSynth } from './AudioRitualSynth';
import { MasterEffectsDsp } from './MasterEffectsDsp';

let activeEngineSingleton: AudioCraftEngine | null = null;

// Musical Play / Pause / Track-Start fade envelope durations (+0.20s silky extension)
export const PLAY_FADE_IN_SEC = 0.48;
export const PAUSE_FADE_OUT_SEC = 0.46;
export const TRACK_START_FADE_IN_SEC = 0.34;
export const PAUSE_AUDIO_STOP_DELAY_MS = Math.round((PAUSE_FADE_OUT_SEC + 0.035) * 1000);

export function getAudioCraftEngine(): AudioCraftEngine | null {
  return activeEngineSingleton;
}

export interface RealtimeAudioMetrics {
  bass: number; // 0..1 (35-185Hz tight kick/bass)
  mid: number; // 0..1 (220-2400Hz vocals/harmony)
  treble: number; // 0..1 (2800-12000Hz snare/air)
  energy: number; // 0..1
  bins: Uint8Array;
  subBass?: number; // 0..1 (28-95Hz sub kick body)
  sampleRate?: number;
  fftSize?: number;
}

/**
 * Pure sample-rate & fftSize-aware band extractor so BOTH Desktop (2048 FFT, ~23Hz/bin)
 * and Android (512 FFT, ~93.75Hz/bin) separate tight kick/sub-bass from vocals & hi-hats cleanly.
 */
export function computeFrequencyMappedBands(
  bins: Uint8Array,
  sampleRate = 48000,
  fftSize = 2048
): { subBass: number; bass: number; mid: number; treble: number; energy: number } {
  const len = bins.length;
  if (len === 0) {
    return { subBass: 0, bass: 0, mid: 0, treble: 0, energy: 0 };
  }
  const safeSr = Number.isFinite(sampleRate) && sampleRate >= 8000 ? sampleRate : 48000;
  const safeFft = Number.isFinite(fftSize) && fftSize >= 64 ? fftSize : len * 2;
  const binHz = safeSr / safeFft;

  const sampleBand = (loHz: number, hiHz: number, peakBlend = 0.35): number => {
    const i0 = Math.max(1, Math.min(len - 1, Math.round(loHz / binHz)));
    const i1 = Math.max(i0 + 1, Math.min(len, Math.round(hiHz / binHz) + 1));
    let sum = 0;
    let peak = 0;
    for (let i = i0; i < i1; i++) {
      const v = bins[i] / 255;
      sum += v;
      if (v > peak) peak = v;
    }
    const mean = sum / Math.max(1, i1 - i0);
    // Blend mean with band peak so punchy narrowband kicks/snares aren't washed out by wide bins
    return Math.min(1, mean * (1 - peakBlend) + peak * peakBlend);
  };

  const subBass = sampleBand(28, 95, 0.48);
  const bass = sampleBand(38, 185, 0.42);
  const mid = sampleBand(260, 2400, 0.25);
  const treble = sampleBand(2800, 12000, 0.32);
  const energy = Math.min(1, subBass * 0.24 + bass * 0.36 + mid * 0.26 + treble * 0.14);
  return { subBass, bass, mid, treble, energy };
}

export interface AudioDeckCallbacks {
  onTimeUpdate: (positionSec: number, durationSec: number) => void;
  onTrackEnded: (epoch: number) => void;
  onPlaybackStateChange: (playing: boolean) => void;
  onError: (message: string, epoch: number) => void;
  onDecodeFallback?: (track: Track, mediaErrorCode: number, epoch: number) => Promise<string | null>;
  onGaplessAdvanced: (nextTrack: Track, epoch: number) => void;
  onPreviewStateChange?: (active: boolean, track: Track | null, remainingSec: number) => void;
}

interface DeckNodes {
  audio: HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  lowCut: BiquadFilterNode; // High-pass for DJ Bass Swap (default 20Hz transparent)
  highCut: BiquadFilterNode; // Low-pass filter (default 20000Hz transparent)
  gain: GainNode;
  track: Track | null;
  url: string | null;
  epoch: number;
  pendingSeekSec: number | null;
  suppressErrorToast?: boolean;
}

function setPreservesPitch(audio: HTMLAudioElement, preserve: boolean): void {
  const el = audio as HTMLAudioElement & {
    preservesPitch?: boolean;
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  el.preservesPitch = preserve;
  el.mozPreservesPitch = preserve;
  el.webkitPreservesPitch = preserve;
}

/**
 * Dual-Deck WebAudio Audio Craft Engine (M1 Flagship):
 * Signal Graph:
 *   Deck A / Deck B (HTMLAudioElement) -> DeckGain (Crossfade / AutoMix)
 *     -> ReplayGainNode (EBU R128 LUFS Normalization)
 *     -> 10-Band BiquadFilter EQ (31Hz..16kHz)
 *     -> MasterGain (Volume + Sleep 10s Fade)
 *     -> MasterLimiter (DynamicsCompressorNode)
 *     -> AnalyserNode (FFT 2048 for 3D Stage & Silk Shader)
 *     -> AudioDestinationNode (with hot-switchable setSinkId!)
 *
 * Also supports:
 * - True 0ms Gapless transition for consecutive album tracks (via pre-armed standby Deck + WebAudio AudioBuffer sample-accurate stitch!)
 * - Strict playbackEpoch anti-race transaction lock (20 rapid switches -> zero overlapping audio)
 * - Single-line Replay, A-B Loop, Playback Speed, 15s low-disruption AI Preview Deck
 * - Windows SMTC navigator.mediaSession synchronization
 */
export class AudioCraftEngine {
  private ctx: AudioContext | null = null;
  private decks: [DeckNodes, DeckNodes] | null = null;
  private activeDeckIdx: 0 | 1 = 0;

  private replayGainNode: GainNode | null = null;
  private nativeStemBus: NativeStemMixerBus | null = null;
  private soundscapeMixer: SoundscapeMixer | null = null;
  private masterEffectsDsp: MasterEffectsDsp | null = null;
  private chorusExpander: ChorusAcousticExpander | null = null;
  private chamberDsp: AcousticChamberDsp | null = null;
  private binauralEngine: BinauralSpatialEngine | null = null;
  private ritualSynth: AudioRitualSynth | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private playPauseFadeGain: GainNode | null = null;
  private pauseFadeTimer: ReturnType<typeof setTimeout> | null = null;
  private playPauseFadeSeq = 0;
  private pausingFadeOut = false;
  private masterGainNode: GainNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private freqBins: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(1024));
  private stereoSplitter: ChannelSplitterNode | null = null;
  private analyserLeft: AnalyserNode | null = null;
  private analyserRight: AnalyserNode | null = null;
  private waveLeftBuf: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(1024 * 4));
  private waveRightBuf: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(1024 * 4));
  private chorusEnergy = 0.2;
  private stageAngleHandler: ((ev: Event) => void) | null = null;

  // Sample-accurate WebAudio buffer bridge & AutoMix 2.0 Beat Grids
  private currentBeatGrid: TrackBeatGrid | null = null;
  private preloadedGaplessTrack: Track | null = null;
  private preloadedGaplessUrl: string | null = null;
  private preloadedGaplessProfile: AcousticProfile | null = null;
  private preloadedBeatGrid: TrackBeatGrid | null = null;
  private gaplessArmed = false;
  private lastAutomixPlan: AutomixTransitionPlan | null = null;
  private pitchFallbackRatio = 1;
  private stemGenCounter = 1;

  // Separate non-disruptive 15s AI preview audio
  private previewAudio: HTMLAudioElement | null = null;
  private previewTimer: ReturnType<typeof setInterval> | null = null;
  private previewActive = false;
  private mainWasPlayingBeforePreview = false;
  private mainPositionBeforePreview = 0;

  // True-Sync v2.2 Same-Chain 120 BPM Audio-Visual Calibration Metronome (<audio> -> MediaElementAudioSourceNode -> Main DSP Chain!)
  private calibratorAudio: HTMLAudioElement | null = null;
  private calibratorSource: MediaElementAudioSourceNode | null = null;
  private calibratorGain: GainNode | null = null;
  private calibratorBlobUrl: string | null = null;
  private calibratorActive = false;
  private calibratorSeq = 0;
  private mainWasPlayingBeforeCalibrator = false;

  // A-B Loop
  private loopA: number | null = null;
  private loopB: number | null = null;

  private playbackEpoch = 0;
  private transcodeRetriedEpochs = new Set<number>();
  private settings: AudioSettings;
  private callbacks: AudioDeckCallbacks;
  private rafClock: number | null = null;
  private currentProfile: AcousticProfile | null = null;
  private crossfadeInProgress = false;
  private lastMediaSessionSyncMs = 0;
  private lastMediaSessionDuration = -1;
  private lastMediaSessionPos = -1;
  private lastMediaSessionRate = -1;
  private lastMediaSessionPlaying: boolean | null = null;
  private configuredLatencyHintSec = 0.08;
  private activeDeviceLabel = '';
  private cachedOutputLatencySec = 0.08;
  private smoothedTimestampLatencySec = -1;
  private isAndroidRuntime = false;
  private androidDryBypassActive = false;
  private lastPlayStartWallMs = 0;
  private lastCtxResumeAttemptMs = 0;
  private lastWatchdogPosSec = -1;
  private lastWatchdogMoveMs = 0;
  private watchdogRetryEpoch = -1;
  private watchdogRetryCount = 0;

  constructor(initialSettings: AudioSettings, callbacks: AudioDeckCallbacks) {
    this.settings = { ...initialSettings };
    this.callbacks = callbacks;
    activeEngineSingleton = this;

    // Hot-plug headphone / output device disconnect auto-recovery
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', () => {
        void this.recoverAudioDevice();
      });
    }

    if (typeof window !== 'undefined') {
      this.stageAngleHandler = (ev: Event) => {
        const d = (ev as CustomEvent<{ yawRad?: number; pitchRad?: number }>).detail;
        if (d && typeof d.yawRad === 'number') {
          this.setStageViewAngle(d.yawRad, d.pitchRad ?? 0);
        }
      };
      window.addEventListener('meloharbor:stageViewAngle', this.stageAngleHandler);
    }
  }

  private ensureContext(): void {
    if (this.ctx && this.decks) return;

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const isAndroid =
      typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent || '') ||
      (typeof document !== 'undefined' && document.documentElement?.dataset?.auruneRuntime === 'android');
    this.isAndroidRuntime = isAndroid;
    // CRITICAL FOR ANDROID: Passing a numeric `latencyHint: 0.14` causes Android Chromium WebView
    // to still open AAudio in `perfMode = 12` (`AUDIO_OUTPUT_FLAG_FAST`, tiny 5ms 240-frame callback!),
    // causing `audio_hw_primary: out_write: underrun` and sudden silence when switching heavy stage modes!
    // Using the W3C `'playback'` enum instructs Chromium to use deep hardware playback buffering.
    const latencyHintSec = isAndroid ? 0.09 : 0.08;
    this.configuredLatencyHintSec = latencyHintSec;
    let ctx: AudioContext;
    try {
      ctx = isAndroid
        ? new AudioCtx({ latencyHint: 'playback' })
        : new AudioCtx({ latencyHint: 0.08 });
    } catch {
      ctx = new AudioCtx({ latencyHint: 'playback' });
    }
    this.ctx = ctx;
    this.smoothedTimestampLatencySec = -1;
    ctx.onstatechange = () => {
      const active = this.getActiveDeck();
      const st = ctx.state as string;
      if ((st === 'suspended' || st === 'interrupted') && active && !active.audio.paused && !active.audio.ended) {
        void ctx.resume().catch(() => undefined);
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        const active = this.getActiveDeck();
        if (this.ctx && this.ctx.state !== 'running' && active && !active.audio.paused && !active.audio.ended) {
          void this.ctx.resume().catch(() => undefined);
        }
      });
    }

    const replayGain = ctx.createGain();
    replayGain.gain.value = 1;
    this.replayGainNode = replayGain;

    // 10-band Peaking/Shelf EQ
    const filters: BiquadFilterNode[] = EQ_FREQUENCIES.map((freq, idx) => {
      const f = ctx.createBiquadFilter();
      f.type = idx === 0 ? 'lowshelf' : idx === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
      f.frequency.value = freq;
      f.Q.value = 1.4;
      f.gain.value = this.settings.eqEnabled ? (this.settings.eqBands[idx] ?? 0) : 0;
      return f;
    });
    this.eqFilters = filters;

    const masterGain = ctx.createGain();
    masterGain.gain.value = this.settings.muted ? 0 : this.settings.volume;
    this.masterGainNode = masterGain;

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1.2;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.08;
    this.limiterNode = limiter;

    const analyser = ctx.createAnalyser();
    // Android uses 1024-point FFT (~21.3ms window, 46.9Hz/bin) + 0.72 smoothing so 40-90Hz sub-bass spans >1 full
    // waveform cycle across multiple bins (eliminates 512-FFT 10.67ms single-bin AM beating jitter on mobile!).
    // Desktop/Web keeps 2048-point FFT + 0.45 smoothing for crisp 30-60ms kick/snare transients.
    if (isAndroid) {
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.72;
    } else {
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.45;
    }
    this.analyserNode = analyser;
    this.freqBins = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

    // Chain: ReplayGain -> NativeStemMixerBus -> EQ[0..9] -> MasterEffectsDsp -> ChorusExpander -> AcousticChamber -> BinauralHRTF -> SoundscapeMixer -> PlayPauseFade -> Limiter -> Analyser (pre-volume!) -> MasterGain -> Destination
    const nativeStemBus = new NativeStemMixerBus(ctx);
    this.nativeStemBus = nativeStemBus;
    const stemInitial = this.settings.stemMixer ?? DEFAULT_APP_SETTINGS.audio.stemMixer!;
    nativeStemBus.applyConfig(Boolean(stemInitial.enabled), stemInitial.gains);

    const masterEffectsDsp = new MasterEffectsDsp(ctx);
    this.masterEffectsDsp = masterEffectsDsp;
    const chorusExpander = new ChorusAcousticExpander(ctx);
    this.chorusExpander = chorusExpander;
    const chamberDsp = new AcousticChamberDsp(ctx);
    this.chamberDsp = chamberDsp;
    const binauralEngine = new BinauralSpatialEngine(ctx);
    this.binauralEngine = binauralEngine;
    const ritualSynth = new AudioRitualSynth(ctx);
    this.ritualSynth = ritualSynth;

    const soundscapeInitial = this.settings.soundscape ?? DEFAULT_APP_SETTINGS.audio.soundscape!;
    const soundscape = new SoundscapeMixer(ctx, limiter, soundscapeInitial);
    this.soundscapeMixer = soundscape;

    // Dedicated silky play/pause fade-in & fade-out envelope (never interferes with volume slider or sleep timer!)
    const playPauseFadeGain = ctx.createGain();
    playPauseFadeGain.gain.value = 1;
    this.playPauseFadeGain = playPauseFadeGain;

    replayGain.connect(nativeStemBus.input);
    let prev: AudioNode = nativeStemBus.output;
    for (const f of filters) {
      prev.connect(f);
      prev = f;
    }
    prev.connect(masterEffectsDsp.input);
    masterEffectsDsp.output.connect(chorusExpander.input);
    chorusExpander.output.connect(chamberDsp.input);
    chamberDsp.output.connect(binauralEngine.input);
    binauralEngine.output.connect(soundscape.musicInput);
    soundscape.musicOutput.connect(playPauseFadeGain);
    playPauseFadeGain.connect(limiter);
    ritualSynth.output.connect(limiter);
    limiter.connect(analyser);
    analyser.connect(masterGain);
    masterGain.connect(ctx.destination);

    this.androidDryBypassActive = false;
    this.syncImmersiveEngines();
    this.syncAndroidDryBypass();

    const makeDeck = (deckIndex: 0 | 1): DeckNodes => {
      const audio = new Audio();
      audio.crossOrigin = 'anonymous';
      audio.setAttribute('referrerpolicy', 'no-referrer');
      audio.preload = 'auto';
      setPreservesPitch(audio, true);
      const source = ctx.createMediaElementSource(audio);
      const lowCut = ctx.createBiquadFilter();
      lowCut.type = 'highpass';
      lowCut.frequency.value = 20;
      lowCut.Q.value = 0.707;
      const highCut = ctx.createBiquadFilter();
      highCut.type = 'lowpass';
      highCut.frequency.value = 20000;
      highCut.Q.value = 0.707;
      const gain = ctx.createGain();
      gain.gain.value = deckIndex === 0 ? 1 : 0;
      source.connect(lowCut);
      lowCut.connect(highCut);
      highCut.connect(gain);
      gain.connect(replayGain);

      const deck: DeckNodes = {
        audio,
        source,
        lowCut,
        highCut,
        gain,
        track: null,
        url: null,
        epoch: 0,
        pendingSeekSec: null,
      };

      let stallRecoveryTimer: ReturnType<typeof setTimeout> | null = null;
      let lastStallRecoveryEpoch = -1;
      const clearStallTimer = () => {
        if (stallRecoveryTimer !== null) {
          clearTimeout(stallRecoveryTimer);
          stallRecoveryTimer = null;
        }
      };
      const scheduleStallRecovery = () => {
        if (deckIndex !== this.activeDeckIdx || deck.epoch !== this.playbackEpoch) return;
        if (audio.paused || audio.ended) return;
        if (stallRecoveryTimer !== null || lastStallRecoveryEpoch === deck.epoch) return;
        const stalledAtPos = audio.currentTime || 0;
        const watchEpoch = deck.epoch;
        stallRecoveryTimer = setTimeout(() => {
          stallRecoveryTimer = null;
          if (deckIndex !== this.activeDeckIdx || deck.epoch !== watchEpoch) return;
          if (audio.paused || audio.ended) return;
          const nowPos = audio.currentTime || 0;
          if (Math.abs(nowPos - stalledAtPos) > 0.12) return; // Already resumed!
          lastStallRecoveryEpoch = watchEpoch;
          if (this.ctx && this.ctx.state !== 'running') {
            void this.ctx.resume().catch(() => undefined);
          }
          try {
            if (audio.readyState < HTMLMediaElement.HAVE_CURRENT_DATA && deck.url) {
              const savedUrl = deck.url;
              audio.src = savedUrl;
              audio.load();
              audio.addEventListener(
                'loadedmetadata',
                () => {
                  if (deck.epoch !== watchEpoch) return;
                  if (stalledAtPos > 0.1) audio.currentTime = stalledAtPos;
                  void audio.play().catch(() => undefined);
                },
                { once: true }
              );
            } else {
              audio.currentTime = Math.max(0, stalledAtPos + 0.02);
              void audio.play().catch(() => undefined);
            }
          } catch {
            // ignore
          }
        }, 4500);
      };
      audio.addEventListener('waiting', scheduleStallRecovery);
      audio.addEventListener('stalled', scheduleStallRecovery);
      audio.addEventListener('playing', clearStallTimer);
      audio.addEventListener('pause', clearStallTimer);
      audio.addEventListener('ended', clearStallTimer);

      audio.addEventListener('ended', () => {
        if (deckIndex !== this.activeDeckIdx) return;
        if (deck.epoch !== this.playbackEpoch) return;
        this.callbacks.onTrackEnded(deck.epoch);
      });

      audio.addEventListener('error', () => {
        if (deckIndex !== this.activeDeckIdx) return;
        if (deck.epoch !== this.playbackEpoch) return;
        if (deck.suppressErrorToast) return;
        const code = audio.error?.code ?? 0;
        const canFallback =
          (code === 3 || code === 4) &&
          Boolean(deck.track) &&
          Boolean(this.callbacks.onDecodeFallback) &&
          !this.transcodeRetriedEpochs.has(deck.epoch);

        if (canFallback && deck.track) {
          this.transcodeRetriedEpochs.add(deck.epoch);
          const targetTrack = deck.track;
          const targetEpoch = deck.epoch;
          void this.callbacks
            .onDecodeFallback!(targetTrack, code, targetEpoch)
            .then(async (fallbackUrl) => {
              if (!fallbackUrl || targetEpoch !== this.playbackEpoch) {
                if (targetEpoch === this.playbackEpoch) {
                  this.callbacks.onError('音频解码或流加载失败，请检查文件或网络状态', targetEpoch);
                }
                return;
              }
              deck.url = fallbackUrl;
              deck.audio.src = fallbackUrl;
              deck.audio.load();
              try {
                await deck.audio.play();
                if (targetEpoch === this.playbackEpoch) {
                  this.soundscapeMixer?.setMusicPlaying(true);
                  this.callbacks.onPlaybackStateChange(true);
                }
              } catch {
                if (targetEpoch === this.playbackEpoch) {
                  this.callbacks.onError('转码后自动续播失败，请手动重试播放', targetEpoch);
                }
              }
            })
            .catch(() => {
              if (targetEpoch === this.playbackEpoch) {
                this.callbacks.onError('音频解码或流加载失败，请检查文件或网络状态', targetEpoch);
              }
            });
          return;
        }
        this.callbacks.onError('音频解码或流加载失败，请检查文件或网络状态', deck.epoch);
      });

      return deck;
    };

    this.decks = [makeDeck(0), makeDeck(1)];
    if (this.settings.outputDeviceId && this.settings.outputDeviceId !== 'default') {
      void this.setOutputDevice(this.settings.outputDeviceId);
    }
    this.startClockLoop();
  }

  private pushStemConfigToWorklet(): void {
    if (!this.nativeStemBus) return;
    const stem = this.settings.stemMixer ?? DEFAULT_APP_SETTINGS.audio.stemMixer!;
    this.nativeStemBus.applyConfig(Boolean(stem.enabled), stem.gains);
  }

  private bumpStemGeneration(): void {
    this.stemGenCounter += 1;
  }

  public setCurrentBeatGrid(grid: TrackBeatGrid | null): void {
    this.currentBeatGrid = grid;
  }

  public getLastAutomixPlan(): AutomixTransitionPlan | null {
    return this.lastAutomixPlan;
  }

  /**
   * E5 Practice/Pitch Workshop: hot-swaps active deck audio URL with FFmpeg librubberband
   * pitch-shifted WAV while preserving exact playback position and play state.
   */
  public async applyPitchShiftedUrl(url: string): Promise<void> {
    const deck = this.getActiveDeck();
    if (!deck || !deck.track) return;
    const wasPlaying = !deck.audio.paused && !deck.audio.ended;
    const savedPos = deck.audio.currentTime || 0;
    this.pitchFallbackRatio = 1;
    setPreservesPitch(deck.audio, true);
    deck.url = url;
    deck.audio.src = url;
    deck.audio.playbackRate = Math.max(0.5, Math.min(2.0, this.settings.playbackRate || 1));
    deck.audio.load();
    this.bumpStemGeneration();
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      deck.audio.addEventListener('loadedmetadata', done, { once: true });
      setTimeout(done, 800);
    });
    if (savedPos > 0.05) {
      const dur = deck.audio.duration;
      deck.audio.currentTime = Number.isFinite(dur) && dur > 0 ? Math.min(savedPos, Math.max(0, dur - 0.25)) : savedPos;
    }
    if (wasPlaying) {
      await deck.audio.play().catch(() => {});
    }
  }

  /**
   * Pure frontend pitch fallback when FFmpeg librubberband isn't applicable (e.g. online streams):
   * Shifts pitch by semitones while resetting preservesPitch=true immediately when semitones == 0.
   */
  public applyPitchFallbackSemitones(semitones: number): void {
    const clamped = Math.max(-6, Math.min(6, semitones));
    this.pitchFallbackRatio = clamped === 0 ? 1 : Math.pow(2, clamped / 12);
    if (!this.decks) return;
    const baseRate = Math.max(0.5, Math.min(2.0, this.settings.playbackRate || 1));
    for (const d of this.decks) {
      setPreservesPitch(d.audio, clamped === 0);
      d.audio.playbackRate = Math.max(0.5, Math.min(2.0, baseRate * this.pitchFallbackRatio));
    }
  }

  private getActiveDeck(): DeckNodes | null {
    return this.decks ? this.decks[this.activeDeckIdx] : null;
  }

  private getStandbyDeck(): DeckNodes | null {
    return this.decks ? this.decks[this.activeDeckIdx === 0 ? 1 : 0] : null;
  }

  /**
   * Computes intrinsic DSP chain group delay (AudioWorklet quantum + DynamicsCompressor limiter lookahead).
   */
  public getDspChainLatencySec(): number {
    const sr = this.ctx?.sampleRate || 48000;
    const workletQuantumSec = 128 / sr; // ~2.67ms @ 48kHz
    const limiterLookaheadSec = 0.002; // 2ms attack/lookahead
    const masterFxTelemetry = this.masterEffectsDsp?.getLatestTelemetry?.();
    const extraFxSec = masterFxTelemetry && masterFxTelemetry.active ? Math.min(0.015, (masterFxTelemetry.latencyMs || 0) / 1000) : 0;
    return workletQuantumSec + limiterLookaheadSec + extraFxSec;
  }

  /**
   * Resolves the active per-device latency trim (ms), prioritizing remembered `deviceLatencyMap`
   * keyed by `outputDeviceId` or Bluetooth device label, falling back to `outputLatencyTrimMs`.
   */
  public getActiveDeviceLatencyTrimMs(): number {
    const devMap = this.settings.deviceLatencyMap;
    const sinkId = this.settings.outputDeviceId || 'default';
    if (devMap) {
      if (this.activeDeviceLabel && typeof devMap[this.activeDeviceLabel] === 'number') {
        return devMap[this.activeDeviceLabel];
      }
      if (typeof devMap[sinkId] === 'number') {
        return devMap[sinkId];
      }
    }
    return Number.isFinite(this.settings.outputLatencyTrimMs) ? Number(this.settings.outputLatencyTrimMs) : 0;
  }

  /**
   * Hardware-Level Acoustic Ear-Time Latency (`AudioContext.getOutputTimestamp()` + `baseLatency`
   * + `outputLatency` + DSP chain group delay + per-device Bluetooth offset - 10ms display lead).
   */
  public computeOutputLatencySec(): number {
    if (!this.ctx) {
      return computeAcousticOutputLatencySec({
        configuredLatencyHintSec: this.configuredLatencyHintSec,
        deviceUserTrimMs: this.getActiveDeviceLatencyTrimMs(),
      });
    }
    const ctx = this.ctx;
    const baseLat =
      typeof ctx.baseLatency === 'number' && Number.isFinite(ctx.baseLatency) && ctx.baseLatency >= 0
        ? Math.min(0.18, ctx.baseLatency)
        : 0.012;
    let measuredOutLat =
      typeof ctx.outputLatency === 'number' && Number.isFinite(ctx.outputLatency) && ctx.outputLatency > 0
        ? Math.min(0.22, ctx.outputLatency)
        : 0;
    // Anchor against live hardware DAC timestamp ONLY when `ctx.outputLatency` is unavailable (0).
    // CRITICAL (W3C Web Audio spec): `ctx.currentTime - ts.contextTime` ALREADY includes BOTH
    // `baseLatency + outputLatency`! We MUST subtract `baseLat` (never double-count `baseLat`) and
    // apply EMA smoothing so asynchronous hardware callback bursts never jitter lyrics frame-to-frame!
    if (measuredOutLat <= 0 && typeof ctx.getOutputTimestamp === 'function') {
      try {
        const ts = ctx.getOutputTimestamp();
        if (ts && typeof ts.contextTime === 'number' && ts.contextTime > 0 && ctx.currentTime > ts.contextTime) {
          const rawTotalDelta = ctx.currentTime - ts.contextTime;
          if (rawTotalDelta > 0.005 && rawTotalDelta < 0.35) {
            const clampedTotal = Math.max(baseLat, Math.min(0.22, rawTotalDelta));
            if (this.smoothedTimestampLatencySec < 0) {
              this.smoothedTimestampLatencySec = clampedTotal;
            } else {
              const deltaLat = clampedTotal - this.smoothedTimestampLatencySec;
              // Deadband +-2ms & calm EMA on Android absorb AAudio callback jitter so audible lyric clock never wobbles!
              if (Math.abs(deltaLat) > 0.002) {
                const alpha = this.isAndroidRuntime ? 0.015 : 0.04;
                this.smoothedTimestampLatencySec += deltaLat * alpha;
              }
            }
            measuredOutLat = Math.max(0.008, this.smoothedTimestampLatencySec - baseLat);
          }
        }
      } catch {
        // ignore unsupported timestamp query
      }
    }
    // In Chromium / Android WebView, `ctx.baseLatency` ALREADY absorbs part or all of `latencyHint`.
    // When `outputLatency` and `getOutputTimestamp()` are unavailable (0), NEVER double-count
    // `configuredLatencyHintSec` on top of `baseLatency` (which previously added 140ms + 140ms = 280ms lag!).
    const fallbackOutLat =
      measuredOutLat > 0
        ? measuredOutLat
        : Math.max(0.014, Math.min(0.075, this.configuredLatencyHintSec) - baseLat);
    // True-Sync v2.2: Include Chromium's `<audio> -> MediaElementAudioSourceNode` FIFO transfer latency
    // (~24ms desktop / ~32ms Android WebView) without ever double-counting `baseLat`!
    const mediaElementPipelineSec = this.decks ? (this.isAndroidRuntime ? 0.032 : 0.024) : 0;
    const total = computeAcousticOutputLatencySec({
      baseLatencySec: baseLat,
      outputLatencySec: fallbackOutLat,
      configuredLatencyHintSec: fallbackOutLat,
      dspChainLatencySec: this.getDspChainLatencySec() + mediaElementPipelineSec,
      deviceUserTrimMs: this.getActiveDeviceLatencyTrimMs(),
      displayLeadSec: 0.01,
    });
    this.cachedOutputLatencySec = total;
    return total;
  }

  public getCachedOutputLatencySec(): number {
    return this.cachedOutputLatencySec;
  }

  public getActiveDeviceKey(): string {
    return this.activeDeviceLabel || this.settings.outputDeviceId || 'default';
  }

  public getPlaybackEpoch(): number {
    return this.playbackEpoch;
  }

  /**
   * Synchronously prepares the engine for an incoming track switch BEFORE any async URL/metadata resolution:
   * - Advances `playbackEpoch` monotonically to match the store (preventing epoch divergence / backwards rewind!).
   * - Immediately stops the outgoing deck (unless crossfading) while preserving any pre-armed standby deck.
   * - Hard-snaps `playbackClock` to `startSec` so old-song timestamps NEVER leak into the new song's lyrics!
   */
  public beginTrackSwitch(
    targetEpoch: number,
    startSec = 0,
    durationSec = 0,
    keepOldForCrossfade = false
  ): number {
    const nextEpoch = Math.max(this.playbackEpoch + 1, targetEpoch);
    this.playbackEpoch = nextEpoch;
    this.clearAbLoop();
    if (this.pauseFadeTimer !== null) {
      clearTimeout(this.pauseFadeTimer);
      this.pauseFadeTimer = null;
    }
    this.playPauseFadeSeq += 1;
    this.pausingFadeOut = false;

    const active = this.getActiveDeck();
    if (active && !keepOldForCrossfade) {
      this.crossfadeInProgress = false;
      active.audio.pause();
      if (this.ctx) {
        const now = this.ctx.currentTime;
        active.gain.gain.cancelScheduledValues(now);
        active.gain.gain.setValueAtTime(0, now);
      }
    }

    const safeStart = Number.isFinite(startSec) && startSec >= 0 ? startSec : 0;
    const safeDur = Number.isFinite(durationSec) && durationSec >= 0 ? durationSec : 0;
    playbackClock.update(safeStart, safeDur, false, true);
    return nextEpoch;
  }

  public updateTrackMetadata(track: Track, coverUrl: string | null): void {
    this.updateMediaSessionMetadata(track, coverUrl);
  }

  public async loadAndPlay(params: {
    track: Track;
    url: string;
    startPositionSec?: number;
    autoPlay?: boolean;
    acousticProfile?: AcousticProfile | null;
    coverUrl?: string | null;
    useCrossfade?: boolean;
    expectedEpoch?: number;
    rethrowOnPlayError?: boolean;
  }): Promise<number> {
    this.ensureContext();
    if (this.calibratorActive) {
      this.stopCalibrationMetronome(false);
    }
    if (this.previewActive) {
      this.stopPreview(false);
    }

    // Keep engine playbackEpoch strictly synchronized with store's monotonic epoch (never rewinds!)
    if (typeof params.expectedEpoch === 'number' && params.expectedEpoch < this.playbackEpoch) {
      return this.playbackEpoch;
    }
    const epoch =
      typeof params.expectedEpoch === 'number'
        ? Math.max(this.playbackEpoch, params.expectedEpoch)
        : this.playbackEpoch + 1;
    this.playbackEpoch = epoch;
    this.clearAbLoop();

    const startPos = Math.max(0, params.startPositionSec ?? 0);
    const estDur = params.track.durationMs > 0 ? params.track.durationMs / 1000 : 0;
    playbackClock.update(startPos, estDur, false, true);

    // Check if Standby Deck B ALREADY pre-buffered this exact track & URL (instant <5ms switch!)
    const standby = this.getStandbyDeck();
    const canReuseStandby = Boolean(
      standby &&
        this.gaplessArmed &&
        standby.track?.trackId === params.track.trackId &&
        standby.url === params.url &&
        !standby.audio.error &&
        standby.audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        startPos <= 0.05
    );

    this.preloadedGaplessTrack = null;
    this.preloadedGaplessUrl = null;
    this.gaplessArmed = false;

    const ctx = this.ctx!;
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }
    // Check if superseded while resuming AudioContext
    if (epoch !== this.playbackEpoch) return epoch;

    // Trigger A4 procedural start ritual & update track Camelot key for harmonic foley
    const immersive = this.settings.immersive ?? DEFAULT_APP_SETTINGS.audio.immersive!;
    const hifiBypass = Boolean(this.settings.hifi?.enabled);
    this.ritualSynth?.setContextState({
      camelotKey: this.currentBeatGrid?.camelotKey ?? '8A',
      harmonicFoleyEnabled: immersive.ritual.harmonicFoleyEnabled,
      sleepBreath478Enabled: immersive.ritual.breathingSleepEnabled,
      hifiBypass,
    });
    if (params.autoPlay !== false && !hifiBypass && immersive.ritual.startMode !== 'off') {
      this.ritualSynth?.playStartRitual(immersive.ritual.startMode);
    }

    const oldDeck = this.getActiveDeck()!;
    const shouldCrossfade =
      Boolean(params.useCrossfade) &&
      this.settings.crossfadeEnabled &&
      this.settings.crossfadeSec > 0.2 &&
      oldDeck.track !== null &&
      !oldDeck.audio.paused &&
      params.autoPlay !== false;

    if (this.pauseFadeTimer !== null) {
      clearTimeout(this.pauseFadeTimer);
      this.pauseFadeTimer = null;
    }
    this.playPauseFadeSeq += 1;
    this.pausingFadeOut = false;

    const activatePreloadedStandby = (deck: DeckNodes) => {
      deck.track = params.track;
      deck.url = params.url;
      deck.epoch = epoch;
      deck.pendingSeekSec = null;
      this.pitchFallbackRatio = 1;
      setPreservesPitch(deck.audio, true);
      deck.audio.playbackRate = Math.max(0.5, Math.min(2.0, this.settings.playbackRate || 1));
      try {
        deck.audio.currentTime = 0;
      } catch {
        // ignore if already 0
      }
      const nowFilter = ctx.currentTime;
      deck.lowCut.frequency.cancelScheduledValues(nowFilter);
      deck.lowCut.frequency.setValueAtTime(20, nowFilter);
      deck.highCut.frequency.cancelScheduledValues(nowFilter);
      deck.highCut.frequency.setValueAtTime(20000, nowFilter);
      this.bumpStemGeneration();
    };

    if (shouldCrossfade) {
      if (this.playPauseFadeGain) {
        const nowFade = ctx.currentTime;
        this.playPauseFadeGain.gain.cancelScheduledValues(nowFade);
        this.playPauseFadeGain.gain.setTargetAtTime(1.0, nowFade, 0.025);
      }
      const nextIdx: 0 | 1 = this.activeDeckIdx === 0 ? 1 : 0;
      const newDeck = this.decks![nextIdx];
      this.activeDeckIdx = nextIdx;
      if (canReuseStandby && newDeck === standby) {
        activatePreloadedStandby(newDeck);
      } else {
        this.prepareDeck(newDeck, params.track, params.url, epoch, startPos);
      }
      this.applyReplayGain(params.acousticProfile ?? null);

      const now = ctx.currentTime;
      const fadeSec = Math.max(0.4, Math.min(10, this.settings.crossfadeSec));
      newDeck.gain.gain.cancelScheduledValues(now);
      newDeck.gain.gain.setValueAtTime(0.001, now);
      newDeck.gain.gain.linearRampToValueAtTime(1.0, now + fadeSec);

      oldDeck.gain.gain.cancelScheduledValues(now);
      oldDeck.gain.gain.setValueAtTime(oldDeck.gain.gain.value, now);
      oldDeck.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);

      const oldEpochSnapshot = oldDeck.epoch;
      setTimeout(() => {
        if (oldDeck.epoch === oldEpochSnapshot) {
          oldDeck.audio.pause();
          oldDeck.audio.currentTime = 0;
        }
      }, fadeSec * 1000 + 80);

      try {
        await newDeck.audio.play();
        if (epoch !== this.playbackEpoch) {
          newDeck.audio.pause();
          return epoch;
        }
        const liveDur = Number.isFinite(newDeck.audio.duration) && newDeck.audio.duration > 0 ? newDeck.audio.duration : estDur;
        playbackClock.update(newDeck.pendingSeekSec ?? (newDeck.audio.currentTime || startPos), liveDur, true, true, {
          playbackRate: Number.isFinite(newDeck.audio.playbackRate) && newDeck.audio.playbackRate > 0 ? newDeck.audio.playbackRate : 1,
          outputLatencySec: this.computeOutputLatencySec(),
        });
        this.soundscapeMixer?.setMusicPlaying(true);
        this.callbacks.onPlaybackStateChange(true);
      } catch (err) {
        if (epoch !== this.playbackEpoch) return epoch;
        this.soundscapeMixer?.setMusicPlaying(false);
        this.callbacks.onPlaybackStateChange(false);
        const name = err instanceof Error ? err.name : '';
        if (name !== 'AbortError') {
          this.callbacks.onError('音频流暂时无法播放，请重试或切换下一首', epoch);
        }
      }
    } else {
      let deck: DeckNodes;
      if (canReuseStandby && standby) {
        // Instant 0ms promotion of pre-buffered Standby Deck B!
        oldDeck.audio.pause();
        oldDeck.audio.currentTime = 0;
        oldDeck.gain.gain.cancelScheduledValues(ctx.currentTime);
        oldDeck.gain.gain.setValueAtTime(0, ctx.currentTime);
        this.activeDeckIdx = this.activeDeckIdx === 0 ? 1 : 0;
        deck = standby;
        activatePreloadedStandby(deck);
      } else {
        // Clean switch: immediately silence & stop BOTH decks before starting new epoch
        for (const d of this.decks!) {
          d.audio.pause();
          d.audio.currentTime = 0;
          d.gain.gain.cancelScheduledValues(ctx.currentTime);
          d.gain.gain.setValueAtTime(0, ctx.currentTime);
          d.pendingSeekSec = null;
        }
        const unusedStandby = this.getStandbyDeck();
        if (unusedStandby) {
          unusedStandby.track = null;
          unusedStandby.url = null;
          unusedStandby.epoch = 0;
        }
        deck = this.getActiveDeck()!;
        this.prepareDeck(deck, params.track, params.url, epoch, startPos, Boolean(params.rethrowOnPlayError));
      }
      this.applyReplayGain(params.acousticProfile ?? null);

      if (params.autoPlay !== false) {
        try {
          if (ctx.state !== 'running') {
            await ctx.resume().catch(() => {});
          }
          if (epoch !== this.playbackEpoch) return epoch;
          this.lastPlayStartWallMs = Date.now();
          const now = ctx.currentTime;
          deck.gain.gain.cancelScheduledValues(now);
          deck.gain.gain.setValueAtTime(1, now);
          this.scheduleFadeIn(now, 0.0, TRACK_START_FADE_IN_SEC);
          await deck.audio.play();
          deck.suppressErrorToast = false;
          if (epoch !== this.playbackEpoch) {
            deck.audio.pause();
            return epoch;
          }
          if (ctx.state !== 'running') {
            await ctx.resume().catch(() => {});
          }
          if (epoch !== this.playbackEpoch) return epoch;
          this.lastPlayStartWallMs = Date.now();
          // Smoothly finish musical fade-in & guarantee master gain is unmuted after play() resolves
          const postNow = ctx.currentTime;
          deck.gain.gain.cancelScheduledValues(postNow);
          deck.gain.gain.setValueAtTime(1, postNow);
          if (postNow - now > 0.03) {
            const curFade = this.holdFadeGain(postNow, 0.0);
            this.scheduleFadeIn(postNow, curFade, TRACK_START_FADE_IN_SEC);
          }
          if (this.masterGainNode && !this.settings.muted && this.masterGainNode.gain.value < 0.001 && this.settings.volume > 0) {
            this.masterGainNode.gain.cancelScheduledValues(postNow);
            this.masterGainNode.gain.setTargetAtTime(Math.max(0, Math.min(1, this.settings.volume)), postNow, 0.015);
          }
          const liveDur = Number.isFinite(deck.audio.duration) && deck.audio.duration > 0 ? deck.audio.duration : estDur;
          playbackClock.update(deck.pendingSeekSec ?? (deck.audio.currentTime || startPos), liveDur, true, true, {
            playbackRate: Number.isFinite(deck.audio.playbackRate) && deck.audio.playbackRate > 0 ? deck.audio.playbackRate : 1,
            outputLatencySec: this.computeOutputLatencySec(),
          });
          this.soundscapeMixer?.setMusicPlaying(true);
          this.callbacks.onPlaybackStateChange(true);
        } catch (err) {
          deck.suppressErrorToast = false;
          // CRITICAL: If superseded by a newer track switch (`epoch !== this.playbackEpoch`),
          // NEVER mute the deck or flip UI to paused — the newer epoch ALREADY owns this deck!
          if (epoch !== this.playbackEpoch) return epoch;
          deck.gain.gain.setValueAtTime(0, ctx.currentTime);
          this.soundscapeMixer?.setMusicPlaying(false);
          this.callbacks.onPlaybackStateChange(false);
          const name = err instanceof Error ? err.name : '';
          if (params.rethrowOnPlayError && name !== 'AbortError') {
            throw err;
          }
          if (name !== 'AbortError') {
            this.callbacks.onError('音频流暂时无法播放，请重试或切换下一首', epoch);
          }
        }
      } else {
        deck.gain.gain.setValueAtTime(1, ctx.currentTime);
        this.soundscapeMixer?.setMusicPlaying(false);
        this.callbacks.onPlaybackStateChange(false);
      }
    }

    this.updateMediaSessionMetadata(params.track, params.coverUrl ?? null);
    return epoch;
  }

  private prepareDeck(
    deck: DeckNodes,
    track: Track,
    url: string,
    epoch: number,
    startPositionSec: number,
    suppressErrorToast = false
  ): void {
    deck.track = track;
    deck.url = url;
    deck.epoch = epoch;
    deck.pendingSeekSec = startPositionSec > 0.05 ? startPositionSec : null;
    deck.suppressErrorToast = suppressErrorToast;
    this.pitchFallbackRatio = 1;
    setPreservesPitch(deck.audio, true);
    if (this.ctx) {
      const now = this.ctx.currentTime;
      deck.lowCut.frequency.cancelScheduledValues(now);
      deck.lowCut.frequency.setValueAtTime(20, now);
      deck.highCut.frequency.cancelScheduledValues(now);
      deck.highCut.frequency.setValueAtTime(20000, now);
    }
    deck.audio.src = url;
    deck.audio.playbackRate = Math.max(0.5, Math.min(2.0, this.settings.playbackRate || 1));
    deck.audio.load();
    this.bumpStemGeneration();
    if (startPositionSec > 0.05) {
      const seekOnce = () => {
        if (deck.epoch !== this.playbackEpoch) return;
        const dur = deck.audio.duration;
        const target =
          Number.isFinite(dur) && dur > 0
            ? Math.min(startPositionSec, Math.max(0, dur - 0.5))
            : startPositionSec;
        deck.audio.currentTime = target;
        deck.pendingSeekSec = null;
        playbackClock.update(target, Number.isFinite(dur) ? dur : 0, !deck.audio.paused && !deck.audio.ended, true);
      };
      deck.audio.addEventListener('loadedmetadata', seekOnce, { once: true });
    }
  }

  /**
   * Pre-arms standby Deck B with the next track for true 0ms Gapless album transition
   * (or four-state real-beat AutoMix 2.0 crossfade before track end).
   */
  public preloadNextTrack(
    nextTrack: Track | null,
    nextUrl: string | null,
    profile?: AcousticProfile | null,
    beatGrid?: TrackBeatGrid | null
  ): void {
    this.preloadedGaplessTrack = nextTrack;
    this.preloadedGaplessUrl = nextUrl;
    this.preloadedGaplessProfile = profile ?? null;
    this.preloadedBeatGrid = beatGrid ?? null;
    this.gaplessArmed = false;

    const standby = this.getStandbyDeck();
    if (!standby) return;
    if (!nextTrack || !nextUrl) {
      if (!this.crossfadeInProgress) {
        standby.track = null;
        standby.url = null;
        standby.epoch = 0;
        standby.pendingSeekSec = null;
      }
      return;
    }
    if (standby.url === nextUrl && standby.track?.trackId === nextTrack.trackId) {
      this.gaplessArmed = true;
      return;
    }
    standby.audio.pause();
    standby.track = nextTrack;
    standby.url = nextUrl;
    standby.epoch = -1; // Standby marker
    setPreservesPitch(standby.audio, true);
    standby.audio.src = nextUrl;
    standby.audio.playbackRate = Math.max(0.5, Math.min(2.0, this.settings.playbackRate || 1));
    standby.audio.load();
    this.gaplessArmed = true;
  }

  private isConsecutiveAlbumPair(a: Track | null, b: Track | null): boolean {
    if (!a || !b) return false;
    if (!a.album || a.album === '未知专辑' || a.album !== b.album) return false;
    if (a.discNumber === b.discNumber && b.trackNumber === a.trackNumber + 1 && a.trackNumber > 0) {
      return true;
    }
    return a.album === b.album && a.artist === b.artist;
  }

  private triggerGaplessOrCrossfadeHandoff(isGapless: boolean, plan?: AutomixTransitionPlan): void {
    if (this.crossfadeInProgress || !this.decks || !this.ctx || !this.preloadedGaplessTrack) return;
    const oldDeck = this.getActiveDeck()!;
    const nextIdx: 0 | 1 = this.activeDeckIdx === 0 ? 1 : 0;
    const nextDeck = this.decks[nextIdx];
    const nextTrack = this.preloadedGaplessTrack;
    const nextProfile = this.preloadedGaplessProfile;
    const nextBeatGrid = this.preloadedBeatGrid;

    this.crossfadeInProgress = true;
    const oldEpochSnapshot = oldDeck.epoch;
    const newEpoch = ++this.playbackEpoch;
    this.activeDeckIdx = nextIdx;
    nextDeck.epoch = newEpoch;
    nextDeck.audio.currentTime = plan ? Math.max(0, plan.entryOffsetSec) : 0;
    setPreservesPitch(nextDeck.audio, true);
    setPreservesPitch(oldDeck.audio, true);

    const now = this.ctx.currentTime;
    const baseRate = Math.max(0.5, Math.min(2.0, this.settings.playbackRate || 1));

    if (isGapless) {
      // Sample-tight 18ms micro-crossfade stitch at exact end eliminates DC click with 0ms silence gap!
      nextDeck.lowCut.frequency.setValueAtTime(20, now);
      oldDeck.lowCut.frequency.setValueAtTime(20, now);
      nextDeck.gain.gain.cancelScheduledValues(now);
      nextDeck.gain.gain.setValueAtTime(0.001, now);
      nextDeck.gain.gain.linearRampToValueAtTime(1.0, now + 0.018);

      oldDeck.gain.gain.cancelScheduledValues(now);
      oldDeck.gain.gain.setValueAtTime(1.0, now);
      oldDeck.gain.gain.linearRampToValueAtTime(0.0001, now + 0.022);
      setTimeout(() => {
        if (oldDeck.epoch === oldEpochSnapshot) {
          oldDeck.audio.pause();
          oldDeck.audio.currentTime = 0;
        }
        if (this.playbackEpoch === newEpoch) {
          this.crossfadeInProgress = false;
        }
      }, 60);
    } else if (plan && this.settings.autoMixEnabled) {
      this.lastAutomixPlan = plan;
      const fadeSec = Math.max(0.04, plan.durationSec);

      if (plan.strategy === 'beatCut') {
        // 40ms beat-snapped hard cut for hot openings or clashing keys
        nextDeck.lowCut.frequency.setValueAtTime(20, now);
        oldDeck.lowCut.frequency.setValueAtTime(20, now);
        nextDeck.gain.gain.cancelScheduledValues(now);
        nextDeck.gain.gain.setValueAtTime(0.001, now);
        nextDeck.gain.gain.linearRampToValueAtTime(1.0, now + 0.04);

        oldDeck.gain.gain.cancelScheduledValues(now);
        oldDeck.gain.gain.setValueAtTime(oldDeck.gain.gain.value, now);
        oldDeck.gain.gain.linearRampToValueAtTime(0.0001, now + 0.04);
      } else if (plan.strategy === 'bassSwap') {
        // True DJ Bass Swap using independent Deck A/B High-Pass BiquadFilterNodes + ±6% pitch-preserved tempo bend!
        const swapTime = now + fadeSec * plan.bassSwapAtFraction;
        nextDeck.lowCut.frequency.cancelScheduledValues(now);
        nextDeck.lowCut.frequency.setValueAtTime(240, now);
        nextDeck.lowCut.frequency.setValueAtTime(240, Math.max(now + 0.05, swapTime - 0.15));
        nextDeck.lowCut.frequency.exponentialRampToValueAtTime(20, swapTime + 0.25);

        oldDeck.lowCut.frequency.cancelScheduledValues(now);
        oldDeck.lowCut.frequency.setValueAtTime(20, now);
        oldDeck.lowCut.frequency.setValueAtTime(20, Math.max(now + 0.05, swapTime - 0.15));
        oldDeck.lowCut.frequency.exponentialRampToValueAtTime(260, swapTime + 0.25);

        nextDeck.gain.gain.cancelScheduledValues(now);
        nextDeck.gain.gain.setValueAtTime(0.001, now);
        nextDeck.gain.gain.linearRampToValueAtTime(1.0, now + fadeSec * 0.85);

        oldDeck.gain.gain.cancelScheduledValues(now);
        oldDeck.gain.gain.setValueAtTime(oldDeck.gain.gain.value, now);
        oldDeck.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);

        // Smooth ±6% tempo bend locked with preservesPitch = true
        oldDeck.audio.playbackRate = baseRate * plan.outgoingTempoTarget;
        nextDeck.audio.playbackRate = baseRate * plan.incomingTempoStart;
        const bendSteps = 10;
        for (let step = 1; step <= bendSteps; step++) {
          const frac = step / bendSteps;
          setTimeout(() => {
            if (nextDeck.epoch === newEpoch) {
              const rate = plan.incomingTempoStart + (1 - plan.incomingTempoStart) * frac;
              nextDeck.audio.playbackRate = Math.max(0.5, Math.min(2.0, baseRate * rate));
            }
          }, Math.round(fadeSec * 1000 * frac));
        }
      } else if (plan.strategy === 'tailRide') {
        // Outgoing track decays gently (<-1.5 dB/s); hold its natural reverb tail while incoming blooms cleanly
        nextDeck.lowCut.frequency.setValueAtTime(20, now);
        oldDeck.lowCut.frequency.setValueAtTime(20, now);
        nextDeck.gain.gain.cancelScheduledValues(now);
        nextDeck.gain.gain.setValueAtTime(0.001, now);
        nextDeck.gain.gain.linearRampToValueAtTime(1.0, now + fadeSec * 0.72);

        oldDeck.gain.gain.cancelScheduledValues(now);
        oldDeck.gain.gain.setValueAtTime(oldDeck.gain.gain.value, now);
        oldDeck.gain.gain.setValueAtTime(oldDeck.gain.gain.value * 0.85, now + fadeSec * 0.55);
        oldDeck.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
      } else {
        // plainBlend equal-power scaled by Camelot compatibility
        nextDeck.lowCut.frequency.setValueAtTime(20, now);
        oldDeck.lowCut.frequency.setValueAtTime(20, now);
        nextDeck.gain.gain.cancelScheduledValues(now);
        nextDeck.gain.gain.setValueAtTime(0.001, now);
        nextDeck.gain.gain.linearRampToValueAtTime(1.0, now + fadeSec);

        oldDeck.gain.gain.cancelScheduledValues(now);
        oldDeck.gain.gain.setValueAtTime(oldDeck.gain.gain.value, now);
        oldDeck.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
      }

      setTimeout(() => {
        if (oldDeck.epoch === oldEpochSnapshot) {
          oldDeck.audio.pause();
          oldDeck.audio.currentTime = 0;
          oldDeck.audio.playbackRate = baseRate;
          if (this.ctx) {
            oldDeck.lowCut.frequency.setValueAtTime(20, this.ctx.currentTime);
          }
        }
        if (this.playbackEpoch === newEpoch) {
          this.crossfadeInProgress = false;
        }
      }, fadeSec * 1000 + 100);
    } else {
      const fadeSec = Math.max(1.0, Math.min(8, this.settings.crossfadeSec));
      nextDeck.lowCut.frequency.setValueAtTime(20, now);
      oldDeck.lowCut.frequency.setValueAtTime(20, now);
      nextDeck.gain.gain.cancelScheduledValues(now);
      nextDeck.gain.gain.setValueAtTime(0.001, now);
      nextDeck.gain.gain.linearRampToValueAtTime(1.0, now + fadeSec);

      oldDeck.gain.gain.cancelScheduledValues(now);
      oldDeck.gain.gain.setValueAtTime(oldDeck.gain.gain.value, now);
      oldDeck.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
      setTimeout(() => {
        if (oldDeck.epoch === oldEpochSnapshot) {
          oldDeck.audio.pause();
          oldDeck.audio.currentTime = 0;
        }
        if (this.playbackEpoch === newEpoch) {
          this.crossfadeInProgress = false;
        }
      }, fadeSec * 1000 + 80);
    }

    this.currentBeatGrid = nextBeatGrid;
    this.applyReplayGain(nextProfile);
    this.preloadedGaplessTrack = null;
    this.preloadedGaplessUrl = null;
    this.preloadedBeatGrid = null;
    this.gaplessArmed = false;

    const startOffset = plan ? Math.max(0, plan.entryOffsetSec) : 0;
    const nextDur =
      Number.isFinite(nextDeck.audio.duration) && nextDeck.audio.duration > 0
        ? nextDeck.audio.duration
        : nextTrack.durationMs / 1000;
    playbackClock.update(startOffset, nextDur, true, true);

    void nextDeck.audio.play().then(() => {
      if (newEpoch !== this.playbackEpoch) {
        nextDeck.audio.pause();
        return;
      }
      this.soundscapeMixer?.setMusicPlaying(true);
      this.callbacks.onGaplessAdvanced(nextTrack, newEpoch);
      this.callbacks.onPlaybackStateChange(true);
    });
  }

  /**
   * Returns true ONLY when the active audio deck holds a healthy, error-free media source
   * for the expected track and can resume directly without re-resolving a fresh stream URL.
   */
  public canResumeCurrentDeck(expectedTrackId?: string | null): boolean {
    const deck = this.getActiveDeck();
    if (!deck || !deck.url) return false;
    if (expectedTrackId && deck.track?.trackId !== expectedTrackId) return false;
    if (deck.audio.error) return false;
    if (deck.audio.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) return false;
    if (deck.audio.readyState < HTMLMediaElement.HAVE_METADATA) return false;
    const dur = deck.audio.duration;
    return Number.isFinite(dur) && dur > 0;
  }

  private holdFadeGain(now: number, fallbackValue: number): number {
    const g = this.playPauseFadeGain?.gain;
    if (!g) return fallbackValue;
    const live = Number.isFinite(g.value) ? Math.max(0, Math.min(1, g.value)) : fallbackValue;
    const paramWithHold = g as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
    if (typeof paramWithHold.cancelAndHoldAtTime === 'function') {
      try {
        paramWithHold.cancelAndHoldAtTime(now);
        return live;
      } catch {
        // fall through to cancelScheduledValues + setValueAtTime
      }
    }
    g.cancelScheduledValues(now);
    g.setValueAtTime(live, now);
    return live;
  }

  private scheduleFadeIn(now: number, startFade: number, durationSec: number): void {
    const g = this.playPauseFadeGain?.gain;
    if (!g) return;
    const clampedStart = Math.max(0, Math.min(1, Number.isFinite(startFade) ? startFade : 0));
    const dur = Math.max(0.05, durationSec);
    const midGain = clampedStart + (1.0 - clampedStart) * 0.42;
    g.cancelScheduledValues(now);
    g.setValueAtTime(clampedStart, now);
    g.linearRampToValueAtTime(midGain, now + dur * 0.45);
    g.linearRampToValueAtTime(1.0, now + dur);
  }

  private scheduleFadeOut(now: number, startFade: number, durationSec: number): void {
    const g = this.playPauseFadeGain?.gain;
    if (!g) return;
    const clampedStart = Math.max(0.0005, Math.min(1, Number.isFinite(startFade) ? startFade : 1));
    const dur = Math.max(0.08, durationSec);
    const midGain = Math.max(0.0005, clampedStart * 0.28);
    const tailTime = Math.max(now + dur * 0.45, now + dur - 0.03);
    g.cancelScheduledValues(now);
    g.setValueAtTime(clampedStart, now);
    g.exponentialRampToValueAtTime(midGain, now + dur * 0.38);
    g.exponentialRampToValueAtTime(0.0005, tailTime);
    g.linearRampToValueAtTime(0.0, now + dur);
  }

  public async play(): Promise<boolean> {
    this.ensureContext();
    if (this.calibratorActive) this.stopCalibrationMetronome(false);
    if (this.previewActive) this.stopPreview(false);
    const ctx = this.ctx!;
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }
    const deck = this.getActiveDeck();
    if (!deck?.url || deck.audio.error || deck.audio.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) {
      return false;
    }
    if (deck.audio.ended) deck.audio.currentTime = 0;

    // Guarantee deck gain is restored cleanly even after interrupted crossfades/stops!
    if (this.pauseFadeTimer !== null) {
      clearTimeout(this.pauseFadeTimer);
      this.pauseFadeTimer = null;
    }
    const mySeq = ++this.playPauseFadeSeq;
    const wasFadingOut = this.pausingFadeOut;
    this.pausingFadeOut = false;
    this.lastPlayStartWallMs = Date.now();

    const now = ctx.currentTime;
    deck.gain.gain.cancelScheduledValues(now);
    deck.gain.gain.setValueAtTime(1, now);

    // Silky 480ms musical fade-in on Play / Resume (reverses seamlessly from mid-fade-out if rapidly toggled!)
    const startFade = wasFadingOut ? this.holdFadeGain(now, 0.0) : 0.0;
    this.scheduleFadeIn(now, startFade, PLAY_FADE_IN_SEC);

    try {
      await deck.audio.play();
      if (this.playPauseFadeSeq !== mySeq) return false;
      if (deck.audio.paused) return false;
      if (ctx.state !== 'running') {
        await ctx.resume().catch(() => {});
      }
      if (this.playPauseFadeSeq !== mySeq) return false;
      this.lastPlayStartWallMs = Date.now();
      const postNow = ctx.currentTime;
      deck.gain.gain.cancelScheduledValues(postNow);
      deck.gain.gain.setValueAtTime(1, postNow);
      // Only reschedule if audio.play() buffered noticeably; otherwise keep the smooth unbroken ramp running!
      if (postNow - now > 0.03) {
        const curFade = this.holdFadeGain(postNow, startFade);
        this.scheduleFadeIn(postNow, curFade, PLAY_FADE_IN_SEC);
      }
      if (this.masterGainNode && !this.settings.muted && this.masterGainNode.gain.value < 0.001 && this.settings.volume > 0) {
        this.masterGainNode.gain.cancelScheduledValues(postNow);
        this.masterGainNode.gain.setTargetAtTime(Math.max(0, Math.min(1, this.settings.volume)), postNow, 0.015);
      }
      this.soundscapeMixer?.setMusicPlaying(true);
      playbackClock.update(deck.audio.currentTime || 0, this.getDuration(), true, true, {
        playbackRate: Number.isFinite(deck.audio.playbackRate) && deck.audio.playbackRate > 0 ? deck.audio.playbackRate : 1,
        outputLatencySec: this.computeOutputLatencySec(),
      });
      this.callbacks.onPlaybackStateChange(true);
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
      this.updateMediaSessionPositionState(deck.audio.currentTime || 0, this.getDuration(), deck.audio.playbackRate || 1, true, true);
      return true;
    } catch {
      if (this.playPauseFadeSeq !== mySeq) return false;
      this.soundscapeMixer?.setMusicPlaying(false);
      this.callbacks.onPlaybackStateChange(false);
      return false;
    }
  }

  public pause(immediate = false): void {
    const deck = this.getActiveDeck();
    if (!deck) return;

    if (this.pauseFadeTimer !== null) {
      clearTimeout(this.pauseFadeTimer);
      this.pauseFadeTimer = null;
    }
    const mySeq = ++this.playPauseFadeSeq;

    // Silky 460ms musical fade-out to true 0.0 silence on Pause while UI play/pause icon updates in 0ms!
    if (!immediate && this.ctx && this.playPauseFadeGain && !deck.audio.paused && !deck.audio.ended) {
      this.pausingFadeOut = true;
      this.lastPlayStartWallMs = 0;
      const now = this.ctx.currentTime;
      const curFade = this.holdFadeGain(now, 1.0);
      this.scheduleFadeOut(now, curFade, PAUSE_FADE_OUT_SEC);

      this.soundscapeMixer?.setMusicPlaying(false);
      playbackClock.update(deck.audio.currentTime || 0, this.getDuration(), false);
      this.callbacks.onPlaybackStateChange(false);
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
      this.updateMediaSessionPositionState(deck.audio.currentTime || 0, this.getDuration(), deck.audio.playbackRate || 1, false, true);

      // Pause HTMLAudioElement 35ms AFTER gain hits exact 0.0 digital silence -> zero click/stutter!
      this.pauseFadeTimer = setTimeout(() => {
        this.pauseFadeTimer = null;
        if (this.playPauseFadeSeq !== mySeq) return;
        this.pausingFadeOut = false;
        deck.audio.pause();
        if (this.ctx && this.playPauseFadeGain) {
          const endNow = this.ctx.currentTime;
          this.playPauseFadeGain.gain.cancelScheduledValues(endNow);
          this.playPauseFadeGain.gain.setValueAtTime(0.0, endNow);
        }
      }, PAUSE_AUDIO_STOP_DELAY_MS);
      return;
    }

    this.pausingFadeOut = false;
    this.lastPlayStartWallMs = 0;
    deck.audio.pause();
    if (this.ctx && this.playPauseFadeGain) {
      const now = this.ctx.currentTime;
      this.playPauseFadeGain.gain.cancelScheduledValues(now);
      this.playPauseFadeGain.gain.setValueAtTime(1.0, now);
    }
    this.soundscapeMixer?.setMusicPlaying(false);
    playbackClock.update(deck.audio.currentTime || 0, this.getDuration(), false);
    this.callbacks.onPlaybackStateChange(false);
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    this.updateMediaSessionPositionState(deck.audio.currentTime || 0, this.getDuration(), deck.audio.playbackRate || 1, false, true);
  }

  public isPlaying(): boolean {
    const deck = this.getActiveDeck();
    return Boolean(deck && !deck.audio.paused && !deck.audio.ended && !this.pausingFadeOut);
  }

  public seek(positionSec: number): void {
    const deck = this.getActiveDeck();
    if (!deck) return;
    if (this.pausingFadeOut) {
      // Finalize pending pause fade-out immediately so deck.audio cannot keep advancing past the seek target.
      if (this.pauseFadeTimer !== null) {
        clearTimeout(this.pauseFadeTimer);
        this.pauseFadeTimer = null;
      }
      this.playPauseFadeSeq += 1;
      this.pausingFadeOut = false;
      deck.audio.pause();
      if (this.ctx && this.playPauseFadeGain) {
        const now = this.ctx.currentTime;
        this.playPauseFadeGain.gain.cancelScheduledValues(now);
        this.playPauseFadeGain.gain.setValueAtTime(0.0, now);
      }
    }
    const dur = deck.audio.duration;
    const clamped =
      Number.isFinite(dur) && dur > 0
        ? Math.max(0, Math.min(dur - 0.05, positionSec))
        : Math.max(0, positionSec);
    deck.pendingSeekSec = null;
    deck.audio.currentTime = clamped;
    this.bumpStemGeneration();
    const safeDur = Number.isFinite(dur) ? dur : 0;
    const isPlayingNow = !deck.audio.paused && !deck.audio.ended && !this.pausingFadeOut;
    playbackClock.update(clamped, safeDur, isPlayingNow, true, {
      playbackRate: Number.isFinite(deck.audio.playbackRate) && deck.audio.playbackRate > 0 ? deck.audio.playbackRate : 1,
      outputLatencySec: this.computeOutputLatencySec(),
    });
    this.callbacks.onTimeUpdate(clamped, safeDur);
    this.updateMediaSessionPositionState(clamped, safeDur, deck.audio.playbackRate || 1, isPlayingNow, true);
  }

  public getCurrentTime(): number {
    return this.getActiveDeck()?.audio.currentTime ?? 0;
  }

  public getDuration(): number {
    const d = this.getActiveDeck()?.audio.duration ?? 0;
    return Number.isFinite(d) ? d : 0;
  }

  public setAbLoop(a: number | null, b: number | null): void {
    this.loopA = a;
    this.loopB = b;
  }

  public clearAbLoop(): void {
    this.loopA = null;
    this.loopB = null;
  }

  public applySettings(next: AudioSettings): void {
    const prevDevice = this.settings.outputDeviceId;
    this.settings = { ...next };

    if (this.ctx && this.masterGainNode) {
      const now = this.ctx.currentTime;
      const targetVol = next.muted ? 0 : Math.max(0, Math.min(1, next.volume));
      this.masterGainNode.gain.cancelScheduledValues(now);
      this.masterGainNode.gain.setTargetAtTime(targetVol, now, 0.025);
    }

    if (this.eqFilters.length === EQ_FREQUENCIES.length && this.ctx) {
      const now = this.ctx.currentTime;
      this.eqFilters.forEach((f, idx) => {
        const val = next.eqEnabled ? Math.max(-12, Math.min(12, next.eqBands[idx] ?? 0)) : 0;
        f.gain.setTargetAtTime(val, now, 0.03);
      });
    }

    if (this.decks) {
      for (const d of this.decks) {
        d.audio.playbackRate = Math.max(
          0.5,
          Math.min(2.0, (next.playbackRate || 1) * this.pitchFallbackRatio)
        );
      }
    }

    // Sync StemMixer AudioWorklet gains & enable state
    this.pushStemConfigToWorklet();

    // Sync SoundscapeMixer (lazy-bootstrap AudioContext if user turns on ambient layers while idle!)
    const sc = next.soundscape ?? DEFAULT_APP_SETTINGS.audio.soundscape!;
    const hasAmbient = Object.values(sc.ambientMix).some((v) => Number(v) > 0.01);
    if (hasAmbient && !this.ctx) {
      this.ensureContext();
    }
    if (this.ctx && hasAmbient && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    this.soundscapeMixer?.applySettings(sc);
    this.syncImmersiveEngines();
    this.syncAndroidDryBypass();

    this.applyReplayGain(this.currentProfile);

    const nextDevice = next.outputDeviceId || 'default';
    if (nextDevice !== (prevDevice || 'default')) {
      void this.setOutputDevice(nextDevice);
    }
  }

  public applyReplayGain(profile: AcousticProfile | null): void {
    this.currentProfile = profile;
    if (!this.ctx || !this.replayGainNode) return;
    const now = this.ctx.currentTime;

    if (!this.settings.replayGainEnabled || !profile) {
      this.replayGainNode.gain.setTargetAtTime(1.0, now, 0.05);
      return;
    }

    const targetLufs = this.settings.targetLufs ?? -14;
    let deltaDb = targetLufs - profile.integratedLufs;
    // Prevent clipping against track true peak
    const maxSafeBoost = -0.5 - profile.truePeakDb;
    deltaDb = Math.max(-14, Math.min(12, Math.min(deltaDb, maxSafeBoost)));
    const linear = Math.pow(10, deltaDb / 20);
    this.replayGainNode.gain.setTargetAtTime(linear, now, 0.08);
  }

  /**
   * 10-second gentle sleep fade-out (no click/pop) then pauses cleanly and restores master gain.
   */
  public performSleepFadeOut(fadeSec = 10): void {
    if (!this.ctx || !this.masterGainNode) {
      this.pause();
      return;
    }
    const now = this.ctx.currentTime;
    const dur = Math.max(1, fadeSec);
    this.masterGainNode.gain.cancelScheduledValues(now);
    this.masterGainNode.gain.setValueAtTime(Math.max(0.001, this.masterGainNode.gain.value), now);
    this.masterGainNode.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    setTimeout(() => {
      this.pause();
      if (this.ctx && this.masterGainNode) {
        const target = this.settings.muted ? 0 : this.settings.volume;
        this.masterGainNode.gain.cancelScheduledValues(this.ctx.currentTime);
        this.masterGainNode.gain.setValueAtTime(target, this.ctx.currentTime);
      }
    }, dur * 1000 + 80);
  }

  /**
   * 15-second low-disruption AI candidate preview:
   * Gently ducks & pauses main track, plays preview snippet on isolated preview element,
   * and restores main track at its exact paused second when preview finishes or user exits!
   */
  public async startPreview(track: Track, url: string, durationSec = 15): Promise<void> {
    this.stopPreview(false);
    const active = this.getActiveDeck();
    this.mainWasPlayingBeforePreview = Boolean(active && !active.audio.paused);
    this.mainPositionBeforePreview = active?.audio.currentTime ?? 0;

    if (active && this.mainWasPlayingBeforePreview) {
      active.audio.pause();
      this.callbacks.onPlaybackStateChange(false);
    }

    const preview = new Audio();
    preview.crossOrigin = 'anonymous';
    preview.src = url;
    preview.volume = Math.max(0.15, Math.min(1, this.settings.volume * 0.9));
    this.previewAudio = preview;
    this.previewActive = true;

    let remaining = durationSec;
    this.callbacks.onPreviewStateChange?.(true, track, remaining);

    preview.addEventListener(
      'loadedmetadata',
      () => {
        if (Number.isFinite(preview.duration) && preview.duration > 30) {
          preview.currentTime = Math.min(preview.duration * 0.25, preview.duration - durationSec - 2);
        }
      },
      { once: true }
    );

    try {
      await preview.play();
    } catch {
      this.stopPreview(true);
      return;
    }

    this.previewTimer = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        this.stopPreview(true);
      } else {
        this.callbacks.onPreviewStateChange?.(true, track, remaining);
      }
    }, 1000);
  }

  public stopPreview(restoreMain = true): void {
    if (this.previewTimer) {
      clearInterval(this.previewTimer);
      this.previewTimer = null;
    }
    if (this.previewAudio) {
      this.previewAudio.pause();
      this.previewAudio.src = '';
      this.previewAudio = null;
    }
    const wasActive = this.previewActive;
    this.previewActive = false;
    if (wasActive) {
      this.callbacks.onPreviewStateChange?.(false, null, 0);
      if (restoreMain && this.mainWasPlayingBeforePreview) {
        const active = this.getActiveDeck();
        if (active) {
          active.audio.currentTime = this.mainPositionBeforePreview;
          void active.audio.play().then(() => this.callbacks.onPlaybackStateChange(true));
        }
      }
    }
  }

  public async setOutputDevice(deviceId: string): Promise<boolean> {
    const targetId = !deviceId || deviceId === 'default' ? 'default' : deviceId;
    const sinkTarget = targetId === 'default' ? '' : targetId;
    this.settings.outputDeviceId = targetId;

    // Also route preview audio deck if active
    if (this.previewAudio) {
      const previewSinkable = this.previewAudio as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
      if (typeof previewSinkable.setSinkId === 'function') {
        void previewSinkable.setSinkId(sinkTarget).catch(() => {});
      }
    }

    if (!this.ctx) {
      if (targetId === 'default') this.activeDeviceLabel = '';
      return true;
    }
    const sinkable = this.ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (typeof sinkable.setSinkId !== 'function') return false;
    try {
      await sinkable.setSinkId(sinkTarget);
      this.smoothedTimestampLatencySec = -1;
      if (targetId === 'default') {
        this.activeDeviceLabel = '';
      } else if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        const matched = devices.find((d) => d.kind === 'audiooutput' && d.deviceId === targetId);
        this.activeDeviceLabel = matched?.label?.trim() || '';
      }
      playbackClock.setOutputLatencySec(this.computeOutputLatencySec());
      return true;
    } catch {
      return false;
    }
  }

  private async recoverAudioDevice(): Promise<void> {
    if (!this.ctx) return;
    this.smoothedTimestampLatencySec = -1;
    if (this.ctx.state === 'suspended' && this.isPlaying()) {
      await this.ctx.resume().catch(() => {});
    }
    // Fall back cleanly to default device if selected sink vanished
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const exists = devices.some(
        (d) => d.kind === 'audiooutput' && d.deviceId === this.settings.outputDeviceId
      );
      if (!exists && this.settings.outputDeviceId !== 'default') {
        await this.setOutputDevice('default');
      }
    } catch {
      // ignore
    }
    playbackClock.setOutputLatencySec(this.computeOutputLatencySec());
  }

  private syncImmersiveEngines(): void {
    const imm = this.settings.immersive ?? DEFAULT_APP_SETTINGS.audio.immersive!;
    const masterFx = this.settings.masterFx ?? DEFAULT_APP_SETTINGS.audio.masterFx!;
    const hifiBypass = Boolean(this.settings.hifi?.enabled);
    const autoEqActive = Boolean(
      masterFx.autoEqEnabled && Array.isArray(masterFx.autoEqFilters) && masterFx.autoEqFilters.length > 0
    );
    const ddcDeviceActive = Boolean(masterFx.outputDevice && masterFx.outputDevice !== 'over_ear');
    const masterFxActive =
      masterFx.preset !== 'off' ||
      masterFx.convolverEnabled ||
      autoEqActive ||
      ddcDeviceActive ||
      masterFx.bassBoost > 0.005 ||
      masterFx.clarity > 0.005 ||
      Math.abs(masterFx.stereoWidth - 0.5) > 0.005 ||
      masterFx.tubeWarmth > 0.005 ||
      masterFx.crossfeed > 0.005 ||
      masterFx.surroundReverb > 0.005;
    const needsCtx =
      !hifiBypass &&
      (imm.binaural.enabled ||
        imm.chamber.mode !== 'off' ||
        imm.ritual.breathingSleepEnabled ||
        masterFxActive);
    if (needsCtx && !this.ctx) {
      this.ensureContext();
    }
    if (this.ctx && imm.ritual.breathingSleepEnabled && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    this.masterEffectsDsp?.update(masterFx, hifiBypass, this.settings.volume);
    this.binauralEngine?.updateConfig(
      {
        enabled: imm.binaural.enabled,
        preset: imm.binaural.preset,
        stageCoupled: imm.binaural.stageCoupled,
        customPositions: imm.binaural.customPositions,
      },
      hifiBypass
    );
    this.chamberDsp?.update({
      chamberId: imm.chamber.mode,
      distance: imm.chamber.distance,
      volume: this.settings.volume,
      hifiBypass,
    });
    this.chorusExpander?.updateConfig(
      imm.chorusExpander.enabled,
      imm.chorusExpander.intensity,
      hifiBypass
    );
    this.ritualSynth?.setContextState({
      camelotKey: this.currentBeatGrid?.camelotKey ?? '8A',
      harmonicFoleyEnabled: imm.ritual.harmonicFoleyEnabled,
      sleepBreath478Enabled: imm.ritual.breathingSleepEnabled,
      hifiBypass,
    });
  }

  /**
   * Android Zero-Overhead Direct Dry Audio Path:
   * When EQ / StemMixer / MasterFX / AcousticChamber / Binaural / Soundscape are all OFF,
   * bypass all 20+ intermediate Biquad/Convolver/Worklet/Compressor nodes on Android WebView
   * (`replayGain -> playPauseFadeGain -> analyser (pre-volume) -> masterGain -> destination`) so the
   * WebAudio real-time thread uses <15% CPU and NEVER starves/silences during heavy stage switches!
   */
  private syncAndroidDryBypass(): void {
    if (!this.isAndroidRuntime || !this.ctx || !this.replayGainNode || !this.playPauseFadeGain || !this.masterGainNode || !this.analyserNode || !this.limiterNode || !this.nativeStemBus || !this.soundscapeMixer) {
      return;
    }
    const imm = this.settings.immersive ?? DEFAULT_APP_SETTINGS.audio.immersive!;
    const masterFx = this.settings.masterFx ?? DEFAULT_APP_SETTINGS.audio.masterFx!;
    const sc = this.settings.soundscape ?? DEFAULT_APP_SETTINGS.audio.soundscape!;
    const stemEnabled = Boolean(this.settings.stemMixer?.enabled);
    const eqActive =
      Boolean(this.settings.eqEnabled) &&
      (this.settings.eqBands ?? []).some((b) => Math.abs(Number(b) || 0) > 0.05);
    const autoEqActive = Boolean(
      masterFx.autoEqEnabled && Array.isArray(masterFx.autoEqFilters) && masterFx.autoEqFilters.length > 0
    );
    const ddcDeviceActive = Boolean(masterFx.outputDevice && masterFx.outputDevice !== 'over_ear');
    const masterFxActive =
      masterFx.preset !== 'off' ||
      masterFx.convolverEnabled ||
      autoEqActive ||
      ddcDeviceActive ||
      masterFx.bassBoost > 0.005 ||
      masterFx.clarity > 0.005 ||
      Math.abs(masterFx.stereoWidth - 0.5) > 0.005 ||
      masterFx.tubeWarmth > 0.005 ||
      masterFx.crossfeed > 0.005 ||
      masterFx.surroundReverb > 0.005;
    const hasAmbient = Object.values(sc.ambientMix ?? {}).some((v) => Number(v) > 0.01);
    const anyDspActive =
      eqActive ||
      stemEnabled ||
      masterFxActive ||
      imm.binaural.enabled ||
      imm.chamber.mode !== 'off' ||
      imm.chorusExpander.enabled ||
      imm.ritual.breathingSleepEnabled ||
      hasAmbient;

    const wantBypass = !anyDspActive;
    if (wantBypass === this.androidDryBypassActive) return;

    try {
      this.replayGainNode.disconnect();
      this.playPauseFadeGain.disconnect();
      if (wantBypass) {
        this.replayGainNode.connect(this.playPauseFadeGain);
        this.playPauseFadeGain.connect(this.analyserNode);
      } else {
        this.replayGainNode.connect(this.nativeStemBus.input);
        this.playPauseFadeGain.connect(this.limiterNode);
      }
      this.androidDryBypassActive = wantBypass;
    } catch {
      // Keep previous safe graph if disconnect/connect threw on a torn-down context
    }
  }

  public setChorusEnergy(energy: number): void {
    this.chorusEnergy = Math.max(0, Math.min(1, energy));
    this.chorusExpander?.applyEnergy(this.chorusEnergy);
    this.binauralEngine?.setChorusEnergy(this.chorusEnergy);
  }

  public getCurrentChorusWidth(): number {
    return this.chorusExpander?.getCurrentWidth() ?? 1.0;
  }

  public setStageViewAngle(yawRad: number, pitchRad = 0): void {
    this.binauralEngine?.setStageViewAngle(yawRad, pitchRad);
  }

  public setUnderwaterSurfaced(surfaced: boolean): void {
    this.chamberDsp?.setSurfaced(surfaced);
  }

  public async loadCustomConvolverIr(
    rawBuffer: ArrayBuffer,
    fileName: string
  ): Promise<{ ok: boolean; name: string; durationSec: number; sampleRate: number }> {
    this.ensureContext();
    if (!this.masterEffectsDsp) {
      throw new Error('MasterEffectsDsp 未初始化');
    }
    const res = await this.masterEffectsDsp.loadCustomImpulseResponse(rawBuffer, fileName);
    this.syncImmersiveEngines();
    return res;
  }

  public clearCustomConvolverIr(): void {
    this.masterEffectsDsp?.clearCustomImpulseResponse();
  }

  public getCustomConvolverStatus(): { loaded: boolean; name: string | null } {
    return this.masterEffectsDsp?.getCustomIrStatus() ?? { loaded: false, name: null };
  }

  public subscribeMasterFxTelemetry(cb: (snap: MasterFxTelemetrySnapshot) => void): () => void {
    if (!this.masterEffectsDsp) {
      return () => undefined;
    }
    return this.masterEffectsDsp.subscribeTelemetry(cb);
  }

  public getMasterFxTelemetry(): MasterFxTelemetrySnapshot | null {
    return this.masterEffectsDsp?.getLatestTelemetry() ?? null;
  }

  public playHarmonicFoley(kind: 'fog_wipe' | 'pin_star' | 'cut_whoosh'): void {
    const imm = this.settings.immersive ?? DEFAULT_APP_SETTINGS.audio.immersive!;
    if (!imm.ritual.harmonicFoleyEnabled || this.settings.hifi?.enabled) return;
    if (!this.ctx) this.ensureContext();
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    this.ritualSynth?.playHarmonicFoley(kind);
  }

  public sampleStemEnergies(): StemEnergySnapshot {
    const m = this.sampleRealtimeMetrics();
    const stem = this.settings.stemMixer;
    const g = stem?.enabled ? stem.gains : { vocals: 1, drums: 1, bass: 1, other: 1 };
    return {
      vocals: Math.min(1, m.mid * 1.15 * g.vocals),
      drums: Math.min(1, (m.bass * 0.55 + m.treble * 0.45) * 1.2 * g.drums),
      bass: Math.min(1, m.bass * 1.25 * g.bass),
      other: Math.min(1, (m.mid * 0.45 + m.treble * 0.65) * 1.1 * g.other),
    };
  }

  public sampleRealtimeMetrics(): RealtimeAudioMetrics {
    if (!this.analyserNode || this.settings.muted || (typeof document !== 'undefined' && document.hidden)) {
      return {
        bass: 0,
        mid: 0,
        treble: 0,
        energy: 0,
        subBass: 0,
        bins: this.freqBins,
        sampleRate: this.ctx?.sampleRate ?? 48000,
        fftSize: this.analyserNode?.fftSize ?? this.freqBins.length * 2,
      };
    }
    this.analyserNode.getByteFrequencyData(this.freqBins);
    const sampleRate = this.ctx?.sampleRate ?? 48000;
    const fftSize = this.analyserNode.fftSize;
    const bands = computeFrequencyMappedBands(this.freqBins, sampleRate, fftSize);
    return {
      bass: bands.bass,
      mid: bands.mid,
      treble: bands.treble,
      energy: bands.energy,
      subBass: bands.subBass,
      bins: this.freqBins,
      sampleRate,
      fftSize,
    };
  }

  /**
   * Samples 3-band vocal acoustic energies (320-3200Hz vowel core, 1800-6800Hz consonant flux,
   * 45-145Hz kick drum gate) directly from the live WebAudio AnalyserNode for Web/Android
   * CORS-blocked live bypass vocal alignment (zero extra DSP nodes).
   */
  public sampleVocalBandEnergies(): { vocal: number; consonant: number; kick: number } | null {
    if (!this.analyserNode || !this.ctx || (typeof document !== 'undefined' && document.hidden)) {
      return null;
    }
    this.analyserNode.getByteFrequencyData(this.freqBins);
    const binHz = this.ctx.sampleRate / this.analyserNode.fftSize;
    const len = this.freqBins.length;
    if (!(binHz > 0) || len === 0) return null;

    const avgBand = (loHz: number, hiHz: number): number => {
      const i0 = Math.max(0, Math.min(len - 1, Math.floor(loHz / binHz)));
      const i1 = Math.max(i0 + 1, Math.min(len, Math.ceil(hiHz / binHz)));
      let sum = 0;
      for (let i = i0; i < i1; i++) {
        const v = this.freqBins[i] / 255;
        sum += v * v;
      }
      return Math.sqrt(sum / Math.max(1, i1 - i0));
    };

    return {
      kick: avgBand(45, 145),
      vocal: avgBand(320, 3200),
      consonant: avgBand(1800, 6800),
    };
  }

  /**
   * Lazily taps true L/R stereo time-domain waveforms from the post-limiter bus for
   * zero-latency XY Lissajous oscilloscope visualizers (zero overhead unless called).
   */
  public sampleStereoWaveforms(): { left: Float32Array; right: Float32Array } | null {
    if (!this.ctx || !this.limiterNode || (typeof document !== 'undefined' && document.hidden)) {
      return null;
    }
    if (!this.stereoSplitter || !this.analyserLeft || !this.analyserRight) {
      try {
        const splitter = this.ctx.createChannelSplitter(2);
        const aL = this.ctx.createAnalyser();
        const aR = this.ctx.createAnalyser();
        aL.fftSize = 1024;
        aR.fftSize = 1024;
        this.limiterNode.connect(splitter);
        splitter.connect(aL, 0);
        splitter.connect(aR, 1);
        this.stereoSplitter = splitter;
        this.analyserLeft = aL;
        this.analyserRight = aR;
      } catch {
        return null;
      }
    }
    this.analyserLeft.getFloatTimeDomainData(this.waveLeftBuf);
    this.analyserRight.getFloatTimeDomainData(this.waveRightBuf);
    let peak = 0;
    for (let i = 0; i < this.waveLeftBuf.length; i += 8) {
      const a = Math.abs(this.waveLeftBuf[i]);
      const b = Math.abs(this.waveRightBuf[i]);
      if (a > peak) peak = a;
      if (b > peak) peak = b;
    }
    if (peak < 0.0005) return null;
    return { left: this.waveLeftBuf, right: this.waveRightBuf };
  }

  private updateMediaSessionMetadata(track: Track, coverUrl: string | null): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    this.lastMediaSessionDuration = -1;
    this.lastMediaSessionSyncMs = 0;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork: coverUrl ? [{ src: coverUrl, sizes: '512x512', type: 'image/jpeg' }] : [],
      });
    } catch {
      // ignore
    }
  }

  /**
   * Syncs live playback position & duration to OS MediaSession (macOS Control Center
   * Now Playing / Touch Bar / Lock Screen, Windows SMTC, and Web browsers).
   */
  private updateMediaSessionPositionState(
    positionSec: number,
    durationSec: number,
    playbackRate: number,
    isPlaying: boolean,
    force = false
  ): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      const targetState = isPlaying ? 'playing' : 'paused';
      if (ms.playbackState !== targetState) {
        ms.playbackState = targetState;
      }
      if (typeof ms.setPositionState !== 'function') return;
      if (!Number.isFinite(durationSec) || durationSec <= 0) return;

      const safeRate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
      const safePos = Math.max(0, Math.min(durationSec, Number.isFinite(positionSec) ? positionSec : 0));
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const elapsedSec = Math.max(0, (nowMs - this.lastMediaSessionSyncMs) / 1000);
      const expectedPos =
        this.lastMediaSessionPlaying && this.lastMediaSessionPos >= 0
          ? this.lastMediaSessionPos + elapsedSec * (this.lastMediaSessionRate > 0 ? this.lastMediaSessionRate : 1)
          : this.lastMediaSessionPos;

      const needsSync =
        force ||
        this.lastMediaSessionSyncMs === 0 ||
        Math.abs(durationSec - this.lastMediaSessionDuration) >= 0.5 ||
        Math.abs(safeRate - this.lastMediaSessionRate) >= 0.01 ||
        this.lastMediaSessionPlaying !== isPlaying ||
        Math.abs(safePos - expectedPos) >= 1.5 ||
        elapsedSec >= 8;

      if (!needsSync) return;

      ms.setPositionState({
        duration: durationSec,
        playbackRate: safeRate,
        position: safePos,
      });
      this.lastMediaSessionSyncMs = nowMs;
      this.lastMediaSessionDuration = durationSec;
      this.lastMediaSessionPos = safePos;
      this.lastMediaSessionRate = safeRate;
      this.lastMediaSessionPlaying = isPlaying;
    } catch {
      // ignore unsupported MediaSession position state
    }
  }

  public bindMediaSessionActions(handlers: {
    onPlay: () => void;
    onPause: () => void;
    onPrev: () => void;
    onNext: () => void;
    onSeek: (sec: number) => void;
  }): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const safe = (action: MediaSessionAction, fn: MediaSessionActionHandler) => {
      try {
        ms.setActionHandler(action, fn);
      } catch {
        // unsupported action
      }
    };
    safe('play', () => handlers.onPlay());
    safe('pause', () => handlers.onPause());
    safe('previoustrack', () => handlers.onPrev());
    safe('nexttrack', () => handlers.onNext());
    safe('seekto', (details) => {
      if (typeof details.seekTime === 'number') handlers.onSeek(details.seekTime);
    });
  }

  private startClockLoop(): void {
    if (this.rafClock !== null) return;
    let lastEmit = 0;
    let lastFrameMs = performance.now();

    const tick = (now: number) => {
      this.rafClock = requestAnimationFrame(tick);
      const dtSec = Math.min(0.05, Math.max(0.001, (now - lastFrameMs) / 1000));
      lastFrameMs = now;
      this.binauralEngine?.tick(dtSec);
      this.ritualSynth?.tick(dtSec);
      const deck = this.getActiveDeck();
      if (!deck) return;
      // CRITICAL: While a track switch is mid-flight (`beginTrackSwitch` already bumped playbackEpoch),
      // NEVER leak the outgoing deck's stale timestamp (e.g. 185.4s of Song A) into playbackClock or lyrics!
      if (deck.epoch !== this.playbackEpoch) return;

      const rawCur = deck.audio.currentTime || 0;
      const cur = deck.pendingSeekSec !== null && rawCur < 0.05 ? deck.pendingSeekSec : rawCur;
      const dur = Number.isFinite(deck.audio.duration) && deck.audio.duration > 0
        ? deck.audio.duration
        : (deck.track?.durationMs ? deck.track.durationMs / 1000 : 0);
      const isPlayingNow = !deck.audio.paused && !deck.audio.ended && !this.pausingFadeOut;

      // Self-Healing Audio Watchdog:
      // 1. Auto-resume AudioContext if Android WebView momentarily suspended/interrupted it while playing.
      // 2. Restore playPauseFadeGain ONLY when truly playing (NEVER while pausingFadeOut!) and well past fade-in window.
      // 3. Detect silent audio freeze (>1.8s with zero currentTime progress while playing & buffered) and nudge recovery.
      if (isPlayingNow) {
        const wallNow = Date.now();
        if (this.lastPlayStartWallMs === 0) {
          this.lastPlayStartWallMs = wallNow;
        }
        if (this.ctx && this.ctx.state !== 'running' && wallNow - this.lastCtxResumeAttemptMs > 400) {
          this.lastCtxResumeAttemptMs = wallNow;
          void this.ctx.resume().catch(() => undefined);
        }
        if (
          this.ctx &&
          this.playPauseFadeGain &&
          !this.pausingFadeOut &&
          !this.crossfadeInProgress &&
          wallNow - this.lastPlayStartWallMs > 1200 &&
          this.playPauseFadeGain.gain.value < 0.08
        ) {
          const ctxNow = this.ctx.currentTime;
          const live = this.holdFadeGain(ctxNow, 0.001);
          this.playPauseFadeGain.gain.setValueAtTime(Math.max(0.001, live), ctxNow);
          this.playPauseFadeGain.gain.linearRampToValueAtTime(1.0, ctxNow + 0.06);
        }
        if (this.watchdogRetryEpoch !== deck.epoch) {
          this.watchdogRetryEpoch = deck.epoch;
          this.watchdogRetryCount = 0;
          this.lastWatchdogPosSec = cur;
          this.lastWatchdogMoveMs = wallNow;
        } else if (Math.abs(cur - this.lastWatchdogPosSec) > 0.03) {
          this.lastWatchdogPosSec = cur;
          this.lastWatchdogMoveMs = wallNow;
        } else if (
          this.isAndroidRuntime &&
          deck.audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
          wallNow - this.lastWatchdogMoveMs > 1800 &&
          this.watchdogRetryCount < 4
        ) {
          this.watchdogRetryCount += 1;
          this.lastWatchdogMoveMs = wallNow;
          if (this.ctx && this.ctx.state !== 'running') {
            void this.ctx.resume().catch(() => undefined);
          }
          try {
            deck.audio.currentTime = Math.max(0, cur + 0.01);
            void deck.audio.play().catch(() => undefined);
          } catch {
            // ignore transient seek/play lock
          }
        }
      } else {
        this.lastPlayStartWallMs = 0;
      }

      // Feed high-frequency zero-lag Acoustic Ear-Time Clock every frame (zero React re-renders!)
      // While pausingFadeOut is active, keep playbackClock cleanly frozen at the pause point instead of creeping during the 460ms fade-out tail.
      if (!this.pausingFadeOut) {
        const activeRate = Number.isFinite(deck.audio.playbackRate) && deck.audio.playbackRate > 0 ? deck.audio.playbackRate : 1;
        const outLatencySec = this.computeOutputLatencySec();
        // With Hi-Fi on, a silent deck must not pull the clock (and the lyrics) away from the external player's position
        if (isPlayingNow || !this.settings.hifi?.enabled) {
          playbackClock.update(cur, dur, isPlayingNow, false, {
            playbackRate: activeRate,
            outputLatencySec: outLatencySec,
          });
        }
      }

      // A-B Loop enforcement
      if (
        isPlayingNow &&
        this.loopA !== null &&
        this.loopB !== null &&
        this.loopB > this.loopA + 0.3 &&
        cur >= this.loopB
      ) {
        deck.audio.currentTime = this.loopA;
        const activeRate = Number.isFinite(deck.audio.playbackRate) && deck.audio.playbackRate > 0 ? deck.audio.playbackRate : 1;
        playbackClock.update(this.loopA, dur, isPlayingNow, true, {
          playbackRate: activeRate,
          outputLatencySec: this.computeOutputLatencySec(),
        });
      }

      // Gapless / Four-State AutoMix 2.0 / Crossfade lookahead scheduler
      if (
        dur > 2 &&
        isPlayingNow &&
        this.gaplessArmed &&
        this.preloadedGaplessTrack &&
        this.settings.playMode !== 'repeat_one' &&
        !this.crossfadeInProgress
      ) {
        const remaining = dur - cur;
        const consecutiveAlbum = this.isConsecutiveAlbumPair(deck.track, this.preloadedGaplessTrack);
        if (this.settings.gaplessEnabled && consecutiveAlbum && remaining <= 0.095) {
          this.triggerGaplessOrCrossfadeHandoff(true);
        } else if (!consecutiveAlbum && this.settings.autoMixEnabled) {
          const plan = planAutomixTransition({
            outgoing: this.currentBeatGrid,
            incoming: this.preloadedBeatGrid,
            outgoingDurationSec: dur,
            baseCrossfadeSec: Math.max(2.0, this.settings.crossfadeSec || 5.0),
          });
          if (remaining <= plan.triggerRemainingSec) {
            this.triggerGaplessOrCrossfadeHandoff(false, plan);
          }
        } else if (
          !consecutiveAlbum &&
          this.settings.crossfadeEnabled &&
          remaining <= Math.max(1.2, this.settings.crossfadeSec)
        ) {
          this.triggerGaplessOrCrossfadeHandoff(false);
        }
      }

      // Throttle React/Zustand progress-bar clock updates to 250ms (4Hz) —
      // all 3D/Canvas stage modes & discrete lyric transitions read playbackClock directly!
      if (now - lastEmit >= 250) {
        lastEmit = now;
        this.callbacks.onTimeUpdate(cur, dur);
        this.updateMediaSessionPositionState(cur, dur, deck.audio.playbackRate || 1, isPlayingNow, false);
      }
    };

    this.rafClock = requestAnimationFrame(tick);
  }

  /**
   * True-Sync v2.2 Same-Chain 120 BPM Calibration Metronome:
   * Synthesizes a 4-second (8 beats, 500ms period) 16-bit PCM WAV in memory and plays it looped
   * through the EXACT same `<audio> -> MediaElementAudioSourceNode -> EQ/DSP -> MasterGain -> Limiter -> setSinkId`
   * signal path as real music so Bluetooth / HDMI / DAC / DSP latency is measured with zero path mismatch!
   */
  public async startCalibrationMetronome(): Promise<{
    ok: boolean;
    beatPeriodMs: number;
    startAudioCtxTimeSec: number;
    getPhaseMs: () => number;
  }> {
    this.stopCalibrationMetronome(false);
    const mySeq = ++this.calibratorSeq;
    this.ensureContext();
    const ctx = this.ctx!;
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }
    if (mySeq !== this.calibratorSeq) {
      return { ok: false, beatPeriodMs: 500, startAudioCtxTimeSec: ctx.currentTime, getPhaseMs: () => 0 };
    }

    const activeDeck = this.getActiveDeck();
    this.mainWasPlayingBeforeCalibrator = Boolean(activeDeck && !activeDeck.audio.paused && !activeDeck.audio.ended);
    if (this.mainWasPlayingBeforeCalibrator) {
      this.pause(true);
    }

    // Build an exact 4.0s 120 BPM (500ms period) 48kHz mono 16-bit PCM WAV buffer with sharp woodblock clicks
    const sr = 48000;
    const beatPeriodMs = 500;
    const numBeats = 8;
    const totalSamples = Math.round((sr * beatPeriodMs * numBeats) / 1000);
    const dataBytes = totalSamples * 2;
    const wavBuf = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(wavBuf);
    const writeStr = (off: number, s: string) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, sr, true);
    view.setUint32(28, sr * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataBytes, true);

    const clickLenSamples = Math.round(sr * 0.036);
    for (let b = 0; b < numBeats; b++) {
      const startSample = Math.round((b * beatPeriodMs * sr) / 1000);
      const isDownbeat = b % 4 === 0;
      const f0 = isDownbeat ? 1180 : 880;
      const f1 = isDownbeat ? 620 : 460;
      const amp = isDownbeat ? 0.68 : 0.54;
      for (let k = 0; k < clickLenSamples && startSample + k < totalSamples; k++) {
        const t = k / sr;
        const attack = Math.min(1, k / (sr * 0.0012));
        const decay = Math.exp(-t / 0.0095);
        const freq = f0 + (f1 - f0) * Math.min(1, t / 0.02);
        const sample = (Math.sin(2 * Math.PI * freq * t) * 0.72 + Math.sin(2 * Math.PI * freq * 2.02 * t) * 0.28) * attack * decay * amp;
        const clamped = Math.max(-1, Math.min(1, sample));
        view.setInt16(44 + (startSample + k) * 2, Math.round(clamped * 32767), true);
      }
    }

    const blob = new Blob([wavBuf], { type: 'audio/wav' });
    const blobUrl = URL.createObjectURL(blob);
    this.calibratorBlobUrl = blobUrl;

    if (!this.calibratorAudio) {
      const audio = new Audio();
      audio.loop = true;
      audio.preload = 'auto';
      const source = ctx.createMediaElementSource(audio);
      const gain = ctx.createGain();
      gain.gain.value = 1;
      source.connect(gain);
      if (this.replayGainNode) {
        gain.connect(this.replayGainNode);
      } else {
        gain.connect(ctx.destination);
      }
      this.calibratorAudio = audio;
      this.calibratorSource = source;
      this.calibratorGain = gain;
    }

    const calAudio = this.calibratorAudio;
    // Ensure main chain gain is open while calibration click plays
    if (this.playPauseFadeGain) {
      const now = ctx.currentTime;
      this.playPauseFadeGain.gain.cancelScheduledValues(now);
      this.playPauseFadeGain.gain.setValueAtTime(1.0, now);
    }
    if (this.calibratorGain) {
      const now = ctx.currentTime;
      this.calibratorGain.gain.cancelScheduledValues(now);
      this.calibratorGain.gain.setValueAtTime(1.0, now);
    }
    calAudio.src = blobUrl;
    calAudio.currentTime = 0;

    try {
      await calAudio.play();
    } catch {
      if (mySeq === this.calibratorSeq) {
        this.stopCalibrationMetronome(true);
      }
      return {
        ok: false,
        beatPeriodMs,
        startAudioCtxTimeSec: ctx.currentTime,
        getPhaseMs: () => 0,
      };
    }

    // If cancelled or disposed while `calAudio.play()` was awaiting, tear down immediately so clicks NEVER leak!
    if (mySeq !== this.calibratorSeq) {
      try {
        calAudio.pause();
        calAudio.removeAttribute('src');
        calAudio.load();
      } catch {
        // ignore
      }
      if (this.calibratorBlobUrl === blobUrl) {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // ignore
        }
        this.calibratorBlobUrl = null;
      }
      return {
        ok: false,
        beatPeriodMs,
        startAudioCtxTimeSec: ctx.currentTime,
        getPhaseMs: () => 0,
      };
    }

    this.calibratorActive = true;
    const startAudioCtxTimeSec = ctx.currentTime;
    const getPhaseMs = (): number => {
      if (!this.calibratorActive || !this.calibratorAudio) return 0;
      const rawSec = this.calibratorAudio.currentTime || 0;
      const earSec = rawSec - this.computeOutputLatencySec();
      const rawPhase = (earSec * 1000) % beatPeriodMs;
      return rawPhase < 0 ? rawPhase + beatPeriodMs : rawPhase;
    };

    return {
      ok: true,
      beatPeriodMs,
      startAudioCtxTimeSec,
      getPhaseMs,
    };
  }

  public stopCalibrationMetronome(restoreMain = true): void {
    this.calibratorSeq += 1;
    const wasActive = this.calibratorActive;
    this.calibratorActive = false;
    if (this.calibratorAudio) {
      try {
        this.calibratorAudio.pause();
        this.calibratorAudio.removeAttribute('src');
        this.calibratorAudio.load();
      } catch {
        // ignore cleanup error
      }
    }
    if (this.calibratorBlobUrl) {
      try {
        URL.revokeObjectURL(this.calibratorBlobUrl);
      } catch {
        // ignore
      }
      this.calibratorBlobUrl = null;
    }
    if (wasActive && restoreMain && this.mainWasPlayingBeforeCalibrator) {
      this.mainWasPlayingBeforeCalibrator = false;
      void this.play();
    } else {
      this.mainWasPlayingBeforeCalibrator = false;
    }
  }

  public dispose(): void {
    this.stopCalibrationMetronome(false);
    try {
      this.calibratorSource?.disconnect();
      this.calibratorGain?.disconnect();
    } catch {
      // ignore
    }
    this.calibratorAudio = null;
    this.calibratorSource = null;
    this.calibratorGain = null;
    if (this.rafClock !== null) cancelAnimationFrame(this.rafClock);
    if (this.pauseFadeTimer !== null) {
      clearTimeout(this.pauseFadeTimer);
      this.pauseFadeTimer = null;
    }
    this.playPauseFadeSeq += 1;
    this.pausingFadeOut = false;
    if (this.stageAngleHandler && typeof window !== 'undefined') {
      window.removeEventListener('meloharbor:stageViewAngle', this.stageAngleHandler);
      this.stageAngleHandler = null;
    }
    this.stopPreview(false);
    this.soundscapeMixer?.dispose();
    this.soundscapeMixer = null;
    this.masterEffectsDsp?.dispose();
    this.masterEffectsDsp = null;
    this.binauralEngine?.dispose();
    this.binauralEngine = null;
    this.chamberDsp?.dispose();
    this.chamberDsp = null;
    this.chorusExpander?.dispose();
    this.chorusExpander = null;
    this.ritualSynth?.dispose();
    this.ritualSynth = null;
    this.nativeStemBus?.dispose();
    this.nativeStemBus = null;
    try {
      this.stereoSplitter?.disconnect();
    } catch {
      // ignore disconnect errors during teardown
    }
    this.stereoSplitter = null;
    this.analyserLeft = null;
    this.analyserRight = null;
    this.analyserNode = null;
    this.limiterNode = null;
    if (activeEngineSingleton === this) {
      activeEngineSingleton = null;
    }
    if (this.decks) {
      for (const d of this.decks) {
        d.audio.pause();
        d.audio.src = '';
      }
    }
    void this.ctx?.close();
    this.ctx = null;
    this.decks = null;
  }
}
