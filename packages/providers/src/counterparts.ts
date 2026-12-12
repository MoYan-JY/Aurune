// SPDX-License-Identifier: GPL-3.0-only

import {
  buildCrossPlatformMergeKey,
  type AlternativeMatchKind,
  type PlayableAlternativeCandidate,
  type PlayableAlternativesResult,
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
        reason: `${failedProviderName}${failedReasonShort}，已自动优先切换至本地无损版本 (${directLocal.audioSpec?.codec || 'LOCAL'})`,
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
    .sort((a, b) => Number(Boolean(b.audioSpec?.lossless)) - Number(Boolean(a.audioSpec?.lossless)));

  if (localMatches.length > 0) {
    const localHit = localMatches[0];
    return {
      trackId: localHit.trackId,
      provider: ctx.failedProviderId,
      url: `local-priority://${localHit.trackId}`,
      playability: 'playable',
      reason: `${failedProviderName}${failedReasonShort}，已自动优先切换至本地${localHit.audioSpec?.lossless ? '无损' : ''}版本 (${localHit.audioSpec?.codec || 'LOCAL'})`,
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
        const codecSuffix = altRes.audioSpec?.codec ? ` (${altRes.audioSpec?.codec})` : '';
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
          const codecSuffix = altRes.audioSpec?.codec ? ` (${altRes.audioSpec?.codec})` : '';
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

function normalizeTitleBase(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\(\[（【][^)\]）】]*(live|现场|伴奏|纯音乐|remix|dj|cover|翻唱|acoustic|不插电|demo|版|ver\.?)[^)\]）】]*[\)\]）】]/gi, '')
    .replace(/[\(\[（【][^)\]）】]{1,24}[\)\]）】]/g, '')
    .replace(/[-–—·•_.,!?'":;~`\s]+/g, '')
    .trim();
}

function normalizeArtistTokens(raw: string): string[] {
  return String(raw || '')
    .toLowerCase()
    .split(/[/,&、，·\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '未知歌手' && s !== 'unknown');
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return a.includes(b) || b.includes(a) ? 0.7 : 0;
  const bigrams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) ?? 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const n = bigrams.get(bg) ?? 0;
    if (n > 0) {
      hits += 1;
      bigrams.set(bg, n - 1);
    }
  }
  return (2 * hits) / (a.length - 1 + (b.length - 1));
}

function extractTitleEditionFlavors(title: string): string {
  const s = String(title || '');
  const tags: string[] = [];
  if (/\b(?:live|concert|unplugged|tour)\b|现场版?|演唱会|音乐会/i.test(s)) tags.push('live');
  if (/\b(?:remix|dj|mashup)\b|dj版|dj\s*版|电音版?|蹦迪/i.test(s)) tags.push('remix');
  if (/\b(?:sped\s*up|slowed|nightcore|0\.\d+x|1\.\d+x)\b|加速版?|降调版?|升调版?|慢速版?|倍速/i.test(s)) {
    tags.push('speed');
  }
  if (/\b(?:instrumental|karaoke|off\s*vocal|inst\.?)\b|纯音乐|伴奏版?|无人声|消音|卡拉ok/i.test(s)) {
    tags.push('inst');
  }
  if (/\b(?:acoustic|stripped)\b|弹唱版?|木吉他|不插电/i.test(s)) tags.push('acoustic');
  if (/\bcover\b|翻唱版?|原唱\s*[:：]/i.test(s)) tags.push('cover');
  if (/\bdemo\b|小样|试唱/i.test(s)) tags.push('demo');
  if (/\b(?:tv\s*size|short\s*ver\.?|radio\s*edit)\b|剪辑版|精简版/i.test(s)) tags.push('short');
  if (/\b8d\b|8d环绕|3d环绕/i.test(s)) tags.push('spatial8d');

  // Language editions (e.g. 国语版 vs 粤语版 vs 英文版)
  if (/国语版|普通话版/i.test(s)) tags.push('lang:mandarin');
  if (/粤语版|广东话版/i.test(s)) tags.push('lang:cantonese');
  if (/英文版|\benglish\s*ver/i.test(s)) tags.push('lang:english');
  if (/日文版|日语版|\bjapanese\s*ver/i.test(s)) tags.push('lang:japanese');
  if (/韩文版|韩语版|\bkorean\s*ver/i.test(s)) tags.push('lang:korean');
  if (/闽南语版|台语版|方言版/i.test(s)) tags.push('lang:dialect');

  // Vocal / gender / performance editions
  if (/女生版|女声版/i.test(s)) tags.push('vocal:female');
  if (/男生版|男声版/i.test(s)) tags.push('vocal:male');
  if (/合唱版|对唱版/i.test(s)) tags.push('vocal:duet');
  if (/独唱版/i.test(s)) tags.push('vocal:solo');
  if (/戏腔版/i.test(s)) tags.push('vocal:opera');
  if (/童声版/i.test(s)) tags.push('vocal:child');
  if (/和声版|阿卡贝拉|\bacappella\b/i.test(s)) tags.push('vocal:acappella');

  // Solo-instrument editions
  if (/钢琴版|\bpiano\s*ver/i.test(s)) tags.push('instr:piano');
  if (/吉他版|\bguitar\s*ver/i.test(s)) tags.push('instr:guitar');
  if (/小提琴版|大提琴版|古筝版|唢呐版|二胡版|笛子版|口琴版|八音盒版/i.test(s)) {
    tags.push('instr:solo');
  }

  return tags.join('|');
}

