// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from 'vitest';
import type { Track } from '@meloharbor/shared';
import { getResumePosition } from '../../apps/renderer/src/stores/slices/playbackPosition';
import { usePlayerStore } from '../../apps/renderer/src/stores/usePlayerStore';

function playbackState() {
  const initial = usePlayerStore.getState();
  const hifi = { enabled: true, mpvPath: '', exclusiveMode: false, audioDevice: '' };
  return {
    ...initial,
    settings: { ...initial.settings, audio: { ...initial.settings.audio, hifi } },
    currentTrack: { trackId: 'local:test' } as Track,
    hifiStatus: { active: true, available: true, exclusiveActive: false, mpvPath: null, mpvVersion: null },
    positionSec: 88,
    playing: true,
  };
}

describe('resume position on unload', () => {
  it.each([true, false])('uses the MPV position when playing is %s', (playing) => {
    const engine = { getCurrentTime: vi.fn(() => 0) };
    expect(getResumePosition({ ...playbackState(), playing }, engine)).toBe(88);
    expect(engine.getCurrentTime).not.toHaveBeenCalled();
  });

  it('returns to the WebAudio clock as soon as Hi-Fi is disabled', () => {
    const state = playbackState();
    const engine = { getCurrentTime: () => 12.5 };
    expect(getResumePosition(state, engine)).toBe(88);
    state.settings.audio.hifi.enabled = false;
    expect(getResumePosition(state, engine)).toBe(12.5);
  });

  it('keeps a valid zero from WebAudio when MPV is inactive', () => {
    const state = playbackState();
    state.hifiStatus.active = false;
    expect(getResumePosition(state, { getCurrentTime: () => 0 })).toBe(0);
  });

  it('uses WebAudio for Mod tracks even with a paused MPV session', () => {
    const state = playbackState();
    state.currentTrack.trackId = 'mod:test';
    expect(getResumePosition(state, { getCurrentTime: () => 24 })).toBe(24);
  });

  it('falls back to the store without an engine', () => {
    const state = { ...playbackState(), hifiStatus: null };
    expect(getResumePosition(state, null)).toBe(88);
  });
});
