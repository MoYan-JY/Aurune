// SPDX-License-Identifier: GPL-3.0-only

import type {
  DailyRecommendationItem,
  DailyRecommendationReasonKind,
  DailyRecommendationsResult,
  Track,
} from './types.js';

export interface OnlineDailyRecommendationCandidate {
  track: Track;
  reasonText?: string | null;
  reasonKind?: 'provider_daily' | 'artist_discovery';
  sourceTag: string;
}

export interface BuildHybridDailyRecommendationsInput {
  dateKey?: string;
  seed?: number;
  hour?: number;
  onlineCandidates?: readonly OnlineDailyRecommendationCandidate[];
  libraryTracks: readonly Track[];
  recentTrackIds?: readonly string[];
  limit?: number;
}

const PROVIDER_TAG_MAP: Record<string, string> = {
  netease: '网易云',
  qq: 'QQ 音乐',
  kugou: '酷狗',
  qishui: '汽水音乐',
  navidrome: 'NAS',
  local: '本地曲库',
  mod: 'Mod',
};

export function normalizeDailySeed(raw: unknown): number {
  const n = Number(raw ?? 0);
  return Number.isFinite(n) ? Math.max(0, Math.min(100_000, Math.floor(n))) : 0;
}

export function getLocalDateKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTimeSlotMood(hour: number): { label: string; tagline: string } {
  const h = ((Math.floor(Number.isFinite(hour) ? hour : 12) % 24) + 24) % 24;
  if (h < 5) return { label: '深夜陪伴', tagline: '夜深微光 · 精选陪伴曲单' };
  if (h < 9) return { label: '清晨唤醒', tagline: '晨光微启 · 今日醒耳精选' };
  if (h < 12) return { label: '上午清朗', tagline: '轻盈节拍 · 今日灵感曲单' };
  if (h < 14) return { label: '午间小憩', tagline: '午后暖阳 · 松弛律动精选' };
  if (h < 18) return { label: '午后轻拂', tagline: '鎏金午后 · 沉浸听觉推荐' };
  if (h < 22) return { label: '暮色微醺', tagline: '华灯初上 · 今晚私藏推荐' };
  return { label: '深夜陪伴', tagline: '夜色温柔 · 今日精选歌单' };
}

