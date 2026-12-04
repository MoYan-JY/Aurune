// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import fs from 'node:fs';
import path from 'node:path';
import {
  BUILTIN_STAGE_MODE_IDS,
  type BuiltinStageModeId,
  type MeloModItem,
  type MeloModManifest,
  type StageModeTuning,
} from '@meloharbor/shared';

const BUILTIN_ID_SET = new Set<string>(BUILTIN_STAGE_MODE_IDS);
const VALID_MOD_ID_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/;
const VALID_HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const FORBIDDEN_SNIPPET_RE =
  /(<script|javascript:|expression\s*\(|url\s*\(|@import|eval\s*\(|new\s+function|__proto__|constructor|prototype|document\.|window\.)/i;
const SAFE_CSS_VALUE_RE = /^(#[0-9a-fA-F]{3,8}|[0-9.]+(px|rem|em|%|s|ms)?|rgba?\(\s*[0-9.,\s]+\)|[a-zA-Z0-9,\s.-]{1,40})$/;

export interface MeloModValidationResult {
  valid: boolean;
  manifest?: MeloModManifest;
  error?: string;
}

/**
 * E8.4 Strict Declarative MeloMod Manifest Validator (Clean-Room Sandbox).
 * Allows ONLY declarative visual tokens, stage preset tuning, and CSS custom properties.
 * Rejects arbitrary JavaScript, CSS url()/expression(), script tags, or prototype pollution.
 */
export function validateMeloModManifest(raw: unknown): MeloModValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'melomod.json 必须是有效的 JSON 对象' };
  }

  const serialized = JSON.stringify(raw);
  if (serialized.length > 64 * 1024) {
    return { valid: false, error: 'melomod.json 体积超过 64 KB 安全上限' };
  }
  if (FORBIDDEN_SNIPPET_RE.test(serialized)) {
    return { valid: false, error: '安全沙箱拦截：检测到禁止的脚本、原型链或外链注入字段' };
  }

  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 1) {
    return { valid: false, error: '不支持的 schemaVersion（当前仅支持 1）' };
  }

  const id = String(obj.id || '').trim().toLowerCase();
  if (!VALID_MOD_ID_RE.test(id)) {
    return { valid: false, error: 'id 格式非法（仅允许 2-40 位小写字母/数字/连字符/下划线）' };
  }
  if (BUILTIN_ID_SET.has(id)) {
    return { valid: false, error: `id "${id}" 与内置舞台保留名冲突` };
  }

  const name = String(obj.name || '').trim().slice(0, 48);
  const version = String(obj.version || '1.0.0').trim().slice(0, 24);
  const author = String(obj.author || 'Anonymous').trim().slice(0, 48);
  if (!name) {
    return { valid: false, error: '缺少主题包名称 (name)' };
  }

  const description = obj.description ? String(obj.description).trim().slice(0, 160) : undefined;
  const badgeText = obj.badgeText ? String(obj.badgeText).trim().slice(0, 12) : 'MOD';

  const baseEngineRaw = obj.baseEngine;
  const baseEngine: MeloModManifest['baseEngine'] =
    baseEngineRaw === 'canvas2d' || baseEngineRaw === 'dom_editorial' || baseEngineRaw === 'three_spatial'
      ? baseEngineRaw
      : 'three_spatial';

  let baseStageMode: BuiltinStageModeId = 'nebula_vortex';
  if (obj.baseStageMode !== undefined) {
    const candidate = String(obj.baseStageMode);
    if (!BUILTIN_ID_SET.has(candidate)) {
      return { valid: false, error: `无效的 baseStageMode: ${candidate}` };
    }
    baseStageMode = candidate as BuiltinStageModeId;
  }

  let accentColor: string | undefined;
  if (obj.accentColor !== undefined && obj.accentColor !== '') {
    const hex = String(obj.accentColor).trim();
    if (!VALID_HEX_COLOR_RE.test(hex)) {
      return { valid: false, error: 'accentColor 必须为 6 位十六进制色值（如 #e6c37a）' };
    }
    accentColor = hex;
  }

  const cssVariables: Record<string, string> = {};
  if (obj.cssVariables && typeof obj.cssVariables === 'object' && !Array.isArray(obj.cssVariables)) {
    const entries = Object.entries(obj.cssVariables as Record<string, unknown>);
    if (entries.length > 12) {
      return { valid: false, error: 'cssVariables 最多允许声明 12 个安全变量' };
    }
    for (const [k, v] of entries) {
      if (!k.startsWith('--mh-')) {
        return { valid: false, error: `cssVariables 键名必须以 --mh- 开头：${k}` };
      }
      const val = String(v ?? '').trim();
      if (!SAFE_CSS_VALUE_RE.test(val)) {
        return { valid: false, error: `cssVariables "${k}" 的值未通过安全校验` };
      }
      cssVariables[k] = val;
    }
  }

  const modeTuning: Partial<StageModeTuning> = {};
  if (obj.modeTuning && typeof obj.modeTuning === 'object' && !Array.isArray(obj.modeTuning)) {
    const t = obj.modeTuning as Record<string, unknown>;
    const clampNum = (v: unknown, min: number, max: number): number | undefined => {
      if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
      return Math.max(min, Math.min(max, v));
    };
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

  return {
    valid: true,
    manifest: {
      schemaVersion: 1,
      id,
      name,
      version,
      author,
      description,
      baseEngine,
      baseStageMode,
      accentColor,
      cssVariables: Object.keys(cssVariables).length > 0 ? cssVariables : undefined,
      modeTuning: Object.keys(modeTuning).length > 0 ? modeTuning : undefined,
      badgeText,
    },
  };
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
          validMods.push({
            id: check.manifest.id,
            manifest: check.manifest,
            enabled: Boolean(item.enabled),
            installedAt: String(item.installedAt || new Date().toISOString()),
            sourceFileName: String(item.sourceFileName || `${check.manifest.id}.melomod.json`),
            stageModeId: `mod:${check.manifest.id}`,
            validationError: null,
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
    const reg = this.readRegistry();
    const item: MeloModItem = {
      id: manifest.id,
      manifest,
      enabled: !reg.safeMode,
      installedAt: new Date().toISOString(),
      sourceFileName,
      stageModeId: `mod:${manifest.id}`,
      validationError: null,
    };

    fs.mkdirSync(this.modsDir, { recursive: true });
    fs.writeFileSync(
      path.join(this.modsDir, `${manifest.id}.melomod.json`),
      JSON.stringify(manifest, null, 2),
      'utf8'
    );

    const others = reg.mods.filter((m) => m.id !== manifest.id);
    this.writeRegistry({ safeMode: reg.safeMode, mods: [item, ...others] });
    return { ok: true, mod: item };
  }

  public setEnabled(modId: string, enabled: boolean): { safeMode: boolean; mods: MeloModItem[] } {
    const reg = this.readRegistry();
    const updated = reg.mods.map((m) => (m.id === modId ? { ...m, enabled } : m));
    this.writeRegistry({ safeMode: reg.safeMode, mods: updated });
    return { safeMode: reg.safeMode, mods: updated };
  }

  public remove(modId: string): { safeMode: boolean; mods: MeloModItem[] } {
    const reg = this.readRegistry();
    const updated = reg.mods.filter((m) => m.id !== modId);
    const modFile = path.join(this.modsDir, `${modId}.melomod.json`);
    try {
      if (fs.existsSync(modFile)) fs.unlinkSync(modFile);
    } catch {
      // non-fatal
    }
    this.writeRegistry({ safeMode: reg.safeMode, mods: updated });
    return { safeMode: reg.safeMode, mods: updated };
  }

  public setSafeMode(safeMode: boolean): { safeMode: boolean; mods: MeloModItem[] } {
    const reg = this.readRegistry();
    const effective = this.envForcedSafeMode ? true : Boolean(safeMode);
    this.writeRegistry({ safeMode: effective, mods: reg.mods });
    return { safeMode: effective, mods: reg.mods };
  }
}
