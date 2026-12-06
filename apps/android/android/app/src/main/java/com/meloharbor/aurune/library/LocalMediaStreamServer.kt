// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

package com.meloharbor.aurune.library

import android.content.Context
import android.net.Uri
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.security.SecureRandom
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Capability-Token Protected Localhost (127.0.0.1) HTTP Range 206 Media Stream Server:
 * - Binds strictly to loopback 127.0.0.1 on an ephemeral port (never exposed on LAN).
 * - Requires random 256-bit per-session capability token (?token= or X-Aurune-Token).
 * - Streams large FLAC/WAV/MP3/M4A/OGG/OPUS tracks directly from Android ContentResolver
 *   with exact HTTP 206 Partial Content support so HTMLAudioElement seeking is instant with zero RAM bloat.
 */
class LocalMediaStreamServer(private val context: Context) {

    val sessionToken: String = generateToken()
    private val uriRegistry = ConcurrentHashMap<String, RegisteredEntry>()
    private val executor = Executors.newCachedThreadPool()
    private var serverSocket: ServerSocket? = null

    @Volatile
    var port: Int = 0
        private set

    @Volatile
    private var running = false

    private data class RegisteredEntry(val uri: Uri, val mimeType: String, val sizeBytes: Long)

    companion object {
        private fun generateToken(): String {
            val bytes = ByteArray(32)
            SecureRandom().nextBytes(bytes)
            return bytes.joinToString("") { "%02x".format(it) }
        }
    }

    @Synchronized
    fun start(): Int {
        if (running && port > 0) return port
        val sock = ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"))
        serverSocket = sock
        port = sock.localPort
        running = true
        executor.execute { acceptLoop(sock) }
        return port
    }

    fun registerTrack(id: String, uri: Uri, mimeType: String, sizeBytes: Long): String {
        val activePort = start()
        uriRegistry[id] = RegisteredEntry(uri, mimeType.ifBlank { "audio/mpeg" }, sizeBytes)
        return "http://127.0.0.1:$activePort/stream/$id?token=$sessionToken"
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
            s.soTimeout = 10_000
            val reader = BufferedReader(InputStreamReader(s.getInputStream()))
            val out = s.getOutputStream()

            val requestLine = reader.readLine() ?: return
            val parts = requestLine.split(" ")
            if (parts.size < 2) return
            val method = parts[0].uppercase()
            val rawTarget = parts[1]

            var rangeHeader: String? = null
            var headerToken: String? = null
            while (true) {
                val line = reader.readLine() ?: break
                if (line.isEmpty()) break
                val colon = line.indexOf(':')
                if (colon > 0) {
                    val key = line.substring(0, colon).trim().lowercase()
                    val value = line.substring(colon + 1).trim()
                    if (key == "range") rangeHeader = value
                    if (key == "x-aurune-token") headerToken = value
                }
            }

            if (method != "GET" && method != "HEAD") {
                writeError(out, 405, "Method Not Allowed")
                return
            }

            val qIdx = rawTarget.indexOf('?')
            val path = if (qIdx >= 0) rawTarget.substring(0, qIdx) else rawTarget
            val query = if (qIdx >= 0) rawTarget.substring(qIdx + 1) else ""
            val queryToken = parseQueryParam(query, "token")

            if (queryToken != sessionToken && headerToken != sessionToken) {
                writeError(out, 403, "Forbidden")
                return
            }

            if (!path.startsWith("/stream/")) {
                writeError(out, 404, "Not Found")
                return
            }

            val id = URLDecoder.decode(path.removePrefix("/stream/"), "UTF-8")
            val entry = uriRegistry[id]
            if (entry == null) {
                writeError(out, 404, "Track Not Registered")
                return
            }

            streamEntry(entry, rangeHeader, method == "HEAD", out)
        }
    }

    private fun streamEntry(entry: RegisteredEntry, rangeHeader: String?, headOnly: Boolean, out: OutputStream) {
        val resolver = context.contentResolver
        val afd = resolver.openAssetFileDescriptor(entry.uri, "r")
        val totalSize = if (afd != null && afd.length > 0) afd.length else entry.sizeBytes
        afd?.close()

        var start = 0L
        var end = if (totalSize > 0) totalSize - 1 else -1L
        var partial = false

        if (!rangeHeader.isNullOrBlank() && rangeHeader.startsWith("bytes=") && totalSize > 0) {
            val spec = rangeHeader.removePrefix("bytes=").split(",")[0].trim()
            val dash = spec.indexOf('-')
            if (dash >= 0) {
                val sStr = spec.substring(0, dash).trim()
                val eStr = spec.substring(dash + 1).trim()
                if (sStr.isNotEmpty()) {
                    start = sStr.toLongOrNull()?.coerceAtLeast(0L) ?: 0L
                    end = eStr.toLongOrNull()?.coerceAtMost(totalSize - 1) ?: (totalSize - 1)
                } else if (eStr.isNotEmpty()) {
                    val suffix = eStr.toLongOrNull() ?: 0L
                    start = (totalSize - suffix).coerceAtLeast(0L)
                    end = totalSize - 1
                }
                if (start > end || start >= totalSize) {
                    val headers = "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */$totalSize\r\nConnection: close\r\n\r\n"
                    out.write(headers.toByteArray())
                    out.flush()
                    return
                }
                partial = true
            }
        }

        val contentLength = if (end >= start && totalSize > 0) (end - start + 1) else -1L
        val statusLine = if (partial) "HTTP/1.1 206 Partial Content" else "HTTP/1.1 200 OK"
        val sb = StringBuilder()
            .append(statusLine).append("\r\n")
            .append("Content-Type: ").append(entry.mimeType).append("\r\n")
            .append("Accept-Ranges: bytes\r\n")
            .append("Access-Control-Allow-Origin: https://localhost\r\n")
            .append("Cache-Control: no-store\r\n")
            .append("Connection: close\r\n")
        if (contentLength >= 0) {
            sb.append("Content-Length: ").append(contentLength).append("\r\n")
        }
        if (partial && totalSize > 0) {
            sb.append("Content-Range: bytes ").append(start).append('-').append(end).append('/').append(totalSize).append("\r\n")
        }
        sb.append("\r\n")
        out.write(sb.toString().toByteArray())
        out.flush()
        if (headOnly) return

        resolver.openInputStream(entry.uri)?.use { input ->
            if (start > 0) {
                var skipped = 0L
                while (skipped < start) {
                    val step = input.skip(start - skipped)
                    if (step <= 0) break
                    skipped += step
                }
            }
            val buf = ByteArray(64 * 1024)
            var remaining = if (contentLength >= 0) contentLength else Long.MAX_VALUE
            while (remaining > 0) {
                val toRead = minOf(buf.size.toLong(), remaining).toInt()
                val read = input.read(buf, 0, toRead)
                if (read <= 0) break
                out.write(buf, 0, read)
                if (contentLength >= 0) remaining -= read
            }
            out.flush()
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
        val msg = "HTTP/1.1 $code $reason\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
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
        executor.shutdownNow()
    }
}
