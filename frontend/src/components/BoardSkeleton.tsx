import React from 'react';

/** Stands in for the sticker board while packs load for the first time on this browser. */
export const BoardSkeleton: React.FC<{ columns: number; done: number }> = ({ columns, done }) => (
  <div className="flex-1 min-h-0 flex flex-col gap-3 p-6 overflow-hidden" aria-busy="true">
    <div className="text-xs text-[#9C9E96] tabular-nums">
      Opening packs: {done} of {columns}
    </div>
    <div className="h-1 rounded-full bg-white/[0.06] overflow-hidden">
      <div
        className="h-full bg-[#D7FA79] transition-[width] duration-300"
        style={{ width: `${Math.max(4, (done / Math.max(columns, 1)) * 100)}%` }}
      />
    </div>
    <div className="flex-1 min-h-0 flex gap-5 overflow-hidden">
      {Array.from({ length: Math.min(columns, 4) }, (_, column) => (
        <div key={column} className="flex-1 min-w-0 space-y-3">
          <div className="h-16 rounded-2xl bg-white/[0.06] animate-pulse" />
          <div className="grid grid-cols-4 gap-2">
            {Array.from({ length: 20 }, (_, tile) => (
              <div key={tile} className="aspect-square rounded-xl bg-white/[0.04] animate-pulse" />
            ))}
          </div>
        </div>
      ))}
    </div>
  </div>
);
