"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// src/main.ts
var import_node_crypto4 = __toESM(require("node:crypto"), 1);
var import_node_fs3 = __toESM(require("node:fs"), 1);
var import_node_path3 = __toESM(require("node:path"), 1);
var import_electron3 = require("electron");

// ../../packages/shared/dist/constants.js
var LOCAL_PROTOCOL_SCHEME = "meloharbor-local";

// src/protocol-core.ts
var import_node_crypto = __toESM(require("node:crypto"), 1);
var import_node_fs = __toESM(require("node:fs"), 1);
var import_node_path = __toESM(require("node:path"), 1);
var import_node_stream = require("node:stream");
var MIME_MAP = {
  ".flac": "audio/flac",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".opus": "audio/opus",
  ".wma": "audio/x-ms-wma",
  ".aiff": "audio/aiff",
  ".aif": "audio/aiff",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".lrc": "text/plain; charset=utf-8"
};
function createLocalProtocolPolicy(initialRoots = []) {
  const token = import_node_crypto.default.randomBytes(24).toString("hex");
  const policy = {
    capabilityToken: token,
    allowedFiles: /* @__PURE__ */ new Set(),
    allowedRoots: /* @__PURE__ */ new Set()
  };
  for (const root of initialRoots) {
    allowRootDirectory(policy, root);
  }
  return policy;
}
function allowLocalFile(policy, filePath) {
  const resolved = import_node_path.default.resolve(filePath);
  policy.allowedFiles.add(resolved.toLowerCase());
}
function allowRootDirectory(policy, dirPath) {
  const resolved = import_node_path.default.resolve(dirPath);
  const withSep = resolved.endsWith(import_node_path.default.sep) ? resolved : `${resolved}${import_node_path.default.sep}`;
  policy.allowedRoots.add(withSep.toLowerCase());
}
function buildLocalMediaUrl(filePath, capabilityToken) {
  const resolved = import_node_path.default.resolve(filePath);
  const encodedPath = Buffer.from(resolved, "utf8").toString("base64url");
  return `meloharbor-local://media/file?p=${encodedPath}&token=${encodeURIComponent(capabilityToken)}`;
}
function timingSafeTokenMatch(expected, actual) {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  if (a.length !== b.length) return false;
  return import_node_crypto.default.timingSafeEqual(a, b);
}
function validateRequestedPath(policy, rawPath) {
  if (!rawPath || rawPath.includes("\0")) {
    return { ok: false, status: 403, reason: "Invalid or null-byte path" };
  }
  if (rawPath.startsWith("\\\\") || rawPath.startsWith("//") || /(^|[\\/])\.\.([\\/]|$)/.test(rawPath)) {
    return { ok: false, status: 403, reason: "Path traversal or UNC path denied" };
  }
  const resolved = import_node_path.default.resolve(rawPath);
  const lower = resolved.toLowerCase();
  let permitted = policy.allowedFiles.has(lower);
  if (!permitted) {
    for (const root of policy.allowedRoots) {
      if (lower.startsWith(root)) {
        permitted = true;
        break;
      }
    }
  }
  if (!permitted) {
    return { ok: false, status: 403, reason: "Path is not in capability allowlist" };
  }
  if (import_node_fs.default.existsSync(resolved)) {
    try {
      const real = import_node_fs.default.realpathSync(resolved);
      const realLower = real.toLowerCase();
      let realPermitted = policy.allowedFiles.has(realLower) || policy.allowedFiles.has(lower);
      if (!realPermitted) {
        for (const root of policy.allowedRoots) {
          if (realLower.startsWith(root)) {
            realPermitted = true;
            break;
          }
        }
      }
      if (!realPermitted) {
        return { ok: false, status: 403, reason: "Symlink target outside allowlist" };
      }
    } catch {
      return { ok: false, status: 403, reason: "Failed to verify real path" };
    }
  }
  return { ok: true, resolvedPath: resolved };
}
function parseByteRange(rangeHeader, fileSize) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;
  const [, startStr, endStr] = match;
  if (startStr === "" && endStr === "") return null;
  if (startStr === "") {
    const suffix = Number(endStr);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    const start2 = Math.max(0, fileSize - suffix);
    const end2 = fileSize - 1;
    return start2 <= end2 ? { start: start2, end: end2 } : null;
  }
  const start = Number(startStr);
  const end = endStr === "" ? fileSize - 1 : Math.min(fileSize - 1, Number(endStr));
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= fileSize || start > end) {
    return null;
  }
  return { start, end };
}
function handleLocalProtocolRequest(request, policy) {
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return new Response("Malformed URL", { status: 400 });
  }
  if (url.protocol !== "meloharbor-local:") {
    return new Response("Invalid protocol", { status: 403 });
  }
  const token = url.searchParams.get("token") ?? request.headers.get("x-meloharbor-token") ?? "";
  if (!token || !timingSafeTokenMatch(policy.capabilityToken, token)) {
    return new Response("Forbidden: invalid capability token", { status: 403 });
  }
  let rawPath = "";
  const b64 = url.searchParams.get("p");
  if (b64) {
    try {
      rawPath = Buffer.from(b64, "base64url").toString("utf8");
    } catch {
      return new Response("Bad encoded path", { status: 400 });
    }
  } else {
    rawPath = url.searchParams.get("path") ?? decodeURIComponent(url.pathname);
  }
  const check = validateRequestedPath(policy, rawPath);
  if (!check.ok) {
    return new Response(`Forbidden: ${check.reason}`, { status: check.status });
  }
  const filePath = check.resolvedPath;
  if (!import_node_fs.default.existsSync(filePath)) {
    return new Response("Not Found", { status: 404 });
  }
  let stat;
  try {
    stat = import_node_fs.default.statSync(filePath);
    if (!stat.isFile()) {
      return new Response("Forbidden: not a file", { status: 403 });
    }
  } catch {
    return new Response("Not Found", { status: 404 });
  }
  const ext = import_node_path.default.extname(filePath).toLowerCase();
  const contentType = MIME_MAP[ext] ?? "application/octet-stream";
  const fileSize = stat.size;
  const rangeHeader = request.headers.get("range");
  if (rangeHeader) {
    const parsed = parseByteRange(rangeHeader, fileSize);
    if (!parsed) {
      return new Response("Range Not Satisfiable", {
        status: 416,
        headers: {
          "Content-Range": `bytes */${fileSize}`,
          "Accept-Ranges": "bytes",
          "Access-Control-Allow-Origin": "*",
          "Cross-Origin-Resource-Policy": "cross-origin"
        }
      });
    }
    const { start, end } = parsed;
    const chunkSize = end - start + 1;
    const nodeStream2 = import_node_fs.default.createReadStream(filePath, { start, end });
    const webStream2 = import_node_stream.Readable.toWeb(nodeStream2);
    return new Response(webStream2, {
      status: 206,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(chunkSize),
        "Content-Range": `bytes ${start}-${end}/${fileSize}`,
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=3600",
        "Access-Control-Allow-Origin": "*",
        "Cross-Origin-Resource-Policy": "cross-origin"
      }
    });
  }
  const nodeStream = import_node_fs.default.createReadStream(filePath);
  const webStream = import_node_stream.Readable.toWeb(nodeStream);
  return new Response(webStream, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(fileSize),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600",
      "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Resource-Policy": "cross-origin"
    }
  });
}

