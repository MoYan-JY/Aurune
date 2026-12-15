// SPDX-License-Identifier: GPL-3.0-only

package com.meloharbor.aurune.updater

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.PowerManager
import android.os.StatFs
import android.provider.Settings
import androidx.core.content.FileProvider
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.meloharbor.aurune.BuildConfig
import com.meloharbor.aurune.network.SafeNetworkGuard
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.ZipFile

/**
 * AuruneUpdaterPlugin:
 * - Strictly follows AGENTS.md:
 *   - Independent `manifest-android.json` + `manifest-android.sig`
 *   - Official release repo (`https://github.com/MoYan-JY/Aurune`) + Cloudflare/verified mirrors
 *   - Single `channels.stable` formal channel only
 *   - Mandatory Ed25519 SPKI verification before parsing or presenting any update;
 *     every download/stage/apply/install step is bound to the native-verified release object!
 *   - HTTPS-only in release builds (loopback 127.0.0.1 permitted strictly when BuildConfig.DEBUG)
 *   - Streaming SHA-256 verification deleting `.part` immediately on mismatch
 *   - `direct` flavor supports incremental `webPatch` + full APK fallback with atomic rollback
 *   - `store` flavor strictly redirects to app store page (zero APK/patch downloads).
 */
@CapacitorPlugin(name = "AuruneUpdater")
class AuruneUpdaterPlugin : Plugin() {

    companion object {
        const val PREFS_NAME = "aurune_web_updater"
        const val KEY_ACTIVE_PATH = "active_bundle_path"
        const val KEY_BACKUP_PATH = "backup_bundle_path"
        const val KEY_ACTIVE_VERSION = "active_version"
        const val KEY_ACTIVE_VERSION_CODE = "active_version_code"
        const val KEY_ACTIVE_DISPLAY_VERSION = "active_display_version"
        const val KEY_BACKUP_VERSION = "backup_version"
        const val KEY_BACKUP_VERSION_CODE = "backup_version_code"
        const val KEY_BACKUP_DISPLAY_VERSION = "backup_display_version"
        const val KEY_BASE_NATIVE_CODE = "base_native_version_code"
        const val KEY_PENDING_VERIFY = "pending_boot_verify"
        const val KEY_BOOT_FAIL_COUNT = "boot_fail_count"

        private const val MAX_MANIFEST_BYTES = 2 * 1024 * 1024
        private const val MAX_SIG_BYTES = 4096
        private const val MAX_DOWNLOAD_BYTES = 300L * 1024L * 1024L
        private const val MIN_FREE_DISK_BYTES = 200L * 1024L * 1024L
        private const val MAX_ZIP_ENTRIES = 2000
        private const val MAX_ZIP_UNCOMPRESSED_BYTES = 150L * 1024L * 1024L

        const val SELF_HOST_ORIGIN = "https://aurune.pages.dev/dl"
        const val SELF_HOST_HOST = "aurune.pages.dev"

        val DEFAULT_MANIFEST_URLS = listOf(
            // Layer 1: Aurune Self-Hosted China-Direct Primary Mirror (ALWAYS #1 — zero nonexistent android-stable direct probe!)
            "$SELF_HOST_ORIGIN/latest/manifest-android.json",
            // Layer 2: Verified China Domestic GitHub Release Mirror (Ed25519 + SHA-256 zero-trust guarded)
            "https://gh-proxy.org/https://github.com/MoYan-JY/Aurune/releases/latest/download/manifest-android.json",
            // Layer 3: Aurune Cloudflare Edge Worker Mirror (overseas / proxy accelerated)
            "https://dl.moyan-aurune.workers.dev/latest/manifest-android.json",
            // Layer 4: Official GitHub Releases Direct Fallback
            "https://github.com/MoYan-JY/Aurune/releases/latest/download/manifest-android.json"
        )

        /**
         * Resolves the verified active incremental web bundle path on startup (called by MainActivity.onCreate).
         * - Automatically clears stale bundles when a newer native APK (`BuildConfig.VERSION_CODE != baseNativeCode`) is installed.
         * - Automatically rolls back to backup (restoring version metadata!) or built-in APK assets if a previous hot-patched
         *   bundle failed to confirm healthy boot. Uses synchronous `.commit()` so fast crashes never bypass the counter.
         */
        fun resolveActiveBundleForStartup(context: Context): String? {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val activePath = prefs.getString(KEY_ACTIVE_PATH, null)?.takeIf { it.isNotBlank() } ?: return null
            val baseNativeCode = prefs.getInt(KEY_BASE_NATIVE_CODE, -1)

            // Native APK was upgraded -> drop older web patch so fresh APK assets take over cleanly
            if (baseNativeCode != BuildConfig.VERSION_CODE) {
                prefs.edit().clear().commit()
                runCatching { File(context.filesDir, "web-bundles").deleteRecursively() }
                return null
            }

            val bundlesRoot = File(context.filesDir, "web-bundles").canonicalFile
            val activeDir = File(activePath).canonicalFile
            val indexOk = activeDir.path.startsWith(bundlesRoot.path + File.separator) &&
                File(activeDir, "index.html").isFile

            if (!indexOk) {
                prefs.edit().clear().commit()
                return null
            }

            // Crash-loop rollback protection: if previous boot never called confirmWebPatchHealthy()
            val pendingVerify = prefs.getBoolean(KEY_PENDING_VERIFY, false)
            if (pendingVerify) {
                val failCount = prefs.getInt(KEY_BOOT_FAIL_COUNT, 0) + 1
                if (failCount >= 2) {
                    // Roll back to previous verified backup bundle (including version metadata!) or built-in APK assets
                    val backupPath = prefs.getString(KEY_BACKUP_PATH, null)
                    val backupDir = backupPath?.let { File(it).canonicalFile }
                    val backupValid = backupDir != null &&
                        backupDir.path.startsWith(bundlesRoot.path + File.separator) &&
                        File(backupDir, "index.html").isFile
                    val backupVer = prefs.getString(KEY_BACKUP_VERSION, null)
                    val backupCode = prefs.getInt(KEY_BACKUP_VERSION_CODE, 0)
                    val backupDisplay = prefs.getString(KEY_BACKUP_DISPLAY_VERSION, null)
                    if (backupValid && backupDir != null && backupCode > BuildConfig.VERSION_CODE && !backupVer.isNullOrBlank()) {
                        prefs.edit()
                            .putString(KEY_ACTIVE_PATH, backupDir.absolutePath)
                            .putString(KEY_ACTIVE_VERSION, backupVer)
                            .putInt(KEY_ACTIVE_VERSION_CODE, backupCode)
                            .putString(KEY_ACTIVE_DISPLAY_VERSION, backupDisplay ?: backupVer)
                            .remove(KEY_BACKUP_PATH)
                            .remove(KEY_BACKUP_VERSION)
                            .remove(KEY_BACKUP_VERSION_CODE)
                            .remove(KEY_BACKUP_DISPLAY_VERSION)
                            .putBoolean(KEY_PENDING_VERIFY, false)
                            .putInt(KEY_BOOT_FAIL_COUNT, 0)
                            .commit()
                        return backupDir.absolutePath
                    } else {
                        prefs.edit().clear().commit()
                        return null
                    }
                } else {
                    prefs.edit().putInt(KEY_BOOT_FAIL_COUNT, failCount).commit()
                }
            }
            return activeDir.absolutePath
        }
    }

