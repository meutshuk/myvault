package com.myvault.desktop

/**
 * Finds the login fields on a screen. It works on a plain copy of the view tree ([Node]) so
 * it can be tested without Android; [MyVaultAutofillService] makes the copy. `Id` is the
 * platform's field id (`AutofillId`).
 *
 * Nothing here reads or keeps a typed value except in [Node.value], which only the save
 * flow looks at.
 */
class Node<Id>(
  val id: Id? = null,
  /** The field takes text (not a checkbox, list or date). */
  val text: Boolean = false,
  val visible: Boolean = true,
  val hints: List<String> = emptyList(),
  val hint: String? = null,
  val idEntry: String? = null,
  val inputType: Int = 0,
  val htmlType: String? = null,
  val htmlName: String? = null,
  val htmlAutocomplete: String? = null,
  val webDomain: String? = null,
  val webScheme: String? = null,
  val value: String? = null,
  val children: List<Node<Id>> = emptyList(),
)

enum class Kind { PASSWORD, USERNAME, TEXT }

class Field<Id>(
  val node: Node<Id>,
  val kind: Kind,
  /** The domain of the page or frame this field is in (inherited from its parents). */
  val domain: String?,
  val scheme: String?,
)

class Form<Id>(
  val username: Field<Id>?,
  val password: Field<Id>?,
  /** The domain of the outermost page on the screen, to spot a form in another site's frame. */
  val topDomain: String?,
) {
  private val anchor get() = password ?: username

  /** The site the fields belong to; this, not the top page, is what logins are matched to. */
  val webDomain: String? get() = anchor?.domain
  val webScheme: String? get() = anchor?.scheme
  val crossOriginFrame: Boolean
    get() {
      val own = webDomain ?: return false
      val top = topDomain ?: return false
      return !own.equals(top, ignoreCase = true)
    }
}

object FieldParser {
  private const val CLASS_MASK = 0xf
  private const val VARIATION_MASK = 0xff0
  private const val CLASS_TEXT = 1
  private val TEXT_PASSWORD_VARIATIONS = setOf(0x80, 0x90, 0xe0)

  private val PASSWORD_WORDS = listOf("password", "passwd", "pwd", "passcode")
  private val USERNAME_WORDS = listOf("user", "login", "email", "e-mail", "account", "identifier")

  /** The username and password fields of the first form on the screen, or null if none. */
  fun <Id> parse(roots: List<Node<Id>>): Form<Id>? {
    val fields = ArrayList<Field<Id>>()
    var topDomain: String? = null
    fun walk(node: Node<Id>, domain: String?, scheme: String?) {
      val here = node.webDomain ?: domain
      val schemeHere = node.webScheme ?: scheme
      if (topDomain == null && here != null) topDomain = here
      if (node.id != null && node.text && node.visible) {
        classify(node)?.let { fields.add(Field(node, it, here, schemeHere)) }
      }
      for (child in node.children) walk(child, here, schemeHere)
    }
    for (root in roots) walk(root, null, null)

    val passwordIndex = fields.indexOfFirst { it.kind == Kind.PASSWORD }
    if (passwordIndex >= 0) {
      val before = fields.subList(0, passwordIndex)
      // The nearest field above the password that looks like a username, else the nearest
      // plain text box right above it.
      val username = before.lastOrNull { it.kind == Kind.USERNAME }
        ?: before.lastOrNull()?.takeIf { it.kind == Kind.TEXT }
      return Form(username, fields[passwordIndex], topDomain)
    }
    val username = fields.firstOrNull { it.kind == Kind.USERNAME } ?: return null
    return Form(username, null, topDomain)
  }

  fun <Id> classify(node: Node<Id>): Kind? {
    val hints = node.hints.map { it.lowercase() }
    val idEntry = node.idEntry?.lowercase().orEmpty()
    val hint = node.hint?.lowercase().orEmpty()
    val name = node.htmlName?.lowercase().orEmpty()
    val autocomplete = node.htmlAutocomplete?.lowercase().orEmpty().split(' ')
    val words = "$idEntry $hint $name"

    if (hints.any { it == "password" || it == "newpassword" } ||
      node.htmlType.equals("password", ignoreCase = true) ||
      isPasswordInput(node.inputType) ||
      autocomplete.any { it == "current-password" || it == "new-password" }
    ) return Kind.PASSWORD

    if (hints.any { it == "username" || it == "emailaddress" || it == "email" } ||
      node.htmlType.equals("email", ignoreCase = true) ||
      autocomplete.any { it == "username" || it == "email" }
    ) return Kind.USERNAME

    // No explicit signal: go by what the developer called it.
    if (listOf("search", "forgot", "recover").any { words.contains(it) }) return null
    if (PASSWORD_WORDS.any { words.contains(it) }) return Kind.PASSWORD
    if (USERNAME_WORDS.any { words.contains(it) }) return Kind.USERNAME
    return if (isTextInput(node)) Kind.TEXT else null
  }

  private fun isPasswordInput(inputType: Int): Boolean =
    inputType and CLASS_MASK == CLASS_TEXT && (inputType and VARIATION_MASK) in TEXT_PASSWORD_VARIATIONS

  private fun <Id> isTextInput(node: Node<Id>): Boolean =
    node.inputType and CLASS_MASK == CLASS_TEXT ||
      node.htmlType == null || node.htmlType.equals("text", ignoreCase = true)
}
