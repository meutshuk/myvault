"""The web pages for deleting an account without the app.

They never ask for the master password: this server is not trusted with it.
"""

from fastapi import APIRouter
from fastapi.responses import HTMLResponse

from app.deps import SettingsDep
from app.pages import page_style

router = APIRouter(tags=["pages"])

# The pages act on an account, so nothing may frame them or load anything from elsewhere.
_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; "
        "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    ),
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
}


def _page(title: str, body: str) -> HTMLResponse:
    return HTMLResponse(
        f"""<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>MyVault: {title}</title><style>{page_style()}</style></head>
<body>
<h1>{title}</h1>
{body}
</body>
</html>
""",
        headers=_HEADERS,
    )


@router.get("/delete-account", response_class=HTMLResponse)
async def delete_account_page(settings: SettingsDep) -> HTMLResponse:
    days = settings.deletion_grace_days
    return _page(
        "Delete your MyVault account",
        f"""<p>In the MyVault app you can delete your account at once: open
<strong>Settings</strong>, then <strong>Account and devices</strong>, then
<strong>Delete account</strong>.</p>
<p>Without the app, ask here. We email you a link to confirm, and the account is deleted
{days} days after you confirm. You can cancel until then.</p>
<form id="form">
  <label for="email">Account email</label>
  <input id="email" type="email" required autocomplete="email">
  <button type="submit">Email me a link</button>
</form>
<p id="message" role="status"></p>
<h2>What is deleted</h2>
<p>Your email address, your encrypted items and files, your devices with their names and IP
addresses, your password hint and your recovery data. This cannot be undone.</p>
<h2>What is kept</h2>
<p>Encrypted backups of the server keep a copy for about {settings.backup_retention_days} days.
Devices you signed in on keep their own encrypted copy until you sign out on them.</p>
<p>We never ask for your master password on a web page.</p>
<script>
document.getElementById("form").addEventListener("submit", async (event) => {{
  event.preventDefault();
  const message = document.getElementById("message");
  message.textContent = "Sending…";
  const response = await fetch("/api/v1/auth/delete/request", {{
    method: "POST",
    headers: {{ "content-type": "application/json" }},
    body: JSON.stringify({{ email: document.getElementById("email").value }})
  }}).catch(() => null);
  message.textContent = response && response.ok
    ? "If there is an account for that email, a link is on its way. It works for one hour."
    : "Could not send the link. Try again in a few minutes.";
}});
</script>""",
    )


def _action_page(title: str, intro: str, button: str, action: str, done: str) -> HTMLResponse:
    # Opening the link does nothing by itself: mail scanners open links too.
    return _page(
        title,
        f"""<p>{intro}</p>
<button id="go" type="button">{button}</button>
<p id="message" role="status"></p>
<script>
const token = new URLSearchParams(location.hash.slice(1)).get("token") || "";
history.replaceState(null, "", location.pathname);
const go = document.getElementById("go");
go.addEventListener("click", async () => {{
  const message = document.getElementById("message");
  go.disabled = true;
  message.textContent = "Working…";
  const response = await fetch("/api/v1/auth/delete/{action}", {{
    method: "POST",
    headers: {{ "content-type": "application/json" }},
    body: JSON.stringify({{ token }})
  }}).catch(() => null);
  if (response && response.ok) {{
    message.textContent = "{done}";
    go.hidden = true;
    return;
  }}
  const used = response && (response.status === 400 || response.status === 422);
  go.disabled = used;
  message.textContent = used
    ? "This link has expired or was already used."
    : "That did not work. Try again in a few minutes.";
}});
</script>""",
    )


@router.get("/delete-account/confirm", response_class=HTMLResponse)
async def confirm_page(settings: SettingsDep) -> HTMLResponse:
    days = settings.deletion_grace_days
    return _action_page(
        "Delete your MyVault account?",
        f"Your account and everything the server holds for it will be deleted in {days} days. "
        "After that it cannot be undone.",
        "Delete my account",
        "confirm",
        f"Your account will be deleted in {days} days. We emailed you a link to cancel.",
    )


@router.get("/delete-account/cancel", response_class=HTMLResponse)
async def cancel_page() -> HTMLResponse:
    return _action_page(
        "Keep your MyVault account?",
        "Your account is set to be deleted. Cancel to keep it.",
        "Keep my account",
        "cancel",
        "The deletion is cancelled. Your account stays as it was.",
    )
