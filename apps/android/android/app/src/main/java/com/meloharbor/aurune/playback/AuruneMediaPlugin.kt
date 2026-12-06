// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

package com.meloharbor.aurune.playback

import android.content.Intent
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

@CapacitorPlugin(name = "AuruneMedia")
class AuruneMediaPlugin : Plugin() {

    companion object {
        @Volatile
        private var instance: AuruneMediaPlugin? = null

        fun notifyVisibilityChanged(state: String) {
            instance?.let { plugin ->
                val data = JSObject().put("state", state)
                plugin.notifyListeners("visibilityChanged", data)
            }
        }

        fun dispatchHardwareMediaCommand(command: String, value: Long? = null): Boolean {
            val plugin = instance ?: return false
            val data = JSObject().put("command", command)
            if (value != null) data.put("value", value)
            plugin.notifyListeners("mediaCommand", data)
            return true
        }
    }

    override fun load() {
        super.load()
        instance = this
        MediaPlaybackService.onMediaCommand = { command, value ->
            val data = JSObject().put("command", command)
            if (value != null) data.put("value", value)
            notifyListeners("mediaCommand", data)
        }
        MediaPlaybackService.onAudioNoisy = {
            notifyListeners("audioNoisy", JSObject())
        }
    }

    override fun handleOnDestroy() {
        if (instance === this) instance = null
        MediaPlaybackService.onMediaCommand = null
        MediaPlaybackService.onAudioNoisy = null
        super.handleOnDestroy()
    }

    private fun dispatchServiceUpdate(call: PluginCall) {
        val intent = Intent(context, MediaPlaybackService::class.java).apply {
            action = MediaPlaybackService.ACTION_START_OR_UPDATE
            putExtra("title", call.getString("title") ?: "Aurune")
            putExtra("artist", call.getString("artist") ?: "")
            putExtra("album", call.getString("album") ?: "")
            putExtra("coverUrl", call.getString("coverUrl"))
            putExtra("playing", call.getBoolean("playing", false) ?: false)
            putExtra("positionMs", (call.getDouble("positionMs") ?: 0.0).toLong())
            putExtra("durationMs", (call.getDouble("durationMs") ?: 0.0).toLong())
        }
        ContextCompat.startForegroundService(context, intent)
    }

    @PluginMethod
    fun startForegroundPlayback(call: PluginCall) {
        dispatchServiceUpdate(call)
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun updateMetadata(call: PluginCall) {
        dispatchServiceUpdate(call)
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun stopForegroundPlayback(call: PluginCall) {
        val intent = Intent(context, MediaPlaybackService::class.java).apply {
            action = MediaPlaybackService.ACTION_STOP
        }
        context.startService(intent)
        call.resolve(JSObject().put("ok", true))
    }
}
