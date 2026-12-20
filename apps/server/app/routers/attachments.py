import uuid
from typing import Annotated

from fastapi import APIRouter, Header, HTTPException, Request, Response, status
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError

from app.deps import CurrentContext, SessionDep, SettingsDep
from app.models import Attachment, User, utcnow
from app.schemas import AttachmentListResponse, AttachmentOut

router = APIRouter(prefix="/api/v1/attachments", tags=["attachments"])

# AES-256-GCM adds a 12 byte nonce in front and a 16 byte tag behind the file.
ENCRYPTION_OVERHEAD = 12 + 16
OCTET_STREAM = "application/octet-stream"


def parse_id(attachment_id: str) -> str:
    try:
        return str(uuid.UUID(attachment_id))
    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="invalid attachment id"
        ) from error


def too_large() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail="attachment_too_large"
    )


async def read_body(request: Request, limit: int, declared: str | None) -> bytes:
    """Reads the upload, giving up as soon as it is over `limit` bytes.

    The Content-Length header is only a hint a client can lie about, so the bytes that
    actually arrive are counted too.
    """
    if declared is not None and declared.isdigit() and int(declared) > limit:
        raise too_large()
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > limit:
            raise too_large()
    return bytes(body)


async def used_bytes(session: SessionDep, user_id: str) -> int:
    total = await session.scalar(
        select(func.coalesce(func.sum(Attachment.size), 0)).where(Attachment.user_id == user_id)
    )
    return int(total or 0)


@router.get("", response_model=AttachmentListResponse)
async def list_attachments(
    context: CurrentContext, session: SessionDep, settings: SettingsDep
) -> AttachmentListResponse:
    rows = (
        await session.execute(
            select(Attachment.id, Attachment.size, Attachment.created_at)
            .where(Attachment.user_id == context.user.id)
            .order_by(Attachment.created_at.asc(), Attachment.id.asc())
        )
    ).all()
    return AttachmentListResponse(
        items=[
            AttachmentOut(id=row.id, size=row.size, created_at=row.created_at) for row in rows
        ],
        used_bytes=sum(row.size for row in rows),
        quota_bytes=settings.attachment_quota_bytes,
    )


@router.put("/{attachment_id}", response_model=AttachmentOut, status_code=status.HTTP_201_CREATED)
async def put_attachment(
    attachment_id: str,
    request: Request,
    context: CurrentContext,
    session: SessionDep,
    settings: SettingsDep,
    content_type: Annotated[str | None, Header()] = None,
    content_length: Annotated[str | None, Header()] = None,
) -> AttachmentOut:
    attachment_id = parse_id(attachment_id)
    if (content_type or "").split(";")[0].strip().lower() != OCTET_STREAM:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"expected {OCTET_STREAM}",
        )

    # An attachment is never changed once stored, so an id that exists needs no upload.
    # The client treats this as "already there".
    if await session.get(Attachment, (context.user.id, attachment_id)) is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="attachment_exists")

    data = await read_body(
        request, settings.max_attachment_bytes + ENCRYPTION_OVERHEAD, content_length
    )
    if len(data) < ENCRYPTION_OVERHEAD:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="invalid attachment"
        )

    # Uploads from one account take turns, so two at once cannot both squeeze under the
    # quota. SQLite (tests) has no row locks and ignores this.
    await session.execute(select(User.id).where(User.id == context.user.id).with_for_update())
    if await used_bytes(session, context.user.id) + len(data) > settings.attachment_quota_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail="quota_exceeded"
        )

    attachment = Attachment(
        id=attachment_id,
        user_id=context.user.id,
        size=len(data),
        data=data,
        created_at=utcnow(),
    )
    session.add(attachment)
    try:
        await session.commit()
    except IntegrityError as error:
        # The same id arrived twice at once.
        await session.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="attachment_exists"
        ) from error
    return AttachmentOut(
        id=attachment.id, size=attachment.size, created_at=attachment.created_at
    )


@router.get("/{attachment_id}")
async def get_attachment(
    attachment_id: str, context: CurrentContext, session: SessionDep
) -> Response:
    attachment = await session.get(Attachment, (context.user.id, parse_id(attachment_id)))
    if attachment is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="not found")
    return Response(
        content=attachment.data,
        media_type=OCTET_STREAM,
        headers={"Cache-Control": "no-store"},
    )


@router.delete("/{attachment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_attachment(
    attachment_id: str, context: CurrentContext, session: SessionDep
) -> Response:
    await session.execute(
        delete(Attachment).where(
            Attachment.user_id == context.user.id,
            Attachment.id == parse_id(attachment_id),
        )
    )
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
