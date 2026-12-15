// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { InstallLocationNotice, MacMenuBarLyricsMode } from '@meloharbor/shared';

export const MAX_AURUNE_DEEP_LINK_BYTES = 512;
export const DEFAULT_OPEN_FILE_BATCH_DELAY_MS = 150;
export const DEFAULT_OPEN_FILE_MAX_BATCH = 200;
export const MIN_UPDATE_FREE_DISK_BYTES = 800 * 1024 * 1024; // 800 MB

/**
 * Converts a local filesystem path into a standards-compliant `file://` URL using Node's
 * native `pathToFileURL()` — eliminates the macOS 4-slash `file:////Applications/...` bug.
 */
export function buildLocalFileUrl(filePath: string, hash?: string): string {
  const url = pathToFileURL(path.resolve(filePath));
  if (hash) {
    url.hash = hash.startsWith('#') ? hash.slice(1) : hash;
  }
  return url.toString();
}

/**
 * SEC-MAC-2: Strict `shell:openExternal` URL validator.
 * Allows ONLY `https:` (with valid hostname, no embedded credentials) and `http:` strictly for
 * loopback hosts (`127.0.0.1`, `localhost`, `[::1]`).
 * Rejects `file:`, `smb:`, `afp:`, `applescript:`, `javascript:`, `data:`, `ftp:`, and remote `http:`.
 */
export function isAllowedExternalUrl(rawUrl: string): boolean {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed || trimmed.length > 2048 || /[\0\r\n]/.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return false;
    if (parsed.protocol === 'https:') {
      return Boolean(parsed.hostname);
    }
    if (parsed.protocol === 'http:') {
      const host = parsed.hostname.toLowerCase();
      return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
    }
    return false;
  } catch {
    return false;
  }
}

export type ParsedAuruneDeepLink =
  | { ok: true; kind: 'focus' }
  | { ok: true; kind: 'playback'; command: 'toggle' | 'play' | 'pause' | 'next' | 'prev' }
  | { ok: true; kind: 'stage'; action: 'open' | 'mode'; modeId?: string }
  | { ok: false; reason: string };

const SAFE_STAGE_MODE_RE = /^[a-z0-9_-]{1,64}$/;

/**
 * SEC-MAC-2: Strict allowlist parser for `aurune://` deep links (`app.on('open-url')`).
 * ONLY allows:
 *   - `aurune://focus`
 *   - `aurune://playback/toggle|play|pause|next|prev`
 *   - `aurune://stage/open` or `aurune://stage/mode/<safe-id>`
 * Strictly rejects URLs > 512 bytes, query strings (no tokens/paths/URLs), local file paths,
 * SSRF URLs, or arbitrary actions.
 */
export function parseSafeAuruneDeepLink(rawUrl: string): ParsedAuruneDeepLink {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'Empty URL' };
  }
  if (Buffer.byteLength(trimmed, 'utf8') > MAX_AURUNE_DEEP_LINK_BYTES) {
    return { ok: false, reason: 'Deep link exceeds 512B ceiling' };
  }
  if (/[\0\r\n\\]/.test(trimmed)) {
    return { ok: false, reason: 'Control characters or backslashes rejected' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Malformed deep link URL' };
  }
  if (parsed.protocol !== 'aurune:') {
    return { ok: false, reason: 'Unsupported protocol' };
  }
  if (parsed.username || parsed.password || parsed.port) {
    return { ok: false, reason: 'Credentials or port not allowed in deep link' };
  }
  // Never accept query params or hash payloads (prevents token/path/URL injection)
  if (parsed.search || parsed.hash) {
    return { ok: false, reason: 'Query parameters and fragments are prohibited' };
  }
  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  // Reject any traversal or URL-like segment
  for (const seg of segments) {
    if (seg === '.' || seg === '..' || seg.includes(':') || seg.includes('%')) {
      return { ok: false, reason: 'Invalid path segment' };
    }
  }

  if (host === 'focus' && segments.length === 0) {
    return { ok: true, kind: 'focus' };
  }

  if (host === 'playback' && segments.length === 1) {
    const cmd = segments[0].toLowerCase();
    if (cmd === 'toggle' || cmd === 'play' || cmd === 'pause' || cmd === 'next' || cmd === 'prev') {
      return { ok: true, kind: 'playback', command: cmd };
    }
    return { ok: false, reason: `Disallowed playback action: ${cmd}` };
  }

  if (host === 'stage') {
    if (segments.length === 0 || (segments.length === 1 && segments[0].toLowerCase() === 'open')) {
      return { ok: true, kind: 'stage', action: 'open' };
    }
    if (segments.length === 2 && segments[0].toLowerCase() === 'mode' && SAFE_STAGE_MODE_RE.test(segments[1])) {
      return { ok: true, kind: 'stage', action: 'mode', modeId: segments[1] };
    }
    return { ok: false, reason: 'Disallowed stage action' };
  }

  return { ok: false, reason: `Disallowed deep link host: ${host}` };
}

