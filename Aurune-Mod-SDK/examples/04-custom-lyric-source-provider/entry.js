// SPDX-License-Identifier: MIT
import { defineAuruneMod, ui } from '@aurune/mod-sdk';

let queryText = '';
let results = [];
let loading = false;

async function renderPage(ctx) {
  const listItems = results.map((item, idx) => ({
    id: String(item.id || idx),
    title: item.trackName || '未命名曲目',
    subtitle: (item.artistName || '未知歌手') + (item.albumName ? ' · ' + item.albumName : ''),
    badge: item.syncedLyrics ? 'LRC 同步' : '纯文本',
    actionId: 'inspect-lyric',
    payload: item.trackName,
  }));

  await ctx.ui.updateSlot(
    'nav.page',
    ui.card(
      {
        title: '开放歌词库探索 (lrclib.net)',
        subtitle: '所有网络请求均经由 Aurune 域名白名单隔离代理，零 Cookie 泄露',
        badge: loading ? '检索中…' : '白名单 HTTPS',
      },
      [
        ui.input(queryText, 'update-query', {
          label: '搜索曲名或歌手',
          placeholder: '输入歌名后点击查询，例如：夜曲',
          submitActionId: 'run-search',
        }),
        ui.row([
          ui.button('查询公开歌词', 'run-search', { variant: 'gold', icon: 'search', disabled: loading }),
          ui.button('使用当前播放曲名', 'fill-current', { variant: 'ghost', icon: 'music' }),
        ]),
        ui.divider(),
        ui.list(listItems, '输入关键字并点击查询，即可浏览公开歌词条目'),
      ]
    ),
    '开放歌词探索'
  );
}

export default defineAuruneMod({
  async onActivate(ctx) {
    await renderPage(ctx);
  },

  async onAction(ctx, { actionId, payload }) {
    if (actionId === 'update-query') {
      queryText = String(payload || '');
      await renderPage(ctx);
    } else if (actionId === 'fill-current') {
      const ps = await ctx.player.getState();
      if (ps && ps.track) {
        queryText = ps.track.title;
        await renderPage(ctx);
      } else {
        await ctx.ui.toast('当前没有正在播放的曲目', 'warn');
      }
    } else if (actionId === 'run-search') {
      const q = queryText.trim();
      if (!q) {
        await ctx.ui.toast('请先输入搜索关键字', 'warn');
        return;
      }
      loading = true;
      await renderPage(ctx);
      try {
        const resp = await ctx.net.fetch('https://lrclib.net/api/search?q=' + encodeURIComponent(q));
        if (resp.ok) {
          const parsed = JSON.parse(resp.bodyText);
          results = Array.isArray(parsed) ? parsed.slice(0, 12) : [];
          await ctx.ui.toast('已找到 ' + results.length + ' 条公开歌词记录', 'success');
        } else {
          await ctx.ui.toast('查询失败（HTTP ' + resp.status + '）', 'warn');
        }
      } catch (err) {
        await ctx.ui.toast('请求异常：' + String(err), 'warn');
      } finally {
        loading = false;
        await renderPage(ctx);
      }
    } else if (actionId === 'inspect-lyric') {
      await ctx.ui.toast('已选中歌词条目：' + String(payload || ''), 'info');
    }
  },

  lyricsProvider: {
    async search(ctx, query) {
      const q = ((query && query.title) || '') + ' ' + ((query && query.artist) || '');
      if (!q.trim()) return null;
      const resp = await ctx.net.fetch('https://lrclib.net/api/search?q=' + encodeURIComponent(q.trim()));
      if (!resp.ok) return null;
      const list = JSON.parse(resp.bodyText);
      if (!Array.isArray(list) || list.length === 0) return null;
      const best = list.find((x) => x && x.syncedLyrics) || list[0];
      if (!best || (!best.syncedLyrics && !best.plainLyrics)) return null;
      return {
        lrcText: best.syncedLyrics || best.plainLyrics,
        sourceLabel: 'Mod · LRCLIB',
      };
    },
  },

  sourceProvider: {
    async searchTracks(_ctx, keyword) {
      if (!keyword || !keyword.trim()) return [];
      return [
        {
          id: 'demo-' + Date.now().toString(36),
          title: keyword.trim() + ' (示例数据源候选项)',
          artist: 'Aurune Mod SDK',
          album: 'Custom Source Provider Demo',
          durationMs: 210000,
        },
      ];
    },
  },
});
