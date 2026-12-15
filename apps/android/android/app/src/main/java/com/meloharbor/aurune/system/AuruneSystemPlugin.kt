// SPDX-License-Identifier: GPL-3.0-only

package com.meloharbor.aurune.system

import android.content.BroadcastReceiver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.MediaStore
import android.util.Base64
import android.view.WindowManager
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.Executors

/**
 * AuruneSystemPlugin:
 * - Tactile Haptics (VibrationEffect)
 * - Screen WakeLock (FLAG_KEEP_SCREEN_ON) for desk-stand / lyrics stage mode
 * - Thermal & Battery / PowerSave health monitoring for MobileQualityGovernor auto-downgrade
 * - Save lyric posters & exported videos directly to system MediaStore Gallery + native share sheet
 * - Native HTTPS external URL launcher (`openExternalUrl`) & allowlisted official music app launcher
 */
@CapacitorPlugin(name = "AuruneSystem")
class AuruneSystemPlugin : Plugin() {

    private val ioExecutor = Executors.newSingleThreadExecutor()
    private var thermalListener: PowerManager.OnThermalStatusChangedListener? = null
    private var batteryReceiver: BroadcastReceiver? = null
    private var lastReportedBatteryPct: Int = -1
    private var lastReportedIsCharging: Boolean? = null
    private var lastReportedLowPower: Boolean? = null

    private data class BatteryStateSnapshot(
        val batteryPercent: Int,
        val isCharging: Boolean,
        val lowPowerMode: Boolean
    )

    private fun readBatteryState(eventIntent: Intent? = null): BatteryStateSnapshot {
        val bm = context.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val batteryIntent: Intent? = if (eventIntent?.action == Intent.ACTION_BATTERY_CHANGED) {
            eventIntent
        } else {
            runCatching {
                context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            }.getOrNull()
        }
        val level = batteryIntent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = batteryIntent?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        val intentPct = if (level >= 0 && scale > 0) {
            ((level * 100f) / scale).toInt().coerceIn(0, 100)
        } else {
            -1
        }
        val propPct = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        val pct = when {
            intentPct in 0..100 -> intentPct
            propPct in 0..100 -> propPct
            else -> 100
        }

        val status = batteryIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val plugged = batteryIntent?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0
        val bmCharging = runCatching { bm.isCharging }.getOrDefault(false)
        val isCharging = when (eventIntent?.action) {
            Intent.ACTION_POWER_CONNECTED -> true
            Intent.ACTION_POWER_DISCONNECTED -> false
            else -> status == BatteryManager.BATTERY_STATUS_CHARGING ||
                (status == BatteryManager.BATTERY_STATUS_FULL && plugged != 0) ||
                bmCharging
        }
        return BatteryStateSnapshot(
            batteryPercent = pct,
            isCharging = isCharging,
            lowPowerMode = pm.isPowerSaveMode
        )
    }

