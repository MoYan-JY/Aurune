// SPDX-License-Identifier: GPL-3.0-only

import {
  isAllowedModFetchUrl,
  isAllowedModStreamUrl,
  sanitizeModUiNode,
  type AuruneModAudioPreset,
  type AuruneModPermission,
  type AuruneModSlotId,
  type MeloModItem,
  type ModLyricSearchQuery,
  type ModLyricSearchResult,
  type ModNetFetchRequest,
  type ModNetFetchResponse,
  type ModRuntimeStatus,
  type ModSourceTrackCandidate,
  type ModUiNode,
} from '@meloharbor/shared';
import { buildModWorkerBootstrapSource } from './worker-bootstrap.js';

export interface ModWorkerLike {
  postMessage(message: unknown): void;
  terminate(): void;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: { message?: string }) => void) | null;
}

export type ModWorkerFactory = (modId: string, bootstrapSource: string) => ModWorkerLike;

export interface ModHostPlayerSnapshot {
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  volume: number;
  track: {
    trackId: string;
    title: string;
    artist: string;
    album: string;
    source: string;
    durationMs: number;
  } | null;
}

export interface ModHostAdapter {
  getBundle: (modId: string) => Promise<{ ok: boolean; scriptCode?: string | null; error?: string }>;
  getPlayerState: () => ModHostPlayerSnapshot;
  controlPlayer: (command: string, value?: number) => Promise<void> | void;
  searchLibrary: (keyword: string) => Promise<Array<{ trackId: string; title: string; artist: string; album: string }>>;
  getPlaylists: () => Promise<Array<{ id: string; name: string; trackCount: number }>>;
  importExternalTracks?: (
    playlistName: string,
    tracks: ModSourceTrackCandidate[],
    modId?: string
  ) => Promise<{ imported: number }>;
  applyModAudioPreset?: (modId: string, preset: AuruneModAudioPreset) => Promise<void> | void;
  showToast: (message: string, tone: 'info' | 'success' | 'warn') => void;
  storageGet: (modId: string, key: string) => Promise<unknown>;
  storageSet: (modId: string, key: string, value: unknown) => Promise<{ ok: boolean; error?: string }>;
  netFetch: (modId: string, req: ModNetFetchRequest) => Promise<ModNetFetchResponse>;
  /** Set to false on App Store / strict store builds to restrict execution to pure declarative Mods only */
  allowScriptMods?: boolean;
}

export interface ModSlotRenderEntry {
  modId: string;
  modName: string;
  slotId: AuruneModSlotId;
  title: string;
  node: ModUiNode;
  updatedAt: number;
}

export interface ModRegisteredAudioPreset {
  modId: string;
  modName: string;
  fullPresetId: string;
  preset: AuruneModAudioPreset;
}

export interface ModRuntimeSnapshot {
  safeMode: boolean;
  statuses: Record<string, ModRuntimeStatus>;
  slots: Record<AuruneModSlotId, ModSlotRenderEntry[]>;
  audioPresets: ModRegisteredAudioPreset[];
  navPages: Array<{ modId: string; modName: string; slotId: string; title: string; icon?: string }>;
  sourceProviders: Array<{ modId: string; modName: string }>;
  lyricProviders: Array<{ modId: string; modName: string }>;
}

interface ActiveWorkerSession {
  mod: MeloModItem;
  worker: ModWorkerLike;
  blobUrl?: string;
  permissions: Set<AuruneModPermission>;
  rpcSeq: number;
  pending: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>;
  errorCount: number;
  lastError: string | null;
  state: 'idle' | 'running' | 'error' | 'disabled';
  /** Per-Mod sliding-window rate limiters (anti Render-DoS & toast flood) */
  rpcWindowStartMs: number;
  rpcWindowTotal: number;
  uiUpdateWindowCount: number;
  toastWindowCount: number;
}

const ALL_SLOTS: AuruneModSlotId[] = [
  'home.widget',
  'player.tools',
  'track.context_menu',
  'nav.page',
  'lyric.tab',
  'settings.section',
  'stage.canvas',
];

const MAX_CONSECUTIVE_ERRORS = 3;
const DEFAULT_RPC_TIMEOUT_MS = 5000;
const MAX_RPC_PER_SECOND = 80;
const MAX_UI_UPDATES_PER_SECOND = 25;
const MAX_TOASTS_PER_SECOND = 2;

function createBrowserWorker(modId: string, bootstrapSource: string): { worker: ModWorkerLike; blobUrl: string } {
  const blob = new Blob([bootstrapSource], { type: 'application/javascript' });
  const blobUrl = URL.createObjectURL(blob);
  const worker = new Worker(blobUrl, { name: `aurune-mod:${modId}` });
  return { worker: worker as unknown as ModWorkerLike, blobUrl };
}

/**
 * Cross-platform Aurune Mod Framework v2 Runtime Manager.
 * Runs identically in Electron Desktop, Web PWA, and Android Capacitor WebView.
 */
export class AuruneModRuntimeManager {
  private readonly host: ModHostAdapter;
  private readonly workerFactory?: ModWorkerFactory;
  private readonly rpcTimeoutMs: number;

  private safeMode = false;
  private activeMods: MeloModItem[] = [];
  private sessions = new Map<string, ActiveWorkerSession>();
  private slotEntries = new Map<string, ModSlotRenderEntry>(); // key: `${modId}::${slotId}`
  private audioPresets = new Map<string, ModRegisteredAudioPreset>(); // key: `${modId}:${preset.id}`
  private declarativeStatuses = new Map<string, ModRuntimeStatus>();
  private listeners = new Set<() => void>();
  private cachedSnapshot: ModRuntimeSnapshot | null = null;
  private syncChain: Promise<void> = Promise.resolve();

