from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from fastapi import HTTPException

from app.models.company import Company
from app.models.run import Run
from app.services.dedup import normalize_domain


async def compute_run_diff(run_a_id: int, run_b_id: int, db: AsyncSession) -> dict:
    """
    Application-level diff between two runs.
    Reads Company records by run_id — pure SQL, no GFS checkout.
    Comparison key: normalized domain (tldextract registered_domain).
    Fast and stateless — works regardless of current GFS HEAD.
    See gfs_router.gfs_diff() for the GFS hash-based diff that uses checkout.
    """
    result_a = await db.execute(select(Run).where(Run.id == run_a_id))
    run_a = result_a.scalar_one_or_none()
    if not run_a:
        raise HTTPException(status_code=404, detail=f"Run {run_a_id} not found")

    result_b = await db.execute(select(Run).where(Run.id == run_b_id))
    run_b = result_b.scalar_one_or_none()
    if not run_b:
        raise HTTPException(status_code=404, detail=f"Run {run_b_id} not found")

    ca_result = await db.execute(select(Company).where(Company.run_id == run_a_id))
    cb_result = await db.execute(select(Company).where(Company.run_id == run_b_id))

    companies_a: dict[str, Company] = {}
    for c in ca_result.scalars().all():
        if c.domain:
            companies_a[normalize_domain(c.domain)] = c

    companies_b: dict[str, Company] = {}
    for c in cb_result.scalars().all():
        if c.domain:
            companies_b[normalize_domain(c.domain)] = c

    domains_a = set(companies_a.keys())
    domains_b = set(companies_b.keys())

    added = domains_b - domains_a
    removed = domains_a - domains_b
    both = domains_a & domains_b
    changed = {
        d for d in both
        if (companies_a[d].icp_score or 0) != (companies_b[d].icp_score or 0)
    }
    unchanged = both - changed

    return {
        "run_a": run_a,
        "run_b": run_b,
        "summary": {
            "added": len(added),
            "removed": len(removed),
            "changed": len(changed),
            "unchanged": len(unchanged),
        },
        "added": [companies_b[d] for d in added],
        "removed": [companies_a[d] for d in removed],
        "changed": [
            {
                "before": companies_a[d],
                "after": companies_b[d],
                "score_delta": (companies_b[d].icp_score or 0) - (companies_a[d].icp_score or 0),
            }
            for d in changed
        ],
        "unchanged": [companies_a[d] for d in unchanged],
    }
