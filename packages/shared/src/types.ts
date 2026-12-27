// SPDX-License-Identifier: GPL-3.0-only

import type { BuiltinStageModeId, StageModeTuning } from './stage-modes.js';
import type {
  AcousticChamberId,
  BackgroundLayerId,
  BinauralPresetId,
  LyricLayerId,
  RitualStartMode,
  SpatialStemKey,
} from './stage-layers.js';

export type TrackSource = 'local' | 'netease' | 'kugou' | 'qq' | 'qishui' | 'navidrome' | 'mod';
export type ProviderId = 'netease' | 'kugou' | 'qq' | 'qishui' | 'navidrome';

export type PlayabilityState =
  | 'playable'
  | 'trial_only'
  | 'vip_required'
  | 'missing_file'
  | 'unavailable';

export interface AudioSpec {
  codec: string;
  container?: string;
  bitDepth?: number;
  sampleRate?: number;
  bitrate?: number; // bps
  channels?: number;
  lossless: boolean;
}

export interface Track {
  trackId: string;
  source: TrackSource;
  nativeId: string;
  filePath: string | null;
  contentFingerprint: string | null;
  dedupeKey: string;
  title: string;
  artist: string;
  album: string;
  discNumber: number;
  trackNumber: number;
  durationMs: number;
  audioSpec: AudioSpec;
  coverCacheKey: string | null;
  lyricRef: string | null;
  playability: PlayabilityState;
  playabilityReason?: string | null;
  externalUrl?: string | null;
  isFavorite: boolean;
  addedAt: string;
  deletedAt?: string | null;
  folderPath?: string | null;
  localLosslessMatchId?: string | null;
  providerMeta?: Record<string, unknown> | null;
}

export type PlaylistKind = 'favorites' | 'custom' | 'provider_synced';

export interface Playlist {
  playlistId: string;
  kind: PlaylistKind;
  provider: TrackSource;
  providerPlaylistId: string | null;
  name: string;
  description?: string | null;
  coverOverride: string | null;
  isPrivate: boolean;
  trackCount: number;
  updatedAt: string;
  deletedAt?: string | null;
}

export type QueueOrigin = 'manual' | 'playlist' | 'ai_single' | 'ai_journey';

export interface QueueItem {
  queueItemId: string;
  trackId: string;
  position: number;
  origin: QueueOrigin;
  aiProposalId: string | null;
  track?: Track;
}

export interface AcousticProfile {
  trackId: string;
  integratedLufs: number;
  truePeakDb: number;
  bpm: number;
  energy: number; // 0..1
  vocalness: number; // 0..1
  brightness: number; // 0..1
  moodTags: string[];
  analyzedAt: string;
}

export type SceneId = 'startide' | 'silk' | 'darkroom' | 'harbor';
export type StartidePreset = BuiltinStageModeId;
export type StageLayout = 'panoramic' | 'vinyl';
export type SpatialInteractionMode = 'split' | 'linked' | 'particles_only';
export type QualityTier = 'ultra' | 'balanced' | 'eco' | 'still';
export type BeatFxMode = 'off' | 'analyzed_only' | 'auto_analyze';
export type StemPresetId = 'original' | 'ktv' | 'vocals_only' | 'rhythm_only' | 'custom';
export type ReverbRoomId = 'off' | 'vinyl_studio' | 'harbor_hall' | 'vinyl_lounge' | 'concert_hall';
export type AmbientSoundId = 'rain' | 'waves' | 'fireplace' | 'night_wind' | 'vinyl_crackle';
export type SoundscapeRecipeId = 'rainy_monologue' | 'deep_pomodoro' | 'harbor_sleep';

export interface TrackBeatGrid {
  trackId: string;
  bpm: number;
  confidence: number; // 0..1
  beats: number[]; // seconds
  downbeats: number[]; // seconds
  drumOnsets?: number[]; // seconds
  outroSlopeDbPerSec: number; // dB/s (<-1.5 triggers tailRide)
  introSilenceSec: number;
  chromaProfile: number[]; // 12 pitch classes C..B
  musicalKey: string;
  camelotKey: string; // e.g., '8A', '11B'
  decoderUsed: 'wav_ts' | 'ffmpeg_pipe' | 'renderer_offline' | 'heuristic';
  engineUsed: 'ts_spectral_flux' | 'onnx_beat_net';
  analyzedAt: string;
}

export interface StemGains {
  vocals: number; // 0..1.5
  drums: number; // 0..1.5
  bass: number; // 0..1.5
  other: number; // 0..1.5
}

export interface StemMixerSettings {
  enabled: boolean;
  preset: StemPresetId;
  gains: StemGains;
  pitchSemitones: number; // -6..+6
  useOnnxDemucs: boolean;
}

export interface SoundscapeSettings {
  reverbRoom: ReverbRoomId;
  reverbWet: number; // 0..0.85
  ambientMix: Record<AmbientSoundId, number>; // 0..1
  keepAmbientOnPause: boolean;
  activeRecipe: SoundscapeRecipeId | null;
  pomodoroEndsAtMs?: number | null;
}

export interface HiFiSettings {
  enabled: boolean;
  mpvPath: string;
  exclusiveMode: boolean;
  audioDevice: string;
}

export interface HiFiRuntimeStatus {
  available: boolean;
  active: boolean;
  mpvPath: string | null;
  mpvVersion: string | null;
  exclusiveActive: boolean;
  sampleRate?: number;
  bitDepth?: number;
  codec?: string;
  deviceLabel?: string;
  lastError?: string | null;
}

export interface OnnxModelStatus {
  id: 'beat_key_onnx' | 'demucs_stem_onnx';
  name: string;
  license: string;
  sizeMb: number;
  installed: boolean;
  sha256Expected: string;
  localPath?: string | null;
  description: string;
}

export interface AudioAnalysisRuntimeStatus {
  ffmpegPath: string | null;
  ffmpegVersion: string | null;
  hasRubberband: boolean;
  workerActive: boolean;
  rssMb: number;
  queuedJobs: number;
  models: OnnxModelStatus[];
}

export interface AiEnvironmentAction {
  scene?: SceneId;
  stageMode?: StartidePreset;
  reverbRoom?: ReverbRoomId;
  reverbWet?: number;
  ambientMix?: Partial<Record<AmbientSoundId, number>>;
  recipe?: SoundscapeRecipeId;
  sleepTimerMinutes?: number;
  summaryLabel: string;
}
export type BackdropType =
  | 'builtin_harbor'
  | 'builtin_video'
  | 'image'
  | 'video'
  | 'wallpaper_engine';

export type PlayMode = 'sequence' | 'repeat_all' | 'repeat_one' | 'shuffle';

export type EqPresetId =
  | 'flat'
  | 'harbor_warm'
  | 'vocal_air'
  | 'midnight_bass'
  | 'acoustic_live'
  | 'custom';

export interface PlayHistoryEntry {
  id: number;
  trackId: string;
  sceneUsed: SceneId;
  playedAt: string;
  listenedMs: number;
  track?: Track;
}

export interface ListeningLogSummary {
  totalListenedMs: number;
  totalPlays: number;
  lateNightPlays: number; // 22:00 - 05:00
  favoriteScene: SceneId;
  recentDaysMs: Array<{ date: string; listenedMs: number }>;
  topTracks: Array<{ track: Track; playCount: number; listenedMs: number }>;
}

export type StageArchitecture = 'preset' | 'layered_mix';
export type StageChromeStyle = 'classic_bar' | 'cinema_dock' | 'minimal_pill';

export interface ImmersiveAudioSettings {
  binaural: {
    enabled: boolean;
    preset: BinauralPresetId;
    stageCoupled: boolean;
    customPositions?: Partial<Record<SpatialStemKey, { x: number; z: number }>>;
  };
  chamber: {
    mode: AcousticChamberId;
    distance: number; // 0..1
  };
  chorusExpander: {
    enabled: boolean;
    intensity: number; // 0..1
  };
  ritual: {
    startMode: RitualStartMode;
    breathingSleepEnabled: boolean;
    harmonicFoleyEnabled: boolean;
  };
}

export type LyricFontCategory = 'handwriting' | 'serif' | 'sans' | 'display' | 'mono';

export interface CustomLyricFont {
  /** Unique custom font identifier prefixed with `custom_` */
  id: `custom_${string}`;
  /** User-facing font display name (typically filename without extension) */
  name: string;
  /** Registered CSS FontFace family token (e.g. `AuruneCustom_xxx`) */
  familyName: string;
  /** Full CSS font-family stack with graceful CJK/Latin fallbacks */
  cssFamily: string;
  /** Lowercase file format: ttf | otf | woff | woff2 */
  format?: string;
  /** File byte size for UI display */
  sizeBytes?: number;
  /** Optional inline Data URL fallback when IndexedDB is unavailable */
  dataUrl?: string;
  /** Epoch ms timestamp when imported */
  addedAt: number;
}

