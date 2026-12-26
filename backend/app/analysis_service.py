from __future__ import annotations

import colorsys
import json
import math
import os
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image

try:
    from sklearn.cluster import AgglomerativeClustering
except ImportError:
    AgglomerativeClustering = None  # type: ignore[assignment]


def cosine_cluster(mat: np.ndarray, n_clusters: int) -> np.ndarray:
    """Cluster L2-normalized rows into n_clusters using sklearn if available, else pure NumPy."""
    n = mat.shape[0]
    if n <= 1 or n_clusters <= 1:
        return np.zeros(n, dtype=int)
    k = min(n, n_clusters)
    if AgglomerativeClustering is not None:
        return AgglomerativeClustering(n_clusters=k, metric="cosine", linkage="average").fit_predict(mat)
    # Pure-NumPy deterministic k-means++ on cosine similarity
    norms = np.linalg.norm(mat, axis=1, keepdims=True)
    norms[norms == 0] = 1.0
    X = mat / norms
    centroids = [X[0]]
    for _ in range(1, k):
        sims = X @ np.stack(centroids, axis=0).T
        min_dist = 1.0 - sims.max(axis=1)
        centroids.append(X[int(np.argmax(min_dist))])
    C = np.stack(centroids, axis=0)
    labels = np.zeros(n, dtype=int)
    for _ in range(12):
        labels = np.argmax(X @ C.T, axis=1)
        new_C = []
        for cid in range(k):
            members = X[labels == cid]
            if len(members) > 0:
                mean = members.mean(axis=0)
                norm = np.linalg.norm(mean)
                new_C.append(mean / norm if norm > 0 else C[cid])
            else:
                new_C.append(C[cid])
        C = np.stack(new_C, axis=0)
    return labels

from .models import (
    AutoSortPackInput,
    AutoSortRequest,
    AutoSortResponse,
    DuplicateGroup,
    DuplicateMatch,
    ReplacementSuggestion,
    StickerAnalysis,
)
from .studio_state_service import studio_state_service
from .tenancy import PerUser
from .telegram_service import cache_dir, telegram_manager


def _normalize_text_tokens(text: str) -> set[str]:
    cleaned = "".join(ch.lower() if ch.isalnum() or ch.isspace() else " " for ch in (text or ""))
    return {t for t in cleaned.split() if len(t) >= 2}


def _texts_meaningfully_differ(t1: str, t2: str) -> bool:
    tok1 = _normalize_text_tokens(t1)
    tok2 = _normalize_text_tokens(t2)
    if not tok1 and not tok2:
        return False
    if bool(tok1) != bool(tok2):
        # One has caption text and the other has none -> meme variation!
        return True
    inter = len(tok1 & tok2)
    union = len(tok1 | tok2)
    jaccard = inter / max(union, 1)
    return jaccard < 0.55


EMOTION_BUCKETS: list[tuple[str, set[str]]] = [
    ("laugh", {"😂", "🤣", "😆", "😹", "💀", "☠️", "😭", "😜", "🤪", "🤡"}),
    ("love", {"❤️", "😍", "🥰", "😘", "💖", "💕", "🥺", "🫶", "🤗", "😊", "☺️"}),
    ("shock", {"😱", "🤯", "😳", "😮", "😲", "😨", "🙀", "👀", "❗", "❓"}),
    ("cool", {"😎", "😏", "🔥", "💯", "👑", "✨", "💪", "👍", "🤝", "🫡", "🗿"}),
    ("angry", {"😡", "🤬", "😠", "😤", "💢", "👊", "🙄", "😒", "🤨"}),
    ("sad", {"😢", "😔", "😞", "💔", "😿", "😩", "😫", "🫠"}),
    ("think", {"🤔", "🧐", "😶", "😐", "😑", "😬", "🫤", "🤷"}),
]


def _emotion_rank(emojis: list[str]) -> int:
    norm = {e.replace("\ufe0f", "") for e in emojis}
    for idx, (_, bucket) in enumerate(EMOTION_BUCKETS):
        if any(e in bucket or (e + "\ufe0f") in bucket for e in norm):
            return idx
    return len(EMOTION_BUCKETS)

ANALYSIS_VERSION = "2.0.0"
EMBEDDING_VERSION = "vis-v2"

_ARABIC_RE = __import__("re").compile(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]")
_FRENCH_ACCENT_RE = __import__("re").compile(r"[àâäçéèêëîïôöùûüÿœæÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸŒÆ]")
_FRENCH_WORDS = {
    "les", "des", "une", "pas", "que", "qui", "pour", "avec", "dans", "mais",
    "moi", "toi", "lui", "nous", "vous", "mdr", "ptdr", "frere", "frère", "quand",
    "trop", "bien", "rien", "tout", "fait", "suis", "est", "sont", "cest", "mdrr",
}

SUBJECT_KEYWORDS: dict[str, set[str]] = {
    "cat": {"cat", "kitty", "kitten", "meow", "neko", "chat", "قط", "🐱", "😺", "😸", "😹", "😻", "😼", "😽", "🙀", "😿", "😾", "🐈"},
    "dog": {"dog", "doge", "puppy", "pup", "woof", "chien", "كلب", "🐶", "🐕", "🐩", "🐺"},
    "animal": {"frog", "pepe", "bird", "duck", "monkey", "ape", "bear", "rabbit", "bunny", "hamster", "cow", "capybara", "🐸", "🐵", "🐻", "🐰", "🦆", "🐔", "🐹", "🐼", "🦊"},
    "anime": {"anime", "manga", "gojo", "jjk", "naruto", "luffy", "goku", "miku", "waifu", "chibi", "senpai", "otaku", "kawaii"},
    "reaction": {"bruh", "bro", "wtf", "nah", "fr", "real", "mood", "literally", "pov", "when", "me", "my man", "hear me out"},
    "wholesome": {"love", "cute", "hug", "heart", "sweet", "aww", "goodnight", "gm", "❤️", "🥰", "🥺", "🫶", "🤗", "💖"},
    "cursed": {"cursed", "deepfried", "demon", "skull", "dead", "insane", "unhinged", "chaos", "💀", "☠️", "👹", "🤡"},
    "gaming": {"game", "gamer", "minecraft", "fortnite", "valorant", "league", "chess", "skill issue", "gg", "🎮", "🕹️"},
    "arabic_meme": {"يا", "والله", "ما", "لا", "في", "من", "على", "انا", "انت", "خلاص", "حبيبي", "وش", "عادي", "اصمت", "فقد"},
}


