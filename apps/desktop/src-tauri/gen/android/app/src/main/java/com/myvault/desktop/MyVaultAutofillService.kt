package com.myvault.desktop

import android.app.PendingIntent
import android.app.assist.AssistStructure
import android.content.Intent
import android.os.Build
import android.os.CancellationSignal
import android.service.autofill.AutofillService
import android.service.autofill.Dataset
import android.service.autofill.FillCallback
import android.service.autofill.FillRequest
import android.service.autofill.FillResponse
import android.service.autofill.InlinePresentation
import android.service.autofill.SaveCallback
import android.service.autofill.SaveInfo
import android.service.autofill.SaveRequest
import android.view.View
import android.view.autofill.AutofillId
import android.widget.RemoteViews
import android.widget.inline.InlinePresentationSpec
import androidx.autofill.inline.UiVersions
import androidx.autofill.inline.v1.InlineSuggestionUi
import com.myvault.plugin.AutofillSession

/**
 * Offers MyVault to other apps and browsers. The service never holds the vault and a fill
 * response never contains a login: it has one locked row, "Unlock MyVault". Tapping it opens
 * [AutofillActivity], where the person unlocks, picks a login, and only then does the
 * username and password go into the result. See "Autofill service" in docs/SECURITY_MODEL.md.
 */
class MyVaultAutofillService : AutofillService() {

  override fun onFillRequest(request: FillRequest, cancellationSignal: CancellationSignal, callback: FillCallback) {
    val structure = request.fillContexts.lastOrNull()?.structure
    val caller = structure?.activityComponent?.packageName
    // Never offer to fill MyVault's own screens, and never without knowing who is asking.
    if (structure == null || caller == null || caller == packageName) {
      callback.onSuccess(null)
      return
    }
    val form = FieldParser.parse(roots(structure))
    val target = form?.password ?: form?.username
    if (form == null || target == null) {
      callback.onSuccess(null)
      return
    }

    val usernameId = form.username?.node?.id
    val passwordId = form.password?.node?.id
    val open = Intent(this, AutofillActivity::class.java)
      .putExtra(AutofillActivity.EXTRA_CALLER, caller)
      .putExtra(AutofillActivity.EXTRA_DOMAIN, form.webDomain)
      .putExtra(AutofillActivity.EXTRA_SCHEME, form.webScheme)
      .putExtra(AutofillActivity.EXTRA_CROSS_ORIGIN, form.crossOriginFrame)
      .putExtra(AutofillActivity.EXTRA_USERNAME_ID, usernameId)
      .putExtra(AutofillActivity.EXTRA_PASSWORD_ID, passwordId)
    // One request code per fill so two forms on a screen do not share an intent.
    val sender = PendingIntent.getActivity(
      this, nextCode(), open,
      PendingIntent.FLAG_CANCEL_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    ).intentSender

    val subtitle = form.webDomain ?: caller
    val presentation = RemoteViews(packageName, R.layout.autofill_item).apply {
      setTextViewText(R.id.autofill_title, getString(R.string.autofill_unlock_row))
      setTextViewText(R.id.autofill_subtitle, subtitle)
    }
    val dataset = Dataset.Builder(presentation).setAuthentication(sender)
    // A locked row still has to name the fields it will fill; the values stay empty.
    listOfNotNull(usernameId, passwordId).forEach { dataset.setValue(it, null) }
    inlinePresentation(request, subtitle)?.let { dataset.setInlinePresentation(it) }

    val response = FillResponse.Builder().addDataset(dataset.build())
    if (passwordId != null) {
      val ids = listOfNotNull(usernameId, passwordId).toTypedArray<AutofillId>()
      response.setSaveInfo(
        SaveInfo.Builder(SaveInfo.SAVE_DATA_TYPE_PASSWORD or SaveInfo.SAVE_DATA_TYPE_USERNAME, ids)
          .setOptionalIds(listOfNotNull(usernameId).toTypedArray())
          .setFlags(SaveInfo.FLAG_SAVE_ON_ALL_VIEWS_INVISIBLE)
          .build(),
      )
    }
    callback.onSuccess(response.build())
  }

  /** A password the person typed in another app. It waits in memory until they open MyVault. */
  override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) {
    val structure = request.fillContexts.lastOrNull()?.structure
    val caller = structure?.activityComponent?.packageName
    val form = structure?.let { FieldParser.parse(roots(it)) }
    val password = form?.password?.node?.value
    if (structure == null || caller == null || caller == packageName || form == null || password.isNullOrEmpty()) {
      callback.onSuccess()
      return
    }
    AutofillSession.startSave(
      AutofillSession.Save(
        callerPackage = caller,
        webDomain = form.webDomain,
        webScheme = form.webScheme,
        crossOriginFrame = form.crossOriginFrame,
        username = form.username?.node?.value.orEmpty(),
        password = password,
      ),
    )
    val open = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val sender = PendingIntent.getActivity(this, nextCode(), open, PendingIntent.FLAG_IMMUTABLE).intentSender
      callback.onSuccess(sender)
    } else {
      callback.onSuccess()
      startActivity(open)
    }
  }

  private fun inlinePresentation(request: FillRequest, subtitle: String): InlinePresentation? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
    val spec: InlinePresentationSpec = request.inlineSuggestionsRequest?.inlinePresentationSpecs?.firstOrNull() ?: return null
    if (!UiVersions.getVersions(spec.style).contains(UiVersions.INLINE_UI_VERSION_1)) return null
    val attribution = PendingIntent.getService(
      this, 0, Intent(this, MyVaultAutofillService::class.java), PendingIntent.FLAG_IMMUTABLE,
    )
    val slice = InlineSuggestionUi.newContentBuilder(attribution)
      .setTitle(getString(R.string.autofill_unlock_row))
      .setSubtitle(subtitle)
      .setContentDescription("${getString(R.string.autofill_unlock_row)}, $subtitle")
      .build().slice
    return InlinePresentation(slice, spec, false)
  }

  /** A plain copy of the view tree for [FieldParser]. */
  private fun roots(structure: AssistStructure): List<Node<AutofillId>> =
    (0 until structure.windowNodeCount).map { copy(structure.getWindowNodeAt(it).rootViewNode) }

  private fun copy(node: AssistStructure.ViewNode): Node<AutofillId> {
    val html = node.htmlInfo
    val attributes = html?.attributes?.associate { it.first.lowercase() to it.second }.orEmpty()
    val value = node.autofillValue?.takeIf { it.isText }?.textValue?.toString()
    return Node(
      id = node.autofillId,
      text = node.autofillType == View.AUTOFILL_TYPE_TEXT,
      visible = node.visibility == View.VISIBLE,
      hints = node.autofillHints?.toList().orEmpty(),
      hint = node.hint,
      idEntry = node.idEntry,
      inputType = node.inputType,
      htmlType = attributes["type"],
      htmlName = attributes["name"] ?: attributes["id"],
      htmlAutocomplete = attributes["autocomplete"],
      webDomain = node.webDomain,
      webScheme = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) node.webScheme else null,
      value = value,
      children = (0 until node.childCount).map { copy(node.getChildAt(it)) },
    )
  }

  private companion object {
    var counter = 0
    @Synchronized fun nextCode(): Int = ++counter
  }
}
