package dev.readalong.app

import android.os.Build
import android.os.Bundle
import android.view.ActionMode
import android.view.KeyEvent
import android.view.MotionEvent
import android.webkit.WebView
import android.util.Log
import android.content.Intent
import android.graphics.Color
import android.app.ActivityManager
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.activity.enableEdgeToEdge
import androidx.activity.OnBackPressedCallback
import dev.readalong.native_bridge.KeyDownInterceptor
import dev.readalong.native_bridge.NativeBridgePlugin
import dev.readalong.native_bridge.SelectionMenuSuppressor

internal fun shouldCaptureNativeLearnKey(keyCode: Int): Boolean = when (keyCode) {
    KeyEvent.KEYCODE_VOLUME_DOWN,
    KeyEvent.KEYCODE_VOLUME_UP,
    KeyEvent.KEYCODE_MEDIA_NEXT,
    KeyEvent.KEYCODE_MEDIA_PREVIOUS,
    KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
    KeyEvent.KEYCODE_MEDIA_FAST_FORWARD,
    KeyEvent.KEYCODE_MEDIA_REWIND -> true
    else -> false
}

class MainActivity : TauriActivity(), KeyDownInterceptor {
    private var wv: WebView? = null
    private var interceptVolumeKeysEnabled = false
    private var interceptBackKeyEnabled = false
    private var interceptPageTurnerKeysEnabled = false
    private var keyLearnModeEnabled = false
    // touchmove fires continuously; throttle its dispatch to ~10/s since each one
    // is an evaluateJavascript round-trip into the WebView.
    private val touchMoveThrottleMs = 100L
    private var lastTouchMoveTime = 0L
    // #3297: on Android 14+ the window can gain focus before the WebView has
    // loaded/painted its first frame, leaving a blank screen. Force a single
    // repaint as soon as both the window has focus and the WebView exists —
    // whichever happens last — so the compositor draws the initial frame.
    private var hasWindowFocus = false
    private var didInitialInvalidate = false

    override fun onWebViewCreate(webView: WebView) {
        wv = webView
        // requestFocus() out of touch mode (after a hardware page-turn key)
        // otherwise focuses the page's first focusable node, the a11y skip link
        // at the section start, and scrolls the reader there on every wake (#6967).
        webView.settings.setNeedInitialFocus(false)
        ensureInitialPaint()
        focusWebView()
    }

    // After a cold launch (e.g. a widget tap) nothing holds focus, so the first
    // hardware page-turn key only moves focus into the page and is lost (and
    // focus lands on the a11y skip link, resetting the page to the chapter start).
    private fun focusWebView() {
        if (hasWindowFocus) wv?.requestFocus()
    }

