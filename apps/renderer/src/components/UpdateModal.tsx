// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { InstallFlavor } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { usePlayerStore } from '../stores/usePlayerStore';

const FLAVOR_LABEL: Record<InstallFlavor, string> = {
  nsis: 'NSIS 安装版',
  portable_exe: '单文件便携版',
  portable_zip: '绿色解压版',
  mac_app: 'macOS 应用包 (.app)',
  mac_readonly: 'macOS 只读镜像 / 隔离态',
  dev: '开发运行态',
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${Math.round(bytes)} B`;
}

function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '计算中…';
  if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
  return `${(bps / 1024).toFixed(0)} KB/s`;
}

function normalizeReleaseLines(lines: string[]): string {
  return lines
    .map((line) => line.replace(/^\s*(?:[-*•·]+|\d+[.)、])\s*/, '').trim())
    .filter(Boolean)
    .join('\n')
    .replace(/\s+/g, ' ');
}

export function hasDistinctChangelogMarkdown(highlights: string[], markdown?: string): boolean {
  const md = (markdown || '').trim();
  if (!md) return false;
  if (highlights.length === 0) return true;
  return normalizeReleaseLines(md.split(/\r?\n/)) !== normalizeReleaseLines(highlights);
}

export const UpdateModal: React.FC = () => {
  const open = usePlayerStore((s) => s.updateModalOpen);
  const setOpen = usePlayerStore((s) => s.setUpdateModalOpen);
  const updaterState = usePlayerStore((s) => s.updaterState);
  const updateActionPending = usePlayerStore((s) => s.updateActionPending);
  const capabilities = usePlayerStore((s) => s.capabilities);
  const checkForUpdates = usePlayerStore((s) => s.checkForUpdates);
  const downloadUpdate = usePlayerStore((s) => s.downloadUpdate);
  const cancelUpdateDownload = usePlayerStore((s) => s.cancelUpdateDownload);
  const installUpdateAndRestart = usePlayerStore((s) => s.installUpdateAndRestart);
  const skipAvailableUpdate = usePlayerStore((s) => s.skipAvailableUpdate);

  const { shouldRender, isExiting } = useAnimatedPresence(Boolean(open && updaterState), 170);
  if (!shouldRender || !updaterState) return null;

  const isAndroid = Boolean(capabilities.isAndroid);
  const isAndroidStore = isAndroid && capabilities.androidFlavor === 'store';
  const runtimeLabel = isAndroid
    ? isAndroidStore
      ? '安卓商店版 (store)'
      : '安卓直装正式版 (direct)'
    : FLAVOR_LABEL[updaterState.flavor];

  const {
    status,
    currentDisplayVersion,
    availableRelease,
    selectedArtifact,
    progress,
    error,
  } = updaterState;

  const isBusy = status === 'checking' || status === 'downloading' || status === 'verifying' || status === 'installing';
  const showChangelogMarkdown = Boolean(
    availableRelease &&
      hasDistinctChangelogMarkdown(availableRelease.highlights, availableRelease.changelogMarkdown)
  );

  return (
    <div
      data-testid="update-modal"
      className={`mh-presence-scrim ${isExiting ? 'is-exiting' : ''}`}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 96,
        background: 'rgba(3, 5, 8, 0.74)',
        backdropFilter: 'blur(12px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding:
          'calc(12px + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(12px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(12px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(12px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
        boxSizing: 'border-box',
      }}
      onClick={() => {
        if (!availableRelease?.forceUpdate) setOpen(false);
      }}
    >
      <MeloGlass
        dense
        interactive={false}
        className={`mh-presence-modal mh-update-modal-card ${isExiting ? 'is-exiting' : ''}`}
        style={{
          width: 'min(560px, 100%)',
          maxHeight: 'min(86dvh, 100%)',
          padding: 'clamp(14px, 3vw, 22px)',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          boxSizing: 'border-box',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Pinned Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 12,
                background: 'rgba(var(--mh-accent-rgb), 0.16)',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.42)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              {status === 'checking' || status === 'downloading' || status === 'verifying' || updateActionPending ? (
                <Loader2 size={18} color="var(--mh-accent)" className="mh-spin" />
              ) : (
                <Sparkles size={18} color="var(--mh-accent)" />
              )}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 17, fontWeight: 600, color: '#fffdf8', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {status === 'ready_to_install'
                  ? '更新包已就绪'
                  : status === 'up_to_date'
                    ? '当前已是最新版本'
                    : availableRelease
                      ? `发现新版本 ${availableRelease.displayVersion}`
                      : '在线检查更新'}
                {availableRelease?.forceUpdate && (
                  <span
                    style={{
                      fontSize: 10,
                      padding: '2px 7px',
                      borderRadius: 999,
                      background: 'rgba(255, 110, 110, 0.2)',
                      border: '1px solid rgba(255, 120, 120, 0.5)',
                      color: '#ffb4b4',
                    }}
                  >
                    安全必升
                  </span>
                )}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--mh-mist)', marginTop: 2, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <span>当前：{currentDisplayVersion}</span>
                <span>·</span>
                <span>{runtimeLabel}</span>
                <span>·</span>
                <span>正式版（公开发布最新）</span>
              </div>
            </div>
          </div>
          {!availableRelease?.forceUpdate && (
            <button
              data-testid="update-modal-close-btn"
              className="mh-btn mh-btn-ghost"
              style={{ padding: 5, flexShrink: 0 }}
              onClick={() => setOpen(false)}
            >
              <X size={17} />
            </button>
          )}
        </div>

        {/* Scrollable Middle Body (smooth touch pan-y on portrait & phone landscape) */}
        <div
          data-testid="update-modal-scroll-body"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
            touchAction: 'pan-y',
            paddingRight: 2,
          }}
        >

          {/* Version Comparison & Highlights */}
          {availableRelease && (
            <div
              style={{
                padding: '14px 16px',
                borderRadius: 14,
                background: 'rgba(255, 255, 255, 0.04)',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--mh-accent-soft)' }}>
                  {currentDisplayVersion} → {availableRelease.displayVersion}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--mh-mist)', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  {updaterState.updateMode === 'delta_patch' && (
                    <span
                      data-testid="update-delta-badge"
                      style={{
                        fontSize: 10.5,
                        padding: '1px 7px',
                        borderRadius: 999,
                        background: 'rgba(134, 239, 172, 0.16)',
                        border: '1px solid rgba(134, 239, 172, 0.42)',
                        color: '#aef5ca',
                        fontWeight: 600,
                      }}
                    >
                      差异更新
                      {updaterState.deltaSummary
                        ? ` · 仅更新 ${updaterState.deltaSummary.changedFiles} 个变动文件`
                        : ''}
                    </span>
                  )}
                  {selectedArtifact && <span>体积：{formatBytes(selectedArtifact.size)}</span>}
                  <span>发布：{availableRelease.pubDate.slice(0, 10)}</span>
                </div>
              </div>

              {availableRelease.highlights.length > 0 && (
                <ul
                  style={{
                    margin: 0,
                    paddingLeft: 18,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                    fontSize: 12.5,
                    color: 'rgba(248, 244, 236, 0.92)',
                    lineHeight: 1.5,
                  }}
                >
                  {availableRelease.highlights.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              )}

              {showChangelogMarkdown && availableRelease.changelogMarkdown && (
                <div
                  data-testid="update-changelog-markdown"
                  style={{
                    padding: '8px 10px',
                    borderRadius: 10,
                    background: 'rgba(0, 0, 0, 0.28)',
                    fontSize: 11.5,
                    color: 'var(--mh-mist)',
                    whiteSpace: 'pre-wrap',
                    lineHeight: 1.55,
                  }}
                >
                  {availableRelease.changelogMarkdown}
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: 11, color: 'rgba(230, 195, 122, 0.78)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <ShieldCheck size={13} /> Ed25519 数字签名 + SHA-256 全文件校验保护
                </span>
                {availableRelease.releaseNotesUrl && (
                  <button
                    className="mh-btn mh-btn-ghost"
                    style={{ fontSize: 11, padding: '2px 6px' }}
                    onClick={() => void window.meloharbor.openExternalUrl(availableRelease.releaseNotesUrl!)}
                  >
                    <ExternalLink size={11} /> 查看发布页
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Download / Verify Progress Bar */}
          {(status === 'downloading' || status === 'verifying') && progress && (
            <div
              data-testid="update-progress-box"
              style={{
                padding: '12px 14px',
                borderRadius: 12,
                background: 'rgba(var(--mh-accent-rgb), 0.08)',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.3)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#fffdf8' }}>
                <span>
                  {status === 'verifying'
                    ? '正在执行 SHA-256 完整性校验…'
                    : progress.receivedBytes === 0 && progress.activeMirrorHost
                      ? `正在连接镜像节点 ${progress.activeMirrorHost}…`
                      : `正在下载更新包（${progress.percent}%）`}
                </span>
                <span style={{ color: 'var(--mh-accent)' }}>
                  {formatBytes(progress.receivedBytes)} / {formatBytes(progress.totalBytes)}
                </span>
              </div>
              <div
                style={{
                  width: '100%',
                  height: 6,
                  borderRadius: 999,
                  background: 'rgba(255,255,255,0.12)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${Math.max(2, Math.min(100, progress.percent))}%`,
                    height: '100%',
                    borderRadius: 999,
                    background: 'linear-gradient(90deg, var(--mh-accent), #fff4d4)',
                    transition: 'width 160ms ease',
                  }}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--mh-mist)' }}>
                <span>
                  速度：{formatSpeed(progress.bytesPerSec)}
                  {progress.etaSeconds !== null && progress.etaSeconds > 0
                    ? ` · 预计剩余 ${progress.etaSeconds} 秒`
                    : ''}
                </span>
                {progress.activeMirrorHost && <span>镜像节点：{progress.activeMirrorHost}</span>}
              </div>
            </div>
          )}

          {/* Up to date notice */}
          {status === 'up_to_date' && !availableRelease && (
            <div
              style={{
                padding: '16px',
                borderRadius: 14,
                background: 'rgba(99, 214, 169, 0.08)',
                border: '1px solid rgba(99, 214, 169, 0.32)',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                fontSize: 13,
                color: '#dff8ee',
              }}
            >
              <CheckCircle2 size={18} color="#63d6a9" />
              <span>你正在使用当前通道的最新版本（{currentDisplayVersion}）。</span>
            </div>
          )}

          {/* Pending Incomplete Update Transaction Recovery Card */}
          {updaterState.pendingRecovery && (
            <div
              data-testid="update-pending-recovery-card"
              style={{
                padding: '14px 16px',
                borderRadius: 14,
                background: 'rgba(251, 191, 36, 0.1)',
                border: '1px solid rgba(251, 191, 36, 0.42)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                fontSize: 12,
                color: '#fef3c7',
                lineHeight: 1.55,
              }}
            >
              <div style={{ fontWeight: 600, fontSize: 13 }}>
                检测到未完成的更新事务（{updaterState.pendingRecovery.state}）
              </div>
              <div>
                上次更新（{updaterState.pendingRecovery.oldVersion || '旧版本'} →{' '}
                {updaterState.pendingRecovery.targetVersion || '目标版本'}）未完成确认，已完整保留{' '}
                {updaterState.pendingRecovery.journalEntryCount} 项文件恢复日志与备份，个人资料和媒体文件不受影响。
                {updaterState.pendingRecovery.failureReason
                  ? ` 原因：${updaterState.pendingRecovery.failureReason}`
                  : ''}
              </div>
              {updaterState.pendingRecovery.processStillRunning && (
                <div style={{ color: '#fca5a5' }}>
                  当前目标目录仍有其他 Aurune 进程在运行，已禁止强制覆盖；请先退出相关进程再执行恢复。
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
                <button
                  data-testid="update-recover-pending-btn"
                  className="mh-btn mh-btn-gold"
                  style={{ fontSize: 12, padding: '6px 14px' }}
                  disabled={updaterState.pendingRecovery.processStillRunning}
                  onClick={async () => {
                    const res = await window.meloharbor?.updaterRecoverPending?.(
                      updaterState.pendingRecovery?.txId
                    );
                    if (res?.state) {
                      usePlayerStore.setState({ updaterState: res.state });
                    }
                    if (res?.message) {
                      usePlayerStore.getState().pushToast(res.message, res.ok ? 'success' : 'warn');
                    }
                  }}
                >
                  恢复上一版本并校验
                </button>
                <button
                  data-testid="update-dismiss-pending-btn"
                  className="mh-btn mh-btn-ghost"
                  style={{ fontSize: 12 }}
                  onClick={async () => {
                    const next = await window.meloharbor?.updaterDismissPendingRecovery?.(
                      updaterState.pendingRecovery?.txId
                    );
                    if (next) usePlayerStore.setState({ updaterState: next });
                  }}
                >
                  忽略提示（保留备份）
                </button>
              </div>
            </div>
          )}

          {/* Error alert */}
          {status === 'error' && error && (
            <div
              data-testid="update-error-box"
              style={{
                padding: '12px 14px',
                borderRadius: 12,
                background: 'rgba(255, 95, 95, 0.1)',
                border: '1px solid rgba(255, 110, 110, 0.35)',
                fontSize: 12,
                color: '#ffc2c2',
                lineHeight: 1.5,
              }}
            >
              {error}
            </div>
          )}
        </div>

        {/* Pinned Footer Action Buttons (always reachable without scrolling) */}
        <div
          data-testid="update-modal-footer"
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
            flexShrink: 0,
            paddingTop: 10,
            borderTop: '1px solid rgba(255, 255, 255, 0.08)',
          }}
        >
            {status === 'downloading' && (
              <button
                data-testid="update-modal-cancel-btn"
                className="mh-btn"
                style={{ fontSize: 12 }}
                onClick={() => void cancelUpdateDownload()}
              >
                取消下载（保留断点）
              </button>
            )}

            {status === 'available' && availableRelease && (
              <>
                {!availableRelease.forceUpdate && (
                  <>
                    <button
                      data-testid="update-modal-skip-btn"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 12 }}
                      onClick={() => {
                        void skipAvailableUpdate();
                        setOpen(false);
                      }}
                    >
                      跳过此版本
                    </button>
                    <button
                      className="mh-btn"
                      style={{ fontSize: 12 }}
                      onClick={() => setOpen(false)}
                    >
                      稍后提醒
                    </button>
                  </>
                )}
                <button
                  data-testid="update-modal-download-btn"
                  className="mh-btn mh-btn-gold"
                  style={{ fontSize: 12.5, padding: '8px 18px' }}
                  disabled={updateActionPending === 'downloading'}
                  aria-busy={updateActionPending === 'downloading'}
                  onClick={() => void downloadUpdate()}
                >
                  {updateActionPending === 'downloading' ? (
                    <Loader2 size={14} className="mh-spin" />
                  ) : (
                    <Download size={14} />
                  )}{' '}
                  {updateActionPending === 'downloading'
                    ? '正在连接下载…'
                    : isAndroidStore
                      ? '前往应用商店更新'
                      : updaterState.updateMode === 'delta_patch'
                        ? '一键增量更新'
                        : '一键下载并更新'}
                </button>
              </>
            )}

            {status === 'ready_to_install' && (
              <>
                {!availableRelease?.forceUpdate && (
                  <button className="mh-btn" style={{ fontSize: 12 }} onClick={() => setOpen(false)}>
                    稍后重启
                  </button>
                )}
                <button
                  data-testid="update-modal-install-btn"
                  className="mh-btn mh-btn-gold"
                  style={{ fontSize: 12.5, padding: '8px 18px' }}
                  disabled={updateActionPending === 'installing'}
                  aria-busy={updateActionPending === 'installing'}
                  onClick={() => void installUpdateAndRestart()}
                >
                  {updateActionPending === 'installing' ? (
                    <Loader2 size={14} className="mh-spin" />
                  ) : (
                    <RotateCw size={14} />
                  )}{' '}
                  {updateActionPending === 'installing'
                    ? '正在执行更新…'
                    : isAndroid
                      ? updaterState.updateMode === 'delta_patch'
                        ? '立即热重载完成更新'
                        : '立即安装新版本 APK'
                      : updaterState.flavor === 'mac_readonly' ||
                          selectedArtifact?.fileName.toLowerCase().endsWith('.dmg')
                        ? '在 Finder 中打开新版 DMG 安装'
                        : '立即重启完成更新'}
                </button>
              </>
            )}

            {status === 'error' && availableRelease && !isAndroidStore && (
              <button
                data-testid="update-modal-retry-download-btn"
                className="mh-btn mh-btn-gold"
                style={{ fontSize: 12.5, padding: '7px 16px' }}
                disabled={updateActionPending === 'downloading'}
                aria-busy={updateActionPending === 'downloading'}
                onClick={() => void downloadUpdate()}
              >
                {updateActionPending === 'downloading' ? (
                  <>
                    <Loader2 size={13} className="mh-spin" /> 正在重试下载…
                  </>
                ) : (
                  <>
                    <Download size={13} /> 重试下载
                  </>
                )}
              </button>
            )}

            {(status === 'idle' || status === 'checking' || status === 'up_to_date' || status === 'error') && (
              <button
                data-testid="update-modal-recheck-btn"
                data-loading={status === 'checking' || updateActionPending === 'checking' ? 'true' : 'false'}
                aria-busy={status === 'checking' || updateActionPending === 'checking'}
                className={status === 'error' && availableRelease && !isAndroidStore ? 'mh-btn' : 'mh-btn mh-btn-gold'}
                style={{ fontSize: 12.5, padding: '7px 16px' }}
                disabled={isBusy || updateActionPending === 'checking'}
                onClick={() => void checkForUpdates({ manual: true })}
              >
                {status === 'checking' || updateActionPending === 'checking' ? (
                  <>
                    <Loader2 size={13} className="mh-spin" data-testid="update-modal-spinner" /> 正在检查更新…
                  </>
                ) : (
                  <>
                    <RefreshCw size={13} />{' '}
                    {status === 'error' && !availableRelease ? '重试检查更新' : '重新检查更新'}
                  </>
                )}
              </button>
            )}
          </div>
      </MeloGlass>
    </div>
  );
};
