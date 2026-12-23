import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  FolderInput,
  Link2,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  DuplicateMatch,
  LoadedPack,
  ReplacementSuggestion,
  StickerAnalysis,
  StickerItem,
} from '../types';

interface InspectorPanelProps {
  sticker: StickerItem;
  pack: LoadedPack;
  index: number;
  allPacks: LoadedPack[];
  analysis?: StickerAnalysis;
  allDocIds: string[];
  stickerLookup: Map<string, { sticker: StickerItem; packTitle: string; packSlug: string; index: number }>;
  onClose: () => void;
  onUpdateMeta: (docId: string, emojis: string[], keywords: string[]) => void;
  onMoveToPack: (docId: string, targetPack: string) => void;
  onMoveToPosition: (docId: string, newPos1Based: number) => void;
  onSwapWith: (docIdA: string, docIdB: string) => void;
  onPlaceAdjacent: (anchorDocId: string, moveDocId: string) => void;
  onSmartSwapAdjacent: (anchorDocId: string, incomingDocId: string, replacementDocId: string) => void;
  onJumpTo: (docId: string) => void;
  onRemove: (docId: string) => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  sticker,
  pack,
  index,
  allPacks,
  analysis,
  allDocIds,
  stickerLookup,
  onClose,
  onUpdateMeta,
  onMoveToPack,
  onMoveToPosition,
  onSwapWith,
  onPlaceAdjacent,
  onSmartSwapAdjacent,
  onJumpTo,
  onRemove,
}) => {
  const [backdrop, setBackdrop] = useState<'checker' | 'white' | 'dark'>('checker');
  const [emojiInput, setEmojiInput] = useState(sticker.emojis.join(' '));
  const [kwInput, setKwInput] = useState('');
  const [posInput, setPosInput] = useState(String(index + 1));
  const [similar, setSimilar] = useState<DuplicateMatch[]>([]);
  const [loadingSim, setLoadingSim] = useState(false);
  const [smartSwapTargetId, setSmartSwapTargetId] = useState<string | null>(null);
  const [replacements, setReplacements] = useState<ReplacementSuggestion[]>([]);
  const [loadingRepl, setLoadingRepl] = useState(false);

  const openSmartSwap = (incomingDocId: string) => {
    const incomingInfo = stickerLookup.get(incomingDocId);
    if (!incomingInfo) return;
    const srcPack = allPacks.find((p) => p.short_name === incomingInfo.packSlug);
    if (!srcPack) return;
    setSmartSwapTargetId(incomingDocId);
    setLoadingRepl(true);
    api
      .suggestReplacements({
        anchor_doc_id: sticker.doc_id,
        incoming_doc_id: incomingDocId,
        target_pack_doc_ids: pack.stickers.map((s) => s.doc_id),
        source_pack_doc_ids: srcPack.stickers.map((s) => s.doc_id),
        top_k: 3,
      })
      .then(setReplacements)
      .catch(() => setReplacements([]))
      .finally(() => setLoadingRepl(false));
  };

  useEffect(() => {
    setEmojiInput(sticker.emojis.join(' '));
    setPosInput(String(index + 1));
  }, [sticker.doc_id, sticker.emojis, index]);

  useEffect(() => {
    let cancelled = false;
    setLoadingSim(true);
    api
      .findSimilar(sticker.doc_id, allDocIds, 9)
      .then((res) => {
        if (!cancelled) setSimilar(res);
      })
      .catch(() => {
        if (!cancelled) setSimilar([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSim(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sticker.doc_id, allDocIds]);

  const handleSaveEmojis = () => {
    // Split emojis nicely by whitespace or grapheme-like segments
    const tokens = emojiInput
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    onUpdateMeta(sticker.doc_id, tokens.length ? tokens : ['😀'], sticker.keywords);
  };

  const handleAddKeyword = (e: React.FormEvent) => {
    e.preventDefault();
    const parts = kwInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!parts.length) return;
    const merged = Array.from(new Set([...sticker.keywords, ...parts]));
    onUpdateMeta(sticker.doc_id, sticker.emojis, merged);
    setKwInput('');
  };

  const handleRemoveKeyword = (kw: string) => {
    onUpdateMeta(
      sticker.doc_id,
      sticker.emojis,
      sticker.keywords.filter((k) => k !== kw)
    );
  };

  const handlePosSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = parseInt(posInput, 10);
    if (!Number.isNaN(n) && n >= 1 && n <= pack.stickers.length) {
      onMoveToPosition(sticker.doc_id, n);
    }
  };

  return (
    <aside className="w-80 shrink-0 border-l border-white/[0.06] bg-[#0e0e11] flex flex-col h-full overflow-hidden">
      <div className="px-5 py-3.5 border-b border-white/[0.05] flex items-center justify-between">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-white truncate tabular-nums">
            Slot #{index + 1}
          </div>
          <div className="text-[11px] text-zinc-500 truncate">{pack.title}</div>
        </div>
        <button
          onClick={onClose}
          className="p-1.5 rounded-full text-zinc-500 hover:text-white hover:bg-white/[0.06] transition cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Preview box */}
        <div>
          <div
            className={`h-48 rounded-xl border border-zinc-800 flex items-center justify-center p-3 overflow-hidden ${
              backdrop === 'checker'
                ? 'checkerboard'
                : backdrop === 'white'
                  ? 'bg-white'
                  : 'bg-zinc-950'
            }`}
          >
            <img
              src={sticker.preview_url}
              alt="Sticker preview"
              className="max-h-full max-w-full object-contain"
            />
          </div>
          <div className="mt-2 flex items-center justify-between">
            <div className="flex items-center gap-1 bg-zinc-950 p-0.5 rounded-lg border border-zinc-800">
              {(['checker', 'white', 'dark'] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setBackdrop(b)}
                  className={`px-2 py-0.5 rounded text-[10px] capitalize cursor-pointer ${
                    backdrop === b ? 'bg-zinc-800 text-white' : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  {b}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => onRemove(sticker.doc_id)}
              className="px-2 py-1 rounded-lg text-[11px] text-rose-400 hover:bg-rose-500/15 flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove
            </button>
          </div>
        </div>

        {/* Quick Move Pack & Position */}
        <div className="grid grid-cols-3 gap-2">
          <div className="col-span-2">
            <label className="block text-[11px] text-zinc-400 mb-1 flex items-center gap-1">
              <FolderInput className="w-3 h-3" /> Pack
            </label>
            <select
              value={pack.short_name}
              onChange={(e) => onMoveToPack(sticker.doc_id, e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white focus:outline-none focus:border-violet-500"
            >
              {allPacks.map((p) => (
                <option key={p.short_name} value={p.short_name}>
                  {p.title} ({p.stickers.length}/120)
                </option>
              ))}
            </select>
          </div>
          <form onSubmit={handlePosSubmit}>
            <label className="block text-[11px] text-zinc-400 mb-1">Slot #</label>
            <input
              type="number"
              min={1}
              max={pack.stickers.length}
              value={posInput}
              onChange={(e) => setPosInput(e.target.value)}
              onBlur={handlePosSubmit}
              className="w-full px-2 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono text-white focus:outline-none focus:border-violet-500"
            />
          </form>
        </div>

        {/* Visual Analysis Chips */}
        {analysis && (
          <div className="p-3 rounded-xl bg-zinc-950/70 border border-zinc-800/80 space-y-2">
            <div className="text-[11px] font-semibold text-zinc-300 uppercase tracking-wider">
              Visual Analysis
            </div>
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <span className="px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-200 capitalize">
                BG: {analysis.background_type}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-300">
                Alpha {Math.round(analysis.transparent_ratio * 100)}%
              </span>
              <span className="px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-300 flex items-center gap-1">
                <span
                  className="w-2.5 h-2.5 rounded-full border border-white/20"
                  style={{ backgroundColor: analysis.dominant_hex }}
                />
                {analysis.dominant_hex}
              </span>
              <span
                className={`px-2 py-0.5 rounded-md flex items-center gap-1 ${
                  analysis.has_text
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-emerald-500/15 text-emerald-300'
                }`}
              >
                <Type className="w-3 h-3" />
                {analysis.has_text ? 'Has Text' : 'No Text'}
              </span>
            </div>
            {analysis.detected_text && (
              <div className="text-[11px] text-zinc-400 bg-zinc-900 rounded-lg p-2 border border-zinc-800/80">
                <span className="text-zinc-500">OCR: </span>"{analysis.detected_text}"
              </div>
            )}
          </div>
        )}

        {/* Emojis & Keywords Editor */}
        <div className="space-y-3">
          <div>
            <label className="block text-[11px] font-medium text-zinc-400 mb-1">
              Emojis (space-separated)
            </label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={emojiInput}
                onChange={(e) => setEmojiInput(e.target.value)}
                onBlur={handleSaveEmojis}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white focus:outline-none focus:border-violet-500"
              />
              <button
                type="button"
                onClick={handleSaveEmojis}
                className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer"
              >
                Save
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-zinc-400 mb-1">
              Search Keywords
            </label>
            <div className="flex flex-wrap gap-1 mb-2">
              {sticker.keywords.map((kw) => (
                <span
                  key={kw}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-violet-500/15 border border-violet-500/30 text-violet-200 text-[11px]"
                >
                  {kw}
                  <button
                    type="button"
                    onClick={() => handleRemoveKeyword(kw)}
                    className="hover:text-white cursor-pointer"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </span>
              ))}
              {sticker.keywords.length === 0 && (
                <span className="text-[11px] text-zinc-500">No keywords yet</span>
              )}
            </div>
            <form onSubmit={handleAddKeyword} className="flex gap-1.5">
              <input
                type="text"
                value={kwInput}
                onChange={(e) => setKwInput(e.target.value)}
                placeholder="Add keyword(s), comma-separated"
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white focus:outline-none focus:border-violet-500"
              />
              <button
                type="submit"
                className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        </div>

        {/* Visually Similar Stickers */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-semibold text-zinc-300 uppercase tracking-wider flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-violet-400" />
              Similar Across Packs
            </span>
            {loadingSim && <Loader2 className="w-3.5 h-3.5 animate-spin text-zinc-500" />}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {similar.map((m) => {
              const info = stickerLookup.get(m.doc_id);
              if (!info) return null;
              const isSamePack = info.packSlug === pack.short_name;
              const alreadyNext = isSamePack && Math.abs(info.index - index) <= 1;
              return (
                <div
                  key={m.doc_id}
                  className="group relative rounded-lg border border-white/[0.08] bg-[#141418] overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => onJumpTo(m.doc_id)}
                    className="w-full aspect-square checkerboard p-1 flex items-center justify-center cursor-pointer"
                    title={`${info.packTitle} #${info.index + 1} (${Math.round(m.similarity * 100)}% match)`}
                  >
                    <img
                      src={info.sticker.preview_url}
                      alt=""
                      className="max-w-full max-h-full object-contain"
                    />
                  </button>
                  <div className="px-1 py-0.5 flex items-center justify-between text-[9px] text-[#9C9E96] bg-[#0B0B0D]">
                    <span className="font-mono-code">{Math.round(m.similarity * 100)}%</span>
                    <div className="flex items-center gap-1">
                      {isSamePack && !alreadyNext && (
                        <button
                          type="button"
                          onClick={() => onPlaceAdjacent(sticker.doc_id, m.doc_id)}
                          title={`Place right next to #${index + 1}`}
                          className="text-[#D7FA79] hover:text-white cursor-pointer"
                        >
                          <Link2 className="w-2.5 h-2.5" />
                        </button>
                      )}
                      {!isSamePack && pack.is_owned && (
                        <button
                          type="button"
                          onClick={() =>
                            pack.stickers.length < 120
                              ? onPlaceAdjacent(sticker.doc_id, m.doc_id)
                              : openSmartSwap(m.doc_id)
                          }
                          title={
                            pack.stickers.length < 120
                              ? `Move into ${pack.title} next to #${index + 1}`
                              : `Smart Swap into ${pack.title} (suggests best replacement)`
                          }
                          className="text-[#D7FA79] hover:text-white cursor-pointer"
                        >
                          <Sparkles className="w-2.5 h-2.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onSwapWith(sticker.doc_id, m.doc_id)}
                        title="Direct swap positions"
                        className="text-sky-300 hover:text-white cursor-pointer"
                      >
                        <ArrowLeftRight className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Inline Smart Replacement Picker when bringing a sticker into a full 120/120 pack */}
          {smartSwapTargetId && (
            <div className="mt-3 p-2.5 rounded-xl bg-[#0B0B0D] border border-[#D7FA79]/40 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold text-[#D7FA79]">Pick Replacement to Send Out</span>
                <button
                  type="button"
                  onClick={() => setSmartSwapTargetId(null)}
                  className="text-[#8A8C84] hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
              {loadingRepl ? (
                <div className="py-2 text-center text-[11px] text-[#8A8C84]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin inline mr-1 text-[#D7FA79]" />
                  Finding standalone replacements...
                </div>
              ) : (
                <div className="space-y-1.5">
                  {replacements.map((rep) => {
                    const rInfo = stickerLookup.get(rep.doc_id);
                    if (!rInfo) return null;
                    return (
                      <button
                        key={rep.doc_id}
                        type="button"
                        onClick={() => {
                          onSmartSwapAdjacent(sticker.doc_id, smartSwapTargetId, rep.doc_id);
                          setSmartSwapTargetId(null);
                        }}
                        className="w-full p-1.5 rounded-lg bg-[#141418] hover:bg-[#D7FA79]/15 border border-white/[0.08] hover:border-[#D7FA79] flex items-center gap-2 text-left cursor-pointer"
                      >
                        <img
                          src={rInfo.sticker.preview_url}
                          alt=""
                          className="w-9 h-9 rounded checkerboard p-0.5 object-contain shrink-0"
                        />
                        <div className="min-w-0 flex-1 text-[10px]">
                          <div className="text-white font-semibold">
                            #{rInfo.index + 1} · Loner {Math.round(rep.independence_score * 100)}% · Fit{' '}
                            {Math.round(rep.fit_score * 100)}%
                          </div>
                          <div className="text-[#8A8C84] truncate">{rep.reason}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};