    private fun ensureInitialPaint() {
        val webView = wv ?: return
        if (didInitialInvalidate || !hasWindowFocus) return
        didInitialInvalidate = true
        webView.post { webView.invalidate() }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            hasWindowFocus = true
            ensureInitialPaint()
            focusWebView()
        }
    }

    private val keyEventMap = mapOf(
        KeyEvent.KEYCODE_BACK to "Back",
        KeyEvent.KEYCODE_VOLUME_DOWN to "VolumeDown",
        KeyEvent.KEYCODE_VOLUME_UP to "VolumeUp"
    )

    private val mediaKeyMap = mapOf(
        KeyEvent.KEYCODE_MEDIA_NEXT to "MediaNext",
        KeyEvent.KEYCODE_MEDIA_PREVIOUS to "MediaPrevious",
        KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE to "MediaPlayPause",
        KeyEvent.KEYCODE_MEDIA_FAST_FORWARD to "MediaFastForward",
        KeyEvent.KEYCODE_MEDIA_REWIND to "MediaRewind"
    )

    private fun keyNameFor(keyCode: Int): String =
        keyEventMap[keyCode] ?: mediaKeyMap[keyCode] ?: "Keycode$keyCode"

    private fun forwardKeyToWebView(keyName: String, keyCode: Int) {
        wv?.evaluateJavascript(
            """try { window.onNativeKeyDown("$keyName", $keyCode); } catch (_) {}""",
            null
        )
    }

    override fun interceptVolumeKeys(enabled: Boolean) {
        Log.d("MainActivity", "Intercept volume keys: $enabled")
        interceptVolumeKeysEnabled = enabled
    }

    override fun interceptBackKey(enabled: Boolean) {
        Log.d("MainActivity", "Intercept back key: $enabled")
        interceptBackKeyEnabled = enabled
    }

    override fun interceptPageTurnerKeys(enabled: Boolean) {
        Log.d("MainActivity", "Intercept page turner keys: $enabled")
        interceptPageTurnerKeysEnabled = enabled
    }

    override fun setKeyLearnMode(enabled: Boolean) {
        Log.d("MainActivity", "Key learn mode: $enabled")
        keyLearnModeEnabled = enabled
    }

    // #5427: Chromium presents the system text-selection toolbar
    // (Copy / Share / Select all) through paths that never fire a cancelable
    // contextmenu event, so it can cover Readalong's own annotation toolbar.
    // While the JS side keeps the flag set (reader text is selected), hand
    // the framework a no-op ActionMode so the floating toolbar is never
    // built; selection and drag handles are unaffected.
    override fun onWindowStartingActionMode(
        callback: ActionMode.Callback?,
        type: Int
    ): ActionMode? {
        return SelectionMenuSuppressor.onWindowStartingActionMode(window?.decorView, callback, type)
            ?: super.onWindowStartingActionMode(callback, type)
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        val action = when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> "touchstart"
            MotionEvent.ACTION_UP -> "touchend"
            MotionEvent.ACTION_CANCEL -> "touchcancel"
            MotionEvent.ACTION_POINTER_DOWN -> "touchstart"
            MotionEvent.ACTION_POINTER_UP -> "touchend"
            MotionEvent.ACTION_MOVE -> "touchmove"
            else -> null
        }

        // touchmove fires continuously; throttle its dispatch to ~10/s (each one
        // is an evaluateJavascript round-trip). down/up/cancel always go through.
        val throttledMove = action == "touchmove" &&
            event.eventTime - lastTouchMoveTime < touchMoveThrottleMs
        if (action == "touchmove" && !throttledMove) {
            lastTouchMoveTime = event.eventTime
        }

        action?.takeIf { !throttledMove }?.let { eventType ->
            val pointerIndex = event.actionIndex
            val pointerId = event.getPointerId(pointerIndex)
            val x = event.getX(pointerIndex)
            val y = event.getY(pointerIndex)
            val pressure = event.getPressure(pointerIndex)

            wv?.evaluateJavascript(
                """
                try {
                    if (window.onNativeTouch) {
                        window.onNativeTouch({
                            type: "$eventType",
                            pointerId: $pointerId,
                            x: $x,
                            y: $y,
                            pressure: $pressure,
                            pointerCount: ${event.pointerCount},
                            timestamp: ${event.eventTime}
                        });
                    }
                } catch (err) {
                    console.error('Native touch error:', err);
                }
                """.trimIndent(),
                null
            )
        }

        return super.dispatchTouchEvent(event)
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN) {
            val keyCode = event.keyCode

            // Only keys forwarded natively at runtime are learned natively.
            // Keyboard, D-pad, and remote keys continue to WebView so their
            // DOM identity and complete modifier chord are preserved.
            if (keyLearnModeEnabled && shouldCaptureNativeLearnKey(keyCode)) {
                forwardKeyToWebView(keyNameFor(keyCode), keyCode)
                return true
            }

            // Hardware page turner: intercept media keys when enabled.
            if (interceptPageTurnerKeysEnabled && mediaKeyMap.containsKey(keyCode)) {
                forwardKeyToWebView(mediaKeyMap[keyCode]!!, keyCode)
                return true
            }

            val keyName = keyEventMap[keyCode]
            if (keyName != null) {
                val shouldIntercept = when (keyCode) {
                    KeyEvent.KEYCODE_BACK -> interceptBackKeyEnabled
                    KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.KEYCODE_VOLUME_DOWN ->
                        interceptVolumeKeysEnabled
                    else -> false
                }

                if (shouldIntercept) {
                    forwardKeyToWebView(keyName, keyCode)
                    return true
                }
            }
        }
        return super.dispatchKeyEvent(event)
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        val keyName = keyEventMap[keyCode]
        if (keyName != null) {
            wv?.evaluateJavascript(
                """
                try {
                    window.onNativeKeyDown("$keyName", $keyCode)
                } catch (err) {
                    false
                }
                """.trimIndent()
            ) { result ->
              run {
                if (result.equals("true", ignoreCase = true)) {
                  Log.d("Key Event", "Key event $keyName intercepted")
                }
              }
            }
            return when (keyCode) {
              KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.KEYCODE_VOLUME_DOWN -> {
                  if (interceptVolumeKeysEnabled) {
                      true
                  } else {
                      super.onKeyDown(keyCode, event)
                  }
              }
              KeyEvent.KEYCODE_BACK -> {
                  if (interceptBackKeyEnabled) {
                      true
                  } else {
                      super.onKeyDown(keyCode, event)
                  }
              }
              else -> super.onKeyDown(keyCode, event)
            }
        }
        return super.onKeyDown(keyCode, event)
    }

    companion object {
        init {
            System.loadLibrary("readalonglib")
        }

        private val ONE_SHOT_ACTIONS =
            setOf(Intent.ACTION_VIEW, Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        // Android hands a recreated or relaunched-from-Recents activity the
        // intent it first started with. The plugins read it as they load, so a
        // widget tap or opened file from days ago would run again.
        val alreadyHandled = savedInstanceState != null ||
            intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        if (alreadyHandled && intent.action in ONE_SHOT_ACTIONS) {
            setIntent(Intent(this, javaClass).setAction(Intent.ACTION_MAIN))
        }
        super.onCreate(savedInstanceState)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            setTaskDescription(
                ActivityManager.TaskDescription(
                    getString(R.string.app_name),
                    null,
                    Color.TRANSPARENT
                )
            )
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                OnBackInvokedCallback {
                    Log.d("MainActivity", "Back invoked callback triggered ${interceptBackKeyEnabled}")
                    if (interceptBackKeyEnabled) {
                        Log.d("MainActivity", "Back intercepted (OnBackInvokedCallback)")
                        wv?.evaluateJavascript(
                            """window.onNativeKeyDown("Back", ${KeyEvent.KEYCODE_BACK});""",
                            null
                        )
                    } else {
                        // Readalong: to the background, not closed (narration).
                        moveTaskToBack(true)
                    }
                }
            )
        }

        onBackPressedDispatcher.addCallback(this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (interceptBackKeyEnabled) {
                        Log.d("MainActivity", "Back intercepted (OnBackPressedDispatcher)")
                        wv?.evaluateJavascript(
                            """window.onNativeKeyDown("Back", ${KeyEvent.KEYCODE_BACK});""",
                            null
                        )
                    } else {
                        // Readalong: to the background, not closed (narration)
                        // [back-pressed].
                        moveTaskToBack(true)
                    }
                }
            }
        )
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)

        // Routed through the companion so a file-picker result that arrives
        // before Tauri has instantiated the plugin (activity recreated after
        // a process death behind the picker, #1217) is stashed and replayed
        // from load() instead of being dropped.
        NativeBridgePlugin.deliverActivityResult(requestCode, resultCode, data)
    }

    override fun onNewIntent(intent: Intent) {
        // After a process death this arrives before the plugins exist; they
        // read activity.intent when they load.
        setIntent(intent)
        super.onNewIntent(intent)
    }
}
