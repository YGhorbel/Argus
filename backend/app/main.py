import logging
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.core.database import create_all_tables, AsyncSessionLocal, clear_url_cache
from app.models.icp_profile import seed_default_profile
from app.api.runs import router as runs_router
from app.api.scoring import router as scoring_router
from app.api.export import router as export_router
from app.api.gfs_router import router as gfs_router
from app.services.gfs_service import ensure_initial_commit

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Prospector AI", version="0.2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-GFS-Commit"],
)


@app.exception_handler(ConnectionRefusedError)
async def connection_refused_handler(request: Request, exc: ConnectionRefusedError):
    """GFS changed container port — clear URL cache so next request gets the new port."""
    logger.warning(f"ConnectionRefusedError on {request.url.path} — clearing URL cache: {exc}")
    clear_url_cache()
    return JSONResponse(
        status_code=503,
        content={"detail": "Database temporarily unavailable (GFS port changed), please retry"},
    )


@app.exception_handler(OSError)
async def os_error_handler(request: Request, exc: OSError):
    """Catch low-level connection errors (ECONNREFUSED) from asyncpg."""
    if exc.errno == 111:  # ECONNREFUSED
        logger.warning(f"ECONNREFUSED on {request.url.path} — clearing URL cache: {exc}")
        clear_url_cache()
        return JSONResponse(
            status_code=503,
            content={"detail": "Database temporarily unavailable (GFS port changed), please retry"},
        )
    raise exc


@app.on_event("startup")
async def startup():
    logger.info("Creating database tables...")
    await create_all_tables()
    logger.info("Seeding default ICP profile...")
    async with AsyncSessionLocal() as db:
        await seed_default_profile(db)
    logger.info("Ensuring GFS initial commit...")
    ensure_initial_commit()
    logger.info("Startup complete.")


app.include_router(runs_router, prefix="/runs", tags=["runs"])
app.include_router(scoring_router, tags=["scoring"])
app.include_router(export_router, tags=["export"])
app.include_router(gfs_router, prefix="/gfs", tags=["gfs"])


@app.get("/health")
async def health():
    return {"status": "ok", "version": "0.2.0"}
