// SPDX-License-Identifier: GPL-3.0-only

package com.meloharbor.aurune.network

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.content.ContentValues
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.provider.MediaStore
import android.util.Base64
import android.view.Gravity
import android.view.KeyEvent
import android.view.PixelCopy
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.meloharbor.aurune.MainActivity

/**
 * In-Activity Full-Screen Modal Auth Dialog for music providers (NetEase / QQ / Web fallback):
 * - Hosted directly inside MainActivity so MainActivity NEVER calls onPause() and its WebView/WebGL2
 *   hardware surface is NEVER evicted or black-screened when tapping "完成授权" or "取消"!
 * - Responsive viewport for both narrow phones AND wide tablets (portrait & landscape).
 * - Handles OAuth popup windows (WeChat / QQ) in child modal dialogs sharing CookieManager.
 * - Auto-triggers official QR modal on music.163.com/#/login and y.qq.com/n/ryqq/profile.
 * - Polls official auth cookies every 1.2s across provider subdomains and auto-closes cleanly!
 */
class IsolatedAuthDialog(
    private val hostActivity: Activity,
    private val provider: String,
    private val loginUrl: String,
    private val fallbackUrl: String,
    private val cookieDomain: String,
    private val cookieDomains: List<String>,
    private val onResult: (loggedIn: Boolean, cancelled: Boolean, cookieHeader: String, userId: String?) -> Unit
) {

    companion object {
        private const val DESKTOP_CHROME_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
    }

    private var dialog: Dialog? = null
    private var webView: WebView? = null
    private var statusView: TextView? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private val popupDialogs = mutableListOf<Dialog>()
    private val popupWebViews = mutableListOf<WebView>()

    private var triedFallback = false
    private var settled = false
    private var settlingAuth = false
    private var autoClickAttempts = 0

    private val cookiePollRunnable = object : Runnable {
        override fun run() {
            if (settled || hostActivity.isFinishing || dialog?.isShowing != true) return
            checkAuthCookiesAndAutoFinish()
            if (!settled) {
                mainHandler.postDelayed(this, 1200L)
            }
        }
    }

    private fun dp(value: Int): Int {
        return (value * hostActivity.resources.displayMetrics.density + 0.5f).toInt()
    }

    private fun providerDisplayName(p: String): String = when (p) {
        "qq" -> "QQ 音乐（微信 / QQ 扫码）"
        "netease" -> "网易云音乐 · 官方扫码授权"
        "kugou" -> "酷狗音乐 · 网页授权"
        "qishui" -> "汽水音乐 · 抖音授权"
        else -> p
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun show() {
        val dlg = Dialog(hostActivity, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
        dlg.requestWindowFeature(Window.FEATURE_NO_TITLE)
        dlg.setCancelable(true)
        dlg.setCanceledOnTouchOutside(false)

        dlg.window?.apply {
            setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT)
            WindowCompat.setDecorFitsSystemWindows(this, false)
            setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        }

        val root = LinearLayout(hostActivity).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0B0D12"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        val initialTopPad = maxOf(MainActivity.latestSafeTopPx + dp(8), dp(34))
        val topBar = LinearLayout(hostActivity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#141821"))
            setPadding(dp(16), initialTopPad, dp(14), dp(12))
        }

        ViewCompat.setOnApplyWindowInsetsListener(topBar) { v, insets ->
            val sysBars = insets.getInsets(WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.displayCutout())
            val top = maxOf(sysBars.top + dp(8), MainActivity.latestSafeTopPx + dp(8), dp(28))
            v.setPadding(dp(16), top, dp(14), dp(12))
            insets
        }

        val titleCol = LinearLayout(hostActivity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        val titleView = TextView(hostActivity).apply {
            text = "Aurune 音源授权 · ${providerDisplayName(provider)}"
            setTextColor(Color.parseColor("#F5E6C4"))
            textSize = 14.5f
        }

        val stView = TextView(hostActivity).apply {
            text = "请扫码或登录后自动返回 Aurune（也可点击右侧「完成授权」）"
            setTextColor(Color.parseColor("#A5B1C2"))
            textSize = 11.5f
        }
        statusView = stView

        titleCol.addView(titleView)
        titleCol.addView(stView)

        val makePillBtn = { label: String, bgHex: String, fgHex: String ->
            Button(hostActivity).apply {
                text = label
                isAllCaps = false
                textSize = 12.5f
                setTextColor(Color.parseColor(fgHex))
                background = GradientDrawable().apply {
                    cornerRadius = dp(18).toFloat()
                    setColor(Color.parseColor(bgHex))
                }
                setPadding(dp(14), dp(6), dp(14), dp(6))
                minHeight = dp(36)
                minimumHeight = dp(36)
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    marginStart = dp(8)
                }
            }
        }

        val doneBtn = makePillBtn("完成授权", "#E6C37A", "#120F0A").apply {
            setOnClickListener { finishWithCollectedCookies(manual = true) }
        }

        val cancelBtn = makePillBtn("取消", "#262C38", "#F1EDE4").apply {
            setOnClickListener { cancelAndDismiss() }
        }

        topBar.addView(titleCol)
        topBar.addView(doneBtn)
        topBar.addView(cancelBtn)
        root.addView(topBar)

        // Single-phone zero-screenshot quick bar:
        // - For QQ Music: EXPLICIT separate buttons for QQ vs WeChat + Password login!
        // - For NetEase / KuGou: One-tap crisp QR save + launch target App + Phone/SMS direct login!
        val quickBar = LinearLayout(hostActivity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#10141C"))
            setPadding(dp(10), dp(6), dp(10), dp(8))
        }
        if (provider == "qq") {
            val qqBtn = makePillBtn("存码打开 QQ", "#1E2D45", "#9ED0FF").apply {
                textSize = 11.5f
                setPadding(dp(8), dp(6), dp(8), dp(6))
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = dp(4)
                }
                setOnClickListener { switchQqTabAndSaveQr("qq") }
            }
            val wxBtn = makePillBtn("存码打开微信", "#173324", "#8EF2B8").apply {
                textSize = 11.5f
                setPadding(dp(8), dp(6), dp(8), dp(6))
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginStart = dp(4)
                    marginEnd = dp(4)
                }
                setOnClickListener { switchQqTabAndSaveQr("wechat") }
            }
            val pwdBtn = makePillBtn("密码登录", "#232B3B", "#F5E6C4").apply {
                textSize = 11.5f
                setPadding(dp(8), dp(6), dp(8), dp(6))
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    marginStart = dp(4)
                }
                setOnClickListener { switchToPhoneOrPasswordLogin() }
            }
            quickBar.addView(qqBtn)
            quickBar.addView(wxBtn)
            quickBar.addView(pwdBtn)
        } else {
            val smsBtn = makePillBtn("免扫码 · 手机/密码登录", "#232B3B", "#F5E6C4").apply {
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = dp(6)
                }
                setOnClickListener { switchToPhoneOrPasswordLogin() }
            }
            val targetAppLabel = when (provider) {
                "netease" -> "网易云"
                "kugou" -> "酷狗"
                "qishui" -> "抖音"
                else -> "官方 App"
            }
            val saveOpenBtn = makePillBtn("一键存码并打开$targetAppLabel", "#2B2416", "#E6C37A").apply {
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginStart = dp(6)
                }
                setOnClickListener { saveWebViewQrAndLaunchApp(null) }
            }
            quickBar.addView(smsBtn)
            quickBar.addView(saveOpenBtn)
        }
        root.addView(quickBar)

        val wv = WebView(hostActivity).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
            setBackgroundColor(Color.parseColor("#FFFFFF"))
            configureWebViewSettings(this)
            webViewClient = createAuthWebViewClient()
            webChromeClient = createPopupWebChromeClient()
        }
        webView = wv

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(wv, true)

        root.addView(wv)
        dlg.setContentView(root)

        dlg.setOnKeyListener { _, keyCode, event ->
            if (keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
                if (wv.canGoBack()) {
                    wv.goBack()
                } else {
                    cancelAndDismiss()
                }
                true
            } else {
                false
            }
        }

        dlg.setOnDismissListener {
            cleanupResources()
            if (!settled) {
                settled = true
                onResult(false, true, "", null)
            }
        }

        dialog = dlg
        dlg.show()

        if (loginUrl.startsWith("https://")) {
            wv.loadUrl(loginUrl)
        }
        mainHandler.postDelayed(cookiePollRunnable, 1500L)
    }

    fun dismissIfShowing() {
        runCatching { dialog?.dismiss() }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebViewSettings(wv: WebView) {
        val screenWidthDp = hostActivity.resources.displayMetrics.widthPixels / hostActivity.resources.displayMetrics.density
        val isWideTablet = screenWidthDp >= 900f
        wv.setInitialScale(if (isWideTablet) 100 else 0)
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            useWideViewPort = true
            loadWithOverviewMode = !isWideTablet
            setSupportZoom(true)
            builtInZoomControls = true
            displayZoomControls = false
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(true)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            allowFileAccess = false
            allowContentAccess = false
            userAgentString = DESKTOP_CHROME_UA
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                isAlgorithmicDarkeningAllowed = false
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                @Suppress("DEPRECATION")
                forceDark = WebSettings.FORCE_DARK_OFF
            }
        }
    }

    private fun handleAllowlistedAppJump(uri: Uri?, isMainFrame: Boolean = true): Boolean {
        val scheme = uri?.scheme?.lowercase().orEmpty()
        if (scheme == "https") {
            val host = uri?.host.orEmpty()
            return !SafeNetworkGuard.isAllowedAuthHost(host)
        }
        if (scheme == "http") {
            // Block cleartext HTTP navigations (including 127.0.0.1) inside auth WebView
            return true
        }
        if (!isMainFrame) return true
        val allowedAuthSchemes = setOf(
            "wtloginmqq", "mqqapi", "mqq", "weixin", "orpheus", "qqmusic", "kugou", "snssdk1128", "luna"
        )
        if (uri != null && allowedAuthSchemes.contains(scheme)) {
            runCatching {
                val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                hostActivity.startActivity(intent)
                statusView?.text = "已拉起官方 App 授权，确认后切回 Aurune 即可自动完成登录"
            }
        }
        return true
    }

    private fun switchToPhoneOrPasswordLogin() {
        val wv = webView ?: return
        statusView?.text = "正在切换至手机号 / 密码直接登录，无需扫码…"
        val js = when (provider) {
            "netease" -> """
                (function(){
                  try {
                    var els = Array.from(document.querySelectorAll('a, button, span, div'));
                    for (var i = 0; i < els.length; i++) {
                      var t = (els[i].innerText || '').trim();
                      if (t === '选择其他登录模式' || t === '手机号登录' || t === '其他登录方式' || t === '短信登录') {
                        els[i].click();
                        return 'clicked:' + t;
                      }
                    }
                  } catch(e) {}
                  return 'none';
                })();
            """.trimIndent()
            "qq" -> """
                (function(){
                  try {
                    var clickByText = function(doc) {
                      if (!doc) return false;
                      var el = doc.querySelector('#switcher_plogin, a[id*="plogin"], a[href*="plogin"]');
                      if (el) { el.click(); return true; }
                      var els = Array.from(doc.querySelectorAll('a, button, span'));
                      for (var i = 0; i < els.length; i++) {
                        var t = (els[i].innerText || '').trim();
                        if (t === '密码登录' || t === '帐号密码登录' || t === '账号密码登录' || t === 'QQ登录') {
                          els[i].click();
                          return true;
                        }
                      }
                      return false;
                    };
                    if (clickByText(document)) return 'ok';
                    var frames = document.querySelectorAll('iframe');
                    for (var j = 0; j < frames.length; j++) {
                      try { if (clickByText(frames[j].contentDocument)) return 'frame'; } catch(e) {}
                    }
                  } catch(e) {}
                  return 'none';
                })();
            """.trimIndent()
            else -> """
                (function(){
                  try {
                    var els = Array.from(document.querySelectorAll('a, button, span'));
                    for (var i = 0; i < els.length; i++) {
                      var t = (els[i].innerText || '').trim();
                      if (t.indexOf('手机号') >= 0 || t.indexOf('密码登录') >= 0 || t.indexOf('验证码') >= 0) {
                        els[i].click();
                        return 'ok';
                      }
                    }
                  } catch(e) {}
                  return 'none';
                })();
            """.trimIndent()
        }
        runCatching { wv.evaluateJavascript(js, null) }
        for (pwv in popupWebViews) {
            runCatching { pwv.evaluateJavascript(js, null) }
        }
    }

    private fun switchQqTabAndSaveQr(target: String) {
        val wv = webView ?: return
        val tabText = if (target == "wechat") "微信登录" else "QQ登录"
        statusView?.text = "正在切换至「$tabText」并提取高清二维码…"
        val switchJs = """
            (function(){
              try {
                var els = Array.from(document.querySelectorAll('a, button, li, div, span'));
                for (var i = 0; i < els.length; i++) {
                  var t = (els[i].innerText || '').trim();
                  if (t === '$tabText' && els[i].children.length <= 1) {
                    els[i].click();
                    return 'clicked';
                  }
                }
              } catch(e) {}
              return 'noop';
            })();
        """.trimIndent()
        runCatching { wv.evaluateJavascript(switchJs, null) }
        val delayMs = if (target == "wechat") 1100L else 600L
        mainHandler.postDelayed({
            if (!settled && dialog?.isShowing == true) {
                saveWebViewQrAndLaunchApp(target)
            }
        }, delayMs)
    }

    private fun savePngBytesToGallery(bytes: ByteArray, tag: String): Boolean {
        return runCatching {
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, "Aurune-$tag-${System.currentTimeMillis()}.png")
                put(MediaStore.MediaColumns.MIME_TYPE, "image/png")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    put(MediaStore.MediaColumns.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/Aurune")
                }
            }
            val uri = hostActivity.contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                ?: return false
            hostActivity.contentResolver.openOutputStream(uri)?.use { out ->
                out.write(bytes)
                out.flush()
            }
            true
        }.getOrDefault(false)
    }

    private fun saveBitmapToGallery(bmp: Bitmap, tag: String): Boolean {
        return runCatching {
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, "Aurune-$tag-${System.currentTimeMillis()}.png")
                put(MediaStore.MediaColumns.MIME_TYPE, "image/png")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    put(MediaStore.MediaColumns.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/Aurune")
                }
            }
            val uri = hostActivity.contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                ?: return false
            hostActivity.contentResolver.openOutputStream(uri)?.use { out ->
                bmp.compress(Bitmap.CompressFormat.PNG, 100, out)
                out.flush()
            }
            true
        }.getOrDefault(false)
    }

    private fun launchTargetAppForAuth(explicitTarget: String?, saved: Boolean) {
        val packages = when {
            explicitTarget == "qq" -> listOf("com.tencent.mobileqq", "com.tencent.qqmusic")
            explicitTarget == "wechat" -> listOf("com.tencent.mm")
            provider == "netease" -> listOf("com.netease.cloudmusic", "com.tencent.mm")
            provider == "qq" -> listOf("com.tencent.mobileqq", "com.tencent.mm", "com.tencent.qqmusic")
            provider == "kugou" -> listOf("com.kugou.android", "com.kugou.android.lite")
            provider == "qishui" -> listOf("com.luna.music", "com.ss.android.ugc.aweme", "com.ss.android.ugc.aweme.lite")
            else -> emptyList()
        }
        val label = when {
            explicitTarget == "qq" -> "手机 QQ"
            explicitTarget == "wechat" -> "微信"
            provider == "netease" -> "网易云音乐"
            provider == "kugou" -> "酷狗音乐"
            provider == "qishui" -> "汽水 / 抖音"
            else -> "官方 App"
        }
        var opened = false
        val pm = hostActivity.packageManager
        for (pkg in packages) {
            val launch = runCatching { pm.getLaunchIntentForPackage(pkg) }.getOrNull()
            if (launch != null) {
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                opened = runCatching { hostActivity.startActivity(launch); true }.getOrDefault(false)
                if (opened) break
            }
        }

        statusView?.text = when {
            saved && opened -> "高清二维码已存至相册并打开$label，扫一扫选相册第一张图后切回即可"
            saved -> "高清二维码已存至相册（Pictures/Aurune），未检测到$label，请手动打开扫码"
            else -> "未能保存二维码，可直接点「免扫码 · 手机/密码登录」完成授权"
        }
    }

    private fun frameQrBitmapWithWhiteQuietZone(raw: Bitmap): Bitmap {
        val minTarget = 720
        val pad = 48
        val scale = if (raw.width < minTarget) minTarget.toFloat() / raw.width.toFloat() else 1f
        val dstW = (raw.width * scale).toInt().coerceAtLeast(1)
        val dstH = (raw.height * scale).toInt().coerceAtLeast(1)
        val out = Bitmap.createBitmap(dstW + pad * 2, dstH + pad * 2, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        canvas.drawColor(Color.WHITE)
        val srcRect = Rect(0, 0, raw.width, raw.height)
        val dstRect = Rect(pad, pad, pad + dstW, pad + dstH)
        canvas.drawBitmap(raw, srcRect, dstRect, null)
        return out
    }

    private fun captureWebViewViaHardwarePixelCopy(
        targetView: WebView,
        explicitTarget: String?,
        tag: String,
        cropNormRect: FloatArray? = null
    ) {
        val dlgWindow = (popupDialogs.lastOrNull() ?: dialog)?.window
        val w = targetView.width
        val h = targetView.height
        if (dlgWindow != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && w > 0 && h > 0) {
            val loc = IntArray(2)
            targetView.getLocationInWindow(loc)
            var left = loc[0]
            var top = loc[1]
            var right = loc[0] + w
            var bottom = loc[1] + h
            if (cropNormRect != null && cropNormRect.size == 4) {
                val cLeft = loc[0] + (w * cropNormRect[0]).toInt()
                val cTop = loc[1] + (h * cropNormRect[1]).toInt()
                val cRight = loc[0] + (w * cropNormRect[2]).toInt()
                val cBottom = loc[1] + (h * cropNormRect[3]).toInt()
                val clampedL = cLeft.coerceIn(loc[0], loc[0] + w - 1)
                val clampedT = cTop.coerceIn(loc[1], loc[1] + h - 1)
                val clampedR = cRight.coerceIn(clampedL + 1, loc[0] + w)
                val clampedB = cBottom.coerceIn(clampedT + 1, loc[1] + h)
                if (clampedR - clampedL >= 120 && clampedB - clampedT >= 120) {
                    left = clampedL
                    top = clampedT
                    right = clampedR
                    bottom = clampedB
                }
            }
            val srcRect = Rect(left, top, right, bottom)
            val bmp = Bitmap.createBitmap(srcRect.width(), srcRect.height(), Bitmap.Config.ARGB_8888)
            try {
                PixelCopy.request(dlgWindow, srcRect, bmp, { copyResult ->
                    val saved = if (copyResult == PixelCopy.SUCCESS) {
                        val framed = frameQrBitmapWithWhiteQuietZone(bmp)
                        val ok = saveBitmapToGallery(framed, tag)
                        framed.recycle()
                        ok
                    } else {
                        false
                    }
                    bmp.recycle()
                    launchTargetAppForAuth(explicitTarget, saved)
                }, mainHandler)
                return
            } catch (_: Throwable) {
                bmp.recycle()
            }
        }
        // Last-resort software capture
        var saved = false
        runCatching {
            val bmp = Bitmap.createBitmap(w.coerceAtLeast(1), h.coerceAtLeast(1), Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bmp)
            targetView.draw(canvas)
            saved = saveBitmapToGallery(bmp, tag)
            bmp.recycle()
        }
        launchTargetAppForAuth(explicitTarget, saved)
    }

    private fun saveWebViewQrAndLaunchApp(explicitTarget: String?) {
        val targetView = popupWebViews.lastOrNull() ?: webView ?: return
        val tag = explicitTarget?.let { "$provider-$it" } ?: provider
        statusView?.text = "正在提取高清纯白边二维码…"

        // Step 1: Extract pure QR <canvas> or <img> directly in JS onto a razor-sharp 640x640 padded white PNG!
        // Step 1b: If QR lives inside a cross-origin iframe (QQ ptlogin2 / WeChat qrconnect), return its normalized
        // viewport rect so Hardware PixelCopy tightly crops ONLY the QR iframe instead of the entire page!
        val extractQrJs = """
            (function(){
              try {
                var best = null;
                var bestScore = 0;
                var checkEl = function(el, isCanvas) {
                  var r = el.getBoundingClientRect();
                  var w = isCanvas ? el.width : (el.naturalWidth || r.width);
                  var h = isCanvas ? el.height : (el.naturalHeight || r.height);
                  if (!w || !h || w < 80 || h < 80) return;
                  var ratio = w / h;
                  if (ratio < 0.85 || ratio > 1.15) return;
                  var cls = ((el.className || '') + ' ' + (el.id || '') + ' ' + (el.alt || '') + ' ' + (el.src || '')).toLowerCase();
                  var pCls = el.parentElement ? ((el.parentElement.className || '') + ' ' + (el.parentElement.id || '')).toLowerCase() : '';
                  var score = Math.min(w, h);
                  if (/qr|code|scan|erweima|ptqr/.test(cls + ' ' + pCls)) score += 1000;
                  if (isCanvas && w >= 120 && w <= 600) score += 500;
                  if (r.width >= 60 && r.height >= 60) score += 300;
                  if (score > bestScore) { bestScore = score; best = { el: el, isCanvas: isCanvas, w: w, h: h }; }
                };
                var canvases = document.querySelectorAll('canvas');
                for (var i = 0; i < canvases.length; i++) checkEl(canvases[i], true);
                var imgs = document.querySelectorAll('img');
                for (var j = 0; j < imgs.length; j++) {
                  if (imgs[j].complete && imgs[j].naturalWidth >= 80) checkEl(imgs[j], false);
                }
                if (best && bestScore >= 600) {
                  var out = document.createElement('canvas');
                  out.width = 640;
                  out.height = 640;
                  var ctx = out.getContext('2d');
                  ctx.fillStyle = '#FFFFFF';
                  ctx.fillRect(0, 0, 640, 640);
                  ctx.imageSmoothingEnabled = false;
                  var pad = 56;
                  ctx.drawImage(best.el, pad, pad, 640 - pad * 2, 640 - pad * 2);
                  return out.toDataURL('image/png');
                }
                // Cross-origin iframe crop box detection (e.g. QQ ptlogin2 / WeChat open.weixin)
                var vw = window.innerWidth || document.documentElement.clientWidth || 1;
                var vh = window.innerHeight || document.documentElement.clientHeight || 1;
                var bestFrame = null;
                var bestFrameScore = 0;
                var frames = document.querySelectorAll('iframe');
                for (var k = 0; k < frames.length; k++) {
                  var fr = frames[k].getBoundingClientRect();
                  if (fr.width < 140 || fr.height < 140) continue;
                  if (fr.right <= 0 || fr.bottom <= 0 || fr.left >= vw || fr.top >= vh) continue;
                  var fMeta = ((frames[k].src || '') + ' ' + (frames[k].id || '') + ' ' + (frames[k].name || '') + ' ' + (frames[k].className || '')).toLowerCase();
                  var fScore = fr.width * fr.height;
                  if (/ptlogin|weixin|qrconnect|login|auth|frame_tips/.test(fMeta)) fScore += 10000000;
                  if (fScore > bestFrameScore) { bestFrameScore = fScore; bestFrame = fr; }
                }
                if (bestFrame) {
                  return 'RECT:' + (bestFrame.left / vw).toFixed(4) + ',' + (bestFrame.top / vh).toFixed(4) + ',' + (bestFrame.right / vw).toFixed(4) + ',' + (bestFrame.bottom / vh).toFixed(4);
                }
                return '';
              } catch(e) { return ''; }
            })();
        """.trimIndent()

        runCatching {
            targetView.evaluateJavascript(extractQrJs) { rawResult ->
                val cleaned = rawResult
                    ?.trim()
                    ?.removePrefix("\"")
                    ?.removeSuffix("\"")
                    ?.replace("\\u003d", "=")
                    ?.replace("\\/", "/")
                    .orEmpty()
                if (cleaned.startsWith("data:image/png;base64,")) {
                    val b64 = cleaned.removePrefix("data:image/png;base64,")
                    val bytes = runCatching { Base64.decode(b64, Base64.DEFAULT) }.getOrNull()
                    if (bytes != null && bytes.size > 1000) {
                        val saved = savePngBytesToGallery(bytes, tag)
                        launchTargetAppForAuth(explicitTarget, saved)
                        return@evaluateJavascript
                    }
                }
                var cropNormRect: FloatArray? = null
                if (cleaned.startsWith("RECT:")) {
                    val parts = cleaned.removePrefix("RECT:").split(",")
                    if (parts.size == 4) {
                        val nums = parts.mapNotNull { it.toFloatOrNull() }
                        if (nums.size == 4) {
                            cropNormRect = floatArrayOf(nums[0], nums[1], nums[2], nums[3])
                        }
                    }
                }
                // Cross-origin iframe QR (e.g. QQ / WeChat ptlogin2): tightly cropped hardware GPU PixelCopy!
                captureWebViewViaHardwarePixelCopy(targetView, explicitTarget, tag, cropNormRect)
            }
        }.onFailure {
            captureWebViewViaHardwarePixelCopy(targetView, explicitTarget, tag, null)
        }
    }

    private fun createAuthWebViewClient(): WebViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
            return handleAllowlistedAppJump(request?.url, request?.isForMainFrame ?: true)
        }

        override fun onPageFinished(view: WebView?, url: String?) {
            super.onPageFinished(view, url)
            injectResponsiveAndAutoQrHelper(view)
            checkAuthCookiesAndAutoFinish()
        }

        override fun onReceivedError(
            view: WebView?,
            request: WebResourceRequest?,
            error: WebResourceError?
        ) {
            super.onReceivedError(view, request, error)
            if (request?.isForMainFrame == true && fallbackUrl.startsWith("https://") && !triedFallback) {
                triedFallback = true
                view?.loadUrl(fallbackUrl)
            }
        }
    }

    private fun createPopupWebChromeClient(): WebChromeClient = object : WebChromeClient() {
        @SuppressLint("SetJavaScriptEnabled")
        override fun onCreateWindow(
            view: WebView?,
            isDialog: Boolean,
            isUserGesture: Boolean,
            resultMsg: Message?
        ): Boolean {
            if (hostActivity.isFinishing || settled || popupDialogs.size >= 2) return false
            val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
            val popupWv = WebView(hostActivity).apply {
                layoutParams = ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
                configureWebViewSettings(this)
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView?, req: WebResourceRequest?): Boolean {
                        return handleAllowlistedAppJump(req?.url, req?.isForMainFrame ?: true)
                    }

                    override fun onPageFinished(v: WebView?, u: String?) {
                        super.onPageFinished(v, u)
                        checkAuthCookiesAndAutoFinish()
                    }
                }
            }
            CookieManager.getInstance().setAcceptThirdPartyCookies(popupWv, true)

            val dlg = Dialog(hostActivity, android.R.style.Theme_DeviceDefault_Light_Dialog_NoActionBar).apply {
                setContentView(popupWv)
                window?.setLayout(
                    (hostActivity.resources.displayMetrics.widthPixels * 0.92f).toInt(),
                    (hostActivity.resources.displayMetrics.heightPixels * 0.82f).toInt()
                )
                setOnDismissListener {
                    popupWebViews.remove(popupWv)
                    popupDialogs.remove(this)
                    runCatching {
                        popupWv.stopLoading()
                        (popupWv.parent as? ViewGroup)?.removeView(popupWv)
                        popupWv.destroy()
                    }
                    checkAuthCookiesAndAutoFinish()
                }
            }

            popupWv.webChromeClient = object : WebChromeClient() {
                override fun onCloseWindow(window: WebView?) {
                    runCatching { dlg.dismiss() }
                }
            }

            popupDialogs.add(dlg)
            popupWebViews.add(popupWv)
            dlg.show()

            transport.webView = popupWv
            resultMsg.sendToTarget()
            return true
        }
    }

    private fun injectResponsiveAndAutoQrHelper(view: WebView?) {
        val wv = view ?: return
        val screenWidthDp = hostActivity.resources.displayMetrics.widthPixels / hostActivity.resources.displayMetrics.density
        val isWideTablet = screenWidthDp >= 900f

        if (isWideTablet) {
            val tabletVpJs = """
                (function(){
                  try {
                    var vp = document.querySelector('meta[name="viewport"]');
                    if (!vp) {
                      vp = document.createElement('meta');
                      vp.name = 'viewport';
                      vp.content = 'width=device-width, initial-scale=1.0, maximum-scale=2.0, user-scalable=yes';
                      if (document.head) document.head.appendChild(vp);
                    }
                  } catch(e) {}
                })();
            """.trimIndent()
            wv.evaluateJavascript(tabletVpJs, null)
        } else {
            val phoneVpJs = """
                (function(){
                  try {
                    var vp = document.querySelector('meta[name="viewport"]');
                    if (!vp) {
                      vp = document.createElement('meta');
                      vp.name = 'viewport';
                      if (document.head) document.head.appendChild(vp);
                    }
                    vp.content = 'width=1020, user-scalable=yes';
                  } catch(e) {}
                })();
            """.trimIndent()
            wv.evaluateJavascript(phoneVpJs, null)
        }

        if (autoClickAttempts >= 3) return
        autoClickAttempts += 1

        val triggerJs = when (provider) {
            "qq" -> """
                (function(){
                  try {
                    var frame = document.querySelector('#login_frame, iframe[src*="ptlogin2"], iframe[src*="open.weixin"], iframe[src*="qq.com/cgi-bin/qm_login"]');
                    var modal = document.querySelector('.popup_login, .mod_popup, #divdialog_0, [id*="login_div"], [class*="popup_login"]');
                    var box = modal || (frame ? frame.closest('div[style*="position"]') || frame.parentElement : null);
                    if (box && box.style) {
                      box.style.position = 'fixed';
                      box.style.left = '50%';
                      box.style.top = '50%';
                      box.style.transform = 'translate(-50%, -50%)';
                      box.style.margin = '0';
                      box.style.zIndex = '999999';
                      window.scrollTo(0, 0);
                      return;
                    }
                    var btn = document.querySelector('a.top_login__link, .top_login__link, .profile_unlogin__btn, [class*="login_btn"], button[class*="login"]');
                    if (btn && btn.offsetParent !== null) {
                      var txt = (btn.innerText || '').trim();
                      if (!txt || txt.indexOf('登录') >= 0) btn.click();
                    }
                  } catch(e) {}
                })();
            """.trimIndent()
            "netease" -> """
                (function(){
                  try {
                    var qrBox = document.querySelector('.m-layer, .lyct, .m-qr, [class*="qrcode"]');
                    if (qrBox && qrBox.offsetParent !== null) return;
                    var link = document.querySelector('a[data-action="login"], .m-tophead a[href*="login"], a.link.s-fc3');
                    if (link) link.click();
                  } catch(e) {}
                })();
            """.trimIndent()
            else -> null
        }

        if (triggerJs != null) {
            mainHandler.postDelayed({
                if (!settled && dialog?.isShowing == true) {
                    runCatching { wv.evaluateJavascript(triggerJs, null) }
                }
            }, 900L)
            mainHandler.postDelayed({
                if (!settled && dialog?.isShowing == true) {
                    runCatching { wv.evaluateJavascript(triggerJs, null) }
                }
            }, 2200L)
        }
    }

    private fun collectAllMergedCookies(): LinkedHashMap<String, String> {
        val cm = CookieManager.getInstance()
        cm.flush()
        val domainUrl = if (cookieDomain.startsWith("https://")) {
            cookieDomain
        } else {
            "https://${cookieDomain.trimStart('.')}/"
        }
        val sources = linkedSetOf<String>()
        sources.addAll(cookieDomains)
        sources.add(domainUrl)
        webView?.url?.takeIf { it.startsWith("http") }?.let { sources.add(it) }
        for (pwv in popupWebViews) {
            pwv.url?.takeIf { it.startsWith("http") }?.let { sources.add(it) }
        }
        if (provider == "qq") {
            sources.add("https://y.qq.com/")
            sources.add("https://qq.com/")
            sources.add("https://c.y.qq.com/")
            sources.add("https://u.y.qq.com/")
        } else if (provider == "netease") {
            sources.add("https://music.163.com/")
            sources.add("https://163.com/")
        }

        val merged = linkedMapOf<String, String>()
        for (src in sources) {
            val raw = cm.getCookie(src).orEmpty()
            for (pair in raw.split(";")) {
                val clean = pair.trim()
                val eq = clean.indexOf('=')
                if (eq > 0) {
                    val k = clean.substring(0, eq).trim()
                    val v = clean.substring(eq + 1).trim()
                    if (k.isNotEmpty() && v.isNotEmpty()) {
                        merged[k] = v
                    }
                }
            }
        }
        return merged
    }

    private fun detectCompleteAuth(cookies: Map<String, String>): Pair<Boolean, String?> {
        return when (provider) {
            "qq" -> {
                val key = cookies["qm_keyst"] ?: cookies["qqmusic_key"] ?: ""
                val rawUin = cookies["uin"] ?: cookies["wxuin"] ?: cookies["p_uin"] ?: ""
                val cleanUin = rawUin.replace(Regex("^[oO0]+"), "")
                val ok = key.length > 6 && cleanUin.length > 3
                Pair(ok, cleanUin.ifEmpty { null })
            }
            "netease" -> {
                val musicU = cookies["MUSIC_U"] ?: ""
                Pair(musicU.length > 8, cookies["__csrf"])
            }
            "kugou" -> {
                val t = cookies["t"] ?: ""
                val uid = cookies["KugooID"] ?: cookies["userid"] ?: ""
                Pair(t.length > 6 && uid.length > 2 && uid != "0", uid.ifEmpty { null })
            }
            "qishui" -> {
                val sid = cookies["sessionid"] ?: cookies["sessionid_ss"] ?: cookies["sid_tt"] ?: ""
                Pair(sid.length > 8, cookies["uid_tt"] ?: cookies["uid_tt_ss"])
            }
            else -> Pair(cookies.isNotEmpty(), null)
        }
    }

    private fun checkAuthCookiesAndAutoFinish() {
        if (settled || settlingAuth) return
        val merged = collectAllMergedCookies()
        val (ok, _) = detectCompleteAuth(merged)
        if (!ok) return

        settlingAuth = true
        statusView?.text = "已检测到登录成功，正在安全返回 Aurune…"
        mainHandler.postDelayed({
            if (!settled && dialog?.isShowing == true) {
                finishWithCollectedCookies(manual = false)
            }
        }, 650L)
    }

    private fun finishWithCollectedCookies(manual: Boolean) {
        if (settled) return
        val merged = collectAllMergedCookies()
        val (completeOk, userId) = detectCompleteAuth(merged)
        if (manual && !completeOk && merged.isEmpty()) {
            statusView?.text = "尚未检测到登录凭据，请先完成扫码后再点击完成"
            return
        }
        settled = true
        val cookieStr = merged.entries.joinToString("; ") { "${it.key}=${it.value}" }
        val loggedIn = completeOk || (manual && cookieStr.isNotBlank())
        cleanupResources()
        runCatching { dialog?.dismiss() }
        onResult(loggedIn, false, cookieStr, userId)
    }

    private fun cancelAndDismiss() {
        if (settled) return
        settled = true
        cleanupResources()
        runCatching { dialog?.dismiss() }
        onResult(false, true, "", null)
    }

    private fun cleanupResources() {
        mainHandler.removeCallbacksAndMessages(null)
        for (dlg in popupDialogs.toList()) {
            runCatching { dlg.dismiss() }
        }
        popupDialogs.clear()
        popupWebViews.clear()
        val wv = webView
        webView = null
        if (wv != null) {
            runCatching {
                wv.stopLoading()
                wv.loadUrl("about:blank")
                (wv.parent as? ViewGroup)?.removeView(wv)
                wv.removeAllViews()
                wv.destroy()
            }
        }
    }
}