  constructor(
    host: ModHostAdapter,
    options?: {
      workerFactory?: ModWorkerFactory;
      rpcTimeoutMs?: number;
    }
  ) {
    this.host = host;
    this.workerFactory = options?.workerFactory;
    this.rpcTimeoutMs = options?.rpcTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    this.cachedSnapshot = null;
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // isolate subscriber errors
      }
    }
  }

  public getSnapshot(): ModRuntimeSnapshot {
    if (this.cachedSnapshot) return this.cachedSnapshot;

    const slots: Record<AuruneModSlotId, ModSlotRenderEntry[]> = {
      'home.widget': [],
      'player.tools': [],
      'track.context_menu': [],
      'nav.page': [],
      'lyric.tab': [],
      'settings.section': [],
      'stage.canvas': [],
    };
    for (const entry of this.slotEntries.values()) {
      if (slots[entry.slotId]) {
        slots[entry.slotId].push(entry);
      }
    }

    const statuses: Record<string, ModRuntimeStatus> = {};
    for (const [id, st] of this.declarativeStatuses.entries()) {
      statuses[id] = st;
    }
    for (const [id, sess] of this.sessions.entries()) {
      const activeSlots: AuruneModSlotId[] = [];
      for (const s of ALL_SLOTS) {
        if (this.slotEntries.has(`${id}::${s}`)) activeSlots.push(s);
      }
      statuses[id] = {
        modId: id,
        state: sess.state,
        errorCount: sess.errorCount,
        lastError: sess.lastError,
        activeSlots,
      };
    }

    const navPages: ModRuntimeSnapshot['navPages'] = [];
    const sourceProviders: ModRuntimeSnapshot['sourceProviders'] = [];
    const lyricProviders: ModRuntimeSnapshot['lyricProviders'] = [];

    if (!this.safeMode) {
      for (const mod of this.activeMods) {
        if (!mod.enabled) continue;
        const cats = mod.manifest.categories ?? [];
        const sess = this.sessions.get(mod.id);
        const isAlive = !mod.hasScript || (sess && sess.state === 'running');
        if (!isAlive) continue;

        for (const decl of mod.manifest.slots ?? []) {
          if (decl.slot === 'nav.page') {
            navPages.push({
              modId: mod.id,
              modName: mod.manifest.name,
              slotId: decl.id,
              title: decl.title,
              icon: decl.icon,
            });
          }
        }
        if (cats.includes('source_provider') && mod.hasScript) {
          sourceProviders.push({ modId: mod.id, modName: mod.manifest.name });
        }
        if (cats.includes('lyric_extension') && mod.hasScript && (mod.manifest.permissions ?? []).includes('lyrics:provide')) {
          lyricProviders.push({ modId: mod.id, modName: mod.manifest.name });
        }
      }
    }

    this.cachedSnapshot = {
      safeMode: this.safeMode,
      statuses,
      slots,
      audioPresets: [...this.audioPresets.values()],
      navPages,
      sourceProviders,
      lyricProviders,
    };
    return this.cachedSnapshot;
  }

  /**
   * Synchronizes the runtime with the latest Mod registry list & Safe Mode flag.
   * Serialized via an internal promise queue so rapid disable/enable toggles never race.
   * Immediately deactivates & terminates all Workers and clears all registries if `safeMode` is true.
   */
  public syncMods(mods: MeloModItem[], safeMode: boolean): Promise<void> {
    const run = this.syncChain.then(() => this.syncModsInternal(mods, safeMode));
    this.syncChain = run.catch(() => undefined);
    return run;
  }

  private async syncModsInternal(mods: MeloModItem[], safeMode: boolean): Promise<void> {
    this.safeMode = safeMode;
    this.activeMods = mods;

    if (safeMode) {
      await this.terminateAllGracefully();
      this.notify();
      return;
    }

    const desiredIds = new Set(mods.filter((m) => m.enabled).map((m) => m.id));

    // 1. Gracefully deactivate then terminate disabled or removed Mods
    for (const [id] of [...this.sessions.entries()]) {
      if (!desiredIds.has(id)) {
        await this.deactivateAndTerminateMod(id);
      }
    }
    for (const [key] of [...this.slotEntries.entries()]) {
      const modId = key.split('::')[0];
      if (!desiredIds.has(modId)) this.slotEntries.delete(key);
    }
    for (const [key, preset] of [...this.audioPresets.entries()]) {
      if (!desiredIds.has(preset.modId)) this.audioPresets.delete(key);
    }
    this.declarativeStatuses.clear();

    // 2. Register declarative capabilities & start script Workers
    const allowScripts = this.host.allowScriptMods !== false;

    for (const mod of mods) {
      if (!mod.enabled) {
        this.declarativeStatuses.set(mod.id, {
          modId: mod.id,
          state: 'disabled',
          errorCount: 0,
          lastError: null,
          activeSlots: [],
        });
        continue;
      }

      // Register declarative AAE-2 audio presets immediately (zero Worker overhead)
      if (Array.isArray(mod.manifest.audioPresets)) {
        for (const preset of mod.manifest.audioPresets) {
          const fullPresetId = `mod:${mod.id}:${preset.id}`;
          this.audioPresets.set(fullPresetId, {
            modId: mod.id,
            modName: mod.manifest.name,
            fullPresetId,
            preset,
          });
        }
      }

      const needsScript = Boolean(mod.hasScript || mod.manifest.entry || mod.manifest.inlineScript);
      if (!needsScript) {
        this.declarativeStatuses.set(mod.id, {
          modId: mod.id,
          state: 'running',
          errorCount: 0,
          lastError: null,
          activeSlots: [],
        });
        continue;
      }

      if (!allowScripts) {
        this.declarativeStatuses.set(mod.id, {
          modId: mod.id,
          state: 'disabled',
          errorCount: 0,
          lastError: '当前商店合规版本仅允许纯声明式 Mod，已跳过动态脚本加载',
          activeSlots: [],
        });
        continue;
      }

      // Already running? Push updated config if needed
      const existing = this.sessions.get(mod.id);
      if (existing && existing.state === 'running') {
        existing.mod = mod;
        existing.worker.postMessage({
          kind: 'host:event',
          event: 'config:changed',
          payload: mod.manifest.config ?? {},
        });
        continue;
      }

      await this.startScriptMod(mod);
    }

    this.notify();
  }

  private async startScriptMod(mod: MeloModItem): Promise<void> {
    this.terminateMod(mod.id);

    let scriptCode = mod.manifest.inlineScript ?? null;
    if (!scriptCode) {
      const bundle = await this.host.getBundle(mod.id);
      if (!bundle.ok || !bundle.scriptCode) {
        this.declarativeStatuses.set(mod.id, {
          modId: mod.id,
          state: 'error',
          errorCount: 1,
          lastError: bundle.error || '无法加载 Mod 沙箱脚本代码',
          activeSlots: [],
        });
        return;
      }
      scriptCode = bundle.scriptCode;
    }

    const bootstrap = buildModWorkerBootstrapSource(mod.id, scriptCode);
    let worker: ModWorkerLike;
    let blobUrl: string | undefined;
    try {
      if (this.workerFactory) {
        worker = this.workerFactory(mod.id, bootstrap);
      } else if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
        const created = createBrowserWorker(mod.id, bootstrap);
        worker = created.worker;
        blobUrl = created.blobUrl;
      } else {
        this.declarativeStatuses.set(mod.id, {
          modId: mod.id,
          state: 'error',
          errorCount: 1,
          lastError: '当前运行环境不支持 Web Worker 沙箱',
          activeSlots: [],
        });
        return;
      }
    } catch (err) {
      this.declarativeStatuses.set(mod.id, {
        modId: mod.id,
        state: 'error',
        errorCount: 1,
        lastError: `启动沙箱失败：${(err as Error).message}`,
        activeSlots: [],
      });
      return;
    }

    const granted = mod.grantedPermissions ?? mod.manifest.permissions ?? [];
    const session: ActiveWorkerSession = {
      mod,
      worker,
      blobUrl,
      permissions: new Set<AuruneModPermission>(granted),
      rpcSeq: 1,
      pending: new Map(),
      errorCount: 0,
      lastError: null,
      state: 'idle',
      rpcWindowStartMs: Date.now(),
      rpcWindowTotal: 0,
      uiUpdateWindowCount: 0,
      toastWindowCount: 0,
    };
    this.sessions.set(mod.id, session);

    let readyResolve: (() => void) | null = null;
    let readyReject: ((err: Error) => void) | null = null;
    const readyPromise = new Promise<void>((res, rej) => {
      readyResolve = res;
      readyReject = rej;
    });

    const readyTimer = setTimeout(() => {
      readyReject?.(new Error('Mod 沙箱初始化超时'));
    }, this.rpcTimeoutMs);

    worker.onerror = (ev) => {
      const msg = ev?.message || 'Worker runtime error';
      clearTimeout(readyTimer);
      this.recordModError(session, msg, session.state === 'idle');
      readyReject?.(new Error(msg));
    };

    worker.onmessage = (ev) => {
      const msg = ev?.data as Record<string, unknown> | undefined;
      if (!msg || typeof msg !== 'object') return;

      if (msg.kind === 'mod:ready') {
        clearTimeout(readyTimer);
        readyResolve?.();
        return;
      }
      if (msg.kind === 'mod:fatal') {
        clearTimeout(readyTimer);
        const errMsg = String(msg.error || 'Mod 初始化语法/执行异常');
        this.recordModError(session, errMsg, true);
        readyReject?.(new Error(errMsg));
        return;
      }
      if (msg.kind === 'mod:error') {
        this.recordModError(session, String(msg.error || 'Mod 运行时错误'));
        return;
      }
      if (msg.kind === 'mod:rpc:result') {
        const id = Number(msg.id);
        const pending = session.pending.get(id);
        if (pending) {
          session.pending.delete(id);
          if (msg.ok) pending.resolve(msg.result);
          else pending.reject(new Error(String(msg.error || 'Mod RPC error')));
        }
        return;
      }
      if (msg.kind === 'mod:rpc') {
        void this.handleModHostCall(session, Number(msg.id), String(msg.method || ''), msg.params);
      }
    };

    try {
      await readyPromise;
      session.state = 'running';
      await this.callModRpc(session, 'lifecycle:activate', {
        manifest: mod.manifest,
        config: mod.manifest.config ?? {},
      });
    } catch (err) {
      this.recordModError(session, (err as Error).message, true);
    }
  }

  private recordModError(session: ActiveWorkerSession, message: string, fatal = false): void {
    session.errorCount += 1;
    session.lastError = message;
    if (fatal || session.errorCount >= MAX_CONSECUTIVE_ERRORS) {
      session.state = 'error';
      try {
        session.worker.terminate();
      } catch {
        // ignore
      }
      if (session.blobUrl) {
        try {
          URL.revokeObjectURL(session.blobUrl);
        } catch {
          // ignore
        }
      }
      // Clear UI slots of crashed Mod so broken UI never lingers
      for (const [key] of [...this.slotEntries.entries()]) {
        if (key.startsWith(`${session.mod.id}::`)) this.slotEntries.delete(key);
      }
    }
    this.notify();
  }

  private requirePermission(session: ActiveWorkerSession, perm: AuruneModPermission): void {
    if (!session.permissions.has(perm)) {
      throw new Error(`权限拒绝：Mod "${session.mod.id}" 未声明或未获批权限 "${perm}"`);
    }
  }

  private checkRateLimit(session: ActiveWorkerSession, method: string): void {
    const now = Date.now();
    if (now - session.rpcWindowStartMs >= 1000) {
      session.rpcWindowStartMs = now;
      session.rpcWindowTotal = 0;
      session.uiUpdateWindowCount = 0;
      session.toastWindowCount = 0;
    }
    session.rpcWindowTotal += 1;
    if (session.rpcWindowTotal > MAX_RPC_PER_SECOND) {
      throw new Error(`限流保护：Mod "${session.mod.id}" 每秒 RPC 请求超过上限 (${MAX_RPC_PER_SECOND}/s)`);
    }
    if (method === 'ui:updateSlot') {
      session.uiUpdateWindowCount += 1;
      if (session.uiUpdateWindowCount > MAX_UI_UPDATES_PER_SECOND) {
        throw new Error(`限流保护：Mod "${session.mod.id}" UI 刷新频率过高 (>${MAX_UI_UPDATES_PER_SECOND}/s)`);
      }
    } else if (method === 'ui:toast') {
      session.toastWindowCount += 1;
      if (session.toastWindowCount > MAX_TOASTS_PER_SECOND) {
        throw new Error(`限流保护：Mod "${session.mod.id}" Toast 提示频率过高 (>${MAX_TOASTS_PER_SECOND}/s)`);
      }
    }
  }

  private async handleModHostCall(
    session: ActiveWorkerSession,
    rpcId: number,
    method: string,
    rawParams: unknown
  ): Promise<void> {
    const params = (rawParams && typeof rawParams === 'object' ? rawParams : {}) as Record<string, unknown>;
    try {
      this.checkRateLimit(session, method);
      let result: unknown = null;
      switch (method) {
        case 'ui:updateSlot': {
          this.requirePermission(session, 'ui:render');
          const slotId = String(params.slotId || '') as AuruneModSlotId;
          const declaredSlots = (session.mod.manifest.slots ?? []).map((s) => s.slot);
          if (!declaredSlots.includes(slotId)) {
            throw new Error(`插槽拒绝：Mod 未在 manifest.slots 中声明插槽 "${slotId}"`);
          }
          const cleanNode = sanitizeModUiNode(params.node);
          if (!cleanNode) {
            throw new Error('无效的声明式 UI 节点树');
          }
          const decl = (session.mod.manifest.slots ?? []).find((s) => s.slot === slotId);
          this.slotEntries.set(`${session.mod.id}::${slotId}`, {
            modId: session.mod.id,
            modName: session.mod.manifest.name,
            slotId,
            title: String(params.title || decl?.title || session.mod.manifest.name).slice(0, 40),
            node: cleanNode,
            updatedAt: Date.now(),
          });
          this.notify();
          result = { ok: true };
          break;
        }
        case 'ui:clearSlot': {
          this.requirePermission(session, 'ui:render');
          const slotId = String(params.slotId || '') as AuruneModSlotId;
          this.slotEntries.delete(`${session.mod.id}::${slotId}`);
          this.notify();
          result = { ok: true };
          break;
        }
        case 'ui:toast': {
          this.requirePermission(session, 'ui:toast');
          const msg = String(params.message || '').trim().slice(0, 120);
          const tone =
            params.tone === 'success' || params.tone === 'warn' ? params.tone : 'info';
          if (msg) this.host.showToast(`[${session.mod.manifest.name}] ${msg}`, tone);
          result = { ok: true };
          break;
        }
        case 'player:getState': {
          this.requirePermission(session, 'player:read');
          result = this.host.getPlayerState();
          break;
        }
        case 'player:control': {
          this.requirePermission(session, 'player:control');
          const command = String(params.command || '');
          const allowedCmds = new Set(['play', 'pause', 'toggle', 'next', 'prev', 'seek']);
          if (!allowedCmds.has(command)) throw new Error(`不支持的播放控制指令：${command}`);
          await this.host.controlPlayer(command, typeof params.value === 'number' ? params.value : undefined);
          result = { ok: true };
          break;
        }
        case 'library:search': {
          this.requirePermission(session, 'library:read');
          result = await this.host.searchLibrary(String(params.keyword || '').slice(0, 80));
          break;
        }
        case 'library:getPlaylists': {
          this.requirePermission(session, 'library:read');
          result = await this.host.getPlaylists();
          break;
        }
        case 'library:importTracks': {
          this.requirePermission(session, 'library:import');
          if (!this.host.importExternalTracks) {
            throw new Error('当前宿主环境暂不支持外部歌单导入');
          }
          const playlistName = String(params.playlistName || session.mod.manifest.name).slice(0, 64);
          const rawTracks = Array.isArray(params.tracks) ? (params.tracks as ModSourceTrackCandidate[]).slice(0, 200) : [];
          result = await this.host.importExternalTracks(playlistName, rawTracks, session.mod.id);
          break;
        }
        case 'audioFx:registerPreset': {
          this.requirePermission(session, 'audio_fx:preset');
          const p = params.preset as AuruneModAudioPreset | undefined;
          if (!p || !p.id || !p.name || !p.params) throw new Error('无效的 AAE-2 声学预设');
          const fullPresetId = `mod:${session.mod.id}:${p.id}`;
          this.audioPresets.set(fullPresetId, {
            modId: session.mod.id,
            modName: session.mod.manifest.name,
            fullPresetId,
            preset: p,
          });
          this.notify();
          result = { ok: true, fullPresetId };
          break;
        }
        case 'audioFx:applyPreset': {
          this.requirePermission(session, 'audio_fx:preset');
          const pid = String(params.presetId || '');
          const reg =
            this.audioPresets.get(pid) || this.audioPresets.get(`mod:${session.mod.id}:${pid}`);
          if (!reg) throw new Error(`找不到 Mod 声学预设：${pid}`);
          await this.host.applyModAudioPreset?.(session.mod.id, reg.preset);
          result = { ok: true };
          break;
        }
        case 'storage:get': {
          this.requirePermission(session, 'storage:kv');
          const key = String(params.key || '').trim();
          if (!/^[a-zA-Z0-9_.:-]{1,64}$/.test(key)) throw new Error('storage key 格式非法');
          result = await this.host.storageGet(session.mod.id, key);
          break;
        }
        case 'storage:set': {
          this.requirePermission(session, 'storage:kv');
          const key = String(params.key || '').trim();
          if (!/^[a-zA-Z0-9_.:-]{1,64}$/.test(key)) throw new Error('storage key 格式非法');
          result = await this.host.storageSet(session.mod.id, key, params.value);
          break;
        }
        case 'net:fetch': {
          const urlCheck = isAllowedModFetchUrl(
            String(params.url || ''),
            Array.from(session.permissions),
            session.mod.manifest.networkDomains,
            session.mod.manifest.localBridgePorts
          );
          if (!urlCheck.allowed || !urlCheck.normalizedUrl) {
            throw new Error(urlCheck.reason || '权限或域名白名单拒绝');
          }
          const methodRaw = String(params.method || 'GET').toUpperCase();
          const httpMethod: ModNetFetchRequest['method'] =
            methodRaw === 'POST' || methodRaw === 'HEAD' ? methodRaw : 'GET';
          result = await this.host.netFetch(session.mod.id, {
            url: urlCheck.normalizedUrl,
            method: httpMethod,
            headers:
              params.headers && typeof params.headers === 'object'
                ? (params.headers as Record<string, string>)
                : undefined,
            body: typeof params.body === 'string' ? params.body.slice(0, 64 * 1024) : undefined,
            timeoutMs: typeof params.timeoutMs === 'number' ? Math.min(25000, Math.max(1000, params.timeoutMs)) : 8000,
          });
          break;
        }
        default:
          throw new Error(`未知宿主 API：${method}`);
      }
      session.worker.postMessage({ kind: 'host:rpc:result', id: rpcId, ok: true, result });
    } catch (err) {
      session.worker.postMessage({
        kind: 'host:rpc:result',
        id: rpcId,
        ok: false,
        error: (err as Error).message || 'Host RPC error',
      });
    }
  }

  private callModRpc<T = unknown>(
    session: ActiveWorkerSession,
    method: string,
    params: unknown,
    timeoutMsOverride?: number
  ): Promise<T> {
    if (session.state !== 'running') {
      return Promise.reject(new Error(`Mod "${session.mod.id}" 未处于运行状态`));
    }
    const effectiveTimeout = timeoutMsOverride ?? this.rpcTimeoutMs;
    return new Promise<T>((resolve, reject) => {
      const id = session.rpcSeq++;
      const timer = setTimeout(() => {
        session.pending.delete(id);
        this.recordModError(session, `执行超时 (${effectiveTimeout}ms): ${method}`);
        reject(new Error(`Mod RPC timeout: ${method}`));
      }, effectiveTimeout);

      session.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e) => {
          clearTimeout(timer);
          this.recordModError(session, e.message);
          reject(e);
        },
      });
      session.worker.postMessage({ kind: 'host:rpc', id, method, params });
    });
  }

  public broadcastEvent(event: string, payload: unknown): void {
    if (this.safeMode) return;
    for (const sess of this.sessions.values()) {
      if (sess.state !== 'running') continue;
      if (event.startsWith('track:') || event.startsWith('playback:')) {
        if (!sess.permissions.has('player:read')) continue;
      }
      try {
        sess.worker.postMessage({ kind: 'host:event', event, payload });
      } catch {
        // ignore closed worker
      }
    }
  }

  public async dispatchUiAction(
    modId: string,
    slotId: AuruneModSlotId,
    actionId: string,
    payload?: unknown
  ): Promise<void> {
    if (this.safeMode) return;
    const sess = this.sessions.get(modId);
    if (!sess || sess.state !== 'running') return;
    const hasNet = sess.permissions.has('net:https') || sess.permissions.has('net:loopback');
    const timeout = hasNet ? Math.max(this.rpcTimeoutMs, 24000) : this.rpcTimeoutMs;
    await this.callModRpc(sess, 'ui:action', { slotId, actionId, payload }, timeout);
  }

  public async queryModLyrics(query: ModLyricSearchQuery): Promise<ModLyricSearchResult | null> {
    if (this.safeMode) return null;
    for (const sess of this.sessions.values()) {
      if (sess.state !== 'running') continue;
      if (!sess.permissions.has('lyrics:provide')) continue;
      if (!(sess.mod.manifest.categories ?? []).includes('lyric_extension')) continue;
      try {
        const res = await this.callModRpc<ModLyricSearchResult | null>(
          sess,
          'lyrics:search',
          query,
          Math.max(this.rpcTimeoutMs, 10000)
        );
        if (res && typeof res.lrcText === 'string' && res.lrcText.trim()) {
          return {
            lrcText: res.lrcText,
            translatedLrcText: typeof res.translatedLrcText === 'string' ? res.translatedLrcText : undefined,
            sourceLabel: res.sourceLabel || `Mod · ${sess.mod.manifest.name}`,
          };
        }
      } catch {
        // try next lyric provider Mod
      }
    }
    return null;
  }

  public async searchSourceProvider(modId: string, keyword: string): Promise<ModSourceTrackCandidate[]> {
    if (this.safeMode) return [];
    const sess = this.sessions.get(modId);
    if (!sess || sess.state !== 'running') return [];
    if (!(sess.mod.manifest.categories ?? []).includes('source_provider')) return [];
    const res = await this.callModRpc<ModSourceTrackCandidate[]>(
      sess,
      'source:searchTracks',
      { keyword },
      Math.max(this.rpcTimeoutMs, 22000)
    );
    return Array.isArray(res) ? res.slice(0, 100) : [];
  }

  public async resolveSourceStream(modId: string, trackId: string): Promise<string | null> {
    if (this.safeMode) return null;
    const sess = this.sessions.get(modId);
    if (!sess || sess.state !== 'running') return null;
    const url = await this.callModRpc<string | null>(
      sess,
      'source:resolveStream',
      { id: trackId },
      Math.max(this.rpcTimeoutMs, 15000)
    );
    if (typeof url !== 'string' || !url.trim()) return null;
    const check = isAllowedModStreamUrl(
      url.trim(),
      Array.from(sess.permissions),
      sess.mod.manifest.localBridgePorts
    );
    return check.allowed && check.normalizedUrl ? check.normalizedUrl : null;
  }

  private async deactivateAndTerminateMod(modId: string, graceMs = 350): Promise<void> {
    const sess = this.sessions.get(modId);
    if (sess && sess.state === 'running') {
      try {
        await Promise.race([
          this.callModRpc(sess, 'lifecycle:deactivate', {}),
          new Promise<void>((resolve) => setTimeout(resolve, graceMs)),
        ]);
      } catch {
        // Ignore deactivate errors; always proceed to hard termination
      }
    }
    if (this.sessions.get(modId) === sess) {
      this.terminateMod(modId);
    }
  }

  private async terminateAllGracefully(): Promise<void> {
    const ids = [...this.sessions.keys()];
    await Promise.all(ids.map((id) => this.deactivateAndTerminateMod(id)));
    this.slotEntries.clear();
    this.audioPresets.clear();
    this.declarativeStatuses.clear();
  }

  public terminateMod(modId: string): void {
    const sess = this.sessions.get(modId);
    if (sess) {
      try {
        sess.worker.terminate();
      } catch {
        // ignore
      }
      if (sess.blobUrl) {
        try {
          URL.revokeObjectURL(sess.blobUrl);
        } catch {
          // ignore
        }
      }
      for (const pending of sess.pending.values()) {
        pending.reject(new Error('Mod terminated'));
      }
      sess.pending.clear();
      this.sessions.delete(modId);
    }
    for (const [key] of [...this.slotEntries.entries()]) {
      if (key.startsWith(`${modId}::`)) this.slotEntries.delete(key);
    }
    for (const [key, preset] of [...this.audioPresets.entries()]) {
      if (preset.modId === modId) this.audioPresets.delete(key);
    }
  }

  public terminateAll(): void {
    for (const id of [...this.sessions.keys()]) {
      this.terminateMod(id);
    }
    this.slotEntries.clear();
    this.audioPresets.clear();
    this.declarativeStatuses.clear();
  }
}
