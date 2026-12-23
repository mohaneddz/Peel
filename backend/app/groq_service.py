from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import os
import time
from pathlib import Path
from typing import Any

import httpx
from dotenv import load_dotenv

from .telegram_service import BACKEND_DIR, CACHE_DIR, RUNTIME_SESSIONS_DIR, telegram_manager

load_dotenv(BACKEND_DIR / ".env")

GROQ_API_BASE = "https://api.groq.com/openai/v1"
GROQ_CONFIG_FILE = RUNTIME_SESSIONS_DIR / "groq_config.json"
GROQ_CACHE_FILE = CACHE_DIR / "groq_cache.json"


class GroqRateLimitError(RuntimeError):
    def __init__(self, message: str, retry_after: float = 30.0) -> None:
        super().__init__(message)
        self.retry_after = retry_after


class GroqService:
    """Optional, free-tier-friendly server-side Groq client with dynamic model discovery, caching, and token budgeting."""

    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._api_key: str | None = None
        self._selected_model: str = ""
        self._selected_vision_model: str = ""
        self._token_budget: int = 80_000  # conservative free-tier session budget
        self._cache: dict[str, Any] = {}
        self._models_cache: list[dict[str, Any]] = []
        self._loaded = False

        # Live usage & quota tracking
        self.requests_used: int = 0
        self.prompt_tokens_used: int = 0
        self.completion_tokens_used: int = 0
        self.cache_hits: int = 0
        self.remaining_requests: int | None = None
        self.remaining_tokens: int | None = None
        self.last_error: str | None = None

    def _ensure_loaded(self) -> None:
        if self._loaded:
            return
        self._loaded = True
        if GROQ_CONFIG_FILE.is_file():
            try:
                cfg = json.loads(GROQ_CONFIG_FILE.read_text(encoding="utf-8"))
                self._api_key = cfg.get("api_key") or None
                self._selected_model = cfg.get("selected_model", "")
                self._selected_vision_model = cfg.get("selected_vision_model", "")
                self._token_budget = int(cfg.get("token_budget", 80_000))
            except Exception:
                pass
        if not self._api_key and os.environ.get("GROQ_API_KEY"):
            self._api_key = os.environ["GROQ_API_KEY"].strip()
        elif os.environ.get("GROQ_API_KEY") and not GROQ_CONFIG_FILE.is_file():
            self._api_key = os.environ["GROQ_API_KEY"].strip()
        if GROQ_CACHE_FILE.is_file():
            try:
                self._cache = json.loads(GROQ_CACHE_FILE.read_text(encoding="utf-8"))
            except Exception:
                self._cache = {}

    def _save_config(self) -> None:
        GROQ_CONFIG_FILE.write_text(
            json.dumps(
                {
                    "api_key": self._api_key or "",
                    "selected_model": self._selected_model,
                    "selected_vision_model": self._selected_vision_model,
                    "token_budget": self._token_budget,
                },
                indent=2,
            ),
            encoding="utf-8",
        )

    def _save_cache(self) -> None:
        try:
            GROQ_CACHE_FILE.write_text(json.dumps(self._cache, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass

    @property
    def is_configured(self) -> bool:
        self._ensure_loaded()
        return bool(self._api_key)

    def _mask_key(self) -> str | None:
        if not self._api_key:
            return None
        if len(self._api_key) <= 8:
            return "***"
        return f"{self._api_key[:6]}...{self._api_key[-4:]}"

    def get_status(self) -> dict[str, Any]:
        self._ensure_loaded()
        total_tokens = self.prompt_tokens_used + self.completion_tokens_used
        return {
            "configured": bool(self._api_key),
            "masked_key": self._mask_key(),
            "selected_model": self._selected_model,
            "selected_vision_model": self._selected_vision_model,
            "token_budget": self._token_budget,
            "requests_used": self.requests_used,
            "tokens_used": total_tokens,
            "prompt_tokens_used": self.prompt_tokens_used,
            "completion_tokens_used": self.completion_tokens_used,
            "cache_hits": self.cache_hits,
            "estimated_budget_remaining": max(0, self._token_budget - total_tokens),
            "remaining_requests": self.remaining_requests,
            "remaining_tokens": self.remaining_tokens,
            "models": self._models_cache,
            "last_error": self.last_error,
        }

    def configure(
        self,
        api_key: str | None = None,
        selected_model: str | None = None,
        selected_vision_model: str | None = None,
        token_budget: int | None = None,
    ) -> dict[str, Any]:
        self._ensure_loaded()
        if api_key is not None:
            self._api_key = api_key.strip() or None
        if selected_model is not None:
            self._selected_model = selected_model.strip()
        if selected_vision_model is not None:
            self._selected_vision_model = selected_vision_model.strip()
        if token_budget is not None:
            self._token_budget = max(5_000, min(500_000, int(token_budget)))
        self._save_config()
        return self.get_status()

    async def discover_models(self) -> list[dict[str, Any]]:
        self._ensure_loaded()
        if not self._api_key:
            raise ValueError("Groq API key is not configured.")
        async with httpx.AsyncClient(timeout=20.0) as client:
            res = await client.get(
                f"{GROQ_API_BASE}/models",
                headers={"Authorization": f"Bearer {self._api_key}"},
            )
            if res.status_code != 200:
                raise ValueError(f"Groq API error ({res.status_code}): {res.text[:240]}")
            data = res.json().get("data", [])

        models: list[dict[str, Any]] = []
        for m in data:
            mid = str(m.get("id", ""))
            if not mid or any(skip in mid.lower() for skip in ("whisper", "tts", "orpheus", "guard", "prompt-guard")):
                continue
            low = mid.lower()
            is_vision = any(v in low for v in ("vision", "scout", "maverick", "llava"))
            models.append(
                {
                    "id": mid,
                    "owned_by": m.get("owned_by", ""),
                    "context_window": m.get("context_window", 0),
                    "is_vision": is_vision,
                }
            )
        models.sort(key=lambda x: (0 if x["is_vision"] else 1, x["id"]))
        self._models_cache = models

        # Auto-pick sensible defaults if none set
        if not self._selected_model and models:
            preferred = next(
                (
                    m["id"]
                    for m in models
                    if any(k in m["id"].lower() for k in ("gpt-oss-20b", "qwen", "llama-3.3-70b", "llama-3.1-8b", "gpt-oss-120b"))
                ),
                models[0]["id"],
            )
            self._selected_model = preferred
        if not self._selected_vision_model:
            vis = next((m["id"] for m in models if m["is_vision"]), "")
            if vis:
                self._selected_vision_model = vis
        self._save_config()
        return models

    async def test_connection(self) -> dict[str, Any]:
        t0 = time.perf_counter()
        models = await self.discover_models()
        ms = round((time.perf_counter() - t0) * 1000, 1)
        return {
            "ok": True,
            "latency_ms": ms,
            "model_count": len(models),
            "selected_model": self._selected_model,
            "selected_vision_model": self._selected_vision_model,
            "models": models,
        }

    async def complete_json(
        self,
        system_prompt: str,
        user_payload: dict[str, Any],
        sample_doc_ids: list[str] | None = None,
        max_tokens: int = 900,
    ) -> dict[str, Any]:
        """Structured JSON completion with persistent caching, rate-limit handling, and token budgeting."""
        self._ensure_loaded()
        if not self._api_key:
            raise ValueError("Groq API key not configured.")

        total_tokens = self.prompt_tokens_used + self.completion_tokens_used
        if total_tokens >= self._token_budget:
            raise GroqRateLimitError(
                f"Configured free-tier token budget ({self._token_budget:,}) reached.",
                retry_after=60.0,
            )

        use_vision = bool(sample_doc_ids and self._selected_vision_model)
        model = self._selected_vision_model if use_vision else (self._selected_model or "llama-3.3-70b-versatile")

        cache_key = hashlib.sha256(
            json.dumps(
                {"m": model, "s": system_prompt, "u": user_payload, "imgs": sample_doc_ids or []},
                sort_keys=True,
                ensure_ascii=False,
            ).encode("utf-8")
        ).hexdigest()

        if cache_key in self._cache:
            self.cache_hits += 1
            return self._cache[cache_key]

        user_content: Any = json.dumps(user_payload, ensure_ascii=False)
        if use_vision and sample_doc_ids:
            parts: list[dict[str, Any]] = [{"type": "text", "text": user_content}]
            for did in sample_doc_ids[:2]:
                p = telegram_manager.get_cached_thumb_path(did)
                if p and p.is_file():
                    b64 = base64.b64encode(p.read_bytes()).decode("ascii")
                    parts.append({"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64}"}})
            user_content = parts

        body = {
            "model": model,
            "temperature": 0.2,
            "max_tokens": max_tokens,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_content},
            ],
        }

        async with self._lock:
            async with httpx.AsyncClient(timeout=45.0) as client:
                for attempt in range(3):
                    res = await client.post(
                        f"{GROQ_API_BASE}/chat/completions",
                        headers={
                            "Authorization": f"Bearer {self._api_key}",
                            "Content-Type": "application/json",
                        },
                        json=body,
                    )
                    # Capture live Groq quota headers
                    if "x-ratelimit-remaining-requests" in res.headers:
                        try:
                            self.remaining_requests = int(res.headers["x-ratelimit-remaining-requests"])
                        except ValueError:
                            pass
                    if "x-ratelimit-remaining-tokens" in res.headers:
                        try:
                            self.remaining_tokens = int(res.headers["x-ratelimit-remaining-tokens"])
                        except ValueError:
                            pass

                    if res.status_code == 429:
                        retry_after = float(res.headers.get("retry-after", "15") or "15")
                        if attempt < 2 and retry_after <= 8:
                            await asyncio.sleep(retry_after + 0.5)
                            continue
                        self.last_error = f"Rate limit reached (retry after {retry_after:.0f}s)"
                        raise GroqRateLimitError(self.last_error, retry_after=retry_after)

                    if res.status_code >= 500 and attempt < 2:
                        await asyncio.sleep(1.5 * (attempt + 1))
                        continue

                    if res.status_code != 200:
                        self.last_error = f"Groq HTTP {res.status_code}: {res.text[:220]}"
                        raise RuntimeError(self.last_error)

                    data = res.json()
                    self.requests_used += 1
                    usage = data.get("usage", {})
                    self.prompt_tokens_used += int(usage.get("prompt_tokens", 0))
                    self.completion_tokens_used += int(usage.get("completion_tokens", 0))
                    raw_text = data["choices"][0]["message"]["content"]
                    parsed = json.loads(raw_text)
                    self._cache[cache_key] = parsed
                    self._save_cache()
                    self.last_error = None
                    return parsed

        raise RuntimeError("Groq request failed after retries.")


groq_service = GroqService()
