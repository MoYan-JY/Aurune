// SPDX-License-Identifier: GPL-3.0-only

package com.meloharbor.aurune.library

import android.content.ContentUris
import android.content.Context
import android.net.Uri
import android.provider.MediaStore
import java.io.BufferedReader
import java.io.FileInputStream
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.MessageDigest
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
    private val executor = Executors.newFixedThreadPool(12)
    private var serverSocket: ServerSocket? = null

    @Volatile
    var port: Int = 0
        private set

    @Volatile
    private var running = false

    private data class RegisteredEntry(val uri: Uri, val mimeType: String, val sizeBytes: Long)

    companion object {
        private const val MAX_HEADERS = 64
        private val SAFE_AUDIO_MIME_RE = Regex("^audio/[a-z0-9.+_-]{1,64}$")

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
        val normalizedMime = normalizeMimeType(mimeType, uri.toString())
        uriRegistry[id] = RegisteredEntry(uri, normalizedMime, sizeBytes)
        val encodedId = URLEncoder.encode(id, "UTF-8")
        return "http://127.0.0.1:$activePort/stream/$encodedId?token=$sessionToken"
    }

    private fun normalizeMimeType(mimeType: String, hint: String): String {
        val m = mimeType.replace("\r", "").replace("\n", "").substringBefore(';').trim().lowercase()
        val h = hint.lowercase()
        return when {
            m == "audio/x-flac" || m == "application/x-flac" || h.endsWith(".flac") -> "audio/flac"
            m == "audio/x-wav" || h.endsWith(".wav") -> "audio/wav"
            m == "audio/x-m4a" || h.endsWith(".m4a") -> "audio/mp4"
            h.endsWith(".mp3") -> "audio/mpeg"
            h.endsWith(".ogg") -> "audio/ogg"
            h.endsWith(".opus") -> "audio/opus"
            SAFE_AUDIO_MIME_RE.matches(m) -> m
            else -> "audio/mpeg"
        }
    }

    private fun acceptLoop(sock: ServerSocket) {
        while (running && !sock.isClosed) {
            try {
                val client = sock.accept()
                executor.execute {
                    try {
                        handleClient(client)
                    } catch (_: Throwable) {
                        // Client disconnected mid-stream (normal on Range probe / seek / track switch)
                    }
                }
            } catch (_: Throwable) {
                if (!running) break
            }
        }
    }

    private fun handleClient(socket: Socket) {
        socket.use { s ->
            try {
                s.soTimeout = 10_000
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
                    val headers = StringBuilder()
                        .append("HTTP/1.1 204 No Content\r\n")
                        .append("Access-Control-Allow-Origin: https://localhost\r\n")
                        .append("Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n")
                        .append("Access-Control-Allow-Headers: Range, X-Aurune-Token\r\n")
                        .append("Access-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length, Content-Type\r\n")
                        .append("Access-Control-Max-Age: 86400\r\n")
                        .append("Connection: close\r\n\r\n")
                    out.write(headers.toString().toByteArray())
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
                val queryValid = queryToken != null && MessageDigest.isEqual(queryToken.toByteArray(Charsets.UTF_8), expectedBytes)
                val headerValid = headerToken != null && MessageDigest.isEqual(headerToken.toByteArray(Charsets.UTF_8), expectedBytes)
                if (!queryValid && !headerValid) {
                    writeError(out, 403, "Forbidden")
                    return
                }

                if (!path.startsWith("/stream/")) {
                    writeError(out, 404, "Not Found")
                    return
                }

                val id = URLDecoder.decode(path.removePrefix("/stream/"), "UTF-8")
                var entry = uriRegistry[id]
                if (entry == null) {
                    // Lazy recovery for numeric MediaStore IDs after app restart
                    val numericId = id.toLongOrNull()
                    if (numericId != null && numericId > 0) {
                        val uri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, numericId)
                        val mime = normalizeMimeType(context.contentResolver.getType(uri) ?: "audio/mpeg", uri.toString())
                        entry = RegisteredEntry(uri, mime, -1L)
                        uriRegistry[id] = entry
                    }
                }
                if (entry == null) {
                    writeError(out, 404, "Track Not Registered")
                    return
                }

                streamEntry(entry, rangeHeader, method == "HEAD", out)
            } catch (_: Throwable) {
                // Normal on Chromium HTMLAudioElement Range-206 probe abort, seek, or track switch
            }
        }
    }

    private fun streamEntry(entry: RegisteredEntry, rangeHeader: String?, headOnly: Boolean, out: OutputStream) {
        val resolver = context.contentResolver
        val afd = try {
            resolver.openAssetFileDescriptor(entry.uri, "r")
        } catch (_: SecurityException) {
            writeError(out, 403, "Permission Denied")
            return
        } catch (_: java.io.FileNotFoundException) {
            writeError(out, 404, "File Not Found")
            return
        } catch (_: Throwable) {
            writeError(out, 404, "Cannot Open Media")
            return
        }
        try {
        val totalSize = if (afd != null && afd.length > 0) afd.length else entry.sizeBytes
        val useAfdStream = afd != null

        var start = 0L
        var end = if (totalSize > 0) totalSize - 1 else -1L
        var partial = false

        if (!rangeHeader.isNullOrBlank() && rangeHeader.startsWith("bytes=") && totalSize > 0) {
            val spec = rangeHeader.removePrefix("bytes=").split(",")[0].trim()
            val dash = spec.indexOf('-')
            if (dash >= 0) {
                val sStr = spec.substring(0, dash).trim()
                val eStr = spec.substring(dash + 1).trim()
                var validRange = false
                if (sStr.isNotEmpty()) {
                    val parsedStart = sStr.toLongOrNull()
                    if (parsedStart != null && parsedStart >= 0L) {
                        start = parsedStart
                        end = if (eStr.isEmpty()) {
                            totalSize - 1
                        } else {
                            eStr.toLongOrNull()?.coerceAtMost(totalSize - 1) ?: -1L
                        }
                        validRange = end >= 0L
                    }
                } else if (eStr.isNotEmpty()) {
                    val suffix = eStr.toLongOrNull()
                    if (suffix != null && suffix > 0L) {
                        start = (totalSize - suffix).coerceAtLeast(0L)
                        end = totalSize - 1
                        validRange = true
                    }
                }
                if (validRange) {
                    if (start > end || start >= totalSize) {
                        afd?.close()
                        val headers = "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */$totalSize\r\nConnection: close\r\n\r\n"
                        out.write(headers.toByteArray())
                        out.flush()
                        return
                    }
                    partial = true
                }
            }
        }

        val contentLength = if (end >= start && totalSize > 0) (end - start + 1) else -1L
        val statusLine = if (partial) "HTTP/1.1 206 Partial Content" else "HTTP/1.1 200 OK"
        val sb = StringBuilder()
            .append(statusLine).append("\r\n")
            .append("Content-Type: ").append(entry.mimeType).append("\r\n")
            .append("Accept-Ranges: ").append(if (totalSize > 0) "bytes" else "none").append("\r\n")
            .append("Access-Control-Allow-Origin: https://localhost\r\n")
            .append("Access-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length, Content-Type\r\n")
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
        if (headOnly) {
            afd?.close()
            return
        }

        // Reuse the already-opened AssetFileDescriptor with O(1) FileChannel seeking (zero double-open!)
        if (useAfdStream && afd != null) {
            afd.use { fd ->
                FileInputStream(fd.fileDescriptor).use { fis ->
                    val baseOffset = fd.startOffset.coerceAtLeast(0L)
                    val targetPos = baseOffset + start
                    if (targetPos > 0) {
                        runCatching { fis.channel.position(targetPos) }.onFailure {
                            var skipped = 0L
                            while (skipped < targetPos) {
                                val step = fis.skip(targetPos - skipped)
                                if (step <= 0) break
                                skipped += step
                            }
                        }
                    }
                    val buf = ByteArray(64 * 1024)
                    var remaining = if (contentLength >= 0) contentLength else Long.MAX_VALUE
                    while (remaining > 0) {
                        val toRead = minOf(buf.size.toLong(), remaining).toInt()
                        val read = fis.read(buf, 0, toRead)
                        if (read <= 0) break
                        out.write(buf, 0, read)
                        if (contentLength >= 0) remaining -= read
                    }
                    out.flush()
                }
            }
            return
        }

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
        } finally {
            runCatching { afd?.close() }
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
