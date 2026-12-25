// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Clock,
  Disc3,
  Heart,
  ImagePlus,
  ListPlus,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { getLocalDateKey, getTimeSlotMood, mergeTracksBySong, type DailyRecommendationItem, type Track } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { LocalTimeWeatherWidget } from '../components/LocalTimeWeatherWidget';
import { PlatformLogoBadge, getTrackModBadgeLabel } from '../components/PlatformBadge';
import { ModSlotHost } from '../mods/ModSlotHost';
import { FavoriteHeart } from '../components/FavoriteHeart';
import { HomeHeroLine } from '../components/HomeHeroLine';
import { openTrackMenu } from '../components/ui/trackMenu';
import { usePlayerStore } from '../stores/usePlayerStore';

type HomeGalleryTab = 'recent' | 'favorites';

function getTodayCalendarParts(): { day: string; monthLabel: string; weekdayLabel: string } {
  const now = new Date();
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return {
    day: String(now.getDate()).padStart(2, '0'),
    monthLabel: `${now.getMonth() + 1}月`,
    weekdayLabel: weekdays[now.getDay()] ?? '',
  };
}

function formatTrackDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '--:--';
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function getTimeOfDayGreeting(): string {
  const hr = new Date().getHours();
  if (hr < 5) return '夜深了';
  if (hr < 9) return '清晨好';
  if (hr < 12) return '上午好';
  if (hr < 14) return '午安';
  if (hr < 18) return '下午好';
  if (hr < 22) return '晚上好';
  return '夜深了';
}

const FALLBACK_ART_GRADIENTS = [
  'radial-gradient(circle at 68% 34%, rgba(230, 195, 122, 0.34), transparent 52%), linear-gradient(155deg, #1b2230 0%, #0d1118 58%, #07080d 100%)',
  'radial-gradient(circle at 32% 28%, rgba(128, 178, 226, 0.30), transparent 54%), linear-gradient(155deg, #161d2b 0%, #0d1019 60%, #07070c 100%)',
  'radial-gradient(circle at 55% 68%, rgba(214, 152, 118, 0.30), transparent 52%), linear-gradient(155deg, #21191d 0%, #120e12 60%, #08070a 100%)',
  'radial-gradient(circle at 50% 24%, rgba(242, 206, 134, 0.36), transparent 56%), linear-gradient(155deg, #231e15 0%, #13100b 62%, #080706 100%)',
  'radial-gradient(circle at 42% 40%, rgba(136, 196, 188, 0.28), transparent 54%), linear-gradient(155deg, #152124 0%, #0b1216 62%, #06090c 100%)',
];

export const HomePage: React.FC = () => {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const currentCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const tracks = usePlayerStore((s) => s.tracks);
  const queueItems = usePlayerStore((s) => s.queueItems);
  const playNextQueueIds = usePlayerStore((s) => s.playNextQueueIds);
  const currentQueueItemId = usePlayerStore((s) => s.currentQueueItemId);
  const recentTracks = usePlayerStore((s) => s.recentTracks);
  const dailyRecommendations = usePlayerStore((s) => s.dailyRecommendations);
  const dailyRecommendationsLoading = usePlayerStore((s) => s.dailyRecommendationsLoading);
  const ready = usePlayerStore((s) => s.ready);
  const profile = usePlayerStore((s) => s.settings.profile);
  const userAvatarUrl = usePlayerStore((s) => s.userAvatarUrl);
  const playing = usePlayerStore((s) => s.playing);

  const navigate = usePlayerStore((s) => s.navigate);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playTrackFromList = usePlayerStore((s) => s.playTrackFromList);
  const enqueuePlayNext = usePlayerStore((s) => s.enqueuePlayNext);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  const loadDailyRecommendations = usePlayerStore((s) => s.loadDailyRecommendations);
  const pickBackgroundImage = usePlayerStore((s) => s.pickBackgroundImage);
  const setWrappedModalOpen = usePlayerStore((s) => s.setWrappedModalOpen);

  const [activeTab, setActiveTab] = useState<HomeGalleryTab>('recent');
  const [isCompactHome, setIsCompactHome] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 900px)').matches
      : false
  );
  const [hoveredCardId, setHoveredCardId] = useState<string | null>(null);
  const [hoveredDailyId, setHoveredDailyId] = useState<string | null>(null);
  const [dailyModalOpen, setDailyModalOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 900px)');
    const onChange = () => setIsCompactHome(mq.matches);
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  const [clockStamp, setClockStamp] = useState<{ dateKey: string; hour: number }>(() => {
    const now = new Date();
    return { dateKey: getLocalDateKey(now), hour: now.getHours() };
  });
  const todayKey = clockStamp.dateKey;
  const [coverUrls, setCoverUrls] = useState<Record<string, string>>({});
  const coverUrlsRef = useRef<Record<string, string>>(coverUrls);
  coverUrlsRef.current = coverUrls;
  const [brokenCoverUrls, setBrokenCoverUrls] = useState<Record<string, boolean>>({});
  const coverProbeAttemptedRef = useRef<Set<string>>(new Set());

  // Track local midnight rollover & time-slot transitions while Home stays mounted (60s + visibility resume)
  useEffect(() => {
    const syncClock = () => {
      const now = new Date();
      const nextDateKey = getLocalDateKey(now);
      const nextHour = now.getHours();
      setClockStamp((prev) =>
        prev.dateKey === nextDateKey && prev.hour === nextHour
          ? prev
          : { dateKey: nextDateKey, hour: nextHour }
      );
    };
    const timer = window.setInterval(syncClock, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncClock();
    };
    document.addEventListener('visibilitychange', onVisibility);
    const onOnline = () => {
      // Clear offline-broken cover cache so album art reloads automatically once Wi-Fi reconnects
      setBrokenCoverUrls((prev) => (Object.keys(prev).length > 0 ? {} : prev));
      const st = usePlayerStore.getState();
      const hasOnlineAccount = st.providerAccounts.some((a) => a.loggedIn && a.provider !== 'navidrome');
      const hasOnlineSource = (st.dailyRecommendations?.sourcesUsed ?? []).some((s) => s !== '港湾曲库');
      if (
        hasOnlineAccount &&
        st.dailyRecommendations &&
        !hasOnlineSource &&
        !st.dailyRecommendationsLoading
      ) {
        void st.loadDailyRecommendations({ forceRefresh: true });
      }
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  // Auto-refresh today's hybrid daily recommendations on midnight rollover or empty->populated library transition
  // An empty answer for the same day and library stays empty: ask again only once, or it would never stop asking
  const dailyAskedRef = useRef('');
  useEffect(() => {
    if (!ready || dailyRecommendationsLoading) return;
    const ask = `${todayKey}|${tracks.length}`;
    if (!dailyRecommendations) {
      if (tracks.length > 0 && dailyAskedRef.current !== ask) {
        dailyAskedRef.current = ask;
        void loadDailyRecommendations();
      }
      return;
    }
    if (dailyAskedRef.current === ask) return;
    if (dailyRecommendations.dateKey !== todayKey) {
      dailyAskedRef.current = ask;
      void loadDailyRecommendations({ forceRefresh: true });
      return;
    }
    if (dailyRecommendations.items.length === 0 && tracks.length > 0) {
      dailyAskedRef.current = ask;
      void loadDailyRecommendations({ forceRefresh: true });
    }
  }, [ready, todayKey, tracks.length, dailyRecommendations, dailyRecommendationsLoading, loadDailyRecommendations]);

  // Register Home modal with App's unified z-index Escape / macOS Cmd+W / Android Back close stack
  // (No rogue capture-phase Escape listener so higher modals like VipTrialAlternativeModal(97) & CommandBar(95) always close first!)
  useEffect(() => {
    const win = window as unknown as { __auruneCloseHomeOverlay?: () => boolean };
    win.__auruneCloseHomeOverlay = () => {
      if (!dailyModalOpen) return false;
      setDailyModalOpen(false);
      return true;
    };
    return () => {
      delete win.__auruneCloseHomeOverlay;
    };
  }, [dailyModalOpen]);

  const enterListening = async () => {
    navigate('stage');
    if ((currentTrack || tracks.length > 0) && !playing) {
      await togglePlay();
    }
  };

  const galleryLimit = isCompactHome ? 5 : 3;
  const dailyLimit = isCompactHome ? 5 : 4;

  const recentGallery = useMemo<Track[]>(() => {
    const ordered: Track[] = [];
    const seen = new Set<string>();
    const pushIfNew = (t: Track | null | undefined) => {
      if (!t || seen.has(t.trackId)) return;
      seen.add(t.trackId);
      ordered.push(t);
    };
    pushIfNew(currentTrack);
    for (const t of recentTracks) pushIfNew(t);
    for (const t of tracks) {
      if (ordered.length >= galleryLimit) break;
      pushIfNew(t);
    }
    return ordered.slice(0, galleryLimit);
  }, [currentTrack, recentTracks, tracks, galleryLimit]);

  const favoriteTracks = useMemo<Track[]>(() => tracks.filter((t) => t.isFavorite), [tracks]);
  const favoriteGallery = useMemo<Track[]>(() => favoriteTracks.slice(0, galleryLimit), [favoriteTracks, galleryLimit]);

  const dailyItems = useMemo<DailyRecommendationItem[]>(
    () => dailyRecommendations?.items ?? [],
    [dailyRecommendations]
  );
  const dailyRibbonItems = useMemo<DailyRecommendationItem[]>(() => dailyItems.slice(0, dailyLimit), [dailyItems, dailyLimit]);
  const dailyTracks = useMemo<Track[]>(() => dailyItems.map((i) => i.track), [dailyItems]);
  const dailyTrackIds = useMemo<string[]>(() => dailyTracks.map((t) => t.trackId), [dailyTracks]);

  const visibleGalleryTracks = activeTab === 'favorites' ? favoriteGallery : recentGallery;
  const tracksNeedingCovers = useMemo<Track[]>(() => {
    const map = new Map<string, Track>();
    if (activeTab === 'recent' || activeTab === 'favorites') {
      for (const t of visibleGalleryTracks) map.set(t.trackId, t);
    }
    const dailyVisible = dailyModalOpen ? dailyItems : dailyRibbonItems;
    for (const item of dailyVisible) map.set(item.track.trackId, item.track);
    return Array.from(map.values());
  }, [activeTab, visibleGalleryTracks, dailyModalOpen, dailyItems, dailyRibbonItems]);

  const coverCacheId = (t: Track) => `${t.trackId}::${t.coverCacheKey ?? ''}`;

  // Resolve real cached cover URLs for visible gallery + daily recommendation cards
  // Keyed by `trackId::coverCacheKey` so newly synced covers automatically invalidate stale/broken entries!
  useEffect(() => {
    if (tracksNeedingCovers.length === 0) return;
    let cancelled = false;
    void Promise.all(
      tracksNeedingCovers.map(async (t) => {
        const entryKey = coverCacheId(t);
        if (currentTrack?.trackId === t.trackId && currentCoverUrl) {
          return [entryKey, currentCoverUrl] as const;
        }
        const existingCover = coverUrlsRef.current[entryKey];
        if (existingCover) {
          return [entryKey, existingCover] as const;
        }
        let cacheKey = t.coverCacheKey;
        if (!cacheKey && t.source === 'local' && !coverProbeAttemptedRef.current.has(t.trackId)) {
          coverProbeAttemptedRef.current.add(t.trackId);
          try {
            const hydrated = await window.meloharbor.libraryEnsureTrackCover(t.trackId);
            cacheKey = hydrated?.coverCacheKey ?? null;
          } catch {
            // Non-fatal fallback to obsidian-gold art
          }
        }
        if (!cacheKey) return null;
        const trimmedKey = cacheKey.trim();
        if (/^(?:javascript|vbscript|data:text\/html|data:image\/svg)/i.test(trimmedKey)) {
          return null;
        }
        // Always route through bridge `toLocalMediaUrl` so Android wraps https:// covers via OkHttp loopback image proxy
        // (while Desktop/Web pass https:// through immediately with zero extra overhead!)
        try {
          const url = await window.meloharbor.toLocalMediaUrl(trimmedKey);
          return url ? ([entryKey, url] as const) : null;
        } catch {
          return /^https?:\/\//i.test(trimmedKey) ? ([entryKey, trimmedKey] as const) : null;
        }
      })
    ).then((pairs) => {
      if (cancelled) return;
      const updates: Record<string, string> = {};
      for (const p of pairs) {
        if (p && p[1] && coverUrlsRef.current[p[0]] !== p[1]) {
          updates[p[0]] = p[1];
        }
      }
      if (Object.keys(updates).length > 0) {
        setCoverUrls((prev) => {
          const merged = { ...prev, ...updates };
          const keys = Object.keys(merged);
          if (keys.length <= 160) return merged;
          // Bound session cover cache cleanly: retain all currently visible keys + newest entries
          const activeKeys = new Set(tracksNeedingCovers.map(coverCacheId));
          const pruned: Record<string, string> = {};
          for (const k of keys.slice(-120)) pruned[k] = merged[k];
          for (const k of activeKeys) {
            if (merged[k]) pruned[k] = merged[k];
          }
          return pruned;
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [tracksNeedingCovers, currentTrack, currentCoverUrl]);

  const galleryTabs: Array<{ id: HomeGalleryTab; label: string }> = [
    { id: 'recent', label: '最近播放' },
    { id: 'favorites', label: '我的喜欢' },
  ];

  const mergedGalleryPool = useMemo(
    () => mergeTracksBySong(activeTab === 'favorites' ? favoriteTracks : tracks),
    [activeTab, favoriteTracks, tracks]
  );
  const buildHomePlayOrder = (clickedTrack: Track): string[] => {
    const ids: string[] = [];
    let matched = false;
    for (const entry of mergedGalleryPool) {
      if (
        entry.primary.trackId === clickedTrack.trackId ||
        entry.variants.some((v) => v.trackId === clickedTrack.trackId)
      ) {
        ids.push(clickedTrack.trackId);
        matched = true;
      } else {
        ids.push(entry.primary.trackId);
      }
    }
    return matched ? ids : [clickedTrack.trackId, ...ids];
  };
  const cal = getTodayCalendarParts();

  const playDailyTrack = (track: Track, goToStage: boolean) => {
    // If clicking the already-playing daily track from the ribbon, smoothly enter 3D Stage instead of restarting at 0:00!
    if (goToStage && currentTrack?.trackId === track.trackId && playing) {
      navigate('stage');
      return;
    }
    const ids = dailyTrackIds.length > 0 ? dailyTrackIds : [track.trackId];
    const hints = dailyTracks.length > 0 ? dailyTracks : [track];
    void playTrackFromList(ids, track.trackId, 'manual', goToStage, hints);
  };

  return (
    <div
      data-testid="home-page"
      className="mh-home-page"
      style={{
        width: '100%',
        height: '100%',
        maxWidth: 'min(1880px, 92vw)',
        margin: '0 auto',
        padding: '4px clamp(12px, 2vw, 32px) clamp(10px, 1.2vh, 18px)',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: 'clamp(8px, 1vh, 14px)',
        overflowY: 'auto',
        overflowX: 'hidden',
        scrollbarWidth: 'none',
        pointerEvents: 'auto',
      }}
    >
      {/* Top 3-Column Status Band: Left Greeting (enlarged) · Center Live Clock (enlarged) · Right Weather + Multi-Day Forecast */}
      <div
        className="mh-home-top-bar"
        style={{
          width: '100%',
          display: 'grid',
          gridTemplateColumns: '1fr auto 1fr',
          alignItems: 'center',
          gap: 'clamp(10px, 1.2vw, 20px)',
          paddingTop: 'clamp(10px, 2.2vh, 42px)',
          flexShrink: 0,
          pointerEvents: 'none',
          zIndex: 20,
        }}
      >
        {/* Top-Left: Enlarged Personal Greeting Badge */}
        <div style={{ justifySelf: 'start', minWidth: 0, maxWidth: '100%', pointerEvents: 'auto' }}>
          <div
            data-testid="home-profile-greeting"
            className="mh-home-status-pill"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 'clamp(9px, 0.8vw, 13px)',
              padding: 'clamp(7px, 0.55vw, 10px) clamp(16px, 1.3vw, 24px) clamp(7px, 0.55vw, 10px) clamp(10px, 0.8vw, 14px)',
              borderRadius: 999,
              background: 'rgba(10, 9, 13, 0.36)',
              backdropFilter: 'blur(14px)',
              WebkitBackdropFilter: 'blur(14px)',
              border: '1px solid rgba(255, 255, 255, 0.11)',
              boxShadow: '0 10px 28px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.1)',
              color: 'rgba(255, 250, 240, 0.96)',
              fontSize: 'clamp(15.5px, 1.2vw, 22px)',
              fontWeight: 500,
              letterSpacing: 0.3,
              textShadow: '0 2px 14px rgba(0, 0, 0, 0.72)',
              maxWidth: '100%',
            }}
          >
            {userAvatarUrl && (
              <img
                src={userAvatarUrl}
                alt={profile?.nickname || '头像'}
                style={{
                  width: 'clamp(26px, 1.9vw, 36px)',
                  height: 'clamp(26px, 1.9vw, 36px)',
                  borderRadius: '50%',
                  objectFit: 'cover',
                  display: 'block',
                  flexShrink: 0,
                  border: '1.5px solid rgba(var(--mh-accent-rgb), 0.45)',
                }}
              />
            )}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {getTimeOfDayGreeting()}，{profile?.nickname || '星港旅人'}
              {profile?.signature ? ` · ${profile.signature}` : ''}
            </span>
          </div>
        </div>

        {/* Top-Center: Centered Slightly Larger Live Clock */}
        <div style={{ justifySelf: 'center', pointerEvents: 'auto' }}>
          <LocalTimeWeatherWidget variant="clock" />
        </div>

        {/* Top-Right: Enlarged Weather Capsule + Collapsible Multi-Day Forecast */}
        <div style={{ justifySelf: 'end', pointerEvents: 'auto' }}>
          <LocalTimeWeatherWidget variant="weather" />
        </div>
      </div>

      {/* Middle Zone: Gracefully Centered Hero with Balanced Breathing Room */}
      <div
        className="mh-home-hero"
        style={{
          flex: '1 0 auto',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          paddingTop: 'clamp(4px, 0.8vh, 14px)',
          paddingBottom: 'clamp(6px, 1.2vh, 18px)',
          pointerEvents: 'none',
        }}
      >
        <div
          className="mh-home-hero-inner"
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            maxWidth: 'min(980px, 90vw)',
            pointerEvents: 'auto',
          }}
        >
          {currentTrack ? (
            <div className="mh-hero-now">
              <button
                type="button"
                data-testid="home-hero-cover"
                className={`mh-hero-art${playing ? ' is-playing' : ''}`}
                onClick={() => void togglePlay()}
                title={playing ? '暂停 (Space)' : '播放 (Space)'}
                aria-label={playing ? '暂停' : '播放'}
              >
                {currentCoverUrl && !brokenCoverUrls[currentCoverUrl] ? (
                  <img
                    key={currentCoverUrl}
                    src={currentCoverUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    onError={() => setBrokenCoverUrls((prev) => ({ ...prev, [currentCoverUrl]: true }))}
                  />
                ) : (
                  <Disc3 size={44} color="var(--mh-accent)" strokeWidth={1.2} />
                )}
                <span className="mh-hero-art-mark">
                  {playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
                </span>
              </button>
              <div key={currentTrack.trackId} className="mh-hero-text">
                <h1
                  data-testid="home-hero-title"
                  className="mh-hero-song"
                  data-long={currentTrack.title.length > 22 ? 'very' : currentTrack.title.length > 10 ? 'yes' : undefined}
                >
                  {currentTrack.title}
                </h1>
                <div className="mh-home-hero-subtitle">{currentTrack.artist}</div>
                <HomeHeroLine />
              </div>
            </div>
          ) : (
            <>
              <h1 data-testid="home-hero-title" className="mh-hero-brand">
                Aurune
              </h1>
              <div className="mh-home-hero-subtitle">导入一首歌，从这里开始听</div>
            </>
          )}

          {/* Symmetrical 3-Action Pill Row: 背景图 · [进入 3D 空间舞台] · 年鉴 */}
          <div className="mh-home-actions" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 'clamp(14px, 1.45vw, 24px)' }}>
            <button
              type="button"
              data-testid="home-import-bg-btn"
              className="mh-btn"
              style={{
                padding: 'clamp(10px, 0.8vw, 14px) clamp(18px, 1.45vw, 26px)',
                fontSize: 'clamp(13px, 0.94vw, 16.5px)',
                borderRadius: 999,
                background: 'rgba(18, 16, 20, 0.58)',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
                color: 'rgba(248, 242, 232, 0.92)',
              }}
              onClick={() => void pickBackgroundImage()}
              title="导入自己的图片或视频作为空间背景"
            >
              <ImagePlus size={15} color="var(--mh-accent)" /> 背景图
            </button>

            <button
              type="button"
              data-testid="home-enter-stage-btn"
              className="mh-btn mh-btn-gold"
              style={{
                padding: 'clamp(11px, 0.86vw, 15px) clamp(28px, 2.2vw, 42px)',
                fontSize: 'clamp(14.5px, 1.04vw, 18.5px)',
                fontWeight: 600,
                borderRadius: 999,
                boxShadow: '0 8px 28px rgba(var(--mh-accent-rgb), 0.30)',
              }}
              onClick={() => void enterListening()}
            >
              <Play size={16} fill="#0b0906" /> 进入 3D 空间舞台
            </button>

            <button
              type="button"
              data-testid="open-wrapped-btn"
              className="mh-btn"
              style={{
                padding: 'clamp(10px, 0.8vw, 14px) clamp(18px, 1.45vw, 26px)',
                fontSize: 'clamp(13px, 0.94vw, 16.5px)',
                borderRadius: 999,
                background: 'rgba(18, 16, 20, 0.58)',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
                color: 'rgba(248, 242, 232, 0.92)',
              }}
              onClick={() => setWrappedModalOpen(true)}
              title="打开港湾时光年鉴"
            >
              <Clock size={15} color="var(--mh-accent)" /> 年鉴
            </button>
          </div>
          <ModSlotHost slot="home.widget" style={{ marginTop: 18, maxWidth: 420, pointerEvents: 'auto' }} />
        </div>
      </div>

      {/* Lower Split Row: Left 50% (最近播放 / 我的喜欢) + Right 50% (今日推荐) — Balanced Side-by-Side Dock */}
      <div
        data-testid="home-lower-row"
        className="mh-home-lower-row"
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
          gap: 'clamp(12px, 1.3vw, 20px)',
          alignItems: 'stretch',
          flexShrink: 0,
          width: '100%',
        }}
      >
        {/* Left Half (50%): Recent / Favorites Cover Gallery */}
        <MeloGlass
          className="mh-home-gallery-panel"
          style={{
            padding: 'clamp(12px, 1vw, 15px) clamp(14px, 1.25vw, 20px) clamp(13px, 1.05vw, 16px)',
            borderRadius: 20,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            pointerEvents: 'auto',
            background: 'linear-gradient(180deg, rgba(16, 15, 19, 0.62) 0%, rgba(10, 9, 13, 0.74) 100%)',
          }}
        >
          {/* Slim 2-Tab Header Row (最近播放 / 我的喜欢) */}
          <div
            className="mh-home-tab-bar"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              height: 45,
              boxSizing: 'border-box',
              borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
              paddingBottom: 10,
              marginBottom: 'clamp(10px, 0.9vw, 14px)',
              flexShrink: 0,
            }}
          >
            <div className="mh-home-tab-list" style={{ display: 'flex', alignItems: 'center', height: '100%', gap: 'clamp(18px, 1.6vw, 28px)' }}>
              {galleryTabs.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={`home-gallery-tab-${tab.id}`}
                    onClick={() => setActiveTab(tab.id)}
                    style={{
                      position: 'relative',
                      height: '100%',
                      display: 'inline-flex',
                      alignItems: 'center',
                      border: 'none',
                      background: 'transparent',
                      padding: '0 2px',
                      fontSize: 'clamp(13.5px, 0.96vw, 16.5px)',
                      fontWeight: active ? 600 : 400,
                      color: active ? '#fffdf8' : 'rgba(218, 210, 198, 0.64)',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                      transition: 'color 180ms ease',
                    }}
                  >
                    {tab.label}
                    {tab.id === 'favorites' && favoriteTracks.length > 0 && (
                      <span style={{ marginLeft: 5, fontSize: 'clamp(11px, 0.78vw, 13.5px)', color: 'var(--mh-accent)', opacity: 0.88 }}>
                        {favoriteTracks.length}
                      </span>
                    )}
                    {active && (
                      <span
                        className={`mh-tab-line is-from-${tab.id === 'favorites' ? 'left' : 'right'}`}
                        style={{
                          position: 'absolute',
                          left: 0,
                          right: 0,
                          bottom: -11,
                          height: 2,
                          borderRadius: 99,
                          background: 'linear-gradient(90deg, var(--mh-accent), var(--mh-accent-soft))',
                          boxShadow: '0 0 10px rgba(var(--mh-accent-rgb), 0.7)',
                        }}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className="mh-btn mh-btn-ghost"
              style={{
                padding: '3px 7px',
                fontSize: 'clamp(11.5px, 0.82vw, 14px)',
                color: 'rgba(226, 218, 206, 0.76)',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
              onClick={() => navigate('library')}
            >
              查看全部 ({tracks.length}) ›
            </button>
          </div>

          {/* Equal-Height Cover Gallery Body (3 Spacious Cards on Desktop / 5 Swipeable on Mobile) */}
          <div
            key={activeTab}
            className="mh-home-gallery-body mh-tab-fade-in"
            style={{
              flex: 1,
              height: 'clamp(146px, 17.5vh, 196px)',
              minHeight: 146,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
            }}
          >
            {visibleGalleryTracks.length === 0 ? (
              <div
                style={{
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 9,
                  color: 'var(--mh-mist)',
                  fontSize: 12.5,
                  textAlign: 'center',
                }}
              >
                <Heart size={20} color="var(--mh-accent)" opacity={0.72} />
                <span>
                  {activeTab === 'favorites'
                    ? '还没有收藏喜欢的曲目，去曲库点亮红心吧'
                    : '曲库为空，点击前往导入本地音乐或连接平台'}
                </span>
                <button
                  type="button"
                  className="mh-btn"
                  style={{ padding: '5px 15px', fontSize: 12, borderRadius: 999 }}
                  onClick={() => navigate('library')}
                >
                  前往曲库
                </button>
              </div>
            ) : (
              <div
                data-testid="home-cover-gallery"
                style={{
                  height: '100%',
                  minHeight: 0,
                  display: 'grid',
                  gridTemplateColumns: `repeat(${Math.min(3, Math.max(1, visibleGalleryTracks.length))}, minmax(0, 1fr))`,
                  gridTemplateRows: 'minmax(0, 1fr)',
                  gap: 'clamp(9px, 0.95vw, 14px)',
                }}
              >
                {visibleGalleryTracks.map((t, idx) => {
                  const isCurrent = currentTrack?.trackId === t.trackId;
                  const isHovered = hoveredCardId === t.trackId;
                  const qid = playNextQueueIds[t.trackId];
                  const isNext = Boolean(
                    qid && qid !== currentQueueItemId && queueItems.some((q) => q.queueItemId === qid)
                  );
                  const rawCoverSrc =
                    (isCurrent && currentCoverUrl) || coverUrls[coverCacheId(t)] || null;
                  const coverSrc = rawCoverSrc && !brokenCoverUrls[rawCoverSrc] ? rawCoverSrc : null;
                  return (
                    <div
                      key={t.trackId}
                      data-testid={`home-gallery-card-${idx}`}
                      onMouseEnter={() => setHoveredCardId(t.trackId)}
                      onMouseLeave={() => setHoveredCardId((cur) => (cur === t.trackId ? null : cur))}
                      onClick={() => {
                        // Deduplicated multi-platform queue order matching 「全部歌曲」, anchored at the exact clicked track!
                        const listIds = buildHomePlayOrder(t);
                        void playTrackFromList(listIds, t.trackId, 'manual', true, [t]);
                      }}
                      onContextMenu={(e) =>
                        !isCompactHome &&
                        openTrackMenu(e, t, {
                          onPlay: () => void playTrackFromList(buildHomePlayOrder(t), t.trackId, 'manual', false, [t]),
                        })
                      }
                      style={{
                        position: 'relative',
                        padding: 8,
                        borderRadius: 14,
                        height: '100%',
                        minHeight: 0,
                        display: 'flex',
                        flexDirection: 'column',
                        background: isCurrent
                          ? 'linear-gradient(160deg, rgba(var(--mh-accent-rgb), 0.16), rgba(14, 13, 17, 0.72))'
                          : isHovered
                            ? 'rgba(255, 255, 255, 0.06)'
                            : 'rgba(255, 255, 255, 0.028)',
                        border: isCurrent
                          ? '1px solid rgba(var(--mh-accent-rgb), 0.72)'
                          : isHovered
                            ? '1px solid rgba(var(--mh-accent-rgb), 0.36)'
                            : '1px solid rgba(255, 255, 255, 0.09)',
                        boxShadow: isCurrent
                          ? '0 10px 26px rgba(0, 0, 0, 0.44), 0 0 20px rgba(var(--mh-accent-rgb), 0.18)'
                          : '0 6px 16px rgba(0, 0, 0, 0.24)',
                        transform: isCurrent || isHovered ? 'translateY(-2px)' : 'translateY(0)',
                        transition: 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1), border-color 180ms ease, box-shadow 200ms ease, background 180ms ease',
                        cursor: 'pointer',
                      }}
                    >
                      {/* Album Artwork Container */}
                      <div
                        style={{
                          position: 'relative',
                          width: '100%',
                          flex: 1,
                          minHeight: 0,
                          borderRadius: 10,
                          overflow: 'hidden',
                          background: FALLBACK_ART_GRADIENTS[idx % FALLBACK_ART_GRADIENTS.length],
                          marginBottom: 7,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {coverSrc ? (
                          <img
                            src={coverSrc}
                            alt={t.title}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setBrokenCoverUrls((prev) =>
                                prev[coverSrc] ? prev : { ...prev, [coverSrc]: true }
                              )
                            }
                            style={{
                              width: '100%',
                              height: '100%',
                              objectFit: 'cover',
                              display: 'block',
                              transform: isHovered ? 'scale(1.04)' : 'scale(1)',
                              transition: 'transform 320ms cubic-bezier(0.22, 1, 0.36, 1)',
                            }}
                          />
                        ) : (
                          <div
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              gap: 4,
                              opacity: 0.76,
                            }}
                          >
                            <Disc3 size={26} color="var(--mh-accent)" strokeWidth={1.5} />
                          </div>
                        )}

                        {/* Subtle Play Overlay on Hover */}
                        <div
                          style={{
                            position: 'absolute',
                            right: 6,
                            bottom: 6,
                            width: 26,
                            height: 26,
                            borderRadius: '50%',
                            background: isCurrent
                              ? 'var(--mh-accent)'
                              : 'rgba(12, 11, 15, 0.76)',
                            border: '1px solid rgba(var(--mh-accent-rgb), 0.55)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            opacity: isCurrent || isHovered ? 1 : 0,
                            transform: isCurrent || isHovered ? 'scale(1)' : 'scale(0.86)',
                            transition: 'opacity 180ms ease, transform 180ms ease',
                          }}
                        >
                          <Play size={11} fill={isCurrent ? '#0b0906' : '#fffdf8'} color={isCurrent ? '#0b0906' : '#fffdf8'} />
                        </div>

                        {/* Quick Play-Next Toggle Button */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void enqueuePlayNext(t.trackId, t.title);
                          }}
                          title={isNext ? '已设为下一首播放（点击取消）' : '下一首播放'}
                          style={{
                            position: 'absolute',
                            top: 5,
                            right: 5,
                            width: 23,
                            height: 23,
                            borderRadius: 7,
                            border: isNext
                              ? '1px solid rgba(var(--mh-accent-rgb), 0.75)'
                              : '1px solid rgba(255, 255, 255, 0.16)',
                            background: isNext ? 'rgba(20, 17, 12, 0.88)' : 'rgba(10, 10, 14, 0.66)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            opacity: isNext || isHovered ? 1 : 0,
                            pointerEvents: isNext || isHovered ? 'auto' : 'none',
                            transition: 'opacity 160ms ease',
                          }}
                        >
                          {isNext ? (
                            <Check size={11.5} color="var(--mh-accent)" />
                          ) : (
                            <ListPlus size={11.5} color="#fffdf8" />
                          )}
                        </button>
                      </div>

                      {/* Track Title + Platform Micro-Badge */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 4,
                          fontSize: 'clamp(12.5px, 0.9vw, 15px)',
                          fontWeight: 600,
                          color: isCurrent ? 'var(--mh-accent-soft)' : '#fffdf8',
                          lineHeight: 1.3,
                        }}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                          {t.title}
                        </span>
                        <PlatformLogoBadge source={t.source} badgeLabel={getTrackModBadgeLabel(t)} size={12.5} />
                      </div>
                      <div
                        style={{
                          fontSize: 'clamp(10.5px, 0.76vw, 13px)',
                          color: 'rgba(210, 202, 190, 0.66)',
                          marginTop: 2,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {t.artist}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </MeloGlass>

        {/* Right Half (50%): Hybrid Daily Recommendations (Online Platforms + Library Gems, Offline-Safe) */}
        <MeloGlass
          data-testid="home-daily-recommend-card"
          className="mh-home-daily-card"
          style={{
            padding: 'clamp(12px, 1vw, 15px) clamp(14px, 1.25vw, 20px) clamp(13px, 1.05vw, 16px)',
            borderRadius: 20,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            pointerEvents: 'auto',
            background:
              'radial-gradient(ellipse 75% 130% at 10% 0%, rgba(var(--mh-accent-rgb), 0.14) 0%, rgba(16, 15, 19, 0.64) 55%, rgba(10, 9, 13, 0.78) 100%)',
            border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
          }}
        >
          {/* Header Row: Date Emblem + Title/Subtitle + Compact Action Pills (aligned with left tab bar!) */}
          <div
            className="mh-home-daily-header"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              height: 45,
              boxSizing: 'border-box',
              borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
              paddingBottom: 10,
              marginBottom: 'clamp(10px, 0.9vw, 14px)',
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, flex: '1 1 0%' }}>
              {/* Obsidian-Gold Date Calendar Emblem */}
              <button
                type="button"
                onClick={() => dailyItems.length > 0 && setDailyModalOpen(true)}
                title="查看今日推荐完整歌单"
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  flexShrink: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: 'linear-gradient(155deg, rgba(var(--mh-accent-rgb), 0.26), rgba(14, 12, 10, 0.82))',
                  border: '1px solid rgba(var(--mh-accent-rgb), 0.54)',
                  boxShadow: '0 4px 12px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.14)',
                  cursor: dailyItems.length > 0 ? 'pointer' : 'default',
                  padding: 0,
                  lineHeight: 1,
                }}
              >
                <span style={{ fontSize: 8, color: 'rgba(255, 244, 222, 0.84)', letterSpacing: 0.3 }}>
                  {cal.monthLabel}·{cal.weekdayLabel.replace('周', '')}
                </span>
                <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--mh-accent)', marginTop: 1 }}>
                  {cal.day}
                </span>
              </button>

              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                  <span style={{ fontSize: 'clamp(13.5px, 0.96vw, 16.5px)', fontWeight: 600, color: '#fffdf8', letterSpacing: 0.25, flexShrink: 0 }}>
                    今日推荐
                  </span>
                  <Sparkles size={12} color="var(--mh-accent)" style={{ flexShrink: 0 }} />
                  <span
                    style={{
                      fontSize: 10,
                      padding: '1px 6px',
                      borderRadius: 999,
                      background: 'rgba(var(--mh-accent-rgb), 0.16)',
                      border: '1px solid rgba(var(--mh-accent-rgb), 0.34)',
                      color: 'var(--mh-accent-soft)',
                      whiteSpace: 'nowrap',
                      minWidth: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {getTimeSlotMood(clockStamp.hour).tagline || dailyRecommendations?.greetingTitle || '每日精选'}
                  </span>
                </div>
                <div
                  style={{
                    fontSize: 'clamp(10.5px, 0.72vw, 12px)',
                    color: 'rgba(220, 212, 198, 0.68)',
                    marginTop: 1,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {dailyRecommendationsLoading && dailyItems.length === 0
                    ? '正在融合已登录平台每日推荐与港湾曲库宝藏…'
                    : dailyRecommendations?.subtitle || '导入本地音乐或登录音乐平台，开启您的专属每日推荐'}
                </div>
              </div>
            </div>

            {/* Right Pill Controls */}
            <div className="mh-home-daily-actions" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
              {dailyItems.length > 0 && (
                <button
                  type="button"
                  data-testid="home-daily-play-all-btn"
                  className="mh-btn mh-btn-gold"
                  style={{
                    padding: '4px 10px',
                    fontSize: 11.5,
                    fontWeight: 600,
                    borderRadius: 999,
                    whiteSpace: 'nowrap',
                  }}
                  onClick={() => playDailyTrack(dailyItems[0].track, true)}
                >
                  <Play size={10.5} fill="#0b0906" /> 播放全部
                </button>
              )}
              <button
                type="button"
                data-testid="home-daily-refresh-btn"
                className="mh-btn mh-btn-ghost"
                disabled={dailyRecommendationsLoading}
                style={{
                  padding: '4px 9px',
                  fontSize: 11.5,
                  borderRadius: 999,
                  border: '1px solid rgba(255, 255, 255, 0.12)',
                  color: 'rgba(244, 236, 224, 0.86)',
                  whiteSpace: 'nowrap',
                }}
                onClick={() => void loadDailyRecommendations({ nextBatch: true })}
                title="换一批今日推荐"
              >
                <RefreshCw
                  size={11}
                  color="var(--mh-accent)"
                  className={dailyRecommendationsLoading ? 'mh-spin' : undefined}
                />{' '}
                换一批
              </button>
              {dailyItems.length > 0 && (
                <button
                  type="button"
                  data-testid="home-daily-expand-btn"
                  className="mh-btn mh-btn-ghost"
                  style={{
                    padding: '4px 6px',
                    fontSize: 11.5,
                    color: 'rgba(226, 218, 206, 0.78)',
                    whiteSpace: 'nowrap',
                  }}
                  onClick={() => setDailyModalOpen(true)}
                >
                  全部 {dailyItems.length} 首 ›
                </button>
              )}
            </div>
          </div>

          {/* Equal-Height Daily Body (Symmetrical 2x2 Grid on Desktop / 5 Swipeable on Mobile) */}
          <div
            className="mh-home-daily-body"
            style={{
              flex: 1,
              height: 'clamp(146px, 17.5vh, 196px)',
              minHeight: 146,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
            }}
          >
            {dailyRecommendationsLoading && dailyRibbonItems.length === 0 ? (
              <div className="mh-daily-ghost" role="status" aria-label="正在为您采撷今日专属歌单…">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} style={{ '--i': i } as React.CSSProperties}>
                    <i />
                    <span />
                  </div>
                ))}
              </div>
            ) : dailyRibbonItems.length === 0 ? (
              <div
                style={{
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 9,
                  color: 'var(--mh-mist)',
                  fontSize: 12.5,
                  textAlign: 'center',
                }}
              >
                <span>曲库暂无可推荐曲目，导入本地音乐或登录音乐平台后自动生成每日精选</span>
                <button
                  type="button"
                  className="mh-btn"
                  style={{ padding: '5px 15px', fontSize: 12, borderRadius: 999, flexShrink: 0 }}
                  onClick={() => navigate('library')}
                >
                  前往曲库
                </button>
              </div>
            ) : (
              <div
                data-testid="home-daily-ribbon"
                className="mh-home-daily-ribbon"
                style={{
                  height: '100%',
                  minHeight: 0,
                  display: 'grid',
                  gridTemplateColumns:
                    dailyRibbonItems.length === 1
                      ? 'minmax(0, 1fr)'
                      : 'repeat(2, minmax(0, 1fr))',
                  gridAutoRows: 'minmax(0, 1fr)',
                  gap: 'clamp(8px, 0.8vw, 11px)',
                }}
              >
                {dailyRibbonItems.map((item, idx) => {
                  const t = item.track;
                  const isCurrent = currentTrack?.trackId === t.trackId;
                  const isHovered = hoveredDailyId === t.trackId;
                  const rawCoverSrc = (isCurrent && currentCoverUrl) || coverUrls[coverCacheId(t)] || null;
                  const coverSrc = rawCoverSrc && !brokenCoverUrls[rawCoverSrc] ? rawCoverSrc : null;
                  return (
                    <div
                      key={t.trackId}
                      data-testid={`home-daily-item-${idx}`}
                      data-current={isCurrent ? 'true' : undefined}
                      aria-current={isCurrent ? 'true' : undefined}
                      className="mh-home-daily-item"
                      role="button"
                      tabIndex={0}
                      onMouseEnter={() => setHoveredDailyId(t.trackId)}
                      onMouseLeave={() => setHoveredDailyId((cur) => (cur === t.trackId ? null : cur))}
                      onClick={() => playDailyTrack(t, true)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          playDailyTrack(t, true);
                        }
                      }}
                      style={{
                        position: 'relative',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 9,
                        padding: '6px 9px',
                        borderRadius: 13,
                        height: '100%',
                        minHeight: 0,
                        background: isCurrent
                          ? 'linear-gradient(135deg, rgba(var(--mh-accent-rgb), 0.2), rgba(14, 13, 17, 0.78))'
                          : isHovered
                            ? 'rgba(255, 255, 255, 0.075)'
                            : 'rgba(255, 255, 255, 0.035)',
                        border: isCurrent
                          ? '1px solid rgba(var(--mh-accent-rgb), 0.72)'
                          : isHovered
                            ? '1px solid rgba(var(--mh-accent-rgb), 0.36)'
                            : '1px solid rgba(255, 255, 255, 0.08)',
                        cursor: 'pointer',
                        minWidth: 0,
                        transition: 'background 180ms ease, border-color 180ms ease, transform 180ms ease',
                        transform: isHovered ? 'translateY(-1px)' : 'translateY(0)',
                      }}
                    >
                      {/* Square Thumbnail */}
                      <div
                        style={{
                          position: 'relative',
                          width: 44,
                          height: 44,
                          borderRadius: 9,
                          overflow: 'hidden',
                          flexShrink: 0,
                          background: FALLBACK_ART_GRADIENTS[(idx + 2) % FALLBACK_ART_GRADIENTS.length],
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {coverSrc ? (
                          <img
                            src={coverSrc}
                            alt={t.title}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setBrokenCoverUrls((prev) =>
                                prev[coverSrc] ? prev : { ...prev, [coverSrc]: true }
                              )
                            }
                            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                          />
                        ) : (
                          <Disc3 size={19} color="var(--mh-accent)" strokeWidth={1.6} />
                        )}
                        <div
                          style={{
                            position: 'absolute',
                            inset: 0,
                            background: 'rgba(8, 7, 11, 0.45)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            opacity: isCurrent || isHovered ? 1 : 0,
                            transition: 'opacity 160ms ease',
                          }}
                        >
                          <Play
                            size={13}
                            fill={isCurrent ? 'var(--mh-accent)' : '#fffdf8'}
                            color={isCurrent ? 'var(--mh-accent)' : '#fffdf8'}
                          />
                        </div>
                      </div>

                      {/* Metadata + Reason Pill */}
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 4,
                            fontSize: 12.5,
                            fontWeight: 600,
                            color: isCurrent ? 'var(--mh-accent-soft)' : '#fffdf8',
                            lineHeight: 1.25,
                          }}
                        >
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                            {t.title}
                          </span>
                          <PlatformLogoBadge source={t.source} badgeLabel={getTrackModBadgeLabel(t)} size={12} />
                        </div>
                        <div
                          style={{
                            fontSize: 11,
                            color: 'rgba(212, 204, 192, 0.68)',
                            marginTop: 1.5,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {t.artist}
                        </div>
                        <div style={{ marginTop: 2.5, display: 'flex', alignItems: 'center', gap: 4 }}>
                          <span
                            style={{
                              fontSize: 9.5,
                              lineHeight: 1.2,
                              padding: '1px 6px',
                              borderRadius: 999,
                              background: item.isDiscovery
                                ? 'rgba(var(--mh-accent-rgb), 0.16)'
                                : 'rgba(255, 255, 255, 0.07)',
                              color: item.isDiscovery ? 'var(--mh-accent-soft)' : 'rgba(220, 214, 204, 0.76)',
                              border: item.isDiscovery
                                ? '1px solid rgba(var(--mh-accent-rgb), 0.34)'
                                : '1px solid rgba(255, 255, 255, 0.08)',
                              maxWidth: '100%',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.reasonText}
                          </span>
                        </div>
                      </div>

                      {/* Quick Favorite Heart (promotes online discoveries into 全部歌曲 + 我喜欢的!) */}
                      <button
                        type="button"
                        aria-label={t.isFavorite ? '取消喜欢' : '喜欢并加入曲库'}
                        title={
                          t.isFavorite
                            ? '已收藏（点击取消）'
                            : item.isDiscovery
                              ? '收藏至「我喜欢的」与「全部歌曲」'
                              : '收藏至「我喜欢的」'
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          void toggleFavorite(t.trackId, t);
                        }}
                        style={{
                          width: 26,
                          height: 26,
                          borderRadius: '50%',
                          border: 'none',
                          background: t.isFavorite ? 'rgba(244, 63, 94, 0.16)' : 'rgba(255, 255, 255, 0.05)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                          cursor: 'pointer',
                          opacity: t.isFavorite || isHovered ? 1 : 0.62,
                          transition: 'opacity 150ms ease, background 150ms ease',
                        }}
                      >
                        <FavoriteHeart trackId={t.trackId} active={Boolean(t.isFavorite)} size={12.5} activeColor="#fb7185" idleColor="rgba(236, 228, 216, 0.8)" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </MeloGlass>
      </div>

      {/* Expanded Full Daily Recommendations Sheet Modal (portaled to body to sit cleanly above mobile bottom nav stacking context) */}
      {dailyModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-testid="home-daily-modal"
            role="dialog"
            aria-modal="true"
            aria-label="今日推荐完整歌单"
            onClick={() => setDailyModalOpen(false)}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 91,
              background: 'rgba(4, 5, 9, 0.76)',
              backdropFilter: 'blur(12px)',
              WebkitBackdropFilter: 'blur(12px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding:
                'calc(clamp(12px, 2.5vw, 28px) + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(clamp(12px, 2.5vw, 28px) + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(clamp(12px, 2.5vw, 28px) + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(clamp(12px, 2.5vw, 28px) + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
              pointerEvents: 'auto',
            }}
          >
          <MeloGlass
            dense
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 'min(760px, 95vw)',
              maxHeight:
                'min(84vh, calc(100dvh - max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px)) - max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px)) - 28px))',
              padding: 'clamp(16px, 2vw, 24px)',
              borderRadius: 22,
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
              border: '1px solid rgba(var(--mh-accent-rgb), 0.34)',
            }}
          >
            {/* Modal Header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexShrink: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                <div
                  style={{
                    width: 46,
                    height: 46,
                    borderRadius: 13,
                    flexShrink: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: 'linear-gradient(155deg, rgba(var(--mh-accent-rgb), 0.28), rgba(14, 12, 10, 0.86))',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.56)',
                    lineHeight: 1,
                  }}
                >
                  <span style={{ fontSize: 9.5, color: 'rgba(255, 244, 222, 0.85)' }}>
                    {cal.monthLabel}·{cal.weekdayLabel.replace('周', '')}
                  </span>
                  <span style={{ fontSize: 19, fontWeight: 700, color: 'var(--mh-accent)', marginTop: 2 }}>
                    {cal.day}
                  </span>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 17, fontWeight: 600, color: '#fffdf8', display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span>今日推荐 · 每日精选歌单</span>
                    <Sparkles size={14} color="var(--mh-accent)" />
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginTop: 3 }}>
                    {dailyRecommendations?.subtitle || '融合已登录平台新发现与港湾曲库精选'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                data-testid="home-daily-modal-close-btn"
                autoFocus
                aria-label="关闭今日推荐"
                className="mh-btn mh-btn-ghost"
                style={{ padding: 6 }}
                onClick={() => setDailyModalOpen(false)}
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Action Bar */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, flexShrink: 0 }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                {dailyItems.length > 0 && (
                  <button
                    type="button"
                    className="mh-btn mh-btn-gold"
                    style={{ padding: '6px 15px', fontSize: 12.5, fontWeight: 600, borderRadius: 999 }}
                    onClick={() => {
                      playDailyTrack(dailyItems[0].track, true);
                      setDailyModalOpen(false);
                    }}
                  >
                    <Play size={12} fill="#0b0906" /> 播放全部 ({dailyItems.length})
                  </button>
                )}
                <button
                  type="button"
                  className="mh-btn"
                  disabled={dailyRecommendationsLoading}
                  style={{ padding: '6px 13px', fontSize: 12.5, borderRadius: 999 }}
                  onClick={() => void loadDailyRecommendations({ nextBatch: true })}
                >
                  <RefreshCw
                    size={12.5}
                    color="var(--mh-accent)"
                    className={dailyRecommendationsLoading ? 'mh-spin' : undefined}
                  />{' '}
                  换一批
                </button>
              </div>
              <span style={{ fontSize: 11.5, color: 'rgba(216, 208, 196, 0.65)' }}>
                新发现曲目默认不入库 · 点亮红心即可收藏至「全部歌曲」
              </span>
            </div>

            {/* Modal Track List */}
            <div
              style={{
                flex: '1 1 auto',
                minHeight: 0,
                overflowY: 'auto',
                overscrollBehavior: 'contain',
                WebkitOverflowScrolling: 'touch',
                touchAction: 'pan-y',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                paddingRight: 2,
              }}
            >
              {dailyItems.length === 0 ? (
                <div
                  style={{
                    padding: '36px 16px',
                    textAlign: 'center',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 12,
                    color: 'var(--mh-mist)',
                    fontSize: 13,
                  }}
                >
                  <span>当前暂无可推荐曲目，导入本地音乐或登录音乐平台后即刻生成</span>
                  <button
                    type="button"
                    className="mh-btn mh-btn-gold"
                    style={{ padding: '7px 18px', fontSize: 12.5, borderRadius: 999 }}
                    onClick={() => {
                      setDailyModalOpen(false);
                      navigate('library');
                    }}
                  >
                    前往曲库
                  </button>
                </div>
              ) : (
                dailyItems.map((item, idx) => {
                const t = item.track;
                const isCurrent = currentTrack?.trackId === t.trackId;
                const qid = playNextQueueIds[t.trackId];
                const isNext = Boolean(
                  qid && qid !== currentQueueItemId && queueItems.some((q) => q.queueItemId === qid)
                );
                const rawCoverSrc = (isCurrent && currentCoverUrl) || coverUrls[coverCacheId(t)] || null;
                const coverSrc = rawCoverSrc && !brokenCoverUrls[rawCoverSrc] ? rawCoverSrc : null;
                return (
                  <div
                    key={t.trackId}
                    data-current={isCurrent ? 'true' : undefined}
                    aria-current={isCurrent ? 'true' : undefined}
                    className="mh-home-daily-modal-row"
                    role="button"
                    tabIndex={0}
                    onClick={() => playDailyTrack(t, false)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        playDailyTrack(t, false);
                      }
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '8px 10px',
                      borderRadius: 12,
                      background: isCurrent
                        ? 'rgba(var(--mh-accent-rgb), 0.16)'
                        : 'rgba(255, 255, 255, 0.035)',
                      border: isCurrent
                        ? '1px solid rgba(var(--mh-accent-rgb), 0.56)'
                        : '1px solid rgba(255, 255, 255, 0.07)',
                      cursor: 'pointer',
                    }}
                  >
                    <span
                      style={{
                        width: 22,
                        textAlign: 'center',
                        fontSize: 11.5,
                        color: isCurrent ? 'var(--mh-accent)' : 'rgba(210, 202, 190, 0.55)',
                        flexShrink: 0,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <div
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 9,
                        overflow: 'hidden',
                        flexShrink: 0,
                        background: FALLBACK_ART_GRADIENTS[idx % FALLBACK_ART_GRADIENTS.length],
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {coverSrc ? (
                        <img
                          src={coverSrc}
                          alt={t.title}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setBrokenCoverUrls((prev) =>
                              prev[coverSrc] ? prev : { ...prev, [coverSrc]: true }
                            )
                          }
                          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                        />
                      ) : (
                        <Disc3 size={18} color="var(--mh-accent)" strokeWidth={1.6} />
                      )}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        <span
                          style={{
                            fontSize: 13.5,
                            fontWeight: 600,
                            color: isCurrent ? 'var(--mh-accent-soft)' : '#fffdf8',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {t.title}
                        </span>
                        <PlatformLogoBadge source={t.source} badgeLabel={getTrackModBadgeLabel(t)} size={13} />
                        {item.isDiscovery && (
                          <span
                            style={{
                              fontSize: 9.5,
                              padding: '1px 5px',
                              borderRadius: 999,
                              background: 'rgba(var(--mh-accent-rgb), 0.18)',
                              color: 'var(--mh-accent)',
                              flexShrink: 0,
                            }}
                          >
                            新发现
                          </span>
                        )}
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          marginTop: 2,
                          fontSize: 11.5,
                          color: 'rgba(212, 204, 192, 0.7)',
                          minWidth: 0,
                        }}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: '1 1 auto' }}>
                          {t.artist}
                          {t.album ? ` · ${t.album}` : ''}
                        </span>
                        <span
                          style={{
                            fontSize: 10,
                            padding: '0.5px 6px',
                            borderRadius: 999,
                            background: 'rgba(255, 255, 255, 0.06)',
                            color: 'rgba(226, 218, 206, 0.78)',
                            flexShrink: 0,
                            maxWidth: '46%',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {item.reasonText}
                        </span>
                      </div>
                    </div>
                    <span
                      className="mh-home-daily-modal-dur"
                      style={{
                        fontSize: 11.5,
                        color: 'rgba(210, 202, 190, 0.56)',
                        fontVariantNumeric: 'tabular-nums',
                        flexShrink: 0,
                      }}
                    >
                      {formatTrackDuration(t.durationMs)}
                    </span>
                    <button
                      type="button"
                      className="mh-btn mh-btn-ghost"
                      style={{ padding: 6 }}
                      title={isNext ? '已设为下一首播放' : '下一首播放'}
                      onClick={(e) => {
                        e.stopPropagation();
                        void enqueuePlayNext(t.trackId, t.title);
                      }}
                    >
                      {isNext ? <Check size={14} color="var(--mh-accent)" /> : <ListPlus size={14} />}
                    </button>
                    <button
                      type="button"
                      className="mh-btn mh-btn-ghost"
                      style={{ padding: 6 }}
                      title={t.isFavorite ? '取消收藏' : '收藏至「我喜欢的」与「全部歌曲」'}
                      onClick={(e) => {
                        e.stopPropagation();
                        void toggleFavorite(t.trackId, t);
                      }}
                    >
                      <FavoriteHeart trackId={t.trackId} active={Boolean(t.isFavorite)} size={14} activeColor="#fb7185" idleColor="rgba(236, 228, 216, 0.8)" />
                    </button>
                  </div>
                );
              })
              )}
            </div>
          </MeloGlass>
        </div>,
          document.body
        )}
    </div>
  );
};
