// SPDX-License-Identifier: GPL-3.0-only

import {
  buildQishuiQueryString,
  buildQishuiTicketGuardHeadersAsync,
  createQishuiDeviceId,
  createQishuiUniversalApi as createQishuiApi,
  isQishuiDeviceId,
  type QishuiApi,
  type QishuiAudioSource,
  type QishuiSession,
  type QishuiSessionStore,
} from './qishui-universal.js';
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
import { createProviderCompatibleFetch, providerFetchJson } from './http.js';

const TRUSTED_QISHUI_MEDIA_HOSTS = [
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

const QUALITY_LEVEL_MAP: Record<string, QishuiAudioSource['quality']> = {
  medium: 'standard',
  higher: 'high',
  highest: 'high',
  lossless: 'lossless',
  hi_res: 'hires',
};
const QUALITY_RANK: Record<QishuiAudioSource['quality'], number> = {
  standard: 0,
  high: 1,
  lossless: 2,
  hires: 3,
};

interface CachedPlaintextVariant {
  plainUrl?: string;
  plainQuality?: QishuiAudioSource['quality'];
  plainBitrate?: number;
  urlPlayerInfo?: string;
  expireAtMs?: number;
  clipStartMs?: number;
}

interface CachedQishuiPlayerDescriptor {
  trackId: string;
  titleNorm: string;
  artistNorm: string;
  rawTitle: string;
  durationMs: number;
  capturedAtMs: number;
  full?: CachedPlaintextVariant;
  preview?: CachedPlaintextVariant;
}

function extractVersionKind(title: string): string {
  const s = (title || '').toLowerCase();
  const tags: string[] = [];
  if (/\bdj\b|慢摇|混音|remix|电音/.test(s)) tags.push('dj');
  if (/\blive\b|现场|演唱会/.test(s)) tags.push('live');
  if (/\bcover\b|翻唱/.test(s)) tags.push('cover');
  if (/伴奏|纯音乐|instrumental|off\s*vocal/.test(s)) tags.push('inst');
  if (/变速|加速|降调|sped\s*up|slowed/.test(s)) tags.push('speed');
  return tags.join('+');
}

function normalizeMatchText(s: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/[\s\-_·.,，。！？!?:：()（）[\]【】'"`~]/g, '')
    .trim();
}

function validateTrustedQishuiHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return null;
    if (u.port && u.port !== '443' && u.port !== '80') return null;
    const host = u.hostname.toLowerCase();
    const ok = TRUSTED_QISHUI_MEDIA_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
    if (!ok) return null;
    if (u.protocol === 'http:') {
      u.protocol = 'https:';
      if (u.port === '80') u.port = '';
    }
    return u.href;
  } catch {
    return null;
  }
}

function isEncryptedStreamEntry(item: Record<string, unknown>): boolean {
  const encInfo = item.encrypt_info as Record<string, unknown> | undefined;
  return Boolean(
    encInfo?.encrypt ||
      encInfo?.spade_a ||
      item.PlayAuth ||
      Number(item.Encrypt || 0)
  );
}

