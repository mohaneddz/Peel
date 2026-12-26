"""Per-user isolation for hosted Peel: each Telegram account gets its own files and service instances."""

from __future__ import annotations

from collections.abc import Callable
from contextvars import ContextVar
from pathlib import Path
from typing import Any

current_user: ContextVar[str] = ContextVar("peel_current_user", default="")


def user_path(data_root: Path, shared_dir: Path, kind: str) -> Path:
    """Local single-user runs keep the shared folders; hosted users get a private one."""
    uid = current_user.get()
    if not uid:
        return shared_dir
    path = data_root / "users" / uid / kind
    path.mkdir(parents=True, exist_ok=True)
    return path


class PerUser:
    """Stands in for a module-level service and forwards to the current user's own instance."""

    def __init__(self, factory: Callable[[], Any]) -> None:
        self._factory = factory
        self._instances: dict[str, Any] = {}

    def __getattr__(self, name: str) -> Any:
        uid = current_user.get()
        instance = self._instances.get(uid)
        if instance is None:
            instance = self._instances[uid] = self._factory()
        return getattr(instance, name)
