import asyncio
from datetime import datetime, timezone
import logging

from bson import ObjectId
from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status
from fastapi.responses import StreamingResponse
import gridfs
from pydantic import BaseModel, ConfigDict
from pymongo import ReturnDocument
from pymongo.errors import PyMongoError

from app.db import get_database
from app.routes.auth import get_current_user
from app.routes.memory import _get_allowed_channel_ids
from app.routes.workspaces import _get_workspace_for_member, resolve_member_role
from app.services.file_parser import delete_from_gridfs, get_from_gridfs, save_to_gridfs
from app.services.profile import (
    AVATAR_MAX_BYTES,
    BANNER_MAX_BYTES,
    BANNER_THEMES,
    DEFAULT_BANNER_THEME,
    build_profile_socket_payload,
    iso_utc,
    read_validated_image_upload,
    serialize_full_profile,
    validate_projects_input,
    validate_skills_input,
    validate_social_links_input,
)
from app.sockets.workspace import get_online_user_ids, workspace_room

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["profile"])

DONE_STATUSES = {"done", "completed"}


class UpdateProfileRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str | None = None
    headline: str | None = None
    bio: str | None = None
    location: str | None = None
    skills: list[str] | None = None
    status_text: str | None = None
    status_emoji: str | None = None
    social_links: dict | None = None
    projects: list[dict] | None = None
    banner_theme: str | None = None


def _clean_optional_bounded_str(value: str | None, field_label: str, max_len: int) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{field_label} must be a string.",
        )
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > max_len:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{field_label} must be {max_len} characters or fewer.",
        )
    return cleaned


def _get_user_workspace_ids(db, user_id: str) -> list[str]:
    cursor = db["workspaces"].find({"members.user_id": user_id}, {"_id": 1})
    return [str(ws["_id"]) for ws in cursor]


def _get_user_doc_by_id(db, user_id: str) -> dict:
    if not ObjectId.is_valid(user_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )
    doc = db["users"].find_one({"_id": ObjectId(user_id)}, {"password_hash": 0})
    if not doc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )
    return doc


async def _emit_profile_updated(
    request: Request | None,
    workspace_ids: list[str],
    socket_payload: dict,
) -> None:
    sio_state = getattr(getattr(request, "app", None), "state", None)
    sio_server = getattr(sio_state, "sio", None) if sio_state is not None else None
    if sio_server is None or not workspace_ids:
        return

    for ws_id in workspace_ids:
        try:
            await sio_server.emit("user:profile_updated", socket_payload, room=workspace_room(ws_id))
        except Exception as exc:
            logger.warning("Failed to broadcast user:profile_updated to workspace %s: %s", ws_id, exc)


def _get_my_profile_sync(user_id: str) -> dict:
    db = get_database()
    user_doc = _get_user_doc_by_id(db, user_id)
    workspaces_count = int(db["workspaces"].count_documents({"members.user_id": user_id}))
    return serialize_full_profile(user_doc, workspaces_count=workspaces_count)


