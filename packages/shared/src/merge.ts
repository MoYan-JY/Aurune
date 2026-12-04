// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type { Track, TrackSource } from './types.js';

export interface MergedTrackEntry {
  key: string;
  primary: Track;
  sources: TrackSource[];
  variants: Track[];
}

const SOURCE_ORDER: TrackSource[] = ['local', 'navidrome', 'netease', 'kugou', 'qq', 'qishui'];

function normalizeTextToken(s: string): string {
  return (s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\-_.,!?;:'"`~·•/\\|()（）[\]【】《》<>]+/g, '')
    .trim();
}

function normalizeArtistSignature(artist: string): string {
  const parts = (artist || '')
    .normalize('NFKC')
    .toLowerCase()
    .split(/[/&、,，]+/)
    .map((p) => p.replace(/[\s\-_.'"`·•()（）[\]【】]+/g, '').trim())
    .filter(Boolean);
  if (parts.length === 0) return '';
  return Array.from(new Set(parts)).sort().join('|');
}

export function buildCrossPlatformMergeKey(track: Track): string {
  const titleKey = normalizeTextToken(track.title);
  const artistKey = normalizeArtistSignature(track.artist);
  if (!titleKey) return `id:${track.trackId}`;
  return `${titleKey}::${artistKey}`;
}

function scoreTrackPriority(t: Track): number {
  let score = 0;
  if (t.playability === 'playable') score += 1000;
  else if (t.playability === 'trial_only') score += 300;
  else if (t.playability === 'vip_required') score += 200;

  if (t.source === 'local') score += 500;
  else if (t.source === 'navidrome') score += 320;
  if (t.audioSpec?.lossless) score += 250;

  if (t.source === 'netease') score += 60;
  else if (t.source === 'kugou') score += 50;
  else if (t.source === 'qq') score += 40;
  else if (t.source === 'qishui') score += 35;

  if (t.coverCacheKey) score += 25;
  if (t.lyricRef) score += 10;
  return score;
}

/**
 * Merges duplicate songs across Local / NetEase / KuGou / QQ into one unified entry
 * while preserving every contributing platform variant and ordering platform badges cleanly.
 */
export function mergeTracksBySong(tracks: Track[]): MergedTrackEntry[] {
  const groups = new Map<string, Track[]>();
  const order: string[] = [];

  for (const track of tracks) {
    const baseKey = buildCrossPlatformMergeKey(track);
    const existing = groups.get(baseKey);
    if (!existing) {
      groups.set(baseKey, [track]);
      order.push(baseKey);
      continue;
    }

    // Never accidentally collapse two DIFFERENT local files on disk that happen to share metadata
    const hasDifferentLocalFile =
      track.source === 'local' &&
      existing.some(
        (e) =>
          e.source === 'local' &&
          e.filePath &&
          track.filePath &&
          e.filePath.toLowerCase() !== track.filePath.toLowerCase()
      );
    if (hasDifferentLocalFile) {
      const uniqueKey = `${baseKey}::local::${track.trackId}`;
      groups.set(uniqueKey, [track]);
      order.push(uniqueKey);
    } else {
      existing.push(track);
    }
  }

  return order.map((key) => {
    const variants = groups.get(key)!;
    const sorted = [...variants].sort((a, b) => scoreTrackPriority(b) - scoreTrackPriority(a));
    const best = sorted[0];

    // Inherit cover / favorite status across merged variants cleanly
    const inheritedCover = best.coverCacheKey || sorted.find((v) => Boolean(v.coverCacheKey))?.coverCacheKey || null;
    const anyFav = sorted.some((v) => v.isFavorite);
    const primary: Track =
      inheritedCover !== best.coverCacheKey || anyFav !== best.isFavorite
        ? { ...best, coverCacheKey: inheritedCover, isFavorite: anyFav }
        : best;

    const srcSet = new Set<TrackSource>(variants.map((v) => v.source));
    const sources = SOURCE_ORDER.filter((s) => srcSet.has(s));

    return {
      key,
      primary,
      sources,
      variants: sorted,
    };
  });
}
