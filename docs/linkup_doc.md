# CLAUDE.md — Linkup API

This file tells Claude Code everything it needs to use the Linkup API correctly inside any project.
Read it fully before writing any Linkup-related code.

---

## What Linkup is

Linkup is a web search engine for AI applications. It connects AI agents to the internet and
returns grounded, factual data to enrich LLM outputs. It ranks #1 in the world for factuality
on OpenAI's SimpleQA benchmark.

Linkup does **not** return keyword-matched links. It performs **agentic search**: it interprets
the query, executes one or more retrieval steps, optionally scrapes pages, refines queries, and
returns structured or natural-language outputs ready for AI consumption.

**Base URL:** `https://api.linkup.so/v1`

---

## Authentication

All requests require a Bearer token:

```
Authorization: Bearer <LINKUP_API_KEY>
```

Get your API key at https://app.linkup.so. Store it as `LINKUP_API_KEY` in `.env`. Never hardcode it.

---

## Installation

```bash
# Python
pip install linkup-sdk

# JavaScript / TypeScript
npm install linkup-sdk
```

---

## Quick start

```python
from linkup import LinkupClient

client = LinkupClient(api_key=os.environ["LINKUP_API_KEY"])

response = client.search(
    query="What is Microsoft's 2024 revenue?",
    depth="deep",
    output_type="sourcedAnswer"
)

print(response.answer)
print(response.sources)
```

---

## Endpoints

### POST /v1/search — Web Search

The primary endpoint. Retrieves web content for a natural language query.

**Required parameters:**

| Parameter | Type | Values |
|-----------|------|--------|
| `q` | string | Your natural language query |
| `depth` | enum | `fast` \| `standard` \| `deep` |
| `outputType` | enum | `searchResults` \| `sourcedAnswer` \| `structured` |

**Optional parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `includeDomains` | string[] | — | Restrict search to these domains (max 100) |
| `excludeDomains` | string[] | — | Exclude these domains (max 50) |
| `fromDate` | string | — | Filter from date (YYYY-MM-DD) |
| `toDate` | string | — | Filter to date (YYYY-MM-DD) |
| `includeImages` | boolean | false | Include images in results |
| `includeInlineCitations` | boolean | false | Inline citations in `sourcedAnswer` |
| `includeSources` | boolean | false | Include sources in `structured` output |
| `maxResults` | number | — | Cap number of results (≥ 1) |
| `structuredOutputSchema` | string (JSON) | — | Required when `outputType="structured"` |

**Python SDK example:**

```python
# Standard search
response = client.search(
    query="Recent funding news for Mistral AI",
    depth="standard",
    output_type="sourcedAnswer"
)

# Structured output
import json

schema = json.dumps({
    "type": "object",
    "properties": {
        "company": {"type": "string"},
        "funding_amount": {"type": "string"},
        "round": {"type": "string"},
        "date": {"type": "string"}
    },
    "required": ["company", "funding_amount", "round"]
})

response = client.search(
    query="Mistral AI latest funding round",
    depth="standard",
    output_type="structured",
    structured_output_schema=schema
)
```

**cURL example:**

```bash
curl --request POST \
  --url https://api.linkup.so/v1/search \
  --header "Authorization: Bearer $LINKUP_API_KEY" \
  --header "Content-Type: application/json" \
  --data '{
    "q": "French SaaS companies 150-700 employees using PostgreSQL 2024",
    "depth": "standard",
    "outputType": "sourcedAnswer"
  }'
```

---

### POST /v1/fetch — Single Page Scrape

Fetches and returns a single webpage as clean markdown. Use this when you already have the URL.
Cheaper and faster than `/search` for a known URL.

**Required parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| `url` | string (URI) | The URL to fetch |

**Optional parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `renderJs` | boolean | false | Render JavaScript before extracting. Set `true` for most modern sites. |
| `includeRawHtml` | boolean | false | Include raw HTML in response |
| `extractImages` | boolean | false | Include list of images found |

**Response:**

```json
{
  "markdown": "Clean markdown content of the page...",
  "rawHtml": "<!DOCTYPE html>...",
  "images": [
    { "alt": "Hero image", "url": "https://example.com/hero.jpg" }
  ]
}
```

**Example:**

```python
import httpx

response = httpx.post(
    "https://api.linkup.so/v1/fetch",
    headers={"Authorization": f"Bearer {LINKUP_API_KEY}"},
    json={
        "url": "https://stripe.com/pricing",
        "renderJs": True
    }
)
markdown = response.json()["markdown"]
```

---

### POST /v1/research — Async Deep Research (Beta)

