// SPDX-License-Identifier: GPL-3.0-only

﻿import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Activity,
  ArrowLeft,
  BookOpen,
  Check,
  ChevronRight,
  ChevronUp,
  Copy,
  Disc,
  Edit3,
  ExternalLink,
  FolderOpen,
  FolderSearch,
  Globe,
  Heart,
  LayoutGrid,
  ListMusic,
  ListPlus,
  Loader2,
  LocateFixed,
  MoreHorizontal,
  Music,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
  LogOut,
  LogIn,
  Clock,
  Layers,
  Grid,
  Wand2,
  X,
} from 'lucide-react';
import { pinyin } from 'pinyin-pro';
import {
  groupTracksByArtist,
  mergeTracksBySong,
  normalizeArtistGroupKey,
  type MergedTrackEntry,
  type Playlist,
  type ProviderId,
  type Track,
} from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { PlatformLogoBadge, PLATFORM_DISPLAY_NAME, getTrackModBadgeLabel } from '../components/PlatformBadge';
import { LatticePosterWall } from '../components/LatticePosterWall';
import { FavoriteHeart } from '../components/FavoriteHeart';
import { usePlayerStore } from '../stores/usePlayerStore';
import { ModSlotHost } from '../mods/ModSlotHost';
import { ModSourceSearchPanel } from '../mods/ModSourceSearchPanel';
import { getModRuntime, useModRuntimeSnapshot } from '../mods/modRuntimeBridge';
import { buildLibraryPlayOrder } from '../utils/playbackQueuePlanner';
import {
  loadLibrarySorts,
  nextSort,
  saveLibrarySorts,
  sortEntries,
  type LibrarySort,
  type LibrarySortKey,
} from '../utils/librarySort';
import { TrackCover } from '../components/ui/TrackCover';
import { openTrackMenu } from '../components/ui/trackMenu';
import type { MenuItem } from '../components/ui/ContextMenu';
import {
  formatLoggedInFourPlatformsLabel,
  getLoggedInFourProviders,
} from '../utils/fourPlatformSearch';

type LibraryTab = 'all' | 'lattice' | 'albums' | 'artists' | 'folders' | 'favorites' | 'playlists' | 'recent' | 'trash' | 'providers' | 'mod_sources';
type TrashFilter = 'all' | 'tracks' | 'playlists';

// Persist Library active view, per-list scroll offsets, and playlist track cache across
// page transitions (曲库 <-> 3D 舞台 / 主页) and Library tab switches so song lists ALWAYS resume at exact position!
interface PersistedLibraryViewState {
  tab: LibraryTab;
  selectedPlaylistId: string | null;
  selectedAlbum: string | null;
  selectedArtist: string | null;
  selectedFolder: string | null;
}

const persistedLibraryView: PersistedLibraryViewState = {
  tab: 'all',
  selectedPlaylistId: null,
  selectedAlbum: null,
  selectedArtist: null,
  selectedFolder: null,
};
const libraryScrollOffsets = new Map<string, number>();
const persistedPlaylistTracksCache = new Map<string, Track[]>();
const MAX_CACHED_PLAYLISTS = 40;
/** Phones (portrait) + touch phones in landscape share the compact tap-to-play library layout. */
const LIBRARY_COMPACT_QUERY = '(max-width: 768px), (max-height: 540px) and (orientation: landscape) and (pointer: coarse)';

function safeDecodeModPlaylistName(playlistId: string): string {
  const raw = playlistId.startsWith('modpl:') ? playlistId.slice('modpl:'.length) : playlistId;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function setCachedPlaylistTracks(playlistId: string, list: Track[]): void {
  if (persistedPlaylistTracksCache.has(playlistId)) {
    persistedPlaylistTracksCache.delete(playlistId);
  }
  persistedPlaylistTracksCache.set(playlistId, list);
  if (persistedPlaylistTracksCache.size > MAX_CACHED_PLAYLISTS) {
    const oldestKey = persistedPlaylistTracksCache.keys().next().value;
    if (oldestKey !== undefined) persistedPlaylistTracksCache.delete(oldestKey);
  }
}

interface LibraryVirtualTrackViewportProps {
  scrollKey: string;
  entries: MergedTrackEntry[];
  disableScrollRestore: boolean;
  loading?: boolean;
  emptyContent: React.ReactNode;
  renderRow: (entry: MergedTrackEntry, index: number, startY: number, picked: boolean) => React.ReactNode;
  /** Column titles; null on phones, where a row has no columns */
  sort: LibrarySort | null;
  onSort: ((key: LibrarySortKey) => void) | null;
  /** Place of the song that is playing, -1 when it is not in this list */
  playingIndex: number;
  onPlayRow: (entry: MergedTrackEntry) => void;
}

const LIBRARY_COLUMNS: Array<{ key: LibrarySortKey; label: string; right?: boolean }> = [
  { key: 'title', label: '歌名' },
  { key: 'artist', label: '歌手' },
  { key: 'album', label: '专辑' },
  { key: 'spec', label: '音质' },
  { key: 'duration', label: '时长', right: true },
];

/**
 * Isolated per-view virtualized track viewport keyed by `scrollKey`:
 * - Uses React state callback ref (`setScrollEl`) so `@tanstack/react-virtual` ALWAYS attaches
 *   immediately to newly mounted scroll containers (fixes blank playlist right-pane bug!).
 * - Initializes & restores each view's independent `scrollTop` from `libraryScrollOffsets` so
 *   switching tabs / playlists / pages (曲库 <-> 3D 舞台 / 主页) never jumps back to top!
 */
const LibraryVirtualTrackViewport: React.FC<LibraryVirtualTrackViewportProps> = ({
  scrollKey,
  entries,
  disableScrollRestore,
  loading = false,
  emptyContent,
  renderRow,
  sort,
  onSort,
  playingIndex,
  onPlayRow,
}) => {
  // The row chosen with a click or the arrow keys
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const pickedIndex = pickedKey === null ? -1 : entries.findIndex((e) => e.key === pickedKey);
  // Rows shown first come in one after another; rows met while scrolling are simply there
  const [fresh, setFresh] = useState(true);
  useEffect(() => {
    const timer = window.setTimeout(() => setFresh(false), 700);
    return () => window.clearTimeout(timer);
  }, []);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const restoredRef = useRef(false);
  const savedInitialOffset = !disableScrollRestore ? (libraryScrollOffsets.get(scrollKey) ?? 0) : 0;

  const rowVirtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollEl,
    estimateSize: () => 52,
    overscan: 8,
    initialOffset: savedInitialOffset,
  });

  useLayoutEffect(() => {
    if (!scrollEl) return;
    if (entries.length === 0) {
      rowVirtualizer.measure();
      return;
    }
    if (disableScrollRestore) {
      restoredRef.current = false;
      scrollEl.scrollTop = 0;
      rowVirtualizer.scrollToOffset(0);
      rowVirtualizer.measure();
      return;
    }
    if (!restoredRef.current) {
      restoredRef.current = true;
      const saved = libraryScrollOffsets.get(scrollKey) ?? 0;
      const maxTop = Math.max(0, entries.length * 52 - (scrollEl.clientHeight || 0));
      const target = saved > 0 ? Math.min(saved, maxTop > 0 ? maxTop : saved) : 0;
      scrollEl.scrollTop = target;
      rowVirtualizer.scrollToOffset(target);
      rowVirtualizer.measure();
      const rafId = window.requestAnimationFrame(() => {
        if (!scrollEl.isConnected) return;
        const liveMax = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
        const liveTarget = saved > 0 ? Math.min(saved, liveMax > 0 ? liveMax : saved) : 0;
        if (Math.abs(scrollEl.scrollTop - liveTarget) > 2) {
          scrollEl.scrollTop = liveTarget;
          rowVirtualizer.scrollToOffset(liveTarget);
        }
        rowVirtualizer.measure();
      });
      return () => window.cancelAnimationFrame(rafId);
    }
    rowVirtualizer.measure();
  }, [scrollEl, entries.length, scrollKey, disableScrollRestore, rowVirtualizer]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (disableScrollRestore || entries.length === 0 || !restoredRef.current) return;
    libraryScrollOffsets.set(scrollKey, e.currentTarget.scrollTop);
  };

  const goTo = (index: number, align: 'auto' | 'center' = 'auto') => {
    const entry = entries[Math.max(0, Math.min(entries.length - 1, index))];
    if (!entry) return;
    setPickedKey(entry.key);
    rowVirtualizer.scrollToIndex(entries.indexOf(entry), { align });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Buttons inside a row keep their own keys
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey || entries.length === 0) return;
    const page = Math.max(1, Math.floor((scrollEl?.clientHeight ?? 520) / 52) - 1);
    const from = pickedIndex >= 0 ? pickedIndex : playingIndex;
    if (e.key === 'ArrowDown') goTo(from + 1);
    else if (e.key === 'ArrowUp') goTo(from < 0 ? 0 : from - 1);
    else if (e.key === 'PageDown') goTo(from + page);
    else if (e.key === 'PageUp') goTo(from - page);
    else if (e.key === 'Home') goTo(0);
    else if (e.key === 'End') goTo(entries.length - 1);
    else if (e.key === 'Enter' && pickedIndex >= 0) onPlayRow(entries[pickedIndex]);
    else return;
    e.preventDefault();
  };

  const virtualItems = rowVirtualizer.getVirtualItems();
  // Defensive frame-0 fallback before ResizeObserver fires so a non-empty list NEVER paints blank!
  const effectiveItems: Array<{ index: number; start: number }> =
    virtualItems.length > 0 || entries.length === 0
      ? virtualItems
      : (() => {
          const anchorTop = scrollEl?.scrollTop ?? savedInitialOffset;
          const startIdx = Math.max(0, Math.min(entries.length - 1, Math.floor(anchorTop / 52)));
          const endIdx = Math.min(entries.length, startIdx + 24);
          const fallback: Array<{ index: number; start: number }> = [];
          for (let i = startIdx; i < endIdx; i += 1) {
            fallback.push({ index: i, start: i * 52 });
          }
          return fallback;
        })();

  return (
    <>
    {onSort && entries.length > 0 && (
      <div className="mh-track-head" role="row" data-testid="library-sort-head">
        <button
          type="button"
          className="mh-icon-btn"
          disabled={playingIndex < 0}
          onClick={() => goTo(playingIndex, 'center')}
          title="定位正在播放的歌"
          aria-label="定位正在播放的歌"
        >
          <LocateFixed size={13} />
        </button>
        {LIBRARY_COLUMNS.map((c) => {
          const on = sort?.key === c.key;
          return (
            <button
              key={c.key}
              type="button"
              data-testid={`library-sort-${c.key}`}
              className={`mh-track-head-col${on ? ' is-on' : ''}${c.right ? ' is-right' : ''}`}
              aria-sort={on ? (sort.desc ? 'descending' : 'ascending') : 'none'}
              onClick={() => onSort(c.key)}
            >
              <span>{c.label}</span>
              <ChevronUp size={12} style={{ rotate: on && sort.desc ? '180deg' : '0deg' }} />
            </button>
          );
        })}
        <button
          type="button"
          data-testid="library-sort-added"
          className={`mh-track-head-col is-right${sort?.key === 'added' ? ' is-on' : ''}`}
          onClick={() => onSort('added')}
        >
          <span>添加时间</span>
          <ChevronUp size={12} style={{ rotate: sort?.key === 'added' && sort.desc ? '180deg' : '0deg' }} />
        </button>
      </div>
    )}
    <div
      ref={setScrollEl}
      data-testid="virtual-track-list"
      data-scroll-key={scrollKey}
      data-arrow-nav=""
      data-fresh={fresh ? '' : undefined}
      tabIndex={entries.length > 0 ? 0 : -1}
      onKeyDown={handleKeyDown}
      onClick={(e) => {
        const at = (e.target as Element).closest<HTMLElement>('[data-row]')?.dataset.row;
        if (at !== undefined && entries[Number(at)]) setPickedKey(entries[Number(at)].key);
      }}
      onScroll={handleScroll}
      style={{ flex: 1, minHeight: 0, overflowY: 'auto', position: 'relative', marginTop: 8 }}
    >
      {loading && entries.length === 0 ? (
        <div
          style={{
            padding: 36,
            textAlign: 'center',
            color: 'var(--mh-mist)',
            fontSize: 13,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
          }}
        >
          <Loader2 size={15} className="mh-spin" color="var(--mh-accent-soft)" />
          <span>正在加载歌单曲目…</span>
        </div>
      ) : entries.length === 0 ? (
        emptyContent
      ) : (
        <div style={{ height: rowVirtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
          {effectiveItems.map((vRow) => {
            const entry = entries[vRow.index];
            if (!entry) return null;
            return renderRow(entry, vRow.index, vRow.start, vRow.index === pickedIndex);
          })}
        </div>
      )}
    </div>
    </>
  );
};

function usePersistentScrollContainer(scrollKey: string, active: boolean) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const restoredTargetRef = useRef<{ el: HTMLDivElement; key: string } | null>(null);

  useLayoutEffect(() => {
    if (!active || !el) {
      restoredTargetRef.current = null;
      return;
    }
    if (restoredTargetRef.current?.el === el && restoredTargetRef.current?.key === scrollKey) {
      return;
    }
    restoredTargetRef.current = { el, key: scrollKey };
    const saved = libraryScrollOffsets.get(scrollKey) ?? 0;
    el.scrollTop = saved;
    if (saved > 0) {
      const rafId = window.requestAnimationFrame(() => {
        if (el.isConnected && Math.abs(el.scrollTop - saved) > 2) {
          el.scrollTop = saved;
        }
      });
      return () => window.cancelAnimationFrame(rafId);
    }
  }, [el, active, scrollKey]);

  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (
      !active ||
      restoredTargetRef.current?.el !== e.currentTarget ||
      restoredTargetRef.current?.key !== scrollKey
    ) {
      return;
    }
    libraryScrollOffsets.set(scrollKey, e.currentTarget.scrollTop);
  };

  return { ref: setEl, onScroll };
}

