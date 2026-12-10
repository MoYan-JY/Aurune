// SPDX-License-Identifier: GPL-3.0-only

package com.meloharbor.aurune.overlay

import android.annotation.SuppressLint
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.hardware.input.InputManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView

/**
 * FloatingLyricsService:
 * - Renders Obsidian Black-Gold frameless floating lyrics via SYSTEM_ALERT_WINDOW.
 * - Locked mode (default): sets FLAG_NOT_TOUCHABLE | FLAG_NOT_FOCUSABLE AND caps WindowManager.LayoutParams.alpha
 *   to `<= InputManager.maximumObscuringOpacityForTouch` on Android 12-15 so touches truly pass through!
 * - In-process Handler updates avoid calling `startService()` in background on Android 12-15.
 */
class FloatingLyricsService : Service() {

    companion object {
        const val ACTION_SHOW = "com.meloharbor.aurune.LYRICS_SHOW"
        const val ACTION_HIDE = "com.meloharbor.aurune.LYRICS_HIDE"
        const val ACTION_UPDATE = "com.meloharbor.aurune.LYRICS_UPDATE"
        const val ACTION_SET_LOCK = "com.meloharbor.aurune.LYRICS_LOCK"

        @Volatile
        var isShowing: Boolean = false
            private set

        @Volatile
        var isLocked: Boolean = true
            private set

        @Volatile
        private var activeInstance: FloatingLyricsService? = null

        fun updateLinesInProcess(main: String, trans: String, next: String): Boolean {
            val svc = activeInstance ?: return false
            svc.mainHandler.post { svc.applyLines(main, trans, next) }
            return true
        }

        fun setLockedInProcess(locked: Boolean): Boolean {
            isLocked = locked
            val svc = activeInstance ?: return false
            svc.mainHandler.post { svc.applyLockMode(locked) }
            return true
        }
    }

    private lateinit var windowManager: WindowManager
    private val mainHandler = Handler(Looper.getMainLooper())
    private var containerView: LinearLayout? = null
    private var mainLineView: TextView? = null
    private var subLineView: TextView? = null
    private var layoutParams: WindowManager.LayoutParams? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        activeInstance = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        when (intent.action) {
            ACTION_SHOW -> {
                isLocked = intent.getBooleanExtra("locked", true)
                ensureOverlayView()
                applyLockMode(isLocked)
            }
            ACTION_HIDE -> {
                removeOverlayView()
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_SET_LOCK -> {
                isLocked = intent.getBooleanExtra("locked", true)
                applyLockMode(isLocked)
            }
            ACTION_UPDATE -> {
                applyLines(
                    intent.getStringExtra("currentLine").orEmpty(),
                    intent.getStringExtra("translation").orEmpty(),
                    intent.getStringExtra("nextLine").orEmpty()
                )
            }
        }
        return START_NOT_STICKY
    }

    private fun applyLines(main: String, trans: String, next: String) {
        mainLineView?.text = main.ifBlank { "Aurune · 沉浸听觉舞台" }
        val sub = trans.ifBlank { next }
        subLineView?.text = sub
        subLineView?.visibility = if (sub.isBlank()) TextView.GONE else TextView.VISIBLE
    }

    private fun computeLockedWindowAlpha(): Float {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val im = getSystemService(Context.INPUT_SERVICE) as? InputManager
            val maxAllowed = runCatching { im?.maximumObscuringOpacityForTouch ?: 0.8f }.getOrDefault(0.8f)
            return minOf(0.8f, maxAllowed).coerceIn(0.5f, 0.8f)
        }
        return 1.0f
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun ensureOverlayView() {
        if (containerView != null) return
        if (!Settings.canDrawOverlays(this)) return

        val bg = GradientDrawable().apply {
            setColor(Color.argb(175, 11, 13, 18))
            cornerRadius = 28f
            setStroke(2, Color.argb(95, 230, 195, 122))
        }

        val dm = resources.displayMetrics
        val density = dm.density.coerceAtLeast(1f)
        val screenW = dm.widthPixels.coerceAtLeast(320)
        val screenH = dm.heightPixels.coerceAtLeast(480)
        val fixedWidthPx = (screenW * 0.68f).toInt().coerceIn((220 * density).toInt(), (300 * density).toInt())

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = bg
            minimumWidth = fixedWidthPx
            setPadding((16 * density).toInt(), (10 * density).toInt(), (16 * density).toInt(), (10 * density).toInt())
        }

