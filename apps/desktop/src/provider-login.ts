import crypto from 'node:crypto';
import { BrowserWindow, net, session } from 'electron';
import type { ProviderId } from '@meloharbor/shared';
import {
  DpapiCredentialVault,
  getProviderPartitionName,
  type StoredProviderCredential,
} from './vault.js';

const CHROME_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

const KUGOU_APP_ID = '1005';
const KUGOU_CLIENT_VER = '12569';
const KUGOU_SIGN_SALT = 'OIlwieks28dk2k092lksi2UIkp';

function signKugouParams(params: Record<string, string>): string {
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('');
  return crypto
    .createHash('md5')
    .update(KUGOU_SIGN_SALT + sorted + KUGOU_SIGN_SALT)
    .digest('hex')
    .toLowerCase();
}

function signKugouRegister(params: Record<string, string>): string {
  const vals = Object.values(params)
    .map((v) => String(v ?? ''))
    .sort()
    .join('');
  return crypto
    .createHash('md5')
    .update(`1014${vals}1014`)
    .digest('hex')
    .toLowerCase();
}

async function registerKugouDeviceDfid(mid: string): Promise<string> {
  try {
    const bodyB64 = Buffer.from(
      JSON.stringify({ mid, uuid: '', appid: '1014', userid: '0' })
    ).toString('base64');
    const params: Record<string, string> = {
      mid,
      uuid: '',
      appid: '1014',
      userid: '0',
      'p.token': '',
      platid: '4',
    };
    params.signature = signKugouRegister(params);
    const res = await net.fetch(
      `https://userservice.kugou.com/risk/v1/r_register_dev?${new URLSearchParams(params).toString()}`,
      {
        method: 'POST',
        body: bodyB64,
        headers: { 'User-Agent': CHROME_USER_AGENT },
        bypassCustomProtocolHandlers: true,
      }
    );
    const json = (await res.json()) as { status?: number; data?: { dfid?: string } };
    if (json.status === 1 && json.data?.dfid) {
      return json.data.dfid;
    }
  } catch {
    // Graceful fallback if device registration endpoint is momentarily unreachable
  }
  return '-';
}

