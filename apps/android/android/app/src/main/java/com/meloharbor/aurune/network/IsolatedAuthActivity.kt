// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

package com.meloharbor.aurune.network

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.view.Gravity
import android.view.ViewGroup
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
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Isolated WebView Login Activity for music providers (QQ Music WeChat/QQ QR & NetEase Web Fallback):
 * - Responsive full-width viewport on both portrait phones AND landscape tablets (fixes 25% squeeze bug!).
 * - Handles OAuth popup windows (WeChat / QQ login modals) inside the same shared CookieManager.
 * - Auto-triggers login modal on y.qq.com/n/ryqq/profile and music.163.com/#/login so QR pops immediately.
 * - Polls official auth cookies every 1.2s across all provider subdomains and auto-closes cleanly on scan!
 */
class IsolatedAuthActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_PROVIDER = "provider"
        const val EXTRA_LOGIN_URL = "loginUrl"
        const val EXTRA_FALLBACK_URL = "fallbackUrl"
        const val EXTRA_COOKIE_DOMAIN = "cookieDomain"
        const val EXTRA_COOKIE_DOMAINS = "cookieDomains"
        const val RESULT_COOKIE = "cookieHeader"
        const val RESULT_USER_ID = "userId"
        const val RESULT_LOGGED_IN = "loggedIn"

        private const val DESKTOP_CHROME_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
    }

    private lateinit var webView: WebView
    private lateinit var statusView: TextView
    private val mainHandler = Handler(Looper.getMainLooper())
    private val popupDialogs = mutableListOf<Dialog>()
    private val popupWebViews = mutableListOf<WebView>()

    private var provider: String = "qq"
    private var fallbackUrl: String = ""
    private var triedFallback = false
    private var cookieDomain: String = ""
    private var cookieDomains: List<String> = emptyList()
    private var settled = false
    private var settlingAuth = false
    private var autoClickAttempts = 0

    private val cookiePollRunnable = object : Runnable {
        override fun run() {
            if (settled || isFinishing) return
            checkAuthCookiesAndAutoFinish()
            if (!settled) {
                mainHandler.postDelayed(this, 1200L)
            }
        }
    }

    private fun dp(value: Int): Int {
        return (value * resources.displayMetrics.density + 0.5f).toInt()
    }

    private fun providerDisplayName(p: String): String = when (p) {
        "qq" -> "QQ 音乐（支持微信 / QQ 扫码）"
        "netease" -> "网易云音乐 · 网页授权"
        "kugou" -> "酷狗音乐 · 网页授权"
        "qishui" -> "汽水音乐 · 抖音授权"
        else -> p
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)

        provider = intent.getStringExtra(EXTRA_PROVIDER) ?: "qq"
        val loginUrl = intent.getStringExtra(EXTRA_LOGIN_URL) ?: "https://y.qq.com/n/ryqq/profile"
        fallbackUrl = intent.getStringExtra(EXTRA_FALLBACK_URL).orEmpty()
        cookieDomain = intent.getStringExtra(EXTRA_COOKIE_DOMAIN) ?: loginUrl
        cookieDomains = intent.getStringArrayListExtra(EXTRA_COOKIE_DOMAINS) ?: emptyList()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0B0D12"))
        }

        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#141821"))
            setPadding(dp(16), dp(36), dp(14), dp(12))
        }

        ViewCompat.setOnApplyWindowInsetsListener(topBar) { v, insets ->
            val sysBars = insets.getInsets(WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.displayCutout())
            v.setPadding(dp(16), maxOf(sysBars.top + dp(10), dp(24)), dp(14), dp(12))
            insets
        }

        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        val titleView = TextView(this).apply {
            text = "Aurune 音源授权 · ${providerDisplayName(provider)}"
            setTextColor(Color.parseColor("#F5E6C4"))
            textSize = 14.5f
        }

        statusView = TextView(this).apply {
            text = "请扫码登录，授权成功后将自动返回 Aurune 同步歌单"
            setTextColor(Color.parseColor("#A5B1C2"))
            textSize = 11.5f
        }

        titleCol.addView(titleView)
        titleCol.addView(statusView)

        val makePillBtn = { label: String, bgHex: String, fgHex: String ->
            Button(this).apply {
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
            setOnClickListener {
                settled = true
                setResult(Activity.RESULT_CANCELED)
                finish()
            }
        }

        topBar.addView(titleCol)
        topBar.addView(doneBtn)
        topBar.addView(cancelBtn)
        root.addView(topBar)

        webView = WebView(this).apply {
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

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        root.addView(webView)
        setContentView(root)

        if (loginUrl.startsWith("https://")) {
            webView.loadUrl(loginUrl)
        }
        mainHandler.postDelayed(cookiePollRunnable, 1500L)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebViewSettings(wv: WebView) {
        val screenWidthDp = resources.displayMetrics.widthPixels / resources.displayMetrics.density
        val isWideTablet = screenWidthDp >= 900f
        // Wide tablets use 100% scale (fixes 25% left-squeeze bug); narrow phones fit desktop login page cleanly
        wv.setInitialScale(if (isWideTablet) 100 else 0)
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            // useWideViewPort + loadWithOverviewMode only on narrow phones; disabled on wide tablets to prevent 25% squeeze!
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

    /**
     * Supports QQ / WeChat OAuth popups (window.open) inside a clean modal dialog sharing the same CookieManager!
     */
    private fun createPopupWebChromeClient(): WebChromeClient = object : WebChromeClient() {
        @SuppressLint("SetJavaScriptEnabled")
        override fun onCreateWindow(
            view: WebView?,
            isDialog: Boolean,
            isUserGesture: Boolean,
            resultMsg: Message?
        ): Boolean {
            if (isFinishing || settled) return false
            val popupWv = WebView(this@IsolatedAuthActivity).apply {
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

            val dlg = Dialog(this@IsolatedAuthActivity, android.R.style.Theme_DeviceDefault_Light_Dialog_NoActionBar).apply {
                setContentView(popupWv)
                window?.setLayout(
                    (resources.displayMetrics.widthPixels * 0.92f).toInt(),
                    (resources.displayMetrics.heightPixels * 0.82f).toInt()
                )
                setOnDismissListener {
                    popupWebViews.remove(popupWv)
                    popupDialogs.remove(this)
                    runCatching { popupWv.destroy() }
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

    /**
     * Ensures full-width desktop login pages fit cleanly on BOTH narrow portrait phones AND wide landscape tablets,
     * AND centers QQ Music's QQ/WeChat QR modal directly in the middle of the visible screen!
     */
    private fun injectResponsiveAndAutoQrHelper(view: WebView?) {
        val wv = view ?: return
        val screenWidthDp = resources.displayMetrics.widthPixels / resources.displayMetrics.density
        val isWideTablet = screenWidthDp >= 900f

        // On wide tablets, ensure desktop page fills screen cleanly; on phones, DO NOT inject width=device-width
        // (which breaks loadWithOverviewMode zoom-to-fit on desktop pages like y.qq.com!).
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
                    var hasQr = document.querySelector('canvas, .m-qr, .qr-code, [class*="qrcode"]');
                    if (hasQr) return;
                    var link = document.querySelector('a[data-action="login"], .m-tophead a[href*="login"]');
                    if (link) link.click();
                  } catch(e) {}
                })();
            """.trimIndent()
            else -> null
        }

        if (triggerJs != null) {
            mainHandler.postDelayed({
                if (!settled && !isFinishing) {
                    runCatching { wv.evaluateJavascript(triggerJs, null) }
                }
            }, 900L)
            mainHandler.postDelayed({
                if (!settled && !isFinishing) {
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
        webView.url?.takeIf { it.startsWith("http") }?.let { sources.add(it) }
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

        // Wait 700ms so companion cookies (uin/wxuin/qm_keyst/__csrf) finish flushing before auto-closing!
        settlingAuth = true
        statusView.text = "已检测到登录成功，正在保存授权凭据…"
        mainHandler.postDelayed({
            if (!settled && !isFinishing) {
                finishWithCollectedCookies(manual = false)
            }
        }, 700L)
    }

    private fun finishWithCollectedCookies(manual: Boolean) {
        if (settled) return
        val merged = collectAllMergedCookies()
        val (completeOk, userId) = detectCompleteAuth(merged)
        if (manual && !completeOk) {
            // If user tapped "完成授权" before cookies settled or on partial auth, warn gently if truly empty
            if (merged.isEmpty()) {
                statusView.text = "尚未检测到登录凭据，请先完成扫码后再点击完成"
                return
            }
        }
        settled = true
        mainHandler.removeCallbacksAndMessages(null)
        for (dlg in popupDialogs.toList()) {
            runCatching { dlg.dismiss() }
        }
        val cookieStr = merged.entries.joinToString("; ") { "${it.key}=${it.value}" }
        val data = Intent().apply {
            putExtra(RESULT_COOKIE, cookieStr)
            putExtra(RESULT_LOGGED_IN, completeOk || (manual && cookieStr.isNotBlank()))
            if (!userId.isNullOrEmpty()) {
                putExtra(RESULT_USER_ID, userId)
            }
        }
        setResult(Activity.RESULT_OK, data)
        finish()
    }

    override fun onDestroy() {
        settled = true
        mainHandler.removeCallbacksAndMessages(null)
        for (dlg in popupDialogs.toList()) {
            runCatching { dlg.dismiss() }
        }
        popupDialogs.clear()
        popupWebViews.clear()
        // Always detach WebView from its parent ViewGroup BEFORE calling destroy() so Chromium
        // AwContents never corrupts MainActivity's shared hardware GPU surface!
        runCatching {
            webView.stopLoading()
            webView.loadUrl("about:blank")
            (webView.parent as? ViewGroup)?.removeView(webView)
            webView.removeAllViews()
            webView.destroy()
        }
        super.onDestroy()
    }
}
