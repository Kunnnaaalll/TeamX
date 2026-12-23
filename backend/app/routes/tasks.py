import asyncio
from datetime import datetime, timezone
from typing import Literal

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from pymongo import ReturnDocument
from pymongo.errors import PyMongoError

from app.ai.memory import delete_memory_chunk, upsert_memory_chunk
from app.db import get_database
from app.routes.auth import get_current_user
from app.routes.workspaces import _get_workspace_for_member
from app.services.notifications import (
    create_notifications,
    dispatch_notification_payloads,
    get_workspace_member_profiles,
)

TaskStatus = Literal["todo", "in_progress", "done"]
TaskPriority = Literal["low", "medium", "high"]

router = APIRouter(prefix="/api", tags=["tasks"])


class CreateTaskRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    status: TaskStatus = "todo"
    priority: TaskPriority = "medium"
    assignee_id: str | None = Field(default=None, max_length=100)
    assignee_name: str | None = Field(default=None, max_length=100)
    due_date: str | None = Field(default=None, max_length=64)
    source_ref: str | None = Field(default=None, max_length=200)


class UpdateTaskRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    status: TaskStatus | None = None
    priority: TaskPriority | None = None
    assignee_id: str | None = Field(default=None, max_length=100)
    assignee_name: str | None = Field(default=None, max_length=100)
    due_date: str | None = Field(default=None, max_length=64)


class BulkTaskItem(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    priority: TaskPriority = "medium"
    status: TaskStatus | None = None
    assignee_id: str | None = Field(default=None, max_length=100)
    assignee_name: str | None = Field(default=None, max_length=100)
    due_date: str | None = Field(default=None, max_length=64)
    source_ref: str | None = Field(default=None, max_length=200)


class BulkCreateTasksRequest(BaseModel):
    tasks: list[BulkTaskItem] = Field(..., min_length=1, max_length=25)


def _clean_optional_text(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped or None


def serialize_task(doc: dict) -> dict:
    """Convert a MongoDB task document into a JSON-serializable dict."""
    created_at = doc.get("created_at")
    if isinstance(created_at, datetime):
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=timezone.utc)
        created_at_iso = created_at.isoformat()
    else:
        created_at_iso = created_at

    return {
        "_id": str(doc["_id"]),
        "workspace_id": doc["workspace_id"],
        "title": doc["title"],
        "description": doc.get("description"),
        "status": doc.get("status", "todo"),
        "priority": doc.get("priority", "medium"),
        "assignee_id": doc.get("assignee_id"),
        "assignee_name": doc.get("assignee_name"),
        "due_date": doc.get("due_date"),
        "source_ref": doc.get("source_ref"),
        "created_by": doc.get("created_by"),
        "created_at": created_at_iso,
    }


def _resolve_task_assignee(
    profiles: list[dict],
    assignee_id: str | None,
    assignee_name: str | None,
    *,
    allow_raw_fallback: bool = False,
) -> tuple[str | None, str | None]:
    """Resolve task (assignee_id, assignee_name) strictly validating assignee_id against workspace members."""
    by_id = {p["user_id"]: p for p in profiles if p.get("user_id")}
    by_name_lower = {
        p["name"].strip().lower(): p for p in profiles if (p.get("name") or "").strip()
    }

    cleaned_id = _clean_optional_text(assignee_id)
    cleaned_name = _clean_optional_text(assignee_name)

    if cleaned_id:
        if cleaned_id in by_id:
            return cleaned_id, cleaned_name or by_id[cleaned_id]["name"] or None
        if allow_raw_fallback and not cleaned_name and not ObjectId.is_valid(cleaned_id):
            cleaned_name = cleaned_id
        return None, cleaned_name

    if cleaned_name:
        matched = by_name_lower.get(cleaned_name.lower())
        if matched:
            return matched["user_id"], cleaned_name
        return None, cleaned_name

    return None, None


def _build_task_assigned_notification(
    *,
    recipient_id: str,
    workspace_id: str,
    actor: dict,
    task_id: str,
    task_title: str,
) -> dict:
    return {
        "recipient_id": str(recipient_id),
        "workspace_id": str(workspace_id),
        "actor_id": str(actor["id"]),
        "actor_name": actor["name"],
        "type": "task_assigned",
        "title": f"{actor['name']} assigned you a task",
        "body": task_title,
        "link_target": {"view": "tasks", "task_id": str(task_id)},
    }


def _get_task_for_member(db, task_id: str, user_id: str) -> tuple[ObjectId, dict, dict]:
    try:
        task_oid = ObjectId(task_id)
    except InvalidId:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Task not found",
        )

    task = db["tasks"].find_one({"_id": task_oid})
    if not task:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Task not found",
        )

    workspace = _get_workspace_for_member(db, task["workspace_id"], user_id)
    return task_oid, task, workspace


