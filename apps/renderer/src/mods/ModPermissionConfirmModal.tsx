// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useState } from 'react';
import { AlertTriangle, Globe, Puzzle, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import {
  AURUNE_MOD_CATEGORY_LABELS,
  AURUNE_MOD_PERMISSION_META,
  computeModCapabilityDiff,
  resolveModTrustTier,
  type MeloModItem,
  type ModImportOptions,
  type ModInspectResult,
} from '@meloharbor/shared';

const TRUST_TIER_BADGE: Record<
  'declarative' | 'worker_sandbox' | 'native_companion',
  { label: string; bg: string; border: string; color: string }
> = {
  declarative: {
    label: '声明式扩展 · 低风险',
    bg: 'rgba(142, 240, 184, 0.14)',
    border: '1px solid rgba(142, 240, 184, 0.38)',
    color: '#8ef0b8',
  },
  worker_sandbox: {
    label: 'Worker 隔离沙箱',
    bg: 'rgba(var(--mh-accent-rgb), 0.18)',
    border: '1px solid rgba(var(--mh-accent-rgb), 0.42)',
    color: 'var(--mh-accent-soft)',
  },
  native_companion: {
    label: '本机原生进程 · 高权限',
    bg: 'rgba(239, 68, 68, 0.2)',
    border: '1px solid rgba(248, 113, 113, 0.58)',
    color: '#fca5a5',
  },
};

export const ModPermissionConfirmModal: React.FC<{
  inspected: ModInspectResult;
  existingMod?: MeloModItem | null;
  installing?: boolean;
  isExiting?: boolean;
  onConfirm: (options: ModImportOptions) => void;
  onCancel: () => void;
}> = ({ inspected, existingMod = null, installing = false, isExiting = false, onConfirm, onCancel }) => {
  const manifest = inspected.manifest;
  const [nativeConsentChecked, setNativeConsentChecked] = useState(false);

  useEffect(() => {
    setNativeConsentChecked(false);
  }, [inspected.approvalTicket, inspected.filePath, manifest?.id, manifest?.version]);

  useEffect(() => {
    if (isExiting) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !installing) {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [installing, isExiting, onCancel]);

  if (!manifest) return null;

  const permissions = inspected.permissions ?? manifest.permissions ?? [];
  const domains = inspected.networkDomains ?? manifest.networkDomains ?? [];
  const loopbackPorts = manifest.localBridgePorts ?? [];
  const companionBridge = manifest.companionBridge;
  const categories = inspected.categories ?? manifest.categories ?? [];
  const trustTier = inspected.trustTier ?? resolveModTrustTier(manifest, Boolean(inspected.hasScript));
  const tierStyle = TRUST_TIER_BADGE[trustTier];

  const capabilityDiff = computeModCapabilityDiff(
    existingMod,
    manifest,
    inspected.companionContentSha256
  );

  const supportsAutoBridge =
    typeof window !== 'undefined' && typeof window.meloharbor?.meloModGetBridgeStatuses === 'function';

  const isNativeCompanion = Boolean(companionBridge);
  const requiresNativeConsent = isNativeCompanion;
  const canConfirm = !installing && (!requiresNativeConsent || nativeConsentChecked);

  const hasHighRisk =
    capabilityDiff.hasCapabilityExpansion ||
    permissions.includes('net:https') ||
    permissions.includes('net:loopback') ||
    isNativeCompanion ||
    Boolean(inspected.hasScript);

  const expansionSummaryParts: string[] = [];
  if (capabilityDiff.addedPermissions.length > 0) {
    expansionSummaryParts.push(`新增 ${capabilityDiff.addedPermissions.length} 项权限`);
  }
  if (capabilityDiff.addedDomains.length > 0) {
    expansionSummaryParts.push(`新增 ${capabilityDiff.addedDomains.length} 个外网域名`);
  }
  if (capabilityDiff.addedLoopbackPorts.length > 0) {
    expansionSummaryParts.push(`新增 ${capabilityDiff.addedLoopbackPorts.length} 个本机端口`);
  }
  if (capabilityDiff.addedCompanionBridge) {
    expansionSummaryParts.push('新增本机 Python 伴生进程');
  } else if (capabilityDiff.companionScriptChanged || capabilityDiff.companionContentChanged) {
    expansionSummaryParts.push('本机 Python 伴生脚本或代码哈希已变更');
  }
  if (capabilityDiff.addedPipPackages.length > 0) {
    expansionSummaryParts.push(`新增 Python 依赖（${capabilityDiff.addedPipPackages.join(', ')}）`);
  }
  if (capabilityDiff.addedSecretKeys.length > 0) {
    expansionSummaryParts.push(`新增 ${capabilityDiff.addedSecretKeys.length} 项密钥配置`);
  }

  return (
    <div
      data-testid="mod-permission-confirm-modal"
      className={`mh-presence-scrim${isExiting ? ' is-exiting' : ''}`}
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
        padding:
          'calc(12px + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(12px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(12px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(12px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
        boxSizing: 'border-box',
        background: 'rgba(6, 6, 8, 0.72)',
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
      }}
    >
      <div
        className={`mh-liquid-popover mh-presence-modal${isExiting ? ' is-exiting' : ''}`}
        style={{
          width: '100%',
          maxWidth: 520,
          maxHeight: 'min(90dvh, 100%)',
          borderRadius: 22,
          padding: '18px 20px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          color: '#fffdf8',
          boxSizing: 'border-box',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: isNativeCompanion
                  ? 'rgba(239, 68, 68, 0.2)'
                  : 'rgba(var(--mh-accent-rgb), 0.18)',
                border: isNativeCompanion
                  ? '1px solid rgba(248, 113, 113, 0.45)'
                  : '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                color: isNativeCompanion ? '#fca5a5' : 'var(--mh-accent)',
                flexShrink: 0,
              }}
            >
              {isNativeCompanion ? <ShieldAlert size={19} /> : <Puzzle size={19} />}
            </div>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                <span>
                  {existingMod ? '覆盖升级权限审核' : '导入权限审核'} · {manifest.name}
                </span>
                <span
                  data-testid="mod-trust-tier-badge"
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: tierStyle.bg,
                    border: tierStyle.border,
                    color: tierStyle.color,
                  }}
                >
                  {tierStyle.label}
                </span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)', marginTop: 2 }}>
                {existingMod ? `v${existingMod.manifest.version} → v${manifest.version}` : `v${manifest.version}`} · 作者{' '}
                {manifest.author}
                {inspected.packageSha256 ? ` · SHA-256 ${inspected.packageSha256.slice(0, 12)}` : ''}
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
              padding: '8px 10px',
              borderRadius: 12,
              fontSize: 11,
              lineHeight: 1.5,
              background: capabilityDiff.hasCapabilityExpansion
                ? 'rgba(249, 115, 22, 0.16)'
                : 'rgba(var(--mh-accent-rgb), 0.12)',
              border: capabilityDiff.hasCapabilityExpansion
                ? '1px solid rgba(251, 146, 60, 0.45)'
                : '1px solid rgba(var(--mh-accent-rgb), 0.28)',
              color: capabilityDiff.hasCapabilityExpansion ? '#fdba74' : 'var(--mh-accent-soft)',
            }}
          >
            {capabilityDiff.hasCapabilityExpansion
              ? `注意：新版 Mod 能力已发生变化（${expansionSummaryParts.join('、')}），请仔细核验后再确认升级。覆盖安装将保留您现有的用户配置与加密密钥。`
              : '检测到同 ID 已安装 Mod：本次升级未新增敏感权限、外网域名、本机端口、Python 伴生代码或依赖变更，覆盖安装将自动保留您的自定义配置与启用状态。'}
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
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
            touchAction: 'pan-y',
          }}
        >
          <div style={{ fontSize: 11.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
            {hasHighRisk ? (
              <AlertTriangle size={13} color={isNativeCompanion ? '#fca5a5' : '#f5be95'} />
            ) : (
              <ShieldCheck size={13} color="#8ef0b8" />
            )}
            <span>申请的能力与权限（{permissions.length} 项）</span>
          </div>

          {permissions.length === 0 ? (
            <div style={{ fontSize: 11.5, color: '#8ef0b8' }}>
              零敏感权限：仅包含声明式界面主题或声学参数配置。
            </div>
          ) : (
            permissions.map((perm) => {
              const meta = AURUNE_MOD_PERMISSION_META[perm];
              const isNewPerm = capabilityDiff.addedPermissions.includes(perm);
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
                <Globe size={12} /> Worker 仅限访问以下 HTTPS 白名单域名（零 Cookie 隔离）：
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 5 }}>
                {domains.map((d) => {
                  const isNew = capabilityDiff.addedDomains.includes(d.toLowerCase());
                  return (
                    <code
                      key={d}
                      style={{
                        fontSize: 10.5,
                        padding: '2px 7px',
                        borderRadius: 8,
                        background: isNew ? 'rgba(249, 115, 22, 0.28)' : 'rgba(241, 165, 118, 0.14)',
                        border: isNew ? '1px solid rgba(251, 146, 60, 0.65)' : 'none',
                        color: isNew ? '#fed7aa' : '#f5be95',
                      }}
                    >
                      https://{d}{isNew ? ' (新增)' : ''}
                    </code>
                  );
                })}
              </div>
            </div>
          )}

          {loopbackPorts.length > 0 && (
            <div style={{ marginTop: 2 }}>
              <div style={{ fontSize: 11, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5, color: '#f5be95' }}>
                <Globe size={12} /> 仅限访问以下本机回环桥接端口（严禁局域网地址）：
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 5 }}>
                {loopbackPorts.map((port) => {
                  const isNew = capabilityDiff.addedLoopbackPorts.includes(port);
                  return (
                    <code
                      key={port}
                      style={{
                        fontSize: 10.5,
                        padding: '2px 7px',
                        borderRadius: 8,
                        background: isNew ? 'rgba(249, 115, 22, 0.28)' : 'rgba(241, 165, 118, 0.14)',
                        border: isNew ? '1px solid rgba(251, 146, 60, 0.65)' : 'none',
                        color: isNew ? '#fed7aa' : '#f5be95',
                      }}
                    >
                      http://127.0.0.1:{port}{isNew ? ' (新增)' : ''}
                    </code>
                  );
                })}
              </div>
            </div>
          )}

          {companionBridge && (
            <div
              data-testid="mod-native-companion-warning"
              style={{
                marginTop: 4,
                padding: '9px 11px',
                borderRadius: 11,
                background: 'rgba(239, 68, 68, 0.13)',
                border: '1px solid rgba(248, 113, 113, 0.45)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ fontSize: 11.5, fontWeight: 700, color: '#fca5a5', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <ShieldAlert size={13} />
                <span>
                  {supportsAutoBridge
                    ? '高风险：本机原生 Python 伴生进程（超出 Web Worker 沙箱边界）'
                    : '本机原生 Python 伴生服务（Web / 移动端需手动运行）'}
                </span>
                {(capabilityDiff.addedCompanionBridge ||
                  capabilityDiff.companionScriptChanged ||
                  capabilityDiff.companionContentChanged ||
                  capabilityDiff.addedPipPackages.length > 0) && (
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
                    {capabilityDiff.addedCompanionBridge ? '新增原生能力' : '原生代码/依赖已变更'}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 10.5, color: 'rgba(255, 245, 245, 0.92)', lineHeight: 1.55 }}>
                {supportsAutoBridge ? (
                  <>
                    授权并启用后，Aurune 桌面端将以<strong>当前操作系统用户权限</strong>调用本机 Python 3
                    运行 <code>{companionBridge.script}</code>（优先端口 <code>127.0.0.1:{companionBridge.port}</code>）。
                    {companionBridge.pipPackages &&
                      companionBridge.pipPackages.length > 0 &&
                      companionBridge.autoInstallDeps !== false && (
                        <>
                          {' '}若缺失依赖，将在插件隔离目录执行 <code>pip install</code> 安装{' '}
                          <code>{companionBridge.pipPackages.join(', ')}</code>（会执行第三方包代码）。
                        </>
                      )}{' '}
                    若本机没有合适的 Python，启用后可在插件中心一键安装经官方签名校验的独立版本，不改动系统。
                    <br />
                    <strong>安全边界说明：</strong>该 Python 进程<strong>不受 Web Worker 沙箱限制</strong>，可访问当前系统用户权限范围内的本地文件与网络。
                    「安全模式」与禁用/卸载可阻止后续启动并尝试终止托管进程，但无法撤销进程运行期间已产生的系统副作用。
                    {inspected.companionContentSha256 && (
                      <>
                        {' '}本次授权严格绑定伴生代码指纹 <code>{inspected.companionContentSha256.slice(0, 12)}</code>，若未来升级篡改脚本需重新授权。
                      </>
                    )}
                  </>
                ) : (
                  <>
                    当前运行于 Web / 移动端环境，浏览器安全沙箱无法自动拉起本机 Python 进程。请仅在完全信任作者时，在本机手动运行{' '}
                    <code>{companionBridge.script}</code> 并监听 <code>127.0.0.1:{companionBridge.port}</code>。
                  </>
                )}
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 7,
                  fontSize: 11,
                  color: '#fff5f5',
                  cursor: 'pointer',
                  paddingTop: 2,
                }}
              >
                <input
                  type="checkbox"
                  data-testid="mod-native-consent-checkbox"
                  checked={nativeConsentChecked}
                  onChange={(e) => setNativeConsentChecked(e.target.checked)}
                  style={{ marginTop: 2, ['--mh-check' as string]: '#f87171', cursor: 'pointer' }}
                />
                <span>
                  我信任作者「{manifest.author}」，明确知晓该 Mod 包含<strong>不受 Worker 沙箱限制的本机 Python 进程</strong>并同意授予运行权限。
                </span>
              </label>
            </div>
          )}

          {!isNativeCompanion && (
            <div style={{ fontSize: 10.5, color: 'var(--mh-mist)', lineHeight: 1.45, marginTop: 2 }}>
              安全边界：{inspected.hasScript
                ? '该 Mod 脚本运行在独立 Web Worker 沙箱中，禁止访问本地文件系统、DOM 或音乐平台 Cookie/凭据，随时可在「安全模式」一键熔断。'
                : '该 Mod 为纯声明式配置包，不包含任何可执行脚本或原生进程。'}
              按 Esc 可取消。
            </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap', flexShrink: 0 }}>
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
            style={{
              fontSize: 12,
              padding: '7px 18px',
              borderRadius: 999,
              fontWeight: 600,
              opacity: canConfirm ? 1 : 0.45,
            }}
            onClick={() =>
              onConfirm({
                approvalTicket: inspected.approvalTicket,
                approveNativeCompanion: Boolean(isNativeCompanion && nativeConsentChecked),
              })
            }
            disabled={!canConfirm}
          >
            {installing
              ? '正在安全安装…'
              : existingMod
                ? isNativeCompanion
                  ? '确认授权原生进程并升级'
                  : '确认升级并重载'
                : isNativeCompanion
                  ? '确认授权本机执行并安装'
                  : '信任并安装'}
          </button>
        </div>
      </div>
    </div>
  );
};
