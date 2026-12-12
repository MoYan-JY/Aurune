// SPDX-License-Identifier: GPL-3.0-only

package com.meloharbor.aurune.playback

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.core.app.NotificationCompat
import androidx.media.app.NotificationCompat.MediaStyle
import androidx.media.session.MediaButtonReceiver
import com.meloharbor.aurune.MainActivity
import com.meloharbor.aurune.R
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Foreground MediaPlaybackService:
 * - Declares FOREGROUND_SERVICE_MEDIA_PLAYBACK for Android 14/15 background audio survival.
 * - Exposes AndroidX MediaSessionCompat (lock screen cover, seek bar, Bluetooth AVRCP controls).
 * - Manages AudioFocus (duck/pause on calls or other players) & ACTION_AUDIO_BECOMING_NOISY (headphone unplug).
 * - Holds PARTIAL_WAKE_LOCK only while playing; auto-releases after 30s of pause to prevent battery drain.
 */
class MediaPlaybackService : Service() {

    companion object {
        const val CHANNEL_ID = "aurune_media_playback"
        const val NOTIFICATION_ID = 2401
        const val ACTION_START_OR_UPDATE = "com.meloharbor.aurune.MEDIA_UPDATE"
        const val ACTION_STOP = "com.meloharbor.aurune.MEDIA_STOP"
        const val ACTION_CMD_PREV = "com.meloharbor.aurune.CMD_PREV"
        const val ACTION_CMD_TOGGLE = "com.meloharbor.aurune.CMD_TOGGLE"
        const val ACTION_CMD_NEXT = "com.meloharbor.aurune.CMD_NEXT"

        @Volatile
        var isActivelyPlaying: Boolean = false
            private set

        @Volatile
        var onMediaCommand: ((command: String, value: Long?) -> Unit)? = null

        @Volatile
        var onAudioNoisy: (() -> Unit)? = null
    }

    private lateinit var mediaSession: MediaSessionCompat
    private lateinit var audioManager: AudioManager
    private var focusRequest: AudioFocusRequest? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private val coverExecutor = Executors.newSingleThreadExecutor()

    private var currentTitle: String = "Aurune"
    private var currentArtist: String = ""
    private var currentAlbum: String = ""
    @Volatile
    private var currentCoverUrl: String? = null
    @Volatile
    private var currentCoverBitmap: Bitmap? = null
    @Volatile
    private var isDestroyedFlag: Boolean = false
    private var currentPositionMs: Long = 0L
    private var currentDurationMs: Long = 0L
    private var isForegroundActive: Boolean = false
    private var lastNotifSignature: String = ""

    private val releaseWakeLockRunnable = Runnable {
        releaseWakeLock()
    }

