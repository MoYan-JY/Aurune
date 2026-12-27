// SPDX-License-Identifier: GPL-3.0-only

import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  HelpCircle,
  Layers,
  RefreshCw,
  RotateCw,
  Shield,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ModCompanionBridgeStatus, ModLogEntry } from '@meloharbor/shared';
import { AURUNE_MOD_CATEGORY_LABELS, MELO_MOD_CAPABILITY_LABELS } from '@meloharbor/shared';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { getModRuntime, useModRuntimeSnapshot } from '../../mods/modRuntimeBridge';
import { ModSlotHost } from '../../mods/ModSlotHost';
import { ModRuntimeSection } from './ModRuntimeSection';
import { ModSettingFieldRow } from './ModSettingFieldRow';

export const ModCenterSection: React.FC<{ open: boolean }> = ({ open }) => {
  const capabilities = usePlayerStore((s) => s.capabilities);
  const meloMods = usePlayerStore((s) => s.meloMods);
  const meloModSafeMode = usePlayerStore((s) => s.meloModSafeMode);
  const refreshMeloMods = usePlayerStore((s) => s.refreshMeloMods);
  const inspectAndPromptModFile = usePlayerStore((s) => s.inspectAndPromptModFile);
  const resetOnboardingGuides = usePlayerStore((s) => s.resetOnboardingGuides);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const modSnapshot = useModRuntimeSnapshot();
  const [bridgeStatuses, setBridgeStatuses] = useState<Record<string, ModCompanionBridgeStatus>>({});
  const [expandedModIds, setExpandedModIds] = useState<Record<string, boolean>>({});
  const [expandedDiagModIds, setExpandedDiagModIds] = useState<Record<string, boolean>>({});
  const [bridgeLogsByMod, setBridgeLogsByMod] = useState<Record<string, string[]>>({});
  const [diagRefreshTick, setDiagRefreshTick] = useState(0);

  const loadBridgeLogsForMod = useCallback(async (modId: string) => {
    try {
      const lines = (await window.meloharbor?.meloModGetBridgeLogs?.(modId)) ?? [];
      setBridgeLogsByMod((prev) => ({ ...prev, [modId]: Array.isArray(lines) ? lines : [] }));
      setDiagRefreshTick((t) => t + 1);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!open) {
      if (typeof document !== 'undefined') {
        const activeEl = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
        if (
          activeEl &&
          activeEl.closest?.('[data-testid="scene-panel"]') &&
          (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') &&
          activeEl.type !== 'password' &&
          typeof activeEl.blur === 'function'
        ) {
          activeEl.blur();
        }
      }
      setExpandedModIds({});
      setExpandedDiagModIds({});
      return;
    }
    let active = true;
    void window.meloharbor?.meloModGetBridgeStatuses?.().then((list) => {
      if (!active || !Array.isArray(list)) return;
      const map: Record<string, ModCompanionBridgeStatus> = {};
      for (const st of list) map[st.modId] = st;
      setBridgeStatuses(map);
    }).catch(() => {});
    const unsub = window.meloharbor?.onMeloModBridgeStatus?.((status) => {
      if (!active) return;
      setBridgeStatuses((prev) => ({ ...prev, [status.modId]: status }));
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [open]);

  return (
    <>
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
                    <Layers size={14} color="var(--mh-accent)" /> Aurune 开放 Mod 插件中心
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
                  开放 <strong>Aurune Mod Framework v2</strong> 插件沙箱（兼容 <code>.aurunemod</code> 与 <code>.melomod.json</code>）：支持视觉主题、Liquid Glass 小组件、AAE-4 声学预设、歌词/数据源与自动化扩展，Web Worker 隔离运行并严格校验权限白名单。
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    data-testid="melomod-import-btn"
                    className="mh-btn mh-btn-gold"
                    style={{ flex: 1, fontSize: 11.5 }}
                    onClick={async () => {
                      await inspectAndPromptModFile();
                    }}
                  >
                    <Upload size={12} /> 导入 Mod (.aurunemod / .melomod.json)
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
                          ? '已开启 Mod 安全模式（瞬间熔断并停止所有沙箱与扩展插件）'
                          : '已关闭安全模式，恢复加载已启用的 Mod 插件',
                        'info'
                      );
                    }}
                  >
                    <Shield size={12} /> 安全模式：{meloModSafeMode ? '开' : '关'}
                  </button>
                </div>
                {meloMods.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {meloMods.map((mod) => {
                      const isFeature = mod.manifest.kind === 'feature_mod';
                      const isUniversal = mod.manifest.schemaVersion === 2;
                      const rt = modSnapshot.statuses[mod.id];
                      const bridgeSt = bridgeStatuses[mod.id];
                      const catTags =
                        mod.manifest.categories && mod.manifest.categories.length > 0
                          ? mod.manifest.categories.map((c) => AURUNE_MOD_CATEGORY_LABELS[c] || c)
                          : (mod.manifest.capabilities ?? ['stage_theme']).map(
                              (c) => MELO_MOD_CAPABILITY_LABELS[c] || c
                            );
                      const settingsFields = mod.manifest.settingsSchema ?? [];
                      const isExpanded = Boolean(expandedModIds[mod.id]);
                      const toggleModExpanded = () => {
                        if (isExpanded && typeof document !== 'undefined') {
                          const activeEl = document.activeElement as HTMLElement | null;
                          if (
                            activeEl &&
                            activeEl.closest?.(`[data-testid="mod-card-${mod.id}"]`) &&
                            (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')
                          ) {
                            activeEl.blur();
                          }
                        }
                        const next = !isExpanded;
                        setExpandedModIds((prev) => ({ ...prev, [mod.id]: next }));
                        if (next && expandedDiagModIds[mod.id]) {
                          void loadBridgeLogsForMod(mod.id);
                        }
                      };
                      const collapsedBridgeBadge: { text: string; bg: string; color: string } | null =
                        !isExpanded && mod.manifest.companionBridge && mod.enabled && !meloModSafeMode && !capabilities.isAndroid
                          ? !mod.nativeCompanionApproval?.approved
                            ? { text: '待授权原生', bg: 'rgba(230, 195, 122, 0.22)', color: '#f5d288' }
                            : bridgeSt?.state === 'running'
                              ? { text: `● :${bridgeSt.port}`, bg: 'rgba(142, 240, 184, 0.16)', color: '#8ef0b8' }
                              : bridgeSt?.state === 'external'
                                ? { text: `◎ :${bridgeSt.port}`, bg: 'rgba(147, 197, 253, 0.16)', color: '#93c5fd' }
                                : bridgeSt?.state === 'error'
                                  ? { text: bridgeSt.actionHint === 'install_runtime' ? '需要 Python' : '伴生异常', bg: 'rgba(241, 165, 118, 0.24)', color: '#f5be95' }
                                  : bridgeSt?.state === 'installing_runtime'
                                    ? { text: '安装 Python', bg: 'rgba(230, 195, 122, 0.16)', color: 'var(--mh-accent-soft)' }
                                    : bridgeSt?.state === 'installing' || bridgeSt?.state === 'starting'
                                    ? { text: '启动中', bg: 'rgba(230, 195, 122, 0.16)', color: 'var(--mh-accent-soft)' }
                                    : null
                          : null;
                      const hasRuntimeControls = Boolean(
                        (mod.enabled && !meloModSafeMode && mod.hasScript) ||
                          (mod.manifest.companionBridge && window.meloharbor.meloModSetNativeApproval) ||
                          (mod.enabled &&
                            !meloModSafeMode &&
                            mod.manifest.companionBridge &&
                            window.meloharbor.meloModRestartBridge) ||
                          mod.hasScript ||
                          mod.manifest.companionBridge
                      );
                      return (
                      <div
                        key={mod.id}
                        data-testid={`mod-card-${mod.id}`}
                        style={{
                          padding: '8px 10px',
                          borderRadius: 12,
                          background: 'rgba(255,255,255,0.04)',
                          border:
                            rt?.state === 'error'
                              ? '1px solid rgba(241, 165, 118, 0.45)'
                              : isExpanded
                                ? '1px solid rgba(var(--mh-accent-rgb), 0.28)'
                                : '1px solid rgba(255,255,255,0.1)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: isExpanded ? 8 : 0,
                          transition: 'border-color 160ms ease',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={toggleModExpanded}
                            style={{
                              minWidth: 0,
                              flex: 1,
                              display: 'flex',
                              alignItems: 'center',
                              gap: 7,
                              cursor: 'pointer',
                              userSelect: 'none',
                              background: 'transparent',
                              border: 'none',
                              padding: 0,
                              textAlign: 'left',
                              color: 'inherit',
                            }}
                            title={
                              rt?.lastError && !isExpanded
                                ? `${rt.lastError}（点击展开查看详情）`
                                : isExpanded
                                  ? '点击收起 Mod 详情与设置'
                                  : '点击展开 Mod 详情与设置'
                            }
                          >
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                width: 18,
                                height: 18,
                                borderRadius: 6,
                                background: isExpanded
                                  ? 'rgba(var(--mh-accent-rgb), 0.18)'
                                  : 'rgba(255,255,255,0.06)',
                                color: isExpanded ? 'var(--mh-accent-soft)' : 'var(--mh-mist)',
                                flexShrink: 0,
                              }}
                            >
                              {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                            </span>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ fontSize: 12, fontWeight: 600, color: '#fffdf8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 5 }}>
                                <span style={{ minWidth: 0, flexShrink: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{mod.manifest.name}</span>
                                <span style={{ fontSize: 10, opacity: 0.65, flexShrink: 0 }}>v{mod.manifest.version}</span>
                                <span
                                  style={{
                                    fontSize: 9.5,
                                    padding: '1px 5px',
                                    borderRadius: 99,
                                    flexShrink: 0,
                                    background:
                                      rt?.state === 'error'
                                        ? 'rgba(241, 165, 118, 0.25)'
                                        : mod.manifest.companionBridge
                                          ? 'rgba(239, 68, 68, 0.22)'
                                          : isUniversal || isFeature
                                            ? 'rgba(230, 195, 122, 0.2)'
                                            : 'rgba(142, 240, 184, 0.14)',
                                    color:
                                      rt?.state === 'error'
                                        ? '#f5be95'
                                        : mod.manifest.companionBridge
                                          ? '#fca5a5'
                                          : isUniversal || isFeature
                                            ? 'var(--mh-accent-soft)'
                                            : '#8ef0b8',
                                  }}
                                >
                                  {rt?.state === 'error'
                                    ? '异常熔断'
                                    : mod.manifest.companionBridge
                                      ? '本机原生进程'
                                      : mod.hasScript
                                        ? '沙箱 v2'
                                        : isUniversal
                                          ? '声明式 v2'
                                          : isFeature
                                            ? '功能扩展'
                                            : '视觉主题'}
                                </span>
                                {collapsedBridgeBadge && (
                                  <span
                                    data-testid={`mod-collapsed-bridge-badge-${mod.id}`}
                                    style={{
                                      fontSize: 9.5,
                                      padding: '1px 5px',
                                      borderRadius: 99,
                                      flexShrink: 0,
                                      background: collapsedBridgeBadge.bg,
                                      color: collapsedBridgeBadge.color,
                                    }}
                                  >
                                    {collapsedBridgeBadge.text}
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: 10, color: 'var(--mh-mist)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                作者 {mod.manifest.author} · {catTags.join(' / ')}
                                {!isExpanded && settingsFields.length > 0 ? ` · ${settingsFields.length} 项设置` : ''}
                              </div>
                            </div>
                          </button>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                            <button
                              type="button"
                              data-testid={`mod-expand-toggle-${mod.id}`}
                              aria-expanded={isExpanded}
                              className={`mh-btn ${isExpanded ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                              style={{ fontSize: 10, padding: '3px 7px', display: 'inline-flex', alignItems: 'center', gap: 2 }}
                              title={isExpanded ? '收起 Mod 详情与设置' : '展开 Mod 详情与设置'}
                              onClick={toggleModExpanded}
                            >
                              {isExpanded ? '收起' : '展开'}
                              {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                            </button>
                            <button
                              type="button"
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
                              type="button"
                              className="mh-btn mh-btn-ghost"
                              style={{ padding: 4, color: '#f3a48e' }}
                              onClick={async () => {
                                await window.meloharbor.meloModRemove(mod.id);
                                setExpandedModIds((prev) => {
                                  if (!prev[mod.id]) return prev;
                                  const next = { ...prev };
                                  delete next[mod.id];
                                  return next;
                                });
                                setExpandedDiagModIds((prev) => {
                                  if (!prev[mod.id]) return prev;
                                  const next = { ...prev };
                                  delete next[mod.id];
                                  return next;
                                });
                                await refreshMeloMods();
                              }}
                              title="移除 Mod 插件"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                        {isExpanded && (
                          <div
                            data-testid={`mod-expand-body-${mod.id}`}
                            style={{
                              paddingTop: 7,
                              borderTop: '1px solid rgba(255,255,255,0.08)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 7,
                            }}
                          >
                            {mod.manifest.description && (
                              <div style={{ fontSize: 10.5, color: 'rgba(235, 230, 222, 0.82)', lineHeight: 1.5 }}>
                                {mod.manifest.description}
                              </div>
                            )}
                            {mod.manifest.companionBridge && (
                              <div
                                style={{
                                  fontSize: 10,
                                  color:
                                    bridgeSt?.state === 'running'
                                      ? '#8ef0b8'
                                      : bridgeSt?.state === 'external'
                                        ? '#93c5fd'
                                        : bridgeSt?.state === 'error'
                                          ? '#f5be95'
                                          : bridgeSt?.state === 'installing_runtime' ||
                                              bridgeSt?.state === 'installing' ||
                                              bridgeSt?.state === 'starting'
                                            ? 'var(--mh-accent-soft)'
                                            : 'var(--mh-mist)',
                                }}
                              >
                                {capabilities.isAndroid
                                  ? '○ 移动端暂不支持自动拉起桌面伴生进程（仅支持纯脚本或远程桥接）'
                                  : bridgeSt
                                    ? bridgeSt.state === 'running'
                                      ? `● 托管伴生服务运行中（127.0.0.1:${bridgeSt.port} · 已校验握手）`
                                      : bridgeSt.state === 'external'
                                        ? `◎ 外部手动桥接已连接（127.0.0.1:${bridgeSt.port} · 非宿主托管）`
                                        : bridgeSt.state === 'installing_runtime'
                                          ? '◐ 正在安装独立 Python，完成后自动启动后台服务'
                                          : bridgeSt.state === 'installing'
                                          ? `◐ ${bridgeSt.message}`
                                          : bridgeSt.state === 'starting'
                                            ? `◐ 正在后台启动伴生服务（:${bridgeSt.port}）…`
                                            : bridgeSt.state === 'error'
                                              ? `▲ ${bridgeSt.message}`
                                              : bridgeSt.message || '○ 后台伴生服务已关闭'
                                    : mod.enabled && !meloModSafeMode
                                      ? mod.nativeCompanionApproval?.approved
                                        ? `○ 后台伴生服务托管中（:${mod.manifest.companionBridge.port}）`
                                        : '▲ 尚未授权本机原生执行（点击下方“授权原生”启用）'
                                      : '○ 后台伴生服务未运行（启用并授权后自动启动）'}
                              </div>
                            )}
                            {mod.manifest.companionBridge &&
                              bridgeSt &&
                              mod.enabled &&
                              !meloModSafeMode &&
                              mod.nativeCompanionApproval?.approved &&
                              !capabilities.isAndroid && <ModRuntimeSection modId={mod.id} status={bridgeSt} />}
                            {rt?.lastError && (
                              <div style={{ fontSize: 10, color: '#f5be95' }}>
                                {rt.lastError}
                              </div>
                            )}
                            {hasRuntimeControls && (
                              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 5 }}>
                                {mod.enabled && !meloModSafeMode && mod.hasScript && (
                                  <button
                                    type="button"
                                    data-testid={`mod-reload-${mod.id}`}
                                    className="mh-btn mh-btn-ghost"
                                    style={{ fontSize: 10, padding: '3px 7px' }}
                                    title="热重载该 Mod 的沙箱 Worker（若伴生服务异常也会一并重试启动）"
                                    onClick={async () => {
                                      await getModRuntime().reloadMod(mod.id);
                                      if (
                                        mod.manifest.companionBridge &&
                                        mod.nativeCompanionApproval?.approved &&
                                        window.meloharbor.meloModRestartBridge &&
                                        (!bridgeSt || bridgeSt.state === 'error' || bridgeSt.state === 'stopped')
                                      ) {
                                        const res = await window.meloharbor.meloModRestartBridge(mod.id);
                                        if (expandedDiagModIds[mod.id]) void loadBridgeLogsForMod(mod.id);
                                        if (res && !res.ok && res.error) {
                                          pushToast(`已重载沙箱，但后台启动失败：${res.error}`, 'warn');
                                          return;
                                        }
                                        pushToast(`已重载「${mod.manifest.name}」并启动后台服务`, 'success');
                                        return;
                                      }
                                      if (expandedDiagModIds[mod.id]) void loadBridgeLogsForMod(mod.id);
                                      pushToast(`已重载 Mod「${mod.manifest.name}」`, 'info');
                                    }}
                                  >
                                    重载
                                  </button>
                                )}
                                {mod.manifest.companionBridge &&
                                  window.meloharbor.meloModSetNativeApproval && (
                                    <button
                                      type="button"
                                      data-testid={`mod-native-approval-${mod.id}`}
                                      className={`mh-btn ${mod.nativeCompanionApproval?.approved ? 'mh-btn-ghost' : 'mh-btn-gold'}`}
                                      style={{ fontSize: 10, padding: '3px 7px' }}
                                      title={
                                        mod.nativeCompanionApproval?.approved
                                          ? '撤销本机原生 Python 伴生进程执行授权'
                                          : '明确授权该 Mod 运行本机原生 Python 伴生进程'
                                      }
                                      onClick={async () => {
                                        const nextApproved = !mod.nativeCompanionApproval?.approved;
                                        const res = await window.meloharbor.meloModSetNativeApproval?.(
                                          mod.id,
                                          nextApproved
                                        );
                                        if (res && !res.ok && res.error) {
                                          pushToast(`更新原生授权失败：${res.error}`, 'warn');
                                          return;
                                        }
                                        await refreshMeloMods();
                                        pushToast(
                                          nextApproved
                                            ? `已授予「${mod.manifest.name}」本机原生伴生执行权限`
                                            : `已撤销「${mod.manifest.name}」本机原生伴生执行权限并停止后台`,
                                          nextApproved ? 'info' : 'warn'
                                        );
                                      }}
                                    >
                                      {mod.nativeCompanionApproval?.approved ? '撤销原生' : '授权原生'}
                                    </button>
                                  )}
                                {mod.enabled &&
                                  !meloModSafeMode &&
                                  mod.manifest.companionBridge &&
                                  window.meloharbor.meloModRestartBridge && (
                                    <button
                                      type="button"
                                      data-testid={`mod-restart-bridge-${mod.id}`}
                                      className="mh-btn mh-btn-ghost"
                                      style={{ fontSize: 10, padding: '3px 7px' }}
                                      title="强制重启该 Mod 的本地后台伴生服务"
                                      onClick={async () => {
                                        const res = await window.meloharbor.meloModRestartBridge?.(mod.id);
                                        if (expandedDiagModIds[mod.id]) void loadBridgeLogsForMod(mod.id);
                                        if (res && !res.ok && res.error) {
                                          pushToast(`重启后台失败：${res.error}`, 'warn');
                                          return;
                                        }
                                        pushToast(`「${mod.manifest.name}」后台服务已重启就绪`, 'success');
                                      }}
                                    >
                                      重启后台
                                    </button>
                                  )}
                                {(mod.hasScript || mod.manifest.companionBridge) && (
                                  <button
                                    type="button"
                                    data-testid={`mod-diag-toggle-${mod.id}`}
                                    className={`mh-btn ${expandedDiagModIds[mod.id] ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                                    style={{ fontSize: 10, padding: '3px 7px' }}
                                    title="查看 JS 沙箱与伴生后台诊断日志"
                                    onClick={() => {
                                      const next = !expandedDiagModIds[mod.id];
                                      setExpandedDiagModIds((prev) => ({ ...prev, [mod.id]: next }));
                                      if (next) void loadBridgeLogsForMod(mod.id);
                                    }}
                                  >
                                    日志
                                  </button>
                                )}
                              </div>
                            )}
                            {expandedDiagModIds[mod.id] && (() => {
                              const jsLogs: ModLogEntry[] = getModRuntime().getModLogs(mod.id);
                              const bridgeLines = bridgeLogsByMod[mod.id] ?? [];
                              void diagRefreshTick;
                              return (
                                <div
                                  data-testid={`mod-diag-panel-${mod.id}`}
                                  style={{
                                    padding: '8px 10px',
                                    borderRadius: 10,
                                    background: 'rgba(0,0,0,0.38)',
                                    border: '1px solid rgba(255,255,255,0.1)',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 5,
                                    fontSize: 10.5,
                                  }}
                                >
                                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                    <span style={{ color: 'var(--mh-accent-soft)', fontWeight: 600 }}>
                                      诊断日志（沙箱 {jsLogs.length} 条 · 伴生 {bridgeLines.length} 行）
                                    </span>
                                    <button
                                      type="button"
                                      className="mh-btn mh-btn-ghost"
                                      style={{ fontSize: 10, padding: '2px 6px' }}
                                      onClick={() => void loadBridgeLogsForMod(mod.id)}
                                    >
                                      <RefreshCw size={10} /> 刷新
                                    </button>
                                  </div>
                                  <div
                                    style={{
                                      maxHeight: 130,
                                      overflowY: 'auto',
                                      fontFamily: 'ui-monospace, Consolas, monospace',
                                      fontSize: 10,
                                      lineHeight: 1.45,
                                      color: 'rgba(245, 240, 232, 0.85)',
                                      whiteSpace: 'pre-wrap',
                                      wordBreak: 'break-all',
                                    }}
                                  >
                                    {jsLogs.length === 0 && bridgeLines.length === 0 ? (
                                      <div style={{ color: 'var(--mh-mist)' }}>暂无运行日志</div>
                                    ) : (
                                      <>
                                        {jsLogs.map((l, i) => (
                                          <div
                                            key={`js-${i}`}
                                            style={{
                                              color:
                                                l.level === 'error'
                                                  ? '#f5be95'
                                                  : l.level === 'warn'
                                                    ? '#f2d388'
                                                    : 'rgba(235,230,222,0.85)',
                                            }}
                                          >
                                            [JS/{l.level}] {l.message}
                                          </div>
                                        ))}
                                        {bridgeLines.map((line, i) => (
                                          <div key={`br-${i}`} style={{ color: 'rgba(142, 240, 184, 0.85)' }}>
                                            [BRIDGE] {line}
                                          </div>
                                        ))}
                                      </>
                                    )}
                                  </div>
                                </div>
                              );
                            })()}
                            {settingsFields.length > 0 && window.meloharbor.meloModUpdateConfig && (
                              mod.enabled && !meloModSafeMode ? (
                                <div
                                  style={{
                                    paddingTop: mod.manifest.description || mod.manifest.companionBridge || hasRuntimeControls ? 6 : 0,
                                    borderTop:
                                      mod.manifest.description || mod.manifest.companionBridge || hasRuntimeControls
                                        ? '1px solid rgba(255,255,255,0.08)'
                                        : 'none',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 7,
                                  }}
                                >
                                  {settingsFields.map((field) => {
                                    const curVal = mod.manifest.config?.[field.key] ?? field.defaultValue;
                                    const isSecretSet = Boolean(mod.secretKeysSet?.includes(field.key));
                                    return (
                                      <ModSettingFieldRow
                                        key={field.key}
                                        modId={mod.id}
                                        field={field}
                                        value={curVal}
                                        secretSet={isSecretSet}
                                        onCommit={async (patch) => {
                                          await window.meloharbor.meloModUpdateConfig?.(mod.id, patch);
                                          await refreshMeloMods();
                                        }}
                                      />
                                    );
                                  })}
                                </div>
                              ) : (
                                <div style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>
                                  {meloModSafeMode
                                    ? `安全模式已开启，关闭安全模式后可调整 ${settingsFields.length} 项设置。`
                                    : `启用该 Mod 后可调整 ${settingsFields.length} 项设置。`}
                                </div>
                              )
                            )}
                            {!mod.manifest.description &&
                              !mod.manifest.companionBridge &&
                              !rt?.lastError &&
                              !hasRuntimeControls &&
                              settingsFields.length === 0 && (
                                <div style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>
                                  扩展能力：{catTags.join(' / ')} · 该 Mod 暂无额外配置项
                                </div>
                              )}
                          </div>
                        )}
                      </div>
                      );
                    })}
                  </div>
                )}
                <ModSlotHost slot="settings.section" />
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
    </>
  );
};