// src/vault.ts
var import_node_crypto2 = __toESM(require("node:crypto"), 1);
var import_node_fs2 = __toESM(require("node:fs"), 1);
var import_node_path2 = __toESM(require("node:path"), 1);
var DpapiCredentialVault = class {
  vaultPath;
  safeStorage;
  fallbackKey;
  constructor(userDataDir, safeStorageImpl) {
    this.vaultPath = import_node_path2.default.join(userDataDir, "vault.bin");
    this.safeStorage = safeStorageImpl;
    this.fallbackKey = import_node_crypto2.default.createHash("sha256").update(`meloharbor-vault:${userDataDir}:${process.env.COMPUTERNAME ?? "local"}`).digest();
  }
  encrypt(plain) {
    if (this.safeStorage.isEncryptionAvailable()) {
      const buf = this.safeStorage.encryptString(plain);
      return { b64: buf.toString("base64"), usedDpapi: true };
    }
    const iv = import_node_crypto2.default.randomBytes(12);
    const cipher = import_node_crypto2.default.createCipheriv("aes-256-gcm", this.fallbackKey, iv);
    const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return { b64: Buffer.concat([iv, tag, enc]).toString("base64"), usedDpapi: false };
  }
  decrypt(b64, usedDpapi) {
    try {
      const buf = Buffer.from(b64, "base64");
      if (usedDpapi) {
        return this.safeStorage.decryptString(buf);
      }
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const enc = buf.subarray(28);
      const decipher = import_node_crypto2.default.createDecipheriv("aes-256-gcm", this.fallbackKey, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
    } catch {
      return null;
    }
  }
  readDisk() {
    if (!import_node_fs2.default.existsSync(this.vaultPath)) {
      return { version: 1, dpapi: this.safeStorage.isEncryptionAvailable(), providers: {} };
    }
    try {
      return JSON.parse(import_node_fs2.default.readFileSync(this.vaultPath, "utf8"));
    } catch {
      return { version: 1, dpapi: this.safeStorage.isEncryptionAvailable(), providers: {} };
    }
  }
  writeDisk(data) {
    import_node_fs2.default.mkdirSync(import_node_path2.default.dirname(this.vaultPath), { recursive: true });
    const tmp = `${this.vaultPath}.${process.pid}.tmp`;
    import_node_fs2.default.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 384 });
    import_node_fs2.default.renameSync(tmp, this.vaultPath);
  }
  getProviderCredential(provider) {
    const data = this.readDisk();
    const blob = data.providers[provider];
    if (!blob) return null;
    const raw = this.decrypt(blob, data.dpapi);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  saveProviderCredential(cred) {
    const data = this.readDisk();
    const { b64, usedDpapi } = this.encrypt(JSON.stringify(cred));
    data.dpapi = usedDpapi;
    data.providers[cred.provider] = b64;
    this.writeDisk(data);
  }
  deleteProviderCredential(provider) {
    const data = this.readDisk();
    if (provider in data.providers) {
      delete data.providers[provider];
      this.writeDisk(data);
    }
  }
  setAiApiKey(apiKey) {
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
  getAiApiKey() {
    const data = this.readDisk();
    if (!data.aiApiKey) return null;
    return this.decrypt(data.aiApiKey, data.dpapi);
  }
  hasAiApiKey() {
    const data = this.readDisk();
    return Boolean(data.aiApiKey);
  }
  getVaultFilePath() {
    return this.vaultPath;
  }
};
function getProviderPartitionName(provider) {
  return `persist:meloharbor-provider-${provider}`;
}

// src/provider-login.ts
var import_node_crypto3 = __toESM(require("node:crypto"), 1);
var import_electron = require("electron");
var CHROME_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
var KUGOU_APP_ID = "1005";
var KUGOU_CLIENT_VER = "12569";
var KUGOU_SIGN_SALT = "OIlwieks28dk2k092lksi2UIkp";
function signKugouParams(params) {
  const sorted = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("");
  return import_node_crypto3.default.createHash("md5").update(KUGOU_SIGN_SALT + sorted + KUGOU_SIGN_SALT).digest("hex").toLowerCase();
}
function signKugouRegister(params) {
  const vals = Object.values(params).map((v) => String(v ?? "")).sort().join("");
  return import_node_crypto3.default.createHash("md5").update(`1014${vals}1014`).digest("hex").toLowerCase();
}
async function registerKugouDeviceDfid(mid) {
  try {
    const bodyB64 = Buffer.from(
      JSON.stringify({ mid, uuid: "", appid: "1014", userid: "0" })
    ).toString("base64");
    const params = {
      mid,
      uuid: "",
      appid: "1014",
      userid: "0",
      "p.token": "",
      platid: "4"
    };
    params.signature = signKugouRegister(params);
    const res = await import_electron.net.fetch(
      `https://userservice.kugou.com/risk/v1/r_register_dev?${new URLSearchParams(params).toString()}`,
      {
        method: "POST",
        body: bodyB64,
        headers: { "User-Agent": CHROME_USER_AGENT },
        bypassCustomProtocolHandlers: true
      }
    );
    const json = await res.json();
    if (json.status === 1 && json.data?.dfid) {
      return json.data.dfid;
    }
  } catch {
  }
  return "-";
}
function escapeHtmlText(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function buildKugouQrHtml(params) {
  const imgBlock = params.qrDataUrl ? `<div class="qr-box ${params.expired ? "expired" : ""}">
         <img src="${params.qrDataUrl}" alt="\u9177\u72D7\u5B98\u65B9\u767B\u5F55\u4E8C\u7EF4\u7801" />
         ${params.expired ? '<a class="refresh-overlay" href="https://meloharbor.local/refresh-qr">\u4E8C\u7EF4\u7801\u5DF2\u8FC7\u671F<br/>\u70B9\u51FB\u5237\u65B0</a>' : ""}
       </div>` : `<div class="qr-box loading"><span>${escapeHtmlText(params.error ? "\u4E8C\u7EF4\u7801\u83B7\u53D6\u5931\u8D25" : "\u6B63\u5728\u751F\u6210\u9177\u72D7\u5B98\u65B9\u4E8C\u7EF4\u7801\u2026")}</span></div>`;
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
    color: ${params.error ? "#ff9c8a" : "#f6e4bc"};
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
      <span class="title">\u9177\u72D7\u97F3\u4E50 \xB7 \u5B98\u65B9\u626B\u7801\u6388\u6743</span>
    </div>
    <div class="hint">\u76F4\u8FDE\u9177\u72D7\u4E91\u6B4C\u5355\u534F\u8BAE \xB7 Windows DPAPI \u786C\u4EF6\u52A0\u5BC6</div>
    ${imgBlock}
    <div class="status">${escapeHtmlText(params.statusText)}</div>
    <div class="sub">${escapeHtmlText(params.subText)}</div>
    <a class="btn" href="https://meloharbor.local/refresh-qr">\u5237\u65B0\u4E8C\u7EF4\u7801</a>
    <div class="foot">\u652F\u6301\u300C\u6211\u559C\u6B22\u300D\u4E0E\u5168\u90E8\u81EA\u5EFA/\u6536\u85CF\u4E91\u6B4C\u5355\u540C\u6B65</div>
  </div>
</body>
</html>`;
}
function openKugouAppQrLogin(parentWindow, vault2) {
  const partition = getProviderPartitionName("kugou");
  const uuid = import_node_crypto3.default.createHash("md5").update(`mh-kg-${import_node_crypto3.default.randomUUID()}`).digest("hex");
  const mid = BigInt(`0x${uuid}`).toString(10);
  return new Promise((resolve) => {
    let settled = false;
    let pollTimer = null;
    let currentQrKey = "";
    let currentQrImg = "";
    let deviceDfid = "-";
    const finish = (cred) => {
      if (settled) return;
      settled = true;
      if (pollTimer) clearInterval(pollTimer);
      if (!qrWin.isDestroyed()) qrWin.close();
      resolve(cred);
    };
    const qrWin = new import_electron.BrowserWindow({
      width: 440,
      height: 550,
      resizable: false,
      title: "\u767B\u5F55\u9177\u72D7\u97F3\u4E50 \xB7 \u97F3\u6808\u5B98\u65B9\u626B\u7801\u6388\u6743",
      parent: parentWindow ?? void 0,
      modal: false,
      autoHideMenuBar: true,
      backgroundColor: "#0a0907",
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true
      }
    });
    const renderPage = (opts) => {
      if (settled || qrWin.isDestroyed()) return;
      const html = buildKugouQrHtml(opts);
      void qrWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    };
    const fetchNewQr = async () => {
      if (settled) return;
      currentQrKey = "";
      renderPage({
        qrDataUrl: "",
        statusText: "\u6B63\u5728\u8FDE\u63A5\u9177\u72D7\u5B98\u65B9\u767B\u5F55\u670D\u52A1\u2026",
        subText: "\u8BF7\u7A0D\u5019\u7247\u523B"
      });
      try {
        if (deviceDfid === "-") {
          deviceDfid = await registerKugouDeviceDfid(mid);
        }
        const params = {
          appid: KUGOU_APP_ID,
          clientver: KUGOU_CLIENT_VER,
          clienttime: String(Math.floor(Date.now() / 1e3)),
          mid,
          uuid,
          dfid: deviceDfid,
          plat: "4",
          qrcode_txt: `https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=${KUGOU_APP_ID}&`,
          type: "1"
        };
        params.signature = signKugouParams(params);
        const res = await import_electron.net.fetch(
          `https://login-user.kugou.com/v2/qrcode?${new URLSearchParams(params).toString()}`,
          {
            headers: { "User-Agent": CHROME_USER_AGENT },
            bypassCustomProtocolHandlers: true
          }
        );
        const json = await res.json();
        if (json.status === 1 && json.data?.qrcode && json.data?.qrcode_img) {
          currentQrKey = json.data.qrcode;
          currentQrImg = json.data.qrcode_img;
          renderPage({
            qrDataUrl: currentQrImg,
            statusText: "\u8BF7\u6253\u5F00\u624B\u673A\u300C\u9177\u72D7\u97F3\u4E50\u300DApp \u626B\u7801\u767B\u5F55",
            subText: "\u6253\u5F00\u9177\u72D7\u97F3\u4E50 App \u2192 \u53F3\u4E0A\u89D2\u6216\u201C\u6211\u7684\u201D\u626B\u4E00\u626B"
          });
        } else {
          renderPage({
            qrDataUrl: "",
            statusText: `\u4E8C\u7EF4\u7801\u83B7\u53D6\u5931\u8D25\uFF08\u9519\u8BEF\u7801 ${json.error_code ?? res.status}\uFF09`,
            subText: "\u8BF7\u68C0\u67E5\u7F51\u7EDC\u8FDE\u63A5\u540E\u70B9\u51FB\u4E0B\u65B9\u5237\u65B0\u4E8C\u7EF4\u7801\u91CD\u8BD5",
            error: true
          });
        }
      } catch (err) {
        renderPage({
          qrDataUrl: "",
          statusText: "\u65E0\u6CD5\u8FDE\u63A5\u9177\u72D7\u767B\u5F55\u670D\u52A1\u5668",
          subText: err instanceof Error ? err.message : String(err),
          error: true
        });
      }
    };
    const pollQr = async () => {
      if (settled || !currentQrKey) return;
      try {
        const params = {
          appid: KUGOU_APP_ID,
          clientver: KUGOU_CLIENT_VER,
          clienttime: String(Math.floor(Date.now() / 1e3)),
          mid,
          uuid,
          dfid: deviceDfid,
          plat: "4",
          qrcode: currentQrKey
        };
        params.signature = signKugouParams(params);
        const res = await import_electron.net.fetch(
          `https://login-user.kugou.com/v2/get_userinfo_qrcode?${new URLSearchParams(params).toString()}`,
          {
            headers: { "User-Agent": CHROME_USER_AGENT },
            bypassCustomProtocolHandlers: true
          }
        );
        const json = await res.json();
        const st = Number(json.data?.status ?? -1);
        if (st === 0) {
          currentQrKey = "";
          renderPage({
            qrDataUrl: currentQrImg,
            statusText: "\u4E8C\u7EF4\u7801\u5DF2\u8FC7\u671F",
            subText: "\u8BF7\u70B9\u51FB\u4E8C\u7EF4\u7801\u6216\u4E0B\u65B9\u6309\u94AE\u91CD\u65B0\u751F\u6210",
            expired: true
          });
        } else if (st === 2) {
          const nick = json.data?.nickname || "";
          renderPage({
            qrDataUrl: currentQrImg,
            statusText: nick ? `\u5DF2\u8BC6\u522B\u8D26\u53F7\u300C${nick}\u300D` : "\u5DF2\u626B\u63CF\u4E8C\u7EF4\u7801",
            subText: "\u8BF7\u5728\u624B\u673A\u9177\u72D7\u97F3\u4E50 App \u4E0A\u70B9\u51FB\u300C\u786E\u8BA4\u767B\u5F55\u300D"
          });
        } else if (st === 4 && json.data?.userid && json.data?.token) {
          const uid = String(json.data.userid);
          const tok = String(json.data.token);
          const nick = String(json.data.nickname || "");
          const pic = String(json.data.pic || "");
          const cookieHeader = [
            `KugooID=${uid}`,
            `t=${tok}`,
            `kg_mid=${mid}`,
            `kg_uuid=${uuid}`,
            `kg_dfid=${deviceDfid}`,
            `kg_appid=${KUGOU_APP_ID}`,
            `KuGoo=KugooID=${uid}&NickName=${encodeURIComponent(nick)}&Pic=${encodeURIComponent(pic)}&t=${tok}&a_id=${KUGOU_APP_ID}`
          ].join("; ");
          const cred = {
            provider: "kugou",
            cookieHeader,
            userId: uid,
            token: tok,
            updatedAt: (/* @__PURE__ */ new Date()).toISOString()
          };
          vault2.saveProviderCredential(cred);
          finish(cred);
        }
      } catch {
      }
    };
    qrWin.webContents.on("will-navigate", (ev, url) => {
      if (url.startsWith("https://meloharbor.local/refresh-qr")) {
        ev.preventDefault();
        void fetchNewQr();
      }
    });
    qrWin.on("closed", () => {
      if (!settled) {
        settled = true;
        if (pollTimer) clearInterval(pollTimer);
        resolve(vault2.getProviderCredential("kugou"));
      }
    });
    void fetchNewQr();
    pollTimer = setInterval(() => {
      void pollQr();
    }, 1800);
  });
}
function hasQqCompleteAuth(allCookies) {
  const byName = /* @__PURE__ */ new Map();
  for (const c of allCookies) {
    if (c.value) byName.set(c.name, c.value);
  }
  const key = byName.get("qm_keyst") || byName.get("qqmusic_key") || "";
  const rawUin = byName.get("uin") || byName.get("wxuin") || byName.get("p_uin") || "";
  const cleanUin = rawUin.replace(/^[o0]+/i, "");
  return {
    ok: key.length > 6 && cleanUin.length > 3,
    userId: cleanUin || void 0
  };
}
function hasQishuiCompleteAuth(allCookies) {
  const byName = /* @__PURE__ */ new Map();
  for (const c of allCookies) {
    if (c.value) byName.set(c.name, c.value);
  }
  const sid = byName.get("sessionid") || byName.get("sessionid_ss") || byName.get("sid_tt") || byName.get("sid_guard") || "";
  const uid = byName.get("uid_tt") || byName.get("uid_tt_ss") || "";
  return {
    ok: sid.length > 8,
    userId: uid || (sid.length > 8 ? sid.slice(0, 12) : void 0)
  };
}
var PROVIDER_LOGIN_CONFIG = {
  netease: {
    title: "\u767B\u5F55\u7F51\u6613\u4E91\u97F3\u4E50 \xB7 \u97F3\u6808\u9694\u79BB\u6388\u6743\u7A97",
    loginUrl: "https://music.163.com/#/login",
    width: 640,
    height: 720,
    cookieUrlFilter: ["https://music.163.com"],
    requiredAnyCookie: ["MUSIC_U"],
    userIdCookies: ["__csrf"]
  },
  kugou: {
    title: "\u767B\u5F55\u9177\u72D7\u97F3\u4E50 \xB7 \u97F3\u6808\u9694\u79BB\u6388\u6743\u7A97",
    loginUrl: "https://www.kugou.com/",
    width: 980,
    height: 720,
    cookieUrlFilter: ["https://www.kugou.com", "https://kugou.com"],
    requiredAnyCookie: ["t", "KugooID"],
    userIdCookies: ["KugooID", "userid"]
  },
  qq: {
    title: "\u767B\u5F55 QQ \u97F3\u4E50 \xB7 \u97F3\u6808\u9694\u79BB\u6388\u6743\u7A97",
    // /n/ryqq/profile opens QQ Music's official QQ & WeChat QR login modal immediately and loads reliably!
    loginUrl: "https://y.qq.com/n/ryqq/profile",
    fallbackLoginUrl: "https://graph.qq.com/oauth2.0/authorize?response_type=code&client_id=100497308&redirect_uri=https%3A%2F%2Fy.qq.com%2Fportal%2Fwx_redirect.html%3Flogin_type%3D1%26surl%3Dhttps%3A%2F%2Fy.qq.com%2Fn%2Fryqq%2Fprofile&state=state&display=pc",
    width: 980,
    height: 740,
    cookieUrlFilter: ["https://y.qq.com", "https://qq.com"],
    requiredAnyCookie: ["qm_keyst", "qqmusic_key"],
    userIdCookies: ["uin", "wxuin", "p_uin"]
  },
  qishui: {
    title: "\u767B\u5F55\u6C7D\u6C34\u97F3\u4E50\uFF08\u6296\u97F3\u8D26\u53F7\u626B\u7801 / \u9A8C\u8BC1\u7801\uFF09\xB7 \u97F3\u6808\u9694\u79BB\u6388\u6743\u7A97",
    // creator.douyin.com renders the official Douyin App QR & SMS login immediately (unlike music.douyin.com/qishui which is an app download landing page)
    loginUrl: "https://creator.douyin.com/",
    fallbackLoginUrl: "https://www.douyin.com/user/self",
    width: 1060,
    height: 760,
    cookieUrlFilter: [
      "https://creator.douyin.com",
      "https://www.douyin.com",
      "https://music.douyin.com",
      "https://api.qishui.com"
    ],
    requiredAnyCookie: ["sessionid", "sessionid_ss", "sid_tt"],
    userIdCookies: ["uid_tt", "uid_tt_ss"]
  }
};
async function clearProviderSessionPartition(provider) {
  const partName = getProviderPartitionName(provider);
  const ses = import_electron.session.fromPartition(partName);
  await ses.clearStorageData({
    storages: [
      "cookies",
      "filesystem",
      "indexdb",
      "localstorage",
      "shadercache",
      "websql",
      "serviceworkers",
      "cachestorage"
    ]
  });
  await ses.clearCache();
}
function openIsolatedProviderLogin(provider, parentWindow, vault2) {
  if (provider === "kugou") {
    return openKugouAppQrLogin(parentWindow, vault2);
  }
  const cfg = PROVIDER_LOGIN_CONFIG[provider];
  const partition = getProviderPartitionName(provider);
  const ses = import_electron.session.fromPartition(partition);
  ses.setUserAgent(CHROME_USER_AGENT);
  return new Promise((resolve) => {
    let settled = false;
    let triedFallback = false;
    const childPopups = /* @__PURE__ */ new Set();
    const finish = (cred) => {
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
    const loginWin = new import_electron.BrowserWindow({
      width: cfg.width,
      height: cfg.height,
      title: cfg.title,
      parent: parentWindow ?? void 0,
      modal: false,
      autoHideMenuBar: true,
      backgroundColor: "#ffffff",
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true
      }
    });
    loginWin.webContents.setUserAgent(CHROME_USER_AGENT);
    loginWin.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) {
        const popup = new import_electron.BrowserWindow({
          width: 780,
          height: 660,
          title: cfg.title,
          parent: loginWin,
          autoHideMenuBar: true,
          backgroundColor: "#ffffff",
          webPreferences: {
            partition,
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true
          }
        });
        popup.webContents.setUserAgent(CHROME_USER_AGENT);
        childPopups.add(popup);
        popup.on("closed", () => childPopups.delete(popup));
        void popup.loadURL(url, { userAgent: CHROME_USER_AGENT });
      }
      return { action: "deny" };
    });
    loginWin.webContents.on("did-fail-load", (_ev, errorCode, _desc, _validatedUrl, isMainFrame) => {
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
        let detectedUserId;
        if (provider === "qq") {
          const qq = hasQqCompleteAuth(allCookies);
          hasAuth = qq.ok;
          detectedUserId = qq.userId;
        } else if (provider === "qishui") {
          const qs = hasQishuiCompleteAuth(allCookies);
          hasAuth = qs.ok;
          detectedUserId = qs.userId;
        } else {
          hasAuth = cfg.requiredAnyCookie.some(
            (name) => allCookies.some((c) => c.name === name && c.value && c.value.length > 4)
          );
          detectedUserId = allCookies.find((c) => cfg.userIdCookies.includes(c.name))?.value;
        }
        if (!hasAuth) return;
        if (!immediate) {
          settlingCookies = true;
          await new Promise((r) => setTimeout(r, 700));
          settlingCookies = false;
          if (settled) return;
        }
        const freshCookies = await ses.cookies.get({});
        const deduped = /* @__PURE__ */ new Map();
        for (const c of freshCookies) {
          if (c.name && c.value) deduped.set(c.name, c.value);
        }
        if (provider === "qishui" && !loginWin.isDestroyed()) {
          try {
            const pageMeta = await loginWin.webContents.executeJavaScript(`(async () => {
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
            })()`);
            if (pageMeta?.nick) deduped.set("qishui_nick", encodeURIComponent(pageMeta.nick));
            if (pageMeta?.uid) deduped.set("qishui_uid", pageMeta.uid);
            if (pageMeta?.avatar) deduped.set("qishui_avatar", encodeURIComponent(pageMeta.avatar));
          } catch {
          }
        }
        const cookieHeader = Array.from(deduped.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
        if (provider === "qq") {
          detectedUserId = hasQqCompleteAuth(freshCookies).userId || detectedUserId;
        } else if (provider === "qishui") {
          detectedUserId = deduped.get("qishui_uid") || hasQishuiCompleteAuth(freshCookies).userId || detectedUserId;
        } else {
          detectedUserId = freshCookies.find((c) => cfg.userIdCookies.includes(c.name))?.value || detectedUserId;
        }
        const cred = {
          provider,
          cookieHeader,
          userId: detectedUserId,
          updatedAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        vault2.saveProviderCredential(cred);
        finish(cred);
      } catch {
        settlingCookies = false;
      }
    };
    const pollTimer = setInterval(() => {
      void checkCookies(false);
    }, 1500);
    loginWin.on("closed", () => {
      if (!settled) {
        void checkCookies(true).finally(() => {
          if (!settled) {
            settled = true;
            clearInterval(pollTimer);
            resolve(vault2.getProviderCredential(provider));
          }
        });
      }
    });
    void loginWin.loadURL(cfg.loginUrl, { userAgent: CHROME_USER_AGENT });
  });
}

