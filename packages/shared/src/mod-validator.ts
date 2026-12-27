// SPDX-License-Identifier: GPL-3.0-only

import {
  BUILTIN_STAGE_MODE_IDS,
  type BuiltinStageModeId,
  type StageModeTuning,
} from './stage-modes.js';
import type {
  AuruneModAudioPreset,
  AuruneModCategory,
  AuruneModCommandDeclaration,
  AuruneModCompanionBridgeSpec,
  AuruneModPermission,
  AuruneModSlotDeclaration,
  AuruneModSlotId,
  AuruneModThemeSpec,
  AuruneModTrustTier,
  MeloModCapabilityId,
  MeloModItem,
  MeloModKind,
  MeloModManifest,
  ModCanvasCommand,
  ModIconName,
  ModNetFetchRequest,
  ModNetFetchResponse,
  ModSettingField,
  ModUiNode,
  SpatialEngineMode,
} from './types.js';

const BUILTIN_ID_SET = new Set<string>(BUILTIN_STAGE_MODE_IDS);

export function resolveModTrustTier(
  manifest: Pick<MeloModManifest, 'companionBridge' | 'inlineScript' | 'entry'>,
  hasScript?: boolean
): AuruneModTrustTier {
  if (manifest.companionBridge) return 'native_companion';
  if (hasScript || manifest.entry || manifest.inlineScript) return 'worker_sandbox';
  return 'declarative';
}

export interface ModCapabilityDiff {
  addedPermissions: AuruneModPermission[];
  addedDomains: string[];
  addedLoopbackPorts: number[];
  addedPipPackages: string[];
  addedSecretKeys: string[];
  addedCompanionBridge: boolean;
  companionScriptChanged: boolean;
  companionContentChanged: boolean;
  hasCapabilityExpansion: boolean;
  requiresNativeReapproval: boolean;
  summaryItems: string[];
}

/**
 * Computes full-spectrum trust & capability expansion when upgrading an existing Mod ID (A01 / A07).
 * Covers permissions, HTTPS domains, loopback ports, native companion scripts/hashes, pip packages, and secret fields.
 */
export function computeModCapabilityDiff(
  existingMod: MeloModItem | null | undefined,
  nextManifest: MeloModManifest,
  nextCompanionContentSha256?: string | null
): ModCapabilityDiff {
  const nextPerms = nextManifest.permissions ?? [];
  const nextDomains = nextManifest.networkDomains ?? [];
  const nextPorts = nextManifest.localBridgePorts ?? [];
  const nextPips = nextManifest.companionBridge?.pipPackages ?? [];
  const nextSecretKeys = (nextManifest.settingsSchema ?? [])
    .filter((f) => f.type === 'password')
    .map((f) => f.key);

  if (!existingMod) {
    const hasNative = Boolean(nextManifest.companionBridge);
    return {
      addedPermissions: [],
      addedDomains: [],
      addedLoopbackPorts: [],
      addedPipPackages: [],
      addedSecretKeys: [],
      addedCompanionBridge: false,
      companionScriptChanged: false,
      companionContentChanged: false,
      hasCapabilityExpansion: false,
      requiresNativeReapproval: hasNative,
      summaryItems: [],
    };
  }

  const prevPerms = new Set(existingMod.grantedPermissions ?? existingMod.manifest.permissions ?? []);
  const prevDomains = new Set((existingMod.manifest.networkDomains ?? []).map((d) => d.toLowerCase()));
  const prevPorts = new Set(existingMod.manifest.localBridgePorts ?? []);
  const prevPips = new Set(existingMod.manifest.companionBridge?.pipPackages ?? []);
  const prevSecretKeys = new Set(
    (existingMod.manifest.settingsSchema ?? []).filter((f) => f.type === 'password').map((f) => f.key)
  );

  const addedPermissions = nextPerms.filter((p) => !prevPerms.has(p));
  const addedDomains = nextDomains.filter((d) => !prevDomains.has(d.toLowerCase()));
  const addedLoopbackPorts = nextPorts.filter((p) => !prevPorts.has(p));
  const addedPipPackages = nextPips.filter((p) => !prevPips.has(p));
  const addedSecretKeys = nextSecretKeys.filter((k) => !prevSecretKeys.has(k));

  const addedCompanionBridge = Boolean(nextManifest.companionBridge && !existingMod.manifest.companionBridge);
  const companionScriptChanged = Boolean(
    nextManifest.companionBridge &&
      existingMod.manifest.companionBridge &&
      nextManifest.companionBridge.script !== existingMod.manifest.companionBridge.script
  );
  const companionContentChanged = Boolean(
    nextManifest.companionBridge &&
      existingMod.manifest.companionBridge &&
      nextCompanionContentSha256 &&
      existingMod.companionContentSha256 !== nextCompanionContentSha256
  );

  const summaryItems: string[] = [];
  if (addedPermissions.length > 0) summaryItems.push(`新增 ${addedPermissions.length} 项权限`);
  if (addedDomains.length > 0) summaryItems.push(`新增外网域名：${addedDomains.join(', ')}`);
  if (addedLoopbackPorts.length > 0) summaryItems.push(`新增回环端口：${addedLoopbackPorts.join(', ')}`);
  if (addedCompanionBridge) summaryItems.push('新增本机 Python 原生伴生进程');
  else if (companionScriptChanged || companionContentChanged) summaryItems.push('本机 Python 伴生脚本/内容已变更');
  if (addedPipPackages.length > 0) summaryItems.push(`新增/变更 Python 依赖：${addedPipPackages.join(', ')}`);
  if (addedSecretKeys.length > 0) summaryItems.push(`新增敏感密钥字段：${addedSecretKeys.join(', ')}`);

  const hasCapabilityExpansion = summaryItems.length > 0;
  const approvedHash = existingMod.nativeCompanionApproval?.approved
    ? existingMod.nativeCompanionApproval.contentSha256
    : null;
  const requiresNativeReapproval = Boolean(
    nextManifest.companionBridge &&
      (!approvedHash ||
        !nextCompanionContentSha256 ||
        approvedHash !== nextCompanionContentSha256 ||
        addedCompanionBridge ||
        companionScriptChanged ||
        addedPipPackages.length > 0)
  );

  return {
    addedPermissions,
    addedDomains,
    addedLoopbackPorts,
    addedPipPackages,
    addedSecretKeys,
    addedCompanionBridge,
    companionScriptChanged,
    companionContentChanged,
    hasCapabilityExpansion,
    requiresNativeReapproval,
    summaryItems,
  };
}

export const AURUNE_MOD_CATEGORIES: readonly AuruneModCategory[] = [
  'stage_theme',
  'ui_extension',
  'audio_fx',
  'lyric_extension',
  'automation',
  'source_provider',
] as const;

export const AURUNE_MOD_CATEGORY_LABELS: Record<AuruneModCategory, string> = {
  stage_theme: '主题与视觉舞台',
  ui_extension: '界面组件与工具',
  audio_fx: '声学与音效预设',
  lyric_extension: '歌词与元数据',
  automation: '播放联动自动化',
  source_provider: '数据源与歌单',
};

export const AURUNE_MOD_SLOT_LABELS: Record<AuruneModSlotId, string> = {
  'home.widget': '主页小组件区',
  'player.tools': '播放栏工具菜单',
  'track.context_menu': '歌曲快捷菜单',
  'nav.page': '独立导航扩展页',
  'lyric.tab': '歌词创作工坊标签',
  'settings.section': '设置面板卡片',
  'stage.canvas': '舞台视觉画布',
};

export const AURUNE_MOD_PERMISSION_META: Record<
  AuruneModPermission,
  { label: string; description: string; risk: 'low' | 'medium' | 'high' }