    override fun load() {
        super.load()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
            val listener = PowerManager.OnThermalStatusChangedListener { status ->
                notifyListeners("thermalChanged", JSObject().put("thermalStatus", status))
            }
            thermalListener = listener
            runCatching { pm.addThermalStatusListener(listener) }
        }
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                val state = readBatteryState(intent)
                if (state.batteryPercent != lastReportedBatteryPct ||
                    state.isCharging != lastReportedIsCharging ||
                    state.lowPowerMode != lastReportedLowPower
                ) {
                    lastReportedBatteryPct = state.batteryPercent
                    lastReportedIsCharging = state.isCharging
                    lastReportedLowPower = state.lowPowerMode
                    notifyListeners(
                        "batteryChanged",
                        JSObject()
                            .put("batteryPercent", state.batteryPercent)
                            .put("isCharging", state.isCharging)
                            .put("lowPowerMode", state.lowPowerMode)
                    )
                }
            }
        }
        batteryReceiver = receiver
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_BATTERY_CHANGED)
            addAction(Intent.ACTION_POWER_CONNECTED)
            addAction(Intent.ACTION_POWER_DISCONNECTED)
            addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED)
        }
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                @Suppress("DEPRECATION")
                context.registerReceiver(receiver, filter)
            }
        }
    }

    override fun handleOnDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            thermalListener?.let { listener ->
                val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
                runCatching { pm.removeThermalStatusListener(listener) }
            }
        }
        thermalListener = null
        batteryReceiver?.let { r -> runCatching { context.unregisterReceiver(r) } }
        batteryReceiver = null
        ioExecutor.shutdownNow()
        super.handleOnDestroy()
    }

    @PluginMethod
    fun hapticFeedback(call: PluginCall) {
        val style = call.getString("style") ?: "light"
        val durationMs = when (style) {
            "heavy" -> 35L
            "medium" -> 20L
            else -> 10L
        }
        val amplitude = when (style) {
            "heavy" -> 220
            "medium" -> 140
            else -> 80
        }
        runCatching {
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                vm.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
            }
            if (vibrator.hasVibrator()) {
                vibrator.vibrate(VibrationEffect.createOneShot(durationMs, amplitude))
            }
        }
        call.resolve()
    }

    @PluginMethod
    fun setKeepScreenOn(call: PluginCall) {
        val enabled = call.getBoolean("enabled", false) ?: false
        activity?.runOnUiThread {
            if (enabled) {
                activity?.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } else {
                activity?.window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
        call.resolve(JSObject().put("enabled", enabled))
    }

    @PluginMethod
    fun setImmersiveMode(call: PluginCall) {
        val enabled = call.getBoolean("enabled", false) ?: false
        activity?.runOnUiThread {
            runCatching {
                (activity as? com.meloharbor.aurune.MainActivity)?.setImmersiveFullscreen(enabled)
            }
        }
        call.resolve(JSObject().put("enabled", enabled))
    }

    @PluginMethod
    fun getDeviceHealth(call: PluginCall) {
        val state = readBatteryState()
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val thermal = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) pm.currentThermalStatus else 0

        call.resolve(
            JSObject()
                .put("batteryPercent", state.batteryPercent)
                .put("isCharging", state.isCharging)
                .put("lowPowerMode", state.lowPowerMode)
                .put("thermalStatus", thermal)
        )
    }

    @PluginMethod
    fun saveToGallery(call: PluginCall) {
        val b64 = call.getString("base64Data").orEmpty()
        val rawMime = (call.getString("mimeType") ?: "image/png").substringBefore(';').trim().lowercase()
        val allowedMimes = setOf("image/png", "image/jpeg", "image/webp", "video/mp4", "video/webm")
        val mime = if (rawMime in allowedMimes) rawMime else "image/png"
        val rawFileName = (call.getString("fileName") ?: "aurune-export.png")
            .replace(Regex("[\\\\/:*?\"<>|\\r\\n\\u0000]+"), "_")
            .trim()
            .trimStart('.')
            .take(120)
        val fileName = rawFileName.ifBlank { "aurune-export.png" }
        if (b64.isBlank() || b64.length > 64 * 1024 * 1024) {
            call.resolve(JSObject().put("saved", false))
            return
        }
        ioExecutor.execute {
            var insertedUri: Uri? = null
            try {
                val bytes = Base64.decode(b64, Base64.DEFAULT)
                val isVideo = mime.startsWith("video/")
                val collection = if (isVideo) {
                    MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                } else {
                    MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                }
                val relativeDir = if (isVideo) {
                    "${Environment.DIRECTORY_MOVIES}/Aurune"
                } else {
                    "${Environment.DIRECTORY_PICTURES}/Aurune"
                }
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, fileName)
                    put(MediaStore.MediaColumns.MIME_TYPE, mime)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        put(MediaStore.MediaColumns.RELATIVE_PATH, relativeDir)
                        put(MediaStore.MediaColumns.IS_PENDING, 1)
                    }
                }
                val uri = context.contentResolver.insert(collection, values)
                insertedUri = uri
                if (uri != null) {
                    val outStream = context.contentResolver.openOutputStream(uri)
                        ?: throw java.io.IOException("Failed to open MediaStore output stream")
                    outStream.use { out ->
                        out.write(bytes)
                        out.flush()
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        val done = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
                        context.contentResolver.update(uri, done, null, null)
                    }
                    call.resolve(JSObject().put("saved", true).put("uri", uri.toString()))
                } else {
                    call.resolve(JSObject().put("saved", false))
                }
            } catch (_: Throwable) {
                insertedUri?.let { orphan -> runCatching { context.contentResolver.delete(orphan, null, null) } }
                call.resolve(JSObject().put("saved", false))
            }
        }
    }

    @PluginMethod
    fun openExternalUrl(call: PluginCall) {
        val rawUrl = call.getString("url")?.trim().orEmpty()
        val uri = runCatching { Uri.parse(rawUrl) }.getOrNull()
        val scheme = uri?.scheme?.lowercase().orEmpty()
        if (uri == null || scheme != "https" || uri.host.isNullOrBlank()) {
            call.resolve(JSObject().put("ok", false))
            return
        }
        val intent = Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val ok = runCatching { context.startActivity(intent); true }.getOrDefault(false)
        call.resolve(JSObject().put("ok", ok))
    }

    @PluginMethod
    fun shareContent(call: PluginCall) {
        val title = call.getString("title") ?: "Aurune"
        val text = call.getString("text").orEmpty()
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, title)
            putExtra(Intent.EXTRA_TEXT, text)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        val chooser = Intent.createChooser(intent, title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val ok = runCatching { context.startActivity(chooser); true }.getOrDefault(false)
        call.resolve(JSObject().put("shared", ok))
    }

    @PluginMethod
    fun openExternalApp(call: PluginCall) {
        val allowedPackages = setOf(
            "com.netease.cloudmusic",
            "com.tencent.qqmusic",
            "com.tencent.mobileqq",
            "com.tencent.mm",
            "com.kugou.android",
            "com.kugou.android.lite",
            "com.ss.android.ugc.aweme",
            "com.ss.android.ugc.aweme.lite",
            "com.luna.music"
        )
        val allowedSchemes = setOf("orpheus", "qqmusic", "kugou", "weixin", "snssdk1128", "luna", "wtloginmqq", "mqq")
        val pkgs = call.getArray("packageNames")?.toList<String>().orEmpty()
        val deepLinkUrl = call.getString("deepLinkUrl")?.trim().orEmpty()

        // 1. Try explicit official deep link if provided and scheme is strictly allowlisted
        if (deepLinkUrl.isNotEmpty()) {
            val uri = runCatching { Uri.parse(deepLinkUrl) }.getOrNull()
            val scheme = uri?.scheme?.lowercase().orEmpty()
            if (uri != null && allowedSchemes.contains(scheme)) {
                val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                val launched = runCatching { context.startActivity(intent); true }.getOrDefault(false)
                if (launched) {
                    call.resolve(JSObject().put("opened", true).put("via", "scheme"))
                    return
                }
            }
        }

        // 2. Launch installed official app by package name
        val pm = context.packageManager
        for (pkg in pkgs) {
            if (!allowedPackages.contains(pkg)) continue
            val launchIntent = runCatching { pm.getLaunchIntentForPackage(pkg) }.getOrNull()
            if (launchIntent != null) {
                launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                val launched = runCatching { context.startActivity(launchIntent); true }.getOrDefault(false)
                if (launched) {
                    call.resolve(JSObject().put("opened", true).put("packageName", pkg))
                    return
                }
            }
        }

        call.resolve(JSObject().put("opened", false))
    }
}