export type BuiltinLyricFontFamily =
  | 'system_sans'
  | 'editorial_serif'
  | 'kaiti_calligraphy'
  | 'fangsong_poetic'
  | 'rounded_soft'
  | 'heiti_bold'
  | 'mono_studio'
  // 26 newly added curated fonts (incl. 10 handwriting / calligraphy styles)
  | 'xingkai_brush'
  | 'shuti_flowing'
  | 'lishu_ancient'
  | 'huawen_kaiti'
  | 'yaoti_brush'
  | 'ink_free_script'
  | 'segoe_script_flow'
  | 'gabriola_poetic'
  | 'bradley_notebook'
  | 'mv_boli_casual'
  | 'xinwei_stele'
  | 'huawen_songti'
  | 'nsimsun_classic'
  | 'georgia_cinema'
  | 'palatino_literary'
  | 'cambria_magazine'
  | 'dengxian_clean'
  | 'dengxian_light'
  | 'yahei_light'
  | 'century_avant'
  | 'hupo_vintage'
  | 'caiyun_outline'
  | 'bahnschrift_poster'
  | 'impact_billboard'
  | 'cascadia_code'
  | 'courier_typewriter';

export type LyricFontFamily = BuiltinLyricFontFamily | `custom_${string}`;

export type EditorialWatermarkStyle = 'contrast_outline' | 'classic_subtle' | 'hidden';

export type AdaptiveEmotionKind = 'serene' | 'melancholic' | 'warm' | 'energetic' | 'euphoric';

export interface AdaptiveMusicMotionProfile {
  emotionKind: AdaptiveEmotionKind;
  emotionLabel: string;
  motionScale: number; // 0.48..1.65 multiplier on stage/particle animation speed
  pulseScale: number; // 0.55..1.55 multiplier on bass/beat breathing amplitude
  swayScale: number; // 0.60..1.45 multiplier on orbital/wave sway fluidity
  bpmUsed: number;
}

export type RhythmAnalysisSource = 'audio_dsp' | 'lyrics_cadence' | 'metadata_heuristic';

export interface TrackRhythmEmotionVerdict extends AdaptiveMusicMotionProfile {
  trackId: string;
  rhythmLabel: string; // e.g., '舒缓慢板 · 72 BPM', '劲爽快板 · 132 BPM'
  energyUsed: number; // 0..1
  brightnessUsed: number; // 0..1
  tempoHz: number; // bpm / 60
  source: RhythmAnalysisSource;
  confidence: number; // 0..1
  analyzedAt: number;
}

export interface VisualSettings {
  scene: SceneId;
  startidePreset: StartidePreset;
  stageArchitecture?: StageArchitecture;
  backgroundLayerId?: BackgroundLayerId;
  lyricLayerId?: LyricLayerId;
  stageChromeStyle?: StageChromeStyle;
  dockCollapsed?: boolean;
  showUpNextToast?: boolean;
  showBottomMiniLyric?: boolean;
  showStageHudTag?: boolean;
  stageLayout: StageLayout;
  interactionMode: SpatialInteractionMode;
  particlesEnabled?: boolean;
  overlayParticlesOnCustom: boolean;
  backdropType: BackdropType;
  backdropPath: string;
  backdropFocusX: number; // 0..1
  backdropFocusY: number; // 0..1
  backdropBrightness?: number; // 0.3..1.4 (default 1.0)
  backdropContrast?: number; // 0.6..1.5 (default 1.0)
  backdropSaturation?: number; // 0..1.8 (default 1.0)
  backdropBlur?: number; // 0..28 px (default 0)
  backdropScale?: number; // 1.0..1.5 (default 1.0)
  portraitBlurFill: boolean;
  motion: number; // 0..1.5
  dim: number; // 0.05..0.85
  lyricSize: number; // 28..140
  lyricFontFamily?: LyricFontFamily;
  /** User-imported custom fonts (.ttf/.otf/.woff/.woff2); binaries persisted in IndexedDB. */
  customFonts?: CustomLyricFont[];
  editorialWatermarkStyle?: EditorialWatermarkStyle;
  showNextLine: boolean;
  showTranslation: boolean;
  showRomaji: boolean;
  lyricOffsetMs: number;
  spark: boolean;
  glassDispersion: boolean;
  adaptiveSmoke: boolean;
  adaptiveCoverAccent?: boolean;
  weatherSyncEnabled?: boolean;
  chorusIgnitionEnabled?: boolean;
  rhythmEmotionMotionEnabled?: boolean; // Default true: auto-adapt particle & stage animation pace to music rhythm & emotion
  beatFxMode?: BeatFxMode;
  randomModePerSong?: boolean;
  /** 场景库：收藏的场景 id */
  favoriteScenes?: string[];
  /** 场景库：最近用过的场景 id，最新的在前 */
  recentScenes?: string[];
  /** 每歌随机的范围；空 = 当前这一类舞台的全部场景 */
  randomScenePool?: string[];
  /** Auto-select matching stage mode & theme accent per song based on BPM, rhythm, energy & emotion. */
  autoStageMatch?: boolean;
  aiThemeEnabled?: boolean;
  modeTunings?: Partial<Record<string, Partial<StageModeTuning>>>;
  themeAccent: string; // Default Black-Gold '#e6c37a', customizable by user
  glassOpacity: number; // 0..0.45 transparent glass tint opacity
  glassBlur: number; // 0..40 px glass optical blur
  playerBarWidthPct?: number; // 58..96 bottom player dock width percentage (default 82)
  qualityTier: QualityTier;
  autoQualityTier: boolean;
  recordShelf3D: boolean;
  autoHideControlsSec: number;
}

export type FlagshipMasterFxPresetId =
  | 'aurune_dome_atmos'
  | 'aurune_harman_lab'
  | 'aurune_stage_x'
  | 'aurune_viper_pro'
  | 'aurune_aurora_orbit'
  | 'aurune_velvet_vocal'
  | 'aurune_midnight_ref'
  | 'aurune_speaker_max';

export type LegacyMasterFxPresetId =
  | 'cinema_surround'
  | 'pulse_bass'
  | 'harman_target'
  | 'class_a_tube'
  | 'bs2b_studio'
  | 'aurune_prism_master'
  | 'aurune_celestial_dome'
  | 'aurune_grand_hall'
  | 'aurune_reference_curve';

export type MasterFxPresetId =
  | 'off'
  | FlagshipMasterFxPresetId
  | LegacyMasterFxPresetId
  | 'custom';

export type OutputDeviceProfileId =
  | 'in_ear'
  | 'over_ear'
  | 'laptop_speaker'
  | 'phone_speaker'
  | 'desktop_monitors'
  | 'car_audio';

export type SpatialEngineMode =
  | 'off'
  | 'dome_714_brir'
  | 'stage_51_ooh'
  | 'grand_hall_ir'
  | 'aurora_3d_orbit'
  | 'velvet_vocal_stage'
  | 'bs2b_nearfield'
  | 'diff_haas'
  | 'speaker_xtc';

export interface ParametricFilterBand {
  type: 'peaking' | 'lowshelf' | 'highshelf' | 'highpass' | 'lowpass';
  freqHz: number;
  gainDb: number;
  q: number;
}

export interface MultibandBandDynamics {
  thresholdDb: number; // -36..0 dB
  ratio: number;       // 1..8
  attackMs: number;    // 1..60 ms
  releaseMs: number;   // 20..400 ms
  gainDb: number;      // -6..+6 dB
}

