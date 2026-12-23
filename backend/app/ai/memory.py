from datetime import datetime, timezone
import logging
import math
import os
import traceback
from typing import Any

from dotenv import load_dotenv
from google import genai

from app.db import get_database

load_dotenv()

logger = logging.getLogger(__name__)

EMBEDDING_MODEL = "gemini-embedding-001"
DEFAULT_FLASH_MODEL = "gemini-3.5-flash-lite"
FALLBACK_FLASH_MODELS = ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.8-flash"]
MIN_INDEXABLE_TEXT_LEN = 5
SIMILARITY_THRESHOLD = 0.30
FALLBACK_EMPTY_ANSWER = "I couldn't find relevant context in this workspace for that question yet."

_client: genai.Client | None = None
_client_api_key: str | None = None
_missing_key_warned = False
_CACHED_FLASH_MODEL: str | None = DEFAULT_FLASH_MODEL


def _get_genai_client() -> genai.Client | None:
    """Lazily initialize and return the Google GenAI client when GEMINI_API_KEY is configured."""
    global _client, _client_api_key, _missing_key_warned, _CACHED_FLASH_MODEL

    api_key = (os.getenv("GEMINI_API_KEY") or "").strip()
    if not api_key or api_key == "your_gemini_api_key_here":
        if not _missing_key_warned:
            logger.warning("GEMINI_API_KEY is not configured; skipping Team Memory indexing.")
            _missing_key_warned = True
        return None

    if _client is None or _client_api_key != api_key:
        _client = genai.Client(api_key=api_key)
        _client_api_key = api_key
        _CACHED_FLASH_MODEL = DEFAULT_FLASH_MODEL
        _missing_key_warned = False

    return _client


def generate_embedding(text: str) -> list[float] | None:
    """Generate an embedding vector for text using Gemini embeddings."""
    cleaned = (text or "").strip()
    if not cleaned:
        return None

    client = _get_genai_client()
    if client is None:
        return None

    try:
        response = client.models.embed_content(
            model=EMBEDDING_MODEL,
            contents=cleaned,
        )
        embeddings = getattr(response, "embeddings", None)
        if not embeddings:
            return None
        values = getattr(embeddings[0], "values", None)
        if not values:
            return None
        return [float(v) for v in values]
    except Exception as exc:
        logger.warning("Failed to generate embedding: %s", exc)
        return None


def _extract_inline_text(node: Any) -> str:
    """Recursively extract inline text from BlockNote content nodes."""
    if isinstance(node, str):
        return node
    if isinstance(node, list):
        return "".join(_extract_inline_text(item) for item in node)
    if isinstance(node, dict):
        if isinstance(node.get("text"), str):
            return node["text"]
        if "content" in node:
            return _extract_inline_text(node["content"])
        if isinstance(node.get("rows"), list):
            row_texts: list[str] = []
            for row in node["rows"]:
                if isinstance(row, dict) and isinstance(row.get("cells"), list):
                    cell_texts = [
                        _extract_inline_text(cell).strip()
                        for cell in row["cells"]
                    ]
                    joined = " | ".join(c for c in cell_texts if c)
                    if joined:
                        row_texts.append(joined)
            return "\n".join(row_texts)
    return ""


def extract_text_from_blocks(blocks: list) -> str:
    """Recursively extract readable plain text from BlockNote JSON blocks."""
    if not isinstance(blocks, list):
        return ""

    lines: list[str] = []
    for block in blocks:
        if not isinstance(block, dict):
            continue

        block_text = _extract_inline_text(block.get("content")).strip()
        if block_text:
            lines.append(block_text)

        children = block.get("children")
        if isinstance(children, list) and children:
            child_text = extract_text_from_blocks(children).strip()
            if child_text:
                lines.append(child_text)

    return "\n".join(lines)


