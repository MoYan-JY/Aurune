// SPDX-License-Identifier: GPL-3.0-only

import type { MergedTrackEntry } from '@meloharbor/shared';

export type LibrarySortKey = 'title' | 'artist' | 'album' | 'spec' | 'duration' | 'added';
export interface LibrarySort {
  key: LibrarySortKey;
  desc: boolean;
}

const STORAGE_KEY = 'aurune.librarySort.v1';
const KEYS: LibrarySortKey[] = ['title', 'artist', 'album', 'spec', 'duration', 'added'];
const words = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });

/** First click sorts the natural way round, the second turns it over, the third gives the list's own order back. */
export function nextSort(current: LibrarySort | null, key: LibrarySortKey): LibrarySort | null {
  const first = key === 'added' || key === 'spec';
  if (current?.key !== key) return { key, desc: first };
  return current.desc === first ? { key, desc: !first } : null;
}

const quality = (e: MergedTrackEntry) => {
  const a = e.primary.audioSpec;
  return (a?.lossless ? 1e9 : 0) + (a?.bitDepth ?? 0) * 1e6 + (a?.sampleRate ?? 0) + (a?.bitrate ?? 0) / 1e4;
};

export function sortEntries(entries: MergedTrackEntry[], sort: LibrarySort | null): MergedTrackEntry[] {
  if (!sort || entries.length < 2) return entries;
  const text = (k: 'title' | 'artist' | 'album') => (a: MergedTrackEntry, b: MergedTrackEntry) =>
    words.compare(a.primary[k] || '', b.primary[k] || '');
  const by: Record<LibrarySortKey, (a: MergedTrackEntry, b: MergedTrackEntry) => number> = {
    title: text('title'),
    artist: (a, b) =>
      text('artist')(a, b) || text('album')(a, b) || a.primary.trackNumber - b.primary.trackNumber,
    album: (a, b) =>
      text('album')(a, b) ||
      a.primary.discNumber - b.primary.discNumber ||
      a.primary.trackNumber - b.primary.trackNumber,
    spec: (a, b) => quality(a) - quality(b),
    duration: (a, b) => a.primary.durationMs - b.primary.durationMs,
    added: (a, b) => (Date.parse(a.primary.addedAt) || 0) - (Date.parse(b.primary.addedAt) || 0),
  };
  const compare = by[sort.key];
  const sign = sort.desc ? -1 : 1;
  return entries
    .map((e, i) => ({ e, i }))
    .sort((a, b) => compare(a.e, b.e) * sign || a.i - b.i)
    .map((x) => x.e);
}

/** Each list (all songs, favourites, playlists …) remembers its own order. */
export type LibrarySortMap = Record<string, LibrarySort>;

export function loadLibrarySorts(): LibrarySortMap {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Record<string, Partial<LibrarySort> | null>;
    const out: LibrarySortMap = {};
    for (const [list, s] of Object.entries(raw ?? {})) {
      if (s && KEYS.includes(s.key as LibrarySortKey)) out[list] = { key: s.key as LibrarySortKey, desc: Boolean(s.desc) };
    }
    return out;
  } catch {
    return {};
  }
}

export function saveLibrarySorts(sorts: LibrarySortMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sorts));
  } catch {
    // Private windows: the order just is not remembered
  }
}
