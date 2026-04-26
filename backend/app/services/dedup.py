import tldextract
from datetime import datetime
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.models.company import Company


def normalize_domain(domain: str) -> str:
    """Strip www and subdomains using tldextract."""
    extracted = tldextract.extract(domain)
    if extracted.domain and extracted.suffix:
        return f"{extracted.domain}.{extracted.suffix}"
    return domain.lower().strip()


async def check_dedup(
    companies: list[dict], current_run_id: int, db: AsyncSession
) -> list[dict]:
    """
    For each company, check if its domain exists in companies from PREVIOUS runs
    (not the current run). Sets dedup_status, first_seen_run_id, first_seen_at
    on each company dict. Returns the annotated list.
    """
    for company in companies:
        domain = company.get("domain")
        if not domain:
            company["dedup_status"] = "new"
            company["first_seen_run_id"] = None
            company["first_seen_at"] = None
            continue

        normalized = normalize_domain(domain)
        company["domain"] = normalized

        result = await db.execute(
            select(Company)
            .where(Company.domain == normalized)
            .where(Company.run_id != current_run_id)
            .order_by(Company.created_at.asc())
            .limit(1)
        )
        existing = result.scalar_one_or_none()

        if existing:
            company["dedup_status"] = "already_known"
            company["first_seen_run_id"] = existing.run_id
            company["first_seen_at"] = (
                existing.created_at.isoformat() if existing.created_at else None
            )
        else:
            company["dedup_status"] = "new"
            company["first_seen_run_id"] = None
            company["first_seen_at"] = None

    return companies
