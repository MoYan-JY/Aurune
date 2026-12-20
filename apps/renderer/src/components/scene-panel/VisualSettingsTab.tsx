// SPDX-License-Identifier: GPL-3.0-only

import React, { useState } from 'react';
import { Download, Film, FolderOpen, Image as ImageIcon, Layers, Sliders, Sparkles, Upload } from 'lucide-react';
import type {
  BeatFxMode,
  LyricLayerCategory,
  QualityTier,
  SceneId,
  SpatialInteractionMode,
} from '@meloharbor/shared';
import {
  BUILTIN_BACKGROUND_LAYERS,
  BUILTIN_LYRIC_LAYERS,
  formatGpuClassLabel,
  getLyricLayersByCategory,
  LYRIC_LAYER_CATEGORIES,
  STAGE_LAYER_COMBINATION_COUNT,
} from '@meloharbor/shared';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { SPATIAL_PRESET_CATALOG } from '../../stage/spatialPresetCatalog';
import {
  computeAndroidResolutionSummary,
  formatAndroidThermalLabel,
  formatQualityTierLabel,
  resolveEffectiveVisualTier,
} from '../../stage/stagePerfGovernor';
import { SwitchRow, type ScenePanelScrubProps } from './shared';

export const VisualSettingsTab: React.FC<ScenePanelScrubProps> = ({
  scrubLabelProps,
  scrubInputProps,
  pickBackdrop,
}) => {
  const settings = usePlayerStore((s) => s.settings);
  const gpuInfo = usePlayerStore((s) => s.gpuInfo);
  const androidHealth = usePlayerStore((s) => s.androidHealth);
  const stageDrsScale = usePlayerStore((s) => s.stageDrsScale);
  const capabilities = usePlayerStore((s) => s.capabilities);
  const isAndroidRuntime = Boolean(capabilities.isAndroid || capabilities.runtime === 'android');
  const wallpaperEngineItems = usePlayerStore((s) => s.wallpaperEngineItems);
  const wallpaperEngineRoot = usePlayerStore((s) => s.wallpaperEngineRoot);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const pickBackgroundImage = usePlayerStore((s) => s.pickBackgroundImage);
  const pickCurrentTrackCover = usePlayerStore((s) => s.pickCurrentTrackCover);
  const scanWallpaperEngine = usePlayerStore((s) => s.scanWallpaperEngine);
  const setStageWorkbenchOpen = usePlayerStore((s) => s.setStageWorkbenchOpen);
  const setOpen = usePlayerStore((s) => s.setScenePanelOpen);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [panelLayeredCat, setPanelLayeredCat] = useState<LyricLayerCategory | 'all'>('all');
  const [showWeList, setShowWeList] = useState(false);

  const { visual } = settings;

  return (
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
                      onClick={() =>
                        void updateVisualSettings(
                          id === 'startide'
                            ? { scene: id }
                            : { scene: id, stageArchitecture: 'preset' }
                        )
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* New Aurune Dual-Layer Kinetic Stage Picker (8 Backgrounds × 29 Lyric Engines = 232 Combos) */}
              <div
                style={{
                  padding: 10,
                  borderRadius: 12,
                  background: 'rgba(var(--mh-accent-rgb), 0.06)',
                  border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--mh-accent-soft)' }}>
                    ✦ 全新双层动态舞台（{BUILTIN_BACKGROUND_LAYERS.length}×{BUILTIN_LYRIC_LAYERS.length}={STAGE_LAYER_COMBINATION_COUNT}）
                  </span>
                  <button
                    type="button"
                    className={`mh-btn ${visual.stageArchitecture === 'layered_mix' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                    style={{ fontSize: 10.5, padding: '2px 8px' }}
                    onClick={() =>
                      void updateVisualSettings({
                        stageArchitecture: 'layered_mix',
                        stageChromeStyle: 'cinema_dock',
                        dockCollapsed: false,
                      })
                    }
                  >
                    {visual.stageArchitecture === 'layered_mix' ? '已启用' : '一键启用'}
                  </button>
                </div>
                <div className="mh-layered-cat-row" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {LYRIC_LAYER_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      className={`mh-btn mh-btn-ghost ${panelLayeredCat === cat.id ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 10, padding: '2px 7px' }}
                      onClick={() => setPanelLayeredCat(panelLayeredCat === cat.id ? 'all' : cat.id)}
                      title={cat.description}
                    >
                      {cat.shortLabel}
                    </button>
                  ))}
                </div>
                <div className="mh-layered-engine-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 5, maxHeight: 170, overflowY: 'auto' }}>
                  {getLyricLayersByCategory(panelLayeredCat).map((layer) => {
                    const isAct = visual.stageArchitecture === 'layered_mix' && visual.lyricLayerId === layer.id;
                    return (
                      <button
                        key={layer.id}
                        type="button"
                        data-testid={`panel-layered-${layer.id}`}
                        className={`mh-btn ${isAct ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                        style={{ fontSize: 10.5, padding: '5px 7px', justifyContent: 'space-between' }}
                        onClick={() =>
                          void updateVisualSettings({
                            stageArchitecture: 'layered_mix',
                            lyricLayerId: layer.id,
                            backgroundLayerId: layer.recommendedBgId,
                          })
                        }
                        title={`${layer.name} · ${layer.sub}`}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {layer.shortName}
                        </span>
                        {layer.category && layer.category !== 'classic' && (
                          <span style={{ fontSize: 9, color: 'var(--mh-accent)', fontWeight: 700 }}>NEW</span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <div className="mh-layered-bg-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
                  {BUILTIN_BACKGROUND_LAYERS.map((bg) => (
                    <button
                      key={bg.id}
                      type="button"
                      className={`mh-btn ${visual.stageArchitecture === 'layered_mix' && visual.backgroundLayerId === bg.id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                      style={{ fontSize: 10, padding: '4px 3px', justifyContent: 'center' }}
                      onClick={() =>
                        void updateVisualSettings({
                          stageArchitecture: 'layered_mix',
                          backgroundLayerId: bg.id,
                        })
                      }
                      title={`${bg.name} · ${bg.sub}`}
                    >
                      {bg.shortName}
                    </button>
                  ))}
                </div>
              </div>

              {(visual.scene === 'startide' || (visual.scene === 'harbor' && visual.overlayParticlesOnCustom)) && (
                <>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <span style={{ fontSize: 12, color: 'var(--mh-mist)' }}>
                        经典 3D 粒子舞台（共 {SPATIAL_PRESET_CATALOG.length} 套）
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
                          className={`mh-btn ${visual.stageArchitecture !== 'layered_mix' && visual.startidePreset === p.id ? 'mh-btn-active' : ''}`}
                          style={{ fontSize: 11, padding: '6px 8px', justifyContent: 'space-between' }}
                          onClick={() =>
                            void updateVisualSettings({
                              stageArchitecture: 'preset',
                              startidePreset: p.id,
                              particlesEnabled: true,
                            })
                          }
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

              {/* Sliders (dragging any slider transparently reveals live 3D stage behind!) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label
                  {...scrubLabelProps('stageMotion')}
                  style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}
                >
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
                    {...scrubInputProps('stageMotion')}
                    onChange={(e) => void updateVisualSettings({ motion: Number(e.target.value) })}
                  />
                </label>

                <label
                  {...scrubLabelProps('stageLyricSize')}
                  style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}
                >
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
                    {...scrubInputProps('stageLyricSize')}
                    onChange={(e) => void updateVisualSettings({ lyricSize: Number(e.target.value) })}
                  />
                </label>

                <label
                  {...scrubLabelProps('stageDim')}
                  style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}
                >
                  <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>深空压暗强度</span>
                    <span>{Math.round(visual.dim * 100)}%</span>
                  </span>
                  <input
                    className="mh-slider"
                    type="range"
                    min={0}
                    max={0.85}
                    step={0.01}
                    value={visual.dim}
                    {...scrubInputProps('stageDim')}
                    onChange={(e) => void updateVisualSettings({ dim: Number(e.target.value) })}
                  />
                </label>
              </div>

              {/* Toggles */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 9, fontSize: 12.5 }}>
                <div className="mh-scene-group-title">背景与歌词显示</div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer' }}>
                  <input
                    data-testid="settings-auto-stage-match-toggle"
                    type="checkbox"
                    checked={Boolean(visual.autoStageMatch)}
                    onChange={(e) => void updateVisualSettings({ autoStageMatch: e.target.checked })}
                  />
                  智能自动搭配（根据每首歌的 BPM、节奏、情感与意境自动选择最佳舞台与主题色）
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer' }}>
                  <input
                    data-testid="settings-particles-toggle"
                    type="checkbox"
                    checked={visual.particlesEnabled !== false}
                    onChange={(e) => void updateVisualSettings({ particlesEnabled: e.target.checked })}
                  />
                  背景 3D 粒子特效（关闭后歌词与画面照常显示）
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer' }}>
                  <input
                    data-testid="settings-rhythm-emotion-toggle"
                    type="checkbox"
                    checked={visual.rhythmEmotionMotionEnabled !== false}
                    onChange={(e) => void updateVisualSettings({ rhythmEmotionMotionEnabled: e.target.checked })}
                  />
                  音乐节奏与情感自适应动效（慢歌抒情缓流，快歌/副歌随节拍跃动）
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(visual.adaptiveCoverAccent)}
                    onChange={(e) =>
                      void updateVisualSettings(
                        e.target.checked
                          ? { adaptiveCoverAccent: true, aiThemeEnabled: false }
                          : { adaptiveCoverAccent: false }
                      )
                    }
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
                  {capabilities.isAndroid ? '导入自己的图片 / 静音视频' : '导入自己的图片 / 静音视频 / Wallpaper Engine'}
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

                {!capabilities.isAndroid && capabilities.supportsWinWallpaper && (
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
                )}
              </div>

              {/* 4-Tier Performance Quality + Ultrabook / No-GPU Smart Optimizer */}
              <div
                data-testid="ultrabook-perf-card"
                style={{
                  padding: 10,
                  borderRadius: 12,
                  background: 'rgba(255, 255, 255, 0.035)',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                {(() => {
                  const effectiveTierNow = resolveEffectiveVisualTier({
                    qualityTier: visual.qualityTier,
                    autoQualityTier: visual.autoQualityTier !== false,
                    isAndroid: isAndroidRuntime,
                    gpuInfo,
                    androidHealth,
                  });
                  const androidRes = isAndroidRuntime
                    ? computeAndroidResolutionSummary({
                        qualityTier: effectiveTierNow,
                        viewportW: typeof window !== 'undefined' ? window.innerWidth || 393 : 393,
                        viewportH: typeof window !== 'undefined' ? window.innerHeight || 873 : 873,
                        rawDpr: typeof window !== 'undefined' ? window.devicePixelRatio || 2 : 2,
                        androidHealth,
                        drsScale: stageDrsScale,
                      })
                    : null;
                  const androidWarm = (androidHealth?.thermalStatus ?? 0) >= 2 || Boolean(androidHealth?.lowPowerMode);
                  return (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: '#ffffff' }}>
                          {isAndroidRuntime ? '画质与能耗档位（分层高清 + 智能控温）' : '画质与能耗档位（轻薄本 / 无GPU优化）'}
                        </div>
                        <span
                          style={{
                            fontSize: 10,
                            padding: '2px 7px',
                            borderRadius: 999,
                            background: isAndroidRuntime
                              ? androidWarm
                                ? 'rgba(245, 158, 11, 0.22)'
                                : 'rgba(52, 211, 153, 0.18)'
                              : gpuInfo?.gpuClass === 'software'
                                ? 'rgba(245, 158, 11, 0.22)'
                                : gpuInfo?.onBattery
                                  ? 'rgba(52, 211, 153, 0.2)'
                                  : 'rgba(var(--mh-accent-rgb), 0.16)',
                            color: isAndroidRuntime
                              ? androidWarm
                                ? '#fcd34d'
                                : '#6ee7b7'
                              : gpuInfo?.gpuClass === 'software'
                                ? '#fcd34d'
                                : gpuInfo?.onBattery
                                  ? '#6ee7b7'
                                  : 'var(--mh-accent)',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {isAndroidRuntime
                            ? `${formatAndroidThermalLabel(androidHealth)}${typeof androidHealth?.batteryPercent === 'number' ? ` · ${androidHealth.batteryPercent}%` : ''}`
                            : `${formatGpuClassLabel(gpuInfo?.gpuClass)}${gpuInfo?.onBattery ? ' · 电池续航' : ''}`}
                        </span>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5 }}>
                        {(
                          isAndroidRuntime
                            ? ([
                                ['ultra', '极致原画'],
                                ['balanced', '高清省电'],
                                ['eco', '超长续航'],
                                ['still', '零动效省电'],
                              ] as Array<[QualityTier, string]>)
                            : ([
                                ['ultra', '极致 60'],
                                ['balanced', '平衡 60'],
                                ['eco', '轻薄省电 30'],
                                ['still', '无GPU零动效'],
                              ] as Array<[QualityTier, string]>)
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

                      {isAndroidRuntime && androidRes && (
                        <div
                          data-testid="android-split-dpr-telemetry"
                          style={{
                            fontSize: 10.5,
                            padding: '6px 8px',
                            borderRadius: 8,
                            background: 'rgba(var(--mh-accent-rgb), 0.1)',
                            border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                            color: 'rgba(255, 250, 240, 0.9)',
                            lineHeight: 1.45,
                          }}
                        >
                          分层清晰度：文字 <strong>{androidRes.typographyDpr.toFixed(2)}×</strong> · 舞台{' '}
                          <strong>{androidRes.stage2dDpr.toFixed(2)}×</strong> · 3D{' '}
                          <strong>{androidRes.stage3dDpr.toFixed(2)}×</strong> · 背景{' '}
                          <strong>{androidRes.backgroundDpr.toFixed(2)}×</strong> ·{' '}
                          {androidRes.targetFps > 0 ? `${androidRes.targetFps}fps` : '静态 0fps'}
                          {stageDrsScale < 0.99 ? ` · DRS ${Math.round(stageDrsScale * 100)}%` : ''} · {androidRes.thermalLabel}
                        </div>
                      )}

                      <SwitchRow
                        testId="toggle-auto-quality-tier"
                        title={isAndroidRuntime ? '智能温控与弹性动态分辨率（DRS）' : '智能适配核显、电池与掉帧自降载'}
                        desc={
                          isAndroidRuntime
                            ? '正常离电保持视网膜级锐利歌词；仅在机身发热、系统省电或低电量（≤15%）时自动微调背景/3D 负载并流畅回升'
                            : '轻薄本离电自动降 30 FPS / 去毛玻璃；无GPU或软渲染自动启用零 WebGL 纯享舞台'
                        }
                        on={visual.autoQualityTier !== false}
                        onToggle={() => {
                          const nextAuto = !(visual.autoQualityTier !== false);
                          void updateVisualSettings({
                            autoQualityTier: nextAuto,
                            ...(nextAuto && gpuInfo?.recommendedTier ? { qualityTier: gpuInfo.recommendedTier } : {}),
                          });
                          pushToast(
                            nextAuto
                              ? `已开启智能硬件适配（当前推荐：${formatQualityTierLabel(gpuInfo?.recommendedTier || 'balanced', isAndroidRuntime)}）`
                              : '已关闭自动画质调控，保持当前手动档位',
                            'info'
                          );
                        }}
                      />

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                        <button
                          type="button"
                          data-testid="preset-ultrabook-eco"
                          className={`mh-btn ${(isAndroidRuntime ? visual.qualityTier === 'balanced' && visual.autoQualityTier !== false : visual.qualityTier === 'eco') ? 'mh-btn-active' : ''}`}
                          style={{ fontSize: 11, padding: '6px 8px' }}
                          onClick={() => {
                            if (isAndroidRuntime) {
                              void updateVisualSettings({
                                qualityTier: 'balanced',
                                autoQualityTier: true,
                              });
                              pushToast('已启用移动端高清省电（锐利歌词高分渲染 · 背景低像素省电 · 40fps 控温）', 'success');
                            } else {
                              void updateVisualSettings({
                                qualityTier: 'eco',
                                autoQualityTier: false,
                                motion: Math.min(visual.motion, 0.78),
                              });
                              pushToast('已启用轻薄本静音省电（30 FPS · 单层背景 · 关闭实时毛玻璃）', 'success');
                            }
                          }}
                        >
                          {isAndroidRuntime ? '一键高清省电（推荐）' : '一键轻薄本静音省电'}
                        </button>
                        <button
                          type="button"
                          data-testid="preset-zero-gpu-still"
                          className={`mh-btn ${visual.qualityTier === 'still' ? 'mh-btn-active' : ''}`}
                          style={{ fontSize: 11, padding: '6px 8px' }}
                          onClick={() => {
                            void updateVisualSettings({
                              qualityTier: 'still',
                              autoQualityTier: false,
                              particlesEnabled: false,
                            });
                            pushToast(
                              isAndroidRuntime
                                ? '已启用零动效省电模式（高清静态歌词 · 0 WebGL · 极致续航）'
                                : '已启用无GPU极速纯享模式（0 WebGL · 0 实时模糊 · 极低 CPU）',
                              'success'
                            );
                          }}
                        >
                          {isAndroidRuntime ? '一键零动效省电' : '一键无GPU极速纯享'}
                        </button>
                      </div>

                      <div style={{ fontSize: 10.5, color: 'var(--mh-text-muted)', lineHeight: 1.45 }}>
                        {isAndroidRuntime
                          ? effectiveTierNow === 'still'
                            ? '当前运行零动效省电舞台：高清静态歌词渲染，彻底关闭实时动画与着色器，显著延长手机续航。'
                            : '已启用感知分层渲染（文字高 DPR 锐利显示 + 背景低像素柔焦省电 + 像素面积预算防平板爆显存），切后台自动 0% GPU 休眠。'
                          : visual.qualityTier === 'still' || (gpuInfo?.isSoftwareRenderer && visual.autoQualityTier)
                            ? '当前运行零 WebGL 纯 DOM 舞台：完全跳过显卡着色器与毛玻璃合成，无独显/核显电脑风扇静音无卡顿。'
                            : visual.qualityTier === 'eco' || (gpuInfo?.onBattery && visual.autoQualityTier)
                              ? '当前运行轻薄本低功耗策略：30 FPS 锁帧、高分屏 0.8x 智能缩放、关闭实时毛玻璃模糊、双层舞台降为单层渲染，暂停自动降 4 FPS。'
                              : '暂停播放或切换后台时仍会自动降频休眠，兼顾流畅观感与笔记本散热。'}
                      </div>
                    </>
                  );
                })()}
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
  );
};
