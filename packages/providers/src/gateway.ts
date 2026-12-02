import {
  buildCrossPlatformMergeKey,
  type ParsedLyrics,
  type Playlist,
  type ProviderAccountStatus,
  type ProviderId,
  type ProviderStreamResolution,
  type Track,
} from '@meloharbor/shared';
import type { CredentialVaultPort, MusicProvider } from './types.js';
import { NeteaseMusicProvider } from './netease.js';
import { KugouMusicProvider } from './kugou.js';
import { QQMusicProvider } from './qq.js';
import { QishuiMusicProvider } from './qishui.js';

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
  purgeProviderData(provider: ProviderId): {
    accountEpoch: number;
    purgedPlaylists: number;
    purgedTracks: number;
  };
}

export class ProviderGateway {
  private readonly providers = new Map<ProviderId, MusicProvider>();
  private readonly vault: CredentialVaultPort;
  private readonly store: ProviderLibraryStore;
  private accountCache = new Map<ProviderId, ProviderAccountStatus>();

  constructor(
    vault: CredentialVaultPort,
    store: ProviderLibraryStore,
    customProviders?: Partial<Record<ProviderId, MusicProvider>>
  ) {
    this.vault = vault;
    this.store = store;
    this.providers.set('netease', customProviders?.netease ?? new NeteaseMusicProvider());
    this.providers.set('kugou', customProviders?.kugou ?? new KugouMusicProvider());
    this.providers.set('qq', customProviders?.qq ?? new QQMusicProvider());
    this.providers.set('qishui', customProviders?.qishui ?? new QishuiMusicProvider());
  }

  public async getAuthorizedProviders(): Promise<ProviderId[]> {
    const authorized: ProviderId[] = [];
    for (const id of PROVIDER_PRIORITY_ORDER) {
      try {
        const cred = await this.vault.getCredential(id);
        const hasCookie = Boolean(cred?.cookieHeader && cred.cookieHeader.trim().length > 4);
        const hasToken = Boolean(cred?.token && cred.token.trim().length > 4);
        if (hasCookie || hasToken) {
          authorized.push(id);
        }
      } catch {
        // Ignore transient vault error for single provider
      }
    }
    return authorized;
  }

  public getProvider(id: ProviderId): MusicProvider {
    const p = this.providers.get(id);
    if (!p) throw new Error(`Unknown provider: ${id}`);
    return p;
  }

  public async getAllAccountStatuses(): Promise<ProviderAccountStatus[]> {
    const results: ProviderAccountStatus[] = [];
    for (const id of PROVIDER_PRIORITY_ORDER) {
      results.push(await this.checkSession(id));
    }
    return results;
  }

  public async checkSession(providerId: ProviderId): Promise<ProviderAccountStatus> {
    const provider = this.getProvider(providerId);
    const epochBefore = this.store.getAccountEpoch(providerId);
    const cred = await this.vault.getCredential(providerId);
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

    this.accountCache.set(providerId, status);
    return status;
  }

