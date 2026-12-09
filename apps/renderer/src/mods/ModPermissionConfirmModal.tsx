// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import { AlertTriangle, Globe, Puzzle, ShieldCheck, X } from 'lucide-react';
import {
  AURUNE_MOD_CATEGORY_LABELS,
  AURUNE_MOD_PERMISSION_META,
  type ModInspectResult,
} from '@meloharbor/shared';

export const ModPermissionConfirmModal: React.FC<{
  inspected: ModInspectResult;
  installing?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ inspected, installing = false, onConfirm, onCancel }) => {
  const manifest = inspected.manifest;
  if (!manifest) return null;

  const permissions = inspected.permissions ?? manifest.permissions ?? [];
  const domains = inspected.networkDomains ?? manifest.networkDomains ?? [];
  const loopbackPorts = manifest.localBridgePorts ?? [];
  const categories = inspected.categories ?? manifest.categories ?? [];
  const hasHighRisk =
    permissions.includes('net:https') ||
    permissions.includes('net:loopback') ||
    Boolean(inspected.hasScript);

  return (
    <div
      data-testid="mod-permission-confirm-modal"
      role="dialog"
      aria-modal="true"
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
          maxWidth: 460,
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
                导入权限审核 · {manifest.name}
              </div>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)', marginTop: 2 }}>
                v{manifest.version} · 作者 {manifest.author} ·{' '}
                {inspected.hasScript ? 'Web Worker 沙箱脚本 Mod' : '纯声明式配置 Mod'}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="mh-btn mh-btn-ghost"
            style={{ padding: 4 }}
            onClick={onCancel}
            aria-label="关闭"
          >
            <X size={14} />
          </button>
        </div>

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
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: 12, fontWeight: 600 }}>{meta?.label || perm}</span>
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

          <div style={{ fontSize: 10.5, color: 'var(--mh-mist)', lineHeight: 1.45, marginTop: 2 }}>
            安全保障：Aurune 沙箱严格禁止 Mod 访问本地文件系统、DOM 或您的任何音乐平台账号 Cookie/凭据，随时可在「安全模式」一键熔断。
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
            {installing ? '正在安全安装…' : '信任并安装'}
          </button>
        </div>
      </div>
    </div>
  );
};
