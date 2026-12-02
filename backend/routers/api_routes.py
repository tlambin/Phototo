import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path

os.environ.setdefault("OPENCV_FFMPEG_LOGLEVEL", "quiet")
os.environ.setdefault("OPENCV_LOG_LEVEL", "SILENT")

from urllib.parse import urlparse

from fastapi import FastAPI, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

_ROOT_DIR = Path(__file__).resolve().parents[2]
for _sub in ("backend/core", "backend/engines", "backend/routers"):
    _p = str(_ROOT_DIR / _sub)
    if _p not in sys.path:
        sys.path.insert(0, _p)

from pipeline_runner import seed_startup_resume_notifications
from system_router import router as system_router, clear_sse_shutdown, request_sse_shutdown
from libraries_router import router as libraries_router
from gallery_router import router as gallery_router
from faces_router import router as faces_router
from search_map_router import router as search_map_router
from metadata_studio_router import router as metadata_studio_router
from groups_router import router as groups_router


@asynccontextmanager
async def _app_lifespan(_app: FastAPI):
    clear_sse_shutdown()
    seed_startup_resume_notifications()
    try:
        yield
    finally:
        request_sse_shutdown()


app = FastAPI(title="Phototo — Galerie & Studio IA", lifespan=_app_lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1024)


@app.middleware("http")
async def _csrf_origin_guard(request: Request, call_next):
    req_host = str(request.headers.get("host") or "").strip().lower()
    if req_host:
        host_only = req_host[1:req_host.index("]")] if req_host.startswith("[") and "]" in req_host else req_host.rsplit(":", 1)[0]
        allowed_hosts = {"127.0.0.1", "localhost", "::1"}
        if request.client and request.client.host == "testclient":
            allowed_hosts.add("testserver")
        if host_only not in allowed_hosts:
            return JSONResponse({"detail": "Hôte non autorisé."}, status_code=403)
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        sec_fetch = str(request.headers.get("sec-fetch-site") or "").strip().lower()
        if sec_fetch and sec_fetch not in ("same-origin", "none"):
            return JSONResponse({"detail": "Requête cross-site refusée."}, status_code=403)
        for hdr_name in ("origin", "referer"):
            hdr_val = str(request.headers.get(hdr_name) or "").strip()
            if not hdr_val:
                continue
            if hdr_val.lower() == "null":
                return JSONResponse({"detail": "Origine nulle non autorisée."}, status_code=403)
            parsed = urlparse(hdr_val)
            netloc = (parsed.netloc or "").lower()
            if not netloc or (req_host and netloc != req_host):
                return JSONResponse({"detail": "Origine non autorisée."}, status_code=403)
    return await call_next(request)

app.include_router(system_router)
app.include_router(libraries_router)
app.include_router(gallery_router)
app.include_router(faces_router)
app.include_router(search_map_router)
app.include_router(metadata_studio_router)
app.include_router(groups_router)
