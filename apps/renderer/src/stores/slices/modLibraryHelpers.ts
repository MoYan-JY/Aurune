// SPDX-License-Identifier: GPL-3.0-only

import type {
  MeloModItem,
  ModSourceTrackCandidate,
  Playlist,
  QueueItem,
  Track,
} from '@meloharbor/shared';
import type { PlannedNextTarget } from '../../utils/playbackQueuePlanner';
import type { ModImportedTrackEntry, PlayerStoreState } from './types';
import {
  MAX_PLAY_HISTORY_STACK,
  MOD_IMPORTED_STORAGE_KEY,
  playerRuntime as rt,
} from './runtime';

export function loadPersistedModImportedTracks(): ModImportedTrackEntry[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(MOD_IMPORTED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is ModImportedTrackEntry =>
          Boolean(
            x &&
              typeof x === 'object' &&
              x.candidate &&
              typeof x.candidate.id === 'string' &&
              typeof x.candidate.title === 'string'
          )
      )
      .slice(0, 200);
  } catch {
    return [];
  }
}

export function savePersistedModImportedTracks(items: ModImportedTrackEntry[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(MOD_IMPORTED_STORAGE_KEY, JSON.stringify(items.slice(0, 200)));
  } catch {
    // ignore quota errors
  }
}

export function extractTrailingSourceLabel(artist?: string): string | undefined {
  const m = String(artist || '').match(/\[([^\]]{1,24})\]\s*$/);
  return m?.[1]?.trim() || undefined;
}

export function resolveModTrackOrigin(
  modId: string | undefined,
  candidate: ModSourceTrackCandidate,
  meloMods: MeloModItem[]
): { modId: string; modName: string; sourceLabel?: string; modBadge: string } {
  const cleanModId = (modId || 'external').trim() || 'external';
  const matchedMod = meloMods.find((m) => m.id === cleanModId);
  const manifestShort = matchedMod?.manifest.badgeText?.trim() || matchedMod?.manifest.name?.trim() || '';
  const modName =
    (candidate.modName && candidate.modName.trim()) ||
    manifestShort ||
    (cleanModId !== 'external' ? cleanModId : '扩展 Mod');
  const sourceLabel =
    (candidate.sourceLabel && candidate.sourceLabel.trim()) ||
    extractTrailingSourceLabel(candidate.artist);
  const modBadge =
    (candidate.modBadge && candidate.modBadge.trim()) ||
    (sourceLabel && !modName.includes(sourceLabel) ? `${modName} · ${sourceLabel}` : modName);
  return { modId: cleanModId, modName, sourceLabel, modBadge };
}

export function buildProjectedModTrack(
  entry: ModImportedTrackEntry,
  playlistNames: string[],
  isFavorite: boolean,
  meloMods: MeloModItem[]
): Track {
  const origin = resolveModTrackOrigin(entry.modId, entry.candidate, meloMods);
  const cand = entry.candidate;
  const isLossless = Boolean(cand.lossless);
  const codec = (cand.codec || (isLossless ? 'FLAC' : 'STREAM')).toUpperCase();
  const trackId = `mod:${origin.modId}:${cand.id}`;
  return {
    trackId,
    source: 'mod',
    nativeId: cand.id,
    filePath: null,
    contentFingerprint: null,
    dedupeKey: trackId,
    title: (cand.title || 'Mod 扩展曲目').trim(),
    artist: (cand.artist || 'Mod Source').trim(),
    album: (cand.album || origin.modBadge).trim(),
    discNumber: 1,
    trackNumber: 1,
    durationMs: Math.max(0, Number(cand.durationMs) || 0),
    coverCacheKey: cand.coverUrl || null,
    lyricRef: null,
    externalUrl: cand.streamUrl || null,
    audioSpec: {
      codec,
      sampleRate: isLossless ? 44100 : 48000,
      bitDepth: 16,
      bitrate: isLossless ? 960000 : 320000,
      channels: 2,
      lossless: isLossless,
    },
    playability: 'playable',
    isFavorite,
    addedAt: entry.addedAt || new Date().toISOString(),
    providerMeta: {
      modId: origin.modId,
      modName: origin.modName,
      modBadge: origin.modBadge,
      sourceLabel: origin.sourceLabel ?? null,
      playlistName: entry.playlistName,
      playlistNames,
      candidate: cand,
    },
  };
}

