// SPDX-License-Identifier: GPL-3.0-only

import {
  mergeTracksBySong,
  type MergedTrackEntry,
  type PlayMode,
  type QueueItem,
  type Track,
} from '@meloharbor/shared';

export const AUTO_SKIP_UNPLAYABLE_DELAY_MS = 6000;
export const MAX_CONSECUTIVE_AUTO_SKIPS = 20;

export type PlaybackQueueSource =
  | { kind: 'unified' }
  | { kind: 'header_quick_search' }
  | { kind: 'mod_source'; modId: string; ephemeralLeadingSlotId?: string | null };

export type PlannedNextTarget =
  | { kind: 'slot'; queueItemId: string; track: Track }
  | { kind: 'random_library_track'; track: Track };

export interface PlanNextTrackParams {
  queueItems: readonly QueueItem[];
  currentQueueItemId: string | null;
  currentTrack: Track | null;
  playMode: PlayMode;
  playbackSource: PlaybackQueueSource;
  allLibraryTracks: readonly Track[];
  playNextQueueIds?: Record<string, string>;
  pinnedNextQueueIds?: readonly string[];
  previousPlanned?: PlannedNextTarget | null;
  forceReplan?: boolean;
  rng?: () => number;
}

export interface PlanManualStepParams extends PlanNextTrackParams {
  delta: -1 | 1;
  playHistoryStack?: readonly string[];
}

function clampRandIndex(len: number, rng: () => number): number {
  if (len <= 0) return -1;
  const r = rng();
  const normalized = Number.isFinite(r) ? Math.min(0.999999999, Math.max(0, r)) : 0;
  return Math.floor(normalized * len);
}

function pickRandomIndexExcluding(len: number, excludeIdx: number, rng: () => number): number {
  if (len <= 0) return -1;
  if (len === 1) return excludeIdx === 0 ? -1 : 0;
  const count = excludeIdx >= 0 && excludeIdx < len ? len - 1 : len;
  const pick = clampRandIndex(count, rng);
  if (excludeIdx >= 0 && excludeIdx < len && pick >= excludeIdx) {
    return pick + 1;
  }
  return pick;
}

/**
 * Resolves the active cursor index inside `queueItems` using `currentQueueItemId` first,
 * falling back to `currentTrack.trackId` when necessary.
 */
export function resolveCurrentQueueIndex(
  queueItems: readonly QueueItem[],
  currentQueueItemId: string | null,
  currentTrack: Track | null
): number {
  if (queueItems.length === 0) return -1;
  if (currentQueueItemId) {
    const byId = queueItems.findIndex((q) => q.queueItemId === currentQueueItemId);
    if (byId >= 0) return byId;
  }
  if (currentTrack?.trackId) {
    const byTrack = queueItems.findIndex((q) => q.trackId === currentTrack.trackId);
    if (byTrack >= 0) return byTrack;
  }
  return -1;
}

/**
 * Checks if the item immediately following the current item in `queueItems` was explicitly
 * inserted via "下一首播放" (`playNextQueueIds`) OR manually dragged/reordered into the up-next
 * block right after the currently playing track (`pinnedNextQueueIds`).
 * Explicit user Play-Next / manual up-next ordering ALWAYS takes priority over shuffle or
 * search-continuation rules (except natural end during `repeat_one`).
 */
export function resolvePlayNextOverride(
  queueItems: readonly QueueItem[],
  currentQueueItemId: string | null,
  currentTrack: Track | null,
  playNextQueueIds?: Record<string, string>,
  pinnedNextQueueIds?: readonly string[]
): PlannedNextTarget | null {
  const activePlayNextIds = new Set<string>();
  if (playNextQueueIds) {
    for (const id of Object.values(playNextQueueIds)) {
      if (id) activePlayNextIds.add(id);
    }
  }
  if (pinnedNextQueueIds) {
    for (const id of pinnedNextQueueIds) {
      if (id) activePlayNextIds.add(id);
    }
  }
  if (activePlayNextIds.size === 0) return null;
  const curIdx = resolveCurrentQueueIndex(queueItems, currentQueueItemId, currentTrack);
  const immediateNext = curIdx >= 0 ? queueItems[curIdx + 1] : queueItems[0];
  if (
    immediateNext &&
    immediateNext.track &&
    immediateNext.queueItemId !== currentQueueItemId &&
    activePlayNextIds.has(immediateNext.queueItemId)
  ) {
    return {
      kind: 'slot',
      queueItemId: immediateNext.queueItemId,
      track: immediateNext.track,
    };
  }
  return null;
}