def _detect_languages(text: str) -> list[str]:
    langs: list[str] = []
    if _ARABIC_RE.search(text or ""):
        langs.append("ar")
    tokens = _normalize_text_tokens(text)
    if _FRENCH_ACCENT_RE.search(text or "") or len(tokens & _FRENCH_WORDS) >= 1:
        langs.append("fr")
    ascii_words = [t for t in tokens if t.isascii() and t.isalpha()]
    if ascii_words and ("fr" not in langs or len(ascii_words) >= 3):
        langs.append("en")
    return langs


def _classify_visual_style(
    rgb: np.ndarray,
    alpha: np.ndarray,
    bg_type: str,
    has_text: bool,
    text_len: int,
) -> tuple[str, float]:
    a_f = (alpha.astype(np.float32) / 255.0)[..., None]
    comp = (rgb.astype(np.float32) * a_f + 255.0 * (1.0 - a_f)).astype(np.uint8)
    gray = cv2.cvtColor(comp, cv2.COLOR_RGB2GRAY)
    hsv = cv2.cvtColor(comp, cv2.COLOR_RGB2HSV)

    edges = cv2.Canny(gray, 90, 200)
    edge_density = float(np.count_nonzero(edges)) / float(edges.size)
    blur = cv2.GaussianBlur(gray.astype(np.float32), (5, 5), 0)
    local_var = float(np.mean((gray.astype(np.float32) - blur) ** 2))

    q_rgb = (comp // 32).reshape(-1, 3)
    unique_bins = int(np.unique(q_rgb, axis=0).shape[0])
    high_sat_ratio = float(np.count_nonzero(hsv[:, :, 1] > 210)) / float(gray.size)
    extreme_contrast = float(np.std(gray))
    low_sat_ratio = float(np.count_nonzero(hsv[:, :, 1] < 28)) / float(gray.size)

    if has_text and bg_type in ("white", "dark") and unique_bins <= 26 and text_len >= 4:
        return "text_card", 0.86
    if low_sat_ratio >= 0.86 and edge_density >= 0.06:
        return "manga_bw", 0.85
    if (high_sat_ratio >= 0.28 and local_var >= 380) or (local_var >= 720 and extreme_contrast >= 72):
        return "cursed_absurd", 0.78
    if unique_bins <= 85 and edge_density >= 0.055 and local_var < 260:
        return "anime", 0.76
    if unique_bins <= 55 and local_var < 220:
        return "illustration", 0.74
    return "photo_meme", 0.80


def _infer_emotion(emojis: list[str], keywords: list[str], text: str) -> str:
    norm = {e.replace("\ufe0f", "") for e in emojis}
    for name, bucket in EMOTION_BUCKETS:
        if any(e in bucket or (e + "\ufe0f") in bucket for e in norm):
            return name
    low = f"{' '.join(keywords)} {text}".lower()
    if any(w in low for w in ("lol", "lmao", "haha", "mdr", "dead", "skull", "funny")):
        return "laugh"
    if any(w in low for w in ("love", "cute", "heart", "sweet", "hug", "aww")):
        return "love"
    if any(w in low for w in ("wtf", "what", "shock", "bro", "nah", "crazy")):
        return "shock"
    if any(w in low for w in ("angry", "mad", "hate", "shut up", "stfu")):
        return "angry"
    if any(w in low for w in ("sad", "cry", "pain", "depressed", "lonely")):
        return "sad"
    if any(w in low for w in ("cool", "sigma", "gigachad", "based", "my man", "him")):
        return "cool"
    return "neutral"


def _infer_subject_tags(
    visual_style: str,
    bg_type: str,
    has_text: bool,
    languages: list[str],
    emojis: list[str],
    keywords: list[str],
    text: str,
) -> list[str]:
    tags: list[str] = []
    haystack_tokens = _normalize_text_tokens(f"{' '.join(keywords)} {text}")
    raw_low = f"{' '.join(keywords)} {text}".lower()
    emoji_set = {e.replace("\ufe0f", "") for e in emojis}

    for tag, vocab in SUBJECT_KEYWORDS.items():
        if (haystack_tokens & vocab) or (emoji_set & vocab) or any(v in raw_low for v in vocab if len(v) >= 3 and " " in v):
            tags.append(tag)

    if visual_style in ("anime", "manga_bw") and "anime" not in tags:
        tags.append("anime")
    if visual_style == "cursed_absurd" and "cursed" not in tags:
        tags.append("cursed")
    if has_text and "meme_text" not in tags:
        tags.append("meme_text")
    if "ar" in languages and "arabic_meme" not in tags:
        tags.append("arabic_meme")
    if bg_type == "transparent":
        tags.append("transparent_cutout")
    elif bg_type == "white":
        tags.append("white_bg")
    return list(dict.fromkeys(tags))[:8]


def _extract_video_frames(video_path: Path, max_frames: int = 3) -> list[np.ndarray]:
    frames: list[np.ndarray] = []
    cap = cv2.VideoCapture(str(video_path))
    try:
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        if total <= 0:
            ok, bgr = cap.read()
            if ok and bgr is not None:
                frames.append(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
            return frames
        for pos in [int(total * f) for f in (0.2, 0.5, 0.8)][:max_frames]:
            cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, min(total - 1, pos)))
            ok, bgr = cap.read()
            if ok and bgr is not None:
                frames.append(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
    finally:
        cap.release()
    return frames

_ocr_engine: Any = None
_ocr_attempted = False


def _get_ocr():
    global _ocr_engine, _ocr_attempted
    if _ocr_attempted:
        return _ocr_engine
    _ocr_attempted = True
    try:
        from rapidocr_onnxruntime import RapidOCR

        _ocr_engine = RapidOCR()
    except Exception:
        _ocr_engine = None
    return _ocr_engine


def _compute_dhash(gray_img: np.ndarray, hash_size: int = 8) -> str:
    resized = cv2.resize(gray_img, (hash_size + 1, hash_size), interpolation=cv2.INTER_AREA)
    diff = resized[:, 1:] > resized[:, :-1]
    bits = diff.flatten()
    val = 0
    for b in bits:
        val = (val << 1) | int(b)
    return f"{val:016x}"


def _compute_phash(gray_img: np.ndarray, hash_size: int = 8) -> str:
    resized = cv2.resize(gray_img, (32, 32), interpolation=cv2.INTER_AREA).astype(np.float32)
    d = cv2.dct(resized)
    low = d[:hash_size, :hash_size].flatten()
    # Exclude DC component from median
    med = float(np.median(low[1:]))
    bits = low > med
    val = 0
    for b in bits:
        val = (val << 1) | int(b)
    return f"{val:016x}"


def _hamming_similarity(h1: str, h2: str) -> float:
    if not h1 or not h2 or len(h1) != len(h2):
        return 0.0
    xor = int(h1, 16) ^ int(h2, 16)
    dist = xor.bit_count()
    total_bits = len(h1) * 4
    return 1.0 - (dist / total_bits)


def _extract_embedding(rgb: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    """Fast, L2-normalized multi-scale visual embedding (color + spatial + edge/HOG + DCT)."""
    # Composite onto neutral gray for consistent visual comparison
    a_f = (alpha.astype(np.float32) / 255.0)[..., None]
    comp = (rgb.astype(np.float32) * a_f + 128.0 * (1.0 - a_f)).astype(np.uint8)

    # 1. Global HSV color histogram (16 H x 4 S x 4 V -> 256? Keep compact: 12 H + 8 S + 8 V = 28, plus 3x3 LAB means = 27)
    hsv = cv2.cvtColor(comp, cv2.COLOR_RGB2HSV)
    mask = (alpha > 20).astype(np.uint8) * 255
    if int(np.count_nonzero(mask)) < 10:
        mask = None

    h_hist = cv2.calcHist([hsv], [0], mask, [16], [0, 180]).flatten()
    s_hist = cv2.calcHist([hsv], [1], mask, [8], [0, 256]).flatten()
    v_hist = cv2.calcHist([hsv], [2], mask, [8], [0, 256]).flatten()
    for hist in (h_hist, s_hist, v_hist):
        s = float(hist.sum())
        if s > 0:
            hist /= s

    # 2. Spatial 4x4 grid RGB + Alpha means (4*4*4 = 64 dims)
    small_rgb = cv2.resize(comp, (4, 4), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
    small_a = cv2.resize(alpha, (4, 4), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
    spatial = np.concatenate([small_rgb.flatten(), small_a.flatten()])

    # 3. Edge / Gradient orientation histogram in 2x2 quadrants (4 * 8 = 32 dims)
    gray = cv2.cvtColor(comp, cv2.COLOR_RGB2GRAY)
    gray64 = cv2.resize(gray, (64, 64), interpolation=cv2.INTER_AREA).astype(np.float32)
    gx = cv2.Sobel(gray64, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray64, cv2.CV_32F, 0, 1, ksize=3)
    mag, ang = cv2.cartToPolar(gx, gy, angleInDegrees=True)
    hog_parts = []
    for r in range(2):
        for c in range(2):
            m_q = mag[r * 32 : (r + 1) * 32, c * 32 : (c + 1) * 32]
            a_q = ang[r * 32 : (r + 1) * 32, c * 32 : (c + 1) * 32]
            bins = np.zeros(8, dtype=np.float32)
            idx = np.clip((a_q / 45.0).astype(np.int32), 0, 7)
            for b in range(8):
                bins[b] = float(m_q[idx == b].sum())
            norm = float(np.linalg.norm(bins)) + 1e-6
            hog_parts.append(bins / norm)
    hog = np.concatenate(hog_parts)

    # 4. Low-frequency DCT texture signature (6x6 = 36 dims)
    gray32 = cv2.resize(gray, (32, 32), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
    d = cv2.dct(gray32)
    dct_feat = d[:6, :6].flatten()
    dct_norm = float(np.linalg.norm(dct_feat)) + 1e-6
    dct_feat = dct_feat / dct_norm

    # Weighted concatenation so structure + color both shine
    vec = np.concatenate([
        h_hist * 1.4,
        s_hist * 0.7,
        v_hist * 0.7,
        spatial * 1.1,
        hog * 1.5,
        dct_feat * 1.6,
    ]).astype(np.float32)

    norm = float(np.linalg.norm(vec))
    if norm > 1e-8:
        vec /= norm
    return vec


def _classify_background(rgb: np.ndarray, alpha: np.ndarray) -> tuple[str, float, float]:
    h, w = alpha.shape
    total = float(h * w)
    transparent_ratio = float(np.count_nonzero(alpha < 30)) / total

    # Border ring (outer 10% or at least 6px)
    b = max(4, min(h, w) // 10)
    border_mask = np.zeros((h, w), dtype=bool)
    border_mask[:b, :] = True
    border_mask[-b:, :] = True
    border_mask[:, :b] = True
    border_mask[:, -b:] = True

    border_alpha = alpha[border_mask]
    border_rgb = rgb[border_mask]

    border_transparent_ratio = float(np.count_nonzero(border_alpha < 30)) / float(border_alpha.size)

    # Check opaque border pixels for white / dark
    opaque_border = border_rgb[border_alpha >= 180]
    white_border_ratio = 0.0
    dark_border_ratio = 0.0
    if opaque_border.shape[0] > 0:
        is_white = (
            (opaque_border[:, 0] >= 225)
            & (opaque_border[:, 1] >= 225)
            & (opaque_border[:, 2] >= 225)
            & ((opaque_border.max(axis=1) - opaque_border.min(axis=1)) <= 28)
        )
        white_border_ratio = float(np.count_nonzero(is_white)) / float(border_alpha.size)
        is_dark = (opaque_border[:, 0] <= 45) & (opaque_border[:, 1] <= 45) & (opaque_border[:, 2] <= 45)
        dark_border_ratio = float(np.count_nonzero(is_dark)) / float(border_alpha.size)

    # Also check overall white-ish canvas (for stickers with tiny rounded corners)
    opaque_all = rgb[alpha >= 180]
    overall_white_ratio = 0.0
    if opaque_all.shape[0] > 0:
        all_w = (
            (opaque_all[:, 0] >= 230)
            & (opaque_all[:, 1] >= 230)
            & (opaque_all[:, 2] >= 230)
            & ((opaque_all.max(axis=1) - opaque_all.min(axis=1)) <= 25)
        )
        overall_white_ratio = float(np.count_nonzero(all_w)) / float(opaque_all.shape[0])

    if border_transparent_ratio >= 0.45 or transparent_ratio >= 0.22:
        # Even if slightly transparent around edges, if >75% of border is transparent -> transparent
        if white_border_ratio >= 0.55 and transparent_ratio < 0.15:
            return "white", transparent_ratio, white_border_ratio
        return "transparent", transparent_ratio, white_border_ratio

    if white_border_ratio >= 0.52 or (white_border_ratio >= 0.35 and overall_white_ratio >= 0.35):
        return "white", transparent_ratio, white_border_ratio

    if dark_border_ratio >= 0.55:
        return "dark", transparent_ratio, white_border_ratio

    return "colored", transparent_ratio, white_border_ratio


def _dominant_color(rgb: np.ndarray, alpha: np.ndarray) -> tuple[str, float, float, float]:
    fg = rgb[alpha >= 120]
    if fg.shape[0] == 0:
        return "#888888", 0.0, 0.0, 0.5
    # Prefer non-pure-white/black pixels if enough exist so memes get their true accent color
    sat_mask = (fg.max(axis=1) - fg.min(axis=1)) > 25
    sample = fg[sat_mask] if int(np.count_nonzero(sat_mask)) > fg.shape[0] * 0.12 else fg
    mean_rgb = sample.mean(axis=0)
    r, g, b = int(round(mean_rgb[0])), int(round(mean_rgb[1])), int(round(mean_rgb[2]))
    h, l, s = colorsys.rgb_to_hls(r / 255.0, g / 255.0, b / 255.0)
    return f"#{r:02x}{g:02x}{b:02x}", round(h * 360.0, 2), round(s, 3), round(l, 3)


def _detect_text(rgb: np.ndarray, alpha: np.ndarray, run_ocr: bool) -> tuple[bool, float, str]:
    # Composite onto white for clean OCR
    a_f = (alpha.astype(np.float32) / 255.0)[..., None]
    comp_white = (rgb.astype(np.float32) * a_f + 255.0 * (1.0 - a_f)).astype(np.uint8)

    if run_ocr:
        ocr = _get_ocr()
        if ocr is not None:
            try:
                bgr = cv2.cvtColor(comp_white, cv2.COLOR_RGB2BGR)
                result, _ = ocr(bgr)
                if result:
                    texts: list[str] = []
                    confs: list[float] = []
                    for item in result:
                        txt = str(item[1]).strip()
                        conf = float(item[2])
                        # Ignore tiny 1-char noise with low confidence
                        alnum = "".join(ch for ch in txt if ch.isalnum())
                        if conf >= 0.58 and len(alnum) >= 2:
                            texts.append(txt)
                            confs.append(conf)
                    if texts:
                        joined = " ".join(texts)
                        max_conf = max(confs)
                        return True, round(max_conf, 3), joined[:240]
                return False, 0.0, ""
            except Exception:
                pass

    # Fallback heuristic if OCR is unavailable
    gray = cv2.cvtColor(comp_white, cv2.COLOR_RGB2GRAY)
    edges = cv2.Canny(gray, 100, 220)
    density = float(np.count_nonzero(edges)) / float(edges.size)
    return density > 0.14, round(min(density * 4.0, 1.0), 3), ""


# Image analysis is CPU bound, so one batch runs at a time and it yields to requests being served.
_ANALYSIS_TURN = threading.Lock()
_ANALYSIS_WORKERS = min(4, os.cpu_count() or 1)


def _lower_priority() -> None:
    if sys.platform == "linux":  # niceness is per thread on Linux, per process elsewhere
        os.nice(10)


class AnalysisService:
    def __init__(self) -> None:
        self._meta_cache: dict[str, dict[str, Any]] = {}
        self._embeddings: dict[str, np.ndarray] = {}
        self._loaded = False
        self._meta_file = cache_dir() / "analysis_cache.json"
        self._embeddings_file = cache_dir() / "embeddings_cache.npz"

    def _ensure_loaded(self) -> None:
        if self._loaded:
            return
        self._loaded = True
        if self._meta_file.is_file():
            try:
                self._meta_cache = json.loads(self._meta_file.read_text(encoding="utf-8"))
            except Exception:
                self._meta_cache = {}
        if self._embeddings_file.is_file():
            try:
                data = np.load(self._embeddings_file)
                self._embeddings = {k: data[k] for k in data.files}
            except Exception:
                self._embeddings = {}

    def _save_cache(self) -> None:
        try:
            self._meta_file.write_text(
                json.dumps(self._meta_cache, ensure_ascii=False),
                encoding="utf-8",
            )
            if self._embeddings:
                np.savez_compressed(self._embeddings_file, **self._embeddings)
        except Exception:
            pass

    def _analyze_one(self, doc_id: str, run_ocr: bool) -> tuple[StickerAnalysis, np.ndarray | None]:
        raw_path = telegram_manager.get_original_media_path(doc_id)
        thumb_path = telegram_manager.get_cached_thumb_path(doc_id)

        cached_doc = telegram_manager._doc_cache.get(doc_id)
        emojis = cached_doc[1] if cached_doc else []
        keywords = cached_doc[2] if cached_doc else []

        frames_rgb: list[np.ndarray] = []
        frames_alpha: list[np.ndarray] = []

        if raw_path is not None and raw_path.suffix.lower() == ".webm":
            for fr in _extract_video_frames(raw_path, max_frames=3):
                frames_rgb.append(fr)
                frames_alpha.append(np.full(fr.shape[:2], 255, dtype=np.uint8))

        if not frames_rgb and thumb_path is not None and thumb_path.suffix.lower() in (".png", ".webp"):
            with Image.open(thumb_path) as pil_img:
                arr = np.array(pil_img.convert("RGBA"))
                frames_rgb.append(arr[:, :, :3])
                frames_alpha.append(arr[:, :, 3])

        if not frames_rgb:
            return StickerAnalysis(doc_id=doc_id, analysis_version=ANALYSIS_VERSION, embedding_version=EMBEDDING_VERSION), None

        primary_idx = 0
        if len(frames_rgb) > 1:
            sharpness = [float(cv2.Laplacian(cv2.cvtColor(f, cv2.COLOR_RGB2GRAY), cv2.CV_64F).var()) for f in frames_rgb]
            primary_idx = int(np.argmax(sharpness))

        rgb = frames_rgb[primary_idx]
        alpha = frames_alpha[primary_idx]
        h, w = alpha.shape
        a_f = (alpha.astype(np.float32) / 255.0)[..., None]
        comp = (rgb.astype(np.float32) * a_f + 255.0 * (1.0 - a_f)).astype(np.uint8)
        gray = cv2.cvtColor(comp, cv2.COLOR_RGB2GRAY)

        dhash = _compute_dhash(gray)
        phash = _compute_phash(gray)
        bg_type, transp_ratio, white_border = _classify_background(rgb, alpha)
        dom_hex, hue, sat, light = _dominant_color(rgb, alpha)
        has_text, text_conf, detected_text = _detect_text(rgb, alpha, run_ocr=run_ocr)
        text_langs = _detect_languages(detected_text)
        visual_style, style_conf = _classify_visual_style(rgb, alpha, bg_type, has_text, len(detected_text))
        emotion = _infer_emotion(emojis, keywords, detected_text)
        subject_tags = _infer_subject_tags(visual_style, bg_type, has_text, text_langs, emojis, keywords, detected_text)

        embs = [_extract_embedding(fr, al) for fr, al in zip(frames_rgb, frames_alpha)]
        emb = np.mean(embs, axis=0).astype(np.float32)
        nrm = float(np.linalg.norm(emb))
        if nrm > 1e-8:
            emb /= nrm

        conf = style_conf
        if has_text and text_conf > 0:
            conf = 0.6 * conf + 0.4 * text_conf
        if not subject_tags and emotion == "neutral":
            conf = min(conf, 0.58)

        analysis = StickerAnalysis(
            doc_id=doc_id,
            analysis_version=ANALYSIS_VERSION,
            embedding_version=EMBEDDING_VERSION,
            background_type=bg_type,  # type: ignore[arg-type]
            transparent_ratio=round(transp_ratio, 3),
            white_border_ratio=round(white_border, 3),
            dominant_hex=dom_hex,
            hue=hue,
            saturation=sat,
            lightness=light,
            aspect_ratio=round(w / max(h, 1), 3),
            width=w,
            height=h,
            has_text=has_text,
            text_confidence=text_conf,
            detected_text=detected_text,
            text_languages=text_langs,
            visual_style=visual_style,  # type: ignore[arg-type]
            subject_tags=subject_tags,
            emotion=emotion,
            classification_confidence=round(float(np.clip(conf, 0.1, 0.99)), 3),
            frame_count_analyzed=len(frames_rgb),
            dhash=dhash,
            phash=phash,
        )
        return analysis, emb

    def analyze_batch(self, doc_ids: list[str], run_ocr: bool = True) -> dict[str, StickerAnalysis]:
        self._ensure_loaded()
        with _ANALYSIS_TURN:
            missing = [
                did for did in doc_ids
                if did not in self._meta_cache
                or did not in self._embeddings
                or self._meta_cache.get(did, {}).get("analysis_version") != ANALYSIS_VERSION
            ]

            if missing:
                if run_ocr:
                    _get_ocr()
                with ThreadPoolExecutor(max_workers=_ANALYSIS_WORKERS, initializer=_lower_priority) as pool:
                    results = list(pool.map(lambda d: self._analyze_one(d, run_ocr), missing))
                for did, (analysis, emb) in zip(missing, results):
                    self._meta_cache[did] = analysis.model_dump()
                    if emb is not None:
                        self._embeddings[did] = emb
                self._save_cache()

        out: dict[str, StickerAnalysis] = {}
        for did in doc_ids:
            raw = dict(self._meta_cache.get(did) or {"doc_id": did})
            override = studio_state_service.get_analysis_override(did)
            if override:
                raw.update(override)
            out[did] = StickerAnalysis(**raw)
        return out

    def _pair_similarity(self, id1: str, id2: str) -> float:
        m1 = self._meta_cache.get(id1)
        m2 = self._meta_cache.get(id2)
        e1 = self._embeddings.get(id1)
        e2 = self._embeddings.get(id2)
        if not m1 or not m2:
            return 0.0

        dh = _hamming_similarity(m1.get("dhash", ""), m2.get("dhash", ""))
        ph = _hamming_similarity(m1.get("phash", ""), m2.get("phash", ""))
        hash_sim = max(dh, ph) * 0.65 + min(dh, ph) * 0.35

        cos_sim = 0.0
        if e1 is not None and e2 is not None:
            cos_sim = float(np.clip(np.dot(e1, e2), 0.0, 1.0))

        # Blend perceptual hash (exact/crop/recompression dupes) + visual embedding (template/near-dupes)
        return round(0.55 * hash_sim + 0.45 * cos_sim, 4)

    def find_duplicates(
        self,
        doc_ids: list[str],
        threshold: float = 0.84,
        include_meme_variations: bool = True,
    ) -> list[DuplicateGroup]:
        self.analyze_batch(doc_ids, run_ocr=True)
        unique_ids = list(dict.fromkeys(doc_ids))
        n = len(unique_ids)
        if n < 2:
            return []

        parent = list(range(n))

        def find(x: int) -> int:
            while parent[x] != x:
                parent[x] = parent[parent[x]]
                x = parent[x]
            return x

        def union(a: int, b: int) -> None:
            ra, rb = find(a), find(b)
            if ra != rb:
                parent[rb] = ra

        pair_scores: dict[tuple[int, int], float] = {}

        valid_indices = [i for i, did in enumerate(unique_ids) if did in self._embeddings]
        cos_mat: np.ndarray | None = None
        index_to_pos = {idx: pos for pos, idx in enumerate(valid_indices)}
        if len(valid_indices) >= 2:
            mat = np.stack([self._embeddings[unique_ids[i]] for i in valid_indices], axis=0)
            cos_mat = np.clip(mat @ mat.T, 0.0, 1.0)

        for i in range(n):
            id1 = unique_ids[i]
            m1 = self._meta_cache.get(id1)
            if not m1:
                continue
            dh1, ph1 = m1.get("dhash", ""), m1.get("phash", "")
            p1 = index_to_pos.get(i)
            for j in range(i + 1, n):
                id2 = unique_ids[j]
                m2 = self._meta_cache.get(id2)
                if not m2:
                    continue
                dh = _hamming_similarity(dh1, m2.get("dhash", ""))
                ph = _hamming_similarity(ph1, m2.get("phash", ""))
                hash_sim = max(dh, ph) * 0.65 + min(dh, ph) * 0.35

                cos_sim = 0.0
                if cos_mat is not None and p1 is not None:
                    p2 = index_to_pos.get(j)
                    if p2 is not None:
                        cos_sim = float(cos_mat[p1, p2])

                sim = max(hash_sim if hash_sim >= 0.92 else 0.0, 0.55 * hash_sim + 0.45 * cos_sim)
                if sim >= threshold:
                    union(i, j)
                    pair_scores[(i, j)] = sim

        groups_map: dict[int, list[int]] = {}
        for i in range(n):
            r = find(i)
            groups_map.setdefault(r, []).append(i)

        groups: list[DuplicateGroup] = []
        for idx_list in groups_map.values():
            if len(idx_list) < 2:
                continue
            max_sim = 0.0
            member_scores: list[DuplicateMatch] = []
            member_ids = [unique_ids[a] for a in idx_list]
            for a in idx_list:
                best_for_a = 0.0
                for b in idx_list:
                    if a == b:
                        continue
                    key = (min(a, b), max(a, b))
                    sc = pair_scores.get(key)
                    if sc is None:
                        sc = self._pair_similarity(unique_ids[a], unique_ids[b])
                    if sc > best_for_a:
                        best_for_a = sc
                    if sc > max_sim:
                        max_sim = sc
                member_scores.append(DuplicateMatch(doc_id=unique_ids[a], similarity=round(best_for_a, 3)))
            member_scores.sort(key=lambda m: m.similarity, reverse=True)

            # Distinguish meme caption variations from true duplicates!
            texts = [self._meta_cache.get(did, {}).get("detected_text", "") for did in member_ids]
            text_differs = False
            for t_i in range(len(texts)):
                for t_j in range(t_i + 1, len(texts)):
                    if _texts_meaningfully_differ(texts[t_i], texts[t_j]):
                        text_differs = True
                        break
                if text_differs:
                    break

            if text_differs:
                kind = "meme_variation"
            elif max_sim >= 0.95:
                kind = "exact_duplicate"
            else:
                kind = "near_duplicate"

            if kind == "meme_variation" and not include_meme_variations:
                continue

            is_retained = studio_state_service.is_group_retained(member_ids)
            groups.append(
                DuplicateGroup(
                    id=f"dup-{unique_ids[idx_list[0]]}",
                    max_similarity=round(max_sim, 3),
                    kind=kind,  # type: ignore[arg-type]
                    text_differs=text_differs,
                    is_retained=is_retained,
                    members=member_scores,
                )
            )

        # Put un-retained true duplicates first, then variations, then retained
        groups.sort(
            key=lambda g: (
                0 if not g.is_retained else 1,
                0 if g.kind == "exact_duplicate" else (1 if g.kind == "near_duplicate" else 2),
                -g.max_similarity,
                -len(g.members),
            )
        )
        return groups

    def find_similar(self, target_doc_id: str, candidate_doc_ids: list[str], top_k: int = 12) -> list[DuplicateMatch]:
        self.analyze_batch([target_doc_id], run_ocr=False)
        candidate_doc_ids = [c for c in candidate_doc_ids if c in self._embeddings]
        scored: list[DuplicateMatch] = []
        for cid in candidate_doc_ids:
            if cid == target_doc_id:
                continue
            sim = self._pair_similarity(target_doc_id, cid)
            scored.append(DuplicateMatch(doc_id=cid, similarity=round(sim, 3)))
        scored.sort(key=lambda m: m.similarity, reverse=True)
        return scored[:top_k]

    def suggest_replacements(
        self,
        anchor_doc_id: str,
        incoming_doc_id: str,
        target_pack_doc_ids: list[str],
        source_pack_doc_ids: list[str],
        top_k: int = 4,
    ) -> list[ReplacementSuggestion]:
        """Find stickers in target_pack that are independent (loners) there AND fit well in source_pack."""
        # Only what was opened is analysed here; the rest counts once the user has run Analyze
        self.analyze_batch([anchor_doc_id, incoming_doc_id], run_ocr=False)

        source_peers = [d for d in source_pack_doc_ids if d != incoming_doc_id and d in self._embeddings]
        target_peers = [d for d in target_pack_doc_ids if d in self._embeddings]

        # Dominant background & text profile of source_pack (where the replacement will go)
        src_bgs = [self._meta_cache.get(d, {}).get("background_type", "unknown") for d in source_peers]
        src_text_ratio = (
            sum(1 for d in source_peers if self._meta_cache.get(d, {}).get("has_text", False))
            / max(len(source_peers), 1)
        )
        src_bg_counts: dict[str, int] = {}
        for bg in src_bgs:
            src_bg_counts[bg] = src_bg_counts.get(bg, 0) + 1
        dominant_src_bg = max(src_bg_counts, key=src_bg_counts.get) if src_bg_counts else "unknown"

        src_mat = np.stack([self._embeddings[d] for d in source_peers], axis=0) if source_peers else None
        tgt_mat = np.stack([self._embeddings[d] for d in target_peers], axis=0) if target_peers else None
        tgt_idx = {d: i for i, d in enumerate(target_peers)}

        suggestions: list[ReplacementSuggestion] = []
        for cand in target_pack_doc_ids:
            if cand == anchor_doc_id or cand == incoming_doc_id:
                continue
            emb = self._embeddings.get(cand)
            if emb is None:
                continue

            # 1. Independence in target_pack: 1 - average similarity to its top-3 closest neighbors in target_pack
            indep = 0.5
            if tgt_mat is not None and len(target_peers) > 1:
                sims = np.clip(tgt_mat @ emb, 0.0, 1.0)
                if cand in tgt_idx:
                    sims[tgt_idx[cand]] = -1.0
                k = min(3, len(target_peers) - 1)
                top_sims = np.sort(sims)[-k:]
                indep = float(np.clip(1.0 - float(top_sims.mean()), 0.0, 1.0))

            # 2. Fit in source_pack: top-3 visual similarity to source_pack + style/text harmony
            fit = 0.5
            if src_mat is not None and len(source_peers) > 0:
                s_sims = np.clip(src_mat @ emb, 0.0, 1.0)
                k = min(3, len(source_peers))
                fit = float(np.sort(s_sims)[-k:].mean())

            meta = self._meta_cache.get(cand, {})
            bg_bonus = 0.12 if meta.get("background_type") == dominant_src_bg else 0.0
            cand_has_text = bool(meta.get("has_text", False))
            text_bonus = 0.08 if ((src_text_ratio >= 0.5 and cand_has_text) or (src_text_ratio < 0.5 and not cand_has_text)) else 0.0
            fit_total = float(np.clip(fit + bg_bonus + text_bonus, 0.0, 1.0))

            combined = round(0.52 * indep + 0.48 * fit_total, 4)

            reasons: list[str] = []
            if indep >= 0.45:
                reasons.append("standalone in current pack")
            if fit_total >= 0.65:
                reasons.append("matches other pack's vibe")
            if bg_bonus > 0:
                reasons.append(f"same {dominant_src_bg} bg")
            reason_str = ", ".join(reasons) if reasons else "balanced swap candidate"

            suggestions.append(
                ReplacementSuggestion(
                    doc_id=cand,
                    independence_score=round(indep, 3),
                    fit_score=round(fit_total, 3),
                    combined_score=combined,
                    reason=reason_str.capitalize(),
                )
            )

        suggestions.sort(key=lambda x: x.combined_score, reverse=True)
        return suggestions[:top_k]

    def _order_by_similarity_chain(self, doc_ids: list[str]) -> list[str]:
        if len(doc_ids) <= 2:
            return list(doc_ids)
        remaining = list(doc_ids)
        # Build embedding matrix for fast greedy nearest-neighbor path
        embs = [self._embeddings.get(did) for did in remaining]
        n = len(remaining)
        dim = next((e.shape[0] for e in embs if e is not None), 0)
        if dim == 0:
            return remaining
        mat = np.stack([e if e is not None else np.zeros(dim, dtype=np.float32) for e in embs], axis=0)
        sim_mat = mat @ mat.T
        np.fill_diagonal(sim_mat, -1.0)

        # Start from the item with highest average similarity to its top-3 neighbors (strongest visual anchor)
        top3_means = np.sort(sim_mat, axis=1)[:, -min(3, n - 1) :].mean(axis=1)
        start = int(np.argmax(top3_means))

        visited = np.zeros(n, dtype=bool)
        order = [start]
        visited[start] = True
        curr = start
        for _ in range(n - 1):
            row = sim_mat[curr].copy()
            row[visited] = -2.0
            nxt = int(np.argmax(row))
            order.append(nxt)
            visited[nxt] = True
            curr = nxt

        return [remaining[i] for i in order]

    def _cluster_and_order(self, doc_ids: list[str]) -> tuple[list[str], dict[str, int]]:
        if len(doc_ids) <= 3:
            return list(doc_ids), {d: 0 for d in doc_ids}
        embs = [self._embeddings.get(did) for did in doc_ids]
        dim = next((e.shape[0] for e in embs if e is not None), 0)
        if dim == 0:
            return list(doc_ids), {d: 0 for d in doc_ids}
        mat = np.stack([e if e is not None else np.zeros(dim, dtype=np.float32) for e in embs], axis=0)
        n_clusters = max(2, min(len(doc_ids) // 5, 24))
        try:
            labels = cosine_cluster(mat, n_clusters)
        except Exception:
            labels = np.zeros(len(doc_ids), dtype=int)

        clusters: dict[int, list[str]] = {}
        for did, lbl in zip(doc_ids, labels):
            clusters.setdefault(int(lbl), []).append(did)

        # Sort clusters by size (largest meme families first) and chain-order inside each cluster
        sorted_clusters = sorted(clusters.items(), key=lambda kv: len(kv[1]), reverse=True)
        ordered: list[str] = []
        cluster_map: dict[str, int] = {}
        for new_cid, (_, members) in enumerate(sorted_clusters):
            chained = self._order_by_similarity_chain(members)
            ordered.extend(chained)
            for did in chained:
                cluster_map[did] = new_cid
        return ordered, cluster_map

    def _order_by_background(self, doc_ids: list[str]) -> list[str]:
        bg_rank = {"transparent": 0, "white": 1, "dark": 2, "colored": 3, "unknown": 4}
        buckets: dict[int, list[str]] = {}
        for did in doc_ids:
            bg = self._meta_cache.get(did, {}).get("background_type", "unknown")
            buckets.setdefault(bg_rank.get(bg, 4), []).append(did)
        out: list[str] = []
        for rank in sorted(buckets.keys()):
            out.extend(self._order_by_similarity_chain(buckets[rank]))
        return out

    def _order_by_color_spectrum(self, doc_ids: list[str]) -> list[str]:
        def key_fn(did: str):
            m = self._meta_cache.get(did, {})
            sat = float(m.get("saturation", 0.0))
            hue = float(m.get("hue", 0.0))
            light = float(m.get("lightness", 0.5))
            # Put low-saturation (neutral/B&W/white) stickers neatly together, then rainbow hue
            if sat < 0.14:
                return (0, light, hue)
            return (1, hue, -light)

        return sorted(doc_ids, key=key_fn)

    def _order_by_text_split(self, doc_ids: list[str]) -> list[str]:
        no_text = [d for d in doc_ids if not self._meta_cache.get(d, {}).get("has_text", False)]
        with_text = [d for d in doc_ids if self._meta_cache.get(d, {}).get("has_text", False)]
        return self._order_by_similarity_chain(no_text) + self._order_by_similarity_chain(with_text)

    def _order_by_emotion(self, doc_ids: list[str], emojis_by_doc: dict[str, list[str]]) -> list[str]:
        buckets: dict[int, list[str]] = {}
        for did in doc_ids:
            r = _emotion_rank(emojis_by_doc.get(did, []))
            buckets.setdefault(r, []).append(did)
        out: list[str] = []
        for rank in sorted(buckets.keys()):
            out.extend(self._order_by_similarity_chain(buckets[rank]))
        return out

    def auto_sort(self, req: AutoSortRequest) -> AutoSortResponse:
        all_ids = [did for p in req.packs for did in p.doc_ids]
        all_emojis: dict[str, list[str]] = {}
        for p in req.packs:
            all_emojis.update(p.emojis_by_doc)
        self.analyze_batch(all_ids, run_ocr=True)
        warnings: list[str] = []
        cluster_map: dict[str, int] = {}

        if req.strategy == "rule_distribute":
            return self._rule_distribute(req)

        def sort_list(ids: list[str]) -> list[str]:
            if req.strategy == "similarity_chain":
                return self._order_by_similarity_chain(ids)
            if req.strategy == "cluster_groups":
                ordered, cmap = self._cluster_and_order(ids)
                cluster_map.update(cmap)
                return ordered
            if req.strategy == "background_type":
                return self._order_by_background(ids)
            if req.strategy == "color_spectrum":
                return self._order_by_color_spectrum(ids)
            if req.strategy == "text_split":
                return self._order_by_text_split(ids)
            if req.strategy == "emotion":
                return self._order_by_emotion(ids, all_emojis)
            return ids

        if req.scope == "per_pack":
            new_packs = [
                AutoSortPackInput(short_name=p.short_name, doc_ids=sort_list(p.doc_ids))
                for p in req.packs
            ]
            return AutoSortResponse(
                packs=new_packs,
                summary=f"Sorted {len(req.packs)} pack(s) independently using '{req.strategy}'.",
                warnings=warnings,
                cluster_map=cluster_map,
            )

        # Across all selected packs: sort globally then slice back respecting each pack's capacity (<=120)
        global_sorted = sort_list(all_ids)
        new_packs: list[AutoSortPackInput] = []
        cursor = 0
        for idx, p in enumerate(req.packs):
            remaining_packs = len(req.packs) - idx - 1
            max_take = min(120, len(global_sorted) - cursor)
            # Keep original pack sizes if possible, otherwise fill up to 120
            target_len = min(120, len(p.doc_ids))
            if remaining_packs == 0:
                take = max_take
            else:
                take = min(target_len, max_take)
            chunk = global_sorted[cursor : cursor + take]
            cursor += take
            new_packs.append(AutoSortPackInput(short_name=p.short_name, doc_ids=chunk))

        if cursor < len(global_sorted):
            leftover = global_sorted[cursor:]
            for npk in new_packs:
                space = 120 - len(npk.doc_ids)
                if space > 0 and leftover:
                    npk.doc_ids.extend(leftover[:space])
                    leftover = leftover[space:]
            if leftover:
                warnings.append(f"{len(leftover)} sticker(s) exceeded combined pack capacity (120/pack).")

        return AutoSortResponse(
            packs=new_packs,
            summary=f"Sorted {len(all_ids)} stickers across {len(req.packs)} pack(s) using '{req.strategy}'.",
            warnings=warnings,
            cluster_map=cluster_map,
        )

    def _rule_distribute(self, req: AutoSortRequest) -> AutoSortResponse:
        rule_by_pack = {r.short_name: r for r in req.rules}
        original_pack_of: dict[str, str] = {}
        original_pos_of: dict[str, int] = {}
        all_ids: list[str] = []
        for p in req.packs:
            for idx, did in enumerate(p.doc_ids):
                original_pack_of[did] = p.short_name
                original_pos_of[did] = idx
                all_ids.append(did)

        buckets: dict[str, list[str]] = {p.short_name: [] for p in req.packs}
        caps: dict[str, int] = {
            p.short_name: min(120, rule_by_pack[p.short_name].max_capacity if p.short_name in rule_by_pack else 120)
            for p in req.packs
        }
        assigned: set[str] = set()
        warnings: list[str] = []

        def meta(did: str) -> dict[str, Any]:
            return self._meta_cache.get(did, {})

        # Priority 1: Strict rules (white_bg_only, no_text_only, text_only)
        strict_order = ["white_bg_only", "no_text_only", "text_only"]
        for rule_name in strict_order:
            for p in req.packs:
                r = rule_by_pack.get(p.short_name)
                if not r or r.rule != rule_name:
                    continue
                candidates = []
                for did in all_ids:
                    if did in assigned:
                        continue
                    m = meta(did)
                    if rule_name == "white_bg_only" and m.get("background_type") == "white":
                        candidates.append(did)
                    elif rule_name == "no_text_only" and not m.get("has_text", False):
                        candidates.append(did)
                    elif rule_name == "text_only" and m.get("has_text", False):
                        candidates.append(did)
                # Prefer stickers already in this pack to minimize moves
                candidates.sort(key=lambda d: (0 if original_pack_of[d] == p.short_name else 1, original_pos_of[d]))
                take = candidates[: caps[p.short_name]]
                buckets[p.short_name].extend(take)
                assigned.update(take)

        # Priority 2: prioritize_transparent
        for p in req.packs:
            r = rule_by_pack.get(p.short_name)
            if not r or r.rule != "prioritize_transparent":
                continue
            rem = [d for d in all_ids if d not in assigned]
            # First keep transparent stickers already in this pack, then other transparent, then existing non-transparent
            rem.sort(
                key=lambda d: (
                    0 if meta(d).get("background_type") == "transparent" else 1,
                    0 if original_pack_of[d] == p.short_name else 1,
                    original_pos_of[d],
                )
            )
            space = caps[p.short_name] - len(buckets[p.short_name])
            take = rem[:space]
            buckets[p.short_name].extend(take)
            assigned.update(take)

        # Priority 3: keep_order packs get their remaining original stickers first
        for p in req.packs:
            r = rule_by_pack.get(p.short_name)
            rule_name = r.rule if r else "keep_order"
            if rule_name not in ("keep_order", "overflow"):
                continue
            orig_here = [d for d in p.doc_ids if d not in assigned]
            space = caps[p.short_name] - len(buckets[p.short_name])
            take = orig_here[:space]
            buckets[p.short_name].extend(take)
            assigned.update(take)

        # Priority 4: Place any remaining unassigned stickers into packs with space (preferring non-strict packs)
        leftover = [d for d in all_ids if d not in assigned]
        non_strict = [
            p.short_name
            for p in req.packs
            if (rule_by_pack.get(p.short_name).rule if p.short_name in rule_by_pack else "keep_order")
            in ("keep_order", "prioritize_transparent", "overflow")
        ]
        for slug in non_strict:
            space = caps[slug] - len(buckets[slug])
            if space > 0 and leftover:
                buckets[slug].extend(leftover[:space])
                assigned.update(leftover[:space])
                leftover = leftover[space:]

        if leftover:
            warnings.append(
                f"{len(leftover)} sticker(s) couldn't fit strict rules + capacity; placed into available slots."
            )
            for p in req.packs:
                space = caps[p.short_name] - len(buckets[p.short_name])
                if space > 0 and leftover:
                    buckets[p.short_name].extend(leftover[:space])
                    leftover = leftover[space:]

        out_packs = [AutoSortPackInput(short_name=p.short_name, doc_ids=buckets[p.short_name]) for p in req.packs]
        return AutoSortResponse(
            packs=out_packs,
            summary=f"Distributed {len(all_ids)} stickers across {len(req.packs)} packs using custom pack rules.",
            warnings=warnings,
        )


analysis_service: AnalysisService = PerUser(AnalysisService)  # type: ignore[assignment]
