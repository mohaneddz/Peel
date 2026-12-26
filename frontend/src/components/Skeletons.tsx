import React from 'react';

/** Placeholder for a dialog whose code is still on its way. */
export const DialogSkeleton: React.FC = () => (
  <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" aria-busy="true">
    <div className="w-full max-w-2xl h-[40rem] max-h-[88vh] rounded-3xl bg-[#111114] border border-white/[0.1] p-6 space-y-4">
      <div className="h-9 w-48 rounded-xl bg-white/[0.06] animate-pulse" />
      <div className="h-16 rounded-xl bg-white/[0.04] animate-pulse" />
      <div className="h-32 rounded-2xl bg-white/[0.04] animate-pulse" />
      <div className="h-32 rounded-2xl bg-white/[0.04] animate-pulse" />
    </div>
  </div>
);

export const PageSkeleton: React.FC = () => (
  <div className="flex-1 p-6 space-y-4" aria-busy="true">
    <div className="h-10 w-64 rounded-xl bg-white/[0.06] animate-pulse" />
    <div className="grid grid-cols-4 gap-3">
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i} className="aspect-square rounded-2xl bg-white/[0.04] animate-pulse" />
      ))}
    </div>
  </div>
);

export const PackCardSkeletons: React.FC = () => (
  <>
    {Array.from({ length: 8 }, (_, i) => (
      <div key={i} className="aspect-square rounded-2xl bg-white/[0.04] animate-pulse" aria-hidden="true" />
    ))}
  </>
);