/**
 * Updates `pinnedNextQueueIds` after a user manually drags or clicks ↑/↓ to reorder `movedQueueItemId`
 * inside the Play Queue drawer:
 * - If the moved song lands immediately after the currently playing song (`curIdx + 1`), OR inside/at
 *   the end of the contiguous Play-Next/pinned block directly following `curIdx`, it is pinned so
 *   even Shuffle mode honors the user's explicit up-next ordering!
 * - If the moved song is dragged away (above `curIdx` or past unpinned tracks), its pin is cleared.
 */
export function computePinnedNextAfterReorder(params: {
  nextItems: readonly QueueItem[];
  movedQueueItemId: string | null | undefined;
  currentQueueItemId: string | null;
  currentTrack: Track | null;
  playNextQueueIds?: Record<string, string>;
  existingPinnedIds?: readonly string[];
}): { pinnedNextQueueIds: string[]; pinnedMovedItem: boolean } {
  const {
    nextItems,
    movedQueueItemId,
    currentQueueItemId,
    currentTrack,
    playNextQueueIds,
    existingPinnedIds = [],
  } = params;
  const validIds = new Set(nextItems.map((q) => q.queueItemId));
  const nextPinned = new Set<string>(
    existingPinnedIds.filter((id) => Boolean(id) && validIds.has(id) && id !== currentQueueItemId)
  );
  const explicitPlayNext = new Set<string>(
    Object.values(playNextQueueIds ?? {}).filter((id) => Boolean(id) && validIds.has(id))
  );

  if (!movedQueueItemId || movedQueueItemId === currentQueueItemId) {
    return { pinnedNextQueueIds: Array.from(nextPinned), pinnedMovedItem: false };
  }

  const curIdx = resolveCurrentQueueIndex(nextItems, currentQueueItemId, currentTrack);
  const movedIdx = nextItems.findIndex((q) => q.queueItemId === movedQueueItemId);
  if (curIdx < 0 || movedIdx < 0) {
    return { pinnedNextQueueIds: Array.from(nextPinned), pinnedMovedItem: false };
  }

  if (movedIdx >= curIdx + 1) {
    let allPrecedingPinned = true;
    for (let i = curIdx + 1; i < movedIdx; i += 1) {
      const slotId = nextItems[i].queueItemId;
      if (!nextPinned.has(slotId) && !explicitPlayNext.has(slotId)) {
        allPrecedingPinned = false;
        break;
      }
    }
    if (allPrecedingPinned) {
      nextPinned.add(movedQueueItemId);
      return { pinnedNextQueueIds: Array.from(nextPinned), pinnedMovedItem: true };
    }
  }

  // Moved above current track or into the non-contiguous tail -> unpin if previously pinned
  nextPinned.delete(movedQueueItemId);
  return { pinnedNextQueueIds: Array.from(nextPinned), pinnedMovedItem: false };
}

/**
 * Picks a random track from 「全部歌曲」 (`mergeTracksBySong(allLibraryTracks)`), excluding the
 * currently playing track whenever 「全部歌曲」 contains at least 2 distinct songs.
 */
