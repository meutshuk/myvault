from datetime import datetime, timedelta

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import delete, select

from app.config import Settings
from app.deletion import delete_account, notify_deleted
from app.deps import CurrentContext, MailerDep, SessionDep, SettingsDep, unauthorized
from app.mailer import Mailer
from app.models import DeletionToken, User, as_utc, utcnow
from app.routers.auth import find_user, logger
from app.schemas import (
    DeleteAccountRequest,
    DeletionRequest,
    DeletionScheduled,
    DeletionTokenRequest,
)
from app.security import hash_token, new_token, verify_auth_key

router = APIRouter(prefix="/api/v1/auth/delete", tags=["deletion"])

CONFIRM = "confirm"
CANCEL = "cancel"


@router.post("", status_code=status.HTTP_204_NO_CONTENT)
async def delete_now(
    payload: DeleteAccountRequest,
    context: CurrentContext,
    session: SessionDep,
    mailer: MailerDep,
) -> None:
    """Deletes the account at once. The key proves the person knows the master password."""
    user = context.user
    if not verify_auth_key(user.auth_hash, payload.current_auth_key):
        raise unauthorized("invalid credentials")
    email = user.email
    await delete_account(session, user)
    await session.commit()
    await notify_deleted(mailer, email)


def add_token(session: SessionDep, user: User, purpose: str, expires_at: datetime) -> str:
    token = new_token()
    session.add(
        DeletionToken(
            user_id=user.id,
            purpose=purpose,
            token_hash=hash_token(token),
            expires_at=expires_at,
        )
    )
    return token


def link(settings: Settings, purpose: str, token: str) -> str:
    # The token goes after the #, which browsers do not send, so it stays out of access logs.
    return f"{settings.public_base_url.rstrip('/')}/delete-account/{purpose}#token={token}"


async def send_or_fail(mailer: Mailer, to: str, subject: str, body: str) -> None:
    """These mails carry the links the whole flow rests on, so without them nothing happens."""
    try:
        await mailer.send(to, subject, body)
    except Exception as error:
        logger.warning("could not send an account deletion link")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="email delivery is not available",
        ) from error


async def take_token(session: SessionDep, token: str, purpose: str) -> User:
    """Finds the account a link belongs to, locks it and uses the link up."""
    invalid = HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST, detail="invalid or expired link"
    )
    matching = (
        select(DeletionToken)
        .where(DeletionToken.token_hash == hash_token(token))
        .where(DeletionToken.purpose == purpose)
    )
    found = (await session.execute(matching)).scalar_one_or_none()
    if found is None:
        raise invalid
    # Lock the account before looking again, so one link pressed twice at once counts once.
    user = (
        await session.execute(select(User).where(User.id == found.user_id).with_for_update())
    ).scalar_one_or_none()
    record = (
        await session.execute(matching.execution_options(populate_existing=True))
    ).scalar_one_or_none()
    if user is None or record is None or as_utc(record.expires_at) <= utcnow():
        raise invalid
    await session.delete(record)
    return user


@router.post("/request", status_code=status.HTTP_202_ACCEPTED)
async def request_deletion(
    payload: DeletionRequest, session: SessionDep, settings: SettingsDep, mailer: MailerDep
) -> None:
    """Emails a link to confirm the deletion. The answer is the same for an unknown email."""
    user = await find_user(session, payload.email)
    if user is None:
        return
    # Only the newest link works.
    await session.execute(
        delete(DeletionToken)
        .where(DeletionToken.user_id == user.id)
        .where(DeletionToken.purpose == CONFIRM)
    )
    token = add_token(
        session, user, CONFIRM, utcnow() + timedelta(seconds=settings.deletion_token_ttl_seconds)
    )
    await send_or_fail(
        mailer,
        user.email,
        "Confirm deleting your MyVault account",
        "Someone asked to delete your MyVault account. To go ahead, open this link and "
        f"confirm:\n\n    {link(settings, CONFIRM, token)}\n\n"
        f"The account is deleted {settings.deletion_grace_days} days after you confirm. If "
        "this was not you, ignore this email and nothing happens.\n",
    )
    await session.commit()


@router.post("/confirm", response_model=DeletionScheduled)
async def confirm_deletion(
    payload: DeletionTokenRequest, session: SessionDep, settings: SettingsDep, mailer: MailerDep
) -> DeletionScheduled:
    user = await take_token(session, payload.token, CONFIRM)
    # Confirming again does not push a date that is already set further away.
    due_at = (
        as_utc(user.deletion_due_at)
        if user.deletion_due_at
        else utcnow() + timedelta(days=settings.deletion_grace_days)
    )
    user.deletion_due_at = due_at
    token = add_token(session, user, CANCEL, due_at)
    # Sent before the commit: a deletion its owner was never told about must not be set.
    await send_or_fail(
        mailer,
        user.email,
        "Your MyVault account will be deleted",
        f"Your MyVault account will be deleted on {due_at:%d %B %Y at %H:%M} UTC, with "
        "everything the sync server holds for it. Until then it works as usual.\n\n"
        f"To keep the account, open this link and cancel:\n\n"
        f"    {link(settings, CANCEL, token)}\n\n"
        "If this was not you, cancel now and change the password of your email account.\n",
    )
    await session.commit()
    return DeletionScheduled(due_at=due_at)


@router.post("/cancel", status_code=status.HTTP_204_NO_CONTENT)
async def cancel_deletion(payload: DeletionTokenRequest, session: SessionDep) -> None:
    user = await take_token(session, payload.token, CANCEL)
    user.deletion_due_at = None
    # A confirm link still in the mailbox must not be able to start it again.
    await session.execute(delete(DeletionToken).where(DeletionToken.user_id == user.id))
    await session.commit()
