// SPDX-License-Identifier: GPL-3.0-only

package com.meloharbor.aurune.network

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.UnknownHostException

/**
 * Centralized SSRF, DNS-rebinding, redirect-credential-leakage, and bounded-I/O guard
 * for Aurune's native Android HTTP clients (`AuruneNetVaultPlugin`, `LocalAudioProxyServer`,
 * and `IsolatedAuthDialog`).
 */
object SafeNetworkGuard {

    val PUBLIC_ONLY_DNS: Dns = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            val trimmed = hostname.trim().trimEnd('.').lowercase()
            if (trimmed.isEmpty() || trimmed == "localhost" || trimmed.endsWith(".localhost")) {
                throw UnknownHostException("Blocked loopback host: $hostname")
            }
            val addrs = Dns.SYSTEM.lookup(hostname)
            if (addrs.isEmpty()) {
                throw UnknownHostException("Empty DNS result for $hostname")
            }
            for (addr in addrs) {
                if (isBlockedAddress(addr)) {
                    throw UnknownHostException("Blocked private/loopback IP for $hostname")
                }
            }
            return addrs
        }
    }

    /**
     * Checks whether the device currently has an active VPN / TUN network transport
     * (e.g. Clash / Mihomo / sing-box / v2rayNG TUN mode).
     */
    fun isVpnTransportActive(context: Context?): Boolean {
        if (context == null) return false
        return runCatching {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return@runCatching false
            val active = cm.activeNetwork
            if (active != null && cm.getNetworkCapabilities(active)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true) {
                return@runCatching true
            }
            @Suppress("DEPRECATION")
            cm.allNetworks.any { net ->
                cm.getNetworkCapabilities(net)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true
            }
        }.getOrDefault(false)
    }

    /**
     * Checks if an address is a legitimate proxy/VPN Fake-IP range (`198.18.0.0/15`, `fc00::/7`, `100.64.0.0/10`)
     * used by Clash/Mihomo/sing-box/Tailscale when TRANSPORT_VPN is active.
     */
    fun isVpnFakeIpAddress(addr: InetAddress): Boolean {
        val raw = addr.address
        fun isIpv4Fake(b0: Int, b1: Int): Boolean {
            if (b0 == 198 && (b1 == 18 || b1 == 19)) return true
            if (b0 == 100 && b1 in 64..127) return true
            return false
        }
        if (addr is Inet4Address && raw.size == 4) {
            return isIpv4Fake(raw[0].toInt() and 0xFF, raw[1].toInt() and 0xFF)
        }
        if (addr is Inet6Address && raw.size == 16) {
            // IPv4-mapped IPv6 ::ffff:198.18.x.x / ::ffff:100.64.x.x
            val isV4Mapped = (0 until 10).all { raw[it].toInt() == 0 } &&
                (raw[10].toInt() and 0xFF) == 0xFF &&
                (raw[11].toInt() and 0xFF) == 0xFF
            if (isV4Mapped) {
                return isIpv4Fake(raw[12].toInt() and 0xFF, raw[13].toInt() and 0xFF)
            }
            val b0 = raw[0].toInt() and 0xFF
            // RFC 4193 ULA / Clash & sing-box default IPv6 Fake-IP fc00::/7
            return (b0 and 0xFE) == 0xFC
        }
        return false
    }

    fun isPureLoopbackOrUnspecified(addr: InetAddress): Boolean {
        if (addr.isLoopbackAddress || addr.isAnyLocalAddress || addr.isMulticastAddress) return true
        val raw = addr.address
        if (addr is Inet4Address && raw.size == 4) {
            val b0 = raw[0].toInt() and 0xFF
            return b0 == 0 || b0 == 127 || b0 >= 224
        }
        if (addr is Inet6Address && raw.size == 16) {
            return raw.all { it.toInt() == 0 }
        }
        return false
    }

    /**
     * Updater-hardened smart DNS resolver:
     * - ALWAYS blocks localhost / pure loopback (`127.0.0.0/8`, `::1`, `0.0.0.0`)
     * - Under active Android VPN (`TRANSPORT_VPN`), permits proxy Fake-IP ranges (`198.18.0.0/15`,
     *   `fc00::/7`, `100.64.0.0/10`) so Clash/sing-box IPv6 Fake-IP NEVER fails with false SSRF errors
     * - Outside VPN, FILTERS out private/polluted records while preserving valid public IPs (instead
     *   of killing the entire hostname if one record is polluted), and orders IPv4 ahead of IPv6 to
     *   avoid Chinese home-router IPv6 blackhole timeouts!
     */
    fun createUpdaterDns(context: Context?): Dns = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            val trimmed = hostname.trim().trimEnd('.').lowercase()
            if (trimmed.isEmpty() || trimmed == "localhost" || trimmed.endsWith(".localhost")) {
                throw UnknownHostException("Blocked loopback host: $hostname")
            }
            val rawAddrs = Dns.SYSTEM.lookup(hostname)
            if (rawAddrs.isEmpty()) {
                throw UnknownHostException("DNS 无解析结果: $hostname")
            }
            val vpnActive = isVpnTransportActive(context)
            val filtered = rawAddrs.filter { addr ->
                if (isPureLoopbackOrUnspecified(addr)) {
                    false
                } else if (vpnActive && isVpnFakeIpAddress(addr)) {
                    true
                } else {
                    !isBlockedAddress(addr)
                }
            }
            if (filtered.isEmpty()) {
                throw UnknownHostException("DNS 解析命中拦截/污染地址: $hostname")
            }
            // Prefer IPv4 first to avoid China home-router IPv6 blackhole connect stalls
            return filtered.sortedBy { if (it is Inet4Address) 0 else 1 }
        }
    }

    fun isBlockedAddress(addr: InetAddress): Boolean {
        if (addr.isLoopbackAddress ||
            addr.isAnyLocalAddress ||
            addr.isLinkLocalAddress ||
            addr.isSiteLocalAddress ||
            addr.isMulticastAddress
        ) {
            return true
        }
        val raw = addr.address
        if (addr is Inet4Address && raw.size == 4) {
            return isBlockedIpv4Bytes(raw[0].toInt() and 0xFF, raw[1].toInt() and 0xFF)
        }
        if (addr is Inet6Address && raw.size == 16) {
            // IPv4-mapped IPv6 ::ffff:a.b.c.d
            val isV4Mapped = (0 until 10).all { raw[it].toInt() == 0 } &&
                (raw[10].toInt() and 0xFF) == 0xFF &&
                (raw[11].toInt() and 0xFF) == 0xFF
            if (isV4Mapped) {
                return isBlockedIpv4Bytes(raw[12].toInt() and 0xFF, raw[13].toInt() and 0xFF)
            }
            val b0 = raw[0].toInt() and 0xFF
            val b1 = raw[1].toInt() and 0xFF
            // IPv6 Unique Local Address fc00::/7
            if ((b0 and 0xFE) == 0xFC) return true
            // IPv6 link-local fe80::/10
            if (b0 == 0xFE && (b1 and 0xC0) == 0x80) return true
            // Unspecified ::
            if (raw.all { it.toInt() == 0 }) return true
        }
        return false
    }

    private fun isBlockedIpv4Bytes(b0: Int, b1: Int): Boolean {
        if (b0 == 0 || b0 == 10 || b0 == 127) return true
        if (b0 == 169 && b1 == 254) return true
        if (b0 == 172 && b1 in 16..31) return true
        if (b0 == 192 && b1 == 168) return true
        // CGNAT 100.64.0.0/10
        if (b0 == 100 && b1 in 64..127) return true
        // Multicast / reserved >= 224.0.0.0
        if (b0 >= 224) return true
        return false
    }

    fun isBlockedHostLiteral(host: String): Boolean {
        val h = host.trim().trimEnd('.').removeSurrounding("[", "]").lowercase()
        if (h.isEmpty() || h == "localhost" || h.endsWith(".localhost") || h == "::1" || h == "::" || h == "0.0.0.0") {
            return true
        }
        // Quick IPv4 literal check without triggering DNS
        val parts = h.split('.')
        if (parts.size == 4 && parts.all { it.toIntOrNull() in 0..255 }) {
            return isBlockedIpv4Bytes(parts[0].toInt(), parts[1].toInt())
        }
        if (h.contains(':')) {
            // IPv6 literal check
            return runCatching { isBlockedAddress(InetAddress.getByName(h)) }.getOrDefault(true)
        }
        return false
    }

    fun isPublicHttpsOrHttpUrl(url: HttpUrl, requireHttps: Boolean = true): Boolean {
        val scheme = url.scheme.lowercase()
        if (requireHttps && scheme != "https") return false
        if (!requireHttps && scheme != "https" && scheme != "http") return false
        if (url.username.isNotEmpty() || url.password.isNotEmpty()) return false
        return !isBlockedHostLiteral(url.host)
    }

    fun sanitizeHeaderValue(raw: String): String {
        return raw.replace("\r", "").replace("\n", "").trim()
    }

    /**
     * Executes an OkHttp request with manual redirect handling:
     * - Prevents HTTPS -> HTTP downgrade
     * - Re-validates every redirect target against private/loopback hosts (and SafePublicDns on connect)
     * - Strips Cookie / Authorization / Proxy-Authorization when redirecting across hosts or schemes
     */
    @Throws(IOException::class)
    fun executeWithSafeRedirects(
        client: OkHttpClient,
        initialRequest: Request,
        maxRedirects: Int = 5,
        followRedirects: Boolean = true,
        stripCredentialsOnHostChange: Boolean = true,
        allowHttpsToHttpDowngrade: Boolean = false,
        onCallCreated: ((okhttp3.Call) -> Unit)? = null
    ): Response {
        var currentReq = initialRequest
        var hops = 0
        while (true) {
            val call = client.newCall(currentReq)
            onCallCreated?.invoke(call)
            val resp = call.execute()
            if (!followRedirects || !isRedirectCode(resp.code)) {
                return resp
            }
            val location = resp.header("Location")?.trim()
            if (location.isNullOrEmpty() || hops >= maxRedirects) {
                return resp
            }
            val nextUrl = currentReq.url.resolve(location)
            if (nextUrl == null) {
                resp.close()
                throw IOException("Invalid redirect Location URL")
            }
            if (!allowHttpsToHttpDowngrade && currentReq.url.isHttps && !nextUrl.isHttps) {
                resp.close()
                throw IOException("Blocked HTTPS-to-HTTP redirect downgrade")
            }
            if (!isPublicHttpsOrHttpUrl(nextUrl, requireHttps = !allowHttpsToHttpDowngrade && currentReq.url.isHttps)) {
                resp.close()
                throw IOException("Blocked redirect to disallowed or private host: ${nextUrl.host}")
            }

            val code = resp.code
            resp.close()

            val nextBuilder = currentReq.newBuilder().url(nextUrl)
            val hostOrSchemeChanged =
                !currentReq.url.host.equals(nextUrl.host, ignoreCase = true) ||
                    !currentReq.url.scheme.equals(nextUrl.scheme, ignoreCase = true) ||
                    currentReq.url.port != nextUrl.port
            if (stripCredentialsOnHostChange && hostOrSchemeChanged) {
                nextBuilder.removeHeader("Cookie")
                nextBuilder.removeHeader("Authorization")
                nextBuilder.removeHeader("Proxy-Authorization")
            }
            if (code == 303 || ((code == 301 || code == 302) && currentReq.method == "POST")) {
                nextBuilder.method("GET", null)
                nextBuilder.removeHeader("Content-Length")
                nextBuilder.removeHeader("Content-Type")
                nextBuilder.removeHeader("Transfer-Encoding")
            }
            currentReq = nextBuilder.build()
            hops++
        }
    }

    private fun isRedirectCode(code: Int): Boolean {
        return code == 301 || code == 302 || code == 303 || code == 307 || code == 308
    }

    /**
     * Reads at most `maxBytes` from `stream` into memory.
     * Returns `null` immediately (without allocating the full response) if stream exceeds `maxBytes`.
     */
    fun readBoundedBytes(stream: InputStream, maxBytes: Int): ByteArray? {
        val out = ByteArrayOutputStream(minOf(maxBytes, 64 * 1024))
        val buf = ByteArray(16 * 1024)
        var total = 0
        while (true) {
            val n = stream.read(buf)
            if (n <= 0) break
            total += n
            if (total > maxBytes) return null
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    /**
     * Strict allowlist of host suffixes permitted inside `IsolatedAuthDialog` for the 4 music platforms.
     */
    private val ALLOWED_AUTH_HOST_SUFFIXES = listOf(
        "163.com",
        "126.net",
        "126.com",
        "netease.com",
        "qq.com",
        "gtimg.cn",
        "qlogo.cn",
        "kugou.com",
        "douyin.com",
        "snssdk.com",
        "bytedance.com",
        "byteimg.com",
        "ibytedtos.com",
        "douyinpic.com",
        "toutiao.com",
        "amemv.com",
        "qishui.com",
        "luna.com"
    )

    fun isAllowedAuthHost(host: String): Boolean {
        val h = host.trim().trimEnd('.').lowercase()
        if (h.isEmpty() || isBlockedHostLiteral(h)) return false
        return ALLOWED_AUTH_HOST_SUFFIXES.any { suffix -> h == suffix || h.endsWith(".$suffix") }
    }

    fun webOriginsForProvider(provider: String): List<String> {
        return when (provider.trim().lowercase()) {
            "netease" -> listOf("https://music.163.com", "https://y.music.163.com", "https://interface.music.163.com")
            "qq" -> listOf("https://y.qq.com", "https://c.y.qq.com", "https://u.y.qq.com", "https://xui.ptlogin2.qq.com", "https://ssl.ptlogin2.qq.com")
            "kugou" -> listOf("https://www.kugou.com", "https://m.kugou.com", "https://login.user.kugou.com")
            "qishui" -> listOf("https://music.douyin.com", "https://www.douyin.com", "https://sso.douyin.com")
            else -> emptyList()
        }
    }

    fun cookieUrlsForProvider(provider: String): List<String> {
        return when (provider.trim().lowercase()) {
            "netease" -> listOf("https://music.163.com", "https://163.com", "https://interface.music.163.com")
            "qq" -> listOf("https://y.qq.com", "https://qq.com", "https://ptlogin2.qq.com")
            "kugou" -> listOf("https://www.kugou.com", "https://kugou.com", "https://m.kugou.com")
            "qishui" -> listOf("https://music.douyin.com", "https://douyin.com", "https://www.douyin.com")
            else -> emptyList()
        }
    }
}