export function pickRandomAllLibraryTrack(
  allLibraryTracks: readonly Track[],
  excludeTrackId: string | null | undefined,
  rng: () => number = Math.random
): Track | null {
  if (!allLibraryTracks || allLibraryTracks.length === 0) return null;
  const merged = mergeTracksBySong([...allLibraryTracks]);
  if (merged.length === 0) return null;
  const excludeIdx = excludeTrackId
    ? merged.findIndex(
        (entry) =>
          entry.primary.trackId === excludeTrackId ||
          entry.variants.some((v) => v.trackId === excludeTrackId)
      )
    : -1;
  if (merged.length === 1) {
    return merged[0].primary;
  }
  const pickedIdx = pickRandomIndexExcluding(merged.length, excludeIdx, rng);
  return pickedIdx >= 0 ? merged[pickedIdx].primary : merged[0].primary;
}

function getEffectivePoolForSource(
  queueItems: readonly QueueItem[],
  playbackSource: PlaybackQueueSource
): QueueItem[] {
  if (playbackSource.kind === 'mod_source' && playbackSource.ephemeralLeadingSlotId) {
    const savedOnly = queueItems.filter(
      (q) => q.queueItemId !== playbackSource.ephemeralLeadingSlotId && Boolean(q.track)
    );
    if (savedOnly.length > 0) return savedOnly;
  }
  return queueItems.filter((q) => Boolean(q.track));
}

function isPreviousPlannedStillValid(
  prev: PlannedNextTarget | null | undefined,
  params: PlanNextTrackParams
): boolean {
  if (!prev) return false;
  const { queueItems, currentQueueItemId, currentTrack, playMode, playbackSource, allLibraryTracks } = params;
  if (playMode === 'repeat_one') return false;

  if (playbackSource.kind === 'header_quick_search') {
    if (prev.kind !== 'random_library_track') return false;
    const merged = mergeTracksBySong([...allLibraryTracks]);
    if (merged.length === 0) return false;
    const exists = merged.some((e) => e.primary.trackId === prev.track.trackId);
    if (!exists) return false;
    if (merged.length > 1 && prev.track.trackId === currentTrack?.trackId) return false;
    return true;
  }

  if (prev.kind !== 'slot') return false;
  const pool = getEffectivePoolForSource(queueItems, playbackSource);
  const hit = pool.find((q) => q.queueItemId === prev.queueItemId);
  if (!hit || !hit.track) return false;
  if (playMode === 'shuffle') {
    if (pool.length <= 1) return false;
    if (hit.queueItemId === currentQueueItemId) return false;
    return true;
  }
  // For sequence / repeat_all, deterministic index MUST match current order (handles reorder/removal!)
  const curPoolIdx = pool.findIndex((q) => q.queueItemId === currentQueueItemId);
  const expected =
    curPoolIdx < 0
      ? pool[0]
      : playMode === 'repeat_all'
        ? pool[(curPoolIdx + 1) % pool.length]
        : curPoolIdx + 1 < pool.length
          ? pool[curPoolIdx + 1]
          : null;
  return Boolean(expected && expected.queueItemId === prev.queueItemId);
}

/**
 * Single source of truth for the next song that will play when the current track finishes
 * (or when the user clicks the bottom-left「接下来播放」card / Next button).
 *
 * Guarantees:
 * 1. Bottom-left「接下来播放」card, Deck-B gapless preload, `onTrackEnded`, and `stepTrack(1)`
 *    ALL consume this exact planned target — ZERO mismatch even under Shuffle!
 * 2. `header_quick_search` (top-bar search) pre-selects a random track from 「全部歌曲」.
 * 3. `mod_source` stays 100% strictly inside that Mod's own playlist according to `playMode`.
 * 4. `unified` (「全部歌曲」 / playlists / favorites) treats native & `mod:` tracks as 100% peers.
 */
