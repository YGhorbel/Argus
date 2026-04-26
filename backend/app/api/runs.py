import csv
import io
import json
import logging
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.models.company import Company
from app.models.run import Run, RunStatus
from app.services import hypothesis as hypothesis_svc
from app.services import linkup as linkup_svc
from app.services import query_builder as qb_svc
from app.services import dedup as dedup_svc
from app.services.dedup import normalize_domain
from app.services.diff import compute_run_diff

logger = logging.getLogger(__name__)
router = APIRouter()


# ── Pydantic schemas ──────────────────────────────────────────────────────────

class RunCreate(BaseModel):
    hypothesis: str
    icp_profile_id: Optional[int] = None


class RunResponse(BaseModel):
    id: int
    hypothesis: str
    challenge_response: Optional[str] = None
    refined_hypothesis: Optional[str] = None
    linkup_query: Optional[str] = None
    status: str
    icp_profile_id: Optional[int] = None
    gfs_commit: Optional[str] = None
    linkup_depth: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    company_count: int = 0
    tier_counts: dict = {}
    new_count: int = 0

    model_config = {"from_attributes": True}


class QueryUpdate(BaseModel):
    linkup_query: str


class HypothesisUpdate(BaseModel):
    refined_hypothesis: str


class CompanyResponse(BaseModel):
    id: int
    run_id: int
    name: str
    domain: Optional[str] = None
    employee_count: Optional[int] = None
    country: Optional[str] = None
    description: Optional[str] = None
    technologies: list[str] = []
    funding_stage: Optional[str] = None
    dedup_status: str = "new"
    first_seen_run_id: Optional[int] = None
    first_seen_at: Optional[str] = None
    icp_score: Optional[int] = None
    icp_tier: Optional[str] = None
    score_breakdown: Optional[dict] = None
    disqualified: bool = False
    disqualification_reason: Optional[str] = None
    linkup_sources: Optional[list] = None
    enriched: bool = False
    created_at: datetime

    model_config = {"from_attributes": True}


class SearchResponse(BaseModel):
    companies: list[CompanyResponse]
    summary: dict


def _run_to_response(run: Run, companies: list[Company] | None = None) -> dict:
    c_list = companies if companies is not None else (run.companies or [])
    tier_counts: dict[str, int] = {"A": 0, "B": 0, "C": 0, "D": 0}
    new_count = 0
    for c in c_list:
        if c.icp_tier and c.icp_tier in tier_counts:
            tier_counts[c.icp_tier] += 1
        if c.dedup_status == "new":
            new_count += 1
    return {
        "id": run.id,
        "hypothesis": run.hypothesis,
        "challenge_response": run.challenge_response,
        "refined_hypothesis": run.refined_hypothesis,
        "linkup_query": run.linkup_query,
        "status": run.status,
        "icp_profile_id": run.icp_profile_id,
        "gfs_commit": run.gfs_commit,
        "linkup_depth": run.linkup_depth,
        "created_at": run.created_at,
        "updated_at": run.updated_at,
        "company_count": len(c_list),
        "tier_counts": tier_counts,
        "new_count": new_count,
    }


def _company_to_response(c: Company) -> CompanyResponse:
    return CompanyResponse(
        id=c.id,
        run_id=c.run_id,
        name=c.name,
        domain=c.domain,
        employee_count=c.employee_count,
        country=c.country,
        description=c.description,
        technologies=c.technologies or [],
        funding_stage=c.funding_stage,
        dedup_status=c.dedup_status,
        first_seen_run_id=c.first_seen_run_id,
        first_seen_at=c.first_seen_at.isoformat() if c.first_seen_at else None,
        icp_score=c.icp_score,
        icp_tier=c.icp_tier,
        score_breakdown=c.score_breakdown,
        disqualified=c.disqualified,
        disqualification_reason=c.disqualification_reason,
        linkup_sources=c.linkup_sources,
        enriched=c.enriched,
        created_at=c.created_at,
    )


# ── Endpoints ─────────────────────────────────────────────────────────────────

