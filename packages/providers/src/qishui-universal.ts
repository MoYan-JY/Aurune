// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

/**
 * Universal zero-Node-dependency Qishui Music Car-Protocol Client.
 * Implements the exact same endpoints, headers, ticket-guard P-256 ECDSA CSR/signing,
 * QR auth flow, playlist pagination, search, plaintext audio resolution, and lyrics API
 * so both Electron Desktop AND Android Capacitor WebView run identically with zero Node builtins.
 */

import {
  base64ToUtf8,
  createEcP256GuardCsr,
  md5Hex,
  randomBytesCompat,
  randomHexCompat,
  randomUuidCompat,
  signEcP256DerBase64,
  utf8ToBase64,
} from './crypto-compat.js';

export const QISHUI_UA = 'LunaOpenSDK/1.0.10';
export const QISHUI_PREFIX = '/api/luna/v1/platform';
export const QISHUI_CLIENT_KEY = 'aw4bbxfujo741d09';

export interface QishuiUserProfile {
  id: string;
  nickname: string;
  avatar?: unknown;
  isVip?: boolean;
}

export interface QishuiSession {
  deviceId: string;
  userId: string;
  ticket: string;
  guardKey: string;
  guardCert: string;
  guardTsSign: string;
  accessCode?: string;
  openId?: string;
  expiresAt: number;
  user?: QishuiUserProfile;
}

export interface QishuiSessionStore {
  deviceId: string;
  readonly revision: number;
  get(): QishuiSession | null;
  set(value: QishuiSession): void;
  clear(): void;
}

export interface QishuiAudioSource {
  url: string;
  quality: 'standard' | 'high' | 'lossless' | 'hires';
  fetchedAt: number;
  expiresAt?: number;
  preview?: boolean;
  clipStartMs?: number;
}

export type QishuiApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string; upstreamCode?: string; stage?: string } };

export interface QishuiApi {
  request<T = unknown>(action: string, params?: Record<string, unknown>): Promise<QishuiApiResult<T>>;
}

class QishuiUniversalError extends Error {
  public readonly code: string;
  public readonly upstreamCode?: string;
  public stage?: string;

  constructor(code: string, message: string, upstreamCode?: string) {
    super(message);
    this.code = code;
    this.upstreamCode = upstreamCode;
  }
}

const QISHUI_COMMON: Record<string, string> = {
  aid: '765213',
  app_id: '765213',
  app_name: 'byte_autoservice_lite',
  version_code: '100010',
  version_name: '1.0.10',
  channel: 'bydSong',
  sdk_aid: '753999',
  caller_name: 'luna_open_sdk',
  sdk_version_code: '100000100',
  sdk_version_name: '0.0.1',
  sdk_channel: 'Test',
  vehicle_type: 'BYD',
  device_brand: 'BYD',
  device_type: 'BYD',
  device_platform: 'android',
  resolution: '1920x1080',
  os_version: '13',
  ac: 'wifi',
};

const AUTH_CODES = new Set([28001003, 28001007, 28001008, 10007]);
const RETRYABLE_READS = new Set([
  '/search/',
  '/playlist/detail/',
  '/media/mget/',
  '/media/mcheck/',
  '/artist/detail/',
  '/artist/tracks/',
  '/feed/mode/',
  '/feed/song-tab/',
]);

const TRUSTED_MEDIA_HOSTS = [
  '365yg.com',
  'douyinvod.com',
  'douyinscdn.com',
  'douyincdn.com',
  'iesdouyin.com',
  'amemv.com',
  'bytefcdn.com',
  'bytecdn.cn',
  'byteicdn.com',
  'bytegoofy.com',
  'byteaudio.com',
  'ibytedtos.com',
  'pstatp.com',
  'snssdk.com',
  'bytedance.com',
  'bytetos.com',
  'bytedns.com',
  'bytedns1.com',
  'volcvideo.com',
  'volcvod.com',
  'volccdn.com',
  'volces.com',
  'volcengineapi.com',
  'toutiaovod.com',
  'ixigua.com',
  'douyin.com',
  'qishui.com',
  'zijieapi.com',
  'zjcdn.com',
];

