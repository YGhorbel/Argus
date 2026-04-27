import json
import logging
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_static_db, get_gfs_db
from app.models.search import Search
from app.services import linkup as linkup_svc
from app.services import gfs_service
from app.services.query_builder import build_linkup_query
from app.services.schema_sync import sync_and_insert

logger = logging.getLogger(__name__)
router = APIRouter()


class SearchRequest(BaseModel):
    intent: str


class SearchResponse(BaseModel):
    id: int
    intent: str
    linkup_query: Optional[str]
    linkup_depth: Optional[str]
    result_count: int
    gfs_commit_hash: Optional[str]
    schema_snapshot: Optional[dict]
    created_at: datetime

    model_config = {"from_attributes": True}


@router.post("/research/search", response_model=SearchResponse)
async def run_search(
    body: SearchRequest,
    static_db: AsyncSession = Depends(get_static_db),
    gfs_db: AsyncSession = Depends(get_gfs_db),
):
    """
    1. Build Linkup query from intent
    2. Call Linkup → structured results
    3. Create Search metadata record in static DB
    4. Sync results schema and insert into GFS DB
    5. gfs commit → store hash
    """
    linkup_query = build_linkup_query(body.intent)
    # Always use deep — product requirement: max signal quality on every search
    from app.services.query_builder import LinkupQuery as LQ
    linkup_query = LQ(query=linkup_query.query, depth="deep")

    companies, depth = await linkup_svc.discover_prospects(linkup_query)

    search = Search(
        intent=body.intent,
        linkup_query=linkup_query.query,
        linkup_depth=depth,
        result_count=len(companies),
        created_at=datetime.utcnow(),
    )
    static_db.add(search)
    await static_db.commit()
    await static_db.refresh(search)

    columns = await sync_and_insert(companies, search.id, gfs_db)
    search.schema_snapshot = {"columns": columns, "count": len(companies)}
    search.results_json = companies  # cache in static DB — always accessible without GFS

    hash_ = gfs_service.commit(
        f"Search #{search.id}: {body.intent[:60]} — {len(companies)} results"
    )
    search.gfs_commit_hash = hash_

    await static_db.commit()
    await static_db.refresh(search)

    return search


@router.get("/research/searches")
async def list_searches(static_db: AsyncSession = Depends(get_static_db)):
    """Return all searches, newest first."""
    result = await static_db.execute(
        select(Search).order_by(Search.created_at.desc())
    )
    searches = result.scalars().all()
    return [
        {
            "id": s.id,
            "intent": s.intent,
            "result_count": s.result_count,
            "gfs_commit_hash": s.gfs_commit_hash,
            "schema_snapshot": s.schema_snapshot,
            "has_cache": s.results_json is not None,
            "created_at": s.created_at.isoformat(),
        }
        for s in searches
    ]


@router.get("/research/searches/{search_id}/results")
async def get_search_results(
    search_id: int,
    static_db: AsyncSession = Depends(get_static_db),
    gfs_db: AsyncSession = Depends(get_gfs_db),
):
    """Read results from GFS DB for a specific search."""
    from sqlalchemy import text

    result = await static_db.execute(select(Search).where(Search.id == search_id))
    search = result.scalar_one_or_none()
    if not search:
        raise HTTPException(404, f"Search {search_id} not found")

    # Fast path: serve from static DB cache (no GFS needed)
    if search.results_json:
        rows = search.results_json
        cols = list(rows[0].keys()) if rows else []
        return {"search_id": search_id, "columns": cols, "rows": rows, "count": len(rows), "source": "cache"}

    # Fallback: read from GFS DB (requires correct commit checked out)
    try:
        rows_result = await gfs_db.execute(
            text("SELECT * FROM results WHERE search_id = :sid ORDER BY id"),
            {"sid": search_id},
        )
        cols = list(rows_result.keys())
        data = [dict(zip(cols, row)) for row in rows_result.fetchall()]
        return {"search_id": search_id, "columns": cols, "rows": data, "count": len(data), "source": "gfs"}
    except Exception as e:
        logger.warning(f"Could not read results for search {search_id}: {e}")
        return {"search_id": search_id, "columns": [], "rows": [], "count": 0, "source": "error"}


