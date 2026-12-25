// SPDX-License-Identifier: GPL-3.0-only

﻿import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  CalendarDays,
  Check,
  Command,
  CornerDownLeft,
  Flame,
  FlaskConical,
  Home,
  ImageIcon,
  Images,
  Keyboard,
  Library,
  ListMusic,
  ListPlus,
  Monitor,
  Moon,
  Orbit,
  Search,
  Shuffle,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  User,
  Waves,
} from 'lucide-react';
import { applyScene, rerollScene } from '../components/scene-library/sceneActions';
import { pinyin } from 'pinyin-pro';
import { LYRIC_SCENE_ENTRIES, MODE_SCENE_ENTRIES, mergeTracksBySong, type Track } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { PLATFORM_DISPLAY_NAME, PlatformLogoBadge, getTrackModBadgeLabel } from '../components/PlatformBadge';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { getModRuntime, useModRuntimeSnapshot } from '../mods/modRuntimeBridge';
import { usePlayerStore } from '../stores/usePlayerStore';
import { TrackCover } from '../components/ui/TrackCover';

const pinyinCache = new Map<string, string>();

/** Every word of the query has to be in the text, its pinyin or its pinyin initials. */
export function matchesCommand(text: string, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hay = text.toLowerCase();
  if (words.every((w) => hay.includes(w))) return true;
  if (!/[\u4e00-\u9fff]/.test(hay)) return false;
  let sound = pinyinCache.get(hay);
  if (sound === undefined) {
    try {
      const full = pinyin(hay, { toneType: 'none', type: 'array' }).join('');
      const first = pinyin(hay, { pattern: 'first', toneType: 'none', type: 'array' }).join('');
      sound = `${full} ${first}`.toLowerCase();
    } catch {
      sound = '';
    }
    pinyinCache.set(hay, sound);
  }
  return words.every((w) => hay.includes(w) || sound!.includes(w));
}

