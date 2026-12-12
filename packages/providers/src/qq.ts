// SPDX-License-Identifier: GPL-3.0-only

import {
  decodeQqQrcPayload,
  type ParsedLyrics,
  type PlayabilityState,
  type ProviderAccountStatus,
  type ProviderStreamResolution,
  type Track,
} from '@meloharbor/shared';
import { utf8ToBase64 } from './crypto-compat.js';
import type {
  LyricsFetchContext,
  MusicProvider,
  ProviderCredential,
  ProviderDailyRecommendationHit,
  ProviderPlaylistPayload,
} from './types.js';
import { providerFetchJson } from './http.js';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

function extractCookieValue(cookieHeader: string, key: string): string | null {
  const m = new RegExp(`(?:^|;\\s*)${key}=([^;]+)`).exec(cookieHeader);
  return m ? decodeURIComponent(m[1]) : null;
}

async function fetchQqJson<T>(
  url: string,
  cred: ProviderCredential | null,
  options?: { method?: 'GET' | 'POST'; jsonBody?: unknown; timeoutMs?: number }
): Promise<T> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Referer: 'https://y.qq.com/',
    Origin: 'https://y.qq.com',
  };
  if (cred?.cookieHeader) {
    headers.Cookie = cred.cookieHeader;
  }
  if (options?.jsonBody) {
    headers['Content-Type'] = 'application/json; charset=utf-8';
  }
  return providerFetchJson<T>({
    url,
    method: options?.method ?? 'GET',
    headers,
    body: options?.jsonBody ? JSON.stringify(options.jsonBody) : undefined,
    timeoutMs: options?.timeoutMs ?? 15_000,
    provider: 'qq',
  });
}

export class QQMusicProvider implements MusicProvider {
  public readonly id = 'qq' as const;
  public readonly displayName = 'QQ 音乐';
  public readonly loginUrl = 'https://y.qq.com/';
  public readonly cookieDomains = ['.y.qq.com', '.qq.com', 'y.qq.com'];
  public readonly authCookieNames = ['qm_keyst', 'qqmusic_key', 'uin'];
  public readonly desktopCapabilityNote =
    '使用用户自有 QQ 音乐账号微信/QQ 扫码网页授权（独立 Partition + Windows DPAPI 加密）；支持绿钻/超级会员权益识别与 QRC/LRC 歌词，严格遵守版权与试听边界。';

  public getExternalTrackUrl(nativeId: string): string {
    return `https://y.qq.com/n/ryqq/songDetail/${encodeURIComponent(nativeId)}`;
  }

