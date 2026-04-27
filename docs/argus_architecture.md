# Argus — Architecture & Integration Guide

> How Linkup and GFS are used inside Argus: every decision, every data flow, every tradeoff.

---

## Overview

Argus is a B2B prospecting intelligence platform built on two external services:

| Service | Role |
|---|---|
| **Linkup** | Web search engine — discovers companies from natural-language intent |
| **GFS** (Git For Schema) | Database version control — immutably stores every search result set |

These two services are composed around a **dual-database architecture**:

```
User intent
    │
    ▼
┌──────────────────────────────────────────────────────────┐
│                      BACKEND (FastAPI)                   │
│                                                          │
│  intent ──► query_builder ──► Linkup API                │
│                                    │                     │
│                                    ▼                     │
│                             companies[] ◄── structured  │
│                                    │        extraction   │
│                     ┌──────────────┤                     │
│                     │              │                     │
│                     ▼              ▼                     │
│              STATIC DB          GFS DB                   │
│         (port 5432)         (dynamic port)               │
│         contacts             results table               │
│         searches             schema evolves              │
│         results_json         per search                  │
└──────────────────────────────────────────────────────────┘
```

---

## Part 1 — Linkup Integration

### What Linkup is

Linkup is an agentic web search engine. Unlike keyword search, it interprets a natural-language query, executes multi-step retrieval (scraping job postings, engineering blogs, LinkedIn, Crunchbase), and returns structured, grounded results. It is used in Argus exclusively for company discovery.

### Depth strategy: always `deep`

Argus forces `depth="deep"` on every search regardless of the user's intent text:

```python
# backend/app/api/research.py
linkup_query = build_linkup_query(body.intent)
linkup_query = LinkupQuery(query=linkup_query.query, depth="deep")
```

**Why:** Deep research cross-references job postings, engineering blogs, and company pages before returning results. Standard depth returns fewer confirmed signals per company. For a B2B prospecting tool where signal quality is the product, the latency cost (30–90s vs 5–15s) is acceptable.

Linkup depth definitions:
- `standard` — single-pass retrieval, ~5–15s
- `deep` — multi-step agentic retrieval, scrapes and cross-references multiple sources, ~30–90s

### Query construction

Before calling Linkup, the user's natural-language intent is expanded into a full research prompt by `query_builder.py`. The builder adds:

1. **Role framing** — "You are an expert B2B sales intelligence researcher"
2. **Explicit research steps** — search, cross-reference job postings, scrape engineering blogs
3. **Evidence requirement** — only return companies with confirmed, not inferred, technology signals
4. **Extraction specification** — exactly what fields to return per company

```python
# backend/app/services/query_builder.py
# deep path (always used)
query = f"""You are an expert B2B sales intelligence researcher.

Your goal is to build a qualified list of companies matching this profile:
{hypothesis}

Follow these steps in order:

Step 1 — Search for companies matching the profile...
Step 2 — For each company found, scrape their job postings page and engineering blog...
Step 3 — Cross-reference: only keep companies where BOTH of the following are true:
  a) They match the size, geography, and industry in the profile
  b) You found concrete evidence of the target technologies
...
"""
```

### Structured output extraction

Linkup is called with `output_type="structured"` and a Pydantic schema. This means Linkup's own LLM does the extraction — Argus does not run a secondary LLM parse on the results (unlike earlier architectures).

```python
# backend/app/services/linkup.py
class _CompanyExtract(BaseModel):
    name: str
    domain: Optional[str]
    employee_count: Optional[int]
    country: Optional[str]
    technologies: list[str]
    funding_stage: Optional[str]
    description: Optional[str]
    sources: list[str]
    extra_signals: dict[str, Any]   # any additional signals Linkup found

class _CompaniesExtract(BaseModel):
    companies: list[_CompanyExtract]

response = client.search(
    query=query_text,
    depth="deep",
    output_type="structured",
    structured_output_schema=_CompaniesExtract,
    include_sources=True,
)
```

### Deduplication

Linkup sometimes returns the same company from multiple sources. After extraction, Argus deduplicates by domain before storing:

```python
seen_domains: set[str] = set()
result: list[dict] = []
for c in companies:
    d = c.model_dump()
    # Flatten extra_signals into the top-level dict so schema_sync
    # creates a GFS column for every signal Linkup returned.
    extra = d.pop("extra_signals", None) or {}
    d.update(extra)
    domain = (d.get("domain") or "").lower().strip()
    if domain and domain in seen_domains:
        continue
    if domain:
        seen_domains.add(domain)
    result.append(d)
```

