import React from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Check, Copy, Type } from 'lucide-react';
import type { StickerAnalysis, StickerItem } from '../types';

interface StickerTileProps {
  sticker: StickerItem;
  index: number;
  analysis?: StickerAnalysis;
  isSelected: boolean;
  isInspected: boolean;
  isModified: boolean;
  isDuplicate: boolean;
  clusterColor?: string;
  tileSize: number;
  onClick: (e: React.MouseEvent) => void;
  onToggleSelect: (e: React.MouseEvent) => void;
}

const BG_BADGE: Record<string, { label: string; cls: string }> = {
  transparent: { label: 'TR', cls: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30' },
  white: { label: 'WH', cls: 'bg-zinc-100/90 text-zinc-900 border-zinc-300' },
  dark: { label: 'DK', cls: 'bg-zinc-800 text-zinc-300 border-zinc-700' },
  colored: { label: 'CL', cls: 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/30' },
};

export const StickerTile: React.FC<StickerTileProps> = ({
  sticker,
  index,
  analysis,
  isSelected,
  isInspected,
  isModified,
  isDuplicate,
  clusterColor,
  tileSize,
  onClick,
  onToggleSelect,
}) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: sticker.doc_id,
    data: { pack: sticker.pack_short_name },
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    width: tileSize,
    height: tileSize + 20,
    opacity: isDragging ? 0.35 : 1,
  };

  const bgInfo = analysis ? BG_BADGE[analysis.background_type] : undefined;

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={onClick}
      className={`group relative rounded-xl border transition-colors select-none cursor-grab active:cursor-grabbing flex flex-col overflow-hidden ${
        isInspected
          ? 'border-violet-400 ring-2 ring-violet-500/40 bg-zinc-900'
          : isSelected
            ? 'border-violet-500 bg-violet-950/30'
            : isDuplicate
              ? 'border-rose-500/60 bg-zinc-900/90 hover:border-rose-400'
              : 'border-zinc-800/90 bg-zinc-900/80 hover:border-zinc-600'
      }`}
    >
      {/* Top overlay controls */}
      <button
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onToggleSelect(e);
        }}
        title="Select sticker (Shift+Click for range)"
        className={`absolute top-1.5 left-1.5 z-10 w-4.5 h-4.5 rounded-md border flex items-center justify-center transition cursor-pointer ${
          isSelected
            ? 'bg-violet-600 border-violet-400 text-white opacity-100'
            : 'bg-zinc-950/75 border-zinc-600 text-transparent opacity-0 group-hover:opacity-100'
        }`}
      >
        <Check className="w-3 h-3" />
      </button>

      {/* Status badges top-right */}
      <div className="absolute top-1.5 right-1.5 z-10 flex items-center gap-1">
        {isModified && (
          <span
            title="Modified in draft"
            className="w-2 h-2 rounded-full bg-amber-400 shadow shadow-amber-500/60"
          />
        )}
        {isDuplicate && (
          <span
            title="Has duplicate / near-duplicate"
            className="p-0.5 rounded bg-rose-500/90 text-white"
          >
            <Copy className="w-2.5 h-2.5" />
          </span>
        )}
        {analysis?.has_text && (
          <span
            title={analysis.detected_text ? `Text: ${analysis.detected_text}` : 'Contains text'}
            className="p-0.5 rounded bg-amber-500/85 text-zinc-950"
          >
            <Type className="w-2.5 h-2.5" />
          </span>
        )}
      </div>

      {/* Sticker preview area */}
      <div className="flex-1 checkerboard flex items-center justify-center p-1.5 overflow-hidden relative">
        {clusterColor && (
          <div
            className="absolute bottom-0 inset-x-0 h-0.5"
            style={{ backgroundColor: clusterColor }}
          />
        )}
        <img
          src={sticker.preview_url}
          alt={`Sticker #${index + 1}`}
          loading="lazy"
          draggable={false}
          className="max-w-full max-h-full object-contain drop-shadow-sm pointer-events-none"
        />
      </div>

      {/* Bottom metadata strip */}
      <div className="h-5 px-1.5 bg-zinc-950/90 border-t border-zinc-800/80 flex items-center justify-between text-[10px]">
        <span className="font-mono text-zinc-400">#{index + 1}</span>
        <div className="flex items-center gap-1 min-w-0">
          {sticker.emojis.length > 0 && (
            <span className="truncate max-w-[34px]">{sticker.emojis.slice(0, 2).join('')}</span>
          )}
          {bgInfo && (
            <span
              className={`px-1 rounded border text-[9px] font-bold leading-tight ${bgInfo.cls}`}
            >
              {bgInfo.label}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
