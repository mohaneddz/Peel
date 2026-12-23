import React from 'react';
import { useDroppable } from '@dnd-kit/core';
import { Plus } from 'lucide-react';
import type { LoadedPack } from '../types';

interface BoardColumnProps {
  pack: LoadedPack;
  columnIndex: number;
  isDraggingAny: boolean;
  children: React.ReactNode;
  onFocusPack: () => void;
}

export const BoardColumn: React.FC<BoardColumnProps> = ({
  pack,
  columnIndex,
  isDraggingAny,
  children,
  onFocusPack,
}) => {
  const { setNodeRef, isOver } = useDroppable({
    id: `pack:${pack.short_name}`,
    data: { pack: pack.short_name },
  });

  const isLimeHeader = columnIndex % 2 === 1;
  const overCap = pack.stickers.length > pack.capacity;

  // Clean display name (strip repetitive "Mohaned_" prefix visually in board headers if long, keep full in tooltip)
  const displayTitle = pack.title.replace(/^mohaned[_\s]+/i, '').replace(/_/g, ' ') || pack.title;

  return (
    <section
      ref={setNodeRef}
      className={`w-[264px] shrink-0 h-full flex flex-col rounded-3xl border transition-all duration-150 bg-[#111114] overflow-hidden ${
        isOver
          ? 'border-[#D7FA79] ring-2 ring-[#D7FA79]/25'
          : overCap
            ? 'border-rose-500/60'
            : 'border-white/[0.07]'
      }`}
    >
      {/* Signature Peel Ripped-Paper Column Header */}
      <button
        type="button"
        onClick={onFocusPack}
        title={`Open ${pack.title} (@${pack.short_name})`}
        className="relative px-3 pt-4 pb-3 shrink-0 text-left group cursor-pointer"
      >
        <div
          className={`relative rounded-xl px-3.5 py-2.5 pl-14 torn-cta transition-transform duration-150 group-hover:-rotate-1 ${
            isLimeHeader ? 'bg-[#D7FA79] text-[#141512]' : 'bg-[#F2EEE4] text-[#141512]'
          }`}
        >
          <div className="font-display font-extrabold text-[22px] leading-none tracking-[-0.04em] truncate -rotate-1">
            {displayTitle}
          </div>
          <div
            className={`font-mono-code text-[10px] font-bold mt-1 tabular-nums ${
              overCap ? 'text-rose-700' : 'text-[#141512]/70'
            }`}
          >
            {pack.stickers.length} / {pack.capacity}
          </div>
        </div>

        {/* Die-cut white-bordered pack icon overlapping the top-left corner */}
        <div className="absolute left-2.5 top-2 w-13 h-13 flex items-center justify-center pointer-events-none">
          <img
            src={`/api/packs/${pack.short_name}/icon`}
            alt={pack.title}
            loading="lazy"
            className="w-12 h-12 object-contain sticker-cutout -rotate-6 group-hover:scale-105 transition-transform"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).style.display = 'none';
            }}
          />
        </div>
      </button>

      {/* 2-Column Sticker Grid */}
      <div className="flex-1 overflow-y-auto px-2.5 pb-3">
        {children}

        {/* Dashed Lime Drop Zone when dragging */}
        {isDraggingAny && (
          <div
            className={`mt-2.5 py-4 rounded-2xl border-2 border-dashed flex items-center justify-center gap-1.5 text-xs font-semibold transition ${
              isOver
                ? 'border-[#D7FA79] bg-[#D7FA79]/10 text-[#D7FA79]'
                : 'border-white/[0.12] text-zinc-500'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            Drop here
          </div>
        )}
      </div>
    </section>
  );
};