def upsert_memory_chunk(
    workspace_id: str,
    source_type: str,
    source_id: str,
    title: str,
    text: str,
    metadata: dict | None = None,
) -> bool:
    """Embed and upsert a Team Memory chunk into MongoDB, failing gracefully on errors."""
    try:
        if not workspace_id or not source_type or not source_id:
            return False

        cleaned_text = (text or "").strip()
        if len(cleaned_text) < MIN_INDEXABLE_TEXT_LEN:
            return False

        embedding = generate_embedding(cleaned_text)
        if not embedding:
            return False

        db = get_database()
        db["memory_chunks"].update_one(
            {
                "workspace_id": workspace_id,
                "source_type": source_type,
                "source_id": source_id,
            },
            {
                "$set": {
                    "workspace_id": workspace_id,
                    "source_type": source_type,
                    "source_id": source_id,
                    "title": title or "",
                    "text": cleaned_text,
                    "embedding": embedding,
                    "metadata": metadata or {},
                    "updated_at": datetime.now(timezone.utc),
                }
            },
            upsert=True,
        )
        return True
    except Exception as exc:
        logger.warning(
            "Failed to upsert memory chunk (%s:%s): %s",
            source_type,
            source_id,
            exc,
        )
        return False


def delete_memory_chunk(source_type: str, source_id: str) -> None:
    """Delete indexed memory chunks for a removed doc, task, or file."""
    try:
        if not source_type or not source_id:
            return
        db = get_database()
        db["memory_chunks"].delete_many(
            {
                "source_type": source_type,
                "source_id": source_id,
            }
        )
    except Exception as exc:
        logger.warning(
            "Failed to delete memory chunk (%s:%s): %s",
            source_type,
            source_id,
            exc,
        )


def index_file_chunks_in_memory(
    workspace_id: str,
    file_id: str,
    filename: str,
    channel_id: str | None,
    doc_id: str | None,
    chunks: list[dict],
    parse_error: str | None = None,
    db=None,
) -> tuple[int, str, str | None]:
    """Index extracted file chunks into memory_chunks, failing gracefully on errors."""
    try:
        database = db if db is not None else get_database()
        file_id_str = str(file_id)

        database["memory_chunks"].delete_many(
            {
                "workspace_id": workspace_id,
                "source_type": "file",
                "source_id": file_id_str,
            }
        )

        if parse_error:
            return 0, "failed", parse_error

        valid_chunks = [
            chunk
            for chunk in (chunks or [])
            if len((chunk.get("text") or "").strip()) >= MIN_INDEXABLE_TEXT_LEN
        ]
        if not valid_chunks:
            return 0, "no_text", None

        if _get_genai_client() is None:
            return 0, "failed", "GEMINI_API_KEY is not configured."

        now = datetime.now(timezone.utc)
        indexed_count = 0

        for idx, chunk in enumerate(valid_chunks):
            chunk_text_val = chunk["text"].strip()
            embedding = generate_embedding(chunk_text_val)
            if not embedding:
                if indexed_count == 0:
                    return 0, "failed", "Embedding generation failed."
                continue

            database["memory_chunks"].update_one(
                {
                    "workspace_id": workspace_id,
                    "source_type": "file",
                    "source_id": file_id_str,
                    "chunk_index": idx,
                },
                {
                    "$set": {
                        "workspace_id": workspace_id,
                        "source_type": "file",
                        "source_id": file_id_str,
                        "chunk_index": idx,
                        "title": filename,
                        "text": chunk_text_val,
                        "embedding": embedding,
                        "metadata": {
                            "file_id": file_id_str,
                            "filename": filename,
                            "channel_id": str(channel_id) if channel_id else None,
                            "doc_id": str(doc_id) if doc_id else None,
                            "page": chunk.get("page"),
                        },
                        "updated_at": now,
                    }
                },
                upsert=True,
            )
            indexed_count += 1

        if indexed_count == 0:
            return 0, "failed", "Embedding generation failed."
        return indexed_count, "indexed", None
    except Exception as exc:
        logger.warning("Failed to index file %s: %s", file_id, exc)
        return 0, "failed", f"Indexing failed ({type(exc).__name__})."


