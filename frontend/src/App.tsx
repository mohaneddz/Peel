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
  isOverWarning?: boolean;
  headerRight?: React.ReactNode;
  fullWidth?: boolean;
}

const DroppablePackColumn: React.FC<DroppablePackColumnProps> = ({
  pack,
  children,
  headerRight,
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
      className={`flex flex-col rounded-2xl border transition-colors bg-zinc-900/60 overflow-hidden ${
        fullWidth ? 'w-full h-full' : 'w-[410px] shrink-0 h-full'
      } ${
        isOver
          ? 'border-violet-500 ring-2 ring-violet-500/25'
          : overCap
            ? 'border-rose-500/60'
            : 'border-zinc-800/90'
      }`}
    >
      <div className="px-4 py-3 border-b border-zinc-800/80 bg-zinc-900/90 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-white truncate">{pack.title}</h3>
            <span
              className={`text-[11px] font-mono px-1.5 py-0.5 rounded ${
                overCap
                  ? 'bg-rose-500/20 text-rose-300 font-bold'
                  : fullCap
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-zinc-800 text-zinc-300'
              }`}
            >
              {pack.stickers.length}/{pack.capacity}
            </span>
          </div>
          <div className="text-[11px] font-mono text-zinc-500 truncate">{pack.short_name}</div>
        </div>
        {headerRight}
      </div>
      <div className="flex-1 overflow-y-auto p-3">{children}</div>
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
  const [tileSize, setTileSize] = useState(96);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);

  const [showDuplicates, setShowDuplicates] = useState(false);
  const [showAutoSort, setShowAutoSort] = useState(false);
  const [showApply, setShowApply] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 4000);
  }, []);

  // Initial auth status check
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
      showToast(`Loaded ${loaded.length} pack(s) (${allIds.length} stickers)`);
      runAnalysis(allIds);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load packs');
    } finally {
      setLoadingPacks(false);
    }
  };

  // History helper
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

  // Derived lookups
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

  // DnD handlers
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

  // Sticker operations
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
    showToast('Swapped stickers!');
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
    showToast(`Moved ${extracted.length} sticker(s) to ${target.title}`);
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
    showToast(`Marked ${docIds.length} sticker(s) for removal`);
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

  // Filtering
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
      <div className="h-screen w-full bg-zinc-950 flex items-center justify-center text-zinc-400 gap-2 text-sm">
        <Loader2 className="w-5 h-5 animate-spin text-violet-400" />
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
    <div className="h-screen w-full bg-zinc-950 text-zinc-100 flex flex-col overflow-hidden">
      {/* Top Studio Header */}
      <header className="h-14 px-4 border-b border-zinc-800/90 bg-zinc-900/80 backdrop-blur flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-violet-500 to-fuchsia-600 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-white" />
          </div>
          <span className="font-bold text-sm tracking-tight text-white">Sticker Studio</span>
          <button
            type="button"
            onClick={() => setShowPackSelector(true)}
            className="ml-2 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 flex items-center gap-1.5 cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5 text-violet-400" />
            Packs ({packs.length})
          </button>
        </div>

        {/* Center Undo/Redo & Pending */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={historyPast.length === 0}
            onClick={handleUndo}
            title="Undo (Ctrl+Z)"
            className="p-1.5 rounded-lg text-zinc-300 hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={historyFuture.length === 0}
            onClick={handleRedo}
            title="Redo (Ctrl+Y)"
            className="p-1.5 rounded-lg text-zinc-300 hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
          >
            <Redo2 className="w-4 h-4" />
          </button>
          {pendingChangeCount > 0 && (
            <button
              type="button"
              onClick={() => {
                commitDraft(clonePacks(livePacks), []);
                showToast('Reset draft to live Telegram state');
              }}
              title="Reset all draft changes"
              className="px-2.5 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-white hover:bg-zinc-800 flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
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
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
              pendingChangeCount > 0
                ? 'bg-violet-600 hover:bg-violet-500 text-white shadow-lg shadow-violet-600/25'
                : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Rocket className="w-3.5 h-3.5" />
            Apply to Telegram
            {pendingChangeCount > 0 && (
              <span className="ml-1 px-1.5 py-0.5 rounded-full bg-white/20 text-[10px] font-mono">
                {pendingChangeCount}
              </span>
            )}
          </button>

          <div className="h-5 w-px bg-zinc-800" />

          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <span className="hidden sm:inline truncate max-w-[130px] text-zinc-300 font-medium">
              {auth.user?.first_name || auth.user?.username || 'Connected'}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              title="Disconnect Telegram session"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-zinc-800 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Studio Toolbar */}
      {packs.length > 0 && (
        <div className="px-4 py-2.5 border-b border-zinc-800/80 bg-zinc-950/90 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 flex-wrap">
            {/* Cross-pack Search */}
            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search emoji, keywords, or meme text..."
                className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-white focus:outline-none focus:border-violet-500"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Filter Pills */}
            <div className="flex items-center gap-1 bg-zinc-900 p-0.5 rounded-lg border border-zinc-800">
              {(
                [
                  ['all', 'All'],
                  ['transparent', 'Transparent'],
                  ['white', 'White BG'],
                  ['has_text', 'Has Text'],
                  ['no_text', 'No Text'],
                  ['duplicates', `Dupes (${duplicateDocSet.size})`],
                  ['modified', `Edited (${modifiedSet.size})`],
                ] as [FilterMode, string][]
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setFilterMode(mode)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer ${
                    filterMode === mode
                      ? 'bg-violet-600 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Right Smart Tools + View Controls */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => runAnalysis(allDocIds)}
              disabled={analyzing}
              className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-300 flex items-center gap-1.5 cursor-pointer"
            >
              {analyzing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-400" />
              ) : (
                <ScanSearch className="w-3.5 h-3.5 text-cyan-400" />
              )}
              {analyzing ? 'Analyzing...' : 'Analyze'}
            </button>

            <button
              type="button"
              onClick={() => setShowDuplicates(true)}
              className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-200 flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 text-rose-400" />
              Duplicates
            </button>

            <button
              type="button"
              onClick={() => setShowAutoSort(true)}
              className="px-3 py-1.5 rounded-lg bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/40 text-xs font-medium text-violet-200 flex items-center gap-1.5 cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5 text-violet-400" />
              Auto-Sort
            </button>

            <div className="h-5 w-px bg-zinc-800 mx-0.5" />

            <div className="flex items-center bg-zinc-900 p-0.5 rounded-lg border border-zinc-800">
              <button
                type="button"
                onClick={() => setViewMode('columns')}
                title="Split Columns View"
                className={`p-1.5 rounded cursor-pointer ${
                  viewMode === 'columns' ? 'bg-zinc-800 text-white' : 'text-zinc-500'
                }`}
              >
                <Columns3 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('focused')}
                title="Focused Pack View"
                className={`p-1.5 rounded cursor-pointer ${
                  viewMode === 'focused' ? 'bg-zinc-800 text-white' : 'text-zinc-500'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>

            <input
              type="range"
              min={72}
              max={136}
              value={tileSize}
              onChange={(e) => setTileSize(Number(e.target.value))}
              title="Sticker tile size"
              className="w-20 accent-violet-500"
            />
          </div>
        </div>
      )}

      {/* Bulk Selection Action Bar */}
      {selectedIds.length > 0 && (
        <div className="px-4 py-2 bg-violet-950/60 border-b border-violet-500/30 flex items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-violet-200 font-medium">
            <strong>{selectedIds.length}</strong> sticker(s) selected
          </div>
          <div className="flex items-center gap-2">
            {selectedIds.length === 2 && (
              <button
                type="button"
                onClick={() => {
                  handleSwap(selectedIds[0], selectedIds[1]);
                  setSelectedIds([]);
                }}
                className="px-3 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Swap Selected
              </button>
            )}
            <div className="flex items-center gap-1">
              <FolderInput className="w-3.5 h-3.5 text-violet-300" />
              <select
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) {
                    handleMoveToPack(selectedIds, e.target.value);
                    e.target.value = '';
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-violet-500/40 text-xs text-white cursor-pointer"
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
              className="px-3 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 text-xs font-medium flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-2 py-1 rounded-lg text-xs text-zinc-300 hover:text-white cursor-pointer"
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
            <div className="w-14 h-14 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center">
              <Layers className="w-7 h-7 text-violet-400" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-white">No Packs Loaded Yet</h2>
              <p className="text-xs text-zinc-400 mt-1 max-w-sm">
                Pick one or more of your Telegram sticker packs to start dragging, swapping,
                deduping, and auto-sorting them visually.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowPackSelector(true)}
              className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer"
            >
              Select Sticker Packs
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
              <aside className="w-56 shrink-0 border-r border-zinc-800 bg-zinc-900/60 p-3 space-y-1.5 overflow-y-auto">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 px-2 pb-1">
                  Loaded Packs
                </div>
                {packs.map((p) => (
                  <button
                    key={p.short_name}
                    type="button"
                    onClick={() => setFocusedPackSlug(p.short_name)}
                    className={`w-full text-left px-3 py-2 rounded-xl border transition cursor-pointer ${
                      focusedPackSlug === p.short_name
                        ? 'bg-violet-500/15 border-violet-500/50 text-white'
                        : 'bg-transparent border-transparent text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
                    }`}
                  >
                    <div className="text-xs font-medium truncate">{p.title}</div>
                    <div className="text-[10px] font-mono text-zinc-500">
                      {p.stickers.length}/{p.capacity}
                    </div>
                  </button>
                ))}
              </aside>
            )}

            {/* Pack Boards */}
            <main className="flex-1 overflow-x-auto overflow-y-hidden p-4 flex gap-4 min-w-0">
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
                          <div className="w-full py-12 text-center text-xs text-zinc-500">
                            {pack.stickers.length === 0
                              ? 'Drop stickers here'
                              : 'No stickers match current filter'}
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
                <div className="w-24 h-24 rounded-xl border-2 border-violet-400 bg-zinc-900/95 shadow-2xl checkerboard p-2 flex items-center justify-center">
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
            // Refresh live packs after Telegram apply finishes
            const slugs = packs.map((p) => p.short_name);
            api.loadPacks(slugs, false).then((fresh) => {
              setLivePacks(clonePacks(fresh));
              setPacks(clonePacks(fresh));
              setRemovedDocIds([]);
              setHistoryPast([]);
              setHistoryFuture([]);
              showToast('Synced fresh live state from Telegram!');
            });
          }}
        />
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-zinc-800 border border-zinc-700 text-xs text-white shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
