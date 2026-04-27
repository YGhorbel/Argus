from datetime import datetime
from typing import Optional
from sqlalchemy import Integer, String, Text, DateTime, JSON
from sqlalchemy.orm import Mapped, mapped_column
from app.core.database import Base


class Search(Base):
    __tablename__ = "searches"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    intent: Mapped[str] = mapped_column(Text)
    linkup_query: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    linkup_depth: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    result_count: Mapped[int] = mapped_column(Integer, default=0)
    gfs_commit_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    schema_snapshot: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    results_json: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)  # cached Linkup rows
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