def cosine_similarity(vec_a: list[float], vec_b: list[float]) -> float:
    """Compute cosine similarity between two numeric vectors."""
    if not vec_a or not vec_b or len(vec_a) != len(vec_b):
        return 0.0

    dot = sum(a * b for a, b in zip(vec_a, vec_b))
    norm_a = math.sqrt(sum(a * a for a in vec_a))
    norm_b = math.sqrt(sum(b * b for b in vec_b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


def _format_updated_at(value: Any) -> Any:
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.isoformat()
    return value


def format_memory_sources(chunks: list[dict]) -> list[dict]:
    """Format retrieved memory chunks into numbered source citations."""
    sources: list[dict] = []
    for index, chunk in enumerate(chunks, start=1):
        text = chunk.get("text") or ""
        sources.append(
            {
                "index": index,
                "source_type": chunk.get("source_type"),
                "source_id": chunk.get("source_id"),
                "title": chunk.get("title") or "",
                "snippet": text[:220],
                "score": round(float(chunk.get("score", 0.0)), 3),
                "metadata": chunk.get("metadata") or {},
            }
        )
    return sources


def search_memory_chunks(
    workspace_id: str,
    query: str,
    allowed_channel_ids: list[str],
    top_k: int = 6,
) -> list[dict]:
    """Retrieve the top semantically matching workspace memory chunks visible to the user."""
    query_embedding = generate_embedding(query)
    if not query_embedding:
        return []

    db = get_database()
    allowed_channel_set = {str(cid) for cid in (allowed_channel_ids or []) if cid}
    allowed_list = list(allowed_channel_set)

    mongo_filter = {
        "workspace_id": workspace_id,
        "embedding": {"$exists": True, "$ne": None},
        "$or": [
            {"source_type": {"$nin": ["message", "file"]}},
            {"source_type": "message", "metadata.channel_id": {"$in": allowed_list}},
            {
                "source_type": "file",
                "$or": [
                    {"metadata.channel_id": None},
                    {"metadata.channel_id": {"$exists": False}},
                    {"metadata.channel_id": {"$in": allowed_list}},
                ],
            },
        ],
    }

    scored: list[dict] = []
    for doc in db["memory_chunks"].find(mongo_filter):
        source_type = doc.get("source_type")
        metadata = doc.get("metadata") or {}
        raw_channel_id = metadata.get("channel_id")

        # Strict defense-in-depth post-filter for channel-scoped messages and files
        if source_type == "message":
            if not raw_channel_id or str(raw_channel_id) not in allowed_channel_set:
                continue
        elif source_type == "file":
            if raw_channel_id is not None and str(raw_channel_id).strip() != "":
                if str(raw_channel_id) not in allowed_channel_set:
                    continue

        chunk_embedding = doc.get("embedding")
        if not isinstance(chunk_embedding, list):
            continue
        score = cosine_similarity(query_embedding, chunk_embedding)
        scored.append(
            {
                "source_type": source_type,
                "source_id": doc.get("source_id"),
                "title": doc.get("title") or "",
                "text": doc.get("text") or "",
                "metadata": metadata,
                "score": score,
                "updated_at": _format_updated_at(doc.get("updated_at")),
            }
        )

    scored.sort(key=lambda item: item["score"], reverse=True)
    if not scored:
        return []

    strong_matches = [item for item in scored if item["score"] >= SIMILARITY_THRESHOLD]
    if strong_matches:
        return strong_matches[:top_k]
    return scored[: min(3, top_k)]


def _list_remaining_flash_models(client: genai.Client, tried_models: set[str]) -> list[str]:
    """Return available Flash models from client.models.list(), excluding legacy/non-text models."""
    excluded_substrings = ("2.5", "2.0", "1.5", "embedding", "audio", "image", "tts")
    candidates: list[str] = []

    try:
        for model in client.models.list():
            raw_name = str(getattr(model, "name", "") or "").strip()
            if not raw_name:
                continue
            normalized = raw_name.removeprefix("models/")
            lower_name = normalized.lower()
            if "flash" not in lower_name:
                continue
            if any(bad in lower_name for bad in excluded_substrings):
                continue
            if normalized in tried_models or raw_name in tried_models:
                continue

            actions = (
                getattr(model, "supported_actions", None)
                or getattr(model, "supported_generation_methods", None)
                or []
            )
            if any(str(action).lower() == "generatecontent" for action in actions):
                candidates.append(normalized)
    except Exception:
        logger.exception("Failed to list available Gemini models")
        traceback.print_exc()

    return candidates


def _try_generate_with_model(
    client: genai.Client,
    model_name: str,
    prompt: str,
) -> tuple[str | None, Exception | None]:
    """Attempt generate_content with a single model, logging exceptions on failure."""
    try:
        response = client.models.generate_content(
            model=model_name,
            contents=prompt,
        )
        answer_text = (getattr(response, "text", None) or "").strip()
        if answer_text:
            return answer_text, None
        logger.warning("Model %s returned an empty RAG response.", model_name)
        return None, ValueError(f"{model_name} returned an empty response")
    except Exception as exc:
        logger.exception("Failed to generate RAG answer with model %s", model_name)
        traceback.print_exc()
        return None, exc


def answer_workspace_query(
    workspace_id: str,
    query: str,
    allowed_channel_ids: list[str],
) -> dict:
    """Retrieve workspace memory chunks and synthesize a grounded answer with citations."""
    global _CACHED_FLASH_MODEL

    client = _get_genai_client()
    if client is None:
        return {"answer": FALLBACK_EMPTY_ANSWER, "sources": []}

    chunks = search_memory_chunks(workspace_id, query, allowed_channel_ids, top_k=6)
    if not chunks:
        return {"answer": FALLBACK_EMPTY_ANSWER, "sources": []}

    formatted_sources = format_memory_sources(chunks)

    context_blocks = []
    for idx, chunk in enumerate(chunks, start=1):
        source_label = chunk.get("source_type", "source")
        title = chunk.get("title") or "Untitled"
        text = chunk.get("text") or ""
        context_blocks.append(f"[{idx}] ({source_label}) {title}\n{text}")

    prompt = (
        "You are TeamX AI, an assistant answering questions about a team's workspace.\n"
        "Follow these rules strictly:\n"
        "1. Answer ONLY using the provided workspace context below. Do not invent or assume facts.\n"
        "2. Cite supporting sources inline using [1], [2], etc.\n"
        "3. Keep the answer concise, clear, and factual.\n"
        "4. If the provided context does not fully answer the question, explicitly state what is missing.\n\n"
        "Workspace Context:\n"
        + "\n\n".join(context_blocks)
        + f"\n\nQuestion: {query.strip()}"
    )

    tried_models: set[str] = set()
    last_err: Exception | None = None

    # 1. Try the cached primary model first
    if _CACHED_FLASH_MODEL:
        tried_models.add(_CACHED_FLASH_MODEL)
        answer_text, err = _try_generate_with_model(client, _CACHED_FLASH_MODEL, prompt)
        if answer_text:
            return {"answer": answer_text, "sources": formatted_sources}
        last_err = err
        _CACHED_FLASH_MODEL = None

    # 2. Try ordered fallback candidates
    for candidate in FALLBACK_FLASH_MODELS:
        if candidate in tried_models:
            continue
        tried_models.add(candidate)
        answer_text, err = _try_generate_with_model(client, candidate, prompt)
        if answer_text:
            _CACHED_FLASH_MODEL = candidate
            return {"answer": answer_text, "sources": formatted_sources}
        last_err = err

    # 3. Dynamically inspect models.list() excluding 2.5/2.0/1.5/non-text models
    for dynamic_model in _list_remaining_flash_models(client, tried_models):
        tried_models.add(dynamic_model)
        answer_text, err = _try_generate_with_model(client, dynamic_model, prompt)
        if answer_text:
            _CACHED_FLASH_MODEL = dynamic_model
            return {"answer": answer_text, "sources": formatted_sources}
        last_err = err

    err_detail = f"{type(last_err).__name__}: {last_err}" if last_err else "Unknown error"
    return {
        "answer": f"I found related workspace context below, but couldn't generate a summary ({err_detail}).",
        "sources": formatted_sources,
    }