export interface MasterFxAdvancedParams {
  /** Enable Clari-Fi automatic >14kHz lossy audio high-frequency reconstruction (0..1) */
  clariFiAmount: number;
  /** Bipolar transient shaper attack boost/cut (-0.5..+1.0) */
  transientAttack: number;
  /** Bipolar transient shaper sustain control (-0.5..+0.5) */
  transientSustain: number;
  /** Dynamic Sub (<110Hz) kick punch shaper (0..1) */
  bassPunch?: number;
  /** Dynamic 5.5-8.5kHz de-esser strength (0..1) */
  deEsserAmount: number;
  /** Mid-channel 1-4kHz vocal foreground clarity lift (0..1) */
  vocalFocus: number;
  /** Dynamic 180-350Hz anti-mud suppression strength (0..1) */
  mudControl: number;
  /** Virtual 7.1.4 height elevation / out-of-head spatial depth (0..1) */
  spatialHeight: number;
  /** Differential Haas micro-delay surround width (0..1) */
  diffSurround: number;
  /** ISO 226 volume-coupled equal-loudness compensation (0..1) */
  iso226Loudness: number;
  /** Strict equal-loudness Auto-Makeup Gain lock */
  autoMakeupEnabled: boolean;
  /** 4x oversampled lookahead true-peak ceiling (-2.0..-0.5 dBTP, default -1.0) */
  truePeakCeilingDb: number;
  /** AAE-3: 4-band Upward Micro-Detail Compression / OTT weak-detail lift (0..1, noise-gated above -54 dBFS) */
  upwardDetailLift?: number;
  /** AAE-3: Sidechain Vocal Pocket dynamic accompaniment unmasking at 1.6-3.8kHz + optical vocal polish (0..1) */
  vocalPocketDucking?: number;
  /** AAE-3: Stem-aware 3D spatial object separation (locks vocals front-center & bass mono while elevating/widening accompaniment, 0..1) */
  stemSpatialSeparation?: number;
  /** AAE-3: Accompaniment-only 3D binaural orbit sweep rate in Hz (0 = static; 0.08..0.28 = silky rear-arc surround with locked front vocals) */
  orbitSpeedHz?: number;
  /** 4-band Linkwitz-Riley multiband dynamics parameters [Sub, LowMid, Vocal, Air] */
  multiband?: [
    MultibandBandDynamics,
    MultibandBandDynamics,
    MultibandBandDynamics,
    MultibandBandDynamics,
  ];
}

export interface MasterAudioFxSettings {
  preset: MasterFxPresetId;
  /** Optional active Mod acoustic preset ID (`mod:<modId>:<presetId>`) */
  modPresetId?: string | null;
  /** Explicit spatial engine override for custom / Mod AAE-2 presets */
  customSpatialMode?: SpatialEngineMode;
  /** Explicit 5-band voicing curve override for custom / Mod AAE-2 presets */
  customVoicing?: {
    lowShelfDb?: number;
    mudCutDb?: number;
    presenceDb?: number;
    airShelfDb?: number;
    fatigueCutDb?: number;
  };
  /** Output playback hardware compensation target (DDC) */
  outputDevice?: OutputDeviceProfileId;
  /** Global acoustic intensity scale (0.0..1.5, default 1.0 = 100% flagship recommended) */
  effectIntensity?: number;
  /** Strict equal-loudness blind A/B lock (true: <=0.25 LU strict lock; false: vivid mid-backbone alignment) */
  strictLoudnessLock?: boolean;
  /** Instant zero-latency equal-loudness A/B comparison bypass (shortcut B) */
  abBypass?: boolean;
  /** Psychoacoustic sub-bass harmonic exciter (0..1) */
  bassBoost: number;
  /** Vocal-safe high-frequency air & clarity exciter (0..1) */
  clarity: number;
  /** Bass-anchored Mid-Side stereo width (0=mono, 0.5=neutral 1.0x, 1=wide 1.85x) */
  stereoWidth: number;
  /** Class-A asymmetric even-harmonic tube warmth (0..1) */
  tubeWarmth: number;
  /** BS2B headphone natural soundstage crossfeed (0..1) */
  crossfeed: number;
  /** Spatial ambience / virtual BRIR early-reflections mix (0..1) */
  surroundReverb: number;
  /** Custom user .wav / .irs convolver toggle */
  convolverEnabled: boolean;
  /** Custom convolver wet/dry mix (0..1) */
  convolverMix: number;
  /** Display name of currently loaded custom .wav / .irs file */
  convolverName?: string | null;
  /** Optional imported MIT AutoEQ parametric device correction filters */
  autoEqEnabled?: boolean;
  autoEqName?: string | null;
  autoEqPreampDb?: number;
  autoEqFilters?: ParametricFilterBand[];
  /** AAE-2 advanced mastering parameters */
  advanced?: Partial<MasterFxAdvancedParams>;
}

export interface MasterFxTelemetrySnapshot {
  active: boolean;
  abBypassActive: boolean;
  engineBackend: 'audioworklet_rust_wasm' | 'audioworklet_aae2' | 'webaudio_native_cpp' | 'webaudio_fallback';
  /** Actual active AudioContext sample rate (Hz), e.g. 48000 or 44100 */
  sampleRate?: number;
  latencyMs: number;
  /** Per-band dynamic gain reduction (dB, <= 0) for [Sub, Low-Mid, Vocal, Air] */
  bandGrDb: [number, number, number, number];
  deEsserGrDb: number;
  limiterGrDb: number;
  /** Overall stereo phase correlation (-1..+1) */
  phaseCorrelation: number;
  /** Sub-bass (<110Hz) phase correlation (-1..+1, mono-locked >= 0.98) */
  subPhaseCorrelation: number;
  /** Clari-Fi HF reconstruction activity (0 on full-band lossless, >0 on <14kHz lossy) */
  clariFiActivity: number;
  inputRmsDbfs: number;
  outputRmsDbfs: number;
  autoMakeupDb: number;
  /** 4x oversampled true peak level (dBTP) */
  truePeakDbtp: number;
  /** 24-band pre/post normalized display spectrum (0..1) */
  preSpectrum: number[];
  postSpectrum: number[];
  /** True when Blackwell-trained AuruneStemNet-v3 Pro 4-stem real-time neural separator is active */
  neural4StemActive?: boolean;
  /** Dedicated Worker inference time per 5.33ms hop (ms) */
  neural4StemWorkerMs?: number;
}

export interface AuruneFxRecipePackage {
  schema: 'aurunefx/v2';
  name: string;
  author: string;
  description?: string;
  createdAt: string;
  settings: MasterAudioFxSettings;
}

export interface AbxBlindTrialRecord {
  trialIndex: number;
  timestamp: string;
  trackTitle: string;
  candidateA: string;
  candidateB: string;
  preferred: 'A' | 'B' | 'tie';
  notes?: string;
}

export type StreamQualityPreference = 'max' | 'lossless' | 'high' | 'standard';

export interface AudioSettings {
  volume: number; // 0..1
  muted: boolean;
  playMode: PlayMode;
  streamQuality?: StreamQualityPreference; // Default 'max' (Hi-Res / 母带 / 无损优先)
  gaplessEnabled: boolean;
  replayGainEnabled: boolean;
  targetLufs: number; // -14 default
  eqEnabled: boolean;
  eqPreset: EqPresetId;
  eqBands: number[]; // 10 bands, -12..+12 dB
  crossfadeEnabled: boolean;
  crossfadeSec: number; // 0..12
  autoMixEnabled: boolean;
  playbackRate: number; // 0.5..2.0
  outputDeviceId: string; // 'default' or sinkId
  /** Active output latency compensation trim in milliseconds (e.g. +140ms for Bluetooth TWS) */
  outputLatencyTrimMs?: number;
  /** Per-device remembered audio output latency offset (ms) keyed by sinkId or device label */
  deviceLatencyMap?: Record<string, number>;
  ffmpegPath?: string;
  stemMixer?: StemMixerSettings;
  soundscape?: SoundscapeSettings;
  immersive?: ImmersiveAudioSettings;
  masterFx?: MasterAudioFxSettings;
  hifi?: HiFiSettings;
}

export type MacMenuBarLyricsMode = 'off' | 'compact' | 'standard' | 'wide';

export interface DesktopSettings {
  closeToTray: boolean;
  /** Explicit close-button action (`'tray'` = minimize to tray, `'quit'` = exit immediately); defaults to `'tray'` including when upgrading from legacy configs. */
  closeBehavior?: 'tray' | 'quit';
  globalHotkeysEnabled: boolean;
  desktopLyricsEnabled: boolean;
  desktopLyricsLocked: boolean;
  desktopLyricsFontSize: number;
  desktopLyricsY: number;
  miniCapsuleEnabled: boolean;
  taskbarWidgetEnabled?: boolean;
  preferredLocalLossless: boolean;
  watchedFolders: string[];
  wallpaperEnginePath: string;
  weatherCity: string;
  /** Structured pinned weather location with exact coordinates (prevents text-search drift on refresh) */
  weatherLocation?: SavedWeatherLocation | null;
  /** Opt-in privacy toggle: whether automatic IP-based location lookup for weather is allowed (default false) */
  weatherLocationEnabled?: boolean;
  wallpaper?: WallpaperSettings;
  stageGateway?: StageGatewaySettings;
  crossSourceFallbackEnabled?: boolean;
  lattice?: LatticeSettings;
  onboardingSeen?: Partial<Record<OnboardingGuideKey, boolean>>;
  sync?: SyncSettings;
  meloModSafeMode?: boolean;
  /** macOS menu bar notch-safe lyrics mode */
  macMenuBarLyricsMode?: MacMenuBarLyricsMode;
  /** Auto-pause playback when wired/USB/Bluetooth headphones disconnect */
  pauseOnAudioDeviceDisconnect?: boolean;
  /** Start Aurune automatically at OS login (macOS SMAppService via app.setLoginItemSettings) */
  launchAtLogin?: boolean;
  updater?: UpdateSettings;
}

// ---- MeloUpdater (v2.2.0): Self-Hosted Multi-Mirror Online Auto-Updater & User Profile ----

export type UpdateChannel = 'stable' | 'beta';

export type InstallFlavor = 'nsis' | 'portable_exe' | 'portable_zip' | 'mac_app' | 'mac_readonly' | 'dev';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'ready_to_install'
  | 'installing'
  | 'error';

export interface UpdateArtifact {
  fileName: string;
  size: number;
  sha256: string;
  urls: string[];
}

export interface UpdatePatchFileEntry {
  /** POSIX relative path under install root, e.g. 'resources/app.asar', 'resources/renderer/index.html' */
  path: string;
  size: number;
  sha256: string;
}

export interface UpdateAppPatchArtifact extends UpdateArtifact {
  /** Exact Electron runtime version required for binary-compatible delta patching */
  electronVersion: string;
  /** Optional SHA-256 of resources/koffi/win32_x64/koffi.node; mismatch forces full upgrade */
  koffiSha256?: string;
  /** Optional SHA-256 of resources/app.asar; mismatch forces full upgrade when desktopCodeSha256 is unavailable */
  asarSha256?: string;
  /** Optional SHA-256 of desktop main.cjs + preload.cjs; allows true cross-version delta patching when Electron host code is unchanged */
  desktopCodeSha256?: string;
  /** Complete list of app-layer files included in this patch archive */
  files: UpdatePatchFileEntry[];
  /** Relative directories managed by the patch where obsolete hashed assets should be pruned */
  managedDirs?: string[];
}

export type UpdateDeliveryMode = 'delta_patch' | 'full_package';

export interface UpdatePlatformArtifacts {
  dmg?: UpdateArtifact;
  zip?: UpdateArtifact;
  app_patch?: UpdateAppPatchArtifact;
  [key: string]: UpdateArtifact | UpdateAppPatchArtifact | undefined;
}

export interface UpdateChannelRelease {
  version: string;
  displayVersion: string;
  pubDate: string;
  minRequiredVersion?: string;
  forceUpdate?: boolean;
  releaseNotesUrl?: string;
  highlights: string[];
  changelogMarkdown: string;
  artifacts: Partial<Record<'nsis' | 'portable_exe' | 'portable_zip' | 'dmg' | 'zip', UpdateArtifact>> & {
    app_patch?: UpdateAppPatchArtifact;
  };
  /** Multi-arch platform artifact map (e.g. 'darwin-arm64', 'darwin-x64') — forward compatible */
  platforms?: Record<string, UpdatePlatformArtifacts>;
}

export interface UpdateManifest {
  schemaVersion: 1;
  platform?: 'win32' | 'darwin' | string;
  generatedAt: string;
  channels: Partial<Record<UpdateChannel, UpdateChannelRelease>>;
}

export interface UpdateSettings {
  autoCheckOnStartup: boolean;
  channel: UpdateChannel;
  silentInstall: boolean;
  skippedVersion: string | null;
  customFeedUrls: string[];
  lastCheckedAt: string | null;
}

export interface UpdateDownloadProgress {
  percent: number;
  receivedBytes: number;
  totalBytes: number;
  bytesPerSec: number;
  etaSeconds: number | null;
  activeMirrorHost: string | null;
}

export interface PendingUpdateRecoveryInfo {
  txId: string;
  txDir: string;
  mode: 'full_zip' | 'delta_patch' | 'unknown';
  state: 'applying' | 'launching' | 'timeout_running' | 'failed_rollback' | 'interrupted';
  targetDir: string;
  oldVersion: string | null;
  targetVersion: string | null;
  createdAt: string | null;
  failureReason: string | null;
  journalEntryCount: number;
  backupExists: boolean;
  processStillRunning: boolean;
  childPid: number | null;
}

export interface UpdateStateSnapshot {
  status: UpdateStatus;
  currentVersion: string;
  currentDisplayVersion: string;
  flavor: InstallFlavor;
  channel: UpdateChannel;
  lastCheckedAt: string | null;
  availableRelease: UpdateChannelRelease | null;
  selectedArtifact: UpdateArtifact | null;
  updateMode?: UpdateDeliveryMode;
  deltaSummary?: {
    totalFiles: number;
    changedFiles: number;
    unchangedFiles: number;
    obsoleteFiles: number;
  } | null;
  downloadedFilePath: string | null;
  progress: UpdateDownloadProgress | null;
  error: string | null;
  updatedFromVersion: string | null;
  pendingRecovery?: PendingUpdateRecoveryInfo | null;
}

export interface UserProfileSettings {
  nickname: string;
  signature: string;
  avatarPath: string | null;
  updatedAt: string | null;
}

// ---- Sprint 4 (v2.0.0): Provider Reliability, Navidrome, Lattice, Song Notes, Wrapped, Batch Enrich, Sync & MeloMod ----

export interface ProviderCooldownStatus {
  provider: ProviderId;
  rateLimitedUntilMs: number | null;
  backgroundPausedUntilMs: number | null;
  lastStatusCode: number | null;
  lastReason: string | null;
  consecutiveErrors: number;
}

export interface ProviderDiagnosticEntry {
  provider: ProviderId;
  displayName: string;
  registered: boolean;
  loggedIn: boolean;
  isVip: boolean;
  vipLabel: string | null;
  reachable: boolean;
  latencyMs: number | null;
  cooldownActive: boolean;
  note: string;
}

export interface ProviderDiagnosticReport {
  generatedAt: string;
  appVersion: string;
  redacted: true;
  entries: ProviderDiagnosticEntry[];
  summaryText: string;
}

export interface NavidromeServerConfig {
  serverUrl: string;
  username: string;
  password?: string;
  hasPassword?: boolean;
  serverName?: string;
}

export interface NavidromeConnectionStatus {
  configured: boolean;
  connected: boolean;
  serverUrl: string;
  username: string;
  serverName: string;
  serverVersion: string | null;
  openSubsonic: boolean;
  extensions: string[];
  lastError: string | null;
}

export interface TranscodeFallbackResult {
  ok: boolean;
  url?: string;
  outputPath?: string;
  codecFrom?: string;
  codecTo?: string;
  cached?: boolean;
  error?: string;
}

export interface SongNote {
  noteId: string;
  trackId: string;
  timestampSec: number;
  lyricExcerpt: string;
  content: string;
  moodTag?: string | null;
  createdAt: string;
  updatedAt: string;
  trackTitle?: string;
  trackArtist?: string;
}

export interface LatticeSettings {
  autoFocusOnTrackChange: boolean;
  zoom: number;
  source: 'queue' | 'playlist' | 'all';
  layoutMode?: 'grid' | 'bento';
  inlineHeroLyrics?: boolean;
}

export type OnboardingGuideKey = 'spatial_split' | 'stem_mixer' | 'wallpaper_mode' | 'video_export';

export type WrappedPeriod = 'month' | 'quarter' | 'year' | 'all';

export interface HarborWrappedSummary {
  period: WrappedPeriod;
  periodLabel: string;
  generatedAt: string;
  totalListenedMs: number;
  totalPlays: number;
  uniqueTracks: number;
  lateNightPlays: number;
  hourlyDistribution: number[];
  topScene: SceneId;
  sceneBreakdown: Array<{ scene: SceneId; count: number }>;
  avgBpm: number;
  bpmDistribution: Array<{ label: string; count: number }>;
  topCamelotKeys: Array<{ key: string; count: number }>;
  topTracks: Array<{
    trackId: string;
    title: string;
    artist: string;
    album: string;
    playCount: number;
    listenedMs: number;
    coverCacheKey: string | null;
  }>;
  featuredNotes: Array<{
    noteId: string;
    trackTitle: string;
    trackArtist: string;
    timestampSec: number;
    lyricExcerpt: string;
    content: string;
    createdAt: string;
  }>;
  personaTitle: string;
  personaSubtitle: string;
}

export interface BatchEnrichOptions {
  fillCovers: boolean;
  fillLyrics: boolean;
  fillAcousticAndBeat: boolean;
  maxTracks?: number;
}

export interface BatchEnrichPreview {
  totalLocalTracks: number;
  missingCovers: number;
  missingLyrics: number;
  missingBeatGrid: number;
}