    private val noisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
                isActivelyPlaying = false
                onAudioNoisy?.invoke()
                updatePlaybackState(false, currentPositionMs)
                postNotification()
            }
        }
    }

    // NOTE: AudioFocus is intentionally NOT requested by MediaPlaybackService!
    // Actual audio decoding runs inside Android WebView's Chromium media engine, which already
    // acquires & releases Android AudioFocus automatically for <audio> / AudioContext.
    // Calling audioManager.requestAudioFocus(AUDIOFOCUS_GAIN) here steals AudioFocus AWAY from
    // our own WebView <audio> 30ms after playback begins (causing a brief "click" pop and instant
    // silent pause at 0:00!). MediaPlaybackService solely manages ForegroundService survival,
    // MediaSessionCompat lockscreen/AVRCP controls, ACTION_AUDIO_BECOMING_NOISY, and WakeLock.

    override fun onCreate() {
        super.onCreate()
        audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        createNotificationChannel()
        initMediaSession()
        val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(noisyReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("DEPRECATION")
            registerReceiver(noisyReceiver, filter)
        }
    }

    private fun createNotificationChannel() {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Aurune 音乐播放控制",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "锁屏、通知栏与蓝牙线控播放状态"
            setShowBadge(false)
        }
        manager.createNotificationChannel(channel)
    }

    private fun initMediaSession() {
        mediaSession = MediaSessionCompat(this, "AuruneMediaSession").apply {
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() {
                    onMediaCommand?.invoke("play", null)
                }
                override fun onPause() {
                    onMediaCommand?.invoke("pause", null)
                }
                override fun onSkipToNext() {
                    onMediaCommand?.invoke("next", null)
                }
                override fun onSkipToPrevious() {
                    onMediaCommand?.invoke("prev", null)
                }
                override fun onSeekTo(pos: Long) {
                    onMediaCommand?.invoke("seek", pos)
                }
                override fun onStop() {
                    onMediaCommand?.invoke("pause", null)
                }
            })
            isActive = true
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        MediaButtonReceiver.handleIntent(mediaSession, intent)
        when (intent.action) {
            ACTION_STOP -> {
                isActivelyPlaying = false
                isForegroundActive = false
                lastNotifSignature = ""
                abandonAudioFocus()
                releaseWakeLock()
                runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_CMD_PREV -> onMediaCommand?.invoke("prev", null)
            ACTION_CMD_TOGGLE -> onMediaCommand?.invoke("toggle", null)
            ACTION_CMD_NEXT -> onMediaCommand?.invoke("next", null)
            ACTION_START_OR_UPDATE -> {
                val nextTitle = intent.getStringExtra("title") ?: currentTitle
                val nextArtist = intent.getStringExtra("artist") ?: currentArtist
                val nextAlbum = intent.getStringExtra("album") ?: currentAlbum
                val trackChanged = nextTitle != currentTitle || nextArtist != currentArtist
                currentTitle = nextTitle
                currentArtist = nextArtist
                currentAlbum = nextAlbum
                val nextCover = intent.getStringExtra("coverUrl")
                val playing = intent.getBooleanExtra("playing", false)
                val incomingPosMs = intent.getLongExtra("positionMs", currentPositionMs).coerceAtLeast(0L)
                val incomingDurMs = intent.getLongExtra("durationMs", 0L).coerceAtLeast(0L)
                currentPositionMs = incomingPosMs
                if (incomingDurMs > 0L) {
                    currentDurationMs = incomingDurMs
                } else if (trackChanged) {
                    currentDurationMs = 0L
                }
                if (trackChanged && nextCover != currentCoverUrl) {
                    currentCoverBitmap = null
                    if (nextCover.isNullOrBlank()) {
                        currentCoverUrl = null
                    }
                }
                isActivelyPlaying = playing
                mediaSession.isActive = true

                if (playing) {
                    acquireWakeLock()
                } else {
                    scheduleWakeLockRelease()
                }

                updateMetadata()
                updatePlaybackState(playing, currentPositionMs)

                // Only re-promote foreground notification when visual metadata / play state changes
                // (pure position/duration updates go strictly to MediaSessionCompat with zero SystemUI churn!).
                val notifSig = "$currentTitle|$currentArtist|$currentAlbum|$playing|${nextCover.orEmpty()}"
                if (!isForegroundActive || notifSig != lastNotifSignature) {
                    lastNotifSignature = notifSig
                    if (promoteForeground()) {
                        isForegroundActive = true
                    }
                }

                if (!nextCover.isNullOrBlank() && nextCover != currentCoverUrl) {
                    currentCoverUrl = nextCover
                    fetchCoverAsync(nextCover)
                }
            }
        }
        return START_NOT_STICKY
    }

    private fun abandonAudioFocus() {
        focusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
        focusRequest = null
    }

    private fun acquireWakeLock() {
        mainHandler.removeCallbacks(releaseWakeLockRunnable)
        if (wakeLock == null) {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Aurune::MediaPlaybackWakeLock").apply {
                setReferenceCounted(false)
            }
        }
        if (wakeLock?.isHeld == false) {
            wakeLock?.acquire(6 * 60 * 60 * 1000L)
        }
        runCatching {
            if (wifiLock == null) {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                } else {
                    @Suppress("DEPRECATION")
                    WifiManager.WIFI_MODE_FULL_HIGH_PERF
                }
                wifiLock = wm?.createWifiLock(mode, "Aurune::MediaStreamWifiLock")?.apply {
                    setReferenceCounted(false)
                }
            }
            if (wifiLock?.isHeld == false) {
                wifiLock?.acquire()
            }
        }
    }

    private fun scheduleWakeLockRelease() {
        mainHandler.removeCallbacks(releaseWakeLockRunnable)
        mainHandler.postDelayed(releaseWakeLockRunnable, 30_000L)
    }

    private fun releaseWakeLock() {
        mainHandler.removeCallbacks(releaseWakeLockRunnable)
        if (wakeLock?.isHeld == true) {
            wakeLock?.release()
        }
        runCatching {
            if (wifiLock?.isHeld == true) {
                wifiLock?.release()
            }
        }
    }

    private fun updateMetadata() {
        val builder = MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, currentTitle)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, currentArtist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, currentAlbum)
            .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, currentDurationMs)
        currentCoverBitmap?.let {
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, it)
        }
        mediaSession.setMetadata(builder.build())
    }

    private fun updatePlaybackState(playing: Boolean, positionMs: Long) {
        val actions = PlaybackStateCompat.ACTION_PLAY or
            PlaybackStateCompat.ACTION_PAUSE or
            PlaybackStateCompat.ACTION_PLAY_PAUSE or
            PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
            PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or
            PlaybackStateCompat.ACTION_SEEK_TO
        val state = if (playing) PlaybackStateCompat.STATE_PLAYING else PlaybackStateCompat.STATE_PAUSED
        val clampedPos = if (currentDurationMs > 0L) positionMs.coerceIn(0L, currentDurationMs) else positionMs.coerceAtLeast(0L)
        val pb = PlaybackStateCompat.Builder()
            .setActions(actions)
            .setState(state, clampedPos, if (playing) 1.0f else 0f, SystemClock.elapsedRealtime())
            .build()
        mediaSession.setPlaybackState(pb)
    }

    private fun buildNotification(): Notification {
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPending = PendingIntent.getActivity(
            this, 0, launchIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        fun actionPending(action: String, reqCode: Int): PendingIntent {
            val i = Intent(this, MediaPlaybackService::class.java).setAction(action)
            return PendingIntent.getService(this, reqCode, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }

        val toggleIcon = if (isActivelyPlaying) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play
        val toggleLabel = if (isActivelyPlaying) "暂停" else "播放"

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(currentTitle)
            .setContentText(currentArtist.ifBlank { currentAlbum })
            .setSmallIcon(R.drawable.ic_stat_aurune_music)
            .setLargeIcon(currentCoverBitmap)
            .setContentIntent(contentPending)
            .setOngoing(isActivelyPlaying)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(android.R.drawable.ic_media_previous, "上一首", actionPending(ACTION_CMD_PREV, 1))
            .addAction(toggleIcon, toggleLabel, actionPending(ACTION_CMD_TOGGLE, 2))
            .addAction(android.R.drawable.ic_media_next, "下一首", actionPending(ACTION_CMD_NEXT, 3))
            .setStyle(
                MediaStyle()
                    .setMediaSession(mediaSession.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2)
            )
            .build()
    }

    private fun promoteForeground(): Boolean {
        val notif = buildNotification()
        return runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
            } else {
                startForeground(NOTIFICATION_ID, notif)
            }
            true
        }.getOrElse {
            runCatching { postNotification() }
            false
        }
    }

    private fun postNotification() {
        if (isDestroyedFlag) return
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        runCatching { manager.notify(NOTIFICATION_ID, buildNotification()) }
    }

    private fun fetchCoverAsync(urlStr: String) {
        val parsed = runCatching { URL(urlStr) }.getOrNull() ?: return
        if (!parsed.userInfo.isNullOrEmpty()) return
        val scheme = parsed.protocol.lowercase()
        val host = parsed.host.lowercase()
        val isLocalProxy = scheme == "http" && host == "127.0.0.1"
        val isSafeHttps = scheme == "https" &&
            !com.meloharbor.aurune.network.SafeNetworkGuard.isBlockedHostLiteral(host)
        if (!isLocalProxy && !isSafeHttps) return
        coverExecutor.execute {
            var conn: HttpURLConnection? = null
            try {
                if (isSafeHttps) {
                    val addrs = runCatching { java.net.InetAddress.getAllByName(host) }.getOrNull()
                    if (addrs == null || addrs.isEmpty() || addrs.any {
                            com.meloharbor.aurune.network.SafeNetworkGuard.isBlockedAddress(it)
                        }
                    ) {
                        return@execute
                    }
                }
                conn = (parsed.openConnection() as HttpURLConnection).apply {
                    connectTimeout = 4000
                    readTimeout = 4000
                    instanceFollowRedirects = false
                }
                val bytes = conn.inputStream.use { stream ->
                    com.meloharbor.aurune.network.SafeNetworkGuard.readBoundedBytes(stream, 3 * 1024 * 1024)
                } ?: return@execute
                // Decode bounds first & downsample to <= 512px to avoid OOM / Binder TransactionTooLargeException
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                var sample = 1
                val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
                while (maxDim > 0 && (maxDim / sample) > 512) {
                    sample *= 2
                }
                val opts = BitmapFactory.Options().apply { inSampleSize = sample }
                val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
                if (bmp != null && !isDestroyedFlag && currentCoverUrl == urlStr) {
                    currentCoverBitmap = bmp
                    mainHandler.post {
                        if (!isDestroyedFlag && currentCoverUrl == urlStr) {
                            updateMetadata()
                            postNotification()
                        }
                    }
                }
            } catch (_: Throwable) {
                // Keep default artwork
            } finally {
                runCatching { conn?.disconnect() }
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        isDestroyedFlag = true
        mainHandler.removeCallbacksAndMessages(null)
        try {
            unregisterReceiver(noisyReceiver)
        } catch (_: Throwable) {
        }
        isActivelyPlaying = false
        isForegroundActive = false
        abandonAudioFocus()
        releaseWakeLock()
        mediaSession.isActive = false
        mediaSession.release()
        coverExecutor.shutdownNow()
        super.onDestroy()
    }
}
