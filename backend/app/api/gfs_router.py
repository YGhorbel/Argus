import asyncio
import logging

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy import select

from app.core.database import AsyncSessionLocal, recreate_db
from app.models.company import Company
from app.models.run import Run
from app.services import gfs_service
from app.services.dedup import normalize_domain

logger = logging.getLogger(__name__)
router = APIRouter()

# Serialize concurrent diff requests and cache results (invalidated on checkout/commit)
_checkout_lock = asyncio.Lock()
_diff_cache: dict[str, dict] = {}


def clear_diff_cache() -> None:
    _diff_cache.clear()


class CheckoutRequest(BaseModel):
    ref: str


def _serialize_company(c: Company) -> dict:
    return {
        "id": c.id,
        "run_id": c.run_id,
        "name": c.name,
        "domain": c.domain,
        "employee_count": c.employee_count,
        "country": c.country,
        "description": c.description,
        "technologies": c.technologies or [],
        "funding_stage": c.funding_stage,
        "dedup_status": c.dedup_status,
        "first_seen_run_id": c.first_seen_run_id,
        "first_seen_at": c.first_seen_at.isoformat() if c.first_seen_at else None,
        "icp_score": c.icp_score,
        "icp_tier": c.icp_tier,
        "score_breakdown": c.score_breakdown,
        "disqualified": c.disqualified,
        "disqualification_reason": c.disqualification_reason,
        "linkup_sources": c.linkup_sources or [],
        "enriched": c.enriched,
        "created_at": c.created_at.isoformat() if c.created_at else None,
    }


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
    Switches the live database to that commit's state.
    Returns the new GFS status + the most recent run in the DB (or null).
    """
    if not body.ref or not body.ref.strip():
        raise HTTPException(status_code=400, detail="ref is required")
    try:
        new_status = await asyncio.to_thread(gfs_service.checkout, body.ref.strip())
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"GFS checkout failed: {e}")

    # Recreate engine with new GFS URL (checkout changed the container port)
    await recreate_db()

    # After checkout the container may need a moment to accept connections — retry briefly
    current_run = None
    for attempt in range(5):
        try:
            async with AsyncSessionLocal() as db:
                result = await db.execute(
                    select(Run).order_by(Run.created_at.desc()).limit(1)
                )
                run = result.scalar_one_or_none()
                if run:
                    current_run = {
                        "id": run.id,
                        "hypothesis": run.hypothesis,
                        "status": run.status,
                        "gfs_commit": run.gfs_commit,
                    }
            break  # success
        except Exception as e:
            logger.warning(f"Post-checkout DB query attempt {attempt+1}/5 failed: {e}")
            if attempt < 4:
                await asyncio.sleep(1)
                await recreate_db()

    # Clear cache so the next diff request re-reads fresh data
    clear_diff_cache()

    return {"status": new_status, "current_run": current_run}


@router.get("/diff")
async def gfs_diff(hash_a: str, hash_b: str):
    """
    Compute a data diff between two GFS commits.
    Checkouts each hash in sequence, reads the companies table, then restores to main.
    get_log() is called AFTER restoring to main so it reads the full branch history.
    Results are cached until the next checkout or GFS commit.
    Only one checkout sequence runs at a time (_checkout_lock).
    """
    if hash_a == hash_b:
        raise HTTPException(status_code=400, detail="hash_a and hash_b must differ")

    cache_key = f"{hash_a}|{hash_b}"

    # Fast path — return cached result without acquiring the lock
    if cache_key in _diff_cache:
        logger.info(f"Diff cache hit for {cache_key[:14]}")
        return _diff_cache[cache_key]

    async with _checkout_lock:
        # Re-check after acquiring lock in case another request just computed it
        if cache_key in _diff_cache:
            return _diff_cache[cache_key]

        async def checkout_and_read(ref: str) -> list[dict]:
            """Checkout ref, wait for container, read all companies. Raises on failure."""
            await asyncio.to_thread(gfs_service.checkout, ref)
            last_exc: Exception | None = None
            for attempt in range(5):
                try:
                    await recreate_db()
                    async with AsyncSessionLocal() as db:
                        result = await db.execute(select(Company))
                        return [_serialize_company(c) for c in result.scalars().all()]
                except Exception as e:
                    last_exc = e
                    logger.warning(f"Diff DB read attempt {attempt+1}/5 failed: {e}")
                    if attempt < 4:
                        await asyncio.sleep(1)
            raise HTTPException(
                status_code=500,
                detail=f"DB unreachable after checkout to {ref!r}: {last_exc}",
            )

        companies_a: list[dict] = []
        companies_b: list[dict] = []

        try:
            companies_a = await checkout_and_read(hash_a)
            companies_b = await checkout_and_read(hash_b)
        finally:
            # Always restore to main — never leave in detached HEAD
            try:
                await asyncio.to_thread(gfs_service.checkout, "main")
                await recreate_db()
            except Exception as e:
                logger.warning(f"Could not restore GFS to main: {e}")

    # Get log metadata AFTER restoring to main so get_log() sees the full branch history
    log = await asyncio.to_thread(gfs_service.get_log, 100)
    log_by_hash = {c["hash"]: c for c in log}
    # hash_a/hash_b may be full hashes; take first 7 chars to match log keys
    meta_a = log_by_hash.get(hash_a[:7], {"hash": hash_a[:7], "message": hash_a, "date": ""})
    meta_b = log_by_hash.get(hash_b[:7], {"hash": hash_b[:7], "message": hash_b, "date": ""})

    # Build domain-keyed dicts for set arithmetic
    def keyed(companies: list[dict]) -> dict[str, dict]:
        out: dict[str, dict] = {}
        for c in companies:
            if c["domain"]:
                key = normalize_domain(c["domain"])
                if key:
                    out[key] = c
        return out

    map_a = keyed(companies_a)
    map_b = keyed(companies_b)
    domains_a = set(map_a)
    domains_b = set(map_b)

    _DIFF_FIELDS = (
        "name", "employee_count", "country", "technologies",
        "funding_stage", "icp_score", "icp_tier", "disqualified",
    )

    def _changed_fields(a: dict, b: dict) -> list[str]:
        return [k for k in _DIFF_FIELDS if a.get(k) != b.get(k)]

    added_domains     = domains_b - domains_a
    removed_domains   = domains_a - domains_b
    both              = domains_a & domains_b
    changed_domains   = {d for d in both if _changed_fields(map_a[d], map_b[d])}
    unchanged_domains = both - changed_domains

    changed = [
        {
            "before":         map_a[d],
            "after":          map_b[d],
            "score_delta":    (map_b[d]["icp_score"] or 0) - (map_a[d]["icp_score"] or 0),
            "changed_fields": _changed_fields(map_a[d], map_b[d]),
        }
        for d in changed_domains
    ]

    result = {
        "run_a": {
            "hash":    meta_a["hash"],
            "message": meta_a["message"],
            "date":    meta_a["date"],
        },
        "run_b": {
            "hash":    meta_b["hash"],
            "message": meta_b["message"],
            "date":    meta_b["date"],
        },
        "summary": {
            "added":     len(added_domains),
            "removed":   len(removed_domains),
            "changed":   len(changed_domains),
            "unchanged": len(unchanged_domains),
            "total_a":   len(map_a),
            "total_b":   len(map_b),
        },
        "added":     [map_b[d] for d in added_domains],
        "removed":   [map_a[d] for d in removed_domains],
        "changed":   changed,
        "unchanged": [map_a[d] for d in unchanged_domains],
    }
    _diff_cache[cache_key] = result
    return result
