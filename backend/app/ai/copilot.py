import json
import logging
import re
import traceback

from google import genai
from google.genai import types

from app.ai.memory import (
    DEFAULT_FLASH_MODEL,
    FALLBACK_FLASH_MODELS,
    _get_genai_client,
    _list_remaining_flash_models,
)

logger = logging.getLogger(__name__)

_CACHED_COPILOT_MODEL: str | None = DEFAULT_FLASH_MODEL


def _try_generate_copilot(
    client: genai.Client,
    model_name: str,
    prompt: str,
    system_instruction: str | None = None,
) -> tuple[str | None, Exception | None]:
    """Attempt generate_content with optional system_instruction and log errors."""
    try:
        kwargs: dict = {
            "model": model_name,
            "contents": prompt,
        }
        if system_instruction and system_instruction.strip():
            kwargs["config"] = types.GenerateContentConfig(
                system_instruction=system_instruction.strip(),
            )

        response = client.models.generate_content(**kwargs)
        text = (getattr(response, "text", None) or "").strip()
        if text:
            return text, None
        logger.warning("Copilot model %s returned an empty response.", model_name)
        return None, ValueError(f"{model_name} returned an empty response")
    except Exception as exc:
        logger.exception("Copilot generation failed with model %s", model_name)
        traceback.print_exc()
        return None, exc


def generate_copilot_text(
    prompt: str,
    system_instruction: str | None = None,
) -> str:
    """Generate text using resilient Gemini Flash model selection and caching."""
    global _CACHED_COPILOT_MODEL

    client = _get_genai_client()
    if client is None:
        raise RuntimeError("GEMINI_API_KEY is not configured")

    tried_models: set[str] = set()
    last_err: Exception | None = None

    # 1. Try cached primary model first
    if _CACHED_COPILOT_MODEL:
        tried_models.add(_CACHED_COPILOT_MODEL)
        text, err = _try_generate_copilot(
            client,
            _CACHED_COPILOT_MODEL,
            prompt,
            system_instruction=system_instruction,
        )
        if text:
            return text
        last_err = err
        _CACHED_COPILOT_MODEL = None

    # 2. Try ordered Flash fallback candidates
    for candidate in FALLBACK_FLASH_MODELS:
        if candidate in tried_models:
            continue
        tried_models.add(candidate)
        text, err = _try_generate_copilot(
            client,
            candidate,
            prompt,
            system_instruction=system_instruction,
        )
        if text:
            _CACHED_COPILOT_MODEL = candidate
            return text
        last_err = err

    # 3. Dynamically inspect models.list() excluding 2.5/2.0/1.5/non-text models
    for dynamic_model in _list_remaining_flash_models(client, tried_models):
        tried_models.add(dynamic_model)
        text, err = _try_generate_copilot(
            client,
            dynamic_model,
            prompt,
            system_instruction=system_instruction,
        )
        if text:
            _CACHED_COPILOT_MODEL = dynamic_model
            return text
        last_err = err

    err_detail = f"{type(last_err).__name__}: {last_err}" if last_err else "Unknown error"
    raise RuntimeError(f"Gemini generation failed ({err_detail})")


VALID_PRIORITIES = {"low", "medium", "high"}

EXTRACT_TASKS_SYSTEM = (
    "You are TeamX AI, an expert project manager extracting concrete, actionable tasks "
    "from team discussions and documents.\n"
    "Respond with ONLY a valid JSON array. Do not include any prose, explanation, or markdown "
    "outside the JSON array. If there are no genuine action items, respond with []."
)


def _strip_json_fences(raw_text: str) -> str:
    """Remove optional Markdown code fences around a JSON payload."""
    cleaned = (raw_text or "").strip()
    fence_match = re.match(r"^```(?:json)?\s*([\s\S]*?)\s*```$", cleaned, flags=re.IGNORECASE)
    if fence_match:
        return fence_match.group(1).strip()
    return cleaned


def _parse_action_items_json(raw_text: str) -> list[dict] | None:
    """Safely parse and normalize extracted task objects; return None if JSON is invalid."""
    cleaned = _strip_json_fences(raw_text)
    parsed = None

    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError:
        start = cleaned.find("[")
        end = cleaned.rfind("]")
        if start != -1 and end > start:
            try:
                parsed = json.loads(cleaned[start : end + 1])
            except json.JSONDecodeError:
                return None
        else:
            return None

    if not isinstance(parsed, list):
        return None

    normalized: list[dict] = []
    for item in parsed:
        if not isinstance(item, dict):
            continue
        raw_title = item.get("title")
        if not isinstance(raw_title, str) or not raw_title.strip():
            continue
        title = raw_title.strip()[:80]
        description = str(item.get("description") or "").strip()

        raw_priority = str(item.get("priority") or "medium").strip().lower()
        priority = raw_priority if raw_priority in VALID_PRIORITIES else "medium"

        raw_assignee = item.get("assignee_hint")
        assignee_hint = (
            str(raw_assignee).strip()
            if raw_assignee is not None and str(raw_assignee).strip()
            else None
        )

        raw_due = item.get("due_date_hint")
        due_date_hint = (
            str(raw_due).strip()
            if raw_due is not None and str(raw_due).strip()
            else None
        )

        source_quote = str(item.get("source_quote") or "").strip()

        normalized.append(
            {
                "title": title,
                "description": description,
                "priority": priority,
                "assignee_hint": assignee_hint,
                "due_date_hint": due_date_hint,
                "source_quote": source_quote,
            }
        )

    return normalized


def extract_action_items(
    source_text: str,
    source_label: str,
    member_names: list[str] | None = None,
) -> list[dict]:
    """Extract structured actionable tasks from source_text using Gemini."""
    cleaned_source = (source_text or "").strip()
    if not cleaned_source:
        return []

    members_list = [m.strip() for m in (member_names or []) if isinstance(m, str) and m.strip()]
    members_hint = ", ".join(members_list) if members_list else "None provided"

    prompt = (
        f"Source: {source_label}\n"
        f"Workspace Members: {members_hint}\n\n"
        "Extract concrete, actionable tasks or to-dos from the source text below.\n"
        "Return ONLY a JSON array where each element has exactly these keys:\n"
        '- "title": short, clear action-oriented title (max 80 chars)\n'
        '- "description": brief context on what needs to be done\n'
        '- "priority": "low", "medium", or "high"\n'
        '- "assignee_hint": matching name from Workspace Members if clearly implied, else null\n'
        '- "due_date_hint": plain string if a deadline/timeframe is mentioned, else null\n'
        '- "source_quote": short verbatim excerpt from the source supporting the task\n\n'
        "If there are no genuine action items, return [].\n\n"
        f"Source Text:\n{cleaned_source[:12000]}"
    )

    raw_output = generate_copilot_text(prompt, system_instruction=EXTRACT_TASKS_SYSTEM)
    parsed = _parse_action_items_json(raw_output)
    if parsed is not None:
        return parsed

    # Retry once with a stricter JSON-only reminder
    retry_prompt = (
        "Your previous output could not be parsed as a JSON array. "
        "Respond with ONLY a valid JSON array starting with '[' and ending with ']'. "
        "Do not include markdown fences or any extra text.\n\n"
        + prompt
    )
    retry_output = generate_copilot_text(retry_prompt, system_instruction=EXTRACT_TASKS_SYSTEM)
    retried = _parse_action_items_json(retry_output)
    if retried is not None:
        return retried

    logger.warning("Failed to parse extracted action items JSON after retry for %s", source_label)
    return []
