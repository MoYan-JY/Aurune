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
      bg: 'linear-gradient(155deg, rgba(var(--mh-accent-rgb), 0.1), rgba(10, 8, 6, 0.14))',
      icon: <Orbit size={20} color="var(--mh-accent)" />,
    },
    {
      id: 'blackhole_accretion',
      name: '黑洞吸积盘',
      sub: '视界光环透镜',
      bg: 'linear-gradient(155deg, rgba(var(--mh-accent-rgb), 0.08), rgba(10, 8, 6, 0.14))',
      icon: <Atom size={20} color="var(--mh-accent-soft)" />,
    },
    {
      id: 'tidal_ring',
      name: '星环轨道',
      sub: '土星核三层环',
      bg: 'linear-gradient(155deg, rgba(var(--mh-accent-rgb), 0.08), rgba(10, 8, 6, 0.14))',
      icon: <Disc3 size={20} color="var(--mh-accent-soft)" />,
    },
    {
      id: 'sound_contour',
      name: '声波地形',
      sub: 'FFT 3D 声学海',
      bg: 'linear-gradient(155deg, rgba(var(--mh-accent-rgb), 0.08), rgba(10, 8, 6, 0.14))',
      icon: <Waves size={20} color="var(--mh-accent-soft)" />,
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
        pointerEvents: 'none',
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
                background: 'linear-gradient(90deg, var(--mh-accent), transparent)',
                display: 'inline-block',
              }}
            />
            <span style={{ color: 'var(--mh-accent)', fontSize: 12, letterSpacing: 2.4 }}>
              3D SPATIAL SOUNDSTAGE · 黑金声场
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
              className="mh-btn mh-btn-ghost"
              style={{ padding: '10px 14px', fontSize: 13, color: 'var(--mh-accent-soft)' }}
              onClick={() => void askAiCopilot('等这首播完，接一首人声少一点的')}
            >
              <Sparkles size={14} color="var(--mh-accent)" /> “接一首人声少一点的”
            </button>
          </div>
        </div>

        <div style={{ textAlign: 'right', paddingRight: 6, pointerEvents: 'auto' }}>
          <div
            style={{
              fontSize: 42,
              fontWeight: 200,
              letterSpacing: 2,
              color: 'var(--mh-accent-soft)',
              textShadow: '0 4px 22px rgba(var(--mh-accent-rgb), 0.22)',
            }}
          >
            {clockStr}
          </div>
          <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginTop: 2 }}>{dateStr}</div>
          {listeningSummary && (
            <div
              style={{
                marginTop: 12,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '5px 12px',
                borderRadius: 999,
                background: 'rgba(12, 10, 8, 0.14)',
                backdropFilter: 'blur(var(--mh-glass-blur))',
                WebkitBackdropFilter: 'blur(var(--mh-glass-blur))',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
                boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.2)',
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
          gap: 16,
          minHeight: 186,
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
                      ? 'rgba(var(--mh-accent-rgb), 0.16)'
                      : 'transparent',
                  color: currentTrack?.trackId === t.trackId ? 'var(--mh-accent-soft)' : '#f7f4ee',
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

        {/* Interactive 3D Particle Formations Card (switches formation in-place without playing or clearing custom bg!) */}
        <MeloGlass style={{ padding: '16px 20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <span style={{ fontSize: 16, fontWeight: 600, color: '#fffdf8' }}>3D 空间粒子矩阵</span>
            <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
              点击切换粒子形态（保留自选背景 · 不打断播放）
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
                  onClick={() => void selectFormation(fm.id)}
                  style={{
                    background: fm.bg,
                    border: isSelected
                      ? '1px solid rgba(var(--mh-accent-rgb), 0.78)'
                      : '1px solid rgba(var(--mh-accent-rgb), 0.2)',
                    boxShadow: isSelected
                      ? 'inset 0 1px 0 rgba(255, 255, 255, 0.28), 0 8px 22px rgba(var(--mh-accent-rgb), 0.16)'
                      : 'inset 0 1px 0 rgba(255, 255, 255, 0.12)',
                    borderRadius: 16,
                    color: '#fffdf8',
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
