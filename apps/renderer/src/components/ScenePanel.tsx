// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useState } from 'react';
import {
  Activity,
  Cloud,
  Copy,
  Cpu,
  Download,
  Film,
  FolderOpen,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  Monitor,
  Moon,
  Orbit,
  Radio,
  RefreshCw,
  Shield,
  Sliders,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type {
  BeatFxMode,
  EqPresetId,
  QualityTier,
  SceneId,
  SpatialInteractionMode,
} from '@meloharbor/shared';
import { DEFAULT_APP_SETTINGS, EQ_FREQUENCIES, EQ_PRESETS } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { OpenSourceNoticesCard } from './OpenSourceNoticesCard';
import { MicroGuideCard } from './MicroGuideCard';
import { usePlayerStore } from '../stores/usePlayerStore';
import { SPATIAL_PRESET_CATALOG } from '../stage/SpatialParticleUniverse';

type PanelTab = 'visual' | 'audio' | 'system';

export const ScenePanel: React.FC = () => {
  const open = usePlayerStore((s) => s.scenePanelOpen);
  const setOpen = usePlayerStore((s) => s.setScenePanelOpen);
  const settings = usePlayerStore((s) => s.settings);
  const sleepTimer = usePlayerStore((s) => s.sleepTimer);
  const wallpaperEngineItems = usePlayerStore((s) => s.wallpaperEngineItems);
  const wallpaperEngineRoot = usePlayerStore((s) => s.wallpaperEngineRoot);
  const desktopLyricsOpen = usePlayerStore((s) => s.desktopLyricsOpen);
  const desktopLyricsLocked = usePlayerStore((s) => s.desktopLyricsLocked);
  const miniCapsuleOpen = usePlayerStore((s) => s.miniCapsuleOpen);
  const perfHudOpen = usePlayerStore((s) => s.perfHudOpen);
  const analysisStatus = usePlayerStore((s) => s.analysisStatus);
  const hifiStatus = usePlayerStore((s) => s.hifiStatus);
  const wallpaperStatus = usePlayerStore((s) => s.wallpaperStatus);
  const wallpaperDisplays = usePlayerStore((s) => s.wallpaperDisplays);
  const stageGatewayStatus = usePlayerStore((s) => s.stageGatewayStatus);
  const syncStatus = usePlayerStore((s) => s.syncStatus);
  const meloMods = usePlayerStore((s) => s.meloMods);
  const meloModSafeMode = usePlayerStore((s) => s.meloModSafeMode);

  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const updateAudioSettings = usePlayerStore((s) => s.updateAudioSettings);
  const updateDesktopSettings = usePlayerStore((s) => s.updateDesktopSettings);
  const refreshAnalysisStatus = usePlayerStore((s) => s.refreshAnalysisStatus);
  const probeHiFiMpv = usePlayerStore((s) => s.probeHiFiMpv);
  const toggleHiFiMode = usePlayerStore((s) => s.toggleHiFiMode);
  const refreshWallpaperState = usePlayerStore((s) => s.refreshWallpaperState);
  const toggleWallpaperMode = usePlayerStore((s) => s.toggleWallpaperMode);
  const refreshStageGateway = usePlayerStore((s) => s.refreshStageGateway);
  const configureStageGateway = usePlayerStore((s) => s.configureStageGateway);
  const rotateStageGatewayCode = usePlayerStore((s) => s.rotateStageGatewayCode);
  const refreshSyncStatus = usePlayerStore((s) => s.refreshSyncStatus);
  const refreshMeloMods = usePlayerStore((s) => s.refreshMeloMods);
  const resetOnboardingGuides = usePlayerStore((s) => s.resetOnboardingGuides);
  const pickBackgroundImage = usePlayerStore((s) => s.pickBackgroundImage);
  const pickCurrentTrackCover = usePlayerStore((s) => s.pickCurrentTrackCover);
  const setSleepTimer = usePlayerStore((s) => s.setSleepTimer);
  const scanWallpaperEngine = usePlayerStore((s) => s.scanWallpaperEngine);
  const toggleDesktopLyrics = usePlayerStore((s) => s.toggleDesktopLyrics);
  const toggleDesktopLyricsLock = usePlayerStore((s) => s.toggleDesktopLyricsLock);
  const toggleMiniCapsule = usePlayerStore((s) => s.toggleMiniCapsule);
  const setPerfHudOpen = usePlayerStore((s) => s.setPerfHudOpen);
  const setStageWorkbenchOpen = usePlayerStore((s) => s.setStageWorkbenchOpen);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [tab, setTab] = useState<PanelTab>('visual');
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [aiApiKeyInput, setAiApiKeyInput] = useState('');
  const [aiBaseUrl, setAiBaseUrl] = useState(settings.ai.baseUrl);
  const [aiModel, setAiModel] = useState(settings.ai.model);
  const [showWeList, setShowWeList] = useState(false);
  const [syncEndpoint, setSyncEndpoint] = useState(settings.desktop.sync?.endpointUrl || '');
  const [syncTokenInput, setSyncTokenInput] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAiBaseUrl(settings.ai.baseUrl);
    setAiModel(settings.ai.model);
    setSyncEndpoint(settings.desktop.sync?.endpointUrl || '');
    void refreshWallpaperState();
    void refreshStageGateway();
    void refreshSyncStatus();
    void refreshMeloMods();
    if (navigator.mediaDevices?.enumerateDevices) {
      void navigator.mediaDevices.enumerateDevices().then((devs) => {
        setAudioDevices(devs.filter((d) => d.kind === 'audiooutput'));
      });
    }
    void refreshAnalysisStatus();
  }, [open, settings.ai.baseUrl, settings.ai.model, refreshAnalysisStatus]);

  if (!open) return null;

  const { visual, audio, desktop, ai } = settings;

  const pickBackdrop = async (kind: 'image' | 'video') => {
    const picked = await window.meloharbor.pickFiles(kind);
    if (!picked[0]) return;
    await updateVisualSettings({
      scene: 'harbor',
      backdropType: kind,
      backdropPath: picked[0],
    });
    pushToast(kind === 'video' ? '已载入自定义静音循环视频背景' : '已切换自定义背景图片', 'success');
  };

  return (
    <MeloGlass
      dense
      data-testid="scene-panel"
      style={{
        position: 'fixed',
        top: 66,
        right: 22,
        bottom: 94,
        width: 376,
        zIndex: 60,
        padding: 18,
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ fontSize: 17, fontWeight: 600, color: '#ffffff' }}>3D 空间调景与工坊</div>
          <button className="mh-btn mh-btn-ghost" style={{ padding: 5 }} onClick={() => setOpen(false)}>
            <X size={17} />
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, marginBottom: 14 }}>
          <button
            data-testid="panel-tab-visual"
            className={`mh-btn ${tab === 'visual' ? 'mh-btn-active' : ''}`}
            style={{ fontSize: 12, padding: '6px 8px' }}
            onClick={() => setTab('visual')}
          >
            <Orbit size={13} /> 3D 空间
          </button>
          <button
            data-testid="panel-tab-audio"
            className={`mh-btn ${tab === 'audio' ? 'mh-btn-active' : ''}`}
            style={{ fontSize: 12, padding: '6px 8px' }}
            onClick={() => setTab('audio')}
          >
            <Sliders size={13} /> 音频工坊
          </button>
          <button
            data-testid="panel-tab-system"
            className={`mh-btn ${tab === 'system' ? 'mh-btn-active' : ''}`}
            style={{ fontSize: 12, padding: '6px 8px' }}
            onClick={() => setTab('system')}
          >
            <Monitor size={13} /> 桌面与 AI
          </button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', paddingRight: 4, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {tab === 'visual' && (
            <>
              <div>
                <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 6 }}>空间模式</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                  {(
                    [
                      ['startide', '3D 粒子'],
                      ['silk', '宇宙流光'],
                      ['darkroom', 'OLED 暗室'],
                      ['harbor', '自选媒体'],
                    ] as Array<[SceneId, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      data-testid={`panel-scene-${id}`}
                      className={`mh-btn ${visual.scene === id ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 11, padding: '7px 4px' }}
                      onClick={() => void updateVisualSettings({ scene: id })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {(visual.scene === 'startide' || (visual.scene === 'harbor' && visual.overlayParticlesOnCustom)) && (
                <>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <span style={{ fontSize: 12, color: 'var(--mh-mist)' }}>
                        空间舞台与词境引擎（共 {SPATIAL_PRESET_CATALOG.length} 套）
                      </span>
                      <button
                        data-testid="panel-open-workbench-btn"
                        className="mh-btn mh-btn-gold"
                        style={{ fontSize: 10.5, padding: '3px 9px' }}
                        onClick={() => {
                          setOpen(false);
                          setStageWorkbenchOpen(true);
                        }}
                      >
                        <Sliders size={11} /> 调参实验台
                      </button>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 5 }}>
                      {SPATIAL_PRESET_CATALOG.map((p) => (
                        <button
                          key={p.id}
                          data-testid={`panel-preset-${p.id}`}
                          className={`mh-btn ${visual.startidePreset === p.id ? 'mh-btn-active' : ''}`}
                          style={{ fontSize: 11, padding: '6px 8px', justifyContent: 'space-between' }}
                          onClick={() => void updateVisualSettings({ startidePreset: p.id, particlesEnabled: true })}
                        >
                          <span>{p.name}</span>
                          <span style={{ fontSize: 10, opacity: 0.68 }}>{p.sub.slice(0, 4)}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 6 }}>
                      鼠标交互方式（歌词与粒子独立控制）
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                      {(
                        [
                          ['split', '分离交互'],
                          ['linked', '空间联动'],
                          ['particles_only', '锁定歌词'],
                        ] as Array<[SpatialInteractionMode, string]>
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          className={`mh-btn ${(visual.interactionMode || 'split') === mode ? 'mh-btn-active' : ''}`}
                          style={{ fontSize: 11, padding: '6px 4px' }}
                          onClick={() => void updateVisualSettings({ interactionMode: mode })}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 6 }}>
                      BeatFX 真节拍舞台联动（三档 · 零高频重渲染）
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                      {(
                        [
                          ['off', '关闭'],
                          ['analyzed_only', '仅已分析'],
                          ['auto_analyze', '自动分析'],
                        ] as Array<[BeatFxMode, string]>
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          data-testid={`beatfx-mode-${mode}`}
                          className={`mh-btn ${(visual.beatFxMode ?? 'analyzed_only') === mode ? 'mh-btn-active' : ''}`}
                          style={{ fontSize: 11, padding: '6px 4px' }}
                          onClick={() => void updateVisualSettings({ beatFxMode: mode })}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {/* Sliders */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>粒子动能速率</span>
                    <span>{visual.motion.toFixed(2)}x</span>
                  </span>
                  <input
                    className="mh-slider"
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={visual.motion}
                    onChange={(e) => void updateVisualSettings({ motion: Number(e.target.value) })}
                  />
                </label>

                <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>空间歌词字号</span>
                    <span>{visual.lyricSize}px</span>
                  </span>
                  <input
                    data-testid="lyric-size-slider"
                    className="mh-slider"
                    type="range"
                    min={28}
                    max={140}
                    step={2}
                    value={visual.lyricSize}
                    onChange={(e) => void updateVisualSettings({ lyricSize: Number(e.target.value) })}
                  />
                </label>

                <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>深空压暗强度</span>
                    <span>{Math.round(visual.dim * 100)}%</span>
                  </span>
                  <input
                    className="mh-slider"
                    type="range"
                    min={0.05}
                    max={0.8}
                    step={0.01}
                    value={visual.dim}
                    onChange={(e) => void updateVisualSettings({ dim: Number(e.target.value) })}
                  />
                </label>
              </div>

              {/* Toggles */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 12 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={visual.particlesEnabled !== false}
                    onChange={(e) => void updateVisualSettings({ particlesEnabled: e.target.checked })}
                  />
                  开启背景 3D 空间粒子特效
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(visual.adaptiveCoverAccent)}
                    onChange={(e) => void updateVisualSettings({ adaptiveCoverAccent: e.target.checked })}
                  />
                  封面智能取色（舞台光色自动随当前专辑封面流动）
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={visual.showNextLine}
                    onChange={(e) => void updateVisualSettings({ showNextLine: e.target.checked })}
                  />
                  在 3D 空间中展示上下文歌词走廊
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={visual.showTranslation}
                    onChange={(e) => void updateVisualSettings({ showTranslation: e.target.checked })}
                  />
                  显示双语译文
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={visual.showRomaji}
                    onChange={(e) => void updateVisualSettings({ showRomaji: e.target.checked })}
                  />
                  显示日韩罗马音
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={visual.glassDispersion}
                    onChange={(e) => void updateVisualSettings({ glassDispersion: e.target.checked })}
                  />
                  液态磨砂玻璃高光边缘折射
                </label>
              </div>

              {/* Import Own Images / Custom Video / Wallpaper Engine */}
              <div style={{ borderTop: '1px solid rgba(255,255,255,0.12)', paddingTop: 10 }}>
                <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 6 }}>
                  导入自己的图片 / 静音视频 / Wallpaper Engine
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  <button className="mh-btn mh-btn-gold" style={{ fontSize: 12 }} onClick={() => void pickBackgroundImage()}>
                    <ImageIcon size={13} /> 导入背景图片…
                  </button>
                  <button className="mh-btn" style={{ fontSize: 12 }} onClick={() => void pickCurrentTrackCover()}>
                    <ImageIcon size={13} color="#e5e5ea" /> 替换当前歌封面…
                  </button>
                  <button className="mh-btn" style={{ fontSize: 12 }} onClick={() => void pickBackdrop('video')}>
                    <Film size={13} /> 自选静音视频…
                  </button>
                  <button
                    data-testid="panel-demo-video-btn"
                    className={`mh-btn ${visual.scene === 'harbor' && visual.backdropType === 'builtin_video' ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 12 }}
                    onClick={() =>
                      void updateVisualSettings({
                        scene: 'harbor',
                        backdropType: 'builtin_video',
                        backdropPath: '',
                      })
                    }
                  >
                    静音循环演示视频
                  </button>
                </div>

                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginTop: 8 }}>
                  <input
                    type="checkbox"
                    checked={visual.overlayParticlesOnCustom}
                    onChange={(e) => void updateVisualSettings({ overlayParticlesOnCustom: e.target.checked })}
                  />
                  在自选图片/视频上叠加 3D 交互粒子与空间歌词
                </label>

                <button
                  className="mh-btn"
                  style={{ width: '100%', fontSize: 12, color: '#ffffff', marginTop: 6 }}
                  onClick={() =>
                    void updateVisualSettings({
                      scene: 'startide',
                      startidePreset: 'nebula_vortex',
                      backdropPath: '',
                    })
                  }
                >
                  <Sparkles size={12} /> 回到纯黑 3D 粒子宇宙
                </button>

                <div style={{ marginTop: 8 }}>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="mh-btn"
                      style={{ flex: 1, fontSize: 12 }}
                      onClick={async () => {
                        await scanWallpaperEngine();
                        setShowWeList(true);
                      }}
                    >
                      <FolderOpen size={13} color="#e5e5ea" /> 扫描 Wallpaper Engine
                    </button>
                    <button
                      className="mh-btn"
                      style={{ fontSize: 12 }}
                      onClick={async () => {
                        const picked = await window.meloharbor.pickFiles('folder');
                        if (picked[0]) {
                          await scanWallpaperEngine(picked[0]);
                          setShowWeList(true);
                        }
                      }}
                    >
                      自选目录
                    </button>
                  </div>
                  {showWeList && (
                    <div
                      style={{
                        marginTop: 6,
                        maxHeight: 120,
                        overflowY: 'auto',
                        padding: 8,
                        borderRadius: 12,
                        background: 'rgba(18, 18, 20, 0.45)',
                        border: '1px solid rgba(255,255,255,0.14)',
                      }}
                    >
                      {wallpaperEngineItems.length === 0 ? (
                        <div style={{ fontSize: 11, color: 'var(--mh-text-muted)' }}>
                          {wallpaperEngineRoot
                            ? '该目录未发现标准视频/图片型壁纸项目'
                            : '未自动检测到 Steam Wallpaper Engine 目录'}
                        </div>
                      ) : (
                        wallpaperEngineItems.map((we) => (
                          <button
                            key={we.id}
                            className="mh-btn mh-btn-ghost"
                            style={{ width: '100%', justifyContent: 'space-between', padding: '5px 8px', fontSize: 12 }}
                            onClick={() =>
                              void updateVisualSettings({
                                scene: 'harbor',
                                backdropType: 'wallpaper_engine',
                                backdropPath: we.filePath,
                              })
                            }
                          >
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {we.title}
                            </span>
                            <span style={{ fontSize: 10, color: '#e5e5ea' }}>{we.type}</span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* 4-Tier Performance Quality */}
              <div>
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

              {/* .meloscene Export / Import */}
              <div style={{ display: 'flex', gap: 8, paddingTop: 4 }}>
                <button
                  className="mh-btn"
                  style={{ flex: 1, fontSize: 12 }}
                  onClick={async () => {
                    const res = await window.meloharbor.exportScenePack('我的 3D 空间声场');
                    if (res.saved) pushToast('已导出 .meloscene 场景包（零账号隐私）', 'success');
                  }}
                >
                  <Download size={13} /> 导出 .meloscene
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

          {/* TAB 2: AUDIO CRAFT */}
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
                    data-testid="toggle-automix-v2"
                    type="checkbox"
                    checked={audio.autoMixEnabled}
                    onChange={(e) => void updateAudioSettings({ autoMixEnabled: e.target.checked })}
                  />
                  AutoMix 2.0 真节拍智能过渡（Bass Swap / 踩点切 / 余韵托举）
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={audio.crossfadeEnabled}
                    onChange={(e) => void updateAudioSettings({ crossfadeEnabled: e.target.checked })}
                  />
                  非专辑队列平滑 Crossfade（{audio.crossfadeSec.toFixed(1)}s）
                </label>
                {(audio.crossfadeEnabled || audio.autoMixEnabled) && (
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
                    background: 'rgba(255, 255, 255, 0.05)',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                    opacity: audio.eqEnabled ? 1 : 0.45,
                  }}
                >
                  {EQ_FREQUENCIES.map((freq, idx) => (
                    <div key={freq} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                      <span style={{ fontSize: 10, color: '#ffffff' }}>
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
                    background: 'rgba(24,24,26,0.72)',
                    color: '#f5f5f7',
                    border: '1px solid rgba(255,255,255,0.16)',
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

              {/* Sprint 2 (T2.1): Local FFmpeg & Optional ONNX Models Runtime Card */}
              <div
                data-testid="analysis-runtime-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>端侧音频分析与可选 ONNX 模型</span>
                  <span style={{ fontSize: 10.5, color: 'var(--mh-accent-soft)' }}>
                    RSS {analysisStatus?.rssMb ?? 0} MB
                  </span>
                </div>
                <div
                  style={{
                    padding: '7px 9px',
                    borderRadius: 10,
                    background: 'rgba(255,255,255,0.04)',
                    border: '1px solid rgba(255,255,255,0.1)',
                    fontSize: 11,
                    color: 'var(--mh-mist)',
                    lineHeight: 1.5,
                  }}
                >
                  <div>
                    本机 FFmpeg：
                    {analysisStatus?.ffmpegPath ? (
                      <span style={{ color: '#9ee8be' }}>
                        已就绪 ({analysisStatus.ffmpegVersion || 'OK'}
                        {analysisStatus.hasRubberband ? ' · librubberband 保速变调可用' : ''})
                      </span>
                    ) : (
                      <span>未探测到外部 FFmpeg（默认内置纯 TS + WebAudio 兜底）</span>
                    )}
                  </div>
                  <div style={{ fontSize: 10, opacity: 0.72 }}>
                    零打包合规隔离：仅运行时外部进程调用，绝不内置捆绑二进制
                  </div>
                </div>
                {analysisStatus?.models && analysisStatus.models.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {analysisStatus.models.map((m) => (
                      <div
                        key={m.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '6px 9px',
                          borderRadius: 9,
                          background: 'rgba(255,255,255,0.04)',
                          border: '1px solid rgba(255,255,255,0.08)',
                          fontSize: 11,
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ color: '#fff', fontWeight: 500 }}>{m.name}</div>
                          <div style={{ fontSize: 10, color: 'var(--mh-mist)' }}>
                            {m.installed ? `已安装校验 (${m.sizeMb} MB)` : '可选导入 · 默认零模型开箱可用'}
                          </div>
                        </div>
                        {m.installed ? (
                          <button
                            className="mh-btn"
                            style={{ fontSize: 10.5, padding: '3px 8px', color: '#ff9fa8' }}
                            onClick={async () => {
                              const st = await window.meloharbor.analysisRemoveModel(m.id);
                              usePlayerStore.setState({ analysisStatus: st });
                              pushToast(`已清理可选模型 ${m.name}`, 'info');
                            }}
                          >
                            清理
                          </button>
                        ) : (
                          <button
                            className="mh-btn"
                            style={{ fontSize: 10.5, padding: '3px 8px' }}
                            onClick={async () => {
                              const r = await window.meloharbor.analysisVerifyOrInstallModel(m.id);
                              usePlayerStore.setState({ analysisStatus: r.status });
                              pushToast(r.message, r.ok ? 'success' : 'info');
                            }}
                          >
                            导入校验
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Sprint 2 (T2.4): Optional External MPV WASAPI Exclusive Hi-Fi Mode */}
              <div
                data-testid="hifi-wasapi-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>Hi-Fi WASAPI 独占直通 (可选外部 MPV)</span>
                  <button
                    data-testid="btn-probe-mpv"
                    className="mh-btn mh-btn-ghost"
                    style={{ fontSize: 10.5, padding: '3px 8px' }}
                    onClick={async () => {
                      const st = await probeHiFiMpv();
                      pushToast(
                        st.available
                          ? `已探测到外部 MPV (${st.mpvVersion || 'OK'})`
                          : st.lastError || '未探测到 mpv.exe',
                        st.available ? 'success' : 'info'
                      );
                    }}
                  >
                    探测本机 MPV
                  </button>
                </div>
                <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    data-testid="toggle-hifi-wasapi"
                    type="checkbox"
                    checked={Boolean((audio.hifi ?? DEFAULT_APP_SETTINGS.audio.hifi!).enabled)}
                    onChange={(e) => void toggleHiFiMode(e.target.checked)}
                  />
                  启用 WASAPI Exclusive 位精确直通（绕过系统混音器）
                </label>
                <div style={{ fontSize: 10.5, color: 'var(--mh-mist)', lineHeight: 1.45 }}>
                  状态：
                  {hifiStatus?.available
                    ? `已就绪 (${hifiStatus.mpvVersion || 'mpv'})`
                    : '未检测到本机 mpv.exe（默认使用内置 WebAudio 引擎）'}
                  。提示：开启独占直通时，WebAudio 10 段 EQ、分轨人声分离与港湾声景混响将自动旁路以保证母带原样输出。
                </div>
              </div>
            </>
          )}

          {/* TAB 3: DESKTOP & AI */}
          {tab === 'system' && (
            <>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Windows 桌面生态</div>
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

                <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                  <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>桌面悬浮歌词字号</span>
                    <span>{desktop.desktopLyricsFontSize}px</span>
                  </span>
                  <input
                    data-testid="desktop-lyric-size-slider"
                    className="mh-slider"
                    type="range"
                    min={22}
                    max={76}
                    step={2}
                    value={desktop.desktopLyricsFontSize}
                    onChange={(e) =>
                      void updateDesktopSettings({ desktopLyricsFontSize: Number(e.target.value) })
                    }
                  />
                </label>

                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginTop: 4 }}>
                  <input
                    data-testid="toggle-taskbar-widget"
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
                  启用全局媒体键与快捷键 (Ctrl+Alt+L / Ctrl+Alt+W)
                </label>
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={desktop.preferredLocalLossless}
                    onChange={(e) => void updateDesktopSettings({ preferredLocalLossless: e.target.checked })}
                  />
                  在线曲目自动优先匹配本地无损 FLAC/WAV
                </label>
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    data-testid="toggle-cross-source-fallback"
                    type="checkbox"
                    checked={desktop.crossSourceFallbackEnabled !== false}
                    onChange={(e) =>
                      void updateDesktopSettings({ crossSourceFallbackEnabled: e.target.checked })
                    }
                  />
                  试听/无版权时自动跨已授权平台匹配完整版（仅传公开歌名）
                </label>
              </div>

              {/* T3.1 Windows Dynamic Lyrics Wallpaper Mode (Win10 Classic + Win11 24H2) */}
              <div
                data-testid="wallpaper-mode-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 9,
                }}
              >
                <MicroGuideCard guideKey="wallpaper_mode" compact />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Monitor size={14} color="#e6c37a" />
                    Windows 动态歌词壁纸模式
                  </div>
                  <span
                    style={{
                      fontSize: 10,
                      padding: '2px 7px',
                      borderRadius: 999,
                      background: wallpaperStatus?.koffiLoaded
                        ? 'rgba(142, 240, 184, 0.14)'
                        : 'rgba(255, 255, 255, 0.08)',
                      color: wallpaperStatus?.koffiLoaded ? '#8ef0b8' : 'var(--mh-mist)',
                    }}
                  >
                    {wallpaperStatus?.koffiLoaded
                      ? `koffi v${wallpaperStatus.koffiVersion || '3.4'} 就绪`
                      : '安全降级'}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--mh-mist)', lineHeight: 1.45 }}>
                  兼容 Win10 全版本 &amp; Win11 21H2–24H2+ 双架构 WorkerW 探针 · 零重启原位挂载 · 退出快捷键{' '}
                  <code>Ctrl+Alt+W</code> 或托盘右键。
                </div>

                {/* Multi-Monitor Visual Topology Selector */}
                {wallpaperDisplays.length > 0 && (
                  <div
                    data-testid="wallpaper-display-topology"
                    style={{
                      display: 'flex',
                      gap: 7,
                      flexWrap: 'wrap',
                      padding: 8,
                      borderRadius: 12,
                      background: 'rgba(0,0,0,0.34)',
                      border: '1px solid rgba(255,255,255,0.1)',
                    }}
                  >
                    {wallpaperDisplays.map((disp) => {
                      const selectedId =
                        desktop.wallpaper?.displayId ??
                        wallpaperDisplays.find((d) => d.isPrimary)?.id ??
                        disp.id;
                      const isSel = selectedId === disp.id;
                      return (
                        <button
                          key={disp.id}
                          data-testid={`wallpaper-display-${disp.id}`}
                          className={`mh-btn ${isSel ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                          style={{
                            flex: '1 1 120px',
                            flexDirection: 'column',
                            alignItems: 'flex-start',
                            padding: '7px 10px',
                            gap: 2,
                          }}
                          onClick={() =>
                            void updateDesktopSettings({
                              wallpaper: {
                                displayId: disp.id,
                                interactiveMouse: desktop.wallpaper?.interactiveMouse ?? true,
                                pauseOnFullscreen: desktop.wallpaper?.pauseOnFullscreen ?? true,
                                confirmedFirstWarning:
                                  desktop.wallpaper?.confirmedFirstWarning ?? false,
                              },
                            })
                          }
                        >
                          <span style={{ fontSize: 11, fontWeight: 600 }}>
                            {disp.label} {disp.isPrimary ? '(主屏)' : ''}
                          </span>
                          <span style={{ fontSize: 10, opacity: 0.72 }}>
                            {disp.physicalBounds.width}×{disp.physicalBounds.height} · DPI{' '}
                            {Math.round(disp.scaleFactor * 100)}%
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={desktop.wallpaper?.interactiveMouse !== false}
                    onChange={(e) =>
                      void updateDesktopSettings({
                        wallpaper: {
                          displayId: desktop.wallpaper?.displayId ?? null,
                          interactiveMouse: e.target.checked,
                          pauseOnFullscreen: desktop.wallpaper?.pauseOnFullscreen ?? true,
                          confirmedFirstWarning: desktop.wallpaper?.confirmedFirstWarning ?? false,
                        },
                      })
                    }
                  />
                  裸桌面鼠标星波涟漪互动（不拦截图标与右键）
                </label>
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={desktop.wallpaper?.pauseOnFullscreen !== false}
                    onChange={(e) =>
                      void updateDesktopSettings({
                        wallpaper: {
                          displayId: desktop.wallpaper?.displayId ?? null,
                          interactiveMouse: desktop.wallpaper?.interactiveMouse ?? true,
                          pauseOnFullscreen: e.target.checked,
                          confirmedFirstWarning: desktop.wallpaper?.confirmedFirstWarning ?? false,
                        },
                      })
                    }
                  />
                  全屏游戏 / 视频遮挡自动停帧（GPU 占用归零）
                </label>

                <button
                  data-testid="wallpaper-toggle-btn"
                  className={`mh-btn ${wallpaperStatus?.active ? 'mh-btn-active' : 'mh-btn-gold'}`}
                  style={{ fontSize: 12 }}
                  disabled={!wallpaperStatus?.supported}
                  onClick={() => void toggleWallpaperMode()}
                >
                  <Monitor size={13} />
                  {wallpaperStatus?.active
                    ? '退出动态歌词壁纸模式（恢复普通窗口）'
                    : '设为 Windows 动态歌词壁纸'}
                </button>
              </div>

              {/* T3.3 Open Stage Gateway (OBS Transparent Source + LAN Mobile Remote + AI Copilot 3.0) */}
              <div
                data-testid="stage-gateway-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 9,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Radio size={14} color="#e6c37a" />
                    Stage 开放网关（OBS &amp; 手机遥控）
                  </div>
                  <span
                    style={{
                      fontSize: 10,
                      padding: '2px 7px',
                      borderRadius: 999,
                      background: stageGatewayStatus?.running
                        ? 'rgba(142, 240, 184, 0.14)'
                        : 'rgba(255, 255, 255, 0.08)',
                      color: stageGatewayStatus?.running ? '#8ef0b8' : 'var(--mh-mist)',
                    }}
                  >
                    {stageGatewayStatus?.running
                      ? `运行中 :${stageGatewayStatus.port}`
                      : '已关闭（默认安全）'}
                  </span>
                </div>

                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    data-testid="toggle-stage-gateway"
                    type="checkbox"
                    checked={Boolean(stageGatewayStatus?.running)}
                    onChange={(e) => void configureStageGateway({ enabled: e.target.checked })}
                  />
                  启用 Stage 开放网关（默认仅监听 127.0.0.1 本机 OBS）
                </label>

                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    data-testid="toggle-stage-lan"
                    type="checkbox"
                    checked={Boolean(desktop.stageGateway?.allowLanRemote)}
                    onChange={(e) =>
                      void configureStageGateway({
                        enabled: true,
                        allowLanRemote: e.target.checked,
                      })
                    }
                  />
                  <Smartphone size={12} color="#e6c37a" />
                  允许局域网手机扫码遥控（联动 AI 副驾 3.0）
                </label>

                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={desktop.stageGateway?.autoEcoOnObsConnect !== false}
                    onChange={(e) =>
                      void configureStageGateway({ autoEcoOnObsConnect: e.target.checked })
                    }
                  />
                  检测到 OBS 活跃连接时主窗自动省电降帧
                </label>

                {stageGatewayStatus?.running && (
                  <div
                    style={{
                      padding: 10,
                      borderRadius: 12,
                      background: 'rgba(0,0,0,0.36)',
                      border: '1px solid rgba(230,195,122,0.28)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <div style={{ fontSize: 11, color: 'var(--mh-mist)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        OBS 透明源：<code>{stageGatewayStatus.obsTransparentUrl}</code>
                      </div>
                      <button
                        data-testid="copy-obs-url-btn"
                        className="mh-btn mh-btn-ghost"
                        style={{ fontSize: 11, padding: '3px 8px', flexShrink: 0 }}
                        onClick={() => {
                          void navigator.clipboard.writeText(stageGatewayStatus.obsTransparentUrl);
                          pushToast('已复制 OBS 透明歌词源 URL', 'success');
                        }}
                      >
                        <Copy size={11} /> 复制
                      </button>
                    </div>

                    <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                      {stageGatewayStatus.qrDataUrl && (
                        <img
                          data-testid="stage-gateway-qr"
                          src={stageGatewayStatus.qrDataUrl}
                          alt="手机遥控连接二维码"
                          style={{
                            width: 96,
                            height: 96,
                            borderRadius: 10,
                            border: '2px solid rgba(230,195,122,0.45)',
                            background: '#fffdf8',
                            flexShrink: 0,
                          }}
                        />
                      )}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>6 位动态配对码（Bearer 鉴权）</div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span
                            data-testid="stage-gateway-code"
                            style={{
                              fontSize: 18,
                              fontWeight: 700,
                              letterSpacing: '0.18em',
                              color: '#f8e3b0',
                            }}
                          >
                            {stageGatewayStatus.pairingCode}
                          </span>
                          <button
                            data-testid="rotate-stage-code-btn"
                            className="mh-btn mh-btn-ghost"
                            style={{ fontSize: 11, padding: '3px 7px' }}
                            title="轮换配对码并踢出旧令牌"
                            onClick={() => void rotateStageGatewayCode()}
                          >
                            <RefreshCw size={11} /> 刷新
                          </button>
                        </div>
                        <div style={{ fontSize: 10, color: 'rgba(240,234,224,0.68)', wordBreak: 'break-all' }}>
                          {stageGatewayStatus.remoteLanUrl || stageGatewayStatus.remoteLocalUrl}
                        </div>
                        <div style={{ fontSize: 10, color: '#8ef0b8' }}>
                          在线客户端：OBS {stageGatewayStatus.obsClientCount} · 手机遥控{' '}
                          {stageGatewayStatus.remoteClientCount}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div style={{ borderTop: '1px solid rgba(255,255,255,0.12)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>
                  <Cpu size={13} style={{ verticalAlign: -2, marginRight: 5, color: '#ffffff' }} />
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
                    background: 'rgba(24,24,26,0.72)',
                    color: '#f5f5f7',
                    border: '1px solid rgba(255,255,255,0.16)',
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
                      style={{ padding: 7, borderRadius: 10, background: 'rgba(24,24,26,0.58)', border: '1px solid rgba(255,255,255,0.16)', color: '#fff', fontSize: 12 }}
                    />
                    <input
                      value={aiModel}
                      onChange={(e) => setAiModel(e.target.value)}
                      placeholder="模型名称 (如 qwen2.5:7b / gemini-2.5-flash)"
                      style={{ padding: 7, borderRadius: 10, background: 'rgba(24,24,26,0.58)', border: '1px solid rgba(255,255,255,0.16)', color: '#fff', fontSize: 12 }}
                    />
                    {ai.mode === 'openai_compatible' && (
                      <input
                        type="password"
                        value={aiApiKeyInput}
                        onChange={(e) => setAiApiKeyInput(e.target.value)}
                        placeholder={ai.hasApiKey ? '已安全加密存储至 DPAPI（留空保持不变）' : '输入 API Key（DPAPI 加密存储）'}
                        style={{ padding: 7, borderRadius: 10, background: 'rgba(24,24,26,0.58)', border: '1px solid rgba(255,255,255,0.16)', color: '#fff', fontSize: 12 }}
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
                        pushToast('AI 引擎配置已安全保存', 'success');
                      }}
                    >
                      保存 AI 配置
                    </button>
                  </>
                )}
              </div>

              {/* E8.3 256-Bucket XOR Merkle Optional Cloud Sync (Strictly Zero Credentials) */}
              <div
                data-testid="sync-settings-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Cloud size={14} color="var(--mh-accent)" /> 256 桶 Merkle 可选云同步
                  </div>
                  <span style={{ fontSize: 10, color: 'var(--mh-mist)' }}>
                    {syncStatus ? `${syncStatus.localRecordCount} 条 · #${syncStatus.localBucketDigest.slice(0, 8)}` : '就绪'}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--mh-mist)', lineHeight: 1.45 }}>
                  支持自托管 Node+SQLite 或 Cloudflare Workers+D1（<code>deploy/sync-server/</code>）。仅同步视觉调景、AI 词境主题、自建歌单、歌词偏移与歌曲笔记，强断言零平台凭据。
                </div>
                <input
                  data-testid="sync-endpoint-input"
                  value={syncEndpoint}
                  onChange={(e) => setSyncEndpoint(e.target.value)}
                  placeholder="同步端点 URL（如 http://127.0.0.1:8788）"
                  style={{
                    padding: 7,
                    borderRadius: 10,
                    background: 'rgba(24,24,26,0.58)',
                    border: '1px solid rgba(255,255,255,0.16)',
                    color: '#fff',
                    fontSize: 12,
                  }}
                />
                <input
                  type="password"
                  value={syncTokenInput}
                  onChange={(e) => setSyncTokenInput(e.target.value)}
                  placeholder={syncStatus?.hasAuthToken ? 'Bearer Token 已加密存储（留空不变）' : '可选 Bearer Token（DPAPI 加密）'}
                  style={{
                    padding: 7,
                    borderRadius: 10,
                    background: 'rgba(24,24,26,0.58)',
                    border: '1px solid rgba(255,255,255,0.16)',
                    color: '#fff',
                    fontSize: 12,
                  }}
                />
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    className="mh-btn"
                    style={{ flex: 1, fontSize: 11.5 }}
                    disabled={syncBusy}
                    onClick={async () => {
                      setSyncBusy(true);
                      try {
                        await window.meloharbor.syncConfigure({
                          enabled: Boolean(syncEndpoint.trim()),
                          endpointUrl: syncEndpoint.trim(),
                          ...(syncTokenInput.trim() ? { authToken: syncTokenInput.trim() } : {}),
                        });
                        setSyncTokenInput('');
                        await refreshSyncStatus();
                        pushToast('云同步端点配置已安全保存', 'success');
                      } finally {
                        setSyncBusy(false);
                      }
                    }}
                  >
                    保存同步配置
                  </button>
                  <button
                    data-testid="sync-run-now-btn"
                    className="mh-btn mh-btn-gold"
                    style={{ flex: 1, fontSize: 11.5 }}
                    disabled={syncBusy}
                    onClick={async () => {
                      setSyncBusy(true);
                      try {
                        const res = await window.meloharbor.syncRunNow();
                        await refreshSyncStatus();
                        pushToast(
                          res.ok
                            ? `256 桶同步完成：差异桶 ${res.divergentBuckets} · 推 ${res.pushed} / 拉 ${res.pulled}`
                            : res.error || '同步失败',
                          res.ok ? 'success' : 'warn'
                        );
                      } finally {
                        setSyncBusy(false);
                      }
                    }}
                  >
                    <RefreshCw size={12} /> 立即同步
                  </button>
                </div>
                {syncStatus?.lastResult && (
                  <div style={{ fontSize: 10.5, color: 'var(--mh-accent-soft)' }}>{syncStatus.lastResult}</div>
                )}
              </div>

              {/* E8.4 MeloMod Lightweight Visual Theme Sandbox */}
              <div
                data-testid="melomod-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Layers size={14} color="var(--mh-accent)" /> MeloMod 视觉主题沙箱
                  </div>
                  <span
                    style={{
                      fontSize: 10,
                      padding: '2px 7px',
                      borderRadius: 99,
                      background: meloModSafeMode ? 'rgba(241, 165, 118, 0.2)' : 'rgba(142, 240, 184, 0.14)',
                      color: meloModSafeMode ? '#f5be95' : '#8ef0b8',
                    }}
                  >
                    {meloModSafeMode ? '安全模式已启用' : `已装 ${meloMods.length} 个`}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--mh-mist)', lineHeight: 1.45 }}>
                  支持声明式 <code>melomod.json</code> 视觉预设包并动态注册至统一舞台，严格拦截脚本与原型注入。
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    data-testid="melomod-import-btn"
                    className="mh-btn mh-btn-gold"
                    style={{ flex: 1, fontSize: 11.5 }}
                    onClick={async () => {
                      const res = await window.meloharbor.meloModImport();
                      if (res.ok && res.mod) {
                        await refreshMeloMods();
                        pushToast(`已安全导入 MeloMod 主题包「${res.mod.manifest.name}」`, 'success');
                      } else if (res.error && res.error !== '已取消导入') {
                        pushToast(res.error, 'warn');
                      }
                    }}
                  >
                    <Upload size={12} /> 导入 melomod.json
                  </button>
                  <button
                    data-testid="melomod-safemode-toggle"
                    className={`mh-btn ${meloModSafeMode ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 11.5 }}
                    onClick={async () => {
                      await window.meloharbor.meloModSetSafeMode(!meloModSafeMode);
                      await refreshMeloMods();
                      pushToast(
                        !meloModSafeMode
                          ? '已开启 MeloMod 安全模式（暂停加载所有扩展主题）'
                          : '已关闭安全模式，恢复加载已启用的 MeloMod',
                        'info'
                      );
                    }}
                  >
                    <Shield size={12} /> 安全模式：{meloModSafeMode ? '开' : '关'}
                  </button>
                </div>
                {meloMods.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {meloMods.map((mod) => (
                      <div
                        key={mod.id}
                        style={{
                          padding: '7px 10px',
                          borderRadius: 10,
                          background: 'rgba(255,255,255,0.04)',
                          border: '1px solid rgba(255,255,255,0.1)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: 12, fontWeight: 600, color: '#fffdf8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {mod.manifest.name} <span style={{ fontSize: 10, opacity: 0.65 }}>v{mod.manifest.version}</span>
                          </div>
                          <div style={{ fontSize: 10, color: 'var(--mh-mist)' }}>
                            作者 {mod.manifest.author} · 基底 {mod.manifest.baseStageMode || 'nebula_vortex'}
                          </div>
                        </div>
                        <button
                          className={`mh-btn ${mod.enabled ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                          style={{ fontSize: 10.5, padding: '3px 7px' }}
                          onClick={async () => {
                            await window.meloharbor.meloModSetEnabled(mod.id, !mod.enabled);
                            await refreshMeloMods();
                          }}
                        >
                          {mod.enabled ? '已启用' : '已禁用'}
                        </button>
                        <button
                          className="mh-btn mh-btn-ghost"
                          style={{ padding: 4, color: '#f3a48e' }}
                          onClick={async () => {
                            await window.meloharbor.meloModRemove(mod.id);
                            await refreshMeloMods();
                          }}
                          title="移除主题包"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Contextual Micro-Guides Reset */}
              <div style={{ borderTop: '1px solid rgba(255,255,255,0.12)', paddingTop: 10 }}>
                <button
                  data-testid="reset-onboarding-btn"
                  className="mh-btn mh-btn-ghost"
                  style={{ width: '100%', fontSize: 11.5 }}
                  onClick={() => void resetOnboardingGuides()}
                >
                  <HelpCircle size={13} color="var(--mh-accent)" /> 重看全部场景化微引导提示
                </button>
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
