import json
from app.models.company import Company
from app.models.icp_profile import ICPProfile


def score_company(
    company: Company, profile: ICPProfile
) -> tuple[int, str, dict, bool, str | None, str]:
    """
    Score a company against an ICP profile.
    Returns: (score, tier, breakdown, disqualified, disqualification_reason, rationale)
    """
    technologies = [t.lower() for t in (company.technologies or [])]
    breakdown: dict[str, int] = {}
    total = 0

    # Check disqualifiers first
    for dq in profile.disqualifiers or []:
        slug = dq.get("slug", "").lower()
        if slug in technologies:
            return 0, "D", {}, True, dq.get("reason", f"Disqualified: {slug}"), "Disqualified"

    # Signal weights from profile
    for signal, points in (profile.signal_weights or {}).items():
        if signal.lower() in technologies:
            breakdown[signal] = int(points)
            total += int(points)

    bonuses = profile.bonuses or {}

    # Size sweet spot bonus
    emp = company.employee_count or 0
    sweet_min = profile.size_sweet_spot_min or 50
    sweet_max = profile.size_sweet_spot_max or 500

    if sweet_min <= emp <= sweet_max:
        bonus_val = int(bonuses.get("size_sweet_spot", 10))
        breakdown["size_sweet_spot"] = bonus_val
        total += bonus_val
    elif (sweet_min * 0.5 <= emp < sweet_min) or (
        sweet_max < emp <= sweet_max * 1.5
    ):
        bonus_val = int(bonuses.get("size_adjacent", 4))
        breakdown["size_adjacent"] = bonus_val
        total += bonus_val

    # Funding bonus
    funding = (company.funding_stage or "").lower()
    if "series b" in funding or "series c" in funding:
        bonus_val = int(bonuses.get("funding_b_c", 8))
        breakdown["funding_b_c"] = bonus_val
        total += bonus_val
    elif "series a" in funding:
        bonus_val = int(bonuses.get("funding_a", 4))
        breakdown["funding_a"] = bonus_val
        total += bonus_val

    # Combination bonuses
    db_signals = {"postgresql", "mysql", "mssql", "clickhouse", "mongodb"}
    ci_signals = {
        "github-actions", "gitlab-ci", "circleci", "jenkins", "buildkite", "travis-ci",
    }
    preview_signals = {"kubernetes", "vercel", "netlify", "railway", "render"}

    detected_dbs = db_signals & set(technologies)
    detected_ci = ci_signals & set(technologies)
    detected_preview = preview_signals & set(technologies)

    if detected_dbs and detected_ci:
        bonus_val = int(bonuses.get("db_plus_ci", 10))
        breakdown["db_plus_ci_combo"] = bonus_val
        total += bonus_val

    if detected_preview and detected_ci:
        bonus_val = int(bonuses.get("preview_plus_ci", 8))
        breakdown["preview_plus_ci_combo"] = bonus_val
        total += bonus_val

    if len(detected_dbs) >= 2:
        bonus_val = int(bonuses.get("multi_db", 12))
        breakdown["multi_db_combo"] = bonus_val
        total += bonus_val

    # Tier assignment
    if total >= 75:
        tier = "A"
    elif total >= 50:
        tier = "B"
    elif total >= 25:
        tier = "C"
    else:
        tier = "D"

    # Rationale from top 3 signals
    top_signals = sorted(breakdown.items(), key=lambda x: x[1], reverse=True)[:3]
    if top_signals:
        signal_names = ", ".join(s[0] for s in top_signals)
        rationale = f"Top signals: {signal_names}"
    else:
        rationale = "No matching signals detected"

    return total, tier, breakdown, False, None, rationale


async def generate_profile_from_description(
    business_description: str, db
) -> ICPProfile:
    """
    Calls the configured LLM to generate an ICPProfile JSON from a business description.
    Saves the profile to the DB and returns it.
    """
    from app.services import llm

    system_prompt = (
        "You are a B2B sales ICP expert. Given a business description, "
        "generate a structured ICP profile as a JSON object with exactly these fields:\n"
        "{\n"
        '  "name": "string (short profile name)",\n'
        '  "signal_weights": {"technology_slug": integer_points, ...},\n'
        '  "bonuses": {"size_sweet_spot": 10, "size_adjacent": 4, "funding_b_c": 8,\n'
        '               "funding_a": 4, "db_plus_ci": 10, "preview_plus_ci": 8, "multi_db": 12},\n'
        '  "disqualifiers": [{"slug": "string", "reason": "string"}],\n'
        '  "size_sweet_spot_min": integer,\n'
        '  "size_sweet_spot_max": integer\n'
        "}\n\n"
        "Use lowercase slug form for technology keys (e.g. github-actions, postgresql, kubernetes). "
        "Return ONLY valid JSON. No explanation, no markdown fences."
    )

    raw = await llm.complete(
        task="scoring",
        system=system_prompt,
        user=f"Business description:\n\n{business_description}",
    )

    # Strip markdown fences if present
    if raw.startswith("```"):
        lines = raw.split("\n")
        raw = "\n".join(lines[1:-1]) if len(lines) > 2 else raw

    data = json.loads(raw)
    profile = ICPProfile(
        name=data.get("name", "Generated Profile"),
        business_description=business_description,
        signal_weights=data.get("signal_weights", {}),
        bonuses=data.get("bonuses", {}),
        disqualifiers=data.get("disqualifiers", []),
        size_sweet_spot_min=data.get("size_sweet_spot_min", 50),
        size_sweet_spot_max=data.get("size_sweet_spot_max", 500),
        is_default=False,
    )
    db.add(profile)
    await db.commit()
    await db.refresh(profile)
    return profile
