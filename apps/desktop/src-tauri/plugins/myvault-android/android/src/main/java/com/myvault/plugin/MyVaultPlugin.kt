package com.myvault.plugin

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.IntentFilter
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import android.view.autofill.AutofillManager
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class LifecycleArgs {
  var limitMs: Long = -1
  var unlocked: Boolean = false
}

@InvokeArg
class DeliverArgs {
  lateinit var username: String
  lateinit var password: String
}

@InvokeArg
class EnrollArgs {
  lateinit var deviceKey: String
}

@InvokeArg
class DecryptArgs {
  lateinit var iv: String
  lateinit var ciphertext: String
}

/** How a prompt ended; the names match `Outcome` in the Rust side of the plugin. */
private enum class Outcome(val wire: String) {
  OK("ok"), CANCELLED("cancelled"), LOCKOUT("lockout"), INVALIDATED("invalidated"), ERROR("error")
}

/**
 * MyVault's native hooks. The webview cannot call these: the Rust core wraps each one in
 * its own narrow command (see `commands/autofill.rs`).
 */
@TauriPlugin
class MyVaultPlugin(private val activity: Activity) : Plugin(activity) {

  // ---- Locking when the app leaves the screen -------------------------------------------
  //
  // Rust decides and locks; this only keeps time and covers the screen. `stoppedAt` is when
  // the activity stopped (0 while it is in view). `mustLock` is set when the screen turns
  // off, or when the app comes back after the limit with the vault open. While it is set the
  // webview is covered by an opaque view, so nothing from the vault shows before Rust has
  // locked and the lock screen has drawn.
  private var limitMs = -1L
  private var vaultUnlocked = false
  private var stoppedAt = 0L
  private var mustLock: String? = null
  private var veil: View? = null

