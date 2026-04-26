import csv
import io
from app.models.company import Company

_ANGLE_LABELS: dict[str, str] = {
    "migration_tool_user": (
        "Already managing DB schema changes with migration tools — "
        "your team deals with DB versioning in CI. "
        "What if cloning a full DB for every PR took 5 seconds instead of running migrations each time?"
    ),
    "regulated_byoc": (
        "In a regulated industry your data can't leave your cloud. "
        "We run inside your AWS/GCP — instant DB clones for CI and dev environments "
        "without moving a byte outside your perimeter."
    ),
    "dual_ci_complex_pipeline": (
        "Running multiple CI tools means your team has a serious pipeline. "
        "Every run that touches your DB waits for a fresh copy. "
        "We make that instant — clones in seconds, not hours."
    ),
    "preview_env_architecture": (
        "If every PR gets a preview environment, each one needs a DB. "
        "We clone it in seconds — no dumps, no restores."
    ),
}


def _resolve_angle(raw: str | None) -> str:
    """Map an outreach angle slug to human-readable text. Pass-through for natural language."""
    if not raw:
        return ""
    return _ANGLE_LABELS.get(raw.strip().lower(), raw)[:500]


HUBSPOT_COLUMNS = [
    "Company name",
    "Company Domain Name",
    "Number of Employees",
    "Country/Region",
    "Outreach Hook",
    "ICP Score",
    "ICP Tier",
    "Technologies Detected",
    "Funding Stage",
    "Dedup Status",
    "First Seen Run",
]


def company_to_hubspot_row(company: Company) -> dict:
    return {
        "Company name": company.name or "",
        "Company Domain Name": company.domain or "",
        "Number of Employees": company.employee_count or "",
        "Country/Region": company.country or "",
        "Outreach Hook": _resolve_angle(company.description),
        "ICP Score": company.icp_score or "",
        "ICP Tier": company.icp_tier or "",
        "Technologies Detected": ", ".join(company.technologies or []),
        "Funding Stage": company.funding_stage or "",
        "Dedup Status": company.dedup_status or "new",
        "First Seen Run": company.first_seen_run_id or "",
    }


def generate_csv(companies: list[Company]) -> str:
    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=HUBSPOT_COLUMNS)
    writer.writeheader()
    for company in companies:
        writer.writerow(company_to_hubspot_row(company))
    return output.getvalue()
