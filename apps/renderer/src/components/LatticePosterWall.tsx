import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Disc, Lock, Play, Unlock, ZoomIn, ZoomOut } from 'lucide-react';
import type { Playlist, Track } from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';

interface LatticePosterWallProps {
  visible: boolean;
  allTracks: Track[];
  playlists: Playlist[];
}

/**
 * T4.3 Lattice Infinite-Zoom Collage Poster Wall:
 * Displays Current Queue, Selected Playlist, or Full Library as a zoomable luminous cover wall.
 * Features floating glass toolbar with "Locate Current Song" and persisted "Auto-Focus on Track Change"
 * gated strictly by wall visibility so off-screen layout never shifts unexpectedly.
 */
export const LatticePosterWall: React.FC<LatticePosterWallProps> = ({
  visible,
  allTracks,
  playlists,
}) => {
  const queueItems = usePlayerStore((s) => s.queueItems);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const latticeCfg = usePlayerStore((s) => s.settings.desktop.lattice);
  const updateDesktopSettings = usePlayerStore((s) => s.updateDesktopSettings);
  const playTrackFromList = usePlayerStore((s) => s.playTrackFromList);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [source, setSource] = useState<'queue' | 'playlist' | 'all'>(latticeCfg?.source ?? 'queue');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>(playlists[0]?.playlistId || '');
  const [playlistTracks, setPlaylistTracks] = useState<Track[]>([]);
  const [zoom, setZoom] = useState<number>(latticeCfg?.zoom ?? 1.0);
  const [coverUrls, setCoverUrls] = useState<Record<string, string>>({});
  const [pulseTrackId, setPulseTrackId] = useState<string | null>(null);

  const autoFocus = latticeCfg?.autoFocusOnTrackChange ?? true;
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  useEffect(() => {
    if (source === 'playlist' && selectedPlaylistId) {
      void window.meloharbor.playlistGetTracks(selectedPlaylistId).then(setPlaylistTracks);
    }
  }, [source, selectedPlaylistId, playlists]);

  const wallTracks = useMemo<Track[]>(() => {
    if (source === 'queue') {
      const fromQ = queueItems.map((q) => q.track).filter((t): t is Track => Boolean(t));
      return fromQ.length > 0 ? fromQ : allTracks;
    }
    if (source === 'playlist') {
      return playlistTracks.length > 0 ? playlistTracks : allTracks;
    }
    return allTracks;
  }, [source, queueItems, playlistTracks, allTracks]);

  // Resolve local cover media URLs
  useEffect(() => {
    let cancelled = false;
    const resolve = async () => {
      const next: Record<string, string> = {};
      await Promise.all(
        wallTracks.slice(0, 160).map(async (t) => {
          if (!t.coverCacheKey) return;
          try {
            const url = await window.meloharbor.toLocalMediaUrl(t.coverCacheKey);
            if (url) next[t.trackId] = url.replace(/^http:\/\//i, 'https://');
          } catch {
            // ignore
          }
        })
      );
      if (!cancelled) setCoverUrls(next);
    };
    void resolve();
    return () => {
      cancelled = true;
    };
  }, [wallTracks]);

  const locateCurrentSong = (silent = false) => {
    if (!currentTrack) {
      if (!silent) pushToast('当前没有正在播放的歌曲', 'info');
      return;
    }
    const el = cardRefs.current.get(currentTrack.trackId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
      setPulseTrackId(currentTrack.trackId);
      setTimeout(() => setPulseTrackId((prev) => (prev === currentTrack.trackId ? null : prev)), 1400);
      if (!silent) pushToast(`已定位当前播放：《${currentTrack.title}》`, 'info');
    } else if (!silent) {
      pushToast('当前歌曲不在所选海报墙分组中，可切换至「全部曲库」查看', 'info');
    }
  };

  // Visibility-gated auto-focus on track change (T4.3)
  useEffect(() => {
    if (!visible || !autoFocus || !currentTrack) return;
    const timer = setTimeout(() => locateCurrentSong(true), 120);
    return () => clearTimeout(timer);
  }, [visible, autoFocus, currentTrack?.trackId]);

  const persistLattice = (patch: Partial<{ autoFocusOnTrackChange: boolean; zoom: number; source: 'queue' | 'playlist' | 'all' }>) => {
    void updateDesktopSettings({
      lattice: {
        autoFocusOnTrackChange: patch.autoFocusOnTrackChange ?? autoFocus,
        zoom: patch.zoom ?? zoom,
        source: patch.source ?? source,
      },
    });
  };

  const tileSize = Math.round(148 * Math.max(0.6, Math.min(2.0, zoom)));
  const orderedIds = wallTracks.map((t) => t.trackId);

  return (
    <div
      data-testid="lattice-poster-wall"
      style={{
        position: 'relative',
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {/* Top source selector bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {(
            [
              ['queue', `当前队列 (${queueItems.length})`],
              ['all', `全部曲库 (${allTracks.length})`],
              ['playlist', '精选歌单'],
            ] as Array<['queue' | 'playlist' | 'all', string]>
          ).map(([id, label]) => (
            <button
              key={id}
              data-testid={`lattice-source-${id}`}
              className={`mh-btn ${source === id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
              style={{ fontSize: 11.5, padding: '5px 11px' }}
              onClick={() => {
                setSource(id);
                persistLattice({ source: id });
              }}
            >
              {label}
            </button>
          ))}
          {source === 'playlist' && playlists.length > 0 && (
            <select
              value={selectedPlaylistId}
              onChange={(e) => setSelectedPlaylistId(e.target.value)}
              style={{
                padding: '5px 10px',
                borderRadius: 10,
                background: 'rgba(14, 12, 10, 0.72)',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.3)',
                color: '#fffdf8',
                fontSize: 12,
              }}
            >
              {playlists.map((pl) => (
                <option key={pl.playlistId} value={pl.playlistId}>
                  {pl.name} ({pl.trackCount})
                </option>
              ))}
            </select>
          )}
        </div>
        <span style={{ fontSize: 11.5, color: 'var(--mh-mist)' }}>
          Lattice 无限缩放拼贴墙 · Ctrl + 滚轮缩放 · 单击海报即播
        </span>
      </div>

      {/* Scrollable Collage Poster Grid */}
      <div
        ref={scrollContainerRef}
        onWheel={(e) => {
          if (e.ctrlKey) {
            e.preventDefault();
            const next = Math.max(0.6, Math.min(2.0, Number((zoom + (e.deltaY < 0 ? 0.1 : -0.1)).toFixed(2))));
            setZoom(next);
            persistLattice({ zoom: next });
          }
        }}
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '8px 6px 68px',
          display: 'grid',
          gridTemplateColumns: `repeat(auto-fill, minmax(${tileSize}px, 1fr))`,
          gap: Math.max(8, Math.round(12 * zoom)),
          alignContent: 'start',
        }}
      >
        {wallTracks.map((tr, idx) => {
          const isCurrent = currentTrack?.trackId === tr.trackId;
          const isPulsing = pulseTrackId === tr.trackId;
          const imgUrl = coverUrls[tr.trackId];
          return (
            <button
              key={`${tr.trackId}_${idx}`}
              ref={(el) => {
                if (el) cardRefs.current.set(tr.trackId, el);
                else cardRefs.current.delete(tr.trackId);
              }}
              data-testid={`lattice-tile-${tr.trackId}`}
              data-current={isCurrent ? 'true' : 'false'}
              onClick={() => void playTrackFromList(orderedIds, tr.trackId, 'manual', false)}
              style={{
                position: 'relative',
                aspectRatio: '1',
                borderRadius: Math.max(10, Math.round(14 * zoom)),
                overflow: 'hidden',
                border: isCurrent
                  ? '2px solid var(--mh-accent)'
                  : '1px solid rgba(255, 255, 255, 0.14)',
                background: 'radial-gradient(circle at 30% 25%, rgba(var(--mh-accent-rgb), 0.22), rgba(10, 8, 6, 0.94))',
                padding: 0,
                cursor: 'pointer',
                transform: isPulsing ? 'scale(1.04)' : 'scale(1)',
                boxShadow: isCurrent
                  ? '0 0 24px rgba(var(--mh-accent-rgb), 0.52), 0 12px 30px rgba(0,0,0,0.6)'
                  : '0 8px 22px rgba(0,0,0,0.42)',
                transition: 'transform 220ms ease, box-shadow 220ms ease, border-color 220ms ease',
                textAlign: 'left',
              }}
              title={`${tr.title} — ${tr.artist}`}
            >
              {imgUrl ? (
                <img
                  src={imgUrl}
                  alt={tr.title}
                  referrerPolicy="no-referrer"
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
              ) : (
                <div
                  style={{
                    width: '100%',
                    height: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Disc size={Math.round(42 * zoom)} color="rgba(var(--mh-accent-rgb), 0.62)" />
                </div>
              )}

              {/* Bottom caption glass gradient */}
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 0,
                  padding: '22px 10px 8px',
                  background: 'linear-gradient(180deg, transparent, rgba(5, 4, 3, 0.88) 72%)',
                }}
              >
                <div
                  style={{
                    fontSize: Math.max(11, Math.round(12.5 * Math.min(1.2, zoom))),
                    fontWeight: 600,
                    color: isCurrent ? 'var(--mh-accent-soft)' : '#fffdf8',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {tr.title}
                </div>
                <div
                  style={{
                    fontSize: 10.5,
                    color: 'rgba(235, 228, 214, 0.72)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {tr.artist}
                </div>
              </div>

              {isCurrent && (
                <span
                  style={{
                    position: 'absolute',
                    top: 8,
                    right: 8,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: 'rgba(10, 8, 6, 0.76)',
                    border: '1px solid var(--mh-accent)',
                    color: 'var(--mh-accent)',
                    fontSize: 10,
                    fontWeight: 600,
                  }}
                >
                  <Play size={9} fill="currentColor" /> 正在播放
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Floating Glass Toolbar (Zoom + Locate Current Song + Auto-Focus Toggle) */}
      <div
        style={{
          position: 'absolute',
          bottom: 12,
          left: '50%',
          transform: 'translateX(-50%)',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '7px 14px',
          borderRadius: 999,
          background: 'linear-gradient(155deg, rgba(255,255,255,0.08), rgba(10,8,6,0.74))',
          backdropFilter: 'blur(16px) saturate(140%)',
          WebkitBackdropFilter: 'blur(16px) saturate(140%)',
          border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
          boxShadow: '0 14px 36px rgba(0, 0, 0, 0.56)',
          zIndex: 15,
        }}
      >
        <button
          className="mh-btn mh-btn-ghost"
          style={{ padding: 4 }}
          onClick={() => {
            const next = Math.max(0.6, Number((zoom - 0.15).toFixed(2)));
            setZoom(next);
            persistLattice({ zoom: next });
          }}
          title="缩小海报"
        >
          <ZoomOut size={14} />
        </button>
        <input
          data-testid="lattice-zoom-slider"
          type="range"
          min={0.6}
          max={2.0}
          step={0.05}
          value={zoom}
          onChange={(e) => {
            const next = Number(e.target.value);
            setZoom(next);
            persistLattice({ zoom: next });
          }}
          style={{ width: 96, accentColor: 'var(--mh-accent)' }}
        />
        <button
          className="mh-btn mh-btn-ghost"
          style={{ padding: 4 }}
          onClick={() => {
            const next = Math.min(2.0, Number((zoom + 0.15).toFixed(2)));
            setZoom(next);
            persistLattice({ zoom: next });
          }}
          title="放大海报"
        >
          <ZoomIn size={14} />
        </button>

        <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.16)' }} />

        <button
          data-testid="lattice-locate-btn"
          className="mh-btn mh-btn-gold"
          style={{ padding: '5px 12px', fontSize: 11.5, whiteSpace: 'nowrap', flexShrink: 0 }}
          onClick={() => locateCurrentSong(false)}
        >
          <Crosshair size={12} /> 定位当前歌曲
        </button>

        <button
          data-testid="lattice-autofocus-toggle"
          className={`mh-btn ${autoFocus ? 'mh-btn-active' : 'mh-btn-ghost'}`}
          style={{ padding: '5px 12px', fontSize: 11.5, whiteSpace: 'nowrap', flexShrink: 0 }}
          onClick={() => {
            const next = !autoFocus;
            persistLattice({ autoFocusOnTrackChange: next });
            pushToast(next ? '已开启切歌自动聚焦当前海报' : '已关闭切歌自动聚焦', 'info');
          }}
        >
          {autoFocus ? <Lock size={12} color="var(--mh-accent)" /> : <Unlock size={12} />}
          切歌自动聚焦：{autoFocus ? '开' : '关'}
        </button>
      </div>
    </div>
  );
};
