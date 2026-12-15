# Aurune macOS 双架构制作、8 道 CI 门禁与本地离线签名发版指南

> **开源协议**：`GPL-3.0-only` · Copyright © 2026 青岛萬视工坊传媒工作室 · 作者：MoYan  
> **架构原则**：与 Windows / Web / Android 100% 共享 `packages/*`、`apps/core-service` 与 `apps/renderer`；四端独立发版（`manifest-mac.json` + `manifest-mac.sig`，单一正式通道 `channels.stable`），Ed25519 私钥绝对离线，严禁捆绑 FFmpeg / mpv / rubberband 二进制。

---

## 1. 目录与工程结构

- `apps/desktop/src/macos-native.ts`：macOS 原生桌面集成（单色模板菜单栏图标 `trayTemplate@2x.png`、刘海屏安全 4 档顶部歌词、Dock 右键播控、原生 Application Menu 含 `editMenu` 剪切板快捷键、SMAppService 开机自启、系统关机/休眠护航）。
- `apps/desktop/src/macos-security.ts`：四大安全域守卫（3 斜杠 `file://` URL、`aurune://` 深链白名单与限流、`openExternal` HTTPS/回环限制、默认全拒 Chromium 权限保护 AirPods AAC 音质、日志脱敏、多屏断连窗口回弹、`/Volumes` & `/AppTranslocation` 只读运行探测、`~/Library/Caches/com.aurune.player/` 缓存隔离）。
- `apps/desktop/src/protocol-core.ts`：`realpath` + Unicode NFC 归一化 + 严禁拖入系统/家目录根路径（`/`、`~`、`/Users`、`/System`、`/Library`、`/Applications`、`/Volumes`）。
- `apps/desktop/src/hifi-engine.ts`：CoreAudio 独占源码直通（`--ao=coreaudio`、`--audio-exclusive=yes`、`--coreaudio-change-physical-format=yes` 与 `0o700` 私有 Unix Socket）。
- `apps/desktop/src/video-export.ts`：Apple Silicon `h264_videotoolbox` 硬件编码探测与离屏导出（`useContentSize: true` + `enableLargerThanScreen: true`，避免 MacBook 小屏截断 9:16 或 4K 画面）。
- `apps/desktop/src/mod-bridge-supervisor.ts`：Mod Framework v2.1 Python 伴生托管（`TMPDIR` 与 Homebrew `PATH`、`xcode-select -p` 守卫根除 Xcode CLT 弹窗、Homebrew Python 3.12+ PEP 668 隔离 `--target` 自动重试）。
- `apps/desktop/src/updater*.ts`：macOS 事务级自动更新（`mac-stable` + Cloudflare Edge 4 层防 404、Ed25519 验签、保留 entitlements 重签、`tx-meta.json` + `restore.jsonl` + `--swap-ready` 3 因子健康确认、早退自动回滚、超时不强杀与离线恢复）。
- `build/entitlements.mac.plist`：极限最小 4 项 Hardened Runtime 权限（仅含 `allow-jit`、`allow-unsigned-executable-memory`、`network.client`、`network.server`；**零** `disable-library-validation` / 麦克风 / 相机 / 蓝牙）。
- `scripts/package-mac.mjs`：双架构（`darwin-arm64` + `darwin-x64`）打包、6 项 Electron 45 安全熔丝翻转验证、`@electron/osx-sign` 由内而外签名、App 级 + DMG 级双公证与 `AppPatch` 生成。

---

## 2. 社区未公证版 vs Apple Developer 正式公证版

流水线支持零改代码无缝切换两种签发形态：

| 形态 | GitHub Secrets 配置 | 签名与公证行为 |
| --- | --- | --- |
| **社区硬化 Ad-hoc 版（默认）** | 无需配置 Apple 证书 Secret | 6 项 Electron 45 Fuses → 按路径深度降序由内而外 Ad-hoc 签名并保留 4 项最小权限（绝不使用弃用的 `codesign --deep` 签名）→ 附带 `首次打开说明.txt`（仅指引「系统设置 → 隐私与安全性 → 仍要打开」及精准 `xattr -d -r com.apple.quarantine`） |
| **Apple Developer 正式公证版** | `CSC_LINK`（`.p12` Base64）+ `CSC_KEY_PASSWORD` + 公证凭据（二选一）：<br>① **推荐 API Key**：`APPLE_API_KEY`（`.p8` PEM 或 Base64）、`APPLE_API_KEY_ID`、`APPLE_API_ISSUER`<br>② **专用密码**：`APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID` | 临时 Keychain 导入证书 → `@electron/osx-sign` 由内而外 Hardened Runtime 签名 → 先对 `Aurune.app` 提交 `notarytool` 并 `stapler staple`（保障自动更新 `.zip` 同样带有公证票据）→ 打 `.dmg`/`.zip` → 对 `.dmg` 签名、公证、订票 → `if: always()` 彻底擦除临时 Keychain 与 `.p8` 文件 |

> **安全红线**：正式离线 Ed25519 更新私钥**绝对禁止**存入 GitHub Secrets 或提交进 Git 仓库。CI 仅产出 **Draft Release** 与未签名 `manifest-mac.json`，由作者在本地 Windows 机器离线签发 `manifest-mac.sig`。

---

## 3. 云端一键双架构构建（GitHub Actions `macos-14` · 8 道硬门禁）

流水线文件：`.github/workflows/mac-release.yml`（公开仓库免费额度，无需本机 Mac）：

1. **8 道自动硬门禁（任一失败即中断发版）**：
   - **G1 供应链与密钥红线**：零 `pull_request` 触发、全部 `uses:` 锁 40 位 Commit SHA（含 Python 3.12）、零离线私钥 Secret、临时 Keychain `if: always()` 销毁；
   - **G2 全量编译与单测**：`pnpm build` + `pnpm typecheck` + `pnpm test` 100% 绿灯；
   - **G3 打包与 6 项熔丝**：`package-mac.mjs` 断言全部 6 项 Electron 45 Fuses + `verifyMacBundleGates`（零 `koffi.node` / `*.map` / `*.exe` / `*.dll` / 外部 `ffmpeg`/`mpv`/`rubberband`）；
   - **G4 全二进制 `lipo` 校验**：主程序 + `Electron Framework` + 全部 4 个 `Aurune Helper*.app` 架构切片精准匹配 `arm64` / `x86_64`；
   - **G5 签名与权限门禁**：`codesign --verify --deep --strict` + 4 项最小权限断言 + 禁止 `disable-library-validation` + 有证+公证时强制 `spctl -a -vv -t exec`；
   - **G6 成品真解包门禁**：`hdiutil attach` 挂载 `.dmg`（含异常 `trap` 自动卸载防泄漏）验证顶层 `Aurune.app` 与 `首次打开说明.txt`；`ditto -x -k` 解压 `.zip` 验证顶层直出 `Aurune.app/Contents/MacOS/Aurune`（零嵌套目录）；
   - **G7 8 秒真机启动冒烟**：在 `macos-14` 启动 `arm64` `Aurune.app` 跑 8 秒（含 10s 退出超时强杀防挂起）→ 校验 `meloharbor.db` `PRAGMA quick_check === ok`、`runtime-diagnostics.json`（`platform === 'darwin'`, `koffiLoaded === false`, `appVersion` 一致）与零崩溃日志；
   - **G8 Draft Release**：输出 6 份双架构制品 + `SHA256SUMS-mac.txt` + 未签名 `manifest-mac.json` 至草稿 Release。