    private val allowLoopbackHttp: Boolean
        get() = BuildConfig.DEBUG

    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val probeExecutor = Executors.newFixedThreadPool(4)

    // Lazy clients so Context is ready for VPN-aware SafeNetworkGuard.createUpdaterDns(context).
    // Manual redirects (`followRedirects(false)`) routed through `SafeNetworkGuard.executeWithSafeRedirects`
    // guarantee per-hop HTTPS downgrade prevention and credential stripping!
    private val probeHttpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .apply {
                if (!BuildConfig.DEBUG) {
                    dns(SafeNetworkGuard.createUpdaterDns(context?.applicationContext))
                }
            }
            .connectTimeout(4500, TimeUnit.MILLISECONDS)
            .readTimeout(6000, TimeUnit.MILLISECONDS)
            .callTimeout(7000, TimeUnit.MILLISECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()
    }

    private val downloadHttpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .apply {
                if (!BuildConfig.DEBUG) {
                    dns(SafeNetworkGuard.createUpdaterDns(context?.applicationContext))
                }
            }
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(25, TimeUnit.SECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()
    }

    @Volatile
    private var activeHttpCall: Call? = null
    private val cancelRequested = AtomicBoolean(false)

    // Smart routing affinity state learned during checkUpdate
    @Volatile
    private var lastWinningFeedHost: String? = null
    @Volatile
    private var lastPrimaryFeedFailed: Boolean = false

    // Native trust anchors: download/stage/apply/install MUST match the Ed25519-verified manifest!
    @Volatile
    private var lastVerifiedRelease: Ed25519ManifestVerifier.VerifiedStableRelease? = null
    @Volatile
    private var lastStagedPatchPath: String? = null
    @Volatile
    private var lastStagedVersionCode: Int = 0
    @Volatile
    private var lastVerifiedApkPath: String? = null
    @Volatile
    private var lastVerifiedApkSha256: String? = null

    private fun getEffectiveVersionInfo(): Triple<String, Int, String?> {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val baseNative = prefs.getInt(KEY_BASE_NATIVE_CODE, -1)
        val activePath = prefs.getString(KEY_ACTIVE_PATH, null)
        val patchCode = prefs.getInt(KEY_ACTIVE_VERSION_CODE, 0)
        val patchVer = prefs.getString(KEY_ACTIVE_VERSION, null)
        val patchDisplay = prefs.getString(KEY_ACTIVE_DISPLAY_VERSION, null)
        if (baseNative == BuildConfig.VERSION_CODE &&
            !activePath.isNullOrBlank() &&
            File(activePath, "index.html").isFile &&
            patchCode > BuildConfig.VERSION_CODE &&
            !patchVer.isNullOrBlank()
        ) {
            return Triple(patchVer, patchCode, patchDisplay ?: patchVer)
        }
        return Triple(BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE, null)
    }

    @PluginMethod
    fun getFlavorInfo(call: PluginCall) {
        val (effVer, effCode, patchDisplay) = getEffectiveVersionInfo()
        call.resolve(
            JSObject()
                .put("flavor", BuildConfig.AURUNE_FLAVOR)
                .put("versionName", effVer)
                .put("versionCode", effCode)
                .put("nativeVersionName", BuildConfig.VERSION_NAME)
                .put("nativeVersionCode", BuildConfig.VERSION_CODE)
                .put("activeWebPatchDisplayVersion", patchDisplay ?: "")
                .put("abi", "arm64-v8a")
        )
    }

    @PluginMethod
    fun confirmWebPatchHealthy(call: PluginCall) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val backupPath = prefs.getString(KEY_BACKUP_PATH, null)
        val activePath = prefs.getString(KEY_ACTIVE_PATH, null)
        // Guard against built-in `public` assets firing confirmWebPatchHealthy before setServerBasePath completes
        val currentServerPath = bridge?.serverBasePath
        if (!activePath.isNullOrBlank() && currentServerPath != activePath) {
            call.resolve(JSObject().put("ok", false).put("deferred", true))
            return
        }
        prefs.edit()
            .putBoolean(KEY_PENDING_VERIFY, false)
            .putInt(KEY_BOOT_FAIL_COUNT, 0)
            .remove(KEY_BACKUP_PATH)
            .remove(KEY_BACKUP_VERSION)
            .remove(KEY_BACKUP_VERSION_CODE)
            .remove(KEY_BACKUP_DISPLAY_VERSION)
            .commit()
        if (!backupPath.isNullOrBlank() && backupPath != activePath) {
            runCatching {
                val bundlesRoot = File(context.filesDir, "web-bundles").canonicalFile
                val backupDir = File(backupPath).canonicalFile
                if (backupDir.path.startsWith(bundlesRoot.path + File.separator)) {
                    backupDir.deleteRecursively()
                }
            }
        }
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun cancelDownload(call: PluginCall) {
        cancelRequested.set(true)
        runCatching { activeHttpCall?.cancel() }
        call.resolve(JSObject().put("ok", true))
    }

    private data class ProbedManifestResult(
        val release: Ed25519ManifestVerifier.VerifiedStableRelease,
        val host: String,
        val url: String
    )

    private fun probeSingleManifestUrl(
        manifestUrl: String,
        activeCalls: CopyOnWriteArrayList<Call>? = null
    ): Triple<ProbedManifestResult?, String?, Boolean> {
        val host = runCatching { URI(manifestUrl).host ?: manifestUrl }.getOrDefault(manifestUrl)
        val sigUrl = if (manifestUrl.endsWith(".json")) {
            manifestUrl.removeSuffix(".json") + ".sig"
        } else {
            "$manifestUrl.sig"
        }
        return try {
            val manifestBytes = fetchBytes(manifestUrl, activeCalls, MAX_MANIFEST_BYTES)
            val sigText = String(fetchBytes(sigUrl, activeCalls, MAX_SIG_BYTES), Charsets.UTF_8).trim()
            if (!Ed25519ManifestVerifier.verifyEd25519Signature(manifestBytes, sigText)) {
                return Triple(null, "$host: Ed25519 签名校验失败", true)
            }
            val parsed = Ed25519ManifestVerifier.parseStableReleaseForwardCompat(
                String(manifestBytes, Charsets.UTF_8),
                abi = "arm64-v8a",
                allowLoopbackHttp = allowLoopbackHttp
            )
            val rel = parsed.getOrElse { err ->
                return Triple(null, "$host: ${err.message ?: "清单解析失败"}", false)
            }
            Triple(ProbedManifestResult(rel, host, manifestUrl), null, false)
        } catch (e: Throwable) {
            val msg = e.message?.take(80) ?: e.javaClass.simpleName
            Triple(null, "$host: $msg", false)
        }
    }

    private fun orderDownloadUrls(urls: List<String>): List<String> {
        if (urls.size <= 1) return urls
        fun hostOf(u: String): String = runCatching { URI(u).host?.lowercase() ?: "" }.getOrDefault("")
        val winning = lastWinningFeedHost?.lowercase().orEmpty()
        if (lastPrimaryFeedFailed && winning.isNotEmpty() && winning != SELF_HOST_HOST) {
            val affinity = urls.filter { hostOf(it) == winning }
            if (affinity.isNotEmpty()) {
                return affinity + urls.filter { hostOf(it) != winning }
            }
        }
        val selfUrls = urls.filter { hostOf(it) == SELF_HOST_HOST }
        return if (selfUrls.isNotEmpty()) {
            selfUrls + urls.filter { hostOf(it) != SELF_HOST_HOST }
        } else {
            urls
        }
    }

