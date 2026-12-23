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
  thumb_doc_id?: string | null;
  icon_url?: string | null;
}

export interface StickerItem {
  doc_id: string;
  pack_short_name: string;
  position: number;
  mime_type: string;
  emojis: string[];
  keywords: string[];
  is_animated: boolean;
  is_video: boolean;
  has_preview: boolean;
  preview_url: string;
  file_size: number;
}

export interface LoadedPack {
  short_name: string;
  title: string;
  capacity: number;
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

export interface DuplicateGroup {
  id: string;
  max_similarity: number;
  members: DuplicateMatch[];
}

export type AutoSortStrategy =
  | 'similarity_chain'
  | 'cluster_groups'
  | 'background_type'
  | 'color_spectrum'
  | 'text_split'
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

export interface ApplyPlanResponse {
  can_apply: boolean;
  blockers: string[];
  warnings: string[];
  transfers: { doc_id: string; source_pack: string; target_pack: string }[];
  reorders: { short_name: string; move_count: number; total_stickers: number }[];
  metadata_updates: { doc_id: string; pack_short_name: string; emojis: string[]; keywords: string[] }[];
  removals: { doc_id: string; pack_short_name: string }[];
  needs_buffer_slot: boolean;
  suggested_buffer_pack?: string | null;
  total_operations: number;
}

export interface ApplyJobStatus {
  job_id: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  phase: string;
  progress: number;
  completed_ops: number;
  total_ops: number;
  logs: string[];
  error?: string | null;
  backup_path?: string | null;
  result_summary?: Record<string, unknown> | null;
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
