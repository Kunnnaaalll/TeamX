from datetime import datetime, timedelta, timezone
import secrets
from typing import Literal

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from pymongo import ReturnDocument
from pymongo.errors import PyMongoError

from app.db import get_database
from app.routes.auth import get_current_user
from app.routes.workspaces import (
    _get_workspace_for_member,
    is_channel_visible_to_user,
    resolve_member_role,
)
from app.sockets.workspace import workspace_room
from app.services.notifications import (
    create_notifications,
    dispatch_notification_payloads,
)
from app.services.profile import extract_user_profile_metadata

InviteRole = Literal["member", "admin"]
ManageableRole = Literal["admin", "member"]

ROLE_SORT_ORDER = {"owner": 0, "admin": 1, "member": 2}

router = APIRouter(prefix="/api", tags=["collaboration"])


class CreateInviteRequest(BaseModel):
    role: InviteRole = "member"
    expires_in_hours: int | None = Field(default=168, ge=1)
    max_uses: int | None = Field(default=None, ge=1)


class UpdateMemberRoleRequest(BaseModel):
    role: ManageableRole


class AddChannelMemberRequest(BaseModel):
    user_id: str = Field(..., min_length=1)


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime) and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def _iso_utc(value: datetime | str | None) -> str | None:
    if isinstance(value, datetime):
        return _as_utc(value).isoformat()
    return value


def _compute_invite_flags(doc: dict, now: datetime | None = None) -> tuple[bool, bool, bool]:
    now = now or datetime.now(timezone.utc)
    revoked = bool(doc.get("revoked", False))
    expires_at = _as_utc(doc.get("expires_at"))
    is_expired = bool(expires_at is not None and expires_at <= now)
    max_uses = doc.get("max_uses")
    uses_count = int(doc.get("uses_count", 0))
    is_full = bool(max_uses is not None and uses_count >= max_uses)
    is_active = not revoked and not is_expired and not is_full
    return is_expired, is_full, is_active


def _serialize_invite(doc: dict, now: datetime | None = None) -> dict:
    is_expired, _, is_active = _compute_invite_flags(doc, now=now)
    return {
        "id": str(doc["_id"]),
        "workspace_id": doc["workspace_id"],
        "token": doc["token"],
        "role": doc.get("role", "member"),
        "created_by": doc.get("created_by"),
        "expires_at": _iso_utc(doc.get("expires_at")),
        "max_uses": doc.get("max_uses"),
        "uses_count": int(doc.get("uses_count", 0)),
        "revoked": bool(doc.get("revoked", False)),
        "created_at": _iso_utc(doc.get("created_at")),
        "is_expired": is_expired,
        "is_active": is_active,
    }


def _extract_channel_member_ids(channel: dict) -> list[str]:
    raw_members = channel.get("members")
    if isinstance(raw_members, list):
        seen: set[str] = set()
        result: list[str] = []
        for item in raw_members:
            uid = item.get("user_id") if isinstance(item, dict) else item
            if isinstance(uid, str) and uid and uid not in seen:
                seen.add(uid)
                result.append(uid)
        return result
    created_by = channel.get("created_by")
    return [created_by] if isinstance(created_by, str) and created_by else []


def _require_workspace_admin_or_owner(db, workspace_id: str, user_id: str) -> tuple[dict, str]:
    workspace = _get_workspace_for_member(db, workspace_id, user_id)
    role = resolve_member_role(workspace, user_id)
    if role not in ("owner", "admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only workspace owners or admins can perform this action",
        )
    return workspace, role


def _build_member_record(db, workspace: dict, user_id: str) -> dict | None:
    member_entry = next(
        (m for m in workspace.get("members", []) if m.get("user_id") == user_id),
        None,
    )
    if member_entry is None:
        return None

    user_doc = None
    if ObjectId.is_valid(user_id):
        user_doc = db["users"].find_one({"_id": ObjectId(user_id)}, {"password_hash": 0})

    joined_at = (
        member_entry.get("joined_at")
        or (user_doc or {}).get("created_at")
        or workspace.get("created_at")
    )
    meta = extract_user_profile_metadata(user_doc, user_id)
    return {
        "user_id": user_id,
        "name": (user_doc or {}).get("name") or "Unknown User",
        "email": (user_doc or {}).get("email") or "",
        "role": resolve_member_role(workspace, user_id) or "member",
        "joined_at": _iso_utc(joined_at),
        **meta,
    }


