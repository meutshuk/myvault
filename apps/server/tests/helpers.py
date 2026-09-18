import base64
import re
from typing import cast

from httpx import AsyncClient

AUTH_KEY = "dGVzdC1hdXRoLWtleS0wMDAwMDAwMDAwMDAwMDAwMDAw"
KDF_PARAMS = {
    "version": 1,
    "algorithm": "argon2id",
    "m_cost": 65536,
    "t_cost": 3,
    "p_cost": 4,
    "salt": base64.b64encode(b"salt-16-bytes!!!").decode(),
}
WRAPPED_KEY = base64.b64encode(b"wrapped-vault-key-bytes").decode()
WRAPPED_NONCE = base64.b64encode(b"n" * 12).decode()


async def register(
    client: AsyncClient, email: str, auth_key: str = AUTH_KEY, device_name: str = "test"
) -> dict[str, object]:
    response = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "auth_key": auth_key,
            "kdf_params": KDF_PARAMS,
            "wrapped_vault_key": WRAPPED_KEY,
            "wrapped_nonce": WRAPPED_NONCE,
            "device_name": device_name,
        },
    )
    assert response.status_code == 201, response.text
    return cast(dict[str, object], response.json())


def bearer(tokens: dict[str, object]) -> dict[str, str]:
    return {"Authorization": f"Bearer {tokens['access_token']}"}


class FakeMailer:
    def __init__(self) -> None:
        self.messages: list[tuple[str, str, str]] = []

    async def send(self, to: str, subject: str, body: str) -> None:
        self.messages.append((to, subject, body))

    def token_for(self, to: str) -> str:
        for recipient, _subject, body in reversed(self.messages):
            if recipient != to:
                continue
            match = re.search(r"token=([A-Za-z0-9_-]+)", body)
            if match is not None:
                return match.group(1)
        raise AssertionError(f"no verification token for {to}")