import asyncio
from datetime import datetime, timezone
import logging
from pathlib import Path
import re
from urllib.parse import quote

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import StreamingResponse
from pymongo import ReturnDocument
from pymongo.errors import PyMongoError

from app.ai.memory import (
    delete_memory_chunk,
    index_file_chunks_in_memory,
    upsert_memory_chunk,
)
from app.db import get_database
from app.routes.auth import get_current_user
from app.routes.memory import _get_allowed_channel_ids
from app.routes.messages import serialize_message
from app.routes.workspaces import (
    _get_workspace_for_member,
    is_channel_visible_to_user,
    resolve_member_role,
)
from app.services.file_parser import (
    chunk_extracted_pages,
    delete_from_gridfs,
    extract_file_text,
    get_from_gridfs,
    read_validated_upload,
    save_to_gridfs,
)
from app.sockets.workspace import workspace_room

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/workspaces", tags=["files"])


def _format_iso(value) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.isoformat()
    return str(value)


def ensure_file_indexes() -> None:
    """Create workspace_files indexes cleanly on startup."""
    try:
        db = get_database()
        db["workspace_files"].create_index(
            [("workspace_id", 1), ("created_at", -1)],
            background=True,
        )
        db["workspace_files"].create_index(
            [("workspace_id", 1), ("channel_id", 1), ("created_at", -1)],
            background=True,
        )
    except PyMongoError as exc:
        logger.warning("Failed to create workspace_files indexes: %s", exc)


def serialize_workspace_file(doc: dict) -> dict:
    """Convert a workspace_files MongoDB document into a JSON-serializable dict."""
    return {
        "id": str(doc["_id"]),
        "workspace_id": str(doc["workspace_id"]),
        "channel_id": str(doc["channel_id"]) if doc.get("channel_id") else None,
        "message_id": str(doc["message_id"]) if doc.get("message_id") else None,
        "doc_id": str(doc["doc_id"]) if doc.get("doc_id") else None,
        "uploaded_by": str(doc["uploaded_by"]),
        "uploader_name": doc.get("uploader_name") or "User",
        "filename": doc["filename"],
        "content_type": doc["content_type"],
        "size_bytes": int(doc.get("size_bytes") or 0),
        "gridfs_id": str(doc["gridfs_id"]),
        "page_count": doc.get("page_count"),
        "chunk_count": int(doc.get("chunk_count") or 0),
        "index_status": doc.get("index_status") or "pending",
        "index_error": doc.get("index_error"),
        "created_at": _format_iso(doc.get("created_at")),
    }


def _verify_channel_access(db, workspace_id: str, channel_id: str, user_id: str) -> dict:
    try:
        channel_oid = ObjectId(channel_id)
    except InvalidId:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Channel not found",
        )

    channel = db["channels"].find_one({"_id": channel_oid, "workspace_id": workspace_id})
    if not channel:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Channel not found",
        )

    if not is_channel_visible_to_user(channel, user_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this channel",
        )
    return channel


def _get_file_for_member(db, workspace_id: str, file_id: str, user_id: str) -> tuple[ObjectId, dict, dict]:
    workspace = _get_workspace_for_member(db, workspace_id, user_id)
    try:
        file_oid = ObjectId(file_id)
    except InvalidId:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="File not found",
        )

    file_doc = db["workspace_files"].find_one({"_id": file_oid, "workspace_id": workspace_id})
    if not file_doc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="File not found",
        )

    if file_doc.get("channel_id"):
        _verify_channel_access(db, workspace_id, str(file_doc["channel_id"]), user_id)

    return file_oid, file_doc, workspace


def _check_upload_scope_sync(
    workspace_id: str,
    channel_id: str | None,
    doc_id: str | None,
    user_id: str,
) -> dict | None:
    db = get_database()
    _get_workspace_for_member(db, workspace_id, user_id)
    channel = (
        _verify_channel_access(db, workspace_id, channel_id, user_id)
        if channel_id
        else None
    )
    if doc_id:
        if not ObjectId.is_valid(doc_id):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Doc not found",
            )
        doc = db["docs"].find_one({"_id": ObjectId(doc_id), "workspace_id": workspace_id})
        if not doc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Doc not found",
            )
    return channel