export interface BatchEnrichProgress {
  jobId: string;
  running: boolean;
  cancelled: boolean;
  done: boolean;
  processed: number;
  total: number;
  coversFilled: number;
  lyricsFilled: number;
  beatsFilled: number;
  currentTrackTitle?: string;
  message?: string;
}

export interface SyncSettings {
  enabled: boolean;
  endpointUrl: string;
  deviceId: string;
  hasAuthToken: boolean;
  /** True when a local DPAPI-protected E2EE passphrase is configured to encrypt sync payloads client-side before upload */
  e2eeEnabled?: boolean;
  autoSyncOnStartup: boolean;
}

export interface SyncStatus {
  enabled: boolean;
  endpointUrl: string;
  deviceId: string;
  hasAuthToken: boolean;
  /** True when client-side AES-256-GCM end-to-end encryption is active for sync payloads */
  e2eeEnabled?: boolean;
  localBucketDigest: string;
  localRecordCount: number;
  lastSyncedAt: string | null;
  lastResult: string | null;
  syncing: boolean;
  autoSyncOnStartup?: boolean;
}

export interface SyncRunResult {
  ok: boolean;
  pushed: number;
  pulled: number;
  divergentBuckets: number;
  localDigest: string;
  remoteDigest?: string;
  syncedAt: string;
  error?: string;
}

export type MeloModKind = 'stage_theme' | 'feature_mod' | 'universal_mod';

export type MeloModCapabilityId =
  | 'stage_theme'
  | 'vip_cross_source_fallback'
  | 'lyric_pv_export'
  | 'ui_extension'
  | 'audio_fx'
  | 'lyric_extension'
  | 'automation'
  | 'source_provider';

export type AuruneModCategory =
  | 'stage_theme'
  | 'ui_extension'
  | 'audio_fx'
  | 'lyric_extension'
  | 'automation'
  | 'source_provider';

export type AuruneModSlotId =
  | 'home.widget'
  | 'player.tools'
  | 'track.context_menu'
  | 'nav.page'
  | 'lyric.tab'
  | 'settings.section'
  | 'stage.canvas';

export type AuruneModPermission =
  | 'player:read'
  | 'player:control'
  | 'library:read'
  | 'library:import'
  | 'lyrics:provide'
  | 'audio_fx:preset'
  | 'ui:render'
  | 'ui:toast'
  | 'storage:kv'
  | 'net:https'
  | 'net:loopback';

export type ModIconName =
  | 'sparkles'
  | 'sliders'
  | 'music'
  | 'timer'
  | 'radio'
  | 'globe'
  | 'layers'
  | 'wand'
  | 'file-text'
  | 'headphones'
  | 'zap'
  | 'heart'
  | 'play'
  | 'pause'
  | 'refresh'
  | 'search'
  | 'shield'
  | 'puzzle';

export interface AuruneModSlotDeclaration {
  slot: AuruneModSlotId;
  id: string;
  title: string;
  icon?: ModIconName;
  order?: number;
}

export interface AuruneModCommandDeclaration {
  id: string;
  title: string;
  subtitle?: string;
  icon?: ModIconName;
}

export interface ModSettingField {
  key: string;
  label: string;
  description?: string;
  type: 'boolean' | 'number' | 'string' | 'select' | 'password';
  defaultValue: boolean | number | string;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ label: string; value: string }>;
}

export interface AuruneModAudioPreset {
  id: string;
  name: string;
  badge?: string;
  subtitle?: string;
  accentColor?: string;
  spatialMode?: SpatialEngineMode;
  params: {
    bassBoost: number;
    clarity: number;
    stereoWidth: number;
    tubeWarmth: number;
    crossfeed: number;
    surroundReverb: number;
  };
  voicing?: {
    lowShelfDb?: number;
    mudCutDb?: number;
    presenceDb?: number;
    airShelfDb?: number;
    fatigueCutDb?: number;
  };
  advanced?: Partial<MasterFxAdvancedParams>;
}

export type ModCanvasCommand =
  | { op: 'clear' }
  | { op: 'rect'; x: number; y: number; w: number; h: number; r?: number; fill?: string; stroke?: string; alpha?: number }
  | { op: 'circle'; x: number; y: number; r: number; fill?: string; stroke?: string; alpha?: number }
  | { op: 'line'; x1: number; y1: number; x2: number; y2: number; stroke?: string; width?: number; alpha?: number }
  | { op: 'text'; x: number; y: number; text: string; fill?: string; size?: number; align?: 'left' | 'center' | 'right'; alpha?: number }
  | { op: 'bars'; x: number; y: number; w: number; h: number; values: number[]; fill?: string; gap?: number; radius?: number };

export type ModUiNode =
  | {
      type: 'card';
      title?: string;
      subtitle?: string;
      badge?: string;
      glass?: 'surface' | 'popover' | 'subtle';
      children: ModUiNode[];
    }
  | {
      type: 'stack';
      direction?: 'vertical' | 'horizontal';
      gap?: number;
      align?: 'start' | 'center' | 'end' | 'stretch';
      justify?: 'start' | 'between' | 'end';
      wrap?: boolean;
      children: ModUiNode[];
    }
  | { type: 'grid'; columns?: 1 | 2 | 3 | 4; gap?: number; children: ModUiNode[] }
  | {
      type: 'text';
      value: string;
      variant?: 'title' | 'body' | 'muted' | 'accent' | 'mono';
      align?: 'left' | 'center' | 'right';
    }
  | { type: 'badge'; label: string; tone?: 'accent' | 'success' | 'warn' | 'neutral' }
  | { type: 'stat'; label: string; value: string; hint?: string }
  | {
      type: 'button';
      label: string;
      actionId: string;
      payload?: unknown;
      variant?: 'gold' | 'active' | 'ghost' | 'default';
      icon?: ModIconName;
      disabled?: boolean;
      size?: 'sm' | 'md';
    }
  | { type: 'toggle'; label: string; description?: string; checked: boolean; actionId: string }
  | {
      type: 'slider';
      label: string;
      min: number;
      max: number;
      step?: number;
      value: number;
      unit?: string;
      actionId: string;
    }
  | {
      type: 'select';
      label: string;
      value: string;
      options: Array<{ label: string; value: string }>;
      actionId: string;
    }
  | {
      type: 'input';
      label?: string;
      value: string;
      placeholder?: string;
      actionId: string;
      submitActionId?: string;
    }
  | { type: 'progress'; value: number; max?: number; label?: string }
  | {
      type: 'list';
      emptyText?: string;
      items: Array<{
        id: string;
        title: string;
        subtitle?: string;
        badge?: string;
        thumbnailUrl?: string;
        actionId?: string;
        payload?: unknown;
        actions?: Array<{
          id?: string;
          label: string;
          actionId: string;
          payload?: unknown;
          variant?: 'gold' | 'active' | 'ghost' | 'default';
          icon?: ModIconName;
        }>;
      }>;
    }
  | {
      type: 'image';
      src: string;
      alt?: string;
      width?: number;
      height?: number;
      radius?: number;
      fit?: 'cover' | 'contain';
    }
  | {
      type: 'link';
      label: string;
      url: string;
      variant?: 'default' | 'accent' | 'muted';
    }
  | {
      type: 'tabs';
      activeId: string;
      actionId: string;
      tabs: Array<{ id: string; label: string; badge?: string }>;
    }
  | { type: 'divider' }
  | { type: 'canvas_2d'; width?: number; height: number; commands: ModCanvasCommand[] };

export interface AuruneModThemeSpec {
  baseEngine?: 'three_spatial' | 'canvas2d' | 'dom_editorial';
  baseStageMode?: BuiltinStageModeId;
  accentColor?: string;
  cssVariables?: Record<string, string>;
  modeTuning?: Partial<StageModeTuning>;
}

export interface AuruneModCompanionBridgeSpec {
  runtime: 'python';
  script: string;
  port: number;
  healthPath?: string;
  pipPackages?: string[];
  importCheckModule?: string;
  autoInstallDeps?: boolean;
  displayName?: string;
  pythonVersionRange?: string;
  dependencyLockSha256?: string;
  allowExternalManualBridge?: boolean;
}

export type AuruneModTrustTier = 'declarative' | 'worker_sandbox' | 'native_companion';

export interface ModNativeCompanionApproval {
  approved: boolean;
  contentSha256: string;
  approvedAt: string;
}

export interface ModImportOptions {
  approvalTicket?: string;
  approveNativeCompanion?: boolean;
}

export type ModCompanionBridgeErrorCode =
  | 'missing_python'
  | 'incompatible_python'
  | 'pip_install_failed'
  | 'port_occupied'
  | 'handshake_timeout'
  | 'process_crashed';

