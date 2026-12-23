import asyncio
from datetime import datetime, timezone
from typing import Literal

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from pymongo.errors import PyMongoError

from app.ai.copilot import extract_action_items, generate_copilot_text
from app.ai.memory import extract_text_from_blocks, search_memory_chunks
from app.db import get_database
from app.routes.auth import get_current_user
from app.routes.memory import _get_allowed_channel_ids
from app.routes.messages import serialize_message
from app.routes.workspaces import _get_workspace_for_member

DocAssistAction = Literal["summarize", "improve", "expand", "continue", "custom"]
CopilotCommand = Literal["summarize", "ask"]
ExtractSourceType = Literal["channel", "doc", "text"]

router = APIRouter(prefix="/api/workspaces", tags=["copilot"])

DOC_ASSIST_SYSTEM = (
    "You are TeamX AI, an expert technical writer and collaborative document assistant. "
    "Respond directly with the requested Markdown or prose output without unnecessary preamble."
)

DOC_ACTION_PROMPTS: dict[str, str] = {
    "summarize": (
        "Create a concise, well-structured bullet-point summary capturing the key takeaways "
        "from the following text."
    ),
    "improve": (
        "Fix grammar, clarity, flow, and tone while preserving the original meaning and "
        "Markdown formatting. Return only the improved text."
    ),
    "expand": (
        "Elaborate on the target text or outline with concrete, structured details and clear "
        "supporting points."
    ),
    "continue": (
        "Naturally continue writing the next 1 to 2 paragraphs, matching the existing document's "
        "voice, style, and context. Return only the continuation."
    ),
}


class DocAssistRequest(BaseModel):
    action: DocAssistAction
    content: str = ""
    selection: str | None = None
    instruction: str | None = None
    doc_title: str | None = None


class ChannelCopilotRequest(BaseModel):
    command: CopilotCommand
    prompt: str | None = None


class ExtractTasksRequest(BaseModel):
    source_type: ExtractSourceType
    source_id: str | None = None
    content: str | None = None
    limit: int = Field(default=40, ge=1, le=200)


def _build_doc_assist_prompt(
    action: str,
    content_text: str,
    selection_text: str,
    instruction_text: str,
    doc_title: str | None,
) -> str:
    sections: list[str] = []
    if doc_title and doc_title.strip():
        sections.append(f"Document Title: {doc_title.strip()}")

    if action == "custom":
        sections.append(f"User Instruction: {instruction_text}")
    else:
        sections.append(f"Task: {DOC_ACTION_PROMPTS[action]}")

    if selection_text:
        sections.append(f"Target Selection:\n{selection_text}")
        if content_text and content_text != selection_text:
            sections.append(f"Surrounding Document Context:\n{content_text[:6000]}")
    elif content_text:
        sections.append(f"Document Content:\n{content_text[:8000]}")

    return "\n\n".join(sections)


def _load_channel_and_messages(
    workspace_id: str,
    channel_id: str,
    user_id: str,
    limit: int = 35,
) -> tuple[dict, list[dict], list[str]]:
    """Validate workspace/channel access and return (channel, recent_messages, allowed_channel_ids)."""
    try:
        channel_oid = ObjectId(channel_id)
    except InvalidId:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Channel not found",
        )

    db = get_database()
    _get_workspace_for_member(db, workspace_id, user_id)

    channel = db["channels"].find_one({"_id": channel_oid, "workspace_id": workspace_id})
    if not channel:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Channel not found",
        )

    allowed_channel_ids = _get_allowed_channel_ids(db, workspace_id, user_id)
    if channel_id not in allowed_channel_ids:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this channel",
        )

    cursor = (
        db["messages"]
        .find({"channel_id": channel_id})
        .sort("created_at", -1)
        .limit(limit)
    )
    recent_messages = list(cursor)
    recent_messages.reverse()
    return channel, recent_messages, allowed_channel_ids


def _get_workspace_member_names(db, workspace: dict) -> list[str]:
    member_oids: list[ObjectId] = []
    for m in workspace.get("members", []):
        uid = m.get("user_id") if isinstance(m, dict) else None
        if uid and ObjectId.is_valid(uid):
            member_oids.append(ObjectId(uid))

    if not member_oids:
        return []

    users = db["users"].find({"_id": {"$in": member_oids}}, {"name": 1})
    return [u["name"].strip() for u in users if isinstance(u.get("name"), str) and u["name"].strip()]


def _load_extract_source(
    workspace_id: str,
    source_type: str,
    source_id: str | None,
    content_override: str | None,
    limit: int,
    user_id: str,
) -> tuple[str, str, list[str]]:
    """Resolve extraction source text, label, and workspace member names."""
    db = get_database()
    workspace = _get_workspace_for_member(db, workspace_id, user_id)
    member_names = _get_workspace_member_names(db, workspace)

    if source_type == "channel":
        if not source_id or not source_id.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="source_id is required when source_type is 'channel'",
            )
        channel, recent_messages, _ = _load_channel_and_messages(
            workspace_id,
            source_id.strip(),
            user_id,
            limit=limit,
        )
        channel_name = channel.get("name") or source_id.strip()
        lines = [
            f"{msg.get('sender_name') or 'User'}: {(msg.get('content') or '').strip()}"
            for msg in recent_messages
            if (msg.get("content") or "").strip()
        ]
        return "\n".join(lines), f"#{channel_name}", member_names

    if source_type == "doc":
        if not source_id or not source_id.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="source_id is required when source_type is 'doc'",
            )
        try:
            doc_oid = ObjectId(source_id.strip())
        except InvalidId:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Document not found",
            )
        doc = db["docs"].find_one({"_id": doc_oid, "workspace_id": workspace_id})
        if not doc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Document not found",
            )
        doc_title = doc.get("title") or "Untitled Doc"
        override = (content_override or "").strip()
        body = override if override else extract_text_from_blocks(doc.get("blocks", []))
        return body.strip(), doc_title, member_names

    # source_type == "text"
    cleaned_text = (content_override or "").strip()
    if not cleaned_text:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="content is required when source_type is 'text'",
        )
    return cleaned_text, "Selected Text", member_names


def _save_ai_channel_message(channel_id: str, content: str) -> dict:
    db = get_database()
    message_doc = {
        "channel_id": channel_id,
        "sender_id": "teamx-ai",
        "sender_name": "TeamX AI",
        "content": content,
        "type": "text",
        "is_ai": True,
        "created_at": datetime.now(timezone.utc),
    }
    result = db["messages"].insert_one(message_doc)
    message_doc["_id"] = result.inserted_id
    return serialize_message(message_doc)


@router.post("/{workspace_id}/ai/doc-assist")
async def doc_assist(
    workspace_id: str,
    payload: DocAssistRequest,
    current_user: dict = Depends(get_current_user),
):
    """Run an AI writing assistant action on a document or text selection."""
    selection_text = (payload.selection or "").strip()
    content_text = (payload.content or "").strip()
    instruction_text = (payload.instruction or "").strip()

    if payload.action == "custom":
        if not instruction_text:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Instruction is required for custom doc assist",
            )
    elif not selection_text and not content_text:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Document content or selection cannot be empty",
        )

    try:
        db = get_database()
        _get_workspace_for_member(db, workspace_id, current_user["id"])
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    prompt = _build_doc_assist_prompt(
        payload.action,
        content_text,
        selection_text,
        instruction_text,
        payload.doc_title,
    )

    try:
        generated_text = await asyncio.to_thread(
            generate_copilot_text,
            prompt,
            DOC_ASSIST_SYSTEM,
        )
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        )

    return {
        "result": generated_text,
        "action": payload.action,
    }


