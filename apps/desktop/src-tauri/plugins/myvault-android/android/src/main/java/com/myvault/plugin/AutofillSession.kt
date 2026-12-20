package com.myvault.plugin

import android.os.SystemClock
import android.view.autofill.AutofillId

/**
 * What the autofill service and activity tell the app, and what Rust reads back. It is
 * process memory only. The fill request holds field ids and the asker, never a secret. The
 * save request holds the typed password until Rust takes it, once, after the vault is
 * unlocked; it is dropped after ten minutes either way.
 */
object AutofillSession {
  private const val FILL_MAX_AGE_MS = 120_000L
  private const val SAVE_MAX_AGE_MS = 600_000L

  class Fill(
    val callerPackage: String,
    val webDomain: String?,
    val webScheme: String?,
    val crossOriginFrame: Boolean,
    val usernameId: AutofillId?,
    val passwordId: AutofillId?,
  ) {
    internal val at = SystemClock.elapsedRealtime()
  }

  class Save(
    val callerPackage: String,
    val webDomain: String?,
    val webScheme: String?,
    val crossOriginFrame: Boolean,
    val username: String,
    val password: String,
  ) {
    internal val at = SystemClock.elapsedRealtime()
  }

  private var fill: Fill? = null
  private var save: Save? = null

  @Synchronized fun startFill(value: Fill) {
    fill = value
    FillHandoff.clear()
  }

  @Synchronized fun currentFill(): Fill? {
    val current = fill ?: return null
    if (SystemClock.elapsedRealtime() - current.at > FILL_MAX_AGE_MS) {
      fill = null
      return null
    }
    return current
  }

  @Synchronized fun endFill() {
    fill = null
  }

  @Synchronized fun startSave(value: Save) {
    save = value
  }

  @Synchronized fun hasSave(): Boolean = currentSave() != null

  /** Metadata about the waiting save, without the password. */
  @Synchronized fun currentSave(): Save? {
    val current = save ?: return null
    if (SystemClock.elapsedRealtime() - current.at > SAVE_MAX_AGE_MS) {
      save = null
      return null
    }
    return current
  }

  /** The save, once. */
  @Synchronized fun takeSave(): Save? {
    val current = currentSave()
    save = null
    return current
  }

  @Synchronized fun clearAll() {
    fill = null
    save = null
    FillHandoff.clear()
  }
}
