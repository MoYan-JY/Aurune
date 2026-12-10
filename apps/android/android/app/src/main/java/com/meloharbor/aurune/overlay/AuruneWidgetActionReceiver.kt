// SPDX-License-Identifier: GPL-3.0-only

package com.meloharbor.aurune.overlay

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.meloharbor.aurune.MainActivity
import com.meloharbor.aurune.playback.MediaPlaybackService

/**
 * Non-exported internal receiver for Aurune 4x1 Home Screen Widget playback buttons.
 * Prevents external third-party apps from forging playback control broadcasts.
 */
class AuruneWidgetActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val cmd = when (intent.action) {
            AuruneAppWidgetProvider.ACTION_TOGGLE -> "toggle"
            AuruneAppWidgetProvider.ACTION_NEXT -> "next"
            AuruneAppWidgetProvider.ACTION_PREV -> "prev"
            else -> return
        }
        val handler = MediaPlaybackService.onMediaCommand
        if (handler != null) {
            handler.invoke(cmd, null)
        } else {
            val launch = Intent(context, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            }
            runCatching { context.startActivity(launch) }
        }
    }
}
