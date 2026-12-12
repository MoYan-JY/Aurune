// SPDX-License-Identifier: GPL-3.0-only

import type { Playlist, ProviderId, Track } from '@meloharbor/shared';
import { buildDedupeKey } from '@meloharbor/library/browser';
import {
  setProviderHttpTransport,
  type CredentialVaultPort,
  type ProviderCredential,
  type ProviderLibraryStore,
  type QrAuthProviderId,
} from '@meloharbor/providers';
import type { WebDatabase } from '@meloharbor/web-bridge';
import type { AuruneNetVaultPlugin } from './native-plugins.js';

export interface AndroidQrAuthRequestEvent {
  requestId: string;
  provider: QrAuthProviderId;
}

/**
 * Registers Android's native OkHttp zero-CORS transport (`AuruneNetVault.nativeFetch`)
 * as the global HTTP backend for `@meloharbor/providers`.
 */
export function wireAndroidProviderHttpTransport(netVault: AuruneNetVaultPlugin): void {
  setProviderHttpTransport(async (req) => {
    const res = await netVault.nativeFetch({
      url: req.url,
      method: req.method ?? 'GET',
      headers: req.headers,
      body: req.body,
      timeoutMs: req.timeoutMs ?? 15_000,
    });
    return {
      ok: Boolean(res.ok),
      status: Number(res.status ?? 0),
      text: String(res.bodyText ?? ''),
      headers: res.headers ?? {},
      setCookies: Array.isArray(res.setCookies) ? res.setCookies : undefined,
    };
  });
}

/**
 * Hardware-backed Android Keystore AES-256-GCM CredentialVaultPort for `@meloharbor/providers`.
 * Stores full ProviderCredential JSON (including Qishui ECDSA session tokens as well as cookies).
 */
export function createAndroidCredentialVault(netVault: AuruneNetVaultPlugin): CredentialVaultPort {
  return {
    async getCredential(provider: ProviderId): Promise<ProviderCredential | null> {
      try {
        const res = await netVault.getCredential({ provider });
        let parsedMeta: Partial<ProviderCredential> = {};
        if (res.metaJson) {
          try {
            parsedMeta = JSON.parse(res.metaJson) as Partial<ProviderCredential>;
          } catch {
            parsedMeta = {};
          }
        }
        const cookieHeader = String(res.cookieHeader || parsedMeta.cookieHeader || '');
        const token = typeof parsedMeta.token === 'string' ? parsedMeta.token : undefined;
        const userId = typeof parsedMeta.userId === 'string' ? parsedMeta.userId : undefined;
        const hasCred = Boolean(
          (res.exists && (cookieHeader.trim().length > 0 || (token && token.trim().length > 0))) ||
            (token && token.trim().length > 0) ||
            cookieHeader.trim().length > 0
        );
        if (!hasCred) return null;
        return {
          provider,
          cookieHeader,
          userId,
          token,
          serverUrl: parsedMeta.serverUrl,
          username: parsedMeta.username,
          secret: parsedMeta.secret,
          serverName: parsedMeta.serverName,
          updatedAt: parsedMeta.updatedAt || new Date().toISOString(),
        };
      } catch {
        return null;
      }
    },

    async saveCredential(cred: ProviderCredential): Promise<void> {
      await netVault.saveCredential({
        provider: cred.provider,
        cookieHeader: cred.cookieHeader || '',
        metaJson: JSON.stringify(cred),
      });
    },

    async deleteCredential(provider: ProviderId): Promise<void> {
      await netVault.clearCredential({ provider });
    },

    async clearSessionPartition(provider: ProviderId): Promise<void> {
      await netVault.clearCredential({ provider });
    },
  };
}

/**
 * Bridges synchronous `ProviderLibraryStore` calls from `ProviderGateway` onto `WebDatabase`
 * (IndexedDB + hot in-memory caches) with a deterministic `flush()` barrier so every synced
 * playlist and track is durably committed before UI refresh reads IndexedDB.
 */
export class AndroidProviderLibraryStore implements ProviderLibraryStore {
  private readonly db: WebDatabase;
  private readonly epochs = new Map<ProviderId, number>();
  private writeChain: Promise<void> = Promise.resolve();
  private pendingCount = 0;

  constructor(db: WebDatabase) {
    this.db = db;
  }

  private enqueueWrite(fn: () => Promise<unknown>): void {
    this.pendingCount += 1;
    this.writeChain = this.writeChain
      .then(() => fn())
      .catch(() => undefined)
      .then(() => {
        this.pendingCount = Math.max(0, this.pendingCount - 1);
      });
  }

