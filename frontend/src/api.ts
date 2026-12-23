import type {
  ApplyJobStatus,
  ApplyPlanResponse,
  AuthStatusResponse,
  AutoOrganizeResponse,
  AutoSortResponse,
  AutoSortStrategy,
  BackupSummary,
  DuplicateGroup,
  DuplicateMatch,
  GroqStatus,
  LoadedPack,
  OrganizeMode,
  OrganizePreset,
  OrganizeRule,
  PackRuleConfig,
  PackSummary,
  ReplacementSuggestion,
  StickerAnalysis,
  StudioStateResponse,
} from './types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const isForm = init?.body instanceof FormData;
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: isForm ? init?.headers : { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) msg = String(data.detail);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<{ ok: boolean; hosted?: boolean }>('/api/health'),
  authStatus: () => request<AuthStatusResponse>('/api/auth/status'),
  authLocal: (api_json_path: string, session_path: string) =>
    request<AuthStatusResponse>('/api/auth/local', {
      method: 'POST',
      body: JSON.stringify({ api_json_path, session_path }),
    }),
  authStartCredentials: (api_id: number, api_hash: string, phone: string) =>
    request<AuthStatusResponse>('/api/auth/credentials', {
      method: 'POST',
      body: JSON.stringify({ api_id, api_hash, phone }),
    }),
  authVerify: (code: string, password?: string) =>
    request<AuthStatusResponse>('/api/auth/verify', {
      method: 'POST',
      body: JSON.stringify({ code, password: password || null }),
    }),
  authSessionString: (api_id: number, api_hash: string, session_string: string) =>
    request<AuthStatusResponse>('/api/auth/session-string', {
      method: 'POST',
      body: JSON.stringify({ api_id, api_hash, session_string }),
    }),
  authLogout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  // Packs
  listPacks: () => request<PackSummary[]>('/api/packs'),
  loadPacks: (short_names: string[], force_refresh = false) =>
    request<LoadedPack[]>('/api/packs/load', {
      method: 'POST',
      body: JSON.stringify({ short_names, force_refresh }),
    }),
  fetchPackThumbs: (short_name: string, doc_ids: string[]) =>
    request<{ thumbs: Record<string, string> }>(
      `/api/packs/${encodeURIComponent(short_name)}/thumbs`,
      {
        method: 'POST',
        body: JSON.stringify({ doc_ids }),
      }
    ),
  captionSearchBatch: (items: Array<{ doc_id: string; data_url: string }>) =>
    request<{ captions: Record<string, string> }>('/api/search/caption-batch', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),
  checkShortName: (short_name: string) =>
    request<{ short_name: string; available: boolean }>(
      `/api/packs/check-short-name?short_name=${encodeURIComponent(short_name)}`
    ),
  suggestShortName: (title: string) =>
    request<{ short_name: string }>(
      `/api/packs/suggest-short-name?title=${encodeURIComponent(title)}`
    ),
  createPack: (title: string, short_name: string, seed_doc_ids: string[]) =>
    request<LoadedPack>('/api/packs/create', {
      method: 'POST',
      body: JSON.stringify({ title, short_name, seed_doc_ids }),
    }),
  importPack: (url_or_short_name: string) =>
    request<LoadedPack>('/api/packs/import', {
      method: 'POST',
      body: JSON.stringify({ url_or_short_name }),
    }),
  renamePack: (short_name: string, title: string) =>
    request<LoadedPack>(`/api/packs/${encodeURIComponent(short_name)}/rename`, {
      method: 'POST',
      body: JSON.stringify({ title }),
    }),
  deletePack: (short_name: string) =>
    request<{ deleted: string; backup_id: string }>(`/api/packs/${encodeURIComponent(short_name)}`, {
      method: 'DELETE',
    }),
  duplicatePack: (short_name: string, new_title: string, new_short_name: string) =>
    request<LoadedPack>(`/api/packs/${encodeURIComponent(short_name)}/duplicate`, {
      method: 'POST',
      body: JSON.stringify({ new_title, new_short_name }),
    }),
  mergePacks: (payload: {
    source_short_names: string[];
    target_short_name: string;
    delete_sources: boolean;
    overflow_new_title?: string | null;
    overflow_new_short_name?: string | null;
  }) =>
    request<{
      target: LoadedPack;
      overflow_pack: LoadedPack | null;
      added_to_target: number;
      overflow_count: number;
      deleted_sources: string[];
    }>('/api/packs/merge', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  splitPack: (
    short_name: string,
    payload: { doc_ids: string[]; new_title: string; new_short_name: string; remove_from_source: boolean }
  ) =>
    request<{ source: LoadedPack; new_pack: LoadedPack }>(
      `/api/packs/${encodeURIComponent(short_name)}/split`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  uploadPackCover: (short_name: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<LoadedPack>(`/api/packs/${encodeURIComponent(short_name)}/cover/upload`, {
      method: 'POST',
      body: fd,
    });
  },
  setPackCoverSticker: (short_name: string, doc_id: string) =>
    request<LoadedPack>(`/api/packs/${encodeURIComponent(short_name)}/cover/sticker`, {
      method: 'POST',
      body: JSON.stringify({ doc_id }),
    }),
  resetPackCover: (short_name: string) =>
    request<LoadedPack>(`/api/packs/${encodeURIComponent(short_name)}/cover`, {
      method: 'DELETE',
    }),

  // Studio Local State (Favourites, Virtual Collections, Retained Duplicates)
  getStudioState: () => request<StudioStateResponse>('/api/studio/state'),
  toggleFavourite: (doc_id: string) =>
    request<StudioStateResponse>('/api/studio/favourites/toggle', {
      method: 'POST',
      body: JSON.stringify({ doc_id }),
    }),
  createCollection: (name: string, color: string, doc_ids: string[] = []) =>
    request<StudioStateResponse>('/api/studio/collections', {
      method: 'POST',
      body: JSON.stringify({ name, color, doc_ids }),
    }),
  updateCollection: (collection_id: string, patch: { name?: string; color?: string; doc_ids?: string[] }) =>
    request<StudioStateResponse>(`/api/studio/collections/${encodeURIComponent(collection_id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteCollection: (collection_id: string) =>
    request<StudioStateResponse>(`/api/studio/collections/${encodeURIComponent(collection_id)}`, {
      method: 'DELETE',
    }),
  setRetainedDuplicate: (doc_ids: string[], retained = true) =>
    request<StudioStateResponse>('/api/studio/retained-duplicates', {
      method: 'POST',
      body: JSON.stringify({ doc_ids, retained }),
    }),

  // Analysis
  analyze: (doc_ids: string[], run_ocr = true) =>
    request<Record<string, StickerAnalysis>>('/api/analyze', {
      method: 'POST',
      body: JSON.stringify({ doc_ids, run_ocr }),
    }),
  findDuplicates: (doc_ids: string[], threshold = 0.84, include_meme_variations = true) =>
    request<DuplicateGroup[]>('/api/analyze/duplicates', {
      method: 'POST',
      body: JSON.stringify({ doc_ids, threshold, include_meme_variations }),
    }),
  findSimilar: (target_doc_id: string, candidate_doc_ids: string[], top_k = 12) =>
    request<DuplicateMatch[]>('/api/analyze/similar', {
      method: 'POST',
      body: JSON.stringify({ target_doc_id, candidate_doc_ids, top_k }),
    }),
  suggestReplacements: (payload: {
    anchor_doc_id: string;
    incoming_doc_id: string;
    target_pack_doc_ids: string[];
    source_pack_doc_ids: string[];
    top_k?: number;
  }) =>
    request<ReplacementSuggestion[]>('/api/analyze/suggest-replacements', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  autoSort: (payload: {
    packs: { short_name: string; doc_ids: string[]; emojis_by_doc?: Record<string, string[]> }[];
    strategy: AutoSortStrategy;
    scope: 'per_pack' | 'across_packs';
    rules?: PackRuleConfig[];
  }) =>
    request<AutoSortResponse>('/api/analyze/autosort', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Sync / Apply & Backups
  buildApplyPlan: (payload: {
    packs: {
      short_name: string;
      stickers: { doc_id: string; instance_id?: string; is_copy?: boolean; emojis: string[]; keywords: string[] }[];
    }[];
    removed_doc_ids: string[];
    buffer_pack_short_name?: string | null;
    expected_hashes?: Record<string, string>;
    force_overwrite_conflicts?: boolean;
  }) =>
    request<ApplyPlanResponse>('/api/apply/plan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  executeApply: (payload: {
    packs: {
      short_name: string;
      stickers: { doc_id: string; instance_id?: string; is_copy?: boolean; emojis: string[]; keywords: string[] }[];
    }[];
    removed_doc_ids: string[];
    buffer_pack_short_name?: string | null;
    expected_hashes?: Record<string, string>;
    force_overwrite_conflicts?: boolean;
  }) =>
    request<ApplyJobStatus>('/api/apply/execute', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getApplyJob: (job_id: string) => request<ApplyJobStatus>(`/api/apply/jobs/${job_id}`),
  retryApplyJob: (job_id: string) =>
    request<ApplyJobStatus>(`/api/apply/jobs/${job_id}/retry`, { method: 'POST' }),
  listBackups: () => request<BackupSummary[]>('/api/backups'),
  restoreBackup: (backup_id: string) =>
    request<{ restored_packs: string[]; notes: string[] }>(
      `/api/backups/${encodeURIComponent(backup_id)}/restore`,
      { method: 'POST' }
    ),

  // Analysis Correction
  saveAnalysisCorrection: (payload: {
    doc_id: string;
    background_type?: string;
    has_text?: boolean;
    visual_style?: string;
    emotion?: string;
    subject_tags?: string[];
  }) =>
    request<StudioStateResponse>('/api/studio/analysis-correction', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Groq Free-Tier Provider
  groqStatus: () => request<GroqStatus>('/api/groq/status'),
  groqConfigure: (payload: {
    api_key?: string;
    selected_model?: string;
    selected_vision_model?: string;
    token_budget?: number;
  }) =>
    request<GroqStatus>('/api/groq/configure', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  groqTest: () =>
    request<{
      ok: boolean;
      latency_ms: number;
      model_count: number;
      selected_model: string;
      selected_vision_model: string;
      models: GroqStatus['models'];
    }>('/api/groq/test', { method: 'POST' }),

  // Auto-Organize & Presets
  runAutoOrganize: (payload: {
    mode: OrganizeMode;
    packs: {
      short_name: string;
      title: string;
      is_owned: boolean;
      doc_ids: string[];
      emojis_by_doc: Record<string, string[]>;
      keywords_by_doc: Record<string, string[]>;
    }[];
    participating_packs: string[];
    locked_packs: string[];
    locked_stickers: string[];
    rules: OrganizeRule[];
    prompt: string;
    desired_pack_count?: number | null;
    min_pack_size: number;
    max_pack_size: number;
    exclusive: boolean;
    similarity_threshold: number;
    confidence_threshold: number;
    naming_prefix: string;
    use_groq: boolean;
    only_doc_ids?: string[] | null;
  }) =>
    request<AutoOrganizeResponse>('/api/organize/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listPresets: () => request<OrganizePreset[]>('/api/organize/presets'),
  savePreset: (preset: OrganizePreset) =>
    request<OrganizePreset[]>('/api/organize/presets', {
      method: 'POST',
      body: JSON.stringify(preset),
    }),
  deletePreset: (presetId: string) =>
    request<OrganizePreset[]>(`/api/organize/presets/${encodeURIComponent(presetId)}`, {
      method: 'DELETE',
    }),
};
