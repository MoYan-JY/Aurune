// SPDX-License-Identifier: Apache-2.0
import { defineAuruneMod, ui } from '@aurune/mod-sdk';

const SOURCE_PRESETS = {
  cn_mainstream: {
    label: '华语主流',
    sources: [
      'KuwoMusicClient',
      'BodianMusicClient',
      'MiguMusicClient',
      'BilibiliMusicClient',
      'NeteaseMusicClient',
      'QQMusicClient',
      'KugouMusicClient',
    ],
  },
  cn_extended: {
    label: '华语全量',
    sources: [
      'KuwoMusicClient',
      'BodianMusicClient',
      'MiguMusicClient',
      'BilibiliMusicClient',
      'NeteaseMusicClient',
      'QQMusicClient',
      'KugouMusicClient',
      'QianqianMusicClient',
      'SodaMusicClient',
      'StreetVoiceMusicClient',
    ],
  },
  global_hifi: {
    label: '海外/无损',
    sources: [
      'YouTubeMusicClient',
      'SoundCloudMusicClient',
      'QobuzMusicClient',
      'TIDALMusicClient',
      'AppleMusicClient',
      'SpotifyMusicClient',
      'JooxMusicClient',
    ],
  },
  audiobooks: {
    label: '有声电台',
    sources: [
      'XimalayaMusicClient',
      'LRTSMusicClient',
      'LizhiMusicClient',
      'QingtingMusicClient',
    ],
  },
};

const SOURCE_LABELS = {
  KuwoMusicClient: '酷我',
  BodianMusicClient: '波点',
  MiguMusicClient: '咪咕',
  BilibiliMusicClient: 'Bilibili',
  NeteaseMusicClient: '网易云',
  QQMusicClient: 'QQ音乐',
  KugouMusicClient: '酷狗',
  QianqianMusicClient: '千千静听',
  SodaMusicClient: '汽水音乐',
  QishuiMusicClient: '汽水音乐',
  StreetVoiceMusicClient: '街声',
  XimalayaMusicClient: '喜马拉雅',
  LRTSMusicClient: '懒人听书',
  LanrenMusicClient: '懒人听书',
  LizhiMusicClient: '荔枝FM',
  QingtingMusicClient: '蜻蜓FM',
  JooxMusicClient: 'JOOX',
  TIDALMusicClient: 'TIDAL',
  TidalMusicClient: 'TIDAL',
  YouTubeMusicClient: 'YouTube',
  AppleMusicClient: 'Apple Music',
  SpotifyMusicClient: 'Spotify',
  QobuzMusicClient: 'Qobuz',
  SoundCloudMusicClient: 'SoundCloud',
};

let queryText = '';
let activePresetKey = 'cn_mainstream';
let selectedSources = SOURCE_PRESETS.cn_mainstream.sources.slice();
let searchResults = [];
let loading = false;
let bridgeOnline = false;
let bridgeVersion = '未连接';
let availableCount = 0;
let lastError = '';
let activeBridgePort = null;
let hostPlatform = 'desktop';
let companionState = '';
let companionMessage = '';
let companionErrorCode = '';

function isDesktopHost(platform) {
  return platform === 'desktop' || platform === 'win32' || platform === 'darwin' || platform === 'linux';
}

function isInstallingOrStartingState(state) {
  return state === 'installing' || state === 'installing_runtime' || state === 'starting';
}

function isRawNetworkFailure(msg) {
  return /^(?:fetch failed|failed to fetch|networkerror|econnrefused|load failed|本地桥接服务未连接)/i.test(
    String(msg || '').trim()
  );
}

