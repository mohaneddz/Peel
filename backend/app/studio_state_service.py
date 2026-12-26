from __future__ import annotations

import json
import uuid
from pathlib import Path

from .models import StudioStateResponse, VirtualCollection
from .tenancy import PerUser
from .telegram_service import cache_dir


class StudioStateService:
    """Persists local-only Peel organization: favourites, virtual collections, and retained duplicates."""

    def __init__(self) -> None:
        self._state = StudioStateResponse()
        self._loaded = False
        self._file = cache_dir() / "studio_state.json"

    def _ensure_loaded(self) -> None:
        if self._loaded:
            return
        self._loaded = True
        if self._file.is_file():
            try:
                raw = json.loads(self._file.read_text(encoding="utf-8"))
                self._state = StudioStateResponse(**raw)
            except Exception:
                self._state = StudioStateResponse()

    def _save(self) -> None:
        self._file.write_text(
            json.dumps(self._state.model_dump(), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    def get_state(self) -> StudioStateResponse:
        self._ensure_loaded()
        return self._state

    def toggle_favourite(self, doc_id: str) -> StudioStateResponse:
        self._ensure_loaded()
        if doc_id in self._state.favourites:
            self._state.favourites = [d for d in self._state.favourites if d != doc_id]
        else:
            self._state.favourites.append(doc_id)
        self._save()
        return self._state

    def create_collection(self, name: str, color: str, doc_ids: list[str]) -> StudioStateResponse:
        self._ensure_loaded()
        col = VirtualCollection(
            id=f"col-{str(uuid.uuid4())[:8]}",
            name=name.strip() or "Untitled Collection",
            color=color,
            doc_ids=list(dict.fromkeys(doc_ids)),
        )
        self._state.collections.append(col)
        self._save()
        return self._state

    def update_collection(
        self,
        collection_id: str,
        name: str | None = None,
        color: str | None = None,
        doc_ids: list[str] | None = None,
    ) -> StudioStateResponse:
        self._ensure_loaded()
        for col in self._state.collections:
            if col.id == collection_id:
                if name is not None:
                    col.name = name.strip() or col.name
                if color is not None:
                    col.color = color
                if doc_ids is not None:
                    col.doc_ids = list(dict.fromkeys(doc_ids))
                break
        self._save()
        return self._state

    def delete_collection(self, collection_id: str) -> StudioStateResponse:
        self._ensure_loaded()
        self._state.collections = [c for c in self._state.collections if c.id != collection_id]
        self._save()
        return self._state

    def set_retained_duplicate(self, doc_ids: list[str], retained: bool = True) -> StudioStateResponse:
        self._ensure_loaded()
        key = sorted(set(doc_ids))
        if len(key) < 2:
            return self._state
        existing = [sorted(set(p)) for p in self._state.retained_duplicates]
        if retained:
            if key not in existing:
                existing.append(key)
        else:
            existing = [p for p in existing if p != key]
        self._state.retained_duplicates = existing
        self._save()
        return self._state

    def is_group_retained(self, doc_ids: list[str]) -> bool:
        self._ensure_loaded()
        s = set(doc_ids)
        for pair in self._state.retained_duplicates:
            ps = set(pair)
            if ps and ps.issubset(s):
                return True
        return False

    def save_analysis_override(self, doc_id: str, patch: dict) -> StudioStateResponse:
        self._ensure_loaded()
        current = dict(self._state.analysis_overrides.get(doc_id, {}))
        for k, v in patch.items():
            if v is not None:
                current[k] = v
        current["user_corrected"] = True
        self._state.analysis_overrides[doc_id] = current
        self._save()
        return self._state

    def get_analysis_override(self, doc_id: str) -> dict | None:
        self._ensure_loaded()
        return self._state.analysis_overrides.get(doc_id)


studio_state_service: StudioStateService = PerUser(StudioStateService)  # type: ignore[assignment]
