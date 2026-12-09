// SPDX-License-Identifier: MIT
import { defineAuruneMod, ui } from '@aurune/mod-sdk';

let running = false;
let remainingSec = 25 * 60;
let totalSec = 25 * 60;
let completedCount = 0;
let currentTrackTitle = '等待播放音乐';
let timerHandle = null;

function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return mm + ':' + ss;
}

async function renderAll(ctx) {
  const elapsed = Math.max(0, totalSec - remainingSec);
  const cardNode = ui.card(
    {
      title: '专注听歌番茄钟',
      subtitle: currentTrackTitle,
      badge: running ? '专注中' : '就绪',
    },
    [
      ui.grid(2, [
        ui.stat('剩余时间', formatClock(remainingSec), running ? '进行中' : '点击开始'),
        ui.stat('累计完成', completedCount + ' 轮', '隔离本地记录'),
      ]),
      ui.progress(elapsed, totalSec, '本轮进度'),
      ui.row([
        ui.button(running ? '暂停计时' : '开始专注', 'toggle-timer', {
          variant: running ? 'active' : 'gold',
          icon: running ? 'pause' : 'play',
          size: 'sm',
        }),
        ui.button('重置', 'reset-timer', { variant: 'ghost', icon: 'refresh', size: 'sm' }),
      ]),
    ]
  );

  await ctx.ui.updateSlot('home.widget', cardNode, '专注番茄钟');
  await ctx.ui.updateSlot('player.tools', cardNode, '专注番茄钟');
}

function stopInterval() {
  if (timerHandle) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
}

export default defineAuruneMod({
  async onActivate(ctx) {
    const mins = Math.max(1, Number(ctx.config.focusMinutes) || 25);
    totalSec = mins * 60;
    remainingSec = totalSec;
    completedCount = Number(await ctx.storage.get('completedCount')) || 0;

    const ps = await ctx.player.getState();
    if (ps && ps.track) {
      currentTrackTitle = ps.track.title + ' · ' + ps.track.artist;
    }

    ctx.events.on('track:changed', async (track) => {
      currentTrackTitle = track ? track.title + ' · ' + track.artist : '等待播放音乐';
      await renderAll(ctx);
    });

    ctx.events.on('config:changed', async (cfg) => {
      const nextMins = Math.max(1, Number(cfg && cfg.focusMinutes) || 25);
      if (!running) {
        totalSec = nextMins * 60;
        remainingSec = totalSec;
        await renderAll(ctx);
      }
    });

    await renderAll(ctx);
  },

  async onAction(ctx, { actionId }) {
    if (actionId === 'toggle-timer') {
      running = !running;
      stopInterval();
      if (running) {
        await ctx.ui.toast('番茄钟已启动，祝你专注愉快', 'info');
        timerHandle = setInterval(async () => {
          if (!running) return;
          remainingSec = Math.max(0, remainingSec - 1);
          if (remainingSec === 0) {
            running = false;
            stopInterval();
            completedCount += 1;
            await ctx.storage.set('completedCount', completedCount);
            if (ctx.config.autoPauseOnFinish !== false) {
              await ctx.player.pause();
            }
            await ctx.ui.toast('本轮专注完成！已完成累计 ' + completedCount + ' 轮', 'success');
            remainingSec = totalSec;
          }
          await renderAll(ctx);
        }, 1000);
      }
      await renderAll(ctx);
    } else if (actionId === 'reset-timer') {
      running = false;
      stopInterval();
      const mins = Math.max(1, Number(ctx.config.focusMinutes) || 25);
      totalSec = mins * 60;
      remainingSec = totalSec;
      await renderAll(ctx);
    }
  },

  onDeactivate() {
    running = false;
    stopInterval();
  },
});
