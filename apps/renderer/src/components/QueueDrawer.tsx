import React from 'react';
import { ArrowDown, ArrowUp, Sparkles, Trash2, X } from 'lucide-react';
import { MeloGlass } from '../glass/MeloGlass';
import { usePlayerStore } from '../stores/usePlayerStore';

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

  if (!open) return null;

  return (
    <MeloGlass
      dense
      data-testid="queue-drawer"
      style={{
        position: 'fixed',
        top: 66,
        right: 22,
        bottom: 94,
        width: 332,
        zIndex: 60,
        padding: 18,
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 600, color: '#ffffff' }}>播放队列</div>
            <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
              {queueItems.length} 首待播 · 与曲库完全解耦 · 锁 #{queueEpoch}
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

        <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {queueItems.length === 0 ? (
            <div style={{ padding: 28, textAlign: 'center', fontSize: 12, color: 'var(--mh-text-muted)' }}>
              当前队列为空，您的曲库与歌单完好无损。
            </div>
          ) : (
            queueItems.map((item, idx) => {
              const active = item.queueItemId === currentQueueItemId;
              const isAi = item.origin === 'ai_single' || item.origin === 'ai_journey';
              return (
                <div
                  key={item.queueItemId}
                  onDoubleClick={() => void playQueueItem(item.queueItemId, true, 0)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '8px 10px',
                    borderRadius: 10,
                    background: active ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255,255,255,0.03)',
                    border: active ? '1px solid rgba(255, 255, 255, 0.28)' : '1px solid transparent',
                    cursor: 'pointer',
                  }}
                >
                  <div
                    style={{ flex: 1, minWidth: 0 }}
                    onClick={() => void playQueueItem(item.queueItemId, true, 0)}
                  >
                    <div
                      style={{
                        fontSize: 13,
                        color: active ? '#ffffff' : '#f5f5f7',
                        fontWeight: active ? 600 : 400,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {item.track?.title || item.trackId}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--mh-text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.track?.artist || ''}
                      </span>
                      {isAi && (
                        <span style={{ color: '#e5e5ea', display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                          <Sparkles size={10} /> AI
                        </span>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 2 }}>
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
  );
};