def _update_my_profile_sync(user_id: str, payload: UpdateProfileRequest) -> tuple[dict, dict, list[str]]:
    db = get_database()
    if not ObjectId.is_valid(user_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    user_oid = ObjectId(user_id)

    fields_set = payload.model_fields_set
    updates: dict = {}

    if "name" in fields_set:
        if payload.name is None or not isinstance(payload.name, str):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Name cannot be empty.",
            )
        cleaned_name = payload.name.strip()
        if not cleaned_name:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Name cannot be empty.",
            )
        if len(cleaned_name) > 100:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Name must be 100 characters or fewer.",
            )
        updates["name"] = cleaned_name

    if "headline" in fields_set:
        updates["headline"] = _clean_optional_bounded_str(payload.headline, "Headline", 100)

    if "bio" in fields_set:
        updates["bio"] = _clean_optional_bounded_str(payload.bio, "Bio", 600)

    if "location" in fields_set:
        updates["location"] = _clean_optional_bounded_str(payload.location, "Location", 80)

    if "status_text" in fields_set:
        updates["status_text"] = _clean_optional_bounded_str(payload.status_text, "Status text", 80)

    if "status_emoji" in fields_set:
        updates["status_emoji"] = _clean_optional_bounded_str(payload.status_emoji, "Status emoji", 8)

    if "skills" in fields_set:
        updates["skills"] = validate_skills_input(payload.skills)

    if "social_links" in fields_set:
        updates["social_links"] = validate_social_links_input(payload.social_links)

    if "projects" in fields_set:
        updates["projects"] = validate_projects_input(payload.projects)

    if "banner_theme" in fields_set:
        if payload.banner_theme is None or payload.banner_theme == "":
            updates["banner_theme"] = DEFAULT_BANNER_THEME
        elif payload.banner_theme not in BANNER_THEMES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid banner_theme selection.",
            )
        else:
            updates["banner_theme"] = payload.banner_theme

    if updates:
        updated_doc = db["users"].find_one_and_update(
            {"_id": user_oid},
            {"$set": updates},
            projection={"password_hash": 0},
            return_document=ReturnDocument.AFTER,
        )
        if not updated_doc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    else:
        updated_doc = _get_user_doc_by_id(db, user_id)

    workspace_ids = _get_user_workspace_ids(db, user_id)
    profile = serialize_full_profile(updated_doc, workspaces_count=len(workspace_ids))
    socket_payload = build_profile_socket_payload(updated_doc)
    return profile, socket_payload, workspace_ids


def _replace_profile_image_sync(
    user_id: str,
    *,
    kind: str,
    data: bytes,
    filename: str,
    content_type: str,
) -> tuple[dict, dict, list[str]]:
    db = get_database()
    if not ObjectId.is_valid(user_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    user_oid = ObjectId(user_id)

    id_field = "avatar_gridfs_id" if kind == "avatar" else "banner_gridfs_id"
    ts_field = "avatar_updated_at" if kind == "avatar" else "banner_updated_at"

    new_gridfs_id = save_to_gridfs(db, data, filename, content_type)
    now = datetime.now(timezone.utc)

    try:
        previous_doc = db["users"].find_one_and_update(
            {"_id": user_oid},
            {"$set": {id_field: new_gridfs_id, ts_field: now}},
            projection={id_field: 1},
            return_document=ReturnDocument.BEFORE,
        )
    except Exception:
        delete_from_gridfs(db, new_gridfs_id)
        raise

    if not previous_doc:
        delete_from_gridfs(db, new_gridfs_id)
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    old_gridfs_id = previous_doc.get(id_field)
    if old_gridfs_id and str(old_gridfs_id) != new_gridfs_id:
        delete_from_gridfs(db, str(old_gridfs_id))

    updated_doc = _get_user_doc_by_id(db, user_id)
    workspace_ids = _get_user_workspace_ids(db, user_id)
    profile = serialize_full_profile(updated_doc, workspaces_count=len(workspace_ids))
    socket_payload = build_profile_socket_payload(updated_doc)
    return profile, socket_payload, workspace_ids


def _delete_profile_image_sync(user_id: str, *, kind: str) -> tuple[dict, dict, list[str]]:
    db = get_database()
    if not ObjectId.is_valid(user_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    user_oid = ObjectId(user_id)

    id_field = "avatar_gridfs_id" if kind == "avatar" else "banner_gridfs_id"
    ts_field = "avatar_updated_at" if kind == "avatar" else "banner_updated_at"

    previous_doc = db["users"].find_one_and_update(
        {"_id": user_oid},
        {"$set": {id_field: None, ts_field: None}},
        projection={id_field: 1},
        return_document=ReturnDocument.BEFORE,
    )
    if not previous_doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    old_gridfs_id = previous_doc.get(id_field)
    if old_gridfs_id:
        delete_from_gridfs(db, str(old_gridfs_id))

    updated_doc = _get_user_doc_by_id(db, user_id)
    workspace_ids = _get_user_workspace_ids(db, user_id)
    profile = serialize_full_profile(updated_doc, workspaces_count=len(workspace_ids))
    socket_payload = build_profile_socket_payload(updated_doc)
    return profile, socket_payload, workspace_ids


def _load_user_image_sync(viewer_id: str, target_user_id: str, *, kind: str):
    db = get_database()
    if viewer_id != target_user_id:
        shared = db["workspaces"].find_one(
            {
                "$and": [
                    {"members.user_id": viewer_id},
                    {"members.user_id": target_user_id},
                ]
            },
            {"_id": 1},
        )
        if not shared:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not share a workspace with this user",
            )

    target_user = _get_user_doc_by_id(db, target_user_id)
    id_field = "avatar_gridfs_id" if kind == "avatar" else "banner_gridfs_id"
    gridfs_id = target_user.get(id_field)
    if not gridfs_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"User has no {kind} uploaded",
        )

    try:
        grid_out = get_from_gridfs(db, str(gridfs_id))
    except (FileNotFoundError, gridfs.errors.NoFile):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"{kind.capitalize()} binary not found",
        )
    return grid_out


