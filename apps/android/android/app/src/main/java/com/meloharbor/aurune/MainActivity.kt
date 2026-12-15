// SPDX-License-Identifier: GPL-3.0-only

package com.meloharbor.aurune

import android.content.Context
import android.content.res.Configuration
import android.hardware.input.InputManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyEvent
import android.view.KeyboardShortcutGroup
import android.view.KeyboardShortcutInfo
import android.view.Menu
import android.view.MotionEvent
import android.view.RoundedCorner
import android.view.WindowManager
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.getcapacitor.BridgeActivity
import com.meloharbor.aurune.library.AuruneLibraryPlugin
import com.meloharbor.aurune.network.AuruneNetVaultPlugin
import com.meloharbor.aurune.overlay.AuruneOverlayPlugin
import com.meloharbor.aurune.playback.AuruneMediaPlugin
import com.meloharbor.aurune.playback.MediaPlaybackService
import com.meloharbor.aurune.system.AuruneSystemPlugin
import com.meloharbor.aurune.updater.AuruneUpdaterPlugin
import kotlin.math.ceil
import kotlin.math.max

/**
 * MainActivity:
 * - Registers all 6 Aurune native Kotlin Capacitor plugins before super.onCreate().
 * - Enables Edge-to-Edge layout AND continuously injects live status-bar/navigation-bar/cutout
 *   WindowInsets into CSS variables (`--mh-safe-top/bottom/left/right`) on startup, resume,
 *   and every tablet/phone orientation rotation so the top header NEVER overlaps the status bar!
 * - First-class external keyboard & mouse support (Android tablets, DeX, Chromebook, OTG/BT peripherals):
 *   * Live InputManager hot-plug/unplug detection -> `data-aurune-hw-keyboard` & `data-aurune-pointer`
 *   * Hardware media keys (Play/Pause/Next/Prev/Stop) routed directly to AuruneMediaPlugin
 *   * Safe `Escape` & Mouse Side Back/Forward navigation (Esc closes modals/returns Home without exiting app)
 *   * `F11` toggles Android immersive fullscreen cleanly
 *   * Android system Keyboard Shortcuts Helper (`Meta + /`) menu via `onProvideKeyboardShortcuts`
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

        @Volatile
        var latestStableSafeTopDp: Int = 0
            private set

        @Volatile
        var latestStableSafeBottomDp: Int = 0
            private set

        @Volatile
        var latestCutoutTopDp: Int = 0
            private set

        @Volatile
        var latestCutoutLeftDp: Int = 0
            private set

        @Volatile
        var latestCutoutRightDp: Int = 0
            private set

        @Volatile
        var hasHardwareKeyboard: Boolean = false
            private set

        @Volatile
        var hasPointerDevice: Boolean = false
            private set
    }

    private var inputManager: InputManager? = null
    private var lastEscapeKeyEventMs: Long = 0L
    private var immersiveFullscreen: Boolean = false
    private var lastInsetOrientation: Int = Configuration.ORIENTATION_UNDEFINED

    private val inputDeviceListener = object : InputManager.InputDeviceListener {
        override fun onInputDeviceAdded(deviceId: Int) {
            refreshPeripheralCapabilities()
        }

        override fun onInputDeviceRemoved(deviceId: Int) {
            refreshPeripheralCapabilities()
        }

        override fun onInputDeviceChanged(deviceId: Int) {
            refreshPeripheralCapabilities()
        }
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
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
            }
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
        runCatching {
            val controller = WindowCompat.getInsetsController(window, window.decorView)
            controller.isAppearanceLightStatusBars = false
            controller.isAppearanceLightNavigationBars = false
        }
        // Load verified incremental web bundle if present (with automatic native-upgrade & crash-loop rollback!)
        val activeBundlePath = AuruneUpdaterPlugin.resolveActiveBundleForStartup(this)
        if (!activeBundlePath.isNullOrBlank()) {
            bridge?.setServerBasePath(activeBundlePath)
        }
        // Re-inject safe-area CSS vars on every page load (guarantees fresh cold-start & web-patch reload!)
        bridge?.addWebViewListener(object : com.getcapacitor.WebViewListener() {
            override fun onPageLoaded(webView: WebView?) {
                pushSafeAreaInsetsToWebView()
            }
        })
        bridge?.webView?.apply {
            isFocusable = true
            isFocusableInTouchMode = true
            isClickable = true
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
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            }
        }

        // Observe hot-plugged external keyboards, mice, and trackpads in real time
        inputManager = getSystemService(Context.INPUT_SERVICE) as? InputManager
        runCatching { inputManager?.registerInputDeviceListener(inputDeviceListener, null) }
        refreshPeripheralCapabilities()

        // Continuously observe live system bar, display cutout, rounded corners, AND IME keyboard insets (Android 11-15 Edge-to-Edge!)
        val contentRoot = findViewById<android.view.View>(android.R.id.content) ?: window.decorView
        ViewCompat.setOnApplyWindowInsetsListener(contentRoot) { v, insets ->
            val sysBars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val stableBars = insets.getInsetsIgnoringVisibility(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
            val imeInsets = insets.getInsets(WindowInsetsCompat.Type.ime())
            val density = resources.displayMetrics.density.coerceAtLeast(1f)
            val orientation = resources.configuration.orientation
            if (orientation != lastInsetOrientation) {
                lastInsetOrientation = orientation
                latestStableSafeTopDp = 0
                latestStableSafeBottomDp = 0
            }

            latestSafeTopPx = sysBars.top
            latestSafeTopDp = ceil(sysBars.top / density).toInt()
            latestSafeBottomDp = ceil(sysBars.bottom / density).toInt()
            latestSafeLeftDp = ceil(sysBars.left / density).toInt()
            latestSafeRightDp = ceil(sysBars.right / density).toInt()

            val computedStableTopDp = ceil(stableBars.top / density).toInt()
            val computedStableBottomDp = ceil(stableBars.bottom / density).toInt()
            if (computedStableTopDp > 0 || !immersiveFullscreen) {
                latestStableSafeTopDp = max(computedStableTopDp, if (!immersiveFullscreen) latestSafeTopDp else latestStableSafeTopDp)
            }
            if (computedStableBottomDp > 0 || !immersiveFullscreen) {
                latestStableSafeBottomDp = max(computedStableBottomDp, if (!immersiveFullscreen) latestSafeBottomDp else latestStableSafeBottomDp)
            }

            // Physical display cutout (including top-left / top-right corner punch-hole bounding rects!)
            // + API 31+ top RoundedCorner horizontal bevel clearance
            var cornerLeftPx = 0
            var cornerRightPx = 0
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val platformInsets = insets.toWindowInsets()
                val topLeftRadius = platformInsets?.getRoundedCorner(RoundedCorner.POSITION_TOP_LEFT)?.radius ?: 0
                val topRightRadius = platformInsets?.getRoundedCorner(RoundedCorner.POSITION_TOP_RIGHT)?.radius ?: 0
                cornerLeftPx = ceil(topLeftRadius * 0.42f).toInt()
                cornerRightPx = ceil(topRightRadius * 0.42f).toInt()
            }
            val displayCutoutCompat = insets.displayCutout
            if (displayCutoutCompat != null) {
                val screenW = resources.displayMetrics.widthPixels.coerceAtLeast(1)
                val topBandPx = max(cutout.top, ceil(40f * density).toInt())
                val padPx = ceil(4f * density).toInt()
                for (rect in displayCutoutCompat.boundingRects) {
                    if (rect.top < topBandPx && rect.width() < screenW / 2) {
                        if (rect.left < screenW / 4) {
                            cornerLeftPx = max(cornerLeftPx, rect.right + padPx)
                        } else if (rect.right > (screenW * 3) / 4) {
                            cornerRightPx = max(cornerRightPx, (screenW - rect.left) + padPx)
                        }
                    }
                }
            }
            latestCutoutTopDp = ceil(cutout.top / density).toInt()
            latestCutoutLeftDp = ceil(max(cutout.left, cornerLeftPx) / density).toInt()
            latestCutoutRightDp = ceil(max(cutout.right, cornerRightPx) / density).toInt()

            // Apply bottom padding ONLY while soft keyboard is visible so Edge-to-Edge stays full-bleed otherwise
            if (v.paddingBottom != imeInsets.bottom) {
                v.setPadding(0, 0, 0, imeInsets.bottom)
            }
            pushSafeAreaInsetsToWebView()
            ViewCompat.onApplyWindowInsets(v, insets)
        }
        ViewCompat.requestApplyInsets(contentRoot)

        // Daily Android user habit: swipe-back closes active Bottom Sheet/Modal -> returns Home ->
        // moves app smoothly to background (keeping foreground audio playing instead of killing Activity!).
        // When triggered via external keyboard Escape, NEVER minimize/exit the app on Home screen.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val triggeredByEscape = (SystemClock.uptimeMillis() - lastEscapeKeyEventMs) < 180L
                val wv = bridge?.webView
                if (wv == null) {
                    if (!triggeredByEscape && !isFinishing && !isDestroyed) moveTaskToBack(true)
                    return
                }
                wv.evaluateJavascript("(function(){return Boolean(window.__auruneHandleAndroidBack && window.__auruneHandleAndroidBack());})()") { res ->
                    if (res?.trim() != "true" && !triggeredByEscape && !isFinishing && !isDestroyed) {
                        moveTaskToBack(true)
                    }
                }
            }
        })
    }

    override fun onDestroy() {
        runCatching { inputManager?.unregisterInputDeviceListener(inputDeviceListener) }
        super.onDestroy()
    }

    private fun refreshPeripheralCapabilities() {
        var foundHwKeyboard = false
        var foundPointer = false

        val cfg = resources.configuration
        if (cfg.keyboard != Configuration.KEYBOARD_NOKEYS &&
            cfg.hardKeyboardHidden == Configuration.HARDKEYBOARDHIDDEN_NO
        ) {
            foundHwKeyboard = true
        }

        val im = inputManager
        if (im != null) {
            for (id in im.inputDeviceIds) {
                val dev = im.getInputDevice(id) ?: continue
                if (dev.isVirtual) continue
                val sources = dev.sources
                val isAlphaKeyboard =
                    (sources and InputDevice.SOURCE_KEYBOARD) == InputDevice.SOURCE_KEYBOARD &&
                        dev.keyboardType == InputDevice.KEYBOARD_TYPE_ALPHABETIC
                if (isAlphaKeyboard) {
                    foundHwKeyboard = true
                }
                val isMouseOrTrackpad =
                    (sources and InputDevice.SOURCE_MOUSE) == InputDevice.SOURCE_MOUSE ||
                        (sources and InputDevice.SOURCE_MOUSE_RELATIVE) == InputDevice.SOURCE_MOUSE_RELATIVE ||
                        (sources and InputDevice.SOURCE_TOUCHPAD) == InputDevice.SOURCE_TOUCHPAD
                if (isMouseOrTrackpad) {
                    foundPointer = true
                }
            }
        }

        hasHardwareKeyboard = foundHwKeyboard
        hasPointerDevice = foundPointer
        pushSafeAreaInsetsToWebView()
    }

    fun setImmersiveFullscreen(enabled: Boolean) {
        immersiveFullscreen = enabled
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        if (enabled) {
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
        pushSafeAreaInsetsToWebView()
    }

    private fun toggleImmersiveFullscreen() {
        val next = !immersiveFullscreen
        setImmersiveFullscreen(next)
        val wv = bridge?.webView ?: return
        val enabledStr = if (next) "true" else "false"
        wv.post {
            runCatching {
                wv.evaluateJavascript(
                    "(function(){try{window.dispatchEvent(new CustomEvent('aurune:nativeImmersiveChanged',{detail:{enabled:${enabledStr}}}));}catch(e){}})();",
                    null
                )
            }
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && immersiveFullscreen) {
            setImmersiveFullscreen(true)
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val keyCode = event.keyCode
        if (keyCode == KeyEvent.KEYCODE_ESCAPE) {
            lastEscapeKeyEventMs = SystemClock.uptimeMillis()
        }

        // Route hardware keyboard dedicated media keys directly to AuruneMediaPlugin so playback works
        // even when a text field, drawer, or WebView widget holds focus.
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
            val mediaCmd = when (keyCode) {
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "toggle"
                KeyEvent.KEYCODE_MEDIA_PLAY -> "play"
                KeyEvent.KEYCODE_MEDIA_PAUSE, KeyEvent.KEYCODE_MEDIA_STOP -> "pause"
                KeyEvent.KEYCODE_MEDIA_NEXT -> "next"
                KeyEvent.KEYCODE_MEDIA_PREVIOUS -> "prev"
                else -> null
            }
            if (mediaCmd != null && AuruneMediaPlugin.dispatchHardwareMediaCommand(mediaCmd)) {
                return true
            }

            if (keyCode == KeyEvent.KEYCODE_F11) {
                toggleImmersiveFullscreen()
                return true
            }
        }

        // Guarantee WebView has focus when user starts pressing hardware keyboard navigation keys
        val wv = bridge?.webView
        if (wv != null && !wv.hasFocus() && event.action == KeyEvent.ACTION_DOWN) {
            val dev = event.device
            if (dev != null && !dev.isVirtual && dev.keyboardType == InputDevice.KEYBOARD_TYPE_ALPHABETIC) {
                wv.requestFocus()
            }
        }

        return super.dispatchKeyEvent(event)
    }

    override fun dispatchGenericMotionEvent(ev: MotionEvent): Boolean {
        // Handle external mouse side Back/Forward navigation buttons cleanly
        if (ev.isFromSource(InputDevice.SOURCE_MOUSE) || ev.isFromSource(InputDevice.SOURCE_TOUCHPAD)) {
            if (!hasPointerDevice) {
                hasPointerDevice = true
                pushSafeAreaInsetsToWebView()
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && ev.actionMasked == MotionEvent.ACTION_BUTTON_PRESS) {
                when (ev.actionButton) {
                    MotionEvent.BUTTON_BACK -> {
                        bridge?.webView?.evaluateJavascript(
                            "(function(){return Boolean(window.__auruneHandleAndroidBack && window.__auruneHandleAndroidBack());})()",
                            null
                        )
                        return true
                    }
                    MotionEvent.BUTTON_FORWARD -> {
                        bridge?.webView?.evaluateJavascript(
                            "(function(){if(window.__auruneHandleAndroidForward)window.__auruneHandleAndroidForward();})()",
                            null
                        )
                        return true
                    }
                }
            }
        }
        return super.dispatchGenericMotionEvent(ev)
    }

    override fun onProvideKeyboardShortcuts(
        data: MutableList<KeyboardShortcutGroup>,
        menu: Menu?,
        deviceId: Int
    ) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            val playbackGroup = KeyboardShortcutGroup(
                "Aurune 播放控制",
                listOf(
                    KeyboardShortcutInfo("播放 / 暂停（非按钮聚焦时）", KeyEvent.KEYCODE_SPACE, 0),
                    KeyboardShortcutInfo("快退 5 秒", KeyEvent.KEYCODE_DPAD_LEFT, 0),
                    KeyboardShortcutInfo("快进 5 秒", KeyEvent.KEYCODE_DPAD_RIGHT, 0),
                    KeyboardShortcutInfo("上一首", KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.META_CTRL_ON),
                    KeyboardShortcutInfo("下一首", KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.META_CTRL_ON),
                    KeyboardShortcutInfo("提高音量", KeyEvent.KEYCODE_DPAD_UP, 0),
                    KeyboardShortcutInfo("降低音量", KeyEvent.KEYCODE_DPAD_DOWN, 0),
                    KeyboardShortcutInfo("静音切换", KeyEvent.KEYCODE_M, 0),
                    KeyboardShortcutInfo("复读当前歌词句", KeyEvent.KEYCODE_R, 0),
                    KeyboardShortcutInfo("声学实验室 A/B 对比", KeyEvent.KEYCODE_B, 0),
                )
            )
            val navGroup = KeyboardShortcutGroup(
                "Aurune 导航与界面",
                listOf(
                    KeyboardShortcutInfo("全局命令面板 / 搜索", KeyEvent.KEYCODE_K, KeyEvent.META_CTRL_ON),
                    KeyboardShortcutInfo("快速搜索", KeyEvent.KEYCODE_SLASH, 0),
                    KeyboardShortcutInfo("沉浸全屏切换", KeyEvent.KEYCODE_F11, 0),
                    KeyboardShortcutInfo("收起/展开舞台底栏", KeyEvent.KEYCODE_F, 0),
                    KeyboardShortcutInfo("当前歌曲私密笔记（舞台页）", KeyEvent.KEYCODE_N, 0),
                    KeyboardShortcutInfo("关闭弹窗 / 返回主页", KeyEvent.KEYCODE_ESCAPE, 0),
                )
            )
            data.add(playbackGroup)
            data.add(navGroup)
        }
        super.onProvideKeyboardShortcuts(data, menu, deviceId)
    }

    private fun pushSafeAreaInsetsToWebView() {
        val wv = bridge?.webView ?: return
        val top = latestSafeTopDp.coerceAtLeast(0)
        val bottom = latestSafeBottomDp.coerceAtLeast(0)
        val left = latestSafeLeftDp.coerceAtLeast(0)
        val right = latestSafeRightDp.coerceAtLeast(0)
        val stableTop = max(latestStableSafeTopDp, top).coerceAtLeast(0)
        val stableBottom = max(latestStableSafeBottomDp, bottom).coerceAtLeast(0)
        val cutoutTop = latestCutoutTopDp.coerceAtLeast(0)
        val cutoutLeft = latestCutoutLeftDp.coerceAtLeast(0)
        val cutoutRight = latestCutoutRightDp.coerceAtLeast(0)
        val hwKb = if (hasHardwareKeyboard) "true" else "false"
        val ptr = if (hasPointerDevice) "true" else "false"
        val imm = if (immersiveFullscreen) "true" else "false"
        val js = """
            (function(){
              var r = document.documentElement;
              if (!r) return;
              r.dataset.auruneRuntime = 'android';
              r.dataset.auruneHwKeyboard = '${hwKb}';
              r.dataset.aurunePointer = '${ptr}';
              r.dataset.auruneImmersive = '${imm}';
              r.style.setProperty('--mh-safe-top', '${top}px');
              r.style.setProperty('--mh-safe-bottom', '${bottom}px');
              r.style.setProperty('--mh-safe-left', '${left}px');
              r.style.setProperty('--mh-safe-right', '${right}px');
              r.style.setProperty('--mh-stable-safe-top', '${stableTop}px');
              r.style.setProperty('--mh-stable-safe-bottom', '${stableBottom}px');
              r.style.setProperty('--mh-cutout-top', '${cutoutTop}px');
              r.style.setProperty('--mh-cutout-left', '${cutoutLeft}px');
              r.style.setProperty('--mh-cutout-right', '${cutoutRight}px');
            })();
        """.trimIndent()
        wv.post { runCatching { wv.evaluateJavascript(js, null) } }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        refreshPeripheralCapabilities()
        ViewCompat.requestApplyInsets(window.decorView)
        if (immersiveFullscreen) {
            setImmersiveFullscreen(true)
        }
        bridge?.webView?.postDelayed({ pushSafeAreaInsetsToWebView() }, 120L)
    }

    override fun onResume() {
        super.onResume()
        refreshPeripheralCapabilities()
        ViewCompat.requestApplyInsets(window.decorView)
        if (immersiveFullscreen) {
            setImmersiveFullscreen(true)
        }
        bridge?.webView?.apply {
            onResume()
            resumeTimers()
            requestLayout()
            postInvalidate()
        }
        pushSafeAreaInsetsToWebView()
        AuruneMediaPlugin.notifyVisibilityChanged("foreground")
        bridge?.webView?.postDelayed({
            refreshPeripheralCapabilities()
            if (immersiveFullscreen) {
                setImmersiveFullscreen(true)
            }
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
