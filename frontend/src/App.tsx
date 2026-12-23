import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy } from '@dnd-kit/sortable';
import {
  ArrowLeftRight,
  ArrowUpRight,
  Ban,
  Check,
  Clock,
  Columns3,
  Copy,
  FolderInput,
  Layers,
  LayoutGrid,
  Loader2,
  LogOut,
  Plus,
  Redo2,
  RotateCcw,
  ScanSearch,
  Search,
  Send,
  Smile,
  Square,
  Trash2,
  Type,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import { api } from './api';
import { ApplyModal } from './components/ApplyModal';
import { AuthScreen } from './components/AuthScreen';
import { AutoSortModal } from './components/AutoSortModal';
import { BoardColumn } from './components/BoardColumn';
import { DuplicatesModal } from './components/DuplicatesModal';
import { InspectorPanel } from './components/InspectorPanel';
import { PackSelectorModal } from './components/PackSelectorModal';
import {
  PeelCornerPeek,
  PeelCrownDoodle,
  PeelLogo,
  PeelMascotWatermark,
} from './components/PeelBrand';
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
  '#D7FA79', '#f472b6', '#38bdf8', '#34d399', '#fbbf24',
  '#fb7185', '#a78bfa', '#2dd4bf', '#f97316', '#c084fc',
];

type NavSection = 'library' | 'board' | 'edited' | 'pack';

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

