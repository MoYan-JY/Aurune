// SPDX-License-Identifier: GPL-3.0-only

import type { AudioCraftEngine } from '../../audio/AudioCraftEngine';
import { playbackClock } from '../../audio/playbackClock';
import { playerRuntime as rt } from './runtime';
import type { PlayerStoreState, StoreGet, StoreSet } from './types';

// Pausing MPV keeps its session active. Mod tracks still use WebAudio.
// After the session ends (system sleep, MPV exit) WebAudio never played the song, so the last MPV position stays valid.
export function usesHiFiClock(state: PlayerStoreState): boolean {
  return Boolean(
    state.settings.audio.hifi?.enabled &&
    (state.hifiStatus?.active || rt.hifiHeldEpoch === state.playbackEpoch) &&
    !state.currentTrack?.trackId.startsWith('mod:')
  );
}

/** Whether the external player holds the shown song. After the window was reloaded the loaded song is unknown: trust it. */
export function hifiPlaysCurrentTrack(state: PlayerStoreState): boolean {
  return Boolean(
    state.currentTrack &&
    (rt.hifiTrackId === null || rt.hifiTrackId === state.currentTrack.trackId) &&
    usesHiFiClock(state)
  );
}

export function getResumePosition(
  state: PlayerStoreState,
  engine: Pick<AudioCraftEngine, 'getCurrentTime'> | null
): number {
  if (usesHiFiClock(state)) return state.positionSec;
  return engine?.getCurrentTime() ?? state.positionSec;
}

/** Ends the external Hi-Fi player after the song it was playing has been removed from the library. */
export async function stopHiFiOutput(set: StoreSet, get: StoreGet): Promise<void> {
  if (!get().hifiStatus?.active) return;
  try {
    const hifiStatus = await window.meloharbor.hifiCommand('stop');
    set({ hifiStatus });
    // Clock events sent before the stop may have moved the already cleared progress
    if (!get().currentTrack) {
      playbackClock.reset();
      set({ playing: false, positionSec: 0, durationSec: 0 });
    }
  } catch {
    get().pushToast('未能停止 Hi-Fi 播放，可在声音设置里关闭 Hi-Fi', 'warn');
  }
}
