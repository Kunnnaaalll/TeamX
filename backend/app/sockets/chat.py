import asyncio
from datetime import datetime, timezone

from bson import ObjectId
import socketio
from socketio.exceptions import ConnectionRefusedError

from app.ai.memory import upsert_memory_chunk
from app.db import get_database
from app.routes.auth import decode_user_from_token
from app.routes.messages import serialize_message
from app.routes.workspaces import is_channel_visible_to_user, resolve_member_role
from app.services.notifications import (
    create_notifications,
    dispatch_notification_payloads,
    extract_mentioned_user_ids,
    get_workspace_member_profiles,
    user_room,
)

# In-memory typing state targeting a single-worker deployment:
# sid -> { channel_id: { "workspace_id": str, "channel_id": str, "user_id": str, "user_name": str } }
sid_typing: dict[str, dict[str, dict]] = {}


def _can_access_channel(
    channel_id: str,
    user_id: str,
    expected_workspace_id: str | None = None,
) -> tuple[bool, str | None]:
    """Verify the authenticated user is a workspace member with access to channel_id."""
    if not ObjectId.is_valid(channel_id):
        return False, None

    db = get_database()
    channel = db["channels"].find_one(
        {"_id": ObjectId(channel_id)},
        {"workspace_id": 1, "type": 1, "members": 1, "created_by": 1},
    )
    if not channel:
        return False, None

    workspace_id = channel.get("workspace_id")
    if expected_workspace_id and workspace_id != expected_workspace_id:
        return False, None
    if not workspace_id or not ObjectId.is_valid(workspace_id):
        return False, None

    workspace = db["workspaces"].find_one(
        {"_id": ObjectId(workspace_id)},
        {"members": 1, "created_by": 1},
    )
    if not workspace or resolve_member_role(workspace, user_id) is None:
        return False, None

    if not is_channel_visible_to_user(channel, user_id):
        return False, None

    return True, workspace_id


def _create_message_mention_notifications(
    workspace_id: str,
    channel_id: str,
    channel_name: str | None,
    message_id: str,
    sender_id: str,
    sender_name: str,
    content: str,
) -> list[dict]:
    """Build and store mention notifications for a newly sent channel message."""
    if not workspace_id or sender_id == "teamx-ai" or not ObjectId.is_valid(workspace_id):
        return []
    db = get_database()
    workspace = db["workspaces"].find_one({"_id": ObjectId(workspace_id)})
    if not workspace:
        return []

    channel = (
        db["channels"].find_one(
            {"_id": ObjectId(channel_id), "workspace_id": workspace_id},
            {"type": 1, "members": 1, "created_by": 1, "name": 1},
        )
        if ObjectId.is_valid(channel_id)
        else None
    )
    profiles = get_workspace_member_profiles(db, workspace)
    allowed_user_ids = None
    if channel and channel.get("type", "public") == "private":
        allowed_user_ids = {
            p["user_id"] for p in profiles if is_channel_visible_to_user(channel, p["user_id"])
        }

    mentioned_ids = extract_mentioned_user_ids(
        content,
        profiles,
        allowed_user_ids=allowed_user_ids,
    )
    resolved_channel_name = channel_name or (channel or {}).get("name") or channel_id
    items = [
        {
            "recipient_id": uid,
            "workspace_id": workspace_id,
            "actor_id": sender_id,
            "actor_name": sender_name,
            "type": "mention",
            "title": f"{sender_name} mentioned you in #{resolved_channel_name}",
            "body": content,
            "link_target": {
                "view": "chat",
                "channel_id": str(channel_id),
                "message_id": str(message_id),
                "parent_message_id": None,
            },
        }
        for uid in mentioned_ids
        if uid != sender_id
    ]
    return create_notifications(items, db=db)


