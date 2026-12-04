// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React from 'react';
import {
  Atom,
  Check,
  Clock,
  Command,
  Disc3,
  Heart,
  ImagePlus,
  ListPlus,
  Music,
  Orbit,
  Play,
  Sparkles,
  Waves,
} from 'lucide-react';
import type { StartidePreset } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { LocalTimeWeatherWidget } from '../components/LocalTimeWeatherWidget';
import { PlatformLogoBadge } from '../components/PlatformBadge';
import { usePlayerStore } from '../stores/usePlayerStore';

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

export const HomePage: React.FC = () => {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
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
  const setCommandBarOpen = usePlayerStore((s) => s.setCommandBarOpen);
  const setWrappedModalOpen = usePlayerStore((s) => s.setWrappedModalOpen);
  const askAiCopilot = usePlayerStore((s) => s.askAiCopilot);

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

  const homeList = (recentTracks.length > 0 ? recentTracks : tracks).slice(0, 4);
  const favCount = tracks.filter((t) => t.isFavorite).length;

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
      bg: 'linear-gradient(155deg, rgba(255, 255, 255, 0.06), rgba(var(--mh-accent-rgb), 0.04))',
      icon: <Orbit size={20} color="var(--mh-accent)" />,
    },
    {
      id: 'blackhole_accretion',
      name: '黑洞吸积盘',
      sub: '视界光环透镜',
      bg: 'linear-gradient(155deg, rgba(255, 255, 255, 0.05), rgba(var(--mh-accent-rgb), 0.035))',
      icon: <Atom size={20} color="var(--mh-accent-soft)" />,
    },
    {
      id: 'tidal_ring',
      name: '星环轨道',
      sub: '土星核三层环',
      bg: 'linear-gradient(155deg, rgba(255, 255, 255, 0.05), rgba(var(--mh-accent-rgb), 0.035))',
      icon: <Disc3 size={20} color="var(--mh-accent-soft)" />,
    },
    {
      id: 'sound_contour',
      name: '声波地形',
      sub: 'FFT 3D 声学海',
      bg: 'linear-gradient(155deg, rgba(255, 255, 255, 0.05), rgba(var(--mh-accent-rgb), 0.035))',
      icon: <Waves size={20} color="var(--mh-accent-soft)" />,
    },
  ];

  return (
    <div
      data-testid="home-page"
      style={{
        width: '100%',
        height: '100%',
        maxWidth: 'min(1760px, 95vw)',
        margin: '0 auto',
        padding: '6px clamp(10px, 2vw, 36px) 16px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        pointerEvents: 'none',
      }}
    >
      {/* Top Hero + Real-Time Spatial Clock */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', paddingTop: 22 }}>
        <div style={{ maxWidth: 680, pointerEvents: 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <span
              style={{
                width: 28,
                height: 1.5,
                background: 'linear-gradient(90deg, var(--mh-accent), transparent)',
                display: 'inline-block',
              }}
            />
            <span style={{ color: 'var(--mh-accent)', fontSize: 12, letterSpacing: 2.4 }}>
              3D SPATIAL SOUNDSTAGE · 黑金声场
            </span>
            <span
              data-testid="home-profile-greeting"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '3px 10px 3px 6px',
                borderRadius: 999,
                background: 'rgba(255, 255, 255, 0.055)',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
                fontSize: 11.5,
                color: 'rgba(248, 243, 232, 0.88)',
              }}
            >
              {userAvatarUrl && (
                <img
                  src={userAvatarUrl}
                  alt={profile?.nickname || '头像'}
                  style={{ width: 16, height: 16, borderRadius: '50%', objectFit: 'cover', display: 'block' }}
                />
              )}
              <span>
                {getTimeOfDayGreeting()}，{profile?.nickname || '星港旅人'}
                {profile?.signature ? ` · ${profile.signature}` : ''}
              </span>
            </span>
          </div>

          <h1
            data-testid="home-hero-title"
            style={{
              margin: '12px 0 6px',
              fontSize: 56,
              fontWeight: 600,
              lineHeight: 1.14,
              letterSpacing: 0.5,
              color: '#fffdf8',
              textShadow: '0 6px 28px rgba(0, 0, 0, 0.65)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {currentTrack?.title || '导入音乐进入 3D 声场'}
          </h1>

          <div style={{ fontSize: 14, color: 'var(--mh-mist)', marginBottom: 22 }}>
            {currentTrack
              ? `${currentTrack.artist}  ·  ${currentTrack.album}${currentTrack.audioSpec?.lossless ? `  ·  ${currentTrack.audioSpec.codec} 无损` : ''}`
              : '按住拖动可旋转 3D 粒子星域，单击触发光波涟漪'}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <button
              data-testid="home-enter-stage-btn"
              className="mh-btn mh-btn-gold"
              style={{ padding: '11px 26px', fontSize: 14, borderRadius: 999 }}
              onClick={() => void enterListening()}
            >
              <Play size={15} fill="#0b0906" /> 进入 3D 空间舞台
            </button>

            <button
              data-testid="home-import-bg-btn"
              className="mh-btn"
              style={{ padding: '10px 15px', fontSize: 13, borderRadius: 999 }}
              onClick={() => void pickBackgroundImage()}
            >
              <ImagePlus size={14} color="var(--mh-accent)" /> 导入自己的背景图
            </button>

            <button
              className="mh-btn"
              style={{ padding: '10px 16px', fontSize: 13, borderRadius: 999 }}
              onClick={() => setCommandBarOpen(true)}
            >
              <Command size={14} color="var(--mh-accent)" /> Ctrl+K 搜歌 / AI 排歌
            </button>

            <button
              data-testid="open-wrapped-btn"
              className="mh-btn"
              style={{ padding: '10px 15px', fontSize: 13, borderRadius: 999 }}
              onClick={() => setWrappedModalOpen(true)}
            >
              <Clock size={14} color="var(--mh-accent)" /> 港湾时光年鉴
            </button>

            <button
              className="mh-btn mh-btn-ghost"
              style={{ padding: '10px 14px', fontSize: 13, color: 'var(--mh-accent-soft)' }}
              onClick={() => void askAiCopilot('等这首播完，接一首人声少一点的')}
            >
              <Sparkles size={14} color="var(--mh-accent)" /> “接一首人声少一点的”
            </button>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-end',
            paddingRight: 6,
            pointerEvents: 'auto',
          }}
        >
          <LocalTimeWeatherWidget />
          {listeningSummary && (
            <div
              style={{
                marginTop: 8,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '5px 12px',
                borderRadius: 999,
                background: 'rgba(12, 10, 8, 0.22)',
                backdropFilter: 'blur(var(--mh-glass-blur))',
                WebkitBackdropFilter: 'blur(var(--mh-glass-blur))',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.26)',
                boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 6px 20px rgba(0, 0, 0, 0.18)',
                fontSize: 11,
                color: 'var(--mh-accent-soft)',
              }}
            >
              <Clock size={12} color="var(--mh-accent)" />
              空间聆听 {formatHoursMinutes(listeningSummary.totalListenedMs)}
              {listeningSummary.lateNightPlays > 0 && ` · 深夜 ${listeningSummary.lateNightPlays} 曲`}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Clear Transparent Glass Dashboard Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1.15fr 1.15fr',
          gap: 'clamp(16px, 2.2vw, 34px)',
          minHeight: 192,
          pointerEvents: 'auto',
        }}
      >
        {/* Library & Recent Plays Card */}
        <MeloGlass style={{ padding: '16px 20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 16, fontWeight: 600, color: '#fffdf8' }}>我的曲库</span>
              <span style={{ fontSize: 12, color: 'var(--mh-mist)' }}>
                <Music size={12} style={{ verticalAlign: -1, marginRight: 3 }} />
                {tracks.length} 首
              </span>
              {favCount > 0 && (
                <span style={{ fontSize: 12, color: 'var(--mh-accent)' }}>
                  <Heart size={11} style={{ verticalAlign: -1, marginRight: 3 }} />
                  {favCount}
                </span>
              )}
            </div>
            <button
              className="mh-btn mh-btn-ghost"
              style={{ padding: '3px 10px', fontSize: 12 }}
              onClick={() => navigate('library')}
            >
              查看全部 ›
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {homeList.map((t) => {
              const qid = playNextQueueIds[t.trackId];
              const isNext = Boolean(
                qid && qid !== currentQueueItemId && queueItems.some((q) => q.queueItemId === qid)
              );
              return (
                <div
                  key={t.trackId}
                  className="mh-track-row-glow"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '4px 8px 4px 10px',
                    borderRadius: 10,
                    background:
                      currentTrack?.trackId === t.trackId
                        ? 'rgba(var(--mh-accent-rgb), 0.16)'
                        : 'transparent',
                    color: currentTrack?.trackId === t.trackId ? 'var(--mh-accent-soft)' : '#f7f4ee',
                    fontSize: 13,
                  }}
                >
                  <button
                    type="button"
                    onClick={() =>
                      void playTrackFromList(
                        tracks.map((x) => x.trackId),
                        t.trackId,
                        'manual',
                        true
                      )
                    }
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      border: 'none',
                      background: 'transparent',
                      color: 'inherit',
                      cursor: 'pointer',
                      textAlign: 'left',
                      padding: '2px 0',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {t.title}
                      </span>
                      <PlatformLogoBadge source={t.source} size={13} />
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--mh-text-muted)', marginLeft: 12, flexShrink: 0 }}>
                      {t.artist}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`mh-btn ${isNext ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                    style={{ padding: 4, marginLeft: 6, flexShrink: 0 }}
                    title={isNext ? '已设为下一首播放（点击取消）' : '下一首播放'}
                    onClick={() => void enqueuePlayNext(t.trackId, t.title)}
                  >
                    {isNext ? (
                      <Check size={13} color="var(--mh-accent)" />
                    ) : (
                      <ListPlus size={13} color="var(--mh-accent-soft)" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </MeloGlass>

        {/* Interactive 3D Particle Formations Card (switches formation in-place without playing or clearing custom bg!) */}
        <MeloGlass style={{ padding: '16px 20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <span style={{ fontSize: 16, fontWeight: 600, color: '#fffdf8' }}>3D 空间粒子矩阵</span>
            <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
              点击切换粒子形态
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, height: 112 }}>
            {spatialFormations.map((fm) => {
              const isSelected =
                (visual.scene === 'startide' || (visual.scene === 'harbor' && visual.overlayParticlesOnCustom)) &&
                visual.startidePreset === fm.id;
              return (
                <button
                  key={fm.id}
                  data-testid={`home-formation-${fm.id}`}
                  className={`mh-btn ${isSelected ? 'mh-btn-active' : ''}`}
                  onClick={() => void selectFormation(fm.id)}
                  style={{
                    background: fm.bg,
                    borderRadius: 16,
                    color: '#fffdf8',
                    flexDirection: 'column',
                    gap: 6,
                    padding: '10px 6px',
                  }}
                >
                  {fm.icon}
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{fm.name}</span>
                  <span style={{ fontSize: 10, color: 'var(--mh-mist)' }}>{fm.sub}</span>
                </button>
              );
            })}
          </div>
        </MeloGlass>
      </div>
    </div>
  );
};
