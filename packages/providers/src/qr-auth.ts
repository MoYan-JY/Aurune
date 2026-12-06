// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

/**
 * Universal zero-WebView Official QR Authorization Flows for:
 * - NetEase Cloud Music (`music.163.com/api/login/qrcode/unikey` + `/client/login`)
 * - KuGou Music (`login-user.kugou.com/v2/qrcode` + `/v2/get_userinfo_qrcode`, appid=1005)
 * - Qishui Music (official Douyin Car-Protocol QR + P-256 ECDSA CSR ticket-guard)
 *
 * Uses `providerFetchText` / `providerFetchJson` so Android transparently routes through
 * `AuruneNetVault.nativeFetch` (OkHttp, zero CORS, full Set-Cookie preservation).
 */

import type { ProviderCredential } from './types.js';
import { createProviderCompatibleFetch, providerFetchJson, providerFetchText } from './http.js';
import { md5Hex, randomUuidCompat, utf8ToBase64 } from './crypto-compat.js';
import {
  createQishuiDeviceId,
  createQishuiUniversalApi,
  type QishuiSession,
  type QishuiSessionStore,
} from './qishui-universal.js';

export type QrAuthProviderId = 'netease' | 'kugou' | 'qishui';

export interface QrCreateResult {
  provider: QrAuthProviderId;
  key: string;
  /** Either an already-rendered `data:image/png;base64,...` image URL (KuGou / Qishui) */
  qrImageUrl?: string;
  /** Or a URL payload to render into a crisp QR code on the client (NetEase) */
  qrContentUrl?: string;
  statusText: string;
  subText: string;
}

export interface QrPollResult {
  state: 'waiting' | 'scanned' | 'confirmed' | 'expired' | 'error';
  statusText: string;
  subText: string;
  nickname?: string;
  credential?: ProviderCredential;
}

export interface ProviderQrSession {
  readonly provider: QrAuthProviderId;
  create(): Promise<QrCreateResult>;
  poll(): Promise<QrPollResult>;
  cancel(): Promise<void>;
}

const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

const COOKIE_ATTR_NAMES = new Set([
  'path',
  'domain',
  'expires',
  'max-age',
  'samesite',
  'secure',
  'httponly',
  'priority',
  'partitioned',
]);

/**
 * Extracts clean `name=value` cookie pairs from either an array of raw `Set-Cookie` headers
 * or a combined Set-Cookie header string, stripping all cookie attributes (Path/Expires/HttpOnly/etc.).
 */
