// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type { WeatherIconKind } from './types.js';

export const LEGACY_SPATIAL_MODE_IDS = [
  'nebula_vortex',
  'blackhole_accretion',
  'cover_particles',
  'star_waterfall',
  'lyric_dissolve',
  'astrolabe_clock',
  'kinetic_editorial',
  'quantum_sphere',
  'dna_helix',
  'aurora_ribbon',
  'cyber_cube',
  'tidal_ring',
  'sound_contour',
] as const;

export const NEW_V15_STAGE_MODE_IDS = [
  'rain_pane',
  'tide_editorial',
  'echo_scroll',
  'duet_dialogue',
  'orbit_ring',
  'minimal_still',
] as const;

export const BUILTIN_STAGE_MODE_IDS = [
  ...LEGACY_SPATIAL_MODE_IDS,
  ...NEW_V15_STAGE_MODE_IDS,
] as const;

export type BuiltinStageModeId = (typeof BUILTIN_STAGE_MODE_IDS)[number];
export type StageModeId = BuiltinStageModeId;

export type StageModeCategory = 'spatial_3d' | 'typography_pv' | 'atmospheric' | 'minimal';
export type StageRenderEngine = 'three_spatial' | 'webgl_shader' | 'canvas2d' | 'dom_glass';
export type StageSurfaceKind = 'main' | 'workbench' | 'obs' | 'video_export' | 'wallpaper';

export interface StageModeTuning {
  intensity: number; // 0..2 (effect energy/amplitude)
  density: number; // 0..2 (particle/rain/layer density)
  glow: number; // 0..2 (bloom/luminous aura)
  speed: number; // 0..2 (choreography speed multiplier)
  blur: number; // 0..2 (backdrop/depth-of-field softness)
  fontScale: number; // 0.6..2.0 (lyric typography multiplier)
}

export const DEFAULT_STAGE_MODE_TUNING: StageModeTuning = {
  intensity: 1.0,
  density: 1.0,
  glow: 1.0,
  speed: 1.0,
  blur: 1.0,
  fontScale: 1.0,
};

export interface StageWeatherSignal {
  weatherKind: WeatherIconKind;
  isDay: boolean;
  intensity: number; // 0..1
  temperatureC?: number;
}

export interface StageModeMeta {
  id: BuiltinStageModeId;
  name: string;
  sub: string;
  category: StageModeCategory;
  engine: StageRenderEngine;
  supportsLyrics: boolean;
  supportsChorus: boolean;
  supportsWeather: boolean;
  isNewInV15?: boolean;
  defaultTuning: StageModeTuning;
}

