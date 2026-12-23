export interface AuthUserInfo {
  id: number;
  first_name: string;
  last_name?: string | null;
  username?: string | null;
  phone_masked?: string | null;
}

export interface AuthStatusResponse {
  connected: boolean;
  mode: 'none' | 'local' | 'browser' | 'session_string';
  user?: AuthUserInfo | null;
  pending_phone?: string | null;
  needs_password: boolean;
  session_string?: string | null;
}

export interface PackSummary {
  short_name: string;
  title: string;
  count: number;
  capacity: number;
  archived: boolean;
  official: boolean;
  is_emojis: boolean;
  is_owned: boolean;
  has_custom_cover: boolean;
  thumb_doc_id?: string | null;
  icon_url?: string | null;
}

export interface StickerItem {
  doc_id: string;
  instance_id: string;
  is_copy?: boolean;
  pack_short_name: string;
  position: number;
  mime_type: string;
  emojis: string[];
  keywords: string[];
  is_animated: boolean;
  is_video: boolean;
  has_preview: boolean;
  preview_url: string;
  original_url: string;
  file_size: number;
}

export interface LoadedPack {
  short_name: string;
  title: string;
  capacity: number;
  is_owned: boolean;
  has_custom_cover: boolean;
  live_hash: string;
  icon_url: string;
  stickers: StickerItem[];
}

export interface StickerAnalysis {
  doc_id: string;
  background_type: 'transparent' | 'white' | 'dark' | 'colored' | 'unknown';
  transparent_ratio: number;
  white_border_ratio: number;
  dominant_hex: string;
  hue: number;
  saturation: number;
  lightness: number;
  aspect_ratio: number;
  width: number;
  height: number;
  has_text: boolean;
  text_confidence: number;
  detected_text: string;
  cluster_id?: number | null;
  dhash: string;
  phash: string;
}

export interface DuplicateMatch {
  doc_id: string;
  similarity: number;
}

export interface ReplacementSuggestion {
  doc_id: string;
  independence_score: number;
  fit_score: number;
  combined_score: number;
  reason: string;
}

export interface DuplicateGroup {
  id: string;
  max_similarity: number;
  kind: 'exact_duplicate' | 'near_duplicate' | 'meme_variation';
  text_differs: boolean;
  is_retained: boolean;
  members: DuplicateMatch[];
}

export type AutoSortStrategy =
  | 'similarity_chain'
  | 'cluster_groups'
  | 'background_type'
  | 'color_spectrum'
  | 'text_split'
  | 'emotion'
  | 'rule_distribute';

export type PackRuleType =
  | 'keep_order'
  | 'white_bg_only'
  | 'no_text_only'
  | 'prioritize_transparent'
  | 'text_only'
  | 'overflow';

export interface PackRuleConfig {
  short_name: string;
  rule: PackRuleType;
  max_capacity: number;
}

export interface AutoSortResponse {
  packs: { short_name: string; doc_ids: string[] }[];
  summary: string;
  warnings: string[];
  cluster_map: Record<string, number>;
}

export interface VirtualCollection {
  id: string;
  name: string;
  color: string;
  doc_ids: string[];
}

export interface StudioStateResponse {
  favourites: string[];
  collections: VirtualCollection[];
  retained_duplicates: string[][];
}

export interface PackConflict {
  short_name: string;
  expected_hash: string;
  live_hash: string;
  reason: string;
}

export interface ApplyPlanResponse {
  can_apply: boolean;
  blockers: string[];
  warnings: string[];
  conflicts: PackConflict[];
  modified_packs: string[];
  transfers: { doc_id: string; source_pack: string; target_pack: string }[];
  copies: { source_doc_id: string; instance_id: string; target_pack: string }[];
  reorders: { short_name: string; move_count: number; total_stickers: number }[];
  metadata_updates: { doc_id: string; pack_short_name: string; emojis: string[]; keywords: string[] }[];
  removals: { doc_id: string; pack_short_name: string }[];
  needs_buffer_slot: boolean;
  suggested_buffer_pack?: string | null;
  total_operations: number;
}

export interface ApplyJobStatus {
  job_id: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'partial';
  phase: string;
  progress: number;
  completed_ops: number;
  total_ops: number;
  logs: string[];
  error?: string | null;
  backup_id?: string | null;
  backup_path?: string | null;
  can_retry: boolean;
  failed_ops: Record<string, unknown>[];
  result_summary?: Record<string, unknown> | null;
}

export interface BackupSummary {
  backup_id: string;
  timestamp: string;
  packs: string[];
  sticker_count: number;
  reason: string;
}

export type FilterMode =
  | 'all'
  | 'transparent'
  | 'white'
  | 'dark'
  | 'colored'
  | 'has_text'
  | 'no_text'
  | 'duplicates'
  | 'modified';