function artistTokensOverlap(sa: string, ca: string): boolean {
  if (!sa || !ca) return false;
  if (sa === ca) return true;
  const shorter = sa.length <= ca.length ? sa : ca;
  const longer = sa.length <= ca.length ? ca : sa;
  if (!longer.includes(shorter)) return false;
  // Guard against 1-letter / 2-letter ASCII false positives (e.g. artist "A" matching "Taylor Swift")
  const hasCjk = /[\u4e00-\u9fff]/.test(shorter);
  if (hasCjk) return shorter.length >= 2;
  return shorter.length >= 3;
}

export function scoreAlternativeMatch(
  source: Track,
  candidate: Pick<Track, 'title' | 'artist' | 'album' | 'durationMs' | 'source' | 'nativeId'>
): { score: number; exactSong: boolean; sameTitleBase: boolean; artistOverlap: boolean } {
  const srcKey = buildCrossPlatformMergeKey(source);
  const candKey = buildCrossPlatformMergeKey(candidate as Track);
  const exactSong = Boolean(srcKey && !srcKey.startsWith('id:') && srcKey === candKey && durationCompatible(source.durationMs, candidate.durationMs));
  if (exactSong) {
    return { score: 100, exactSong: true, sameTitleBase: true, artistOverlap: true };
  }

  const srcBase = normalizeTitleBase(source.title);
  const candBase = normalizeTitleBase(candidate.title);
  const strictSameBase = Boolean(srcBase && candBase && srcBase === candBase);
  const sameTitleBase = Boolean(srcBase && candBase && (strictSameBase || srcBase.includes(candBase) || candBase.includes(srcBase)));
  const titleSim = diceSimilarity(srcBase, candBase);

  const srcArtists = normalizeArtistTokens(source.artist);
  const candArtists = normalizeArtistTokens(candidate.artist);
  const artistOverlap =
    srcArtists.length > 0 &&
    candArtists.some((ca) => srcArtists.some((sa) => artistTokensOverlap(sa, ca)));

  if (strictSameBase && artistOverlap) {
    const sameFlavor =
      extractTitleEditionFlavors(source.title) === extractTitleEditionFlavors(candidate.title);
    if (sameFlavor && durationCompatible(source.durationMs, candidate.durationMs)) {
      const durDiff =
        source.durationMs > 0 && candidate.durationMs > 0
          ? Math.abs(source.durationMs - candidate.durationMs)
          : 5_000;
      return {
        score: durDiff <= 4_000 ? 98 : 96,
        exactSong: false,
        sameTitleBase: true,
        artistOverlap: true,
      };
    }
  }

  if (sameTitleBase && artistOverlap) {
    return { score: 92, exactSong: false, sameTitleBase: true, artistOverlap: true };
  }
  if (sameTitleBase) {
    return { score: 84, exactSong: false, sameTitleBase: true, artistOverlap: false };
  }
  if (titleSim >= 0.45 && artistOverlap) {
    return { score: Math.round(74 + titleSim * 14), exactSong: false, sameTitleBase: false, artistOverlap: true };
  }
  if (artistOverlap) {
    return { score: Math.round(62 + titleSim * 16), exactSong: false, sameTitleBase: false, artistOverlap: true };
  }
  if (titleSim >= 0.5) {
    return { score: Math.round(58 + titleSim * 22), exactSong: false, sameTitleBase: false, artistOverlap: false };
  }
  return { score: Math.round(titleSim * 50), exactSong: false, sameTitleBase: false, artistOverlap: false };
}

