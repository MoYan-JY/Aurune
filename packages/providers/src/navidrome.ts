// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import { md5Hex, randomHexCompat } from './crypto-compat.js';
import type {
  LyricLine,
  NavidromeConnectionStatus,
  ParsedLyrics,
  ProviderAccountStatus,
  ProviderStreamResolution,
  Track,
} from '@meloharbor/shared';
import { providerFetchJson } from './http.js';
import type {
  LyricsFetchContext,
  MusicProvider,
  ProviderCredential,
  ProviderPlaylistPayload,
} from './types.js';

const SUBSONIC_API_VERSION = '1.16.1';
const SUBSONIC_CLIENT_NAME = 'Aurune';

interface SubsonicEnvelope<T = Record<string, unknown>> {
  'subsonic-response'?: {
    status: 'ok' | 'failed';
    version?: string;
    type?: string;
    serverVersion?: string;
    openSubsonic?: boolean;
    error?: { code?: number; message?: string };
  } & T;
}

interface SubsonicSong {
  id: string;
  title?: string;
  artist?: string;
  album?: string;
  discNumber?: number;
  track?: number;
  duration?: number; // seconds
  suffix?: string;
  contentType?: string;
  bitRate?: number; // kbps
  bitDepth?: number;
  samplingRate?: number;
  channelCount?: number;
  coverArt?: string;
}

interface SubsonicPlaylistSummary {
  id: string;
  name?: string;
  comment?: string;
  songCount?: number;
  coverArt?: string;
  public?: boolean;
}

interface SubsonicAlbumSummary {
  id: string;
  name?: string;
  title?: string;
  artist?: string;
  coverArt?: string;
}

export interface ParsedNavidromeCredential {
  serverUrl: string;
  username: string;
  password: string;
  serverName: string;
}

