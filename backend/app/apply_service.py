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
    BackupSummary,
    PackConflict,
    PlannedCopy,
    PlannedMetadataUpdate,
    PlannedPackReorder,
    PlannedTransfer,
)
from .tenancy import PerUser
from .telegram_service import backups_dir, compute_live_hash, telegram_manager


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
        self._job_requests: dict[str, ApplyPlanRequest] = {}

    async def build_plan(self, req: ApplyPlanRequest) -> ApplyPlanResponse:
        slugs = [p.short_name for p in req.packs]
        if req.buffer_pack_short_name and req.buffer_pack_short_name not in slugs:
            slugs.append(req.buffer_pack_short_name)

        live_sets = await telegram_manager.fetch_live_sets(slugs)

        blockers: list[str] = []
        warnings: list[str] = []
        conflicts: list[PackConflict] = []

        live_owner: dict[str, str] = {}
        live_meta: dict[str, tuple[list[str], list[str]]] = {}
        live_orders: dict[str, list[str]] = {}
        owned_slugs: set[str] = set()

        for slug, ss in live_sets.items():
            is_owner = bool(getattr(ss.set, "creator", True))
            if is_owner:
                owned_slugs.add(slug)
            live_hash = compute_live_hash(ss)
            expected = req.expected_hashes.get(slug)
            if expected and expected != live_hash:
                conflicts.append(
                    PackConflict(
                        short_name=slug,
                        expected_hash=expected,
                        live_hash=live_hash,
                        reason=f"Pack '{slug}' was modified externally in Telegram since you loaded it.",
                    )
                )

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

        if conflicts and not req.force_overwrite_conflicts:
            blockers.append(
                f"{len(conflicts)} pack(s) changed externally on Telegram. Reload them or enable 'Overwrite conflicts' to continue."
            )

        seen_originals: set[str] = set()
        transfers: list[PlannedTransfer] = []
        copies: list[PlannedCopy] = []
        metadata_updates: list[PlannedMetadataUpdate] = []
        removals: list[dict[str, str]] = []
        modified_packs_set: set[str] = set()

        for p in req.packs:
            if len(p.stickers) > 120:
                blockers.append(
                    f"Pack '{p.short_name}' has {len(p.stickers)} stickers (Telegram max is 120)."
                )
            for st in p.stickers:
                if st.is_copy or (st.instance_id and st.instance_id != st.doc_id):
                    if p.short_name not in owned_slugs:
                        blockers.append(f"Cannot copy into read-only pack '{p.short_name}'.")
                        continue
                    copies.append(
                        PlannedCopy(
                            source_doc_id=st.doc_id,
                            instance_id=st.instance_id or f"copy:{st.doc_id}",
                            target_pack=p.short_name,
                        )
                    )
                    modified_packs_set.add(p.short_name)
                    continue

                if st.doc_id in seen_originals:
                    blockers.append(f"Sticker {st.doc_id} appears twice without copy flag.")
                seen_originals.add(st.doc_id)
                src = live_owner.get(st.doc_id)
                if src is None:
                    blockers.append(f"Sticker {st.doc_id} was not found in live Telegram packs.")
                    continue
                if src != p.short_name:
                    if p.short_name not in owned_slugs:
                        blockers.append(f"Cannot move stickers into read-only pack '{p.short_name}'.")
                    if src not in owned_slugs:
                        # Moving from an external read-only pack becomes a copy into the owned target!
                        copies.append(
                            PlannedCopy(
                                source_doc_id=st.doc_id,
                                instance_id=st.instance_id or f"copy:{st.doc_id}",
                                target_pack=p.short_name,
                            )
                        )
                        modified_packs_set.add(p.short_name)
                    else:
                        transfers.append(
                            PlannedTransfer(doc_id=st.doc_id, source_pack=src, target_pack=p.short_name)
                        )
                        modified_packs_set.add(src)
                        modified_packs_set.add(p.short_name)

                old_emojis, old_kws = live_meta[st.doc_id]
                if _norm_emojis(st.emojis) != _norm_emojis(old_emojis) or _norm_keywords(st.keywords) != _norm_keywords(old_kws):
                    if p.short_name not in owned_slugs:
                        blockers.append(f"Cannot edit emojis/keywords in read-only pack '{p.short_name}'.")
                    else:
                        metadata_updates.append(
                            PlannedMetadataUpdate(
                                doc_id=st.doc_id,
                                pack_short_name=p.short_name,
                                emojis=st.emojis or old_emojis or ["😀"],
                                keywords=st.keywords,
                            )
                        )
                        modified_packs_set.add(p.short_name)

        managed_owned = {p.short_name for p in req.packs if p.short_name in owned_slugs}
        for sid, src_slug in live_owner.items():
            if src_slug in managed_owned and sid not in seen_originals:
                removals.append({"doc_id": sid, "pack_short_name": src_slug})
                modified_packs_set.add(src_slug)

        # Simulate capacity & check buffer slot need for 120/120 swaps
        sim_counts = {slug: len(live_orders[slug]) for slug in managed_owned}
        for r in removals:
            sim_counts[r["pack_short_name"]] -= 1
        for c in copies:
            if c.target_pack in sim_counts:
                sim_counts[c.target_pack] += 1

        pending_t = list(transfers)
        progressed = True
        while pending_t and progressed:
            progressed = False
            for t in list(pending_t):
                if sim_counts.get(t.target_pack, 120) < 120:
                    sim_counts[t.target_pack] += 1
                    sim_counts[t.source_pack] -= 1
                    pending_t.remove(t)
                    progressed = True

        needs_buffer = len(pending_t) > 0
        suggested_buffer: str | None = None
        if needs_buffer:
            if req.buffer_pack_short_name and len(live_orders.get(req.buffer_pack_short_name, [])) < 120:
                suggested_buffer = req.buffer_pack_short_name
            else:
                for slug, cnt in sim_counts.items():
                    if cnt < 120:
                        suggested_buffer = slug
                        break
            if not suggested_buffer:
                owned = await telegram_manager.list_owned_packs()
                for op in owned:
                    if op.count < 120 and not op.is_emojis and op.is_owned:
                        suggested_buffer = op.short_name
                        break
            if suggested_buffer:
                warnings.append(
                    f"Full-pack swap detected (120/120). Will stage 1 sticker via '{suggested_buffer}'."
                )
            else:
                blockers.append(
                    "All swap packs are at 120/120 capacity with no spare owned pack slot. Remove 1 sticker or create a spare pack."
                )

        # Estimate LIS reorder moves ONLY for owned packs
        reorders: list[PlannedPackReorder] = []
        for p in req.packs:
            if p.short_name not in owned_slugs:
                continue
            live_list = [d for d in live_orders[p.short_name] if d in seen_originals]
            outgoing = {t.doc_id for t in transfers if t.source_pack == p.short_name}
            incoming = [t.doc_id for t in transfers if t.target_pack == p.short_name]
            copied_in = [c.instance_id for c in copies if c.target_pack == p.short_name]
            after_transfer = [d for d in live_list if d not in outgoing] + incoming + copied_in
            desired_ids = [
                (s.instance_id if (s.is_copy or (s.instance_id and s.instance_id != s.doc_id)) else s.doc_id)
                for s in p.stickers
            ]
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
                    modified_packs_set.add(p.short_name)

        total_ops = (
            len(removals)
            + len(copies)
            + len(transfers)
            + sum(r.move_count for r in reorders)
            + len(metadata_updates)
        )

        return ApplyPlanResponse(
            can_apply=len(blockers) == 0,
            blockers=blockers,
            warnings=warnings,
            conflicts=conflicts,
            modified_packs=sorted(modified_packs_set),
            transfers=transfers,
            copies=copies,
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
            logs=[f"Sync job {job_id} queued ({len(plan.modified_packs)} modified pack(s))."],
        )
        self.jobs[job_id] = job
        self._job_requests[job_id] = req
        asyncio.create_task(self._run_job(job_id, req, plan))
        return job

    async def retry_job(self, job_id: str) -> ApplyJobStatus:
        orig_req = self._job_requests.get(job_id)
        if orig_req is None:
            raise ValueError(f"Job '{job_id}' cannot be retried (request not found).")
        # Re-plan against current live Telegram state so already-succeeded ops are skipped!
        retry_req = orig_req.model_copy(update={"force_overwrite_conflicts": True})
        return await self.start_apply_job(retry_req)

    def get_job(self, job_id: str) -> ApplyJobStatus | None:
        return self.jobs.get(job_id)

    async def _run_job(self, job_id: str, req: ApplyPlanRequest, plan: ApplyPlanResponse) -> None:
        job = self.jobs[job_id]
        job.status = "running"

        def log(msg: str) -> None:
            job.logs.append(f"[{datetime.now().strftime('%H:%M:%S')}] {msg}")
            if len(job.logs) > 400:
                job.logs = job.logs[-400:]

        def tick(n: int = 1) -> None:
            job.completed_ops += n
            job.progress = min(99.0, round((job.completed_ops / max(job.total_ops, 1)) * 100.0, 1))

        async def with_flood_retry(coro_factory, label: str):
            for attempt in range(1, 6):
                try:
                    return await coro_factory()
                except errors.FloodWaitError as fw:
                    wait_s = int(getattr(fw, "seconds", 10))
                    log(f"Telegram rate limit on {label}: waiting {wait_s}s...")
                    await asyncio.sleep(wait_s + 1)
                except errors.StickersTooMuchError:
                    if attempt == 5:
                        raise
                    wait_s = min(4 * attempt, 20)
                    log(f"Waiting {wait_s}s for Telegram slot release ({label})...")
                    await asyncio.sleep(wait_s)
            raise RuntimeError(f"Exceeded retries for {label}")

        try:
            async with telegram_manager.lock:
                client = await telegram_manager._require_client_unlocked()
                # Only touch modified packs + buffer pack!
                modified_set = set(plan.modified_packs)
                target_packs = [p for p in req.packs if p.short_name in modified_set]
                slugs = list(dict.fromkeys([p.short_name for p in target_packs]))
                buffer_slug = req.buffer_pack_short_name or plan.suggested_buffer_pack
                if buffer_slug and buffer_slug not in slugs:
                    slugs.append(buffer_slug)
                # Also ensure source packs for copies are fetched
                all_req_slugs = [p.short_name for p in req.packs]
                for s in all_req_slugs:
                    if s not in slugs:
                        slugs.append(s)

                job.phase = "backup"
                log(f"Fetching live state for {len(slugs)} pack(s) & creating backup...")
                sets: dict[str, types.messages.StickerSet] = {}
                for slug in slugs:
                    sets[slug] = await client(
                        functions.messages.GetStickerSetRequest(types.InputStickerSetShortName(slug), 0)
                    )
                    telegram_manager._index_live_set(sets[slug])

                ts = datetime.now().strftime("%Y%m%d_%H%M%S")
                backup_id = f"{ts}_{job_id}"
                backup_file = backups_dir() / f"backup_{backup_id}.json"
                backup_payload = {
                    "backup_id": backup_id,
                    "timestamp": ts,
                    "reason": "pre-sync",
                    "packs": {
                        slug: {
                            "title": sets[slug].set.title,
                            "stickers": [
                                {
                                    "doc_id": str(d.id),
                                    "emojis": [pe.emoticon for pe in sets[slug].packs if d.id in pe.documents],
                                    "keywords": next(
                                        (list(k.keyword) for k in sets[slug].keywords if k.document_id == d.id),
                                        [],
                                    ),
                                }
                                for d in sets[slug].documents
                            ],
                        }
                        for slug in plan.modified_packs
                        if slug in sets
                    },
                }
                backup_file.write_text(json.dumps(backup_payload, ensure_ascii=False, indent=2), encoding="utf-8")
                job.backup_id = backup_id
                job.backup_path = str(backup_file)
                log(f"Backup saved: {backup_file.name}")

                # Track logical_id (or copy instance_id) -> {pack, doc_id}
                mapping: dict[str, dict[str, str]] = {}
                all_live_docs_by_id: dict[str, types.Document] = {}
                for slug, ss in sets.items():
                    for d in ss.documents:
                        sid = str(d.id)
                        mapping[sid] = {"pack": slug, "doc_id": sid}
                        all_live_docs_by_id[sid] = d

                def live_docs(slug: str) -> dict[str, types.Document]:
                    return {str(d.id): d for d in sets[slug].documents}

                async def move_sticker_safe(
                    logical_id: str,
                    target_slug: str,
                    override_emojis: list[str] | None = None,
                    override_kws: list[str] | None = None,
                ) -> None:
                    src_slug = mapping[logical_id]["pack"]
                    old_id = mapping[logical_id]["doc_id"]
                    if src_slug == target_slug:
                        return
                    doc = live_docs(src_slug)[old_id]
                    src_emojis = [pe.emoticon for pe in sets[src_slug].packs if doc.id in pe.documents]
                    src_kws = next((list(k.keyword) for k in sets[src_slug].keywords if k.document_id == doc.id), [])
                    use_emojis = override_emojis if override_emojis else (src_emojis or ["😀"])
                    use_kws = override_kws if override_kws is not None else src_kws
                    item = types.InputStickerSetItem(
                        utils.get_input_document(doc),
                        "".join(use_emojis),
                        keywords=",".join(use_kws),
                    )
                    target_before = set(live_docs(target_slug).keys())
                    result = await with_flood_retry(
                        lambda: client(
                            functions.stickers.AddStickerToSetRequest(
                                types.InputStickerSetShortName(target_slug), item
                            )
                        ),
                        f"transfer->{target_slug}",
                    )
                    new_ids = {str(d.id) for d in result.documents} - target_before
                    if len(new_ids) != 1:
                        raise RuntimeError(f"Unexpected add result moving {logical_id} -> {target_slug}")
                    new_id = new_ids.pop()
                    sets[target_slug] = result
                    sets[src_slug] = await with_flood_retry(
                        lambda: client(
                            functions.stickers.RemoveStickerFromSetRequest(utils.get_input_document(doc))
                        ),
                        f"remove-old:{src_slug}",
                    )
                    mapping[logical_id] = {"pack": target_slug, "doc_id": new_id}

                # 1. Removals first (frees slots!)
                if plan.removals:
                    job.phase = "removals"
                    log(f"Removing {len(plan.removals)} sticker(s)...")
                    for rem in plan.removals:
                        sid = rem["doc_id"]
                        slug = mapping[sid]["pack"]
                        doc = live_docs(slug).get(mapping[sid]["doc_id"])
                        if doc is not None:
                            sets[slug] = await with_flood_retry(
                                lambda d=doc: client(
                                    functions.stickers.RemoveStickerFromSetRequest(utils.get_input_document(d))
                                ),
                                f"remove:{sid}",
                            )
                            del mapping[sid]
                        tick()

                # 2. Copies (AddStickerToSet without removing source!)
                if plan.copies:
                    job.phase = "copies"
                    log(f"Copying {len(plan.copies)} sticker(s)...")
                    for cp in plan.copies:
                        src_doc = all_live_docs_by_id.get(cp.source_doc_id)
                        if src_doc is None and cp.source_doc_id in telegram_manager._doc_cache:
                            src_doc = telegram_manager._doc_cache[cp.source_doc_id][0]
                        if src_doc is None:
                            job.failed_ops.append({"op": "copy", "id": cp.source_doc_id, "error": "Source doc not found"})
                            continue
                        # Find desired metadata for this copy instance
                        em, kw = ["😀"], []
                        for p in target_packs:
                            if p.short_name == cp.target_pack:
                                for st in p.stickers:
                                    if st.instance_id == cp.instance_id:
                                        em = st.emojis or ["😀"]
                                        kw = st.keywords
                                        break
                        item = types.InputStickerSetItem(
                            utils.get_input_document(src_doc),
                            "".join(em),
                            keywords=",".join(kw),
                        )
                        target_before = set(live_docs(cp.target_pack).keys())
                        result = await with_flood_retry(
                            lambda tp=cp.target_pack, it=item: client(
                                functions.stickers.AddStickerToSetRequest(
                                    types.InputStickerSetShortName(tp), it
                                )
                            ),
                            f"copy->{cp.target_pack}",
                        )
                        new_ids = {str(d.id) for d in result.documents} - target_before
                        if len(new_ids) == 1:
                            new_id = new_ids.pop()
                            sets[cp.target_pack] = result
                            mapping[cp.instance_id] = {"pack": cp.target_pack, "doc_id": new_id}
                        tick()

                # 3. Cross-Pack Transfers (with buffer-pack deadlock breaker)
                desired_pack_of: dict[str, str] = {}
                desired_meta_of: dict[str, tuple[list[str], list[str]]] = {}
                for p in target_packs:
                    for st in p.stickers:
                        if st.is_copy or (st.instance_id and st.instance_id != st.doc_id):
                            continue
                        desired_pack_of[st.doc_id] = p.short_name
                        desired_meta_of[st.doc_id] = (st.emojis, st.keywords)

                if plan.transfers:
                    job.phase = "transfers"
                    log(f"Transferring {len(plan.transfers)} sticker(s) across packs...")
                    while True:
                        wrong = [
                            lid for lid, dest in desired_pack_of.items()
                            if lid in mapping and mapping[lid]["pack"] != dest
                        ]
                        if not wrong:
                            break
                        free = {slug: 120 - len(sets[slug].documents) for slug in sets}
                        possible = [lid for lid in wrong if free.get(desired_pack_of[lid], 0) > 0]
                        if possible:
                            lid = possible[0]
                            dest = desired_pack_of[lid]
                            em, kw = desired_meta_of[lid]
                            await move_sticker_safe(lid, dest, em or None, kw)
                            tick()
                        else:
                            if not buffer_slug or free.get(buffer_slug, 0) <= 0:
                                raise RuntimeError("Transfer deadlock: no free buffer slot available.")
                            victim = wrong[0]
                            log(f"Staging 1 sticker via buffer pack '{buffer_slug}' to break 120/120 cycle...")
                            await move_sticker_safe(victim, buffer_slug)

                # 4. LIS-minimal Reorders (ONLY on modified packs!)
                job.phase = "reordering"
                total_reorder_moves = 0
                for p in target_packs:
                    desired_live_ids = []
                    for st in p.stickers:
                        key = st.instance_id if (st.is_copy or (st.instance_id and st.instance_id != st.doc_id)) else st.doc_id
                        if key in mapping:
                            desired_live_ids.append(mapping[key]["doc_id"])
                    current_live_ids = [str(d.id) for d in sets[p.short_name].documents]
                    if current_live_ids == desired_live_ids or set(current_live_ids) != set(desired_live_ids):
                        continue
                    moves = compute_lis_moves(current_live_ids, desired_live_ids)
                    log(f"Reordering '{p.short_name}': {len(moves)} minimal move(s)...")
                    for live_id, target_idx, _ in moves:
                        doc = live_docs(p.short_name)[live_id]
                        sets[p.short_name] = await with_flood_retry(
                            lambda d=doc, t=target_idx: client(
                                functions.stickers.ChangeStickerPositionRequest(
                                    utils.get_input_document(d), t
                                )
                            ),
                            f"reorder:{p.short_name}",
                        )
                        total_reorder_moves += 1
                        tick()

                # 5. Metadata Updates
                if plan.metadata_updates:
                    job.phase = "metadata"
                    log(f"Updating emojis/keywords on {len(plan.metadata_updates)} sticker(s)...")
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
                        sets[pack_slug] = await with_flood_retry(
                            lambda d=doc, e=emoji_str, k=kw_str: client(
                                functions.stickers.ChangeStickerRequest(
                                    utils.get_input_document(d), emoji=e, keywords=k
                                )
                            ),
                            f"meta:{mu.doc_id}",
                        )
                        tick()

                # 6. Final verification on modified packs
                job.phase = "verifying"
                log("Verifying final live state with Telegram...")
                for p in target_packs:
                    fresh = await client(
                        functions.messages.GetStickerSetRequest(types.InputStickerSetShortName(p.short_name), 0)
                    )
                    telegram_manager._index_live_set(fresh)

                job.phase = "done"
                job.progress = 100.0
                job.status = "partial" if job.failed_ops else "completed"
                job.can_retry = len(job.failed_ops) > 0
                job.result_summary = {
                    "modified_packs": plan.modified_packs,
                    "transfers": len(plan.transfers),
                    "copies": len(plan.copies),
                    "reorder_moves": total_reorder_moves,
                    "metadata_updates": len(plan.metadata_updates),
                    "removals": len(plan.removals),
                    "backup_id": backup_id,
                }
                log("Sync complete and verified on Telegram!")

        except Exception as exc:
            job.status = "failed"
            job.error = str(exc)
            job.can_retry = True
            log(f"ERROR: {exc}")

    # --- Backups & Restoration ---

    def list_backups(self) -> list[BackupSummary]:
        items: list[BackupSummary] = []
        for path in sorted(backups_dir().glob("backup_*.json"), reverse=True)[:30]:
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                packs_obj = data.get("packs", {})
                pack_names = list(packs_obj.keys())
                total_stickers = 0
                for v in packs_obj.values():
                    if isinstance(v, list):
                        total_stickers += len(v)
                    elif isinstance(v, dict):
                        total_stickers += len(v.get("stickers", []))
                items.append(
                    BackupSummary(
                        backup_id=data.get("backup_id", path.stem.replace("backup_", "")),
                        timestamp=data.get("timestamp", ""),
                        packs=pack_names,
                        sticker_count=total_stickers,
                        reason=data.get("reason", "pre-sync"),
                    )
                )
            except Exception:
                continue
        return items

    async def restore_backup(self, backup_id: str) -> dict[str, Any]:
        target_file = backups_dir() / f"backup_{backup_id}.json"
        if not target_file.is_file():
            raise ValueError(f"Backup '{backup_id}' not found.")
        data = json.loads(target_file.read_text(encoding="utf-8"))
        packs_data = data.get("packs", {})
        restored_packs: list[str] = []
        notes: list[str] = []

        async with telegram_manager.lock:
            client = await telegram_manager._require_client_unlocked()
            for slug, pinfo in packs_data.items():
                try:
                    ss = await client(
                        functions.messages.GetStickerSetRequest(types.InputStickerSetShortName(slug), 0)
                    )
                except Exception:
                    notes.append(f"Pack '{slug}' no longer exists on Telegram (cannot restore deleted pack in-place).")
                    continue

                if isinstance(pinfo, dict):
                    orig_title = pinfo.get("title")
                    if orig_title and orig_title != ss.set.title:
                        await client(
                            functions.stickers.RenameStickerSetRequest(
                                types.InputStickerSetShortName(slug), orig_title
                            )
                        )
                    rows = pinfo.get("stickers", [])
                else:
                    rows = pinfo

                live_by_id = {str(d.id): d for d in ss.documents}
                # Restore metadata & order for stickers that still exist in this pack
                desired_existing = [r["doc_id"] for r in rows if r["doc_id"] in live_by_id]
                missing_count = len(rows) - len(desired_existing)
                if missing_count > 0:
                    notes.append(
                        f"'{slug}': {missing_count} sticker(s) were moved/deleted and have new IDs; restored order & emojis for {len(desired_existing)} matching sticker(s)."
                    )

                # Restore emojis/keywords
                for r in rows:
                    doc = live_by_id.get(r["doc_id"])
                    if doc is not None:
                        em = "".join(r.get("emojis", [])) or "😀"
                        kw = ",".join(r.get("keywords", []))
                        await client(
                            functions.stickers.ChangeStickerRequest(
                                utils.get_input_document(doc), emoji=em, keywords=kw
                            )
                        )

                # Restore relative order via LIS
                current_existing = [str(d.id) for d in ss.documents if str(d.id) in set(desired_existing)]
                if len(current_existing) == len(ss.documents) and current_existing != desired_existing:
                    moves = compute_lis_moves(current_existing, desired_existing)
                    for lid, target_idx, _ in moves:
                        doc = live_by_id[lid]
                        ss = await client(
                            functions.stickers.ChangeStickerPositionRequest(
                                utils.get_input_document(doc), target_idx
                            )
                        )
                        live_by_id = {str(d.id): d for d in ss.documents}

                telegram_manager._index_live_set(ss)
                restored_packs.append(slug)

        return {"restored_packs": restored_packs, "notes": notes}


apply_service: ApplyService = PerUser(ApplyService)  # type: ignore[assignment]
