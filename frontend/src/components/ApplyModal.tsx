import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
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
import type { ApplyJobStatus, ApplyPlanResponse, BackupSummary, LoadedPack } from '../types';

interface ApplyModalProps {
  packs: LoadedPack[];
  removedDocIds: string[];
  initialTab?: 'sync' | 'backups';
  onClose: () => void;
  onCompleted: () => void;
  onReloadPacks: (slugs: string[]) => Promise<void>;
}

export const ApplyModal: React.FC<ApplyModalProps> = ({
  packs,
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

  const [backups, setBackups] = useState<BackupSummary[]>([]);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [restoreNotes, setRestoreNotes] = useState<string[]>([]);

  const buildPayload = (overwrite = forceOverwrite) => ({
    packs: packs.map((p) => ({
      short_name: p.short_name,
      stickers: p.stickers.map((s) => ({
        doc_id: s.doc_id,
        instance_id: s.instance_id || s.doc_id,
        is_copy: Boolean(s.is_copy),
        emojis: s.emojis,
        keywords: s.keywords,
      })),
    })),
    removed_doc_ids: removedDocIds,
    expected_hashes: Object.fromEntries(packs.map((p) => [p.short_name, p.live_hash])),
    force_overwrite_conflicts: overwrite,
  });

  const refreshPlan = (overwrite = forceOverwrite) => {
    setLoadingPlan(true);
    setPlanError(null);
    api
      .buildApplyPlan(buildPayload(overwrite))
      .then((res) => setPlan(res))
      .catch((err) => setPlanError(err instanceof Error ? err.message : 'Failed to build plan'))
      .finally(() => setLoadingPlan(false));
  };

  useEffect(() => {
    if (tab === 'sync' && packs.length > 0) {
      refreshPlan(forceOverwrite);
    } else if (tab === 'backups') {
      api.listBackups().then(setBackups).catch(() => setBackups([]));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, forceOverwrite]);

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

  const handleExecute = async () => {
    setStarting(true);
    setPlanError(null);
    try {
      const started = await api.executeApply(buildPayload(forceOverwrite));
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
        res.notes.length
          ? res.notes
          : [`Restored ${res.restored_packs.join(', ')} successfully!`]
      );
      onCompleted();
    } catch (err) {
      setRestoreNotes([err instanceof Error ? err.message : 'Restore failed']);
    } finally {
      setRestoringId(null);
    }
  };

  const totalReorderMoves = plan?.reorders.reduce((acc, r) => acc + r.move_count, 0) || 0;
  const needsDestructiveConfirm = (plan?.removals.length || 0) > 0 && !confirmDestructive;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[#111114] border border-white/[0.1] rounded-3xl shadow-2xl flex flex-col max-h-[88vh] overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Rocket className="w-5 h-5 text-[#D7FA79]" />
            <div>
              <h2 className="font-display font-extrabold text-lg text-white">SYNC TO TELEGRAM</h2>
              <p className="text-xs text-[#9C9E96]">
                Syncs only modified packs with conflict checks, pre-sync backups &amp; resumable retry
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

        {/* Mode Tabs */}
        <div className="px-6 py-2 border-b border-white/[0.06] bg-[#0E0E11] flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('sync')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
              tab === 'sync' ? 'bg-[#D7FA79] text-[#141512]' : 'text-[#9C9E96] hover:text-white'
            }`}
          >
            <Rocket className="w-3.5 h-3.5" /> Pending Sync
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
              {loadingPlan && (
                <div className="py-12 flex flex-col items-center justify-center gap-3 text-[#9C9E96] text-xs">
                  <Loader2 className="w-6 h-6 animate-spin text-[#D7FA79]" />
                  Checking live Telegram packs for conflicts &amp; computing minimal diff...
                </div>
              )}

              {planError && (
                <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                  {planError}
                </div>
              )}

              {plan && !job && !loadingPlan && (
                <>
                  {/* External Conflicts */}
                  {plan.conflicts.length > 0 && (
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
                            className="accent-amber-400"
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

                  {plan.blockers.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 space-y-1">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-rose-300">
                        <ShieldAlert className="w-4 h-4" /> Cannot Sync Yet
                      </div>
                      {plan.blockers.map((b, i) => (
                        <p key={i} className="text-xs text-rose-200/90">&bull; {b}</p>
                      ))}
                    </div>
                  )}

                  {plan.warnings.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-1">
                      {plan.warnings.map((w, i) => (
                        <p key={i} className="text-xs text-amber-200/90">&bull; {w}</p>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    <div className="p-3 rounded-xl bg-[#0B0B0D] border border-white/[0.07]">
                      <div className="flex items-center gap-1 text-[10px] text-[#8A8C84]">
                        <ArrowRightLeft className="w-3 h-3 text-[#D7FA79]" /> Moves
                      </div>
                      <div className="text-lg font-extrabold text-white mt-1">{plan.transfers.length}</div>
                    </div>
                    <div className="p-3 rounded-xl bg-[#0B0B0D] border border-white/[0.07]">
                      <div className="flex items-center gap-1 text-[10px] text-[#8A8C84]">
                        <CopyPlus className="w-3 h-3 text-sky-400" /> Copies
                      </div>
                      <div className="text-lg font-extrabold text-white mt-1">{plan.copies.length}</div>
                    </div>
                    <div className="p-3 rounded-xl bg-[#0B0B0D] border border-white/[0.07]">
                      <div className="flex items-center gap-1 text-[10px] text-[#8A8C84]">
                        <ListOrdered className="w-3 h-3 text-cyan-400" /> Reorders
                      </div>
                      <div className="text-lg font-extrabold text-white mt-1">{totalReorderMoves}</div>
                    </div>
                    <div className="p-3 rounded-xl bg-[#0B0B0D] border border-white/[0.07]">
                      <div className="flex items-center gap-1 text-[10px] text-[#8A8C84]">
                        <Tag className="w-3 h-3 text-emerald-400" /> Emojis
                      </div>
                      <div className="text-lg font-extrabold text-white mt-1">
                        {plan.metadata_updates.length}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-[#0B0B0D] border border-white/[0.07]">
                      <div className="flex items-center gap-1 text-[10px] text-[#8A8C84]">
                        <Trash2 className="w-3 h-3 text-rose-400" /> Deletes
                      </div>
                      <div className="text-lg font-extrabold text-white mt-1">{plan.removals.length}</div>
                    </div>
                  </div>

                  {plan.modified_packs.length > 0 && (
                    <div className="text-xs text-[#9C9E96]">
                      Modified packs to sync:{' '}
                      <strong className="text-white">{plan.modified_packs.join(', ')}</strong>
                    </div>
                  )}

                  {plan.removals.length > 0 && (
                    <label className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/35 flex items-center gap-2.5 text-xs text-rose-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmDestructive}
                        onChange={(e) => setConfirmDestructive(e.target.checked)}
                        className="accent-rose-500"
                      />
                      <span>
                        Confirm permanently removing <strong>{plan.removals.length}</strong> sticker(s)
                        from Telegram (backup will be saved first)
                      </span>
                    </label>
                  )}

                  {plan.total_operations === 0 && (
                    <div className="p-6 rounded-2xl bg-[#0B0B0D] border border-white/[0.07] text-center text-xs text-[#8A8C84]">
                      Your draft matches live Telegram packs — nothing to sync!
                    </div>
                  )}
                </>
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

        {/* Footer */}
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
                    starting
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