function hashSeedString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function createMulberry32(seedInt: number): () => number {
  let a = seedInt >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalizeSongKey(title: string, artist: string): string {
  const cleanCore = (s: string) =>
    (s || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\-_.,!?;:'"`~·•/\\|《》<>()（）[\]【】]+/g, '')
      .trim();
  const normTitle = (s: string) => {
    const stripped = (s || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\([^)]*\)|\[[^\]]*\]|（[^）]*）|【[^】]*】/g, ' ')
      .replace(/[\s\-_.,!?;:'"`~·•/\\|《》<>]+/g, '')
      .trim();
    // Preserve fully-parenthesized titles like "(Everything I Do)" or "（无题）" instead of colliding on ""!
    return stripped || cleanCore(s);
  };
  const primaryArtist = (artist || '').split(/[/,&、，]|feat\.?/i)[0] || '';
  return `${normTitle(title)}::${cleanCore(primaryArtist)}`;
}

function sanitizeReasonText(raw: string | null | undefined, fallback: string): string {
  const cleaned = String(raw ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > 36 ? `${cleaned.slice(0, 35)}…` : cleaned;
}

function normalizePrimaryArtistKey(artist: string): string {
  const first = (artist || '').split(/[/,&、，]|feat\.?/i)[0] || '';
  return first
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\-_.,·•]+/g, '')
    .trim();
}

function isUsableArtistName(artist: string | null | undefined): boolean {
  const clean = (artist || '').trim();
  if (!clean || clean.length < 2) return false;
  if (/^(?:未知歌手|unknown|various\s*artists|群星|纯音乐)$/i.test(clean)) return false;
  return true;
}

/**
 * Extracts deterministic top seed artist names from the user's favorites, recent plays, and library
 * so online providers can discover fresh songs matching the user's real musical taste.
 */
export function extractDailySeedArtists(
  libraryTracks: readonly Track[],
  recentTrackIds: readonly string[] = [],
  dateKey: string = getLocalDateKey(),
  seed = 0,
  maxArtists = 4
): string[] {
  const recentSet = new Set(recentTrackIds.slice(0, 30));
  const weights = new Map<string, { display: string; score: number }>();

  for (const t of libraryTracks) {
    if (!t || t.deletedAt) continue;
    const rawPrimary = (t.artist || '').split(/[/,&、，]|feat\.?/i)[0]?.trim() || '';
    if (!isUsableArtistName(rawPrimary)) continue;
    const key = normalizePrimaryArtistKey(rawPrimary);
    if (!key) continue;
    const cur = weights.get(key) ?? { display: rawPrimary, score: 0 };
    let add = 1;
    if (t.isFavorite) add += 3.5;
    if (recentSet.has(t.trackId)) add += 2.0;
    cur.score += add;
    weights.set(key, cur);
  }

  const ranked = Array.from(weights.values()).sort((a, b) => b.score - a.score);
  if (ranked.length <= maxArtists) return ranked.map((x) => x.display);

  // Pick top taste pool (top 14) and rotate deterministically by dateKey + seed so 「换一批」 explores fresh artists!
  const pool = ranked.slice(0, Math.min(16, ranked.length));
  const rng = createMulberry32(hashSeedString(`seed-artists::${dateKey}::${seed}`));
  const scored = pool
    .map((entry, idx) => ({
      display: entry.display,
      rankScore: entry.score * (0.55 + rng() * 0.9) - idx * 0.12,
    }))
    .sort((a, b) => b.rankScore - a.rankScore);

  return scored.slice(0, maxArtists).map((x) => x.display);
}

function deterministicShuffle<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Pure deterministic hybrid daily recommendations mixer:
 * - Interleaves fresh online platform daily recommendations (~60%) with library gems (~40%):
 *   rediscovered tracks not recently played, favorite echoes, and time-of-day mood picks.
 * - Falls back seamlessly to 100% library curation when offline or no platforms are logged in.
 * - Guarantees zero duplicate songs, max 2 tracks per artist, playable-first ordering, and
 *   stable daily results for `(dateKey, seed)` while immediately rotating when `seed` increments.
 */
export function buildHybridDailyRecommendations(
  input: BuildHybridDailyRecommendationsInput
): DailyRecommendationsResult {
  const now = new Date();
  const dateKey = (input.dateKey || getLocalDateKey(now)).trim();
  const seed = normalizeDailySeed(input.seed);
  const hour = Number.isFinite(input.hour) ? input.hour! : now.getHours();
  const rawLimit = Number(input.limit ?? 20);
  const limit = Number.isFinite(rawLimit) ? Math.max(5, Math.min(36, Math.floor(rawLimit))) : 20;
  const mood = getTimeSlotMood(hour);
  const rng = createMulberry32(hashSeedString(`aurune-daily::${dateKey}::${seed}`));

  const activeLibrary = (input.libraryTracks ?? []).filter(
    (t) => Boolean(t && t.trackId && t.title && !t.deletedAt && t.playability !== 'unavailable')
  );
  const libraryTrackIdSet = new Set(activeLibrary.map((t) => t.trackId));
  const librarySongKeySet = new Set(activeLibrary.map((t) => normalizeSongKey(t.title, t.artist)));

  const recentIds = input.recentTrackIds ?? [];
  const veryRecentSet = new Set(recentIds.slice(0, 12));
  const favoriteArtistKeys = new Set(
    activeLibrary
      .filter((t) => t.isFavorite)
      .map((t) => normalizePrimaryArtistKey(t.artist))
      .filter(Boolean)
  );

  // 1. Filter & sort online candidates: playable first, non-duplicate, prefer genuine discoveries
  const onlinePoolRaw: DailyRecommendationItem[] = [];
  const seenOnlineKeys = new Set<string>();
  const safeOnlineInput = (input.onlineCandidates ?? []).filter(
    (c) => Boolean(c?.track && c.track.trackId && c.track.title && !c.track.deletedAt && c.track.playability !== 'unavailable')
  );
  const shuffledOnline = deterministicShuffle(safeOnlineInput, rng).sort((a, b) => {
    const aPlayable = a.track.playability === 'playable' ? 1 : 0;
    const bPlayable = b.track.playability === 'playable' ? 1 : 0;
    if (bPlayable !== aPlayable) return bPlayable - aPlayable;
    const aDaily = a.reasonKind === 'provider_daily' ? 1 : 0;
    const bDaily = b.reasonKind === 'provider_daily' ? 1 : 0;
    return bDaily - aDaily;
  });

  for (const cand of shuffledOnline) {
    const t = cand?.track;
    if (!t || !t.trackId || !t.title || t.deletedAt || t.playability === 'unavailable') continue;
    const songKey = normalizeSongKey(t.title, t.artist);
    if (seenOnlineKeys.has(t.trackId) || (songKey !== '::' && seenOnlineKeys.has(songKey))) continue;
    seenOnlineKeys.add(t.trackId);
    if (songKey !== '::') seenOnlineKeys.add(songKey);

    const alreadyInLib = libraryTrackIdSet.has(t.trackId) || (songKey !== '::' && librarySongKeySet.has(songKey));
    const sourceTag = cand.sourceTag || PROVIDER_TAG_MAP[t.source] || t.source;
    const reasonKind: DailyRecommendationReasonKind = cand.reasonKind ?? 'provider_daily';
    const reasonText = sanitizeReasonText(
      cand.reasonText,
      reasonKind === 'artist_discovery' ? `${sourceTag} · 偏爱歌手发现` : `${sourceTag}每日推荐`
    );

    onlinePoolRaw.push({
      track: t,
      reasonText,
      reasonKind,
      isDiscovery: !alreadyInLib,
      sourceTag,
    });
  }

  // 2. Build library curation pool with weighted taste & rediscovery scoring
  const libScored = activeLibrary.map((t) => {
    const artistKey = normalizePrimaryArtistKey(t.artist);
    const inVeryRecent = veryRecentSet.has(t.trackId);
    let weight = 1.0 + rng() * 1.4;
    let reasonKind: DailyRecommendationReasonKind = 'time_mood';
    let reasonText = mood.label;

    if (t.isFavorite && !inVeryRecent) {
      weight += 1.65;
      reasonKind = 'favorite_echo';
      reasonText = '红心挚爱重温';
    } else if (!inVeryRecent && favoriteArtistKeys.has(artistKey)) {
      weight += 1.35;
      reasonKind = 'rediscover';
      reasonText = '偏爱歌手宝藏';
    } else if (!inVeryRecent) {
      weight += 0.95;
      reasonKind = 'rediscover';
      reasonText = '久未重温';
    } else if (t.isFavorite) {
      weight += 0.45;
      reasonKind = 'favorite_echo';
      reasonText = '红心私藏';
    } else {
      weight -= 0.4;
    }

    if (t.playability === 'playable') weight += 0.85;
    if (t.audioSpec?.lossless) weight += 0.35;
    if (t.source === 'local') weight += 0.25;

    return {
      item: {
        track: t,
        reasonText,
        reasonKind,
        isDiscovery: false,
        sourceTag: PROVIDER_TAG_MAP[t.source] || '曲库',
      } as DailyRecommendationItem,
      weight,
    };
  });
  libScored.sort((a, b) => b.weight - a.weight);
  const libPoolRaw = libScored.map((x) => x.item);

  // 3. Interleave online discoveries (~60%) + library gems (~40%) with strict dedupe & max 2 per artist
  const finalItems: DailyRecommendationItem[] = [];
  const usedTrackIds = new Set<string>();
  const usedSongKeys = new Set<string>();
  const artistCounts = new Map<string, number>();

  const tryAdd = (item: DailyRecommendationItem, maxPerArtist: number): boolean => {
    const t = item.track;
    if (usedTrackIds.has(t.trackId)) return false;
    const songKey = normalizeSongKey(t.title, t.artist);
    if (songKey !== '::' && usedSongKeys.has(songKey)) return false;
    const artistKey = normalizePrimaryArtistKey(t.artist);
    if (artistKey && (artistCounts.get(artistKey) ?? 0) >= maxPerArtist) return false;

    usedTrackIds.add(t.trackId);
    if (songKey !== '::') usedSongKeys.add(songKey);
    if (artistKey) artistCounts.set(artistKey, (artistCounts.get(artistKey) ?? 0) + 1);
    finalItems.push(item);
    return true;
  };

  let oi = 0;
  let li = 0;
  const wantOnline = onlinePoolRaw.length > 0 ? Math.min(onlinePoolRaw.length, Math.ceil(limit * 0.6)) : 0;
  let onlineAdded = 0;

  // Pattern: 3 online -> 2 library (gives fresh discoveries prominent showcase while grounding in user's taste!)
  while (finalItems.length < limit && (oi < onlinePoolRaw.length || li < libPoolRaw.length)) {
    let progressed = false;
    for (let k = 0; k < 3 && finalItems.length < limit && onlineAdded < wantOnline && oi < onlinePoolRaw.length; ) {
      if (tryAdd(onlinePoolRaw[oi++], 2)) {
        onlineAdded += 1;
        k += 1;
        progressed = true;
      }
    }
    for (let k = 0; k < 2 && finalItems.length < limit && li < libPoolRaw.length; ) {
      if (tryAdd(libPoolRaw[li++], 2)) {
        k += 1;
        progressed = true;
      }
    }
    if (!progressed) {
      // Drain remaining online or library within strict artist cap
      while (finalItems.length < limit && oi < onlinePoolRaw.length) {
        if (tryAdd(onlinePoolRaw[oi++], 2)) progressed = true;
      }
      while (finalItems.length < limit && li < libPoolRaw.length) {
        if (tryAdd(libPoolRaw[li++], 2)) progressed = true;
      }
      if (!progressed) break;
    }
  }

  // Relax artist cap ONLY for genuinely tiny (<5 unique tracks) single-artist libraries
  // so normal multi-artist libraries strictly uphold the max-2-per-artist diversity invariant!
  const minTargetForRelax = Math.min(limit, 5, onlinePoolRaw.length + libPoolRaw.length);
  if (finalItems.length < minTargetForRelax) {
    for (const item of [...onlinePoolRaw, ...libPoolRaw]) {
      if (finalItems.length >= minTargetForRelax) break;
      tryAdd(item, 99);
    }
  }

  const sourcesUsedSet = new Set<string>();
  let discoveryCount = 0;
  let onlineHitCount = 0;
  let libraryCount = 0;
  for (const item of finalItems) {
    const isOnlineOrigin = item.reasonKind === 'provider_daily' || item.reasonKind === 'artist_discovery';
    if (isOnlineOrigin) {
      onlineHitCount += 1;
      sourcesUsedSet.add(item.sourceTag);
    }
    if (item.isDiscovery) {
      discoveryCount += 1;
      sourcesUsedSet.add(item.sourceTag);
    } else {
      libraryCount += 1;
    }
  }
  if (libraryCount > 0) sourcesUsedSet.add('港湾曲库');
  const sourcesUsed = Array.from(sourcesUsedSet);

  const onlineLabels = sourcesUsed.filter((s) => s !== '港湾曲库');
  const subtitle =
    discoveryCount > 0 && libraryCount > 0
      ? `融合 ${onlineLabels.slice(0, 3).join(' / ')} 每日新发现（${discoveryCount} 首）与曲库精选（${libraryCount} 首）`
      : discoveryCount > 0
        ? `源自 ${onlineLabels.slice(0, 3).join(' / ')} 今日专属推荐 · ${discoveryCount} 首`
        : onlineHitCount > 0
          ? `融合 ${onlineLabels.slice(0, 3).join(' / ')} 官方日推与港湾曲库精选（${finalItems.length} 首）`
          : libraryCount > 0
            ? `离线智能精选 · 基于您的红心与久未重温曲库（${libraryCount} 首）`
            : '导入本地音乐或登录音乐平台，即刻生成您的专属每日推荐';

  return {
    dateKey,
    seed,
    greetingTitle: mood.tagline,
    subtitle,
    sourcesUsed,
    items: finalItems,
    generatedAt: now.toISOString(),
  };
}