> = {
  'player:read': {
    label: '读取播放状态',
    description: '读取当前播放曲目名称、歌手、进度与播放状态',
    risk: 'low',
  },
  'player:control': {
    label: '控制播放行为',
    description: '触发播放、暂停、切歌、跳转进度或加入下一首',
    risk: 'medium',
  },
  'library:read': {
    label: '读取曲库元数据',
    description: '只读检索本地与曲库中的歌曲标题、歌手与歌单名称',
    risk: 'low',
  },
  'library:import': {
    label: '导入外部曲目/歌单',
    description: '向曲库提交由该 Mod 解析出的外部歌单或可播曲目候选',
    risk: 'medium',
  },
  'lyrics:provide': {
    label: '提供歌词与译文',
    description: '作为可选歌词源为当前曲目提供 LRC/逐字歌词或双语译文',
    risk: 'low',
  },
  'audio_fx:preset': {
    label: '注册 AAE-2 声学预设',
    description: '向声学实验室添加自定义均衡器/空间音效参数预设',
    risk: 'low',
  },
  'ui:render': {
    label: '渲染声明式界面',
    description: '在授权插槽中通过宿主 Liquid Glass 4.0 组件树渲染界面',
    risk: 'low',
  },
  'ui:toast': {
    label: '显示轻提示',
    description: '在界面顶部弹出简短的 Toast 提示消息',
    risk: 'low',
  },
  'storage:kv': {
    label: '读写专属隔离存储',
    description: '保存本 Mod 自己的偏好与状态数据（上限 2MB，卸载即清空）',
    risk: 'low',
  },
  'net:https': {
    label: '访问声明的 HTTPS 域名',
    description: '仅可访问白名单内的公开 HTTPS 域名（零 Cookie、拦截内网地址）',
    risk: 'high',
  },
  'net:loopback': {
    label: '连接本机回环桥接服务 (127.0.0.1)',
    description: '仅允许访问声明端口上的本机回环服务（如本地 Python/musicdl 音源桥接，严禁局域网及公网非白名单地址）',
    risk: 'high',
  },
};

const VALID_CAPABILITIES = new Set<MeloModCapabilityId>([
  'stage_theme',
  'vip_cross_source_fallback',
  'lyric_pv_export',
  'ui_extension',
  'audio_fx',
  'lyric_extension',
  'automation',
  'source_provider',
]);
const VALID_CATEGORIES = new Set<AuruneModCategory>(AURUNE_MOD_CATEGORIES);
const VALID_SLOTS = new Set<AuruneModSlotId>([
  'home.widget',
  'player.tools',
  'track.context_menu',
  'nav.page',
  'lyric.tab',
  'settings.section',
  'stage.canvas',
]);
const VALID_PERMISSIONS = new Set<AuruneModPermission>(
  Object.keys(AURUNE_MOD_PERMISSION_META) as AuruneModPermission[]
);
const VALID_ICONS = new Set<ModIconName>([
  'sparkles',
  'sliders',
  'music',
  'timer',
  'radio',
  'globe',
  'layers',
  'wand',
  'file-text',
  'headphones',
  'zap',
  'heart',
  'play',
  'pause',
  'refresh',
  'search',
  'shield',
  'puzzle',
]);
const VALID_SPATIAL_MODES = new Set<SpatialEngineMode>([
  'off',
  'dome_714_brir',
  'stage_51_ooh',
  'bs2b_nearfield',
]);

const VALID_MOD_ID_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/;
const VALID_HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const VALID_DOMAIN_RE = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const FORBIDDEN_MANIFEST_SNIPPET_RE =
  /(<script|javascript:|expression\s*\(|url\s*\(|@import|eval\s*\(|new\s+function|__proto__|constructor\.prototype)/i;
const SAFE_CSS_VALUE_RE = /^(#[0-9a-fA-F]{3,8}|[0-9.]+(px|rem|em|%|s|ms)?|rgba?\(\s*[0-9.,\s]+\)|[a-zA-Z0-9,\s.-]{1,40})$/;

export const MAX_MOD_MANIFEST_JSON_BYTES = 128 * 1024;
export const MAX_MOD_SCRIPT_BYTES = 512 * 1024;
export const MAX_MOD_KV_TOTAL_BYTES = 2 * 1024 * 1024;
export const MAX_MOD_CONFIG_STRING_LEN = 512;
export const MAX_MOD_NET_RESPONSE_BYTES = 512 * 1024;
export const MOD_SECRET_MASK_SENTINEL = '••••••••';

const RASTER_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i;
const MAX_MOD_DATA_IMAGE_LEN = 256 * 1024;

export interface AuruneModValidationResult {
  valid: boolean;
  manifest?: MeloModManifest;
  error?: string;
}

/**
 * Checks whether a hostname is a private/loopback/link-local IP or reserved internal host (SSRF protection).
 */
export function isPrivateOrInternalHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }
  // IPv4 literal check
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return true; // Reject raw IPv4 literals for Mod networkDomains (require domain names)
  }
  // IPv6 literal check
  if (host.includes(':')) return true;
  return false;
}

export function isValidModNetworkDomain(rawDomain: string): boolean {
  const d = rawDomain.trim().toLowerCase();
  if (!d || d.includes('*') || d.includes('/') || d.includes(':')) return false;
  if (isPrivateOrInternalHost(d)) return false;
  return VALID_DOMAIN_RE.test(d);
}

/**
 * Strictly verifies a Mod `net.fetch` target URL against the Mod's declared HTTPS domain whitelist.
 */
export function isAllowedModNetworkUrl(
  rawUrl: string,
  allowedDomains: readonly string[] | undefined
): { allowed: boolean; normalizedUrl?: string; reason?: string } {
  if (!allowedDomains || allowedDomains.length === 0) {
    return { allowed: false, reason: '该 Mod 未声明任何 networkDomains 白名单域名' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: 'URL 格式非法' };
  }
  if (parsed.protocol !== 'https:') {
    return { allowed: false, reason: '安全策略拦截：Mod 网络请求仅允许 HTTPS 协议' };
  }
  if (parsed.username || parsed.password) {
    return { allowed: false, reason: '安全策略拦截：禁止在 URL 中嵌入认证信息' };
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrInternalHost(host)) {
    return { allowed: false, reason: `安全策略拦截（SSRF）：禁止访问内网或本机地址 ${host}` };
  }
  const normalizedAllowed = allowedDomains.map((d) => d.trim().toLowerCase());
  if (!normalizedAllowed.includes(host)) {
    return { allowed: false, reason: `安全策略拦截：域名 ${host} 不在 Mod 声明的 networkDomains 白名单内` };
  }
  return { allowed: true, normalizedUrl: parsed.toString() };
}

/**
 * Strictly verifies a Mod loopback URL against explicit user-consented localBridgePorts.
 * Only permits `http://127.0.0.1:<port>/...` or `http://localhost:<port>/...` (ports 1024..65535).
 * Never permits LAN/RFC1918/link-local/metadata IPs.
 */
export function isAllowedModLoopbackUrl(
  rawUrl: string,
  allowedPorts: readonly number[] | undefined
): { allowed: boolean; normalizedUrl?: string; reason?: string } {
  if (!allowedPorts || allowedPorts.length === 0) {
    return { allowed: false, reason: '该 Mod 未声明任何 localBridgePorts 回环端口' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: 'URL 格式非法' };
  }
  if (parsed.protocol !== 'http:') {
    return { allowed: false, reason: '安全策略拦截：回环桥接仅允许本机 HTTP 协议' };
  }
  if (parsed.username || parsed.password) {
    return { allowed: false, reason: '安全策略拦截：禁止在 URL 中嵌入认证信息' };
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    return { allowed: false, reason: `安全策略拦截：net:loopback 仅允许 127.0.0.1 或 localhost，禁止访问 ${host}` };
  }
  const port = Number(parsed.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    return { allowed: false, reason: '安全策略拦截：回环桥接必须显式指定 1024–65535 范围内的端口' };
  }
  if (!allowedPorts.includes(port)) {
    return { allowed: false, reason: `安全策略拦截：端口 ${port} 不在 Mod 声明的 localBridgePorts 白名单内` };
  }
  return { allowed: true, normalizedUrl: parsed.toString() };
}

/**
 * Unified Mod network fetch gate supporting both `net:https` (public HTTPS whitelist)
 * and explicit opt-in `net:loopback` (127.0.0.1:<port> local companion bridge).
 */
export function isAllowedModFetchUrl(
  rawUrl: string,
  permissions: readonly AuruneModPermission[] | undefined,
  allowedDomains: readonly string[] | undefined,
  allowedPorts: readonly number[] | undefined
): { allowed: boolean; normalizedUrl?: string; reason?: string } {
  const perms = permissions ?? [];
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: 'URL 格式非法' };
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === 'http:' && (host === '127.0.0.1' || host === 'localhost')) {
    if (!perms.includes('net:loopback')) {
      return { allowed: false, reason: '该 Mod 未获批 net:loopback 本机回环权限' };
    }
    return isAllowedModLoopbackUrl(rawUrl, allowedPorts);
  }
  if (!perms.includes('net:https')) {
    return { allowed: false, reason: '该 Mod 未获批 net:https 权限' };
  }
  return isAllowedModNetworkUrl(rawUrl, allowedDomains);
}

/**
 * Verifies a Mod-resolved audio stream or cover URL.
 * Allows any valid public `https://` URL, or an explicit `http://127.0.0.1:<port>/...` loopback
 * proxy stream ONLY when the Mod holds `net:loopback` permission for that port.
 */