/**
 * Sliding-window rate limiter for `open-url` deep link invocations (anti-DoS flood).
 */
export function createDeepLinkRateLimiter(maxEvents = 6, windowMs = 2000): (nowMs?: number) => boolean {
  const timestamps: number[] = [];
  return (nowMs = Date.now()) => {
    const cutoff = nowMs - windowMs;
    while (timestamps.length > 0 && timestamps[0] <= cutoff) {
      timestamps.shift();
    }
    if (timestamps.length >= maxEvents) {
      return false;
    }
    timestamps.push(nowMs);
    return true;
  };
}

/**
 * Coalescing batch queue for macOS `app.on('open-file')` events:
 * merges rapid Finder multi-selection launches within `delayMs` (150ms) and enforces a hard `maxBatch` (200) cap.
 */
export function createOpenFileBatchQueue(
  onFlush: (paths: string[]) => void,
  options?: { delayMs?: number; maxBatch?: number }
): { push: (filePath: string) => void; flushNow: () => void; dispose: () => void } {
  const delayMs = Math.max(10, options?.delayMs ?? DEFAULT_OPEN_FILE_BATCH_DELAY_MS);
  const maxBatch = Math.max(1, options?.maxBatch ?? DEFAULT_OPEN_FILE_MAX_BATCH);
  let queue: string[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flushNow = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (queue.length === 0) return;
    const batch = queue.slice(0, maxBatch);
    queue = [];
    onFlush(batch);
  };

  const push = (filePath: string) => {
    const trimmed = String(filePath ?? '').trim();
    if (!trimmed) return;
    if (queue.length < maxBatch && !queue.includes(trimmed)) {
      queue.push(trimmed);
    }
    if (timer) clearTimeout(timer);
    timer = setTimeout(flushNow, delayMs);
  };

  const dispose = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    queue = [];
  };

  return { push, flushNow, dispose };
}

const MAIN_APP_ALLOWED_PERMISSIONS = new Set<string>([
  'fullscreen',
  'clipboard-sanitized-write',
  'speaker-selection',
]);

/**
 * SEC-MAC-6: Deny-by-default Chromium permission policy.
 * Allows `speaker-selection` ONLY for the main app session so `enumerateDevices()` and
 * `AudioContext.setSinkId()` can list and hot-switch hardware audio output interfaces without
 * ever granting `media`/microphone capture (protects AirPods from dropping into 16kHz HFP!).
 * Explicitly blocks `media`, `geolocation`, `usb`, `hid`, `bluetooth`, `openExternal`, `midiSysex`, etc.
 * Provider login partitions are denied ALL permissions.
 */
export function isAllowedSessionPermission(permission: string, isMainSession: boolean): boolean {
  if (!isMainSession) return false;
  return MAIN_APP_ALLOWED_PERMISSIONS.has(String(permission || ''));
}

