import { BrowserWindow, session } from 'electron';
import type { ProviderId } from '@meloharbor/shared';
import {
  DpapiCredentialVault,
  getProviderPartitionName,
  type StoredProviderCredential,
} from './vault.js';

const CHROME_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

interface ProviderLoginConfig {
  title: string;
  loginUrl: string;
  fallbackLoginUrl?: string;
  width: number;
  height: number;
  cookieUrlFilter: string[];
  requiredAnyCookie: string[];
  userIdCookies: string[];
}

function hasKugouCompleteAuth(allCookies: Electron.Cookie[]): { ok: boolean; userId?: string } {
  const byName = new Map<string, string>();
  for (const c of allCookies) {
    if (c.value) byName.set(c.name, c.value);
  }
  let token = byName.get('t') || '';
  let userId = byName.get('KugooID') || byName.get('userid') || '';

  const compound = byName.get('KuGoo');
  if (compound) {
    const decoded = (() => {
      try {
        return decodeURIComponent(compound);
      } catch {
        return compound;
      }
    })();
    const tMatch = /(?:^|&)t=([^&]+)/.exec(decoded);
    const idMatch = /(?:^|&)KugooID=([^&]+)/i.exec(decoded);
    if (!token && tMatch?.[1]) token = tMatch[1];
    if (!userId && idMatch?.[1]) userId = idMatch[1];
  }

  return {
    ok: token.length > 6 && userId.length > 2 && userId !== '0',
    userId: userId || undefined,
  };
}

function hasQqCompleteAuth(allCookies: Electron.Cookie[]): { ok: boolean; userId?: string } {
  const byName = new Map<string, string>();
  for (const c of allCookies) {
    if (c.value) byName.set(c.name, c.value);
  }
  const key = byName.get('qm_keyst') || byName.get('qqmusic_key') || '';
  const rawUin = byName.get('uin') || byName.get('wxuin') || byName.get('p_uin') || '';
  const cleanUin = rawUin.replace(/^[o0]+/i, '');
  return {
    ok: key.length > 6 && cleanUin.length > 3,
    userId: cleanUin || undefined,
  };
}