### What Linkup returns (per company)

| Field | Type | Notes |
|---|---|---|
| `name` | string | Company name |
| `domain` | string | Bare domain, no `www` |
| `employee_count` | int \| null | Approximate, often null |
| `country` | string \| null | Inferred from TLD if not found |
| `technologies` | string[] | Databases, CI tools, cloud infra, etc. |
| `funding_stage` | string \| null | Seed / Series A / Series B / etc. |
| `description` | string \| null | One-sentence fit explanation |
| `sources` | string[] | Source URLs where signals were found |
| `extra_signals` | dict | Any additional signals found — `open_roles`, `ci_cd_tools`, `containerization`, `engineering_team_size`, etc. Keys are lowercase_underscore. Flattened into top-level columns before storage. |

### Linkup API call summary

```python
from linkup import LinkupClient

client = LinkupClient(api_key=settings.linkup_api_key)
response = client.search(
    query=query_text,           # expanded research prompt
    depth="deep",               # always deep
    output_type="structured",   # structured JSON extraction
    structured_output_schema=_CompaniesExtract,
    include_sources=True,       # attach source URLs
)
```

---

## Part 2 — GFS Integration

### What GFS is

GFS (Git For Schema) brings Git-style version control to PostgreSQL databases. It manages Docker containers and uses copy-on-write snapshots to create immutable, commit-able database states. Key properties:

