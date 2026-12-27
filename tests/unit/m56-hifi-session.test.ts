// SPDX-License-Identifier: GPL-3.0-only

import { EventEmitter } from 'node:events';
import net from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_SETTINGS, type QueueItem, type Track } from '@meloharbor/shared';

const engine = vi.hoisted(() => ({ callbacks: null as null | { onTimeUpdate: (pos: number, dur: number) => void } }));

vi.mock('../../apps/renderer/src/audio/AudioCraftEngine', () => ({
  AudioCraftEngine: class {
    constructor(_settings: unknown, callbacks: never) {
      engine.callbacks = callbacks;
      return new Proxy(this, {
        get: (_target, key) => (key === 'getCurrentTime' || key === 'getActiveDeviceLatencyTrimMs' ? () => 0 : () => undefined),
      });
    }
  },
}));

const spawned = vi.hoisted(() => [] as unknown[]);
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawnSync: () => ({ status: 0, stdout: 'mpv v0.39.0\n' }),
  spawn: () => spawned.shift(),
}));

const { HiFiMpvController } = await import('../../apps/desktop/src/hifi-engine');
const { playerRuntime } = await import('../../apps/renderer/src/stores/slices/runtime');
const { getResumePosition } = await import('../../apps/renderer/src/stores/slices/playbackPosition');
const { usePlayerStore } = await import('../../apps/renderer/src/stores/usePlayerStore');

const initial = usePlayerStore.getState();
const runtime = { ...playerRuntime };
const status = (active: boolean) => ({
  available: true, active, exclusiveActive: false, mpvPath: 'mpv', mpvVersion: 'v0.39.0',
});
const track = (trackId: string) => ({ trackId, title: trackId, artist: '', album: '', durationMs: 200_000 }) as Track;
const slot = (trackId: string) => ({ trackId, queueItemId: `q-${trackId}`, position: 0, origin: 'manual', aiProposalId: null }) as QueueItem;

type Handler = (payload: unknown) => void;
let handlers: Map<string, Handler>;
let hifiCommand: ReturnType<typeof vi.fn>;
let hifiLoadAndPlay: ReturnType<typeof vi.fn>;
const subscriptions: Array<() => void> = [];
let saved: Array<{ currentTrackId: string; positionSec: number }>;
const emit = (name: string, payload: unknown) => handlers.get(name)!(payload);
const clock = (positionSec: number, playing = true) => emit('hifi:clock', { positionSec, durationSec: 200, playing });

async function start() {
  handlers = new Map();
  saved = [];
  hifiCommand = vi.fn(async (command: string) => status(command !== 'stop'));
  hifiLoadAndPlay = vi.fn(async () => status(true));
  const settings = structuredClone(DEFAULT_APP_SETTINGS);
  settings.audio.hifi = { enabled: true, mpvPath: '', exclusiveMode: false, audioDevice: '' };
  const queue = { queueEpoch: 1, items: [], currentQueueItemId: null };
  const known: Record<string, unknown> = {
    onEvent: (name: string, handler: Handler) => {
      handlers.set(name, handler);
      return () => undefined;
    },
    getBootstrap: async () => ({ settings, platform: 'win32', gpuInfo: { recommendedTier: settings.visual.qualityTier } }),
    getWindowState: async () => ({ maximized: false, fullscreen: false }),
    sleepTimerGet: async () => initial.sleepTimer,
    queueGet: async () => queue,
    hifiGetStatus: async () => status(true),
    hifiCommand,
    hifiLoadAndPlay,
    libraryListTracks: async () => ({ tracks: [], total: 0 }),
    updateSettings: async (patch: { playback?: { currentTrackId: string; positionSec: number } }) => {
      if (patch.playback) saved.push({ currentTrackId: patch.playback.currentTrackId, positionSec: patch.playback.positionSec });
      return settings;
    },
  };
  const element = { dataset: {}, classList: { add: () => undefined, remove: () => undefined }, style: { setProperty: () => undefined }, setAttribute: () => undefined };
  vi.stubGlobal('document', {
    hidden: false, addEventListener: () => undefined, getElementById: () => null, querySelector: () => null, documentElement: element, body: element,
  });
  vi.stubGlobal('window', {
    addEventListener: () => undefined,
    matchMedia: () => ({ matches: false, addEventListener: () => undefined }),
    meloharbor: new Proxy(known, { get: (all, key: string) => (key in all ? all[key] : async () => Object.assign([], { mods: [], tracks: [], items: [] })) }),
  });
  const subscribe = usePlayerStore.subscribe;
  usePlayerStore.subscribe = (listener) => {
    const off = subscribe(listener);
    subscriptions.push(off);
    return off;
  };
  await usePlayerStore.getState().bootstrap();
  usePlayerStore.subscribe = subscribe;
  usePlayerStore.setState({
    hifiStatus: status(true), currentTrack: track('a'), currentQueueItemId: 'q-a', queueItems: [slot('a')], playing: true, playbackEpoch: 3,
  });
  playerRuntime.hifiTrackId = 'a';
  playerRuntime.lastSavedPosTs = 0;
  saved.length = 0;
  hifiCommand.mockClear();
  hifiLoadAndPlay.mockClear();
}