export function isAccountId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 512 &&
    !/[\s\x00-\x1f\x7f]/u.test(value)
  );
}

export function isQishuiDeviceId(value: unknown): value is string {
  return typeof value === 'string' && /^\d{19}$/.test(value);
}

export function createQishuiDeviceId(): string {
  const bytes = randomBytesCompat(8);
  let n = 0n;
  for (let i = 0; i < 8; i++) {
    n = (n << 8n) | BigInt(bytes[i]);
  }
  return ((n % 9000000000000000000n) + 1000000000000000000n).toString();
}

export function buildQishuiQueryString(deviceId: string, extras?: Record<string, string>): string {
  const rb = randomBytesCompat(2);
  const nonce = (rb[0] << 8) | rb[1];
  const params = new URLSearchParams({
    ...QISHUI_COMMON,
    device_id: deviceId,
    did: deviceId,
    iid: deviceId,
    vehicle_id: `qishui-${deviceId}`,
    _timestamp: String(Math.floor(Date.now() / 1000)),
    _nonce: String(nonce),
  });
  if (extras) {
    for (const [k, v] of Object.entries(extras)) {
      params.set(k, String(v));
    }
  }
  return params.toString();
}

export async function buildQishuiTicketGuardHeadersAsync(
  session: QishuiSession,
  apiPath = '/me/info/'
): Promise<Record<string, string> | null> {
  try {
    if (!session.ticket || !session.guardKey || !session.guardCert || !session.guardTsSign) {
      return null;
    }
    const timestamp = Math.floor(Date.now() / 1000);
    const content = `ticket=${session.ticket}&path=${QISHUI_PREFIX}${apiPath}&timestamp=${timestamp}`;
    const sig = await signEcP256DerBase64(session.guardKey, content);
    return {
      'user-agent': QISHUI_UA,
      'content-type': 'application/json',
      'access-token': session.ticket,
      'bd-ticket-guard-version': '1',
      'bd-ticket-guard-client-cert': session.guardCert,
      'bd-ticket-guard-client-data': utf8ToBase64(
        JSON.stringify({
          ts_sign: session.guardTsSign,
          req_content: 'ticket,path,timestamp',
          req_sign: sig,
          timestamp,
        })
      ),
    };
  } catch {
    return null;
  }
}

function readQishuiGuard(raw: string | null): {
  ticket: string;
  guardTsSign: string;
  guardCert: string;
} {
  if (typeof raw !== 'string' || !raw || raw.length > 65536) {
    throw new QishuiUniversalError('invalid-response', 'invalid guard response');
  }
  const data = JSON.parse(base64ToUtf8(raw)) as Record<string, unknown>;
  for (const key of ['ticket', 'ts_sign', 'client_cert'] as const) {
    const val = data[key];
    if (typeof val !== 'string' || !val || val.length > 16384) {
      throw new QishuiUniversalError('invalid-response', 'invalid guard response');
    }
  }
  const cert = String(data.client_cert);
  return {
    ticket: String(data.ticket),
    guardTsSign: String(data.ts_sign),
    guardCert: cert.includes('-----BEGIN') ? utf8ToBase64(cert) : cert,
  };
}

function qishuiCredentialExpiry(raw: unknown): number {
  const value = Number(raw || 0);
  const expires =
    value > 1e12
      ? value
      : value > 1e9
        ? value * 1000
        : value > 0
          ? Date.now() + value * 1000
          : Date.now() + 6 * 3600000;
  if (!Number.isFinite(expires) || expires <= Date.now()) {
    return Date.now() + 6 * 3600000;
  }
  return expires;
}

function validateMediaUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return null;
    if (u.port && u.port !== '443' && u.port !== '80') return null;
    const host = u.hostname.toLowerCase();
    if (!TRUSTED_MEDIA_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return null;
    if (u.protocol === 'http:') {
      u.protocol = 'https:';
      if (u.port === '80') u.port = '';
    }
    return u.href;
  } catch {
    return null;
  }
}

