import asyncio
from datetime import date, datetime, timezone
import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pymongo.errors import PyMongoError

from app.ai.memory import extract_text_from_blocks
from app.db import get_database
from app.routes.auth import get_current_user
from app.routes.files import serialize_workspace_file
from app.routes.memory import _get_allowed_channel_ids
from app.routes.tasks import serialize_task
from app.routes.workspaces import _get_workspace_for_member
from app.services.notifications import (
    get_unread_count,
    get_workspace_member_profiles,
    serialize_notification,
    truncate_snippet,
)
from app.sockets.workspace import get_online_user_ids

router = APIRouter(prefix="/api/workspaces", tags=["dashboard"])

DONE_STATUSES = {"done", "completed"}
PRIORITY_RANK = {"high": 0, "medium": 1, "low": 2}


def _as_utc(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)
    if isinstance(value, str) and value.strip():
        try:
            parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=timezone.utc)
            return parsed.astimezone(timezone.utc)
        except ValueError:
            return None
    return None


def _iso_utc(value: Any) -> str | None:
    dt = _as_utc(value)
    return dt.isoformat() if dt is not None else None


def _parse_due_date(raw_due: Any) -> date | None:
    if isinstance(raw_due, datetime):
        return _as_utc(raw_due).date()
    if isinstance(raw_due, date):
        return raw_due
    if not isinstance(raw_due, str):
        return None
    cleaned = raw_due.strip()
    if not cleaned:
        return None
    if len(cleaned) >= 10:
        try:
            return date.fromisoformat(cleaned[:10])
        except ValueError:
            pass
    dt = _as_utc(cleaned)
    return dt.date() if dt is not None else None


def _strip_light_markdown(text: str) -> str:
    cleaned = re.sub(r"[#*_`~>\[\]]+", "", text or "")
    return truncate_snippet(cleaned, max_len=120)


def _is_assigned_to_user(task: dict, user_id_str: str, user_name_lower: str) -> bool:
    assignee_id = task.get("assignee_id")
    if assignee_id is not None and str(assignee_id).strip():
        return str(assignee_id).strip() == user_id_str
    assignee_name = (task.get("assignee_name") or "").strip().lower()
    return bool(user_name_lower and assignee_name and assignee_name == user_name_lower)