async def _emit_workspace_event(request: Request | None, event: str, workspace_id: str, payload: dict) -> None:
    sio = getattr(getattr(request, "app", None), "state", None)
    sio_server = getattr(sio, "sio", None) if sio is not None else None
    if sio_server is not None:
        await sio_server.emit(event, payload, room=workspace_room(workspace_id))


# ---------------------------------------------------------------------------
# 1. Workspace Invite Links
# ---------------------------------------------------------------------------


@router.post("/workspaces/{workspace_id}/invites", status_code=status.HTTP_201_CREATED)
def create_invite(
    workspace_id: str,
    payload: CreateInviteRequest | None = None,
    current_user: dict = Depends(get_current_user),
):
    """Create a workspace invite link (owner or admin only; only owner can create admin invites)."""
    body = payload or CreateInviteRequest()

    try:
        db = get_database()
        _, actor_role = _require_workspace_admin_or_owner(db, workspace_id, current_user["id"])

        if body.role == "admin" and actor_role != "owner":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only the workspace owner can create admin invite links",
            )

        now = datetime.now(timezone.utc)
        expires_at = (
            now + timedelta(hours=body.expires_in_hours)
            if body.expires_in_hours is not None
            else None
        )
        invite_doc = {
            "workspace_id": workspace_id,
            "token": secrets.token_urlsafe(24),
            "role": body.role,
            "created_by": current_user["id"],
            "expires_at": expires_at,
            "max_uses": body.max_uses,
            "uses_count": 0,
            "revoked": False,
            "created_at": now,
        }
        result = db["workspace_invites"].insert_one(invite_doc)
        invite_doc["_id"] = result.inserted_id
        return _serialize_invite(invite_doc, now=now)
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.get("/workspaces/{workspace_id}/invites")
def list_invites(
    workspace_id: str,
    current_user: dict = Depends(get_current_user),
):
    """List workspace invite links sorted newest first (owner or admin only)."""
    try:
        db = get_database()
        _require_workspace_admin_or_owner(db, workspace_id, current_user["id"])
        now = datetime.now(timezone.utc)
        cursor = db["workspace_invites"].find({"workspace_id": workspace_id}).sort("created_at", -1)
        return [_serialize_invite(doc, now=now) for doc in cursor]
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.delete("/workspaces/{workspace_id}/invites/{invite_id}")
def revoke_invite(
    workspace_id: str,
    invite_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Revoke a workspace invite link (owner or admin only)."""
    try:
        invite_oid = ObjectId(invite_id)
    except InvalidId:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Invite not found",
        )

    try:
        db = get_database()
        _require_workspace_admin_or_owner(db, workspace_id, current_user["id"])
        updated = db["workspace_invites"].find_one_and_update(
            {"_id": invite_oid, "workspace_id": workspace_id},
            {"$set": {"revoked": True}},
            return_document=ReturnDocument.AFTER,
        )
        if not updated:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Invite not found",
            )
        return {"revoked": True, "id": invite_id}
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.get("/invites/{token}")
def preview_invite(token: str):
    """Return safe public metadata for an invite token without requiring authentication."""
    try:
        db = get_database()
        invite = db["workspace_invites"].find_one({"token": token})
        if not invite:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Invite link not found",
            )

        ws_id = invite["workspace_id"]
        workspace = (
            db["workspaces"].find_one({"_id": ObjectId(ws_id)}, {"name": 1})
            if ObjectId.is_valid(ws_id)
            else None
        )
        if not workspace:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Workspace not found",
            )

        inviter_id = invite.get("created_by") or ""
        inviter = (
            db["users"].find_one({"_id": ObjectId(inviter_id)}, {"name": 1})
            if ObjectId.is_valid(inviter_id)
            else None
        )

        revoked = bool(invite.get("revoked", False))
        is_expired, is_full, is_valid = _compute_invite_flags(invite)

        return {
            "workspace_id": ws_id,
            "workspace_name": workspace.get("name", "TeamX Workspace"),
            "role": invite.get("role", "member"),
            "inviter_name": (inviter or {}).get("name") or "A teammate",
            "revoked": revoked,
            "is_expired": is_expired,
            "is_full": is_full,
            "is_valid": is_valid,
        }
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.post("/invites/{token}/accept")
async def accept_invite(
    token: str,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Accept an invite token and add the authenticated user to the workspace."""
    try:
        db = get_database()
        invite = db["workspace_invites"].find_one({"token": token})
        if not invite:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Invite link not found",
            )

        ws_id = invite["workspace_id"]
        if not ObjectId.is_valid(ws_id):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Workspace not found",
            )
        ws_oid = ObjectId(ws_id)
        workspace = db["workspaces"].find_one({"_id": ws_oid})
        if not workspace:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Workspace not found",
            )

        existing_role = resolve_member_role(workspace, current_user["id"])
        if existing_role is not None:
            return {
                "workspace_id": ws_id,
                "workspace_name": workspace["name"],
                "role": existing_role,
                "already_member": True,
            }

        now = datetime.now(timezone.utc)
        is_expired, is_full, _ = _compute_invite_flags(invite, now=now)
        if invite.get("revoked"):
            raise HTTPException(
                status_code=status.HTTP_410_GONE,
                detail="This invite link has been revoked.",
            )
        if is_expired:
            raise HTTPException(
                status_code=status.HTTP_410_GONE,
                detail="This invite link has expired.",
            )
        if is_full:
            raise HTTPException(
                status_code=status.HTTP_410_GONE,
                detail="This invite link has reached its maximum number of uses.",
            )

        atomic_filter: dict = {
            "_id": invite["_id"],
            "revoked": {"$ne": True},
            "$or": [{"expires_at": None}, {"expires_at": {"$gt": now}}],
        }
        if invite.get("max_uses") is not None:
            atomic_filter["uses_count"] = {"$lt": invite["max_uses"]}

        claimed = db["workspace_invites"].find_one_and_update(
            atomic_filter,
            {"$inc": {"uses_count": 1}},
            return_document=ReturnDocument.AFTER,
        )
        if not claimed:
            raise HTTPException(
                status_code=status.HTTP_410_GONE,
                detail="This invite link is no longer valid.",
            )

        invite_role = invite.get("role", "member")
        db["workspaces"].update_one(
            {"_id": ws_oid, "members.user_id": {"$ne": current_user["id"]}},
            {
                "$push": {
                    "members": {
                        "user_id": current_user["id"],
                        "role": invite_role,
                        "joined_at": now,
                    }
                }
            },
        )

        notify_items = []
        seen_admins: set[str] = set()
        for member in workspace.get("members", []):
            uid = str(member.get("user_id") or "").strip()
            if not uid or uid in seen_admins or uid == str(current_user["id"]):
                continue
            if resolve_member_role(workspace, uid) in ("owner", "admin"):
                seen_admins.add(uid)
                notify_items.append(
                    {
                        "recipient_id": uid,
                        "workspace_id": ws_id,
                        "actor_id": str(current_user["id"]),
                        "actor_name": current_user["name"],
                        "type": "member_joined",
                        "title": f"{current_user['name']} joined {workspace['name']}",
                        "body": f"Joined as {invite_role}",
                        "link_target": {"view": "members"},
                    }
                )
        emit_payloads = create_notifications(notify_items, db=db)
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    await _emit_workspace_event(
        request,
        "workspace:member_updated",
        ws_id,
        {"workspace_id": ws_id, "user_id": current_user["id"], "action": "joined"},
    )
    sio_state = getattr(getattr(request, "app", None), "state", None)
    sio_server = getattr(sio_state, "sio", None) if sio_state is not None else None
    await dispatch_notification_payloads(sio_server, emit_payloads)

    return {
        "workspace_id": ws_id,
        "workspace_name": workspace["name"],
        "role": invite_role,
        "already_member": False,
    }