function escapeHtmlText(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildKugouQrHtml(params: {
  qrDataUrl: string;
  statusText: string;
  subText: string;
  expired?: boolean;
  error?: boolean;
}): string {
  const imgBlock = params.qrDataUrl
    ? `<div class="qr-box ${params.expired ? 'expired' : ''}">
         <img src="${params.qrDataUrl}" alt="酷狗官方登录二维码" />
         ${params.expired ? '<a class="refresh-overlay" href="https://meloharbor.local/refresh-qr">二维码已过期<br/>点击刷新</a>' : ''}
       </div>`
    : `<div class="qr-box loading"><span>${escapeHtmlText(params.error ? '二维码获取失败' : '正在生成酷狗官方二维码…')}</span></div>`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<style>
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden;
    background: radial-gradient(circle at 50% 24%, #1a1610 0%, #0a0907 58%, #040404 100%);
    color: #fffdf8;
    font-family: 'Segoe UI Variable Display', 'Microsoft YaHei UI', system-ui, sans-serif;
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    user-select: none;
  }
  .card {
    width: 348px; padding: 28px 24px 24px; border-radius: 24px;
    background: linear-gradient(155deg, rgba(255,255,255,0.06), rgba(10,8,6,0.42));
    border: 1px solid rgba(230, 195, 122, 0.34);
    box-shadow: 0 24px 60px rgba(0,0,0,0.68), inset 0 1px 0 rgba(255,255,255,0.28);
    display: flex; flex-direction: column; align-items: center; text-align: center;
  }
  .brand {
    display: inline-flex; align-items: center; gap: 9px; margin-bottom: 6px;
  }
  .badge {
    width: 24px; height: 24px; border-radius: 7px; background: #1e88ff;
    display: inline-flex; align-items: center; justify-content: center;
    font-weight: 800; font-size: 14px; color: #fff;
  }
  .title { font-size: 17px; font-weight: 600; letter-spacing: 0.4px; }
  .hint { font-size: 12px; color: rgba(236, 222, 194, 0.72); margin-bottom: 18px; }
  .qr-box {
    position: relative; width: 214px; height: 214px; padding: 12px;
    border-radius: 18px; background: #ffffff;
    box-shadow: 0 14px 36px rgba(0,0,0,0.48), 0 0 0 1px rgba(230,195,122,0.45);
    display: flex; align-items: center; justify-content: center;
    box-sizing: border-box;
  }
  .qr-box img { width: 100%; height: 100%; display: block; image-rendering: pixelated; }
  .qr-box.loading { background: rgba(255,255,255,0.06); color: #e6c37a; font-size: 12px; }
  .qr-box.expired img { opacity: 0.18; filter: blur(2px); }
  .refresh-overlay {
    position: absolute; inset: 0; border-radius: 18px;
    background: rgba(10, 9, 7, 0.76); color: #f6e4bc;
    display: flex; align-items: center; justify-content: center;
    text-decoration: none; font-size: 13px; font-weight: 600; line-height: 1.6;
  }
  .status {
    margin-top: 18px; font-size: 13px; font-weight: 500;
    color: ${params.error ? '#ff9c8a' : '#f6e4bc'};
  }
  .sub {
    margin-top: 6px; font-size: 11px; color: rgba(235,228,214,0.58);
    line-height: 1.5; min-height: 18px;
  }
  .btn {
    margin-top: 16px; display: inline-block; padding: 7px 18px; border-radius: 999px;
    border: 1px solid rgba(230,195,122,0.42); background: rgba(230,195,122,0.12);
    color: #fffdf8; text-decoration: none; font-size: 12px;
  }
  .btn:hover { background: rgba(230,195,122,0.26); }
  .foot {
    margin-top: 16px; font-size: 10px; color: rgba(230,214,184,0.42);
  }
</style>
</head>
<body>
  <div class="card">
    <div class="brand">
      <span class="badge">K</span>
      <span class="title">酷狗音乐 · 官方扫码授权</span>
    </div>
    <div class="hint">直连酷狗云歌单协议 · Windows DPAPI 硬件加密</div>
    ${imgBlock}
    <div class="status">${escapeHtmlText(params.statusText)}</div>
    <div class="sub">${escapeHtmlText(params.subText)}</div>
    <a class="btn" href="https://meloharbor.local/refresh-qr">刷新二维码</a>
    <div class="foot">支持「我喜欢」与全部自建/收藏云歌单同步</div>
  </div>
</body>
</html>`;
}

/**
 * Opens an isolated official KuGou App QR authorization window (appid=1005).
 * Unlike www.kugou.com web cookies (a_id=1014, which KuGou cloudlist rejects with 20010),
 * scanning this official KuGou App QR issues a genuine appid=1005 session token that unlocks
 * v7/get_all_list & v4/get_list_all_file full cloud playlist sync!
 */
function openKugouAppQrLogin(
  parentWindow: BrowserWindow | null,
  vault: DpapiCredentialVault
): Promise<StoredProviderCredential | null> {
  const partition = getProviderPartitionName('kugou');
  const uuid = crypto.createHash('md5').update(`mh-kg-${crypto.randomUUID()}`).digest('hex');
  // Official KuGou Android/Gateway mid is the decimal BigInt representation of the 128-bit device UUID hash
  const mid = BigInt(`0x${uuid}`).toString(10);

  return new Promise<StoredProviderCredential | null>((resolve) => {
    let settled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let currentQrKey = '';
    let currentQrImg = '';
    let deviceDfid = '-';

    const finish = (cred: StoredProviderCredential | null) => {
      if (settled) return;
      settled = true;
      if (pollTimer) clearInterval(pollTimer);
      if (!qrWin.isDestroyed()) qrWin.close();
      resolve(cred);
    };

    const qrWin = new BrowserWindow({
      width: 440,
      height: 550,
      resizable: false,
      title: '登录酷狗音乐 · 音栈官方扫码授权',
      parent: parentWindow ?? undefined,
      modal: false,
      autoHideMenuBar: true,
      backgroundColor: '#0a0907',
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });

    const renderPage = (opts: Parameters<typeof buildKugouQrHtml>[0]) => {
      if (settled || qrWin.isDestroyed()) return;
      const html = buildKugouQrHtml(opts);
      void qrWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    };

    const fetchNewQr = async () => {
      if (settled) return;
      currentQrKey = '';
      renderPage({
        qrDataUrl: '',
        statusText: '正在连接酷狗官方登录服务…',
        subText: '请稍候片刻',
      });
      try {
        if (deviceDfid === '-') {
          deviceDfid = await registerKugouDeviceDfid(mid);
        }
        const params: Record<string, string> = {
          appid: KUGOU_APP_ID,
          clientver: KUGOU_CLIENT_VER,
          clienttime: String(Math.floor(Date.now() / 1000)),
          mid,
          uuid,
          dfid: deviceDfid,
          plat: '4',
          qrcode_txt: `https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=${KUGOU_APP_ID}&`,
          type: '1',
        };
        params.signature = signKugouParams(params);
        const res = await net.fetch(
          `https://login-user.kugou.com/v2/qrcode?${new URLSearchParams(params).toString()}`,
          {
            headers: { 'User-Agent': CHROME_USER_AGENT },
            bypassCustomProtocolHandlers: true,
          }
        );
        const json = (await res.json()) as {
          status?: number;
          error_code?: number;
          data?: { qrcode?: string; qrcode_img?: string };
        };
        if (json.status === 1 && json.data?.qrcode && json.data?.qrcode_img) {
          currentQrKey = json.data.qrcode;
          currentQrImg = json.data.qrcode_img;
          renderPage({
            qrDataUrl: currentQrImg,
            statusText: '请打开手机「酷狗音乐」App 扫码登录',
            subText: '打开酷狗音乐 App → 右上角或“我的”扫一扫',
          });
        } else {
          renderPage({
            qrDataUrl: '',
            statusText: `二维码获取失败（错误码 ${json.error_code ?? res.status}）`,
            subText: '请检查网络连接后点击下方刷新二维码重试',
            error: true,
          });
        }
      } catch (err) {
        renderPage({
          qrDataUrl: '',
          statusText: '无法连接酷狗登录服务器',
          subText: err instanceof Error ? err.message : String(err),
          error: true,
        });
      }
    };

    const pollQr = async () => {
      if (settled || !currentQrKey) return;
      try {
        const params: Record<string, string> = {
          appid: KUGOU_APP_ID,
          clientver: KUGOU_CLIENT_VER,
          clienttime: String(Math.floor(Date.now() / 1000)),
          mid,
          uuid,
          dfid: deviceDfid,
          plat: '4',
          qrcode: currentQrKey,
        };
        params.signature = signKugouParams(params);
        const res = await net.fetch(
          `https://login-user.kugou.com/v2/get_userinfo_qrcode?${new URLSearchParams(params).toString()}`,
          {
            headers: { 'User-Agent': CHROME_USER_AGENT },
            bypassCustomProtocolHandlers: true,
          }
        );
        const json = (await res.json()) as {
          status?: number;
          data?: {
            status?: number;
            userid?: number | string;
            token?: string;
            nickname?: string;
            pic?: string;
          };
        };
        const st = Number(json.data?.status ?? -1);
        if (st === 0) {
          currentQrKey = '';
          renderPage({
            qrDataUrl: currentQrImg,
            statusText: '二维码已过期',
            subText: '请点击二维码或下方按钮重新生成',
            expired: true,
          });
        } else if (st === 2) {
          const nick = json.data?.nickname || '';
          renderPage({
            qrDataUrl: currentQrImg,
            statusText: nick ? `已识别账号「${nick}」` : '已扫描二维码',
            subText: '请在手机酷狗音乐 App 上点击「确认登录」',
          });
        } else if (st === 4 && json.data?.userid && json.data?.token) {
          const uid = String(json.data.userid);
          const tok = String(json.data.token);
          const nick = String(json.data.nickname || '');
          const pic = String(json.data.pic || '');
          const cookieHeader = [
            `KugooID=${uid}`,
            `t=${tok}`,
            `kg_mid=${mid}`,
            `kg_uuid=${uuid}`,
            `kg_dfid=${deviceDfid}`,
            `kg_appid=${KUGOU_APP_ID}`,
            `KuGoo=KugooID=${uid}&NickName=${encodeURIComponent(nick)}&Pic=${encodeURIComponent(pic)}&t=${tok}&a_id=${KUGOU_APP_ID}`,
          ].join('; ');
          const cred: StoredProviderCredential = {
            provider: 'kugou',
            cookieHeader,
            userId: uid,
            token: tok,
            updatedAt: new Date().toISOString(),
          };
          vault.saveProviderCredential(cred);
          finish(cred);
        }
      } catch {
        // Transient network hiccup — keep polling cleanly
      }
    };

    qrWin.webContents.on('will-navigate', (ev, url) => {
      if (url.startsWith('https://meloharbor.local/refresh-qr')) {
        ev.preventDefault();
        void fetchNewQr();
      }
    });

    qrWin.on('closed', () => {
      if (!settled) {
        settled = true;
        if (pollTimer) clearInterval(pollTimer);
        resolve(vault.getProviderCredential('kugou'));
      }
    });

    void fetchNewQr();
    pollTimer = setInterval(() => {
      void pollQr();
    }, 1800);
  });
}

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

