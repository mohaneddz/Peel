import React, { useRef } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { ChevronRight, Minimize2, MoreHorizontal, Plus } from 'lucide-react';
import type { LoadedPack } from '../types';

interface BoardColumnProps {
  pack: LoadedPack;
  columnIndex: number;
  width: number;
  collapsed: boolean;
  isDraggingAny: boolean;
  children: React.ReactNode;
  onFocusPack: () => void;
  onOpenPackActions: () => void;
  onToggleCollapse: () => void;
  onResizeWidth: (newWidth: number) => void;
}

export const BoardColumn: React.FC<BoardColumnProps> = ({
  pack,
  columnIndex,
  width,
  collapsed,
  isDraggingAny,
  children,
  onFocusPack,
  onOpenPackActions,
  onToggleCollapse,
  onResizeWidth,
}) => {
  const { setNodeRef, isOver } = useDroppable({
    id: `pack:${pack.short_name}`,
    data: { pack: pack.short_name },
  });

  const dragStartRef = useRef<{ startX: number; startW: number } | null>(null);
  const isLimeHeader = columnIndex % 2 === 1;
  const overCap = pack.stickers.length > pack.capacity;
  const displayTitle = pack.title.replace(/^mohaned[_\s]+/i, '').replace(/_/g, ' ') || pack.title;

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    dragStartRef.current = { startX: e.clientX, startW: width };
    const onMove = (ev: MouseEvent) => {
      if (!dragStartRef.current) return;
      const next = Math.max(168, Math.min(520, dragStartRef.current.startW + (ev.clientX - dragStartRef.current.startX)));
      onResizeWidth(next);
    };
    const onUp = () => {
      dragStartRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  if (collapsed) {
    return (
      <section
        ref={setNodeRef}
        className={`w-[58px] shrink-0 h-full flex flex-col items-center py-3 gap-3 rounded-3xl border transition-all bg-[#111114] ${
          isOver ? 'border-[#D7FA79] ring-2 ring-[#D7FA79]/25' : 'border-white/[0.07]'
        }`}
      >
        <button
          type="button"
          onClick={onToggleCollapse}
          title={`Expand ${pack.title}`}
          className="p-1.5 rounded-xl bg-white/[0.06] hover:bg-[#D7FA79] hover:text-[#141512] text-[#C4C6BC] cursor-pointer"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
        <img
          src={pack.icon_url || `/api/packs/${pack.short_name}/icon`}
          alt={pack.title}
          className="w-9 h-9 object-contain sticker-cutout"
        />
        <span className="font-mono-code text-[10px] text-[#D7FA79] font-bold">
          {pack.stickers.length}
        </span>
        <div
          className="flex-1 flex items-center justify-center text-xs font-bold text-[#9C9E96] tracking-wider uppercase"
          style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
        >
          {displayTitle}
        </div>
      </section>
    );
  }

  return (
    <section
      ref={setNodeRef}
      style={{ width }}
      className={`relative shrink-0 h-full flex flex-col rounded-3xl border transition-colors bg-[#111114] overflow-hidden ${
        isOver
          ? 'border-[#D7FA79] ring-2 ring-[#D7FA79]/25'
          : overCap
            ? 'border-rose-500/60'
            : 'border-white/[0.07]'
      }`}
    >
      {/* Top micro action buttons */}
      <div className="absolute top-1.5 right-2 z-20 flex items-center gap-0.5">
        <button
          type="button"
          onClick={onOpenPackActions}
          title="Pack settings, cover, rename, export, merge, split..."
          className="p-1 rounded-lg bg-black/50 hover:bg-black/80 text-white/80 hover:text-[#D7FA79] cursor-pointer"
        >
          <MoreHorizontal className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Collapse column"
          className="p-1 rounded-lg bg-black/50 hover:bg-black/80 text-white/80 hover:text-[#D7FA79] cursor-pointer"
        >
          <Minimize2 className="w-3 h-3" />
        </button>
      </div>

      {/* Signature Peel Ripped-Paper Column Header */}
      <button
        type="button"
        onClick={onFocusPack}
        title={`Open ${pack.title} (@${pack.short_name})`}
        className={`relative shrink-0 text-left group cursor-pointer ${
          width < 215 ? 'px-2 pt-3 pb-2' : 'px-3 pt-4 pb-3'
        }`}
      >
        <div
          className={`relative rounded-xl torn-cta transition-transform duration-150 group-hover:-rotate-1 ${
            width < 215 ? 'px-2.5 py-2 pl-11' : 'px-3.5 py-2.5 pl-14'
          } ${isLimeHeader ? 'bg-[#D7FA79] text-[#141512]' : 'bg-[#F2EEE4] text-[#141512]'}`}
        >
          <div
            className={`font-display font-extrabold leading-none tracking-[-0.04em] truncate -rotate-1 pr-5 ${
              width < 215 ? 'text-[16px]' : 'text-[21px]'
            }`}
          >
            {displayTitle}
          </div>
          <div
            className={`font-mono-code text-[10px] font-bold mt-1 tabular-nums flex items-center gap-1.5 ${
              overCap ? 'text-rose-700' : 'text-[#141512]/70'
            }`}
          >
            <span>
              {pack.stickers.length} / {pack.capacity}
            </span>
            {!pack.is_owned && (
              <span className="px-1 rounded bg-[#141512]/15 text-[8px] uppercase">RO</span>
            )}
          </div>
        </div>

        <div
          className={`absolute flex items-center justify-center pointer-events-none ${
            width < 215 ? 'left-1.5 top-2 w-10 h-10' : 'left-2.5 top-2 w-13 h-13'
          }`}
        >
          <img
            src={pack.icon_url || `/api/packs/${pack.short_name}/icon`}
            alt={pack.title}
            loading="lazy"
            className={`object-contain sticker-cutout -rotate-6 group-hover:scale-105 transition-transform ${
              width < 215 ? 'w-9 h-9' : 'w-12 h-12'
            }`}
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).style.display = 'none';
            }}
          />
        </div>
      </button>

      {/* Sticker Grid */}
      <div className="flex-1 overflow-y-auto px-2.5 pb-3">
        {children}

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

      {/* Right-edge resize handle */}
      <div
        onMouseDown={startResize}
        title="Drag to resize column"
        className="absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[#D7FA79]/40 transition"
      />
    </section>
  );
};
