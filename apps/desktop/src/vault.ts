// SPDX-License-Identifier: GPL-3.0-only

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

export interface CredentialVaultOptions {
  /**
   * Explicit opt-in ONLY for headless unit tests without an OS GUI keyring.
   * Generates a fresh 256-bit cryptographically random ephemeral key held strictly in RAM
   * (NEVER derived from hostname, paths, or constants). Production MUST keep this `false`.
   */
  allowEphemeralTestKey?: boolean;
}

interface VaultDiskFormat {
  version: 1 | 2;
  dpapi: boolean;
  providers: Partial<Record<ProviderId, string>>; // encrypted blobs
  aiApiKey?: string;
  syncAuthToken?: string;
  syncE2eePassphrase?: string;
}

const DPAPI_PREFIX = 'dpapi:';
const EPHEMERAL_PREFIX = 'ephemeral:';

/**
 * OS-Backed Hardware/DPAPI/Keychain Credential Vault (Electron `safeStorage`).
 * - Stores provider cookies/tokens, AI API keys, and sync tokens strictly encrypted in `<userData>/vault.bin`.
 * - FAIL-CLOSED: When OS `safeStorage` encryption is unavailable in production, refuses to persist
 *   credentials rather than downgrading to any derivable or static key.
 * - Never exposes secrets in SQLite, settings JSON, or `.meloscene` exports.
 */
export class DpapiCredentialVault {
  private readonly vaultPath: string;
  private readonly safeStorage: SafeStorageLike;
  private readonly allowEphemeralTestKey: boolean;
  private readonly ephemeralTestKey: Buffer | null;

  constructor(
    userDataDir: string,
    safeStorageImpl: SafeStorageLike,
    options?: CredentialVaultOptions
  ) {
    this.vaultPath = path.join(userDataDir, 'vault.bin');
    this.safeStorage = safeStorageImpl;
    this.allowEphemeralTestKey = Boolean(options?.allowEphemeralTestKey);
    // Ephemeral non-derivable 256-bit random key ONLY when explicitly opted-in for headless unit tests
    this.ephemeralTestKey = this.allowEphemeralTestKey ? crypto.randomBytes(32) : null;
  }

  private encrypt(plain: string): { blob: string; usedDpapi: boolean } {
    if (this.safeStorage.isEncryptionAvailable()) {
      const buf = this.safeStorage.encryptString(plain);
      return { blob: `${DPAPI_PREFIX}${buf.toString('base64')}`, usedDpapi: true };
    }
    if (!this.allowEphemeralTestKey || !this.ephemeralTestKey) {
      throw new Error(
        'OS secure credential storage (DPAPI/Keychain) is unavailable; refusing to persist credentials without OS-backed encryption.'
      );
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.ephemeralTestKey, iv);
    const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      blob: `${EPHEMERAL_PREFIX}${Buffer.concat([iv, tag, enc]).toString('base64')}`,
      usedDpapi: false,
    };
  }

  private decrypt(blob: string, legacyDpapiFlag: boolean): string | null {
    try {
      if (blob.startsWith(DPAPI_PREFIX)) {
        if (!this.safeStorage.isEncryptionAvailable()) return null;
        const buf = Buffer.from(blob.slice(DPAPI_PREFIX.length), 'base64');
        return this.safeStorage.decryptString(buf);
      }
      if (blob.startsWith(EPHEMERAL_PREFIX)) {
        if (!this.ephemeralTestKey) return null;
        const buf = Buffer.from(blob.slice(EPHEMERAL_PREFIX.length), 'base64');
        const iv = buf.subarray(0, 12);
        const tag = buf.subarray(12, 28);
        const enc = buf.subarray(28);
        const decipher = crypto.createDecipheriv('aes-256-gcm', this.ephemeralTestKey, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
      }
      // Backward compatibility for existing v1 DPAPI-encrypted user vault files (dpapi === true ONLY!)
      // Legacy insecure non-DPAPI blobs are intentionally NOT decrypted and require clean re-login.
      if (legacyDpapiFlag && this.safeStorage.isEncryptionAvailable()) {
        const buf = Buffer.from(blob, 'base64');
        return this.safeStorage.decryptString(buf);
      }
      return null;
    } catch {
      return null;
    }
  }

  private readDisk(): VaultDiskFormat {
    if (!fs.existsSync(this.vaultPath)) {
      return { version: 2, dpapi: this.safeStorage.isEncryptionAvailable(), providers: {} };
    }
    try {
      return JSON.parse(fs.readFileSync(this.vaultPath, 'utf8')) as VaultDiskFormat;
    } catch {
      return { version: 2, dpapi: this.safeStorage.isEncryptionAvailable(), providers: {} };
    }
  }

  private writeDisk(data: VaultDiskFormat): void {
    const parentDir = path.dirname(this.vaultPath);
    fs.mkdirSync(parentDir, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(parentDir, 0o700);
      } catch {
        // non-fatal
      }
    }
    const tmp = `${this.vaultPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify({ ...data, version: 2 }, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
      });
      const retryDelaysMs = [25, 60, 140];
      for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
        try {
          fs.renameSync(tmp, this.vaultPath);
          break;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code;
          const transient = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
          if (!transient || attempt === retryDelaysMs.length) throw err;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, retryDelaysMs[attempt]);
        }
      }
    } catch (err) {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch {
        // ignore cleanup error
      }
      throw err;
    }
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(this.vaultPath, 0o600);
      } catch {
        // non-fatal
      }
    }
  }

  public clearAllCredentials(): void {
    if (fs.existsSync(this.vaultPath)) {
      try {
        fs.unlinkSync(this.vaultPath);
      } catch {
        this.writeDisk({
          version: 2,
          dpapi: this.safeStorage.isEncryptionAvailable(),
          providers: {},
        });
      }
    }
  }

  public getProviderCredential(provider: ProviderId): StoredProviderCredential | null {
    const data = this.readDisk();
    const blob = data.providers[provider];
    if (!blob) return null;
    const raw = this.decrypt(blob, Boolean(data.dpapi));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as StoredProviderCredential;
    } catch {
      return null;
    }
  }

  public saveProviderCredential(cred: StoredProviderCredential): void {
    const data = this.readDisk();
    const { blob, usedDpapi } = this.encrypt(JSON.stringify(cred));
    data.dpapi = usedDpapi;
    data.providers[cred.provider] = blob;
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
      const { blob, usedDpapi } = this.encrypt(trimmed);
      data.dpapi = usedDpapi;
      data.aiApiKey = blob;
    }
    this.writeDisk(data);
  }

  public getAiApiKey(): string | null {
    const data = this.readDisk();
    if (!data.aiApiKey) return null;
    return this.decrypt(data.aiApiKey, Boolean(data.dpapi));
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
      const { blob, usedDpapi } = this.encrypt(trimmed);
      data.dpapi = usedDpapi;
      data.syncAuthToken = blob;
    }
    this.writeDisk(data);
  }

  public getSyncAuthToken(): string | null {
    const data = this.readDisk();
    if (!data.syncAuthToken) return null;
    return this.decrypt(data.syncAuthToken, Boolean(data.dpapi));
  }

  public hasSyncAuthToken(): boolean {
    const data = this.readDisk();
    return Boolean(data.syncAuthToken);
  }

  public setSyncE2eePassphrase(passphrase: string): void {
    const data = this.readDisk();
    const trimmed = passphrase.trim();
    if (!trimmed) {
      delete data.syncE2eePassphrase;
    } else {
      const { blob, usedDpapi } = this.encrypt(trimmed);
      data.dpapi = usedDpapi;
      data.syncE2eePassphrase = blob;
    }
    this.writeDisk(data);
  }

  public getSyncE2eePassphrase(): string | null {
    const data = this.readDisk();
    if (!data.syncE2eePassphrase) return null;
    return this.decrypt(data.syncE2eePassphrase, Boolean(data.dpapi));
  }

  public hasSyncE2eePassphrase(): boolean {
    const data = this.readDisk();
    return Boolean(data.syncE2eePassphrase);
  }

  public getVaultFilePath(): string {
    return this.vaultPath;
  }
}

export function getProviderPartitionName(provider: ProviderId): string {
  return `persist:meloharbor-provider-${provider}`;
}
