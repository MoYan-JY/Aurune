// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

package com.meloharbor.aurune.network

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.view.Gravity
import android.view.KeyEvent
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
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            allowFileAccess = false
            userAgentString = DESKTOP_CHROME_UA
        }
    }

    private fun createAuthWebViewClient(): WebViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
            val scheme = request?.url?.scheme?.lowercase()
            return scheme != "https" && scheme != "http"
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
            if (hostActivity.isFinishing || settled) return false
            val popupWv = WebView(hostActivity).apply {
                layoutParams = ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
                configureWebViewSettings(this)
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView?, req: WebResourceRequest?): Boolean {
                        val scheme = req?.url?.scheme?.lowercase()
                        return scheme != "https" && scheme != "http"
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

            val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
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
