// SPDX-License-Identifier: GPL-3.0-only

/**
 * 每个场景的实景小图，由 `scripts/render-scene-posters.mjs` 用真实舞台渲染得到。
 * 文件名就是场景 id；没有小图的场景（例如 Mod 舞台）界面会显示文字占位。
 */
const files = import.meta.glob<string>('../../assets/scene-posters/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});

const POSTERS = new Map(
  Object.entries(files).map(([file, url]) => [file.slice(file.lastIndexOf('/') + 1, -'.webp'.length), url]),
);

export function getScenePoster(id: string): string | null {
  return POSTERS.get(id) ?? null;
}
