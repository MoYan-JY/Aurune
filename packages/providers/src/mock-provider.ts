// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type {
  ParsedLyrics,
  ProviderAccountStatus,
  ProviderId,
  ProviderStreamResolution,
  Track,
} from '@meloharbor/shared';
import type { MusicProvider, ProviderCredential, ProviderPlaylistPayload } from './types.js';

export interface MockProviderConfig {
  id: ProviderId;
  displayName: string;
  isVip: boolean;
  nickname: string;
  userId: string;
  simulateExpired?: boolean;
  simulateNetworkDelayMs?: number;
  playlists?: ProviderPlaylistPayload[];
  streamResolver?: (nativeId: string, cred: ProviderCredential | null) => ProviderStreamResolution;
}

/**
 * Deterministic contract-testing MusicProvider for Vitest & automated E2E suites.
 * Verifies private playlist sync, VIP full track vs 30s trial vs unavailable handling,
 * token expiration graceful recovery, and zero-residue logout isolation.
 */
export class MockMusicProvider implements MusicProvider {
  public readonly id: ProviderId;
  public readonly displayName: string;
  public readonly loginUrl: string;
  public readonly cookieDomains: string[];
  public readonly authCookieNames = ['MOCK_SESSION'];
  public readonly desktopCapabilityNote = 'Contract test provider';
  public config: MockProviderConfig;

  constructor(config: MockProviderConfig) {
    this.config = config;
    this.id = config.id;
    this.displayName = config.displayName;
    this.loginUrl = `https://example.invalid/${config.id}/login`;
    this.cookieDomains = [`${config.id}.example.invalid`];
  }

  public getExternalTrackUrl(nativeId: string): string {
    return `https://example.invalid/${this.id}/song/${nativeId}`;
  }

  private async delay(): Promise<void> {
    if (this.config.simulateNetworkDelayMs && this.config.simulateNetworkDelayMs > 0) {
      await new Promise((r) => setTimeout(r, this.config.simulateNetworkDelayMs));
    }
  }

  public async checkAccount(
    cred: ProviderCredential | null,
    accountEpoch: number
  ): Promise<ProviderAccountStatus> {
    await this.delay();
    if (!cred?.cookieHeader) {
      return {
        provider: this.id,
        loggedIn: false,
        accountEpoch,
        userId: null,
        nickname: null,
        avatarUrl: null,
        isVip: false,
        vipLevel: 0,
        vipLabel: null,
        expiresAt: null,
        lastCheckedAt: new Date().toISOString(),
        lastError: null,
        desktopCapabilityNote: this.desktopCapabilityNote,
      };
    }

    if (this.config.simulateExpired) {
      return {
        provider: this.id,
        loggedIn: false,
        accountEpoch,
        userId: null,
        nickname: null,
        avatarUrl: null,
        isVip: false,
        vipLevel: 0,
        vipLabel: null,
        expiresAt: null,
        lastCheckedAt: new Date().toISOString(),
        lastError: '登录态已过期，请点击重新登录',
        desktopCapabilityNote: this.desktopCapabilityNote,
      };
    }

    return {
      provider: this.id,
      loggedIn: true,
      accountEpoch,
      userId: this.config.userId,
      nickname: this.config.nickname,
      avatarUrl: null,
      isVip: this.config.isVip,
      vipLevel: this.config.isVip ? 11 : 0,
      vipLabel: this.config.isVip ? `${this.displayName} VIP` : '普通账号',
      expiresAt: null,
      lastCheckedAt: new Date().toISOString(),
      lastError: null,
      desktopCapabilityNote: this.desktopCapabilityNote,
    };
  }

  public async fetchUserPlaylists(cred: ProviderCredential): Promise<ProviderPlaylistPayload[]> {
    await this.delay();
    if (!cred.cookieHeader || this.config.simulateExpired) {
      throw new Error('登录态已过期');
    }
    return this.config.playlists ?? [];
  }

  public async searchTracks(query: string): Promise<Array<Omit<Track, 'addedAt' | 'dedupeKey'>>> {
    await this.delay();
    const all = (this.config.playlists ?? []).flatMap((p) => p.tracks);
    const q = query.toLowerCase();
    return all.filter(
      (t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q)
    );
  }

  public async resolveStream(
    nativeId: string,
    cred: ProviderCredential | null
  ): Promise<ProviderStreamResolution> {
    await this.delay();
    if (this.config.streamResolver) {
      return this.config.streamResolver(nativeId, cred);
    }
    return {
      trackId: `${this.id}:${nativeId}`,
      provider: this.id,
      url: `https://stream.example.invalid/${this.id}/${nativeId}.flac`,
      playability: 'playable',
      externalUrl: this.getExternalTrackUrl(nativeId),
      isTrial: false,
      audioSpec: { codec: 'FLAC', lossless: true },
    };
  }

  public async fetchLyrics(): Promise<ParsedLyrics | null> {
    return null;
  }
}