export function planNextTrack(params: PlanNextTrackParams): PlannedNextTarget | null {
  const {
    queueItems,
    currentQueueItemId,
    currentTrack,
    playMode,
    playbackSource,
    allLibraryTracks,
    playNextQueueIds,
    pinnedNextQueueIds,
    previousPlanned,
    forceReplan = false,
    rng = Math.random,
  } = params;

  if (!currentTrack && queueItems.length === 0) return null;

  // In single-track repeat mode, natural track end loops current track and Up-Next card stays hidden.
  if (playMode === 'repeat_one') return null;

  // Priority 0: Explicit user "下一首播放" or manually dragged up-next items ALWAYS win next slot & Up-Next display!
  const playNextOverride = resolvePlayNextOverride(
    queueItems,
    currentQueueItemId,
    currentTrack,
    playNextQueueIds,
    pinnedNextQueueIds
  );
  if (playNextOverride) return playNextOverride;

  // Preserve an already-planned valid target so random picks never flicker during playback
  if (!forceReplan && isPreviousPlannedStillValid(previousPlanned, params)) {
    if (previousPlanned!.kind === 'slot') {
      const fresh = queueItems.find((q) => q.queueItemId === previousPlanned!.queueItemId);
      if (fresh?.track) {
        return { kind: 'slot', queueItemId: fresh.queueItemId, track: fresh.track };
      }
    }
    return previousPlanned!;
  }

  // Rule 2: Red-circled top header quick search -> pick a random song from 「全部歌曲」
  if (playbackSource.kind === 'header_quick_search') {
    const picked = pickRandomAllLibraryTrack(allLibraryTracks, currentTrack?.trackId, rng);
    return picked ? { kind: 'random_library_track', track: picked } : null;
  }

  // Rule 3 (`mod_source`) & Rule 1/4 (`unified`): resolve strictly inside active pool
  const pool = getEffectivePoolForSource(queueItems, playbackSource);
  if (pool.length === 0) return null;

  const curPoolIdx = pool.findIndex((q) => q.queueItemId === currentQueueItemId);

  if (playMode === 'shuffle') {
    // If current track is an ephemeral searched Mod track outside the Mod's saved playlist,
    // `curPoolIdx === -1`, so any track in `pool` (the Mod's saved playlist) is a valid random pick!
    if (curPoolIdx >= 0 && pool.length <= 1) return null;
    const pickedIdx = pickRandomIndexExcluding(pool.length, curPoolIdx, rng);
    const chosen = pickedIdx >= 0 ? pool[pickedIdx] : null;
    return chosen?.track ? { kind: 'slot', queueItemId: chosen.queueItemId, track: chosen.track } : null;
  }

  if (playMode === 'repeat_all') {
    const nextIdx = curPoolIdx < 0 ? 0 : (curPoolIdx + 1) % pool.length;
    const chosen = pool[nextIdx];
    return chosen?.track ? { kind: 'slot', queueItemId: chosen.queueItemId, track: chosen.track } : null;
  }

  // `sequence`: stop cleanly after the last track of the active list
  if (curPoolIdx < 0) {
    const first = pool[0];
    return first?.track ? { kind: 'slot', queueItemId: first.queueItemId, track: first.track } : null;
  }
  if (curPoolIdx + 1 < pool.length) {
    const next = pool[curPoolIdx + 1];
    return next?.track ? { kind: 'slot', queueItemId: next.queueItemId, track: next.track } : null;
  }
  return null;
}

/**
 * Resolves the target for manual Next (`delta = 1`) or Previous (`delta = -1`) buttons.
 * - For `delta = 1`, ALWAYS honors `previousPlanned` when available so clicking Next or the
 *   「接下来播放」 card plays the exact displayed song.
 * - When `playMode === 'repeat_one'` or at the end of `sequence`, manual Next still advances cleanly
 *   within the active playback scope (random 「全部歌曲」 for `header_quick_search`, wrapped within
 *   Mod playlist for `mod_source`, wrapped within `queueItems` for `unified`).
 */