def _persist_and_index_upload_sync(
    *,
    workspace_id: str,
    channel_id: str | None,
    channel_name: str | None,
    doc_id: str | None,
    current_user: dict,
    data: bytes,
    filename: str,
    ext: str,
    content_type: str,
    post_message: bool,
    caption: str,
) -> tuple[dict, dict | None]:
    db = get_database()
    now = datetime.now(timezone.utc)

    gridfs_id = save_to_gridfs(db, data, filename, content_type)
    file_doc = {
        "workspace_id": str(workspace_id),
        "channel_id": str(channel_id) if channel_id else None,
        "message_id": None,
        "doc_id": str(doc_id) if doc_id else None,
        "uploaded_by": str(current_user["id"]),
        "uploader_name": current_user["name"],
        "filename": filename,
        "content_type": content_type,
        "size_bytes": len(data),
        "gridfs_id": gridfs_id,
        "page_count": None,
        "chunk_count": 0,
        "index_status": "pending",
        "index_error": None,
        "created_at": now,
    }
    insert_res = db["workspace_files"].insert_one(file_doc)
    file_oid = insert_res.inserted_id
    file_id_str = str(file_oid)

    extracted = extract_file_text(data, ext)
    chunks = chunk_extracted_pages(extracted["pages"])
    chunk_count, index_status, index_error = index_file_chunks_in_memory(
        workspace_id=workspace_id,
        file_id=file_id_str,
        filename=filename,
        channel_id=channel_id,
        doc_id=doc_id,
        chunks=chunks,
        parse_error=extracted.get("error"),
        db=db,
    )

    update_fields: dict = {
        "page_count": extracted.get("page_count"),
        "chunk_count": chunk_count,
        "index_status": index_status,
        "index_error": index_error,
    }

    serialized_message = None
    if post_message and channel_id:
        caption_text = (caption or "").strip()
        msg_content = caption_text or f"Shared file: {filename}"
        attachment = {
            "file_id": file_id_str,
            "filename": filename,
            "content_type": content_type,
            "size_bytes": len(data),
            "page_count": extracted.get("page_count"),
            "index_status": index_status,
            "deleted": False,
        }
        msg_doc = {
            "channel_id": str(channel_id),
            "sender_id": str(current_user["id"]),
            "sender_name": current_user["name"],
            "content": msg_content,
            "type": "text",
            "is_ai": False,
            "attachments": [attachment],
            "reactions": [],
            "created_at": now,
        }
        msg_res = db["messages"].insert_one(msg_doc)
        msg_doc["_id"] = msg_res.inserted_id
        serialized_message = serialize_message(msg_doc)
        update_fields["message_id"] = str(msg_res.inserted_id)

        if caption_text:
            resolved_ch_name = channel_name or str(channel_id)
            upsert_memory_chunk(
                workspace_id,
                "message",
                serialized_message["_id"],
                f"#{resolved_ch_name}",
                f"{current_user['name']}: {caption_text}",
                {
                    "channel_id": str(channel_id),
                    "channel_name": resolved_ch_name,
                    "sender_id": str(current_user["id"]),
                    "sender_name": current_user["name"],
                },
            )

    updated_file_doc = db["workspace_files"].find_one_and_update(
        {"_id": file_oid},
        {"$set": update_fields},
        return_document=ReturnDocument.AFTER,
    )
    return serialize_workspace_file(updated_file_doc), serialized_message