# ── Static DB schema ─────────────────────────────────────────────────────────

@router.get("/research/schema")
async def get_static_schema(static_db: AsyncSession = Depends(get_static_db)):
    """Return the current contacts table column definitions."""
    from sqlalchemy import text
    result = await static_db.execute(text("""
        SELECT column_name, data_type, is_nullable, column_default
        FROM information_schema.columns
        WHERE table_name = 'contacts' AND table_schema = 'public'
        ORDER BY ordinal_position
    """))
    return [
        {"column": r[0], "type": r[1], "nullable": r[2], "default": r[3]}
        for r in result.fetchall()
    ]


# ── Migration script generation ───────────────────────────────────────────────

_MIGRATION_SYSTEM = """You are a senior PostgreSQL DBA generating a migration script for a B2B prospecting database.

Output ONLY valid PostgreSQL SQL — absolutely no markdown, no code blocks, no explanations outside of SQL comments (--).

Rules:
1. Add new columns with: ALTER TABLE contacts ADD COLUMN IF NOT EXISTS <col> TEXT;
2. For new contacts use: INSERT INTO contacts (..., migrated_at, created_at) VALUES (..., NOW(), NOW()) ON CONFLICT (domain) DO UPDATE SET <fields> = EXCLUDED.<fields>;
3. For changed contacts that already exist: UPDATE contacts SET <fields> WHERE domain = '<domain>';
4. Escape string values with single quotes. Double any apostrophes inside strings (O''Brien).
5. Array/JSON values: store as JSON text e.g. '["mysql","postgresql"]'
6. Start with a clear comment block summarizing what the migration does.
7. Group statements by section with comments: -- ADD COLUMNS, -- INSERT NEW CONTACTS, -- UPDATE CHANGED CONTACTS
8. contacts table unique key is domain (varchar). Always use ON CONFLICT (domain).
9. Always include migrated_at = NOW() for all INSERT statements."""


class MigrateScriptRequest(BaseModel):
    search_id: int
    domains: list[str]
    new_columns: list[str]
    rows: list[dict]
    existing_schema: list[dict]


class ExecuteMigrationRequest(BaseModel):
    sql: str


@router.post("/research/migrate-script")
async def generate_migration_script(body: MigrateScriptRequest):
    """Stream an LLM-generated SQL migration script."""
    from app.services import llm as llm_svc

    schema_summary = ", ".join(f"{c['column']} ({c['type']})" for c in body.existing_schema)

    # Build compact row data for selected domains only
    selected_rows = [r for r in body.rows if r.get("domain") in set(body.domains)]

    # Clean rows — keep only non-null, non-id fields
    def clean_row(row: dict) -> dict:
        skip = {"id", "search_id"}
        return {k: v for k, v in row.items() if k not in skip and v is not None and v != "None" and v != ""}

    rows_summary = json.dumps([clean_row(r) for r in selected_rows], indent=2)

    user = f"""Generate a PostgreSQL migration script with these requirements:

Current contacts table columns:
{schema_summary}

New columns to add (if any):
{json.dumps(body.new_columns) if body.new_columns else "None"}

Companies to migrate ({len(selected_rows)} total):
{rows_summary}

Write the complete SQL migration script now."""

    async def generate():
        try:
            async for chunk in llm_svc.stream("migrate", _MIGRATION_SYSTEM, user):
                yield f"data: {json.dumps({'chunk': chunk})}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)})}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/research/execute-migration")
