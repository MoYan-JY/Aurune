// SPDX-License-Identifier: GPL-3.0-only

import {
  buildHybridDailyRecommendations,
  extractDailySeedArtists,
  getLocalDateKey,
  normalizeDailySeed,
  type DailyRecommendationsResult,
  type NavidromeConnectionStatus,
  type OnlineDailyRecommendationCandidate,
  type ParsedLyrics,
  type PlayableAlternativesResult,
  type Playlist,
  type ProviderAccountStatus,
  type ProviderCooldownStatus,
  type ProviderDiagnosticReport,
  type ProviderId,
  type ProviderStreamResolution,
  type Track,
} from '@meloharbor/shared';
import type { CredentialVaultPort, MusicProvider } from './types.js';
import { NeteaseMusicProvider } from './netease.js';
import { KugouMusicProvider } from './kugou.js';
import { QQMusicProvider } from './qq.js';
import { QishuiMusicProvider } from './qishui.js';
import { fetchAmllTtmlLyricsForTrack } from './amll-ttml.js';
import { NavidromeMusicProvider } from './navidrome.js';
import { isTransientProviderError, ProviderCooldownManager, type ProviderRequestKind } from './cooldown.js';
import { findCrossSourceCounterpart, findPlayableAlternatives } from './counterparts.js';
import { runProviderDiagnostics } from './diagnostics.js';

export const PROVIDER_PRIORITY_ORDER: ProviderId[] = ['netease', 'kugou', 'qq', 'qishui'];

export interface ProviderLibraryStore {
  getAccountEpoch(provider: ProviderId): number;
  bumpAccountEpoch(provider: ProviderId): number;
  getTrackById(trackId: string): Track | null;
  hasTrackTombstone?(track: {
    trackId: string;
    source: Track['source'];
    nativeId?: string | null;
    filePath?: string | null;
    contentFingerprint?: string | null;
  }): boolean;
  listTracks?(filter?: { search?: string }): { tracks: Track[]; total: number };
  upsertTrack(track: Omit<Track, 'addedAt' | 'dedupeKey'>, options?: { inLibrary?: boolean }): Track;
  createPlaylist(params: {
    playlistId?: string;
    name: string;
    kind?: Playlist['kind'];
    provider?: Track['source'];
    providerPlaylistId?: string | null;
    description?: string | null;
    coverOverride?: string | null;
    isPrivate?: boolean;
  }): Playlist;
  replacePlaylistTracks(playlistId: string, trackIds: string[]): void;
  pruneRemovedProviderPlaylists?(
    provider: ProviderId,
    activePlaylistIds: readonly string[]
  ): { removedPlaylists: number; removedOrphanTracks: number };
  purgeProviderData(provider: ProviderId): {
    accountEpoch: number;
    purgedPlaylists: number;
    purgedTracks: number;
  };
}

export class ProviderGateway {
  private readonly providers = new Map<ProviderId, MusicProvider>();
  private priorityOrder: ProviderId[] = [];
  private readonly vault: CredentialVaultPort;
  private readonly store: ProviderLibraryStore;
  private accountCache = new Map<ProviderId, ProviderAccountStatus>();
  public readonly cooldowns = new ProviderCooldownManager();

  constructor(
    vault: CredentialVaultPort,
    store: ProviderLibraryStore,
    customProviders?: Partial<Record<ProviderId, MusicProvider>>
  ) {
    this.vault = vault;
    this.store = store;
    this.registerProvider(customProviders?.netease ?? new NeteaseMusicProvider());
    this.registerProvider(customProviders?.kugou ?? new KugouMusicProvider());
    this.registerProvider(customProviders?.qq ?? new QQMusicProvider());
    this.registerProvider(customProviders?.qishui ?? new QishuiMusicProvider());
    this.registerProvider(customProviders?.navidrome ?? new NavidromeMusicProvider());
  }

  /**
   * T4.1 Dynamic Provider Registration: allows hot-registering or replacing any MusicProvider
   * while strictly maintaining canonical priority order (netease -> kugou -> qq -> qishui -> others).
   */
  public registerProvider(provider: MusicProvider, options?: { priorityIndex?: number }): void {
    this.providers.set(provider.id, provider);
    const existingIdx = this.priorityOrder.indexOf(provider.id);
    if (existingIdx >= 0) {
      if (typeof options?.priorityIndex === 'number') {
        this.priorityOrder.splice(existingIdx, 1);
        const clamped = Math.max(0, Math.min(this.priorityOrder.length, options.priorityIndex));
        this.priorityOrder.splice(clamped, 0, provider.id);
      }
      return;
    }
    if (typeof options?.priorityIndex === 'number') {
      const clamped = Math.max(0, Math.min(this.priorityOrder.length, options.priorityIndex));
      this.priorityOrder.splice(clamped, 0, provider.id);
    } else {
      this.priorityOrder.push(provider.id);
    }
  }

  public unregisterProvider(id: ProviderId): boolean {
    const existed = this.providers.delete(id);
    this.priorityOrder = this.priorityOrder.filter((p) => p !== id);
    this.accountCache.delete(id);
    this.cooldowns.clear(id);
    return existed;
  }

  public listRegisteredProviders(): ProviderId[] {
    return [...this.priorityOrder];
  }

  public hasProvider(id: ProviderId): boolean {
    return this.providers.has(id);
  }

  public getProvider(id: ProviderId): MusicProvider {
    const p = this.providers.get(id);
    if (!p) throw new Error(`Unknown provider: ${id}`);
    return p;
  }

  public getCooldownStatuses(): ProviderCooldownStatus[] {
    return this.cooldowns.getAllStatuses(this.priorityOrder);
  }

  public async getAuthorizedProviders(): Promise<ProviderId[]> {
    const authorized: ProviderId[] = [];
    for (const id of this.priorityOrder) {
      if (!this.providers.has(id)) continue;
      try {
        const cred = await this.vault.getCredential(id);
        const hasCookie = Boolean(cred?.cookieHeader && cred.cookieHeader.trim().length > 4);
        const hasToken = Boolean(cred?.token && cred.token.trim().length > 4);
        const hasServerSecret = Boolean(cred?.serverUrl && cred?.username && cred?.secret);
        if (hasCookie || hasToken || hasServerSecret) {
          authorized.push(id);
        }
      } catch {
        // Ignore transient vault error for single provider
      }
    }
    return authorized;
  }

  public async getAllAccountStatuses(): Promise<ProviderAccountStatus[]> {
    const results: ProviderAccountStatus[] = [];
    for (const id of this.priorityOrder) {
      if (!this.providers.has(id)) continue;
      results.push(await this.checkSession(id));
    }
    return results;
  }

  public async checkSession(providerId: ProviderId): Promise<ProviderAccountStatus> {
    const provider = this.getProvider(providerId);
    const epochBefore = this.store.getAccountEpoch(providerId);
    const cred = await this.vault.getCredential(providerId);
    try {
      const status = await provider.checkAccount(cred, epochBefore);

      // Anti-race accountEpoch guard: if user logged out while check was in flight, drop result!
      if (this.store.getAccountEpoch(providerId) !== epochBefore) {
        return {
          ...status,
          loggedIn: false,
          accountEpoch: this.store.getAccountEpoch(providerId),
          userId: null,
          nickname: null,
          avatarUrl: null,
          isVip: false,
          vipLevel: 0,
          vipLabel: null,
          lastError: null,
        };
      }

      if (status.loggedIn) {
        this.cooldowns.recordSuccess(providerId);
      }
      this.accountCache.set(providerId, status);
      return status;
    } catch (err) {
      this.cooldowns.recordError(providerId, err);
      return {
        provider: providerId,
        loggedIn: false,
        accountEpoch: this.store.getAccountEpoch(providerId),
        userId: null,
        nickname: null,
        avatarUrl: null,
        isVip: false,
        vipLevel: 0,
        vipLabel: null,
        expiresAt: null,
        lastCheckedAt: new Date().toISOString(),
        lastError: err instanceof Error ? err.message : String(err),
        desktopCapabilityNote: provider.desktopCapabilityNote,
      };
    }
  }

