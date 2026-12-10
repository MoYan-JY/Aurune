// SPDX-License-Identifier: GPL-3.0-only

import type { ProviderAccountStatus, ProviderId } from '@meloharbor/shared';

/** Canonical order of the four major built-in streaming platforms. */
export const FOUR_MUSIC_PLATFORMS: readonly ProviderId[] = ['netease', 'kugou', 'qq', 'qishui'] as const;

export const FOUR_PLATFORM_SHORT_NAME: Record<ProviderId, string> = {
  netease: '网易云',
  kugou: '酷狗',
  qq: 'QQ 音乐',
  qishui: '汽水',
  navidrome: 'Navidrome NAS',
};

/**
 * Returns only the platforms among the four major music platforms (NetEase / KuGou / QQ / Qishui)
 * that the user is currently signed into, preserving canonical priority order.
 */
export function getLoggedInFourProviders(accounts: readonly ProviderAccountStatus[]): ProviderId[] {
  const loggedInSet = new Set<ProviderId>();
  for (const acc of accounts) {
    if (acc && acc.loggedIn) {
      loggedInSet.add(acc.provider);
    }
  }
  return FOUR_MUSIC_PLATFORMS.filter((pid) => loggedInSet.has(pid));
}

export function formatLoggedInFourPlatformsLabel(providers: readonly ProviderId[]): string {
  return providers.map((pid) => FOUR_PLATFORM_SHORT_NAME[pid] || pid).join(' / ');
}
