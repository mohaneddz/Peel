"""Housekeeping for a long-running hosted server: idle connections and the shared media cache."""

from __future__ import annotations

import asyncio
import logging
import shutil
import time
from pathlib import Path

from .telegram_service import (
    DATA_ROOT,
    MEDIA_CACHE_DIR,
    PACK_ICON_CACHE_DIR,
    THUMB_CACHE_DIR,
    disconnect_idle_managers,
)

logger = logging.getLogger("peel")

SWEEP_SECONDS = 15 * 60
MEDIA_MAX_AGE = 3 * 24 * 60 * 60
MIN_FREE_BYTES = 1_500_000_000


def prune_media_cache(max_age: float, folders: tuple[Path, ...]) -> None:
    cutoff = time.time() - max_age
    for folder in folders:
        for item in folder.iterdir():
            if item.is_file() and item.stat().st_mtime <= cutoff:
                item.unlink(missing_ok=True)


async def run_maintenance() -> None:
    folders = (MEDIA_CACHE_DIR, THUMB_CACHE_DIR, PACK_ICON_CACHE_DIR)
    while True:
        try:
            await disconnect_idle_managers()
            low_disk = shutil.disk_usage(DATA_ROOT).free < MIN_FREE_BYTES
            await asyncio.to_thread(prune_media_cache, 0 if low_disk else MEDIA_MAX_AGE, folders)
        except Exception:
            logger.exception("Maintenance sweep failed")
        await asyncio.sleep(SWEEP_SECONDS)
