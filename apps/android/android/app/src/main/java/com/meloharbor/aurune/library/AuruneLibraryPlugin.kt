// SPDX-License-Identifier: GPL-3.0-only

package com.meloharbor.aurune.library

import android.Manifest
import android.app.Activity
import android.content.ContentUris
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.provider.OpenableColumns
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.File
import java.util.concurrent.Executors

/**
 * AuruneLibraryPlugin:
 * - Android 10–15 compatible audio permission (READ_MEDIA_AUDIO on API 33+, READ_EXTERNAL_STORAGE on API 26–32).
 * - Full-disk MediaStore scan on background IO executor + sibling .lrc/.ttml/.vtt lyric auto-discovery.
 * - Capability-token protected 127.0.0.1 HTTP Range 206 streaming bridge.
 * - SAF ACTION_OPEN_DOCUMENT multi-file fallback with persistable URI permissions.
 */
@CapacitorPlugin(
    name = "AuruneLibrary",
    permissions = [
        Permission(strings = [Manifest.permission.READ_MEDIA_AUDIO], alias = "audio33"),
        Permission(strings = [Manifest.permission.READ_EXTERNAL_STORAGE], alias = "audioLegacy")
    ]
)
class AuruneLibraryPlugin : Plugin() {

    private lateinit var streamServer: LocalMediaStreamServer
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val supportedExtensions = setOf("flac", "wav", "mp3", "m4a", "ogg", "opus", "aac", "alac")
    private val encryptedSuffixes = listOf(
        ".kgm.flac", ".kgm", ".kgma", ".vpr",
        ".qmcflac", ".qmc0", ".qmc3", ".qmcogg", ".mflac", ".mgg", ".mflac0", ".mgg1",
        ".ncm", ".kwm", ".bkcflac", ".tm0", ".tm3"
    )
    private val ignoredPathKeywords = listOf(
        "/ringtone", "/ringtones", "/kugouring", "/notifications", "/alarms",
        "/callrecord", "/recordings", "/soundrecorder", "/voice", "铃声多多"
    )

    private fun isEncryptedDrmFile(displayName: String): Boolean {
        val lower = displayName.trim().lowercase()
        return encryptedSuffixes.any { lower.endsWith(it) }
    }

    private fun isIgnoredNonMusicPath(pathHint: String, displayName: String, durationMs: Long): Boolean {
        val lowerPath = "${pathHint}/${displayName}".lowercase()
        if (ignoredPathKeywords.any { lowerPath.contains(it) }) return true
        // Skip ultra-short notification/ringtone clips (< 45s) unless clearly inside a real music folder and >= 25s
        if (durationMs in 1..24_999L) return true
        if (durationMs in 1..44_999L && (lowerPath.contains("ring") || lowerPath.contains("notif") || lowerPath.contains("alarm"))) {
            return true
        }
        return false
    }

    private fun sanitizeMetaTag(raw: String?, fallback: String): String {
        val trimmed = raw?.trim() ?: ""
        if (trimmed.isEmpty() || trimmed.equals("<unknown>", ignoreCase = true) || trimmed.equals("unknown", ignoreCase = true)) {
            return fallback
        }
        return trimmed
    }

    private fun parseTitleArtistFromFileName(rawTitle: String, rawArtist: String, displayName: String): Pair<String, String> {
        val cleanArtist = sanitizeMetaTag(rawArtist, "")
        val baseName = displayName.substringBeforeLast('.').trim()
        val cleanTitle = sanitizeMetaTag(rawTitle, baseName.ifEmpty { "未知曲目" })
        if (cleanArtist.isNotEmpty()) {
            return Pair(cleanTitle, cleanArtist)
        }
        // Parse common "Artist - Title" or "Artist-Title" Chinese filename conventions when ID3 artist is <unknown>
        val source = if (cleanTitle.contains(" - ") || cleanTitle.contains("-")) cleanTitle else baseName
        val sep = when {
            source.contains(" - ") -> " - "
            source.contains(" -- ") -> " -- "
            source.contains("-") && source.indexOf('-') in 1 until (source.length - 1) -> "-"
            else -> null
        }
        if (sep != null) {
            val idx = source.indexOf(sep)
            val left = source.substring(0, idx).trim()
            val right = source.substring(idx + sep.length).trim()
            if (left.isNotEmpty() && right.isNotEmpty() && left.length <= 28) {
                return Pair(right, left)
            }
        }
        return Pair(cleanTitle, "未知歌手")
    }

    override fun load() {
        super.load()
        streamServer = LocalMediaStreamServer(context)
    }

    override fun handleOnDestroy() {
        if (::streamServer.isInitialized) {
            runCatching { streamServer.stop() }
        }
        ioExecutor.shutdownNow()
        super.handleOnDestroy()
    }

    private fun requiredPermission(): String =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Manifest.permission.READ_MEDIA_AUDIO
        } else {
            Manifest.permission.READ_EXTERNAL_STORAGE
        }

    private fun requiredAlias(): String =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) "audio33" else "audioLegacy"

    private fun hasAudioPermission(): Boolean =
        ContextCompat.checkSelfPermission(context, requiredPermission()) == PackageManager.PERMISSION_GRANTED

    @PluginMethod
    fun requestAudioPermission(call: PluginCall) {
        if (hasAudioPermission()) {
            call.resolve(JSObject().put("granted", true))
            return
        }
        try {
            requestPermissionForAlias(requiredAlias(), call, "onAudioPermissionResult")
        } catch (_: Throwable) {
            call.resolve(JSObject().put("granted", false))
        }
    }

    @PermissionCallback
    fun onAudioPermissionResult(call: PluginCall) {
        val granted = runCatching {
            getPermissionState(requiredAlias()) == PermissionState.GRANTED || hasAudioPermission()
        }.getOrDefault(false)
        call.resolve(JSObject().put("granted", granted))
    }

    @PluginMethod
    fun scanMediaStore(call: PluginCall) {
        if (!hasAudioPermission()) {
            call.resolve(JSObject().put("tracks", JSArray()))
            return
        }

        ioExecutor.execute {
            val tracks = JSArray()
            try {
                val projection = mutableListOf(
                    MediaStore.Audio.Media._ID,
                    MediaStore.Audio.Media.TITLE,
                    MediaStore.Audio.Media.ARTIST,
                    MediaStore.Audio.Media.ALBUM,
                    MediaStore.Audio.Media.DURATION,
                    MediaStore.Audio.Media.MIME_TYPE,
                    MediaStore.Audio.Media.SIZE,
                    MediaStore.Audio.Media.DISPLAY_NAME,
                    MediaStore.Audio.Media.DATA
                )
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    projection.add(MediaStore.Audio.Media.RELATIVE_PATH)
                }

                val selection = "${MediaStore.Audio.Media.IS_MUSIC} != 0 OR ${MediaStore.Audio.Media.DURATION} >= 15000"
                val sortOrder = "${MediaStore.Audio.Media.DATE_ADDED} DESC"

                context.contentResolver.query(
                    MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
                    projection.toTypedArray(),
                    selection,
                    null,
                    sortOrder
                )?.use { cursor ->
                    val idIdx = cursor.getColumnIndex(MediaStore.Audio.Media._ID)
                    if (idIdx < 0) return@use
                    val titleIdx = cursor.getColumnIndex(MediaStore.Audio.Media.TITLE)
                    val artistIdx = cursor.getColumnIndex(MediaStore.Audio.Media.ARTIST)
                    val albumIdx = cursor.getColumnIndex(MediaStore.Audio.Media.ALBUM)
                    val durIdx = cursor.getColumnIndex(MediaStore.Audio.Media.DURATION)
                    val mimeIdx = cursor.getColumnIndex(MediaStore.Audio.Media.MIME_TYPE)
                    val sizeIdx = cursor.getColumnIndex(MediaStore.Audio.Media.SIZE)
                    val nameIdx = cursor.getColumnIndex(MediaStore.Audio.Media.DISPLAY_NAME)
                    val dataIdx = cursor.getColumnIndex(MediaStore.Audio.Media.DATA)
                    val relIdx = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        cursor.getColumnIndex(MediaStore.Audio.Media.RELATIVE_PATH)
                    } else -1

                    while (cursor.moveToNext()) {
                        val id = cursor.getLong(idIdx)
                        val displayName = if (nameIdx >= 0 && !cursor.isNull(nameIdx)) cursor.getString(nameIdx) ?: "" else ""
                        if (isEncryptedDrmFile(displayName)) continue
                        val ext = displayName.substringAfterLast('.', "").lowercase()
                        if (ext.isNotEmpty() && ext !in supportedExtensions) continue

                        val durationMs = if (durIdx >= 0 && !cursor.isNull(durIdx)) cursor.getLong(durIdx) else 0L
                        val sizeBytes = if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) cursor.getLong(sizeIdx) else 0L
                        val dataPath = if (dataIdx >= 0 && !cursor.isNull(dataIdx)) cursor.getString(dataIdx) else null
                        val relPath = if (relIdx >= 0 && !cursor.isNull(relIdx)) (cursor.getString(relIdx) ?: "") else ""
                        if (isIgnoredNonMusicPath(dataPath ?: relPath, displayName, durationMs)) continue

                        val rawMime = if (mimeIdx >= 0 && !cursor.isNull(mimeIdx)) cursor.getString(mimeIdx) ?: "" else ""
                        val mime = when {
                            ext == "flac" -> "audio/flac"
                            ext == "wav" -> "audio/wav"
                            ext == "m4a" -> "audio/mp4"
                            ext == "mp3" -> "audio/mpeg"
                            ext == "ogg" -> "audio/ogg"
                            ext == "opus" -> "audio/opus"
                            rawMime.startsWith("audio/") -> rawMime
                            else -> "audio/mpeg"
                        }
                        val contentUri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id)
                        val streamUrl = streamServer.registerTrack(id.toString(), contentUri, mime, sizeBytes)

                        val siblingLyric = findSiblingLyric(dataPath)
                        val rawTitle = if (titleIdx >= 0 && !cursor.isNull(titleIdx)) cursor.getString(titleIdx) ?: "" else ""
                        val rawArtist = if (artistIdx >= 0 && !cursor.isNull(artistIdx)) cursor.getString(artistIdx) ?: "" else ""
                        val rawAlbum = if (albumIdx >= 0 && !cursor.isNull(albumIdx)) cursor.getString(albumIdx) else null
                        val (parsedTitle, parsedArtist) = parseTitleArtistFromFileName(rawTitle, rawArtist, displayName)
                        val cleanAlbum = sanitizeMetaTag(rawAlbum, "手机本地曲库")

                        val obj = JSObject()
                            .put("mediaStoreId", id.toString())
                            .put("title", parsedTitle)
                            .put("artist", parsedArtist)
                            .put("album", cleanAlbum)
                            .put("durationMs", durationMs)
                            .put("mimeType", mime)
                            .put("sizeBytes", sizeBytes)
                            .put("contentUri", contentUri.toString())
                            .put("streamUrl", streamUrl)
                            .put("relativePath", if (relPath.isNotBlank()) "$relPath$displayName" else displayName)
                        if (siblingLyric != null) {
                            obj.put("lyricContent", siblingLyric)
                        }
                        tracks.put(obj)
                    }
                }
            } catch (_: Throwable) {
                // Return partial/empty results cleanly without crashing Capacitor plugin thread
            }
            call.resolve(JSObject().put("tracks", tracks))
        }
    }

    private fun findSiblingLyric(audioPath: String?): String? {
        if (audioPath.isNullOrBlank()) return null
        val audioFile = File(audioPath)
        val parent = audioFile.parentFile ?: return null
        val base = audioFile.nameWithoutExtension
        for (ext in listOf("krc", "qrc", "yrc", "lrc", "ttml", "vtt")) {
            val candidate = File(parent, "$base.$ext")
            if (candidate.exists() && candidate.isFile && candidate.canRead() && candidate.length() <= 512 * 1024) {
                return runCatching {
                    if (ext == "krc") {
                        // Preserve binary krc1 bytes as base64 data prefix or UTF-8 if plain text
                        val bytes = candidate.readBytes()
                        if (bytes.size >= 4 && bytes[0] == 'k'.code.toByte() && bytes[1] == 'r'.code.toByte() && bytes[2] == 'c'.code.toByte() && bytes[3] == '1'.code.toByte()) {
                            "krc1-b64:" + android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
                        } else {
                            String(bytes, Charsets.UTF_8)
                        }
                    } else {
                        candidate.readText(Charsets.UTF_8)
                    }
                }.getOrNull()
            }
        }
        return null
    }

    @PluginMethod
    fun pickSafAudioFiles(call: PluginCall) {
        try {
            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "audio/*"
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
            }
            startActivityForResult(call, intent, "onSafFilesPicked")
        } catch (_: Throwable) {
            call.resolve(JSObject().put("tracks", JSArray()))
        }
    }

    @ActivityCallback
    fun onSafFilesPicked(call: PluginCall, result: ActivityResult) {
        val tracks = JSArray()
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val uris = mutableListOf<Uri>()
            val clip = result.data?.clipData
            if (clip != null) {
                for (i in 0 until clip.itemCount) {
                    clip.getItemAt(i).uri?.let { uris.add(it) }
                }
            } else {
                result.data?.data?.let { uris.add(it) }
            }

            uris.forEachIndexed { idx, uri ->
                runCatching {
                    context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                val meta = querySafMeta(uri)
                val id = "saf_${uri.toString().hashCode().toUInt()}_$idx"
                val streamUrl = streamServer.registerTrack(id, uri, meta.mime, meta.size)
                tracks.put(
                    JSObject()
                        .put("mediaStoreId", id)
                        .put("title", meta.displayName.substringBeforeLast('.'))
                        .put("artist", "本地文件")
                        .put("album", "SAF 导入")
                        .put("durationMs", 0)
                        .put("mimeType", meta.mime)
                        .put("sizeBytes", meta.size)
                        .put("contentUri", uri.toString())
                        .put("streamUrl", streamUrl)
                        .put("relativePath", meta.displayName)
                )
            }
        }
        call.resolve(JSObject().put("tracks", tracks))
    }

    private data class SafMeta(val displayName: String, val size: Long, val mime: String)

    private fun querySafMeta(uri: Uri): SafMeta {
        var name = "audio.mp3"
        var size = 0L
        runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val nameCol = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeCol = c.getColumnIndex(OpenableColumns.SIZE)
                    if (nameCol >= 0 && !c.isNull(nameCol)) {
                        name = c.getString(nameCol) ?: name
                    }
                    if (sizeCol >= 0 && !c.isNull(sizeCol)) {
                        size = c.getLong(sizeCol)
                    }
                }
            }
        }
        val mime = runCatching { context.contentResolver.getType(uri) }.getOrNull() ?: "audio/mpeg"
        return SafMeta(name, size, mime)
    }

    @PluginMethod
    fun resolveContentUriStream(call: PluginCall) {
        val rawUri = call.getString("contentUri")?.trim() ?: ""
        val mediaStoreId = call.getString("mediaStoreId")?.trim() ?: ""
        val uri: Uri = when {
            rawUri.startsWith("content://") -> {
                val parsed = Uri.parse(rawUri)
                val auth = parsed.authority.orEmpty()
                if (auth == "${context.packageName}.fileprovider" || auth.startsWith(context.packageName)) {
                    call.reject("Blocked internal FileProvider URI in resolveContentUriStream")
                    return
                }
                parsed
            }
            mediaStoreId.toLongOrNull() != null ->
                ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, mediaStoreId.toLong())
            else -> {
                call.reject("Missing contentUri or numeric mediaStoreId")
                return
            }
        }
        val idKey = if (mediaStoreId.isNotEmpty()) mediaStoreId else "uri_${uri.toString().hashCode().toUInt()}"
        val meta = querySafMeta(uri)
        val rawHintMime = call.getString("mimeType")?.trim().takeIf { !it.isNullOrEmpty() } ?: meta.mime
        val ext = meta.displayName.substringAfterLast('.', "").lowercase()
        val isAudioCandidate = rawHintMime.startsWith("audio/") ||
            rawHintMime == "application/ogg" ||
            rawHintMime == "application/octet-stream" ||
            ext in supportedExtensions
        if (!isAudioCandidate) {
            call.reject("Blocked non-audio content URI")
            return
        }
        val hintSize = call.getLong("sizeBytes") ?: meta.size
        val streamUrl = streamServer.registerTrack(idKey, uri, rawHintMime, hintSize)
        call.resolve(
            JSObject()
                .put("ok", true)
                .put("streamUrl", streamUrl)
                .put("mediaStoreId", idKey)
                .put("mimeType", rawHintMime)
                .put("sizeBytes", hintSize)
        )
    }

    @PluginMethod
    fun getStreamServerInfo(call: PluginCall) {
        val activePort = streamServer.start()
        call.resolve(
            JSObject()
                .put("baseUrl", "http://127.0.0.1:$activePort")
                .put("token", streamServer.sessionToken)
        )
    }
}
