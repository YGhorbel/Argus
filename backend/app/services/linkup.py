import json
import logging
import re
from typing import Any, Optional
from pydantic import BaseModel as _PydanticBase, Field
from app.services import llm
from app.services.query_builder import LinkupQuery, infer_depth

logger = logging.getLogger(__name__)

# ── Structured extraction schema (used with Linkup output_type="structured") ──

class _CompanyExtract(_PydanticBase):
    name: str
    domain: Optional[str] = None
    employee_count: Optional[int] = None
    country: Optional[str] = None
    technologies: list[str] = Field(default_factory=list)
    funding_stage: Optional[str] = None
    description: Optional[str] = None
    sources: list[str] = Field(default_factory=list)
    extra_signals: dict[str, Any] = Field(default_factory=dict)

class _CompaniesExtract(_PydanticBase):
    companies: list[_CompanyExtract]


_GEO_HINTS: dict[str, str] = {
    "france": "France", "french": "France",
    "germany": "Germany", "german": "Germany",
    "uk": "United Kingdom", "united kingdom": "United Kingdom", "britain": "United Kingdom",
    "us ": "United States", "usa": "United States", "united states": "United States",
    "spain": "Spain", "italy": "Italy", "netherlands": "Netherlands",
    "sweden": "Sweden", "norway": "Norway", "denmark": "Denmark",
    "canada": "Canada", "australia": "Australia", "india": "India",
}

_EXTRACTION_PROMPT = """You are a data extraction assistant.

Extract structured company records from the search results below.
For each company mentioned, extract ALL of the following fields:

- name: company name (string)
- domain: website domain WITHOUT www or subdomains — e.g. "stripe.com" not "www.stripe.com" (string)
- employee_count: approximate number of employees as integer, null if unknown
- country: country or region — infer from domain (.fr → France, .co.uk → UK, .de → Germany) if not explicitly stated (string)
- technologies: array of ALL technology slugs found — databases (postgresql, mysql, mongodb, clickhouse, mssql),
  CI tools (github-actions, gitlab-ci, jenkins, circleci, buildkite, travis-ci),
  infra (kubernetes, docker, vercel, render, netlify, aws, gcp, azure),
  migrations (liquibase, flyway, dbt),
  build (terraform, pulumi, helm, nx, turborepo, ansible),
  testing (cypress, playwright, selenium, jest),
  messaging (kafka, rabbitmq, grpc)
- funding_stage: funding stage string if mentioned (Seed, Series A, Series B, Series C, etc.), null if unknown
- outreach_angle: one slug from this list based on the evidence found:
    migration_tool_user → uses Liquibase or Flyway with a database
    regulated_byoc → regulated industry (Fintech/Healthcare) + BYOC/data residency signals
    dual_ci_complex_pipeline → two or more CI tools confirmed
    preview_env_architecture → Docker/Kubernetes + preview or ephemeral environments
    general → none of the above apply
- description: one sentence explaining why this company is a good fit based on the evidence found
- sources: array of source URLs where the evidence was found

Rules:
- Only include companies where at least ONE technology was confirmed from evidence
- Set employee_count to null rather than guessing
- Infer country from domain TLD if not explicitly stated
- Do not duplicate companies — same domain = same company, merge entries
- Return a JSON object with a single key "companies" whose value is the array

Search results to extract from:
{results}"""


async def discover_prospects(linkup_query: LinkupQuery | str) -> tuple[list[dict], str]:
    """
    Execute a Linkup discovery search using structured output.
    Linkup's own LLM extracts companies directly — no additional LLM parse step needed.
    Returns (companies_data, depth_used).
    """
    from linkup import LinkupClient
    from app.core.config import get_settings

    if isinstance(linkup_query, str):
        depth = infer_depth(linkup_query)
        query_text = linkup_query
    else:
        depth = linkup_query.depth
        query_text = linkup_query.query

    logger.info(f"Linkup search — depth={depth}, query_length={len(query_text)}")

    settings = get_settings()
    client = LinkupClient(api_key=settings.linkup_api_key)
    response = client.search(
        query=query_text,
        depth=depth,
        output_type="structured",
        structured_output_schema=_CompaniesExtract,
        include_sources=True,
    )

    # response.data is a _CompaniesExtract instance (or dict); response.sources is global sources
    data = getattr(response, "data", None)
    global_sources: list[str] = [
        str(s) if not isinstance(s, str) else s
        for s in (getattr(response, "sources", None) or [])
    ]

    if isinstance(data, _CompaniesExtract):
        companies = data.companies
    elif isinstance(data, dict) and "companies" in data:
        companies = [_CompanyExtract(**c) for c in data["companies"]]
    else:
        logger.warning(f"Unexpected structured response format: {type(data)}")
        companies = []

    logger.info(f"Linkup structured extraction returned {len(companies)} companies at depth={depth}")

    # Convert to plain dicts, attaching global sources where per-company sources are absent
    # Deduplicate by domain — Linkup sometimes returns the same company from multiple sources
    seen_domains: set[str] = set()
    result: list[dict] = []
    for c in companies:
        d = c.model_dump()
        if not d.get("sources"):
            d["sources"] = global_sources[:5]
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

    logger.info(f"Returning {len(result)} unique companies (deduped from {len(companies)})")
    return result, depth


