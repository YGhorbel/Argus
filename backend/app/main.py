import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.core.database import create_static_tables, clear_gfs_url_cache
from app.api.research import router as research_router
from app.api.gfs_router import router as gfs_router
from app.api.migrate import router as migrate_router
from app.services.gfs_service import ensure_initial_commit

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Creating static database tables...")
    await create_static_tables()
    logger.info("Ensuring GFS initial commit...")
    ensure_initial_commit()
    logger.info("Startup complete.")
    yield


app = FastAPI(title="Argus", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(ConnectionRefusedError)
async def connection_refused_handler(request: Request, exc: ConnectionRefusedError):
    clear_gfs_url_cache()
    return JSONResponse(status_code=503, content={"detail": "GFS DB port changed, retry"})


@app.exception_handler(OSError)
async def os_error_handler(request: Request, exc: OSError):
    if exc.errno == 111:
        clear_gfs_url_cache()
        return JSONResponse(status_code=503, content={"detail": "GFS DB port changed, retry"})
    raise exc


app.include_router(research_router, tags=["research"])
app.include_router(gfs_router, prefix="/gfs", tags=["gfs"])
app.include_router(migrate_router, tags=["migrate"])


@app.get("/health")
async def health():
    return {"status": "ok", "version": "1.0.0"}
