from datetime import datetime
from enum import Enum
from typing import Optional
from sqlalchemy import Integer, String, Text, DateTime, ForeignKey, Boolean, JSON, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.core.database import Base


class DedupStatus(str, Enum):
    new = "new"
    already_known = "already_known"
    re_engaged = "re_engaged"


class Company(Base):
    __tablename__ = "companies"
    __table_args__ = (
        UniqueConstraint("domain", "run_id", name="uq_company_domain_run"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[int] = mapped_column(Integer, ForeignKey("runs.id"))
    name: Mapped[str] = mapped_column(String)
    domain: Mapped[Optional[str]] = mapped_column(String, nullable=True, index=True)
    employee_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    country: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    technologies: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    funding_stage: Mapped[Optional[str]] = mapped_column(String, nullable=True)

    # Dedup fields
    dedup_status: Mapped[str] = mapped_column(String, default="new")
    first_seen_run_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    first_seen_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)

    # ICP fields
    icp_score: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    icp_tier: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    score_breakdown: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    disqualified: Mapped[bool] = mapped_column(Boolean, default=False)
    disqualification_reason: Mapped[Optional[str]] = mapped_column(String, nullable=True)

    # Linkup fields
    linkup_sources: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    raw_linkup_output: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    enriched: Mapped[bool] = mapped_column(Boolean, default=False)

    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    run: Mapped["Run"] = relationship("Run", back_populates="companies")  # noqa: F821
