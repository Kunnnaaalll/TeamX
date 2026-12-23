from datetime import datetime, timezone
import hashlib
from pathlib import Path
import re
from urllib.parse import urlparse
import uuid

from fastapi import HTTPException, UploadFile, status

BANNER_THEMES = (
    "obsidian-indigo",
    "midnight-emerald",
    "carbon-violet",
    "slate-amber",
    "deep-ocean",
    "graphite-mono",
)
DEFAULT_BANNER_THEME = "obsidian-indigo"

AVATAR_ACCENT_COLORS = (
    "indigo",
    "violet",
    "emerald",
    "sky",
    "amber",
    "rose",
)

AVATAR_MAX_BYTES = 2 * 1024 * 1024  # 2 MB
BANNER_MAX_BYTES = 3 * 1024 * 1024  # 3 MB

ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
DISALLOWED_IMAGE_MIME_PREFIXES = (
    "image/svg",
    "image/gif",
    "text/",
    "application/javascript",
    "application/x-javascript",
    "application/ecmascript",
)
CONTENT_TYPE_BY_IMAGE_EXT = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}

SOCIAL_LINK_KEYS = ("github", "linkedin", "portfolio")

PROJECT_STATUSES = ("active", "completed", "paused")
MAX_PROJECTS_PER_USER = 12
MAX_PROJECT_TECH_STACK = 8


def as_utc(value) -> datetime | None:
    if value is None:
        return None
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


def iso_utc(value) -> str | None:
    if isinstance(value, datetime):
        dt = as_utc(value)
        return dt.isoformat() if dt else None
    return value


def deterministic_avatar_color(user_id: str) -> str:
    """Return a stable accent color token derived from user_id."""
    if not user_id:
        return AVATAR_ACCENT_COLORS[0]
    digest = hashlib.sha256(str(user_id).encode("utf-8")).digest()
    return AVATAR_ACCENT_COLORS[digest[0] % len(AVATAR_ACCENT_COLORS)]


def normalize_banner_theme(theme: str | None) -> str:
    if theme in BANNER_THEMES:
        return theme
    return DEFAULT_BANNER_THEME


def normalize_social_links(raw_links) -> dict[str, str | None]:
    """Return normalized social links dict with validated http/https URLs or None."""
    result: dict[str, str | None] = {key: None for key in SOCIAL_LINK_KEYS}
    if not isinstance(raw_links, dict):
        return result

    for key in SOCIAL_LINK_KEYS:
        val = raw_links.get(key)
        if not isinstance(val, str):
            continue
        cleaned = val.strip()
        if not cleaned:
            continue
        parsed = urlparse(cleaned)
        if parsed.scheme.lower() in ("http", "https") and parsed.netloc:
            result[key] = cleaned
    return result


def validate_social_links_input(raw_links) -> dict[str, str | None]:
    """Validate incoming social_links dict, rejecting non-http(s) URLs with 400."""
    if raw_links is None:
        return {key: None for key in SOCIAL_LINK_KEYS}
    if not isinstance(raw_links, dict):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="social_links must be an object.",
        )

    result: dict[str, str | None] = {key: None for key in SOCIAL_LINK_KEYS}
    for key in SOCIAL_LINK_KEYS:
        val = raw_links.get(key)
        if val is None:
            continue
        if not isinstance(val, str):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid social link value for '{key}'.",
            )
        cleaned = val.strip()
        if not cleaned:
            result[key] = None
            continue
        if len(cleaned) > 300:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Social link for '{key}' exceeds 300 characters.",
            )
        parsed = urlparse(cleaned)
        if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Social link for '{key}' must be a valid http:// or https:// URL.",
            )
        result[key] = cleaned
    return result


def normalize_skills_list(raw_skills) -> list[str]:
    """Return deduplicated trimmed skills (preserving order, up to 12 tags, max 30 chars each)."""
    if not isinstance(raw_skills, list):
        return []
    seen_lower: set[str] = set()
    cleaned: list[str] = []
    for item in raw_skills:
        if not isinstance(item, str):
            continue
        tag = re.sub(r"\s+", " ", item).strip()
        if not tag:
            continue
        tag = tag[:30]
        key = tag.lower()
        if key in seen_lower:
            continue
        seen_lower.add(key)
        cleaned.append(tag)
        if len(cleaned) >= 12:
            break
    return cleaned


