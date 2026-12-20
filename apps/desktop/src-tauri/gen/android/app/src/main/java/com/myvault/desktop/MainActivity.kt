package com.myvault.desktop

import android.os.Bundle
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // Every screen is a vault screen: keep them out of screenshots, screen recordings and the
    // recents thumbnail. Debug builds stay capturable so the app can be inspected while
    // developing.
    if (!BuildConfig.DEBUG) {
      window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
    }
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  // The page lives between the system bars and above the keyboard. Android's WebView does
  // not report the gesture bar through env(safe-area-inset-*), so the padding is applied
  // here instead of in CSS. The window background (see themes.xml) fills the bar areas.
  override fun onWebViewCreate(webView: WebView) {
    ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      // A WebView ignores its own padding, so the insets become margins.
      (view.layoutParams as? ViewGroup.MarginLayoutParams)?.let { params ->
        params.setMargins(bars.left, bars.top, bars.right, bars.bottom)
        view.layoutParams = params
      }
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(webView)
  }
}
