from __future__ import annotations

import asyncio
import contextlib
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, Request, Response, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .analysis_service import analysis_service
from .apply_service import apply_service
from .groq_service import groq_service
from .maintenance import run_maintenance
from .tenancy import current_user
from .models import (
    AnalysisCorrectionRequest,
    AnalyzeRequest,
    ApplyJobStatus,
    ApplyPlanRequest,
    ApplyPlanResponse,
    AuthStatusResponse,
    AutoSortRequest,
    AutoSortResponse,
    BackupSummary,
    CheckShortNameResponse,
    CreateCollectionRequest,
    CreatePackRequest,
    CredentialsStartRequest,
    CredentialsVerifyRequest,
    DuplicateGroup,
    DuplicateMatch,
    DuplicatesRequest,
    DuplicatePackRequest,
    ImportPackRequest,
    LoadedPack,
    LoadPacksRequest,
    LocalAuthRequest,
    MergePacksRequest,
    PackSummary,
    RenamePackRequest,
    ReplacementSuggestion,
    RetainDuplicateRequest,
    SessionStringAuthRequest,
    SetCoverFromStickerRequest,
    SimilarRequest,
    SplitPackRequest,
    StickerAnalysis,
    StudioStateResponse,
    SuggestReplacementsRequest,
    ToggleFavouriteRequest,
    UpdateCollectionRequest,
)
from .organize_service import (
    AutoOrganizeRequest,
    AutoOrganizeResponse,
    OrganizePreset,
    organize_service,
)
from .studio_state_service import studio_state_service
from .telegram_service import (
    IS_HOSTED,
    SESSION_COOKIE_NAME,
    SESSION_MAX_AGE,
    disconnect_all_managers,
    encode_session_cookie,
    get_pooled_manager,
    register_manager,
    release_manager,
    reset_current_manager,
    set_current_manager,
    telegram_manager,
)

logger = logging.getLogger("peel")


@asynccontextmanager
async def lifespan(app: FastAPI):
    janitor = asyncio.create_task(run_maintenance()) if IS_HOSTED else None
    yield
    if janitor:
        janitor.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await janitor
    await disconnect_all_managers()


app = FastAPI(
    title="Peel — Stickers. Sorted. API",
    version="2.0.0",
    lifespan=lifespan,
)

# Hosted Peel is served same-origin, so only local development needs cross-origin access.
if not IS_HOSTED:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

PUBLIC_PATHS = ("/api/health", "/api/auth/")
MAX_COVER_BYTES = 5 * 1024 * 1024


@app.middleware("http")
async def multi_user_session_middleware(request: Request, call_next):
    path = request.url.path
    if not IS_HOSTED or not path.startswith("/api/") or path == "/api/health":
        return await call_next(request)
    mgr, payload = get_pooled_manager(request.cookies.get(SESSION_COOKIE_NAME))
    if payload is not None:
        try:
            await mgr.restore_from_cookie(payload)
        except Exception:
            logger.warning("Could not restore a Telegram session", exc_info=True)
    signed_in = bool(mgr.client and mgr.user_id)
    if not signed_in and not path.startswith(PUBLIC_PATHS):
        return JSONResponse(status_code=401, content={"detail": "Not connected to Telegram. Please sign in first."})
    manager_token = set_current_manager(mgr)
    user_token = current_user.set(mgr.user_id)
    try:
        return await call_next(request)
    finally:
        current_user.reset(user_token)
        reset_current_manager(manager_token)
        # A visitor who never signed in must not leave a Telegram connection behind.
        if not mgr.sid:
            await mgr.disconnect()


async def _attach_session_cookie(response: Response) -> None:
    if not IS_HOSTED:
        return
    payload = telegram_manager.export_cookie_payload()
    if not payload:
        return
    await register_manager(telegram_manager.current())
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=encode_session_cookie(payload),
        httponly=True,
        secure=True,
        samesite="lax",
        max_age=SESSION_MAX_AGE,
        path="/",
    )


@app.get("/api/health")
async def health():
    return {"ok": True, "hosted": IS_HOSTED}


# --- Auth Endpoints ---

