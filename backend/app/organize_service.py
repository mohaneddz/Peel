from __future__ import annotations

import json
import re
import uuid
from collections import Counter
from typing import Any, Literal

import numpy as np
from pydantic import BaseModel, Field

from .analysis_service import analysis_service, cosine_cluster
from .groq_service import GroqRateLimitError, groq_service
from .models import StickerAnalysis
from .tenancy import PerUser
from .telegram_service import cache_dir


# --- Organize Request / Response Schemas ---

class RuleCondition(BaseModel):
    field: Literal[
        "background_type",
        "has_text",
        "visual_style",
        "emotion",
        "subject_tag",
        "text_language",
        "transparent_ratio",
        "white_border_ratio",
        "keyword_contains",
        "emoji_in",
        "source_pack",
    ]
    operator: Literal["eq", "neq", "gte", "lte", "contains", "in"] = "eq"
    value: Any
    negate: bool = False


class OrganizeRule(BaseModel):
    id: str = Field(default_factory=lambda: f"rule-{str(uuid.uuid4())[:6]}")
    name: str
    target_pack_short_name: str | None = None  # None -> propose new pack
    priority: int = 10
    logic: Literal["AND", "OR"] = "AND"
    conditions: list[RuleCondition] = Field(default_factory=list)
    exclude_doc_ids: list[str] = Field(default_factory=list)


class OrganizePackInput(BaseModel):
    short_name: str
    title: str
    is_owned: bool = True
    doc_ids: list[str]
    emojis_by_doc: dict[str, list[str]] = Field(default_factory=dict)
    keywords_by_doc: dict[str, list[str]] = Field(default_factory=dict)


class AutoOrganizeRequest(BaseModel):
    mode: Literal["rule_based", "ai_discovery", "natural_language", "hybrid"] = "hybrid"
    packs: list[OrganizePackInput]
    participating_packs: list[str] = Field(default_factory=list)
    locked_packs: list[str] = Field(default_factory=list)
    locked_stickers: list[str] = Field(default_factory=list)
    rules: list[OrganizeRule] = Field(default_factory=list)
    prompt: str = ""
    desired_pack_count: int | None = Field(default=None, ge=1, le=20)
    min_pack_size: int = Field(default=8, ge=1, le=120)
    max_pack_size: int = Field(default=120, ge=1, le=120)
    exclusive: bool = True
    similarity_threshold: float = Field(default=0.72, ge=0.3, le=0.98)
    confidence_threshold: float = Field(default=0.52, ge=0.0, le=0.95)
    naming_prefix: str = "Peel"
    use_groq: bool = False
    only_doc_ids: list[str] | None = None  # For organizing newly added stickers with a saved preset!


class AssignedStickerItem(BaseModel):
    doc_id: str
    source_pack: str
    reason: str
    confidence: float = 0.85
    is_copy: bool = False
    locked: bool = False


class ProposedPack(BaseModel):
    pack_id: str
    is_new: bool
    existing_short_name: str | None = None
    title: str
    short_name: str
    category_summary: str
    cover_doc_id: str | None = None
    overflow_split_from: str | None = None
    stickers: list[AssignedStickerItem] = Field(default_factory=list)


class ReviewQueueItem(BaseModel):
    doc_id: str
    source_pack: str
    reason: str
    confidence: float
    suggested_pack_id: str | None = None


class BeforeAfterSummary(BaseModel):
    total_stickers: int
    unchanged: int
    moved: int
    copied: int
    locked: int
    review_queue_count: int
    new_packs_count: int
    existing_packs_touched: int


class AutoOrganizeResponse(BaseModel):
    status: Literal["completed", "paused_rate_limit"] = "completed"
    mode: str
    proposed_packs: list[ProposedPack]
    review_queue: list[ReviewQueueItem] = Field(default_factory=list)
    summary: BeforeAfterSummary
    warnings: list[str] = Field(default_factory=list)
    used_groq: bool = False
    groq_pause_seconds: float | None = None
    compiled_rules: list[OrganizeRule] = Field(default_factory=list)


