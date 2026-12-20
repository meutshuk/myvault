package com.myvault.plugin

import android.os.SystemClock

/**
 * Where Rust leaves the login the person picked, for the autofill activity to take. It lives
 * only in memory, is taken once, and is dropped after a minute. It never reaches the webview.
 */
object FillHandoff {
  class Login(val username: String, val password: String)

  private const val MAX_AGE_MS = 60_000L
  private var pending: Login? = null
  private var storedAt = 0L

  @Synchronized
  fun put(username: String, password: String) {
    pending = Login(username, password)
    storedAt = SystemClock.elapsedRealtime()
  }

  /** The waiting login, once. `null` if none, or if it is older than a minute. */
  @Synchronized
  fun take(): Login? {
    val login = pending
    pending = null
    return if (login != null && SystemClock.elapsedRealtime() - storedAt <= MAX_AGE_MS) login else null
  }

  @Synchronized
  fun clear() {
    pending = null
  }
}
