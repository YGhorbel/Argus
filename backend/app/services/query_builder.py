from dataclasses import dataclass
from typing import Literal


@dataclass
class LinkupQuery:
    query: str
    depth: Literal["standard", "deep"]


# ── Depth inference ────────────────────────────────────────────────────────────

_DEEP_TRIGGERS = [
    "regulated", "compliance", "byoc", "hipaa", "pci", "soc2",
    "two or more", "multiple ci", "dual ci", "simultaneously",
    "cross-reference", "sequential", "job posting", "engineering blog",
    "several sources", "multi-step",
]


def infer_depth(hypothesis: str) -> Literal["standard", "deep"]:
    """
    Linkup rule of thumb:
      standard → answerable with one Google search
      deep     → requires opening multiple tabs (job postings + blogs + cross-reference)
    """
    h = hypothesis.lower()
    if any(t in h for t in _DEEP_TRIGGERS):
        return "deep"
    return "standard"


# ── Outreach-angle presets ─────────────────────────────────────────────────────

MIGRATION_TOOL_USER_QUERY = LinkupQuery(
    depth="standard",
    query="""You are an expert B2B sales intelligence researcher.

Your goal is to find software companies that use database migration tools (Liquibase or Flyway) inside their CI/CD pipeline.

Instructions:
- Search for companies using Liquibase or Flyway in job postings, GitHub repositories, and engineering blogs.
- Run several searches with adjacent keywords: "Liquibase CI pipeline", "Flyway database migration GitHub Actions", "schema migration PostgreSQL CI".
- For each company found, search for their engineering blog or careers page to confirm they use PostgreSQL or MySQL alongside the migration tool.

Extract for each company:
- Company name and domain
- Employee count (target: 500–2000)
- Country
- Migration tool confirmed (Liquibase / Flyway)
- Primary database (PostgreSQL / MySQL)
- Source URL confirming the tech stack

Only return companies with confirmed evidence from job postings or engineering blogs.""",
)

REGULATED_BYOC_QUERY = LinkupQuery(
    depth="deep",
    query="""You are an expert B2B sales intelligence researcher specializing in regulated industries.

Your goal is to find Financial Services, Fintech, Insurtech, or Healthcare technology companies that:
1. Run PostgreSQL or MySQL databases
2. Have a CI/CD pipeline (GitHub Actions, Jenkins, or GitLab CI)
3. Operate in a regulated environment where data cannot leave their cloud (AWS or GCP)

Follow these steps:

Step 1 — Search for Fintech and Healthcare tech companies 500–5000 employees using PostgreSQL or MySQL.
Run searches including: "Fintech PostgreSQL AWS BYOC", "Healthcare tech MySQL CI/CD compliance", "regulated industry database DevOps".

Step 2 — For each company found, scrape their careers page and engineering blog. Look for signals of:
  - Data residency requirements ("data sovereignty", "BYOC", "customer-managed keys", "VPC deployment")
  - Infrastructure teams managing their own cloud databases
  - Compliance language (SOC2, HIPAA, PCI-DSS) combined with database infrastructure roles

Step 3 — Only keep companies where you found evidence of BOTH regulated environment AND database + CI stack.

Extract for each company:
- Company name, domain, employee count, country
- Regulatory framework mentioned (SOC2 / HIPAA / PCI-DSS / other)
- Cloud provider (AWS / GCP / Azure)
- Databases confirmed
- CI tools confirmed
- Source URLs""",
)

DUAL_CI_QUERY = LinkupQuery(
    depth="deep",
    query="""You are an expert B2B DevOps intelligence researcher.

Your goal is to find B2B SaaS or technology companies that simultaneously use two or more CI/CD tools from this list: GitLab CI, GitHub Actions, Jenkins, CircleCI, Buildkite, Travis CI. They must also use PostgreSQL or MySQL.

Follow these steps:

Step 1 — Search for companies using multiple CI tools. Use queries like:
  "GitLab CI AND GitHub Actions engineering blog"
  "Jenkins AND CircleCI job posting DevOps"
  "Buildkite AND GitHub Actions platform engineering"
Run several searches with adjacent keywords for each CI tool combination.

Step 2 — For each company found, scrape their job postings page (LinkedIn Jobs, Greenhouse, or their careers page). Look for job descriptions that mention two or more CI tools in the same posting or across multiple postings. Also check their engineering blog for infrastructure posts.

Step 3 — Confirm database: check the same job postings and engineering blog for PostgreSQL or MySQL references.

Step 4 — Only keep companies where you confirmed: 2+ CI tools + PostgreSQL or MySQL, all from concrete evidence.

Extract for each company:
- Company name, domain, employee count (target: 50–5000), country
- CI tools confirmed (list all found)
- Database confirmed
- Source URLs (job posting URL or blog post URL for each signal)""",
)