/** A signed, officially reviewed portable runtime that the desktop host can install on demand. */
export interface ModRecommendedRuntimeOffer {
  runtime: 'python';
  version: string;
  label: string;
  sizeBytes: number;
  canOneClickInstall: boolean;
}

export type ModRuntimeInstallPhase =
  | 'fetching_catalog'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'self_checking'
  | 'done'
  | 'error'
  | 'cancelled';

export interface ModRuntimeInstallProgress {
  runtime: 'python';
  version: string;
  modId?: string;
  phase: ModRuntimeInstallPhase;
  /** 0..100 within the whole installation. */
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  /** 'aurune.pages.dev' | '国内镜像源' | '官方源' */
  activeSourceLabel?: string;
  message: string;
}

export interface ModManagedRuntimeInfo {
  runtime: 'python';
  version: string;
  executablePath: string;
  installDir: string;
  installedAt: string;
  sizeBytes?: number;
  /** Interpreter the user picked by hand, when one is saved. */
  customPath?: string | null;
}

export interface ModCompanionBridgeStatus {
  modId: string;
  displayName: string;
  state:
    | 'idle'
    | 'installing_runtime'
    | 'installing'
    | 'starting'
    | 'running'
    | 'external'
    | 'stopped'
    | 'error';
  port: number;
  pid?: number | null;
  instanceId?: string;
  managed?: boolean;
  message: string;
  updatedAt: number;
  errorCode?: ModCompanionBridgeErrorCode;
  actionHint?: 'install_runtime' | 'retry_bridge' | null;
  recommendedRuntime?: ModRecommendedRuntimeOffer | null;
  resolvedRuntimeSource?: 'host' | 'custom' | 'managed' | null;
  resolvedRuntimeVersion?: string | null;
}

export interface MeloModManifest {
  schemaVersion: 1 | 2;
  apiVersion?: string;
  minHostVersion?: string;
  id: string;
  name: string;
  version: string;
  author: string;
  description?: string;
  homepage?: string;
  license?: string;
  kind?: MeloModKind;
  categories?: AuruneModCategory[];
  capabilities?: MeloModCapabilityId[];
  permissions?: AuruneModPermission[];
  networkDomains?: string[];
  localBridgePorts?: number[];
  companionBridge?: AuruneModCompanionBridgeSpec;
  entry?: string;
  inlineScript?: string;
  slots?: AuruneModSlotDeclaration[];
  commands?: AuruneModCommandDeclaration[];
  theme?: AuruneModThemeSpec;
  audioPresets?: AuruneModAudioPreset[];
  settingsSchema?: ModSettingField[];
  config?: Record<string, string | number | boolean>;
  baseEngine?: 'three_spatial' | 'canvas2d' | 'dom_editorial';
  baseStageMode?: BuiltinStageModeId;
  accentColor?: string;
  cssVariables?: Record<string, string>;
  modeTuning?: Partial<StageModeTuning>;
  badgeText?: string;
}

export interface AuruneModManifestV2 extends MeloModManifest {
  schemaVersion: 2;
  apiVersion: string;
  categories: AuruneModCategory[];
  permissions: AuruneModPermission[];
}

export interface MeloModItem {
  id: string;
  manifest: MeloModManifest;
  enabled: boolean;
  installedAt: string;
  sourceFileName: string;
  stageModeId: string;
  validationError?: string | null;
  runtimeFormat?: 'json_v1' | 'json_v2' | 'archive_v2';
  hasScript?: boolean;
  trustTier?: AuruneModTrustTier;
  packageSha256?: string;
  companionContentSha256?: string | null;
  nativeCompanionApproval?: ModNativeCompanionApproval | null;
  grantedPermissions?: AuruneModPermission[];
  secretKeysSet?: string[];
  runtimeState?: 'idle' | 'running' | 'error' | 'disabled';
  runtimeError?: string | null;
}

export interface ModInspectResult {
  ok: boolean;
  filePath?: string;
  fileName?: string;
  manifest?: MeloModManifest;
  runtimeFormat?: 'json_v1' | 'json_v2' | 'archive_v2';
  hasScript?: boolean;
  trustTier?: AuruneModTrustTier;
  packageSha256?: string;
  companionContentSha256?: string | null;
  approvalTicket?: string;
  permissions?: AuruneModPermission[];
  networkDomains?: string[];
  categories?: AuruneModCategory[];
  error?: string;
}

export interface ModBundlePayload {
  ok: boolean;
  modId: string;
  manifest?: MeloModManifest;
  scriptCode?: string | null;
  resolvedConfig?: Record<string, string | number | boolean>;
  error?: string;
}

