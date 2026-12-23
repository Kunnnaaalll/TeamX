from datetime import datetime, timedelta, timezone
import logging
import os

import bcrypt
from bson import ObjectId
from bson.errors import InvalidId
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt
from pydantic import BaseModel, EmailStr, Field
from pymongo.errors import PyMongoError

from app.db import ENV_PATH, get_database
from app.services.profile import extract_user_profile_metadata

load_dotenv(dotenv_path=ENV_PATH, override=False)

logger = logging.getLogger(__name__)

JWT_SECRET = os.getenv("JWT_SECRET", "dev-secret-change-me")
JWT_ALGORITHM = "HS256"
JWT_EXPIRE_HOURS = 24 * 7

router = APIRouter(prefix="/api/auth", tags=["auth"])
bearer_scheme = HTTPBearer(auto_error=False)


class RegisterRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    email: EmailStr
    password: str = Field(..., min_length=6, max_length=72)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1, max_length=72)


def _hash_password(password: str) -> str:
    password_bytes = password.encode("utf-8")
    if len(password_bytes) > 72:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password must be 72 bytes or fewer",
        )
    return bcrypt.hashpw(password_bytes, bcrypt.gensalt()).decode("utf-8")


def _verify_password(password: str, password_hash: str) -> bool:
    password_bytes = password.encode("utf-8")
    if len(password_bytes) > 72:
        return False
    return bcrypt.checkpw(password_bytes, password_hash.encode("utf-8"))


def _create_access_token(user_id: str, email: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "email": email,
        "iat": now,
        "exp": now + timedelta(hours=JWT_EXPIRE_HOURS),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def serialize_user(user_doc: dict) -> dict:
    meta = extract_user_profile_metadata(user_doc)
    return {
        "id": str(user_doc["_id"]),
        "name": user_doc.get("name") or "User",
        "email": user_doc.get("email") or "",
        **meta,
    }


def decode_user_from_token(token: str) -> dict:
    """Verify a JWT string and return the serialized user from MongoDB."""
    if not token:
        raise ValueError("Missing authentication token")

    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        user_id = payload.get("sub")
        if not user_id:
            raise ValueError("Invalid token payload")
        object_id = ObjectId(user_id)
    except (jwt.PyJWTError, InvalidId) as exc:
        raise ValueError("Invalid or expired token") from exc

    try:
        db = get_database()
        user = db["users"].find_one({"_id": object_id})
    except PyMongoError as exc:
        logger.error("Auth token lookup failed: Database unavailable (%s)", type(exc).__name__)
        raise RuntimeError("Database unavailable") from exc

    if not user:
        raise ValueError("User not found")

    return serialize_user(user)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict:
    """Decode Bearer JWT and return the authenticated user."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        return decode_user_from_token(credentials.credentials)
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
            headers={"WWW-Authenticate": "Bearer"},
        )


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest):
    """Register a new user and return a JWT token and user profile."""
    name = payload.name.strip()
    if not name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Name cannot be empty",
        )
    email = payload.email.strip().lower()

    try:
        db = get_database()
        users = db["users"]
        if users.find_one({"email": email}):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this email already exists",
            )

        user_doc = {
            "name": name,
            "email": email,
            "password_hash": _hash_password(payload.password),
            "created_at": datetime.now(timezone.utc),
        }
        result = users.insert_one(user_doc)
        user_doc["_id"] = result.inserted_id
    except PyMongoError as exc:
        logger.error("Register failed: Database unavailable (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    user = serialize_user(user_doc)
    token = _create_access_token(user["id"], user["email"])
    return {"token": token, "user": user}


@router.post("/login")
def login(payload: LoginRequest):
    """Authenticate an existing user and return a JWT token and user profile."""
    email = payload.email.strip().lower()

    try:
        db = get_database()
        user_doc = db["users"].find_one({"email": email})
    except PyMongoError as exc:
        logger.error("Login failed: Database unavailable (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        )

    if not user_doc or not _verify_password(payload.password, user_doc["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )

    user = serialize_user(user_doc)
    token = _create_access_token(user["id"], user["email"])
    return {"token": token, "user": user}


@router.get("/me")
def get_me(current_user: dict = Depends(get_current_user)):
    """Return the currently authenticated user's profile."""
    return current_user