@app.get("/api/auth/status", response_model=AuthStatusResponse)
async def auth_status():
    return await telegram_manager.get_status()


@app.post("/api/auth/local", response_model=AuthStatusResponse)
async def auth_local(req: LocalAuthRequest):
    if IS_HOSTED:
        raise HTTPException(
            status_code=400,
            detail="Local session files are only available when running Peel locally. Use Telegram Login or Session String.",
        )
    try:
        return await telegram_manager.connect_local(req.api_json_path, req.session_path)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/auth/credentials", response_model=AuthStatusResponse)
async def auth_credentials(req: CredentialsStartRequest, response: Response):
    try:
        res = await telegram_manager.start_browser_login(req.api_id, req.api_hash, req.phone)
        await _attach_session_cookie(response)
        return res
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/auth/verify", response_model=AuthStatusResponse)
async def auth_verify(req: CredentialsVerifyRequest, response: Response):
    try:
        res = await telegram_manager.verify_browser_login(req.code, req.password)
        await _attach_session_cookie(response)
        return res
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/auth/session-string", response_model=AuthStatusResponse)
async def auth_session_string(req: SessionStringAuthRequest, response: Response):
    try:
        res = await telegram_manager.connect_session_string(req.api_id, req.api_hash, req.session_string)
        await _attach_session_cookie(response)
        return res
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/auth/logout")
async def auth_logout(response: Response):
    await release_manager(telegram_manager.current())
    if IS_HOSTED:
        response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")
    return {"ok": True}


# --- Pack Management & Media Endpoints ---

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


@app.get("/api/packs/check-short-name", response_model=CheckShortNameResponse)
async def check_short_name(short_name: str):
    try:
        avail = await telegram_manager.check_short_name(short_name)
        return CheckShortNameResponse(short_name=short_name, available=avail)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/packs/suggest-short-name")
async def suggest_short_name(title: str):
    try:
        return {"short_name": await telegram_manager.suggest_short_name(title)}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/packs/create", response_model=LoadedPack)
async def create_pack(req: CreatePackRequest):
    try:
        return await telegram_manager.create_pack(req.title, req.short_name, req.seed_doc_ids)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/packs/import", response_model=LoadedPack)
async def import_pack(req: ImportPackRequest):
    try:
        return await telegram_manager.import_pack_from_url(req.url_or_short_name)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/packs/merge")
