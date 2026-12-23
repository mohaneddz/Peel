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
  showTags: boolean;
  clusterColor?: string;
  tileSize: number;
  onClick: (e: React.MouseEvent) => void;
  onToggleSelect: (e: React.MouseEvent) => void;
}

const BG_TAG: Record<string, { label: string; cls: string }> = {
  transparent: { label: 'TR', cls: 'bg-cyan-500/20 text-cyan-200' },
  white: { label: 'WH', cls: 'bg-white/90 text-zinc-900' },
  dark: { label: 'DK', cls: 'bg-zinc-800/90 text-zinc-300' },
  colored: { label: 'CL', cls: 'bg-white/10 text-zinc-300' },
};

export const StickerTile: React.FC<StickerTileProps> = ({
  sticker,
  index,
  analysis,
  isSelected,
  isInspected,
  isModified,
  isDuplicate,
  showTags,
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
    height: tileSize,
    opacity: isDragging ? 0.3 : 1,
  };

  const bgInfo = analysis ? BG_TAG[analysis.background_type] : undefined;
  const tooltipParts = [`#${index + 1}`];
  if (sticker.emojis.length) tooltipParts.push(sticker.emojis.join(' '));
  if (analysis) tooltipParts.push(`BG: ${analysis.background_type}`);
  if (analysis?.detected_text) tooltipParts.push(`"${analysis.detected_text}"`);

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={onClick}
      title={tooltipParts.join(' · ')}
      className={`group relative rounded-2xl border transition-all duration-150 select-none cursor-grab active:cursor-grabbing overflow-hidden checkerboard-subtle flex items-center justify-center p-2 ${
        isInspected
          ? 'border-violet-400 ring-2 ring-violet-500/35 bg-violet-500/[0.06]'
          : isSelected
            ? 'border-violet-500/80 ring-1 ring-violet-500/30 bg-violet-500/[0.08]'
            : isDuplicate
              ? 'border-rose-500/50 hover:border-rose-400'
              : 'border-white/[0.05] hover:border-white/[0.16] hover:bg-white/[0.03]'
      }`}
    >
      {/* Cluster accent line */}
      {clusterColor && (
        <div
          className="absolute bottom-0 inset-x-3 h-[2px] rounded-full opacity-80"
          style={{ backgroundColor: clusterColor }}
        />
      )}

      {/* Selection checkbox (clean circle, visible on hover or when selected) */}
      <button
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onToggleSelect(e);
        }}
        className={`absolute top-1.5 left-1.5 z-10 w-5 h-5 rounded-full border flex items-center justify-center transition-all cursor-pointer ${
          isSelected
            ? 'bg-violet-500 border-violet-400 text-white opacity-100 scale-100'
            : 'bg-black/55 backdrop-blur-sm border-white/25 text-transparent opacity-0 group-hover:opacity-100 hover:border-white/50'
        }`}
      >
        <Check className="w-3 h-3 stroke-[2.5]" />
      </button>

      {/* Minimal status dots top-right */}
      <div className="absolute top-1.5 right-1.5 z-10 flex items-center gap-1">
        {isModified && (
          <span
            title="Modified in draft"
            className="w-2 h-2 rounded-full bg-amber-400 ring-2 ring-black/60"
          />
        )}
        {isDuplicate && (
          <span
            title="Duplicate / near-duplicate"
            className="w-4.5 h-4.5 rounded-full bg-rose-500/90 text-white flex items-center justify-center shadow"
          >
            <Copy className="w-2.5 h-2.5" />
          </span>
        )}
        {showTags && analysis?.has_text && (
          <span
            title={analysis.detected_text || 'Contains text'}
            className="w-4.5 h-4.5 rounded-full bg-amber-400/90 text-zinc-950 flex items-center justify-center shadow"
          >
            <Type className="w-2.5 h-2.5" />
          </span>
        )}
      </div>

      {/* Sticker artwork */}
      <img
        src={sticker.preview_url}
        alt={`Sticker #${index + 1}`}
        loading="lazy"
        draggable={false}
        className="max-w-full max-h-full object-contain transition-transform duration-150 group-hover:scale-[1.04] pointer-events-none"
      />

      {/* Subtle index pill bottom-left (fades in smoothly on hover, or always soft if tags enabled) */}
      <span
        className={`absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-black/60 backdrop-blur-sm text-[10px] font-mono tabular-nums text-zinc-300 transition-opacity ${
          showTags || isInspected ? 'opacity-90' : 'opacity-0 group-hover:opacity-100'
        }`}
      >
        {index + 1}
      </span>

      {/* Optional compact BG tag bottom-right */}
      {showTags && bgInfo && (
        <span
          className={`absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md text-[9px] font-semibold tracking-wide backdrop-blur-sm ${bgInfo.cls}`}
        >
          {bgInfo.label}
        </span>
      )}
    </div>
  );
};
