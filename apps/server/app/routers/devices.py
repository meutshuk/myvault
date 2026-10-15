from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from app.deps import CurrentContext, SessionDep
from app.models import Device
from app.schemas import DeviceOut

router = APIRouter(prefix="/api/v1/devices", tags=["devices"])


@router.get("", response_model=list[DeviceOut])
async def list_devices(context: CurrentContext, session: SessionDep) -> list[DeviceOut]:
    result = await session.execute(
        select(Device).where(Device.user_id == context.user.id).order_by(Device.created_at)
    )
    return [
        DeviceOut(
            id=device.id,
            name=device.name,
            ip_address=device.ip_address,
            created_at=device.created_at,
            last_seen_at=device.last_seen_at,
            revoked=device.revoked,
        )
        for device in result.scalars().all()
    ]


@router.delete("/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_device(
    device_id: str, context: CurrentContext, session: SessionDep
) -> None:
    device = await session.get(Device, device_id)
    if device is None or device.user_id != context.user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="device not found")
    device.revoked = True
    await session.commit()