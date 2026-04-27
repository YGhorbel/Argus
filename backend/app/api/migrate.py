import json
import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import text, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_static_db
from app.models.contact import Contact
from app.models.search import Search

logger = logging.getLogger(__name__)
router = APIRouter()

KNOWN_FIELDS = {"name", "domain", "country", "employee_count", "funding_stage", "technologies", "linkedin_url"}


def _coerce(col: str, val):
    """results_json values are Python-native but employee_count may arrive as a string."""
    if val is None or val == "None" or val == "":
        return None
    if col == "employee_count":
        try:
            return int(float(str(val)))
        except (TypeError, ValueError):
            return None
    if col == "technologies":
        if isinstance(val, list):
            return val
        try:
            parsed = json.loads(val)
            if isinstance(parsed, str):
                parsed = json.loads(parsed)
            return parsed
        except Exception:
            return None
    return val


class MigrateRequest(BaseModel):
    search_id: int
    approved_domains: list[str]
    approved_columns: list[str]


@router.post("/migrate")
async def migrate_contacts(
    body: MigrateRequest,
    static_db: AsyncSession = Depends(get_static_db),
):
    """
    Read approved rows from results_json cache (static DB).
    Upsert into contacts table. Known fields go to columns, extras to extra_fields.
    """
    result = await static_db.execute(select(Search).where(Search.id == body.search_id))
    search = result.scalar_one_or_none()
    if not search:
        raise HTTPException(404, f"Search {body.search_id} not found")

    if not body.approved_domains:
        raise HTTPException(400, "No domains approved for migration")

    # results_json always has the complete data Linkup returned — no GFS schema dependency
    all_rows: list[dict] = search.results_json or []
    approved_domain_set = set(body.approved_domains)
    rows = [r for r in all_rows if r.get("domain") in approved_domain_set]

    if not rows:
        raise HTTPException(404, "No matching rows found in search cache")

    approved_col_set = set(body.approved_columns)
    migrated = 0
    skipped = 0

    for row in rows:
        domain = row.get("domain")
        if not domain:
            skipped += 1
            continue

        known = {}
        extra = {}
        for col, val in row.items():
            if col in ("id", "search_id") or col not in approved_col_set:
                continue
            if col in KNOWN_FIELDS:
                coerced = _coerce(col, val)
                if coerced is not None:
                    known[col] = coerced
            else:
                if val is not None and val != "" and val != "None":
                    extra[col] = val

        if not known.get("domain"):
            skipped += 1
            continue

        existing = await static_db.execute(
            select(Contact).where(Contact.domain == domain)
        )
        contact = existing.scalar_one_or_none()

        if contact:
            for k, v in known.items():
                setattr(contact, k, v)
            if extra:
                contact.extra_fields = {**(contact.extra_fields or {}), **extra}
        else:
            contact = Contact(
                first_seen_search_id=body.search_id,
                extra_fields=extra or None,
                **known,
            )
            static_db.add(contact)

        migrated += 1

    await static_db.commit()

    total_result = await static_db.execute(text("SELECT COUNT(*) FROM contacts"))
    total = total_result.scalar()

    logger.info(f"Migration: {migrated} upserted, {skipped} skipped, total={total}")
    return {"migrated": migrated, "skipped": skipped, "contacts_total": total}


@router.get("/contacts")
async def list_contacts(
    q: Optional[str] = None,
    static_db: AsyncSession = Depends(get_static_db),
):
    """List all contacts in the static DB. Optional text filter on name/domain."""
    result = await static_db.execute(
        select(Contact).order_by(Contact.migrated_at.desc())
    )
    contacts = result.scalars().all()

    if q:
        q_lower = q.lower()
        contacts = [
            c for c in contacts
            if q_lower in (c.name or "").lower() or q_lower in (c.domain or "").lower()
        ]

    return [
        {
            "id": c.id,
            "name": c.name,
            "domain": c.domain,
            "country": c.country,
            "employee_count": c.employee_count,
            "funding_stage": c.funding_stage,
            "technologies": c.technologies,
            "linkedin_url": c.linkedin_url,
            "extra_fields": c.extra_fields,
            "first_seen_search_id": c.first_seen_search_id,
            "migrated_at": c.migrated_at.isoformat() if c.migrated_at else None,
        }
        for c in contacts
    ]