@router.post("", response_model=RunResponse)
async def create_run(body: RunCreate, db: AsyncSession = Depends(get_db)):
    run = Run(
        hypothesis=body.hypothesis,
        icp_profile_id=body.icp_profile_id,
        status=RunStatus.draft,
    )
    db.add(run)
    await db.commit()
    await db.refresh(run)
    return _run_to_response(run, [])


@router.get("", response_model=list[RunResponse])
async def list_runs(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Run).order_by(Run.created_at.desc()))
    runs = result.scalars().all()
    responses = []
    for run in runs:
        c_result = await db.execute(select(Company).where(Company.run_id == run.id))
        companies = c_result.scalars().all()
        responses.append(_run_to_response(run, list(companies)))
    return responses


@router.post("/import-csv", response_model=RunResponse)
async def import_csv(file: UploadFile = File(...), db: AsyncSession = Depends(get_db)):
    content = await file.read()
    text = content.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text))

    run = Run(
        hypothesis=f"CSV Import — {file.filename}",
        status=RunStatus.exported,
    )
    db.add(run)
    await db.commit()
    await db.refresh(run)

    count = 0
    seen_domains: set[str] = set()
    for row in reader:
        name = (row.get("Company Name") or "").strip()
        if not name:
            continue

        raw_domain = (row.get("Domain") or "").strip()
        domain: Optional[str] = None
        if raw_domain:
            domain = normalize_domain(raw_domain)
            if not domain:
                domain = None

        if domain:
            if domain in seen_domains:
                continue
            seen_domains.add(domain)

        emp_str = (row.get("Employees") or "").strip()
        employee_count: Optional[int] = None
        if emp_str.lstrip("-").isdigit():
            try:
                employee_count = int(emp_str)
            except ValueError:
                pass

        score_str = (row.get("ICP Score") or "").strip()
        try:
            icp_score = int(score_str) if score_str else 0
        except ValueError:
            icp_score = 0

        icp_tier = (row.get("ICP Tier") or "").strip() or "D"
        funding_stage = (row.get("Funding Stage") or "").strip() or None
        description = (row.get("Outreach Angle") or "").strip() or None

        company = Company(
            run_id=run.id,
            name=name,
            domain=domain,
            employee_count=employee_count,
            funding_stage=funding_stage,
            icp_score=icp_score,
            icp_tier=icp_tier,
            description=description,
            dedup_status="new",
            linkup_sources=[],
            raw_linkup_output="",
            enriched=False,
        )
        db.add(company)
        count += 1

    await db.commit()

    from app.api.export import trigger_gfs_commit
    commit_hash = trigger_gfs_commit(run.id, f"CSV import — {file.filename}", count)
    if commit_hash:
        run.gfs_commit = commit_hash
        await db.commit()
        await db.refresh(run)

    c_result = await db.execute(select(Company).where(Company.run_id == run.id))
    companies = c_result.scalars().all()
    return _run_to_response(run, list(companies))


@router.get("/diff")
async def get_run_diff(run_a: int, run_b: int, db: AsyncSession = Depends(get_db)):
    """
    Compare companies between two runs by run_id.
    SQL-only read — no GFS checkout required.
    For GFS hash-based diff (comparing two commits), use GET /gfs/diff.
    """
    if run_a == run_b:
        raise HTTPException(status_code=400, detail="run_a and run_b must be different")

    result = await compute_run_diff(run_a, run_b, db)
    run_a_obj: Run = result["run_a"]
    run_b_obj: Run = result["run_b"]

    def ser(c: Company) -> dict:
        return _company_to_response(c).model_dump(mode="json")

    return {
        "run_a": {
            "id": run_a_obj.id,
            "gfs_commit": run_a_obj.gfs_commit,
            "hypothesis": run_a_obj.hypothesis,
            "created_at": run_a_obj.created_at.isoformat(),
        },
        "run_b": {
            "id": run_b_obj.id,
            "gfs_commit": run_b_obj.gfs_commit,
            "hypothesis": run_b_obj.hypothesis,
            "created_at": run_b_obj.created_at.isoformat(),
        },
        "summary": result["summary"],
        "added": [ser(c) for c in result["added"]],
        "removed": [ser(c) for c in result["removed"]],
        "changed": [
            {
                "before": ser(item["before"]),
                "after": ser(item["after"]),
                "score_delta": item["score_delta"],
            }
            for item in result["changed"]
        ],
        "unchanged": [ser(c) for c in result["unchanged"]],
    }


