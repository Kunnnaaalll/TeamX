from datetime import datetime, timezone

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException, status
from pymongo.errors import PyMongoError

from app.db import get_database
from app.routes.auth import get_current_user
from app.routes.workspaces import _get_workspace_for_member, is_channel_visible_to_user

router = APIRouter(prefix="/api/channels", tags=["messages"])


def _format_iso(value) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.isoformat()
    return str(value)


def normalize_reactions(raw_reactions) -> list[dict]:
    """Normalize reactions into deduplicated [{emoji, user_ids}] dicts."""
    if not isinstance(raw_reactions, list):
        return []
    normalized: list[dict] = []
    for item in raw_reactions:
        if not isinstance(item, dict):
            continue
        emoji = str(item.get("emoji") or "").strip()
        if not emoji:
            continue
        raw_user_ids = item.get("user_ids")
        if not isinstance(raw_user_ids, list):
            continue
        seen: set[str] = set()
        user_ids: list[str] = []
        for uid in raw_user_ids:
            uid_str = str(uid or "").strip()
            if uid_str and uid_str not in seen:
                seen.add(uid_str)
                user_ids.append(uid_str)
        if user_ids:
            normalized.append({"emoji": emoji, "user_ids": user_ids})
    return normalized


def ensure_message_indexes() -> None:
    """Create the compound thread/feed index on messages without breaking startup."""
    try:
        db = get_database()
        db["messages"].create_index(
            [("channel_id", 1), ("parent_message_id", 1), ("created_at", 1)],
            background=True,
        )
    except PyMongoError:
        pass


def serialize_message(doc: dict) -> dict:
    """Convert a MongoDB message document into a JSON-serializable dict."""
    raw_parent_id = doc.get("parent_message_id")
    raw_participants = doc.get("reply_participant_ids")
    participants = (
        [str(uid) for uid in raw_participants if uid]
        if isinstance(raw_participants, list)
        else []
    )

    raw_attachments = doc.get("attachments")
    attachments = raw_attachments if isinstance(raw_attachments, list) else []

    return {
        "_id": str(doc["_id"]),
        "channel_id": str(doc["channel_id"]),
        "sender_id": str(doc["sender_id"]),
        "sender_name": doc["sender_name"],
        "content": doc["content"],
        "type": doc.get("type", "text"),
        "is_ai": bool(doc.get("is_ai", False)),
        "created_at": _format_iso(doc.get("created_at")),
        "parent_message_id": str(raw_parent_id) if raw_parent_id else None,
        "reply_count": int(doc.get("reply_count") or 0),
        "last_reply_at": _format_iso(doc.get("last_reply_at")),
        "reply_participant_ids": participants,
        "reactions": normalize_reactions(doc.get("reactions")),
        "attachments": attachments,
    }


@router.get("/{channel_id}/messages")
def list_channel_messages(
    channel_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Return the latest 50 top-level messages for a channel sorted by created_at ascending."""
    try:
        channel_oid = ObjectId(channel_id)
    except InvalidId:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Channel not found",
        )

    try:
        db = get_database()
        channel = db["channels"].find_one({"_id": channel_oid})
        if not channel:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Channel not found",
            )

        _get_workspace_for_member(db, channel["workspace_id"], current_user["id"])
        if not is_channel_visible_to_user(channel, current_user["id"]):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have access to this channel",
            )

        cursor = (
            db["messages"]
            .find(
                {
                    "channel_id": channel_id,
                    "$or": [
                        {"parent_message_id": None},
                        {"parent_message_id": {"$exists": False}},
                    ],
                }
            )
            .sort("created_at", -1)
            .limit(50)
        )
        docs = list(cursor)
        docs.reverse()
        return [serialize_message(doc) for doc in docs]
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )
