// SPDX-License-Identifier: GPL-3.0-only

import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ParsedLyrics } from '@meloharbor/shared';
import { PlaybackClock } from '../../apps/renderer/src/audio/playbackClock';
import { alignLyricsWithAudioUrl } from '../../apps/renderer/src/lyrics/vocalOnsetAligner';
import { resolveLyricTimeline } from '../../apps/renderer/src/stage/modes/stageModeUtils';
import { readModularSource } from '../helpers/read-module-tree';

const REPO_ROOT = resolve(__dirname, '../..');
const readRepoFile = (rel: string) => readModularSource(REPO_ROOT, rel);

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
    expect(playItemBody).toMatch(/const myEpoch = (?:rt\.)?audioEngine\.beginTrackSwitch\(/);
    expect(playItemBody).toContain('lyrics: null,');
    expect(playItemBody).toContain('trackLyricOffsetMs: 0,');
    expect(playItemBody).toContain('activeLyricIndex: -1,');
    expect(playItemBody).toContain('expectedEpoch: myEpoch,');

    // 2. NEVER blocks audio playback with a 1500ms analysisRequestTrack race before loadAndPlay
    const loadPlayIdx = playItemBody.search(/const engineEpoch = await (?:rt\.)?audioEngine\.loadAndPlay\(/);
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
    expect(listBody).toMatch(/const myRequestId = \+\+(?:rt\.)?pendingPlayRequestSeq;/);
    expect(listBody).toMatch(/if \((?:rt\.)?pendingPlayRequestSeq !== myRequestId\) return;/);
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
    expect(modBody).toMatch(/const myEpoch = (?:rt\.)?audioEngine\.beginTrackSwitch\(/);
    expect(modBody).toContain('expectedEpoch: myEpoch,');
    expect(modBody).not.toContain('set({ playbackEpoch: engineEpoch })');

    // 9. Crossfade failed-URL branch immediately stops outgoing deck instead of leaving old audio playing
    expect(playItemBody).toMatch(/if \(!resolved\.url\) \{\r?\n\s*(?:rt\.)?audioEngine\.pause\(true\);/);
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

  it('AudioCraftEngine pause fade-out reaches exact 0.0 silence without Watchdog gain-snap stutter and uses +0.2s extended fade durations', async () => {
    const engineMod = await import('../../apps/renderer/src/audio/AudioCraftEngine');
    expect(engineMod.PLAY_FADE_IN_SEC).toBeCloseTo(0.48, 3);
    expect(engineMod.PAUSE_FADE_OUT_SEC).toBeCloseTo(0.46, 3);
    expect(engineMod.TRACK_START_FADE_IN_SEC).toBeCloseTo(0.34, 3);
    expect(engineMod.PAUSE_AUDIO_STOP_DELAY_MS).toBeGreaterThanOrEqual(Math.round(engineMod.PAUSE_FADE_OUT_SEC * 1000) + 25);

    const engineSrc = readRepoFile('apps/renderer/src/audio/AudioCraftEngine.ts');
    // 1. rAF tick MUST treat pausingFadeOut as not-playing so Watchdog never snaps gain back to 1.0 mid-fade-out
    expect(engineSrc).toContain('const isPlayingNow = !deck.audio.paused && !deck.audio.ended && !this.pausingFadeOut;');
    expect(engineSrc).toContain('wallNow - this.lastPlayStartWallMs > 1200');
    // 2. Fade-out ramps cleanly down to exact 0.0 digital silence before deck.audio.pause() executes
    expect(engineSrc).toContain('g.linearRampToValueAtTime(0.0, now + dur);');
    expect(engineSrc).toContain('this.playPauseFadeGain.gain.setValueAtTime(0.0, endNow);');
    // 3. PlaybackClock stays frozen during pausingFadeOut instead of creeping forward
    expect(engineSrc).toContain('if (!this.pausingFadeOut) {');
    // 4. Stale play() promise resolution cannot clobber a newer pause() sequence
    expect(engineSrc).toContain('if (this.playPauseFadeSeq !== mySeq) return false;');
  });

  it('Custom background never occludes any of the 47 stage mode components and repaints immediately even when paused', () => {
    const backdropSrc = readRepoFile('apps/renderer/src/stage/StageBackdrop.tsx');
    expect(backdropSrc).toContain('data-testid="custom-backdrop-layer"');
    expect(backdropSrc).toContain('data-testid="stage-host-layer"');
    expect(backdropSrc).toContain('zIndex: 0');
    expect(backdropSrc).toContain('zIndex: 4');

    const walkTsx = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkTsx(full));
        else if (entry.name.endsWith('.tsx')) out.push(full);
      }
      return out;
    };
    const modeFiles = walkTsx(join(REPO_ROOT, 'apps', 'renderer', 'src', 'stage', 'modes'));
    expect(modeFiles.length).toBeGreaterThanOrEqual(47);
    for (const file of modeFiles) {
      const own = readFileSync(file, 'utf8');
      // Scenes of the「字形幻变」series mount through one shared canvas component
      const src = own.includes('createMetamorphMode(')
        ? readFileSync(join(dirname(file), 'MetamorphStage.tsx'), 'utf8')
        : own.includes('createTypeStage(') // and so do those of「百变活字」
          ? readFileSync(join(dirname(file), 'typeStage.tsx'), 'utf8')
          : own;
      expect(
        /position:\s*['"](absolute|relative|fixed)['"]/.test(src),
        `${basename(file)} must declare explicit CSS position so custom-backdrop-layer never covers it`
      ).toBe(true);
    }

    const sharedCinema = readRepoFile('apps/renderer/src/stage/modes/cinema/cinemaStageShared.ts');
    expect(sharedCinema).toContain('${st.settings.visual.scene}|${st.settings.visual.backdropType}|${st.settings.visual.backdropPath ? 1 : 0}');

    const spatial3d = readRepoFile('apps/renderer/src/stage/SpatialParticleUniverse.tsx');
    expect(spatial3d).toContain('blackholeUniforms.uTransparentBg.value = isTransBg ? 1 : 0;');
    expect(spatial3d).toContain('${curProps.transparentBg ? 1 : 0}');

    const riso = readRepoFile('apps/renderer/src/stage/modes/cinema/RisographZineMode.tsx');
    expect(riso).toContain("const inkCol = p.transparentBg ? '#f7f6f2'");

    const chroma = readRepoFile('apps/renderer/src/stage/modes/cinema/ChromaConstructMode.tsx');
    expect(chroma).toContain("ctx.globalCompositeOperation = p.transparentBg ? 'source-over' : 'difference';");
  });

  it('Windows wallpaper tray show-window fix, audio output interface selector, and default close-to-tray behavior are wired end-to-end', async () => {
    const shared = await import('@meloharbor/shared');
    // 1. Default desktop close behavior = minimize to tray; default audio output = system default
    expect(shared.DEFAULT_DESKTOP_SETTINGS.closeToTray).toBe(true);
    expect(shared.DEFAULT_DESKTOP_SETTINGS.closeBehavior).toBe('tray');
    expect(shared.DEFAULT_AUDIO_SETTINGS.outputDeviceId).toBe('default');

    // 1b. Legacy pre-3.2 SQLite settings with `closeToTray: false` (no explicit `closeBehavior`) cleanly migrate to tray default,
    //     while explicit user choice `closeBehavior: 'quit'` persists as direct quit!
    const { LibraryDatabase } = await import('@meloharbor/library');
    const db = new LibraryDatabase(':memory:');
    db.setKv('settings', { desktop: { closeToTray: false } });
    const migrated = db.getSettings();
    expect(migrated.desktop.closeBehavior).toBe('tray');
    expect(migrated.desktop.closeToTray).toBe(true);
    const explicitQuit = db.updateSettings({ desktop: { ...migrated.desktop, closeToTray: false, closeBehavior: 'quit' } });
    expect(explicitQuit.desktop.closeBehavior).toBe('quit');
    expect(explicitQuit.desktop.closeToTray).toBe(false);
    expect(db.getSettings().desktop.closeBehavior).toBe('quit');
    db.close();

    // 2. Tray "显示 Aurune 主窗口" detaches active Windows wallpaper mode & commits Win32 top-level style
    const mainSrc = readRepoFile('apps/desktop/src/main.ts');
    expect(mainSrc).toContain('let closeToTrayEnabled = true;');
    expect(mainSrc).toContain('if (wallpaperCtrl?.getStatus().active)');
    expect(mainSrc).toContain('wallpaperCtrl.disable(mainWindow)');
    expect(mainSrc).toContain('mainWindow.moveTop();');

    const wpSrc = readRepoFile('apps/desktop/src/wallpaper-mode.ts');
    expect(wpSrc).toContain('SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW');
    expect(wpSrc).toContain('targetWin.moveTop();');

    // 3. Settings UI provides deduplicated audio output selector + refresh + explicit close-behavior options
    const panelSrc = readRepoFile('apps/renderer/src/components/ScenePanel.tsx');
    expect(panelSrc).toContain('data-testid="audio-output-device-select"');
    expect(panelSrc).toContain('跟随系统默认（自动切换）');
    expect(panelSrc).toContain('data-testid="refresh-audio-devices-btn"');
    expect(panelSrc).toContain("addEventListener?.('devicechange'");
    expect(panelSrc).toContain('data-testid="close-behavior-selector"');
    expect(panelSrc).toContain('data-testid="close-behavior-tray"');
    expect(panelSrc).toContain('data-testid="close-behavior-quit"');

    // 4. AudioCraftEngine switches cleanly both to specific sink IDs and back to 'default'
    const engineSrc = readRepoFile('apps/renderer/src/audio/AudioCraftEngine.ts');
    expect(engineSrc).toContain("const nextDevice = next.outputDeviceId || 'default';");
    expect(engineSrc).toContain("const targetId = !deviceId || deviceId === 'default' ? 'default' : deviceId;");
  });
});