def validate_skills_input(raw_skills) -> list[str]:
    """Validate and normalize skills list from PATCH payload."""
    if raw_skills is None:
        return []
    if not isinstance(raw_skills, list):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="skills must be a list of strings.",
        )

    seen_lower: set[str] = set()
    cleaned: list[str] = []
    for item in raw_skills:
        if not isinstance(item, str):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Each skill must be a string.",
            )
        tag = re.sub(r"\s+", " ", item).strip()
        if not tag:
            continue
        if len(tag) > 30:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Each skill tag must be 30 characters or fewer.",
            )
        key = tag.lower()
        if key in seen_lower:
            continue
        seen_lower.add(key)
        cleaned.append(tag)
        if len(cleaned) > 12:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="You can add up to 12 skills.",
            )
    return cleaned


def _is_safe_http_url(raw_url: str | None) -> bool:
    if not raw_url or not isinstance(raw_url, str):
        return False
    parsed = urlparse(raw_url.strip())
    return parsed.scheme.lower() in ("http", "https") and bool(parsed.netloc)


def _normalize_tech_stack_list(raw_stack) -> list[str]:
    if not isinstance(raw_stack, list):
        return []
    seen_lower: set[str] = set()
    cleaned: list[str] = []
    for item in raw_stack:
        if not isinstance(item, str):
            continue
        tag = re.sub(r"\s+", " ", item).strip()
        if not tag:
            continue
        tag = tag[:24]
        key = tag.lower()
        if key in seen_lower:
            continue
        seen_lower.add(key)
        cleaned.append(tag)
        if len(cleaned) >= MAX_PROJECT_TECH_STACK:
            break
    return cleaned


def _validate_tech_stack_input(raw_stack) -> list[str]:
    if raw_stack is None:
        return []
    if not isinstance(raw_stack, list):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Project tech_stack must be a list of strings.",
        )
    seen_lower: set[str] = set()
    cleaned: list[str] = []
    for item in raw_stack:
        if not isinstance(item, str):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Each tech_stack tag must be a string.",
            )
        tag = re.sub(r"\s+", " ", item).strip()
        if not tag:
            continue
        if len(tag) > 24:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Each tech_stack tag must be 24 characters or fewer.",
            )
        key = tag.lower()
        if key in seen_lower:
            continue
        seen_lower.add(key)
        cleaned.append(tag)
        if len(cleaned) > MAX_PROJECT_TECH_STACK:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"A project can include up to {MAX_PROJECT_TECH_STACK} tech stack tags.",
            )
    return cleaned


def normalize_projects_list(raw_projects) -> list[dict]:
    """Normalize stored user projects backward-compatibly."""
    if not isinstance(raw_projects, list):
        return []
    normalized: list[dict] = []
    seen_ids: set[str] = set()
    for item in raw_projects:
        if not isinstance(item, dict):
            continue
        raw_title = item.get("title")
        if not isinstance(raw_title, str) or not raw_title.strip():
            continue
        title = raw_title.strip()[:80]
        raw_id = str(item.get("id") or "").strip()[:40]
        pid = raw_id if raw_id and raw_id not in seen_ids else uuid.uuid4().hex[:12]
        seen_ids.add(pid)

        raw_role = item.get("role")
        role = raw_role.strip()[:60] if isinstance(raw_role, str) and raw_role.strip() else None

        raw_desc = item.get("description")
        description = (
            raw_desc.strip()[:300]
            if isinstance(raw_desc, str) and raw_desc.strip()
            else None
        )

        raw_status = str(item.get("status") or "active").strip().lower()
        project_status = raw_status if raw_status in PROJECT_STATUSES else "active"

        raw_link = item.get("link")
        link = (
            raw_link.strip()
            if isinstance(raw_link, str) and _is_safe_http_url(raw_link)
            else None
        )

        normalized.append(
            {
                "id": pid,
                "title": title,
                "role": role,
                "description": description,
                "tech_stack": _normalize_tech_stack_list(item.get("tech_stack")),
                "status": project_status,
                "link": link,
            }
        )
        if len(normalized) >= MAX_PROJECTS_PER_USER:
            break
    return normalized


