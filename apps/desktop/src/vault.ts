// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ProviderId } from '@meloharbor/shared';

export interface StoredProviderCredential {
  provider: ProviderId;
  cookieHeader: string;
  userId?: string;
  token?: string;
  serverUrl?: string;
  username?: string;
  secret?: string;
  serverName?: string;
  updatedAt: string;
}

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

interface VaultDiskFormat {
  version: 1;
  dpapi: boolean;
  providers: Partial<Record<ProviderId, string>>; // base64 encrypted blobs
  aiApiKey?: string; // base64 encrypted blob
  syncAuthToken?: string; // base64 encrypted blob (E8.3)
}

/**
 * Windows DPAPI (Electron safeStorage) Credential Vault.
 * Stores provider cookies/tokens & AI API keys strictly encrypted in <userData>/vault.bin.
 * Never exposes secrets in SQLite, settings JSON, or .meloscene exports.
 */
export class DpapiCredentialVault {
  private readonly vaultPath: string;
  private readonly safeStorage: SafeStorageLike;
  private readonly fallbackKey: Buffer;

  constructor(userDataDir: string, safeStorageImpl: SafeStorageLike) {
    this.vaultPath = path.join(userDataDir, 'vault.bin');
    this.safeStorage = safeStorageImpl;
    // Machine-scoped AES-256-GCM fallback ONLY used in non-GUI unit test environments
    this.fallbackKey = crypto
      .createHash('sha256')
      .update(`meloharbor-vault:${userDataDir}:${process.env.COMPUTERNAME ?? 'local'}`)
      .digest();
  }

  private encrypt(plain: string): { b64: string; usedDpapi: boolean } {
    if (this.safeStorage.isEncryptionAvailable()) {
      const buf = this.safeStorage.encryptString(plain);
      return { b64: buf.toString('base64'), usedDpapi: true };
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.fallbackKey, iv);
    const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return { b64: Buffer.concat([iv, tag, enc]).toString('base64'), usedDpapi: false };
  }

  private decrypt(b64: string, usedDpapi: boolean): string | null {
    try {
      const buf = Buffer.from(b64, 'base64');
      if (usedDpapi) {
        return this.safeStorage.decryptString(buf);
      }
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const enc = buf.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.fallbackKey, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }

  private readDisk(): VaultDiskFormat {
    if (!fs.existsSync(this.vaultPath)) {
      return { version: 1, dpapi: this.safeStorage.isEncryptionAvailable(), providers: {} };
    }
    try {
      return JSON.parse(fs.readFileSync(this.vaultPath, 'utf8')) as VaultDiskFormat;
    } catch {
      return { version: 1, dpapi: this.safeStorage.isEncryptionAvailable(), providers: {} };
    }
  }

  private writeDisk(data: VaultDiskFormat): void {
    fs.mkdirSync(path.dirname(this.vaultPath), { recursive: true });
    const tmp = `${this.vaultPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.vaultPath);
  }

  public getProviderCredential(provider: ProviderId): StoredProviderCredential | null {
    const data = this.readDisk();
    const blob = data.providers[provider];
    if (!blob) return null;
    const raw = this.decrypt(blob, data.dpapi);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as StoredProviderCredential;
    } catch {
      return null;
    }
  }

  public saveProviderCredential(cred: StoredProviderCredential): void {
    const data = this.readDisk();
    const { b64, usedDpapi } = this.encrypt(JSON.stringify(cred));
    data.dpapi = usedDpapi;
    data.providers[cred.provider] = b64;
    this.writeDisk(data);
  }

  public deleteProviderCredential(provider: ProviderId): void {
    const data = this.readDisk();
    if (provider in data.providers) {
      delete data.providers[provider];
      this.writeDisk(data);
    }
  }

  public setAiApiKey(apiKey: string): void {
    const data = this.readDisk();
    const trimmed = apiKey.trim();
    if (!trimmed) {
      delete data.aiApiKey;
    } else {
      const { b64, usedDpapi } = this.encrypt(trimmed);
      data.dpapi = usedDpapi;
      data.aiApiKey = b64;
    }
    this.writeDisk(data);
  }

  public getAiApiKey(): string | null {
    const data = this.readDisk();
    if (!data.aiApiKey) return null;
    return this.decrypt(data.aiApiKey, data.dpapi);
  }

  public hasAiApiKey(): boolean {
    const data = this.readDisk();
    return Boolean(data.aiApiKey);
  }

  public setSyncAuthToken(token: string): void {
    const data = this.readDisk();
    const trimmed = token.trim();
    if (!trimmed) {
      delete data.syncAuthToken;
    } else {
      const { b64, usedDpapi } = this.encrypt(trimmed);
      data.dpapi = usedDpapi;
      data.syncAuthToken = b64;
    }
    this.writeDisk(data);
  }

  public getSyncAuthToken(): string | null {
    const data = this.readDisk();
    if (!data.syncAuthToken) return null;
    return this.decrypt(data.syncAuthToken, data.dpapi);
  }

  public hasSyncAuthToken(): boolean {
    const data = this.readDisk();
    return Boolean(data.syncAuthToken);
  }

  public getVaultFilePath(): string {
    return this.vaultPath;
  }
}

export function getProviderPartitionName(provider: ProviderId): string {
  return `persist:meloharbor-provider-${provider}`;
}
