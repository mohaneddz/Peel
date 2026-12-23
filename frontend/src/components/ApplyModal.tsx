import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ListOrdered,
  Loader2,
  Rocket,
  ShieldAlert,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { ApplyJobStatus, ApplyPlanResponse, LoadedPack } from '../types';

interface ApplyModalProps {
  packs: LoadedPack[];
  removedDocIds: string[];
  onClose: () => void;
  onCompleted: () => void;
}

export const ApplyModal: React.FC<ApplyModalProps> = ({
  packs,
  removedDocIds,
  onClose,
  onCompleted,
}) => {
  const [plan, setPlan] = useState<ApplyPlanResponse | null>(null);
  const [loadingPlan, setLoadingPlan] = useState(true);
  const [planError, setPlanError] = useState<string | null>(null);
  const [job, setJob] = useState<ApplyJobStatus | null>(null);
  const [starting, setStarting] = useState(false);

  const payload = {
    packs: packs.map((p) => ({
      short_name: p.short_name,
      stickers: p.stickers.map((s) => ({
        doc_id: s.doc_id,
        emojis: s.emojis,
        keywords: s.keywords,
      })),
    })),
    removed_doc_ids: removedDocIds,
  };

  useEffect(() => {
    let cancelled = false;
    setLoadingPlan(true);
    api
      .buildApplyPlan(payload)
      .then((res) => {
        if (!cancelled) setPlan(res);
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
  }, []);

  useEffect(() => {
    if (!job || job.status === 'completed' || job.status === 'failed') return;
    const timer = setInterval(async () => {
      try {
        const updated = await api.getApplyJob(job.job_id);
        setJob(updated);
        if (updated.status === 'completed') {
          onCompleted();
        }
      } catch {
        // ignore transient poll error
      }
    }, 700);
    return () => clearInterval(timer);
  }, [job, onCompleted]);

  const handleExecute = async () => {
    setStarting(true);
    try {
      const started = await api.executeApply(payload);
      setJob(started);
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Failed to start apply job');
    } finally {
      setStarting(false);
    }
  };

  const totalReorderMoves = plan?.reorders.reduce((acc, r) => acc + r.move_count, 0) || 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl flex flex-col max-h-[88vh] overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Rocket className="w-5 h-5 text-violet-400" />
            <div>
              <h2 className="text-base font-semibold text-white">Review &amp; Apply to Telegram</h2>
              <p className="text-xs text-zinc-400">
                Dry-run diff verified against live Telegram packs with automatic pre-apply backup
              </p>
            </div>
          </div>
          {(!job || job.status === 'completed' || job.status === 'failed') && (
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loadingPlan && (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-zinc-400 text-sm">
              <Loader2 className="w-6 h-6 animate-spin text-violet-400" />
              Comparing your draft with live Telegram packs...
            </div>
          )}

          {planError && (
            <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
              {planError}
            </div>
          )}

          {plan && !job && (
            <>
              {plan.blockers.length > 0 && (
                <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-300">
                    <ShieldAlert className="w-4 h-4" /> Cannot Apply Yet
                  </div>
                  {plan.blockers.map((b, i) => (
                    <p key={i} className="text-xs text-rose-200/90">
                      &bull; {b}
                    </p>
                  ))}
                </div>
              )}

              {plan.warnings.length > 0 && (
                <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                    <AlertTriangle className="w-4 h-4" /> Heads Up
                  </div>
                  {plan.warnings.map((w, i) => (
                    <p key={i} className="text-xs text-amber-200/90">
                      &bull; {w}
                    </p>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
                  <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                    <ArrowRightLeft className="w-3.5 h-3.5 text-violet-400" /> Transfers
                  </div>
                  <div className="text-xl font-bold text-white mt-1">{plan.transfers.length}</div>
                </div>
                <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
                  <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                    <ListOrdered className="w-3.5 h-3.5 text-cyan-400" /> Reorder Moves
                  </div>
                  <div className="text-xl font-bold text-white mt-1">{totalReorderMoves}</div>
                </div>
                <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
                  <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                    <Tag className="w-3.5 h-3.5 text-emerald-400" /> Meta Edits
                  </div>
                  <div className="text-xl font-bold text-white mt-1">
                    {plan.metadata_updates.length}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
                  <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                    <Trash2 className="w-3.5 h-3.5 text-rose-400" /> Removals
                  </div>
                  <div className="text-xl font-bold text-white mt-1">{plan.removals.length}</div>
                </div>
              </div>

              {plan.total_operations === 0 ? (
                <div className="p-6 rounded-xl bg-zinc-950/60 border border-zinc-800 text-center text-xs text-zinc-400">
                  Your draft matches live Telegram packs — nothing to apply!
                </div>
              ) : (
                <div className="p-3.5 rounded-xl bg-zinc-950/60 border border-zinc-800 space-y-2 text-xs text-zinc-300">
                  <div className="font-semibold text-zinc-200">Execution Breakdown</div>
                  {plan.reorders.map((r) => (
                    <div key={r.short_name} className="flex justify-between text-zinc-400">
                      <span>Reorder {r.short_name}</span>
                      <span className="font-mono text-zinc-200">
                        {r.move_count} LIS-minimal move(s)
                      </span>
                    </div>
                  ))}
                  {plan.transfers.length > 0 && (
                    <div className="flex justify-between text-zinc-400">
                      <span>Cross-pack transfers (copy-then-remove, preserves emojis &amp; keywords)</span>
                      <span className="font-mono text-zinc-200">{plan.transfers.length}</span>
                    </div>
                  )}
                  <div className="pt-2 border-t border-zinc-800 flex justify-between font-medium text-white">
                    <span>Total Telegram API operations</span>
                    <span className="font-mono">{plan.total_operations}</span>
                  </div>
                </div>
              )}
            </>
          )}

          {job && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {job.status === 'completed' ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                  ) : job.status === 'failed' ? (
                    <ShieldAlert className="w-5 h-5 text-rose-400" />
                  ) : (
                    <Loader2 className="w-5 h-5 animate-spin text-violet-400" />
                  )}
                  <span className="text-sm font-semibold text-white capitalize">
                    {job.status === 'completed'
                      ? 'Applied & Verified on Telegram!'
                      : job.status === 'failed'
                        ? 'Apply Failed'
                        : `Phase: ${job.phase}`}
                  </span>
                </div>
                <span className="text-xs font-mono text-violet-300">
                  {Math.round(job.progress)}%
                </span>
              </div>

              <div className="h-2 w-full bg-zinc-800 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    job.status === 'failed'
                      ? 'bg-rose-500'
                      : job.status === 'completed'
                        ? 'bg-emerald-500'
                        : 'bg-violet-500'
                  }`}
                  style={{ width: `${job.progress}%` }}
                />
              </div>

              {job.error && (
                <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                  {job.error}
                </div>
              )}

              <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 max-h-60 overflow-y-auto font-mono text-[11px] text-zinc-300 space-y-1">
                {job.logs.map((line, i) => (
                  <div key={i} className="leading-relaxed">
                    {line}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-zinc-800 bg-zinc-950/60 flex items-center justify-end gap-2">
          {!job ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!plan || !plan.can_apply || plan.total_operations === 0 || starting}
                onClick={handleExecute}
                className="px-5 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
              >
                {starting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Apply {plan?.total_operations || 0} Changes to Telegram
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={job.status === 'running' || job.status === 'pending'}
              onClick={onClose}
              className="px-5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {job.status === 'completed' ? 'Done' : 'Close'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
