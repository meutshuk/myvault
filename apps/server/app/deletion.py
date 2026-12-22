"""Deleting an account and everything the server holds for it."""

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.db import SessionLocal
from app.mailer import Mailer, MailerNotConfigured, get_mailer
from app.models import (
    Attachment,
    DeletionToken,
    Device,
    Item,
    RegistrationToken,
    User,
    utcnow,
)

CHECK_INTERVAL_SECONDS = 60 * 60

DELETED_SUBJECT = "Your MyVault account was deleted"
DELETED_BODY = (
    "Your MyVault account and everything the sync server held for it were just deleted. "
    "This cannot be undone.\n\nA device that was signed in keeps its own encrypted copy "
    "until you sign out on it.\n"
)

logger = logging.getLogger(__name__)


async def delete_account(session: AsyncSession, user: User) -> None:
    """Removes every row that belongs to the account. The caller commits.

    Each table is named, although the foreign keys cascade: SQLite only enforces them when
    asked to, and a table added later without a cascade should fail a test, not linger.
    """
    for table in (Item, Attachment, Device, DeletionToken):
        await session.execute(delete(table).where(table.user_id == user.id))
    # These rows go by email, because they exist before the account does.
    await session.execute(delete(RegistrationToken).where(RegistrationToken.email == user.email))
    await session.execute(delete(User).where(User.id == user.id))


async def notify_deleted(mailer: Mailer, email: str) -> None:
    """Mail trouble never matters here: the account is already gone."""
    try:
        await mailer.send(email, DELETED_SUBJECT, DELETED_BODY)
    except MailerNotConfigured:
        pass
    except Exception:
        logger.warning("could not send an account deletion notice")


async def delete_due_accounts(
    factory: async_sessionmaker[AsyncSession], mailer: Mailer
) -> int:
    """Deletes the accounts whose wait is over, one transaction each.

    The row is locked and checked again before it goes, so a cancellation that lands first
    wins, and two API processes doing this at once do not trip over each other.
    """
    async with factory() as session:
        due = (
            (await session.execute(select(User.id).where(User.deletion_due_at <= utcnow())))
            .scalars()
            .all()
        )
    deleted = 0
    for user_id in due:
        async with factory() as session:
            user = (
                await session.execute(
                    select(User)
                    .where(User.id == user_id, User.deletion_due_at <= utcnow())
                    .with_for_update(skip_locked=True)
                )
            ).scalar_one_or_none()
            if user is None:
                continue
            email = user.email
            await delete_account(session, user)
            await session.commit()
        deleted += 1
        await notify_deleted(mailer, email)
    return deleted


async def _check_forever() -> None:
    while True:
        try:
            await delete_due_accounts(SessionLocal, get_mailer())
        except Exception:
            logger.exception("could not check for accounts due for deletion")
        await asyncio.sleep(CHECK_INTERVAL_SECONDS)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    task = asyncio.create_task(_check_forever())
    yield
    task.cancel()
    with suppress(asyncio.CancelledError):
        await task
