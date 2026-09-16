from httpx import AsyncClient

from tests.helpers import AUTH_KEY, KDF_PARAMS, bearer, register


async def test_register_then_login_returns_vault_material(client: AsyncClient) -> None:
    tokens = await register(client, "user@example.com")
    assert tokens["access_token"]
    assert tokens["refresh_token"]
    assert tokens["wrapped_vault_key"]

    prelogin = await client.post(
        "/api/v1/auth/prelogin", json={"email": "user@example.com"}
    )
    assert prelogin.status_code == 200
    assert prelogin.json()["kdf_params"] == KDF_PARAMS

    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "user@example.com", "auth_key": AUTH_KEY, "device_name": "laptop"},
    )
    assert login.status_code == 200, login.text
    body = login.json()
    assert body["kdf_params"] == KDF_PARAMS
    assert body["wrapped_vault_key"] == tokens["wrapped_vault_key"]


async def test_duplicate_registration_is_rejected(client: AsyncClient) -> None:
    await register(client, "dup@example.com")
    response = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "dup@example.com",
            "auth_key": AUTH_KEY,
            "kdf_params": KDF_PARAMS,
            "wrapped_vault_key": "AAAA",
            "wrapped_nonce": "AAAA",
            "device_name": "x",
        },
    )
    assert response.status_code == 409


async def test_wrong_auth_key_is_rejected(client: AsyncClient) -> None:
    await register(client, "user@example.com")
    response = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "user@example.com",
            "auth_key": "wrong-auth-key-0000000000000000000000",
            "device_name": "laptop",
        },
    )
    assert response.status_code == 401


async def test_unknown_email_prelogin_returns_no_params(client: AsyncClient) -> None:
    response = await client.post("/api/v1/auth/prelogin", json={"email": "nobody@example.com"})
    assert response.status_code == 200
    assert response.json()["kdf_params"] is None


async def test_refresh_rotates_token_and_old_one_stops_working(client: AsyncClient) -> None:
    tokens = await register(client, "user@example.com")
    refresh_token = tokens["refresh_token"]

    refreshed = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": refresh_token}
    )
    assert refreshed.status_code == 200
    rotated = refreshed.json()["refresh_token"]
    assert rotated != refresh_token

    stale = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    assert stale.status_code == 401


async def test_logout_revokes_the_device(client: AsyncClient) -> None:
    tokens = await register(client, "user@example.com")
    headers = bearer(tokens)

    assert (await client.get("/api/v1/devices", headers=headers)).status_code == 200
    assert (await client.post("/api/v1/auth/logout", headers=headers)).status_code == 204
    assert (await client.get("/api/v1/devices", headers=headers)).status_code == 401


async def test_device_revocation_blocks_access(client: AsyncClient) -> None:
    first = await register(client, "user@example.com", device_name="first")
    second = await client.post(
        "/api/v1/auth/login",
        json={"email": "user@example.com", "auth_key": AUTH_KEY, "device_name": "second"},
    )
    second_body = second.json()

    devices = await client.get("/api/v1/devices", headers=bearer(first))
    second_device_id = next(
        device["id"] for device in devices.json() if device["name"] == "second"
    )

    revoke = await client.delete(
        f"/api/v1/devices/{second_device_id}", headers=bearer(first)
    )
    assert revoke.status_code == 204

    blocked = await client.get("/api/v1/devices", headers=bearer(second_body))
    assert blocked.status_code == 401


async def test_access_requires_a_bearer_token(client: AsyncClient) -> None:
    assert (await client.get("/api/v1/items")).status_code == 401
    assert (
        await client.get("/api/v1/items", headers={"Authorization": "Bearer nonsense"})
    ).status_code == 401