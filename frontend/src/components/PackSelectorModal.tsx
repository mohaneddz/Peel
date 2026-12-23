import React, { useMemo, useState } from 'react';
import { Check, Link2, Loader2, Search, Sparkles, X } from 'lucide-react';
import { api } from '../api';
import type { LoadedPack, PackSummary } from '../types';
import { PeelCrownDoodle } from './PeelBrand';

interface PackSelectorModalProps {
  packs: PackSummary[];
  initialSelected: string[];
  loading: boolean;
  onLoad: (shortNames: string[]) => void;
  onImportedPack: (pack: LoadedPack) => void;
  onClose?: () => void;
}

const PackIcon: React.FC<{ pack: PackSummary }> = ({ pack }) => {
  const [loaded, setLoaded] = useState(false);
  const [errored, setErrored] = useState(false);

  return (
    <div className="w-13 h-13 flex items-center justify-center shrink-0 relative">
      {!loaded && !errored && (
        <div className="w-11 h-11 rounded-2xl bg-white/[0.05] animate-pulse" />
      )}
      {!errored && pack.icon_url ? (
        <img
          src={pack.icon_url}
          alt={pack.title}
          loading="lazy"
          onLoad={() => setLoaded(true)}
          onError={() => setErrored(true)}
          className={`w-11 h-11 object-contain sticker-cutout transition-opacity duration-200 ${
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
  onImportedPack,
  onClose,
}) => {
  const [selected, setSelected] = useState<string[]>(initialSelected);
  const [query, setQuery] = useState('');
  const [importUrl, setImportUrl] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importUrl.trim()) return;
    setImportError(null);
    setImporting(true);
    try {
      const loaded = await api.importPack(importUrl.trim());
      onImportedPack(loaded);
      setImportUrl('');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  const regularPacks = useMemo(() => packs.filter((p) => !p.is_emojis), [packs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return regularPacks;
    return regularPacks.filter(
      (p) => p.title.toLowerCase().includes(q) || p.short_name.toLowerCase().includes(q)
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
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-5">
      <div className="w-full max-w-2xl bg-[#111114] border border-white/[0.09] rounded-3xl shadow-[0_24px_80px_rgba(0,0,0,0.75)] flex flex-col max-h-[85vh] overflow-hidden">
        <div className="px-6 pt-6 pb-4 flex items-start justify-between gap-4">
          <div>
            <div className="flex items-start gap-1.5">
              <h2 className="font-display font-extrabold text-2xl tracking-[-0.03em] text-[#F4F4F0]">
                YOUR PACKS
              </h2>
              <PeelCrownDoodle className="w-5 h-5 -mt-1" />
            </div>
            <p className="text-xs text-[#9C9E96] mt-0.5">
              Pick the Telegram sticker packs you want to load into peel.
            </p>
          </div>
          {onClose && (
            <button
              onClick={onClose}
              className="p-2 rounded-full text-[#8A8C84] hover:text-white hover:bg-white/[0.06] transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="px-6 pb-3 space-y-2.5">
          <div className="flex items-center gap-2.5">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[#8A8C84] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search your packs..."
                className="w-full pl-9 pr-4 py-2 rounded-xl bg-[#0B0B0D] border border-white/[0.08] text-xs text-white placeholder:text-[#7A7C74] focus:outline-none focus:border-[#D7FA79]/70 transition"
              />
            </div>
            <button
              type="button"
              onClick={() =>
                setSelected(allVisibleSelected ? [] : filtered.map((p) => p.short_name))
              }
              className="px-3.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] text-xs text-[#E2E4DC] font-semibold transition cursor-pointer"
            >
              {allVisibleSelected ? 'Deselect All' : 'Select All'}
            </button>
          </div>

          <form onSubmit={handleImport} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Link2 className="w-3.5 h-3.5 text-[#D7FA79] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={importUrl}
                onChange={(e) => setImportUrl(e.target.value)}
                placeholder="Import any pack via URL (t.me/addstickers/pack_name)..."
                className="w-full pl-9 pr-3 py-1.5 rounded-xl bg-[#0B0B0D] border border-white/[0.08] text-xs text-white placeholder:text-[#7A7C74] focus:outline-none focus:border-[#D7FA79]/70"
              />
            </div>
            <button
              type="submit"
              disabled={importing || !importUrl.trim()}
              className="px-3.5 py-1.5 rounded-xl bg-white/[0.07] hover:bg-[#D7FA79] hover:text-[#141512] disabled:opacity-40 text-xs font-bold text-white flex items-center gap-1.5 transition cursor-pointer"
            >
              {importing && <Loader2 className="w-3 h-3 animate-spin" />}
              Import URL
            </button>
          </form>
          {importError && <div className="text-[11px] text-rose-400">{importError}</div>}
        </div>

        <div className="flex-1 overflow-y-auto px-6 pb-5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {filtered.map((pack) => {
            const isSel = selected.includes(pack.short_name);
            const pct = Math.min(100, Math.round((pack.count / pack.capacity) * 100));
            return (
              <button
                key={pack.short_name}
                type="button"
                onClick={() => toggle(pack.short_name)}
                className={`group text-left p-3 rounded-2xl border transition-all duration-150 cursor-pointer flex items-center gap-3.5 ${
                  isSel
                    ? 'bg-[#D7FA79]/[0.09] border-[#D7FA79] shadow-[0_0_20px_rgba(215,250,121,0.1)]'
                    : 'bg-[#151519] border-white/[0.06] hover:bg-white/[0.05] hover:border-white/[0.15]'
                }`}
              >
                <PackIcon pack={pack} />

                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-bold text-[#F4F4F0] truncate">
                    {pack.title}
                  </div>
                  <div className="flex items-center gap-1.5 mt-0.5 text-[11px] font-mono-code text-[#8A8C84] tabular-nums">
                    <span className="truncate">@{pack.short_name}</span>
                    <span>&middot;</span>
                    <span className="shrink-0 text-[#C4C6BC]">
                      {pack.count}/{pack.capacity}
                    </span>
                  </div>
                  <div className="mt-2 h-[3px] w-full bg-white/[0.08] rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#D7FA79]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                <div
                  className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-all ${
                    isSel
                      ? 'bg-[#D7FA79] border-[#D7FA79] text-[#141512]'
                      : 'border-white/[0.18] bg-transparent group-hover:border-[#D7FA79]/60'
                  }`}
                >
                  {isSel && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                </div>
              </button>
            );
          })}
          {filtered.length === 0 && (
            <div className="col-span-full py-14 text-center text-xs text-[#8A8C84]">
              No sticker packs match "{query}"
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-white/[0.06] bg-[#0E0E11] flex items-center justify-between">
          <div className="text-xs text-[#9C9E96] tabular-nums">
            {selected.length === 0 ? (
              <span>Pick at least one pack</span>
            ) : (
              <>
                <span className="text-white font-bold">{selected.length}</span>{' '}
                {selected.length === 1 ? 'pack' : 'packs'} &middot;{' '}
                <span className="text-white font-bold">{totalStickers}</span> stickers
              </>
            )}
          </div>
          <button
            type="button"
            disabled={selected.length === 0 || loading}
            onClick={() => onLoad(selected)}
            className="px-5 py-2.5 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] text-[#141512] disabled:opacity-35 text-xs font-extrabold flex items-center gap-2 transition cursor-pointer"
          >
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {loading ? 'Loading Stickers...' : 'Open in peel.'}
          </button>
        </div>
      </div>
    </div>
  );
};
