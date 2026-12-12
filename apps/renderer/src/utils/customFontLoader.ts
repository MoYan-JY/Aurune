// SPDX-License-Identifier: GPL-3.0-only

import type { CustomLyricFont } from '@meloharbor/shared';

export const SUPPORTED_CUSTOM_FONT_EXTENSIONS = ['.ttf', '.otf', '.woff', '.woff2'] as const;
export const MAX_CUSTOM_FONT_BYTES = 28 * 1024 * 1024; // 28 MB (covers full CJK TrueType/OpenType fonts)
export const MAX_CUSTOM_FONT_COUNT = 30;

const DB_NAME = 'aurune_custom_fonts_v1';
const DB_VERSION = 1;
const STORE_NAME = 'fonts';

const memoryBinaryCache = new Map<string, ArrayBuffer>();
const loadedFontFaces = new Map<string, FontFace>();
let customFontRevision = 0;

/** Monotonic counter incremented whenever a custom font finishes loading or is removed. */
export function getCustomFontRevision(): number {
  return customFontRevision;
}

export function bumpCustomFontRevision(): void {
  customFontRevision += 1;
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent('aurune:custom-fonts-changed', { detail: { revision: customFontRevision } }));
    } catch {
      // Ignore synthetic environment without CustomEvent
    }
  }
}

export interface FontValidationResult {
  ok: boolean;
  ext?: string;
  displayName?: string;
  error?: string;
}

/** Pure file validator for custom font uploads (safe for unit tests & UI). */
export function validateCustomFontFile(file: { name: string; size: number }): FontValidationResult {
  const rawName = (file.name || '').trim();
  if (!rawName) {
    return { ok: false, error: '无效的字体文件名' };
  }
  const dotIdx = rawName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? rawName.slice(dotIdx).toLowerCase() : '';
  if (!SUPPORTED_CUSTOM_FONT_EXTENSIONS.includes(ext as (typeof SUPPORTED_CUSTOM_FONT_EXTENSIONS)[number])) {
    return {
      ok: false,
      error: `不支持的字体格式（${ext || '未知'}），仅支持 .ttf / .otf / .woff / .woff2`,
    };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, error: '字体文件为空，无法导入' };
  }
  if (file.size > MAX_CUSTOM_FONT_BYTES) {
    return {
      ok: false,
      error: `字体文件过大（${(file.size / (1024 * 1024)).toFixed(1)} MB），单个字体上限 28 MB`,
    };
  }
  const baseName = rawName
    .slice(0, dotIdx)
    .replace(/[\0\r\n\t]+/g, ' ')
    .replace(/[_-]+/g, ' ')
    .trim();
  const displayName = (baseName || '自定义字体').slice(0, 36);
  return { ok: true, ext: ext.slice(1), displayName };
}

export function formatFontSizeLabel(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '本地字体';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function openFontDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveFontBinary(id: string, buffer: ArrayBuffer): Promise<void> {
  memoryBinaryCache.set(id, buffer.slice(0));
  const db = await openFontDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({ id, buffer: buffer.slice(0), updatedAt: Date.now() });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve();
    }
  });
}

async function loadFontBinary(id: string): Promise<ArrayBuffer | null> {
  const cached = memoryBinaryCache.get(id);
  if (cached) return cached;
  const db = await openFontDb();
  if (!db) return null;
  return new Promise<ArrayBuffer | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => {
        const rec = req.result as { id: string; buffer?: ArrayBuffer } | undefined;
        const buf = rec?.buffer instanceof ArrayBuffer ? rec.buffer : null;
        if (buf) memoryBinaryCache.set(id, buf);
        db.close();
        resolve(buf);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(null);
    }
  });
}

async function deleteFontBinaryFromDb(id: string): Promise<void> {
  memoryBinaryCache.delete(id);
  const db = await openFontDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve();
    }
  });
}