  public async syncPlaylists(
    providerId: ProviderId
  ): Promise<{ playlists: Playlist[]; trackCount: number; account: ProviderAccountStatus }> {
    const provider = this.getProvider(providerId);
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

    const payloads = await provider.fetchUserPlaylists(cred);

    // Crucial accountEpoch check AFTER network fetch, BEFORE persisting private playlists!
    if (this.store.getAccountEpoch(providerId) !== epochStart) {
      return { playlists: [], trackCount: 0, account };
    }

    const savedPlaylists: Playlist[] = [];
    let totalTracks = 0;

    for (const payload of payloads) {
      if (this.store.getAccountEpoch(providerId) !== epochStart) {
        return { playlists: [], trackCount: 0, account };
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

      const trackIds: string[] = [];
      for (const rawTrack of payload.tracks) {
        const saved = this.store.upsertTrack(rawTrack);
        trackIds.push(saved.trackId);
      }
      this.store.replacePlaylistTracks(pl.playlistId, trackIds);
      totalTracks += trackIds.length;
      savedPlaylists.push({ ...pl, trackCount: trackIds.length });
    }

    this.accountCache.set(providerId, account);
    return { playlists: savedPlaylists, trackCount: totalTracks, account };
  }

  public async search(query: string, targetProviders?: ProviderId[]): Promise<Track[]> {
    const list = targetProviders && targetProviders.length > 0 ? targetProviders : PROVIDER_PRIORITY_ORDER;
    const all: Track[] = [];
    await Promise.all(
      list.map(async (pid) => {
        try {
          const provider = this.getProvider(pid);
          const cred = await this.vault.getCredential(pid);
          const items = await provider.searchTracks(query, cred, 15);
          for (const raw of items) {
            const saved = this.store.upsertTrack(raw);
            all.push(saved);
          }
        } catch {
          // Single source outage never breaks aggregated search
        }
      })
    );
    return all;
  }

  public async resolveStream(
    trackId: string,
    options?: { preferLocalLossless?: boolean }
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
    const provider = this.getProvider(providerId);
    const epochBefore = this.store.getAccountEpoch(providerId);
    const cred = await this.vault.getCredential(providerId);
    const res = await provider.resolveStream(track.nativeId, cred, {
      ...(track.providerMeta ?? {}),
      title: track.title,
      artist: track.artist,
      album: track.album,
    });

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

    // Reflect up-to-date playability back into SQLite for AI Playability Gate
    if (res.playability !== track.playability || res.reason !== track.playabilityReason) {
      this.store.upsertTrack({
        ...track,
        playability: res.playability,
        playabilityReason: res.reason ?? null,
        externalUrl: res.externalUrl ?? track.externalUrl,
      });
    }

    // Cross-Platform Authorized Full-Track Auto-Fallback:
    // If the requested platform only offers a preview/VIP-gated clip or failed, seamlessly check the user's
    // OTHER authorized accounts (e.g., KuGou Super VIP / NetEase / QQ) or local files for the exact same song!
    if (!res.url || res.isTrial || res.playability !== 'playable') {
      const alt = await this.tryAuthorizedCrossPlatformFullTrack(track, providerId, res);
      if (alt) {
        return alt;
      }
    }

    return res;
  }

  private async tryAuthorizedCrossPlatformFullTrack(
    track: Track,
    failedProviderId: ProviderId,
    failedRes: ProviderStreamResolution
  ): Promise<ProviderStreamResolution | null> {
    const mergeKey = buildCrossPlatformMergeKey(track);
    if (!mergeKey || mergeKey.startsWith('id:')) return null;

    const authorized = await this.getAuthorizedProviders();
    const otherAuthorized = authorized
      .filter((p) => p !== failedProviderId)
      .sort((a, b) => {
        const aVip = this.accountCache.get(a)?.isVip ? 1 : 0;
        const bVip = this.accountCache.get(b)?.isVip ? 1 : 0;
        if (aVip !== bVip) return bVip - aVip;
        return PROVIDER_PRIORITY_ORDER.indexOf(a) - PROVIDER_PRIORITY_ORDER.indexOf(b);
      });

    const failedProviderName = this.getProvider(failedProviderId).displayName;
    const failedReasonShort = failedRes.isTrial
      ? '仅提供试听片段'
      : failedRes.playability === 'vip_required'
        ? '需该平台会员'
        : '暂不可播';

    const triedProviders = new Set<ProviderId>();

    // Step 1: Check same-song variants already stored in the user's library (instant local or authorized platform match!)
    if (this.store.listTracks) {
      const candidates = this.store
        .listTracks({ search: track.title })
        .tracks.filter(
          (cand) =>
            cand.trackId !== track.trackId &&
            buildCrossPlatformMergeKey(cand) === mergeKey
        );

      const localHit = candidates.find(
        (c) => c.source === 'local' && c.playability === 'playable' && Boolean(c.filePath)
      );
      if (localHit) {
        return {
          trackId: localHit.trackId,
          provider: failedProviderId,
          url: `local-priority://${localHit.trackId}`,
          playability: 'playable',
          reason: `${failedProviderName}${failedReasonShort}，已自动切换至本地无损版本 (${localHit.audioSpec.codec})`,
          isTrial: false,
          audioSpec: localHit.audioSpec,
        };
      }

      const authRank = (src: Track['source']): number => {
        const idx = otherAuthorized.indexOf(src as ProviderId);
        return idx >= 0 ? idx : 999;
      };
      const onlineMatches = candidates
        .filter((c) => c.source !== 'local' && otherAuthorized.includes(c.source as ProviderId))
        .sort((a, b) => authRank(a.source) - authRank(b.source));

      for (const cand of onlineMatches) {
        const altPid = cand.source as ProviderId;
        triedProviders.add(altPid);
        try {
          const altProv = this.getProvider(altPid);
          const altCred = await this.vault.getCredential(altPid);
          const altRes = await altProv.resolveStream(cand.nativeId, altCred, {
            ...(cand.providerMeta ?? {}),
            title: cand.title,
            artist: cand.artist,
            album: cand.album,
          });
          if (altRes.url && altRes.playability === 'playable' && !altRes.isTrial) {
            const codecSuffix = altRes.audioSpec?.codec ? ` (${altRes.audioSpec.codec})` : '';
            return {
              ...altRes,
              trackId: track.trackId,
              reason: `${failedProviderName}${failedReasonShort}，已自动切换至您已授权的 ${altProv.displayName} 完整版${codecSuffix}`,
            };
          }
        } catch {
          // Try next authorized variant
        }
      }
    }

    // Step 2: Search user's remaining logged-in VIP/authorized platforms for an exact title+artist match
    const searchQuery = `${track.title} ${track.artist && track.artist !== '未知歌手' ? track.artist : ''}`.trim();
    if (!searchQuery) return null;

    for (const altPid of otherAuthorized) {
      if (triedProviders.has(altPid)) continue;
      try {
        const altProv = this.getProvider(altPid);
        const altCred = await this.vault.getCredential(altPid);
        if (!altCred) continue;
        const hits = await altProv.searchTracks(searchQuery, altCred, 8);
        const exactMatches = hits.filter(
          (h) => buildCrossPlatformMergeKey(h as Track) === mergeKey
        );
        for (const match of exactMatches.slice(0, 2)) {
          const altRes = await altProv.resolveStream(match.nativeId, altCred, {
            ...(match.providerMeta ?? {}),
            title: match.title,
            artist: match.artist,
            album: match.album,
          });
          if (altRes.url && altRes.playability === 'playable' && !altRes.isTrial) {
            const codecSuffix = altRes.audioSpec?.codec ? ` (${altRes.audioSpec.codec})` : '';
            return {
              ...altRes,
              trackId: track.trackId,
              reason: `${failedProviderName}${failedReasonShort}，已自动切换至您已授权的 ${altProv.displayName} 完整版${codecSuffix}`,
            };
          }
        }
      } catch {
        // Continue to next authorized platform
      }
    }

    return null;
  }

  public async fetchLyrics(trackId: string): Promise<ParsedLyrics | null> {
    const track = this.store.getTrackById(trackId);
    if (!track || track.source === 'local') return null;
    const providerId = track.source as ProviderId;
    const provider = this.getProvider(providerId);
    const cred = await this.vault.getCredential(providerId);
    return provider.fetchLyrics(track.nativeId, cred, {
      title: track.title,
      artist: track.artist,
      album: track.album,
      durationMs: track.durationMs,
      meta: track.providerMeta,
    });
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
    return purged;
  }
}
