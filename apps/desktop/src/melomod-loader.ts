// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  isAllowedModFetchUrl,
  isZipMagic,
  MAX_AURUNEMOD_ARCHIVE_BYTES,
  MAX_MOD_CONFIG_STRING_LEN,
  MAX_MOD_KV_TOTAL_BYTES,
  MAX_MOD_SCRIPT_BYTES,
  MOD_SECRET_MASK_SENTINEL,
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

export interface ModSecretVault {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

const SAFE_MOD_ID_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/;
const SAFE_KV_KEY_RE = /^[a-zA-Z0-9_.:-]{1,64}$/;
const ALLOWED_COMPANION_EXTS = new Set(['.py', '.json', '.txt', '.toml', '.yaml', '.yml']);
const FORBIDDEN_COMPANION_EXTS = new Set([
  '.exe',
  '.dll',
  '.bat',
  '.cmd',
  '.sh',
  '.ps1',
  '.vbs',
  '.com',
  '.msi',
  '.so',
  '.dylib',
  '.app',
]);
const MAX_COMPANION_FILES = 64;
const MAX_COMPANION_TOTAL_BYTES = 2 * 1024 * 1024;

function isSafeModId(modId: string): boolean {
  return typeof modId === 'string' && SAFE_MOD_ID_RE.test(modId);
}

function getPasswordFieldKeys(manifest: MeloModManifest): Set<string> {
  const keys = new Set<string>();
  for (const f of manifest.settingsSchema ?? []) {
    if (f.type === 'password') keys.add(f.key);
  }
  return keys;
}

/**
 * Atomic file write with unique temp name + Windows EPERM/EBUSY short-retry tolerance.
 */
function writeFileAtomicWithRetry(targetPath: string, data: string | Buffer): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const unique = `${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`;
  const tmp = `${targetPath}.${unique}.tmp`;
  try {
    if (typeof data === 'string') {
      fs.writeFileSync(tmp, data, 'utf8');
    } else {
      fs.writeFileSync(tmp, data);
    }
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        fs.renameSync(tmp, targetPath);
        return;
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') {
          throw err;
        }
        // Short synchronous busy-wait fallback for Windows AV/handle transient lock
        const end = Date.now() + 18 * (attempt + 1);
        while (Date.now() < end) {
          // spin briefly
        }
      }
    }
    // Final fallback: copy directly if rename persistently blocked on Windows
    try {
      fs.copyFileSync(tmp, targetPath);
      try {
        fs.unlinkSync(tmp);
      } catch {
        // ignore
      }
      return;
    } catch {
      throw lastErr;
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // ignore
    }
    throw err;
  }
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

interface StoredSecretsEnvelope {
  v: 1;
  enc: 'safeStorage' | 'fallback';
  data: string;
}

export class MeloModManager {
  private readonly modsDir: string;
  private readonly registryPath: string;
  private readonly envForcedSafeMode: boolean;
  private readonly secretVault?: ModSecretVault;

  constructor(
    userDataDir: string,
    options?: {
      envForcedSafeMode?: boolean;
      secretVault?: ModSecretVault;
    }
  ) {
    this.modsDir = path.join(userDataDir, 'melomods');
    this.registryPath = path.join(this.modsDir, 'registry.json');
    this.envForcedSafeMode =
      options?.envForcedSafeMode ?? process.env.MELOHARBOR_SAFE_MODE === '1';
    this.secretVault = options?.secretVault;
  }

  public getModsDir(): string {
    return this.modsDir;
  }

  public getIsolatedPyDepsDir(modId: string): string | null {
    if (!isSafeModId(modId)) return null;
    return path.join(this.modsDir, '_py', modId);
  }

  private getSecretsPath(modId: string): string {
    return path.join(this.modsDir, `${modId}.secrets.enc`);
  }

