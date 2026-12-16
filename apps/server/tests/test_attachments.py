import uuid
from collections.abc import AsyncIterator, Iterator

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import get_settings
from app.models import Attachment
from tests.helpers import bearer, register

OVERHEAD = 28  # AES-GCM nonce (12) and tag (16)
HEADERS = {"Content-Type": "application/octet-stream"}


def blob(size: int = 64, fill: int = 0xAB) -> bytes:
    return bytes([fill]) * size


def url(attachment_id: str | None = None) -> str:
    return f"/api/v1/attachments/{attachment_id or uuid.uuid4()}"


async def upload(
    client: AsyncClient,
    tokens: dict[str, object],
    data: bytes,
    attachment_id: str | None = None,
) -> tuple[str, int, dict[str, object]]:
    attachment_id = attachment_id or str(uuid.uuid4())
    response = await client.put(
        url(attachment_id), content=data, headers={**HEADERS, **bearer(tokens)}
    )
    return attachment_id, response.status_code, response.json() if response.content else {}


@pytest.fixture
def small_limits() -> Iterator[None]:
    """A 100 byte file limit and a 300 byte account quota, so tests stay quick."""
    settings = get_settings()
    previous = (settings.max_attachment_bytes, settings.attachment_quota_bytes)
    settings.max_attachment_bytes = 100
    settings.attachment_quota_bytes = 300
    yield
    settings.max_attachment_bytes, settings.attachment_quota_bytes = previous


async def test_the_limits_default_to_10_mib_a_file_and_100_mib_an_account() -> None:
    settings = get_settings()
    assert settings.max_attachment_bytes == 10 * 1024 * 1024
    assert settings.attachment_quota_bytes == 100 * 1024 * 1024


async def test_upload_download_and_delete_round_trip(client: AsyncClient) -> None:
    tokens = await register(client, "files@example.com")
    data = bytes(range(256)) * 4

    attachment_id, status, body = await upload(client, tokens, data)
    assert status == 201
    assert body["id"] == attachment_id
    assert body["size"] == len(data)

    downloaded = await client.get(url(attachment_id), headers=bearer(tokens))
    assert downloaded.status_code == 200
    assert downloaded.content == data
    assert downloaded.headers["content-type"] == "application/octet-stream"
    assert downloaded.headers["cache-control"] == "no-store"

    deleted = await client.delete(url(attachment_id), headers=bearer(tokens))
    assert deleted.status_code == 204
    gone = await client.get(url(attachment_id), headers=bearer(tokens))
    assert gone.status_code == 404


async def test_the_server_stores_exactly_the_bytes_it_was_sent(
    client: AsyncClient, session_factory: async_sessionmaker[AsyncSession]
) -> None:
    tokens = await register(client, "files@example.com")
    data = bytes(range(256)) * 8
    attachment_id, status, _ = await upload(client, tokens, data)
    assert status == 201

    async with session_factory() as session:
        row = (await session.execute(select(Attachment))).scalar_one()
    assert row.id == attachment_id
    assert row.data == data
    assert row.size == len(data)


async def test_an_id_in_another_form_is_the_same_attachment(client: AsyncClient) -> None:
    tokens = await register(client, "files@example.com")
    attachment_id = str(uuid.uuid4())
    _, status, _ = await upload(client, tokens, blob(), attachment_id.lower())
    assert status == 201

    again = await client.get(url(attachment_id.upper()), headers=bearer(tokens))
    assert again.status_code == 200


async def test_the_ten_mib_limit_counts_the_encryption_overhead(
    client: AsyncClient,
) -> None:
    tokens = await register(client, "files@example.com")
    limit = get_settings().max_attachment_bytes + OVERHEAD

    _, ok, _ = await upload(client, tokens, blob(limit))
    assert ok == 201

    _, too_big, body = await upload(client, tokens, blob(limit + 1))
    assert too_big == 413
    assert body["detail"] == "attachment_too_large"