async def enrich_company(company_name: str, domain: str) -> dict:
    """Deep search for A-tier company enrichment."""
    from linkup import LinkupClient
    from app.core.config import get_settings

    settings = get_settings()
    client = LinkupClient(api_key=settings.linkup_api_key)
    query = (
        f"You are an expert company researcher. "
        f"Scrape {domain} and search for '{company_name}' to find: "
        f"exact employee count, funding stage, tech stack (databases, CI tools, cloud infra), "
        f"and engineering team size. Return the raw data found."
    )
    response = client.search(
        query=query,
        depth="deep",
        output_type="sourcedAnswer",
    )
    if hasattr(response, "__dict__"):
        return response.__dict__
    if hasattr(response, "model_dump"):
        return response.model_dump()
    return dict(response) if response else {}


def _field(r, *names: str) -> str:
    """Get the first non-empty field from a dict or Pydantic object."""
    for name in names:
        val = r.get(name) if isinstance(r, dict) else getattr(r, name, None)
        if val:
            return str(val)
    return ""


def _extract_search_text(raw_response: dict) -> str:
    """
    Convert Linkup's raw response into clean source-tagged text.
    Avoids sending malformed truncated JSON to the LLM.
    Works with both plain dicts and Pydantic model objects.
    """
    results = raw_response.get("results", [])
    parts: list[str] = []
    for r in results[:30]:
        url     = _field(r, "url", "link")
        title   = _field(r, "name", "title")
        content = _field(r, "content", "snippet", "text")
        if url or content:
            parts.append(f"SOURCE: {url}\n{title}\n{content[:1800]}")
    return "\n\n---\n\n".join(parts)


def _clean_llm_json(raw: str) -> str:
    """
    Strip <think> blocks, markdown fences, and isolate the JSON object/array.
    Returns the cleaned string ready for json.loads().
    """
    # Remove <think>…</think> reasoning blocks (GLM, DeepSeek R1, etc.)
    raw = re.sub(r"<think>.*?</think>", "", raw, flags=re.DOTALL).strip()
    # Remove markdown fences (```json … ```)
    raw = re.sub(r"^```[a-z]*\s*", "", raw.strip(), flags=re.IGNORECASE)
    raw = re.sub(r"\s*```$", "", raw.strip())
    # Extract the first JSON object or array found anywhere in the text
    m = re.search(r"(\{[\s\S]*\}|\[[\s\S]*\])", raw)
    return m.group(1) if m else raw


async def parse_linkup_results(raw_response: dict, hypothesis: str) -> list[dict]:
    """
    Uses the configured LLM to extract structured company data from Linkup's output.
    Returns list of dicts with: name, domain, employee_count, country, technologies,
    funding_stage, outreach_angle, description, sources.
    """
    search_text = _extract_search_text(raw_response)
    prompt = _EXTRACTION_PROMPT.format(results=search_text)

    try:
        raw_text = await llm.complete(
            task="parse",
            system="You are a data extraction assistant. Return only valid JSON. No explanation, no markdown.",
            user=f"Hypothesis context: {hypothesis}\n\n{prompt}",
        )

        logger.info(f"LLM parse raw response ({len(raw_text)} chars): {raw_text[:300]!r}")

        cleaned = _clean_llm_json(raw_text)
        parsed  = json.loads(cleaned)

        # Support both {"companies": [...]} and bare [...] from LLM
        if isinstance(parsed, dict) and "companies" in parsed:
            companies = parsed["companies"]
        elif isinstance(parsed, list):
            companies = parsed
        else:
            logger.warning(f"LLM returned unexpected JSON shape: {type(parsed)}, attempting recovery")
            companies = [parsed] if isinstance(parsed, dict) else []

        if not isinstance(companies, list):
            companies = []

        logger.info(f"Extracted {len(companies)} companies from Linkup results")

        # Country fallback from hypothesis geography when LLM returned null
        hyp_lower = hypothesis.lower()
        default_country = next(
            (country for geo, country in _GEO_HINTS.items() if geo in hyp_lower), None
        )
        if default_country:
            for comp in companies:
                if not comp.get("country"):
                    comp["country"] = default_country

        return companies

    except json.JSONDecodeError as e:
        logger.error(f"Failed to parse LLM JSON response: {e}\nRaw text: {raw_text[:500]!r}")
        return []
    except Exception as e:
        logger.error(f"Error parsing Linkup results [{type(e).__name__}]: {e}")
        return []
