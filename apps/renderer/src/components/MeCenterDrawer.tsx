import React, { useEffect, useState } from 'react';
import {
  Activity,
  Clock,
  Cpu,
  Download,
  FolderOpen,
  Heart,
  Image as ImageIcon,
  ListMusic,
  LogIn,
  LogOut,
  Monitor,
  Moon,
  Music,
  Palette,
  RefreshCw,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Upload,
  User,
  Volume2,
  X,
} from 'lucide-react';
import type { EqPresetId, ProviderId, QualityTier } from '@meloharbor/shared';
import { EQ_FREQUENCIES, EQ_PRESETS } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { OpenSourceNoticesCard } from './OpenSourceNoticesCard';
import { PlatformLogoBadge } from './PlatformBadge';
import { usePlayerStore } from '../stores/usePlayerStore';

type MeTab = 'profile' | 'theme' | 'audio' | 'system';

const THEME_PRESETS = [
  { id: 'black_gold', name: '黑金典藏（默认）', hex: '#e6c37a' },
  { id: 'champagne_rose', name: '黑曜玫瑰金', hex: '#e8a2ad' },
  { id: 'obsidian_white', name: '极简星银白', hex: '#f2f2f7' },
  { id: 'deep_sapphire', name: '深空苍蓝', hex: '#6cb8ff' },
  { id: 'emerald_night', name: '黑金翡翠绿', hex: '#63d6a9' },
  { id: 'nebula_violet', name: '暗夜星云紫', hex: '#b695ff' },
];

function formatDurationHm(ms: number): string {
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins} 分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