@router.post("/{workspace_id}/channels/{channel_id}/copilot")
async def channel_copilot(
    workspace_id: str,
    channel_id: str,
    payload: ChannelCopilotRequest,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Summarize recent channel chat or answer a question grounded in channel + workspace memory."""
    prompt_text = (payload.prompt or "").strip()
    if payload.command == "ask" and not prompt_text:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Prompt is required for 'ask' command",
        )

    try:
        channel, recent_messages, allowed_channel_ids = await asyncio.to_thread(
            _load_channel_and_messages,
            workspace_id,
            channel_id,
            current_user["id"],
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    channel_name = channel.get("name") or channel_id
    transcript_lines = [
        f"{msg.get('sender_name') or 'User'}: {msg.get('content') or ''}"
        for msg in recent_messages
        if (msg.get("content") or "").strip()
    ]
    transcript = "\n".join(transcript_lines)

    if payload.command == "summarize":
        if not transcript:
            ai_reply = f"There are no recent messages in #{channel_name} yet to summarize."
        else:
            summarize_prompt = (
                f"Summarize the recent conversation in #{channel_name}.\n"
                "Format the response cleanly with these exact Markdown section headings:\n"
                "**Key Points**\n"
                "**Decisions**\n"
                "**Open Questions**\n\n"
                "Keep each section concise and factual based strictly on the transcript. "
                "If a section has nothing explicit in the transcript, state 'None noted.'\n\n"
                f"Recent Messages:\n{transcript}"
            )
            try:
                ai_reply = await asyncio.to_thread(
                    generate_copilot_text,
                    summarize_prompt,
                    "You are TeamX AI, a crisp channel summarizer.",
                )
            except RuntimeError as exc:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail=str(exc),
                )
    else:
        memory_chunks = await asyncio.to_thread(
            search_memory_chunks,
            workspace_id,
            prompt_text,
            allowed_channel_ids,
            4,
        )
        memory_snippets = "\n\n".join(
            f"[{idx}] ({chunk.get('source_type', 'source')}) {chunk.get('title') or 'Untitled'}\n{chunk.get('text') or ''}"
            for idx, chunk in enumerate(memory_chunks, start=1)
        )

        ask_prompt_parts = [
            f"Answer the user's question in #{channel_name} concisely and accurately using "
            "the recent channel transcript and relevant workspace memory below. "
            "If the context does not fully answer the question, state what is missing.",
            f"Recent Channel Messages (#{channel_name}):\n{transcript or '(No recent messages)'}",
        ]
        if memory_snippets:
            ask_prompt_parts.append(f"Workspace Memory Snippets:\n{memory_snippets}")
        ask_prompt_parts.append(f"Question: {prompt_text}")

        try:
            ai_reply = await asyncio.to_thread(
                generate_copilot_text,
                "\n\n".join(ask_prompt_parts),
                "You are TeamX AI, a helpful and grounded team copilot.",
            )
        except RuntimeError as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=str(exc),
            )

    try:
        saved_message = await asyncio.to_thread(
            _save_ai_channel_message,
            channel_id,
            ai_reply,
        )
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    sio = getattr(request.app.state, "sio", None)
    if sio is not None:
        await sio.emit("new_message", saved_message, room=channel_id)

    return saved_message


@router.post("/{workspace_id}/ai/extract-tasks")
async def extract_tasks(
    workspace_id: str,
    payload: ExtractTasksRequest,
    current_user: dict = Depends(get_current_user),
):
    """Extract structured actionable tasks from a channel, doc, or raw text."""
    try:
        source_text, source_label, member_names = await asyncio.to_thread(
            _load_extract_source,
            workspace_id,
            payload.source_type,
            payload.source_id,
            payload.content,
            payload.limit,
            current_user["id"],
        )
    except HTTPException:
        raise
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    if not source_text:
        return {
            "tasks": [],
            "source_type": payload.source_type,
            "source_id": payload.source_id,
            "source_label": source_label,
        }

    try:
        extracted_tasks = await asyncio.to_thread(
            extract_action_items,
            source_text,
            source_label,
            member_names,
        )
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        )

    return {
        "tasks": extracted_tasks,
        "source_type": payload.source_type,
        "source_id": payload.source_id,
        "source_label": source_label,
    }
