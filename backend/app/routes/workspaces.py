from datetime import datetime, timezone
import re
from typing import Literal

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from pymongo.errors import PyMongoError

from app.db import get_database
from app.routes.auth import get_current_user

router = APIRouter(prefix="/api/workspaces", tags=["workspaces"])


class CreateWorkspaceRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)


class CreateChannelRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    type: Literal["public", "private"] = "public"


def resolve_member_role(workspace: dict, user_id: str) -> str | None:
    """Return 'owner', 'admin', or 'member' for user_id in workspace, or None if not a member."""
    for m in workspace.get("members", []):
        if m.get("user_id") != user_id:
            continue
        raw_role = m.get("role")
        if raw_role == "owner" or user_id == workspace.get("created_by"):
            return "owner"
        if raw_role in ("admin", "member"):
            return raw_role
        return "member"
    return None


def is_channel_visible_to_user(channel: dict, user_id: str) -> bool:
    """Return True if user_id can view/access the given channel."""
    if channel.get("type", "public") != "private":
        return True
    members = channel.get("members")
    if isinstance(members, list):
        return any(
            (m.get("user_id") == user_id if isinstance(m, dict) else m == user_id)
            for m in members
        )
    return channel.get("created_by") == user_id


def serialize_workspace(doc: dict, user_id: str | None = None) -> dict:
    created_at = doc.get("created_at")
    created_by = doc.get("created_by")
    normalized_members = []
    for m in doc.get("members", []):
        uid = m.get("user_id")
        role = m.get("role")
        if role == "owner" or uid == created_by:
            effective_role = "owner"
        elif role in ("admin", "member"):
            effective_role = role
        else:
            effective_role = "member"
        joined_at = m.get("joined_at")
        normalized_members.append(
            {
                "user_id": uid,
                "role": effective_role,
                "joined_at": joined_at.isoformat() if isinstance(joined_at, datetime) else joined_at,
            }
        )

    payload = {
        "id": str(doc["_id"]),
        "name": doc["name"],
        "created_by": created_by,
        "members": normalized_members,
        "created_at": created_at.isoformat() if isinstance(created_at, datetime) else created_at,
    }
    if user_id:
        current_role = resolve_member_role(doc, user_id)
        payload["role"] = current_role
        payload["current_user_role"] = current_role
    return payload


def serialize_channel(doc: dict) -> dict:
    created_at = doc.get("created_at")
    payload = {
        "id": str(doc["_id"]),
        "workspace_id": doc["workspace_id"],
        "name": doc["name"],
        "type": doc.get("type", "public"),
        "created_by": doc.get("created_by"),
        "created_at": created_at.isoformat() if isinstance(created_at, datetime) else created_at,
    }
    if doc.get("type") == "private":
        raw_members = doc.get("members")
        if isinstance(raw_members, list):
            payload["members"] = [
                m.get("user_id") if isinstance(m, dict) else m for m in raw_members
            ]
        elif doc.get("created_by"):
            payload["members"] = [doc["created_by"]]
        else:
            payload["members"] = []
    return payload


def _normalize_channel_name(raw_name: str) -> str:
    cleaned = raw_name.strip().lstrip("#").strip().lower()
    cleaned = re.sub(r"\s+", "-", cleaned)
    return cleaned


def _get_workspace_for_member(db, workspace_id: str, user_id: str) -> dict:
    try:
        oid = ObjectId(workspace_id)
    except InvalidId:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found",
        )

    workspace = db["workspaces"].find_one({"_id": oid})
    if not workspace:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found",
        )

    is_member = any(m.get("user_id") == user_id for m in workspace.get("members", []))
    if not is_member:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not a member of this workspace",
        )
    return workspace


@router.post("", status_code=status.HTTP_201_CREATED)
def create_workspace(
    payload: CreateWorkspaceRequest,
    current_user: dict = Depends(get_current_user),
):
    """Create a workspace with the creator as admin and a default #general channel."""
    name = payload.name.strip()
    if not name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Workspace name cannot be empty",
        )

    now = datetime.now(timezone.utc)
    workspace_doc = {
        "name": name,
        "created_by": current_user["id"],
        "members": [{"user_id": current_user["id"], "role": "owner", "joined_at": now}],
        "created_at": now,
    }

    try:
        db = get_database()
        ws_result = db["workspaces"].insert_one(workspace_doc)
        workspace_doc["_id"] = ws_result.inserted_id

        default_channel = {
            "workspace_id": str(ws_result.inserted_id),
            "name": "general",
            "type": "public",
            "created_by": current_user["id"],
            "created_at": now,
        }
        db["channels"].insert_one(default_channel)
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    return serialize_workspace(workspace_doc, user_id=current_user["id"])


@router.get("")
def list_workspaces(current_user: dict = Depends(get_current_user)):
    """Return all workspaces where the current user is a member."""
    try:
        db = get_database()
        cursor = db["workspaces"].find({"members.user_id": current_user["id"]}).sort("created_at", 1)
        return [serialize_workspace(ws, user_id=current_user["id"]) for ws in cursor]
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.post("/{workspace_id}/channels", status_code=status.HTTP_201_CREATED)
def create_channel(
    workspace_id: str,
    payload: CreateChannelRequest,
    current_user: dict = Depends(get_current_user),
):
    """Create a public or private channel inside a workspace."""
    channel_name = _normalize_channel_name(payload.name)
    if not channel_name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Channel name cannot be empty",
        )

    try:
        db = get_database()
        _get_workspace_for_member(db, workspace_id, current_user["id"])

        existing = db["channels"].find_one({"workspace_id": workspace_id, "name": channel_name})
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Channel #{channel_name} already exists in this workspace",
            )

        channel_doc = {
            "workspace_id": workspace_id,
            "name": channel_name,
            "type": payload.type,
            "created_by": current_user["id"],
            "created_at": datetime.now(timezone.utc),
        }
        if payload.type == "private":
            channel_doc["members"] = [current_user["id"]]
        result = db["channels"].insert_one(channel_doc)
        channel_doc["_id"] = result.inserted_id
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    return serialize_channel(channel_doc)


@router.get("/{workspace_id}/channels")
def list_channels(
    workspace_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Return all channels for the specified workspace."""
    try:
        db = get_database()
        _get_workspace_for_member(db, workspace_id, current_user["id"])
        cursor = db["channels"].find({"workspace_id": workspace_id}).sort("created_at", 1)
        return [
            serialize_channel(ch)
            for ch in cursor
            if is_channel_visible_to_user(ch, current_user["id"])
        ]
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )
