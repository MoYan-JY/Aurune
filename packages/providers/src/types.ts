// SPDX-License-Identifier: GPL-3.0-only

import type {
  ParsedLyrics,
  Playlist,
  ProviderAccountStatus,
  ProviderId,
  ProviderStreamResolution,
  Track,
} from '@meloharbor/shared';

export interface ProviderCredential {
  provider: ProviderId;
  cookieHeader: string;
  userId?: string;
  token?: string;
  serverUrl?: string;
  username?: string;
  secret?: string;
  serverName?: string;
  updatedAt: string;
}

export interface CredentialVaultPort {
  getCredential: (provider: ProviderId) => Promise<ProviderCredential | null>;
  saveCredential: (cred: ProviderCredential) => Promise<void>;
  deleteCredential: (provider: ProviderId) => Promise<void>;
  clearSessionPartition: (provider: ProviderId) => Promise<void>;
}

export interface ProviderPlaylistPayload {
  playlist: Omit<Playlist, 'trackCount' | 'updatedAt'>;
  tracks: Array<Omit<Track, 'addedAt' | 'dedupeKey'>>;
}

export interface LyricsFetchContext {
  title?: string;
  artist?: string;
  album?: string;
  durationMs?: number;
  meta?: Record<string, unknown> | null;
}

export interface ProviderDailyRecommendationHit {
  track: Omit<Track, 'addedAt' | 'dedupeKey'>;
  reasonText?: string | null;
}

export interface MusicProvider {
  readonly id: ProviderId;
  readonly displayName: string;
  readonly loginUrl: string;
  readonly cookieDomains: string[];
  readonly authCookieNames: string[];
  readonly desktopCapabilityNote: string;

  checkAccount(cred: ProviderCredential | null, accountEpoch: number): Promise<ProviderAccountStatus>;

  fetchUserPlaylists(cred: ProviderCredential): Promise<ProviderPlaylistPayload[]>;

  fetchDailyRecommendations?(
    cred: ProviderCredential,
    limit?: number
  ): Promise<ProviderDailyRecommendationHit[]>;

  searchTracks(query: string, cred: ProviderCredential | null, limit?: number): Promise<Array<Omit<Track, 'addedAt' | 'dedupeKey'>>>;

  resolveStream(
    nativeId: string,
    cred: ProviderCredential | null,
    meta?: Record<string, unknown> | null
  ): Promise<ProviderStreamResolution>;

  fetchLyrics(
    nativeId: string,
    cred: ProviderCredential | null,
    context?: LyricsFetchContext
  ): Promise<ParsedLyrics | null>;

  getExternalTrackUrl(nativeId: string): string;
}