afterEach(() => {
  subscriptions.splice(0).forEach((off) => off());
  usePlayerStore.setState(initial, true);
  Object.assign(playerRuntime, runtime);
  vi.unstubAllGlobals();
});

describe('Hi-Fi 播放 · 续播进度', () => {
  beforeEach(start);

  it('is saved from the external player, even when the built-in player reports nothing', () => {
    clock(88);
    expect(saved).toEqual([{ currentTrackId: 'a', positionSec: 88 }]);
    clock(89);
    expect(saved).toHaveLength(1);
  });

  it('is saved at once on pause and when moved while paused', () => {
    clock(88);
    clock(90, false);
    clock(120, false);
    expect(saved.map((s) => s.positionSec)).toEqual([88, 90, 120]);
  });

  it('never gives the next song the position of the previous one', () => {
    usePlayerStore.setState({ currentTrack: track('b'), currentQueueItemId: 'q-b', playbackEpoch: 4, positionSec: 0 });
    clock(150);
    expect(saved).toEqual([]);
    expect(usePlayerStore.getState().positionSec).toBe(0);
    playerRuntime.hifiTrackId = 'b';
    clock(2);
    expect(saved).toEqual([{ currentTrackId: 'b', positionSec: 2 }]);
  });

  it('survives the player being ended by system sleep, and the song shows as paused', () => {
    clock(92);
    emit('hifi:status', status(false));
    engine.callbacks!.onTimeUpdate(0, 200);
    const state = usePlayerStore.getState();
    expect(state).toMatchObject({ playing: false, positionSec: 92, hifiStatus: { active: false } });
    expect(getResumePosition(state, { getCurrentTime: () => 0 })).toBe(92);
    expect(saved.at(-1)).toEqual({ currentTrackId: 'a', positionSec: 92 });
  });

  it('returns to the built-in clock with the next song or when Hi-Fi is switched off', () => {
    clock(92);
    emit('hifi:status', status(false));
    usePlayerStore.setState({ playbackEpoch: 4 });
    engine.callbacks!.onTimeUpdate(7, 200);
    expect(usePlayerStore.getState().positionSec).toBe(7);
  });
});

describe('Hi-Fi 播放 · 删除正在播放的歌', () => {
  beforeEach(start);

  it('stops the external player and leaves no progress behind', async () => {
    clock(92);
    hifiCommand.mockImplementationOnce(async () => {
      clock(93);
      return status(false);
    });
    await usePlayerStore.getState().deleteTracks(['a']);
    expect(hifiCommand.mock.calls).toEqual([['stop']]);
    expect(usePlayerStore.getState()).toMatchObject({ currentTrack: null, playing: false, positionSec: 0, durationSec: 0 });
  });

  it('leaves the external player alone when another song is deleted', async () => {
    await usePlayerStore.getState().deleteTracks(['b']);
    expect(hifiCommand).not.toHaveBeenCalled();
    expect(usePlayerStore.getState()).toMatchObject({ playing: true, currentTrack: { trackId: 'a' } });
  });

  it('stops the external player when the playlist it plays from is deleted', async () => {
    const bridge = window.meloharbor as unknown as Record<string, unknown>;
    bridge.libraryListDeletedTracks = async () => [track('a')];
    await usePlayerStore.getState().deletePlaylist('pl', 'mix');
    expect(hifiCommand.mock.calls).toEqual([['stop']]);
    expect(usePlayerStore.getState()).toMatchObject({ currentTrack: null, playing: false, positionSec: 0 });
  });
});

