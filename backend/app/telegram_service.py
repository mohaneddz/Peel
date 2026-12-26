from __future__ import annotations

import asyncio
import base64
from collections import OrderedDict
from contextvars import ContextVar
import gzip
import hashlib
import io
import json
import os
import re
import secrets
import time
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Literal

from cryptography.fernet import Fernet, InvalidToken
from PIL import Image
from telethon import TelegramClient, errors, functions, types, utils
from telethon.sessions import StringSession

from .models import (
    AuthStatusResponse,
    AuthUserInfo,
    LoadedPack,
    PackSummary,
    StickerItem,
)
from .tenancy import user_path

IS_HOSTED = os.environ.get("PEEL_HOSTED") == "1"
BACKEND_DIR = Path(__file__).resolve().parent.parent
DATA_ROOT = Path(os.environ.get("PEEL_DATA_DIR") or BACKEND_DIR)
CACHE_DIR = DATA_ROOT / ".cache"
MEDIA_CACHE_DIR = CACHE_DIR / "media"
THUMB_CACHE_DIR = CACHE_DIR / "thumbs"
PACK_ICON_CACHE_DIR = CACHE_DIR / "pack_icons"
RUNTIME_SESSIONS_DIR = DATA_ROOT / ".runtime_sessions"
BACKUPS_DIR = DATA_ROOT / ".backups"

SESSION_COOKIE_NAME = "peel_session"
SESSION_MAX_AGE = 60 * 60 * 24 * 30
IDLE_DISCONNECT_SECONDS = 60 * 60
_MAX_POOLED_MANAGERS = 100


def _cookie_cipher() -> Fernet:
    """The cookie carries the user's Telegram session, so it is encrypted and needs a private key."""
    secret = os.environ.get("PEEL_SESSION_SECRET", "")
    if len(secret) < 32:
        raise RuntimeError("PEEL_SESSION_SECRET must be set to at least 32 characters when PEEL_HOSTED=1.")
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(secret.encode("utf-8")).digest()))


_COOKIE_CIPHER = _cookie_cipher() if IS_HOSTED else None


def encode_session_cookie(payload: dict) -> str:
    return _COOKIE_CIPHER.encrypt(json.dumps(payload, separators=(",", ":")).encode("utf-8")).decode("ascii")


def decode_session_cookie(token: str | None) -> dict | None:
    if not token or _COOKIE_CIPHER is None:
        return None
    try:
        data = json.loads(_COOKIE_CIPHER.decrypt(token.encode("ascii"), ttl=SESSION_MAX_AGE))
    except (InvalidToken, ValueError):
        return None
    return data if isinstance(data, dict) and data.get("sid") else None


for _d in (CACHE_DIR, MEDIA_CACHE_DIR, THUMB_CACHE_DIR, PACK_ICON_CACHE_DIR, RUNTIME_SESSIONS_DIR, BACKUPS_DIR):
    _d.mkdir(parents=True, exist_ok=True)


def cache_dir() -> Path:
    return user_path(DATA_ROOT, CACHE_DIR, "cache")


def runtime_dir() -> Path:
    return user_path(DATA_ROOT, RUNTIME_SESSIONS_DIR, "runtime")


def backups_dir() -> Path:
    return user_path(DATA_ROOT, BACKUPS_DIR, "backups")


def _is_doc_id(value: str) -> bool:
    """Sticker ids end up in cache file names, so anything but digits is rejected."""
    return value.isascii() and value.lstrip("-").isdigit()


def _mask_phone(phone: str | None) -> str | None:
    if not phone:
        return None
    digits = "".join(ch for ch in phone if ch.isdigit())
    if len(digits) <= 4:
        return "***"
    return f"+***{digits[-4:]}"


def _doc_ext(mime_type: str | None) -> str:
    if not mime_type:
        return "webp"
    if "webp" in mime_type:
        return "webp"
    if "png" in mime_type:
        return "png"
    if "webm" in mime_type:
        return "webm"
    if "tgsticker" in mime_type or "gzip" in mime_type:
        return "tgs"
    return "bin"


def parse_pack_slug(url_or_slug: str) -> str:
    raw = url_or_slug.strip()
    m = re.search(r"(?:t\.me|telegram\.me)/(?:addstickers|addemoji)/([A-Za-z0-9_]+)", raw)
    if m:
        return m.group(1)
    cleaned = raw.lstrip("@").split("?")[0].strip("/")
    if not re.fullmatch(r"[A-Za-z0-9_]{1,64}", cleaned):
        raise ValueError(f"Invalid Telegram sticker pack link or short name: '{url_or_slug}'")
    return cleaned


