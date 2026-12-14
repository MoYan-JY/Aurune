// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Disc, Grid2X2, LayoutGrid, Lock, Play, Sparkles, Unlock, ZoomIn, ZoomOut } from 'lucide-react';
import { computeEffectiveLyricOffsetMs, type Playlist, type Track } from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';
import { KaraokeLineRenderer } from '../lyrics/KaraokeLineRenderer';

interface LatticePosterWallProps {
  visible: boolean;
  allTracks: Track[];
  playlists: Playlist[];
}

const INITIAL_RENDER_BATCH = 120;
const LOAD_MORE_BATCH = 120;

/**
 * T4.3 + v2.1.0 Lattice Bento Numbered Collage & In-Place Inline-Lyric Poster Wall:
 * - Explicit pixel `gridTemplateColumns` + `gridAutoRows` measured via ResizeObserver so
 *   1,000+ track libraries NEVER suffer CSS Grid implicit-row collapse or card overlap!
 * - Progressive scroll batching + incremental cover resolution keeps 60fps smooth on huge libraries.
 */
export const LatticePosterWall: React.FC<LatticePosterWallProps> = ({
  visible,
  allTracks,
  playlists,
}) => {
  const queueItems = usePlayerStore((s) => s.queueItems);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const currentCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const playing = usePlayerStore((s) => s.playing);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const activeLyricIndex = usePlayerStore((s) => s.activeLyricIndex);
  const lyricOffsetMs = usePlayerStore((s) => s.settings.visual.lyricOffsetMs);
  const trackLyricOffsetMs = usePlayerStore((s) => s.trackLyricOffsetMs);
  const positionSec = usePlayerStore((s) => s.positionSec);
  const durationSec = usePlayerStore((s) => s.durationSec);
  const latticeCfg = usePlayerStore((s) => s.settings.desktop.lattice);
  const updateDesktopSettings = usePlayerStore((s) => s.updateDesktopSettings);
  const playTrackFromList = usePlayerStore((s) => s.playTrackFromList);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [source, setSource] = useState<'queue' | 'playlist' | 'all'>(latticeCfg?.source ?? 'queue');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>(playlists[0]?.playlistId || '');
  const [playlistTracks, setPlaylistTracks] = useState<Track[]>([]);
  const [zoom, setZoom] = useState<number>(latticeCfg?.zoom ?? 1.0);
  const [layoutMode, setLayoutMode] = useState<'grid' | 'bento'>(latticeCfg?.layoutMode ?? 'bento');
  const [inlineHeroLyrics, setInlineHeroLyrics] = useState<boolean>(latticeCfg?.inlineHeroLyrics ?? true);
  const [coverUrls, setCoverUrls] = useState<Record<string, string>>({});
  const [failedCoverIds, setFailedCoverIds] = useState<Record<string, boolean>>({});
  const [pulseTrackId, setPulseTrackId] = useState<string | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(920);
  const [visibleLimit, setVisibleLimit] = useState<number>(INITIAL_RENDER_BATCH);

  const autoFocus = latticeCfg?.autoFocusOnTrackChange ?? true;
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const resolvedCoverKeyRef = useRef<Map<string, string>>(new Map());
  const inFlightCoverRef = useRef<Set<string>>(new Set());
  const unmountedRef = useRef<boolean>(false);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const inner = Math.max(320, el.clientWidth - 20);
      setContainerWidth(inner);
    };
    updateWidth();
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => updateWidth());
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, [visible]);

  useEffect(() => {
    if (playlists.length === 0) {
      if (selectedPlaylistId) setSelectedPlaylistId('');
      setPlaylistTracks([]);
      return;
    }
    if (!selectedPlaylistId || !playlists.some((p) => p.playlistId === selectedPlaylistId)) {
      setSelectedPlaylistId(playlists[0].playlistId);
      return;
    }
    if (source === 'playlist' && selectedPlaylistId) {
      void window.meloharbor.playlistGetTracks(selectedPlaylistId).then(setPlaylistTracks);
    }
  }, [source, selectedPlaylistId, playlists]);

  const allTracksById = useMemo(() => {
    const map = new Map<string, Track>();
    for (const t of allTracks) map.set(t.trackId, t);
    return map;
  }, [allTracks]);

  const wallTracks = useMemo<Track[]>(() => {
    if (source === 'queue') {
      const fromQ = queueItems
        .map((q) => (q.track ? (allTracksById.get(q.track.trackId) ?? q.track) : null))
        .filter((t): t is Track => Boolean(t));
      return fromQ.length > 0 ? fromQ : allTracks;
    }
    if (source === 'playlist') {
      const hydrated = playlistTracks.map((t) => allTracksById.get(t.trackId) ?? t);
      return hydrated.length > 0 ? hydrated : allTracks;
    }
    return allTracks;
  }, [source, queueItems, playlistTracks, allTracks, allTracksById]);

  // Reset visible batch cleanly when switching source
  useEffect(() => {
    const curIdx = currentTrack ? wallTracks.findIndex((t) => t.trackId === currentTrack.trackId) : -1;
    const minNeeded = curIdx >= 0 ? Math.max(INITIAL_RENDER_BATCH, curIdx + 24) : INITIAL_RENDER_BATCH;
    setVisibleLimit(Math.min(wallTracks.length, minNeeded));
  }, [source, selectedPlaylistId, wallTracks.length]);

  const visibleTracks = useMemo(
    () => wallTracks.slice(0, Math.max(INITIAL_RENDER_BATCH, visibleLimit)),
    [wallTracks, visibleLimit]
  );

  // Immediately hydrate currently playing track's already-verified cover URL
  useEffect(() => {
    if (currentTrack && currentCoverUrl) {
      setCoverUrls((prev) =>
        prev[currentTrack.trackId] === currentCoverUrl
          ? prev
          : { ...prev, [currentTrack.trackId]: currentCoverUrl }
      );
      setFailedCoverIds((prev) => {
        if (!prev[currentTrack.trackId]) return prev;
        const next = { ...prev };
        delete next[currentTrack.trackId];
        return next;
      });
    }
  }, [currentTrack?.trackId, currentCoverUrl]);

  // Incrementally resolve local & remote cover URLs for visible tiles WITHOUT race-condition cancellation drops!
  useEffect(() => {
    const pending: Array<{ track: Track; coverKey: string }> = [];
    for (const t of visibleTracks) {
      const remoteMetaUrl =
        typeof t.providerMeta?.remoteCoverUrl === 'string' && /^https?:\/\//i.test(t.providerMeta.remoteCoverUrl)
          ? t.providerMeta.remoteCoverUrl
          : '';
      const coverKey = t.coverCacheKey || remoteMetaUrl || '__ensure__';
      if (resolvedCoverKeyRef.current.get(t.trackId) === coverKey) continue;
      if (inFlightCoverRef.current.has(t.trackId)) continue;
      pending.push({ track: t, coverKey });
    }
    if (pending.length === 0) return;

    const batch = pending;
    for (const item of batch) {
      inFlightCoverRef.current.add(item.track.trackId);
    }

    const normalizeUrl = (raw: string): string =>
      raw.replace(/^http:\/\/(?!127\.0\.0\.1(?::|\/)|localhost(?::|\/))/i, 'https://');

    const resolve = async () => {
      const batchUpdates: Record<string, string> = {};
      let cursor = 0;
      const workerCount = Math.min(8, batch.length);

      const worker = async () => {
        while (cursor < batch.length && !unmountedRef.current) {
          const item = batch[cursor++];
          const t = item.track;
          try {
            let candidateKey = t.coverCacheKey || '';
            if (!candidateKey && typeof t.providerMeta?.remoteCoverUrl === 'string') {
              candidateKey = t.providerMeta.remoteCoverUrl;
            }
            if (!candidateKey) {
              try {
                const ensured = await window.meloharbor.libraryEnsureTrackCover(t.trackId);
                if (ensured?.coverCacheKey) candidateKey = ensured.coverCacheKey;
              } catch {
                // non-fatal
              }
            }
            let resolvedUrl = '';
            if (candidateKey) {
              if (/^https?:\/\//i.test(candidateKey) || candidateKey.startsWith('data:') || candidateKey.startsWith('blob:')) {
                resolvedUrl = normalizeUrl(candidateKey);
              } else {
                const url = await window.meloharbor.toLocalMediaUrl(candidateKey);
                if (url) resolvedUrl = normalizeUrl(url);
              }
            }
            if (!resolvedUrl && typeof t.providerMeta?.remoteCoverUrl === 'string' && /^https?:\/\//i.test(t.providerMeta.remoteCoverUrl)) {
              resolvedUrl = normalizeUrl(t.providerMeta.remoteCoverUrl);
            }
            if (resolvedUrl) {
              batchUpdates[t.trackId] = resolvedUrl;
            }
            resolvedCoverKeyRef.current.set(t.trackId, item.coverKey);
          } catch {
            // Allow retry on next render if transient IPC error
          } finally {
            inFlightCoverRef.current.delete(t.trackId);
          }
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => worker()));

      if (!unmountedRef.current && Object.keys(batchUpdates).length > 0) {
        setCoverUrls((prev) => ({ ...prev, ...batchUpdates }));
        setFailedCoverIds((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const tid of Object.keys(batchUpdates)) {
            if (next[tid]) {
              delete next[tid];
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }
    };
    void resolve();
  }, [visibleTracks]);

  const locateCurrentSong = (silent = false) => {
    if (!currentTrack) {
      if (!silent) pushToast('当前没有正在播放的歌曲', 'info');
      return;
    }
    const idx = wallTracks.findIndex((t) => t.trackId === currentTrack.trackId);
    if (idx < 0) {
      if (!silent) pushToast('当前歌曲不在所选海报墙分组中，可切换至「全部曲库」查看', 'info');
      return;
    }
    if (idx >= visibleLimit) {
      setVisibleLimit(Math.min(wallTracks.length, idx + 36));
      setTimeout(() => {
        const el = cardRefs.current.get(currentTrack.trackId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
          setPulseTrackId(currentTrack.trackId);
          setTimeout(() => setPulseTrackId((prev) => (prev === currentTrack.trackId ? null : prev)), 1400);
        }
      }, 90);
      if (!silent) pushToast(`已定位当前播放：《${currentTrack.title}》`, 'info');
      return;
    }
    const el = cardRefs.current.get(currentTrack.trackId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
      setPulseTrackId(currentTrack.trackId);
      setTimeout(() => setPulseTrackId((prev) => (prev === currentTrack.trackId ? null : prev)), 1400);
      if (!silent) pushToast(`已定位当前播放：《${currentTrack.title}》`, 'info');
    }
  };

  // Visibility-gated auto-focus on track change (T4.3)
  useEffect(() => {
    if (!visible || !autoFocus || !currentTrack) return;
    const timer = setTimeout(() => locateCurrentSong(true), 120);
    return () => clearTimeout(timer);
  }, [visible, autoFocus, currentTrack?.trackId]);

  const persistLattice = (
    patch: Partial<{
      autoFocusOnTrackChange: boolean;
      zoom: number;
      source: 'queue' | 'playlist' | 'all';
      layoutMode: 'grid' | 'bento';
      inlineHeroLyrics: boolean;
    }>
  ) => {
    void updateDesktopSettings({
      lattice: {
        autoFocusOnTrackChange: patch.autoFocusOnTrackChange ?? autoFocus,
        zoom: patch.zoom ?? zoom,
        source: patch.source ?? source,
        layoutMode: patch.layoutMode ?? layoutMode,
        inlineHeroLyrics: patch.inlineHeroLyrics ?? inlineHeroLyrics,
      },
    });
  };

  const activeLine =
    lyrics && activeLyricIndex >= 0 && activeLyricIndex < lyrics.lines.length
      ? lyrics.lines[activeLyricIndex]
      : lyrics?.lines[0] ?? null;
  const nextLine =
    lyrics && activeLyricIndex >= 0 && activeLyricIndex + 1 < lyrics.lines.length
      ? lyrics.lines[activeLyricIndex + 1]
      : null;

  const totalLyricOffsetMs = computeEffectiveLyricOffsetMs(lyrics, (lyricOffsetMs ?? 0) + (trackLyricOffsetMs ?? 0));

  const targetTile = Math.round(148 * Math.max(0.6, Math.min(2.0, zoom)));
  const gapPx = Math.max(8, Math.round(11 * zoom));
  const cols = Math.max(2, Math.floor((containerWidth + gapPx) / (targetTile + gapPx)));
  const cellPx = Math.max(86, Math.floor((containerWidth - (cols - 1) * gapPx) / cols));

  const orderedIds = useMemo(() => wallTracks.map((t) => t.trackId), [wallTracks]);
  const isBento = layoutMode === 'bento';

  return (
    <div
      data-testid="lattice-poster-wall"
      data-layout-mode={layoutMode}
      style={{
        position: 'relative',
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {/* Top source & Bento mode selector bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          marginBottom: 10,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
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

        {/* v2.1.0 Bento / Grid Mode Switch & Inline Hero Lyrics Toggle */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            data-testid="lattice-layout-bento"
            className={`mh-btn ${isBento ? 'mh-btn-active' : 'mh-btn-ghost'}`}
            style={{ fontSize: 11.5, padding: '5px 10px' }}
            onClick={() => {
              setLayoutMode('bento');
              persistLattice({ layoutMode: 'bento' });
            }}
          >
            <LayoutGrid size={12} /> Bento 唱词拼贴
          </button>
          <button
            data-testid="lattice-layout-grid"
            className={`mh-btn ${!isBento ? 'mh-btn-active' : 'mh-btn-ghost'}`}
            style={{ fontSize: 11.5, padding: '5px 10px' }}
            onClick={() => {
              setLayoutMode('grid');
              persistLattice({ layoutMode: 'grid' });
            }}
          >
            <Grid2X2 size={12} /> 经典网格
          </button>
          {isBento && (
            <button
              data-testid="lattice-inline-lyrics-toggle"
              className={`mh-btn ${inlineHeroLyrics ? 'mh-btn-active' : 'mh-btn-ghost'}`}
              style={{ fontSize: 11.5, padding: '5px 10px' }}
              onClick={() => {
                const next = !inlineHeroLyrics;
                setInlineHeroLyrics(next);
                persistLattice({ inlineHeroLyrics: next });
              }}
            >
              <Sparkles size={12} /> 原位唱词：{inlineHeroLyrics ? '开' : '关'}
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Collage Poster Grid / Bento Dense Hero Wall with explicit pixel gridAutoRows (zero overlap!) */}
      <div
        ref={scrollContainerRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (
            visibleLimit < wallTracks.length &&
            el.scrollTop + el.clientHeight >= el.scrollHeight - cellPx * 2.5
          ) {
            setVisibleLimit((prev) => Math.min(wallTracks.length, prev + LOAD_MORE_BATCH));
          }
        }}
        onWheel={(e) => {
          if (e.ctrlKey) {
            e.preventDefault();
            // Smooth proportional trackpad pinch-to-zoom (supports MacBook Pro fine deltaY & mouse wheel)
            const delta = Math.abs(e.deltaY) < 12 ? -e.deltaY * 0.014 : e.deltaY < 0 ? 0.1 : -0.1;
            const next = Math.max(0.6, Math.min(2.0, Number((zoom + delta).toFixed(3))));
            setZoom(next);
            persistLattice({ zoom: next });
          }
        }}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          overflowX: 'hidden',
          padding: '8px 6px 76px',
        }}
      >
        <div
          data-testid="lattice-grid-inner"
          data-cell-px={cellPx}
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${cols}, ${cellPx}px)`,
            gridAutoRows: `${cellPx}px`,
            gridAutoFlow: isBento ? 'dense' : 'row',
            gap: `${gapPx}px`,
            justifyContent: 'center',
            alignItems: 'stretch',
          }}
        >
          {visibleTracks.map((tr, idx) => {
            const isCurrent = currentTrack?.trackId === tr.trackId;
            const isPulsing = pulseTrackId === tr.trackId;
            const imgUrl =
              (isCurrent && currentCoverUrl ? currentCoverUrl : coverUrls[tr.trackId]) || '';
            const showImg = Boolean(imgUrl && !failedCoverIds[tr.trackId]);
            const isHero = isBento && isCurrent && cols >= 2;
            const seqLabel = String(idx + 1).padStart(2, '0');

            return (
              <button
                key={`${tr.trackId}_${idx}`}
                ref={(el) => {
                  if (el) cardRefs.current.set(tr.trackId, el);
                  else cardRefs.current.delete(tr.trackId);
                }}
                data-testid={`lattice-tile-${tr.trackId}`}
                data-current={isCurrent ? 'true' : 'false'}
                data-bento-hero={isHero ? 'true' : 'false'}
                onClick={() => void playTrackFromList(orderedIds, tr.trackId, 'manual', false)}
                style={{
                  position: 'relative',
                  gridColumn: isHero ? 'span 2' : 'span 1',
                  gridRow: isHero ? 'span 2' : 'span 1',
                  width: '100%',
                  height: '100%',
                  minWidth: 0,
                  minHeight: 0,
                  borderRadius: Math.max(10, Math.round((isHero ? 18 : 13) * zoom)),
                  overflow: 'hidden',
                  border: isCurrent
                    ? isBento
                      ? '2px solid #ffffff'
                      : '2px solid var(--mh-accent)'
                    : '1px solid rgba(255, 255, 255, 0.14)',
                  background:
                    'radial-gradient(circle at 30% 25%, rgba(var(--mh-accent-rgb), 0.22), rgba(10, 8, 6, 0.94))',
                  padding: 0,
                  cursor: 'pointer',
                  transform: isPulsing ? 'scale(1.03)' : 'scale(1)',
                  filter: isBento && !isCurrent ? 'brightness(0.72) saturate(0.86)' : 'none',
                  boxShadow: isCurrent
                    ? '0 0 28px rgba(255, 255, 255, 0.32), 0 0 32px rgba(var(--mh-accent-rgb), 0.48), 0 14px 36px rgba(0,0,0,0.68)'
                    : '0 8px 22px rgba(0,0,0,0.42)',
                  transition: 'transform 220ms ease, box-shadow 220ms ease, border-color 220ms ease, filter 220ms ease',
                  textAlign: 'left',
                  display: 'block',
                }}
                title={`${tr.title} — ${tr.artist}`}
              >
                {showImg ? (
                  <img
                    src={imgUrl}
                    alt={tr.title}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={() => {
                      const remoteFallback =
                        typeof tr.providerMeta?.remoteCoverUrl === 'string' &&
                        /^https?:\/\//i.test(tr.providerMeta.remoteCoverUrl)
                          ? tr.providerMeta.remoteCoverUrl.replace(/^http:\/\//i, 'https://')
                          : '';
                      if (remoteFallback && imgUrl !== remoteFallback) {
                        setCoverUrls((prev) => ({ ...prev, [tr.trackId]: remoteFallback }));
                      } else {
                        setFailedCoverIds((prev) => ({ ...prev, [tr.trackId]: true }));
                      }
                    }}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      display: 'block',
                      filter: isHero && inlineHeroLyrics ? 'brightness(0.76) blur(1px)' : 'none',
                      transform: isHero && playing ? 'scale(1.03)' : 'scale(1)',
                      transition: 'transform 450ms ease, filter 260ms ease',
                    }}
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
                    <Disc size={Math.round((isHero ? 74 : 42) * zoom)} color="rgba(var(--mh-accent-rgb), 0.62)" />
                  </div>
                )}

                {/* Top-left Bento Sequence Number Badge (01, 02, 03...) */}
                {isBento && (
                  <span
                    data-testid="lattice-seq-badge"
                    style={{
                      position: 'absolute',
                      top: 8,
                      left: 8,
                      padding: '2px 7px',
                      borderRadius: 6,
                      background: isCurrent ? '#ffffff' : 'rgba(8, 8, 10, 0.72)',
                      color: isCurrent ? '#121212' : 'rgba(255, 255, 255, 0.9)',
                      fontSize: 10.5,
                      fontWeight: 700,
                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                      letterSpacing: '0.06em',
                    }}
                  >
                    {seqLabel}
                  </span>
                )}

                {/* In-Place Bento 2×2 Hero Card Live Word-Highlighted Lyrics Overlay */}
                {isHero && inlineHeroLyrics && (
                  <div
                    data-testid="lattice-hero-inline-lyric"
                    style={{
                      position: 'absolute',
                      left: 14,
                      right: 14,
                      top: '44%',
                      transform: 'translateY(-50%)',
                      padding: '12px 14px',
                      borderRadius: 14,
                      background: 'linear-gradient(160deg, rgba(10, 9, 8, 0.72), rgba(10, 9, 8, 0.46))',
                      backdropFilter: 'blur(12px)',
                      WebkitBackdropFilter: 'blur(12px)',
                      border: '1px solid rgba(255, 255, 255, 0.22)',
                      pointerEvents: 'none',
                    }}
                  >
                    <div
                      style={{
                        fontSize: Math.max(15, Math.round(18 * Math.min(1.25, zoom))),
                        fontWeight: 700,
                        lineHeight: 1.4,
                        letterSpacing: '0.02em',
                        color: '#fffdf8',
                        textShadow: '0 2px 12px rgba(0,0,0,0.6)',
                      }}
                    >
                      {activeLine ? (
                        <KaraokeLineRenderer
                          line={activeLine}
                          fallbackText={tr.title}
                          active={true}
                          playing={playing}
                          offsetMs={totalLyricOffsetMs}
                          accentColor="var(--mh-accent-soft, #f3d284)"
                          unsungColor="rgba(255,255,255,0.48)"
                        />
                      ) : (
                        tr.title
                      )}
                    </div>
                    {(activeLine?.translation || nextLine?.text) && (
                      <div
                        style={{
                          marginTop: 5,
                          fontSize: 11.5,
                          color: 'rgba(240, 234, 224, 0.72)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {activeLine?.translation || nextLine?.text}
                      </div>
                    )}
                    <div
                      style={{
                        marginTop: 8,
                        height: 2.5,
                        borderRadius: 99,
                        background: 'rgba(255, 255, 255, 0.16)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          height: '100%',
                          width: `${Math.min(100, Math.round((positionSec / Math.max(1, durationSec || 1)) * 100))}%`,
                          background: 'linear-gradient(90deg, #ffffff, var(--mh-accent))',
                          transition: 'width 240ms linear',
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Bottom caption glass gradient */}
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: 0,
                    padding: isHero ? '26px 14px 12px' : '22px 10px 8px',
                    background: 'linear-gradient(180deg, transparent, rgba(5, 4, 3, 0.9) 72%)',
                  }}
                >
                  <div
                    style={{
                      fontSize: isHero
                        ? Math.max(14, Math.round(16 * Math.min(1.2, zoom)))
                        : Math.max(11, Math.round(12.5 * Math.min(1.2, zoom))),
                      fontWeight: 600,
                      color: isCurrent ? '#ffffff' : '#fffdf8',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {tr.title}
                  </div>
                  <div
                    style={{
                      fontSize: isHero ? 12 : 10.5,
                      color: 'rgba(235, 228, 214, 0.76)',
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
                      background: 'rgba(10, 8, 6, 0.78)',
                      border: '1px solid #ffffff',
                      color: '#ffffff',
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

        {visibleLimit < wallTracks.length && (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '18px 0 8px' }}>
            <button
              type="button"
              className="mh-btn mh-btn-ghost"
              style={{ fontSize: 12, padding: '6px 16px' }}
              onClick={() => setVisibleLimit((prev) => Math.min(wallTracks.length, prev + LOAD_MORE_BATCH))}
            >
              继续加载更多封面（已显示 {visibleTracks.length} / {wallTracks.length} 首）
            </button>
          </div>
        )}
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
