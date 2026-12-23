import asyncio
from datetime import datetime, timezone
import logging

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from pymongo import ReturnDocument
from pymongo.errors import PyMongoError

from app.db import get_database
from app.routes.auth import get_current_user
from app.routes.workspaces import _get_workspace_for_member, is_channel_visible_to_user

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/workspaces", tags=["read_receipts"])


class MarkChannelReadRequest(BaseModel):
    message_id: str = Field(..., min_length=1)


def _as_utc(value) -> datetime:
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)
    return datetime.min.replace(tzinfo=timezone.utc)


def _format_iso(value) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return _as_utc(value).isoformat()
    return str(value)


def ensure_read_state_indexes() -> None:
    """Create indexes for per-user channel read cursors without touching existing indexes."""
    try:
        db = get_database()
        db["channel_read_states"].create_index(
            [("channel_id", 1), ("user_id", 1)],
            unique=True,
            background=True,
        )
        db["channel_read_states"].create_index(
            [("workspace_id", 1), ("channel_id", 1)],
            background=True,
        )
    except PyMongoError as exc:
        logger.warning("Failed to create channel_read_states indexes: %s", exc)


def serialize_read_state(doc: dict) -> dict:
    """Convert a MongoDB channel read state document into a JSON-serializable dict."""
    return {
        "user_id": str(doc["user_id"]),
        "last_read_message_id": str(doc["last_read_message_id"]),
        "last_read_message_created_at": _format_iso(doc.get("last_read_message_created_at")),
        "updated_at": _format_iso(doc.get("updated_at")),
    }


def _verify_channel_access(
    db,
    workspace_id: str,
    channel_id: str,
    user_id: str,
) -> tuple[dict, dict]:
    try:
        channel_oid = ObjectId(channel_id)
    except InvalidId:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Channel not found",
        )

    workspace = _get_workspace_for_member(db, workspace_id, user_id)
    channel = db["channels"].find_one({"_id": channel_oid, "workspace_id": workspace_id})
    if not channel:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Channel not found",
        )

    if not is_channel_visible_to_user(channel, user_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this channel",
        )

    return workspace, channel


def _list_read_states_sync(workspace_id: str, channel_id: str, user_id: str) -> dict:
    db = get_database()
    workspace, channel = _verify_channel_access(db, workspace_id, channel_id, user_id)

    workspace_member_ids = {
        str(m.get("user_id")) for m in (workspace.get("members") or []) if m.get("user_id")
    }
    if channel.get("type", "public") == "private":
        allowed_ids = {
            uid for uid in workspace_member_ids if is_channel_visible_to_user(channel, uid)
        }
    else:
        allowed_ids = workspace_member_ids

    docs = list(
        db["channel_read_states"].find(
            {
                "workspace_id": str(workspace_id),
                "channel_id": str(channel_id),
            }
        )
    )
    filtered = [doc for doc in docs if str(doc.get("user_id")) in allowed_ids]
    return {"read_states": [serialize_read_state(doc) for doc in filtered]}


def _mark_channel_read_sync(
    workspace_id: str,
    channel_id: str,
    message_id: str,
    user_id: str,
) -> tuple[dict, bool]:
    db = get_database()
    _verify_channel_access(db, workspace_id, channel_id, user_id)

    try:
        msg_oid = ObjectId(message_id)
    except InvalidId:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Message not found",
        )

    msg_doc = db["messages"].find_one({"_id": msg_oid, "channel_id": str(channel_id)})
    if not msg_doc or msg_doc.get("parent_message_id"):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Message not found",
        )

    user_id_str = str(user_id)
    msg_id_str = str(msg_oid)
    msg_created_at = (
        _as_utc(msg_doc.get("created_at"))
        if isinstance(msg_doc.get("created_at"), datetime)
        else datetime.now(timezone.utc)
    )

    existing = db["channel_read_states"].find_one(
        {
            "channel_id": str(channel_id),
            "user_id": user_id_str,
        }
    )
    if existing:
        existing_key = (
            _as_utc(existing.get("last_read_message_created_at")),
            str(existing.get("last_read_message_id") or ""),
        )
        target_key = (msg_created_at, msg_id_str)
        if existing_key >= target_key:
            return serialize_read_state(existing), False

    now = datetime.now(timezone.utc)
    updated = db["channel_read_states"].find_one_and_update(
        {
            "channel_id": str(channel_id),
            "user_id": user_id_str,
        },
        {
            "$set": {
                "workspace_id": str(workspace_id),
                "channel_id": str(channel_id),
                "user_id": user_id_str,
                "last_read_message_id": msg_id_str,
                "last_read_message_created_at": msg_created_at,
                "updated_at": now,
            }
        },
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    return serialize_read_state(updated), True


@router.get("/{workspace_id}/channels/{channel_id}/read-states")
async def get_channel_read_states(
    workspace_id: str,
    channel_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Return current per-user read cursors for the given channel."""
    try:
        return await asyncio.to_thread(
            _list_read_states_sync,
            workspace_id,
            channel_id,
            current_user["id"],
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.post("/{workspace_id}/channels/{channel_id}/read")
async def mark_channel_read(
    workspace_id: str,
    channel_id: str,
    payload: MarkChannelReadRequest,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Advance the current user's read cursor in channel_id (forward-only) and broadcast."""
    try:
        cursor_payload, advanced = await asyncio.to_thread(
            _mark_channel_read_sync,
            workspace_id,
            channel_id,
            payload.message_id.strip(),
            current_user["id"],
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    if advanced:
        sio = getattr(getattr(request, "app", None), "state", None)
        sio_server = getattr(sio, "sio", None) if sio is not None else None
        if sio_server is not None:
            await sio_server.emit(
                "channel:read_updated",
                {
                    "workspace_id": str(workspace_id),
                    "channel_id": str(channel_id),
                    **cursor_payload,
                },
                room=str(channel_id),
            )

    return cursor_payload
