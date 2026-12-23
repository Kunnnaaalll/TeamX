from datetime import datetime, timezone
from typing import Any

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from pydantic import BaseModel, Field
from pymongo import ReturnDocument
from pymongo.errors import PyMongoError

from app.ai.memory import (
    delete_memory_chunk,
    extract_text_from_blocks,
    upsert_memory_chunk,
)
from app.db import get_database
from app.routes.auth import get_current_user
from app.routes.workspaces import _get_workspace_for_member

router = APIRouter(prefix="/api", tags=["docs"])


class CreateDocRequest(BaseModel):
    title: str | None = Field(default="Untitled Doc", max_length=200)
    blocks: list[Any] = Field(default_factory=list)


class UpdateDocRequest(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    blocks: list[Any] | None = None


def _iso_utc(value: Any) -> Any:
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.isoformat()
    return value


def serialize_doc(doc: dict, include_blocks: bool = True) -> dict:
    """Convert a MongoDB document into a JSON-serializable dict."""
    payload = {
        "_id": str(doc["_id"]),
        "workspace_id": doc["workspace_id"],
        "title": doc.get("title", "Untitled Doc"),
        "created_by": doc.get("created_by"),
        "updated_by": doc.get("updated_by"),
        "updated_at": _iso_utc(doc.get("updated_at")),
        "created_at": _iso_utc(doc.get("created_at")),
    }
    if include_blocks:
        payload["blocks"] = doc.get("blocks", [])
    return payload


def _get_doc_for_member(db, doc_id: str, user_id: str) -> tuple[ObjectId, dict]:
    try:
        doc_oid = ObjectId(doc_id)
    except InvalidId:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found",
        )

    doc = db["docs"].find_one({"_id": doc_oid})
    if not doc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found",
        )

    _get_workspace_for_member(db, doc["workspace_id"], user_id)
    return doc_oid, doc


def _schedule_doc_index(background_tasks: BackgroundTasks, doc_payload: dict) -> None:
    plain_text = extract_text_from_blocks(doc_payload.get("blocks", []))
    background_tasks.add_task(
        upsert_memory_chunk,
        doc_payload["workspace_id"],
        "doc",
        doc_payload["_id"],
        doc_payload["title"],
        plain_text,
        {"updated_by": doc_payload.get("updated_by")},
    )


@router.get("/workspaces/{workspace_id}/docs")
def list_docs(
    workspace_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Return all docs for a workspace sorted by updated_at descending."""
    try:
        db = get_database()
        _get_workspace_for_member(db, workspace_id, current_user["id"])
        cursor = (
            db["docs"]
            .find({"workspace_id": workspace_id}, {"blocks": 0})
            .sort("updated_at", -1)
        )
        return [serialize_doc(doc, include_blocks=False) for doc in cursor]
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.post("/workspaces/{workspace_id}/docs", status_code=status.HTTP_201_CREATED)
def create_doc(
    workspace_id: str,
    background_tasks: BackgroundTasks,
    payload: CreateDocRequest | None = None,
    current_user: dict = Depends(get_current_user),
):
    """Create a new workspace doc."""
    raw_title = payload.title if payload else "Untitled Doc"
    title = (raw_title or "").strip() or "Untitled Doc"
    blocks = list(payload.blocks) if payload and payload.blocks is not None else []
    now = datetime.now(timezone.utc)

    doc = {
        "workspace_id": workspace_id,
        "title": title,
        "blocks": blocks,
        "created_by": current_user["id"],
        "updated_by": current_user["id"],
        "created_at": now,
        "updated_at": now,
    }

    try:
        db = get_database()
        _get_workspace_for_member(db, workspace_id, current_user["id"])
        result = db["docs"].insert_one(doc)
        doc["_id"] = result.inserted_id
        serialized = serialize_doc(doc, include_blocks=True)
        _schedule_doc_index(background_tasks, serialized)
        return serialized
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.get("/docs/{doc_id}")
def get_doc(
    doc_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Return a single document including its blocks."""
    try:
        db = get_database()
        _, doc = _get_doc_for_member(db, doc_id, current_user["id"])
        return serialize_doc(doc, include_blocks=True)
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.patch("/docs/{doc_id}")
def update_doc(
    doc_id: str,
    payload: UpdateDocRequest,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(get_current_user),
):
    """Update a document's title and/or blocks."""
    updates: dict[str, Any] = {}
    fields = payload.model_fields_set

    if "title" in fields:
        if payload.title is None or not payload.title.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Document title cannot be empty",
            )
        updates["title"] = payload.title.strip()

    if "blocks" in fields:
        if payload.blocks is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Blocks must be a JSON list",
            )
        updates["blocks"] = list(payload.blocks)

    try:
        db = get_database()
        doc_oid, doc = _get_doc_for_member(db, doc_id, current_user["id"])
        if not updates:
            return serialize_doc(doc, include_blocks=True)

        updates["updated_by"] = current_user["id"]
        updates["updated_at"] = datetime.now(timezone.utc)

        updated = db["docs"].find_one_and_update(
            {"_id": doc_oid},
            {"$set": updates},
            return_document=ReturnDocument.AFTER,
        )
        serialized = serialize_doc(updated, include_blocks=True)
        _schedule_doc_index(background_tasks, serialized)
        return serialized
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.delete("/docs/{doc_id}")
def delete_doc(
    doc_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Delete a workspace document."""
    try:
        db = get_database()
        doc_oid, _ = _get_doc_for_member(db, doc_id, current_user["id"])
        db["docs"].delete_one({"_id": doc_oid})
        delete_memory_chunk("doc", doc_id)
        return {"deleted": True}
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )
