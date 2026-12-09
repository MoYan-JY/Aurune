// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import {
  isAllowedModFetchUrl,
  isZipMagic,
  MAX_AURUNEMOD_ARCHIVE_BYTES,
  MAX_MOD_KV_TOTAL_BYTES,
  MAX_MOD_SCRIPT_BYTES,
  parseAuruneModArchive,
  validateAuruneModManifest,
  type AuruneModValidationResult,
  type MeloModCapabilityId,
  type MeloModItem,
  type MeloModManifest,
  type ModBundlePayload,
  type ModInspectResult,
} from '@meloharbor/shared';

export type MeloModValidationResult = AuruneModValidationResult;

const SAFE_MOD_ID_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/;

function isSafeModId(modId: string): boolean {
  return typeof modId === 'string' && SAFE_MOD_ID_RE.test(modId);
}

/**
 * Unified v1 + v2 Aurune Mod Manifest Validator (re-exported for full backward compatibility).
 */
export function validateMeloModManifest(raw: unknown): MeloModValidationResult {
  return validateAuruneModManifest(raw);
}

interface StoredModRegistry {
  safeMode: boolean;
  mods: MeloModItem[];
}

export class MeloModManager {
  private readonly modsDir: string;
  private readonly registryPath: string;
  private readonly envForcedSafeMode: boolean;

  constructor(userDataDir: string, options?: { envForcedSafeMode?: boolean }) {
    this.modsDir = path.join(userDataDir, 'melomods');
    this.registryPath = path.join(this.modsDir, 'registry.json');
    this.envForcedSafeMode =
      options?.envForcedSafeMode ?? process.env.MELOHARBOR_SAFE_MODE === '1';
  }