async def execute_migration(
    body: ExecuteMigrationRequest,
    static_db: AsyncSession = Depends(get_static_db),
):
    """Execute a SQL migration script against the static contacts database."""
    from sqlalchemy import text

    sql = body.sql.strip()
    if not sql:
        raise HTTPException(400, "Empty SQL")

    # Primary DML keywords that are valid standalone statement openers
    _PRIMARY = (
        "alter table contacts", "insert into contacts",
        "update contacts", "begin", "commit", "end",
    )
    # Continuation clauses that are never valid standalone statements.
    # When the LLM emits prose like "ON CONFLICT handles …" after the last
    # semicolon, split-by-semicolon surfaces it as a fake "statement".
    # Discard these silently instead of executing or rejecting loudly.
    _CONTINUATION = (
        "on conflict", "do update", "do nothing",
        "set ", "values", "returning",
    )

    raw_statements = [s.strip() for s in sql.split(";")]
    statements = []
    for s in raw_statements:
        code_lines = [l.strip() for l in s.splitlines()
                      if l.strip() and not l.strip().startswith("--")]
        if not code_lines:
            continue
        first = code_lines[0].lower()
        if any(first.startswith(p) for p in _PRIMARY):
            statements.append(s)
        elif any(first.startswith(c) for c in _CONTINUATION):
            # LLM split a clause (ON CONFLICT, DO UPDATE …) off its parent
            # statement with a stray semicolon. Reattach it so the SQL stays
            # valid — e.g. INSERT … VALUES … \n ON CONFLICT … DO UPDATE …
            if statements:
                statements[-1] = statements[-1] + "\n" + s
            # orphaned continuation with no parent → prose fragment, discard
        else:
            raise HTTPException(400, f"Disallowed statement: {first[:80]}")

    if not statements:
        raise HTTPException(400, "No executable statements found")

    try:
        for stmt in statements:
            await static_db.execute(text(stmt))
        await static_db.commit()
        return {
            "success": True,
            "statements": len(statements),
            "message": f"Executed {len(statements)} statement(s) successfully",
        }
    except Exception as e:
        await static_db.rollback()
        return {"success": False, "statements": 0, "message": str(e)}


# ── LLM analysis ──────────────────────────────────────────────────────────────

_ANALYZE_SYSTEM = """You are a B2B sales intelligence analyst. Analyze the provided search results and produce a concise, structured analysis. Be direct and specific — name companies, cite signals, skip filler.

Output format (use exactly these section headers with ##):

## SIGNALS
2-4 bullet observations about what's interesting in this data. Be specific about company names, tech stacks, funding stages.

## TOP PICKS
3-5 companies to prioritize. For each, one line: domain — reason (specific signal that makes them ICP fit).

## WATCH LIST
1-3 companies with interesting changes or partial signals worth monitoring later.

## MIGRATE NOW
Exact domains to migrate to the contacts database, one per line, prefixed with ✓
Only include strong ICP matches. If comparing two searches, only include net-new additions."""

class AnalyzeRequest(BaseModel):
    results_a: list[dict]
    results_b: list[dict] = []
    context: str = ""


@router.post("/research/analyze")
async def analyze_results(body: AnalyzeRequest):
    """Stream LLM analysis of search results or a diff between two searches."""
    from app.services import llm as llm_svc

    def _clean(rows: list[dict]) -> list[dict]:
        skip = {"id", "search_id"}
        return [{k: v for k, v in r.items() if k not in skip and v} for r in rows[:40]]

    parts = [f"Search A ({len(body.results_a)} companies):\n{json.dumps(_clean(body.results_a), indent=2)}"]
    if body.results_b:
        parts.append(f"\nSearch B ({len(body.results_b)} companies):\n{json.dumps(_clean(body.results_b), indent=2)}")

    user = "\n".join(parts)
    if body.context:
        user += f"\n\nContext: {body.context}"

    async def generate():
        try:
            async for chunk in llm_svc.stream("analyze", _ANALYZE_SYSTEM, user):
                yield f"data: {json.dumps({'chunk': chunk})}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)})}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