class OrganizePreset(BaseModel):
    id: str = Field(default_factory=lambda: f"preset-{str(uuid.uuid4())[:6]}")
    name: str
    description: str = ""
    mode: Literal["rule_based", "ai_discovery", "natural_language", "hybrid"] = "hybrid"
    rules: list[OrganizeRule] = Field(default_factory=list)
    prompt: str = ""
    desired_pack_count: int | None = None
    min_pack_size: int = 8
    max_pack_size: int = 120
    exclusive: bool = True
    confidence_threshold: float = 0.52
    naming_prefix: str = "Peel"


def _slugify_telegram(name: str, prefix: str = "Peel") -> str:
    clean_p = re.sub(r"[^A-Za-z0-9_]", "", prefix.strip()) or "Peel"
    clean_n = re.sub(r"[^A-Za-z0-9]+", "_", name.strip()).strip("_") or "Pack"
    slug = f"{clean_p}_{clean_n}" if not clean_n.lower().startswith(clean_p.lower()) else clean_n
    if not slug[0].isalpha():
        slug = "P_" + slug
    return slug[:60]


def _eval_condition(
    cond: RuleCondition,
    an: StickerAnalysis,
    emojis: list[str],
    keywords: list[str],
    source_pack: str,
) -> bool:
    f = cond.field
    op = cond.operator
    val = cond.value
    matched = False

    if f == "background_type":
        matched = (an.background_type == str(val)) if op == "eq" else (an.background_type != str(val))
    elif f == "has_text":
        bval = bool(val) if isinstance(val, bool) else str(val).lower() in ("true", "1", "yes")
        matched = (an.has_text == bval) if op == "eq" else (an.has_text != bval)
    elif f == "visual_style":
        matched = (an.visual_style == str(val)) if op == "eq" else (an.visual_style != str(val))
    elif f == "emotion":
        matched = (an.emotion == str(val)) if op == "eq" else (an.emotion != str(val))
    elif f == "subject_tag":
        target = str(val).lower()
        has_it = target in [t.lower() for t in an.subject_tags]
        matched = has_it if op in ("eq", "contains", "in") else (not has_it)
    elif f == "text_language":
        target = str(val).lower()
        has_it = target in [l.lower() for l in an.text_languages]
        matched = has_it if op in ("eq", "contains", "in") else (not has_it)
    elif f == "transparent_ratio":
        num = float(val)
        matched = (an.transparent_ratio >= num) if op == "gte" else (an.transparent_ratio <= num)
    elif f == "white_border_ratio":
        num = float(val)
        matched = (an.white_border_ratio >= num) if op == "gte" else (an.white_border_ratio <= num)
    elif f == "keyword_contains":
        q = str(val).lower()
        hay = f"{' '.join(keywords)} {an.detected_text}".lower()
        matched = (q in hay) if op in ("contains", "eq") else (q not in hay)
    elif f == "emoji_in":
        targets = set(val) if isinstance(val, list) else {str(val)}
        norm_e = {e.replace("\ufe0f", "") for e in emojis}
        norm_t = {str(e).replace("\ufe0f", "") for e in targets}
        matched = bool(norm_e & norm_t)
    elif f == "source_pack":
        matched = (source_pack == str(val)) if op == "eq" else (source_pack != str(val))

    return (not matched) if cond.negate else matched


def _eval_rule(
    rule: OrganizeRule,
    doc_id: str,
    an: StickerAnalysis,
    emojis: list[str],
    keywords: list[str],
    source_pack: str,
) -> bool:
    if doc_id in rule.exclude_doc_ids:
        return False
    if not rule.conditions:
        return False
    results = [_eval_condition(c, an, emojis, keywords, source_pack) for c in rule.conditions]
    return all(results) if rule.logic == "AND" else any(results)


def _compile_prompt_locally(prompt: str, existing_packs: list[OrganizePackInput]) -> list[OrganizeRule]:
    """Deterministic local NLP compiler so natural-language mode works 100% offline without Groq."""
    rules: list[OrganizeRule] = []
    clauses = re.split(
        r"[.;,\n]|(?:\band\s+(?=put|move|keep|place|anime|manga|white|dark|transparent|arabic|french|cat|dog|animal|funny|wholesome|cursed|zero|no\s+text|with\s+text))|(?:\bthen\b)",
        prompt,
        flags=re.IGNORECASE,
    )
    pack_names = {p.title.lower(): p.short_name for p in existing_packs}
    pack_slugs = {p.short_name.lower(): p.short_name for p in existing_packs}

    prio = 100
    for clause in clauses:
        c = clause.strip()
        if len(c) < 4:
            continue
        low = c.lower()
        conds: list[RuleCondition] = []
        label_parts: list[str] = []

        if "white" in low and ("bg" in low or "background" in low):
            conds.append(RuleCondition(field="background_type", operator="eq", value="white"))
            label_parts.append("White BG")
        if "transparent" in low or "cutout" in low:
            conds.append(RuleCondition(field="background_type", operator="eq", value="transparent"))
            label_parts.append("Transparent")
        if "dark" in low and ("bg" in low or "background" in low):
            conds.append(RuleCondition(field="background_type", operator="eq", value="dark"))
            label_parts.append("Dark BG")

        if any(p in low for p in ("no text", "zero text", "without text", "textless", "no caption")):
            conds.append(RuleCondition(field="has_text", operator="eq", value=False))
            label_parts.append("No Text")
        elif any(p in low for p in ("with text", "has text", "text meme", "captioned")):
            conds.append(RuleCondition(field="has_text", operator="eq", value=True))
            label_parts.append("Text Memes")

        if "arabic" in low:
            conds.append(RuleCondition(field="text_language", operator="eq", value="ar"))
            label_parts.append("Arabic")
        if "french" in low or "français" in low:
            conds.append(RuleCondition(field="text_language", operator="eq", value="fr"))
            label_parts.append("French")

        for style_kw, style_val, lbl in [
            ("anime", "anime", "Anime"),
            ("manga", "manga_bw", "Manga"),
            ("cursed", "cursed_absurd", "Cursed"),
            ("photo", "photo_meme", "Photo Memes"),
        ]:
            if style_kw in low:
                conds.append(RuleCondition(field="visual_style", operator="eq", value=style_val))
                label_parts.append(lbl)

        for subj_kw, subj_val, lbl in [
            ("cat", "cat", "Cats"),
            ("dog", "dog", "Dogs"),
            ("animal", "animal", "Animals"),
            ("wholesome", "wholesome", "Wholesome"),
            ("gaming", "gaming", "Gaming"),
        ]:
            if re.search(rf"\b{subj_kw}s?\b", low):
                conds.append(RuleCondition(field="subject_tag", operator="eq", value=subj_val))
                label_parts.append(lbl)

        for emo_kw, emo_val, lbl in [
            ("funny", "laugh", "Funny"),
            ("laugh", "laugh", "Funny"),
            ("love", "love", "Love"),
            ("angry", "angry", "Angry"),
            ("sad", "sad", "Sad"),
            ("shock", "shock", "Shock"),
            ("cool", "cool", "Cool"),
        ]:
            if re.search(rf"\b{emo_kw}\b", low):
                conds.append(RuleCondition(field="emotion", operator="eq", value=emo_val))
                label_parts.append(lbl)

        if not conds:
            continue

        # Detect if clause references an existing pack by title or short_name
        target_slug: str | None = None
        for pname, slug in pack_names.items():
            if pname in low:
                target_slug = slug
                break
        if target_slug is None:
            for pslug, slug in pack_slugs.items():
                if pslug in low:
                    target_slug = slug
                    break

        rules.append(
            OrganizeRule(
                name=" ".join(dict.fromkeys(label_parts)) or f"Rule {len(rules) + 1}",
                target_pack_short_name=target_slug,
                priority=prio,
                logic="AND",
                conditions=conds,
            )
        )
        prio -= 10

    return rules


