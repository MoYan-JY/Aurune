// SPDX-License-Identifier: GPL-3.0-only

package com.meloharbor.aurune.network

import android.content.SharedPreferences
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.WebStorage
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import okhttp3.Cache
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * AuruneNetVaultPlugin:
 * - Zero-CORS native OkHttp transport for @meloharbor/providers (NetEase/KuGou/QQ/Qishui)
 *   hardened with SafePublicDns (anti-SSRF/DNS-rebinding), manual redirect credential stripping,
 *   and bounded streaming body caps (anti-OOM).
 * - Zero-CORS cached native image fetcher (`fetchImageBase64`) so remote album covers render cleanly in
 *   WebGL2 3D Stage (Vinyl, Astrolabe, Cover Relief, Monet/Prism/Silk backgrounds) and 2D Canvas posters!
 * - In-Activity `IsolatedAuthDialog` (NEVER pauses MainActivity -> ZERO black screen on tablets & phones!).
 * - Android Keystore AES-256-GCM + EncryptedSharedPreferences credential vault with corruption self-recovery.
 * - Scoped per-provider logout (clears ONLY that provider's Keystore entry, cookies, and WebStorage origins —
 *   NEVER wipes `https://localhost` IndexedDB `aurune-android-db` or other providers!).
 */
@CapacitorPlugin(name = "AuruneNetVault")
class AuruneNetVaultPlugin : Plugin() {

    private val ioExecutor = Executors.newFixedThreadPool(8)
    private val audioProxyServer by lazy { LocalAudioProxyServer(context.cacheDir) }
    @Volatile
    private var audioProxyStarted = false
    @Volatile
    private var activeAuthDialog: IsolatedAuthDialog? = null

    private val httpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .dns(SafeNetworkGuard.PUBLIC_ONLY_DNS)
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(18, TimeUnit.SECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()
    }