        val mainTv = TextView(this).apply {
            text = "Aurune · 悬浮歌词已就绪"
            setTextColor(Color.parseColor("#FFF5E6C4"))
            textSize = 15.5f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            maxLines = 2
            setShadowLayer(6f, 0f, 2f, Color.BLACK)
        }

        val subTv = TextView(this).apply {
            text = ""
            setTextColor(Color.parseColor("#CCE6C37A"))
            textSize = 12f
            gravity = Gravity.CENTER
            maxLines = 2
            visibility = TextView.GONE
        }

        root.addView(mainTv)
        root.addView(subTv)

        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val baseFlags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
            WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
            (if (isLocked) WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE else 0)

        // Use explicit fixed width + TOP|START gravity so 2D X/Y dragging NEVER shrinks or squishes the lyrics pill!
        val params = WindowManager.LayoutParams(
            fixedWidthPx,
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            baseFlags,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = ((screenW - fixedWidthPx) / 2).coerceAtLeast(0)
            y = (76 * density).toInt()
        }

        var initX = 0
        var initY = 0
        var touchX = 0f
        var touchY = 0f
        root.setOnTouchListener { v, event ->
            if (isLocked) return@setOnTouchListener false
            val curDm = resources.displayMetrics
            val curScreenW = curDm.widthPixels.coerceAtLeast(320)
            val curScreenH = curDm.heightPixels.coerceAtLeast(480)
            val viewW = v.width.coerceAtLeast(fixedWidthPx)
            val viewH = v.height.coerceAtLeast((48 * density).toInt())
            val maxX = (curScreenW - viewW).coerceAtLeast(0)
            val minY = (24 * density).toInt()
            val maxY = (curScreenH - viewH - (24 * density).toInt()).coerceAtLeast(minY)

            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    initX = params.x
                    initY = params.y
                    touchX = event.rawX
                    touchY = event.rawY
                    // Lock exact measured dimensions throughout drag to guarantee zero visual resizing
                    params.width = viewW
                    params.height = viewH
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    params.x = (initX + (event.rawX - touchX).toInt()).coerceIn(0, maxX)
                    params.y = (initY + (event.rawY - touchY).toInt()).coerceIn(minY, maxY)
                    runCatching { windowManager.updateViewLayout(root, params) }
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    params.width = fixedWidthPx
                    params.height = WindowManager.LayoutParams.WRAP_CONTENT
                    runCatching { windowManager.updateViewLayout(root, params) }
                    true
                }
                else -> false
            }
        }

        params.alpha = if (isLocked) computeLockedWindowAlpha() else 1.0f

        runCatching {
            windowManager.addView(root, params)
            containerView = root
            mainLineView = mainTv
            subLineView = subTv
            layoutParams = params
            isShowing = true
        }.onFailure {
            containerView = null
            mainLineView = null
            subLineView = null
            layoutParams = null
            isShowing = false
        }
    }

    private fun applyLockMode(locked: Boolean) {
        val root = containerView ?: return
        val params = layoutParams ?: return
        params.flags = if (locked) {
            params.flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        } else {
            params.flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE.inv()
        }
        params.alpha = if (locked) computeLockedWindowAlpha() else 1.0f
        runCatching { windowManager.updateViewLayout(root, params) }
    }

    private fun removeOverlayView() {
        containerView?.let { v ->
            runCatching { windowManager.removeView(v) }
        }
        containerView = null
        mainLineView = null
        subLineView = null
        layoutParams = null
        isShowing = false
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        mainHandler.removeCallbacksAndMessages(null)
        if (activeInstance === this) activeInstance = null
        removeOverlayView()
        super.onDestroy()
    }
}
