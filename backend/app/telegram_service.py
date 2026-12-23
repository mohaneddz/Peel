from __future__ import annotations

import asyncio
import io
import json
from pathlib import Path
from typing import Literal

from PIL import Image
from telethon import TelegramClient, errors, functions, types
from telethon.sessions import StringSession

from .models import (
    AuthStatusResponse,
    AuthUserInfo,
    LoadedPack,
    PackSummary,
    StickerItem,
)

BACKEND_DIR = Path(__file__).resolve().parent.parent
CACHE_DIR = BACKEND_DIR / ".cache"
MEDIA_CACHE_DIR = CACHE_DIR / "media"
THUMB_CACHE_DIR = CACHE_DIR / "thumbs"
PACK_ICON_CACHE_DIR = CACHE_DIR / "pack_icons"
RUNTIME_SESSIONS_DIR = BACKEND_DIR / ".runtime_sessions"
BACKUPS_DIR = BACKEND_DIR / ".backups"

for _d in (CACHE_DIR, MEDIA_CACHE_DIR, THUMB_CACHE_DIR, PACK_ICON_CACHE_DIR, RUNTIME_SESSIONS_DIR, BACKUPS_DIR):
    _d.mkdir(parents=True, exist_ok=True)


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


class TelegramManager:
    """Manages a single serialized Telethon client to avoid SQLite session locking."""

    def __init__(self) -> None:
        self.lock = asyncio.Lock()
        self.client: TelegramClient | None = None
        self.mode: Literal["none", "local", "browser", "session_string"] = "none"
        self.pending_phone: str | None = None
        self.pending_phone_code_hash: str | None = None
        self.needs_password: bool = False
        self._live_sets_cache: dict[str, types.messages.StickerSet] = {}
        self._pack_cover_docs: dict[str, types.Document] = {}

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
        self.pending_phone = None
        self.pending_phone_code_hash = None
        self.needs_password = False
        self._live_sets_cache.clear()
        self._pack_cover_docs.clear()

    async def _get_user_info_unlocked(self) -> AuthUserInfo | None:
        if self.client is None:
            return None
        if not await self.client.is_user_authorized():
            return None
        me = await self.client.get_me()
        if me is None:
            return None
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
                    return AuthStatusResponse(
                        connected=True,
                        mode=self.mode,
                        user=user,
                    )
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
        # Telethon accepts either basename (without .session) or full .session path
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
            client = TelegramClient(
                session_base,
                api_id,
                api_hash,
                flood_sleep_threshold=60,
            )
            await client.connect()
            if not await client.is_user_authorized():
                await client.disconnect()
                raise ValueError("This local session is not signed in. Use Browser Login instead.")
            self.client = client
            self.mode = "local"
            user = await self._get_user_info_unlocked()
            return AuthStatusResponse(connected=True, mode="local", user=user)

    async def start_browser_login(self, api_id: int, api_hash: str, phone: str) -> AuthStatusResponse:
        async with self.lock:
            await self._disconnect_unlocked()
            client = TelegramClient(
                StringSession(),
                int(api_id),
                api_hash.strip(),
                flood_sleep_threshold=60,
            )
            await client.connect()
            sent = await client.send_code_request(phone.strip())
            self.client = client
            self.mode = "browser"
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
            return AuthStatusResponse(
                connected=True,
                mode="browser",
                user=user,
                session_string=session_str,
            )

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
            user = await self._get_user_info_unlocked()
            return AuthStatusResponse(connected=True, mode="session_string", user=user)

    async def _require_client_unlocked(self) -> TelegramClient:
        if self.client is None:
            raise RuntimeError("Not connected to Telegram. Please sign in first.")
        if not self.client.is_connected():
            await self.client.connect()
        if not await self.client.is_user_authorized():
            raise RuntimeError("Telegram session is not authorized.")
        return self.client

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
                    cover_doc: types.Document | None = None
                    if hasattr(covered, "cover") and covered.cover is not None:
                        cover_doc = covered.cover
                    elif hasattr(covered, "covers") and covered.covers:
                        cover_doc = covered.covers[0]
                    thumb_id = str(cover_doc.id) if cover_doc is not None else None
                    if cover_doc is not None:
                        self._pack_cover_docs[s.short_name] = cover_doc
                    packs.append(
                        PackSummary(
                            short_name=s.short_name,
                            title=s.title,
                            count=s.count,
                            capacity=120,
                            archived=bool(getattr(s, "archived", False)),
                            official=bool(getattr(s, "official", False)),
                            is_emojis=bool(getattr(s, "emojis", False)),
                            thumb_doc_id=thumb_id,
                            icon_url=f"/api/packs/{s.short_name}/icon",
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
                    functions.messages.GetStickerSetRequest(
                        types.InputStickerSetShortName(slug),
                        0,
                    )
                )
                result[slug] = ss
                self._live_sets_cache[slug] = ss
            return result

    async def load_packs(self, short_names: list[str], force_refresh: bool = False) -> list[LoadedPack]:
        async with self.lock:
            client = await self._require_client_unlocked()
            loaded: list[LoadedPack] = []
            semaphore = asyncio.Semaphore(10)

            async def ensure_cached(doc: types.Document) -> tuple[bool, bool, bool]:
                doc_id = str(doc.id)
                mime = doc.mime_type or "image/webp"
                ext = _doc_ext(mime)
                is_animated = ext == "tgs"
                is_video = ext == "webm"
                raw_path = MEDIA_CACHE_DIR / f"{doc_id}.{ext}"
                thumb_path = THUMB_CACHE_DIR / f"{doc_id}.png"

                if not force_refresh and thumb_path.is_file():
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

                        # For animated (.tgs) or video (.webm) stickers, fetch Telegram's static thumbnail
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

            for slug in short_names:
                ss = await client(
                    functions.messages.GetStickerSetRequest(
                        types.InputStickerSetShortName(slug),
                        0,
                    )
                )
                self._live_sets_cache[slug] = ss
                docs = ss.documents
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
                            pack_short_name=slug,
                            position=idx,
                            mime_type=doc.mime_type or "image/webp",
                            emojis=emoji_map.get(doc.id, []),
                            keywords=keyword_map.get(doc.id, []),
                            is_animated=is_anim,
                            is_video=is_vid,
                            has_preview=has_prev,
                            preview_url=f"/api/media/{doc_id}",
                            file_size=int(getattr(doc, "size", 0) or 0),
                        )
                    )

                loaded.append(
                    LoadedPack(
                        short_name=slug,
                        title=ss.set.title,
                        capacity=120,
                        stickers=items,
                    )
                )

            return loaded

    def get_cached_thumb_path(self, doc_id: str) -> Path | None:
        p = THUMB_CACHE_DIR / f"{doc_id}.png"
        if p.is_file():
            return p
        for ext in ("webp", "png", "webm"):
            raw = MEDIA_CACHE_DIR / f"{doc_id}.{ext}"
            if raw.is_file():
                return raw
        return None

    async def get_pack_icon_path(self, short_name: str) -> Path | None:
        icon_path = PACK_ICON_CACHE_DIR / f"{short_name}.png"
        if icon_path.is_file():
            return icon_path

        async with self.lock:
            if icon_path.is_file():
                return icon_path
            client = await self._require_client_unlocked()
            cover_doc = self._pack_cover_docs.get(short_name)
            if cover_doc is None:
                # Fallback: fetch the first document from the sticker set
                try:
                    ss = await client(
                        functions.messages.GetStickerSetRequest(
                            types.InputStickerSetShortName(short_name),
                            0,
                        )
                    )
                    if ss.documents:
                        cover_doc = ss.documents[0]
                        self._pack_cover_docs[short_name] = cover_doc
                except Exception:
                    return None
            if cover_doc is None:
                return None

            # Reuse already-cached sticker thumbnail if available
            existing_thumb = THUMB_CACHE_DIR / f"{cover_doc.id}.png"
            if existing_thumb.is_file():
                icon_path.write_bytes(existing_thumb.read_bytes())
                return icon_path

            try:
                ext = _doc_ext(cover_doc.mime_type)
                data: bytes | None = None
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


telegram_manager = TelegramManager()
