import json
import logging
import subprocess
import time
from pathlib import Path
from typing import AsyncGenerator

from sqlalchemy.pool import NullPool
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase
from app.core.config import get_settings

logger = logging.getLogger(__name__)

_GFS_ROOT = Path(__file__).resolve().parents[3]  # linkupGFS/
_cached_url: str | None = None
_cache_ts: float = 0.0
_CACHE_TTL = 10.0  # seconds — auto-refresh when GFS restarts container unexpectedly


class Base(DeclarativeBase):
    pass


def clear_url_cache() -> None:
    """Force-expire the URL cache. Call this when a connection error is detected."""
    global _cached_url, _cache_ts
    _cached_url = None
    _cache_ts = 0.0


def _get_database_url(force_refresh: bool = False) -> str:
    """Read DB URL from `gfs status --output json`. Cached with 10s TTL."""
    global _cached_url, _cache_ts
    now = time.monotonic()
    if _cached_url is not None and not force_refresh and (now - _cache_ts) < _CACHE_TTL:
        return _cached_url
    try:
        result = subprocess.run(
            ["gfs", "status", "--output", "json"],
            capture_output=True, text=True, timeout=5,
            cwd=str(_GFS_ROOT),
        )
        if result.returncode == 0:
            data = json.loads(result.stdout)
            raw = data["compute"]["connection_string"]
            _cached_url = raw.replace("postgresql://", "postgresql+asyncpg://", 1)
            _cache_ts = now
            return _cached_url
    except Exception as e:
        logger.warning(f"GFS status unavailable, using .env fallback: {e}")
    url = get_settings().database_url
    _cached_url = url
    _cache_ts = now
    return url


def _make_engine(url: str):
    """NullPool engine: no connection caching. Each connect() opens a fresh socket."""
    return create_async_engine(
        url,
        echo=False,
        poolclass=NullPool,
        connect_args={"statement_cache_size": 0},
    )


# ── Module-level engine (used only for create_all_tables at startup) ──────────
# For all request handling, get_db() creates its own per-request engine below.

async_engine = _make_engine(_get_database_url())


async def recreate_db() -> str:
    """
    Rebuild the startup engine from the latest GFS URL.
    Clears the URL cache so the next call reads a fresh GFS status.
    """
    global async_engine, _cached_url, _cache_ts
    _cached_url = None
    _cache_ts = 0.0  # invalidate TTL so next request reads fresh GFS status
    new_url = _get_database_url(force_refresh=True)
    async_engine = _make_engine(new_url)
    logger.info(f"Engine URL updated: {new_url}")
    return new_url


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """
    Per-request dependency: reads the current GFS URL fresh every time.
    NullPool means no connection is held between requests — GFS checkouts
    (which change the container port) are transparent to ongoing requests.
    Cleanup errors are swallowed: if GFS changed the port mid-request the
    underlying socket is already gone and the rollback/close will fail.
    """
    url = _get_database_url()
    engine = _make_engine(url)
    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    session = factory()
    try:
        yield session
    finally:
        try:
            await session.close()
        except Exception as e:
            logger.debug(f"Session close suppressed (connection already gone): {e}")
        try:
            await engine.dispose()
        except Exception as e:
            logger.debug(f"Engine dispose suppressed: {e}")


def AsyncSessionLocal():
    """
    Compatibility shim for code that calls AsyncSessionLocal() directly
    (e.g. the challenge endpoint's inner SSE save). Reads current GFS URL.
    """
    url = _get_database_url()
    engine = _make_engine(url)
    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    return factory()


async def create_all_tables() -> None:
    from app.models import run, company, icp_profile  # noqa: F401
    async with async_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
