// SPDX-License-Identifier: GPL-3.0-only

import { existsSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BACKGROUND_SCENE_ENTRIES,
  DEFAULT_APP_SETTINGS,
  DEFAULT_VISUAL_SETTINGS,
  LYRIC_SCENE_ENTRIES,
  MODE_SCENE_ENTRIES,
  RANDOMIZABLE_SCENE_IDS,
  SCENE_RECENT_LIMIT,
  buildScenePatch,
  currentSceneId,
  currentStageModeId,
  getLyricLayerMeta,
  isBuiltinStageModeId,
  matchesSceneQuery,
  normalizeSceneIds,
  pickRandomScene,
  pickShareableVisual,
  pushRecentScene,
  resolveRandomPool,
  stepScene,
  toggleSceneId,
  validateMeloScenePack,
  withCurrentScene,
} from '@meloharbor/shared';

const ALL = [...MODE_SCENE_ENTRIES, ...LYRIC_SCENE_ENTRIES, ...BACKGROUND_SCENE_ENTRIES];
const visual = DEFAULT_APP_SETTINGS.visual;

describe('scene library', () => {
  it('ids are unique across stages, lyric layers and backgrounds, and every one has a small picture', () => {
    expect(new Set(ALL.map((e) => e.id)).size).toBe(ALL.length);
    const dir = resolve(process.cwd(), 'apps/renderer/src/assets/scene-posters');
    for (const { id } of ALL) expect(existsSync(resolve(dir, `${id}.webp`)), `缺少小图：${id}`).toBe(true);
    const files = readdirSync(dir);
    expect(files).toHaveLength(ALL.length);
    const total = files.reduce((sum, f) => sum + statSync(resolve(dir, f)).size, 0);
    expect(total).toBeLessThan(1024 * 1024);
  });

  it('searches name, description, category and pinyin, and needs every word to match', () => {
    const hole = MODE_SCENE_ENTRIES.find((e) => e.id === 'blackhole_accretion')!;
    expect(matchesSceneQuery(hole, '')).toBe(true);
    expect(matchesSceneQuery(hole, '黑洞')).toBe(true);
    expect(matchesSceneQuery(hole, '3D 黑洞')).toBe(true);
    expect(matchesSceneQuery(hole, '黑洞 樱花')).toBe(false);
    expect(matchesSceneQuery(hole, 'heidong')).toBe(false);
    expect(matchesSceneQuery(hole, 'HeiDong', 'heidongxijipan hdxjp')).toBe(true);
  });

  it('keeps favourites and recents clean', () => {
    expect(normalizeSceneIds(['a', 'a', 3, null, '', 'b'])).toEqual(['a', 'b']);
    expect(normalizeSceneIds('broken')).toEqual([]);
    expect(toggleSceneId(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleSceneId(['a', 'b'], 'a')).toEqual(['b']);
    expect(pushRecentScene(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b']);
    let recents: string[] = [];
    for (let i = 0; i < 40; i++) recents = pushRecentScene(recents, `s${i}`);
    expect(recents).toHaveLength(SCENE_RECENT_LIMIT);
    expect(recents[0]).toBe('s39');
  });

  it('steps through scenes in a loop', () => {
    expect(stepScene(['a', 'b', 'c'], 'c', 1)).toBe('a');
    expect(stepScene(['a', 'b', 'c'], 'a', -1)).toBe('c');
    expect(stepScene(['a', 'b'], 'gone', 1)).toBe('a');
    expect(stepScene([], 'a', 1)).toBeNull();
  });

  it('random stays inside the chosen range, never repeats the current scene, and an empty range means this kind of stage', () => {
    const pool = ['pool_ripple', 'metro_route', 'lyric_origami_fold'];
    for (let i = 0; i < 50; i++) {
      const picked = pickRandomScene(pool, 'pool_ripple', () => i / 50);
      expect(['metro_route', 'lyric_origami_fold']).toContain(picked);
    }
    expect(pickRandomScene(pool, 'pool_ripple', () => 1)).toBe('lyric_origami_fold');
    expect(pickRandomScene(['pool_ripple'], 'pool_ripple')).toBeNull();

    expect(resolveRandomPool({ ...visual, stageArchitecture: 'preset', randomScenePool: [] })).toEqual(
      MODE_SCENE_ENTRIES.map((e) => e.id),
    );
    // 以前双层混搭时随机只改了看不见的一体舞台设置，画面不会变
    expect(resolveRandomPool({ ...visual, stageArchitecture: 'layered_mix', randomScenePool: [] })).toEqual(
      LYRIC_SCENE_ENTRIES.map((e) => e.id),
    );
    expect(resolveRandomPool({ ...visual, randomScenePool: ['pool_ripple', 'removed_scene', 'bg_monet_canvas'] })).toEqual(
      ['pool_ripple'],
    );
    expect(RANDOMIZABLE_SCENE_IDS.some((id) => id.startsWith('bg_'))).toBe(false);
  });

  it('a scene patch makes that scene the current one', () => {
    for (const { id } of [...MODE_SCENE_ENTRIES, ...LYRIC_SCENE_ENTRIES]) {
      expect(currentSceneId({ ...visual, ...buildScenePatch(id) })).toBe(id);
    }
    expect(buildScenePatch('lyric_origami_fold').backgroundLayerId).toBe(
      getLyricLayerMeta('lyric_origami_fold').recommendedBgId,
    );
    expect(buildScenePatch('bg_monet_canvas')).toEqual({
      stageArchitecture: 'layered_mix',
      backgroundLayerId: 'bg_monet_canvas',
    });
  });

  it('opens settings and scene packs that still name a scene that was taken out', () => {
    const gone = ['river_lantern', 'harp_strings', 'ink_moon', 'wheat_whisper', 'hill_chorus', 'pixel_sort_cascade', 'isometric_type_city',
      'kaleidoscope_prism_pv', 'origami_kinetic_monolith', 'oscilloscope_bloom_lab', 'neon_synth_horizon'];
    for (const id of gone) {
      expect(isBuiltinStageModeId(id), id).toBe(false);
      const stand = currentStageModeId(id);
      expect(isBuiltinStageModeId(stand), id).toBe(true);
      expect(withCurrentScene({ ...visual, startidePreset: id as never }).startidePreset).toBe(stand);
      const pack = validateMeloScenePack({ format: 'meloharbor.scene', version: '1.0', name: id, visual: { scene: 'startide', startidePreset: id } });
      expect(pack.ok && pack.data.visualPatch.startidePreset, id).toBe(stand);
    }
    expect(withCurrentScene({ ...visual, startidePreset: 'never_was' as never }).startidePreset).toBe(DEFAULT_VISUAL_SETTINGS.startidePreset);
    expect(withCurrentScene(visual)).toBe(visual);
    expect(currentStageModeId('toString')).toBeNull();
    expect(validateMeloScenePack({ format: 'meloharbor.scene', version: '1.0', name: 'x', visual: { scene: 'startide', startidePreset: 'never_was' } }).ok).toBe(false);
  });

  it('personal lists stay out of shared .meloscene packs, and a pack may carry a tuning for every scene', () => {
    const full = {
      ...visual,
      favoriteScenes: ['pool_ripple'],
      recentScenes: ['pool_ripple'],
      randomScenePool: ['pool_ripple'],
      backdropPath: 'C:/private/photo.jpg',
      modeTunings: Object.fromEntries(RANDOMIZABLE_SCENE_IDS.map((id) => [id, { glow: 1.2 }])),
    };
    const shared = pickShareableVisual(full);
    expect(Object.keys(shared).filter((k) => /Scenes$|ScenePool$|backdropPath|customFonts/.test(k))).toEqual([]);
    const check = (visualPart: unknown) =>
      validateMeloScenePack({ format: 'meloharbor.scene', version: '1.0', name: '测试', visual: visualPart });
    const checked = check(shared);
    expect(checked.ok, checked.ok ? '' : checked.error).toBe(true);
    // 3.4.4 及更早导出的包带着 customFonts，过去会被整包拒收
    const old = check({ ...shared, customFonts: [], playerBarWidthPct: 82 });
    expect(old.ok && !('customFonts' in old.data.visualPatch)).toBe(true);
    expect(check({ ...shared, somethingElse: 1 }).ok).toBe(false);
  });
});
