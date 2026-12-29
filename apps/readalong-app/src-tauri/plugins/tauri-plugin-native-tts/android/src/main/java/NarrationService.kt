package dev.readalong.native_tts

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
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import app.tauri.plugin.JSObject

internal object MediaSessionActivationState {
    @Volatile
    private var desiredActive = false
    @Volatile
    private var desiredSessionId: String? = null

    @Synchronized
    fun requestActivation(sessionId: String? = null): Boolean {
        val changed = !desiredActive || desiredSessionId != sessionId
        desiredActive = true
        desiredSessionId = sessionId
        return changed
    }

    @Synchronized
    fun requestDeactivation(sessionId: String? = null): Boolean {
        // A replaced controller can finish its asynchronous teardown after the
        // new book has activated. Never let that stale stop win.
        if (sessionId != null && desiredSessionId != null && sessionId != desiredSessionId) {
            return false
        }
        desiredActive = false
        // Deliberately keep desiredSessionId. The idle-shutdown timer and
        // destroy() deactivate with no sessionId, and clearing the owner here
        // made acceptsUpdate() reject every later update from the session that
        // is still on screen. The owner is overwritten by the next activation,
        // which is the only thing that should replace it.
        return true
    }

    fun isActivationDesired(): Boolean = desiredActive

    // Reject updates from a session that has been REPLACED by another book.
    @Synchronized
    fun acceptsUpdate(sessionId: String?): Boolean =
        sessionId == null || desiredSessionId == null || sessionId == desiredSessionId

    @Synchronized
    fun resetForTest() {
        desiredActive = false
        desiredSessionId = null
    }
}

/**
 * Keeps narration running in the background and shows its notification.
 *
 * Readalong: this is deliberately NOT a media service. It creates no media
 * session and has no media button receiver or browser service, so a car or a
 * headset can neither start nor control the book. The phone's notification is
 * the only control outside the app.
 */
class NarrationService : Service() {
    private lateinit var player: ExoPlayer
    private lateinit var audioManager: AudioManager

    // True only between activation (narration started) and deactivation.
    private var sessionActive = false
    private var playing = false

    private val focus = NarrationFocus()
    private var focusRequest: AudioFocusRequest? = null
    private var noisyReceiverRegistered = false

