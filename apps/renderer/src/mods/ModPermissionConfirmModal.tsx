// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect } from 'react';
import { AlertTriangle, Globe, Puzzle, ShieldCheck, X } from 'lucide-react';
import {
  AURUNE_MOD_CATEGORY_LABELS,
  AURUNE_MOD_PERMISSION_META,
  type MeloModItem,
  type ModInspectResult,
} from '@meloharbor/shared';

export const ModPermissionConfirmModal: React.FC<{
  inspected: ModInspectResult;
  existingMod?: MeloModItem | null;
  installing?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ inspected, existingMod = null, installing = false, onConfirm, onCancel }) => {
  const manifest = inspected.manifest;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !installing) {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [installing, onCancel]);

  if (!manifest) return null;

  const permissions = inspected.permissions ?? manifest.permissions ?? [];
  const domains = inspected.networkDomains ?? manifest.networkDomains ?? [];
  const loopbackPorts = manifest.localBridgePorts ?? [];
  const companionBridge = manifest.companionBridge;
  const categories = inspected.categories ?? manifest.categories ?? [];

  const prevPermissions = new Set(
    existingMod ? existingMod.grantedPermissions ?? existingMod.manifest.permissions ?? [] : []
  );
  const newlyAddedPerms = existingMod ? permissions.filter((p) => !prevPermissions.has(p)) : [];
  const newlyAddedCompanion = Boolean(
    existingMod && companionBridge && !existingMod.manifest.companionBridge
  );
  const hasPermissionInflation = newlyAddedPerms.length > 0 || newlyAddedCompanion;
  const supportsAutoBridge =
    typeof window !== 'undefined' && typeof window.meloharbor?.meloModGetBridgeStatuses === 'function';

  const hasHighRisk =
    hasPermissionInflation ||
    permissions.includes('net:https') ||
    permissions.includes('net:loopback') ||
    Boolean(companionBridge) ||
    Boolean(inspected.hasScript);

  return (
    <div
      data-testid="mod-permission-confirm-modal"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !installing) onCancel();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9990,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
        background: 'rgba(6, 6, 8, 0.72)',
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
      }}
    >
      <div
        className="mh-liquid-popover"
        style={{
          width: '100%',
          maxWidth: 480,
          borderRadius: 22,
          padding: '20px 22px 18px',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          color: '#fffdf8',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(var(--mh-accent-rgb), 0.18)',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                color: 'var(--mh-accent)',
                flexShrink: 0,
              }}
            >
              <Puzzle size={19} />
            </div>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>
                {existingMod ? '覆盖升级权限审核' : '导入权限审核'} · {manifest.name}
              </div>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)', marginTop: 2 }}>
                {existingMod ? `v${existingMod.manifest.version} → v${manifest.version}` : `v${manifest.version}`} · 作者{' '}
                {manifest.author} · {inspected.hasScript ? 'Web Worker 沙箱脚本 Mod' : '纯声明式配置 Mod'}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="mh-btn mh-btn-ghost"
            style={{ padding: 4 }}
            onClick={onCancel}
            disabled={installing}
            aria-label="关闭"
          >
            <X size={14} />
          </button>
        </div>

        {existingMod && (
          <div
            data-testid="mod-upgrade-banner"
            style={{
              padding: '7px 10px',
              borderRadius: 12,
              fontSize: 11,
              lineHeight: 1.45,
              background: hasPermissionInflation
                ? 'rgba(249, 115, 22, 0.16)'
                : 'rgba(var(--mh-accent-rgb), 0.12)',
              border: hasPermissionInflation
                ? '1px solid rgba(251, 146, 60, 0.45)'
                : '1px solid rgba(var(--mh-accent-rgb), 0.28)',
              color: hasPermissionInflation ? '#fdba74' : 'var(--mh-accent-soft)',
            }}
          >
            {hasPermissionInflation
              ? `注意：新版 Mod 新增申请了 ${newlyAddedPerms.length + (newlyAddedCompanion ? 1 : 0)} 项权限/能力（已用橙色徽标标出），请仔细核验后再确认升级。覆盖安装将保留您现有的用户配置与加密密钥。`
              : '检测到同 ID 已安装 Mod：本次升级未新增敏感权限，覆盖安装将自动保留您的自定义配置与启用状态，并热重载生效。'}
          </div>
        )}

        {manifest.description && (
          <div style={{ fontSize: 12, color: 'rgba(255, 252, 244, 0.84)', lineHeight: 1.5 }}>
            {manifest.description}
          </div>
        )}

        {categories.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {categories.map((cat) => (
              <span
                key={cat}
                style={{
                  fontSize: 10.5,
                  padding: '2px 9px',
                  borderRadius: 999,
                  background: 'rgba(var(--mh-accent-rgb), 0.16)',
                  color: 'var(--mh-accent-soft)',
                }}
              >
                {AURUNE_MOD_CATEGORY_LABELS[cat] || cat}
              </span>
            ))}
          </div>
        )}

        <div
          style={{
            padding: '10px 12px',
            borderRadius: 14,
            background: 'rgba(255, 255, 255, 0.04)',
            border: '1px solid rgba(255, 255, 255, 0.09)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            maxHeight: '36vh',
            overflowY: 'auto',
          }}
        >
          <div style={{ fontSize: 11.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
            {hasHighRisk ? (
              <AlertTriangle size={13} color="#f5be95" />
            ) : (
              <ShieldCheck size={13} color="#8ef0b8" />
            )}
            <span>申请的沙箱权限（{permissions.length} 项）</span>
          </div>

          {permissions.length === 0 ? (
            <div style={{ fontSize: 11.5, color: '#8ef0b8' }}>
              零敏感权限：仅包含声明式界面主题或声学参数配置。
            </div>
          ) : (
            permissions.map((perm) => {
              const meta = AURUNE_MOD_PERMISSION_META[perm];
              const isNewPerm = newlyAddedPerms.includes(perm);
              return (
                <div
                  key={perm}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    paddingBottom: 6,
                    borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span style={{ fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                      {meta?.label || perm}
                      {isNewPerm && (
                        <span
                          data-testid={`mod-new-perm-badge-${perm}`}
                          style={{
                            fontSize: 9.5,
                            fontWeight: 700,
                            padding: '1px 6px',
                            borderRadius: 999,
                            background: 'rgba(249, 115, 22, 0.28)',
                            border: '1px solid rgba(251, 146, 60, 0.65)',
                            color: '#fed7aa',
                          }}
                        >
                          新增权限
                        </span>
                      )}
                    </span>
                    <span
                      style={{
                        fontSize: 9.5,
                        padding: '1px 6px',
                        borderRadius: 999,
                        background:
                          meta?.risk === 'high'
                            ? 'rgba(241, 165, 118, 0.22)'
                            : meta?.risk === 'medium'
                              ? 'rgba(var(--mh-accent-rgb), 0.2)'
                              : 'rgba(142, 240, 184, 0.14)',
                        color:
                          meta?.risk === 'high'
                            ? '#f5be95'
                            : meta?.risk === 'medium'
                              ? 'var(--mh-accent-soft)'
                              : '#8ef0b8',
                      }}
                    >
                      {perm}
                    </span>
                  </div>
                  {meta?.description && (
                    <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>{meta.description}</div>
                  )}
                </div>
              );
            })
          )}

          {domains.length > 0 && (
            <div style={{ marginTop: 2 }}>
              <div style={{ fontSize: 11, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5, color: '#f5be95' }}>
                <Globe size={12} /> 仅限访问以下 HTTPS 白名单域名（零 Cookie 隔离）：
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 5 }}>
                {domains.map((d) => (
                  <code
                    key={d}
                    style={{
                      fontSize: 10.5,
                      padding: '2px 7px',
                      borderRadius: 8,
                      background: 'rgba(241, 165, 118, 0.14)',
                      color: '#f5be95',
                    }}
                  >
                    https://{d}
                  </code>
                ))}
              </div>
            </div>
          )}

          {loopbackPorts.length > 0 && (
            <div style={{ marginTop: 2 }}>
              <div style={{ fontSize: 11, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5, color: '#f5be95' }}>
                <Globe size={12} /> 仅限访问以下本机回环桥接端口（严禁局域网地址）：
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 5 }}>
                {loopbackPorts.map((port) => (
                  <code
                    key={port}
                    style={{
                      fontSize: 10.5,
                      padding: '2px 7px',
                      borderRadius: 8,
                      background: 'rgba(241, 165, 118, 0.14)',
                      color: '#f5be95',
                    }}
                  >
                    http://127.0.0.1:{port}
                  </code>
                ))}
              </div>
            </div>
          )}

          {companionBridge && (
            <div
              style={{
                marginTop: 4,
                padding: '8px 10px',
                borderRadius: 10,
                background: 'rgba(241, 165, 118, 0.12)',
                border: '1px solid rgba(241, 165, 118, 0.34)',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 700, color: '#f5be95', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <AlertTriangle size={12} />
                <span>{supportsAutoBridge ? '自动托管本机 Python 后台伴生服务' : '需手动启动本机伴生桥接服务（Web / 移动端）'}</span>
                {newlyAddedCompanion && (
                  <span
                    data-testid="mod-new-companion-badge"
                    style={{
                      fontSize: 9.5,
                      fontWeight: 700,
                      padding: '1px 6px',
                      borderRadius: 999,
                      background: 'rgba(249, 115, 22, 0.3)',
                      border: '1px solid rgba(251, 146, 60, 0.7)',
                      color: '#fed7aa',
                    }}
                  >
                    新增权限
                  </span>
                )}
              </div>
              <div style={{ fontSize: 10.5, color: 'rgba(255, 250, 240, 0.88)', lineHeight: 1.5 }}>
                {supportsAutoBridge ? (
                  <>
                    启用该 Mod 后，Aurune 桌面端将自动调用本机 Python 3 在后台静默运行内嵌脚本{' '}
                    <code>{companionBridge.script}</code>（优先监听 <code>127.0.0.1:{companionBridge.port}</code>）。
                    {companionBridge.pipPackages &&
                      companionBridge.pipPackages.length > 0 &&
                      companionBridge.autoInstallDeps !== false && (
                        <>
                          {' '}若缺少依赖，将在插件专属隔离目录中安装{' '}
                          <code>{companionBridge.pipPackages.join(', ')}</code>（零污染您的系统 Python 环境）。
                        </>
                      )}
                    禁用、移除 Mod、开启安全模式或退出软件时将自动关闭该后台进程。
                  </>
                ) : (
                  <>
                    当前运行于 Web / 移动端环境，浏览器安全沙箱无法自动拉起本机 Python 进程。请在本机手动运行{' '}
                    <code>{companionBridge.script}</code> 并监听 <code>127.0.0.1:{companionBridge.port}</code> 后即可连接使用。
                  </>
                )}
              </div>
            </div>
          )}

          <div style={{ fontSize: 10.5, color: 'var(--mh-mist)', lineHeight: 1.45, marginTop: 2 }}>
            安全保障：Aurune 沙箱严格禁止 Mod 访问本地文件系统、DOM 或您的任何音乐平台账号 Cookie/凭据，随时可在「安全模式」一键熔断。按 Esc 可取消。
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button
            type="button"
            data-testid="mod-permission-cancel-btn"
            className="mh-btn mh-btn-ghost"
            style={{ fontSize: 12, padding: '7px 14px', borderRadius: 999 }}
            onClick={onCancel}
            disabled={installing}
          >
            取消
          </button>
          <button
            type="button"
            data-testid="mod-permission-confirm-btn"
            className="mh-btn mh-btn-gold"
            style={{ fontSize: 12, padding: '7px 18px', borderRadius: 999, fontWeight: 600 }}
            onClick={onConfirm}
            disabled={installing}
          >
            {installing ? '正在安全安装…' : existingMod ? '确认升级并重载' : '信任并安装'}
          </button>
        </div>
      </div>
    </div>
  );
};