export interface ModNetFetchRequest {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export interface ModNetFetchResponse {
  ok: boolean;
  status: number;
  contentType?: string;
  bodyText: string;
  error?: string;
}

export interface ModLyricSearchQuery {
  title: string;
  artist: string;
  album?: string;
  durationMs?: number;
  trackId?: string;
  source?: string;
}

export interface ModLyricSearchResult {
  lrcText?: string;
  translatedLrcText?: string;
  romajiLrcText?: string;
  sourceLabel?: string;
}

export interface ModSourceTrackCandidate {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationMs?: number;
  coverUrl?: string;
  streamUrl?: string;
  lossless?: boolean;
  codec?: string;
  /** Optional sub-source label provided by the Mod (e.g. "酷我", "QQ音乐", "SoundCloud") */
  sourceLabel?: string;
  /** Optional owning Mod display name (auto-filled by Mod host when omitted) */
  modName?: string;
  /** Optional short badge pill text distinguishing this Mod's audio source (e.g. "Musicdl · 酷我") */
  modBadge?: string;
  /** When imported/collected via Mod, defaults to favorite=true unless explicitly false */
  favorite?: boolean;
}

export interface ModLogEntry {
  ts: number;
  level: 'log' | 'warn' | 'error';
  message: string;
  source: 'worker' | 'bridge';
}

export interface ModHostInfo {
  appVersion: string;
  apiVersion: string;
  platform: 'win32' | 'darwin' | 'linux' | 'web' | 'android';
  locale: string;
  accentHex: string;
}

export interface ModAudioTelemetry {
  bass: number;
  mid: number;
  high: number;
  rms: number;
  beat: number;
  timeSec: number;
}

export interface ModRuntimeStatus {
  modId: string;
  state: 'idle' | 'running' | 'error' | 'disabled';
  errorCount: number;
  lastError?: string | null;
  activeSlots: AuruneModSlotId[];
}

// ---- Sprint 3 (v1.9.0): Dynamic Wallpaper Mode, Dual-Channel Video Export & Stage Gateway ----

export interface DisplayTopologyInfo {
  id: number;
  label: string;
  isPrimary: boolean;
  scaleFactor: number;
  bounds: { x: number; y: number; width: number; height: number };
  physicalBounds: { x: number; y: number; width: number; height: number };
}

export interface WallpaperSettings {
  displayId: number | null;
  interactiveMouse: boolean;
  pauseOnFullscreen: boolean;
  confirmedFirstWarning: boolean;
}

export interface WallpaperRuntimeStatus {
  supported: boolean;
  koffiLoaded: boolean;
  koffiVersion: string | null;
  active: boolean;
  occluded: boolean;
  architecture: 'win11_24h2_raised' | 'win10_classic' | 'unavailable';
  targetDisplayId: number | null;
  workerWHwnd: string | null;
  explorerReattachCount: number;
  lastError: string | null;
}

export type VideoAspectRatio = '16:9' | '9:16' | '1:1';
export type VideoExportFormat = 'mp4_fast' | 'mp4_nvenc' | 'mov_alpha' | 'webm_alpha';
export type VideoExportResolution = '1080p' | '4k';

export interface VideoExportCapabilities {
  ffmpegAvailable: boolean;
  ffmpegPath: string | null;
  ffmpegVersion: string | null;
  hasRawvideo: boolean;
  hasH264Nvenc: boolean;
  hasHevcNvenc: boolean;
  hasH264VideoToolbox?: boolean;
  hasHevcVideoToolbox?: boolean;
  hasLibx264: boolean;
  hasProresAlpha: boolean;
  hasVp9Alpha: boolean;
}

export interface VideoExportRequest {
  trackId: string;
  stageMode: StartidePreset;
  format: VideoExportFormat;
  aspectRatio: VideoAspectRatio;
  resolution: VideoExportResolution;
  fps: 30 | 60;
  startSec: number;
  endSec: number;
  transparentBg: boolean;
  showSafeGuides: boolean;
  includeAudio: boolean;
  selectedLineIndices?: number[];
  lyricOffsetMs?: number;
  themeAccent?: string;
  lyricFontFamily?: LyricFontFamily;
  customFonts?: CustomLyricFont[];
  outputPath?: string;
}

export interface VideoExportProgress {
  jobId: string;
  phase: 'preparing' | 'rendering' | 'muxing' | 'done' | 'error' | 'cancelled';
  currentFrame: number;
  totalFrames: number;
  percent: number;
  etaSec: number;
  encoderUsed: string;
  message: string;
}

export interface PvSyncAuditReport {
  passed: boolean;
  autoAligned: boolean;
  appliedCorrectionMs: number;
  detectedPreOffsetMs: number;
  residualOffsetMs: number;
  preScoreZero: number;
  preScoreAligned: number;
  postScoreZero: number | null;
  avStartDeltaMs: number;
  avDurationDeltaMs: number;
  videoDurationSec: number;
  audioDurationSec: number | null;
  frameCountActual: number | null;
  frameCountExpected: number;
  seekMode: 'sample_accurate_atrim';
  summary: string;
}

export interface VideoExportResult {
  ok: boolean;
  jobId: string;
  outputPath?: string;
  encoderUsed?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  fps?: number;
  hasAlpha?: boolean;
  syncAudit?: PvSyncAuditReport;
  error?: string;
}

export interface StageGatewaySettings {
  enabled: boolean;
  port: number;
  allowLanRemote: boolean;
  autoEcoOnObsConnect: boolean;
}

export interface StageGatewayStatus {
  running: boolean;
  port: number;
  bindHost: string;
  allowLanRemote: boolean;
  pairingCode: string;
  authToken: string;
  /** Dedicated random token required for OBS Browser Source HTTP/WS authentication (even on loopback) */
  obsToken?: string;
  /** True when Stage Gateway is serving encrypted HTTPS + WSS (always enabled for LAN remote) */
  tlsEnabled?: boolean;
  /** SHA-256 fingerprint of the active self-signed LAN TLS certificate (AA:BB:...) */
  tlsFingerprint?: string | null;
  obsUrl: string;
  obsTransparentUrl: string;
  remoteLocalUrl: string;
  remoteLanUrl: string | null;
  lanIp: string | null;
  qrDataUrl: string | null;
  obsClientCount: number;
  remoteClientCount: number;
  lastError: string | null;
}

export interface StageLiveStatePayload {
  trackId: string | null;
  title: string;
  artist: string;
  album: string;
  coverUrl: string | null;
  playing: boolean;
  positionSec: number;
  durationSec: number;
  volume: number;
  stageMode: StartidePreset;
  scene: SceneId;
  themeAccent: string;
  lyricText: string;
  nextLyricText: string;
  translationText: string;
  isChorusActive: boolean;
  ktvActive: boolean;
  reverbRoom: ReverbRoomId;
  wallpaperActive: boolean;
  activeRecipe: SoundscapeRecipeId | null;
}

export type StageRemoteCommand =
  | { type: 'playback:toggle' }
  | { type: 'playback:next' }
  | { type: 'playback:prev' }
  | { type: 'playback:seek'; positionSec: number }
  | { type: 'audio:volume'; volume: number }
  | { type: 'stage:setMode'; stageMode: StartidePreset }
  | { type: 'stem:toggleKtv' }
  | { type: 'soundscape:setRoom'; room: ReverbRoomId }
  | { type: 'soundscape:applyRecipe'; recipe: SoundscapeRecipeId }
  | { type: 'wallpaper:toggle' }
  | { type: 'ai:prompt'; prompt: string };

export interface AiSettings {
  mode: 'offline_rules' | 'openai_compatible' | 'ollama';
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  defaultPreviewSec: number;
}

export interface PlaybackResumeState {
  currentTrackId: string | null;
  currentQueueItemId: string | null;
  positionSec: number;
}

export interface AppSettings {
  visual: VisualSettings;
  audio: AudioSettings;
  desktop: DesktopSettings;
  ai: AiSettings;
  playback: PlaybackResumeState;
  profile: UserProfileSettings;
  migratedFromV0: boolean;
}

export interface MeloScenePack {
  format: 'meloharbor.scene';
  version: '1.0';
  name: string;
  description?: string;
  createdAt: string;
  visual: Omit<VisualSettings, 'backdropPath'> & {
    backdropType: 'builtin_harbor' | 'builtin_video' | 'image' | 'video' | 'wallpaper_engine';
    backdropHint?: string;
  };
  eqPreset?: EqPresetId;
  eqBands?: number[];
}

export interface LyricSyllable {
  text: string;
  startMs: number;
  endMs: number;
  charStart: number;
  charEnd: number;
  phonemes?: string[];
}

export interface LyricWord {
  startMs: number;
  endMs: number;
  text: string;
  /** True-Sync v2.2: optional sub-word syllable timings (e.g. English multisyllabic words or refined coarse QRC/YRC chunks) */
  syllables?: LyricSyllable[];
}

export interface LyricLine {
  startMs: number;
  endMs: number;
  text: string;
  translation?: string;
  romaji?: string;
  words?: LyricWord[];
  kind?: 'lyric' | 'credit' | 'interlude';
  role?: 'lead' | 'bg' | 'duet_a' | 'duet_b';
  speaker?: string;
  isChorus?: boolean;
  chorusOrigin?: 'source_tag' | 'section_marker' | 'repetition_cluster';
  bgText?: string;
}

export type VerbatimTimingSource =
  | 'native_platform'
  | 'cross_source_verbatim'
  | 'acoustic_estimated'
  | 'uniform_fallback';

export type SyllableAlignedBy =
  | 'amll_ttml'
  | 'native_verbatim'
  | 'cross_source_calibrated'
  | 'ctc_forced_align'
  | 'formant_hpss_dp'
  | 'uniform_fallback';

export interface TrueSyncModelStatus {
  installed: boolean;
  ready: boolean;
  runtimeAvailable: boolean;
  runtimeKind: 'onnxruntime-node' | 'onnxruntime-web' | 'none';
  modelId: string;
  modelDir: string;
  modelPath: string;
  sizeBytes?: number;
  sha256?: string;
  downloading?: boolean;
  downloadProgress?: number;
  lastError?: string | null;
}

export interface ParsedLyrics {
  format: 'lrc' | 'yrc' | 'krc' | 'qrc' | 'ttml' | 'vtt' | 'plain';
  offsetMs: number;
  /** Preview clip start offset in ms (kept separate from LRC `[offset:]` tag to prevent sign pollution) */
  audioClipStartMs?: number;
  /** Master audio-to-lyric zero-point shift in ms calibrated via NCC (+ = audio starts later than lyric stamps) */
  masterShiftMs?: number;
  /** Authoritative syllable-level synchronization source provenance (True-Sync v2.2) */
  syllableAlignedBy?: SyllableAlignedBy;
  /** Aligner/cache schema version tag (e.g. `true-sync-v2.2`) */
  alignerVersion?: string;
  /** Deterministic content signature of the audio stream used during calibration */
  audioContentSig?: string;
  /** Deterministic structural hash of lyric lines used for cache invalidation */
  lyricsHash?: string;
  lines: LyricLine[];
  credits?: string[];
  hasChorus?: boolean;
  sourceLabel?: string;
  /** Explicit provenance of word-level timestamps so native verbatim data is never silently conflated with acoustic estimates */
  verbatimSource?: VerbatimTimingSource;
  /** Optional 0..1 confidence score for estimated acoustic alignments */
  alignmentConfidence?: number;
  raw?: string;
}

export interface SyllableSyncCacheEntry {
  schemaVersion: 3;
  alignerVersion: string;
  audioContentSig?: string;
  lyricsHash: string;
  masterShiftMs: number;
  syllableAlignedBy: SyllableAlignedBy;
  savedAt: string;
  lyrics: ParsedLyrics;
}

export interface TrackLyricPrefs {
  trackId: string;
  offsetMs: number;
  preferredSource?: string | null;
  updatedAt: string;
}

export interface TrackThemePalette {
  accent: string;
  accentSoft: string;
  bgPrimary: string;
  bgSecondary: string;
  textPrimary: string;
  textSecondary: string;
  wordGradientFrom: string;
  wordGradientTo: string;
  contrastRatio: number;
}

export interface TrackMoodTheme {
  trackId: string;
  moodLabel: string;
  poetLine?: string;
  dark: TrackThemePalette;
  light: TrackThemePalette;
  source: 'ai_llm' | 'cover_fallback' | 'rule_fallback';
  modelUsed?: string;
  generatedAt: string;
}

export interface WallpaperEngineItem {
  id: string;
  title: string;
  type: 'video' | 'image';
  filePath: string;
  previewPath: string | null;
  projectDir: string;
  tags: string[];
}

export interface ProviderAccountStatus {
  provider: ProviderId;
  loggedIn: boolean;
  accountEpoch: number;
  userId: string | null;
  nickname: string | null;
  avatarUrl: string | null;
  isVip: boolean;
  vipLevel: number;
  vipLabel: string | null;
  expiresAt: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  desktopCapabilityNote: string;
}

export interface ProviderStreamResolution {
  trackId: string;
  provider: ProviderId;
  url: string | null;
  playability: PlayabilityState;
  reason?: string;
  externalUrl?: string;
  isTrial: boolean;
  trialDurationMs?: number;
  audioSpec?: Partial<AudioSpec>;
  headers?: Record<string, string>;
  expiresAt?: number;
}

export type AlternativeMatchKind =
  | 'exact_local'
  | 'exact_vip'
  | 'exact_free'
  | 'similar_version'
  | 'similar_track';

export interface PlayableAlternativeCandidate {
  track: Track;
  providerId: ProviderId | 'local';
  providerName: string;
  matchKind: AlternativeMatchKind;
  matchScore: number; // 0..100
  badgeText: string;
  reason: string;
  streamUrl: string;
  isVipSource: boolean;
  audioSpec?: Partial<AudioSpec>;
}

export interface PlayableAlternativesResult {
  sourceTrack: Track;
  sourceProviderName: string;
  searchedSources: string[];
  candidates: PlayableAlternativeCandidate[];
}

export type DailyRecommendationReasonKind =
  | 'provider_daily'
  | 'artist_discovery'
  | 'rediscover'
  | 'favorite_echo'
  | 'time_mood';

export interface DailyRecommendationItem {
  track: Track;
  reasonText: string;
  reasonKind: DailyRecommendationReasonKind;
  /** True when discovered online and not yet part of the user's 「全部歌曲」 library */
  isDiscovery: boolean;
  sourceTag: string;
}

export interface DailyRecommendationsResult {
  dateKey: string;
  seed: number;
  greetingTitle: string;
  subtitle: string;
  sourcesUsed: string[];
  items: DailyRecommendationItem[];
  generatedAt: string;
}

export interface AiIntent {
  kind: 'single_next' | 'journey';
  rawPrompt: string;
  count: number;
  targetVocalness?: number; // 0..1
  vocalnessDelta?: number; // e.g. -0.35 for "less vocals"
  targetEnergy?: number; // 0..1
  energyDelta?: number;
  targetBrightness?: number; // 0..1
  bpmMin?: number;
  bpmMax?: number;
  curve?: 'calm_down' | 'energize' | 'steady' | 'instrumental_fade';
  durationMinutes?: number;
  searchQuery?: string;
  keywords: string[];
  preferLossless?: boolean;
  harmonicFlow?: boolean;
  environmentAction?: AiEnvironmentAction;
}

export interface AiCandidate {
  track: Track;
  acoustic: AcousticProfile | null;
  score: number;
  reason: string;
  sourceBadge: string;
  playabilityVerified: boolean;
  stepIndex?: number;
  targetEnergy?: number;
  targetVocalness?: number;
  camelotKey?: string;
  bpm?: number;
  harmonicScore?: number;
}

export interface AiProposal {
  proposalId: string;
  queueEpoch: number;
  createdAt: string;
  intent: AiIntent;
  engineUsed: 'offline_rules' | 'openai_compatible' | 'ollama';
  summary: string;
  candidates: AiCandidate[];
  filteredOutCount: number;
  applied: boolean;
  undone: boolean;
  environmentAction?: AiEnvironmentAction;
}

export interface QueueSnapshot {
  queueEpoch: number;
  items: QueueItem[];
  currentQueueItemId: string | null;
}

export interface ScanProgressEvent {
  jobId: string;
  scanned: number;
  total: number;
  added: number;
  updated: number;
  skipped: number;
  done: boolean;
  currentFile?: string;
}

export interface AnalysisProgressEvent {
  analyzed: number;
  total: number;
  currentTrackTitle?: string;
  done: boolean;
}

export interface RelocateReport {
  matched: number;
  remainingMissing: number;
  relocatedTrackIds: string[];
}

export interface PerformanceTelemetry {
  fps: number;
  frameTimeMs: number;
  gpuTier: QualityTier;
  memoryRssMb: number;
  rendererHeapMb: number;
  videoDecodingActive: boolean;
  activeScene: SceneId;
  windowMinimized: boolean;
  crashRecoveryCount: number;
}

export interface SleepTimerState {
  active: boolean;
  mode: 'off' | 'minutes' | 'end_of_track' | 'end_of_album';
  endsAtMs: number | null;
  fadeOutSec: number;
  fading: boolean;
}

export type WeatherIconKind =
  | 'sun'
  | 'moon'
  | 'partly_cloudy'
  | 'cloudy'
  | 'fog'
  | 'drizzle'
  | 'rain'
  | 'storm'
  | 'snow';

export interface DailyWeatherForecastItem {
  /** ISO date YYYY-MM-DD */
  date: string;
  /** Localized short day label (今天 / 明天 / 后天 / 周X) */
  dayLabel: string;
  weatherCode: number;
  conditionText: string;
  icon: WeatherIconKind;
  tempMinC: number;
  tempMaxC: number;
  precipitationProbabilityMax?: number;
}

export interface SavedWeatherLocation {
  city: string;
  region?: string;
  country?: string;
  countryCode?: string;
  lat: number;
  lon: number;
}

export interface WeatherLocationCandidate {
  id: string;
  city: string;
  region: string;
  country: string;
  countryCode: string;
  featureCode: string;
  levelLabel: string;
  population?: number;
  lat: number;
  lon: number;
}

export interface WeatherLocationSearchInput {
  city: string;
  region?: string;
  country?: string;
}

export interface LocalWeatherInfo {
  city: string;
  region: string;
  country?: string;
  countryCode?: string;
  lat?: number;
  lon?: number;
  temperatureC: number;
  apparentTempC: number;
  tempMinC: number;
  tempMaxC: number;
  humidity: number;
  windKmh: number;
  weatherCode: number;
  conditionText: string;
  icon: WeatherIconKind;
  isDay: boolean;
  updatedAt: number;
  isCustomCity: boolean;
  source: string;
  /** Multi-day forecast (today + upcoming days) returned from Open-Meteo daily series */
  dailyForecast?: DailyWeatherForecastItem[];
}

export interface EpochSnapshot {
  playbackEpoch: number;
  backdropToken: number;
  queueEpoch: number;
  accountEpoch: Record<ProviderId, number>;
}

export interface HostCapabilities {
  runtime: 'electron' | 'web_static' | 'web_gateway' | 'android';
  isMobileViewport: boolean;
  isAndroid?: boolean;
  isMac?: boolean;
  androidFlavor?: 'direct' | 'store';
  supportsWinWallpaper: boolean;
  supportsTaskbarWidget: boolean;
  supportsMenuBarLyrics?: boolean;
  supportsLoginItem?: boolean;
  supportsNativeLyricsWindow: boolean;
  supportsFloatingLyrics?: boolean;
  supportsMediaStoreScan?: boolean;
  supportsNativeShare?: boolean;
  supportsDocumentPiP: boolean;
  supportsFileSystemAccess: boolean;
  supportsHiFiMpv: boolean;
  supportsFfmpegExport: boolean;
  supportsProviders: boolean;
  supportsDesktopUpdater: boolean;
  gatewayBaseUrl?: string | null;
}

export interface InstallLocationNotice {
  kind: 'dmg_volume' | 'app_translocation' | 'read_only';
  message: string;
}

export interface AndroidUpdateArtifact {
  fileName: string;
  size: number;
  sha256: string;
  urls: string[];
}

export interface AndroidWebPatchArtifact {
  fileName: string;
  size: number;
  sha256: string;
  nativeMinVersionCode: number;
  fileCount?: number;
  urls: string[];
}

export interface AndroidUpdateChannelRelease {
  version: string;
  versionCode: number;
  displayVersion: string;
  pubDate: string;
  minAndroidSdk?: number;
  minRequiredVersion?: string;
  forceUpdate?: boolean;
  releaseNotesUrl?: string;
  highlights: string[];
  changelogMarkdown?: string;
  storeUrls?: {
    googlePlay?: string;
    githubRelease?: string;
    [key: string]: string | undefined;
  };
  webPatch?: AndroidWebPatchArtifact;
  artifacts: {
    'arm64-v8a'?: AndroidUpdateArtifact;
    [abi: string]: AndroidUpdateArtifact | undefined;
  };
}

export interface AndroidUpdateManifest {
  schemaVersion: number;
  platform: 'android';
  generatedAt: string;
  channels: {
    stable?: AndroidUpdateChannelRelease;
    [channel: string]: AndroidUpdateChannelRelease | undefined;
  };
}
