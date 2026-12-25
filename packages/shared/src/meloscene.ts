// SPDX-License-Identifier: GPL-3.0-only

import { BUILTIN_STAGE_MODE_IDS, currentStageModeId, type StageModeTuning } from './stage-modes.js';
import { BUILTIN_BACKGROUND_LAYER_IDS, BUILTIN_LYRIC_LAYER_IDS } from './stage-layers.js';
import { LYRIC_FONT_CATALOG } from './constants.js';
import type {
  BackdropType,
  BeatFxMode,
  EqPresetId,
  MeloScenePack,
  QualityTier,
  SceneId,
  SpatialInteractionMode,
  StageArchitecture,
  StageChromeStyle,
  StageLayout,
  VisualSettings,
} from './types.js';

/** Hard size ceiling for imported `.meloscene` files (256 KiB). */
export const MAX_MELOSCENE_BYTES = 256 * 1024;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const SCENE_IDS = new Set<SceneId>(['startide', 'silk', 'darkroom', 'harbor']);
const STAGE_MODES = new Set<string>(BUILTIN_STAGE_MODE_IDS);
const STAGE_ARCHS = new Set<StageArchitecture>(['preset', 'layered_mix']);
const BG_LAYERS = new Set<string>(BUILTIN_BACKGROUND_LAYER_IDS);
const LYRIC_LAYERS = new Set<string>(BUILTIN_LYRIC_LAYER_IDS);
const CHROME_STYLES = new Set<StageChromeStyle>(['classic_bar', 'cinema_dock', 'minimal_pill']);
const STAGE_LAYOUTS = new Set<StageLayout>(['panoramic', 'vinyl']);
const INTERACTION_MODES = new Set<SpatialInteractionMode>(['split', 'linked', 'particles_only']);
const BACKDROP_TYPES = new Set<BackdropType>(['builtin_harbor', 'builtin_video', 'image', 'video', 'wallpaper_engine']);
const QUALITY_TIERS = new Set<QualityTier>(['ultra', 'balanced', 'eco', 'still']);
const BEAT_FX_MODES = new Set<BeatFxMode>(['off', 'analyzed_only', 'auto_analyze']);
const EQ_PRESETS = new Set<EqPresetId>([
  'flat',
  'harbor_warm',
  'vocal_air',
  'midnight_bass',
  'acoustic_live',
  'custom',
]);

const ALLOWED_TOP_LEVEL_KEYS = new Set([
  'format',
  'version',
  'name',
  'description',
  'createdAt',
  'visual',
  'eqPreset',
  'eqBands',
]);

const ALLOWED_VISUAL_KEYS = new Set([
  'scene',
  'startidePreset',
  'stageArchitecture',
  'backgroundLayerId',
  'lyricLayerId',
  'stageChromeStyle',
  'dockCollapsed',
  'showUpNextToast',
  'showBottomMiniLyric',
  'showStageHudTag',
  'stageLayout',
  'interactionMode',
  'particlesEnabled',
  'overlayParticlesOnCustom',
  'backdropType',
  'backdropHint',
  'backdropFocusX',
  'backdropFocusY',
  'backdropBrightness',
  'backdropContrast',
  'backdropSaturation',
  'backdropBlur',
  'backdropScale',
  'portraitBlurFill',
  'motion',
  'dim',
  'lyricSize',
  'lyricFontFamily',
  'showNextLine',
  'showTranslation',
  'showRomaji',
  'lyricOffsetMs',
  'spark',
  'glassDispersion',
  'adaptiveSmoke',
  'adaptiveCoverAccent',
  'weatherSyncEnabled',
  'chorusIgnitionEnabled',
  'rhythmEmotionMotionEnabled',
  'beatFxMode',
  'randomModePerSong',
  'autoStageMatch',
  'aiThemeEnabled',
  'modeTunings',
  'themeAccent',
  'glassOpacity',
  'glassBlur',
  'qualityTier',
  'autoQualityTier',
  'recordShelf3D',
  'autoHideControlsSec',
]);

/**
 * 只属于本机的设置：导出时不写入；早期版本曾把前三项写进场景包，导入时跳过它们而不是拒收整包。
 */
const LOCAL_ONLY_VISUAL_KEYS: ReadonlySet<string> = new Set([
  'customFonts',
  'editorialWatermarkStyle',
  'playerBarWidthPct',
  'favoriteScenes',
  'recentScenes',
  'randomScenePool',
]);

/** 从视觉设置里取出可以写进 .meloscene 的字段，保证导出的包一定能被导入 */
export function pickShareableVisual<T extends Partial<VisualSettings>>(
  visual: T
): Omit<T, 'backdropPath' | 'customFonts' | 'editorialWatermarkStyle' | 'playerBarWidthPct' | 'favoriteScenes' | 'recentScenes' | 'randomScenePool'> {
  return Object.fromEntries(Object.entries(visual).filter(([key]) => ALLOWED_VISUAL_KEYS.has(key))) as T;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const MODE_KEY_RE = /^[a-zA-Z0-9_:-]{1,64}$/;

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenKeysDeep(val: unknown, depth = 0): boolean {
  if (depth > 8) return true;
  if (!val || typeof val !== 'object') return false;
  if (Array.isArray(val)) {
    return val.some((item) => hasForbiddenKeysDeep(item, depth + 1));
  }
  for (const key of Object.keys(val as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKeysDeep((val as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

function checkFiniteRange(
  obj: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
  required = false
): { ok: true; value?: number } | { ok: false; error: string } {
  if (!(key in obj) || obj[key] === undefined) {
    return required ? { ok: false, error: `缺少必填数值字段 visual.${key}` } : { ok: true };
  }
  const v = obj[key];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    return { ok: false, error: `字段 visual.${key} 必须是 [${min}, ${max}] 范围内的有限数字` };
  }
  return { ok: true, value: v };
}

function checkBoolean(
  obj: Record<string, unknown>,
  key: string,
  required = false
): { ok: true; value?: boolean } | { ok: false; error: string } {
  if (!(key in obj) || obj[key] === undefined) {
    return required ? { ok: false, error: `缺少必填布尔字段 visual.${key}` } : { ok: true };
  }
  const v = obj[key];
  if (typeof v !== 'boolean') {
    return { ok: false, error: `字段 visual.${key} 必须是布尔值` };
  }
  return { ok: true, value: v };
}

function checkEnum<T extends string>(
  obj: Record<string, unknown>,
  key: string,
  allowed: Set<string>,
  required = false
): { ok: true; value?: T } | { ok: false; error: string } {
  if (!(key in obj) || obj[key] === undefined) {
    return required ? { ok: false, error: `缺少必填枚举字段 visual.${key}` } : { ok: true };
  }
  const v = obj[key];
  if (typeof v !== 'string' || !allowed.has(v)) {
    return { ok: false, error: `字段 visual.${key} 包含非法枚举值` };
  }
  return { ok: true, value: v as T };
}

export interface ValidatedMeloSceneResult {
  pack: MeloScenePack;
  visualPatch: Partial<VisualSettings>;
  eqPreset?: EqPresetId;
  eqBands?: number[];
}

/**
 * Strictly validates an untrusted `.meloscene` JSON object field-by-field before anything is written to disk.
 * - Rejects prototype pollution keys (`__proto__`, `constructor`, `prototype`)
 * - Rejects unknown/unexpected fields
 * - Enforces exact types, enum allowlists, finite numeric bounds, and string lengths
 * - Always strips `backdropPath` and coerces `backdropType` to safe built-in values
 */
export function validateMeloScenePack(
  raw: unknown
): { ok: true; data: ValidatedMeloSceneResult } | { ok: false; error: string } {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: '无效的 .meloscene 场景包：根对象必须是 JSON 对象' };
  }
  if (hasForbiddenKeysDeep(raw)) {
    return { ok: false, error: '无效的 .meloscene 场景包：检测到非法原型键名或过深嵌套' };
  }

  for (const key of Object.keys(raw)) {
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
      return { ok: false, error: `无效的 .meloscene 场景包：存在未允许的顶层字段 "${key}"` };
    }
  }

  if (raw.format !== 'meloharbor.scene') {
    return { ok: false, error: '无效的 .meloscene 场景包格式标识' };
  }
  if (raw.version !== '1.0') {
    return { ok: false, error: '不支持的 .meloscene 版本号（仅支持 1.0）' };
  }
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 80) {
    return { ok: false, error: '字段 name 必须是 1..80 字符的非空字符串' };
  }
  const cleanName = raw.name.replace(/[\0\r\n\t]+/g, ' ').trim();
  if (!cleanName) {
    return { ok: false, error: '字段 name 不能为空' };
  }

  let cleanDesc: string | undefined;
  if (raw.description !== undefined) {
    if (typeof raw.description !== 'string' || raw.description.length > 300) {
      return { ok: false, error: '字段 description 必须是长度不超过 300 的字符串' };
    }
    cleanDesc = raw.description.replace(/[\0]+/g, '').trim();
  }

  let cleanCreatedAt = new Date().toISOString();
  if (raw.createdAt !== undefined) {
    if (typeof raw.createdAt !== 'string' || raw.createdAt.length > 64) {
      return { ok: false, error: '字段 createdAt 必须是长度不超过 64 的字符串' };
    }
    cleanCreatedAt = raw.createdAt;
  }

  if (!isPlainRecord(raw.visual)) {
    return { ok: false, error: '无效的 .meloscene 场景包：visual 必须是对象' };
  }
  // Packs made with a scene that has been taken out open with its stand-in
  const v: Record<string, unknown> = { ...raw.visual };
  if ('startidePreset' in v) v.startidePreset = currentStageModeId(v.startidePreset) ?? v.startidePreset;
  for (const key of Object.keys(v)) {
    if (!ALLOWED_VISUAL_KEYS.has(key) && !LOCAL_ONLY_VISUAL_KEYS.has(key)) {
      return { ok: false, error: `无效的 .meloscene 场景包：存在未允许的字段 visual.${key}` };
    }
  }

  const visualPatch: Partial<VisualSettings> = {};

  // Enums
  const sceneCheck = checkEnum<SceneId>(v, 'scene', SCENE_IDS, true);
  if (!sceneCheck.ok) return sceneCheck;
  visualPatch.scene = sceneCheck.value!;

  const presetCheck = checkEnum<VisualSettings['startidePreset']>(v, 'startidePreset', STAGE_MODES, false);
  if (!presetCheck.ok) return presetCheck;
  if (presetCheck.value !== undefined) visualPatch.startidePreset = presetCheck.value;

  const archCheck = checkEnum<StageArchitecture>(v, 'stageArchitecture', STAGE_ARCHS, false);
  if (!archCheck.ok) return archCheck;
  if (archCheck.value !== undefined) visualPatch.stageArchitecture = archCheck.value;

  const bgCheck = checkEnum<NonNullable<VisualSettings['backgroundLayerId']>>(v, 'backgroundLayerId', BG_LAYERS, false);
  if (!bgCheck.ok) return bgCheck;
  if (bgCheck.value !== undefined) visualPatch.backgroundLayerId = bgCheck.value;

  const lyricLayerCheck = checkEnum<NonNullable<VisualSettings['lyricLayerId']>>(
    v,
    'lyricLayerId',
    LYRIC_LAYERS,
    false
  );
  if (!lyricLayerCheck.ok) return lyricLayerCheck;
  if (lyricLayerCheck.value !== undefined) visualPatch.lyricLayerId = lyricLayerCheck.value;

  const chromeCheck = checkEnum<StageChromeStyle>(v, 'stageChromeStyle', CHROME_STYLES, false);
  if (!chromeCheck.ok) return chromeCheck;
  if (chromeCheck.value !== undefined) visualPatch.stageChromeStyle = chromeCheck.value;

  const layoutCheck = checkEnum<StageLayout>(v, 'stageLayout', STAGE_LAYOUTS, false);
  if (!layoutCheck.ok) return layoutCheck;
  if (layoutCheck.value !== undefined) visualPatch.stageLayout = layoutCheck.value;

  const interactionCheck = checkEnum<SpatialInteractionMode>(v, 'interactionMode', INTERACTION_MODES, false);
  if (!interactionCheck.ok) return interactionCheck;
  if (interactionCheck.value !== undefined) visualPatch.interactionMode = interactionCheck.value;

  const backdropTypeCheck = checkEnum<BackdropType>(v, 'backdropType', BACKDROP_TYPES, false);
  if (!backdropTypeCheck.ok) return backdropTypeCheck;
  // Always coerce external/local backdrop types to safe built-ins and wipe backdropPath
  const safeBackdropType: 'builtin_harbor' | 'builtin_video' =
    backdropTypeCheck.value === 'builtin_video' ? 'builtin_video' : 'builtin_harbor';
  visualPatch.backdropType = safeBackdropType;
  visualPatch.backdropPath = '';

  let backdropHint: string | undefined;
  if (v.backdropHint !== undefined) {
    if (typeof v.backdropHint !== 'string' || v.backdropHint.length > 160) {
      return { ok: false, error: '字段 visual.backdropHint 必须是长度不超过 160 的字符串' };
    }
    backdropHint = v.backdropHint.replace(/[\0\r\n/\\]+/g, '');
  }

  const qualityCheck = checkEnum<QualityTier>(v, 'qualityTier', QUALITY_TIERS, false);
  if (!qualityCheck.ok) return qualityCheck;
  if (qualityCheck.value !== undefined) visualPatch.qualityTier = qualityCheck.value;

  const beatFxCheck = checkEnum<BeatFxMode>(v, 'beatFxMode', BEAT_FX_MODES, false);
  if (!beatFxCheck.ok) return beatFxCheck;
  if (beatFxCheck.value !== undefined) visualPatch.beatFxMode = beatFxCheck.value;

  if (v.lyricFontFamily !== undefined) {
    const allowedFonts = new Set<string>(LYRIC_FONT_CATALOG.map((f) => f.id));
    const isSafeCustomFontId =
      typeof v.lyricFontFamily === 'string' && /^custom_[a-zA-Z0-9_-]{1,48}$/.test(v.lyricFontFamily);
    if (typeof v.lyricFontFamily !== 'string' || (!allowedFonts.has(v.lyricFontFamily) && !isSafeCustomFontId)) {
      return { ok: false, error: '字段 visual.lyricFontFamily 不是有效的歌词字体标识' };
    }
    visualPatch.lyricFontFamily = v.lyricFontFamily as VisualSettings['lyricFontFamily'];
  }

  // Hex color
  if (v.themeAccent !== undefined) {
    if (typeof v.themeAccent !== 'string' || !HEX_COLOR_RE.test(v.themeAccent)) {
      return { ok: false, error: '字段 visual.themeAccent 必须是 #RRGGBB 十六进制色值' };
    }
    visualPatch.themeAccent = v.themeAccent;
  }

  // Bounded numeric fields
  const numericSpecs: Array<[keyof VisualSettings, number, number]> = [
    ['backdropFocusX', 0, 1],
    ['backdropFocusY', 0, 1],
    ['backdropBrightness', 0.3, 1.4],
    ['backdropContrast', 0.6, 1.5],
    ['backdropSaturation', 0, 1.8],
    ['backdropBlur', 0, 28],
    ['backdropScale', 1, 1.5],
    ['motion', 0, 1.5],
    ['dim', 0.05, 0.85],
    ['lyricSize', 28, 140],
    ['lyricOffsetMs', -10000, 10000],
    ['glassOpacity', 0, 0.45],
    ['glassBlur', 0, 40],
    ['autoHideControlsSec', 0, 120],
  ];
  for (const [key, min, max] of numericSpecs) {
    const r = checkFiniteRange(v, key as string, min, max, false);
    if (!r.ok) return r;
    if (r.value !== undefined) {
      (visualPatch as Record<string, unknown>)[key] = r.value;
    }
  }

  // Booleans
  const boolFields: Array<keyof VisualSettings> = [
    'dockCollapsed',
    'showUpNextToast',
    'showBottomMiniLyric',
    'showStageHudTag',
    'particlesEnabled',
    'overlayParticlesOnCustom',
    'portraitBlurFill',
    'showNextLine',
    'showTranslation',
    'showRomaji',
    'spark',
    'glassDispersion',
    'adaptiveSmoke',
    'adaptiveCoverAccent',
    'weatherSyncEnabled',
    'chorusIgnitionEnabled',
    'rhythmEmotionMotionEnabled',
    'randomModePerSong',
    'autoStageMatch',
    'aiThemeEnabled',
    'autoQualityTier',
    'recordShelf3D',
  ];
  for (const key of boolFields) {
    const r = checkBoolean(v, key as string, false);
    if (!r.ok) return r;
    if (r.value !== undefined) {
      (visualPatch as Record<string, unknown>)[key] = r.value;
    }
  }

  // modeTunings
  if (v.modeTunings !== undefined) {
    if (!isPlainRecord(v.modeTunings)) {
      return { ok: false, error: '字段 visual.modeTunings 必须是对象' };
    }
    const entries = Object.entries(v.modeTunings);
    // 一体舞台和歌词编舞层加起来已超过 100 套，每套都能各存一份参数
    if (entries.length > 240) {
      return { ok: false, error: '字段 visual.modeTunings 最多允许 240 项配置' };
    }
    const cleanTunings: Partial<Record<string, Partial<StageModeTuning>>> = {};
    const tuningBounds: Record<keyof StageModeTuning, [number, number]> = {
      intensity: [0, 2],
      density: [0, 2],
      glow: [0, 2],
      speed: [0, 2],
      blur: [0, 2],
      fontScale: [0.6, 2],
    };
    for (const [modeId, rawTuning] of entries) {
      if (!MODE_KEY_RE.test(modeId) || FORBIDDEN_KEYS.has(modeId)) {
        return { ok: false, error: `visual.modeTunings 包含非法模式键名 "${modeId}"` };
      }
      if (!isPlainRecord(rawTuning)) {
        return { ok: false, error: `visual.modeTunings.${modeId} 必须是对象` };
      }
      const cleanOne: Partial<StageModeTuning> = {};
      for (const [tk, tv] of Object.entries(rawTuning)) {
        if (!(tk in tuningBounds)) {
          return { ok: false, error: `visual.modeTunings.${modeId} 包含未允许字段 "${tk}"` };
        }
        const [min, max] = tuningBounds[tk as keyof StageModeTuning];
        if (typeof tv !== 'number' || !Number.isFinite(tv) || tv < min || tv > max) {
          return {
            ok: false,
            error: `visual.modeTunings.${modeId}.${tk} 必须是 [${min}, ${max}] 范围内的有限数字`,
          };
        }
        cleanOne[tk as keyof StageModeTuning] = tv;
      }
      cleanTunings[modeId] = cleanOne;
    }
    visualPatch.modeTunings = cleanTunings;
  }

  // eqPreset
  let eqPreset: EqPresetId | undefined;
  if (raw.eqPreset !== undefined) {
    if (typeof raw.eqPreset !== 'string' || !EQ_PRESETS.has(raw.eqPreset as EqPresetId)) {
      return { ok: false, error: '字段 eqPreset 包含非法均衡器预设值' };
    }
    eqPreset = raw.eqPreset as EqPresetId;
  }

  // eqBands (strictly 10 finite numbers in [-12, +12] dB)
  let eqBands: number[] | undefined;
  if (raw.eqBands !== undefined) {
    if (!Array.isArray(raw.eqBands) || raw.eqBands.length !== 10) {
      return { ok: false, error: '字段 eqBands 必须是长度严格为 10 的数字数组' };
    }
    const cleanBands: number[] = [];
    for (let i = 0; i < 10; i++) {
      const b = raw.eqBands[i];
      if (typeof b !== 'number' || !Number.isFinite(b) || b < -12 || b > 12) {
        return { ok: false, error: `字段 eqBands[${i}] 必须是 [-12, 12] dB 范围内的有限数字` };
      }
      cleanBands.push(b);
    }
    eqBands = cleanBands;
  }

  const sanitizedPack: MeloScenePack = {
    format: 'meloharbor.scene',
    version: '1.0',
    name: cleanName,
    ...(cleanDesc !== undefined ? { description: cleanDesc } : {}),
    createdAt: cleanCreatedAt,
    visual: {
      ...(visualPatch as Omit<VisualSettings, 'backdropPath'>),
      backdropType: safeBackdropType,
      ...(backdropHint ? { backdropHint } : {}),
    },
    ...(eqPreset !== undefined ? { eqPreset } : {}),
    ...(eqBands !== undefined ? { eqBands } : {}),
  };

  return {
    ok: true,
    data: {
      pack: sanitizedPack,
      visualPatch,
      eqPreset,
      eqBands,
    },
  };
}
