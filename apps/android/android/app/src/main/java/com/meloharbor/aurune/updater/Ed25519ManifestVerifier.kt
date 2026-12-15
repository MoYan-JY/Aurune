// SPDX-License-Identifier: GPL-3.0-only

package com.meloharbor.aurune.updater

import android.util.Base64
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.json.JSONObject
import java.net.URI

/**
 * Ed25519ManifestVerifier:
 * - Strictly enforces AGENTS.md Section 1 & Section 2:
 *   1. Built-in unified Ed25519 SPKI public key shared across Windows/macOS/Android/iOS.
 *   2. Rejects any manifest whose .sig fails Ed25519 verification.
 *   3. Reads ONLY `channels.stable` single channel; safely ignores unknown future fields.
 *   4. Supports both full APK (`artifacts['arm64-v8a']`) and optional incremental business-layer
 *      patch (`webPatch`) with strict HTTPS/127.0.0.1, safe filename, and 64-char SHA-256 validation.
 */
object Ed25519ManifestVerifier {

    const val UNIFIED_SPKI_PUBLIC_KEY_BASE64 =
        "MCowBQYDK2VwAyEADquCerA3o3DQDwtTLmFQUJ+DEiwVic6xSGYk8Cjn/gs="

    private val SAFE_APK_NAME = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\\.apk$", RegexOption.IGNORE_CASE)
    private val SAFE_ZIP_NAME = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\\.zip$", RegexOption.IGNORE_CASE)
    private val SHA256_HEX = Regex("^[0-9a-f]{64}$", RegexOption.IGNORE_CASE)
    // Standard 12-byte ASN.1 DER SPKI header for RFC 8410 Ed25519 public keys (OID 1.3.101.112)
    private val ED25519_SPKI_PREFIX = byteArrayOf(
        0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00
    )

    data class VerifiedWebPatch(
        val fileName: String,
        val size: Long,
        val sha256: String,
        val nativeMinVersionCode: Int,
        val fileCount: Int,
        val urls: List<String>
    )

    data class VerifiedStableRelease(
        val version: String,
        val versionCode: Int,
        val displayVersion: String,
        val forceUpdate: Boolean,
        val highlights: List<String>,
        val releaseNotesUrl: String,
        val storeUrl: String,
        val apkFileName: String,
        val apkSize: Long,
        val apkSha256: String,
        val apkUrl: String,
        val apkUrls: List<String>,
        val webPatch: VerifiedWebPatch? = null
    )

    fun isAllowedUrl(rawUrl: String, allowLoopbackHttp: Boolean = false): Boolean {
        return try {
            val u = URI(rawUrl)
            if (!u.userInfo.isNullOrEmpty()) return false
            val scheme = u.scheme?.lowercase() ?: return false
            val host = u.host?.lowercase() ?: return false
            if (scheme == "https") return true
            allowLoopbackHttp && scheme == "http" && host == "127.0.0.1"
        } catch (_: Throwable) {
            false
        }
    }

    fun isSafeApkFileName(name: String): Boolean {
        val clean = name.trim()
        return SAFE_APK_NAME.matches(clean) && !clean.contains("..") && !clean.contains('/') && !clean.contains('\\')
    }

    fun isSafeZipFileName(name: String): Boolean {
        val clean = name.trim()
        return SAFE_ZIP_NAME.matches(clean) && !clean.contains("..") && !clean.contains('/') && !clean.contains('\\')
    }

    fun isValidSha256(hex: String): Boolean = SHA256_HEX.matches(hex.trim())

    fun verifyEd25519Signature(
        manifestBytes: ByteArray,
        signatureBase64: String,
        publicKeyBase64: String = UNIFIED_SPKI_PUBLIC_KEY_BASE64
    ): Boolean {
        return try {
            val spkiBytes = Base64.decode(publicKeyBase64.replace("\\s+".toRegex(), ""), Base64.DEFAULT)
            val sigBytes = Base64.decode(signatureBase64.replace("\\s+".toRegex(), ""), Base64.DEFAULT)
            if (sigBytes.size != 64) return false

            // Extract raw 32-byte Ed25519 public key from 44-byte RFC 8410 SPKI DER (or accept raw 32-byte key)
            val rawPubKey = when {
                spkiBytes.size == 44 && spkiBytes.copyOfRange(0, 12).contentEquals(ED25519_SPKI_PREFIX) ->
                    spkiBytes.copyOfRange(12, 44)
                spkiBytes.size == 32 -> spkiBytes
                else -> return false
            }

            // Direct BouncyCastle lightweight Ed25519 verifier: immune to Android's legacy stripped "BC" JCA provider!
            val pubParams = Ed25519PublicKeyParameters(rawPubKey, 0)
            val verifier = Ed25519Signer()
            verifier.init(false, pubParams)
            verifier.update(manifestBytes, 0, manifestBytes.size)
            verifier.verifySignature(sigBytes)
        } catch (_: Throwable) {
            false
        }
    }

