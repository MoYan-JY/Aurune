// SPDX-License-Identifier: GPL-3.0-only

import type { MeloModItem, PlayableAlternativeCandidate } from './types.js';

export const DEFAULT_VIP_AUTO_PLAY_MIN_SIMILARITY = 95;
export const DEFAULT_VIP_AUTO_PLAY_DELAY_SEC = 5;
export const DEFAULT_VIP_NO_MATCH_SKIP_DELAY_SEC = 5;

export interface VipCrossSourceModConfig {
  /** Whether an active (enabled, non-safe-mode) Mod grants `vip_cross_source_fallback`. */
  active: boolean;
  /** Automatically open the alternative prompt modal on VIP/trial restriction (default: true). */
  autoPromptOnTrial: boolean;
  /** Also take over general unplayable tracks (no copyright, no source, removed, stream failure) (default: true). */
  takeoverUnplayable: boolean;
  /** Prefer local lossless when multiple candidates tie on the highest similarity score (default: true). */
  preferLocalLossless: boolean;
  /** Auto-play the highest-similarity candidate after an idle countdown when >= threshold (default: true). */
  autoPlayHighSimilarity: boolean;
  /** Minimum similarity percentage (50..100) required to trigger auto-play (default: 95). */
  autoPlayMinSimilarity: number;
  /** Idle wait countdown in seconds (1..30) before auto-playing a >=threshold match (default: 5). */
  autoPlayDelaySec: number;
  /** When no candidate meets `autoPlayMinSimilarity`, auto-skip to the next track after idle countdown (default: true). */
  autoSkipOnNoMatch: boolean;
  /** Idle wait countdown in seconds (1..30) before auto-skipping to the next track when no >=threshold match exists (default: 5). */
  autoSkipDelaySec: number;
}

function clampFinite(raw: unknown, min: number, max: number, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, raw));
}

/**
 * Resolves the effective runtime configuration of the active `vip_cross_source_fallback` Mod.
 * Fully backward-compatible with v1.0.0 & v1.1.0 manifests.
 */
export function resolveVipCrossSourceModConfig(
  mods: ReadonlyArray<MeloModItem> | null | undefined,
  safeMode: boolean
): VipCrossSourceModConfig {
  const inactive: VipCrossSourceModConfig = {
    active: false,
    autoPromptOnTrial: false,
    takeoverUnplayable: false,
    preferLocalLossless: true,
    autoPlayHighSimilarity: false,
    autoPlayMinSimilarity: DEFAULT_VIP_AUTO_PLAY_MIN_SIMILARITY,
    autoPlayDelaySec: DEFAULT_VIP_AUTO_PLAY_DELAY_SEC,
    autoSkipOnNoMatch: false,
    autoSkipDelaySec: DEFAULT_VIP_NO_MATCH_SKIP_DELAY_SEC,
  };

  if (safeMode || !Array.isArray(mods) || mods.length === 0) {
    return inactive;
  }

  const activeMod = mods.find((m) => {
    if (!m?.enabled || !m.manifest) return false;
    const caps = m.manifest.capabilities;
    return Array.isArray(caps) && caps.includes('vip_cross_source_fallback');
  });

  if (!activeMod) {
    return inactive;
  }

  const cfg = activeMod.manifest.config ?? {};
  return {
    active: true,
    autoPromptOnTrial: cfg.autoPromptOnTrial !== false,
    takeoverUnplayable: cfg.takeoverUnplayable !== false,
    preferLocalLossless: cfg.preferLocalLossless !== false,
    autoPlayHighSimilarity: cfg.autoPlayHighSimilarity !== false,
    autoPlayMinSimilarity: Math.round(
      clampFinite(cfg.autoPlayMinSimilarity, 50, 100, DEFAULT_VIP_AUTO_PLAY_MIN_SIMILARITY)
    ),
    autoPlayDelaySec: Math.round(
      clampFinite(cfg.autoPlayDelaySec, 1, 30, DEFAULT_VIP_AUTO_PLAY_DELAY_SEC)
    ),
    autoSkipOnNoMatch: cfg.autoSkipOnNoMatch !== false,
    autoSkipDelaySec: Math.round(
      clampFinite(cfg.autoSkipDelaySec, 1, 30, DEFAULT_VIP_NO_MATCH_SKIP_DELAY_SEC)
    ),
  };
}

/**
 * Selects the single best candidate to auto-play when idle:
 * 1. Candidate MUST meet `matchScore >= minSimilarity` (default 95%).
 * 2. Strictly selects the candidate with the HIGHEST `matchScore`.
 * 3. Only when tied on `matchScore`, breaks ties deterministically using
 *    local lossless preference (`preferLocalLossless`), lossless audio, NAS/VIP source, and original rank.
 */
export function selectAutoPlayAlternativeCandidate(
  candidates: ReadonlyArray<PlayableAlternativeCandidate> | null | undefined,
  options?: {
    minSimilarity?: number;
    preferLocalLossless?: boolean;
  }
): PlayableAlternativeCandidate | null {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;

  const minSimilarity = Math.max(
    0,
    Math.min(100, options?.minSimilarity ?? DEFAULT_VIP_AUTO_PLAY_MIN_SIMILARITY)
  );
  const preferLocalLossless = options?.preferLocalLossless !== false;

  const indexed = candidates
    .map((candidate, index) => ({ candidate, index }))
    .filter(
      ({ candidate }) =>
        Boolean(candidate) &&
        typeof candidate.matchScore === 'number' &&
        Number.isFinite(candidate.matchScore) &&
        candidate.matchScore >= minSimilarity
    );

  if (indexed.length === 0) return null;

  const tieScore = (c: PlayableAlternativeCandidate): number => {
    const isLocal = c.providerId === 'local';
    const isLossless = Boolean(c.audioSpec?.lossless || c.track?.audioSpec?.lossless);
    const isNavidrome = c.providerId === 'navidrome';
    let score = 0;
    if (preferLocalLossless) {
      if (isLocal && isLossless) score += 100;
      else if (isLocal) score += 70;
      if (isLossless) score += 25;
      if (isNavidrome) score += 20;
      if (c.isVipSource) score += 12;
    } else {
      if (isNavidrome) score += 30;
      if (c.isVipSource) score += 24;
      if (isLossless) score += 16;
      if (isLocal) score += 8;
    }
    return score;
  };

  indexed.sort((a, b) => {
    if (b.candidate.matchScore !== a.candidate.matchScore) {
      return b.candidate.matchScore - a.candidate.matchScore;
    }
    const tb = tieScore(b.candidate);
    const ta = tieScore(a.candidate);
    if (tb !== ta) return tb - ta;
    return a.index - b.index;
  });

  return indexed[0].candidate;
}