// src/weather.ts
var PROVINCE_CAPITALS = {
  \u5317\u4EAC: "\u5317\u4EAC\u5E02",
  \u5929\u6D25: "\u5929\u6D25\u5E02",
  \u4E0A\u6D77: "\u4E0A\u6D77\u5E02",
  \u91CD\u5E86: "\u91CD\u5E86\u5E02",
  \u6CB3\u5317: "\u77F3\u5BB6\u5E84\u5E02",
  \u5C71\u897F: "\u592A\u539F\u5E02",
  \u8FBD\u5B81: "\u6C88\u9633\u5E02",
  \u5409\u6797: "\u957F\u6625\u5E02",
  \u9ED1\u9F99\u6C5F: "\u54C8\u5C14\u6EE8\u5E02",
  \u6C5F\u82CF: "\u5357\u4EAC\u5E02",
  \u6D59\u6C5F: "\u676D\u5DDE\u5E02",
  \u5B89\u5FBD: "\u5408\u80A5\u5E02",
  \u798F\u5EFA: "\u798F\u5DDE\u5E02",
  \u6C5F\u897F: "\u5357\u660C\u5E02",
  \u5C71\u4E1C: "\u6D4E\u5357\u5E02",
  \u6CB3\u5357: "\u90D1\u5DDE\u5E02",
  \u6E56\u5317: "\u6B66\u6C49\u5E02",
  \u6E56\u5357: "\u957F\u6C99\u5E02",
  \u5E7F\u4E1C: "\u5E7F\u5DDE\u5E02",
  \u6D77\u5357: "\u6D77\u53E3\u5E02",
  \u56DB\u5DDD: "\u6210\u90FD\u5E02",
  \u8D35\u5DDE: "\u8D35\u9633\u5E02",
  \u4E91\u5357: "\u6606\u660E\u5E02",
  \u9655\u897F: "\u897F\u5B89\u5E02",
  \u7518\u8083: "\u5170\u5DDE\u5E02",
  \u9752\u6D77: "\u897F\u5B81\u5E02",
  \u53F0\u6E7E: "\u53F0\u5317\u5E02",
  \u5185\u8499\u53E4: "\u547C\u548C\u6D69\u7279\u5E02",
  \u5E7F\u897F: "\u5357\u5B81\u5E02",
  \u897F\u85CF: "\u62C9\u8428\u5E02",
  \u5B81\u590F: "\u94F6\u5DDD\u5E02",
  \u65B0\u7586: "\u4E4C\u9C81\u6728\u9F50\u5E02",
  \u9999\u6E2F: "\u9999\u6E2F",
  \u6FB3\u95E8: "\u6FB3\u95E8"
};
var WEATHER_CACHE_TTL_MS = 10 * 60 * 1e3;
var weatherCache = /* @__PURE__ */ new Map();
function mapWmoWeatherCode(code, isDay) {
  if (code === 0) return { conditionText: "\u6674", icon: isDay ? "sun" : "moon" };
  if (code === 1) return { conditionText: "\u6674\u95F4\u591A\u4E91", icon: isDay ? "partly_cloudy" : "moon" };
  if (code === 2) return { conditionText: "\u591A\u4E91", icon: "partly_cloudy" };
  if (code === 3) return { conditionText: "\u9634", icon: "cloudy" };
  if (code === 45 || code === 48) return { conditionText: "\u96FE", icon: "fog" };
  if (code >= 51 && code <= 57) return { conditionText: "\u6BDB\u6BDB\u96E8", icon: "drizzle" };
  if (code === 61 || code === 80) return { conditionText: "\u5C0F\u96E8", icon: "rain" };
  if (code === 63 || code === 81) return { conditionText: "\u4E2D\u96E8", icon: "rain" };
  if (code === 65 || code === 66 || code === 67 || code === 82) return { conditionText: "\u5927\u96E8", icon: "rain" };
  if (code === 71 || code === 77 || code === 85) return { conditionText: "\u5C0F\u96EA", icon: "snow" };
  if (code === 73) return { conditionText: "\u4E2D\u96EA", icon: "snow" };
  if (code === 75 || code === 86) return { conditionText: "\u5927\u96EA", icon: "snow" };
  if (code >= 95 && code <= 99) return { conditionText: "\u96F7\u9635\u96E8", icon: "storm" };
  return { conditionText: "\u591A\u4E91", icon: "partly_cloudy" };
}
function mapChineseConditionToIcon(text, isDay) {
  if (text.includes("\u96F7")) return "storm";
  if (text.includes("\u96EA") || text.includes("\u51B0\u96F9") || text.includes("\u51BB")) return "snow";
  if (text.includes("\u6BDB\u6BDB\u96E8") || text.includes("\u9635\u96E8")) return "drizzle";
  if (text.includes("\u96E8")) return "rain";
  if (text.includes("\u96FE") || text.includes("\u973E") || text.includes("\u6C99") || text.includes("\u5C18")) return "fog";
  if (text.includes("\u9634")) return "cloudy";
  if (text.includes("\u591A\u4E91")) return isDay ? "partly_cloudy" : "cloudy";
  if (text.includes("\u6674")) return isDay ? "sun" : "moon";
  return isDay ? "partly_cloudy" : "cloudy";
}
function stripAdminSuffix(text) {
  return text.trim().replace(/(省|市|自治区|特别行政区|壮族自治区|回族自治区|维吾尔自治区)$/u, "");
}
function buildCitySearchVariants(rawCity) {
  const clean = rawCity.trim();
  if (!clean) return [];
  const hasCjk = /[\u4e00-\u9fff]/u.test(clean);
  if (!hasCjk) return [clean];
  const variants = [];
  const pushUnique = (v) => {
    if (v && !variants.includes(v)) variants.push(v);
  };
  pushUnique(clean);
  if (clean.endsWith("\u5E02")) {
    pushUnique(clean.slice(0, -1));
  } else if (!/(区|县|州|省|盟|旗)$/u.test(clean)) {
    pushUnique(`${clean}\u5E02`);
  }
  return variants;
}
function pickBestGeocodeCandidate(candidates, rawQuery, hintProvince) {
  if (!candidates.length) return null;
  const cleanQuery = stripAdminSuffix(rawQuery).toLowerCase();
  const cleanProvince = hintProvince ? stripAdminSuffix(hintProvince).toLowerCase() : "";
  const featureWeight = (code) => {
    switch (code) {
      case "PPLC":
        return 65;
      case "PPLA":
        return 58;
      case "PPLA2":
        return 52;
      case "PPLA3":
        return 36;
      case "PPLA4":
        return 24;
      case "PPL":
        return 12;
      case "ISL":
      case "MT":
      case "HLL":
        return -25;
      default:
        return 0;
    }
  };
  let best = null;
  let bestScore = -Infinity;
  for (const c of candidates) {
    let score = featureWeight(c.feature_code);
    if (typeof c.population === "number" && c.population > 0) {
      score += Math.log10(c.population) * 14;
    }
    const cName = stripAdminSuffix(c.name || "").toLowerCase();
    if (cName === cleanQuery) {
      score += 18;
    } else if (cName.includes(cleanQuery)) {
      score += 6;
    }
    if (cleanProvince) {
      const admin1 = stripAdminSuffix(c.admin1 || "").toLowerCase();
      const admin2 = stripAdminSuffix(c.admin2 || "").toLowerCase();
      if (admin1 && (admin1.includes(cleanProvince) || cleanProvince.includes(admin1))) {
        score += 32;
      } else if (admin2 && admin2.includes(cleanProvince)) {
        score += 16;
      }
    }
    if (c.country_code === "CN" && /[\u4e00-\u9fff]/u.test(rawQuery)) {
      score += 12;
    }
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}
async function fetchWithTimeout(fetchImpl, url, timeoutMs = 5e3, extraHeaders) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Accept: "application/json, text/plain, */*",
        ...extraHeaders ?? {}
      }
    });
  } finally {
    clearTimeout(timer);
  }
}
function parseWindPowerToKmh(windPower) {
  if (!windPower) return 8;
  const nums = windPower.match(/\d+/g)?.map(Number) ?? [];
  if (!nums.length) return 8;
  const beaufort = nums.reduce((a, b) => a + b, 0) / nums.length;
  return Math.round(Math.max(2, beaufort * beaufort * 1.45 + 3));
}
async function lookupTencentChinaCity(fetchImpl, rawCity) {
  const query = stripAdminSuffix(rawCity);
  if (!query || !/[\u4e00-\u9fff]/u.test(query)) return null;
  try {
    const resp = await fetchWithTimeout(
      fetchImpl,
      `https://wis.qq.com/city/like?source=pc&city=${encodeURIComponent(query)}`,
      3800,
      { Referer: "https://tianqi.qq.com/" }
    );
    if (!resp.ok) return null;
    const json = await resp.json();
    const entries = Object.values(json.data ?? {});
    if (!entries.length) return null;
    const parsed = entries.map((line) => line.split(",").map((s) => s.trim()).filter(Boolean)).filter((parts) => parts.length >= 2);
    if (!parsed.length) return null;
    parsed.sort((a, b) => {
      const aExact = a[1] === query ? 1 : 0;
      const bExact = b[1] === query ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      return a.length - b.length;
    });
    const best = parsed[0];
    return { province: best[0], city: best[1], county: best[2] };
  } catch {
    return null;
  }
}
async function fetchTencentChinaWeather(fetchImpl, province, city, county, isCustomCity, sourceTag) {
  try {
    const params = new URLSearchParams({
      source: "pc",
      weather_type: "observe|forecast_24h",
      province: province || city,
      city,
      ...county ? { county } : {}
    });
    const resp = await fetchWithTimeout(
      fetchImpl,
      `https://wis.qq.com/weather/common?${params.toString()}`,
      4200,
      { Referer: "https://tianqi.qq.com/" }
    );
    if (!resp.ok) return null;
    const json = await resp.json();
    const obs = json.data?.observe;
    if (!obs || obs.degree === void 0 || obs.degree === "") return null;
    const tempNow = Math.round(Number(obs.degree));
    if (!Number.isFinite(tempNow)) return null;
    const f24 = json.data?.forecast_24h;
    const todayEntry = f24?.["1"] ?? f24?.["0"];
    const minVal = todayEntry?.min_degree !== void 0 ? Math.round(Number(todayEntry.min_degree)) : tempNow - 3;
    const maxVal = todayEntry?.max_degree !== void 0 ? Math.round(Number(todayEntry.max_degree)) : tempNow + 3;
    const hour = (/* @__PURE__ */ new Date()).getHours();
    const isDay = hour >= 6 && hour < 19;
    const conditionText = (obs.weather_short || obs.weather || "\u591A\u4E91").trim();
    const displayCity = stripAdminSuffix(county || city) || city;
    return {
      city: displayCity,
      region: province,
      temperatureC: tempNow,
      apparentTempC: tempNow,
      tempMinC: Number.isFinite(minVal) ? minVal : tempNow - 3,
      tempMaxC: Number.isFinite(maxVal) ? maxVal : tempNow + 3,
      humidity: Math.round(Number(obs.humidity ?? 55)) || 55,
      windKmh: parseWindPowerToKmh(obs.wind_power),
      weatherCode: Number(obs.weather_code ?? 0) || 0,
      conditionText,
      icon: mapChineseConditionToIcon(conditionText, isDay),
      isDay,
      updatedAt: Date.now(),
      isCustomCity,
      source: sourceTag
    };
  } catch {
    return null;
  }
}
async function geocodeCityOpenMeteo(fetchImpl, rawCity, hintProvince) {
  const variants = buildCitySearchVariants(rawCity);
  if (!variants.length) return null;
  const seen = /* @__PURE__ */ new Map();
  await Promise.all(
    variants.map(async (q) => {
      try {
        const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=10&language=zh&format=json`;
        const resp = await fetchWithTimeout(fetchImpl, url, 4500);
        if (!resp.ok) return;
        const json = await resp.json();
        for (const item of json.results ?? []) {
          const key = item.id ? String(item.id) : `${item.latitude.toFixed(3)},${item.longitude.toFixed(3)}`;
          if (!seen.has(key)) seen.set(key, item);
        }
      } catch {
      }
    })
  );
  const best = pickBestGeocodeCandidate([...seen.values()], rawCity, hintProvince);
  if (!best) return null;
  const displayCity = stripAdminSuffix(best.name || rawCity) || rawCity.trim();
  const displayRegion = best.admin1 || best.country || hintProvince || "";
  return {
    lat: best.latitude,
    lon: best.longitude,
    displayCity,
    displayRegion
  };
}
async function detectLocalGeo(fetchImpl) {
  try {
    const resp = await fetchWithTimeout(fetchImpl, "https://r.inews.qq.com/api/ip2city", 4e3);
    if (resp.ok) {
      const data = await resp.json();
      if (data && data.ret === 0 && (data.city || data.province)) {
        const city = (data.city || "").trim();
        const region = (data.province || data.country || "").trim();
        const isChina = !data.country || data.country.includes("\u4E2D\u56FD");
        if (city) {
          return { city, region, isChina, source: "qq-ip2city" };
        }
        const provKey = stripAdminSuffix(region);
        const capital = PROVINCE_CAPITALS[provKey];
        if (capital) {
          return { city: capital, region, isChina: true, source: "qq-ip2city-prov" };
        }
      }
    }
  } catch {
  }
  try {
    const resp = await fetchWithTimeout(
      fetchImpl,
      "https://whois.pconline.com.cn/ipJson.jsp?json=true",
      4e3
    );
    if (resp.ok) {
      const buf = await resp.arrayBuffer();
      const text = new TextDecoder("gbk").decode(buf).trim();
      const data = JSON.parse(text);
      const city = (data.city || "").trim();
      const region = (data.pro || "").trim();
      if (city) {
        return { city, region, isChina: true, source: "pconline" };
      }
      const provKey = stripAdminSuffix(region);
      const capital = PROVINCE_CAPITALS[provKey];
      if (capital) {
        return { city: capital, region, isChina: true, source: "pconline-prov" };
      }
    }
  } catch {
  }
  try {
    const resp = await fetchWithTimeout(fetchImpl, "https://ipwho.is/", 4500);
    if (resp.ok) {
      const data = await resp.json();
      if (data && data.success !== false && typeof data.latitude === "number" && typeof data.longitude === "number") {
        return {
          city: data.city || data.region || "\u672C\u5730",
          region: data.region || data.country || "",
          isChina: data.country_code === "CN",
          lat: data.latitude,
          lon: data.longitude,
          source: "ipwho"
        };
      }
    }
  } catch {
  }
  return null;
}
async function fetchLocalWeather(customCity, forceRefresh = false, customFetch) {
  const trimmedCustom = (customCity ?? "").trim();
  const cacheKey = trimmedCustom ? `custom:${trimmedCustom.toLowerCase()}` : "__auto__";
  if (!forceRefresh) {
    const cached = weatherCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
  }
  const fetchImpl = customFetch ?? ((url, init) => fetch(url, init));
  let detectedGeo = null;
  if (trimmedCustom) {
    const cnMatch = await lookupTencentChinaCity(fetchImpl, trimmedCustom);
    if (cnMatch) {
      const wx = await fetchTencentChinaWeather(
        fetchImpl,
        cnMatch.province,
        cnMatch.city,
        cnMatch.county,
        true,
        "wis-qq-custom"
      );
      if (wx) {
        weatherCache.set(cacheKey, { data: wx, expiresAt: Date.now() + WEATHER_CACHE_TTL_MS });
        return wx;
      }
    }
  } else {
    detectedGeo = await detectLocalGeo(fetchImpl);
    if (!detectedGeo) return null;
    if (detectedGeo.isChina) {
      const wx = await fetchTencentChinaWeather(
        fetchImpl,
        detectedGeo.region,
        detectedGeo.city,
        void 0,
        false,
        `${detectedGeo.source}+wis-qq`
      );
      if (wx) {
        weatherCache.set(cacheKey, { data: wx, expiresAt: Date.now() + WEATHER_CACHE_TTL_MS });
        return wx;
      }
    }
  }
  let lat;
  let lon;
  let city = "";
  let region = "";
  let source = "open-meteo";
  if (trimmedCustom) {
    const geo = await geocodeCityOpenMeteo(fetchImpl, trimmedCustom);
    if (!geo) return null;
    lat = geo.lat;
    lon = geo.lon;
    city = geo.displayCity;
    region = geo.displayRegion;
    source = "custom-city";
  } else if (detectedGeo) {
    source = detectedGeo.source;
    region = detectedGeo.region;
    if (typeof detectedGeo.lat === "number" && typeof detectedGeo.lon === "number") {
      lat = detectedGeo.lat;
      lon = detectedGeo.lon;
      city = stripAdminSuffix(detectedGeo.city) || detectedGeo.city;
    } else {
      const geo = await geocodeCityOpenMeteo(fetchImpl, detectedGeo.city, detectedGeo.region);
      if (!geo) return null;
      lat = geo.lat;
      lon = geo.lon;
      city = geo.displayCity;
      if (!region) region = geo.displayRegion;
    }
  }
  if (lat === void 0 || lon === void 0) return null;
  try {
    const forecastUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`;
    const resp = await fetchWithTimeout(fetchImpl, forecastUrl, 5e3);
    if (!resp.ok) return null;
    const data = await resp.json();
    const cur = data.current;
    if (!cur || typeof cur.temperature_2m !== "number") return null;
    const isDay = cur.is_day !== 0;
    const weatherCode = typeof cur.weather_code === "number" ? cur.weather_code : 2;
    const { conditionText, icon } = mapWmoWeatherCode(weatherCode, isDay);
    const tempNow = Math.round(cur.temperature_2m);
    const apparent = Math.round(cur.apparent_temperature ?? cur.temperature_2m);
    const maxVal = data.daily?.temperature_2m_max?.[0];
    const minVal = data.daily?.temperature_2m_min?.[0];
    const info = {
      city,
      region,
      temperatureC: tempNow,
      apparentTempC: apparent,
      tempMinC: typeof minVal === "number" ? Math.round(minVal) : tempNow - 3,
      tempMaxC: typeof maxVal === "number" ? Math.round(maxVal) : tempNow + 3,
      humidity: Math.round(cur.relative_humidity_2m ?? 50),
      windKmh: Math.round(cur.wind_speed_10m ?? 0),
      weatherCode,
      conditionText,
      icon,
      isDay,
      updatedAt: Date.now(),
      isCustomCity: Boolean(trimmedCustom),
      source
    };
    weatherCache.set(cacheKey, {
      data: info,
      expiresAt: Date.now() + WEATHER_CACHE_TTL_MS
    });
    return info;
  } catch {
    return null;
  }
}

// src/windows-native.ts
var import_electron2 = require("electron");
function createMountainBeaconIcon(size = 32) {
  const buf = Buffer.alloc(size * size * 4, 0);
  const setPx = (x, y, r, g, b, a) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= size || yi >= size) return;
    const idx = (yi * size + xi) * 4;
    const alpha = Math.max(0, Math.min(255, Math.round(a)));
    if (alpha > buf[idx + 3]) {
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = alpha;
    }
  };
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.46;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - cx + 0.5, y - cy + 0.5);
      if (d <= radius) {
        const edge = Math.min(1, radius - d + 0.5);
        setPx(x, y, 7, 13, 30, edge * 250);
      }
    }
  }
  const pts = [
    [0.16, 0.72],
    [0.42, 0.24],
    [0.6, 0.65],
    [0.71, 0.42],
    [0.84, 0.72]
  ];
  const drawLine = (p0, p1, thickness) => {
    const x0 = p0[0] * size;
    const y0 = p0[1] * size;
    const x1 = p1[0] * size;
    const y1 = p1[1] * size;
    const steps = Math.max(12, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 3));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = x0 + (x1 - x0) * t;
      const py = y0 + (y1 - y0) * t;
      for (let dy = -thickness; dy <= thickness; dy++) {
        for (let dx = -thickness; dx <= thickness; dx++) {
          const dist = Math.hypot(dx, dy);
          if (dist <= thickness) {
            const aa = Math.max(0, 1 - Math.max(0, dist - (thickness - 0.8)));
            setPx(px + dx, py + dy, 124, 232, 255, aa * 255);
          }
        }
      }
    }
  };
  const stroke = Math.max(1.2, size * 0.068);
  for (let i = 0; i < pts.length - 1; i++) {
    drawLine(pts[i], pts[i + 1], stroke);
  }
  return import_electron2.nativeImage.createFromBuffer(buf, { width: size, height: size });
}
function createGlyphIcon(kind) {
  const size = 24;
  const buf = Buffer.alloc(size * size * 4, 0);
  const put = (x, y, r = 243, g = 235, b = 216, a = 255) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= size || yi >= size) return;
    const i = (yi * size + xi) * 4;
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = a;
  };
  if (kind === "play") {
    for (let y = 4; y <= 19; y++) {
      const progress = 1 - Math.abs(y - 11.5) / 7.5;
      const maxX = Math.round(6 + progress * 12);
      for (let x = 6; x <= maxX; x++) put(x, y, 241, 201, 155, 255);
    }
  } else if (kind === "pause") {
    for (let y = 5; y <= 18; y++) {
      for (let x = 6; x <= 9; x++) put(x, y, 241, 201, 155, 255);
      for (let x = 14; x <= 17; x++) put(x, y, 241, 201, 155, 255);
    }
  } else if (kind === "prev") {
    for (let y = 5; y <= 18; y++) {
      for (let x = 5; x <= 7; x++) put(x, y);
      const progress = 1 - Math.abs(y - 11.5) / 6.5;
      const minX = Math.round(18 - progress * 9);
      for (let x = minX; x <= 18; x++) put(x, y);
    }
  } else if (kind === "next") {
    for (let y = 5; y <= 18; y++) {
      for (let x = 16; x <= 18; x++) put(x, y);
      const progress = 1 - Math.abs(y - 11.5) / 6.5;
      const maxX = Math.round(5 + progress * 9);
      for (let x = 5; x <= maxX; x++) put(x, y);
    }
  }
  return import_electron2.nativeImage.createFromBuffer(buf, { width: size, height: size });
}
var WindowsNativeController = class {
  tray = null;
  callbacks;
  isPlaying = false;
  desktopLyricsLocked = true;
  appIcon;
  iconPrev;
  iconPlay;
  iconPause;
  iconNext;
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.appIcon = createMountainBeaconIcon(32);
    this.iconPrev = createGlyphIcon("prev");
    this.iconPlay = createGlyphIcon("play");
    this.iconPause = createGlyphIcon("pause");
    this.iconNext = createGlyphIcon("next");
  }
  getAppIcon() {
    return this.appIcon;
  }
  setupTray() {
    if (this.tray) return;
    try {
      this.tray = new import_electron2.Tray(this.appIcon);
      this.tray.setToolTip("\u97F3\u6808 MeloHarbor \xB7 \u6C89\u6D78\u5F0F\u97F3\u4E50\u64AD\u653E\u5668");
      this.tray.on("double-click", () => this.callbacks.onShowMain());
      this.refreshTrayMenu();
    } catch {
    }
  }
  refreshTrayMenu() {
    if (!this.tray) return;
    const menu = import_electron2.Menu.buildFromTemplate([
      { label: "\u663E\u793A\u97F3\u6808\u4E3B\u7A97\u53E3", click: () => this.callbacks.onShowMain() },
      { type: "separator" },
      {
        label: this.isPlaying ? "\u6682\u505C\u64AD\u653E" : "\u7EE7\u7EED\u64AD\u653E",
        click: () => this.callbacks.onPlaybackCommand("toggle")
      },
      { label: "\u4E0A\u4E00\u9996", click: () => this.callbacks.onPlaybackCommand("prev") },
      { label: "\u4E0B\u4E00\u9996", click: () => this.callbacks.onPlaybackCommand("next") },
      { type: "separator" },
      { label: "\u8FF7\u4F60\u60AC\u6D6E\u80F6\u56CA\u7A97", click: () => this.callbacks.onToggleMiniCapsule() },
      { label: "\u5F00\u5173\u684C\u9762\u60AC\u6D6E\u6B4C\u8BCD", click: () => this.callbacks.onToggleDesktopLyrics() },
      {
        label: this.desktopLyricsLocked ? "\u89E3\u9501\u684C\u9762\u6B4C\u8BCD\uFF08\u5141\u8BB8\u62D6\u52A8\uFF09" : "\u9501\u5B9A\u684C\u9762\u6B4C\u8BCD\uFF08\u9F20\u6807\u7A7F\u900F\uFF09",
        click: () => this.callbacks.onToggleDesktopLyricsLock()
      },
      { type: "separator" },
      { label: "\u9000\u51FA\u97F3\u6808 MeloHarbor", click: () => this.callbacks.onQuit() }
    ]);
    this.tray.setContextMenu(menu);
  }
  updateTaskbarThumbar(mainWindow2, playing) {
    this.isPlaying = playing;
    this.refreshTrayMenu();
    if (!mainWindow2 || mainWindow2.isDestroyed() || process.platform !== "win32") return;
    try {
      mainWindow2.setThumbarButtons([
        {
          tooltip: "\u4E0A\u4E00\u9996",
          icon: this.iconPrev,
          click: () => this.callbacks.onPlaybackCommand("prev")
        },
        {
          tooltip: playing ? "\u6682\u505C" : "\u64AD\u653E",
          icon: playing ? this.iconPause : this.iconPlay,
          click: () => this.callbacks.onPlaybackCommand("toggle")
        },
        {
          tooltip: "\u4E0B\u4E00\u9996",
          icon: this.iconNext,
          click: () => this.callbacks.onPlaybackCommand("next")
        }
      ]);
    } catch {
    }
  }
  setDesktopLyricsLockState(locked) {
    this.desktopLyricsLocked = locked;
    this.refreshTrayMenu();
  }
  registerGlobalHotkeys(enabled) {
    import_electron2.globalShortcut.unregisterAll();
    if (!enabled) return;
    const safeReg = (accel, fn) => {
      try {
        import_electron2.globalShortcut.register(accel, fn);
      } catch {
      }
    };
    safeReg("MediaPlayPause", () => this.callbacks.onPlaybackCommand("toggle"));
    safeReg("MediaNextTrack", () => this.callbacks.onPlaybackCommand("next"));
    safeReg("MediaPreviousTrack", () => this.callbacks.onPlaybackCommand("prev"));
    safeReg("CommandOrControl+Alt+L", () => this.callbacks.onToggleDesktopLyricsLock());
  }
  attachPowerMonitor() {
    import_electron2.powerMonitor.on("suspend", () => this.callbacks.onSystemSuspend());
    import_electron2.powerMonitor.on("lock-screen", () => this.callbacks.onSystemSuspend());
    import_electron2.powerMonitor.on("resume", () => this.callbacks.onSystemResume());
    import_electron2.powerMonitor.on("unlock-screen", () => this.callbacks.onSystemResume());
  }
  dispose() {
    import_electron2.globalShortcut.unregisterAll();
    this.tray?.destroy();
    this.tray = null;
  }
};

