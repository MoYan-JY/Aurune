// SPDX-License-Identifier: GPL-3.0-only

import {
  AURUNE_DDC_V3_PROFILES,
  type TrainedDdcPhysicsParams,
  type TrainedDdcV3Profile,
} from './aurune-ddc-v3-profiles.js';
import { AURUNE_TRAINED_PROFILES } from './aurune-trained-profiles.js';
import type {
  AuruneFxRecipePackage,
  FlagshipMasterFxPresetId,
  LegacyMasterFxPresetId,
  MasterAudioFxSettings,
  MasterFxAdvancedParams,
  MasterFxPresetId,
  MultibandBandDynamics,
  OutputDeviceProfileId,
  ParametricFilterBand,
  SpatialEngineMode,
} from './types.js';

export interface MasterFxPresetDefinition {
  id: 'off' | FlagshipMasterFxPresetId;
  name: string;
  badge: string;
  benchmark: string;
  subtitle: string;
  accentColor: string;
  spatialMode: SpatialEngineMode;
  params: {
    bassBoost: number;
    clarity: number;
    stereoWidth: number;
    tubeWarmth: number;
    crossfeed: number;
    surroundReverb: number;
  };
  voicing: {
    lowShelfDb: number;
    mudCutDb: number;
    presenceDb: number;
    airShelfDb: number;
    fatigueCutDb: number;
  };
  advanced: MasterFxAdvancedParams;
}

export interface OutputDeviceProfileDefinition {
  id: OutputDeviceProfileId;
  name: string;
  shortName: string;
  subtitle: string;
  filters: ParametricFilterBand[];
  /** Extra high-pass protection for tiny phone/laptop speakers */
  subProtectionHz: number;
  /** K-weighted loudness-neutral DDC preamp offset (dB) */
  preampDb: number;
  /** Minimum-phase stereo FIR tap count (512 @ 48kHz = 10.67ms) */
  firTaps: number;
  /** Trained nonlinear excursion, virtual-bass & anti-masking physics parameters */
  physics: TrainedDdcPhysicsParams;
  /** Training provenance & psychoacoustic validation metrics */
  trainerDevice: string;
  epochs: number;
  metrics: TrainedDdcV3Profile['metrics'];
  firLeft: readonly number[];
  firRight: readonly number[];
}

export const NEUTRAL_DDC_PHYSICS: TrainedDdcPhysicsParams = {
  virtualBassHarmonic: 0,
  excursionProtection: 0,
  earCanalDeEss: 0,
  pinnaCrossfeed: 0,
  nearfieldWidth: 0,
  vocalUnmasking: 0,
  mudDeBoom: 0,
  firWet: 0,
};

export const DEFAULT_MASTER_FX_ADVANCED: MasterFxAdvancedParams = {
  clariFiAmount: 0,
  transientAttack: 0,
  transientSustain: 0,
  bassPunch: 0,
  deEsserAmount: 0,
  vocalFocus: 0,
  mudControl: 0,
  spatialHeight: 0,
  diffSurround: 0,
  iso226Loudness: 0,
  autoMakeupEnabled: true,
  truePeakCeilingDb: -1.0,
  upwardDetailLift: 0,
  vocalPocketDucking: 0,
  stemSpatialSeparation: 0,
  orbitSpeedHz: 0,
  multiband: [
    { thresholdDb: -16, ratio: 1.0, attackMs: 14, releaseMs: 120, gainDb: 0 },
    { thresholdDb: -18, ratio: 1.0, attackMs: 16, releaseMs: 130, gainDb: 0 },
    { thresholdDb: -17, ratio: 1.0, attackMs: 10, releaseMs: 100, gainDb: 0 },
    { thresholdDb: -20, ratio: 1.0, attackMs: 6, releaseMs: 80, gainDb: 0 },
  ],
};

export const DEFAULT_MASTER_FX_SETTINGS: MasterAudioFxSettings = {
  preset: 'off',
  outputDevice: 'over_ear',
  effectIntensity: 1.0,
  strictLoudnessLock: false,
  abBypass: false,
  bassBoost: 0,
  clarity: 0,
  stereoWidth: 0.5,
  tubeWarmth: 0,
  crossfeed: 0,
  surroundReverb: 0,
  convolverEnabled: false,
  convolverMix: 0.35,
  convolverName: null,
  autoEqEnabled: false,
  autoEqName: null,
  autoEqPreampDb: 0,
  autoEqFilters: [],
  advanced: { ...DEFAULT_MASTER_FX_ADVANCED },
};

/**
 * Backward-compatible mapping from v1 MasterFX preset IDs -> AAE-2 Flagship preset IDs.
 */
export const LEGACY_MASTER_FX_PRESET_MAP: Record<LegacyMasterFxPresetId, FlagshipMasterFxPresetId> = {
  cinema_surround: 'aurune_stage_x',
  pulse_bass: 'aurune_viper_pro',
  harman_target: 'aurune_harman_lab',
  class_a_tube: 'aurune_midnight_ref',
  bs2b_studio: 'aurune_midnight_ref',
  aurune_prism_master: 'aurune_viper_pro',
  aurune_celestial_dome: 'aurune_dome_atmos',
  aurune_grand_hall: 'aurune_stage_x',
  aurune_reference_curve: 'aurune_harman_lab',
};

export function normalizeMasterFxPresetId(
  id: MasterFxPresetId | string | null | undefined
): 'off' | 'custom' | FlagshipMasterFxPresetId {
  if (!id || id === 'off') return 'off';
  if (id === 'custom') return 'custom';
  if (id in AURUNE_TRAINED_PROFILES) return id as FlagshipMasterFxPresetId;
  if (id in LEGACY_MASTER_FX_PRESET_MAP) {
    return LEGACY_MASTER_FX_PRESET_MAP[id as LegacyMasterFxPresetId];
  }
  return 'off';
}

const CANONICAL_OUTPUT_DEVICE_ORDER: readonly OutputDeviceProfileId[] = [
  'in_ear',
  'over_ear',
  'laptop_speaker',
  'phone_speaker',
  'desktop_monitors',
  'car_audio',
] as const;