  public async inspectNavidromeConnection(): Promise<NavidromeConnectionStatus> {
    const prov = this.providers.get('navidrome');
    if (!prov || !(prov instanceof NavidromeMusicProvider)) {
      return {
        configured: false,
        connected: false,
        serverUrl: '',
        username: '',
        serverName: 'Navidrome NAS',
        serverVersion: null,
        openSubsonic: false,
        extensions: [],
        lastError: 'Navidrome 适配器未注册',
      };
    }
    const cred = await this.vault.getCredential('navidrome');
    return prov.inspectConnection(cred);
  }

  /**
   * Resolves an ephemeral authenticated Navidrome cover URL strictly in-memory for immediate
   * local file caching into `covers/`. Never stored in SQLite or returned to renderer.
   */
  public async resolveNavidromeCoverArtUrl(coverArtId: string, size = 600): Promise<string | null> {
    const prov = this.providers.get('navidrome');
    if (!prov || !(prov instanceof NavidromeMusicProvider)) return null;
    const cred = await this.vault.getCredential('navidrome');
    return prov.buildEphemeralCoverArtUrl(coverArtId, cred, size);
  }

  public async runDiagnostics(): Promise<ProviderDiagnosticReport> {
    return runProviderDiagnostics({
      providerIds: this.priorityOrder,
      getProvider: (id) => this.providers.get(id),
      vault: this.vault,
      getAccountEpoch: (id) => this.store.getAccountEpoch(id),
      cooldowns: this.cooldowns,
    });
  }

  public async syncPlaylists(
    providerId: ProviderId
  ): Promise<{
    playlists: Playlist[];
    trackCount: number;
    removedPlaylists: number;
    routedToTrashTracks: number;
    account: ProviderAccountStatus;
  }> {
    const provider = this.getProvider(providerId);
    const cd = this.cooldowns.canRunRequest(providerId, 'explicit');
    if (!cd.allowed) {
      throw new Error(cd.reason || `${provider.displayName} 正在冷却保护中，请稍后重试`);
    }

    const epochStart = this.store.getAccountEpoch(providerId);
    const cred = await this.vault.getCredential(providerId);
    if (!cred) {
      throw new Error(`${provider.displayName} 尚未登录`);
    }

    const account = await provider.checkAccount(cred, epochStart);
    if (this.store.getAccountEpoch(providerId) !== epochStart) {
      throw new Error('账号状态已变更，同步任务已安全取消');
    }
    if (!account.loggedIn) {
      throw new Error(account.lastError || `${provider.displayName} 登录态已失效，请重新登录`);
    }

    let payloads;
    try {
      payloads = await provider.fetchUserPlaylists(cred);
      this.cooldowns.recordSuccess(providerId);
    } catch (err) {
      this.cooldowns.recordError(providerId, err);
      throw err;
    }

    // Crucial accountEpoch check AFTER network fetch, BEFORE persisting private playlists!
    if (this.store.getAccountEpoch(providerId) !== epochStart) {
      return { playlists: [], trackCount: 0, removedPlaylists: 0, routedToTrashTracks: 0, account };
    }

    const savedPlaylists: Playlist[] = [];
    let totalTracks = 0;
    const trashedTrackIds = new Set<string>();
    const activeTrackIds = new Set<string>();

    // Pass 1: Create/update playlist headers first so we can process active playlists BEFORE soft-deleted playlists
    const stagedPayloads: Array<{ payload: (typeof payloads)[number]; pl: Playlist }> = [];
    for (const payload of payloads) {
      if (this.store.getAccountEpoch(providerId) !== epochStart) {
        return { playlists: [], trackCount: 0, removedPlaylists: 0, routedToTrashTracks: 0, account };
      }
      const pl = this.store.createPlaylist({
        playlistId: payload.playlist.playlistId,
        name: payload.playlist.name,
        kind: 'provider_synced',
        provider: providerId,
        providerPlaylistId: payload.playlist.providerPlaylistId,
        description: payload.playlist.description,
        coverOverride: payload.playlist.coverOverride,
        isPrivate: payload.playlist.isPrivate,
      });
      stagedPayloads.push({ payload, pl });
    }

    // Active playlists first, deleted playlists second — tracks exclusive to deleted playlists never leak into All Songs!
    stagedPayloads.sort((a, b) => Number(Boolean(a.pl.deletedAt)) - Number(Boolean(b.pl.deletedAt)));

    for (const { payload, pl } of stagedPayloads) {
      if (this.store.getAccountEpoch(providerId) !== epochStart) {
        return { playlists: [], trackCount: 0, removedPlaylists: 0, routedToTrashTracks: 0, account };
      }

      const trackIds: string[] = [];
      let activeCountInPl = 0;
      for (const rawTrack of payload.tracks) {
        const existingTrack = Boolean(pl.deletedAt) ? this.store.getTrackById(rawTrack.trackId) : null;
        // Never let re-syncing a soft-deleted playlist silently delete a track the user explicitly
        // favorited (or already keeps active outside this provider's playlists)!
        const protectedActiveFavorite = Boolean(
          existingTrack && !existingTrack.deletedAt && existingTrack.isFavorite
        );
        const shouldRouteDeleted =
          Boolean(pl.deletedAt) && !activeTrackIds.has(rawTrack.trackId) && !protectedActiveFavorite;
        const saved = this.store.upsertTrack(
          shouldRouteDeleted
            ? { ...rawTrack, deletedAt: rawTrack.deletedAt ?? pl.deletedAt }
            : rawTrack
        );
        trackIds.push(saved.trackId);
        if (saved.deletedAt) {
          trashedTrackIds.add(saved.trackId);
        } else {
          activeTrackIds.add(saved.trackId);
          activeCountInPl += 1;
        }
      }
      this.store.replacePlaylistTracks(pl.playlistId, trackIds);
      totalTracks += activeCountInPl;
      savedPlaylists.push({ ...pl, trackCount: pl.deletedAt ? trackIds.length : activeCountInPl });
    }

    // Reconcile deletions: remove stale provider_synced playlists deleted on the remote platform
    let removedPlaylists = 0;
    if (this.store.getAccountEpoch(providerId) === epochStart && this.store.pruneRemovedProviderPlaylists) {
      const pruned = this.store.pruneRemovedProviderPlaylists(
        providerId,
        savedPlaylists.map((p) => p.playlistId)
      );
      removedPlaylists = pruned.removedPlaylists;
    }

    this.accountCache.set(providerId, account);
    return {
      playlists: savedPlaylists,
      trackCount: totalTracks,
      removedPlaylists,
      routedToTrashTracks: trashedTrackIds.size,
      account,
    };
  }