function extractPlaintextVariant(
  variantObj: Record<string, unknown> | undefined
): CachedPlaintextVariant | undefined {
  if (!variantObj || typeof variantObj !== 'object') return undefined;
  const info = variantObj.video_model_info as Record<string, unknown> | undefined;
  if (!info || typeof info !== 'object') return undefined;

  const out: CachedPlaintextVariant = {};
  const rawExpire = Number(info.expire_at ?? 0);
  if (Number.isFinite(rawExpire) && rawExpire > 1e9) {
    out.expireAtMs = rawExpire > 1e12 ? rawExpire : rawExpire * 1000;
  }

  const durObj = variantObj.duration as Record<string, unknown> | undefined;
  const clipStartMs = Number(durObj?.start_ms ?? 0);
  if (Number.isFinite(clipStartMs) && clipStartMs > 0) {
    out.clipStartMs = clipStartMs;
  }

  // Strictly extract ONLY plaintext unencrypted candidates from video_model (never touch encrypted items or keys!)
  if (info.video_model) {
    try {
      const model = (
        typeof info.video_model === 'string' ? JSON.parse(info.video_model) : info.video_model
      ) as { video_list?: Array<Record<string, unknown>> };
      const bestCandidates: Array<{ url: string; quality: QishuiAudioSource['quality']; bitrate: number }> = [];
      for (const item of model.video_list ?? []) {
        if (!item || typeof item !== 'object' || isEncryptedStreamEntry(item)) continue;
        const trusted =
          validateTrustedQishuiHttpsUrl(item.main_url) ||
          validateTrustedQishuiHttpsUrl(item.backup_url);
        if (!trusted) continue;
        const meta = (item.video_meta as Record<string, unknown> | undefined) ?? {};
        const q = QUALITY_LEVEL_MAP[String(meta.quality ?? '')] ?? 'standard';
        const br = Number(meta.bitrate ?? 0);
        bestCandidates.push({ url: trusted, quality: q, bitrate: br });
      }
      bestCandidates.sort(
        (a, b) => QUALITY_RANK[b.quality] - QUALITY_RANK[a.quality] || b.bitrate - a.bitrate
      );
      if (bestCandidates[0]) {
        out.plainUrl = bestCandidates[0].url;
        out.plainQuality = bestCandidates[0].quality;
        out.plainBitrate = bestCandidates[0].bitrate;
      }
    } catch {
      // Ignore malformed video_model
    }
  }

  const playInfoUrl = validateTrustedQishuiHttpsUrl(info.url_player_info);
  if (playInfoUrl) {
    out.urlPlayerInfo = playInfoUrl;
  }

  return out.plainUrl || out.urlPlayerInfo ? out : undefined;
}

const QISHUI_CAR_PREFIX = '/api/luna/v1/platform';
const QISHUI_CAR_UA = 'LunaOpenSDK/1.0.10';

function buildQishuiCarQueryString(deviceId: string): string {
  return buildQishuiQueryString(deviceId);
}

async function buildQishuiTicketGuardHeaders(
  session: QishuiSession,
  apiPath: string
): Promise<Record<string, string> | null> {
  return buildQishuiTicketGuardHeadersAsync(session, apiPath);
}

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

function mapQishuiCarTrack(
  raw: Record<string, unknown>,
  playlistContext?: { playlistId: string; playlistOwnerId: string }
): Omit<Track, 'addedAt' | 'dedupeKey'> | null {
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
    (Array.isArray(related.artist_links) ? related.artist_links : null) ??
    (Array.isArray(related.artists) ? related.artists : null) ??
    (Array.isArray(base.artists) ? base.artists : null) ??
    (Array.isArray(raw.artists) ? raw.artists : null) ??
    [];
  const artist =
    (artistsRaw as Array<Record<string, unknown>>)
      .map((a) => String(a?.name ?? a?.simple_display_name ?? a?.artist_name ?? '').trim())
      .filter(Boolean)
      .join(' / ') ||
    String(base.artist_name ?? raw.artist_name ?? '未知歌手');

  const albumObj =
    (related.album_link && typeof related.album_link === 'object'
      ? (related.album_link as Record<string, unknown>)
      : null) ??
    (related.album && typeof related.album === 'object'
      ? (related.album as Record<string, unknown>)
      : null) ??
    (base.album && typeof base.album === 'object' ? (base.album as Record<string, unknown>) : null) ??
    (raw.album && typeof raw.album === 'object' ? (raw.album as Record<string, unknown>) : null);
  const album = String(albumObj?.name ?? base.album_name ?? raw.album_name ?? '汽水音乐').trim() || '汽水音乐';

  const rawDur = Number(base.duration_ms ?? base.duration ?? raw.duration_ms ?? raw.duration ?? 0);
  const durationMs = rawDur > 0 && rawDur < 3600 ? rawDur * 1000 : rawDur;

  const cover =
    pickImageUrl(display.cover_url) ||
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
      ...(playlistContext
        ? {
            playlistId: playlistContext.playlistId,
            playlistOwnerId: playlistContext.playlistOwnerId,
          }
        : {}),
    },
  };
}

