# Argus — AI-Powered Sales Prospecting with GFS Version Control

Argus is a B2B prospecting platform that combines **Linkup's web intelligence** with **GFS (Git For database Systems)** to build a versioned, auditable pipeline of prospect discovery. Every prospecting run is committed to GFS — giving you time-travel, diff, and comparison across your entire prospecting history, directly in the database.

---

## Why GFS + Linkup is Powerful

### Linkup — Structured Web Intelligence
Linkup is not a keyword search engine. It runs a multi-step agentic workflow that reads job postings, engineering blogs, company pages, and LinkedIn to extract confirmed, evidence-backed company data. You write a **prospecting hypothesis** in natural language and Linkup returns structured company records with:

- Confirmed tech stack (PostgreSQL, GitHub Actions, Kubernetes, etc.)
- Employee count, funding stage, country
- Source URLs as evidence for every claim

Argus uses Linkup's `structured` output type with a typed Pydantic schema — so the result arrives as a clean list of company objects with zero parsing overhead.

### GFS — Database Version Control
Every time you export a run, Argus commits the entire database state to GFS. GFS manages PostgreSQL inside Docker containers, taking instant copy-on-write snapshots. This gives you:

- **Time travel**: click any past commit in the log and inspect the exact database state at that point
- **Diff**: select two commits and see which companies were added, removed, or had their ICP score change
- **Auditability**: every prospecting run is a commit message — you know exactly what was searched and when
- **Non-destructive exploration**: checking out a past commit never loses current data; `restore main` brings you back instantly

---

## 6-Step Run Lifecycle

```
1. HYPOTHESIS   Write who you want to reach in natural language
2. CHALLENGE    LLM challenges blind spots and produces 3 sharper alternatives
3. SEARCH       Linkup discovers matching companies via structured web intelligence
4. DEDUP        Companies already seen across any previous run are flagged
5. ICP SCORING  Net-new companies scored against your ICP profile weights
6. EXPORT       HubSpot-ready CSV download + automatic GFS commit
```

---

## Stack

| Layer      | Technology                                                   |
|------------|--------------------------------------------------------------|
| Backend    | Python 3.12, FastAPI, SQLAlchemy (async), asyncpg, NullPool  |
| Frontend   | Next.js 14 (App Router), React Query, Tailwind CSS           |
| Database   | PostgreSQL 17 — versioned by GFS                             |
| LLM        | Anthropic Claude **or** any Ollama Cloud model               |
| Search     | Linkup SDK — `structured` output type                        |
| Versioning | GFS (Git For database Systems) — Docker-managed snapshots    |
| Export     | HubSpot CRM CSV format                                       |

---

## Setup

### 1 — Prerequisites