    private val afChangeListener = AudioManager.OnAudioFocusChangeListener { focusChange ->
        Log.i(TAG, "Audio focus changed: $focusChange, playing=$playing")
        when (focusChange) {
            AudioManager.AUDIOFOCUS_GAIN -> if (focus.gained()) play()
            // Spoken audio pauses instead of ducking: speech ducked under
            // speech is unintelligible.
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                focus.lostForNow(playing)
                if (playing) pause()
            }
            AudioManager.AUDIOFOCUS_LOSS -> {
                focus.lost()
                if (playing) pause()
            }
        }
    }

    // Headphones unplugged or Bluetooth dropped: pause and stay paused, so the
    // book does not carry on from the phone's speaker.
    private val becomingNoisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != AudioManager.ACTION_AUDIO_BECOMING_NOISY) return
            focus.forgetResume()
            if (playing) pause()
        }
    }

    companion object {
        private const val TAG = "NarrationService"
        // A new id: Android keeps a channel's old name and settings.
        private const val CHANNEL_ID = "narration_playback"
        private const val NOTIFICATION_ID = 1002
        const val ACTION_ACTIVATE_SESSION = "ACTIVATE_SESSION"
        private const val ACTION_PLAY = "NARRATION_PLAY"
        private const val ACTION_PAUSE = "NARRATION_PAUSE"
        private const val ACTION_PREVIOUS = "NARRATION_PREVIOUS"
        private const val ACTION_STOP = "NARRATION_STOP"

        private val SPOKEN_AUDIO_ATTRIBUTES: AudioAttributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()

        @Volatile
        var pluginEventTrigger: ((String, JSObject) -> Unit)? = null

        // False for audiobooks played by a WebView <audio> element: Chromium
        // takes audio focus for it under this app's uid, and a second request
        // from here would pause the audio the app just started.
        @Volatile
        var ownsAudioFocus: Boolean = true

        @Volatile
        var currentTitle: String = "Read Aloud"
        @Volatile
        var currentArtist: String = "Reading your content"
        @Volatile
        var currentArtwork: Bitmap? = null

        @Volatile
        private var instance: NarrationService? = null

        fun requestActivation(sessionId: String?) {
            // Never carry the previous book's cover into the new session.
            if (MediaSessionActivationState.requestActivation(sessionId)) currentArtwork = null
        }

        fun requestDeactivation(sessionId: String? = null) {
            if (!MediaSessionActivationState.requestDeactivation(sessionId)) return
            val service = instance ?: return
            Handler(Looper.getMainLooper()).post {
                if (!MediaSessionActivationState.isActivationDesired()) {
                    service.deactivateSession()
                }
            }
        }

        // In-process calls, not startService(): that is refused once the app is
        // in the background.
        fun pushMetadata(sessionId: String?, title: String, artist: String, artwork: Bitmap?) {
            if (!MediaSessionActivationState.acceptsUpdate(sessionId)) return
            currentTitle = title
            currentArtist = artist
            if (artwork != null) currentArtwork = artwork
            val service = instance ?: return
            Handler(Looper.getMainLooper()).post {
                if (service.sessionActive) service.showNotification()
            }
        }

        fun pushPlaybackState(sessionId: String?, playing: Boolean) {
            if (!MediaSessionActivationState.acceptsUpdate(sessionId)) return
            val service = instance ?: return
            Handler(Looper.getMainLooper()).post { service.onReportedState(playing) }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        player = ExoPlayer.Builder(this).build()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_ACTIVATE_SESSION -> {
                if (MediaSessionActivationState.isActivationDesired()) {
                    activateSession()
                } else {
                    // A stop can overtake the asynchronous service start.
                    // Satisfy the foreground contract without reviving it.
                    showNotification()
                    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                    stopSelf(startId)
                }
            }
            // A button on a notification that outlived its session.
            else -> if (!sessionActive) stopSelf(startId) else when (intent?.action) {
                ACTION_PLAY -> {
                    focus.forgetResume()
                    if (ownsAudioFocus && !focus.held) requestFocus()
                    play()
                }
                ACTION_PAUSE -> {
                    focus.forgetResume()
                    pause()
                }
                ACTION_PREVIOUS -> pluginEventTrigger?.invoke("media-session-previous", JSObject())
                ACTION_STOP -> stopNarration()
            }
        }
        return START_NOT_STICKY
    }

    // Closing the app ends the narration.
    override fun onTaskRemoved(rootIntent: Intent?) {
        if (sessionActive) stopNarration()
        super.onTaskRemoved(rootIntent)
    }

    private fun play() {
        NativeTTSPlugin.resumeNarrationNow?.invoke()
        pluginEventTrigger?.invoke("media-session-play", JSObject())
        applyPlaybackState(true)
    }

    private fun pause() {
        NativeTTSPlugin.pauseNarrationNow?.invoke()
        pluginEventTrigger?.invoke("media-session-pause", JSObject())
        applyPlaybackState(false)
    }

    private fun stopNarration() {
        NativeTTSPlugin.pauseNarrationNow?.invoke()
        pluginEventTrigger?.invoke("media-session-stop", JSObject())
        // Not waiting for JavaScript, which may be frozen: the notification
        // goes now.
        MediaSessionActivationState.requestDeactivation()
        deactivateSession()
    }

    private fun activateSession() {
        focus.started()
        if (ownsAudioFocus && !focus.held) requestFocus()
        if (!sessionActive) {
            sessionActive = true
            if (!noisyReceiverRegistered) {
                noisyReceiverRegistered = true
                ContextCompat.registerReceiver(
                    this,
                    becomingNoisyReceiver,
                    IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
                    ContextCompat.RECEIVER_NOT_EXPORTED
                )
            }
            // Silent keep-alive track: holds the audio route while the speech
            // comes from the WebView or the TextToSpeech engine.
            player.setMediaItem(MediaItem.fromUri("asset:///silence.mp3"))
            player.repeatMode = Player.REPEAT_MODE_ONE
            player.prepare()
        }
        playing = true
        player.playWhenReady = true
        // Activation arrives through startForegroundService, which requires
        // startForeground promptly.
        showNotification()
    }

    private fun deactivateSession() {
        if (!sessionActive) return
        sessionActive = false
        playing = false
        player.playWhenReady = false
        player.stop()
        focus.forgetResume()
        abandonFocus()
        if (noisyReceiverRegistered) {
            noisyReceiverRegistered = false
            unregisterReceiver(becomingNoisyReceiver)
        }
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    // What the app says it is doing. Play pressed in the app after another app
    // took the audio has to take it back, or both play at once and later calls
    // no longer pause the book.
    private fun onReportedState(isPlaying: Boolean) {
        if (!sessionActive) return
        if (focus.reported(isPlaying) && ownsAudioFocus) requestFocus()
        applyPlaybackState(isPlaying)
    }

    private fun applyPlaybackState(isPlaying: Boolean) {
        if (!sessionActive) return
        playing = isPlaying
        player.playWhenReady = isPlaying
        showNotification()
    }

    private fun requestFocus() {
        val result = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val request = focusRequest ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(SPOKEN_AUDIO_ATTRIBUTES)
                .setWillPauseWhenDucked(true)
                .setOnAudioFocusChangeListener(afChangeListener)
                .build()
                .also { focusRequest = it }
            audioManager.requestAudioFocus(request)
        } else {
            @Suppress("DEPRECATION")
            audioManager.requestAudioFocus(
                afChangeListener,
                AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN
            )
        }
        focus.held = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        if (!focus.held) Log.w(TAG, "Failed to gain audio focus")
    }

    private fun abandonFocus() {
        focus.held = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            focusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
            focusRequest = null
        } else {
            @Suppress("DEPRECATION")
            audioManager.abandonAudioFocus(afChangeListener)
        }
    }

    private fun showNotification() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(CHANNEL_ID, "Narration", NotificationManager.IMPORTANCE_LOW)
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
        // A throw means the service never becomes foreground and the system
        // reclaims it, so it is logged loudly.
        try {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                buildNotification(),
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
            )
        } catch (e: Exception) {
            Log.e(TAG, "startForeground failed", e)
        }
    }

    private fun action(name: String): PendingIntent = PendingIntent.getService(
        this,
        name.hashCode(),
        Intent(this, NarrationService::class.java).setAction(name),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    private fun buildNotification(): Notification {
        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(currentTitle)
            .setContentText(currentArtist)
            .setLargeIcon(currentArtwork)
            .setSmallIcon(R.drawable.notification_icon)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setOngoing(playing)
            .setDeleteIntent(action(ACTION_STOP))
            .addAction(android.R.drawable.ic_media_previous, "Back", action(ACTION_PREVIOUS))
        if (playing) {
            builder.addAction(android.R.drawable.ic_media_pause, "Pause", action(ACTION_PAUSE))
        } else {
            builder.addAction(android.R.drawable.ic_media_play, "Play", action(ACTION_PLAY))
        }
        builder.addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", action(ACTION_STOP))
        packageManager.getLaunchIntentForPackage(packageName)?.let {
            builder.setContentIntent(
                PendingIntent.getActivity(
                    this,
                    0,
                    it,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
            )
        }
        return builder.build()
    }

    override fun onDestroy() {
        instance = null
        if (noisyReceiverRegistered) {
            noisyReceiverRegistered = false
            unregisterReceiver(becomingNoisyReceiver)
        }
        abandonFocus()
        player.release()
        super.onDestroy()
    }
}