export interface PlayableAlternativesSearchContext {
  track: Track;
  sourceProviderId: ProviderId;
  authorizedProviders: ProviderId[];
  getProvider: (id: ProviderId) => MusicProvider | undefined;
  vault: CredentialVaultPort;
  cooldowns?: ProviderCooldownManager;
  listLibraryTracks?: (filter?: { search?: string }) => { tracks: Track[]; total: number };
  upsertTrack: (track: Omit<Track, 'addedAt' | 'dedupeKey'>) => Track;
  isVipProvider?: (id: ProviderId) => boolean;
  priorityOrder: ProviderId[];
  maxResults?: number;
  perProviderTimeoutMs?: number;
  totalTimeoutMs?: number;
}

function isShortClipOrTrialTitle(title: string, durationMs: number, sourceDurationMs: number): boolean {
  if (/(?:\d+\s*秒|片段|试听|铃声|ringtone|snippet|preview\s*ver)/i.test(title || '')) {
    return true;
  }
  // Reject severely truncated clips (< 60s when the original song is >= 90s)
  if (durationMs > 0 && durationMs < 60_000 && sourceDurationMs >= 90_000) {
    return true;
  }
  return false;
}

/**
 * v2.3.0 Non-VIP Trial & Copyright Alternative Finder:
 * Searches local library, Navidrome NAS, user's VIP/authorized platforms, and non-VIP playable editions
 * concurrently in parallel using strictly public metadata ({ title, artist }). EVERY returned online
 * candidate is verified via live `resolveStream()` to confirm full-length playback (`url && playability === 'playable' && !isTrial`).
 */
