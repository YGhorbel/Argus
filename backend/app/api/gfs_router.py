import asyncio
import logging

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

import tldextract

from app.core.database import get_static_db, recreate_gfs_engine
from app.models.search import Search
from app.services import gfs_service


def normalize_domain(domain: str) -> str:
    """Strip subdomains — returns registrable domain (e.g. 'foo.bar.com' → 'bar.com')."""
    if not domain:
        return ""
    ext = tldextract.extract(domain.lower().strip())
    if ext.domain and ext.suffix:
        return f"{ext.domain}.{ext.suffix}"
    return domain.lower().strip()


logger = logging.getLogger(__name__)
router = APIRouter()

_diff_cache: dict[str, dict] = {}


def clear_diff_cache() -> None:
    _diff_cache.clear()


class CheckoutRequest(BaseModel):
    ref: str


@router.get("/status")
async def gfs_status():
    """Return current GFS status (branch, connection string, etc.)."""
    try:
        return await asyncio.to_thread(gfs_service.get_status)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"GFS unavailable: {e}")


@router.get("/log")
async def gfs_log(n: int = 50):
    """Return the GFS commit log as a list of commit objects."""
    try:
        return await asyncio.to_thread(gfs_service.get_log, n)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"GFS log failed: {e}")


@router.post("/checkout")
async def gfs_checkout(body: CheckoutRequest):
    """
    Checkout a GFS ref (full hash or branch name).
    Used for time-travel — switches the live GFS database to that commit's state.
    """
    if not body.ref or not body.ref.strip():
        raise HTTPException(status_code=400, detail="ref is required")
    try:
        new_status = await asyncio.to_thread(gfs_service.checkout, body.ref.strip())
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"GFS checkout failed: {e}")

    await recreate_gfs_engine()
    clear_diff_cache()

    return {"status": new_status, "current_run": None}


@router.get("/diff")
async def gfs_diff(
    hash_a: str,
    hash_b: str,
    static_db: AsyncSession = Depends(get_static_db),
):
    """
    Pure SQL diff between two GFS commits.
    Uses results_json and schema_snapshot cached in the static DB at search time.
    No GFS checkout, no Docker container restart, no async lock — sub-second response.
    """
    if not hash_a or not hash_b:
        raise HTTPException(400, "hash_a and hash_b are required")
    if hash_a == hash_b:
        raise HTTPException(400, "hash_a and hash_b must be different")

    cache_key = f"{hash_a[:7]}:{hash_b[:7]}"
    if cache_key in _diff_cache:
        return _diff_cache[cache_key]

    # Look up searches by 7-char commit hash stored at search time
    res_a = await static_db.execute(
        select(Search).where(Search.gfs_commit_hash == hash_a[:7])
    )
    search_a = res_a.scalar_one_or_none()

    res_b = await static_db.execute(
        select(Search).where(Search.gfs_commit_hash == hash_b[:7])
    )
    search_b = res_b.scalar_one_or_none()

    if not search_a:
        raise HTTPException(404, f"No search found for commit {hash_a[:7]}")
    if not search_b:
        raise HTTPException(404, f"No search found for commit {hash_b[:7]}")

    # Data — use results_json cache populated at search time (no GFS read needed)
    companies_a: list[dict] = search_a.results_json or []
    companies_b: list[dict] = search_b.results_json or []

    # Schema diff — derived from schema_snapshot, no gfs subprocess needed
    cols_a = set((search_a.schema_snapshot or {}).get("columns", []))
    cols_b = set((search_b.schema_snapshot or {}).get("columns", []))
    schema_changes = {
        "added_columns":   sorted(cols_b - cols_a),
        "removed_columns": sorted(cols_a - cols_b),
    }

    # Data diff by normalized domain
    map_a = {normalize_domain(c.get("domain", "")): c for c in companies_a if c.get("domain")}
    map_b = {normalize_domain(c.get("domain", "")): c for c in companies_b if c.get("domain")}
    domains_a, domains_b = set(map_a), set(map_b)

    _DIFF_FIELDS = ("name", "employee_count", "country", "technologies", "funding_stage", "description")

    def changed_fields(a: dict, b: dict) -> list[str]:
        return [k for k in _DIFF_FIELDS if a.get(k) != b.get(k)]

    added_domains     = domains_b - domains_a
    removed_domains   = domains_a - domains_b
    both              = domains_a & domains_b
    changed_domains   = {d for d in both if changed_fields(map_a[d], map_b[d])}
    unchanged_domains = both - changed_domains

    result = {
        "hash_a": hash_a[:7],
        "hash_b": hash_b[:7],
        "run_a": {
            "hash":    search_a.gfs_commit_hash,
            "message": search_a.intent,
            "date":    search_a.created_at.isoformat() if search_a.created_at else "",
        },
        "run_b": {
            "hash":    search_b.gfs_commit_hash,
            "message": search_b.intent,
            "date":    search_b.created_at.isoformat() if search_b.created_at else "",
        },
        "schema_changes": schema_changes,
        "summary": {
            "added":     len(added_domains),
            "removed":   len(removed_domains),
            "changed":   len(changed_domains),
            "unchanged": len(unchanged_domains),
            "total_a":   len(map_a),
            "total_b":   len(map_b),
        },
        "added":     [map_b[d] for d in sorted(added_domains)],
        "removed":   [map_a[d] for d in sorted(removed_domains)],
        "changed":   [
            {
                "before":         map_a[d],
                "after":          map_b[d],
                "changed_fields": changed_fields(map_a[d], map_b[d]),
            }
            for d in changed_domains
        ],
        "unchanged": [map_a[d] for d in sorted(unchanged_domains)],
    }

    _diff_cache[cache_key] = result
    return result