def _is_task_assigned_to_target(task: dict, user_id: str, user_name_lower: str) -> bool:
    assignee_id = task.get("assignee_id")
    if assignee_id is not None and str(assignee_id).strip():
        return str(assignee_id).strip() == user_id
    assignee_name = (task.get("assignee_name") or "").strip().lower()
    return bool(user_name_lower and assignee_name and assignee_name == user_name_lower)


def _get_workspace_member_profile_sync(
    workspace_id: str,
    caller_id: str,
    target_user_id: str,
) -> dict:
    db = get_database()
    workspace = _get_workspace_for_member(db, workspace_id, caller_id)
    workspace_role = resolve_member_role(workspace, target_user_id)
    if workspace_role is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Member not found in this workspace",
        )

    target_user = _get_user_doc_by_id(db, target_user_id)
    member_entry = next(
        (
            m
            for m in workspace.get("members", [])
            if isinstance(m, dict) and m.get("user_id") == target_user_id
        ),
        {},
    )
    joined_at = member_entry.get("joined_at") or target_user.get("created_at")

    try:
        is_online = target_user_id in set(get_online_user_ids(workspace_id))
    except Exception:
        is_online = False

    allowed_channel_ids = _get_allowed_channel_ids(db, workspace_id, caller_id)

    target_name_lower = (target_user.get("name") or "").strip().lower()
    tasks_assigned_count = 0
    tasks_completed_count = 0
    for task in db["tasks"].find(
        {"workspace_id": workspace_id},
        {"status": 1, "assignee_id": 1, "assignee_name": 1},
    ):
        if _is_task_assigned_to_target(task, target_user_id, target_name_lower):
            tasks_assigned_count += 1
            if str(task.get("status") or "").strip().lower() in DONE_STATUSES:
                tasks_completed_count += 1

    docs_count = int(
        db["docs"].count_documents({"workspace_id": workspace_id, "created_by": target_user_id})
    )

    files_filter = {
        "workspace_id": workspace_id,
        "uploaded_by": target_user_id,
        "$or": [
            {"channel_id": None},
            {"channel_id": {"$exists": False}},
            {"channel_id": {"$in": allowed_channel_ids}},
        ],
    }
    files_uploaded_count = int(db["workspace_files"].count_documents(files_filter))

    if allowed_channel_ids:
        messages_sent_count = int(
            db["messages"].count_documents(
                {
                    "channel_id": {"$in": allowed_channel_ids},
                    "sender_id": target_user_id,
                    "$or": [
                        {"parent_message_id": None},
                        {"parent_message_id": {"$exists": False}},
                    ],
                }
            )
        )
    else:
        messages_sent_count = 0

    profile_payload = serialize_full_profile(target_user)
    profile_payload.update(
        {
            "user_id": target_user_id,
            "workspace_id": workspace_id,
            "workspace_role": workspace_role,
            "workspace_joined_at": iso_utc(joined_at),
            "joined_at": iso_utc(joined_at),
            "is_online": is_online,
            "activity": {
                "tasks_assigned_count": tasks_assigned_count,
                "tasks_completed_count": tasks_completed_count,
                "docs_count": docs_count,
                "files_uploaded_count": files_uploaded_count,
                "messages_sent_count": messages_sent_count,
            },
        }
    )
    return profile_payload


