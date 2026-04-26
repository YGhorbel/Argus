import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.models.company import Company
from app.models.icp_profile import ICPProfile
from app.models.run import Run, RunStatus
from app.services.icp_scorer import score_company

logger = logging.getLogger(__name__)
router = APIRouter()


# ── Pydantic schemas ──────────────────────────────────────────────────────────

class ICPProfileCreate(BaseModel):
    name: str
    business_description: str
    signal_weights: dict
    bonuses: dict
    disqualifiers: list
    size_sweet_spot_min: int = 50
    size_sweet_spot_max: int = 500
    is_default: bool = False


class ICPProfileUpdate(BaseModel):
    name: Optional[str] = None
    business_description: Optional[str] = None
    signal_weights: Optional[dict] = None
    bonuses: Optional[dict] = None
    disqualifiers: Optional[list] = None
    size_sweet_spot_min: Optional[int] = None
    size_sweet_spot_max: Optional[int] = None
    is_default: Optional[bool] = None


class ICPProfileResponse(BaseModel):
    id: int
    name: str
    business_description: str
    signal_weights: dict
    bonuses: dict
    disqualifiers: list
    size_sweet_spot_min: int
    size_sweet_spot_max: int
    is_default: bool

    model_config = {"from_attributes": True}


class GenerateProfileRequest(BaseModel):
    business_description: str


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
    icp_score: Optional[int] = None
    icp_tier: Optional[str] = None
    score_breakdown: Optional[dict] = None
    disqualified: bool = False
    disqualification_reason: Optional[str] = None

    model_config = {"from_attributes": True}

    @field_validator("technologies", mode="before")
    @classmethod
    def coerce_technologies(cls, v: object) -> list:
        return v if isinstance(v, list) else []


# ── ICP Profile endpoints ─────────────────────────────────────────────────────

@router.get("/icp-profiles", response_model=list[ICPProfileResponse])
async def list_icp_profiles(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(ICPProfile).order_by(ICPProfile.id))
    return result.scalars().all()


@router.post("/icp-profiles", response_model=ICPProfileResponse)
async def create_icp_profile(
    body: ICPProfileCreate, db: AsyncSession = Depends(get_db)
):
    profile = ICPProfile(**body.model_dump())
    db.add(profile)
    await db.commit()
    await db.refresh(profile)
    return profile


@router.post("/icp-profiles/generate", response_model=ICPProfileResponse)
async def generate_icp_profile(
    body: GenerateProfileRequest, db: AsyncSession = Depends(get_db)
):
    """Generate an ICP profile from a plain-text business description using the LLM."""
    from app.services.icp_scorer import generate_profile_from_description
    profile = await generate_profile_from_description(body.business_description, db)
    return profile


@router.get("/icp-profiles/{profile_id}", response_model=ICPProfileResponse)
async def get_icp_profile(profile_id: int, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(ICPProfile).where(ICPProfile.id == profile_id)
    )
    profile = result.scalar_one_or_none()
    if not profile:
        raise HTTPException(status_code=404, detail="ICP profile not found")
    return profile


@router.put("/icp-profiles/{profile_id}", response_model=ICPProfileResponse)
async def update_icp_profile(
    profile_id: int, body: ICPProfileUpdate, db: AsyncSession = Depends(get_db)
):
    result = await db.execute(
        select(ICPProfile).where(ICPProfile.id == profile_id)
    )
    profile = result.scalar_one_or_none()
    if not profile:
        raise HTTPException(status_code=404, detail="ICP profile not found")

    for field, value in body.model_dump(exclude_none=True).items():
        setattr(profile, field, value)

    await db.commit()
    await db.refresh(profile)
    return profile


@router.put("/icp-profiles/{profile_id}/set-default")
async def set_default_profile(profile_id: int, db: AsyncSession = Depends(get_db)):
    # Clear all defaults
    result = await db.execute(select(ICPProfile).where(ICPProfile.is_default == True))  # noqa: E712
    for p in result.scalars().all():
        p.is_default = False
    # Set new default
    result2 = await db.execute(select(ICPProfile).where(ICPProfile.id == profile_id))
    profile = result2.scalar_one_or_none()
    if not profile:
        raise HTTPException(status_code=404, detail="ICP profile not found")
    profile.is_default = True
    await db.commit()
    return {"default_profile_id": profile_id}


# ── Scoring endpoint ──────────────────────────────────────────────────────────

@router.post("/runs/{run_id}/score")
async def score_run(
    run_id: int,
    profile_id: Optional[int] = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(Run).where(Run.id == run_id))
    run = result.scalar_one_or_none()
    if not run:
        raise HTTPException(status_code=404, detail="Run not found")

    # Resolve profile: query param → run's profile → default
    if profile_id:
        profile_result = await db.execute(
            select(ICPProfile).where(ICPProfile.id == profile_id)
        )
        profile = profile_result.scalar_one_or_none()
    elif run.icp_profile_id:
        profile_result = await db.execute(
            select(ICPProfile).where(ICPProfile.id == run.icp_profile_id)
        )
        profile = profile_result.scalar_one_or_none()
    else:
        profile_result = await db.execute(
            select(ICPProfile).where(ICPProfile.is_default == True).limit(1)  # noqa: E712
        )
        profile = profile_result.scalar_one_or_none()

    if not profile:
        raise HTTPException(
            status_code=400,
            detail="No ICP profile found. Create one first.",
        )

    c_result = await db.execute(select(Company).where(Company.run_id == run_id))
    companies = c_result.scalars().all()

    scored_count = 0
    for company in companies:
        sc, tier, breakdown, disq, disq_reason, _rationale = score_company(company, profile)
        company.icp_score = sc
        company.icp_tier = tier
        company.score_breakdown = breakdown
        company.disqualified = disq
        company.disqualification_reason = disq_reason
        scored_count += 1

    run.status = RunStatus.scored
    await db.commit()

    return {"scored": scored_count, "profile_used": profile.name}


@router.get("/runs/{run_id}/companies", response_model=list[CompanyResponse])
async def get_run_companies(
    run_id: int,
    include_known: bool = Query(default=False),
    min_tier: str = Query(default="D"),
    db: AsyncSession = Depends(get_db),
):
    query = select(Company).where(Company.run_id == run_id)

    if not include_known:
        query = query.where(Company.dedup_status != "already_known")

    tier_order = {"A": 0, "B": 1, "C": 2, "D": 3}
    min_tier_rank = tier_order.get(min_tier.upper(), 3)

    result = await db.execute(query.order_by(Company.icp_score.desc().nullslast()))
    companies = result.scalars().all()

    filtered = []
    for c in companies:
        tier_rank = tier_order.get(c.icp_tier or "D", 3)
        if tier_rank <= min_tier_rank:
            filtered.append(c)

    return filtered
