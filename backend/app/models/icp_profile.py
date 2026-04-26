from datetime import datetime
from sqlalchemy import Integer, String, Text, DateTime, Boolean, JSON
from sqlalchemy.orm import Mapped, mapped_column
from app.core.database import Base
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select


class ICPProfile(Base):
    __tablename__ = "icp_profiles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String)
    business_description: Mapped[str] = mapped_column(Text)
    signal_weights: Mapped[dict] = mapped_column(JSON)
    bonuses: Mapped[dict] = mapped_column(JSON)
    disqualifiers: Mapped[list] = mapped_column(JSON)
    size_sweet_spot_min: Mapped[int] = mapped_column(Integer, default=50)
    size_sweet_spot_max: Mapped[int] = mapped_column(Integer, default=500)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )


GUEPARD_SIGNAL_WEIGHTS = {
    "postgresql": 18,
    "mysql": 12,
    "mssql": 10,
    "clickhouse": 8,
    "mongodb": 3,
    "github-actions": 15,
    "gitlab-ci": 15,
    "circleci": 15,
    "jenkins": 14,
    "buildkite": 10,
    "travis-ci": 6,
    "kubernetes": 20,
    "vercel": 18,
    "netlify": 15,
    "railway": 12,
    "render": 12,
    "docker": 6,
    "cypress": 12,
    "playwright": 12,
    "selenium": 12,
    "jest": 5,
    "nx": 10,
    "turborepo": 10,
    "terraform": 10,
    "pulumi": 10,
    "helm": 8,
    "ansible": 5,
    "kafka": 6,
    "rabbitmq": 6,
    "grpc": 5,
    "liquibase": 15,
    "flyway": 15,
    "dbt": 8,
}

GUEPARD_BONUSES = {
    "size_sweet_spot": 10,
    "size_adjacent": 4,
    "funding_b_c": 8,
    "funding_a": 4,
    "db_plus_ci": 10,
    "preview_plus_ci": 8,
    "multi_db": 12,
}

GUEPARD_DISQUALIFIERS = [
    {"slug": "aurora", "reason": "Managed DB (AWS Aurora), different sales motion"},
    {"slug": "aws-aurora", "reason": "Managed DB (AWS Aurora), different sales motion"},
]


async def seed_default_profile(db: AsyncSession) -> None:
    """Insert the Guepard ICP v2 default profile if no profiles exist."""
    result = await db.execute(select(ICPProfile).limit(1))
    existing = result.scalar_one_or_none()
    if existing:
        return

    profile = ICPProfile(
        name="Guepard ICP v2",
        business_description=(
            "Guepard clones databases instantly for dev/test/preview environments. "
            "Target: SaaS companies 150-700 employees using PostgreSQL with CI/CD pipelines. "
            "Buyer: VP of Engineering, CTO. Champions: DevOps/Platform engineers."
        ),
        signal_weights=GUEPARD_SIGNAL_WEIGHTS,
        bonuses=GUEPARD_BONUSES,
        disqualifiers=GUEPARD_DISQUALIFIERS,
        size_sweet_spot_min=150,
        size_sweet_spot_max=700,
        is_default=True,
    )
    db.add(profile)
    await db.commit()
