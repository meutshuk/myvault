import uuid
from datetime import datetime

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from app.deps import CurrentContext, SessionDep, SettingsDep, b64decode, b64encode
from app.models import Item, utcnow
from app.schemas import ItemIn, ItemListResponse, ItemOut

router = APIRouter(prefix="/api/v1/items", tags=["items"])

NONCE_LEN = 12


def to_out(item: Item) -> ItemOut:
    return ItemOut(
        id=item.id,
        item_type=item.item_type,
        ciphertext=b64encode(item.ciphertext),
        nonce=b64encode(item.nonce),
        version=item.version,
        deleted=item.deleted,
        updated_at=item.updated_at,
    )


@router.get("", response_model=ItemListResponse)
async def list_items(
    context: CurrentContext,
    session: SessionDep,
    settings: SettingsDep,
    since: datetime | None = None,
) -> ItemListResponse:
    statement = select(Item).where(Item.user_id == context.user.id)
    if since is not None:
        statement = statement.where(Item.updated_at > since)
    statement = statement.order_by(Item.updated_at.asc()).limit(settings.max_items_per_request)

    rows = list((await session.execute(statement)).scalars().all())
    cursor = rows[-1].updated_at if rows else (since or utcnow())
    return ItemListResponse(items=[to_out(item) for item in rows], cursor=cursor)


@router.put("/{item_id}", response_model=ItemOut)
async def put_item(
    item_id: str,
    payload: ItemIn,
    context: CurrentContext,
    session: SessionDep,
    settings: SettingsDep,
) -> ItemOut:
    try:
        uuid.UUID(item_id)
    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="invalid item id"
        ) from error

    ciphertext = b64decode(payload.ciphertext, field="ciphertext")
    nonce = b64decode(payload.nonce, field="nonce")
    if not ciphertext or len(ciphertext) > settings.max_blob_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail="blob too large"
        )
    if len(nonce) != NONCE_LEN:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="invalid nonce"
        )

    existing = await session.get(Item, (context.user.id, item_id))
    if existing is None:
        if payload.base_version not in (None, 0):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={"reason": "version_conflict", "current": None},
            )
        item = Item(
            id=item_id,
            user_id=context.user.id,
            item_type=payload.item_type,
            ciphertext=ciphertext,
            nonce=nonce,
            version=1,
            deleted=payload.deleted,
            updated_at=utcnow(),
        )
        session.add(item)
    else:
        if payload.base_version != existing.version:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "reason": "version_conflict",
                    "current": to_out(existing).model_dump(mode="json"),
                },
            )
        existing.item_type = payload.item_type
        existing.ciphertext = ciphertext
        existing.nonce = nonce
        existing.deleted = payload.deleted
        existing.version += 1
        existing.updated_at = utcnow()
        item = existing

    await session.commit()
    return to_out(item)