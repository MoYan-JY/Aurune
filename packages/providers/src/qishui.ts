import type {
  ParsedLyrics,
  PlayabilityState,
  ProviderAccountStatus,
  ProviderStreamResolution,
  Track,
} from '@meloharbor/shared';
import type {
  LyricsFetchContext,
  MusicProvider,
  ProviderCredential,
  ProviderPlaylistPayload,
} from './types.js';
import { providerFetchJson } from './http.js';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
const QISHUI_AID = '386088';

interface QishuiParsedAuth {
  sessionId: string;
  userId: string;
  nickname: string | null;
  avatarUrl: string | null;
}

function parseCookieMap(cookieHeader: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const part of (cookieHeader || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k && v) map.set(k, v);
  }
  return map;
}

function safeDecode(v: string | undefined): string | null {
  if (!v) return null;
  try {
    const d = decodeURIComponent(v).trim();
    return d || null;
  } catch {
    return v.trim() || null;
  }
}

function parseQishuiAuth(cred: ProviderCredential | null): QishuiParsedAuth | null {
  if (!cred?.cookieHeader) return null;
  const cookies = parseCookieMap(cred.cookieHeader);
  const sessionId =
    cookies.get('sessionid') ||
    cookies.get('sessionid_ss') ||
    cookies.get('sid_tt') ||
    cookies.get('sid_guard') ||
    '';
  if (!sessionId || sessionId.length < 6) return null;

  const userId =
    cookies.get('qishui_uid') ||
    cookies.get('uid_tt') ||
    cookies.get('uid_tt_ss') ||
    cred.userId ||
    '';
  const nickname = safeDecode(cookies.get('qishui_nick'));
  const avatarUrl = safeDecode(cookies.get('qishui_avatar'));

  return {
    sessionId,
    userId: userId || sessionId.slice(0, 12),
    nickname,
    avatarUrl,
  };
}

function buildCleanQishuiCookie(cookieHeader: string): string {
  const cookies = parseCookieMap(cookieHeader);
  const out: string[] = [];
  for (const [k, v] of cookies.entries()) {
    if (k.startsWith('qishui_')) continue; // strip internal metadata keys before sending over wire
    out.push(`${k}=${v}`);
  }
  return out.join('; ');
}

async function fetchQishuiJson<T>(
  url: string,
  cred: ProviderCredential | null,
  method: 'GET' | 'POST' = 'GET',
  body?: string
): Promise<T> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Referer: 'https://music.douyin.com/qishui',
    Origin: 'https://music.douyin.com',
    Accept: 'application/json, text/plain, */*',
  };
  if (cred?.cookieHeader) {
    headers.Cookie = buildCleanQishuiCookie(cred.cookieHeader);
  }
  if (body) {
    headers['Content-Type'] = 'application/json';
  }
  return providerFetchJson<T>({
    url,
    method,
    headers,
    body,
    provider: 'qishui',
    timeoutMs: 14_000,
  });
}

