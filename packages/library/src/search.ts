// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import { pinyin } from 'pinyin-pro';
import type { Track } from '@meloharbor/shared';

interface SearchIndexEntry {
  trackId: string;
  haystack: string;
  pinyinFull: string;
  pinyinFirst: string;
}

export class LibrarySearchIndex {
  private entries = new Map<string, SearchIndexEntry>();

  public indexTracks(tracks: Track[]): void {
    for (const t of tracks) {
      const combined = `${t.title} ${t.artist} ${t.album} ${t.audioSpec.codec ?? ''}`.toLowerCase();
      let pinyinFull = '';
      let pinyinFirst = '';
      if (/[\u4e00-\u9fff]/.test(combined)) {
        try {
          pinyinFull = pinyin(combined, { toneType: 'none', type: 'array' }).join('').toLowerCase();
          pinyinFirst = pinyin(combined, { pattern: 'first', toneType: 'none', type: 'array' })
            .join('')
            .toLowerCase();
        } catch {
          // fallback plain
        }
      }
      this.entries.set(t.trackId, {
        trackId: t.trackId,
        haystack: combined,
        pinyinFull,
        pinyinFirst,
      });
    }
  }

  public filter(tracks: Track[], rawQuery: string): Track[] {
    const q = rawQuery.trim().toLowerCase();
    if (!q) return tracks;

    const tokens = q.split(/\s+/).filter(Boolean);
    const missing = tracks.filter((t) => !this.entries.has(t.trackId));
    if (missing.length > 0) this.indexTracks(missing);

    return tracks.filter((t) => {
      const entry = this.entries.get(t.trackId);
      if (!entry) return false;
      return tokens.every(
        (tok) =>
          entry.haystack.includes(tok) ||
          (entry.pinyinFull && entry.pinyinFull.includes(tok)) ||
          (entry.pinyinFirst && entry.pinyinFirst.includes(tok))
      );
    });
  }
}
