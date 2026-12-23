"""Benchmark Peel v2 Analysis & verify Auto-Organize edge cases on the real cached sticker collection."""

from __future__ import annotations

import asyncio
import json
import sys
import time
from collections import Counter
from pathlib import Path

import psutil

sys.path.insert(0, str(Path(__file__).resolve().parent))

from app.analysis_service import analysis_service
from app.groq_service import GroqRateLimitError, groq_service
from app.organize_service import (
    AutoOrganizeRequest,
    OrganizePackInput,
    OrganizeRule,
    RuleCondition,
    organize_service,
)
from app.studio_state_service import studio_state_service
from app.telegram_service import MEDIA_CACHE_DIR


async def main() -> None:
    proc = psutil.Process()
    ram_before_mb = proc.memory_info().rss / (1024 * 1024)

    # Collect real cached stickers from Mohaned's collection
    cached_ids = sorted({p.stem for p in MEDIA_CACHE_DIR.iterdir() if p.is_file()})
    sample_ids = cached_ids[:240]  # Benchmark on 240 real stickers (2 full packs)
    print(f"=== PEEL BENCHMARK ON {len(sample_ids)} REAL STICKERS (of {len(cached_ids)} cached) ===")

    t0 = time.perf_counter()
    analyses = analysis_service.analyze_batch(sample_ids, run_ocr=True)
    elapsed_cold = time.perf_counter() - t0
    ram_after_mb = proc.memory_info().rss / (1024 * 1024)

    t1 = time.perf_counter()
    _ = analysis_service.analyze_batch(sample_ids, run_ocr=True)
    elapsed_warm = time.perf_counter() - t1

    bgs = Counter(a.background_type for a in analyses.values())
    styles = Counter(a.visual_style for a in analyses.values())
    emos = Counter(a.emotion for a in analyses.values())
    langs = Counter(l for a in analyses.values() for l in a.text_languages)
    has_text_cnt = sum(1 for a in analyses.values() if a.has_text)
    avg_conf = sum(a.classification_confidence for a in analyses.values()) / max(len(analyses), 1)

    print(f"Cold/Upgrade Analysis Runtime: {elapsed_cold:.2f}s ({len(sample_ids) / max(elapsed_cold, 0.01):.1f} stickers/sec)")
    print(f"Warm Cache Read Runtime:       {elapsed_warm * 1000:.1f}ms")
    print(f"RAM Usage:                     {ram_before_mb:.1f} MB -> {ram_after_mb:.1f} MB (delta +{ram_after_mb - ram_before_mb:.1f} MB) | VRAM: 0 MB (CPU-only)")
    print(f"Groq Usage (local mode):       requests={groq_service.requests_used}, tokens={groq_service.prompt_tokens_used + groq_service.completion_tokens_used}")
    print(f"Backgrounds:                   {dict(bgs)}")
    print(f"Visual Styles:                 {dict(styles)}")
    print(f"Emotions:                      {dict(emos)}")
    print(f"Text Detected:                 {has_text_cnt}/{len(sample_ids)} | Languages: {dict(langs)}")
    print(f"Mean Classification Conf:      {avg_conf:.3f}")

    # Build 2 mock packs from the 240 real stickers for edge-case verification
    pack_a = OrganizePackInput(short_name="PackA", title="Pack A", is_owned=True, doc_ids=sample_ids[:120])
    pack_b = OrganizePackInput(short_name="PackB", title="Pack B", is_owned=True, doc_ids=sample_ids[120:240])

    print("\n=== EDGE-CASE VERIFICATION SUITE ===")

    # Test 1: Conflicting rules (Priority + AND/OR/NOT)
    r_high = OrganizeRule(
        name="HighPrioWhite",
        priority=100,
        logic="AND",
        conditions=[RuleCondition(field="background_type", operator="eq", value="white", negate=False)],
    )
    r_low = OrganizeRule(
        name="LowPrioAllText",
        priority=10,
        logic="OR",
        conditions=[
            RuleCondition(field="has_text", operator="eq", value=True, negate=False),
            RuleCondition(field="background_type", operator="eq", value="white", negate=False),
        ],
    )
    res1 = await organize_service.organize(
        AutoOrganizeRequest(mode="rule_based", packs=[pack_a, pack_b], rules=[r_low, r_high], exclusive=True)
    )
    high_ids = {s.doc_id for p in res1.proposed_packs if "HighPrioWhite" in p.title for s in p.stickers}
    low_ids = {s.doc_id for p in res1.proposed_packs if "LowPrioAllText" in p.title for s in p.stickers}
    assert len(high_ids & low_ids) == 0, "Exclusive conflicting rules overlapped!"
    print(f"[PASS] 1. Conflicting rules & priority: high={len(high_ids)}, low={len(low_ids)}, overlap=0, review_queue={len(res1.review_queue)}")

    # Test 2: Overlapping categories (exclusive=False)
    res2 = await organize_service.organize(
        AutoOrganizeRequest(mode="rule_based", packs=[pack_a, pack_b], rules=[r_low, r_high], exclusive=False)
    )
    assert res2.summary.copied > 0 or len(high_ids) == 0
    print(f"[PASS] 2. Overlapping categories (exclusive=False): copies={res2.summary.copied}")

    # Test 3: Uncertain classifications -> Review Queue
    res3 = await organize_service.organize(
        AutoOrganizeRequest(mode="ai_discovery", packs=[pack_a, pack_b], desired_pack_count=4, confidence_threshold=0.82)
    )
    assert len(res3.review_queue) > 0, "Expected uncertain stickers routed to review_queue!"
    print(f"[PASS] 3. Uncertain classifications -> Review Queue: {len(res3.review_queue)} stickers queued")

    # Test 4: Overflow splitting (max_pack_size=50 on 240 stickers)
    res4 = await organize_service.organize(
        AutoOrganizeRequest(mode="ai_discovery", packs=[pack_a, pack_b], desired_pack_count=2, max_pack_size=50, confidence_threshold=0.0)
    )
    assert all(len(p.stickers) <= 50 for p in res4.proposed_packs), "Overflow split exceeded max_pack_size!"
    split_packs = [p.title for p in res4.proposed_packs if p.overflow_split_from]
    print(f"[PASS] 4. Overflow splitting (max=50): {len(res4.proposed_packs)} packs, max_len={max(len(p.stickers) for p in res4.proposed_packs)}, splits={len(split_packs)}")

    # Test 5: Locked pack preservation
    res5 = await organize_service.organize(
        AutoOrganizeRequest(mode="ai_discovery", packs=[pack_a, pack_b], locked_packs=["PackB"], desired_pack_count=4, confidence_threshold=0.0)
    )
    locked_b = next(p for p in res5.proposed_packs if p.existing_short_name == "PackB")
    assert len(locked_b.stickers) == 120 and all(s.locked for s in locked_b.stickers), "Locked pack was modified!"
    print(f"[PASS] 5. Locked pack preservation: PackB kept {len(locked_b.stickers)}/120 locked stickers untouched")

    # Test 6: Natural-language local prompt compilation
    res6 = await organize_service.organize(
        AutoOrganizeRequest(
            mode="natural_language",
            packs=[pack_a, pack_b],
            prompt="Put white background stickers in PackA and anime stickers with no text in a new pack.",
            use_groq=False,
        )
    )
    assert len(res6.compiled_rules) >= 2, f"Expected >=2 compiled rules, got {len(res6.compiled_rules)}"
    print(f"[PASS] 6. Local Natural-Language compiler: compiled {len(res6.compiled_rules)} rules -> {[r.name for r in res6.compiled_rules]}")

    # Test 7: User classification correction persistence
    test_id = sample_ids[0]
    studio_state_service.save_analysis_override(test_id, {"emotion": "cool", "visual_style": "anime"})
    re_an = analysis_service.analyze_batch([test_id])[test_id]
    assert re_an.emotion == "cool" and re_an.visual_style == "anime" and re_an.user_corrected
    # Clean up test override
    studio_state_service._state.analysis_overrides.pop(test_id, None)
    studio_state_service._save()
    print("[PASS] 7. User classification correction persistence verified & cleaned up")

    # Test 8: Simulated Groq 429 rate-limit pause graceful fallback
    orig_complete = groq_service.complete_json
    orig_key = groq_service._api_key
    groq_service._api_key = "gsk_simulated_test_key"

    async def _raise_429(*args, **kwargs):
        raise GroqRateLimitError("Simulated 429 rate limit", retry_after=22.0)

    groq_service.complete_json = _raise_429  # type: ignore[method-assign]
    try:
        res8 = await organize_service.organize(
            AutoOrganizeRequest(mode="ai_discovery", packs=[pack_a], desired_pack_count=3, use_groq=True, confidence_threshold=0.0)
        )
        assert res8.status == "paused_rate_limit" and res8.groq_pause_seconds == 22.0
        print(f"[PASS] 8. Groq rate-limit graceful pause & local fallback: status={res8.status}, retry_after={res8.groq_pause_seconds}s")
    finally:
        groq_service.complete_json = orig_complete  # type: ignore[method-assign]
        groq_service._api_key = orig_key

    print("\nALL 8 EDGE-CASE TESTS PASSED!")


if __name__ == "__main__":
    asyncio.run(main())
