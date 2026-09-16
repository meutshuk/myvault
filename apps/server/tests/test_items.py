import base64
import uuid

from httpx import AsyncClient

from tests.helpers import bearer, register

CIPHERTEXT = base64.b64encode(b"opaque-ciphertext-bytes").decode()
NONCE = base64.b64encode(b"n" * 12).decode()


def item_payload(base_version: int | None = None, deleted: bool = False) -> dict[str, object]:
    return {
        "item_type": "login",
        "ciphertext": CIPHERTEXT,
        "nonce": NONCE,
        "base_version": base_version,
        "deleted": deleted,
    }


async def test_push_pull_and_version_conflict(client: AsyncClient) -> None:
    tokens = await register(client, "sync@example.com")
    headers = bearer(tokens)
    item_id = str(uuid.uuid4())

    created = await client.put(
        f"/api/v1/items/{item_id}", json=item_payload(0), headers=headers
    )
    assert created.status_code == 200, created.text
    assert created.json()["version"] == 1

    pulled = await client.get("/api/v1/items", headers=headers)
    assert pulled.status_code == 200
    body = pulled.json()
    assert len(body["items"]) == 1
    assert body["items"][0]["id"] == item_id
    assert body["items"][0]["ciphertext"] == CIPHERTEXT

    updated = await client.put(
        f"/api/v1/items/{item_id}", json=item_payload(1), headers=headers
    )
    assert updated.status_code == 200
    assert updated.json()["version"] == 2

    stale = await client.put(
        f"/api/v1/items/{item_id}", json=item_payload(1), headers=headers
    )
    assert stale.status_code == 409
    detail = stale.json()["detail"]
    assert detail["reason"] == "version_conflict"
    assert detail["current"]["version"] == 2


async def test_cursor_pull_returns_only_newer_items(client: AsyncClient) -> None:
    tokens = await register(client, "sync@example.com")
    headers = bearer(tokens)

    first_id = str(uuid.uuid4())
    await client.put(f"/api/v1/items/{first_id}", json=item_payload(0), headers=headers)

    cursor = (await client.get("/api/v1/items", headers=headers)).json()["cursor"]

    second_id = str(uuid.uuid4())
    await client.put(f"/api/v1/items/{second_id}", json=item_payload(0), headers=headers)

    delta = await client.get("/api/v1/items", params={"since": cursor}, headers=headers)
    ids = [item["id"] for item in delta.json()["items"]]
    assert ids == [second_id]


async def test_tombstones_propagate(client: AsyncClient) -> None:
    tokens = await register(client, "sync@example.com")
    headers = bearer(tokens)
    item_id = str(uuid.uuid4())

    await client.put(f"/api/v1/items/{item_id}", json=item_payload(0), headers=headers)
    deleted = await client.put(
        f"/api/v1/items/{item_id}", json=item_payload(1, deleted=True), headers=headers
    )
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] is True

    pulled = await client.get("/api/v1/items", headers=headers)
    assert pulled.json()["items"][0]["deleted"] is True


async def test_users_cannot_see_each_others_items(client: AsyncClient) -> None:
    alice = bearer(await register(client, "alice@example.com"))
    bob = bearer(await register(client, "bob@example.com"))

    item_id = str(uuid.uuid4())
    await client.put(f"/api/v1/items/{item_id}", json=item_payload(0), headers=alice)

    bob_pull = await client.get("/api/v1/items", headers=bob)
    assert bob_pull.json()["items"] == []

    alice_pull = await client.get("/api/v1/items", headers=alice)
    assert alice_pull.json()["items"][0]["ciphertext"] == CIPHERTEXT


async def test_oversized_blobs_are_rejected(client: AsyncClient) -> None:
    tokens = await register(client, "sync@example.com")
    headers = bearer(tokens)
    huge = base64.b64encode(b"x" * (300 * 1024)).decode()

    response = await client.put(
        f"/api/v1/items/{uuid.uuid4()}",
        json={"item_type": "login", "ciphertext": huge, "nonce": NONCE, "base_version": 0},
        headers=headers,
    )
    assert response.status_code == 413


async def test_bad_item_ids_and_nonces_are_rejected(client: AsyncClient) -> None:
    tokens = await register(client, "sync@example.com")
    headers = bearer(tokens)

    bad_id = await client.put(
        "/api/v1/items/not-a-uuid", json=item_payload(0), headers=headers
    )
    assert bad_id.status_code == 400

    bad_nonce = await client.put(
        f"/api/v1/items/{uuid.uuid4()}",
        json={
            "item_type": "login",
            "ciphertext": CIPHERTEXT,
            "nonce": base64.b64encode(b"short").decode(),
            "base_version": 0,
        },
        headers=headers,
    )
    assert bad_nonce.status_code == 400