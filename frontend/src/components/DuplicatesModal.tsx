import React, { useEffect, useState } from 'react';
import { Copy, ExternalLink, Loader2, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { DuplicateGroup, StickerItem } from '../types';

interface DuplicatesModalProps {
  allDocIds: string[];
  stickerLookup: Map<string, { sticker: StickerItem; packTitle: string; packSlug: string; index: number }>;
  onClose: () => void;
  onRemoveSticker: (docId: string) => void;
  onJumpTo: (docId: string) => void;
  onGroupsUpdated: (groups: DuplicateGroup[]) => void;
}

export const DuplicatesModal: React.FC<DuplicatesModalProps> = ({
  allDocIds,
  stickerLookup,
  onClose,
  onRemoveSticker,
  onJumpTo,
  onGroupsUpdated,
}) => {
  const [threshold, setThreshold] = useState(0.84);
  const [loading, setLoading] = useState(true);
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      api
        .findDuplicates(allDocIds, threshold)
        .then((res) => {
          if (!cancelled) {
            setGroups(res);
            onGroupsUpdated(res);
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

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-4xl bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl flex flex-col max-h-[88vh] overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Copy className="w-5 h-5 text-rose-400" />
            <div>
              <h2 className="text-base font-semibold text-white">
                Duplicate &amp; Near-Duplicate Finder
              </h2>
              <p className="text-xs text-zinc-400">
                Scans across all loaded packs using perceptual hashes + visual embeddings
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Threshold slider */}
        <div className="px-5 py-3 border-b border-zinc-800/80 bg-zinc-950/60 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 flex-1">
            <span className="text-xs text-zinc-300 font-medium whitespace-nowrap">
              Similarity Threshold:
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
          <div className="text-xs text-zinc-400">
            {loading ? (
              <span className="flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Scanning...
              </span>
            ) : (
              <span>
                Found <strong className="text-white">{groups.length}</strong> group(s)
              </span>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {!loading && groups.length === 0 && (
            <div className="py-16 text-center text-sm text-zinc-500">
              No duplicates found at {Math.round(threshold * 100)}% similarity. Try lowering the
              slider to find looser meme variations!
            </div>
          )}

          {groups.map((grp, gIdx) => (
            <div
              key={grp.id}
              className="p-4 rounded-xl bg-zinc-950/80 border border-zinc-800 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-300">
                  Match Group #{gIdx + 1} &middot; {grp.members.length} stickers
                </span>
                <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30">
                  Up to {Math.round(grp.max_similarity * 100)}% similar
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3">
                {grp.members.map((m) => {
                  const info = stickerLookup.get(m.doc_id);
                  if (!info) return null;
                  return (
                    <div
                      key={m.doc_id}
                      className="rounded-xl border border-zinc-800 bg-zinc-900 overflow-hidden flex flex-col"
                    >
                      <div className="aspect-square checkerboard p-2 flex items-center justify-center">
                        <img
                          src={info.sticker.preview_url}
                          alt=""
                          className="max-h-full max-w-full object-contain"
                        />
                      </div>
                      <div className="p-2 text-[11px] space-y-1.5 border-t border-zinc-800">
                        <div className="font-medium text-zinc-200 truncate" title={info.packTitle}>
                          {info.packTitle}
                        </div>
                        <div className="flex items-center justify-between text-zinc-400 font-mono text-[10px]">
                          <span>#{info.index + 1}</span>
                          <span>{Math.round(m.similarity * 100)}%</span>
                        </div>
                        <div className="flex gap-1 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              onJumpTo(m.doc_id);
                              onClose();
                            }}
                            className="flex-1 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 flex items-center justify-center gap-1 text-[10px] cursor-pointer"
                          >
                            <ExternalLink className="w-2.5 h-2.5" />
                            View
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveSticker(m.doc_id)}
                            className="flex-1 py-1 rounded bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 flex items-center justify-center gap-1 text-[10px] cursor-pointer"
                          >
                            <Trash2 className="w-2.5 h-2.5" />
                            Remove
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
