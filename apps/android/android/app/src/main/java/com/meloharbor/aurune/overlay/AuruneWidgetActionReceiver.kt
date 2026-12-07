// SPDX-License-Identifier: GPL-3.0-only

package com.meloharbor.aurune.overlay

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.meloharbor.aurune.playback.MediaPlaybackService

/**
 * Non-exported internal receiver for Aurune 4x1 Home Screen Widget playback buttons.
 * Prevents external third-party apps from forging playback control broadcasts.
 */
class AuruneWidgetActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            AuruneAppWidgetProvider.ACTION_TOGGLE -> MediaPlaybackService.onMediaCommand?.invoke("toggle", null)
            AuruneAppWidgetProvider.ACTION_NEXT -> MediaPlaybackService.onMediaCommand?.invoke("next", null)
            AuruneAppWidgetProvider.ACTION_PREV -> MediaPlaybackService.onMediaCommand?.invoke("prev", null)
        }
    }
}