    /**
     * Forward-compatible parser reading ONLY `channels.stable` and ignoring any future unknown fields.
     */
    fun parseStableReleaseForwardCompat(
        manifestJson: String,
        abi: String = "arm64-v8a",
        allowLoopbackHttp: Boolean = false
    ): Result<VerifiedStableRelease> {
        return runCatching {
            val root = JSONObject(manifestJson)
            val schemaVersion = root.optInt("schemaVersion", -1)
            val platform = root.optString("platform", "")
            require(schemaVersion == 1 && platform == "android") {
                "manifest-android.json schemaVersion 或 platform 不匹配"
            }

            val channels = root.optJSONObject("channels")
                ?: error("manifest-android.json 缺少 channels 定义")
            val stable = channels.optJSONObject("stable")
                ?: error("manifest-android.json 缺少 channels.stable 正式通道定义")

            val version = stable.optString("version", "").trim()
            val versionCode = stable.optInt("versionCode", 0)
            require(version.isNotEmpty() && versionCode > 0) {
                "channels.stable 缺少合法 version 或 versionCode"
            }

            val displayVersion = stable.optString("displayVersion", version).ifBlank { version }
            val forceUpdate = stable.optBoolean("forceUpdate", false)

            val highlights = mutableListOf<String>()
            val hlArr = stable.optJSONArray("highlights")
            if (hlArr != null) {
                for (i in 0 until hlArr.length()) {
                    val item = hlArr.optString(i, "").trim()
                    if (item.isNotEmpty()) highlights.add(item)
                }
            }

            val storeUrlsObj = stable.optJSONObject("storeUrls")
            val parsedStoreUrl = storeUrlsObj?.optString("googlePlay", "")?.trim().orEmpty()
            val storeUrl = if (parsedStoreUrl.isNotEmpty() && isAllowedUrl(parsedStoreUrl, false)) {
                parsedStoreUrl
            } else {
                "https://play.google.com/store/apps/details?id=com.meloharbor.aurune"
            }

            val rawNotesUrl = stable.optString("releaseNotesUrl", "").trim()
            val releaseNotesUrl = if (rawNotesUrl.isNotEmpty() && isAllowedUrl(rawNotesUrl, allowLoopbackHttp)) {
                rawNotesUrl
            } else {
                "https://github.com/MoYan-JY/Aurune/releases/latest"
            }

            val artifacts = stable.optJSONObject("artifacts")
                ?: error("channels.stable 缺少 artifacts 定义")
            val art = artifacts.optJSONObject(abi)
                ?: error("清单缺少 $abi 架构 APK 制品")

            val fileName = art.optString("fileName", "").trim()
            require(isSafeApkFileName(fileName)) { "非法 APK 文件名: $fileName" }

            val size = art.optLong("size", 0L)
            require(size > 0L) { "APK 体积字段非法" }

            val sha256 = art.optString("sha256", "").trim().lowercase()
            require(isValidSha256(sha256)) { "APK SHA-256 摘要格式非法" }

            val urlsArr = art.optJSONArray("urls")
            require(urlsArr != null && urlsArr.length() > 0) { "APK 下载地址列表为空" }
            val validUrls = mutableListOf<String>()
            for (i in 0 until urlsArr.length()) {
                val u = urlsArr.optString(i, "").trim()
                require(isAllowedUrl(u, allowLoopbackHttp)) { "APK 下载地址未通过 HTTPS 安全白名单校验" }
                validUrls.add(u)
            }

            // Optional incremental business-layer webPatch (forward-compatible: ignored if absent or malformed)
            var verifiedWebPatch: VerifiedWebPatch? = null
            val patchObj = stable.optJSONObject("webPatch")
            if (patchObj != null) {
                val pName = patchObj.optString("fileName", "").trim()
                val pSize = patchObj.optLong("size", 0L)
                val pSha = patchObj.optString("sha256", "").trim().lowercase()
                val pMinNative = patchObj.optInt("nativeMinVersionCode", versionCode)
                val pFileCount = patchObj.optInt("fileCount", 0).coerceAtLeast(0)
                val pUrlsArr = patchObj.optJSONArray("urls")
                val pUrls = mutableListOf<String>()
                if (pUrlsArr != null) {
                    for (i in 0 until pUrlsArr.length()) {
                        val u = pUrlsArr.optString(i, "").trim()
                        if (isAllowedUrl(u, allowLoopbackHttp)) {
                            pUrls.add(u)
                        }
                    }
                }
                if (isSafeZipFileName(pName) && pSize > 0L && isValidSha256(pSha) && pUrls.isNotEmpty()) {
                    verifiedWebPatch = VerifiedWebPatch(
                        fileName = pName,
                        size = pSize,
                        sha256 = pSha,
                        nativeMinVersionCode = pMinNative,
                        fileCount = pFileCount,
                        urls = pUrls
                    )
                }
            }

            VerifiedStableRelease(
                version = version,
                versionCode = versionCode,
                displayVersion = displayVersion,
                forceUpdate = forceUpdate,
                highlights = highlights,
                releaseNotesUrl = releaseNotesUrl,
                storeUrl = storeUrl,
                apkFileName = fileName,
                apkSize = size,
                apkSha256 = sha256,
                apkUrl = validUrls.first(),
                apkUrls = validUrls,
                webPatch = verifiedWebPatch
            )
        }
    }
}