  private readRegistry(): StoredModRegistry {
    if (!fs.existsSync(this.registryPath)) {
      return { safeMode: this.envForcedSafeMode, mods: [] };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.registryPath, 'utf8')) as Partial<StoredModRegistry>;
      const validMods: MeloModItem[] = [];
      for (const item of Array.isArray(parsed.mods) ? parsed.mods : []) {
        const check = validateMeloModManifest(item?.manifest);
        if (check.valid && check.manifest) {
          const scriptPath = path.join(this.modsDir, `${check.manifest.id}.entry.js`);
          const hasScript = Boolean(
            item.hasScript ||
              check.manifest.inlineScript ||
              (check.manifest.entry && fs.existsSync(scriptPath))
          );
          validMods.push({
            id: check.manifest.id,
            manifest: check.manifest,
            enabled: Boolean(item.enabled),
            installedAt: String(item.installedAt || new Date().toISOString()),
            sourceFileName: String(item.sourceFileName || `${check.manifest.id}.melomod.json`),
            stageModeId: `mod:${check.manifest.id}`,
            validationError: null,
            runtimeFormat:
              item.runtimeFormat ??
              (check.manifest.schemaVersion === 2
                ? hasScript && check.manifest.entry
                  ? 'archive_v2'
                  : 'json_v2'
                : 'json_v1'),
            hasScript,
            grantedPermissions: item.grantedPermissions ?? check.manifest.permissions ?? [],
          });
        }
      }
      return {
        safeMode: this.envForcedSafeMode || Boolean(parsed.safeMode),
        mods: validMods,
      };
    } catch {
      return { safeMode: true, mods: [] };
    }
  }

  private writeRegistry(data: StoredModRegistry): void {
    fs.mkdirSync(this.modsDir, { recursive: true });
    const tmp = `${this.registryPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, this.registryPath);
  }

  public list(): { safeMode: boolean; mods: MeloModItem[] } {
    const reg = this.readRegistry();
    return {
      safeMode: reg.safeMode,
      mods: reg.mods,
    };
  }

  public getActiveMods(): MeloModItem[] {
    const reg = this.readRegistry();
    if (reg.safeMode) return [];
    return reg.mods.filter((m) => m.enabled);
  }

  public hasActiveCapability(capability: MeloModCapabilityId): boolean {
    const active = this.getActiveMods();
    return active.some((m) => {
      const caps = m.manifest.capabilities;
      if (Array.isArray(caps) && caps.length > 0) {
        return caps.includes(capability);
      }
      return capability === 'stage_theme' && m.manifest.kind !== 'feature_mod';
    });
  }

  /**
   * Parses and validates a `.melomod.json` OR `.aurunemod` archive file without installing it,
   * returning manifest + permissions + domain whitelist for user consent confirmation.
   */
  public async inspectFile(filePath: string): Promise<ModInspectResult & { scriptCode?: string | null }> {
    if (!filePath || !fs.existsSync(filePath)) {
      return { ok: false, error: '找不到指定的 Mod 文件' };
    }
    const stat = fs.statSync(filePath);
    if (stat.size > MAX_AURUNEMOD_ARCHIVE_BYTES) {
      return { ok: false, error: 'Mod 文件体积超过 4 MB 安全上限' };
    }
    const rawBuf = fs.readFileSync(filePath);
    const bytes = new Uint8Array(rawBuf.buffer, rawBuf.byteOffset, rawBuf.byteLength);
    const fileName = path.basename(filePath);

    if (isZipMagic(bytes) || fileName.toLowerCase().endsWith('.aurunemod')) {
      const parsed = await parseAuruneModArchive(bytes);
      if (!parsed.ok || !parsed.files) {
        return { ok: false, error: parsed.error || '无法解析 .aurunemod 归档包' };
      }
      const manifestBytes = parsed.files['manifest.json'];
      if (!manifestBytes) {
        return { ok: false, error: '.aurunemod 归档包根目录缺少 manifest.json' };
      }
      let manifestRaw: unknown;
      try {
        manifestRaw = JSON.parse(new TextDecoder('utf-8').decode(manifestBytes));
      } catch {
        return { ok: false, error: 'manifest.json 不是合法的 UTF-8 JSON' };
      }
      const check = validateMeloModManifest(manifestRaw);
      if (!check.valid || !check.manifest) {
        return { ok: false, error: check.error || 'manifest.json 校验失败' };
      }
      let scriptCode: string | null = check.manifest.inlineScript ?? null;
      if (check.manifest.entry) {
        const entryBytes = parsed.files[check.manifest.entry];
        if (!entryBytes) {
          return { ok: false, error: `归档包缺少声明的脚本入口：${check.manifest.entry}` };
        }
        if (entryBytes.byteLength > MAX_MOD_SCRIPT_BYTES) {
          return { ok: false, error: '脚本入口文件超过 512 KB 安全上限' };
        }
        scriptCode = new TextDecoder('utf-8').decode(entryBytes);
      }
      return {
        ok: true,
        filePath,
        fileName,
        manifest: check.manifest,
        runtimeFormat: 'archive_v2',
        hasScript: Boolean(scriptCode),
        permissions: check.manifest.permissions ?? [],
        networkDomains: check.manifest.networkDomains ?? [],
        categories: check.manifest.categories ?? [],
        scriptCode,
      };
    }

    // Plain JSON `.melomod.json` (v1 or v2)
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBuf.toString('utf8'));
    } catch {
      return { ok: false, error: '无法解析 JSON：请确认文件为合法 UTF-8 JSON 或 .aurunemod 压缩包' };
    }
    const check = validateMeloModManifest(parsedJson);
    if (!check.valid || !check.manifest) {
      return { ok: false, error: check.error || '清单校验失败' };
    }
    const scriptCode = check.manifest.inlineScript ?? null;
    return {
      ok: true,
      filePath,
      fileName,
      manifest: check.manifest,
      runtimeFormat: check.manifest.schemaVersion === 2 ? 'json_v2' : 'json_v1',
      hasScript: Boolean(scriptCode),
      permissions: check.manifest.permissions ?? [],
      networkDomains: check.manifest.networkDomains ?? [],
      categories: check.manifest.categories ?? [],
      scriptCode,
    };
  }

  public async importFromFileAsync(filePath: string): Promise<{ ok: boolean; mod?: MeloModItem; error?: string }> {
    const inspected = await this.inspectFile(filePath);
    if (!inspected.ok || !inspected.manifest) {
      return { ok: false, error: inspected.error || 'Mod 校验失败' };
    }
    return this.commitInstalledMod(
      inspected.manifest,
      inspected.fileName || path.basename(filePath),
      inspected.runtimeFormat || 'json_v1',
      inspected.scriptCode ?? null
    );
  }

  public importFromFile(filePath: string): { ok: boolean; mod?: MeloModItem; error?: string } {
    if (!filePath || !fs.existsSync(filePath)) {
      return { ok: false, error: '找不到指定的 melomod.json 文件' };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
      return { ok: false, error: '无法解析 JSON：请确认文件为合法 UTF-8 JSON 格式' };
    }
    return this.importFromObject(parsed, path.basename(filePath));
  }

  public importFromObject(
    raw: unknown,
    sourceFileName = 'melomod.json'
  ): { ok: boolean; mod?: MeloModItem; error?: string } {
    const check = validateMeloModManifest(raw);
    if (!check.valid || !check.manifest) {
      return { ok: false, error: check.error || '清单校验失败' };
    }
    const manifest = check.manifest;
    const format = manifest.schemaVersion === 2 ? 'json_v2' : 'json_v1';
    return this.commitInstalledMod(manifest, sourceFileName, format, manifest.inlineScript ?? null);
  }

  private commitInstalledMod(
    manifest: MeloModManifest,
    sourceFileName: string,
    runtimeFormat: 'json_v1' | 'json_v2' | 'archive_v2',
    scriptCode: string | null
  ): { ok: boolean; mod?: MeloModItem; error?: string } {
    const reg = this.readRegistry();
    // Strip inlineScript from registry copy so registry.json stays lightweight; persist script separately
    const manifestForStore: MeloModManifest = scriptCode
      ? { ...manifest, inlineScript: undefined }
      : manifest;

    const item: MeloModItem = {
      id: manifest.id,
      manifest: manifestForStore,
      enabled: !reg.safeMode,
      installedAt: new Date().toISOString(),
      sourceFileName,
      stageModeId: `mod:${manifest.id}`,
      validationError: null,
      runtimeFormat,
      hasScript: Boolean(scriptCode),
      grantedPermissions: manifest.permissions ?? [],
    };

    fs.mkdirSync(this.modsDir, { recursive: true });
    fs.writeFileSync(
      path.join(this.modsDir, `${manifest.id}.melomod.json`),
      JSON.stringify(manifestForStore, null, 2),
      'utf8'
    );
    const scriptFile = path.join(this.modsDir, `${manifest.id}.entry.js`);
    if (scriptCode) {
      fs.writeFileSync(scriptFile, scriptCode, 'utf8');
    } else if (fs.existsSync(scriptFile)) {
      fs.unlinkSync(scriptFile);
    }

    const others = reg.mods.filter((m) => m.id !== manifest.id);
    this.writeRegistry({ safeMode: reg.safeMode, mods: [item, ...others] });
    return { ok: true, mod: item };
  }

  public getBundle(modId: string): ModBundlePayload {
    if (!isSafeModId(modId)) {
      return { ok: false, modId: String(modId || ''), error: '安全拦截：非法的 Mod ID' };
    }
    const reg = this.readRegistry();
    if (reg.safeMode) {
      return { ok: false, modId, error: '安全模式已启用，已暂停加载 Mod 脚本' };
    }
    const mod = reg.mods.find((m) => m.id === modId);
    if (!mod) return { ok: false, modId, error: 'Mod 不存在' };
    if (!mod.enabled) return { ok: false, modId, error: 'Mod 未启用' };

    const scriptFile = path.join(this.modsDir, `${modId}.entry.js`);
    let scriptCode: string | null = mod.manifest.inlineScript ?? null;
    if (!scriptCode && fs.existsSync(scriptFile)) {
      scriptCode = fs.readFileSync(scriptFile, 'utf8');
    }
    return {
      ok: true,
      modId,
      manifest: mod.manifest,
      scriptCode,
    };
  }

  public updateConfig(
    modId: string,
    patch: Record<string, string | number | boolean>
  ): { ok: boolean; mod?: MeloModItem; error?: string } {
    const reg = this.readRegistry();
    let updatedMod: MeloModItem | undefined;
    const nextMods = reg.mods.map((m) => {
      if (m.id !== modId) return m;
      const mergedConfig: Record<string, string | number | boolean> = {
        ...(m.manifest.config ?? {}),
      };
      for (const [k, v] of Object.entries(patch || {})) {
        if (!/^[a-zA-Z0-9_.-]{1,40}$/.test(k)) continue;
        if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) {
          mergedConfig[k] = v;
        } else if (typeof v === 'string') {
          mergedConfig[k] = v.slice(0, 160);
        }
      }
      updatedMod = {
        ...m,
        manifest: {
          ...m.manifest,
          config: mergedConfig,
        },
      };
      return updatedMod;
    });
    if (!updatedMod) return { ok: false, error: '找不到指定的 Mod' };
    this.writeRegistry({ safeMode: reg.safeMode, mods: nextMods });
    return { ok: true, mod: updatedMod };
  }

  public validateNetFetch(modId: string, url: string): { allowed: boolean; normalizedUrl?: string; reason?: string } {
    const reg = this.readRegistry();
    if (reg.safeMode) return { allowed: false, reason: '安全模式已启用' };
    const mod = reg.mods.find((m) => m.id === modId && m.enabled);
    if (!mod) return { allowed: false, reason: 'Mod 不存在或未启用' };
    const perms = mod.grantedPermissions ?? mod.manifest.permissions ?? [];
    return isAllowedModFetchUrl(url, perms, mod.manifest.networkDomains, mod.manifest.localBridgePorts);
  }

  private getKvPath(modId: string): string {
    return path.join(this.modsDir, `${modId}.kv.json`);
  }

  public storageGet(modId: string, key: string): unknown {
    if (!isSafeModId(modId)) return null;
    if (!/^[a-zA-Z0-9_.:-]{1,64}$/.test(String(key || ''))) return null;
    const reg = this.readRegistry();
    if (reg.safeMode) return null;
    const mod = reg.mods.find((m) => m.id === modId);
    if (!mod) return null;
    const perms = mod.grantedPermissions ?? mod.manifest.permissions ?? [];
    if (!perms.includes('storage:kv')) return null;
    const kvPath = this.getKvPath(modId);
    if (!fs.existsSync(kvPath)) return null;
    try {
      const store = JSON.parse(fs.readFileSync(kvPath, 'utf8')) as Record<string, unknown>;
      return key in store ? store[key] : null;
    } catch {
      return null;
    }
  }

  public storageSet(modId: string, key: string, value: unknown): { ok: boolean; error?: string } {
    if (!isSafeModId(modId)) return { ok: false, error: '安全拦截：非法的 Mod ID' };
    const reg = this.readRegistry();
    const mod = reg.mods.find((m) => m.id === modId);
    if (!mod) return { ok: false, error: 'Mod 不存在' };
    const perms = mod.grantedPermissions ?? mod.manifest.permissions ?? [];
    if (!perms.includes('storage:kv')) {
      return { ok: false, error: '该 Mod 未获批 storage:kv 权限' };
    }
    if (!/^[a-zA-Z0-9_.:-]{1,64}$/.test(key)) {
      return { ok: false, error: 'KV 键名格式非法' };
    }
    const kvPath = this.getKvPath(modId);
    let store: Record<string, unknown> = {};
    if (fs.existsSync(kvPath)) {
      try {
        store = JSON.parse(fs.readFileSync(kvPath, 'utf8')) as Record<string, unknown>;
      } catch {
        store = {};
      }
    }
    if (value === undefined || value === null) {
      delete store[key];
    } else {
      store[key] = value;
    }
    const serialized = JSON.stringify(store);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_MOD_KV_TOTAL_BYTES) {
      return { ok: false, error: 'Mod 隔离存储超过 2 MB 安全上限' };
    }
    fs.mkdirSync(this.modsDir, { recursive: true });
    const tmp = `${kvPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, serialized, 'utf8');
    fs.renameSync(tmp, kvPath);
    return { ok: true };
  }

  public setEnabled(modId: string, enabled: boolean): { safeMode: boolean; mods: MeloModItem[] } {
    const reg = this.readRegistry();
    const updated = reg.mods.map((m) => (m.id === modId ? { ...m, enabled } : m));
    this.writeRegistry({ safeMode: reg.safeMode, mods: updated });
    return { safeMode: reg.safeMode, mods: updated };
  }

  public remove(modId: string): { safeMode: boolean; mods: MeloModItem[] } {
    if (!isSafeModId(modId)) return this.list();
    const reg = this.readRegistry();
    const updated = reg.mods.filter((m) => m.id !== modId);
    for (const suffix of ['.melomod.json', '.entry.js', '.kv.json']) {
      try {
        const p = path.join(this.modsDir, `${modId}${suffix}`);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore
      }
    }
    this.writeRegistry({ safeMode: reg.safeMode, mods: updated });
    return { safeMode: reg.safeMode, mods: updated };
  }

  public setSafeMode(safeMode: boolean): { safeMode: boolean; mods: MeloModItem[] } {
    const reg = this.readRegistry();
    const nextSafe = this.envForcedSafeMode || Boolean(safeMode);
    this.writeRegistry({ safeMode: nextSafe, mods: reg.mods });
    return { safeMode: nextSafe, mods: reg.mods };
  }
}
