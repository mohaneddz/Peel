"""Hosted mode: every user gets a private, persistent Telegram connection and private files."""

import asyncio
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

DATA_DIR = tempfile.mkdtemp(prefix="peel_test_")
os.environ.update(PEEL_HOSTED="1", PEEL_DATA_DIR=DATA_DIR, PEEL_SESSION_SECRET="t" * 40)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient  # noqa: E402
from telethon.sessions import StringSession  # noqa: E402

from app import telegram_service  # noqa: E402
from app.analysis_service import AnalysisService  # noqa: E402
from app.main import app  # noqa: E402

USERS = {"alice": 111, "bob": 222}
connects: list[str] = []


class FakeSession(StringSession):
    def __init__(self, value: str = "") -> None:
        super().__init__()
        self.value = value

    def save(self) -> str:
        return self.value


class FakeClient:
    def __init__(self, session, *_args, **_kwargs) -> None:
        self.session = session
        self.connected = False

    async def connect(self) -> None:
        connects.append(self.session.value)
        self.connected = True

    async def disconnect(self) -> None:
        self.connected = False

    def is_connected(self) -> bool:
        return self.connected

    async def is_user_authorized(self) -> bool:
        return self.session.value in USERS

    async def get_me(self):
        name = self.session.value
        return SimpleNamespace(id=USERS[name], first_name=name, last_name=None, username=name, phone=None)


telegram_service.TelegramClient = FakeClient
telegram_service.StringSession = FakeSession


def tearDownModule() -> None:
    shutil.rmtree(DATA_DIR, ignore_errors=True)


class HostedIsolationTest(unittest.TestCase):
    def setUp(self) -> None:
        connects.clear()
        telegram_service._session_pool.clear()

    def browser(self) -> TestClient:
        return TestClient(app, base_url="https://testserver")

    def sign_in(self, name: str) -> TestClient:
        client = self.browser()
        res = client.post("/api/auth/session-string", json={"api_id": 1, "api_hash": "h", "session_string": name})
        self.assertEqual(res.status_code, 200, res.text)
        return client

    def test_strangers_are_rejected(self) -> None:
        anonymous = self.browser()
        for path in ("/api/packs", "/api/studio/state", "/api/backups", "/api/media/1"):
            self.assertEqual(anonymous.get(path).status_code, 401, path)
        self.assertFalse(anonymous.get("/api/auth/status").json()["connected"])

    def test_forged_cookie_is_rejected(self) -> None:
        anonymous = self.browser()
        anonymous.cookies.set("peel_session", "not-a-real-token")
        self.assertEqual(anonymous.get("/api/backups").status_code, 401)

    def test_users_do_not_share_accounts_or_files(self) -> None:
        alice, bob = self.sign_in("alice"), self.sign_in("bob")
        self.assertEqual(alice.get("/api/auth/status").json()["user"]["username"], "alice")
        self.assertEqual(bob.get("/api/auth/status").json()["user"]["username"], "bob")
        alice.post("/api/studio/favourites/toggle", json={"doc_id": "42"})
        self.assertEqual(alice.get("/api/studio/state").json()["favourites"], ["42"])
        self.assertEqual(bob.get("/api/studio/state").json()["favourites"], [])

    def test_connection_is_reused_across_requests(self) -> None:
        alice = self.sign_in("alice")
        for _ in range(5):
            alice.get("/api/auth/status")
        self.assertEqual(connects, ["alice"])

    def test_covers_and_reconnects_do_not_wait_for_a_long_load(self) -> None:
        alice = self.sign_in("alice")
        manager = next(iter(telegram_service._session_pool.values()))
        asyncio.run(manager.lock.acquire())
        try:
            payload = telegram_service.decode_session_cookie(alice.cookies["peel_session"])
            asyncio.run(asyncio.wait_for(manager.restore_from_cookie(payload), 1))
            (telegram_service.PACK_ICON_CACHE_DIR / "cats.png").unlink(missing_ok=True)
            found = asyncio.run(asyncio.wait_for(manager.get_pack_icon_path("cats"), 1))
            self.assertIsNone(found)
        finally:
            manager.lock.release()

    def test_packs_open_without_downloading_and_fetch_originals_on_demand(self) -> None:
        self.sign_in("alice")
        manager = next(iter(telegram_service._session_pool.values()))
        downloads: list[str] = []

        async def download_media(doc, **_kwargs) -> bytes:
            downloads.append(str(doc.id))
            return b"sticker"

        doc = SimpleNamespace(id=900001, mime_type="image/webp", size=7)
        live = SimpleNamespace(
            set=SimpleNamespace(short_name="cats", title="Cats", hash=1, thumbs=None, thumb_version=None, creator=True),
            documents=[doc],
            packs=[],
            keywords=[],
        )

        class PackClient:
            download = staticmethod(download_media)

            async def __call__(self, _request):
                return live

        loaded = asyncio.run(manager._load_single_pack_unlocked(PackClient(), "cats"))
        self.assertEqual(loaded.stickers[0].preview_url, "")
        self.assertEqual(downloads, [])

        manager.client.download_media = download_media
        manager.client.is_connected = lambda: True
        cached = telegram_service.MEDIA_CACHE_DIR / "900001.webp"
        cached.unlink(missing_ok=True)
        asyncio.run(manager.ensure_originals(["900001", "../escape"]))
        self.assertEqual(downloads, ["900001"])
        self.assertEqual(cached.read_bytes(), b"sticker")

    def test_opening_a_sticker_does_not_analyse_the_library(self) -> None:
        service = AnalysisService()
        analysed: list[str] = []
        service.analyze_batch = lambda ids, run_ocr=True: analysed.extend(ids) or {}
        self.assertEqual(service.find_similar("1", ["2", "3", "4"]), [])
        service.suggest_replacements("1", "2", ["3", "4"], ["5", "6"])
        self.assertEqual(analysed, ["1", "1", "2"])

    def test_cookie_restores_the_session_after_a_restart(self) -> None:
        alice = self.sign_in("alice")
        telegram_service._session_pool.clear()
        self.assertTrue(alice.get("/api/auth/status").json()["connected"])

    def test_cookie_does_not_expose_the_session(self) -> None:
        alice = self.sign_in("alice")
        self.assertNotIn("alice", alice.cookies["peel_session"])

    def test_logout_ends_the_session(self) -> None:
        alice = self.sign_in("alice")
        alice.post("/api/auth/logout")
        self.assertEqual(alice.get("/api/backups").status_code, 401)

    def test_local_session_files_are_off_limits(self) -> None:
        res = self.browser().post("/api/auth/local", json={"api_json_path": "/etc/passwd", "session_path": "x"})
        self.assertEqual(res.status_code, 400)


if __name__ == "__main__":
    unittest.main()