    private val imageHttpClient: OkHttpClient by lazy {
        val cacheDir = File(context.cacheDir, "aurune_img_cache")
        OkHttpClient.Builder()
            .dns(SafeNetworkGuard.PUBLIC_ONLY_DNS)
            .cache(Cache(cacheDir, 24L * 1024L * 1024L))
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(14, TimeUnit.SECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()
    }

    @Volatile
    private var cachedSecurePrefs: SharedPreferences? = null
    private val vaultLock = Any()

    private fun getSecurePrefs(): SharedPreferences {
        cachedSecurePrefs?.let { return it }
        synchronized(vaultLock) {
            cachedSecurePrefs?.let { return it }
            return try {
                createEncryptedVault().also { cachedSecurePrefs = it }
            } catch (_: GeneralSecurityException) {
                resetCorruptedVault()
                createEncryptedVault().also { cachedSecurePrefs = it }
            } catch (_: IOException) {
                resetCorruptedVault()
                createEncryptedVault().also { cachedSecurePrefs = it }
            }
        }
    }

    private fun createEncryptedVault(): SharedPreferences {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        return EncryptedSharedPreferences.create(
            context,
            "aurune_keystore_vault_v1",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }

    private fun resetCorruptedVault() {
        runCatching {
            context.deleteSharedPreferences("aurune_keystore_vault_v1")
        }
        runCatching {
            val ks = KeyStore.getInstance("AndroidKeyStore")
            ks.load(null)
            if (ks.containsAlias(MasterKey.DEFAULT_MASTER_KEY_ALIAS)) {
                ks.deleteEntry(MasterKey.DEFAULT_MASTER_KEY_ALIAS)
            }
        }
        cachedSecurePrefs = null
    }

    private fun isAllowedUrl(rawUrl: String): Boolean {
        val u = rawUrl.toHttpUrlOrNull() ?: return false
        return SafeNetworkGuard.isPublicHttpsOrHttpUrl(u, requireHttps = true)
    }

    private fun refererForCoverHost(host: String): String? {
        val h = host.lowercase()
        return when {
            h.endsWith("126.net") || h.endsWith("163.com") -> "https://music.163.com/"
            h.endsWith("gtimg.cn") || h.endsWith("qq.com") -> "https://y.qq.com/"
            h.endsWith("kugou.com") -> "https://www.kugou.com/"
            h.endsWith("douyinpic.com") || h.endsWith("byteimg.com") || h.endsWith("ibytedtos.com") -> "https://music.douyin.com/"
            else -> null
        }
    }

    @PluginMethod
    fun getAudioProxyConfig(call: PluginCall) {
        try {
            val baseUrl = audioProxyServer.getBaseUrl()
            audioProxyStarted = true
            call.resolve(
                JSObject()
                    .put("baseUrl", baseUrl)
                    .put("token", audioProxyServer.sessionToken)
            )
        } catch (e: Throwable) {
            call.reject("Unable to start local audio proxy: ${e.message}")
        }
    }

    @PluginMethod
    fun nativeFetch(call: PluginCall) {
        val url = call.getString("url")?.trim().orEmpty()
        if (!isAllowedUrl(url)) {
            call.reject("Blocked non-HTTPS URL in nativeFetch")
            return
        }
        val method = (call.getString("method") ?: "GET").uppercase()
        val headersObj = call.getObject("headers")
        val bodyStr = call.getString("body")
        val timeoutMs = (call.getInt("timeoutMs") ?: 15000).coerceIn(1000, 60000).toLong()
        val followRedirects = call.getBoolean("followRedirects", true) ?: true
        val maxBodyBytes = (call.getInt("maxBodyBytes") ?: (4 * 1024 * 1024)).coerceIn(4096, 8 * 1024 * 1024)

        ioExecutor.execute {
            try {
                val client = httpClient.newBuilder()
                    .callTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                    .build()

                val reqBuilder = Request.Builder().url(url)
                var contentType = "application/json; charset=utf-8"
                if (headersObj != null) {
                    val keys = headersObj.keys()
                    while (keys.hasNext()) {
                        val k = keys.next()
                        val v = SafeNetworkGuard.sanitizeHeaderValue(headersObj.optString(k, ""))
                        if (k.equals("Content-Type", ignoreCase = true) && v.isNotBlank()) {
                            contentType = v
                        }
                        if (v.isNotEmpty()) {
                            reqBuilder.header(k, v)
                        }
                    }
                }

                when (method) {
                    "POST", "PUT", "PATCH" -> {
                        val reqBody = (bodyStr ?: "").toRequestBody(contentType.toMediaTypeOrNull())
                        reqBuilder.method(method, reqBody)
                    }
                    "DELETE" -> {
                        if (bodyStr != null) {
                            reqBuilder.delete(bodyStr.toRequestBody(contentType.toMediaTypeOrNull()))
                        } else {
                            reqBuilder.delete()
                        }
                    }
                    "HEAD" -> reqBuilder.head()
                    else -> reqBuilder.get()
                }

                SafeNetworkGuard.executeWithSafeRedirects(
                    client = client,
                    initialRequest = reqBuilder.build(),
                    maxRedirects = 5,
                    followRedirects = followRedirects,
                    stripCredentialsOnHostChange = true,
                    allowHttpsToHttpDowngrade = false
                ).use { resp ->
                    val respHeaders = JSObject()
                    for (name in resp.headers.names()) {
                        respHeaders.put(name.lowercase(), resp.headers(name).joinToString(", "))
                    }
                    val setCookiesArr = JSArray()
                    for (sc in resp.headers("Set-Cookie")) {
                        setCookiesArr.put(sc)
                    }
                    val respBody = if (method == "HEAD") {
                        ""
                    } else {
                        val stream = resp.body?.byteStream()
                        if (stream == null) {
                            ""
                        } else {
                            val bounded = SafeNetworkGuard.readBoundedBytes(stream, maxBodyBytes)
                                ?: throw IOException("Response body exceeds limit ($maxBodyBytes bytes)")
                            String(bounded, Charsets.UTF_8)
                        }
                    }
                    call.resolve(
                        JSObject()
                            .put("status", resp.code)
                            .put("ok", resp.isSuccessful)
                            .put("headers", respHeaders)
                            .put("setCookies", setCookiesArr)
                            .put("bodyText", respBody)
                    )
                }
            } catch (e: Throwable) {
                call.reject("nativeFetch failed: ${e.message}")
            }
        }
    }

    /**
     * Zero-CORS cached native cover image downloader.
     * Returns Base64 bytes + MIME so AndroidBridge creates a same-origin `blob:` URL usable in
     * WebGL2 textures, 3D Vinyl/Astrolabe/CoverRelief, Canvas2D color extraction, and Poster export!
     */
    @PluginMethod
    fun fetchImageBase64(call: PluginCall) {
        val rawUrl = call.getString("url")?.trim().orEmpty()
        val parsed = rawUrl.toHttpUrlOrNull()
        if (parsed == null || (parsed.scheme != "https" && parsed.scheme != "http") || SafeNetworkGuard.isBlockedHostLiteral(parsed.host)) {
            call.resolve(JSObject().put("ok", false).put("error", "Invalid image URL"))
            return
        }
        val safeUrl = if (parsed.scheme == "http") {
            parsed.newBuilder().scheme("https").build()
        } else {
            parsed
        }

        ioExecutor.execute {
            try {
                val reqBuilder = Request.Builder()
                    .url(safeUrl)
                    .header(
                        "User-Agent",
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
                    )
                    .header("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")
                refererForCoverHost(safeUrl.host)?.let { ref ->
                    reqBuilder.header("Referer", ref)
                }

                SafeNetworkGuard.executeWithSafeRedirects(
                    client = imageHttpClient,
                    initialRequest = reqBuilder.build(),
                    maxRedirects = 5,
                    followRedirects = true,
                    stripCredentialsOnHostChange = true,
                    allowHttpsToHttpDowngrade = false
                ).use { resp ->
                    if (!resp.isSuccessful) {
                        call.resolve(JSObject().put("ok", false).put("status", resp.code))
                        return@execute
                    }
                    val bodyStream = resp.body?.byteStream() ?: run {
                        call.resolve(JSObject().put("ok", false))
                        return@execute
                    }
                    val bytes = SafeNetworkGuard.readBoundedBytes(bodyStream, 4 * 1024 * 1024)
                    if (bytes == null || bytes.isEmpty()) {
                        call.resolve(JSObject().put("ok", false).put("error", "Image empty or exceeds 4MB"))
                        return@execute
                    }
                    val mime = (resp.header("Content-Type") ?: "image/jpeg").substringBefore(';').trim()
                    val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                    call.resolve(
                        JSObject()
                            .put("ok", true)
                            .put("mimeType", if (mime.startsWith("image/")) mime else "image/jpeg")
                            .put("base64", b64)
                    )
                }
            } catch (e: Throwable) {
                call.resolve(JSObject().put("ok", false).put("error", e.message ?: "fetch error"))
            }
        }
    }

    @PluginMethod
    fun openIsolatedLogin(call: PluginCall) {
        val provider = call.getString("provider") ?: "netease"
        val loginUrl = call.getString("loginUrl") ?: "https://music.163.com/#/login"
        val fallbackUrl = call.getString("fallbackUrl").orEmpty()
        val cookieDomain = call.getString("cookieDomain") ?: ".163.com"
        val domainsJs = call.getArray("cookieDomains")
        val cookieDomains = ArrayList<String>()
        if (domainsJs != null) {
            for (i in 0 until domainsJs.length()) {
                val d = domainsJs.optString(i, "").trim()
                if (d.isNotEmpty()) cookieDomains.add(d)
            }
        }
        val parsedLogin = loginUrl.toHttpUrlOrNull()
        if (parsedLogin == null || !parsedLogin.isHttps || !SafeNetworkGuard.isAllowedAuthHost(parsedLogin.host)) {
            call.reject("Login URL must be an allowlisted HTTPS platform domain")
            return
        }
        val safeFallback = if (fallbackUrl.isNotBlank()) {
            val parsedFb = fallbackUrl.toHttpUrlOrNull()
            if (parsedFb != null && parsedFb.isHttps && SafeNetworkGuard.isAllowedAuthHost(parsedFb.host)) fallbackUrl else ""
        } else {
            ""
        }
        val act = activity
        if (act == null || act.isFinishing) {
            call.reject("MainActivity unavailable for login dialog")
            return
        }

        act.runOnUiThread {
            try {
                activeAuthDialog?.dismissIfShowing()
                val dlg = IsolatedAuthDialog(
                    hostActivity = act,
                    provider = provider,
                    loginUrl = loginUrl,
                    fallbackUrl = safeFallback,
                    cookieDomain = cookieDomain,
                    cookieDomains = cookieDomains
                ) { loggedIn, cancelled, cookieHeader, userId ->
                    activeAuthDialog = null
                    val out = JSObject()
                        .put("loggedIn", loggedIn)
                        .put("cancelled", cancelled)
                        .put("cookieHeader", cookieHeader)
                    if (!userId.isNullOrEmpty()) {
                        out.put("userId", userId)
                    }
                    call.resolve(out)
                }
                activeAuthDialog = dlg
                dlg.show()
            } catch (e: Throwable) {
                activeAuthDialog = null
                call.reject("Unable to launch isolated login dialog: ${e.message}")
            }
        }
    }

    @PluginMethod
    fun saveCredential(call: PluginCall) {
        val provider = call.getString("provider") ?: return call.reject("Missing provider")
        val cookieHeader = call.getString("cookieHeader") ?: ""
        val metaJson = call.getString("metaJson") ?: "{}"
        try {
            getSecurePrefs().edit()
                .putString("cred_cookie_$provider", cookieHeader)
                .putString("cred_meta_$provider", metaJson)
                .apply()
            call.resolve(JSObject().put("saved", true).put("ok", true))
        } catch (e: Throwable) {
            call.reject("Unable to save credential securely: ${e.message}")
        }
    }

    @PluginMethod
    fun getCredential(call: PluginCall) {
        val provider = call.getString("provider") ?: return call.reject("Missing provider")
        try {
            val prefs = getSecurePrefs()
            val cookie = prefs.getString("cred_cookie_$provider", null)
            val meta = prefs.getString("cred_meta_$provider", null)
            val hasMetaToken = !meta.isNullOrBlank() && meta.trim() != "{}"
            call.resolve(
                JSObject()
                    .put("exists", !cookie.isNullOrBlank() || hasMetaToken)
                    .put("cookieHeader", cookie ?: "")
                    .put("metaJson", meta ?: "")
            )
        } catch (_: Throwable) {
            call.resolve(JSObject().put("exists", false).put("cookieHeader", "").put("metaJson", ""))
        }
    }

    /**
     * Scoped 3-Layer Zero-Residue Provider Logout:
     * 1. Remove ONLY this provider's encrypted credential & metadata from Android Keystore vault
     * 2. Expire ONLY this provider's WebView cookies (preserving other providers' login sessions)
     * 3. Delete ONLY this provider's WebStorage origins (CRITICAL: NEVER trigger a global WebStorage wipe,
     *    which would destroy Capacitor's `https://localhost` IndexedDB `aurune-android-db` and local library!)
     */
    @PluginMethod
    fun clearCredential(call: PluginCall) {
        val provider = call.getString("provider") ?: return call.reject("Missing provider")
        runCatching {
            getSecurePrefs().edit()
                .remove("cred_cookie_$provider")
                .remove("cred_meta_$provider")
                .apply()
        }
        val providerCookieUrls = SafeNetworkGuard.cookieUrlsForProvider(provider)
        val providerOrigins = SafeNetworkGuard.webOriginsForProvider(provider)
        activity?.runOnUiThread {
            runCatching {
                val cm = CookieManager.getInstance()
                for (u in providerCookieUrls) {
                    val existing = cm.getCookie(u) ?: continue
                    val host = u.toHttpUrlOrNull()?.host ?: continue
                    for (pair in existing.split(';')) {
                        val eq = pair.indexOf('=')
                        val name = (if (eq > 0) pair.substring(0, eq) else pair).trim()
                        if (name.isEmpty()) continue
                        cm.setCookie(u, "$name=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/")
                        cm.setCookie(u, "$name=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Domain=$host; Path=/")
                        val parts = host.split('.')
                        if (parts.size >= 2) {
                            val rootDomain = "." + parts.takeLast(2).joinToString(".")
                            cm.setCookie(u, "$name=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Domain=$rootDomain; Path=/")
                        }
                    }
                }
                cm.flush()
            }
            runCatching {
                val ws = WebStorage.getInstance()
                for (origin in providerOrigins) {
                    ws.deleteOrigin(origin)
                }
            }
        }
        call.resolve(JSObject().put("cleared", true))
    }

    override fun handleOnDestroy() {
        val dlg = activeAuthDialog
        activeAuthDialog = null
        if (dlg != null) {
            if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) {
                runCatching { dlg.dismissIfShowing() }
            } else {
                activity?.runOnUiThread { runCatching { dlg.dismissIfShowing() } }
            }
        }
        if (audioProxyStarted) {
            runCatching { audioProxyServer.stop() }
            audioProxyStarted = false
        }
        ioExecutor.shutdownNow()
        super.handleOnDestroy()
    }
}
