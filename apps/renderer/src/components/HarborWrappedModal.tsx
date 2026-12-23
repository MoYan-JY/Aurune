// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useState } from 'react';
import { Award, Clock, Copy, Download, Moon, Music, Sparkles, X } from 'lucide-react';
import { ANDROID_APP_VERSION, APP_VERSION, type HarborWrappedSummary, type SceneId, type WrappedPeriod } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { usePlayerStore } from '../stores/usePlayerStore';

const SCENE_NAME: Record<SceneId, string> = {
  startide: '3D 星潮粒子舞台',
  silk: '宇宙流体光幕',
  darkroom: 'OLED 极简暗室',
  harbor: '自定义光影画卷',
};

function fmtHours(ms: number): string {
  const mins = Math.round((ms || 0) / 60000);
  if (mins < 60) return `${mins} 分钟`;
  const h = (mins / 60).toFixed(1);
  return `${h} 小时`;
}

async function loadImageOptional(src: string | null): Promise<HTMLImageElement | null> {
  if (!src) return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function renderWrappedLongCardDataUrl(
  summary: HarborWrappedSummary,
  accentHex: string,
  profile?: { nickname?: string; signature?: string; avatarUrl?: string | null }
): Promise<string> {
  const w = 900;
  const h = 1360;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const avatarImg = await loadImageOptional(profile?.avatarUrl ?? null);

  // Background luxury obsidian-gold gradient
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#090806');
  bg.addColorStop(0.45, '#13100b');
  bg.addColorStop(1, '#050507');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Radial halo
  const halo = ctx.createRadialGradient(w * 0.72, 220, 20, w * 0.72, 220, 420);
  halo.addColorStop(0, 'rgba(230, 195, 122, 0.24)');
  halo.addColorStop(1, 'rgba(230, 195, 122, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, w, h);

  // Outer gilded frame
  ctx.strokeStyle = 'rgba(230, 195, 122, 0.38)';
  ctx.lineWidth = 2;
  ctx.strokeRect(32, 32, w - 64, h - 64);

  // Header + User Profile Signature (Avatar + Nickname)
  const displayNick = profile?.nickname?.trim() || '星港旅人';
  let headerTextX = 68;
  if (avatarImg) {
    const cx = 96;
    const cy = 92;
    const r = 28;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(avatarImg, cx - r, cy - r, r * 2, r * 2);
    ctx.restore();
    ctx.strokeStyle = accentHex || '#e6c37a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    headerTextX = 140;
  }

  const verLabel =
    typeof document !== 'undefined' && document.documentElement?.dataset?.auruneRuntime === 'android'
      ? ANDROID_APP_VERSION
      : APP_VERSION;
  ctx.fillStyle = accentHex || '#e6c37a';
  ctx.font = '600 20px "Segoe UI", "Microsoft YaHei UI", sans-serif';
  ctx.fillText(`AURUNE ${verLabel} · ${displayNick} 的时光年鉴`, headerTextX, 96);

  ctx.fillStyle = '#fffdf8';
  ctx.font = '700 48px "Segoe UI", "Microsoft YaHei UI", sans-serif';
  ctx.fillText(summary.personaTitle, 68, 162);

  ctx.fillStyle = 'rgba(235, 228, 214, 0.78)';
  ctx.font = '400 22px "Segoe UI", "Microsoft YaHei UI", sans-serif';
  ctx.fillText(`${summary.periodLabel} · ${summary.personaSubtitle}`, 68, 204);

  // KPI cards
  const kpis = [
    { label: '累计聆听时长', val: fmtHours(summary.totalListenedMs) },
    { label: '播放总次数', val: `${summary.totalPlays} 次` },
    { label: '深夜陪伴 (22-05)', val: `${summary.lateNightPlays} 首` },
    { label: '常驻声学脉搏', val: `${summary.avgBpm} BPM` },
  ];
  kpis.forEach((k, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = 68 + col * 392;
    const y = 248 + row * 116;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.fillRect(x, y, 372, 98);
    ctx.strokeStyle = 'rgba(230, 195, 122, 0.26)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, 372, 98);
    ctx.fillStyle = 'rgba(220, 210, 192, 0.72)';
    ctx.font = '400 17px "Segoe UI", "Microsoft YaHei UI", sans-serif';
    ctx.fillText(k.label, x + 22, y + 36);
    ctx.fillStyle = accentHex || '#e6c37a';
    ctx.font = '700 32px "Segoe UI", "Microsoft YaHei UI", sans-serif';
    ctx.fillText(k.val, x + 22, y + 78);
  });

  // 24h Clock Distribution Chart
  ctx.fillStyle = '#fffdf8';
  ctx.font = '600 22px "Segoe UI", "Microsoft YaHei UI", sans-serif';
  ctx.fillText('24 小时港湾聆听节律（金色为深夜伴听时段）', 68, 526);
  const maxHr = Math.max(1, ...summary.hourlyDistribution);
  const chartX = 68;
  const chartY = 550;
  const chartW = w - 136;
  const chartH = 150;
  const barW = chartW / 24 - 6;
  summary.hourlyDistribution.forEach((cnt, hr) => {
    const bh = Math.max(6, (cnt / maxHr) * (chartH - 28));
    const bx = chartX + hr * (chartW / 24);
    const by = chartY + chartH - 24 - bh;
    const isNight = hr >= 22 || hr < 5;
    ctx.fillStyle = isNight ? accentHex || '#e6c37a' : 'rgba(255, 255, 255, 0.34)';
    ctx.fillRect(bx, by, barW, bh);
    if (hr % 3 === 0) {
      ctx.fillStyle = 'rgba(225, 218, 204, 0.65)';
      ctx.font = '400 13px "Segoe UI", sans-serif';
      ctx.fillText(`${String(hr).padStart(2, '0')}h`, bx, chartY + chartH);
    }
  });

  // Top Stage & Camelot Keys
  ctx.fillStyle = '#fffdf8';
  ctx.font = '600 22px "Segoe UI", "Microsoft YaHei UI", sans-serif';
  ctx.fillText(`最爱舞台：${SCENE_NAME[summary.topScene] || summary.topScene}`, 68, 756);
  const keysStr =
    summary.topCamelotKeys.length > 0
      ? summary.topCamelotKeys.map((k) => `${k.key}(${k.count})`).join(' · ')
      : '8A · 11B（持续积累中）';
  ctx.fillStyle = 'rgba(230, 195, 122, 0.85)';
  ctx.font = '400 18px "Segoe UI", "Microsoft YaHei UI", sans-serif';
  ctx.fillText(`高频 Camelot 调性光谱：${keysStr}`, 68, 790);

  // Top Tracks
  ctx.fillStyle = '#fffdf8';
  ctx.font = '600 22px "Segoe UI", "Microsoft YaHei UI", sans-serif';
  ctx.fillText('年度循环心选曲目', 68, 848);
  const topList = [...summary.topTracks]
    .sort((a, b) => b.playCount - a.playCount || b.listenedMs - a.listenedMs)
    .slice(0, 5);
  if (topList.length === 0) {
    ctx.fillStyle = 'rgba(220,214,200,0.6)';
    ctx.font = '400 18px "Segoe UI", "Microsoft YaHei UI", sans-serif';
    ctx.fillText('聆听更多曲目后，这里将绽放你的专属心选榜单', 68, 886);
  } else {
    topList.forEach((tr, idx) => {
      const ty = 886 + idx * 42;
      ctx.fillStyle = accentHex || '#e6c37a';
      ctx.font = '700 19px "Segoe UI", sans-serif';
      ctx.fillText(`0${idx + 1}`, 68, ty);
      ctx.fillStyle = '#fffdf8';
      ctx.font = '600 19px "Segoe UI", "Microsoft YaHei UI", sans-serif';
      ctx.fillText(`${tr.title.slice(0, 26)}  —  ${tr.artist.slice(0, 16)}`, 108, ty);
      ctx.fillStyle = 'rgba(220,214,200,0.72)';
      ctx.font = '400 16px "Segoe UI", sans-serif';
      ctx.fillText(`${tr.playCount} 次`, w - 130, ty);
    });
  }

  // Featured Lyric Notes
  ctx.fillStyle = '#fffdf8';
  ctx.font = '600 22px "Segoe UI", "Microsoft YaHei UI", sans-serif';
  ctx.fillText('词境笔记摘录', 68, 1134);
  const note = summary.featuredNotes[0];
  if (note) {
    ctx.fillStyle = accentHex || '#e6c37a';
    ctx.font = 'italic 18px "Segoe UI", "Microsoft YaHei UI", sans-serif';
    ctx.fillText(`“${(note.lyricExcerpt || note.trackTitle).slice(0, 44)}”`, 68, 1170);
    ctx.fillStyle = 'rgba(245, 240, 232, 0.88)';
    ctx.font = '400 18px "Segoe UI", "Microsoft YaHei UI", sans-serif';
    ctx.fillText(`${note.content.slice(0, 52)} — 《${note.trackTitle}》`, 68, 1204);
  } else {
    ctx.fillStyle = 'rgba(220,214,200,0.6)';
    ctx.font = '400 17px "Segoe UI", "Microsoft YaHei UI", sans-serif';
    ctx.fillText('在 3D 舞台记录歌曲笔记后，精选句将自动镌刻于年鉴长图', 68, 1174);
  }

  // Footer copyright (Zero PII!)
  ctx.fillStyle = 'rgba(230, 195, 122, 0.58)';
  ctx.font = '400 15px "Segoe UI", "Microsoft YaHei UI", sans-serif';
  ctx.fillText(`Aurune ${verLabel} · 纯本地离线生成 · 零隐私外泄`, 68, h - 60);

  return canvas.toDataURL('image/png');
}

export const HarborWrappedModal: React.FC = () => {
  const open = usePlayerStore((s) => s.wrappedModalOpen);
  const setOpen = usePlayerStore((s) => s.setWrappedModalOpen);
  const themeAccent = usePlayerStore((s) => s.settings.visual.themeAccent || '#e6c37a');
  const userProfile = usePlayerStore((s) => s.settings.profile);
  const userAvatarUrl = usePlayerStore((s) => s.userAvatarUrl);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [period, setPeriod] = useState<WrappedPeriod>('month');
  const [summary, setSummary] = useState<HarborWrappedSummary | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    void window.meloharbor
      .wrappedGetSummary(period)
      .then((res) => setSummary(res))
      .finally(() => setLoading(false));
  }, [open, period]);

  const { shouldRender, isExiting } = useAnimatedPresence(open, 180);
  if (!shouldRender) return null;

  const maxHour = Math.max(1, ...(summary?.hourlyDistribution ?? [1]));
  const maxBpm = Math.max(1, ...(summary?.bpmDistribution.map((b) => b.count) ?? [1]));

  const handleSavePng = async () => {
    if (!summary) return;
    const dataUrl = await renderWrappedLongCardDataUrl(summary, themeAccent, {
      nickname: userProfile?.nickname,
      signature: userProfile?.signature,
      avatarUrl: userAvatarUrl,
    });
    const res = await window.meloharbor.saveDataUrlPng(
      dataUrl,
      `Aurune-时光年鉴-${period}-${new Date().toISOString().slice(0, 10)}.png`
    );
    if (res.saved) pushToast(`已保存高清港湾年鉴长图：${res.filePath}`, 'success');
  };

  const handleCopyPng = async () => {
    if (!summary) return;
    const dataUrl = await renderWrappedLongCardDataUrl(summary, themeAccent, {
      nickname: userProfile?.nickname,
      signature: userProfile?.signature,
      avatarUrl: userAvatarUrl,
    });
    const ok = await window.meloharbor.copyDataUrlToClipboard(dataUrl);
    pushToast(ok ? '已复制高清港湾年鉴长图到剪贴板' : '复制失败', ok ? 'success' : 'warn');
  };

  return (
    <div
      data-testid="harbor-wrapped-modal"
      className={`mh-presence-scrim${isExiting ? ' is-exiting' : ''}`}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 94,
        background: 'rgba(3, 5, 8, 0.68)',
        backdropFilter: 'blur(10px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding:
          'calc(12px + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(12px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(12px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(12px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
        boxSizing: 'border-box',
      }}
      onClick={() => setOpen(false)}
    >
      <MeloGlass
        dense
        interactive={false}
        className={`mh-presence-modal${isExiting ? ' is-exiting' : ''}`}
        style={{
          width: 'min(860px, 100%)',
          maxHeight: 'min(90dvh, 100%)',
          padding: 'clamp(14px, 2.8vw, 24px)',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          boxSizing: 'border-box',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Pinned Header & Period Switcher */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            {userAvatarUrl ? (
              <img
                src={userAvatarUrl}
                alt={userProfile?.nickname || '头像'}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: '50%',
                  objectFit: 'cover',
                  border: '1.5px solid rgba(var(--mh-accent-rgb), 0.65)',
                  flexShrink: 0,
                }}
              />
            ) : (
              <Award size={20} color="var(--mh-accent)" style={{ flexShrink: 0 }} />
            )}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 18, fontWeight: 600, color: '#fffdf8' }}>
                {userProfile?.nickname ? `${userProfile.nickname} 的港湾时光年鉴` : '港湾时光年鉴 · Harbor Wrapped'}
              </div>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                纯本地聆听档案实时凝练 · 零账号 Cookie / IP 隐私泄露
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {(
              [
                ['month', '月度'],
                ['quarter', '季度'],
                ['year', '年度'],
                ['all', '全部'],
              ] as Array<[WrappedPeriod, string]>
            ).map(([p, label]) => (
              <button
                key={p}
                data-testid={`wrapped-period-${p}`}
                className={`mh-btn ${period === p ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                style={{ fontSize: 11.5, padding: '4px 10px' }}
                onClick={() => setPeriod(p)}
              >
                {label}
              </button>
            ))}
            <button className="mh-btn mh-btn-ghost" style={{ padding: 5 }} onClick={() => setOpen(false)}>
              <X size={16} />
            </button>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
            touchAction: 'pan-y',
            paddingRight: 4,
          }}
        >

          {loading || !summary ? (
            <div style={{ padding: 48, textAlign: 'center', color: 'var(--mh-mist)' }}>正在汇聚星港聆听记忆…</div>
          ) : (
            <>
              {/* Persona Hero */}
              <div
                style={{
                  padding: '18px 20px',
                  borderRadius: 18,
                  background: 'linear-gradient(135deg, rgba(var(--mh-accent-rgb), 0.16), rgba(10, 8, 6, 0.56))',
                  border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ fontSize: 11, letterSpacing: 1.5, color: 'var(--mh-accent)' }}>{summary.periodLabel}</div>
                  <div style={{ fontSize: 26, fontWeight: 700, color: '#fffdf8', marginTop: 4 }}>
                    {summary.personaTitle}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'rgba(245, 240, 232, 0.82)', marginTop: 4 }}>
                    {summary.personaSubtitle} · 常驻舞台：{SCENE_NAME[summary.topScene]}
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, auto)', gap: 16 }}>
                  <div>
                    <div style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>聆听时长</div>
                    <div style={{ fontSize: 19, fontWeight: 700, color: 'var(--mh-accent)' }}>{fmtHours(summary.totalListenedMs)}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>播放次数</div>
                    <div style={{ fontSize: 19, fontWeight: 700, color: '#fffdf8' }}>{summary.totalPlays}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>深夜伴听</div>
                    <div style={{ fontSize: 19, fontWeight: 700, color: 'var(--mh-accent-soft)' }}>{summary.lateNightPlays}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>平均脉搏</div>
                    <div style={{ fontSize: 19, fontWeight: 700, color: '#fffdf8' }}>{summary.avgBpm} BPM</div>
                  </div>
                </div>
              </div>

              {/* 24h Clock Distribution + BPM & Key Spectrum */}
              <div className="mh-wrapped-grid-2" style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: 14 }}>
                <div
                  style={{
                    padding: 15,
                    borderRadius: 16,
                    background: 'rgba(255,255,255,0.035)',
                    border: '1px solid rgba(255,255,255,0.1)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600, marginBottom: 12 }}>
                    <Moon size={14} color="var(--mh-accent)" /> 24 小时陪伴时钟分布（金色 = 深夜时段）
                  </div>
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 104, paddingBottom: 18 }}>
                    {summary.hourlyDistribution.map((cnt, hr) => {
                      const isNight = hr >= 22 || hr < 5;
                      const pct = Math.max(8, Math.round((cnt / maxHour) * 100));
                      return (
                        <div
                          key={hr}
                          title={`${String(hr).padStart(2, '0')}:00 · ${cnt} 次`}
                          style={{
                            flex: 1,
                            height: '100%',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'flex-end',
                            alignItems: 'center',
                            gap: 4,
                          }}
                        >
                          <div
                            style={{
                              width: '100%',
                              height: `${pct}%`,
                              borderRadius: '4px 4px 1px 1px',
                              background: isNight
                                ? 'linear-gradient(180deg, var(--mh-accent), rgba(var(--mh-accent-rgb), 0.35))'
                                : 'rgba(255,255,255,0.28)',
                            }}
                          />
                          <span style={{ fontSize: 9, color: 'var(--mh-text-muted)' }}>
                            {hr % 4 === 0 ? `${hr}` : ''}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div
                  style={{
                    padding: 15,
                    borderRadius: 16,
                    background: 'rgba(255,255,255,0.035)',
                    border: '1px solid rgba(255,255,255,0.1)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
                    <Sparkles size={14} color="var(--mh-accent)" /> BPM 与 Camelot 调性光谱
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {summary.bpmDistribution.map((b) => (
                      <div key={b.label} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5 }}>
                        <span style={{ width: 84, color: 'var(--mh-mist)' }}>{b.label}</span>
                        <div style={{ flex: 1, height: 7, borderRadius: 99, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                          <div
                            style={{
                              width: `${Math.max(4, Math.round((b.count / maxBpm) * 100))}%`,
                              height: '100%',
                              background: 'var(--mh-accent)',
                            }}
                          />
                        </div>
                        <span style={{ width: 26, textAlign: 'right', color: '#fffdf8' }}>{b.count}</span>
                      </div>
                    ))}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 'auto' }}>
                    {summary.topCamelotKeys.length > 0 ? (
                      summary.topCamelotKeys.map((k) => (
                        <span
                          key={k.key}
                          style={{
                            fontSize: 11,
                            padding: '2px 9px',
                            borderRadius: 99,
                            background: 'rgba(var(--mh-accent-rgb), 0.16)',
                            border: '1px solid rgba(var(--mh-accent-rgb), 0.34)',
                            color: 'var(--mh-accent-soft)',
                          }}
                        >
                          调性 {k.key} · {k.count}
                        </span>
                      ))
                    ) : (
                      <span style={{ fontSize: 11, color: 'var(--mh-text-muted)' }}>
                        运行批量洗库或播放分析后自动填充 Camelot 调性分布
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Top Tracks + Featured Song Notes */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                <div
                  style={{
                    padding: 15,
                    borderRadius: 16,
                    background: 'rgba(255,255,255,0.035)',
                    border: '1px solid rgba(255,255,255,0.1)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600, marginBottom: 10 }}>
                    <Music size={14} color="var(--mh-accent)" /> 心选循环曲目 Top 5
                  </div>
                  {summary.topTracks.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--mh-text-muted)' }}>暂无该时段播放记录</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                      {[...summary.topTracks]
                        .sort((a, b) => b.playCount - a.playCount || b.listenedMs - a.listenedMs)
                        .slice(0, 5)
                        .map((tr, idx) => (
                        <div key={tr.trackId} style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 12.5 }}>
                          <span style={{ fontWeight: 700, color: 'var(--mh-accent)', width: 20 }}>0{idx + 1}</span>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#fffdf8' }}>
                              {tr.title}
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--mh-text-muted)' }}>{tr.artist}</div>
                          </div>
                          <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>{tr.playCount} 次</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div
                  style={{
                    padding: 15,
                    borderRadius: 16,
                    background: 'rgba(255,255,255,0.035)',
                    border: '1px solid rgba(255,255,255,0.1)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600, marginBottom: 10 }}>
                    <Clock size={14} color="var(--mh-accent)" /> 精选歌词笔记摘录
                  </div>
                  {summary.featuredNotes.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--mh-text-muted)' }}>
                      在舞台点击「笔记」记录此刻心境，年鉴将为你自动收录金句。
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {summary.featuredNotes.map((n) => (
                        <div
                          key={n.noteId}
                          style={{
                            padding: '7px 10px',
                            borderRadius: 10,
                            background: 'rgba(0,0,0,0.22)',
                            borderLeft: '2px solid var(--mh-accent)',
                          }}
                        >
                          {n.lyricExcerpt && (
                            <div style={{ fontSize: 11.5, color: 'var(--mh-accent-soft)', fontStyle: 'italic' }}>
                              “{n.lyricExcerpt}”
                            </div>
                          )}
                          <div style={{ fontSize: 12, color: '#fffdf8', marginTop: 2 }}>{n.content}</div>
                          <div style={{ fontSize: 10, color: 'var(--mh-text-muted)', marginTop: 2 }}>
                            《{n.trackTitle}》 · {n.trackArtist}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Export Actions */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button
                  data-testid="wrapped-copy-btn"
                  className="mh-btn"
                  onClick={() => void handleCopyPng()}
                >
                  <Copy size={14} /> 复制高清长图
                </button>
                <button
                  data-testid="wrapped-save-btn"
                  className="mh-btn mh-btn-gold"
                  onClick={() => void handleSavePng()}
                >
                  <Download size={14} /> 导出年鉴 PNG 长图
                </button>
              </div>
            </>
          )}
        </div>
      </MeloGlass>
    </div>
  );
};
