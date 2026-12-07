// SPDX-License-Identifier: GPL-3.0-only

import {
  type NavidromeConnectionStatus,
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
import { NavidromeMusicProvider } from './navidrome.js';
import { isTransientProviderError, ProviderCooldownManager, type ProviderRequestKind } from './cooldown.js';
import { findCrossSourceCounterpart, findPlayableAlternatives } from './counterparts.js';
import { runProviderDiagnostics } from './diagnostics.js';

export const PROVIDER_PRIORITY_ORDER: ProviderId[] = ['netease', 'kugou', 'qq', 'qishui'];

export interface ProviderLibraryStore {
  getAccountEpoch(provider: ProviderId): number;
  bumpAccountEpoch(provider: ProviderId): number;
  getTrackById(trackId: string): Track | null;
  listTracks?(filter?: { search?: string }): { tracks: Track[]; total: number };
  upsertTrack(track: Omit<Track, 'addedAt' | 'dedupeKey'>): Track;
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
        const shouldRouteDeleted = Boolean(pl.deletedAt) && !activeTrackIds.has(rawTrack.trackId);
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
    const list =
      targetProviders && targetProviders.length > 0
        ? targetProviders.filter((id) => this.providers.has(id))
        : this.priorityOrder;
    const all: Track[] = [];
    await Promise.all(
      list.map(async (pid) => {
        if (!this.cooldowns.canRunRequest(pid, requestKind).allowed) {
          return;
        }
        try {
          const provider = this.getProvider(pid);
          const cred = await this.vault.getCredential(pid);
          if (pid === 'navidrome' && !cred) return;
          const items = await provider.searchTracks(query, cred, 15);
          this.cooldowns.recordSuccess(pid);
          for (const raw of items) {
            const saved = this.store.upsertTrack(raw);
            all.push(saved);
          }
        } catch (err) {
          this.cooldowns.recordError(pid, err);
          // Single source outage never breaks aggregated search
        }
      })
    );
    return all;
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
    if (track.source !== 'local' && this.providers.has(track.source)) {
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
          reason: `已自动优先切换至本地无损版本 (${localMatch.audioSpec.codec})`,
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
      this.store.upsertTrack({
        ...track,
        playability: res.playability,
        playabilityReason: res.reason ?? null,
        externalUrl: res.externalUrl ?? track.externalUrl,
      });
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
      upsertTrack: (raw) => this.store.upsertTrack(raw),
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
