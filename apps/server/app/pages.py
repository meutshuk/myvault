from html import escape

from fastapi import APIRouter
from fastapi.responses import HTMLResponse

router = APIRouter(tags=["pages"])

_STYLE = """
body { font-family: -apple-system, system-ui, sans-serif; max-width: 30rem;
       margin: 4rem auto; padding: 0 1rem; color: #1c1c1e; line-height: 1.5; }
input, button { font: inherit; padding: 0.6rem; width: 100%; box-sizing: border-box; }
button { margin-top: 0.8rem; cursor: pointer; }
code { background: #f2f2f7; padding: 0.3rem 0.5rem; border-radius: 4px;
       word-break: break-all; display: inline-block; }
"""


def page_style() -> str:
    return _STYLE


_REGISTER_PAGE = f"""<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>MyVault — create account</title>
<style>{_STYLE}</style></head>
<body>
<h1>Create a MyVault account</h1>
<p>Enter your email and we will send you a verification code. You will set your
master password in the MyVault app.</p>
<form id="form">
  <label for="email">Email</label>
  <input id="email" type="email" required autocomplete="email">
  <button type="submit">Send verification code</button>
</form>
<p id="message"></p>
<script>
document.getElementById("form").addEventListener("submit", async (event) => {{
  event.preventDefault();
  const message = document.getElementById("message");
  message.textContent = "Sending…";
  const response = await fetch("/api/v1/auth/register/start", {{
    method: "POST",
    headers: {{ "content-type": "application/json" }},
    body: JSON.stringify({{ email: document.getElementById("email").value }})
  }});
  message.textContent = response.ok
    ? "Check your email for a verification code, then enter it in the MyVault app."
    : "Could not send the code. Ask your server admin to check the email settings.";
}});
</script>
</body>
</html>
"""


def _verify_page(token: str) -> str:
    code = escape(token) if token else "—"
    return f"""<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>MyVault — verification code</title>
<style>{_STYLE}</style></head>
<body>
<h1>Your verification code</h1>
<p>Open the MyVault app and enter this code to finish creating your account:</p>
<p><code>{code}</code></p>
<p>If the code is missing, use the one from your verification email.</p>
</body>
</html>
"""


@router.get("/register", response_class=HTMLResponse)
async def register_page() -> HTMLResponse:
    return HTMLResponse(_REGISTER_PAGE)


@router.get("/verify", response_class=HTMLResponse)
async def verify_page(token: str = "") -> HTMLResponse:
    return HTMLResponse(_verify_page(token))