- Every `gfs commit` creates an immutable snapshot of the database
- `gfs checkout <hash>` restores the database to that exact state (and changes the container's TCP port)
- `gfs schema diff` shows structural changes between two commits
- The live database connection string changes on every checkout — the port is dynamic

### The dynamic port problem

This is the central engineering challenge of the GFS integration. Every `gfs checkout` restarts the Postgres container at a new ephemeral port. Argus solves this with three mechanisms:

**1. URL discovery via `gfs status`**

The GFS DB URL is never hardcoded. It is resolved at runtime by calling `gfs status --output json` which returns the live connection string:

```python
# backend/app/core/database.py
result = subprocess.run(
    ["gfs", "status", "--output", "json"],
    capture_output=True, text=True, timeout=5,
)
data = json.loads(result.stdout)
raw = data["compute"]["connection_string"]  # e.g. postgresql://postgres:postgres@localhost:55268/postgres
url = raw.replace("postgresql://", "postgresql+asyncpg://", 1)
```

**2. TTL cache (10 seconds)**

`gfs status` is a subprocess call — calling it on every SQL query would be unacceptably slow. Argus caches the URL for 10 seconds and re-reads it on cache expiry:

```python
_gfs_url_cache: str | None = None
_gfs_url_ts: float = 0.0
_GFS_URL_TTL = 10.0

def get_gfs_url(force: bool = False) -> str:
    now = time.monotonic()
    if _gfs_url_cache and not force and (now - _gfs_url_ts) < _GFS_URL_TTL:
        return _gfs_url_cache
    # ... call gfs status, cache result
```

**3. NullPool — no connection reuse**

The GFS DB engine uses `NullPool` — every SQL session opens a fresh TCP connection and closes it immediately. This means a port change mid-session only affects that one request, not a pool of stale connections:

```python
async def get_gfs_db() -> AsyncGenerator[AsyncSession, None]:
    url = get_gfs_url()
    engine = create_async_engine(
        url, echo=False, poolclass=NullPool,
        connect_args={"statement_cache_size": 0},
    )
    factory = async_sessionmaker(bind=engine, ...)
    session = factory()
    try:
        yield session
    finally:
        await session.close()
        await engine.dispose()  # releases socket immediately
```

When a `ConnectionRefusedError` is raised (port changed mid-request), the exception handler clears the URL cache so the next request reads the new port:

```python
# backend/app/main.py
@app.exception_handler(ConnectionRefusedError)
async def connection_refused_handler(request, exc):
    clear_gfs_url_cache()
    return JSONResponse(503, {"detail": "GFS DB port changed, retry"})
```

### The commit-per-search pattern

Every search creates exactly one GFS commit. The commit message encodes the search metadata:

```
Search #3: European B2B SaaS companies 200-800 employees using Po… — 24 results
```

This gives Argus a complete, queryable history of every search ever run. The GFS log becomes the audit trail.

```python
# backend/app/api/research.py
hash_ = gfs_service.commit(
    f"Search #{search.id}: {body.intent[:60]} — {len(companies)} results"
)
search.gfs_commit_hash = hash_
```

The commit hash is stored in the static DB `searches` table, linking the two databases.

### Schema evolution — the key GFS value

The `results` table in the GFS DB has no fixed schema. Its columns are determined by what Linkup returns for each search. `schema_sync.py` manages this:

**Step 1 — Detect all columns across all rows**
```python
all_keys: set[str] = set()
for row in results:
    all_keys.update(k for k in row.keys() if k != "id")
```

**Step 2 — CREATE TABLE IF NOT EXISTS with detected columns**
```sql
CREATE TABLE IF NOT EXISTS results (
    id SERIAL PRIMARY KEY,
    "search_id" INTEGER,
    "name" TEXT,
    "domain" TEXT,
    "employee_count" TEXT,
    "technologies" TEXT,
    ... (whatever Linkup returned)
)
```

**Step 3 — ALTER TABLE for any new columns in subsequent searches**
```python
for col, dtype in all_col_defs.items():
    if col not in existing_cols:
        await gfs_db.execute(text(f'ALTER TABLE results ADD COLUMN "{col}" {dtype}'))
```

**Step 4 — INSERT rows** (all values serialized to TEXT except `search_id`)

The result: if Search #1 returns `{name, domain, technologies}` and Search #4 returns `{name, domain, technologies, description, ci_tools}`, the `results` table grows transparently. Each GFS commit captures the exact schema state at that search.

### Schema serialization rules

All column values are serialized to string before insertion because all dynamic columns are `TEXT`:

```python
for k, v in data.items():
    if isinstance(v, (list, dict)):
        serialized[k] = json.dumps(v)   # arrays become JSON strings
    elif v is None:
        serialized[k] = None
    elif k == "search_id":
        serialized[k] = int(v)           # only INTEGER column
    else:
        serialized[k] = str(v)           # everything else → TEXT
```

This means `technologies: ["postgresql", "gitlab"]` is stored as `'["postgresql", "gitlab"]'` in the GFS DB. The compare view parses this back when displaying.

### GFS schema diff (derived from static DB, no subprocess)

Schema changes between two searches are derived from the `schema_snapshot` field stored on each `Search` record in the static DB — a simple set difference, no GFS subprocess call needed:

```python
# backend/app/api/gfs_router.py
cols_a = set((search_a.schema_snapshot or {}).get("columns", []))
cols_b = set((search_b.schema_snapshot or {}).get("columns", []))
schema_changes = {
    "added_columns":   sorted(cols_b - cols_a),
    "removed_columns": sorted(cols_a - cols_b),
}
```

`schema_snapshot` is populated at search time in `run_search()`:
```python
search.schema_snapshot = {"columns": columns, "count": len(companies)}
```
where `columns` is the list returned by `schema_sync.sync_and_insert()` — the actual column names written into the GFS `results` table for that search.

`gfs_service.schema_diff()` still exists in `gfs_service.py` and can be called for raw GFS schema introspection, but the diff endpoint no longer uses it.

### The diff endpoint — pure SQL, no checkout

The diff endpoint (`GET /gfs/diff`) was redesigned to use only the static DB:

```python
# backend/app/api/gfs_router.py
@router.get("/diff")
async def gfs_diff(
    hash_a: str, hash_b: str,
    static_db: AsyncSession = Depends(get_static_db),
):
    # Look up searches by 7-char commit hash
    search_a = await static_db.execute(
        select(Search).where(Search.gfs_commit_hash == hash_a[:7])
    )
    search_b = await static_db.execute(
        select(Search).where(Search.gfs_commit_hash == hash_b[:7])
    )

    # Data from results_json cache — no GFS read
    companies_a = search_a.results_json or []
    companies_b = search_b.results_json or []

    # Schema diff from schema_snapshot — no GFS subprocess
    cols_a = set((search_a.schema_snapshot or {}).get("columns", []))
    cols_b = set((search_b.schema_snapshot or {}).get("columns", []))
    ...
```

**What was removed:**
- `_checkout_lock` — no concurrent checkout risk, no serialization needed
- `_read_results_at()` inner function — replaced by `search.results_json`
- 5-attempt retry loop per hash — not needed, static DB is always available
- `asyncio.to_thread(gfs_service.checkout, ...)` — no checkout at all
- `asyncio.to_thread(gfs_service.schema_diff, ...)` — replaced by set difference
- `asyncio.to_thread(gfs_service.get_log, ...)` — metadata comes from `search.intent` / `search.created_at`
- `try/finally` to restore `main` — nothing to restore

Response time: **~5ms** (two indexed SQL lookups) vs the previous **10–20s** (three Docker container restarts + retry loops).

GFS checkout is still used by the `POST /gfs/checkout` endpoint for time-travel (clicking "view" on a commit in the log). The checkout machinery (`recreate_gfs_engine`, `NullPool`, URL cache) stays in place for that use case.

---

## Part 3 — Dual Database Architecture

### Why two databases

| | Static DB (port 5432) | GFS DB (dynamic port) |
|---|---|---|
| **What** | PostgreSQL via Docker Compose | PostgreSQL via GFS-managed container |
| **Schema** | Fixed (SQLAlchemy models) | Evolves per search |
| **URL** | Stable, from `.env` | Dynamic, from `gfs status` |
| **Connection** | Standard pool (pool_size=5) | NullPool (per-request) |
| **Contents** | `contacts`, `searches` | `results` |
| **Persistence** | Permanent | GFS-versioned |

### Static DB tables

**`searches`** — metadata for every search run

| Column | Type | Description |
|---|---|---|
| `id` | integer | Primary key |
| `intent` | text | Raw user input |
| `linkup_query` | text | Expanded Linkup research prompt |
| `linkup_depth` | varchar(16) | Always `"deep"` |
| `result_count` | integer | Number of companies returned |
| `gfs_commit_hash` | varchar(64) | 7-char hash linking to GFS commit |
| `schema_snapshot` | json | `{"columns": [...], "count": N}` |
| `results_json` | json | Full Linkup results cached here |
| `created_at` | timestamp | Search creation time |

**`contacts`** — production contact database (migrated from searches)

| Column | Type | Description |
|---|---|---|
| `id` | integer | Primary key |
| `name` | varchar | Company name |
| `domain` | varchar | Unique — the dedup key |
| `country` | varchar | Country/region |
| `employee_count` | integer | Headcount |
| `funding_stage` | varchar | Series A / B / etc. |
| `technologies` | json | Array of tech slugs |
| `linkedin_url` | varchar | Company LinkedIn URL |
| `extra_fields` | json | Any Linkup fields not in schema |
| `first_seen_search_id` | integer | Which search first found this company |
| `migrated_at` | timestamp | When upserted from search cache |
| `created_at` | timestamp | Record creation time |

### GFS DB table

**`results`** — dynamic schema, one row per company per search

| Column | Type | Description |
|---|---|---|
| `id` | serial | Primary key |
| `search_id` | integer | Links to `searches.id` in static DB |
| `name` | text | Company name |
| `domain` | text | Company domain |
| `*` | text | Any column Linkup returned |

The schema of this table grows over time. Each GFS commit captures it at a point in time.

### The `results_json` cache

`searches.results_json` stores the full Linkup results JSON in the static DB. This was added so search results can be viewed at any time without requiring:
- The GFS DB to be running
- The correct GFS commit to be checked out

```python
search.results_json = companies  # cache in static DB
```

The `get_search_results` endpoint uses the cache as a fast path:

```python
if search.results_json:
    rows = search.results_json
    return {"rows": rows, "source": "cache"}
# fallback: query GFS DB
```

This means GFS is only required for the schema-diff and compare features, not for basic result browsing.

---

## Part 4 — End-to-End Data Flow

### Search flow (POST /research/search)

```
User types: "European B2B SaaS using PostgreSQL 200-800 employees"
              │
              ▼
    query_builder.build_linkup_query(intent)
    → Expands into a 300-word deep research prompt
              │
              ▼ forced depth="deep"
    linkup_svc.discover_prospects(linkup_query)
    → Linkup executes multi-step agentic search (~60s)
    → Returns _CompaniesExtract (structured JSON)
    → Deduplicates by domain
    → Returns list[dict], "deep"
              │
              ▼
    static_db: INSERT INTO searches (intent, linkup_query, linkup_depth, result_count)
    → search.id = 4
              │
              ▼
    schema_sync.sync_and_insert(companies, search_id=4, gfs_db)
    → CREATE TABLE IF NOT EXISTS results (search_id INTEGER, name TEXT, domain TEXT, ...)
    → ALTER TABLE ADD COLUMN for any new columns
    → INSERT 24 rows into GFS DB
              │
              ▼
    gfs_service.commit("Search #4: European B2B SaaS… — 24 results")
    → gfs commit -m "..."
    → Returns hash "a3f7b2e"
              │
              ▼
    static_db: UPDATE searches SET
        schema_snapshot = {"columns": [...], "count": 24},
        results_json = [{...}, ...],   ← full cache
        gfs_commit_hash = "a3f7b2e"
              │
              ▼
    Returns SearchResponse to frontend
```

### Compare + diff flow (GET /gfs/diff)

```
User selects Search #2 (hash: "c1d2e3f") and Search #4 (hash: "a3f7b2e")
              │
              ▼
    static_db: SELECT * FROM searches WHERE gfs_commit_hash = 'c1d2e3f'
    → search_a: intent, schema_snapshot, results_json
    static_db: SELECT * FROM searches WHERE gfs_commit_hash = 'a3f7b2e'
    → search_b: intent, schema_snapshot, results_json
              │
              ▼
    Schema diff from schema_snapshot (set difference, no subprocess):
    cols_a = {"name", "domain", "employee_count", "technologies"}
    cols_b = {"name", "domain", "employee_count", "technologies", "description", "ci_tools"}
    → added_columns:   ["ci_tools", "description"]
    → removed_columns: []
              │
              ▼
    Data diff from results_json (in-memory set operations):
    - added:     domains in #4 but not #2 → 8 companies
    - removed:   domains in #2 but not #4 → 2 companies
    - changed:   domains in both, values differ → 3 companies
    - unchanged: domains in both, identical → 13 companies
              │
              ▼
    Returns diff + schema_changes to frontend
    Total time: ~5ms (two indexed SQL lookups + in-memory diff)
```

No GFS subprocess is called. No Docker container is restarted. The data was cached in `results_json` and `schema_snapshot` when the search originally ran.

### Migration flow (POST /research/migrate-script → POST /migrate)

```
User selects rows + new columns in CompareView
              │
              ▼
    POST /research/migrate-script
    → llm.stream("migrate", _MIGRATION_SYSTEM, compact_data)
    → Streams SQL for review (ALTER TABLE … / INSERT … ON CONFLICT …)
    → User reads the script — it is informational, not executed directly
              │
              ▼
    User clicks "run migration →"
              │
              ▼
    POST /migrate  (approved_domains, approved_columns, search_id)
              │
              ▼
    Read rows from search.results_json  ← static DB cache, always complete
    → No GFS DB read, no schema evolution dependency
    → Filter to approved_domains
              │
              ▼
    For each row:
      known fields (name, domain, country, employee_count,
                    funding_stage, technologies, linkedin_url)
          → coerced to Contact model types → setattr / Contact(**known)
      extra fields (all other columns Linkup returned)
          → merged into contact.extra_fields JSON
              │
              ▼
    static_db.commit()
    → contacts count in sidebar increments
    → new columns visible in DatabaseView via extra_fields
```

---

## Part 5 — Configuration

### Environment variables

```bash
# Static database (contacts + search metadata)
STATIC_DATABASE_URL=postgresql+asyncpg://postgres:postgres@localhost:5432/argus_contacts

# GFS research database — resolved at runtime from `gfs status --output json`
# Only used as fallback if GFS is unavailable
GFS_DATABASE_URL=postgresql+asyncpg://postgres:postgres@localhost:5433/postgres

# Linkup (get key at https://app.linkup.so)
LINKUP_API_KEY=your_key_here

# LLM for query building, analysis, migration script generation
ANTHROPIC_API_KEY=your_key_here   # if LLM_PROVIDER=claude
OLLAMA_API_KEY=your_key_here      # if LLM_PROVIDER=ollama_cloud
LLM_PROVIDER=claude               # or "ollama_cloud"
```

### Getting the GFS connection string manually

```bash
gfs status --output json | python3 -c "
import sys, json
d = json.load(sys.stdin)
url = d['compute']['connection_string'].replace('postgresql://', 'postgresql+asyncpg://')
print(url)
"
```

---

## Part 6 — GFS CLI Operations Reference

Commands used by Argus internally (via `gfs_service.py`):

```bash
# Check current status + connection string
gfs status --output json

# Create a snapshot after a search
gfs commit -m "Search #4: European B2B SaaS — 24 results"

# View search history
gfs log --full-hash

# Compare schemas between two searches
gfs schema diff c1d2e3f a3f7b2e --json
gfs schema diff c1d2e3f a3f7b2e --pretty   # human-readable fallback

# Show schema at a specific search
gfs schema show a3f7b2e --json

# Restore to latest state
gfs checkout main

# Inspect a specific search's data directly
gfs query "SELECT * FROM results WHERE search_id = 4"

# Time-travel to a past search
gfs checkout c1d2e3f
gfs query "SELECT domain, name, technologies FROM results"
gfs checkout main   # always restore after inspection
```

---

## Part 7 — Design Decisions & Tradeoffs

### Why GFS for research results instead of a regular table

Argus uses GFS as the **write-side snapshot layer** for research results. Every search
writes into the GFS-managed `results` table (via `schema_sync.py`) and immediately commits
a GFS snapshot. This provides three things a regular table cannot:

1. **Immutability** — each commit is a permanent, hash-addressed record of exactly what
   Linkup returned at that moment. No row can be updated or deleted retroactively.

2. **Schema evolution** — the `results` table has no fixed schema. Linkup returns different
   columns for different searches. GFS commits the schema state alongside the data, so
   Search #1's three-column schema and Search #4's six-column schema coexist in history
   without migrations or nullable columns.

3. **Time-travel** — `gfs checkout <hash>` restores the GFS DB to that exact state.
   This powers the "view →" feature on the home screen log: clicking it drops the user
   into the exact database state at that search, queryable via `gfs query`.

For **read operations** (browsing results, computing diffs, migration), Argus uses
`results_json` cached in the static DB at search time. This makes reads fast (~5ms),
independent of GFS container state, and available even when GFS is offline.

GFS is the write layer. The static DB is the read layer. These are complementary, not competing.

### Why `results_json` in the static DB (the cache)

Initially, reading any search's results required the GFS DB to be on the right commit. This made the sidebar's "view results" feature dependent on checkout operations. Adding `results_json` to the `searches` table breaks this dependency — browsing is served entirely from the static DB, and GFS is only required for the schema-diff/compare feature where its unique capabilities are actually needed.

### Why NullPool for the GFS DB

Standard SQLAlchemy connection pools hold open TCP connections. When GFS changes the container port, these connections break. `NullPool` creates and closes a fresh socket per SQLAlchemy session — a port change only affects the one request in flight, and the next request gets the new port.

### Why the diff endpoint no longer uses GFS checkout

The original diff implementation checked out each commit to read the `results` table from the GFS DB. This required: an async lock (checkouts are not re-entrant), a 5-attempt retry loop per hash (Docker container needs time to accept connections after a port change), and a `finally` block to restore `main` (detached HEAD breaks subsequent commits).

All of this complexity rested on one assumption: the data is only in the GFS DB. Once `results_json` was added to the `searches` table in the static DB (caching the full Linkup payload at search time), that assumption broke. The data was already there — no checkout needed.

The lock, retry loops, and `finally` block were deleted. The `_checkout_lock` no longer exists in `gfs_router.py`. The diff is now two indexed SQL lookups and an in-memory set difference.

The `POST /gfs/checkout` endpoint (time-travel) still performs real GFS checkouts and still requires `recreate_gfs_engine()` after each one. The checkout machinery was not removed — just decoupled from the diff path.

### Linkup `output_type="structured"` vs LLM extraction

An earlier version of the codebase used Linkup's `output_type="sourcedAnswer"` followed by a secondary LLM call to extract company data from the text. This required careful prompt engineering for each provider (Claude, Ollama) and was fragile. The current approach delegates extraction to Linkup's own LLM via `output_type="structured"` with a Pydantic schema. This is faster, cheaper, and more reliable — Linkup's model is specifically trained for this task.

The legacy `parse_linkup_results()` function in `linkup.py` is preserved for reference but is no longer called.

---

## Part 8 — Current Limitations

| Limitation | Impact | Potential fix |
|---|---|---|
| GFS checkout is slow (~2–5s) | `POST /gfs/checkout` (time-travel) takes 2–5s | Acceptable — time-travel is an infrequent operation |
| GFS DB schema is `TEXT` for all dynamic columns | `employee_count` stored as string in GFS, integer in static DB | Add type inference in `schema_sync.py` |
| Single GFS branch (`main`) | All searches on one linear history | Branch per topic/intent cluster |
| Linkup deep search takes 30–90s | Long wait in the UI | Show streaming progress; pre-warm for common queries |
| Migration script execution is synchronous | Large migrations block the request | Queue with a background task |
| `results_json` and GFS DB both store results | `results_json` is the primary read layer — GFS is the write-side snapshot layer providing immutability, commit hashes, and time-travel. These are complementary roles. | Add explicit read/write layer documentation to onboarding |
