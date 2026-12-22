"""Deleting an account and everything the server holds for it."""

from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Attachment, Device, Item, RegistrationToken, User


async def delete_account(session: AsyncSession, user: User) -> None:
    """Removes every row that belongs to the account. The caller commits.

    Each table is named, although the foreign keys cascade: SQLite only enforces them when
    asked to, and a table added later without a cascade should fail a test, not linger.
    """
    for table in (Item, Attachment, Device):
        await session.execute(delete(table).where(table.user_id == user.id))
    # These rows go by email, because they exist before the account does.
    await session.execute(delete(RegistrationToken).where(RegistrationToken.email == user.email))
    await session.execute(delete(User).where(User.id == user.id))
