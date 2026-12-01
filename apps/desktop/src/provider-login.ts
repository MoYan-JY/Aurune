import { BrowserWindow, session } from 'electron';
import type { ProviderId } from '@meloharbor/shared';
import {
  DpapiCredentialVault,
  getProviderPartitionName,
  type StoredProviderCredential,
} from './vault.js';

interface ProviderLoginConfig {
  title: string;
  loginUrl: string;
  cookieUrlFilter: string[];
  requiredAnyCookie: string[];
  userIdCookies: string[];
}

const PROVIDER_LOGIN_CONFIG: Record<ProviderId, ProviderLoginConfig> = {
  netease: {
    title: '登录网易云音乐 · 音栈隔离授权窗',
    loginUrl: 'https://music.163.com/#/login',
    cookieUrlFilter: ['https://music.163.com'],
    requiredAnyCookie: ['MUSIC_U'],
    userIdCookies: ['__csrf'],
  },
  kugou: {
    title: '登录酷狗音乐 · 音栈隔离授权窗',
    loginUrl: 'https://www.kugou.com/',
    cookieUrlFilter: ['https://www.kugou.com', 'https://kugou.com'],
    requiredAnyCookie: ['t', 'KugooID'],
    userIdCookies: ['KugooID', 'userid'],
  },
  qq: {
    title: '登录 QQ 音乐 · 音栈隔离授权窗',
    loginUrl: 'https://y.qq.com/',
    cookieUrlFilter: ['https://y.qq.com', 'https://qq.com'],
    requiredAnyCookie: ['qm_keyst', 'qqmusic_key'],
    userIdCookies: ['uin', 'wxuin'],
  },
};

export async function clearProviderSessionPartition(provider: ProviderId): Promise<void> {
  const partName = getProviderPartitionName(provider);
  const ses = session.fromPartition(partName);
  await ses.clearStorageData({
    storages: [
      'cookies',
      'filesystem',
      'indexdb',
      'localstorage',
      'shadercache',
      'websql',
      'serviceworkers',
      'cachestorage',
    ],
  });
  await ses.clearCache();
}

/**
 * Opens an isolated sandboxed Electron BrowserWindow in the provider's own
 * dedicated Session Partition. Polls for official auth cookies after user scans QR/logs in,
 * encrypts session cookie into Windows DPAPI vault, and closes automatically.
 */
export function openIsolatedProviderLogin(
  provider: ProviderId,
  parentWindow: BrowserWindow | null,
  vault: DpapiCredentialVault
): Promise<StoredProviderCredential | null> {
  const cfg = PROVIDER_LOGIN_CONFIG[provider];
  const partition = getProviderPartitionName(provider);
  const ses = session.fromPartition(partition);

  return new Promise<StoredProviderCredential | null>((resolve) => {
    let settled = false;
    const finish = (cred: StoredProviderCredential | null) => {
      if (settled) return;
      settled = true;
      clearInterval(pollTimer);
      if (!loginWin.isDestroyed()) loginWin.close();
      resolve(cred);
    };

    const loginWin = new BrowserWindow({
      width: 560,
      height: 700,
      title: cfg.title,
      parent: parentWindow ?? undefined,
      modal: false,
      autoHideMenuBar: true,
      backgroundColor: '#121a20',
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });

    const checkCookies = async () => {
      if (settled) return;
      try {
        const allCookies = await ses.cookies.get({});
        const hasAuth = cfg.requiredAnyCookie.some((name) =>
          allCookies.some((c) => c.name === name && c.value && c.value.length > 4)
        );
        if (!hasAuth) return;

        const cookieHeader = allCookies.map((c) => `${c.name}=${c.value}`).join('; ');
        const uidCookie = allCookies.find((c) => cfg.userIdCookies.includes(c.name));
        const cred: StoredProviderCredential = {
          provider,
          cookieHeader,
          userId: uidCookie?.value,
          updatedAt: new Date().toISOString(),
        };
        vault.saveProviderCredential(cred);
        finish(cred);
      } catch {
        // Ignore transient cookie read errors while navigating
      }
    };

    const pollTimer = setInterval(() => {
      void checkCookies();
    }, 1500);

    loginWin.on('closed', () => {
      if (!settled) {
        // Do one final cookie read in case user closed window right after login
        void checkCookies().finally(() => {
          if (!settled) {
            settled = true;
            clearInterval(pollTimer);
            resolve(vault.getProviderCredential(provider));
          }
        });
      }
    });

    void loginWin.loadURL(cfg.loginUrl);
  });
}
