"""Batch-apply all 10 custom Sticker-Buddy pack cover icons to Telegram packs.

Supports two modes:
  1. Direct Telethon upload (creates/uses a fresh local session or StringSession):
       python scripts/apply_pack_icons.py --api-json <path/to/api.json>
       python scripts/apply_pack_icons.py --api-id <ID> --api-hash <HASH> --session-string <STR>
  2. Via a running local Peel backend (after signing in through the Peel UI):
       python scripts/apply_pack_icons.py --api-base http://127.0.0.1:8000
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_ICONS_DIR = ROOT / "pack_icons" / "telegram_100x100"
DEFAULT_LOCAL_SESSION = ROOT / "backend" / ".runtime_sessions" / "peel_local_apply"


def discover_icons(icons_dir: Path) -> list[Path]:
    if not icons_dir.is_dir():
        raise FileNotFoundError(f"Icons directory not found: {icons_dir}")
    files = sorted(icons_dir.glob("*.png"))
    if not files:
        raise FileNotFoundError(f"No .png icons found in: {icons_dir}")
    return files


def index_packs(packs: list[tuple[str, str]]) -> dict[str, str]:
    """Map lowercase titles and short names to short names. Short names win a clash."""
    by_title = {title.lower(): short_name for title, short_name in packs}
    return by_title | {short_name.lower(): short_name for _, short_name in packs}


def parse_aliases(pairs: list[str]) -> dict[str, str]:
    aliases = {}
    for pair in pairs:
        icon_name, separator, pack = pair.partition("=")
        if not separator or not pack:
            raise ValueError(f"--map expects ICON=PACK, got: {pair}")
        aliases[icon_name.lower()] = pack.lower()
    return aliases


def apply_via_http(api_base: str, icons: list[Path], aliases: dict[str, str], dry_run: bool) -> int:
    base = api_base.rstrip("/")
    status_req = urllib.request.Request(f"{base}/api/auth/status")
    with urllib.request.urlopen(status_req, timeout=15) as resp:
        status = json.loads(resp.read().decode("utf-8"))
    if not status.get("connected"):
        raise RuntimeError(
            f"Peel backend at {base} is not signed in. Sign in via Peel UI first, then re-run."
        )

    packs_req = urllib.request.Request(f"{base}/api/packs")
    with urllib.request.urlopen(packs_req, timeout=30) as resp:
        packs = json.loads(resp.read().decode("utf-8"))
    by_name = index_packs([(p["title"], p["short_name"]) for p in packs])

    applied = 0
    for icon in icons:
        target = by_name.get(aliases.get(icon.stem.lower(), icon.stem.lower()))
        if not target:
            print(f"[SKIP] {icon.stem}: pack not found on signed-in account")
            continue
        raw = icon.read_bytes()
        if dry_run:
            print(f"[DRY-RUN] Would upload {icon.name} ({len(raw)} bytes) -> {target}")
            applied += 1
            continue

        boundary = "----PeelPackIconBoundary7MA4YWxkTrZu0gW"
        body = (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="{icon.name}"\r\n'
            f"Content-Type: image/png\r\n\r\n"
        ).encode("utf-8") + raw + f"\r\n--{boundary}--\r\n".encode("utf-8")

        req = urllib.request.Request(
            f"{base}/api/packs/{target}/cover/upload",
            data=body,
            method="POST",
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            res = json.loads(resp.read().decode("utf-8"))
        print(f"[OK] {target} ({res.get('title', '')}) | {len(raw)} bytes")
        applied += 1
    return applied


async def apply_via_telethon(
    api_id: int,
    api_hash: str,
    icons: list[Path],
    session_path: Path,
    session_string: str | None,
    aliases: dict[str, str],
    dry_run: bool,
) -> int:
    sys.path.insert(0, str(ROOT / "backend"))
    from telethon import TelegramClient, functions, types, utils
    from telethon.sessions import StringSession

    session_obj = StringSession(session_string.strip()) if session_string else str(session_path)
    if not session_string:
        session_path.parent.mkdir(parents=True, exist_ok=True)

    client = TelegramClient(session_obj, api_id, api_hash, flood_sleep_threshold=60)
    await client.start()
    try:
        me = await client.get_me()
        print(f"Connected to Telegram as {me.first_name} (@{me.username})")
        all_sets = await client(functions.messages.GetAllStickersRequest(hash=0))
        by_name = index_packs([(s.title, s.short_name) for s in all_sets.sets if s.creator])
        by_short_name = {s.short_name: s for s in all_sets.sets}

        applied = 0
        for icon in icons:
            target = by_name.get(aliases.get(icon.stem.lower(), icon.stem.lower()))
            st = by_short_name.get(target)
            if st is None:
                print(f"[SKIP] {icon.stem}: pack not found on account")
                continue
            raw = icon.read_bytes()
            if dry_run:
                print(f"[DRY-RUN] Would apply {icon.name} ({len(raw)} bytes) -> {st.short_name}")
                applied += 1
                continue
            uploaded = await client.upload_file(raw, file_name="cover.png")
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
            await client(
                functions.stickers.SetStickerSetThumbRequest(
                    stickerset=types.InputStickerSetShortName(st.short_name),
                    thumb=utils.get_input_document(media_res.document),
                )
            )
            print(f"[OK] {st.short_name} ({st.title}) | {len(raw)} bytes")
            applied += 1
            await asyncio.sleep(0.6)
        return applied
    finally:
        await client.disconnect()


def main() -> int:
    parser = argparse.ArgumentParser(description="Apply Peel custom pack cover icons to Telegram.")
    parser.add_argument("--icons-dir", type=Path, default=DEFAULT_ICONS_DIR)
    parser.add_argument("--api-base", help="Upload through a signed-in Peel backend (e.g. http://127.0.0.1:8000)")
    parser.add_argument("--api-json", type=Path, help="Path to Telegram api.json with api_id & api_hash")
    parser.add_argument("--api-id", type=int, help="Telegram API ID")
    parser.add_argument("--api-hash", help="Telegram API hash")
    parser.add_argument("--session-string", help="Optional Telethon StringSession")
    parser.add_argument("--session-path", type=Path, default=DEFAULT_LOCAL_SESSION)
    parser.add_argument("--map", action="append", default=[], metavar="ICON=PACK",
                        help="Apply an icon to a pack whose title or short name differs from the file name")
    parser.add_argument("--dry-run", action="store_true", help="List planned uploads without calling Telegram")
    args = parser.parse_args()

    icons = discover_icons(args.icons_dir)
    aliases = parse_aliases(args.map)
    if args.dry_run and not args.api_base and not args.api_json and not args.api_id:
        for icon in icons:
            print(f"[DRY-RUN] Ready: {icon.stem} <- {icon.name} ({icon.stat().st_size} bytes)")
        print(f"Total icons staged: {len(icons)}")
        return 0

    if args.api_base:
        count = apply_via_http(args.api_base, icons, aliases, args.dry_run)
        print(f"Done ({count}/{len(icons)} packs processed via {args.api_base}).")
        return 0

    api_id = args.api_id
    api_hash = args.api_hash
    if args.api_json:
        cfg = json.loads(args.api_json.read_text(encoding="utf-8"))
        api_id = int(cfg["api_id"])
        api_hash = str(cfg["api_hash"])
    if not api_id or not api_hash:
        parser.error("Provide --api-base OR --api-json (or --api-id and --api-hash).")

    count = asyncio.run(
        apply_via_telethon(api_id, api_hash, icons, args.session_path, args.session_string, aliases, args.dry_run)
    )
    print(f"Done ({count}/{len(icons)} packs processed via Telethon).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