export function isAllowedModStreamUrl(
  rawUrl: string,
  permissions: readonly AuruneModPermission[] | undefined,
  allowedPorts: readonly number[] | undefined
): { allowed: boolean; normalizedUrl?: string; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: '流媒体 URL 格式非法' };
  }
  if (parsed.username || parsed.password) {
    return { allowed: false, reason: '安全策略拦截：禁止在音频流 URL 中嵌入认证信息' };
  }
  if (parsed.protocol === 'https:') {
    if (isPrivateOrInternalHost(parsed.hostname)) {
      return { allowed: false, reason: `安全策略拦截（SSRF）：禁止指向内网地址 ${parsed.hostname}` };
    }
    return { allowed: true, normalizedUrl: parsed.toString() };
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === 'http:' && (host === '127.0.0.1' || host === 'localhost')) {
    if (!(permissions ?? []).includes('net:loopback')) {
      return { allowed: false, reason: '该 Mod 未获批 net:loopback 权限，禁止使用本机回环音频代理' };
    }
    return isAllowedModLoopbackUrl(rawUrl, allowedPorts);
  }
  return { allowed: false, reason: '安全策略拦截：Mod 音源直链仅允许 HTTPS 或经授权的本机回环代理' };
}

/**
 * Strictly validates a Mod UI image / thumbnail URL.
 * Allows:
 * - Public `https://` URLs (non-private/internal hosts, no credentials)
 * - Loopback `http://127.0.0.1:<port>/...` or `http://localhost:<port>/...` ONLY if `net:loopback` & port allowed
 * - Raster data URLs `data:image/(png|jpeg|webp);base64,...` (<= 256 KB; strictly rejects SVG & javascript:)
 */
export function isAllowedModImageUrl(
  rawUrl: string,
  permissions?: readonly AuruneModPermission[],
  allowedPorts?: readonly number[]
): { allowed: boolean; normalizedUrl?: string; reason?: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return { allowed: false, reason: '图片地址为空' };
  if (trimmed.startsWith('data:')) {
    if (trimmed.length > MAX_MOD_DATA_IMAGE_LEN) {
      return { allowed: false, reason: '安全策略拦截：内联图片超过 256 KB 上限' };
    }
    if (!RASTER_DATA_IMAGE_RE.test(trimmed)) {
      return { allowed: false, reason: '安全策略拦截：内联图片仅允许 PNG/JPEG/WebP Base64（禁止 SVG）' };
    }
    return { allowed: true, normalizedUrl: trimmed };
  }
  if (trimmed.length > 2048) {
    return { allowed: false, reason: '图片 URL 过长' };
  }
  return isAllowedModStreamUrl(trimmed, permissions, allowedPorts);
}

/**
 * Strictly validates a Mod UI external link URL (`https://` only, no credentials, no private hosts).
 */
export function isAllowedModLinkUrl(rawUrl: string): { allowed: boolean; normalizedUrl?: string; reason?: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 512) return { allowed: false, reason: '链接地址非法或过长' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { allowed: false, reason: '链接 URL 格式非法' };
  }
  if (parsed.protocol !== 'https:') {
    return { allowed: false, reason: '安全策略拦截：Mod 外部链接仅允许 HTTPS 协议' };
  }
  if (parsed.username || parsed.password) {
    return { allowed: false, reason: '安全策略拦截：链接禁止包含认证信息' };
  }
  if (isPrivateOrInternalHost(parsed.hostname)) {
    return { allowed: false, reason: '安全策略拦截：链接禁止指向内网地址' };
  }
  return { allowed: true, normalizedUrl: parsed.toString() };
}

/**
 * Reads a Fetch Response body stream with a strict byte ceiling (`maxBytes`, default 512 KB),
 * cancelling the underlying ReadableStream immediately upon hitting the limit to prevent OOM.
 */
export async function readResponseTextWithByteLimit(
  resp: Response,
  maxBytes = MAX_MOD_NET_RESPONSE_BYTES
): Promise<string> {
  if (!resp.body || typeof resp.body.getReader !== 'function') {
    const fallback = await resp.text();
    return fallback.slice(0, maxBytes);
  }
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const remaining = maxBytes - total;
      if (value.byteLength >= remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        try {
          await reader.cancel('Mod response byte limit reached');
        } catch {
          // ignore cancel errors
        }
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

function isLoopbackTargetUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase();
    return u.protocol === 'http:' && (h === '127.0.0.1' || h === 'localhost');
  } catch {
    return false;
  }
}

/**
 * Shared hardened Mod network proxy execution across Desktop & Web:
 * - Supports GET / POST / PUT / DELETE / HEAD
 * - Enforces credentials: 'omit' and strips cookie / host / origin / referer
 * - Permits explicit Mod `Authorization` header, but STRIPS it on any cross-origin redirect hop
 * - Re-validates every redirect target against the Mod's whitelist (up to 3 hops)
 * - Routes loopback (`127.0.0.1`) via `loopbackFetch` (bypassing system proxy) and external HTTPS via `httpsFetch`
 * - Streams response with a hard 512 KB OOM cap (`reader.cancel()`)
 */
export async function executeSafeModNetFetch(options: {
  req: ModNetFetchRequest;
  validateUrl: (url: string) => { allowed: boolean; normalizedUrl?: string; reason?: string };
  httpsFetch: (input: string, init?: RequestInit) => Promise<Response>;
  loopbackFetch?: (input: string, init?: RequestInit) => Promise<Response>;
  maxResponseBytes?: number;
}): Promise<ModNetFetchResponse> {
  const { req, validateUrl, httpsFetch, loopbackFetch, maxResponseBytes = MAX_MOD_NET_RESPONSE_BYTES } = options;
  const check = validateUrl(String(req?.url || ''));
  if (!check.allowed || !check.normalizedUrl) {
    return { ok: false, status: 403, bodyText: '', error: check.reason || '权限或域名白名单拒绝' };
  }

  const rawMethod = String(req?.method || 'GET').toUpperCase();
  const method: NonNullable<ModNetFetchRequest['method']> =
    rawMethod === 'POST' || rawMethod === 'PUT' || rawMethod === 'DELETE' || rawMethod === 'HEAD'
      ? rawMethod
      : 'GET';

  const currentHeaders: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
  };
  if (req?.headers && typeof req.headers === 'object') {
    for (const [k, v] of Object.entries(req.headers)) {
      const lk = k.toLowerCase();
      if (lk === 'cookie' || lk === 'host' || lk === 'origin' || lk === 'referer') {
        continue;
      }
      const maxValLen = lk === 'authorization' ? 1024 : 300;
      currentHeaders[k] = String(v ?? '').slice(0, maxValLen);
    }
  }

  const controller = new AbortController();
  const timeout = Math.min(25000, Math.max(1000, Number(req?.timeoutMs) || 8000));
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    let currentUrl = check.normalizedUrl;
    let currentMethod = method;
    let currentBody =
      (method === 'POST' || method === 'PUT' || method === 'DELETE') && typeof req?.body === 'string'
        ? req.body.slice(0, 64 * 1024)
        : undefined;
    let resp: Response | null = null;

    for (let hop = 0; hop <= 3; hop++) {
      const fetchFn = isLoopbackTargetUrl(currentUrl) && loopbackFetch ? loopbackFetch : httpsFetch;
      resp = await fetchFn(currentUrl, {
        method: currentMethod,
        headers: { ...currentHeaders },
        body: currentBody,
        credentials: 'omit',
        redirect: 'manual',
        signal: controller.signal,
      });

      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get('location');
        if (!loc || hop === 3) break;
        let nextUrl: string;
        try {
          nextUrl = new URL(loc, currentUrl).toString();
        } catch {
          return { ok: false, status: 403, bodyText: '', error: '安全策略拦截：非法重定向地址' };
        }
        const nextCheck = validateUrl(nextUrl);
        if (!nextCheck.allowed || !nextCheck.normalizedUrl) {
          return {
            ok: false,
            status: 403,
            bodyText: '',
            error: nextCheck.reason || '安全策略拦截：重定向目标不在白名单内',
          };
        }

        // Strip Authorization header whenever redirect crosses origins!
        try {
          const prevOrigin = new URL(currentUrl).origin;
          const nextOrigin = new URL(nextCheck.normalizedUrl).origin;
          if (prevOrigin !== nextOrigin) {
            for (const key of Object.keys(currentHeaders)) {
              if (key.toLowerCase() === 'authorization') {
                delete currentHeaders[key];
              }
            }
          }
        } catch {
          for (const key of Object.keys(currentHeaders)) {
            if (key.toLowerCase() === 'authorization') {
              delete currentHeaders[key];
            }
          }
        }

        currentUrl = nextCheck.normalizedUrl;
        if (resp.status === 301 || resp.status === 302 || resp.status === 303) {
          currentMethod = 'GET';
          currentBody = undefined;
        }
        continue;
      }
      break;
    }

    if (!resp) {
      return { ok: false, status: 0, bodyText: '', error: '请求无响应' };
    }
    const bodyText =
      currentMethod === 'HEAD' ? '' : await readResponseTextWithByteLimit(resp, maxResponseBytes);
    return {
      ok: resp.ok,
      status: resp.status,
      contentType: resp.headers.get('content-type') || undefined,
      bodyText,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const isLoopback = isLoopbackTargetUrl(check.normalizedUrl);
    const friendlyError =
      isLoopback && /^(?:fetch failed|Failed to fetch|NetworkError|ECONNREFUSED)/i.test(rawMsg.trim())
        ? '本地桥接服务未连接（127.0.0.1 端口无响应）'
        : rawMsg;
    return {
      ok: false,
      status: 0,
      bodyText: '',
      error: friendlyError,
    };
  } finally {
    clearTimeout(timer);
  }
}