def _list_files_sync(
    workspace_id: str,
    user_id: str,
    channel_id: str | None,
    doc_id: str | None,
    search: str | None,
) -> dict:
    db = get_database()
    _get_workspace_for_member(db, workspace_id, user_id)

    query: dict = {"workspace_id": workspace_id}
    if channel_id:
        _verify_channel_access(db, workspace_id, channel_id, user_id)
        query["channel_id"] = channel_id
    else:
        allowed_channel_ids = _get_allowed_channel_ids(db, workspace_id, user_id)
        query["$or"] = [
            {"channel_id": None},
            {"channel_id": {"$exists": False}},
            {"channel_id": {"$in": allowed_channel_ids}},
        ]

    if doc_id:
        query["doc_id"] = doc_id

    cleaned_search = (search or "").strip()
    if cleaned_search:
        query["filename"] = {"$regex": re.escape(cleaned_search), "$options": "i"}

    docs = list(db["workspace_files"].find(query).sort("created_at", -1))
    return {"files": [serialize_workspace_file(doc) for doc in docs]}


def _load_file_for_download_sync(
    workspace_id: str,
    file_id: str,
    user_id: str,
):
    db = get_database()
    _, file_doc, _ = _get_file_for_member(db, workspace_id, file_id, user_id)
    try:
        grid_out = get_from_gridfs(db, str(file_doc.get("gridfs_id") or ""))
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Stored file binary not found",
        )
    return file_doc, grid_out


def _reindex_file_sync(workspace_id: str, file_id: str, user_id: str) -> dict:
    db = get_database()
    file_oid, file_doc, workspace = _get_file_for_member(db, workspace_id, file_id, user_id)

    role = resolve_member_role(workspace, user_id)
    is_uploader = str(file_doc.get("uploaded_by")) == str(user_id)
    if not is_uploader and role not in ("owner", "admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the uploader or a workspace owner/admin can reindex this file.",
        )

    delete_memory_chunk("file", str(file_oid))
    try:
        grid_out = get_from_gridfs(db, str(file_doc.get("gridfs_id") or ""))
        raw_bytes = grid_out.read()
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Stored file binary not found",
        )

    filename = file_doc["filename"]
    ext = Path(filename).suffix.lower()
    extracted = extract_file_text(raw_bytes, ext)
    chunks = chunk_extracted_pages(extracted["pages"])
    chunk_count, index_status, index_error = index_file_chunks_in_memory(
        workspace_id=workspace_id,
        file_id=str(file_oid),
        filename=filename,
        channel_id=file_doc.get("channel_id"),
        doc_id=file_doc.get("doc_id"),
        chunks=chunks,
        parse_error=extracted.get("error"),
        db=db,
    )

    updated = db["workspace_files"].find_one_and_update(
        {"_id": file_oid},
        {
            "$set": {
                "page_count": extracted.get("page_count"),
                "chunk_count": chunk_count,
                "index_status": index_status,
                "index_error": index_error,
            }
        },
        return_document=ReturnDocument.AFTER,
    )
    if file_doc.get("message_id"):
        db["messages"].update_many(
            {"attachments.file_id": str(file_oid)},
            {"$set": {"attachments.$.index_status": index_status}},
        )
    return serialize_workspace_file(updated)


def _delete_file_sync(workspace_id: str, file_id: str, user_id: str) -> str | None:
    db = get_database()
    file_oid, file_doc, workspace = _get_file_for_member(db, workspace_id, file_id, user_id)

    role = resolve_member_role(workspace, user_id)
    is_uploader = str(file_doc.get("uploaded_by")) == str(user_id)
    if not is_uploader and role not in ("owner", "admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the uploader or a workspace owner/admin can delete this file.",
        )

    delete_from_gridfs(db, str(file_doc.get("gridfs_id") or ""))
    delete_memory_chunk("file", str(file_oid))
    db["workspace_files"].delete_one({"_id": file_oid})
    db["messages"].update_many(
        {"attachments.file_id": str(file_oid)},
        {"$set": {"attachments.$.deleted": True}},
    )
    return str(file_doc["channel_id"]) if file_doc.get("channel_id") else None


