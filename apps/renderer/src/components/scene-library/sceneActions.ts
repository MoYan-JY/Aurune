// SPDX-License-Identifier: GPL-3.0-only

import {
  LYRIC_SCENE_ENTRIES,
  MODE_SCENE_ENTRIES,
  buildScenePatch,
  currentSceneId,
  normalizeSceneIds,
  pickRandomScene,
  pushRecentScene,
  resolveRandomPool,
  stageModeToSceneEntry,
  stepScene,
  toggleSceneId,
  type SceneEntry,
  type VisualSettings,
} from '@meloharbor/shared';
import { getStageModeEntry } from '../../stage/registry';
import { usePlayerStore } from '../../stores/usePlayerStore';

const visualNow = (): VisualSettings => usePlayerStore.getState().settings.visual;

export function findSceneEntry(id: string): SceneEntry {
  return (
    MODE_SCENE_ENTRIES.find((e) => e.id === id) ??
    LYRIC_SCENE_ENTRIES.find((e) => e.id === id) ??
    stageModeToSceneEntry(getStageModeEntry(id as VisualSettings['startidePreset']).meta)
  );
}

/**
 * 当前空间模式本来不显示舞台时（流光、暗室、没有叠加舞台的自选媒体），选场景等于没反应。
 * 这里顺手把舞台打开；自选的照片和视频保留在后面。
 */
function revealStagePatch(visual: VisualSettings, next: Partial<VisualSettings>): Partial<VisualSettings> {
  if (next.stageArchitecture === 'layered_mix') return {};
  if (visual.scene === 'silk' || visual.scene === 'darkroom') return { scene: 'startide' };
  if (visual.scene === 'harbor' && !visual.overlayParticlesOnCustom) return { overlayParticlesOnCustom: true };
  return {};
}

export function applyScene(id: string, extra?: Partial<VisualSettings>): void {
  const visual = visualNow();
  const patch = buildScenePatch(id);
  void usePlayerStore.getState().updateVisualSettings({
    ...patch,
    ...revealStagePatch(visual, patch),
    recentScenes: pushRecentScene(visual.recentScenes, id),
    ...extra,
  });
}

export function toggleFavoriteScene(id: string): void {
  void usePlayerStore
    .getState()
    .updateVisualSettings({ favoriteScenes: toggleSceneId(visualNow().favoriteScenes, id) });
}

function announce(id: string): void {
  const entry = findSceneEntry(id);
  usePlayerStore.getState().pushToast(`${entry.name} · ${entry.sub}`, 'info');
}

/** 上一个 / 下一个：收藏里有两个以上同类场景时只在收藏里走，否则走完整顺序 */
export function goToAdjacentScene(step: 1 | -1): void {
  const visual = visualNow();
  const all = (visual.stageArchitecture === 'layered_mix' ? LYRIC_SCENE_ENTRIES : MODE_SCENE_ENTRIES).map((e) => e.id);
  const favorites = normalizeSceneIds(visual.favoriteScenes);
  const starred = all.filter((id) => favorites.includes(id));
  const next = stepScene(starred.length > 1 ? starred : all, currentSceneId(visual), step);
  if (!next) return;
  applyScene(next);
  announce(next);
}

/** 从随机范围里换一个 */
export function rerollScene(): void {
  const visual = visualNow();
  const next = pickRandomScene(resolveRandomPool(visual), currentSceneId(visual));
  if (!next) {
    usePlayerStore.getState().pushToast('随机范围里只有当前这一个场景，请先多圈选几个', 'warn');
    return;
  }
  applyScene(next);
  announce(next);
}