export const OUTPUT_DEVICE_PROFILES: readonly OutputDeviceProfileDefinition[] =
  CANONICAL_OUTPUT_DEVICE_ORDER.map((id) => {
    const p = AURUNE_DDC_V3_PROFILES[id];
    return {
      id: p.id,
      name: p.name,
      shortName: p.shortName,
      subtitle: p.subtitle,
      subProtectionHz: p.subProtectionHz,
      preampDb: p.preampDb,
      firTaps: p.firTaps,
      filters: p.filters.map((f) => ({ ...f })),
      physics: { ...p.physics },
      trainerDevice: p.trainerDevice,
      epochs: p.epochs,
      metrics: { ...p.metrics },
      firLeft: p.firLeft,
      firRight: p.firRight,
    };
  });

export function getOutputDeviceProfile(id?: OutputDeviceProfileId | null): OutputDeviceProfileDefinition {
  return OUTPUT_DEVICE_PROFILES.find((d) => d.id === id) ?? OUTPUT_DEVICE_PROFILES[1]; // default over_ear
}

export const MASTER_FX_PRESETS: readonly MasterFxPresetDefinition[] = [
  {
    id: 'off',
    name: '原声直通',
    badge: 'Bypass',
    benchmark: 'Bit-Clean Direct',
    subtitle: '零染色纯直通信号链路（零额外 DSP 开销）',
    accentColor: '#b9b4a8',
    spatialMode: 'off',
    params: {
      bassBoost: 0,
      clarity: 0,
      stereoWidth: 0.5,
      tubeWarmth: 0,
      crossfeed: 0,
      surroundReverb: 0,
    },
    voicing: { lowShelfDb: 0, mudCutDb: 0, presenceDb: 0, airShelfDb: 0, fatigueCutDb: 0 },
    advanced: { ...DEFAULT_MASTER_FX_ADVANCED },
  },
  {
    id: 'aurune_viper_pro',
    name: 'Aurune 棱镜母带',
    badge: '极微解析',
    benchmark: 'Aurune AAE-3 极微解析母带',
    subtitle: '4 段向上微细节提亮 · 深度次低音脉冲 · 丝滑空气泛音与零削波限幅',
    accentColor: '#ff9676',
    spatialMode: AURUNE_TRAINED_PROFILES.aurune_viper_pro.spatialMode,
    params: { ...AURUNE_TRAINED_PROFILES.aurune_viper_pro.coreParams },
    voicing: { ...AURUNE_TRAINED_PROFILES.aurune_viper_pro.voicing },
    advanced: { ...AURUNE_TRAINED_PROFILES.aurune_viper_pro.advanced },
  },
  {
    id: 'aurune_dome_atmos',
    name: 'Aurune 穹顶声景',
    badge: '三维全景',
    benchmark: 'Aurune AAE-3 穹顶三维声场',
    subtitle: '分轨三维对象摆位 · 头顶仰角声场与物理早反射 · 主唱前中锁焦',
    accentColor: '#e6c37a',
    spatialMode: AURUNE_TRAINED_PROFILES.aurune_dome_atmos.spatialMode,
    params: { ...AURUNE_TRAINED_PROFILES.aurune_dome_atmos.coreParams },
    voicing: { ...AURUNE_TRAINED_PROFILES.aurune_dome_atmos.voicing },
    advanced: { ...AURUNE_TRAINED_PROFILES.aurune_dome_atmos.advanced },
  },
  {
    id: 'aurune_aurora_orbit',
    name: 'Aurune 极光环游',
    badge: '伴奏环绕',
    benchmark: 'Aurune AAE-3 伴奏三维环游',
    subtitle: '主唱稳锁正前绝不晃晕 · 伴奏双声源经双耳 HRTF 沿脑后弧线柔顺环绕',
    accentColor: '#66e2ff',
    spatialMode: AURUNE_TRAINED_PROFILES.aurune_aurora_orbit.spatialMode,
    params: { ...AURUNE_TRAINED_PROFILES.aurune_aurora_orbit.coreParams },
    voicing: { ...AURUNE_TRAINED_PROFILES.aurune_aurora_orbit.voicing },
    advanced: { ...AURUNE_TRAINED_PROFILES.aurune_aurora_orbit.advanced },
  },
  {
    id: 'aurune_velvet_vocal',
    name: 'Aurune 丝绒人声',
    badge: '贴耳人声',
    benchmark: 'Aurune AAE-3 贴耳人声提纯',
    subtitle: '分轨人声提纯与顺滑光电压缩 · 伴奏中频动态让位 · 主唱如耳畔清唱',
    accentColor: '#f7a8d8',
    spatialMode: AURUNE_TRAINED_PROFILES.aurune_velvet_vocal.spatialMode,
    params: { ...AURUNE_TRAINED_PROFILES.aurune_velvet_vocal.coreParams },
    voicing: { ...AURUNE_TRAINED_PROFILES.aurune_velvet_vocal.voicing },
    advanced: { ...AURUNE_TRAINED_PROFILES.aurune_velvet_vocal.advanced },
  },
  {
    id: 'aurune_stage_x',
    name: 'Aurune 音乐厅堂',
    badge: '实感厅堂',
    benchmark: 'Aurune AAE-3 物理厅堂声学',
    subtitle: '8 路 FDN 物理音乐厅卷积 · 底鼓贝斯干脆锁中 · 伴奏环抱大厅空气感',
    accentColor: '#7ebdff',
    spatialMode: AURUNE_TRAINED_PROFILES.aurune_stage_x.spatialMode,
    params: { ...AURUNE_TRAINED_PROFILES.aurune_stage_x.coreParams },
    voicing: { ...AURUNE_TRAINED_PROFILES.aurune_stage_x.voicing },
    advanced: { ...AURUNE_TRAINED_PROFILES.aurune_stage_x.advanced },
  },
  {
    id: 'aurune_harman_lab',
    name: 'Aurune 净耳参考',
    badge: '平衡基准',
    benchmark: 'Aurune AAE-3 录音室平衡基准',
    subtitle: '平直自然声学参考曲线 · 轻度弱音解析提亮 · 压缩高频泛音重建',
    accentColor: '#86d9b4',
    spatialMode: AURUNE_TRAINED_PROFILES.aurune_harman_lab.spatialMode,
    params: { ...AURUNE_TRAINED_PROFILES.aurune_harman_lab.coreParams },
    voicing: { ...AURUNE_TRAINED_PROFILES.aurune_harman_lab.voicing },
    advanced: { ...AURUNE_TRAINED_PROFILES.aurune_harman_lab.advanced },
  },
  {
    id: 'aurune_midnight_ref',
    name: 'Aurune 极夜护耳',
    badge: '深夜护耳',
    benchmark: 'Aurune AAE-3 深夜低音量监听',
    subtitle: '精密 BS2B 双耳自然互馈 · 低音量温润补偿 · 柔化疲劳带久听不累',
    accentColor: '#c3a6ff',
    spatialMode: AURUNE_TRAINED_PROFILES.aurune_midnight_ref.spatialMode,
    params: { ...AURUNE_TRAINED_PROFILES.aurune_midnight_ref.coreParams },
    voicing: { ...AURUNE_TRAINED_PROFILES.aurune_midnight_ref.voicing },
    advanced: { ...AURUNE_TRAINED_PROFILES.aurune_midnight_ref.advanced },
  },
  {
    id: 'aurune_speaker_max',
    name: 'Aurune 澎湃外放',
    badge: '外放增强',
    benchmark: 'Aurune AAE-3 扬声器声学补偿',
    subtitle: '基频缺失 2/3/4 次谐波合成 · 外放串扰抵消 · 人声抗掩蔽零破音',
    accentColor: '#f5d26a',
    spatialMode: AURUNE_TRAINED_PROFILES.aurune_speaker_max.spatialMode,
    params: { ...AURUNE_TRAINED_PROFILES.aurune_speaker_max.coreParams },
    voicing: { ...AURUNE_TRAINED_PROFILES.aurune_speaker_max.voicing },
    advanced: { ...AURUNE_TRAINED_PROFILES.aurune_speaker_max.advanced },
  },
] as const;

