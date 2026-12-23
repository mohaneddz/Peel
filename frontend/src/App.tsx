import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy } from '@dnd-kit/sortable';
import {
  ArrowLeftRight,
  Columns3,
  Copy,
  FolderInput,
  Layers,
  LayoutGrid,
  Loader2,
  LogOut,
  Redo2,
  Rocket,
  RotateCcw,
  ScanSearch,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import { api } from './api';
import { ApplyModal } from './components/ApplyModal';
import { AuthScreen } from './components/AuthScreen';
import { AutoSortModal } from './components/AutoSortModal';
import { DuplicatesModal } from './components/DuplicatesModal';
import { InspectorPanel } from './components/InspectorPanel';
import { PackSelectorModal } from './components/PackSelectorModal';
import { StickerTile } from './components/StickerTile';
import type {
  AuthStatusResponse,
  AutoSortResponse,
  DuplicateGroup,
  FilterMode,
  LoadedPack,
  PackSummary,
  StickerAnalysis,
  StickerItem,
} from './types';

const CLUSTER_COLORS = [
  '#a78bfa', '#f472b6', '#38bdf8', '#34d399', '#fbbf24',
  '#fb7185', '#818cf8', '#2dd4bf', '#f97316', '#c084fc',
];

function clonePacks(packs: LoadedPack[]): LoadedPack[] {
  return packs.map((p) => ({
    ...p,
    stickers: p.stickers.map((s) => ({
      ...s,
      emojis: [...s.emojis],
      keywords: [...s.keywords],
    })),
  }));
}

interface DroppablePackColumnProps {
  pack: LoadedPack;
  children: React.ReactNode;
  fullWidth?: boolean;
}

const DroppablePackColumn: React.FC<DroppablePackColumnProps> = ({
  pack,
  children,
  fullWidth,
}) => {
  const { setNodeRef, isOver } = useDroppable({
    id: `pack:${pack.short_name}`,
    data: { pack: pack.short_name },
  });

  const overCap = pack.stickers.length > pack.capacity;
  const fullCap = pack.stickers.length === pack.capacity;

  return (
    <section
      ref={setNodeRef}
      className={`flex flex-col rounded-3xl border transition-all duration-150 bg-[#101013] overflow-hidden ${
        fullWidth ? 'w-full h-full' : 'w-[420px] shrink-0 h-full'
      } ${
        isOver
          ? 'border-violet-500/70 ring-2 ring-violet-500/20'
          : overCap
            ? 'border-rose-500/50'
            : 'border-white/[0.06]'
      }`}
    >
      <div className="px-4 py-3.5 border-b border-white/[0.05] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-white/[0.04] border border-white/[0.06] flex items-center justify-center overflow-hidden shrink-0">
            <img
              src={`/api/packs/${pack.short_name}/icon`}
              alt=""
              loading="lazy"
              className="w-6.5 h-6.5 object-contain"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
          </div>
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold text-zinc-100 truncate leading-tight">
              {pack.title}
            </h3>
            <div className="text-[11px] text-zinc-500 truncate mt-0.5">@{pack.short_name}</div>
          </div>
        </div>

        <span
          className={`text-[11px] tabular-nums font-medium px-2 py-0.5 rounded-full border shrink-0 ${
            overCap
              ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
              : fullCap
                ? 'bg-amber-500/10 border-amber-500/25 text-amber-300/90'
                : 'bg-white/[0.04] border-white/[0.06] text-zinc-400'
          }`}
        >
          {pack.stickers.length}/{pack.capacity}
        </span>
      </div>
      <div className="flex-1 overflow-y-auto p-3.5">{children}</div>
    </section>
  );
};

export function App() {
  const [auth, setAuth] = useState<AuthStatusResponse | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);

  const [availablePacks, setAvailablePacks] = useState<PackSummary[]>([]);
  const [showPackSelector, setShowPackSelector] = useState(false);
  const [loadingPacks, setLoadingPacks] = useState(false);

  // Live snapshot vs editable draft + undo/redo stack
  const [livePacks, setLivePacks] = useState<LoadedPack[]>([]);
  const [packs, setPacks] = useState<LoadedPack[]>([]);
  const [removedDocIds, setRemovedDocIds] = useState<string[]>([]);
  const [historyPast, setHistoryPast] = useState<{ packs: LoadedPack[]; removed: string[] }[]>([]);
  const [historyFuture, setHistoryFuture] = useState<{ packs: LoadedPack[]; removed: string[] }[]>([]);

  // Analysis, duplicates & clusters
  const [analysisMap, setAnalysisMap] = useState<Record<string, StickerAnalysis>>({});
  const [analyzing, setAnalyzing] = useState(false);
  const [dupGroups, setDupGroups] = useState<DuplicateGroup[]>([]);
  const [clusterMap, setClusterMap] = useState<Record<string, number>>({});

  // UI state
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [viewMode, setViewMode] = useState<'columns' | 'focused'>('columns');
  const [focusedPackSlug, setFocusedPackSlug] = useState<string | null>(null);
  const [tileSize, setTileSize] = useState(90);
  const [showTags, setShowTags] = useState(false);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);

  const [showDuplicates, setShowDuplicates] = useState(false);
  const [showAutoSort, setShowAutoSort] = useState(false);
  const [showApply, setShowApply] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 3800);
  }, []);

  useEffect(() => {
    api
      .authStatus()
      .then((res) => {
        setAuth(res);
        if (res.connected) {
          api.listPacks().then((p) => {
            setAvailablePacks(p);
            setShowPackSelector(true);
          });
        }
      })
      .catch(() => setAuth({ connected: false, mode: 'none', needs_password: false }))
      .finally(() => setCheckingAuth(false));
  }, []);

  const handleConnected = async (status: AuthStatusResponse) => {
    setAuth(status);
    try {
      const list = await api.listPacks();
      setAvailablePacks(list);
      setShowPackSelector(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to list packs');
    }
  };

  const handleLogout = async () => {
    await api.authLogout();
    setAuth({ connected: false, mode: 'none', needs_password: false });
    setPacks([]);
    setLivePacks([]);
    setAvailablePacks([]);
    setSelectedIds([]);
    setInspectedId(null);
  };

  const runAnalysis = useCallback(async (docIds: string[]) => {
    if (!docIds.length) return;
    setAnalyzing(true);
    try {
      const [res, dups] = await Promise.all([
        api.analyze(docIds, true),
        api.findDuplicates(docIds, 0.86),
      ]);
      setAnalysisMap((prev) => ({ ...prev, ...res }));
      setDupGroups(dups);
    } catch {
      // ignore
    } finally {
      setAnalyzing(false);
    }
  }, []);

  const handleLoadPacks = async (shortNames: string[]) => {
    setLoadingPacks(true);
    try {
      const loaded = await api.loadPacks(shortNames);
      setLivePacks(clonePacks(loaded));
      setPacks(clonePacks(loaded));
      setRemovedDocIds([]);
      setHistoryPast([]);
      setHistoryFuture([]);
      setSelectedIds([]);
      setInspectedId(null);
      setClusterMap({});
      if (loaded.length > 0) setFocusedPackSlug(loaded[0].short_name);
      setShowPackSelector(false);
      const allIds = loaded.flatMap((p) => p.stickers.map((s) => s.doc_id));
      showToast(`Loaded ${loaded.length} pack${loaded.length === 1 ? '' : 's'} (${allIds.length} stickers)`);
      runAnalysis(allIds);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load packs');
    } finally {
      setLoadingPacks(false);
    }
  };

  const commitDraft = useCallback(
    (nextPacks: LoadedPack[], nextRemoved: string[] = removedDocIds) => {
      setHistoryPast((prev) => [...prev.slice(-29), { packs: clonePacks(packs), removed: [...removedDocIds] }]);
      setHistoryFuture([]);
      setPacks(nextPacks);
      setRemovedDocIds(nextRemoved);
    },
    [packs, removedDocIds]
  );

  const handleUndo = useCallback(() => {
    if (historyPast.length === 0) return;
    const prev = historyPast[historyPast.length - 1];
    setHistoryFuture((f) => [{ packs: clonePacks(packs), removed: [...removedDocIds] }, ...f.slice(0, 29)]);
    setHistoryPast((p) => p.slice(0, -1));
    setPacks(prev.packs);
    setRemovedDocIds(prev.removed);
  }, [historyPast, packs, removedDocIds]);

  const handleRedo = useCallback(() => {
    if (historyFuture.length === 0) return;
    const next = historyFuture[0];
    setHistoryPast((p) => [...p.slice(-29), { packs: clonePacks(packs), removed: [...removedDocIds] }]);
    setHistoryFuture((f) => f.slice(1));
    setPacks(next.packs);
    setRemovedDocIds(next.removed);
  }, [historyFuture, packs, removedDocIds]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        handleRedo();
      } else if (e.key === 'Escape') {
        setSelectedIds([]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleUndo, handleRedo]);

  const allDocIds = useMemo(
    () => packs.flatMap((p) => p.stickers.map((s) => s.doc_id)),
    [packs]
  );

  const stickerLookup = useMemo(() => {
    const m = new Map<string, { sticker: StickerItem; packTitle: string; packSlug: string; index: number }>();
    for (const p of packs) {
      p.stickers.forEach((s, idx) => {
        m.set(s.doc_id, { sticker: s, packTitle: p.title, packSlug: p.short_name, index: idx });
      });
    }
    return m;
  }, [packs]);

  const liveLookup = useMemo(() => {
    const m = new Map<string, { packSlug: string; index: number; emojis: string; keywords: string }>();
    for (const p of livePacks) {
      p.stickers.forEach((s, idx) => {
        m.set(s.doc_id, {
          packSlug: p.short_name,
          index: idx,
          emojis: s.emojis.join(''),
          keywords: s.keywords.join(','),
        });
      });
    }
    return m;
  }, [livePacks]);

  const modifiedSet = useMemo(() => {
    const set = new Set<string>();
    for (const p of packs) {
      p.stickers.forEach((s, idx) => {
        const orig = liveLookup.get(s.doc_id);
        if (
          !orig ||
          orig.packSlug !== p.short_name ||
          orig.index !== idx ||
          orig.emojis !== s.emojis.join('') ||
          orig.keywords !== s.keywords.join(',')
        ) {
          set.add(s.doc_id);
        }
      });
    }
    return set;
  }, [packs, liveLookup]);

  const duplicateDocSet = useMemo(() => {
    const s = new Set<string>();
    for (const g of dupGroups) {
      for (const m of g.members) s.add(m.doc_id);
    }
    return s;
  }, [dupGroups]);

  const pendingChangeCount = modifiedSet.size + removedDocIds.length;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  );

  const findPackOfId = useCallback(
    (id: string): string | null => {
      if (id.startsWith('pack:')) return id.slice(5);
      for (const p of packs) {
        if (p.stickers.some((s) => s.doc_id === id)) return p.short_name;
      }
      return null;
    },
    [packs]
  );

  const handleDragStart = (event: DragStartEvent) => {
    setActiveDragId(String(event.active.id));
  };

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event;
    if (!over) return;
    const activeId = String(active.id);
    const overId = String(over.id);
    const sourceSlug = findPackOfId(activeId);
    const targetSlug = findPackOfId(overId);
    if (!sourceSlug || !targetSlug || sourceSlug === targetSlug) return;

    setPacks((prev) => {
      const next = clonePacks(prev);
      const srcPack = next.find((p) => p.short_name === sourceSlug);
      const dstPack = next.find((p) => p.short_name === targetSlug);
      if (!srcPack || !dstPack) return prev;
      const srcIdx = srcPack.stickers.findIndex((s) => s.doc_id === activeId);
      if (srcIdx === -1) return prev;
      const [moved] = srcPack.stickers.splice(srcIdx, 1);
      moved.pack_short_name = targetSlug;
      if (overId.startsWith('pack:')) {
        dstPack.stickers.push(moved);
      } else {
        const dstIdx = dstPack.stickers.findIndex((s) => s.doc_id === overId);
        if (dstIdx === -1) dstPack.stickers.push(moved);
        else dstPack.stickers.splice(dstIdx, 0, moved);
      }
      return next;
    });
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveDragId(null);
    if (!over) return;
    const activeId = String(active.id);
    const overId = String(over.id);
    if (activeId === overId) return;

    const sourceSlug = findPackOfId(activeId);
    const targetSlug = findPackOfId(overId);
    if (!sourceSlug || !targetSlug) return;

    if (sourceSlug === targetSlug && !overId.startsWith('pack:')) {
      const next = clonePacks(packs);
      const pack = next.find((p) => p.short_name === sourceSlug);
      if (!pack) return;
      const oldIdx = pack.stickers.findIndex((s) => s.doc_id === activeId);
      const newIdx = pack.stickers.findIndex((s) => s.doc_id === overId);
      if (oldIdx !== -1 && newIdx !== -1 && oldIdx !== newIdx) {
        pack.stickers = arrayMove(pack.stickers, oldIdx, newIdx);
        commitDraft(next);
      }
    }
  };

  const handleSwap = (idA: string, idB: string) => {
    if (idA === idB) return;
    const next = clonePacks(packs);
    let locA: { p: LoadedPack; i: number } | null = null;
    let locB: { p: LoadedPack; i: number } | null = null;
    for (const p of next) {
      const ia = p.stickers.findIndex((s) => s.doc_id === idA);
      if (ia !== -1) locA = { p, i: ia };
      const ib = p.stickers.findIndex((s) => s.doc_id === idB);
      if (ib !== -1) locB = { p, i: ib };
    }
    if (!locA || !locB) return;
    const stA = locA.p.stickers[locA.i];
    const stB = locB.p.stickers[locB.i];
    stA.pack_short_name = locB.p.short_name;
    stB.pack_short_name = locA.p.short_name;
    locA.p.stickers[locA.i] = stB;
    locB.p.stickers[locB.i] = stA;
    commitDraft(next);
    showToast('Swapped stickers');
  };

  const handleMoveToPack = (docIds: string[], targetSlug: string) => {
    const idSet = new Set(docIds);
    const next = clonePacks(packs);
    const target = next.find((p) => p.short_name === targetSlug);
    if (!target) return;
    const extracted: StickerItem[] = [];
    for (const p of next) {
      if (p.short_name === targetSlug) continue;
      const kept: StickerItem[] = [];
      for (const s of p.stickers) {
        if (idSet.has(s.doc_id)) {
          s.pack_short_name = targetSlug;
          extracted.push(s);
        } else {
          kept.push(s);
        }
      }
      p.stickers = kept;
    }
    if (!extracted.length) return;
    target.stickers.push(...extracted);
    commitDraft(next);
    setSelectedIds([]);
    showToast(`Moved ${extracted.length} sticker${extracted.length === 1 ? '' : 's'} to ${target.title}`);
  };

  const handleMoveToPosition = (docId: string, pos1Based: number) => {
    const next = clonePacks(packs);
    for (const p of next) {
      const idx = p.stickers.findIndex((s) => s.doc_id === docId);
      if (idx !== -1) {
        const targetIdx = Math.max(0, Math.min(p.stickers.length - 1, pos1Based - 1));
        if (idx !== targetIdx) {
          p.stickers = arrayMove(p.stickers, idx, targetIdx);
          commitDraft(next);
        }
        break;
      }
    }
  };

  const handleUpdateMeta = (docId: string, emojis: string[], keywords: string[]) => {
    const next = clonePacks(packs);
    for (const p of next) {
      const st = p.stickers.find((s) => s.doc_id === docId);
      if (st) {
        st.emojis = emojis;
        st.keywords = keywords;
        commitDraft(next);
        break;
      }
    }
  };

  const handleRemoveStickers = (docIds: string[]) => {
    const idSet = new Set(docIds);
    const next = clonePacks(packs);
    for (const p of next) {
      p.stickers = p.stickers.filter((s) => !idSet.has(s.doc_id));
    }
    const nextRemoved = Array.from(new Set([...removedDocIds, ...docIds]));
    commitDraft(next, nextRemoved);
    setSelectedIds((prev) => prev.filter((id) => !idSet.has(id)));
    if (inspectedId && idSet.has(inspectedId)) setInspectedId(null);
    showToast(`Marked ${docIds.length} sticker${docIds.length === 1 ? '' : 's'} for removal`);
  };

  const handleApplyAutoSort = (res: AutoSortResponse) => {
    const allStickers = new Map<string, StickerItem>();
    for (const p of packs) {
      for (const s of p.stickers) allStickers.set(s.doc_id, { ...s });
    }
    const next: LoadedPack[] = packs.map((p) => {
      const sorted = res.packs.find((rp) => rp.short_name === p.short_name);
      const ids = sorted ? sorted.doc_ids : p.stickers.map((s) => s.doc_id);
      const stickers: StickerItem[] = [];
      for (const did of ids) {
        const st = allStickers.get(did);
        if (st) stickers.push({ ...st, pack_short_name: p.short_name });
      }
      return { ...p, stickers };
    });
    commitDraft(next);
    setClusterMap(res.cluster_map || {});
    showToast(res.summary);
  };

  const matchesFilter = useCallback(
    (s: StickerItem, packTitle: string): boolean => {
      const a = analysisMap[s.doc_id];
      if (filterMode === 'transparent' && a?.background_type !== 'transparent') return false;
      if (filterMode === 'white' && a?.background_type !== 'white') return false;
      if (filterMode === 'dark' && a?.background_type !== 'dark') return false;
      if (filterMode === 'colored' && a?.background_type !== 'colored') return false;
      if (filterMode === 'has_text' && !a?.has_text) return false;
      if (filterMode === 'no_text' && a?.has_text) return false;
      if (filterMode === 'duplicates' && !duplicateDocSet.has(s.doc_id)) return false;
      if (filterMode === 'modified' && !modifiedSet.has(s.doc_id)) return false;

      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        s.emojis.some((e) => e.includes(q)) ||
        s.keywords.some((k) => k.toLowerCase().includes(q)) ||
        packTitle.toLowerCase().includes(q) ||
        (a?.detected_text?.toLowerCase().includes(q) ?? false) ||
        s.doc_id.includes(q)
      );
    },
    [analysisMap, filterMode, duplicateDocSet, modifiedSet, searchQuery]
  );

  const toggleSelect = (docId: string) => {
    setSelectedIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  };

  if (checkingAuth) {
    return (
      <div className="h-screen w-full bg-[#09090b] flex items-center justify-center text-zinc-400 gap-2.5 text-xs">
        <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
        Connecting to Sticker Studio...
      </div>
    );
  }

  if (!auth?.connected) {
    return <AuthScreen onConnected={handleConnected} />;
  }

  const inspectedInfo = inspectedId ? stickerLookup.get(inspectedId) : null;
  const inspectedPack = inspectedInfo
    ? packs.find((p) => p.short_name === inspectedInfo.packSlug) || null
    : null;
  const activeDragInfo = activeDragId ? stickerLookup.get(activeDragId) : null;

  const visiblePacks =
    viewMode === 'focused' && focusedPackSlug
      ? packs.filter((p) => p.short_name === focusedPackSlug)
      : packs;

  return (
    <div className="h-screen w-full bg-[#09090b] text-zinc-100 flex flex-col overflow-hidden">
      {/* Slim Glass Header */}
      <header className="h-13 px-5 border-b border-white/[0.06] bg-[#0c0c0f]/90 backdrop-blur-md flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-violet-500 to-fuchsia-600 flex items-center justify-center shrink-0 shadow-sm shadow-violet-500/20">
            <Sparkles className="w-3.5 h-3.5 text-white" />
          </div>
          <span className="font-semibold text-[13px] tracking-tight text-white">
            Sticker Studio
          </span>

          <div className="h-4 w-px bg-white/[0.08] mx-0.5" />

          <button
            type="button"
            onClick={() => setShowPackSelector(true)}
            className="px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] text-xs font-medium text-zinc-200 flex items-center gap-2 transition cursor-pointer"
          >
            {packs.length > 0 ? (
              <div className="flex -space-x-1.5">
                {packs.slice(0, 3).map((p) => (
                  <img
                    key={p.short_name}
                    src={`/api/packs/${p.short_name}/icon`}
                    alt=""
                    className="w-4.5 h-4.5 rounded-md bg-zinc-900 ring-1 ring-[#0c0c0f] object-contain"
                  />
                ))}
              </div>
            ) : (
              <Layers className="w-3.5 h-3.5 text-violet-400" />
            )}
            <span>
              {packs.length === 0
                ? 'Choose Packs'
                : `${packs.length} ${packs.length === 1 ? 'Pack' : 'Packs'}`}
            </span>
          </button>
        </div>

        {/* Center Undo/Redo */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={historyPast.length === 0}
            onClick={handleUndo}
            title="Undo (Ctrl+Z)"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] disabled:opacity-25 transition cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={historyFuture.length === 0}
            onClick={handleRedo}
            title="Redo (Ctrl+Y)"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] disabled:opacity-25 transition cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          {pendingChangeCount > 0 && (
            <button
              type="button"
              onClick={() => {
                commitDraft(clonePacks(livePacks), []);
                showToast('Draft reset to live Telegram state');
              }}
              title="Reset draft changes"
              className="ml-1 px-2 py-1 rounded-lg text-[11px] text-zinc-400 hover:text-white hover:bg-white/[0.06] flex items-center gap-1 transition cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          )}
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            disabled={packs.length === 0}
            onClick={() => setShowApply(true)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
              pendingChangeCount > 0
                ? 'bg-white text-zinc-950 hover:bg-zinc-200 shadow-sm'
                : 'bg-white/[0.05] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.08]'
            }`}
          >
            <Rocket className="w-3.5 h-3.5" />
            Apply
            {pendingChangeCount > 0 && (
              <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-zinc-900/15 text-[10px] font-mono tabular-nums">
                {pendingChangeCount}
              </span>
            )}
          </button>

          <div className="h-4 w-px bg-white/[0.08]" />

          <div className="flex items-center gap-1.5 text-xs">
            <span className="hidden sm:inline truncate max-w-[110px] text-zinc-400 font-medium">
              {auth.user?.first_name || auth.user?.username || 'Connected'}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              title="Disconnect Telegram session"
              className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-white/[0.06] transition cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Clean Single-Row Toolbar */}
      {packs.length > 0 && (
        <div className="h-12 px-5 border-b border-white/[0.05] bg-[#0a0a0d] flex items-center justify-between gap-3 shrink-0 overflow-x-auto">
          <div className="flex items-center gap-2.5 min-w-0">
            {/* Search */}
            <div className="relative w-52 shrink-0">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search emoji, tags, text..."
                className="w-full pl-8 pr-6 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.06] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/60 transition"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Compact Filter Dropdown + Quick Pills */}
            <div className="flex items-center gap-0.5 bg-white/[0.03] p-0.5 rounded-xl border border-white/[0.06] shrink-0">
              {(
                [
                  ['all', 'All'],
                  ['transparent', 'Transparent'],
                  ['white', 'White'],
                  ['has_text', 'Text'],
                  ['no_text', 'No Text'],
                  ['duplicates', `Dupes${duplicateDocSet.size ? ` · ${duplicateDocSet.size}` : ''}`],
                  ['modified', `Edited${modifiedSet.size ? ` · ${modifiedSet.size}` : ''}`],
                ] as [FilterMode, string][]
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setFilterMode(mode)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition whitespace-nowrap cursor-pointer ${
                    filterMode === mode
                      ? 'bg-white/[0.11] text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Right Tools */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowTags((v) => !v)}
              title="Toggle background & index overlays on tiles"
              className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-medium flex items-center gap-1.5 transition cursor-pointer ${
                showTags
                  ? 'bg-white/[0.1] border-white/[0.14] text-white'
                  : 'bg-white/[0.03] border-white/[0.06] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Tag className="w-3 h-3" />
              Tags
            </button>

            <button
              type="button"
              onClick={() => runAnalysis(allDocIds)}
              disabled={analyzing}
              title="Re-run visual analysis & OCR"
              className="px-2.5 py-1.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.06] text-[11px] font-medium text-zinc-300 flex items-center gap-1.5 transition cursor-pointer"
            >
              {analyzing ? (
                <Loader2 className="w-3 h-3 animate-spin text-violet-400" />
              ) : (
                <ScanSearch className="w-3 h-3 text-zinc-400" />
              )}
              {analyzing ? 'Scanning' : 'Analyze'}
            </button>

            <button
              type="button"
              onClick={() => setShowDuplicates(true)}
              className="px-2.5 py-1.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.06] text-[11px] font-medium text-zinc-200 flex items-center gap-1.5 transition cursor-pointer"
            >
              <Copy className="w-3 h-3 text-rose-400" />
              Dupes
            </button>

            <button
              type="button"
              onClick={() => setShowAutoSort(true)}
              className="px-2.5 py-1.5 rounded-xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/35 text-[11px] font-medium text-violet-200 flex items-center gap-1.5 transition cursor-pointer"
            >
              <Wand2 className="w-3 h-3 text-violet-300" />
              Auto-Sort
            </button>

            <div className="h-4 w-px bg-white/[0.08] mx-0.5" />

            <div className="flex items-center bg-white/[0.03] p-0.5 rounded-xl border border-white/[0.06]">
              <button
                type="button"
                onClick={() => setViewMode('columns')}
                title="Split Columns"
                className={`p-1.5 rounded-lg transition cursor-pointer ${
                  viewMode === 'columns' ? 'bg-white/[0.11] text-white' : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                <Columns3 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('focused')}
                title="Focused Pack"
                className={`p-1.5 rounded-lg transition cursor-pointer ${
                  viewMode === 'focused' ? 'bg-white/[0.11] text-white' : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>

            <input
              type="range"
              min={68}
              max={132}
              value={tileSize}
              onChange={(e) => setTileSize(Number(e.target.value))}
              title="Tile size"
              className="w-16 accent-violet-500 opacity-75 hover:opacity-100 transition"
            />
          </div>
        </div>
      )}

      {/* Bulk Selection Bar */}
      {selectedIds.length > 0 && (
        <div className="px-5 py-2 bg-violet-500/[0.12] border-b border-violet-500/25 flex items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-violet-200 font-medium tabular-nums">
            <span className="text-white font-semibold">{selectedIds.length}</span> selected
          </div>
          <div className="flex items-center gap-2">
            {selectedIds.length === 2 && (
              <button
                type="button"
                onClick={() => {
                  handleSwap(selectedIds[0], selectedIds[1]);
                  setSelectedIds([]);
                }}
                className="px-3 py-1 rounded-lg bg-violet-500 hover:bg-violet-400 text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Swap
              </button>
            )}
            <div className="flex items-center gap-1.5">
              <FolderInput className="w-3.5 h-3.5 text-violet-300" />
              <select
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) {
                    handleMoveToPack(selectedIds, e.target.value);
                    e.target.value = '';
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-[#111114] border border-white/[0.12] text-xs text-white cursor-pointer"
              >
                <option value="" disabled>
                  Move to pack...
                </option>
                {packs.map((p) => (
                  <option key={p.short_name} value={p.short_name}>
                    {p.title} ({p.stickers.length}/120)
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => handleRemoveStickers(selectedIds)}
              className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 text-xs font-medium flex items-center gap-1 transition cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-2 py-1 rounded-lg text-xs text-zinc-400 hover:text-white transition cursor-pointer"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Main Studio Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {packs.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center p-8">
            <div className="w-14 h-14 rounded-2xl bg-white/[0.03] border border-white/[0.07] flex items-center justify-center">
              <Layers className="w-6 h-6 text-violet-400" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">No Packs Open</h2>
              <p className="text-xs text-zinc-400 mt-1 max-w-xs">
                Select one or more Telegram sticker packs to organize, swap, dedupe, and auto-sort.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowPackSelector(true)}
              className="px-5 py-2.5 rounded-xl bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-semibold transition cursor-pointer"
            >
              Choose Sticker Packs
            </button>
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={handleDragStart}
            onDragOver={handleDragOver}
            onDragEnd={handleDragEnd}
          >
            {/* Focused View Left Sidebar */}
            {viewMode === 'focused' && (
              <aside className="w-60 shrink-0 border-r border-white/[0.06] bg-[#0c0c0f] p-3 space-y-1 overflow-y-auto">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 px-2.5 py-1.5">
                  Loaded Packs
                </div>
                {packs.map((p) => (
                  <button
                    key={p.short_name}
                    type="button"
                    onClick={() => setFocusedPackSlug(p.short_name)}
                    className={`w-full text-left px-2.5 py-2 rounded-xl border transition flex items-center gap-2.5 cursor-pointer ${
                      focusedPackSlug === p.short_name
                        ? 'bg-white/[0.07] border-white/[0.1] text-white'
                        : 'bg-transparent border-transparent text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-200'
                    }`}
                  >
                    <img
                      src={`/api/packs/${p.short_name}/icon`}
                      alt=""
                      className="w-7 h-7 rounded-lg bg-white/[0.04] object-contain p-0.5 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium truncate">{p.title}</div>
                      <div className="text-[10px] tabular-nums text-zinc-500">
                        {p.stickers.length}/{p.capacity}
                      </div>
                    </div>
                  </button>
                ))}
              </aside>
            )}

            {/* Pack Boards */}
            <main className="flex-1 overflow-x-auto overflow-y-hidden p-5 flex gap-5 min-w-0">
              {visiblePacks.map((pack) => {
                const filteredStickers = pack.stickers.filter((s) =>
                  matchesFilter(s, pack.title)
                );
                return (
                  <DroppablePackColumn
                    key={pack.short_name}
                    pack={pack}
                    fullWidth={viewMode === 'focused'}
                  >
                    <SortableContext
                      items={filteredStickers.map((s) => s.doc_id)}
                      strategy={rectSortingStrategy}
                    >
                      <div className="flex flex-wrap gap-2 content-start">
                        {filteredStickers.map((sticker) => {
                          const realIndex = pack.stickers.findIndex(
                            (x) => x.doc_id === sticker.doc_id
                          );
                          const cid = clusterMap[sticker.doc_id];
                          return (
                            <StickerTile
                              key={sticker.doc_id}
                              sticker={sticker}
                              index={realIndex}
                              analysis={analysisMap[sticker.doc_id]}
                              isSelected={selectedIds.includes(sticker.doc_id)}
                              isInspected={inspectedId === sticker.doc_id}
                              isModified={modifiedSet.has(sticker.doc_id)}
                              isDuplicate={duplicateDocSet.has(sticker.doc_id)}
                              showTags={showTags}
                              clusterColor={
                                cid !== undefined
                                  ? CLUSTER_COLORS[cid % CLUSTER_COLORS.length]
                                  : undefined
                              }
                              tileSize={tileSize}
                              onClick={(e) => {
                                if (e.ctrlKey || e.metaKey || e.shiftKey) {
                                  toggleSelect(sticker.doc_id);
                                } else {
                                  setInspectedId(sticker.doc_id);
                                }
                              }}
                              onToggleSelect={() => toggleSelect(sticker.doc_id)}
                            />
                          );
                        })}
                        {filteredStickers.length === 0 && (
                          <div className="w-full py-16 text-center text-xs text-zinc-500">
                            {pack.stickers.length === 0
                              ? 'Drop stickers here'
                              : 'No stickers match this filter'}
                          </div>
                        )}
                      </div>
                    </SortableContext>
                  </DroppablePackColumn>
                );
              })}
            </main>

            <DragOverlay>
              {activeDragInfo ? (
                <div className="w-24 h-24 rounded-2xl border border-violet-400 bg-[#141418]/95 shadow-2xl checkerboard-subtle p-2 flex items-center justify-center">
                  <img
                    src={activeDragInfo.sticker.preview_url}
                    alt=""
                    className="max-w-full max-h-full object-contain"
                  />
                </div>
              ) : null}
            </DragOverlay>
          </DndContext>
        )}

        {/* Right Inspector Panel */}
        {inspectedInfo && inspectedPack && (
          <InspectorPanel
            sticker={inspectedInfo.sticker}
            pack={inspectedPack}
            index={inspectedInfo.index}
            allPacks={packs}
            analysis={analysisMap[inspectedInfo.sticker.doc_id]}
            allDocIds={allDocIds}
            stickerLookup={stickerLookup}
            onClose={() => setInspectedId(null)}
            onUpdateMeta={handleUpdateMeta}
            onMoveToPack={(docId, slug) => handleMoveToPack([docId], slug)}
            onMoveToPosition={handleMoveToPosition}
            onSwapWith={handleSwap}
            onJumpTo={(docId) => {
              setInspectedId(docId);
              const info = stickerLookup.get(docId);
              if (info && viewMode === 'focused') setFocusedPackSlug(info.packSlug);
            }}
            onRemove={(docId) => handleRemoveStickers([docId])}
          />
        )}
      </div>

      {/* Modals */}
      {showPackSelector && (
        <PackSelectorModal
          packs={availablePacks}
          initialSelected={packs.map((p) => p.short_name)}
          loading={loadingPacks}
          onLoad={handleLoadPacks}
          onClose={packs.length > 0 ? () => setShowPackSelector(false) : undefined}
        />
      )}

      {showDuplicates && (
        <DuplicatesModal
          allDocIds={allDocIds}
          stickerLookup={stickerLookup}
          onClose={() => setShowDuplicates(false)}
          onRemoveSticker={(docId) => handleRemoveStickers([docId])}
          onJumpTo={(docId) => {
            setInspectedId(docId);
            const info = stickerLookup.get(docId);
            if (info && viewMode === 'focused') setFocusedPackSlug(info.packSlug);
          }}
          onGroupsUpdated={setDupGroups}
        />
      )}

      {showAutoSort && (
        <AutoSortModal
          packs={packs}
          onClose={() => setShowAutoSort(false)}
          onApplyDraft={handleApplyAutoSort}
        />
      )}

      {showApply && (
        <ApplyModal
          packs={packs}
          removedDocIds={removedDocIds}
          onClose={() => setShowApply(false)}
          onCompleted={() => {
            const slugs = packs.map((p) => p.short_name);
            api.loadPacks(slugs, false).then((fresh) => {
              setLivePacks(clonePacks(fresh));
              setPacks(clonePacks(fresh));
              setRemovedDocIds([]);
              setHistoryPast([]);
              setHistoryFuture([]);
              showToast('Synced fresh live state from Telegram');
            });
          }}
        />
      )}

      {/* Subtle Floating Toast */}
      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#18181c] border border-white/[0.1] text-xs text-zinc-100 shadow-[0_12px_40px_rgba(0,0,0,0.5)]">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