def validate_projects_input(raw_projects) -> list[dict]:
    """Validate incoming projects list for PATCH /api/profile/me."""
    if raw_projects is None:
        return []
    if not isinstance(raw_projects, list):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="projects must be a list.",
        )
    if len(raw_projects) > MAX_PROJECTS_PER_USER:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"You can add up to {MAX_PROJECTS_PER_USER} projects.",
        )

    validated: list[dict] = []
    seen_ids: set[str] = set()
    for idx, item in enumerate(raw_projects, start=1):
        if not isinstance(item, dict):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Project #{idx} must be an object.",
            )

        raw_title = item.get("title")
        if not isinstance(raw_title, str) or not raw_title.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Project #{idx} title cannot be empty.",
            )
        title = raw_title.strip()
        if len(title) > 80:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Project '{title[:24]}' title must be 80 characters or fewer.",
            )

        raw_role = item.get("role")
        if raw_role is not None and not isinstance(raw_role, str):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Project '{title}' role must be a string.",
            )
        role = raw_role.strip() if isinstance(raw_role, str) and raw_role.strip() else None
        if role and len(role) > 60:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Project '{title}' role must be 60 characters or fewer.",
            )

        raw_desc = item.get("description")
        if raw_desc is not None and not isinstance(raw_desc, str):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Project '{title}' description must be a string.",
            )
        description = (
            raw_desc.strip() if isinstance(raw_desc, str) and raw_desc.strip() else None
        )
        if description and len(description) > 300:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Project '{title}' description must be 300 characters or fewer.",
            )

        raw_status = item.get("status")
        if raw_status is None or raw_status == "":
            project_status = "active"
        elif isinstance(raw_status, str) and raw_status.strip().lower() in PROJECT_STATUSES:
            project_status = raw_status.strip().lower()
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Project '{title}' status must be 'active', 'completed', or 'paused'.",
            )

        raw_link = item.get("link")
        link: str | None = None
        if raw_link is not None:
            if not isinstance(raw_link, str):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Project '{title}' link must be a string.",
                )
            cleaned_link = raw_link.strip()
            if cleaned_link:
                if len(cleaned_link) > 300:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Project '{title}' link exceeds 300 characters.",
                    )
                if not _is_safe_http_url(cleaned_link):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Project '{title}' link must be a valid http:// or https:// URL.",
                    )
                link = cleaned_link

        tech_stack = _validate_tech_stack_input(item.get("tech_stack"))

        raw_id = str(item.get("id") or "").strip()[:40]
        pid = raw_id if raw_id and raw_id not in seen_ids else uuid.uuid4().hex[:12]
        seen_ids.add(pid)

        validated.append(
            {
                "id": pid,
                "title": title,
                "role": role,
                "description": description,
                "tech_stack": tech_stack,
                "status": project_status,
                "link": link,
            }
        )

    return validated


def extract_user_profile_metadata(user_doc: dict | None, user_id: str | None = None) -> dict:
    """Return lightweight, safe public profile metadata without internal GridFS IDs."""
    doc = user_doc or {}
    uid = str(doc.get("_id") or user_id or "")
    return {
        "has_avatar": bool(doc.get("avatar_gridfs_id")),
        "avatar_updated_at": iso_utc(doc.get("avatar_updated_at")),
        "has_banner": bool(doc.get("banner_gridfs_id")),
        "banner_updated_at": iso_utc(doc.get("banner_updated_at")),
        "banner_theme": normalize_banner_theme(doc.get("banner_theme")),
        "avatar_color": doc.get("avatar_color") or deterministic_avatar_color(uid),
        "headline": doc.get("headline") or None,
        "status_text": doc.get("status_text") or None,
        "status_emoji": doc.get("status_emoji") or None,
        "created_at": iso_utc(doc.get("created_at")),
    }