export function normalizeServerUrl(url: string): string {
  const trimmed = (url || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return trimmed;
}

export function extractNavidromeCredential(cred: ProviderCredential | null): ParsedNavidromeCredential | null {
  if (!cred) return null;
  if (cred.serverUrl && cred.username && cred.secret) {
    return {
      serverUrl: normalizeServerUrl(cred.serverUrl),
      username: cred.username.trim(),
      password: cred.secret,
      serverName: cred.serverName?.trim() || 'Navidrome NAS',
    };
  }
  if (cred.token) {
    try {
      const parsed = JSON.parse(cred.token) as Partial<ParsedNavidromeCredential>;
      if (parsed.serverUrl && parsed.username && parsed.password) {
        return {
          serverUrl: normalizeServerUrl(parsed.serverUrl),
          username: parsed.username.trim(),
          password: parsed.password,
          serverName: parsed.serverName?.trim() || 'Navidrome NAS',
        };
      }
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Computes standard Subsonic v1.16.1 salted MD5 token auth parameters:
 *   token = md5(password + salt)
 */
export function buildSubsonicAuthQuery(
  cfg: ParsedNavidromeCredential,
  extraParams: Record<string, string | number | undefined> = {},
  fixedSalt?: string
): string {
  const salt = fixedSalt || randomHexCompat(6);
  const token = md5Hex(`${cfg.password}${salt}`);
  const params = new URLSearchParams();
  params.set('u', cfg.username);
  params.set('t', token);
  params.set('s', salt);
  params.set('v', SUBSONIC_API_VERSION);
  params.set('c', SUBSONIC_CLIENT_NAME);
  params.set('f', 'json');
  for (const [k, v] of Object.entries(extraParams)) {
    if (v !== undefined && v !== null && v !== '') {
      params.set(k, String(v));
    }
  }
  return params.toString();
}

const LOSSLESS_SUFFIXES = new Set(['flac', 'wav', 'alac', 'aiff', 'aif', 'ape', 'wv', 'dsf', 'dff']);

function mapSubsonicSongToTrack(
  song: SubsonicSong,
  cfg: ParsedNavidromeCredential
): Omit<Track, 'addedAt' | 'dedupeKey'> {
  const suffix = (song.suffix || 'flac').toLowerCase();
  const lossless = LOSSLESS_SUFFIXES.has(suffix) || Number(song.bitDepth || 0) >= 16;

  // SECURITY: Never embed Subsonic auth query params (`u`, `t`, `s`) in persisted track.coverCacheKey!
  // Only store the opaque `coverArtId` in `providerMeta`; covers are fetched ephemerally in-memory
  // using the DPAPI-protected vault credential and cached locally as plain image files.
  return {
    trackId: `navidrome_${song.id}`,
    source: 'navidrome',
    nativeId: String(song.id),
    filePath: null,
    contentFingerprint: null,
    title: song.title?.trim() || `NAS 音轨 ${song.id}`,
    artist: song.artist?.trim() || '未知歌手',
    album: song.album?.trim() || '私有曲库',
    discNumber: Number(song.discNumber || 1),
    trackNumber: Number(song.track || 0),
    durationMs: Math.max(0, Math.round(Number(song.duration || 0) * 1000)),
    audioSpec: {
      codec: suffix.toUpperCase(),
      container: suffix,
      bitDepth: song.bitDepth ? Number(song.bitDepth) : lossless ? 16 : undefined,
      sampleRate: song.samplingRate ? Number(song.samplingRate) : 44100,
      bitrate: song.bitRate ? Number(song.bitRate) * 1000 : undefined,
      channels: song.channelCount ? Number(song.channelCount) : 2,
      lossless,
    },
    coverCacheKey: null,
    lyricRef: null,
    playability: 'playable',
    playabilityReason: `${cfg.serverName} 原生直连`,
    externalUrl: `${cfg.serverUrl}/app/#/song/${encodeURIComponent(song.id)}/show`,
    isFavorite: false,
    providerMeta: {
      serverName: cfg.serverName,
      suffix,
      coverArtId: song.coverArt ?? null,
    },
  };
}

/**
 * T4.2 Navidrome / OpenSubsonic Private NAS Music Provider (100% Clean-Room).
 * Implements Subsonic v1.16.1 salted MD5 auth + OpenSubsonic capability negotiation,
 * album/playlist synchronization, direct lossless streaming, cover art & structured synced lyrics.
 */
export class NavidromeMusicProvider implements MusicProvider {
  public readonly id = 'navidrome' as const;
  public readonly displayName = 'Navidrome / NAS';
  public readonly loginUrl = '';
  public readonly cookieDomains: string[] = [];
  public readonly authCookieNames: string[] = [];
  public readonly desktopCapabilityNote =
    '直连私有 Navidrome / OpenSubsonic NAS 曲库（Subsonic v1.16.1 MD5 Token 鉴权，密码走 Windows DPAPI 加密，无损原生串流）。';

  private async callSubsonic<T>(
    cfg: ParsedNavidromeCredential,
    endpoint: string,
    extraParams: Record<string, string | number | undefined> = {},
    timeoutMs = 15_000
  ): Promise<NonNullable<SubsonicEnvelope<T>['subsonic-response']>> {
    const query = buildSubsonicAuthQuery(cfg, extraParams);
    const url = `${cfg.serverUrl}/rest/${endpoint}.view?${query}`;
    const env = await providerFetchJson<SubsonicEnvelope<T>>({
      url,
      method: 'GET',
      provider: 'navidrome',
      credentials: 'omit',
      timeoutMs,
      headers: { Accept: 'application/json' },
    });
    const resp = env?.['subsonic-response'];
    if (!resp) {
      throw new Error('无效的 OpenSubsonic / Navidrome 响应');
    }
    if (resp.status !== 'ok') {
      throw new Error(resp.error?.message || `Subsonic 错误码 ${resp.error?.code ?? 'unknown'}`);
    }
    return resp;
  }

  public async inspectConnection(cred: ProviderCredential | null): Promise<NavidromeConnectionStatus> {
    const cfg = extractNavidromeCredential(cred);
    if (!cfg) {
      return {
        configured: false,
        connected: false,
        serverUrl: '',
        username: '',
        serverName: 'Navidrome NAS',
        serverVersion: null,
        openSubsonic: false,
        extensions: [],
        lastError: null,
      };
    }

    try {
      const ping = await this.callSubsonic(cfg, 'ping', {}, 10_000);
      let extensions: string[] = [];
      try {
        const extResp = await this.callSubsonic<{
          openSubsonicExtensions?: Array<{ name: string; versions?: number[] }>;
        }>(cfg, 'getOpenSubsonicExtensions', {}, 8_000);
        extensions = (extResp.openSubsonicExtensions ?? []).map((e) => e.name).filter(Boolean);
      } catch {
        // Classic Subsonic server without OpenSubsonic extensions endpoint
      }

      return {
        configured: true,
        connected: true,
        serverUrl: cfg.serverUrl,
        username: cfg.username,
        serverName: cfg.serverName,
        serverVersion: ping.serverVersion || ping.version || SUBSONIC_API_VERSION,
        openSubsonic: Boolean(ping.openSubsonic || extensions.length > 0),
        extensions,
        lastError: null,
      };
    } catch (err) {
      return {
        configured: true,
        connected: false,
        serverUrl: cfg.serverUrl,
        username: cfg.username,
        serverName: cfg.serverName,
        serverVersion: null,
        openSubsonic: false,
        extensions: [],
        lastError: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public async checkAccount(
    cred: ProviderCredential | null,
    accountEpoch: number
  ): Promise<ProviderAccountStatus> {
    const info = await this.inspectConnection(cred);
    return {
      provider: 'navidrome',
      loggedIn: info.connected,
      accountEpoch,
      userId: info.configured ? info.username : null,
      nickname: info.configured ? `${info.serverName} (${info.username})` : null,
      avatarUrl: null,
      isVip: info.connected,
      vipLevel: info.connected ? 9 : 0,
      vipLabel: info.connected
        ? info.openSubsonic
          ? `OpenSubsonic 无损 (${info.serverVersion || 'NAS'})`
          : `Subsonic NAS (${info.serverVersion || '1.16.1'})`
        : null,
      expiresAt: null,
      lastCheckedAt: new Date().toISOString(),
      lastError: info.lastError,
      desktopCapabilityNote: this.desktopCapabilityNote,
    };
  }

  public async fetchUserPlaylists(cred: ProviderCredential): Promise<ProviderPlaylistPayload[]> {
    const cfg = extractNavidromeCredential(cred);
    if (!cfg) throw new Error('Navidrome 尚未配置服务器地址与凭据');

    const results: ProviderPlaylistPayload[] = [];

    // 1. Sync user playlists from /rest/getPlaylists.view
    try {
      const plsResp = await this.callSubsonic<{
        playlists?: { playlist?: SubsonicPlaylistSummary[] };
      }>(cfg, 'getPlaylists');
      const summaries = plsResp.playlists?.playlist ?? [];
      for (const pl of summaries.slice(0, 30)) {
        try {
          const detail = await this.callSubsonic<{
            playlist?: SubsonicPlaylistSummary & { entry?: SubsonicSong[] };
          }>(cfg, 'getPlaylist', { id: pl.id });
          const songs = detail.playlist?.entry ?? [];
          results.push({
            playlist: {
              playlistId: `pl_navidrome_${pl.id}`,
              kind: 'provider_synced',
              provider: 'navidrome',
              providerPlaylistId: String(pl.id),
              name: pl.name?.trim() || `NAS 歌单 ${pl.id}`,
              description: pl.comment ?? `${cfg.serverName} 同步歌单`,
              coverOverride: null, // Never persist authenticated Subsonic cover URLs in SQLite
              isPrivate: pl.public === false,
            },
            tracks: songs.map((s) => mapSubsonicSongToTrack(s, cfg)),
          });
        } catch {
          // Skip single broken playlist
        }
      }
    } catch {
      // Fall through to album library sync
    }

    // 2. Sync newest albums into a unified NAS Library collection so users immediately see albums/tracks!
    try {
      const albumResp = await this.callSubsonic<{
        albumList2?: { album?: SubsonicAlbumSummary[] };
      }>(cfg, 'getAlbumList2', { type: 'newest', size: 20 });
      const albums = albumResp.albumList2?.album ?? [];
      const albumTracks: Array<Omit<Track, 'addedAt' | 'dedupeKey'>> = [];
      for (const al of albums.slice(0, 12)) {
        try {
          const alDetail = await this.callSubsonic<{
            album?: SubsonicAlbumSummary & { song?: SubsonicSong[] };
          }>(cfg, 'getAlbum', { id: al.id });
          for (const s of alDetail.album?.song ?? []) {
            albumTracks.push(mapSubsonicSongToTrack(s, cfg));
          }
        } catch {
          // Skip single album error
        }
      }
      if (albumTracks.length > 0) {
        results.push({
          playlist: {
            playlistId: 'pl_navidrome_albums_library',
            kind: 'provider_synced',
            provider: 'navidrome',
            providerPlaylistId: 'albums_newest',
            name: `${cfg.serverName} · 私有无损专辑库`,
            description: '来自私有 NAS 的最新专辑曲库',
            coverOverride: albumTracks[0]?.coverCacheKey ?? null,
            isPrivate: true,
          },
          tracks: albumTracks,
        });
      }
    } catch {
      // Optional album fetch
    }

    return results;
  }

  public async searchTracks(
    query: string,
    cred: ProviderCredential | null,
    limit = 15
  ): Promise<Array<Omit<Track, 'addedAt' | 'dedupeKey'>>> {
    const cfg = extractNavidromeCredential(cred);
    if (!cfg || !query.trim()) return [];
    const resp = await this.callSubsonic<{
      searchResult3?: { song?: SubsonicSong[] };
    }>(cfg, 'search3', {
      query: query.trim(),
      songCount: Math.max(1, Math.min(40, limit)),
      albumCount: 0,
      artistCount: 0,
    });
    const songs = resp.searchResult3?.song ?? [];
    return songs.map((s) => mapSubsonicSongToTrack(s, cfg));
  }

  public async resolveStream(
    nativeId: string,
    cred: ProviderCredential | null,
    meta?: Record<string, unknown> | null
  ): Promise<ProviderStreamResolution> {
    const cfg = extractNavidromeCredential(cred);
    if (!cfg) {
      return {
        trackId: `navidrome_${nativeId}`,
        provider: 'navidrome',
        url: null,
        playability: 'unavailable',
        reason: 'Navidrome 服务器未连接',
        isTrial: false,
      };
    }

    // Native lossless direct stream (format=raw tells Navidrome/OpenSubsonic not to transcode down to MP3)
    const streamUrl = `${cfg.serverUrl}/rest/stream.view?${buildSubsonicAuthQuery(cfg, {
      id: nativeId,
      format: 'raw',
    })}`;
    const suffix = typeof meta?.suffix === 'string' ? meta.suffix.toUpperCase() : 'FLAC';
    return {
      trackId: `navidrome_${nativeId}`,
      provider: 'navidrome',
      url: streamUrl,
      playability: 'playable',
      reason: `${cfg.serverName} 原生直连无损串流`,
      isTrial: false,
      audioSpec: {
        codec: suffix,
        lossless: LOSSLESS_SUFFIXES.has(suffix.toLowerCase()),
      },
    };
  }

  public async fetchLyrics(
    nativeId: string,
    cred: ProviderCredential | null,
    context?: LyricsFetchContext
  ): Promise<ParsedLyrics | null> {
    const cfg = extractNavidromeCredential(cred);
    if (!cfg) return null;

    // 1. Prefer OpenSubsonic structured synced lyrics (getLyricsBySongId)
    try {
      const resp = await this.callSubsonic<{
        lyricsList?: {
          structuredLyrics?: Array<{
            synced?: boolean;
            offset?: number;
            lang?: string;
            line?: Array<{ start?: number; value?: string }>;
          }>;
        };
      }>(cfg, 'getLyricsBySongId', { id: nativeId }, 10_000);
      const list = resp.lyricsList?.structuredLyrics ?? [];
      const best = list.find((item) => item.synced && item.line && item.line.length > 0) ?? list[0];
      if (best?.line && best.line.length > 0) {
        const lines: LyricLine[] = best.line
          .filter((l) => Boolean(l.value && l.value.trim()))
          .map((l, idx, arr) => {
            const startMs = Math.max(0, Number(l.start ?? idx * 4000));
            const nextStart = arr[idx + 1]?.start;
            const endMs =
              typeof nextStart === 'number' && nextStart > startMs ? nextStart : startMs + 4500;
            return {
              startMs,
              endMs,
              text: String(l.value || '').trim(),
              kind: 'lyric',
            };
          });
        if (lines.length > 0) {
          return {
            format: best.synced ? 'lrc' : 'plain',
            offsetMs: Number(best.offset || 0),
            lines,
            sourceLabel: `${cfg.serverName} OpenSubsonic`,
          };
        }
      }
    } catch {
      // Fallback to classic getLyrics
    }

    // 2. Fallback: classic Subsonic getLyrics by artist + title
    if (context?.title) {
      try {
        const resp = await this.callSubsonic<{ lyrics?: { value?: string } }>(
          cfg,
          'getLyrics',
          {
            artist: context.artist || '',
            title: context.title,
          },
          8_000
        );
        const text = resp.lyrics?.value?.trim();
        if (text) {
          const lines: LyricLine[] = text
            .split(/\r?\n/)
            .map((t) => t.trim())
            .filter(Boolean)
            .map((t, idx) => ({
              startMs: idx * 4000,
              endMs: (idx + 1) * 4000,
              text: t,
              kind: 'lyric',
            }));
          if (lines.length > 0) {
            return {
              format: 'plain',
              offsetMs: 0,
              lines,
              sourceLabel: `${cfg.serverName} Subsonic`,
            };
          }
        }
      } catch {
        return null;
      }
    }

    return null;
  }

  /**
   * Builds a short-lived in-memory cover art URL for immediate local disk caching ONLY.
   * Callers MUST NEVER persist the returned URL into SQLite, settings, or logs.
   */
  public buildEphemeralCoverArtUrl(
    coverArtId: string,
    cred: ProviderCredential | null,
    size = 600
  ): string | null {
    const cleanId = (coverArtId || '').trim();
    if (!cleanId) return null;
    const cfg = extractNavidromeCredential(cred);
    if (!cfg) return null;
    const safeSize = Math.max(128, Math.min(1200, Math.round(size)));
    return `${cfg.serverUrl}/rest/getCoverArt.view?${buildSubsonicAuthQuery(cfg, { id: cleanId, size: safeSize })}`;
  }

  public getExternalTrackUrl(nativeId: string): string {
    return `#navidrome/${encodeURIComponent(nativeId)}`;
  }
}
