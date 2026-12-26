import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Bookmark,
  Check,
  ChevronDown,
  Clock,
  Columns3,
  Copy,
  CopyPlus,
  Eye,
  EyeOff,
  Filter,
  FolderInput,
  History,
  ImageDown,
  Layers,
  LayoutGrid,
  Loader2,
  LogOut,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Redo2,
  RotateCcw,
  ScanSearch,
  Search,
  Send,
  Settings2,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Square,
  Star,
  Trash2,
  Type,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import { api } from './api';
import { clearCache, readCached, readCachedThumbs, writeCached, writeCachedThumbs } from './localCache';
import { exportPackAsPosterPng } from './packPosterExport';
import {
  ensurePixelColors,
  loadAiCaptions,
  saveAiCaptions,
  scoreStickerSemantic,
} from './semanticSearch';
import { AuthScreen } from './components/AuthScreen';
import { BoardColumn } from './components/BoardColumn';
import { BoardSkeleton } from './components/BoardSkeleton';
import { DialogSkeleton, PageSkeleton } from './components/Skeletons';
import { InspectorPanel } from './components/InspectorPanel';
import { PackSelectorModal } from './components/PackSelectorModal';
import {
  PeelCornerPeek,
  PeelCrownDoodle,
  PeelLogo,
  PeelMascotWatermark,
} from './components/PeelBrand';
import { StickerContextMenu } from './components/StickerContextMenu';
import { StickerTile } from './components/StickerTile';
import type {
  AuthStatusResponse,
  AutoSortResponse,
  DuplicateGroup,
  FilterMode,
  LoadedPack,
  PackSummary,
  ProposedPack,
  StickerAnalysis,
  StickerItem,
  StudioStateResponse,
} from './types';

const loadApplyModal = () => import('./components/ApplyModal');
const ApplyModal = React.lazy(() => loadApplyModal().then((m) => ({ default: m.ApplyModal })));
const loadAutoOrganizePage = () => import('./components/AutoOrganizePage');
const AutoOrganizePage = React.lazy(() => loadAutoOrganizePage().then((m) => ({ default: m.AutoOrganizePage })));
const loadAutoSortModal = () => import('./components/AutoSortModal');
const AutoSortModal = React.lazy(() => loadAutoSortModal().then((m) => ({ default: m.AutoSortModal })));
const loadDuplicatesPage = () => import('./components/DuplicatesPage');
const DuplicatesPage = React.lazy(() => loadDuplicatesPage().then((m) => ({ default: m.DuplicatesPage })));
const loadFullPreviewModal = () => import('./components/FullPreviewModal');
const FullPreviewModal = React.lazy(() => loadFullPreviewModal().then((m) => ({ default: m.FullPreviewModal })));
const loadPackActionsModal = () => import('./components/PackActionsModal');
const PackActionsModal = React.lazy(() => loadPackActionsModal().then((m) => ({ default: m.PackActionsModal })));

/** Fetch the split screens once the browser is idle, so opening one is still instant. */
function prefetchScreens(): void {
  const fetchAll = () => [loadApplyModal, loadAutoOrganizePage, loadAutoSortModal, loadDuplicatesPage, loadFullPreviewModal, loadPackActionsModal].forEach((load) => void load());
  if ('requestIdleCallback' in window) window.requestIdleCallback(fetchAll);
  else setTimeout(fetchAll, 2000);
}

const LS_AUTH = 'peel_auth_v1';

/** The last signed-in account, shown while the server confirms it is still signed in. */
function readRememberedAuth(): AuthStatusResponse | null {
  try {
    return JSON.parse(localStorage.getItem(LS_AUTH) || 'null');
  } catch {
    return null;
  }
}

const CLUSTER_COLORS = [
  '#D7FA79', '#f472b6', '#38bdf8', '#34d399', '#fbbf24',
  '#fb7185', '#a78bfa', '#2dd4bf', '#f97316', '#c084fc',
];

const LS_PREFS = 'peel_prefs_v2';
const LS_DRAFT = 'peel_draft_v2';
const LS_LOADED_PACKS = 'peel_loaded_packs_v1';

function getSavedPackSlugs(userId?: number): string[] {
  try {
    const key = userId ? `${LS_LOADED_PACKS}_${userId}` : LS_LOADED_PACKS;
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
  } catch {
    return [];
  }
}

function savePackSlugs(slugs: string[], userId?: number): void {
  try {
    const key = userId ? `${LS_LOADED_PACKS}_${userId}` : LS_LOADED_PACKS;
    const unique = Array.from(new Set(slugs.filter(Boolean)));
    if (unique.length > 0) {
      localStorage.setItem(key, JSON.stringify(unique));
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

type NavSection = 'library' | 'board' | 'duplicates' | 'organize' | 'edited' | 'favourites' | 'collection' | 'pack';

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

function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(LS_PREFS) || '{}');
  } catch {
    return {};
  }
}

