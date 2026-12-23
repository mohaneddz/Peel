import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Columns2,
  Copy,
  ExternalLink,
  Loader2,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { DuplicateGroup, StickerAnalysis, StickerItem } from '../types';

interface DuplicatesModalProps {
  allDocIds: string[];
  stickerLookup: Map<string, { sticker: StickerItem; packTitle: string; packSlug: string; index: number }>;
  analysisMap: Record<string, StickerAnalysis>;
  onClose: () => void;
  onRemoveSticker: (docId: string) => void;
  onJumpTo: (docId: string) => void;
  onGroupsUpdated: (groups: DuplicateGroup[]) => void;
  onRetainPair: (docIds: string[], retained: boolean) => Promise<void>;
}

const KIND_BADGE: Record<DuplicateGroup['kind'], { label: string; cls: string }> = {
  exact_duplicate: { label: 'Exact Duplicate', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
  near_duplicate: { label: 'Near Duplicate', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  meme_variation: { label: 'Meme Text Variation', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40' },
};

export const DuplicatesModal: React.FC<DuplicatesModalProps> = ({
  allDocIds,
  stickerLookup,
  analysisMap,
  onClose,
  onRemoveSticker,
  onJumpTo,
  onGroupsUpdated,
  onRetainPair,
}) => {
  const [threshold, setThreshold] = useState(0.84);
  const [includeVariations, setIncludeVariations] = useState(true);
  const [showRetained, setShowRetained] = useState(false);
  const [loading, setLoading] = useState(true);
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [compareIds, setCompareIds] = useState<[string, string] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      api
        .findDuplicates(allDocIds, threshold, includeVariations)
        .then((res) => {
          if (!cancelled) {
            setGroups(res);
            onGroupsUpdated(res.filter((g) => !g.is_retained && g.kind !== 'meme_variation'));
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [allDocIds, threshold, includeVariations, onGroupsUpdated]);

  const visibleGroups = groups.filter((g) => (showRetained ? true : !g.is_retained));

  const handleToggleRetain = async (grp: DuplicateGroup) => {
    const ids = grp.members.map((m) => m.doc_id);
    await onRetainPair(ids, !grp.is_retained);
    setGroups((prev) =>
      prev.map((g) => (g.id === grp.id ? { ...g, is_retained: !g.is_retained } : g))
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-5xl bg-[#111114] border border-white/[0.1] rounded-3xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Copy className="w-5 h-5 text-[#D7FA79]" />
            <div>
              <h2 className="font-display font-extrabold text-lg text-white">
                DUPLICATES &amp; MEME VARIATIONS
              </h2>
              <p className="text-xs text-[#9C9E96]">
                Distinguishes exact/near duplicates from meme templates with different OCR captions
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full text-[#8A8C84] hover:text-white hover:bg-white/[0.08] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Controls */}
        <div className="px-6 py-3 border-b border-white/[0.06] bg-[#0E0E11] flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 min-w-[240px]">
            <span className="text-xs text-[#C4C6BC] font-semibold whitespace-nowrap">
              Similarity:
            </span>
            <input
              type="range"
              min={0.68}
              max={0.99}
              step={0.01}
              value={threshold}
              onChange={(e) => setThreshold(parseFloat(e.target.value))}
              className="flex-1 accent-[#D7FA79]"
            />
            <span className="text-xs font-mono-code px-2 py-0.5 rounded bg-[#D7FA79]/15 text-[#D7FA79] w-12 text-center">
              {Math.round(threshold * 100)}%
            </span>
          </div>

          <div className="flex items-center gap-4 text-xs">
            <label className="flex items-center gap-1.5 text-[#C4C6BC] cursor-pointer">
              <input
                type="checkbox"
                checked={includeVariations}
                onChange={(e) => setIncludeVariations(e.target.checked)}
                className="accent-[#D7FA79]"
              />
              Show Meme Variations
            </label>
            <label className="flex items-center gap-1.5 text-[#C4C6BC] cursor-pointer">
              <input
                type="checkbox"
                checked={showRetained}
                onChange={(e) => setShowRetained(e.target.checked)}
                className="accent-[#D7FA79]"
              />
              Show Retained
            </label>
            <div className="text-[#8A8C84] font-mono-code">
              {loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin inline text-[#D7FA79]" />
              ) : (
                `${visibleGroups.length} group(s)`
              )}
            </div>
          </div>
        </div>

        {/* Side-by-Side Comparison View */}
        {compareIds && (
          <div className="p-5 bg-[#0B0B0D] border-b border-[#D7FA79]/30">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold text-[#D7FA79] flex items-center gap-1.5">
                <Columns2 className="w-4 h-4" /> Side-by-Side Comparison
              </span>
              <button
                type="button"
                onClick={() => setCompareIds(null)}
                className="text-xs text-[#9C9E96] hover:text-white cursor-pointer"
              >
                Close comparison
              </button>
            </div>
            <div className="grid grid-cols-2 gap-4">
              {compareIds.map((did, sideIdx) => {
                const info = stickerLookup.get(did);
                const an = analysisMap[did];
                if (!info) return null;
                return (
                  <div
                    key={did}
                    className="p-3.5 rounded-2xl bg-[#131317] border border-white/[0.08] flex gap-4 items-center"
                  >
                    <div className="w-28 h-28 rounded-xl checkerboard p-2 flex items-center justify-center shrink-0">
                      <img
                        src={info.sticker.preview_url}
                        alt=""
                        className="max-w-full max-h-full object-contain"
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5 text-xs">
                      <div className="font-bold text-white truncate">
                        {info.packTitle} <span className="text-[#D7FA79]">#{info.index + 1}</span>
                      </div>
                      <div className="text-[11px] font-mono-code text-[#8A8C84]">
                        {an?.width ? `${an.width}×${an.height}` : ''} &middot;{' '}
                        {(info.sticker.file_size / 1024).toFixed(1)} KB &middot;{' '}
                        {an?.background_type || 'unknown'}
                      </div>
                      {an?.detected_text && (
                        <div className="text-[11px] text-[#E2E4DC] bg-white/[0.04] rounded-lg px-2 py-1 truncate">
                          OCR: "{an.detected_text}"
                        </div>
                      )}
                      <div className="flex gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            const other = compareIds[sideIdx === 0 ? 1 : 0];
                            onRemoveSticker(other);
                            setCompareIds(null);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[#D7FA79] text-[#141512] font-extrabold text-[11px] cursor-pointer"
                        >
                          Keep This (Delete Other)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onRetainPair(compareIds, true);
                            setCompareIds(null);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-white/[0.07] text-white font-semibold text-[11px] cursor-pointer"
                        >
                          Keep Both
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Groups list */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {!loading && visibleGroups.length === 0 && (
            <div className="py-16 text-center text-sm text-[#8A8C84]">
              No duplicate groups found at {Math.round(threshold * 100)}% similarity.
            </div>
          )}

          {visibleGroups.map((grp, gIdx) => {
            const badge = KIND_BADGE[grp.kind];
            return (
              <div
                key={grp.id}
                className={`p-4 rounded-2xl border space-y-3 ${
                  grp.is_retained
                    ? 'bg-[#0E0E11]/60 border-white/[0.05] opacity-65'
                    : 'bg-[#0B0B0D] border-white/[0.08]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-white">
                      Group #{gIdx + 1} &middot; {grp.members.length} stickers
                    </span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${badge.cls}`}>
                      {badge.label}
                    </span>
                    <span className="text-[11px] font-mono-code text-[#8A8C84]">
                      {Math.round(grp.max_similarity * 100)}% match
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {grp.members.length >= 2 && (
                      <button
                        type="button"
                        onClick={() => setCompareIds([grp.members[0].doc_id, grp.members[1].doc_id])}
                        className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-semibold text-white flex items-center gap-1 cursor-pointer"
                      >
                        <Columns2 className="w-3 h-3 text-[#D7FA79]" />
                        Compare Side-by-Side
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleToggleRetain(grp)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer ${
                        grp.is_retained
                          ? 'bg-[#D7FA79]/15 border-[#D7FA79]/50 text-[#D7FA79]'
                          : 'bg-white/[0.04] border-white/[0.09] text-[#C4C6BC] hover:text-white'
                      }`}
                    >
                      {grp.is_retained ? (
                        <>
                          <CheckCircle2 className="w-3 h-3" /> Retained (Undo)
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="w-3 h-3" /> Keep Both (Remember)
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3">
                  {grp.members.map((m) => {
                    const info = stickerLookup.get(m.doc_id);
                    const an = analysisMap[m.doc_id];
                    if (!info) return null;
                    return (
                      <div
                        key={m.doc_id}
                        className="rounded-xl border border-white/[0.07] bg-[#141418] overflow-hidden flex flex-col"
                      >
                        <div className="aspect-square checkerboard p-2 flex items-center justify-center">
                          <img
                            src={info.sticker.preview_url}
                            alt=""
                            className="max-h-full max-w-full object-contain"
                          />
                        </div>
                        <div className="p-2 text-[11px] space-y-1 border-t border-white/[0.05]">
                          <div className="font-semibold text-white truncate">{info.packTitle}</div>
                          <div className="flex items-center justify-between text-[#8A8C84] font-mono-code text-[10px]">
                            <span>#{info.index + 1}</span>
                            <span>{Math.round(m.similarity * 100)}%</span>
                          </div>
                          {an?.detected_text && (
                            <div
                              className="text-[10px] text-[#C4C6BC] truncate"
                              title={an.detected_text}
                            >
                              "{an.detected_text}"
                            </div>
                          )}
                          <div className="flex gap-1 pt-1">
                            <button
                              type="button"
                              onClick={() => { onJumpTo(m.doc_id); onClose(); }}
                              className="flex-1 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-white flex items-center justify-center gap-1 text-[10px] cursor-pointer"
                            >
                              <ExternalLink className="w-2.5 h-2.5" /> View
                            </button>
                            <button
                              type="button"
                              onClick={() => onRemoveSticker(m.doc_id)}
                              className="flex-1 py-1 rounded bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 flex items-center justify-center gap-1 text-[10px] cursor-pointer"
                            >
                              <Trash2 className="w-2.5 h-2.5" /> Delete
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
