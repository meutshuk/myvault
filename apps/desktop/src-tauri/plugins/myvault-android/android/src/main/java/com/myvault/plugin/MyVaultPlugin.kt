package com.myvault.plugin

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.view.autofill.AutofillManager
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

/**
 * MyVault's native hooks. The webview cannot call these: the Rust core wraps each one in
 * its own narrow command (see `commands/autofill.rs`).
 */
@TauriPlugin
class MyVaultPlugin(private val activity: Activity) : Plugin(activity) {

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
}
