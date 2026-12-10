// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useMemo, useState } from 'react';
import {
  Atom,
  Check,
  Clock,
  Disc3,
  Heart,
  ImagePlus,
  ListPlus,
  Moon,
  Music,
  Orbit,
  Play,
  Sparkles,
  Waves,
} from 'lucide-react';
import type { StartidePreset, Track } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { LocalTimeWeatherWidget } from '../components/LocalTimeWeatherWidget';
import { PlatformLogoBadge, getTrackModBadgeLabel } from '../components/PlatformBadge';
import { ModSlotHost } from '../mods/ModSlotHost';
import { usePlayerStore } from '../stores/usePlayerStore';

type HomeGalleryTab = 'recent' | 'favorites' | 'formations' | 'wrapped';

function formatHoursMinutes(ms: number): string {
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins} 分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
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
  const listeningSummary = usePlayerStore((s) => s.listeningSummary);
  const visual = usePlayerStore((s) => s.settings.visual);
  const profile = usePlayerStore((s) => s.settings.profile);
  const userAvatarUrl = usePlayerStore((s) => s.userAvatarUrl);
  const playing = usePlayerStore((s) => s.playing);

  const navigate = usePlayerStore((s) => s.navigate);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playTrackFromList = usePlayerStore((s) => s.playTrackFromList);
  const enqueuePlayNext = usePlayerStore((s) => s.enqueuePlayNext);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const pickBackgroundImage = usePlayerStore((s) => s.pickBackgroundImage);
  const setWrappedModalOpen = usePlayerStore((s) => s.setWrappedModalOpen);

  const [activeTab, setActiveTab] = useState<HomeGalleryTab>('recent');
  const [hoveredCardId, setHoveredCardId] = useState<string | null>(null);
  const [coverUrls, setCoverUrls] = useState<Record<string, string>>({});
  const [brokenCoverUrls, setBrokenCoverUrls] = useState<Record<string, boolean>>({});

  const enterListening = async () => {
    if (!currentTrack && tracks.length === 0) {
      navigate('library');
      return;
    }
    navigate('stage');
    if (!playing) await togglePlay();
  };

  // Switch 3D particle formation WITHOUT starting playback AND WITHOUT wiping out user's imported background photo!
  const selectFormation = async (preset: StartidePreset) => {
    const hasCustomBg =
      visual.scene === 'harbor' &&
      (visual.backdropType === 'builtin_video' || Boolean(visual.backdropPath && visual.backdropPath.trim()));
    if (hasCustomBg) {
      await updateVisualSettings({
        startidePreset: preset,
        overlayParticlesOnCustom: true,
      });
    } else {
      await updateVisualSettings({
        scene: 'startide',
        startidePreset: preset,
      });
    }
  };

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
      if (ordered.length >= 5) break;
      pushIfNew(t);
    }
    return ordered.slice(0, 5);
  }, [currentTrack, recentTracks, tracks]);

  const favoriteTracks = useMemo<Track[]>(() => tracks.filter((t) => t.isFavorite), [tracks]);
  const favoriteGallery = useMemo<Track[]>(() => favoriteTracks.slice(0, 5), [favoriteTracks]);

  const visibleGalleryTracks = activeTab === 'favorites' ? favoriteGallery : recentGallery;

  // Resolve real cached cover URLs for the 5 visible gallery cards
  useEffect(() => {
    if (activeTab !== 'recent' && activeTab !== 'favorites') return;
    let cancelled = false;
    void Promise.all(
      visibleGalleryTracks.map(async (t) => {
        if (currentTrack?.trackId === t.trackId && currentCoverUrl) {
          return [t.trackId, currentCoverUrl] as const;
        }
        if (coverUrls[t.trackId]) {
          return [t.trackId, coverUrls[t.trackId]] as const;
        }
        let cacheKey = t.coverCacheKey;
        if (cacheKey && /^https?:\/\//i.test(cacheKey)) {
          return [t.trackId, cacheKey] as const;
        }
        if (!cacheKey && t.source === 'local') {
          try {
            const hydrated = await window.meloharbor.libraryEnsureTrackCover(t.trackId);
            cacheKey = hydrated?.coverCacheKey ?? null;
          } catch {
            // Non-fatal fallback to obsidian-gold art
          }
        }
        if (!cacheKey) return null;
        try {
          const url = await window.meloharbor.toLocalMediaUrl(cacheKey);
          return url ? ([t.trackId, url] as const) : null;
        } catch {
          return null;
        }
      })
    ).then((pairs) => {
      if (cancelled) return;
      const updates: Record<string, string> = {};
      for (const p of pairs) {
        if (p && p[1] && coverUrls[p[0]] !== p[1]) {
          updates[p[0]] = p[1];
        }
      }
      if (Object.keys(updates).length > 0) {
        setCoverUrls((prev) => ({ ...prev, ...updates }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, visibleGalleryTracks, currentTrack, currentCoverUrl]);

  const spatialFormations: Array<{
    id: StartidePreset;
    name: string;
    sub: string;
    bg: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'nebula_vortex',
      name: '星云漩涡',
      sub: '三臂鎏金星海',
      bg: 'linear-gradient(155deg, rgba(255, 255, 255, 0.06), rgba(var(--mh-accent-rgb), 0.05))',
      icon: <Orbit size={24} color="var(--mh-accent)" />,
    },
    {
      id: 'blackhole_accretion',
      name: '黑洞吸积盘',
      sub: '视界光环透镜',
      bg: 'linear-gradient(155deg, rgba(255, 255, 255, 0.05), rgba(var(--mh-accent-rgb), 0.04))',
      icon: <Atom size={24} color="var(--mh-accent-soft)" />,
    },
    {
      id: 'tidal_ring',
      name: '星环轨道',
      sub: '土星核三层环',
      bg: 'linear-gradient(155deg, rgba(255, 255, 255, 0.05), rgba(var(--mh-accent-rgb), 0.04))',
      icon: <Disc3 size={24} color="var(--mh-accent-soft)" />,
    },
    {
      id: 'sound_contour',
      name: '声波地形',
      sub: 'FFT 3D 声学海',
      bg: 'linear-gradient(155deg, rgba(255, 255, 255, 0.05), rgba(var(--mh-accent-rgb), 0.04))',
      icon: <Waves size={24} color="var(--mh-accent-soft)" />,
    },
  ];

  const galleryTabs: Array<{ id: HomeGalleryTab; label: string }> = [
    { id: 'recent', label: '最近播放' },
    { id: 'favorites', label: '我的喜欢' },
    { id: 'formations', label: '3D 粒子形态' },
    { id: 'wrapped', label: '时光年鉴' },
  ];

  const heroSubtitle = currentTrack
    ? `${currentTrack.title === '灯塔来信' ? 'Aurune 原创器乐' : currentTrack.title} · ${currentTrack.title === '灯塔来信' ? (currentTrack.audioSpec?.lossless ? `${currentTrack.audioSpec.codec} 无损` : '空间声场') : `${currentTrack.artist}${currentTrack.audioSpec?.lossless ? ` · ${currentTrack.audioSpec.codec} 无损` : ''}`}`
    : 'Aurune 原创空间声场 · 无损声学空间';

  const sourceListIds = (activeTab === 'favorites' ? favoriteTracks : tracks).map((x) => x.trackId);

  return (
    <div
      data-testid="home-page"
      className="mh-home-page"
      style={{
        width: '100%',
        height: '100%',
        maxWidth: 'min(1880px, 92vw)',
        margin: '0 auto',
        padding: '4px clamp(12px, 2vw, 32px) clamp(12px, 1.4vh, 22px)',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        pointerEvents: 'none',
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
          paddingTop: 'clamp(30px, 4.8vh, 66px)',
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
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          paddingTop: 'clamp(10px, 1.6vh, 24px)',
          paddingBottom: 'clamp(16px, 2.8vh, 38px)',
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
          {/* Iconic Centered Brand Hero Headline (scales proportionally from 1280p to 2K/4K!) */}
          <h1
            data-testid="home-hero-title"
            style={{
              margin: '0 0 clamp(14px, 1.7vh, 22px)',
              fontSize: 'clamp(52px, 4.7vw, 94px)',
              fontWeight: 600,
              lineHeight: 1.08,
              letterSpacing: '0.09em',
              color: '#fffdf8',
              textShadow: '0 10px 40px rgba(0, 0, 0, 0.8), 0 0 32px rgba(var(--mh-accent-rgb), 0.2)',
              whiteSpace: 'nowrap',
            }}
          >
            Aurune
          </h1>

          {/* Clean Active Track / Soundstage Subtitle */}
          <div
            className="mh-home-hero-subtitle"
            style={{
              fontSize: 'clamp(14.5px, 1.06vw, 20px)',
              lineHeight: 1.48,
              color: 'rgba(236, 228, 214, 0.88)',
              letterSpacing: 0.45,
              textShadow: '0 2px 14px rgba(0, 0, 0, 0.78)',
              marginBottom: 'clamp(26px, 3.0vh, 40px)',
              maxWidth: 'min(780px, 84vw)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {heroSubtitle}
          </div>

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

      {/* Lower Zone: Unified Sleek Tabbed Spatial Cover Gallery Ribbon */}
      <MeloGlass
        className="mh-home-gallery-panel"
        style={{
          padding: 'clamp(14px, 1.1vw, 20px) clamp(20px, 1.6vw, 28px) clamp(16px, 1.25vw, 22px)',
          borderRadius: 22,
          pointerEvents: 'auto',
          background: 'linear-gradient(180deg, rgba(16, 15, 19, 0.62) 0%, rgba(10, 9, 13, 0.74) 100%)',
        }}
      >
        {/* Slim Segmented Tab Header Row */}
        <div
          className="mh-home-tab-bar"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            paddingBottom: 10,
            marginBottom: 'clamp(14px, 1.1vw, 18px)',
          }}
        >
          <div className="mh-home-tab-list" style={{ display: 'flex', alignItems: 'center', gap: 'clamp(22px, 2vw, 34px)' }}>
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
                    border: 'none',
                    background: 'transparent',
                    padding: '2px 0 4px',
                    fontSize: 'clamp(13.5px, 0.96vw, 17px)',
                    fontWeight: active ? 600 : 400,
                    color: active ? '#fffdf8' : 'rgba(218, 210, 198, 0.64)',
                    cursor: 'pointer',
                    transition: 'color 180ms ease',
                  }}
                >
                  {tab.label}
                  {tab.id === 'favorites' && favoriteTracks.length > 0 && (
                    <span style={{ marginLeft: 5, fontSize: 'clamp(11px, 0.8vw, 14px)', color: 'var(--mh-accent)', opacity: 0.85 }}>
                      {favoriteTracks.length}
                    </span>
                  )}
                  {active && (
                    <span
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
            style={{ padding: '3px 8px', fontSize: 'clamp(12px, 0.86vw, 15px)', color: 'rgba(226, 218, 206, 0.74)' }}
            onClick={() => {
              if (activeTab === 'wrapped') {
                setWrappedModalOpen(true);
              } else {
                navigate('library');
              }
            }}
          >
            {activeTab === 'wrapped' ? '完整年鉴 ›' : `查看全部 (${tracks.length}) ›`}
          </button>
        </div>

        {/* Fixed-Height Shared Tab Body: keeps all 4 tab headers 100% stationary (0px vertical shift!) */}
        <div
          className="mh-home-gallery-body"
          style={{
            height: 'clamp(182px, 21vh, 232px)',
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
          }}
        >
        {/* Tab Panel 1 & 2: 5-Card Horizontal Album Cover Gallery */}
        {(activeTab === 'recent' || activeTab === 'favorites') && (
          visibleGalleryTracks.length === 0 ? (
            <div
              style={{
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                color: 'var(--mh-mist)',
                fontSize: 13,
              }}
            >
              <Heart size={22} color="var(--mh-accent)" opacity={0.7} />
              <span>
                {activeTab === 'favorites' ? '还没有收藏喜欢的曲目，去曲库点亮红心吧' : '曲库为空，点击前往导入本地音乐或连接平台'}
              </span>
              <button
                type="button"
                className="mh-btn"
                style={{ padding: '6px 16px', fontSize: 12, borderRadius: 999 }}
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
                gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
                gridTemplateRows: 'minmax(0, 1fr)',
                gap: 'clamp(12px, 1.5vw, 20px)',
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
                  (isCurrent && currentCoverUrl) || coverUrls[t.trackId] || null;
                const coverSrc = rawCoverSrc && !brokenCoverUrls[rawCoverSrc] ? rawCoverSrc : null;
                return (
                  <div
                    key={t.trackId}
                    data-testid={`home-gallery-card-${idx}`}
                    onMouseEnter={() => setHoveredCardId(t.trackId)}
                    onMouseLeave={() => setHoveredCardId((cur) => (cur === t.trackId ? null : cur))}
                    onClick={() =>
                      void playTrackFromList(
                        sourceListIds.length > 0 ? sourceListIds : [t.trackId],
                        t.trackId,
                        'manual',
                        true
                      )
                    }
                    style={{
                      position: 'relative',
                      padding: 9,
                      borderRadius: 16,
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
                        ? '0 10px 28px rgba(0, 0, 0, 0.45), 0 0 22px rgba(var(--mh-accent-rgb), 0.18)'
                        : '0 6px 18px rgba(0, 0, 0, 0.26)',
                      transform: isCurrent || isHovered ? 'translateY(-2px)' : 'translateY(0)',
                      transition: 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1), border-color 180ms ease, box-shadow 200ms ease, background 180ms ease',
                      cursor: 'pointer',
                    }}
                  >
                    {/* Album Artwork Container (flex:1 fits cleanly inside locked gallery height!) */}
                    <div
                      style={{
                        position: 'relative',
                        width: '100%',
                        flex: 1,
                        minHeight: 0,
                        borderRadius: 11,
                        overflow: 'hidden',
                        background: FALLBACK_ART_GRADIENTS[idx % FALLBACK_ART_GRADIENTS.length],
                        marginBottom: 8,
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
                          <Disc3 size={28} color="var(--mh-accent)" strokeWidth={1.5} />
                        </div>
                      )}

                      {/* Subtle Play Overlay on Hover */}
                      <div
                        style={{
                          position: 'absolute',
                          right: 7,
                          bottom: 7,
                          width: 28,
                          height: 28,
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
                        <Play size={12} fill={isCurrent ? '#0b0906' : '#fffdf8'} color={isCurrent ? '#0b0906' : '#fffdf8'} />
                      </div>

                      {/* Quick Play-Next Toggle Button (top-right on hover or active) */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void enqueuePlayNext(t.trackId, t.title);
                        }}
                        title={isNext ? '已设为下一首播放（点击取消）' : '下一首播放'}
                        style={{
                          position: 'absolute',
                          top: 6,
                          right: 6,
                          width: 24,
                          height: 24,
                          borderRadius: 8,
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
                          <Check size={12} color="var(--mh-accent)" />
                        ) : (
                          <ListPlus size={12} color="#fffdf8" />
                        )}
                      </button>
                    </div>

                    {/* Track Title + Platform Micro-Badge */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 5,
                        fontSize: 'clamp(13px, 0.94vw, 16.5px)',
                        fontWeight: 600,
                        color: isCurrent ? 'var(--mh-accent-soft)' : '#fffdf8',
                        lineHeight: 1.32,
                      }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                        {t.title}
                      </span>
                      <PlatformLogoBadge source={t.source} badgeLabel={getTrackModBadgeLabel(t)} size={13} />
                    </div>
                    <div
                      style={{
                        fontSize: 'clamp(11px, 0.8vw, 14px)',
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
          )
        )}

        {/* Tab Panel 3: 3D Particle Formation Switcher (switches in-place, NEVER starts playback or clears custom bg!) */}
        {activeTab === 'formations' && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
              gap: 14,
              height: '100%',
              minHeight: 0,
              alignItems: 'stretch',
            }}
          >
            {spatialFormations.map((fm) => {
              const isSelected =
                (visual.scene === 'startide' || (visual.scene === 'harbor' && visual.overlayParticlesOnCustom)) &&
                visual.startidePreset === fm.id;
              return (
                <button
                  key={fm.id}
                  type="button"
                  data-testid={`home-formation-${fm.id}`}
                  className={`mh-btn ${isSelected ? 'mh-btn-active' : ''}`}
                  onClick={() => void selectFormation(fm.id)}
                  style={{
                    background: isSelected
                      ? 'linear-gradient(155deg, rgba(var(--mh-accent-rgb), 0.22), rgba(14, 13, 18, 0.72))'
                      : fm.bg,
                    border: isSelected
                      ? '1px solid rgba(var(--mh-accent-rgb), 0.72)'
                      : '1px solid rgba(255, 255, 255, 0.1)',
                    borderRadius: 16,
                    color: '#fffdf8',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    gap: 8,
                    padding: '18px 12px',
                  }}
                >
                  {fm.icon}
                  <span style={{ fontSize: 14, fontWeight: 600 }}>{fm.name}</span>
                  <span style={{ fontSize: 11.5, color: 'var(--mh-mist)' }}>{fm.sub}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Tab Panel 4: Compact Harbor Listening Year Summary */}
        {activeTab === 'wrapped' && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr)) 1.1fr',
              gap: 14,
              height: '100%',
              minHeight: 0,
              alignItems: 'stretch',
            }}
          >
            <div
              style={{
                borderRadius: 16,
                padding: '18px 20px',
                background: 'rgba(255, 255, 255, 0.035)',
                border: '1px solid rgba(255, 255, 255, 0.09)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--mh-mist)' }}>
                <Clock size={14} color="var(--mh-accent)" /> 空间累计聆听
              </div>
              <div style={{ fontSize: 24, fontWeight: 600, color: '#fffdf8' }}>
                {formatHoursMinutes(listeningSummary?.totalListenedMs ?? 0)}
              </div>
            </div>

            <div
              style={{
                borderRadius: 16,
                padding: '18px 20px',
                background: 'rgba(255, 255, 255, 0.035)',
                border: '1px solid rgba(255, 255, 255, 0.09)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--mh-mist)' }}>
                <Moon size={14} color="var(--mh-accent)" /> 深夜陪伴曲目
              </div>
              <div style={{ fontSize: 24, fontWeight: 600, color: '#fffdf8' }}>
                {listeningSummary?.lateNightPlays ?? 0} 首
              </div>
            </div>

            <div
              style={{
                borderRadius: 16,
                padding: '18px 20px',
                background: 'rgba(255, 255, 255, 0.035)',
                border: '1px solid rgba(255, 255, 255, 0.09)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--mh-mist)' }}>
                <Music size={14} color="var(--mh-accent)" /> 港湾曲库 / 红心
              </div>
              <div style={{ fontSize: 24, fontWeight: 600, color: '#fffdf8' }}>
                {tracks.length} <span style={{ fontSize: 13, color: 'var(--mh-accent)' }}>/ ♥ {favoriteTracks.length}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setWrappedModalOpen(true)}
              style={{
                borderRadius: 16,
                padding: '18px 20px',
                background: 'linear-gradient(155deg, rgba(var(--mh-accent-rgb), 0.2), rgba(16, 14, 12, 0.72))',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.48)',
                color: '#fffdf8',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                cursor: 'pointer',
              }}
            >
              <Sparkles size={20} color="var(--mh-accent)" />
              <span style={{ fontSize: 14, fontWeight: 600 }}>开启完整港湾时光年鉴</span>
              <span style={{ fontSize: 11, color: 'var(--mh-accent-soft)' }}>生成年度听歌报告与声场轨迹 ›</span>
            </button>
          </div>
        )}
        </div>
      </MeloGlass>
    </div>
  );
};