  private readSecretsMap(modId: string): Record<string, string> {
    if (!isSafeModId(modId)) return {};
    const p = this.getSecretsPath(modId);
    if (!fs.existsSync(p)) return {};
    try {
      const raw = JSON.parse(fs.readFileSync(p, 'utf8')) as Partial<StoredSecretsEnvelope>;
      if (!raw || typeof raw.data !== 'string') return {};
      let jsonStr = '';
      if (raw.enc === 'safeStorage') {
        if (!this.secretVault || !this.secretVault.isEncryptionAvailable()) {
          return {};
        }
        jsonStr = this.secretVault.decryptString(Buffer.from(raw.data, 'base64'));
      } else {
        jsonStr = Buffer.from(raw.data, 'base64').toString('utf8');
      }
      const parsed = JSON.parse(jsonStr) as Record<string, unknown>;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed || {})) {
        if (typeof v === 'string' && v.length > 0) {
          out[k] = v.slice(0, MAX_MOD_CONFIG_STRING_LEN);
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  private writeSecretsMap(modId: string, secrets: Record<string, string>): void {
    if (!isSafeModId(modId)) return;
    const p = this.getSecretsPath(modId);
    const cleaned: Record<string, string> = {};
    for (const [k, v] of Object.entries(secrets)) {
      if (typeof v === 'string' && v.length > 0) {
        cleaned[k] = v.slice(0, MAX_MOD_CONFIG_STRING_LEN);
      }
    }
    if (Object.keys(cleaned).length === 0) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore
      }
      return;
    }
    const plain = JSON.stringify(cleaned);
    let envelope: StoredSecretsEnvelope;
    if (this.secretVault && this.secretVault.isEncryptionAvailable()) {
      const encBuf = this.secretVault.encryptString(plain);
      envelope = { v: 1, enc: 'safeStorage', data: encBuf.toString('base64') };
    } else {
      envelope = { v: 1, enc: 'fallback', data: Buffer.from(plain, 'utf8').toString('base64') };
    }
    writeFileAtomicWithRetry(p, JSON.stringify(envelope));
  }

  /**
   * Produces a registry-safe copy of a manifest (password keys always blanked to `''` on disk).
   */
  private stripSecretsForDisk(manifest: MeloModManifest): MeloModManifest {
    const pwKeys = getPasswordFieldKeys(manifest);
    if (pwKeys.size === 0 || !manifest.config) return manifest;
    const nextConfig: Record<string, string | number | boolean> = { ...manifest.config };
    for (const k of pwKeys) {
      nextConfig[k] = '';
    }
    return { ...manifest, config: nextConfig };
  }

  /**
   * Produces a UI-safe view of a MeloModItem (never exposes plaintext secrets; returns masked sentinel + secretKeysSet).
   */
  private maskModForPublicView(item: MeloModItem): MeloModItem {
    const pwKeys = getPasswordFieldKeys(item.manifest);
    if (pwKeys.size === 0) {
      return item;
    }
    const secrets = this.readSecretsMap(item.id);
    const secretKeysSet: string[] = [];
    const maskedConfig: Record<string, string | number | boolean> = {
      ...(item.manifest.config ?? {}),
    };
    for (const k of pwKeys) {
      if (secrets[k]) {
        secretKeysSet.push(k);
        maskedConfig[k] = MOD_SECRET_MASK_SENTINEL;
      } else {
        maskedConfig[k] = '';
      }
    }
    return {
      ...item,
      secretKeysSet,
      manifest: {
        ...item.manifest,
        config: maskedConfig,
      },
    };
  }

  private readRegistryRaw(): StoredModRegistry {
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
            manifest: this.stripSecretsForDisk(check.manifest),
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
    const sanitized: StoredModRegistry = {
      safeMode: data.safeMode,
      mods: data.mods.map((m) => ({
        ...m,
        secretKeysSet: undefined,
        manifest: this.stripSecretsForDisk(m.manifest),
      })),
    };
    writeFileAtomicWithRetry(this.registryPath, JSON.stringify(sanitized, null, 2));
  }

  public list(): { safeMode: boolean; mods: MeloModItem[] } {
    const reg = this.readRegistryRaw();
    return {
      safeMode: reg.safeMode,
      mods: reg.mods.map((m) => this.maskModForPublicView(m)),
    };
  }