Creates an asynchronous research task for comprehensive multi-step web research.
Returns immediately with a task `id`. Poll for results using `GET /v1/research/:id`.

**Required parameters:** `q`, `outputType`

**Response:**
```json
{ "id": "01234-abcd-56789" }
```

**Poll for result:**
```bash
curl https://api.linkup.so/v1/research/01234-abcd-56789 \
  --header "Authorization: Bearer $LINKUP_API_KEY"
```

**List all research tasks:**
```bash
GET /v1/research
```

---

### GET /v1/credits/balance — Check Credits

```bash
curl https://api.linkup.so/v1/credits/balance \
  --header "Authorization: Bearer $LINKUP_API_KEY"
```

Check this before running large batch jobs.

---

## Depth — The Most Important Decision

Choosing the wrong depth wastes credits or returns incomplete results.

| Depth | Cost | Behavior | Use when |
|-------|------|----------|----------|
| `fast` (beta) | €0.005 | Sub-second, one specific lookup, no agentic steps | Single factual question with a direct answer |
| `standard` | €0.005 | Single agentic iteration, may split into parallel sub-searches, can scrape one URL | Most queries — general questions, company research, recent news |
| `deep` | €0.05 | Up to 10 iterative steps, each step aware of previous, can chain search → scrape → search | Multi-step, scraping multiple pages, when answer requires following links |

**Decision tree (reason through this before every call):**

```
1. Do I have a specific URL? → Use /fetch, not /search
2. Is the answer in search snippets (a name, date, short fact)? → fast
3. Does it require opening one or more pages? → standard (one page) or deep (multiple pages)
4. Do I need to chain steps? (find URL → scrape → extract → search again) → deep
5. When uncertain → standard
```

**Rule of thumb examples:**

```
"Who is the CEO of OpenAI?"                          → fast
"Current EUR/USD exchange rate"                      → fast
"Recent funding news for Mistral AI"                 → standard
"Find the pricing page for Notion and extract plans" → deep
"Find homepage, use cases, and 3 blog posts for X"  → deep
```

---

## Output Types

| Type | Returns | Best for |
|------|---------|----------|
| `searchResults` | Array of `{name, url, content}` chunks | Agent-side reasoning, RAG, multi-source synthesis |
| `sourcedAnswer` | Natural language answer + source list | User-facing answers, Q&A, display |
| `structured` | JSON matching your `structuredOutputSchema` | CRM enrichment, data pipelines, structured extraction |

For agents: **default to `searchResults`** unless you need a user-facing answer or machine-parseable JSON.

---

## Query Construction Rules

Tell Linkup **what to retrieve**, not what to think. Linkup retrieves — you reason.

```
❌ "Analyze the competitive landscape of the CRM market"
✅ "Find the top 5 CRM tools for tech startups with their pricing and key features"

❌ "What do you think about Notion's product strategy?"
✅ "Scrape Notion's homepage and use case pages. Extract target audiences and pain points mentioned."

❌ "Research everything about Anthropic"
✅ "Find Anthropic's latest funding round, current CEO, and main products. Use their official website."
```

**Query patterns for common tasks:**

```python
# Company funding
f"Find {company}'s latest funding round amount, date, and lead investor"

# Tech stack detection
f"What databases, CI/CD tools, and cloud infrastructure does {company} use? Check their job postings and engineering blog."

# Pricing extraction (requires scraping)
f"Find the pricing page for {company}. Scrape it. Extract plan names, monthly prices, and key features per plan."

# Multi-company comparison
f"Run searches for {company_a} and {company_b} engineering blogs. Extract their tech stacks and infrastructure tools."
```

---

## Source Filtering

**Exclude domains** (up to 50):
```python
response = client.search(
    query="Latest AI developments",
    depth="standard",
    output_type="sourcedAnswer",
    exclude_domains=["wikipedia.org", "reddit.com"]
)
```

**Include only specific domains** (up to 100):
```python
response = client.search(
    query="How to build an MCP server",
    depth="standard",
    output_type="sourcedAnswer",
    include_domains=["dev.to", "github.com"]
)
```

**Prioritize domains** (using `<guidance>` XML in the query):
```python
query = """<guidance>
Use only the sources listed here.
  - wikipedia.org
  - lvmh.com
<priority>
  - lvmh.com
</priority>
</guidance>
Who is the CEO of LVMH?"""
```

Note: if you use both `excludeDomains` and `includeDomains`, results only include URLs matching the inclusion list.

---

## Pricing & Credit Rules

