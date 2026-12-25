// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STAGE_MODE_MANIFEST, type MergedTrackEntry } from '@meloharbor/shared';
import { matchesCommand } from '../../apps/renderer/src/command-bar/CommandBar';
import { rowShift } from '../../apps/renderer/src/components/QueueDrawer';
import { placeMenu } from '../../apps/renderer/src/components/ui/ContextMenu';
import { splitTipShortcut } from '../../apps/renderer/src/components/ui/HoverTips';
import { createAudioCalibrationSlice } from '../../apps/renderer/src/stores/slices/createAudioCalibrationSlice';
import type { PlayerStoreState, StoreGet, StoreSet, StoreSliceCallbacks } from '../../apps/renderer/src/stores/slices/types';
import { nextSort, sortEntries } from '../../apps/renderer/src/utils/librarySort';

const src = (p: string) => fs.readFileSync(path.resolve('apps/renderer/src', p), 'utf8');

const entry = (title: string, artist: string, durationMs: number, lossless = false) =>
  ({
    primary: { title, artist, album: '', discNumber: 1, trackNumber: 1, durationMs, addedAt: '', audioSpec: { lossless } },
  }) as unknown as MergedTrackEntry;
const names = (list: MergedTrackEntry[]) => list.map((e) => e.primary.title);

function slice() {
  let state = { toasts: [] } as unknown as PlayerStoreState;
  const get: StoreGet = () => state;
  const set = ((next: unknown) => {
    const part = typeof next === 'function' ? (next as (s: PlayerStoreState) => object)(state) : (next as object);
    state = { ...state, ...part };
  }) as StoreSet;
  state = { ...state, ...createAudioCalibrationSlice(set, get, {} as StoreSliceCallbacks) };
  return { get, set };
}

describe('M55: interface interactions', () => {
  it('reads the shortcut out of a button title, and only a shortcut', () => {
    expect(splitTipShortcut('播放 (Space)')).toEqual({ label: '播放', keys: ['Space'] });
    expect(splitTipShortcut('全局命令条 (Ctrl+K)')).toEqual({ label: '全局命令条', keys: ['Ctrl', 'K'] });
    expect(splitTipShortcut('移出 (3 首)')).toEqual({ label: '移出 (3 首)', keys: [] });
  });

  it('opens the right-click menu towards the free side and inside the window', () => {
    expect(placeMenu(100, 100, 230, 300, 1440, 900)).toEqual({ left: 100, top: 100, origin: '0 0' });
    expect(placeMenu(1400, 880, 230, 300, 1440, 900)).toEqual({ left: 1170, top: 580, origin: '100% 100%' });
    const tight = placeMenu(200, 200, 230, 300, 320, 340);
    expect(tight.left + 230).toBeLessThanOrEqual(320);
    expect(tight.top).toBeGreaterThanOrEqual(10);
  });

  it('sorts a list in three clicks: one way, the other way, back to its own order', () => {
    const own = [entry('乙', '周', 200), entry('甲', '安', 300), entry('丙', '周', 100)];
    const up = nextSort(null, 'duration');
    const down = nextSort(up, 'duration');
    expect(names(sortEntries(own, up))).toEqual(['丙', '乙', '甲']);
    expect(names(sortEntries(own, down))).toEqual(['甲', '乙', '丙']);
    expect(nextSort(down, 'duration')).toBeNull();
    expect(sortEntries(own, null)).toBe(own);
    // Equal artists stay in the list's own order
    expect(names(sortEntries(own, { key: 'artist', desc: false }))).toEqual(['甲', '乙', '丙']);
    // Quality starts with the best
    expect(nextSort(null, 'spec')).toEqual({ key: 'spec', desc: true });
  });

  it('opens a gap in the queue only between the old and the new place', () => {
    expect([0, 1, 2, 3, 4].map((i) => rowShift(i, 1, 3, 50))).toEqual([0, 0, -50, -50, 0]);
    expect([0, 1, 2, 3, 4].map((i) => rowShift(i, 3, 1, 50))).toEqual([0, 50, 50, 0, 0]);
  });

  it('finds commands by words, full pinyin and initials', () => {
    expect(matchesCommand('池影漾字', '池影')).toBe(true);
    expect(matchesCommand('池影漾字', 'chiying')).toBe(true);
    expect(matchesCommand('池影漾字', 'cyyz')).toBe(true);
    expect(matchesCommand('池影漾字', '晴天')).toBe(false);
  });

  it('keeps one panel open at the right edge', () => {
    const { get, set } = slice();
    set({ queueOpen: true, mePanelOpen: true });
    get().setStemPopoverOpen(true);
    expect([get().stemPopoverOpen, get().queueOpen, get().mePanelOpen]).toEqual([true, false, false]);
    get().setImmersivePopoverOpen(true);
    expect([get().immersivePopoverOpen, get().stemPopoverOpen]).toEqual([true, false]);
  });

  describe('messages', () => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());
    const texts = (get: StoreGet) => get().toasts.map((t) => t.message);

    it('does not let plain messages push out one with an undo button', () => {
      const { get } = slice();
      get().pushToast('已移出', 'info', { label: '撤销', run: () => undefined });
      get().pushToast('一');
      get().pushToast('二');
      expect(texts(get)).toEqual(['已移出', '二']);
      vi.advanceTimersByTime(4000);
      expect(texts(get)).toEqual(['已移出']);
      vi.advanceTimersByTime(3000);
      expect(texts(get)).toEqual([]);
    });

    it('waits while the pointer rests on a message', () => {
      const { get } = slice();
      get().pushToast('一');
      get().holdToasts(true);
      vi.advanceTimersByTime(60000);
      expect(texts(get)).toEqual(['一']);
      get().holdToasts(false);
      vi.advanceTimersByTime(4000);
      expect(texts(get)).toEqual([]);
    });
  });

  it('shows the seek preview on the page itself, because the glass player bar clips what sticks out', () => {
    expect(src('components/ui/SeekPreview.tsx')).toMatch(/createPortal\([\s\S]+document\.body/);
    expect(src('styles/interface.css')).toMatch(/\.mh-seek-tip \{\s+position: fixed;/);
  });

  it('stands still when the system asks for reduced motion', () => {
    const calm = src('styles/interface.css').split('@media (prefers-reduced-motion: reduce)')[1] ?? '';
    for (const cls of ['.mh-lib-row', '.mh-hero-text > *', '.mh-daily-ghost > div', '.mh-ai-prompt']) {
      expect(calm).toContain(cls);
    }
  });
});

describe('controls stay readable on light scenes', () => {
  it('marks every scene with a light ground, so the bars above it turn dark', () => {
    const light = new Set(STAGE_MODE_MANIFEST.filter((m) => m.lightSurface).map((m) => m.id as string));
    for (const id of [
      'sticker_pop',
      'comic_panels',
      'slow_journal',
      'ridge_line_glyph',
      'slice_type',
      'block_tower',
      'split_shutter_cinema',
      'glyph_jumpcut_poster',
      'coaster_type',
      'elastic_fullbleed_type',
      'retro_trails',
      'molten_stroke_burn',
      'sonnet_blueprint',
    ])
      expect(light.has(id), id).toBe(true);
  });

  it('never lets a floating panel lose its dark ground, whatever the theme sets', () => {
    expect(src('styles/interface.css')).toMatch(/\.mh-liquid-surface[\s\S]{0,400}max\(0\.7, *var\(--mh-smoke-alpha/);
  });

  it('looks at the picture a listener chose before picking light or dark controls', () => {
    expect(src('stage/StageBackdrop.tsx')).toContain('measureImage(');
  });
});