function clampNum(v: unknown, min: number, max: number): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
  return Math.max(min, Math.min(max, v));
}

function sanitizeThemeSpec(
  raw: Record<string, unknown>
): { ok: true; theme?: AuruneModThemeSpec } | { ok: false; error: string } {
  const baseEngineRaw = raw.baseEngine;
  const baseEngine: AuruneModThemeSpec['baseEngine'] =
    baseEngineRaw === 'canvas2d' || baseEngineRaw === 'dom_editorial' || baseEngineRaw === 'three_spatial'
      ? baseEngineRaw
      : undefined;

  let baseStageMode: BuiltinStageModeId | undefined;
  if (raw.baseStageMode !== undefined) {
    const candidate = String(raw.baseStageMode);
    if (!BUILTIN_ID_SET.has(candidate)) {
      return { ok: false, error: `无效的 baseStageMode: ${candidate}` };
    }
    baseStageMode = candidate as BuiltinStageModeId;
  }

  let accentColor: string | undefined;
  if (raw.accentColor !== undefined && raw.accentColor !== '') {
    const hex = String(raw.accentColor).trim();
    if (!VALID_HEX_COLOR_RE.test(hex)) {
      return { ok: false, error: 'accentColor 必须为 6 位十六进制色值（如 #e6c37a）' };
    }
    accentColor = hex;
  }

  const cssVariables: Record<string, string> = {};
  if (raw.cssVariables && typeof raw.cssVariables === 'object' && !Array.isArray(raw.cssVariables)) {
    const entries = Object.entries(raw.cssVariables as Record<string, unknown>);
    if (entries.length > 16) {
      return { ok: false, error: 'cssVariables 最多允许声明 16 个安全变量' };
    }
    for (const [k, v] of entries) {
      if (!k.startsWith('--mh-')) {
        return { ok: false, error: `cssVariables 键名必须以 --mh- 开头：${k}` };
      }
      const val = String(v ?? '').trim();
      if (!SAFE_CSS_VALUE_RE.test(val)) {
        return { ok: false, error: `cssVariables "${k}" 的值未通过安全校验` };
      }
      cssVariables[k] = val;
    }
  }

  const modeTuning: Partial<StageModeTuning> = {};
  if (raw.modeTuning && typeof raw.modeTuning === 'object' && !Array.isArray(raw.modeTuning)) {
    const t = raw.modeTuning as Record<string, unknown>;
    const intensity = clampNum(t.intensity, 0, 2.0);
    if (intensity !== undefined) modeTuning.intensity = intensity;
    const density = clampNum(t.density, 0, 2.0);
    if (density !== undefined) modeTuning.density = density;
    const glow = clampNum(t.glow, 0, 2.0);
    if (glow !== undefined) modeTuning.glow = glow;
    const speed = clampNum(t.speed, 0, 2.0);
    if (speed !== undefined) modeTuning.speed = speed;
    const blur = clampNum(t.blur, 0, 2.0);
    if (blur !== undefined) modeTuning.blur = blur;
    const fontScale = clampNum(t.fontScale, 0.6, 2.0);
    if (fontScale !== undefined) modeTuning.fontScale = fontScale;
  }

  if (!baseEngine && !baseStageMode && !accentColor && Object.keys(cssVariables).length === 0 && Object.keys(modeTuning).length === 0) {
    return { ok: true, theme: undefined };
  }

  return {
    ok: true,
    theme: {
      baseEngine: baseEngine ?? 'three_spatial',
      baseStageMode: baseStageMode ?? 'nebula_vortex',
      accentColor,
      cssVariables: Object.keys(cssVariables).length > 0 ? cssVariables : undefined,
      modeTuning: Object.keys(modeTuning).length > 0 ? modeTuning : undefined,
    },
  };
}

function sanitizeAudioPresets(
  rawList: unknown
): { ok: true; presets: AuruneModAudioPreset[] } | { ok: false; error: string } {
  if (!Array.isArray(rawList)) return { ok: true, presets: [] };
  if (rawList.length > 8) {
    return { ok: false, error: '单个 Mod 最多声明 8 个 AAE-2 声学预设' };
  }
  const presets: AuruneModAudioPreset[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'audioPresets 条目必须为对象' };
    }
    const o = item as Record<string, unknown>;
    const pid = String(o.id || '').trim().toLowerCase();
    if (!VALID_MOD_ID_RE.test(pid)) {
      return { ok: false, error: `audioPresets 预设 id 非法：${pid}` };
    }
    const name = String(o.name || '').trim().slice(0, 40);
    if (!name) {
      return { ok: false, error: `audioPresets 预设 "${pid}" 缺少名称` };
    }
    const p = (o.params && typeof o.params === 'object' ? o.params : {}) as Record<string, unknown>;
    const spatialRaw = String(o.spatialMode || 'bs2b_nearfield') as SpatialEngineMode;
    const spatialMode: SpatialEngineMode = VALID_SPATIAL_MODES.has(spatialRaw) ? spatialRaw : 'bs2b_nearfield';
    const accentRaw = o.accentColor ? String(o.accentColor).trim() : undefined;
    const accentColor = accentRaw && VALID_HEX_COLOR_RE.test(accentRaw) ? accentRaw : undefined;

    const voicingRaw =
      o.voicing && typeof o.voicing === 'object' && !Array.isArray(o.voicing)
        ? (o.voicing as Record<string, unknown>)
        : undefined;
    const voicing = voicingRaw
      ? {
          lowShelfDb: clampNum(voicingRaw.lowShelfDb, -6, 6),
          mudCutDb: clampNum(voicingRaw.mudCutDb, -6, 3),
          presenceDb: clampNum(voicingRaw.presenceDb, -5, 5),
          airShelfDb: clampNum(voicingRaw.airShelfDb, -5, 6),
          fatigueCutDb: clampNum(voicingRaw.fatigueCutDb, -6, 2),
        }
      : undefined;

    presets.push({
      id: pid,
      name,
      badge: o.badge ? String(o.badge).trim().slice(0, 14) : 'MOD EQ',
      subtitle: o.subtitle ? String(o.subtitle).trim().slice(0, 80) : undefined,
      accentColor,
      spatialMode,
      params: {
        bassBoost: clampNum(p.bassBoost, 0, 1) ?? 0.25,
        clarity: clampNum(p.clarity, 0, 1) ?? 0.3,
        stereoWidth: clampNum(p.stereoWidth, 0, 1) ?? 0.55,
        tubeWarmth: clampNum(p.tubeWarmth, 0, 1) ?? 0.2,
        crossfeed: clampNum(p.crossfeed, 0, 1) ?? 0.25,
        surroundReverb: clampNum(p.surroundReverb, 0, 1) ?? 0.15,
      },
      voicing,
    });
  }
  return { ok: true, presets };
}

