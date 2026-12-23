// SPDX-License-Identifier: GPL-3.0-only

﻿import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Command,
  Flame,
  ListPlus,
  Monitor,
  Moon,
  Orbit,
  Search,
  Sparkles,
  Waves,
} from 'lucide-react';
import { pinyin } from 'pinyin-pro';
import { mergeTracksBySong } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { PLATFORM_DISPLAY_NAME, PlatformLogoBadge, getTrackModBadgeLabel } from '../components/PlatformBadge';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { getModRuntime, useModRuntimeSnapshot } from '../mods/modRuntimeBridge';
import { usePlayerStore } from '../stores/usePlayerStore';

export const CommandBar: React.FC = () => {
  const open = usePlayerStore((s) => s.commandBarOpen);
  const setOpen = usePlayerStore((s) => s.setCommandBarOpen);
  const tracks = usePlayerStore((s) => s.tracks);
  const queueItems = usePlayerStore((s) => s.queueItems);
  const playNextQueueIds = usePlayerStore((s) => s.playNextQueueIds);
  const currentQueueItemId = usePlayerStore((s) => s.currentQueueItemId);

  const playTrackFromList = usePlayerStore((s) => s.playTrackFromList);
  const enqueuePlayNext = usePlayerStore((s) => s.enqueuePlayNext);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const navigate = usePlayerStore((s) => s.navigate);
  const askAiCopilot = usePlayerStore((s) => s.askAiCopilot);
  const setSleepTimer = usePlayerStore((s) => s.setSleepTimer);
  const toggleDesktopLyrics = usePlayerStore((s) => s.toggleDesktopLyrics);
  const toggleMiniCapsule = usePlayerStore((s) => s.toggleMiniCapsule);
  const setPerfHudOpen = usePlayerStore((s) => s.setPerfHudOpen);
  const perfHudOpen = usePlayerStore((s) => s.perfHudOpen);
  const modSnapshot = useModRuntimeSnapshot();

  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  const allLibraryOrderIds = useMemo(
    () => mergeTracksBySong(tracks).map((entry) => entry.primary.trackId),
    [tracks]
  );

  const matchingTracks = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tracks.slice(0, 5);
    return tracks
      .filter((t) => {
        const hay = `${t.title} ${t.artist} ${t.album}`.toLowerCase();
        if (hay.includes(q)) return true;
        if (/[\u4e00-\u9fff]/.test(hay)) {
          try {
            return (
              pinyin(hay, { pattern: 'first', toneType: 'none', type: 'array' })
                .join('')
                .toLowerCase()
                .includes(q) ||
              pinyin(hay, { toneType: 'none', type: 'array' }).join('').toLowerCase().includes(q)
            );
          } catch {
            return false;
          }
        }
        return false;
      })
      .slice(0, 6);
  }, [query, tracks]);

  const capabilities = usePlayerStore((s) => s.capabilities);
  const quickActions = useMemo(
    () => [
      {
        id: 'scene-harbor',
        label: '切换到「自选媒体」实景/视频舞台',
        icon: <Waves size={14} color="#e5e5ea" />,
        run: async () => {
          await updateVisualSettings({ scene: 'harbor' });
          navigate('stage');
        },
      },
      {
        id: 'scene-startide',
        label: '切换到「3D 粒子」静谧星域舞台',
        icon: <Orbit size={14} color="#ffffff" />,
        run: async () => {
          await updateVisualSettings({ scene: 'startide' });
          navigate('stage');
        },
      },
      {
        id: 'scene-silk',
        label: '切换到「流光」封面流体舞台',
        icon: <Flame size={14} color="#e5e5ea" />,
        run: async () => {
          await updateVisualSettings({ scene: 'silk' });
          navigate('stage');
        },
      },
      {
        id: 'scene-darkroom',
        label: '切换到「暗室」OLED 极简零耗舞台',
        icon: <Moon size={14} color="#d1d1d6" />,
        run: async () => {
          await updateVisualSettings({ scene: 'darkroom' });
          navigate('stage');
        },
      },
      {
        id: 'sleep-30',
        label: '开启睡眠定时：30 分钟后 10 秒渐弱暂停',
        icon: <Moon size={14} color="#e5e5ea" />,
        run: () => setSleepTimer('minutes', 30),
      },
      {
        id: 'overlay-lyrics',
        label: capabilities.isAndroid ? '开关系统级悬浮穿透歌词' : '开关独立桌面悬浮歌词窗',
        icon: <Monitor size={14} color="#e5e5ea" />,
        run: () => toggleDesktopLyrics(),
      },
      ...(!capabilities.isAndroid
        ? [
            {
              id: 'overlay-mini',
              label: '开关迷你悬浮胶囊窗',
              icon: <Monitor size={14} color="#e5e5ea" />,
              run: () => toggleMiniCapsule(),
            },
          ]
        : []),
      {
        id: 'perf-hud',
        label: capabilities.isAndroid
          ? '开关实时性能诊断浮层'
          : capabilities.isMac
            ? '开关实时性能诊断浮层 (⇧⌘P)'
            : '开关实时性能诊断浮层 (Ctrl+Shift+P)',
        icon: <Activity size={14} color="#e5e5ea" />,
        run: () => setPerfHudOpen(!perfHudOpen),
      },
    ],
    [
      capabilities.isAndroid,
      capabilities.isMac,
      updateVisualSettings,
      navigate,
      setSleepTimer,
      toggleDesktopLyrics,
      toggleMiniCapsule,
      setPerfHudOpen,
      perfHudOpen,
    ]
  );

  const modActions = useMemo(() => {
    if (modSnapshot.safeMode) return [];
    const items: Array<{ id: string; label: string; subtitle?: string; icon: React.ReactNode; run: () => void }> = [];
    for (const pg of modSnapshot.navPages) {
      items.push({
        id: `mod-nav-${pg.modId}-${pg.slotId}`,
        label: `打开 Mod 扩展页：${pg.title || pg.modName}`,
        subtitle: pg.modName,
        icon: <Sparkles size={14} color="var(--mh-accent)" />,
        run: () => {
          window.dispatchEvent(new CustomEvent('aurune:open-mod-nav', { detail: { modId: pg.modId } }));
        },
      });
    }
    for (const cmd of modSnapshot.commands ?? []) {
      items.push({
        id: `mod-cmd-${cmd.modId}-${cmd.commandId}`,
        label: `${cmd.title}${cmd.subtitle ? ` — ${cmd.subtitle}` : ''}`,
        subtitle: cmd.modName,
        icon: <Command size={14} color="var(--mh-accent)" />,
        run: () => {
          getModRuntime().dispatchCommand(cmd.modId, cmd.commandId);
        },
      });
    }
    return items;
  }, [modSnapshot.safeMode, modSnapshot.navPages, modSnapshot.commands]);

  const filteredModActions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return modActions.slice(0, 6);
    return modActions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        (a.subtitle ? a.subtitle.toLowerCase().includes(q) : false)
    );
  }, [query, modActions]);

  const filteredActions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return quickActions.slice(0, 5);
    return quickActions.filter((a) => a.label.toLowerCase().includes(q));
  }, [query, quickActions]);

  const { shouldRender, isExiting } = useAnimatedPresence(open, 170);
  if (!shouldRender) return null;

  const looksLikeAiRequest =
    query.trim().length >= 3 &&
    /接|排|下一首|人声|纯音乐|器乐|安静|过渡|半小时|推荐|来一首|助眠|提神|calm|vocal|instrumental/.test(
      query.toLowerCase()
    );

  return (
    <div
      data-testid="command-bar-backdrop"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 95,
        background: 'rgba(0, 0, 0, 0.52)',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        padding:
          'calc(min(11dvh, 72px) + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(12px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(14px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(12px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
        boxSizing: 'border-box',
      }}
      onClick={() => setOpen(false)}
    >
      <MeloGlass
        dense
        interactive={false}
        data-testid="command-bar"
        className={`mh-presence-modal ${isExiting ? 'is-exiting' : ''}`}
        style={{
          width: 'min(620px, 100%)',
          maxHeight: '100%',
          padding: 16,
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 12, borderBottom: '1px solid rgba(255,255,255,0.12)', flexShrink: 0 }}>
          <Command size={16} color="#ffffff" />
          <input
            ref={inputRef}
            data-testid="command-bar-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
                return;
              }
              if (e.key === 'Enter') {
                if (looksLikeAiRequest || matchingTracks.length === 0) {
                  if (query.trim()) void askAiCopilot(query.trim());
                } else if (matchingTracks[0]) {
                  const targetId = matchingTracks[0].trackId;
                  const list = allLibraryOrderIds.includes(targetId)
                    ? allLibraryOrderIds
                    : [targetId, ...allLibraryOrderIds];
                  void playTrackFromList(list, targetId, 'manual', true);
                  setOpen(false);
                }
              }
            }}
            placeholder="搜歌 / 切场景 / 睡眠定时 / 或直接对 AI 说：等这首播完，接一首人声少一点的…"
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              color: '#ffffff',
              fontSize: 15,
              outline: 'none',
            }}
          />
          <span style={{ fontSize: 11, color: 'var(--mh-mist)', opacity: 0.7 }}>ESC 关闭</span>
        </div>

        <div
          style={{
            flex: '1 1 auto',
            minHeight: 0,
            maxHeight: 420,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
            touchAction: 'pan-y',
            marginTop: 10,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          {/* Direct AI Copilot Action */}
          {query.trim().length > 0 && (
            <button
              data-testid="command-bar-ai-run"
              className="mh-btn mh-btn-active"
              style={{ justifyContent: 'flex-start', padding: '10px 12px', textAlign: 'left' }}
              onClick={() => void askAiCopilot(query.trim())}
            >
              <Sparkles size={15} color="#ffffff" />
              <span>交给 AI 听歌副驾 2.0：「{query.trim()}」</span>
            </button>
          )}

          {/* Matching Tracks with Platform Source Badges & Play Next Toggle */}
          {matchingTracks.length > 0 && (
            <div>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)', padding: '4px 6px' }}>
                <Search size={11} style={{ verticalAlign: -1, marginRight: 4 }} />
                曲库直达
              </div>
              {matchingTracks.map((t, idx) => {
                const playNextQid = playNextQueueIds[t.trackId];
                const isPlayNext = Boolean(
                  playNextQid &&
                    playNextQid !== currentQueueItemId &&
                    queueItems.some((q) => q.queueItemId === playNextQid)
                );
                return (
                  <div
                    key={t.trackId}
                    data-testid={`command-bar-track-${idx}`}
                    className="mh-track-row-glow"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '4px 8px',
                      borderRadius: 10,
                    }}
                  >
                    <button
                      type="button"
                      style={{
                        flex: 1,
                        minWidth: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        border: 'none',
                        background: 'transparent',
                        color: '#fffdf8',
                        cursor: 'pointer',
                        padding: '4px 2px',
                        textAlign: 'left',
                      }}
                      onClick={() => {
                        const list = allLibraryOrderIds.includes(t.trackId)
                          ? allLibraryOrderIds
                          : [t.trackId, ...allLibraryOrderIds];
                        void playTrackFromList(list, t.trackId, 'manual', true);
                        setOpen(false);
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                        <PlatformLogoBadge source={t.source} size={16} />
                        <span
                          style={{
                            fontSize: 13,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {t.title}
                        </span>
                      </span>
                      <span
                        style={{
                          fontSize: 11,
                          color: 'var(--mh-text-muted)',
                          flexShrink: 0,
                        }}
                      >
                        {t.artist} · {getTrackModBadgeLabel(t) || PLATFORM_DISPLAY_NAME[t.source]} · {t.audioSpec?.codec || 'AUDIO'}
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`mh-btn ${isPlayNext ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                      style={{ padding: 5, flexShrink: 0 }}
                      title={isPlayNext ? '已设为下一首播放（点击取消）' : '下一首播放'}
                      onClick={(e) => {
                        e.stopPropagation();
                        void enqueuePlayNext(t.trackId, t.title);
                      }}
                    >
                      {isPlayNext ? (
                        <Check size={12} color="var(--mh-accent)" />
                      ) : (
                        <ListPlus size={12} color="var(--mh-accent-soft)" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Mod Nav Pages & Commands */}
          {filteredModActions.length > 0 && (
            <div data-testid="command-bar-mod-section">
              <div style={{ fontSize: 11, color: 'var(--mh-mist)', padding: '4px 6px' }}>
                <Sparkles size={11} style={{ verticalAlign: -1, marginRight: 4 }} />
                Mod 扩展与命令
              </div>
              {filteredModActions.map((act) => (
                <button
                  key={act.id}
                  data-testid={`command-bar-${act.id}`}
                  className="mh-btn mh-btn-ghost"
                  style={{ width: '100%', justifyContent: 'space-between', padding: '8px 10px' }}
                  onClick={() => {
                    act.run();
                    setOpen(false);
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    {act.icon}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {act.label}
                    </span>
                  </span>
                  {act.subtitle && (
                    <span style={{ fontSize: 10.5, color: 'var(--mh-text-muted)', flexShrink: 0 }}>
                      {act.subtitle}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}

          {/* Quick Controls */}
          {filteredActions.length > 0 && (
            <div>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)', padding: '4px 6px' }}>快捷控场</div>
              {filteredActions.map((act) => (
                <button
                  key={act.id}
                  className="mh-btn mh-btn-ghost"
                  style={{ width: '100%', justifyContent: 'flex-start', padding: '8px 10px' }}
                  onClick={() => {
                    void act.run();
                    setOpen(false);
                  }}
                >
                  {act.icon}
                  <span>{act.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </MeloGlass>
    </div>
  );
};
