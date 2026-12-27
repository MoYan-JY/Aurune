// SPDX-License-Identifier: GPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueItem, Track } from '@meloharbor/shared';
import { playerRuntime } from '../../apps/renderer/src/stores/slices/runtime';
import { usePlayerStore } from '../../apps/renderer/src/stores/usePlayerStore';

const initial = usePlayerStore.getState();
const runtime = { ...playerRuntime };

afterEach(() => {
  usePlayerStore.setState(initial, true);
  Object.assign(playerRuntime, runtime);
  vi.unstubAllGlobals();
});

function setup({ enabled = true, active = true, playing = true, mod = false } = {}) {
  const trackId = mod ? 'mod:test' : 'local:test';
  const item: QueueItem = {
    trackId, queueItemId: mod ? 'modq_1' : 'q1', position: 0, origin: 'manual', aiProposalId: null,
  };
  const status = { available: true, active, exclusiveActive: false, mpvPath: null, mpvVersion: null };
  const hifiCommand = vi.fn().mockResolvedValue({ ...status, sampleRate: 48000 });
  const pause = vi.fn();
  const pushToast = vi.fn<typeof initial.pushToast>();
  playerRuntime.audioEngine = { pause } as unknown as typeof playerRuntime.audioEngine;
  vi.stubGlobal('window', {
    meloharbor: {
      hifiCommand,
      queueClear: async () => ({ queueEpoch: 2, items: [] }),
      queueSetTracks: async () => ({ queueEpoch: 3, items: [item], currentQueueItemId: item.queueItemId }),
    },
  });
  const { settings } = initial;
  usePlayerStore.setState({
    settings: {
      ...settings,
      audio: { ...settings.audio, hifi: { enabled, mpvPath: '', exclusiveMode: false, audioDevice: '' } },
    },
    hifiStatus: status,
    playing,
    currentTrack: { trackId } as Track,
    currentQueueItemId: item.queueItemId,
    queueItems: [item],
    pushToast,
  });
  return { hifiCommand, pause, pushToast, item };
}

describe('clearQueue', () => {
  it('pauses active MPV and resumes it on undo', async () => {
    const { hifiCommand, pushToast, item, pause } = setup();
    await usePlayerStore.getState().clearQueue();
    expect(pause).not.toHaveBeenCalled();
    expect(hifiCommand.mock.calls).toEqual([['pause']]);
    expect(usePlayerStore.getState()).toMatchObject({
      playing: false, queueItems: [], currentQueueItemId: null, hifiStatus: { sampleRate: 48000 },
    });
    pushToast.mock.calls[0][2]!.run();
    await vi.waitFor(() => expect(hifiCommand.mock.calls).toEqual([['pause'], ['play']]));
    expect(usePlayerStore.getState()).toMatchObject({ playing: true, queueItems: [item] });
  });

  it('keeps the cleared queue and offers undo if MPV rejects pause', async () => {
    const { hifiCommand, pushToast } = setup();
    hifiCommand.mockRejectedValueOnce(new Error('IPC unavailable'));
    await usePlayerStore.getState().clearQueue();
    expect(usePlayerStore.getState()).toMatchObject({ queueItems: [], playing: true });
    expect(pushToast).toHaveBeenCalledWith(expect.any(String), 'warn');
    expect(pushToast).toHaveBeenCalledWith(expect.any(String), 'info', expect.objectContaining({ label: '撤销' }));
  });

  it('ignores a late pause response after a track switch', async () => {
    const { hifiCommand } = setup();
    hifiCommand.mockImplementationOnce(async () => {
      usePlayerStore.setState({ playbackEpoch: initial.playbackEpoch + 1, playing: true });
      return { active: false };
    });
    await usePlayerStore.getState().clearQueue();
    expect(hifiCommand).toHaveBeenCalledWith('pause');
    expect(usePlayerStore.getState()).toMatchObject({ playing: true, hifiStatus: { active: true } });
  });

  it('keeps a paused session paused through undo', async () => {
    const { hifiCommand, pushToast, item } = setup({ playing: false });
    await usePlayerStore.getState().clearQueue();
    pushToast.mock.calls[0][2]!.run();
    await vi.waitFor(() => expect(usePlayerStore.getState().queueItems).toEqual([item]));
    expect(hifiCommand).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().playing).toBe(false);
  });

  it.each([{ enabled: false }, { active: false }, { mod: true }])('uses only WebAudio for %o', async (options) => {
    const { hifiCommand, pause } = setup(options);
    await usePlayerStore.getState().clearQueue();
    expect(pause).toHaveBeenCalledOnce();
    expect(hifiCommand).not.toHaveBeenCalled();
  });
});
