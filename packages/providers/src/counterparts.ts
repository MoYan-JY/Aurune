// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import {
  buildCrossPlatformMergeKey,
  type ProviderId,
  type ProviderStreamResolution,
  type Track,
} from '@meloharbor/shared';
import type { CredentialVaultPort, MusicProvider } from './types.js';
import type { ProviderCooldownManager } from './cooldown.js';

export const MAX_COUNTERPART_BATCH_TIMEOUT_MS = 10_000;
export const MAX_COUNTERPART_TOTAL_TIMEOUT_MS = 60_000;

/**
 * Strictly sanitized public metadata passed to cross-source matching.
 * NEVER contains cookies, tokens, providerMeta, nativeId, or user credentials!
 */
export interface PublicTrackMetadata {
  title: string;
  artist: string;
  album: string;
  durationMs: number;
}

export function extractPublicTrackMetadata(track: Track): PublicTrackMetadata {
  return {
    title: String(track.title || '').trim(),
    artist: String(track.artist || '').trim(),
    album: String(track.album || '').trim(),
    durationMs: Math.max(0, Number(track.durationMs) || 0),
  };
}

export interface CounterpartSearchContext {
  track: Track;
  failedProviderId: ProviderId;
  failedResolution: ProviderStreamResolution;
  authorizedProviders: ProviderId[];
  getProvider: (id: ProviderId) => MusicProvider | undefined;
  vault: CredentialVaultPort;
  cooldowns?: ProviderCooldownManager;
  listLibraryTracks?: (filter?: { search?: string }) => { tracks: Track[]; total: number };
  getTrackById: (trackId: string) => Track | null;
  isVipProvider?: (id: ProviderId) => boolean;
  priorityOrder: ProviderId[];
  perBatchTimeoutMs?: number;
  totalTimeoutMs?: number;
  allowOnlineCrossSource?: boolean;
  onPublicQueryDispatched?: (targetProvider: ProviderId, publicMeta: PublicTrackMetadata) => void;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  if (timeoutMs <= 0) {
    return Promise.reject(new Error(`Timeout exceeded: ${label}`));
  }
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout (${timeoutMs}ms): ${label}`)), timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function durationCompatible(aMs: number, bMs: number): boolean {
  if (!aMs || !bMs) return true;
  return Math.abs(aMs - bMs) <= 12_000;
}

function formatFailureShort(res: ProviderStreamResolution): string {
  if (res.isTrial || res.playability === 'trial_only') return '仅提供试听片段';
  if (res.playability === 'vip_required') return '需该平台会员';
  return '暂不可播';
}

/**
 * T4.1 Cross-Source Counterpart Fallback:
 * 1. Local lossless priority match first (instant, zero network).
 * 2. If enabled, queries ONLY the user's OTHER authorized providers passing strictly public metadata
 *    ({ title, artist, album, durationMs }) — ZERO cookie/token/providerMeta leakage!
 * 3. Hard circuit-breakers: per-batch <= 10s, total budget <= 60s.
 */
export async function findCrossSourceCounterpart(
  ctx: CounterpartSearchContext
): Promise<ProviderStreamResolution | null> {
  const publicMeta = extractPublicTrackMetadata(ctx.track);
  const mergeKey = buildCrossPlatformMergeKey(ctx.track);
  if (!mergeKey || mergeKey.startsWith('id:')) return null;

  const failedProviderName = ctx.getProvider(ctx.failedProviderId)?.displayName || ctx.failedProviderId;
  const failedReasonShort = formatFailureShort(ctx.failedResolution);

  // Step 1: Direct localLosslessMatchId or matching local file in SQLite (lossless first)
  if (ctx.track.localLosslessMatchId) {
    const directLocal = ctx.getTrackById(ctx.track.localLosslessMatchId);
    if (directLocal && directLocal.source === 'local' && directLocal.playability === 'playable' && directLocal.filePath) {
      return {
        trackId: directLocal.trackId,
        provider: ctx.failedProviderId,
        url: `local-priority://${directLocal.trackId}`,
        playability: 'playable',
        reason: `${failedProviderName}${failedReasonShort}，已自动优先切换至本地无损版本 (${directLocal.audioSpec.codec})`,
        isTrial: false,
        audioSpec: directLocal.audioSpec,
      };
    }
  }

  const libraryCandidates = ctx.listLibraryTracks
    ? ctx.listLibraryTracks({ search: publicMeta.title }).tracks.filter(
        (cand) =>
          cand.trackId !== ctx.track.trackId &&
          buildCrossPlatformMergeKey(cand) === mergeKey &&
          durationCompatible(publicMeta.durationMs, cand.durationMs)
      )
    : [];

  const localMatches = libraryCandidates
    .filter((c) => c.source === 'local' && c.playability === 'playable' && Boolean(c.filePath))
    .sort((a, b) => Number(b.audioSpec.lossless) - Number(a.audioSpec.lossless));

  if (localMatches.length > 0) {
    const localHit = localMatches[0];
    return {
      trackId: localHit.trackId,
      provider: ctx.failedProviderId,
      url: `local-priority://${localHit.trackId}`,
      playability: 'playable',
      reason: `${failedProviderName}${failedReasonShort}，已自动优先切换至本地${localHit.audioSpec.lossless ? '无损' : ''}版本 (${localHit.audioSpec.codec})`,
      isTrial: false,
      audioSpec: localHit.audioSpec,
    };
  }

  if (ctx.allowOnlineCrossSource === false) {
    return null;
  }

  const perBatchCap = Math.max(
    100,
    Math.min(MAX_COUNTERPART_BATCH_TIMEOUT_MS, ctx.perBatchTimeoutMs ?? MAX_COUNTERPART_BATCH_TIMEOUT_MS)
  );
  const totalCap = Math.max(
    perBatchCap,
    Math.min(MAX_COUNTERPART_TOTAL_TIMEOUT_MS, ctx.totalTimeoutMs ?? MAX_COUNTERPART_TOTAL_TIMEOUT_MS)
  );
  const deadlineMs = Date.now() + totalCap;

  const otherAuthorized = ctx.authorizedProviders
    .filter((p) => p !== ctx.failedProviderId)
    .sort((a, b) => {
      // Prioritize private NAS lossless / VIP accounts first, then canonical priority order
      if (a === 'navidrome' && b !== 'navidrome') return -1;
      if (b === 'navidrome' && a !== 'navidrome') return 1;
      const aVip = ctx.isVipProvider?.(a) ? 1 : 0;
      const bVip = ctx.isVipProvider?.(b) ? 1 : 0;
      if (aVip !== bVip) return bVip - aVip;
      const ia = ctx.priorityOrder.indexOf(a);
      const ib = ctx.priorityOrder.indexOf(b);
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
    });

  const triedProviders = new Set<ProviderId>();

  // Step 2a: Try already-known variants in library from other authorized providers
  const knownOnline = libraryCandidates
    .filter((c) => c.source !== 'local' && otherAuthorized.includes(c.source as ProviderId))
    .sort((a, b) => otherAuthorized.indexOf(a.source as ProviderId) - otherAuthorized.indexOf(b.source as ProviderId));

  for (const cand of knownOnline) {
    const remainingTotal = deadlineMs - Date.now();
    if (remainingTotal <= 50) return null;
    const altPid = cand.source as ProviderId;
    if (ctx.cooldowns && !ctx.cooldowns.canRunRequest(altPid, 'explicit').allowed) {
      continue;
    }
    const altProv = ctx.getProvider(altPid);
    if (!altProv) continue;
    triedProviders.add(altPid);

    try {
      const altCred = await ctx.vault.getCredential(altPid);
      if (!altCred) continue;
      ctx.onPublicQueryDispatched?.(altPid, { ...publicMeta });
      const batchBudget = Math.min(perBatchCap, remainingTotal);
      // Strictly pass ONLY public metadata + target candidate's own meta (NEVER source track's meta or cookie!)
      const altRes = await withTimeout(
        altProv.resolveStream(cand.nativeId, altCred, {
          ...(cand.providerMeta ?? {}),
          title: publicMeta.title,
          artist: publicMeta.artist,
          album: publicMeta.album,
          durationMs: publicMeta.durationMs,
        }),
        batchBudget,
        `counterpart-resolve:${altPid}`
      );
      if (altRes.url && altRes.playability === 'playable' && !altRes.isTrial) {
        const codecSuffix = altRes.audioSpec?.codec ? ` (${altRes.audioSpec.codec})` : '';
        return {
          ...altRes,
          trackId: ctx.track.trackId,
          provider: altPid,
          reason: `${failedProviderName}${failedReasonShort}，已温和切换至您已授权的 ${altProv.displayName} 完整版${codecSuffix}`,
        };
      }
    } catch (err) {
      ctx.cooldowns?.recordError(altPid, err);
    }
  }

  // Step 2b: Search remaining authorized providers using ONLY public title + artist query
  const searchQuery = `${publicMeta.title} ${publicMeta.artist && publicMeta.artist !== '未知歌手' ? publicMeta.artist : ''}`.trim();
  if (!searchQuery) return null;

  for (const altPid of otherAuthorized) {
    if (triedProviders.has(altPid)) continue;
    const remainingTotal = deadlineMs - Date.now();
    if (remainingTotal <= 50) return null;
    if (ctx.cooldowns && !ctx.cooldowns.canRunRequest(altPid, 'explicit').allowed) {
      continue;
    }
    const altProv = ctx.getProvider(altPid);
    if (!altProv) continue;

    try {
      const altCred = await ctx.vault.getCredential(altPid);
      if (!altCred) continue;
      ctx.onPublicQueryDispatched?.(altPid, { ...publicMeta });
      const batchBudget = Math.min(perBatchCap, remainingTotal);
      const hits = await withTimeout(
        altProv.searchTracks(searchQuery, altCred, 8),
        batchBudget,
        `counterpart-search:${altPid}`
      );
      const exactMatches = hits.filter(
        (h) =>
          buildCrossPlatformMergeKey(h as Track) === mergeKey &&
          durationCompatible(publicMeta.durationMs, h.durationMs)
      );

      for (const match of exactMatches.slice(0, 2)) {
        const remAfterSearch = deadlineMs - Date.now();
        if (remAfterSearch <= 50) return null;
        const altRes = await withTimeout(
          altProv.resolveStream(match.nativeId, altCred, {
            ...(match.providerMeta ?? {}),
            title: publicMeta.title,
            artist: publicMeta.artist,
            album: publicMeta.album,
            durationMs: publicMeta.durationMs,
          }),
          Math.min(perBatchCap, remAfterSearch),
          `counterpart-stream:${altPid}`
        );
        if (altRes.url && altRes.playability === 'playable' && !altRes.isTrial) {
          const codecSuffix = altRes.audioSpec?.codec ? ` (${altRes.audioSpec.codec})` : '';
          return {
            ...altRes,
            trackId: ctx.track.trackId,
            provider: altPid,
            reason: `${failedProviderName}${failedReasonShort}，已温和切换至您已授权的 ${altProv.displayName} 完整版${codecSuffix}`,
          };
        }
      }
    } catch (err) {
      ctx.cooldowns?.recordError(altPid, err);
    }
  }

  return null;
}
