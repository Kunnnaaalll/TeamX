import asyncio
from datetime import datetime, timezone
import logging

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from pymongo import ReturnDocument
from pymongo.errors import PyMongoError

from app.ai.memory import upsert_memory_chunk
from app.db import get_database
from app.routes.auth import get_current_user
from app.routes.messages import normalize_reactions, serialize_message
from app.routes.workspaces import _get_workspace_for_member, is_channel_visible_to_user
from app.services.notifications import (
    create_notifications,
    dispatch_notification_payloads,
    extract_mentioned_user_ids,
    get_workspace_member_profiles,
)
from app.sockets.chat import _clear_typing_for_sid_channel, sid_typing

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/workspaces", tags=["threads"])


class CreateReplyRequest(BaseModel):
    content: str | None = Field(default=None, max_length=10000)
    text: str | None = Field(default=None, max_length=10000)


class ToggleReactionRequest(BaseModel):
    emoji: str = Field(..., min_length=1)


def _verify_channel_access(db, workspace_id: str, channel_id: str, user_id: str) -> dict:
    """Verify workspace membership and channel visibility (including private channels)."""
    try:
        channel_oid = ObjectId(channel_id)
    except InvalidId:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Channel not found",
        )

    _get_workspace_for_member(db, workspace_id, user_id)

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

    return channel


def _parse_message_oid(message_id: str) -> ObjectId:
    try:
        return ObjectId(message_id)
    except InvalidId:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Message not found",
        )


def _index_reply_safe(
    workspace_id: str,
    channel_id: str,
    channel_name: str,
    parent_message_id: str,
    reply_payload: dict,
) -> None:
    """Index a thread reply in memory_chunks without allowing failures to break requests."""
    try:
        upsert_memory_chunk(
            workspace_id,
            "message",
            reply_payload["_id"],
            f"#{channel_name}",
            f"{reply_payload['sender_name']}: {reply_payload['content']}",
            {
                "channel_id": str(channel_id),
                "channel_name": channel_name,
                "parent_message_id": str(parent_message_id),
                "sender_id": str(reply_payload["sender_id"]),
                "sender_name": reply_payload["sender_name"],
            },
        )
    except Exception as exc:
        logger.warning("Failed to index thread reply %s: %s", reply_payload.get("_id"), exc)


def _fetch_thread_data(workspace_id: str, channel_id: str, message_id: str, user_id: str) -> dict:
    db = get_database()
    _verify_channel_access(db, workspace_id, channel_id, user_id)
    msg_oid = _parse_message_oid(message_id)

    parent_doc = db["messages"].find_one({"_id": msg_oid, "channel_id": channel_id})
    if not parent_doc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Message not found",
        )

    reply_docs = list(
        db["messages"]
        .find({"channel_id": channel_id, "parent_message_id": str(msg_oid)})
        .sort("created_at", 1)
    )
    return {
        "parent": serialize_message(parent_doc),
        "replies": [serialize_message(doc) for doc in reply_docs],
    }


