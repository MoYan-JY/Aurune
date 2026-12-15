// SPDX-License-Identifier: GPL-3.0-only
// Shared 4-tier ordered mirror URL builder & anti-regression guard for all Aurune release manifests
// (Windows update-manifest.json, Android manifest-android.json, macOS manifest-mac.json).

export const DEFAULT_SELF_HOST_ORIGIN = 'https://aurune.pages.dev/dl';
export const DEFAULT_CF_WORKER_ORIGIN = 'https://dl.moyan-aurune.workers.dev';
export const DEFAULT_GH_PROXY_PREFIX = 'https://gh-proxy.org/';
export const DEFAULT_GITHUB_REPO_URL = 'https://github.com/MoYan-JY/Aurune';

export function resolveSelfHostOrigin(cliOverride = '') {
  const raw = String(cliOverride || process.env.AURUNE_SELF_HOST_ORIGIN || DEFAULT_SELF_HOST_ORIGIN)
    .trim()
    .replace(/\/+$/, '');
  return raw || DEFAULT_SELF_HOST_ORIGIN;
}

/**
 * Builds the strict 4-tier ordered base URLs for a GitHub Release tag:
 *   1. Self-hosted China-direct primary mirror (ALWAYS #1)
 *   2. Verified China domestic GitHub release mirror (`gh-proxy.org`)
 *   3. Cloudflare Edge Worker mirror (`dl.moyan-aurune.workers.dev`)
 *   4. Official GitHub Releases direct origin (final fallback)
 */
export function buildOrderedReleaseBaseUrls(tag, selfHostOverride = '') {
  const safeTag = encodeURIComponent(String(tag || '').trim());
  if (!safeTag) {
    throw new Error('Release tag must not be empty when building ordered base URLs.');
  }
  const selfHost = resolveSelfHostOrigin(selfHostOverride);
  const ghBase = `${DEFAULT_GITHUB_REPO_URL}/releases/download/${safeTag}`;
  return Array.from(
    new Set([
      `${selfHost}/download/${safeTag}`,
      `${DEFAULT_GH_PROXY_PREFIX}${ghBase}`,
      `${DEFAULT_CF_WORKER_ORIGIN}/download/${safeTag}`,
      ghBase,
    ])
  );
}

/**
 * Anti-regression gate: blocks shipping production manifests whose artifact URLs only contain
 * GFW-poisoned `*.workers.dev` and/or direct `github.com` without a China-direct self-host + fallback!
 */
export function assertResilientBaseUrls(baseUrls, options = {}) {
  const list = Array.isArray(baseUrls) ? baseUrls.map((u) => String(u || '').trim()).filter(Boolean) : [];
  if (list.length === 0) {
    throw new Error('Manifest baseUrls must not be empty.');
  }
  const isLoopbackOnly = list.every((u) => {
    try {
      const parsed = new URL(u);
      return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    } catch {
      return false;
    }
  });
  if (isLoopbackOnly) return;

  const hosts = list.map((u) => {
    const parsed = new URL(u);
    if (parsed.protocol !== 'https:') {
      throw new Error(`Blocked non-HTTPS production base URL: ${u}`);
    }
    return parsed.hostname.toLowerCase();
  });

  if (options.expectedSelfHostOrigin) {
    const expectedHost = new URL(resolveSelfHostOrigin(options.expectedSelfHostOrigin)).hostname.toLowerCase();
    if (hosts[0] !== expectedHost) {
      throw new Error(
        `Self-host priority violation: first base URL host "${hosts[0]}" does not match self-host "${expectedHost}".`
      );
    }
  }

  const distinctChinaHosts = new Set(
    hosts.filter((h) => h !== 'github.com' && !h.endsWith('.workers.dev'))
  );
  if (distinctChinaHosts.size < 2) {
    throw new Error(
      `Mirror resilience gate FAILED: baseUrls MUST include at least 2 distinct China-direct origins (self-host + domestic mirror fallback), got: ${list.join(', ')}`
    );
  }
}