def serialize_full_profile(user_doc: dict, workspaces_count: int | None = None) -> dict:
    """Serialize a user's complete editable profile without sensitive fields or GridFS IDs."""
    uid = str(user_doc["_id"])
    meta = extract_user_profile_metadata(user_doc, uid)
    payload = {
        "id": uid,
        "name": user_doc.get("name") or "User",
        "email": user_doc.get("email") or "",
        "account_created_at": meta["created_at"],
        "created_at": meta["created_at"],
        "headline": meta["headline"],
        "bio": user_doc.get("bio") or None,
        "location": user_doc.get("location") or None,
        "skills": normalize_skills_list(user_doc.get("skills")),
        "status_text": meta["status_text"],
        "status_emoji": meta["status_emoji"],
        "social_links": normalize_social_links(user_doc.get("social_links")),
        "projects": normalize_projects_list(user_doc.get("projects")),
        "banner_theme": meta["banner_theme"],
        "avatar_color": meta["avatar_color"],
        "has_avatar": meta["has_avatar"],
        "avatar_updated_at": meta["avatar_updated_at"],
        "has_banner": meta["has_banner"],
        "banner_updated_at": meta["banner_updated_at"],
    }
    if workspaces_count is not None:
        payload["workspaces_count"] = int(workspaces_count)
    return payload


def build_profile_socket_payload(user_doc: dict) -> dict:
    """Build the real-time user:profile_updated Socket.IO payload."""
    uid = str(user_doc["_id"])
    meta = extract_user_profile_metadata(user_doc, uid)
    return {
        "user_id": uid,
        "name": user_doc.get("name") or "User",
        "headline": meta["headline"],
        "status_text": meta["status_text"],
        "status_emoji": meta["status_emoji"],
        "has_avatar": meta["has_avatar"],
        "avatar_updated_at": meta["avatar_updated_at"],
        "has_banner": meta["has_banner"],
        "banner_updated_at": meta["banner_updated_at"],
        "banner_theme": meta["banner_theme"],
        "avatar_color": meta["avatar_color"],
        "projects_count": len(normalize_projects_list(user_doc.get("projects"))),
    }


def _detect_image_type_from_magic(data: bytes) -> str | None:
    if data.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


async def read_validated_image_upload(
    upload_file: UploadFile,
    *,
    max_bytes: int,
    label: str = "Image",
) -> tuple[bytes, str, str]:
    """Validate extension, MIME type, size cap, and magic bytes for JPEG/PNG/WebP uploads."""
    raw_name = (upload_file.filename or "").replace("\\", "/").split("/")[-1]
    cleaned_name = re.sub(r"[\x00-\x1f\x7f]+", "", raw_name).strip()
    if not cleaned_name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid image filename.",
        )

    ext = Path(cleaned_name).suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported image format. Allowed formats: .jpg, .jpeg, .png, .webp.",
        )

    declared_mime = (upload_file.content_type or "").strip().lower()
    if declared_mime and any(
        declared_mime.startswith(prefix) for prefix in DISALLOWED_IMAGE_MIME_PREFIXES
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported image MIME type. Allowed formats: JPEG, PNG, WebP.",
        )
    if (
        declared_mime
        and declared_mime not in ("application/octet-stream", "image/jpeg", "image/jpg", "image/png", "image/webp")
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported image MIME type. Allowed formats: JPEG, PNG, WebP.",
        )

    chunks: list[bytes] = []
    total_size = 0
    while True:
        chunk = await upload_file.read(65536)
        if not chunk:
            break
        total_size += len(chunk)
        if total_size > max_bytes:
            max_mb = max_bytes // (1024 * 1024)
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"{label} exceeds the {max_mb} MB maximum size limit.",
            )
        chunks.append(chunk)

    data = b"".join(chunks)
    if not data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded image file is empty.",
        )

    detected = _detect_image_type_from_magic(data)
    expected_by_ext = {
        ".jpg": "jpeg",
        ".jpeg": "jpeg",
        ".png": "png",
        ".webp": "webp",
    }
    if detected is None or detected != expected_by_ext[ext]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is not a valid JPEG, PNG, or WebP image.",
        )

    content_type = CONTENT_TYPE_BY_IMAGE_EXT[ext]
    if len(cleaned_name) > 120:
        stem = cleaned_name[: -len(ext)] if len(ext) < 120 else "image"
        cleaned_name = f"{stem[: max(1, 120 - len(ext))].rstrip()}{ext}"

    return data, cleaned_name, content_type
