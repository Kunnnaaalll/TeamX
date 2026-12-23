import asyncio

from bson import ObjectId
import socketio

from app.db import get_database
from app.routes.workspaces import resolve_member_role

# In-memory presence stores targeting a single-worker deployment:
# workspace_id -> { user_id: set(sids) }
workspace_presence: dict[str, dict[str, set[str]]] = {}
# Reverse lookup: sid -> { "user_id": str, "user_name": str, "workspace_ids": set[str] }
sid_presence: dict[str, dict] = {}


def workspace_room(workspace_id: str) -> str:
    return f"workspace:{workspace_id}"


def _is_workspace_member(workspace_id: str, user_id: str) -> bool:
    if not ObjectId.is_valid(workspace_id):
        return False
    db = get_database()
    ws = db["workspaces"].find_one({"_id": ObjectId(workspace_id)}, {"members": 1, "created_by": 1})
    if not ws:
        return False
    return resolve_member_role(ws, user_id) is not None


def get_online_user_ids(workspace_id: str) -> list[str]:
    """Return sorted list of currently online user IDs for a workspace."""
    users_map = workspace_presence.get(workspace_id, {})
    return sorted(uid for uid, sids in users_map.items() if sids)


async def _emit_presence_update(
    sio: socketio.AsyncServer,
    workspace_id: str,
    to: str | None = None,
) -> None:
    payload = {
        "workspace_id": workspace_id,
        "online_user_ids": get_online_user_ids(workspace_id),
    }
    if to:
        await sio.emit("presence:update", payload, to=to)
    else:
        await sio.emit("presence:update", payload, room=workspace_room(workspace_id))


async def _register_sid_in_workspace(
    sio: socketio.AsyncServer,
    sid: str,
    workspace_id: str,
    user_id: str,
    user_name: str,
) -> None:
    ws_users = workspace_presence.setdefault(workspace_id, {})
    user_sids = ws_users.setdefault(user_id, set())
    was_offline = len(user_sids) == 0
    user_sids.add(sid)

    entry = sid_presence.setdefault(
        sid,
        {"user_id": user_id, "user_name": user_name, "workspace_ids": set()},
    )
    entry["workspace_ids"].add(workspace_id)

    if was_offline:
        await _emit_presence_update(sio, workspace_id)
    else:
        # Ensure newly joined tab receives current online list even if another tab was open
        await _emit_presence_update(sio, workspace_id, to=sid)


async def _unregister_sid_from_workspace(
    sio: socketio.AsyncServer,
    sid: str,
    workspace_id: str,
) -> None:
    entry = sid_presence.get(sid)
    user_id = entry.get("user_id") if entry else None
    if not user_id:
        session = await sio.get_session(sid)
        user_id = session.get("user_id") if session else None

    if entry and workspace_id in entry["workspace_ids"]:
        entry["workspace_ids"].discard(workspace_id)
        if not entry["workspace_ids"]:
            sid_presence.pop(sid, None)

    ws_users = workspace_presence.get(workspace_id)
    if not ws_users or not user_id:
        return

    user_sids = ws_users.get(user_id)
    if not user_sids or sid not in user_sids:
        return

    user_sids.discard(sid)
    became_offline = False
    if not user_sids:
        ws_users.pop(user_id, None)
        became_offline = True
    if not ws_users:
        workspace_presence.pop(workspace_id, None)

    if became_offline:
        await _emit_presence_update(sio, workspace_id)


def register_workspace_handlers(sio: socketio.AsyncServer) -> None:
    """Register Socket.IO room and presence handlers for workspaces."""
    existing_disconnect = sio.handlers.get("/", {}).get("disconnect")

    async def _handle_workspace_join(sid: str, data) -> None:
        if not isinstance(data, dict):
            return
        workspace_id = str(data.get("workspace_id") or "").strip()
        if not workspace_id:
            return

        session = await sio.get_session(sid)
        user_id = session.get("user_id") if session else None
        user_name = session.get("user_name") if session else "User"
        if not user_id:
            return

        allowed = await asyncio.to_thread(_is_workspace_member, workspace_id, user_id)
        if not allowed:
            return

        await sio.enter_room(sid, workspace_room(workspace_id))
        await _register_sid_in_workspace(sio, sid, workspace_id, str(user_id), str(user_name))

    @sio.event
    async def join_workspace(sid, data):
        await _handle_workspace_join(sid, data)

    @sio.on("presence:join")
    async def presence_join(sid, data):
        await _handle_workspace_join(sid, data)

    @sio.on("presence:get")
    async def presence_get(sid, data):
        if not isinstance(data, dict):
            return
        workspace_id = str(data.get("workspace_id") or "").strip()
        if not workspace_id:
            return

        session = await sio.get_session(sid)
        user_id = session.get("user_id") if session else None
        if not user_id:
            return

        allowed = await asyncio.to_thread(_is_workspace_member, workspace_id, user_id)
        if not allowed:
            return

        await _emit_presence_update(sio, workspace_id, to=sid)

    @sio.event
    async def leave_workspace(sid, data):
        if not isinstance(data, dict):
            return
        workspace_id = str(data.get("workspace_id") or "").strip()
        if not workspace_id:
            return
        await sio.leave_room(sid, workspace_room(workspace_id))
        await _unregister_sid_from_workspace(sio, sid, workspace_id)

    @sio.event
    async def disconnect(sid):
        """Remove disconnected socket from all tracked workspace presence sets."""
        entry = sid_presence.pop(sid, None)
        if entry:
            for workspace_id in list(entry.get("workspace_ids", ())):
                ws_users = workspace_presence.get(workspace_id)
                user_id = entry.get("user_id")
                if not ws_users or not user_id:
                    continue
                user_sids = ws_users.get(user_id)
                if not user_sids or sid not in user_sids:
                    continue
                user_sids.discard(sid)
                became_offline = False
                if not user_sids:
                    ws_users.pop(user_id, None)
                    became_offline = True
                if not ws_users:
                    workspace_presence.pop(workspace_id, None)
                if became_offline:
                    await _emit_presence_update(sio, workspace_id)

        if existing_disconnect:
            await existing_disconnect(sid)