function formatBridgeOfflineError(rawErr, port) {
  const raw = String(rawErr || '').trim();
  if (
    companionMessage &&
    (companionState === 'error' || isInstallingOrStartingState(companionState))
  ) {
    return companionMessage;
  }
  if (!raw || isRawNetworkFailure(raw)) {
    if (isDesktopHost(hostPlatform)) {
      if (companionErrorCode === 'missing_python' || companionErrorCode === 'incompatible_python') {
        return '未检测到兼容的 Python 3.10–3.14 环境，请在「设置 → 桌面与 AI → Mod 插件中心」点击「一键安装独立 Python」或「手动指定路径」';
      }
      return (
        '本地桥接服务未就绪（127.0.0.1:' +
        port +
        '），请确认已安装 Python 3.10–3.14（推荐 3.12）并在 Mod 设置中点击「一键安装」或「重启后台」'
      );
    }
    return '本地桥接服务未连接（127.0.0.1:' + port + '），请在本机运行 python bridge/musicdl_bridge.py --port ' + port;
  }
  return raw;
}

function getAllowedPorts(ctx) {
  const ports = ctx && ctx.manifest && Array.isArray(ctx.manifest.localBridgePorts)
    ? ctx.manifest.localBridgePorts.filter((p) => Number.isInteger(p) && p >= 1024 && p <= 65535)
    : [28419];
  return ports.length > 0 ? ports : [28419];
}

function getBridgePort(ctx) {
  const allowed = getAllowedPorts(ctx);
  if (Number.isInteger(activeBridgePort) && allowed.includes(activeBridgePort)) {
    return activeBridgePort;
  }
  const cfgPort = Number(ctx && ctx.config && ctx.config.port);
  if (Number.isInteger(cfgPort) && allowed.includes(cfgPort)) {
    return cfgPort;
  }
  return allowed[0];
}

function getBridgeBase(ctx) {
  return 'http://127.0.0.1:' + getBridgePort(ctx);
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

function cleanArtistName(raw) {
  return String(raw || '')
    .replace(/\s*\[[^\]]+\]\s*$/, '')
    .trim();
}

function extractSourceHint(candidate) {
  if (!candidate || typeof candidate !== 'object') return '';
  if (typeof candidate.sourceLabel === 'string' && candidate.sourceLabel.trim()) {
    return candidate.sourceLabel.trim();
  }
  const artistRaw = typeof candidate.artist === 'string' ? candidate.artist : '';
  const m = artistRaw.match(/\s*\[([^\]]+)\]\s*$/);
  return m && m[1] ? m[1].trim() : '';
}

async function waitForBridgeReady(ctx, maxWaitMs) {
  if (bridgeOnline) return true;
  const deadline = Date.now() + Math.max(500, Number(maxWaitMs) || 3000);
  const allowedPorts = getAllowedPorts(ctx);
  while (Date.now() < deadline) {
    if (await checkBridgeHealth(ctx)) return true;
    // Probe fallback declared localBridgePorts in case companion supervisor auto-healed to a backup port
    for (const p of allowedPorts) {
      if (p === getBridgePort(ctx)) continue;
      if (Date.now() >= deadline) break;
      try {
        const resp = await ctx.net.fetch('http://127.0.0.1:' + p + '/api/health', { timeoutMs: 1200 });
        if (resp.ok) {
          const data = JSON.parse(resp.bodyText);
          if (
            data &&
            data.ok &&
            (data.service === 'aurune-musicdl-bridge' || data.modId === 'musicdl-source-bridge')
          ) {
            activeBridgePort = p;
            bridgeOnline = true;
            bridgeVersion = data.musicdlVersion ? 'musicdl v' + data.musicdlVersion : '已就绪';
            availableCount = Array.isArray(data.availableSources) ? data.availableSources.length : 0;
            lastError = '';
            return true;
          }
        }
      } catch {
        // try next port
      }
    }
    const left = deadline - Date.now();
    if (left <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(350, left)));
  }
  return false;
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
    typeof item.coverUrl === 'string' && item.coverUrl.startsWith('https://')
      ? item.coverUrl
      : typeof item.coverProxyUrl === 'string' && item.coverProxyUrl
        ? item.coverProxyUrl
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
    sourceLabel,
    modName: 'Musicdl',
    modBadge: 'Musicdl · ' + sourceLabel,
    favorite: true,
  };
}