- Docker (required for GFS)
- Python 3.12+
- Node.js 18+
- A Linkup API key → [linkup.so](https://linkup.so)
- An Anthropic API key **or** an Ollama Cloud API key

### 2 — Configure environment

```bash
cp .env.example .env
```

Edit `.env` and fill in your keys (see [Environment Variables](#environment-variables) below).

### 3 — Initialize GFS

GFS must be initialized once per database. Install the `gfs` binary first, then:

```bash
# Initialize GFS with PostgreSQL 17
gfs init --database-provider postgres --database-version 17

# Create the baseline empty-schema commit
gfs commit -m "initial: empty schema"

# Verify — you should see the first commit
gfs log
```

> The app auto-reads the database URL from `gfs status --output json` at runtime.
> You never need to hardcode a port — GFS manages the container and dynamic port allocation.

### 4 — Start the backend

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

The backend auto-creates all tables on first startup (`create_all_tables()` in the lifespan hook). No migration needed.

### 5 — Start the frontend

```bash
cd frontend
npm install
npm run dev
```

- App: [http://localhost:3000](http://localhost:3000)
- API docs: [http://localhost:8000/docs](http://localhost:8000/docs)

---

## Environment Variables

```bash
cp .env.example .env
```

| Variable              | Required | Description                                                  |
|-----------------------|----------|--------------------------------------------------------------|
| `LINKUP_API_KEY`      | ✅        | Linkup API key for prospect discovery                        |
| `DATABASE_URL`        | fallback  | Postgres URL with `asyncpg` driver — get it from GFS (see below) |
| `NEXT_PUBLIC_API_URL` | ✅        | Backend URL visible to the browser                           |
| `LLM_PROVIDER`        | ✅        | `claude` or `ollama_cloud`                                   |
| `ANTHROPIC_API_KEY`   | if claude | Anthropic API key (Claude Sonnet)                            |
| `OLLAMA_API_KEY`      | if ollama | Ollama Cloud API key                                         |
| `OLLAMA_BASE_URL`     | if ollama | Ollama Cloud endpoint — must be `https://api.ollama.com`     |
| `OLLAMA_MODEL`        | if ollama | Single model for all tasks, e.g. `glm-5.1:cloud`            |

> **Getting `DATABASE_URL`:** GFS assigns a random host port every time it starts a container. Run the command below to get the current URL — note the `postgresql://` → `postgresql+asyncpg://` replacement required by the async SQLAlchemy driver:
>
> ```bash
> gfs status --output json \
>   | python3 -c "import sys, json; u = json.load(sys.stdin)['compute']['connection_string']; print(u.replace('postgresql://', 'postgresql+asyncpg://'))"
> ```
>
> The app reads this automatically at runtime via `gfs status`. Only paste the result into `.env` as a static fallback for environments where `gfs` is not on PATH.

---

## Linkup API

Argus uses Linkup's `/v1/search` endpoint with two key parameters:

### `depth`

| Value      | When used                                                                 |
|------------|---------------------------------------------------------------------------|
| `standard` | Default — fast, single-pass search. Good for most targeting hypotheses.  |
| `deep`     | Triggered automatically when the query mentions regulated industries, BYOC, multiple CI tools, cross-referencing, or job posting analysis. Runs a multi-step agentic workflow. |

Depth is inferred from the query text using keyword detection in `query_builder.py`:
```python
_DEEP_TRIGGERS = [
    "regulated", "compliance", "byoc", "hipaa", "pci", "soc2",
    "two or more", "multiple ci", "dual ci", "simultaneously",
    "cross-reference", "sequential", "job posting", "engineering blog",
]
```

### `output_type: "structured"`

Argus does **not** use `searchResults` (raw results) or `sourcedAnswer`. It uses `structured` with a typed Pydantic schema:

```python
class _CompanyExtract(BaseModel):
    name: str
    domain: Optional[str]
    employee_count: Optional[int]
    country: Optional[str]
    technologies: list[str]      # e.g. ["postgresql", "github-actions", "kubernetes"]
    funding_stage: Optional[str]
    description: Optional[str]
    sources: list[str]           # evidence URLs
```

This means Linkup's own LLM extracts and structures the company data — no secondary LLM parsing call, no timeouts, no JSON wrestling.

### Outreach Angle Presets

Four pre-built query templates in `query_builder.py` target specific ICP angles:

| Angle | What Linkup searches for |
|-------|--------------------------|
| `migration_tool_user` | Companies using Liquibase or Flyway in CI/CD (confirmed in job postings or engineering blogs) |
| `regulated_byoc` | Fintech/Healthcare with data residency signals (SOC2, HIPAA, BYOC, AWS/GCP infra) |
| `dual_ci_complex_pipeline` | Companies simultaneously running 2+ CI tools + PostgreSQL/MySQL |
| `preview_env_architecture` | Docker/Kubernetes + GitHub Actions + ephemeral per-PR preview environments |

Each preset is a structured Role → Goal → Scope → Method → Extract prompt following Linkup's official prompting guide.

---

## LLM Usage

All LLM calls go through `backend/app/services/llm.py` which abstracts over Claude and Ollama Cloud. Two tasks use the LLM:

### 1. Hypothesis Challenge (`task="hypothesis"`)

**System prompt** (abridged):
```
Sales targeting critic. Be brutal, be brief.

Output EXACTLY:
## Challenge
[2 weaknesses, 1 sentence each]

## Alternative 1: [label]
[1 sentence hypothesis]
...
Total response: under 150 words. No preamble.
```

The challenge streams token-by-token via SSE. The frontend shows tokens as they arrive. The model's response is split into the challenge analysis and 3 alternative hypotheses the user can pick from.

### 2. ICP Scoring (`task="scoring"`)

Scores each company against an `ICPProfile` record loaded from the database. Weights, bonuses, and disqualifiers are entirely database-driven — nothing is hardcoded. A custom ICP profile can be generated by the 5-question wizard (also LLM-powered).

> **Search and parsing use no LLM** — Linkup's `structured` output type handles extraction directly.

---

## GFS Workflow in Argus

```
User navigates to Export page
        ↓
POST /runs/{id}/export/commit
        ↓
gfs_service.ensure_on_main()     # detached HEAD guard
gfs_service.commit("Prospecting run #N: ... — M new contacts")
        ↓
GFS snapshots the entire PostgreSQL database
        ↓
Commit hash saved → run.gfs_commit
        ↓
Home page (gfs log) shows new commit
```

From the home page you can:
- **View** any commit → `gfs checkout <hash>` → database time-travels to that state
- **Compare** two commits → `gfs diff` → shows added / removed / changed companies with field-level diff
- **Restore main** → returns to the current live database

---

## ICP Profile

The default profile is seeded at startup. Custom profiles are created via a 5-question wizard:

1. Describe your product
2. Ideal company size (employee range)
3. Technologies that are a strong signal
4. Technologies that disqualify
5. Any other targeting signals

The LLM generates a JSON profile with `signal_weights`, `bonuses`, and `disqualifiers`. All scoring reads exclusively from the `icp_profiles` table.