function formatDur(ms: number): string {
  const s = Math.max(0, Math.floor((ms || 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function formatDeletedAt(iso?: string | null): string {
  if (!iso) return '已删除';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '已删除';
  const diffSec = Math.floor((Date.now() - dt.getTime()) / 1000);
  if (diffSec < 60) return '刚刚删除';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `${m}-${d} ${hh}:${mm}`;
}

export const LibraryPage: React.FC = () => {
  const ready = usePlayerStore((s) => s.ready);
  const runtime = usePlayerStore((s) => s.capabilities.runtime);
  const tracks = usePlayerStore((s) => s.tracks);
  const playlists = usePlayerStore((s) => s.playlists);
  const deletedTracks = usePlayerStore((s) => s.deletedTracks);
  const deletedPlaylists = usePlayerStore((s) => s.deletedPlaylists);
  const recentTracks = usePlayerStore((s) => s.recentTracks);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const playing = usePlayerStore((s) => s.playing);
  const queueItems = usePlayerStore((s) => s.queueItems);
  const playNextQueueIds = usePlayerStore((s) => s.playNextQueueIds);
  const currentQueueItemId = usePlayerStore((s) => s.currentQueueItemId);
  const providerAccounts = usePlayerStore((s) => s.providerAccounts);
  const settings = usePlayerStore((s) => s.settings);
  const capabilities = usePlayerStore((s) => s.capabilities);
  const scanProgress = usePlayerStore((s) => s.scanProgress);

  const importAudioFiles = usePlayerStore((s) => s.importAudioFiles);
  const importAudioFolder = usePlayerStore((s) => s.importAudioFolder);
  const playTrackFromList = usePlayerStore((s) => s.playTrackFromList);
  const enqueuePlayNext = usePlayerStore((s) => s.enqueuePlayNext);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  const refreshLibrary = usePlayerStore((s) => s.refreshLibrary);
  const removeExternalModTrack = usePlayerStore((s) => s.removeExternalModTrack);
  const deleteTracks = usePlayerStore((s) => s.deleteTracks);
  const restoreTrack = usePlayerStore((s) => s.restoreTrack);
  const permanentlyDeleteTrack = usePlayerStore((s) => s.permanentlyDeleteTrack);
  const deletePlaylist = usePlayerStore((s) => s.deletePlaylist);
  const restorePlaylist = usePlayerStore((s) => s.restorePlaylist);
  const permanentlyDeletePlaylist = usePlayerStore((s) => s.permanentlyDeletePlaylist);
  const restoreAllDeleted = usePlayerStore((s) => s.restoreAllDeleted);
  const emptyDeletedTrash = usePlayerStore((s) => s.emptyDeletedTrash);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const loginProvider = usePlayerStore((s) => s.loginProvider);
  const syncProviderPlaylists = usePlayerStore((s) => s.syncProviderPlaylists);
  const syncAllProviders = usePlayerStore((s) => s.syncAllProviders);
  const logoutProvider = usePlayerStore((s) => s.logoutProvider);
  const openSongNotesModal = usePlayerStore((s) => s.openSongNotesModal);
  const setBatchEnrichModalOpen = usePlayerStore((s) => s.setBatchEnrichModalOpen);
  const navidromeStatus = usePlayerStore((s) => s.navidromeStatus);
  const refreshNavidromeStatus = usePlayerStore((s) => s.refreshNavidromeStatus);
  const providerDiagnostics = usePlayerStore((s) => s.providerDiagnostics);
  const runProviderDiagnostics = usePlayerStore((s) => s.runProviderDiagnostics);
  const pushToast = usePlayerStore((s) => s.pushToast);
  const modImportedTracks = usePlayerStore((s) => s.modImportedTracks);
  const modSearchPrefillKeyword = usePlayerStore((s) => s.modSearchPrefillKeyword);
  const modSearchPrefillModId = usePlayerStore((s) => s.modSearchPrefillModId);
  const setModSearchPrefill = usePlayerStore((s) => s.setModSearchPrefill);
  const libraryNavigationTarget = usePlayerStore((s) => s.libraryNavigationTarget);
  const clearLibraryNavigationTarget = usePlayerStore((s) => s.clearLibraryNavigationTarget);
  const modSnapshot = useModRuntimeSnapshot();
  const hasModSourcePanel =
    !modSnapshot.safeMode && (modSnapshot.sourceProviders.length > 0 || modImportedTracks.length > 0);
  const loggedInFourProviders = useMemo(
    () => getLoggedInFourProviders(providerAccounts),
    [providerAccounts]
  );

  const [tab, setTab] = useState<LibraryTab>(() => persistedLibraryView.tab);

  useEffect(() => {
    if ((modSearchPrefillKeyword || modSearchPrefillModId) && hasModSourcePanel) {
      setTab('mod_sources');
    }
  }, [modSearchPrefillKeyword, modSearchPrefillModId, hasModSourcePanel]);

  useEffect(() => {
    if (!libraryNavigationTarget) return;
    const targetTab: LibraryTab =
      libraryNavigationTarget.tab === 'mod_sources' && !hasModSourcePanel
        ? 'all'
        : libraryNavigationTarget.tab;
    setTab(targetTab);
    setSelectedAlbum(null);
    setSelectedArtist(null);
    setSelectedFolder(null);
    if (targetTab !== 'playlists') {
      setSelectedPlaylistId(null);
    }
    if (typeof libraryNavigationTarget.searchKeyword === 'string' && targetTab !== 'mod_sources') {
      setSearch(libraryNavigationTarget.searchKeyword);
    }
    clearLibraryNavigationTarget();
  }, [libraryNavigationTarget, hasModSourcePanel, clearLibraryNavigationTarget]);
  const [diagBusy, setDiagBusy] = useState(false);
  const [navUrl, setNavUrl] = useState(navidromeStatus?.serverUrl || '');
  const [navUser, setNavUser] = useState(navidromeStatus?.username || '');
  const [navPass, setNavPass] = useState('');
  const [navName, setNavName] = useState(navidromeStatus?.serverName || '家庭 Navidrome NAS');
  const [navBusy, setNavBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(
    () => persistedLibraryView.selectedPlaylistId
  );
  const [playlistTracks, setPlaylistTracks] = useState<Track[]>(() =>
    persistedLibraryView.selectedPlaylistId
      ? (persistedPlaylistTracksCache.get(persistedLibraryView.selectedPlaylistId) ?? [])
      : []
  );
  const [playlistLoading, setPlaylistLoading] = useState(false);
  const playlistLoadSeqRef = useRef(0);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [selectedAlbum, setSelectedAlbum] = useState<string | null>(() => persistedLibraryView.selectedAlbum);
  const [selectedArtist, setSelectedArtist] = useState<string | null>(() => persistedLibraryView.selectedArtist);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(() => persistedLibraryView.selectedFolder);

  useEffect(() => {
    persistedLibraryView.tab = tab;
    persistedLibraryView.selectedPlaylistId = selectedPlaylistId;
    persistedLibraryView.selectedAlbum = selectedAlbum;
    persistedLibraryView.selectedArtist = selectedArtist;
    persistedLibraryView.selectedFolder = selectedFolder;
  }, [tab, selectedPlaylistId, selectedAlbum, selectedArtist, selectedFolder]);
  const [mobileTrackSheet, setMobileTrackSheet] = useState<{
    track: Track;
    variants: Track[];
    canRemoveFromPlaylist: boolean;
  } | null>(null);
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(LIBRARY_COMPACT_QUERY).matches
      : false
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(LIBRARY_COMPACT_QUERY);
    const onChange = () => setIsCompactViewport(mq.matches);
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Tag & Cover editor modal state
  const [editingTrack, setEditingTrack] = useState<Track | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editArtist, setEditArtist] = useState('');
  const [editAlbum, setEditAlbum] = useState('');
  const [editCoverPath, setEditCoverPath] = useState<string | undefined>(undefined);

  // Add-to-playlist menu
  const [addMenuTrackId, setAddMenuTrackId] = useState<string | null>(null);

  // Deleted / Trash module state
  const [trashFilter, setTrashFilter] = useState<TrashFilter>('all');
  const [confirmPurge, setConfirmPurge] = useState<
    | { kind: 'track'; track: Track }
    | { kind: 'playlist'; playlist: Playlist }
    | { kind: 'empty_all' }
    | null
  >(null);

  // Aggregated online search (M3) + inline zero-hit four-platform search fallback
  const [onlineQuery, setOnlineQuery] = useState('');
  const [onlineResults, setOnlineResults] = useState<Track[]>([]);
  const [onlineSearching, setOnlineSearching] = useState(false);
  const [syncingCovers, setSyncingCovers] = useState(false);
  const [inlineWebSearchQuery, setInlineWebSearchQuery] = useState('');
  const [inlineWebSearchResults, setInlineWebSearchResults] = useState<Track[]>([]);
  const [inlineWebSearchLoading, setInlineWebSearchLoading] = useState(false);
  const [inlineWebSearchDone, setInlineWebSearchDone] = useState(false);
  const inlineWebSearchSeqRef = useRef(0);

  useEffect(() => {
    inlineWebSearchSeqRef.current += 1;
    setInlineWebSearchLoading(false);
    setInlineWebSearchDone(false);
    setInlineWebSearchQuery('');
    setInlineWebSearchResults([]);
  }, [search, tab, selectedPlaylistId]);

  const playlistSidebarScroll = usePersistentScrollContainer('playlists_sidebar', tab === 'playlists');
  const albumWallScroll = usePersistentScrollContainer('albums_overview', tab === 'albums' && !selectedAlbum);
  const artistsGridScroll = usePersistentScrollContainer('artists_overview', tab === 'artists' && !selectedArtist);
  const foldersListScroll = usePersistentScrollContainer('folders_overview', tab === 'folders' && !selectedFolder);
  const trashListScroll = usePersistentScrollContainer('trash_overview', tab === 'trash');

  useEffect(() => {
    const win = window as unknown as { __auruneCloseLibraryOverlay?: () => boolean };
    win.__auruneCloseLibraryOverlay = () => {
      if (mobileTrackSheet) {
        setMobileTrackSheet(null);
        return true;
      }
      if (addMenuTrackId) {
        setAddMenuTrackId(null);
        return true;
      }
      if (confirmPurge) {
        setConfirmPurge(null);
        return true;
      }
      if (editingTrack) {
        setEditingTrack(null);
        return true;
      }
      if (inlineWebSearchDone) {
        setInlineWebSearchDone(false);
        setInlineWebSearchResults([]);
        return true;
      }
      if (isCompactViewport && tab === 'playlists' && selectedPlaylistId) {
        setSelectedPlaylistId(null);
        return true;
      }
      if (tab === 'albums' && selectedAlbum) {
        setSelectedAlbum(null);
        return true;
      }
      if (tab === 'artists' && selectedArtist) {
        setSelectedArtist(null);
        return true;
      }
      if (tab === 'folders' && selectedFolder) {
        setSelectedFolder(null);
        return true;
      }
      return false;
    };
    return () => {
      delete win.__auruneCloseLibraryOverlay;
    };
  }, [
    mobileTrackSheet,
    addMenuTrackId,
    confirmPurge,
    editingTrack,
    inlineWebSearchDone,
    isCompactViewport,
    tab,
    selectedPlaylistId,
    selectedAlbum,
    selectedArtist,
    selectedFolder,
  ]);

  useEffect(() => {
    if (!confirmPurge && !editingTrack && !addMenuTrackId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmPurge) setConfirmPurge(null);
      else if (editingTrack) setEditingTrack(null);
      else if (addMenuTrackId) setAddMenuTrackId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmPurge, editingTrack, addMenuTrackId]);

  useEffect(() => {
    const playlistsHydrated = ready || playlists.length > 0;
    const liveIds = new Set(playlists.map((p) => p.playlistId));
    if (playlistsHydrated && persistedPlaylistTracksCache.size > 0) {
      for (const cachedId of Array.from(persistedPlaylistTracksCache.keys())) {
        if (!liveIds.has(cachedId)) persistedPlaylistTracksCache.delete(cachedId);
      }
    }
    if (selectedPlaylistId && playlistsHydrated && !liveIds.has(selectedPlaylistId)) {
      setSelectedPlaylistId(null);
      setPlaylistTracks([]);
      setPlaylistLoading(false);
      return;
    }
    if (tab === 'playlists' && selectedPlaylistId) {
      const seq = ++playlistLoadSeqRef.current;
      if (selectedPlaylistId.startsWith('modpl:')) {
        const plName = safeDecodeModPlaylistName(selectedPlaylistId);
        const modList = tracks.filter((t) => {
          if (t.source !== 'mod') return false;
          const meta = (t.providerMeta ?? {}) as Record<string, unknown>;
          const names = Array.isArray(meta.playlistNames) ? (meta.playlistNames as string[]) : [];
          return names.includes(plName) || meta.playlistName === plName;
        });
        setCachedPlaylistTracks(selectedPlaylistId, modList);
        setPlaylistTracks(modList);
        setPlaylistLoading(false);
      } else {
        const cached = persistedPlaylistTracksCache.get(selectedPlaylistId);
        if (cached) {
          setPlaylistTracks(cached);
          setPlaylistLoading(false);
        } else {
          setPlaylistTracks([]);
          setPlaylistLoading(true);
        }
        void window.meloharbor
          .playlistGetTracks(selectedPlaylistId)
          .then((rows) => {
            if (playlistLoadSeqRef.current !== seq) return;
            const list = Array.isArray(rows) ? rows : [];
            setCachedPlaylistTracks(selectedPlaylistId, list);
            setPlaylistTracks(list);
            setPlaylistLoading(false);
          })
          .catch(() => {
            if (playlistLoadSeqRef.current !== seq) return;
            setPlaylistLoading(false);
          });
      }
    }
  }, [ready, tab, selectedPlaylistId, playlists, tracks]);

  // Deduplicate & merge identical songs across Local / NetEase / KuGou / QQ in "全部歌曲"
  const mergedAllEntries = useMemo(() => mergeTracksBySong(tracks), [tracks]);

  const [sorts, setSorts] = useState(loadLibrarySorts);
  const listSort = sorts[tab] ?? null;
  const changeSort = (key: LibrarySortKey) => {
    const next = { ...sorts };
    const s = nextSort(listSort, key);
    if (s) next[tab] = s;
    else delete next[tab];
    setSorts(next);
    saveLibrarySorts(next);
  };

  // Fast client-side multi-field + Chinese pinyin/initials search (returns MergedTrackEntry[] uniformly)
  const matchingEntries = useMemo<MergedTrackEntry[]>(() => {
    let base: MergedTrackEntry[];
    if (tab === 'all' || (tab === 'playlists' && !selectedPlaylistId)) {
      base = mergedAllEntries;
    } else {
      let list: Track[] = tracks;
      if (tab === 'favorites') list = tracks.filter((t) => t.isFavorite);
      else if (tab === 'recent') list = recentTracks;
      else if (tab === 'playlists' && selectedPlaylistId) list = playlistTracks;
      else if (tab === 'albums' && selectedAlbum)
        list = tracks
          .filter((t) => t.album === selectedAlbum)
          .sort((a, b) => a.discNumber - b.discNumber || a.trackNumber - b.trackNumber);
      else if (tab === 'artists' && selectedArtist)
        list = tracks.filter((t) => normalizeArtistGroupKey(t.artist) === selectedArtist);
      else if (tab === 'folders' && selectedFolder) list = tracks.filter((t) => t.folderPath === selectedFolder);
      base = list.map((t) => ({
        key: t.trackId,
        primary: t,
        sources: [t.source],
        variants: [t],
      }));
    }

    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter((entry) => {
      const t = entry.primary;
      const hay = `${t.title} ${t.artist} ${t.album} ${t.audioSpec?.codec || ''} ${entry.sources.join(' ')}`.toLowerCase();
      if (hay.includes(q)) return true;
      if (/[\u4e00-\u9fff]/.test(hay)) {
        try {
          const initials = pinyin(hay, { pattern: 'first', toneType: 'none', type: 'array' }).join('').toLowerCase();
          if (initials.includes(q)) return true;
          const full = pinyin(hay, { toneType: 'none', type: 'array' }).join('').toLowerCase();
          if (full.includes(q)) return true;
        } catch {
          return false;
        }
      }
      return false;
    });
  }, [
    tab,
    mergedAllEntries,
    tracks,
    recentTracks,
    playlistTracks,
    selectedPlaylistId,
    selectedAlbum,
    selectedArtist,
    selectedFolder,
    search,
  ]);

  const displayedEntries = useMemo(() => sortEntries(matchingEntries, listSort), [matchingEntries, listSort]);
  // Playing on from a song follows the order the list is shown in, also while a search hides part of it
  const orderedAllEntries = useMemo(() => sortEntries(mergedAllEntries, listSort), [mergedAllEntries, listSort]);

  const activeTrackListScrollKey = useMemo(() => {
    if (tab === 'playlists') {
      return selectedPlaylistId ? `playlist:${selectedPlaylistId}` : 'playlists_search';
    }
    if (tab === 'albums' && selectedAlbum) return `album:${selectedAlbum}`;
    if (tab === 'artists' && selectedArtist) return `artist:${selectedArtist}`;
    if (tab === 'folders' && selectedFolder) return `folder:${selectedFolder}`;
    return `tab:${tab}`;
  }, [tab, selectedPlaylistId, selectedAlbum, selectedArtist, selectedFolder]);

  // Groupings for Albums / Artists / Folders
  const albums = useMemo(() => {
    const map = new Map<string, { album: string; artist: string; count: number; cover: string | null; trackIds: string[] }>();
    for (const t of tracks) {
      const cur = map.get(t.album) ?? { album: t.album, artist: t.artist, count: 0, cover: t.coverCacheKey, trackIds: [] };
      cur.count += 1;
      if (!cur.cover && t.coverCacheKey) cur.cover = t.coverCacheKey;
      cur.trackIds.push(t.trackId);
      map.set(t.album, cur);
    }
    return Array.from(map.values()).sort((a, b) => a.album.localeCompare(b.album, 'zh-CN'));
  }, [tracks]);

  const [albumCoverUrls, setAlbumCoverUrls] = useState<Record<string, string>>({});
  const [failedAlbumCovers, setFailedAlbumCovers] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (tab !== 'albums') return;
    let cancelled = false;
    const resolveAll = async () => {
      const next: Record<string, string> = {};
      await Promise.all(
        albums.map(async (al) => {
          if (!al.cover) return;
          try {
            const url = await window.meloharbor.toLocalMediaUrl(al.cover);
            if (url) {
              next[al.album] = url.replace(
                /^http:\/\/(?!127\.0\.0\.1(?::|\/)|localhost(?::|\/))/i,
                'https://'
              );
            }
          } catch {
            // Ignore
          }
        })
      );
      if (!cancelled) {
        setAlbumCoverUrls(next);
        setFailedAlbumCovers({});
      }
    };
    void resolveAll();
    return () => {
      cancelled = true;
    };
  }, [tab, albums]);

  const filteredAlbums = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return albums;
    return albums.filter((al) => {
      const hay = `${al.album} ${al.artist}`.toLowerCase();
      if (hay.includes(q)) return true;
      if (/[\u4e00-\u9fff]/.test(hay)) {
        try {
          const initials = pinyin(hay, { pattern: 'first', toneType: 'none', type: 'array' }).join('').toLowerCase();
          if (initials.includes(q)) return true;
          const full = pinyin(hay, { toneType: 'none', type: 'array' }).join('').toLowerCase();
          if (full.includes(q)) return true;
        } catch {
          return false;
        }
      }
      return false;
    });
  }, [albums, search]);

  const albumShelfRows = useMemo(() => {
    const rows: Array<typeof filteredAlbums> = [];
    const perRow = 4;
    for (let i = 0; i < filteredAlbums.length; i += perRow) {
      rows.push(filteredAlbums.slice(i, i + perRow));
    }
    return rows;
  }, [filteredAlbums]);

  const artists = useMemo(() => groupTracksByArtist(tracks), [tracks]);

  const filteredArtists = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return artists;
    return artists.filter((ar) => {
      const hay = ar.artist.toLowerCase();
      if (hay.includes(q)) return true;
      if (/[\u4e00-\u9fff]/.test(hay)) {
        try {
          const initials = pinyin(hay, { pattern: 'first', toneType: 'none', type: 'array' }).join('').toLowerCase();
          if (initials.includes(q)) return true;
          const full = pinyin(hay, { toneType: 'none', type: 'array' }).join('').toLowerCase();
          if (full.includes(q)) return true;
        } catch {
          return false;
        }
      }
      return false;
    });
  }, [artists, search]);

  const folders = useMemo(() => {
    const map = new Map<string, { folder: string; count: number; trackIds: string[] }>();
    for (const t of tracks) {
      if (!t.folderPath) continue;
      const cur = map.get(t.folderPath) ?? { folder: t.folderPath, count: 0, trackIds: [] };
      cur.count += 1;
      cur.trackIds.push(t.trackId);
      map.set(t.folderPath, cur);
    }
    return Array.from(map.values());
  }, [tracks]);

  const missingCount = useMemo(
    () => tracks.filter((t) => t.playability === 'missing_file').length,
    [tracks]
  );

  const handleRelocateMissing = async () => {
    const picked = await window.meloharbor.pickFiles('folder');
    if (picked.length === 0) return;
    const report = await window.meloharbor.libraryRelocateMissing(picked[0]);
    await refreshLibrary();
    pushToast(
      `指纹重定位完成：找回 ${report.matched} 首曲目，剩余缺失 ${report.remainingMissing} 首`,
      report.matched > 0 ? 'success' : 'info'
    );
  };

  const handleCreatePlaylist = async () => {
    const name = newPlaylistName.trim();
    if (!name) return;
    const pl = await window.meloharbor.playlistCreate(name);
    setNewPlaylistName('');
    await refreshLibrary();
    setSelectedPlaylistId(pl.playlistId);
    pushToast(`已创建歌单「${pl.name}」`, 'success');
  };

  const handleSaveTrackEdit = async () => {
    if (!editingTrack) return;
    await window.meloharbor.libraryUpdateTrackMeta(editingTrack.trackId, {
      title: editTitle,
      artist: editArtist,
      album: editAlbum,
      ...(editCoverPath !== undefined ? { coverFilePath: editCoverPath } : {}),
    });
    setEditingTrack(null);
    await refreshLibrary();
    pushToast('曲目标签与封面已保存', 'success');
  };

  const handleSyncAllCovers = async () => {
    if (syncingCovers) return;
    setSyncingCovers(true);
    try {
      const rep = await window.meloharbor.libraryRescanMissingCovers();
      await refreshLibrary();
      const srcNames: Record<string, string> = {
        local: '本地',
        navidrome: 'NAS',
        netease: '网易云',
        kugou: '酷狗',
        qq: 'QQ',
        qishui: '汽水',
      };
      const detail = rep.bySource
        ? Object.entries(rep.bySource)
            .filter(([, n]) => n > 0)
            .map(([k, n]) => `${srcNames[k] || k} ${n}`)
            .join(' · ')
        : '';
      pushToast(
        rep.extracted > 0
          ? `已同步 ${rep.extracted} 首歌曲封面${detail ? `（${detail}）` : ''}`
          : `已检查 ${rep.checked} 首曲目，全平台歌曲封面均已就绪`,
        rep.extracted > 0 ? 'success' : 'info'
      );
    } finally {
      setSyncingCovers(false);
    }
  };

  const handleOnlineSearch = async () => {
    const q = onlineQuery.trim();
    if (!q || onlineSearching) return;
    if (loggedInFourProviders.length === 0) {
      pushToast('请先在上方登录至少一个音乐平台账号（网易云 / 酷狗 / QQ / 汽水）后再进行全网聚合搜歌', 'info');
      return;
    }
    setOnlineSearching(true);
    try {
      const res = await window.meloharbor.providerSearch(q, loggedInFourProviders);
      setOnlineResults(res);
      if (res.length === 0) {
        pushToast(
          `已登录平台（${formatLoggedInFourPlatformsLabel(loggedInFourProviders)}）未返回结果，请检查网络或账号状态`,
          'info'
        );
      }
    } finally {
      setOnlineSearching(false);
    }
  };

  const runInlineFourPlatformSearch = async (keywordRaw: string) => {
    const q = keywordRaw.trim();
    if (!q) return;
    if (loggedInFourProviders.length === 0) {
      pushToast('尚未登录四大音乐平台，请先前往「多平台与 NAS」登录账号', 'info');
      setTab('providers');
      return;
    }
    const seq = ++inlineWebSearchSeqRef.current;
    setInlineWebSearchLoading(true);
    setInlineWebSearchQuery(q);
    try {
      const res = await window.meloharbor.providerSearch(q, loggedInFourProviders);
      if (seq !== inlineWebSearchSeqRef.current) return;
      setInlineWebSearchResults(res);
      setInlineWebSearchDone(true);
      if (res.length === 0) {
        pushToast(
          `已登录平台（${formatLoggedInFourPlatformsLabel(loggedInFourProviders)}）暂未返回「${q}」的结果`,
          'info'
        );
      }
    } catch (err) {
      if (seq !== inlineWebSearchSeqRef.current) return;
      setInlineWebSearchResults([]);
      setInlineWebSearchDone(true);
      pushToast(`全网搜歌失败：${err instanceof Error ? err.message : String(err)}`, 'warn');
    } finally {
      if (seq === inlineWebSearchSeqRef.current) {
        setInlineWebSearchLoading(false);
      }
    }
  };

  const show3dShelf = settings.visual.recordShelf3D;
  const deletedTotalCount = deletedTracks.length + deletedPlaylists.length;
  const selectedPlaylist = useMemo(
    () => playlists.find((p) => p.playlistId === selectedPlaylistId) ?? null,
    [playlists, selectedPlaylistId]
  );

  const filteredDeletedTracks = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return deletedTracks;
    return deletedTracks.filter((t) => {
      const hay = `${t.title} ${t.artist} ${t.album} ${t.audioSpec?.codec || ''} ${t.source}`.toLowerCase();
      if (hay.includes(q)) return true;
      if (/[\u4e00-\u9fff]/.test(hay)) {
        try {
          const initials = pinyin(hay, { pattern: 'first', toneType: 'none', type: 'array' }).join('').toLowerCase();
          if (initials.includes(q)) return true;
          const full = pinyin(hay, { toneType: 'none', type: 'array' }).join('').toLowerCase();
          if (full.includes(q)) return true;
        } catch {
          return false;
        }
      }
      return false;
    });
  }, [deletedTracks, search]);

  const filteredDeletedPlaylists = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return deletedPlaylists;
    return deletedPlaylists.filter((pl) => {
      const hay = `${pl.name} ${pl.description || ''} ${pl.provider}`.toLowerCase();
      if (hay.includes(q)) return true;
      if (/[\u4e00-\u9fff]/.test(hay)) {
        try {
          const initials = pinyin(hay, { pattern: 'first', toneType: 'none', type: 'array' }).join('').toLowerCase();
          if (initials.includes(q)) return true;
          const full = pinyin(hay, { toneType: 'none', type: 'array' }).join('').toLowerCase();
          if (full.includes(q)) return true;
        } catch {
          return false;
        }
      }
      return false;
    });
  }, [deletedPlaylists, search]);

  const navItems: Array<{ id: LibraryTab; label: string; icon: React.ReactNode }> = [
    { id: 'all', label: `全部歌曲 (${mergedAllEntries.length})`, icon: <Music size={14} /> },
    { id: 'lattice', label: '队列海报墙', icon: <LayoutGrid size={14} /> },
    { id: 'albums', label: '专辑墙 / 唱片架', icon: <Disc size={14} /> },
    { id: 'artists', label: '歌手', icon: <User size={14} /> },
    { id: 'folders', label: '文件夹', icon: <FolderOpen size={14} /> },
    { id: 'favorites', label: '我喜欢的', icon: <Heart size={14} /> },
    { id: 'playlists', label: `歌单 (${playlists.length})`, icon: <ListMusic size={14} /> },
    { id: 'recent', label: '最近播放', icon: <Clock size={14} /> },
    { id: 'trash', label: deletedTotalCount > 0 ? `已删除 (${deletedTotalCount})` : '已删除', icon: <Trash2 size={14} /> },
    { id: 'providers', label: '多平台与 NAS', icon: <ShieldCheck size={14} /> },
    ...(hasModSourcePanel
      ? [{ id: 'mod_sources' as LibraryTab, label: '扩展 Mod 音源', icon: <Sparkles size={14} /> }]
      : []),
  ];

  const playOnlineSearchTrack = (t: Track) => {
    const inAllEntry = mergedAllEntries.find(
      (e) => e.primary.trackId === t.trackId || e.variants.some((v) => v.trackId === t.trackId)
    );
    if (inAllEntry) {
      const list = buildLibraryPlayOrder(
        true,
        mergedAllEntries,
        mergedAllEntries,
        inAllEntry.primary.trackId,
        t.trackId
      );
      void playTrackFromList(list, t.trackId, 'manual', false, [t]);
      return;
    }
    void playTrackFromList([t.trackId], t.trackId, 'manual', false, [t], {
      playbackSource: { kind: 'header_quick_search' },
    });
  };

  const renderTrackTable = (entries: MergedTrackEntry[], origin: 'manual' | 'playlist' = 'manual') => {
    const playEntryTrack = (entry: MergedTrackEntry, variantTrackId?: string) => {
      const targetId = variantTrackId || entry.primary.trackId;
      const isModPlaylistView = Boolean(tab === 'playlists' && selectedPlaylistId?.startsWith('modpl:'));
      if (isModPlaylistView && playlistTracks.length > 0) {
        const modPlaylistIds = playlistTracks.map((tr) => tr.trackId);
        const modMeta = (entry.primary.providerMeta ?? {}) as Record<string, unknown>;
        const modId =
          typeof modMeta.modId === 'string' && modMeta.modId
            ? modMeta.modId
            : entry.primary.trackId.split(':')[1] || 'external';
        const list = modPlaylistIds.includes(targetId) ? modPlaylistIds : [targetId, ...modPlaylistIds];
        void playTrackFromList(list, targetId, origin, false, undefined, {
          playbackSource: { kind: 'mod_source', modId },
        });
        return;
      }
      // Rule 1: Searching inside 「全部歌曲」 ALWAYS anchors playback at that song inside the FULL 「全部歌曲」 list!
      // Stay on Library page when clicking tracks (goToStage = false).
      const playListIds = buildLibraryPlayOrder(
        tab === 'all' || (tab === 'playlists' && !selectedPlaylistId),
        orderedAllEntries,
        entries,
        entry.primary.trackId,
        variantTrackId
      );
      void playTrackFromList(playListIds, targetId, origin, false);
    };
    const editTags = (t: Track) => {
      setEditingTrack(t);
      setEditTitle(t.title);
      setEditArtist(t.artist);
      setEditAlbum(t.album);
      setEditCoverPath(undefined);
    };
    const canRemoveFromPlaylist = Boolean(
      tab === 'playlists' && selectedPlaylistId && selectedPlaylist?.kind === 'custom'
    );
    const removeFromPlaylist = async (t: Track) => {
      if (!selectedPlaylistId || !selectedPlaylist) return;
      if (selectedPlaylistId.startsWith('modpl:')) {
        removeExternalModTrack(safeDecodeModPlaylistName(selectedPlaylistId), t.nativeId);
      } else {
        await window.meloharbor.playlistRemoveTrack(selectedPlaylistId, t.trackId);
        const nextTracks = await window.meloharbor.playlistGetTracks(selectedPlaylistId);
        persistedPlaylistTracksCache.set(selectedPlaylistId, nextTracks);
        setPlaylistTracks(nextTracks);
        await refreshLibrary();
      }
      pushToast(`已从歌单「${selectedPlaylist.name}」移出《${t.title}》`, 'info');
    };
    const deleteEntry = (entry: MergedTrackEntry) =>
      void deleteTracks(
        tab === 'all' ? entry.variants.map((v) => v.trackId) : [entry.primary.trackId],
        entry.primary.title
      );
    const rowMenuExtras = (entry: MergedTrackEntry): MenuItem[] => {
      const t = entry.primary;
      const items: MenuItem[] = [
        {
          id: 'add-to-playlist',
          label: '加入歌单',
          icon: <Plus size={14} />,
          separated: true,
          run: () => setAddMenuTrackId(t.trackId),
        },
      ];
      if (t.source === 'local') {
        items.push({ id: 'edit', label: '编辑标签和封面', icon: <Edit3 size={14} />, run: () => editTags(t) });
      }
      if (t.externalUrl && t.source !== 'mod') {
        items.push({
          id: 'open-web',
          label: '在平台官网打开',
          icon: <ExternalLink size={14} />,
          run: () => void window.meloharbor.openExternalUrl(t.externalUrl!),
        });
      }
      if (canRemoveFromPlaylist) {
        items.push({
          id: 'remove-from-playlist',
          label: '从这个歌单移出',
          icon: <X size={14} />,
          separated: true,
          run: () => void removeFromPlaylist(t),
        });
      }
      items.push({
        id: 'delete',
        label: '删除',
        hint: '移入「已删除」',
        icon: <Trash2 size={14} />,
        danger: true,
        separated: !canRemoveFromPlaylist,
        run: () => deleteEntry(entry),
      });
      return items;
    };
    const trimmedSearchNow = search.trim();
    const showInlineWebPanel =
      Boolean(trimmedSearchNow) &&
      (inlineWebSearchLoading ||
        (inlineWebSearchDone && inlineWebSearchQuery === trimmedSearchNow));
    const emptyOrWebSearchNode = (() => {
      const trimmedSearch = trimmedSearchNow;
      if (!trimmedSearch) {
        return (
          <div style={{ padding: 36, textAlign: 'center', color: 'var(--mh-text-muted)', fontSize: 13 }}>
            {tab === 'playlists' && selectedPlaylistId
              ? '该歌单暂无可播放曲目'
              : isCompactViewport
                ? '暂无曲目，可点击上方「导入」扫描手机本地音乐，或在「我的」中登录多平台同步歌单'
                : '暂无曲目，可点击左下角导入本地音频或登录多平台同步歌单'}
          </div>
        );
      }

            const scopeLabel =
              tab === 'all'
                ? '「全部歌曲」'
                : tab === 'playlists' && selectedPlaylist
                  ? `歌单「${selectedPlaylist.name}」`
                  : tab === 'playlists'
                    ? '「全部歌单」'
                    : tab === 'favorites'
                      ? '「我喜欢的」'
                      : tab === 'recent'
                        ? '「最近播放」'
                        : '当前列表';

            const activeModProviders = !modSnapshot.safeMode ? modSnapshot.sourceProviders : [];

            if (inlineWebSearchLoading) {
              return (
                <div
                  data-testid="library-inline-web-search-loading"
                  style={{
                    padding: '44px 24px',
                    textAlign: 'center',
                    color: 'var(--mh-mist)',
                    fontSize: 13,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 12,
                  }}
                >
                  <Loader2 size={22} className="mh-spin" color="var(--mh-accent-soft)" />
                  <div>
                    正在通过已登录平台（{formatLoggedInFourPlatformsLabel(loggedInFourProviders)}）全网搜「{trimmedSearch}」…
                  </div>
                </div>
              );
            }

            if (inlineWebSearchDone && inlineWebSearchQuery === trimmedSearch) {
              return (
                <div
                  data-testid="library-inline-web-search-results"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                    padding: '8px 4px 16px',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      flexWrap: 'wrap',
                      padding: '8px 12px',
                      borderRadius: 12,
                      background: 'rgba(var(--mh-accent-rgb), 0.1)',
                      border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12.5 }}>
                      <Globe size={14} color="var(--mh-accent-soft)" />
                      <span style={{ fontWeight: 600, color: '#fffdf8' }}>
                        全网搜「{trimmedSearch}」
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        {loggedInFourProviders.map((pid) => (
                          <PlatformLogoBadge key={pid} source={pid} size={14} />
                        ))}
                      </span>
                      <span style={{ color: 'var(--mh-mist)', fontSize: 11.5 }}>
                        共 {inlineWebSearchResults.length} 首
                        {entries.length > 0 ? `（${scopeLabel}已有 ${entries.length} 首）` : `（${scopeLabel}内未命中）`}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      {entries.length > 0 && (
                        <button
                          type="button"
                          className="mh-btn"
                          style={{ fontSize: 11.5, padding: '4px 10px' }}
                          onClick={() => {
                            setInlineWebSearchDone(false);
                            setInlineWebSearchQuery('');
                            setInlineWebSearchResults([]);
                          }}
                        >
                          <ArrowLeft size={12} /> 返回曲库 ({entries.length})
                        </button>
                      )}
                      <button
                        type="button"
                        className="mh-btn"
                        style={{ fontSize: 11.5, padding: '4px 10px' }}
                        onClick={() => void runInlineFourPlatformSearch(trimmedSearch)}
                      >
                        <RefreshCw size={12} /> 重新全网搜
                      </button>
                      {activeModProviders.map((sp) => (
                        <button
                          key={sp.modId}
                          type="button"
                          className="mh-btn mh-btn-ghost"
                          style={{ fontSize: 11.5, padding: '4px 10px' }}
                          onClick={() => {
                            setModSearchPrefill(trimmedSearch, sp.modId);
                            setTab('mod_sources');
                          }}
                        >
                          <Sparkles size={12} /> 用「{sp.modName}」搜
                        </button>
                      ))}
                    </div>
                  </div>

                  {inlineWebSearchResults.length === 0 ? (
                    <div
                      style={{
                        padding: '28px 18px',
                        textAlign: 'center',
                        color: 'var(--mh-text-muted)',
                        fontSize: 13,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: 10,
                      }}
                    >
                      <div>
                        已登录平台（{formatLoggedInFourPlatformsLabel(loggedInFourProviders)}）暂未搜到「{trimmedSearch}」
                      </div>
                      {activeModProviders.length > 0 && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                          {activeModProviders.map((sp) => (
                            <button
                              key={sp.modId}
                              type="button"
                              data-testid="library-search-mod-fallback-btn"
                              className="mh-btn mh-btn-gold"
                              style={{ fontSize: 12, padding: '6px 14px' }}
                              onClick={() => {
                                setModSearchPrefill(trimmedSearch, sp.modId);
                                setTab('mod_sources');
                              }}
                            >
                              <Sparkles size={13} /> 去「{sp.modName}」搜索「{trimmedSearch}」
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                      {inlineWebSearchResults.map((t, idx) => {
                        const libMatch = tracks.find((lt) => lt.trackId === t.trackId);
                        const isFav = Boolean(libMatch?.isFavorite);
                        const isCurrent = currentTrack?.trackId === t.trackId;
                        const qid = playNextQueueIds[t.trackId];
                        const isNext = Boolean(
                          qid && qid !== currentQueueItemId && queueItems.some((q) => q.queueItemId === qid)
                        );
                        const isRestricted =
                          t.playability === 'trial_only' ||
                          t.playability === 'vip_required' ||
                          t.playability === 'unavailable';
                        return (
                          <div
                            key={`${t.trackId}-${idx}`}
                            data-testid={`library-inline-web-row-${idx}`}
                            className="mh-track-row-glow"
                            onClick={() => {
                              if (isCompactViewport) {
                                playOnlineSearchTrack(t);
                              }
                            }}
                            onDoubleClick={() => playOnlineSearchTrack(t)}
                            style={{
                              display: 'grid',
                              gridTemplateColumns: isCompactViewport
                                ? '30px 1fr auto'
                                : '34px 2.2fr 1.1fr 1.1fr 78px 54px 136px',
                              alignItems: 'center',
                              gap: 8,
                              padding: '7px 12px',
                              borderRadius: 10,
                              background: isCurrent
                                ? 'rgba(var(--mh-accent-rgb), 0.16)'
                                : 'rgba(255, 255, 255, 0.035)',
                              border: '1px solid rgba(255, 255, 255, 0.06)',
                              fontSize: 13,
                              cursor: isCompactViewport ? 'pointer' : 'default',
                            }}
                          >
                            <button
                              type="button"
                              className="mh-btn mh-btn-ghost"
                              style={{ padding: 4 }}
                              title="播放"
                              onClick={(e) => {
                                e.stopPropagation();
                                playOnlineSearchTrack(t);
                              }}
                            >
                              <Play size={13} />
                            </button>
                            <div style={{ display: 'flex', flexDirection: isCompactViewport ? 'column' : 'row', alignItems: isCompactViewport ? 'flex-start' : 'center', gap: isCompactViewport ? 2 : 6, minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, maxWidth: '100%' }}>
                                <span
                                  style={{
                                    color: '#ffffff',
                                    fontWeight: isCurrent ? 600 : 400,
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {t.title}
                                </span>
                                <PlatformLogoBadge source={t.source} badgeLabel={getTrackModBadgeLabel(t)} size={15} />
                                {t.localLosslessMatchId && (
                                  <span
                                    style={{
                                      fontSize: 10,
                                      padding: '1px 6px',
                                      borderRadius: 99,
                                      background: 'rgba(var(--mh-accent-rgb), 0.2)',
                                      color: 'var(--mh-accent-soft)',
                                      flexShrink: 0,
                                    }}
                                  >
                                    本地无损
                                  </span>
                                )}
                                {isRestricted && (
                                  <span
                                    style={{
                                      fontSize: 10,
                                      padding: '1px 6px',
                                      borderRadius: 99,
                                      background: 'rgba(241, 165, 118, 0.18)',
                                      color: '#f5be95',
                                      flexShrink: 0,
                                    }}
                                  >
                                    {t.playability === 'unavailable' ? '无版权' : '需会员'}
                                  </span>
                                )}
                              </div>
                              {isCompactViewport && (
                                <span style={{ color: 'var(--mh-mist)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
                                  {t.artist}{t.album ? ` · ${t.album}` : ''}
                                </span>
                              )}
                            </div>
                            {!isCompactViewport && (
                              <>
                                <span style={{ color: 'var(--mh-mist)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12.5 }}>
                                  {t.artist}
                                </span>
                                <span style={{ color: 'var(--mh-text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12 }}>
                                  {t.album}
                                </span>
                                <span style={{ color: 'var(--mh-mist)', fontSize: 11.5 }}>
                                  {t.audioSpec?.codec || 'ONLINE'}
                                </span>
                                <span style={{ color: 'var(--mh-text-muted)', fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
                                  {formatDur(t.durationMs)}
                                </span>
                              </>
                            )}
                            <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4 }}>
                              <button
                                type="button"
                                className={`mh-btn ${isNext ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                                style={{ padding: 5 }}
                                title={isNext ? '已设为下一首播放（点击取消）' : '下一首播放'}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void enqueuePlayNext(t.trackId, t.title);
                                }}
                              >
                                {isNext ? <Check size={13} color="var(--mh-accent)" /> : <ListPlus size={13} />}
                              </button>
                              <button
                                type="button"
                                className="mh-btn mh-btn-ghost"
                                style={{ padding: 5 }}
                                title={isFav ? '取消收藏' : '收藏并加入全部歌曲'}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void toggleFavorite(t.trackId, t);
                                }}
                              >
                                <FavoriteHeart trackId={t.trackId} active={isFav} size={13} activeColor="var(--mh-accent)" />
                              </button>
                              <button
                                type="button"
                                className="mh-btn mh-btn-ghost"
                                style={{ padding: 5 }}
                                title="加入自建歌单"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setAddMenuTrackId(t.trackId);
                                }}
                              >
                                <Plus size={13} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            }

            return (
              <div
                style={{
                  padding: '38px 24px',
                  textAlign: 'center',
                  color: 'var(--mh-text-muted)',
                  fontSize: 13,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <div style={{ color: '#f7f4ee', fontSize: 13.5 }}>
                  {scopeLabel}中未找到与「{trimmedSearch}」匹配的歌曲
                </div>

                {loggedInFourProviders.length > 0 ? (
                  <>
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        flexWrap: 'wrap',
                        justifyContent: 'center',
                        fontSize: 12,
                        color: 'var(--mh-mist)',
                      }}
                    >
                      <span>可切换全网搜（已登录平台：</span>
                      {loggedInFourProviders.map((pid) => (
                        <PlatformLogoBadge key={pid} source={pid} size={14} />
                      ))}
                      <span>{formatLoggedInFourPlatformsLabel(loggedInFourProviders)}）</span>
                    </div>
                    <button
                      type="button"
                      data-testid="library-search-web-fallback-btn"
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 12.5, padding: '7px 16px' }}
                      onClick={() => void runInlineFourPlatformSearch(trimmedSearch)}
                    >
                      <Globe size={14} /> 全网搜「{trimmedSearch}」
                    </button>
                  </>
                ) : (
                  <>
                    <div style={{ fontSize: 12, color: 'var(--mh-mist)' }}>
                      尚未登录四大音乐平台（网易云 / 酷狗 / QQ 音乐 / 汽水），登录后即可一键全网搜歌
                    </div>
                    <button
                      type="button"
                      data-testid="library-search-login-providers-btn"
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 12.5, padding: '7px 16px' }}
                      onClick={() => setTab('providers')}
                    >
                      <LogIn size={13} /> 前往「多平台与 NAS」登录四大平台
                    </button>
                  </>
                )}

                {activeModProviders.length > 0 && (
                  <div
                    style={{
                      marginTop: 4,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      flexWrap: 'wrap',
                      justifyContent: 'center',
                      fontSize: 11.5,
                      color: 'var(--mh-mist)',
                    }}
                  >
                    <span>其他搜索途径：</span>
                    {activeModProviders.map((sp, i) => (
                      <button
                        key={sp.modId}
                        type="button"
                        data-testid={i === 0 ? 'library-search-mod-fallback-btn' : `library-search-mod-fallback-btn-${sp.modId}`}
                        className="mh-btn mh-btn-ghost"
                        style={{ fontSize: 11.5, padding: '4px 10px' }}
                        onClick={() => {
                          setModSearchPrefill(trimmedSearch, sp.modId);
                          setTab('mod_sources');
                        }}
                      >
                        <Sparkles size={12} /> {sp.modName}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })();

    if (showInlineWebPanel) {
      return (
        <div
          data-testid="virtual-track-list"
          style={{ flex: 1, minHeight: 0, overflowY: 'auto', position: 'relative', marginTop: 8 }}
        >
          {emptyOrWebSearchNode}
        </div>
      );
    }

    return (
      <LibraryVirtualTrackViewport
        key={activeTrackListScrollKey}
        scrollKey={activeTrackListScrollKey}
        entries={entries}
        disableScrollRestore={Boolean(trimmedSearchNow)}
        loading={tab === 'playlists' && Boolean(selectedPlaylistId) && playlistLoading}
        emptyContent={emptyOrWebSearchNode}
        sort={listSort}
        onSort={isCompactViewport ? null : changeSort}
        playingIndex={entries.findIndex((e) => e.variants.some((v) => v.trackId === currentTrack?.trackId))}
        onPlayRow={(entry) => playEntryTrack(entry)}
        renderRow={(entry, rowIndex, startY, picked) => {
          const t = entry.primary;
          const isCurrent = entry.variants.some((v) => v.trackId === currentTrack?.trackId);
          const isMissing = t.playability === 'missing_file';
          const isRestricted =
            t.playability === 'trial_only' ||
            t.playability === 'vip_required' ||
            t.playability === 'unavailable';

          return (
            <div
              key={entry.key}
              data-testid={`track-row-${rowIndex}`}
              data-row={rowIndex}
              className={`mh-track-row-glow mh-lib-row${isCurrent ? ' is-current' : ''}${picked ? ' is-picked' : ''}`}
              onClick={() => {
                getModRuntime().broadcastEvent('track:selected', {
                  trackId: t.trackId,
                  title: t.title,
                  artist: t.artist,
                  album: t.album,
                  source: t.source,
                  durationMs: t.durationMs,
                });
                if (isCompactViewport) {
                  playEntryTrack(entry);
                }
              }}
              onContextMenu={(e) => {
                // Phones have the sheet behind the ⋯ button
                if (!isCompactViewport) {
                  openTrackMenu(e, t, { onPlay: () => playEntryTrack(entry), extra: rowMenuExtras(entry) });
                }
                getModRuntime().broadcastEvent('track:selected', {
                  trackId: t.trackId,
                  title: t.title,
                  artist: t.artist,
                  album: t.album,
                  source: t.source,
                  durationMs: t.durationMs,
                });
              }}
              onDoubleClick={() => playEntryTrack(entry)}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: 48,
                transform: `translateY(${startY}px)`,
                ['--i' as string]: rowIndex % 24,
                    display: 'grid',
                    gridTemplateColumns: 'var(--mh-lib-cols)',
                    alignItems: 'center',
                    gap: 10,
                    padding: '0 12px 0 7px',
                    borderRadius: 10,
                    opacity: isMissing ? 0.5 : 1,
                    fontSize: 13,
                    cursor: isCompactViewport ? 'pointer' : 'default',
                  }}
                >
                  <button
                    type="button"
                    className="mh-row-play"
                    onClick={(e) => {
                      e.stopPropagation();
                      playEntryTrack(entry);
                    }}
                    title="播放"
                    aria-label={`播放 ${t.title}`}
                  >
                    <TrackCover track={t} size={36}>
                      <span className="mh-row-play-mark">
                        {isCurrent ? (
                          <span className={`mh-mini-eq${playing ? '' : ' is-paused'}`}>
                            <i />
                            <i />
                            <i />
                          </span>
                        ) : (
                          <Play size={14} fill="currentColor" />
                        )}
                      </span>
                    </TrackCover>
                  </button>

                  {/* Song Title + Inline Platform Source LOGO Badges right after song name! */}
                  <div
                    className="mh-track-col-title"
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'center',
                      minWidth: 0,
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        minWidth: 0,
                        overflow: 'hidden',
                      }}
                    >
                      <span
                        style={{
                          color: isCurrent ? 'var(--mh-accent-soft)' : '#f7f4ee',
                          fontWeight: isCurrent ? 600 : 400,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {t.title}
                      </span>

                      <span
                        data-testid={`track-source-logos-${rowIndex}`}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}
                      >
                        {entry.sources.map((src) => {
                          const variant = entry.variants.find((v) => v.source === src) ?? t;
                          const modBadge = getTrackModBadgeLabel(variant);
                          const srcLabel = modBadge ? `Mod 音源：${modBadge}` : `来源：${PLATFORM_DISPLAY_NAME[src]}`;
                          return (
                            <PlatformLogoBadge
                              key={src}
                              source={src}
                              badgeLabel={modBadge}
                              size={15}
                              title={`${srcLabel}${entry.variants.length > 1 ? '（点击使用此源播放）' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                playEntryTrack(entry, variant.trackId);
                              }}
                            />
                          );
                        })}
                      </span>

                      {t.localLosslessMatchId && !entry.sources.includes('local') && (
                        <span
                          style={{
                            fontSize: 10,
                            padding: '1px 6px',
                            borderRadius: 99,
                            background: 'rgba(255, 255, 255, 0.14)',
                            color: '#f5f5f7',
                            flexShrink: 0,
                          }}
                        >
                          本地无损优先
                        </span>
                      )}
                      {isMissing && (
                        <span style={{ fontSize: 10, color: '#f3a48e', flexShrink: 0 }}>文件已移动</span>
                      )}
                      {isRestricted && (
                        <span
                          style={{
                            fontSize: 10,
                            padding: '1px 6px',
                            borderRadius: 99,
                            background: 'rgba(241, 165, 118, 0.22)',
                            color: '#f5be95',
                            flexShrink: 0,
                          }}
                        >
                          {t.playability === 'trial_only'
                            ? '仅试听'
                            : t.playability === 'vip_required'
                              ? '需会员'
                              : '无版权'}
                        </span>
                      )}
                    </div>
                    <span
                      className="mh-track-mobile-artist"
                      style={{
                        display: 'none',
                        fontSize: 11,
                        color: 'var(--mh-text-muted)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        marginTop: 1,
                      }}
                    >
                      {t.artist} · {formatDur(t.durationMs)}
                    </span>
                  </div>

                  <div className="mh-track-col-artist" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--mh-text-muted)' }}>
                    {t.artist}
                  </div>
                  <div className="mh-track-col-album" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--mh-text-muted)' }}>
                    {t.album}
                  </div>

                  <div className="mh-track-col-spec" style={{ fontSize: 11, color: t.audioSpec?.lossless ? 'var(--mh-accent)' : 'var(--mh-mist)' }}>
                    {t.audioSpec?.codec || 'AUDIO'}
                    {t.audioSpec?.bitDepth ? ` ${t.audioSpec?.bitDepth}b` : ''}
                  </div>

                  <div className="mh-track-col-dur" style={{ fontSize: 12, color: 'var(--mh-text-muted)', textAlign: 'right' }}>
                    {formatDur(t.durationMs)}
                  </div>

                  <div
                    className="mh-track-col-actions"
                    onClick={(e) => e.stopPropagation()}
                    style={{ display: 'flex', justifyContent: isCompactViewport ? 'flex-end' : 'flex-start', paddingLeft: isCompactViewport ? 0 : 14, gap: 4 }}
                  >
                    {(() => {
                      const qid = playNextQueueIds[t.trackId];
                      const isNext = Boolean(
                        qid && qid !== currentQueueItemId && queueItems.some((q) => q.queueItemId === qid)
                      );
                      return (
                        <button
                          data-testid={`btn-play-next-${rowIndex}`}
                          data-play-next-active={isNext ? 'true' : 'false'}
                          className={`mh-btn ${isNext ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                          style={{ padding: 4 }}
                          onClick={() => void enqueuePlayNext(t.trackId, t.title)}
                          title={isNext ? '已设为下一首播放（点击取消）' : '下一首播放'}
                        >
                          {isNext ? (
                            <Check size={13} color="var(--mh-accent)" />
                          ) : (
                            <ListPlus size={13} color="var(--mh-accent-soft)" />
                          )}
                        </button>
                      );
                    })()}
                    <button
                      className="mh-btn mh-btn-ghost"
                      style={{ padding: 4 }}
                      onClick={async () => {
                        if (tab === 'all' && entry.variants.length > 1 && t.isFavorite) {
                          const favVariants = entry.variants.filter((v) => v.isFavorite);
                          for (const v of favVariants) {
                            await toggleFavorite(v.trackId, v);
                          }
                          return;
                        }
                        await toggleFavorite(t.trackId, t);
                      }}
                      title="收藏/取消收藏"
                    >
                      <FavoriteHeart trackId={t.trackId} active={Boolean(t.isFavorite)} size={13} activeColor="var(--mh-accent)" idleColor="rgba(235,228,214,0.6)" />
                    </button>
                    {isCompactViewport ? (
                      <button
                        data-testid={`btn-track-more-${rowIndex}`}
                        className="mh-btn mh-btn-ghost"
                        style={{ padding: 6 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setMobileTrackSheet({
                            track: t,
                            variants: entry.variants,
                            canRemoveFromPlaylist,
                          });
                        }}
                        title="更多操作"
                        aria-label="更多操作"
                      >
                        <MoreHorizontal size={15} color="rgba(235,228,214,0.8)" />
                      </button>
                    ) : (
                      <>
                        {t.source !== 'mod' && (
                          <button
                            className="mh-btn mh-btn-ghost"
                            style={{ padding: 4 }}
                            onClick={() => openSongNotesModal(t)}
                            title="私密歌曲笔记"
                          >
                            <BookOpen size={13} color="var(--mh-accent-soft)" />
                          </button>
                        )}
                        <button
                          className="mh-btn mh-btn-ghost"
                          style={{ padding: 4 }}
                          onClick={() => setAddMenuTrackId(addMenuTrackId === t.trackId ? null : t.trackId)}
                          title="加入歌单"
                        >
                          <Plus size={13} />
                        </button>
                        {t.source === 'local' && (
                          <button
                            className="mh-btn mh-btn-ghost"
                            style={{ padding: 4 }}
                            onClick={() => editTags(t)}
                            title="编辑标签与封面"
                          >
                            <Edit3 size={13} />
                          </button>
                        )}
                        {t.externalUrl && t.source !== 'mod' && (
                          <button
                            className="mh-btn mh-btn-ghost"
                            style={{ padding: 4 }}
                            onClick={() => void window.meloharbor.openExternalUrl(t.externalUrl!)}
                            title="在平台官网打开"
                          >
                            <ExternalLink size={13} />
                          </button>
                        )}
                        {canRemoveFromPlaylist && (
                          <button
                            data-testid={`btn-remove-from-playlist-${rowIndex}`}
                            className="mh-btn mh-btn-ghost"
                            style={{ padding: 4 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              void removeFromPlaylist(t);
                            }}
                            title="从当前歌单移出（保留在全部歌曲中）"
                          >
                            <X size={13} color="rgba(235,228,214,0.72)" />
                          </button>
                        )}
                        <button
                          data-testid={`btn-delete-track-${rowIndex}`}
                          className="mh-btn mh-btn-ghost"
                          style={{ padding: 4 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteEntry(entry);
                          }}
                          title={
                            tab === 'all' && entry.variants.length > 1
                              ? `删除歌曲（含 ${entry.variants.length} 个来源，移入「已删除」）`
                              : '删除歌曲（移入「已删除」）'
                          }
                        >
                          <Trash2 size={13} color="rgba(243, 164, 142, 0.85)" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
        }}
      />
    );
  };

  return (
    <div
      data-testid="library-page"
      style={{
        width: '100%',
        height: '100%',
        maxWidth: 'min(1760px, 95vw)',
        margin: '0 auto',
        padding: '10px clamp(10px, 2vw, 34px) 14px',
      }}
    >
      <MeloGlass dense style={{ height: '100%', padding: 18 }}>
        <div className="mh-library-shell" style={{ display: 'grid', gridTemplateColumns: '204px 1fr', gap: 18, height: '100%' }}>
          {/* Left Library Sidebar */}
          <div className="mh-library-sidebar" style={{ display: 'flex', flexDirection: 'column', gap: 6, minHeight: 0, overflowY: 'auto', borderRight: '1px solid rgba(255,255,255,0.1)', paddingRight: 12 }}>
            <div className="mh-library-title" style={{ fontSize: 18, fontWeight: 600, color: '#ffffff', marginBottom: 6 }}>音乐大脑</div>
            <div className="mh-library-nav-list" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {navItems.map((item) => (
                <button
                  key={item.id}
                  data-testid={`lib-tab-${item.id}`}
                  className={`mh-btn ${tab === item.id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                  style={{ justifyContent: 'flex-start', padding: '8px 12px', fontSize: 13 }}
                  aria-current={tab === item.id ? 'page' : undefined}
                  onClick={() => {
                    if (tab === item.id) {
                      setSelectedAlbum(null);
                      setSelectedArtist(null);
                      setSelectedFolder(null);
                    }
                    setTab(item.id);
                  }}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </div>

            <div className="mh-library-actions" style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <button
                data-testid="library-batch-enrich-btn"
                className="mh-btn"
                onClick={() => setBatchEnrichModalOpen(true)}
              >
                <Wand2 size={14} /> 智能批量洗库
              </button>
              <button
                data-testid="library-sync-all-covers-btn"
                className="mh-btn"
                disabled={syncingCovers}
                title="一键同步网易云 / 酷狗 / QQ / 汽水 / 本地 / NAS 全平台歌曲封面"
                onClick={() => void handleSyncAllCovers()}
              >
                <RefreshCw size={14} /> {syncingCovers ? '同步封面中…' : '一键同步全平台封面'}
              </button>
              <button className="mh-btn" onClick={() => void importAudioFiles()}>
                <Plus size={14} /> 导入本地歌曲
              </button>
              <button className="mh-btn" onClick={() => void importAudioFolder()}>
                <FolderOpen size={14} /> 导入文件夹
              </button>
              {missingCount > 0 && (
                <button
                  className="mh-btn"
                  style={{ borderColor: 'rgba(241, 165, 118, 0.5)', color: '#f5be95' }}
                  onClick={() => void handleRelocateMissing()}
                >
                  <FolderSearch size={14} /> 定位缺失 ({missingCount})
                </button>
              )}
              <ModSlotHost slot="track.context_menu" style={{ marginTop: 8 }} />
            </div>
          </div>

          {/* Right Workspace */}
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
            {/* Top Search & Action Bar */}
            {tab !== 'providers' && tab !== 'lattice' && tab !== 'mod_sources' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                <div style={{ position: 'relative', flex: 1 }}>
                  <Search size={14} style={{ position: 'absolute', left: 12, top: 11, opacity: 0.6 }} />
                  <input
                    data-testid="library-search-input"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={
                      tab === 'trash'
                        ? '搜索已删除的歌曲或歌单（支持拼音首字母）…'
                        : tab === 'all'
                          ? '在「全部歌曲」内搜索歌名 / 歌手 / 专辑 / 拼音首字母…'
                          : tab === 'playlists' && selectedPlaylist
                            ? `在歌单「${selectedPlaylist.name}」内搜索歌曲…`
                            : tab === 'playlists'
                              ? '在全部歌曲歌单内搜索歌名 / 歌手 / 专辑…'
                              : tab === 'favorites'
                                ? '在「我喜欢的」内搜索歌曲…'
                                : '瞬时搜索歌名 / 歌手 / 专辑 / 拼音首字母（如 sjhs）…'
                    }
                    style={{
                      width: '100%',
                      padding: search ? '8px 34px 8px 34px' : '8px 12px 8px 34px',
                      borderRadius: 12,
                      border: '1px solid rgba(255, 255, 255, 0.16)',
                      background: 'rgba(255, 255, 255, 0.06)',
                      color: '#fff',
                      fontSize: 13,
                      outline: 'none',
                    }}
                  />
                  {search && (
                    <button
                      type="button"
                      aria-label="清空搜索"
                      onClick={() => setSearch('')}
                      style={{
                        position: 'absolute',
                        right: 9,
                        top: 8,
                        border: 'none',
                        background: 'transparent',
                        color: 'var(--mh-mist)',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: 3,
                      }}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
                {tab === 'albums' && !selectedAlbum && (
                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      padding: 3,
                      borderRadius: 12,
                      border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                      background: 'rgba(10, 8, 6, 0.24)',
                      gap: 3,
                    }}
                  >
                    <button
                      data-testid="album-mode-3d"
                      className={`mh-btn mh-btn-ghost ${show3dShelf ? 'mh-btn-active' : ''}`}
                      style={{ padding: '5px 11px', fontSize: 12, borderRadius: 9 }}
                      onClick={() => void updateVisualSettings({ recordShelf3D: true })}
                    >
                      <Layers size={13} /> 立体唱片架
                    </button>
                    <button
                      data-testid="album-mode-grid"
                      className={`mh-btn mh-btn-ghost ${!show3dShelf ? 'mh-btn-active' : ''}`}
                      style={{ padding: '5px 11px', fontSize: 12, borderRadius: 9 }}
                      onClick={() => void updateVisualSettings({ recordShelf3D: false })}
                    >
                      <Grid size={13} /> 平面网格
                    </button>
                  </div>
                )}
                {(selectedAlbum || selectedArtist || selectedFolder) && (
                  <button
                    className="mh-btn"
                    onClick={() => {
                      setSelectedAlbum(null);
                      setSelectedArtist(null);
                      setSelectedFolder(null);
                    }}
                  >
                    返回总览
                  </button>
                )}
                {scanProgress && (
                  <span style={{ fontSize: 12, color: '#ffffff' }}>
                    扫描中 {scanProgress.scanned}/{scanProgress.total}
                  </span>
                )}
              </div>
            )}

            {/* Tab Views */}
            {(tab === 'all' || tab === 'favorites' || tab === 'recent') && renderTrackTable(displayedEntries)}
            {tab === 'lattice' && (
              <LatticePosterWall visible={tab === 'lattice'} allTracks={tracks} playlists={playlists} />
            )}

            {tab === 'albums' && !selectedAlbum && (
              show3dShelf ? (
                /* 3D PERSPECTIVE RECORD SHELF: Angled vinyl jackets + peeking grooved discs + physical shelf ledges! */
                <div
                  ref={albumWallScroll.ref}
                  onScroll={albumWallScroll.onScroll}
                  data-testid="album-wall-container"
                  data-view-mode="3d-shelf"
                  className="mh-record-shelf"
                  style={{
                    flex: 1,
                    overflowY: 'auto',
                    padding: '18px 14px 28px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 34,
                  }}
                >
                  {albumShelfRows.map((row, rowIdx) => (
                    <div key={rowIdx} className="mh-shelf-tier">
                      <div className="mh-shelf-row">
                        {row.map((al) => {
                          const coverSrc = albumCoverUrls[al.album];
                          const showImg = Boolean(coverSrc && !failedAlbumCovers[al.album]);
                          return (
                            <button
                              key={al.album}
                              className="mh-shelf-item"
                              onClick={() => setSelectedAlbum(al.album)}
                              title={`${al.album} · ${al.artist} (${al.count} 首)`}
                            >
                              <div className="mh-shelf-3d-stage">
                                {/* Peeking Grooved Black-Gold Vinyl Disc behind jacket */}
                                <div className="mh-shelf-vinyl" aria-hidden="true">
                                  <div className="mh-shelf-vinyl-label">
                                    {showImg ? (
                                      <img
                                        src={coverSrc}
                                        alt=""
                                        referrerPolicy="no-referrer"
                                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                      />
                                    ) : (
                                      <Disc size={18} color="var(--mh-accent)" />
                                    )}
                                  </div>
                                </div>
                                {/* 3D Angled Vinyl Jacket + Left Spine */}
                                <div className="mh-shelf-jacket">
                                  <div className="mh-shelf-spine" aria-hidden="true" />
                                  {showImg ? (
                                    <img
                                      src={coverSrc}
                                      alt={al.album}
                                      referrerPolicy="no-referrer"
                                      onError={() =>
                                        setFailedAlbumCovers((prev) => ({ ...prev, [al.album]: true }))
                                      }
                                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                                    />
                                  ) : (
                                    <div
                                      style={{
                                        width: '100%',
                                        height: '100%',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: 6,
                                        background:
                                          'radial-gradient(circle at 35% 30%, rgba(var(--mh-accent-rgb), 0.22), rgba(10, 8, 6, 0.94))',
                                      }}
                                    >
                                      <Disc size={44} color="rgba(var(--mh-accent-rgb), 0.62)" />
                                      <span style={{ fontSize: 11, color: 'var(--mh-accent-soft)', opacity: 0.85, maxWidth: '82%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {al.album}
                                      </span>
                                    </div>
                                  )}
                                  <div className="mh-shelf-sheen" aria-hidden="true" />
                                </div>
                              </div>
                              <div className="mh-shelf-meta">
                                <div style={{ fontSize: 13, fontWeight: 600, color: '#fffdf8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {al.album}
                                </div>
                                <div style={{ fontSize: 11, color: 'var(--mh-text-muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {al.artist} · {al.count} 首
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                      {/* Physical 3D Obsidian-Gold Display Shelf Ledge */}
                      <div className="mh-shelf-ledge" aria-hidden="true" />
                    </div>
                  ))}
                </div>
              ) : (
                /* CLEAN FLAT SQUARE ALBUM GRID: Minimalist 5-column wall, zero 3D tilt or shelf ledges */
                <div
                  ref={albumWallScroll.ref}
                  onScroll={albumWallScroll.onScroll}
                  data-testid="album-wall-container"
                  data-view-mode="flat-grid"
                  style={{
                    flex: 1,
                    overflowY: 'auto',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(156px, 1fr))',
                    gap: 14,
                    padding: '10px 4px',
                    alignContent: 'start',
                  }}
                >
                  {filteredAlbums.map((al) => {
                    const coverSrc = albumCoverUrls[al.album];
                    const showImg = Boolean(coverSrc && !failedAlbumCovers[al.album]);
                    return (
                      <button
                        key={al.album}
                        className="mh-flat-album-card"
                        onClick={() => setSelectedAlbum(al.album)}
                      >
                        <div
                          style={{
                            width: '100%',
                            aspectRatio: '1',
                            borderRadius: 12,
                            marginBottom: 9,
                            background:
                              'radial-gradient(circle at 35% 30%, rgba(var(--mh-accent-rgb), 0.18), rgba(10, 8, 6, 0.92))',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            overflow: 'hidden',
                            border: '1px solid rgba(var(--mh-accent-rgb), 0.16)',
                          }}
                        >
                          {showImg ? (
                            <img
                              src={coverSrc}
                              alt={al.album}
                              referrerPolicy="no-referrer"
                              onError={() =>
                                setFailedAlbumCovers((prev) => ({ ...prev, [al.album]: true }))
                              }
                              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                            />
                          ) : (
                            <Disc size={40} color="rgba(var(--mh-accent-rgb), 0.56)" />
                          )}
                        </div>
                        <div style={{ fontSize: 13, fontWeight: 600, color: '#fffdf8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {al.album}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--mh-text-muted)', marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {al.artist} · {al.count} 首
                        </div>
                      </button>
                    );
                  })}
                </div>
              )
            )}
            {tab === 'albums' && selectedAlbum && renderTrackTable(displayedEntries)}

            {tab === 'artists' && !selectedArtist && (
              <div
                ref={artistsGridScroll.ref}
                onScroll={artistsGridScroll.onScroll}
                style={{ flex: 1, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12, alignContent: 'start', paddingTop: 6 }}
              >
                {filteredArtists.map((ar) => (
                  <button
                    key={ar.key}
                    className="mh-btn"
                    style={{ justifyContent: 'space-between', padding: '14px 16px' }}
                    onClick={() => setSelectedArtist(ar.key)}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ar.artist}</span>
                    <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>{ar.count} 首</span>
                  </button>
                ))}
              </div>
            )}
            {tab === 'artists' && selectedArtist && renderTrackTable(displayedEntries)}

            {tab === 'folders' && !selectedFolder && (
              <div
                ref={foldersListScroll.ref}
                onScroll={foldersListScroll.onScroll}
                style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 6 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4, gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12, color: 'var(--mh-mist)' }}>
                    {capabilities.isAndroid ? '本机已扫描音频目录（MediaStore / SAF）' : '已索引文件夹（支持增量监控与指纹重定位）'}
                  </span>
                  <button
                    className="mh-btn"
                    style={{ fontSize: 12 }}
                    onClick={async () => {
                      if (capabilities.isAndroid) {
                        await importAudioFolder();
                        return;
                      }
                      const picked = await window.meloharbor.pickFiles('folder');
                      if (picked[0]) {
                        await window.meloharbor.libraryAddWatchedFolder(picked[0]);
                        await refreshLibrary();
                        pushToast(`已添加监控目录：${picked[0]}`, 'success');
                      }
                    }}
                  >
                    <Plus size={13} /> {capabilities.isAndroid ? '扫描本机音频库' : '添加监控文件夹'}
                  </button>
                </div>
                {folders.map((f) => (
                  <button
                    key={f.folder}
                    className="mh-btn"
                    style={{ justifyContent: 'space-between', padding: '10px 14px' }}
                    onClick={() => setSelectedFolder(f.folder)}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <FolderOpen size={15} color="#e5e5ea" />
                      {f.folder}
                    </span>
                    <span style={{ fontSize: 12, color: 'var(--mh-mist)' }}>{f.count} 首</span>
                  </button>
                ))}
              </div>
            )}
            {tab === 'folders' && selectedFolder && renderTrackTable(displayedEntries)}

            {/* Custom & Synced Playlists Tab — Master-Detail on mobile phones, Dual-Pane on desktop/tablet */}
            {tab === 'playlists' && (() => {
              const activePlaylist = selectedPlaylistId
                ? playlists.find((p) => p.playlistId === selectedPlaylistId) ?? null
                : null;

              const playlistListPane = (
                <div
                  ref={playlistSidebarScroll.ref}
                  onScroll={playlistSidebarScroll.onScroll}
                  data-testid="playlists-list-pane"
                  style={{ display: 'flex', flexDirection: 'column', gap: 8, overflowY: 'auto', minHeight: 0, flex: isCompactViewport ? 1 : undefined }}
                >
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      data-testid="new-playlist-input"
                      value={newPlaylistName}
                      onChange={(e) => setNewPlaylistName(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && void handleCreatePlaylist()}
                      placeholder="新建歌单名称…"
                      style={{
                        flex: 1,
                        padding: isCompactViewport ? '9px 12px' : '6px 10px',
                        borderRadius: 10,
                        border: '1px solid rgba(255,255,255,0.16)',
                        background: 'rgba(255,255,255,0.06)',
                        color: '#fff',
                        fontSize: isCompactViewport ? 13 : 12,
                      }}
                    />
                    <button
                      data-testid="create-playlist-btn"
                      className="mh-btn mh-btn-gold"
                      style={{ padding: isCompactViewport ? '8px 14px' : '6px 10px' }}
                      onClick={() => void handleCreatePlaylist()}
                    >
                      <Plus size={15} />
                    </button>
                  </div>

                  {playlists.map((pl) => (
                    <div
                      key={pl.playlistId}
                      data-testid={`playlist-card-${pl.playlistId}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: isCompactViewport ? '11px 12px' : '8px 10px',
                        borderRadius: 12,
                        background:
                          selectedPlaylistId === pl.playlistId
                            ? 'rgba(255, 255, 255, 0.16)'
                            : 'rgba(255,255,255,0.05)',
                        border:
                          selectedPlaylistId === pl.playlistId
                            ? '1px solid rgba(var(--mh-accent-rgb), 0.36)'
                            : '1px solid rgba(255,255,255,0.06)',
                        cursor: 'pointer',
                      }}
                      onClick={() => setSelectedPlaylistId(pl.playlistId)}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: isCompactViewport ? 14 : 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {pl.name}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--mh-mist)', marginTop: 2 }}>
                          {pl.provider !== 'local' ? `${pl.provider.toUpperCase()} · ` : ''}
                          {pl.isPrivate ? '私密 · ' : ''}
                          {pl.trackCount} 首
                        </div>
                      </div>
                      <button
                        data-testid={`btn-delete-playlist-${pl.playlistId}`}
                        className="mh-btn mh-btn-ghost"
                        style={{ padding: 6 }}
                        title="删除歌单（移入「已删除」）"
                        onClick={async (e) => {
                          e.stopPropagation();
                          if (selectedPlaylistId === pl.playlistId) setSelectedPlaylistId(null);
                          await deletePlaylist(pl.playlistId, pl.name);
                        }}
                      >
                        <Trash2 size={14} color="rgba(243, 164, 142, 0.85)" />
                      </button>
                      {isCompactViewport && (
                        <ChevronRight size={15} color="rgba(255,255,255,0.42)" style={{ flexShrink: 0 }} />
                      )}
                    </div>
                  ))}
                </div>
              );

              if (isCompactViewport) {
                return (
                  <div
                    data-testid="playlists-mobile-view"
                    style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, gap: 8 }}
                  >
                    {selectedPlaylistId ? (
                      <>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            padding: '6px 8px',
                            borderRadius: 12,
                            background: 'rgba(255,255,255,0.06)',
                            border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                            flexShrink: 0,
                          }}
                        >
                          <button
                            type="button"
                            data-testid="playlists-mobile-back-btn"
                            className="mh-btn mh-btn-ghost"
                            style={{ padding: '5px 10px', fontSize: 12.5, flexShrink: 0 }}
                            onClick={() => setSelectedPlaylistId(null)}
                          >
                            <ArrowLeft size={14} /> 返回歌单
                          </button>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 13.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {activePlaylist?.name || '歌单详情'}
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                              {displayedEntries.length} 首曲目
                            </div>
                          </div>
                          {displayedEntries.length > 0 && (
                            <button
                              type="button"
                              className="mh-btn mh-btn-gold"
                              style={{ padding: '5px 10px', fontSize: 12, flexShrink: 0 }}
                              onClick={() => {
                                const ids = displayedEntries.map((e) => e.primary.trackId);
                                if (selectedPlaylistId?.startsWith('modpl:') && ids.length > 0) {
                                  const firstMeta = (displayedEntries[0]?.primary.providerMeta ?? {}) as Record<string, unknown>;
                                  const modId =
                                    typeof firstMeta.modId === 'string' && firstMeta.modId
                                      ? firstMeta.modId
                                      : ids[0].split(':')[1] || 'external';
                                  void playTrackFromList(ids, ids[0], 'playlist', false, undefined, {
                                    playbackSource: { kind: 'mod_source', modId },
                                  });
                                  return;
                                }
                                void playTrackFromList(ids, ids[0], 'playlist', false);
                              }}
                            >
                              <Play size={12} fill="currentColor" /> 播放全部
                            </button>
                          )}
                        </div>
                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                          {renderTrackTable(displayedEntries, 'playlist')}
                        </div>
                      </>
                    ) : search.trim() ? (
                      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                        {renderTrackTable(displayedEntries, 'manual')}
                      </div>
                    ) : (
                      playlistListPane
                    )}
                  </div>
                );
              }

              return (
                <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '220px minmax(0, 1fr)', gap: 14, minHeight: 0, overflow: 'hidden' }}>
                  {playlistListPane}
                  <div
                    data-testid="playlist-tracks-pane"
                    style={{ display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, overflow: 'hidden' }}
                  >
                    {selectedPlaylistId ? (
                      <>
                        {activePlaylist && (
                          <div
                            data-testid="playlist-detail-header"
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 10,
                              padding: '6px 10px',
                              borderRadius: 12,
                              background: 'rgba(255,255,255,0.045)',
                              border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                              flexShrink: 0,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                              <span style={{ fontSize: 13.5, fontWeight: 600, color: '#fffdf8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {activePlaylist.name}
                              </span>
                              {activePlaylist.provider !== 'local' && (
                                <PlatformLogoBadge source={activePlaylist.provider} size={14} />
                              )}
                              <span style={{ fontSize: 11.5, color: 'var(--mh-mist)', flexShrink: 0 }}>
                                {playlistLoading && displayedEntries.length === 0
                                  ? '加载中…'
                                  : `${displayedEntries.length} 首`}
                              </span>
                            </div>
                            {displayedEntries.length > 0 && (
                              <button
                                type="button"
                                className="mh-btn mh-btn-gold"
                                style={{ padding: '4px 10px', fontSize: 11.5, flexShrink: 0 }}
                                onClick={() => {
                                  const ids = displayedEntries.map((e) => e.primary.trackId);
                                  if (activePlaylist.playlistId.startsWith('modpl:') && ids.length > 0) {
                                    const firstMeta = (displayedEntries[0]?.primary.providerMeta ?? {}) as Record<string, unknown>;
                                    const modId =
                                      typeof firstMeta.modId === 'string' && firstMeta.modId
                                        ? firstMeta.modId
                                        : ids[0].split(':')[1] || 'external';
                                    void playTrackFromList(ids, ids[0], 'playlist', false, undefined, {
                                      playbackSource: { kind: 'mod_source', modId },
                                    });
                                    return;
                                  }
                                  void playTrackFromList(ids, ids[0], 'playlist', false);
                                }}
                              >
                                <Play size={11} fill="currentColor" /> 播放全部
                              </button>
                            )}
                          </div>
                        )}
                        {renderTrackTable(displayedEntries, 'playlist')}
                      </>
                    ) : search.trim() ? (
                      renderTrackTable(displayedEntries, 'manual')
                    ) : (
                      <div style={{ padding: 36, textAlign: 'center', color: 'var(--mh-text-muted)', fontSize: 13 }}>
                        选择左侧歌单查看曲目，或在歌曲列表中点击「+」加入歌单
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Deleted / Trash Module (Soft-Deleted Tracks & Playlists + Sync Tombstone Recovery) */}
            {tab === 'trash' && (
              <div
                data-testid="deleted-trash-view"
                style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 10, overflow: 'hidden' }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      padding: 3,
                      borderRadius: 12,
                      border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                      background: 'rgba(10, 8, 6, 0.24)',
                      gap: 3,
                    }}
                  >
                    <button
                      data-testid="trash-filter-all"
                      className={`mh-btn mh-btn-ghost ${trashFilter === 'all' ? 'mh-btn-active' : ''}`}
                      style={{ padding: '5px 11px', fontSize: 12, borderRadius: 9 }}
                      onClick={() => setTrashFilter('all')}
                    >
                      全部 ({deletedTotalCount})
                    </button>
                    <button
                      data-testid="trash-filter-tracks"
                      className={`mh-btn mh-btn-ghost ${trashFilter === 'tracks' ? 'mh-btn-active' : ''}`}
                      style={{ padding: '5px 11px', fontSize: 12, borderRadius: 9 }}
                      onClick={() => setTrashFilter('tracks')}
                    >
                      歌曲 ({deletedTracks.length})
                    </button>
                    <button
                      data-testid="trash-filter-playlists"
                      className={`mh-btn mh-btn-ghost ${trashFilter === 'playlists' ? 'mh-btn-active' : ''}`}
                      style={{ padding: '5px 11px', fontSize: 12, borderRadius: 9 }}
                      onClick={() => setTrashFilter('playlists')}
                    >
                      歌单 ({deletedPlaylists.length})
                    </button>
                  </div>

                  {deletedTotalCount > 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <button
                        data-testid="trash-restore-all-btn"
                        className="mh-btn mh-btn-gold"
                        style={{ fontSize: 12, padding: '6px 12px' }}
                        onClick={() => void restoreAllDeleted()}
                      >
                        <RotateCcw size={13} /> 全部恢复
                      </button>
                      <button
                        data-testid="trash-empty-btn"
                        className="mh-btn"
                        style={{ fontSize: 12, padding: '6px 12px', color: '#f3a48e', borderColor: 'rgba(243,164,142,0.34)' }}
                        onClick={() => setConfirmPurge({ kind: 'empty_all' })}
                      >
                        <Trash2 size={13} /> 清空已删除
                      </button>
                    </div>
                  )}
                </div>

                <div
                  style={{
                    fontSize: 11.5,
                    lineHeight: 1.55,
                    color: 'var(--mh-mist)',
                    padding: '8px 12px',
                    borderRadius: 12,
                    background: 'rgba(255, 255, 255, 0.04)',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                  }}
                >
                  已删除的歌曲不会出现在「全部歌曲」、歌单与播放队列中；后续再同步平台或扫描目录时，曾删除过的歌曲与歌单也会自动归入此处。点击「恢复」可立即还原至正常状态（本地歌曲仅删除曲库记录，绝不删除设备上的原始音频文件）。
                </div>

                <div
                  ref={trashListScroll.ref}
                  onScroll={trashListScroll.onScroll}
                  style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14, paddingRight: 2 }}
                >
                  {deletedTotalCount === 0 ? (
                    <div
                      data-testid="trash-empty-state"
                      style={{
                        flex: 1,
                        minHeight: 220,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 10,
                        color: 'var(--mh-text-muted)',
                        fontSize: 13,
                      }}
                    >
                      <Trash2 size={32} opacity={0.35} />
                      <div>「已删除」为空 — 删除的歌曲与歌单会暂存于此，支持随时恢复</div>
                    </div>
                  ) : (
                    <>
                      {/* Deleted Playlists Section */}
                      {(trashFilter === 'all' || trashFilter === 'playlists') && filteredDeletedPlaylists.length > 0 && (
                        <div data-testid="trash-playlists-section" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--mh-accent-soft)', padding: '2px 4px' }}>
                            已删除歌单 ({filteredDeletedPlaylists.length})
                          </div>
                          {filteredDeletedPlaylists.map((pl) => (
                            <div
                              key={pl.playlistId}
                              data-testid={`trash-playlist-row-${pl.playlistId}`}
                              className="mh-trash-row"
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 10,
                                padding: '9px 12px',
                                borderRadius: 12,
                                background: 'rgba(255,255,255,0.04)',
                                border: '1px solid rgba(255,255,255,0.08)',
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                                <ListMusic size={15} color="var(--mh-accent-soft)" style={{ flexShrink: 0 }} />
                                <div style={{ minWidth: 0, flex: 1 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                                    <span style={{ fontSize: 13, fontWeight: 500, color: '#f7f4ee', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                      {pl.name}
                                    </span>
                                    {pl.provider !== 'local' ? (
                                      <PlatformLogoBadge source={pl.provider} size={14} />
                                    ) : (
                                      <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 99, background: 'rgba(255,255,255,0.1)', color: 'var(--mh-mist)', flexShrink: 0 }}>
                                        自建歌单
                                      </span>
                                    )}
                                  </div>
                                  <div style={{ fontSize: 11, color: 'var(--mh-text-muted)', marginTop: 2 }}>
                                    {pl.trackCount} 首 · {formatDeletedAt(pl.deletedAt)}
                                  </div>
                                </div>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                                <button
                                  data-testid={`btn-restore-playlist-${pl.playlistId}`}
                                  className="mh-btn mh-btn-gold"
                                  style={{ padding: '5px 10px', fontSize: 12 }}
                                  onClick={() => void restorePlaylist(pl.playlistId)}
                                >
                                  <RotateCcw size={12} /> 恢复
                                </button>
                                <button
                                  data-testid={`btn-purge-playlist-${pl.playlistId}`}
                                  className="mh-btn mh-btn-ghost"
                                  style={{ padding: 6, color: '#f3a48e' }}
                                  title="彻底删除记录"
                                  onClick={() => setConfirmPurge({ kind: 'playlist', playlist: pl })}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Deleted Tracks Section */}
                      {(trashFilter === 'all' || trashFilter === 'tracks') && filteredDeletedTracks.length > 0 && (
                        <div data-testid="trash-tracks-section" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--mh-accent-soft)', padding: '2px 4px' }}>
                            已删除歌曲 ({filteredDeletedTracks.length})
                          </div>
                          {filteredDeletedTracks.map((t) => (
                            <div
                              key={t.trackId}
                              data-testid={`trash-track-row-${t.trackId}`}
                              className="mh-trash-row"
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 10,
                                padding: '8px 12px',
                                borderRadius: 12,
                                background: 'rgba(255,255,255,0.035)',
                                border: '1px solid rgba(255,255,255,0.07)',
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                                <Music size={14} color="rgba(235,228,214,0.55)" style={{ flexShrink: 0 }} />
                                <div style={{ minWidth: 0, flex: 1 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                                    <span style={{ fontSize: 13, color: '#f7f4ee', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                      {t.title}
                                    </span>
                                    <PlatformLogoBadge source={t.source} size={14} />
                                  </div>
                                  <div style={{ fontSize: 11, color: 'var(--mh-text-muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {t.artist} · {t.album} · {t.audioSpec?.codec || 'AUDIO'} · {formatDur(t.durationMs)} · {formatDeletedAt(t.deletedAt)}
                                  </div>
                                </div>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                                <button
                                  data-testid={`btn-restore-track-${t.trackId}`}
                                  className="mh-btn mh-btn-gold"
                                  style={{ padding: '5px 10px', fontSize: 12 }}
                                  onClick={() => void restoreTrack(t.trackId)}
                                >
                                  <RotateCcw size={12} /> 恢复
                                </button>
                                <button
                                  data-testid={`btn-purge-track-${t.trackId}`}
                                  className="mh-btn mh-btn-ghost"
                                  style={{ padding: 6, color: '#f3a48e' }}
                                  title="彻底删除记录"
                                  onClick={() => setConfirmPurge({ kind: 'track', track: t })}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {((trashFilter === 'tracks' && filteredDeletedTracks.length === 0) ||
                        (trashFilter === 'playlists' && filteredDeletedPlaylists.length === 0) ||
                        (trashFilter === 'all' &&
                          filteredDeletedTracks.length === 0 &&
                          filteredDeletedPlaylists.length === 0)) && (
                        <div style={{ padding: 36, textAlign: 'center', color: 'var(--mh-text-muted)', fontSize: 13 }}>
                          当前筛选下暂无已删除项目
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Dedicated External Mod Source Provider Workspace */}
            {tab === 'mod_sources' && (
              <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <ModSourceSearchPanel fullHeight />
              </div>
            )}

            {/* M3 Multi-Platform Accounts, T4.1 Diagnostics & T4.2 Navidrome NAS */}
            {tab === 'providers' && (
              <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
                <ModSourceSearchPanel />
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ fontSize: 12, color: 'var(--mh-mist)', lineHeight: 1.6, flex: 1, minWidth: 260 }}>
                    合规声明：支持网易云、酷狗、QQ 音乐、汽水音乐及私有 Navidrome NAS 同步授权；所有凭据走 {runtime === 'android' ? 'Android Keystore 硬件' : capabilities.isMac ? 'macOS Keychain 钥匙串硬件' : 'Windows DPAPI '}加密与会话隔离，绝不绕过 DRM。
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                    <button
                      data-testid="provider-diagnostics-btn"
                      className="mh-btn"
                      style={{ fontSize: 12, padding: '7px 12px' }}
                      disabled={diagBusy}
                      onClick={async () => {
                        setDiagBusy(true);
                        try {
                          await runProviderDiagnostics();
                          pushToast('已完成全平台连通性与权益自检（已自动脱敏）', 'success');
                        } finally {
                          setDiagBusy(false);
                        }
                      }}
                    >
                      <Activity size={13} color="var(--mh-accent)" /> {diagBusy ? '自检中…' : '一键连通性自检'}
                    </button>
                    <button
                      data-testid="sync-all-providers-btn"
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 12, padding: '7px 14px' }}
                      onClick={() => void syncAllProviders()}
                    >
                      <RefreshCw size={13} /> 一键同步全部已登录平台
                    </button>
                  </div>
                </div>

                {/* T4.1 Desensitized Provider Diagnostics Summary */}
                {providerDiagnostics && (
                  <div
                    data-testid="provider-diagnostics-report"
                    style={{
                      padding: 12,
                      borderRadius: 14,
                      background: 'rgba(var(--mh-accent-rgb), 0.06)',
                      border: '1px solid rgba(var(--mh-accent-rgb), 0.3)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--mh-accent-soft)' }}>
                        脱敏自检报告（已强制抹除 Cookie / Token / 手机号 / IP）
                      </span>
                      <button
                        className="mh-btn mh-btn-ghost"
                        style={{ fontSize: 11, padding: '3px 9px' }}
                        onClick={() => {
                          void navigator.clipboard.writeText(providerDiagnostics.summaryText);
                          pushToast('已复制脱敏诊断摘要到剪贴板', 'success');
                        }}
                      >
                        <Copy size={11} /> 复制摘要
                      </button>
                    </div>
                    <pre
                      style={{
                        margin: 0,
                        padding: 10,
                        borderRadius: 10,
                        background: 'rgba(0,0,0,0.34)',
                        color: '#eae4d8',
                        fontSize: 11,
                        lineHeight: 1.55,
                        whiteSpace: 'pre-wrap',
                        maxHeight: 150,
                        overflowY: 'auto',
                      }}
                    >
                      {providerDiagnostics.summaryText}
                    </pre>
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: 12 }}>
                  {(['netease', 'kugou', 'qq', 'qishui'] as ProviderId[]).map((pid) => {
                    const acc = providerAccounts.find((a) => a.provider === pid);
                    const nameMap: Record<ProviderId, string> = {
                      netease: '网易云音乐',
                      kugou: '酷狗音乐',
                      qq: 'QQ 音乐',
                      qishui: '汽水音乐',
                      navidrome: 'Navidrome NAS',
                    };
                    return (
                      <div
                        key={pid}
                        data-testid={`provider-card-${pid}`}
                        style={{
                          padding: 14,
                          borderRadius: 16,
                          border: acc?.loggedIn
                            ? '1px solid rgba(var(--mh-accent-rgb), 0.44)'
                            : '1px solid rgba(255, 255, 255, 0.14)',
                          background: 'rgba(255, 255, 255, 0.04)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 14 }}>
                            <PlatformLogoBadge source={pid} size={18} />
                            {nameMap[pid]}
                          </span>
                          <span
                            style={{
                              fontSize: 11,
                              padding: '2px 8px',
                              borderRadius: 99,
                              background: acc?.loggedIn
                                ? 'rgba(98, 206, 168, 0.2)'
                                : 'rgba(255,255,255,0.08)',
                              color: acc?.loggedIn ? '#9be8cf' : '#bbb',
                            }}
                          >
                            {acc?.loggedIn ? acc.vipLabel || '已授权' : '未授权'}
                          </span>
                        </div>

                        <div style={{ fontSize: 12, color: 'var(--mh-text-muted)', minHeight: 34 }}>
                          {acc?.loggedIn ? (
                            <>
                              <div>{`当前账号：${acc.nickname || acc.userId}`}</div>
                              {acc.lastError && (
                                <div style={{ fontSize: 11, color: '#f5be95', marginTop: 3 }}>
                                  {acc.lastError}
                                </div>
                              )}
                            </>
                          ) : (
                            acc?.lastError || '未登录 · 点击打开独立安全隔离登录窗'
                          )}
                        </div>

                        <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                          {!acc?.loggedIn ? (
                            <button
                              className="mh-btn mh-btn-gold"
                              style={{ flex: 1, fontSize: 12 }}
                              onClick={() => void loginProvider(pid)}
                            >
                              <LogIn size={13} /> 隔离窗扫码登录
                            </button>
                          ) : (
                            <>
                              <button
                                className="mh-btn"
                                style={{ flex: 1, fontSize: 12 }}
                                onClick={() => void syncProviderPlaylists(pid)}
                              >
                                <RefreshCw size={12} /> 同步歌单
                              </button>
                              <button
                                className="mh-btn"
                                style={{ fontSize: 12, color: 'var(--mh-accent-soft)' }}
                                onClick={() => void loginProvider(pid)}
                                title="重新扫码刷新当前平台授权令牌"
                              >
                                <LogIn size={12} /> 重扫
                              </button>
                              <button
                                className="mh-btn"
                                style={{ fontSize: 12, color: '#f3a48e' }}
                                onClick={() => void logoutProvider(pid)}
                                title="退出并彻底清除硬件加密凭据、会话 Cookie 与私密歌单"
                              >
                                <LogOut size={12} /> 登出
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* T4.2 Navidrome / OpenSubsonic Private NAS Library Card */}
                <div
                  data-testid="navidrome-card"
                  style={{
                    padding: 15,
                    borderRadius: 16,
                    border: navidromeStatus?.connected
                      ? '1px solid rgba(var(--mh-accent-rgb), 0.5)'
                      : '1px solid rgba(255,255,255,0.15)',
                    background: 'linear-gradient(145deg, rgba(11, 94, 215, 0.08), rgba(255, 255, 255, 0.03))',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 14 }}>
                      <PlatformLogoBadge source="navidrome" size={18} />
                      <Server size={14} color="var(--mh-accent)" />
                      Navidrome / OpenSubsonic 私有 NAS 曲库直连
                    </span>
                    <span
                      style={{
                        fontSize: 11,
                        padding: '2px 9px',
                        borderRadius: 99,
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                        background: navidromeStatus?.connected
                          ? 'rgba(98, 206, 168, 0.2)'
                          : 'rgba(255,255,255,0.08)',
                        color: navidromeStatus?.connected ? '#9be8cf' : '#bbb',
                      }}
                    >
                      {navidromeStatus?.connected
                        ? `已直连 · ${navidromeStatus.openSubsonic ? 'OpenSubsonic' : 'Subsonic'} ${navidromeStatus.serverVersion || ''}`
                        : navidromeStatus?.configured
                          ? '配置待连接'
                          : '未配置'}
                    </span>
                  </div>

                  <div style={{ fontSize: 11.5, color: 'var(--mh-mist)' }}>
                    标准 Subsonic v1.16.1 (MD5 加盐 Token) + OpenSubsonic 扩展探测 · 密码经 {runtime === 'android' ? 'Android Keystore' : capabilities.isMac ? 'macOS Keychain 钥匙串' : 'Windows DPAPI'} 硬件加密，支持无损直连串流、专辑/歌单同步与结构化逐字歌词。
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
                    <input
                      data-testid="navidrome-url-input"
                      value={navUrl}
                      onChange={(e) => setNavUrl(e.target.value)}
                      placeholder="NAS 地址，如 http://192.168.1.10:4533"
                      style={{
                        padding: '7px 10px',
                        borderRadius: 10,
                        background: 'rgba(0,0,0,0.3)',
                        border: '1px solid rgba(255,255,255,0.16)',
                        color: '#fff',
                        fontSize: 12,
                      }}
                    />
                    <input
                      data-testid="navidrome-user-input"
                      value={navUser}
                      onChange={(e) => setNavUser(e.target.value)}
                      placeholder="用户名"
                      style={{
                        padding: '7px 10px',
                        borderRadius: 10,
                        background: 'rgba(0,0,0,0.3)',
                        border: '1px solid rgba(255,255,255,0.16)',
                        color: '#fff',
                        fontSize: 12,
                      }}
                    />
                    <input
                      data-testid="navidrome-pass-input"
                      type="password"
                      value={navPass}
                      onChange={(e) => setNavPass(e.target.value)}
                      placeholder={
                        navidromeStatus?.configured
                          ? `已 ${runtime === 'android' ? 'Android Keystore' : capabilities.isMac ? 'macOS Keychain' : 'DPAPI'} 加密（留空不变）`
                          : `密码（${runtime === 'android' ? 'Android Keystore' : capabilities.isMac ? 'macOS Keychain' : 'DPAPI'} 加密）`
                      }
                      style={{
                        padding: '7px 10px',
                        borderRadius: 10,
                        background: 'rgba(0,0,0,0.3)',
                        border: '1px solid rgba(255,255,255,0.16)',
                        color: '#fff',
                        fontSize: 12,
                      }}
                    />
                    <input
                      value={navName}
                      onChange={(e) => setNavName(e.target.value)}
                      placeholder="自定义别名"
                      style={{
                        padding: '7px 10px',
                        borderRadius: 10,
                        background: 'rgba(0,0,0,0.3)',
                        border: '1px solid rgba(255,255,255,0.16)',
                        color: '#fff',
                        fontSize: 12,
                      }}
                    />
                  </div>

                  {navidromeStatus?.lastError && (
                    <div style={{ fontSize: 11.5, color: '#f5be95' }}>连接反馈：{navidromeStatus.lastError}</div>
                  )}
                  {navidromeStatus?.extensions && navidromeStatus.extensions.length > 0 && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {navidromeStatus.extensions.slice(0, 6).map((ext) => (
                        <span
                          key={ext}
                          style={{
                            fontSize: 10,
                            padding: '1px 7px',
                            borderRadius: 99,
                            background: 'rgba(11, 94, 215, 0.24)',
                            color: '#b4d4ff',
                          }}
                        >
                          {ext}
                        </span>
                      ))}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      data-testid="navidrome-connect-btn"
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 12 }}
                      disabled={navBusy}
                      onClick={async () => {
                        setNavBusy(true);
                        try {
                          const st = await window.meloharbor.navidromeConfigure({
                            serverUrl: navUrl.trim(),
                            username: navUser.trim(),
                            password: navPass || undefined,
                            serverName: navName.trim() || 'Navidrome NAS',
                          });
                          setNavPass('');
                          await refreshNavidromeStatus();
                          pushToast(
                            st.connected
                              ? `Navidrome NAS 连接成功 (${st.serverVersion || 'OpenSubsonic'})`
                              : st.lastError || 'Navidrome 连接失败',
                            st.connected ? 'success' : 'warn'
                          );
                        } finally {
                          setNavBusy(false);
                        }
                      }}
                    >
                      <Server size={12} /> 保存并测试直连
                    </button>
                    {navidromeStatus?.connected && (
                      <button
                        data-testid="navidrome-sync-btn"
                        className="mh-btn"
                        style={{ fontSize: 12 }}
                        disabled={navBusy}
                        onClick={async () => {
                          setNavBusy(true);
                          try {
                            const res = await window.meloharbor.navidromeSync();
                            await refreshLibrary();
                            await refreshNavidromeStatus();
                            pushToast(`已从 NAS 同步 ${res.playlists.length} 个歌单/合集，共 ${res.trackCount} 首曲目`, 'success');
                          } catch (err) {
                            pushToast(`NAS 同步失败：${(err as Error).message}`, 'warn');
                          } finally {
                            setNavBusy(false);
                          }
                        }}
                      >
                        <RefreshCw size={12} /> 同步 NAS 歌单与专辑
                      </button>
                    )}
                    {navidromeStatus?.configured && (
                      <button
                        data-testid="navidrome-disconnect-btn"
                        className="mh-btn"
                        style={{ fontSize: 12, color: '#f3a48e' }}
                        disabled={navBusy}
                        onClick={async () => {
                          setNavBusy(true);
                          try {
                            await window.meloharbor.navidromeDisconnect();
                            setNavUrl('');
                            setNavUser('');
                            setNavPass('');
                            await refreshLibrary();
                            await refreshNavidromeStatus();
                            pushToast('已断开 Navidrome NAS 并彻底清除凭据与曲库缓存', 'info');
                          } finally {
                            setNavBusy(false);
                          }
                        }}
                      >
                        <LogOut size={12} /> 断开并清零
                      </button>
                    )}
                  </div>
                </div>

                {/* Cross-platform Aggregated Search */}
                <div style={{ marginTop: 6 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>跨平台聚合搜歌（支持本地无损优先匹配）</div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      value={onlineQuery}
                      onChange={(e) => setOnlineQuery(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && void handleOnlineSearch()}
                      placeholder="输入歌名或歌手，同时检索网易云 / 酷狗 / QQ / 汽水…"
                      style={{
                        flex: 1,
                        padding: '8px 12px',
                        borderRadius: 12,
                        border: '1px solid rgba(255,255,255,0.16)',
                        background: 'rgba(255,255,255,0.06)',
                        color: '#fff',
                        fontSize: 13,
                      }}
                    />
                    <button
                      className="mh-btn mh-btn-gold"
                      disabled={onlineSearching}
                      onClick={() => void handleOnlineSearch()}
                    >
                      <Search size={14} /> {onlineSearching ? '检索中…' : '聚合搜索'}
                    </button>
                  </div>
                  {onlineResults.length > 0 && (
                    <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {onlineResults.map((t) => {
                        const libHit = tracks.find((lt) => lt.trackId === t.trackId);
                        const isFav = Boolean(libHit?.isFavorite);
                        const qid = playNextQueueIds[t.trackId];
                        const isNext = Boolean(
                          qid && qid !== currentQueueItemId && queueItems.some((q) => q.queueItemId === qid)
                        );
                        return (
                          <div
                            key={t.trackId}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              padding: '7px 12px',
                              borderRadius: 8,
                              background: 'rgba(255,255,255,0.04)',
                              fontSize: 13,
                            }}
                          >
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                              <span style={{ color: '#ffffff' }}>{t.title}</span>
                              <PlatformLogoBadge source={t.source} badgeLabel={getTrackModBadgeLabel(t)} size={15} />
                              <span style={{ color: 'var(--mh-text-muted)', marginLeft: 4 }}>{t.artist}</span>
                              {t.localLosslessMatchId && (
                                <span style={{ fontSize: 10, color: '#f5f5f7', marginLeft: 4 }}>本地有无损</span>
                              )}
                            </div>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                              <button
                                type="button"
                                className={`mh-btn ${isNext ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                                style={{ padding: '4px 8px', fontSize: 12 }}
                                title={isNext ? '已设为下一首播放（点击取消）' : '下一首播放'}
                                onClick={() => void enqueuePlayNext(t.trackId, t.title)}
                              >
                                {isNext ? (
                                  <Check size={13} color="var(--mh-accent)" />
                                ) : (
                                  <ListPlus size={13} color="var(--mh-accent-soft)" />
                                )}{' '}
                                {isNext ? '已排下一首' : '下一首'}
                              </button>
                              <button
                                type="button"
                                data-testid={`provider-online-fav-${t.trackId}`}
                                className={`mh-btn ${isFav ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                                style={{ padding: '4px 8px', fontSize: 12 }}
                                title={isFav ? '取消收藏' : '收藏并加入全部歌曲'}
                                onClick={() => void toggleFavorite(t.trackId, t)}
                              >
                                <FavoriteHeart trackId={t.trackId} active={isFav} size={13} activeColor="var(--mh-accent)" />{' '}
                                {isFav ? '已收藏' : '收藏'}
                              </button>
                              <button
                                type="button"
                                className="mh-btn mh-btn-ghost"
                                style={{ padding: '4px 7px', fontSize: 12 }}
                                title="加入自建歌单"
                                onClick={() => setAddMenuTrackId(t.trackId)}
                              >
                                <Plus size={13} />
                              </button>
                              <button
                                type="button"
                                className="mh-btn"
                                style={{ padding: '4px 10px', fontSize: 12 }}
                                onClick={() => playOnlineSearchTrack(t)}
                              >
                                播放
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </MeloGlass>

      {/* Quick Add-to-Playlist Popover (portaled to body above Mobile Bottom Nav) */}
      {addMenuTrackId &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 125,
              background: 'rgba(4,9,14,0.52)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding:
                'calc(12px + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(12px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(12px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(12px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
              boxSizing: 'border-box',
            }}
            onClick={() => setAddMenuTrackId(null)}
          >
            <MeloGlass
              dense
              interactive={false}
              style={{
                width: 320,
                maxWidth: '100%',
                maxHeight: 'min(84dvh, 100%)',
                padding: 18,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
                boxSizing: 'border-box',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ fontSize: 15, fontWeight: 600, flexShrink: 0 }}>加入自建歌单</div>
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  flex: '1 1 auto',
                  minHeight: 0,
                  maxHeight: 260,
                  overflowY: 'auto',
                  overscrollBehavior: 'contain',
                  WebkitOverflowScrolling: 'touch',
                  touchAction: 'pan-y',
                }}
              >
                {(() => {
                  const eligiblePlaylists = playlists.filter(
                    (p) => p.kind === 'custom' && (addMenuTrackId.startsWith('mod:') || !p.playlistId.startsWith('modpl:'))
                  );
                  if (eligiblePlaylists.length === 0) {
                    return (
                      <div style={{ fontSize: 12, color: 'var(--mh-text-muted)' }}>
                        暂无自建歌单，请先在「歌单」标签页新建。
                      </div>
                    );
                  }
                  return eligiblePlaylists.map((pl) => (
                    <button
                      key={pl.playlistId}
                      className="mh-btn"
                      style={{ justifyContent: 'space-between' }}
                      onClick={async () => {
                        if (addMenuTrackId.startsWith('mod:')) {
                          const targetTrack = tracks.find((x) => x.trackId === addMenuTrackId);
                          const meta = (targetTrack?.providerMeta ?? {}) as Record<string, unknown>;
                          const cand = meta.candidate as import('@meloharbor/shared').ModSourceTrackCandidate | undefined;
                          const mId = typeof meta.modId === 'string' ? meta.modId : undefined;
                          if (cand) {
                            await usePlayerStore.getState().importExternalModTracks(pl.name, [cand], mId);
                          }
                          setAddMenuTrackId(null);
                          return;
                        }
                        await window.meloharbor.playlistAddTracks(pl.playlistId, [addMenuTrackId]);
                        persistedPlaylistTracksCache.delete(pl.playlistId);
                        setAddMenuTrackId(null);
                        await refreshLibrary();
                        pushToast(`已加入歌单「${pl.name}」`, 'success');
                      }}
                    >
                      <span>{pl.name}</span>
                      <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>{pl.trackCount} 首</span>
                    </button>
                  ));
                })()}
              </div>
            </MeloGlass>
          </div>,
          document.body
        )}

      {/* In-App Permanent Delete Confirmation Modal (portaled to body above Bottom Nav) */}
      {confirmPurge &&
        typeof document !== 'undefined' &&
        createPortal(
        <div
          data-testid="confirm-purge-modal"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 132,
            background: 'rgba(4,9,14,0.68)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding:
              'calc(12px + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(12px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(12px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(12px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
            boxSizing: 'border-box',
          }}
          onClick={() => setConfirmPurge(null)}
        >
          <MeloGlass
            dense
            interactive={false}
            style={{
              width: 'min(410px, 100%)',
              maxHeight: 'min(86dvh, 100%)',
              padding: 20,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              boxSizing: 'border-box',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ fontSize: 16, fontWeight: 600, color: '#ffffff', flexShrink: 0 }}>
              {confirmPurge.kind === 'empty_all'
                ? '确认清空「已删除」？'
                : confirmPurge.kind === 'track'
                  ? `彻底移除《${confirmPurge.track.title}》？`
                  : `彻底移除歌单「${confirmPurge.playlist.name}」？`}
            </div>
            <div style={{ fontSize: 12.5, lineHeight: 1.65, color: 'var(--mh-mist)', flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}>
              {confirmPurge.kind === 'empty_all'
                ? `将永久清除「已删除」中的 ${deletedTracks.length} 首歌曲与 ${deletedPlaylists.length} 个歌单记录（不会删除磁盘上的本地音频文件）。后续若再次同步到曾删除过的歌曲/歌单，系统仍会自动归入「已删除」。`
                : '将从「已删除」中永久移除该记录（不会删除磁盘上的本地音频文件）。后续若再次同步到此项，系统仍会自动归入「已删除」，届时您仍可点击恢复。'}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexShrink: 0 }}>
              <button className="mh-btn" onClick={() => setConfirmPurge(null)}>
                取消
              </button>
              <button
                data-testid="confirm-purge-ok-btn"
                className="mh-btn"
                style={{
                  background: 'rgba(220, 76, 62, 0.24)',
                  borderColor: 'rgba(243, 164, 142, 0.55)',
                  color: '#ffd6cc',
                }}
                onClick={async () => {
                  const target = confirmPurge;
                  setConfirmPurge(null);
                  if (target.kind === 'empty_all') {
                    await emptyDeletedTrash();
                  } else if (target.kind === 'track') {
                    await permanentlyDeleteTrack(target.track.trackId);
                  } else {
                    await permanentlyDeletePlaylist(target.playlist.playlistId);
                  }
                }}
              >
                <Trash2 size={13} /> 确认彻底移除
              </button>
            </div>
          </MeloGlass>
        </div>,
        document.body
      )}

      {/* In-App Track Tag & Cover Editor Modal (portaled to body above Bottom Nav) */}
      {editingTrack &&
        typeof document !== 'undefined' &&
        createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 132,
            background: 'rgba(4,9,14,0.68)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding:
              'calc(12px + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(12px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(12px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(12px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
            boxSizing: 'border-box',
          }}
          onClick={() => setEditingTrack(null)}
        >
          <MeloGlass
            dense
            interactive={false}
            style={{
              width: 'min(420px, 100%)',
              maxHeight: 'min(88dvh, 100%)',
              padding: 20,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              boxSizing: 'border-box',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ fontSize: 17, fontWeight: 600, color: '#ffffff', flexShrink: 0 }}>
              编辑标签与封面
            </div>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                flex: '1 1 auto',
                minHeight: 0,
                overflowY: 'auto',
                overscrollBehavior: 'contain',
                WebkitOverflowScrolling: 'touch',
                touchAction: 'pan-y',
                paddingRight: 2,
              }}
            >
              <label style={{ fontSize: 12, color: 'var(--mh-mist)' }}>
                歌曲名
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  style={{ width: '100%', marginTop: 4, padding: 8, borderRadius: 10, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.16)', color: '#fff' }}
                />
              </label>
              <label style={{ fontSize: 12, color: 'var(--mh-mist)' }}>
                歌手
                <input
                  value={editArtist}
                  onChange={(e) => setEditArtist(e.target.value)}
                  style={{ width: '100%', marginTop: 4, padding: 8, borderRadius: 10, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.16)', color: '#fff' }}
                />
              </label>
              <label style={{ fontSize: 12, color: 'var(--mh-mist)' }}>
                专辑
                <input
                  value={editAlbum}
                  onChange={(e) => setEditAlbum(e.target.value)}
                  style={{ width: '100%', marginTop: 4, padding: 8, borderRadius: 10, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.16)', color: '#fff' }}
                />
              </label>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 }}>
                <button
                  className="mh-btn"
                  onClick={async () => {
                    const picked = await window.meloharbor.pickFiles('cover');
                    if (picked[0]) setEditCoverPath(picked[0]);
                  }}
                >
                  替换自定义封面…
                </button>
                {editCoverPath && (
                  <span style={{ fontSize: 11, color: '#ffffff', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    已选新封面
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
                <button className="mh-btn" onClick={() => setEditingTrack(null)}>取消</button>
                <button className="mh-btn mh-btn-gold" onClick={() => void handleSaveTrackEdit()}>保存修改</button>
              </div>
            </div>
          </MeloGlass>
        </div>,
        document.body
      )}

      {/* Mobile Compact Track Overflow Action Sheet (portaled to body above Bottom Nav -> zero mis-taps!) */}
      {mobileTrackSheet &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-testid="mobile-track-action-sheet"
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 130,
              background: 'rgba(0, 0, 0, 0.62)',
              display: 'flex',
              alignItems: 'flex-end',
              justifyContent: 'center',
            }}
            onClick={() => setMobileTrackSheet(null)}
          >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100vw',
              maxHeight: '82dvh',
              overflowY: 'auto',
              overscrollBehavior: 'contain',
              WebkitOverflowScrolling: 'touch',
              touchAction: 'pan-y',
              boxSizing: 'border-box',
              borderRadius: '22px 22px 0 0',
              background: 'linear-gradient(160deg, rgba(22, 19, 16, 0.98), rgba(10, 10, 14, 0.99))',
              borderTop: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
              padding: '14px 16px calc(18px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px)))',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 600, color: '#fffdf8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {mobileTrackSheet.track.title}
                </div>
                <div style={{ fontSize: 12, color: 'var(--mh-mist)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {mobileTrackSheet.track.artist} · {mobileTrackSheet.track.audioSpec?.codec || 'AUDIO'}
                </div>
              </div>
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ width: 38, height: 38, padding: 0, justifyContent: 'center' }}
                onClick={() => setMobileTrackSheet(null)}
              >
                <X size={16} />
              </button>
            </div>
            <button
              type="button"
              className="mh-btn"
              style={{ justifyContent: 'flex-start', padding: '11px 14px', fontSize: 13.5 }}
              onClick={() => {
                const tr = mobileTrackSheet.track;
                setMobileTrackSheet(null);
                void enqueuePlayNext(tr.trackId, tr.title);
              }}
            >
              <ListPlus size={15} color="var(--mh-accent)" /> 设为下一首播放
            </button>
            <button
              type="button"
              className="mh-btn"
              style={{ justifyContent: 'flex-start', padding: '11px 14px', fontSize: 13.5 }}
              onClick={() => {
                const tr = mobileTrackSheet.track;
                setMobileTrackSheet(null);
                setAddMenuTrackId(tr.trackId);
              }}
            >
              <Plus size={15} color="var(--mh-accent)" /> 加入自定义歌单
            </button>
            <button
              type="button"
              className="mh-btn"
              style={{ justifyContent: 'flex-start', padding: '11px 14px', fontSize: 13.5 }}
              onClick={() => {
                const tr = mobileTrackSheet.track;
                setMobileTrackSheet(null);
                openSongNotesModal(tr);
              }}
            >
              <BookOpen size={15} color="var(--mh-accent)" /> 私密歌曲笔记
            </button>
            {mobileTrackSheet.track.source === 'local' && (
              <button
                type="button"
                className="mh-btn"
                style={{ justifyContent: 'flex-start', padding: '11px 14px', fontSize: 13.5 }}
                onClick={() => {
                  const tr = mobileTrackSheet.track;
                  setMobileTrackSheet(null);
                  setEditingTrack(tr);
                  setEditTitle(tr.title);
                  setEditArtist(tr.artist);
                  setEditAlbum(tr.album);
                  setEditCoverPath(undefined);
                }}
              >
                <Edit3 size={15} color="var(--mh-accent)" /> 编辑标签与封面
              </button>
            )}
            {mobileTrackSheet.canRemoveFromPlaylist && selectedPlaylistId && selectedPlaylist && (
              <button
                type="button"
                className="mh-btn"
                style={{ justifyContent: 'flex-start', padding: '11px 14px', fontSize: 13.5 }}
                onClick={async () => {
                  const tr = mobileTrackSheet.track;
                  setMobileTrackSheet(null);
                  if (selectedPlaylistId.startsWith('modpl:')) {
                    const plName = safeDecodeModPlaylistName(selectedPlaylistId);
                    removeExternalModTrack(plName, tr.nativeId);
                    pushToast(`已从歌单「${selectedPlaylist.name}」移出《${tr.title}》`, 'info');
                    return;
                  }
                  await window.meloharbor.playlistRemoveTrack(selectedPlaylistId, tr.trackId);
                  const nextTracks = await window.meloharbor.playlistGetTracks(selectedPlaylistId);
                  persistedPlaylistTracksCache.set(selectedPlaylistId, nextTracks);
                  setPlaylistTracks(nextTracks);
                  await refreshLibrary();
                  pushToast(`已从歌单「${selectedPlaylist.name}」移出《${tr.title}》`, 'info');
                }}
              >
                <X size={15} /> 从当前歌单移出
              </button>
            )}
            <button
              type="button"
              className="mh-btn"
              style={{
                justifyContent: 'flex-start',
                padding: '11px 14px',
                fontSize: 13.5,
                color: '#f5a58d',
                borderColor: 'rgba(243, 164, 142, 0.35)',
              }}
              onClick={() => {
                const { track: tr, variants } = mobileTrackSheet;
                setMobileTrackSheet(null);
                const idsToDelete = tab === 'all' ? variants.map((v) => v.trackId) : [tr.trackId];
                void deleteTracks(idsToDelete, tr.title);
              }}
            >
              <Trash2 size={15} color="#f5a58d" /> 删除歌曲（移入回收站）
            </button>
          </div>
        </div>,
          document.body
        )}
    </div>
  );
};
