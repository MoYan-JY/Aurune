// SPDX-License-Identifier: GPL-3.0-only

package com.meloharbor.aurune.network

import okhttp3.Cache
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Capability-Token Protected Loopback (127.0.0.1) OkHttp Streaming Proxy (Audio Range-206 + Disk-Cached Covers):
 * - Binds strictly to 127.0.0.1 on an ephemeral port (zero LAN exposure).
 * - Requires random 256-bit per-session capability token (?token= or X-Aurune-Token), checked in constant time.
 * - Uses `SafeNetworkGuard.PUBLIC_ONLY_DNS` + manual redirect validation (anti-SSRF / anti-DNS-rebinding).
 * - Restricts CORS strictly to Capacitor origin `https://localhost`.
 */
class LocalAudioProxyServer(private val cacheDir: File? = null) {

    val sessionToken: String = generateToken()
    private val executor = Executors.newFixedThreadPool(16)
    private var serverSocket: ServerSocket? = null
    @Volatile
    private var imageCache: Cache? = null

    private val streamClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .dns(SafeNetworkGuard.PUBLIC_ONLY_DNS)
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()
    }

    private val imageClient: OkHttpClient by lazy {
        val builder = OkHttpClient.Builder()
            .dns(SafeNetworkGuard.PUBLIC_ONLY_DNS)
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(16, TimeUnit.SECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
        if (cacheDir != null) {
            runCatching {
                val c = Cache(File(cacheDir, "aurune_proxy_img_cache_v2"), 48L * 1024L * 1024L)
                imageCache = c
                builder.cache(c)
            }
        }
        builder.build()
    }

    @Volatile
    var port: Int = 0
        private set

    @Volatile
    private var running = false

    companion object {
        private const val CHROME_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
        private const val QISHUI_UA = "LunaOpenSDK/1.0.10"
        private const val ALLOWED_CORS_ORIGIN = "https://localhost"
        private const val MAX_HEADERS = 64
        private const val MAX_IMAGE_BYTES = 10L * 1024L * 1024L

        private fun generateToken(): String {
            val bytes = ByteArray(32)
            SecureRandom().nextBytes(bytes)
            return bytes.joinToString("") { "%02x".format(it) }
        }
    }

    @Synchronized
    fun start(): Int {
        if (running && port > 0) return port
        val sock = ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"))
        serverSocket = sock
        port = sock.localPort
        running = true
        executor.execute { acceptLoop(sock) }
        return port
    }

    fun getBaseUrl(): String {
        val activePort = start()
        return "http://127.0.0.1:$activePort"
    }

    private fun acceptLoop(sock: ServerSocket) {
        while (running && !sock.isClosed) {
            try {
                val client = sock.accept()
                executor.execute { handleClient(client) }
            } catch (_: Throwable) {
                if (!running) break
            }
        }
    }

    private fun handleClient(socket: Socket) {
        socket.use { s ->
            try {
                s.soTimeout = 15_000
                val reader = BufferedReader(InputStreamReader(s.getInputStream()))
                val out = s.getOutputStream()

                val requestLine = reader.readLine() ?: return
                if (requestLine.length > 8192) {
                    writeError(out, 414, "URI Too Long")
                    return
                }
                val parts = requestLine.split(" ")
                if (parts.size < 2) return
                val method = parts[0].uppercase()
                val rawTarget = parts[1]

                var rangeHeader: String? = null
                var headerToken: String? = null
                var headerCount = 0
                while (true) {
                    val line = reader.readLine() ?: break
                    if (line.isEmpty()) break
                    if (++headerCount > MAX_HEADERS || line.length > 8192) {
                        writeError(out, 431, "Request Header Fields Too Large")
                        return
                    }
                    val colon = line.indexOf(':')
                    if (colon > 0) {
                        val key = line.substring(0, colon).trim().lowercase()
                        val value = line.substring(colon + 1).trim()
                        if (key == "range") rangeHeader = value
                        if (key == "x-aurune-token") headerToken = value
                    }
                }

                if (method == "OPTIONS") {
                    val preflight = StringBuilder()
                        .append("HTTP/1.1 204 No Content\r\n")
                        .append("Access-Control-Allow-Origin: ").append(ALLOWED_CORS_ORIGIN).append("\r\n")
                        .append("Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n")
                        .append("Access-Control-Allow-Headers: Range, Content-Type, X-Aurune-Token\r\n")
                        .append("Access-Control-Max-Age: 86400\r\n")
                        .append("Connection: close\r\n\r\n")
                    out.write(preflight.toString().toByteArray())
                    out.flush()
                    return
                }

                if (method != "GET" && method != "HEAD") {
                    writeError(out, 405, "Method Not Allowed")
                    return
                }

                val qIdx = rawTarget.indexOf('?')
                val path = if (qIdx >= 0) rawTarget.substring(0, qIdx) else rawTarget
                val query = if (qIdx >= 0) rawTarget.substring(qIdx + 1) else ""
                val queryToken = parseQueryParam(query, "token")

                val expectedBytes = sessionToken.toByteArray(Charsets.UTF_8)
                val queryValid = queryToken != null &&
                    MessageDigest.isEqual(queryToken.toByteArray(Charsets.UTF_8), expectedBytes)
                val headerValid = headerToken != null &&
                    MessageDigest.isEqual(headerToken.toByteArray(Charsets.UTF_8), expectedBytes)
                if (!queryValid && !headerValid) {
                    writeError(out, 403, "Forbidden")
                    return
                }

                if (path != "/proxy-audio" && path != "/proxy-image") {
                    writeError(out, 404, "Not Found")
                    return
                }

                val rawUrl = parseQueryParam(query, "url")?.trim().orEmpty()
                val provider = parseQueryParam(query, "provider")?.trim()?.lowercase().orEmpty()
                val parsed = rawUrl.toHttpUrlOrNull()
                if (parsed == null || !SafeNetworkGuard.isPublicHttpsOrHttpUrl(parsed, requireHttps = false)) {
                    writeError(out, 400, "Invalid Target URL")
                    return
                }

                // Upgrade upstream to HTTPS (Android network_security_config enforces HTTPS for non-loopback)
                val targetUrl = if (parsed.scheme == "http") {
                    parsed.newBuilder().scheme("https").build()
                } else {
                    parsed
                }

                if (path == "/proxy-image") {
                    proxyImageUpstream(targetUrl.toString(), targetUrl.host.lowercase(), method == "HEAD", out)
                } else {
                    proxyUpstream(targetUrl.toString(), targetUrl.host.lowercase(), provider, rangeHeader, method == "HEAD", out)
                }
            } catch (_: Throwable) {
                // Client disconnected mid-stream (normal on seek/skip) — ignore cleanly
            }
        }
    }

    private fun proxyImageUpstream(
        url: String,
        host: String,
        headOnly: Boolean,
        out: OutputStream
    ) {
        val reqBuilder = Request.Builder()
            .url(url)
            .header("User-Agent", CHROME_UA)
            .header("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")
        val ref = when {
            host.endsWith("126.net") || host.endsWith("163.com") -> "https://music.163.com/"
            host.endsWith("gtimg.cn") || host.endsWith("qq.com") -> "https://y.qq.com/"
            host.endsWith("kugou.com") -> "https://www.kugou.com/"
            host.endsWith("douyinpic.com") || host.endsWith("byteimg.com") || host.endsWith("ibytedtos.com") -> "https://music.douyin.com/"
            else -> null
        }
        if (ref != null) reqBuilder.header("Referer", ref)
        if (headOnly) reqBuilder.head() else reqBuilder.get()

        var headersSent = false
        try {
            var resp = SafeNetworkGuard.executeWithSafeRedirects(
                client = imageClient,
                initialRequest = reqBuilder.build(),
                maxRedirects = 5,
                followRedirects = true,
                stripCredentialsOnHostChange = true,
                allowHttpsToHttpDowngrade = false
            )
            if (resp.code == 403 && ref != null) {
                resp.close()
                resp = SafeNetworkGuard.executeWithSafeRedirects(
                    client = imageClient,
                    initialRequest = reqBuilder.removeHeader("Referer").build(),
                    maxRedirects = 5,
                    followRedirects = true,
                    stripCredentialsOnHostChange = true,
                    allowHttpsToHttpDowngrade = false
                )
            }
            resp.use { r ->
                if (!r.isSuccessful) {
                    writeError(out, r.code, "Image Upstream Error")
                    return
                }
                val contentLengthLong = r.header("Content-Length")?.trim()?.toLongOrNull()
                if (contentLengthLong != null && contentLengthLong > MAX_IMAGE_BYTES) {
                    writeError(out, 413, "Image Too Large")
                    return
                }
                val rawCt = SafeNetworkGuard.sanitizeHeaderValue(r.header("Content-Type")?.substringBefore(';').orEmpty())
                val contentType = if (rawCt.startsWith("image/")) rawCt else "image/jpeg"
                val statusMsg = SafeNetworkGuard.sanitizeHeaderValue(r.message.ifBlank { "OK" })

                val sb = StringBuilder()
                    .append("HTTP/1.1 ").append(r.code).append(' ').append(statusMsg).append("\r\n")
                    .append("Content-Type: ").append(contentType).append("\r\n")
                    .append("Access-Control-Allow-Origin: ").append(ALLOWED_CORS_ORIGIN).append("\r\n")
                    .append("Cache-Control: public, max-age=86400\r\n")
                    .append("Connection: close\r\n")
                if (contentLengthLong != null && contentLengthLong >= 0) {
                    sb.append("Content-Length: ").append(contentLengthLong).append("\r\n")
                }
                sb.append("\r\n")
                out.write(sb.toString().toByteArray())
                out.flush()
                headersSent = true

                if (headOnly || r.code == 204) return
                val bodyStream = r.body?.byteStream() ?: return
                val buf = ByteArray(32 * 1024)
                var streamed = 0L
                bodyStream.use { input ->
                    while (running) {
                        val read = input.read(buf)
                        if (read <= 0) break
                        streamed += read
                        if (streamed > MAX_IMAGE_BYTES) break
                        out.write(buf, 0, read)
                    }
                    out.flush()
                }
            }
        } catch (_: Throwable) {
            if (!headersSent) {
                runCatching { writeError(out, 502, "Image Proxy Error") }
            }
        }
    }

    private fun proxyUpstream(
        url: String,
        host: String,
        provider: String,
        rangeHeader: String?,
        headOnly: Boolean,
        out: OutputStream
    ) {
        val reqBuilder = Request.Builder().url(url)
        val isQishui = provider == "qishui" || host.endsWith("365yg.com") || host.endsWith("douyinvod.com") || host.endsWith("douyinscdn.com")
        val isNetease = provider == "netease" || host.endsWith("126.net") || host.endsWith("163.com")
        val isQq = provider == "qq" || host.endsWith("qqmusic.qq.com") || host.endsWith("qq.com")
        val isKugou = provider == "kugou" || host.endsWith("kugou.com")

        if (isQishui) {
            // Qishui/365yg CDN strictly rejects non-empty foreign Referer with HTTP 403!
            reqBuilder.header("User-Agent", QISHUI_UA)
            reqBuilder.header("Accept", "*/*")
        } else {
            reqBuilder.header("User-Agent", CHROME_UA)
            reqBuilder.header("Accept", "*/*")
            when {
                isNetease -> reqBuilder.header("Referer", "https://music.163.com/")
                isQq -> reqBuilder.header("Referer", "https://y.qq.com/")
                isKugou -> reqBuilder.header("Referer", "https://www.kugou.com/")
            }
        }

        if (!rangeHeader.isNullOrBlank()) {
            reqBuilder.header("Range", SafeNetworkGuard.sanitizeHeaderValue(rangeHeader))
        }
        if (headOnly) {
            reqBuilder.head()
        } else {
            reqBuilder.get()
        }

        var headersSent = false
        try {
            var resp = SafeNetworkGuard.executeWithSafeRedirects(
                client = streamClient,
                initialRequest = reqBuilder.build(),
                maxRedirects = 5,
                followRedirects = true,
                stripCredentialsOnHostChange = true,
                allowHttpsToHttpDowngrade = false
            )
            // If an upstream CDN rejects Referer with 403, retry once cleanly without Referer
            if (resp.code == 403 && !isQishui) {
                resp.close()
                val retryReq = reqBuilder.removeHeader("Referer").build()
                resp = SafeNetworkGuard.executeWithSafeRedirects(
                    client = streamClient,
                    initialRequest = retryReq,
                    maxRedirects = 5,
                    followRedirects = true,
                    stripCredentialsOnHostChange = true,
                    allowHttpsToHttpDowngrade = false
                )
            }
            resp.use { r ->
                val code = r.code
                val msg = SafeNetworkGuard.sanitizeHeaderValue(
                    r.message.ifBlank { if (code == 206) "Partial Content" else "OK" }
                )
                val rawCt = SafeNetworkGuard.sanitizeHeaderValue(r.header("Content-Type")?.substringBefore(';').orEmpty())
                val contentType = when {
                    rawCt.startsWith("audio/") || rawCt == "application/ogg" || rawCt == "application/octet-stream" -> rawCt
                    isQishui -> "audio/mp4"
                    url.contains(".flac", ignoreCase = true) -> "audio/flac"
                    url.contains(".m4a", ignoreCase = true) -> "audio/mp4"
                    else -> "audio/mpeg"
                }
                val contentLength = r.header("Content-Length")?.let { SafeNetworkGuard.sanitizeHeaderValue(it) }
                val contentRange = r.header("Content-Range")?.let { SafeNetworkGuard.sanitizeHeaderValue(it) }
                val acceptRanges = SafeNetworkGuard.sanitizeHeaderValue(r.header("Accept-Ranges") ?: "bytes")

                val sb = StringBuilder()
                    .append("HTTP/1.1 ").append(code).append(' ').append(msg).append("\r\n")
                    .append("Content-Type: ").append(contentType).append("\r\n")
                    .append("Accept-Ranges: ").append(acceptRanges).append("\r\n")
                    .append("Access-Control-Allow-Origin: ").append(ALLOWED_CORS_ORIGIN).append("\r\n")
                    .append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Type\r\n")
                    .append("Cache-Control: no-store\r\n")
                    .append("Connection: close\r\n")
                if (!contentLength.isNullOrBlank()) {
                    sb.append("Content-Length: ").append(contentLength).append("\r\n")
                }
                if (!contentRange.isNullOrBlank()) {
                    sb.append("Content-Range: ").append(contentRange).append("\r\n")
                }
                sb.append("\r\n")
                out.write(sb.toString().toByteArray())
                out.flush()
                headersSent = true

                if (headOnly || !r.isSuccessful) return

                val bodyStream = r.body?.byteStream() ?: return
                val buf = ByteArray(32 * 1024)
                bodyStream.use { input ->
                    while (running) {
                        val read = input.read(buf)
                        if (read <= 0) break
                        out.write(buf, 0, read)
                    }
                    out.flush()
                }
            }
        } catch (_: Throwable) {
            if (!headersSent) {
                runCatching { writeError(out, 502, "Upstream Stream Error") }
            }
        }
    }

    private fun parseQueryParam(query: String, key: String): String? {
        for (pair in query.split('&')) {
            val eq = pair.indexOf('=')
            if (eq > 0 && pair.substring(0, eq) == key) {
                return URLDecoder.decode(pair.substring(eq + 1), "UTF-8")
            }
        }
        return null
    }

    private fun writeError(out: OutputStream, code: Int, reason: String) {
        val safeReason = SafeNetworkGuard.sanitizeHeaderValue(reason)
        val msg = "HTTP/1.1 $code $safeReason\r\nAccess-Control-Allow-Origin: $ALLOWED_CORS_ORIGIN\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        out.write(msg.toByteArray())
        out.flush()
    }

    fun stop() {
        running = false
        try {
            serverSocket?.close()
        } catch (_: Throwable) {
        }
        serverSocket = null
        runCatching { imageCache?.close() }
        imageCache = null
        executor.shutdownNow()
    }
}
