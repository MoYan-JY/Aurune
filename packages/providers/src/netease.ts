// SPDX-License-Identifier: GPL-3.0-only

import type {
  ParsedLyrics,
  PlayabilityState,
  ProviderAccountStatus,
  ProviderStreamResolution,
  Track,
} from '@meloharbor/shared';
import type {
  MusicProvider,
  ProviderCredential,
  ProviderDailyRecommendationHit,
  ProviderPlaylistPayload,
} from './types.js';
import { providerFetchJson } from './http.js';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

async function fetchNeteaseJson<T>(
  url: string,
  cred: ProviderCredential | null,
  options?: { method?: 'GET' | 'POST'; body?: URLSearchParams; timeoutMs?: number }
): Promise<T> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Referer: 'https://music.163.com/',
    Origin: 'https://music.163.com',
  };
  if (cred?.cookieHeader) {
    headers.Cookie = cred.cookieHeader;
  }
  if (options?.body) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }
  return providerFetchJson<T>({
    url,
    method: options?.method ?? 'GET',
    headers,
    body: options?.body?.toString(),
    timeoutMs: options?.timeoutMs ?? 15_000,
    provider: 'netease',
  });
}

export class NeteaseMusicProvider implements MusicProvider {
  public readonly id = 'netease' as const;
  public readonly displayName = '网易云音乐';
  public readonly loginUrl = 'https://music.163.com/#/login';
  public readonly cookieDomains = ['.music.163.com', 'music.163.com'];
  public readonly authCookieNames = ['MUSIC_U'];
  public readonly desktopCapabilityNote =
    '使用用户自有网易云账号网页/扫码授权（独立 Partition + Windows DPAPI 加密）；严格遵循平台版权与黑胶 VIP 权益，试听/无版权曲目明示标注，不绕过 DRM。';

  public getExternalTrackUrl(nativeId: string): string {
    return `https://music.163.com/#/song?id=${encodeURIComponent(nativeId)}`;
  }

