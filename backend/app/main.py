"""FastAPI application: API, static mounts, startup schema creation and seeding."""

from __future__ import annotations

import logging
import mimetypes
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.exc import OperationalError

from . import models  # noqa: F401 - registers tables on Base.metadata
from .config import get_settings
from .db import Base, get_engine, session_factory
from .routers import admin, public
from .seed import seed_dataset, seed_ruleset

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("app")


def init_database(retries: int = 15, delay: float = 2.0) -> None:
    settings = get_settings()
    engine = get_engine()
    for attempt in range(1, retries + 1):
        try:
            Base.metadata.create_all(engine)
            break
        except OperationalError:
            if attempt == retries:
                raise
            log.warning("Database not reachable yet (attempt %d/%d); retrying...", attempt, retries)
            time.sleep(delay)
    with session_factory()() as db:
        seed_ruleset(db, settings.seed_ruleset_path)
        seed_dataset(db, settings.seed_dataset_path)


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_database()
    yield


app = FastAPI(
    title="Dark Pattern Detector API",
    version="1.0.0",
    description="Rulesets, scans, user feedback, validation and ruleset improvement for the "
    "Dark Pattern Detector Chrome extension.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"chrome-extension://.*",
    allow_origins=["http://localhost:8000", "http://127.0.0.1:8000"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _format_loc(loc: tuple) -> str:
    parts = [str(p) for p in loc if p not in ("body", "query", "path", "header")]
    return ".".join(parts) or "request"


@app.exception_handler(RequestValidationError)
async def validation_error_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    errors = [{"loc": [str(p) for p in e.get("loc", ())], "msg": e.get("msg", "")} for e in exc.errors()]
    message = "; ".join(f"{_format_loc(tuple(e['loc']))}: {e['msg']}" for e in errors) or "Invalid request."
    return JSONResponse(status_code=422, content={"detail": message, "errors": errors})


@app.exception_handler(Exception)
async def unhandled_error_handler(_: Request, exc: Exception) -> JSONResponse:
    log.exception("Unhandled error", exc_info=exc)
    return JSONResponse(status_code=500, content={"detail": "Internal server error."})


app.include_router(public.router)
app.include_router(admin.router)


@app.get("/", include_in_schema=False)
def root() -> RedirectResponse:
    return RedirectResponse(url="/admin/")


mimetypes.add_type("font/woff2", ".woff2")


def _mount_static() -> None:
    settings = get_settings()
    for path, directory, html in (
        ("/admin", settings.admin_dir, True),
        ("/demo", settings.demo_dir, True),
        ("/design-system", settings.design_system_dir, False),
    ):
        if directory.is_dir():
            app.mount(path, StaticFiles(directory=directory, html=html), name=path.strip("/"))
        else:
            log.warning("Static directory %s not found; %s is not served.", directory, path)


_mount_static()