def convert_cover_to_telegram_png(image_bytes: bytes) -> bytes:
    """Convert any uploaded image into Telegram's 100x100 PNG (<=128 KB) pack cover format."""
    with Image.open(io.BytesIO(image_bytes)) as img:
        rgba = img.convert("RGBA")
        rgba.thumbnail((100, 100), Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", (100, 100), (0, 0, 0, 0))
        ox = (100 - rgba.width) // 2
        oy = (100 - rgba.height) // 2
        canvas.paste(rgba, (ox, oy), rgba)

        out = io.BytesIO()
        canvas.save(out, format="PNG", optimize=True)
        data = out.getvalue()
        if len(data) <= 128 * 1024:
            return data

        # Quantize smoothly if still above 128 KB
        quant = canvas.quantize(colors=256, method=Image.Quantize.FASTOCTREE)
        out2 = io.BytesIO()
        quant.save(out2, format="PNG", optimize=True)
        return out2.getvalue()


def compute_live_hash(ss: types.messages.StickerSet) -> str:
    """Deterministic SHA-256 of a live Telegram sticker set (title, cover version, order, emojis, keywords)."""
    emoji_map: dict[int, list[str]] = {d.id: [] for d in ss.documents}
    for pe in ss.packs:
        for did in pe.documents:
            if did in emoji_map and pe.emoticon not in emoji_map[did]:
                emoji_map[did].append(pe.emoticon)
    kw_map = {k.document_id: sorted(k.keyword) for k in ss.keywords}
    payload = {
        "title": ss.set.title,
        "thumb_version": getattr(ss.set, "thumb_version", None),
        "docs": [
            {
                "id": str(d.id),
                "e": sorted(emoji_map.get(d.id, [])),
                "k": kw_map.get(d.id, []),
            }
            for d in ss.documents
        ],
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:16]


class TelegramManager:
    """Manages a single serialized Telethon client to avoid SQLite session locking."""

    def __init__(self) -> None:
        self.lock = asyncio.Lock()
        self._icon_slots = asyncio.Semaphore(4)
        self._media_slots = asyncio.Semaphore(20)
        self.sid = ""
        self.user_id = ""
        self.last_used = time.monotonic()
        self.client: TelegramClient | None = None
        self.mode: Literal["none", "local", "browser", "session_string"] = "none"
        self._api_id: int | None = None
        self._api_hash: str | None = None
        self.pending_phone: str | None = None
        self.pending_phone_code_hash: str | None = None
        self.needs_password: bool = False
        self._live_sets_cache: dict[str, types.messages.StickerSet] = {}
        self._pack_cover_docs: dict[str, types.Document] = {}
        self._pack_set_meta: dict[str, types.StickerSet] = {}
        self._doc_cache: dict[str, tuple[types.Document, list[str], list[str]]] = {}

    async def disconnect(self) -> None:
        async with self.lock:
            await self._disconnect_unlocked()

    async def _disconnect_unlocked(self) -> None:
        if self.client is not None:
            try:
                await self.client.disconnect()
            except Exception:
                pass
        self.client = None
        self.mode = "none"
        self.user_id = ""
        self._api_id = None
        self._api_hash = None
        self.pending_phone = None
        self.pending_phone_code_hash = None
        self.needs_password = False
        self._live_sets_cache.clear()
        self._pack_cover_docs.clear()
        self._pack_set_meta.clear()
        self._doc_cache.clear()

    async def _get_user_info_unlocked(self) -> AuthUserInfo | None:
        if self.client is None:
            return None
        if not await self.client.is_user_authorized():
            return None
        me = await self.client.get_me()
        if me is None:
            return None
        self.user_id = str(me.id)
        return AuthUserInfo(
            id=me.id,
            first_name=me.first_name or "",
            last_name=me.last_name,
            username=me.username,
            phone_masked=_mask_phone(me.phone),
        )

    async def get_status(self) -> AuthStatusResponse:
        async with self.lock:
            if self.client is None:
                return AuthStatusResponse(connected=False)
            try:
                if not self.client.is_connected():
                    await self.client.connect()
                user = await self._get_user_info_unlocked()
                if user is not None:
                    return AuthStatusResponse(connected=True, mode=self.mode, user=user)
            except Exception:
                pass
            return AuthStatusResponse(
                connected=False,
                mode=self.mode,
                pending_phone=self.pending_phone,
                needs_password=self.needs_password,
            )

    async def connect_local(self, api_json_path: str, session_path: str) -> AuthStatusResponse:
        api_file = Path(api_json_path).expanduser()
        if not api_file.is_file():
            raise ValueError(f"api.json file not found at: {api_file}")

        raw_session = Path(session_path).expanduser()
        if raw_session.suffix == ".session":
            session_file = raw_session
            session_base = str(raw_session.with_suffix(""))
        else:
            session_file = raw_session.with_suffix(".session")
            session_base = str(raw_session)

        if not session_file.is_file():
            raise ValueError(f"Telethon session file not found at: {session_file}")

        config = json.loads(api_file.read_text(encoding="utf-8"))
        api_id = int(config["api_id"])
        api_hash = str(config["api_hash"])

        async with self.lock:
            await self._disconnect_unlocked()
            client = TelegramClient(session_base, api_id, api_hash, flood_sleep_threshold=60)
            await client.connect()
            if not await client.is_user_authorized():
                await client.disconnect()
                raise ValueError("This local session is not signed in. Use Telegram Login instead.")
            self.client = client
            self.mode = "local"
            user = await self._get_user_info_unlocked()
            return AuthStatusResponse(connected=True, mode="local", user=user)

    async def start_browser_login(self, api_id: int, api_hash: str, phone: str) -> AuthStatusResponse:
        async with self.lock:
            await self._disconnect_unlocked()
            client = TelegramClient(StringSession(), int(api_id), api_hash.strip(), flood_sleep_threshold=60)
            await client.connect()
            sent = await client.send_code_request(phone.strip())
            self.client = client
            self.mode = "browser"
            self._api_id = int(api_id)
            self._api_hash = api_hash.strip()
            self.pending_phone = phone.strip()
            self.pending_phone_code_hash = sent.phone_code_hash
            self.needs_password = False
            return AuthStatusResponse(
                connected=False,
                mode="browser",
                pending_phone=self.pending_phone,
                needs_password=False,
            )

    async def verify_browser_login(self, code: str, password: str | None = None) -> AuthStatusResponse:
        async with self.lock:
            if self.client is None or not self.pending_phone:
                raise ValueError("No pending login session. Start login with phone number first.")
            try:
                if self.needs_password:
                    if not password:
                        raise ValueError("Two-step verification password is required.")
                    await self.client.sign_in(password=password)
                else:
                    await self.client.sign_in(
                        phone=self.pending_phone,
                        code=code.strip(),
                        phone_code_hash=self.pending_phone_code_hash,
                    )
            except errors.SessionPasswordNeededError:
                self.needs_password = True
                return AuthStatusResponse(
                    connected=False,
                    mode="browser",
                    pending_phone=self.pending_phone,
                    needs_password=True,
                )

            self.needs_password = False
            self.pending_phone = None
            self.pending_phone_code_hash = None
            user = await self._get_user_info_unlocked()
            session_str = self.client.session.save() if isinstance(self.client.session, StringSession) else None
            return AuthStatusResponse(connected=True, mode="browser", user=user, session_string=session_str)

    async def connect_session_string(self, api_id: int, api_hash: str, session_string: str) -> AuthStatusResponse:
        async with self.lock:
            await self._disconnect_unlocked()
            client = TelegramClient(
                StringSession(session_string.strip()),
                int(api_id),
                api_hash.strip(),
                flood_sleep_threshold=60,
            )
            await client.connect()
            if not await client.is_user_authorized():
                await client.disconnect()
                raise ValueError("Provided session string is invalid or expired.")
            self.client = client
            self.mode = "session_string"
            self._api_id = int(api_id)
            self._api_hash = api_hash.strip()
            user = await self._get_user_info_unlocked()
            return AuthStatusResponse(connected=True, mode="session_string", user=user)

    def export_cookie_payload(self) -> dict | None:
        if self.client is None or not self._api_id or not self._api_hash:
            return None
        if not isinstance(self.client.session, StringSession):
            return None
        session_str = self.client.session.save()
        if not session_str:
            return None
        self.sid = self.sid or secrets.token_urlsafe(24)
        return {
            "sid": self.sid,
            "user_id": self.user_id,
            "api_id": self._api_id,
            "api_hash": self._api_hash,
            "session_string": session_str,
            "mode": self.mode,
            "pending_phone": self.pending_phone,
            "pending_phone_code_hash": self.pending_phone_code_hash,
            "needs_password": self.needs_password,
        }

    async def restore_from_cookie(self, payload: dict) -> None:
        if self.client is not None and self.client.is_connected():
            return
        async with self.lock:
            api_id = int(payload.get("api_id") or 0)
            api_hash = str(payload.get("api_hash") or "").strip()
            session_str = str(payload.get("session_string") or "").strip()
            if not api_id or not api_hash or not session_str:
                return
            if self.client is not None:
                # Already hydrated in this warm container
                if not self.client.is_connected():
                    try:
                        await self.client.connect()
                    except Exception:
                        pass
                return
            client = TelegramClient(
                StringSession(session_str),
                api_id,
                api_hash,
                flood_sleep_threshold=60,
            )
            await client.connect()
            self.client = client
            self.user_id = str(payload.get("user_id") or "")
            self._api_id = api_id
            self._api_hash = api_hash
            self.mode = payload.get("mode") or "browser"
            self.pending_phone = payload.get("pending_phone")
            self.pending_phone_code_hash = payload.get("pending_phone_code_hash")
            self.needs_password = bool(payload.get("needs_password"))

    async def _require_client_unlocked(self) -> TelegramClient:
        if self.client is None:
            raise RuntimeError("Not connected to Telegram. Please sign in first.")
        if not self.client.is_connected():
            await self.client.connect()
        if not await self.client.is_user_authorized():
            raise RuntimeError("Telegram session is not authorized.")
        return self.client

    def _index_live_set(self, ss: types.messages.StickerSet) -> None:
        slug = ss.set.short_name
        self._live_sets_cache[slug] = ss
        self._pack_set_meta[slug] = ss.set
        if ss.documents:
            self._pack_cover_docs[slug] = ss.documents[0]
        emoji_map: dict[int, list[str]] = {d.id: [] for d in ss.documents}
        for pe in ss.packs:
            for did in pe.documents:
                if did in emoji_map and pe.emoticon not in emoji_map[did]:
                    emoji_map[did].append(pe.emoticon)
        kw_map = {k.document_id: list(k.keyword) for k in ss.keywords}
        for d in ss.documents:
            self._doc_cache[str(d.id)] = (d, emoji_map.get(d.id, []), kw_map.get(d.id, []))

    async def list_owned_packs(self) -> list[PackSummary]:
        async with self.lock:
            client = await self._require_client_unlocked()
            packs: list[PackSummary] = []
            offset_id = 0
            for _ in range(10):
                res = await client(functions.messages.GetMyStickersRequest(offset_id=offset_id, limit=100))
                if not res.sets:
                    break
                for covered in res.sets:
                    s = covered.set
                    self._pack_set_meta[s.short_name] = s
                    cover_doc: types.Document | None = None
                    if hasattr(covered, "cover") and covered.cover is not None:
                        cover_doc = covered.cover
                    elif hasattr(covered, "covers") and covered.covers:
                        cover_doc = covered.covers[0]
                    thumb_id = str(cover_doc.id) if cover_doc is not None else None
                    if cover_doc is not None:
                        self._pack_cover_docs[s.short_name] = cover_doc
                    has_custom_cover = bool(getattr(s, "thumbs", None))
                    tv = getattr(s, "thumb_version", 0) or 0
                    packs.append(
                        PackSummary(
                            short_name=s.short_name,
                            title=s.title,
                            count=s.count,
                            capacity=120,
                            archived=bool(getattr(s, "archived", False)),
                            official=bool(getattr(s, "official", False)),
                            is_emojis=bool(getattr(s, "emojis", False)),
                            is_owned=bool(getattr(s, "creator", True)),
                            has_custom_cover=has_custom_cover,
                            thumb_doc_id=thumb_id,
                            icon_url=f"/api/packs/{s.short_name}/icon?v={tv}",
                        )
                    )
                if len(res.sets) < 100:
                    break
                offset_id = res.sets[-1].set.id
            return packs

    async def fetch_live_sets(self, short_names: list[str]) -> dict[str, types.messages.StickerSet]:
        async with self.lock:
            client = await self._require_client_unlocked()
            result: dict[str, types.messages.StickerSet] = {}
            for slug in short_names:
                ss = await client(
                    functions.messages.GetStickerSetRequest(types.InputStickerSetShortName(slug), 0)
                )
                self._index_live_set(ss)
                result[slug] = ss
            return result

    async def _load_single_pack_unlocked(
        self, client: TelegramClient, slug: str, force_refresh: bool = False
    ) -> LoadedPack:
        ss = await client(
            functions.messages.GetStickerSetRequest(types.InputStickerSetShortName(slug), 0)
        )
        self._index_live_set(ss)
        docs = ss.documents
        semaphore = asyncio.Semaphore(10)

        async def ensure_cached(doc: types.Document) -> tuple[bool, bool, bool]:
            doc_id = str(doc.id)
            mime = doc.mime_type or "image/webp"
            ext = _doc_ext(mime)
            is_animated = ext == "tgs"
            is_video = ext == "webm"
            raw_path = MEDIA_CACHE_DIR / f"{doc_id}.{ext}"
            thumb_path = THUMB_CACHE_DIR / f"{doc_id}.png"

            if not force_refresh and thumb_path.is_file() and raw_path.is_file():
                return True, is_animated, is_video

            async with semaphore:
                try:
                    if not raw_path.is_file() or force_refresh:
                        data = await client.download_media(doc, file=bytes)
                        if data:
                            raw_path.write_bytes(data)

                    if ext in ("webp", "png") and raw_path.is_file():
                        with Image.open(raw_path) as img:
                            rgba = img.convert("RGBA")
                            rgba.thumbnail((256, 256), Image.Resampling.LANCZOS)
                            rgba.save(thumb_path, format="PNG")
                        return True, is_animated, is_video

                    thumbs = getattr(doc, "thumbs", None) or []
                    if thumbs:
                        thumb_bytes = await client.download_media(doc, thumb=-1, file=bytes)
                        if thumb_bytes:
                            try:
                                with Image.open(io.BytesIO(thumb_bytes)) as img:
                                    rgba = img.convert("RGBA")
                                    rgba.thumbnail((256, 256), Image.Resampling.LANCZOS)
                                    rgba.save(thumb_path, format="PNG")
                                return True, is_animated, is_video
                            except Exception:
                                pass
                    return raw_path.is_file(), is_animated, is_video
                except Exception:
                    return False, is_animated, is_video

        if IS_HOSTED:
            cache_results = [
                (True, _doc_ext(d.mime_type) == "tgs", _doc_ext(d.mime_type) == "webm") for d in docs
            ]
        else:
            cache_results = await asyncio.gather(*(ensure_cached(d) for d in docs))

        emoji_map: dict[int, list[str]] = {d.id: [] for d in docs}
        for pack_entry in ss.packs:
            for did in pack_entry.documents:
                if did in emoji_map and pack_entry.emoticon not in emoji_map[did]:
                    emoji_map[did].append(pack_entry.emoticon)

        keyword_map: dict[int, list[str]] = {}
        for kw in ss.keywords:
            keyword_map[kw.document_id] = list(kw.keyword)

        items: list[StickerItem] = []
        for idx, (doc, (has_prev, is_anim, is_vid)) in enumerate(zip(docs, cache_results), start=1):
            doc_id = str(doc.id)
            items.append(
                StickerItem(
                    doc_id=doc_id,
                    instance_id=doc_id,
                    pack_short_name=slug,
                    position=idx,
                    mime_type=doc.mime_type or "image/webp",
                    emojis=emoji_map.get(doc.id, []),
                    keywords=keyword_map.get(doc.id, []),
                    is_animated=is_anim,
                    is_video=is_vid,
                    has_preview=has_prev,
                    preview_url="" if IS_HOSTED else f"/api/media/{doc_id}?pack={slug}",
                    original_url=f"/api/media/{doc_id}/original?pack={slug}",
                    file_size=int(getattr(doc, "size", 0) or 0),
                )
            )

        tv = getattr(ss.set, "thumb_version", 0) or 0
        return LoadedPack(
            short_name=slug,
            title=ss.set.title,
            capacity=120,
            is_owned=bool(getattr(ss.set, "creator", False)),
            has_custom_cover=bool(getattr(ss.set, "thumbs", None)),
            live_hash=compute_live_hash(ss),
            icon_url=f"/api/packs/{slug}/icon?v={tv}",
            stickers=items,
        )

    async def load_packs(self, short_names: list[str], force_refresh: bool = False) -> list[LoadedPack]:
        async with self.lock:
            client = await self._require_client_unlocked()
            slots = asyncio.Semaphore(5)

            async def load(slug: str) -> LoadedPack:
                async with slots:
                    return await self._load_single_pack_unlocked(client, slug, force_refresh=force_refresh)

            return list(await asyncio.gather(*(load(slug) for slug in short_names)))

    async def import_pack_from_url(self, url_or_slug: str) -> LoadedPack:
        slug = parse_pack_slug(url_or_slug)
        async with self.lock:
            client = await self._require_client_unlocked()
            return await self._load_single_pack_unlocked(client, slug, force_refresh=False)

    # --- Pack Management CRUD ---

    async def check_short_name(self, short_name: str) -> bool:
        slug = parse_pack_slug(short_name)
        async with self.lock:
            client = await self._require_client_unlocked()
            try:
                return bool(await client(functions.stickers.CheckShortNameRequest(short_name=slug)))
            except (errors.ShortNameOccupiedError, errors.ShortNameInvalidError):
                return False

    async def suggest_short_name(self, title: str) -> str:
        async with self.lock:
            client = await self._require_client_unlocked()
            res = await client(functions.stickers.SuggestShortNameRequest(title=title.strip() or "peel_pack"))
            return res.short_name

    def _build_item_from_doc_id(self, doc_id: str) -> types.InputStickerSetItem:
        cached = self._doc_cache.get(doc_id)
        if cached is None:
            raise ValueError(f"Sticker {doc_id} is not loaded in memory. Load its source pack first.")
        doc, emojis, kws = cached
        emoji_str = "".join(emojis) or "😀"
        kw_str = ",".join(kws)
        return types.InputStickerSetItem(
            document=utils.get_input_document(doc),
            emoji=emoji_str,
            keywords=kw_str,
        )

    async def create_pack(self, title: str, short_name: str, seed_doc_ids: list[str]) -> LoadedPack:
        slug = parse_pack_slug(short_name)
        if not seed_doc_ids:
            raise ValueError("Telegram requires at least 1 initial sticker when creating a pack.")
        if len(seed_doc_ids) > 120:
            raise ValueError("A Telegram sticker pack cannot exceed 120 stickers.")
        async with self.lock:
            client = await self._require_client_unlocked()
            items = [self._build_item_from_doc_id(did) for did in seed_doc_ids]
            await client(
                functions.stickers.CreateStickerSetRequest(
                    user_id=types.InputUserSelf(),
                    title=title.strip(),
                    short_name=slug,
                    stickers=items,
                )
            )
            return await self._load_single_pack_unlocked(client, slug, force_refresh=True)

    async def rename_pack(self, short_name: str, new_title: str) -> LoadedPack:
        async with self.lock:
            client = await self._require_client_unlocked()
            await client(
                functions.stickers.RenameStickerSetRequest(
                    stickerset=types.InputStickerSetShortName(short_name),
                    title=new_title.strip(),
                )
            )
            return await self._load_single_pack_unlocked(client, short_name, force_refresh=False)

    async def delete_pack(self, short_name: str) -> dict[str, str]:
        async with self.lock:
            client = await self._require_client_unlocked()
            ss = await client(
                functions.messages.GetStickerSetRequest(types.InputStickerSetShortName(short_name), 0)
            )
            if not getattr(ss.set, "creator", False):
                raise ValueError(f"You do not own pack '{short_name}' and cannot delete it.")

            # Auto-backup before irreversible deletion
            ts = datetime.now().strftime("%Y%m%d_%H%M%S")
            backup_id = f"delete_{short_name}_{ts}"
            backup_file = backups_dir() / f"backup_{backup_id}.json"
            payload = {
                "backup_id": backup_id,
                "timestamp": ts,
                "reason": f"pre-delete:{short_name}",
                "packs": {
                    short_name: {
                        "title": ss.set.title,
                        "stickers": [
                            {
                                "doc_id": str(d.id),
                                "emojis": [pe.emoticon for pe in ss.packs if d.id in pe.documents],
                                "keywords": next((list(k.keyword) for k in ss.keywords if k.document_id == d.id), []),
                            }
                            for d in ss.documents
                        ],
                    }
                },
            }
            backup_file.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

            await client(
                functions.stickers.DeleteStickerSetRequest(
                    stickerset=types.InputStickerSetShortName(short_name)
                )
            )
            self._live_sets_cache.pop(short_name, None)
            self._pack_cover_docs.pop(short_name, None)
            icon_p = PACK_ICON_CACHE_DIR / f"{short_name}.png"
            if icon_p.is_file():
                icon_p.unlink(missing_ok=True)
            return {"deleted": short_name, "backup_id": backup_id}

    async def duplicate_pack(self, source_short_name: str, new_title: str, new_short_name: str) -> LoadedPack:
        slug = parse_pack_slug(new_short_name)
        async with self.lock:
            client = await self._require_client_unlocked()
            src = await client(
                functions.messages.GetStickerSetRequest(types.InputStickerSetShortName(source_short_name), 0)
            )
            self._index_live_set(src)
            if not src.documents:
                raise ValueError("Source pack has no stickers to duplicate.")
            items = [self._build_item_from_doc_id(str(d.id)) for d in src.documents[:120]]
            await client(
                functions.stickers.CreateStickerSetRequest(
                    user_id=types.InputUserSelf(),
                    title=new_title.strip(),
                    short_name=slug,
                    stickers=items,
                )
            )
            return await self._load_single_pack_unlocked(client, slug, force_refresh=False)

    async def merge_packs(
        self,
        source_short_names: list[str],
        target_short_name: str,
        delete_sources: bool = False,
        overflow_new_title: str | None = None,
        overflow_new_short_name: str | None = None,
    ) -> dict[str, object]:
        async with self.lock:
            client = await self._require_client_unlocked()
            target_ss = await client(
                functions.messages.GetStickerSetRequest(types.InputStickerSetShortName(target_short_name), 0)
            )
            if not getattr(target_ss.set, "creator", False):
                raise ValueError(f"You do not own target pack '{target_short_name}'.")
            self._index_live_set(target_ss)

            incoming_ids: list[str] = []
            for src_slug in source_short_names:
                if src_slug == target_short_name:
                    continue
                ss = await client(
                    functions.messages.GetStickerSetRequest(types.InputStickerSetShortName(src_slug), 0)
                )
                self._index_live_set(ss)
                for d in ss.documents:
                    incoming_ids.append(str(d.id))

            free_slots = 120 - len(target_ss.documents)
            to_target = incoming_ids[: max(0, free_slots)]
            overflow = incoming_ids[max(0, free_slots) :]

            if overflow and not (overflow_new_title and overflow_new_short_name):
                raise ValueError(
                    f"Merge exceeds 120-sticker limit by {len(overflow)} sticker(s). "
                    "Provide an overflow pack title and short name to handle overflow."
                )

            for did in to_target:
                item = self._build_item_from_doc_id(did)
                await client(
                    functions.stickers.AddStickerToSetRequest(
                        types.InputStickerSetShortName(target_short_name),
                        item,
                    )
                )

            overflow_pack: LoadedPack | None = None
            if overflow and overflow_new_title and overflow_new_short_name:
                ov_slug = parse_pack_slug(overflow_new_short_name)
                ov_items = [self._build_item_from_doc_id(did) for did in overflow[:120]]
                await client(
                    functions.stickers.CreateStickerSetRequest(
                        user_id=types.InputUserSelf(),
                        title=overflow_new_title.strip(),
                        short_name=ov_slug,
                        stickers=ov_items,
                    )
                )
                overflow_pack = await self._load_single_pack_unlocked(client, ov_slug, force_refresh=False)

            deleted_sources: list[str] = []
            if delete_sources:
                for src_slug in source_short_names:
                    if src_slug == target_short_name:
                        continue
                    src_ss = self._live_sets_cache.get(src_slug)
                    if src_ss and getattr(src_ss.set, "creator", False):
                        await client(
                            functions.stickers.DeleteStickerSetRequest(
                                types.InputStickerSetShortName(src_slug)
                            )
                        )
                        deleted_sources.append(src_slug)

            updated_target = await self._load_single_pack_unlocked(client, target_short_name, force_refresh=False)
            return {
                "target": updated_target.model_dump(),
                "overflow_pack": overflow_pack.model_dump() if overflow_pack else None,
                "added_to_target": len(to_target),
                "overflow_count": len(overflow),
                "deleted_sources": deleted_sources,
            }

    async def split_pack(
        self,
        source_short_name: str,
        doc_ids: list[str],
        new_title: str,
        new_short_name: str,
        remove_from_source: bool = True,
    ) -> dict[str, object]:
        slug = parse_pack_slug(new_short_name)
        if not doc_ids:
            raise ValueError("Select at least 1 sticker to split into a new pack.")
        async with self.lock:
            client = await self._require_client_unlocked()
            src = await client(
                functions.messages.GetStickerSetRequest(types.InputStickerSetShortName(source_short_name), 0)
            )
            self._index_live_set(src)
            items = [self._build_item_from_doc_id(did) for did in doc_ids[:120]]
            await client(
                functions.stickers.CreateStickerSetRequest(
                    user_id=types.InputUserSelf(),
                    title=new_title.strip(),
                    short_name=slug,
                    stickers=items,
                )
            )
            if remove_from_source and getattr(src.set, "creator", False):
                live_by_id = {str(d.id): d for d in src.documents}
                for did in doc_ids[:120]:
                    doc = live_by_id.get(did)
                    if doc is not None:
                        await client(
                            functions.stickers.RemoveStickerFromSetRequest(utils.get_input_document(doc))
                        )
            new_pack = await self._load_single_pack_unlocked(client, slug, force_refresh=False)
            updated_src = await self._load_single_pack_unlocked(client, source_short_name, force_refresh=False)
            return {
                "source": updated_src.model_dump(),
                "new_pack": new_pack.model_dump(),
            }

    # --- Pack Cover Management ---

    def _invalidate_pack_icon(self, short_name: str) -> None:
        p = PACK_ICON_CACHE_DIR / f"{short_name}.png"
        if p.is_file():
            p.unlink(missing_ok=True)

    async def set_pack_cover_from_image(self, short_name: str, image_bytes: bytes) -> LoadedPack:
        png_bytes = convert_cover_to_telegram_png(image_bytes)
        async with self.lock:
            client = await self._require_client_unlocked()
            uploaded = await client.upload_file(png_bytes, file_name="cover.png")
            media_res = await client(
                functions.messages.UploadMediaRequest(
                    peer=types.InputPeerSelf(),
                    media=types.InputMediaUploadedDocument(
                        file=uploaded,
                        mime_type="image/png",
                        attributes=[types.DocumentAttributeFilename("cover.png")],
                    ),
                )
            )
            doc = media_res.document
            await client(
                functions.stickers.SetStickerSetThumbRequest(
                    stickerset=types.InputStickerSetShortName(short_name),
                    thumb=utils.get_input_document(doc),
                )
            )
            # Write converted cover directly into icon cache
            (PACK_ICON_CACHE_DIR / f"{short_name}.png").write_bytes(png_bytes)
            return await self._load_single_pack_unlocked(client, short_name, force_refresh=False)

    async def set_pack_cover_from_sticker(self, short_name: str, doc_id: str) -> LoadedPack:
        async with self.lock:
            client = await self._require_client_unlocked()
            cached = self._doc_cache.get(doc_id)
            if cached is None:
                raise ValueError("Sticker not loaded in memory. Load its pack first.")
            doc = cached[0]
            await client(
                functions.stickers.SetStickerSetThumbRequest(
                    stickerset=types.InputStickerSetShortName(short_name),
                    thumb=utils.get_input_document(doc),
                )
            )
            self._invalidate_pack_icon(short_name)
            thumb = THUMB_CACHE_DIR / f"{doc_id}.png"
            if thumb.is_file():
                (PACK_ICON_CACHE_DIR / f"{short_name}.png").write_bytes(thumb.read_bytes())
            return await self._load_single_pack_unlocked(client, short_name, force_refresh=False)

    async def reset_pack_cover(self, short_name: str) -> LoadedPack:
        async with self.lock:
            client = await self._require_client_unlocked()
            await client(
                functions.stickers.SetStickerSetThumbRequest(
                    stickerset=types.InputStickerSetShortName(short_name),
                    thumb=None,
                    thumb_document_id=None,
                )
            )
            self._invalidate_pack_icon(short_name)
            return await self._load_single_pack_unlocked(client, short_name, force_refresh=False)

    # --- Export & Media ---

    async def export_pack_zip(self, short_name: str) -> bytes:
        async with self.lock:
            client = await self._require_client_unlocked()
            loaded = await self._load_single_pack_unlocked(client, short_name, force_refresh=False)

        await self.ensure_originals([st.doc_id for st in loaded.stickers], short_name)
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            manifest = {
                "title": loaded.title,
                "short_name": loaded.short_name,
                "count": len(loaded.stickers),
                "exported_at": datetime.now().isoformat(),
                "stickers": [],
            }
            for idx, st in enumerate(loaded.stickers, start=1):
                ext = _doc_ext(st.mime_type)
                raw = MEDIA_CACHE_DIR / f"{st.doc_id}.{ext}"
                fname = f"{idx:03d}_{st.doc_id}.{ext}"
                if raw.is_file():
                    zf.write(raw, arcname=f"stickers/{fname}")
                manifest["stickers"].append(
                    {
                        "position": idx,
                        "doc_id": st.doc_id,
                        "file": f"stickers/{fname}",
                        "mime_type": st.mime_type,
                        "emojis": st.emojis,
                        "keywords": st.keywords,
                    }
                )
            icon_p = PACK_ICON_CACHE_DIR / f"{short_name}.png"
            if icon_p.is_file():
                zf.write(icon_p, arcname="cover.png")
            zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        return buf.getvalue()

    async def fetch_thumbs_batch(self, short_name: str, doc_ids: list[str]) -> dict[str, str]:
        """Download tiny Telegram thumbnails concurrently and return inline base64 data URLs."""
        doc_ids = [d for d in doc_ids if _is_doc_id(d)]
        if not doc_ids:
            return {}
        async with self.lock:
            client = await self._require_client_unlocked()
            # Ensure docs are indexed in this container (1 tiny MTProto call on cold start)
            missing_in_mem = [d for d in doc_ids if d not in self._doc_cache]
            if missing_in_mem:
                ss = self._live_sets_cache.get(short_name)
                if ss is None:
                    ss = await client(
                        functions.messages.GetStickerSetRequest(types.InputStickerSetShortName(short_name), 0)
                    )
                    self._index_live_set(ss)

        def _detect_mime_and_bytes(raw: bytes) -> tuple[str, bytes]:
            if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
                return "image/webp", raw
            if raw[:8] == b"\x89PNG\r\n\x1a\n":
                return "image/png", raw
            if raw[:2] == b"\xff\xd8":
                return "image/jpeg", raw
            try:
                with Image.open(io.BytesIO(raw)) as img:
                    rgba = img.convert("RGBA")
                    rgba.thumbnail((160, 160), Image.Resampling.LANCZOS)
                    out = io.BytesIO()
                    rgba.save(out, format="WEBP", quality=78)
                    return "image/webp", out.getvalue()
            except Exception:
                return "image/webp", raw

        async def _fetch_one(did: str) -> tuple[str, str | None]:
            # 1. Check /tmp cache first (instant!)
            for ext, mime in (("webp", "image/webp"), ("png", "image/png"), ("jpg", "image/jpeg")):
                p = THUMB_CACHE_DIR / f"{did}.{ext}"
                if p.is_file():
                    b = p.read_bytes()
                    if b:
                        return did, f"data:{mime};base64,{base64.b64encode(b).decode('ascii')}"

            cached = self._doc_cache.get(did)
            if cached is None:
                return did, None
            doc = cached[0]
            async with self._media_slots:
                try:
                    thumbs = getattr(doc, "thumbs", None) or []
                    raw: bytes | None = None
                    if thumbs:
                        raw = await client.download_media(doc, thumb=-1, file=bytes)
                    if not raw and _doc_ext(doc.mime_type) in ("webp", "png"):
                        raw = await client.download_media(doc, file=bytes)
                    if not raw:
                        return did, None
                    mime, data = _detect_mime_and_bytes(raw)
                    ext = "webp" if "webp" in mime else ("png" if "png" in mime else "jpg")
                    try:
                        (THUMB_CACHE_DIR / f"{did}.{ext}").write_bytes(data)
                    except Exception:
                        pass
                    return did, f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}"
                except Exception:
                    return did, None

        pairs = await asyncio.gather(*(_fetch_one(d) for d in doc_ids[:48]))
        return {did: url for did, url in pairs if url}

    async def ensure_originals(self, doc_ids: list[str], pack_short_name: str | None = None) -> None:
        """Download full sticker files that are not cached yet. Unknown ids are skipped."""
        wanted = [d for d in doc_ids if _is_doc_id(d) and self.get_original_media_path(d) is None]
        if not wanted or self.client is None:
            return
        async with self.lock:
            client = await self._require_client_unlocked()
            if pack_short_name and any(d not in self._doc_cache for d in wanted):
                self._index_live_set(
                    await client(
                        functions.messages.GetStickerSetRequest(
                            types.InputStickerSetShortName(pack_short_name), 0
                        )
                    )
                )

        async def fetch(doc_id: str) -> None:
            cached = self._doc_cache.get(doc_id)
            if cached is None:
                return
            doc = cached[0]
            async with self._media_slots:
                try:
                    data = await client.download_media(doc, file=bytes)
                except Exception:
                    return
            if data:
                (MEDIA_CACHE_DIR / f"{doc_id}.{_doc_ext(doc.mime_type)}").write_bytes(data)

        await asyncio.gather(*(fetch(d) for d in wanted))

    async def ensure_media_thumb(self, doc_id: str, pack_short_name: str | None = None) -> Path | None:
        existing = self.get_cached_thumb_path(doc_id)
        if existing is not None:
            return existing
        if not pack_short_name:
            return None
        await self.fetch_thumbs_batch(pack_short_name, [doc_id])
        return self.get_cached_thumb_path(doc_id)

    def get_cached_thumb_path(self, doc_id: str) -> Path | None:
        if not _is_doc_id(doc_id):
            return None
        for ext in ("webp", "png", "jpg"):
            p = THUMB_CACHE_DIR / f"{doc_id}.{ext}"
            if p.is_file():
                return p
        for ext in ("webp", "png", "webm"):
            raw = MEDIA_CACHE_DIR / f"{doc_id}.{ext}"
            if raw.is_file():
                return raw
        return None

    def get_original_media_path(self, doc_id: str) -> Path | None:
        if not _is_doc_id(doc_id):
            return None
        for ext in ("webp", "png", "webm", "tgs", "bin"):
            raw = MEDIA_CACHE_DIR / f"{doc_id}.{ext}"
            if raw.is_file():
                return raw
        return None

    def get_lottie_json(self, doc_id: str) -> dict | None:
        if not _is_doc_id(doc_id):
            return None
        tgs_path = MEDIA_CACHE_DIR / f"{doc_id}.tgs"
        if not tgs_path.is_file():
            return None
        with gzip.open(tgs_path, "rb") as gz:
            return json.loads(gz.read().decode("utf-8"))

    async def get_pack_icon_path(self, short_name: str) -> Path | None:
        icon_path = PACK_ICON_CACHE_DIR / f"{short_name}.png"
        if icon_path.is_file():
            return icon_path

        # Covers are read-only, so they must not queue behind a long pack load holding the lock.
        async with self._icon_slots:
            if icon_path.is_file():
                return icon_path
            client = await self._require_client_unlocked()

            # 1. Try custom pack thumbnail first if present
            s_meta = self._pack_set_meta.get(short_name)
            if s_meta is not None and getattr(s_meta, "thumbs", None) and getattr(s_meta, "thumb_version", None):
                try:
                    thumb_loc = types.InputStickerSetThumb(
                        stickerset=types.InputStickerSetShortName(short_name),
                        thumb_version=s_meta.thumb_version,
                    )
                    data = await client.download_file(thumb_loc, bytes)
                    if data:
                        with Image.open(io.BytesIO(data)) as img:
                            rgba = img.convert("RGBA")
                            rgba.thumbnail((160, 160), Image.Resampling.LANCZOS)
                            rgba.save(icon_path, format="PNG")
                        return icon_path
                except Exception:
                    pass

            # 2. Fallback to first sticker cover document
            cover_doc = self._pack_cover_docs.get(short_name)
            if cover_doc is None:
                try:
                    ss = await client(
                        functions.messages.GetStickerSetRequest(types.InputStickerSetShortName(short_name), 0)
                    )
                    self._index_live_set(ss)
                    if ss.documents:
                        cover_doc = ss.documents[0]
                except Exception:
                    return None
            if cover_doc is None:
                return None

            existing_thumb = THUMB_CACHE_DIR / f"{cover_doc.id}.png"
            if existing_thumb.is_file():
                icon_path.write_bytes(existing_thumb.read_bytes())
                return icon_path

            try:
                ext = _doc_ext(cover_doc.mime_type)
                data = None
                if ext in ("webp", "png"):
                    data = await client.download_media(cover_doc, file=bytes)
                else:
                    thumbs = getattr(cover_doc, "thumbs", None) or []
                    if thumbs:
                        data = await client.download_media(cover_doc, thumb=-1, file=bytes)
                if data:
                    with Image.open(io.BytesIO(data)) as img:
                        rgba = img.convert("RGBA")
                        rgba.thumbnail((160, 160), Image.Resampling.LANCZOS)
                        rgba.save(icon_path, format="PNG")
                    return icon_path
            except Exception:
                return None
            return None