  public async search(
    query: string,
    targetProviders?: ProviderId[],
    requestKind: ProviderRequestKind = 'explicit'
  ): Promise<Track[]> {
    const cleanQuery = query.trim();
    if (!cleanQuery) return [];
    const list = Array.isArray(targetProviders)
      ? targetProviders.filter((id) => this.providers.has(id))
      : this.priorityOrder;
    if (list.length === 0) return [];

    const PER_PROVIDER_TIMEOUT_MS = 12_000;
    const perProvider = new Map<ProviderId, Track[]>();

    await Promise.all(
      list.map(async (pid) => {
        if (!this.cooldowns.canRunRequest(pid, requestKind).allowed) {
          return;
        }
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
          const provider = this.getProvider(pid);
          const cred = await this.vault.getCredential(pid);
          if (pid === 'navidrome' && !cred) return;
          const items = await Promise.race([
            provider.searchTracks(cleanQuery, cred, 15),
            new Promise<Array<Omit<Track, 'addedAt' | 'dedupeKey'>>>((resolve) => {
              timer = setTimeout(() => resolve([]), PER_PROVIDER_TIMEOUT_MS);
            }),
          ]);
          if (items.length > 0) {
            this.cooldowns.recordSuccess(pid);
          }
          const savedList: Track[] = [];
          for (const raw of items) {
            if (!raw?.trackId || !raw?.title) continue;
            // Cache online search candidates with inLibrary=false so they can be played,
            // queued, or favorited immediately without polluting the user's "全部歌曲" library.
            const saved = this.store.upsertTrack(raw, { inLibrary: false });
            savedList.push(saved);
          }
          perProvider.set(pid, savedList);
        } catch (err) {
          this.cooldowns.recordError(pid, err);
          // Single source outage never breaks aggregated search
        } finally {
          if (timer) clearTimeout(timer);
        }
      })
    );