const PROVIDER_LOGIN_ALLOWED_HOSTS: ReadonlyArray<RegExp> = [
  /(^|\.)music\.163\.com$/i,
  /(^|\.)163\.com$/i,
  /(^|\.)126\.net$/i,
  /(^|\.)126\.com$/i,
  /(^|\.)netease\.com$/i,
  /(^|\.)kugou\.com$/i,
  /(^|\.)qq\.com$/i,
  /(^|\.)tencent\.com$/i,
  /(^|\.)gtimg\.cn$/i,
  /(^|\.)wechat\.com$/i,
  /(^|\.)weixin\.qq\.com$/i,
  /(^|\.)douyin\.com$/i,
  /(^|\.)bytedance\.com$/i,
  /(^|\.)qishui\.com$/i,
  /^meloharbor\.local$/i,
];

export function isAllowedProviderLoginNavigation(rawUrl: string): boolean {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:text/html')) return true;
  if (trimmed === 'about:blank') return true;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    return PROVIDER_LOGIN_ALLOWED_HOSTS.some((re) => re.test(parsed.hostname));
  } catch {
    return false;
  }
}

/**
 * SEC-MAC-9 & Privacy Domain: Sanitizes log lines and crash stacks before persisting to `main-uncaught.log`,
 * redacting macOS `/Users/<username>/`, Windows `C:\Users\<username>\`, and sensitive tokens/cookies/passphrases.
 */