    private fun hasSufficientFreeSpace(dir: File?, minBytes: Long = MIN_FREE_DISK_BYTES): Boolean {
        val target = dir ?: return true
        return runCatching {
            if (!target.exists()) target.mkdirs()
            val stat = StatFs(target.absolutePath)
            stat.availableBytes >= minBytes
        }.getOrDefault(true)
    }

    private fun pruneOrphanStagingDirs() {
        runCatching {
            val bundlesRoot = File(context.filesDir, "web-bundles")
            if (!bundlesRoot.isDirectory) return
            val cutoffMs = System.currentTimeMillis() - 5L * 60L * 1000L
            bundlesRoot.listFiles()?.forEach { child ->
                if (child.isDirectory && child.name.contains("_staging_") && child.lastModified() < cutoffMs) {
                    child.deleteRecursively()
                }
            }
        }
    }

    @PluginMethod
    fun checkUpdate(call: PluginCall) {
        val customUrl = call.getString("manifestUrl")?.takeIf { it.isNotBlank() }
        val customUrlsArr = call.getArray("manifestUrls")
        val customSet = mutableSetOf<String>()
        val candidateUrls = mutableListOf<String>()
        if (customUrl != null) {
            candidateUrls.add(customUrl)
            customSet.add(customUrl)
        }
        if (customUrlsArr != null) {
            for (i in 0 until customUrlsArr.length()) {
                val u = customUrlsArr.optString(i, "").trim()
                if (u.isNotEmpty() && !candidateUrls.contains(u)) {
                    candidateUrls.add(u)
                    customSet.add(u)
                }
            }
        }
        // Always append built-in ordered mirrors (Self-Host #1 -> gh-proxy -> worker -> GitHub)
        for (defaultUrl in DEFAULT_MANIFEST_URLS) {
            if (!candidateUrls.contains(defaultUrl)) {
                candidateUrls.add(defaultUrl)
            }
        }

        val (effVer, effCode, _) = getEffectiveVersionInfo()

        val allowedCandidates = candidateUrls.filter { Ed25519ManifestVerifier.isAllowedUrl(it, allowLoopbackHttp) }
        if (allowedCandidates.isEmpty()) {
            call.resolve(
                JSObject()
                    .put("status", "error")
                    .put("currentVersion", effVer)
                    .put("currentVersionCode", effCode)
                    .put("flavor", BuildConfig.AURUNE_FLAVOR)
                    .put("error", "更新清单地址必须为 HTTPS")
            )
            return
        }

        ioExecutor.execute {
            try {
                val verifiedList = CopyOnWriteArrayList<ProbedManifestResult>()
                val diagnostics = CopyOnWriteArrayList<String>()
                val sawSigReject = AtomicBoolean(false)

                val primaryUrl = allowedCandidates.first()
                val backupUrls = allowedCandidates.drop(1)
                val primaryHost = runCatching { URI(primaryUrl).host?.lowercase() ?: "" }.getOrDefault("")
                val isAuthoritativePrimary = primaryHost == SELF_HOST_HOST || primaryUrl in customSet

                // Step 1: Fast-probe authoritative primary (custom feed or self-hosted China-direct #1)
                val (primaryHit, primaryErr, primarySigBad) = probeSingleManifestUrl(primaryUrl)
                if (primaryHit != null) {
                    verifiedList.add(primaryHit)
                    lastPrimaryFeedFailed = false
                } else {
                    lastPrimaryFeedFailed = true
                    if (primarySigBad) sawSigReject.set(true)
                    if (!primaryErr.isNullOrBlank()) diagnostics.add(primaryErr)
                }

                // Step 2: If primary failed (or non-authoritative), race all backup feeds in parallel
                // with a bounded 700ms grace window after the first verified hit to choose HIGHEST versionCode!
                if (backupUrls.isNotEmpty() && (primaryHit == null || !isAuthoritativePrimary)) {
                    val allDone = CountDownLatch(backupUrls.size)
                    val firstHit = CountDownLatch(1)
                    val activeProbeCalls = CopyOnWriteArrayList<Call>()
                    if (verifiedList.isNotEmpty()) firstHit.countDown()

                    for (backupUrl in backupUrls) {
                        probeExecutor.execute {
                            try {
                                val (hit, err, sigBad) = probeSingleManifestUrl(backupUrl, activeProbeCalls)
                                if (hit != null) {
                                    verifiedList.add(hit)
                                    firstHit.countDown()
                                } else {
                                    if (sigBad) sawSigReject.set(true)
                                    if (!err.isNullOrBlank()) diagnostics.add(err)
                                }
                            } finally {
                                allDone.countDown()
                            }
                        }
                    }

                    // Wait up to 7.5s for first verified candidate (or all tasks completing), then 700ms grace for fresher peers
                    val waitDeadline = System.currentTimeMillis() + 7500L
                    while (System.currentTimeMillis() < waitDeadline) {
                        if (allDone.count == 0L || firstHit.count == 0L) break
                        Thread.sleep(40L)
                    }
                    if (firstHit.count == 0L && allDone.count > 0L) {
                        allDone.await(700L, TimeUnit.MILLISECONDS)
                    }
                    // Immediately cancel any losing slow probes (e.g. GFW-blocked workers.dev) to save mobile battery & sockets!
                    activeProbeCalls.forEach { runCatching { it.cancel() } }
                }

                val winner = verifiedList.maxWithOrNull(
                    compareBy<ProbedManifestResult> { it.release.versionCode }
                        .thenBy { if (it.host.equals(SELF_HOST_HOST, ignoreCase = true)) 1 else 0 }
                )
                if (winner == null) {
                    lastVerifiedRelease = null
                    lastWinningFeedHost = null
                    val summary = if (diagnostics.isNotEmpty()) {
                        diagnostics.joinToString(" | ")
                    } else {
                        "所有更新镜像均不可达"
                    }
                    val prefix = if (sawSigReject.get()) "Ed25519 签名校验失败：" else "检查更新失败："
                    call.resolve(
                        JSObject()
                            .put("status", "error")
                            .put("currentVersion", effVer)
                            .put("currentVersionCode", effCode)
                            .put("flavor", BuildConfig.AURUNE_FLAVOR)
                            .put("error", "$prefix$summary")
                    )
                    return@execute
                }

                lastWinningFeedHost = winner.host
                val rel = winner.release

                if (rel.versionCode <= effCode) {
                    lastVerifiedRelease = null
                    call.resolve(
                        JSObject()
                            .put("status", "up_to_date")
                            .put("currentVersion", effVer)
                            .put("currentVersionCode", effCode)
                            .put("flavor", BuildConfig.AURUNE_FLAVOR)
                    )
                    return@execute
                }

                // Store native Ed25519-verified trust anchor for subsequent download/stage/apply/install calls
                lastVerifiedRelease = rel
                lastStagedPatchPath = null
                lastStagedVersionCode = 0
                lastVerifiedApkPath = null
                lastVerifiedApkSha256 = null

                val hlArr = JSArray()
                rel.highlights.forEach { hlArr.put(it) }

                val apkUrlsArr = JSArray()
                orderDownloadUrls(rel.apkUrls).forEach { apkUrlsArr.put(it) }

                val canDeltaPatch = BuildConfig.AURUNE_ALLOW_APK_INSTALL &&
                    rel.webPatch != null &&
                    BuildConfig.VERSION_CODE >= rel.webPatch.nativeMinVersionCode

                val res = JSObject()
                    .put("status", "available")
                    .put("currentVersion", effVer)
                    .put("currentVersionCode", effCode)
                    .put("availableVersion", rel.version)
                    .put("availableVersionCode", rel.versionCode)
                    .put("displayVersion", rel.displayVersion)
                    .put("forceUpdate", rel.forceUpdate)
                    .put("highlights", hlArr)
                    .put("flavor", BuildConfig.AURUNE_FLAVOR)
                    .put("releaseNotesUrl", rel.releaseNotesUrl)
                    .put("storeUrl", rel.storeUrl)
                    .put("updateMode", if (canDeltaPatch) "delta_patch" else "full")

                if (BuildConfig.AURUNE_ALLOW_APK_INSTALL) {
                    res.put("apkFileName", rel.apkFileName)
                        .put("apkUrl", orderDownloadUrls(rel.apkUrls).first())
                        .put("apkUrls", apkUrlsArr)
                        .put("apkSha256", rel.apkSha256)
                        .put("apkSize", rel.apkSize)
                }

                if (canDeltaPatch && rel.webPatch != null) {
                    val patchUrlsArr = JSArray()
                    orderDownloadUrls(rel.webPatch.urls).forEach { patchUrlsArr.put(it) }
                    res.put("patchFileName", rel.webPatch.fileName)
                        .put("patchSize", rel.webPatch.size)
                        .put("patchSha256", rel.webPatch.sha256)
                        .put("patchUrls", patchUrlsArr)
                        .put("patchFileCount", rel.webPatch.fileCount)
                        .put("nativeMinVersionCode", rel.webPatch.nativeMinVersionCode)
                }

                call.resolve(res)
            } catch (e: Throwable) {
                call.resolve(
                    JSObject()
                        .put("status", "error")
                        .put("currentVersion", effVer)
                        .put("currentVersionCode", effCode)
                        .put("flavor", BuildConfig.AURUNE_FLAVOR)
                        .put("error", "检查更新失败: ${e.message}")
                )
            }
        }
    }

