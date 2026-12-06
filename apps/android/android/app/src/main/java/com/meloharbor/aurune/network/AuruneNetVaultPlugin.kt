// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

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
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * AuruneNetVaultPlugin:
 * - Zero-CORS native OkHttp transport for @meloharbor/providers (NetEase/KuGou/QQ/Qishui) and Tencent Weather.
 * - Zero-CORS cached native image fetcher (`fetchImageBase64`) so remote album covers render cleanly in
 *   WebGL2 3D Stage (Vinyl, Astrolabe, Cover Relief, Monet/Prism/Silk backgrounds) and 2D Canvas posters!
 * - In-Activity `IsolatedAuthDialog` (NEVER pauses MainActivity -> ZERO black screen on tablets & phones!).
 * - Android Keystore AES-256-GCM + EncryptedSharedPreferences credential vault.
 * - 3-layer zero-residue logout (EncryptedSharedPreferences + CookieManager + WebStorage).
 */
@CapacitorPlugin(name = "AuruneNetVault")
class AuruneNetVaultPlugin : Plugin() {

    private val ioExecutor = Executors.newCachedThreadPool()
    private val audioProxyServer by lazy { LocalAudioProxyServer(context.cacheDir) }
    @Volatile
    private var audioProxyStarted = false
    @Volatile
    private var activeAuthDialog: IsolatedAuthDialog? = null

    private val httpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(18, TimeUnit.SECONDS)
            .followRedirects(true)
            .build()
    }

    private val imageHttpClient: OkHttpClient by lazy {
        val cacheDir = File(context.cacheDir, "aurune_img_cache")
        OkHttpClient.Builder()
            .cache(Cache(cacheDir, 24L * 1024L * 1024L))
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(14, TimeUnit.SECONDS)
            .followRedirects(true)
            .build()
    }

    private val securePrefs: SharedPreferences by lazy {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            context,
            "aurune_keystore_vault_v1",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }

    private fun isAllowedUrl(rawUrl: String): Boolean {
        val u = rawUrl.toHttpUrlOrNull() ?: return false
        val scheme = u.scheme.lowercase()
        val host = u.host.lowercase()
        return scheme == "https" || (scheme == "http" && (host == "127.0.0.1" || host == "localhost"))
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
                        val v = headersObj.optString(k, "")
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
                    else -> reqBuilder.get()
                }

                client.newCall(reqBuilder.build()).execute().use { resp ->
                    val respHeaders = JSObject()
                    for (name in resp.headers.names()) {
                        respHeaders.put(name.lowercase(), resp.headers(name).joinToString(", "))
                    }
                    val setCookiesArr = JSArray()
                    for (sc in resp.headers("Set-Cookie")) {
                        setCookiesArr.put(sc)
                    }
                    val respBody = resp.body?.string().orEmpty()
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
        if (parsed == null || (parsed.scheme != "https" && parsed.scheme != "http")) {
            call.resolve(JSObject().put("ok", false).put("error", "Invalid image URL"))
            return
        }
        val safeUrl = if (parsed.scheme == "http" && parsed.host != "127.0.0.1" && parsed.host != "localhost") {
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

                imageHttpClient.newCall(reqBuilder.build()).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        call.resolve(JSObject().put("ok", false).put("status", resp.code))
                        return@execute
                    }
                    val body = resp.body ?: run {
                        call.resolve(JSObject().put("ok", false))
                        return@execute
                    }
                    val bytes = body.bytes()
                    if (bytes.isEmpty() || bytes.size > 4 * 1024 * 1024) {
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
        if (!loginUrl.startsWith("https://")) {
            call.reject("Login URL must be HTTPS")
            return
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
                    fallbackUrl = fallbackUrl,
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
        securePrefs.edit()
            .putString("cred_cookie_$provider", cookieHeader)
            .putString("cred_meta_$provider", metaJson)
            .apply()
        call.resolve(JSObject().put("saved", true).put("ok", true))
    }

    @PluginMethod
    fun getCredential(call: PluginCall) {
        val provider = call.getString("provider") ?: return call.reject("Missing provider")
        val cookie = securePrefs.getString("cred_cookie_$provider", null)
        val meta = securePrefs.getString("cred_meta_$provider", null)
        val hasMetaToken = !meta.isNullOrBlank() && meta.trim() != "{}"
        call.resolve(
            JSObject()
                .put("exists", !cookie.isNullOrBlank() || hasMetaToken)
                .put("cookieHeader", cookie ?: "")
                .put("metaJson", meta ?: "")
        )
    }

    /**
     * 3-Layer Zero-Residue Logout:
     * 1. Remove encrypted credential & metadata from Android Keystore EncryptedSharedPreferences
     * 2. Clear WebView CookieManager session & persistent cookies
     * 3. Clear WebStorage origins
     */
    @PluginMethod
    fun clearCredential(call: PluginCall) {
        val provider = call.getString("provider") ?: return call.reject("Missing provider")
        securePrefs.edit()
            .remove("cred_cookie_$provider")
            .remove("cred_meta_$provider")
            .apply()
        activity?.runOnUiThread {
            runCatching {
                val cm = CookieManager.getInstance()
                cm.removeAllCookies(null)
                cm.flush()
            }
            runCatching {
                WebStorage.getInstance().deleteAllData()
            }
        }
        call.resolve(JSObject().put("cleared", true))
    }

    override fun handleOnDestroy() {
        activity?.runOnUiThread { activeAuthDialog?.dismissIfShowing() }
        activeAuthDialog = null
        if (audioProxyStarted) {
            runCatching { audioProxyServer.stop() }
            audioProxyStarted = false
        }
        ioExecutor.shutdownNow()
        super.handleOnDestroy()
    }
}