/**
 * Projects any Mod's liked/collected tracks generically into Aurune's unified `tracks`
 * (全部歌曲 / 我喜欢的) and `playlists` (歌单) with zero hardcoded Mod IDs.
 */
export function mergeWithModLibrary(
  rawTracks: Track[],
  rawPlaylists: Playlist[],
  modImportedTracks: ModImportedTrackEntry[],
  meloMods: MeloModItem[]
): { tracks: Track[]; playlists: Playlist[] } {
  const nativeTracks = rawTracks.filter((t) => t.source !== 'mod');
  const nativePlaylists = rawPlaylists.filter((p) => !p.playlistId.startsWith('modpl:'));

  if (!modImportedTracks.length) {
    return { tracks: nativeTracks, playlists: nativePlaylists };
  }

  const byTrackId = new Map<
    string,
    { entry: ModImportedTrackEntry; playlistNames: Set<string>; isFavorite: boolean }
  >();
  const byPlaylist = new Map<string, Set<string>>();

  for (const entry of modImportedTracks) {
    if (!entry?.candidate?.id || !entry?.candidate?.title) continue;
    const modId = (entry.modId || 'external').trim() || 'external';
    const tid = `mod:${modId}:${entry.candidate.id}`;
    const plName = (entry.playlistName || 'Mod 收藏').trim() || 'Mod 收藏';
    const fav = entry.isFavorite !== false;

    const existing = byTrackId.get(tid);
    if (!existing) {
      byTrackId.set(tid, {
        entry,
        playlistNames: new Set([plName]),
        isFavorite: fav,
      });
    } else {
      existing.playlistNames.add(plName);
      if (fav) existing.isFavorite = true;
    }

    let plSet = byPlaylist.get(plName);
    if (!plSet) {
      plSet = new Set();
      byPlaylist.set(plName, plSet);
    }
    plSet.add(tid);
  }

  const projectedTracks: Track[] = [];
  for (const { entry, playlistNames, isFavorite } of byTrackId.values()) {
    projectedTracks.push(
      buildProjectedModTrack(entry, Array.from(playlistNames), isFavorite, meloMods)
    );
  }

  const nowIso = new Date().toISOString();
  const projectedPlaylists: Playlist[] = [];
  for (const [plName, tidSet] of byPlaylist.entries()) {
    const pid = `modpl:${encodeURIComponent(plName)}`;
    projectedPlaylists.push({
      playlistId: pid,
      name: plName,
      kind: 'custom',
      provider: 'mod',
      providerPlaylistId: null,
      coverOverride: null,
      isPrivate: false,
      trackCount: tidSet.size,
      updatedAt: nowIso,
    });
  }

  return {
    tracks: [...projectedTracks, ...nativeTracks],
    playlists: [...projectedPlaylists, ...nativePlaylists],
  };
}

export function clearPendingBackendCurrentQueueItem(): void {
  rt.pendingBackendCurrentSeq += 1;
  rt.pendingBackendCurrentQid = null;
}

export function persistBackendCurrentQueueItem(queueItemId: string): void {
  if (!queueItemId || queueItemId.startsWith('modq_')) {
    clearPendingBackendCurrentQueueItem();
    return;
  }
  const seq = ++rt.pendingBackendCurrentSeq;
  rt.pendingBackendCurrentQid = queueItemId;
  void window.meloharbor
    .queueSetCurrent(queueItemId)
    .catch(() => {})
    .finally(() => {
      if (rt.pendingBackendCurrentSeq === seq && rt.pendingBackendCurrentQid === queueItemId) {
        rt.pendingBackendCurrentQid = null;
      }
    });
}

