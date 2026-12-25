// SPDX-License-Identifier: GPL-3.0-only

import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ListChecks, Search, Shuffle, X } from 'lucide-react';
import { pinyin } from 'pinyin-pro';
import {
  BACKGROUND_SCENE_ENTRIES,
  LYRIC_LAYER_CATEGORIES,
  LYRIC_SCENE_ENTRIES,
  MODE_SCENE_ENTRIES,
  RANDOMIZABLE_SCENE_IDS,
  STAGE_MODE_CATEGORIES,
  matchesSceneQuery,
  normalizeSceneIds,
  stageModeToSceneEntry,
  toggleSceneId,
  type SceneEntry,
  type VisualSettings,
} from '@meloharbor/shared';
import { listRegisteredStageModes } from '../../stage/registry';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { applyScene, rerollScene, toggleFavoriteScene } from './sceneActions';
import { SceneTile } from './SceneTile';

type Shelf = 'all' | 'favorites' | 'recent';

const pinyinCache = new Map<string, string>();
/** 「星云漩涡」→「xingyunxuanwo xyxw」，全拼和首字母都能搜 */
function pinyinOf(entry: SceneEntry): string {
  let text = pinyinCache.get(entry.id);
  if (text === undefined) {
    const full = pinyin(entry.name, { toneType: 'none', type: 'array' }).join('');
    const initials = pinyin(entry.name, { pattern: 'first', toneType: 'none', type: 'array' }).join('');
    text = `${full} ${initials}`.toLowerCase();
    pinyinCache.set(entry.id, text);
  }
  return text;
}

/** 试看只在有鼠标、没有要求减少动态效果、且显卡能跑的机器上开 */
function useLivePreview(): { visual: VisualSettings; accent: string } | null {
  const visual = usePlayerStore((s) => s.settings.visual);
  const software = usePlayerStore((s) => Boolean(s.gpuInfo?.isSoftwareRenderer));
  const [capable] = useState(
    () =>
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(hover: hover)').matches) &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  return useMemo(
    () =>
      capable && !software && visual.qualityTier !== 'still'
        ? { visual, accent: visual.themeAccent || '#e6c37a' }
        : null,
    [capable, software, visual],
  );
}

function isCurrent(visual: VisualSettings, entry: SceneEntry): boolean {
  const layered = visual.stageArchitecture === 'layered_mix';
  if (entry.kind === 'mode') return !layered && visual.startidePreset === entry.id;
  return layered && (entry.kind === 'lyric' ? visual.lyricLayerId : visual.backgroundLayerId) === entry.id;
}

/** 只滚动离小图最近的那个滚动区，不牵动外层页面 */
function closestScroller(from: HTMLElement): HTMLElement | null {
  for (let el = from.parentElement; el; el = el.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
  }
  return null;
}

/** 方向键在小图之间移动焦点；左右走一格，上下走一行 */
function moveFocus(e: React.KeyboardEvent<HTMLDivElement>): void {
  if (!e.key.startsWith('Arrow') || !(e.target instanceof HTMLElement)) return;
  const tiles = [...e.currentTarget.querySelectorAll<HTMLElement>('.mh-scene-tile-main')];
  const at = tiles.indexOf(e.target);
  if (at < 0) return;
  const top = tiles[0].getBoundingClientRect().top;
  const perRow = Math.max(1, tiles.filter((t) => Math.abs(t.getBoundingClientRect().top - top) < 2).length);
  const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -perRow, ArrowDown: perRow }[e.key] ?? 0;
  const next = tiles[at + delta];
  e.preventDefault();
  next?.focus();
}

export interface SceneLibraryProps {
  /** 主要展示哪一类；搜索、收藏、最近会同时列出两类 */
  kind: 'mode' | 'lyric';
  /** 小图按钮的 data-testid 前缀，后面接场景 id */
  testIdPrefix: string;
  /** 分类按钮的 data-testid 前缀 */
  categoryTestIdPrefix?: string;
  /** 换歌词层时保留当前背景，不自动换成推荐背景 */
  keepBackground?: boolean;
  /** 选中后一并写入的设置 */
  extraPatch?: (entry: SceneEntry) => Partial<VisualSettings> | undefined;
  onPicked?: (entry: SceneEntry) => void;
  /** 小图最小宽度 */
  tileMin?: number;
  /** 打开时滚到正在用的那一张；嵌在长页面里时关掉 */
  revealCurrent?: boolean;
}