def _format_task_memory_text(task_payload: dict) -> str:
    parts = [f"Task: {task_payload['title']}"]
    if task_payload.get("description"):
        parts.append(f"Description: {task_payload['description']}")
    parts.append(f"Status: {task_payload.get('status', 'todo')}")
    if task_payload.get("assignee_name"):
        parts.append(f"Assignee: {task_payload['assignee_name']}")
    if task_payload.get("due_date"):
        parts.append(f"Due Date: {task_payload['due_date']}")
    return "\n".join(parts)


def _schedule_task_index(background_tasks: BackgroundTasks, task_payload: dict) -> None:
    background_tasks.add_task(
        upsert_memory_chunk,
        task_payload["workspace_id"],
        "task",
        task_payload["_id"],
        task_payload["title"],
        _format_task_memory_text(task_payload),
        {
            "status": task_payload.get("status", "todo"),
            "assignee_name": task_payload.get("assignee_name"),
        },
    )


@router.get("/workspaces/{workspace_id}/tasks")
def list_tasks(
    workspace_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Return all tasks for a workspace sorted by created_at descending."""
    try:
        db = get_database()
        _get_workspace_for_member(db, workspace_id, current_user["id"])
        cursor = db["tasks"].find({"workspace_id": workspace_id}).sort("created_at", -1)
        return [serialize_task(doc) for doc in cursor]
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


def _create_single_task_sync(
    workspace_id: str,
    payload: CreateTaskRequest,
    title: str,
    current_user: dict,
) -> tuple[dict, list[dict]]:
    db = get_database()
    workspace = _get_workspace_for_member(db, workspace_id, current_user["id"])
    profiles = get_workspace_member_profiles(db, workspace)
    resolved_assignee_id, resolved_assignee_name = _resolve_task_assignee(
        profiles,
        payload.assignee_id,
        payload.assignee_name,
    )

    task_doc = {
        "workspace_id": workspace_id,
        "title": title,
        "description": _clean_optional_text(payload.description),
        "status": payload.status,
        "priority": payload.priority,
        "assignee_id": resolved_assignee_id,
        "assignee_name": resolved_assignee_name,
        "due_date": _clean_optional_text(payload.due_date),
        "source_ref": _clean_optional_text(payload.source_ref),
        "created_by": current_user["id"],
        "created_at": datetime.now(timezone.utc),
    }
    result = db["tasks"].insert_one(task_doc)
    task_doc["_id"] = result.inserted_id
    serialized = serialize_task(task_doc)

    emit_payloads: list[dict] = []
    if resolved_assignee_id and resolved_assignee_id != str(current_user["id"]):
        emit_payloads = create_notifications(
            [
                _build_task_assigned_notification(
                    recipient_id=resolved_assignee_id,
                    workspace_id=workspace_id,
                    actor=current_user,
                    task_id=serialized["_id"],
                    task_title=title,
                )
            ],
            db=db,
        )

    return serialized, emit_payloads


@router.post("/workspaces/{workspace_id}/tasks", status_code=status.HTTP_201_CREATED)
async def create_task(
    workspace_id: str,
    payload: CreateTaskRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(get_current_user),
):
    """Create a new task inside the specified workspace."""
    title = payload.title.strip()
    if not title:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Task title cannot be empty",
        )

    try:
        serialized, emit_payloads = await asyncio.to_thread(
            _create_single_task_sync,
            workspace_id,
            payload,
            title,
            current_user,
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    _schedule_task_index(background_tasks, serialized)
    sio = getattr(getattr(request, "app", None), "state", None)
    await dispatch_notification_payloads(getattr(sio, "sio", None) if sio else None, emit_payloads)
    return serialized


def _bulk_create_tasks_sync(
    workspace_id: str,
    validated_items: list[tuple[BulkTaskItem, str]],
    current_user: dict,
) -> tuple[list[dict], list[dict]]:
    now = datetime.now(timezone.utc)
    db = get_database()
    workspace = _get_workspace_for_member(db, workspace_id, current_user["id"])
    profiles = get_workspace_member_profiles(db, workspace)

    docs_to_insert: list[dict] = []
    for item, cleaned_title in validated_items:
        resolved_assignee_id, resolved_assignee_name = _resolve_task_assignee(
            profiles,
            item.assignee_id,
            item.assignee_name,
            allow_raw_fallback=True,
        )
        docs_to_insert.append(
            {
                "workspace_id": workspace_id,
                "title": cleaned_title,
                "description": _clean_optional_text(item.description),
                "status": item.status or "todo",
                "priority": item.priority,
                "assignee_id": resolved_assignee_id,
                "assignee_name": resolved_assignee_name,
                "due_date": _clean_optional_text(item.due_date),
                "source_ref": _clean_optional_text(item.source_ref),
                "created_by": current_user["id"],
                "created_at": now,
            }
        )

    result = db["tasks"].insert_many(docs_to_insert)
    created_tasks: list[dict] = []
    notify_items: list[dict] = []
    actor_id = str(current_user["id"])

    for doc, inserted_id in zip(docs_to_insert, result.inserted_ids):
        doc["_id"] = inserted_id
        serialized = serialize_task(doc)
        created_tasks.append(serialized)
        assignee_id = doc.get("assignee_id")
        if assignee_id and assignee_id != actor_id:
            notify_items.append(
                _build_task_assigned_notification(
                    recipient_id=assignee_id,
                    workspace_id=workspace_id,
                    actor=current_user,
                    task_id=serialized["_id"],
                    task_title=serialized["title"],
                )
            )

    emit_payloads = create_notifications(notify_items, db=db) if notify_items else []
    return created_tasks, emit_payloads


@router.post("/workspaces/{workspace_id}/tasks/bulk", status_code=status.HTTP_201_CREATED)
async def bulk_create_tasks(
    workspace_id: str,
    payload: BulkCreateTasksRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(get_current_user),
):
    """Create up to 25 tasks in bulk inside a workspace and schedule memory indexing."""
    validated_items: list[tuple[BulkTaskItem, str]] = []
    for item in payload.tasks:
        cleaned_title = item.title.strip()
        if not cleaned_title:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Task title cannot be empty",
            )
        validated_items.append((item, cleaned_title))

    try:
        created_tasks, emit_payloads = await asyncio.to_thread(
            _bulk_create_tasks_sync,
            workspace_id,
            validated_items,
            current_user,
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    for serialized in created_tasks:
        _schedule_task_index(background_tasks, serialized)

    sio = getattr(getattr(request, "app", None), "state", None)
    await dispatch_notification_payloads(getattr(sio, "sio", None) if sio else None, emit_payloads)
    return {"created": created_tasks, "count": len(created_tasks)}


def _update_task_sync(
    task_id: str,
    payload: UpdateTaskRequest,
    updates: dict,
    fields: set[str],
    current_user: dict,
) -> tuple[dict, bool, list[dict]]:
    db = get_database()
    task_oid, task, workspace = _get_task_for_member(db, task_id, current_user["id"])
    profiles = get_workspace_member_profiles(db, workspace)

    old_assignee_id = task.get("assignee_id")
    if not old_assignee_id and task.get("assignee_name"):
        old_assignee_id, _ = _resolve_task_assignee(profiles, None, task.get("assignee_name"))

    notify_assignee_id: str | None = None
    if "assignee_id" in fields or "assignee_name" in fields:
        next_id_in = payload.assignee_id if "assignee_id" in fields else None
        next_name_in = payload.assignee_name if "assignee_name" in fields else None
        new_assignee_id, new_assignee_name = _resolve_task_assignee(
            profiles,
            next_id_in,
            next_name_in,
        )
        updates["assignee_id"] = new_assignee_id
        updates["assignee_name"] = new_assignee_name
        if (
            new_assignee_id
            and new_assignee_id != old_assignee_id
            and new_assignee_id != str(current_user["id"])
        ):
            notify_assignee_id = new_assignee_id

    if not updates:
        return serialize_task(task), False, []

    updated = db["tasks"].find_one_and_update(
        {"_id": task_oid},
        {"$set": updates},
        return_document=ReturnDocument.AFTER,
    )
    serialized = serialize_task(updated)

    emit_payloads: list[dict] = []
    if notify_assignee_id:
        emit_payloads = create_notifications(
            [
                _build_task_assigned_notification(
                    recipient_id=notify_assignee_id,
                    workspace_id=task["workspace_id"],
                    actor=current_user,
                    task_id=serialized["_id"],
                    task_title=serialized["title"],
                )
            ],
            db=db,
        )

    return serialized, True, emit_payloads


@router.patch("/tasks/{task_id}")
async def update_task(
    task_id: str,
    payload: UpdateTaskRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(get_current_user),
):
    """Update one or more fields on an existing task."""
    updates: dict = {}
    fields = payload.model_fields_set

    if "title" in fields:
        if payload.title is None or not payload.title.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Task title cannot be empty",
            )
        updates["title"] = payload.title.strip()

    if "description" in fields:
        updates["description"] = _clean_optional_text(payload.description)

    if "status" in fields:
        if payload.status is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Status must be one of 'todo', 'in_progress', or 'done'",
            )
        updates["status"] = payload.status

    if "priority" in fields:
        if payload.priority is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Priority must be one of 'low', 'medium', or 'high'",
            )
        updates["priority"] = payload.priority

    if "due_date" in fields:
        updates["due_date"] = _clean_optional_text(payload.due_date)

    try:
        serialized, changed, emit_payloads = await asyncio.to_thread(
            _update_task_sync,
            task_id,
            payload,
            updates,
            fields,
            current_user,
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    if changed:
        _schedule_task_index(background_tasks, serialized)
    sio = getattr(getattr(request, "app", None), "state", None)
    await dispatch_notification_payloads(getattr(sio, "sio", None) if sio else None, emit_payloads)
    return serialized


@router.delete("/tasks/{task_id}")
def delete_task(
    task_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Delete a task from its workspace."""
    try:
        db = get_database()
        task_oid, _, _ = _get_task_for_member(db, task_id, current_user["id"])
        db["tasks"].delete_one({"_id": task_oid})
        delete_memory_chunk("task", task_id)
        return {"deleted": True}
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )
