// SPDX-License-Identifier: GPL-3.0-only

/**
 * 场景库的纯逻辑：把一体舞台、歌词编舞层、背景材质层统一成同一种条目，
 * 供搜索、收藏、最近使用、上一个/下一个、随机范围共用。三类条目的 id 互不重复。
 */

import {
  BUILTIN_BACKGROUND_LAYERS,
  BUILTIN_LYRIC_LAYERS,
  LYRIC_LAYER_CATEGORIES,
  getLyricLayerCategory,
  getLyricLayerMeta,
  isBackgroundLayerId,
  isLyricLayerId,
} from './stage-layers.js';
import { STAGE_MODE_CATEGORIES, STAGE_MODE_MANIFEST, currentStageModeId, type StageModeMeta } from './stage-modes.js';
import { DEFAULT_VISUAL_SETTINGS } from './constants.js';
import type { VisualSettings } from './types.js';

export type SceneKind = 'mode' | 'lyric' | 'background';

export interface SceneEntry {
  id: string;
  kind: SceneKind;
  name: string;
  sub: string;
  category: string;
  categoryLabel: string;
  /** 角标：NEW / V2.9 / 独创；没有就是 null */
  badge: string | null;
  /** 歌词层推荐搭配的背景 */
  recommendedBgId?: string;
}

/** 最近使用最多记多少个 */
export const SCENE_RECENT_LIMIT = 12;
/** 收藏和随机范围的上限，只为挡住损坏的设置 */
const SCENE_LIST_LIMIT = 400;

export function stageModeBadge(meta: StageModeMeta): string | null {
  if (meta.isMovableType || meta.isKineticType || meta.isLivingScene || meta.isMetamorph) return 'NEW';
  if (meta.isNewInV29) return 'V2.9';
  if (meta.isNewInV28) return 'V2.8';
  if (meta.isNewInV27) return 'V2.7';
  if (meta.isNewInV26) return 'V2.6';
  return meta.isNewInV15 ? 'V1.5' : null;
}

/** 读出设置时用：存着已下架的场景就换成最接近的一个，不认识的换回默认场景。 */
export function withCurrentScene(visual: VisualSettings): VisualSettings {
  const id = currentStageModeId(visual.startidePreset) ?? DEFAULT_VISUAL_SETTINGS.startidePreset;
  return id === visual.startidePreset ? visual : { ...visual, startidePreset: id };
}

export function stageModeToSceneEntry(meta: StageModeMeta): SceneEntry {
  return {
    id: meta.id,
    kind: 'mode',
    name: meta.name,
    sub: meta.sub,
    category: meta.category,
    categoryLabel: STAGE_MODE_CATEGORIES.find((c) => c.id === meta.category)?.label ?? '',
    badge: stageModeBadge(meta),
  };
}

export const MODE_SCENE_ENTRIES: readonly SceneEntry[] = STAGE_MODE_MANIFEST.map(stageModeToSceneEntry);

export const LYRIC_SCENE_ENTRIES: readonly SceneEntry[] = BUILTIN_LYRIC_LAYERS.map((layer) => {
  const category = getLyricLayerCategory(layer);
  return {
    id: layer.id,
    kind: 'lyric',
    name: layer.shortName,
    sub: layer.sub,
    category,
    categoryLabel: LYRIC_LAYER_CATEGORIES.find((c) => c.id === category)?.label ?? '',
    badge: layer.isOriginal ? '独创' : null,
    recommendedBgId: layer.recommendedBgId,
  };
});

export const BACKGROUND_SCENE_ENTRIES: readonly SceneEntry[] = BUILTIN_BACKGROUND_LAYERS.map((bg) => ({
  id: bg.id,
  kind: 'background',
  name: bg.shortName,
  sub: bg.sub,
  category: 'background',
  categoryLabel: '背景材质',
  badge: bg.isOriginal ? '独创' : null,
}));

/** 可以参加随机的全部场景（一体舞台 + 歌词编舞层） */
export const RANDOMIZABLE_SCENE_IDS: readonly string[] = [
  ...MODE_SCENE_ENTRIES.map((e) => e.id),
  ...LYRIC_SCENE_ENTRIES.map((e) => e.id),
];

/** 空格分开的每个词都要命中；`extraText` 供界面层补上拼音 */
export function matchesSceneQuery(entry: SceneEntry, query: string, extraText = ''): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = `${entry.name} ${entry.sub} ${entry.categoryLabel} ${entry.id} ${extraText}`.toLowerCase();
  return words.every((w) => text.includes(w));
}

/** 去重、去掉不是字符串的项 */
export function normalizeSceneIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((v): v is string => typeof v === 'string' && v.length > 0))].slice(0, SCENE_LIST_LIMIT);
}

export function toggleSceneId(list: unknown, id: string): string[] {
  const ids = normalizeSceneIds(list);
  return ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id];
}

/** 最近使用：最新的在最前 */
export function pushRecentScene(list: unknown, id: string): string[] {
  return [id, ...normalizeSceneIds(list).filter((v) => v !== id)].slice(0, SCENE_RECENT_LIMIT);
}

type SceneSelection = Pick<VisualSettings, 'stageArchitecture' | 'startidePreset' | 'lyricLayerId'>;

/** 当前舞台对应的场景 id */
export function currentSceneId(visual: SceneSelection): string {
  return visual.stageArchitecture === 'layered_mix' ? getLyricLayerMeta(visual.lyricLayerId).id : visual.startidePreset;
}

/**
 * 实际生效的随机范围。没有圈定范围时，用当前这一类舞台的全部场景，
 * 这样正在用双层混搭的人不会被悄悄换成一体舞台。
 */
export function resolveRandomPool(visual: SceneSelection & Pick<VisualSettings, 'randomScenePool'>): readonly string[] {
  const chosen = normalizeSceneIds(visual.randomScenePool).filter((id) => RANDOMIZABLE_SCENE_IDS.includes(id));
  if (chosen.length > 0) return chosen;
  return (visual.stageArchitecture === 'layered_mix' ? LYRIC_SCENE_ENTRIES : MODE_SCENE_ENTRIES).map((e) => e.id);
}

/** 从范围里抽一个和当前不同的；范围里没有别的场景时返回 null */
export function pickRandomScene(
  pool: readonly string[],
  currentId: string,
  random: () => number = Math.random,
): string | null {
  const rest = pool.filter((id) => id !== currentId);
  if (rest.length === 0) return null;
  return rest[Math.min(rest.length - 1, Math.floor(random() * rest.length))];
}

/** 在给定顺序里走一步，首尾相接；当前场景不在其中时从头（或从尾）开始 */
export function stepScene(ids: readonly string[], currentId: string, step: 1 | -1): string | null {
  if (ids.length === 0) return null;
  const at = ids.indexOf(currentId);
  if (at < 0) return step > 0 ? ids[0] : ids[ids.length - 1];
  return ids[(at + step + ids.length) % ids.length];
}

/** 切到某个场景要改哪些视觉设置 */
export function buildScenePatch(id: string): Partial<VisualSettings> {
  if (isBackgroundLayerId(id)) return { stageArchitecture: 'layered_mix', backgroundLayerId: id };
  if (isLyricLayerId(id)) {
    return {
      stageArchitecture: 'layered_mix',
      lyricLayerId: id,
      backgroundLayerId: getLyricLayerMeta(id).recommendedBgId,
    };
  }
  return {
    stageArchitecture: 'preset',
    startidePreset: id as VisualSettings['startidePreset'],
    particlesEnabled: true,
  };
}
