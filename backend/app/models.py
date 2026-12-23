from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


class LocalAuthRequest(BaseModel):
    api_json_path: str
    session_path: str


class CredentialsStartRequest(BaseModel):
    api_id: int
    api_hash: str
    phone: str


class CredentialsVerifyRequest(BaseModel):
    code: str
    password: str | None = None


class SessionStringAuthRequest(BaseModel):
    api_id: int
    api_hash: str
    session_string: str


class AuthUserInfo(BaseModel):
    id: int
    first_name: str
    last_name: str | None = None
    username: str | None = None
    phone_masked: str | None = None


class AuthStatusResponse(BaseModel):
    connected: bool
    mode: Literal["none", "local", "browser", "session_string"] = "none"
    user: AuthUserInfo | None = None
    pending_phone: str | None = None
    needs_password: bool = False
    session_string: str | None = None


class PackSummary(BaseModel):
    short_name: str
    title: str
    count: int
    capacity: int = 120
    archived: bool = False
    official: bool = False
    is_emojis: bool = False
    is_owned: bool = True
    has_custom_cover: bool = False
    thumb_doc_id: str | None = None
    icon_url: str | None = None


class StickerItem(BaseModel):
    doc_id: str
    instance_id: str = ""
    pack_short_name: str
    position: int
    mime_type: str
    emojis: list[str] = Field(default_factory=list)
    keywords: list[str] = Field(default_factory=list)
    is_animated: bool = False
    is_video: bool = False
    has_preview: bool = True
    preview_url: str
    original_url: str = ""
    file_size: int = 0


class LoadedPack(BaseModel):
    short_name: str
    title: str
    capacity: int = 120
    is_owned: bool = True
    has_custom_cover: bool = False
    live_hash: str = ""
    icon_url: str = ""
    stickers: list[StickerItem]


class LoadPacksRequest(BaseModel):
    short_names: list[str]
    force_refresh: bool = False


# --- Pack Management Requests ---

class CheckShortNameResponse(BaseModel):
    short_name: str
    available: bool


class CreatePackRequest(BaseModel):
    title: str
    short_name: str
    seed_doc_ids: list[str] = Field(min_length=1)


class RenamePackRequest(BaseModel):
    title: str


class DuplicatePackRequest(BaseModel):
    new_title: str
    new_short_name: str


class MergePacksRequest(BaseModel):
    source_short_names: list[str] = Field(min_length=1)
    target_short_name: str
    delete_sources: bool = False
    overflow_new_title: str | None = None
    overflow_new_short_name: str | None = None


class SplitPackRequest(BaseModel):
    doc_ids: list[str] = Field(min_length=1)
    new_title: str
    new_short_name: str
    remove_from_source: bool = True


class ImportPackRequest(BaseModel):
    url_or_short_name: str


class SetCoverFromStickerRequest(BaseModel):
    doc_id: str


# --- Analysis & Smart Organization ---

class StickerAnalysis(BaseModel):
    doc_id: str
    analysis_version: str = "2.0.0"
    embedding_version: str = "vis-v2"
    background_type: Literal["transparent", "white", "dark", "colored", "unknown"] = "unknown"
    transparent_ratio: float = 0.0
    white_border_ratio: float = 0.0
    dominant_hex: str = "#888888"
    hue: float = 0.0
    saturation: float = 0.0
    lightness: float = 0.5
    aspect_ratio: float = 1.0
    width: int = 0
    height: int = 0
    has_text: bool = False
    text_confidence: float = 0.0
    detected_text: str = ""
    text_languages: list[str] = Field(default_factory=list)
    visual_style: Literal[
        "photo_meme", "anime", "manga_bw", "illustration", "text_card", "cursed_absurd", "unknown"
    ] = "unknown"
    subject_tags: list[str] = Field(default_factory=list)
    emotion: str = "neutral"
    classification_confidence: float = 0.75
    frame_count_analyzed: int = 1
    user_corrected: bool = False
    cluster_id: int | None = None
    dhash: str = ""
    phash: str = ""


class AnalyzeRequest(BaseModel):
    doc_ids: list[str]
    run_ocr: bool = True


class DuplicateMatch(BaseModel):
    doc_id: str
    similarity: float


class DuplicateGroup(BaseModel):
    id: str
    max_similarity: float
    kind: Literal["exact_duplicate", "near_duplicate", "meme_variation"] = "near_duplicate"
    text_differs: bool = False
    is_retained: bool = False
    members: list[DuplicateMatch]


class DuplicatesRequest(BaseModel):
    doc_ids: list[str]
    threshold: float = Field(default=0.84, ge=0.5, le=1.0)
    include_meme_variations: bool = True


class SimilarRequest(BaseModel):
    target_doc_id: str
    candidate_doc_ids: list[str]
    top_k: int = Field(default=12, ge=1, le=50)


class SuggestReplacementsRequest(BaseModel):
    anchor_doc_id: str
    incoming_doc_id: str
    target_pack_doc_ids: list[str]
    source_pack_doc_ids: list[str]
    top_k: int = Field(default=4, ge=1, le=12)