def _insert_message(
    channel_id: str,
    user_id: str,
    user_name: str,
    content: str,
) -> tuple[dict, str | None, str | None]:
    """Persist a chat message in MongoDB and return payload plus workspace/channel metadata."""
    db = get_database()
    message_doc = {
        "channel_id": channel_id,
        "sender_id": user_id,
        "sender_name": user_name,
        "content": content,
        "type": "text",
        "created_at": datetime.now(timezone.utc),
    }
    result = db["messages"].insert_one(message_doc)
    message_doc["_id"] = result.inserted_id

    workspace_id = None
    channel_name = None
    if ObjectId.is_valid(channel_id):
        channel = db["channels"].find_one(
            {"_id": ObjectId(channel_id)},
            {"workspace_id": 1, "name": 1},
        )
        if channel:
            workspace_id = channel.get("workspace_id")
            channel_name = channel.get("name")

    return serialize_message(message_doc), workspace_id, channel_name


async def _clear_typing_for_sid_channel(
    sio: socketio.AsyncServer,
    sid: str,
    channel_id: str,
) -> None:
    """Clear active typing state for (sid, channel_id) and notify channel peers."""
    channels_map = sid_typing.get(sid)
    if not channels_map or channel_id not in channels_map:
        return
    entry = channels_map.pop(channel_id, None)
    if not channels_map:
        sid_typing.pop(sid, None)
    if entry:
        await sio.emit(
            "typing:update",
            {
                "workspace_id": entry["workspace_id"],
                "channel_id": channel_id,
                "user_id": entry["user_id"],
                "user_name": entry["user_name"],
                "is_typing": False,
            },
            room=channel_id,
            skip_sid=sid,
        )