# ---------------------------------------------------------------------------
# 2. Workspace Members & Role Management
# ---------------------------------------------------------------------------


@router.get("/workspaces/{workspace_id}/members")
def list_workspace_members(
    workspace_id: str,
    current_user: dict = Depends(get_current_user),
):
    """List all members of a workspace sorted by role (owner, admin, member)."""
    try:
        db = get_database()
        workspace = _get_workspace_for_member(db, workspace_id, current_user["id"])

        member_ids = [
            m.get("user_id")
            for m in workspace.get("members", [])
            if isinstance(m, dict) and m.get("user_id")
        ]
        user_oids = [ObjectId(uid) for uid in member_ids if ObjectId.is_valid(uid)]
        users_by_id: dict[str, dict] = {}
        if user_oids:
            for user_doc in db["users"].find({"_id": {"$in": user_oids}}, {"password_hash": 0}):
                users_by_id[str(user_doc["_id"])] = user_doc

        members_out: list[dict] = []
        for entry in workspace.get("members", []):
            uid = entry.get("user_id") if isinstance(entry, dict) else None
            if not uid:
                continue
            user_doc = users_by_id.get(uid, {})
            role = resolve_member_role(workspace, uid) or "member"
            joined_at = (
                entry.get("joined_at")
                or user_doc.get("created_at")
                or workspace.get("created_at")
            )
            meta = extract_user_profile_metadata(user_doc, uid)
            members_out.append(
                {
                    "user_id": uid,
                    "name": user_doc.get("name") or "Unknown User",
                    "email": user_doc.get("email") or "",
                    "role": role,
                    "joined_at": _iso_utc(joined_at),
                    **meta,
                }
            )

        members_out.sort(
            key=lambda item: (ROLE_SORT_ORDER.get(item["role"], 99), item["name"].lower())
        )
        return members_out
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.patch("/workspaces/{workspace_id}/members/{member_id}/role")
async def update_member_role(
    workspace_id: str,
    member_id: str,
    payload: UpdateMemberRoleRequest,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Update a workspace member's role (owner or admin only, enforcing role hierarchy)."""
    try:
        db = get_database()
        workspace, actor_role = _require_workspace_admin_or_owner(
            db, workspace_id, current_user["id"]
        )

        target_role = resolve_member_role(workspace, member_id)
        if target_role is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Member not found in this workspace",
            )

        if target_role == "owner":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cannot change the workspace owner's role.",
            )

        if actor_role == "admin" and target_role == "admin":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Admins cannot modify another admin's role.",
            )

        updated_ws = db["workspaces"].find_one_and_update(
            {"_id": workspace["_id"], "members.user_id": member_id},
            {"$set": {"members.$.role": payload.role}},
            return_document=ReturnDocument.AFTER,
        )
        if not updated_ws:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Member not found in this workspace",
            )
        record = _build_member_record(db, updated_ws, member_id)
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    await _emit_workspace_event(
        request,
        "workspace:member_updated",
        workspace_id,
        {"workspace_id": workspace_id, "user_id": member_id, "role": payload.role, "action": "role_changed"},
    )
    return record