describe('Hi-Fi 播放 · 换歌、播完与睡眠定时', () => {
  beforeEach(start);

  it('falls silent when another song takes over, even one that cannot be played', () => {
    usePlayerStore.setState({ currentTrack: track('b'), playbackEpoch: 4, playing: false });
    expect(hifiCommand.mock.calls).toEqual([['pause']]);
  });

  it('loads the shown song instead of resuming an earlier one', async () => {
    usePlayerStore.setState({ currentTrack: track('b'), playbackEpoch: 4, playing: false, positionSec: 12 });
    hifiCommand.mockClear();
    await usePlayerStore.getState().togglePlay();
    expect(hifiCommand).not.toHaveBeenCalled();
    expect(hifiLoadAndPlay.mock.calls).toEqual([['b', 12]]);
  });

  it('keeps the progress with the newer song when two are requested in quick succession', async () => {
    usePlayerStore.setState({ hifiStatus: status(false), playing: false });
    hifiLoadAndPlay.mockImplementationOnce(async () => {
      usePlayerStore.setState({ currentTrack: track('b'), playbackEpoch: 4, playing: true });
      playerRuntime.hifiTrackId = 'b';
      return status(true);
    });
    await usePlayerStore.getState().togglePlay();
    expect(playerRuntime.hifiTrackId).toBe('b');
  });

  it('picks up a song the external player kept playing while the window was reloaded', () => {
    playerRuntime.hifiTrackId = null;
    clock(41);
    expect(usePlayerStore.getState()).toMatchObject({ positionSec: 41, playing: true });
  });

  it('acts on the end of the song it plays, not on the end of an earlier one', async () => {
    usePlayerStore.setState({ sleepTimer: { ...initial.sleepTimer, active: true, mode: 'end_of_track' } });
    playerRuntime.hifiTrackId = 'earlier';
    emit('hifi:ended', {});
    await Promise.resolve();
    expect(usePlayerStore.getState().playing).toBe(true);
    playerRuntime.hifiTrackId = 'a';
    emit('hifi:ended', {});
    await vi.waitFor(() => expect(usePlayerStore.getState().playing).toBe(false));
  });

  it('fades out the external player when the sleep timer is due', () => {
    emit('sleepTimer:fadeNow', { fadeOutSec: 6 });
    expect(hifiCommand.mock.calls).toEqual([['fadeOut', 6]]);
  });
});

describe('Hi-Fi 播放 · 外部播放器', () => {
  const child = () => Object.assign(new EventEmitter(), { killed: false, exitCode: null, stdin: { end: () => undefined }, kill: () => true });
  let sent: unknown[][];
  let socket: EventEmitter;
  let ended: ReturnType<typeof vi.fn>;
  let ctrl: InstanceType<typeof HiFiMpvController>;
  const property = (name: string, data: unknown) =>
    socket.emit('data', Buffer.from(`${JSON.stringify({ event: 'property-change', name, data })}\n`));
  const play = (exclusiveMode = false, song = 'a') =>
    ctrl.loadAndPlay({ sourcePathOrUrl: `https://example.com/${song}.flac`, exclusiveMode });

  beforeEach(() => {
    sent = [];
    spawned.length = 0;
    vi.spyOn(net, 'createConnection').mockImplementation((() => {
      const s = Object.assign(new EventEmitter(), {
        destroyed: false,
        write: (line: string) => sent.push(JSON.parse(line).command),
        destroy() { this.destroyed = true; },
      });
      socket = s;
      queueMicrotask(() => s.emit('connect'));
      return s;
    }) as never);
    ended = vi.fn();
    ctrl = new HiFiMpvController({ onClock: () => undefined, onStatus: () => undefined, onTrackEnded: ended });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('ignores the late exit of a player that has already been replaced', async () => {
    const [first, second] = [child(), child()];
    spawned.push(first, second);
    await play(false);
    expect((await play(true)).active).toBe(true);
    first.emit('exit');
    expect(ctrl.getStatus().active).toBe(true);
    second.emit('exit');
    expect(ctrl.getStatus().active).toBe(false);
  });

  it('starts only once and plays the song that was chosen last', async () => {
    spawned.push(child());
    await Promise.all([play(false, 'a'), play(false, 'b')]);
    expect(sent.filter(([name]) => name === 'loadfile')).toEqual([['loadfile', 'https://example.com/b.flac', 'replace']]);
  });

  it('reports the end of a song, which mpv only shows by pausing there', async () => {
    spawned.push(child());
    await play();
    property('eof-reached', false);
    property('pause', false);
    property('eof-reached', true);
    expect(ended).not.toHaveBeenCalled();
    property('pause', true);
    expect(ended).toHaveBeenCalledTimes(1);

    sent.length = 0;
    ctrl.command('play');
    expect(sent).toEqual([['seek', 0, 'absolute'], ['set_property', 'pause', false]]);
  });

  it('does not take a pause by the user for the end of the song', async () => {
    spawned.push(child());
    await play();
    ctrl.command('pause');
    property('pause', true);
    property('eof-reached', true);
    expect(ended).not.toHaveBeenCalled();
  });

  it('fades out for the sleep timer, then pauses with the volume restored', async () => {
    spawned.push(child());
    await play();
    vi.useFakeTimers();
    sent.length = 0;
    ctrl.command('fadeOut', 3);
    vi.advanceTimersByTime(1500);
    expect(sent.at(-1)).toEqual(['set_property', 'volume', 50]);
    vi.advanceTimersByTime(10_000);
    expect(sent.slice(-2)).toEqual([['set_property', 'pause', true], ['set_property', 'volume', 100]]);
  });
});