    @PluginMethod
    fun downloadAndStageWebPatch(call: PluginCall) {
        if (!BuildConfig.AURUNE_ALLOW_APK_INSTALL) {
            call.resolve(
                JSObject()
                    .put("ok", false)
                    .put("error", "应用商店渠道禁止应用内增量更新，请前往应用商店升级")
            )
            return
        }

        val verifiedRel = lastVerifiedRelease
        val verifiedPatch = verifiedRel?.webPatch
        if (verifiedRel == null || verifiedPatch == null) {
            call.resolve(JSObject().put("ok", false).put("error", "未检测到已通过 Ed25519 验签的增量更新清单，请先检查更新"))
            return
        }
        if (BuildConfig.VERSION_CODE < verifiedPatch.nativeMinVersionCode) {
            call.resolve(JSObject().put("ok", false).put("error", "当前原生底包版本低于增量补丁要求，请使用全量 APK 更新"))
            return
        }

        val requestedUrls = extractUrlList(call)
        val expectedSha256 = call.getString("sha256")?.trim()?.lowercase().orEmpty()
        val fileName = call.getString("fileName")?.trim().orEmpty()
        val targetVersionCode = call.getInt("versionCode", 0) ?: 0

        // Bind strictly to native Ed25519-verified manifest fields (rejects forged JS parameters!)
        val urls = if (requestedUrls.isNotEmpty() && requestedUrls.all { it in verifiedPatch.urls }) {
            requestedUrls
        } else {
            verifiedPatch.urls
        }
        if (expectedSha256 != verifiedPatch.sha256 ||
            fileName != verifiedPatch.fileName ||
            targetVersionCode != verifiedRel.versionCode
        ) {
            call.resolve(JSObject().put("ok", false).put("error", "增量补丁参数与 Ed25519 已验签清单不一致，已拦截"))
            return
        }
        if (urls.isEmpty() || urls.any { !Ed25519ManifestVerifier.isAllowedUrl(it, allowLoopbackHttp) }) {
            call.resolve(JSObject().put("ok", false).put("error", "增量包下载地址必须为 HTTPS"))
            return
        }
        if (!Ed25519ManifestVerifier.isValidSha256(expectedSha256)) {
            call.resolve(JSObject().put("ok", false).put("error", "增量包缺少合法的 64 位 SHA-256 校验值"))
            return
        }
        if (!Ed25519ManifestVerifier.isSafeZipFileName(fileName)) {
            call.resolve(JSObject().put("ok", false).put("error", "非法增量补丁文件名"))
            return
        }
        val (_, effectiveVersionCode, _) = getEffectiveVersionInfo()
        if (targetVersionCode <= effectiveVersionCode) {
            call.resolve(JSObject().put("ok", false).put("error", "增量包版本号不高于当前已激活版本"))
            return
        }

        cancelRequested.set(false)
        ioExecutor.execute {
            pruneOrphanStagingDirs()
            val updatesDir = File(context.cacheDir, "updates").apply { mkdirs() }
            if (!hasSufficientFreeSpace(updatesDir) || !hasSufficientFreeSpace(context.filesDir)) {
                call.resolve(JSObject().put("ok", false).put("error", "手机存储剩余空间不足（至少需要 200 MB），请清理空间后重试"))
                return@execute
            }
            val zipFile = File(updatesDir, fileName)
            val dlResult = streamDownloadWithSha256(orderDownloadUrls(urls), expectedSha256, zipFile, verifiedPatch.size)
            if (!dlResult.first) {
                call.resolve(JSObject().put("ok", false).put("error", dlResult.second))
                return@execute
            }

            // File-level incremental staging: unique timestamped final dir guarantees atomic pointer switch!
            val bundlesRoot = File(context.filesDir, "web-bundles").apply { mkdirs() }
            val ts = System.currentTimeMillis()
            val stageDir = File(bundlesRoot, "v${targetVersionCode}_staging_$ts")
            val finalDir = File(bundlesRoot, "v${targetVersionCode}_$ts")
            try {
                if (stageDir.exists()) stageDir.deleteRecursively()
                stageDir.mkdirs()

                val existingActivePath = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .getString(KEY_ACTIVE_PATH, null)
                val existingActiveDir = existingActivePath?.let { File(it) }?.takeIf { it.isDirectory }
                val existingFileHashes = collectLocalWebBundleHashes(existingActiveDir)

                var changedFiles = 0
                var unchangedFiles = 0
                var entryCount = 0
                var totalExtractedBytes = 0L
                val keptPaths = mutableSetOf<String>()
                val expectedEntryHashes = mutableMapOf<String, String>()
                val inheritStaticDirs = mutableListOf<String>()

                ZipFile(zipFile).use { zf ->
                    // Read optional patch-manifest.json (bounded <= 2MB) for per-file SHA-256 integrity checks
                    val manifestEntry = zf.getEntry("patch-manifest.json")
                    if (manifestEntry != null) {
                        val txtBytes = zf.getInputStream(manifestEntry).use {
                            SafeNetworkGuard.readBoundedBytes(it, MAX_MANIFEST_BYTES)
                        } ?: throw SecurityException("patch-manifest.json 超过体积上限")
                        val root = JSONObject(String(txtBytes, Charsets.UTF_8))
                        val inheritArr = root.optJSONArray("inheritStaticDirs")
                        if (inheritArr != null) {
                            for (i in 0 until inheritArr.length()) {
                                val d = inheritArr.optString(i, "").trim().replace('\\', '/').trim('/')
                                if (d.isNotEmpty() && !d.contains("..")) inheritStaticDirs.add(d)
                            }
                        }
                        val filesObj = root.optJSONObject("files")
                        if (filesObj != null) {
                            val keys = filesObj.keys()
                            while (keys.hasNext()) {
                                val k = keys.next().replace('\\', '/').trimStart('/')
                                val item = filesObj.optJSONObject(k)
                                val sha = item?.optString("sha256", "")?.trim()?.lowercase().orEmpty()
                                if (k.isNotEmpty() && Ed25519ManifestVerifier.isValidSha256(sha)) {
                                    expectedEntryHashes[k] = sha
                                }
                            }
                        }
                    }

                    val stageCanonical = stageDir.canonicalPath + File.separator
                    val entries = zf.entries()
                    while (entries.hasMoreElements()) {
                        val entry = entries.nextElement()
                        if (++entryCount > MAX_ZIP_ENTRIES) {
                            throw SecurityException("增量包文件条目数超限")
                        }
                        val relPath = entry.name.replace('\\', '/').trimStart('/')
                        if (entry.isDirectory || relPath.isEmpty() || relPath == "patch-manifest.json") continue
                        if (relPath.endsWith(".map", ignoreCase = true)) continue

                        val targetFile = File(stageDir, relPath)
                        val targetCanonical = targetFile.canonicalPath
                        if (!targetCanonical.startsWith(stageCanonical)) {
                            throw SecurityException("Zip-Slip 路径穿越拦截: $relPath")
                        }
                        targetFile.parentFile?.mkdirs()
                        keptPaths.add(relPath)

                        val expectedFileSha = expectedEntryHashes[relPath]
                        val existingHash = existingFileHashes[relPath]
                        val existingDiskFile = existingActiveDir?.let { File(it, relPath) }?.takeIf { it.isFile }

                        if (expectedFileSha != null && existingHash == expectedFileSha && existingDiskFile != null) {
                            // Unchanged file: copy locally without re-inflating from zip
                            existingDiskFile.copyTo(targetFile, overwrite = true)
                            unchangedFiles++
                        } else {
                            val digest = MessageDigest.getInstance("SHA-256")
                            zf.getInputStream(entry).use { input ->
                                FileOutputStream(targetFile).use { output ->
                                    val buf = ByteArray(32 * 1024)
                                    while (true) {
                                        val n = input.read(buf)
                                        if (n <= 0) break
                                        totalExtractedBytes += n
                                        if (totalExtractedBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
                                            throw SecurityException("增量包解压体积超限（Zip-Bomb 拦截）")
                                        }
                                        digest.update(buf, 0, n)
                                        output.write(buf, 0, n)
                                    }
                                    output.flush()
                                }
                            }
                            val actualFileSha = digest.digest().joinToString("") { "%02x".format(it) }
                            if (expectedFileSha != null && actualFileSha != expectedFileSha) {
                                throw SecurityException("增量包内文件 SHA-256 校验失败: $relPath")
                            }
                            if (existingHash == null || existingHash != actualFileSha) {
                                changedFiles++
                            } else {
                                unchangedFiles++
                            }
                        }
                    }
                }

                // Inherit static media dirs (`demo/`, `icons/`) directly from built-in APK assets so
                // incremental patches stay compact without re-downloading static WAV/PNG files!
                for (staticDir in inheritStaticDirs) {
                    val copiedCount = copyStaticDirFromBase(staticDir, existingActiveDir, stageDir, keptPaths)
                    unchangedFiles += copiedCount
                }

                if (!File(stageDir, "index.html").isFile) {
                    throw IllegalStateException("增量包缺少入口 index.html，已拒绝应用")
                }

                val removedFiles = existingFileHashes.keys.count { it !in keptPaths }

                if (!stageDir.renameTo(finalDir)) {
                    throw IllegalStateException("无法原子切换增量包目录")
                }
                zipFile.delete()
                lastStagedPatchPath = finalDir.absolutePath
                lastStagedVersionCode = targetVersionCode

                call.resolve(
                    JSObject()
                        .put("ok", true)
                        .put("stagedPath", finalDir.absolutePath)
                        .put("changedFiles", changedFiles)
                        .put("unchangedFiles", unchangedFiles)
                        .put("removedFiles", removedFiles)
                )
            } catch (e: Throwable) {
                runCatching { stageDir.deleteRecursively() }
                runCatching { zipFile.delete() }
                call.resolve(JSObject().put("ok", false).put("error", "增量补丁解包校验失败: ${e.message}"))
            }
        }
    }