interface BarItem {
  id: string;
  group: string;
  icon: React.ReactNode;
  label: string;
  hint?: string;
  testId?: string;
  track?: Track;
  run: () => unknown;
}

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
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActive(0);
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
    return tracks.filter((t) => matchesCommand(`${t.title} ${t.artist} ${t.album}`, q)).slice(0, 6);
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
        id: 'scene-library',
        label: '打开场景库：看图挑舞台、调参数',
        icon: <Images size={14} color="#e5e5ea" />,
        run: () => {
          navigate('stage');
          usePlayerStore.getState().setStageWorkbenchOpen(true);
        },
      },
      {
        id: 'scene-reroll',
        label: '随机换一个舞台场景（舞台页按 S）',
        icon: <Shuffle size={14} color="#e5e5ea" />,
        run: () => {
          navigate('stage');
          rerollScene();
        },
      },
      { id: 'go-home', label: '去主页', icon: <Home size={14} />, run: () => navigate('home') },
      { id: 'go-library', label: '去曲库', icon: <Library size={14} />, run: () => navigate('library') },
      { id: 'go-stage', label: '去 3D 舞台', icon: <Orbit size={14} />, run: () => navigate('stage') },
      {
        id: 'open-queue',
        label: '打开播放队列',
        icon: <ListMusic size={14} />,
        run: () => usePlayerStore.getState().setQueueOpen(true),
      },
      {
        id: 'open-settings',
        label: '打开空间调景与设置',
        icon: <SlidersHorizontal size={14} />,
        run: () => usePlayerStore.getState().setScenePanelOpen(true),
      },
      {
        id: 'open-me',
        label: '打开我的：个人中心、主题与账号',
        icon: <User size={14} />,
        run: () => usePlayerStore.getState().setMePanelOpen(true),
      },
      {
        id: 'open-acoustic',
        label: '打开声学实验室：均衡器与音效',
        icon: <FlaskConical size={14} />,
        run: () => usePlayerStore.getState().setAcousticLabOpen(true),
      },
      {
        id: 'open-stems',
        label: '打开分轨工坊：人声分离与升降调',
        icon: <Sliders size={14} />,
        run: () => usePlayerStore.getState().setStemPopoverOpen(true),
      },
      {
        id: 'open-soundscape',
        label: '打开声景：雨声、海浪与空间混响',
        icon: <Waves size={14} />,
        run: () => usePlayerStore.getState().setSoundscapePopoverOpen(true),
      },
      {
        id: 'open-notes',
        label: '写这首歌的笔记',
        icon: <BookOpen size={14} />,
        run: () => usePlayerStore.getState().openSongNotesModal(),
      },
      {
        id: 'open-poster',
        label: '做一张歌词海报',
        icon: <ImageIcon size={14} />,
        run: () => usePlayerStore.getState().setLyricPosterOpen(true),
      },
      {
        id: 'open-wrapped',
        label: '打开时光年鉴：听歌统计',
        icon: <CalendarDays size={14} />,
        run: () => usePlayerStore.getState().setWrappedModalOpen(true),
      },
      ...(!capabilities.isAndroid
        ? [
            {
              id: 'open-shortcuts',
              label: '查看全部快捷键',
              icon: <Keyboard size={14} />,
              run: () => window.dispatchEvent(new Event('aurune:open-shortcuts')),
            },
          ]
        : []),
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
    return quickActions.filter((a) => matchesCommand(a.label, q)).slice(0, 8);
  }, [query, quickActions]);

  const matchingScenes = useMemo(() => {
    const q = query.trim();
    if (!q) return [];
    return [...LYRIC_SCENE_ENTRIES, ...MODE_SCENE_ENTRIES]
      .filter((e) => matchesCommand(`${e.name} ${e.sub}`, q))
      .slice(0, 5);
  }, [query]);

  const { shouldRender, isExiting } = useAnimatedPresence(open, 170);

  const looksLikeAiRequest =
    query.trim().length >= 3 &&
    /接|排|下一首|人声|纯音乐|器乐|安静|过渡|半小时|推荐|来一首|助眠|提神|calm|vocal|instrumental/.test(
      query.toLowerCase()
    );

  const items = useMemo<BarItem[]>(() => {
    const q = query.trim();
    const playFrom = (t: Track) => {
      const list = allLibraryOrderIds.includes(t.trackId) ? allLibraryOrderIds : [t.trackId, ...allLibraryOrderIds];
      void playTrackFromList(list, t.trackId, 'manual', true);
    };
    const songs: BarItem[] = matchingTracks.map((t, idx) => ({
      id: `track-${t.trackId}`,
      group: q ? '歌曲' : '曲库里的歌',
      icon: <TrackCover track={t} size={30} />,
      label: t.title,
      hint: `${t.artist} · ${getTrackModBadgeLabel(t) || PLATFORM_DISPLAY_NAME[t.source]}`,
      testId: `command-bar-track-${idx}`,
      track: t,
      run: () => playFrom(t),
    }));
    const scenes: BarItem[] = matchingScenes.map((e) => ({
      id: `scene-${e.id}`,
      group: '舞台场景',
      icon: <Orbit size={14} />,
      label: e.name,
      hint: e.sub,
      testId: `command-bar-scene-${e.id}`,
      run: () => {
        navigate('stage');
        applyScene(e.id);
      },
    }));
    const mods: BarItem[] = filteredModActions.map((a) => ({
      id: a.id,
      group: 'Mod 扩展与命令',
      icon: a.icon,
      label: a.label,
      hint: a.subtitle,
      testId: `command-bar-${a.id}`,
      run: a.run,
    }));
    const actions: BarItem[] = filteredActions.map((a) => ({ id: a.id, group: '操作', icon: a.icon, label: a.label, run: a.run }));
    const ai: BarItem[] = q
      ? [
          {
            id: 'ai',
            group: 'AI 副驾',
            icon: <Sparkles size={15} color="var(--mh-accent)" />,
            label: `交给 AI 听歌副驾：「${q}」`,
            testId: 'command-bar-ai-run',
            run: () => askAiCopilot(q),
          },
        ]
      : [];
    const found = [...songs, ...scenes, ...actions, ...mods];
    // A sentence for the assistant goes first; otherwise it is the last resort under what was found
    return looksLikeAiRequest ? [...ai, ...found] : [...found, ...ai];
  }, [
    query,
    matchingTracks,
    matchingScenes,
    filteredActions,
    filteredModActions,
    looksLikeAiRequest,
    allLibraryOrderIds,
    playTrackFromList,
    askAiCopilot,
    navigate,
  ]);

  const activeIdx = Math.min(active, items.length - 1);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx, items]);

  if (!shouldRender) return null;

  const runItem = (it: BarItem | undefined) => {
    if (!it) return;
    setOpen(false);
    void it.run();
  };

  return (
    <div
      data-testid="command-bar-backdrop"
      className={`mh-presence-scrim${isExiting ? ' is-exiting' : ''}`}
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
        className={`mh-cmd mh-presence-modal ${isExiting ? 'is-exiting' : ''}`}
        style={{
          width: 'min(640px, 100%)',
          maxHeight: '100%',
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mh-cmd-field">
          <Search size={17} />
          <input
            ref={inputRef}
            data-testid="command-bar-input"
            className="mh-bare-input"
            role="combobox"
            aria-expanded="true"
            aria-controls="mh-cmd-list"
            aria-activedescendant={activeIdx >= 0 ? `mh-cmd-${activeIdx}` : undefined}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              // The Enter that ends pinyin input belongs to the input method
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'Escape') {
                e.stopPropagation();
                setOpen(false);
              } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                const n = items.length;
                if (n > 0) setActive((activeIdx + (e.key === 'ArrowDown' ? 1 : -1) + n) % n);
              } else if (e.key === 'Enter') {
                runItem(items[activeIdx]);
              } else {
                return;
              }
              e.preventDefault();
            }}
            placeholder="搜歌、切场景、开功能，或直接对 AI 说"
          />
          {!capabilities.isAndroid && <kbd>Esc</kbd>}
        </div>

        <div ref={listRef} id="mh-cmd-list" role="listbox" className="mh-cmd-list">
          {items.map((it, idx) => {
            const t = it.track;
            const qid = t ? playNextQueueIds[t.trackId] : undefined;
            const isPlayNext = Boolean(
              qid && qid !== currentQueueItemId && queueItems.some((q) => q.queueItemId === qid)
            );
            return (
              <React.Fragment key={it.id}>
                {it.group !== items[idx - 1]?.group && <div className="mh-cmd-group">{it.group}</div>}
                <div
                  id={`mh-cmd-${idx}`}
                  role="option"
                  aria-selected={idx === activeIdx}
                  data-testid={it.testId}
                  className="mh-cmd-item"
                  onPointerMove={(e) => e.pointerType === 'mouse' && idx !== activeIdx && setActive(idx)}
                  onClick={() => runItem(it)}
                >
                  <span className="mh-cmd-icon">{it.icon}</span>
                  <span className="mh-cmd-label">{it.label}</span>
                  {t && <PlatformLogoBadge source={t.source} badgeLabel={getTrackModBadgeLabel(t)} size={14} />}
                  {it.hint && <span className="mh-cmd-hint">{it.hint}</span>}
                  {t && (
                    <button
                      type="button"
                      tabIndex={-1}
                      className={`mh-btn ${isPlayNext ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                      style={{ padding: 5, flexShrink: 0 }}
                      title={isPlayNext ? '已设为下一首播放（点击取消）' : '下一首播放'}
                      onClick={(e) => {
                        e.stopPropagation();
                        void enqueuePlayNext(t.trackId, t.title);
                      }}
                    >
                      {isPlayNext ? <Check size={12} color="var(--mh-accent)" /> : <ListPlus size={12} />}
                    </button>
                  )}
                  <CornerDownLeft className="mh-cmd-enter" size={13} aria-hidden="true" />
                </div>
              </React.Fragment>
            );
          })}
        </div>
        {!capabilities.isAndroid && (
          <div className="mh-cmd-foot">
            <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
            <span><kbd>Enter</kbd> 执行</span>
            <span><kbd>?</kbd> 在别处按，看全部快捷键</span>
          </div>
        )}
      </MeloGlass>
    </div>
  );
};