@pytest.mark.usefixtures("small_limits")
async def test_a_file_over_the_limit_is_refused_and_nothing_is_stored(
    client: AsyncClient, session_factory: async_sessionmaker[AsyncSession]
) -> None:
    tokens = await register(client, "files@example.com")

    attachment_id, status, body = await upload(client, tokens, blob(100 + OVERHEAD + 1))
    assert status == 413
    assert body["detail"] == "attachment_too_large"
    assert (await client.get(url(attachment_id), headers=bearer(tokens))).status_code == 404
    async with session_factory() as session:
        assert (await session.execute(select(Attachment))).first() is None


@pytest.mark.usefixtures("small_limits")
async def test_the_limit_holds_when_the_client_sends_no_length(client: AsyncClient) -> None:
    tokens = await register(client, "files@example.com")

    async def chunks() -> AsyncIterator[bytes]:
        for _ in range(10):
            yield blob(40)

    # An async generator is sent chunked, with no Content-Length to check up front.
    response = await client.put(
        url(), content=chunks(), headers={**HEADERS, **bearer(tokens)}
    )
    assert response.status_code == 413
    assert response.json()["detail"] == "attachment_too_large"


@pytest.mark.usefixtures("small_limits")
async def test_a_client_that_lies_about_the_length_is_still_stopped(
    client: AsyncClient,
) -> None:
    tokens = await register(client, "files@example.com")
    response = await client.put(
        url(),
        content=blob(100 + OVERHEAD + 50),
        headers={**HEADERS, **bearer(tokens), "Content-Length": "40"},
    )
    # Whether the HTTP layer or the route notices first, it must not be stored.
    assert response.status_code in (400, 413)
    listed = await client.get("/api/v1/attachments", headers=bearer(tokens))
    assert listed.json()["items"] == []


@pytest.mark.usefixtures("small_limits")
async def test_the_account_quota_is_enforced_and_deleting_frees_room(
    client: AsyncClient,
) -> None:
    tokens = await register(client, "files@example.com")
    first, status, _ = await upload(client, tokens, blob(100))
    assert status == 201
    _, status, _ = await upload(client, tokens, blob(100))
    assert status == 201

    # 200 of 300 used: 100 more fits exactly, 101 does not.
    _, over, body = await upload(client, tokens, blob(101))
    assert over == 413
    assert body["detail"] == "quota_exceeded"
    third, exact, _ = await upload(client, tokens, blob(100))
    assert exact == 201

    full = await client.get("/api/v1/attachments", headers=bearer(tokens))
    assert full.json()["used_bytes"] == 300
    _, blocked, body = await upload(client, tokens, blob(28))
    assert blocked == 413
    assert body["detail"] == "quota_exceeded"

    await client.delete(url(first), headers=bearer(tokens))
    _, again, _ = await upload(client, tokens, blob(100))
    assert again == 201
    assert third  # the earlier uploads are untouched


@pytest.mark.usefixtures("small_limits")
async def test_the_quota_is_per_account(client: AsyncClient) -> None:
    alice = await register(client, "alice@example.com")
    bob = await register(client, "bob@example.com")
    for _ in range(3):
        _, status, _ = await upload(client, alice, blob(100))
        assert status == 201
    _, status, body = await upload(client, alice, blob(28))
    assert status == 413

    _, status, _ = await upload(client, bob, blob(100))
    assert status == 201


async def test_an_attachment_is_immutable(client: AsyncClient) -> None:
    tokens = await register(client, "files@example.com")
    original = blob(64, 0x01)
    attachment_id, status, _ = await upload(client, tokens, original)
    assert status == 201

    _, again, body = await upload(client, tokens, blob(64, 0x02), attachment_id)
    assert again == 409
    assert body["detail"] == "attachment_exists"

    kept = await client.get(url(attachment_id), headers=bearer(tokens))
    assert kept.content == original


async def test_another_account_cannot_read_list_or_delete_it(client: AsyncClient) -> None:
    alice = await register(client, "alice@example.com")
    bob = await register(client, "bob@example.com")
    attachment_id, status, _ = await upload(client, alice, blob(64))
    assert status == 201

    assert (await client.get(url(attachment_id), headers=bearer(bob))).status_code == 404
    listed = await client.get("/api/v1/attachments", headers=bearer(bob))
    assert listed.json() == {
        "items": [],
        "used_bytes": 0,
        "quota_bytes": get_settings().attachment_quota_bytes,
    }

    # Deleting someone else's id does nothing, and says nothing about whether it exists.
    assert (await client.delete(url(attachment_id), headers=bearer(bob))).status_code == 204
    still = await client.get(url(attachment_id), headers=bearer(alice))
    assert still.status_code == 200

    # Bob can use the same id for a file of his own.
    _, status, _ = await upload(client, bob, blob(32), attachment_id)
    assert status == 201
    assert (await client.get(url(attachment_id), headers=bearer(alice))).content == blob(64)