@router.post("/{run_id}/re-search")
async def re_search_run(run_id: int, db: AsyncSession = Depends(get_db)):
    """Re-run Linkup on an existing run's hypothesis → new run → GFS commit → diff-ready."""
    result = await db.execute(select(Run).where(Run.id == run_id))
    original = result.scalar_one_or_none()
    if not original:
        raise HTTPException(status_code=404, detail="Run not found")

    from app.services.query_builder import LinkupQuery, infer_depth
    query_text = original.linkup_query or original.refined_hypothesis or original.hypothesis
    lq = LinkupQuery(
        query=query_text,
        depth=original.linkup_depth or infer_depth(query_text),
    )
    companies_data, depth_used = await linkup_svc.discover_prospects(lq)

    new_run = Run(
        hypothesis=f"Re-search: {original.hypothesis}",
        refined_hypothesis=original.refined_hypothesis,
        linkup_query=original.linkup_query,
        linkup_depth=depth_used,
        status=RunStatus.searched,
    )
    db.add(new_run)
    await db.commit()
    await db.refresh(new_run)

    created = []
    for c_data in companies_data:
        company = Company(
            run_id=new_run.id,
            name=c_data.get("name", "Unknown"),
            domain=c_data.get("domain"),
            employee_count=c_data.get("employee_count"),
            country=c_data.get("country"),
            description=c_data.get("description"),
            technologies=c_data.get("technologies", []),
            funding_stage=c_data.get("funding_stage"),
            linkup_sources=c_data.get("sources", []),
            enriched=False,
        )
        db.add(company)
        created.append(company)

    await db.flush()
    for c in created:
        await db.refresh(c)

    companies_dicts = [
        {"id": c.id, "domain": c.domain, "dedup_status": c.dedup_status,
         "first_seen_run_id": c.first_seen_run_id, "first_seen_at": None}
        for c in created
    ]
    annotated = await dedup_svc.check_dedup(companies_dicts, new_run.id, db)
    new_count = 0
    for data in annotated:
        for c in created:
            if c.id == data["id"]:
                c.dedup_status = data["dedup_status"]
                c.domain = data.get("domain", c.domain)
                c.first_seen_run_id = data.get("first_seen_run_id")
                break
        if data["dedup_status"] == "new":
            new_count += 1

    new_run.status = RunStatus.deduped
    await db.commit()

    from app.api.export import trigger_gfs_commit
    commit_hash = trigger_gfs_commit(new_run.id, new_run.hypothesis, new_count)
    if commit_hash:
        new_run.gfs_commit = commit_hash
        await db.commit()

    return {"original_run_id": run_id, "new_run_id": new_run.id}


@router.get("/{run_id}", response_model=RunResponse)
async def get_run(run_id: int, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Run).where(Run.id == run_id))
    run = result.scalar_one_or_none()
    if not run:
        raise HTTPException(status_code=404, detail="Run not found")
    c_result = await db.execute(select(Company).where(Company.run_id == run_id))
    companies = c_result.scalars().all()
    return _run_to_response(run, list(companies))


@router.delete("/{run_id}")
async def delete_run(run_id: int, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Run).where(Run.id == run_id))
    run = result.scalar_one_or_none()
    if not run:
        raise HTTPException(status_code=404, detail="Run not found")
    await db.delete(run)
    await db.commit()
    return {"deleted": True}