class ReplacementSuggestion(BaseModel):
    doc_id: str
    independence_score: float
    fit_score: float
    combined_score: float
    reason: str


class PackRuleConfig(BaseModel):
    short_name: str
    rule: Literal[
        "keep_order",
        "white_bg_only",
        "no_text_only",
        "prioritize_transparent",
        "text_only",
        "overflow",
    ] = "keep_order"
    max_capacity: int = 120


class AutoSortPackInput(BaseModel):
    short_name: str
    doc_ids: list[str]
    emojis_by_doc: dict[str, list[str]] = Field(default_factory=dict)


class AutoSortRequest(BaseModel):
    packs: list[AutoSortPackInput]
    strategy: Literal[
        "similarity_chain",
        "cluster_groups",
        "background_type",
        "color_spectrum",
        "text_split",
        "emotion",
        "rule_distribute",
    ]
    scope: Literal["per_pack", "across_packs"] = "per_pack"
    rules: list[PackRuleConfig] = Field(default_factory=list)


class AutoSortResponse(BaseModel):
    packs: list[AutoSortPackInput]
    summary: str
    warnings: list[str] = Field(default_factory=list)
    cluster_map: dict[str, int] = Field(default_factory=dict)


# --- Virtual Collections & Local State ---

class VirtualCollection(BaseModel):
    id: str
    name: str
    color: str = "#D7FA79"
    doc_ids: list[str] = Field(default_factory=list)


class StudioStateResponse(BaseModel):
    favourites: list[str] = Field(default_factory=list)
    collections: list[VirtualCollection] = Field(default_factory=list)
    retained_duplicates: list[list[str]] = Field(default_factory=list)
    analysis_overrides: dict[str, dict[str, Any]] = Field(default_factory=dict)


class AnalysisCorrectionRequest(BaseModel):
    doc_id: str
    background_type: str | None = None
    has_text: bool | None = None
    visual_style: str | None = None
    emotion: str | None = None
    subject_tags: list[str] | None = None
    detected_text: str | None = None


class ToggleFavouriteRequest(BaseModel):
    doc_id: str


class CreateCollectionRequest(BaseModel):
    name: str
    color: str = "#D7FA79"
    doc_ids: list[str] = Field(default_factory=list)


class UpdateCollectionRequest(BaseModel):
    name: str | None = None
    color: str | None = None
    doc_ids: list[str] | None = None


class RetainDuplicateRequest(BaseModel):
    doc_ids: list[str] = Field(min_length=2)
    retained: bool = True


# --- Sync / Apply & Backups ---

class DesiredStickerState(BaseModel):
    doc_id: str
    instance_id: str = ""
    is_copy: bool = False
    emojis: list[str] = Field(default_factory=list)
    keywords: list[str] = Field(default_factory=list)


class DesiredPackState(BaseModel):
    short_name: str
    stickers: list[DesiredStickerState]


class ApplyPlanRequest(BaseModel):
    packs: list[DesiredPackState]
    removed_doc_ids: list[str] = Field(default_factory=list)
    buffer_pack_short_name: str | None = None
    expected_hashes: dict[str, str] = Field(default_factory=dict)
    force_overwrite_conflicts: bool = False


class PlannedTransfer(BaseModel):
    doc_id: str
    source_pack: str
    target_pack: str


class PlannedCopy(BaseModel):
    source_doc_id: str
    instance_id: str
    target_pack: str


class PlannedMetadataUpdate(BaseModel):
    doc_id: str
    pack_short_name: str
    emojis: list[str]
    keywords: list[str]


class PlannedPackReorder(BaseModel):
    short_name: str
    move_count: int
    total_stickers: int


class PackConflict(BaseModel):
    short_name: str
    expected_hash: str
    live_hash: str
    reason: str


class ApplyPlanResponse(BaseModel):
    can_apply: bool
    blockers: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    conflicts: list[PackConflict] = Field(default_factory=list)
    modified_packs: list[str] = Field(default_factory=list)
    transfers: list[PlannedTransfer] = Field(default_factory=list)
    copies: list[PlannedCopy] = Field(default_factory=list)
    reorders: list[PlannedPackReorder] = Field(default_factory=list)
    metadata_updates: list[PlannedMetadataUpdate] = Field(default_factory=list)
    removals: list[dict[str, str]] = Field(default_factory=list)
    needs_buffer_slot: bool = False
    suggested_buffer_pack: str | None = None
    total_operations: int = 0


class ApplyJobStatus(BaseModel):
    job_id: str
    status: Literal["pending", "running", "completed", "failed", "partial"]
    phase: str = "init"
    progress: float = 0.0
    completed_ops: int = 0
    total_ops: int = 0
    logs: list[str] = Field(default_factory=list)
    error: str | None = None
    backup_id: str | None = None
    backup_path: str | None = None
    can_retry: bool = False
    failed_ops: list[dict[str, Any]] = Field(default_factory=list)
    result_summary: dict[str, Any] | None = None


class BackupSummary(BaseModel):
    backup_id: str
    timestamp: str
    packs: list[str]
    sticker_count: int
    reason: str = "pre-sync"