def register_chat_handlers(sio: socketio.AsyncServer) -> None:
    """Register Socket.IO event handlers for real-time channel chat and typing indicators."""

    @sio.event
    async def connect(sid, environ, auth=None):
        """Authenticate connecting client via JWT and store user info in session."""
        token = auth.get("token") if isinstance(auth, dict) else None
        if isinstance(token, str) and token.lower().startswith("bearer "):
            token = token[7:].strip()

        if not token or not isinstance(token, str):
            raise ConnectionRefusedError("Authentication token required")

        try:
            user = await asyncio.to_thread(decode_user_from_token, token)
        except Exception as exc:
            raise ConnectionRefusedError(str(exc) or "Invalid authentication token")

        await sio.save_session(
            sid,
            {
                "user_id": user["id"],
                "user_name": user["name"],
            },
        )
        await sio.enter_room(sid, user_room(str(user["id"])))

    @sio.event
    async def disconnect(sid):
        """Clear any active typing indicators held by the disconnecting socket."""
        channels_map = sid_typing.pop(sid, None)
        if channels_map:
            for channel_id, entry in channels_map.items():
                await sio.emit(
                    "typing:update",
                    {
                        "workspace_id": entry["workspace_id"],
                        "channel_id": channel_id,
                        "user_id": entry["user_id"],
                        "user_name": entry["user_name"],
                        "is_typing": False,
                    },
                    room=channel_id,
                    skip_sid=sid,
                )

    @sio.event
    async def join_channel(sid, data):
        """Add the connected client to the Socket.IO room for channel_id after checking access."""
        if not isinstance(data, dict):
            return
        channel_id = str(data.get("channel_id") or "").strip()
        if not channel_id:
            return

        session = await sio.get_session(sid)
        user_id = session.get("user_id") if session else None
        if not user_id:
            return

        allowed, _ = await asyncio.to_thread(_can_access_channel, channel_id, str(user_id))
        if not allowed:
            return

        await sio.enter_room(sid, channel_id)

    @sio.event
    async def leave_channel(sid, data):
        """Remove the connected client from the room and clear its typing state."""
        if not isinstance(data, dict):
            return
        channel_id = str(data.get("channel_id") or "").strip()
        if not channel_id:
            return
        await _clear_typing_for_sid_channel(sio, sid, channel_id)
        await sio.leave_room(sid, channel_id)

    @sio.on("typing:start")
    async def typing_start(sid, data):
        """Relay a user's typing:start event to other members in the channel room."""
        if not isinstance(data, dict):
            return
        channel_id = str(data.get("channel_id") or "").strip()
        workspace_id = str(data.get("workspace_id") or "").strip() or None
        if not channel_id:
            return

        session = await sio.get_session(sid)
        user_id = session.get("user_id") if session else None
        user_name = session.get("user_name") if session else None
        if not user_id or not user_name:
            return

        allowed, resolved_ws_id = await asyncio.to_thread(
            _can_access_channel,
            channel_id,
            str(user_id),
            workspace_id,
        )
        if not allowed or not resolved_ws_id:
            return

        sid_typing.setdefault(sid, {})[channel_id] = {
            "workspace_id": resolved_ws_id,
            "channel_id": channel_id,
            "user_id": str(user_id),
            "user_name": str(user_name),
        }
        await sio.emit(
            "typing:update",
            {
                "workspace_id": resolved_ws_id,
                "channel_id": channel_id,
                "user_id": str(user_id),
                "user_name": str(user_name),
                "is_typing": True,
            },
            room=channel_id,
            skip_sid=sid,
        )

    @sio.on("typing:stop")
    async def typing_stop(sid, data):
        """Clear a user's typing indicator and notify channel peers."""
        if not isinstance(data, dict):
            return
        channel_id = str(data.get("channel_id") or "").strip()
        workspace_id = str(data.get("workspace_id") or "").strip() or None
        if not channel_id:
            return

        session = await sio.get_session(sid)
        user_id = session.get("user_id") if session else None
        user_name = session.get("user_name") if session else None
        if not user_id or not user_name:
            return

        channels_map = sid_typing.get(sid)
        if channels_map and channel_id in channels_map:
            await _clear_typing_for_sid_channel(sio, sid, channel_id)
            return

        allowed, resolved_ws_id = await asyncio.to_thread(
            _can_access_channel,
            channel_id,
            str(user_id),
            workspace_id,
        )
        if not allowed or not resolved_ws_id:
            return

        await sio.emit(
            "typing:update",
            {
                "workspace_id": resolved_ws_id,
                "channel_id": channel_id,
                "user_id": str(user_id),
                "user_name": str(user_name),
                "is_typing": False,
            },
            room=channel_id,
            skip_sid=sid,
        )

    @sio.event
    async def send_message(sid, data):
        """Persist a new message to MongoDB and broadcast it to the channel room."""
        if not isinstance(data, dict):
            return

        channel_id = str(data.get("channel_id") or "").strip()
        content = str(data.get("content") or "").strip()
        if not channel_id or not content:
            return

        session = await sio.get_session(sid)
        user_id = session.get("user_id") if session else None
        user_name = session.get("user_name") if session else None
        if not user_id or not user_name:
            return

        allowed, _ = await asyncio.to_thread(_can_access_channel, channel_id, str(user_id))
        if not allowed:
            return

        await _clear_typing_for_sid_channel(sio, sid, channel_id)

        payload, workspace_id, channel_name = await asyncio.to_thread(
            _insert_message,
            channel_id,
            str(user_id),
            str(user_name),
            content,
        )
        await sio.emit("new_message", payload, room=channel_id)

        if workspace_id:
            title = f"#{channel_name}" if channel_name else f"#{channel_id}"
            asyncio.create_task(
                asyncio.to_thread(
                    upsert_memory_chunk,
                    workspace_id,
                    "message",
                    payload["_id"],
                    title,
                    f"{user_name}: {content}",
                    {
                        "channel_id": channel_id,
                        "channel_name": channel_name,
                        "sender_id": str(user_id),
                        "sender_name": str(user_name),
                    },
                )
            )

            async def _notify_mentions():
                emit_payloads = await asyncio.to_thread(
                    _create_message_mention_notifications,
                    workspace_id,
                    channel_id,
                    channel_name,
                    payload["_id"],
                    str(user_id),
                    str(user_name),
                    content,
                )
                await dispatch_notification_payloads(sio, emit_payloads)

            asyncio.create_task(_notify_mentions())
