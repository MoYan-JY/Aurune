// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useState } from 'react';
import { Download, FolderOpen, Loader2, RefreshCw, RotateCw, ShieldCheck, Smartphone } from 'lucide-react';
import {
  ANDROID_APP_VERSION,
  APP_VERSION,
  DEFAULT_UPDATE_SETTINGS,
} from '@meloharbor/shared';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { OpenSourceNoticesCard } from '../OpenSourceNoticesCard';
import { canInstallPwa, subscribePwaState, triggerPwaInstall } from '../../bridge/initBridge';
import { FLAVOR_BADGE, SwitchRow } from './shared';

export const HostUpdaterSection: React.FC<{ open: boolean }> = ({ open }) => {
  const settings = usePlayerStore((s) => s.settings);
  const capabilities = usePlayerStore((s) => s.capabilities);
  const desktopLyricsOpen = usePlayerStore((s) => s.desktopLyricsOpen);
  const desktopLyricsLocked = usePlayerStore((s) => s.desktopLyricsLocked);
  const toggleDesktopLyrics = usePlayerStore((s) => s.toggleDesktopLyrics);
  const toggleDesktopLyricsLock = usePlayerStore((s) => s.toggleDesktopLyricsLock);
  const updaterState = usePlayerStore((s) => s.updaterState);
  const updateActionPending = usePlayerStore((s) => s.updateActionPending);
  const isCheckingUpdate = updaterState?.status === 'checking' || updateActionPending === 'checking';
  const checkForUpdates = usePlayerStore((s) => s.checkForUpdates);
  const downloadUpdate = usePlayerStore((s) => s.downloadUpdate);
  const installUpdateAndRestart = usePlayerStore((s) => s.installUpdateAndRestart);
  const skipAvailableUpdate = usePlayerStore((s) => s.skipAvailableUpdate);
  const updateUpdaterSettings = usePlayerStore((s) => s.updateUpdaterSettings);
  const setUpdateModalOpen = usePlayerStore((s) => s.setUpdateModalOpen);
  const webPendingFolderCount = usePlayerStore((s) => s.webPendingFolderCount);
  const webSetGatewayUrl = usePlayerStore((s) => s.webSetGatewayUrl);
  const webRestoreFolderPermissions = usePlayerStore((s) => s.webRestoreFolderPermissions);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const isWebRuntime = capabilities.runtime === 'web_static' || capabilities.runtime === 'web_gateway';
  const updaterCfg = { ...DEFAULT_UPDATE_SETTINGS, ...(settings.desktop.updater ?? {}) };
  const [customFeedInput, setCustomFeedInput] = useState((updaterCfg.customFeedUrls ?? []).join('\n'));
  const [showCustomFeed, setShowCustomFeed] = useState(false);
  const [gatewayUrlInput, setGatewayUrlInput] = useState(capabilities.gatewayBaseUrl ?? '');
  const [pwaInstallable, setPwaInstallable] = useState(() => canInstallPwa());

  useEffect(() => {
    setGatewayUrlInput(capabilities.gatewayBaseUrl ?? '');
  }, [capabilities.gatewayBaseUrl]);

  useEffect(() => {
    if (!isWebRuntime) return;
    return subscribePwaState(() => setPwaInstallable(canInstallPwa()));
  }, [isWebRuntime]);

  useEffect(() => {
    if (!open) return;
    setCustomFeedInput((settings.desktop.updater?.customFeedUrls ?? []).join('\n'));
  }, [open, settings.desktop.updater]);

  return (
    <>
              {/* Version & Online Auto-Update Card (Desktop) OR Web/PWA Host Card (Web) */}
              {capabilities.supportsDesktopUpdater ? (
              <div
                data-testid="me-updater-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ShieldCheck size={14} color="var(--mh-accent)" />
                    版本与在线更新
                  </div>
                  <span
                    data-testid="me-updater-flavor-badge"
                    style={{
                      fontSize: 10.5,
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: 'rgba(var(--mh-accent-rgb), 0.14)',
                      border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                      color: 'var(--mh-accent-soft)',
                    }}
                  >
                    {FLAVOR_BADGE[updaterState?.flavor ?? 'dev']}
                  </span>
                </div>

                <div
                  data-testid="about-version-card"
                  style={{
                    padding: '13px 15px',
                    borderRadius: 14,
                    background: 'rgba(255,255,255,0.045)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    fontSize: 12,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--mh-accent-soft)' }}>
                      Aurune {updaterState?.currentDisplayVersion || APP_VERSION}
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                      {updaterState?.lastCheckedAt
                        ? `上次检查：${new Date(updaterState.lastCheckedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                        : '尚未检查'}
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--mh-mist)' }}>
                    版权归属：Copyright © 2026 · 作者：MoYan · GPL-3.0-only
                  </div>

                  {/* Official Public Release Channel */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontSize: 11.5, color: 'var(--mh-mist)' }}>更新通道</span>
                    <span
                      data-testid="updater-channel-stable"
                      style={{
                        fontSize: 11,
                        padding: '3px 10px',
                        borderRadius: 999,
                        background: 'rgba(var(--mh-accent-rgb), 0.14)',
                        border: '1px solid rgba(var(--mh-accent-rgb), 0.4)',
                        color: 'var(--mh-accent-soft)',
                        fontWeight: 500,
                      }}
                    >
                      正式版（公开发布最新）
                    </span>
                  </div>

                  <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={updaterCfg.autoCheckOnStartup !== false}
                      onChange={(e) => void updateUpdaterSettings({ autoCheckOnStartup: e.target.checked })}
                    />
                    启动 8 秒后静默检查更新（不打扰听歌）
                  </label>
                  <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={updaterCfg.silentInstall !== false}
                      onChange={(e) => void updateUpdaterSettings({ silentInstall: e.target.checked })}
                    />
                    NSIS 安装版升级时使用静默覆盖安装
                  </label>

                  {/* Advanced: Custom Mirror Feed URL */}
                  <div>
                    <button
                      type="button"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 11, padding: '2px 4px', color: 'var(--mh-mist)' }}
                      onClick={() => setShowCustomFeed((v) => !v)}
                    >
                      {showCustomFeed ? '▾ 收起自定义更新源' : '▸ 高级：自定义更新源 URL（内网/自建镜像）'}
                    </button>
                    {showCustomFeed && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                        <textarea
                          data-testid="updater-custom-feed-input"
                          rows={2}
                          value={customFeedInput}
                          onChange={(e) => setCustomFeedInput(e.target.value)}
                          placeholder="每行一个 HTTPS 更新源 URL（如 https://releases.example.com/latest/update-manifest.json）"
                          style={{
                            width: '100%',
                            padding: 7,
                            borderRadius: 9,
                            background: 'rgba(0,0,0,0.34)',
                            border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                            color: '#fffdf8',
                            fontSize: 11,
                            resize: 'vertical',
                          }}
                        />
                        <button
                          type="button"
                          data-testid="updater-save-feeds-btn"
                          className="mh-btn"
                          style={{ fontSize: 11, alignSelf: 'flex-end', padding: '4px 10px' }}
                          onClick={async () => {
                            const urls = customFeedInput
                              .split(/\r?\n/)
                              .map((s) => s.trim())
                              .filter(Boolean);
                            const invalid = urls.find((u) => !/^https:\/\//i.test(u) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(u));
                            if (invalid) {
                              pushToast(`自定义更新源必须以 https:// 开头：${invalid}`, 'warn');
                              return;
                            }
                            await updateUpdaterSettings({ customFeedUrls: urls });
                            pushToast('已保存自定义更新源配置', 'success');
                          }}
                        >
                          保存更新源
                        </button>
                      </div>
                    )}
                  </div>

                  {updaterState?.status === 'downloading' && updaterState.progress && (
                    <div style={{ fontSize: 11.5, color: 'var(--mh-accent)' }}>
                      {updaterState.progress.receivedBytes === 0 && updaterState.progress.activeMirrorHost
                        ? `正在连接镜像节点：${updaterState.progress.activeMirrorHost}…`
                        : `正在下载新版本：${updaterState.progress.percent}%${updaterState.progress.activeMirrorHost ? `（${updaterState.progress.activeMirrorHost}）` : ''}（点击下方查看详情）`}
                    </div>
                  )}
                  {updaterState?.status === 'error' && updaterState.error && (
                    <div style={{ fontSize: 11, color: '#ffb4b4' }}>{updaterState.error}</div>
                  )}

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                    {updaterState?.status === 'ready_to_install' ? (
                      <button
                        type="button"
                        data-testid="updater-install-btn"
                        className="mh-btn mh-btn-gold"
                        style={{ flex: 1, fontSize: 12 }}
                        disabled={updateActionPending === 'installing'}
                        aria-busy={updateActionPending === 'installing'}
                        onClick={() => void installUpdateAndRestart()}
                      >
                        {updateActionPending === 'installing' ? (
                          <Loader2 size={13} className="mh-spin" />
                        ) : (
                          <RotateCw size={13} />
                        )}{' '}
                        {updateActionPending === 'installing'
                          ? '正在准备重启安装…'
                          : `立即重启完成更新 (${updaterState.availableRelease?.displayVersion})`}
                      </button>
                    ) : updaterState?.status === 'available' && updaterState.availableRelease ? (
                      <>
                        <button
                          type="button"
                          data-testid="updater-open-modal-btn"
                          className="mh-btn mh-btn-gold"
                          style={{ flex: 1, fontSize: 12 }}
                          onClick={() => setUpdateModalOpen(true)}
                        >
                          <Download size={13} /> 一键下载更新 ({updaterState.availableRelease.displayVersion})
                        </button>
                        {!updaterState.availableRelease.forceUpdate && (
                          <button
                            type="button"
                            className="mh-btn mh-btn-ghost"
                            style={{ fontSize: 11 }}
                            onClick={() => void skipAvailableUpdate()}
                          >
                            跳过
                          </button>
                        )}
                      </>
                    ) : updaterState?.status === 'downloading' || updaterState?.status === 'verifying' ? (
                      <button
                        type="button"
                        className="mh-btn mh-btn-gold"
                        style={{ flex: 1, fontSize: 12 }}
                        onClick={() => setUpdateModalOpen(true)}
                      >
                        <Loader2 size={13} className="mh-spin" /> 查看下载进度 ({updaterState.progress?.percent ?? 0}%)
                      </button>
                    ) : updaterState?.status === 'error' && updaterState.availableRelease ? (
                      <>
                        <button
                          type="button"
                          data-testid="updater-retry-download-btn"
                          className="mh-btn mh-btn-gold"
                          style={{ flex: 1, fontSize: 12 }}
                          disabled={updateActionPending === 'downloading'}
                          onClick={() => {
                            setUpdateModalOpen(true);
                            void downloadUpdate();
                          }}
                        >
                          <Download size={13} /> 重试下载 ({updaterState.availableRelease.displayVersion})
                        </button>
                        <button
                          type="button"
                          data-testid="updater-check-btn"
                          className="mh-btn"
                          style={{ fontSize: 11.5 }}
                          disabled={isCheckingUpdate}
                          onClick={() => void checkForUpdates({ manual: true })}
                        >
                          <RefreshCw size={12} /> 重新检查
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        data-testid="updater-check-btn"
                        data-loading={isCheckingUpdate ? 'true' : 'false'}
                        aria-busy={isCheckingUpdate}
                        className="mh-btn mh-btn-gold"
                        style={{ flex: 1, fontSize: 12 }}
                        disabled={isCheckingUpdate}
                        onClick={() => void checkForUpdates({ manual: true })}
                      >
                        {isCheckingUpdate ? (
                          <Loader2 size={13} className="mh-spin" data-testid="updater-check-spinner" />
                        ) : (
                          <RefreshCw size={13} />
                        )}{' '}
                        {isCheckingUpdate ? '正在检查更新…' : '检查更新'}
                      </button>
                    )}
                    {updaterState?.status === 'available' && (
                      <button
                        type="button"
                        className="mh-btn"
                        style={{ fontSize: 11.5 }}
                        disabled={updateActionPending === 'downloading'}
                        onClick={() => void downloadUpdate()}
                      >
                        {updateActionPending === 'downloading' ? (
                          <>
                            <Loader2 size={12} className="mh-spin" /> 准备下载…
                          </>
                        ) : (
                          '后台下载'
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>
              ) : capabilities.isAndroid ? (
              <div
                data-testid="android-host-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Smartphone size={14} color="var(--mh-accent)" />
                    Aurune 安卓原生端 · 独立正式更新通道
                  </div>
                  <span
                    data-testid="android-flavor-badge"
                    style={{
                      fontSize: 10.5,
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: 'rgba(var(--mh-accent-rgb), 0.14)',
                      border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                      color: 'var(--mh-accent-soft)',
                    }}
                  >
                    {capabilities.androidFlavor === 'store' ? '应用商店渠道 (store)' : '直装正式渠道 (direct)'}
                  </span>
                </div>

                <div
                  data-testid="about-version-card"
                  style={{
                    padding: '13px 15px',
                    borderRadius: 14,
                    background: 'rgba(255,255,255,0.045)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 9,
                    fontSize: 12,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--mh-accent-soft)' }}>
                      Aurune {updaterState?.currentDisplayVersion?.split(' (')[0] || ANDROID_APP_VERSION} · Android (arm64-v8a)
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                      {capabilities.androidFlavor === 'store' ? 'Ed25519 验签 · 应用商店渠道' : 'Ed25519 验签 · 支持增量热更'}
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--mh-mist)', lineHeight: 1.5 }}>
                    {capabilities.androidFlavor === 'store'
                      ? '版权归属：Copyright © 2026 · 作者：MoYan · GPL-3.0-only。零捆绑 FFmpeg/mpv；商店版仅校验新版并跳转应用商店升级。'
                      : '版权归属：Copyright © 2026 · 作者：MoYan · GPL-3.0-only。零捆绑 FFmpeg/mpv；直装版优先文件级增量热更，原生大版本自动回退全量 APK 校验安装。'}
                  </div>

                  {updaterState?.status === 'available' && updaterState.availableRelease && (
                    <div
                      data-testid="android-update-available-banner"
                      style={{
                        padding: '8px 10px',
                        borderRadius: 10,
                        background: 'rgba(var(--mh-accent-rgb), 0.14)',
                        border: '1px solid rgba(var(--mh-accent-rgb), 0.42)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      <span style={{ fontSize: 11.5, color: '#fff8e8' }}>
                        发现新版 {updaterState.availableRelease.displayVersion}
                        {capabilities.androidFlavor === 'store'
                          ? '（请前往应用商店升级）'
                          : updaterState.updateMode === 'delta_patch'
                            ? '（支持增量差异热更）'
                            : '（全量 APK）'}
                      </span>
                      <button
                        type="button"
                        data-testid="android-open-update-modal-btn"
                        className="mh-btn mh-btn-gold"
                        style={{ fontSize: 11.5, padding: '4px 12px' }}
                        onClick={() => setUpdateModalOpen(true)}
                      >
                        立即一键更新
                      </button>
                    </div>
                  )}

                  {updaterState?.status === 'ready_to_install' && updaterState.availableRelease && (
                    <button
                      type="button"
                      data-testid="android-install-ready-btn"
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 12 }}
                      onClick={() => void installUpdateAndRestart()}
                    >
                      <RotateCw size={13} />{' '}
                      {updaterState.updateMode === 'delta_patch'
                        ? `立即热重载升级 (${updaterState.availableRelease.displayVersion})`
                        : `立即安装 APK (${updaterState.availableRelease.displayVersion})`}
                    </button>
                  )}

                  {/* Advanced: Custom Mirror Feed URL (Android) */}
                  <div>
                    <button
                      type="button"
                      data-testid="android-custom-feed-toggle"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 11, padding: '2px 4px', color: 'var(--mh-mist)' }}
                      onClick={() => setShowCustomFeed((v) => !v)}
                    >
                      {showCustomFeed ? '▾ 收起自定义更新源' : '▸ 高级：自定义更新源 URL（国内自建站 / 内网镜像）'}
                    </button>
                    {showCustomFeed && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                        <textarea
                          data-testid="updater-custom-feed-input"
                          rows={2}
                          value={customFeedInput}
                          onChange={(e) => setCustomFeedInput(e.target.value)}
                          placeholder="每行一个 HTTPS 更新源 URL（如 https://aurune.pages.dev/dl/latest/manifest-android.json）"
                          style={{
                            width: '100%',
                            padding: 7,
                            borderRadius: 9,
                            background: 'rgba(0,0,0,0.34)',
                            border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                            color: '#fffdf8',
                            fontSize: 11,
                            resize: 'vertical',
                          }}
                        />
                        <button
                          type="button"
                          data-testid="updater-save-feeds-btn"
                          className="mh-btn"
                          style={{ fontSize: 11, alignSelf: 'flex-end', padding: '4px 10px' }}
                          onClick={async () => {
                            const urls = customFeedInput
                              .split(/\r?\n/)
                              .map((s) => s.trim())
                              .filter(Boolean);
                            const invalid = urls.find((u) => !/^https:\/\//i.test(u) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(u));
                            if (invalid) {
                              pushToast(`自定义更新源必须以 https:// 开头：${invalid}`, 'warn');
                              return;
                            }
                            await updateUpdaterSettings({ customFeedUrls: urls });
                            pushToast('已保存自定义更新源配置', 'success');
                          }}
                        >
                          保存更新源
                        </button>
                      </div>
                    )}
                  </div>

                  {updaterState?.status === 'downloading' && updaterState.progress && (
                    <div style={{ fontSize: 11.5, color: 'var(--mh-accent)' }}>
                      {updaterState.progress.receivedBytes === 0 && updaterState.progress.activeMirrorHost
                        ? `正在连接镜像节点：${updaterState.progress.activeMirrorHost}…`
                        : `正在下载新版本：${updaterState.progress.percent}%${updaterState.progress.activeMirrorHost ? `（${updaterState.progress.activeMirrorHost}）` : ''}`}
                    </div>
                  )}
                  {updaterState?.status === 'error' && updaterState.error && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ fontSize: 11, color: '#ffb4b4' }}>{updaterState.error}</div>
                      {updaterState.availableRelease && capabilities.androidFlavor !== 'store' && (
                        <button
                          type="button"
                          data-testid="android-retry-download-btn"
                          className="mh-btn mh-btn-gold"
                          style={{ fontSize: 11.5, alignSelf: 'flex-start', padding: '5px 12px' }}
                          disabled={updateActionPending === 'downloading'}
                          onClick={() => {
                            setUpdateModalOpen(true);
                            void downloadUpdate();
                          }}
                        >
                          <Download size={12} /> 重试下载 ({updaterState.availableRelease.displayVersion})
                        </button>
                      )}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      data-testid="android-scan-mediastore-btn"
                      className="mh-btn"
                      style={{ fontSize: 12 }}
                      onClick={() =>
                        void window.meloharbor
                          .libraryImportPaths(['__android_mediastore__'])
                          .then((res) => pushToast(`本机曲库扫描完成：新增 ${res.added} 首曲目`, 'success'))
                          .catch(() => pushToast('扫描本机音频失败，请检查存储音频权限', 'warn'))
                      }
                    >
                      <FolderOpen size={13} color="var(--mh-accent)" /> 扫描手机本地曲库
                    </button>
                    <button
                      type="button"
                      data-testid="android-floating-lyrics-btn"
                      className="mh-btn"
                      style={{ fontSize: 12 }}
                      onClick={() => void toggleDesktopLyrics()}
                    >
                      悬浮穿透歌词
                    </button>
                    <button
                      type="button"
                      data-testid="android-floating-lyrics-lock-btn"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 12 }}
                      onClick={() => void toggleDesktopLyricsLock()}
                    >
                      锁定/解锁穿透
                    </button>
                    <button
                      type="button"
                      data-testid="updater-check-btn"
                      data-loading={isCheckingUpdate ? 'true' : 'false'}
                      aria-busy={isCheckingUpdate}
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 12, flex: 1, minWidth: 140 }}
                      disabled={isCheckingUpdate}
                      onClick={() => void checkForUpdates({ manual: true })}
                    >
                      {isCheckingUpdate ? (
                        <Loader2 size={13} className="mh-spin" data-testid="updater-check-spinner" />
                      ) : (
                        <RefreshCw size={13} />
                      )}{' '}
                      {isCheckingUpdate
                        ? '正在校验签名…'
                        : capabilities.androidFlavor === 'store'
                          ? '检查商店新版'
                          : '检查安卓正式版更新'}
                    </button>
                  </div>
                </div>
              </div>
              ) : (
              <div
                data-testid="web-host-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ShieldCheck size={14} color="var(--mh-accent)" />
                    Aurune 网页版 · PWA &amp; 可选伴生网关
                  </div>
                  <span
                    style={{
                      fontSize: 10.5,
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: 'rgba(var(--mh-accent-rgb), 0.14)',
                      border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                      color: 'var(--mh-accent-soft)',
                    }}
                  >
                    {capabilities.runtime === 'web_gateway' ? '伴生网关增强' : '纯静态 PWA'}
                  </span>
                </div>

                <div
                  data-testid="about-version-card"
                  style={{
                    padding: '13px 15px',
                    borderRadius: 14,
                    background: 'rgba(255,255,255,0.045)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 9,
                    fontSize: 12,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--mh-accent-soft)' }}>
                      Aurune {APP_VERSION} · HTML / PWA
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>IndexedDB 本地持久化</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--mh-mist)', lineHeight: 1.5 }}>
                    版权归属：Copyright © 2026 · 作者：MoYan · GPL-3.0-only。本地曲库、个人资料与视觉调参均仅存于您的浏览器本地 IndexedDB，绝不上传第三方服务器。
                  </div>

                  <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      data-testid="web-settings-download-desktop-btn"
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 12, flex: 1, minWidth: 160 }}
                      onClick={() =>
                        void window.meloharbor.openExternalUrl('https://github.com/MoYan-JY/Aurune/releases/latest')
                      }
                    >
                      <Download size={13} /> 下载 Windows 完整版
                    </button>
                    <a
                      data-testid="web-settings-download-lite-btn"
                      href={`./lite/Aurune-Lite-${APP_VERSION.replace(/\s+/g, '-')}.exe`}
                      download={`Aurune-Lite-${APP_VERSION.replace(/\s+/g, '-')}.exe`}
                      className="mh-btn"
                      style={{ fontSize: 12, textDecoration: 'none' }}
                      title={`Aurune Lite ${APP_VERSION} — 内嵌单 HTML + Ed25519 验签原子更新，双击即开`}
                    >
                      <Download size={13} color="var(--mh-accent)" /> 下载极速轻量版 (.exe)
                    </a>
                    {pwaInstallable && (
                      <button
                        type="button"
                        data-testid="web-settings-install-pwa-btn"
                        className="mh-btn"
                        style={{ fontSize: 12 }}
                        onClick={() => void triggerPwaInstall()}
                      >
                        <Smartphone size={13} color="var(--mh-accent)" /> 安装为桌面 PWA 应用
                      </button>
                    )}
                    {capabilities.supportsFileSystemAccess && (
                      <button
                        type="button"
                        data-testid="web-settings-restore-folders-btn"
                        className="mh-btn"
                        style={{ fontSize: 12 }}
                        onClick={() => void webRestoreFolderPermissions()}
                      >
                        <FolderOpen size={13} color="var(--mh-accent)" /> 恢复本地目录授权
                        {webPendingFolderCount > 0 ? ` (${webPendingFolderCount})` : ''}
                      </button>
                    )}
                  </div>

                  <div
                    style={{
                      borderTop: '1px solid rgba(255,255,255,0.08)',
                      paddingTop: 9,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ fontSize: 11.5, color: '#f7f4ee', fontWeight: 500 }}>
                      可选自托管伴生网关（解锁四大平台扫码登录）
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--mh-mist)', lineHeight: 1.45 }}>
                      留空即以零服务端纯静态模式运行；若已通过 <code>docker-compose.web.yml</code> 自托管伴生网关，填入地址即可解锁网易云/QQ/酷狗/汽水聚合扫码。
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        data-testid="web-gateway-url-input"
                        type="url"
                        value={gatewayUrlInput}
                        onChange={(e) => setGatewayUrlInput(e.target.value)}
                        placeholder="例如 https://aurune-gw.example.com"
                        style={{
                          flex: 1,
                          padding: '6px 9px',
                          borderRadius: 9,
                          background: 'rgba(0,0,0,0.34)',
                          border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                          color: '#fffdf8',
                          fontSize: 11.5,
                        }}
                      />
                      <button
                        type="button"
                        data-testid="web-gateway-save-btn"
                        className="mh-btn"
                        style={{ fontSize: 11.5, padding: '5px 12px' }}
                        onClick={() => void webSetGatewayUrl(gatewayUrlInput)}
                      >
                        应用
                      </button>
                    </div>
                  </div>
                </div>
              </div>
              )}

              {/* Open-Source Licenses & Attribution (Bottom of Settings) */}
              <OpenSourceNoticesCard />
    </>
  );
};
