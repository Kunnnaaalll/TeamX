from typing import Literal

from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from pymongo.errors import PyMongoError

from app.ai.memory import (
    answer_workspace_query,
    extract_text_from_blocks,
    format_memory_sources,
    index_file_chunks_in_memory,
    search_memory_chunks,
    upsert_memory_chunk,
)
from app.db import get_database
from app.routes.auth import get_current_user
from app.routes.tasks import _format_task_memory_text, serialize_task
from app.routes.workspaces import _get_workspace_for_member
from app.services.file_parser import (
    chunk_extracted_pages,
    extract_file_text,
    get_from_gridfs,
)

router = APIRouter(prefix="/api/workspaces", tags=["memory"])


class AskMemoryRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=2000)
    mode: Literal["ask", "search"] = "ask"


def _get_allowed_channel_ids(db, workspace_id: str, user_id: str) -> list[str]:
    """Return channel IDs in the workspace visible to the current user."""
    allowed: list[str] = []
    for ch in db["channels"].find({"workspace_id": workspace_id}):
        if ch.get("type", "public") != "private":
            allowed.append(str(ch["_id"]))
            continue

        members = ch.get("members")
        if isinstance(members, list):
            is_member = any(
                (m.get("user_id") == user_id if isinstance(m, dict) else m == user_id)
                for m in members
            )
            if is_member:
                allowed.append(str(ch["_id"]))
        elif ch.get("created_by") == user_id:
            allowed.append(str(ch["_id"]))

    return allowed


@router.get("/{workspace_id}/memory/stats")
def get_memory_stats(
    workspace_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Return indexed Team Memory chunk counts for a workspace."""
    try:
        db = get_database()
        _get_workspace_for_member(db, workspace_id, current_user["id"])

        pipeline = [
            {"$match": {"workspace_id": workspace_id}},
            {"$group": {"_id": "$source_type", "count": {"$sum": 1}}},
        ]
        by_type = {"message": 0, "doc": 0, "task": 0, "file": 0}
        total_chunks = 0

        for row in db["memory_chunks"].aggregate(pipeline):
            source_type = row.get("_id")
            count = int(row.get("count", 0))
            total_chunks += count
            if source_type in by_type:
                by_type[source_type] = count

        return {
            "total_chunks": total_chunks,
            "by_type": by_type,
        }
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.post("/{workspace_id}/memory/ask")
def ask_workspace_memory(
    workspace_id: str,
    payload: AskMemoryRequest,
    current_user: dict = Depends(get_current_user),
):
    """Perform permission-aware semantic search or grounded RAG Q&A across workspace memory."""
    query = payload.query.strip()
    if not query:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Query cannot be empty",
        )

    try:
        db = get_database()
        _get_workspace_for_member(db, workspace_id, current_user["id"])
        allowed_channel_ids = _get_allowed_channel_ids(db, workspace_id, current_user["id"])
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    if payload.mode == "search":
        chunks = search_memory_chunks(workspace_id, query, allowed_channel_ids)
        return {
            "answer": None,
            "sources": format_memory_sources(chunks),
        }

    return answer_workspace_query(workspace_id, query, allowed_channel_ids)


@router.post("/{workspace_id}/memory/reindex")
def reindex_workspace_memory(
    workspace_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Index all existing messages, docs, and tasks in a workspace into memory_chunks."""
    try:
        db = get_database()
        _get_workspace_for_member(db, workspace_id, current_user["id"])

        channels = list(db["channels"].find({"workspace_id": workspace_id}, {"name": 1}))
        channel_map = {str(ch["_id"]): ch.get("name") or str(ch["_id"]) for ch in channels}

        messages = (
            list(db["messages"].find({"channel_id": {"$in": list(channel_map.keys())}}))
            if channel_map
            else []
        )
        docs = list(db["docs"].find({"workspace_id": workspace_id}))
        tasks = list(db["tasks"].find({"workspace_id": workspace_id}))
        files = list(db["workspace_files"].find({"workspace_id": workspace_id}))
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    reindexed = 0

    for msg in messages:
        channel_id = str(msg.get("channel_id") or "")
        channel_name = channel_map.get(channel_id, channel_id)
        sender_name = msg.get("sender_name") or "User"
        content = msg.get("content") or ""
        metadata = {
            "channel_id": channel_id,
            "channel_name": channel_name,
            "sender_id": msg.get("sender_id"),
            "sender_name": sender_name,
        }
        if msg.get("parent_message_id"):
            metadata["parent_message_id"] = str(msg["parent_message_id"])

        if upsert_memory_chunk(
            workspace_id,
            "message",
            str(msg["_id"]),
            f"#{channel_name}",
            f"{sender_name}: {content}",
            metadata,
        ):
            reindexed += 1

    for doc in docs:
        plain_text = extract_text_from_blocks(doc.get("blocks", []))
        if upsert_memory_chunk(
            workspace_id,
            "doc",
            str(doc["_id"]),
            doc.get("title") or "Untitled Doc",
            plain_text,
            {"updated_by": doc.get("updated_by")},
        ):
            reindexed += 1

    for task in tasks:
        task_payload = serialize_task(task)
        if upsert_memory_chunk(
            workspace_id,
            "task",
            task_payload["_id"],
            task_payload["title"],
            _format_task_memory_text(task_payload),
            {
                "status": task_payload.get("status", "todo"),
                "assignee_name": task_payload.get("assignee_name"),
            },
        ):
            reindexed += 1

    for file_doc in files:
        file_id = str(file_doc["_id"])
        filename = file_doc.get("filename") or "file"
        ext = Path(filename).suffix.lower()
        try:
            grid_out = get_from_gridfs(db, str(file_doc.get("gridfs_id") or ""))
            raw_bytes = grid_out.read()
        except Exception:
            continue

        extracted = extract_file_text(raw_bytes, ext)
        chunks = chunk_extracted_pages(extracted["pages"])
        indexed_count, index_status, index_error = index_file_chunks_in_memory(
            workspace_id=workspace_id,
            file_id=file_id,
            filename=filename,
            channel_id=file_doc.get("channel_id"),
            doc_id=file_doc.get("doc_id"),
            chunks=chunks,
            parse_error=extracted.get("error"),
            db=db,
        )
        db["workspace_files"].update_one(
            {"_id": file_doc["_id"]},
            {
                "$set": {
                    "page_count": extracted.get("page_count"),
                    "chunk_count": indexed_count,
                    "index_status": index_status,
                    "index_error": index_error,
                }
            },
        )
        if indexed_count > 0:
            reindexed += indexed_count

    return {"reindexed": reindexed}