def _name_cluster_locally(
    cluster_ids: list[str],
    analyses: dict[str, StickerAnalysis],
    cluster_idx: int,
) -> tuple[str, str]:
    styles = Counter(analyses[d].visual_style for d in cluster_ids if d in analyses)
    bgs = Counter(analyses[d].background_type for d in cluster_ids if d in analyses)
    emos = Counter(analyses[d].emotion for d in cluster_ids if d in analyses and analyses[d].emotion != "neutral")
    tags = Counter(t for d in cluster_ids if d in analyses for t in analyses[d].subject_tags)
    langs = Counter(l for d in cluster_ids if d in analyses for l in analyses[d].text_languages)

    top_tag = tags.most_common(1)[0][0] if tags else None
    top_emo = emos.most_common(1)[0][0] if emos else None
    top_style = styles.most_common(1)[0][0] if styles else "photo_meme"
    top_bg = bgs.most_common(1)[0][0] if bgs else "colored"

    pretty = {
        "cat": "Cat Memes",
        "dog": "Dog Reactions",
        "animal": "Animal Memes",
        "anime": "Anime & Manga",
        "cursed": "Cursed & Absurd",
        "wholesome": "Wholesome & Cute",
        "arabic_meme": "Arabic Memes",
        "meme_text": "Captioned Memes",
        "reaction": "Reactions",
        "gaming": "Gaming",
        "transparent_cutout": "Transparent Cutouts",
        "white_bg": "White BG Pack",
        "laugh": "Funny",
        "love": "Wholesome",
        "shock": "Shock",
        "cool": "Cool & Smug",
        "angry": "Angry",
        "sad": "Sad",
        "photo_meme": "Photo Memes",
        "manga_bw": "Manga Panels",
        "text_card": "Text Cards",
        "illustration": "Illustrations",
    }

    if top_tag and top_tag not in ("meme_text", "white_bg", "transparent_cutout"):
        title = pretty.get(top_tag, top_tag.replace("_", " ").title())
    elif top_emo:
        title = f"{pretty.get(top_emo, top_emo.title())} {pretty.get(top_style, 'Stickers')}"
    elif top_bg == "white":
        title = "White BG Collection"
    elif top_bg == "transparent":
        title = "Transparent Cutouts"
    else:
        title = f"{pretty.get(top_style, 'Sticker Mix')} #{cluster_idx + 1}"

    summary_parts = [f"{len(cluster_ids)} stickers", f"mostly {top_bg} bg", top_style.replace("_", " ")]
    if langs:
        summary_parts.append(f"lang: {langs.most_common(1)[0][0]}")
    return title, " · ".join(summary_parts)


def _pick_centroid_cover(doc_ids: list[str]) -> str | None:
    if not doc_ids:
        return None
    embs = [(d, analysis_service._embeddings.get(d)) for d in doc_ids]
    valid = [(d, e) for d, e in embs if e is not None]
    if not valid:
        return doc_ids[0]
    mat = np.stack([e for _, e in valid], axis=0)
    centroid = mat.mean(axis=0)
    nrm = float(np.linalg.norm(centroid))
    if nrm > 1e-8:
        centroid /= nrm
    sims = mat @ centroid
    return valid[int(np.argmax(sims))][0]