def _build_dashboard_sync(workspace_id: str, current_user: dict) -> dict:
    db = get_database()
    user_id_str = str(current_user["id"])
    user_name_lower = (current_user.get("name") or "").strip().lower()

    workspace = _get_workspace_for_member(db, workspace_id, user_id_str)
    allowed_channel_ids = _get_allowed_channel_ids(db, workspace_id, user_id_str)
    profiles = get_workspace_member_profiles(db, workspace)
    name_by_user_id = {
        p["user_id"]: p["name"] for p in profiles if p.get("user_id") and p.get("name")
    }

    today_utc = datetime.now(timezone.utc).date()

    # 1. Tasks aggregation & sorting
    all_tasks = list(db["tasks"].find({"workspace_id": workspace_id}))
    total_tasks = len(all_tasks)
    completed_tasks = 0
    in_progress_tasks = 0
    todo_tasks = 0
    my_open_tasks: list[tuple[tuple, dict]] = []
    my_overdue_tasks_count = 0
    completed_candidates: list[tuple[float, dict]] = []

    for task in all_tasks:
        status_norm = str(task.get("status") or "todo").strip().lower()
        is_completed = status_norm in DONE_STATUSES
        if is_completed:
            completed_tasks += 1
            comp_dt = _as_utc(task.get("updated_at") or task.get("created_at"))
            if comp_dt is not None:
                completed_candidates.append((comp_dt.timestamp(), task))
            continue

        if status_norm == "in_progress":
            in_progress_tasks += 1
        elif status_norm == "todo":
            todo_tasks += 1

        if _is_assigned_to_user(task, user_id_str, user_name_lower):
            due_dt = _parse_due_date(task.get("due_date"))
            if due_dt is not None and due_dt < today_utc:
                my_overdue_tasks_count += 1

            due_sort = (0, due_dt.toordinal()) if due_dt is not None else (1, 0)
            prio_sort = PRIORITY_RANK.get(
                str(task.get("priority") or "medium").strip().lower(),
                1,
            )
            created_dt = _as_utc(task.get("created_at"))
            created_sort = -(created_dt.timestamp()) if created_dt is not None else 0.0
            my_open_tasks.append(((due_sort[0], due_sort[1], prio_sort, created_sort), task))

    my_open_tasks.sort(key=lambda item: item[0])
    my_tasks = [serialize_task(task) for _, task in my_open_tasks[:8]]

    completed_candidates.sort(key=lambda item: item[0], reverse=True)
    recent_completed_tasks = [
        {
            "id": str(task["_id"]),
            "title": task.get("title") or "Untitled Task",
            "assignee_id": str(task["assignee_id"]) if task.get("assignee_id") else None,
            "assignee_name": task.get("assignee_name"),
            "updated_at": _iso_utc(task.get("updated_at") or task.get("created_at")),
        }
        for _, task in completed_candidates[:3]
    ]

    completion_rate = round((completed_tasks / total_tasks) * 100) if total_tasks > 0 else 0

    # 2. Docs count & recent_docs with limited block projection
    docs_count = int(db["docs"].count_documents({"workspace_id": workspace_id}))
    raw_docs = list(
        db["docs"].find(
            {"workspace_id": workspace_id},
            {
                "title": 1,
                "created_by": 1,
                "updated_by": 1,
                "updated_at": 1,
                "created_at": 1,
                "blocks": {"$slice": 5},
            },
        )
    )
    docs_with_ts = []
    for doc in raw_docs:
        sort_dt = _as_utc(doc.get("updated_at") or doc.get("created_at"))
        docs_with_ts.append((sort_dt.timestamp() if sort_dt is not None else 0.0, doc))
    docs_with_ts.sort(key=lambda item: item[0], reverse=True)

    recent_docs = []
    for _, doc in docs_with_ts[:5]:
        blocks = doc.get("blocks")
        plain_text = extract_text_from_blocks(blocks if isinstance(blocks, list) else [])
        created_by = str(doc["created_by"]) if doc.get("created_by") else None
        updated_by = str(doc["updated_by"]) if doc.get("updated_by") else None
        recent_docs.append(
            {
                "id": str(doc["_id"]),
                "title": doc.get("title") or "Untitled Doc",
                "updated_at": _iso_utc(doc.get("updated_at")),
                "created_at": _iso_utc(doc.get("created_at")),
                "created_by": created_by,
                "updated_by": updated_by,
                "author_name": name_by_user_id.get(updated_by or created_by or "", None),
                "snippet": _strip_light_markdown(plain_text),
            }
        )

    # 3. Accessible files count & recent_files (fail-closed)
    file_filter = {
        "workspace_id": workspace_id,
        "$or": [
            {"channel_id": None},
            {"channel_id": {"$exists": False}},
            {"channel_id": {"$in": allowed_channel_ids}},
        ],
    }
    accessible_files_count = int(db["workspace_files"].count_documents(file_filter))
    recent_file_docs = list(
        db["workspace_files"].find(file_filter).sort("created_at", -1).limit(5)
    )
    recent_files = [serialize_workspace_file(doc) for doc in recent_file_docs]

    # 4. Unread notifications strictly for current_user
    unread_notifications_count = get_unread_count(db, user_id_str, workspace_id)
    unread_notif_docs = list(
        db["notifications"]
        .find(
            {
                "recipient_id": user_id_str,
                "workspace_id": workspace_id,
                "read": False,
            }
        )
        .sort("created_at", -1)
        .limit(5)
    )
    unread_notifications = [serialize_notification(doc) for doc in unread_notif_docs]

    # 5. Workspace presence & member counts
    members_count = len(
        {str(m.get("user_id")) for m in (workspace.get("members") or []) if m.get("user_id")}
    )
    try:
        online_user_ids = get_online_user_ids(workspace_id)
    except Exception:
        online_user_ids = []

    return {
        "stats": {
            "total_tasks": total_tasks,
            "completed_tasks": completed_tasks,
            "in_progress_tasks": in_progress_tasks,
            "todo_tasks": todo_tasks,
            "completion_rate": completion_rate,
            "my_open_tasks_count": len(my_open_tasks),
            "my_overdue_tasks_count": my_overdue_tasks_count,
            "docs_count": docs_count,
            "accessible_files_count": accessible_files_count,
            "accessible_channels_count": len(allowed_channel_ids),
            "unread_notifications_count": unread_notifications_count,
            "members_count": members_count,
            "online_user_ids": online_user_ids,
        },
        "my_tasks": my_tasks,
        "recent_docs": recent_docs,
        "recent_files": recent_files,
        "unread_notifications": unread_notifications,
        "recent_completed_tasks": recent_completed_tasks,
    }


@router.get("/{workspace_id}/dashboard")
async def get_workspace_dashboard(
    workspace_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Return aggregated Home / My Tasks dashboard stats and previews for a workspace."""
    try:
        return await asyncio.to_thread(_build_dashboard_sync, workspace_id, current_user)
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )
