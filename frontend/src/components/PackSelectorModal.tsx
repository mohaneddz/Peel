import React, { useMemo, useState } from 'react';
import { Check, Layers, Loader2, Search, X } from 'lucide-react';
import type { PackSummary } from '../types';

interface PackSelectorModalProps {
  packs: PackSummary[];
  initialSelected: string[];
  loading: boolean;
  onLoad: (shortNames: string[]) => void;
  onClose?: () => void;
}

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

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl flex flex-col max-h-[85vh] overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Layers className="w-5 h-5 text-violet-400" />
            <div>
              <h2 className="text-base font-semibold text-white">Select Sticker Packs</h2>
              <p className="text-xs text-zinc-400">
                Choose the packs you want to load, sort, dedupe, and organize together
              </p>
            </div>
          </div>
          {onClose && (
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="px-5 py-3 border-b border-zinc-800/70 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter your owned packs..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white focus:outline-none focus:border-violet-500"
            />
          </div>
          <button
            type="button"
            onClick={() => setSelected(filtered.map((p) => p.short_name))}
            className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 font-medium cursor-pointer"
          >
            Select Visible
          </button>
          <button
            type="button"
            onClick={() => setSelected([])}
            className="px-3 py-2 rounded-lg bg-zinc-800/60 hover:bg-zinc-800 text-xs text-zinc-400 cursor-pointer"
          >
            Clear
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {filtered.map((pack) => {
            const isSel = selected.includes(pack.short_name);
            const pct = Math.min(100, Math.round((pack.count / pack.capacity) * 100));
            return (
              <button
                key={pack.short_name}
                type="button"
                onClick={() => toggle(pack.short_name)}
                className={`text-left p-3.5 rounded-xl border transition cursor-pointer flex items-start gap-3 ${
                  isSel
                    ? 'bg-violet-500/15 border-violet-500/60 shadow-sm shadow-violet-500/10'
                    : 'bg-zinc-950/60 border-zinc-800 hover:border-zinc-700'
                }`}
              >
                <div
                  className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition ${
                    isSel
                      ? 'bg-violet-600 border-violet-500 text-white'
                      : 'border-zinc-700 bg-zinc-900'
                  }`}
                >
                  {isSel && <Check className="w-3.5 h-3.5" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-white truncate">{pack.title}</span>
                    <span
                      className={`text-[11px] font-mono px-1.5 py-0.5 rounded ${
                        pack.count >= 120
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-zinc-800 text-zinc-300'
                      }`}
                    >
                      {pack.count}/{pack.capacity}
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-500 font-mono truncate mt-0.5">
                    t.me/addstickers/{pack.short_name}
                  </div>
                  <div className="mt-2 h-1 w-full bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        pack.count >= 120 ? 'bg-amber-500' : 'bg-violet-500'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </button>
            );
          })}
          {filtered.length === 0 && (
            <div className="col-span-full py-12 text-center text-sm text-zinc-500">
              No sticker packs match "{query}".
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-zinc-800 bg-zinc-950/60 flex items-center justify-between">
          <div className="text-xs text-zinc-400">
            <strong className="text-white">{selected.length}</strong> pack(s) selected &middot;{' '}
            <strong className="text-white">{totalStickers}</strong> stickers
          </div>
          <button
            type="button"
            disabled={selected.length === 0 || loading}
            onClick={() => onLoad(selected)}
            className="px-5 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2 transition cursor-pointer"
          >
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {loading ? 'Loading & Caching Stickers...' : 'Load Selected Packs'}
          </button>
        </div>
      </div>
    </div>
  );
};