export async function findPlayableAlternatives(
  ctx: PlayableAlternativesSearchContext
): Promise<PlayableAlternativesResult> {
  const publicMeta = extractPublicTrackMetadata(ctx.track);
  const sourceProviderName =
    ctx.track.source === 'local'
      ? '本地曲库'
      : ctx.getProvider(ctx.sourceProviderId)?.displayName || ctx.sourceProviderId;
  const maxResults = Math.max(1, Math.min(12, ctx.maxResults ?? 8));
  const perProviderTimeout = Math.max(800, Math.min(6000, ctx.perProviderTimeoutMs ?? 3500));
  const deadlineMs = Date.now() + Math.max(perProviderTimeout, Math.min(12_000, ctx.totalTimeoutMs ?? 7500));

  const searchedSources: string[] = [];
  const results: PlayableAlternativeCandidate[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (cand: PlayableAlternativeCandidate) => {
    const key = `${cand.providerId}:${cand.track.nativeId || cand.track.trackId}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    results.push(cand);
  };

  // 1. Local Library (Instant, lossless / full licensed local files)
  if (ctx.listLibraryTracks) {
    searchedSources.push('本地曲库');
    const localPool: Track[] = [];
    const seenLocal = new Set<string>();
    const addLocalQuery = (q: string) => {
      if (!q.trim()) return;
      for (const t of ctx.listLibraryTracks!({ search: q }).tracks) {
        if (t.source !== 'local' || t.trackId === ctx.track.trackId) continue;
        if (t.playability !== 'playable' || !t.filePath || seenLocal.has(t.trackId)) continue;
        seenLocal.add(t.trackId);
        localPool.push(t);
      }
    };
    addLocalQuery(publicMeta.title);
    if (publicMeta.artist && publicMeta.artist !== '未知歌手') addLocalQuery(publicMeta.artist);

    for (const localTrack of localPool) {
      const m = scoreAlternativeMatch(ctx.track, localTrack);
      if (m.score < 58) continue;
      const isLossless = Boolean(localTrack.audioSpec?.lossless);
      const matchKind: AlternativeMatchKind = m.exactSong
        ? 'exact_local'
        : m.sameTitleBase
          ? 'similar_version'
          : 'similar_track';
      pushUnique({
        track: localTrack,
        providerId: 'local',
        providerName: '本地曲库',
        matchKind,
        matchScore: m.score,
        badgeText: isLossless ? '本地无损完整版' : '本地完整版',
        reason: m.exactSong
          ? `本机已存在同曲完整音频 (${localTrack.audioSpec?.codec || 'LOCAL'})`
          : `本机曲库相近可播曲目 (${localTrack.audioSpec?.codec || 'LOCAL'})`,
        streamUrl: `local-priority://${localTrack.trackId}`,
        isVipSource: false,
        audioSpec: localTrack.audioSpec,
      });
    }
  }

  // 2. Order online providers: Navidrome -> VIP authorized platforms -> other authorized platforms -> same platform (free/live/cover versions)
  const orderedProviders = Array.from(
    new Set<ProviderId>([...ctx.authorizedProviders, ctx.sourceProviderId])
  )
    .filter((pid) => Boolean(ctx.getProvider(pid)))
    .sort((a, b) => {
      if (a === 'navidrome' && b !== 'navidrome') return -1;
      if (b === 'navidrome' && a !== 'navidrome') return 1;
      const aVip = ctx.isVipProvider?.(a) ? 1 : 0;
      const bVip = ctx.isVipProvider?.(b) ? 1 : 0;
      if (aVip !== bVip) return bVip - aVip;
      const aIsFailed = a === ctx.sourceProviderId ? 1 : 0;
      const bIsFailed = b === ctx.sourceProviderId ? 1 : 0;
      if (aIsFailed !== bIsFailed) return aIsFailed - bIsFailed;
      const ia = ctx.priorityOrder.indexOf(a);
      const ib = ctx.priorityOrder.indexOf(b);
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
    });

  const cleanArtist = publicMeta.artist && publicMeta.artist !== '未知歌手' ? publicMeta.artist : '';
  const primaryQuery = `${publicMeta.title} ${cleanArtist}`.trim();
  const baseTitle = normalizeTitleBase(publicMeta.title) || publicMeta.title;

  // Search all authorized providers in PARALLEL for 3x faster response (<2s typical)
  await Promise.all(
    orderedProviders.map(async (pid) => {
      const rem = deadlineMs - Date.now();
      if (rem <= 250) return;
      if (ctx.cooldowns && !ctx.cooldowns.canRunRequest(pid, 'explicit').allowed) return;

      const provider = ctx.getProvider(pid);
      if (!provider) return;
      const cred = await ctx.vault.getCredential(pid);
      if (!cred && pid !== ctx.sourceProviderId) return;

      const isVip = pid === 'navidrome' || Boolean(ctx.isVipProvider?.(pid));
      searchedSources.push(isVip && pid !== 'navidrome' ? `${provider.displayName} (会员)` : provider.displayName);

      try {
        const queries = Array.from(
          new Set([primaryQuery, publicMeta.title, cleanArtist ? `${baseTitle} ${cleanArtist}` : ''].filter(Boolean))
        ).slice(0, 2);

        const rawHits: Array<Omit<Track, 'addedAt' | 'dedupeKey'>> = [];
        const hitIds = new Set<string>();
        for (const q of queries) {
          const qRem = deadlineMs - Date.now();
          if (qRem <= 200) break;
          const hits = await withTimeout(
            provider.searchTracks(q, cred, 10),
            Math.min(perProviderTimeout, qRem),
            `alt-search:${pid}`
          );
          for (const h of hits) {
            if (h.trackId === ctx.track.trackId) continue;
            if (ctx.track.source !== 'local' && pid === ctx.sourceProviderId && h.nativeId === ctx.track.nativeId) continue;
            if (hitIds.has(h.nativeId)) continue;
            if (isShortClipOrTrialTitle(h.title, h.durationMs, publicMeta.durationMs)) continue;
            hitIds.add(h.nativeId);
            rawHits.push(h);
          }
          if (rawHits.length >= 6) break;
        }

        const scoredHits = rawHits
          .map((h) => ({ raw: h, match: scoreAlternativeMatch(ctx.track, h) }))
          .filter((x) => x.match.score >= 55)
          .sort((a, b) => b.match.score - a.match.score)
          .slice(0, 4);

        await Promise.all(
          scoredHits.map(async ({ raw, match }) => {
            const sRem = deadlineMs - Date.now();
            if (sRem <= 200) return;
            try {
              const resolved = await withTimeout(
                provider.resolveStream(raw.nativeId, cred, {
                  ...(raw.providerMeta ?? {}),
                  title: raw.title,
                  artist: raw.artist,
                  album: raw.album,
                  durationMs: raw.durationMs,
                }),
                Math.min(perProviderTimeout, sRem),
                `alt-stream:${pid}`
              );
              if (!resolved.url || resolved.playability !== 'playable' || resolved.isTrial) {
                return;
              }

              const persisted = ctx.upsertTrack({
                ...raw,
                playability: 'playable',
                playabilityReason: null,
                audioSpec: {
                  ...raw.audioSpec,
                  ...(resolved.audioSpec ?? {}),
                },
              });

              const matchKind: AlternativeMatchKind = match.exactSong
                ? isVip
                  ? 'exact_vip'
                  : 'exact_free'
                : match.sameTitleBase
                  ? 'similar_version'
                  : 'similar_track';

              const badgeText =
                pid === 'navidrome'
                  ? 'NAS 私有曲库完整版'
                  : isVip
                    ? match.exactSong
                      ? '会员同曲完整版'
                      : '会员完整可播'
                    : match.exactSong
                      ? '同曲免费完整版'
                      : '完整版权可播';

              const codecInfo = resolved.audioSpec?.codec ? ` · ${resolved.audioSpec?.codec}` : '';
              const reason =
                pid === 'navidrome'
                  ? `私有 Navidrome 曲库完整音源${codecInfo}`
                  : isVip
                    ? `您已登录的 ${provider.displayName} 会员账号支持完整播放${codecInfo}`
                    : match.sameTitleBase
                      ? `${provider.displayName} 完整版权可播版本${codecInfo}`
                      : `${provider.displayName} 同歌手相近完整可播曲目${codecInfo}`;

              pushUnique({
                track: persisted,
                providerId: pid,
                providerName: provider.displayName,
                matchKind,
                matchScore: match.score,
                badgeText,
                reason,
                streamUrl: resolved.url,
                isVipSource: isVip,
                audioSpec: resolved.audioSpec,
              });
            } catch {
              // Single candidate resolution failure never aborts remaining candidates
            }
          })
        );
      } catch (err) {
        ctx.cooldowns?.recordError(pid, err);
      }
    })
  );

  const kindWeight: Record<AlternativeMatchKind, number> = {
    exact_local: 60,
    exact_vip: 45,
    exact_free: 40,
    similar_version: 22,
    similar_track: 10,
  };

  results.sort((a, b) => {
    const scoreA = a.matchScore + kindWeight[a.matchKind] + (a.isVipSource ? 8 : 0);
    const scoreB = b.matchScore + kindWeight[b.matchKind] + (b.isVipSource ? 8 : 0);
    return scoreB - scoreA;
  });

  // Deterministic post-sort semantic deduplication: highest-scoring exact/lossless version per (provider, song, artist) always wins!
  const seenSemanticKeys = new Set<string>();
  const deduped: PlayableAlternativeCandidate[] = [];
  for (const cand of results) {
    const semKey = `${cand.providerId}:${normalizeTitleBase(cand.track.title)}:${normalizeArtistTokens(cand.track.artist).sort().join(',')}`;
    if (seenSemanticKeys.has(semKey)) continue;
    seenSemanticKeys.add(semKey);
    deduped.push(cand);
  }

  return {
    sourceTrack: ctx.track,
    sourceProviderName,
    searchedSources,
    candidates: deduped.slice(0, maxResults),
  };
}