export function getMasterFxPresetById(id: MasterFxPresetId): MasterFxPresetDefinition | null {
  const normalized = normalizeMasterFxPresetId(id);
  if (normalized === 'custom') return null;
  return MASTER_FX_PRESETS.find((p) => p.id === normalized) ?? null;
}

export function buildMasterFxFromPreset(
  presetId: Exclude<MasterFxPresetId, 'custom'>,
  prev?: Partial<MasterAudioFxSettings> | null
): MasterAudioFxSettings {
  const normalized = normalizeMasterFxPresetId(presetId);
  const def = MASTER_FX_PRESETS.find((p) => p.id === normalized) ?? MASTER_FX_PRESETS[0];
  return {
    preset: def.id,
    modPresetId: null,
    customSpatialMode: undefined,
    customVoicing: undefined,
    outputDevice: prev?.outputDevice ?? DEFAULT_MASTER_FX_SETTINGS.outputDevice,
    effectIntensity: clampRange(prev?.effectIntensity ?? 1.0, 0, 1.5),
    strictLoudnessLock: Boolean(prev?.strictLoudnessLock),
    abBypass: false,
    ...def.params,
    convolverEnabled: Boolean(prev?.convolverEnabled),
    convolverMix: clamp01(prev?.convolverMix ?? DEFAULT_MASTER_FX_SETTINGS.convolverMix),
    convolverName: prev?.convolverName ?? null,
    autoEqEnabled: Boolean(prev?.autoEqEnabled),
    autoEqName: prev?.autoEqName ?? null,
    autoEqPreampDb: clampRange(prev?.autoEqPreampDb ?? 0, -18, 6),
    autoEqFilters: Array.isArray(prev?.autoEqFilters) ? [...prev.autoEqFilters] : [],
    advanced: { ...def.advanced },
  };
}

