package com.myvault.desktop

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FieldParserTest {
  private val textClass = 1
  private val textPassword = 0x81
  private val textEmail = 0x21

  private fun field(
    id: String,
    hints: List<String> = emptyList(),
    idEntry: String? = null,
    hint: String? = null,
    inputType: Int = textClass,
    htmlType: String? = null,
    domain: String? = null,
    scheme: String? = null,
    text: Boolean = true,
    visible: Boolean = true,
  ) = Node(
    id = id, text = text, visible = visible, hints = hints, idEntry = idEntry, hint = hint,
    inputType = inputType, htmlType = htmlType, webDomain = domain, webScheme = scheme,
  )

  private fun screen(vararg children: Node<String>, domain: String? = null) =
    listOf(Node<String>(webDomain = domain, webScheme = if (domain != null) "https" else null, children = children.toList()))

  @Test fun explicitHintsFindUsernameAndPassword() {
    val form = FieldParser.parse(
      screen(field("u", hints = listOf("username")), field("p", hints = listOf("password"))),
    )!!
    assertEquals("u", form.username?.node?.id)
    assertEquals("p", form.password?.node?.id)
  }

  @Test fun anEmailHintCountsAsAUsername() {
    val form = FieldParser.parse(screen(field("e", hints = listOf("emailAddress")), field("p", hints = listOf("password"))))!!
    assertEquals("e", form.username?.node?.id)
  }

  @Test fun inputTypeAloneMarksAPassword() {
    val form = FieldParser.parse(screen(field("a", inputType = textEmail), field("b", inputType = textPassword)))!!
    assertEquals("b", form.password?.node?.id)
    assertEquals("a", form.username?.node?.id)
  }

  @Test fun htmlTypesAreUnderstood() {
    val form = FieldParser.parse(
      screen(field("u", htmlType = "email", inputType = 0), field("p", htmlType = "password", inputType = 0), domain = "example.com"),
    )!!
    assertEquals("u", form.username?.node?.id)
    assertEquals("p", form.password?.node?.id)
    assertEquals("example.com", form.webDomain)
    assertEquals("https", form.webScheme)
  }

  @Test fun ids_and_hints_are_a_last_resort() {
    val form = FieldParser.parse(screen(field("u", idEntry = "login_name"), field("p", hint = "Your Password")))!!
    assertEquals("u", form.username?.node?.id)
    assertEquals("p", form.password?.node?.id)
  }

  @Test fun aPlainBoxRightAboveThePasswordIsTheUsername() {
    val form = FieldParser.parse(screen(field("x", idEntry = "field_1"), field("p", hints = listOf("password"))))!!
    assertEquals("x", form.username?.node?.id)
  }

  @Test fun aSearchBoxIsNeverTheUsername() {
    val form = FieldParser.parse(screen(field("s", idEntry = "search_bar"), field("p", hints = listOf("password"))))!!
    assertNull(form.username)
    val other = FieldParser.parse(
      screen(field("s", idEntry = "search"), field("other", idEntry = "cart_note"), field("p", hints = listOf("password"))),
    )!!
    assertEquals("other", other.username?.node?.id)
  }

  @Test fun aUsernameOnlyScreenIsStillAForm() {
    val form = FieldParser.parse(screen(field("u", hints = listOf("username"))))!!
    assertNotNull(form.username)
    assertNull(form.password)
  }

  @Test fun aScreenWithoutLoginFieldsIsNotAForm() {
    assertNull(FieldParser.parse(screen(field("c", text = false), field("n", inputType = 0, htmlType = "number"))))
    assertNull(FieldParser.parse(emptyList<Node<String>>()))
    // A lone plain text box is not a login.
    assertNull(FieldParser.parse(screen(field("t"))))
  }

  @Test fun invisibleAndNonTextFieldsAreSkipped() {
    val form = FieldParser.parse(
      screen(
        field("hiddenPass", hints = listOf("password"), visible = false),
        field("toggle", idEntry = "show_password", text = false),
        field("p", hints = listOf("password")),
      ),
    )!!
    assertEquals("p", form.password?.node?.id)
  }

  @Test fun aForgotPasswordFieldIsNotAPassword() {
    assertNull(FieldParser.parse(screen(field("f", idEntry = "forgot_password_email_or_phone", inputType = 0, htmlType = "tel"))))
  }

  @Test fun onlyTheFirstPasswordIsUsedOnAConfirmForm() {
    val form = FieldParser.parse(
      screen(field("u", hints = listOf("username")), field("p1", hints = listOf("newPassword")), field("p2", hints = listOf("newPassword"))),
    )!!
    assertEquals("p1", form.password?.node?.id)
  }

  @Test fun theFieldsFrameDecidesTheSiteNotTheTopPage() {
    val form = FieldParser.parse(
      listOf(
        Node<String>(
          webDomain = "shop.example", webScheme = "https",
          children = listOf(
            Node(
              webDomain = "bank.com", webScheme = "https",
              children = listOf(field("u", hints = listOf("username")), field("p", hints = listOf("password"))),
            ),
          ),
        ),
      ),
    )!!
    assertEquals("bank.com", form.webDomain)
    assertEquals("shop.example", form.topDomain)
    assertTrue(form.crossOriginFrame)
  }

  @Test fun aFormOnTheTopPageIsNotCrossOrigin() {
    val form = FieldParser.parse(screen(field("p", hints = listOf("password")), domain = "Example.com"))!!
    assertFalse(form.crossOriginFrame)
    val nativeApp = FieldParser.parse(screen(field("p", hints = listOf("password"))))!!
    assertNull(nativeApp.webDomain)
    assertFalse(nativeApp.crossOriginFrame)
  }

  @Test fun anHttpSchemeIsKept() {
    val form = FieldParser.parse(
      listOf(Node<String>(webDomain = "example.com", webScheme = "http", children = listOf(field("p", hints = listOf("password"))))),
    )!!
    assertEquals("http", form.webScheme)
  }
}