def _stream_image_response(grid_out) -> StreamingResponse:
    content_type = getattr(grid_out, "content_type", None) or "application/octet-stream"
    headers = {
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=3600",
    }

    def _iter_chunks():
        try:
            while True:
                chunk = grid_out.read(65536)
                if not chunk:
                    break
                yield chunk
        finally:
            grid_out.close()

    return StreamingResponse(_iter_chunks(), media_type=content_type, headers=headers)


@router.get("/profile/me")
async def get_my_profile(current_user: dict = Depends(get_current_user)):
    """Return the authenticated user's full editable profile."""
    try:
        return await asyncio.to_thread(_get_my_profile_sync, current_user["id"])
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.patch("/profile/me")
async def update_my_profile(
    payload: UpdateProfileRequest,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Update editable profile fields for the authenticated user and broadcast changes."""
    try:
        profile, socket_payload, workspace_ids = await asyncio.to_thread(
            _update_my_profile_sync,
            current_user["id"],
            payload,
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    await _emit_profile_updated(request, workspace_ids, socket_payload)
    return profile


@router.post("/profile/me/avatar")
async def upload_my_avatar(
    request: Request,
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_user),
):
    """Upload a JPEG, PNG, or WebP avatar (max 2 MB) to GridFS for the current user."""
    data, filename, content_type = await read_validated_image_upload(
        file,
        max_bytes=AVATAR_MAX_BYTES,
        label="Avatar",
    )

    try:
        profile, socket_payload, workspace_ids = await asyncio.to_thread(
            _replace_profile_image_sync,
            current_user["id"],
            kind="avatar",
            data=data,
            filename=filename,
            content_type=content_type,
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    await _emit_profile_updated(request, workspace_ids, socket_payload)
    return profile


@router.delete("/profile/me/avatar")
async def remove_my_avatar(
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Remove the current user's uploaded avatar from GridFS."""
    try:
        profile, socket_payload, workspace_ids = await asyncio.to_thread(
            _delete_profile_image_sync,
            current_user["id"],
            kind="avatar",
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    await _emit_profile_updated(request, workspace_ids, socket_payload)
    return profile


@router.post("/profile/me/banner")
async def upload_my_banner(
    request: Request,
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_user),
):
    """Upload a JPEG, PNG, or WebP cover banner (max 3 MB) to GridFS for the current user."""
    data, filename, content_type = await read_validated_image_upload(
        file,
        max_bytes=BANNER_MAX_BYTES,
        label="Banner",
    )

    try:
        profile, socket_payload, workspace_ids = await asyncio.to_thread(
            _replace_profile_image_sync,
            current_user["id"],
            kind="banner",
            data=data,
            filename=filename,
            content_type=content_type,
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    await _emit_profile_updated(request, workspace_ids, socket_payload)
    return profile


@router.delete("/profile/me/banner")
async def remove_my_banner(
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Remove the current user's uploaded cover banner from GridFS."""
    try:
        profile, socket_payload, workspace_ids = await asyncio.to_thread(
            _delete_profile_image_sync,
            current_user["id"],
            kind="banner",
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    await _emit_profile_updated(request, workspace_ids, socket_payload)
    return profile


@router.get("/users/{user_id}/avatar")
async def get_user_avatar(
    user_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Stream a user's avatar image from GridFS if the viewer shares a workspace or owns it."""
    try:
        grid_out = await asyncio.to_thread(
            _load_user_image_sync,
            current_user["id"],
            user_id,
            kind="avatar",
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    return _stream_image_response(grid_out)


@router.get("/users/{user_id}/banner")
async def get_user_banner(
    user_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Stream a user's cover banner image from GridFS if the viewer shares a workspace or owns it."""
    try:
        grid_out = await asyncio.to_thread(
            _load_user_image_sync,
            current_user["id"],
            user_id,
            kind="banner",
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    return _stream_image_response(grid_out)


@router.get("/workspaces/{workspace_id}/members/{user_id}/profile")
async def get_workspace_member_profile(
    workspace_id: str,
    user_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Return a workspace member's safe profile and fail-closed activity summary."""
    try:
        return await asyncio.to_thread(
            _get_workspace_member_profile_sync,
            workspace_id,
            current_user["id"],
            user_id,
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )
