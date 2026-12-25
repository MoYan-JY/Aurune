// SPDX-License-Identifier: GPL-3.0-only

﻿import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  GripVertical,
  ListMusic,
  ListOrdered,
  LocateFixed,
  Repeat,
  Repeat1,
  Shuffle,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { PlayMode } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { PlatformLogoBadge, getTrackModBadgeLabel } from './PlatformBadge';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { usePlayerStore } from '../stores/usePlayerStore';
import { TrackCover } from './ui/TrackCover';
import { openTrackMenu } from './ui/trackMenu';
import { useFlipRows } from '../hooks/useFlipRows';

const MODE_ORDER: PlayMode[] = ['sequence', 'repeat_all', 'repeat_one', 'shuffle'];
const MODE_LABEL: Record<PlayMode, string> = {
  sequence: '顺序播放',
  repeat_all: '列表循环',
  repeat_one: '单曲循环',
  shuffle: '随机播放',
};

interface QueueDragState {
  fromIdx: number;
  overIdx: number;
  /** Height of the lifted row with its gap: how far the others move aside */
  gap: number;
  /** The order this drag started from; a newer one is already sorted, so nothing moves aside any more */
  epoch: number;
}

/** How far a row steps aside while another one is dragged from `from` to `over`. */
export function rowShift(idx: number, from: number, over: number, gap: number): number {
  if (idx === from) return 0;
  if (from < over && idx > from && idx <= over) return -gap;
  if (from > over && idx >= over && idx < from) return gap;
  return 0;
}

function formatTotal(ms: number): string {
  const min = Math.round(ms / 60000);
  return min < 60 ? `${min} 分钟` : `${Math.floor(min / 60)} 小时 ${min % 60} 分钟`;
}

let persistedQueueDrawerScrollTop = 0;