export function nextModQueueSlotId(trackId: string): string {
  rt.modSlotSeq += 1;
  return `modq_${rt.modSlotSeq}_${trackId}`;
}

export function safeDecodeModPlaylistName(playlistId: string): string {
  const raw = playlistId.startsWith('modpl:') ? playlistId.slice('modpl:'.length) : playlistId;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function pushPlayHistorySlot(queueItemId: string | null | undefined, incomingQueueItemId: string | null | undefined): void {
  if (!queueItemId || queueItemId === incomingQueueItemId) return;
  if (rt.playHistoryStack[rt.playHistoryStack.length - 1] === queueItemId) return;
  rt.playHistoryStack.push(queueItemId);
  if (rt.playHistoryStack.length > MAX_PLAY_HISTORY_STACK) {
    rt.playHistoryStack = rt.playHistoryStack.slice(rt.playHistoryStack.length - MAX_PLAY_HISTORY_STACK);
  }
}

export function buildSyntheticModTrackFromCandidate(
  modId: string,
  candidate: ModSourceTrackCandidate,
  modImportedTracks: ModImportedTrackEntry[],
  meloMods: MeloModItem[],
  safeStreamUrl?: string | null
): Track {
  const normModId = (modId || 'external').trim() || 'external';
  const nowIso = new Date().toISOString();
  const isLossless = Boolean(candidate.lossless);
  const codecLabel = (candidate.codec || (isLossless ? 'FLAC' : 'STREAM')).toUpperCase();
  const isFavSaved = modImportedTracks.some(
    (x) =>
      ((x.modId || 'external').trim() || 'external') === normModId &&
      x.candidate.id === candidate.id &&
      x.isFavorite !== false
  );
  const modOrigin = resolveModTrackOrigin(normModId, candidate, meloMods);
  return {
    trackId: `mod:${normModId}:${candidate.id}`,
    source: 'mod',
    nativeId: candidate.id,
    filePath: null,
    contentFingerprint: null,
    dedupeKey: `mod:${normModId}:${candidate.id}`,
    title: (candidate.title || 'Mod 扩展曲目').trim(),
    artist: (candidate.artist || 'Mod Source').trim(),
    album: (candidate.album || modOrigin.modBadge).trim(),
    discNumber: 1,
    trackNumber: 1,
    durationMs: Math.max(0, Number(candidate.durationMs) || 0),
    coverCacheKey: candidate.coverUrl || null,
    lyricRef: null,
    externalUrl: safeStreamUrl ?? candidate.streamUrl ?? null,
    audioSpec: {
      codec: codecLabel,
      sampleRate: isLossless ? 44100 : 48000,
      bitDepth: 16,
      bitrate: isLossless ? 960000 : 320000,
      channels: 2,
      lossless: isLossless,
    },
    playability: 'playable',
    isFavorite: isFavSaved,
    addedAt: nowIso,
    providerMeta: {
      modId: modOrigin.modId,
      modName: modOrigin.modName,
      modBadge: modOrigin.modBadge,
      sourceLabel: modOrigin.sourceLabel ?? null,
      candidate: {
        ...candidate,
        modName: modOrigin.modName,
        modBadge: modOrigin.modBadge,
        sourceLabel: modOrigin.sourceLabel,
      },
    },
  };
}

export function extractModEntryFromState(
  st: Pick<PlayerStoreState, 'tracks' | 'queueItems' | 'modImportedTracks'>,
  trackId: string,
  hintTrack?: Track | null
): { modId: string; candidate: ModSourceTrackCandidate } | null {
  const tr =
    hintTrack ??
    st.tracks.find((x) => x.trackId === trackId) ??
    st.queueItems.find((q) => q.trackId === trackId)?.track ??
    null;
  const meta = (tr?.providerMeta ?? {}) as Record<string, unknown>;
  if (meta.candidate && typeof meta.candidate === 'object') {
    const mId = typeof meta.modId === 'string' && meta.modId ? meta.modId : 'external';
    return { modId: mId, candidate: meta.candidate as ModSourceTrackCandidate };
  }
  const parts = trackId.split(':');
  const mId = parts[1] || 'external';
  const cId = parts.slice(2).join(':');
  const hit =
    st.modImportedTracks.find(
      (x) => ((x.modId || 'external').trim() || 'external') === mId && x.candidate.id === cId
    ) ?? st.modImportedTracks.find((x) => x.candidate.id === cId);
  if (hit) return { modId: hit.modId || mId, candidate: hit.candidate };
  if (tr) {
    return {
      modId: mId,
      candidate: {
        id: cId || tr.nativeId,
        title: tr.title,
        artist: tr.artist,
        album: tr.album,
        durationMs: tr.durationMs,
        coverUrl: tr.coverCacheKey || undefined,
        streamUrl: tr.externalUrl || undefined,
        lossless: tr.audioSpec?.lossless,
        codec: tr.audioSpec?.codec,
      },
    };
  }
  return null;
}

export function buildModScopedQueueItems(
  modId: string,
  anchorCandidate: ModSourceTrackCandidate,
  modImportedTracks: ModImportedTrackEntry[],
  meloMods: MeloModItem[]
): {
  items: QueueItem[];
  startQueueItemId: string;
  ephemeralLeadingSlotId: string | null;
  modEntries: Array<{ modId: string; candidate: ModSourceTrackCandidate }>;
  startModIndex: number;
} {
  const normModId = (modId || 'external').trim() || 'external';
  const nowIso = new Date().toISOString();
  const seenCandIds = new Set<string>();
  const savedForMod: ModSourceTrackCandidate[] = [];
  for (const entry of modImportedTracks) {
    if (!entry?.candidate?.id || !entry?.candidate?.title) continue;
    const entryModId = (entry.modId || 'external').trim() || 'external';
    if (entryModId !== normModId) continue;
    if (seenCandIds.has(entry.candidate.id)) continue;
    seenCandIds.add(entry.candidate.id);
    savedForMod.push(entry.candidate);
  }

  const savedSlots: QueueItem[] = savedForMod.map((cand, idx) => {
    const tr = buildSyntheticModTrackFromCandidate(normModId, cand, modImportedTracks, meloMods);
    return {
      queueItemId: nextModQueueSlotId(tr.trackId),
      trackId: tr.trackId,
      position: idx,
      origin: 'manual',
      aiProposalId: null,
      track: tr,
    };
  });

  const existingIdx = savedForMod.findIndex((c) => c.id === anchorCandidate.id);
  if (existingIdx >= 0) {
    return {
      items: savedSlots,
      startQueueItemId: savedSlots[existingIdx].queueItemId,
      ephemeralLeadingSlotId: null,
      modEntries: savedForMod.map((c) => ({ modId: normModId, candidate: c })),
      startModIndex: existingIdx,
    };
  }

  const anchorTrack = buildSyntheticModTrackFromCandidate(normModId, anchorCandidate, modImportedTracks, meloMods);
  const anchorSlot: QueueItem = {
    queueItemId: nextModQueueSlotId(anchorTrack.trackId),
    trackId: anchorTrack.trackId,
    position: 0,
    origin: 'manual',
    aiProposalId: null,
    track: anchorTrack,
  };
  const allItems: QueueItem[] = [
    anchorSlot,
    ...savedSlots.map((slot, idx) => ({ ...slot, position: idx + 1 })),
  ];
  return {
    items: allItems,
    startQueueItemId: anchorSlot.queueItemId,
    ephemeralLeadingSlotId: savedSlots.length > 0 ? anchorSlot.queueItemId : null,
    modEntries: [
      { modId: normModId, candidate: anchorCandidate },
      ...savedForMod.map((c) => ({ modId: normModId, candidate: c })),
    ],
    startModIndex: 0,
  };
}

export function isSamePlannedTarget(a: PlannedNextTarget | null, b: PlannedNextTarget | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'slot' && b.kind === 'slot') {
    return a.queueItemId === b.queueItemId && a.track.trackId === b.track.trackId;
  }
  return a.track.trackId === b.track.trackId;
}