  public async checkAccount(
    cred: ProviderCredential | null,
    accountEpoch: number
  ): Promise<ProviderAccountStatus> {
    const base: ProviderAccountStatus = {
      provider: 'qq',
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
    const qmKey =
      extractCookieValue(cred.cookieHeader, 'qm_keyst') ||
      extractCookieValue(cred.cookieHeader, 'qqmusic_key');
    const rawUin =
      extractCookieValue(cred.cookieHeader, 'uin') ||
      extractCookieValue(cred.cookieHeader, 'wxuin') ||
      extractCookieValue(cred.cookieHeader, 'p_uin') ||
      cred.userId;

    if (!qmKey || !rawUin) return base;
    const uin = rawUin.replace(/^[o0]+/i, '');

    try {
      const res = await fetchQqJson<{
        code?: number;
        data?: {
          creator?: {
            nick?: string;
            headpic?: string;
            lvinfo?: Array<{ name?: string }>;
          };
        };
      }>(
        `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?format=json&cid=205360838&userid=${encodeURIComponent(uin)}&reqfrom=1`,
        cred
      );

      if (res.code !== 0 && !res.data?.creator) {
        return {
          ...base,
          loggedIn: true,
          userId: uin,
          nickname: `QQ 音乐用户`,
          vipLabel: '已授权会话',
        };
      }

      const lvNames = (res.data?.creator?.lvinfo ?? []).map((x) => x.name ?? '').join(' ');
      const isVip = /绿钻|超级会员|vip|svip/i.test(lvNames);
      return {
        ...base,
        loggedIn: true,
        userId: uin,
        nickname: res.data?.creator?.nick || 'QQ 音乐用户',
        avatarUrl: res.data?.creator?.headpic ?? null,
        isVip,
        vipLevel: isVip ? 1 : 0,
        vipLabel: isVip ? '豪华绿钻 / SVIP' : '普通账号',
      };
    } catch (err) {
      return {
        ...base,
        loggedIn: Boolean(qmKey && uin),
        userId: uin,
        nickname: 'QQ 音乐用户',
        lastError: `权益探针网络受限：${(err as Error).message}`,
      };
    }
  }

  public async fetchUserPlaylists(cred: ProviderCredential): Promise<ProviderPlaylistPayload[]> {
    const status = await this.checkAccount(cred, 0);
    if (!status.loggedIn || !status.userId) {
      throw new Error('QQ 音乐账号未登录或会话已失效');
    }

    const res = await fetchQqJson<{
      code?: number;
      data?: {
        mymusic?: Array<{
          id?: string | number;
          title?: string;
          laypic?: string;
        }>;
        mydiss?: {
          list?: Array<{
            dissid?: string | number;
            title?: string;
            picurl?: string;
            isshow?: number;
          }>;
        };
      };
    }>(
      `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?format=json&cid=205360838&userid=${encodeURIComponent(status.userId)}&reqfrom=1`,
      cred
    );

    const rawPlaylists: Array<{ dissid: string; title: string; picurl: string | null; isPrivate: boolean }> = [];
    const seenPid = new Set<string>();

    // Include "我喜欢" favorite playlist from mymusic first
    for (const mm of res.data?.mymusic ?? []) {
      const pid = String(mm.id ?? '');
      if (pid && pid !== '0' && !seenPid.has(pid)) {
        seenPid.add(pid);
        rawPlaylists.push({
          dissid: pid,
          title: mm.title || '我喜欢（QQ 音乐）',
          picurl: mm.laypic ? mm.laypic.replace(/^http:\/\//i, 'https://') : null,
          isPrivate: true,
        });
      }
    }

    for (const item of res.data?.mydiss?.list ?? []) {
      const pid = String(item.dissid ?? '');
      if (pid && pid !== '0' && !seenPid.has(pid)) {
        seenPid.add(pid);
        rawPlaylists.push({
          dissid: pid,
          title: item.title || 'QQ 音乐歌单',
          picurl: item.picurl ? item.picurl.replace(/^http:\/\//i, 'https://') : null,
          isPrivate: Number(item.isshow ?? 1) === 0,
        });
      }
    }

    const payloads: ProviderPlaylistPayload[] = [];
    for (const pl of rawPlaylists.slice(0, 30)) {
      const tracks = await this.fetchPlaylistTracks(pl.dissid, cred);
      payloads.push({
        playlist: {
          playlistId: `qq_pl_${pl.dissid}`,
          kind: 'provider_synced',
          provider: 'qq',
          providerPlaylistId: pl.dissid,
          name: pl.title,
          description: null,
          coverOverride: pl.picurl,
          isPrivate: pl.isPrivate,
        },
        tracks,
      });
    }
    return payloads;
  }

  private async fetchPlaylistTracks(
    disstid: string,
    cred: ProviderCredential
  ): Promise<Array<Omit<Track, 'addedAt' | 'dedupeKey'>>> {
    try {
      const res = await fetchQqJson<{
        code?: number;
        cdlist?: Array<{
          songlist?: Array<{
            songmid?: string;
            mid?: string;
            songname?: string;
            name?: string;
            singer?: Array<{ name: string }>;
            albumname?: string;
            albummid?: string;
            album?: { name?: string; mid?: string };
            interval?: number;
            pay?: { payplay?: number; pay_play?: number };
            sizeflac?: number;
            file?: { size_flac?: number };
          }>;
        }>;
      }>(
        `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&disstid=${encodeURIComponent(disstid)}&format=json`,
        cred,
        { timeoutMs: 12000 }
      );

      const list = res.cdlist?.[0]?.songlist ?? [];
      return list
        .filter((s) => Boolean(s.songmid || s.mid))
        .map((s) => {
          const mid = String(s.songmid || s.mid || '');
          const payPlay = Number(s.pay?.payplay ?? s.pay?.pay_play ?? 0) === 1;
          const playability: PlayabilityState = payPlay ? 'vip_required' : 'playable';
          const albumMid = s.albummid || s.album?.mid || '';
          const cover = albumMid
            ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg`
            : null;
          const hasFlac = Number(s.sizeflac ?? s.file?.size_flac ?? 0) > 0;
          return {
            trackId: `qq:${mid}`,
            source: 'qq',
            nativeId: mid,
            filePath: null,
            contentFingerprint: null,
            title: s.songname || s.name || '未知曲目',
            artist: (s.singer ?? []).map((x) => x.name).join(' / ') || '未知歌手',
            album: s.albumname || s.album?.name || 'QQ 音乐',
            discNumber: 1,
            trackNumber: 0,
            durationMs: Math.round(Number(s.interval ?? 0) * 1000),
            audioSpec: {
              codec: hasFlac ? 'FLAC' : 'MP3',
              lossless: hasFlac,
            },
            coverCacheKey: cover,
            lyricRef: `provider:qq:${mid}`,
            playability,
            playabilityReason: payPlay ? '需 QQ 音乐豪华绿钻 / SVIP 权益' : null,
            externalUrl: this.getExternalTrackUrl(mid),
            isFavorite: false,
            folderPath: null,
            providerMeta: { songmid: mid, albumMid, remoteCoverUrl: cover },
          };
        });
    } catch {
      return [];
    }
  }

  public async fetchDailyRecommendations(
    cred: ProviderCredential,
    limit = 18
  ): Promise<ProviderDailyRecommendationHit[]> {
    if (!cred?.cookieHeader) return [];
    const maxItems = Math.max(1, Math.min(30, limit));
    const rawUin =
      extractCookieValue(cred.cookieHeader, 'uin') ||
      extractCookieValue(cred.cookieHeader, 'wxuin') ||
      extractCookieValue(cred.cookieHeader, 'p_uin') ||
      cred.userId ||
      '0';
    const uin = rawUin.replace(/^[o0]+/i, '') || '0';
    type QqDailySongShape = {
      mid?: string;
      songmid?: string;
      title?: string;
      name?: string;
      songname?: string;
      singer?: Array<{ name: string }>;
      album?: { name?: string; mid?: string };
      albumname?: string;
      albummid?: string;
      interval?: number;
      pay?: { pay_play?: number; payplay?: number };
      file?: { size_flac?: number };
      sizeflac?: number;
      id?: number;
      songid?: number;
      reason?: string;
      rcmdcontent?: string;
    };
    try {
      const res = await fetchQqJson<{
        code?: number;
        req?: {
          code?: number;
          data?: {
            v_song?: QqDailySongShape[];
            songlist?: QqDailySongShape[];
            song_list?: QqDailySongShape[];
            v_shelf?: Array<{
              v_niche?: Array<{
                v_card?: Array<{ song?: QqDailySongShape } & QqDailySongShape>;
              }>;
            }>;
          };
        };
      }>('https://u.y.qq.com/cgi-bin/musicu.fcg', cred, {
        method: 'POST',
        timeoutMs: 7_500,
        jsonBody: {
          comm: { ct: '24', cv: '0', uin },
          req: {
            module: 'music.recommend.RecommendServer',
            method: 'GetRecommendDaily',
            param: { num: maxItems },
          },
        },
      });
      const data = res.req?.data;
      const shelfSongs: QqDailySongShape[] = [];
      for (const shelf of data?.v_shelf ?? []) {
        for (const niche of shelf?.v_niche ?? []) {
          for (const card of niche?.v_card ?? []) {
            const candidate = card?.song ?? card;
            if (candidate && (candidate.mid || candidate.songmid)) {
              shelfSongs.push(candidate);
            }
          }
        }
      }
      const list = data?.v_song ?? data?.songlist ?? data?.song_list ?? shelfSongs;
      if (Array.isArray(list) && list.length > 0) {
        return list
          .filter((s) => Boolean((s?.mid || s?.songmid) && (s.title || s.name || s.songname)))
          .slice(0, maxItems)
          .map((s) => {
            const mid = String(s.mid || s.songmid || '');
            const payPlay = Number(s.pay?.pay_play ?? s.pay?.payplay ?? 0) === 1;
            const playability: PlayabilityState = payPlay ? 'vip_required' : 'playable';
            const albumMid = s.album?.mid || s.albummid || '';
            const cover = albumMid
              ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg`
              : null;
            const rawSec = Number(s.interval ?? 0);
            const durationMs = Number.isFinite(rawSec) && rawSec > 0 ? Math.round(rawSec * 1000) : 0;
            const hasFlac = Number(s.file?.size_flac ?? s.sizeflac ?? 0) > 0;
            return {
              track: {
                trackId: `qq:${mid}`,
                source: 'qq' as const,
                nativeId: mid,
                filePath: null,
                contentFingerprint: null,
                title: s.title || s.name || s.songname || '未知曲目',
                artist: (s.singer ?? []).map((x) => x.name).filter(Boolean).join(' / ') || '未知歌手',
                album: s.album?.name || s.albumname || 'QQ 音乐',
                discNumber: 1,
                trackNumber: 0,
                durationMs,
                audioSpec: {
                  codec: hasFlac ? 'FLAC' : 'MP3',
                  lossless: hasFlac,
                },
                coverCacheKey: cover,
                lyricRef: `provider:qq:${mid}`,
                playability,
                playabilityReason: payPlay ? '需 QQ 音乐豪华绿钻 / SVIP 权益' : null,
                externalUrl: this.getExternalTrackUrl(mid),
                isFavorite: false,
                folderPath: null,
                providerMeta: {
                  songmid: mid,
                  songId: s.id ?? s.songid,
                  albumMid,
                  remoteCoverUrl: cover,
                },
              },
              reasonText: (s.reason || s.rcmdcontent || '').trim() || 'QQ 音乐每日精选',
            };
          });
      }
    } catch {
      // Non-fatal; gateway artist-discovery fallback still runs seamlessly
    }
    return [];
  }

  public async searchTracks(
    query: string,
    cred: ProviderCredential | null,
    limit = 20
  ): Promise<Array<Omit<Track, 'addedAt' | 'dedupeKey'>>> {
    try {
      const res = await fetchQqJson<{
        code?: number;
        req?: {
          data?: {
            body?: {
              song?: {
                list?: Array<{
                  mid: string;
                  title: string;
                  singer?: Array<{ name: string }>;
                  album?: { name?: string; mid?: string };
                  interval?: number;
                  pay?: { pay_play?: number };
                  file?: { size_flac?: number };
                }>;
              };
            };
          };
        };
      }>('https://u.y.qq.com/cgi-bin/musicu.fcg', cred, {
        method: 'POST',
        jsonBody: {
          req: {
            module: 'music.search.SearchCgiService',
            method: 'DoSearchForQQMusicDesktop',
            param: {
              query,
              num_per_page: limit,
              page_num: 1,
              search_type: 0,
            },
          },
        },
      });

      const list = res.req?.data?.body?.song?.list ?? [];
      if (list.length > 0) {
        return list.map((s) => {
          const payPlay = Number(s.pay?.pay_play ?? 0) === 1;
          const playability: PlayabilityState = payPlay ? 'vip_required' : 'playable';
          const albumMid = s.album?.mid;
          const numericId = (s as { id?: number }).id;
          return {
            trackId: `qq:${s.mid}`,
            source: 'qq',
            nativeId: s.mid,
            filePath: null,
            contentFingerprint: null,
            title: s.title || '未知曲目',
            artist: (s.singer ?? []).map((x) => x.name).join(' / ') || '未知歌手',
            album: s.album?.name || 'QQ 音乐',
            discNumber: 1,
            trackNumber: 0,
            durationMs: Math.round(Number(s.interval ?? 0) * 1000),
            audioSpec: {
              codec: (s.file?.size_flac ?? 0) > 0 ? 'FLAC' : 'MP3',
              lossless: (s.file?.size_flac ?? 0) > 0,
            },
            coverCacheKey: albumMid
              ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg`
              : null,
            lyricRef: `provider:qq:${s.mid}`,
            playability,
            playabilityReason: payPlay ? '需 QQ 音乐豪华绿钻 / SVIP 权益' : null,
            externalUrl: this.getExternalTrackUrl(s.mid),
            isFavorite: false,
            folderPath: null,
            providerMeta: { songmid: s.mid, songId: numericId, albumMid },
          };
        });
      }

      // Unauthenticated / anonymous fallback: official client_search_cp works 100% without QQ login
      // and provides exact songmid, numeric songid, singer, album, and duration (interval).
      const legacy = await fetchQqJson<{
        code?: number;
        data?: {
          song?: {
            list?: Array<{
              songid?: number;
              songmid?: string;
              songname?: string;
              singer?: Array<{ name?: string }>;
              albumname?: string;
              albummid?: string;
              interval?: number;
              pay?: { payplay?: number };
              sizeflac?: number;
            }>;
          };
        };
      }>(
        `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?p=1&n=${Math.max(1, Math.min(30, limit))}&w=${encodeURIComponent(query)}&format=json`,
        cred,
        { timeoutMs: 8000 }
      );
      const legacyList = legacy.data?.song?.list ?? [];
      return legacyList
        .filter((s) => Boolean(s.songmid))
        .map((s) => {
          const mid = String(s.songmid);
          const payPlay = Number(s.pay?.payplay ?? 0) === 1;
          const playability: PlayabilityState = payPlay ? 'vip_required' : 'playable';
          const albumMid = s.albummid;
          return {
            trackId: `qq:${mid}`,
            source: 'qq',
            nativeId: mid,
            filePath: null,
            contentFingerprint: null,
            title: s.songname || '未知曲目',
            artist: (s.singer ?? []).map((x) => x.name).filter(Boolean).join(' / ') || '未知歌手',
            album: s.albumname || 'QQ 音乐',
            discNumber: 1,
            trackNumber: 0,
            durationMs: Math.round(Number(s.interval ?? 0) * 1000),
            audioSpec: {
              codec: Number(s.sizeflac ?? 0) > 0 ? 'FLAC' : 'MP3',
              lossless: Number(s.sizeflac ?? 0) > 0,
            },
            coverCacheKey: albumMid
              ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg`
              : null,
            lyricRef: `provider:qq:${mid}`,
            playability,
            playabilityReason: payPlay ? '需 QQ 音乐豪华绿钻 / SVIP 权益' : null,
            externalUrl: this.getExternalTrackUrl(mid),
            isFavorite: false,
            folderPath: null,
            providerMeta: { songmid: mid, songId: s.songid, albumMid },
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
    const uin =
      (cred?.cookieHeader && extractCookieValue(cred.cookieHeader, 'uin'))?.replace(/^[o0]+/i, '') ||
      '0';
    const pref = String(meta?.preferredQuality || 'max');
    const filenameCandidates: string[] =
      pref === 'standard'
        ? [`M500${nativeId}.mp3`]
        : pref === 'high'
          ? [`M800${nativeId}.mp3`, `M500${nativeId}.mp3`]
          : [`F000${nativeId}.flac`, `M800${nativeId}.mp3`, `M500${nativeId}.mp3`];

    try {
      let info: { purl?: string; trybegin?: number; tryend?: number } | undefined;
      let sip = 'https://ws.stream.qqmusic.qq.com/';
      let usedFilename = '';

      for (const fname of [...filenameCandidates, '']) {
        const param: Record<string, unknown> = {
          guid: '10000',
          songmid: [nativeId],
          songtype: [0],
          uin,
          loginflag: cred?.cookieHeader ? 1 : 0,
          platform: '20',
        };
        if (fname) {
          param.filename = [fname];
        }
        const res = await fetchQqJson<{
          code?: number;
          req_0?: {
            data?: {
              sip?: string[];
              midurlinfo?: Array<{
                purl?: string;
                trybegin?: number;
                tryend?: number;
              }>;
            };
          };
        }>('https://u.y.qq.com/cgi-bin/musicu.fcg', cred, {
          method: 'POST',
          jsonBody: {
            req_0: {
              module: 'vkey.GetVkeyServer',
              method: 'CgiGetVkey',
              param,
            },
          },
        });
        const candidate = res.req_0?.data?.midurlinfo?.[0];
        if (res.req_0?.data?.sip?.[0]) sip = res.req_0.data.sip[0];
        if (candidate?.purl) {
          info = candidate;
          usedFilename = fname;
          break;
        }
      }
      if (!info?.purl) {
        return {
          trackId: `qq:${nativeId}`,
          provider: 'qq',
          url: null,
          playability: 'vip_required',
          reason: '需 QQ 音乐绿钻 / 超级会员权益或受版权限制',
          externalUrl,
          isTrial: false,
        };
      }

      const fullUrl = `${sip.replace(/^http:\/\//i, 'https://')}${info.purl}`;
      if (info.tryend && info.tryend > (info.trybegin ?? 0)) {
        return {
          trackId: `qq:${nativeId}`,
          provider: 'qq',
          url: fullUrl,
          playability: 'trial_only',
          reason: '平台仅开放试听片段（需豪华绿钻整曲权益）',
          externalUrl,
          isTrial: true,
          trialDurationMs: Math.max(30_000, info.tryend - (info.trybegin ?? 0)),
        };
      }

      const isFlac = usedFilename.startsWith('F000') || /\.flac(\?|$)/i.test(fullUrl);
      const isMp3 = /\.mp3(\?|$)/i.test(fullUrl);
      return {
        trackId: `qq:${nativeId}`,
        provider: 'qq',
        url: fullUrl,
        playability: 'playable',
        externalUrl,
        isTrial: false,
        audioSpec: {
          codec: isFlac ? 'FLAC' : isMp3 ? 'MP3' : 'M4A',
          bitrate: isFlac ? 960000 : usedFilename.startsWith('M800') ? 320000 : 128000,
          lossless: isFlac,
        },
        expiresAt: Date.now() + 15 * 60 * 1000,
      };
    } catch (err) {
      return {
        trackId: `qq:${nativeId}`,
        provider: 'qq',
        url: null,
        playability: 'unavailable',
        reason: `QQ 音乐音源请求失败：${(err as Error).message}`,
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
    // 1. Primary: Official QQ Music verbatim QRC endpoint (`music.musichallSong.PlayLyricInfo.GetPlayLyricInfo`)
    try {
      const songNameB64 = context?.title ? utf8ToBase64(context.title.trim()) : '';
      const singerNameB64 =
        context?.artist && context.artist.trim() && context.artist.trim() !== '未知歌手'
          ? utf8ToBase64(context.artist.trim())
          : '';
      const albumNameB64 = context?.album ? utf8ToBase64(context.album.trim()) : '';
      const qrcRes = await fetchQqJson<{
        req_0?: {
          code?: number;
          data?: {
            lyric?: string;
            trans?: string;
            roma?: string;
          };
        };
      }>('https://u.y.qq.com/cgi-bin/musicu.fcg', cred, {
        method: 'POST',
        jsonBody: {
          comm: { ct: '19', cv: '1859', uin: '0' },
          req_0: {
            module: 'music.musichallSong.PlayLyricInfo',
            method: 'GetPlayLyricInfo',
            param: {
              ...(typeof context?.meta?.songId === 'number' && context.meta.songId > 0
                ? { songID: context.meta.songId }
                : {}),
              songMID: nativeId,
              songName: songNameB64,
              singerName: singerNameB64,
              albumName: albumNameB64,
              crypt: 1,
              qrc: 1,
              qrc_t: 0,
              trans: 1,
              trans_t: 0,
              roma: 1,
              roma_t: 0,
              type: 0,
              interval: context?.durationMs ? Math.round(context.durationMs / 1000) : 0,
            },
          },
        },
        timeoutMs: 8000,
      });

      const qrcData = qrcRes.req_0?.data;
      if (qrcData?.lyric) {
        const decodedPrimary = decodeQqQrcPayload(qrcData.lyric);
        if (decodedPrimary && decodedPrimary.trim()) {
          const isQrcVerbatim = /^\[\d+,\d+\].*?\(\d+,\d+\)/m.test(decodedPrimary);
          const decodedTrans = qrcData.trans ? decodeQqQrcPayload(qrcData.trans) : null;
          const decodedRoma = qrcData.roma ? decodeQqQrcPayload(qrcData.roma) : null;
          return {
            format: isQrcVerbatim ? 'qrc' : 'lrc',
            offsetMs: 0,
            lines: [],
            sourceLabel: isQrcVerbatim ? 'QQ 音乐逐字歌词 (QRC)' : 'QQ 音乐歌词',
            raw: JSON.stringify({
              primary: decodedPrimary,
              translation: decodedTrans || null,
              romaji: decodedRoma || null,
              hintFormat: isQrcVerbatim ? 'qrc' : 'lrc',
            }),
          };
        }
      }
    } catch {
      // Smoothly fall back to legacy line-level LRC endpoint
    }

    // 2. Fallback: Legacy line-level LRC endpoint
    try {
      const res = await fetchQqJson<{
        lyric?: string;
        trans?: string;
      }>(
        `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(nativeId)}&format=json&nobase64=1`,
        cred
      );
      if (!res.lyric) return null;
      return {
        format: 'lrc',
        offsetMs: 0,
        lines: [],
        sourceLabel: 'QQ 音乐歌词',
        raw: JSON.stringify({
          primary: res.lyric,
          translation: res.trans ?? null,
          hintFormat: 'lrc',
        }),
      };
    } catch {
      return null;
    }
  }
}
