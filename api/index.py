import sys
from pathlib import Path
from urllib.parse import parse_qsl, urlencode

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.main import app as _fastapi_app  # noqa: E402


async def app(scope, receive, send):
    if scope["type"] == "http" and scope.get("path") in ("/api/index.py", "/api/index"):
        qs = scope.get("query_string", b"").decode("latin-1")
        params = parse_qsl(qs, keep_blank_values=True)
        restored = None
        kept = []
        for k, v in params:
            if k == "__peel_path" and restored is None:
                restored = v
            else:
                kept.append((k, v))
        if restored is not None:
            new_path = "/api/" + restored.lstrip("/")
            scope = dict(scope)
            scope["path"] = new_path
            scope["raw_path"] = new_path.encode("latin-1")
            scope["query_string"] = urlencode(kept).encode("latin-1")
    await _fastapi_app(scope, receive, send)