  public async checkAccount(
    cred: ProviderCredential | null,
    accountEpoch: number
  ): Promise<ProviderAccountStatus> {
    const base: ProviderAccountStatus = {
      provider: 'netease',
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

    if (!cred?.cookieHeader || !cred.cookieHeader.includes('MUSIC_U=')) {
      return base;
    }

    try {
      const data = await fetchNeteaseJson<{
        code?: number;
        account?: { id?: number; vipType?: number; status?: number };
        profile?: { userId?: number; nickname?: string; avatarUrl?: string; vipType?: number };
      }>('https://music.163.com/api/nuser/account/get', cred);

      if (data.code !== 200 || !data.profile?.userId) {
        return {
          ...base,
          lastError: '登录态已过期，请点击重新登录续签',
        };
      }

      const vipType = Number(data.account?.vipType ?? data.profile?.vipType ?? 0);
      const isVip = vipType >= 11;
      return {
        ...base,
        loggedIn: true,
        userId: String(data.profile.userId),
        nickname: data.profile.nickname ?? '网易云用户',
        avatarUrl: data.profile.avatarUrl ?? null,
        isVip,
        vipLevel: isVip ? vipType : 0,
        vipLabel: isVip ? '黑胶 VIP' : '普通会员',
      };
    } catch (err) {
      return {
        ...base,
        lastError: `网络连接超时或受限：${(err as Error).message}`,
      };
    }
  }

  public async fetchUserPlaylists(cred: ProviderCredential): Promise<ProviderPlaylistPayload[]> {
    const status = await this.checkAccount(cred, 0);
    if (!status.loggedIn || !status.userId) {
      throw new Error(status.lastError || '网易云账号未登录或凭据已过期');
    }

    const allRemotePlaylists: Array<{
      id: number;
      name: string;
      description?: string | null;
      coverImgUrl?: string | null;
      privacy?: number;
      specialType?: number;
      userId?: number;
    }> = [];
    const seenIds = new Set<number>();
    const PAGE_SIZE = 50;
    const MAX_PAGES = 20; // up to 1000 playlists so deletion reconciliation covers heavy collectors completely

    for (let page = 0; page < MAX_PAGES; page++) {
      const offset = page * PAGE_SIZE;
      const listRes = await fetchNeteaseJson<{
        code?: number;
        more?: boolean;
        playlist?: Array<{
          id: number;
          name: string;
          description?: string | null;
          coverImgUrl?: string | null;
          privacy?: number;
          specialType?: number;
          userId?: number;
        }>;
      }>(
        `https://music.163.com/api/user/playlist?uid=${encodeURIComponent(status.userId)}&limit=${PAGE_SIZE}&offset=${offset}&_ts=${Date.now()}`,
        cred
      );

      if (listRes.code !== 200 || !Array.isArray(listRes.playlist)) {
        throw new Error('无法拉取网易云歌单列表');
      }

      for (const pl of listRes.playlist) {
        if (!seenIds.has(pl.id)) {
          seenIds.add(pl.id);
          allRemotePlaylists.push(pl);
        }
      }

      if (!listRes.more || listRes.playlist.length < PAGE_SIZE) {
        break;
      }
    }

    const payloads: ProviderPlaylistPayload[] = [];
    for (const pl of allRemotePlaylists) {
      const isPrivate = Number(pl.privacy ?? 0) === 10 || Number(pl.specialType ?? 0) === 5;
      const tracks = await this.fetchPlaylistTracks(String(pl.id), cred);
      payloads.push({
        playlist: {
          playlistId: `netease_pl_${pl.id}`,
          kind: 'provider_synced',
          provider: 'netease',
          providerPlaylistId: String(pl.id),
          name: pl.name,
          description: pl.description ?? null,
          coverOverride: pl.coverImgUrl ? pl.coverImgUrl.replace(/^http:\/\//i, 'https://') : null,
          isPrivate,
        },
        tracks,
      });
    }

    return payloads;
  }

  private async fetchSongsByIds(
    ids: number[],
    cred: ProviderCredential
  ): Promise<{ songs: NeteaseSongItem[]; privileges: NeteasePrivilegeItem[] }> {
    const songs: NeteaseSongItem[] = [];
    const privileges: NeteasePrivilegeItem[] = [];
    const CHUNK = 300;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const slice = ids.slice(i, i + CHUNK);
      try {
        const body = new URLSearchParams({
          c: JSON.stringify(slice.map((id) => ({ id }))),
        });
        const res = await fetchNeteaseJson<{
          code?: number;
          songs?: NeteaseSongItem[];
          privileges?: NeteasePrivilegeItem[];
        }>('https://music.163.com/api/v3/song/detail', cred, {
          method: 'POST',
          body,
          timeoutMs: 12000,
        });
        if (res.code === 200) {
          if (Array.isArray(res.songs)) songs.push(...res.songs);
          if (Array.isArray(res.privileges)) privileges.push(...res.privileges);
        }
      } catch {
        // Continue remaining batches cleanly
      }
    }
    return { songs, privileges };
  }

  private async fetchPlaylistTracks(
    playlistId: string,
    cred: ProviderCredential
  ): Promise<Array<Omit<Track, 'addedAt' | 'dedupeKey'>>> {
    try {
      const detail = await fetchNeteaseJson<{
        code?: number;
        playlist?: {
          tracks?: Array<NeteaseSongItem>;
          trackIds?: Array<{ id: number }>;
        };
        privileges?: Array<NeteasePrivilegeItem>;
      }>(`https://music.163.com/api/v6/playlist/detail?id=${encodeURIComponent(playlistId)}&n=1000`, cred, {
        timeoutMs: 12000,
      });

      if (detail.code !== 200 || !detail.playlist) return [];
      const privMap = new Map<number, NeteasePrivilegeItem>();
      for (const p of detail.privileges ?? []) {
        privMap.set(p.id, p);
      }

      const songMap = new Map<number, NeteaseSongItem>();
      for (const s of detail.playlist.tracks ?? []) {
        songMap.set(s.id, s);
      }

      // NetEase often truncates playlist.tracks to 10-20 songs while returning ALL IDs in playlist.trackIds!
      const allIds = (detail.playlist.trackIds ?? []).map((x) => Number(x.id)).filter((n) => n > 0);
      const missingIds = allIds.filter((id) => !songMap.has(id)).slice(0, 1500);
      if (missingIds.length > 0) {
        const extra = await this.fetchSongsByIds(missingIds, cred);
        for (const p of extra.privileges) privMap.set(p.id, p);
        for (const s of extra.songs) songMap.set(s.id, s);
      }

      if (allIds.length > 0) {
        const ordered: Array<Omit<Track, 'addedAt' | 'dedupeKey'>> = [];
        for (const id of allIds) {
          const song = songMap.get(id);
          if (song) ordered.push(this.mapSongToTrack(song, privMap.get(id)));
        }
        return ordered;
      }

      return Array.from(songMap.values()).map((s) => this.mapSongToTrack(s, privMap.get(s.id)));
    } catch {
      return [];
    }
  }

  public async fetchDailyRecommendations(
    cred: ProviderCredential,
    limit = 20
  ): Promise<ProviderDailyRecommendationHit[]> {
    if (!cred?.cookieHeader || !cred.cookieHeader.includes('MUSIC_U=')) {
      return [];
    }
    const maxItems = Math.max(1, Math.min(30, limit));
    // NetEase v3/v1 daily endpoints behave reliably when `os=pc` is present in the Cookie header
    const enrichedCred: ProviderCredential = /(?:^|;\s*)os=/i.test(cred.cookieHeader)
      ? cred
      : { ...cred, cookieHeader: `${cred.cookieHeader}; os=pc` };

    for (const v3Url of [
      'https://music.163.com/api/v3/discovery/recommend/songs',
      'https://interface3.music.163.com/api/v3/discovery/recommend/songs',
    ]) {
      try {
        const v3 = await fetchNeteaseJson<{
          code?: number;
          data?: {
            dailySongs?: Array<NeteaseSongItem & { reason?: string; recommendReason?: string }>;
            recommendReasons?: Array<{ songId?: number; reason?: string }>;
          };
        }>(v3Url, enrichedCred, {
          method: 'POST',
          body: new URLSearchParams({ total: 'true' }),
          timeoutMs: 7_500,
        });
        const dailySongs = v3.data?.dailySongs ?? [];
        if (v3.code === 200 && dailySongs.length > 0) {
          const reasonById = new Map<number, string>();
          for (const rr of v3.data?.recommendReasons ?? []) {
            if (rr.songId && rr.reason) reasonById.set(rr.songId, rr.reason.trim());
          }
          return dailySongs.slice(0, maxItems).map((s) => ({
            track: this.mapSongToTrack(s, s.privilege),
            reasonText: (s.reason || s.recommendReason || reasonById.get(s.id) || '').trim() || '网易云每日推荐',
          }));
        }
      } catch {
        // Fall through cleanly to next endpoint
      }
    }

    try {
      const v1 = await fetchNeteaseJson<{
        code?: number;
        recommend?: Array<NeteaseSongItem & { reason?: string }>;
      }>('https://music.163.com/api/v1/discovery/recommend/songs', enrichedCred, {
        method: 'POST',
        body: new URLSearchParams({ total: 'true' }),
        timeoutMs: 7_000,
      });
      if (v1.code === 200 && Array.isArray(v1.recommend) && v1.recommend.length > 0) {
        return v1.recommend.slice(0, maxItems).map((s) => ({
          track: this.mapSongToTrack(s, s.privilege),
          reasonText: (s.reason || '').trim() || '网易云每日推荐',
        }));
      }
    } catch {
      // Graceful empty return
    }
    return [];
  }

  public async searchTracks(
    query: string,
    cred: ProviderCredential | null,
    limit = 20
  ): Promise<Array<Omit<Track, 'addedAt' | 'dedupeKey'>>> {
    const body = new URLSearchParams({
      s: query,
      type: '1',
      limit: String(limit),
      offset: '0',
    });
    const res = await fetchNeteaseJson<{
      code?: number;
      result?: { songs?: Array<NeteaseSongItem> };
    }>('https://music.163.com/api/cloudsearch/pc', cred, { method: 'POST', body });

    if (res.code !== 200 || !Array.isArray(res.result?.songs)) return [];
    return res.result.songs.map((s) => this.mapSongToTrack(s, s.privilege));
  }

  public async resolveStream(
    nativeId: string,
    cred: ProviderCredential | null,
    meta?: Record<string, unknown> | null
  ): Promise<ProviderStreamResolution> {
    const externalUrl = this.getExternalTrackUrl(nativeId);
    const pref = String(meta?.preferredQuality || 'max');
    const level =
      pref === 'standard'
        ? 'standard'
        : pref === 'high'
          ? 'exhigh'
          : pref === 'lossless'
            ? 'lossless'
            : 'jymaster';
    const encodeType = pref === 'standard' || pref === 'high' ? 'mp3' : 'flac';
    const body = new URLSearchParams({
      ids: JSON.stringify([Number(nativeId)]),
      level,
      encodeType,
    });

    try {
      const res = await fetchNeteaseJson<{
        code?: number;
        data?: Array<{
          id: number;
          url?: string | null;
          br?: number;
          sr?: number;
          type?: string;
          fee?: number;
          freeTrialInfo?: { start: number; end: number } | null;
          code?: number;
        }>;
      }>('https://interface3.music.163.com/api/song/enhance/player/url/v1', cred, {
        method: 'POST',
        body,
      });

      const item = res.data?.[0];
      if (!item) {
        return {
          trackId: `netease:${nativeId}`,
          provider: 'netease',
          url: null,
          playability: 'unavailable',
          reason: '网易云接口未返回有效音源',
          externalUrl,
          isTrial: false,
        };
      }

      if (item.freeTrialInfo && item.freeTrialInfo.end > item.freeTrialInfo.start) {
        const trialDurationMs = (item.freeTrialInfo.end - item.freeTrialInfo.start) * 1000;
        return {
          trackId: `netease:${nativeId}`,
          provider: 'netease',
          url: item.url ?? null,
          playability: 'trial_only',
          reason: `平台仅开放 ${Math.round(trialDurationMs / 1000)} 秒试听片段（需黑胶 VIP 整曲权益）`,
          externalUrl,
          isTrial: true,
          trialDurationMs,
        };
      }

      if (!item.url) {
        const isVipGate = item.fee === 1 || item.fee === 4;
        return {
          trackId: `netease:${nativeId}`,
          provider: 'netease',
          url: null,
          playability: isVipGate ? 'vip_required' : 'unavailable',
          reason: isVipGate
            ? '需要网易云黑胶 VIP 或数字专辑授权'
            : '当前曲目暂无在线版权',
          externalUrl,
          isTrial: false,
        };
      }

      const codec = (item.type || 'mp3').toUpperCase();
      return {
        trackId: `netease:${nativeId}`,
        provider: 'netease',
        url: item.url.replace(/^http:\/\//i, 'https://'),
        playability: 'playable',
        externalUrl,
        isTrial: false,
        audioSpec: {
          codec,
          bitrate: item.br,
          sampleRate: item.sr,
          lossless: codec === 'FLAC' || codec === 'WAV',
        },
        expiresAt: Date.now() + 15 * 60 * 1000,
      };
    } catch (err) {
      return {
        trackId: `netease:${nativeId}`,
        provider: 'netease',
        url: null,
        playability: 'unavailable',
        reason: `获取播放链接失败：${(err as Error).message}`,
        externalUrl,
        isTrial: false,
      };
    }
  }

  public async fetchLyrics(
    nativeId: string,
    cred: ProviderCredential | null
  ): Promise<ParsedLyrics | null> {
    try {
      const res = await fetchNeteaseJson<{
        code?: number;
        lrc?: { lyric?: string };
        tlyric?: { lyric?: string };
        romalrc?: { lyric?: string };
        yrc?: { lyric?: string };
      }>(
        `https://interface3.music.163.com/api/song/lyric/v1?id=${encodeURIComponent(nativeId)}&lv=1&tv=1&rv=1&yv=1`,
        cred
      );
      const raw = res.yrc?.lyric || res.lrc?.lyric;
      if (!raw) return null;
      return {
        format: res.yrc?.lyric ? 'yrc' : 'lrc',
        offsetMs: 0,
        lines: [],
        sourceLabel: '网易云音乐歌词',
        raw: JSON.stringify({
          primary: raw,
          translation: res.tlyric?.lyric ?? null,
          romaji: res.romalrc?.lyric ?? null,
          hintFormat: res.yrc?.lyric ? 'yrc' : 'lrc',
        }),
      };
    } catch {
      return null;
    }
  }

  private mapSongToTrack(
    song: NeteaseSongItem,
    priv?: NeteasePrivilegeItem
  ): Omit<Track, 'addedAt' | 'dedupeKey'> {
    const idStr = String(song.id);
    const artists = (song.ar ?? song.artists ?? []).map((a) => a.name).filter(Boolean).join(' / ') || '未知歌手';
    const album = song.al?.name ?? song.album?.name ?? '未知专辑';
    const rawCover = song.al?.picUrl ?? song.album?.picUrl ?? null;
    const cover = rawCover ? rawCover.replace(/^http:\/\//i, 'https://') : null;
    const durationMs = Number(song.dt ?? song.duration ?? 0);

    let playability: PlayabilityState = 'playable';
    let playabilityReason: string | null = null;
    if (priv) {
      if (priv.st !== undefined && priv.st < 0) {
        playability = 'unavailable';
        playabilityReason = '平台暂无版权';
      } else if (priv.pl === 0 && (priv.fee === 1 || priv.fee === 4)) {
        playability = priv.freeTrialPrivilege?.resConsumable ? 'trial_only' : 'vip_required';
        playabilityReason =
          playability === 'trial_only'
            ? '仅支持试听片段（需 VIP 权益）'
            : '需网易云 VIP / 数字专辑权限';
      }
    }

    return {
      trackId: `netease:${idStr}`,
      source: 'netease',
      nativeId: idStr,
      filePath: null,
      contentFingerprint: null,
      title: song.name || '未知曲目',
      artist: artists,
      album,
      discNumber: 1,
      trackNumber: Number(song.no ?? 0),
      durationMs,
      audioSpec: {
        codec: priv?.maxBrLevel === 'lossless' || priv?.maxBrLevel === 'hires' ? 'FLAC' : 'MP3',
        bitrate: priv?.pl ?? 320000,
        lossless: priv?.maxBrLevel === 'lossless' || priv?.maxBrLevel === 'hires',
      },
      coverCacheKey: cover,
      lyricRef: `provider:netease:${idStr}`,
      playability,
      playabilityReason,
      externalUrl: this.getExternalTrackUrl(idStr),
      isFavorite: false,
      folderPath: null,
      providerMeta: { fee: song.fee ?? priv?.fee ?? 0, remoteCoverUrl: cover },
    };
  }
}

interface NeteaseSongItem {
  id: number;
  name: string;
  dt?: number;
  duration?: number;
  no?: number;
  fee?: number;
  ar?: Array<{ name: string }>;
  artists?: Array<{ name: string }>;
  al?: { name?: string; picUrl?: string };
  album?: { name?: string; picUrl?: string };
  privilege?: NeteasePrivilegeItem;
}

interface NeteasePrivilegeItem {
  id: number;
  fee?: number;
  st?: number;
  pl?: number;
  maxBrLevel?: string;
  freeTrialPrivilege?: { resConsumable?: boolean };
}