function publicTrack(raw: Record<string, unknown>): Record<string, unknown> {
  const entity = raw.entity as Record<string, unknown> | undefined;
  const media = entity?.media as Record<string, unknown> | undefined;
  const track = (raw.track_entity ||
    media?.track_entity ||
    entity?.track ||
    raw.track ||
    raw) as Record<string, unknown>;
  const baseInfo = track.base_info as Record<string, unknown> | undefined;
  const id = String(baseInfo?.id ?? track.id ?? '');
  if (!id) throw new QishuiUniversalError('invalid-response', 'Qishui track identity is missing');
  return {
    id,
    base_info: track.base_info,
    related_info: track.related_info,
    display_info: track.display_info,
    commerce_info: track.commerce_info,
  };
}

const QISHUI_APP_IDENTITY = md5Hex('com.luna.music.car');

function buildQrParams(): Record<string, string> {
  return {
    aid: '1128',
    client_key: QISHUI_CLIENT_KEY,
    scope:
      'user_info,luna.openapi.platform.interaction,luna.openapi.platform.me_tab,luna.commerce.openapi_platform.vip_info',
    state: '',
    next: '',
    jump_type: 'native',
    optional_scope_check: '',
    optional_scope_uncheck: '',
    customize_params: '{"source":"pc_auth","not_skip_confirm":"true"}',
    source_from: 'native',
    device_platform: 'android',
    app_identity: QISHUI_APP_IDENTITY,
    signature: 'cf9024ea72d9c71813238b13ea107a3d',
  };
}