function sanitizeSettingsSchema(
  rawList: unknown
): { ok: true; fields: ModSettingField[] } | { ok: false; error: string } {
  if (!Array.isArray(rawList)) return { ok: true, fields: [] };
  if (rawList.length > 20) {
    return { ok: false, error: 'settingsSchema 最多允许声明 20 个配置字段' };
  }
  const fields: ModSettingField[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'settingsSchema 条目必须为对象' };
    }
    const o = item as Record<string, unknown>;
    const key = String(o.key || '').trim();
    if (!/^[a-zA-Z0-9_.-]{1,40}$/.test(key)) {
      return { ok: false, error: `settingsSchema 字段键名非法：${key}` };
    }
    const label = String(o.label || key).trim().slice(0, 48);
    const type = o.type;
    if (type !== 'boolean' && type !== 'number' && type !== 'string' && type !== 'select' && type !== 'password') {
      return { ok: false, error: `settingsSchema "${key}" 类型不受支持：${String(type)}` };
    }
    let defaultValue: boolean | number | string = '';
    if (type === 'boolean') defaultValue = Boolean(o.defaultValue);
    else if (type === 'number') defaultValue = typeof o.defaultValue === 'number' && Number.isFinite(o.defaultValue) ? o.defaultValue : 0;
    else if (type === 'password') defaultValue = '';
    else defaultValue = String(o.defaultValue ?? '').slice(0, MAX_MOD_CONFIG_STRING_LEN);

    const options =
      type === 'select' && Array.isArray(o.options)
        ? o.options
            .slice(0, 24)
            .map((opt) => {
              const oo = opt && typeof opt === 'object' ? (opt as Record<string, unknown>) : {};
              return {
                label: String(oo.label ?? oo.value ?? '').trim().slice(0, 40),
                value: String(oo.value ?? '').trim().slice(0, 60),
              };
            })
            .filter((opt) => opt.value.length > 0)
        : undefined;

    fields.push({
      key,
      label,
      description: o.description ? String(o.description).trim().slice(0, 120) : undefined,
      type,
      defaultValue,
      min: typeof o.min === 'number' && Number.isFinite(o.min) ? o.min : undefined,
      max: typeof o.max === 'number' && Number.isFinite(o.max) ? o.max : undefined,
      step: typeof o.step === 'number' && Number.isFinite(o.step) && o.step > 0 ? o.step : undefined,
      options,
    });
  }
  return { ok: true, fields };
}

/**
 * Unified Schema v1 & v2 Aurune Mod Manifest Validator (shared across Desktop, Web, Android, and SDK CLI).
 * 100% backward-compatible with v1 `.melomod.json` manifests.
 */
