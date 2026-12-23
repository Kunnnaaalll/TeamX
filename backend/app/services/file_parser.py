import io
import logging
from pathlib import Path
import re

from bson import ObjectId
from fastapi import HTTPException, UploadFile, status
import gridfs
from pypdf import PdfReader

logger = logging.getLogger(__name__)

ALLOWED_EXTENSIONS = {".pdf", ".txt", ".md", ".csv", ".json"}
CONTENT_TYPE_BY_EXT = {
    ".pdf": "application/pdf",
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".csv": "text/csv",
    ".json": "application/json",
}

MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024  # 10 MB
MAX_EXTRACTED_CHARS = 200_000
CHUNK_SIZE_CHARS = 1000
CHUNK_OVERLAP_CHARS = 150
MAX_CHUNKS_PER_FILE = 60


def sanitize_filename(raw_name: str | None) -> tuple[str, str]:
    """Sanitize an uploaded filename, reject path traversal, and validate extension."""
    base = (raw_name or "").replace("\\", "/").split("/")[-1]
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", "", base).strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    if not cleaned:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid filename.",
        )

    ext = Path(cleaned).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported file type '{ext or 'none'}'. Allowed: .pdf, .txt, .md, .csv, .json.",
        )

    if len(cleaned) > 120:
        stem = cleaned[: -len(ext)] if len(ext) < 120 else "file"
        max_stem = max(1, 120 - len(ext))
        cleaned = f"{stem[:max_stem].rstrip()}{ext}"

    return cleaned, ext


async def read_validated_upload(upload_file: UploadFile) -> tuple[bytes, str, str, str]:
    """Stream-read an UploadFile enforcing extension, 10 MB cap, and PDF magic bytes."""
    filename, ext = sanitize_filename(upload_file.filename)
    chunks: list[bytes] = []
    total_size = 0

    while True:
        chunk = await upload_file.read(65536)
        if not chunk:
            break
        total_size += len(chunk)
        if total_size > MAX_FILE_SIZE_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="File exceeds the 10 MB maximum upload size.",
            )
        chunks.append(chunk)

    data = b"".join(chunks)
    if ext == ".pdf" and not data.startswith(b"%PDF-"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded .pdf file failed %PDF- signature verification.",
        )

    content_type = CONTENT_TYPE_BY_EXT[ext]
    return data, filename, ext, content_type


def normalize_extracted_text(text: str | None) -> str:
    """Collapse excessive whitespace cleanly while preserving paragraph breaks."""
    if not text:
        return ""
    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    normalized = re.sub(r"[ \t\f\v]+", " ", normalized)
    normalized = "\n".join(line.strip() for line in normalized.split("\n"))
    normalized = re.sub(r"\n{3,}", "\n\n", normalized)
    return normalized.strip()


def extract_file_text(data: bytes, ext: str) -> dict:
    """Extract normalized plain text and page metadata from supported file types."""
    if ext == ".pdf":
        try:
            reader = PdfReader(io.BytesIO(data))
            page_count = len(reader.pages)
            if getattr(reader, "is_encrypted", False):
                return {
                    "text": "",
                    "page_count": page_count,
                    "pages": [],
                    "error": "PDF is encrypted or password-protected.",
                }

            pages: list[dict] = []
            text_parts: list[str] = []
            remaining = MAX_EXTRACTED_CHARS

            for idx, page in enumerate(reader.pages, start=1):
                if remaining <= 0:
                    break
                raw_page_text = page.extract_text() or ""
                cleaned_page = normalize_extracted_text(raw_page_text)
                if not cleaned_page:
                    continue
                if len(cleaned_page) > remaining:
                    cleaned_page = cleaned_page[:remaining].rstrip()
                pages.append({"page": idx, "text": cleaned_page})
                text_parts.append(cleaned_page)
                remaining -= len(cleaned_page)

            return {
                "text": "\n\n".join(text_parts),
                "page_count": page_count,
                "pages": pages,
                "error": None,
            }
        except Exception as exc:
            logger.warning("PDF extraction error: %s", exc)
            return {
                "text": "",
                "page_count": None,
                "pages": [],
                "error": f"Unable to parse PDF ({type(exc).__name__}).",
            }

    try:
        decoded = data.decode("utf-8")
    except UnicodeDecodeError:
        decoded = data.decode("latin-1", errors="replace")

    cleaned = normalize_extracted_text(decoded)
    if len(cleaned) > MAX_EXTRACTED_CHARS:
        cleaned = cleaned[:MAX_EXTRACTED_CHARS].rstrip()

    pages = [{"page": None, "text": cleaned}] if cleaned else []
    return {
        "text": cleaned,
        "page_count": None,
        "pages": pages,
        "error": None,
    }


def chunk_extracted_pages(
    pages: list[dict],
    chunk_size: int = CHUNK_SIZE_CHARS,
    overlap: int = CHUNK_OVERLAP_CHARS,
    max_chunks: int = MAX_CHUNKS_PER_FILE,
) -> list[dict]:
    """Split extracted page text into overlapping chunks capped at max_chunks."""
    if not pages or chunk_size <= overlap:
        return []

    chunks: list[dict] = []
    step = chunk_size - overlap

    for entry in pages:
        page_text = (entry.get("text") or "").strip()
        if not page_text:
            continue
        page_num = entry.get("page")

        if len(page_text) <= chunk_size:
            chunks.append({"page": page_num, "text": page_text})
            if len(chunks) >= max_chunks:
                break
            continue

        start = 0
        text_len = len(page_text)
        while start < text_len:
            piece = page_text[start : start + chunk_size].strip()
            if piece:
                chunks.append({"page": page_num, "text": piece})
                if len(chunks) >= max_chunks:
                    return chunks
            if start + chunk_size >= text_len:
                break
            start += step

    return chunks


def save_to_gridfs(db, data: bytes, filename: str, content_type: str) -> str:
    """Persist binary bytes into MongoDB GridFS and return string file ID."""
    fs = gridfs.GridFS(db)
    gridfs_id = fs.put(data, filename=filename, content_type=content_type)
    return str(gridfs_id)


def get_from_gridfs(db, gridfs_id: str):
    """Retrieve a GridFS GridOut stream for gridfs_id."""
    if not ObjectId.is_valid(gridfs_id):
        raise FileNotFoundError("Invalid GridFS ID")
    fs = gridfs.GridFS(db)
    return fs.get(ObjectId(gridfs_id))


def delete_from_gridfs(db, gridfs_id: str) -> None:
    """Delete a GridFS file safely if present."""
    try:
        if gridfs_id and ObjectId.is_valid(gridfs_id):
            gridfs.GridFS(db).delete(ObjectId(gridfs_id))
    except Exception as exc:
        logger.warning("Failed to delete GridFS file %s: %s", gridfs_id, exc)
