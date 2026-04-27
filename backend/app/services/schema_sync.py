"""
Dynamically creates and evolves the `results` table in the GFS database
to match whatever columns Linkup returned for this search.
Schema evolves per search, committed immutably via GFS.
"""
import json
import logging
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

logger = logging.getLogger(__name__)

CORE_COLUMNS = {
    "search_id": "INTEGER",
    "name": "TEXT",
    "domain": "TEXT",
}


async def sync_and_insert(
    results: list[dict],
    search_id: int,
    gfs_db: AsyncSession,
) -> list[str]:
    """
    1. Detect all columns across all result rows
    2. CREATE TABLE IF NOT EXISTS results with those columns
    3. ALTER TABLE ADD COLUMN for any new columns not yet in the table
    4. INSERT all rows
    Returns list of column names used.
    """
    if not results:
        return list(CORE_COLUMNS.keys())

    all_keys: set[str] = set()
    for row in results:
        all_keys.update(k for k in row.keys() if k != "id")

    dynamic = {k: "TEXT" for k in all_keys if k not in CORE_COLUMNS}
    all_col_defs = {**CORE_COLUMNS, **dynamic}

    col_sql = ", ".join(f'"{col}" {dtype}' for col, dtype in all_col_defs.items())
    await gfs_db.execute(text(f"""
        CREATE TABLE IF NOT EXISTS results (
            id SERIAL PRIMARY KEY,
            {col_sql}
        )
    """))
    await gfs_db.commit()

    existing_result = await gfs_db.execute(text("""
        SELECT column_name FROM information_schema.columns
        WHERE table_name = 'results' AND table_schema = 'public'
    """))
    existing_cols = {row[0] for row in existing_result.fetchall()}

    for col, dtype in all_col_defs.items():
        if col not in existing_cols:
            logger.info(f"Adding new column to results: {col} {dtype}")
            await gfs_db.execute(text(f'ALTER TABLE results ADD COLUMN "{col}" {dtype}'))
    await gfs_db.commit()

    for row in results:
        data = {k: v for k, v in row.items() if k != "id"}
        data["search_id"] = search_id

        serialized = {}
        for k, v in data.items():
            if isinstance(v, (list, dict)):
                serialized[k] = json.dumps(v)
            elif v is None:
                serialized[k] = None
            elif k == "search_id":
                serialized[k] = int(v)   # only INTEGER column — must stay int
            else:
                serialized[k] = str(v)   # all other columns are TEXT

        cols = ", ".join(f'"{k}"' for k in serialized.keys())
        vals = ", ".join(f":{k}" for k in serialized.keys())
        await gfs_db.execute(
            text(f"INSERT INTO results ({cols}) VALUES ({vals})"),
            serialized,
        )
    await gfs_db.commit()

    logger.info(f"Inserted {len(results)} rows into results table with {len(all_col_defs)} columns")
    return list(all_col_defs.keys())
