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

_GFS_ROOT = Path(__file__).resolve().parents[3]


# ── Shared Base ───────────────────────────────────────────────────────────────

class Base(DeclarativeBase):
    pass


# ── Static database (contacts + search metadata) ──────────────────────────────
# Fixed URL, standard connection pool, never changes port.

def _make_static_engine():
    return create_async_engine(
        get_settings().static_database_url,
        echo=False,
        pool_size=5,
        max_overflow=10,
    )

_static_engine = _make_static_engine()
_static_session_factory = async_sessionmaker(
    bind=_static_engine, class_=AsyncSession, expire_on_commit=False
)


async def get_static_db() -> AsyncGenerator[AsyncSession, None]:
    async with _static_session_factory() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise


async def create_static_tables() -> None:
    from app.models import contact, search  # noqa: F401
    async with _static_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)


# ── GFS database (research results — dynamic port) ────────────────────────────
# URL changes on every gfs checkout. NullPool: no connection caching.

_gfs_url_cache: str | None = None
_gfs_url_ts: float = 0.0
_GFS_URL_TTL = 10.0


def clear_gfs_url_cache() -> None:
    global _gfs_url_cache, _gfs_url_ts
    _gfs_url_cache = None
    _gfs_url_ts = 0.0


def get_gfs_url(force: bool = False) -> str:
    global _gfs_url_cache, _gfs_url_ts
    now = time.monotonic()
    if _gfs_url_cache and not force and (now - _gfs_url_ts) < _GFS_URL_TTL:
        return _gfs_url_cache
    try:
        result = subprocess.run(
            ["gfs", "status", "--output", "json"],
            capture_output=True, text=True, timeout=5, cwd=str(_GFS_ROOT),
        )
        if result.returncode == 0:
            data = json.loads(result.stdout)
            raw = data["compute"]["connection_string"]
            url = raw.replace("postgresql://", "postgresql+asyncpg://", 1)
            _gfs_url_cache = url
            _gfs_url_ts = now
            return url
    except Exception as e:
        logger.warning(f"GFS status unavailable, using fallback: {e}")
    url = get_settings().gfs_database_url
    _gfs_url_cache = url
    _gfs_url_ts = now
    return url


async def get_gfs_db() -> AsyncGenerator[AsyncSession, None]:
    """Per-request GFS DB session. Reads current URL every time (NullPool)."""
    url = get_gfs_url()
    engine = create_async_engine(
        url, echo=False, poolclass=NullPool,
        connect_args={"statement_cache_size": 0},
    )
    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    session = factory()
    try:
        yield session
    finally:
        try:
            await session.close()
        except Exception:
            pass
        try:
            await engine.dispose()
        except Exception:
            pass


async def recreate_gfs_engine() -> str:
    """Force-refresh GFS URL after checkout. Returns new URL."""
    clear_gfs_url_cache()
    return get_gfs_url(force=True)