    // Round-robin interleave across active providers so top rows showcase all logged-in platforms evenly.
    const interleaved: Track[] = [];
    const seen = new Set<string>();
    const maxLen = Math.max(0, ...list.map((pid) => perProvider.get(pid)?.length ?? 0));
    for (let idx = 0; idx < maxLen; idx += 1) {
      for (const pid of list) {
        const item = perProvider.get(pid)?.[idx];
        if (item && !seen.has(item.trackId)) {
          seen.add(item.trackId);
          interleaved.push(item);
        }
      }
    }
    return interleaved;
  }

  /** Returns true when at least one online music platform (excluding self-hosted Navidrome) has stored credentials. */
  public async hasAnyLoggedInOnlineProvider(): Promise<boolean> {
    for (const pid of this.priorityOrder) {
      if (pid === 'navidrome' || !this.providers.has(pid)) continue;
      if (await this.vault.getCredential(pid)) return true;
    }
    return false;
  }

  /** Snapshot of all provider account epochs to detect concurrent logout/re-login across async fetches. */
  public getAccountEpochSignature(): string {
    return this.priorityOrder.map((pid) => `${pid}:${this.store.getAccountEpoch(pid)}`).join('|');
  }

  /**
   * Hybrid Daily Recommendations Engine:
   * 1. Concurrently fetches official daily recommendations from every logged-in provider
   *    (NetEase / QQ / KuGou) with a strict 6.5s per-provider timeout & cooldown guard.
   * 2. For logged-in providers whose daily endpoint returns <4 hits (e.g. Qishui or throttled API),
   *    runs a lightweight taste-seeded artist discovery search using top library artists.
   * 3. Upserts every discovered online track strictly with `{ inLibrary: false }` so playback,
   *    queueing, cover hydration, and one-click ❤️ Favorite work immediately without EVER leaking
   *    unfavorited online discoveries into 「全部歌曲」!
   * 4. Fuses online discoveries (~60%) with library gems (~40%: rediscovery + favorites + mood)
   *    deterministically by `(dateKey, seed)`, falling back cleanly to 100% library curation offline.
   */
  public async fetchDailyRecommendations(options: {
    libraryTracks: readonly Track[];
    recentTrackIds?: readonly string[];
    dateKey?: string;
    seed?: number;
    hour?: number;
    limit?: number;
  }): Promise<DailyRecommendationsResult> {
    const now = new Date();
    const dateKey = options.dateKey || getLocalDateKey(now);
    const seed = normalizeDailySeed(options.seed);
    const hour = Number.isFinite(options.hour) ? options.hour! : now.getHours();
    const rawLimit = Number(options.limit ?? 20);
    const limit = Number.isFinite(rawLimit) ? Math.max(8, Math.min(30, Math.floor(rawLimit))) : 20;

    const seedArtists = extractDailySeedArtists(
      options.libraryTracks,
      options.recentTrackIds ?? [],
      dateKey,
      seed,
      4
    );
    const libraryTrackIdSet = new Set(options.libraryTracks.map((t) => t.trackId));
    const providerTagById: Record<string, string> = {
      netease: '网易云',
      kugou: '酷狗',
      qq: 'QQ 音乐',
      qishui: '汽水音乐',
    };

    const onlineCandidates: OnlineDailyRecommendationCandidate[] = [];
    const perProviderCandidates = new Map<ProviderId, OnlineDailyRecommendationCandidate[]>();
    const activeProviders = this.priorityOrder.filter((pid) => pid !== 'navidrome' && this.providers.has(pid));

    await Promise.all(
      activeProviders.map(async (pid, pIdx) => {
        if (!this.cooldowns.canRunRequest(pid, 'background').allowed) return;
        const epochStart = this.store.getAccountEpoch(pid);
        const cred = await this.vault.getCredential(pid);
        if (!cred || this.store.getAccountEpoch(pid) !== epochStart) return;
        const provider = this.getProvider(pid);
        const sourceTag = providerTagById[pid] || provider.displayName;
        const bucket: OnlineDailyRecommendationCandidate[] = [];

        // A. Official provider daily recommendations endpoint (if implemented)
        let stageAFailedOrTimedOut = false;
        if (typeof provider.fetchDailyRecommendations === 'function') {
          let timer: ReturnType<typeof setTimeout> | null = null;
          try {
            const TIMEOUT_SENTINEL = Symbol('daily_timeout');
            const raced = await Promise.race([
              provider.fetchDailyRecommendations(cred, 18),
              new Promise<typeof TIMEOUT_SENTINEL>((resolve) => {
                timer = setTimeout(() => resolve(TIMEOUT_SENTINEL), 4_500);
              }),
            ]);
            // Crucial accountEpoch guard AFTER network fetch, BEFORE persisting ephemeral tracks!
            if (this.store.getAccountEpoch(pid) !== epochStart) return;
            if (raced === TIMEOUT_SENTINEL) {
              stageAFailedOrTimedOut = true;
            } else {
              const hits = raced;
              if (hits.length > 0) this.cooldowns.recordSuccess(pid);
              for (const h of hits) {
                if (!h?.track?.trackId || !h.track.title || h.track.playability === 'unavailable') continue;
                if (this.store.hasTrackTombstone?.(h.track)) continue;
                const saved = this.store.upsertTrack(h.track, { inLibrary: false });
                if (saved.deletedAt || saved.playability === 'unavailable') continue;
                bucket.push({
                  track: saved,
                  reasonText: (h.reasonText || '').trim() || `${sourceTag}每日推荐`,
                  reasonKind: 'provider_daily',
                  sourceTag,
                });
              }
            }
          } catch (err) {
            stageAFailedOrTimedOut = true;
            this.cooldowns.recordError(pid, err);
          } finally {
            if (timer) clearTimeout(timer);
          }
        }

        if (this.store.getAccountEpoch(pid) !== epochStart) return;

        // B. Lightweight taste-seeded artist discovery if official daily returned <4 hits
        //    Skip immediately when Stage A timed out or errored so offline/blackhole networks never double-hang!
        if (
          !stageAFailedOrTimedOut &&
          bucket.length < 4 &&
          seedArtists.length > 0 &&
          this.cooldowns.canRunRequest(pid, 'background').allowed
        ) {
          const pickedArtist = seedArtists[(pIdx + seed) % seedArtists.length];
          let timer: ReturnType<typeof setTimeout> | null = null;
          try {
            const hits = await Promise.race([
              provider.searchTracks(pickedArtist, cred, 10),
              new Promise<Array<Omit<Track, 'addedAt' | 'dedupeKey'>>>((resolve) => {
                timer = setTimeout(() => resolve([]), 3_500);
              }),
            ]);
            if (this.store.getAccountEpoch(pid) !== epochStart) return;
            if (hits.length > 0) this.cooldowns.recordSuccess(pid);
            let added = 0;
            for (const raw of hits) {
              if (!raw?.trackId || !raw.title || raw.playability === 'unavailable') continue;
              if (libraryTrackIdSet.has(raw.trackId)) continue; // Surface genuine new discoveries!
              if (this.store.hasTrackTombstone?.(raw)) continue;
              const saved = this.store.upsertTrack(raw, { inLibrary: false });
              if (saved.deletedAt || saved.playability === 'unavailable') continue;
              bucket.push({
                track: saved,
                reasonText: `${sourceTag} · 偏爱歌手「${pickedArtist}」发现`,
                reasonKind: 'artist_discovery',
                sourceTag,
              });
              added += 1;
              if (added >= 6) break;
            }
          } catch (err) {
            this.cooldowns.recordError(pid, err);
          } finally {
            if (timer) clearTimeout(timer);
          }
        }

        if (this.store.getAccountEpoch(pid) !== epochStart) return;
        if (bucket.length > 0) {
          perProviderCandidates.set(pid, bucket);
        }
      })
    );

    // Interleave across logged-in platforms evenly before hybrid fusion
    const maxLen = Math.max(0, ...activeProviders.map((pid) => perProviderCandidates.get(pid)?.length ?? 0));
    for (let i = 0; i < maxLen; i++) {
      for (const pid of activeProviders) {
        const cand = perProviderCandidates.get(pid)?.[i];
        if (cand) onlineCandidates.push(cand);
      }
    }

    return buildHybridDailyRecommendations({
      dateKey,
      seed,
      hour,
      onlineCandidates,
      libraryTracks: options.libraryTracks,
      recentTrackIds: options.recentTrackIds,
      limit,
    });
  }

  /**
   * Read-only cover art lookup across NetEase / KuGou / QQ / Qishui / Navidrome.
   * Does NOT upsert search candidates into the user's library.
   */
  public async findCoverUrlForTrack(
    track: Pick<Track, 'title' | 'artist' | 'source' | 'providerMeta'>
  ): Promise<string | null> {
    // For Navidrome tracks with an explicit coverArtId, resolve an ephemeral URL strictly for immediate local caching.
    if (track.source === 'navidrome' && typeof track.providerMeta?.coverArtId === 'string' && track.providerMeta.coverArtId.trim()) {
      const ephemeral = await this.resolveNavidromeCoverArtUrl(track.providerMeta.coverArtId.trim(), 600);
      if (ephemeral) return ephemeral;
    }

    const rawTitle = (track.title || '').trim();
    if (!rawTitle) return null;
    const rawArtist = (track.artist || '').trim();
    const query = rawArtist && rawArtist !== '未知歌手' ? `${rawTitle} ${rawArtist}` : rawTitle;
    const norm = (s: string) =>
      (s || '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[\s\-_.,!?;:'"`~·•/\\|()（）[\]【】《》<>]+/g, '');
    const targetTitle = norm(rawTitle);
    const targetArtist = rawArtist && rawArtist !== '未知歌手' ? norm(rawArtist) : '';

    const preferredOrder: ProviderId[] = [];
    if (track.source !== 'local' && track.source !== 'mod' && this.providers.has(track.source)) {
      preferredOrder.push(track.source);
    }
    for (const pid of this.priorityOrder) {
      if (!preferredOrder.includes(pid) && this.providers.has(pid)) {
        preferredOrder.push(pid);
      }
    }

    for (const pid of preferredOrder) {
      if (!this.cooldowns.canRunRequest(pid, 'background').allowed) continue;
      try {
        const provider = this.getProvider(pid);
        const cred = await this.vault.getCredential(pid);
        if (pid === 'navidrome' && !cred) continue;
        const items = await provider.searchTracks(query, cred, 6);
        this.cooldowns.recordSuccess(pid);
        let bestUrl: string | null = null;
        let bestScore = -1;
        for (const item of items) {
          let url =
            (item.coverCacheKey && /^https?:\/\//i.test(item.coverCacheKey) ? item.coverCacheKey : null) ||
            (typeof item.providerMeta?.remoteCoverUrl === 'string' &&
            /^https?:\/\//i.test(item.providerMeta.remoteCoverUrl)
              ? item.providerMeta.remoteCoverUrl
              : null);
          if (!url && pid === 'navidrome' && typeof item.providerMeta?.coverArtId === 'string' && provider instanceof NavidromeMusicProvider) {
            url = provider.buildEphemeralCoverArtUrl(item.providerMeta.coverArtId, cred, 600);
          }
          if (!url) continue;
          const itTitle = norm(item.title);
          const itArtist = norm(item.artist);
          let score = 0;
          if (itTitle === targetTitle) score += 60;
          else if (itTitle.includes(targetTitle) || targetTitle.includes(itTitle)) score += 30;
          else continue;
          if (targetArtist) {
            if (itArtist === targetArtist) score += 40;
            else if (itArtist.includes(targetArtist) || targetArtist.includes(itArtist)) score += 20;
          }
          if (score > bestScore) {
            bestScore = score;
            bestUrl = url;
          }
        }
        if (bestUrl && bestScore >= 30) {
          return bestUrl;
        }
      } catch (err) {
        this.cooldowns.recordError(pid, err);
      }
    }
    return null;
  }

  public async resolveStream(
    trackId: string,
    options?: {
      preferLocalLossless?: boolean;
      crossSourceFallback?: boolean;
      preferredQuality?: 'max' | 'lossless' | 'high' | 'standard';
      requestKind?: ProviderRequestKind;
      perBatchTimeoutMs?: number;
      totalTimeoutMs?: number;
    }
  ): Promise<ProviderStreamResolution> {
    const track = this.store.getTrackById(trackId);
    if (!track) {
      return {
        trackId,
        provider: 'netease',
        url: null,
        playability: 'unavailable',
        reason: '曲目不存在',
        isTrial: false,
      };
    }

    // Local Lossless Priority Match (blueprint flagship feature!)
    if (
      options?.preferLocalLossless !== false &&
      track.source !== 'local' &&
      track.localLosslessMatchId
    ) {
      const localMatch = this.store.getTrackById(track.localLosslessMatchId);
      if (localMatch && localMatch.playability === 'playable' && localMatch.filePath) {
        return {
          trackId: localMatch.trackId,
          provider: track.source as ProviderId,
          url: `local-priority://${localMatch.trackId}`,
          playability: 'playable',
          reason: `已自动优先切换至本地无损版本 (${localMatch.audioSpec?.codec || 'LOCAL'})`,
          isTrial: false,
          audioSpec: localMatch.audioSpec,
        };
      }
    }

    if (track.source === 'local') {
      return {
        trackId: track.trackId,
        provider: 'netease',
        url: track.filePath,
        playability: track.playability,
        isTrial: false,
        audioSpec: track.audioSpec,
      };
    }

    const providerId = track.source as ProviderId;
    const reqKind: ProviderRequestKind = options?.requestKind ?? 'explicit';

    if (!this.providers.has(providerId)) {
      return {
        trackId,
        provider: providerId,
        url: null,
        playability: 'unavailable',
        reason: `音源适配器 ${providerId} 未启用`,
        isTrial: false,
      };
    }

    const cooldownCheck = this.cooldowns.canRunRequest(providerId, reqKind);
    if (!cooldownCheck.allowed) {
      // NEVER taint persisted track.playability on cooldown / rate limit!
      return {
        trackId,
        provider: providerId,
        url: null,
        playability: 'unavailable',
        reason: cooldownCheck.reason || '平台冷却保护中，请稍后重试',
        isTrial: false,
      };
    }

    const provider = this.getProvider(providerId);
    const epochBefore = this.store.getAccountEpoch(providerId);
    const cred = await this.vault.getCredential(providerId);

    let res: ProviderStreamResolution;
    try {
      res = await provider.resolveStream(track.nativeId, cred, {
        ...(track.providerMeta ?? {}),
        title: track.title,
        artist: track.artist,
        album: track.album,
        durationMs: track.durationMs,
        preferredQuality: options?.preferredQuality ?? 'max',
      });
      if (res.url && res.playability === 'playable') {
        this.cooldowns.recordSuccess(providerId);
      }
    } catch (err) {
      this.cooldowns.recordError(providerId, err);
      const msg = err instanceof Error ? err.message : String(err);
      // T4.1 Hard Gate: Transient network/HTTP errors MUST NEVER pollute local SQLite playability cache!
      return {
        trackId,
        provider: providerId,
        url: null,
        playability: 'unavailable',
        reason: `网络临时波动（不覆盖本地可播缓存）：${msg}`,
        isTrial: false,
      };
    }

    if (this.store.getAccountEpoch(providerId) !== epochBefore) {
      return {
        trackId,
        provider: providerId,
        url: null,
        playability: 'unavailable',
        reason: '账号已退出，播放请求已中止',
        isTrial: false,
      };
    }

    // Only persist playability changes when NOT caused by a transient network/upstream fault!
    const transientReason = isTransientProviderError(res.reason ?? '');
    if (
      !transientReason &&
      (res.playability !== track.playability || res.reason !== track.playabilityReason)
    ) {
      // Preserve existing in_library flag without leaking un-favorited search hits into 全部歌曲
      this.store.upsertTrack(
        {
          ...track,
          playability: res.playability,
          playabilityReason: res.reason ?? null,
          externalUrl: res.externalUrl ?? track.externalUrl,
        },
        { inLibrary: false }
      );
    }

    // T4.1 Cross-Source Counterpart Fallback:
    // Local lossless first, then strictly public-metadata-only query across user's OTHER authorized providers.
    if (!res.url || res.isTrial || res.playability !== 'playable') {
      const authorized = await this.getAuthorizedProviders();
      const alt = await findCrossSourceCounterpart({
        track,
        failedProviderId: providerId,
        failedResolution: res,
        authorizedProviders: authorized,
        getProvider: (id) => this.providers.get(id),
        vault: this.vault,
        cooldowns: this.cooldowns,
        listLibraryTracks: this.store.listTracks ? (f) => this.store.listTracks!(f) : undefined,
        getTrackById: (id) => this.store.getTrackById(id),
        isVipProvider: (id) => Boolean(this.accountCache.get(id)?.isVip),
        priorityOrder: this.priorityOrder,
        perBatchTimeoutMs: options?.perBatchTimeoutMs,
        totalTimeoutMs: options?.totalTimeoutMs,
        allowOnlineCrossSource: options?.crossSourceFallback !== false,
      });
      if (alt) {
        return alt;
      }
    }

    return res;
  }

  public async findPlayableAlternatives(trackId: string): Promise<PlayableAlternativesResult> {
    const track = this.store.getTrackById(trackId);
    if (!track) {
      return {
        sourceTrack: {
          trackId,
          source: 'netease',
          nativeId: trackId,
          filePath: null,
          contentFingerprint: null,
          dedupeKey: trackId,
          title: '未知曲目',
          artist: '未知歌手',
          album: '',
          discNumber: 1,
          trackNumber: 1,
          durationMs: 0,
          audioSpec: { codec: 'UNKNOWN', bitrate: 0, sampleRate: 0, bitDepth: 16, lossless: false },
          coverCacheKey: null,
          lyricRef: null,
          playability: 'unavailable',
          playabilityReason: '曲目不存在',
          isFavorite: false,
          addedAt: new Date().toISOString(),
        },
        sourceProviderName: '未知平台',
        searchedSources: [],
        candidates: [],
      };
    }

    const sourceProviderId: ProviderId =
      track.source !== 'local' && this.providers.has(track.source as ProviderId)
        ? (track.source as ProviderId)
        : this.priorityOrder[0] || 'netease';

    const authorized = await this.getAuthorizedProviders();
    // Ensure VIP status cache is hydrated for authorized providers when not yet checked
    await Promise.all(
      authorized
        .filter((pid) => !this.accountCache.has(pid))
        .map((pid) => this.checkSession(pid).catch(() => null))
    );

    return findPlayableAlternatives({
      track,
      sourceProviderId,
      authorizedProviders: authorized,
      getProvider: (id) => this.providers.get(id),
      vault: this.vault,
      cooldowns: this.cooldowns,
      listLibraryTracks: this.store.listTracks ? (f) => this.store.listTracks!(f) : undefined,
      upsertTrack: (raw) => this.store.upsertTrack(raw, { inLibrary: false }),
      isVipProvider: (id) => Boolean(this.accountCache.get(id)?.isVip),
      priorityOrder: this.priorityOrder,
    });
  }

  public async fetchLyrics(trackId: string): Promise<ParsedLyrics | null> {
    const track = this.store.getTrackById(trackId);
    if (!track || track.source === 'local') return null;
    const providerId = track.source as ProviderId;
    if (!this.providers.has(providerId)) return null;
    if (!this.cooldowns.canRunRequest(providerId, 'background').allowed) return null;
    const provider = this.getProvider(providerId);
    const cred = await this.vault.getCredential(providerId);
    try {
      const lyrics = await provider.fetchLyrics(track.nativeId, cred, {
        title: track.title,
        artist: track.artist,
        album: track.album,
        durationMs: track.durationMs,
        meta: track.providerMeta,
      });
      this.cooldowns.recordSuccess(providerId);
      return lyrics;
    } catch (err) {
      this.cooldowns.recordError(providerId, err);
      return null;
    }
  }

  /**
   * Cross-Source Verbatim Auto-Complementation Engine (True-Sync Engine v1.0):
   * Read-only concurrent lookup across KuGou KRC, NetEase YRC, and QQ QRC for ANY track
   * (local lossless, Navidrome NAS, or online track lacking verbatim word timings).
   * Enforces strict anti-mismatch gating:
   * - Normalized title match & primary artist overlap (or exact title when artist unknown)
   * - Zero version-flavor mismatch (Live / Remix / Instrumental / Acoustic / Cover)
   * - Strict duration delta `|candidateDurationMs - targetDurationMs| <= 2200ms`
   * - Verified verbatim word-timing payload (`krc` / `yrc` / `qrc`)
   */
  public async findVerbatimLyricsForTrack(target: {
    title: string;
    artist?: string;
    album?: string;
    durationMs?: number;
    excludeProvider?: ProviderId;
    neteaseId?: string;
    qqId?: string;
  }): Promise<ParsedLyrics | null> {
    let rawTitle = (target.title || '').trim();
    if (!rawTitle) return null;
    let rawArtist = (target.artist || '').trim();
    const isUnknownArtist = (a: string) => !a || a === '未知歌手' || /^<?unknown>?$/i.test(a);
    if (isUnknownArtist(rawArtist)) {
      // Split common "Artist - Title" or "Artist-Title" local filenames when ID3 artist is missing/<unknown>
      const dashMatch = /^(.{1,40}?)\s*[-–—]\s*(.{1,100})$/.exec(rawTitle);
      if (dashMatch && !/^\d{1,3}$/.test(dashMatch[1].trim())) {
        rawArtist = dashMatch[1].trim();
        rawTitle = dashMatch[2].trim();
      } else {
        rawArtist = '';
      }
    }
    const hasKnownArtist = !isUnknownArtist(rawArtist);
    const targetDurMs = Number.isFinite(target.durationMs) && (target.durationMs ?? 0) > 1000 ? target.durationMs! : 0;

    const norm = (s: string) =>
      (s || '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/\([^)]*\)|\[[^\]]*\]|（[^）]*）|【[^】]*】/g, ' ')
        .replace(/[\s\-_.,!?;:'"`~·•/\\|《》<>]+/g, '')
        .trim();

    const flavorRe = {
      live: /\b(?:live|concert|unplugged|tour)\b|现场版?|演唱会|音乐会/i,
      remix: /\b(?:remix|dj|mashup|sped\s*up|slowed|nightcore)\b|dj版|dj\s*版|djah|电音版?|加速版?|降调版?|慢速版?|蹦迪/i,
      instrumental: /\b(?:instrumental|karaoke|off\s*vocal|inst\.?)\b|纯音乐|伴奏版?|无人声/i,
      acoustic: /\b(?:acoustic|stripped)\b|弹唱版?|木吉他|不插电/i,
      cover: /(?:\(|（|\[|【)\s*(?:cover|翻唱版?|原唱)\s*(?:\)|）|\]|】)|\bcover\b|翻唱版|原唱\s*[:：]/i,
      variant: /合唱版|女生版|男生版|粤语版|英文版|日文版|国语版|戏腔版|唢呐版|钢琴版/i,
    };
    const stripCopyright = (s: string) =>
      s.replace(/(?:未经)?著作权人许可[^。\n]*|不得翻唱[^。\n]*|翻录或使用|版权所有[^。\n]*/g, ' ');
    const flavorSig = (s: string) => {
      const cleaned = stripCopyright(s);
      return (Object.keys(flavorRe) as Array<keyof typeof flavorRe>)
        .filter((k) => flavorRe[k].test(cleaned))
        .join(',');
    };

    const targetTitleNorm = norm(rawTitle);
    const targetArtistNorm = hasKnownArtist ? norm(rawArtist) : '';
    const targetPrimaryArtist = hasKnownArtist
      ? norm(rawArtist.split(/[/,&、，]|feat\.?/i)[0] || rawArtist)
      : '';
    const targetFlavor = flavorSig(`${rawTitle} ${target.album ?? ''}`);
    // Include artist when validating decoded lyric headers (so e.g. "DJ Snake" isn't misread as Remix!)
    const targetHeaderFlavorParts = new Set(
      flavorSig(`${rawTitle} ${hasKnownArtist ? rawArtist : ''} ${target.album ?? ''}`)
        .split(',')
        .filter(Boolean)
    );
    if (!targetTitleNorm) return null;

    const hasDecodedHeaderFlavorConflict = (res: ParsedLyrics | null): boolean => {
      if (!res?.raw) return false;
      let rawText = res.raw;
      try {
        const b = JSON.parse(res.raw) as { primary?: string };
        if (typeof b.primary === 'string') rawText = b.primary;
      } catch {
        // plain string
      }
      const headerSample = stripCopyright(
        rawText
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line && !/^\[(?:id|ar|ti|al|by|hash|sign|qq|total|offset|language|kuwo|ver):/i.test(line))
          .slice(0, 6)
          .map((line) =>
            line
              .replace(/^\[\d+,\d+\]/, '')
              .replace(/^\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/, '')
              .replace(/<\d+,\d+,\d+>/g, '')
              .replace(/\(\d+,\d+(?:,\d+)?\)/g, '')
              .trim()
          )
          .filter(Boolean)
          .join(' ')
      );
      if (!headerSample.trim()) return false;
      const lyricFlavor = flavorSig(headerSample);
      if (!lyricFlavor) return false;
      for (const f of lyricFlavor.split(',')) {
        if (!targetHeaderFlavorParts.has(f)) return true;
      }
      return false;
    };

    const isStrictMatch = (cand: { title?: string; artist?: string; album?: string; durationMs?: number }): boolean => {
      const cTitleNorm = norm(cand.title || '');
      if (!cTitleNorm) return false;
      const titleExact = cTitleNorm === targetTitleNorm;
      const titleContains =
        !titleExact &&
        Math.min(cTitleNorm.length, targetTitleNorm.length) >= 2 &&
        (cTitleNorm.includes(targetTitleNorm) || targetTitleNorm.includes(cTitleNorm));
      if (!titleExact && !titleContains) return false;

      // Reject version flavor mismatch (e.g. Live vs Studio, Remix vs Original, 弹唱版 vs Studio)
      if (flavorSig(`${cand.title ?? ''} ${cand.album ?? ''}`) !== targetFlavor) {
        return false;
      }

      // Duration gate: strict |Δduration| <= 2200ms whenever both durations are known
      const cDur = Number(cand.durationMs) || 0;
      if (targetDurMs > 1000 && cDur > 1000 && Math.abs(cDur - targetDurMs) > 2200) {
        return false;
      }

      if (hasKnownArtist) {
        const cArtistNorm = norm(cand.artist || '');
        if (!cArtistNorm) return false;
        const artistOk =
          cArtistNorm === targetArtistNorm ||
          cArtistNorm.includes(targetPrimaryArtist) ||
          targetArtistNorm.includes(cArtistNorm);
        if (!artistOk) return false;
      } else if (!titleExact) {
        return false;
      }

      return true;
    };

    const hasRawVerbatimPayload = (res: ParsedLyrics | null): boolean => {
      if (!res?.raw) return false;
      try {
        const b = JSON.parse(res.raw) as { primary?: string; hintFormat?: string };
        const p = String(b.primary || '');
        if (b.hintFormat === 'ttml' && /<span\b[^>]*\bbegin=/i.test(p)) return true;
        if (b.hintFormat === 'krc' || /^\[\d+,\d+\]<\d+,\d+,\d+>/m.test(p)) return true;
        if (b.hintFormat === 'yrc' || /^\[\d+,\d+\]\(\d+,\d+,\d+\)/m.test(p)) return true;
        if (b.hintFormat === 'qrc' || /^\[\d+,\d+\].*?\(\d+,\d+\)/m.test(p)) return true;
        return false;
      } catch {
        return false;
      }
    };

    const query = hasKnownArtist ? `${rawTitle} ${rawArtist}` : rawTitle;
    const sources: ProviderId[] = (['kugou', 'netease', 'qq'] as ProviderId[]).filter(
      (pid) => this.providers.has(pid) && pid !== target.excludeProvider
    );

    const searchOneProvider = async (pid: ProviderId): Promise<{ priority: number; result: ParsedLyrics } | null> => {
      if (!this.cooldowns.canRunRequest(pid, 'background').allowed) return null;
      const provider = this.getProvider(pid);
      const cred = await this.vault.getCredential(pid);

      // 1-hop direct KuGou official lyrics.kugou.com KRC search (strictly passes durationMs & album for flavor gate!)
      const directKugouPromise: Promise<{ priority: number; result: ParsedLyrics } | null> =
        pid === 'kugou'
          ? (async () => {
              try {
                const direct = await provider.fetchLyrics('', cred, {
                  title: rawTitle,
                  artist: hasKnownArtist ? rawArtist : undefined,
                  album: target.album,
                  durationMs: targetDurMs,
                });
                if (direct && hasRawVerbatimPayload(direct) && !hasDecodedHeaderFlavorConflict(direct)) {
                  this.cooldowns.recordSuccess(pid);
                  return { priority: 2.5, result: direct };
                }
              } catch {
                // Non-fatal; searchTracks path still runs
              }
              return null;
            })()
          : Promise.resolve(null);

      // Primary path: search tracks first so we strictly verify durationMs <= 2200ms & flavor!
      const strictSearchPromise: Promise<{ priority: number; result: ParsedLyrics } | null> = (async () => {
        try {
          const candidates = await provider.searchTracks(query, cred, 8);
          let amllAttempted = false;
          for (const cand of candidates) {
            if (!isStrictMatch(cand)) continue;
            // Race AMLL TTML (at most once per provider, tight 1.4s timeout) IN PARALLEL with native provider fetch
            // so unreachable CDN mirrors NEVER add sequential latency to YRC/QRC/KRC retrieval!
            const amllPromise =
              !amllAttempted && (pid === 'netease' || pid === 'qq')
                ? ((amllAttempted = true),
                  fetchAmllTtmlLyricsForTrack({
                    title: cand.title || rawTitle,
                    artist: cand.artist || rawArtist,
                    album: cand.album || target.album,
                    durationMs: cand.durationMs || targetDurMs,
                    neteaseId: pid === 'netease' ? cand.nativeId : undefined,
                    qqId: pid === 'qq' ? cand.nativeId : undefined,
                    timeoutMs: 1400,
                  }).catch(() => null))
                : Promise.resolve(null);
            const [fetched, amllCandidate] = await Promise.all([
              provider.fetchLyrics(cand.nativeId, cred, {
                title: cand.title,
                artist: cand.artist,
                album: cand.album,
                durationMs: cand.durationMs || targetDurMs,
                meta: cand.providerMeta,
              }),
              amllPromise,
            ]);
            if (amllCandidate && hasRawVerbatimPayload(amllCandidate) && !hasDecodedHeaderFlavorConflict(amllCandidate)) {
              return { priority: 4, result: amllCandidate };
            }
            if (fetched && hasRawVerbatimPayload(fetched) && !hasDecodedHeaderFlavorConflict(fetched)) {
              this.cooldowns.recordSuccess(pid);
              const priority = pid === 'kugou' ? 3 : pid === 'netease' ? 2 : 1;
              return { priority, result: fetched };
            }
          }
        } catch (err) {
          this.cooldowns.recordError(pid, err);
        }
        return null;
      })();

      const [strictHit, directHit] = await Promise.all([strictSearchPromise, directKugouPromise]);
      return strictHit ?? directHit;
    };

    // Optional direct AMLL TTML lookup when caller already provides NetEase/QQ native IDs
    const directAmllPromise: Promise<{ priority: number; result: ParsedLyrics } | null> =
      target.neteaseId || target.qqId
        ? fetchAmllTtmlLyricsForTrack({
            title: rawTitle,
            artist: hasKnownArtist ? rawArtist : undefined,
            album: target.album,
            durationMs: targetDurMs,
            neteaseId: target.neteaseId,
            qqId: target.qqId,
            timeoutMs: 2400,
          })
            .then((res) =>
              res && hasRawVerbatimPayload(res) && !hasDecodedHeaderFlavorConflict(res)
                ? { priority: 4, result: res }
                : null
            )
            .catch(() => null)
        : Promise.resolve(null);

    // Bounded concurrent cross-source search (AMLL TTML -> KuGou KRC -> NetEase YRC -> QQ QRC, 5.5s budget)
    let lyricSearchTimer: ReturnType<typeof setTimeout> | null = null;
    const settled = await Promise.race([
      Promise.all([directAmllPromise, ...sources.map((pid) => searchOneProvider(pid))]),
      new Promise<Array<{ priority: number; result: ParsedLyrics } | null>>((resolve) => {
        lyricSearchTimer = setTimeout(() => resolve([]), 5500);
      }),
    ]).finally(() => {
      if (lyricSearchTimer) clearTimeout(lyricSearchTimer);
    });

    const hits = settled
      .filter((x): x is { priority: number; result: ParsedLyrics } => Boolean(x))
      .sort((a, b) => b.priority - a.priority);

    return hits[0]?.result ?? null;
  }

  /**
   * General online lyrics matcher (verbatim KRC/YRC/QRC preferred, synced LRC fallback)
   * used by Android local tracks & manual "联网匹配歌词" action.
   * Enforces strict duration & version-flavor gating so studio tracks NEVER match DJ/Remix/Live editions.
   */
  public async findOnlineLyricsForTrack(target: {
    title: string;
    artist?: string;
    album?: string;
    durationMs?: number;
  }): Promise<ParsedLyrics | null> {
    const verbatim = await this.findVerbatimLyricsForTrack(target);
    if (verbatim) return verbatim;

    let rawTitle = (target.title || '').trim();
    if (!rawTitle) return null;
    let rawArtist = (target.artist || '').trim();
    if (!rawArtist || rawArtist === '未知歌手' || /^<?unknown>?$/i.test(rawArtist)) {
      const dashMatch = /^(.{1,40}?)\s*[-–—]\s*(.{1,100})$/.exec(rawTitle);
      if (dashMatch && !/^\d{1,3}$/.test(dashMatch[1].trim())) {
        rawArtist = dashMatch[1].trim();
        rawTitle = dashMatch[2].trim();
      } else {
        rawArtist = '';
      }
    }
    const targetDurMs = Number.isFinite(target.durationMs) && (target.durationMs ?? 0) > 1000 ? target.durationMs! : 0;

    const norm = (s: string) =>
      (s || '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/\([^)]*\)|\[[^\]]*\]|（[^）]*）|【[^】]*】/g, ' ')
        .replace(/[\s\-_.,!?;:'"`~·•/\\|《》<>]+/g, '')
        .trim();
    const flavorRe = {
      live: /\b(?:live|concert|unplugged|tour)\b|现场版?|演唱会|音乐会/i,
      remix: /\b(?:remix|dj|mashup|sped\s*up|slowed|nightcore)\b|dj版|dj\s*版|djah|电音版?|加速版?|降调版?|慢速版?|蹦迪/i,
      instrumental: /\b(?:instrumental|karaoke|off\s*vocal|inst\.?)\b|纯音乐|伴奏版?|无人声/i,
      acoustic: /\b(?:acoustic|stripped)\b|弹唱版?|木吉他|不插电/i,
      cover: /(?:\(|（|\[|【)\s*(?:cover|翻唱版?|原唱)\s*(?:\)|）|\]|】)|\bcover\b|翻唱版|原唱\s*[:：]/i,
      variant: /合唱版|女生版|男生版|粤语版|英文版|日文版|国语版|戏腔版|唢呐版|钢琴版/i,
    };
    const stripCopyright = (s: string) =>
      s.replace(/(?:未经)?著作权人许可[^。\n]*|不得翻唱[^。\n]*|翻录或使用|版权所有[^。\n]*/g, ' ');
    const flavorSig = (s: string) => {
      const cleaned = stripCopyright(s);
      return (Object.keys(flavorRe) as Array<keyof typeof flavorRe>)
        .filter((k) => flavorRe[k].test(cleaned))
        .join(',');
    };

    const targetTitleNorm = norm(rawTitle);
    const targetArtistNorm = rawArtist ? norm(rawArtist) : '';
    const targetPrimaryArtist = rawArtist
      ? norm(rawArtist.split(/[/,&、，]|feat\.?/i)[0] || rawArtist)
      : '';
    const targetFlavor = flavorSig(`${rawTitle} ${target.album ?? ''}`);
    const targetHeaderFlavorParts = new Set(
      flavorSig(`${rawTitle} ${rawArtist} ${target.album ?? ''}`)
        .split(',')
        .filter(Boolean)
    );

    const hasHeaderFlavorConflict = (res: ParsedLyrics | null): boolean => {
      if (!res?.raw) return false;
      let rawText = res.raw;
      try {
        const b = JSON.parse(res.raw) as { primary?: string };
        if (typeof b.primary === 'string') rawText = b.primary;
      } catch {
        // plain string
      }
      const headerSample = stripCopyright(
        rawText
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line && !/^\[(?:id|ar|ti|al|by|hash|sign|qq|total|offset|language|kuwo|ver):/i.test(line))
          .slice(0, 6)
          .map((line) =>
            line
              .replace(/^\[\d+,\d+\]/, '')
              .replace(/^\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/, '')
              .replace(/<\d+,\d+,\d+>/g, '')
              .replace(/\(\d+,\d+(?:,\d+)?\)/g, '')
              .trim()
          )
          .filter(Boolean)
          .join(' ')
      );
      if (!headerSample.trim()) return false;
      const lyricFlavor = flavorSig(headerSample);
      if (!lyricFlavor) return false;
      for (const f of lyricFlavor.split(',')) {
        if (!targetHeaderFlavorParts.has(f)) return true;
      }
      return false;
    };

    // 1. Direct KuGou lyrics API (strictly passes album + durationMs so wrong DJ/Remix versions are rejected!)
    if (this.providers.has('kugou') && this.cooldowns.canRunRequest('kugou', 'background').allowed) {
      try {
        const provider = this.getProvider('kugou');
        const cred = await this.vault.getCredential('kugou');
        const fetched = await provider.fetchLyrics('', cred, {
          title: rawTitle,
          artist: rawArtist || undefined,
          album: target.album,
          durationMs: targetDurMs,
        });
        if (fetched?.raw && !hasHeaderFlavorConflict(fetched)) {
          this.cooldowns.recordSuccess('kugou');
          return fetched;
        }
      } catch (err) {
        this.cooldowns.recordError('kugou', err);
      }
    }

    // 2. QQ Music & NetEase search fallback — strictly match version flavor & duration (closest |Δdur| <= 2500ms first)
    const strippedTitle = rawTitle.replace(/\([^)]*\)|\[[^\]]*\]|（[^）]*）|【[^】]*】/g, ' ').replace(/\s+/g, ' ').trim();
    const query = rawArtist
      ? `${strippedTitle || rawTitle} ${rawArtist}`
      : rawTitle;
    const providerOrder: ProviderId[] = ['qq', 'netease'];
    let bestHit: { deltaMs: number; result: ParsedLyrics } | null = null;

    for (const pid of providerOrder) {
      if (!this.providers.has(pid) || !this.cooldowns.canRunRequest(pid, 'background').allowed) continue;
      try {
        const provider = this.getProvider(pid);
        const cred = await this.vault.getCredential(pid);
        const candidates = await provider.searchTracks(query, cred, 8);
        const scored = candidates
          .map((c) => {
            const cTitleNorm = norm(c.title || '');
            if (!cTitleNorm) return null;
            const titleOk =
              cTitleNorm === targetTitleNorm ||
              (Math.min(cTitleNorm.length, targetTitleNorm.length) >= 2 &&
                (cTitleNorm.includes(targetTitleNorm) || targetTitleNorm.includes(cTitleNorm)));
            if (!titleOk) return null;
            if (flavorSig(`${c.title ?? ''} ${c.album ?? ''}`) !== targetFlavor) return null;
            if (targetArtistNorm) {
              const cArtistNorm = norm(c.artist || '');
              const artistOk =
                cArtistNorm === targetArtistNorm ||
                cArtistNorm.includes(targetPrimaryArtist) ||
                targetArtistNorm.includes(cArtistNorm);
              if (!artistOk) return null;
            }
            const cDur = Number(c.durationMs) || 0;
            const deltaMs = targetDurMs > 1000 && cDur > 1000 ? Math.abs(cDur - targetDurMs) : 1500;
            if (targetDurMs > 1000 && cDur > 1000 && deltaMs > 3200) return null;
            return { cand: c, deltaMs };
          })
          .filter((x): x is { cand: (typeof candidates)[number]; deltaMs: number } => Boolean(x))
          .sort((a, b) => a.deltaMs - b.deltaMs);

        for (const item of scored.slice(0, 2)) {
          const fetched = await provider.fetchLyrics(item.cand.nativeId, cred, {
            title: item.cand.title,
            artist: item.cand.artist,
            album: item.cand.album,
            durationMs: item.cand.durationMs || targetDurMs,
            meta: item.cand.providerMeta,
          });
          if (fetched?.raw && !hasHeaderFlavorConflict(fetched)) {
            this.cooldowns.recordSuccess(pid);
            if (!bestHit || item.deltaMs < bestHit.deltaMs) {
              bestHit = { deltaMs: item.deltaMs, result: fetched };
            }
            if (item.deltaMs <= 1200) return fetched;
            break;
          }
        }
      } catch (err) {
        this.cooldowns.recordError(pid, err);
      }
    }
    return bestHit?.result ?? null;
  }

  /**
   * Zero-residue logout:
   * 1. Bumps accountEpoch (aborts all in-flight sync/stream callbacks)
   * 2. Deletes DPAPI encrypted credential
   * 3. Clears Electron isolated Session Partition cookies & cache
   * 4. Purges all private/synced playlists & provider tracks from SQLite
   */
  public async logout(providerId: ProviderId): Promise<{
    accountEpoch: number;
    purgedPlaylists: number;
    purgedTracks: number;
  }> {
    const purged = this.store.purgeProviderData(providerId);
    await this.vault.deleteCredential(providerId);
    await this.vault.clearSessionPartition(providerId);
    this.accountCache.delete(providerId);
    this.cooldowns.clear(providerId);
    return purged;
  }
}
