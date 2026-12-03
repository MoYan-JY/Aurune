# MeloHarbor 256-Bucket XOR Merkle 云同步自托管服务端模板

> 隐私原则：本协议**严格禁止同步**任何音乐平台 Cookie、Token、密码、手机号或公网 IP，仅同步用户的：
> - `visual_settings`（3D 舞台调景方案与视觉偏好）
> - `ai_theme`（AI 一歌一境色板主题缓存）
> - `custom_playlist`（用户自建歌单结构）
> - `lyric_offset`（单曲歌词偏移记忆）
> - `song_note`（私密时间戳歌曲笔记）

## 协议接口（HTTP + JSON）

所有 `/v1/*` 接口在配置 `SYNC_AUTH_TOKEN` 后均需携带 `Authorization: Bearer <token>` 请求头：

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
SYNC_PORT=8788 SYNC_AUTH_TOKEN="your-strong-random-token" SYNC_DB_PATH="./sync.db" node server.mjs
```

随后在音栈 MeloHarbor 客户端「3D 空间调景 → 桌面与 AI → 256 桶云同步」填入 `http://<你的IP>:8788` 与同一 Token（保存在本机 Windows DPAPI 保险库）即可启用。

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
