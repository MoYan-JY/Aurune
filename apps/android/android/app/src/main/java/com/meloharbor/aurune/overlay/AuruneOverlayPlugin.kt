// SPDX-License-Identifier: GPL-3.0-only

package com.meloharbor.aurune.overlay

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.meloharbor.aurune.MainActivity
import kotlin.math.ceil

/**
 * AuruneOverlayPlugin:
 * - Edge-to-Edge WindowInsets safe-area CSS variable injection (--mh-safe-top/bottom/left/right).
 * - SYSTEM_ALERT_WINDOW permission & touch-through FloatingLyricsService management.
 * - 4x1 Home Screen AppWidget state updates.
 */
@CapacitorPlugin(name = "AuruneOverlay")
class AuruneOverlayPlugin : Plugin() {

    @PluginMethod
    fun getSafeAreaInsets(call: PluginCall) {
        activity?.runOnUiThread {
            val density = context.resources.displayMetrics.density.coerceAtLeast(1f)
            val rootView = activity?.window?.decorView
            val rootInsets = rootView?.let { ViewCompat.getRootWindowInsets(it) }
            val liveBars = rootInsets?.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            // Prefer live root WindowInsets over cached values so Portrait->Landscape rotation
            // NEVER leaks stale Portrait top/bottom insets into Landscape!
            val topDp = if (liveBars != null) ceil(liveBars.top / density).toInt() else MainActivity.latestSafeTopDp
            val bottomDp = if (liveBars != null) ceil(liveBars.bottom / density).toInt() else MainActivity.latestSafeBottomDp
            val leftDp = if (liveBars != null) ceil(liveBars.left / density).toInt() else MainActivity.latestSafeLeftDp
            val rightDp = if (liveBars != null) ceil(liveBars.right / density).toInt() else MainActivity.latestSafeRightDp
            val stableTopDp = maxOf(MainActivity.latestStableSafeTopDp, topDp)
            val stableBottomDp = maxOf(MainActivity.latestStableSafeBottomDp, bottomDp)
            val res = JSObject()
                .put("top", topDp)
                .put("bottom", bottomDp)
                .put("left", leftDp)
                .put("right", rightDp)
                .put("stableTop", stableTopDp)
                .put("stableBottom", stableBottomDp)
                .put("cutoutTop", MainActivity.latestCutoutTopDp)
                .put("cutoutLeft", MainActivity.latestCutoutLeftDp)
                .put("cutoutRight", MainActivity.latestCutoutRightDp)
            call.resolve(res)
        } ?: call.resolve(
            JSObject()
                .put("top", MainActivity.latestSafeTopDp)
                .put("bottom", MainActivity.latestSafeBottomDp)
                .put("left", MainActivity.latestSafeLeftDp)
                .put("right", MainActivity.latestSafeRightDp)
                .put("stableTop", maxOf(MainActivity.latestStableSafeTopDp, MainActivity.latestSafeTopDp))
                .put("stableBottom", maxOf(MainActivity.latestStableSafeBottomDp, MainActivity.latestSafeBottomDp))
                .put("cutoutTop", MainActivity.latestCutoutTopDp)
                .put("cutoutLeft", MainActivity.latestCutoutLeftDp)
                .put("cutoutRight", MainActivity.latestCutoutRightDp)
        )
    }

    @PluginMethod
    fun checkOverlayPermission(call: PluginCall) {
        call.resolve(JSObject().put("granted", Settings.canDrawOverlays(context)))
    }

    @PluginMethod
    fun requestOverlayPermission(call: PluginCall) {
        if (Settings.canDrawOverlays(context)) {
            call.resolve(JSObject().put("granted", true))
            return
        }
        val intent = Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:${context.packageName}")
        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { context.startActivity(intent) }
        call.resolve(JSObject().put("granted", Settings.canDrawOverlays(context)))
    }

    @PluginMethod
    fun toggleFloatingLyrics(call: PluginCall) {
        val open = call.getBoolean("open") ?: !FloatingLyricsService.isShowing
        val locked = call.getBoolean("locked") ?: FloatingLyricsService.isLocked
        if (open && !Settings.canDrawOverlays(context)) {
            call.resolve(JSObject().put("open", false).put("locked", locked))
            return
        }
        val intent = Intent(context, FloatingLyricsService::class.java).apply {
            action = if (open) FloatingLyricsService.ACTION_SHOW else FloatingLyricsService.ACTION_HIDE
            putExtra("locked", locked)
        }
        val started = if (open) {
            runCatching { context.startService(intent); true }.getOrDefault(false)
        } else {
            runCatching { context.stopService(intent) }
            true
        }
        call.resolve(JSObject().put("open", open && started).put("locked", locked))
    }

    @PluginMethod
    fun setFloatingLyricsLocked(call: PluginCall) {
        val locked = call.getBoolean("locked", true) ?: true
        if (!FloatingLyricsService.setLockedInProcess(locked) && FloatingLyricsService.isShowing) {
            val intent = Intent(context, FloatingLyricsService::class.java).apply {
                action = FloatingLyricsService.ACTION_SET_LOCK
                putExtra("locked", locked)
            }
            runCatching { context.startService(intent) }
        }
        call.resolve(JSObject().put("locked", locked))
    }

    @PluginMethod
    fun updateFloatingLyrics(call: PluginCall) {
        if (!FloatingLyricsService.isShowing) {
            call.resolve(JSObject().put("ok", false))
            return
        }
        val main = call.getString("currentLine").orEmpty()
        val trans = call.getString("translation").orEmpty()
        val next = call.getString("nextLine").orEmpty()
        val updated = FloatingLyricsService.updateLinesInProcess(main, trans, next)
        call.resolve(JSObject().put("ok", updated))
    }

    @PluginMethod
    fun setLightStatusBars(call: PluginCall) {
        val light = call.getBoolean("light", false) ?: false
        val act = activity
        if (act == null) {
            call.resolve(JSObject().put("ok", false))
            return
        }
        act.runOnUiThread {
            runCatching {
                val controller = WindowCompat.getInsetsController(act.window, act.window.decorView)
                controller.isAppearanceLightStatusBars = light
                controller.isAppearanceLightNavigationBars = light
            }
            call.resolve(JSObject().put("ok", true).put("light", light))
        }
    }

    @PluginMethod
    fun updateAppWidget(call: PluginCall) {
        val title = call.getString("title") ?: "Aurune"
        val artist = call.getString("artist").orEmpty()
        val lyric = call.getString("lyric").orEmpty()
        val playing = call.getBoolean("playing", false) ?: false
        val subtitle = lyric.ifBlank { artist }
        AuruneAppWidgetProvider.pushState(context, title, subtitle, playing)
        call.resolve(JSObject().put("ok", true))
    }
}