2. **触发方式**：
   - **推送独立标签**：
     ```powershell
     git tag mac-v3.3.5-beta.0
     git push origin mac-v3.3.5-beta.0
     ```
   - **或在 GitHub Actions 手动运行**：打开 **Actions → Aurune macOS Release Build → Run workflow**，输入 `release_tag`（如 `mac-v3.3.5-beta.0`）并选择 `arch`（`both` / `arm64` / `x64`）。

---

## 4. 本地 macOS 机器构建命令（可选）

若在本地 Apple Silicon / Intel Mac 上直接打包：

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm test
pnpm pack:mac -- --arch both --version 3.3.5-beta.0
pnpm release:manifest:mac -- --release-dir release-mac --out-dir release-mac --tag mac-v3.3.5-beta.0 --version 3.3.5-beta.0 --unsigned
```

构建期生成的 `trayTemplate*.png` 输出至 `build/mac-assets/brand/`，绝不改写 Git 跟踪的 `assets/brand/`。

---

## 5. 本地 Windows 离线签名与 `mac-stable` 双标签发布 SOP

当 `macos-14` Draft Release 生成完毕后，在本地 Windows 机器执行以下 3 步（私钥严格位于仓库外部）：

```powershell
# 1. 下载草稿 Release 中的未签名 manifest-mac.json
gh release download mac-v3.3.5-beta.0 --repo MoYan-JY/Aurune --pattern "manifest-mac.json" --dir .\release-mac-sign

# 2. 使用本地离线私钥原字节签发 manifest-mac.sig（自动拦截仓库内路径 + 内置 SPKI 公钥自验签）
pnpm release:sign:mac -- `
  --manifest ".\release-mac-sign\manifest-mac.json" `
  --private-key-file "..\MeloHarbor-Release-Keys\meloharbor-update-private.pem" `
  --tag "mac-v3.3.5-beta.0"

# 3. 上传签名并发布不可变版本标签（严禁设为 latest，以免覆盖 Windows/Android）
gh release upload mac-v3.3.5-beta.0 .\release-mac-sign\manifest-mac.sig --repo MoYan-JY/Aurune --clobber
gh release edit mac-v3.3.5-beta.0 --repo MoYan-JY/Aurune --draft=false --latest=false

# 4. 同步 manifest-mac.json + manifest-mac.sig 至独立滚动指针 mac-stable
gh release view mac-stable --repo MoYan-JY/Aurune 2>$null
if ($LASTEXITCODE -ne 0) {
  gh release create mac-stable --repo MoYan-JY/Aurune --title "Aurune macOS Stable Pointer" --notes "Independent macOS rolling update manifest pointer" --latest=false
}
gh release upload mac-stable .\release-mac-sign\manifest-mac.json .\release-mac-sign\manifest-mac.sig --repo MoYan-JY/Aurune --clobber
```

---

## 6. Cloudflare Mirror Worker 部署与验证

```powershell
cd tools\aurune-cf-mirror-worker
npx wrangler deploy
```

部署完成后验证健康端点与 macOS 路由：

```powershell
curl.exe -s https://dl.moyan-aurune.workers.dev/health
curl.exe -I https://dl.moyan-aurune.workers.dev/latest/manifest-mac.json
curl.exe -I https://dl.moyan-aurune.workers.dev/latest/manifest-mac.sig
```

---

## 7. 开源合规与透明卸载目录

- **随附 4 份合规文本**（`Aurune.app/Contents/Resources/`）：`LICENSE`（GPL-3.0-only）、`THIRD-PARTY-LICENSES.txt`、`NOTICE`、`DISCLAIMER.md`。
- **外部工具零捆绑**：FFmpeg、mpv、rubberband 均不打包分发；用户按需通过 `brew install ffmpeg mpv` 安装后自动探测调用。
- **用户本地目录（透明无残留）**：
  - 核心数据（曲库/歌单/钥匙串加密凭据）：`~/Library/Application Support/Aurune/`
  - 可重建缓存（转码 WAV / 封面缩略图，自动排除出 Time Machine）：`~/Library/Caches/com.aurune.player/`
