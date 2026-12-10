// SPDX-License-Identifier: GPL-3.0-only

﻿import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Sparkles, Trash2, X } from 'lucide-react';
import { MeloGlass } from '../glass/MeloGlass';
import { PlatformLogoBadge } from './PlatformBadge';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { usePlayerStore } from '../stores/usePlayerStore';

interface QueueDragState {
  fromIdx: number;
  overIdx: number;
}

export const QueueDrawer: React.FC = () => {
  const open = usePlayerStore((s) => s.queueOpen);
  const setOpen = usePlayerStore((s) => s.setQueueOpen);
  const queueItems = usePlayerStore((s) => s.queueItems);
  const currentQueueItemId = usePlayerStore((s) => s.currentQueueItemId);
  const queueEpoch = usePlayerStore((s) => s.queueEpoch);

  const playQueueItem = usePlayerStore((s) => s.playQueueItem);
  const removeQueueItem = usePlayerStore((s) => s.removeQueueItem);
  const reorderQueue = usePlayerStore((s) => s.reorderQueue);
  const clearQueue = usePlayerStore((s) => s.clearQueue);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [dragState, setDragState] = useState<QueueDragState | null>(null);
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

  /** Lift / drop the dragged row purely via inline transform — no React render. */
  const applyDragTransform = (offsetY: number | null) => {
    const el = draggedElRef.current;
    if (!el) return;
    if (offsetY === null) {
      el.style.transform = '';
      el.style.willChange = '';
    } else {
      el.style.transform = `translate3d(0, ${offsetY}px, 0) scale(1.02)`;
      el.style.willChange = 'transform';
    }
  };

  useEffect(() => {
    if (!open) {
      if (activeDragRef.current?.timer) clearTimeout(activeDragRef.current.timer);
      activeDragRef.current = null;
      staticBoundsRef.current = [];
      setDragState(null);
    }
  }, [open]);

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
          setDragState({ fromIdx: cur.fromIdx, overIdx });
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
      applyDragTransform(null);
      activeDragRef.current = null;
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
      setDragState(null);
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
      applyDragTransform(null);
    };
  }, [queueItems.length, reorderQueue, pushToast]);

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
      applyDragTransform(0);
      setDragState({ fromIdx: idx, overIdx: idx });
    } else {
      // 160ms tactile long-press lifts the song card for smooth up/down reordering
      ctx.timer = setTimeout(() => {
        if (activeDragRef.current !== ctx) return;
        ctx.activated = true;
        ctx.timer = null;
        applyDragTransform(0);
        setDragState({ fromIdx: idx, overIdx: idx });
      }, 160);
    }
  };

  const { shouldRender, isExiting } = useAnimatedPresence(open, 180);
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
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 600, color: '#ffffff' }}>播放队列</div>
            <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
              {queueItems.length} 首待播 · 长按上下拖拽调序 · 锁 #{queueEpoch}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              data-testid="clear-queue-btn"
              className="mh-btn mh-btn-ghost"
              style={{ fontSize: 11, color: '#f3a48e', padding: '5px 8px' }}
              onClick={() => void clearQueue()}
              title="清空待播队列（绝不删除本地曲库与歌单）"
            >
              清空
            </button>
            <button className="mh-btn mh-btn-ghost" style={{ padding: 5 }} onClick={() => setOpen(false)}>
              <X size={16} />
            </button>
          </div>
        </div>

        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            userSelect: dragState ? 'none' : undefined,
          }}
        >
          {queueItems.length === 0 ? (
            <div style={{ padding: 28, textAlign: 'center', fontSize: 12, color: 'var(--mh-text-muted)' }}>
              当前队列为空，您的曲库与歌单完好无损。
            </div>
          ) : (
            queueItems.map((item, idx) => {
              const active = item.queueItemId === currentQueueItemId;
              const isAi = item.origin === 'ai_single' || item.origin === 'ai_journey';
              const isDragged = dragState?.fromIdx === idx;
              const isDropTarget =
                dragState !== null && dragState.overIdx === idx && dragState.fromIdx !== idx;
              const dropIndicatorTop = isDropTarget && dragState.fromIdx > idx;
              const dropIndicatorBottom = isDropTarget && dragState.fromIdx < idx;

              return (
                <div
                  key={item.queueItemId}
                  ref={(el) => {
                    rowRefs.current[idx] = el;
                  }}
                  data-testid={`queue-item-${idx}`}
                  data-dragging={isDragged ? 'true' : 'false'}
                  className="mh-track-row-glow"
                  onPointerDown={(e) => startRowPress(idx, e)}
                  onDoubleClick={() => {
                    if (!suppressClickRef.current) void playQueueItem(item.queueItemId, true, 0);
                  }}
                  style={{
                    position: 'relative',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 7,
                    padding: '8px 9px',
                    borderRadius: 10,
                    background: isDragged
                      ? 'rgba(var(--mh-accent-rgb), 0.24)'
                      : active
                        ? 'rgba(var(--mh-accent-rgb), 0.16)'
                        : 'rgba(255,255,255,0.03)',
                    borderColor: isDragged
                      ? 'rgba(var(--mh-accent-rgb), 0.85)'
                      : active
                        ? 'rgba(var(--mh-accent-rgb), 0.42)'
                        : 'transparent',
                    boxShadow: isDragged
                      ? '0 14px 32px rgba(0, 0, 0, 0.65), 0 0 22px rgba(var(--mh-accent-rgb), 0.34)'
                      : dropIndicatorTop
                        ? 'inset 0 2.5px 0 rgba(var(--mh-accent-rgb), 0.96)'
                        : dropIndicatorBottom
                          ? 'inset 0 -2.5px 0 rgba(var(--mh-accent-rgb), 0.96)'
                          : undefined,
                    willChange: isDragged ? 'transform' : undefined,
                    zIndex: isDragged ? 25 : 1,
                    cursor: isDragged ? 'grabbing' : 'grab',
                    transition: isDragged ? 'none' : 'background 150ms ease, box-shadow 150ms ease',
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

                  <div
                    style={{ flex: 1, minWidth: 0 }}
                    onClick={() => {
                      if (!suppressClickRef.current) void playQueueItem(item.queueItemId, true, 0);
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
                      {item.track && <PlatformLogoBadge source={item.track.source} size={13} />}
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

                  <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
                    <button
                      className="mh-btn mh-btn-ghost"
                      style={{ padding: 3 }}
                      disabled={idx === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        void reorderQueue(idx, idx - 1);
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
                        void reorderQueue(idx, idx + 1);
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
                        void removeQueueItem(item.queueItemId);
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
