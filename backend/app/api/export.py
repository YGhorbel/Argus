import asyncio
import logging
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import select, or_
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db, AsyncSessionLocal
from app.models.company import Company
from app.models.run import Run, RunStatus
from app.exporters.hubspot_csv import generate_csv
from app.services import gfs_service
from app.api.gfs_router import clear_diff_cache

logger = logging.getLogger(__name__)
router = APIRouter()


def trigger_gfs_commit(run_id: int, hypothesis: str, new_count: int) -> str | None:
    """Fire gfs commit and return the 7-char hash, or None if gfs is unavailable."""
    message = f"Prospecting run #{run_id}: {hypothesis[:60]} — {new_count} new contacts"
    logger.info(f"GFS commit for run #{run_id}")
    commit_hash = gfs_service.commit(message)
    # New commit invalidates any cached diff results
    clear_diff_cache()
    return commit_hash


@router.get("/runs/{run_id}/export/csv")
async def export_csv(
    run_id: int,
    include_reengaged: bool = Query(default=False),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(Run).where(Run.id == run_id))
    run = result.scalar_one_or_none()
    if not run:
        raise HTTPException(status_code=404, detail="Run not found")

    if include_reengaged:
        query = select(Company).where(Company.run_id == run_id).where(
            or_(Company.dedup_status == "new", Company.dedup_status == "re_engaged")
        )
    else:
        query = select(Company).where(
            Company.run_id == run_id,
            Company.dedup_status == "new",
        )

    c_result = await db.execute(query.order_by(Company.icp_score.desc().nullslast()))
    companies = c_result.scalars().all()

    csv_content = generate_csv(list(companies))

    run.status = RunStatus.exported
    await db.commit()

    filename = f"argus_run_{run_id}_export.csv"
    return StreamingResponse(
        iter([csv_content]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/runs/{run_id}/export/commit")
async def export_commit(run_id: int, db: AsyncSession = Depends(get_db)):
    """Trigger a GFS commit for a run. Called automatically when the export page loads."""
    result = await db.execute(select(Run).where(Run.id == run_id))
    run = result.scalar_one_or_none()
    if not run:
        raise HTTPException(status_code=404, detail="Run not found")

    c_result = await db.execute(
        select(Company).where(Company.run_id == run_id, Company.dedup_status == "new")
    )
    new_count  = len(c_result.scalars().all())
    hypothesis = run.hypothesis
    run_id_    = run.id

    # Mark exported
    run.status = RunStatus.exported
    await db.commit()

    # GFS commit in thread — DB connection released before it runs
    commit_hash: str | None = await asyncio.to_thread(
        trigger_gfs_commit, run_id_, hypothesis, new_count
    )

    # Save hash in a fresh session (GFS may have changed the port)
    if commit_hash:
        async with AsyncSessionLocal() as save_db:
            r = await save_db.get(Run, run_id_)
            if r:
                r.gfs_commit = commit_hash
                await save_db.commit()

    return {"commit_hash": commit_hash}
