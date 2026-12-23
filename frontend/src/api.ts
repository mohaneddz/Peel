import type {
  ApplyJobStatus,
  ApplyPlanResponse,
  AuthStatusResponse,
  AutoSortResponse,
  AutoSortStrategy,
  DuplicateGroup,
  DuplicateMatch,
  LoadedPack,
  PackRuleConfig,
  PackSummary,
  StickerAnalysis,
} from './types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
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

  listPacks: () => request<PackSummary[]>('/api/packs'),
  loadPacks: (short_names: string[], force_refresh = false) =>
    request<LoadedPack[]>('/api/packs/load', {
      method: 'POST',
      body: JSON.stringify({ short_names, force_refresh }),
    }),

  analyze: (doc_ids: string[], run_ocr = true) =>
    request<Record<string, StickerAnalysis>>('/api/analyze', {
      method: 'POST',
      body: JSON.stringify({ doc_ids, run_ocr }),
    }),
  findDuplicates: (doc_ids: string[], threshold = 0.84) =>
    request<DuplicateGroup[]>('/api/analyze/duplicates', {
      method: 'POST',
      body: JSON.stringify({ doc_ids, threshold }),
    }),
  findSimilar: (target_doc_id: string, candidate_doc_ids: string[], top_k = 12) =>
    request<DuplicateMatch[]>('/api/analyze/similar', {
      method: 'POST',
      body: JSON.stringify({ target_doc_id, candidate_doc_ids, top_k }),
    }),
  autoSort: (payload: {
    packs: { short_name: string; doc_ids: string[] }[];
    strategy: AutoSortStrategy;
    scope: 'per_pack' | 'across_packs';
    rules?: PackRuleConfig[];
  }) =>
    request<AutoSortResponse>('/api/analyze/autosort', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  buildApplyPlan: (payload: {
    packs: { short_name: string; stickers: { doc_id: string; emojis: string[]; keywords: string[] }[] }[];
    removed_doc_ids: string[];
    buffer_pack_short_name?: string | null;
  }) =>
    request<ApplyPlanResponse>('/api/apply/plan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  executeApply: (payload: {
    packs: { short_name: string; stickers: { doc_id: string; emojis: string[]; keywords: string[] }[] }[];
    removed_doc_ids: string[];
    buffer_pack_short_name?: string | null;
  }) =>
    request<ApplyJobStatus>('/api/apply/execute', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getApplyJob: (job_id: string) => request<ApplyJobStatus>(`/api/apply/jobs/${job_id}`),
};