def _create_thread_reply(
    workspace_id: str,
    channel_id: str,
    message_id: str,
    current_user: dict,
    body_text: str,
) -> tuple[str, dict, dict]:
    db = get_database()
    channel = _verify_channel_access(db, workspace_id, channel_id, current_user["id"])
    msg_oid = _parse_message_oid(message_id)

    parent_doc = db["messages"].find_one({"_id": msg_oid, "channel_id": channel_id})
    if not parent_doc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Message not found",
        )
    if parent_doc.get("parent_message_id"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot reply inside a nested thread.",
        )

    now = datetime.now(timezone.utc)
    user_id_str = str(current_user["id"])
    reply_doc = {
        "channel_id": str(channel_id),
        "sender_id": user_id_str,
        "sender_name": current_user["name"],
        "content": body_text,
        "type": "text",
        "is_ai": False,
        "parent_message_id": str(msg_oid),
        "reactions": [],
        "created_at": now,
    }
    insert_res = db["messages"].insert_one(reply_doc)
    reply_doc["_id"] = insert_res.inserted_id

    updated_parent = db["messages"].find_one_and_update(
        {"_id": msg_oid, "channel_id": channel_id},
        {
            "$inc": {"reply_count": 1},
            "$set": {"last_reply_at": now},
            "$addToSet": {"reply_participant_ids": user_id_str},
        },
        return_document=ReturnDocument.AFTER,
    )

    serialized_reply = serialize_message(reply_doc)
    serialized_parent = serialize_message(updated_parent or parent_doc)
    channel_name = channel.get("name") or str(channel_id)

    emit_payloads: list[dict] = []
    try:
        workspace = (
            db["workspaces"].find_one({"_id": ObjectId(workspace_id)})
            if ObjectId.is_valid(workspace_id)
            else None
        )
        if workspace:
            profiles = get_workspace_member_profiles(db, workspace)
            member_id_set = {p["user_id"] for p in profiles}
            allowed_user_ids = (
                {p["user_id"] for p in profiles if is_channel_visible_to_user(channel, p["user_id"])}
                if channel.get("type", "public") == "private"
                else None
            )

            mentioned_ids = extract_mentioned_user_ids(
                body_text,
                profiles,
                allowed_user_ids=allowed_user_ids,
            )
            mentioned_set = set(mentioned_ids)
            link_target = {
                "view": "chat",
                "channel_id": str(channel_id),
                "message_id": serialized_reply["_id"],
                "parent_message_id": str(msg_oid),
            }

            notif_items: list[dict] = []
            for uid in mentioned_ids:
                if uid != user_id_str:
                    notif_items.append(
                        {
                            "recipient_id": uid,
                            "workspace_id": workspace_id,
                            "actor_id": user_id_str,
                            "actor_name": current_user["name"],
                            "type": "mention",
                            "title": f"{current_user['name']} mentioned you in #{channel_name}",
                            "body": body_text,
                            "link_target": link_target,
                        }
                    )

            participant_candidates: list[str] = []
            parent_author = str(parent_doc.get("sender_id") or "").strip()
            if parent_author:
                participant_candidates.append(parent_author)
            for pid in parent_doc.get("reply_participant_ids") or []:
                pid_str = str(pid or "").strip()
                if pid_str:
                    participant_candidates.append(pid_str)

            seen_reply_recipients: set[str] = set()
            for uid in participant_candidates:
                if (
                    uid in seen_reply_recipients
                    or uid == user_id_str
                    or uid == "teamx-ai"
                    or uid in mentioned_set
                    or uid not in member_id_set
                ):
                    continue
                if allowed_user_ids is not None and uid not in allowed_user_ids:
                    continue
                seen_reply_recipients.add(uid)
                notif_items.append(
                    {
                        "recipient_id": uid,
                        "workspace_id": workspace_id,
                        "actor_id": user_id_str,
                        "actor_name": current_user["name"],
                        "type": "thread_reply",
                        "title": f"{current_user['name']} replied in #{channel_name}",
                        "body": body_text,
                        "link_target": link_target,
                    }
                )

            emit_payloads = create_notifications(notif_items, db=db)
    except Exception as exc:
        logger.warning("Failed to prepare thread reply notifications: %s", exc)

    return channel_name, serialized_reply, serialized_parent, emit_payloads


def _toggle_message_reaction(
    workspace_id: str,
    channel_id: str,
    message_id: str,
    user_id: str,
    emoji: str,
) -> tuple[str | None, list[dict]]:
    db = get_database()
    _verify_channel_access(db, workspace_id, channel_id, user_id)
    msg_oid = _parse_message_oid(message_id)

    msg_doc = db["messages"].find_one({"_id": msg_oid, "channel_id": channel_id})
    if not msg_doc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Message not found",
        )

    uid = str(user_id)
    reactions = normalize_reactions(msg_doc.get("reactions"))
    updated_reactions: list[dict] = []
    matched = False

    for entry in reactions:
        if entry["emoji"] == emoji:
            matched = True
            if uid in entry["user_ids"]:
                remaining = [u for u in entry["user_ids"] if u != uid]
                if remaining:
                    updated_reactions.append({"emoji": emoji, "user_ids": remaining})
            else:
                updated_reactions.append({"emoji": emoji, "user_ids": [*entry["user_ids"], uid]})
        else:
            updated_reactions.append(entry)

    if not matched:
        updated_reactions.append({"emoji": emoji, "user_ids": [uid]})

    db["messages"].update_one(
        {"_id": msg_oid, "channel_id": channel_id},
        {"$set": {"reactions": updated_reactions}},
    )

    raw_parent = msg_doc.get("parent_message_id")
    parent_message_id = str(raw_parent) if raw_parent else None
    return parent_message_id, updated_reactions