const PROVIDER_LOGIN_CONFIG: Record<ProviderId, ProviderLoginConfig> = {
  netease: {
    title: '登录网易云音乐 · 音栈隔离授权窗',
    loginUrl: 'https://music.163.com/#/login',
    width: 640,
    height: 720,
    cookieUrlFilter: ['https://music.163.com'],
    requiredAnyCookie: ['MUSIC_U'],
    userIdCookies: ['__csrf'],
  },
  kugou: {
    title: '登录酷狗音乐 · 音栈隔离授权窗',
    loginUrl: 'https://www.kugou.com/',
    width: 980,
    height: 720,
    cookieUrlFilter: ['https://www.kugou.com', 'https://kugou.com'],
    requiredAnyCookie: ['t', 'KugooID'],
    userIdCookies: ['KugooID', 'userid'],
  },
  qq: {
    title: '登录 QQ 音乐 · 音栈隔离授权窗',
    // /n/ryqq/profile opens QQ Music's official QQ & WeChat QR login modal immediately and loads reliably!
    loginUrl: 'https://y.qq.com/n/ryqq/profile',
    fallbackLoginUrl:
      'https://graph.qq.com/oauth2.0/authorize?response_type=code&client_id=100497308&redirect_uri=https%3A%2F%2Fy.qq.com%2Fportal%2Fwx_redirect.html%3Flogin_type%3D1%26surl%3Dhttps%3A%2F%2Fy.qq.com%2Fn%2Fryqq%2Fprofile&state=state&display=pc',
    width: 980,
    height: 740,
    cookieUrlFilter: ['https://y.qq.com', 'https://qq.com'],
    requiredAnyCookie: ['qm_keyst', 'qqmusic_key'],
    userIdCookies: ['uin', 'wxuin', 'p_uin'],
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
 * dedicated Session Partition with clean Chrome User-Agent and in-partition OAuth popups.
 * Polls for official auth cookies after user scans QR/logs in, encrypts into DPAPI vault, and closes cleanly.
 */
export function openIsolatedProviderLogin(
  provider: ProviderId,
  parentWindow: BrowserWindow | null,
  vault: DpapiCredentialVault
): Promise<StoredProviderCredential | null> {
  const cfg = PROVIDER_LOGIN_CONFIG[provider];
  const partition = getProviderPartitionName(provider);
  const ses = session.fromPartition(partition);
  ses.setUserAgent(CHROME_USER_AGENT);

  return new Promise<StoredProviderCredential | null>((resolve) => {
    let settled = false;
    let triedFallback = false;
    const childPopups = new Set<BrowserWindow>();

    const finish = (cred: StoredProviderCredential | null) => {
      if (settled) return;
      settled = true;
      clearInterval(pollTimer);
      for (const pop of childPopups) {
        if (!pop.isDestroyed()) pop.close();
      }
      childPopups.clear();
      if (!loginWin.isDestroyed()) loginWin.close();
      resolve(cred);
    };

    const loginWin = new BrowserWindow({
      width: cfg.width,
      height: cfg.height,
      title: cfg.title,
      parent: parentWindow ?? undefined,
      modal: false,
      autoHideMenuBar: true,
      backgroundColor: '#ffffff',
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });

    loginWin.webContents.setUserAgent(CHROME_USER_AGENT);

    // Keep QQ / WeChat / KuGou OAuth popups inside the SAME isolated Session Partition!
    loginWin.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) {
        const popup = new BrowserWindow({
          width: 780,
          height: 660,
          title: cfg.title,
          parent: loginWin,
          autoHideMenuBar: true,
          backgroundColor: '#ffffff',
          webPreferences: {
            partition,
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
          },
        });
        popup.webContents.setUserAgent(CHROME_USER_AGENT);
        childPopups.add(popup);
        popup.on('closed', () => childPopups.delete(popup));
        void popup.loadURL(url, { userAgent: CHROME_USER_AGENT });
      }
      return { action: 'deny' };
    });

    // Automatic fallback if primary login page fails to load (e.g., y.qq.com CDN hiccup)
    loginWin.webContents.on('did-fail-load', (_ev, errorCode, _desc, _validatedUrl, isMainFrame) => {
      if (isMainFrame && errorCode !== -3 && cfg.fallbackLoginUrl && !triedFallback && !loginWin.isDestroyed()) {
        triedFallback = true;
        void loginWin.loadURL(cfg.fallbackLoginUrl, { userAgent: CHROME_USER_AGENT });
      }
    });

    let settlingCookies = false;
    const checkCookies = async (immediate = false) => {
      if (settled || settlingCookies) return;
      try {
        const allCookies = await ses.cookies.get({});
        let hasAuth = false;
        let detectedUserId: string | undefined;

        if (provider === 'kugou') {
          const kg = hasKugouCompleteAuth(allCookies);
          hasAuth = kg.ok;
          detectedUserId = kg.userId;
        } else if (provider === 'qq') {
          const qq = hasQqCompleteAuth(allCookies);
          hasAuth = qq.ok;
          detectedUserId = qq.userId;
        } else {
          hasAuth = cfg.requiredAnyCookie.some((name) =>
            allCookies.some((c) => c.name === name && c.value && c.value.length > 4)
          );
          detectedUserId = allCookies.find((c) => cfg.userIdCookies.includes(c.name))?.value;
        }

        if (!hasAuth) return;

        // Allow 600ms for companion cookies (kg_mid, kg_dfid, KuGoo, uin) to finish flushing before closing login window
        if (!immediate) {
          settlingCookies = true;
          await new Promise((r) => setTimeout(r, 600));
          settlingCookies = false;
          if (settled) return;
        }

        const freshCookies = await ses.cookies.get({});
        const cookieHeader = freshCookies.map((c) => `${c.name}=${c.value}`).join('; ');
        if (provider === 'kugou') {
          detectedUserId = hasKugouCompleteAuth(freshCookies).userId || detectedUserId;
        } else if (provider === 'qq') {
          detectedUserId = hasQqCompleteAuth(freshCookies).userId || detectedUserId;
        } else {
          detectedUserId =
            freshCookies.find((c) => cfg.userIdCookies.includes(c.name))?.value || detectedUserId;
        }

        const cred: StoredProviderCredential = {
          provider,
          cookieHeader,
          userId: detectedUserId,
          updatedAt: new Date().toISOString(),
        };
        vault.saveProviderCredential(cred);
        finish(cred);
      } catch {
        settlingCookies = false;
        // Ignore transient cookie read errors while navigating
      }
    };

    const pollTimer = setInterval(() => {
      void checkCookies(false);
    }, 1500);

    loginWin.on('closed', () => {
      if (!settled) {
        // Do one final cookie read in case user closed window right after login
        void checkCookies(true).finally(() => {
          if (!settled) {
            settled = true;
            clearInterval(pollTimer);
            resolve(vault.getProviderCredential(provider));
          }
        });
      }
    });

    void loginWin.loadURL(cfg.loginUrl, { userAgent: CHROME_USER_AGENT });
  });
}
