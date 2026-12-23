import asyncio

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pymongo import ReturnDocument
from pymongo.errors import PyMongoError

from app.db import get_database
from app.routes.auth import get_current_user
from app.routes.workspaces import _get_workspace_for_member
from app.services.notifications import (
    emit_to_user,
    get_unread_count,
    serialize_notification,
)

router = APIRouter(prefix="/api/workspaces", tags=["notifications"])


def _list_notifications_sync(
    workspace_id: str,
    user_id: str,
    limit: int,
    unread_only: bool,
) -> dict:
    db = get_database()
    _get_workspace_for_member(db, workspace_id, user_id)

    recipient_id = str(user_id)
    query: dict = {
        "recipient_id": recipient_id,
        "workspace_id": str(workspace_id),
    }
    if unread_only:
        query["read"] = False

    docs = list(
        db["notifications"]
        .find(query)
        .sort("created_at", -1)
        .limit(limit)
    )
    return {
        "notifications": [serialize_notification(doc) for doc in docs],
        "unread_count": get_unread_count(db, recipient_id, workspace_id),
    }


def _unread_count_sync(workspace_id: str, user_id: str) -> dict:
    db = get_database()
    _get_workspace_for_member(db, workspace_id, user_id)
    return {"unread_count": get_unread_count(db, str(user_id), workspace_id)}


def _mark_read_sync(workspace_id: str, notification_id: str, user_id: str) -> dict:
    try:
        notif_oid = ObjectId(notification_id)
    except InvalidId:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notification not found",
        )

    db = get_database()
    _get_workspace_for_member(db, workspace_id, user_id)

    recipient_id = str(user_id)
    updated = db["notifications"].find_one_and_update(
        {
            "_id": notif_oid,
            "workspace_id": str(workspace_id),
            "recipient_id": recipient_id,
        },
        {"$set": {"read": True}},
        return_document=ReturnDocument.AFTER,
    )
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notification not found",
        )

    return {
        "id": str(updated["_id"]),
        "read": True,
        "unread_count": get_unread_count(db, recipient_id, workspace_id),
    }


def _mark_all_read_sync(workspace_id: str, user_id: str) -> dict:
    db = get_database()
    _get_workspace_for_member(db, workspace_id, user_id)

    recipient_id = str(user_id)
    result = db["notifications"].update_many(
        {
            "workspace_id": str(workspace_id),
            "recipient_id": recipient_id,
            "read": False,
        },
        {"$set": {"read": True}},
    )
    return {
        "marked_read": int(result.modified_count),
        "unread_count": 0,
    }


@router.get("/{workspace_id}/notifications")
async def list_notifications(
    workspace_id: str,
    limit: int = Query(default=30),
    unread_only: bool = Query(default=False),
    current_user: dict = Depends(get_current_user),
):
    """Return notifications for the current user in this workspace sorted newest first."""
    clamped_limit = max(1, min(limit, 100))
    try:
        return await asyncio.to_thread(
            _list_notifications_sync,
            workspace_id,
            current_user["id"],
            clamped_limit,
            unread_only,
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.get("/{workspace_id}/notifications/unread-count")
async def get_workspace_unread_count(
    workspace_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Return the unread notification count for the current user in this workspace."""
    try:
        return await asyncio.to_thread(
            _unread_count_sync,
            workspace_id,
            current_user["id"],
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.patch("/{workspace_id}/notifications/{notification_id}/read")
async def mark_notification_read(
    workspace_id: str,
    notification_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Mark a single notification belonging to the current user as read."""
    try:
        result = await asyncio.to_thread(
            _mark_read_sync,
            workspace_id,
            notification_id,
            current_user["id"],
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    sio_state = getattr(getattr(request, "app", None), "state", None)
    sio_server = getattr(sio_state, "sio", None) if sio_state is not None else None
    await emit_to_user(
        sio_server,
        current_user["id"],
        "notification:read",
        {
            "workspace_id": str(workspace_id),
            "id": result["id"],
            "unread_count": result["unread_count"],
        },
    )
    return result


@router.post("/{workspace_id}/notifications/read-all")
async def mark_all_notifications_read(
    workspace_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Mark all unread notifications for the current user in this workspace as read."""
    try:
        result = await asyncio.to_thread(
            _mark_all_read_sync,
            workspace_id,
            current_user["id"],
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    sio_state = getattr(getattr(request, "app", None), "state", None)
    sio_server = getattr(sio_state, "sio", None) if sio_state is not None else None
    await emit_to_user(
        sio_server,
        current_user["id"],
        "notification:read_all",
        {
            "workspace_id": str(workspace_id),
            "unread_count": 0,
        },
    )
    return result
