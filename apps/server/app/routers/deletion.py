from fastapi import APIRouter, status

from app.deletion import delete_account
from app.deps import CurrentContext, MailerDep, SessionDep, unauthorized
from app.routers.auth import notify_owner
from app.schemas import DeleteAccountRequest
from app.security import verify_auth_key

router = APIRouter(prefix="/api/v1/auth/delete", tags=["deletion"])

DELETED_SUBJECT = "Your MyVault account was deleted"
DELETED_BODY = (
    "Your MyVault account and everything the sync server held for it were just deleted. "
    "This cannot be undone.\n\nA device that was signed in keeps its own encrypted copy "
    "until you sign out on it.\n"
)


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
    await delete_account(session, user)
    await session.commit()
    await notify_owner(mailer, user, DELETED_SUBJECT, DELETED_BODY)