@router.post("/{workspace_id}/files", status_code=status.HTTP_201_CREATED)
async def upload_workspace_file(
    workspace_id: str,
    request: Request,
    file: UploadFile = File(...),
    channel_id: str | None = Form(default=None),
    doc_id: str | None = Form(default=None),
    post_message: bool = Form(default=False),
    caption: str = Form(default=""),
    current_user: dict = Depends(get_current_user),
):
    """Upload a PDF/text/markdown/csv/json file to GridFS, extract text, and index for RAG."""
    clean_channel_id = (channel_id or "").strip() or None
    clean_doc_id = (doc_id or "").strip() or None

    try:
        channel = await asyncio.to_thread(
            _check_upload_scope_sync,
            workspace_id,
            clean_channel_id,
            clean_doc_id,
            current_user["id"],
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    data, filename, ext, content_type = await read_validated_upload(file)

    try:
        serialized_file, serialized_message = await asyncio.to_thread(
            _persist_and_index_upload_sync,
            workspace_id=workspace_id,
            channel_id=clean_channel_id,
            channel_name=(channel or {}).get("name"),
            doc_id=clean_doc_id,
            current_user=current_user,
            data=data,
            filename=filename,
            ext=ext,
            content_type=content_type,
            post_message=post_message,
            caption=caption,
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
    if sio_server is not None:
        if serialized_message and clean_channel_id:
            await sio_server.emit("new_message", serialized_message, room=clean_channel_id)

        target_room = clean_channel_id or workspace_room(workspace_id)
        await sio_server.emit(
            "file:uploaded",
            {
                "workspace_id": workspace_id,
                "channel_id": clean_channel_id,
                "file": serialized_file,
            },
            room=target_room,
        )

    return {
        "file": serialized_file,
        "message": serialized_message,
    }


@router.get("/{workspace_id}/files")
async def list_workspace_files(
    workspace_id: str,
    channel_id: str | None = Query(default=None),
    doc_id: str | None = Query(default=None),
    search: str | None = Query(default=None),
    current_user: dict = Depends(get_current_user),
):
    """List files visible to the current user inside the workspace."""
    clean_channel_id = (channel_id or "").strip() or None
    clean_doc_id = (doc_id or "").strip() or None
    try:
        return await asyncio.to_thread(
            _list_files_sync,
            workspace_id,
            current_user["id"],
            clean_channel_id,
            clean_doc_id,
            search,
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.get("/{workspace_id}/files/{file_id}/download")
async def download_workspace_file(
    workspace_id: str,
    file_id: str,
    inline: bool = Query(default=False),
    current_user: dict = Depends(get_current_user),
):
    """Stream an uploaded file from GridFS with safe headers."""
    try:
        file_doc, grid_out = await asyncio.to_thread(
            _load_file_for_download_sync,
            workspace_id,
            file_id,
            current_user["id"],
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    content_type = file_doc.get("content_type") or "application/octet-stream"
    filename = file_doc.get("filename") or "download"
    allow_inline = inline and content_type in ("application/pdf", "text/plain")
    disposition_type = "inline" if allow_inline else "attachment"
    encoded_name = quote(filename)
    headers = {
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": f"{disposition_type}; filename*=UTF-8''{encoded_name}",
    }

    def _stream_gridfs():
        try:
            while True:
                chunk = grid_out.read(65536)
                if not chunk:
                    break
                yield chunk
        finally:
            grid_out.close()

    return StreamingResponse(_stream_gridfs(), media_type=content_type, headers=headers)


@router.post("/{workspace_id}/files/{file_id}/reindex")
async def reindex_workspace_file(
    workspace_id: str,
    file_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Re-extract text from GridFS and re-index memory_chunks for a file."""
    try:
        return await asyncio.to_thread(
            _reindex_file_sync,
            workspace_id,
            file_id,
            current_user["id"],
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )


@router.delete("/{workspace_id}/files/{file_id}")
async def delete_workspace_file(
    workspace_id: str,
    file_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Delete a file from GridFS, memory_chunks, and workspace_files."""
    try:
        channel_id = await asyncio.to_thread(
            _delete_file_sync,
            workspace_id,
            file_id,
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
    if sio_server is not None:
        target_room = channel_id or workspace_room(workspace_id)
        await sio_server.emit(
            "file:deleted",
            {
                "workspace_id": workspace_id,
                "channel_id": channel_id,
                "file_id": str(file_id),
            },
            room=target_room,
        )

    return {"deleted": True, "id": str(file_id)}