export const MeCenterDrawer: React.FC = () => {
  const open = usePlayerStore((s) => s.mePanelOpen);
  const setOpen = usePlayerStore((s) => s.setMePanelOpen);
  const setScenePanelOpen = usePlayerStore((s) => s.setScenePanelOpen);
  const setWrappedModalOpen = usePlayerStore((s) => s.setWrappedModalOpen);
  const navigate = usePlayerStore((s) => s.navigate);
  const settings = usePlayerStore((s) => s.settings);
  const tracks = usePlayerStore((s) => s.tracks);
  const playlists = usePlayerStore((s) => s.playlists);
  const listeningSummary = usePlayerStore((s) => s.listeningSummary);
  const providerAccounts = usePlayerStore((s) => s.providerAccounts);
  const sleepTimer = usePlayerStore((s) => s.sleepTimer);
  const desktopLyricsOpen = usePlayerStore((s) => s.desktopLyricsOpen);
  const desktopLyricsLocked = usePlayerStore((s) => s.desktopLyricsLocked);
  const miniCapsuleOpen = usePlayerStore((s) => s.miniCapsuleOpen);
  const perfHudOpen = usePlayerStore((s) => s.perfHudOpen);

  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const updateAudioSettings = usePlayerStore((s) => s.updateAudioSettings);
  const updateDesktopSettings = usePlayerStore((s) => s.updateDesktopSettings);
  const importAudioFiles = usePlayerStore((s) => s.importAudioFiles);
  const importAudioFolder = usePlayerStore((s) => s.importAudioFolder);
  const pickBackgroundImage = usePlayerStore((s) => s.pickBackgroundImage);
  const pickCurrentTrackCover = usePlayerStore((s) => s.pickCurrentTrackCover);
  const refreshLibrary = usePlayerStore((s) => s.refreshLibrary);
  const loginProvider = usePlayerStore((s) => s.loginProvider);
  const syncProviderPlaylists = usePlayerStore((s) => s.syncProviderPlaylists);
  const syncAllProviders = usePlayerStore((s) => s.syncAllProviders);
  const logoutProvider = usePlayerStore((s) => s.logoutProvider);
  const setSleepTimer = usePlayerStore((s) => s.setSleepTimer);
  const toggleDesktopLyrics = usePlayerStore((s) => s.toggleDesktopLyrics);
  const toggleDesktopLyricsLock = usePlayerStore((s) => s.toggleDesktopLyricsLock);
  const toggleMiniCapsule = usePlayerStore((s) => s.toggleMiniCapsule);
  const setPerfHudOpen = usePlayerStore((s) => s.setPerfHudOpen);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [tab, setTab] = useState<MeTab>('profile');
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [aiApiKeyInput, setAiApiKeyInput] = useState('');
  const [aiBaseUrl, setAiBaseUrl] = useState(settings.ai.baseUrl);
  const [aiModel, setAiModel] = useState(settings.ai.model);
  const [rescanningCovers, setRescanningCovers] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAiBaseUrl(settings.ai.baseUrl);
    setAiModel(settings.ai.model);
    if (navigator.mediaDevices?.enumerateDevices) {
      void navigator.mediaDevices.enumerateDevices().then((devs) => {
        setAudioDevices(devs.filter((d) => d.kind === 'audiooutput'));
      });
    }
  }, [open, settings.ai.baseUrl, settings.ai.model]);

  if (!open) return null;

  const { visual, audio, desktop, ai } = settings;
  const favCount = tracks.filter((t) => t.isFavorite).length;
  const curAccent = visual.themeAccent || '#e6c37a';
  const curGlassOpacity = typeof visual.glassOpacity === 'number' ? visual.glassOpacity : 0.02;
  const curGlassBlur = typeof visual.glassBlur === 'number' ? visual.glassBlur : 4;

  const handleRescanCovers = async () => {
    if (rescanningCovers) return;
    setRescanningCovers(true);
    try {
      const rep = await window.meloharbor.libraryRescanMissingCovers();
      await refreshLibrary();
      pushToast(
        rep.extracted > 0
          ? `已成功提取 ${rep.extracted} 首歌曲的专辑封面`
          : `已检查 ${rep.checked} 首曲目，所有内嵌与同目录封面均已就绪`,
        rep.extracted > 0 ? 'success' : 'info'
      );
    } finally {
      setRescanningCovers(false);
    }
  };

  return (
    <MeloGlass
      dense
      data-testid="me-panel"
      style={{
        position: 'fixed',
        top: 66,
        right: 22,
        bottom: 94,
        width: 416,
        zIndex: 64,
        padding: 18,
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div
              style={{
                width: 30,
                height: 30,
                borderRadius: '50%',
                background: 'rgba(var(--mh-accent-rgb), 0.16)',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.48)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <User size={15} color="var(--mh-accent)" />
            </div>
            <div>
              <div style={{ fontSize: 16, fontWeight: 600, color: '#fffdf8' }}>我的 · 个人中心与全部设置</div>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>曲库档案 · 黑金主题调试 · 音频与系统</div>
            </div>
          </div>
          <button className="mh-btn mh-btn-ghost" style={{ padding: 5 }} onClick={() => setOpen(false)}>
            <X size={17} />
          </button>
        </div>

        {/* 4 Integrated Tabs */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5, marginBottom: 14 }}>
          <button
            data-testid="me-tab-profile"
            className={`mh-btn ${tab === 'profile' ? 'mh-btn-active' : ''}`}
            style={{ fontSize: 11, padding: '6px 4px' }}
            onClick={() => setTab('profile')}
          >
            <User size={12} /> 总览
          </button>
          <button
            data-testid="me-tab-theme"
            className={`mh-btn ${tab === 'theme' ? 'mh-btn-active' : ''}`}
            style={{ fontSize: 11, padding: '6px 4px' }}
            onClick={() => setTab('theme')}
          >
            <Palette size={12} /> 外观主题
          </button>
          <button
            data-testid="me-tab-audio"
            className={`mh-btn ${tab === 'audio' ? 'mh-btn-active' : ''}`}
            style={{ fontSize: 11, padding: '6px 4px' }}
            onClick={() => setTab('audio')}
          >
            <Sliders size={12} /> 音频工坊
          </button>
          <button
            data-testid="me-tab-system"
            className={`mh-btn ${tab === 'system' ? 'mh-btn-active' : ''}`}
            style={{ fontSize: 11, padding: '6px 4px' }}
            onClick={() => setTab('system')}
          >
            <Monitor size={12} /> 桌面与 AI
          </button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflowY: 'auto', paddingRight: 4, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* TAB 1: PROFILE, STATS, LIBRARY & MULTI-PLATFORM ACCOUNTS */}
          {tab === 'profile' && (
            <>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: 8,
                }}
              >
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 14,
                    background: 'rgba(255,255,255,0.035)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.2)',
                  }}
                >
                  <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                    <Music size={11} style={{ verticalAlign: -1, marginRight: 3 }} /> 曲库总数
                  </div>
                  <div style={{ fontSize: 20, fontWeight: 600, color: 'var(--mh-accent)', marginTop: 4 }}>
                    {tracks.length}
                  </div>
                </div>
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 14,
                    background: 'rgba(255,255,255,0.035)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.2)',
                  }}
                >
                  <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                    <Heart size={11} style={{ verticalAlign: -1, marginRight: 3 }} /> 我喜欢
                  </div>
                  <div style={{ fontSize: 20, fontWeight: 600, color: '#fffdf8', marginTop: 4 }}>{favCount}</div>
                </div>
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 14,
                    background: 'rgba(255,255,255,0.035)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.2)',
                  }}
                >
                  <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                    <ListMusic size={11} style={{ verticalAlign: -1, marginRight: 3 }} /> 歌单数
                  </div>
                  <div style={{ fontSize: 20, fontWeight: 600, color: '#fffdf8', marginTop: 4 }}>
                    {playlists.length}
                  </div>
                </div>
              </div>

              {listeningSummary && (
                <div
                  style={{
                    padding: '10px 14px',
                    borderRadius: 14,
                    background: 'rgba(var(--mh-accent-rgb), 0.07)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 12,
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#fffdf8' }}>
                    <Clock size={14} color="var(--mh-accent)" />
                    累计聆听 {formatDurationHm(listeningSummary.totalListenedMs)}
                  </span>
                  <button
                    className="mh-btn mh-btn-ghost"
                    style={{ fontSize: 11, padding: '2px 8px', color: 'var(--mh-accent)' }}
                    onClick={() => {
                      setOpen(false);
                      setWrappedModalOpen(true);
                    }}
                  >
                    时光年鉴 →
                  </button>
                </div>
              )}

              {/* Quick Actions */}
              <div>
                <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 6 }}>常用操作与曲库维护</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  <button
                    className="mh-btn"
                    style={{ fontSize: 12 }}
                    onClick={() => {
                      setOpen(false);
                      navigate('library');
                    }}
                  >
                    <Music size={13} color="var(--mh-accent)" /> 打开音乐曲库
                  </button>
                  <button
                    className="mh-btn"
                    style={{ fontSize: 12 }}
                    onClick={() => {
                      setOpen(false);
                      setScenePanelOpen(true);
                    }}
                  >
                    <SlidersHorizontal size={13} color="var(--mh-accent)" /> 打开 3D 调景
                  </button>
                  <button className="mh-btn" style={{ fontSize: 12 }} onClick={() => void importAudioFiles()}>
                    <FolderOpen size={13} /> 导入本地歌曲
                  </button>
                  <button className="mh-btn" style={{ fontSize: 12 }} onClick={() => void importAudioFolder()}>
                    <FolderOpen size={13} /> 导入音乐文件夹
                  </button>
                  <button className="mh-btn" style={{ fontSize: 12 }} onClick={() => void pickBackgroundImage()}>
                    <ImageIcon size={13} color="var(--mh-accent)" /> 导入舞台背景图
                  </button>
                  <button className="mh-btn" style={{ fontSize: 12 }} onClick={() => void pickCurrentTrackCover()}>
                    <ImageIcon size={13} /> 替换当前歌封面
                  </button>
                </div>
                <button
                  data-testid="me-rescan-covers-btn"
                  className="mh-btn mh-btn-gold"
                  style={{ width: '100%', fontSize: 12, marginTop: 8 }}
                  disabled={rescanningCovers}
                  onClick={() => void handleRescanCovers()}
                >
                  <RefreshCw size={13} /> {rescanningCovers ? '正在深度扫描歌曲封面…' : '一键补扫全部本地歌曲内嵌封面'}
                </button>
              </div>

              {/* Multi-Platform Accounts */}
              <div style={{ borderTop: '1px solid rgba(var(--mh-accent-rgb), 0.16)', paddingTop: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 12, color: 'var(--mh-mist)' }}>我的平台账号授权（支持四平台同时登录同步）</span>
                  <button
                    className="mh-btn"
                    style={{ fontSize: 11, padding: '3px 8px' }}
                    onClick={() => void syncAllProviders()}
                  >
                    <RefreshCw size={11} /> 全部同步
                  </button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                  {(['netease', 'kugou', 'qq', 'qishui'] as ProviderId[]).map((pid) => {
                    const acc = providerAccounts.find((a) => a.provider === pid);
                    const labels: Record<ProviderId, string> = {
                      netease: '网易云音乐',
                      kugou: '酷狗音乐',
                      qq: 'QQ 音乐',
                      qishui: '汽水音乐',
                      navidrome: 'Navidrome NAS',
                    };
                    return (
                      <div
                        key={pid}
                        style={{
                          padding: '9px 12px',
                          borderRadius: 12,
                          background: 'rgba(255,255,255,0.03)',
                          border: '1px solid rgba(var(--mh-accent-rgb), 0.18)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: '#fffdf8' }}>
                            <PlatformLogoBadge source={pid} size={15} />
                            {labels[pid]}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--mh-text-muted)' }}>
                            {acc?.loggedIn ? `已授权：${acc.nickname || acc.userId}` : '未登录 · DPAPI 安全隔离'}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 5 }}>
                          {!acc?.loggedIn ? (
                            <button
                              className="mh-btn"
                              style={{ fontSize: 11, padding: '4px 10px' }}
                              onClick={() => void loginProvider(pid)}
                            >
                              <LogIn size={11} /> 登录
                            </button>
                          ) : (
                            <>
                              <button
                                className="mh-btn"
                                style={{ fontSize: 11, padding: '4px 8px' }}
                                onClick={() => void syncProviderPlaylists(pid)}
                              >
                                同步
                              </button>
                              <button
                                className="mh-btn"
                                style={{ fontSize: 11, padding: '4px 8px', color: '#f3a48e' }}
                                onClick={() => void logoutProvider(pid)}
                              >
                                <LogOut size={11} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Brand Copyright & Author Attribution */}
              <div
                data-testid="me-copyright-card"
                style={{
                  borderTop: '1px solid rgba(var(--mh-accent-rgb), 0.16)',
                  paddingTop: 12,
                  marginTop: 2,
                }}
              >
                <div
                  style={{
                    padding: '11px 14px',
                    borderRadius: 14,
                    background: 'rgba(var(--mh-accent-rgb), 0.06)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                    fontSize: 12,
                  }}
                >
                  <div style={{ fontWeight: 600, color: 'var(--mh-accent-soft)' }}>音栈 MeloHarbor v1.0 旗舰版</div>
                  <div style={{ color: 'var(--mh-mist)' }}>版权归属：青岛萬视工坊传媒工作室</div>
                  <div style={{ color: 'var(--mh-text-muted)' }}>作者：MoYan</div>
                </div>
              </div>
            </>
          )}

          {/* TAB 2: BLACK-GOLD THEME & TRANSPARENT GLASS CUSTOMIZER */}
          {tab === 'theme' && (
            <>
              <div>
                <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 8 }}>
                  界面色调预设（默认黑金典藏，支持随时自由调色）
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  {THEME_PRESETS.map((tp) => {
                    const active = curAccent.toLowerCase() === tp.hex.toLowerCase();
                    return (
                      <button
                        key={tp.id}
                        data-testid={`theme-preset-${tp.id}`}
                        className={`mh-btn ${active ? 'mh-btn-active' : ''}`}
                        style={{ justifyContent: 'flex-start', fontSize: 12, padding: '7px 10px' }}
                        onClick={() => void updateVisualSettings({ themeAccent: tp.hex })}
                      >
                        <span
                          style={{
                            width: 14,
                            height: 14,
                            borderRadius: '50%',
                            background: tp.hex,
                            border: '1px solid rgba(255,255,255,0.45)',
                            flexShrink: 0,
                          }}
                        />
                        <span>{tp.name}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Custom Color Picker */}
                <div
                  style={{
                    marginTop: 10,
                    padding: '9px 12px',
                    borderRadius: 12,
                    background: 'rgba(255,255,255,0.035)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.2)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <span style={{ fontSize: 12, color: '#fffdf8' }}>自定义主题主色</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 11, color: 'var(--mh-mist)', fontFamily: 'monospace' }}>
                      {curAccent.toUpperCase()}
                    </span>
                    <input
                      data-testid="theme-color-picker"
                      type="color"
                      value={curAccent}
                      onChange={(e) => void updateVisualSettings({ themeAccent: e.target.value })}
                      style={{
                        width: 30,
                        height: 24,
                        border: 'none',
                        background: 'transparent',
                        cursor: 'pointer',
                        padding: 0,
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Transparent Glass Optics Sliders */}
              <div
                style={{
                  borderTop: '1px solid rgba(var(--mh-accent-rgb), 0.14)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ fontSize: 12, color: 'var(--mh-mist)' }}>透明玻璃材质微调（默认清透光学玻璃）</div>

                <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>玻璃底色浓度（越低越透明）</span>
                    <span>{Math.round(curGlassOpacity * 100)}%</span>
                  </span>
                  <input
                    className="mh-slider"
                    type="range"
                    min={0}
                    max={0.45}
                    step={0.01}
                    value={curGlassOpacity}
                    onChange={(e) => void updateVisualSettings({ glassOpacity: Number(e.target.value) })}
                  />
                </label>

                <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>玻璃光学模糊（0px 纯透明 ~ 36px 磨砂）</span>
                    <span>{curGlassBlur}px</span>
                  </span>
                  <input
                    className="mh-slider"
                    type="range"
                    min={0}
                    max={36}
                    step={1}
                    value={curGlassBlur}
                    onChange={(e) => void updateVisualSettings({ glassBlur: Number(e.target.value) })}
                  />
                </label>

                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={visual.glassDispersion}
                    onChange={(e) => void updateVisualSettings({ glassDispersion: e.target.checked })}
                  />
                  启用透明玻璃边缘高光倒角
                </label>

                <button
                  className="mh-btn"
                  style={{ fontSize: 11, padding: '6px 10px' }}
                  onClick={() =>
                    void updateVisualSettings({
                      themeAccent: '#e6c37a',
                      glassOpacity: 0.02,
                      glassBlur: 4,
                    })
                  }
                >
                  <Sparkles size={12} color="var(--mh-accent)" /> 恢复默认「黑金 + 液态水晶玻璃」
                </button>
              </div>

              {/* Quality Tier */}
              <div style={{ borderTop: '1px solid rgba(var(--mh-accent-rgb), 0.14)', paddingTop: 12 }}>
                <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 6 }}>画质与能耗档位（四档）</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5 }}>
                  {(
                    [
                      ['ultra', '极致 60'],
                      ['balanced', '平衡 60'],
                      ['eco', '省电 30'],
                      ['still', '零动效'],
                    ] as Array<[QualityTier, string]>
                  ).map(([tier, label]) => (
                    <button
                      key={tier}
                      className={`mh-btn ${visual.qualityTier === tier ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 11, padding: '6px 4px' }}
                      onClick={() => void updateVisualSettings({ qualityTier: tier, autoQualityTier: false })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Export / Import Scene Pack */}
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  className="mh-btn"
                  style={{ flex: 1, fontSize: 12 }}
                  onClick={async () => {
                    const res = await window.meloharbor.exportScenePack('我的黑金透明声场');
                    if (res.saved) pushToast('已导出 .meloscene 场景包（零账号隐私）', 'success');
                  }}
                >
                  <Download size={13} /> 导出场景包
                </button>
                <button
                  className="mh-btn"
                  style={{ flex: 1, fontSize: 12 }}
                  onClick={async () => {
                    const res = await window.meloharbor.importScenePack();
                    if (res.imported && res.settings) {
                      usePlayerStore.setState({ settings: res.settings });
                      pushToast(`已导入场景包「${res.pack?.name}」`, 'success');
                    } else if (res.error) {
                      pushToast(`导入失败：${res.error}`, 'warn');
                    }
                  }}
                >
                  <Upload size={13} /> 导入场景包
                </button>
              </div>
            </>
          )}

          {/* TAB 3: AUDIO CRAFT SETTINGS */}
          {tab === 'audio' && (
            <>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={audio.gaplessEnabled}
                    onChange={(e) => void updateAudioSettings({ gaplessEnabled: e.target.checked })}
                  />
                  现场专辑 Gapless 0ms 真无缝衔接
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={audio.replayGainEnabled}
                    onChange={(e) => void updateAudioSettings({ replayGainEnabled: e.target.checked })}
                  />
                  EBU R128 跨平台响度标准化（目标 {audio.targetLufs} LUFS）
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={audio.crossfadeEnabled}
                    onChange={(e) => void updateAudioSettings({ crossfadeEnabled: e.target.checked })}
                  />
                  平滑 Crossfade / AutoMix（{audio.crossfadeSec.toFixed(1)}s）
                </label>
                {audio.crossfadeEnabled && (
                  <input
                    className="mh-slider"
                    type="range"
                    min={1}
                    max={10}
                    step={0.5}
                    value={audio.crossfadeSec}
                    onChange={(e) => void updateAudioSettings({ crossfadeSec: Number(e.target.value) })}
                  />
                )}
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>10 段专业均衡器 (EQ)</span>
                  <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={audio.eqEnabled}
                      onChange={(e) => void updateAudioSettings({ eqEnabled: e.target.checked })}
                    />
                    启用 EQ
                  </label>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 10 }}>
                  {(Object.keys(EQ_PRESETS) as Array<Exclude<EqPresetId, 'custom'>>).map((key) => (
                    <button
                      key={key}
                      className={`mh-btn ${audio.eqPreset === key ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 11, padding: '4px 9px' }}
                      onClick={() =>
                        void updateAudioSettings({
                          eqEnabled: true,
                          eqPreset: key,
                          eqBands: [...EQ_PRESETS[key].bands],
                        })
                      }
                    >
                      {EQ_PRESETS[key].label}
                    </button>
                  ))}
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(5, 1fr)',
                    gap: 8,
                    padding: 10,
                    borderRadius: 12,
                    background: 'rgba(255,255,255,0.035)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.16)',
                    opacity: audio.eqEnabled ? 1 : 0.45,
                  }}
                >
                  {EQ_FREQUENCIES.map((freq, idx) => (
                    <div key={freq} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                      <span style={{ fontSize: 10, color: 'var(--mh-accent)' }}>
                        {(audio.eqBands[idx] ?? 0) > 0 ? '+' : ''}
                        {(audio.eqBands[idx] ?? 0).toFixed(1)}
                      </span>
                      <input
                        className="mh-slider"
                        type="range"
                        min={-12}
                        max={12}
                        step={0.5}
                        value={audio.eqBands[idx] ?? 0}
                        onChange={(e) => {
                          const next = [...audio.eqBands];
                          next[idx] = Number(e.target.value);
                          void updateAudioSettings({ eqEnabled: true, eqPreset: 'custom', eqBands: next });
                        }}
                        style={{ width: 52 }}
                      />
                      <span style={{ fontSize: 10, color: 'var(--mh-mist)' }}>
                        {freq >= 1000 ? `${freq / 1000}k` : freq}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>播放倍速</span>
                  <span>{audio.playbackRate.toFixed(2)}x</span>
                </span>
                <input
                  className="mh-slider"
                  type="range"
                  min={0.5}
                  max={1.75}
                  step={0.05}
                  value={audio.playbackRate}
                  onChange={(e) => void updateAudioSettings({ playbackRate: Number(e.target.value) })}
                />
              </label>

              <div>
                <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 5 }}>
                  <Volume2 size={12} style={{ verticalAlign: -1, marginRight: 4 }} />
                  音频输出设备热切换
                </div>
                <select
                  value={audio.outputDeviceId}
                  onChange={(e) => void updateAudioSettings({ outputDeviceId: e.target.value })}
                  style={{
                    width: '100%',
                    padding: '7px 10px',
                    borderRadius: 10,
                    background: 'rgba(14,12,10,0.86)',
                    color: '#fffdf8',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                    fontSize: 12,
                  }}
                >
                  <option value="default">系统默认音频设备</option>
                  {audioDevices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `音频设备 (${d.deviceId.slice(0, 8)})`}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 6 }}>
                  <Moon size={12} style={{ verticalAlign: -1, marginRight: 4 }} />
                  睡眠渐弱定时（结束前 10 秒温柔淡出）
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                  <button
                    className={`mh-btn ${sleepTimer.mode === 'minutes' ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 11 }}
                    onClick={() => void setSleepTimer('minutes', 15)}
                  >
                    15 分钟
                  </button>
                  <button className="mh-btn" style={{ fontSize: 11 }} onClick={() => void setSleepTimer('minutes', 30)}>
                    30 分钟
                  </button>
                  <button className="mh-btn" style={{ fontSize: 11 }} onClick={() => void setSleepTimer('minutes', 60)}>
                    60 分钟
                  </button>
                  <button
                    className={`mh-btn ${sleepTimer.mode === 'end_of_track' ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 11 }}
                    onClick={() => void setSleepTimer('end_of_track')}
                  >
                    播完本首
                  </button>
                  <button
                    className={`mh-btn ${sleepTimer.mode === 'end_of_album' ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 11 }}
                    onClick={() => void setSleepTimer('end_of_album')}
                  >
                    播完本专辑
                  </button>
                  <button
                    className="mh-btn"
                    style={{ fontSize: 11, color: '#ff9fa8' }}
                    onClick={() => void setSleepTimer('off')}
                  >
                    关闭定时
                  </button>
                </div>
              </div>
            </>
          )}

          {/* TAB 4: DESKTOP & AI SETTINGS */}
          {tab === 'system' && (
            <>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Windows 桌面融合</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  <button
                    className={`mh-btn ${desktopLyricsOpen ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 12 }}
                    onClick={() => void toggleDesktopLyrics()}
                  >
                    桌面悬浮歌词
                  </button>
                  <button
                    className={`mh-btn ${desktopLyricsLocked ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 12 }}
                    onClick={() => void toggleDesktopLyricsLock()}
                  >
                    {desktopLyricsLocked ? '已锁(鼠标穿透)' : '已解锁(可拖动)'}
                  </button>
                  <button
                    className={`mh-btn ${miniCapsuleOpen ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 12 }}
                    onClick={() => void toggleMiniCapsule()}
                  >
                    迷你悬浮胶囊窗
                  </button>
                  <button
                    className={`mh-btn ${perfHudOpen ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 12 }}
                    onClick={() => setPerfHudOpen(!perfHudOpen)}
                  >
                    <Activity size={13} /> 性能诊断浮层
                  </button>
                </div>

                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginTop: 4 }}>
                  <input
                    data-testid="me-toggle-taskbar-widget"
                    type="checkbox"
                    checked={desktop.taskbarWidgetEnabled !== false}
                    onChange={(e) => void updateDesktopSettings({ taskbarWidgetEnabled: e.target.checked })}
                  />
                  屏幕下方任务栏小部件（默认开，可随时关闭）
                </label>
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={desktop.closeToTray}
                    onChange={(e) => void updateDesktopSettings({ closeToTray: e.target.checked })}
                  />
                  关闭主窗口时最小化至系统托盘
                </label>
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={desktop.globalHotkeysEnabled}
                    onChange={(e) => void updateDesktopSettings({ globalHotkeysEnabled: e.target.checked })}
                  />
                  启用全局媒体键与桌面歌词快捷键 (Ctrl+Alt+L)
                </label>
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={desktop.preferredLocalLossless}
                    onChange={(e) => void updateDesktopSettings({ preferredLocalLossless: e.target.checked })}
                  />
                  在线曲目自动优先匹配本地无损 FLAC/WAV
                </label>
              </div>

              <div
                style={{
                  borderTop: '1px solid rgba(var(--mh-accent-rgb), 0.16)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 600 }}>
                  <Cpu size={13} style={{ verticalAlign: -2, marginRight: 5, color: 'var(--mh-accent)' }} />
                  AI 听歌副驾 2.0 引擎配置
                </div>
                <select
                  value={ai.mode}
                  onChange={async (e) => {
                    const nextAi = await window.meloharbor.aiUpdateConfig({
                      mode: e.target.value as typeof ai.mode,
                    });
                    usePlayerStore.setState((s) => ({ settings: { ...s.settings, ai: nextAi } }));
                  }}
                  style={{
                    width: '100%',
                    padding: '7px 10px',
                    borderRadius: 10,
                    background: 'rgba(14,12,10,0.86)',
                    color: '#fffdf8',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                    fontSize: 12,
                  }}
                >
                  <option value="offline_rules">纯离线中文声学规则引擎（零网络 · 毫秒级）</option>
                  <option value="ollama">本地 Ollama（断网自动回退声学规则）</option>
                  <option value="openai_compatible">自定义 OpenAI 兼容 API（Gemini / DeepSeek 等）</option>
                </select>

                {ai.mode !== 'offline_rules' && (
                  <>
                    <input
                      value={aiBaseUrl}
                      onChange={(e) => setAiBaseUrl(e.target.value)}
                      placeholder="API Base URL (如 http://127.0.0.1:11434/v1)"
                      style={{
                        padding: 7,
                        borderRadius: 10,
                        background: 'rgba(255,255,255,0.05)',
                        border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                        color: '#fff',
                        fontSize: 12,
                      }}
                    />
                    <input
                      value={aiModel}
                      onChange={(e) => setAiModel(e.target.value)}
                      placeholder="模型名称 (如 qwen2.5:7b / gemini-2.5-flash)"
                      style={{
                        padding: 7,
                        borderRadius: 10,
                        background: 'rgba(255,255,255,0.05)',
                        border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                        color: '#fff',
                        fontSize: 12,
                      }}
                    />
                    {ai.mode === 'openai_compatible' && (
                      <input
                        type="password"
                        value={aiApiKeyInput}
                        onChange={(e) => setAiApiKeyInput(e.target.value)}
                        placeholder={ai.hasApiKey ? '已安全加密存储至 DPAPI（留空保持不变）' : '输入 API Key（DPAPI 加密存储）'}
                        style={{
                          padding: 7,
                          borderRadius: 10,
                          background: 'rgba(255,255,255,0.05)',
                          border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                          color: '#fff',
                          fontSize: 12,
                        }}
                      />
                    )}
                    <button
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 12 }}
                      onClick={async () => {
                        if (aiApiKeyInput.trim()) {
                          await window.meloharbor.aiSetApiKey(aiApiKeyInput.trim());
                          setAiApiKeyInput('');
                        }
                        const updatedAi = await window.meloharbor.aiUpdateConfig({
                          baseUrl: aiBaseUrl.trim(),
                          model: aiModel.trim(),
                        });
                        usePlayerStore.setState((s) => ({ settings: { ...s.settings, ai: updatedAi } }));
                        pushToast('AI 听歌副驾引擎配置已安全保存', 'success');
                      }}
                    >
                      保存 AI 配置
                    </button>
                  </>
                )}
              </div>

              {/* Open-Source Licenses & Attribution (Bottom of Settings) */}
              <OpenSourceNoticesCard />
            </>
          )}
        </div>
      </div>
    </MeloGlass>
  );
};