_default_manager = TelegramManager()
_current_manager: ContextVar[TelegramManager] = ContextVar("peel_current_manager", default=_default_manager)
_session_pool: OrderedDict[str, TelegramManager] = OrderedDict()


def get_pooled_manager(cookie_token: str | None) -> tuple[TelegramManager, dict | None]:
    """One live Telethon connection per signed-in browser, reused across requests."""
    payload = decode_session_cookie(cookie_token)
    if not payload:
        return TelegramManager(), None
    mgr = _session_pool.get(payload["sid"])
    if mgr is None:
        mgr = TelegramManager()
        mgr.sid = payload["sid"]
        _session_pool[mgr.sid] = mgr
    _session_pool.move_to_end(mgr.sid)
    mgr.last_used = time.monotonic()
    return mgr, payload


async def register_manager(mgr: TelegramManager) -> None:
    _session_pool[mgr.sid] = mgr
    _session_pool.move_to_end(mgr.sid)
    mgr.last_used = time.monotonic()
    while len(_session_pool) > _MAX_POOLED_MANAGERS:
        _, oldest = _session_pool.popitem(last=False)
        await oldest.disconnect()


async def release_manager(mgr: TelegramManager) -> None:
    _session_pool.pop(mgr.sid, None)
    await mgr.disconnect()


async def disconnect_idle_managers(max_idle: float = IDLE_DISCONNECT_SECONDS) -> None:
    cutoff = time.monotonic() - max_idle
    for mgr in list(_session_pool.values()):
        if mgr.last_used < cutoff and not mgr.lock.locked():
            await release_manager(mgr)


async def disconnect_all_managers() -> None:
    for mgr in [*_session_pool.values(), _default_manager]:
        await mgr.disconnect()
    _session_pool.clear()


def set_current_manager(mgr: TelegramManager):
    return _current_manager.set(mgr)


def reset_current_manager(token) -> None:
    _current_manager.reset(token)


class _TelegramManagerProxy:
    def current(self) -> TelegramManager:
        return _current_manager.get()

    def __getattr__(self, name: str):
        return getattr(_current_manager.get(), name)


telegram_manager: TelegramManager = _TelegramManagerProxy()  # type: ignore[assignment]