@router.delete("/workspaces/{workspace_id}/members/{member_id}")
async def remove_workspace_member(
    workspace_id: str,
    member_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Remove a member from a workspace (or leave workspace) and revoke private channel access."""
    try:
        db = get_database()
        workspace = _get_workspace_for_member(db, workspace_id, current_user["id"])
        actor_role = resolve_member_role(workspace, current_user["id"])
        target_role = resolve_member_role(workspace, member_id)

        if target_role is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Member not found in this workspace",
            )

        if target_role == "owner":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Transfer or delete the workspace before leaving as owner.",
            )

        is_self = member_id == current_user["id"]
        if not is_self:
            if actor_role == "member":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Only workspace owners or admins can remove members.",
                )
            if actor_role == "admin" and target_role != "member":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Admins can only remove regular members.",
                )

        db["workspaces"].update_one(
            {"_id": workspace["_id"]},
            {"$pull": {"members": {"user_id": member_id}}},
        )

        # Immediately revoke access to all private channels in this workspace
        db["channels"].update_many(
            {"workspace_id": workspace_id, "type": "private", "members": {"$exists": True}},
            {"$pull": {"members": member_id}},
        )
        db["channels"].update_many(
            {
                "workspace_id": workspace_id,
                "type": "private",
                "members": {"$exists": False},
                "created_by": member_id,
            },
            {"$set": {"members": []}},
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    await _emit_workspace_event(
        request,
        "workspace:member_updated",
        workspace_id,
        {"workspace_id": workspace_id, "user_id": member_id, "action": "removed"},
    )
    return {"removed": True, "member_id": member_id}


# ---------------------------------------------------------------------------
# 3. Private Channel Member Management
# ---------------------------------------------------------------------------


@router.post("/workspaces/{workspace_id}/channels/{channel_id}/members")
async def add_private_channel_member(
    workspace_id: str,
    channel_id: str,
    payload: AddChannelMemberRequest,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Idempotently add a workspace member to a private channel."""
    target_user_id = payload.user_id.strip()
    if not target_user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="user_id cannot be empty",
        )

    try:
        channel_oid = ObjectId(channel_id)
    except InvalidId:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Channel not found",
        )

    try:
        db = get_database()
        workspace = _get_workspace_for_member(db, workspace_id, current_user["id"])
        actor_role = resolve_member_role(workspace, current_user["id"])

        channel = db["channels"].find_one({"_id": channel_oid, "workspace_id": workspace_id})
        if not channel:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Channel not found",
            )

        if channel.get("type", "public") != "private":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Member management is only supported for private channels.",
            )

        has_channel_access = is_channel_visible_to_user(channel, current_user["id"])
        is_creator = channel.get("created_by") == current_user["id"]
        if not has_channel_access or (actor_role not in ("owner", "admin") and not is_creator):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to manage members of this private channel.",
            )

        if resolve_member_role(workspace, target_user_id) is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Target user is not a member of this workspace.",
            )

        member_ids = _extract_channel_member_ids(channel)
        if target_user_id not in member_ids:
            member_ids.append(target_user_id)

        db["channels"].update_one(
            {"_id": channel_oid},
            {"$set": {"members": member_ids}},
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    await _emit_workspace_event(
        request,
        "workspace:channel_updated",
        workspace_id,
        {"workspace_id": workspace_id, "channel_id": channel_id, "members": member_ids},
    )
    return {"channel_id": channel_id, "members": member_ids}


@router.delete("/workspaces/{workspace_id}/channels/{channel_id}/members/{member_id}")
async def remove_private_channel_member(
    workspace_id: str,
    channel_id: str,
    member_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Remove a member (or self) from a private channel."""
    try:
        channel_oid = ObjectId(channel_id)
    except InvalidId:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Channel not found",
        )

    try:
        db = get_database()
        workspace = _get_workspace_for_member(db, workspace_id, current_user["id"])
        actor_role = resolve_member_role(workspace, current_user["id"])

        channel = db["channels"].find_one({"_id": channel_oid, "workspace_id": workspace_id})
        if not channel:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Channel not found",
            )

        if channel.get("type", "public") != "private":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Member management is only supported for private channels.",
            )

        is_self = member_id == current_user["id"]
        is_creator = channel.get("created_by") == current_user["id"]
        has_channel_access = is_channel_visible_to_user(channel, current_user["id"])

        if is_self:
            if not has_channel_access:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="You are not a member of this private channel.",
                )
        elif actor_role not in ("owner", "admin") and not is_creator:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to remove members from this private channel.",
            )

        member_ids = _extract_channel_member_ids(channel)
        if member_id not in member_ids:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="User is not a member of this private channel.",
            )

        updated_members = [uid for uid in member_ids if uid != member_id]
        db["channels"].update_one(
            {"_id": channel_oid},
            {"$set": {"members": updated_members}},
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    await _emit_workspace_event(
        request,
        "workspace:channel_updated",
        workspace_id,
        {"workspace_id": workspace_id, "channel_id": channel_id, "members": updated_members},
    )
    return {"channel_id": channel_id, "members": updated_members}