async function registerFontFace(id: string, familyName: string, source: ArrayBuffer | string): Promise<boolean> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) {
    return true;
  }
  if (loadedFontFaces.has(id)) return true;
  const faceSource = typeof source === 'string' ? `url(${source})` : source.slice(0);
  const face = new FontFace(familyName, faceSource, { weight: '100 900', style: 'normal' });
  await face.load();
  document.fonts.add(face);
  loadedFontFaces.set(id, face);
  return true;
}

/**
 * Validates, loads via browser FontFace API, persists binary into IndexedDB,
 * and returns lightweight `CustomLyricFont` metadata safe for settings JSON.
 */
export async function importCustomFontFile(file: File): Promise<CustomLyricFont> {
  const check = validateCustomFontFile(file);
  if (!check.ok || !check.ext || !check.displayName) {
    throw new Error(check.error || '字体校验失败');
  }

  const buffer = await file.arrayBuffer();
  if (!buffer || buffer.byteLength <= 0) {
    throw new Error('读取字体文件失败');
  }

  const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const id: `custom_${string}` = `custom_${suffix}`;
  const familyName = `AuruneCustom_${suffix}`;
  const cssFamily = `"${familyName}", "PingFang SC", "Microsoft YaHei UI", sans-serif`;

  try {
    await registerFontFace(id, familyName, buffer);
  } catch {
    throw new Error('字体文件解析失败，请确认文件未损坏且为有效的 TTF / OTF / WOFF / WOFF2 字体');
  }

  await saveFontBinary(id, buffer);
  bumpCustomFontRevision();

  return {
    id,
    name: check.displayName,
    familyName,
    cssFamily,
    format: check.ext,
    sizeBytes: buffer.byteLength,
    addedAt: Date.now(),
  };
}

/**
 * Synchronizes all saved custom fonts into `document.fonts` on startup or settings update,
 * and unregisters any deleted custom fonts cleanly.
 */
export async function syncCustomFontsToDocument(
  customFonts: readonly CustomLyricFont[] | null | undefined
): Promise<void> {
  const list = Array.isArray(customFonts) ? customFonts : [];
  const activeIds = new Set(list.map((f) => f.id));
  let changed = false;

  // Unload removed custom fonts
  for (const [id, face] of loadedFontFaces.entries()) {
    if (!activeIds.has(id as `custom_${string}`)) {
      try {
        document?.fonts?.delete?.(face);
      } catch {
        // ignore
      }
      loadedFontFaces.delete(id);
      changed = true;
    }
  }

  // Ensure every active custom font is registered in document.fonts
  for (const font of list) {
    if (!font?.id || !font.familyName) continue;
    if (loadedFontFaces.has(font.id)) continue;
    try {
      const buf = await loadFontBinary(font.id);
      if (buf) {
        await registerFontFace(font.id, font.familyName, buf);
        changed = true;
      } else if (font.dataUrl) {
        await registerFontFace(font.id, font.familyName, font.dataUrl);
        changed = true;
      }
    } catch {
      // Non-fatal: keep app responsive even if an old font binary went missing
    }
  }

  if (changed) {
    bumpCustomFontRevision();
  }
}

/**
 * Loads a single custom font by ID directly from shared IndexedDB
 * (used by secondary windows like Desktop Floating Lyrics overlay).
 */
export async function ensureCustomFontLoadedById(fontId?: string | null): Promise<void> {
  if (!fontId || !fontId.startsWith('custom_')) return;
  if (loadedFontFaces.has(fontId)) return;
  const familyName = `AuruneCustom_${fontId.slice(7)}`;
  try {
    const buf = await loadFontBinary(fontId);
    if (buf) {
      await registerFontFace(fontId, familyName, buf);
      bumpCustomFontRevision();
    }
  } catch {
    // non-fatal
  }
}

/** Removes a custom font from `document.fonts`, memory cache, and IndexedDB. */
export async function removeCustomFontBinary(id: string): Promise<void> {
  const face = loadedFontFaces.get(id);
  if (face) {
    try {
      document?.fonts?.delete?.(face);
    } catch {
      // ignore
    }
    loadedFontFaces.delete(id);
  }
  await deleteFontBinaryFromDb(id);
  bumpCustomFontRevision();
}
