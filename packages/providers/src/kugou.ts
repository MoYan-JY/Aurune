import type {
  ParsedLyrics,
  PlayabilityState,
  ProviderAccountStatus,
  ProviderStreamResolution,
  Track,
} from '@meloharbor/shared';
import type { MusicProvider, ProviderCredential, ProviderPlaylistPayload } from './types.js';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

function extractCookieValue(cookieHeader: string, key: string): string | null {
  const m = new RegExp(`(?:^|;\\s*)${key}=([^;]+)`).exec(cookieHeader);
  return m ? decodeURIComponent(m[1]) : null;
}

async function fetchKugouJson<T>(
  url: string,
  cred: ProviderCredential | null,
  timeoutMs = 9000
): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {
      'User-Agent': USER_AGENT,
      Referer: 'https://www.kugou.com/',
    };
    if (cred?.cookieHeader) {
      headers.Cookie = cred.cookieHeader;
    }
    const res = await fetch(url, { headers, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export class KugouMusicProvider implements MusicProvider {
  public readonly id = 'kugou' as const;
  public readonly displayName = '酷狗音乐';
  public readonly loginUrl = 'https://www.kugou.com/';
  public readonly cookieDomains = ['.kugou.com', 'www.kugou.com'];
  public readonly authCookieNames = ['t', 'KugooID', 'userid'];
  public readonly desktopCapabilityNote =
    '使用用户自有酷狗账号网页/扫码授权（独立 Partition + Windows DPAPI 加密）；支持豪华 VIP 权益探针与 KRC/LRC 歌词，严格遵守平台试听与版权限制。';

  public getExternalTrackUrl(nativeId: string): string {
    return `https://www.kugou.com/mixsong/${encodeURIComponent(nativeId)}.html`;
  }

  public async checkAccount(
    cred: ProviderCredential | null,
    accountEpoch: number
  ): Promise<ProviderAccountStatus> {
    const base: ProviderAccountStatus = {
      provider: 'kugou',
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

    if (!cred?.cookieHeader) return base;
    const token = extractCookieValue(cred.cookieHeader, 't') || cred.token;
    const userId =
      extractCookieValue(cred.cookieHeader, 'KugooID') ||
      extractCookieValue(cred.cookieHeader, 'userid') ||
      cred.userId;

    if (!token || !userId) {
      return base;
    }

    try {
      const res = await fetchKugouJson<{
        status?: number;
        data?: {
          nickname?: string;
          pic?: string;
          is_vip?: number;
          vip_type?: number;
          vip_end_time?: string;
        };
      }>(
        `https://gateway.kugou.com/v1/get_user_info?userid=${encodeURIComponent(userId)}&token=${encodeURIComponent(token)}`,
        cred
      );

      if (res.status !== 1 && !res.data?.nickname) {
        // Still allow valid web cookie presence with gentle warning if gateway signature required
        return {
          ...base,
          loggedIn: true,
          userId,
          nickname: `酷狗用户 ${userId}`,
          vipLabel: '已授权网页会话',
          lastError: null,
        };
      }

      const isVip = Number(res.data?.is_vip ?? 0) === 1 || Number(res.data?.vip_type ?? 0) > 0;
      return {
        ...base,
        loggedIn: true,
        userId,
        nickname: res.data?.nickname || `酷狗用户 ${userId}`,
        avatarUrl: res.data?.pic ?? null,
        isVip,
        vipLevel: Number(res.data?.vip_type ?? 0),
        vipLabel: isVip ? '酷狗豪华 VIP' : '普通账号',
        expiresAt: res.data?.vip_end_time ?? null,
      };
    } catch (err) {
      return {
        ...base,
        loggedIn: Boolean(token && userId),
        userId,
        nickname: `酷狗用户 ${userId}`,
        lastError: `权益探针网络受限：${(err as Error).message}`,
      };
    }
  }

  public async fetchUserPlaylists(cred: ProviderCredential): Promise<ProviderPlaylistPayload[]> {
    const status = await this.checkAccount(cred, 0);
    if (!status.loggedIn || !status.userId) {
      throw new Error('酷狗账号未登录或会话已失效');
    }

    const token = extractCookieValue(cred.cookieHeader, 't') || cred.token || '';
    try {
      const res = await fetchKugouJson<{
        status?: number;
        data?: {
          info?: Array<{
            listid?: number;
            global_collection_id?: string;
            name?: string;
            pic?: string;
            is_pri?: number;
          }>;
        };
      }>(
        `https://gateway.kugou.com/v3/get_user_playlist?userid=${encodeURIComponent(status.userId)}&token=${encodeURIComponent(token)}&pagesize=30`,
        cred
      );

      const lists = res.data?.info ?? [];
      const out: ProviderPlaylistPayload[] = [];
      for (const item of lists.slice(0, 15)) {
        const pid = String(item.global_collection_id ?? item.listid ?? '');
        if (!pid) continue;
        out.push({
          playlist: {
            playlistId: `kugou_pl_${pid}`,
            kind: 'provider_synced',
            provider: 'kugou',
            providerPlaylistId: pid,
            name: item.name || '酷狗歌单',
            description: null,
            coverOverride: item.pic ? item.pic.replace('{size}', '400') : null,
            isPrivate: Number(item.is_pri ?? 0) === 1,
          },
          tracks: [],
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  public async searchTracks(
    query: string,
    cred: ProviderCredential | null,
    limit = 20
  ): Promise<Array<Omit<Track, 'addedAt' | 'dedupeKey'>>> {
    try {
      const res = await fetchKugouJson<{
        status?: number;
        data?: {
          lists?: Array<{
            FileHash?: string;
            SQFileHash?: string;
            SongName?: string;
            SingerName?: string;
            AlbumName?: string;
            AlbumID?: string;
            EMixSongID?: string;
            Duration?: number;
            Privilege?: number;
            PayType?: number;
          }>;
        };
      }>(
        `https://songsearch.kugou.com/song_search_v2?keyword=${encodeURIComponent(query)}&page=1&pagesize=${limit}`,
        cred
      );

      const lists = res.data?.lists ?? [];
      return lists
        .filter((s) => Boolean(s.FileHash || s.EMixSongID))
        .map((s) => {
          const nativeId = s.EMixSongID || s.FileHash || '';
          const priv = Number(s.Privilege ?? 0);
          let playability: PlayabilityState = 'playable';
          let playabilityReason: string | null = null;
          if (priv >= 10) {
            playability = 'vip_required';
            playabilityReason = '需酷狗豪华 VIP 或数字专辑权限';
          }
          const clean = (v?: string) => (v ?? '').replace(/<\/?em>/g, '').trim();
          return {
            trackId: `kugou:${nativeId}`,
            source: 'kugou',
            nativeId,
            filePath: null,
            contentFingerprint: null,
            title: clean(s.SongName) || '未知曲目',
            artist: clean(s.SingerName) || '未知歌手',
            album: clean(s.AlbumName) || '酷狗音乐',
            discNumber: 1,
            trackNumber: 0,
            durationMs: Math.round(Number(s.Duration ?? 0) * 1000),
            audioSpec: {
              codec: s.SQFileHash ? 'FLAC' : 'MP3',
              lossless: Boolean(s.SQFileHash),
            },
            coverCacheKey: null,
            lyricRef: `provider:kugou:${s.FileHash || nativeId}`,
            playability,
            playabilityReason,
            externalUrl: this.getExternalTrackUrl(nativeId),
            isFavorite: false,
            folderPath: null,
            providerMeta: { hash: s.FileHash, albumId: s.AlbumID, mixId: s.EMixSongID },
          };
        });
    } catch {
      return [];
    }
  }

  public async resolveStream(
    nativeId: string,
    cred: ProviderCredential | null,
    meta?: Record<string, unknown> | null
  ): Promise<ProviderStreamResolution> {
    const externalUrl = this.getExternalTrackUrl(nativeId);
    const hash = String(meta?.hash ?? nativeId);
    const albumId = String(meta?.albumId ?? '');
    const url = `https://wwwapi.kugou.com/yy/index.php?r=play/getdata&hash=${encodeURIComponent(hash)}&album_id=${encodeURIComponent(albumId)}`;

    try {
      const res = await fetchKugouJson<{
        status?: number;
        data?: {
          play_url?: string;
          is_free_part?: number;
          timelength?: number;
          bitrate?: number;
          privilege?: number;
          lyrics?: string;
        };
      }>(url, cred);

      const d = res.data;
      if (!d || !d.play_url) {
        return {
          trackId: `kugou:${nativeId}`,
          provider: 'kugou',
          url: null,
          playability: Number(d?.privilege ?? 0) >= 8 ? 'vip_required' : 'unavailable',
          reason:
            Number(d?.privilege ?? 0) >= 8
              ? '需要酷狗豪华 VIP 整曲授权'
              : '酷狗当前曲目无在线播放权限',
          externalUrl,
          isTrial: false,
        };
      }

      if (Number(d.is_free_part ?? 0) === 1) {
        return {
          trackId: `kugou:${nativeId}`,
          provider: 'kugou',
          url: d.play_url,
          playability: 'trial_only',
          reason: '平台仅返回试听片段（需酷狗 VIP 整曲权益）',
          externalUrl,
          isTrial: true,
          trialDurationMs: 60_000,
        };
      }

      return {
        trackId: `kugou:${nativeId}`,
        provider: 'kugou',
        url: d.play_url.replace(/^http:\/\//i, 'https://'),
        playability: 'playable',
        externalUrl,
        isTrial: false,
        audioSpec: {
          codec: (d.bitrate ?? 128) >= 700 ? 'FLAC' : 'MP3',
          bitrate: (d.bitrate ?? 128) * 1000,
          lossless: (d.bitrate ?? 128) >= 700,
        },
        expiresAt: Date.now() + 15 * 60 * 1000,
      };
    } catch (err) {
      return {
        trackId: `kugou:${nativeId}`,
        provider: 'kugou',
        url: null,
        playability: 'unavailable',
        reason: `酷狗音源请求失败：${(err as Error).message}`,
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
      const res = await fetchKugouJson<{
        status?: number;
        data?: { lyrics?: string };
      }>(
        `https://wwwapi.kugou.com/yy/index.php?r=play/getdata&hash=${encodeURIComponent(nativeId)}`,
        cred
      );
      const raw = res.data?.lyrics;
      if (!raw) return null;
      return {
        format: 'lrc',
        offsetMs: 0,
        lines: [],
        sourceLabel: '酷狗音乐歌词',
        raw: JSON.stringify({ primary: raw, hintFormat: 'lrc' }),
      };
    } catch {
      return null;
    }
  }
}
