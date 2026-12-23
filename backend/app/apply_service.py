from __future__ import annotations

import asyncio
import bisect
import json
import uuid
from datetime import datetime
from typing import Any

from telethon import errors, functions, types, utils

from .models import (
    ApplyJobStatus,
    ApplyPlanRequest,
    ApplyPlanResponse,
    PlannedMetadataUpdate,
    PlannedPackReorder,
    PlannedTransfer,
)
from .telegram_service import BACKUPS_DIR, telegram_manager


def compute_lis_moves(current: list[str], desired: list[str]) -> list[tuple[str, int, list[str]]]:
    """Compute minimum ChangeStickerPositionRequest moves using Longest Increasing Subsequence."""
    if current == desired or len(current) <= 1:
        return []
    positions = {doc_id: i for i, doc_id in enumerate(desired)}
    tails: list[int] = []
    tail_indices: list[int] = []
    parents = [-1] * len(current)

    for i, doc_id in enumerate(current):
        value = positions[doc_id]
        k = bisect.bisect_left(tails, value)
        if k == len(tails):
            tails.append(value)
            tail_indices.append(i)
        else:
            tails[k] = value
            tail_indices[k] = i
        if k:
            parents[i] = tail_indices[k - 1]

    keep: list[str] = []
    index = tail_indices[-1]
    while index >= 0:
        keep.append(current[index])
        index = parents[index]
    keep.reverse()

    anchors: list[str | None] = [None, *keep, None]
    planned_moves: list[tuple[str, int, list[str]]] = []
    simulated = current[:]

    for gap in range(len(anchors) - 2, -1, -1):
        left, right = anchors[gap], anchors[gap + 1]
        lo = positions[left] + 1 if left is not None else 0
        hi = positions[right] if right is not None else len(desired)
        anchor = right
        for doc_id in reversed(desired[lo:hi]):
            simulated.remove(doc_id)
            target = simulated.index(anchor) if anchor is not None else len(simulated)
            simulated.insert(target, doc_id)
            planned_moves.append((doc_id, target, simulated[:]))
            anchor = doc_id

    return planned_moves


def _norm_emojis(emojis: list[str]) -> set[str]:
    return {e.replace("\ufe0f", "").strip() for e in emojis if e.strip()}


def _norm_keywords(keywords: list[str]) -> list[str]:
    return [k.strip().casefold() for k in keywords if k.strip()]


