from datetime import datetime
from enum import Enum
from typing import Optional
from sqlalchemy import Integer, String, Text, DateTime, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.core.database import Base


class RunStatus(str, Enum):
    draft = "draft"
    challenged = "challenged"
    searched = "searched"
    deduped = "deduped"
    scored = "scored"
    exported = "exported"


class Run(Base):
    __tablename__ = "runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    hypothesis: Mapped[str] = mapped_column(Text)
    challenge_response: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    refined_hypothesis: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    linkup_query: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String, default=RunStatus.draft)
    icp_profile_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("icp_profiles.id"), nullable=True
    )
    gfs_commit: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    linkup_depth: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )

    companies: Mapped[list["Company"]] = relationship(  # noqa: F821
        "Company", back_populates="run", cascade="all, delete-orphan"
    )
    icp_profile: Mapped[Optional["ICPProfile"]] = relationship(  # noqa: F821
        "ICPProfile"
    )