export function planManualStepTrack(params: PlanManualStepParams): PlannedNextTarget | null {
  const {
    delta,
    queueItems,
    currentQueueItemId,
    currentTrack,
    playMode,
    playbackSource,
    allLibraryTracks,
    playNextQueueIds,
    pinnedNextQueueIds,
    previousPlanned,
    playHistoryStack = [],
    rng = Math.random,
  } = params;

  if (delta === 1) {
    const playNextOverride = resolvePlayNextOverride(
      queueItems,
      currentQueueItemId,
      currentTrack,
      playNextQueueIds,
      pinnedNextQueueIds
    );
    if (playNextOverride) return playNextOverride;

    if (isPreviousPlannedStillValid(previousPlanned, params)) {
      return previousPlanned!;
    }

    if (playbackSource.kind === 'header_quick_search') {
      const picked = pickRandomAllLibraryTrack(allLibraryTracks, currentTrack?.trackId, rng);
      return picked ? { kind: 'random_library_track', track: picked } : null;
    }

    const pool = getEffectivePoolForSource(queueItems, playbackSource);
    if (pool.length === 0) return null;
    const curPoolIdx = pool.findIndex((q) => q.queueItemId === currentQueueItemId);

    if (playMode === 'shuffle' && pool.length > 1) {
      const pickedIdx = pickRandomIndexExcluding(pool.length, curPoolIdx, rng);
      const chosen = pickedIdx >= 0 ? pool[pickedIdx] : pool[0];
      return chosen?.track ? { kind: 'slot', queueItemId: chosen.queueItemId, track: chosen.track } : null;
    }

    const nextIdx = curPoolIdx < 0 ? 0 : (curPoolIdx + 1) % pool.length;
    const chosen = pool[nextIdx];
    return chosen?.track ? { kind: 'slot', queueItemId: chosen.queueItemId, track: chosen.track } : null;
  }

  // delta === -1 (Previous): honor playHistoryStack first (essential for Shuffle!)
  for (let i = playHistoryStack.length - 1; i >= 0; i -= 1) {
    const histId = playHistoryStack[i];
    if (!histId || histId === currentQueueItemId) continue;
    const hit = queueItems.find((q) => q.queueItemId === histId && Boolean(q.track));
    if (hit?.track) {
      return { kind: 'slot', queueItemId: hit.queueItemId, track: hit.track };
    }
  }

  const pool = getEffectivePoolForSource(queueItems, playbackSource);
  if (pool.length === 0) return null;
  const curPoolIdx = pool.findIndex((q) => q.queueItemId === currentQueueItemId);
  const prevIdx = curPoolIdx < 0 ? pool.length - 1 : (curPoolIdx - 1 + pool.length) % pool.length;
  const chosen = pool[prevIdx];
  return chosen?.track ? { kind: 'slot', queueItemId: chosen.queueItemId, track: chosen.track } : null;
}

/**
 * Rule 1 helper: When playing a track from 「全部歌曲」 (even while the user typed a search filter!),
 * ALWAYS build the queue from the FULL 「全部歌曲」 list (`allEntries`) anchored at the clicked song
 * so after it finishes, playback follows `playMode` across all of 「全部歌曲」 starting from that song.
 */
export function buildLibraryPlayOrder(
  isAllSongsTab: boolean,
  allEntries: readonly MergedTrackEntry[],
  displayedEntries: readonly MergedTrackEntry[],
  clickedPrimaryTrackId: string,
  variantTrackId?: string
): string[] {
  const sourceEntries = isAllSongsTab && allEntries.length > 0 ? allEntries : displayedEntries;
  const baseIds = sourceEntries.map((e) => e.primary.trackId);
  const targetId = variantTrackId || clickedPrimaryTrackId;
  if (!variantTrackId || variantTrackId === clickedPrimaryTrackId) {
    return baseIds.includes(targetId) ? baseIds : [targetId, ...baseIds];
  }
  let replaced = false;
  const mapped = baseIds.map((id) => {
    if (id === clickedPrimaryTrackId) {
      replaced = true;
      return variantTrackId;
    }
    return id;
  });
  return replaced ? mapped : [variantTrackId, ...mapped];
}