export const BUILTIN_STAGE_MODE_META: readonly StageModeMeta[] = [
  // ---- Original 13 3D & Typography PV Modes (100% Backwards-Compatible) ----
  {
    id: 'nebula_vortex',
    name: '星云漩涡',
    sub: '三臂鎏金星海',
    category: 'spatial_3d',
    engine: 'three_spatial',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING },
  },
  {
    id: 'blackhole_accretion',
    name: '黑洞吸积盘',
    sub: '视界光环与引力透镜',
    category: 'spatial_3d',
    engine: 'three_spatial',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING },
  },
  {
    id: 'cover_particles',
    name: '封面浮雕',
    sub: '专辑封面 3D 微粒声浪',
    category: 'spatial_3d',
    engine: 'three_spatial',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING },
  },
  {
    id: 'star_waterfall',
    name: '三体三日',
    sub: '三日凌空引力环绕',
    category: 'spatial_3d',
    engine: 'three_spatial',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING },
  },
  {
    id: 'lyric_dissolve',
    name: '词粒消散',
    sub: '纯歌词 3D 微粒聚合消散',
    category: 'typography_pv',
    engine: 'three_spatial',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING },
  },
  {
    id: 'astrolabe_clock',
    name: '时计星盘',
    sub: '精密星盘封面 · 指针歌词',
    category: 'typography_pv',
    engine: 'three_spatial',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING },
  },
  {
    id: 'kinetic_editorial',
    name: '浮光辞境',
    sub: '文字 PV 艺术排版 · 声律巨幕',
    category: 'typography_pv',
    engine: 'three_spatial',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING },
  },
  {
    id: 'quantum_sphere',
    name: '量子球体',
    sub: '谐振球壳与能级环',
    category: 'spatial_3d',
    engine: 'three_spatial',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING },
  },
  {
    id: 'dna_helix',
    name: '双螺旋星链',
    sub: '3D 量子生命螺旋',
    category: 'spatial_3d',
    engine: 'three_spatial',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING },
  },
  {
    id: 'aurora_ribbon',
    name: '极光丝带',
    sub: '流动光幕丝绸',
    category: 'spatial_3d',
    engine: 'three_spatial',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING },
  },
  {
    id: 'cyber_cube',
    name: '超立方矩阵',
    sub: '四维嵌套晶格与光核',
    category: 'spatial_3d',
    engine: 'three_spatial',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING },
  },
  {
    id: 'tidal_ring',
    name: '星环轨道',
    sub: '土星核与三层尘环',
    category: 'spatial_3d',
    engine: 'three_spatial',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING },
  },
  {
    id: 'sound_contour',
    name: '声波地形',
    sub: 'FFT 3D 发光波浪海',
    category: 'spatial_3d',
    engine: 'three_spatial',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING },
  },

  // ---- 6 Brand-New Clean-Room Original Modes (Sprint 1 v1.5) ----
  {
    id: 'rain_pane',
    name: '雨窗手笺',
    sub: '雨滴折射玻璃 · 海港散景笔触',
    category: 'atmospheric',
    engine: 'webgl_shader',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    isNewInV15: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING, blur: 1.15 },
  },
  {
    id: 'tide_editorial',
    name: '潮汐诗稿',
    sub: '出版级网格 · 镂空巨字翻页',
    category: 'typography_pv',
    engine: 'canvas2d',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    isNewInV15: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING, fontScale: 1.08 },
  },
  {
    id: 'echo_scroll',
    name: '流光叠影',
    sub: '多景深堆叠 · 柔焦镜头追踪',
    category: 'typography_pv',
    engine: 'canvas2d',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    isNewInV15: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING, blur: 1.1 },
  },
  {
    id: 'duet_dialogue',
    name: '双声对白',
    sub: '角色和声识别 · 左右液态气泡',
    category: 'typography_pv',
    engine: 'dom_glass',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    isNewInV15: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING },
  },
  {
    id: 'orbit_ring',
    name: '星轨环词',
    sub: '3D 透明星环 · 纵深环绕推进',
    category: 'spatial_3d',
    engine: 'three_spatial',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: true,
    isNewInV15: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING },
  },
  {
    id: 'minimal_still',
    name: '静谧极简',
    sub: '零动效极省电 · 纯粹居中诗行',
    category: 'minimal',
    engine: 'dom_glass',
    supportsLyrics: true,
    supportsChorus: true,
    supportsWeather: false,
    isNewInV15: true,
    defaultTuning: { ...DEFAULT_STAGE_MODE_TUNING, speed: 0.2, glow: 0.65 },
  },
] as const;

export const STAGE_MODE_MANIFEST = BUILTIN_STAGE_MODE_META;

const BUILTIN_SET = new Set<string>(BUILTIN_STAGE_MODE_IDS);

export function isBuiltinStageModeId(value: unknown): value is BuiltinStageModeId {
  return typeof value === 'string' && BUILTIN_SET.has(value);
}

export function resolveStageModeMeta(id: string): StageModeMeta {
  return (
    BUILTIN_STAGE_MODE_META.find((m) => m.id === id) ?? BUILTIN_STAGE_MODE_META[0]
  );
}

export function normalizeStageModeTuning(
  override?: Partial<StageModeTuning> | null,
  base: StageModeTuning = DEFAULT_STAGE_MODE_TUNING
): StageModeTuning {
  const clamp = (v: unknown, min: number, max: number, fallback: number): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  };
  return {
    intensity: clamp(override?.intensity, 0, 2, base.intensity),
    density: clamp(override?.density, 0, 2, base.density),
    glow: clamp(override?.glow, 0, 2, base.glow),
    speed: clamp(override?.speed, 0, 2, base.speed),
    blur: clamp(override?.blur, 0, 2, base.blur),
    fontScale: clamp(override?.fontScale, 0.6, 2.0, base.fontScale),
  };
}
