// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import {
  APP_VERSION,
  type ProviderDiagnosticEntry,
  type ProviderDiagnosticReport,
  type ProviderId,
} from '@meloharbor/shared';
import type { CredentialVaultPort, MusicProvider } from './types.js';
import type { ProviderCooldownManager } from './cooldown.js';

/**
 * Enforces strict regex redaction on diagnostic output so NO Cookie, Token, Authorization,
 * password, Chinese mobile number, or IP address can ever appear in copyable reports.
 */
export function redactSensitiveText(input: string): string {
  if (!input) return '';
  let out = String(input);

  // 1. Authorization / Cookie / Set-Cookie HTTP header lines or inline directives
  out = out.replace(/(^|[\s;,])((?:set-)?cookie|authorization)\s*[:=]\s*[^\r\n]+/gim, '$1$2: [REDACTED]');

  // 2. Bearer / Basic tokens
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/=]{6,}/gi, '$1 [REDACTED]');

  // 3. Key-value credentials in URLs, JSON, or logs
  out = out.replace(
    /("?(?:cookie|cookieHeader|token|access_?token|refresh_?token|auth_?token|password|passwd|pwd|secret|api_?key|music_u|qm_keyst|session_?id|sid|t)"?\s*[:=]\s*"?)([^&\s;,'"}\r\n]+)("?)/gi,
    '$1[REDACTED]$3'
  );

  // 4. Chinese mainland mobile phone numbers (11 digits starting with 13-19)
  out = out.replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[REDACTED_PHONE]');

  // 5. All non-loopback IPv4 addresses (protects real public IP and private LAN topology)
  out = out.replace(
    /\b(?!127\.0\.0\.1\b)(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g,
    '[REDACTED_IP]'
  );

  return out;
}

export interface RunDiagnosticsDeps {
  providerIds: ProviderId[];
  getProvider: (id: ProviderId) => MusicProvider | undefined;
  vault: CredentialVaultPort;
  getAccountEpoch: (id: ProviderId) => number;
  cooldowns?: ProviderCooldownManager;
}

export async function runProviderDiagnostics(
  deps: RunDiagnosticsDeps
): Promise<ProviderDiagnosticReport> {
  const entries: ProviderDiagnosticEntry[] = [];
  const nowIso = new Date().toISOString();

  for (const pid of deps.providerIds) {
    const provider = deps.getProvider(pid);
    if (!provider) {
      entries.push({
        provider: pid,
        displayName: pid,
        registered: false,
        loggedIn: false,
        isVip: false,
        vipLabel: null,
        reachable: false,
        latencyMs: null,
        cooldownActive: false,
        note: '未注册',
      });
      continue;
    }

    const cd = deps.cooldowns?.getStatus(pid);
    const cooldownActive = Boolean(cd?.rateLimitedUntilMs || cd?.backgroundPausedUntilMs);
    const startMs = Date.now();
    try {
      const cred = await deps.vault.getCredential(pid);
      const status = await provider.checkAccount(cred, deps.getAccountEpoch(pid));
      const latencyMs = Math.max(1, Date.now() - startMs);
      const rawNote = status.lastError
        ? status.lastError
        : status.loggedIn
          ? `${status.vipLabel || '已授权'} · 会话正常`
          : '未登录或未配置凭据';
      entries.push({
        provider: pid,
        displayName: provider.displayName,
        registered: true,
        loggedIn: status.loggedIn,
        isVip: status.isVip,
        vipLabel: status.vipLabel,
        reachable: !status.lastError || status.loggedIn,
        latencyMs,
        cooldownActive,
        note: redactSensitiveText(rawNote),
      });
    } catch (err) {
      const latencyMs = Math.max(1, Date.now() - startMs);
      const msg = err instanceof Error ? err.message : String(err);
      entries.push({
        provider: pid,
        displayName: provider.displayName,
        registered: true,
        loggedIn: false,
        isVip: false,
        vipLabel: null,
        reachable: false,
        latencyMs,
        cooldownActive,
        note: redactSensitiveText(`探测异常: ${msg}`),
      });
    }
  }

  const lines: string[] = [
    `# 音栈 MeloHarbor ${APP_VERSION} 平台连通性与权益自检报告（已自动脱敏）`,
    `生成时间: ${nowIso}`,
    `隐私保护: 已强制抹除全部 Cookie / Token / Authorization / 密码 / 手机号 / 公网 IP`,
    '',
  ];

  for (const e of entries) {
    const state = e.loggedIn ? (e.isVip ? `已授权 (${e.vipLabel || 'VIP'})` : '已授权') : '未授权';
    const lat = e.latencyMs !== null ? `${e.latencyMs}ms` : 'N/A';
    const cdFlag = e.cooldownActive ? ' [冷却保护中]' : '';
    lines.push(`- ${e.displayName} (${e.provider}): ${state} | 延迟 ${lat}${cdFlag} | ${e.note}`);
  }

  return {
    generatedAt: nowIso,
    appVersion: APP_VERSION,
    redacted: true,
    entries,
    summaryText: redactSensitiveText(lines.join('\n')),
  };
}