PREVIEW_ENV_QUERY = LinkupQuery(
    depth="standard",
    query="""You are an expert B2B infrastructure intelligence researcher.

Your goal is to find product or software companies that use Docker or Kubernetes combined with GitHub Actions or Jenkins, and that ship pull-request preview environments.

Instructions:
- Search for companies with job postings mentioning "preview environments", "ephemeral environments", "per-PR environment", or "PR preview database".
- Run several searches with adjacent keywords: "preview environment Kubernetes job", "ephemeral database CI GitHub Actions", "per PR preview deploy Docker".
- For each company found, scrape their careers page. Confirm: Docker or Kubernetes + GitHub Actions or Jenkins + any mention of preview or ephemeral environments.

Extract for each company:
- Company name, domain, employee count (target: 50–2000), country
- Infrastructure tools confirmed (Docker / Kubernetes)
- CI tool confirmed (GitHub Actions / Jenkins)
- Evidence of preview environment usage
- Source URL""",
)

_ANGLE_PRESETS: dict[str, LinkupQuery] = {
    "migration_tool_user": MIGRATION_TOOL_USER_QUERY,
    "regulated_byoc": REGULATED_BYOC_QUERY,
    "dual_ci_complex_pipeline": DUAL_CI_QUERY,
    "preview_env_architecture": PREVIEW_ENV_QUERY,
}


# ── Main builder ───────────────────────────────────────────────────────────────

def build_linkup_query(hypothesis: str, outreach_angle: str | None = None) -> LinkupQuery:
    """
    Converts a refined prospecting hypothesis into a Linkup-compliant search prompt.
    Follows Linkup's official prompting guide: role → goal → scope → method → extract.

    If outreach_angle matches a known preset, returns the preset directly.
    Otherwise builds a structured prompt from the hypothesis.
    """
    # Use angle preset when available
    if outreach_angle and outreach_angle in _ANGLE_PRESETS:
        return _ANGLE_PRESETS[outreach_angle]

    depth = infer_depth(hypothesis)

    if depth == "standard":
        query = f"""You are an expert B2B sales intelligence researcher.

Your goal is to find real companies that match this targeting profile:
{hypothesis}

Instructions:
- Run several searches with adjacent keywords to maximize company coverage.
- For each company found, search for their engineering blog or job postings to confirm their tech stack.
- Only include companies where you found concrete evidence (job posting, blog post, or tech page) of the technologies mentioned in the profile.

Extract for each company:
- Company name
- Website domain
- Approximate employee count
- Country / region
- Technologies detected (databases, CI/CD tools, cloud infrastructure, frameworks)
- Funding stage (if found)
- Source URLs where tech stack was confirmed

Return only companies where you found real evidence. Do not infer or guess."""

    else:  # deep
        query = f"""You are an expert B2B sales intelligence researcher.

Your goal is to build a qualified list of companies matching this profile:
{hypothesis}

Follow these steps in order:

Step 1 — Search for companies matching the profile. Run several searches with adjacent keywords to maximize coverage. Look in: LinkedIn company pages, job boards (LinkedIn Jobs, Greenhouse, Lever, Workable), Crunchbase, and engineering blogs.

Step 2 — For each company found, scrape their job postings page and engineering blog. Extract concrete evidence of the technologies listed in the profile. Do not stop until you have checked each company's job postings.

Step 3 — Cross-reference: only keep companies where BOTH of the following are true:
  a) They match the size, geography, and industry in the profile
  b) You found concrete evidence of the target technologies in job postings or their engineering blog

Step 4 — Return the final list with for each company:
- Company name
- Website domain
- Approximate employee count
- Country / region
- Technologies confirmed (databases, CI/CD tools, cloud infra, testing tools)
- Funding stage (if found)
- Which job postings or pages confirmed the tech stack
- Source URLs

Do not return companies where tech stack is inferred. Only confirmed evidence counts."""

    return LinkupQuery(query=query, depth=depth)
