import React, { useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ChevronLeft,
  ChevronRight,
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
import { PlatformLogoBadge } from './PlatformBadge';
import { usePlayerStore } from '../stores/usePlayerStore';

export const StageSongDirectory: React.FC<{ chromeVisible: boolean }> = ({ chromeVisible }) => {
  const open = usePlayerStore((s) => s.stageDirectoryOpen);
  const setOpen = usePlayerStore((s) => s.setStageDirectoryOpen);
  const tracks = usePlayerStore((s) => s.tracks);
  const queueItems = usePlayerStore((s) => s.queueItems);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const currentQueueItemId = usePlayerStore((s) => s.currentQueueItemId);
  const playing = usePlayerStore((s) => s.playing);

  const playTrackFromList = usePlayerStore((s) => s.playTrackFromList);
  const playQueueItem = usePlayerStore((s) => s.playQueueItem);
  const enqueuePlayNext = usePlayerStore((s) => s.enqueuePlayNext);

  const [mode, setMode] = useState<'library' | 'queue'>('library');
  const [query, setQuery] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);

  const mergedLibrary = useMemo(() => mergeTracksBySong(tracks), [tracks]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (mode === 'queue') {
      return queueItems
        .filter((item) => Boolean(item.track))
        .filter((item) => {
          if (!q) return true;
          const t = item.track!;
          const hay = `${t.title} ${t.artist} ${t.album}`.toLowerCase();
          if (hay.includes(q)) return true;
          const py = pinyin(`${t.title} ${t.artist}`, { pattern: 'first', toneType: 'none' })
            .replace(/\s+/g, '')
            .toLowerCase();
          return py.includes(q);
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
        const py = pinyin(`${t.title} ${t.artist}`, { pattern: 'first', toneType: 'none' })
          .replace(/\s+/g, '')
          .toLowerCase();
        return py.includes(q);
      })
      .map((entry) => ({
        key: entry.key,
        queueItemId: null as string | null,
        track: entry.primary,
        sources: entry.sources,
      }));
  }, [mode, query, queueItems, mergedLibrary]);

  const virtualizer = useVirtualizer({
    count: filteredRows.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 52,
    overscan: 8,
  });

  if (!open) {
    return (
      <div
        data-stage-ui="true"
        className={`mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
        style={{
          position: 'absolute',
          right: 6,
          top: '50%',
          transform: 'translateY(-50%)',
          zIndex: 42,
          pointerEvents: 'auto',
        }}
      >
        <button
          type="button"
          data-testid="stage-directory-toggle"
          onClick={() => setOpen(true)}
          title="展开右侧歌曲目录"
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 6,
            padding: '14px 8px',
            borderRadius: 16,
            background: 'linear-gradient(155deg, rgba(255,255,255,0.06), rgba(10,8,6,0.34))',
            backdropFilter: 'blur(var(--mh-glass-blur)) saturate(135%)',
            WebkitBackdropFilter: 'blur(var(--mh-glass-blur)) saturate(135%)',
            border: '1px solid rgba(var(--mh-accent-rgb), 0.30)',
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.2), 0 12px 28px rgba(0,0,0,0.36)',
            color: 'var(--mh-accent-soft)',
            cursor: 'pointer',
            fontSize: 11,
            letterSpacing: 1.5,
          }}
        >
          <ChevronLeft size={14} color="var(--mh-accent)" />
          <span style={{ writingMode: 'vertical-rl', textOrientation: 'upright' }}>歌曲目录</span>
        </button>
      </div>
    );
  }

  return (
    <div
      data-stage-ui="true"
      data-testid="stage-song-directory"
      style={{
        position: 'absolute',
        right: 8,
        top: 8,
        bottom: 82,
        width: 'clamp(288px, 23vw, 360px)',
        zIndex: 45,
        pointerEvents: 'auto',
        display: 'flex',
      }}
    >
      <MeloGlass
        dense
        style={{
          width: '100%',
          height: '100%',
          padding: '14px 14px 10px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          borderRadius: 22,
        }}
      >
        {/* Header + Collapse Button */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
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
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 4,
            padding: 3,
            borderRadius: 12,
            background: 'rgba(10, 9, 8, 0.3)',
            border: '1px solid rgba(255, 255, 255, 0.1)',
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
        <div style={{ position: 'relative' }}>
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

        {/* Virtualized Track Rows */}
        <div ref={listRef} style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 2 }}>
          {filteredRows.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '32px 10px', fontSize: 12, color: 'var(--mh-text-muted)' }}>
              暂无匹配曲目
            </div>
          ) : (
            <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
              {virtualizer.getVirtualItems().map((vRow) => {
                const row = filteredRows[vRow.index];
                const t = row.track;
                const isCurrent =
                  mode === 'queue'
                    ? row.queueItemId === currentQueueItemId
                    : currentTrack?.trackId === t.trackId;
                return (
                  <div
                    key={row.key}
                    data-testid={`stage-dir-row-${vRow.index}`}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: 48,
                      transform: `translateY(${vRow.start}px)`,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '0 8px',
                      borderRadius: 11,
                      background: isCurrent ? 'rgba(var(--mh-accent-rgb), 0.16)' : 'transparent',
                      border: isCurrent
                        ? '1px solid rgba(var(--mh-accent-rgb), 0.36)'
                        : '1px solid transparent',
                      transition: 'background 150ms ease',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (mode === 'queue' && row.queueItemId) {
                          void playQueueItem(row.queueItemId, true, 0);
                        } else {
                          void playTrackFromList(
                            filteredRows.map((r) => r.track.trackId),
                            t.trackId,
                            'manual',
                            false
                          );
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
                              <PlatformLogoBadge key={src} source={src} size={13} />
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
                      className="mh-btn mh-btn-ghost"
                      style={{ padding: 5, flexShrink: 0 }}
                      title="下一首播放"
                      onClick={(e) => {
                        e.stopPropagation();
                        void enqueuePlayNext(t.trackId, t.title);
                      }}
                    >
                      <ListPlus size={13} color="var(--mh-accent-soft)" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </MeloGlass>
    </div>
  );
};