export function App() {
  const [auth, setAuth] = useState<AuthStatusResponse | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);

  const [availablePacks, setAvailablePacks] = useState<PackSummary[]>([]);
  const [showPackSelector, setShowPackSelector] = useState(false);
  const [loadingPacks, setLoadingPacks] = useState(false);

  // Live snapshot vs editable draft + undo/redo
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

  // Navigation & UI state
  const [navSection, setNavSection] = useState<NavSection>('library');
  const [focusedPackSlug, setFocusedPackSlug] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [tileSize, setTileSize] = useState(112);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);

  const [showDuplicates, setShowDuplicates] = useState(false);
  const [showAutoSort, setShowAutoSort] = useState(false);
  const [showApply, setShowApply] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 3600);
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
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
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

  // DnD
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
    showToast(`Marked ${docIds.length} sticker${docIds.length === 1 ? '' : 's'} for deletion`);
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
      if (navSection === 'edited' && !modifiedSet.has(s.doc_id)) return false;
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
    [analysisMap, navSection, filterMode, duplicateDocSet, modifiedSet, searchQuery]
  );

  const toggleSelect = (docId: string) => {
    setSelectedIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  };

  // Flat list of visible stickers for Library / Edited / Single-Pack views
  const flatVisibleItems = useMemo(() => {
    const sourcePacks =
      navSection === 'pack' && focusedPackSlug
        ? packs.filter((p) => p.short_name === focusedPackSlug)
        : packs;
    const out: { sticker: StickerItem; packTitle: string; index: number }[] = [];
    for (const p of sourcePacks) {
      p.stickers.forEach((s, idx) => {
        if (matchesFilter(s, p.title)) {
          out.push({ sticker: s, packTitle: p.title, index: idx });
        }
      });
    }
    return out;
  }, [packs, navSection, focusedPackSlug, matchesFilter]);

  if (checkingAuth) {
    return (
      <div className="h-screen w-full bg-[#0B0B0D] flex items-center justify-center text-[#9C9E96] gap-2.5 text-xs">
        <Loader2 className="w-4 h-4 animate-spin text-[#D7FA79]" />
        Waking up peel...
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
  const activeFocusedPack =
    navSection === 'pack' && focusedPackSlug
      ? packs.find((p) => p.short_name === focusedPackSlug) || null
      : null;

  const heroEyebrow =
    navSection === 'board'
      ? 'BOARD'
      : navSection === 'pack'
        ? 'STICKER PACK'
        : navSection === 'edited'
          ? 'DRAFT CHANGES'
          : 'LIBRARY';

  const heroTitle =
    navSection === 'board'
      ? 'STICKER BOARD'
      : navSection === 'edited'
        ? 'RECENTLY EDITED'
        : navSection === 'pack' && activeFocusedPack
          ? activeFocusedPack.title.toUpperCase()
          : 'ALL STICKERS';

  const heroSubtitle =
    navSection === 'board'
      ? 'Organize, drag, swap and curate across your Telegram sticker packs.'
      : navSection === 'pack' && activeFocusedPack
        ? `${activeFocusedPack.stickers.length} / ${activeFocusedPack.capacity} stickers · @${activeFocusedPack.short_name}`
        : `${allDocIds.length} stickers across ${packs.length} loaded ${packs.length === 1 ? 'pack' : 'packs'}`;

  return (
    <div className="h-screen w-full bg-[#0B0B0D] text-[#F4F4F0] flex overflow-hidden">
      {/* LEFT PEEL SIDEBAR */}
      <aside className="w-[244px] shrink-0 bg-[#0D0D10] border-r border-white/[0.07] flex flex-col justify-between overflow-hidden">
        <div className="flex flex-col min-h-0 flex-1">
          {/* Logo Header */}
          <div className="px-4 pt-5 pb-4">
            <PeelLogo compact />
          </div>

          {/* LIBRARY NAV */}
          <div className="px-3 space-y-1">
            <div className="px-2.5 pb-1 text-[10px] font-mono-code font-semibold tracking-[0.16em] text-[#7A7C74] uppercase">
              Library
            </div>

            <button
              type="button"
              onClick={() => setNavSection('library')}
              className={`w-full px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between transition cursor-pointer ${
                navSection === 'library'
                  ? 'bg-[#D7FA79] text-[#141512] shadow-[0_4px_16px_rgba(215,250,121,0.2)]'
                  : 'text-[#C4C6BC] hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <LayoutGrid className="w-4 h-4" />
                ALL STICKERS
              </span>
              <span className="font-mono-code text-[11px] tabular-nums">{allDocIds.length}</span>
            </button>

            <button
              type="button"
              onClick={() => setNavSection('board')}
              className={`w-full px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between transition cursor-pointer ${
                navSection === 'board'
                  ? 'bg-[#D7FA79] text-[#141512] shadow-[0_4px_16px_rgba(215,250,121,0.2)]'
                  : 'text-[#C4C6BC] hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Columns3 className="w-4 h-4" />
                STICKER BOARD
              </span>
              <span className="font-mono-code text-[11px] tabular-nums">{packs.length}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowDuplicates(true)}
              className="w-full px-3 py-2 rounded-xl text-xs font-semibold text-[#C4C6BC] hover:bg-white/[0.05] hover:text-white flex items-center justify-between transition cursor-pointer"
            >
              <span className="flex items-center gap-2.5">
                <Copy className="w-4 h-4" />
                DUPLICATES
              </span>
              <span
                className={`font-mono-code text-[10px] px-1.5 py-0.5 rounded-full tabular-nums ${
                  duplicateDocSet.size > 0
                    ? 'bg-white/[0.1] text-[#D7FA79]'
                    : 'text-[#7A7C74]'
                }`}
              >
                {duplicateDocSet.size}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setNavSection('edited')}
              className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition cursor-pointer ${
                navSection === 'edited'
                  ? 'bg-[#D7FA79] text-[#141512]'
                  : 'text-[#C4C6BC] hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Clock className="w-4 h-4" />
                RECENTLY EDITED
              </span>
              <span className="font-mono-code text-[11px] tabular-nums">
                {pendingChangeCount}
              </span>
            </button>
          </div>

          <div className="mx-4 my-3.5 h-px bg-white/[0.07]" />

          {/* YOUR PACKS LIST (with die-cut sticker icons!) */}
          <div className="px-3 flex-1 min-h-0 flex flex-col">
            <div className="px-2 pb-2 flex items-center justify-between">
              <span className="text-[10px] font-mono-code font-bold tracking-[0.16em] text-[#F4F4F0] uppercase">
                Your Packs
              </span>
              <button
                type="button"
                onClick={() => setShowPackSelector(true)}
                title="Choose / load sticker packs"
                className="w-6 h-6 rounded-lg bg-[#D7FA79] hover:bg-[#E3FF94] text-[#141512] flex items-center justify-center transition cursor-pointer shadow-sm"
              >
                <Plus className="w-4 h-4 stroke-[2.8]" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {packs.map((p) => {
                const isActive = navSection === 'pack' && focusedPackSlug === p.short_name;
                const pct = Math.min(100, Math.round((p.stickers.length / p.capacity) * 100));
                return (
                  <button
                    key={p.short_name}
                    type="button"
                    onClick={() => {
                      setFocusedPackSlug(p.short_name);
                      setNavSection('pack');
                    }}
                    className={`w-full text-left px-2 py-1.5 rounded-xl border transition flex items-center gap-2.5 cursor-pointer ${
                      isActive
                        ? 'bg-white/[0.08] border-[#D7FA79]/40'
                        : 'bg-transparent border-transparent hover:bg-white/[0.04]'
                    }`}
                  >
                    <img
                      src={`/api/packs/${p.short_name}/icon`}
                      alt=""
                      loading="lazy"
                      className="w-9 h-9 object-contain sticker-cutout shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-[#F4F4F0] truncate">
                        {p.title}
                      </div>
                      <div className="text-[10px] font-mono-code text-[#8A8C84] tabular-nums">
                        {p.stickers.length} / {p.capacity}
                      </div>
                      <div className="mt-1 h-[3px] w-full bg-white/[0.08] rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#D7FA79]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  </button>
                );
              })}

              {packs.length === 0 && (
                <button
                  type="button"
                  onClick={() => setShowPackSelector(true)}
                  className="w-full py-6 px-3 rounded-2xl border border-dashed border-white/[0.12] hover:border-[#D7FA79]/60 text-xs text-[#9C9E96] hover:text-[#D7FA79] transition cursor-pointer"
                >
                  + Load your Telegram packs
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Bottom Corner Peeking Peel Mascot */}
        <PeelCornerPeek />
      </aside>

      {/* MAIN CANVAS */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Slim Top Strip */}
        <header className="h-11 px-5 border-b border-white/[0.06] bg-[#0B0B0D] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setNavSection('library')}
              className={`px-3 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                navSection !== 'board'
                  ? 'bg-white/[0.08] border border-white/[0.12] text-white'
                  : 'text-[#8A8C84] hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5 text-[#D7FA79]" />
              Packs ({packs.length})
            </button>
            <button
              type="button"
              onClick={() => setNavSection('board')}
              className={`px-3 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                navSection === 'board'
                  ? 'bg-white/[0.08] border border-white/[0.12] text-white'
                  : 'text-[#8A8C84] hover:text-white'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5 text-[#D7FA79]" />
              Board
            </button>
          </div>

          <div className="flex items-center gap-2">
            {/* Undo / Redo */}
            <div className="flex items-center bg-white/[0.04] rounded-lg border border-white/[0.07] p-0.5">
              <button
                type="button"
                disabled={historyPast.length === 0}
                onClick={handleUndo}
                title="Undo (Ctrl+Z)"
                className="p-1 rounded text-[#C4C6BC] hover:text-white disabled:opacity-25 cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={historyFuture.length === 0}
                onClick={handleRedo}
                title="Redo (Ctrl+Y)"
                className="p-1 rounded text-[#C4C6BC] hover:text-white disabled:opacity-25 cursor-pointer"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {pendingChangeCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  commitDraft(clonePacks(livePacks), []);
                  showToast('Draft reset to live Telegram state');
                }}
                className="px-2 py-1 rounded-lg text-[11px] text-[#9C9E96] hover:text-white hover:bg-white/[0.06] flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            )}

            <div className="h-4 w-px bg-white/[0.08]" />

            <span className="text-xs text-[#9C9E96] font-medium hidden sm:inline">
              {auth.user?.first_name || auth.user?.username || 'Connected'}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              title="Disconnect Telegram session"
              className="p-1.5 rounded-lg text-[#7A7C74] hover:text-rose-400 hover:bg-white/[0.05] transition cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        {/* HERO HEADER */}
        <div className="px-6 pt-5 pb-3.5 relative flex items-center justify-between gap-4 shrink-0 overflow-hidden">
          <PeelMascotWatermark className="w-44 h-28 absolute left-[42%] -top-1 hidden lg:block" />

          <div className="relative z-10 min-w-0">
            <div className="text-[10px] font-mono-code tracking-[0.22em] text-[#8A8C84] uppercase mb-0.5">
              {heroEyebrow}
            </div>
            <div className="flex items-start gap-1.5">
              <h1 className="font-display font-extrabold text-[38px] leading-[0.95] text-[#F4F4F0] tracking-[-0.04em] truncate">
                {heroTitle}
              </h1>
              <PeelCrownDoodle className="w-7 h-7 shrink-0 -mt-2" />
            </div>
            <p className="text-xs text-[#9C9E96] mt-1.5">{heroSubtitle}</p>
          </div>

          {/* Right Hero Actions + Signature Torn-Paper Sync CTA */}
          <div className="relative z-10 flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => runAnalysis(allDocIds)}
              disabled={analyzing || packs.length === 0}
              className="px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-semibold text-[#E2E4DC] flex items-center gap-1.5 transition cursor-pointer disabled:opacity-40"
            >
              {analyzing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D7FA79]" />
              ) : (
                <ScanSearch className="w-3.5 h-3.5 text-[#D7FA79]" />
              )}
              {analyzing ? 'Scanning' : 'Analyze'}
            </button>

            <button
              type="button"
              onClick={() => setShowAutoSort(true)}
              disabled={packs.length === 0}
              className="px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-semibold text-[#E2E4DC] flex items-center gap-1.5 transition cursor-pointer disabled:opacity-40"
            >
              <Wand2 className="w-3.5 h-3.5 text-[#D7FA79]" />
              Auto-Sort
            </button>

            {/* Signature Acid-Lime Torn-Paper Sync CTA */}
            <button
              type="button"
              disabled={packs.length === 0}
              onClick={() => setShowApply(true)}
              className="relative px-5 py-2.5 bg-[#D7FA79] hover:bg-[#E3FF94] text-[#141512] font-extrabold text-[13px] torn-cta flex items-center gap-2 transition-transform hover:scale-[1.02] active:scale-[0.98] disabled:opacity-40 cursor-pointer shadow-[0_8px_28px_rgba(215,250,121,0.22)]"
            >
              <Send className="w-4 h-4 stroke-[2.5]" />
              <span>Sync to Telegram</span>
              {pendingChangeCount > 0 ? (
                <span className="px-1.5 py-0.5 rounded-full bg-[#141512] text-[#D7FA79] text-[10px] font-mono-code tabular-nums">
                  {pendingChangeCount}
                </span>
              ) : (
                <ArrowUpRight className="w-4 h-4 stroke-[2.5]" />
              )}
            </button>
          </div>
        </div>

        {/* SEARCH & FILTER BAR */}
        {packs.length > 0 && (
          <div className="px-6 pb-3 space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2.5 flex-wrap">
              <div className="flex items-center gap-2 flex-1 min-w-[260px]">
                {/* Pill Search with Ctrl K */}
                <div className="relative flex-1 max-w-md">
                  <Search className="w-3.5 h-3.5 text-[#8A8C84] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search stickers, emoji, or text..."
                    className="w-full pl-9 pr-14 py-2 rounded-xl bg-[#131317] border border-white/[0.09] text-xs text-white placeholder:text-[#7A7C74] focus:outline-none focus:border-[#D7FA79]/70 transition"
                  />
                  {searchQuery ? (
                    <button
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8A8C84] hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.08] font-mono-code text-[10px] text-[#8A8C84]">
                      Ctrl K
                    </kbd>
                  )}
                </div>

                {/* Peel Filter Chips */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(
                    [
                      ['all', 'All', null],
                      ['transparent', 'Transparent', <Square key="tr" className="w-3 h-3 border-dashed" />],
                      ['white', 'White BG', <span key="wh" className="w-2.5 h-2.5 rounded-[2px] bg-[#F2EEE4]" />],
                      ['has_text', 'Has Text', <Type key="tx" className="w-3 h-3" />],
                      ['no_text', 'No Text', <Ban key="nt" className="w-3 h-3" />],
                    ] as [FilterMode, string, React.ReactNode][]
                  ).map(([mode, label, icon]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setFilterMode(mode)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition cursor-pointer ${
                        filterMode === mode
                          ? 'bg-[#D7FA79] border-[#D7FA79] text-[#141512]'
                          : 'bg-[#131317] border-white/[0.09] text-[#C4C6BC] hover:border-white/[0.2] hover:text-white'
                      }`}
                    >
                      {icon}
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Right View & Size Controls */}
              <div className="flex items-center gap-2 shrink-0">
                {navSection !== 'board' && (
                  <input
                    type="range"
                    min={84}
                    max={148}
                    value={tileSize}
                    onChange={(e) => setTileSize(Number(e.target.value))}
                    title="Sticker tile size"
                    className="w-20 accent-[#D7FA79]"
                  />
                )}
                <div className="flex items-center bg-[#131317] p-0.5 rounded-xl border border-white/[0.09]">
                  <button
                    type="button"
                    onClick={() => setNavSection('library')}
                    title="All Stickers Grid"
                    className={`p-1.5 rounded-lg transition cursor-pointer ${
                      navSection !== 'board'
                        ? 'bg-[#D7FA79] text-[#141512]'
                        : 'text-[#8A8C84] hover:text-white'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setNavSection('board')}
                    title="Sticker Board Columns"
                    className={`p-1.5 rounded-lg transition cursor-pointer ${
                      navSection === 'board'
                        ? 'bg-[#D7FA79] text-[#141512]'
                        : 'text-[#8A8C84] hover:text-white'
                    }`}
                  >
                    <Columns3 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Secondary Selection Row (Library / Pack views) */}
            {navSection !== 'board' && (
              <div className="flex items-center justify-between text-[11px] text-[#8A8C84] pt-0.5">
                <div className="flex items-center gap-3">
                  <span>
                    Showing <strong className="text-[#F4F4F0]">{flatVisibleItems.length}</strong>{' '}
                    stickers
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <span>Select:</span>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(allDocIds)}
                    className="text-[#F4F4F0] hover:text-[#D7FA79] font-semibold cursor-pointer"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(flatVisibleItems.map((x) => x.sticker.doc_id))}
                    className="hover:text-[#D7FA79] cursor-pointer"
                  >
                    Visible
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="hover:text-[#D7FA79] cursor-pointer"
                  >
                    None
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* MAIN CONTENT AREA + OPTIONAL INSPECTOR */}
        <div className="flex-1 flex min-h-0 overflow-hidden relative">
          {packs.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center p-8">
              <div className="w-16 h-16 rounded-2xl bg-[#D7FA79]/10 border border-[#D7FA79]/30 flex items-center justify-center">
                <Layers className="w-7 h-7 text-[#D7FA79]" />
              </div>
              <div>
                <h2 className="font-display font-extrabold text-xl text-white">
                  Pick your sticker packs
                </h2>
                <p className="text-xs text-[#9C9E96] mt-1 max-w-xs">
                  Load your Telegram packs to drag, swap, find duplicates, and auto-sort them with
                  peel.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPackSelector(true)}
                className="px-5 py-2.5 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] text-[#141512] text-xs font-extrabold cursor-pointer transition"
              >
                Choose Packs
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
              {navSection === 'board' ? (
                /* STICKER BOARD — Multi-pack Ripped-Paper Columns */
                <main className="flex-1 overflow-x-auto overflow-y-hidden px-6 pb-20 pt-1 flex gap-4 min-w-0">
                  {packs.map((pack, colIdx) => {
                    const filteredStickers = pack.stickers.filter((s) =>
                      matchesFilter(s, pack.title)
                    );
                    return (
                      <BoardColumn
                        key={pack.short_name}
                        pack={pack}
                        columnIndex={colIdx}
                        isDraggingAny={activeDragId !== null}
                        onFocusPack={() => {
                          setFocusedPackSlug(pack.short_name);
                          setNavSection('pack');
                        }}
                      >
                        <SortableContext
                          items={filteredStickers.map((s) => s.doc_id)}
                          strategy={rectSortingStrategy}
                        >
                          <div className="grid grid-cols-2 gap-2">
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
                                  compact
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
                          </div>
                        </SortableContext>
                      </BoardColumn>
                    );
                  })}
                </main>
              ) : (
                /* ALL STICKERS / SINGLE PACK / EDITED — Responsive Grid */
                <main className="flex-1 overflow-y-auto px-6 pb-24 pt-1 min-w-0">
                  <SortableContext
                    items={flatVisibleItems.map((x) => x.sticker.doc_id)}
                    strategy={rectSortingStrategy}
                  >
                    <div className="flex flex-wrap gap-3 content-start">
                      {flatVisibleItems.map(({ sticker, index }) => {
                        const cid = clusterMap[sticker.doc_id];
                        return (
                          <StickerTile
                            key={sticker.doc_id}
                            sticker={sticker}
                            index={index}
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
                      {flatVisibleItems.length === 0 && (
                        <div className="w-full py-20 text-center text-xs text-[#8A8C84]">
                          No stickers match your current filter.
                        </div>
                      )}
                    </div>
                  </SortableContext>
                </main>
              )}

              <DragOverlay>
                {activeDragInfo ? (
                  <div className="w-24 h-24 rounded-2xl ring-2 ring-[#D7FA79] bg-[#161812]/95 shadow-2xl p-2 flex items-center justify-center rotate-2">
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

          {/* RIGHT INSPECTOR PANEL */}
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
                if (info && navSection === 'pack') setFocusedPackSlug(info.packSlug);
              }}
              onRemove={(docId) => handleRemoveStickers([docId])}
            />
          )}

          {/* FLOATING BOTTOM SELECTION DOCK (Exact Peel mockup!) */}
          {selectedIds.length > 0 && (
            <div className="absolute bottom-4 left-6 right-6 z-30 pointer-events-none flex justify-center">
              <div className="pointer-events-auto w-full max-w-4xl px-4 py-2.5 rounded-2xl bg-[#131317]/95 backdrop-blur-xl border border-white/[0.12] shadow-[0_18px_50px_rgba(0,0,0,0.75)] flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-md bg-[#D7FA79] text-[#141512] flex items-center justify-center">
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </span>
                  <span className="text-xs font-semibold text-white tabular-nums">
                    {selectedIds.length} sticker{selectedIds.length === 1 ? '' : 's'} selected
                  </span>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {selectedIds.length === 2 && (
                    <button
                      type="button"
                      onClick={() => {
                        handleSwap(selectedIds[0], selectedIds[1]);
                        setSelectedIds([]);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] text-[#141512] text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      Swap
                    </button>
                  )}

                  <div className="relative flex items-center">
                    <FolderInput className="w-3.5 h-3.5 text-[#D7FA79] absolute left-2.5 pointer-events-none" />
                    <select
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) {
                          handleMoveToPack(selectedIds, e.target.value);
                          e.target.value = '';
                        }
                      }}
                      className="pl-8 pr-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] text-xs font-medium text-white cursor-pointer"
                    >
                      <option value="" disabled className="bg-[#131317]">
                        Move to Pack...
                      </option>
                      {packs.map((p) => (
                        <option key={p.short_name} value={p.short_name} className="bg-[#131317]">
                          {p.title} ({p.stickers.length}/120)
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedIds.length === 1 && (
                    <button
                      type="button"
                      onClick={() => setInspectedId(selectedIds[0])}
                      className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <Smile className="w-3.5 h-3.5 text-[#C4C6BC]" />
                      Edit Emoji
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleRemoveStickers(selectedIds)}
                    className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-semibold text-rose-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="p-1.5 rounded-lg text-[#8A8C84] hover:text-white cursor-pointer"
                    title="Clear selection"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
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
            if (info && navSection === 'pack') setFocusedPackSlug(info.packSlug);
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
              showToast('Synced with Telegram!');
            });
          }}
        />
      )}

      {/* Peel Toast */}
      {toast && (
        <div className="fixed bottom-5 right-6 z-50 px-4 py-2 rounded-xl bg-[#D7FA79] text-[#141512] text-xs font-extrabold shadow-[0_12px_36px_rgba(215,250,121,0.28)]">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