| Endpoint / Mode | Cost per call |
|----------------|---------------|
| `/search` depth=`fast` | €0.005 |
| `/search` depth=`standard` | €0.005 |
| `/search` depth=`deep` | €0.05 |
| `/fetch` renderJs=`false` | €0.001 |
| `/fetch` renderJs=`true` | €0.005 |

**Credit rules:**
- New accounts start with €5 free, topped up to €5 monthly
- No credit is deducted on failed requests (400, 401, 500, no results found)
- 429 means either rate limit hit OR account out of credit
- Check balance at: `GET /v1/credits/balance`
- Alternative: pay per request with USDC on Base via x402 protocol (no account needed)

**Cost discipline for agents:**
- Never call `deep` when `standard` suffices — it costs 10× more
- Never search for a URL you already have — use `/fetch` instead
- Check credit balance before large batch jobs
- Prefer `fast` for simple single-fact lookups
- Batch related questions into one query instead of separate calls

---

## Rate Limits

- 10 queries per second per account (applies to both `/search` and `/fetch`)
- Add a 100ms delay between calls in batch pipelines to stay safely under the limit
- Contact contact@linkup.so for custom rate limits

---

## Error Handling

**HTTP error codes:**

| Code | Meaning | Action |
|------|---------|--------|
| 400 | Bad request (missing/invalid param, no results, page > 20MB, URL is a file) | Fix the query or parameters |
| 401 | Invalid or missing API key | Check `LINKUP_API_KEY` |
| 402 | x402 payment failure | Check on-chain payment |
| 403 | Key lacks permission | Check key scopes |
| 429 | Rate limit OR out of credit | Add delay or top up credits |
| 500 | Linkup internal error | Retry with backoff |

**Python SDK error types:**

```python
from linkup.exceptions import (
    LinkupInvalidRequestError,    # Missing/invalid param
    LinkupNoResultError,          # Query returned nothing
    LinkupAuthenticationError,    # Bad API key or no permission
    LinkupInsufficientCreditError,# Out of credit
    LinkupTooManyRequestsError,   # Rate limit
    LinkupFetchError,             # URL not found or can't be fetched
    LinkupFetchResponseTooLargeError,  # Page > 20MB
    LinkupFetchUrlIsFileError,    # URL points to a file, not a page
    LinkupUnknownError,           # Anything else
)

try:
    response = client.search(query=query, depth="standard", output_type="searchResults")
except LinkupNoResultError:
    # Query returned no results — no credit deducted
    return []
except LinkupInsufficientCreditError:
    raise RuntimeError("Linkup credits exhausted — top up at app.linkup.so/organization/billing")
except LinkupTooManyRequestsError:
    # Back off and retry
    time.sleep(1)
    response = client.search(query=query, depth="standard", output_type="searchResults")
```

**Error response shape:**
```json
{
  "statusCode": 400,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [
      { "field": "outputType", "message": "outputType must be one of: sourcedAnswer, searchResults, structured" }
    ]
  }
}
```

---

## Parsing Output in Code

**`searchResults` output:**
```python
response = client.search(query=q, depth="standard", output_type="searchResults")
for result in response.results:
    print(result.name)     # Source name
    print(result.url)      # Source URL
    print(result.content)  # Text chunk
```

**`sourcedAnswer` output:**
```python
response = client.search(query=q, depth="deep", output_type="sourcedAnswer")
print(response.answer)    # Natural language answer
for source in response.sources:
    print(source.name)
    print(source.url)
    print(source.snippet)
```

**`structured` output** — always wrap in try/except for JSON parsing:
```python
import json

response = client.search(
    query=q,
    depth="standard",
    output_type="structured",
    structured_output_schema=json.dumps(my_schema)
)
# response.data is already parsed as a dict
data = response.data
```

---

## Do Not

- Do not use `deep` when `standard` is sufficient — it costs 10× more per call
- Do not call `/search` for a URL you already have — use `/fetch`
- Do not ask Linkup to reason or analyze — ask it to retrieve specific facts
- Do not ignore `LinkupNoResultError` — it means the query returned nothing, not that the call failed
- Do not hardcode the API key — always read from environment variable
- Do not parse Linkup's natural language `sourcedAnswer` with regex — use `structured` output with a JSON schema instead
- Do not run concurrent calls beyond 10/second — you will hit the rate limit

---

## Environment Variable

```bash
LINKUP_API_KEY=your_api_key_here
```

---

## Resources

- Playground: https://app.linkup.so/playground
- Prompt optimizer: https://prompt.linkup.so
- Billing: https://app.linkup.so/organization/billing
- Discord: https://discord.com/invite/9q9mCYJa86
- Support: support@linkup.so
- GitHub: https://github.com/LinkupPlatform