export function createQishuiUniversalApi(options: {
  deviceId: string;
  sessions: QishuiSessionStore;
  fetch?: typeof globalThis.fetch;
  log?: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
}): QishuiApi {
  const fetcher = options.fetch ?? globalThis.fetch;
  const { sessions } = options;
  let tokenPromise: Promise<string> | null = null;
  const pendingQr = new Map<
    string,
    { token: string; qr: string; expires: number; task?: Promise<Record<string, unknown>> }
  >();
  let qrGen = 0;

  async function http(
    url: string,
    opts?: { body?: Record<string, unknown>; headers?: Record<string, string>; form?: boolean }
  ): Promise<{ data: Record<string, unknown>; headers: Headers }> {
    const method = opts?.body === undefined ? 'GET' : 'POST';
    const headers: Record<string, string> = {
      'user-agent': QISHUI_UA,
      ...(opts?.body === undefined
        ? {}
        : { 'content-type': opts.form ? 'application/x-www-form-urlencoded' : 'application/json' }),
      ...(opts?.headers ?? {}),
    };
    let bodyStr: string | undefined;
    if (opts?.body !== undefined) {
      if (opts.form) {
        const formParams = new URLSearchParams();
        for (const [k, v] of Object.entries(opts.body)) {
          formParams.set(k, String(v ?? ''));
        }
        bodyStr = formParams.toString();
      } else {
        bodyStr = JSON.stringify(opts.body);
      }
    }
    let resp: Response;
    try {
      resp = await fetcher(url, { method, headers, body: bodyStr });
    } catch {
      throw new QishuiUniversalError('network', 'Qishui service could not be reached');
    }
    if (!resp.ok) {
      throw new QishuiUniversalError(
        resp.status === 429 ? 'unavailable' : resp.status === 401 || resp.status === 403 ? 'auth-required' : 'network',
        `Qishui HTTP ${resp.status}`
      );
    }
    let data: Record<string, unknown>;
    try {
      data = (await resp.json()) as Record<string, unknown>;
    } catch {
      throw new QishuiUniversalError('invalid-response', 'Qishui response is not JSON');
    }
    const innerData = data.data as Record<string, unknown> | undefined;
    const errCode = Number(data.err_no ?? innerData?.error_code ?? 0);
    if (errCode) {
      throw new QishuiUniversalError(
        AUTH_CODES.has(errCode) ? 'auth-required' : 'unavailable',
        'Qishui rejected the request',
        String(errCode)
      );
    }
    return { data, headers: resp.headers };
  }

  function query(path: string, extras?: Record<string, string>, deviceId = sessions.deviceId): string {
    return `${path}?${buildQishuiQueryString(deviceId, extras)}`;
  }

  function getClientToken(): Promise<string> {
    if (!tokenPromise) {
      tokenPromise = http(
        query(`https://open.qishui.com${QISHUI_PREFIX}/client/token/get/`, { trigger_type: 'cold_start' })
      )
        .then(({ data }) => {
          const tok = data.client_token;
          if (typeof tok !== 'string' || !tok) {
            throw new QishuiUniversalError('invalid-response', 'Client token is missing');
          }
          return tok;
        })
        .catch((err) => {
          tokenPromise = null;
          throw err;
        });
    }
    return tokenPromise;
  }

  async function platform(
    path: string,
    body: Record<string, unknown> = {},
    credential?: QishuiSession | true
  ): Promise<Record<string, unknown>> {
    let credObj: QishuiSession | null = null;
    if (credential === true) {
      credObj = sessions.get();
      if (!credObj) throw new QishuiUniversalError('auth-required', 'Sign in to Qishui first');
    } else if (credential) {
      credObj = credential;
    }
    const account = credObj || sessions.get();
    const doReq = async (headers: Record<string, string>) => {
      const { data } = await http(query(`https://open.douyin.com${QISHUI_PREFIX}${path}`, {}, account?.deviceId), {
        body: {
          ...body,
          common_params: { ...(account?.userId ? { user_id: account.userId } : {}) },
        },
        headers,
      });
      if (!data.data || typeof data.data !== 'object') {
        throw new QishuiUniversalError('invalid-response', 'Qishui data is missing');
      }
      return data.data as Record<string, unknown>;
    };

    if (credObj) {
      const guardHeaders = await buildQishuiTicketGuardHeadersAsync(credObj, path);
      if (!guardHeaders) {
        throw new QishuiUniversalError('auth-required', 'Invalid Qishui ticket guard credential');
      }
      return doReq(guardHeaders);
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      const tok = await getClientToken();
      try {
        return await doReq({ 'access-token': tok });
      } catch (err) {
        if (!(err instanceof QishuiUniversalError) || err.upstreamCode !== '28001008') throw err;
        tokenPromise = null;
        if (attempt > 0 || !RETRYABLE_READS.has(path)) throw err;
      }
    }
    throw new QishuiUniversalError('unavailable', 'Qishui client token retry exhausted');
  }

  async function platformPreferAuth(
    path: string,
    body: Record<string, unknown> = {}
  ): Promise<Record<string, unknown>> {
    if (sessions.get()) {
      try {
        return await platform(path, body, true);
      } catch {
        // Fall back seamlessly to guest client token if authenticated ticket fails or rejects endpoint
      }
    }
    return platform(path, body);
  }

  async function exchangeTicket(
    access: Record<string, unknown>,
    guard: { guardKey: string; csr?: string; guardCert?: string },
    deviceId: string
  ): Promise<Omit<QishuiSession, 'userId' | 'user'>> {
    const accessCode = String(access.access_code ?? '');
    if (!accessCode) throw new QishuiUniversalError('invalid-response', 'Access code is missing');
    const openId = String(access.open_id ?? access.open_uid ?? '');
    const resp = await http(
      `https://open-client.douyin.com/passport/open/get_access_ticket/?${new URLSearchParams({
        aid: '1128',
        client_key: QISHUI_CLIENT_KEY,
        device_platform: 'android',
      }).toString()}`,
      {
        body: { access_code: accessCode, open_id: openId },
        form: true,
        headers: {
          'bd-ticket-guard-version': '1',
          ...(guard.csr
            ? { 'bd-ticket-guard-client-csr': guard.csr }
            : { 'bd-ticket-guard-client-cert': guard.guardCert || '' }),
        },
      }
    );
    const serverData = resp.headers.get('bd-ticket-guard-server-data');
    const parsedGuard = readQishuiGuard(serverData);
    return {
      deviceId,
      guardKey: guard.guardKey,
      ...parsedGuard,
      accessCode,
      openId,
      expiresAt: qishuiCredentialExpiry(access.expires_time),
    };
  }

  async function getUserInfo(cred: QishuiSession): Promise<QishuiUserProfile> {
    const data = await platform('/me/info/', {}, cred);
    const user = (data.my_info ?? {}) as Record<string, unknown>;
    if (!isAccountId(user.id)) {
      throw new QishuiUniversalError('invalid-response', 'Qishui did not identify the account');
    }
    return {
      id: String(user.id),
      nickname: String(user.nickname || ''),
      avatar: user.medium_avatar_url || user.avatar_url || user.thumb_avatar_url,
      isVip: user.is_vip === true,
    };
  }

  async function resolveAudioFromTrack(
    track: Record<string, unknown>,
    requestedQuality: QishuiAudioSource['quality']
  ): Promise<QishuiAudioSource> {
    const player = track.player_info as Record<string, Record<string, unknown>> | undefined;
    if (!player) throw new QishuiUniversalError('not-playable', 'Qishui returned no player information');
    const levels: Record<string, QishuiAudioSource['quality']> = {
      medium: 'standard',
      higher: 'high',
      highest: 'high',
      lossless: 'lossless',
      hi_res: 'hires',
    };
    const rank = (v: QishuiAudioSource['quality']) => ['standard', 'high', 'lossless', 'hires'].indexOf(v);
    const isEncrypted = (item: Record<string, unknown>) => {
      const enc = item.encrypt_info as Record<string, unknown> | undefined;
      return Boolean(enc?.encrypt || enc?.spade_a || item.PlayAuth || Number(item.Encrypt || 0));
    };

    for (const variant of ['full', 'preview'] as const) {
      const varObj = player[variant];
      const info = varObj?.video_model_info as Record<string, unknown> | undefined;
      if (!info) continue;
      const candidates: Array<{ url: string; quality: QishuiAudioSource['quality']; bitrate: number }> = [];
      const add = (raw: unknown, q: unknown, br: unknown) => {
        const safe = validateMediaUrl(raw);
        if (safe) {
          candidates.push({
            url: safe,
            quality: levels[String(q ?? '')] || 'standard',
            bitrate: Number(br || 0),
          });
        }
      };
      if (info.video_model) {
        const model = (
          typeof info.video_model === 'string' ? JSON.parse(info.video_model) : info.video_model
        ) as { video_list?: Array<Record<string, unknown>> };
        for (const item of model.video_list ?? []) {
          if (isEncrypted(item)) continue;
          const urlCand = item.main_url || item.backup_url;
          if (!urlCand) continue;
          const vm = (item.video_meta ?? {}) as Record<string, unknown>;
          add(urlCand, vm.quality, vm.bitrate);
        }
      }
      if (!candidates.length && info.url_player_info) {
        const playInfoUrl = validateMediaUrl(info.url_player_info);
        if (playInfoUrl) {
          const { data } = await http(playInfoUrl);
          const resultObj = data.Result as Record<string, Record<string, unknown>> | undefined;
          const dataObj = data.data as Record<string, unknown> | undefined;
          const list = (resultObj?.Data?.PlayInfoList ?? dataObj?.PlayInfoList ?? data.PlayInfoList) as
            | Array<Record<string, unknown>>
            | undefined;
          if (Array.isArray(list)) {
            for (const item of list) {
              if (isEncrypted(item)) continue;
              const urlCand = item.MainPlayUrl || item.BackupPlayUrl;
              if (!urlCand) continue;
              add(urlCand, item.Quality, item.Bitrate);
            }
          }
        }
      }
      if (!candidates.length) continue;
      const allowed = candidates.filter((c) => rank(c.quality) <= rank(requestedQuality));
      const best = (allowed.length ? allowed : candidates).sort(
        (a, b) => rank(b.quality) - rank(a.quality) || b.bitrate - a.bitrate
      )[0];
      const durObj = varObj?.duration as Record<string, unknown> | undefined;
      const clipStartMs = variant === 'preview' ? Number(durObj?.start_ms ?? 0) : 0;
      return {
        url: best.url,
        quality: best.quality,
        fetchedAt: Date.now(),
        ...(Number(info.expire_at) > Date.now() / 1000 ? { expiresAt: Number(info.expire_at) * 1000 } : {}),
        preview: variant === 'preview',
        ...(Number.isFinite(clipStartMs) && clipStartMs > 0 ? { clipStartMs } : {}),
      };
    }
    throw new QishuiUniversalError('unsupported', 'Qishui returned protected audio only; decryption is disabled');
  }

  return {
    async request<T = unknown>(
      action: string,
      params: Record<string, unknown> = {}
    ): Promise<QishuiApiResult<T>> {
      try {
        switch (action) {
          case 'login_qr_key': {
            pendingQr.clear();
            const mine = ++qrGen;
            const res = await http(
              `https://open.douyin.com/oauth/get_qrcode/?${new URLSearchParams(buildQrParams()).toString()}`
            );
            const data = (res.data.data ?? {}) as { token?: string; qrcode?: string };
            if (!data.token || !data.qrcode) {
              throw new QishuiUniversalError('invalid-response', 'QR code is missing');
            }
            if (mine !== qrGen) {
              throw new QishuiUniversalError('unavailable', 'Sign-in was cancelled');
            }
            const key = randomHexCompat(16);
            pendingQr.set(key, {
              token: data.token,
              qr: `data:image/png;base64,${data.qrcode}`,
              expires: Date.now() + 300_000,
            });
            return { ok: true, data: { key } as T };
          }
          case 'login_qr_create': {
            const key = String(params.key ?? '');
            const entry = pendingQr.get(key);
            if (!entry || entry.expires <= Date.now()) {
              pendingQr.delete(key);
              throw new QishuiUniversalError('unavailable', 'QR session expired');
            }
            return { ok: true, data: { imageUrl: entry.qr } as T };
          }
          case 'login_qr_cancel': {
            const key = String(params.key ?? '');
            pendingQr.delete(key);
            return { ok: true, data: { cancelled: true } as T };
          }
          case 'login_qr_check': {
            const key = String(params.key ?? '');
            const entry = pendingQr.get(key);
            if (!entry || entry.expires <= Date.now()) {
              pendingQr.delete(key);
              return { ok: true, data: { state: 'expired' } as T };
            }
            if (entry.task) return { ok: true, data: (await entry.task) as T };
            const revision = sessions.revision;
            const run = async (): Promise<Record<string, unknown>> => {
              const res = await http(
                `https://open.douyin.com/oauth/check_qrcode/?${new URLSearchParams({
                  ...buildQrParams(),
                  token: entry.token,
                  timestamp: String(Date.now()),
                }).toString()}`
              );
              const data = (res.data.data ?? {}) as { status?: string; code?: string; auth_code?: string };
              const status = data.status ?? '';
              if (!['new', 'scanned', 'confirmed', 'expired', 'refused'].includes(status)) {
                throw new QishuiUniversalError('invalid-response', 'Invalid QR status');
              }
              if (status !== 'confirmed') {
                if (status === 'expired' || status === 'refused') pendingQr.delete(key);
                return status === 'refused'
                  ? { state: 'error', failure: { case: 'refused' } }
                  : { state: status === 'new' ? 'waiting' : status };
              }
              const code = data.code || data.auth_code;
              if (!code) throw new QishuiUniversalError('invalid-response', 'QR authorization code is missing');
              const accessRes = await http(
                query(`https://open.qishui.com${QISHUI_PREFIX}/access/code/get/`, { auth_code: code })
              );
              const accessData = (accessRes.data.data ?? accessRes.data) as Record<string, unknown>;
              const guard = await createEcP256GuardCsr();
              const ticketCred = await exchangeTicket(accessData, guard, sessions.deviceId);
              const tempSession: QishuiSession = { ...ticketCred, userId: '' };
              const user = await getUserInfo(tempSession);
              if (pendingQr.get(key) !== entry || sessions.revision !== revision) {
                return { state: 'expired' };
              }
              sessions.set({ ...ticketCred, userId: user.id, user });
              pendingQr.delete(key);
              return { state: 'confirmed' };
            };
            entry.task = run().finally(() => {
              entry.task = undefined;
            });
            return { ok: true, data: (await entry.task) as T };
          }
          case 'login_status': {
            const old = sessions.get();
            if (!old) return { ok: true, data: null as T };
            const rev = sessions.revision;
            let candidate = old;
            if (old.expiresAt < Date.now() + 3600_000 && old.accessCode) {
              const refreshRes = await http(
                query(
                  `https://open.qishui.com${QISHUI_PREFIX}/access/code/refresh/`,
                  { access_code: old.accessCode },
                  old.deviceId
                )
              );
              const acc = (refreshRes.data.data ?? refreshRes.data) as Record<string, unknown>;
              const renewed = await exchangeTicket(
                { ...acc, open_id: acc.open_id || acc.open_uid || old.openId },
                old,
                old.deviceId
              );
              candidate = { ...renewed, userId: old.userId, user: old.user };
            }
            const user = await getUserInfo(candidate);
            if (rev !== sessions.revision) return { ok: true, data: null as T };
            sessions.set({ ...candidate, userId: user.id, user });
            return { ok: true, data: user as T };
          }
          case 'user_playlists': {
            const limit = Math.max(1, Number(params.limit ?? 100));
            const offset = Math.max(0, Number(params.offset ?? 0));
            const collected: Array<Record<string, unknown>> = [];
            const endpoints: ReadonlyArray<readonly [string, string, boolean]> = [
              ['/me/playlist/', 'playlists', true],
              ['/me/collection/mixed/', 'mixed_collections', false],
            ];
            for (const [path, field, owned] of endpoints) {
              let cursor = '';
              const seen = new Set<string>();
              for (let page = 0; page < 50; page++) {
                seen.add(cursor);
                const data = await platform(path, { count: 100, cursor, item_types: ['playlist'] }, true);
                const rows = (data[field] ?? (path === '/me/playlist/' ? data.playlist_list : undefined)) as
                  | Array<Record<string, unknown>>
                  | undefined;
                if (Array.isArray(rows)) {
                  for (const row of rows) {
                    const pl = (row.playlist ?? row) as Record<string, unknown>;
                    const base = pl.base_info as Record<string, unknown> | undefined;
                    if (base?.id) collected.push({ ...pl, isOwned: owned });
                  }
                }
                if (!data.has_more) break;
                const next = String(data.next_cursor ?? '');
                if (!next || seen.has(next) || !rows?.length) break;
                cursor = next;
              }
            }
            const uniqueMap = new Map<string, Record<string, unknown>>();
            for (const item of collected) {
              const id = String((item.base_info as Record<string, unknown>).id);
              if (!uniqueMap.has(id)) uniqueMap.set(id, item);
            }
            const unique = Array.from(uniqueMap.values());
            const slice = unique.slice(offset, offset + limit);
            return {
              ok: true,
              data: {
                items: slice,
                total: unique.length,
                nextOffset: offset + slice.length,
                hasMore: offset + limit < unique.length,
              } as T,
            };
          }
          case 'playlist_tracks': {
            const id = String(params.id ?? '');
            const ownerId = String(params.ownerId ?? '');
            const limit = Math.max(1, Number(params.limit ?? 100));
            const offset = Math.max(0, Number(params.offset ?? 0));
            let cursor = '0';
            let consumed = 0;
            const seen = new Set<string>();
            const items: Array<Record<string, unknown>> = [];
            let hasMore = false;
            for (let page = 0; page < 40 && items.length < limit; page++) {
              seen.add(cursor);
              const data = await platformPreferAuth('/playlist/detail/', {
                playlist_id: id,
                owner_id: ownerId,
                count: 100,
                cursor,
                type: null,
              });
              const batch = Array.isArray(data.media_entities)
                ? (data.media_entities as Array<Record<string, unknown>>)
                : [];
              const start = Math.max(0, offset - consumed);
              const remaining = limit - items.length;
              for (const raw of batch.slice(start, start + remaining)) {
                try {
                  items.push(publicTrack(raw));
                } catch {
                  // skip malformed
                }
              }
              consumed += batch.length;
              const next = String(data.next_cursor ?? '');
              const upstreamMore = data.has_more === true;
              hasMore = consumed > offset + items.length || upstreamMore;
              if (!upstreamMore || items.length >= limit || !batch.length || !next || seen.has(next)) break;
              cursor = next;
            }
            return {
              ok: true,
              data: {
                items,
                hasMore: hasMore && items.length > 0,
                nextOffset: offset + items.length,
              } as T,
            };
          }
          case 'search': {
            const q = String(params.query ?? '');
            const limit = Math.max(1, Math.min(50, Number(params.limit ?? 15)));
            const offset = Math.max(0, Number(params.offset ?? 0));
            const searchId = randomUuidCompat();
            const items: Array<Record<string, unknown>> = [];
            let cursor = offset;
            let more = false;
            while (items.length < limit) {
              const data = await platformPreferAuth('/search/', {
                q,
                cursor: String(cursor),
                search_id: searchId,
                from_search_id: searchId,
                search_method: 'input',
                search_type: 'track',
                search_scene: 'normal',
                scene_name: 'search',
                ab_param: '',
                last_viewed_media: {},
              });
              const groups = Array.isArray(data.result_groups)
                ? (data.result_groups as Array<Record<string, unknown>>)
                : [];
              const group = groups.find((g) => g.id === 'tracks') || groups[0];
              if (!group) break;
              const rows = Array.isArray(group.data)
                ? (group.data as Array<Record<string, unknown>>)
                : [];
              const batch = rows
                .map((r) => (r.entity as Record<string, unknown> | undefined)?.track as Record<string, unknown> | undefined)
                .filter((x): x is Record<string, unknown> => Boolean(x));
              const remaining = limit - items.length;
              for (const raw of batch.slice(0, remaining)) {
                try {
                  items.push(publicTrack(raw));
                } catch {
                  // skip malformed
                }
              }
              more = batch.length > remaining || group.has_more === true;
              if (!batch.length || !more || items.length >= limit) break;
              const next = Number(group.next_cursor);
              if (!Number.isSafeInteger(next) || next <= cursor) break;
              cursor = next;
            }
            return {
              ok: true,
              data: { items, hasMore: more && items.length > 0, nextOffset: offset + items.length } as T,
            };
          }
          case 'audio': {
            const id = String(params.id ?? '');
            const quality = (params.quality as QishuiAudioSource['quality']) || 'high';
            const data = await platformPreferAuth('/media/mget/', {
              media_list: [{ id, type: 'track' }],
              card_context: {},
            });
            const list = Array.isArray(data.media_list)
              ? (data.media_list as Array<Record<string, unknown>>)
              : [];
            const media = list.find((item) => {
              const te = item.track_entity as Record<string, Record<string, unknown>> | undefined;
              return String(item.media_id ?? te?.base_info?.id ?? '') === id;
            });
            if (!media?.track_entity) {
              throw new QishuiUniversalError('not-playable', 'Qishui did not return the track');
            }
            const audio = await resolveAudioFromTrack(
              media.track_entity as Record<string, unknown>,
              quality
            );
            return { ok: true, data: audio as T };
          }
          case 'lyrics': {
            const id = String(params.id ?? '');
            const data = await platformPreferAuth('/media/mget/', {
              media_list: [{ id, type: 'track' }],
              card_context: {},
            });
            const list = Array.isArray(data.media_list)
              ? (data.media_list as Array<Record<string, unknown>>)
              : [];
            const media = list.find((item) => {
              const te = item.track_entity as Record<string, Record<string, unknown>> | undefined;
              return String(item.media_id ?? te?.base_info?.id ?? '') === id;
            });
            const trackEntity = (media?.track_entity ?? {}) as Record<string, unknown>;
            const displayInfo = (trackEntity.display_info ?? {}) as Record<string, unknown>;
            const lyricInfo = ((displayInfo.lyric_info && typeof displayInfo.lyric_info === 'object'
              ? displayInfo.lyric_info
              : trackEntity.lyric_info) ?? {}) as Record<string, unknown>;
            return {
              ok: true,
              data: lyricInfo as T,
            };
          }
          default:
            throw new QishuiUniversalError('unsupported', `Unknown Qishui action: ${action}`);
        }
      } catch (err) {
        if (err instanceof QishuiUniversalError) {
          return {
            ok: false,
            error: {
              code: err.code,
              message: err.message,
              upstreamCode: err.upstreamCode,
              stage: err.stage,
            },
          };
        }
        return {
          ok: false,
          error: {
            code: 'invalid-response',
            message: err instanceof Error ? err.message : String(err),
          },
        };
      }
    },
  };
}
