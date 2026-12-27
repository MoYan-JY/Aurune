// SPDX-License-Identifier: GPL-3.0-only

import type { AppSettings } from '@meloharbor/shared';
import type { AudioCraftEngine } from '../../audio/AudioCraftEngine';
import type { LiveBypassVocalAligner } from '../../lyrics/vocalOnsetAligner';

export const MAX_RECENT_AUTO_STAGE_KEYS = 48;
export const SETTINGS_PERSIST_DEBOUNCE_MS = 140;
export const MAX_PLAY_HISTORY_STACK = 64;
export const MOD_IMPORTED_STORAGE_KEY = 'aurune:mod-imported-tracks:v1';

/**
 * Explicit singleton runtime state shared across all modular Zustand player slices.
 * Replaces scattered module-level `let` variables so slices share one consistent source of truth.
 */
export const playerRuntime = {
  audioEngine: null as AudioCraftEngine | null,
  lastSavedPosTs: 0,
  /** Track the external Hi-Fi player has loaded; its clock belongs to this track only. */
  hifiTrackId: null as string | null,
  /** Playback epoch whose Hi-Fi session ended (system sleep, player exit) while its position is still the valid one. */
  hifiHeldEpoch: -1,
  lastHiFiPublishTs: 0,
  lastSmtcTrackId: '',
  lastSmtcDurationSec: 0,
  lastSmtcSyncedPosSec: 0,
  lastSmtcSyncedAt: 0,
  currentPlayStartedAt: 0,
  currentPlayedTrackId: null as string | null,
  pendingPlayRequestSeq: 0,
  pendingStepQueueItemId: null as string | null,
  vipAutoPlayTimer: null as ReturnType<typeof setTimeout> | null,
  vipAutoPlayToken: 0,
  activeAlternativeTrackId: null as string | null,
  modTakeoverAttemptedEpochs: new Set<number>(),
  dailyRecommendReqSeq: 0,
  inFlightFavoriteTrackIds: new Set<string>(),
  vipPromptSeq: 0,
  recentAutoStageKeys: [] as string[],
  autoStageRotationNonce: 0,
  lastAutoStageTrackId: null as string | null,
  lastAutoStageArchetype: null as string | null,
  activeVocalAlignAbort: null as AbortController | null,
  activeVocalAlignTimer: null as ReturnType<typeof setTimeout> | null,
  activeLiveBypassAligner: null as LiveBypassVocalAligner | null,
  visualUpdateSeq: 0,
  audioUpdateSeq: 0,
  visualPersistTimer: null as ReturnType<typeof setTimeout> | null,
  pendingVisualPersist: null as AppSettings['visual'] | null,
  pendingVisualSeq: 0,
  visualPersistResolvers: [] as Array<() => void>,
  audioPersistTimer: null as ReturnType<typeof setTimeout> | null,
  pendingAudioPersist: null as AppSettings['audio'] | null,
  pendingAudioSeq: 0,
  audioPersistResolvers: [] as Array<() => void>,
  lastModLyricEventTs: 0,
  suppressedBackendQueueEpoch: -1,
  pendingBackendCurrentQid: null as string | null,
  pendingBackendCurrentSeq: 0,
  reorderQueueInFlight: false,
  playHistoryStack: [] as string[],
  modSlotSeq: 0,
  autoSkipTimer: null as ReturnType<typeof setTimeout> | null,
  autoSkipToken: 0,
  autoSkipScheduledEpoch: -1,
  autoSkipDismissedEpoch: -1,
  consecutiveAutoSkipCount: 0,
  preloadStandbyTrigger: null as (() => Promise<void>) | null,
};
