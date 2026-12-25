// SPDX-License-Identifier: GPL-3.0-only

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Check,
  Globe,
  ListPlus,
  Loader2,
  LogIn,
  Music,
  Play,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { ProviderId, Track } from '@meloharbor/shared';
import { PlatformLogoBadge, getTrackModBadgeLabel } from './PlatformBadge';
import { useModRuntimeSnapshot } from '../mods/modRuntimeBridge';
import { FavoriteHeart } from './FavoriteHeart';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { usePlayerStore } from '../stores/usePlayerStore';
import {
  formatLoggedInFourPlatformsLabel,
  getLoggedInFourProviders,
} from '../utils/fourPlatformSearch';
import {
  HeaderQuickSearchController,
  isQuickSearchSnapshotFresh,
  makeQuickSearchKey,
  type QuickSearchSnapshot,
} from './headerQuickSearchController';

const HOVER_EXPAND_DELAY_MS = 500;
const LEAVE_COLLAPSE_DELAY_MS = 260;
const WEB_SEARCH_DEBOUNCE_MS = 420;

/**
 * Compact header quick-search pill positioned right next to the "3D 舞台" navigation tab.
 * - Collapsed by default into an unobtrusive circular glass search icon.
 * - Expands smoothly after hovering for 0.5s (or immediately on click).
 * - Defaults to full-web search across the user's logged-in platforms among the 4 major streaming services
 *   (NetEase / KuGou / QQ Music / Qishui).
 * - Always pins an "其他搜索途径" section at the bottom (dynamically enumerating active `source_provider`
 *   Mods + local library search) so clicking any alternative jumps directly to that search workspace.
 */