  public async flush(): Promise<void> {
    while (this.pendingCount > 0) {
      await this.writeChain;
    }
  }

  public getAccountEpoch(provider: ProviderId): number {
    return this.epochs.get(provider) ?? 0;
  }

  public bumpAccountEpoch(provider: ProviderId): number {
    const next = (this.epochs.get(provider) ?? 0) + 1;
    this.epochs.set(provider, next);
    this.enqueueWrite(() => this.db.setKv(`provider_epoch:${provider}`, next));
    return next;
  }

  public getTrackById(trackId: string): Track | null {
    return this.db.getTrackByIdSync(trackId);
  }

  public hasTrackTombstone(track: {
    trackId: string;
    source: Track['source'];
    nativeId?: string | null;
    filePath?: string | null;
    contentFingerprint?: string | null;
  }): boolean {
    return this.db.hasTrackTombstoneSync(track);
  }

  public listTracks(filter?: { search?: string }): { tracks: Track[]; total: number } {
    let list = this.db.getAllTracksSync();
    if (filter?.search?.trim()) {
      const q = filter.search.trim().toLowerCase();
      list = list.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.album.toLowerCase().includes(q)
      );
    }
    return { tracks: list, total: list.length };
  }

  public upsertTrack(
    raw: Omit<Track, 'addedAt' | 'dedupeKey'>,
    options?: { inLibrary?: boolean }
  ): Track {
    const isLibraryInsert = options?.inLibrary !== false;
    const existing = this.db.getTrackByIdSync(raw.trackId);
    const full: Track = {
      ...raw,
      isFavorite: existing?.isFavorite ?? raw.isFavorite ?? false,
      addedAt: existing?.addedAt ?? new Date().toISOString(),
      deletedAt: existing?.deletedAt ?? (isLibraryInsert ? raw.deletedAt ?? null : null),
      dedupeKey: buildDedupeKey(raw.title, raw.artist, raw.durationMs),
    };
    const saved = this.db.upsertTrackSync(full, options);
    this.enqueueWrite(() => this.db.upsertTrack(saved, options));
    return saved;
  }

  public createPlaylist(params: {
    playlistId?: string;
    name: string;
    kind?: Playlist['kind'];
    provider?: Track['source'];
    providerPlaylistId?: string | null;
    description?: string | null;
    coverOverride?: string | null;
    isPrivate?: boolean;
  }): Playlist {
    const now = new Date().toISOString();
    const playlistId =
      params.playlistId ||
      `pl_${params.provider ?? 'local'}_${params.providerPlaylistId ?? Date.now().toString(36)}`;
    const provider = params.provider ?? 'local';
    const providerPlaylistId = params.providerPlaylistId ?? null;
    const tombstoneAt = this.db.findPlaylistTombstoneSync({ playlistId, provider, providerPlaylistId });
    const pl: Playlist = {
      playlistId,
      kind: params.kind ?? 'provider_synced',
      provider,
      providerPlaylistId,
      name: params.name.trim() || '同步歌单',
      description: params.description ?? null,
      coverOverride: params.coverOverride ?? null,
      isPrivate: Boolean(params.isPrivate),
      trackCount: 0,
      updatedAt: now,
      deletedAt: tombstoneAt ?? null,
    };
    this.enqueueWrite(() =>
      this.db.createPlaylist(pl.name, pl.coverOverride ?? null, {
        playlistId: pl.playlistId,
        kind: pl.kind,
        provider: pl.provider,
        providerPlaylistId: pl.providerPlaylistId,
        description: pl.description,
        isPrivate: pl.isPrivate,
      })
    );
    return pl;
  }

  public replacePlaylistTracks(playlistId: string, trackIds: string[]): void {
    this.enqueueWrite(() => this.db.replacePlaylistTracks(playlistId, trackIds));
  }

  public pruneRemovedProviderPlaylists(
    provider: ProviderId,
    activePlaylistIds: readonly string[]
  ): { removedPlaylists: number; removedOrphanTracks: number } {
    this.enqueueWrite(() => this.db.pruneRemovedProviderPlaylists(provider, activePlaylistIds));
    return { removedPlaylists: 0, removedOrphanTracks: 0 };
  }

  public purgeProviderData(provider: ProviderId): {
    accountEpoch: number;
    purgedPlaylists: number;
    purgedTracks: number;
  } {
    const accountEpoch = this.bumpAccountEpoch(provider);
    const matchingTracks = this.db.getAllTracksSync().filter((t) => t.source === provider).length;
    this.enqueueWrite(() => this.db.purgeTracksBySource(provider));
    return {
      accountEpoch,
      purgedPlaylists: 0,
      purgedTracks: matchingTracks,
    };
  }
}
