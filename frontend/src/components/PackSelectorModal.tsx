import React, { useMemo, useState } from 'react';
import { Check, Loader2, Search, Sparkles, X } from 'lucide-react';
import type { PackSummary } from '../types';

interface PackSelectorModalProps {
  packs: PackSummary[];
  initialSelected: string[];
  loading: boolean;
  onLoad: (shortNames: string[]) => void;
  onClose?: () => void;
}

const PackIcon: React.FC<{ pack: PackSummary }> = ({ pack }) => {
  const [loaded, setLoaded] = useState(false);
  const [errored, setErrored] = useState(false);

  return (
    <div className="w-13 h-13 rounded-2xl bg-white/[0.04] border border-white/[0.06] flex items-center justify-center overflow-hidden shrink-0 relative">
      {!loaded && !errored && (
        <div className="absolute inset-0 bg-white/[0.03] animate-pulse" />
      )}
      {!errored && pack.icon_url ? (
        <img
          src={pack.icon_url}
          alt={pack.title}
          loading="lazy"
          onLoad={() => setLoaded(true)}
          onError={() => setErrored(true)}
          className={`w-11 h-11 object-contain transition-opacity duration-200 ${
            loaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      ) : (
        <Sparkles className="w-5 h-5 text-zinc-600" />
      )}
    </div>
  );
};

export const PackSelectorModal: React.FC<PackSelectorModalProps> = ({
  packs,
  initialSelected,
  loading,
  onLoad,
  onClose,
}) => {
  const [selected, setSelected] = useState<string[]>(initialSelected);
  const [query, setQuery] = useState('');

  const regularPacks = useMemo(
    () => packs.filter((p) => !p.is_emojis),
    [packs]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return regularPacks;
    return regularPacks.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.short_name.toLowerCase().includes(q)
    );
  }, [regularPacks, query]);

  const toggle = (slug: string) => {
    setSelected((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]
    );
  };

  const totalStickers = useMemo(
    () =>
      packs
        .filter((p) => selected.includes(p.short_name))
        .reduce((acc, p) => acc + p.count, 0),
    [packs, selected]
  );

  const allVisibleSelected =
    filtered.length > 0 && filtered.every((p) => selected.includes(p.short_name));

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-5">
      <div className="w-full max-w-2xl bg-[#111114] border border-white/[0.08] rounded-3xl shadow-[0_24px_80px_rgba(0,0,0,0.65)] flex flex-col max-h-[84vh] overflow-hidden">
        {/* Header */}
        <div className="px-6 pt-6 pb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-white">
              Choose Sticker Packs
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Select the packs you want to open in your workspace
            </p>
          </div>
          {onClose && (
            <button
              onClick={onClose}
              className="p-2 rounded-full text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Search & Quick Toggle */}
        <div className="px-6 pb-4 flex items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your packs..."
              className="w-full pl-9 pr-4 py-2 rounded-xl bg-white/[0.04] border border-white/[0.06] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/60 focus:bg-white/[0.06] transition"
            />
          </div>
          <button
            type="button"
            onClick={() =>
              setSelected(allVisibleSelected ? [] : filtered.map((p) => p.short_name))
            }
            className="px-3.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] text-xs text-zinc-300 font-medium transition cursor-pointer"
          >
            {allVisibleSelected ? 'Deselect All' : 'Select All'}
          </button>
        </div>

        {/* Pack Grid */}
        <div className="flex-1 overflow-y-auto px-6 pb-5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {filtered.map((pack) => {
            const isSel = selected.includes(pack.short_name);
            const isFull = pack.count >= pack.capacity;
            return (
              <button
                key={pack.short_name}
                type="button"
                onClick={() => toggle(pack.short_name)}
                className={`group text-left p-3 rounded-2xl border transition-all duration-150 cursor-pointer flex items-center gap-3.5 ${
                  isSel
                    ? 'bg-violet-500/[0.11] border-violet-500/50 shadow-[0_0_0_1px_rgba(139,92,246,0.2)]'
                    : 'bg-white/[0.025] border-white/[0.06] hover:bg-white/[0.045] hover:border-white/[0.12]'
                }`}
              >
                <PackIcon pack={pack} />

                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-zinc-100 truncate">
                    {pack.title}
                  </div>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-[11px] text-zinc-500 truncate">
                      @{pack.short_name}
                    </span>
                    <span className="text-zinc-700">&middot;</span>
                    <span
                      className={`text-[11px] tabular-nums font-medium flex items-center gap-1 shrink-0 ${
                        isFull ? 'text-amber-400/90' : 'text-zinc-400'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isFull ? 'bg-amber-400' : 'bg-emerald-400/80'
                        }`}
                      />
                      {pack.count}/{pack.capacity}
                    </span>
                  </div>
                </div>

                <div
                  className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-all ${
                    isSel
                      ? 'bg-violet-500 border-violet-400 text-white scale-100'
                      : 'border-white/[0.14] bg-transparent group-hover:border-white/[0.28]'
                  }`}
                >
                  {isSel && <Check className="w-3 h-3 stroke-[2.5]" />}
                </div>
              </button>
            );
          })}
          {filtered.length === 0 && (
            <div className="col-span-full py-14 text-center text-xs text-zinc-500">
              No sticker packs match "{query}"
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-white/[0.06] bg-white/[0.015] flex items-center justify-between">
          <div className="text-xs text-zinc-400 tabular-nums">
            {selected.length === 0 ? (
              <span>Pick at least one pack</span>
            ) : (
              <>
                <span className="text-zinc-100 font-medium">{selected.length}</span>{' '}
                {selected.length === 1 ? 'pack' : 'packs'} &middot;{' '}
                <span className="text-zinc-100 font-medium">{totalStickers}</span> stickers
              </>
            )}
          </div>
          <button
            type="button"
            disabled={selected.length === 0 || loading}
            onClick={() => onLoad(selected)}
            className="px-5 py-2.5 rounded-xl bg-white text-zinc-950 hover:bg-zinc-200 disabled:opacity-35 disabled:hover:bg-white text-xs font-semibold flex items-center gap-2 transition cursor-pointer"
          >
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {loading ? 'Loading Stickers...' : 'Open in Studio'}
          </button>
        </div>
      </div>
    </div>
  );
};