export interface ComputedMasterFxDspParams {
  /** True when every single DSP stage can stay strictly transparent (0 CPU overhead) */
  isBypassed: boolean;
  /** Resolved canonical preset ID */
  resolvedPreset: 'off' | 'custom' | FlagshipMasterFxPresetId;
  /** Spatial engine algorithm */
  spatialMode: SpatialEngineMode;
  /** Output device profile ID */
  outputDevice: OutputDeviceProfileId;
  /** Global acoustic intensity scale (0..1.5, default 1.0) */
  effectIntensity: number;
  /** True = strict <=0.25 LU equal-loudness blind A/B mode; false = vivid mid-backbone listening mode */
  strictLoudnessLock: boolean;
  /** Dynamic headroom allowance in vivid listening mode (0 dB when strictLoudnessLock is true) */
  vividHeadroomDb: number;
  /** Sub (<110Hz) dynamic kick punch depth (0..1.2) */
  bassPunch: number;
  /** 5-band mastering voicing filter gains (dB) */
  lowShelfDb: number;
  mudCutDb: number;
  presenceDb: number;
  airShelfDb: number;
  fatigueCutDb: number;
  /** Psychoacoustic sub-bass harmonic exciter wet send (0..0.52) */
  bassExciterWet: number;
  /** Vocal-safe high-frequency air exciter wet send (0..0.34) */
  airExciterWet: number;
  /** Class-A asymmetric triode tube wet mix (0..0.62) & matching dry blend */
  tubeWet: number;
  tubeDry: number;
  /** Mid-Side stereo matrix gains applied ONLY to frequencies >= 110Hz (sub-bass stays locked in Mid!) */
  msMidGain: number;
  msSideGain: number;
  /** BS2B headphone crossfeed direct & delayed-LPF cross gains */
  crossfeedDirectGain: number;
  crossfeedCrossGain: number;
  /** Built-in spatial BRIR / early-reflections stereo convolver wet/dry */
  cinemaReverbWet: number;
  cinemaReverbDry: number;
  /** Custom user .wav/.irs convolver wet/dry */
  customConvolverWet: number;
  customConvolverDry: number;
  /** AAE-2 advanced worklet stage parameters */
  clariFiAmount: number;
  transientAttack: number;
  transientSustain: number;
  deEsserAmount: number;
  vocalFocus: number;
  mudControl: number;
  spatialHeight: number;
  diffSurround: number;
  iso226Loudness: number;
  autoMakeupEnabled: boolean;
  truePeakCeilingDb: number;
  /** AAE-3: 4-band Upward Micro-Detail Compression / weak-detail lift (0..1) */
  upwardDetailLift: number;
  /** AAE-3: Sidechain Vocal Pocket accompaniment ducking + optical vocal polish (0..1) */
  vocalPocketDucking: number;
  /** AAE-3: Stem-aware 3D spatial object separation (0..1) */
  stemSpatialSeparation: number;
  /** AAE-3: Accompaniment-only 3D binaural orbit rate in Hz (0..0.35) */
  orbitSpeedHz: number;
  multiband: [
    MultibandBandDynamics,
    MultibandBandDynamics,
    MultibandBandDynamics,
    MultibandBandDynamics,
  ];
  /** Device + AutoEQ DDC parametric filters (up to 16 high-precision bands) */
  ddcFilters: ParametricFilterBand[];
  ddcPreampDb: number;
  /** AuruneDDC-v3 512-tap stereo minimum-phase FIR convolver blend */
  ddcFirActive: boolean;
  ddcFirWet: number;
  ddcFirDry: number;
  /** AuruneDDC-v3 dynamic transducer excursion, virtual-bass & anti-masking physics */
  ddcPhysics: TrainedDdcPhysicsParams;
  /** Static loudness-matched output compensation gain (linear) */
  makeupGain: number;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function clampRange(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

/**
 * Pure deterministic acoustic parameter solver for Aurune Acoustic Engine v2 (AAE-2).
 * Guarantees:
 * - Zero-coloration bypass when preset === 'off' and all user controls are neutral, OR abBypass === true, OR hifiBypass === true
 * - 100% backward compatibility with legacy v1 preset IDs
 * - Bass-anchored Mid-Side widening (<110Hz strictly mono-locked) with constant-energy RMS compensation
 * - De-essed air excitement, Clari-Fi lossless guard, 4-band Linkwitz-Riley dynamics & strict loudness alignment
 */
export function computeMasterFxDspParams(
  rawSettings: Partial<MasterAudioFxSettings> | null | undefined,
  options?: { hifiBypass?: boolean; hasCustomIrLoaded?: boolean; volumeNorm?: number }
): ComputedMasterFxDspParams {
  const s: MasterAudioFxSettings = {
    ...DEFAULT_MASTER_FX_SETTINGS,
    ...(rawSettings ?? {}),
  };
  const resolvedPreset = normalizeMasterFxPresetId(s.preset);
  const hifiBypass = Boolean(options?.hifiBypass);
  const abBypass = Boolean(s.abBypass);
  const hasCustomIr = Boolean(options?.hasCustomIrLoaded);
  const volumeNorm = clampRange(options?.volumeNorm ?? 0.65, 0.05, 1.0);
  const outputDevice = getOutputDeviceProfile(s.outputDevice).id;
  const effectIntensity = clampRange(s.effectIntensity ?? 1.0, 0, 1.5);
  const strictLoudnessLock = Boolean(s.strictLoudnessLock);

  const bass = clamp01(s.bassBoost);
  const clarity = clamp01(s.clarity);
  const widthNorm = clamp01(s.stereoWidth);
  const tube = clamp01(s.tubeWarmth);
  const crossfeed = clamp01(s.crossfeed);
  const surround = clamp01(s.surroundReverb);
  const customConvActive = s.convolverEnabled && hasCustomIr && clamp01(s.convolverMix) > 0.005;
  const autoEqActive = Boolean(s.autoEqEnabled && Array.isArray(s.autoEqFilters) && s.autoEqFilters.length > 0);
  const ddcExplicitDeviceActive = outputDevice !== 'over_ear';

  const isNeutralSliders =
    bass < 0.005 &&
    clarity < 0.005 &&
    Math.abs(widthNorm - 0.5) < 0.005 &&
    tube < 0.005 &&
    crossfeed < 0.005 &&
    surround < 0.005;

  if (
    hifiBypass ||
    abBypass ||
    (effectIntensity < 0.005 && !customConvActive && !autoEqActive) ||
    (resolvedPreset === 'off' && isNeutralSliders && !customConvActive && !autoEqActive && !ddcExplicitDeviceActive)
  ) {
    return {
      isBypassed: true,
      resolvedPreset,
      spatialMode: 'off',
      outputDevice,
      effectIntensity,
      strictLoudnessLock,
      vividHeadroomDb: 0,
      bassPunch: 0,
      lowShelfDb: 0,
      mudCutDb: 0,
      presenceDb: 0,
      airShelfDb: 0,
      fatigueCutDb: 0,
      bassExciterWet: 0,
      airExciterWet: 0,
      tubeWet: 0,
      tubeDry: 1,
      msMidGain: 1,
      msSideGain: 1,
      crossfeedDirectGain: 1,
      crossfeedCrossGain: 0,
      cinemaReverbWet: 0,
      cinemaReverbDry: 1,
      customConvolverWet: 0,
      customConvolverDry: 1,
      clariFiAmount: 0,
      transientAttack: 0,
      transientSustain: 0,
      deEsserAmount: 0,
      vocalFocus: 0,
      mudControl: 0,
      spatialHeight: 0,
      diffSurround: 0,
      iso226Loudness: 0,
      autoMakeupEnabled: true,
      truePeakCeilingDb: -1.0,
      upwardDetailLift: 0,
      vocalPocketDucking: 0,
      stemSpatialSeparation: 0,
      orbitSpeedHz: 0,
      multiband: DEFAULT_MASTER_FX_ADVANCED.multiband!,
      ddcFilters: [],
      ddcPreampDb: 0,
      ddcFirActive: false,
      ddcFirWet: 0,
      ddcFirDry: 1,
      ddcPhysics: { ...NEUTRAL_DDC_PHYSICS },
      makeupGain: 1,
    };
  }

  const presetDef = getMasterFxPresetById(resolvedPreset);
  const baseAdv = presetDef?.advanced ?? DEFAULT_MASTER_FX_ADVANCED;
  const adv: MasterFxAdvancedParams = {
    ...baseAdv,
    ...(s.advanced ?? {}),
  };

  // ISO 226 dynamic low-volume contour (gently restores warmth & air only when volume < 55%)
  const lowVolFactor = Math.max(0, (0.55 - volumeNorm) / 0.5) * clamp01(adv.iso226Loudness);
  const isoLowBoostDb = lowVolFactor * 2.2;
  const isoAirBoostDb = lowVolFactor * 1.1;

  let lowShelfDb: number;
  let mudCutDb: number;
  let presenceDb: number;
  let airShelfDb: number;
  let fatigueCutDb: number;

  // Explicit customVoicing (e.g. imported .aurunefx or user-trained profile) takes priority over built-in preset voicing!
  if (s.customVoicing) {
    const cv = s.customVoicing;
    const fb = presetDef && presetDef.id !== 'off' ? presetDef.voicing : null;
    lowShelfDb = ((cv.lowShelfDb ?? fb?.lowShelfDb ?? bass * 5.6 + tube * 1.4) + isoLowBoostDb) * effectIntensity;
    mudCutDb = (cv.mudCutDb ?? fb?.mudCutDb ?? -(bass * 1.8)) * effectIntensity;
    presenceDb = (cv.presenceDb ?? fb?.presenceDb ?? clarity * 2.2 + tube * 0.3) * effectIntensity;
    airShelfDb = ((cv.airShelfDb ?? fb?.airShelfDb ?? clarity * 3.8 - tube * 0.6) + isoAirBoostDb) * effectIntensity;
    fatigueCutDb = (cv.fatigueCutDb ?? fb?.fatigueCutDb ?? -(tube * 0.8)) * effectIntensity;
  } else if (presetDef && presetDef.id !== 'off') {
    lowShelfDb = (presetDef.voicing.lowShelfDb + isoLowBoostDb) * effectIntensity;
    mudCutDb = presetDef.voicing.mudCutDb * effectIntensity;
    presenceDb = presetDef.voicing.presenceDb * effectIntensity;
    airShelfDb = (presetDef.voicing.airShelfDb + isoAirBoostDb) * effectIntensity;
    fatigueCutDb = presetDef.voicing.fatigueCutDb * effectIntensity;
  } else {
    lowShelfDb = (bass * 5.6 + tube * 1.4 + isoLowBoostDb) * effectIntensity;
    mudCutDb = -(bass * 1.8) * effectIntensity;
    presenceDb = (clarity * 2.2 + tube * 0.3) * effectIntensity;
    airShelfDb = (clarity * 3.8 - tube * 0.6 + isoAirBoostDb) * effectIntensity;
    fatigueCutDb = -(tube * 0.8) * effectIntensity;
  }

  lowShelfDb = clampRange(lowShelfDb, -8.0, 9.5);
  mudCutDb = clampRange(mudCutDb, -5.5, 0);
  presenceDb = clampRange(presenceDb, -5.0, 5.8);
  airShelfDb = clampRange(airShelfDb, -5.5, 7.2);
  fatigueCutDb = clampRange(fatigueCutDb, -5.5, 0);

  // Mid-Side stereo width (>= 140Hz only; Sub <110Hz stays strictly mono-locked!):
  // 0 -> 0.0 (mono), 0.38 -> 0.76 (intimate midnight), 0.5 -> 1.0 (neutral), 0.96 -> 2.15 (Atmos dome), 1.0 -> 2.35
  const rawSide = widthNorm <= 0.5 ? widthNorm * 2.0 : 1.0 + (widthNorm - 0.5) * 2.5;
  const msSideGain = clampRange(1.0 + (rawSide - 1.0) * effectIntensity, 0, 2.35);
  // Keep Mid vocal center solidly anchored (never pulled down as Side expands!)
  const msMidGain = clampRange(1.0 + Math.max(0, msSideGain - 1.15) * 0.04, 0.96, 1.06);

  // Harmonic exciters (bold, unmistakably audible range, scaled by global effectIntensity)
  const bassExciterWet = clampRange(bass * 0.68 * effectIntensity, 0, 0.82);
  const airExciterWet = clampRange(clarity * 0.48 * effectIntensity, 0, 0.62);

  // Class-A Tube parallel blend
  const tubeWet = clampRange(tube * 0.76 * effectIntensity, 0, 0.88);
  const tubeDry = clampRange(1 - tubeWet * 0.48, 0.45, 1);

  // BS2B Headphone Crossfeed
  const crossfeedCrossGain = clampRange(crossfeed * 0.42 * Math.min(1.25, effectIntensity), 0, 0.48);
  const crossfeedDirectGain = clampRange(1 - crossfeedCrossGain * 0.4, 0.78, 1);

  // Built-in cinema spatial BRIR / early reflections wet/dry (vivid audible 3D dome wrap!)
  const cinemaReverbWet = clampRange(surround * 0.76 * effectIntensity, 0, 0.82);
  const cinemaReverbDry = clampRange(Math.sqrt(Math.max(0.52, 1 - cinemaReverbWet * cinemaReverbWet * 0.38)), 0.72, 1);

  // Custom .wav/.irs convolver mix (equal-power law)
  const customMix = customConvActive ? clamp01(s.convolverMix) : 0;
  const customConvolverWet = customConvActive ? Math.sin(customMix * Math.PI * 0.5) : 0;
  const customConvolverDry = customConvActive ? Math.cos(customMix * Math.PI * 0.5) : 1;

  // Device + AutoEQ DDC filter cascade + 512-tap Minimum-Phase FIR + Transducer Physics
  const devProfile = getOutputDeviceProfile(outputDevice);
  const ddcScale = clampRange(Math.min(1.15, effectIntensity), 0, 1.15);
  const ddcFilters: ParametricFilterBand[] = devProfile.filters.map((f) => ({
    type: f.type,
    freqHz: f.freqHz,
    gainDb: f.type === 'highpass' || f.type === 'lowpass' ? 0 : Number((f.gainDb * ddcScale).toFixed(2)),
    q: f.q,
  }));
  let ddcPreampDb = clampRange(devProfile.preampDb * Math.min(1.0, effectIntensity), -12, 4);
  if (autoEqActive && s.autoEqFilters) {
    for (const band of s.autoEqFilters.slice(0, 6)) {
      ddcFilters.push({
        type: band.type,
        freqHz: clampRange(band.freqHz, 20, 20000),
        gainDb: clampRange(band.gainDb, -18, 18),
        q: clampRange(band.q, 0.2, 12),
      });
    }
    ddcPreampDb = clampRange(ddcPreampDb + (s.autoEqPreampDb ?? 0), -18, 6);
  }
  const ddcFirWet = Number(
    clamp01((devProfile.firLeft.length >= 128 ? devProfile.physics.firWet : 0) * Math.min(1.0, effectIntensity)).toFixed(4)
  );
  const ddcFirDry = Number((1 - ddcFirWet).toFixed(4));
  const ddcFirActive = ddcFirWet > 0.005;
  const ddcPhysics: TrainedDdcPhysicsParams =
    outputDevice === 'over_ear' && resolvedPreset === 'custom' && adv.autoMakeupEnabled === false
      ? { ...NEUTRAL_DDC_PHYSICS }
      : {
          virtualBassHarmonic: Number((devProfile.physics.virtualBassHarmonic * ddcScale).toFixed(4)),
          excursionProtection: Number(clamp01(devProfile.physics.excursionProtection * ddcScale).toFixed(4)),
          earCanalDeEss: Number((devProfile.physics.earCanalDeEss * ddcScale).toFixed(4)),
          pinnaCrossfeed: Number((devProfile.physics.pinnaCrossfeed * ddcScale).toFixed(4)),
          nearfieldWidth: Number((devProfile.physics.nearfieldWidth * ddcScale).toFixed(4)),
          vocalUnmasking: Number((devProfile.physics.vocalUnmasking * ddcScale).toFixed(4)),
          mudDeBoom: Number((devProfile.physics.mudDeBoom * ddcScale).toFixed(4)),
          firWet: ddcFirWet,
        };

  // Static loudness-matched makeup gain estimate (refined in real-time by Stage 5 Auto-Makeup)
  const estimatedBoostDb =
    Math.max(0, lowShelfDb) * 0.22 +
    Math.max(0, presenceDb) * 0.22 +
    Math.max(0, airShelfDb) * 0.12 +
    bassExciterWet * 1.9 +
    airExciterWet * 1.1 +
    tubeWet * 0.7 +
    Math.max(0, msSideGain - 1) * 0.45;
  const makeupDb = clampRange(-estimatedBoostDb * 0.75, -4.2, 0.4);
  const makeupGain = Math.pow(10, makeupDb / 20);

  // Vivid listening dynamic headroom (+0.7..+1.5 dB for flagship high-impact profiles; 0 dB in strict A/B or midnight/custom-flat)
  let baseVividDb = 0;
  if (!strictLoudnessLock && presetDef && presetDef.id !== 'off') {
    if (presetDef.id === 'aurune_midnight_ref') baseVividDb = -0.2;
    else if (presetDef.id === 'aurune_harman_lab') baseVividDb = 0.75;
    else if (presetDef.id === 'aurune_dome_atmos') baseVividDb = 1.0;
    else if (presetDef.id === 'aurune_aurora_orbit') baseVividDb = 1.05;
    else if (presetDef.id === 'aurune_velvet_vocal') baseVividDb = 0.95;
    else if (presetDef.id === 'aurune_stage_x') baseVividDb = 1.15;
    else if (presetDef.id === 'aurune_viper_pro') baseVividDb = 1.45;
    else if (presetDef.id === 'aurune_speaker_max') baseVividDb = 1.55;
  }
  const vividHeadroomDb = Number(clampRange(baseVividDb * Math.min(1.25, effectIntensity), -0.5, 1.8).toFixed(2));

  const bassPunchRaw = adv.bassPunch ?? Math.max(0, bass * 0.6);
  const bassPunch = clampRange(bassPunchRaw * effectIntensity, 0, 1.35);
  const transientAttack = clampRange(adv.transientAttack * effectIntensity, -0.5, 1.25);
  const transientSustain = clampRange(adv.transientSustain * effectIntensity, -0.35, 0.45);
  const deEsserAmount = clampRange(adv.deEsserAmount, 0, 0.5);
  const vocalFocus = clampRange(adv.vocalFocus * Math.min(1.25, effectIntensity), 0, 1.0);
  const mudControl = clampRange(adv.mudControl * Math.min(1.25, effectIntensity), 0, 1.0);
  const diffSurround = clampRange(adv.diffSurround * effectIntensity, 0, 1.0);
  const clariFiAmount = clampRange(adv.clariFiAmount * Math.min(1.2, effectIntensity), 0, 1.0);
  const upwardDetailLift = clampRange((adv.upwardDetailLift ?? 0) * Math.min(1.25, effectIntensity), 0, 1.0);
  const vocalPocketDucking = clampRange((adv.vocalPocketDucking ?? 0) * Math.min(1.25, effectIntensity), 0, 1.0);
  const stemSpatialSeparation = clampRange((adv.stemSpatialSeparation ?? 0) * Math.min(1.2, effectIntensity), 0, 1.0);
  const orbitSpeedHz = clampRange(adv.orbitSpeedHz ?? 0, 0, 0.35);

  const mb = (adv.multiband ?? DEFAULT_MASTER_FX_ADVANCED.multiband!).map((b) => ({
    thresholdDb: clampRange(b.thresholdDb, -36, 0),
    ratio: clampRange(1 + (b.ratio - 1) * Math.min(1.2, effectIntensity), 1, 8),
    attackMs: clampRange(b.attackMs, 1, 60),
    releaseMs: clampRange(b.releaseMs, 20, 400),
    gainDb: clampRange(b.gainDb * effectIntensity, -6, 6),
  })) as [MultibandBandDynamics, MultibandBandDynamics, MultibandBandDynamics, MultibandBandDynamics];

  return {
    isBypassed: false,
    resolvedPreset,
    spatialMode:
      s.customSpatialMode ??
      presetDef?.spatialMode ??
      (crossfeed > 0.4 ? 'bs2b_nearfield' : surround > 0.2 ? 'grand_hall_ir' : 'off'),
    outputDevice,
    effectIntensity: Number(effectIntensity.toFixed(2)),
    strictLoudnessLock,
    vividHeadroomDb,
    bassPunch: Number(bassPunch.toFixed(4)),
    lowShelfDb: Number(lowShelfDb.toFixed(2)),
    mudCutDb: Number(mudCutDb.toFixed(2)),
    presenceDb: Number(presenceDb.toFixed(2)),
    airShelfDb: Number(airShelfDb.toFixed(2)),
    fatigueCutDb: Number(fatigueCutDb.toFixed(2)),
    bassExciterWet: Number(bassExciterWet.toFixed(4)),
    airExciterWet: Number(airExciterWet.toFixed(4)),
    tubeWet: Number(tubeWet.toFixed(4)),
    tubeDry: Number(tubeDry.toFixed(4)),
    msMidGain: Number(msMidGain.toFixed(4)),
    msSideGain: Number(msSideGain.toFixed(4)),
    crossfeedDirectGain: Number(crossfeedDirectGain.toFixed(4)),
    crossfeedCrossGain: Number(crossfeedCrossGain.toFixed(4)),
    cinemaReverbWet: Number(cinemaReverbWet.toFixed(4)),
    cinemaReverbDry: Number(cinemaReverbDry.toFixed(4)),
    customConvolverWet: Number(customConvolverWet.toFixed(4)),
    customConvolverDry: Number(customConvolverDry.toFixed(4)),
    clariFiAmount: Number(clariFiAmount.toFixed(4)),
    transientAttack: Number(transientAttack.toFixed(4)),
    transientSustain: Number(transientSustain.toFixed(4)),
    deEsserAmount: Number(deEsserAmount.toFixed(4)),
    vocalFocus: Number(vocalFocus.toFixed(4)),
    mudControl: Number(mudControl.toFixed(4)),
    spatialHeight: Number(clamp01(adv.spatialHeight * effectIntensity).toFixed(4)),
    diffSurround: Number(diffSurround.toFixed(4)),
    iso226Loudness: Number(clamp01(adv.iso226Loudness).toFixed(4)),
    autoMakeupEnabled: Boolean(adv.autoMakeupEnabled ?? true),
    truePeakCeilingDb: Number(clampRange(adv.truePeakCeilingDb ?? -1.0, -2.0, -0.5).toFixed(2)),
    upwardDetailLift: Number(upwardDetailLift.toFixed(4)),
    vocalPocketDucking: Number(vocalPocketDucking.toFixed(4)),
    stemSpatialSeparation: Number(stemSpatialSeparation.toFixed(4)),
    orbitSpeedHz: Number(orbitSpeedHz.toFixed(4)),
    multiband: mb,
    ddcFilters,
    ddcPreampDb: Number(ddcPreampDb.toFixed(2)),
    ddcFirActive,
    ddcFirWet,
    ddcFirDry,
    ddcPhysics,
    makeupGain: Number(makeupGain.toFixed(4)),
  };
}

/**
 * Parses open-source MIT AutoEQ / EqualizerAPO `ParametricEQ.txt` text into safe biquad bands.
 * Example lines:
 *   Preamp: -4.2 dB
 *   Filter 1: ON PK Fc 105 Hz Gain 3.4 dB Q 0.70
 *   Filter 2: ON LSC Fc 105 Hz Gain 2.5 dB Q 0.71
 */
export function parseAutoEqParametricText(rawText: string): {
  ok: boolean;
  preampDb: number;
  filters: ParametricFilterBand[];
  warnings: string[];
  error?: string;
} {
  if (!rawText || typeof rawText !== 'string' || !rawText.trim()) {
    return { ok: false, preampDb: 0, filters: [], warnings: [], error: 'AutoEQ 文本为空' };
  }

  let preampDb = 0;
  const filters: ParametricFilterBand[] = [];
  const warnings: string[] = [];

  const lines = rawText.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;

    const preampMatch = /^Preamp:\s*([+-]?\d+(?:\.\d+)?)\s*dB/i.exec(line);
    if (preampMatch) {
      preampDb = clampRange(Number(preampMatch[1]), -18, 6);
      continue;
    }

    const filterMatch =
      /^Filter\s+\d+:\s*(ON|OFF)\s+([A-Z0-9_-]+)\s+Fc\s+(\d+(?:\.\d+)?)\s*Hz\s+Gain\s+([+-]?\d+(?:\.\d+)?)\s*dB(?:\s+Q\s+(\d+(?:\.\d+)?))?/i.exec(
        line
      );
    if (!filterMatch) continue;

    const enabled = filterMatch[1].toUpperCase() === 'ON';
    if (!enabled) continue;

    const rawType = filterMatch[2].toUpperCase();
    let type: ParametricFilterBand['type'] = 'peaking';
    if (rawType === 'PK' || rawType === 'PEAK' || rawType === 'PEAKING') type = 'peaking';
    else if (rawType === 'LS' || rawType === 'LSC' || rawType === 'LOWSHELF') type = 'lowshelf';
    else if (rawType === 'HS' || rawType === 'HSC' || rawType === 'HIGHSHELF') type = 'highshelf';
    else if (rawType === 'HP' || rawType === 'HPQ' || rawType === 'HIGHPASS') type = 'highpass';
    else if (rawType === 'LP' || rawType === 'LPQ' || rawType === 'LOWPASS') type = 'lowpass';
    else {
      warnings.push(`已跳过不支持的滤波器类型: ${rawType}`);
      continue;
    }

    const freqHz = clampRange(Number(filterMatch[3]), 20, 20000);
    const gainDb = clampRange(Number(filterMatch[4]), -18, 18);
    const q = clampRange(Number(filterMatch[5] ?? 0.71), 0.2, 12);

    if (filters.length < 10) {
      filters.push({
        type,
        freqHz: Number(freqHz.toFixed(1)),
        gainDb: Number(gainDb.toFixed(2)),
        q: Number(q.toFixed(3)),
      });
    } else {
      warnings.push('已截断超过 10 段的多余滤波器以保证移动端低延迟');
      break;
    }
  }

  if (filters.length === 0) {
    return {
      ok: false,
      preampDb: 0,
      filters: [],
      warnings,
      error: '未解析到有效的 AutoEQ Filter 参数行（支持标准 EqualizerAPO ParametricEQ 格式）',
    };
  }

  return { ok: true, preampDb: Number(preampDb.toFixed(2)), filters, warnings };
}

/**
 * Serializes an Aurune `.aurunefx` v2 acoustic recipe package with schema metadata.
 */
export function serializeAuruneFxPackage(input: {
  name: string;
  author?: string;
  description?: string;
  settings: MasterAudioFxSettings;
}): string {
  const pkg: AuruneFxRecipePackage = {
    schema: 'aurunefx/v2',
    name: String(input.name || 'Aurune 自定义配方').slice(0, 64),
    author: String(input.author || 'Aurune User').slice(0, 48),
    description: input.description ? String(input.description).slice(0, 240) : undefined,
    createdAt: new Date().toISOString(),
    settings: {
      ...DEFAULT_MASTER_FX_SETTINGS,
      ...input.settings,
      abBypass: false,
    },
  };
  return JSON.stringify(pkg, null, 2) + '\n';
}

/**
 * Validates and safely parses an imported `.aurunefx` recipe JSON string.
 */
export function parseAuruneFxPackage(rawJson: string): {
  ok: boolean;
  pkg?: AuruneFxRecipePackage;
  error?: string;
} {
  try {
    const parsed = JSON.parse(rawJson) as Partial<AuruneFxRecipePackage>;
    if (!parsed || typeof parsed !== 'object' || parsed.schema !== 'aurunefx/v2') {
      return { ok: false, error: '无效的 .aurunefx 文件：缺少 schema="aurunefx/v2" 标识' };
    }
    if (!parsed.settings || typeof parsed.settings !== 'object') {
      return { ok: false, error: '无效的 .aurunefx 文件：缺少 settings 参数对象' };
    }
    const raw = parsed.settings;
    const preset = normalizeMasterFxPresetId(raw.preset);
    const dev = getOutputDeviceProfile(raw.outputDevice).id;
    const safeFilters: ParametricFilterBand[] = Array.isArray(raw.autoEqFilters)
      ? raw.autoEqFilters.slice(0, 10).map((f) => ({
          type:
            f.type === 'lowshelf' || f.type === 'highshelf' || f.type === 'highpass' || f.type === 'lowpass'
              ? f.type
              : 'peaking',
          freqHz: clampRange(Number(f.freqHz), 20, 20000),
          gainDb: clampRange(Number(f.gainDb), -18, 18),
          q: clampRange(Number(f.q), 0.2, 12),
        }))
      : [];

    const validSpatialModes = new Set<SpatialEngineMode>([
      'off',
      'dome_714_brir',
      'stage_51_ooh',
      'grand_hall_ir',
      'aurora_3d_orbit',
      'velvet_vocal_stage',
      'bs2b_nearfield',
      'diff_haas',
      'speaker_xtc',
    ]);
    const customSpatialMode =
      typeof raw.customSpatialMode === 'string' && validSpatialModes.has(raw.customSpatialMode as SpatialEngineMode)
        ? (raw.customSpatialMode as SpatialEngineMode)
        : undefined;
    const rawVoicing = raw.customVoicing && typeof raw.customVoicing === 'object' ? raw.customVoicing : undefined;
    const customVoicing = rawVoicing
      ? {
          ...(typeof rawVoicing.lowShelfDb === 'number' ? { lowShelfDb: clampRange(rawVoicing.lowShelfDb, -8, 9.5) } : {}),
          ...(typeof rawVoicing.mudCutDb === 'number' ? { mudCutDb: clampRange(rawVoicing.mudCutDb, -5.5, 0) } : {}),
          ...(typeof rawVoicing.presenceDb === 'number' ? { presenceDb: clampRange(rawVoicing.presenceDb, -5, 5.8) } : {}),
          ...(typeof rawVoicing.airShelfDb === 'number' ? { airShelfDb: clampRange(rawVoicing.airShelfDb, -5.5, 7.2) } : {}),
          ...(typeof rawVoicing.fatigueCutDb === 'number' ? { fatigueCutDb: clampRange(rawVoicing.fatigueCutDb, -5.5, 0) } : {}),
        }
      : undefined;
    const safeMultiband =
      Array.isArray(raw.advanced?.multiband) && raw.advanced.multiband.length === 4
        ? (raw.advanced.multiband.map((b) => ({
            thresholdDb: clampRange(Number(b?.thresholdDb ?? -16), -36, 0),
            ratio: clampRange(Number(b?.ratio ?? 2.0), 1, 8),
            attackMs: clampRange(Number(b?.attackMs ?? 12), 1, 60),
            releaseMs: clampRange(Number(b?.releaseMs ?? 110), 20, 400),
            gainDb: clampRange(Number(b?.gainDb ?? 0), -6, 6),
          })) as [MultibandBandDynamics, MultibandBandDynamics, MultibandBandDynamics, MultibandBandDynamics])
        : undefined;

    const sanitized: MasterAudioFxSettings = {
      preset,
      customSpatialMode,
      customVoicing,
      outputDevice: dev,
      effectIntensity: clampRange(Number(raw.effectIntensity ?? 1.0), 0, 1.5),
      strictLoudnessLock: Boolean(raw.strictLoudnessLock),
      abBypass: false,
      bassBoost: clamp01(Number(raw.bassBoost ?? 0)),
      clarity: clamp01(Number(raw.clarity ?? 0)),
      stereoWidth: clamp01(Number(raw.stereoWidth ?? 0.5)),
      tubeWarmth: clamp01(Number(raw.tubeWarmth ?? 0)),
      crossfeed: clamp01(Number(raw.crossfeed ?? 0)),
      surroundReverb: clamp01(Number(raw.surroundReverb ?? 0)),
      convolverEnabled: false,
      convolverMix: clamp01(Number(raw.convolverMix ?? 0.35)),
      convolverName: null,
      autoEqEnabled: Boolean(raw.autoEqEnabled && safeFilters.length > 0),
      autoEqName: raw.autoEqName ? String(raw.autoEqName).slice(0, 64) : null,
      autoEqPreampDb: clampRange(Number(raw.autoEqPreampDb ?? 0), -18, 6),
      autoEqFilters: safeFilters,
      advanced: raw.advanced
        ? {
            ...DEFAULT_MASTER_FX_ADVANCED,
            clariFiAmount: clamp01(Number(raw.advanced.clariFiAmount ?? 0)),
            transientAttack: clampRange(Number(raw.advanced.transientAttack ?? 0), -0.5, 1.0),
            transientSustain: clampRange(Number(raw.advanced.transientSustain ?? 0), -0.5, 0.5),
            bassPunch: clamp01(Number(raw.advanced.bassPunch ?? 0)),
            deEsserAmount: clampRange(Number(raw.advanced.deEsserAmount ?? 0), 0, 0.5),
            vocalFocus: clamp01(Number(raw.advanced.vocalFocus ?? 0)),
            mudControl: clamp01(Number(raw.advanced.mudControl ?? 0)),
            spatialHeight: clamp01(Number(raw.advanced.spatialHeight ?? 0)),
            diffSurround: clamp01(Number(raw.advanced.diffSurround ?? 0)),
            iso226Loudness: clamp01(Number(raw.advanced.iso226Loudness ?? 0)),
            autoMakeupEnabled: raw.advanced.autoMakeupEnabled !== false,
            truePeakCeilingDb: clampRange(Number(raw.advanced.truePeakCeilingDb ?? -1.0), -2.0, -0.5),
            upwardDetailLift: clamp01(Number(raw.advanced.upwardDetailLift ?? 0)),
            vocalPocketDucking: clamp01(Number(raw.advanced.vocalPocketDucking ?? 0)),
            stemSpatialSeparation: clamp01(Number(raw.advanced.stemSpatialSeparation ?? 0)),
            orbitSpeedHz: clampRange(Number(raw.advanced.orbitSpeedHz ?? 0), 0, 0.35),
            ...(safeMultiband ? { multiband: safeMultiband } : {}),
          }
        : undefined,
    };

    return {
      ok: true,
      pkg: {
        schema: 'aurunefx/v2',
        name: String(parsed.name || '导入配方').slice(0, 64),
        author: String(parsed.author || 'Unknown').slice(0, 48),
        description: parsed.description ? String(parsed.description).slice(0, 240) : undefined,
        createdAt: String(parsed.createdAt || new Date().toISOString()),
        settings: sanitized,
      },
    };
  } catch (err) {
    return { ok: false, error: `JSON 解析失败: ${(err as Error).message}` };
  }
}
