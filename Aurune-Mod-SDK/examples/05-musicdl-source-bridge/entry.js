// SPDX-License-Identifier: Apache-2.0
import { defineAuruneMod, ui } from '@aurune/mod-sdk';

const SOURCE_PRESETS = {
  cn_mainstream: {
    label: '华语主流',
    sources: [
      'NeteaseMusicClient',
      'QQMusicClient',
      'KugouMusicClient',
      'KuwoMusicClient',
      'MiguMusicClient',
      'BilibiliMusicClient',
    ],
  },
  cn_extended: {
    label: '华语全量',
    sources: [
      'NeteaseMusicClient',
      'QQMusicClient',
      'KugouMusicClient',
      'KuwoMusicClient',
      'MiguMusicClient',
      'QianqianMusicClient',
      'QishuiMusicClient',
      'BilibiliMusicClient',
      'StreetVoiceMusicClient',
    ],
  },
  global_hifi: {
    label: '海外流媒/无损',
    sources: [
      'YouTubeMusicClient',
      'SoundCloudMusicClient',
      'QobuzMusicClient',
      'TidalMusicClient',
      'AppleMusicClient',
      'SpotifyMusicClient',
      'JooxMusicClient',
    ],
  },
  audiobooks: {
    label: '有声书/电台',
    sources: [
      'XimalayaMusicClient',
      'LanrenMusicClient',
      'LizhiMusicClient',
      'QingtingMusicClient',
    ],
  },
};

const SOURCE_LABELS = {
  NeteaseMusicClient: '网易云',
  QQMusicClient: 'QQ音乐',
  KugouMusicClient: '酷狗',
  KuwoMusicClient: '酷我',
  MiguMusicClient: '咪咕',
  QianqianMusicClient: '千千静听',
  QishuiMusicClient: '汽水音乐',
  BilibiliMusicClient: 'Bilibili',
  StreetVoiceMusicClient: '街声',
  XimalayaMusicClient: '喜马拉雅',
  LanrenMusicClient: '懒人听书',
  LizhiMusicClient: '荔枝FM',
  QingtingMusicClient: '蜻蜓FM',
  JooxMusicClient: 'JOOX',
  TidalMusicClient: 'TIDAL',
  YouTubeMusicClient: 'YouTube',
  AppleMusicClient: 'Apple Music',
  SpotifyMusicClient: 'Spotify',
  QobuzMusicClient: 'Qobuz',
  SoundCloudMusicClient: 'SoundCloud',
};

let queryText = '';
let selectedSources = SOURCE_PRESETS.cn_mainstream.sources.slice();
let searchResults = [];
let loading = false;
let bridgeOnline = false;
let bridgeVersion = '未连接';
let availableCount = 0;
let lastError = '';

function getBridgeBase(ctx) {
  const cfgPort = Number(ctx && ctx.config && ctx.config.port);
  const port = Number.isInteger(cfgPort) && cfgPort >= 1024 && cfgPort <= 65535 ? cfgPort : 28419;
  return 'http://127.0.0.1:' + port;
}

function getLimitPerSource(ctx) {
  const raw = Number(ctx && ctx.config && ctx.config.searchLimitPerSource);
  return Number.isFinite(raw) ? Math.max(1, Math.min(15, Math.round(raw))) : 5;
}

function shouldPreferProxy(ctx) {
  if (ctx && ctx.config && typeof ctx.config.preferProxyStream === 'boolean') {
    return ctx.config.preferProxyStream;
  }
  return true;
}

function parseSourcesCsv(raw) {
  return String(raw || '')
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function formatSourceSummary(sources) {
  if (!sources || sources.length === 0) return '未选择平台';
  return sources.map((id) => SOURCE_LABELS[id] || id.replace(/MusicClient$/, '')).join(' · ');
}

function normalizeCandidate(item, baseUrl, preferProxy) {
  const id = String(item.id || '');
  const sourceLabel = item.sourceLabel || SOURCE_LABELS[item.source] || item.source || 'musicdl';
  const ext = String(item.codec || item.ext || 'MP3').toUpperCase();
  const lossless = Boolean(item.lossless || /^(FLAC|WAV|APE|ALAC|DSF)$/.test(ext));
  const proxyUrl = baseUrl + '/api/stream?id=' + encodeURIComponent(id);
  const directHttps =
    typeof item.directUrl === 'string' && item.directUrl.startsWith('https://') ? item.directUrl : '';
  const streamUrl = preferProxy ? proxyUrl : directHttps || proxyUrl;
  const coverUrl =
    typeof item.coverProxyUrl === 'string' && item.coverProxyUrl
      ? item.coverProxyUrl
      : typeof item.coverUrl === 'string' && item.coverUrl.startsWith('https://')
        ? item.coverUrl
        : undefined;

  return {
    id,
    title: String(item.title || '未命名曲目'),
    artist: String(item.artist || '未知歌手') + ' [' + sourceLabel + ']',
    album: String(item.album || sourceLabel),
    durationMs: Math.max(0, Number(item.durationMs) || 0),
    coverUrl,
    streamUrl,
    lossless,
    codec: ext,
  };
}

async function checkBridgeHealth(ctx) {
  const base = getBridgeBase(ctx);
  try {
    const resp = await ctx.net.fetch(base + '/api/health', { timeoutMs: 4000 });
    if (!resp.ok) {
      bridgeOnline = false;
      bridgeVersion = 'HTTP ' + resp.status;
      lastError = resp.error || '桥接响应异常';
      return false;
    }
    const data = JSON.parse(resp.bodyText);
    bridgeOnline = Boolean(data && data.ok);
    bridgeVersion = data && data.musicdlVersion ? 'musicdl v' + data.musicdlVersion : '已就绪';
    availableCount = Array.isArray(data && data.availableSources) ? data.availableSources.length : 0;
    lastError = data && data.warning ? String(data.warning) : '';
    return bridgeOnline;
  } catch (err) {
    bridgeOnline = false;
    bridgeVersion = '未启动';
    lastError = String(err instanceof Error ? err.message : err);
    return false;
  }
}

async function runBridgeSearch(ctx, keyword) {
  const q = String(keyword || '').trim();
  if (!q) return [];
  const base = getBridgeBase(ctx);
  const activeSources = selectedSources.length > 0 ? selectedSources : SOURCE_PRESETS.cn_mainstream.sources;
  const limit = getLimitPerSource(ctx);
  const url =
    base +
    '/api/search?q=' +
    encodeURIComponent(q) +
    '&sources=' +
    encodeURIComponent(activeSources.join(',')) +
    '&limit=' +
    encodeURIComponent(String(limit));

  const resp = await ctx.net.fetch(url, { timeoutMs: 22000 });
  if (!resp.ok) {
    throw new Error(resp.error || '桥接服务未启动或检索失败（HTTP ' + resp.status + '）');
  }
  const parsed = JSON.parse(resp.bodyText);
  if (!parsed || !Array.isArray(parsed.tracks)) {
    throw new Error((parsed && parsed.error) || '桥接返回格式异常');
  }
  bridgeOnline = true;
  const preferProxy = shouldPreferProxy(ctx);
  return parsed.tracks.map((item) => normalizeCandidate(item, base, preferProxy));
}

async function renderPage(ctx) {
  const base = getBridgeBase(ctx);
  const listItems = searchResults.map((item) => ({
    id: item.id,
    title: item.title,
    subtitle: item.artist + (item.album ? ' · ' + item.album : ''),
    badge: (item.lossless ? '无损 ' : '') + (item.codec || 'STREAM'),
    actionId: 'import-one',
    payload: item.id,
  }));

  const statusTone = bridgeOnline ? 'success' : 'warn';
  const statusText = bridgeOnline
    ? '桥接在线 · ' + bridgeVersion + (availableCount > 0 ? '（' + availableCount + ' 个平台可用）' : '')
    : '桥接未连接（请先运行 bridge/start-bridge.bat 或 python musicdl_bridge.py）';

  await ctx.ui.updateSlot(
    'nav.page',
    ui.card(
      {
        title: 'Musicdl 多平台聚合音源中心',
        subtitle: '驱动引擎：CharlesPikachu/musicdl · 本机回环隔离代理 ' + base,
        badge: loading ? '聚合检索中…' : bridgeOnline ? '在线' : '待启动',
      },
      [
        ui.row([
          ui.badge(statusText, statusTone),
          ui.button('检测桥接状态', 'check-health', { variant: 'ghost', icon: 'refresh', size: 'sm' }),
        ]),
        lastError ? ui.text('诊断信息：' + lastError, 'muted') : ui.text('当前已选平台：' + formatSourceSummary(selectedSources), 'muted'),
        ui.row([
          ui.button('华语主流', 'preset-cn_mainstream', { variant: 'default', size: 'sm' }),
          ui.button('华语全量', 'preset-cn_extended', { variant: 'default', size: 'sm' }),
          ui.button('海外/无损', 'preset-global_hifi', { variant: 'default', size: 'sm' }),
          ui.button('有声电台', 'preset-audiobooks', { variant: 'default', size: 'sm' }),
        ]),
        ui.divider(),
        ui.input(queryText, 'update-query', {
          label: '聚合搜索全网曲目（同步生效于曲库页「扩展 Mod 数据源」搜索与播放）',
          placeholder: '输入歌名、歌手或专辑名，例如：许嵩 宿敌',
          submitActionId: 'run-search',
        }),
        ui.row([
          ui.button('全网聚合搜索', 'run-search', { variant: 'gold', icon: 'search', disabled: loading }),
          ui.button('使用当前播放曲名', 'fill-current', { variant: 'ghost', icon: 'music' }),
          ui.button('全部导入歌单', 'import-all', {
            variant: 'active',
            icon: 'sparkles',
            disabled: searchResults.length === 0,
          }),
        ]),
        ui.divider(),
        ui.list(
          listItems,
          '在曲库页右侧「扩展 Mod 数据源」选择本 Mod 可直接搜索并点击播放；在此处点击条目可一键导入至「Musicdl 聚合」歌单。'
        ),
      ]
    ),
    'Musicdl 音源'
  );
}

export default defineAuruneMod({
  async onActivate(ctx) {
    const saved = await ctx.storage.get('selectedSources');
    if (Array.isArray(saved) && saved.length > 0) {
      selectedSources = saved.map(String);
    } else if (ctx.config && ctx.config.enabledSources) {
      const parsed = parseSourcesCsv(ctx.config.enabledSources);
      if (parsed.length > 0) selectedSources = parsed;
    }
    ctx.events.on('config:changed', async () => {
      if (ctx.config && ctx.config.enabledSources) {
        const parsed = parseSourcesCsv(ctx.config.enabledSources);
        if (parsed.length > 0) {
          selectedSources = parsed;
          await ctx.storage.set('selectedSources', selectedSources);
        }
      }
      await checkBridgeHealth(ctx);
      await renderPage(ctx);
    });
    await checkBridgeHealth(ctx);
    await renderPage(ctx);
  },

  async onConfigChanged(ctx) {
    if (ctx.config && ctx.config.enabledSources) {
      const parsed = parseSourcesCsv(ctx.config.enabledSources);
      if (parsed.length > 0) {
        selectedSources = parsed;
        await ctx.storage.set('selectedSources', selectedSources);
      }
    }
    await checkBridgeHealth(ctx);
    await renderPage(ctx);
  },

  async onAction(ctx, { actionId, payload }) {
    if (actionId === 'update-query') {
      queryText = String(payload || '');
      await renderPage(ctx);
      return;
    }

    if (actionId === 'check-health') {
      const ok = await checkBridgeHealth(ctx);
      await ctx.ui.toast(
        ok ? 'Musicdl 本地桥接连接正常（' + bridgeVersion + '）' : '未检测到本地桥接，请先启动 musicdl_bridge.py',
        ok ? 'success' : 'warn'
      );
      await renderPage(ctx);
      return;
    }

    if (actionId.startsWith('preset-')) {
      const key = actionId.slice('preset-'.length);
      const preset = SOURCE_PRESETS[key];
      if (preset) {
        selectedSources = preset.sources.slice();
        await ctx.storage.set('selectedSources', selectedSources);
        await ctx.ui.toast('已切换音源组：' + preset.label + '（' + selectedSources.length + ' 个平台）', 'info');
        await renderPage(ctx);
      }
      return;
    }

    if (actionId === 'fill-current') {
      const ps = await ctx.player.getState();
      if (ps && ps.track) {
        queryText = ps.track.title + (ps.track.artist ? ' ' + ps.track.artist : '');
        await renderPage(ctx);
      } else {
        await ctx.ui.toast('当前没有正在播放的曲目', 'warn');
      }
      return;
    }

    if (actionId === 'run-search') {
      const q = queryText.trim();
      if (!q) {
        await ctx.ui.toast('请先输入搜索关键词', 'warn');
        return;
      }
      loading = true;
      lastError = '';
      await renderPage(ctx);
      try {
        searchResults = await runBridgeSearch(ctx, q);
        await ctx.ui.toast('Musicdl 返回 ' + searchResults.length + ' 首候选曲目', searchResults.length > 0 ? 'success' : 'info');
      } catch (err) {
        lastError = String(err instanceof Error ? err.message : err);
        await ctx.ui.toast('检索失败：' + lastError, 'warn');
      } finally {
        loading = false;
        await renderPage(ctx);
      }
      return;
    }

    if (actionId === 'import-one') {
      const hit = searchResults.find((x) => x.id === String(payload || ''));
      if (!hit) return;
      const res = await ctx.library.importTracks('Musicdl 聚合', [hit]);
      await ctx.ui.toast('已导入《' + hit.title + '》（共 ' + (res && res.imported ? res.imported : 1) + ' 首），可在曲库页直接播放', 'success');
      return;
    }

    if (actionId === 'import-all' && searchResults.length > 0) {
      const res = await ctx.library.importTracks('Musicdl 聚合', searchResults);
      await ctx.ui.toast('已批量导入 ' + (res && res.imported ? res.imported : searchResults.length) + ' 首曲目至「Musicdl 聚合」', 'success');
    }
  },

  sourceProvider: {
    async searchTracks(ctx, keyword) {
      const list = await runBridgeSearch(ctx, keyword);
      searchResults = list;
      return list;
    },

    async resolveStream(ctx, trackId) {
      const id = String(trackId || '').trim();
      if (!id) return null;
      const base = getBridgeBase(ctx);
      const preferProxy = shouldPreferProxy(ctx);
      const url =
        base +
        '/api/resolve?id=' +
        encodeURIComponent(id) +
        '&proxy=' +
        (preferProxy ? '1' : '0');
      const resp = await ctx.net.fetch(url, { timeoutMs: 12000 });
      if (!resp.ok) return null;
      const data = JSON.parse(resp.bodyText);
      if (preferProxy && data && typeof data.proxyUrl === 'string' && data.proxyUrl) {
        return data.proxyUrl;
      }
      if (data && typeof data.streamUrl === 'string' && data.streamUrl) {
        return data.streamUrl;
      }
      return null;
    },
  },

  lyricsProvider: {
    async search(ctx, query) {
      const title = String((query && query.title) || '').trim();
      const artist = String((query && query.artist) || '')
        .replace(/\s*\[[^\]]+\]\s*$/, '')
        .trim();
      if (!title) return null;
      const base = getBridgeBase(ctx);
      const url =
        base +
        '/api/lyrics?title=' +
        encodeURIComponent(title) +
        '&artist=' +
        encodeURIComponent(artist);
      const resp = await ctx.net.fetch(url, { timeoutMs: 8000 });
      if (!resp.ok) return null;
      const data = JSON.parse(resp.bodyText);
      if (!data || !data.lrcText) return null;
      return {
        lrcText: String(data.lrcText),
        sourceLabel: String(data.sourceLabel || 'Mod · Musicdl'),
      };
    },
  },
});
