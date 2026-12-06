// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

package com.meloharbor.aurune

import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.getcapacitor.BridgeActivity
import com.meloharbor.aurune.library.AuruneLibraryPlugin
import com.meloharbor.aurune.network.AuruneNetVaultPlugin
import com.meloharbor.aurune.overlay.AuruneOverlayPlugin
import com.meloharbor.aurune.playback.AuruneMediaPlugin
import com.meloharbor.aurune.playback.MediaPlaybackService
import com.meloharbor.aurune.system.AuruneSystemPlugin
import com.meloharbor.aurune.updater.AuruneUpdaterPlugin
import kotlin.math.ceil

/**
 * MainActivity:
 * - Registers all 6 Aurune native Kotlin Capacitor plugins before super.onCreate().
 * - Enables Edge-to-Edge layout AND continuously injects live status-bar/navigation-bar/cutout
 *   WindowInsets into CSS variables (`--mh-safe-top/bottom/left/right`) on startup, resume,
 *   and every tablet/phone orientation rotation so the top header NEVER overlaps the status bar!
 * - Keeps WebView audio engine alive in background while MediaPlaybackService holds foreground state,
 *   and dispatches `visibilityChanged` so JS MobileQualityGovernor halts WebGL2/Canvas2D 100%.
 */
class MainActivity : BridgeActivity() {

    companion object {
        @Volatile
        var latestSafeTopPx: Int = 0
            private set

        @Volatile
        var latestSafeTopDp: Int = 0
            private set

        @Volatile
        var latestSafeBottomDp: Int = 0
            private set

        @Volatile
        var latestSafeLeftDp: Int = 0
            private set

        @Volatile
        var latestSafeRightDp: Int = 0
            private set
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(AuruneMediaPlugin::class.java)
        registerPlugin(AuruneLibraryPlugin::class.java)
        registerPlugin(AuruneNetVaultPlugin::class.java)
        registerPlugin(AuruneOverlayPlugin::class.java)
        registerPlugin(AuruneUpdaterPlugin::class.java)
        registerPlugin(AuruneSystemPlugin::class.java)
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        // Load verified incremental web bundle if present (with automatic native-upgrade & crash-loop rollback!)
        val activeBundlePath = AuruneUpdaterPlugin.resolveActiveBundleForStartup(this)
        if (!activeBundlePath.isNullOrBlank()) {
            bridge?.setServerBasePath(activeBundlePath)
        }
        bridge?.webView?.apply {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                // Keep Chromium renderer process at IMPORTANT priority so Android NEVER CPU-throttles
                // the WebAudio thread into stuttering while playing music in the background!
                setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
            }
            settings.apply {
                mediaPlaybackRequiresUserGesture = false
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = false
                allowContentAccess = true
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            }
        }

        // Continuously observe live system bar & display cutout insets (portrait + landscape, phones + tablets!)
        ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { _, insets ->
            val sysBars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val density = resources.displayMetrics.density.coerceAtLeast(1f)
            latestSafeTopPx = sysBars.top
            latestSafeTopDp = ceil(sysBars.top / density).toInt()
            latestSafeBottomDp = ceil(sysBars.bottom / density).toInt()
            latestSafeLeftDp = ceil(sysBars.left / density).toInt()
            latestSafeRightDp = ceil(sysBars.right / density).toInt()
            pushSafeAreaInsetsToWebView()
            insets
        }
        ViewCompat.requestApplyInsets(window.decorView)

        // Daily Android user habit: swipe-back closes active Bottom Sheet/Modal -> returns Home ->
        // moves app smoothly to background (keeping foreground audio playing instead of killing Activity!)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val wv = bridge?.webView
                if (wv == null) {
                    moveTaskToBack(true)
                    return
                }
                wv.evaluateJavascript("(function(){return Boolean(window.__auruneHandleAndroidBack && window.__auruneHandleAndroidBack());})()") { res ->
                    if (res?.trim() != "true") {
                        moveTaskToBack(true)
                    }
                }
            }
        })
    }

    private fun pushSafeAreaInsetsToWebView() {
        val wv = bridge?.webView ?: return
        val top = latestSafeTopDp.coerceAtLeast(0)
        val bottom = latestSafeBottomDp.coerceAtLeast(0)
        val left = latestSafeLeftDp.coerceAtLeast(0)
        val right = latestSafeRightDp.coerceAtLeast(0)
        val js = """
            (function(){
              var r = document.documentElement;
              if (!r) return;
              r.dataset.auruneRuntime = 'android';
              r.style.setProperty('--mh-safe-top', '${top}px');
              r.style.setProperty('--mh-safe-bottom', '${bottom}px');
              r.style.setProperty('--mh-safe-left', '${left}px');
              r.style.setProperty('--mh-safe-right', '${right}px');
            })();
        """.trimIndent()
        wv.post { runCatching { wv.evaluateJavascript(js, null) } }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        ViewCompat.requestApplyInsets(window.decorView)
        bridge?.webView?.postDelayed({ pushSafeAreaInsetsToWebView() }, 120L)
    }

    override fun onResume() {
        super.onResume()
        ViewCompat.requestApplyInsets(window.decorView)
        bridge?.webView?.apply {
            onResume()
            resumeTimers()
            requestLayout()
            postInvalidate()
        }
        pushSafeAreaInsetsToWebView()
        AuruneMediaPlugin.notifyVisibilityChanged("foreground")
        bridge?.webView?.postDelayed({
            pushSafeAreaInsetsToWebView()
            AuruneMediaPlugin.notifyVisibilityChanged("foreground")
            bridge?.webView?.postInvalidate()
        }, 160L)
    }

    override fun onPause() {
        AuruneMediaPlugin.notifyVisibilityChanged("background")
        super.onPause()
        // CRITICAL: Must run AFTER super.onPause() (Capacitor BridgeActivity pauses WebView inside super.onPause!).
        // Keeping WebView audio & timers active while MediaPlaybackService holds foreground state prevents background stuttering!
        if (MediaPlaybackService.isActivelyPlaying) {
            bridge?.webView?.apply {
                onResume()
                resumeTimers()
            }
        }
    }

    override fun onStop() {
        super.onStop()
        if (MediaPlaybackService.isActivelyPlaying) {
            bridge?.webView?.apply {
                onResume()
                resumeTimers()
            }
        }
    }
}