export function App() {
  const initialPrefs = useMemo(() => loadPrefs(), []);

  const [auth, setAuth] = useState<AuthStatusResponse | null>(readRememberedAuth);
  const [checkingAuth, setCheckingAuth] = useState(() => !readRememberedAuth());

  const [availablePacks, setAvailablePacks] = useState<PackSummary[]>([]);
  const [showPackSelector, setShowPackSelector] = useState(false);
  const [loadingPacks, setLoadingPacks] = useState(false);
  const [restoringCount, setRestoringCount] = useState(0);
  const [openedCount, setOpenedCount] = useState(0);
  const [listLoaded, setListLoaded] = useState(false);
  const prefetchedRef = useRef<Map<string, { at: number; opened: Promise<LoadedPack[]> }>>(new Map());
  const studioLoadedRef = useRef(false);
  const [thumbProgress, setThumbProgress] = useState<{ done: number; total: number; secondsLeft: number | null } | null>(null);
  const hasEditsRef = useRef(false);

  // Live snapshot vs editable draft + undo/redo
  const [livePacks, setLivePacks] = useState<LoadedPack[]>([]);
  const [packs, setPacks] = useState<LoadedPack[]>([]);
  const [removedDocIds, setRemovedDocIds] = useState<string[]>([]);
  const [historyPast, setHistoryPast] = useState<{ packs: LoadedPack[]; removed: string[] }[]>([]);
  const [historyFuture, setHistoryFuture] = useState<{ packs: LoadedPack[]; removed: string[] }[]>([]);
  const [savedDraftBanner, setSavedDraftBanner] = useState<{
    packs: LoadedPack[];
    removed: string[];
  } | null>(null);

  // Local Studio State (Favourites, Virtual Collections, Retained Duplicates)
  const [studioState, setStudioState] = useState<StudioStateResponse>({
    favourites: [],
    collections: [],
    retained_duplicates: [],
  });
  const [newCollectionName, setNewCollectionName] = useState('');
  const [creatingCol, setCreatingCol] = useState(false);

  // Analysis, duplicates & clusters
  const [analysisMap, setAnalysisMap] = useState<Record<string, StickerAnalysis>>({});
  const [analysisProgress, setAnalysisProgress] = useState<{ done: number; total: number } | null>(null);
  const [dupGroups, setDupGroups] = useState<DuplicateGroup[]>([]);
  const [clusterMap, setClusterMap] = useState<Record<string, number>>({});

  // Persistent UI & Layout Preferences
  const [navSection, setNavSection] = useState<NavSection>(initialPrefs.navSection || 'library');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(Boolean(initialPrefs.sidebarCollapsed));
  const [hiddenPackSlugs, setHiddenPackSlugs] = useState<string[]>(initialPrefs.hiddenPackSlugs || []);
  const [boardColWidth, setBoardColWidth] = useState<number>(initialPrefs.boardColWidth || 256);
  const [boardInnerCols, setBoardInnerCols] = useState<number>(initialPrefs.boardInnerCols || 2);
  const [focusedPackSlug, setFocusedPackSlug] = useState<string | null>(null);
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [aiCaptions, setAiCaptions] = useState<Record<string, string>>(() => loadAiCaptions());
  const [visionIndexing, setVisionIndexing] = useState<{ done: number; total: number } | null>(null);
  const [colorTick, setColorTick] = useState(0);
  const colorTickTimerRef = useRef<number | null>(null);
  const [filterMode, setFilterMode] = useState<FilterMode>(initialPrefs.filterMode || 'all');
  const [tileSize, setTileSize] = useState<number>(initialPrefs.tileSize || 112);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>(initialPrefs.columnWidths || {});
  const [collapsedCols, setCollapsedCols] = useState<Record<string, boolean>>(initialPrefs.collapsedCols || {});

  // Selection, Inspection, Preview, Context Menu, Modals
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [lastSelectedId, setLastSelectedId] = useState<string | null>(null);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; key: string } | null>(null);
  const [packCtxMenu, setPackCtxMenu] = useState<{ x: number; y: number; slug: string } | null>(null);

  const [packActionTarget, setPackActionTarget] = useState<{
    pack: LoadedPack | null;
    tab?: 'manage' | 'duplicate' | 'merge' | 'split' | 'create' | 'delete';
  } | null>(null);
  const [showAutoSort, setShowAutoSort] = useState(false);
  const [applyModalTab, setApplyModalTab] = useState<'sync' | 'backups' | null>(null);
  const [showFilterMenu, setShowFilterMenu] = useState(false);
  const [showLayoutMenu, setShowLayoutMenu] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 3600);
  }, []);

  // Persist UI preferences
  useEffect(() => {
    try {
      localStorage.setItem(
        LS_PREFS,
        JSON.stringify({
          navSection: navSection === 'pack' || navSection === 'collection' ? 'library' : navSection,
          sidebarCollapsed,
          hiddenPackSlugs,
          boardColWidth,
          boardInnerCols,
          filterMode,
          tileSize,
          columnWidths,
          collapsedCols,
        })
      );
    } catch {
      // ignore
    }
  }, [navSection, sidebarCollapsed, hiddenPackSlugs, boardColWidth, boardInnerCols, filterMode, tileSize, columnWidths, collapsedCols]);

  useEffect(() => {
    if (!packCtxMenu && !showFilterMenu && !showLayoutMenu) return;
    const close = () => {
      setPackCtxMenu(null);
      setShowFilterMenu(false);
      setShowLayoutMenu(false);
    };
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [packCtxMenu, showFilterMenu, showLayoutMenu]);

  const hiddenPackSet = useMemo(() => new Set(hiddenPackSlugs), [hiddenPackSlugs]);
  const visibleLoadedPacks = useMemo(
    () => packs.filter((p) => !hiddenPackSet.has(p.short_name)),
    [packs, hiddenPackSet]
  );

  const toggleHidePack = (slug: string) => {
    setHiddenPackSlugs((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]
    );
  };

  // Studio state belongs to the signed-in account: the cached copy shows until the server answers
  useEffect(() => {
    const userId = auth?.user?.id;
    if (!auth?.connected) return;
    studioLoadedRef.current = false;
    void (async () => {
      const cached = userId ? await readCached<StudioStateResponse>(`studio:${userId}`) : null;
      if (cached && !studioLoadedRef.current) setStudioState(cached);
      try {
        const fresh = await api.getStudioState();
        studioLoadedRef.current = true;
        setStudioState(fresh);
      } catch {
        // the cached copy stays on screen
      }
    })();
  }, [auth?.connected, auth?.user?.id]);

  useEffect(() => {
    const userId = auth?.user?.id;
    if (userId && studioLoadedRef.current) void writeCached(`studio:${userId}`, studioState);
  }, [auth?.user?.id, studioState]);

  // Initial auth check: show what this browser remembers, then confirm with the server
  useEffect(() => {
    prefetchScreens();
    const remembered = readRememberedAuth();
    if (remembered) void restorePacks(remembered.user?.id);
    api
      .authStatus()
      .then((res) => {
        setAuth(res);
        if (res.connected) {
          localStorage.setItem(LS_AUTH, JSON.stringify(res));
          if (!remembered || remembered.user?.id !== res.user?.id) void restorePacks(res.user?.id);
        } else {
          forgetBrowserCopy();
        }
      })
      .catch(() => {
        if (!remembered) setAuth({ connected: false, mode: 'none', needs_password: false });
      })
      .finally(() => setCheckingAuth(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const forgetBrowserCopy = () => {
    localStorage.removeItem(LS_AUTH);
    thumbCacheRef.current.clear();
    void clearCache();
    setPacks([]);
    setLivePacks([]);
    setAvailablePacks([]);
    setStudioState({ favourites: [], collections: [], retained_duplicates: [] });
    studioLoadedRef.current = false;
    prefetchedRef.current.clear();
    setListLoaded(false);
  };

  const showCachedPacks = async (cached: LoadedPack[]) => {
    const thumbs = await readCachedThumbs(cached.flatMap((p) => p.stickers.map((s) => s.doc_id)));
    for (const [id, url] of Object.entries(thumbs)) thumbCacheRef.current.set(id, url);
    const painted = cached.map((p) => ({
      ...p,
      stickers: p.stickers.map((s) => ({ ...s, preview_url: thumbs[s.doc_id] || s.preview_url })),
    }));
    setLivePacks(clonePacks(painted));
    setPacks(clonePacks(painted));
    setFocusedPackSlug(painted[0].short_name);
  };

  /** Check the cached board against Telegram, without undoing anything edited in the meantime. */
  const refreshQuietly = async (slugs: string[]) => {
    try {
      const fresh = await api.loadPacks(slugs);
      if (!hasEditsRef.current) {
        const painted = fresh.map((p) => ({
          ...p,
          stickers: p.stickers.map((s) => ({ ...s, preview_url: thumbCacheRef.current.get(s.doc_id) || s.preview_url })),
        }));
        setLivePacks(clonePacks(painted));
        setPacks(clonePacks(painted));
      }
      void streamPackThumbs(fresh);
      offerSavedDraft(slugs);
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to refresh packs');
      return false;
    }
  };

  const rememberPackList = (list: PackSummary[], userId = auth?.user?.id) => {
    setAvailablePacks(list);
    if (userId) void writeCached(`list:${userId}`, list);
    // Warm the covers so the pack picker opens with its pictures in place
    setTimeout(() => {
      for (const item of list.slice(0, 24)) {
        if (item.icon_url) new Image().src = item.icon_url;
      }
    }, 1500);
  };

  const refreshPackList = () => {
    api.listPacks().then((list) => rememberPackList(list)).catch(() => {});
  };

  /** Ticking a pack in the picker starts fetching it, so it is ready when Open is pressed. */
  const prefetchPack = (slug: string) => {
    if (packs.some((p) => p.short_name === slug) || prefetchedRef.current.has(slug)) return;
    const opened = api.loadPacks([slug]);
    prefetchedRef.current.set(slug, { at: Date.now(), opened });
    opened
      .then(async ([pack]) => {
        const ids = pack.stickers.map((s) => s.doc_id).filter((id) => !thumbCacheRef.current.has(id));
        const stored = await readCachedThumbs(ids);
        for (const [id, url] of Object.entries(stored)) thumbCacheRef.current.set(id, url);
        const missing = ids.filter((id) => !stored[id]);
        for (let i = 0; i < missing.length; i += 24) {
          const { thumbs } = await api.fetchPackThumbs(slug, missing.slice(i, i + 24));
          for (const [id, url] of Object.entries(thumbs)) thumbCacheRef.current.set(id, url);
          void writeCachedThumbs(thumbs);
        }
      })
      .catch(() => prefetchedRef.current.delete(slug));
  };

  const withThumbs = (pack: LoadedPack): LoadedPack => ({
    ...pack,
    stickers: pack.stickers.map((s) => ({ ...s, preview_url: thumbCacheRef.current.get(s.doc_id) || s.preview_url })),
  });

  /** Put a pack the server just changed on screen, keeping the pictures already downloaded. */
  const adoptPack = (pack: LoadedPack, append = false) => {
    const painted = withThumbs(pack);
    const apply = (list: LoadedPack[]) =>
      list.some((p) => p.short_name === painted.short_name)
        ? list.map((p) => (p.short_name === painted.short_name ? painted : p))
        : append
          ? [...list, painted]
          : list;
    setLivePacks(apply);
    setPacks(apply);
    void streamPackThumbs([painted], true);
  };

  /** Rename and cover changes show at once; the draft's sticker order is left alone. */
  const updatePackMeta = async (
    slug: string,
    optimistic: Partial<Pick<LoadedPack, 'title' | 'icon_url'>>,
    request: () => Promise<LoadedPack>
  ) => {
    const before = packs.find((p) => p.short_name === slug);
    const patch = (meta: Partial<LoadedPack>) => {
      const apply = <T extends { short_name: string }>(list: T[]) =>
        list.map((p) => (p.short_name === slug ? { ...p, ...meta } : p));
      setPacks(apply);
      setLivePacks(apply);
      setAvailablePacks(apply);
      setPackActionTarget((target) =>
        target?.pack?.short_name === slug ? { ...target, pack: { ...target.pack, ...meta } } : target
      );
    };
    patch(optimistic);
    try {
      const { title, icon_url, has_custom_cover, live_hash } = await request();
      patch({ title, icon_url, has_custom_cover, live_hash });
    } catch (err) {
      if (before) patch({ title: before.title, icon_url: before.icon_url });
      showToast(err instanceof Error ? err.message : 'Could not save that change');
      throw err;
    }
  };

  // Saved packs are opened straight away; the full list only feeds the selector and can arrive later
  const restorePacks = async (userId?: number) => {
    const saved = getSavedPackSlugs(userId);
    setRestoringCount(saved.length);
    const cached = userId ? await readCached<LoadedPack[]>(`packs:${userId}`) : null;
    const usable = cached && cached.length > 0 && saved.every((slug) => cached.some((p) => p.short_name === slug));
    if (usable) await showCachedPacks(cached);
    const opening = saved.length === 0 ? Promise.resolve(false) : usable ? refreshQuietly(saved) : handleLoadPacks(saved, false, userId);
    if (userId) {
      const cachedList = await readCached<PackSummary[]>(`list:${userId}`);
      if (cachedList) setAvailablePacks(cachedList);
    }
    try {
      const list = await api.listPacks();
      rememberPackList(list, userId);
      // With a cached board on screen, a failed refresh only needs its error message
      if (!(await opening) && !usable) {
        // A saved pack may have been deleted since the last visit
        const owned = new Set(list.map((item) => item.short_name));
        const stillThere = saved.filter((slug) => owned.has(slug));
        if (stillThere.length > 0 && stillThere.length < saved.length) {
          await handleLoadPacks(stillThere, false, userId);
        } else {
          setShowPackSelector(true);
        }
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to list packs');
    } finally {
      setRestoringCount(0);
      setListLoaded(true);
    }
  };

  const handleConnected = async (status: AuthStatusResponse) => {
    setAuth(status);
    localStorage.setItem(LS_AUTH, JSON.stringify(status));
    await restorePacks(status.user?.id);
  };

  const handleLogout = async () => {
    await api.authLogout();
    forgetBrowserCopy();
    setAuth({ connected: false, mode: 'none', needs_password: false });
    setPacks([]);
    setLivePacks([]);
    setAvailablePacks([]);
    setSelectedIds([]);
    setInspectedId(null);
  };

  // Chunked non-blocking background analysis
  const runAnalysis = useCallback(async (docIds: string[]) => {
    const unique = Array.from(new Set(docIds));
    if (!unique.length) return;
    setAnalysisProgress({ done: 0, total: unique.length });
    const chunkSize = 40;
    try {
      for (let i = 0; i < unique.length; i += chunkSize) {
        const batch = unique.slice(i, i + chunkSize);
        const res = await api.analyze(batch, true);
        setAnalysisMap((prev) => ({ ...prev, ...res }));
        setAnalysisProgress({ done: Math.min(i + batch.length, unique.length), total: unique.length });
      }
      const dups = await api.findDuplicates(unique, 0.86, false);
      setDupGroups(dups.filter((g) => !g.is_retained));
    } catch {
      // ignore
    } finally {
      setAnalysisProgress(null);
    }
  }, []);

  const thumbCacheRef = useRef<Map<string, string>>(new Map());
  const thumbStreamTokenRef = useRef(0);

  const applyThumbMap = useCallback((newThumbs: Record<string, string>) => {
    const keys = Object.keys(newThumbs);
    if (keys.length === 0) return;
    for (const k of keys) {
      thumbCacheRef.current.set(k, newThumbs[k]);
    }
    const patch = (list: LoadedPack[]) =>
      list.map((p) => {
        let changed = false;
        const nextStickers = p.stickers.map((s) => {
          const url = newThumbs[s.doc_id];
          if (url && s.preview_url !== url) {
            changed = true;
            return { ...s, preview_url: url };
          }
          return s;
        });
        return changed ? { ...p, stickers: nextStickers } : p;
      });
    setPacks(patch);
    setLivePacks(patch);
  }, []);

  const streamPackThumbs = useCallback(
    async (loadedPacks: LoadedPack[], alongside = false) => {
      // A single changed pack streams next to the current load instead of cancelling it
      const token = alongside ? thumbStreamTokenRef.current : ++thumbStreamTokenRef.current;
      // First apply any already-cached thumbs instantly
      const instantHits: Record<string, string> = {};
      const jobs: Array<{ slug: string; docIds: string[]; depth: number }> = [];
      const CHUNK = 24;
      const WORKERS = 6;
      for (const p of loadedPacks) {
        const missing: string[] = [];
        for (const s of p.stickers) {
          const cached = thumbCacheRef.current.get(s.doc_id);
          if (cached) {
            instantHits[s.doc_id] = cached;
          } else if (!s.preview_url) {
            missing.push(s.doc_id);
          }
        }
        for (let i = 0; i < missing.length; i += CHUNK) {
          jobs.push({ slug: p.short_name, docIds: missing.slice(i, i + CHUNK), depth: i });
        }
      }
      // The first rows of every pack are what is on screen, so fetch those before anything deeper
      jobs.sort((a, b) => a.depth - b.depth);
      if (Object.keys(instantHits).length > 0) {
        applyThumbMap(instantHits);
      }
      if (jobs.length === 0) return;

      const total = jobs.reduce((sum, job) => sum + job.docIds.length, 0);
      let done = 0;
      const startedAt = Date.now();
      const report = () => {
        if (alongside || thumbStreamTokenRef.current !== token) return;
        const secondsLeft = done > 0 ? Math.ceil(((Date.now() - startedAt) / done) * (total - done) / 1000) : null;
        setThumbProgress({ done, total, secondsLeft });
      };
      report();
      let cursor = 0;
      const worker = async () => {
        while (cursor < jobs.length) {
          if (thumbStreamTokenRef.current !== token) return;
          const job = jobs[cursor++];
          try {
            const res = await api.fetchPackThumbs(job.slug, job.docIds);
            if (thumbStreamTokenRef.current !== token) return;
            if (res?.thumbs) {
              applyThumbMap(res.thumbs);
              void writeCachedThumbs(res.thumbs);
            }
          } catch {
            // fallback: let individual self-healing URLs handle any failed chunk
            const fallback: Record<string, string> = {};
            for (const did of job.docIds) {
              fallback[did] = `/api/media/${did}?pack=${encodeURIComponent(job.slug)}`;
            }
            if (thumbStreamTokenRef.current === token) applyThumbMap(fallback);
          }
          done += job.docIds.length;
          report();
        }
      };
      await Promise.all(Array.from({ length: WORKERS }, worker));
      if (!alongside && thumbStreamTokenRef.current === token) setThumbProgress(null);
    },
    [applyThumbMap]
  );

  const offerSavedDraft = (shortNames: string[]) => {
    try {
      const savedRaw = localStorage.getItem(LS_DRAFT);
      if (!savedRaw) return;
      const saved = JSON.parse(savedRaw);
      if (saved.key === shortNames.slice().sort().join(',') && Array.isArray(saved.packs)) {
        setSavedDraftBanner({ packs: saved.packs, removed: saved.removed || [] });
      }
    } catch {
      // ignore
    }
  };

  const handleLoadPacks = async (shortNames: string[], forceRefresh = false, explicitUserId?: number) => {
    setLoadingPacks(true);
    try {
      setOpenedCount(0);
      const loaded = (
        await Promise.all(
          shortNames.map(async (slug) => {
            const ready = prefetchedRef.current.get(slug);
            prefetchedRef.current.delete(slug);
            const usePrefetched = !forceRefresh && ready && Date.now() - ready.at < 120_000;
            const opened = await (usePrefetched ? ready.opened : api.loadPacks([slug], forceRefresh));
            setOpenedCount((count) => count + 1);
            return opened;
          })
        )
      ).flat();
      savePackSlugs(
        loaded.map((p) => p.short_name),
        explicitUserId ?? auth?.user?.id
      );
      setLivePacks(clonePacks(loaded.map(withThumbs)));
      setPacks(clonePacks(loaded.map(withThumbs)));
      setRemovedDocIds([]);
      setHistoryPast([]);
      setHistoryFuture([]);
      setSelectedIds([]);
      setInspectedId(null);
      setClusterMap({});
      if (loaded.length > 0) setFocusedPackSlug(loaded[0].short_name);
      setShowPackSelector(false);

      // Stream batched tiny thumbnails immediately
      void streamPackThumbs(loaded);

      offerSavedDraft(shortNames);

      const allIds = loaded.flatMap((p) => p.stickers.map((s) => s.doc_id));
      showToast(`Loaded ${loaded.length} pack${loaded.length === 1 ? '' : 's'} (${allIds.length} stickers)`);
      // Only auto-run heavy local CV analysis when media is already on local disk
      const needsThumbStream = loaded.some((p) => p.stickers.some((s) => !s.preview_url));
      if (!needsThumbStream) {
        runAnalysis(allIds);
      }
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load packs');
      return false;
    } finally {
      setLoadingPacks(false);
    }
  };

  useEffect(() => {
    hasEditsRef.current = historyPast.length > 0 || historyFuture.length > 0;
  }, [historyPast, historyFuture]);

  // Cache what Telegram holds (never the unsaved draft), without the thumbnails stored separately
  useEffect(() => {
    const userId = auth?.user?.id;
    if (!userId || livePacks.length === 0) return;
    const timer = setTimeout(() => {
      const slim = livePacks.map((p) => ({
        ...p,
        stickers: p.stickers.map((s) => (s.preview_url.startsWith('data:') ? { ...s, preview_url: '' } : s)),
      }));
      void writeCached(`packs:${userId}`, slim);
    }, 1500);
    return () => clearTimeout(timer);
  }, [auth?.user?.id, livePacks]);

  // Keep loaded pack selection persisted across reloads (including newly created/imported/deleted packs)
  useEffect(() => {
    if (auth?.connected && packs.length > 0) {
      savePackSlugs(
        packs.map((p) => p.short_name),
        auth.user?.id
      );
    }
  }, [auth?.connected, auth?.user?.id, packs]);

  const handleRefreshSinglePack = async (shortName: string) => {
    const [fresh] = await api.loadPacks([shortName], true);
    if (!fresh) return;
    setLivePacks((prev) => prev.map((p) => (p.short_name === shortName ? clonePacks([fresh])[0] : p)));
    setPacks((prev) => prev.map((p) => (p.short_name === shortName ? clonePacks([fresh])[0] : p)));
    void streamPackThumbs([fresh]);
    const needsThumbStream = fresh.stickers.some((s) => !s.preview_url);
    if (!needsThumbStream) {
      runAnalysis(fresh.stickers.map((s) => s.doc_id));
    }
    showToast(`Refreshed "${fresh.title}"`);
  };

  const commitDraft = useCallback(
    (nextPacks: LoadedPack[], nextRemoved: string[] = removedDocIds) => {
      setHistoryPast((prev) => [...prev.slice(-29), { packs: clonePacks(packs), removed: [...removedDocIds] }]);
      setHistoryFuture([]);
      setPacks(nextPacks);
      setRemovedDocIds(nextRemoved);
      try {
        const key = nextPacks.map((p) => p.short_name).sort().join(',');
        localStorage.setItem(LS_DRAFT, JSON.stringify({ key, packs: nextPacks, removed: nextRemoved }));
      } catch {
        // ignore quota
      }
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

  // Derived lookups (respecting temporarily hidden packs for views)
  const allDocIds = useMemo(
    () => Array.from(new Set(visibleLoadedPacks.flatMap((p) => p.stickers.map((s) => s.doc_id)))),
    [visibleLoadedPacks]
  );

  const favSet = useMemo(() => new Set(studioState.favourites), [studioState.favourites]);

  const stickerLookup = useMemo(() => {
    const m = new Map<string, { sticker: StickerItem; packTitle: string; packSlug: string; index: number }>();
    for (const p of packs) {
      p.stickers.forEach((s, idx) => {
        const key = s.instance_id || s.doc_id;
        m.set(key, { sticker: s, packTitle: p.title, packSlug: p.short_name, index: idx });
        if (!m.has(s.doc_id)) {
          m.set(s.doc_id, { sticker: s, packTitle: p.title, packSlug: p.short_name, index: idx });
        }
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
        const key = s.instance_id || s.doc_id;
        if (s.is_copy) {
          set.add(key);
          return;
        }
        const orig = liveLookup.get(s.doc_id);
        if (
          !orig ||
          orig.packSlug !== p.short_name ||
          orig.index !== idx ||
          orig.emojis !== s.emojis.join('') ||
          orig.keywords !== s.keywords.join(',')
        ) {
          set.add(key);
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

  const pendingChangeCount = useMemo(() => {
    let moves = 0;
    let copies = 0;
    let emojiEdits = 0;
    let reorders = 0;

    const livePackMap = new Map(livePacks.map((p) => [p.short_name, p]));

    for (const p of packs) {
      const livePack = livePackMap.get(p.short_name);
      const liveIds = livePack ? livePack.stickers.map((s) => s.doc_id) : [];
      const liveIndexMap = new Map(liveIds.map((id, idx) => [id, idx]));

      // Track target sequence of stickers that already existed in this pack (or were moved into it)
      const seq: number[] = [];
      let nextNewIdx = liveIds.length;

      for (const s of p.stickers) {
        if (s.is_copy) {
          copies += 1;
          seq.push(nextNewIdx++);
          continue;
        }
        const orig = liveLookup.get(s.doc_id);
        if (!orig) {
          moves += 1;
          seq.push(nextNewIdx++);
        } else {
          if (orig.packSlug !== p.short_name) {
            moves += 1;
            seq.push(nextNewIdx++);
          } else {
            const li = liveIndexMap.get(s.doc_id);
            if (li !== undefined) seq.push(li);
          }
          if (orig.emojis !== s.emojis.join('') || orig.keywords !== s.keywords.join(',')) {
            emojiEdits += 1;
          }
        }
      }

      // Compute exact LIS move count for this pack (matches ApplyModal & Telegram backend)
      if (seq.length > 1) {
        const tails: number[] = [];
        for (const val of seq) {
          let lo = 0;
          let hi = tails.length;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (tails[mid] < val) lo = mid + 1;
            else hi = mid;
          }
          tails[lo] = val;
        }
        reorders += seq.length - tails.length;
      }
    }

    return moves + copies + reorders + emojiEdits + removedDocIds.length;
  }, [packs, livePacks, liveLookup, removedDocIds.length]);

  // Lazily extract real pixel colors from loaded sticker thumbnails for instant color+semantic search ("grey cat", "orange kitten", etc.)
  useEffect(() => {
    const bump = () => {
      if (colorTickTimerRef.current !== null) return;
      colorTickTimerRef.current = window.setTimeout(() => {
        colorTickTimerRef.current = null;
        setColorTick((t) => t + 1);
      }, 250);
    };
    for (const p of packs) {
      for (const s of p.stickers) {
        if (s.preview_url) {
          ensurePixelColors(s.doc_id, s.preview_url, bump);
        }
      }
    }
  }, [packs]);

  const [exportingPoster, setExportingPoster] = useState(false);

  const handleExportPoster = async (pack: LoadedPack) => {
    if (exportingPoster) return;
    setExportingPoster(true);
    try {
      await exportPackAsPosterPng(pack, (msg) => showToast(msg));
      showToast(`Exported "${pack.title}" poster PNG!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to export poster');
    } finally {
      setExportingPoster(false);
    }
  };

  const handleRunVisionIndex = async () => {
    if (visionIndexing) return;
    const targetPacks =
      navSection === 'pack' && focusedPackSlug
        ? packs.filter((p) => p.short_name === focusedPackSlug)
        : visibleLoadedPacks;
    const candidates = targetPacks
      .flatMap((p) => p.stickers)
      .filter((s) => s.preview_url && s.preview_url.startsWith('data:') && !aiCaptions[s.doc_id]);

    if (candidates.length === 0) {
      showToast('All visible stickers are already Vision-indexed!');
      return;
    }

    setVisionIndexing({ done: 0, total: candidates.length });
    const nextMap = { ...aiCaptions };
    let added = 0;
    try {
      for (let i = 0; i < candidates.length; i += 8) {
        const chunk = candidates.slice(i, i + 8);
        const res = await api.captionSearchBatch(
          chunk.map((s) => ({ doc_id: s.doc_id, data_url: s.preview_url }))
        );
        if (res?.captions) {
          Object.assign(nextMap, res.captions);
          added += Object.keys(res.captions).length;
          setAiCaptions({ ...nextMap });
          saveAiCaptions(nextMap);
        }
        setVisionIndexing({ done: Math.min(i + chunk.length, candidates.length), total: candidates.length });
      }
      showToast(`AI Vision indexed ${added} stickers for semantic search!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Vision indexing paused (configure free Groq key in Auto-Organize)');
    } finally {
      setVisionIndexing(null);
    }
  };

  const matchesFilter = useCallback(
    (s: StickerItem, packTitle: string): boolean => {
      const key = s.instance_id || s.doc_id;
      const a = analysisMap[s.doc_id];
      if (navSection === 'edited' && !modifiedSet.has(key)) return false;
      if (navSection === 'favourites' && !favSet.has(s.doc_id)) return false;
      if (navSection === 'collection' && activeCollectionId) {
        const col = studioState.collections.find((c) => c.id === activeCollectionId);
        if (!col || !col.doc_ids.includes(s.doc_id)) return false;
      }
      if (filterMode === 'transparent' && a?.background_type !== 'transparent') return false;
      if (filterMode === 'white' && a?.background_type !== 'white') return false;
      if (filterMode === 'dark' && a?.background_type !== 'dark') return false;
      if (filterMode === 'colored' && a?.background_type !== 'colored') return false;
      if (filterMode === 'has_text' && !a?.has_text) return false;
      if (filterMode === 'no_text' && a?.has_text) return false;
      if (filterMode === 'duplicates' && !duplicateDocSet.has(s.doc_id)) return false;
      if (filterMode === 'modified' && !modifiedSet.has(key)) return false;

      const q = searchQuery.trim();
      if (!q) return true;
      return scoreStickerSemantic(s, packTitle, a, aiCaptions[s.doc_id], q) > 0;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [analysisMap, aiCaptions, colorTick, navSection, favSet, activeCollectionId, studioState.collections, filterMode, duplicateDocSet, modifiedSet, searchQuery]
  );

  const flatVisibleItems = useMemo(() => {
    const sourcePacks =
      navSection === 'pack' && focusedPackSlug
        ? packs.filter((p) => p.short_name === focusedPackSlug)
        : visibleLoadedPacks;
    const out: { sticker: StickerItem; packTitle: string; index: number; score: number }[] = [];
    const q = searchQuery.trim();
    for (const p of sourcePacks) {
      p.stickers.forEach((s, idx) => {
        if (matchesFilter(s, p.title)) {
          const score = q
            ? scoreStickerSemantic(s, p.title, analysisMap[s.doc_id], aiCaptions[s.doc_id], q)
            : 0;
          out.push({ sticker: s, packTitle: p.title, index: idx, score });
        }
      });
    }
    if (q) {
      out.sort((a, b) => b.score - a.score);
    }
    return out;
  }, [packs, visibleLoadedPacks, navSection, focusedPackSlug, matchesFilter, searchQuery, analysisMap, aiCaptions]);

  // Operations
  const handleMoveToPack = useCallback(
    (keys: string[], targetSlug: string) => {
      const keySet = new Set(keys);
      const next = clonePacks(packs);
      const target = next.find((p) => p.short_name === targetSlug);
      if (!target || !target.is_owned) {
        showToast('Target pack is read-only');
        return;
      }
      const extracted: StickerItem[] = [];
      for (const p of next) {
        if (p.short_name === targetSlug) continue;
        if (!p.is_owned) {
          // Moving from external pack becomes a copy!
          for (const s of p.stickers) {
            const k = s.instance_id || s.doc_id;
            if (keySet.has(k) || keySet.has(s.doc_id)) {
              extracted.push({
                ...s,
                instance_id: `copy:${crypto.randomUUID().slice(0, 8)}:${s.doc_id}`,
                is_copy: true,
                pack_short_name: targetSlug,
              });
            }
          }
          continue;
        }
        const kept: StickerItem[] = [];
        for (const s of p.stickers) {
          const k = s.instance_id || s.doc_id;
          if (keySet.has(k) || keySet.has(s.doc_id)) {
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
    },
    [packs, commitDraft, showToast]
  );

  const handleCopyToPack = useCallback(
    (keys: string[], targetSlug: string) => {
      const next = clonePacks(packs);
      const target = next.find((p) => p.short_name === targetSlug);
      if (!target || !target.is_owned) {
        showToast('Target pack is read-only');
        return;
      }
      let count = 0;
      for (const k of keys) {
        const info = stickerLookup.get(k);
        if (!info) continue;
        target.stickers.push({
          ...info.sticker,
          emojis: [...info.sticker.emojis],
          keywords: [...info.sticker.keywords],
          instance_id: `copy:${crypto.randomUUID().slice(0, 8)}:${info.sticker.doc_id}`,
          is_copy: true,
          pack_short_name: targetSlug,
        });
        count += 1;
      }
      if (!count) return;
      commitDraft(next);
      setSelectedIds([]);
      showToast(`Copied ${count} sticker${count === 1 ? '' : 's'} into ${target.title}`);
    },
    [packs, stickerLookup, commitDraft, showToast]
  );

  const handleRemoveStickers = useCallback(
    (keys: string[]) => {
      const keySet = new Set(keys);
      const next = clonePacks(packs);
      const newlyRemoved: string[] = [];
      for (const p of next) {
        if (!p.is_owned) continue;
        p.stickers = p.stickers.filter((s) => {
          const k = s.instance_id || s.doc_id;
          if (keySet.has(k) || keySet.has(s.doc_id)) {
            if (!s.is_copy) newlyRemoved.push(s.doc_id);
            return false;
          }
          return true;
        });
      }
      const nextRemoved = Array.from(new Set([...removedDocIds, ...newlyRemoved]));
      commitDraft(next, nextRemoved);
      setSelectedIds((prev) => prev.filter((id) => !keySet.has(id)));
      if (inspectedId && keySet.has(inspectedId)) setInspectedId(null);
      showToast(`Marked ${keys.length} sticker${keys.length === 1 ? '' : 's'} for removal`);
    },
    [packs, removedDocIds, commitDraft, inspectedId, showToast]
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inInput) {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !inInput) {
        e.preventDefault();
        handleRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !inInput) {
        e.preventDefault();
        setSelectedIds(flatVisibleItems.map((x) => x.sticker.instance_id || x.sticker.doc_id));
      } else if (e.key === ' ' && !inInput && inspectedId && !previewId) {
        e.preventDefault();
        setPreviewId(inspectedId);
      } else if (e.key === 'Delete' && !inInput && selectedIds.length > 0) {
        e.preventDefault();
        handleRemoveStickers(selectedIds);
      } else if (e.key === 'Escape') {
        setContextMenu(null);
        setSelectedIds([]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleUndo, handleRedo, flatVisibleItems, inspectedId, previewId, selectedIds, handleRemoveStickers]);

  // Selection with Shift+Click range support!
  const handleSelectClick = (key: string, e: React.MouseEvent) => {
    if (e.shiftKey && lastSelectedId) {
      const order = flatVisibleItems.map((x) => x.sticker.instance_id || x.sticker.doc_id);
      const a = order.indexOf(lastSelectedId);
      const b = order.indexOf(key);
      if (a !== -1 && b !== -1) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        const range = order.slice(lo, hi + 1);
        setSelectedIds((prev) => Array.from(new Set([...prev, ...range])));
        return;
      }
    }
    setLastSelectedId(key);
    setSelectedIds((prev) => (prev.includes(key) ? prev.filter((id) => id !== key) : [...prev, key]));
  };

  // Multi-Sticker DnD
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const findPackOfKey = useCallback(
    (key: string): string | null => {
      if (key.startsWith('pack:')) return key.slice(5);
      for (const p of packs) {
        if (p.stickers.some((s) => (s.instance_id || s.doc_id) === key)) return p.short_name;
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
    const activeKey = String(active.id);
    const overKey = String(over.id);
    // If dragging a multi-selection across packs, handle cleanly in onDragEnd
    if (selectedIds.length > 1 && selectedIds.includes(activeKey)) return;

    const sourceSlug = findPackOfKey(activeKey);
    const targetSlug = findPackOfKey(overKey);
    if (!sourceSlug || !targetSlug || sourceSlug === targetSlug) return;

    setPacks((prev) => {
      const next = clonePacks(prev);
      const srcPack = next.find((p) => p.short_name === sourceSlug);
      const dstPack = next.find((p) => p.short_name === targetSlug);
      if (!srcPack || !dstPack || !srcPack.is_owned || !dstPack.is_owned) return prev;
      const srcIdx = srcPack.stickers.findIndex((s) => (s.instance_id || s.doc_id) === activeKey);
      if (srcIdx === -1) return prev;
      const [moved] = srcPack.stickers.splice(srcIdx, 1);
      moved.pack_short_name = targetSlug;
      if (overKey.startsWith('pack:')) {
        dstPack.stickers.push(moved);
      } else {
        const dstIdx = dstPack.stickers.findIndex((s) => (s.instance_id || s.doc_id) === overKey);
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
    const activeKey = String(active.id);
    const overKey = String(over.id);
    if (activeKey === overKey) return;

    const sourceSlug = findPackOfKey(activeKey);
    const targetSlug = findPackOfKey(overKey);
    if (!sourceSlug || !targetSlug) return;

    // Multi-sticker drag across packs!
    if (selectedIds.length > 1 && selectedIds.includes(activeKey) && sourceSlug !== targetSlug) {
      handleMoveToPack(selectedIds, targetSlug);
      return;
    }

    if (sourceSlug === targetSlug && !overKey.startsWith('pack:')) {
      const next = clonePacks(packs);
      const pack = next.find((p) => p.short_name === sourceSlug);
      if (!pack || !pack.is_owned) return;
      const oldIdx = pack.stickers.findIndex((s) => (s.instance_id || s.doc_id) === activeKey);
      const newIdx = pack.stickers.findIndex((s) => (s.instance_id || s.doc_id) === overKey);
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
      const ia = p.stickers.findIndex((s) => (s.instance_id || s.doc_id) === idA);
      if (ia !== -1) locA = { p, i: ia };
      const ib = p.stickers.findIndex((s) => (s.instance_id || s.doc_id) === idB);
      if (ib !== -1) locB = { p, i: ib };
    }
    if (!locA || !locB || !locA.p.is_owned || !locB.p.is_owned) {
      showToast('Both packs must be owned to swap');
      return;
    }
    const stA = locA.p.stickers[locA.i];
    const stB = locB.p.stickers[locB.i];
    stA.pack_short_name = locB.p.short_name;
    stB.pack_short_name = locA.p.short_name;
    locA.p.stickers[locA.i] = stB;
    locB.p.stickers[locB.i] = stA;
    commitDraft(next);
    showToast('Swapped stickers!');
  };

  const handlePlaceAdjacent = (anchorId: string, moveId: string) => {
    if (anchorId === moveId) return;
    const next = clonePacks(packs);
    let anchorLoc: { p: LoadedPack; i: number } | null = null;
    let moveLoc: { p: LoadedPack; i: number } | null = null;
    for (const p of next) {
      const ia = p.stickers.findIndex((s) => (s.instance_id || s.doc_id) === anchorId || s.doc_id === anchorId);
      if (ia !== -1) anchorLoc = { p, i: ia };
      const im = p.stickers.findIndex((s) => (s.instance_id || s.doc_id) === moveId || s.doc_id === moveId);
      if (im !== -1) moveLoc = { p, i: im };
    }
    if (!anchorLoc || !moveLoc || !anchorLoc.p.is_owned) {
      showToast('Cannot move into a read-only pack');
      return;
    }
    if (anchorLoc.p.short_name === moveLoc.p.short_name) {
      const [moved] = anchorLoc.p.stickers.splice(moveLoc.i, 1);
      const newAnchorIdx = anchorLoc.p.stickers.findIndex(
        (s) => (s.instance_id || s.doc_id) === anchorId || s.doc_id === anchorId
      );
      anchorLoc.p.stickers.splice(newAnchorIdx + 1, 0, moved);
      commitDraft(next);
      showToast(`Placed right next to #${newAnchorIdx + 1} (#${newAnchorIdx + 1} & #${newAnchorIdx + 2})!`);
    } else {
      if (!moveLoc.p.is_owned) {
        showToast('Source pack is read-only. Use Copy instead.');
        return;
      }
      if (anchorLoc.p.stickers.length >= 120) {
        showToast(`${anchorLoc.p.title} is at 120/120. Use Smart Swap instead!`);
        return;
      }
      const [moved] = moveLoc.p.stickers.splice(moveLoc.i, 1);
      moved.pack_short_name = anchorLoc.p.short_name;
      anchorLoc.p.stickers.splice(anchorLoc.i + 1, 0, moved);
      commitDraft(next);
      showToast(`Moved into ${anchorLoc.p.title} right next to #${anchorLoc.i + 1}!`);
    }
  };

  const handleSmartSwapAdjacent = (anchorId: string, incomingId: string, replacementId: string) => {
    const next = clonePacks(packs);
    let anchorPack: LoadedPack | null = null;
    let sourcePack: LoadedPack | null = null;
    let incomingIdx = -1;
    let replIdx = -1;

    for (const p of next) {
      if (p.stickers.some((s) => s.doc_id === anchorId || s.instance_id === anchorId)) anchorPack = p;
      const ii = p.stickers.findIndex((s) => s.doc_id === incomingId || s.instance_id === incomingId);
      if (ii !== -1) {
        sourcePack = p;
        incomingIdx = ii;
      }
    }
    if (!anchorPack || !sourcePack || !anchorPack.is_owned || !sourcePack.is_owned) {
      showToast('Both packs must be owned for Smart Swap');
      return;
    }
    replIdx = anchorPack.stickers.findIndex((s) => s.doc_id === replacementId || s.instance_id === replacementId);
    if (replIdx === -1 || incomingIdx === -1) return;

    // 1. Remove incoming from sourcePack and replacement from anchorPack
    const [incomingSt] = sourcePack.stickers.splice(incomingIdx, 1);
    const [replSt] = anchorPack.stickers.splice(replIdx, 1);

    // 2. Place replacement into sourcePack at incoming's old slot
    replSt.pack_short_name = sourcePack.short_name;
    sourcePack.stickers.splice(incomingIdx, 0, replSt);

    // 3. Place incoming into anchorPack directly next to anchor!
    incomingSt.pack_short_name = anchorPack.short_name;
    const newAnchorIdx = anchorPack.stickers.findIndex((s) => s.doc_id === anchorId || s.instance_id === anchorId);
    anchorPack.stickers.splice(newAnchorIdx + 1, 0, incomingSt);

    commitDraft(next);
    showToast(`Smart Swapped & placed adjacent at #${newAnchorIdx + 1} & #${newAnchorIdx + 2} in ${anchorPack.title}!`);
  };

  const handleMoveToPosition = (key: string, pos1Based: number) => {
    const next = clonePacks(packs);
    for (const p of next) {
      const idx = p.stickers.findIndex((s) => (s.instance_id || s.doc_id) === key);
      if (idx !== -1 && p.is_owned) {
        const targetIdx = Math.max(0, Math.min(p.stickers.length - 1, pos1Based - 1));
        if (idx !== targetIdx) {
          p.stickers = arrayMove(p.stickers, idx, targetIdx);
          commitDraft(next);
        }
        break;
      }
    }
  };

  const handleUpdateMeta = (key: string, emojis: string[], keywords: string[]) => {
    const next = clonePacks(packs);
    for (const p of next) {
      const st = p.stickers.find((s) => (s.instance_id || s.doc_id) === key || s.doc_id === key);
      if (st && p.is_owned) {
        st.emojis = emojis;
        st.keywords = keywords;
        commitDraft(next);
        break;
      }
    }
  };

  const handleApplyAutoSort = (res: AutoSortResponse) => {
    const allStickers = new Map<string, StickerItem>();
    for (const p of packs) {
      for (const s of p.stickers) allStickers.set(s.doc_id, { ...s });
    }
    const next: LoadedPack[] = packs.map((p) => {
      if (!p.is_owned) return p;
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

  // Virtual Collections & Favourites handlers
  /** Show a studio change at once; if the server refuses it, reload the real state. */
  const saveStudio = async (
    optimistic: (state: StudioStateResponse) => StudioStateResponse,
    request: () => Promise<StudioStateResponse>
  ) => {
    setStudioState(optimistic);
    try {
      setStudioState(await request());
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save that change');
      api.getStudioState().then(setStudioState).catch(() => {});
    }
  };

  const handleToggleFav = (docId: string) =>
    saveStudio(
      (state) => ({
        ...state,
        favourites: state.favourites.includes(docId)
          ? state.favourites.filter((id) => id !== docId)
          : [...state.favourites, docId],
      }),
      () => api.toggleFavourite(docId)
    );

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCollectionName.trim()) return;
    const color = CLUSTER_COLORS[studioState.collections.length % CLUSTER_COLORS.length];
    const seedDocs = selectedIds
      .map((k) => stickerLookup.get(k)?.sticker.doc_id)
      .filter((x): x is string => Boolean(x));
    const name = newCollectionName.trim();
    setNewCollectionName('');
    setCreatingCol(false);
    showToast(`Created collection "${name}"`);
    await saveStudio(
      (state) => ({
        ...state,
        collections: [...state.collections, { id: `col-pending-${Date.now()}`, name, color, doc_ids: seedDocs }],
      }),
      () => api.createCollection(name, color, seedDocs)
    );
  };

  const handleAddToCollection = async (collectionId: string, keys: string[]) => {
    const col = studioState.collections.find((c) => c.id === collectionId);
    if (!col) return;
    const docIds = keys
      .map((k) => stickerLookup.get(k)?.sticker.doc_id)
      .filter((x): x is string => Boolean(x));
    const merged = Array.from(new Set([...col.doc_ids, ...docIds]));
    showToast(`Added ${docIds.length} sticker(s) to "${col.name}"`);
    await saveStudio(
      (state) => ({
        ...state,
        collections: state.collections.map((c) => (c.id === collectionId ? { ...c, doc_ids: merged } : c)),
      }),
      () => api.updateCollection(collectionId, { doc_ids: merged })
    );
  };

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
  const previewInfo = previewId ? stickerLookup.get(previewId) : null;
  const previewPack = previewInfo
    ? packs.find((p) => p.short_name === previewInfo.packSlug) || null
    : null;
  const activeDragInfo = activeDragId ? stickerLookup.get(activeDragId) : null;
  const activeFocusedPack =
    navSection === 'pack' && focusedPackSlug
      ? packs.find((p) => p.short_name === focusedPackSlug) || null
      : null;
  const activeCol =
    navSection === 'collection' && activeCollectionId
      ? studioState.collections.find((c) => c.id === activeCollectionId) || null
      : null;

  const ctxInfo = contextMenu ? stickerLookup.get(contextMenu.key) : null;
  const ctxPack = ctxInfo ? packs.find((p) => p.short_name === ctxInfo.packSlug) || null : null;

  const heroEyebrow =
    navSection === 'board'
      ? 'BOARD'
      : navSection === 'duplicates'
        ? 'INTELLIGENT DEDUPLICATION'
        : navSection === 'organize'
          ? 'AUTO-ORGANIZE & PACK CREATOR'
          : navSection === 'pack'
            ? activeFocusedPack?.is_owned === false
              ? 'IMPORTED READ-ONLY PACK'
              : 'STICKER PACK'
            : navSection === 'edited'
              ? 'DRAFT CHANGES'
              : navSection === 'favourites'
                ? 'VIRTUAL COLLECTION'
                : navSection === 'collection'
                  ? 'VIRTUAL COLLECTION'
                  : 'LIBRARY';

  const heroTitle =
    navSection === 'board'
      ? 'STICKER BOARD'
      : navSection === 'duplicates'
        ? 'DUPLICATES & SIMILAR'
        : navSection === 'organize'
          ? 'AUTO-ORGANIZE'
          : navSection === 'edited'
            ? 'RECENTLY EDITED'
            : navSection === 'favourites'
              ? 'FAVOURITES'
              : navSection === 'collection' && activeCol
                ? activeCol.name.toUpperCase()
                : navSection === 'pack' && activeFocusedPack
                  ? activeFocusedPack.title.toUpperCase()
                  : 'ALL STICKERS';

  const heroSubtitle =
    navSection === 'board'
      ? `Showing ${visibleLoadedPacks.length} of ${packs.length} packs · Resize, collapse, or scale density below.`
      : navSection === 'duplicates'
        ? `Comparing ${allDocIds.length} visible stickers · Distinguish meme text variations, place adjacent, or smart-swap.`
        : navSection === 'organize'
          ? 'Rule-Based, AI Discovery, Natural Language & Hybrid organization with optional free-tier Groq and automatic pack creation.'
          : navSection === 'pack' && activeFocusedPack
            ? `${activeFocusedPack.stickers.length} / ${activeFocusedPack.capacity} stickers · @${activeFocusedPack.short_name}`
            : navSection === 'favourites'
              ? `${studioState.favourites.length} favourited stickers (local only, never alters Telegram packs)`
              : navSection === 'collection' && activeCol
                ? `${activeCol.doc_ids.length} stickers in virtual collection (local only)`
                : `${allDocIds.length} stickers across ${visibleLoadedPacks.length} visible ${visibleLoadedPacks.length === 1 ? 'pack' : 'packs'}${hiddenPackSlugs.length ? ` (${hiddenPackSlugs.length} hidden)` : ''}`;

  return (
    <div className="h-screen w-full bg-[#0B0B0D] text-[#F4F4F0] flex overflow-hidden">
      {/* LEFT PEEL SIDEBAR (Collapsible!) */}
      <aside
        className={`${
          sidebarCollapsed ? 'w-[68px]' : 'w-[248px]'
        } shrink-0 bg-[#0D0D10] border-r border-white/[0.07] flex flex-col justify-between overflow-hidden transition-all duration-200`}
      >
        <div className="flex flex-col min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          <div
            className={`${
              sidebarCollapsed ? 'px-2 pt-4 pb-3 flex flex-col items-center gap-2' : 'px-4 pt-5 pb-4 flex items-center justify-between'
            } shrink-0`}
          >
            {sidebarCollapsed ? (
              <img src="/favicon.svg" alt="peel." className="w-9 h-9" />
            ) : (
              <PeelLogo compact />
            )}
            <button
              type="button"
              onClick={() => setSidebarCollapsed((v) => !v)}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="p-1.5 rounded-lg text-[#8A8C84] hover:text-[#D7FA79] hover:bg-white/[0.06] transition cursor-pointer shrink-0"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
          </div>

          {/* LIBRARY NAV */}
          <div className={`${sidebarCollapsed ? 'px-2' : 'px-3'} space-y-1 shrink-0`}>
            {!sidebarCollapsed && (
              <div className="px-2.5 pb-1 text-[10px] font-mono-code font-semibold tracking-[0.16em] text-[#7A7C74] uppercase">
                Library
              </div>
            )}

            <button
              type="button"
              onClick={() => setNavSection('library')}
              title="All Stickers"
              className={`w-full ${
                sidebarCollapsed ? 'p-2.5 justify-center' : 'px-3 py-2 justify-between'
              } rounded-xl text-xs font-bold flex items-center transition cursor-pointer ${
                navSection === 'library'
                  ? 'bg-[#D7FA79] text-[#141512] shadow-[0_4px_16px_rgba(215,250,121,0.2)]'
                  : 'text-[#C4C6BC] hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <LayoutGrid className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && 'ALL STICKERS'}
              </span>
              {!sidebarCollapsed && (
                <span className="font-mono-code text-[11px] tabular-nums">{allDocIds.length}</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setNavSection('board')}
              title="Sticker Board"
              className={`w-full ${
                sidebarCollapsed ? 'p-2.5 justify-center' : 'px-3 py-2 justify-between'
              } rounded-xl text-xs font-bold flex items-center transition cursor-pointer ${
                navSection === 'board'
                  ? 'bg-[#D7FA79] text-[#141512] shadow-[0_4px_16px_rgba(215,250,121,0.2)]'
                  : 'text-[#C4C6BC] hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Columns3 className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && 'STICKER BOARD'}
              </span>
              {!sidebarCollapsed && (
                <span className="font-mono-code text-[11px] tabular-nums">
                  {visibleLoadedPacks.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setNavSection('duplicates')}
              title="Duplicates & Similar"
              className={`w-full ${
                sidebarCollapsed ? 'p-2.5 justify-center' : 'px-3 py-2 justify-between'
              } rounded-xl text-xs font-bold flex items-center transition cursor-pointer ${
                navSection === 'duplicates'
                  ? 'bg-[#D7FA79] text-[#141512] shadow-[0_4px_16px_rgba(215,250,121,0.2)]'
                  : 'text-[#C4C6BC] hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Copy className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && 'DUPLICATES'}
              </span>
              {!sidebarCollapsed && (
                <span
                  className={`font-mono-code text-[10px] px-1.5 py-0.5 rounded-full tabular-nums ${
                    navSection === 'duplicates'
                      ? 'bg-[#141512]/15 text-[#141512]'
                      : duplicateDocSet.size > 0
                        ? 'bg-white/[0.1] text-[#D7FA79]'
                        : 'text-[#7A7C74]'
                  }`}
                >
                  {duplicateDocSet.size}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setNavSection('organize')}
              title="Auto-Organize & Pack Creator"
              className={`w-full ${
                sidebarCollapsed ? 'p-2.5 justify-center' : 'px-3 py-2 justify-between'
              } rounded-xl text-xs font-bold flex items-center transition cursor-pointer ${
                navSection === 'organize'
                  ? 'bg-[#D7FA79] text-[#141512] shadow-[0_4px_16px_rgba(215,250,121,0.2)]'
                  : 'text-[#C4C6BC] hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Wand2 className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && 'AUTO-ORGANIZE'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setNavSection('edited')}
              title="Recently Edited"
              className={`w-full ${
                sidebarCollapsed ? 'p-2.5 justify-center' : 'px-3 py-2 justify-between'
              } rounded-xl text-xs font-semibold flex items-center transition cursor-pointer ${
                navSection === 'edited'
                  ? 'bg-[#D7FA79] text-[#141512]'
                  : 'text-[#C4C6BC] hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Clock className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && 'RECENTLY EDITED'}
              </span>
              {!sidebarCollapsed && (
                <span className="font-mono-code text-[11px] tabular-nums">{pendingChangeCount}</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setNavSection('favourites')}
              title="Favourites"
              className={`w-full ${
                sidebarCollapsed ? 'p-2.5 justify-center' : 'px-3 py-2 justify-between'
              } rounded-xl text-xs font-semibold flex items-center transition cursor-pointer ${
                navSection === 'favourites'
                  ? 'bg-[#D7FA79] text-[#141512]'
                  : 'text-[#C4C6BC] hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Star className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && 'FAVOURITES'}
              </span>
              {!sidebarCollapsed && (
                <span className="font-mono-code text-[11px] tabular-nums">
                  {studioState.favourites.length}
                </span>
              )}
            </button>
          </div>

          {!sidebarCollapsed && (
            <>
              <div className="mx-4 my-3 h-px bg-white/[0.07] shrink-0" />

              {/* VIRTUAL COLLECTIONS */}
              <div className="px-3 shrink-0">
                <div className="px-2 pb-1.5 flex items-center justify-between">
                  <span className="text-[10px] font-mono-code font-bold tracking-[0.16em] text-[#9C9E96] uppercase">
                    Collections
                  </span>
                  <button
                    type="button"
                    onClick={() => setCreatingCol((v) => !v)}
                    title="Create virtual collection (local only)"
                    className="p-1 rounded-md text-[#9C9E96] hover:text-[#D7FA79] hover:bg-white/[0.06] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>

                {creatingCol && (
                  <form onSubmit={handleCreateCollection} className="px-1 mb-2 flex gap-1">
                    <input
                      type="text"
                      autoFocus
                      value={newCollectionName}
                      onChange={(e) => setNewCollectionName(e.target.value)}
                      placeholder="Collection name..."
                      className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-[#0B0B0D] border border-white/[0.12] text-xs text-white focus:outline-none focus:border-[#D7FA79]"
                    />
                    <button
                      type="submit"
                      className="px-2 py-1 rounded-lg bg-[#D7FA79] text-[#141512] text-xs font-bold cursor-pointer"
                    >
                      Add
                    </button>
                  </form>
                )}

                <div className="space-y-0.5">
                  {studioState.collections.map((col) => {
                    const active = navSection === 'collection' && activeCollectionId === col.id;
                    return (
                      <div
                        key={col.id}
                        className={`group flex items-center rounded-xl transition ${
                          active ? 'bg-white/[0.09]' : 'hover:bg-white/[0.04]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setActiveCollectionId(col.id);
                            setNavSection('collection');
                          }}
                          className="flex-1 px-2.5 py-1.5 text-left text-xs font-medium flex items-center gap-2 min-w-0 cursor-pointer"
                        >
                          <Bookmark className="w-3.5 h-3.5 shrink-0" style={{ color: col.color }} />
                          <span className="truncate text-[#E2E4DC]">{col.name}</span>
                          <span className="ml-auto font-mono-code text-[10px] text-[#7A7C74]">
                            {col.doc_ids.length}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (activeCollectionId === col.id) setNavSection('library');
                            void saveStudio(
                              (state) => ({ ...state, collections: state.collections.filter((c) => c.id !== col.id) }),
                              () => api.deleteCollection(col.id)
                            );
                          }}
                          className="p-1 mr-1 text-[#7A7C74] hover:text-rose-400 opacity-0 group-hover:opacity-100 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          <div className={`${sidebarCollapsed ? 'mx-2' : 'mx-4'} my-3 h-px bg-white/[0.07] shrink-0`} />

          {/* YOUR PACKS LIST (Right-click or click eye to hide/unhide!) */}
          <div className={`${sidebarCollapsed ? 'px-2' : 'px-3'} flex-1 flex flex-col`}>
            {!sidebarCollapsed && (
              <div className="px-2 pb-2 flex items-center justify-between">
                <span className="text-[10px] font-mono-code font-bold tracking-[0.16em] text-[#F4F4F0] uppercase">
                  Your Packs
                </span>
                <div className="flex items-center gap-1">
                  {hiddenPackSlugs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setHiddenPackSlugs([])}
                      title="Show all hidden packs"
                      className="px-1.5 py-0.5 rounded-md bg-[#D7FA79]/15 text-[10px] font-bold text-[#D7FA79] hover:bg-[#D7FA79]/25 cursor-pointer"
                    >
                      Show {hiddenPackSlugs.length}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPackActionTarget({ pack: null, tab: 'create' })}
                    title="Create a new Telegram sticker pack"
                    className="px-1.5 py-0.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[10px] font-bold text-[#C4C6BC] hover:text-white cursor-pointer"
                  >
                    New
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPackSelector(true)}
                    title="Load / Import Telegram packs"
                    className="w-6 h-6 rounded-lg bg-[#D7FA79] hover:bg-[#E3FF94] text-[#141512] flex items-center justify-center transition cursor-pointer"
                  >
                    <Plus className="w-4 h-4 stroke-[2.8]" />
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-1 pr-0.5 pb-2">
              {packs.map((p) => {
                const isActive = navSection === 'pack' && focusedPackSlug === p.short_name;
                const isHidden = hiddenPackSet.has(p.short_name);
                const pct = Math.min(100, Math.round((p.stickers.length / p.capacity) * 100));

                if (sidebarCollapsed) {
                  return (
                    <button
                      key={p.short_name}
                      type="button"
                      onClick={() => {
                        setFocusedPackSlug(p.short_name);
                        setNavSection('pack');
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setPackCtxMenu({ x: e.clientX, y: e.clientY, slug: p.short_name });
                      }}
                      title={`${p.title} (${p.stickers.length}/${p.capacity})${isHidden ? ' · Hidden' : ''} · Right-click to hide/manage`}
                      className={`w-full p-1.5 rounded-xl border flex items-center justify-center transition cursor-pointer ${
                        isHidden ? 'opacity-35 grayscale' : ''
                      } ${
                        isActive
                          ? 'bg-white/[0.1] border-[#D7FA79]/60'
                          : 'border-transparent hover:bg-white/[0.05]'
                      }`}
                    >
                      <img
                        src={p.icon_url || `/api/packs/${p.short_name}/icon`}
                        alt={p.title}
                        className="w-8 h-8 object-contain sticker-cutout"
                      />
                    </button>
                  );
                }

                return (
                  <div
                    key={p.short_name}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setPackCtxMenu({ x: e.clientX, y: e.clientY, slug: p.short_name });
                    }}
                    className={`group rounded-xl border transition flex items-center gap-0.5 pr-1 ${
                      isHidden ? 'opacity-45' : ''
                    } ${
                      isActive
                        ? 'bg-white/[0.08] border-[#D7FA79]/40'
                        : 'bg-transparent border-transparent hover:bg-white/[0.04]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setFocusedPackSlug(p.short_name);
                        setNavSection('pack');
                      }}
                      className="flex-1 min-w-0 text-left px-2 py-1.5 flex items-center gap-2.5 cursor-pointer"
                    >
                      <img
                        src={p.icon_url || `/api/packs/${p.short_name}/icon`}
                        alt=""
                        loading="lazy"
                        className={`w-9 h-9 object-contain sticker-cutout shrink-0 ${
                          isHidden ? 'grayscale' : ''
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-[#F4F4F0] truncate flex items-center gap-1">
                          <span className={`truncate ${isHidden ? 'line-through text-[#8A8C84]' : ''}`}>
                            {p.title}
                          </span>
                          {!p.is_owned && (
                            <span className="text-[8px] font-mono-code px-1 rounded bg-white/10 text-[#9C9E96]">
                              RO
                            </span>
                          )}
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
                    <button
                      type="button"
                      onClick={() => toggleHidePack(p.short_name)}
                      title={isHidden ? 'Unhide pack from views' : 'Temporarily hide pack from views'}
                      className={`p-1 rounded-lg transition cursor-pointer ${
                        isHidden
                          ? 'text-[#D7FA79] opacity-100'
                          : 'text-[#7A7C74] hover:text-[#D7FA79] opacity-0 group-hover:opacity-100'
                      }`}
                    >
                      {isHidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPackActionTarget({ pack: p, tab: 'manage' })}
                      title="Pack actions (rename, cover, export, merge, split, delete)"
                      className="p-1 rounded-lg text-[#7A7C74] hover:text-[#D7FA79] hover:bg-white/[0.06] opacity-0 group-hover:opacity-100 transition cursor-pointer"
                    >
                      <MoreHorizontal className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {!sidebarCollapsed && <PeelCornerPeek />}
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
            <button
              type="button"
              onClick={() => setApplyModalTab('backups')}
              className="px-2.5 py-1 rounded-full text-xs font-medium text-[#8A8C84] hover:text-white flex items-center gap-1.5 transition cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
              Backups
            </button>
          </div>

          <div className="flex items-center gap-2">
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
                  localStorage.removeItem(LS_DRAFT);
                  showToast('Draft reset to live Telegram state');
                }}
                className="px-2 py-1 rounded-lg text-[11px] text-[#9C9E96] hover:text-white hover:bg-white/[0.06] flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" /> Reset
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

        {/* Auto-Saved Draft Restore Banner */}
        {savedDraftBanner && (
          <div className="px-6 py-2 bg-[#D7FA79]/12 border-b border-[#D7FA79]/30 flex items-center justify-between text-xs shrink-0">
            <span className="text-[#D7FA79] font-semibold">
              Unsynced local draft found from your previous session.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setPacks(savedDraftBanner.packs);
                  setRemovedDocIds(savedDraftBanner.removed);
                  setSavedDraftBanner(null);
                  showToast('Restored local draft!');
                }}
                className="px-3 py-1 rounded-lg bg-[#D7FA79] text-[#141512] font-extrabold cursor-pointer"
              >
                Restore Draft
              </button>
              <button
                type="button"
                onClick={() => {
                  localStorage.removeItem(LS_DRAFT);
                  setSavedDraftBanner(null);
                }}
                className="px-2.5 py-1 rounded-lg text-[#C4C6BC] hover:text-white cursor-pointer"
              >
                Discard
              </button>
            </div>
          </div>
        )}

        {/* HERO HEADER */}
        <div className="px-6 pt-5 pb-3.5 relative flex flex-wrap items-center justify-between gap-x-4 gap-y-3 shrink-0 overflow-hidden">
          <PeelMascotWatermark className="w-44 h-28 absolute left-[42%] -top-1 hidden lg:block" />

          <div className="relative z-10 min-w-[16rem] flex-1">
            <div className="text-[10px] font-mono-code tracking-[0.22em] text-[#8A8C84] uppercase mb-0.5">
              {heroEyebrow}
            </div>
            <div className="flex items-start gap-1.5">
              <h1 className="font-display font-extrabold text-[36px] leading-[0.95] text-[#F4F4F0] tracking-[-0.04em] truncate">
                {heroTitle}
              </h1>
              <PeelCrownDoodle className="w-7 h-7 shrink-0 -mt-2" />
            </div>
            <p className="text-xs text-[#9C9E96] mt-1.5">{heroSubtitle}</p>
          </div>

          <div className="relative z-10 ml-auto flex flex-wrap items-center justify-end gap-2">
            {activeFocusedPack && (
              <>
                <button
                  type="button"
                  disabled={exportingPoster}
                  onClick={() => handleExportPoster(activeFocusedPack)}
                  title="Export this entire sticker pack as a single high-res Peel poster PNG"
                  className="px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-semibold text-[#E2E4DC] flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  {exportingPoster ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D7FA79]" />
                  ) : (
                    <ImageDown className="w-3.5 h-3.5 text-[#D7FA79]" />
                  )}
                  {exportingPoster ? 'Exporting...' : 'Export Image'}
                </button>
                <button
                  type="button"
                  onClick={() => setPackActionTarget({ pack: activeFocusedPack, tab: 'manage' })}
                  className="px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-semibold text-[#E2E4DC] flex items-center gap-1.5 cursor-pointer"
                >
                  <Settings2 className="w-3.5 h-3.5 text-[#D7FA79]" />
                  Pack Settings
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => runAnalysis(allDocIds)}
              disabled={analysisProgress !== null || packs.length === 0}
              className="px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-semibold text-[#E2E4DC] flex items-center gap-1.5 transition cursor-pointer disabled:opacity-40"
            >
              {analysisProgress ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D7FA79]" />
              ) : (
                <ScanSearch className="w-3.5 h-3.5 text-[#D7FA79]" />
              )}
              {analysisProgress
                ? `${analysisProgress.done}/${analysisProgress.total}`
                : 'Analyze'}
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

            <button
              type="button"
              disabled={packs.length === 0}
              onClick={() => setApplyModalTab('sync')}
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

        {/* CLEAN SINGLE-ROW SEARCH, FILTER & LAYOUT BAR (hidden on Duplicates & Auto-Organize pages) */}
        {packs.length > 0 && navSection !== 'duplicates' && navSection !== 'organize' && (
          <div className="px-6 pb-3 space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-3">
              {/* Left: Search + Filter Dropdown */}
              <div className="flex items-center gap-2.5 flex-1 min-w-0">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search className="w-3.5 h-3.5 text-[#8A8C84] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder='Search "grey cat", emoji, OCR text...'
                    className="w-full pl-9 pr-16 py-2 rounded-xl bg-[#131317] border border-white/[0.09] text-xs text-white placeholder:text-[#7A7C74] focus:outline-none focus:border-[#D7FA79]/70 transition"
                  />
                  {searchQuery ? (
                    <button
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8A8C84] hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.08] font-mono-code text-[10px] text-[#8A8C84] pointer-events-none">
                      Ctrl K
                    </kbd>
                  )}
                </div>

                {/* AI Vision Semantic Index Button */}
                <button
                  type="button"
                  onClick={handleRunVisionIndex}
                  disabled={Boolean(visionIndexing)}
                  title="Generate AI visual descriptions for visible stickers so you can search by exact scene/object/color"
                  className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shrink-0 ${
                    visionIndexing
                      ? 'bg-[#D7FA79]/15 border-[#D7FA79]/60 text-[#D7FA79]'
                      : 'bg-[#131317] border-white/[0.09] text-[#C4C6BC] hover:text-white hover:border-[#D7FA79]/50'
                  }`}
                >
                  <Sparkles className={`w-3.5 h-3.5 text-[#D7FA79] ${visionIndexing ? 'animate-spin' : ''}`} />
                  <span>
                    {visionIndexing
                      ? `Vision ${visionIndexing.done}/${visionIndexing.total}`
                      : Object.keys(aiCaptions).length > 0
                        ? `Vision (${Object.keys(aiCaptions).length})`
                        : 'AI Vision'}
                  </span>
                </button>

                {/* Filter Dropdown */}
                <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => {
                      setShowFilterMenu((v) => !v);
                      setShowLayoutMenu(false);
                    }}
                    className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                      filterMode !== 'all'
                        ? 'bg-[#D7FA79] border-[#D7FA79] text-[#141512]'
                        : 'bg-[#131317] border-white/[0.09] text-[#E2E4DC] hover:border-white/[0.2]'
                    }`}
                  >
                    <Filter className="w-3.5 h-3.5" />
                    <span>
                      {
                        (
                          {
                            all: 'Filter: All',
                            transparent: 'Transparent',
                            white: 'White BG',
                            dark: 'Dark BG',
                            colored: 'Colored BG',
                            has_text: 'Has Text',
                            no_text: 'No Text',
                            duplicates: 'Duplicates',
                            modified: 'Edited',
                          } as Record<FilterMode, string>
                        )[filterMode]
                      }
                    </span>
                    <ChevronDown className="w-3.5 h-3.5 opacity-70" />
                  </button>

                  {showFilterMenu && (
                    <div className="absolute left-0 mt-1.5 w-48 z-40 rounded-2xl bg-[#151519]/98 backdrop-blur-xl border border-white/[0.12] shadow-2xl py-1.5 text-xs">
                      {(
                        [
                          ['all', 'All Stickers', null],
                          ['transparent', 'Transparent BG', <Square key="tr" className="w-3.5 h-3.5" />],
                          ['white', 'White BG', <span key="wh" className="w-3 h-3 rounded-[2px] bg-[#F2EEE4]" />],
                          ['dark', 'Dark BG', <span key="dk" className="w-3 h-3 rounded-[2px] bg-zinc-700 border border-white/20" />],
                          ['colored', 'Colored BG', <span key="cl" className="w-3 h-3 rounded-[2px] bg-purple-500" />],
                          ['has_text', 'Has Text (OCR)', <Type key="tx" className="w-3.5 h-3.5" />],
                          ['no_text', 'No Text', <Ban key="nt" className="w-3.5 h-3.5" />],
                          ['duplicates', 'Duplicates Only', <Copy key="dp" className="w-3.5 h-3.5" />],
                          ['modified', 'Edited Only', <Clock key="ed" className="w-3.5 h-3.5" />],
                        ] as [FilterMode, string, React.ReactNode][]
                      ).map(([mode, label, icon]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => {
                            setFilterMode(mode);
                            setShowFilterMenu(false);
                          }}
                          className={`w-full px-3 py-1.5 flex items-center justify-between text-left transition cursor-pointer ${
                            filterMode === mode
                              ? 'bg-[#D7FA79]/15 text-[#D7FA79] font-bold'
                              : 'text-[#E2E4DC] hover:bg-white/[0.06]'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            {icon}
                            {label}
                          </span>
                          {filterMode === mode && <Check className="w-3.5 h-3.5" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {filterMode !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className="p-1.5 rounded-lg text-[#8A8C84] hover:text-white hover:bg-white/[0.06] cursor-pointer"
                    title="Clear filter"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Right: Compact Board Layout Popover / Grid Size + View Switcher */}
              <div className="flex items-center gap-2 shrink-0">
                {navSection === 'board' ? (
                  <div className="relative" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => {
                        setShowLayoutMenu((v) => !v);
                        setShowFilterMenu(false);
                      }}
                      className="px-3 py-2 rounded-xl bg-[#131317] hover:border-white/[0.2] border border-white/[0.09] text-xs font-semibold text-[#E2E4DC] flex items-center gap-1.5 cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 text-[#D7FA79]" />
                      <span>
                        {boardInnerCols} Cols &middot; {boardColWidth}px
                      </span>
                      <ChevronDown className="w-3.5 h-3.5 opacity-70" />
                    </button>

                    {showLayoutMenu && (
                      <div className="absolute right-0 mt-1.5 w-64 z-40 rounded-2xl bg-[#151519]/98 backdrop-blur-xl border border-white/[0.12] shadow-2xl p-4 space-y-4 text-xs">
                        <div className="space-y-2">
                          <div className="text-[11px] font-bold text-[#C4C6BC]">
                            Stickers per Row (inside each pack)
                          </div>
                          <div className="grid grid-cols-4 gap-1.5">
                            {[2, 3, 4, 5].map((n) => (
                              <button
                                key={n}
                                type="button"
                                onClick={() => setBoardInnerCols(n)}
                                className={`py-1.5 rounded-xl font-bold transition cursor-pointer ${
                                  boardInnerCols === n
                                    ? 'bg-[#D7FA79] text-[#141512]'
                                    : 'bg-white/[0.06] text-[#C4C6BC] hover:text-white'
                                }`}
                              >
                                {n}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-bold text-[#C4C6BC]">Pack Column Width</span>
                            <span className="font-mono-code text-[#D7FA79]">{boardColWidth}px</span>
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(
                              [
                                ['Compact', 188],
                                ['Normal', 264],
                                ['Wide', 360],
                              ] as const
                            ).map(([lbl, w]) => (
                              <button
                                key={lbl}
                                type="button"
                                onClick={() => {
                                  setBoardColWidth(w);
                                  setColumnWidths({});
                                }}
                                className={`py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                                  Math.abs(boardColWidth - w) < 25
                                    ? 'bg-[#D7FA79] text-[#141512]'
                                    : 'bg-white/[0.06] text-[#C4C6BC] hover:text-white'
                                }`}
                              >
                                {lbl}
                              </button>
                            ))}
                          </div>
                          <input
                            type="range"
                            min={168}
                            max={480}
                            value={boardColWidth}
                            onChange={(e) => {
                              setBoardColWidth(Number(e.target.value));
                              setColumnWidths({});
                            }}
                            className="w-full"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <input
                    type="range"
                    min={84}
                    max={148}
                    value={tileSize}
                    onChange={(e) => setTileSize(Number(e.target.value))}
                    title="Sticker density"
                    className="w-20"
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

            {navSection !== 'board' && (
              <div className="flex items-center justify-between text-[11px] text-[#8A8C84] pt-0.5">
                <span>
                  Showing <strong className="text-[#F4F4F0]">{flatVisibleItems.length}</strong>{' '}
                  stickers &middot; Double-click or press <kbd className="font-mono-code text-[#C4C6BC]">Space</kbd> for full preview &middot; Right-click for menu
                </span>
                <div className="flex items-center gap-2.5">
                  <span>Select:</span>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedIds(packs.flatMap((p) => p.stickers.map((s) => s.instance_id || s.doc_id)))
                    }
                    className="text-[#F4F4F0] hover:text-[#D7FA79] font-semibold cursor-pointer"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedIds(flatVisibleItems.map((x) => x.sticker.instance_id || x.sticker.doc_id))
                    }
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

        {/* MAIN CONTENT AREA + INSPECTOR */}
        <div className="flex-1 flex min-h-0 overflow-hidden relative">
          {packs.length === 0 && restoringCount > 0 ? (
            <BoardSkeleton columns={restoringCount} done={openedCount} />
          ) : packs.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center p-8">
              <div className="w-16 h-16 rounded-2xl bg-[#D7FA79]/10 border border-[#D7FA79]/30 flex items-center justify-center">
                <Layers className="w-7 h-7 text-[#D7FA79]" />
              </div>
              <div>
                <h2 className="font-display font-extrabold text-xl text-white">
                  Pick your sticker packs
                </h2>
                <p className="text-xs text-[#9C9E96] mt-1 max-w-xs">
                  Load owned packs or import any Telegram pack URL to organize with peel.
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
              {navSection === 'organize' ? (
                <Suspense fallback={<PageSkeleton />}>
                  <AutoOrganizePage
                    packs={visibleLoadedPacks}
                    selectedDocIds={selectedIds
                      .map((k) => stickerLookup.get(k)?.sticker.doc_id)
                      .filter((x): x is string => Boolean(x))}
                    stickerLookup={stickerLookup}
                    analysisMap={analysisMap}
                    onStageIntoDraft={(proposed: ProposedPack[]) => {
                      const existingUpdates = proposed.filter((p) => !p.is_new && p.existing_short_name);
                      if (!existingUpdates.length) {
                        showToast('No existing packs to stage. Click Create on Telegram for new proposed packs!');
                        return;
                      }
                      const next = clonePacks(packs);
                      const allById = new Map<string, StickerItem>();
                      for (const p of packs) {
                        for (const s of p.stickers) allById.set(s.doc_id, { ...s });
                      }
                      for (const pp of existingUpdates) {
                        const target = next.find((x) => x.short_name === pp.existing_short_name);
                        if (!target || !target.is_owned) continue;
                        const staged: StickerItem[] = [];
                        for (const as of pp.stickers) {
                          const orig = allById.get(as.doc_id);
                          if (!orig) continue;
                          staged.push({
                            ...orig,
                            pack_short_name: target.short_name,
                            is_copy: as.is_copy,
                            instance_id: as.is_copy
                              ? `copy:${crypto.randomUUID().slice(0, 8)}:${orig.doc_id}`
                              : orig.doc_id,
                          });
                        }
                        target.stickers = staged;
                      }
                      commitDraft(next);
                      setNavSection('board');
                      showToast(`Staged ${existingUpdates.length} pack(s) into your local draft!`);
                    }}
                    onPackCreatedLive={(created) => {
                      setLivePacks((prev) => [...prev, created]);
                      setPacks((prev) => [...prev, created]);
                      refreshPackList();
                    }}
                    onAnalysisCorrected={(docId, patch) => {
                      setAnalysisMap((prev) =>
                        prev[docId] ? { ...prev, [docId]: { ...prev[docId], ...patch } } : prev
                      );
                    }}
                    onToast={showToast}
                  />
                </Suspense>
              ) : navSection === 'duplicates' ? (
                <Suspense fallback={<PageSkeleton />}>
                  <DuplicatesPage
                    allDocIds={allDocIds}
                    packs={visibleLoadedPacks}
                    stickerLookup={stickerLookup}
                    analysisMap={analysisMap}
                    onRemoveSticker={(docId) => handleRemoveStickers([docId])}
                    onPlaceAdjacent={handlePlaceAdjacent}
                    onSmartSwapAdjacent={handleSmartSwapAdjacent}
                    onJumpTo={(docId) => {
                      setInspectedId(docId);
                      const info = stickerLookup.get(docId);
                      if (info) {
                        setFocusedPackSlug(info.packSlug);
                        setNavSection('pack');
                      }
                    }}
                    onGroupsUpdated={setDupGroups}
                    onRetainPair={async (ids, retained) => {
                      const updated = await api.setRetainedDuplicate(ids, retained);
                      setStudioState(updated);
                      showToast(
                        retained ? 'Remembered as intentional duplicate' : 'Removed from retained list'
                      );
                    }}
                  />
                </Suspense>
              ) : navSection === 'board' ? (
                <main
                  className={`flex-1 overflow-x-auto overflow-y-hidden px-6 pt-1 flex gap-3.5 min-w-0 ${
                    selectedIds.length > 0 ? 'pb-16' : 'pb-3'
                  }`}
                >
                  {visibleLoadedPacks.map((pack, colIdx) => {
                    const filteredStickers = pack.stickers.filter((s) =>
                      matchesFilter(s, pack.title)
                    );
                    const colWidth = columnWidths[pack.short_name] || boardColWidth;
                    return (
                      <BoardColumn
                        key={pack.short_name}
                        pack={pack}
                        columnIndex={colIdx}
                        width={colWidth}
                        collapsed={Boolean(collapsedCols[pack.short_name])}
                        isDraggingAny={activeDragId !== null}
                        onFocusPack={() => {
                          setFocusedPackSlug(pack.short_name);
                          setNavSection('pack');
                        }}
                        onOpenPackActions={() => setPackActionTarget({ pack, tab: 'manage' })}
                        onToggleCollapse={() =>
                          setCollapsedCols((prev) => ({
                            ...prev,
                            [pack.short_name]: !prev[pack.short_name],
                          }))
                        }
                        onResizeWidth={(w) =>
                          setColumnWidths((prev) => ({ ...prev, [pack.short_name]: w }))
                        }
                      >
                        <SortableContext
                          items={filteredStickers.map((s) => s.instance_id || s.doc_id)}
                          strategy={rectSortingStrategy}
                        >
                          <div
                            className="grid gap-1.5"
                            style={{
                              gridTemplateColumns: `repeat(${boardInnerCols}, minmax(0, 1fr))`,
                            }}
                          >
                            {filteredStickers.map((sticker) => {
                              const key = sticker.instance_id || sticker.doc_id;
                              const realIndex = pack.stickers.findIndex(
                                (x) => (x.instance_id || x.doc_id) === key
                              );
                              const cid = clusterMap[sticker.doc_id];
                              return (
                                <StickerTile
                                  key={key}
                                  sticker={sticker}
                                  index={realIndex}
                                  analysis={analysisMap[sticker.doc_id]}
                                  isSelected={selectedIds.includes(key)}
                                  isInspected={inspectedId === key}
                                  isModified={modifiedSet.has(key)}
                                  isDuplicate={duplicateDocSet.has(sticker.doc_id)}
                                  isFavourite={favSet.has(sticker.doc_id)}
                                  clusterColor={
                                    cid !== undefined
                                      ? CLUSTER_COLORS[cid % CLUSTER_COLORS.length]
                                      : undefined
                                  }
                                  compact
                                  ultraCompact={boardInnerCols >= 4 || colWidth / boardInnerCols < 78}
                                  onClick={(e) => {
                                    if (e.ctrlKey || e.metaKey || e.shiftKey) {
                                      handleSelectClick(key, e);
                                    } else {
                                      setInspectedId(key);
                                    }
                                  }}
                                  onDoubleClick={() => setPreviewId(key)}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    setContextMenu({ x: e.clientX, y: e.clientY, key });
                                  }}
                                  onToggleSelect={(e) => handleSelectClick(key, e)}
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
                <main
                  className={`flex-1 overflow-y-auto px-6 pt-1 min-w-0 ${
                    selectedIds.length > 0 ? 'pb-24' : 'pb-6'
                  }`}
                >
                  <SortableContext
                    items={flatVisibleItems.map((x) => x.sticker.instance_id || x.sticker.doc_id)}
                    strategy={rectSortingStrategy}
                  >
                    <div className="flex flex-wrap gap-3 content-start">
                      {flatVisibleItems.map(({ sticker, index }) => {
                        const key = sticker.instance_id || sticker.doc_id;
                        const cid = clusterMap[sticker.doc_id];
                        return (
                          <StickerTile
                            key={key}
                            sticker={sticker}
                            index={index}
                            analysis={analysisMap[sticker.doc_id]}
                            isSelected={selectedIds.includes(key)}
                            isInspected={inspectedId === key}
                            isModified={modifiedSet.has(key)}
                            isDuplicate={duplicateDocSet.has(sticker.doc_id)}
                            isFavourite={favSet.has(sticker.doc_id)}
                            clusterColor={
                              cid !== undefined
                                ? CLUSTER_COLORS[cid % CLUSTER_COLORS.length]
                                : undefined
                            }
                            tileSize={tileSize}
                            onClick={(e) => {
                              if (e.ctrlKey || e.metaKey || e.shiftKey) {
                                handleSelectClick(key, e);
                              } else {
                                setInspectedId(key);
                              }
                            }}
                            onDoubleClick={() => setPreviewId(key)}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              setContextMenu({ x: e.clientX, y: e.clientY, key });
                            }}
                            onToggleSelect={(e) => handleSelectClick(key, e)}
                          />
                        );
                      })}
                      {flatVisibleItems.length === 0 && (
                        <div className="w-full py-20 text-center text-xs text-[#8A8C84]">
                          No stickers match your current view or filter.
                        </div>
                      )}
                    </div>
                  </SortableContext>
                </main>
              )}

              <DragOverlay>
                {activeDragInfo ? (
                  <div className="relative w-24 h-24 rounded-2xl ring-2 ring-[#D7FA79] bg-[#161812]/95 shadow-2xl p-2 flex items-center justify-center rotate-2">
                    <img
                      src={activeDragInfo.sticker.preview_url}
                      alt=""
                      className="max-w-full max-h-full object-contain"
                    />
                    {selectedIds.length > 1 && selectedIds.includes(activeDragId || '') && (
                      <span className="absolute -top-2 -right-2 px-2 py-0.5 rounded-full bg-[#D7FA79] text-[#141512] font-mono-code text-xs font-black shadow-lg">
                        {selectedIds.length}
                      </span>
                    )}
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
              onPlaceAdjacent={handlePlaceAdjacent}
              onSmartSwapAdjacent={handleSmartSwapAdjacent}
              onJumpTo={(docId) => {
                setInspectedId(docId);
                const info = stickerLookup.get(docId);
                if (info && navSection === 'pack') setFocusedPackSlug(info.packSlug);
              }}
              onRemove={(docId) => handleRemoveStickers([docId])}
            />
          )}

          {/* FLOATING BOTTOM SELECTION DOCK */}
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
                      <ArrowLeftRight className="w-3.5 h-3.5" /> Swap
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
                      <option value="" disabled className="bg-[#131317]">Move to Pack...</option>
                      {packs.filter((p) => p.is_owned).map((p) => (
                        <option key={p.short_name} value={p.short_name} className="bg-[#131317]">
                          {p.title} ({p.stickers.length}/120)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="relative flex items-center">
                    <CopyPlus className="w-3.5 h-3.5 text-sky-400 absolute left-2.5 pointer-events-none" />
                    <select
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) {
                          handleCopyToPack(selectedIds, e.target.value);
                          e.target.value = '';
                        }
                      }}
                      className="pl-8 pr-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] text-xs font-medium text-white cursor-pointer"
                    >
                      <option value="" disabled className="bg-[#131317]">Copy to Pack...</option>
                      {packs.filter((p) => p.is_owned).map((p) => (
                        <option key={p.short_name} value={p.short_name} className="bg-[#131317]">
                          {p.title} ({p.stickers.length}/120)
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => setPackActionTarget({ pack: null, tab: 'create' })}
                    className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#D7FA79]" /> New Pack
                  </button>

                  {selectedIds.length === 1 && (
                    <button
                      type="button"
                      onClick={() => setInspectedId(selectedIds[0])}
                      className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <Smile className="w-3.5 h-3.5 text-[#C4C6BC]" /> Edit Emoji
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleRemoveStickers(selectedIds)}
                    className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-semibold text-rose-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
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

      {/* Right-Click Context Menu */}
      {contextMenu && ctxInfo && ctxPack && (
        <StickerContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          sticker={ctxInfo.sticker}
          pack={ctxPack}
          allPacks={packs}
          collections={studioState.collections}
          isFavourite={favSet.has(ctxInfo.sticker.doc_id)}
          canSwapWithId={
            selectedIds.length === 1 && selectedIds[0] !== contextMenu.key ? selectedIds[0] : null
          }
          onClose={() => setContextMenu(null)}
          onFullPreview={() => setPreviewId(contextMenu.key)}
          onInspect={() => setInspectedId(contextMenu.key)}
          onToggleFavourite={() => handleToggleFav(ctxInfo.sticker.doc_id)}
          onAddToCollection={(colId) => handleAddToCollection(colId, [contextMenu.key])}
          onSetAsCover={async () => {
            await updatePackMeta(ctxPack.short_name, { icon_url: ctxInfo.sticker.preview_url }, () =>
              api.setPackCoverSticker(ctxPack.short_name, ctxInfo.sticker.doc_id)
            ).then(
              () => showToast(`Updated cover for "${ctxPack.title}"`),
              () => {}
            );
          }}
          onCopyToPack={(slug) => handleCopyToPack([contextMenu.key], slug)}
          onMoveToPack={(slug) => handleMoveToPack([contextMenu.key], slug)}
          onSwap={(other) => handleSwap(contextMenu.key, other)}
          onRemove={() => handleRemoveStickers([contextMenu.key])}
        />
      )}

      {/* Full-Size Preview Modal (Static / Animated .tgs / Video .webm) */}
      {previewInfo && previewPack && (
        <Suspense fallback={<DialogSkeleton />}>
          <FullPreviewModal
            sticker={previewInfo.sticker}
            packTitle={previewPack.title}
            index={previewInfo.index}
            analysis={analysisMap[previewInfo.sticker.doc_id]}
            isFavourite={favSet.has(previewInfo.sticker.doc_id)}
            canSetCover={previewPack.is_owned}
            onClose={() => setPreviewId(null)}
            onPrev={() => {
              const idx = flatVisibleItems.findIndex(
                (x) => (x.sticker.instance_id || x.sticker.doc_id) === previewId
              );
              if (idx > 0) {
                const prevItem = flatVisibleItems[idx - 1];
                setPreviewId(prevItem.sticker.instance_id || prevItem.sticker.doc_id);
              }
            }}
            onNext={() => {
              const idx = flatVisibleItems.findIndex(
                (x) => (x.sticker.instance_id || x.sticker.doc_id) === previewId
              );
              if (idx !== -1 && idx < flatVisibleItems.length - 1) {
                const nextItem = flatVisibleItems[idx + 1];
                setPreviewId(nextItem.sticker.instance_id || nextItem.sticker.doc_id);
              }
            }}
            onToggleFavourite={() => handleToggleFav(previewInfo.sticker.doc_id)}
            onSetAsCover={async () => {
              await updatePackMeta(previewPack.short_name, { icon_url: previewInfo.sticker.preview_url }, () =>
                api.setPackCoverSticker(previewPack.short_name, previewInfo.sticker.doc_id)
              ).then(
                () => showToast(`Updated cover for "${previewPack.title}"`),
                () => {}
              );
            }}
          />
        </Suspense>
      )}

      {/* Pack Actions Modal */}
      {packActionTarget && (
        <Suspense fallback={<DialogSkeleton />}>
          <PackActionsModal
            pack={packActionTarget.pack}
            allPacks={packs}
            selectedDocIds={selectedIds
              .map((k) => stickerLookup.get(k)?.sticker.doc_id)
              .filter((x): x is string => Boolean(x))}
            initialTab={packActionTarget.tab}
            onClose={() => setPackActionTarget(null)}
            onPackUpdated={(updated) => adoptPack(updated)}
            onPackCreated={(created) => {
              adoptPack(created, true);
              refreshPackList();
            }}
            onMetaChange={updatePackMeta}
            onPackDeleted={(slug) => {
              setLivePacks((prev) => prev.filter((p) => p.short_name !== slug));
              setPacks((prev) => prev.filter((p) => p.short_name !== slug));
              if (focusedPackSlug === slug) setNavSection('library');
              refreshPackList();
            }}
            onRefreshPack={handleRefreshSinglePack}
            onToast={showToast}
          />
        </Suspense>
      )}

      {/* Pack Selector + URL Import Modal */}
      {showPackSelector && (
        <PackSelectorModal
          packs={availablePacks}
          listLoading={!listLoaded && availablePacks.length === 0}
          onPick={prefetchPack}
          initialSelected={packs.map((p) => p.short_name)}
          loading={loadingPacks}
          onLoad={(slugs) => handleLoadPacks(slugs, false)}
          onImportedPack={(imported) => {
            setLivePacks((prev) =>
              prev.some((p) => p.short_name === imported.short_name) ? prev : [...prev, imported]
            );
            setPacks((prev) =>
              prev.some((p) => p.short_name === imported.short_name) ? prev : [...prev, imported]
            );
            setShowPackSelector(false);
            runAnalysis(imported.stickers.map((s) => s.doc_id));
            showToast(`Imported "${imported.title}" (${imported.is_owned ? 'Owned' : 'Read-Only'})`);
          }}
          onClose={packs.length > 0 ? () => setShowPackSelector(false) : undefined}
        />
      )}

      {/* Sidebar Pack Right-Click Context Menu */}
      {packCtxMenu && (() => {
        const targetP = packs.find((p) => p.short_name === packCtxMenu.slug);
        if (!targetP) return null;
        const isH = hiddenPackSet.has(targetP.short_name);
        return (
          <div
            style={{
              left: Math.min(packCtxMenu.x, window.innerWidth - 210),
              top: Math.min(packCtxMenu.y, window.innerHeight - 180),
            }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-50 w-48 rounded-2xl bg-[#151519]/98 backdrop-blur-xl border border-white/[0.12] shadow-2xl py-1.5 text-xs text-[#E2E4DC]"
          >
            <button
              type="button"
              onClick={() => {
                toggleHidePack(targetP.short_name);
                setPackCtxMenu(null);
              }}
              className="w-full px-3 py-1.5 hover:bg-white/[0.07] flex items-center gap-2 text-left cursor-pointer"
            >
              {isH ? <Eye className="w-3.5 h-3.5 text-[#D7FA79]" /> : <EyeOff className="w-3.5 h-3.5 text-[#D7FA79]" />}
              {isH ? 'Unhide in Views' : 'Hide from Views'}
            </button>
            <button
              type="button"
              onClick={() => {
                setPackActionTarget({ pack: targetP, tab: 'manage' });
                setPackCtxMenu(null);
              }}
              className="w-full px-3 py-1.5 hover:bg-white/[0.07] flex items-center gap-2 text-left cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5 text-[#C4C6BC]" />
              Pack Settings &amp; Cover
            </button>
            <button
              type="button"
              onClick={() => {
                handleRefreshSinglePack(targetP.short_name);
                setPackCtxMenu(null);
              }}
              className="w-full px-3 py-1.5 hover:bg-white/[0.07] flex items-center gap-2 text-left cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#C4C6BC]" />
              Refresh Pack
            </button>
          </div>
        );
      })()}

      {/* Auto-Sort Modal */}
      {showAutoSort && (
        <Suspense fallback={<DialogSkeleton />}>
          <AutoSortModal
            packs={visibleLoadedPacks.filter((p) => p.is_owned)}
            onClose={() => setShowAutoSort(false)}
            onApplyDraft={handleApplyAutoSort}
          />
        </Suspense>
      )}

      {/* Sync / Backups Modal */}
      {applyModalTab && (
        <Suspense fallback={<DialogSkeleton />}>
          <ApplyModal
            packs={packs}
            livePacks={livePacks}
            removedDocIds={removedDocIds}
            initialTab={applyModalTab}
            onClose={() => setApplyModalTab(null)}
            onCompleted={() => {
              localStorage.removeItem(LS_DRAFT);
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
            onReloadPacks={async (slugs) => {
              for (const s of slugs) {
                await handleRefreshSinglePack(s);
              }
            }}
          />
        </Suspense>
      )}

      {thumbProgress && (
        <div className="fixed bottom-16 right-6 z-40 px-3 py-2 rounded-xl bg-[#141418] border border-white/[0.1] text-[11px] font-mono-code text-[#C4C6BC] tabular-nums flex items-center gap-2 pointer-events-none">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D7FA79]" />
          Stickers {thumbProgress.done}/{thumbProgress.total}
            {thumbProgress.secondsLeft ? ` · about ${thumbProgress.secondsLeft}s left` : ''}
        </div>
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