class ApplyService:
    def __init__(self) -> None:
        self.jobs: dict[str, ApplyJobStatus] = {}

    async def build_plan(self, req: ApplyPlanRequest) -> ApplyPlanResponse:
        slugs = [p.short_name for p in req.packs]
        if req.buffer_pack_short_name and req.buffer_pack_short_name not in slugs:
            slugs.append(req.buffer_pack_short_name)

        live_sets = await telegram_manager.fetch_live_sets(slugs)

        blockers: list[str] = []
        warnings: list[str] = []

        # Map live doc_id -> (pack_slug, emojis, keywords)
        live_owner: dict[str, str] = {}
        live_meta: dict[str, tuple[list[str], list[str]]] = {}
        live_orders: dict[str, list[str]] = {}

        for slug, ss in live_sets.items():
            if not getattr(ss.set, "creator", True):
                blockers.append(f"You are not the owner of pack '{slug}'.")
            docs = ss.documents
            live_orders[slug] = [str(d.id) for d in docs]
            emoji_map: dict[int, list[str]] = {d.id: [] for d in docs}
            for pe in ss.packs:
                for did in pe.documents:
                    if did in emoji_map and pe.emoticon not in emoji_map[did]:
                        emoji_map[did].append(pe.emoticon)
            kw_map = {k.document_id: list(k.keyword) for k in ss.keywords}
            for d in docs:
                sid = str(d.id)
                live_owner[sid] = slug
                live_meta[sid] = (emoji_map.get(d.id, []), kw_map.get(d.id, []))

        # Validate desired state
        seen_desired: set[str] = set()
        transfers: list[PlannedTransfer] = []
        metadata_updates: list[PlannedMetadataUpdate] = []
        removals: list[dict[str, str]] = []

        for p in req.packs:
            if len(p.stickers) > 120:
                blockers.append(
                    f"Pack '{p.short_name}' has {len(p.stickers)} stickers (Telegram max is 120)."
                )
            for st in p.stickers:
                if st.doc_id in seen_desired:
                    blockers.append(f"Sticker {st.doc_id} appears twice in desired state.")
                seen_desired.add(st.doc_id)
                src = live_owner.get(st.doc_id)
                if src is None:
                    blockers.append(f"Sticker {st.doc_id} was not found in live Telegram packs.")
                    continue
                if src != p.short_name:
                    transfers.append(
                        PlannedTransfer(doc_id=st.doc_id, source_pack=src, target_pack=p.short_name)
                    )
                old_emojis, old_kws = live_meta[st.doc_id]
                if _norm_emojis(st.emojis) != _norm_emojis(old_emojis) or _norm_keywords(st.keywords) != _norm_keywords(old_kws):
                    metadata_updates.append(
                        PlannedMetadataUpdate(
                            doc_id=st.doc_id,
                            pack_short_name=p.short_name,
                            emojis=st.emojis or old_emojis or ["😀"],
                            keywords=st.keywords,
                        )
                    )

        # Removals: explicitly removed OR omitted from desired packs
        managed_slugs = {p.short_name for p in req.packs}
        for sid, src_slug in live_owner.items():
            if src_slug in managed_slugs and sid not in seen_desired:
                removals.append({"doc_id": sid, "pack_short_name": src_slug})

        # Simulate capacity & check if a buffer slot is needed for full-pack swaps
        sim_counts = {slug: len(live_orders[slug]) for slug in managed_slugs}
        for r in removals:
            sim_counts[r["pack_short_name"]] -= 1

        pending_t = list(transfers)
        progressed = True
        while pending_t and progressed:
            progressed = False
            for t in list(pending_t):
                if sim_counts[t.target_pack] < 120:
                    sim_counts[t.target_pack] += 1
                    sim_counts[t.source_pack] -= 1
                    pending_t.remove(t)
                    progressed = True

        needs_buffer = len(pending_t) > 0
        suggested_buffer: str | None = None
        if needs_buffer:
            # Check if any loaded pack or specified buffer pack has a free slot
            if req.buffer_pack_short_name and len(live_orders.get(req.buffer_pack_short_name, [])) < 120:
                suggested_buffer = req.buffer_pack_short_name
            else:
                for slug, cnt in sim_counts.items():
                    if cnt < 120:
                        suggested_buffer = slug
                        break
            if not suggested_buffer:
                # Check all owned packs for a free slot
                owned = await telegram_manager.list_owned_packs()
                for op in owned:
                    if op.count < 120 and not op.is_emojis:
                        suggested_buffer = op.short_name
                        break
            if suggested_buffer:
                warnings.append(
                    f"Full-pack swap detected (120/120). Will temporarily stage 1 sticker via '{suggested_buffer}'."
                )
            else:
                blockers.append(
                    "All packs involved in swaps are at 120/120 capacity and no other owned pack has a free slot. "
                    "Remove 1 sticker or create a spare pack to unlock full-pack swaps."
                )

        # Estimate LIS reorder moves per pack (assuming transferred stickers arrive at end of target pack)
        reorders: list[PlannedPackReorder] = []
        for p in req.packs:
            live_list = [d for d in live_orders[p.short_name] if d in seen_desired]
            # Remove outgoing transfers, append incoming transfers
            outgoing = {t.doc_id for t in transfers if t.source_pack == p.short_name}
            incoming = [t.doc_id for t in transfers if t.target_pack == p.short_name]
            after_transfer = [d for d in live_list if d not in outgoing] + incoming
            desired_ids = [s.doc_id for s in p.stickers]
            if len(after_transfer) == len(desired_ids) and set(after_transfer) == set(desired_ids):
                moves = compute_lis_moves(after_transfer, desired_ids)
                if moves:
                    reorders.append(
                        PlannedPackReorder(
                            short_name=p.short_name,
                            move_count=len(moves),
                            total_stickers=len(desired_ids),
                        )
                    )

        total_ops = (
            len(removals)
            + len(transfers)
            + sum(r.move_count for r in reorders)
            + len(metadata_updates)
        )

        return ApplyPlanResponse(
            can_apply=len(blockers) == 0,
            blockers=blockers,
            warnings=warnings,
            transfers=transfers,
            reorders=reorders,
            metadata_updates=metadata_updates,
            removals=removals,
            needs_buffer_slot=needs_buffer,
            suggested_buffer_pack=suggested_buffer,
            total_operations=total_ops,
        )

    async def start_apply_job(self, req: ApplyPlanRequest) -> ApplyJobStatus:
        plan = await self.build_plan(req)
        if not plan.can_apply:
            raise ValueError("; ".join(plan.blockers))

        job_id = str(uuid.uuid4())[:8]
        job = ApplyJobStatus(
            job_id=job_id,
            status="pending",
            phase="starting",
            progress=0.0,
            completed_ops=0,
            total_ops=max(plan.total_operations, 1),
            logs=["Apply job queued."],
        )
        self.jobs[job_id] = job
        asyncio.create_task(self._run_job(job_id, req, plan))
        return job

    def get_job(self, job_id: str) -> ApplyJobStatus | None:
        return self.jobs.get(job_id)

    async def _run_job(self, job_id: str, req: ApplyPlanRequest, plan: ApplyPlanResponse) -> None:
        job = self.jobs[job_id]
        job.status = "running"

        def log(msg: str) -> None:
            job.logs.append(f"[{datetime.now().strftime('%H:%M:%S')}] {msg}")
            if len(job.logs) > 300:
                job.logs = job.logs[-300:]

        def tick(n: int = 1) -> None:
            job.completed_ops += n
            job.progress = min(99.0, round((job.completed_ops / max(job.total_ops, 1)) * 100.0, 1))

        try:
            async with telegram_manager.lock:
                client = await telegram_manager._require_client_unlocked()
                slugs = [p.short_name for p in req.packs]
                buffer_slug = req.buffer_pack_short_name or plan.suggested_buffer_pack
                if buffer_slug and buffer_slug not in slugs:
                    slugs.append(buffer_slug)

                # 1. Fetch fresh live sets & write local backup manifest
                job.phase = "backup"
                log(f"Fetching fresh live state for {len(slugs)} pack(s)...")
                sets: dict[str, types.messages.StickerSet] = {}
                for slug in slugs:
                    sets[slug] = await client(
                        functions.messages.GetStickerSetRequest(types.InputStickerSetShortName(slug), 0)
                    )

                ts = datetime.now().strftime("%Y%m%d_%H%M%S")
                backup_file = BACKUPS_DIR / f"backup_{ts}_{job_id}.json"
                backup_payload = {
                    "timestamp": ts,
                    "packs": {
                        slug: [
                            {
                                "doc_id": str(d.id),
                                "emojis": [pe.emoticon for pe in ss.packs if d.id in pe.documents],
                                "keywords": next((list(k.keyword) for k in ss.keywords if k.document_id == d.id), []),
                            }
                            for d in ss.documents
                        ]
                        for slug, ss in sets.items()
                    },
                }
                backup_file.write_text(json.dumps(backup_payload, ensure_ascii=False, indent=2), encoding="utf-8")
                job.backup_path = str(backup_file)
                log(f"Saved pre-apply backup manifest to {backup_file.name}")

                # Track logical_id (original doc_id) -> {pack, doc_id}
                mapping: dict[str, dict[str, str]] = {}
                for slug, ss in sets.items():
                    for d in ss.documents:
                        sid = str(d.id)
                        mapping[sid] = {"pack": slug, "doc_id": sid}

                def live_docs(slug: str) -> dict[str, types.Document]:
                    return {str(d.id): d for d in sets[slug].documents}

                async def move_sticker_safe(logical_id: str, target_slug: str, override_emojis: list[str] | None = None, override_kws: list[str] | None = None) -> None:
                    src_slug = mapping[logical_id]["pack"]
                    old_id = mapping[logical_id]["doc_id"]
                    if src_slug == target_slug:
                        return
                    doc = live_docs(src_slug)[old_id]
                    src_emojis = [pe.emoticon for pe in sets[src_slug].packs if doc.id in pe.documents]
                    src_kws = next((list(k.keyword) for k in sets[src_slug].keywords if k.document_id == doc.id), [])
                    use_emojis = override_emojis if override_emojis else (src_emojis or ["😀"])
                    use_kws = override_kws if override_kws is not None else src_kws
                    emoji_str = "".join(use_emojis)
                    kw_str = ",".join(use_kws)

                    target_before = set(live_docs(target_slug).keys())
                    item = types.InputStickerSetItem(
                        utils.get_input_document(doc),
                        emoji_str,
                        keywords=kw_str,
                    )

                    result = None
                    for attempt in range(1, 11):
                        try:
                            result = await client(
                                functions.stickers.AddStickerToSetRequest(
                                    types.InputStickerSetShortName(target_slug),
                                    item,
                                )
                            )
                            break
                        except errors.StickersTooMuchError:
                            if attempt == 10:
                                raise
                            log(f"Waiting for Telegram to release slot in {target_slug} (attempt {attempt})...")
                            await asyncio.sleep(min(4 * attempt, 25))
                            sets[target_slug] = await client(
                                functions.messages.GetStickerSetRequest(types.InputStickerSetShortName(target_slug), 0)
                            )
                            target_before = set(live_docs(target_slug).keys())

                    assert result is not None
                    new_ids = {str(d.id) for d in result.documents} - target_before
                    if len(new_ids) != 1:
                        raise RuntimeError(f"Unexpected add result moving {logical_id} -> {target_slug}")
                    new_id = new_ids.pop()
                    sets[target_slug] = result

                    # Remove old sticker from source pack
                    sets[src_slug] = await client(
                        functions.stickers.RemoveStickerFromSetRequest(utils.get_input_document(doc))
                    )
                    mapping[logical_id] = {"pack": target_slug, "doc_id": new_id}

                # 2. Execute Removals first (frees up slots!)
                if plan.removals:
                    job.phase = "removals"
                    log(f"Removing {len(plan.removals)} sticker(s)...")
                    for rem in plan.removals:
                        sid = rem["doc_id"]
                        slug = mapping[sid]["pack"]
                        doc = live_docs(slug).get(mapping[sid]["doc_id"])
                        if doc is not None:
                            sets[slug] = await client(
                                functions.stickers.RemoveStickerFromSetRequest(utils.get_input_document(doc))
                            )
                            del mapping[sid]
                        tick()

                # 3. Execute Cross-Pack Transfers (with buffer-pack deadlock breaker!)
                desired_pack_of: dict[str, str] = {}
                desired_meta_of: dict[str, tuple[list[str], list[str]]] = {}
                for p in req.packs:
                    for st in p.stickers:
                        desired_pack_of[st.doc_id] = p.short_name
                        desired_meta_of[st.doc_id] = (st.emojis, st.keywords)

                if plan.transfers:
                    job.phase = "transfers"
                    log(f"Transferring {len(plan.transfers)} sticker(s) across packs...")
                    buffered_id: str | None = None
                    while True:
                        wrong = [
                            lid for lid, dest in desired_pack_of.items()
                            if mapping[lid]["pack"] != dest
                        ]
                        if not wrong:
                            break
                        free = {slug: 120 - len(sets[slug].documents) for slug in sets}
                        possible = [lid for lid in wrong if free[desired_pack_of[lid]] > 0]
                        if possible:
                            lid = possible[0]
                            dest = desired_pack_of[lid]
                            em, kw = desired_meta_of[lid]
                            await move_sticker_safe(lid, dest, em or None, kw)
                            if lid == buffered_id:
                                buffered_id = None
                            tick()
                        else:
                            # Deadlock: all target packs are at 120/120 — stage one sticker into buffer pack
                            if not buffer_slug or free.get(buffer_slug, 0) <= 0:
                                raise RuntimeError("Transfer deadlock: no free slot available in any buffer pack.")
                            victim = wrong[0]
                            log(f"Staging 1 sticker via buffer pack '{buffer_slug}' to break 120/120 cycle...")
                            await move_sticker_safe(victim, buffer_slug)
                            buffered_id = victim

                # 4. Execute LIS-minimal Reorders
                job.phase = "reordering"
                total_reorder_moves = 0
                for p in req.packs:
                    desired_live_ids = [mapping[st.doc_id]["doc_id"] for st in p.stickers]
                    current_live_ids = [str(d.id) for d in sets[p.short_name].documents]
                    if current_live_ids == desired_live_ids:
                        continue
                    moves = compute_lis_moves(current_live_ids, desired_live_ids)
                    log(f"Reordering '{p.short_name}': {len(moves)} minimal move(s)...")
                    for live_id, target_idx, expected_order in moves:
                        doc = live_docs(p.short_name)[live_id]
                        sets[p.short_name] = await client(
                            functions.stickers.ChangeStickerPositionRequest(
                                utils.get_input_document(doc),
                                target_idx,
                            )
                        )
                        total_reorder_moves += 1
                        tick()

                # 5. Execute Metadata Updates (emojis / keywords)
                if plan.metadata_updates:
                    job.phase = "metadata"
                    log(f"Updating metadata on {len(plan.metadata_updates)} sticker(s)...")
                    for mu in plan.metadata_updates:
                        if mu.doc_id not in mapping:
                            continue
                        pack_slug = mapping[mu.doc_id]["pack"]
                        live_id = mapping[mu.doc_id]["doc_id"]
                        doc = live_docs(pack_slug).get(live_id)
                        if doc is None:
                            continue
                        emoji_str = "".join(mu.emojis) or "😀"
                        kw_str = ",".join(mu.keywords)
                        sets[pack_slug] = await client(
                            functions.stickers.ChangeStickerRequest(
                                utils.get_input_document(doc),
                                emoji=emoji_str,
                                keywords=kw_str,
                            )
                        )
                        tick()

                # 6. Final verification
                job.phase = "verifying"
                log("Verifying final live pack state with Telegram...")
                for p in req.packs:
                    fresh = await client(
                        functions.messages.GetStickerSetRequest(types.InputStickerSetShortName(p.short_name), 0)
                    )
                    telegram_manager._live_sets_cache[p.short_name] = fresh
                    expected = [mapping[st.doc_id]["doc_id"] for st in p.stickers]
                    actual = [str(d.id) for d in fresh.documents]
                    if actual != expected:
                        raise RuntimeError(f"Final order verification mismatch in '{p.short_name}'.")

                job.phase = "done"
                job.progress = 100.0
                job.status = "completed"
                job.result_summary = {
                    "transfers": len(plan.transfers),
                    "reorder_moves": total_reorder_moves,
                    "metadata_updates": len(plan.metadata_updates),
                    "removals": len(plan.removals),
                    "backup_path": job.backup_path,
                }
                log("All changes applied and verified on Telegram!")

        except Exception as exc:
            job.status = "failed"
            job.error = str(exc)
            log(f"ERROR: {exc}")


apply_service = ApplyService()
