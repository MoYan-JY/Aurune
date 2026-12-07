// SPDX-License-Identifier: GPL-3.0-only

package com.meloharbor.aurune.overlay

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import com.meloharbor.aurune.MainActivity
import com.meloharbor.aurune.R
import com.meloharbor.aurune.playback.MediaPlaybackService

/**
 * 4x1 Home Screen AppWidgetProvider for Aurune.
 */
class AuruneAppWidgetProvider : AppWidgetProvider() {

    companion object {
        const val ACTION_TOGGLE = "com.meloharbor.aurune.WIDGET_TOGGLE"
        const val ACTION_NEXT = "com.meloharbor.aurune.WIDGET_NEXT"
        const val ACTION_PREV = "com.meloharbor.aurune.WIDGET_PREV"

        fun pushState(context: Context, title: String, subtitle: String, playing: Boolean) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, AuruneAppWidgetProvider::class.java))
            if (ids.isEmpty()) return
            for (id in ids) {
                val views = buildViews(context, title, subtitle, playing)
                manager.updateAppWidget(id, views)
            }
        }

        private fun buildViews(context: Context, title: String, subtitle: String, playing: Boolean): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.widget_aurune_4x1)
            views.setTextViewText(R.id.widget_title, title.ifBlank { "Aurune" })
            views.setTextViewText(R.id.widget_subtitle, subtitle.ifBlank { "轻触开启沉浸式音乐舞台" })
            views.setTextViewText(R.id.widget_btn_toggle, if (playing) "⏸" else "▶")

            val openIntent = Intent(context, MainActivity::class.java)
            val openPending = PendingIntent.getActivity(
                context, 10, openIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            views.setOnClickPendingIntent(R.id.widget_root, openPending)

            fun broadcastPending(action: String, code: Int): PendingIntent {
                val i = Intent(context, AuruneWidgetActionReceiver::class.java)
                    .setAction(action)
                    .setPackage(context.packageName)
                return PendingIntent.getBroadcast(
                    context, code, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            }

            views.setOnClickPendingIntent(R.id.widget_btn_prev, broadcastPending(ACTION_PREV, 11))
            views.setOnClickPendingIntent(R.id.widget_btn_toggle, broadcastPending(ACTION_TOGGLE, 12))
            views.setOnClickPendingIntent(R.id.widget_btn_next, broadcastPending(ACTION_NEXT, 13))
            return views
        }
    }

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        for (id in appWidgetIds) {
            appWidgetManager.updateAppWidget(id, buildViews(context, "Aurune", "轻触开启沉浸式音乐舞台", false))
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        when (intent.action) {
            ACTION_TOGGLE -> MediaPlaybackService.onMediaCommand?.invoke("toggle", null)
            ACTION_NEXT -> MediaPlaybackService.onMediaCommand?.invoke("next", null)
            ACTION_PREV -> MediaPlaybackService.onMediaCommand?.invoke("prev", null)
        }
    }
}
