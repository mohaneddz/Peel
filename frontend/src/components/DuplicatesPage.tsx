import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  Columns2,
  ExternalLink,
  Link2,
  Loader2,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  DuplicateGroup,
  LoadedPack,
  ReplacementSuggestion,
  StickerAnalysis,
  StickerItem,
} from '../types';

interface DuplicatesPageProps {
  allDocIds: string[];
  packs: LoadedPack[];
  stickerLookup: Map<string, { sticker: StickerItem; packTitle: string; packSlug: string; index: number }>;
  analysisMap: Record<string, StickerAnalysis>;
  onRemoveSticker: (docId: string) => void;
  onJumpTo: (docId: string) => void;
  onPlaceAdjacent: (anchorDocId: string, moveDocId: string) => void;
  onSmartSwapAdjacent: (anchorDocId: string, incomingDocId: string, replacementDocId: string) => void;
  onGroupsUpdated: (groups: DuplicateGroup[]) => void;
  onRetainPair: (docIds: string[], retained: boolean) => Promise<void>;
}

const KIND_BADGE: Record<DuplicateGroup['kind'], { label: string; cls: string }> = {
  exact_duplicate: { label: 'Exact', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
  near_duplicate: { label: 'Near', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  meme_variation: { label: 'Meme Variation', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40' },
};

export const DuplicatesPage: React.FC<DuplicatesPageProps> = ({
  allDocIds,
  packs,
  stickerLookup,
  analysisMap,
  onRemoveSticker,
  onJumpTo,
  onPlaceAdjacent,
  onSmartSwapAdjacent,
  onGroupsUpdated,
  onRetainPair,
}) => {
  const [threshold, setThreshold] = useState(0.84);
  const [kindFilter, setKindFilter] = useState<'all' | 'dupes_only' | 'variations_only'>('all');
  const [showRetained, setShowRetained] = useState(false);
  const [loading, setLoading] = useState(true);
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [compareIds, setCompareIds] = useState<[string, string] | null>(null);
  const [swapDir, setSwapDir] = useState<'right_into_left' | 'left_into_right'>('right_into_left');
  const [replacements, setReplacements] = useState<ReplacementSuggestion[]>([]);
  const [loadingRepl, setLoadingRepl] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      api
        .findDuplicates(allDocIds, threshold, true)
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
  }, [allDocIds, threshold, onGroupsUpdated]);

  useEffect(() => {
    if (!compareIds) {
      setReplacements([]);
      return;
    }
    const leftInfo = stickerLookup.get(compareIds[0]);
    const rightInfo = stickerLookup.get(compareIds[1]);
    if (!leftInfo || !rightInfo || leftInfo.packSlug === rightInfo.packSlug) {
      setReplacements([]);
      return;
    }
    const anchor = swapDir === 'right_into_left' ? leftInfo : rightInfo;
    const incoming = swapDir === 'right_into_left' ? rightInfo : leftInfo;
    const targetPack = packs.find((p) => p.short_name === anchor.packSlug);
    const sourcePack = packs.find((p) => p.short_name === incoming.packSlug);
    if (!targetPack || !sourcePack) return;

    let cancelled = false;
    setLoadingRepl(true);
    api
      .suggestReplacements({
        anchor_doc_id: anchor.sticker.doc_id,
        incoming_doc_id: incoming.sticker.doc_id,
        target_pack_doc_ids: targetPack.stickers.map((s) => s.doc_id),
        source_pack_doc_ids: sourcePack.stickers.map((s) => s.doc_id),
        top_k: 4,
      })
      .then((res) => {
        if (!cancelled) setReplacements(res);
      })
      .catch(() => {
        if (!cancelled) setReplacements([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingRepl(false);
      });
    return () => {
      cancelled = true;
    };
  }, [compareIds, swapDir, packs, stickerLookup]);

  const visibleGroups = groups.filter((g) => {
    if (!showRetained && g.is_retained) return false;
    if (kindFilter === 'dupes_only' && g.kind === 'meme_variation') return false;
    if (kindFilter === 'variations_only' && g.kind !== 'meme_variation') return false;
    return true;
  });

  const handleToggleRetain = async (grp: DuplicateGroup) => {
    const ids = grp.members.map((m) => m.doc_id);
    await onRetainPair(ids, !grp.is_retained);
    setGroups((prev) =>
      prev.map((g) => (g.id === grp.id ? { ...g, is_retained: !g.is_retained } : g))
    );
  };

  const leftInfo = compareIds ? stickerLookup.get(compareIds[0]) : null;
  const rightInfo = compareIds ? stickerLookup.get(compareIds[1]) : null;
  const samePackCompare = Boolean(leftInfo && rightInfo && leftInfo.packSlug === rightInfo.packSlug);
  const leftPackObj = leftInfo ? packs.find((p) => p.short_name === leftInfo.packSlug) : null;
  const rightPackObj = rightInfo ? packs.find((p) => p.short_name === rightInfo.packSlug) : null;

  const dupeCount = groups.filter((g) => !g.is_retained && g.kind !== 'meme_variation').length;
  const varCount = groups.filter((g) => !g.is_retained && g.kind === 'meme_variation').length;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Control Strip */}
      <div className="px-6 pb-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-[#131317] border border-white/[0.08]">
            <span className="text-[11px] font-semibold text-[#C4C6BC]">Similarity</span>
            <input
              type="range"
              min={0.68}
              max={0.99}
              step={0.01}
              value={threshold}
              onChange={(e) => setThreshold(parseFloat(e.target.value))}
              className="w-28"
            />
            <span className="text-[11px] font-mono-code text-[#D7FA79] font-bold w-9 text-right">
              {Math.round(threshold * 100)}%
            </span>
          </div>

          <div className="flex items-center gap-1 bg-[#131317] p-0.5 rounded-xl border border-white/[0.08]">
            {(
              [
                ['all', `All (${dupeCount + varCount})`],
                ['dupes_only', `True Dupes (${dupeCount})`],
                ['variations_only', `Meme Variations (${varCount})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setKindFilter(id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                  kindFilter === id
                    ? 'bg-[#D7FA79] text-[#141512]'
                    : 'text-[#9C9E96] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <label className="flex items-center gap-1.5 text-[#C4C6BC] cursor-pointer">
            <input
              type="checkbox"
              checked={showRetained}
              onChange={(e) => setShowRetained(e.target.checked)}
            />
            Show Retained
          </label>
          <span className="font-mono-code text-[11px] text-[#8A8C84]">
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin inline text-[#D7FA79]" />
            ) : (
              `${visibleGroups.length} group(s)`
            )}
          </span>
        </div>
      </div>

      {/* Split-Pane Main Body: Scrollable Groups Left + Sticky Compare/Smart Swap Right */}
      <div className="flex-1 flex min-h-0 overflow-hidden px-6 pb-6 gap-5">
        <div className="flex-1 overflow-y-auto space-y-3.5 pr-1 min-w-0">
          {!loading && visibleGroups.length === 0 && (
            <div className="py-20 rounded-3xl bg-[#111114] border border-white/[0.07] text-center text-xs text-[#8A8C84]">
              No matching groups at {Math.round(threshold * 100)}% similarity. Try lowering the
              slider to discover looser meme families!
            </div>
          )}

          {visibleGroups.map((grp, gIdx) => {
            const badge = KIND_BADGE[grp.kind];
            const first = grp.members[0] ? stickerLookup.get(grp.members[0].doc_id) : null;
            const second = grp.members[1] ? stickerLookup.get(grp.members[1].doc_id) : null;
            const isSamePack = Boolean(first && second && first.packSlug === second.packSlug);
            const alreadyAdjacent =
              isSamePack && first && second && Math.abs(first.index - second.index) <= 1;
            const isActiveCompare =
              compareIds &&
              first &&
              second &&
              compareIds[0] === first.sticker.doc_id &&
              compareIds[1] === second.sticker.doc_id;

            return (
              <div
                key={grp.id}
                className={`p-4 rounded-2xl border space-y-3 transition ${
                  isActiveCompare
                    ? 'bg-[#161812] border-[#D7FA79]/70 shadow-[0_0_24px_rgba(215,250,121,0.08)]'
                    : grp.is_retained
                      ? 'bg-[#0E0E11]/60 border-white/[0.05] opacity-60'
                      : 'bg-[#111114] border-white/[0.08] hover:border-white/[0.14]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-white">
                      #{gIdx + 1} &middot; {grp.members.length} stickers
                    </span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${badge.cls}`}>
                      {badge.label}
                    </span>
                    <span className="text-[11px] font-mono-code text-[#8A8C84]">
                      {Math.round(grp.max_similarity * 100)}%
                    </span>
                    {!isSamePack && first && second && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/[0.05] text-[#C4C6BC]">
                        Cross-Pack
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    {isSamePack && !alreadyAdjacent && first && second && (
                      <button
                        type="button"
                        onClick={() => onPlaceAdjacent(first.sticker.doc_id, second.sticker.doc_id)}
                        className="px-2.5 py-1 rounded-lg bg-[#D7FA79] hover:bg-[#E3FF94] text-[#141512] text-[11px] font-extrabold flex items-center gap-1 cursor-pointer"
                      >
                        <Link2 className="w-3 h-3" />
                        Make Adjacent (#{first.index + 1} &amp; #{first.index + 2})
                      </button>
                    )}

                    {grp.members.length >= 2 && (
                      <button
                        type="button"
                        onClick={() => setCompareIds([grp.members[0].doc_id, grp.members[1].doc_id])}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 cursor-pointer ${
                          isActiveCompare
                            ? 'bg-[#D7FA79] text-[#141512] font-extrabold'
                            : 'bg-white/[0.07] hover:bg-white/[0.14] text-white'
                        }`}
                      >
                        <Columns2 className="w-3 h-3" />
                        {isSamePack ? 'Compare' : 'Smart Swap / Compare'}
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
                          <CheckCircle2 className="w-3 h-3" /> Retained
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="w-3 h-3" /> Keep Both
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2.5">
                  {grp.members.map((m) => {
                    const info = stickerLookup.get(m.doc_id);
                    const an = analysisMap[m.doc_id];
                    if (!info) return null;
                    return (
                      <div
                        key={m.doc_id}
                        className="w-[132px] rounded-xl border border-white/[0.07] bg-[#16161B] overflow-hidden flex flex-col"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (grp.members.length >= 2) {
                              const other = grp.members.find((x) => x.doc_id !== m.doc_id);
                              if (other) setCompareIds([m.doc_id, other.doc_id]);
                            }
                          }}
                          className="aspect-square checkerboard-subtle p-2 flex items-center justify-center cursor-pointer"
                        >
                          <img
                            src={info.sticker.preview_url}
                            alt=""
                            className="max-h-full max-w-full object-contain"
                          />
                        </button>
                        <div className="p-2 text-[10px] space-y-1 border-t border-white/[0.05]">
                          <div className="font-semibold text-white truncate">{info.packTitle}</div>
                          <div className="flex items-center justify-between text-[#8A8C84] font-mono-code">
                            <span>#{info.index + 1}</span>
                            <span>{Math.round(m.similarity * 100)}%</span>
                          </div>
                          {an?.detected_text && (
                            <div className="text-[#C4C6BC] truncate" title={an.detected_text}>
                              "{an.detected_text}"
                            </div>
                          )}
                          <div className="flex gap-1 pt-0.5">
                            <button
                              type="button"
                              onClick={() => onJumpTo(m.doc_id)}
                              className="flex-1 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-white flex items-center justify-center gap-0.5 cursor-pointer"
                            >
                              <ExternalLink className="w-2.5 h-2.5" /> View
                            </button>
                            <button
                              type="button"
                              onClick={() => onRemoveSticker(m.doc_id)}
                              className="flex-1 py-1 rounded bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 flex items-center justify-center gap-0.5 cursor-pointer"
                            >
                              <Trash2 className="w-2.5 h-2.5" /> Del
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

        {/* Sticky Right Comparison & Smart Swap Drawer */}
        {compareIds && leftInfo && rightInfo && (
          <aside className="w-[410px] shrink-0 rounded-3xl bg-[#111114] border border-[#D7FA79]/35 flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
              <span className="text-xs font-bold text-[#D7FA79] flex items-center gap-1.5">
                <Columns2 className="w-4 h-4" /> Compare &amp; Group
              </span>
              <button
                type="button"
                onClick={() => setCompareIds(null)}
                className="p-1 rounded-lg text-[#8A8C84] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Two stickers side by side */}
              <div className="grid grid-cols-2 gap-2.5">
                {[leftInfo, rightInfo].map((info, sideIdx) => {
                  const an = analysisMap[info.sticker.doc_id];
                  const other = sideIdx === 0 ? rightInfo : leftInfo;
                  const otherPack = sideIdx === 0 ? rightPackObj : leftPackObj;
                  const canDirectMove =
                    !samePackCompare && otherPack && otherPack.is_owned && otherPack.stickers.length < 120;
                  return (
                    <div
                      key={info.sticker.doc_id}
                      className="p-2.5 rounded-2xl bg-[#0B0B0D] border border-white/[0.08] space-y-2"
                    >
                      <div className="aspect-square checkerboard rounded-xl p-2 flex items-center justify-center">
                        <img
                          src={info.sticker.preview_url}
                          alt=""
                          className="max-w-full max-h-full object-contain"
                        />
                      </div>
                      <div className="text-[11px] font-bold text-white truncate">
                        {info.packTitle} <span className="text-[#D7FA79]">#{info.index + 1}</span>
                      </div>
                      <div className="text-[10px] font-mono-code text-[#8A8C84]">
                        {(info.sticker.file_size / 1024).toFixed(1)} KB &middot;{' '}
                        {an?.background_type || '?'}
                      </div>
                      {an?.detected_text && (
                        <div className="text-[10px] text-[#E2E4DC] bg-white/[0.04] rounded px-1.5 py-1 truncate">
                          "{an.detected_text}"
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onRemoveSticker(other.sticker.doc_id);
                          setCompareIds(null);
                        }}
                        className="w-full py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 font-bold text-[10px] cursor-pointer"
                      >
                        Keep This (Del Other)
                      </button>
                      {canDirectMove && (
                        <button
                          type="button"
                          onClick={() => {
                            onPlaceAdjacent(other.sticker.doc_id, info.sticker.doc_id);
                            setCompareIds(null);
                          }}
                          className="w-full py-1.5 rounded-lg bg-[#D7FA79] hover:bg-[#E3FF94] text-[#141512] font-extrabold text-[10px] cursor-pointer"
                        >
                          Move Next to #{other.index + 1}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {samePackCompare && Math.abs(leftInfo.index - rightInfo.index) > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    onPlaceAdjacent(leftInfo.sticker.doc_id, rightInfo.sticker.doc_id);
                    setCompareIds(null);
                  }}
                  className="w-full py-2.5 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] text-[#141512] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Link2 className="w-4 h-4" />
                  Place Next to Each Other (#{leftInfo.index + 1} &amp; #{leftInfo.index + 2})
                </button>
              )}

              {/* Smart Swap Suggestions */}
              {!samePackCompare && leftPackObj?.is_owned && rightPackObj?.is_owned && (
                <div className="p-3 rounded-2xl bg-[#0B0B0D] border border-white/[0.08] space-y-2.5">
                  <div className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#D7FA79]" />
                    Smart Swap &amp; Place Adjacent
                  </div>

                  <div className="grid grid-cols-2 gap-1 bg-[#131317] p-0.5 rounded-xl border border-white/[0.08] text-[10px]">
                    <button
                      type="button"
                      onClick={() => setSwapDir('right_into_left')}
                      className={`py-1 px-2 rounded-lg font-bold truncate cursor-pointer ${
                        swapDir === 'right_into_left'
                          ? 'bg-[#D7FA79] text-[#141512]'
                          : 'text-[#9C9E96] hover:text-white'
                      }`}
                    >
                      → {leftInfo.packTitle}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSwapDir('left_into_right')}
                      className={`py-1 px-2 rounded-lg font-bold truncate cursor-pointer ${
                        swapDir === 'left_into_right'
                          ? 'bg-[#D7FA79] text-[#141512]'
                          : 'text-[#9C9E96] hover:text-white'
                      }`}
                    >
                      → {rightInfo.packTitle}
                    </button>
                  </div>

                  {loadingRepl ? (
                    <div className="py-4 text-center text-xs text-[#8A8C84]">
                      <Loader2 className="w-4 h-4 animate-spin inline mr-1 text-[#D7FA79]" />
                      Scoring standalone replacements...
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {replacements.map((rep) => {
                        const repInfo = stickerLookup.get(rep.doc_id);
                        if (!repInfo) return null;
                        const anchorId =
                          swapDir === 'right_into_left'
                            ? leftInfo.sticker.doc_id
                            : rightInfo.sticker.doc_id;
                        const incomingId =
                          swapDir === 'right_into_left'
                            ? rightInfo.sticker.doc_id
                            : leftInfo.sticker.doc_id;
                        return (
                          <div
                            key={rep.doc_id}
                            className="p-2 rounded-xl bg-[#141418] border border-white/[0.07] flex items-center gap-2.5"
                          >
                            <img
                              src={repInfo.sticker.preview_url}
                              alt=""
                              className="w-11 h-11 rounded-lg checkerboard p-0.5 object-contain shrink-0"
                            />
                            <div className="min-w-0 flex-1 text-[10px]">
                              <div className="font-mono-code text-white font-bold">
                                #{repInfo.index + 1} &middot;{' '}
                                <span className="text-[#D7FA79]">
                                  Loner {Math.round(rep.independence_score * 100)}%
                                </span>{' '}
                                &middot;{' '}
                                <span className="text-sky-300">
                                  Fit {Math.round(rep.fit_score * 100)}%
                                </span>
                              </div>
                              <div className="text-[#8A8C84] truncate">{rep.reason}</div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                onSmartSwapAdjacent(anchorId, incomingId, rep.doc_id);
                                setCompareIds(null);
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-[#D7FA79] hover:bg-[#E3FF94] text-[#141512] text-[10px] font-extrabold shrink-0 flex items-center gap-1 cursor-pointer"
                            >
                              <ArrowLeftRight className="w-3 h-3" /> Swap
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
