import {
  createQishuiApi,
  createQishuiDeviceId,
  isQishuiDeviceId,
  type QishuiApi,
  type QishuiAudioSource,
  type QishuiSession,
  type QishuiSessionStore,
} from 'qishui-music-api';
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
import { createProviderCompatibleFetch } from './http.js';

function parseQishuiSession(cred: ProviderCredential | null): QishuiSession | null {
  if (!cred?.token) return null;
  try {
    const parsed = JSON.parse(cred.token) as Partial<QishuiSession>;
    if (
      parsed &&
      isQishuiDeviceId(parsed.deviceId) &&
      typeof parsed.userId === 'string' &&
      parsed.userId.length > 0 &&
      typeof parsed.ticket === 'string' &&
      parsed.ticket.length > 0 &&
      typeof parsed.guardKey === 'string' &&
      parsed.guardKey.length > 0
    ) {
      return parsed as QishuiSession;
    }
  } catch {
    // Non-JSON or legacy web cookie token
  }
  return null;
}

function hasLegacyWebCookieOnly(cred: ProviderCredential | null): boolean {
  if (!cred) return false;
  if (parseQishuiSession(cred)) return false;
  return Boolean(
    cred.cookieHeader &&
      (cred.cookieHeader.includes('sessionid') || cred.cookieHeader.includes('sid_tt'))
  );
}