export function extractCookiesFromSetCookieHeaders(
  setCookies?: string[],
  fallbackHeader?: string
): string {
  const map = new Map<string, string>();
  const rawList: string[] = [];
  if (Array.isArray(setCookies) && setCookies.length > 0) {
    rawList.push(...setCookies);
  } else if (fallbackHeader) {
    // Split on commas that precede a new cookie name=value (skipping Expires=Mon, 01 Jan ... commas)
    rawList.push(...fallbackHeader.split(/,(?=\s*[A-Za-z0-9_.-]+=)/));
  }

  for (const raw of rawList) {
    // In each Set-Cookie header, only the first `;`-delimited segment is the actual cookie `name=value`
    const firstPart = raw.split(';')[0]?.trim() ?? '';
    const eq = firstPart.indexOf('=');
    if (eq <= 0) continue;
    const name = firstPart.slice(0, eq).trim();
    const val = firstPart.slice(eq + 1).trim();
    if (!name || !val || COOKIE_ATTR_NAMES.has(name.toLowerCase())) continue;
    map.set(name, val);
  }

  // Also rescue MUSIC_U / __csrf if an upstream proxy joined multiple Set-Cookie headers with `; `
  if (!map.has('MUSIC_U') && fallbackHeader) {
    for (const seg of fallbackHeader.split(';')) {
      const clean = seg.trim();
      const eq = clean.indexOf('=');
      if (eq <= 0) continue;
      const name = clean.slice(0, eq).trim();
      const val = clean.slice(eq + 1).trim();
      if (!name || !val || COOKIE_ATTR_NAMES.has(name.toLowerCase())) continue;
      if (!map.has(name)) map.set(name, val);
    }
  }

  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

// ---- 1. NetEase Cloud Music Official QR Login ----

function createNeteaseQrSession(): ProviderQrSession {
  let currentKey = '';
  const neteaseHeaders = {
    'User-Agent': CHROME_UA,
    Referer: 'https://music.163.com/',
    Origin: 'https://music.163.com',
    Cookie: 'os=pc; appver=3.1.0',
  };
  return {
    provider: 'netease',
    async create(): Promise<QrCreateResult> {
      const res = await providerFetchJson<{ code?: number; unikey?: string }>({
        url: `https://music.163.com/api/login/qrcode/unikey?type=3&_ts=${Date.now()}`,
        method: 'POST',
        headers: neteaseHeaders,
        provider: 'netease',
        timeoutMs: 12_000,
      });
      if (res.code !== 200 || !res.unikey) {
        throw new Error(`网易云二维码创建失败（code=${res.code ?? 'unknown'}）`);
      }
      currentKey = res.unikey;
      return {
        provider: 'netease',
        key: currentKey,
        qrContentUrl: `https://music.163.com/login?codekey=${encodeURIComponent(currentKey)}`,
        statusText: '请打开手机「网易云音乐」App 扫一扫',
        subText: '打开网易云音乐 App → 左上角菜单 → 扫一扫确认登录',
      };
    },
    async poll(): Promise<QrPollResult> {
      if (!currentKey) {
        return {
          state: 'expired',
          statusText: '二维码已过期',
          subText: '请点击下方「刷新二维码」重新生成',
        };
      }
      const res = await providerFetchText({
        url: `https://music.163.com/api/login/qrcode/client/login?type=3&key=${encodeURIComponent(currentKey)}&_ts=${Date.now()}`,
        method: 'GET',
        headers: neteaseHeaders,
        provider: 'netease',
        timeoutMs: 12_000,
      });
      const json = JSON.parse(res.text) as {
        code?: number;
        message?: string;
        nickname?: string;
        cookie?: string;
      };
      const code = Number(json.code ?? 0);
      if (code === 800) {
        currentKey = '';
        return {
          state: 'expired',
          statusText: '二维码已过期',
          subText: '请点击二维码或下方按钮重新生成',
        };
      }
      if (code === 801) {
        return {
          state: 'waiting',
          statusText: '请打开手机「网易云音乐」App 扫一扫',
          subText: '扫码并在手机端确认授权，即可完整同步个人歌单',
        };
      }
      if (code === 802) {
        return {
          state: 'scanned',
          nickname: json.nickname || undefined,
          statusText: json.nickname ? `已识别账号「${json.nickname}」` : '已扫描二维码',
          subText: '请在手机「网易云音乐」App 上点击「确认登录」',
        };
      }
      if (code === 803) {
        const cookieHeader = extractCookiesFromSetCookieHeaders(
          res.setCookies,
          res.headers?.['set-cookie'] || json.cookie
        );
        if (!cookieHeader.includes('MUSIC_U=')) {
          return {
            state: 'error',
            statusText: '登录响应缺少有效凭据',
            subText: '请点击「刷新二维码」重试或切换网页登录',
          };
        }
        const csrfMatch = /(?:^|;\s*)__csrf=([^;]+)/.exec(cookieHeader);
        currentKey = '';
        return {
          state: 'confirmed',
          statusText: '网易云音乐授权成功！',
          subText: '正在验证账号并同步个人歌单…',
          credential: {
            provider: 'netease',
            cookieHeader,
            userId: csrfMatch?.[1] || undefined,
            updatedAt: new Date().toISOString(),
          },
        };
      }
      return {
        state: 'waiting',
        statusText: json.message || '等待扫码…',
        subText: '请使用手机「网易云音乐」App 扫描上方二维码',
      };
    },
    async cancel(): Promise<void> {
      currentKey = '';
    },
  };
}

// ---- 2. KuGou Music Official App QR Login (appid=1005) ----

const KUGOU_APP_ID = '1005';
const KUGOU_CLIENT_VER = '12569';
const KUGOU_SIGN_SALT = 'OIlwieks28dk2k092lksi2UIkp';

function signKugouQrParams(params: Record<string, string>): string {
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('');
  return md5Hex(KUGOU_SIGN_SALT + sorted + KUGOU_SIGN_SALT).toLowerCase();
}

function signKugouDevRegister(params: Record<string, string>): string {
  const vals = Object.values(params)
    .map((v) => String(v ?? ''))
    .sort()
    .join('');
  return md5Hex(`1014${vals}1014`).toLowerCase();
}

function createKugouQrSession(): ProviderQrSession {
  const uuid = md5Hex(`mh-kg-${randomUuidCompat()}`);
  const mid = BigInt(`0x${uuid}`).toString(10);
  let deviceDfid = '-';
  let currentKey = '';

  const ensureDfid = async (): Promise<string> => {
    if (deviceDfid !== '-') return deviceDfid;
    try {
      const bodyB64 = utf8ToBase64(JSON.stringify({ mid, uuid: '', appid: '1014', userid: '0' }));
      const regParams: Record<string, string> = {
        mid,
        uuid: '',
        appid: '1014',
        userid: '0',
        'p.token': '',
        platid: '4',
      };
      regParams.signature = signKugouDevRegister(regParams);
      const res = await providerFetchJson<{ status?: number; data?: { dfid?: string } }>({
        url: `https://userservice.kugou.com/risk/v1/r_register_dev?${new URLSearchParams(regParams).toString()}`,
        method: 'POST',
        body: bodyB64,
        headers: { 'User-Agent': CHROME_UA },
        provider: 'kugou',
        timeoutMs: 8000,
      });
      if (res.status === 1 && res.data?.dfid) {
        deviceDfid = res.data.dfid;
      }
    } catch {
      // Fallback to '-' cleanly
    }
    return deviceDfid;
  };

  return {
    provider: 'kugou',
    async create(): Promise<QrCreateResult> {
      const dfid = await ensureDfid();
      const params: Record<string, string> = {
        appid: KUGOU_APP_ID,
        clientver: KUGOU_CLIENT_VER,
        clienttime: String(Math.floor(Date.now() / 1000)),
        mid,
        uuid,
        dfid,
        plat: '4',
        qrcode_txt: `https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=${KUGOU_APP_ID}&`,
        type: '1',
      };
      params.signature = signKugouQrParams(params);
      const json = await providerFetchJson<{
        status?: number;
        error_code?: number;
        data?: { qrcode?: string; qrcode_img?: string };
      }>({
        url: `https://login-user.kugou.com/v2/qrcode?${new URLSearchParams(params).toString()}`,
        method: 'GET',
        headers: { 'User-Agent': CHROME_UA },
        provider: 'kugou',
        timeoutMs: 12_000,
      });
      if (json.status !== 1 || !json.data?.qrcode || !json.data?.qrcode_img) {
        throw new Error(`酷狗二维码生成失败（错误码 ${json.error_code ?? 'unknown'}）`);
      }
      currentKey = json.data.qrcode;
      return {
        provider: 'kugou',
        key: currentKey,
        qrImageUrl: json.data.qrcode_img,
        statusText: '请打开手机「酷狗音乐」App 扫码登录',
        subText: '打开酷狗音乐 App → 右上角或“我的”扫一扫',
      };
    },
    async poll(): Promise<QrPollResult> {
      if (!currentKey) {
        return {
          state: 'expired',
          statusText: '二维码已过期',
          subText: '请点击下方「刷新二维码」重新生成',
        };
      }
      const params: Record<string, string> = {
        appid: KUGOU_APP_ID,
        clientver: KUGOU_CLIENT_VER,
        clienttime: String(Math.floor(Date.now() / 1000)),
        mid,
        uuid,
        dfid: deviceDfid,
        plat: '4',
        qrcode: currentKey,
      };
      params.signature = signKugouQrParams(params);
      const json = await providerFetchJson<{
        status?: number;
        data?: {
          status?: number;
          userid?: number | string;
          token?: string;
          nickname?: string;
          pic?: string;
        };
      }>({
        url: `https://login-user.kugou.com/v2/get_userinfo_qrcode?${new URLSearchParams(params).toString()}`,
        method: 'GET',
        headers: { 'User-Agent': CHROME_UA },
        provider: 'kugou',
        timeoutMs: 12_000,
      });
      const st = Number(json.data?.status ?? -1);
      if (st === 0) {
        currentKey = '';
        return {
          state: 'expired',
          statusText: '二维码已过期',
          subText: '请点击二维码或下方按钮重新生成',
        };
      }
      if (st === 2) {
        const nick = json.data?.nickname || '';
        return {
          state: 'scanned',
          nickname: nick || undefined,
          statusText: nick ? `已识别账号「${nick}」` : '已扫描二维码',
          subText: '请在手机「酷狗音乐」App 上点击「确认登录」',
        };
      }
      if (st === 4 && json.data?.userid && json.data?.token) {
        const uid = String(json.data.userid);
        const tok = String(json.data.token);
        const nick = String(json.data.nickname || '');
        const pic = String(json.data.pic || '');
        const cookieHeader = [
          `KugooID=${uid}`,
          `t=${tok}`,
          `kg_mid=${mid}`,
          `kg_uuid=${uuid}`,
          `kg_dfid=${deviceDfid}`,
          `kg_appid=${KUGOU_APP_ID}`,
          `KuGoo=KugooID=${uid}&NickName=${encodeURIComponent(nick)}&Pic=${encodeURIComponent(pic)}&t=${tok}&a_id=${KUGOU_APP_ID}`,
        ].join('; ');
        currentKey = '';
        return {
          state: 'confirmed',
          nickname: nick || undefined,
          statusText: '酷狗音乐授权成功！',
          subText: '正在同步云歌单与我喜欢的曲目…',
          credential: {
            provider: 'kugou',
            cookieHeader,
            userId: uid,
            token: tok,
            updatedAt: new Date().toISOString(),
          },
        };
      }
      return {
        state: 'waiting',
        statusText: '请打开手机「酷狗音乐」App 扫码登录',
        subText: '支持「我喜欢」与全部自建/收藏云歌单同步',
      };
    },
    async cancel(): Promise<void> {
      currentKey = '';
    },
  };
}

// ---- 3. Qishui Music Official Douyin Car-Protocol QR Login ----

function createQishuiQrSession(): ProviderQrSession {
  const deviceId = createQishuiDeviceId();
  let currentSession: QishuiSession | null = null;
  let revision = 0;
  let currentKey = '';

  const sessions: QishuiSessionStore = {
    deviceId,
    get revision() {
      return revision;
    },
    get: () => currentSession,
    set(val: QishuiSession) {
      currentSession = val;
      revision += 1;
    },
    clear() {
      currentSession = null;
      revision += 1;
    },
  };

  const api = createQishuiUniversalApi({
    deviceId,
    sessions,
    fetch: createProviderCompatibleFetch('qishui'),
  });

  return {
    provider: 'qishui',
    async create(): Promise<QrCreateResult> {
      if (currentKey) {
        await api.request('login_qr_cancel', { key: currentKey }).catch(() => {});
        currentKey = '';
      }
      const keyRes = await api.request<{ key: string }>('login_qr_key');
      if (!keyRes.ok || !keyRes.data?.key) {
        throw new Error(keyRes.ok ? '上游未返回汽水二维码会话' : keyRes.error.message);
      }
      const imgRes = await api.request<{ imageUrl: string }>('login_qr_create', {
        key: keyRes.data.key,
      });
      if (!imgRes.ok || !imgRes.data?.imageUrl) {
        throw new Error(imgRes.ok ? '未获取到汽水二维码图像' : imgRes.error.message);
      }
      currentKey = keyRes.data.key;
      return {
        provider: 'qishui',
        key: currentKey,
        qrImageUrl: imgRes.data.imageUrl,
        statusText: '请使用手机「抖音」或「汽水音乐」扫一扫',
        subText: '扫码并在手机端确认授权，即可完整同步个人歌单',
      };
    },
    async poll(): Promise<QrPollResult> {
      if (!currentKey) {
        return {
          state: 'expired',
          statusText: '二维码已过期',
          subText: '请点击下方「刷新二维码」重新生成',
        };
      }
      const res = await api.request<{ state: string }>('login_qr_check', { key: currentKey });
      if (!res.ok) {
        return {
          state: 'waiting',
          statusText: '请使用手机「抖音」或「汽水音乐」扫一扫',
          subText: res.error.message,
        };
      }
      const st = res.data?.state;
      if (st === 'scanned') {
        return {
          state: 'scanned',
          statusText: '已扫描二维码',
          subText: '请在手机「抖音 / 汽水音乐」上点击确认授权登录',
        };
      }
      if (st === 'expired') {
        currentKey = '';
        return {
          state: 'expired',
          statusText: '二维码已过期',
          subText: '请点击二维码或下方按钮重新生成',
        };
      }
      if (st === 'error') {
        currentKey = '';
        return {
          state: 'error',
          statusText: '已取消或拒绝授权',
          subText: '如需登录请点击下方按钮刷新二维码',
        };
      }
      if (st === 'confirmed') {
        const sess = sessions.get();
        if (sess && sess.userId) {
          currentKey = '';
          return {
            state: 'confirmed',
            nickname: sess.user?.nickname || undefined,
            statusText: '汽水音乐授权成功！',
            subText: '正在同步「我喜欢」与全部自建/收藏歌单…',
            credential: {
              provider: 'qishui',
              cookieHeader: '',
              userId: sess.userId,
              token: JSON.stringify(sess),
              updatedAt: new Date().toISOString(),
            },
          };
        }
      }
      return {
        state: 'waiting',
        statusText: '请使用手机「抖音」或「汽水音乐」扫一扫',
        subText: '扫码并在手机端确认授权，即可完整同步个人歌单',
      };
    },
    async cancel(): Promise<void> {
      if (currentKey) {
        await api.request('login_qr_cancel', { key: currentKey }).catch(() => {});
        currentKey = '';
      }
    },
  };
}

export function createProviderQrSession(provider: QrAuthProviderId): ProviderQrSession {
  if (provider === 'netease') return createNeteaseQrSession();
  if (provider === 'kugou') return createKugouQrSession();
  return createQishuiQrSession();
}
