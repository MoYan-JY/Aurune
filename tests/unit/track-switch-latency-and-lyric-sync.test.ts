// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ParsedLyrics } from '@meloharbor/shared';
import { PlaybackClock } from '../../apps/renderer/src/audio/playbackClock';
import { alignLyricsWithAudioUrl } from '../../apps/renderer/src/lyrics/vocalOnsetAligner';
import { resolveLyricTimeline } from '../../apps/renderer/src/stage/modes/stageModeUtils';

const REPO_ROOT = resolve(__dirname, '../..');
const readRepoFile = (rel: string) => readFileSync(resolve(REPO_ROOT, rel), 'utf8');

describe('Track-Switch Zero-Stall & Lyric Sync Integrity', () => {
  it('PlaybackClock hard-snaps immediately from outgoing song timestamp to 0 on track switch without leaking stale position', () => {
    const clock = new PlaybackClock();
    const observed: number[] = [];
    const unsub = clock.subscribe((snap) => observed.push(snap.positionSec));

    // Simulate Song A actively playing at 185.4s of 240s
    clock.update(185.4, 240, true, true);
    expect(clock.getTimeSec()).toBeGreaterThanOrEqual(185.4);
    expect(clock.isPlaying()).toBe(true);

    // Track switch commit (`beginTrackSwitch`): hard-snap to Song B @ 0s paused while deck starts
    clock.update(0, 210, false, true);
    expect(clock.getTimeSec()).toBe(0);
    expect(clock.getDurationSec()).toBe(210);
    expect(clock.isPlaying()).toBe(false);
    expect(observed[observed.length - 1]).toBe(0);

    // Song B audio starts at 0.02s
    clock.update(0.02, 210, true, true);
    expect(clock.getTimeSec()).toBeGreaterThanOrEqual(0.02);
    expect(clock.getTimeSec()).toBeLessThan(1.0);
    expect(clock.isPlaying()).toBe(true);

    unsub();
  });

  it('resolveLyricTimeline tracks Song B cleanly from intro (-1) to line 0 after clock snap without jumping to Song A timestamp', () => {
    const clock = new PlaybackClock();
    const songBLyrics: ParsedLyrics = {
      format: 'lrc',
      offsetMs: 0,
      hasWordTiming: false,
      lines: [
        { startMs: 5000, endMs: 9000, text: '第一句歌词' },
        { startMs: 9000, endMs: 14000, text: '第二句歌词' },
        { startMs: 180000, endMs: 188000, text: '结尾副歌' },
      ],
    };

    // Outgoing Song A was at 185s, then beginTrackSwitch snaps clock to 0s
    clock.update(185.4, 240, true, true);
    clock.update(0, 210, false, true);

    const atIntro = resolveLyricTimeline({
      lyrics: songBLyrics,
      clock,
      globalOffsetMs: 0,
      trackOffsetMs: 0,
      simElapsedSec: 185.4,
      surface: 'main_stage',
    });
    expect(atIntro.activeIdx).toBe(-1);
    expect(atIntro.effectiveMs).toBe(0);

    // Advance Song B to 5.4s -> strictly line 0
    clock.update(5.4, 210, true, true);
    const atLine0 = resolveLyricTimeline({
      lyrics: songBLyrics,
      clock,
      globalOffsetMs: 0,
      trackOffsetMs: 0,
      simElapsedSec: 190.8,
      surface: 'main_stage',
    });
    expect(atLine0.activeIdx).toBe(0);
    expect(atLine0.lines[0].text).toBe('第一句歌词');
  });

  it('alignLyricsWithAudioUrl immediately honors AbortSignal and never fetches/decodes after track switch cancels it', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const lyrics: ParsedLyrics = {
      format: 'lrc',
      offsetMs: 0,
      hasWordTiming: false,
      lines: [
        { startMs: 1000, endMs: 4000, text: '测试第一句' },
        { startMs: 4500, endMs: 8000, text: '测试第二句' },
      ],
    };

    const ctrl = new AbortController();
    ctrl.abort();

    const result = await alignLyricsWithAudioUrl(
      'https://example.invalid/audio.flac',
      lyrics,
      'track-abort-test',
      ctrl.signal
    );
    expect(result).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('usePlayerStore decouples lyrics/cover/beat-analysis from audio start, enforces monotonic playbackEpoch, and guards all async lyric writes', () => {
    const storeSrc = readRepoFile('apps/renderer/src/stores/usePlayerStore.ts');

    // 1. Atomic commit synchronously cancels vocal align, calls beginTrackSwitch, and clears outgoing lyrics
    const playItemStart = storeSrc.indexOf('playQueueItem: async (queueItemId');
    const playItemEnd = storeSrc.indexOf('togglePlay: async () =>');
    expect(playItemStart).toBeGreaterThan(0);
    expect(playItemEnd).toBeGreaterThan(playItemStart);
    const playItemBody = storeSrc.slice(playItemStart, playItemEnd);

    expect(playItemBody).toContain('cancelPendingVocalAlignment();');
    expect(playItemBody).toContain('const myEpoch = audioEngine.beginTrackSwitch(');
    expect(playItemBody).toContain('lyrics: null,');
    expect(playItemBody).toContain('trackLyricOffsetMs: 0,');
    expect(playItemBody).toContain('activeLyricIndex: -1,');
    expect(playItemBody).toContain('expectedEpoch: myEpoch,');

    // 2. NEVER blocks audio playback with a 1500ms analysisRequestTrack race before loadAndPlay
    const loadPlayIdx = playItemBody.indexOf('const engineEpoch = await audioEngine.loadAndPlay(');
    const preLoadSlice = playItemBody.slice(0, loadPlayIdx);
    expect(preLoadSlice).not.toContain('setTimeout(() => resolve(null), 1500)');
    expect(preLoadSlice).not.toContain('await Promise.all([\n      resolvePlayableUrl');
    expect(preLoadSlice).not.toContain('await window.meloharbor.queueSetCurrent');

    // 3. NEVER rewinds store.playbackEpoch to an older engineEpoch
    expect(playItemBody).not.toContain('set({ playbackEpoch: engineEpoch })');
    expect(playItemBody).toContain('if (get().playbackEpoch !== myEpoch || engineEpoch !== myEpoch) return false;');

    // 4. Deferred abortable vocal alignment with dual epoch + trackId check
    expect(playItemBody).toContain('activeVocalAlignAbort = abortCtrl;');
    expect(playItemBody).toContain('alignLyricsWithAudioUrl(targetUrl, lyricsSnapshot, targetTrackId, abortCtrl.signal)');
    expect(playItemBody).toContain('latest.playbackEpoch !== myEpoch || latest.currentTrack?.trackId !== targetTrackId');

    // 5. Gapless handoff clears old lyrics immediately and guards post-await writes with handoffEpoch
    const gaplessStart = storeSrc.indexOf('onGaplessAdvanced: async (nextTrack, handoffEpoch)');
    const gaplessEnd = storeSrc.indexOf('onError: (msg, epoch)');
    expect(gaplessStart).toBeGreaterThan(0);
    expect(gaplessEnd).toBeGreaterThan(gaplessStart);
    const gaplessBody = storeSrc.slice(gaplessStart, gaplessEnd);
    expect(gaplessBody).toContain('cancelPendingVocalAlignment();');
    expect(gaplessBody).toContain('playbackEpoch: handoffEpoch,');
    expect(gaplessBody).toContain('lyrics: null,');
    expect(gaplessBody).toContain('if (get().playbackEpoch !== handoffEpoch) return;');

    // 6. playTrackFromList & stepTrack guard rapid clicks for both local and online tracks
    const listStart = storeSrc.indexOf('playTrackFromList: async (');
    const listEnd = storeSrc.indexOf('enqueuePlayNext: async (');
    const listBody = storeSrc.slice(listStart, listEnd);
    expect(listBody).toContain('const myRequestId = ++pendingPlayRequestSeq;');
    expect(listBody).toContain('if (pendingPlayRequestSeq !== myRequestId) return;');
    expect(storeSrc).toContain('pendingStepQueueItemId');

    // 7. translateCurrentTrackLyrics guards both epoch & trackId
    const transStart = storeSrc.indexOf('translateCurrentTrackLyrics: async (');
    const transEnd = storeSrc.indexOf('toggleLyricTranslation: async (');
    const transBody = storeSrc.slice(transStart, transEnd);
    expect(transBody).toContain('get().playbackEpoch !== targetEpoch');
    expect(transBody).toContain('get().currentTrack?.trackId !== targetTrackId');

    // 8. playExternalModStream also uses beginTrackSwitch + expectedEpoch and never rewinds epoch
    const modStart = storeSrc.indexOf('playExternalModStream: async (');
    const modEnd = storeSrc.indexOf('importExternalModTracks: async (');
    const modBody = storeSrc.slice(modStart, modEnd);
    expect(modBody).toContain('cancelPendingVocalAlignment();');
    expect(modBody).toContain('const myEpoch = audioEngine.beginTrackSwitch(');
    expect(modBody).toContain('expectedEpoch: myEpoch,');
    expect(modBody).not.toContain('set({ playbackEpoch: engineEpoch })');

    // 9. Crossfade failed-URL branch immediately stops outgoing deck instead of leaving old audio playing
    expect(playItemBody).toContain('if (!resolved.url) {\n      audioEngine.pause(true);');
  });

  it('AudioCraftEngine prevents outgoing-deck clock leaks, reuses preloaded standby Deck B, and guards superseded aborts & crossfade timers', () => {
    const engineSrc = readRepoFile('apps/renderer/src/audio/AudioCraftEngine.ts');

    // 1. beginTrackSwitch bumps epoch, resets crossfadeInProgress when cutting, and snaps playbackClock
    expect(engineSrc).toContain('public beginTrackSwitch(');
    expect(engineSrc).toContain('this.crossfadeInProgress = false;');
    expect(engineSrc).toContain('playbackClock.update(safeStart, safeDur, false, true);');

    // 2. startClockLoop NEVER leaks stale deck timestamp when deck.epoch !== this.playbackEpoch
    expect(engineSrc).toContain('if (deck.epoch !== this.playbackEpoch) return;');

    // 3. Instant 0ms Standby Deck B promotion on manual track switch
    expect(engineSrc).toContain('const canReuseStandby = Boolean(');
    expect(engineSrc).toContain('activatePreloadedStandby(deck);');

    // 4. Superseded AbortError in loadAndPlay catch NEVER mutes new deck or flips UI paused
    const catchMatches = engineSrc.match(/if \(epoch !== this\.playbackEpoch\) return epoch;/g) ?? [];
    expect(catchMatches.length).toBeGreaterThanOrEqual(4);

    // 5. Gapless/Crossfade cleanup timeouts strictly verify oldDeck.epoch === oldEpochSnapshot
    const oldEpochGuards = engineSrc.match(/if \(oldDeck\.epoch === oldEpochSnapshot\)/g) ?? [];
    expect(oldEpochGuards.length).toBeGreaterThanOrEqual(4);
  });

  it('LyricStage, cinemaStageShared, and all stateful Cinema/3D stage modes reset cached lyric transitions on trackId change', () => {
    const lyricStage = readRepoFile('apps/renderer/src/lyrics/LyricStage.tsx');
    expect(lyricStage).toContain('domLyricsScrollRef.current.scrollTop = 0;');
    expect(lyricStage).toContain('latest.playbackEpoch !== targetEpoch || latest.currentTrack?.trackId !== targetTrackId');

    const shared = readRepoFile('apps/renderer/src/stage/modes/cinema/cinemaStageShared.ts');
    expect(shared).toContain("typeof track.trackId === 'string'");
    expect(shared).toContain('${st.lyrics?.lines.length ?? 0}|${st.activeLyricIndex}');

    const statefulCinemaModes = [
      'MistWindowInkMode.tsx',
      'OrigamiPrismTheatreMode.tsx',
      'PoeticObliqueDuetMode.tsx',
      'PointcloudTunnelMode.tsx',
      'InkLotusPondMode.tsx',
      'FrostAuroraPaneMode.tsx',
      'OscilloscopeBloomLabMode.tsx',
      'CinemaFilmStripMode.tsx',
      'CyberTerminalMatrixMode.tsx',
      'HanabiPopPvMode.tsx',
      'KowloonDioramaMode.tsx',
      'TyndallCarvingMode.tsx',
    ];
    for (const file of statefulCinemaModes) {
      const src = readRepoFile(`apps/renderer/src/stage/modes/cinema/${file}`);
      expect(src, `${file} must track lastTrackId`).toContain('let lastTrackId =');
      expect(src, `${file} must reset on trackId change`).toContain('lyricState.trackId !== lastTrackId');
    }

    // Paused repaint signatures in 3D/Layered renderers include lyrics line count so async lyrics paint immediately
    for (const rel of [
      'apps/renderer/src/stage/SpatialParticleUniverse.tsx',
      'apps/renderer/src/stage/lyrics-layers/optical/FerrofluidPulseLayer.tsx',
      'apps/renderer/src/stage/lyrics-layers/spatial3d/MobiusRibbonLayer.tsx',
      'apps/renderer/src/stage/lyrics-layers/ClockworkAstrolabeLayer.tsx',
    ]) {
      const src = readRepoFile(rel);
      expect(src, `${rel} paused signature must observe lyrics hydration`).toContain('lyrics?.lines.length ?? 0');
    }
  });
});