    @PluginMethod
    fun applyStagedWebPatch(call: PluginCall) {
        if (!BuildConfig.AURUNE_ALLOW_APK_INSTALL) {
            call.resolve(JSObject().put("ok", false).put("error", "应用商店渠道不支持应用内热更新"))
            return
        }

        val stagedPath = call.getString("stagedPath")?.trim().orEmpty()
        val versionCode = call.getInt("versionCode", 0) ?: 0
        val verifiedRel = lastVerifiedRelease
        if (verifiedRel == null || stagedPath != lastStagedPatchPath || versionCode != lastStagedVersionCode) {
            call.resolve(JSObject().put("ok", false).put("error", "增量包未通过本机 Ed25519 校验链路，已拒绝应用"))
            return
        }
        val version = verifiedRel.version
        val displayVersion = verifiedRel.displayVersion

        val bundlesRoot = File(context.filesDir, "web-bundles").canonicalFile
        val targetDir = File(stagedPath).canonicalFile
        if (!targetDir.path.startsWith(bundlesRoot.path + File.separator) || !File(targetDir, "index.html").isFile) {
            call.resolve(JSObject().put("ok", false).put("error", "增量包目录无效或缺少 index.html"))
            return
        }

        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val previousActive = prefs.getString(KEY_ACTIVE_PATH, null)
        val prevVer = prefs.getString(KEY_ACTIVE_VERSION, null)
        val prevCode = prefs.getInt(KEY_ACTIVE_VERSION_CODE, 0)
        val prevDisplay = prefs.getString(KEY_ACTIVE_DISPLAY_VERSION, null)

        val editor = prefs.edit()
            .putString(KEY_BACKUP_PATH, previousActive)
            .putString(KEY_ACTIVE_PATH, targetDir.absolutePath)
            .putString(KEY_ACTIVE_VERSION, version)
            .putInt(KEY_ACTIVE_VERSION_CODE, versionCode)
            .putString(KEY_ACTIVE_DISPLAY_VERSION, displayVersion)
            .putInt(KEY_BASE_NATIVE_CODE, BuildConfig.VERSION_CODE)
            .putBoolean(KEY_PENDING_VERIFY, true)
            .putInt(KEY_BOOT_FAIL_COUNT, 0)
        if (!prevVer.isNullOrBlank() && prevCode > BuildConfig.VERSION_CODE) {
            editor.putString(KEY_BACKUP_VERSION, prevVer)
                .putInt(KEY_BACKUP_VERSION_CODE, prevCode)
                .putString(KEY_BACKUP_DISPLAY_VERSION, prevDisplay ?: prevVer)
        } else {
            editor.remove(KEY_BACKUP_VERSION)
                .remove(KEY_BACKUP_VERSION_CODE)
                .remove(KEY_BACKUP_DISPLAY_VERSION)
        }
        editor.commit()

        activity?.runOnUiThread {
            runCatching {
                bridge?.setServerBasePath(targetDir.absolutePath)
            }
        }

        call.resolve(
            JSObject()
                .put("ok", true)
                .put("appliedPath", targetDir.absolutePath)
                .put("version", version)
                .put("versionCode", versionCode)
        )
    }

    @PluginMethod
    fun downloadAndVerifyApk(call: PluginCall) {
        if (!BuildConfig.AURUNE_ALLOW_APK_INSTALL) {
            call.resolve(
                JSObject()
                    .put("ok", false)
                    .put("error", "应用商店渠道禁止应用内下载 APK，请前往应用商店更新")
            )
            return
        }

        val verifiedRel = lastVerifiedRelease
        if (verifiedRel == null) {
            call.resolve(JSObject().put("ok", false).put("error", "未检测到已通过 Ed25519 验签的更新清单，请先检查更新"))
            return
        }

        val requestedUrls = extractUrlList(call)
        val expectedSha256 = call.getString("sha256")?.trim()?.lowercase().orEmpty()
        val fileName = call.getString("fileName")?.trim().orEmpty()

        val urls = if (requestedUrls.isNotEmpty() && requestedUrls.all { it in verifiedRel.apkUrls }) {
            requestedUrls
        } else {
            verifiedRel.apkUrls
        }
        if (expectedSha256 != verifiedRel.apkSha256 || fileName != verifiedRel.apkFileName) {
            call.resolve(JSObject().put("ok", false).put("error", "APK 参数与 Ed25519 已验签清单不一致，已拦截"))
            return
        }
        if (urls.isEmpty() || urls.any { !Ed25519ManifestVerifier.isAllowedUrl(it, allowLoopbackHttp) }) {
            call.resolve(JSObject().put("ok", false).put("error", "APK 下载地址必须为 HTTPS"))
            return
        }
        if (!Ed25519ManifestVerifier.isValidSha256(expectedSha256)) {
            call.resolve(JSObject().put("ok", false).put("error", "缺少合法的 64 位 SHA-256 校验值"))
            return
        }
        if (!Ed25519ManifestVerifier.isSafeApkFileName(fileName)) {
            call.resolve(JSObject().put("ok", false).put("error", "非法 APK 文件名"))
            return
        }

        cancelRequested.set(false)
        ioExecutor.execute {
            val updatesDir = File(context.cacheDir, "updates").apply { mkdirs() }
            if (!hasSufficientFreeSpace(updatesDir)) {
                call.resolve(JSObject().put("ok", false).put("error", "手机存储剩余空间不足（至少需要 200 MB），请清理空间后重试"))
                return@execute
            }
            val finalFile = File(updatesDir, fileName)
            val result = streamDownloadWithSha256(orderDownloadUrls(urls), expectedSha256, finalFile, verifiedRel.apkSize)
            if (result.first) {
                lastVerifiedApkPath = finalFile.canonicalPath
                lastVerifiedApkSha256 = expectedSha256
                call.resolve(
                    JSObject()
                        .put("ok", true)
                        .put("filePath", finalFile.absolutePath)
                )
            } else {
                call.resolve(JSObject().put("ok", false).put("error", result.second))
            }
        }
    }

    @PluginMethod
    fun installVerifiedApk(call: PluginCall) {
        if (!BuildConfig.AURUNE_ALLOW_APK_INSTALL) {
            call.resolve(
                JSObject()
                    .put("ok", false)
                    .put("error", "应用商店渠道不支持应用内拉起 APK 安装")
            )
            return
        }

        val filePath = call.getString("filePath")?.trim().orEmpty()
        val updatesDir = File(context.cacheDir, "updates").canonicalFile
        val apkFile = File(filePath).canonicalFile
        val verifiedPath = lastVerifiedApkPath
        val verifiedSha = lastVerifiedApkSha256
        if (!apkFile.exists() ||
            !apkFile.path.startsWith(updatesDir.path + File.separator) ||
            verifiedPath == null ||
            verifiedSha == null ||
            apkFile.canonicalPath != verifiedPath
        ) {
            call.resolve(JSObject().put("ok", false).put("error", "APK 路径未通过本机校验链路或不在受控更新缓存目录中"))
            return
        }

        val recheckSha = runCatching { sha256File(apkFile) }.getOrNull()
        if (recheckSha != verifiedSha) {
            runCatching { apkFile.delete() }
            lastVerifiedApkPath = null
            lastVerifiedApkSha256 = null
            call.resolve(JSObject().put("ok", false).put("error", "APK 安装前 SHA-256 复核失败，已删除文件"))
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
            val permIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}")
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            runCatching { context.startActivity(permIntent) }
            call.resolve(
                JSObject()
                    .put("ok", false)
                    .put("needsPermission", true)
                    .put("error", "请在系统设置中开启「允许安装未知应用」后再次点击安装")
            )
            return
        }

        try {
            val contentUri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                apkFile
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            context.startActivity(intent)
            call.resolve(JSObject().put("ok", true))
        } catch (e: Throwable) {
            call.resolve(JSObject().put("ok", false).put("error", "调起系统安装器失败: ${e.message}"))
        }
    }

    @PluginMethod
    fun openStorePage(call: PluginCall) {
        val pkg = context.packageName
        val installer = runCatching {
            if (android.os.Build.VERSION.SDK_INT >= 30)
                context.packageManager.getInstallSourceInfo(pkg).installingPackageName
            else @Suppress("DEPRECATION") context.packageManager.getInstallerPackageName(pkg)
        }.getOrNull()
        val market = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$pkg"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val ok = !BuildConfig.AURUNE_ALLOW_APK_INSTALL && !installer.isNullOrBlank() &&
            runCatching { context.startActivity(market.setPackage(installer)); true }.getOrDefault(false)
        call.resolve(JSObject().put("ok", ok))
    }

    private fun extractUrlList(call: PluginCall): List<String> {
        val list = mutableListOf<String>()
        val single = call.getString("url")?.trim().orEmpty()
        if (single.isNotEmpty()) list.add(single)
        val arr = call.getArray("urls")
        if (arr != null) {
            for (i in 0 until arr.length()) {
                val u = arr.optString(i, "").trim()
                if (u.isNotEmpty() && !list.contains(u)) list.add(u)
            }
        }
        return list
    }

    /**
     * Multi-mirror streaming downloader with:
     * - HTTP 206 Range resume across unstable mobile networks & mirror failovers
     * - Per-hop safe redirect verification (`SafeNetworkGuard.executeWithSafeRedirects`)
     * - HTML captive-portal / rate-limit rejection guard
     * - Anti-ROM-kill WakeLock + WifiLock (always released in `finally`)
     * - Live `connecting` / `downloading` / `verifying` progress events with `activeMirrorHost`
     * - Mandatory full-file SHA-256 verification deleting `.part` immediately on mismatch (AGENTS.md 2.3)
     */
    private fun streamDownloadWithSha256(
        urls: List<String>,
        expectedSha256: String,
        finalFile: File,
        expectedSize: Long = 0L
    ): Pair<Boolean, String> {
        val partFile = File(finalFile.parentFile, "${finalFile.name}.part")
        val diagnostics = mutableListOf<String>()

        // Fast-path: if final file already cached and matches SHA-256, skip network immediately
        if (finalFile.isFile && runCatching { sha256File(finalFile) == expectedSha256 }.getOrDefault(false)) {
            return Pair(true, "")
        }

        // Pre-check any existing `.part` that already reached expectedSize
        if (partFile.isFile && expectedSize > 0L && partFile.length() >= expectedSize) {
            if (partFile.length() == expectedSize && runCatching { sha256File(partFile) == expectedSha256 }.getOrDefault(false)) {
                if (finalFile.exists()) finalFile.delete()
                if (partFile.renameTo(finalFile)) return Pair(true, "")
            } else {
                partFile.delete()
            }
        }

        // Guard against Flyme / MIUI / ColorOS / HarmonyOS aggressive screen-off socket freezes
        val wakeLock = runCatching {
            val pm = context.applicationContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
            pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Aurune:UpdaterDownload")?.apply {
                setReferenceCounted(false)
                acquire(10L * 60L * 1000L)
            }
        }.getOrNull()
        val wifiLock = runCatching {
            val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            @Suppress("DEPRECATION")
            val lockMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                WifiManager.WIFI_MODE_FULL_LOW_LATENCY
            } else {
                WifiManager.WIFI_MODE_FULL_HIGH_PERF
            }
            wm?.createWifiLock(lockMode, "Aurune:UpdaterWifi")?.apply {
                setReferenceCounted(false)
                acquire()
            }
        }.getOrNull()

        try {
            for (url in urls) {
                if (cancelRequested.get()) {
                    return Pair(false, "已取消下载")
                }
                val mirrorHost = runCatching { URI(url).host ?: "" }.getOrDefault("")
                var existingBytes = 0L
                if (partFile.isFile) {
                    val len = partFile.length()
                    if (len > 0L && (expectedSize <= 0L || len < expectedSize)) {
                        existingBytes = len
                    } else if (expectedSize > 0L && len >= expectedSize) {
                        partFile.delete()
                        existingBytes = 0L
                    }
                }

                // Immediately notify UI which mirror node is being contacted (eliminates silent 0% blind wait!)
                notifyListeners(
                    "downloadProgress",
                    JSObject()
                        .put("phase", "connecting")
                        .put("receivedBytes", existingBytes)
                        .put("totalBytes", expectedSize.coerceAtLeast(0L))
                        .put("percent", if (expectedSize > 0L) ((existingBytes * 100L) / expectedSize).toInt().coerceIn(0, 99) else 0)
                        .put("bytesPerSec", 0)
                        .put("etaSeconds", -1)
                        .put("activeMirrorHost", mirrorHost)
                )

                try {
                    val contentRangeRe = Regex("^bytes\\s+(\\d+)-(\\d+)/(\\d+|\\*)$", RegexOption.IGNORE_CASE)
                    var attempt = 0
                    while (attempt < 2) {
                        if (cancelRequested.get()) {
                            return Pair(false, "已取消下载")
                        }
                        attempt++
                        val reqBuilder = Request.Builder()
                            .url(url)
                            .header("User-Agent", "Aurune-Android/${BuildConfig.VERSION_NAME}")
                            .get()
                        if (existingBytes > 0L) {
                            reqBuilder.header("Range", "bytes=$existingBytes-")
                        }

                        var retryFromZero = false
                        SafeNetworkGuard.executeWithSafeRedirects(
                            client = downloadHttpClient,
                            initialRequest = reqBuilder.build(),
                            allowHttpsToHttpDowngrade = false,
                            onCallCreated = { activeHttpCall = it }
                        ).use { resp ->
                            if (resp.code == 416 && existingBytes > 0L && attempt == 1) {
                                partFile.delete()
                                existingBytes = 0L
                                retryFromZero = true
                                return@use
                            }
                            if (resp.code == 416) {
                                partFile.delete()
                                diagnostics.add("$mirrorHost: Range 416")
                                return@use
                            }
                            if (!resp.isSuccessful && resp.code != 206) {
                                diagnostics.add("$mirrorHost: HTTP ${resp.code}")
                                return@use
                            }
                            val contentType = resp.header("Content-Type")?.lowercase().orEmpty()
                            if (contentType.contains("text/html")) {
                                diagnostics.add("$mirrorHost: 返回异常 HTML 响应页")
                                return@use
                            }
                            val body = resp.body ?: run {
                                diagnostics.add("$mirrorHost: 响应体为空")
                                return@use
                            }

                            val isPartial = resp.code == 206 && existingBytes > 0L
                            if (isPartial) {
                                val crHeader = resp.header("Content-Range")?.trim().orEmpty()
                                if (crHeader.isNotEmpty()) {
                                    val m = contentRangeRe.matchEntire(crHeader)
                                    val rangeStart = m?.groupValues?.get(1)?.toLongOrNull() ?: -1L
                                    val rangeTotal = m?.groupValues?.get(3)?.takeIf { it != "*" }?.toLongOrNull()
                                    if (m == null ||
                                        rangeStart != existingBytes ||
                                        (expectedSize > 0L && rangeTotal != null && rangeTotal != expectedSize)
                                    ) {
                                        diagnostics.add("$mirrorHost: Content-Range 偏移不匹配 ($crHeader)")
                                        return@use
                                    }
                                }
                            }
                            val startOffset = if (isPartial) existingBytes else 0L
                            val bodyLen = body.contentLength().coerceAtLeast(0L)
                            val totalBytes = when {
                                expectedSize > 0L -> expectedSize
                                isPartial && bodyLen > 0L -> startOffset + bodyLen
                                else -> bodyLen
                            }

                            val startedAtMs = System.currentTimeMillis()
                            var received = startOffset
                            var sessionBytes = 0L
                            var lastEmitMs = 0L

                            body.byteStream().use { input ->
                                FileOutputStream(partFile, isPartial).use { output ->
                                    val buf = ByteArray(64 * 1024)
                                    while (true) {
                                        if (cancelRequested.get()) {
                                            throw InterruptedException("用户取消下载")
                                        }
                                        val n = input.read(buf)
                                        if (n <= 0) break
                                        received += n
                                        sessionBytes += n
                                        if (received > MAX_DOWNLOAD_BYTES) {
                                            throw java.io.IOException("更新包体积超出安全上限 (300 MB)")
                                        }
                                        output.write(buf, 0, n)

                                        val nowMs = System.currentTimeMillis()
                                        if (nowMs - lastEmitMs >= 160L || (totalBytes > 0L && received >= totalBytes)) {
                                            lastEmitMs = nowMs
                                            val elapsedSec = ((nowMs - startedAtMs).coerceAtLeast(1L)) / 1000.0
                                            val bps = (sessionBytes / elapsedSec).toLong()
                                            val percent = if (totalBytes > 0L) ((received * 100L) / totalBytes).toInt().coerceIn(0, 100) else 0
                                            val etaSec = if (totalBytes > 0L && bps > 0L) ((totalBytes - received) / bps).toInt() else -1
                                            notifyListeners(
                                                "downloadProgress",
                                                JSObject()
                                                    .put("phase", "downloading")
                                                    .put("receivedBytes", received)
                                                    .put("totalBytes", totalBytes)
                                                    .put("percent", percent)
                                                    .put("bytesPerSec", bps)
                                                    .put("etaSeconds", etaSec)
                                                    .put("activeMirrorHost", mirrorHost)
                                            )
                                        }
                                    }
                                    output.flush()
                                }
                            }

                            if (expectedSize > 0L && received != expectedSize) {
                                if (received > expectedSize) partFile.delete()
                                diagnostics.add("$mirrorHost: 体积不完整 ($received/$expectedSize B)")
                                return@use
                            }

                            notifyListeners(
                                "downloadProgress",
                                JSObject()
                                    .put("phase", "verifying")
                                    .put("receivedBytes", received)
                                    .put("totalBytes", if (totalBytes > 0L) totalBytes else received)
                                    .put("percent", 100)
                                    .put("bytesPerSec", 0)
                                    .put("etaSeconds", 0)
                                    .put("activeMirrorHost", mirrorHost)
                            )

                            val actualSha256 = sha256File(partFile)
                            if (actualSha256 != expectedSha256) {
                                // AGENTS.md Section 2.3: Delete .part immediately on SHA-256 mismatch
                                partFile.delete()
                                diagnostics.add("$mirrorHost: SHA-256 校验未通过（已销毁临时文件）")
                                return@use
                            }

                            if (finalFile.exists()) finalFile.delete()
                            if (!partFile.renameTo(finalFile)) {
                                partFile.delete()
                                diagnostics.add("$mirrorHost: 无法写入最终更新缓存文件")
                                return@use
                            }
                            return Pair(true, "")
                        }
                        if (!retryFromZero) break
                    }
                } catch (e: Throwable) {
                    if (cancelRequested.get()) {
                        return Pair(false, "已取消下载")
                    }
                    // Preserve partial `.part` on transient network drop so next mirror resumes via HTTP 206 Range!
                    if (expectedSize > 0L && partFile.isFile && partFile.length() >= expectedSize) {
                        partFile.delete()
                    }
                    val reason = e.message?.take(90) ?: e.javaClass.simpleName
                    diagnostics.add("$mirrorHost: $reason")
                } finally {
                    activeHttpCall = null
                }
            }
        } finally {
            runCatching { if (wakeLock?.isHeld == true) wakeLock.release() }
            runCatching { if (wifiLock?.isHeld == true) wifiLock.release() }
        }
        val summary = if (diagnostics.isNotEmpty()) {
            "所有下载节点均失败：${diagnostics.joinToString(" | ")}"
        } else {
            "所有下载镜像均不可达"
        }
        return Pair(false, summary)
    }

    private fun copyStaticDirFromBase(
        relDir: String,
        existingActiveDir: File?,
        stageDir: File,
        keptPaths: MutableSet<String>
    ): Int {
        var copied = 0
        val stageCanonical = stageDir.canonicalPath + File.separator
        val existingSub = existingActiveDir?.let { File(it, relDir) }?.takeIf { it.isDirectory }
        if (existingSub != null) {
            val baseLen = existingActiveDir.absolutePath.length + 1
            existingSub.walkTopDown().filter { it.isFile }.forEach { src ->
                val rel = src.absolutePath.substring(baseLen).replace('\\', '/')
                if (rel in keptPaths) return@forEach
                val dest = File(stageDir, rel)
                if (!dest.canonicalPath.startsWith(stageCanonical)) return@forEach
                dest.parentFile?.mkdirs()
                src.copyTo(dest, overwrite = true)
                keptPaths.add(rel)
                copied++
            }
            if (copied > 0) return copied
        }

        fun copyAssetTree(assetPrefix: String) {
            val children = runCatching { context.assets.list(assetPrefix) }.getOrNull() ?: return
            for (name in children) {
                val full = "$assetPrefix/$name"
                val sub = runCatching { context.assets.list(full) }.getOrNull()
                if (sub != null && sub.isNotEmpty()) {
                    copyAssetTree(full)
                } else {
                    val rel = full.removePrefix("public/")
                    if (rel in keptPaths) continue
                    val dest = File(stageDir, rel)
                    if (!dest.canonicalPath.startsWith(stageCanonical)) continue
                    dest.parentFile?.mkdirs()
                    runCatching {
                        context.assets.open(full).use { input ->
                            FileOutputStream(dest).use { output -> input.copyTo(output) }
                        }
                        keptPaths.add(rel)
                        copied++
                    }
                }
            }
        }
        copyAssetTree("public/$relDir")
        return copied
    }

    private fun collectLocalWebBundleHashes(activeDir: File?): Map<String, String> {
        val map = mutableMapOf<String, String>()
        if (activeDir != null && activeDir.isDirectory) {
            val baseLen = activeDir.absolutePath.length + 1
            activeDir.walkTopDown().filter { it.isFile }.forEach { f ->
                val rel = f.absolutePath.substring(baseLen).replace('\\', '/')
                if (rel.isNotEmpty() && !rel.endsWith(".map")) {
                    runCatching { map[rel] = sha256File(f) }
                }
            }
            return map
        }
        // Fallback: hash built-in APK assets/public files so incremental diff works on the very first patch too!
        fun walkAssets(prefix: String) {
            val children = runCatching { context.assets.list(prefix) }.getOrNull() ?: return
            for (name in children) {
                val full = if (prefix.isEmpty()) name else "$prefix/$name"
                val sub = runCatching { context.assets.list(full) }.getOrNull()
                if (sub != null && sub.isNotEmpty()) {
                    walkAssets(full)
                } else {
                    val rel = full.removePrefix("public/")
                    if (rel.isNotEmpty() && !rel.endsWith(".map")) {
                        runCatching {
                            context.assets.open(full).use { input ->
                                val digest = MessageDigest.getInstance("SHA-256")
                                val buf = ByteArray(16 * 1024)
                                while (true) {
                                    val n = input.read(buf)
                                    if (n <= 0) break
                                    digest.update(buf, 0, n)
                                }
                                map[rel] = digest.digest().joinToString("") { "%02x".format(it) }
                            }
                        }
                    }
                }
            }
        }
        walkAssets("public")
        return map
    }

    private fun sha256File(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buf = ByteArray(32 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                digest.update(buf, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private fun fetchBytes(
        url: String,
        activeCalls: CopyOnWriteArrayList<Call>? = null,
        maxBytes: Int = MAX_MANIFEST_BYTES
    ): ByteArray {
        val req = Request.Builder()
            .url(url)
            .header("Cache-Control", "no-cache")
            .header("User-Agent", "Aurune-Android/${BuildConfig.VERSION_NAME}")
            .get()
            .build()
        SafeNetworkGuard.executeWithSafeRedirects(
            client = probeHttpClient,
            initialRequest = req,
            allowHttpsToHttpDowngrade = false,
            onCallCreated = { call -> activeCalls?.add(call) }
        ).use { resp ->
            if (!resp.isSuccessful) error("HTTP ${resp.code}")
            val contentType = resp.header("Content-Type")?.lowercase().orEmpty()
            if (contentType.contains("text/html")) {
                error("返回异常 HTML 页面（非更新清单）")
            }
            val stream = resp.body?.byteStream() ?: error("Empty response body")
            return SafeNetworkGuard.readBoundedBytes(stream, maxBytes)
                ?: error("Manifest/signature response exceeds ${maxBytes}B limit")
        }
    }

    override fun handleOnDestroy() {
        cancelRequested.set(true)
        runCatching { activeHttpCall?.cancel() }
        ioExecutor.shutdownNow()
        probeExecutor.shutdownNow()
        super.handleOnDestroy()
    }
}
