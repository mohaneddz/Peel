import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CopyPlus,
  History,
  ListOrdered,
  Loader2,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldAlert,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  ApplyJobStatus,
  ApplyPlanResponse,
  BackupSummary,
  LoadedPack,
  StickerItem,
} from '../types';

interface ApplyModalProps {
  packs: LoadedPack[];
  livePacks: LoadedPack[];
  removedDocIds: string[];
  initialTab?: 'sync' | 'backups';
  onClose: () => void;
  onCompleted: () => void;
  onReloadPacks: (slugs: string[]) => Promise<void>;
}

export const ApplyModal: React.FC<ApplyModalProps> = ({
  packs,
  livePacks,
  removedDocIds,
  initialTab = 'sync',
  onClose,
  onCompleted,
  onReloadPacks,
}) => {
  const [tab, setTab] = useState<'sync' | 'backups'>(initialTab);
  const [plan, setPlan] = useState<ApplyPlanResponse | null>(null);
  const [loadingPlan, setLoadingPlan] = useState(true);
  const [planError, setPlanError] = useState<string | null>(null);
  const [forceOverwrite, setForceOverwrite] = useState(false);
  const [confirmDestructive, setConfirmDestructive] = useState(false);
  const [job, setJob] = useState<ApplyJobStatus | null>(null);
  const [starting, setStarting] = useState(false);

  // Selective exclusion state (user can uncheck packs or individual changes!)
  const [excludedPacks, setExcludedPacks] = useState<Set<string>>(new Set());
  const [excludedReorders, setExcludedReorders] = useState<Set<string>>(new Set());
  const [excludedTransfers, setExcludedTransfers] = useState<Set<string>>(new Set());
  const [excludedCopies, setExcludedCopies] = useState<Set<string>>(new Set());
  const [excludedMeta, setExcludedMeta] = useState<Set<string>>(new Set());
  const [excludedRemovals, setExcludedRemovals] = useState<Set<string>>(new Set());
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    reorders: true,
    transfers: true,
    copies: true,
    meta: true,
    removals: true,
  });

  const [backups, setBackups] = useState<BackupSummary[]>([]);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [restoreNotes, setRestoreNotes] = useState<string[]>([]);

  // Lookup sticker preview & original live info
  const liveBySlug = useMemo(
    () => new Map(livePacks.map((p) => [p.short_name, p])),
    [livePacks]
  );
  const stickerInfoById = useMemo(() => {
    const m = new Map<string, { sticker: StickerItem; packTitle: string; index: number }>();
    for (const p of livePacks) {
      p.stickers.forEach((s, i) => m.set(s.doc_id, { sticker: s, packTitle: p.title, index: i }));
    }
    for (const p of packs) {
      p.stickers.forEach((s, i) => {
        if (!m.has(s.doc_id)) m.set(s.doc_id, { sticker: s, packTitle: p.title, index: i });
      });
    }
    return m;
  }, [packs, livePacks]);

  // Build filtered payload applying user's unchecked exclusions!
  const buildFilteredPayload = (overwrite = forceOverwrite) => {
    // Start from cloned draft packs, reverting any excluded changes cleanly
    const liveOwner = new Map<string, { slug: string; sticker: StickerItem; index: number }>();
    for (const lp of livePacks) {
      lp.stickers.forEach((s, idx) => liveOwner.set(s.doc_id, { slug: lp.short_name, sticker: s, index: idx }));
    }

    const resultPacks = packs.map((draftPack) => {
      const lp = liveBySlug.get(draftPack.short_name);
      if (excludedPacks.has(draftPack.short_name) && lp) {
        return {
          short_name: lp.short_name,
          stickers: lp.stickers.map((s) => ({
            doc_id: s.doc_id,
            instance_id: s.doc_id,
            is_copy: false,
            emojis: s.emojis,
            keywords: s.keywords,
          })),
        };
      }

      // Filter copies, transfers, and meta edits
      let stickers = draftPack.stickers
        .filter((s) => {
          if (s.is_copy && excludedCopies.has(s.instance_id || s.doc_id)) return false;
          const orig = liveOwner.get(s.doc_id);
          // If this sticker was transferred INTO this pack, and user unchecked that transfer, omit it here
          if (!s.is_copy && orig && orig.slug !== draftPack.short_name && excludedTransfers.has(s.doc_id)) {
            return false;
          }
          return true;
        })
        .map((s) => {
          const orig = liveOwner.get(s.doc_id);
          const revertMeta = excludedMeta.has(s.doc_id) && orig;
          return {
            doc_id: s.doc_id,
            instance_id: s.instance_id || s.doc_id,
            is_copy: Boolean(s.is_copy),
            emojis: revertMeta ? orig.sticker.emojis : s.emojis,
            keywords: revertMeta ? orig.sticker.keywords : s.keywords,
          };
        });

      // Re-insert any stickers whose transfer OUT of this pack was unchecked, or whose removal was unchecked
      if (lp) {
        const present = new Set(stickers.filter((x) => !x.is_copy).map((x) => x.doc_id));
        for (const origSt of lp.stickers) {
          if (!present.has(origSt.doc_id)) {
            const wasRemovedUnchecked = excludedRemovals.has(origSt.doc_id);
            const wasTransferUnchecked = excludedTransfers.has(origSt.doc_id);
            if (wasRemovedUnchecked || wasTransferUnchecked) {
              stickers.push({
                doc_id: origSt.doc_id,
                instance_id: origSt.doc_id,
                is_copy: false,
                emojis: origSt.emojis,
                keywords: origSt.keywords,
              });
            }
          }
        }

        // If user unchecked Reorder for this pack, sort remaining original stickers back to their live order
        if (excludedReorders.has(draftPack.short_name)) {
          const liveIdx = new Map(lp.stickers.map((s, idx) => [s.doc_id, idx]));
          stickers = [...stickers].sort((a, b) => {
            const ia = liveIdx.has(a.doc_id) && !a.is_copy ? liveIdx.get(a.doc_id)! : 9999;
            const ib = liveIdx.has(b.doc_id) && !b.is_copy ? liveIdx.get(b.doc_id)! : 9999;
            return ia - ib;
          });
        }
      }

      return { short_name: draftPack.short_name, stickers };
    });

    const activeRemoved = removedDocIds.filter((id) => !excludedRemovals.has(id));
    return {
      packs: resultPacks,
      removed_doc_ids: activeRemoved,
      expected_hashes: Object.fromEntries(packs.map((p) => [p.short_name, p.live_hash])),
      force_overwrite_conflicts: overwrite,
    };
  };

  // Compute initial full plan once when opened (so we always know all available changes to check/uncheck!)
  const [fullPlan, setFullPlan] = useState<ApplyPlanResponse | null>(null);

  useEffect(() => {
    if (tab === 'backups') {
      api.listBackups().then(setBackups).catch(() => setBackups([]));
      return;
    }
    if (packs.length === 0) return;

    let cancelled = false;
    setLoadingPlan(true);
    setPlanError(null);
    const payload = buildFilteredPayload(forceOverwrite);
    api
      .buildApplyPlan(payload)
      .then((res) => {
        if (!cancelled) {
          setPlan(res);
          if (
            !fullPlan &&
            excludedPacks.size === 0 &&
            excludedReorders.size === 0 &&
            excludedTransfers.size === 0 &&
            excludedCopies.size === 0 &&
            excludedMeta.size === 0 &&
            excludedRemovals.size === 0
          ) {
            setFullPlan(res);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) setPlanError(err instanceof Error ? err.message : 'Failed to build plan');
      })
      .finally(() => {
        if (!cancelled) setLoadingPlan(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    tab,
    forceOverwrite,
    excludedPacks,
    excludedReorders,
    excludedTransfers,
    excludedCopies,
    excludedMeta,
    excludedRemovals,
  ]);

  useEffect(() => {
    if (!job || job.status === 'completed' || job.status === 'failed' || job.status === 'partial') return;
    const timer = setInterval(async () => {
      try {
        const updated = await api.getApplyJob(job.job_id);
        setJob(updated);
        if (updated.status === 'completed' || updated.status === 'partial') {
          onCompleted();
        }
      } catch {
        // ignore transient poll
      }
    }, 700);
    return () => clearInterval(timer);
  }, [job, onCompleted]);

  const toggleSet = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, key: string) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleExecute = async () => {
    setStarting(true);
    setPlanError(null);
    try {
      const started = await api.executeApply(buildFilteredPayload(forceOverwrite));
      setJob(started);
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Failed to start sync');
    } finally {
      setStarting(false);
    }
  };

  const handleRetry = async () => {
    if (!job) return;
    setStarting(true);
    try {
      const retried = await api.retryApplyJob(job.job_id);
      setJob(retried);
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Retry failed');
    } finally {
      setStarting(false);
    }
  };

  const handleRestoreBackup = async (backupId: string) => {
    setRestoringId(backupId);
    setRestoreNotes([]);
    try {
      const res = await api.restoreBackup(backupId);
      setRestoreNotes(
        res.notes.length ? res.notes : [`Restored ${res.restored_packs.join(', ')} successfully!`]
      );
      onCompleted();
    } catch (err) {
      setRestoreNotes([err instanceof Error ? err.message : 'Restore failed']);
    } finally {
      setRestoringId(null);
    }
  };

  const refPlan = fullPlan || plan;
  const totalReorderMoves = plan?.reorders.reduce((acc, r) => acc + r.move_count, 0) || 0;
  const needsDestructiveConfirm = (plan?.removals.length || 0) > 0 && !confirmDestructive;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-3xl bg-[#111114] border border-white/[0.1] rounded-3xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Rocket className="w-5 h-5 text-[#D7FA79]" />
            <div>
              <h2 className="font-display font-extrabold text-lg text-white">SYNC TO TELEGRAM</h2>
              <p className="text-xs text-[#9C9E96]">
                Review every change and uncheck anything you want to skip before syncing
              </p>
            </div>
          </div>
          {(!job || job.status === 'completed' || job.status === 'failed' || job.status === 'partial') && (
            <button
              onClick={onClose}
              className="p-2 rounded-full text-[#8A8C84] hover:text-white hover:bg-white/[0.08] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="px-6 py-2 border-b border-white/[0.06] bg-[#0E0E11] flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('sync')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
              tab === 'sync' ? 'bg-[#D7FA79] text-[#141512]' : 'text-[#9C9E96] hover:text-white'
            }`}
          >
            <Rocket className="w-3.5 h-3.5" /> Pending Changes
          </button>
          <button
            type="button"
            onClick={() => setTab('backups')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
              tab === 'backups' ? 'bg-[#D7FA79] text-[#141512]' : 'text-[#9C9E96] hover:text-white'
            }`}
          >
            <History className="w-3.5 h-3.5" /> Backups &amp; Restore
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {tab === 'backups' ? (
            <div className="space-y-3">
              {restoreNotes.length > 0 && (
                <div className="p-3.5 rounded-xl bg-[#D7FA79]/10 border border-[#D7FA79]/35 text-xs text-[#D7FA79] space-y-1">
                  {restoreNotes.map((n, i) => (
                    <div key={i}>&bull; {n}</div>
                  ))}
                </div>
              )}
              {backups.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#8A8C84]">
                  No backups yet. Peel automatically saves a backup before every sync or pack deletion.
                </div>
              ) : (
                backups.map((b) => (
                  <div
                    key={b.backup_id}
                    className="p-3.5 rounded-2xl bg-[#0B0B0D] border border-white/[0.08] flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">{b.backup_id}</div>
                      <div className="text-[11px] font-mono-code text-[#8A8C84] mt-0.5">
                        {b.packs.join(', ')} &middot; {b.sticker_count} stickers &middot; {b.reason}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={restoringId !== null}
                      onClick={() => handleRestoreBackup(b.backup_id)}
                      className="px-3 py-1.5 rounded-xl bg-white/[0.07] hover:bg-[#D7FA79] hover:text-[#141512] text-xs font-bold text-white flex items-center gap-1.5 shrink-0 transition cursor-pointer"
                    >
                      {restoringId === b.backup_id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                      Restore
                    </button>
                  </div>
                ))
              )}
            </div>
          ) : (
            <>
              {planError && (
                <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                  {planError}
                </div>
              )}

              {!job && refPlan && (
                <>
                  {/* External Conflicts */}
                  {plan && plan.conflicts.length > 0 && (
                    <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/40 space-y-2.5">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
                        <AlertTriangle className="w-4 h-4" /> External Telegram Changes Detected
                      </div>
                      {plan.conflicts.map((c) => (
                        <div key={c.short_name} className="text-xs text-amber-200/90">
                          &bull; {c.reason}
                        </div>
                      ))}
                      <div className="flex items-center justify-between pt-1 flex-wrap gap-2">
                        <label className="flex items-center gap-2 text-xs text-amber-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={forceOverwrite}
                            onChange={(e) => setForceOverwrite(e.target.checked)}
                          />
                          Overwrite external changes anyway
                        </label>
                        <button
                          type="button"
                          onClick={async () => {
                            await onReloadPacks(plan.conflicts.map((c) => c.short_name));
                            onClose();
                          }}
                          className="px-3 py-1 rounded-lg bg-amber-400 text-[#141512] text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" /> Reload Conflicting Packs
                        </button>
                      </div>
                    </div>
                  )}

                  {plan && plan.blockers.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 space-y-1">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-rose-300">
                        <ShieldAlert className="w-4 h-4" /> Cannot Sync Yet
                      </div>
                      {plan.blockers.map((b, i) => (
                        <p key={i} className="text-xs text-rose-200/90">&bull; {b}</p>
                      ))}
                    </div>
                  )}

                  {plan && plan.warnings.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-1">
                      {plan.warnings.map((w, i) => (
                        <p key={i} className="text-xs text-amber-200/90">&bull; {w}</p>
                      ))}
                    </div>
                  )}

                  {/* Summary Strip */}
                  <div className="grid grid-cols-5 gap-2">
                    <div className="p-2.5 rounded-xl bg-[#0B0B0D] border border-white/[0.07]">
                      <div className="flex items-center gap-1 text-[10px] text-[#8A8C84]">
                        <ArrowRightLeft className="w-3 h-3 text-[#D7FA79]" /> Moves
                      </div>
                      <div className="text-lg font-extrabold text-white mt-0.5">
                        {plan?.transfers.length ?? 0}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-[#0B0B0D] border border-white/[0.07]">
                      <div className="flex items-center gap-1 text-[10px] text-[#8A8C84]">
                        <CopyPlus className="w-3 h-3 text-sky-400" /> Copies
                      </div>
                      <div className="text-lg font-extrabold text-white mt-0.5">
                        {plan?.copies.length ?? 0}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-[#0B0B0D] border border-white/[0.07]">
                      <div className="flex items-center gap-1 text-[10px] text-[#8A8C84]">
                        <ListOrdered className="w-3 h-3 text-cyan-400" /> Reorders
                      </div>
                      <div className="text-lg font-extrabold text-white mt-0.5">
                        {totalReorderMoves}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-[#0B0B0D] border border-white/[0.07]">
                      <div className="flex items-center gap-1 text-[10px] text-[#8A8C84]">
                        <Tag className="w-3 h-3 text-emerald-400" /> Emojis
                      </div>
                      <div className="text-lg font-extrabold text-white mt-0.5">
                        {plan?.metadata_updates.length ?? 0}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-[#0B0B0D] border border-white/[0.07]">
                      <div className="flex items-center gap-1 text-[10px] text-[#8A8C84]">
                        <Trash2 className="w-3 h-3 text-rose-400" /> Deletes
                      </div>
                      <div className="text-lg font-extrabold text-white mt-0.5">
                        {plan?.removals.length ?? 0}
                      </div>
                    </div>
                  </div>

                  {/* Per-Pack Selective Sync Toggles */}
                  {refPlan.modified_packs.length > 0 && (
                    <div className="p-3.5 rounded-2xl bg-[#0B0B0D] border border-white/[0.08] space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-white">
                          Modified Packs (uncheck to skip an entire pack)
                        </span>
                        {loadingPlan && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D7FA79]" />
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {refPlan.modified_packs.map((slug) => {
                          const pObj = packs.find((x) => x.short_name === slug);
                          const checked = !excludedPacks.has(slug);
                          return (
                            <label
                              key={slug}
                              className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-2 cursor-pointer transition ${
                                checked
                                  ? 'bg-[#D7FA79]/12 border-[#D7FA79]/50 text-white'
                                  : 'bg-white/[0.03] border-white/[0.07] text-[#7A7C74] line-through'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleSet(setExcludedPacks, slug)}
                              />
                              <img
                                src={pObj?.icon_url || `/api/packs/${slug}/icon`}
                                alt=""
                                className="w-5 h-5 object-contain"
                              />
                              <span>{pObj?.title || slug}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Detailed Checkable Change Sections */}
                  <div className="space-y-2.5">
                    {/* 1. Cross-Pack Moves */}
                    {refPlan.transfers.length > 0 && (
                      <div className="rounded-2xl bg-[#0B0B0D] border border-white/[0.08] overflow-hidden">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSections((s) => ({ ...s, transfers: !s.transfers }))
                          }
                          className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-white hover:bg-white/[0.03] cursor-pointer"
                        >
                          <span className="flex items-center gap-2">
                            {expandedSections.transfers ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                            <ArrowRightLeft className="w-3.5 h-3.5 text-[#D7FA79]" />
                            Cross-Pack Moves ({refPlan.transfers.length})
                          </span>
                        </button>
                        {expandedSections.transfers && (
                          <div className="px-3.5 pb-3 space-y-1.5 max-h-44 overflow-y-auto">
                            {refPlan.transfers.map((t) => {
                              const info = stickerInfoById.get(t.doc_id);
                              const checked = !excludedTransfers.has(t.doc_id);
                              return (
                                <label
                                  key={t.doc_id}
                                  className={`p-1.5 rounded-xl border flex items-center gap-2.5 text-xs cursor-pointer ${
                                    checked
                                      ? 'bg-[#141418] border-white/[0.07] text-white'
                                      : 'bg-transparent border-white/[0.04] text-[#7A7C74] opacity-55'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleSet(setExcludedTransfers, t.doc_id)}
                                  />
                                  {info && (
                                    <img
                                      src={info.sticker.preview_url}
                                      alt=""
                                      className="w-8 h-8 rounded checkerboard object-contain p-0.5 shrink-0"
                                    />
                                  )}
                                  <span className="font-mono-code text-[11px] truncate">
                                    {t.source_pack}
                                  </span>
                                  <ArrowRight className="w-3 h-3 text-[#D7FA79] shrink-0" />
                                  <span className="font-mono-code text-[11px] text-[#D7FA79] truncate">
                                    {t.target_pack}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {/* 2. Copies */}
                    {refPlan.copies.length > 0 && (
                      <div className="rounded-2xl bg-[#0B0B0D] border border-white/[0.08] overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setExpandedSections((s) => ({ ...s, copies: !s.copies }))}
                          className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-white hover:bg-white/[0.03] cursor-pointer"
                        >
                          <span className="flex items-center gap-2">
                            {expandedSections.copies ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                            <CopyPlus className="w-3.5 h-3.5 text-sky-400" />
                            Sticker Copies ({refPlan.copies.length})
                          </span>
                        </button>
                        {expandedSections.copies && (
                          <div className="px-3.5 pb-3 space-y-1.5 max-h-40 overflow-y-auto">
                            {refPlan.copies.map((c) => {
                              const info = stickerInfoById.get(c.source_doc_id);
                              const checked = !excludedCopies.has(c.instance_id);
                              return (
                                <label
                                  key={c.instance_id}
                                  className={`p-1.5 rounded-xl border flex items-center gap-2.5 text-xs cursor-pointer ${
                                    checked
                                      ? 'bg-[#141418] border-white/[0.07] text-white'
                                      : 'bg-transparent border-white/[0.04] text-[#7A7C74] opacity-55'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleSet(setExcludedCopies, c.instance_id)}
                                  />
                                  {info && (
                                    <img
                                      src={info.sticker.preview_url}
                                      alt=""
                                      className="w-8 h-8 rounded checkerboard object-contain p-0.5 shrink-0"
                                    />
                                  )}
                                  <span className="text-[11px]">
                                    Copy into <strong className="text-sky-300">{c.target_pack}</strong>
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {/* 3. Reorders (per pack) */}
                    {refPlan.reorders.length > 0 && (
                      <div className="rounded-2xl bg-[#0B0B0D] border border-white/[0.08] overflow-hidden">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSections((s) => ({ ...s, reorders: !s.reorders }))
                          }
                          className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-white hover:bg-white/[0.03] cursor-pointer"
                        >
                          <span className="flex items-center gap-2">
                            {expandedSections.reorders ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                            <ListOrdered className="w-3.5 h-3.5 text-cyan-400" />
                            Pack Reorders ({refPlan.reorders.length} pack(s))
                          </span>
                        </button>
                        {expandedSections.reorders && (
                          <div className="px-3.5 pb-3 space-y-1.5">
                            {refPlan.reorders.map((r) => {
                              const pObj = packs.find((x) => x.short_name === r.short_name);
                              const checked = !excludedReorders.has(r.short_name) && !excludedPacks.has(r.short_name);
                              return (
                                <label
                                  key={r.short_name}
                                  className={`p-2 rounded-xl border flex items-center justify-between gap-2 text-xs cursor-pointer ${
                                    checked
                                      ? 'bg-[#141418] border-white/[0.07] text-white'
                                      : 'bg-transparent border-white/[0.04] text-[#7A7C74] opacity-55'
                                  }`}
                                >
                                  <span className="flex items-center gap-2.5">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      disabled={excludedPacks.has(r.short_name)}
                                      onChange={() => toggleSet(setExcludedReorders, r.short_name)}
                                    />
                                    <img
                                      src={pObj?.icon_url || `/api/packs/${r.short_name}/icon`}
                                      alt=""
                                      className="w-6 h-6 object-contain"
                                    />
                                    <span className="font-semibold">{pObj?.title || r.short_name}</span>
                                  </span>
                                  <span className="font-mono-code text-[11px] text-cyan-300">
                                    {r.move_count} LIS move(s)
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {/* 4. Emoji / Keyword Edits */}
                    {refPlan.metadata_updates.length > 0 && (
                      <div className="rounded-2xl bg-[#0B0B0D] border border-white/[0.08] overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setExpandedSections((s) => ({ ...s, meta: !s.meta }))}
                          className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-white hover:bg-white/[0.03] cursor-pointer"
                        >
                          <span className="flex items-center gap-2">
                            {expandedSections.meta ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                            <Tag className="w-3.5 h-3.5 text-emerald-400" />
                            Emoji &amp; Keyword Updates ({refPlan.metadata_updates.length})
                          </span>
                        </button>
                        {expandedSections.meta && (
                          <div className="px-3.5 pb-3 space-y-1.5 max-h-40 overflow-y-auto">
                            {refPlan.metadata_updates.map((mu) => {
                              const info = stickerInfoById.get(mu.doc_id);
                              const checked = !excludedMeta.has(mu.doc_id);
                              return (
                                <label
                                  key={mu.doc_id}
                                  className={`p-1.5 rounded-xl border flex items-center gap-2.5 text-xs cursor-pointer ${
                                    checked
                                      ? 'bg-[#141418] border-white/[0.07] text-white'
                                      : 'bg-transparent border-white/[0.04] text-[#7A7C74] opacity-55'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleSet(setExcludedMeta, mu.doc_id)}
                                  />
                                  {info && (
                                    <img
                                      src={info.sticker.preview_url}
                                      alt=""
                                      className="w-8 h-8 rounded checkerboard object-contain p-0.5 shrink-0"
                                    />
                                  )}
                                  <span className="truncate">
                                    {mu.emojis.join(' ')}{' '}
                                    {mu.keywords.length > 0 && (
                                      <span className="text-[#8A8C84]">({mu.keywords.join(', ')})</span>
                                    )}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {/* 5. Deletions */}
                    {refPlan.removals.length > 0 && (
                      <div className="rounded-2xl bg-[#0B0B0D] border border-rose-500/30 overflow-hidden">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSections((s) => ({ ...s, removals: !s.removals }))
                          }
                          className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-rose-300 hover:bg-rose-500/5 cursor-pointer"
                        >
                          <span className="flex items-center gap-2">
                            {expandedSections.removals ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                            <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                            Sticker Deletions ({refPlan.removals.length})
                          </span>
                        </button>
                        {expandedSections.removals && (
                          <div className="px-3.5 pb-3 space-y-1.5 max-h-40 overflow-y-auto">
                            {refPlan.removals.map((rem) => {
                              const info = stickerInfoById.get(rem.doc_id);
                              const checked = !excludedRemovals.has(rem.doc_id);
                              return (
                                <label
                                  key={rem.doc_id}
                                  className={`p-1.5 rounded-xl border flex items-center gap-2.5 text-xs cursor-pointer ${
                                    checked
                                      ? 'bg-rose-500/10 border-rose-500/25 text-rose-200'
                                      : 'bg-transparent border-white/[0.04] text-[#7A7C74] opacity-55'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleSet(setExcludedRemovals, rem.doc_id)}
                                  />
                                  {info && (
                                    <img
                                      src={info.sticker.preview_url}
                                      alt=""
                                      className="w-8 h-8 rounded checkerboard object-contain p-0.5 shrink-0"
                                    />
                                  )}
                                  <span>
                                    Remove from <strong>{rem.pack_short_name}</strong>
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {plan && plan.removals.length > 0 && (
                    <label className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/35 flex items-center gap-2.5 text-xs text-rose-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmDestructive}
                        onChange={(e) => setConfirmDestructive(e.target.checked)}
                      />
                      <span>
                        Confirm permanently removing <strong>{plan.removals.length}</strong> sticker(s)
                        from Telegram (backup will be saved first)
                      </span>
                    </label>
                  )}

                  {plan && plan.total_operations === 0 && (
                    <div className="p-6 rounded-2xl bg-[#0B0B0D] border border-white/[0.07] text-center text-xs text-[#8A8C84]">
                      No selected changes to sync.
                    </div>
                  )}
                </>
              )}

              {loadingPlan && !refPlan && (
                <div className="py-12 flex flex-col items-center justify-center gap-3 text-[#9C9E96] text-xs">
                  <Loader2 className="w-6 h-6 animate-spin text-[#D7FA79]" />
                  Checking live Telegram packs for conflicts &amp; computing minimal diff...
                </div>
              )}

              {job && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      {job.status === 'completed' ? (
                        <CheckCircle2 className="w-5 h-5 text-[#D7FA79]" />
                      ) : job.status === 'failed' || job.status === 'partial' ? (
                        <ShieldAlert className="w-5 h-5 text-rose-400" />
                      ) : (
                        <Loader2 className="w-5 h-5 animate-spin text-[#D7FA79]" />
                      )}
                      <span className="text-sm font-bold text-white capitalize">
                        {job.status === 'completed'
                          ? 'Synced & Verified on Telegram!'
                          : job.status === 'partial'
                            ? 'Partially Synced (Retry Available)'
                            : job.status === 'failed'
                              ? 'Sync Failed'
                              : `Phase: ${job.phase}`}
                      </span>
                    </div>
                    <span className="text-xs font-mono-code text-[#D7FA79]">
                      {Math.round(job.progress)}%
                    </span>
                  </div>

                  <div className="h-2 w-full bg-white/[0.08] rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        job.status === 'failed' ? 'bg-rose-500' : 'bg-[#D7FA79]'
                      }`}
                      style={{ width: `${job.progress}%` }}
                    />
                  </div>

                  {job.error && (
                    <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                      {job.error}
                    </div>
                  )}

                  <div className="rounded-xl bg-[#0B0B0D] border border-white/[0.08] p-3 max-h-56 overflow-y-auto font-mono-code text-[11px] text-[#C4C6BC] space-y-1">
                    {job.logs.map((line, i) => (
                      <div key={i}>{line}</div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {tab === 'sync' && (
          <div className="px-6 py-4 border-t border-white/[0.06] bg-[#0E0E11] flex items-center justify-end gap-2">
            {!job ? (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-xs font-semibold text-zinc-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    !plan ||
                    !plan.can_apply ||
                    plan.total_operations === 0 ||
                    needsDestructiveConfirm ||
                    starting ||
                    loadingPlan
                  }
                  onClick={handleExecute}
                  className="px-5 py-2 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] disabled:opacity-40 text-[#141512] text-xs font-extrabold flex items-center gap-2 cursor-pointer"
                >
                  {starting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Sync {plan?.total_operations || 0} Changes
                </button>
              </>
            ) : (
              <>
                {job.can_retry && (
                  <button
                    type="button"
                    disabled={starting}
                    onClick={handleRetry}
                    className="px-4 py-2 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] text-[#141512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Retry Remaining Ops
                  </button>
                )}
                <button
                  type="button"
                  disabled={job.status === 'running' || job.status === 'pending'}
                  onClick={onClose}
                  className="px-5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
                >
                  {job.status === 'completed' ? 'Done' : 'Close'}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
