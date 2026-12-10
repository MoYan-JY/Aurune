// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  ListMusic,
  ListPlus,
  Play,
  Search,
  Volume2,
  X,
} from 'lucide-react';
import { pinyin } from 'pinyin-pro';
import { mergeTracksBySong, type Track } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { PlatformLogoBadge, getTrackModBadgeLabel } from './PlatformBadge';
import { usePlayerStore } from '../stores/usePlayerStore';

// Lazily cached pinyin initials so searching 1,000+ songs never blocks the main thread!
const pinyinInitialCache = new Map<string, string>();

function getPinyinInitials(key: string): string {
  const cached = pinyinInitialCache.get(key);
  if (cached !== undefined) return cached;
  try {
    const computed = pinyin(key, { pattern: 'first', toneType: 'none' })
      .replace(/\s+/g, '')
      .toLowerCase();
    pinyinInitialCache.set(key, computed);
    return computed;
  } catch {
    pinyinInitialCache.set(key, '');
    return '';
  }
}

export const StageSongDirectory: React.FC<{ chromeVisible: boolean }> = ({ chromeVisible }) => {
  const open = usePlayerStore((s) => s.stageDirectoryOpen);
  const setOpen = usePlayerStore((s) => s.setStageDirectoryOpen);
  const tracks = usePlayerStore((s) => s.tracks);
  const queueItems = usePlayerStore((s) => s.queueItems);
  const playNextQueueIds = usePlayerStore((s) => s.playNextQueueIds);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const currentQueueItemId = usePlayerStore((s) => s.currentQueueItemId);
  const playing = usePlayerStore((s) => s.playing);

  const playTrackFromList = usePlayerStore((s) => s.playTrackFromList);
  const playQueueItem = usePlayerStore((s) => s.playQueueItem);
  const enqueuePlayNext = usePlayerStore((s) => s.enqueuePlayNext);
  const reorderQueue = usePlayerStore((s) => s.reorderQueue);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [mode, setMode] = useState<'library' | 'queue'>('library');
  const [query, setQuery] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);
  const [queueDrag, setQueueDrag] = useState<{ fromIdx: number; overIdx: number; offsetY: number } | null>(null);
  const suppressClickRef = useRef(false);
  const dragCtxRef = useRef<{
    fromIdx: number;
    overIdx: number;
    startY: number;
    activated: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);

  const canDragQueue = mode === 'queue' && !query.trim() && queueItems.length >= 2;

  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const ctx = dragCtxRef.current;
      if (!ctx) return;
      const dy = ev.clientY - ctx.startY;
      if (!ctx.activated) {
        if (Math.abs(dy) < 7) return;
        if (ev.pointerType === 'touch') {
          // On touch screens, moving before long-press activates means vertical scrolling!
          if (ctx.timer) {
            clearTimeout(ctx.timer);
            ctx.timer = null;
          }
          dragCtxRef.current = null;
          return;
        }
        if (ctx.timer) {
          clearTimeout(ctx.timer);
          ctx.timer = null;
        }
        ctx.activated = true;
      }
      ev.preventDefault();
      const rowStep = 52;
      const overIdx = Math.max(
        0,
        Math.min(queueItems.length - 1, ctx.fromIdx + Math.round(dy / rowStep))
      );
      ctx.overIdx = overIdx;
      setQueueDrag({ fromIdx: ctx.fromIdx, overIdx, offsetY: dy });
    };

    const onUp = () => {
      const ctx = dragCtxRef.current;
      if (!ctx) return;
      if (ctx.timer) clearTimeout(ctx.timer);
      dragCtxRef.current = null;
      if (ctx.activated) {
        suppressClickRef.current = true;
        setTimeout(() => {
          suppressClickRef.current = false;
        }, 120);
        if (ctx.overIdx !== ctx.fromIdx) {
          void reorderQueue(ctx.fromIdx, ctx.overIdx).then(() => {
            pushToast('已调整播放队列顺序', 'info');
          });
        }
      }
      setQueueDrag(null);
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [queueItems.length, reorderQueue, pushToast]);

  const startQueueRowPress = (idx: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (!canDragQueue || e.button !== 0) return;
    if ((e.target as Element).closest('[data-testid^="stage-dir-next-"]')) return;
    const isGrip = Boolean((e.target as Element).closest('[data-drag-grip="true"]'));
    if (dragCtxRef.current?.timer) clearTimeout(dragCtxRef.current.timer);
    const ctx = {
      fromIdx: idx,
      overIdx: idx,
      startY: e.clientY,
      activated: isGrip,
      timer: null as ReturnType<typeof setTimeout> | null,
    };
    dragCtxRef.current = ctx;
    if (isGrip) {
      setQueueDrag({ fromIdx: idx, overIdx: idx, offsetY: 0 });
    } else {
      ctx.timer = setTimeout(() => {
        if (dragCtxRef.current !== ctx) return;
        ctx.activated = true;
        ctx.timer = null;
        setQueueDrag({ fromIdx: idx, overIdx: idx, offsetY: 0 });
      }, 160);
    }
  };

  const mergedLibrary = useMemo(() => (open ? mergeTracksBySong(tracks) : []), [open, tracks]);

  const activeQueueIds = useMemo(() => new Set(queueItems.map((q) => q.queueItemId)), [queueItems]);

  const filteredRows = useMemo(() => {
    if (!open) return [];
    const q = query.trim().toLowerCase();
    if (mode === 'queue') {
      return queueItems
        .filter((item) => Boolean(item.track))
        .filter((item) => {
          if (!q) return true;
          const t = item.track!;
          const hay = `${t.title} ${t.artist} ${t.album}`.toLowerCase();
          if (hay.includes(q)) return true;
          return getPinyinInitials(`${t.title} ${t.artist}`).includes(q);
        })
        .map((item) => ({
          key: item.queueItemId,
          queueItemId: item.queueItemId,
          track: item.track as Track,
          sources: [item.track!.source] as Track['source'][],
        }));
    }

    return mergedLibrary
      .filter((entry) => {
        if (!q) return true;
        const t = entry.primary;
        const hay = `${t.title} ${t.artist} ${t.album}`.toLowerCase();
        if (hay.includes(q)) return true;
        return getPinyinInitials(`${t.title} ${t.artist}`).includes(q);
      })
      .map((entry) => ({
        key: entry.key,
        queueItemId: null as string | null,
        track: entry.primary,
        sources: entry.sources,
      }));
  }, [open, mode, query, queueItems, mergedLibrary]);

  const orderedTrackIds = useMemo(
    () => filteredRows.map((r) => r.track.trackId),
    [filteredRows]
  );

  const virtualizer = useVirtualizer({
    count: filteredRows.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 52,
    overscan: 6,
  });

  // --- Morph choreography: 先让框体撑开，框大体成型后再自上而下铺开内部组件 ----
  const [expanded, setExpanded] = useState(open);
  const [contentIn, setContentIn] = useState(open);

  useEffect(() => {
    if (open) {
      setExpanded(true);
      const t = setTimeout(() => setContentIn(true), 230);
      return () => clearTimeout(t);
    }
    // 收起：内容自下而上先退场，框体再缩回胶囊
    setContentIn(false);
    const t = setTimeout(() => setExpanded(false), 250);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!contentIn) return;
    virtualizer.measure();
    const onResize = () => {
      requestAnimationFrame(() => virtualizer.measure());
    };
    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('orientationchange', onResize, { passive: true });
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, [contentIn, virtualizer]);

  const STAGGER_COUNT = 4;
  const blockStyle = (i: number): React.CSSProperties => ({
    opacity: contentIn ? 1 : 0,
    transform: contentIn ? 'translateY(0)' : 'translateY(10px)',
    transition: 'opacity 280ms ease, transform 340ms cubic-bezier(0.22, 1, 0.36, 1)',
    transitionDelay: `${(contentIn ? i : STAGGER_COUNT - 1 - i) * 60}ms`,
    pointerEvents: contentIn ? 'auto' : 'none',
  });

  return (
    <div
      data-stage-ui="true"
      data-testid={expanded ? 'stage-song-directory' : 'stage-directory-rail'}
      className={`mh-liquid-surface mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
      onWheel={(e) => e.stopPropagation()}
      style={{
        position: 'absolute',
        right: 8,
        top: expanded ? 8 : 'calc(50% - 66px)',
        height: expanded ? 'calc(100% - 90px)' : 132,
        width: expanded ? 'clamp(292px, 23vw, 368px)' : 44,
        borderRadius: expanded ? 22 : 999,
        zIndex: 45,
        pointerEvents: 'auto',
        display: 'flex',
        overflow: 'hidden',
        transition:
          'width 340ms cubic-bezier(0.22, 1, 0.36, 1), height 380ms cubic-bezier(0.22, 1, 0.36, 1), top 380ms cubic-bezier(0.22, 1, 0.36, 1), border-radius 320ms ease',
      }}
    >
      {/* Collapsed rail (‹ 歌曲目录) */}
      <button
        type="button"
        data-testid="stage-directory-toggle"
        onClick={() => setOpen(true)}
        title="展开右侧歌曲目录"
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          border: 'none',
          background: 'transparent',
          color: 'var(--mh-accent-soft)',
          cursor: 'pointer',
          fontSize: 11,
          letterSpacing: 1.5,
          opacity: expanded ? 0 : 1,
          transform: expanded ? 'scale(0.9)' : 'scale(1)',
          // 收起时等框体基本缩回再浮现，避免宽框里露出竖排文字
          transition: 'opacity 150ms ease, transform 200ms ease',
          transitionDelay: expanded ? '0ms' : '180ms',
          pointerEvents: expanded ? 'none' : 'auto',
        }}
      >
        <ChevronLeft size={14} color="var(--mh-accent)" />
        <span style={{ writingMode: 'vertical-rl', textOrientation: 'upright' }}>歌曲目录</span>
      </button>

      {/* Expanded panel content — 4 blocks staggered top → bottom */}
      <div
        className="mh-stage-dir-inner"
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
          height: '100%',
          minWidth: 0,
          padding: '14px 12px 10px',
          gap: 10,
        }}
      >
          {/* Header + Collapse Button */}
          <div className="mh-stage-dir-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexShrink: 0, ...blockStyle(0) }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <ListMusic size={15} color="var(--mh-accent)" />
              <span style={{ fontSize: 14, fontWeight: 600, color: '#fffdf8' }}>歌曲目录</span>
              <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>{filteredRows.length} 首</span>
            </div>
            <button
              type="button"
              data-testid="stage-directory-collapse"
              className="mh-btn mh-btn-ghost"
              style={{ padding: '4px 8px', fontSize: 11.5 }}
              onClick={() => setOpen(false)}
              title="收起歌曲目录"
            >
              收起 <ChevronRight size={13} />
            </button>
          </div>

          {/* Mode Tabs: Full Library vs Current Queue */}
          <div
            className="mh-stage-dir-tabs"
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 4,
              padding: 3,
              borderRadius: 12,
              background: 'rgba(10, 9, 8, 0.3)',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              flexShrink: 0,
              ...blockStyle(1),
            }}
          >
            <button
              type="button"
              className={`mh-btn ${mode === 'library' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
              style={{ padding: '5px 8px', fontSize: 11.5, borderRadius: 9 }}
              onClick={() => setMode('library')}
            >
              全部曲库 ({mergedLibrary.length})
            </button>
            <button
              type="button"
              className={`mh-btn ${mode === 'queue' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
              style={{ padding: '5px 8px', fontSize: 11.5, borderRadius: 9 }}
              onClick={() => setMode('queue')}
            >
              播放队列 ({queueItems.length})
            </button>
          </div>

          {/* Quick Search Input */}
          <div style={{ position: 'relative', flexShrink: 0, ...blockStyle(2) }}>
            <Search
              size={13}
              style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', opacity: 0.6 }}
            />
            <input
              data-testid="stage-directory-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="快搜歌名 / 歌手 / 拼音…"
              style={{
                width: '100%',
                padding: '6px 28px 6px 30px',
                borderRadius: 11,
                border: '1px solid rgba(255, 255, 255, 0.16)',
                background: 'rgba(10, 9, 8, 0.34)',
                color: '#fffdf8',
                fontSize: 12,
                outline: 'none',
              }}
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                style={{
                  position: 'absolute',
                  right: 7,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--mh-mist)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  padding: 2,
                }}
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* Virtualized Smooth-Scroll Track Viewport */}
          <div
            ref={listRef}
            data-testid="stage-directory-scroll"
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              overflowX: 'hidden',
              overscrollBehavior: 'contain',
              contain: 'strict',
              paddingRight: 2,
              ...blockStyle(3),
            }}
          >
            {filteredRows.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '32px 10px', fontSize: 12, color: 'var(--mh-text-muted)' }}>
                暂无匹配曲目
              </div>
            ) : (
              <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
                {virtualizer.getVirtualItems().map((vRow) => {
                  const row = filteredRows[vRow.index];
                  const t = row.track;
                  const isCurrent =
                    mode === 'queue'
                      ? row.queueItemId === currentQueueItemId
                      : currentTrack?.trackId === t.trackId;
                  const playNextQid = playNextQueueIds[t.trackId];
                  const isPlayNext = Boolean(
                    playNextQid &&
                      playNextQid !== currentQueueItemId &&
                      activeQueueIds.has(playNextQid)
                  );

                  const isDragged = canDragQueue && queueDrag?.fromIdx === vRow.index;
                  const isDropTarget =
                    canDragQueue &&
                    queueDrag !== null &&
                    queueDrag.overIdx === vRow.index &&
                    queueDrag.fromIdx !== vRow.index;

                  return (
                    <div
                      key={row.key}
                      data-testid={`stage-dir-row-${vRow.index}`}
                      className="mh-track-row-glow"
                      onPointerDown={(e) => startQueueRowPress(vRow.index, e)}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        height: 48,
                        transform: `translateY(${vRow.start + (isDragged ? queueDrag.offsetY : 0)}px)${isDragged ? ' scale(1.02)' : ''}`,
                        zIndex: isDragged ? 20 : 1,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '0 8px',
                        borderRadius: 11,
                        background: isDragged
                          ? 'rgba(var(--mh-accent-rgb), 0.26)'
                          : isCurrent
                            ? 'rgba(var(--mh-accent-rgb), 0.16)'
                            : 'transparent',
                        borderColor: isDragged
                          ? 'rgba(var(--mh-accent-rgb), 0.85)'
                          : isCurrent
                            ? 'rgba(var(--mh-accent-rgb), 0.42)'
                            : 'transparent',
                        boxShadow: isDragged
                          ? '0 12px 26px rgba(0,0,0,0.6), 0 0 18px rgba(var(--mh-accent-rgb), 0.35)'
                          : isDropTarget && queueDrag.fromIdx > vRow.index
                            ? 'inset 0 2.5px 0 rgba(var(--mh-accent-rgb), 0.96)'
                            : isDropTarget && queueDrag.fromIdx < vRow.index
                              ? 'inset 0 -2.5px 0 rgba(var(--mh-accent-rgb), 0.96)'
                              : undefined,
                        cursor: canDragQueue ? (isDragged ? 'grabbing' : 'grab') : undefined,
                        userSelect: queueDrag ? 'none' : undefined,
                      }}
                    >
                      {canDragQueue && (
                        <span
                          data-drag-grip="true"
                          title="长按上下拖拽调序"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            color: isDragged ? 'var(--mh-accent)' : 'rgba(235, 228, 214, 0.36)',
                            flexShrink: 0,
                          }}
                        >
                          <GripVertical size={12} />
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (suppressClickRef.current) return;
                          if (mode === 'queue' && row.queueItemId) {
                            void playQueueItem(row.queueItemId, true, 0);
                          } else {
                            void playTrackFromList(orderedTrackIds, t.trackId, 'manual', false);
                          }
                        }}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          border: 'none',
                          background: 'transparent',
                          color: 'inherit',
                          textAlign: 'left',
                          cursor: 'pointer',
                          padding: 0,
                        }}
                      >
                        <span
                          style={{
                            width: 18,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}
                        >
                          {isCurrent && playing ? (
                            <Volume2 size={13} color="var(--mh-accent)" />
                          ) : (
                            <Play
                              size={12}
                              color={isCurrent ? 'var(--mh-accent)' : 'rgba(235, 228, 214, 0.5)'}
                            />
                          )}
                        </span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                            <span
                              style={{
                                fontSize: 12.5,
                                fontWeight: isCurrent ? 600 : 400,
                                color: isCurrent ? 'var(--mh-accent-soft)' : '#fffdf8',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {t.title}
                            </span>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
                              {row.sources.map((src) => (
                                <PlatformLogoBadge
                                  key={src}
                                  source={src}
                                  badgeLabel={src === 'mod' ? getTrackModBadgeLabel(t) : undefined}
                                  size={13}
                                />
                              ))}
                            </span>
                          </div>
                          <div
                            style={{
                              fontSize: 11,
                              color: 'var(--mh-text-muted)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              marginTop: 1,
                            }}
                          >
                            {t.artist}
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        data-testid={`stage-dir-next-${vRow.index}`}
                        data-play-next-active={isPlayNext ? 'true' : 'false'}
                        className={`mh-btn ${isPlayNext ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                        style={{ padding: 5, flexShrink: 0 }}
                        title={isPlayNext ? '已设为下一首播放（点击取消）' : '下一首播放'}
                        onClick={(e) => {
                          e.stopPropagation();
                          void enqueuePlayNext(t.trackId, t.title);
                        }}
                      >
                        {isPlayNext ? (
                          <Check size={13} color="var(--mh-accent)" />
                        ) : (
                          <ListPlus size={13} color="var(--mh-accent-soft)" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
      </div>
    </div>
  );
};
