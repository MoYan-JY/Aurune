// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useState } from 'react';
import { Cloud, Copy, Cpu, Download, Monitor, Radio, RefreshCw, Shield, Smartphone, Sparkles, Trash2 } from 'lucide-react';
import type { QualityTier } from '@meloharbor/shared';
import { formatGpuClassLabel, hasActiveMeloModCapability } from '@meloharbor/shared';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { MicroGuideCard } from '../MicroGuideCard';
import {
  computeAndroidResolutionSummary,
  formatAndroidThermalLabel,
  formatQualityTierLabel,
  resolveEffectiveVisualTier,
} from '../../stage/stagePerfGovernor';
import { WeatherLocationSettingsCard } from './WeatherLocationSettingsCard';
import { ModCenterSection } from './ModCenterSection';
import { HostUpdaterSection } from './HostUpdaterSection';
import { SwitchRow } from './shared';
import { RangeSlider } from '../RangeSlider';

export interface SystemSettingsTabProps {
  open: boolean;
  highlightAiConfig: boolean;
  aiConfigSectionRef: React.RefObject<HTMLDivElement | null>;
  aiApiKeyInputRef: React.RefObject<HTMLInputElement | null>;
}

export const SystemSettingsTab: React.FC<SystemSettingsTabProps> = ({
  open,
  highlightAiConfig,
  aiConfigSectionRef,
  aiApiKeyInputRef,
}) => {
  const settings = usePlayerStore((s) => s.settings);
  const gpuInfo = usePlayerStore((s) => s.gpuInfo);
  const androidHealth = usePlayerStore((s) => s.androidHealth);
  const stageDrsScale = usePlayerStore((s) => s.stageDrsScale);
  const capabilities = usePlayerStore((s) => s.capabilities);
  const desktopLyricsOpen = usePlayerStore((s) => s.desktopLyricsOpen);
  const desktopLyricsLocked = usePlayerStore((s) => s.desktopLyricsLocked);
  const miniCapsuleOpen = usePlayerStore((s) => s.miniCapsuleOpen);
  const perfHudOpen = usePlayerStore((s) => s.perfHudOpen);
  const wallpaperStatus = usePlayerStore((s) => s.wallpaperStatus);
  const wallpaperDisplays = usePlayerStore((s) => s.wallpaperDisplays);
  const stageGatewayStatus = usePlayerStore((s) => s.stageGatewayStatus);
  const syncStatus = usePlayerStore((s) => s.syncStatus);
  const meloMods = usePlayerStore((s) => s.meloMods);
  const meloModSafeMode = usePlayerStore((s) => s.meloModSafeMode);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const updateDesktopSettings = usePlayerStore((s) => s.updateDesktopSettings);
  const toggleDesktopLyrics = usePlayerStore((s) => s.toggleDesktopLyrics);
  const toggleDesktopLyricsLock = usePlayerStore((s) => s.toggleDesktopLyricsLock);
  const toggleMiniCapsule = usePlayerStore((s) => s.toggleMiniCapsule);
  const setPerfHudOpen = usePlayerStore((s) => s.setPerfHudOpen);
  const toggleWallpaperMode = usePlayerStore((s) => s.toggleWallpaperMode);
  const configureStageGateway = usePlayerStore((s) => s.configureStageGateway);
  const rotateStageGatewayCode = usePlayerStore((s) => s.rotateStageGatewayCode);
  const refreshSyncStatus = usePlayerStore((s) => s.refreshSyncStatus);
  const runCloudSync = usePlayerStore((s) => s.runCloudSync);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const isAndroidRuntime = Boolean(capabilities.isAndroid || capabilities.runtime === 'android');
  const isWebRuntime = capabilities.runtime === 'web_static' || capabilities.runtime === 'web_gateway';

  const [aiApiKeyInput, setAiApiKeyInput] = useState('');
  const [aiBaseUrl, setAiBaseUrl] = useState(settings.ai.baseUrl);
  const [aiModel, setAiModel] = useState(settings.ai.model);
  const [syncEndpoint, setSyncEndpoint] = useState(settings.desktop.sync?.endpointUrl || '');
  const [syncTokenInput, setSyncTokenInput] = useState('');
  const [syncE2eeInput, setSyncE2eeInput] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);
  const [gpuAccel, setGpuAccel] = useState(true);
  const [gpuAdapter, setGpuAdapter] = useState('');

  useEffect(() => {
    if (!open) return;
    setAiBaseUrl(settings.ai.baseUrl);
    setAiModel(settings.ai.model);
    setSyncEndpoint(settings.desktop.sync?.endpointUrl || '');
    void window.meloharbor
      .getGpuAcceleration()
      .then((r) => {
        setGpuAccel(r.hardwareAcceleration);
        setGpuAdapter(r.adapter);
      })
      .catch(() => {});
  }, [open, settings.ai.baseUrl, settings.ai.model, settings.desktop.sync?.endpointUrl]);

  const { visual, desktop, ai } = settings;

  return (
            <>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="mh-scene-group-title">
                  {isAndroidRuntime
                    ? '安卓端窗口与悬浮体验'
                    : isWebRuntime
                      ? '网页端窗口与小窗体验'
                      : capabilities.isMac
                        ? 'macOS 桌面生态'
                        : 'Windows 桌面生态'}
                </div>

                {capabilities.supportsMenuBarLyrics && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 4 }}>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>顶部菜单栏歌词（刘海屏安全档位）</div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                      {(
                        [
                          { id: 'off', label: '关闭' },
                          { id: 'compact', label: '紧凑 8 字' },
                          { id: 'standard', label: '标准 14 字' },
                          { id: 'wide', label: '宽屏 24 字' },
                        ] as const
                      ).map((opt) => {
                        const active = (desktop.macMenuBarLyricsMode ?? 'off') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            className={`mh-btn ${active ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                            style={{ fontSize: 11, padding: '5px 6px' }}
                            onClick={async () => {
                              await window.meloharbor.systemSetMacMenuBarLyricsMode?.(opt.id);
                              await updateDesktopSettings({ macMenuBarLyricsMode: opt.id });
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {capabilities.supportsTaskbarWidget && (
                  <SwitchRow
                    testId="toggle-taskbar-widget"
                    title="任务栏歌词"
                    desc="在屏幕下方任务栏显示滚动歌词小部件"
                    on={Boolean(desktop.taskbarWidgetEnabled)}
                    onToggle={() =>
                      void updateDesktopSettings({ taskbarWidgetEnabled: !desktop.taskbarWidgetEnabled })
                    }
                  />
                )}
                {(capabilities.supportsNativeLyricsWindow || capabilities.supportsDocumentPiP || capabilities.supportsFloatingLyrics) && (
                  <SwitchRow
                    testId="toggle-desktop-lyrics"
                    title={
                      isAndroidRuntime
                        ? '系统级悬浮穿透歌词'
                        : isWebRuntime
                          ? '置顶悬浮画中画歌词'
                          : '桌面悬浮歌词'
                    }
                    desc={
                      isAndroidRuntime
                        ? '基于 Android SYSTEM_ALERT_WINDOW 在桌面或其他应用上方显示双语悬浮歌词'
                        : isWebRuntime
                          ? '基于 Chrome/Edge Document PiP 在桌面任意窗口上方置顶显示双语歌词'
                          : '在桌面上显示独立的悬浮歌词窗口'
                    }
                    on={desktopLyricsOpen}
                    onToggle={() => void toggleDesktopLyrics()}
                  />
                )}
                {(capabilities.supportsNativeLyricsWindow || capabilities.supportsFloatingLyrics) && (
                  <SwitchRow
                    testId="toggle-desktop-lyrics-lock"
                    title="悬浮歌词锁定穿透"
                    desc="锁定后触摸/鼠标可完全穿透，不影响刷其他应用"
                    on={desktopLyricsLocked}
                    onToggle={() => void toggleDesktopLyricsLock()}
                  />
                )}
                {(capabilities.supportsNativeLyricsWindow || capabilities.supportsDocumentPiP) && (
                  <SwitchRow
                    testId="toggle-mini-capsule"
                    title={isWebRuntime ? '置顶迷你胶囊窗 (PiP)' : '迷你悬浮胶囊窗'}
                    desc={
                      isWebRuntime
                        ? '基于浏览器 Document PiP 的独立置顶迷你播放控制条'
                        : '收起为超窄胶囊条，常驻桌面角落'
                    }
                    on={miniCapsuleOpen}
                    onToggle={() => void toggleMiniCapsule()}
                  />
                )}
                <SwitchRow
                  testId="toggle-perf-hud"
                  title="性能诊断浮层"
                  desc="实时显示 FPS、帧耗时与内存占用"
                  on={perfHudOpen}
                  onToggle={() => setPerfHudOpen(!perfHudOpen)}
                />

                {capabilities.supportsNativeLyricsWindow && (
                  <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                    <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>桌面悬浮歌词字号</span>
                      <span>{desktop.desktopLyricsFontSize}px</span>
                    </span>
                    <RangeSlider
                      data-testid="desktop-lyric-size-slider"
                      min={22}
                      max={76}
                      step={2}
                      value={desktop.desktopLyricsFontSize}
                      onChange={(e) =>
                        void updateDesktopSettings({ desktopLyricsFontSize: Number(e.target.value) })
                      }
                    />
                  </label>
                )}

                {!isWebRuntime && !isAndroidRuntime && (
                  <>
                    {capabilities.isMac ? (
                      <SwitchRow
                        title="关闭窗口常驻顶部菜单栏"
                        desc="点击红色关闭按钮时隐藏窗口并继续在后台播放（按 ⌘Q 彻底退出）"
                        on={true}
                        onToggle={() => {
                          void updateDesktopSettings({ closeToTray: true });
                          pushToast('遵循 macOS 原生规范：关闭主窗口将隐藏至菜单栏继续播放，如需彻底退出请按 ⌘Q', 'info');
                        }}
                      />
                    ) : (
                      <div
                        data-testid="close-behavior-selector"
                        style={{
                          padding: '10px 12px',
                          borderRadius: 12,
                          background: 'rgba(255, 255, 255, 0.04)',
                          border: '1px solid rgba(255, 255, 255, 0.09)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        <div>
                          <div style={{ fontSize: 12.5, fontWeight: 600, color: '#f5f5f7' }}>
                            关闭主窗口时
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--mh-mist)', marginTop: 2 }}>
                            默认退出到系统托盘继续后台播放，可在托盘右键菜单彻底退出
                          </div>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                          <button
                            type="button"
                            data-testid="close-behavior-tray"
                            className={`mh-btn ${(desktop.closeBehavior ? desktop.closeBehavior === 'tray' : desktop.closeToTray !== false) ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                            style={{ fontSize: 12, padding: '7px 10px' }}
                            onClick={() => {
                              void updateDesktopSettings({ closeToTray: true, closeBehavior: 'tray' });
                              pushToast('关闭窗口将退出到系统托盘（后台继续播放）', 'info');
                            }}
                          >
                            退出到托盘（默认）
                          </button>
                          <button
                            type="button"
                            data-testid="close-behavior-quit"
                            className={`mh-btn ${(desktop.closeBehavior ? desktop.closeBehavior === 'quit' : desktop.closeToTray === false) ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                            style={{ fontSize: 12, padding: '7px 10px' }}
                            onClick={() => {
                              void updateDesktopSettings({ closeToTray: false, closeBehavior: 'quit' });
                              pushToast('关闭窗口将直接退出程序', 'info');
                            }}
                          >
                            直接退出程序
                          </button>
                        </div>
                      </div>
                    )}
                    {capabilities.supportsLoginItem && (
                      <SwitchRow
                        title="开机自动启动（系统登录项）"
                        desc="通过苹果原生 SMAppService 注册，随时可在系统设置中取消"
                        on={Boolean(desktop.launchAtLogin)}
                        onToggle={async () => {
                          const next = !desktop.launchAtLogin;
                          const res = await window.meloharbor.systemSetLaunchAtLogin?.(next);
                          const applied = res ? res.enabled : next;
                          await updateDesktopSettings({ launchAtLogin: applied });
                          if (res && applied !== next) {
                            pushToast(
                              '系统未能修改登录项，请确认 Aurune.app 位于「应用程序」并在「系统设置 → 通用 → 登录项」中允许',
                              'warn'
                            );
                          }
                        }}
                      />
                    )}
                    <SwitchRow
                      title="全局媒体键与快捷键"
                      desc={capabilities.isMac ? '支持 F7–F9 媒体键 · ⌥⌘L 切换桌面歌词锁定' : 'Ctrl+Alt+L 切换歌词 · Ctrl+Alt+W 切壁纸'}
                      on={desktop.globalHotkeysEnabled}
                      onToggle={() =>
                        void updateDesktopSettings({ globalHotkeysEnabled: !desktop.globalHotkeysEnabled })
                      }
                    />
                  </>
                )}
                <SwitchRow
                  testId="toggle-pause-on-disconnect"
                  title="拔出耳机 / 断开蓝牙时自动暂停"
                  desc="音频输出设备断开切回扬声器时立即暂停播放，防止意外公放"
                  on={desktop.pauseOnAudioDeviceDisconnect !== false}
                  onToggle={() =>
                    void updateDesktopSettings({
                      pauseOnAudioDeviceDisconnect: desktop.pauseOnAudioDeviceDisconnect === false,
                    })
                  }
                />
                {!isWebRuntime && !isAndroidRuntime && (
                  <div
                    data-testid="desktop-data-security-actions"
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 6,
                      paddingTop: 6,
                      borderTop: '1px solid rgba(255,255,255,0.1)',
                    }}
                  >
                    <button
                      type="button"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 11.5, padding: '5px 10px' }}
                      onClick={async () => {
                        const res = await window.meloharbor.systemClearCache?.();
                        if (res) pushToast(res.message, res.ok ? 'success' : 'warn');
                      }}
                    >
                      <Trash2 size={12} /> 清理缓存
                    </button>
                    <button
                      type="button"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 11.5, padding: '5px 10px' }}
                      onClick={async () => {
                        const res = await window.meloharbor.systemBackupDatabase?.();
                        if (res && res.message) pushToast(res.message, res.ok ? 'success' : 'info');
                      }}
                    >
                      <Download size={12} /> 导出数据备份
                    </button>
                    <button
                      type="button"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 11.5, padding: '5px 10px', color: '#ffb4a8' }}
                      onClick={async () => {
                        await usePlayerStore.getState().logoutAllAccounts();
                      }}
                    >
                      <Shield size={12} /> 注销全部账号并清除凭据
                    </button>
                  </div>
                )}
                <SwitchRow
                  title="优先本地无损"
                  desc="在线曲目自动匹配本地 FLAC/WAV 母带文件"
                  on={desktop.preferredLocalLossless}
                  onToggle={() =>
                    void updateDesktopSettings({ preferredLocalLossless: !desktop.preferredLocalLossless })
                  }
                />
                <SwitchRow
                  testId="toggle-weather-location"
                  title="允许自动获取位置信息（天气定位）"
                  desc="默认关闭（不联网获取 IP 位置）；开启后通过公开天气接口自动显示本地天气，也可在下方或主页手动指定国家/省州/城市"
                  on={Boolean(desktop.weatherLocationEnabled)}
                  onToggle={() => {
                    const next = !desktop.weatherLocationEnabled;
                    void updateDesktopSettings({ weatherLocationEnabled: next });
                    pushToast(
                      next ? '已开启位置定位（天气小组件将自动获取所在城市天气）' : '已关闭位置定位（仅在手动填写城市时查询天气）',
                      'info'
                    );
                  }}
                />
                <WeatherLocationSettingsCard />
                {capabilities.supportsProviders &&
                  hasActiveMeloModCapability(meloMods, meloModSafeMode, 'vip_cross_source_fallback') && (
                  <SwitchRow
                    testId="toggle-cross-source-fallback"
                    title="跨平台补全完整版（外置 Mod）"
                    desc="试听/无版权时自动匹配本地无损、NAS 或其他已登录平台完整版"
                    on={desktop.crossSourceFallbackEnabled !== false}
                    onToggle={() =>
                      void updateDesktopSettings({
                        crossSourceFallbackEnabled: desktop.crossSourceFallbackEnabled === false,
                      })
                    }
                  />
                )}
              </div>

              {!isWebRuntime && !isAndroidRuntime && (
              <div>
                <div className="mh-scene-group-title">性能与渲染</div>
                <SwitchRow
                  testId="toggle-gpu-acceleration"
                  title="GPU 硬件加速"
                  desc={
                    gpuAdapter
                      ? `当前显卡：${gpuAdapter} · 关闭后改用 CPU 软件渲染，需重启生效`
                      : '关闭后改用 CPU 软件渲染，需重启生效'
                  }
                  on={gpuAccel}
                  onToggle={() => {
                    const next = !gpuAccel;
                    setGpuAccel(next);
                    void window.meloharbor.setGpuAcceleration(next);
                    pushToast(next ? '已开启 GPU 硬件加速，重启后生效' : '已关闭 GPU 硬件加速，重启后生效', 'info');
                  }}
                />
                <button
                  className="mh-btn"
                  style={{ fontSize: 12, alignSelf: 'flex-start', marginTop: 2 }}
                  onClick={() => void window.meloharbor.relaunchApp()}
                >
                  <RefreshCw size={13} /> 立即重启应用以应用显卡设置
                </button>
              </div>
              )}

              {/* T3.1 Windows Dynamic Lyrics Wallpaper Mode (Desktop Win10/11 only) */}
              {capabilities.supportsWinWallpaper && (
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
              )}

              {/* T3.3 Open Stage Gateway (OBS Transparent Source + LAN Mobile Remote + AI Copilot 3.0) */}
              {!isWebRuntime && !isAndroidRuntime && (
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
                          {stageGatewayStatus.tlsEnabled ? ' · HTTPS/WSS TLS 加密' : ' · 本机回环 + Token 鉴权'}
                        </div>
                        {stageGatewayStatus.tlsEnabled && stageGatewayStatus.tlsFingerprint && (
                          <div style={{ fontSize: 9.5, color: 'rgba(235,228,214,0.56)', wordBreak: 'break-all' }}>
                            TLS SHA-256 指纹：{stageGatewayStatus.tlsFingerprint.slice(0, 35)}…
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
              )}

              <div
                ref={aiConfigSectionRef}
                data-testid="me-ai-config-section"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 12,
                  padding: highlightAiConfig ? '12px 12px 12px' : '12px 0 0',
                  borderRadius: highlightAiConfig ? 12 : 0,
                  background: highlightAiConfig ? 'rgba(var(--mh-accent-rgb), 0.11)' : 'transparent',
                  boxShadow: highlightAiConfig ? '0 0 0 1px rgba(var(--mh-accent-rgb), 0.45)' : 'none',
                  transition: 'background 300ms ease, box-shadow 300ms ease, padding 200ms ease',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 600 }}>
                  <Cpu size={13} style={{ verticalAlign: -2, marginRight: 5, color: '#ffffff' }} />
                  AI 听歌副驾 3.0 引擎配置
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
                        ref={aiApiKeyInputRef}
                        data-testid="me-ai-apikey-input"
                        type="password"
                        value={aiApiKeyInput}
                        onChange={(e) => setAiApiKeyInput(e.target.value)}
                        placeholder={
                          ai.hasApiKey
                            ? `已安全加密存储至 ${capabilities.isAndroid ? 'Android Keystore' : capabilities.isMac ? 'macOS Keychain' : 'DPAPI'}（留空保持不变）`
                            : `输入 API Key（${capabilities.isAndroid ? 'Android Keystore' : capabilities.isMac ? 'macOS Keychain' : 'DPAPI'} 加密存储）`
                        }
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
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Cloud size={14} color="var(--mh-accent)" /> 256 桶 Merkle 可选云同步
                  </div>
                  <span style={{ fontSize: 10, color: syncStatus?.e2eeEnabled ? '#8ef0b8' : 'var(--mh-mist)' }}>
                    {syncStatus?.e2eeEnabled ? '🔒 E2EE 端到端加密' : 'HTTPS 传输'}
                    {syncStatus ? ` · ${syncStatus.localRecordCount} 条` : ''}
                  </span>
                </div>
                <div
                  style={{
                    fontSize: 10.5,
                    color: 'var(--mh-mist)',
                    lineHeight: 1.5,
                    padding: '7px 9px',
                    borderRadius: 9,
                    background: 'rgba(255,255,255,0.04)',
                    border: '1px solid rgba(255,255,255,0.09)',
                  }}
                >
                  <div>
                    <strong style={{ color: '#fff' }}>强制 HTTPS 传输</strong>（拒绝明文 HTTP，防窃听私密笔记与令牌）。
                  </div>
                  <div>
                    <strong style={{ color: '#fff' }}>服务端可读数据说明：</strong>
                    {syncStatus?.e2eeEnabled ? (
                      <span style={{ color: '#8ef0b8' }}>
                        已开启客户端 AES-256-GCM 端到端加密——笔记正文、歌词摘录、自建歌单与主题均在本机加密后再上传，同步服务端仅存密文，无法读取正文。
                      </span>
                    ) : (
                      <span>
                        未设置加密口令时，同步服务将以 JSON 存储并<strong>可读取</strong>您上传的歌曲笔记正文、歌词摘录、自建歌单名、AI 词境主题与视觉/歌词偏好（绝不上传音乐平台 Cookie/密码或本地路径）。如需服务端零可读，请在下方设置端到端加密口令。
                      </span>
                    )}
                  </div>
                </div>
                <input
                  data-testid="sync-endpoint-input"
                  value={syncEndpoint}
                  onChange={(e) => setSyncEndpoint(e.target.value)}
                  placeholder="同步端点 URL（强制 https://，如 https://sync.example.com）"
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
                  placeholder={
                    syncStatus?.hasAuthToken
                      ? 'Bearer Token 已加密存储（留空不变）'
                      : `访问 Token（服务端必填，${capabilities.isAndroid ? 'Android Keystore' : capabilities.isMac ? 'macOS Keychain' : 'DPAPI'} 加密）`
                  }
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
                  data-testid="sync-e2ee-input"
                  type="password"
                  value={syncE2eeInput}
                  onChange={(e) => setSyncE2eeInput(e.target.value)}
                  placeholder={
                    syncStatus?.e2eeEnabled
                      ? '端到端加密口令已配置（留空保持不变，多端须一致）'
                      : '推荐：设置端到端加密口令（AES-256-GCM 本机加密后再上传）'
                  }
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
                      const trimmedUrl = syncEndpoint.trim();
                      if (trimmedUrl && !/^https:\/\//i.test(trimmedUrl)) {
                        pushToast('云同步强制要求 https:// 加密地址，已拦截明文 HTTP', 'warn');
                        return;
                      }
                      setSyncBusy(true);
                      try {
                        await window.meloharbor.syncConfigure({
                          enabled: Boolean(trimmedUrl),
                          endpointUrl: trimmedUrl,
                          ...(syncTokenInput.trim() ? { authToken: syncTokenInput.trim() } : {}),
                          ...(syncE2eeInput.trim() ? { e2eePassphrase: syncE2eeInput.trim() } : {}),
                        });
                        setSyncTokenInput('');
                        setSyncE2eeInput('');
                        await refreshSyncStatus();
                        pushToast('云同步端点配置已安全保存', 'success');
                      } catch (err) {
                        pushToast(err instanceof Error ? err.message : '保存同步配置失败', 'warn');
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
                        const res = await runCloudSync();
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
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, cursor: 'pointer' }}>
                  <input
                    data-testid="sync-auto-startup-toggle"
                    type="checkbox"
                    checked={Boolean(syncStatus?.autoSyncOnStartup)}
                    disabled={syncBusy || !syncStatus?.enabled}
                    onChange={async (e) => {
                      try {
                        await window.meloharbor.syncConfigure({ autoSyncOnStartup: e.target.checked });
                        await refreshSyncStatus();
                      } catch (err) {
                        pushToast(err instanceof Error ? err.message : '保存同步配置失败', 'warn');
                      }
                    }}
                  />
                  启动时自动同步一次
                </label>
                {syncStatus?.lastResult && (
                  <div style={{ fontSize: 10.5, color: 'var(--mh-accent-soft)' }}>{syncStatus.lastResult}</div>
                )}
              </div>
              <ModCenterSection open={open} />
              <HostUpdaterSection open={open} />
    </>
  );
};