async def merge_packs(req: MergePacksRequest):
    try:
        return await telegram_manager.merge_packs(
            req.source_short_names,
            req.target_short_name,
            delete_sources=req.delete_sources,
            overflow_new_title=req.overflow_new_title,
            overflow_new_short_name=req.overflow_new_short_name,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/packs/{short_name}/rename", response_model=LoadedPack)
async def rename_pack(short_name: str, req: RenamePackRequest):
    try:
        return await telegram_manager.rename_pack(short_name, req.title)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.delete("/api/packs/{short_name}")
async def delete_pack(short_name: str):
    try:
        return await telegram_manager.delete_pack(short_name)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/packs/{short_name}/duplicate", response_model=LoadedPack)
async def duplicate_pack(short_name: str, req: DuplicatePackRequest):
    try:
        return await telegram_manager.duplicate_pack(short_name, req.new_title, req.new_short_name)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/packs/{short_name}/split")
async def split_pack(short_name: str, req: SplitPackRequest):
    try:
        return await telegram_manager.split_pack(
            short_name,
            req.doc_ids,
            req.new_title,
            req.new_short_name,
            remove_from_source=req.remove_from_source,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/packs/{short_name}/cover/upload", response_model=LoadedPack)
async def upload_pack_cover(short_name: str, file: UploadFile = File(...)):
    try:
        data = await file.read(MAX_COVER_BYTES + 1)
        if len(data) > MAX_COVER_BYTES:
            raise ValueError("Cover image is larger than 5 MB.")
        if not data:
            raise ValueError("Uploaded image file is empty.")
        return await telegram_manager.set_pack_cover_from_image(short_name, data)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/packs/{short_name}/cover/sticker", response_model=LoadedPack)
async def set_pack_cover_sticker(short_name: str, req: SetCoverFromStickerRequest):
    try:
        return await telegram_manager.set_pack_cover_from_sticker(short_name, req.doc_id)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.delete("/api/packs/{short_name}/cover", response_model=LoadedPack)
async def reset_pack_cover(short_name: str):
    try:
        return await telegram_manager.reset_pack_cover(short_name)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/packs/{short_name}/export")
async def export_pack(short_name: str):
    try:
        zip_bytes = await telegram_manager.export_pack_zip(short_name)
        return Response(
            content=zip_bytes,
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{short_name}.zip"'},
        )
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
        headers={"Cache-Control": "private, max-age=3600"},
    )


@app.post("/api/packs/{short_name}/thumbs")
async def get_pack_thumbs_batch(short_name: str, payload: dict):
    doc_ids = [str(d) for d in (payload.get("doc_ids") or []) if d]
    try:
        thumbs = await telegram_manager.fetch_thumbs_batch(short_name, doc_ids)
        return {"thumbs": thumbs}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/media/{doc_id}")
async def get_media(doc_id: str, pack: str | None = None):
    path = await telegram_manager.ensure_media_thumb(doc_id, pack_short_name=pack)
    if path is None:
        raise HTTPException(status_code=404, detail="Sticker media not cached yet")
    media_type = (
        "image/png" if path.suffix == ".png" else
        "image/webp" if path.suffix == ".webp" else
        "image/jpeg" if path.suffix == ".jpg" else
        "video/webm"
    )
    return FileResponse(
        path,
        media_type=media_type,
        headers={"Cache-Control": "private, max-age=86400"},
    )


@app.get("/api/media/{doc_id}/original")
async def get_original_media(doc_id: str, download: bool = False, pack: str | None = None):
    await telegram_manager.ensure_originals([doc_id], pack)
    path = telegram_manager.get_original_media_path(doc_id)
    if path is None:
        raise HTTPException(status_code=404, detail="Original sticker file not cached")
    ext = path.suffix.lower()
    media_type = {
        ".webp": "image/webp",
        ".png": "image/png",
        ".webm": "video/webm",
        ".tgs": "application/x-tgsticker",
    }.get(ext, "application/octet-stream")
    headers = {"Cache-Control": "private, max-age=86400"}
    if download:
        headers["Content-Disposition"] = f'attachment; filename="sticker_{doc_id}{ext}"'
    return FileResponse(path, media_type=media_type, headers=headers)


@app.get("/api/media/{doc_id}/lottie")
async def get_lottie_json(doc_id: str):
    await telegram_manager.ensure_originals([doc_id])
    data = telegram_manager.get_lottie_json(doc_id)
    if data is None:
        raise HTTPException(status_code=404, detail="Animated .tgs sticker not found")
    return JSONResponse(content=data)


# --- Virtual Collections & Local State ---

@app.get("/api/studio/state", response_model=StudioStateResponse)
async def get_studio_state():
    return studio_state_service.get_state()


@app.post("/api/studio/favourites/toggle", response_model=StudioStateResponse)
async def toggle_favourite(req: ToggleFavouriteRequest):
    return studio_state_service.toggle_favourite(req.doc_id)


@app.post("/api/studio/collections", response_model=StudioStateResponse)
async def create_collection(req: CreateCollectionRequest):
    return studio_state_service.create_collection(req.name, req.color, req.doc_ids)


@app.patch("/api/studio/collections/{collection_id}", response_model=StudioStateResponse)
async def update_collection(collection_id: str, req: UpdateCollectionRequest):
    return studio_state_service.update_collection(collection_id, req.name, req.color, req.doc_ids)


@app.delete("/api/studio/collections/{collection_id}", response_model=StudioStateResponse)
async def delete_collection(collection_id: str):
    return studio_state_service.delete_collection(collection_id)


@app.post("/api/studio/retained-duplicates", response_model=StudioStateResponse)
async def set_retained_duplicate(req: RetainDuplicateRequest):
    return studio_state_service.set_retained_duplicate(req.doc_ids, req.retained)


@app.post("/api/studio/analysis-correction", response_model=StudioStateResponse)
async def save_analysis_correction(req: AnalysisCorrectionRequest):
    patch = req.model_dump(exclude={"doc_id"}, exclude_none=True)
    return studio_state_service.save_analysis_override(req.doc_id, patch)


# --- Groq Optional Free-Tier Provider Endpoints ---

@app.get("/api/groq/status")
async def groq_status():
    return groq_service.get_status()


@app.post("/api/groq/configure")
async def groq_configure(payload: dict):
    try:
        return groq_service.configure(
            api_key=payload.get("api_key"),
            selected_model=payload.get("selected_model"),
            selected_vision_model=payload.get("selected_vision_model"),
            token_budget=payload.get("token_budget"),
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/search/caption-batch")
async def caption_search_batch(payload: dict):
    raw_items = payload.get("items") or []
    pairs: list[tuple[str, str]] = []
    for it in raw_items:
        if isinstance(it, dict) and it.get("doc_id") and it.get("data_url"):
            pairs.append((str(it["doc_id"]), str(it["data_url"])))
    try:
        captions = await groq_service.caption_sticker_grid(pairs)
        return {"captions": captions}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/groq/test")
async def groq_test():
    try:
        return await groq_service.test_connection()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/groq/models")
async def groq_models():
    try:
        return {"models": await groq_service.discover_models()}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# --- Auto-Organize & Automatic Pack Creation Endpoints ---

@app.post("/api/organize/run", response_model=AutoOrganizeResponse)
async def run_auto_organize(req: AutoOrganizeRequest):
    try:
        return await organize_service.organize(req)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/organize/presets", response_model=list[OrganizePreset])
async def list_organize_presets():
    return organize_service.list_presets()


@app.post("/api/organize/presets", response_model=list[OrganizePreset])
async def save_organize_preset(preset: OrganizePreset):
    return organize_service.save_preset(preset)


@app.delete("/api/organize/presets/{preset_id}", response_model=list[OrganizePreset])
async def delete_organize_preset(preset_id: str):
    return organize_service.delete_preset(preset_id)


# --- Visual Analysis & Auto-Sort Endpoints ---

@app.post("/api/analyze", response_model=dict[str, StickerAnalysis])
async def analyze_stickers(req: AnalyzeRequest):
    try:
        await telegram_manager.ensure_originals(req.doc_ids)
        return await run_in_threadpool(analysis_service.analyze_batch, req.doc_ids, run_ocr=req.run_ocr)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/analyze/duplicates", response_model=list[DuplicateGroup])
async def find_duplicates(req: DuplicatesRequest):
    try:
        return await run_in_threadpool(
            analysis_service.find_duplicates,
            req.doc_ids,
            threshold=req.threshold,
            include_meme_variations=req.include_meme_variations,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/analyze/similar", response_model=list[DuplicateMatch])
async def find_similar(req: SimilarRequest):
    try:
        return await run_in_threadpool(analysis_service.find_similar, req.target_doc_id, req.candidate_doc_ids, top_k=req.top_k)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/analyze/suggest-replacements", response_model=list[ReplacementSuggestion])
async def suggest_replacements(req: SuggestReplacementsRequest):
    try:
        return await run_in_threadpool(
            analysis_service.suggest_replacements,
            req.anchor_doc_id,
            req.incoming_doc_id,
            req.target_pack_doc_ids,
            req.source_pack_doc_ids,
            top_k=req.top_k,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/analyze/autosort", response_model=AutoSortResponse)
async def auto_sort(req: AutoSortRequest):
    try:
        return await run_in_threadpool(analysis_service.auto_sort, req)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


# --- Sync / Apply & Backups Endpoints ---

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


@app.post("/api/apply/jobs/{job_id}/retry", response_model=ApplyJobStatus)
async def retry_apply_job(job_id: str):
    try:
        return await apply_service.retry_job(job_id)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/backups", response_model=list[BackupSummary])
async def list_backups():
    return apply_service.list_backups()


@app.post("/api/backups/{backup_id}/restore")
async def restore_backup(backup_id: str):
    try:
        return await apply_service.restore_backup(backup_id)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# Serve built frontend if present
FRONTEND_DIST = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend")