export function validateAuruneModManifest(raw: unknown): AuruneModValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Mod 清单必须是有效的 JSON 对象' };
  }

  const obj = raw as Record<string, unknown>;
  const schemaVersion = obj.schemaVersion;
  if (schemaVersion !== 1 && schemaVersion !== 2) {
    return { valid: false, error: '不支持的 schemaVersion（仅支持 1 或 2）' };
  }

  // Separate inlineScript before scanning declarative fields for forbidden script snippets
  const rawInlineScript = typeof obj.inlineScript === 'string' ? obj.inlineScript : undefined;
  const manifestWithoutInline = rawInlineScript ? { ...obj, inlineScript: undefined } : obj;
  const serializedDeclarative = JSON.stringify(manifestWithoutInline);

  if (serializedDeclarative.length > MAX_MOD_MANIFEST_JSON_BYTES) {
    return { valid: false, error: 'Mod 清单 JSON 体积超过 128 KB 安全上限' };
  }
  if (FORBIDDEN_MANIFEST_SNIPPET_RE.test(serializedDeclarative)) {
    return { valid: false, error: '安全沙箱拦截：清单字段中检测到禁止的脚本、原型链或 CSS 外链注入' };
  }
  if (schemaVersion === 1 && rawInlineScript !== undefined) {
    return { valid: false, error: 'schemaVersion 1 仅允许纯声明式清单，脚本 Mod 请升级至 schemaVersion 2' };
  }
  if (rawInlineScript && rawInlineScript.length > MAX_MOD_SCRIPT_BYTES) {
    return { valid: false, error: '安全拦截：内联脚本体积超过 512 KB 上限' };
  }

  const id = String(obj.id || '').trim().toLowerCase();
  if (!VALID_MOD_ID_RE.test(id)) {
    return { valid: false, error: 'id 格式非法（仅允许 2–40 位小写字母/数字/连字符/下划线）' };
  }
  if (BUILTIN_ID_SET.has(id)) {
    return { valid: false, error: `id "${id}" 与内置舞台保留名冲突` };
  }

  const name = String(obj.name || '').trim().slice(0, 48);
  if (!name) {
    return { valid: false, error: '缺少 Mod 名称 (name)' };
  }
  const version = String(obj.version || '1.0.0').trim().slice(0, 24);
  const author = String(obj.author || 'Anonymous').trim().slice(0, 48);
  const description = obj.description ? String(obj.description).trim().slice(0, 200) : undefined;
  const badgeText = obj.badgeText ? String(obj.badgeText).trim().slice(0, 14) : 'MOD';
  const license = obj.license ? String(obj.license).trim().slice(0, 40) : undefined;

  let homepage: string | undefined;
  if (obj.homepage !== undefined && String(obj.homepage).trim() !== '') {
    const hp = String(obj.homepage).trim();
    if (!hp.startsWith('https://') || hp.length > 200) {
      return { valid: false, error: 'homepage 必须为合法的 https:// 链接' };
    }
    homepage = hp;
  }

  // Config key-values
  const config: Record<string, string | number | boolean> = {};
  if (obj.config && typeof obj.config === 'object' && !Array.isArray(obj.config)) {
    const entries = Object.entries(obj.config as Record<string, unknown>);
    if (entries.length > 24) {
      return { valid: false, error: 'config 最多允许声明 24 个配置项' };
    }
    for (const [ck, cv] of entries) {
      if (!/^[a-zA-Z0-9_.-]{1,40}$/.test(ck)) {
        return { valid: false, error: `config 键名非法：${ck}` };
      }
      if (typeof cv === 'boolean') config[ck] = cv;
      else if (typeof cv === 'number' && Number.isFinite(cv)) config[ck] = cv;
      else if (typeof cv === 'string' && cv.length <= MAX_MOD_CONFIG_STRING_LEN) config[ck] = cv;
      else return { valid: false, error: `config "${ck}" 仅允许布尔/数值/最长 ${MAX_MOD_CONFIG_STRING_LEN} 字符字符串` };
    }
  }

  // Capabilities (v1 + v2)
  const capabilities: MeloModCapabilityId[] = [];
  if (Array.isArray(obj.capabilities)) {
    for (const rawCap of obj.capabilities) {
      const cap = String(rawCap || '').trim() as MeloModCapabilityId;
      if (!VALID_CAPABILITIES.has(cap)) {
        return { valid: false, error: `包含未受支持的扩展能力声明：${cap}` };
      }
      if (!capabilities.includes(cap)) capabilities.push(cap);
    }
  }

  // Theme (supports both v1 top-level fields and v2 `theme` object)
  const themeSource =
    obj.theme && typeof obj.theme === 'object' && !Array.isArray(obj.theme)
      ? (obj.theme as Record<string, unknown>)
      : obj;
  const themeRes = sanitizeThemeSpec(themeSource);
  if (!themeRes.ok) return { valid: false, error: themeRes.error };

  // v1 fast-path (100% backward compatible)
  if (schemaVersion === 1) {
    const kind: MeloModKind = obj.kind === 'feature_mod' ? 'feature_mod' : 'stage_theme';
    if (capabilities.length === 0) {
      capabilities.push('stage_theme');
    }
    const categories: AuruneModCategory[] = kind === 'stage_theme' ? ['stage_theme'] : [];
    const settingsRes = sanitizeSettingsSchema(obj.settingsSchema);
    if (!settingsRes.ok) return { valid: false, error: settingsRes.error };
    for (const field of settingsRes.fields) {
      if (config[field.key] === undefined) {
        config[field.key] = field.defaultValue;
      }
    }
    return {
      valid: true,
      manifest: {
        schemaVersion: 1,
        id,
        name,
        version,
        author,
        description,
        kind,
        categories,
        capabilities,
        permissions: [],
        settingsSchema: settingsRes.fields.length > 0 ? settingsRes.fields : undefined,
        config: Object.keys(config).length > 0 ? config : undefined,
        baseEngine: themeRes.theme?.baseEngine ?? 'three_spatial',
        baseStageMode: themeRes.theme?.baseStageMode ?? 'nebula_vortex',
        accentColor: themeRes.theme?.accentColor,
        cssVariables: themeRes.theme?.cssVariables,
        modeTuning: themeRes.theme?.modeTuning,
        theme: themeRes.theme,
        badgeText,
      },
    };
  }

  // ---- Schema v2 Validation ----
  const rawApiVersion = obj.apiVersion === undefined ? '2.0' : String(obj.apiVersion).trim();
  if (!/^2\.\d+$/.test(rawApiVersion)) {
    return { valid: false, error: `不支持的 apiVersion：${String(obj.apiVersion)}（当前支持 2.x，如 "2.0" / "2.1"）` };
  }
  const apiVersion = rawApiVersion;

  let minHostVersion: string | undefined;
  if (obj.minHostVersion !== undefined && String(obj.minHostVersion).trim() !== '') {
    const mv = String(obj.minHostVersion).trim();
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(mv) || mv.length > 32) {
      return { valid: false, error: `minHostVersion 格式非法：${mv}` };
    }
    minHostVersion = mv;
  }

  const categories: AuruneModCategory[] = [];
  if (Array.isArray(obj.categories)) {
    for (const rawCat of obj.categories) {
      const cat = String(rawCat || '').trim() as AuruneModCategory;
      if (!VALID_CATEGORIES.has(cat)) {
        return { valid: false, error: `无效的 Mod 类别：${cat}` };
      }
      if (!categories.includes(cat)) categories.push(cat);
    }
  }
  if (categories.length === 0) {
    return { valid: false, error: 'schemaVersion 2 必须至少声明一个有效 categories 类别' };
  }

  const permissions: AuruneModPermission[] = [];
  if (Array.isArray(obj.permissions)) {
    for (const rawPerm of obj.permissions) {
      const perm = String(rawPerm || '').trim() as AuruneModPermission;
      if (!VALID_PERMISSIONS.has(perm)) {
        return { valid: false, error: `未知权限声明：${perm}` };
      }
      if (!permissions.includes(perm)) permissions.push(perm);
    }
  }

  const networkDomains: string[] = [];
  if (Array.isArray(obj.networkDomains)) {
    if (obj.networkDomains.length > 12) {
      return { valid: false, error: 'networkDomains 最多允许声明 12 个白名单域名' };
    }
    for (const rawDomain of obj.networkDomains) {
      const d = String(rawDomain || '').trim().toLowerCase();
      if (!isValidModNetworkDomain(d)) {
        return {
          valid: false,
          error: `安全拦截：networkDomains 包含非法域名、通配符或内网地址 "${d}"`,
        };
      }
      if (!networkDomains.includes(d)) networkDomains.push(d);
    }
  }
  if (permissions.includes('net:https') && networkDomains.length === 0) {
    return { valid: false, error: '声明 net:https 权限时必须在 networkDomains 中明确列出 HTTPS 域名白名单' };
  }

  const localBridgePorts: number[] = [];
  if (Array.isArray(obj.localBridgePorts)) {
    if (obj.localBridgePorts.length > 4) {
      return { valid: false, error: 'localBridgePorts 最多允许声明 4 个本机回环端口' };
    }
    for (const rawPort of obj.localBridgePorts) {
      const port = Number(rawPort);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        return {
          valid: false,
          error: `安全拦截：localBridgePorts 端口 "${String(rawPort)}" 必须为 1024–65535 整数`,
        };
      }
      if (!localBridgePorts.includes(port)) localBridgePorts.push(port);
    }
  }
  if (permissions.includes('net:loopback') && localBridgePorts.length === 0) {
    return {
      valid: false,
      error: '声明 net:loopback 权限时必须在 localBridgePorts 中明确列出允许访问的本机端口（如 [28419]）',
    };
  }

  let companionBridge: AuruneModCompanionBridgeSpec | undefined;
  if (obj.companionBridge !== undefined && obj.companionBridge !== null) {
    if (typeof obj.companionBridge !== 'object' || Array.isArray(obj.companionBridge)) {
      return { valid: false, error: 'companionBridge 必须为对象' };
    }
    const cb = obj.companionBridge as Record<string, unknown>;
    if (!permissions.includes('net:loopback')) {
      return { valid: false, error: '声明 companionBridge 时必须同时声明 net:loopback 权限与 localBridgePorts' };
    }
    if (cb.runtime !== 'python') {
      return { valid: false, error: '安全拦截：companionBridge.runtime 目前仅允许受控的 "python" 运行时' };
    }
    const script = String(cb.script || '').trim();
    if (!/^[a-zA-Z0-9_./-]{1,80}\.py$/.test(script) || script.startsWith('/') || script.includes('..')) {
      return { valid: false, error: `安全拦截：companionBridge.script 必须为归档内合法 .py 相对路径：${script}` };
    }
    const port = Number(cb.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535 || !localBridgePorts.includes(port)) {
      return {
        valid: false,
        error: `安全拦截：companionBridge.port (${String(cb.port)}) 必须包含在 localBridgePorts 白名单内`,
      };
    }
    let healthPath = '/api/health';
    if (cb.healthPath !== undefined && String(cb.healthPath).trim() !== '') {
      const hp = String(cb.healthPath).trim();
      if (!/^\/[a-zA-Z0-9_./-]{0,64}$/.test(hp) || hp.includes('..') || hp.startsWith('//')) {
        return { valid: false, error: `companionBridge.healthPath 非法：${hp}` };
      }
      healthPath = hp;
    }
    const pipPackages: string[] = [];
    // Strictly permit either bare PyPI package name OR exact PEP-440 pinned spec `pkg==1.2.3` (NEVER URLs, flags, git refs, or shell tokens)
    const SAFE_PIP_SPEC_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,48}(?:==[0-9]+(?:\.[0-9A-Za-z]+){0,4})?$/;
    if (Array.isArray(cb.pipPackages)) {
      if (cb.pipPackages.length > 4) {
        return { valid: false, error: 'companionBridge.pipPackages 最多允许声明 4 个依赖包' };
      }
      for (const rawPkg of cb.pipPackages) {
        const pkg = String(rawPkg || '').trim();
        if (!SAFE_PIP_SPEC_RE.test(pkg) || pkg.includes('..')) {
          return { valid: false, error: `安全拦截：非法 pip 依赖声明 "${pkg}"（仅允许包名或精确 == 版本锁定）` };
        }
        if (!pipPackages.includes(pkg)) pipPackages.push(pkg);
      }
    }
    let importCheckModule: string | undefined;
    if (cb.importCheckModule !== undefined && String(cb.importCheckModule).trim() !== '') {
      const modName = String(cb.importCheckModule).trim();
      if (!/^[a-zA-Z_][a-zA-Z0-9_.]{0,48}$/.test(modName)) {
        return { valid: false, error: `安全拦截：非法 importCheckModule "${modName}"` };
      }
      importCheckModule = modName;
    }
    let pythonVersionRange: string | undefined;
    if (cb.pythonVersionRange !== undefined && String(cb.pythonVersionRange).trim() !== '') {
      const pvr = String(cb.pythonVersionRange).trim();
      if (!/^>=3\.\d{1,2}(?:,<3\.\d{1,2})?$/.test(pvr)) {
        return { valid: false, error: `安全拦截：非法 pythonVersionRange "${pvr}"（示例：>=3.9,<3.14）` };
      }
      pythonVersionRange = pvr;
    }
    let dependencyLockSha256: string | undefined;
    if (cb.dependencyLockSha256 !== undefined && String(cb.dependencyLockSha256).trim() !== '') {
      const lockHash = String(cb.dependencyLockSha256).trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(lockHash)) {
        return { valid: false, error: `安全拦截：dependencyLockSha256 必须为 64 位 SHA-256 十六进制字符串` };
      }
      dependencyLockSha256 = lockHash;
    }
    const displayName =
      cb.displayName !== undefined && String(cb.displayName).trim()
        ? String(cb.displayName).trim().slice(0, 64)
        : undefined;
    companionBridge = {
      runtime: 'python',
      script,
      port,
      healthPath,
      pipPackages: pipPackages.length > 0 ? pipPackages : undefined,
      importCheckModule,
      autoInstallDeps: cb.autoInstallDeps !== false,
      displayName,
      pythonVersionRange,
      dependencyLockSha256,
      allowExternalManualBridge: cb.allowExternalManualBridge === true ? true : undefined,
    };
  }

  let entry: string | undefined;
  if (obj.entry !== undefined && String(obj.entry).trim() !== '') {
    const e = String(obj.entry).trim();
    if (!/^[a-zA-Z0-9_./-]{1,80}\.m?js$/.test(e) || e.startsWith('/') || e.includes('..')) {
      return { valid: false, error: `entry 脚本路径非法：${e}` };
    }
    entry = e;
  }

  const slots: AuruneModSlotDeclaration[] = [];
  if (Array.isArray(obj.slots)) {
    if (obj.slots.length > 8) {
      return { valid: false, error: '单个 Mod 最多声明 8 个 UI 插槽' };
    }
    for (const rawSlot of obj.slots) {
      if (!rawSlot || typeof rawSlot !== 'object' || Array.isArray(rawSlot)) {
        return { valid: false, error: 'slots 条目必须为对象' };
      }
      const so = rawSlot as Record<string, unknown>;
      const slot = String(so.slot || '').trim() as AuruneModSlotId;
      if (!VALID_SLOTS.has(slot)) {
        return { valid: false, error: `不支持的 UI 插槽名：${slot}` };
      }
      const sid = String(so.id || `${id}_${slot.replace('.', '_')}`).trim().toLowerCase();
      if (!VALID_MOD_ID_RE.test(sid)) {
        return { valid: false, error: `UI 插槽 id 非法：${sid}` };
      }
      const title = String(so.title || name).trim().slice(0, 32);
      const iconRaw = so.icon ? (String(so.icon).trim() as ModIconName) : undefined;
      const icon = iconRaw && VALID_ICONS.has(iconRaw) ? iconRaw : 'puzzle';
      slots.push({
        slot,
        id: sid,
        title,
        icon,
        order: clampNum(so.order, -100, 100) ?? 0,
      });
    }
  }

  const commands: AuruneModCommandDeclaration[] = [];
  if (Array.isArray(obj.commands)) {
    if (obj.commands.length > 12) {
      return { valid: false, error: '单个 Mod 最多声明 12 个命令面板动作' };
    }
    for (const rawCmd of obj.commands) {
      if (!rawCmd || typeof rawCmd !== 'object' || Array.isArray(rawCmd)) {
        return { valid: false, error: 'commands 条目必须为对象' };
      }
      const co = rawCmd as Record<string, unknown>;
      const cid = String(co.id || '').trim();
      if (!/^[a-zA-Z0-9_.:-]{1,48}$/.test(cid)) {
        return { valid: false, error: `commands 动作 id 非法：${cid}` };
      }
      const title = String(co.title || '').trim().slice(0, 48);
      if (!title) {
        return { valid: false, error: `commands "${cid}" 缺少标题` };
      }
      const subtitle = co.subtitle ? String(co.subtitle).trim().slice(0, 80) : undefined;
      const iconRaw = co.icon ? (String(co.icon).trim() as ModIconName) : undefined;
      const icon = iconRaw && VALID_ICONS.has(iconRaw) ? iconRaw : 'puzzle';
      commands.push({ id: cid, title, subtitle, icon });
    }
  }

  const fxRes = sanitizeAudioPresets(obj.audioPresets);
  if (!fxRes.ok) return { valid: false, error: fxRes.error };

  const settingsRes = sanitizeSettingsSchema(obj.settingsSchema);
  if (!settingsRes.ok) return { valid: false, error: settingsRes.error };

  // Populate default config values from settingsSchema if not explicitly set
  for (const field of settingsRes.fields) {
    if (config[field.key] === undefined) {
      config[field.key] = field.defaultValue;
    }
  }

  // Derive capabilities from categories if not explicitly provided
  for (const cat of categories) {
    if (!capabilities.includes(cat)) {
      capabilities.push(cat);
    }
  }

  const kind: MeloModKind =
    categories.length === 1 && categories[0] === 'stage_theme' ? 'stage_theme' : 'universal_mod';

  return {
    valid: true,
    manifest: {
      schemaVersion: 2,
      apiVersion,
      minHostVersion,
      id,
      name,
      version,
      author,
      description,
      homepage,
      license,
      kind,
      categories,
      capabilities,
      permissions,
      networkDomains: networkDomains.length > 0 ? networkDomains : undefined,
      localBridgePorts: localBridgePorts.length > 0 ? localBridgePorts : undefined,
      companionBridge,
      entry,
      inlineScript: rawInlineScript,
      slots: slots.length > 0 ? slots : undefined,
      commands: commands.length > 0 ? commands : undefined,
      theme: themeRes.theme,
      audioPresets: fxRes.presets.length > 0 ? fxRes.presets : undefined,
      settingsSchema: settingsRes.fields.length > 0 ? settingsRes.fields : undefined,
      config: Object.keys(config).length > 0 ? config : undefined,
      baseEngine: themeRes.theme?.baseEngine,
      baseStageMode: themeRes.theme?.baseStageMode,
      accentColor: themeRes.theme?.accentColor,
      cssVariables: themeRes.theme?.cssVariables,
      modeTuning: themeRes.theme?.modeTuning,
      badgeText,
    },
  };
}