export const SceneLibrary: React.FC<SceneLibraryProps> = ({
  kind,
  testIdPrefix,
  categoryTestIdPrefix,
  keepBackground = false,
  extraPatch,
  onPicked,
  tileMin = 118,
  revealCurrent = true,
}) => {
  const visual = usePlayerStore((s) => s.settings.visual);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const meloMods = usePlayerStore((s) => s.meloMods);
  const meloModSafeMode = usePlayerStore((s) => s.meloModSafeMode);
  const live = useLivePreview();

  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [shelf, setShelf] = useState<Shelf>('all');
  const [category, setCategory] = useState('all');
  const [picking, setPicking] = useState(false);
  const gridRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => setCategory('all'), [kind]);

  const modeEntries = useMemo(
    () => [
      ...MODE_SCENE_ENTRIES,
      ...listRegisteredStageModes()
        .filter((m) => m.isDynamic)
        .map((m) => ({ ...stageModeToSceneEntry(m.meta), badge: 'MOD' })),
    ],
    // 开关 Mod 会改动已注册的舞台
    [meloMods, meloModSafeMode],
  );
  const ownEntries = kind === 'mode' ? modeEntries : LYRIC_SCENE_ENTRIES;
  const everything = useMemo(() => [...modeEntries, ...LYRIC_SCENE_ENTRIES], [modeEntries]);
  const categories = kind === 'mode' ? STAGE_MODE_CATEGORIES : LYRIC_LAYER_CATEGORIES;

  const favorites = useMemo(() => normalizeSceneIds(visual.favoriteScenes), [visual.favoriteScenes]);
  const recents = useMemo(() => normalizeSceneIds(visual.recentScenes), [visual.recentScenes]);
  const pool = useMemo(
    () => normalizeSceneIds(visual.randomScenePool).filter((id) => RANDOMIZABLE_SCENE_IDS.includes(id)),
    [visual.randomScenePool],
  );

  const entries = useMemo(() => {
    const byIds = (ids: readonly string[]) =>
      ids.map((id) => everything.find((e) => e.id === id)).filter((e): e is SceneEntry => Boolean(e));
    if (deferredQuery.trim()) {
      const latin = /[a-z]/i.test(deferredQuery);
      return everything.filter((e) => matchesSceneQuery(e, deferredQuery, latin ? pinyinOf(e) : ''));
    }
    if (shelf === 'favorites') return byIds(favorites);
    if (shelf === 'recent') return byIds(recents);
    return category === 'all' ? ownEntries : ownEntries.filter((e) => e.category === category);
  }, [category, deferredQuery, everything, favorites, ownEntries, recents, shelf]);

  // 打开或换一类时，让正在用的那一张露出来；没有就回到顶部
  useEffect(() => {
    if (!revealCurrent || !gridRef.current) return;
    const scroller = closestScroller(gridRef.current);
    if (!scroller) return;
    const tile = gridRef.current.querySelector('.mh-scene-tile.is-selected');
    if (!tile) {
      scroller.scrollTop = 0;
      return;
    }
    const box = scroller.getBoundingClientRect();
    const at = tile.getBoundingClientRect();
    if (at.bottom > box.bottom || at.top < box.top) {
      scroller.scrollTop += at.top + at.height / 2 - (box.top + box.height / 2);
    }
  }, [kind, revealCurrent]);

  const select = (entry: SceneEntry) => {
    if (picking) {
      if (RANDOMIZABLE_SCENE_IDS.includes(entry.id)) {
        void updateVisualSettings({ randomScenePool: toggleSceneId(pool, entry.id) });
      }
      return;
    }
    applyScene(entry.id, {
      ...(keepBackground &&
      entry.kind === 'lyric' &&
      visual.stageArchitecture === 'layered_mix' &&
      visual.backgroundLayerId
        ? { backgroundLayerId: visual.backgroundLayerId }
        : {}),
      ...extraPatch?.(entry),
    });
    onPicked?.(entry);
  };

  const searching = Boolean(deferredQuery.trim());
  return (
    <div className="mh-scene-library" style={{ '--mh-scene-tile-min': `${tileMin}px` } as React.CSSProperties}>
      <div className="mh-scene-head">
        <div className="mh-scene-bar">
          <label className="mh-scene-search">
            <Search size={13} />
            <input
              type="search"
              value={query}
              data-testid={`${testIdPrefix}search`}
              placeholder="搜索场景，支持拼音"
              aria-label="搜索场景"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.stopPropagation();
                  setQuery('');
                }
              }}
            />
            {query && (
              <button type="button" aria-label="清空搜索" onClick={() => setQuery('')}>
                <X size={12} />
              </button>
            )}
          </label>
          <button
            type="button"
            className="mh-btn mh-btn-ghost"
            data-testid={`${testIdPrefix}reroll`}
            title="从随机范围里换一个（快捷键 S）"
            onClick={rerollScene}
          >
            <Shuffle size={13} /> 换一个
          </button>
          <button
            type="button"
            className={`mh-btn ${picking ? 'mh-btn-active' : 'mh-btn-ghost'}`}
            data-testid={`${testIdPrefix}pool`}
            aria-pressed={picking}
            title="圈定哪些场景会被随机到"
            onClick={() => setPicking(!picking)}
          >
            <ListChecks size={13} /> {picking ? '完成' : '随机范围'}
          </button>
        </div>

        {picking && (
          <div className="mh-scene-pool-bar" data-testid="scene-pool-bar">
            <span>
              {pool.length > 0
                ? `已圈选 ${pool.length} / ${RANDOMIZABLE_SCENE_IDS.length}`
                : '还没圈选，当前这一类全部都会轮到'}
            </span>
            <button
              type="button"
              className="mh-btn mh-btn-ghost"
              disabled={favorites.length === 0}
              onClick={() => void updateVisualSettings({ randomScenePool: favorites })}
            >
              只用收藏
            </button>
            <button
              type="button"
              className="mh-btn mh-btn-ghost"
              onClick={() =>
                void updateVisualSettings({
                  randomScenePool: normalizeSceneIds([...pool, ...entries.map((e) => e.id)]),
                })
              }
            >
              圈上这一页
            </button>
            <button
              type="button"
              className="mh-btn mh-btn-ghost"
              disabled={pool.length === 0}
              onClick={() => void updateVisualSettings({ randomScenePool: [] })}
            >
              清空
            </button>
            <button
              type="button"
              className={`mh-btn ${visual.randomModePerSong ? 'mh-btn-active' : 'mh-btn-ghost'}`}
              aria-pressed={Boolean(visual.randomModePerSong)}
              onClick={() => void updateVisualSettings({ randomModePerSong: !visual.randomModePerSong })}
            >
              每首歌自动换
            </button>
          </div>
        )}

        {!searching && (
          <div className="mh-scene-chips">
            <button
              type="button"
              className={shelf === 'all' && category === 'all' ? 'is-on' : ''}
              data-testid={categoryTestIdPrefix ? `${categoryTestIdPrefix}all` : undefined}
              onClick={() => {
                setShelf('all');
                setCategory('all');
              }}
            >
              全部 {ownEntries.length}
            </button>
            <button
              type="button"
              className={shelf === 'favorites' ? 'is-on' : ''}
              data-testid={`${testIdPrefix}shelf-favorites`}
              onClick={() => setShelf('favorites')}
            >
              收藏 {favorites.length}
            </button>
            <button
              type="button"
              className={shelf === 'recent' ? 'is-on' : ''}
              data-testid={`${testIdPrefix}shelf-recent`}
              onClick={() => setShelf('recent')}
            >
              最近
            </button>
            <i aria-hidden="true" />
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                className={shelf === 'all' && category === cat.id ? 'is-on' : ''}
                data-testid={categoryTestIdPrefix ? `${categoryTestIdPrefix}${cat.id}` : undefined}
                onClick={() => {
                  setShelf('all');
                  setCategory(cat.id);
                }}
              >
                {cat.shortLabel}
              </button>
            ))}
          </div>
        )}
      </div>

      {entries.length > 0 ? (
        <div ref={gridRef} className="mh-scene-grid" data-arrow-nav onKeyDown={moveFocus}>
          {entries.map((entry) => (
            <SceneTile
              key={entry.id}
              entry={entry}
              testId={`${entry.kind === kind ? testIdPrefix : 'scene-'}${entry.id}`}
              selected={isCurrent(visual, entry)}
              favorite={favorites.includes(entry.id)}
              onToggleFavorite={() => toggleFavoriteScene(entry.id)}
              checked={picking && RANDOMIZABLE_SCENE_IDS.includes(entry.id) ? pool.includes(entry.id) : undefined}
              live={live}
              onSelect={() => select(entry)}
            />
          ))}
        </div>
      ) : (
        <div className="mh-scene-empty">
          {searching
            ? `没有找到「${deferredQuery.trim()}」`
            : shelf === 'favorites'
              ? '还没有收藏。点小图右上角的星标，常用的就会放到这里。'
              : '换过的场景会出现在这里。'}
        </div>
      )}
    </div>
  );
};

export const BackgroundPicker: React.FC<{ testIdPrefix: string; tileMin?: number; onPicked?: () => void }> = ({
  testIdPrefix,
  tileMin = 84,
  onPicked,
}) => {
  const visual = usePlayerStore((s) => s.settings.visual);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const live = useLivePreview();
  return (
    <div className="mh-scene-library" style={{ '--mh-scene-tile-min': `${tileMin}px` } as React.CSSProperties}>
      <div className="mh-scene-grid" data-arrow-nav onKeyDown={moveFocus}>
        {BACKGROUND_SCENE_ENTRIES.map((entry) => (
          <SceneTile
            key={entry.id}
            entry={entry}
            testId={`${testIdPrefix}${entry.id}`}
            selected={isCurrent(visual, entry)}
            live={live}
            onSelect={() => {
              void updateVisualSettings({
                stageArchitecture: 'layered_mix',
                backgroundLayerId: entry.id as VisualSettings['backgroundLayerId'],
              });
              onPicked?.();
            }}
          />
        ))}
      </div>
    </div>
  );
};
