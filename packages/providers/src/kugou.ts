// SPDX-License-Identifier: GPL-3.0-only

import { base64ToUtf8, md5Hex, utf8ToBase64 } from './crypto-compat.js';
import {
  base64ToBytes,
  decodeKugouKrcBytes,
  type ParsedLyrics,
  type PlayabilityState,
  type ProviderAccountStatus,
  type ProviderStreamResolution,
  type Track,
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
const KUGOU_ANDROID_UA = 'Android15-1070-11083-46-0-DiscoveryDRMV2-wifi';

const KUGOU_SIGN_PROFILES = [
  { appid: '1005', clientver: '12569', salt: 'OIlwieks28dk2k092lksi2UIkp' },
  { appid: '3116', clientver: '11040', salt: 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA' },
] as const;

const registeredDfidCache = new Map<string, string>();

interface KugouParsedAuth {
  token: string;
  userId: string;
  mid: string;
  uuid: string;
  dfid: string;
  appId: string;
  nickname: string | null;
  avatarUrl: string | null;
}

function safeDecode(val: string): string {
  // KuGou web cookies frequently use legacy JS escape() %uXXXX UTF-16 encoding (e.g. %u6cab%u8a00 -> 沫言)!
  const unescapedU = val.replace(/%u([0-9a-fA-F]{4})/gi, (_m, hex: string) =>
    String.fromCharCode(parseInt(hex, 16))
  );
  try {
    return decodeURIComponent(unescapedU);
  } catch {
    return unescapedU;
  }
}

function extractCookieValue(cookieHeader: string, key: string): string | null {
  const m = new RegExp(`(?:^|;\\s*)${key}=([^;]+)`).exec(cookieHeader);
  return m ? safeDecode(m[1]) : null;
}

function normalizeKugouCover(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.replace(/\{size\}/gi, '400').replace(/^http:\/\//i, 'https://');
}

export function parseKugouAuth(cred: ProviderCredential | null): KugouParsedAuth | null {
  if (!cred?.cookieHeader) return null;
  let token = extractCookieValue(cred.cookieHeader, 't') || cred.token || '';
  let userId =
    extractCookieValue(cred.cookieHeader, 'KugooID') ||
    extractCookieValue(cred.cookieHeader, 'userid') ||
    cred.userId ||
    '';
  let nickname: string | null = null;
  let avatarUrl: string | null = null;
  let appId = extractCookieValue(cred.cookieHeader, 'kg_appid') || '';

  const compound = extractCookieValue(cred.cookieHeader, 'KuGoo');
  if (compound) {
    const getSub = (k: string): string | null => {
      const m = new RegExp(`(?:^|&)${k}=([^&]+)`, 'i').exec(compound);
      return m ? safeDecode(m[1]) : null;
    };
    if (!token) token = getSub('t') || '';
    if (!userId) userId = getSub('KugooID') || getSub('userid') || '';
    if (!appId) appId = getSub('a_id') || '';
    const nick = getSub('NickName');
    if (nick && nick.trim()) nickname = nick.trim();
    const pic = getSub('Pic');
    if (pic && pic.trim()) avatarUrl = normalizeKugouCover(pic);
  }

  if (!token || !userId || userId === '0') return null;

  const uuid =
    extractCookieValue(cred.cookieHeader, 'kg_uuid') ||
    md5Hex(`mh-kg-${userId}`);
  const mid =
    extractCookieValue(cred.cookieHeader, 'kg_mid') ||
    BigInt(`0x${uuid}`).toString(10);
  const dfid = extractCookieValue(cred.cookieHeader, 'kg_dfid') || '-';

  return { token, userId, mid, uuid, dfid, appId: appId || '1005', nickname, avatarUrl };
}

export function signKugouRegister(params: Record<string, string>): string {
  const vals = Object.values(params)
    .map((v) => String(v ?? ''))
    .sort()
    .join('');
  return md5Hex(`1014${vals}1014`).toLowerCase();
}

export function signKugouGateway(
  params: Record<string, string>,
  salt: string,
  body = ''
): string {
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('');
  return md5Hex(salt + sorted + body + salt).toLowerCase();
}

async function ensureRegisteredDfid(auth: KugouParsedAuth): Promise<string> {
  if (auth.dfid && auth.dfid !== '-') return auth.dfid;
  const cached = registeredDfidCache.get(auth.mid);
  if (cached) return cached;
  try {
    const bodyB64 = utf8ToBase64(
      JSON.stringify({ mid: auth.mid, uuid: '', appid: '1014', userid: '0' })
    );
    const regParams: Record<string, string> = {
      mid: auth.mid,
      uuid: '',
      appid: '1014',
      userid: '0',
      'p.token': '',
      platid: '4',
    };
    regParams.signature = signKugouRegister(regParams);
    const res = await providerFetchJson<{ status?: number; data?: { dfid?: string } }>({
      url: `https://userservice.kugou.com/risk/v1/r_register_dev?${new URLSearchParams(regParams).toString()}`,
      method: 'POST',
      body: bodyB64,
      headers: { 'User-Agent': USER_AGENT },
      timeoutMs: 8000,
      provider: 'kugou',
    });
    if (res.status === 1 && res.data?.dfid) {
      registeredDfidCache.set(auth.mid, res.data.dfid);
      return res.data.dfid;
    }
  } catch {
    // Keep graceful '-' fallback in offline/mocked environments
  }
  return '-';
}

async function fetchKugouJson<T>(
  url: string,
  cred: ProviderCredential | null,
  options?: {
    method?: 'GET' | 'POST';
    body?: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
  }
): Promise<T> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Referer: 'https://www.kugou.com/',
    ...(options?.headers ?? {}),
  };
  if (cred?.cookieHeader) {
    headers.Cookie = cred.cookieHeader;
  }
  if (options?.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  return providerFetchJson<T>({
    url,
    method: options?.method ?? 'GET',
    headers,
    body: options?.body,
    timeoutMs: options?.timeoutMs ?? 15_000,
    provider: 'kugou',
  });
}

interface KugouGatewayResp<T> {
  status?: number;
  error_code?: number;
  errcode?: number;
  errmsg?: string;
  error?: string;
  data?: T;
}

async function callKugouGateway<T>(
  endpointPath: string,
  auth: KugouParsedAuth,
  _cred: ProviderCredential,
  options?: {
    method?: 'GET' | 'POST';
    router?: string;
    extraParams?: Record<string, string>;
    jsonBody?: Record<string, unknown>;
  }
): Promise<KugouGatewayResp<T>> {
  let lastResp: KugouGatewayResp<T> = { status: 0, error_code: -1, errmsg: 'request failed' };
  const method = options?.method ?? (options?.jsonBody ? 'POST' : 'GET');
  const bodyStr = options?.jsonBody ? JSON.stringify(options.jsonBody) : '';

  const orderedProfiles =
    auth.appId === '3116' ? [...KUGOU_SIGN_PROFILES].reverse() : [...KUGOU_SIGN_PROFILES];
  const resolvedDfid = await ensureRegisteredDfid(auth);

  for (const prof of orderedProfiles) {
    const ct = String(Math.floor(Date.now() / 1000));
    const params: Record<string, string> = {
      appid: prof.appid,
      clientver: prof.clientver,
      clienttime: ct,
      mid: auth.mid,
      uuid: auth.uuid,
      dfid: resolvedDfid,
      userid: auth.userId,
      token: auth.token,
      ...(options?.extraParams ?? {}),
    };
    params.signature = signKugouGateway(params, prof.salt, bodyStr);

    const headers: Record<string, string> = {
      'User-Agent': KUGOU_ANDROID_UA,
      dfid: resolvedDfid,
      mid: auth.mid,
      clienttime: ct,
      'kg-tid': '36',
    };
    if (options?.router) headers['x-router'] = options.router;
    if (bodyStr) headers['Content-Type'] = 'application/json';

    try {
      const url = `https://gateway.kugou.com/${endpointPath.replace(/^\/+/, '')}?${new URLSearchParams(params).toString()}`;
      // Gateway authenticates via signed userid + token + mid + appid directly (avoid oversized web Cookie rejection)
      const res = await providerFetchJson<KugouGatewayResp<T>>({
        url,
        method,
        body: bodyStr || undefined,
        headers,
        timeoutMs: 15_000,
        provider: 'kugou',
      });
      lastResp = res;
      if (res.status === 1 || res.error_code === 0 || res.errcode === 0) {
        return res;
      }
    } catch (err) {
      lastResp = { status: 0, error_code: -1, errmsg: (err as Error).message };
    }
  }

  return lastResp;
}

interface KugouRawTrackItem {
  hash?: string;
  filehash?: string;
  FileHash?: string;
  hqhash?: string;
  HQFileHash?: string;
  sqhash?: string;
  SQFileHash?: string;
  name?: string;
  filename?: string;
  songname?: string;
  SongName?: string;
  singername?: string;
  SingerName?: string;
  author_name?: string;
  singerinfo?: Array<{ name?: string }>;
  album_name?: string;
  AlbumName?: string;
  albuminfo?: { id?: number | string; name?: string; cover?: string };
  album_id?: number | string;
  AlbumID?: number | string;
  mixsongid?: number | string;
  add_mixsongid?: number | string;
  album_audio_id?: number | string;
  audio_id?: number | string;
  encode_album_audio_id?: string;
  EMixSongID?: string;
  ori_audio_name?: string;
  timelen?: number;
  time_length?: number;
  duration?: number;
  Duration?: number;
  bitrate?: number;
  privilege?: number;
  Privilege?: number;
  cover?: string;
  sizable_cover?: string;
  pic?: string;
  Image?: string;
  AlbumImage?: string;
  audio_info?: {
    hash?: string;
    hash_128?: string;
    hash_320?: string;
    hash_flac?: string;
    duration?: number;
    timelength?: number;
  };
  trans_param?: { union_cover?: string };
  relate_goods?: Array<{ hash?: string; level?: number; bitrate?: number }>;
}

function splitKugouTitleArtist(item: KugouRawTrackItem): { title: string; artist: string } {
  const clean = (s?: string) => (s ?? '').replace(/<\/?em>/g, '').trim();
  const explicitTitle = clean(item.songname || item.SongName || item.ori_audio_name);
  const explicitArtist =
    item.singerinfo && item.singerinfo.length > 0
      ? item.singerinfo
          .map((x) => clean(x.name))
          .filter(Boolean)
          .join(' / ')
      : clean(item.singername || item.SingerName || item.author_name);

  if (explicitTitle && explicitArtist) {
    return { title: explicitTitle, artist: explicitArtist };
  }

  const combined = clean(item.name || item.filename);
  if (combined.includes(' - ')) {
    const [left, ...rest] = combined.split(' - ');
    return {
      artist: explicitArtist || left.trim() || '未知歌手',
      title: explicitTitle || rest.join(' - ').trim() || combined,
    };
  }

  return {
    title: explicitTitle || combined || '未知曲目',
    artist: explicitArtist || '未知歌手',
  };
}

export class KugouMusicProvider implements MusicProvider {
  public readonly id = 'kugou' as const;
  public readonly displayName = '酷狗音乐';
  public readonly loginUrl = 'https://www.kugou.com/';
  public readonly cookieDomains = ['.kugou.com', 'www.kugou.com'];
  public readonly authCookieNames = ['t', 'KugooID', 'userid', 'KuGoo'];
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

    const auth = parseKugouAuth(cred);
    if (!auth || !cred) {
      return base;
    }

    const isLegacyWebCred = auth.appId === '1014';
    let isVip = false;
    let vipLevel = 0;
    let vipLabel = isLegacyWebCred ? '旧网页凭据·需重扫' : '已授权账号';
    let expiresAt: string | null = null;
    let nickname = auth.nickname || `酷狗用户 ${auth.userId}`;
    let avatarUrl = auth.avatarUrl;
    let lastError: string | null = isLegacyWebCred
      ? '旧版网页凭据不支持云歌单，请点击「重新扫码」升级为酷狗 App 授权'
      : null;

    try {
      const vipRes = await callKugouGateway<{
        is_vip?: number;
        is_svip?: number;
        vip_type?: number;
        svip_level?: number;
        svip_score?: number;
        m_type?: number;
        roam_type?: number;
        vip_end_time?: string;
        su_vip_end_time?: string;
        su_vip_clearday?: string;
        busi_vip?: Array<{
          is_vip?: number;
          vip_end_time?: string;
          product_type?: string;
          busi_type?: string;
          vip_type?: number;
        }>;
        nickname?: string;
        pic?: string;
      }>('v1/get_union_vip', auth, cred, {
        method: 'GET',
        router: 'kugouvip.kugou.com',
        extraParams: {
          busi_type: 'concept',
          source_id: '0',
        },
      });

      if (vipRes.data && (vipRes.status === 1 || vipRes.error_code === 0)) {
        const d = vipRes.data;
        const busiList = d.busi_vip ?? [];
        const activeBusi = busiList.find((b) => Number(b.is_vip ?? 0) === 1);
        const activeSvipBusi = busiList.find(
          (b) =>
            Number(b.is_vip ?? 0) === 1 &&
            (String(b.product_type ?? '').toLowerCase().includes('svip') ||
              String(b.busi_type ?? '').toLowerCase().includes('svip'))
        );
        const hasValidEndTime = (t?: string) => {
          if (!t || t.startsWith('0000-')) return false;
          const ms = Date.parse(t.replace(' ', 'T'));
          return Number.isFinite(ms) && ms > Date.now();
        };
        const isSvip =
          Boolean(activeSvipBusi) ||
          Number(d.is_svip ?? 0) === 1 ||
          Number(d.svip_level ?? 0) > 0 ||
          Number(d.m_type ?? 0) === 3 ||
          Number(d.roam_type ?? 0) > 0 ||
          hasValidEndTime(d.su_vip_end_time) ||
          hasValidEndTime(d.su_vip_clearday);
        isVip = isSvip || Number(d.is_vip ?? 0) === 1 || Number(d.vip_type ?? 0) > 0 || Boolean(activeBusi);
        vipLevel = isSvip ? Math.max(Number(d.svip_level ?? 0), 9) : Number(d.vip_type ?? (isVip ? 1 : 0));
        vipLabel = isSvip ? '酷狗超级 VIP' : isVip ? '酷狗豪华 VIP' : '普通账号';
        expiresAt =
          activeSvipBusi?.vip_end_time ||
          d.su_vip_end_time ||
          d.vip_end_time ||
          activeBusi?.vip_end_time ||
          null;
        if (d.nickname) nickname = d.nickname;
        if (d.pic) avatarUrl = normalizeKugouCover(d.pic);
        lastError = null;
      }
    } catch {
      // Keep cookie-derived session info cleanly
    }

    return {
      ...base,
      loggedIn: true,
      userId: auth.userId,
      nickname,
      avatarUrl,
      isVip,
      vipLevel,
      vipLabel,
      expiresAt,
      lastError,
    };
  }

  public async fetchUserPlaylists(cred: ProviderCredential): Promise<ProviderPlaylistPayload[]> {
    const auth = parseKugouAuth(cred);
    if (!auth) {
      throw new Error('酷狗账号未登录或凭据缺失，请点击重新扫码登录');
    }

    interface KugouPlaylistInfo {
      listid?: number;
      global_collection_id?: string;
      specialid?: number;
      name?: string;
      pic?: string;
      count?: number;
      type?: number;
      is_pri?: number;
      is_hide?: number;
      is_del?: number;
    }

    let rawLists: KugouPlaylistInfo[] = [];
    let lastErrorCode: number | undefined;
    let lastErrorMsg: string | undefined;
    let sawSuccessStatus = false;

    // 1. Primary signed KuGou CloudList API (POST v7/get_all_list)
    // IMPORTANT: KuGou gateway strictly requires `page` and `pagesize` in query params; omitting them yields error_code 20010!
    for (let page = 1; page <= 3; page++) {
      const v7Post = await callKugouGateway<{ info?: KugouPlaylistInfo[] }>(
        'v7/get_all_list',
        auth,
        cred,
        {
          method: 'POST',
          router: 'cloudlist.service.kugou.com',
          extraParams: {
            page: String(page),
            pagesize: '100',
            total_ver: '0',
            type: '2',
            list_ver: '0',
            plat: '1',
          },
          jsonBody: {
            userid: Number(auth.userId),
            token: auth.token,
            total_ver: 0,
            type: 2,
            list_ver: 0,
          },
        }
      );
      if (v7Post.status === 1 || v7Post.error_code === 0 || v7Post.errcode === 0) {
        sawSuccessStatus = true;
      } else {
        lastErrorCode = v7Post.error_code ?? v7Post.errcode ?? lastErrorCode;
        lastErrorMsg = v7Post.errmsg || v7Post.error || lastErrorMsg;
      }
      const pageItems = Array.isArray(v7Post.data?.info) ? v7Post.data.info : [];
      if (pageItems.length > 0) {
        rawLists.push(...pageItems);
        if (pageItems.length < 100) break;
      } else {
        break;
      }
    }

    // 2. Fallback default "我喜欢" (listid=2) probe if list endpoint returned success but empty array
    if (rawLists.length === 0 && sawSuccessStatus) {
      rawLists = [
        {
          listid: 2,
          global_collection_id: `collection_3_${auth.userId}_2_0`,
          name: '我喜欢（酷狗）',
          type: 0,
        },
      ];
    }

    if (rawLists.length === 0) {
      const isLegacyWebToken = auth.appId === '1014';
      let hint: string;
      if (isLegacyWebToken) {
        hint = '当前为旧版网页登录凭据，请点击酷狗卡片上的「重新扫码」用手机酷狗 App 扫码升级授权';
      } else if (lastErrorCode === 20017 || lastErrorCode === 20018 || lastErrorCode === 20001) {
        hint = `酷狗登录令牌已过期或设备未绑定（错误码 ${lastErrorCode}），请点击「重新扫码」刷新酷狗授权`;
      } else {
        hint = lastErrorMsg
          ? `${lastErrorMsg}（错误码 ${lastErrorCode ?? '未知'}）`
          : `酷狗云歌单接口返回错误码 ${lastErrorCode ?? '未知'}，请尝试点击「重新扫码」`;
      }
      throw new Error(`酷狗歌单同步受阻：${hint}`);
    }

    const activeLists = rawLists
      .filter((item) => Number(item.is_del ?? 0) !== 1 && (item.listid !== undefined || item.global_collection_id))
      .slice(0, 30);

    const out: ProviderPlaylistPayload[] = [];
    for (const item of activeLists) {
      const pid = String(item.global_collection_id || item.listid || '');
      if (!pid) continue;
      const tracks = await this.fetchPlaylistTracks(item, auth, cred);
      out.push({
        playlist: {
          playlistId: `kugou_pl_${pid}`,
          kind: 'provider_synced',
          provider: 'kugou',
          providerPlaylistId: pid,
          name: item.name || (item.listid === 2 ? '我喜欢（酷狗）' : '酷狗歌单'),
          description: null,
          coverOverride: normalizeKugouCover(item.pic),
          isPrivate: Number(item.is_pri ?? item.is_hide ?? 0) === 1,
        },
        tracks,
      });
    }

    return out;
  }

  private async fetchPlaylistTracks(
    pl: {
      listid?: number;
      global_collection_id?: string;
      specialid?: number;
      type?: number;
    },
    auth: KugouParsedAuth,
    cred: ProviderCredential
  ): Promise<Array<Omit<Track, 'addedAt' | 'dedupeKey'>>> {
    const collected: KugouRawTrackItem[] = [];
    const PAGE_SIZE = 100;
    const MAX_PAGES = 5;

    const extractItems = (data?: {
      info?: KugouRawTrackItem[];
      songs?: KugouRawTrackItem[];
      list?: KugouRawTrackItem[];
    }): KugouRawTrackItem[] => {
      if (!data) return [];
      if (Array.isArray(data.info)) return data.info;
      if (Array.isArray(data.songs)) return data.songs;
      if (Array.isArray(data.list)) return data.list;
      return [];
    };

    const resolvedCollectionId =
      pl.global_collection_id ||
      (pl.listid !== undefined ? `collection_3_${auth.userId}_${pl.listid}_0` : '');

    // Method 1 (Primary): pubsongs/v2/get_other_list_file_nofilt (returns unfiltered songs for user's own, favorite & collected playlists!)
    if (resolvedCollectionId) {
      for (let page = 1; page <= MAX_PAGES; page++) {
        const res = await callKugouGateway<{
          info?: KugouRawTrackItem[];
          songs?: KugouRawTrackItem[];
          list?: KugouRawTrackItem[];
        }>('pubsongs/v2/get_other_list_file_nofilt', auth, cred, {
          method: 'GET',
          extraParams: {
            global_collection_id: resolvedCollectionId,
            page: String(page),
            pagesize: String(PAGE_SIZE),
            area_code: '1',
            begin_idx: String((page - 1) * PAGE_SIZE),
            plat: '1',
            type: '1',
            module: 'Playlist',
          },
        });
        const items = extractItems(res.data);
        if (items.length === 0) break;
        collected.push(...items);
        if (items.length < PAGE_SIZE) break;
      }
    }

    // Method 2: Fallback pubsongs/v2/get_other_list_file
    if (collected.length === 0 && resolvedCollectionId) {
      for (let page = 1; page <= MAX_PAGES; page++) {
        const res = await callKugouGateway<{
          info?: KugouRawTrackItem[];
          songs?: KugouRawTrackItem[];
        }>('pubsongs/v2/get_other_list_file', auth, cred, {
          method: 'GET',
          extraParams: {
            global_collection_id: resolvedCollectionId,
            page: String(page),
            pagesize: String(PAGE_SIZE),
            area_code: '1',
            begin_idx: String((page - 1) * PAGE_SIZE),
            plat: '1',
            type: '1',
            module: 'Playlist',
          },
        });
        const items = extractItems(res.data);
        if (items.length === 0) break;
        collected.push(...items);
        if (items.length < PAGE_SIZE) break;
      }
    }

    // Method 3: Fallback POST v4/get_list_all_file (for legacy cloudlist mocks & private lists without collection_id)
    if (collected.length === 0 && pl.listid !== undefined) {
      for (let page = 1; page <= MAX_PAGES; page++) {
        const res = await callKugouGateway<{
          info?: KugouRawTrackItem[];
          songs?: KugouRawTrackItem[];
          list?: KugouRawTrackItem[];
        }>('v4/get_list_all_file', auth, cred, {
          method: 'POST',
          router: 'cloudlist.service.kugou.com',
          extraParams: {
            page: String(page),
            pagesize: String(PAGE_SIZE),
            listid: String(pl.listid),
            type: String(pl.type ?? 0),
            plat: '1',
          },
          jsonBody: {
            userid: Number(auth.userId),
            token: auth.token,
            listid: Number(pl.listid),
            type: Number(pl.type ?? 0),
            page,
            pagesize: PAGE_SIZE,
            ...(resolvedCollectionId ? { global_collection_id: resolvedCollectionId } : {}),
          },
        });
        const items = extractItems(res.data);
        if (items.length === 0) break;
        collected.push(...items);
        if (items.length < PAGE_SIZE) break;
      }
    }

    // Method 4: Fallback mobilecdn special song list
    if (collected.length === 0 && pl.specialid) {
      try {
        const res = await fetchKugouJson<{
          data?: { info?: KugouRawTrackItem[] };
        }>(
          `https://mobilecdn.kugou.com/api/v3/special/song?page=1&pagesize=200&specialid=${encodeURIComponent(String(pl.specialid))}`,
          cred
        );
        collected.push(...extractItems(res.data));
      } catch {
        // Non-fatal fallback
      }
    }

    const seen = new Set<string>();
    const mapped: Array<Omit<Track, 'addedAt' | 'dedupeKey'>> = [];
    for (const item of collected) {
      const track = this.mapRawItemToTrack(item);
      if (track && !seen.has(track.trackId)) {
        seen.add(track.trackId);
        mapped.push(track);
      }
    }
    return mapped;
  }

  private mapRawItemToTrack(item: KugouRawTrackItem): Omit<Track, 'addedAt' | 'dedupeKey'> | null {
    const hash =
      item.hash ||
      item.filehash ||
      item.FileHash ||
      item.audio_info?.hash ||
      item.audio_info?.hash_128 ||
      item.relate_goods?.find((g) => Boolean(g.hash))?.hash ||
      '';
    const sqHash =
      item.sqhash ||
      item.SQFileHash ||
      item.audio_info?.hash_flac ||
      item.relate_goods?.find((g) => Boolean(g.hash) && ((g.level ?? 0) >= 4 || (g.bitrate ?? 0) >= 700))?.hash ||
      '';
    const hqHash =
      item.hqhash ||
      item.HQFileHash ||
      item.audio_info?.hash_320 ||
      item.relate_goods?.find((g) => Boolean(g.hash) && ((g.level ?? 0) === 3 || (g.bitrate ?? 0) === 320))?.hash ||
      '';
    const albumAudioId = String(
      item.mixsongid ?? item.add_mixsongid ?? item.album_audio_id ?? item.audio_id ?? ''
    );
    const mixId = item.EMixSongID || (item.mixsongid ? String(item.mixsongid) : '') || item.encode_album_audio_id || '';
    const nativeId = mixId || hash;
    if (!nativeId) return null;

    const { title, artist } = splitKugouTitleArtist(item);
    const album =
      (item.albuminfo?.name || item.album_name || item.AlbumName || '酷狗音乐')
        .replace(/<\/?em>/g, '')
        .trim() || '酷狗音乐';
    const albumId = String(item.album_id ?? item.AlbumID ?? item.albuminfo?.id ?? '');
    const cover = normalizeKugouCover(
      item.cover ||
        item.sizable_cover ||
        item.trans_param?.union_cover ||
        item.albuminfo?.cover ||
        item.Image ||
        item.AlbumImage ||
        item.pic
    );

    const rawDur = Number(
      item.timelen ??
        item.time_length ??
        item.audio_info?.timelength ??
        item.audio_info?.duration ??
        item.duration ??
        item.Duration ??
        0
    );
    const durationMs = Number.isFinite(rawDur) && rawDur > 0
      ? rawDur > 10_000
        ? Math.round(rawDur)
        : Math.round(rawDur * 1000)
      : 0;
    const hasLossless = Boolean(
      item.sqhash ||
        item.SQFileHash ||
        item.audio_info?.hash_flac ||
        (item.bitrate ?? 0) >= 700 ||
        item.relate_goods?.some((g) => (g.level ?? 0) >= 4 || (g.bitrate ?? 0) >= 700)
    );
    const priv = Number(item.privilege ?? item.Privilege ?? 0);
    let playability: PlayabilityState = 'playable';
    let playabilityReason: string | null = null;
    if (priv === 5) {
      playability = 'unavailable';
      playabilityReason = '酷狗暂无在线版权';
    } else if (priv >= 10) {
      playability = 'vip_required';
      playabilityReason = '需酷狗豪华 VIP 或数字专辑权限';
    }

    return {
      trackId: `kugou:${nativeId}`,
      source: 'kugou',
      nativeId,
      filePath: null,
      contentFingerprint: null,
      title,
      artist,
      album,
      discNumber: 1,
      trackNumber: 0,
      durationMs,
      audioSpec: {
        codec: hasLossless ? 'FLAC' : 'MP3',
        lossless: hasLossless,
      },
      coverCacheKey: cover,
      lyricRef: `provider:kugou:${hash || nativeId}`,
      playability,
      playabilityReason,
      externalUrl: this.getExternalTrackUrl(nativeId),
      isFavorite: false,
      folderPath: null,
      providerMeta: {
        hash,
        sqHash,
        hqHash,
        albumAudioId,
        albumId,
        mixId,
        encodeAlbumAudioId: item.encode_album_audio_id || '',
        remoteCoverUrl: cover,
      },
    };
  }

  public async fetchDailyRecommendations(
    cred: ProviderCredential,
    limit = 18
  ): Promise<Array<{ track: Omit<Track, 'addedAt' | 'dedupeKey'>; reasonText?: string | null }>> {
    const auth = parseKugouAuth(cred);
    if (!auth) return [];
    const maxItems = Math.max(1, Math.min(30, limit));
    type DailyResp = {
      song_list?: Array<KugouRawTrackItem & { recommend_reason?: string; reason?: string }>;
      info?: Array<KugouRawTrackItem & { recommend_reason?: string; reason?: string }>;
    };
    const attempts: Array<() => Promise<KugouGatewayResp<DailyResp>>> = [
      () =>
        callKugouGateway<DailyResp>('everyday_song_recommend', auth, cred, {
          method: 'POST',
          router: 'everydayrec.service.kugou.com',
          extraParams: { platform: 'android' },
          jsonBody: {
            platform: 'android',
            userid: Number(auth.userId) || auth.userId,
          },
        }),
      () =>
        callKugouGateway<DailyResp>('everyday_song_recommend', auth, cred, {
          method: 'GET',
          router: 'everydayrec.service.kugou.com',
          extraParams: { platform: 'android' },
        }),
    ];
    for (const run of attempts) {
      try {
        const res = await run();
        const rawList = res.data?.song_list ?? res.data?.info ?? [];
        if (Array.isArray(rawList) && rawList.length > 0) {
          const out: Array<{ track: Omit<Track, 'addedAt' | 'dedupeKey'>; reasonText?: string | null }> = [];
          for (const item of rawList) {
            if (out.length >= maxItems) break;
            const mapped = this.mapRawItemToTrack(item);
            if (mapped && mapped.playability !== 'unavailable') {
              out.push({
                track: mapped,
                reasonText: (item.recommend_reason || item.reason || '').trim() || '酷狗每日猜你喜欢',
              });
            }
          }
          if (out.length > 0) return out;
        }
      } catch {
        // Try next attempt or fall back cleanly to taste-based artist discovery
      }
    }
    return [];
  }

  public async searchTracks(
    query: string,
    cred: ProviderCredential | null,
    limit = 20
  ): Promise<Array<Omit<Track, 'addedAt' | 'dedupeKey'>>> {
    try {
      const res = await fetchKugouJson<{
        status?: number;
        data?: { lists?: KugouRawTrackItem[] };
      }>(
        `https://songsearch.kugou.com/song_search_v2?keyword=${encodeURIComponent(query)}&page=1&pagesize=${limit}`,
        cred
      );

      const lists = res.data?.lists ?? [];
      return lists
        .map((s) => this.mapRawItemToTrack(s))
        .filter((t): t is Omit<Track, 'addedAt' | 'dedupeKey'> => Boolean(t));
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
    const hash = String(meta?.hash ?? nativeId).trim();
    const sqHash = String(meta?.sqHash ?? '').trim();
    const hqHash = String(meta?.hqHash ?? '').trim();
    const albumId = String(meta?.albumId ?? '');
    const albumAudioId = String(meta?.albumAudioId ?? meta?.mixId ?? '0').replace(/[^\d]/g, '') || '0';
    const encodeAlbumAudioId = String(meta?.encodeAlbumAudioId ?? '');
    const auth = parseKugouAuth(cred);
    const mid = auth?.mid || md5Hex('meloharbor-kg');
    const dfid = auth?.dfid || '-';

    // 1. Primary official KuGou App tracker stream API (v5/url with required `quality`, `pidversion`, `free_part`, `album_audio_id`!)
    //    Tries FLAC lossless -> 320k HQ -> 128k standard in descending quality order!
    if (auth && cred && (sqHash.length >= 16 || hqHash.length >= 16 || hash.length >= 16)) {
      const candidates: Array<{ targetHash: string; quality: string }> = [];
      const pushCandidate = (h: string, q: string) => {
        if (h.length >= 16 && !candidates.some((c) => c.targetHash.toLowerCase() === h.toLowerCase() && c.quality === q)) {
          candidates.push({ targetHash: h.toLowerCase(), quality: q });
        }
      };
      const pref = String(meta?.preferredQuality || 'max');
      if (pref === 'standard') {
        if (hash) pushCandidate(hash, '128');
        if (hqHash) pushCandidate(hqHash, '320');
      } else if (pref === 'high') {
        if (hqHash) pushCandidate(hqHash, '320');
        if (hash) {
          pushCandidate(hash, '320');
          pushCandidate(hash, '128');
        }
      } else {
        if (sqHash) pushCandidate(sqHash, 'flac');
        if (hqHash) pushCandidate(hqHash, '320');
        if (hash) {
          pushCandidate(hash, 'flac');
          pushCandidate(hash, '320');
          pushCandidate(hash, '128');
        }
      }

      const targetAppId = auth.appId === '3116' ? '3116' : '1005';
      const targetClientVer = targetAppId === '3116' ? '11040' : '12569';
      let bestTrialResult: ProviderStreamResolution | null = null;

      for (const cand of candidates) {
        try {
          const keyStr = md5Hex(
            `${cand.targetHash}57ae12eb6890223e355ccfcb74edf70d${targetAppId}${auth.mid}${auth.userId}`
          );
          const v5Res = await callKugouGateway<{
            url?: string[];
            backupUrl?: string[];
            bitRate?: number;
            extName?: string;
            status?: number;
            privilege?: number;
            timeLength?: number;
            trans_param?: { display_rate?: number };
          }>('v5/url', auth, cred, {
            method: 'GET',
            router: 'tracker.kugou.com',
            extraParams: {
              album_audio_id: albumAudioId,
              album_id: albumId || '0',
              area_code: '1',
              behavior: 'play',
              cmd: '26',
              free_part: '1',
              hash: cand.targetHash,
              key: keyStr,
              module: '',
              pid: '2',
              pidversion: '3001',
              quality: cand.quality,
              version: targetClientVer,
              vipType: '6',
            },
          });
          const v5Root = v5Res as unknown as {
            url?: string[];
            backupUrl?: string[];
            bitRate?: number;
            extName?: string;
            timeLength?: number;
            data?: { url?: string[]; bitRate?: number; extName?: string };
          };
          const streamUrl =
            v5Root.url?.[0] || v5Root.backupUrl?.[0] || v5Root.data?.url?.[0] || null;
          if (streamUrl) {
            const safeUrl = streamUrl.replace(/^http:\/\//i, 'https://');
            const isTrial = /\/yp\/try\//i.test(safeUrl) || /free_part/i.test(safeUrl);
            const br = Number(
              v5Root.bitRate ??
                v5Root.data?.bitRate ??
                (cand.quality === 'flac' ? 999 : cand.quality === '320' ? 320 : 128)
            );
            const ext = String(
              v5Root.extName ??
                v5Root.data?.extName ??
                (cand.quality === 'flac' || br >= 700 ? 'FLAC' : 'MP3')
            ).toUpperCase();
            const resolution: ProviderStreamResolution = {
              trackId: `kugou:${nativeId}`,
              provider: 'kugou',
              url: safeUrl,
              playability: isTrial ? 'trial_only' : 'playable',
              reason: isTrial ? '平台仅返回试听片段（需酷狗 VIP 或数字专辑权限）' : undefined,
              externalUrl,
              isTrial,
              trialDurationMs: isTrial ? 60_000 : undefined,
              audioSpec: {
                codec: ext,
                bitrate: br > 10_000 ? br : br * 1000,
                lossless: ext === 'FLAC' || br >= 700,
              },
              expiresAt: Date.now() + 15 * 60 * 1000,
            };
            if (!isTrial) {
              return resolution;
            }
            if (!bestTrialResult) {
              bestTrialResult = resolution;
            }
          }
        } catch {
          // Try next quality tier cleanly
        }
      }
      if (bestTrialResult) {
        return bestTrialResult;
      }
    }

    const qs = new URLSearchParams({
      r: 'play/getdata',
      hash,
      mid,
      dfid,
      platid: '4',
      ...(albumId ? { album_id: albumId } : {}),
      ...(encodeAlbumAudioId ? { encode_album_audio_id: encodeAlbumAudioId } : {}),
    });
    const url = `https://wwwapi.kugou.com/yy/index.php?${qs.toString()}`;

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
          url: d.play_url.replace(/^http:\/\//i, 'https://'),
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
    cred: ProviderCredential | null,
    context?: LyricsFetchContext
  ): Promise<ParsedLyrics | null> {
    const meta = (context?.meta ?? {}) as Record<string, unknown>;
    const candidateHashes = Array.from(
      new Set(
        [
          typeof meta.hash === 'string' ? meta.hash : '',
          typeof meta.hqHash === 'string' ? meta.hqHash : '',
          typeof meta.sqHash === 'string' ? meta.sqHash : '',
          typeof meta.audioHash === 'string' ? meta.audioHash : '',
          /^[a-f0-9]{16,}$/i.test(nativeId) ? nativeId : '',
        ]
          .map((h) => h.trim())
          .filter((h) => h.length >= 16)
      )
    );

    const cleanTitle = (context?.title ?? '').trim();
    const rawArtistStr = (context?.artist ?? '').trim();
    const cleanArtist =
      rawArtistStr && rawArtistStr !== '未知歌手' && !/^<?unknown>?$/i.test(rawArtistStr)
        ? rawArtistStr
        : '';
    const targetDurMs =
      context?.durationMs && context.durationMs > 1000 ? Math.round(context.durationMs) : 0;
    const durationParam = targetDurMs > 0 ? `&duration=${targetDurMs}` : '';

    const flavorChecks: Array<[string, RegExp]> = [
      ['live', /\b(?:live|concert|unplugged|tour)\b|现场版?|演唱会|音乐会/i],
      ['remix', /\b(?:remix|dj|mashup|sped\s*up|slowed|nightcore)\b|dj版|dj\s*版|djah|电音版?|加速版?|降调版?|慢速版?|蹦迪/i],
      ['instrumental', /\b(?:instrumental|karaoke|off\s*vocal|inst\.?)\b|纯音乐|伴奏版?|无人声/i],
      ['acoustic', /\b(?:acoustic|stripped)\b|弹唱版?|木吉他|不插电/i],
      ['cover', /(?:\(|（|\[|【)\s*(?:cover|翻唱版?|原唱)\s*(?:\)|）|\]|】)|\bcover\b|翻唱版|原唱\s*[:：]/i],
      ['variant', /合唱版|女生版|男生版|粤语版|英文版|日文版|国语版|戏腔版|唢呐版|钢琴版/i],
    ];
    const stripCopyrightBoilerplate = (s: string) =>
      s.replace(/(?:未经)?著作权人许可[^。\n]*|不得翻唱[^。\n]*|翻录或使用|版权所有[^。\n]*/g, ' ');
    const normMeta = (s: string) =>
      (s || '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/\([^)]*\)|\[[^\]]*\]|（[^）]*）|【[^】]*】/g, ' ')
        .replace(/[\s\-_.,!?;:'"`~·•/\\|《》<>]+/g, '')
        .trim();
    const getFlavorSig = (s: string) => {
      const cleaned = stripCopyrightBoilerplate(s);
      return flavorChecks
        .filter(([, re]) => re.test(cleaned))
        .map(([k]) => k)
        .join(',');
    };
    const targetFlavor = cleanTitle ? getFlavorSig(`${cleanTitle} ${context?.album ?? ''}`) : '';
    const targetHeaderFlavorParts = new Set(
      (cleanTitle ? getFlavorSig(`${cleanTitle} ${cleanArtist} ${context?.album ?? ''}`) : '')
        .split(',')
        .filter(Boolean)
    );
    const targetArtistNorm = cleanArtist ? normMeta(cleanArtist) : '';
    const targetPrimaryArtistNorm = cleanArtist
      ? normMeta(cleanArtist.split(/[/,&、，]|feat\.?/i)[0] || cleanArtist)
      : '';
    const isSingerCompatible = (candSinger?: string): boolean => {
      if (!targetArtistNorm || !candSinger || !candSinger.trim()) return true;
      const cNorm = normMeta(candSinger);
      if (!cNorm) return true;
      return (
        cNorm === targetArtistNorm ||
        cNorm.includes(targetPrimaryArtistNorm) ||
        targetArtistNorm.includes(cNorm)
      );
    };
    const hasHeaderFlavorConflict = (rawLyric: string): boolean => {
      if (!cleanTitle) return false;
      const headerLines = rawLyric
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !/^\[(?:id|ar|ti|al|by|hash|sign|qq|total|offset|language|kuwo|ver):/i.test(line))
        .slice(0, 6)
        .map((line) =>
          line
            .replace(/^\[\d+,\d+\]/, '')
            .replace(/^\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/, '')
            .replace(/<\d+,\d+,\d+>/g, '')
            .trim()
        )
        .filter(Boolean);
      const headerSample = stripCopyrightBoilerplate(headerLines.join(' '));
      if (!headerSample.trim()) return false;
      const lyricFlavor = getFlavorSig(headerSample);
      if (lyricFlavor) {
        for (const f of lyricFlavor.split(',')) {
          if (!targetHeaderFlavorParts.has(f)) return true;
        }
      }
      // Reject cover-edition headers like "陈心蕊 - 刚好遇见你" or "张新航- 堕 （原唱）Zyboy忠宇"
      // when we know the exact target artist!
      if (targetArtistNorm && headerLines[0]) {
        const firstLine = headerLines[0];
        if (/(?:（|\()原唱(?:）|\))/.test(firstLine) && !/(?:（|\()原唱(?:）|\))/.test(cleanTitle)) {
          return true;
        }
        const splitMatch = /^(.{1,40}?)\s*[-–—]\s*(.{1,60})$/.exec(firstLine);
        if (splitMatch) {
          const leftNorm = normMeta(splitMatch[1]);
          const rightNorm = normMeta(splitMatch[2]);
          const titleNorm = normMeta(cleanTitle);
          const otherSide =
            leftNorm === titleNorm || leftNorm.includes(titleNorm)
              ? rightNorm
              : rightNorm === titleNorm || rightNorm.includes(titleNorm)
                ? leftNorm
                : '';
          if (
            otherSide &&
            otherSide.length >= 2 &&
            otherSide !== targetArtistNorm &&
            !otherSide.includes(targetPrimaryArtistNorm) &&
            !targetArtistNorm.includes(otherSide)
          ) {
            return true;
          }
        }
      }
      return false;
    };

    const downloadFromSearchUrl = async (
      searchUrl: string,
      strictDurationGate: boolean
    ): Promise<ParsedLyrics | null> => {
      try {
        const searchRes = await fetchKugouJson<{
          candidates?: Array<{
            id?: string;
            accesskey?: string;
            score?: number;
            duration?: number;
            song?: string;
            singer?: string;
          }>;
        }>(searchUrl, cred);
        const rawCandidates = searchRes.candidates ?? [];
        if (rawCandidates.length === 0) return null;

        // Enforce strict duration, singer & version-flavor filtering so studio originals NEVER match
        // DJ/Remix/Live/Cover edits (e.g. "妈妈的话(DJ 版)", or cover singer "陈心蕊" for "李玉刚").
        const filtered = rawCandidates.filter((cand) => {
          if (!cand?.id || !cand?.accesskey) return false;
          if (strictDurationGate && targetDurMs > 1000 && typeof cand.duration === 'number' && cand.duration > 1000) {
            if (Math.abs(cand.duration - targetDurMs) > 2200) return false;
          }
          if (strictDurationGate && !isSingerCompatible(cand.singer)) {
            return false;
          }
          if (cleanTitle && cand.song) {
            const candFlavor = getFlavorSig(cand.song);
            if (candFlavor && candFlavor !== targetFlavor) return false;
          }
          return true;
        });
        if (filtered.length === 0) return null;

        // Prefer closest duration match first, then highest KuGou confidence score
        if (targetDurMs > 1000) {
          filtered.sort((a, b) => {
            const da = typeof a.duration === 'number' && a.duration > 1000 ? Math.abs(a.duration - targetDurMs) : 999999;
            const db = typeof b.duration === 'number' && b.duration > 1000 ? Math.abs(b.duration - targetDurMs) : 999999;
            if (Math.abs(da - db) > 400) return da - db;
            return (b.score ?? 0) - (a.score ?? 0);
          });
        }

        // Try top 3 verified candidates; ALWAYS prefer millisecond verbatim `fmt=krc` first,
        // and gracefully fall back to `fmt=lrc` only when KRC is unavailable!
        for (const cand of filtered.slice(0, 3)) {
          if (!cand?.id || !cand?.accesskey) continue;
          const idParam = encodeURIComponent(cand.id);
          const keyParam = encodeURIComponent(cand.accesskey);
          try {
            const krcRes = await fetchKugouJson<{ content?: string; fmt?: string }>(
              `https://lyrics.kugou.com/download?ver=1&client=pc&id=${idParam}&accesskey=${keyParam}&fmt=krc&charset=utf8`,
              cred
            );
            if (krcRes.content) {
              const rawBytes = base64ToBytes(krcRes.content);
              const decodedKrc = decodeKugouKrcBytes(rawBytes) ?? base64ToUtf8(krcRes.content).replace(/^\uFEFF/, '');
              if (
                decodedKrc.trim() &&
                /^\[\d+,\d+\]<\d+,\d+,\d+>/m.test(decodedKrc) &&
                (!strictDurationGate || !hasHeaderFlavorConflict(decodedKrc))
              ) {
                return {
                  format: 'krc',
                  offsetMs: 0,
                  lines: [],
                  sourceLabel: '酷狗音乐逐字歌词 (KRC)',
                  raw: JSON.stringify({ primary: decodedKrc, hintFormat: 'krc' }),
                };
              }
            }
          } catch {
            // Fall through to LRC fallback for this candidate
          }

          try {
            const dlRes = await fetchKugouJson<{ content?: string }>(
              `https://lyrics.kugou.com/download?ver=1&client=pc&id=${idParam}&accesskey=${keyParam}&fmt=lrc&charset=utf8`,
              cred
            );
            if (dlRes.content) {
              const decoded = base64ToUtf8(dlRes.content).replace(/^\uFEFF/, '');
              if (decoded.trim() && (!strictDurationGate || !hasHeaderFlavorConflict(decoded))) {
                return {
                  format: 'lrc',
                  offsetMs: 0,
                  lines: [],
                  sourceLabel: '酷狗音乐歌词',
                  raw: JSON.stringify({ primary: decoded, hintFormat: 'lrc' }),
                };
              }
            }
          } catch {
            // Try next candidate
          }
        }
      } catch {
        // Fall through to next search strategy
      }
      return null;
    };

    // 1. Primary official KuGou Lyrics API by audio hash (works for both playlist tracks with meta.hash and direct hash IDs)
    const keywordHint = cleanTitle
      ? `&keyword=${encodeURIComponent(cleanArtist ? `${cleanArtist} - ${cleanTitle}` : cleanTitle)}`
      : '';
    for (const hash of candidateHashes) {
      const hit = await downloadFromSearchUrl(
        `https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&hash=${encodeURIComponent(hash)}${durationParam}${keywordHint}`,
        false
      );
      if (hit) return hit;
    }

    // 2. Fallback: search KuGou Lyrics API by "artist - title" (strictly enforce duration & version-flavor gate!)
    if (cleanTitle) {
      const queries = Array.from(
        new Set(
          [
            cleanArtist ? `${cleanArtist} - ${cleanTitle}` : '',
            cleanTitle,
          ].filter(Boolean)
        )
      );
      for (const q of queries) {
        const hit = await downloadFromSearchUrl(
          `https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${encodeURIComponent(q)}${durationParam}`,
          true
        );
        if (hit) return hit;
      }
    }

    // 3. Final fallback: wwwapi play/getdata with real hash
    const fallbackHash = candidateHashes[0] || nativeId;
    if (!fallbackHash) return null;
    try {
      const auth = parseKugouAuth(cred);
      const mid = auth?.mid || md5Hex('meloharbor-kg');
      const res = await fetchKugouJson<{
        status?: number;
        data?: { lyrics?: string };
      }>(
        `https://wwwapi.kugou.com/yy/index.php?r=play/getdata&hash=${encodeURIComponent(fallbackHash)}&mid=${encodeURIComponent(mid)}`,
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