export function sanitizeLogText(input: string): string {
  return String(input ?? '')
    .replace(/\/Users\/[^/\s"'<>]+/g, '/Users/<user>')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"'<>]+/g, '<drive>\\Users\\<user>')
    .replace(/(?:authorization\s*[:=]\s*bearer\s+)[^\s;,&"'\n\r]+/gi, 'Authorization: Bearer [REDACTED]')
    // Redact entire Cookie / Set-Cookie header values (multi-cookie `;`-delimited lines!) before single-token fallback
    .replace(/\b((?:set-)?cookie\s*[:=]\s*)[^\r\n"']+/gi, '$1[REDACTED]')
    .replace(
      /\b(MUSIC_U|__csrf|qm_keyst|qqmusic_key|p_skey|sessionid_ss|sessionid|sid_tt|sid_guard|KuGoo)\s*=\s*[^\s;,&"'\n\r]+/gi,
      '$1=[REDACTED]'
    )
    .replace(
      /(?:authorization|obstoken|pairingcode|passphrase|api[_-]?key|access[_-]?token|refresh[_-]?token|secret)\s*[:=]\s*[^\s;,&"'\n\r]+/gi,
      (m) => {
        const sepIdx = m.search(/[:=]/);
        return sepIdx >= 0 ? `${m.slice(0, sepIdx + 1)}[REDACTED]` : '[REDACTED]';
      }
    )
    .replace(/([?&])(u|t|s|p|token|auth|password|passwd|apikey|api_key)=[^&\s"'<>]+/gi, '$1$2=[REDACTED]');
}

/**
 * Detects macOS Gatekeeper App Translocation (`/AppTranslocation/`) or direct-from-DMG launches (`/Volumes/`),
 * returning a gentle user-facing banner notice encouraging dragging `Aurune.app` into `/Applications`.
 */
export function detectMacInstallLocationNotice(
  execPath: string,
  platform: NodeJS.Platform = process.platform
): InstallLocationNotice | null {
  if (platform !== 'darwin') return null;
  const normalized = String(execPath || '').replace(/\\/g, '/');
  if (normalized.includes('/AppTranslocation/')) {
    return {
      kind: 'app_translocation',
      message:
        '当前 Aurune 正运行在 macOS 隔离沙盒路径中，为启用完整的一键在线更新与稳定配置持久化，请将 Aurune.app 拖入「应用程序 (Applications)」文件夹后再打开。',
    };
  }
  if (/^\/Volumes\/[^/]+\//i.test(normalized)) {
    return {
      kind: 'dmg_volume',
      message:
        '检测到您正直接从只读磁盘映像 (.dmg) 中运行 Aurune，请将 Aurune.app 拖入「应用程序 (Applications)」文件夹后从启动台打开。',
    };
  }
  return null;
}

export interface RectLike {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Multi-display coordinate clamp: ensures a restored window rectangle stays visible on an active display
 * even if an external 4K monitor was unplugged while Aurune was closed or sleeping.
 */
export function clampWindowBoundsToDisplays(
  bounds: RectLike,
  workAreas: RectLike[],
  primaryWorkArea: RectLike
): RectLike {
  const safeW = Math.max(200, Math.min(bounds.width, primaryWorkArea.width));
  const safeH = Math.max(120, Math.min(bounds.height, primaryWorkArea.height));

  const intersects = (a: RectLike, b: RectLike): boolean => {
    const overlapW = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    const overlapH = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    return overlapW >= Math.min(120, a.width * 0.35) && overlapH >= Math.min(80, a.height * 0.35);
  };

  for (const area of workAreas) {
    if (intersects(bounds, area)) {
      return bounds;
    }
  }

  return {
    x: Math.round(primaryWorkArea.x + Math.max(0, (primaryWorkArea.width - safeW) / 2)),
    y: Math.round(primaryWorkArea.y + Math.max(0, (primaryWorkArea.height - safeH) / 2)),
    width: safeW,
    height: safeH,
  };
}

/**
 * Checks free disk space on the volume hosting `targetDir` via Node 22 `fs.statfsSync`.
 * Used prior to update downloads & extractions (min 800 MB).
 */
export function checkFreeDiskSpace(
  targetDir: string,
  minBytes: number = MIN_UPDATE_FREE_DISK_BYTES
): { ok: boolean; availableBytes: number | null; requiredBytes: number } {
  try {
    let probe = path.resolve(targetDir);
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
    const statfs = fs.statfsSync(probe);
    const availableBytes = Number(statfs.bavail) * Number(statfs.bsize);
    if (!Number.isFinite(availableBytes)) {
      return { ok: true, availableBytes: null, requiredBytes: minBytes };
    }
    return {
      ok: availableBytes >= minBytes,
      availableBytes,
      requiredBytes: minBytes,
    };
  } catch {
    // Non-fatal fallback if statfs is unsupported on a virtual FS
    return { ok: true, availableBytes: null, requiredBytes: minBytes };
  }
}

/**
 * Returns the macOS-separated rebuildable cache root (`~/Library/Caches/com.aurune.player`)
 * or `<userDataDir>` on other platforms so macOS automatically excludes rebuildable caches
 * from Time Machine and iCloud backups.
 */
export function resolveRebuildableCacheRoot(
  userDataDir: string,
  platform: NodeJS.Platform = process.platform,
  homeDir?: string
): string {
  if (platform === 'darwin') {
    let baseHome = homeDir || process.env.HOME || '';
    if (!baseHome) {
      try {
        baseHome = os.homedir() || '';
      } catch {
        baseHome = '';
      }
    }
    if (baseHome) {
      return path.posix.join(baseHome.replace(/\\/g, '/'), 'Library', 'Caches', 'com.aurune.player');
    }
  }
  return userDataDir;
}

export function getPlatformChromeUserAgent(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'darwin') {
    return 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
  }
  return 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
}

const MENU_BAR_LYRIC_LIMITS: Record<MacMenuBarLyricsMode, number> = {
  off: 0,
  compact: 8,
  standard: 14,
  wide: 24,
};

/**
 * Formats a lyric line for the macOS top menu bar with notch-safe width ceilings:
 * - `off`: empty string
 * - `compact`: 8 CJK chars (MacBook M1-M4 notch-safe)
 * - `standard`: 14 CJK chars
 * - `wide`: 24 CJK chars (external display)
 */
export function formatMacMenuBarLyric(rawText: string, mode: MacMenuBarLyricsMode): string {
  const maxUnits = MENU_BAR_LYRIC_LIMITS[mode] ?? 0;
  if (maxUnits <= 0) return '';
  const cleaned = String(rawText ?? '')
    .replace(/[\r\n\t\0]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';

  let used = 0;
  let out = '';
  for (const ch of cleaned) {
    // Wide CJK / fullwidth chars count as 1 unit; narrow ASCII counts as 0.55 unit
    const code = ch.codePointAt(0) ?? 0;
    const width = code > 0x2e7f ? 1 : 0.55;
    if (used + width > maxUnits) {
      return `${out.trimEnd()}…`;
    }
    out += ch;
    used += width;
  }
  return out;
}
