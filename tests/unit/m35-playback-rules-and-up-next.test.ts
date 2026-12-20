// SPDX-License-Identifier: GPL-3.0-only
import { readModularSource } from '../helpers/read-module-tree';

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mergeTracksBySong, type QueueItem, type Track } from '@meloharbor/shared';
import { WebDatabase } from '@meloharbor/web-bridge';
import {
  AUTO_SKIP_UNPLAYABLE_DELAY_MS,
  MAX_CONSECUTIVE_AUTO_SKIPS,
  buildLibraryPlayOrder,
  computePinnedNextAfterReorder,
  pickRandomAllLibraryTrack,
  planManualStepTrack,
  planNextTrack,
  resolveCurrentQueueIndex,
  resolvePlayNextOverride,
  type PlannedNextTarget,
} from '../../apps/renderer/src/utils/playbackQueuePlanner';

const REPO_ROOT = path.resolve(__dirname, '../..');

function readRepoFile(relPath: string): string {
  return readModularSource(REPO_ROOT, relPath);
}

function makeTrack(
  id: string,
  title: string,
  artist = 'Aurune Artist',
  source: Track['source'] = 'local',
  extra: Partial<Track> = {}
): Track {
  return {
    trackId: id,
    source,
    nativeId: id,
    filePath: source === 'local' ? `D:/music/${id}.flac` : null,
    contentFingerprint: null,
    dedupeKey: `${title.toLowerCase()}::${artist.toLowerCase()}`,
    title,
    artist,
    album: 'Test Album',
    discNumber: 1,
    trackNumber: 1,
    durationMs: 240_000,
    coverCacheKey: null,
    lyricRef: null,
    externalUrl: null,
    audioSpec: {
      codec: 'FLAC',
      sampleRate: 44100,
      bitDepth: 16,
      bitrate: 960000,
      channels: 2,
      lossless: true,
    },
    playability: 'playable',
    isFavorite: false,
    addedAt: '2026-12-11T00:00:00.000Z',
    ...extra,
  };
}

function makeQueue(tracks: Track[], idPrefix = 'q'): QueueItem[] {
  return tracks.map((t, idx) => ({
    queueItemId: `${idPrefix}_${idx}_${t.trackId}`,
    trackId: t.trackId,
    position: idx,
    origin: 'manual',
    aiProposalId: null,
    track: t,
  }));
}

function seededRng(seed: number): () => number {
  let s = (seed ^ 0x9e3779b9) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

describe('M35 Playback Queue Rules (Rules 1-6) & Up-Next Single Source of Truth', () => {
  const tLocal1 = makeTrack('local:1', '海阔天空', 'Beyond', 'local');
  const tNetease2 = makeTrack('netease:2', '晴天', '周杰伦', 'netease');
  const tModA1 = makeTrack('mod:musicdl:101', '夜曲', '周杰伦', 'mod', {
    providerMeta: { modId: 'musicdl', candidate: { id: '101', title: '夜曲', artist: '周杰伦' } },
  });
  const tQq4 = makeTrack('qq:4', '七里香', '周杰伦', 'qq');
  const tModB1 = makeTrack('mod:other:201', '富士山下', '陈奕迅', 'mod', {
    providerMeta: { modId: 'other', candidate: { id: '201', title: '富士山下', artist: '陈奕迅' } },
  });
  const allLibraryTracks = [tLocal1, tNetease2, tModA1, tQq4, tModB1];

  describe('Rule 1: Searching inside 「全部歌曲」 anchors playback in the FULL 「全部歌曲」 list', () => {
    it('builds the full 「全部歌曲」 play order even when the search filter shows only 1 matching row', () => {
      const mergedAll = mergeTracksBySong(allLibraryTracks);
      const filteredOnlyOne = mergedAll.filter((e) => e.primary.title === '夜曲');
      expect(filteredOnlyOne).toHaveLength(1);

      const order = buildLibraryPlayOrder(true, mergedAll, filteredOnlyOne, filteredOnlyOne[0].primary.trackId);
      expect(order).toEqual(mergedAll.map((e) => e.primary.trackId));
      expect(order).toHaveLength(5);
      expect(order.indexOf(tModA1.trackId)).toBe(2);
    });

    it('swaps only the clicked song slot when clicking a secondary platform variant badge', () => {
      const qqCopyOfSong1 = makeTrack('qq:1b', '海阔天空', 'Beyond', 'qq');
      const mergedAll = mergeTracksBySong([tLocal1, qqCopyOfSong1, tNetease2, tQq4]);
      const entry0 = mergedAll[0];
      expect(entry0.variants.length).toBe(2);

      const order = buildLibraryPlayOrder(
        true,
        mergedAll,
        [entry0],
        entry0.primary.trackId,
        qqCopyOfSong1.trackId
      );
      expect(order[0]).toBe(qqCopyOfSong1.trackId);
      expect(order).toHaveLength(3);
      expect(order.slice(1)).toEqual([tNetease2.trackId, tQq4.trackId]);
    });

    it('respects displayedEntries for non-all tabs (e.g. Favorites or custom playlist)', () => {
      const mergedAll = mergeTracksBySong(allLibraryTracks);
      const favEntries = mergeTracksBySong([tNetease2, tQq4]);
      const order = buildLibraryPlayOrder(false, mergedAll, favEntries, tQq4.trackId);
      expect(order).toEqual([tNetease2.trackId, tQq4.trackId]);
    });

    it('advances from the searched song anchor under all 4 playModes (repeat_one / sequence / shuffle / repeat_all)', () => {
      const queue = makeQueue(allLibraryTracks);
      const anchor = queue[2]; // tModA1 at index 2 of 5

      // sequence -> index 3 (tQq4)
      const seqNext = planNextTrack({
        queueItems: queue,
        currentQueueItemId: anchor.queueItemId,
        currentTrack: anchor.track!,
        playMode: 'sequence',
        playbackSource: { kind: 'unified' },
        allLibraryTracks,
      });
      expect(seqNext?.kind).toBe('slot');
      expect(seqNext?.track.trackId).toBe(tQq4.trackId);

      // sequence at tail -> null (stops cleanly)
      const seqTail = planNextTrack({
        queueItems: queue,
        currentQueueItemId: queue[4].queueItemId,
        currentTrack: queue[4].track!,
        playMode: 'sequence',
        playbackSource: { kind: 'unified' },
        allLibraryTracks,
      });
      expect(seqTail).toBeNull();

      // repeat_all at tail -> wraps to index 0
      const repAllTail = planNextTrack({
        queueItems: queue,
        currentQueueItemId: queue[4].queueItemId,
        currentTrack: queue[4].track!,
        playMode: 'repeat_all',
        playbackSource: { kind: 'unified' },
        allLibraryTracks,
      });
      expect(repAllTail?.kind).toBe('slot');
      expect(repAllTail?.track.trackId).toBe(tLocal1.trackId);

      // repeat_one -> planNextTrack is null (loops current on natural end), manual step advances to index 3
      const repOne = planNextTrack({
        queueItems: queue,
        currentQueueItemId: anchor.queueItemId,
        currentTrack: anchor.track!,
        playMode: 'repeat_one',
        playbackSource: { kind: 'unified' },
        allLibraryTracks,
      });
      expect(repOne).toBeNull();
      const repOneManualNext = planManualStepTrack({
        delta: 1,
        queueItems: queue,
        currentQueueItemId: anchor.queueItemId,
        currentTrack: anchor.track!,
        playMode: 'repeat_one',
        playbackSource: { kind: 'unified' },
        allLibraryTracks,
      });
      expect(repOneManualNext?.track.trackId).toBe(tQq4.trackId);

      // shuffle -> picks from full 「全部歌曲」 excluding index 2
      const seen = new Set<string>();
      const rng = seededRng(1337);
      for (let i = 0; i < 30; i++) {
        const picked = planNextTrack({
          queueItems: queue,
          currentQueueItemId: anchor.queueItemId,
          currentTrack: anchor.track!,
          playMode: 'shuffle',
          playbackSource: { kind: 'unified' },
          allLibraryTracks,
          rng,
        });
        expect(picked?.kind).toBe('slot');
        expect(picked?.track.trackId).not.toBe(anchor.trackId);
        seen.add(picked!.track.trackId);
      }
      expect(seen.size).toBeGreaterThanOrEqual(3);
    });
  });

  describe('Rule 2: Top Header Quick Search (red-circled icon) transitions to a random song in 「全部歌曲」', () => {
    it('plans a random track from 「全部歌曲」 regardless of sequence/repeat_all/shuffle mode', () => {
      const externalSearchHit = makeTrack('netease:ext999', '全新单曲', '新歌手', 'netease');
      const searchQueue = makeQueue([externalSearchHit], 'hq');

      for (const playMode of ['sequence', 'repeat_all', 'shuffle'] as const) {
        const picked = planNextTrack({
          queueItems: searchQueue,
          currentQueueItemId: searchQueue[0].queueItemId,
          currentTrack: externalSearchHit,
          playMode,
          playbackSource: { kind: 'header_quick_search' },
          allLibraryTracks,
          rng: seededRng(42),
        });
        expect(picked?.kind).toBe('random_library_track');
        expect(allLibraryTracks.some((t) => t.trackId === picked?.track.trackId)).toBe(true);
      }
    });

    it('never picks the currently playing track when 「全部歌曲」 has >= 2 distinct songs', () => {
      for (let i = 0; i < 40; i++) {
        const picked = pickRandomAllLibraryTrack(allLibraryTracks, tLocal1.trackId, seededRng(i + 1));
        expect(picked).not.toBeNull();
        expect(picked!.trackId).not.toBe(tLocal1.trackId);
      }
    });

    it('handles empty or single-track 「全部歌曲」 safely without throwing', () => {
      expect(pickRandomAllLibraryTrack([], tLocal1.trackId)).toBeNull();
      expect(pickRandomAllLibraryTrack([tLocal1], tLocal1.trackId)?.trackId).toBe(tLocal1.trackId);
    });

    it('keeps the planned random library song stable across re-evaluations and manual Next clicks', () => {
      const hit = makeTrack('qq:ext888', '搜出来的歌', '某歌手', 'qq');
      const queue = makeQueue([hit], 'hq');
      const firstPlan = planNextTrack({
        queueItems: queue,
        currentQueueItemId: queue[0].queueItemId,
        currentTrack: hit,
        playMode: 'sequence',
        playbackSource: { kind: 'header_quick_search' },
        allLibraryTracks,
        rng: () => 0.42,
      });
      expect(firstPlan?.kind).toBe('random_library_track');

      // Re-evaluating with a completely different RNG must keep the SAME planned track (no Up-Next flicker!)
      const secondPlan = planNextTrack({
        queueItems: queue,
        currentQueueItemId: queue[0].queueItemId,
        currentTrack: hit,
        playMode: 'sequence',
        playbackSource: { kind: 'header_quick_search' },
        allLibraryTracks,
        previousPlanned: firstPlan,
        rng: () => 0.99,
      });
      expect(secondPlan?.track.trackId).toBe(firstPlan?.track.trackId);

      // Manual Next click MUST play that exact displayed random track!
      const manual = planManualStepTrack({
        delta: 1,
        queueItems: queue,
        currentQueueItemId: queue[0].queueItemId,
        currentTrack: hit,
        playMode: 'sequence',
        playbackSource: { kind: 'header_quick_search' },
        allLibraryTracks,
        previousPlanned: firstPlan,
        rng: () => 0.01,
      });
      expect(manual?.kind).toBe('random_library_track');
      expect(manual?.track.trackId).toBe(firstPlan?.track.trackId);
    });
  });

  describe('Rule 3: External Mod audio source search stays strictly inside that Mod playlist', () => {
    const modTrack1 = makeTrack('mod:musicdl:1', 'Mod曲1', 'A', 'mod');
    const modTrack2 = makeTrack('mod:musicdl:2', 'Mod曲2', 'B', 'mod');
    const modTrack3 = makeTrack('mod:musicdl:3', 'Mod曲3', 'C', 'mod');
    const ephemeralSearched = makeTrack('mod:musicdl:999', '刚搜到的Mod曲', 'D', 'mod');

    it('stays strictly within the Mod playlist across sequence / repeat_all / shuffle / repeat_one', () => {
      const modQueue = makeQueue([modTrack1, modTrack2, modTrack3], 'modq');
      const source = { kind: 'mod_source' as const, modId: 'musicdl' };

      // sequence at tail stops instead of leaking into 「全部歌曲」
      expect(
        planNextTrack({
          queueItems: modQueue,
          currentQueueItemId: modQueue[2].queueItemId,
          currentTrack: modTrack3,
          playMode: 'sequence',
          playbackSource: source,
          allLibraryTracks,
        })
      ).toBeNull();

      // repeat_all wraps inside Mod playlist only
      expect(
        planNextTrack({
          queueItems: modQueue,
          currentQueueItemId: modQueue[2].queueItemId,
          currentTrack: modTrack3,
          playMode: 'repeat_all',
          playbackSource: source,
          allLibraryTracks,
        })?.track.trackId
      ).toBe(modTrack1.trackId);

      // shuffle picks strictly from Mod playlist only
      const allowedIds = new Set([modTrack1.trackId, modTrack3.trackId]);
      for (let seed = 1; seed <= 25; seed++) {
        const next = planNextTrack({
          queueItems: modQueue,
          currentQueueItemId: modQueue[1].queueItemId,
          currentTrack: modTrack2,
          playMode: 'shuffle',
          playbackSource: source,
          allLibraryTracks,
          rng: seededRng(seed),
        });
        expect(next?.kind).toBe('slot');
        expect(allowedIds.has(next!.track.trackId)).toBe(true);
      }

      // repeat_one returns null (loops current)
      expect(
        planNextTrack({
          queueItems: modQueue,
          currentQueueItemId: modQueue[1].queueItemId,
          currentTrack: modTrack2,
          playMode: 'repeat_one',
          playbackSource: source,
          allLibraryTracks,
        })
      ).toBeNull();
    });

    it('transitions from an unsaved searched Mod track into that Mod saved playlist without leaking or looping back to ephemeral', () => {
      const modQueue = makeQueue([ephemeralSearched, modTrack1, modTrack2, modTrack3], 'modq');
      const source = {
        kind: 'mod_source' as const,
        modId: 'musicdl',
        ephemeralLeadingSlotId: modQueue[0].queueItemId,
      };

      // After ephemeral finishes in sequence -> enters saved[0] (modTrack1)
      const afterEphSeq = planNextTrack({
        queueItems: modQueue,
        currentQueueItemId: modQueue[0].queueItemId,
        currentTrack: ephemeralSearched,
        playMode: 'sequence',
        playbackSource: source,
        allLibraryTracks,
      });
      expect(afterEphSeq?.track.trackId).toBe(modTrack1.trackId);

      // In repeat_all, reaching saved tail (modTrack3) wraps to modTrack1 — NOT back to ephemeral!
      const afterSavedTail = planNextTrack({
        queueItems: modQueue,
        currentQueueItemId: modQueue[3].queueItemId,
        currentTrack: modTrack3,
        playMode: 'repeat_all',
        playbackSource: source,
        allLibraryTracks,
      });
      expect(afterSavedTail?.track.trackId).toBe(modTrack1.trackId);

      // In shuffle from ephemeral, picks strictly among saved Mod tracks [modTrack1..3]
      const savedSet = new Set([modTrack1.trackId, modTrack2.trackId, modTrack3.trackId]);
      for (let seed = 1; seed <= 20; seed++) {
        const next = planNextTrack({
          queueItems: modQueue,
          currentQueueItemId: modQueue[0].queueItemId,
          currentTrack: ephemeralSearched,
          playMode: 'shuffle',
          playbackSource: source,
          allLibraryTracks,
          rng: seededRng(seed),
        });
        expect(next).not.toBeNull();
        expect(savedSet.has(next!.track.trackId)).toBe(true);
      }
    });

    it('never leaks into 「全部歌曲」 when the Mod playlist has 0 saved tracks', () => {
      const soloQueue = makeQueue([ephemeralSearched], 'modq');
      const source = { kind: 'mod_source' as const, modId: 'musicdl', ephemeralLeadingSlotId: null };

      expect(
        planNextTrack({
          queueItems: soloQueue,
          currentQueueItemId: soloQueue[0].queueItemId,
          currentTrack: ephemeralSearched,
          playMode: 'sequence',
          playbackSource: source,
          allLibraryTracks,
        })
      ).toBeNull();

      expect(
        planNextTrack({
          queueItems: soloQueue,
          currentQueueItemId: soloQueue[0].queueItemId,
          currentTrack: ephemeralSearched,
          playMode: 'shuffle',
          playbackSource: source,
          allLibraryTracks,
        })
      ).toBeNull();

      expect(
        planNextTrack({
          queueItems: soloQueue,
          currentQueueItemId: soloQueue[0].queueItemId,
          currentTrack: ephemeralSearched,
          playMode: 'repeat_all',
          playbackSource: source,
          allLibraryTracks,
        })?.track.trackId
      ).toBe(ephemeralSearched.trackId);
    });
  });

  describe('Rule 4: Mod tracks inside 「全部歌曲」 act as 100% first-class peers with native tracks', () => {
    it('steps seamlessly across local -> online -> mod -> online -> mod in unified queue', () => {
      const queue = makeQueue(allLibraryTracks);
      expect(resolveCurrentQueueIndex(queue, queue[2].queueItemId, tModA1)).toBe(2);

      // native (index 1) -> mod (index 2)
      const nToMod = planNextTrack({
        queueItems: queue,
        currentQueueItemId: queue[1].queueItemId,
        currentTrack: tNetease2,
        playMode: 'sequence',
        playbackSource: { kind: 'unified' },
        allLibraryTracks,
      });
      expect(nToMod?.track.trackId).toBe(tModA1.trackId);

      // mod (index 2) -> native (index 3)
      const modToN = planNextTrack({
        queueItems: queue,
        currentQueueItemId: queue[2].queueItemId,
        currentTrack: tModA1,
        playMode: 'sequence',
        playbackSource: { kind: 'unified' },
        allLibraryTracks,
      });
      expect(modToN?.track.trackId).toBe(tQq4.trackId);

      // Explicit "下一首播放" Mod slot overrides shuffle!
      const playNextIds = { [tModA1.trackId]: queue[2].queueItemId };
      const override = resolvePlayNextOverride(queue, queue[1].queueItemId, tNetease2, playNextIds);
      expect(override?.track.trackId).toBe(tModA1.trackId);

      const plannedUnderShuffle = planNextTrack({
        queueItems: queue,
        currentQueueItemId: queue[1].queueItemId,
        currentTrack: tNetease2,
        playMode: 'shuffle',
        playbackSource: { kind: 'unified' },
        allLibraryTracks,
        playNextQueueIds: playNextIds,
        rng: () => 0.99,
      });
      expect(plannedUnderShuffle?.track.trackId).toBe(tModA1.trackId);
    });
  });

  describe('Rule 6 (Image 2 Bug Fix): Bottom-left 「接下来播放」 matches actual next song 100%', () => {
    it('guarantees StageControlDock display, onTrackEnded, and stepTrack(1) agree 100% under shuffle', () => {
      const queue = makeQueue(allLibraryTracks);
      const cur = queue[0];

      for (let seed = 1; seed <= 25; seed++) {
        // 1. What StageControlDock displays as 「接下来播放」
        const displayed: PlannedNextTarget | null = planNextTrack({
          queueItems: queue,
          currentQueueItemId: cur.queueItemId,
          currentTrack: cur.track!,
          playMode: 'shuffle',
          playbackSource: { kind: 'unified' },
          allLibraryTracks,
          rng: seededRng(seed),
        });
        expect(displayed).not.toBeNull();
        expect(displayed!.kind).toBe('slot');
        expect(displayed!.track.trackId).not.toBe(cur.trackId);

        // 2. What onTrackEnded resolves (even with a different RNG!)
        const onEndedTarget = planNextTrack({
          queueItems: queue,
          currentQueueItemId: cur.queueItemId,
          currentTrack: cur.track!,
          playMode: 'shuffle',
          playbackSource: { kind: 'unified' },
          allLibraryTracks,
          previousPlanned: displayed,
          rng: seededRng(seed + 999),
        });

        // 3. What clicking Next / clicking 「接下来播放」 resolves
        const manualNextTarget = planManualStepTrack({
          delta: 1,
          queueItems: queue,
          currentQueueItemId: cur.queueItemId,
          currentTrack: cur.track!,
          playMode: 'shuffle',
          playbackSource: { kind: 'unified' },
          allLibraryTracks,
          previousPlanned: displayed,
          rng: seededRng(seed + 777),
        });

        expect(onEndedTarget?.track.trackId).toBe(displayed!.track.trackId);
        expect(manualNextTarget?.track.trackId).toBe(displayed!.track.trackId);
        if (displayed!.kind === 'slot' && onEndedTarget?.kind === 'slot' && manualNextTarget?.kind === 'slot') {
          expect(onEndedTarget.queueItemId).toBe(displayed!.queueItemId);
          expect(manualNextTarget.queueItemId).toBe(displayed!.queueItemId);
        }
      }
    });

    it('re-plans automatically when the previously planned slot is removed or reordered in sequence', () => {
      const queue = makeQueue(allLibraryTracks);
      const plannedSeq = planNextTrack({
        queueItems: queue,
        currentQueueItemId: queue[0].queueItemId,
        currentTrack: queue[0].track!,
        playMode: 'sequence',
        playbackSource: { kind: 'unified' },
        allLibraryTracks,
      });
      expect(plannedSeq?.track.trackId).toBe(tNetease2.trackId);

      // Reorder: move index 3 (tQq4) right after index 0
      const reordered = [queue[0], queue[3], queue[1], queue[2], queue[4]];
      const afterReorder = planNextTrack({
        queueItems: reordered,
        currentQueueItemId: reordered[0].queueItemId,
        currentTrack: reordered[0].track!,
        playMode: 'sequence',
        playbackSource: { kind: 'unified' },
        allLibraryTracks,
        previousPlanned: plannedSeq,
      });
      expect(afterReorder?.track.trackId).toBe(tQq4.trackId);
    });

    it('honors playHistoryStack when clicking Previous (delta = -1) during shuffle', () => {
      const queue = makeQueue(allLibraryTracks);
      const prev = planManualStepTrack({
        delta: -1,
        queueItems: queue,
        currentQueueItemId: queue[3].queueItemId,
        currentTrack: queue[3].track!,
        playMode: 'shuffle',
        playbackSource: { kind: 'unified' },
        allLibraryTracks,
        playHistoryStack: [queue[0].queueItemId, queue[2].queueItemId],
      });
      expect(prev?.kind).toBe('slot');
      expect(prev?.track.trackId).toBe(tModA1.trackId);
    });
  });

  describe('Rule 5 & Full UI/Store Wiring Audit', () => {
    it('enforces 6000ms auto-skip delay constant and anti-infinite-loop cap', () => {
      expect(AUTO_SKIP_UNPLAYABLE_DELAY_MS).toBe(6000);
      expect(MAX_CONSECUTIVE_AUTO_SKIPS).toBeGreaterThanOrEqual(10);
      expect(MAX_CONSECUTIVE_AUTO_SKIPS).toBeLessThanOrEqual(50);
    });

    it('verifies StageControlDock reads plannedNextTarget directly (never hardcodes curIdx + 1)', () => {
      const dockSrc = readRepoFile('apps/renderer/src/components/StageControlDock.tsx');
      expect(dockSrc).toContain('usePlayerStore((s) => s.plannedNextTarget)');
      expect(dockSrc).toContain('const nextTrack = plannedNextTarget?.track ?? null;');
      expect(dockSrc).not.toContain('queueItems[(curIdx + 1) % queueItems.length]');
    });

    it('verifies HeaderQuickSearch, LibraryPage, StageSongDirectory, ModSourceSearchPanel, App, and Store wiring', () => {
      const headerSrc = readRepoFile('apps/renderer/src/components/HeaderQuickSearch.tsx');
      expect(headerSrc).toContain("playbackSource: { kind: 'header_quick_search' }");

      const libSrc = readRepoFile('apps/renderer/src/pages/LibraryPage.tsx');
      expect(libSrc).toContain('buildLibraryPlayOrder(');
      expect(libSrc).toContain("playbackSource: { kind: 'mod_source', modId }");

      const dirSrc = readRepoFile('apps/renderer/src/components/StageSongDirectory.tsx');
      expect(dirSrc).toContain("mode === 'library'");
      expect(dirSrc).toContain('mergedLibrary.map((entry) => entry.primary.trackId)');

      const modPanelSrc = readRepoFile('apps/renderer/src/mods/ModSourceSearchPanel.tsx');
      expect(modPanelSrc).not.toContain('已从曲库匹配并播放');

      const appSrc = readRepoFile('apps/renderer/src/App.tsx');
      expect(appSrc).toContain('UnplayableAutoSkipPill');
      expect(appSrc).toContain('data-testid="auto-skip-countdown-pill"');
      expect(appSrc).toContain('data-testid="auto-skip-now-btn"');
      expect(appSrc).toContain('data-testid="auto-skip-cancel-btn"');

      const storeSrc = readRepoFile('apps/renderer/src/stores/usePlayerStore.ts');
      expect(storeSrc).toContain('AUTO_SKIP_UNPLAYABLE_DELAY_MS');
      expect(storeSrc).toContain('scheduleUnplayableAutoSkip(');
      expect(storeSrc).toContain('cancelPendingAutoSkip(');
      expect(storeSrc).toContain('recomputePlannedNext(');
      expect(storeSrc).toContain('suppressedBackendQueueEpoch');
      expect(storeSrc).toContain('sameNativeSet');
      expect(storeSrc).toContain("if (cur.playbackSource.kind === 'mod_source')");
      expect(storeSrc).toContain('buildModScopedQueueItems(');
      expect(storeSrc).toContain('void handleNaturalTrackEnded();');
    });

    it('verifies LibraryPage stays on Library on play click, preserves scroll positions across views, and isolates playlist virtualizer', () => {
      const libSrc = readRepoFile('apps/renderer/src/pages/LibraryPage.tsx');
      // 1. Clicking any song in Library MUST NOT auto-jump to 3D Stage (goToStage = false)
      expect(libSrc).not.toMatch(/playTrackFromList\([^)]*,\s*'(?:manual|playlist)'\s*,\s*true/);
      // 2. Keyed per-view virtualizer with callback state ref fixes blank right-pane playlist bug & stale scrollOffset
      expect(libSrc).toContain('LibraryVirtualTrackViewport');
      expect(libSrc).toContain('key={activeTrackListScrollKey}');
      expect(libSrc).toContain('const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);');
      expect(libSrc).toContain('data-testid="playlist-tracks-pane"');
      // 3. Persistent scroll offsets + view state across page/tab/mode switches
      expect(libSrc).toContain('libraryScrollOffsets');
      expect(libSrc).toContain('persistedLibraryView');
      expect(libSrc).toContain('persistedPlaylistTracksCache');

      const stageDirSrc = readRepoFile('apps/renderer/src/components/StageSongDirectory.tsx');
      expect(stageDirSrc).toContain('stageDirectoryScrollOffsets');

      const queueSrc = readRepoFile('apps/renderer/src/components/QueueDrawer.tsx');
      expect(queueSrc).toContain('persistedQueueDrawerScrollTop');
    });

    it('verifies VipTrialAlternativeModal never stalls autoplay: commits pointer, schedules post-search 5s no-match auto-skip, renders modal countdown, and auto-closes modal on skip', () => {
      const storeSrc = readRepoFile('apps/renderer/src/stores/usePlayerStore.ts');
      // Natural track-ended autoplay & manual stepTrack propagate isAutoAdvance: true
      expect(storeSrc).toContain('await executePlannedTarget(target, { isAutoAdvance: true });');
      expect(storeSrc).toContain('isAutoAdvance: true,');
      // playQueueItem commits queue pointer under autoplay/step/idle, and post-search no-match schedules idle auto-skip
      expect(storeSrc).toContain('const shouldCommitQueueSlot = Boolean(');
      expect(storeSrc).toContain('maybeScheduleNoMatchSkip(get());');
      expect(storeSrc).toContain('void executeSkipAfterPrompt(promptSnap, { isAutoSkip: true });');
      // Auto-skip timeout & Skip Now button automatically close vipTrialPrompt before stepping to next track
      expect(storeSrc).toContain('set({ pendingAutoSkip: null, vipTrialPrompt: null, resolvingTrack: null });');
      expect(storeSrc).toContain('set({ vipTrialPrompt: null, resolvingTrack: null });');

      const vipModalSrc = readRepoFile('apps/renderer/src/components/VipTrialAlternativeModal.tsx');
      expect(vipModalSrc).toContain('data-testid="vip-modal-autoskip-bar"');
      expect(vipModalSrc).toContain('data-testid="vip-modal-skip-now-btn"');
      expect(vipModalSrc).toContain('data-testid="vip-modal-cancel-skip-btn"');
      expect(vipModalSrc).toContain('pendingAutoSkip');

      const appSrc = readRepoFile('apps/renderer/src/App.tsx');
      expect(appSrc).toContain('{!wallpaperActive && !vipTrialPromptOpen && <UnplayableAutoSkipPill />}');
    });

    it('honors manually reordered up-next tracks in QueueDrawer even during Shuffle, supports multi-item contiguous pinning, and unpins when dragged away', () => {
      const queue = makeQueue(allLibraryTracks); // [tLocal1(0), tNetease2(1), tModA1(2), tQq4(3), tModB1(4)]

      // 1. User is playing queue[0] in Shuffle and drags queue[3] (tQq4) right after queue[0] (idx 1)
      const afterDrag1 = [queue[0], queue[3], queue[1], queue[2], queue[4]];
      const pin1 = computePinnedNextAfterReorder({
        nextItems: afterDrag1,
        movedQueueItemId: queue[3].queueItemId,
        currentQueueItemId: queue[0].queueItemId,
        currentTrack: queue[0].track!,
      });
      expect(pin1.pinnedMovedItem).toBe(true);
      expect(pin1.pinnedNextQueueIds).toEqual([queue[3].queueItemId]);

      // Shuffle MUST now play tQq4 next regardless of RNG!
      for (let seed = 1; seed <= 10; seed++) {
        const nextUnderShuffle = planNextTrack({
          queueItems: afterDrag1,
          currentQueueItemId: queue[0].queueItemId,
          currentTrack: queue[0].track!,
          playMode: 'shuffle',
          playbackSource: { kind: 'unified' },
          allLibraryTracks,
          pinnedNextQueueIds: pin1.pinnedNextQueueIds,
          rng: seededRng(seed),
        });
        expect(nextUnderShuffle?.kind).toBe('slot');
        expect(nextUnderShuffle?.track.trackId).toBe(tQq4.trackId);
      }

      // 2. User drags queue[4] (tModB1) right behind tQq4 (idx 2) -> contiguous block [tQq4, tModB1] BOTH pinned!
      const afterDrag2 = [queue[0], queue[3], queue[4], queue[1], queue[2]];
      const pin2 = computePinnedNextAfterReorder({
        nextItems: afterDrag2,
        movedQueueItemId: queue[4].queueItemId,
        currentQueueItemId: queue[0].queueItemId,
        currentTrack: queue[0].track!,
        existingPinnedIds: pin1.pinnedNextQueueIds,
      });
      expect(pin2.pinnedMovedItem).toBe(true);
      expect(pin2.pinnedNextQueueIds).toEqual([queue[3].queueItemId, queue[4].queueItemId]);

      // After tQq4 starts playing (consuming its pin), tModB1 MUST play next even in Shuffle!
      const remainingPins = pin2.pinnedNextQueueIds.filter((id) => id !== queue[3].queueItemId);
      const afterQ3Finishes = planNextTrack({
        queueItems: afterDrag2,
        currentQueueItemId: queue[3].queueItemId,
        currentTrack: queue[3].track!,
        playMode: 'shuffle',
        playbackSource: { kind: 'unified' },
        allLibraryTracks,
        pinnedNextQueueIds: remainingPins,
        rng: seededRng(42),
      });
      expect(afterQ3Finishes?.track.trackId).toBe(tModB1.trackId);

      // 3. Dragging an unpinned song (queue[2]) right ABOVE an explicit Play-Next song (queue[1]) preserves BOTH
      const reorderedAbovePlayNext = [queue[0], queue[2], queue[1], queue[3], queue[4]];
      const pinAbove = computePinnedNextAfterReorder({
        nextItems: reorderedAbovePlayNext,
        movedQueueItemId: queue[2].queueItemId,
        currentQueueItemId: queue[0].queueItemId,
        currentTrack: queue[0].track!,
        playNextQueueIds: { [queue[1].trackId]: queue[1].queueItemId },
      });
      expect(pinAbove.pinnedMovedItem).toBe(true);
      const firstNext = planNextTrack({
        queueItems: reorderedAbovePlayNext,
        currentQueueItemId: queue[0].queueItemId,
        currentTrack: queue[0].track!,
        playMode: 'shuffle',
        playbackSource: { kind: 'unified' },
        allLibraryTracks,
        playNextQueueIds: { [queue[1].trackId]: queue[1].queueItemId },
        pinnedNextQueueIds: pinAbove.pinnedNextQueueIds,
        rng: seededRng(7),
      });
      expect(firstNext?.track.trackId).toBe(tModA1.trackId);

      // 4. Dragging a previously pinned song past unpinned items unpins it cleanly
      const draggedAway = [queue[0], queue[1], queue[2], queue[4], queue[3]];
      const unpinned = computePinnedNextAfterReorder({
        nextItems: draggedAway,
        movedQueueItemId: queue[3].queueItemId,
        currentQueueItemId: queue[0].queueItemId,
        currentTrack: queue[0].track!,
        existingPinnedIds: [queue[3].queueItemId],
      });
      expect(unpinned.pinnedMovedItem).toBe(false);
      expect(unpinned.pinnedNextQueueIds).toEqual([]);

      // 5. Dragging a track from BEFORE current (idx 0) to right AFTER current (idx 2 -> becomes idx 2 after splice)
      const movedFromBefore = [queue[1], queue[2], queue[0], queue[3], queue[4]];
      const pinFromBefore = computePinnedNextAfterReorder({
        nextItems: movedFromBefore,
        movedQueueItemId: queue[0].queueItemId,
        currentQueueItemId: queue[2].queueItemId,
        currentTrack: queue[2].track!,
      });
      expect(pinFromBefore.pinnedMovedItem).toBe(true);
      expect(pinFromBefore.pinnedNextQueueIds).toEqual([queue[0].queueItemId]);

      // 6. Repeat-One still loops current on natural end, while manual Next honors pinned item
      expect(
        planNextTrack({
          queueItems: afterDrag1,
          currentQueueItemId: queue[0].queueItemId,
          currentTrack: queue[0].track!,
          playMode: 'repeat_one',
          playbackSource: { kind: 'unified' },
          allLibraryTracks,
          pinnedNextQueueIds: pin1.pinnedNextQueueIds,
        })
      ).toBeNull();
      expect(
        planManualStepTrack({
          delta: 1,
          queueItems: afterDrag1,
          currentQueueItemId: queue[0].queueItemId,
          currentTrack: queue[0].track!,
          playMode: 'repeat_one',
          playbackSource: { kind: 'unified' },
          allLibraryTracks,
          pinnedNextQueueIds: pin1.pinnedNextQueueIds,
        })?.track.trackId
      ).toBe(tQq4.trackId);
    });

    it('verifies queue ordering race guards, header_quick_search exit, QueueDrawer Shuffle UI, and web-bridge filtered reorder', () => {
      const storeSrc = readRepoFile('apps/renderer/src/stores/usePlayerStore.ts');
      // handleNaturalTrackEnded validates plannedNextTarget instead of blindly reusing stale targets
      expect(storeSrc).not.toContain('st.plannedNextTarget ??');
      expect(storeSrc).toContain('previousPlanned: st.plannedNextTarget,');
      // Out-of-order queueSetCurrent broadcast protection
      expect(storeSrc).toContain('function persistBackendCurrentQueueItem(');
      expect(storeSrc).toContain('pendingBackendCurrentQid');
      // Queue drawer interactions exit header_quick_search cleanly
      expect(storeSrc).toContain('options?.fromQueueDrawer &&');
      expect(storeSrc).toContain('computePinnedNextAfterReorder({');

      const queueDrawerSrc = readRepoFile('apps/renderer/src/components/QueueDrawer.tsx');
      expect(queueDrawerSrc).toContain('data-testid="queue-play-mode-btn"');
      expect(queueDrawerSrc).toContain('data-testid="queue-shuffle-banner"');
      expect(queueDrawerSrc).toContain('data-testid="queue-switch-sequential-btn"');
      expect(queueDrawerSrc).toContain('data-testid="queue-next-badge"');
      expect(queueDrawerSrc).toContain('fromQueueDrawer: true');
      expect(queueDrawerSrc).not.toContain('onDoubleClick=');

      const playerBarSrc = readRepoFile('apps/renderer/src/components/PlayerBar.tsx');
      expect(playerBarSrc).toContain('<ListOrdered');

      const webDbSrc = readRepoFile('packages/web-bridge/src/db.ts');
      expect(webDbSrc).toContain('const list = [...this.getQueueSnapshotSync().items];');
      expect(webDbSrc).toContain("db.transaction(['queue_items', 'kv_settings'], 'readwrite')");
      expect(webDbSrc).toContain('private queuePersistChain:');

      const homeSrc = readRepoFile('apps/renderer/src/pages/HomePage.tsx');
      expect(homeSrc).toContain('mergeTracksBySong(activeTab === \'favorites\' ? favoriteTracks : tracks)');
      expect(homeSrc).toContain('buildHomePlayOrder(t)');

      const dirSrc = readRepoFile('apps/renderer/src/components/StageSongDirectory.tsx');
      expect(dirSrc).toContain('data-testid="stage-dir-play-mode-btn"');

      expect(storeSrc).toContain('function clearPendingBackendCurrentQueueItem(');
      expect(storeSrc).toContain('if (snap.queueEpoch < latest.queueEpoch)');
      expect(storeSrc).toMatch(/(?:let )?reorderQueueInFlight\s*[:=]\s*false/);
      expect(storeSrc).toContain('pruneMovedPlayNextIfAboveCurrent(');
      expect(storeSrc).toContain("latestPlanned?.kind !== 'slot'");

      expect(queueDrawerSrc).toContain('contiguousPinnedIdSet');

      const sceneSrc = readRepoFile('apps/renderer/src/components/ScenePanel.tsx');
      expect(sceneSrc).toContain("activeEl.type !== 'password'");
      expect(sceneSrc).toContain('skipNextBlurCommitRef');
      expect(dirSrc).toContain('if (dragCtxRef.current?.timer) clearTimeout(dragCtxRef.current.timer);');
    });

    it('verifies WebDatabase.reorderQueue aligns indices after soft-deleting a queued track and serializes concurrent queue ops', async () => {
      const db = new WebDatabase('m35-queue-reorder-audit');
      await db.init();
      const tA = makeTrack('local:a', 'Track A', 'Artist A');
      const tB = makeTrack('local:b', 'Track B', 'Artist B');
      const tC = makeTrack('local:c', 'Track C', 'Artist C');
      const tD = makeTrack('local:d', 'Track D', 'Artist D');
      for (const t of [tA, tB, tC, tD]) {
        await db.upsertTrack(t);
      }

      const initial = await db.setQueueTracks([tA.trackId, tB.trackId, tC.trackId, tD.trackId], tA.trackId, 'manual');
      expect(initial.items.map((i) => i.trackId)).toEqual([tA.trackId, tB.trackId, tC.trackId, tD.trackId]);

      // Soft-delete tB while it is still present in raw queueCache; visible queue is now [tA(0), tC(1), tD(2)]
      await db.softDeleteTrack(tB.trackId);
      const visibleBefore = db.getQueueSnapshotSync();
      expect(visibleBefore.items.map((i) => i.trackId)).toEqual([tA.trackId, tC.trackId, tD.trackId]);

      // Drag visible index 2 (tD) to visible index 1 (right after tA) -> MUST move tD, NOT off-by-1 tC!
      const reordered = await db.reorderQueue(2, 1);
      expect(reordered.items.map((i) => i.trackId)).toEqual([tA.trackId, tD.trackId, tC.trackId]);

      // Rapid concurrent setCurrent + reorder MUST leave monotonic epoch and consistent order
      const [curSnap, nextSnap] = await Promise.all([
        db.setCurrentQueueItem(reordered.items[1].queueItemId),
        db.reorderQueue(2, 0),
      ]);
      expect(curSnap.currentQueueItemId).toBe(reordered.items[1].queueItemId);
      expect(nextSnap.items.map((i) => i.trackId)).toEqual([tC.trackId, tA.trackId, tD.trackId]);
      expect(nextSnap.queueEpoch).toBeGreaterThan(reordered.queueEpoch);
    });
  });
});