async function checkBridgeHealth(ctx) {
  const base = getBridgeBase(ctx);
  const port = getBridgePort(ctx);
  try {
    const resp = await ctx.net.fetch(base + '/api/health', { timeoutMs: 4000 });
    if (!resp.ok) {
      bridgeOnline = false;
      bridgeVersion = resp.status > 0 ? 'HTTP ' + resp.status : '未启动';
      lastError = formatBridgeOfflineError(resp.error || '桥接响应异常', port);
      return false;
    }
    const data = JSON.parse(resp.bodyText);
    bridgeOnline = Boolean(data && data.ok);
    bridgeVersion = data && data.musicdlVersion ? 'musicdl v' + data.musicdlVersion : '已就绪';
    availableCount = Array.isArray(data && data.availableSources) ? data.availableSources.length : 0;
    if (bridgeOnline) {
      companionState = 'running';
      companionMessage = '';
      companionErrorCode = '';
    }
    lastError = data && data.warning ? String(data.warning) : '';
    return bridgeOnline;
  } catch (err) {
    bridgeOnline = false;
    bridgeVersion = '未启动';
    lastError = formatBridgeOfflineError(err instanceof Error ? err.message : err, port);
    return false;
  }
}

async function runBridgeSearch(ctx, keyword, limitOverride, budgetOverride) {
  const q = String(keyword || '').trim();
  if (!q) return [];
  const base = getBridgeBase(ctx);
  const port = getBridgePort(ctx);
  const activeSources = selectedSources.length > 0 ? selectedSources : SOURCE_PRESETS.cn_mainstream.sources;
  const limit = Number.isFinite(limitOverride) ? limitOverride : getLimitPerSource(ctx);
  const budgetParam = Number.isFinite(budgetOverride)
    ? '&budget=' + encodeURIComponent(String(budgetOverride))
    : '';
  const url =
    base +
    '/api/search?q=' +
    encodeURIComponent(q) +
    '&sources=' +
    encodeURIComponent(activeSources.join(',')) +
    '&limit=' +
    encodeURIComponent(String(limit)) +
    budgetParam;

  const fetchTimeout = Number.isFinite(budgetOverride)
    ? Math.max(8000, Math.min(20000, Math.round(budgetOverride * 1000) + 3500))
    : 22000;
  const resp = await ctx.net.fetch(url, { timeoutMs: fetchTimeout });
  if (!resp.ok) {
    bridgeOnline = false;
    const msg = formatBridgeOfflineError(
      resp.error || (resp.status > 0 ? '桥接服务检索失败（HTTP ' + resp.status + '）' : ''),
      port
    );
    lastError = msg;
    throw new Error(msg);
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
  const port = getBridgePort(ctx);
  const base = getBridgeBase(ctx);
  const listItems = searchResults.map((item) => ({
    id: item.id,
    title: item.title,
    subtitle: item.artist + (item.album ? ' · ' + item.album : ''),
    badge: (item.lossless ? '无损 ' : '') + (item.codec || 'STREAM'),
    thumbnailUrl: item.coverUrl,
    actions: [
      { label: '播放', actionId: 'play-one', payload: item.id, variant: 'gold', icon: 'play' },
      { label: '下一首', actionId: 'enqueue-one', payload: item.id, variant: 'ghost' },
      { label: '收藏', actionId: 'import-one', payload: item.id, variant: 'default', icon: 'heart' },
    ],
  }));

  const statusTone = bridgeOnline ? 'success' : 'warn';
  const offlineHint = isInstallingOrStartingState(companionState)
    ? companionMessage || '正在后台准备独立运行环境并启动桥接服务…'
    : isDesktopHost(hostPlatform)
      ? companionErrorCode === 'missing_python' || companionErrorCode === 'incompatible_python'
        ? '未检测到兼容的 Python 3.10–3.14 运行环境，请在「设置 → 桌面与 AI → Mod 插件中心」点击「一键安装独立 Python」或「手动指定路径」'
        : '桥接未就绪（桌面端启用 Mod 后由 Aurune 自动在后台启动；若未安装 Python 3.10–3.14，可在 Mod 插件中心一键安装独立环境）'
      : '桥接未就绪（Web / 移动端请在本机运行 python bridge/musicdl_bridge.py --port ' + port + '）';
  const statusText = bridgeOnline
    ? '桥接在线 · ' + bridgeVersion + (availableCount > 0 ? '（' + availableCount + ' 个平台可用）' : '')
    : offlineHint;

  const tabItems = Object.keys(SOURCE_PRESETS).map((key) => ({
    id: key,
    label: SOURCE_PRESETS[key].label,
  }));

  await ctx.ui.updateSlot(
    'nav.page',
    ui.card(
      {
        title: 'Musicdl 多平台聚合音源中心',
        subtitle: '驱动引擎：CharlesPikachu/musicdl · 本机回环隔离代理 ' + base,
        badge: loading ? '聚合检索中…' : bridgeOnline ? '在线 :' + port : '待启动',
      },
      [
        ui.row([
          ui.badge(statusText, statusTone),
          ui.button('检测桥接状态', 'check-health', { variant: 'ghost', icon: 'refresh', size: 'sm' }),
        ]),
        lastError
          ? ui.text('诊断信息：' + lastError, 'muted')
          : ui.text('当前已选平台：' + formatSourceSummary(selectedSources), 'muted'),
        ui.tabs(tabItems, activePresetKey, 'select-preset'),
        ui.divider(),
        ui.input(queryText, 'update-query', {
          label: '聚合搜索全网曲目（支持直点播放、加入下一首或一键导入）',
          placeholder: '输入歌名、歌手或专辑名，例如：许嵩 宿敌',
          submitActionId: 'run-search',
        }),
        ui.row([
          ui.button('全网聚合搜索', 'run-search', { variant: 'gold', icon: 'search', disabled: loading }),
          ui.button('使用当前播放曲名', 'fill-current', { variant: 'ghost', icon: 'music' }),
          ui.button('播放全部', 'play-all', {
            variant: 'active',
            icon: 'play',
            disabled: searchResults.length === 0,
          }),
          ui.button('全部导入歌单', 'import-all', {
            variant: 'default',
            icon: 'sparkles',
            disabled: searchResults.length === 0,
          }),
        ]),
        ui.divider(),
        ui.list(
          listItems,
          '输入歌名并点击「全网聚合搜索」，可直接在每首曲目右侧点击 [▶ 播放] / [下一首] / [+ 导入]。'
        ),
      ]
    ),
    'Musicdl 音源'
  );
}

async function executeSearch(ctx, q) {
  loading = true;
  lastError = '';
  await renderPage(ctx);
  try {
    searchResults = await runBridgeSearch(ctx, q);
    await ctx.ui.toast(
      'Musicdl 返回 ' + searchResults.length + ' 首候选曲目',
      searchResults.length > 0 ? 'success' : 'info'
    );
  } catch (err) {
    lastError = String(err instanceof Error ? err.message : err);
    await ctx.ui.toast('检索失败：' + lastError, 'warn');
  } finally {
    loading = false;
    await renderPage(ctx);
  }
}

export default defineAuruneMod({
  async onActivate(ctx) {
    try {
      const info = await ctx.host.getInfo();
      if (info && info.platform) hostPlatform = info.platform;
    } catch {
      hostPlatform = 'desktop';
    }

    const savedPreset = await ctx.storage.get('activePresetKey');
    if (typeof savedPreset === 'string' && SOURCE_PRESETS[savedPreset]) {
      activePresetKey = savedPreset;
    }
    const saved = await ctx.storage.get('selectedSources');
    if (Array.isArray(saved) && saved.length > 0) {
      selectedSources = saved.map(String);
    } else if (ctx.config && ctx.config.enabledSources) {
      const parsed = parseSourcesCsv(ctx.config.enabledSources);
      if (parsed.length > 0) selectedSources = parsed;
    }

    ctx.events.on('companion:status', async (st) => {
      if (!st || typeof st !== 'object') return;
      if (Number.isInteger(st.port)) {
        activeBridgePort = st.port;
      }
      companionState = typeof st.state === 'string' ? st.state : '';
      companionMessage = st.message ? String(st.message) : '';
      companionErrorCode = typeof st.errorCode === 'string' ? st.errorCode : '';
      if (st.state === 'running' || st.state === 'external') {
        await checkBridgeHealth(ctx);
      } else if (isInstallingOrStartingState(companionState)) {
        bridgeOnline = false;
        if (companionMessage) lastError = companionMessage;
      } else if (st.state === 'stopped' || st.state === 'error') {
        bridgeOnline = false;
        if (companionMessage) lastError = companionMessage;
      }
      await renderPage(ctx);
    });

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

    await renderPage(ctx);
    void checkBridgeHealth(ctx)
      .then(() => renderPage(ctx))
      .catch(() => {});
  },

  async onConfigChanged(ctx) {
    if (ctx.config && ctx.config.enabledSources) {
      const parsed = parseSourcesCsv(ctx.config.enabledSources);
      if (parsed.length > 0) {
        selectedSources = parsed;
        await ctx.storage.set('selectedSources', selectedSources);
      }
    }
    await renderPage(ctx);
    void checkBridgeHealth(ctx)
      .then(() => renderPage(ctx))
      .catch(() => {});
  },

  async onCommand(ctx, cmd) {
    const commandId = typeof cmd === 'string' ? cmd : cmd && cmd.commandId;
    if (commandId === 'search-current') {
      const ps = await ctx.player.getState();
      if (!ps || !ps.track) {
        await ctx.ui.toast('当前没有正在播放的曲目', 'warn');
        return;
      }
      queryText = ps.track.title + (ps.track.artist ? ' ' + cleanArtistName(ps.track.artist) : '');
      await executeSearch(ctx, queryText.trim());
    }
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
        ok
          ? 'Musicdl 本地桥接连接正常（' + bridgeVersion + ' · :' + getBridgePort(ctx) + '）'
          : isDesktopHost(hostPlatform)
            ? '未检测到本地桥接，请确认已安装 Python 3.10+（推荐 3.12）并在设置中点击「重启后台」'
            : '未检测到本地桥接，请先启动 musicdl_bridge.py',
        ok ? 'success' : 'warn'
      );
      await renderPage(ctx);
      return;
    }

    if (actionId === 'select-preset' || actionId.startsWith('preset-')) {
      const key = actionId === 'select-preset' ? String(payload || '') : actionId.slice('preset-'.length);
      const preset = SOURCE_PRESETS[key];
      if (preset) {
        activePresetKey = key;
        selectedSources = preset.sources.slice();
        await ctx.storage.set('activePresetKey', activePresetKey);
        await ctx.storage.set('selectedSources', selectedSources);
        await ctx.ui.toast('已切换音源组：' + preset.label + '（' + selectedSources.length + ' 个平台）', 'info');
        await renderPage(ctx);
      }
      return;
    }

    if (actionId === 'fill-current') {
      const ps = await ctx.player.getState();
      if (ps && ps.track) {
        queryText = ps.track.title + (ps.track.artist ? ' ' + cleanArtistName(ps.track.artist) : '');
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
      await executeSearch(ctx, q);
      return;
    }

    if (actionId === 'play-one') {
      const hit = searchResults.find((x) => x.id === String(payload || ''));
      if (!hit) return;
      const res = await ctx.player.playTrack(hit, { goToStage: false });
      if (res && res.ok) {
        await ctx.ui.toast('正在播放《' + hit.title + '》', 'success');
      }
      return;
    }

    if (actionId === 'enqueue-one') {
      const hit = searchResults.find((x) => x.id === String(payload || ''));
      if (!hit) return;
      await ctx.player.enqueue(hit);
      await ctx.ui.toast('已加入下一首：《' + hit.title + '》', 'info');
      return;
    }

    if (actionId === 'play-all' && searchResults.length > 0) {
      await ctx.player.playQueue(searchResults, 0);
      await ctx.ui.toast('已开始连续播放 ' + searchResults.length + ' 首 Musicdl 曲目', 'success');
      return;
    }

    if (actionId === 'import-one') {
      const hit = searchResults.find((x) => x.id === String(payload || ''));
      if (!hit) return;
      const res = await ctx.library.importTracks('Musicdl 聚合', [{ ...hit, favorite: true }]);
      await ctx.ui.toast('已收藏《' + hit.title + '》至「我喜欢的」与歌单（共 ' + (res && res.imported ? res.imported : 1) + ' 首）', 'success');
      return;
    }

    if (actionId === 'import-all' && searchResults.length > 0) {
      const tagged = searchResults.map((x) => ({ ...x, favorite: true }));
      const res = await ctx.library.importTracks('Musicdl 聚合', tagged);
      await ctx.ui.toast('已批量收藏 ' + (res && res.imported ? res.imported : searchResults.length) + ' 首曲目至「我喜欢的」与「Musicdl 聚合」歌单', 'success');
    }
  },

  sourceProvider: {
    async searchTracks(ctx, keyword) {
      const list = await runBridgeSearch(ctx, keyword);
      searchResults = list;
      return list;
    },

    async resolveStream(ctx, trackId, candidate) {
      const id = String(trackId || '').trim();
      const preferProxy = shouldPreferProxy(ctx);
      const title = candidate && typeof candidate.title === 'string' ? candidate.title.trim() : '';
      const artist = candidate && typeof candidate.artist === 'string' ? cleanArtistName(candidate.artist) : '';
      const sourceHint = extractSourceHint(candidate);

      // If the Mod was just re-enabled, wait briefly for companion bridge to finish booting
      if (!bridgeOnline) {
        await waitForBridgeReady(ctx, 3000);
      }

      const freshBase = getBridgeBase(ctx);
      if (id || title) {
        try {
          let url =
            freshBase +
            '/api/resolve?id=' +
            encodeURIComponent(id) +
            '&proxy=' +
            (preferProxy ? '1' : '0') +
            '&force=1';
          if (title) url += '&t=' + encodeURIComponent(title);
          if (artist) url += '&a=' + encodeURIComponent(artist);
          if (sourceHint) url += '&s=' + encodeURIComponent(sourceHint);

          const resp = await ctx.net.fetch(url, { timeoutMs: 13500 });
          if (resp.ok) {
            const data = JSON.parse(resp.bodyText);
            if (preferProxy && data && typeof data.proxyUrl === 'string' && data.proxyUrl) {
              return data.proxyUrl;
            }
            if (data && typeof data.streamUrl === 'string' && data.streamUrl) {
              return data.streamUrl;
            }
          } else if (resp.bodyText) {
            try {
              const errData = JSON.parse(resp.bodyText);
              // Bridge already ran full single+multi-source resurrection and found no match -> avoid redundant search
              if (errData && errData.resurrected === true) {
                return null;
              }
            } catch {
              // fall through
            }
          }
        } catch {
          // Fall through to metadata re-search resurrection below
        }
      }

      // Auto-resurrect expired / post-restart stream URL using candidate metadata
      if (!title) return null;
      const query = artist ? title + ' ' + artist : title;
      try {
        const fresh = await runBridgeSearch(ctx, query, 3, 6.5);
        if (!Array.isArray(fresh) || fresh.length === 0) return null;
        const lowerTitle = title.toLowerCase();
        const best =
          fresh.find((x) => x.id === id) ||
          fresh.find((x) => String(x.title || '').toLowerCase() === lowerTitle) ||
          fresh[0];
        return best && best.streamUrl ? best.streamUrl : null;
      } catch {
        return null;
      }
    },
  },

  lyricsProvider: {
    async search(ctx, query) {
      const title = String((query && query.title) || '').trim();
      const artist = cleanArtistName(query && query.artist);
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
