import asyncio
from contextlib import asynccontextmanager
import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
import socketio

from app.db import get_client, get_mongo_info, ping_db_details
from app.routes.auth import router as auth_router
from app.routes.collaboration import router as collaboration_router
from app.routes.copilot import router as copilot_router
from app.routes.dashboard import router as dashboard_router
from app.routes.docs import router as docs_router
from app.routes.files import ensure_file_indexes, router as files_router
from app.routes.memory import router as memory_router
from app.routes.messages import ensure_message_indexes, router as messages_router
from app.routes.notifications import router as notifications_router
from app.routes.profile import router as profile_router
from app.routes.read_receipts import ensure_read_state_indexes, router as read_receipts_router
from app.routes.tasks import router as tasks_router
from app.routes.threads import router as threads_router
from app.routes.workspaces import router as workspaces_router
from app.services.notifications import ensure_notification_indexes
from app.sockets.chat import register_chat_handlers
from app.sockets.docs import register_doc_handlers
from app.sockets.workspace import register_workspace_handlers

@asynccontextmanager
async def lifespan(_: FastAPI):
    """Initialize MongoDB client at startup so host and database are logged."""
    get_client()
    await asyncio.to_thread(ensure_message_indexes)
    await asyncio.to_thread(ensure_notification_indexes)
    await asyncio.to_thread(ensure_read_state_indexes)
    await asyncio.to_thread(ensure_file_indexes)
    yield


DEFAULT_ALLOWED_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]


def get_allowed_origins() -> list[str]:
    """Parse comma-separated ALLOWED_ORIGINS safely without wildcard conflicts."""
    raw = (os.getenv("ALLOWED_ORIGINS") or "").strip()
    if not raw:
        return DEFAULT_ALLOWED_ORIGINS
    origins = [
        origin.strip().rstrip("/")
        for origin in raw.split(",")
        if origin.strip() and origin.strip() != "*"
    ]
    return origins or DEFAULT_ALLOWED_ORIGINS


ALLOWED_ORIGINS = get_allowed_origins()

fastapi_app = FastAPI(title="TeamX AI Team OS", version="0.1.0", lifespan=lifespan)

fastapi_app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

sio = socketio.AsyncServer(
    async_mode="asgi",
    cors_allowed_origins=ALLOWED_ORIGINS,
)
fastapi_app.state.sio = sio

fastapi_app.include_router(auth_router)
fastapi_app.include_router(workspaces_router)
fastapi_app.include_router(messages_router)
fastapi_app.include_router(tasks_router)
fastapi_app.include_router(docs_router)
fastapi_app.include_router(memory_router)
fastapi_app.include_router(copilot_router)
fastapi_app.include_router(collaboration_router)
fastapi_app.include_router(threads_router)
fastapi_app.include_router(notifications_router)
fastapi_app.include_router(read_receipts_router)
fastapi_app.include_router(files_router)
fastapi_app.include_router(dashboard_router)
fastapi_app.include_router(profile_router)


@fastapi_app.get("/health")
async def root_health_check():
    """Lightweight unauthenticated health check for deployment platforms."""
    return {"status": "ok"}


@fastapi_app.get("/api/health")
async def health_check():
    """Verify API availability and MongoDB connectivity."""
    db_connected, error_detail = ping_db_details()
    masked_host, db_name = get_mongo_info()
    if db_connected:
        return {
            "status": "ok",
            "db": "connected",
            "host": masked_host,
            "database": db_name,
        }
    return {
        "status": "error",
        "db": "disconnected",
        "detail": error_detail,
    }


register_chat_handlers(sio)
register_doc_handlers(sio)
register_workspace_handlers(sio)


app = socketio.ASGIApp(sio, other_asgi_app=fastapi_app)