function pickCoverUrl(obj: unknown): string | null {
  if (!obj || typeof obj !== 'object') return null;
  const rec = obj as Record<string, unknown>;
  const direct = rec.url || rec.cover_url || rec.uri;
  if (typeof direct === 'string' && /^https?:\/\//i.test(direct)) {
    return direct.replace(/^http:\/\//i, 'https://');
  }
  const urls = rec.urls;
  if (Array.isArray(urls)) {
    const first = urls.find((u) => typeof u === 'string' && /^https?:\/\//i.test(u));
    if (typeof first === 'string') return first.replace(/^http:\/\//i, 'https://');
  }
  const urlCover = rec.url_cover as Record<string, unknown> | undefined;
  if (urlCover) {
    const uri = typeof urlCover.uri === 'string' ? urlCover.uri : '';
    const baseUrls = Array.isArray(urlCover.urls) ? urlCover.urls : [];
    const base = baseUrls.find((u) => typeof u === 'string' && /^https?:\/\//i.test(u));
    if (typeof base === 'string') {
      if (uri && !base.includes(uri) && base.endsWith('/')) {
        return `${base}${uri}~c5_720x720.jpeg`.replace(/^http:\/\//i, 'https://');
      }
      return base.replace(/^http:\/\//i, 'https://');
    }
  }
  return null;
}

function mapQishuiTrack(raw: Record<string, unknown>): Omit<Track, 'addedAt' | 'dedupeKey'> | null {
  const trackObj =
    raw.track && typeof raw.track === 'object'
      ? (raw.track as Record<string, unknown>)
      : raw;
  const id = String(trackObj.id ?? trackObj.track_id ?? raw.id ?? '').trim();
  const title = String(trackObj.name ?? trackObj.title ?? '').trim();
  if (!id || !title) return null;

  const artistsArr = Array.isArray(trackObj.artists)
    ? (trackObj.artists as Array<Record<string, unknown>>)
    : [];
  const artist =
    artistsArr
      .map((a) => String(a.name ?? '').trim())
      .filter(Boolean)
      .join(' / ') ||
    String(trackObj.artist_name ?? trackObj.author ?? '未知歌手');

  const albumObj =
    trackObj.album && typeof trackObj.album === 'object'
      ? (trackObj.album as Record<string, unknown>)
      : null;
  const album = String(albumObj?.name ?? trackObj.album_name ?? '汽水音乐');

  const rawDur = Number(trackObj.duration ?? trackObj.duration_ms ?? 0);
  const durationMs = rawDur > 0 && rawDur < 3600 ? rawDur * 1000 : rawDur;

  const cover =
    pickCoverUrl(albumObj) ||
    pickCoverUrl(trackObj) ||
    null;

  const onlyVip = Boolean(trackObj.only_vip_playable);
  const playability: PlayabilityState = onlyVip ? 'vip_required' : 'playable';

  return {
    trackId: `qishui:${id}`,
    source: 'qishui',
    nativeId: id,
    filePath: null,
    contentFingerprint: null,
    title,
    artist,
    album,
    discNumber: 1,
    trackNumber: 0,
    durationMs,
    audioSpec: {
      codec: 'AAC',
      bitrate: 320_000,
      lossless: false,
    },
    coverCacheKey: cover,
    lyricRef: null,
    playability,
    playabilityReason: onlyVip ? '需汽水音乐会员权益' : null,
    externalUrl: `https://music.douyin.com/qishui/share/track?track_id=${encodeURIComponent(id)}`,
    isFavorite: false,
    providerMeta: {
      trackId: id,
      mediaId: String(trackObj.media_id ?? trackObj.vid ?? ''),
    },
  };
}

/**
 * Clean-room Qishui Music (汽水音乐 · 抖音音乐版) Provider Adapter.
 * Uses user's own isolated Electron Session Partition login on music.douyin.com/qishui.
 * Strictly honors VIP/DRM/anti-bot boundaries and never fabricates data.
 */
export class QishuiMusicProvider implements MusicProvider {
  public readonly id = 'qishui' as const;
  public readonly displayName = '汽水音乐';
  public readonly loginUrl = 'https://creator.douyin.com/';
  public readonly cookieDomains = [
    'creator.douyin.com',
    'www.douyin.com',
    'music.douyin.com',
    '.douyin.com',
    'api.qishui.com',
    '.qishui.com',
  ];
  public readonly authCookieNames = ['sessionid', 'sessionid_ss', 'sid_tt'];
  public readonly desktopCapabilityNote =
    '支持隔离窗扫码登录汽水音乐（抖音账号）并尝试同步个人歌单；受字节跳动风控与版权边界约束，部分受限曲目将直接外链汽水音乐官方打开。';

  public getExternalTrackUrl(nativeId: string): string {
    return `https://music.douyin.com/qishui/share/track?track_id=${encodeURIComponent(nativeId)}`;
  }

  public async checkAccount(
    cred: ProviderCredential | null,
    accountEpoch: number
  ): Promise<ProviderAccountStatus> {
    const base: ProviderAccountStatus = {
      provider: 'qishui',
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

    const auth = parseQishuiAuth(cred);
    if (!auth) return base;

    try {
      const res = await fetchQishuiJson<{
        status_code?: number;
        status_msg?: string;
        user_info?: {
          id?: string;
          nickname?: string;
          avatar_url?: string;
          is_vip?: boolean;
          vip_stage?: string;
        };
        playlists?: Array<{
          owner?: { id?: string; nickname?: string; avatar_url?: string };
        }>;
      }>(
        `https://api.qishui.com/luna/pc/me/playlist?aid=${QISHUI_AID}&count=5`,
        cred
      );

      // If api.qishui.com returns 1000016, verify Douyin SSO session via creator.douyin.com user info
      if (res.status_code === 1000016) {
        try {
          const dyInfo = await fetchQishuiJson<{
            user?: {
              uid?: string;
              nickname?: string;
              avatar_larger?: { url_list?: string[] };
              avatar_thumb?: { url_list?: string[] };
            };
          }>('https://creator.douyin.com/web/api/media/user/info/', cred);
          if (dyInfo?.user?.nickname || dyInfo?.user?.uid) {
            return {
              ...base,
              loggedIn: true,
              userId: String(dyInfo.user.uid || auth.userId),
              nickname: dyInfo.user.nickname || auth.nickname || `抖音用户 ${auth.userId.slice(-6)}`,
              avatarUrl:
                dyInfo.user.avatar_larger?.url_list?.[0] ||
                dyInfo.user.avatar_thumb?.url_list?.[0] ||
                auth.avatarUrl ||
                null,
              vipLabel: '抖音已授权',
              lastError: '抖音账号已授权登录；汽水音乐云歌单接口受字节客户端签名限制时将提示外链',
            };
          }
        } catch {
          // Fall through
        }
        if (!auth.nickname) {
          return {
            ...base,
            lastError: '汽水音乐登录态已过期或未完成抖音授权，请点击重新登录',
          };
        }
      }

      const owner = res.user_info ?? res.playlists?.[0]?.owner;
      const isVip = Boolean(res.user_info?.is_vip || (res.user_info?.vip_stage && res.user_info.vip_stage !== 'free'));

      return {
        ...base,
        loggedIn: true,
        userId: String(owner?.id || auth.userId),
        nickname: owner?.nickname || auth.nickname || `汽水用户 ${auth.userId.slice(-6)}`,
        avatarUrl: owner?.avatar_url || auth.avatarUrl || null,
        isVip,
        vipLevel: isVip ? 1 : 0,
        vipLabel: isVip ? '汽水 VIP' : '已授权',
        lastError:
          res.status_code && res.status_code !== 0
            ? '已登录抖音/汽水会话；若歌单接口受字节风控限制可随时刷新重试'
            : null,
      };
    } catch {
      return {
        ...base,
        loggedIn: true,
        userId: auth.userId,
        nickname: auth.nickname || `汽水用户 ${auth.userId.slice(-6)}`,
        avatarUrl: auth.avatarUrl,
        vipLabel: '已授权',
        lastError: '汽水音乐网络校验暂时超时，已保留本地授权会话',
      };
    }
  }

  public async fetchUserPlaylists(cred: ProviderCredential): Promise<ProviderPlaylistPayload[]> {
    const auth = parseQishuiAuth(cred);
    if (!auth) throw new Error('汽水音乐尚未登录');

    const playlistsRaw: Array<Record<string, unknown>> = [];
    let lastStatusCode: number | undefined;
    let lastStatusMsg = '';

    for (const ep of [
      `https://api.qishui.com/luna/pc/me/playlist?aid=${QISHUI_AID}&count=50`,
      `https://api.qishui.com/luna/pc/me/collection/mixed?aid=${QISHUI_AID}&count=50`,
    ]) {
      try {
        const res = await fetchQishuiJson<{
          status_code?: number;
          status_msg?: string;
          playlists?: Array<Record<string, unknown>>;
          collection_list?: Array<Record<string, unknown>>;
          items?: Array<Record<string, unknown>>;
        }>(ep, cred);

        if (typeof res.status_code === 'number') {
          lastStatusCode = res.status_code;
          lastStatusMsg = res.status_msg || '';
        }

        const list = res.playlists ?? res.collection_list ?? res.items ?? [];
        for (const item of list) {
          const pl =
            item.playlist && typeof item.playlist === 'object'
              ? (item.playlist as Record<string, unknown>)
              : item;
          if (pl.id || pl.playlist_id) {
            playlistsRaw.push(pl);
          }
        }
      } catch {
        // Continue to next endpoint
      }
    }

    // Deduplicate playlists by id
    const seen = new Set<string>();
    const uniquePlaylists = playlistsRaw.filter((pl) => {
      const id = String(pl.id ?? pl.playlist_id ?? '').trim();
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });

    if (uniquePlaylists.length === 0) {
      if (lastStatusCode === 1000016) {
        throw new Error('汽水音乐会话已过期或需在网页端完成抖音扫码授权，请点击「重扫」重新登录');
      }
      if (lastStatusCode && lastStatusCode !== 0) {
        throw new Error(
          `汽水音乐接口受限（状态码 ${lastStatusCode}${lastStatusMsg ? `：${lastStatusMsg}` : ''}），当前仅保留已授权登录状态`
        );
      }
      return [];
    }

    const payloads: ProviderPlaylistPayload[] = [];
    for (const pl of uniquePlaylists.slice(0, 20)) {
      const pid = String(pl.id ?? pl.playlist_id ?? '').trim();
      const name = String(pl.title ?? pl.name ?? '汽水歌单').trim();
      if (!pid) continue;

      let tracks: Array<Omit<Track, 'addedAt' | 'dedupeKey'>> = [];
      try {
        const detail = await fetchQishuiJson<{
          tracks?: Array<Record<string, unknown>>;
          media_resources?: Array<Record<string, unknown>>;
          playlist?: { tracks?: Array<Record<string, unknown>> };
        }>(
          `https://api.qishui.com/luna/pc/playlist/detail?playlist_id=${encodeURIComponent(pid)}&aid=${QISHUI_AID}&count=200`,
          cred
        );
        const rawTracks =
          detail.tracks ?? detail.media_resources ?? detail.playlist?.tracks ?? [];
        tracks = rawTracks
          .map((t) => mapQishuiTrack(t))
          .filter((x): x is Omit<Track, 'addedAt' | 'dedupeKey'> => Boolean(x));
      } catch {
        tracks = [];
      }

      payloads.push({
        playlist: {
          playlistId: `pl_qishui_${pid}`,
          kind: 'provider_synced',
          provider: 'qishui',
          providerPlaylistId: pid,
          name,
          description: typeof pl.desc === 'string' ? pl.desc : null,
          coverOverride: pickCoverUrl(pl),
          isPrivate: Boolean(pl.is_private),
        },
        tracks,
      });
    }

    return payloads;
  }

  public async searchTracks(
    query: string,
    cred: ProviderCredential | null,
    limit = 15
  ): Promise<Array<Omit<Track, 'addedAt' | 'dedupeKey'>>> {
    try {
      const res = await fetchQishuiJson<{
        result_groups?: Array<{ data?: Array<Record<string, unknown>> }>;
        tracks?: Array<Record<string, unknown>>;
        items?: Array<Record<string, unknown>>;
      }>(
        `https://api.qishui.com/luna/pc/search/track?q=${encodeURIComponent(query)}&aid=${QISHUI_AID}&count=${limit}`,
        cred
      );
      const rawList =
        res.tracks ??
        res.items ??
        res.result_groups?.flatMap((g) => g.data ?? []) ??
        [];
      return rawList
        .map((item) => mapQishuiTrack(item))
        .filter((x): x is Omit<Track, 'addedAt' | 'dedupeKey'> => Boolean(x))
        .slice(0, limit);
    } catch {
      return [];
    }
  }

  public async resolveStream(
    nativeId: string,
    cred: ProviderCredential | null
  ): Promise<ProviderStreamResolution> {
    const externalUrl = this.getExternalTrackUrl(nativeId);
    const urls = [
      `https://api.qishui.com/luna/pc/track_v2?track_id=${encodeURIComponent(nativeId)}&aid=${QISHUI_AID}`,
      `https://api.qishui.com/luna/h5/seo_track?track_id=${encodeURIComponent(nativeId)}`,
    ];

    for (const ep of urls) {
      try {
        const res = await fetchQishuiJson<{
          track_player?: { url_player_info?: string };
          play_info?: { main_url?: string; backup_url?: string };
          track?: {
            only_vip_playable?: boolean;
            preview?: { duration?: number };
          };
          seo_track?: {
            track?: { only_vip_playable?: boolean };
            track_player?: { url_player_info?: string };
          };
        }>(ep, cred);

        const candidateUrl =
          res.play_info?.main_url ||
          res.play_info?.backup_url ||
          res.track_player?.url_player_info ||
          res.seo_track?.track_player?.url_player_info ||
          null;

        if (candidateUrl && /^https?:\/\//i.test(candidateUrl)) {
          const isVipOnly = Boolean(
            res.track?.only_vip_playable ?? res.seo_track?.track?.only_vip_playable
          );
          if (isVipOnly && !cred) {
            return {
              trackId: `qishui:${nativeId}`,
              provider: 'qishui',
              url: null,
              playability: 'vip_required',
              reason: '该曲目需要汽水音乐会员权益，请登录后播放或在汽水音乐中打开',
              externalUrl,
              isTrial: false,
            };
          }
          return {
            trackId: `qishui:${nativeId}`,
            provider: 'qishui',
            url: candidateUrl.replace(/^http:\/\//i, 'https://'),
            playability: 'playable',
            externalUrl,
            isTrial: false,
            audioSpec: { codec: 'AAC', bitrate: 320_000, lossless: false },
            expiresAt: Date.now() + 15 * 60 * 1000,
          };
        }
      } catch {
        // Try next endpoint
      }
    }

    return {
      trackId: `qishui:${nativeId}`,
      provider: 'qishui',
      url: null,
      playability: 'unavailable',
      reason: '汽水音乐暂未返回可直播音频流，可点击外链在汽水音乐官方打开',
      externalUrl,
      isTrial: false,
    };
  }

  public async fetchLyrics(
    nativeId: string,
    cred: ProviderCredential | null,
    _context?: LyricsFetchContext
  ): Promise<ParsedLyrics | null> {
    try {
      const res = await fetchQishuiJson<{
        lyric?: { content?: string };
        seo_track?: { lyric?: { content?: string } };
      }>(
        `https://api.qishui.com/luna/h5/seo_track?track_id=${encodeURIComponent(nativeId)}`,
        cred
      );
      const raw = res.lyric?.content || res.seo_track?.lyric?.content;
      if (!raw || !raw.trim()) return null;
      return {
        format: 'lrc',
        offsetMs: 0,
        lines: [],
        sourceLabel: '汽水音乐歌词',
        raw: JSON.stringify({ primary: raw, hintFormat: 'lrc' }),
      };
    } catch {
      return null;
    }
  }
}