@router.post("/{run_id}/challenge")
async def challenge_run(run_id: int, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Run).where(Run.id == run_id))
    run = result.scalar_one_or_none()
    if not run:
        raise HTTPException(status_code=404, detail="Run not found")

    hypothesis_text = run.hypothesis

    async def event_generator():
        full_response = []
        try:
            async for chunk in hypothesis_svc.challenge_hypothesis(hypothesis_text):
                full_response.append(chunk)
                yield f"data: {json.dumps(chunk)}\n\n"
        except Exception as e:
            logger.error(f"Streaming error [{type(e).__name__}]: {e!r}")
            yield f"data: {json.dumps('[ERROR] ' + type(e).__name__ + (': ' + str(e) if str(e) else ''))}\n\n"
        finally:
            complete_response = "".join(full_response)
            if complete_response:
                try:
                    alternatives = hypothesis_svc.extract_alternatives(complete_response)
                    from app.core.database import AsyncSessionLocal
                    async with AsyncSessionLocal() as save_db:
                        save_result = await save_db.execute(
                            select(Run).where(Run.id == run_id)
                        )
                        save_run = save_result.scalar_one_or_none()
                        if save_run:
                            save_run.challenge_response = complete_response
                            save_run.refined_hypothesis = alternatives[0] if alternatives else ""
                            save_run.status = RunStatus.challenged
                            await save_db.commit()
                except Exception as e:
                    logger.error(f"Failed to save challenge response: {e}")
            yield "data: [DONE]\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/{run_id}/build-query")
async def build_query(run_id: int, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Run).where(Run.id == run_id))
    run = result.scalar_one_or_none()
    if not run:
        raise HTTPException(status_code=404, detail="Run not found")

    source = run.refined_hypothesis or run.hypothesis
    lq = qb_svc.build_linkup_query(source)
    run.linkup_query = lq.query
    run.linkup_depth = lq.depth
    await db.commit()
    return {"linkup_query": lq.query, "linkup_depth": lq.depth}


@router.patch("/{run_id}/query")
async def update_query(run_id: int, body: QueryUpdate, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Run).where(Run.id == run_id))
    run = result.scalar_one_or_none()
    if not run:
        raise HTTPException(status_code=404, detail="Run not found")
    run.linkup_query = body.linkup_query
    await db.commit()
    await db.refresh(run)
    c_result = await db.execute(select(Company).where(Company.run_id == run_id))
    companies = c_result.scalars().all()
    return _run_to_response(run, list(companies))


@router.patch("/{run_id}/hypothesis")
async def update_hypothesis(
    run_id: int, body: HypothesisUpdate, db: AsyncSession = Depends(get_db)
):
    """Update refined_hypothesis when user picks an alternative from the challenge page."""
    result = await db.execute(select(Run).where(Run.id == run_id))
    run = result.scalar_one_or_none()
    if not run:
        raise HTTPException(status_code=404, detail="Run not found")
    run.refined_hypothesis = body.refined_hypothesis
    await db.commit()
    return {"refined_hypothesis": run.refined_hypothesis}