export interface ModUiSanitizeContext {
  permissions?: readonly AuruneModPermission[];
  localBridgePorts?: readonly number[];
}

/**
 * Recursively sanitizes a ModUiNode tree coming from a sandboxed Worker before React renders it.
 * Enforces max depth (8), max total nodes (160), safe strings, and whitelisted node types.
 */
export function sanitizeModUiNode(
  raw: unknown,
  depth = 0,
  counter = { count: 0 },
  uiContext?: ModUiSanitizeContext
): ModUiNode | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (depth > 8 || counter.count >= 160) return null;
  counter.count += 1;

  const o = raw as Record<string, unknown>;
  const type = String(o.type || '');

  const str = (v: unknown, maxLen = 200): string => String(v ?? '').slice(0, maxLen);
  const optStr = (v: unknown, maxLen = 120): string | undefined =>
    v !== undefined && v !== null && String(v).trim() !== '' ? String(v).slice(0, maxLen) : undefined;
  const safeChildren = (arr: unknown): ModUiNode[] => {
    if (!Array.isArray(arr)) return [];
    const out: ModUiNode[] = [];
    for (const c of arr.slice(0, 40)) {
      const clean = sanitizeModUiNode(c, depth + 1, counter, uiContext);
      if (clean) out.push(clean);
    }
    return out;
  };

  switch (type) {
    case 'card':
      return {
        type: 'card',
        title: optStr(o.title, 64),
        subtitle: optStr(o.subtitle, 120),
        badge: optStr(o.badge, 24),
        glass: o.glass === 'popover' || o.glass === 'subtle' ? o.glass : 'surface',
        children: safeChildren(o.children),
      };
    case 'stack':
      return {
        type: 'stack',
        direction: o.direction === 'horizontal' ? 'horizontal' : 'vertical',
        gap: clampNum(o.gap, 0, 32) ?? 8,
        align:
          o.align === 'start' || o.align === 'center' || o.align === 'end' || o.align === 'stretch'
            ? o.align
            : undefined,
        justify: o.justify === 'start' || o.justify === 'between' || o.justify === 'end' ? o.justify : undefined,
        wrap: Boolean(o.wrap),
        children: safeChildren(o.children),
      };
    case 'grid': {
      const cols = o.columns === 1 || o.columns === 2 || o.columns === 3 || o.columns === 4 ? o.columns : 2;
      return {
        type: 'grid',
        columns: cols,
        gap: clampNum(o.gap, 0, 24) ?? 8,
        children: safeChildren(o.children),
      };
    }
    case 'text':
      return {
        type: 'text',
        value: str(o.value, 600),
        variant:
          o.variant === 'title' || o.variant === 'muted' || o.variant === 'accent' || o.variant === 'mono'
            ? o.variant
            : 'body',
        align: o.align === 'center' || o.align === 'right' ? o.align : 'left',
      };
    case 'badge':
      return {
        type: 'badge',
        label: str(o.label, 64),
        tone: o.tone === 'success' || o.tone === 'warn' || o.tone === 'neutral' ? o.tone : 'accent',
      };
    case 'stat':
      return {
        type: 'stat',
        label: str(o.label, 40),
        value: str(o.value, 48),
        hint: optStr(o.hint, 64),
      };
    case 'button': {
      const actionId = str(o.actionId, 64).trim();
      if (!actionId) return null;
      const iconRaw = optStr(o.icon, 24) as ModIconName | undefined;
      return {
        type: 'button',
        label: str(o.label, 48),
        actionId,
        payload: o.payload,
        variant:
          o.variant === 'gold' || o.variant === 'active' || o.variant === 'ghost' ? o.variant : 'default',
        icon: iconRaw && VALID_ICONS.has(iconRaw) ? iconRaw : undefined,
        disabled: Boolean(o.disabled),
        size: o.size === 'sm' ? 'sm' : 'md',
      };
    }
    case 'toggle': {
      const actionId = str(o.actionId, 64).trim();
      if (!actionId) return null;
      return {
        type: 'toggle',
        label: str(o.label, 64),
        description: optStr(o.description, 120),
        checked: Boolean(o.checked),
        actionId,
      };
    }
    case 'slider': {
      const actionId = str(o.actionId, 64).trim();
      if (!actionId) return null;
      const min = clampNum(o.min, -10000, 10000) ?? 0;
      const max = clampNum(o.max, min + 0.001, 100000) ?? 100;
      const value = clampNum(o.value, min, max) ?? min;
      return {
        type: 'slider',
        label: str(o.label, 64),
        min,
        max,
        step: clampNum(o.step, 0.001, max - min) ?? 1,
        value,
        unit: optStr(o.unit, 12),
        actionId,
      };
    }
    case 'select': {
      const actionId = str(o.actionId, 64).trim();
      if (!actionId) return null;
      const options = Array.isArray(o.options)
        ? o.options
            .slice(0, 32)
            .map((opt) => {
              const oo = opt && typeof opt === 'object' ? (opt as Record<string, unknown>) : {};
              return { label: str(oo.label ?? oo.value, 48), value: str(oo.value, 64) };
            })
            .filter((opt) => opt.value.length > 0)
        : [];
      return {
        type: 'select',
        label: str(o.label, 64),
        value: str(o.value, 64),
        options,
        actionId,
      };
    }
    case 'input': {
      const actionId = str(o.actionId, 64).trim();
      if (!actionId) return null;
      return {
        type: 'input',
        label: optStr(o.label, 48),
        value: str(o.value, 240),
        placeholder: optStr(o.placeholder, 80),
        actionId,
        submitActionId: optStr(o.submitActionId, 64),
      };
    }
    case 'progress': {
      const max = clampNum(o.max, 0.001, 100000) ?? 100;
      const value = clampNum(o.value, 0, max) ?? 0;
      return {
        type: 'progress',
        value,
        max,
        label: optStr(o.label, 64),
      };
    }
    case 'list': {
      const items = Array.isArray(o.items)
        ? o.items.slice(0, 50).map((it, idx) => {
            const io = it && typeof it === 'object' ? (it as Record<string, unknown>) : {};
            let thumbnailUrl: string | undefined;
            if (typeof io.thumbnailUrl === 'string' && io.thumbnailUrl.trim()) {
              const imgCheck = isAllowedModImageUrl(
                io.thumbnailUrl,
                uiContext?.permissions,
                uiContext?.localBridgePorts
              );
              if (imgCheck.allowed && imgCheck.normalizedUrl) {
                thumbnailUrl = imgCheck.normalizedUrl;
              }
            }
            const rawActions = Array.isArray(io.actions) ? io.actions.slice(0, 3) : [];
            const actions = rawActions
              .map((act, aIdx) => {
                const ao = act && typeof act === 'object' ? (act as Record<string, unknown>) : {};
                const actId = str(ao.actionId, 64).trim();
                if (!actId) return null;
                const iconRaw = optStr(ao.icon, 24) as ModIconName | undefined;
                return {
                  id: optStr(ao.id, 48) ?? `act_${aIdx}`,
                  label: str(ao.label, 28),
                  actionId: actId,
                  payload: ao.payload,
                  variant: (ao.variant === 'gold' || ao.variant === 'active' || ao.variant === 'ghost'
                    ? ao.variant
                    : 'default') as 'gold' | 'active' | 'ghost' | 'default',
                  icon: iconRaw && VALID_ICONS.has(iconRaw) ? iconRaw : undefined,
                };
              })
              .filter((a): a is NonNullable<typeof a> => a !== null);

            return {
              id: str(io.id || `item_${idx}`, 64),
              title: str(io.title, 80),
              subtitle: optStr(io.subtitle, 100),
              badge: optStr(io.badge, 32),
              thumbnailUrl,
              actionId: optStr(io.actionId, 64),
              payload: io.payload,
              actions: actions.length > 0 ? actions : undefined,
            };
          })
        : [];
      return {
        type: 'list',
        emptyText: optStr(o.emptyText, 80),
        items,
      };
    }
    case 'image': {
      const imgCheck = isAllowedModImageUrl(
        String(o.src || ''),
        uiContext?.permissions,
        uiContext?.localBridgePorts
      );
      if (!imgCheck.allowed || !imgCheck.normalizedUrl) return null;
      return {
        type: 'image',
        src: imgCheck.normalizedUrl,
        alt: optStr(o.alt, 80),
        width: clampNum(o.width, 16, 1200),
        height: clampNum(o.height, 16, 800),
        radius: clampNum(o.radius, 0, 999),
        fit: o.fit === 'contain' ? 'contain' : 'cover',
      };
    }
    case 'link': {
      const linkCheck = isAllowedModLinkUrl(String(o.url || ''));
      if (!linkCheck.allowed || !linkCheck.normalizedUrl) return null;
      const label = str(o.label, 80).trim();
      if (!label) return null;
      return {
        type: 'link',
        label,
        url: linkCheck.normalizedUrl,
        variant: o.variant === 'accent' || o.variant === 'muted' ? o.variant : 'default',
      };
    }
    case 'tabs': {
      const actionId = str(o.actionId, 64).trim();
      if (!actionId) return null;
      const tabs = Array.isArray(o.tabs)
        ? o.tabs
            .slice(0, 12)
            .map((tb) => {
              const to = tb && typeof tb === 'object' ? (tb as Record<string, unknown>) : {};
              const tid = str(to.id, 48).trim();
              const label = str(to.label, 32).trim();
              if (!tid || !label) return null;
              return {
                id: tid,
                label,
                badge: optStr(to.badge, 16),
              };
            })
            .filter((t): t is NonNullable<typeof t> => t !== null)
        : [];
      if (tabs.length === 0) return null;
      const activeId = str(o.activeId, 48).trim() || tabs[0].id;
      return {
        type: 'tabs',
        activeId,
        actionId,
        tabs,
      };
    }
    case 'divider':
      return { type: 'divider' };
    case 'canvas_2d': {
      const cmds: ModCanvasCommand[] = [];
      if (Array.isArray(o.commands)) {
        for (const rawCmd of o.commands.slice(0, 120)) {
          if (!rawCmd || typeof rawCmd !== 'object') continue;
          const co = rawCmd as Record<string, unknown>;
          const op = String(co.op || '');
          const safeColor = (c: unknown): string | undefined => {
            const s = typeof c === 'string' ? c.trim() : '';
            if (!s) return undefined;
            if (s === 'accent' || s === 'accent-soft' || s === 'text' || s === 'muted') return s;
            return SAFE_CSS_VALUE_RE.test(s) ? s : undefined;
          };
          if (op === 'clear') cmds.push({ op: 'clear' });
          else if (op === 'rect') {
            cmds.push({
              op: 'rect',
              x: clampNum(co.x, -2000, 4000) ?? 0,
              y: clampNum(co.y, -2000, 4000) ?? 0,
              w: clampNum(co.w, 0, 4000) ?? 10,
              h: clampNum(co.h, 0, 4000) ?? 10,
              r: clampNum(co.r, 0, 200),
              fill: safeColor(co.fill),
              stroke: safeColor(co.stroke),
              alpha: clampNum(co.alpha, 0, 1),
            });
          } else if (op === 'circle') {
            cmds.push({
              op: 'circle',
              x: clampNum(co.x, -2000, 4000) ?? 0,
              y: clampNum(co.y, -2000, 4000) ?? 0,
              r: clampNum(co.r, 0, 2000) ?? 5,
              fill: safeColor(co.fill),
              stroke: safeColor(co.stroke),
              alpha: clampNum(co.alpha, 0, 1),
            });
          } else if (op === 'line') {
            cmds.push({
              op: 'line',
              x1: clampNum(co.x1, -2000, 4000) ?? 0,
              y1: clampNum(co.y1, -2000, 4000) ?? 0,
              x2: clampNum(co.x2, -2000, 4000) ?? 0,
              y2: clampNum(co.y2, -2000, 4000) ?? 0,
              stroke: safeColor(co.stroke),
              width: clampNum(co.width, 0.5, 24),
              alpha: clampNum(co.alpha, 0, 1),
            });
          } else if (op === 'text') {
            cmds.push({
              op: 'text',
              x: clampNum(co.x, -2000, 4000) ?? 0,
              y: clampNum(co.y, -2000, 4000) ?? 0,
              text: str(co.text, 120),
              fill: safeColor(co.fill),
              size: clampNum(co.size, 8, 96),
              align: co.align === 'center' || co.align === 'right' ? co.align : 'left',
              alpha: clampNum(co.alpha, 0, 1),
            });
          } else if (op === 'bars' && Array.isArray(co.values)) {
            cmds.push({
              op: 'bars',
              x: clampNum(co.x, -2000, 4000) ?? 0,
              y: clampNum(co.y, -2000, 4000) ?? 0,
              w: clampNum(co.w, 10, 4000) ?? 200,
              h: clampNum(co.h, 10, 2000) ?? 60,
              values: co.values.slice(0, 64).map((v) => clampNum(v, 0, 1) ?? 0),
              fill: safeColor(co.fill),
              gap: clampNum(co.gap, 0, 20),
              radius: clampNum(co.radius, 0, 20),
            });
          }
        }
      }
      return {
        type: 'canvas_2d',
        width: clampNum(o.width, 60, 1920),
        height: clampNum(o.height, 40, 640) ?? 120,
        commands: cmds,
      };
    }
    default:
      return null;
  }
}
