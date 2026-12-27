// SPDX-License-Identifier: GPL-3.0-only

import type { AudioCraftEngine } from '../../audio/AudioCraftEngine';
import type { PlayerStoreState } from './types';

// Pausing MPV keeps its session active. Mod tracks still use WebAudio.
export function usesHiFiClock(state: PlayerStoreState): boolean {
  return Boolean(
    state.settings.audio.hifi?.enabled &&
    state.hifiStatus?.active &&
    !state.currentTrack?.trackId.startsWith('mod:')
  );
}

export function getResumePosition(
  state: PlayerStoreState,
  engine: Pick<AudioCraftEngine, 'getCurrentTime'> | null
): number {
  if (usesHiFiClock(state)) return state.positionSec;
  return engine?.getCurrentTime() ?? state.positionSec;
}
