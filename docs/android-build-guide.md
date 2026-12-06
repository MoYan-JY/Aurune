# Aurune Android 安卓端构建、双渠道打包与离线签名指南

> **开源协议**：`GPL-3.0-only` · Copyright © 2026 青岛萬视工坊传媒工作室 · 作者：MoYan
> **架构原则**：与桌面端（Electron）、网页端（PWA）100% 共享 `apps/renderer`，严禁分叉复制前端源码，严禁捆绑 FFmpeg / mpv 二进制。

---

## 1. 目录与工程结构

- `packages/android-bridge/`：TypeScript 原生桥接包（`@meloharbor/android-bridge`），继承 `@meloharbor/web-bridge`，挂载 6 大 Kotlin 原生插件，内置 `MobileQualityGovernor`（切后台 100% 暂停 WebGL2/Canvas2D 渲染 + 温控/低电降档）与 `android-manifest-verifier.ts`（纯 WebCrypto Ed25519 验签）。
- `apps/android/`：Capacitor 7 壳工程（`com.meloharbor.aurune`，`minSdk 26`，`targetSdk 35`，主 ABI `arm64-v8a`）。
  - `apps/android/android/app/src/main/java/com/meloharbor/aurune/`：6 大原生 Kotlin 插件：
    1. `playback/AuruneMediaPlugin.kt` + `MediaPlaybackService.kt`（前台媒体服务、AndroidX MediaSession 锁屏/蓝牙线控、AudioFocus 与拔耳机防外放）
    2. `library/AuruneLibraryPlugin.kt` + `LocalMediaStreamServer.kt`（Android 10–15 音频权限 + MediaStore 全盘扫描 + `127.0.0.1` Capability Token HTTP Range 206 流桥）
    3. `network/AuruneNetVaultPlugin.kt` + `IsolatedAuthActivity.kt`（OkHttp 免 CORS 传输层 + 隔离 WebView 登录 + Keystore AES-256-GCM 凭据库 + 三重清零登出）
    4. `overlay/AuruneOverlayPlugin.kt` + `FloatingLyricsService.kt` + `AuruneAppWidgetProvider.kt`（Edge-to-Edge 安全区注入 + `FLAG_NOT_TOUCHABLE` 触摸穿透悬浮歌词 + 4×1 桌面小组件）
    5. `updater/AuruneUpdaterPlugin.kt` + `Ed25519ManifestVerifier.kt`（独立 `manifest-android.json` + `.sig`、仅 `channels.stable` 单正式通道、Ed25519 验签、流式 SHA-256 失败即删 `.part`）
    6. `system/AuruneSystemPlugin.kt`（触感振动、屏幕常亮 WakeLock、温控/电量传感、相册保存与系统分享）
- `apps/renderer/vite.android.config.ts`：移动端前端优化打包配置，输出至 `apps/android/www`（自动剔除 `*.map`）。

---

## 2. 双渠道 Product Flavors（编译期隔离）

遵循《AGENTS.md》第 3.2 节规范，Gradle 配置了两个互斥分发渠道：

| Flavor | Gradle 命令 | 适用分发渠道 | `REQUEST_INSTALL_PACKAGES` & `FileProvider` | 更新行为 |
| --- | --- | --- | --- | --- |
| **`direct`** | `gradle assembleDirectRelease` | 官网 / GitHub Releases 直装 | **仅在 `src/direct/AndroidManifest.xml` 声明** | 验签 `manifest-android.json` → 下载 APK 并流式校验 SHA-256 → `FileProvider` 调起安装 |
| **`store`** | `gradle assembleStoreRelease` | Google Play / 国内应用商店 | **在 `src/store/AndroidManifest.xml` 使用 `tools:node="remove"` 编译期彻底剔除** | 验签 `manifest-android.json` → 仅提示新版并跳转商店详情页，禁止应用内下载 APK |

---

## 3. 云端一键编译 APK（推荐，无需本机安装 Android SDK）

仓库已内置 GitHub Actions 流水线 `.github/workflows/android-release.yml`：

1. **手动触发构建**：在 GitHub 仓库 → **Actions** → **Android Release (arm64-v8a)** → 点击 **Run workflow**，选择 `flavor`（`direct` / `store` / `both`）即可自动产出 `.apk` Artifact。
2. **推送独立安卓标签自动发版**（与桌面端发版互不阻塞）：
   ```bash
   git tag android-v2.4.1
   git push origin android-v2.4.1
   ```
3. **可选 CI 正式签名 Secrets**（绝不将 `.jks` 或 `.pem` 存入仓库）：
   - `AURUNE_ANDROID_KEYSTORE_BASE64`：Release Keystore 的 Base64 编码
   - `AURUNE_ANDROID_KEYSTORE_PASSWORD` / `AURUNE_ANDROID_KEY_ALIAS` / `AURUNE_ANDROID_KEY_PASSWORD`
   - `AURUNE_UPDATE_PRIVATE_KEY`：离线 Ed25519 私钥（用于自动签发 `manifest-android.json` + `manifest-android.sig`）

---

## 4. 本地开发与 Android Studio 调试

1. 构建共享前端静态包至 `apps/android/www`：
   ```powershell
   pnpm.cmd build:android:web
   ```
2. 在 `apps/android/` 下安装 Capacitor 依赖并同步至原生工程：
   ```powershell
   cd apps/android
   npm install
   npx cap sync android
   ```
3. 使用 Android Studio 打开 `apps/android/android/`，选择 Build Variant（`directDebug` / `directRelease` / `storeRelease`）运行或编译 APK。

---

## 5. 独立离线签发 `manifest-android.json` + `.sig`

正式 Ed25519 私钥必须严格存放在仓库外部目录 `D:\AI-My Player\MeloHarbor-Release-Keys\meloharbor-update-private.pem`（脚本会自动拦截任何位于 Git 仓库内的私钥路径）：

```powershell
pnpm.cmd release:manifest:android -- `
  --apk "D:\AI-My Player\Aurune-Android-Release\Aurune-Android-2.4.1-beta.0-direct-arm64-v8a.apk" `
  --version "2.4.1-beta.0" `
  --version-code 20401 `
  --display-version "Beta v2.4.1" `
  --base-urls "https://github.com/MoYan-JY/MeloHarbor/releases/download/android-v2.4.1" `
  --release-notes-url "https://github.com/MoYan-JY/MeloHarbor/releases/tag/android-v2.4.1" `
  --highlights "新增 Android 原生端|支持 MediaStore 无损扫描与悬浮穿透歌词|Ed25519 独立更新验签" `
  --out-dir "D:\AI-My Player\Aurune-Android-Release"
```

---

## 6. 开源合规清单

`apps/android/android/app/src/main/assets/notices/` 已自动内置四份完整合规文件：
- `LICENSE`（GNU GPL v3.0）
- `THIRD-PARTY-LICENSES.txt`
- `NOTICE`
- `DISCLAIMER.md`