export function extractQishuiLyricsBundle(
  lyricInfo: Record<string, unknown>
): { primary: string; translation?: string | null; hintFormat: ParsedLyrics['format'] } | null {
  const lyricObj =
    lyricInfo.lyric_entity && typeof lyricInfo.lyric_entity === 'object'
      ? (lyricInfo.lyric_entity as Record<string, unknown>)
      : lyricInfo.lyric && typeof lyricInfo.lyric === 'object'
        ? (lyricInfo.lyric as Record<string, unknown>)
        : lyricInfo;

  // Priority 1: Explicit KRC verbatim lyrics (highest precision)
  const rawKrc =
    (typeof lyricObj.krc === 'string' && lyricObj.krc.trim()) ||
    (typeof lyricInfo.krc === 'string' && lyricInfo.krc.trim()) ||
    '';

  // Priority 2: Structured Qishui car-API sentences[].words[] (preserve EVERY word's exact startMs & endMs as YRC!)
  const sentencesSrc = Array.isArray(lyricInfo.sentences)
    ? lyricInfo.sentences
    : Array.isArray(lyricObj.sentences)
      ? lyricObj.sentences
      : null;
  let structuredVerbatimYrc = '';
  let structuredPlainLrc = '';
  if (sentencesSrc && sentencesSrc.length > 0) {
    const yrcLines: string[] = [];
    const lrcLines: string[] = [];
    let hasAnyVerbatimWords = false;
    for (let si = 0; si < sentencesSrc.length; si++) {
      const s = sentencesSrc[si] as Record<string, unknown>;
      const text = String(s.text ?? '').trim();
      const startMs = Math.max(0, Math.round(Number(s.startMs ?? s.start_ms ?? s.start ?? 0)));
      const rawEnd = Number(s.endMs ?? s.end_ms ?? s.end ?? 0);
      const rawDur = Number(s.durationMs ?? s.duration_ms ?? s.duration ?? 0);
      const wordsArr = Array.isArray(s.words) ? (s.words as Array<Record<string, unknown>>) : [];
      if (!text && wordsArr.length === 0) continue;

      if (wordsArr.length > 0) {
        hasAnyVerbatimWords = true;
        const wordTokens: string[] = [];
        let maxWordEnd = startMs + 100;
        for (let wi = 0; wi < wordsArr.length; wi++) {
          const w = wordsArr[wi];
          const wText = String(w.text ?? '');
          const wStart = Math.max(0, Math.round(Number(w.startMs ?? w.start_ms ?? w.start ?? startMs)));
          const wRawEnd = Number(w.endMs ?? w.end_ms ?? w.end ?? 0);
          const wRawDur = Number(w.durationMs ?? w.duration_ms ?? w.duration ?? 0);
          const nextWStart =
            wi + 1 < wordsArr.length
              ? Number(wordsArr[wi + 1].startMs ?? wordsArr[wi + 1].start_ms ?? wordsArr[wi + 1].start ?? 0)
              : 0;
          const wEnd =
            wRawEnd > wStart
              ? Math.round(wRawEnd)
              : wRawDur > 0
                ? Math.round(wStart + wRawDur)
                : nextWStart > wStart
                  ? Math.round(nextWStart)
                  : rawEnd > wStart
                    ? Math.round(rawEnd)
                    : wStart + 280;
          const wDur = Math.max(10, wEnd - wStart);
          if (wStart + wDur > maxWordEnd) maxWordEnd = wStart + wDur;
          wordTokens.push(`(${wStart},${wDur},0)${wText}`);
        }
        const lineEnd =
          rawEnd > startMs
            ? Math.max(Math.round(rawEnd), maxWordEnd)
            : rawDur > 0
              ? Math.max(Math.round(startMs + rawDur), maxWordEnd)
              : maxWordEnd;
        const lineDur = Math.max(100, lineEnd - startMs);
        yrcLines.push(`[${startMs},${lineDur}]${wordTokens.join('')}`);
      } else if (text) {
        lrcLines.push(`[${formatMsAsLrcStamp(startMs)}]${text}`);
      }
    }
    if (hasAnyVerbatimWords && yrcLines.length > 0) {
      structuredVerbatimYrc = yrcLines.join('\n');
    } else if (lrcLines.length > 0) {
      structuredPlainLrc = lrcLines.join('\n');
    }
  }

  // Priority 3: content field (may itself be KRC / YRC / enhanced LRC `<mm:ss.xx>` or plain LRC)
  const rawContent =
    (typeof lyricObj.content === 'string' && lyricObj.content.trim()) ||
    (typeof lyricInfo.content === 'string' && lyricInfo.content.trim()) ||
    '';

  // Priority 4: plain lrc field
  const rawLrc =
    (typeof lyricObj.lrc === 'string' && lyricObj.lrc.trim()) ||
    (typeof lyricInfo.lrc === 'string' && lyricInfo.lrc.trim()) ||
    '';

  const isVerbatimContent = (s: string) =>
    /^\[\d+,\d+\]<\d+,\d+,\d+>/m.test(s) ||
    /^\[\d+,\d+\]\(\d+,\d+,\d+\)/m.test(s) ||
    /<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/.test(s);

  let primary = '';
  if (rawKrc) {
    primary = rawKrc;
  } else if (structuredVerbatimYrc) {
    primary = structuredVerbatimYrc;
  } else if (rawContent && isVerbatimContent(rawContent)) {
    primary = rawContent;
  } else if (rawContent) {
    primary = rawContent;
  } else if (rawLrc) {
    primary = rawLrc;
  } else if (structuredPlainLrc) {
    primary = structuredPlainLrc;
  }

  let translation: string | null = null;
  const transObj = lyricInfo.lang_translations ?? lyricInfo.translations ?? lyricObj.translations;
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
 * observes plaintext unencrypted `player_info` returned by official playlist/search endpoints
 * whenever `/media/mget/` omits `player_info`, never decrypts DRM audio, and honestly labels previews.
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

  // In-memory observer caches for plaintext playback descriptors & lyrics from official /playlist/detail/ and /search/ responses
  private readonly plaintextPlayerCache = new Map<string, CachedQishuiPlayerDescriptor>();
  private readonly lyricInfoCache = new Map<string, Record<string, unknown>>();
  private readonly resolvedAliasIdMap = new Map<string, string>();
  private readonly trackClipStartMs = new Map<string, number>();

  private harvestTrackEntity(raw: unknown): void {
    if (!raw || typeof raw !== 'object') return;
    const obj = raw as Record<string, unknown>;
    const ent = obj.entity as Record<string, unknown> | undefined;
    const entMedia = ent?.media as Record<string, unknown> | undefined;
    const entity =
      (obj.track_entity as Record<string, unknown> | undefined) ??
      (obj.track as Record<string, unknown> | undefined) ??
      (ent?.track_entity as Record<string, unknown> | undefined) ??
      (ent?.track as Record<string, unknown> | undefined) ??
      (entMedia?.track_entity as Record<string, unknown> | undefined) ??
      (entMedia?.track as Record<string, unknown> | undefined) ??
      (obj.base_info ? obj : undefined);

    if (!entity || typeof entity !== 'object') return;
    const base = entity.base_info as Record<string, unknown> | undefined;
    const id = String(base?.id ?? entity.id ?? '').trim();
    if (!id || !/^\d{1,30}$/.test(id)) return;

    const display = entity.display_info as Record<string, unknown> | undefined;
    if (display?.lyric_info && typeof display.lyric_info === 'object') {
      if (this.lyricInfoCache.size > 600) {
        const firstKey = this.lyricInfoCache.keys().next().value;
        if (firstKey) this.lyricInfoCache.delete(firstKey);
      }
      this.lyricInfoCache.set(id, display.lyric_info as Record<string, unknown>);
    }

    const player = entity.player_info as Record<string, unknown> | undefined;
    if (player && typeof player === 'object') {
      const full = extractPlaintextVariant(player.full as Record<string, unknown> | undefined);
      const preview = extractPlaintextVariant(player.preview as Record<string, unknown> | undefined);
      if (full || preview) {
        const related = (entity.related_info as Record<string, unknown> | undefined) ?? {};
        const artistsArr = Array.isArray(related.artist_links)
          ? (related.artist_links as Array<Record<string, unknown>>)
          : Array.isArray(related.artists)
            ? (related.artists as Array<Record<string, unknown>>)
            : [];
        const artistStr = artistsArr.map((a) => String(a?.name ?? '')).join(' ');
        if (this.plaintextPlayerCache.size > 1500) {
          const firstKey = this.plaintextPlayerCache.keys().next().value;
          if (firstKey) this.plaintextPlayerCache.delete(firstKey);
        }
        const rawDur = Number(base?.duration_ms ?? base?.duration ?? entity.duration_ms ?? 0);
        const durationMs = rawDur > 0 && rawDur < 3600 ? rawDur * 1000 : Math.max(0, rawDur);
        const rawTitle = String(base?.name ?? '');
        this.plaintextPlayerCache.set(id, {
          trackId: id,
          titleNorm: normalizeMatchText(rawTitle),
          artistNorm: normalizeMatchText(artistStr),
          rawTitle,
          durationMs,
          capturedAtMs: Date.now(),
          full,
          preview,
        });
      }
    }
  }

  private observeQishuiApiResponse(url: string, responseText: string): void {
    if (
      !url.includes('/playlist/detail/') &&
      !url.includes('/search/') &&
      !url.includes('/media/mget/') &&
      !url.includes('/feed/song-tab/')
    ) {
      return;
    }
    try {
      const parsed = JSON.parse(responseText) as { data?: Record<string, unknown> };
      const data = parsed?.data;
      if (!data || typeof data !== 'object') return;

      if (Array.isArray(data.media_entities)) {
        for (const item of data.media_entities) this.harvestTrackEntity(item);
      }
      if (Array.isArray(data.media_list)) {
        for (const item of data.media_list) this.harvestTrackEntity(item);
      }
      if (Array.isArray(data.items)) {
        for (const item of data.items) this.harvestTrackEntity(item);
      }
      if (Array.isArray(data.result_groups)) {
        for (const group of data.result_groups as Array<Record<string, unknown>>) {
          if (Array.isArray(group?.data)) {
            for (const row of group.data) this.harvestTrackEntity(row);
          }
        }
      }
    } catch {
      // Non-JSON or malformed payload — safely ignore
    }
  }

  private createObservingFetch(): typeof globalThis.fetch {
    const baseFetch = createProviderCompatibleFetch('qishui');
    return (async (input: string | URL | { url: string }, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const res = await baseFetch(input as unknown as Parameters<typeof globalThis.fetch>[0], init);
      if (res.ok) {
        const text = await res.text();
        this.observeQishuiApiResponse(url, text);
        return {
          ok: res.ok,
          status: res.status,
          statusText: res.statusText,
          headers: res.headers,
          text: async () => text,
          json: async () => JSON.parse(text),
        } as unknown as Response;
      }
      return res;
    }) as typeof globalThis.fetch;
  }

  private async resolvePlaintextVariant(
    variant: CachedPlaintextVariant | undefined,
    isPreview: boolean
  ): Promise<QishuiAudioSource | null> {
    if (!variant) return null;
    const now = Date.now();
    if (variant.expireAtMs && variant.expireAtMs < now + 15_000) {
      return null;
    }

    if (variant.plainUrl) {
      return {
        url: variant.plainUrl,
        quality: variant.plainQuality ?? 'standard',
        fetchedAt: now,
        expiresAt: variant.expireAtMs,
        preview: isPreview,
        clipStartMs: isPreview ? variant.clipStartMs : undefined,
      };
    }

    if (variant.urlPlayerInfo) {
      try {
        const data = await providerFetchJson<{
          Result?: { Data?: { PlayInfoList?: Array<Record<string, unknown>> } };
          data?: { PlayInfoList?: Array<Record<string, unknown>> };
          PlayInfoList?: Array<Record<string, unknown>>;
        }>({
          url: variant.urlPlayerInfo,
          method: 'GET',
          headers: { 'User-Agent': 'LunaOpenSDK/1.0.10' },
          provider: 'qishui',
          credentials: 'omit',
          timeoutMs: 14_000,
        });
        const list =
          data.Result?.Data?.PlayInfoList ?? data.data?.PlayInfoList ?? data.PlayInfoList ?? [];
        const candidates: Array<{ url: string; quality: QishuiAudioSource['quality']; bitrate: number }> = [];
        for (const item of list) {
          if (!item || typeof item !== 'object' || isEncryptedStreamEntry(item)) continue;
          const trusted =
            validateTrustedQishuiHttpsUrl(item.MainPlayUrl) ||
            validateTrustedQishuiHttpsUrl(item.BackupPlayUrl);
          if (!trusted) continue;
          const q = QUALITY_LEVEL_MAP[String(item.Quality ?? '')] ?? 'standard';
          const br = Number(item.Bitrate ?? 0);
          candidates.push({ url: trusted, quality: q, bitrate: br });
        }
        candidates.sort(
          (a, b) => QUALITY_RANK[b.quality] - QUALITY_RANK[a.quality] || b.bitrate - a.bitrate
        );
        if (candidates[0]) {
          return {
            url: candidates[0].url,
            quality: candidates[0].quality,
            fetchedAt: now,
            expiresAt: variant.expireAtMs ?? now + 15 * 60 * 1000,
            preview: isPreview,
            clipStartMs: isPreview ? variant.clipStartMs : undefined,
          };
        }
      } catch {
        // Unable to fetch plaintext play info
      }
    }
    return null;
  }

  private async resolveFromDescriptor(
    desc: CachedQishuiPlayerDescriptor | undefined
  ): Promise<QishuiAudioSource | null> {
    if (!desc) return null;
    if (Date.now() - desc.capturedAtMs > 25 * 60 * 1000) return null;
    const full = await this.resolvePlaintextVariant(desc.full, false);
    if (full) return full;
    const preview = await this.resolvePlaintextVariant(desc.preview, true);
    if (preview) return preview;
    return null;
  }

  private toStreamResolution(nativeId: string, source: QishuiAudioSource): ProviderStreamResolution {
    const externalUrl = this.getExternalTrackUrl(nativeId);
    const isTrial = Boolean(source.preview);
    if (isTrial && source.clipStartMs && source.clipStartMs > 0) {
      this.trackClipStartMs.set(nativeId, Math.round(source.clipStartMs));
    } else {
      this.trackClipStartMs.delete(nativeId);
    }
    const bitrate =
      source.quality === 'lossless' || source.quality === 'hires'
        ? 900_000
        : source.quality === 'high'
          ? 320_000
          : 128_000;
    return {
      trackId: `qishui:${nativeId}`,
      provider: 'qishui',
      url: source.url,
      playability: isTrial ? 'trial_only' : 'playable',
      reason: isTrial ? '该曲目当前仅返回汽水试听片段（完整版权或 VIP 需在汽水官方打开）' : undefined,
      externalUrl,
      isTrial,
      audioSpec: {
        codec: source.quality === 'lossless' || source.quality === 'hires' ? 'FLAC' : 'AAC',
        bitrate,
        lossless: source.quality === 'lossless' || source.quality === 'hires',
      },
      expiresAt: source.expiresAt ?? Date.now() + 15 * 60 * 1000,
    };
  }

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
        fetch: this.createObservingFetch(),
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
      fetch: this.createObservingFetch(),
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

      if (!client.sessions.get()) {
        return {
          ...base,
          lastError: '汽水音乐授权已失效，请点击「登录」重新扫码授权',
        };
      }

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
          const mapped = mapQishuiCarTrack(item, { playlistId: pid, playlistOwnerId: ownerId });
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
    cred: ProviderCredential | null,
    meta?: Record<string, unknown> | null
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

    const authClient = this.getAuthenticatedClient(cred);
    const api = authClient?.api ?? this.getGuestApi();
    const activeSession = authClient?.sessions.get() ?? null;

    // 0. If user is logged into Qishui via QR, query /media/mget/ WITH their own authenticated ticket-guard
    // credentials first so Qishui VIP accounts receive full plaintext streams instead of guest previews!
    if (activeSession) {
      try {
        const guardHeaders = await buildQishuiTicketGuardHeaders(activeSession, '/media/mget/');
        if (guardHeaders) {
          const mgetUrl = `https://open.douyin.com${QISHUI_CAR_PREFIX}/media/mget/?${buildQishuiCarQueryString(activeSession.deviceId)}`;
          const mgetJson = await providerFetchJson<{
            err_no?: number;
            data?: { media_list?: Array<Record<string, unknown>> };
          }>({
            url: mgetUrl,
            method: 'POST',
            headers: guardHeaders,
            body: JSON.stringify({
              media_list: [{ id: nativeId, type: 'track' }],
              card_context: {},
              common_params: { user_id: activeSession.userId },
            }),
            provider: 'qishui',
            credentials: 'omit',
            timeoutMs: 14_000,
          });
          if (!mgetJson.err_no && Array.isArray(mgetJson.data?.media_list)) {
            for (const item of mgetJson.data.media_list) {
              this.harvestTrackEntity(item);
            }
            const authDesc = this.plaintextPlayerCache.get(nativeId);
            const authFull = await this.resolvePlaintextVariant(authDesc?.full, false);
            if (authFull) {
              return this.toStreamResolution(nativeId, authFull);
            }
          }
        }
      } catch {
        // Fall through to standard resolution cleanly
      }
    }

    // 1. Primary official qishui-music-api audio resolution (/media/mget/)
    let primaryErrMsg = '';
    let primaryErrCode = '';
    try {
      const pref = String(meta?.preferredQuality || 'max');
      const reqQuality =
        pref === 'standard' ? 'standard' : pref === 'high' ? 'high' : 'lossless';
      const res = await api.request<QishuiAudioSource>('audio', {
        id: nativeId,
        quality: reqQuality,
      });
      if (res.ok && res.data?.url) {
        return this.toStreamResolution(nativeId, res.data);
      }
      if (!res.ok) {
        primaryErrCode = res.error.code;
        primaryErrMsg = res.error.message;
      }
    } catch {
      // Proceed to plaintext playlist/search observer recovery
    }

    // 2. Observer cache hit from recent /playlist/detail/ or /search/ (strictly plaintext unencrypted streams only!)
    const cachedSource = await this.resolveFromDescriptor(this.plaintextPlayerCache.get(nativeId));
    if (cachedSource) {
      return this.toStreamResolution(nativeId, cachedSource);
    }

    // 3. Fresh recovery on restart / cache expiry: refresh originating playlist page if known
    const plId = typeof meta?.playlistId === 'string' ? meta.playlistId.trim() : '';
    const plOwner = typeof meta?.playlistOwnerId === 'string' ? meta.playlistOwnerId.trim() : '';
    if (plId && /^\d{1,30}$/.test(plId) && this.getAuthenticatedClient(cred)) {
      let off = 0;
      for (let page = 0; page < 6; page++) {
        const plRes = await api.request<{ items?: unknown[]; hasMore?: boolean; nextOffset?: number }>(
          'playlist_tracks',
          {
            id: plId,
            ownerId: /^\d{1,30}$/.test(plOwner) ? plOwner : undefined,
            limit: 100,
            offset: off,
          }
        );
        const afterPl = await this.resolveFromDescriptor(this.plaintextPlayerCache.get(nativeId));
        if (afterPl) {
          return this.toStreamResolution(nativeId, afterPl);
        }
        if (!plRes.ok || !plRes.data?.hasMore || !plRes.data.items?.length) break;
        off = plRes.data.nextOffset ?? off + plRes.data.items.length;
      }
    }

    // 4. Fresh recovery via official /search/ endpoint (returns plaintext player_info even when /media/mget/ returns risk_result=2!)
    const title = typeof meta?.title === 'string' ? meta.title.trim() : '';
    const artist = typeof meta?.artist === 'string' ? meta.artist.trim() : '';
    const wantDurationMs = typeof meta?.durationMs === 'number' && meta.durationMs > 0 ? meta.durationMs : 0;
    if (title) {
      const strippedTitle = title.replace(/[（(【\[][^）)\]】]*[）)\]】]/g, '').trim();
      const queries = Array.from(
        new Set(
          [`${title} ${artist}`.trim(), title, strippedTitle].filter((q) => q.length > 0)
        )
      );
      const wantTitleNorm = normalizeMatchText(title);
      const wantStrippedNorm = normalizeMatchText(strippedTitle);
      const wantArtistNorm = normalizeMatchText(artist);
      const wantVersionKind = extractVersionKind(title);

      for (const q of queries) {
        const sr = await api.request<{ items?: Array<Record<string, unknown>> }>('search', {
          query: q,
          limit: 15,
          offset: 0,
        });
        if (!sr.ok) continue;

        // Exact nativeId match first!
        const exactMatch = await this.resolveFromDescriptor(this.plaintextPlayerCache.get(nativeId));
        if (exactMatch) {
          this.resolvedAliasIdMap.delete(nativeId);
          return this.toStreamResolution(nativeId, exactMatch);
        }

        // Strict same-song & same-version fallback (prevents DJ/Cover/Live audio vs original lyrics mismatch!)
        for (const item of sr.data?.items ?? []) {
          const candId = String(item.id ?? '');
          const desc = this.plaintextPlayerCache.get(candId);
          if (!desc || !desc.titleNorm) continue;
          const candVersionKind = extractVersionKind(desc.rawTitle);
          if (candVersionKind !== wantVersionKind) continue;
          if (wantDurationMs > 10_000 && desc.durationMs > 10_000) {
            if (Math.abs(desc.durationMs - wantDurationMs) > 7_000) continue;
          }
          const titleOk =
            desc.titleNorm === wantTitleNorm ||
            (wantStrippedNorm.length >= 2 && desc.titleNorm === wantStrippedNorm);
          const artistOk =
            !wantArtistNorm ||
            wantArtistNorm === '未知歌手' ||
            (Boolean(desc.artistNorm) &&
              (desc.artistNorm === wantArtistNorm ||
                desc.artistNorm.includes(wantArtistNorm.slice(0, 3)) ||
                wantArtistNorm.includes(desc.artistNorm.slice(0, 3))));
          if (titleOk && artistOk) {
            const matchedSource = await this.resolveFromDescriptor(desc);
            if (matchedSource) {
              this.resolvedAliasIdMap.set(nativeId, candId);
              return this.toStreamResolution(nativeId, matchedSource);
            }
          }
        }
      }
    }

    const isProtected = primaryErrCode === 'unsupported';
    return {
      trackId: `qishui:${nativeId}`,
      provider: 'qishui',
      url: null,
      playability: isProtected ? 'vip_required' : 'unavailable',
      reason: isProtected
        ? '汽水音乐仅提供受 DRM 保护音频流（Aurune 遵守合规边界不破解加密），可点击外链在汽水官方打开'
        : primaryErrMsg
          ? `汽水音频解析暂不可用（${primaryErrMsg}），可点击外链在汽水官方打开`
          : '汽水音乐暂未返回可播放音频流，可点击外链在汽水音乐官方打开',
      externalUrl,
      isTrial: false,
    };
  }

  public async fetchLyrics(
    nativeId: string,
    cred: ProviderCredential | null,
    context?: LyricsFetchContext
  ): Promise<ParsedLyrics | null> {
    if (!/^\d{1,30}$/.test(nativeId)) return null;
    const actualId = this.resolvedAliasIdMap.get(nativeId) ?? nativeId;
    const api = this.getAuthenticatedClient(cred)?.api ?? this.getGuestApi();

    const clipStart = this.trackClipStartMs.get(nativeId) ?? 0;
    const toParsed = (rawObj: Record<string, unknown> | undefined): ParsedLyrics | null => {
      if (!rawObj || typeof rawObj !== 'object') return null;
      const bundle = extractQishuiLyricsBundle(rawObj);
      if (!bundle) return null;
      return {
        format: bundle.hintFormat,
        offsetMs: 0,
        ...(clipStart > 0 ? { audioClipStartMs: clipStart } : {}),
        lines: [],
        sourceLabel: '汽水音乐歌词',
        raw: JSON.stringify(bundle),
      };
    };

    // 1. Exact-ID in-memory lyric_info already harvested from /playlist/detail/ or /search/
    const immediate = toParsed(this.lyricInfoCache.get(actualId));
    if (immediate) return immediate;

    // 2. Direct /media/mget/ lyrics lookup (now reads display_info.lyric_info cleanly!)
    try {
      const res = await api.request<Record<string, unknown>>('lyrics', { id: actualId });
      if (res.ok && res.data && typeof res.data === 'object') {
        const direct = toParsed(res.data);
        if (direct) return direct;
      }
    } catch {
      // Fallback to playlist/search harvest
    }

    // 3. Refresh originating playlist page if known to harvest exact nativeId lyric_info
    const meta = (context?.meta ?? null) as Record<string, unknown> | null;
    const plId = typeof meta?.playlistId === 'string' ? meta.playlistId.trim() : '';
    const plOwner = typeof meta?.playlistOwnerId === 'string' ? meta.playlistOwnerId.trim() : '';
    if (plId && /^\d{1,30}$/.test(plId) && this.getAuthenticatedClient(cred)) {
      let off = 0;
      for (let page = 0; page < 4; page++) {
        const plRes = await api
          .request<{ items?: unknown[]; hasMore?: boolean; nextOffset?: number }>('playlist_tracks', {
            id: plId,
            ownerId: /^\d{1,30}$/.test(plOwner) ? plOwner : undefined,
            limit: 100,
            offset: off,
          })
          .catch(() => null);
        const harvested = toParsed(this.lyricInfoCache.get(actualId));
        if (harvested) return harvested;
        if (!plRes?.ok || !plRes.data?.hasMore || !plRes.data.items?.length) break;
        off = plRes.data.nextOffset ?? off + plRes.data.items.length;
      }
    }

    // 4. Exact-ID search harvest (strictly matches actualId ONLY — never attaches another song's lyrics!)
    if (context?.title) {
      await api
        .request('search', {
          query: `${context.title} ${context.artist ?? ''}`.trim(),
          limit: 10,
          offset: 0,
        })
        .catch(() => {});
      const searched = toParsed(this.lyricInfoCache.get(actualId));
      if (searched) return searched;
    }

    return null;
  }
}