export const QueueDrawer: React.FC = () => {
  const open = usePlayerStore((s) => s.queueOpen);
  const setOpen = usePlayerStore((s) => s.setQueueOpen);
  const navigate = usePlayerStore((s) => s.navigate);
  const queueItems = usePlayerStore((s) => s.queueItems);
  const currentQueueItemId = usePlayerStore((s) => s.currentQueueItemId);
  const queueEpoch = usePlayerStore((s) => s.queueEpoch);
  const playMode = usePlayerStore((s) => s.settings.audio.playMode);
  const plannedNextTarget = usePlayerStore((s) => s.plannedNextTarget);
  const playNextQueueIds = usePlayerStore((s) => s.playNextQueueIds);
  const pinnedNextQueueIds = usePlayerStore((s) => s.pinnedNextQueueIds);

  const playQueueItem = usePlayerStore((s) => s.playQueueItem);
  const removeQueueItem = usePlayerStore((s) => s.removeQueueItem);
  const restoreQueueItems = usePlayerStore((s) => s.restoreQueueItems);
  const playing = usePlayerStore((s) => s.playing);
  const reorderQueue = usePlayerStore((s) => s.reorderQueue);
  const clearQueue = usePlayerStore((s) => s.clearQueue);
  const updateAudioSettings = usePlayerStore((s) => s.updateAudioSettings);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const contiguousPinnedIdSet = useMemo(() => {
    const rawPinned = new Set<string>(pinnedNextQueueIds);
    for (const qid of Object.values(playNextQueueIds)) {
      if (qid) rawPinned.add(qid);
    }
    const result = new Set<string>();
    if (rawPinned.size === 0 || queueItems.length === 0) return result;
    const curIdx = currentQueueItemId
      ? queueItems.findIndex((q) => q.queueItemId === currentQueueItemId)
      : -1;
    const startIdx = curIdx >= 0 ? curIdx + 1 : 0;
    for (let i = startIdx; i < queueItems.length; i += 1) {
      const qid = queueItems[i].queueItemId;
      if (!rawPinned.has(qid)) break;
      result.add(qid);
    }
    return result;
  }, [queueItems, currentQueueItemId, playNextQueueIds, pinnedNextQueueIds]);

  const cyclePlayMode = () => {
    const idx = MODE_ORDER.indexOf(playMode);
    const next = MODE_ORDER[(idx + 1) % MODE_ORDER.length];
    void updateAudioSettings({ playMode: next });
    pushToast(`播放模式：${MODE_LABEL[next]}`, 'info');
  };

  const notifyReorderOutcome = (res?: { pinnedMovedItem: boolean; movedTitle?: string } | void) => {
    const liveMode = usePlayerStore.getState().settings.audio.playMode;
    if (res?.pinnedMovedItem) {
      pushToast(`已将《${res.movedTitle || '该曲目'}》排至下一首播放`, 'success');
    } else if (liveMode === 'shuffle') {
      pushToast('已调整队列顺序（当前为随机播放，拖至当前曲目下方可优先插播，或切换为顺序/列表循环）', 'info');
    } else {
      pushToast('已调整播放队列顺序', 'info');
    }
  };

  const totalMs = useMemo(() => queueItems.reduce((sum, q) => sum + (q.track?.durationMs ?? 0), 0), [queueItems]);

  const removeWithUndo = async (item: (typeof queueItems)[number], idx: number) => {
    await removeQueueItem(item.queueItemId);
    // A song streamed by a Mod exists only in the queue it was in
    const canUndo = !queueItems.some((q) => q.queueItemId.startsWith('modq_'));
    pushToast(
      `已移出《${item.track?.title || '该曲目'}》`,
      'info',
      canUndo ? { label: '撤销', run: () => void restoreQueueItems([item], idx) } : undefined
    );
  };

  const locateCurrent = () => {
    const idx = queueItems.findIndex((q) => q.queueItemId === currentQueueItemId);
    const row = rowRefs.current[idx];
    if (!row) return;
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row.classList.remove('is-located');
    void row.offsetWidth;
    row.classList.add('is-located');
  };

  const { shouldRender, isExiting } = useAnimatedPresence(open, 180);
  const [dragState, setDragState] = useState<QueueDragState | null>(null);
  const [queueListEl, setQueueListEl] = useState<HTMLDivElement | null>(null);
  const queueScrollRestoredRef = useRef(false);
  const rowRefs = useRef<Array<HTMLDivElement | null>>([]);
  const staticBoundsRef = useRef<Array<{ top: number; bottom: number; mid: number }>>([]);
  const suppressClickRef = useRef(false);
  const draggedElRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingMoveRef = useRef<{ clientY: number; deltaY: number } | null>(null);
  const activeDragRef = useRef<{
    fromIdx: number;
    overIdx: number;
    startY: number;
    activated: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);

  const rowKeys = useMemo(() => queueItems.map((q) => q.queueItemId), [queueItems]);
  const skipFlipRef = useFlipRows(rowRefs, rowKeys, shouldRender);

  /** Lift / drop the dragged row purely via inline transform — no React render. */
  const applyDragTransform = (offsetY: number | null) => {
    const el = draggedElRef.current;
    if (!el) return;
    if (offsetY === null) {
      el.style.transform = '';
      el.style.transition = '';
      el.style.willChange = '';
    } else {
      el.style.transform = `translate3d(0, ${offsetY}px, 0) scale(1.02)`;
      el.style.willChange = 'transform';
    }
  };

  useEffect(() => {
    if (!open) {
      queueScrollRestoredRef.current = false;
      if (activeDragRef.current?.timer) clearTimeout(activeDragRef.current.timer);
      activeDragRef.current = null;
      staticBoundsRef.current = [];
      setDragState(null);
    }
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !queueListEl) {
      queueScrollRestoredRef.current = false;
      return;
    }
    if (queueItems.length === 0 || queueScrollRestoredRef.current) return;
    queueScrollRestoredRef.current = true;
    if (persistedQueueDrawerScrollTop > 0) {
      queueListEl.scrollTop = persistedQueueDrawerScrollTop;
      const rafId = window.requestAnimationFrame(() => {
        if (queueListEl.isConnected && Math.abs(queueListEl.scrollTop - persistedQueueDrawerScrollTop) > 2) {
          queueListEl.scrollTop = persistedQueueDrawerScrollTop;
        }
      });
      return () => window.cancelAnimationFrame(rafId);
    }
  }, [open, queueListEl, queueItems.length]);

  useEffect(() => {
    const computeOverIdx = (clientY: number, fallbackIdx: number): number => {
      const bounds = staticBoundsRef.current;
      if (bounds.length === 0) return fallbackIdx;
      if (clientY <= bounds[0].mid) return 0;
      for (let i = 0; i < bounds.length; i++) {
        if (clientY >= bounds[i].top && clientY <= bounds[i].bottom) {
          return i;
        }
      }
      let best = bounds.length - 1;
      for (let i = 0; i < bounds.length; i++) {
        if (clientY < bounds[i].mid) {
          best = i;
          break;
        }
      }
      return Math.max(0, Math.min(bounds.length - 1, best));
    };

    const onPointerMove = (ev: PointerEvent) => {
      const ctx = activeDragRef.current;
      if (!ctx) return;
      const deltaY = ev.clientY - ctx.startY;
      if (!ctx.activated) {
        if (Math.abs(deltaY) < 7) return;
        if (ev.pointerType === 'touch') {
          // On touch screens, vertical finger movement before long-press activates means user is scrolling!
          if (ctx.timer) {
            clearTimeout(ctx.timer);
            ctx.timer = null;
          }
          activeDragRef.current = null;
          return;
        }
        if (ctx.timer) {
          clearTimeout(ctx.timer);
          ctx.timer = null;
        }
        ctx.activated = true;
        lift(ctx.fromIdx);
      }
      ev.preventDefault();

      // Coalesce pointer events to one paint per frame: dragging a 500-row queue
      // used to re-render the whole list on every pointermove.
      pendingMoveRef.current = { clientY: ev.clientY, deltaY };
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        const move = pendingMoveRef.current;
        const cur = activeDragRef.current;
        if (!move || !cur) return;
        applyDragTransform(move.deltaY);
        const overIdx = computeOverIdx(move.clientY, cur.fromIdx);
        if (overIdx !== cur.overIdx) {
          cur.overIdx = overIdx;
          setDragState((d) => (d ? { ...d, overIdx } : d));
        }
      });
    };

    const finishDrag = () => {
      const ctx = activeDragRef.current;
      if (!ctx) return;
      if (ctx.timer) clearTimeout(ctx.timer);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      pendingMoveRef.current = null;
      activeDragRef.current = null;
      if (!ctx.activated) {
        setDragState(null);
        return;
      }
      suppressClickRef.current = true;
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 120);
      // The row glides into the gap that is open for it, and only then the list takes the new order
      const bounds = staticBoundsRef.current;
      const from = bounds[ctx.fromIdx];
      const to = bounds[ctx.overIdx];
      const el = draggedElRef.current;
      const moved = ctx.overIdx !== ctx.fromIdx;
      if (el && from && to) {
        const slot = !moved ? 0 : ctx.overIdx > ctx.fromIdx ? to.bottom - from.bottom : to.top - from.top;
        el.style.transition = 'transform 170ms cubic-bezier(0.22, 1, 0.36, 1)';
        el.style.transform = `translate3d(0, ${slot}px, 0)`;
      }
      setTimeout(() => {
        const settle = () => {
          applyDragTransform(null);
          setDragState(null);
          skipFlipRef.current = false;
        };
        if (!moved) return settle();
        skipFlipRef.current = true;
        void reorderQueue(ctx.fromIdx, ctx.overIdx)
          .then((res) => notifyReorderOutcome(res))
          .finally(settle);
      }, 170);
    };

    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [queueItems.length, reorderQueue, pushToast]);

  // The new order is on screen: the dropped row is in its place, so the offset it was held at has to go
  // in the same frame
  useLayoutEffect(() => {
    if (!activeDragRef.current) applyDragTransform(null);
  }, [queueItems]);

  const lift = (idx: number) => {
    const b = staticBoundsRef.current;
    const gap = (b[idx]?.bottom ?? 0) - (b[idx]?.top ?? 0) + 4;
    applyDragTransform(0);
    setDragState({ fromIdx: idx, overIdx: idx, gap, epoch: usePlayerStore.getState().queueEpoch });
  };

  const startRowPress = (idx: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || queueItems.length < 2) return;
    if ((e.target as Element).closest('button')) return;

    // Snapshot untransformed row rects once before drag starts so the lifted row never self-occludes hit testing!
    staticBoundsRef.current = queueItems.map((_, i) => {
      const rect = rowRefs.current[i]?.getBoundingClientRect();
      return rect
        ? { top: rect.top, bottom: rect.bottom, mid: rect.top + rect.height / 2 }
        : { top: 0, bottom: 0, mid: 0 };
    });

    const isGrip = Boolean((e.target as Element).closest('[data-drag-grip="true"]'));
    const startY = e.clientY;
    if (activeDragRef.current?.timer) clearTimeout(activeDragRef.current.timer);

    const ctx = {
      fromIdx: idx,
      overIdx: idx,
      startY,
      activated: isGrip,
      timer: null as ReturnType<typeof setTimeout> | null,
    };
    activeDragRef.current = ctx;
    draggedElRef.current = rowRefs.current[idx] ?? null;

    if (isGrip) {
      lift(idx);
    } else {
      // 160ms tactile long-press lifts the song card for smooth up/down reordering
      ctx.timer = setTimeout(() => {
        if (activeDragRef.current !== ctx) return;
        ctx.activated = true;
        ctx.timer = null;
        lift(idx);
      }, 160);
    }
  };

  if (!shouldRender) return null;

  return (
    <>
      <div className="mh-mobile-sheet-backdrop" onClick={() => setOpen(false)} />
      <MeloGlass
        dense
        interactive={false}
        data-testid="queue-drawer"
        className={`mh-presence-drawer ${isExiting ? 'is-exiting' : ''}`}
      style={{
        position: 'fixed',
        top: 66,
        right: 22,
        bottom: 94,
        width: 344,
        zIndex: 60,
        padding: 18,
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', height: '100%', minHeight: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexShrink: 0 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'nowrap' }}>
              <span style={{ fontSize: 17, fontWeight: 600, color: '#ffffff', whiteSpace: 'nowrap', flexShrink: 0 }}>
                播放队列
              </span>
              <button
                type="button"
                data-testid="queue-play-mode-btn"
                className={`mh-btn mh-btn-ghost ${playMode !== 'sequence' ? 'mh-btn-active' : ''}`}
                onClick={cyclePlayMode}
                title={`当前：${MODE_LABEL[playMode]}（点击切换播放模式）`}
                style={{
                  fontSize: 11,
                  padding: '2px 8px',
                  gap: 4,
                  borderRadius: 999,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                  color: playMode === 'sequence' ? 'var(--mh-mist)' : 'var(--mh-accent-soft)',
                }}
              >
                {playMode === 'repeat_one' ? (
                  <Repeat1 size={11} />
                ) : playMode === 'shuffle' ? (
                  <Shuffle size={11} />
                ) : playMode === 'repeat_all' ? (
                  <Repeat size={11} />
                ) : (
                  <ListOrdered size={11} />
                )}
                <span>{MODE_LABEL[playMode]}</span>
              </button>
            </div>
            <div style={{ fontSize: 11, color: 'var(--mh-mist)', marginTop: 2 }}>
              {queueItems.length > 0
                ? `${queueItems.length} 首 · 共 ${formatTotal(totalMs)}${queueItems.length > 1 ? ' · 按住拖动可调序' : ''}`
                : '还没有歌'}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
            <button
              type="button"
              className="mh-btn mh-btn-ghost"
              style={{ padding: 5 }}
              disabled={!queueItems.some((q) => q.queueItemId === currentQueueItemId)}
              onClick={locateCurrent}
              title="定位正在播放的歌"
              aria-label="定位正在播放的歌"
            >
              <LocateFixed size={14} />
            </button>
            <button
              data-testid="clear-queue-btn"
              className="mh-btn mh-btn-ghost"
              style={{ fontSize: 11, color: '#f3a48e', padding: '5px 8px', opacity: queueItems.length === 0 ? 0.45 : 1 }}
              onClick={() => (queueItems.length === 0 ? pushToast('队列里还没有歌', 'info') : void clearQueue())}
              title="清空待播队列（绝不删除本地曲库与歌单）"
            >
              清空
            </button>
            <button className="mh-btn mh-btn-ghost" style={{ padding: 5 }} aria-label="关闭播放队列" onClick={() => setOpen(false)}>
              <X size={16} />
            </button>
          </div>
        </div>

        {playMode === 'shuffle' && queueItems.length > 1 && (
          <div
            data-testid="queue-shuffle-banner"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '6px 9px',
              marginBottom: 8,
              borderRadius: 10,
              background: 'rgba(var(--mh-accent-rgb), 0.11)',
              border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
              fontSize: 11,
              color: 'var(--mh-accent-soft)',
            }}
          >
            <span
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                minWidth: 0,
              }}
              title={
                plannedNextTarget?.track?.title
                  ? `随机播放中 · 下一首：《${plannedNextTarget.track.title}》（将歌曲拖到当前播放下方可优先插播）`
                  : '当前处于随机播放模式'
              }
            >
              {plannedNextTarget?.track?.title
                ? plannedNextTarget.kind === 'slot' && contiguousPinnedIdSet.has(plannedNextTarget.queueItemId)
                  ? `随机中 · 插播下一首：${plannedNextTarget.track.title}`
                  : `随机中 · 下一首：${plannedNextTarget.track.title}`
                : '当前为随机播放模式'}
            </span>
            <button
              type="button"
              data-testid="queue-switch-sequential-btn"
              className="mh-btn mh-btn-ghost"
              style={{
                fontSize: 10.5,
                padding: '2px 7px',
                borderRadius: 999,
                flexShrink: 0,
                color: '#ffffff',
                background: 'rgba(var(--mh-accent-rgb), 0.24)',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.45)',
              }}
              onClick={() => {
                void updateAudioSettings({ playMode: 'repeat_all' });
                pushToast('已切换为「列表循环」，将严格按播放队列顺序播放', 'success');
              }}
            >
              按顺序播
            </button>
          </div>
        )}

        <div
          ref={setQueueListEl}
          data-testid="queue-drawer-scroll-body"
          className="mh-scroll-fade"
          onScroll={(e) => {
            if (!open || !queueScrollRestoredRef.current || queueItems.length === 0) return;
            persistedQueueDrawerScrollTop = e.currentTarget.scrollTop;
          }}
          style={{
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
            touchAction: 'pan-y',
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            userSelect: dragState ? 'none' : undefined,
          }}
        >
          {queueItems.length === 0 ? (
            <div className="mh-empty-state">
              <span className="mh-empty-state-icon" aria-hidden="true">
                <ListMusic size={26} strokeWidth={1.6} />
              </span>
              <strong>队列还是空的</strong>
              <span>当前队列为空，您的曲库与歌单完好无损。</span>
              <button
                type="button"
                className="mh-btn"
                style={{ marginTop: 8, borderRadius: 999, fontSize: 12.5 }}
                onClick={() => {
                  setOpen(false);
                  navigate('library');
                }}
              >
                去曲库挑歌
              </button>
            </div>
          ) : (
            queueItems.map((item, idx) => {
              const active = item.queueItemId === currentQueueItemId;
              const isPlannedNext =
                !active &&
                playMode !== 'repeat_one' &&
                plannedNextTarget?.kind === 'slot' &&
                plannedNextTarget.queueItemId === item.queueItemId;
              const isQueuedPin = !active && !isPlannedNext && contiguousPinnedIdSet.has(item.queueItemId);
              const isAi = item.origin === 'ai_single' || item.origin === 'ai_journey';
              const isDragged = dragState?.fromIdx === idx;
              const aside = dragState !== null && !isDragged && dragState.epoch === queueEpoch;
              const shift = aside ? rowShift(idx, dragState.fromIdx, dragState.overIdx, dragState.gap) : 0;

              return (
                <div
                  key={item.queueItemId}
                  ref={(el) => {
                    rowRefs.current[idx] = el;
                  }}
                  data-testid={`queue-item-${idx}`}
                  data-dragging={isDragged ? 'true' : 'false'}
                  className={`mh-track-row-glow mh-queue-row${active ? ' is-current' : ''}`}
                  onPointerDown={(e) => startRowPress(idx, e)}
                  onContextMenu={(e) => {
                    if (!item.track || activeDragRef.current?.activated) return;
                    openTrackMenu(e, item.track, {
                      onPlay: () => void playQueueItem(item.queueItemId, true, 0, { fromQueueDrawer: true }),
                      extra: [
                        {
                          id: 'queue-remove',
                          label: '移出队列',
                          icon: <Trash2 size={14} />,
                          danger: true,
                          separated: true,
                          run: () => void removeWithUndo(item, idx),
                        },
                      ],
                    });
                  }}
                  style={{
                    // The lifted row is moved by hand, see applyDragTransform
                    ...(isDragged ? null : { transform: shift ? `translate3d(0, ${shift}px, 0)` : undefined }),
                    ...(aside ? { transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)' } : null),
                  }}
                >
                  <span
                    data-drag-grip="true"
                    title="长按或按住此处上下拖拽调整顺序"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      color: isDragged ? 'var(--mh-accent)' : 'rgba(235, 228, 214, 0.36)',
                      cursor: isDragged ? 'grabbing' : 'grab',
                      flexShrink: 0,
                      padding: '2px 1px',
                    }}
                  >
                    <GripVertical size={13} />
                  </span>

                  <TrackCover track={item.track} size={36}>
                    {active && (
                      <span className="mh-row-play-mark">
                        <span className={`mh-mini-eq${playing ? '' : ' is-paused'}`}>
                          <i />
                          <i />
                          <i />
                        </span>
                      </span>
                    )}
                  </TrackCover>

                  <div
                    style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}
                    onClick={() => {
                      if (!suppressClickRef.current) {
                        void playQueueItem(item.queueItemId, true, 0, { fromQueueDrawer: true });
                      }
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 5,
                        minWidth: 0,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 13,
                          color: active ? 'var(--mh-accent-soft)' : '#f5f5f7',
                          fontWeight: active ? 600 : 400,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {item.track?.title || item.trackId}
                      </span>
                      {item.track && (
                        <PlatformLogoBadge
                          source={item.track.source}
                          badgeLabel={getTrackModBadgeLabel(item.track)}
                          size={13}
                        />
                      )}
                      {isPlannedNext && (
                        <span
                          data-testid="queue-next-badge"
                          style={{
                            fontSize: 9.5,
                            fontWeight: 600,
                            padding: '1px 5px',
                            borderRadius: 999,
                            background: 'rgba(var(--mh-accent-rgb), 0.22)',
                            border: '1px solid rgba(var(--mh-accent-rgb), 0.5)',
                            color: 'var(--mh-accent-soft)',
                            flexShrink: 0,
                          }}
                        >
                          下一首
                        </span>
                      )}
                      {isQueuedPin && (
                        <span
                          style={{
                            fontSize: 9.5,
                            padding: '1px 5px',
                            borderRadius: 999,
                            background: 'rgba(255, 255, 255, 0.08)',
                            border: '1px solid rgba(255, 255, 255, 0.16)',
                            color: 'var(--mh-mist)',
                            flexShrink: 0,
                          }}
                        >
                          待插播
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--mh-text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.track?.artist || ''}
                      </span>
                      {isAi && (
                        <span style={{ color: 'var(--mh-accent-soft)', display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                          <Sparkles size={10} /> AI
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mh-queue-row-actions">
                    <button
                      className="mh-btn mh-btn-ghost"
                      style={{ padding: 3 }}
                      disabled={idx === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        void reorderQueue(idx, idx - 1).then((res) => notifyReorderOutcome(res));
                      }}
                      title="上移"
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      className="mh-btn mh-btn-ghost"
                      style={{ padding: 3 }}
                      disabled={idx === queueItems.length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        void reorderQueue(idx, idx + 1).then((res) => notifyReorderOutcome(res));
                      }}
                      title="下移"
                    >
                      <ArrowDown size={12} />
                    </button>
                    <button
                      className="mh-btn mh-btn-ghost"
                      style={{ padding: 3 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        void removeWithUndo(item, idx);
                      }}
                      title="移出队列"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </MeloGlass>
    </>
  );
};
