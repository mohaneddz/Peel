from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .analysis_service import analysis_service
from .apply_service import apply_service
from .models import (
    AnalyzeRequest,
    ApplyJobStatus,
    ApplyPlanRequest,
    ApplyPlanResponse,
    AuthStatusResponse,
    AutoSortRequest,
    AutoSortResponse,
    CredentialsStartRequest,
    CredentialsVerifyRequest,
    DuplicateGroup,
    DuplicateMatch,
    DuplicatesRequest,
    LoadedPack,
    LoadPacksRequest,
    LocalAuthRequest,
    PackSummary,
    SessionStringAuthRequest,
    SimilarRequest,
    StickerAnalysis,
)
from .telegram_service import telegram_manager


@asynccontextmanager
async def lifespan(app: FastAPI):
    yield
    await telegram_manager.disconnect()


app = FastAPI(
    title="Peel — Stickers. Sorted. API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health():
    return {"ok": True}


# --- Auth Endpoints ---

@app.get("/api/auth/status", response_model=AuthStatusResponse)
async def auth_status():
    return await telegram_manager.get_status()


@app.post("/api/auth/local", response_model=AuthStatusResponse)
async def auth_local(req: LocalAuthRequest):
    try:
        return await telegram_manager.connect_local(req.api_json_path, req.session_path)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/auth/credentials", response_model=AuthStatusResponse)
async def auth_credentials(req: CredentialsStartRequest):
    try:
        return await telegram_manager.start_browser_login(req.api_id, req.api_hash, req.phone)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/auth/verify", response_model=AuthStatusResponse)
async def auth_verify(req: CredentialsVerifyRequest):
    try:
        return await telegram_manager.verify_browser_login(req.code, req.password)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/auth/session-string", response_model=AuthStatusResponse)
async def auth_session_string(req: SessionStringAuthRequest):
    try:
        return await telegram_manager.connect_session_string(req.api_id, req.api_hash, req.session_string)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/auth/logout")
async def auth_logout():
    await telegram_manager.disconnect()
    return {"ok": True}


# --- Pack & Media Endpoints ---

@app.get("/api/packs", response_model=list[PackSummary])
async def list_packs():
    try:
        return await telegram_manager.list_owned_packs()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/packs/load", response_model=list[LoadedPack])
async def load_packs(req: LoadPacksRequest):
    if not req.short_names:
        return []
    try:
        return await telegram_manager.load_packs(req.short_names, force_refresh=req.force_refresh)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/packs/{short_name}/icon")
async def get_pack_icon(short_name: str):
    path = await telegram_manager.get_pack_icon_path(short_name)
    if path is None:
        raise HTTPException(status_code=404, detail="Pack icon unavailable")
    return FileResponse(
        path,
        media_type="image/png",
        headers={"Cache-Control": "public, max-age=86400"},
    )


@app.get("/api/media/{doc_id}")
async def get_media(doc_id: str):
    path = telegram_manager.get_cached_thumb_path(doc_id)
    if path is None:
        raise HTTPException(status_code=404, detail="Sticker media not cached yet")
    media_type = "image/png" if path.suffix == ".png" else (
        "image/webp" if path.suffix == ".webp" else "video/webm"
    )
    return FileResponse(
        path,
        media_type=media_type,
        headers={"Cache-Control": "public, max-age=86400"},
    )


# --- Visual Analysis & Auto-Sort Endpoints ---

@app.post("/api/analyze", response_model=dict[str, StickerAnalysis])
async def analyze_stickers(req: AnalyzeRequest):
    try:
        return analysis_service.analyze_batch(req.doc_ids, run_ocr=req.run_ocr)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/analyze/duplicates", response_model=list[DuplicateGroup])
async def find_duplicates(req: DuplicatesRequest):
    try:
        return analysis_service.find_duplicates(req.doc_ids, threshold=req.threshold)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/analyze/similar", response_model=list[DuplicateMatch])
async def find_similar(req: SimilarRequest):
    try:
        return analysis_service.find_similar(req.target_doc_id, req.candidate_doc_ids, top_k=req.top_k)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/analyze/autosort", response_model=AutoSortResponse)
async def auto_sort(req: AutoSortRequest):
    try:
        return analysis_service.auto_sort(req)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


# --- Apply Engine Endpoints ---

@app.post("/api/apply/plan", response_model=ApplyPlanResponse)
async def build_apply_plan(req: ApplyPlanRequest):
    try:
        return await apply_service.build_plan(req)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/apply/execute", response_model=ApplyJobStatus)
async def execute_apply(req: ApplyPlanRequest):
    try:
        return await apply_service.start_apply_job(req)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/apply/jobs/{job_id}", response_model=ApplyJobStatus)
async def get_apply_job(job_id: str):
    job = apply_service.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


# Serve built frontend if present (production single-server mode)
FRONTEND_DIST = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend")