function pickImageUrl(obj: unknown): string | null {
  if (!obj) return null;
  if (typeof obj === 'string') {
    const trimmed = obj.trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed.replace(/^http:\/\//i, 'https://') : null;
  }
  if (typeof obj !== 'object') return null;
  const rec = obj as Record<string, unknown>;

  for (const key of ['url', 'cover_url', 'avatar_url', 'medium_avatar_url', 'thumb_avatar_url']) {
    const val = rec[key];
    if (typeof val === 'string' && /^https?:\/\//i.test(val)) {
      return val.replace(/^http:\/\//i, 'https://');
    }
    if (val && typeof val === 'object') {
      const nested = pickImageUrl(val);
      if (nested) return nested;
    }
  }

  for (const nestedKey of ['url_cover', 'cover', 'url_player_bg']) {
    if (rec[nestedKey] && typeof rec[nestedKey] === 'object') {
      const nested = pickImageUrl(rec[nestedKey]);
      if (nested) return nested;
    }
  }

  const uri = typeof rec.uri === 'string' ? rec.uri.trim() : '';
  const list = Array.isArray(rec.urls)
    ? rec.urls
    : Array.isArray(rec.url_list)
      ? rec.url_list
      : [];
  const base = list.find((u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u));
  if (base) {
    const cleanBase = base.replace(/^http:\/\//i, 'https://');
    if (uri && !cleanBase.includes(uri) && cleanBase.endsWith('/')) {
      return `${cleanBase}${uri}~c5_720x720.jpeg`;
    }
    return cleanBase;
  }
  return null;
}

function formatMsAsLrcStamp(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const min = Math.floor(clamped / 60_000);
  const sec = Math.floor((clamped % 60_000) / 1000);
  const centi = Math.floor((clamped % 1000) / 10);
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(centi).padStart(2, '0')}`;
}

function mapQishuiCarTrack(raw: Record<string, unknown>): Omit<Track, 'addedAt' | 'dedupeKey'> | null {
  const base =
    raw.base_info && typeof raw.base_info === 'object'
      ? (raw.base_info as Record<string, unknown>)
      : raw;
  const related =
    raw.related_info && typeof raw.related_info === 'object'
      ? (raw.related_info as Record<string, unknown>)
      : {};
  const display =
    raw.display_info && typeof raw.display_info === 'object'
      ? (raw.display_info as Record<string, unknown>)
      : {};
  const commerce =
    raw.commerce_info && typeof raw.commerce_info === 'object'
      ? (raw.commerce_info as Record<string, unknown>)
      : {};

  const id = String(raw.id ?? base.id ?? base.track_id ?? '').trim();
  const title = String(base.name ?? base.title ?? raw.name ?? raw.title ?? '').trim();
  if (!id || !title) return null;

  const artistsRaw =
    (Array.isArray(related.artists) ? related.artists : null) ??
    (Array.isArray(base.artists) ? base.artists : null) ??
    (Array.isArray(raw.artists) ? raw.artists : null) ??
    [];
  const artist =
    (artistsRaw as Array<Record<string, unknown>>)
      .map((a) => String(a?.name ?? a?.artist_name ?? '').trim())
      .filter(Boolean)
      .join(' / ') ||
    String(base.artist_name ?? raw.artist_name ?? '未知歌手');

  const albumObj =
    (related.album && typeof related.album === 'object'
      ? (related.album as Record<string, unknown>)
      : null) ??
    (base.album && typeof base.album === 'object' ? (base.album as Record<string, unknown>) : null) ??
    (raw.album && typeof raw.album === 'object' ? (raw.album as Record<string, unknown>) : null);
  const album = String(albumObj?.name ?? base.album_name ?? raw.album_name ?? '汽水音乐').trim() || '汽水音乐';

  const rawDur = Number(base.duration ?? base.duration_ms ?? raw.duration ?? 0);
  const durationMs = rawDur > 0 && rawDur < 3600 ? rawDur * 1000 : rawDur;

  const cover =
    pickImageUrl(albumObj?.url_cover) ||
    pickImageUrl(albumObj) ||
    pickImageUrl(display.url_cover) ||
    pickImageUrl(base.url_cover) ||
    pickImageUrl(display) ||
    pickImageUrl(base) ||
    null;

  const onlyVip = Boolean(commerce.only_vip_playable ?? base.only_vip_playable);
  const playability: PlayabilityState = 'playable';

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
      bitrate: 192_000,
      lossless: false,
    },
    coverCacheKey: cover,
    lyricRef: null,
    playability,
    playabilityReason: onlyVip ? '汽水 VIP 曲目（登录会员可完整播放）' : null,
    externalUrl: `https://music.douyin.com/qishui/share/track?track_id=${encodeURIComponent(id)}`,
    isFavorite: false,
    providerMeta: {
      trackId: id,
      onlyVip,
    },
  };
}

function extractQishuiLyricsBundle(
  lyricInfo: Record<string, unknown>
): { primary: string; translation?: string | null; hintFormat: ParsedLyrics['format'] } | null {
  const lyricObj =
    lyricInfo.lyric && typeof lyricInfo.lyric === 'object'
      ? (lyricInfo.lyric as Record<string, unknown>)
      : lyricInfo;

  let primary =
    (typeof lyricObj.content === 'string' && lyricObj.content.trim()) ||
    (typeof lyricInfo.content === 'string' && lyricInfo.content.trim()) ||
    (typeof lyricObj.lrc === 'string' && lyricObj.lrc.trim()) ||
    (typeof lyricObj.krc === 'string' && lyricObj.krc.trim()) ||
    '';

  let translation: string | null = null;
  const transObj = lyricInfo.translations ?? lyricObj.translations;
  if (transObj && typeof transObj === 'object') {
    const rec = transObj as Record<string, unknown>;
    const cn = rec.cn ?? rec['zh-CN'] ?? rec.zh ?? Object.values(rec)[0];
    if (typeof cn === 'string' && cn.trim()) {
      translation = cn.trim();
    } else if (cn && typeof cn === 'object' && typeof (cn as Record<string, unknown>).content === 'string') {
      translation = String((cn as Record<string, unknown>).content).trim() || null;
    }
  }
  if (!translation && typeof lyricInfo.translated_lyric === 'string' && lyricInfo.translated_lyric.trim()) {
    translation = lyricInfo.translated_lyric.trim();
  }

  // Handle structured Qishui car-API sentences array if raw LRC content wasn't embedded
  if (!primary && Array.isArray(lyricInfo.sentences)) {
    const lrcLines: string[] = [];
    for (const s of lyricInfo.sentences as Array<Record<string, unknown>>) {
      const text = String(s.text ?? '').trim();
      const startMs = Number(s.startMs ?? s.start_ms ?? s.start ?? 0);
      if (!text) continue;
      if (Array.isArray(s.words) && s.words.length > 0) {
        const inline = (s.words as Array<Record<string, unknown>>)
          .map((w) => {
            const wStart = Number(w.startMs ?? w.start_ms ?? startMs);
            return `<${formatMsAsLrcStamp(wStart)}>${String(w.text ?? '')}`;
          })
          .join('');
        lrcLines.push(`[${formatMsAsLrcStamp(startMs)}]${inline}`);
      } else {
        lrcLines.push(`[${formatMsAsLrcStamp(startMs)}]${text}`);
      }
    }
    primary = lrcLines.join('\n');
  }

  if (!primary) return null;

  let hintFormat: ParsedLyrics['format'] = 'lrc';
  if (/^\[\d+,\d+\]<\d+,\d+,\d+>/m.test(primary)) {
    hintFormat = 'krc';
  } else if (/^\[\d+,\d+\]\(\d+,\d+,\d+\)/m.test(primary)) {
    hintFormat = 'yrc';
  }

  return { primary, translation, hintFormat };
}

/**
 * Clean-room Qishui Music (汽水音乐 · 抖音音乐版) Provider Adapter powered by the
 * MIT-licensed `qishui-music-api@0.2.2` car-protocol client.
 * Uses only active user-initiated Douyin QR sessions encrypted via Windows DPAPI,
 * returns only plaintext unencrypted audio streams, and honestly surfaces preview/VIP limits.
 */
export class QishuiMusicProvider implements MusicProvider {
  public readonly id = 'qishui' as const;
  public readonly displayName = '汽水音乐';
  public readonly loginUrl = 'https://open.douyin.com/';
  public readonly cookieDomains = ['open.douyin.com', 'open.qishui.com', 'music.douyin.com'];
  public readonly authCookieNames = ['sessionid', 'sid_tt'];
  public readonly desktopCapabilityNote =
    '基于汽水车机开放协议（官方抖音扫码授权）：支持完整同步「我喜欢」与全部自建/收藏歌单、聚合搜歌、同步歌词及未加密音频流播放；仅提供受保护音频的曲目将诚实提示并在汽水官方打开。';

  private readonly guestDeviceId = createQishuiDeviceId();
  private guestApi: QishuiApi | null = null;
  private cachedTokenKey = '';
  private cachedAuthClient: { api: QishuiApi; sessions: QishuiSessionStore } | null = null;

  private getGuestApi(): QishuiApi {
    if (!this.guestApi) {
      let revision = 0;
      const sessions: QishuiSessionStore = {
        deviceId: this.guestDeviceId,
        get revision() {
          return revision;
        },
        get: () => null,
        set: () => {
          revision += 1;
        },
        clear: () => {
          revision += 1;
        },
      };
      this.guestApi = createQishuiApi({
        deviceId: this.guestDeviceId,
        sessions,
        fetch: createProviderCompatibleFetch('qishui'),
        log: () => {},
        warn: () => {},
      });
    }
    return this.guestApi;
  }

  private getAuthenticatedClient(
    cred: ProviderCredential | null
  ): { api: QishuiApi; sessions: QishuiSessionStore } | null {
    const parsed = parseQishuiSession(cred);
    if (!parsed) return null;
    const tokenKey = `${parsed.deviceId}|${parsed.userId}|${parsed.ticket}`;
    if (this.cachedAuthClient && this.cachedTokenKey === tokenKey) {
      return this.cachedAuthClient;
    }
    let activeSession: QishuiSession | null = parsed;
    let revision = 1;
    const sessions: QishuiSessionStore = {
      deviceId: parsed.deviceId,
      get revision() {
        return revision;
      },
      get: () => activeSession,
      set(val: QishuiSession) {
        activeSession = val;
        revision += 1;
      },
      clear() {
        activeSession = null;
        revision += 1;
      },
    };
    const api = createQishuiApi({
      deviceId: parsed.deviceId,
      sessions,
      fetch: createProviderCompatibleFetch('qishui'),
      log: () => {},
      warn: () => {},
    });
    this.cachedTokenKey = tokenKey;
    this.cachedAuthClient = { api, sessions };
    return this.cachedAuthClient;
  }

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

    if (hasLegacyWebCookieOnly(cred)) {
      return {
        ...base,
        lastError: '汽水协议已升级为官方车机扫码协议，请点击「登录」重新用抖音扫码以完整同步歌单',
      };
    }

    const client = this.getAuthenticatedClient(cred);
    if (!client) return base;
    const initialSession = client.sessions.get();
    if (!initialSession) return base;

    try {
      const res = await client.api.request<{
        id?: string;
        nickname?: string;
        avatar?: unknown;
        isVip?: boolean;
      } | null>('login_status');

      if (res.ok && res.data) {
        const latest = client.sessions.get() ?? initialSession;
        const isVip = Boolean(res.data.isVip ?? latest.user?.isVip);
        return {
          ...base,
          loggedIn: true,
          userId: String(res.data.id || latest.userId),
          nickname: res.data.nickname || latest.user?.nickname || `汽水用户 ${latest.userId.slice(-6)}`,
          avatarUrl: pickImageUrl(res.data.avatar ?? latest.user?.avatar),
          isVip,
          vipLevel: isVip ? 1 : 0,
          vipLabel: isVip ? '汽水 VIP' : '汽水已授权',
          expiresAt: latest.expiresAt ? new Date(latest.expiresAt).toISOString() : null,
        };
      }

      // If qishui-music-api explicitly cleared the session due to auth rejection, mark signed out
      if (!client.sessions.get()) {
        return {
          ...base,
          lastError: '汽水音乐授权已失效，请点击「登录」重新扫码授权',
        };
      }

      // Transient network hiccup — retain cached valid session gracefully
      const isVip = Boolean(initialSession.user?.isVip);
      return {
        ...base,
        loggedIn: true,
        userId: initialSession.userId,
        nickname: initialSession.user?.nickname || `汽水用户 ${initialSession.userId.slice(-6)}`,
        avatarUrl: pickImageUrl(initialSession.user?.avatar),
        isVip,
        vipLevel: isVip ? 1 : 0,
        vipLabel: isVip ? '汽水 VIP' : '汽水已授权',
        expiresAt: initialSession.expiresAt ? new Date(initialSession.expiresAt).toISOString() : null,
        lastError: res.ok ? null : `汽水音乐状态刷新暂时超时（${res.error.message}），已保留本地会话`,
      };
    } catch {
      const isVip = Boolean(initialSession.user?.isVip);
      return {
        ...base,
        loggedIn: true,
        userId: initialSession.userId,
        nickname: initialSession.user?.nickname || `汽水用户 ${initialSession.userId.slice(-6)}`,
        avatarUrl: pickImageUrl(initialSession.user?.avatar),
        isVip,
        vipLevel: isVip ? 1 : 0,
        vipLabel: isVip ? '汽水 VIP' : '汽水已授权',
        expiresAt: initialSession.expiresAt ? new Date(initialSession.expiresAt).toISOString() : null,
        lastError: '汽水音乐网络校验暂时超时，已保留本地授权会话',
      };
    }
  }

  public async fetchUserPlaylists(cred: ProviderCredential): Promise<ProviderPlaylistPayload[]> {
    if (hasLegacyWebCookieOnly(cred)) {
      throw new Error('请先登出并重新点击「登录」使用全新汽水官方抖音扫码授权，即可完整同步个人歌单');
    }
    const client = this.getAuthenticatedClient(cred);
    if (!client) {
      throw new Error('汽水音乐尚未完成官方抖音扫码登录');
    }

    const allPlaylists: Array<Record<string, unknown>> = [];
    let offset = 0;
    for (let page = 0; page < 10; page++) {
      const plRes = await client.api.request<{
        items?: Array<Record<string, unknown>>;
        hasMore?: boolean;
        nextOffset?: number;
      }>('user_playlists', { limit: 100, offset });

      if (!plRes.ok) {
        if (plRes.error.code === 'auth-required') {
          throw new Error('汽水音乐登录态已过期，请点击「登出」后重新扫码登录');
        }
        throw new Error(`拉取汽水歌单失败：${plRes.error.message}`);
      }

      const items = plRes.data?.items ?? [];
      allPlaylists.push(...items);
      if (!plRes.data?.hasMore || items.length === 0) break;
      offset = plRes.data.nextOffset ?? offset + items.length;
    }

    const payloads: ProviderPlaylistPayload[] = [];
    for (const rawPl of allPlaylists.slice(0, 30)) {
      const base =
        rawPl.base_info && typeof rawPl.base_info === 'object'
          ? (rawPl.base_info as Record<string, unknown>)
          : rawPl;
      const pid = String(base.id ?? rawPl.id ?? '').trim();
      if (!pid || !/^\d{1,30}$/.test(pid)) continue;
      const ownerId = String(base.owner_id ?? rawPl.owner_id ?? '').trim();
      const isLiked = Number(base.type) === 1;
      const name = String(base.title ?? base.name ?? (isLiked ? '我喜欢的音乐' : '汽水歌单')).trim();

      const tracks: Array<Omit<Track, 'addedAt' | 'dedupeKey'>> = [];
      let trackOffset = 0;
      for (let tPage = 0; tPage < 5; tPage++) {
        const trRes = await client.api.request<{
          items?: Array<Record<string, unknown>>;
          hasMore?: boolean;
          nextOffset?: number;
        }>('playlist_tracks', {
          id: pid,
          ownerId: /^\d{1,30}$/.test(ownerId) ? ownerId : undefined,
          limit: 100,
          offset: trackOffset,
        });
        if (!trRes.ok) break;
        const batch = trRes.data?.items ?? [];
        for (const item of batch) {
          const mapped = mapQishuiCarTrack(item);
          if (mapped) tracks.push(mapped);
        }
        if (!trRes.data?.hasMore || batch.length === 0) break;
        trackOffset = trRes.data.nextOffset ?? trackOffset + batch.length;
      }

      payloads.push({
        playlist: {
          playlistId: `pl_qishui_${pid}`,
          kind: 'provider_synced',
          provider: 'qishui',
          providerPlaylistId: pid,
          name,
          description: typeof base.desc === 'string' ? base.desc : null,
          coverOverride: pickImageUrl(base.url_cover) || pickImageUrl(base) || pickImageUrl(rawPl),
          isPrivate: Boolean(base.is_private),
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
    const cleanQuery = (query || '').trim();
    if (!cleanQuery) return [];
    const api = this.getAuthenticatedClient(cred)?.api ?? this.getGuestApi();
    try {
      const res = await api.request<{
        items?: Array<Record<string, unknown>>;
      }>('search', {
        query: cleanQuery,
        limit: Math.max(1, Math.min(50, limit)),
        offset: 0,
      });
      if (!res.ok || !Array.isArray(res.data?.items)) return [];
      return res.data.items
        .map((item) => mapQishuiCarTrack(item))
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
    if (!/^\d{1,30}$/.test(nativeId)) {
      return {
        trackId: `qishui:${nativeId}`,
        provider: 'qishui',
        url: null,
        playability: 'unavailable',
        reason: '无效的汽水音乐曲目编号',
        externalUrl,
        isTrial: false,
      };
    }

    const api = this.getAuthenticatedClient(cred)?.api ?? this.getGuestApi();
    try {
      const res = await api.request<QishuiAudioSource>('audio', {
        id: nativeId,
        quality: 'high',
      });
      if (res.ok && res.data?.url) {
        const isTrial = Boolean(res.data.preview);
        const bitrate =
          res.data.quality === 'lossless' || res.data.quality === 'hires'
            ? 900_000
            : res.data.quality === 'high'
              ? 320_000
              : 128_000;
        return {
          trackId: `qishui:${nativeId}`,
          provider: 'qishui',
          url: res.data.url,
          playability: isTrial ? 'trial_only' : 'playable',
          reason: isTrial ? '该曲目当前仅返回汽水试听片段（完整版权或 VIP 需在汽水官方打开）' : undefined,
          externalUrl,
          isTrial,
          audioSpec: {
            codec: res.data.quality === 'lossless' || res.data.quality === 'hires' ? 'FLAC' : 'AAC',
            bitrate,
            lossless: res.data.quality === 'lossless' || res.data.quality === 'hires',
          },
          expiresAt: res.data.expiresAt ?? Date.now() + 15 * 60 * 1000,
        };
      }

      if (!res.ok) {
        const isProtected = res.error.code === 'unsupported' || res.error.code === 'not-playable';
        return {
          trackId: `qishui:${nativeId}`,
          provider: 'qishui',
          url: null,
          playability: isProtected ? 'vip_required' : 'unavailable',
          reason: isProtected
            ? '汽水音乐仅提供受 DRM 保护音频流（音栈遵守合规边界不破解加密），可点击外链在汽水官方打开'
            : `汽水音频解析暂不可用（${res.error.message}）`,
          externalUrl,
          isTrial: false,
        };
      }
    } catch {
      // Fall through to honest unavailable response
    }

    return {
      trackId: `qishui:${nativeId}`,
      provider: 'qishui',
      url: null,
      playability: 'unavailable',
      reason: '汽水音乐暂未返回可播放音频流，可点击外链在汽水音乐官方打开',
      externalUrl,
      isTrial: false,
    };
  }

  public async fetchLyrics(
    nativeId: string,
    cred: ProviderCredential | null,
    _context?: LyricsFetchContext
  ): Promise<ParsedLyrics | null> {
    if (!/^\d{1,30}$/.test(nativeId)) return null;
    const api = this.getAuthenticatedClient(cred)?.api ?? this.getGuestApi();
    try {
      const res = await api.request<Record<string, unknown>>('lyrics', { id: nativeId });
      if (!res.ok || !res.data || typeof res.data !== 'object') return null;
      const bundle = extractQishuiLyricsBundle(res.data);
      if (!bundle) return null;
      return {
        format: bundle.hintFormat,
        offsetMs: 0,
        lines: [],
        sourceLabel: '汽水音乐歌词',
        raw: JSON.stringify(bundle),
      };
    } catch {
      return null;
    }
  }
}
