import logging
import os
from pathlib import Path
from urllib.parse import urlparse

import certifi
from dotenv import load_dotenv
from pymongo import MongoClient

ENV_PATH = Path(__file__).resolve().parents[1] / ".env"
load_dotenv(dotenv_path=ENV_PATH, override=False)

MONGO_URI = (os.getenv("MONGO_URI") or "mongodb://localhost:27017/teamx").strip()

logger = logging.getLogger(__name__)
_client: MongoClient | None = None


def get_mongo_info() -> tuple[str, str]:
    """Return (masked_host, database_name) parsed from MONGO_URI without credentials."""
    parsed = urlparse(MONGO_URI)
    netloc = parsed.netloc or ""
    masked_host = netloc.split("@")[-1] if netloc else "localhost:27017"
    db_name = parsed.path.lstrip("/").split("/")[0] or "teamx"
    return masked_host, db_name


def get_client() -> MongoClient:
    """Return a lazily initialized MongoDB client."""
    global _client
    if _client is None:
        client_kwargs: dict = {
            "serverSelectionTimeoutMS": 10000,
            "connectTimeoutMS": 10000,
        }
        if MONGO_URI.startswith("mongodb+srv://"):
            client_kwargs["tlsCAFile"] = certifi.where()
        _client = MongoClient(MONGO_URI, **client_kwargs)
        masked_host, db_name = get_mongo_info()
        message = f"Connected to MongoDB host: {masked_host} | db: {db_name}"
        logger.info(message)
        print(message)
    return _client


def get_database():
    """Return the configured MongoDB database instance."""
    client = get_client()
    _, db_name = get_mongo_info()
    return client.get_default_database(default=db_name)


def ping_db_details() -> tuple[bool, str | None]:
    """Ping MongoDB and return (connected, error_detail)."""
    try:
        get_client().admin.command("ping")
        return True, None
    except Exception as exc:
        return False, str(exc)


def ping_db() -> bool:
    """Ping MongoDB and return True if reachable, False otherwise."""
    connected, _ = ping_db_details()
    return connected
