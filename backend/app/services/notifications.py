from datetime import datetime, timezone
import logging
import re
from typing import Any

from bson import ObjectId
from pymongo.errors import PyMongoError

from app.db import get_database
from app.routes.workspaces import resolve_member_role

logger = logging.getLogger(__name__)


def user_room(user_id: str) -> str:
    """Return the personal Socket.IO room name for a user."""
    return f"user:{user_id}"


def _format_iso(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.isoformat()
    return str(value)


def truncate_snippet(text: str | None, max_len: int = 140) -> str:
    """Normalize whitespace and truncate text cleanly for notification snippets."""
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if len(cleaned) <= max_len:
        return cleaned
    return f"{cleaned[: max_len - 3].rstrip()}..."


def ensure_notification_indexes() -> None:
    """Create compound index for workspace notification feeds without crashing startup."""
    try:
        db = get_database()
        db["notifications"].create_index(
            [("recipient_id", 1), ("workspace_id", 1), ("read", 1), ("created_at", -1)],
            background=True,
        )
    except PyMongoError as exc:
        logger.warning("Failed to create notifications index: %s", exc)


def serialize_notification(doc: dict) -> dict:
    """Convert a MongoDB notification document into a JSON-serializable dict."""
    raw_actor = doc.get("actor_id")
    return {
        "id": str(doc["_id"]),
        "recipient_id": str(doc["recipient_id"]),
        "workspace_id": str(doc["workspace_id"]),
        "actor_id": str(raw_actor) if raw_actor else None,
        "actor_name": doc.get("actor_name") or "Someone",
        "type": doc["type"],
        "title": doc.get("title") or "",
        "body": doc.get("body") or "",
        "link_target": doc.get("link_target") if isinstance(doc.get("link_target"), dict) else {},
        "read": bool(doc.get("read", False)),
        "created_at": _format_iso(doc.get("created_at")),
    }


def get_unread_count(db, recipient_id: str, workspace_id: str) -> int:
    """Count unread notifications for a user inside a workspace."""
    return int(
        db["notifications"].count_documents(
            {
                "recipient_id": str(recipient_id),
                "workspace_id": str(workspace_id),
                "read": False,
            }
        )
    )


def get_workspace_member_profiles(db, workspace: dict) -> list[dict]:
    """Return workspace members enriched with user name, email, and resolved role."""
    member_entries = workspace.get("members") or []
    member_oids: list[ObjectId] = []
    member_ids: list[str] = []
    seen: set[str] = set()

    for entry in member_entries:
        uid = str(entry.get("user_id") or "").strip()
        if not uid or uid in seen:
            continue
        seen.add(uid)
        member_ids.append(uid)
        if ObjectId.is_valid(uid):
            member_oids.append(ObjectId(uid))

    users_by_id: dict[str, dict] = {}
    if member_oids:
        for user_doc in db["users"].find(
            {"_id": {"$in": member_oids}},
            {"name": 1, "email": 1},
        ):
            users_by_id[str(user_doc["_id"])] = user_doc

    profiles: list[dict] = []
    for uid in member_ids:
        user_doc = users_by_id.get(uid) or {}
        profiles.append(
            {
                "user_id": uid,
                "name": (user_doc.get("name") or "").strip(),
                "email": (user_doc.get("email") or "").strip(),
                "role": resolve_member_role(workspace, uid) or "member",
            }
        )
    return profiles


def extract_mentioned_user_ids(
    text: str,
    workspace_members: list[dict],
    allowed_user_ids: set[str] | list[str] | None = None,
) -> list[str]:
    """Parse @FullName, @first_name, and @email_prefix mentions deterministically."""
    if not text or not workspace_members:
        return []

    allowed_set = (
        {str(uid) for uid in allowed_user_ids if uid}
        if allowed_user_ids is not None
        else None
    )

    # Build (alias_lower, user_id) sorted longest-first for deterministic matching
    candidates: list[tuple[str, str]] = []
    seen_pairs: set[tuple[str, str]] = set()

    for member in workspace_members:
        uid = str(member.get("user_id") or member.get("id") or "").strip()
        if not uid:
            continue
        if allowed_set is not None and uid not in allowed_set:
            continue

        raw_name = (member.get("name") or "").strip()
        raw_email = (member.get("email") or "").strip()

        aliases: list[str] = []
        if raw_name:
            aliases.append(raw_name)
            first_token = raw_name.split()[0]
            if first_token:
                aliases.append(first_token)
        if raw_email and "@" in raw_email:
            email_prefix = raw_email.split("@", 1)[0].strip()
            if email_prefix:
                aliases.append(email_prefix)

        for alias in aliases:
            alias_lower = alias.lower()
            if not alias_lower or alias_lower == "teamx":
                continue
            pair = (alias_lower, uid)
            if pair not in seen_pairs:
                seen_pairs.add(pair)
                candidates.append(pair)

    if not candidates:
        return []

    candidates.sort(key=lambda item: len(item[0]), reverse=True)

    mentioned_ids: list[str] = []
    seen_users: set[str] = set()
    lower_text = text.lower()
    idx = 0
    text_len = len(text)

    while idx < text_len:
        at_pos = text.find("@", idx)
        if at_pos == -1:
            break

        if at_pos > 0:
            prev_ch = text[at_pos - 1]
            if prev_ch.isalnum() or prev_ch in ("_", "@"):
                idx = at_pos + 1
                continue

        remainder_lower = lower_text[at_pos + 1 :]
        if remainder_lower.startswith("teamx") and (
            len(remainder_lower) == 5
            or not (remainder_lower[5].isalnum() or remainder_lower[5] in ("_", "-"))
        ):
            idx = at_pos + 6
            continue

        matched_alias_len = 0
        matched_uid = None
        for alias_lower, uid in candidates:
            if remainder_lower.startswith(alias_lower):
                end_idx = len(alias_lower)
                if end_idx == len(remainder_lower) or not (
                    remainder_lower[end_idx].isalnum() or remainder_lower[end_idx] in ("_", "-")
                ):
                    matched_alias_len = end_idx
                    matched_uid = uid
                    break

        if matched_uid:
            if matched_uid not in seen_users:
                seen_users.add(matched_uid)
                mentioned_ids.append(matched_uid)
            idx = at_pos + 1 + matched_alias_len
        else:
            idx = at_pos + 1

    return mentioned_ids


def create_notifications(items: list[dict], db=None) -> list[dict]:
    """Insert multiple notifications safely and return emit-ready payloads."""
    if not items:
        return []

    try:
        database = db if db is not None else get_database()
        now = datetime.now(timezone.utc)
        docs_to_insert: list[dict] = []

        for item in items:
            recipient_id = str(item.get("recipient_id") or "").strip()
            workspace_id = str(item.get("workspace_id") or "").strip()
            actor_id_raw = item.get("actor_id")
            actor_id = str(actor_id_raw).strip() if actor_id_raw else None

            if not recipient_id or not workspace_id:
                continue
            if actor_id and recipient_id == actor_id:
                continue

            docs_to_insert.append(
                {
                    "recipient_id": recipient_id,
                    "workspace_id": workspace_id,
                    "actor_id": actor_id,
                    "actor_name": (item.get("actor_name") or "Someone").strip() or "Someone",
                    "type": item["type"],
                    "title": (item.get("title") or "").strip(),
                    "body": truncate_snippet(item.get("body") or ""),
                    "link_target": (
                        item.get("link_target")
                        if isinstance(item.get("link_target"), dict)
                        else {}
                    ),
                    "read": False,
                    "created_at": now,
                }
            )

        if not docs_to_insert:
            return []

        result = database["notifications"].insert_many(docs_to_insert)
        emit_payloads: list[dict] = []
        unread_cache: dict[tuple[str, str], int] = {}

        for doc, inserted_id in zip(docs_to_insert, result.inserted_ids):
            doc["_id"] = inserted_id
            serialized = serialize_notification(doc)
            cache_key = (serialized["recipient_id"], serialized["workspace_id"])
            if cache_key not in unread_cache:
                unread_cache[cache_key] = get_unread_count(
                    database,
                    serialized["recipient_id"],
                    serialized["workspace_id"],
                )

            emit_payloads.append(
                {
                    "recipient_id": serialized["recipient_id"],
                    "payload": {
                        "workspace_id": serialized["workspace_id"],
                        "notification": serialized,
                        "unread_count": unread_cache[cache_key],
                    },
                }
            )

        return emit_payloads
    except Exception as exc:
        logger.warning("Failed to create notifications: %s", exc)
        return []


def create_notification(
    *,
    recipient_id: str,
    workspace_id: str,
    actor_id: str | None,
    actor_name: str,
    type: str,
    title: str,
    body: str,
    link_target: dict,
    db=None,
) -> dict | None:
    """Insert a single notification safely and return its emit-ready payload."""
    results = create_notifications(
        [
            {
                "recipient_id": recipient_id,
                "workspace_id": workspace_id,
                "actor_id": actor_id,
                "actor_name": actor_name,
                "type": type,
                "title": title,
                "body": body,
                "link_target": link_target,
            }
        ],
        db=db,
    )
    return results[0] if results else None


async def emit_to_user(sio, user_id: str, event: str, payload: dict) -> None:
    """Safely emit a Socket.IO event to a user's personal room across all tabs."""
    if sio is None or not user_id:
        return
    try:
        await sio.emit(event, payload, room=user_room(str(user_id)))
    except Exception as exc:
        logger.warning("Failed to emit %s to user %s: %s", event, user_id, exc)


async def dispatch_notification_payloads(sio, emit_payloads: list[dict]) -> None:
    """Emit notification:new events to each recipient's personal room."""
    if sio is None or not emit_payloads:
        return
    for entry in emit_payloads:
        await emit_to_user(
            sio,
            entry["recipient_id"],
            "notification:new",
            entry["payload"],
        )
