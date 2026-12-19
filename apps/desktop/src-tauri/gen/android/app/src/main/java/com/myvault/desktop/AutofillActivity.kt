package com.myvault.desktop

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.service.autofill.Dataset
import android.view.autofill.AutofillId
import android.view.autofill.AutofillManager
import android.view.autofill.AutofillValue
import android.widget.RemoteViews
import com.myvault.plugin.AutofillSession
import com.myvault.plugin.FillHandoff

/**
 * The step between a fill request and MyVault's own screens. It has no screen. It records who
 * is asking, opens MyVault (which unlocks and lets the person pick a login), and waits in the
 * background of the app being filled. When MyVault steps back, this takes the login the person
 * picked, once, and returns it as the fill result. If nothing was picked it returns nothing.
 */
class AutofillActivity : Activity() {
  private var openedApp = false
  private var leftOnce = false

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val caller = intent.getStringExtra(EXTRA_CALLER)
    if (caller == null) {
      finishWith(null)
      return
    }
    AutofillSession.startFill(
      AutofillSession.Fill(
        callerPackage = caller,
        webDomain = intent.getStringExtra(EXTRA_DOMAIN),
        webScheme = intent.getStringExtra(EXTRA_SCHEME),
        crossOriginFrame = intent.getBooleanExtra(EXTRA_CROSS_ORIGIN, false),
        usernameId = autofillId(EXTRA_USERNAME_ID),
        passwordId = autofillId(EXTRA_PASSWORD_ID),
      ),
    )
    openedApp = true
    startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  override fun onPause() {
    super.onPause()
    if (openedApp) leftOnce = true
  }

  override fun onResume() {
    super.onResume()
    // The first resume is before MyVault shows. A later one means MyVault stepped back.
    if (!leftOnce) return
    val fill = AutofillSession.currentFill()
    val login = FillHandoff.take()
    AutofillSession.endFill()
    finishWith(if (fill != null && login != null) result(fill, login) else null)
  }

  private fun result(fill: AutofillSession.Fill, login: FillHandoff.Login): Dataset {
    val presentation = RemoteViews(packageName, R.layout.autofill_item).apply {
      setTextViewText(R.id.autofill_title, getString(R.string.autofill_unlock_row))
    }
    val dataset = Dataset.Builder(presentation)
    fill.usernameId?.let { dataset.setValue(it, AutofillValue.forText(login.username)) }
    fill.passwordId?.let { dataset.setValue(it, AutofillValue.forText(login.password)) }
    return dataset.build()
  }

  private fun finishWith(dataset: Dataset?) {
    if (dataset != null) {
      setResult(RESULT_OK, Intent().putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, dataset))
    } else {
      AutofillSession.endFill()
      FillHandoff.clear()
      setResult(RESULT_CANCELED)
    }
    finish()
  }

  @Suppress("DEPRECATION")
  private fun autofillId(key: String): AutofillId? = intent.getParcelableExtra(key)

  companion object {
    const val EXTRA_CALLER = "myvault.caller"
    const val EXTRA_DOMAIN = "myvault.domain"
    const val EXTRA_SCHEME = "myvault.scheme"
    const val EXTRA_CROSS_ORIGIN = "myvault.cross_origin"
    const val EXTRA_USERNAME_ID = "myvault.username_id"
    const val EXTRA_PASSWORD_ID = "myvault.password_id"
  }
}