@router.get("/{workspace_id}/channels/{channel_id}/messages/{message_id}/replies")
async def list_thread_replies(
    workspace_id: str,
    channel_id: str,
    message_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Fetch a parent message and all its thread replies ordered oldest-to-newest."""
    try:
        return await asyncio.to_thread(
            _fetch_thread_data,
            workspace_id,
            channel_id,
            message_id,
            current_user["id"],
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.post(
    "/{workspace_id}/channels/{channel_id}/messages/{message_id}/replies",
    status_code=status.HTTP_201_CREATED,
)
async def create_thread_reply(
    workspace_id: str,
    channel_id: str,
    message_id: str,
    payload: CreateReplyRequest,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Create a thread reply on a top-level message, index it, and broadcast via Socket.IO."""
    raw_body = payload.content if payload.content is not None else payload.text
    body_text = (raw_body or "").strip()
    if not body_text:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Reply content cannot be empty",
        )

    try:
        channel_name, serialized_reply, serialized_parent, emit_payloads = await asyncio.to_thread(
            _create_thread_reply,
            workspace_id,
            channel_id,
            message_id,
            current_user,
            body_text,
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    asyncio.create_task(
        asyncio.to_thread(
            _index_reply_safe,
            workspace_id,
            channel_id,
            channel_name,
            message_id,
            serialized_reply,
        )
    )

    sio = getattr(request.app.state, "sio", None)
    if sio is not None:
        user_id_str = str(current_user["id"])
        for sid, channels_map in list(sid_typing.items()):
            entry = channels_map.get(channel_id)
            if entry and str(entry.get("user_id")) == user_id_str:
                await _clear_typing_for_sid_channel(sio, sid, channel_id)

        await sio.emit(
            "message:reply_created",
            {
                "workspace_id": workspace_id,
                "channel_id": channel_id,
                "parent_message_id": str(message_id),
                "reply": serialized_reply,
                "reply_count": serialized_parent["reply_count"],
                "last_reply_at": serialized_parent["last_reply_at"],
                "reply_participant_ids": serialized_parent["reply_participant_ids"],
            },
            room=channel_id,
        )
        await dispatch_notification_payloads(sio, emit_payloads)

    return {
        "reply": serialized_reply,
        "parent_summary": {
            "id": str(message_id),
            "reply_count": serialized_parent["reply_count"],
            "last_reply_at": serialized_parent["last_reply_at"],
            "reply_participant_ids": serialized_parent["reply_participant_ids"],
        },
    }


@router.post("/{workspace_id}/channels/{channel_id}/messages/{message_id}/reactions")
async def toggle_reaction(
    workspace_id: str,
    channel_id: str,
    message_id: str,
    payload: ToggleReactionRequest,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Toggle an emoji reaction for the current user on a channel message or reply."""
    emoji = payload.emoji.strip()
    if not emoji or len(emoji) > 16:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Emoji must be between 1 and 16 characters",
        )

    try:
        parent_message_id, updated_reactions = await asyncio.to_thread(
            _toggle_message_reaction,
            workspace_id,
            channel_id,
            message_id,
            current_user["id"],
            emoji,
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    sio = getattr(request.app.state, "sio", None)
    if sio is not None:
        await sio.emit(
            "message:reaction_updated",
            {
                "workspace_id": workspace_id,
                "channel_id": channel_id,
                "message_id": str(message_id),
                "parent_message_id": parent_message_id,
                "reactions": updated_reactions,
            },
            room=channel_id,
        )

    return {
        "message_id": str(message_id),
        "parent_message_id": parent_message_id,
        "reactions": updated_reactions,
    }
