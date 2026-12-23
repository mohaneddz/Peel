import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  Copy,
  ExternalLink,
  GitFork,
  GitMerge,
  Image as ImageIcon,
  ImageDown,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Scissors,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import { exportPackAsPosterPng } from '../packPosterExport';
import type { LoadedPack } from '../types';

type PackTab = 'manage' | 'duplicate' | 'merge' | 'split' | 'create' | 'delete';

interface PackActionsModalProps {
  pack: LoadedPack | null;
  allPacks: LoadedPack[];
  selectedDocIds: string[];
  initialTab?: PackTab;
  onClose: () => void;
  onPackUpdated: (pack: LoadedPack) => void;
  onPackCreated: (pack: LoadedPack) => void;
  onPackDeleted: (shortName: string) => void;
  onRefreshPack: (shortName: string) => Promise<void>;
  onToast: (msg: string) => void;
}

export const PackActionsModal: React.FC<PackActionsModalProps> = ({
  pack,
  allPacks,
  selectedDocIds,
  initialTab = 'manage',
  onClose,
  onPackUpdated,
  onPackCreated,
  onPackDeleted,
  onRefreshPack,
  onToast,
}) => {
  const [tab, setTab] = useState<PackTab>(pack ? initialTab : 'create');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Rename
  const [renameTitle, setRenameTitle] = useState(pack?.title || '');

  // Shared new-pack fields (Duplicate / Split / Create)
  const [newTitle, setNewTitle] = useState(pack ? `${pack.title} Copy` : 'New Sticker Pack');
  const [newSlug, setNewSlug] = useState('');
  const [slugAvailable, setSlugAvailable] = useState<boolean | null>(null);

  // Merge fields
  const [mergeSources, setMergeSources] = useState<string[]>([]);
  const [mergeDeleteSources, setMergeDeleteSources] = useState(false);
  const [overflowTitle, setOverflowTitle] = useState('');
  const [overflowSlug, setOverflowSlug] = useState('');

  // Split fields
  const [splitRemoveSource, setSplitRemoveSource] = useState(true);
  const [splitCount, setSplitCount] = useState(
    pack ? Math.max(1, Math.floor(pack.stickers.length / 2)) : 1
  );

  // Delete confirmation
  const [deleteConfirm, setDeleteConfirm] = useState('');

  useEffect(() => {
    if (!newSlug.trim()) {
      setSlugAvailable(null);
      return;
    }
    const t = setTimeout(() => {
      api
        .checkShortName(newSlug.trim())
        .then((r) => setSlugAvailable(r.available))
        .catch(() => setSlugAvailable(false));
    }, 350);
    return () => clearTimeout(t);
  }, [newSlug]);

  const handleSuggestSlug = async () => {
    try {
      const res = await api.suggestShortName(newTitle || 'peel_pack');
      setNewSlug(res.short_name);
    } catch {
      // ignore
    }
  };

  const runAction = async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operation failed');
    } finally {
      setBusy(false);
    }
  };

  const mergeIncomingCount = allPacks
    .filter((p) => mergeSources.includes(p.short_name))
    .reduce((acc, p) => acc + p.stickers.length, 0);
  const mergeOverflow = pack ? Math.max(0, pack.stickers.length + mergeIncomingCount - 120) : 0;

  const splitCandidateIds = pack
    ? selectedDocIds.filter((id) => pack.stickers.some((s) => s.doc_id === id))
    : [];

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[#111114] border border-white/[0.1] rounded-3xl shadow-2xl flex flex-col max-h-[88vh] overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            {pack && (
              <img
                src={pack.icon_url || `/api/packs/${pack.short_name}/icon`}
                alt=""
                className="w-9 h-9 object-contain sticker-cutout shrink-0"
              />
            )}
            <div className="min-w-0">
              <h2 className="font-display font-extrabold text-lg text-white truncate">
                {pack ? pack.title : 'Create Sticker Pack'}
              </h2>
              {pack && (
                <div className="text-[11px] font-mono-code text-[#8A8C84]">
                  @{pack.short_name} &middot; {pack.stickers.length}/120
                  {!pack.is_owned && ' · Read-Only External Pack'}
                </div>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full text-[#8A8C84] hover:text-white hover:bg-white/[0.08] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-4 py-2 border-b border-white/[0.06] bg-[#0E0E11] flex items-center gap-1 overflow-x-auto">
          {(
            [
              ...(pack
                ? [
                    ['manage', 'Overview & Cover', <ImageIcon key="m" className="w-3.5 h-3.5" />],
                    ['duplicate', 'Duplicate', <GitFork key="d" className="w-3.5 h-3.5" />],
                    ...(pack.is_owned
                      ? [
                          ['merge', 'Merge', <GitMerge key="mg" className="w-3.5 h-3.5" />],
                          ['split', 'Split', <Scissors key="sp" className="w-3.5 h-3.5" />],
                        ]
                      : []),
                  ]
                : []),
              ['create', 'New Pack', <Plus key="c" className="w-3.5 h-3.5" />],
              ...(pack && pack.is_owned
                ? [['delete', 'Delete', <Trash2 key="del" className="w-3.5 h-3.5" />]]
                : []),
            ] as [PackTab, string, React.ReactNode][]
          ).map(([id, label, icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => { setTab(id); setError(null); }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer ${
                tab === id
                  ? id === 'delete'
                    ? 'bg-rose-500 text-white'
                    : 'bg-[#D7FA79] text-[#141512]'
                  : 'text-[#9C9E96] hover:text-white hover:bg-white/[0.05]'
              }`}
            >
              {icon}
              {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
              {error}
            </div>
          )}

          {tab === 'manage' && pack && (
            <>
              {/* Quick Link & Export Actions */}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(`https://t.me/addstickers/${pack.short_name}`);
                    onToast('Copied pack link!');
                  }}
                  className="px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-[#D7FA79]" />
                  Copy Link
                </button>
                <a
                  href={`https://t.me/addstickers/${pack.short_name}`}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-semibold text-white flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-[#D7FA79]" />
                  Open in Telegram
                </a>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runAction(() => exportPackAsPosterPng(pack))}
                  className="px-3 py-2 rounded-xl bg-[#D7FA79]/15 hover:bg-[#D7FA79]/25 border border-[#D7FA79]/40 text-xs font-bold text-[#D7FA79] flex items-center gap-1.5 cursor-pointer"
                >
                  <ImageDown className="w-3.5 h-3.5" />
                  Export Poster PNG
                </button>
                <a
                  href={`/api/packs/${encodeURIComponent(pack.short_name)}/export`}
                  download
                  className="px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-semibold text-white flex items-center gap-1.5"
                >
                  <Archive className="w-3.5 h-3.5 text-[#D7FA79]" />
                  Export ZIP
                </a>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runAction(() => onRefreshPack(pack.short_name))}
                  className="px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-[#D7FA79] ${busy ? 'animate-spin' : ''}`} />
                  Refresh Pack
                </button>
              </div>

              {pack.is_owned ? (
                <>
                  {/* Rename Display Title */}
                  <div className="p-4 rounded-2xl bg-[#0B0B0D] border border-white/[0.07] space-y-2.5">
                    <div className="text-xs font-bold text-white flex items-center gap-1.5">
                      <Pencil className="w-3.5 h-3.5 text-[#D7FA79]" /> Rename Pack Title
                    </div>
                    <p className="text-[11px] text-[#8A8C84]">
                      Telegram allows changing the display title. The URL slug (<code>@{pack.short_name}</code>) is immutable on Telegram.
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={renameTitle}
                        onChange={(e) => setRenameTitle(e.target.value)}
                        className="flex-1 px-3 py-2 rounded-xl bg-[#141418] border border-white/[0.09] text-xs text-white focus:outline-none focus:border-[#D7FA79]"
                      />
                      <button
                        type="button"
                        disabled={busy || !renameTitle.trim() || renameTitle.trim() === pack.title}
                        onClick={() =>
                          runAction(async () => {
                            const updated = await api.renamePack(pack.short_name, renameTitle.trim());
                            onPackUpdated(updated);
                            onToast(`Renamed to "${updated.title}"`);
                          })
                        }
                        className="px-4 py-2 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] disabled:opacity-40 text-[#141512] text-xs font-extrabold cursor-pointer"
                      >
                        Save Title
                      </button>
                    </div>
                  </div>

                  {/* Pack Cover Management */}
                  <div className="p-4 rounded-2xl bg-[#0B0B0D] border border-white/[0.07] space-y-3">
                    <div className="text-xs font-bold text-white flex items-center gap-1.5">
                      <ImageIcon className="w-3.5 h-3.5 text-[#D7FA79]" /> Pack Cover Image
                    </div>
                    <p className="text-[11px] text-[#8A8C84]">
                      Upload any image and Peel automatically converts it to Telegram's 100×100 PNG (&le;128 KB) cover spec. You can also right-click any sticker to set it as the cover.
                    </p>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <label className="px-4 py-2 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] text-[#141512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        Upload Custom Cover
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            runAction(async () => {
                              const updated = await api.uploadPackCover(pack.short_name, f);
                              onPackUpdated(updated);
                              onToast('Updated pack cover!');
                            });
                          }}
                        />
                      </label>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(async () => {
                            const updated = await api.resetPackCover(pack.short_name);
                            onPackUpdated(updated);
                            onToast('Reset pack cover to default (first sticker)');
                          })
                        }
                        className="px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-semibold text-[#E2E4DC] flex items-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reset to Default
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
                  This is an imported external pack you do not own. You can export it as a ZIP,
                  duplicate it into your own Telegram account, or copy individual stickers into your
                  owned packs.
                </div>
              )}
            </>
          )}

          {(tab === 'duplicate' || tab === 'split' || tab === 'create') && (
            <div className="space-y-4">
              {tab === 'create' && (
                <div className="p-3.5 rounded-xl bg-[#0B0B0D] border border-white/[0.08] text-xs text-[#C4C6BC]">
                  Telegram requires at least <strong>1 seed sticker</strong> to create a new pack.{' '}
                  {selectedDocIds.length > 0 ? (
                    <span className="text-[#D7FA79] font-semibold">
                      Using your {Math.min(selectedDocIds.length, 120)} selected sticker(s)!
                    </span>
                  ) : (
                    <span className="text-amber-300">
                      Select 1 or more stickers in the grid first, then create a pack from them.
                    </span>
                  )}
                </div>
              )}

              {tab === 'split' && pack && (
                <div className="p-3.5 rounded-xl bg-[#0B0B0D] border border-white/[0.08] space-y-2.5 text-xs">
                  {splitCandidateIds.length > 0 ? (
                    <div className="text-[#D7FA79] font-semibold">
                      Splitting {splitCandidateIds.length} selected sticker(s) from "{pack.title}".
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[#C4C6BC]">
                        No stickers selected. Split the last <strong>{splitCount}</strong> sticker(s):
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={Math.max(1, pack.stickers.length - 1)}
                        value={splitCount}
                        onChange={(e) => setSplitCount(Number(e.target.value))}
                        className="w-20 px-2.5 py-1 rounded-lg bg-[#141418] border border-white/[0.1] text-white font-mono-code"
                      />
                    </div>
                  )}
                  <label className="flex items-center gap-2 text-[#C4C6BC] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={splitRemoveSource}
                      onChange={(e) => setSplitRemoveSource(e.target.checked)}
                      className="accent-[#D7FA79]"
                    />
                    Remove split stickers from "{pack.title}" after creating the new pack
                  </label>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#C4C6BC] mb-1">
                    New Pack Title
                  </label>
                  <input
                    type="text"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="My Cool Pack"
                    className="w-full px-3 py-2 rounded-xl bg-[#0B0B0D] border border-white/[0.09] text-xs text-white focus:outline-none focus:border-[#D7FA79]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#C4C6BC] mb-1 flex items-center justify-between">
                    <span>Short Name (URL slug)</span>
                    <button
                      type="button"
                      onClick={handleSuggestSlug}
                      className="text-[10px] text-[#D7FA79] hover:underline cursor-pointer"
                    >
                      Suggest
                    </button>
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      value={newSlug}
                      onChange={(e) => setNewSlug(e.target.value)}
                      placeholder="my_cool_pack"
                      className="w-full px-3 py-2 rounded-xl bg-[#0B0B0D] border border-white/[0.09] text-xs font-mono-code text-white focus:outline-none focus:border-[#D7FA79]"
                    />
                    {slugAvailable !== null && (
                      <span
                        className={`absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold ${
                          slugAvailable ? 'text-[#D7FA79]' : 'text-rose-400'
                        }`}
                      >
                        {slugAvailable ? 'Available' : 'Taken'}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={
                  busy ||
                  !newTitle.trim() ||
                  !newSlug.trim() ||
                  slugAvailable === false ||
                  (tab === 'create' && selectedDocIds.length === 0)
                }
                onClick={() =>
                  runAction(async () => {
                    if (tab === 'duplicate' && pack) {
                      const created = await api.duplicatePack(pack.short_name, newTitle, newSlug);
                      onPackCreated(created);
                      onToast(`Duplicated into "${created.title}"`);
                      onClose();
                    } else if (tab === 'create') {
                      const created = await api.createPack(newTitle, newSlug, selectedDocIds.slice(0, 120));
                      onPackCreated(created);
                      onToast(`Created pack "${created.title}"`);
                      onClose();
                    } else if (tab === 'split' && pack) {
                      const ids =
                        splitCandidateIds.length > 0
                          ? splitCandidateIds
                          : pack.stickers.slice(-splitCount).map((s) => s.doc_id);
                      const res = await api.splitPack(pack.short_name, {
                        doc_ids: ids,
                        new_title: newTitle,
                        new_short_name: newSlug,
                        remove_from_source: splitRemoveSource,
                      });
                      onPackUpdated(res.source);
                      onPackCreated(res.new_pack);
                      onToast(`Split ${ids.length} sticker(s) into "${res.new_pack.title}"`);
                      onClose();
                    }
                  })
                }
                className="w-full py-2.5 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] disabled:opacity-40 text-[#141512] text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {tab === 'duplicate'
                  ? 'Duplicate Pack on Telegram'
                  : tab === 'split'
                    ? 'Split Pack on Telegram'
                    : 'Create Pack on Telegram'}
              </button>
            </div>
          )}

          {tab === 'merge' && pack && (
            <div className="space-y-4">
              <p className="text-xs text-[#9C9E96]">
                Select packs to merge into <strong className="text-white">{pack.title}</strong> ({pack.stickers.length}/120).
              </p>
              <div className="space-y-1.5 max-h-44 overflow-y-auto">
                {allPacks
                  .filter((p) => p.short_name !== pack.short_name)
                  .map((p) => {
                    const checked = mergeSources.includes(p.short_name);
                    return (
                      <button
                        key={p.short_name}
                        type="button"
                        onClick={() =>
                          setMergeSources((prev) =>
                            checked ? prev.filter((s) => s !== p.short_name) : [...prev, p.short_name]
                          )
                        }
                        className={`w-full px-3 py-2 rounded-xl border text-left flex items-center justify-between text-xs cursor-pointer ${
                          checked
                            ? 'bg-[#D7FA79]/10 border-[#D7FA79]'
                            : 'bg-[#0B0B0D] border-white/[0.08]'
                        }`}
                      >
                        <span className="font-semibold text-white">{p.title}</span>
                        <span className="font-mono-code text-[#9C9E96] flex items-center gap-2">
                          +{p.stickers.length}
                          {checked && <Check className="w-3.5 h-3.5 text-[#D7FA79]" />}
                        </span>
                      </button>
                    );
                  })}
              </div>

              {mergeOverflow > 0 && (
                <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2.5 text-xs">
                  <div className="text-amber-300 font-semibold">
                    Overflow detected: {mergeOverflow} sticker(s) exceed the 120-sticker cap! Provide
                    an overflow pack:
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={overflowTitle}
                      onChange={(e) => setOverflowTitle(e.target.value)}
                      placeholder="Overflow Pack Title"
                      className="px-3 py-1.5 rounded-lg bg-[#0B0B0D] border border-white/[0.1] text-white"
                    />
                    <input
                      type="text"
                      value={overflowSlug}
                      onChange={(e) => setOverflowSlug(e.target.value)}
                      placeholder="overflow_short_name"
                      className="px-3 py-1.5 rounded-lg bg-[#0B0B0D] border border-white/[0.1] text-white font-mono-code"
                    />
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-rose-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mergeDeleteSources}
                  onChange={(e) => setMergeDeleteSources(e.target.checked)}
                  className="accent-rose-500"
                />
                Permanently delete merged owned source packs after merging
              </label>

              <button
                type="button"
                disabled={
                  busy ||
                  mergeSources.length === 0 ||
                  (mergeOverflow > 0 && (!overflowTitle.trim() || !overflowSlug.trim()))
                }
                onClick={() =>
                  runAction(async () => {
                    const res = await api.mergePacks({
                      source_short_names: mergeSources,
                      target_short_name: pack.short_name,
                      delete_sources: mergeDeleteSources,
                      overflow_new_title: mergeOverflow > 0 ? overflowTitle : null,
                      overflow_new_short_name: mergeOverflow > 0 ? overflowSlug : null,
                    });
                    onPackUpdated(res.target);
                    if (res.overflow_pack) onPackCreated(res.overflow_pack);
                    res.deleted_sources.forEach((s) => onPackDeleted(s));
                    onToast(`Merged ${res.added_to_target} sticker(s) into "${pack.title}"`);
                    onClose();
                  })
                }
                className="w-full py-2.5 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] disabled:opacity-40 text-[#141512] text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Merge Packs on Telegram
              </button>
            </div>
          )}

          {tab === 'delete' && pack && pack.is_owned && (
            <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/35 space-y-4">
              <div className="flex items-start gap-2.5 text-rose-300">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <div className="font-bold text-sm text-rose-200">
                    Permanently Delete "{pack.title}"?
                  </div>
                  <p>
                    This deletes the pack from Telegram permanently and cannot be undone in-place. A
                    local backup manifest will be saved automatically first.
                  </p>
                </div>
              </div>
              <div>
                <label className="block text-xs text-rose-200 mb-1.5">
                  Type <code className="font-mono-code font-bold">{pack.short_name}</code> to confirm:
                </label>
                <input
                  type="text"
                  value={deleteConfirm}
                  onChange={(e) => setDeleteConfirm(e.target.value)}
                  placeholder={pack.short_name}
                  className="w-full px-3 py-2 rounded-xl bg-[#0B0B0D] border border-rose-500/40 text-xs font-mono-code text-white focus:outline-none focus:border-rose-400"
                />
              </div>
              <button
                type="button"
                disabled={busy || deleteConfirm.trim() !== pack.short_name}
                onClick={() =>
                  runAction(async () => {
                    await api.deletePack(pack.short_name);
                    onPackDeleted(pack.short_name);
                    onToast(`Deleted pack "${pack.title}" (backup saved)`);
                    onClose();
                  })
                }
                className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-35 text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Delete Pack Permanently
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
