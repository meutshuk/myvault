package com.myvault.desktop

import android.app.assist.AssistStructure
import android.os.CancellationSignal
import android.service.autofill.AutofillService
import android.service.autofill.Dataset
import android.service.autofill.FillCallback
import android.service.autofill.FillContext
import android.service.autofill.FillRequest
import android.service.autofill.FillResponse
import android.service.autofill.SaveCallback
import android.service.autofill.SaveInfo
import android.service.autofill.SaveRequest
import android.view.autofill.AutofillId
import android.view.autofill.AutofillValue
import android.widget.RemoteViews

class MyVaultAutofillService : AutofillService() {

    private companion object {
        const val PLACEHOLDER_OFFERS_NOTHING = true
    }

    override fun onFillRequest(
        request: FillRequest,
        cancellationSignal: CancellationSignal,
        callback: FillCallback
    ) {
        // Placeholder until task 7.9 writes the real service (locked dataset, unlock, pick).
        // It used to offer a fake login; now that Settings can choose MyVault as the service,
        // it must offer nothing rather than a made-up credential.
        if (PLACEHOLDER_OFFERS_NOTHING) {
            callback.onSuccess(null)
            return
        }

        val structure = request.fillContexts.lastOrNull()?.structure
        if (structure == null) {
            callback.onSuccess(null)
            return
        }

        val fields = ParsedFields()
        for (i in 0 until structure.windowNodeCount) {
            val rootNode = structure.getWindowNodeAt(i).rootViewNode
            traverseNode(rootNode, fields)
        }

        if (fields.passwordId == null && fields.usernameId == null) {
            callback.onSuccess(null)
            return
        }

        val responseBuilder = FillResponse.Builder()
        val packageName = packageName

        // Create sample dataset presentation
        val presentation = RemoteViews(packageName, R.layout.autofill_item).apply {
            setTextViewText(R.id.autofill_title, "MyVault Login")
            setTextViewText(
                R.id.autofill_subtitle,
                fields.webDomain ?: "Saved Account"
            )
        }

        val datasetBuilder = Dataset.Builder()

        fields.usernameId?.let { id ->
            datasetBuilder.setValue(
                id,
                AutofillValue.forText("user@example.com"),
                presentation
            )
        }

        fields.passwordId?.let { id ->
            datasetBuilder.setValue(
                id,
                AutofillValue.forText("••••••••"),
                presentation
            )
        }

        val flags = SaveInfo.SAVE_DATA_TYPE_PASSWORD or SaveInfo.SAVE_DATA_TYPE_USERNAME
        val saveIds = listOfNotNull(fields.usernameId, fields.passwordId).toTypedArray()

        val saveInfo = SaveInfo.Builder(flags, saveIds).build()
        val response = responseBuilder
            .addDataset(datasetBuilder.build())
            .setSaveInfo(saveInfo)
            .build()

        callback.onSuccess(response)
    }

    override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) {
        // User confirmed saving credentials
        callback.onSuccess()
    }

    private fun traverseNode(node: AssistStructure.ViewNode, fields: ParsedFields) {
        if (node.webDomain != null && fields.webDomain == null) {
            fields.webDomain = node.webDomain
        }

        val hints = node.autofillHints ?: emptyArray()
        val hintText = (node.hint ?: "").lowercase()
        val idEntry = (node.idEntry ?: "").lowercase()

        val isPassword = hints.any { it.contains("password", ignoreCase = true) } ||
                hintText.contains("password") ||
                idEntry.contains("password") ||
                idEntry.contains("pass")

        val isUsername = hints.any {
            it.contains("username", ignoreCase = true) || it.contains("email", ignoreCase = true)
        } || hintText.contains("username") || hintText.contains("email") ||
                idEntry.contains("user") || idEntry.contains("login") || idEntry.contains("email")

        if (isPassword && fields.passwordId == null) {
            fields.passwordId = node.autofillId
        } else if (isUsername && fields.usernameId == null) {
            fields.usernameId = node.autofillId
        }

        for (i in 0 until node.childCount) {
            traverseNode(node.getChildAt(i), fields)
        }
    }

    private data class ParsedFields(
        var usernameId: AutofillId? = null,
        var passwordId: AutofillId? = null,
        var webDomain: String? = null
    )
}