// src/main.ts
import_electron3.protocol.registerSchemesAsPrivileged([
  {
    scheme: LOCAL_PROTOCOL_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      bypassCSP: false
    }
  }
]);
if (process.platform === "win32") {
  import_electron3.app.setAppUserModelId("com.meloharbor.player");
}
var isDev = Boolean(process.env.MELOHARBOR_DEV_URL);
var devRendererUrl = process.env.MELOHARBOR_DEV_URL || "";
function resolveAssetsDir() {
  const candidates = [
    import_node_path3.default.join(process.resourcesPath ?? "", "assets"),
    import_node_path3.default.resolve(__dirname, "../../../assets"),
    import_node_path3.default.resolve(process.cwd(), "assets")
  ];
  for (const c of candidates) {
    if (c && import_node_fs3.default.existsSync(c)) return c;
  }
  return import_node_path3.default.resolve(__dirname, "../../../assets");
}
function resolveRendererHtml() {
  const candidates = [
    import_node_path3.default.resolve(__dirname, "../../renderer/dist/index.html"),
    import_node_path3.default.join(process.resourcesPath ?? "", "renderer/index.html")
  ];
  for (const c of candidates) {
    if (import_node_fs3.default.existsSync(c)) return c;
  }
  return candidates[0];
}
function resolveCoreServiceEntry() {
  const candidates = [
    import_node_path3.default.resolve(__dirname, "../../core-service/dist/index.mjs"),
    import_node_path3.default.join(process.resourcesPath ?? "", "core-service/index.mjs")
  ];
  for (const c of candidates) {
    if (import_node_fs3.default.existsSync(c)) return c;
  }
  return candidates[0];
}
var builtinAssetsDir = resolveAssetsDir();
var protocolPolicy = createLocalProtocolPolicy([builtinAssetsDir]);
var vault;
var nativeCtrl;
var coreProc = null;
var coreReadyPromise = null;
var mainWindow = null;
var miniWindow = null;
var lyricsWindow = null;
var isQuitting = false;
var desktopLyricsLocked = true;
var crashRecoveryCount = 0;
var windowMinimized = false;
var minimizeTrimTimer = null;
var lastGpuInfo = {
  adapter: "Hardware GPU",
  isDiscrete: true,
  recommendedTier: "ultra"
};
var sleepTimerState = {
  active: false,
  mode: "off",
  endsAtMs: null,
  fadeOutSec: 10,
  fading: false
};
var sleepTimerHandle = null;
var pendingCoreCalls = /* @__PURE__ */ new Map();
function broadcastToMain(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("meloharbor:event", { channel, payload });
  }
}
function callCore(method, params) {
  return new Promise(async (resolve, reject) => {
    try {
      if (coreReadyPromise) await coreReadyPromise;
    } catch (err) {
      reject(err);
      return;
    }
    if (!coreProc) {
      reject(new Error("Core UtilityProcess is not running"));
      return;
    }
    const id = `rpc_${import_node_crypto4.default.randomUUID()}`;
    const timeoutMs = method === "provider:syncPlaylists" || method === "library:importPaths" ? 12e4 : 3e4;
    const timer = setTimeout(() => {
      pendingCoreCalls.delete(id);
      reject(new Error(`Core RPC timeout (${method})`));
    }, timeoutMs);
    pendingCoreCalls.set(id, {
      resolve: (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      }
    });
    const req = { id, method, params };
    coreProc.postMessage(req);
  });
}
async function handleReverseCoreRpc(method, params) {
  switch (method) {
    case "protocol:allow": {
      const paths = params.paths ?? [];
      const isDir = Boolean(params.isDir);
      for (const p of paths) {
        if (!p) continue;
        if (isDir) allowRootDirectory(protocolPolicy, p);
        else allowLocalFile(protocolPolicy, p);
      }
      return true;
    }
    case "vault:getProvider":
      return vault.getProviderCredential(params.provider);
    case "vault:saveProvider":
      vault.saveProviderCredential(params.cred);
      return true;
    case "vault:deleteProvider":
      vault.deleteProviderCredential(params.provider);
      return true;
    case "vault:clearPartition":
      await clearProviderSessionPartition(params.provider);
      return true;
    case "vault:getAiKey":
      return vault.getAiApiKey();
    case "net:fetch": {
      const url = String(params.url || "");
      const method2 = String(params.method || "GET");
      const headers = params.headers ?? {};
      const body = typeof params.body === "string" ? params.body : void 0;
      const timeoutMs = Math.max(3e3, Math.min(3e4, Number(params.timeoutMs || 18e3)));
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await import_electron3.net.fetch(url, {
          method: method2,
          headers,
          body,
          signal: ctrl.signal,
          bypassCustomProtocolHandlers: true
        });
        const text = await res.text();
        return { ok: res.ok, status: res.status, text };
      } finally {
        clearTimeout(timer);
      }
    }
    default:
      throw new Error(`Unknown reverse RPC: ${method}`);
  }
}
function spawnCoreService() {
  const entry = resolveCoreServiceEntry();
  coreReadyPromise = new Promise((resolve, reject) => {
    let settled = false;
    const proc = import_electron3.utilityProcess.fork(entry, [], {
      serviceName: "MeloHarborCoreService",
      stdio: "pipe"
    });
    coreProc = proc;
    proc.on("message", async (msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.__ready) {
        if (!settled) {
          settled = true;
          resolve();
        }
        return;
      }
      if (msg.__event && typeof msg.event === "string") {
        broadcastToMain(msg.event, msg.payload);
        return;
      }
      if (msg.__reverseRpc && typeof msg.id === "string" && typeof msg.method === "string") {
        try {
          const result = await handleReverseCoreRpc(
            msg.method,
            msg.params ?? {}
          );
          proc.postMessage({ __reverseReply: true, id: msg.id, ok: true, result });
        } catch (err) {
          proc.postMessage({
            __reverseReply: true,
            id: msg.id,
            ok: false,
            error: { message: err instanceof Error ? err.message : String(err) }
          });
        }
        return;
      }
      const resp = msg;
      if (resp.id && pendingCoreCalls.has(resp.id)) {
        const p = pendingCoreCalls.get(resp.id);
        pendingCoreCalls.delete(resp.id);
        if (resp.ok) p.resolve(resp.result);
        else p.reject(new Error(resp.error?.message ?? "Core RPC failed"));
      }
    });
    proc.on("exit", (code) => {
      if (!settled) {
        settled = true;
        reject(new Error(`Core service exited prematurely with code ${code}`));
      }
      for (const [id, p] of pendingCoreCalls) {
        p.reject(new Error("Core service exited"));
        pendingCoreCalls.delete(id);
      }
      coreProc = null;
      if (!isQuitting) {
        setTimeout(async () => {
          try {
            await spawnCoreService();
            await initCoreService();
            broadcastToMain("system:coreRecovered", {});
          } catch {
          }
        }, 500);
      }
    });
  });
  return coreReadyPromise;
}
async function initCoreService() {
  const userDataDir = import_electron3.app.getPath("userData");
  allowRootDirectory(protocolPolicy, import_node_path3.default.join(userDataDir, "covers"));
  await callCore("init", {
    userDataDir,
    builtinAssetsDir,
    skipV0Migration: process.env.MELOHARBOR_SKIP_V0_MIGRATION === "1",
    v0SessionPathOverride: process.env.MELOHARBOR_V0_SESSION_OVERRIDE || void 0
  });
}
async function detectGpuCapabilities() {
  try {
    const info = await import_electron3.app.getGPUInfo("basic");
    const devices = info.gpuDevice ?? [];
    const desc = devices.map((d) => d.description || "").filter(Boolean).join(" + ");
    const isDiscrete = /nvidia|geforce|rtx|gtx|radeon rx|arc a\d/i.test(desc) || devices.some((d) => d.vendorId === 4318 || d.vendorId === 4098);
    const recommendedTier = isDiscrete ? "ultra" : "balanced";
    lastGpuInfo = {
      adapter: desc || "Integrated Graphics",
      isDiscrete,
      recommendedTier
    };
  } catch {
    lastGpuInfo = {
      adapter: "Hardware GPU",
      isDiscrete: false,
      recommendedTier: "balanced"
    };
  }
}
function getOverlayUrl(hash) {
  if (isDev) {
    return `${devRendererUrl}#${hash}`;
  }
  const fileUrl = new URL(`file:///${resolveRendererHtml().replace(/\\/g, "/")}`);
  fileUrl.hash = hash;
  return fileUrl.toString();
}
function createMainWindow() {
  const win = new import_electron3.BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 620,
    frame: false,
    show: false,
    backgroundColor: "#000000",
    title: "\u97F3\u6808 MeloHarbor \xB7 3D Spatial",
    icon: nativeCtrl.getAppIcon(),
    webPreferences: {
      preload: import_node_path3.default.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
      // Keep audio clock accurate even when minimized
    }
  });
  win.once("ready-to-show", () => {
    win.show();
    nativeCtrl.updateTaskbarThumbar(win, false);
  });
  win.on("minimize", () => {
    windowMinimized = true;
    broadcastToMain("window:state", {
      maximized: win.isMaximized(),
      fullscreen: win.isFullScreen(),
      minimized: true
    });
    if (minimizeTrimTimer) clearTimeout(minimizeTrimTimer);
    minimizeTrimTimer = setTimeout(() => {
      if (windowMinimized) {
        void import_electron3.session.defaultSession.clearCache();
      }
    }, 12e3);
  });
  win.on("restore", () => {
    windowMinimized = false;
    if (minimizeTrimTimer) clearTimeout(minimizeTrimTimer);
    broadcastToMain("window:state", {
      maximized: win.isMaximized(),
      fullscreen: win.isFullScreen(),
      minimized: false
    });
  });
  win.on("maximize", () => {
    broadcastToMain("window:state", { maximized: true, fullscreen: win.isFullScreen(), minimized: false });
  });
  win.on("unmaximize", () => {
    broadcastToMain("window:state", { maximized: false, fullscreen: win.isFullScreen(), minimized: false });
  });
  win.on("enter-full-screen", () => {
    broadcastToMain("window:state", { maximized: win.isMaximized(), fullscreen: true, minimized: false });
  });
  win.on("leave-full-screen", () => {
    broadcastToMain("window:state", { maximized: win.isMaximized(), fullscreen: false, minimized: false });
  });
  win.on("close", async (e) => {
    if (isQuitting) return;
    try {
      const settings = await callCore("settings:get");
      if (settings.desktop.closeToTray) {
        e.preventDefault();
        win.hide();
        windowMinimized = true;
        broadcastToMain("window:state", { maximized: false, fullscreen: false, minimized: true });
      }
    } catch {
    }
  });
  win.webContents.on("render-process-gone", (_ev, details) => {
    if (isQuitting) return;
    if (details.reason !== "clean-exit") {
      crashRecoveryCount += 1;
      setTimeout(() => {
        if (!win.isDestroyed()) {
          void loadMainRenderer(win);
          win.webContents.once("did-finish-load", () => {
            broadcastToMain("system:crashRecovered", {
              count: crashRecoveryCount,
              reason: details.reason
            });
          });
        }
      }, 300);
    }
  });
  void loadMainRenderer(win);
  return win;
}
async function loadMainRenderer(win) {
  if (isDev) {
    await win.loadURL(devRendererUrl);
  } else {
    await win.loadFile(resolveRendererHtml());
  }
}
function toggleMiniCapsuleWindow(forceOpen) {
  const shouldOpen = forceOpen !== void 0 ? forceOpen : !(miniWindow && !miniWindow.isDestroyed());
  if (!shouldOpen) {
    if (miniWindow && !miniWindow.isDestroyed()) miniWindow.close();
    miniWindow = null;
    return false;
  }
  if (miniWindow && !miniWindow.isDestroyed()) {
    miniWindow.show();
    return true;
  }
  const display = import_electron3.screen.getPrimaryDisplay().workArea;
  miniWindow = new import_electron3.BrowserWindow({
    width: 348,
    height: 76,
    x: display.x + display.width - 372,
    y: display.y + display.height - 100,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: true,
    webPreferences: {
      preload: import_node_path3.default.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  miniWindow.setAlwaysOnTop(true, "floating");
  miniWindow.on("closed", () => {
    miniWindow = null;
  });
  void miniWindow.loadURL(getOverlayUrl("mini-capsule"));
  return true;
}
function toggleDesktopLyricsWindow(forceOpen) {
  const shouldOpen = forceOpen !== void 0 ? forceOpen : !(lyricsWindow && !lyricsWindow.isDestroyed());
  if (!shouldOpen) {
    if (lyricsWindow && !lyricsWindow.isDestroyed()) lyricsWindow.close();
    lyricsWindow = null;
    return false;
  }
  if (lyricsWindow && !lyricsWindow.isDestroyed()) {
    lyricsWindow.show();
    return true;
  }
  const display = import_electron3.screen.getPrimaryDisplay().workArea;
  const width = Math.min(920, Math.round(display.width * 0.62));
  const height = 118;
  lyricsWindow = new import_electron3.BrowserWindow({
    width,
    height,
    x: Math.round(display.x + (display.width - width) / 2),
    y: Math.round(display.y + display.height - height - 38),
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: true,
    skipTaskbar: true,
    focusable: !desktopLyricsLocked,
    hasShadow: false,
    webPreferences: {
      preload: import_node_path3.default.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  lyricsWindow.setAlwaysOnTop(true, "screen-saver");
  applyDesktopLyricsLock(desktopLyricsLocked);
  lyricsWindow.on("closed", () => {
    lyricsWindow = null;
  });
  void lyricsWindow.loadURL(getOverlayUrl("desktop-lyrics"));
  return true;
}
function applyDesktopLyricsLock(locked) {
  desktopLyricsLocked = locked;
  nativeCtrl?.setDesktopLyricsLockState(locked);
  if (lyricsWindow && !lyricsWindow.isDestroyed()) {
    lyricsWindow.setIgnoreMouseEvents(locked, { forward: true });
    lyricsWindow.setFocusable(!locked);
    lyricsWindow.webContents.send("meloharbor:event", {
      channel: "overlay:lyricsLockChanged",
      payload: { locked }
    });
  }
  broadcastToMain("overlay:lyricsLockChanged", { locked });
}
function configureSleepTimer(config) {
  if (sleepTimerHandle) {
    clearTimeout(sleepTimerHandle);
    sleepTimerHandle = null;
  }
  const fadeOutSec = Math.max(3, Math.min(30, config.fadeOutSec ?? 10));
  if (config.mode === "off") {
    sleepTimerState = { active: false, mode: "off", endsAtMs: null, fadeOutSec, fading: false };
    broadcastToMain("sleepTimer:changed", sleepTimerState);
    return sleepTimerState;
  }
  if (config.mode === "minutes") {
    const mins = Math.max(1, Math.min(360, config.minutes ?? 30));
    const endsAtMs = Date.now() + mins * 6e4;
    sleepTimerState = { active: true, mode: "minutes", endsAtMs, fadeOutSec, fading: false };
    const triggerInMs = Math.max(500, mins * 6e4 - fadeOutSec * 1e3);
    sleepTimerHandle = setTimeout(() => {
      sleepTimerState = { ...sleepTimerState, fading: true };
      broadcastToMain("sleepTimer:fadeNow", { fadeOutSec });
      broadcastToMain("sleepTimer:changed", sleepTimerState);
      setTimeout(() => {
        sleepTimerState = { active: false, mode: "off", endsAtMs: null, fadeOutSec, fading: false };
        broadcastToMain("sleepTimer:changed", sleepTimerState);
      }, fadeOutSec * 1e3 + 500);
    }, triggerInMs);
  } else {
    sleepTimerState = {
      active: true,
      mode: config.mode,
      endsAtMs: null,
      fadeOutSec,
      fading: false
    };
  }
  broadcastToMain("sleepTimer:changed", sleepTimerState);
  return sleepTimerState;
}
function registerIpcHandlers() {
  import_electron3.ipcMain.handle("app:getBootstrap", async () => {
    const settings = await callCore("settings:get");
    const demoDir = import_node_path3.default.join(builtinAssetsDir, "media");
    return {
      settings,
      protocolToken: protocolPolicy.capabilityToken,
      builtinAssets: {
        harborImage: buildLocalMediaUrl(import_node_path3.default.join(builtinAssetsDir, "art/harbor.jpg"), protocolPolicy.capabilityToken),
        tideImage: buildLocalMediaUrl(import_node_path3.default.join(builtinAssetsDir, "art/tide.jpg"), protocolPolicy.capabilityToken),
        harborVideo: buildLocalMediaUrl(import_node_path3.default.join(builtinAssetsDir, "media/\u6E2F\u6E7E\u73AF\u6E38.mp4"), protocolPolicy.capabilityToken),
        demoTracksDir: demoDir
      },
      appVersion: import_electron3.app.getVersion() || "1.0.0",
      platform: process.platform,
      userDataDir: import_electron3.app.getPath("userData"),
      gpuInfo: lastGpuInfo
    };
  });
  import_electron3.ipcMain.handle("window:control", (_ev, action) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    switch (action) {
      case "minimize":
        mainWindow.minimize();
        break;
      case "maximize":
        mainWindow.maximize();
        break;
      case "unmaximize":
        mainWindow.unmaximize();
        break;
      case "toggleMaximize":
        if (mainWindow.isFullScreen()) mainWindow.setFullScreen(false);
        else if (mainWindow.isMaximized()) mainWindow.unmaximize();
        else mainWindow.maximize();
        break;
      case "fullscreen":
        mainWindow.setFullScreen(!mainWindow.isFullScreen());
        break;
      case "showMain":
        mainWindow.show();
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
        break;
      case "close":
        mainWindow.close();
        break;
    }
  });
  import_electron3.ipcMain.handle("window:getState", () => ({
    maximized: Boolean(mainWindow?.isMaximized()),
    fullscreen: Boolean(mainWindow?.isFullScreen()),
    minimized: Boolean(mainWindow?.isMinimized() || windowMinimized)
  }));
  import_electron3.ipcMain.handle("overlay:toggleMini", (_ev, open) => toggleMiniCapsuleWindow(open));
  import_electron3.ipcMain.handle("overlay:toggleLyrics", (_ev, open) => toggleDesktopLyricsWindow(open));
  import_electron3.ipcMain.handle("overlay:setLyricsLocked", (_ev, locked) => {
    applyDesktopLyricsLock(Boolean(locked));
    return desktopLyricsLocked;
  });
  import_electron3.ipcMain.on("overlay:broadcastLyrics", (_ev, payload) => {
    if (lyricsWindow && !lyricsWindow.isDestroyed()) {
      lyricsWindow.webContents.send("meloharbor:event", {
        channel: "overlay:lyricsData",
        payload: { ...payload, locked: desktopLyricsLocked }
      });
    }
  });
  import_electron3.ipcMain.on("overlay:broadcastMini", (_ev, payload) => {
    if (miniWindow && !miniWindow.isDestroyed()) {
      miniWindow.webContents.send("meloharbor:event", {
        channel: "overlay:miniData",
        payload
      });
    }
  });
  import_electron3.ipcMain.on("overlay:command", (_ev, cmd) => {
    if (cmd === "showMain") {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
      return;
    }
    if (cmd === "closeMini") {
      toggleMiniCapsuleWindow(false);
      return;
    }
    if (cmd === "toggleLyricsLock") {
      applyDesktopLyricsLock(!desktopLyricsLocked);
      return;
    }
    broadcastToMain("playback:command", { command: cmd });
  });
  import_electron3.ipcMain.on("native:updateSmtc", (_ev, payload) => {
    nativeCtrl?.updateTaskbarThumbar(mainWindow, payload.playing);
  });
  import_electron3.ipcMain.handle("system:getTelemetry", async () => {
    const metrics = import_electron3.app.getAppMetrics();
    const totalKb = metrics.reduce((sum, m) => sum + (m.memory?.workingSetSize ?? 0), 0);
    const settings = await callCore("settings:get");
    return {
      fps: 60,
      frameTimeMs: 16.6,
      gpuTier: settings.visual.qualityTier,
      memoryRssMb: Math.round(totalKb / 1024),
      rendererHeapMb: Math.round(process.memoryUsage().heapUsed / (1024 * 1024)),
      videoDecodingActive: !windowMinimized && settings.visual.scene === "harbor" && (settings.visual.backdropType === "video" || settings.visual.backdropType === "builtin_video" || settings.visual.backdropType === "wallpaper_engine"),
      activeScene: settings.visual.scene,
      windowMinimized,
      crashRecoveryCount
    };
  });
  import_electron3.ipcMain.handle("system:trimMemory", async () => {
    await import_electron3.session.defaultSession.clearCache();
    return { trimmed: true };
  });
  import_electron3.ipcMain.handle(
    "system:getLocalWeather",
    async (_ev, customCity, forceRefresh) => {
      return fetchLocalWeather(
        customCity,
        Boolean(forceRefresh),
        (url, init) => import_electron3.net.fetch(url, init)
      );
    }
  );
  import_electron3.ipcMain.handle("media:toLocalUrl", (_ev, filePath) => {
    if (!filePath) return "";
    if (filePath.startsWith("http://")) {
      return filePath.replace(/^http:\/\//i, "https://");
    }
    if (filePath.startsWith("https://") || filePath.startsWith("meloharbor-local://")) {
      return filePath;
    }
    allowLocalFile(protocolPolicy, filePath);
    return buildLocalMediaUrl(filePath, protocolPolicy.capabilityToken);
  });
  import_electron3.ipcMain.handle("dialog:pickFiles", async (_ev, kind) => {
    if (!mainWindow) return [];
    if (kind === "save_meloscene") {
      const r2 = await import_electron3.dialog.showSaveDialog(mainWindow, {
        title: "\u5BFC\u51FA\u97F3\u6808\u573A\u666F\u5305 (.meloscene)",
        defaultPath: "\u6211\u7684\u6E2F\u6E7E\u6C1B\u56F4.meloscene",
        filters: [{ name: "\u97F3\u6808\u573A\u666F\u5305", extensions: ["meloscene"] }]
      });
      return r2.canceled || !r2.filePath ? [] : [r2.filePath];
    }
    if (kind === "save_png") {
      const r2 = await import_electron3.dialog.showSaveDialog(mainWindow, {
        title: "\u5BFC\u51FA\u6B4C\u8BCD\u6D77\u62A5\u5361 PNG",
        defaultPath: "\u97F3\u6808\u6B4C\u8BCD\u6D77\u62A5.png",
        filters: [{ name: "PNG \u56FE\u50CF", extensions: ["png"] }]
      });
      return r2.canceled || !r2.filePath ? [] : [r2.filePath];
    }
    if (kind === "folder") {
      const r2 = await import_electron3.dialog.showOpenDialog(mainWindow, {
        title: "\u9009\u62E9\u672C\u5730\u97F3\u4E50\u6587\u4EF6\u5939",
        properties: ["openDirectory"]
      });
      return r2.canceled ? [] : r2.filePaths;
    }
    const filtersMap = {
      audio: [
        { name: "\u97F3\u9891\u6587\u4EF6", extensions: ["flac", "wav", "mp3", "m4a", "aac", "ogg", "opus", "wma", "aiff"] }
      ],
      image: [{ name: "\u80CC\u666F\u56FE\u7247", extensions: ["jpg", "jpeg", "png", "webp", "bmp"] }],
      cover: [{ name: "\u4E13\u8F91\u5C01\u9762\u56FE\u7247", extensions: ["jpg", "jpeg", "png", "webp"] }],
      video: [{ name: "\u5FAA\u73AF\u89C6\u9891\u80CC\u666F", extensions: ["mp4", "m4v", "mov", "webm"] }],
      meloscene: [{ name: "\u97F3\u6808\u573A\u666F\u5305", extensions: ["meloscene", "json"] }]
    };
    const r = await import_electron3.dialog.showOpenDialog(mainWindow, {
      title: "\u9009\u62E9\u6587\u4EF6",
      properties: kind === "audio" ? ["openFile", "multiSelections"] : ["openFile"],
      filters: filtersMap[kind] ?? []
    });
    if (!r.canceled) {
      for (const fp of r.filePaths) allowLocalFile(protocolPolicy, fp);
    }
    return r.canceled ? [] : r.filePaths;
  });
  import_electron3.ipcMain.handle("media:saveDataUrlPng", async (_ev, dataUrl, defaultName) => {
    if (!mainWindow) return { saved: false };
    const r = await import_electron3.dialog.showSaveDialog(mainWindow, {
      title: "\u4FDD\u5B58\u97F3\u6808\u6B4C\u8BCD\u6D77\u62A5\u5361",
      defaultPath: defaultName || "\u97F3\u6808\u6B4C\u8BCD\u6D77\u62A5.png",
      filters: [{ name: "PNG \u56FE\u50CF", extensions: ["png"] }]
    });
    if (r.canceled || !r.filePath) return { saved: false };
    const base64 = dataUrl.replace(/^data:image\/png;base64,/, "");
    import_node_fs3.default.writeFileSync(r.filePath, Buffer.from(base64, "base64"));
    return { saved: true, filePath: r.filePath };
  });
  import_electron3.ipcMain.handle("media:copyDataUrlClipboard", (_ev, dataUrl) => {
    const img = import_electron3.nativeImage.createFromDataURL(dataUrl);
    if (img.isEmpty()) return false;
    import_electron3.clipboard.writeImage(img);
    return true;
  });
  import_electron3.ipcMain.handle("shell:openExternal", async (_ev, url) => {
    if (url.startsWith("https://") || url.startsWith("http://")) {
      await import_electron3.shell.openExternal(url);
    }
  });
  import_electron3.ipcMain.handle("shell:revealInFolder", (_ev, filePath) => {
    if (filePath && import_node_fs3.default.existsSync(filePath)) {
      import_electron3.shell.showItemInFolder(filePath);
    }
  });
  import_electron3.ipcMain.handle("settings:get", () => callCore("settings:get"));
  import_electron3.ipcMain.handle("settings:update", async (_ev, patch) => {
    const updated = await callCore("settings:update", { patch });
    if (patch.desktop?.globalHotkeysEnabled !== void 0) {
      nativeCtrl?.registerGlobalHotkeys(updated.desktop.globalHotkeysEnabled);
    }
    return updated;
  });
  import_electron3.ipcMain.handle("scene:export", async (_ev, name, description) => {
    const pack = await callCore("scene:export", { name, description });
    if (!mainWindow) return { saved: false, pack };
    const r = await import_electron3.dialog.showSaveDialog(mainWindow, {
      title: "\u5BFC\u51FA .meloscene \u573A\u666F\u5305",
      defaultPath: `${name.replace(/[\\/:*?"<>|]/g, "_") || "meloharbor-scene"}.meloscene`,
      filters: [{ name: "\u97F3\u6808\u573A\u666F\u5305", extensions: ["meloscene"] }]
    });
    if (r.canceled || !r.filePath) return { saved: false, pack };
    import_node_fs3.default.writeFileSync(r.filePath, JSON.stringify(pack, null, 2), "utf8");
    return { saved: true, filePath: r.filePath, pack };
  });
  import_electron3.ipcMain.handle("scene:import", async (_ev, explicitPath) => {
    let targetPath = explicitPath;
    if (!targetPath && mainWindow) {
      const r = await import_electron3.dialog.showOpenDialog(mainWindow, {
        title: "\u5BFC\u5165 .meloscene \u573A\u666F\u5305",
        properties: ["openFile"],
        filters: [{ name: "\u97F3\u6808\u573A\u666F\u5305", extensions: ["meloscene", "json"] }]
      });
      if (r.canceled || r.filePaths.length === 0) return { imported: false };
      targetPath = r.filePaths[0];
    }
    if (!targetPath || !import_node_fs3.default.existsSync(targetPath)) {
      return { imported: false, error: "\u6587\u4EF6\u4E0D\u5B58\u5728" };
    }
    try {
      const pack = JSON.parse(import_node_fs3.default.readFileSync(targetPath, "utf8"));
      const res = await callCore("scene:import", {
        pack
      });
      return { imported: true, settings: res.settings, pack: res.pack };
    } catch (err) {
      return { imported: false, error: err.message };
    }
  });
  const proxy = (ipcName, coreMethod, mapArgs) => {
    import_electron3.ipcMain.handle(
      ipcName,
      (_ev, ...args) => callCore(coreMethod, mapArgs ? mapArgs(...args) : args[0])
    );
  };
  proxy("library:listTracks", "library:listTracks", (query) => ({ query }));
  proxy("library:importPaths", "library:importPaths", (paths) => ({ paths }));
  proxy("library:deleteTrack", "library:deleteTrack", (trackId) => ({ trackId }));
  proxy("library:toggleFavorite", "library:toggleFavorite", (trackId) => ({ trackId }));
  proxy("library:updateTrackMeta", "library:updateTrackMeta", (trackId, patch) => ({ trackId, patch }));
  proxy("library:ensureTrackCover", "library:ensureTrackCover", (trackId) => ({ trackId }));
  proxy("library:rescanMissingCovers", "library:rescanMissingCovers");
  proxy("library:relocateMissing", "library:relocateMissing", (searchFolder) => ({ searchFolder }));
  proxy("library:addWatchedFolder", "library:addWatchedFolder", (folder) => ({ folder }));
  proxy("library:removeWatchedFolder", "library:removeWatchedFolder", (folder) => ({ folder }));
  proxy("library:getAcousticProfile", "library:getAcousticProfile", (trackId) => ({ trackId }));
  proxy("library:triggerAnalysis", "library:triggerAnalysis", (trackIds) => ({ trackIds }));
  proxy("library:recordPlayHistory", "library:recordPlayHistory", (trackId, sceneUsed, listenedMs) => ({
    trackId,
    sceneUsed,
    listenedMs
  }));
  proxy("library:getListeningSummary", "library:getListeningSummary");
  proxy("library:getRecentTracks", "library:getRecentTracks", (limit) => ({ limit }));
  proxy("playlist:list", "playlist:list");
  proxy("playlist:create", "playlist:create", (name, coverOverride) => ({ name, coverOverride }));
  proxy("playlist:rename", "playlist:rename", (playlistId, name) => ({ playlistId, name }));
  proxy("playlist:delete", "playlist:delete", (playlistId) => ({ playlistId }));
  proxy("playlist:getTracks", "playlist:getTracks", (playlistId) => ({ playlistId }));
  proxy("playlist:addTracks", "playlist:addTracks", (playlistId, trackIds) => ({ playlistId, trackIds }));
  proxy("playlist:removeTrack", "playlist:removeTrack", (playlistId, trackId) => ({ playlistId, trackId }));
  proxy("playlist:reorderTracks", "playlist:reorderTracks", (playlistId, orderedTrackIds) => ({
    playlistId,
    orderedTrackIds
  }));
  proxy("queue:get", "queue:get");
  proxy("queue:setTracks", "queue:setTracks", (trackIds, startTrackId, origin) => ({
    trackIds,
    startTrackId,
    origin
  }));
  proxy("queue:enqueue", "queue:enqueue", (trackIds, mode, origin, aiProposalId) => ({
    trackIds,
    mode,
    origin,
    aiProposalId
  }));
  proxy("queue:removeItem", "queue:removeItem", (queueItemId) => ({ queueItemId }));
  proxy("queue:reorder", "queue:reorder", (fromIndex, toIndex) => ({ fromIndex, toIndex }));
  proxy("queue:clear", "queue:clear");
  proxy("queue:setCurrent", "queue:setCurrent", (queueItemId) => ({ queueItemId }));
  proxy("lyrics:loadForTrack", "lyrics:loadForTrack", (trackId) => ({ trackId }));
  proxy("lyrics:searchOnlineAndSave", "lyrics:searchOnlineAndSave", (trackId, query) => ({
    trackId,
    query
  }));
  proxy("wallpaperEngine:scan", "wallpaperEngine:scan", (customRoot) => ({ customRoot }));
  proxy("provider:getAccounts", "provider:getAccounts");
  proxy("provider:checkSession", "provider:checkSession", (provider) => ({ provider }));
  proxy("provider:syncPlaylists", "provider:syncPlaylists", (provider) => ({ provider }));
  proxy("provider:search", "provider:search", (query, providers) => ({ query, providers }));
  proxy("provider:resolveStream", "provider:resolveStream", (trackId, playbackEpoch) => ({
    trackId,
    playbackEpoch
  }));
  proxy("provider:logout", "provider:logout", (provider) => ({ provider }));
  import_electron3.ipcMain.handle("provider:openLogin", async (_ev, provider) => {
    await openIsolatedProviderLogin(provider, mainWindow, vault);
    return callCore("provider:checkSession", { provider });
  });
  import_electron3.ipcMain.handle("ai:setApiKey", async (_ev, apiKey) => {
    vault.setAiApiKey(apiKey);
    const hasApiKey = vault.hasAiApiKey();
    const cur = await callCore("settings:get");
    await callCore("settings:update", { patch: { ai: { ...cur.ai, hasApiKey } } });
    return { saved: true, hasApiKey };
  });
  import_electron3.ipcMain.handle("ai:clearApiKey", async () => {
    vault.setAiApiKey("");
    const cur = await callCore("settings:get");
    await callCore("settings:update", { patch: { ai: { ...cur.ai, hasApiKey: false } } });
  });
  import_electron3.ipcMain.handle("ai:updateConfig", async (_ev, patch) => {
    const cur = await callCore("settings:get");
    const updated = await callCore("settings:update", {
      patch: { ai: { ...cur.ai, ...patch, hasApiKey: vault.hasAiApiKey() } }
    });
    return updated.ai;
  });
  proxy("ai:requestProposal", "ai:requestProposal", (prompt, currentTrackId, queueEpoch) => ({
    prompt,
    currentTrackId,
    queueEpoch
  }));
  proxy("ai:applyProposal", "ai:applyProposal", (proposalId, selectedTrackIds, expectedQueueEpoch) => ({
    proposalId,
    selectedTrackIds,
    expectedQueueEpoch
  }));
  proxy("ai:undoProposal", "ai:undoProposal", (proposalId) => ({ proposalId }));
  proxy("ai:invalidateProposals", "ai:invalidateProposals", (newQueueEpoch) => ({ newQueueEpoch }));
  import_electron3.ipcMain.handle("sleepTimer:set", (_ev, config) => configureSleepTimer(config));
  import_electron3.ipcMain.handle("sleepTimer:get", () => sleepTimerState);
}
import_electron3.app.on("child-process-gone", (_ev, details) => {
  if (isQuitting) return;
  if (details.type === "GPU") {
    crashRecoveryCount += 1;
    broadcastToMain("system:gpuReset", { count: crashRecoveryCount, reason: details.reason });
  }
});
import_electron3.app.whenReady().then(async () => {
  vault = new DpapiCredentialVault(import_electron3.app.getPath("userData"), import_electron3.safeStorage);
  import_electron3.protocol.handle(
    LOCAL_PROTOCOL_SCHEME,
    (request) => handleLocalProtocolRequest(request, protocolPolicy)
  );
  nativeCtrl = new WindowsNativeController({
    onShowMain: () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    },
    onPlaybackCommand: (cmd) => broadcastToMain("playback:command", { command: cmd }),
    onToggleMiniCapsule: () => {
      toggleMiniCapsuleWindow();
    },
    onToggleDesktopLyrics: () => {
      toggleDesktopLyricsWindow();
    },
    onToggleDesktopLyricsLock: () => {
      applyDesktopLyricsLock(!desktopLyricsLocked);
    },
    onQuit: () => {
      isQuitting = true;
      import_electron3.app.quit();
    },
    onSystemSuspend: () => {
      broadcastToMain("system:powerState", { suspended: true });
    },
    onSystemResume: () => {
      broadcastToMain("system:powerState", { suspended: false });
    }
  });
  registerIpcHandlers();
  await detectGpuCapabilities();
  await spawnCoreService();
  await initCoreService();
  mainWindow = createMainWindow();
  nativeCtrl.setupTray();
  nativeCtrl.attachPowerMonitor();
  const settings = await callCore("settings:get");
  nativeCtrl.registerGlobalHotkeys(settings.desktop.globalHotkeysEnabled);
  desktopLyricsLocked = settings.desktop.desktopLyricsLocked;
});
import_electron3.app.on("before-quit", async () => {
  isQuitting = true;
  if (sleepTimerHandle) clearTimeout(sleepTimerHandle);
  nativeCtrl?.dispose();
  if (coreProc) {
    try {
      await callCore("shutdown");
    } catch {
    }
    coreProc.kill();
  }
});
import_electron3.app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    import_electron3.app.quit();
  }
});
//# sourceMappingURL=main.cjs.map
