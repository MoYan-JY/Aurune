import React, { useEffect, useState } from 'react';
import {
  Atom,
  Clock,
  Command,
  Disc3,
  Heart,
  ImagePlus,
  Music,
  Orbit,
  Play,
  Sparkles,
  Waves,
} from 'lucide-react';
import type { StartidePreset } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { usePlayerStore } from '../stores/usePlayerStore';

function formatHoursMinutes(ms: number): string {
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins} 分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

export const HomePage: React.FC = () => {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const tracks = usePlayerStore((s) => s.tracks);
  const recentTracks = usePlayerStore((s) => s.recentTracks);
  const listeningSummary = usePlayerStore((s) => s.listeningSummary);
  const visual = usePlayerStore((s) => s.settings.visual);
  const playing = usePlayerStore((s) => s.playing);

  const navigate = usePlayerStore((s) => s.navigate);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playTrackFromList = usePlayerStore((s) => s.playTrackFromList);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const pickBackgroundImage = usePlayerStore((s) => s.pickBackgroundImage);
  const setCommandBarOpen = usePlayerStore((s) => s.setCommandBarOpen);
  const askAiCopilot = usePlayerStore((s) => s.askAiCopilot);

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const clockStr = now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  const dateStr = now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });

  const enterListening = async () => {
    if (!currentTrack && tracks.length === 0) {
      navigate('library');
      return;
    }
    navigate('stage');
    if (!playing) await togglePlay();
  };

  const enterFormation = async (preset: StartidePreset) => {
    await updateVisualSettings({ scene: 'startide', startidePreset: preset });
    await enterListening();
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
      sub: '三臂静谧星海',
      bg: 'linear-gradient(155deg, rgba(255, 255, 255, 0.11), rgba(28, 28, 30, 0.24))',
      icon: <Orbit size={20} color="#ffffff" />,
    },
    {
      id: 'quantum_sphere',
      name: '量子球体',
      sub: '脉冲谐振球壳',
      bg: 'linear-gradient(155deg, rgba(255, 255, 255, 0.09), rgba(24, 24, 26, 0.26))',
      icon: <Atom size={20} color="#e5e5ea" />,
    },
    {
      id: 'tidal_ring',
      name: '星环轨道',
      sub: '多层行星尘环',
      bg: 'linear-gradient(155deg, rgba(255, 255, 255, 0.09), rgba(24, 24, 26, 0.26))',
      icon: <Disc3 size={20} color="#e5e5ea" />,
    },
    {
      id: 'sound_contour',
      name: '声波地形',
      sub: 'FFT 声学曲面',
      bg: 'linear-gradient(155deg, rgba(255, 255, 255, 0.09), rgba(24, 24, 26, 0.26))',
      icon: <Waves size={20} color="#e5e5ea" />,
    },
  ];

  return (
    <div
      data-testid="home-page"
      style={{
        height: '100%',
        maxWidth: 1240,
        margin: '0 auto',
        padding: '6px 8px 14px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        pointerEvents: 'none', // Let empty space receive click-to-ripple 3D interaction!
      }}
    >
      {/* Top Hero + Real-Time Spatial Clock */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', paddingTop: 22 }}>
        <div style={{ maxWidth: 680, pointerEvents: 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span
              style={{
                width: 28,
                height: 1.5,
                background: 'linear-gradient(90deg, #ffffff, rgba(255,255,255,0.2))',
                display: 'inline-block',
              }}
            />
            <span style={{ color: 'rgba(235, 235, 245, 0.68)', fontSize: 12, letterSpacing: 2.4 }}>
              3D SPATIAL SOUNDSTAGE · 极简声场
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
              color: '#ffffff',
              textShadow: '0 6px 28px rgba(0, 0, 0, 0.55)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {currentTrack?.title || '导入音乐进入 3D 声场'}
          </h1>

          <div style={{ fontSize: 14, color: 'rgba(235, 235, 245, 0.72)', marginBottom: 22 }}>
            {currentTrack
              ? `${currentTrack.artist}  ·  ${currentTrack.album}${currentTrack.audioSpec?.lossless ? `  ·  ${currentTrack.audioSpec.codec} 无损` : ''}`
              : '单击空白星域触发光波涟漪，开启静谧 3D 空间听歌'}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <button
              data-testid="home-enter-stage-btn"
              className="mh-btn mh-btn-gold"
              style={{ padding: '11px 26px', fontSize: 14, borderRadius: 999 }}
              onClick={() => void enterListening()}
            >
              <Play size={15} fill="#000000" /> 进入 3D 空间舞台
            </button>

            <button
              data-testid="home-import-bg-btn"
              className="mh-btn"
              style={{ padding: '10px 15px', fontSize: 13, borderRadius: 999 }}
              onClick={() => void pickBackgroundImage()}
            >
              <ImagePlus size={14} color="#e5e5ea" /> 导入自己的背景图
            </button>

            <button
              className="mh-btn"
              style={{ padding: '10px 16px', fontSize: 13, borderRadius: 999 }}
              onClick={() => setCommandBarOpen(true)}
            >
              <Command size={14} color="#e5e5ea" /> Ctrl+K 搜歌 / AI 排歌
            </button>

            <button
              className="mh-btn mh-btn-ghost"
              style={{ padding: '10px 14px', fontSize: 13, color: 'rgba(245,245,247,0.82)' }}
              onClick={() => void askAiCopilot('等这首播完，接一首人声少一点的')}
            >
              <Sparkles size={14} /> “接一首人声少一点的”
            </button>
          </div>
        </div>

        <div style={{ textAlign: 'right', paddingRight: 6, pointerEvents: 'auto' }}>
          <div
            style={{
              fontSize: 42,
              fontWeight: 200,
              letterSpacing: 2,
              color: '#ffffff',
              textShadow: '0 4px 20px rgba(0, 0, 0, 0.5)',
            }}
          >
            {clockStr}
          </div>
          <div style={{ fontSize: 12, color: 'rgba(235, 235, 245, 0.62)', marginTop: 2 }}>{dateStr}</div>
          {listeningSummary && (
            <div
              style={{
                marginTop: 12,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '5px 12px',
                borderRadius: 999,
                background: 'rgba(28, 28, 30, 0.28)',
                backdropFilter: 'blur(28px) saturate(180%)',
                WebkitBackdropFilter: 'blur(28px) saturate(180%)',
                border: '1px solid rgba(255, 255, 255, 0.16)',
                boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.2)',
                fontSize: 11,
                color: 'rgba(245, 245, 247, 0.8)',
              }}
            >
              <Clock size={12} color="#e5e5ea" />
              空间聆听 {formatHoursMinutes(listeningSummary.totalListenedMs)}
              {listeningSummary.lateNightPlays > 0 && ` · 深夜 ${listeningSummary.lateNightPlays} 曲`}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Apple iOS Frosted Glass Dashboard Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1.15fr 1.15fr',
          gap: 16,
          minHeight: 186,
          pointerEvents: 'auto',
        }}
      >
        {/* Library & Recent Plays Card */}
        <MeloGlass style={{ padding: '16px 20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 16, fontWeight: 600, color: '#ffffff' }}>我的曲库</span>
              <span style={{ fontSize: 12, color: 'var(--mh-mist)' }}>
                <Music size={12} style={{ verticalAlign: -1, marginRight: 3 }} />
                {tracks.length} 首
              </span>
              {favCount > 0 && (
                <span style={{ fontSize: 12, color: '#f5f5f7' }}>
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
            {homeList.map((t) => (
              <button
                key={t.trackId}
                onClick={() =>
                  void playTrackFromList(
                    tracks.map((x) => x.trackId),
                    t.trackId,
                    'manual',
                    true
                  )
                }
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '6px 10px',
                  borderRadius: 10,
                  border: 'none',
                  background:
                    currentTrack?.trackId === t.trackId
                      ? 'rgba(255, 255, 255, 0.14)'
                      : 'transparent',
                  color: '#f5f5f7',
                  cursor: 'pointer',
                  fontSize: 13,
                  textAlign: 'left',
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {t.title}
                </span>
                <span style={{ fontSize: 11, color: 'var(--mh-text-muted)', marginLeft: 12 }}>
                  {t.artist}
                </span>
              </button>
            ))}
          </div>
        </MeloGlass>

        {/* Interactive 3D Particle Formations Card */}
        <MeloGlass style={{ padding: '16px 20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <span style={{ fontSize: 16, fontWeight: 600, color: '#ffffff' }}>3D 空间粒子矩阵</span>
            <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
              单击星域触发波纹 · 共 10 种静谧形态
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, height: 112 }}>
            {spatialFormations.map((fm) => {
              const isSelected = visual.scene === 'startide' && visual.startidePreset === fm.id;
              return (
                <button
                  key={fm.id}
                  data-testid={`home-formation-${fm.id}`}
                  onClick={() => void enterFormation(fm.id)}
                  style={{
                    background: fm.bg,
                    border: isSelected
                      ? '1px solid rgba(255, 255, 255, 0.56)'
                      : '1px solid rgba(255, 255, 255, 0.13)',
                    boxShadow: isSelected
                      ? 'inset 0 1px 0 rgba(255, 255, 255, 0.3), 0 8px 22px rgba(0, 0, 0, 0.35)'
                      : 'inset 0 1px 0 rgba(255, 255, 255, 0.14)',
                    borderRadius: 16,
                    color: '#f5f5f7',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    transition: 'transform 160ms ease, border-color 160ms ease',
                  }}
                >
                  {fm.icon}
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{fm.name}</span>
                  <span style={{ fontSize: 10, opacity: 0.68 }}>{fm.sub}</span>
                </button>
              );
            })}
          </div>
        </MeloGlass>
      </div>
    </div>
  );
};
