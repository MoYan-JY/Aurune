# Aurune 256-Bucket XOR Merkle 云同步自托管服务端模板

> 隐私原则：本协议**严格禁止同步**任何音乐平台 Cookie、Token、密码、手机号或公网 IP，仅同步用户的：
> - `visual_settings`（3D 舞台调景方案与视觉偏好）
> - `ai_theme`（AI 一歌一境色板主题缓存）
> - `custom_playlist`（用户自建歌单结构）
> - `lyric_offset`（单曲歌词偏移记忆）
> - `song_note`（私密时间戳歌曲笔记）

## 协议接口（HTTP + JSON）

除健康检查外，所有 `/v1/*` 接口都要携带 `Authorization: Bearer <token>` 请求头。没有配置 `SYNC_AUTH_TOKEN` 时，模板 A 拒绝启动，模板 B 返回 `503`：

| 端点 | 方法 | 说明 |
|---|---|---|
| `/v1/health` | `GET` | 健康检查，返回 `{ ok: true, protocol: 'meloharbor-merkle-256' }` |
| `/v1/buckets` | `GET` | 返回 256 桶 FNV-1a 32-bit 异或摘要数组与总校验和 `{ buckets: number[256], digest: string }` |
| `/v1/diff` | `POST` | 传入差异桶索引 `{ buckets: number[] }`，仅返回落入这些桶的记录列表 |
| `/v1/push` | `POST` | 推送差异记录 `{ deviceId, records }`，服务端做白名单命名空间校验、零凭据拦截与 LWW 合并 |

---

## 模板 A：单文件 Node 22 + 内置 `node:sqlite`（零 npm 依赖，NAS / VPS 开箱即用）

```bash
cd deploy/sync-server/node-sqlite
export SYNC_AUTH_TOKEN="$(openssl rand -hex 32)"
echo "$SYNC_AUTH_TOKEN"   # 记下来，每台设备都要填同一个
SYNC_PORT=8788 SYNC_DB_PATH="./sync.db" node server.mjs
```

服务默认只监听 `127.0.0.1`。Aurune 客户端**只接受 `https://` 地址**，所以需要在前面加一层 HTTPS 反向代理，例如用 Caddy（自动申请证书）：

```text
sync.example.com {
    reverse_proxy 127.0.0.1:8788
}
```

没有公网 IP 时，可以改用 Cloudflare Tunnel 等能提供 HTTPS 域名的隧道。

随后在 Aurune 客户端「空间调景与设置 → 系统与 AI → 256 桶云同步」填入 `https://sync.example.com` 与同一 Token（保存在本机系统加密保险库）即可启用。

> 只在可信的本机环境调试、确实不需要 Token 时，可以设置 `SYNC_ALLOW_NO_AUTH=1` 启动。此时任何能访问该端口的人都能读取和修改你的数据。

---

## 模板 B：Cloudflare Workers + D1（免费全球边缘托管）

```bash
cd deploy/sync-server/cloudflare-worker
wrangler d1 create meloharbor-sync
# 将生成的 database_id 填入 wrangler.toml
wrangler d1 execute meloharbor-sync --file=./schema.sql
wrangler secret put SYNC_AUTH_TOKEN
wrangler deploy
```