export const HeaderQuickSearch: React.FC = () => {
  const tracks = usePlayerStore((s) => s.tracks);
  const providerAccounts = usePlayerStore((s) => s.providerAccounts);
  const queueItems = usePlayerStore((s) => s.queueItems);
  const playNextQueueIds = usePlayerStore((s) => s.playNextQueueIds);
  const currentQueueItemId = usePlayerStore((s) => s.currentQueueItemId);
  const playTrackFromList = usePlayerStore((s) => s.playTrackFromList);
  const enqueuePlayNext = usePlayerStore((s) => s.enqueuePlayNext);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  const navigateToLibraryTab = usePlayerStore((s) => s.navigateToLibraryTab);
  const modSnapshot = useModRuntimeSnapshot();

  const [expanded, setExpanded] = useState(false);
  const [focused, setFocused] = useState(false);
  const [query, setQuery] = useState('');
  const [searchSnap, setSearchSnap] = useState<QuickSearchSnapshot>({
    results: [],
    searchedKey: '',
    searching: false,
    error: null,
  });
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(
          '(max-width: 768px), (max-width: 1024px) and (orientation: portrait), (max-height: 540px) and (orientation: landscape)'
        ).matches
      : false
  );

  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const mobileSheetRef = useRef<HTMLDivElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const collapseTimerRef = useRef<number | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const controllerRef = useRef<HeaderQuickSearchController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new HeaderQuickSearchController((next) => setSearchSnap(next));
  }

  const webResults = searchSnap.results;
  const searching = searchSnap.searching;
  const searchError = searchSnap.error;

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(
      '(max-width: 768px), (max-width: 1024px) and (orientation: portrait), (max-height: 540px) and (orientation: landscape)'
    );
    const onChange = () => setIsCompactViewport(mq.matches);
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const clearTimers = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearTimers();
      controllerRef.current?.dispose();
    };
  }, []);

  // Click outside closes dropdown and collapses if empty (desktop inline mode)
  useEffect(() => {
    if (!expanded || isCompactViewport) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setFocused(false);
        if (!query.trim()) {
          setExpanded(false);
        }
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [expanded, isCompactViewport, query]);

  // Register Android hardware Back / swipe-back & hardware keyboard Escape close hook while search overlay is open
  useEffect(() => {
    const win = window as unknown as { __auruneCloseQuickSearch?: () => boolean };
    if (!expanded) {
      delete win.__auruneCloseQuickSearch;
      return;
    }
    const closeSheet = () => {
      clearTimers();
      controllerRef.current?.invalidate({ clearResults: true });
      setFocused(false);
      setQuery('');
      setExpanded(false);
      return true;
    };
    win.__auruneCloseQuickSearch = closeSheet;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (isCompactViewport && ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        closeSheet();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      delete win.__auruneCloseQuickSearch;
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [expanded, isCompactViewport]);

  const trimmed = query.trim();
  const loggedInKey = getLoggedInFourProviders(providerAccounts).join(',');
  // Stabilize provider array by canonical key so unrelated providerAccounts refreshes never invalidate an active search!
  const loggedInFourProviders = useMemo<ProviderId[]>(
    () => (loggedInKey ? (loggedInKey.split(',') as ProviderId[]) : []),
    [loggedInKey]
  );
  const currentSearchKey = makeQuickSearchKey(trimmed, loggedInFourProviders);
  const resultsMatchCurrentKey = isQuickSearchSnapshotFresh(
    searchSnap,
    trimmed,
    loggedInFourProviders
  );
  const activeSourceMods = !modSnapshot.safeMode ? modSnapshot.sourceProviders : [];

  const runFourPlatformSearch = useCallback(
    async (keywordRaw: string) => {
      if (!controllerRef.current) return;
      await controllerRef.current.executeSearch(keywordRaw, loggedInFourProviders, (q, providers) =>
        window.meloharbor.providerSearch(q, providers)
      );
    },
    [loggedInFourProviders]
  );

  // Debounced full-web search across logged-in platforms while typing.
  // A08: Immediately invalidate any in-flight request BEFORE the debounce waits,
  // including when the user edits the keyword, logs out of the last platform, or changes scope.
  useEffect(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    controllerRef.current?.invalidate({ clearResults: true });

    if (!trimmed || loggedInFourProviders.length === 0) {
      return;
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void runFourPlatformSearch(trimmed);
    }, WEB_SEARCH_DEBOUNCE_MS);
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [trimmed, loggedInKey, loggedInFourProviders.length, runFourPlatformSearch]);

  const handleMouseEnter = () => {
    if (isCompactViewport) return;
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    if (expanded) return;
    if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      setExpanded(true);
    }, HOVER_EXPAND_DELAY_MS);
  };

  const handleMouseLeave = () => {
    if (isCompactViewport) return;
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (focused || query.trim().length > 0) return;
    collapseTimerRef.current = window.setTimeout(() => {
      collapseTimerRef.current = null;
      setExpanded(false);
    }, LEAVE_COLLAPSE_DELAY_MS);
  };

  const showDropdown = !isCompactViewport && expanded && focused;
  const showMobileSheet = isCompactViewport && expanded;
  const dropdown = useAnimatedPresence(showDropdown, 150);
  const mobileSheet = useAnimatedPresence(showMobileSheet, 150);
  // Closing clears the query; the results stay as they were while the panel fades out
  const lastResultsRef = useRef<React.ReactNode>(null);

  const closeAndReset = () => {
    clearTimers();
    controllerRef.current?.invalidate({ clearResults: true });
    setFocused(false);
    setQuery('');
    setExpanded(false);
  };

  const jumpToModSearch = (modId: string, kw: string) => {
    navigateToLibraryTab({
      tab: 'mod_sources',
      searchKeyword: kw.trim(),
      modId,
    });
    closeAndReset();
  };

  const jumpToLibrarySearch = (kw: string) => {
    navigateToLibraryTab({
      tab: 'all',
      searchKeyword: kw.trim(),
    });
    closeAndReset();
  };

  const jumpToProviderLogin = () => {
    navigateToLibraryTab({
      tab: 'providers',
    });
    closeAndReset();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed) return;
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (loggedInFourProviders.length === 0) {
      if (activeSourceMods.length > 0) {
        jumpToModSearch(activeSourceMods[0].modId, trimmed);
      } else {
        jumpToProviderLogin();
      }
      return;
    }
    // If results for the exact current keyword + provider scope are already ready, Enter plays the top hit immediately
    if (!searching && resultsMatchCurrentKey && webResults.length > 0) {
      const hit = webResults[0];
      void playTrackFromList(
        [hit.trackId],
        hit.trackId,
        'manual',
        false,
        [hit],
        { playbackSource: { kind: 'header_quick_search' } }
      );
      setFocused(false);
      return;
    }
    void runFourPlatformSearch(trimmed);
  };

  const renderResultsBody = () => (
    <>
      {/* Active Search Scope Header: Default Four-Platform Logged-In Web Search */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '3px 6px 5px',
          borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--mh-accent-soft)', fontWeight: 600 }}>
          <Globe size={12} />
          <span>全网搜</span>
          {loggedInFourProviders.length > 0 ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, marginLeft: 2 }}>
              {loggedInFourProviders.map((pid) => (
                <PlatformLogoBadge key={pid} source={pid} size={13} />
              ))}
            </span>
          ) : (
            <span style={{ color: '#f5be95', fontWeight: 400 }}>未登录平台</span>
          )}
        </div>
        <span style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>
          {searching
            ? '正在检索…'
            : resultsMatchCurrentKey && currentSearchKey
              ? `${webResults.length} 首结果`
              : loggedInFourProviders.length > 0
                ? formatLoggedInFourPlatformsLabel(loggedInFourProviders)
                : '网易云 / 酷狗 / QQ / 汽水'}
        </span>
      </div>

      {/* Scrollable Four-Platform Results Area */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          maxHeight: isCompactViewport ? undefined : 268,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
          paddingRight: 2,
          WebkitOverflowScrolling: 'touch',
        }}
      >
        {loggedInFourProviders.length === 0 ? (
          <div
            data-testid="header-quick-search-login-hint"
            style={{
              padding: '12px 10px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              gap: 8,
              fontSize: 12,
              color: 'var(--mh-mist)',
              lineHeight: 1.5,
            }}
          >
            <div>默认通过已登录的四大平台（网易云 / 酷狗 / QQ 音乐 / 汽水）全网搜歌，当前尚未登录任一平台。</div>
            <button
              type="button"
              className="mh-btn mh-btn-gold"
              style={{ fontSize: 11.5, padding: '5px 12px' }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={jumpToProviderLogin}
            >
              <LogIn size={12} /> 前往登录四大平台
            </button>
          </div>
        ) : !trimmed ? (
          <div style={{ padding: '10px 8px', fontSize: 12, color: 'var(--mh-mist)', lineHeight: 1.5 }}>
            输入歌名、歌手或专辑，默认直接全网搜索已登录的 {formatLoggedInFourPlatformsLabel(loggedInFourProviders)}。
          </div>
        ) : searching ? (
          <div
            style={{
              padding: '20px 10px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              fontSize: 12,
              color: 'var(--mh-mist)',
            }}
          >
            <Loader2 size={14} className="mh-spin" color="var(--mh-accent-soft)" />
            <span>正在全网搜「{trimmed}」…</span>
          </div>
        ) : searchError && resultsMatchCurrentKey ? (
          <div style={{ padding: '12px 10px', fontSize: 12, color: '#f5be95' }}>
            全网检索暂时异常：{searchError}
          </div>
        ) : resultsMatchCurrentKey && webResults.length > 0 ? (
          webResults.slice(0, 24).map((t, idx) => {
            const modBadge = getTrackModBadgeLabel(t);
            const libHit = tracks.find((lt) => lt.trackId === t.trackId);
            const isFav = Boolean(libHit?.isFavorite);
            const qid = playNextQueueIds[t.trackId];
            const isNext = Boolean(
              qid && qid !== currentQueueItemId && queueItems.some((q) => q.queueItemId === qid)
            );
            return (
              <div
                key={`${t.trackId}-${idx}`}
                data-testid={`header-quick-search-result-${idx}`}
                role="button"
                tabIndex={0}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  void playTrackFromList(
                    [t.trackId],
                    t.trackId,
                    'manual',
                    false,
                    [t],
                    { playbackSource: { kind: 'header_quick_search' } }
                  );
                  if (isCompactViewport) closeAndReset();
                  else setFocused(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void playTrackFromList(
                      [t.trackId],
                      t.trackId,
                      'manual',
                      false,
                      [t],
                      { playbackSource: { kind: 'header_quick_search' } }
                    );
                    if (isCompactViewport) closeAndReset();
                    else setFocused(false);
                  }
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: isCompactViewport ? '9px 10px' : '7px 9px',
                  borderRadius: 10,
                  border: '1px solid transparent',
                  background: 'rgba(255, 255, 255, 0.04)',
                  color: '#fffdf8',
                  textAlign: 'left',
                  cursor: 'pointer',
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <span
                      style={{
                        fontSize: isCompactViewport ? 13 : 12.5,
                        fontWeight: 500,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {t.title}
                    </span>
                    <PlatformLogoBadge source={t.source} badgeLabel={modBadge} size={13} />
                    {t.localLosslessMatchId && (
                      <span
                        style={{
                          fontSize: 9.5,
                          padding: '1px 5px',
                          borderRadius: 99,
                          background: 'rgba(var(--mh-accent-rgb), 0.2)',
                          color: 'var(--mh-accent-soft)',
                          flexShrink: 0,
                        }}
                      >
                        本地无损
                      </span>
                    )}
                  </div>
                  <div
                    style={{
                      fontSize: 11,
                      color: 'var(--mh-mist)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      marginTop: 1,
                    }}
                  >
                    {t.artist}
                    {t.album ? ` · ${t.album}` : ''}
                  </div>
                </div>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
                  <button
                    type="button"
                    aria-label="下一首播放"
                    title={isNext ? '已设为下一首播放（点击取消）' : '下一首播放'}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.stopPropagation();
                      void enqueuePlayNext(t.trackId, t.title);
                    }}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: isNext ? 'var(--mh-accent)' : 'var(--mh-mist)',
                      padding: isCompactViewport ? 6 : 4,
                      borderRadius: 6,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                    }}
                  >
                    {isNext ? <Check size={13} /> : <ListPlus size={13} />}
                  </button>
                  <button
                    type="button"
                    aria-label="喜欢"
                    title={isFav ? '取消收藏' : '收藏并加入全部歌曲'}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.stopPropagation();
                      void toggleFavorite(t.trackId, t);
                    }}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: isFav ? 'var(--mh-accent)' : 'var(--mh-mist)',
                      padding: isCompactViewport ? 6 : 4,
                      borderRadius: 6,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                    }}
                  >
                    <FavoriteHeart trackId={t.trackId} active={isFav} size={13} activeColor="var(--mh-accent)" />
                  </button>
                  <Play size={12} color="var(--mh-accent-soft)" style={{ marginLeft: 2 }} />
                </div>
              </div>
            );
          })
        ) : resultsMatchCurrentKey ? (
          <div style={{ padding: '12px 10px', fontSize: 12, color: 'var(--mh-mist)' }}>
            已登录的四大平台暂未匹配到「{trimmed}」，可尝试下方其他搜索途径。
          </div>
        ) : (
          <div style={{ padding: '10px 10px', fontSize: 12, color: 'var(--mh-mist)' }}>
            按回车立即全网搜「{trimmed}」…
          </div>
        )}
      </div>

      {/* Pinned Bottom Section: Other Search Channels (Dynamic Mod Sources + Library Search) */}
      <div
        data-testid="header-quick-search-other-channels"
        style={{
          borderTop: '1px solid rgba(255, 255, 255, 0.1)',
          paddingTop: 7,
          display: 'flex',
          flexDirection: 'column',
          gap: 5,
          flexShrink: 0,
        }}
      >
        <div style={{ fontSize: 10.5, color: 'var(--mh-mist)', padding: '0 4px', letterSpacing: '0.02em' }}>
          其他搜索途径
        </div>

        {activeSourceMods.map((sp, idx) => (
          <button
            key={sp.modId}
            type="button"
            data-testid={idx === 0 ? 'header-quick-search-mod-btn' : `header-quick-search-mod-btn-${sp.modId}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => jumpToModSearch(sp.modId, trimmed)}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: isCompactViewport ? '9px 11px' : '7px 10px',
              borderRadius: 10,
              border: '1px solid rgba(var(--mh-accent-rgb), 0.34)',
              background: 'rgba(var(--mh-accent-rgb), 0.13)',
              color: 'var(--mh-accent-soft)',
              fontSize: 12,
              fontWeight: 500,
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
              <Sparkles size={13} style={{ flexShrink: 0 }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {trimmed ? `在「${sp.modName}」中搜「${trimmed}」` : `前往「${sp.modName}」搜索`}
              </span>
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 10.5, opacity: 0.85, flexShrink: 0 }}>
              Mod 音源 <ArrowRight size={11} />
            </span>
          </button>
        ))}

        <button
          type="button"
          data-testid="header-quick-search-library-btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => jumpToLibrarySearch(trimmed)}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: isCompactViewport ? '8px 11px' : '6px 10px',
            borderRadius: 10,
            border: '1px solid rgba(255, 255, 255, 0.1)',
            background: 'rgba(255, 255, 255, 0.04)',
            color: '#ece6da',
            fontSize: 11.5,
            cursor: 'pointer',
            textAlign: 'left',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
            <Music size={12} style={{ flexShrink: 0, opacity: 0.85 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {trimmed ? `在「全部歌曲」曲库中搜「${trimmed}」` : '前往「全部歌曲」曲库内搜歌'}
            </span>
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 10.5, color: 'var(--mh-mist)', flexShrink: 0 }}>
            本地与歌单 <ArrowRight size={11} />
          </span>
        </button>
      </div>
    </>
  );

  const desktopExpanded = !isCompactViewport && expanded;
  if (showDropdown || showMobileSheet) lastResultsRef.current = renderResultsBody();

  return (
    <div
      ref={rootRef}
      data-testid="header-quick-search"
      className="app-no-drag"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        marginLeft: 2,
        flexShrink: 0,
      }}
    >
      <form
        onSubmit={handleSubmit}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          height: isCompactViewport ? 32 : 34,
          width: desktopExpanded ? 'clamp(225px, 19.5vw, 304px)' : isCompactViewport ? 32 : 34,
          padding: desktopExpanded ? '0 10px 0 11px' : '0',
          justifyContent: desktopExpanded ? 'flex-start' : 'center',
          gap: desktopExpanded ? 7 : 0,
          borderRadius: 999,
          background:
            desktopExpanded || showMobileSheet ? 'rgba(18, 16, 22, 0.76)' : 'rgba(255, 255, 255, 0.045)',
          border:
            desktopExpanded || showMobileSheet
              ? '1px solid rgba(var(--mh-accent-rgb), 0.44)'
              : '1px solid rgba(255, 255, 255, 0.11)',
          boxShadow: desktopExpanded
            ? '0 8px 24px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.12)'
            : 'none',
          backdropFilter: 'blur(12px)',
          WebkitBackdropFilter: 'blur(12px)',
          overflow: 'hidden',
          transition:
            'width 280ms cubic-bezier(0.22, 1, 0.36, 1), background 180ms ease, border-color 180ms ease, padding 220ms ease',
        }}
      >
        <button
          type="button"
          data-testid="header-quick-search-toggle"
          aria-label="全网搜歌"
          title="全网搜歌（已登录四大平台 · 悬停 0.5 秒或点击展开）"
          onClick={() => {
            clearTimers();
            if (isCompactViewport) {
              if (expanded) {
                closeAndReset();
              } else {
                setExpanded(true);
                setFocused(true);
                window.setTimeout(() => inputRef.current?.focus(), 80);
              }
              return;
            }
            if (expanded && trimmed && loggedInFourProviders.length > 0) {
              setFocused(true);
              inputRef.current?.focus();
              void runFourPlatformSearch(trimmed);
              return;
            }
            setExpanded(true);
            window.setTimeout(() => inputRef.current?.focus(), 60);
          }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: desktopExpanded ? 18 : 32,
            height: 32,
            padding: 0,
            border: 'none',
            background: 'transparent',
            color: desktopExpanded || showMobileSheet ? 'var(--mh-accent-soft)' : 'rgba(235, 228, 214, 0.82)',
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          {searching ? <Loader2 size={14} className="mh-spin" /> : <Search size={14} />}
        </button>

        {desktopExpanded && (
          <>
            <input
              ref={inputRef}
              data-testid="header-quick-search-input"
              className="mh-bare-input"
              type="text"
              value={query}
              onFocus={() => setFocused(true)}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  closeAndReset();
                  inputRef.current?.blur();
                }
              }}
              placeholder={
                loggedInFourProviders.length > 0
                  ? `全网搜歌（已登录 ${loggedInFourProviders.length} 平台）…`
                  : '全网搜歌（请先登录四大平台）…'
              }
              style={{
                flex: 1,
                minWidth: 0,
                border: 'none',
                background: 'transparent',
                color: '#fffdf8',
                fontSize: 12.5,
                outline: 'none',
              }}
            />
            {query && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => {
                  clearTimers();
                  controllerRef.current?.invalidate({ clearResults: true });
                  setQuery('');
                  inputRef.current?.focus();
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 2,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--mh-mist)',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                <X size={12} />
              </button>
            )}
          </>
        )}
      </form>

      {dropdown.shouldRender && (
        <div
          data-testid="header-quick-search-results"
          className={`mh-pop-in${dropdown.isExiting ? ' is-exiting' : ''}`}
          style={{
            position: 'absolute',
            top: 'calc(100% + 8px)',
            left: 0,
            width: 'clamp(330px, 28vw, 430px)',
            maxHeight: 440,
            borderRadius: 16,
            padding: 8,
            background: 'rgba(14, 13, 18, 0.94)',
            border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
            boxShadow: '0 18px 46px rgba(0, 0, 0, 0.58)',
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
            zIndex: 110,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            overflow: 'hidden',
          }}
        >
          {lastResultsRef.current}
        </div>
      )}

      {mobileSheet.shouldRender &&
        typeof document !== 'undefined' &&
        createPortal(
          <>
            <div
              aria-hidden="true"
              className={`mh-presence-scrim${mobileSheet.isExiting ? ' is-exiting' : ''}`}
              onClick={() => closeAndReset()}
              style={{
                position: 'fixed',
                inset: 0,
                zIndex: 112,
                background: 'rgba(4, 4, 8, 0.56)',
              }}
            />
            <div
              ref={mobileSheetRef}
              data-testid="header-quick-search-results"
              className={`mh-quick-search-mobile-sheet mh-pop-in${mobileSheet.isExiting ? ' is-exiting' : ''}`}
              style={{
                position: 'fixed',
                top: 'calc(max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px)) + 50px)',
                left: 'calc(10px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
                right: 'calc(10px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px)))',
                maxWidth: 560,
                margin: '0 auto',
                maxHeight:
                  'calc(100dvh - max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px)) - max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px)) - 64px)',
                borderRadius: 18,
                padding: 10,
                background: 'rgba(14, 13, 18, 0.96)',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.42)',
                boxShadow: '0 18px 46px rgba(0, 0, 0, 0.65)',
                zIndex: 114,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                overflow: 'hidden',
                boxSizing: 'border-box',
              }}
            >
              <form
                onSubmit={handleSubmit}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '0 10px',
                  height: 40,
                  borderRadius: 12,
                  background: 'rgba(255, 255, 255, 0.08)',
                  border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                  flexShrink: 0,
                }}
              >
                {searching ? (
                  <Loader2 size={15} className="mh-spin" color="var(--mh-accent-soft)" style={{ flexShrink: 0 }} />
                ) : (
                  <Search size={15} color="var(--mh-accent-soft)" style={{ flexShrink: 0 }} />
                )}
                <input
                  ref={inputRef}
                  data-testid="header-quick-search-input"
                  className="mh-bare-input"
                  type="text"
                  value={query}
                  autoFocus
                  onFocus={() => setFocused(true)}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      closeAndReset();
                    }
                  }}
                  placeholder={
                    loggedInFourProviders.length > 0
                      ? `全网搜歌（已登录 ${loggedInFourProviders.length} 平台）…`
                      : '全网搜歌（请先登录四大平台）…'
                  }
                  style={{
                    flex: 1,
                    minWidth: 0,
                    border: 'none',
                    background: 'transparent',
                    color: '#fffdf8',
                    fontSize: 14,
                    outline: 'none',
                  }}
                />
                {query ? (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => {
                      clearTimers();
                      controllerRef.current?.invalidate({ clearResults: true });
                      setQuery('');
                      inputRef.current?.focus();
                    }}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: 4,
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--mh-mist)',
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    <X size={15} />
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-label="关闭搜索"
                  onClick={() => closeAndReset()}
                  style={{
                    border: 'none',
                    background: 'rgba(255, 255, 255, 0.08)',
                    color: '#ece6da',
                    fontSize: 11.5,
                    padding: '4px 9px',
                    borderRadius: 8,
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                >
                  取消
                </button>
              </form>
              {lastResultsRef.current}
            </div>
          </>,
          document.body
        )}
    </div>
  );
};
