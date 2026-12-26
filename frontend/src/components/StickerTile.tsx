import React from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Check, Copy, Star } from 'lucide-react';
import type { StickerAnalysis, StickerItem } from '../types';

interface StickerTileProps {
  sticker: StickerItem;
  index: number;
  analysis?: StickerAnalysis;
  isSelected: boolean;
  isInspected: boolean;
  isModified: boolean;
  isDuplicate: boolean;
  isFavourite: boolean;
  clusterColor?: string;
  tileSize?: number;
  compact?: boolean;
  ultraCompact?: boolean;
  onClick: (e: React.MouseEvent) => void;
  onDoubleClick?: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onToggleSelect: (e: React.MouseEvent) => void;
}

const BG_PILL: Record<string, { label: string; cls: string }> = {
  transparent: { label: 'TR', cls: 'bg-[#1D3B45] text-[#6EE7F9]' },
  white: { label: 'WH', cls: 'bg-[#F2EEE4] text-[#141512]' },
  dark: { label: 'DK', cls: 'bg-[#26262C] text-[#C4C6BC]' },
  colored: { label: 'CL', cls: 'bg-[#5B2A86] text-[#F3D9FF]' },
};

export const StickerTile: React.FC<StickerTileProps> = React.memo(({
  sticker,
  index,
  analysis,
  isSelected,
  isInspected,
  isModified,
  isDuplicate,
  isFavourite,
  clusterColor,
  tileSize,
  compact = false,
  ultraCompact = false,
  onClick,
  onDoubleClick,
  onContextMenu,
  onToggleSelect,
}) => {
  const dragKey = sticker.instance_id || sticker.doc_id;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: dragKey,
    data: { pack: sticker.pack_short_name },
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    width: tileSize ? `${tileSize}px` : undefined,
    opacity: isDragging ? 0.3 : 1,
    contentVisibility: 'auto',
    containIntrinsicSize: tileSize ? `${tileSize}px ${tileSize + 24}px` : '110px 134px',
  };

  const bgInfo = analysis ? BG_PILL[analysis.background_type] : undefined;

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      className={`group relative rounded-2xl transition-all duration-150 select-none cursor-grab active:cursor-grabbing flex flex-col overflow-hidden ${
        isSelected
          ? 'ring-2 ring-[#D7FA79] bg-[#181A14] shadow-[0_0_20px_rgba(215,250,121,0.16)]'
          : isInspected
            ? 'ring-2 ring-[#F2EEE4]/80 bg-[#18181D]'
            : 'ring-1 ring-white/[0.06] bg-[#141418] hover:ring-white/[0.18]'
      }`}
    >
      <div
        className={`relative w-full aspect-square checkerboard-subtle flex items-center justify-center overflow-hidden ${
          compact ? 'p-1.5' : 'p-2'
        }`}
      >
        {clusterColor && (
          <div
            className="absolute bottom-0 inset-x-2 h-[2px] rounded-full"
            style={{ backgroundColor: clusterColor }}
          />
        )}

        {/* Top-right selection check */}
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect(e);
          }}
          title="Select sticker (Shift+Click for range)"
          className={`absolute top-1.5 right-1.5 z-20 w-5 h-5 rounded-md flex items-center justify-center transition-all cursor-pointer ${
            isSelected
              ? 'bg-[#D7FA79] text-[#141512] shadow-md scale-100 opacity-100'
              : 'bg-black/60 border border-white/25 text-transparent opacity-0 group-hover:opacity-100 hover:border-[#D7FA79]'
          }`}
        >
          <Check className="w-3.5 h-3.5 stroke-[3]" />
        </button>

        {/* Top-left indicators */}
        <div className="absolute top-1.5 left-1.5 z-10 flex items-center gap-1">
          {isFavourite && (
            <Star className="w-3.5 h-3.5 fill-[#D7FA79] text-[#D7FA79] drop-shadow" />
          )}
          {sticker.is_copy && (
            <span className="px-1 rounded bg-sky-500 text-white text-[8px] font-black">
              COPY
            </span>
          )}
          {isModified && !sticker.is_copy && (
            <span
              title="Edited in draft"
              className="w-2 h-2 rounded-full bg-[#D7FA79] ring-2 ring-black/70"
            />
          )}
          {isDuplicate && (
            <span
              title="Duplicate / near-duplicate"
              className="w-4 h-4 rounded-full bg-rose-500 text-white flex items-center justify-center shadow"
            >
              <Copy className="w-2.5 h-2.5" />
            </span>
          )}
          {analysis?.has_text && (
            <span
              title={analysis.detected_text ? `OCR: "${analysis.detected_text}"` : 'Has Text'}
              className="w-4 h-4 rounded-full bg-amber-400 text-[#141512] text-[9px] font-black flex items-center justify-center shadow"
            >
              T
            </span>
          )}
        </div>

        {/* Video / Animated corner badge */}
        {(sticker.is_video || sticker.is_animated) && (
          <span className="absolute bottom-1 right-1 z-10 px-1 py-[1px] rounded bg-black/70 text-[8px] font-mono-code font-bold text-[#D7FA79]">
            {sticker.is_video ? 'VID' : 'ANIM'}
          </span>
        )}

        {sticker.preview_url ? (
          <img
            src={sticker.preview_url}
            alt={`Sticker #${index + 1}`}
            loading="lazy"
            decoding="async"
            draggable={false}
            className="max-w-full max-h-full object-contain transition-transform duration-150 group-hover:scale-[1.04] pointer-events-none"
          />
        ) : (
          <div className="h-[80%] max-w-full aspect-square rounded-xl bg-white/[0.05] animate-pulse" />
        )}
      </div>

      {/* Peel footer strip */}
      <div
        className={`${
          ultraCompact ? 'h-5 px-1' : 'h-6 px-2'
        } bg-[#0E0E11] border-t border-white/[0.04] flex items-center justify-between gap-1`}
      >
        <span className="font-mono-code text-[9px] text-[#9C9E96] tabular-nums">
          #{index + 1}
        </span>
        {!ultraCompact && (
          <div className="flex items-center gap-1 min-w-0">
            {sticker.emojis.length > 0 && (
              <span className="text-[11px] leading-none truncate max-w-[28px]">
                {sticker.emojis[0]}
              </span>
            )}
            {bgInfo && (
              <span
                className={`px-1.5 py-[1px] rounded text-[9px] font-extrabold tracking-tight leading-tight ${bgInfo.cls}`}
              >
                {bgInfo.label}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