function hasQishuiCompleteAuth(allCookies: Electron.Cookie[]): { ok: boolean; userId?: string } {
  const byName = new Map<string, string>();
  for (const c of allCookies) {
    if (c.value) byName.set(c.name, c.value);
  }
  const sid =
    byName.get('sessionid') ||
    byName.get('sessionid_ss') ||
    byName.get('sid_tt') ||
    byName.get('sid_guard') ||
    '';
  const uid = byName.get('uid_tt') || byName.get('uid_tt_ss') || '';
  return {
    ok: sid.length > 8,
    userId: uid || (sid.length > 8 ? sid.slice(0, 12) : undefined),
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
  qishui: {
    title: '登录汽水音乐（抖音账号扫码 / 验证码）· 音栈隔离授权窗',
    // creator.douyin.com renders the official Douyin App QR & SMS login immediately (unlike music.douyin.com/qishui which is an app download landing page)
    loginUrl: 'https://creator.douyin.com/',
    fallbackLoginUrl: 'https://www.douyin.com/user/self',
    width: 1060,
    height: 760,
    cookieUrlFilter: [
      'https://creator.douyin.com',
      'https://www.douyin.com',
      'https://music.douyin.com',
      'https://api.qishui.com',
    ],
    requiredAnyCookie: ['sessionid', 'sessionid_ss', 'sid_tt'],
    userIdCookies: ['uid_tt', 'uid_tt_ss'],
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
  if (provider === 'kugou') {
    return openKugouAppQrLogin(parentWindow, vault);
  }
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

        if (provider === 'qq') {
          const qq = hasQqCompleteAuth(allCookies);
          hasAuth = qq.ok;
          detectedUserId = qq.userId;
        } else if (provider === 'qishui') {
          const qs = hasQishuiCompleteAuth(allCookies);
          hasAuth = qs.ok;
          detectedUserId = qs.userId;
        } else {
          hasAuth = cfg.requiredAnyCookie.some((name) =>
            allCookies.some((c) => c.name === name && c.value && c.value.length > 4)
          );
          detectedUserId = allCookies.find((c) => cfg.userIdCookies.includes(c.name))?.value;
        }

        if (!hasAuth) return;

        // Allow 600ms for companion cookies (uin, wxuin, __csrf, uid_tt) to finish flushing before closing login window
        if (!immediate) {
          settlingCookies = true;
          await new Promise((r) => setTimeout(r, 700));
          settlingCookies = false;
          if (settled) return;
        }

        const freshCookies = await ses.cookies.get({});
        const deduped = new Map<string, string>();
        for (const c of freshCookies) {
          if (c.name && c.value) deduped.set(c.name, c.value);
        }
        if (provider === 'qishui' && !loginWin.isDestroyed()) {
          try {
            const pageMeta = (await loginWin.webContents.executeJavaScript(`(async () => {
              try {
                const r = await fetch('/web/api/media/user/info/', { credentials: 'include' });
                if (r.ok) {
                  const j = await r.json();
                  const u = j?.user || j?.data?.user || j?.data || {};
                  if (u.nickname || u.nick_name) {
                    return {
                      nick: String(u.nickname || u.nick_name || ''),
                      uid: String(u.uid || u.id || u.sec_uid || ''),
                      avatar: String(u.avatar_larger?.url_list?.[0] || u.avatar_thumb?.url_list?.[0] || u.avatar_url || ''),
                    };
                  }
                }
              } catch {}
              try {
                for (let i = 0; i < localStorage.length; i++) {
                  const raw = localStorage.getItem(localStorage.key(i) || '') || '';
                  if (raw.includes('nickname')) {
                    const m = /"nickname"\\s*:\\s*"([^"]{1,40})"/.exec(raw);
                    const idm = /"(?:uid|user_id|id)"\\s*:\\s*"?(\\d{5,24})"?/.exec(raw);
                    if (m && m[1]) return { nick: m[1], uid: idm ? idm[1] : '', avatar: '' };
                  }
                }
              } catch {}
              return { nick: '', uid: '', avatar: '' };
            })()`)) as { nick?: string; uid?: string; avatar?: string } | null;
            if (pageMeta?.nick) deduped.set('qishui_nick', encodeURIComponent(pageMeta.nick));
            if (pageMeta?.uid) deduped.set('qishui_uid', pageMeta.uid);
            if (pageMeta?.avatar) deduped.set('qishui_avatar', encodeURIComponent(pageMeta.avatar));
          } catch {
            // Optional metadata extraction — ignore if page is mid-redirect
          }
        }

        const cookieHeader = Array.from(deduped.entries())
          .map(([k, v]) => `${k}=${v}`)
          .join('; ');
        if (provider === 'qq') {
          detectedUserId = hasQqCompleteAuth(freshCookies).userId || detectedUserId;
        } else if (provider === 'qishui') {
          detectedUserId =
            deduped.get('qishui_uid') || hasQishuiCompleteAuth(freshCookies).userId || detectedUserId;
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