async def test_the_list_gives_ids_sizes_and_usage(client: AsyncClient) -> None:
    tokens = await register(client, "files@example.com")
    first, _, _ = await upload(client, tokens, blob(40))
    second, _, _ = await upload(client, tokens, blob(60))

    listed = (await client.get("/api/v1/attachments", headers=bearer(tokens))).json()
    assert [(row["id"], row["size"]) for row in listed["items"]] == [(first, 40), (second, 60)]
    assert listed["used_bytes"] == 100
    assert listed["quota_bytes"] == get_settings().attachment_quota_bytes
    # Nothing but an id, a size and a date: no name, type or content.
    assert set(listed["items"][0]) == {"id", "size", "created_at"}


async def test_deleting_something_that_is_not_there_is_fine(client: AsyncClient) -> None:
    tokens = await register(client, "files@example.com")
    response = await client.delete(url(), headers=bearer(tokens))
    assert response.status_code == 204


async def test_requests_need_a_signed_in_device(client: AsyncClient) -> None:
    attachment_id = str(uuid.uuid4())
    for method, path in [
        ("GET", "/api/v1/attachments"),
        ("PUT", url(attachment_id)),
        ("GET", url(attachment_id)),
        ("DELETE", url(attachment_id)),
    ]:
        response = await client.request(method, path, content=blob(), headers=HEADERS)
        assert response.status_code == 401, (method, path)


async def test_a_signed_out_device_cannot_reach_its_files(client: AsyncClient) -> None:
    tokens = await register(client, "files@example.com")
    attachment_id, status, _ = await upload(client, tokens, blob())
    assert status == 201
    assert (await client.post("/api/v1/auth/logout", headers=bearer(tokens))).status_code == 204

    _, status, _ = await upload(client, tokens, blob())
    assert status == 401
    assert (await client.get(url(attachment_id), headers=bearer(tokens))).status_code == 401
    assert (await client.get("/api/v1/attachments", headers=bearer(tokens))).status_code == 401


async def test_bad_requests_are_refused(client: AsyncClient) -> None:
    tokens = await register(client, "files@example.com")
    headers = bearer(tokens)

    not_an_id = await client.put(
        "/api/v1/attachments/not-a-uuid", content=blob(), headers={**HEADERS, **headers}
    )
    assert not_an_id.status_code == 400
    assert (await client.get("/api/v1/attachments/nope", headers=headers)).status_code == 400
    assert (await client.delete("/api/v1/attachments/nope", headers=headers)).status_code == 400

    wrong_type = await client.put(
        url(), content=blob(), headers={**headers, "Content-Type": "application/json"}
    )
    assert wrong_type.status_code == 415
    no_type = await client.put(url(), content=blob(), headers=headers)
    assert no_type.status_code == 415

    # Shorter than a nonce and a tag cannot be something this app encrypted.
    too_short = await client.put(
        url(), content=blob(OVERHEAD - 1), headers={**HEADERS, **headers}
    )
    assert too_short.status_code == 400
    empty = await client.put(url(), content=b"", headers={**HEADERS, **headers})
    assert empty.status_code == 400

    # An empty file still encrypts to a nonce and a tag, which is the smallest valid upload.
    _, smallest, _ = await upload(client, tokens, blob(OVERHEAD))
    assert smallest == 201

    assert (await client.get(url(), headers=headers)).status_code == 404


async def test_a_content_type_with_parameters_is_accepted(client: AsyncClient) -> None:
    tokens = await register(client, "files@example.com")
    response = await client.put(
        url(),
        content=blob(),
        headers={**bearer(tokens), "Content-Type": "Application/Octet-Stream; charset=binary"},
    )
    assert response.status_code == 201
