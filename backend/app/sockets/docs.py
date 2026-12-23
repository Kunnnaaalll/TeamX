import socketio

doc_presence: dict[str, dict[str, dict]] = {}


def _doc_room(doc_id: str) -> str:
    return f"doc:{doc_id}"


def _unique_users_for_doc(doc_id: str) -> list[dict]:
    seen_user_ids: set[str] = set()
    users: list[dict] = []
    for entry in doc_presence.get(doc_id, {}).values():
        user_id = entry.get("user_id")
        if user_id and user_id not in seen_user_ids:
            seen_user_ids.add(user_id)
            users.append(
                {
                    "user_id": user_id,
                    "user_name": entry.get("user_name", "User"),
                }
            )
    return users


async def _broadcast_presence(sio: socketio.AsyncServer, doc_id: str) -> None:
    await sio.emit(
        "doc_presence_update",
        {
            "doc_id": doc_id,
            "users": _unique_users_for_doc(doc_id),
        },
        room=_doc_room(doc_id),
    )


async def _remove_sid_from_doc(sio: socketio.AsyncServer, doc_id: str, sid: str) -> None:
    room_map = doc_presence.get(doc_id)
    if not room_map or sid not in room_map:
        return
    room_map.pop(sid, None)
    if not room_map:
        doc_presence.pop(doc_id, None)
    await _broadcast_presence(sio, doc_id)


def register_doc_handlers(sio: socketio.AsyncServer) -> None:
    """Register Socket.IO event handlers for real-time collaborative docs."""
    existing_disconnect = sio.handlers.get("/", {}).get("disconnect")

    @sio.event
    async def join_doc(sid, data):
        """Join a document room, record active presence, and broadcast presence update."""
        if not isinstance(data, dict):
            return
        doc_id = str(data.get("doc_id") or "").strip()
        if not doc_id:
            return

        session = await sio.get_session(sid)
        user_id = session.get("user_id") if session else None
        user_name = session.get("user_name") if session else None
        if not user_id or not user_name:
            return

        await sio.enter_room(sid, _doc_room(doc_id))
        doc_presence.setdefault(doc_id, {})[sid] = {
            "user_id": user_id,
            "user_name": user_name,
        }
        await _broadcast_presence(sio, doc_id)

    @sio.event
    async def leave_doc(sid, data):
        """Leave a document room, remove presence, and broadcast presence update."""
        if not isinstance(data, dict):
            return
        doc_id = str(data.get("doc_id") or "").strip()
        if not doc_id:
            return

        await sio.leave_room(sid, _doc_room(doc_id))
        await _remove_sid_from_doc(sio, doc_id, sid)

    @sio.event
    async def disconnect(sid):
        """Remove disconnected client from any active document presence rooms."""
        for doc_id in list(doc_presence.keys()):
            if sid in doc_presence.get(doc_id, {}):
                await _remove_sid_from_doc(sio, doc_id, sid)
        if existing_disconnect:
            await existing_disconnect(sid)

    @sio.event
    async def doc_title_change(sid, data):
        """Broadcast live title changes to other viewers in the document room."""
        if not isinstance(data, dict):
            return
        doc_id = str(data.get("doc_id") or "").strip()
        title = data.get("title")
        if not doc_id or not isinstance(title, str):
            return

        await sio.emit(
            "doc_title_updated",
            {"doc_id": doc_id, "title": title},
            room=_doc_room(doc_id),
            skip_sid=sid,
        )

    @sio.event
    async def doc_blocks_change(sid, data):
        """Broadcast live block changes to other viewers in the document room."""
        if not isinstance(data, dict):
            return
        doc_id = str(data.get("doc_id") or "").strip()
        blocks = data.get("blocks")
        if not doc_id or not isinstance(blocks, list):
            return

        await sio.emit(
            "doc_blocks_updated",
            {"doc_id": doc_id, "blocks": blocks},
            room=_doc_room(doc_id),
            skip_sid=sid,
        )