@router.post("/{run_id}/search", response_model=SearchResponse)
async def search_run(run_id: int):
    """Discover prospects via Linkup, parse results, and run dedup — all in one step."""
    from app.core.database import AsyncSessionLocal

    # Phase 1: read run info, then release the connection before the external API call
    async with AsyncSessionLocal() as db:
        result = await db.execute(select(Run).where(Run.id == run_id))
        run = result.scalar_one_or_none()
        if not run:
            raise HTTPException(status_code=404, detail="Run not found")
        query_text = run.linkup_query or run.refined_hypothesis or run.hypothesis
        stored_depth = run.linkup_depth
        hypothesis = run.hypothesis
    # connection released here — GFS can restart containers freely during the API call

    # Phase 2: external API call with no DB connection held
    from app.services.query_builder import LinkupQuery, infer_depth
    lq = LinkupQuery(
        query=query_text,
        depth=stored_depth or infer_depth(query_text),
    )
    companies_data, depth_used = await linkup_svc.discover_prospects(lq)

    # Phase 3: fresh connection for all write operations
    async with AsyncSessionLocal() as db:
        result = await db.execute(select(Run).where(Run.id == run_id))
        run = result.scalar_one_or_none()
        if not run:
            raise HTTPException(status_code=404, detail="Run not found")

        # Remove old companies for this run
        old = await db.execute(select(Company).where(Company.run_id == run_id))
        for c in old.scalars().all():
            await db.delete(c)
        await db.flush()

        # Insert new companies
        created = []
        for c_data in companies_data:
            company = Company(
                run_id=run_id,
                name=c_data.get("name", "Unknown"),
                domain=c_data.get("domain"),
                employee_count=c_data.get("employee_count"),
                country=c_data.get("country"),
                description=c_data.get("description"),
                technologies=c_data.get("technologies", []),
                funding_stage=c_data.get("funding_stage"),
                linkup_sources=c_data.get("sources", []),
                enriched=False,
            )
            db.add(company)
            created.append(company)

        await db.flush()
        for c in created:
            await db.refresh(c)

        # Run dedup against previous runs
        companies_dicts = [
            {"id": c.id, "domain": c.domain, "dedup_status": c.dedup_status,
             "first_seen_run_id": c.first_seen_run_id, "first_seen_at": None}
            for c in created
        ]
        annotated = await dedup_svc.check_dedup(companies_dicts, run_id, db)

        new_count = 0
        already_known_count = 0
        for data in annotated:
            c_id = data["id"]
            for c in created:
                if c.id == c_id:
                    c.dedup_status = data["dedup_status"]
                    c.domain = data.get("domain", c.domain)
                    c.first_seen_run_id = data.get("first_seen_run_id")
                    raw_at = data.get("first_seen_at")
                    if raw_at:
                        try:
                            c.first_seen_at = datetime.fromisoformat(raw_at)
                        except ValueError:
                            c.first_seen_at = None
                    else:
                        c.first_seen_at = None
                    break
            if data["dedup_status"] == "new":
                new_count += 1
            elif data["dedup_status"] == "already_known":
                already_known_count += 1

        run.status = RunStatus.deduped
        run.linkup_depth = depth_used
        await db.commit()

        for c in created:
            await db.refresh(c)

        return SearchResponse(
            companies=[_company_to_response(c) for c in created],
            summary={"new": new_count, "already_known": already_known_count},
        )


@router.post("/{run_id}/dedup")
async def dedup_run(run_id: int, db: AsyncSession = Depends(get_db)):
    """Idempotent re-run of dedup for companies already in DB."""
    result = await db.execute(select(Run).where(Run.id == run_id))
    run = result.scalar_one_or_none()
    if not run:
        raise HTTPException(status_code=404, detail="Run not found")

    c_result = await db.execute(select(Company).where(Company.run_id == run_id))
    companies_objs = c_result.scalars().all()

    companies_dicts = [
        {
            "id": c.id,
            "domain": c.domain,
            "dedup_status": c.dedup_status,
            "first_seen_run_id": c.first_seen_run_id,
            "first_seen_at": c.first_seen_at.isoformat() if c.first_seen_at else None,
        }
        for c in companies_objs
    ]

    annotated = await dedup_svc.check_dedup(companies_dicts, run_id, db)

    new_count = 0
    already_known_count = 0
    for data in annotated:
        c_id = data["id"]
        for c in companies_objs:
            if c.id == c_id:
                c.dedup_status = data["dedup_status"]
                c.domain = data.get("domain", c.domain)
                c.first_seen_run_id = data.get("first_seen_run_id")
                raw_at = data.get("first_seen_at")
                if raw_at:
                    try:
                        c.first_seen_at = datetime.fromisoformat(raw_at)
                    except ValueError:
                        c.first_seen_at = None
                else:
                    c.first_seen_at = None
                break
        if data["dedup_status"] == "new":
            new_count += 1
        elif data["dedup_status"] == "already_known":
            already_known_count += 1

    run.status = RunStatus.deduped
    await db.commit()

    return {"new": new_count, "already_known": already_known_count}
