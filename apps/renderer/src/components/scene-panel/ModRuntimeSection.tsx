// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef, useState } from 'react';
import { Download, FolderOpen, Trash2, Undo2, X } from 'lucide-react';
import type { ModCompanionBridgeStatus, ModRuntimeInstallProgress } from '@meloharbor/shared';
import { usePlayerStore } from '../../stores/usePlayerStore';

const PHASE_LABELS: Record<ModRuntimeInstallProgress['phase'], string> = {
  fetching_catalog: '正在获取签名目录',
  downloading: '正在下载',
  verifying: '正在校验 SHA-256',
  extracting: '正在解压',
  self_checking: '正在自检',
  done: '已完成',
  error: '安装失败',
  cancelled: '已取消',
};

const BUTTON_STYLE: React.CSSProperties = {
  fontSize: 10.5,
  padding: '4px 9px',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
};

const toMb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);

/**
 * Offers a portable Python when a Mod's companion service has no interpreter to run on, and shows
 * which private interpreter is in use afterwards. Renders nothing when the computer's own Python fits.
 */
export const ModRuntimeSection: React.FC<{ modId: string; status: ModCompanionBridgeStatus }> = ({
  modId,
  status,
}) => {
  const pushToast = usePlayerStore((s) => s.pushToast);
  const [progress, setProgress] = useState<ModRuntimeInstallProgress | null>(null);
  const [busy, setBusy] = useState(false);
  // The service status already pops up a failed installation; saying it here again would show it twice.
  const failureShown = useRef(false);
  const api = window.meloharbor;

  useEffect(() => {
    return window.meloharbor?.onMeloModRuntimeInstallProgress?.((next) => {
      const finished = next.phase === 'done' || next.phase === 'error' || next.phase === 'cancelled';
      if (next.phase === 'error') failureShown.current = true;
      setProgress(finished ? null : next);
    });
  }, []);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'warn');
    } finally {
      setBusy(false);
    }
  };

  if (status.state === 'installing_runtime') {
    const percent = progress?.percent ?? 0;
    const label = progress ? PHASE_LABELS[progress.phase] : '正在安装独立 Python';
    return (
      <div
        data-testid={`mod-runtime-progress-${modId}`}
        style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 10.5 }}>
          <span style={{ color: '#fffdf8' }}>{label}</span>
          {progress?.phase === 'downloading' && (
            <span style={{ color: 'var(--mh-mist)', fontVariantNumeric: 'tabular-nums' }}>
              {toMb(progress.downloadedBytes)} / {toMb(progress.totalBytes)} MB
              {progress.activeSourceLabel ? ` · ${progress.activeSourceLabel}` : ''}
            </span>
          )}
          <button
            type="button"
            data-testid={`mod-runtime-cancel-${modId}`}
            className="mh-btn mh-btn-ghost"
            style={{ ...BUTTON_STYLE, marginLeft: 'auto', padding: '3px 7px' }}
            onClick={() => void api?.meloModCancelRuntimeInstall?.('python')}
          >
            <X size={11} /> 取消
          </button>
        </div>
        <div
          role="progressbar"
          aria-label="独立 Python 安装进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          style={{ height: 4, borderRadius: 99, background: 'rgba(255,255,255,0.1)', overflow: 'hidden' }}
        >
          <div
            style={{
              width: '100%',
              height: '100%',
              borderRadius: 99,
              background: 'var(--mh-accent)',
              transform: `scaleX(${percent / 100})`,
              transformOrigin: 'left',
              transition: 'transform 220ms ease-out',
            }}
          />
        </div>
      </div>
    );
  }

  const offer = status.recommendedRuntime;
  if (status.actionHint === 'install_runtime' && offer?.canOneClickInstall && api?.meloModInstallRuntime) {
    return (
      <div
        data-testid={`mod-runtime-offer-${modId}`}
        style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          <button
            type="button"
            data-testid={`mod-runtime-install-${modId}`}
            className="mh-btn mh-btn-gold"
            style={BUTTON_STYLE}
            disabled={busy}
            onClick={() =>
              void run(async () => {
                failureShown.current = false;
                const res = await api.meloModInstallRuntime!({ runtime: 'python', modId });
                if (res.ok) pushToast(`独立 Python ${res.runtime?.version ?? ''} 已安装，正在启动后台服务`, 'success');
                else if (!res.cancelled && !failureShown.current) pushToast(`安装失败：${res.error ?? '未知错误'}`, 'warn');
              })
            }
          >
            <Download size={11} /> 一键安装独立 Python {offer.version.split('.').slice(0, 2).join('.')}（约{' '}
            {Math.round(offer.sizeBytes / 1024 / 1024)} MB）
          </button>
          {api.meloModSelectCustomRuntimePath && (
            <button
              type="button"
              data-testid={`mod-runtime-custom-${modId}`}
              className="mh-btn mh-btn-ghost"
              style={BUTTON_STYLE}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const res = await api.meloModSelectCustomRuntimePath!({ runtime: 'python', modId });
                  if (res.ok) pushToast(`已使用所选 Python ${res.version ?? ''}，正在启动后台服务`, 'success');
                  else if (!res.cancelled) pushToast(res.error ?? '无法使用所选文件', 'warn');
                })
              }
            >
              <FolderOpen size={11} /> 手动指定本机路径
            </button>
          )}
        </div>
        <div style={{ fontSize: 10, color: 'var(--mh-mist)', lineHeight: 1.5 }}>
          只装在 Aurune 自己的目录里，不改系统设置，也不需要管理员权限。
        </div>
      </div>
    );
  }

  const source = status.resolvedRuntimeSource;
  if (source !== 'managed' && source !== 'custom') return null;
  const managed = source === 'managed';
  return (
    <div
      data-testid={`mod-runtime-source-${modId}`}
      style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10, color: 'var(--mh-mist)' }}
    >
      <span>
        {managed ? '使用 Aurune 独立 Python' : '使用手动指定的 Python'} {status.resolvedRuntimeVersion}
      </span>
      <button
        type="button"
        data-testid={`mod-runtime-reset-${modId}`}
        className="mh-btn mh-btn-ghost"
        style={{ ...BUTTON_STYLE, fontSize: 10, padding: '2px 7px' }}
        disabled={busy}
        title={
          managed
            ? '停止使用它的后台服务并删除独立 Python，之后可以重新安装'
            : '不再使用这个路径，重新查找可用的 Python（不会删除任何文件）'
        }
        onClick={() =>
          void run(async () => {
            const res = managed
              ? await api?.meloModRemoveManagedRuntime?.({ runtime: 'python' })
              : await api?.meloModSelectCustomRuntimePath?.({ runtime: 'python', modId, clear: true });
            if (res && !res.ok) pushToast(res.error ?? '操作失败', 'warn');
            else pushToast(managed ? '已删除独立 Python' : '已清除手动指定的路径', 'info');
          })
        }
      >
        {managed ? <Trash2 size={10} /> : <Undo2 size={10} />}
        {managed ? '删除' : '清除'}
      </button>
    </div>
  );
};