  public getActiveMods(): MeloModItem[] {
    const reg = this.list();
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
   * Collects whitelisted companion files under the same directory tree as `companionBridge.script`.
   * Rejects forbidden executables (.exe/.dll/.bat/.sh/.ps1 etc.), path traversal, >64 files, or >2 MB.
   */
  private extractCompanionTree(
    files: Record<string, Uint8Array>,
    manifest: MeloModManifest
  ): { ok: true; companionFiles: Record<string, Uint8Array> } | { ok: false; error: string } {
    const spec = manifest.companionBridge;
    if (!spec) return { ok: true, companionFiles: {} };
    if (!files[spec.script]) {
      return {
        ok: false,
        error: `归档包缺少声明的后台伴生桥接脚本：${spec.script}`,
      };
    }
    if (files[spec.script].byteLength > MAX_MOD_SCRIPT_BYTES) {
      return { ok: false, error: '后台伴生桥接脚本超过 512 KB 安全上限' };
    }

    const scriptDir = path.posix.dirname(spec.script);
    const treePrefix = scriptDir === '.' ? '' : `${scriptDir}/`;
    const companionFiles: Record<string, Uint8Array> = {};
    let totalBytes = 0;
    let fileCount = 0;

    for (const [relPath, content] of Object.entries(files)) {
      if (relPath === 'manifest.json' || relPath === manifest.entry) continue;
      if (treePrefix && !relPath.startsWith(treePrefix)) continue;
      if (!treePrefix && relPath.includes('/')) continue; // root-level script only inspects root siblings

      const ext = path.posix.extname(relPath).toLowerCase();
      if (FORBIDDEN_COMPANION_EXTS.has(ext)) {
        return {
          ok: false,
          error: `安全拦截：伴生目录禁止包含可执行/脚本文件 "${relPath}"`,
        };
      }
      if (!ALLOWED_COMPANION_EXTS.has(ext)) {
        continue; // ignore non-whitelisted non-executable files (e.g., README.md)
      }
      fileCount += 1;
      if (fileCount > MAX_COMPANION_FILES) {
        return { ok: false, error: `安全拦截：伴生目录文件数超过 ${MAX_COMPANION_FILES} 个上限` };
      }
      totalBytes += content.byteLength;
      if (totalBytes > MAX_COMPANION_TOTAL_BYTES) {
        return { ok: false, error: '安全拦截：伴生目录总大小超过 2 MB 上限' };
      }
      companionFiles[relPath] = content;
    }

    if (!companionFiles[spec.script]) {
      companionFiles[spec.script] = files[spec.script];
    }
    return { ok: true, companionFiles };
  }

  /**
   * Parses and validates a `.melomod.json` OR `.aurunemod` archive file without installing it,
   * returning manifest + permissions + domain whitelist for user consent confirmation.
   */
  public async inspectFile(filePath: string): Promise<
    ModInspectResult & {
      scriptCode?: string | null;
      companionFiles?: Record<string, Uint8Array> | null;
    }
  > {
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

      let companionFiles: Record<string, Uint8Array> | null = null;
      if (check.manifest.companionBridge) {
        const compRes = this.extractCompanionTree(parsed.files, check.manifest);
        if (!compRes.ok) {
          return { ok: false, error: compRes.error };
        }
        companionFiles = compRes.companionFiles;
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
        companionFiles,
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
    if (check.manifest.companionBridge) {
      return {
        ok: false,
        error: '声明 companionBridge 的 Mod 必须以 .aurunemod 归档包形式分发并内嵌对应 Python 脚本',
      };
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
      companionFiles: null,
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
      inspected.scriptCode ?? null,
      inspected.companionFiles ?? null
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
    if (check.manifest.companionBridge) {
      return {
        ok: false,
        error: '声明 companionBridge 的 Mod 必须以 .aurunemod 归档包形式导入',
      };
    }
    const manifest = check.manifest;
    const format = manifest.schemaVersion === 2 ? 'json_v2' : 'json_v1';
    return this.commitInstalledMod(manifest, sourceFileName, format, manifest.inlineScript ?? null, null);
  }

  private mergePreservedConfig(
    prevMod: MeloModItem | undefined,
    newManifest: MeloModManifest
  ): Record<string, string | number | boolean> | undefined {
    const nextConfig: Record<string, string | number | boolean> = {
      ...(newManifest.config ?? {}),
    };
    const pwKeys = getPasswordFieldKeys(newManifest);
    const schemaByKey = new Map((newManifest.settingsSchema ?? []).map((f) => [f.key, f]));

    if (prevMod?.manifest.config) {
      for (const [k, oldVal] of Object.entries(prevMod.manifest.config)) {
        if (pwKeys.has(k)) continue; // secrets stay in <modId>.secrets.enc
        const field = schemaByKey.get(k);
        if (field) {
          if (field.type === 'boolean' && typeof oldVal === 'boolean') {
            nextConfig[k] = oldVal;
          } else if (field.type === 'number' && typeof oldVal === 'number' && Number.isFinite(oldVal)) {
            let clamped = oldVal;
            if (typeof field.min === 'number') clamped = Math.max(field.min, clamped);
            if (typeof field.max === 'number') clamped = Math.min(field.max, clamped);
            nextConfig[k] = clamped;
          } else if (field.type === 'string' && typeof oldVal === 'string') {
            nextConfig[k] = oldVal.slice(0, MAX_MOD_CONFIG_STRING_LEN);
          } else if (field.type === 'select' && typeof oldVal === 'string') {
            const validOpts = (field.options ?? []).map((o) => o.value);
            if (validOpts.length === 0 || validOpts.includes(oldVal)) {
              nextConfig[k] = oldVal;
            }
          }
        } else if (k in nextConfig) {
          if (typeof oldVal === typeof nextConfig[k]) {
            nextConfig[k] =
              typeof oldVal === 'string' ? oldVal.slice(0, MAX_MOD_CONFIG_STRING_LEN) : oldVal;
          }
        }
      }
    }

    for (const k of pwKeys) {
      nextConfig[k] = '';
    }
    return Object.keys(nextConfig).length > 0 ? nextConfig : undefined;
  }

  private commitInstalledMod(
    manifest: MeloModManifest,
    sourceFileName: string,
    runtimeFormat: 'json_v1' | 'json_v2' | 'archive_v2',
    scriptCode: string | null,
    companionFiles: Record<string, Uint8Array> | null
  ): { ok: boolean; mod?: MeloModItem; error?: string } {
    const reg = this.readRegistryRaw();
    const prevMod = reg.mods.find((m) => m.id === manifest.id);
    const mergedConfig = this.mergePreservedConfig(prevMod, manifest);

    // Strip inlineScript & plaintext secrets from registry copy
    const manifestForStore: MeloModManifest = this.stripSecretsForDisk({
      ...manifest,
      inlineScript: undefined,
      config: mergedConfig,
    });

    const item: MeloModItem = {
      id: manifest.id,
      manifest: manifestForStore,
      enabled: prevMod ? prevMod.enabled : !reg.safeMode,
      installedAt: new Date().toISOString(),
      sourceFileName,
      stageModeId: `mod:${manifest.id}`,
      validationError: null,
      runtimeFormat,
      hasScript: Boolean(scriptCode),
      grantedPermissions: manifest.permissions ?? [],
    };

    fs.mkdirSync(this.modsDir, { recursive: true });

    const companionRoot = path.resolve(this.modsDir, manifest.id);
    if (manifest.companionBridge && companionFiles && Object.keys(companionFiles).length > 0) {
      // Pre-validate every destination path before mutating disk
      const writeQueue: Array<{ target: string; bytes: Uint8Array }> = [];
      for (const [relPath, content] of Object.entries(companionFiles)) {
        const relSegments = relPath.split('/').filter(Boolean);
        const target = path.resolve(companionRoot, ...relSegments);
        if (!target.startsWith(companionRoot + path.sep)) {
          return { ok: false, error: `安全拦截：伴生文件路径越界 "${relPath}"` };
        }
        writeQueue.push({ target, bytes: content });
      }
      try {
        if (fs.existsSync(companionRoot)) {
          fs.rmSync(companionRoot, { recursive: true, force: true });
        }
      } catch {
        // ignore cleanup error before overwrite
      }
      for (const entry of writeQueue) {
        fs.mkdirSync(path.dirname(entry.target), { recursive: true });
        fs.writeFileSync(entry.target, Buffer.from(entry.bytes));
      }
    } else if (fs.existsSync(companionRoot)) {
      try {
        fs.rmSync(companionRoot, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }

    writeFileAtomicWithRetry(
      path.join(this.modsDir, `${manifest.id}.melomod.json`),
      JSON.stringify(manifestForStore, null, 2)
    );
    const scriptFile = path.join(this.modsDir, `${manifest.id}.entry.js`);
    if (scriptCode) {
      writeFileAtomicWithRetry(scriptFile, scriptCode);
    } else if (fs.existsSync(scriptFile)) {
      try {
        fs.unlinkSync(scriptFile);
      } catch {
        // ignore
      }
    }

    // Prune secrets that no longer exist in new settingsSchema (preserving valid existing password keys)
    const newPwKeys = getPasswordFieldKeys(manifestForStore);
    if (newPwKeys.size === 0) {
      this.writeSecretsMap(manifest.id, {});
    } else if (prevMod) {
      const existingSecrets = this.readSecretsMap(manifest.id);
      const retained: Record<string, string> = {};
      for (const k of newPwKeys) {
        if (existingSecrets[k]) retained[k] = existingSecrets[k];
      }
      this.writeSecretsMap(manifest.id, retained);
    }

    const others = reg.mods.filter((m) => m.id !== manifest.id);
    this.writeRegistry({ safeMode: reg.safeMode, mods: [item, ...others] });
    return { ok: true, mod: this.maskModForPublicView(item) };
  }

  public getCompanionBridgeScriptPath(modId: string): string | null {
    if (!isSafeModId(modId)) return null;
    const reg = this.readRegistryRaw();
    const mod = reg.mods.find((m) => m.id === modId);
    if (!mod?.manifest.companionBridge) return null;
    const companionRoot = path.resolve(this.modsDir, modId);
    const relSegments = mod.manifest.companionBridge.script.split('/').filter(Boolean);
    const targetScriptPath = path.resolve(companionRoot, ...relSegments);
    if (!targetScriptPath.startsWith(companionRoot + path.sep)) return null;
    return fs.existsSync(targetScriptPath) ? targetScriptPath : null;
  }

  public getBundle(modId: string): ModBundlePayload {
    if (!isSafeModId(modId)) {
      return { ok: false, modId: String(modId || ''), error: '安全拦截：非法的 Mod ID' };
    }
    const reg = this.readRegistryRaw();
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

    // Build decrypted resolvedConfig exclusively for this Mod Worker
    const pwKeys = getPasswordFieldKeys(mod.manifest);
    const secrets = pwKeys.size > 0 ? this.readSecretsMap(modId) : {};
    const resolvedConfig: Record<string, string | number | boolean> = {
      ...(mod.manifest.config ?? {}),
    };
    for (const k of pwKeys) {
      resolvedConfig[k] = secrets[k] ?? '';
    }

    const publicView = this.maskModForPublicView(mod);
    return {
      ok: true,
      modId,
      manifest: publicView.manifest,
      scriptCode,
      resolvedConfig,
    };
  }

  public updateConfig(
    modId: string,
    patch: Record<string, string | number | boolean>
  ): { ok: boolean; mod?: MeloModItem; error?: string } {
    if (!isSafeModId(modId)) return { ok: false, error: '非法的 Mod ID' };
    const reg = this.readRegistryRaw();
    let updatedMod: MeloModItem | undefined;

    const nextMods = reg.mods.map((m) => {
      if (m.id !== modId) return m;
      const pwKeys = getPasswordFieldKeys(m.manifest);
      const mergedConfig: Record<string, string | number | boolean> = {
        ...(m.manifest.config ?? {}),
      };
      let secretsChanged = false;
      const secrets = pwKeys.size > 0 ? this.readSecretsMap(modId) : {};

      for (const [k, v] of Object.entries(patch || {})) {
        if (!/^[a-zA-Z0-9_.-]{1,40}$/.test(k)) continue;
        if (pwKeys.has(k)) {
          if (typeof v !== 'string') continue;
          if (v === MOD_SECRET_MASK_SENTINEL) {
            // Never overwrite real secret with UI mask placeholder
            continue;
          }
          if (v === '') {
            delete secrets[k];
            secretsChanged = true;
          } else {
            secrets[k] = v.slice(0, MAX_MOD_CONFIG_STRING_LEN);
            secretsChanged = true;
          }
          mergedConfig[k] = '';
          continue;
        }
        if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) {
          mergedConfig[k] = v;
        } else if (typeof v === 'string') {
          mergedConfig[k] = v.slice(0, MAX_MOD_CONFIG_STRING_LEN);
        }
      }

      if (secretsChanged) {
        this.writeSecretsMap(modId, secrets);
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
    return { ok: true, mod: this.maskModForPublicView(updatedMod) };
  }

  public validateNetFetch(modId: string, url: string): { allowed: boolean; normalizedUrl?: string; reason?: string } {
    const reg = this.readRegistryRaw();
    if (reg.safeMode) return { allowed: false, reason: '安全模式已启用' };
    const mod = reg.mods.find((m) => m.id === modId && m.enabled);
    if (!mod) return { allowed: false, reason: 'Mod 不存在或未启用' };
    const perms = mod.grantedPermissions ?? mod.manifest.permissions ?? [];
    return isAllowedModFetchUrl(url, perms, mod.manifest.networkDomains, mod.manifest.localBridgePorts);
  }

  private getKvPath(modId: string): string {
    return path.join(this.modsDir, `${modId}.kv.json`);
  }

  private checkStorageAccess(modId: string): { ok: true } | { ok: false; error: string } {
    if (!isSafeModId(modId)) return { ok: false, error: '安全拦截：非法的 Mod ID' };
    const reg = this.readRegistryRaw();
    if (reg.safeMode) return { ok: false, error: '安全模式已启用，已拒绝 Mod 存储访问' };
    const mod = reg.mods.find((m) => m.id === modId);
    if (!mod) return { ok: false, error: 'Mod 不存在' };
    if (!mod.enabled) return { ok: false, error: 'Mod 未启用，已拒绝存储访问' };
    const perms = mod.grantedPermissions ?? mod.manifest.permissions ?? [];
    if (!perms.includes('storage:kv')) {
      return { ok: false, error: '该 Mod 未获批 storage:kv 权限' };
    }
    return { ok: true };
  }

  public storageGet(modId: string, key: string): unknown {
    if (!SAFE_KV_KEY_RE.test(String(key || ''))) return null;
    if (!this.checkStorageAccess(modId).ok) return null;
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
    const access = this.checkStorageAccess(modId);
    if (!access.ok) return access;
    if (!SAFE_KV_KEY_RE.test(key)) {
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
    writeFileAtomicWithRetry(kvPath, serialized);
    return { ok: true };
  }

  public storageRemove(modId: string, key: string): { ok: boolean; error?: string } {
    return this.storageSet(modId, key, null);
  }

  public storageKeys(modId: string): string[] {
    if (!this.checkStorageAccess(modId).ok) return [];
    const kvPath = this.getKvPath(modId);
    if (!fs.existsSync(kvPath)) return [];
    try {
      const store = JSON.parse(fs.readFileSync(kvPath, 'utf8')) as Record<string, unknown>;
      return Object.keys(store);
    } catch {
      return [];
    }
  }

  public setEnabled(modId: string, enabled: boolean): { safeMode: boolean; mods: MeloModItem[] } {
    const reg = this.readRegistryRaw();
    const updated = reg.mods.map((m) => (m.id === modId ? { ...m, enabled } : m));
    this.writeRegistry({ safeMode: reg.safeMode, mods: updated });
    return {
      safeMode: reg.safeMode,
      mods: updated.map((m) => this.maskModForPublicView(m)),
    };
  }

  public remove(modId: string): { safeMode: boolean; mods: MeloModItem[] } {
    if (!isSafeModId(modId)) return this.list();
    const reg = this.readRegistryRaw();
    const updated = reg.mods.filter((m) => m.id !== modId);
    for (const suffix of ['.melomod.json', '.entry.js', '.kv.json', '.secrets.enc']) {
      try {
        const p = path.join(this.modsDir, `${modId}${suffix}`);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore
      }
    }
    const safeBase = path.resolve(this.modsDir) + path.sep;
    for (const targetDir of [path.resolve(this.modsDir, modId), path.resolve(this.modsDir, '_py', modId)]) {
      try {
        if (targetDir.startsWith(safeBase) && fs.existsSync(targetDir)) {
          fs.rmSync(targetDir, { recursive: true, force: true });
        }
      } catch {
        // ignore
      }
    }
    this.writeRegistry({ safeMode: reg.safeMode, mods: updated });
    return {
      safeMode: reg.safeMode,
      mods: updated.map((m) => this.maskModForPublicView(m)),
    };
  }

  public setSafeMode(safeMode: boolean): { safeMode: boolean; mods: MeloModItem[] } {
    const reg = this.readRegistryRaw();
    const nextSafe = this.envForcedSafeMode || Boolean(safeMode);
    this.writeRegistry({ safeMode: nextSafe, mods: reg.mods });
    return {
      safeMode: nextSafe,
      mods: reg.mods.map((m) => this.maskModForPublicView(m)),
    };
  }
}