class OrganizeService:
    def __init__(self) -> None:
        self._presets_file = cache_dir() / "organize_presets.json"

    def _load_presets(self) -> list[OrganizePreset]:
        if not self._presets_file.is_file():
            return []
        try:
            raw = json.loads(self._presets_file.read_text(encoding="utf-8"))
            return [OrganizePreset(**item) for item in raw]
        except Exception:
            return []

    def _save_presets(self, presets: list[OrganizePreset]) -> None:
        self._presets_file.write_text(
            json.dumps([p.model_dump() for p in presets], ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    def list_presets(self) -> list[OrganizePreset]:
        return self._load_presets()

    def save_preset(self, preset: OrganizePreset) -> list[OrganizePreset]:
        presets = [p for p in self._load_presets() if p.id != preset.id]
        presets.insert(0, preset)
        self._save_presets(presets)
        return presets

    def delete_preset(self, preset_id: str) -> list[OrganizePreset]:
        presets = [p for p in self._load_presets() if p.id != preset_id]
        self._save_presets(presets)
        return presets

    async def organize(self, req: AutoOrganizeRequest) -> AutoOrganizeResponse:
        warnings: list[str] = []
        used_groq = False
        groq_pause_s: float | None = None

        participating_set = set(req.participating_packs) if req.participating_packs else {p.short_name for p in req.packs}
        locked_packs_set = set(req.locked_packs)
        locked_stickers_set = set(req.locked_stickers)
        max_cap = min(120, max(1, req.max_pack_size))

        # Index all participating stickers & metadata
        source_pack_of: dict[str, str] = {}
        emojis_of: dict[str, list[str]] = {}
        keywords_of: dict[str, list[str]] = {}
        existing_pack_map = {p.short_name: p for p in req.packs}

        candidate_ids: list[str] = []
        locked_by_pack: dict[str, list[AssignedStickerItem]] = {}

        for p in req.packs:
            if p.short_name not in participating_set:
                continue
            for did in p.doc_ids:
                if req.only_doc_ids is not None and did not in req.only_doc_ids:
                    continue
                source_pack_of[did] = p.short_name
                emojis_of[did] = p.emojis_by_doc.get(did, [])
                keywords_of[did] = p.keywords_by_doc.get(did, [])
                if p.short_name in locked_packs_set or did in locked_stickers_set or not p.is_owned:
                    locked_by_pack.setdefault(p.short_name, []).append(
                        AssignedStickerItem(
                            doc_id=did,
                            source_pack=p.short_name,
                            reason=f"Locked in {p.title}",
                            confidence=1.0,
                            locked=True,
                        )
                    )
                else:
                    candidate_ids.append(did)

        candidate_ids = list(dict.fromkeys(candidate_ids))
        all_involved = list(dict.fromkeys([*candidate_ids, *[s.doc_id for lst in locked_by_pack.values() for s in lst]]))
        analyses = analysis_service.analyze_batch(all_involved, run_ocr=True)

        # Compile rules for natural_language mode
        active_rules = list(req.rules)
        if req.mode == "natural_language" and req.prompt.strip():
            if req.use_groq and groq_service.is_configured:
                try:
                    sys_prompt = (
                        "You are Peel's sticker organization compiler. Convert the user's request into a JSON object "
                        'with key "rules": list of {name, target_pack_short_name (or null), priority (int), logic ("AND"|"OR"), '
                        'conditions: [{field, operator, value, negate}]}. '
                        'Allowed fields: background_type (transparent|white|dark|colored), has_text (bool), '
                        'visual_style (photo_meme|anime|manga_bw|illustration|text_card|cursed_absurd), '
                        'emotion (laugh|love|shock|cool|angry|sad|think|neutral), subject_tag (cat|dog|animal|anime|cursed|wholesome|gaming|arabic_meme|reaction), '
                        'text_language (en|fr|ar), keyword_contains (str). Output valid JSON only.'
                    )
                    res = await groq_service.complete_json(
                        sys_prompt,
                        {
                            "prompt": req.prompt,
                            "existing_packs": [{"title": p.title, "short_name": p.short_name} for p in req.packs],
                        },
                    )
                    used_groq = True
                    for raw_r in res.get("rules", []):
                        try:
                            active_rules.append(OrganizeRule(**raw_r))
                        except Exception:
                            continue
                except GroqRateLimitError as rl:
                    groq_pause_s = rl.retry_after
                    warnings.append(f"Groq rate limit reached ({rl}). Fell back to local prompt compiler.")
                except Exception as exc:
                    warnings.append(f"Groq prompt compile failed ({exc}). Used local compiler.")
            if not active_rules:
                active_rules = _compile_prompt_locally(req.prompt, req.packs)

        active_rules.sort(key=lambda r: r.priority, reverse=True)

        # Buckets: key -> (title, is_new, existing_short_name, summary, list[AssignedStickerItem])
        buckets: dict[str, dict[str, Any]] = {}
        for slug, locked_items in locked_by_pack.items():
            p = existing_pack_map[slug]
            buckets[f"existing:{slug}"] = {
                "title": p.title,
                "is_new": False,
                "existing_short_name": slug,
                "short_name": slug,
                "summary": "Locked pack / preserved stickers",
                "stickers": list(locked_items),
            }

        assigned_set: set[str] = set()
        review_queue: list[ReviewQueueItem] = []

        # Phase 1: Deterministic Rule Evaluation (rule_based, natural_language, hybrid)
        if req.mode in ("rule_based", "natural_language", "hybrid") and active_rules:
            for rule in active_rules:
                b_key = (
                    f"existing:{rule.target_pack_short_name}"
                    if rule.target_pack_short_name and rule.target_pack_short_name in existing_pack_map
                    else f"new:{rule.id}"
                )
                for did in candidate_ids:
                    if req.exclusive and did in assigned_set:
                        continue
                    an = analyses[did]
                    if _eval_rule(rule, did, an, emojis_of[did], keywords_of[did], source_pack_of[did]):
                        if b_key not in buckets:
                            is_existing = b_key.startswith("existing:")
                            ex_slug = rule.target_pack_short_name if is_existing else None
                            buckets[b_key] = {
                                "title": existing_pack_map[ex_slug].title if ex_slug else rule.name,
                                "is_new": not is_existing,
                                "existing_short_name": ex_slug,
                                "short_name": ex_slug or _slugify_telegram(rule.name, req.naming_prefix),
                                "summary": f"Matched rule: {rule.name}",
                                "stickers": [],
                            }
                        is_copy = (not req.exclusive) and (did in assigned_set)
                        buckets[b_key]["stickers"].append(
                            AssignedStickerItem(
                                doc_id=did,
                                source_pack=source_pack_of[did],
                                reason=f"Matched Rule '{rule.name}' ({rule.logic})",
                                confidence=an.classification_confidence,
                                is_copy=is_copy,
                            )
                        )
                        assigned_set.add(did)

        # Phase 2: AI Cluster Discovery for remaining stickers (ai_discovery, hybrid, or fallback for NL)
        remaining = [d for d in candidate_ids if d not in assigned_set]
        if remaining and req.mode in ("ai_discovery", "hybrid", "natural_language"):
            embs = [analysis_service._embeddings.get(d) for d in remaining]
            dim = next((e.shape[0] for e in embs if e is not None), 0)
            if dim > 0 and len(remaining) >= 2:
                mat = np.stack([e if e is not None else np.zeros(dim, dtype=np.float32) for e in embs], axis=0)
                if req.desired_pack_count:
                    target_k = max(1, min(len(remaining), req.desired_pack_count - len(buckets)))
                else:
                    target_k = max(2, min(10, round(len(remaining) / max(req.min_pack_size, 18))))
                target_k = max(1, min(target_k, len(remaining)))
                if target_k == 1:
                    labels = np.zeros(len(remaining), dtype=int)
                else:
                    labels = cosine_cluster(mat, target_k)
            else:
                labels = np.zeros(len(remaining), dtype=int)

            clusters: dict[int, list[str]] = {}
            for did, lbl in zip(remaining, labels):
                clusters.setdefault(int(lbl), []).append(did)

            # Optional Groq cluster interpretation using ONLY representative samples!
            groq_names: dict[int, tuple[str, str]] = {}
            if req.use_groq and groq_service.is_configured and clusters:
                try:
                    cluster_summaries = []
                    sample_thumbs: list[str] = []
                    for cid, members in sorted(clusters.items()):
                        cover = _pick_centroid_cover(members)
                        if cover and len(sample_thumbs) < 2:
                            sample_thumbs.append(cover)
                        cluster_summaries.append(
                            {
                                "cluster_id": cid,
                                "count": len(members),
                                "top_styles": Counter(analyses[d].visual_style for d in members).most_common(2),
                                "top_bgs": Counter(analyses[d].background_type for d in members).most_common(2),
                                "top_emotions": Counter(analyses[d].emotion for d in members).most_common(2),
                                "top_tags": Counter(t for d in members for t in analyses[d].subject_tags).most_common(4),
                                "sample_texts": [analyses[d].detected_text for d in members if analyses[d].detected_text][:4],
                                "sample_emojis": ["".join(emojis_of[d]) for d in members if emojis_of[d]][:5],
                            }
                        )
                    sys_prompt = (
                        "You name Telegram sticker packs from cluster summaries. Return JSON: "
                        '{"clusters": [{"cluster_id": int, "title": "Short Catchy Pack Title (2-4 words)", "summary": "1-line description"}]}.'
                    )
                    res = await groq_service.complete_json(
                        sys_prompt, {"clusters": cluster_summaries}, sample_doc_ids=sample_thumbs
                    )
                    used_groq = True
                    for item in res.get("clusters", []):
                        cid = int(item.get("cluster_id", -1))
                        if cid in clusters and item.get("title"):
                            groq_names[cid] = (str(item["title"])[:48], str(item.get("summary", ""))[:120])
                except GroqRateLimitError as rl:
                    groq_pause_s = rl.retry_after
                    warnings.append(f"Groq rate limit paused cluster naming ({rl}). Used local cluster names.")
                except Exception as exc:
                    warnings.append(f"Groq cluster naming skipped ({exc}). Used local names.")

            for cid, members in sorted(clusters.items(), key=lambda kv: len(kv[1]), reverse=True):
                title, summary = groq_names.get(cid) or _name_cluster_locally(members, analyses, cid)
                b_key = f"cluster:{cid}"
                pack_items: list[AssignedStickerItem] = []
                for did in members:
                    an = analyses[did]
                    if an.classification_confidence < req.confidence_threshold:
                        review_queue.append(
                            ReviewQueueItem(
                                doc_id=did,
                                source_pack=source_pack_of[did],
                                reason=f"Low classification confidence ({int(an.classification_confidence * 100)}% < {int(req.confidence_threshold * 100)}%)",
                                confidence=an.classification_confidence,
                                suggested_pack_id=b_key,
                            )
                        )
                    else:
                        pack_items.append(
                            AssignedStickerItem(
                                doc_id=did,
                                source_pack=source_pack_of[did],
                                reason=f"Cluster '{title}' ({an.visual_style}, {an.background_type} bg)",
                                confidence=an.classification_confidence,
                            )
                        )
                        assigned_set.add(did)

                if pack_items:
                    buckets[b_key] = {
                        "title": title,
                        "is_new": True,
                        "existing_short_name": None,
                        "short_name": _slugify_telegram(title, req.naming_prefix),
                        "summary": summary,
                        "stickers": pack_items,
                    }

        # Any stickers still unassigned in pure rule_based mode -> Review Queue!
        if req.mode == "rule_based":
            for did in candidate_ids:
                if did not in assigned_set:
                    review_queue.append(
                        ReviewQueueItem(
                            doc_id=did,
                            source_pack=source_pack_of[did],
                            reason="Did not match any configured rule",
                            confidence=analyses[did].classification_confidence,
                            suggested_pack_id=None,
                        )
                    )

        # Phase 3: Overflow Splitting (respect max_pack_size <= 120!) & Unique Slug Deduplication
        proposed: list[ProposedPack] = []
        used_slugs: set[str] = set()

        for b_key, b in buckets.items():
            items: list[AssignedStickerItem] = b["stickers"]
            if not items:
                continue
            chunks = [items[i : i + max_cap] for i in range(0, len(items), max_cap)]
            for idx, chunk in enumerate(chunks):
                is_overflow = idx > 0
                title = f"{b['title']} Pt. {idx + 1}" if len(chunks) > 1 else b["title"]
                is_new = b["is_new"] or is_overflow
                base_slug = b["short_name"] if not is_overflow else _slugify_telegram(title, req.naming_prefix)
                slug = base_slug
                suffix = 2
                while slug.lower() in used_slugs:
                    slug = f"{base_slug[:55]}_{suffix}"
                    suffix += 1
                used_slugs.add(slug.lower())

                proposed.append(
                    ProposedPack(
                        pack_id=f"{b_key}_p{idx + 1}" if len(chunks) > 1 else b_key,
                        is_new=is_new,
                        existing_short_name=None if is_new else b["existing_short_name"],
                        title=title,
                        short_name=slug,
                        category_summary=b["summary"],
                        cover_doc_id=_pick_centroid_cover([x.doc_id for x in chunk]),
                        overflow_split_from=b["title"] if is_overflow else None,
                        stickers=chunk,
                    )
                )

        # Phase 4: Before/After Diff Summary
        unchanged = 0
        moved = 0
        copied = 0
        locked_cnt = 0
        for pp in proposed:
            for st in pp.stickers:
                if st.locked:
                    locked_cnt += 1
                    unchanged += 1
                elif st.is_copy:
                    copied += 1
                elif not pp.is_new and pp.existing_short_name == st.source_pack:
                    unchanged += 1
                else:
                    moved += 1

        summary = BeforeAfterSummary(
            total_stickers=len(all_involved),
            unchanged=unchanged,
            moved=moved,
            copied=copied,
            locked=locked_cnt,
            review_queue_count=len(review_queue),
            new_packs_count=sum(1 for p in proposed if p.is_new),
            existing_packs_touched=sum(1 for p in proposed if not p.is_new),
        )

        return AutoOrganizeResponse(
            status="paused_rate_limit" if groq_pause_s is not None else "completed",
            mode=req.mode,
            proposed_packs=proposed,
            review_queue=review_queue,
            summary=summary,
            warnings=warnings,
            used_groq=used_groq,
            groq_pause_seconds=groq_pause_s,
            compiled_rules=active_rules,
        )


organize_service: OrganizeService = PerUser(OrganizeService)  # type: ignore[assignment]