  private val screenOff = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      synchronized(this@MyVaultPlugin) {
        if (mustLock == null) mustLock = "screen_off"
      }
    }
  }

  override fun load(webView: WebView) {
    ContextCompat.registerReceiver(
      activity, screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF), ContextCompat.RECEIVER_NOT_EXPORTED,
    )
  }

  override fun onDestroy() {
    try {
      activity.unregisterReceiver(screenOff)
    } catch (_: IllegalArgumentException) {
      // Already gone.
    }
  }

  @Synchronized
  override fun onStop() {
    stoppedAt = SystemClock.elapsedRealtime()
  }

  override fun onResume() {
    val cover: Boolean
    synchronized(this) {
      val away = stoppedAt != 0L && limitMs >= 0 && SystemClock.elapsedRealtime() - stoppedAt >= limitMs
      stoppedAt = 0
      if (away && mustLock == null) mustLock = "background"
      cover = mustLock != null && vaultUnlocked
    }
    if (cover) showVeil()
  }

  /** What Rust needs to decide: whether a lock is due and how long the app has been away. */
  @Command
  fun lifecycleState(invoke: Invoke) {
    val args = invoke.parseArgs(LifecycleArgs::class.java)
    val result = JSObject()
    synchronized(this) {
      limitMs = args.limitMs
      vaultUnlocked = args.unlocked
      val away = if (stoppedAt != 0L) SystemClock.elapsedRealtime() - stoppedAt else 0L
      result.put("backgroundedMs", away)
      mustLock?.let { result.put("mustLock", it) }
    }
    invoke.resolve(result)
  }

  /** Rust has locked: take the cover off once the lock screen has had time to draw. */
  @Command
  fun lifecycleLocked(invoke: Invoke) {
    synchronized(this) { mustLock = null }
    activity.runOnUiThread {
      veil?.postDelayed({ hideVeil() }, 400)
    }
    invoke.resolve()
  }

  private fun showVeil() {
    activity.runOnUiThread {
      if (veil != null) return@runOnUiThread
      val cover = View(activity)
      val styled = activity.theme.obtainStyledAttributes(intArrayOf(android.R.attr.windowBackground))
      cover.background = styled.getDrawable(0)
      styled.recycle()
      cover.isClickable = true
      cover.isFocusable = true
      (activity.window.decorView as ViewGroup).addView(
        cover, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
      )
      veil = cover
    }
  }

  private fun hideVeil() {
    veil?.let { (it.parent as? ViewGroup)?.removeView(it) }
    veil = null
  }

  /** True when this phone supports autofill and MyVault is the service the person picked. */
  @Command
  fun autofillStatus(invoke: Invoke) {
    val manager = activity.getSystemService(AutofillManager::class.java)
    val chosen = Settings.Secure.getString(activity.contentResolver, "autofill_service")
    val enabled = chosen != null &&
      ComponentName.unflattenFromString(chosen)?.packageName == activity.packageName
    val result = JSObject()
    result.put("supported", manager?.isAutofillSupported == true)
    result.put("enabled", enabled)
    invoke.resolve(result)
  }

  /** Opens the system screen that asks to make MyVault the autofill service. */
  @Command
  fun openAutofillSettings(invoke: Invoke) {
    val intent = Intent(
      Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE,
      Uri.parse("package:${activity.packageName}")
    )
    activity.startActivity(intent)
    invoke.resolve()
  }

  // --- Biometric unlock -------------------------------------------------------------------
  //
  // The Rust core keeps a random device key that wraps the Vault Key. This class only holds
  // the Keystore key that protects that device key. The Keystore key needs a strong
  // biometric for every use and dies when the phone's fingerprints or faces change, so the
  // stored copy of the device key is useless without the person (or after a change).

  private val keyStore: KeyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }

  private fun strongAvailable(): Boolean =
    BiometricManager.from(activity)
      .canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) ==
      BiometricManager.BIOMETRIC_SUCCESS

  @Command
  fun biometricStatus(invoke: Invoke) {
    val result = JSObject()
    result.put("strongAvailable", strongAvailable())
    // The restart counter: Rust treats a different number as "the phone restarted".
    val boots = Settings.Global.getInt(activity.contentResolver, Settings.Global.BOOT_COUNT, -1)
    if (boots >= 0) result.put("bootCount", boots)
    invoke.resolve(result)
  }

  private fun newKey(): SecretKey {
    fun build(strongBox: Boolean): SecretKey {
      val spec = KeyGenParameterSpec.Builder(
        KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .setUserAuthenticationRequired(true)
        .setInvalidatedByBiometricEnrollment(true)
      if (android.os.Build.VERSION.SDK_INT >= 30) {
        // Every use needs a fresh strong biometric; the device PIN is not accepted.
        spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
      }
      if (strongBox && android.os.Build.VERSION.SDK_INT >= 28) spec.setIsStrongBoxBacked(true)
      val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
      generator.init(spec.build())
      return generator.generateKey()
    }
    return try {
      build(strongBox = true)
    } catch (_: StrongBoxUnavailableException) {
      build(strongBox = false)
    }
  }

  private fun deleteKey() {
    if (keyStore.containsAlias(KEY_ALIAS)) keyStore.deleteEntry(KEY_ALIAS)
  }

  /** Shows the prompt bound to `cipher` and reports how it ended. Runs on the main thread. */
  private fun authenticate(
    title: String,
    cipher: Cipher,
    done: (Outcome, Cipher?, Int) -> Unit
  ) {
    val host = activity as? FragmentActivity
    if (host == null) {
      done(Outcome.ERROR, null, 0)
      return
    }
    host.runOnUiThread {
      var failures = 0
      val callback = object : BiometricPrompt.AuthenticationCallback() {
        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
          done(Outcome.OK, result.cryptoObject?.cipher, failures)
        }

        override fun onAuthenticationFailed() {
          failures += 1
        }

        override fun onAuthenticationError(code: Int, message: CharSequence) {
          val outcome = when (code) {
            BiometricPrompt.ERROR_LOCKOUT, BiometricPrompt.ERROR_LOCKOUT_PERMANENT -> Outcome.LOCKOUT
            BiometricPrompt.ERROR_USER_CANCELED,
            BiometricPrompt.ERROR_NEGATIVE_BUTTON,
            BiometricPrompt.ERROR_CANCELED -> Outcome.CANCELLED
            else -> Outcome.ERROR
          }
          done(outcome, null, failures)
        }
      }
      val info = BiometricPrompt.PromptInfo.Builder()
        .setTitle(title)
        .setNegativeButtonText("Use master password")
        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
        .setConfirmationRequired(false)
        .build()
      BiometricPrompt(host, ContextCompat.getMainExecutor(activity), callback)
        .authenticate(info, BiometricPrompt.CryptoObject(cipher))
    }
  }

  @Command
  fun biometricEnroll(invoke: Invoke) {
    val args = invoke.parseArgs(EnrollArgs::class.java)
    val deviceKey = Base64.decode(args.deviceKey, Base64.NO_WRAP)
    fun finish(outcome: Outcome, iv: ByteArray? = null, ciphertext: ByteArray? = null) {
      deviceKey.fill(0)
      val result = JSObject()
      result.put("outcome", outcome.wire)
      if (iv != null && ciphertext != null) {
        result.put("iv", Base64.encodeToString(iv, Base64.NO_WRAP))
        result.put("ciphertext", Base64.encodeToString(ciphertext, Base64.NO_WRAP))
      }
      invoke.resolve(result)
    }
    if (!strongAvailable()) {
      finish(Outcome.ERROR)
      return
    }
    val cipher = try {
      deleteKey()
      Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.ENCRYPT_MODE, newKey()) }
    } catch (_: Exception) {
      deleteKey()
      finish(Outcome.ERROR)
      return
    }
    authenticate("Turn on biometric unlock", cipher) { outcome, authed, _ ->
      if (outcome != Outcome.OK || authed == null) {
        deleteKey()
        finish(outcome)
        return@authenticate
      }
      try {
        finish(Outcome.OK, authed.iv, authed.doFinal(deviceKey))
      } catch (_: Exception) {
        deleteKey()
        finish(Outcome.ERROR)
      }
    }
  }

  @Command
  fun biometricDecrypt(invoke: Invoke) {
    val args = invoke.parseArgs(DecryptArgs::class.java)
    fun finish(outcome: Outcome, deviceKey: ByteArray? = null, failures: Int = 0) {
      val result = JSObject()
      result.put("outcome", outcome.wire)
      result.put("failures", failures)
      if (deviceKey != null) {
        result.put("deviceKey", Base64.encodeToString(deviceKey, Base64.NO_WRAP))
        deviceKey.fill(0)
      }
      invoke.resolve(result)
    }
    val cipher = try {
      val key = keyStore.getKey(KEY_ALIAS, null) as? SecretKey
      if (key == null) {
        finish(Outcome.INVALIDATED)
        return
      }
      val iv = Base64.decode(args.iv, Base64.NO_WRAP)
      Cipher.getInstance(TRANSFORMATION)
        .apply { init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv)) }
    } catch (_: KeyPermanentlyInvalidatedException) {
      // A fingerprint or face was added or removed: the key is dead, as designed.
      deleteKey()
      finish(Outcome.INVALIDATED)
      return
    } catch (_: Exception) {
      finish(Outcome.ERROR)
      return
    }
    val sealed = Base64.decode(args.ciphertext, Base64.NO_WRAP)
    authenticate("Unlock MyVault", cipher) { outcome, authed, failures ->
      if (outcome != Outcome.OK || authed == null) {
        finish(outcome, failures = failures)
        return@authenticate
      }
      try {
        finish(Outcome.OK, authed.doFinal(sealed), failures)
      } catch (_: Exception) {
        finish(Outcome.ERROR, failures = failures)
      }
    }
  }

  /**
   * What autofill is waiting for the app: a fill (the person must pick a login), a save (a
   * login was typed in another app), or nothing. No secret is in the answer.
   */
  @Command
  fun autofillPending(invoke: Invoke) {
    val result = JSObject()
    val fill = AutofillSession.currentFill()
    val save = AutofillSession.currentSave()
    val (kind, who) = when {
      fill != null -> "fill" to fill.asRequest()
      save != null -> "save" to JSObject().apply {
        put("callerPackage", save.callerPackage)
        save.webDomain?.let { put("webDomain", it) }
        save.webScheme?.let { put("webScheme", it) }
        put("crossOriginFrame", save.crossOriginFrame)
      }
      else -> "none" to null
    }
    result.put("kind", kind)
    who?.let { result.put("request", it) }
    invoke.resolve(result)
  }

  private fun AutofillSession.Fill.asRequest() = JSObject().apply {
    put("callerPackage", callerPackage)
    webDomain?.let { put("webDomain", it) }
    webScheme?.let { put("webScheme", it) }
    put("crossOriginFrame", crossOriginFrame)
  }

  /** Rust takes the typed login, once, to keep in Rust until the person confirms or locks. */
  @Command
  fun autofillTakeSave(invoke: Invoke) {
    val save = AutofillSession.takeSave()
    val result = JSObject()
    if (save != null) {
      result.put("username", save.username)
      result.put("password", save.password)
    }
    invoke.resolve(result)
  }

  /**
   * Rust hands over the login the person picked. It waits in [FillHandoff] for the autofill
   * activity, and MyVault steps back so the app being filled shows again.
   */
  @Command
  fun autofillDeliver(invoke: Invoke) {
    val args = invoke.parseArgs(DeliverArgs::class.java)
    FillHandoff.put(args.username, args.password)
    stepBack()
    invoke.resolve()
  }

  /** The person gave up on the fill or the save. */
  @Command
  fun autofillCancel(invoke: Invoke) {
    val hadFill = AutofillSession.currentFill() != null
    AutofillSession.clearAll()
    if (hadFill) stepBack()
    invoke.resolve()
  }

  private fun stepBack() {
    activity.runOnUiThread { activity.moveTaskToBack(true) }
  }

  @Command
  fun biometricDeleteKey(invoke: Invoke) {
    try {
      deleteKey()
    } catch (_: Exception) {
      // Nothing to delete, or the Keystore is unavailable; either way no key is usable.
    }
    invoke.resolve()
  }

  private companion object {
    const val ANDROID_KEYSTORE = "AndroidKeyStore"
    const val KEY_ALIAS = "myvault_device_unlock"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
  }
}
