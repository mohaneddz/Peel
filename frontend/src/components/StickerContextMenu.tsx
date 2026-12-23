import React, { useEffect } from 'react';
import {
  ArrowLeftRight,
  BookmarkPlus,
  CopyPlus,
  Download,
  Expand,
  FolderInput,
  Image as ImageIcon,
  Smile,
  Star,
  Trash2,
} from 'lucide-react';
import type { LoadedPack, StickerItem, VirtualCollection } from '../types';

interface StickerContextMenuProps {
  x: number;
  y: number;
  sticker: StickerItem;
  pack: LoadedPack;
  allPacks: LoadedPack[];
  collections: VirtualCollection[];
  isFavourite: boolean;
  canSwapWithId?: string | null;
  onClose: () => void;
  onFullPreview: () => void;
  onInspect: () => void;
  onToggleFavourite: () => void;
  onAddToCollection: (collectionId: string) => void;
  onSetAsCover: () => void;
  onCopyToPack: (targetPack: string) => void;
  onMoveToPack: (targetPack: string) => void;
  onSwap: (otherId: string) => void;
  onRemove: () => void;
}

export const StickerContextMenu: React.FC<StickerContextMenuProps> = ({
  x,
  y,
  sticker,
  pack,
  allPacks,
  collections,
  isFavourite,
  canSwapWithId,
  onClose,
  onFullPreview,
  onInspect,
  onToggleFavourite,
  onAddToCollection,
  onSetAsCover,
  onCopyToPack,
  onMoveToPack,
  onSwap,
  onRemove,
}) => {
  useEffect(() => {
    const close = () => onClose();
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [onClose]);

  const ownedTargets = allPacks.filter((p) => p.is_owned && p.short_name !== pack.short_name);
  const left = Math.min(x, window.innerWidth - 256);
  const top = Math.min(y, window.innerHeight - 360);

  return (
    <div
      style={{ left, top }}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-50 w-60 overflow-hidden rounded-2xl bg-[#151519]/98 backdrop-blur-xl border border-white/[0.12] shadow-[0_18px_50px_rgba(0,0,0,0.8)] py-1.5 text-xs text-[#E2E4DC]"
    >
      <button
        type="button"
        onClick={() => { onFullPreview(); onClose(); }}
        className="w-full px-3 py-1.5 hover:bg-white/[0.07] flex items-center gap-2.5 text-left cursor-pointer"
      >
        <Expand className="w-3.5 h-3.5 text-[#D7FA79]" />
        Full-Size Preview
        <span className="ml-auto font-mono-code text-[10px] text-[#7A7C74]">Space</span>
      </button>

      <button
        type="button"
        onClick={() => { onInspect(); onClose(); }}
        className="w-full px-3 py-1.5 hover:bg-white/[0.07] flex items-center gap-2.5 text-left cursor-pointer"
      >
        <Smile className="w-3.5 h-3.5 text-[#C4C6BC]" />
        Inspect / Edit Emojis
      </button>

      <button
        type="button"
        onClick={() => { onToggleFavourite(); onClose(); }}
        className="w-full px-3 py-1.5 hover:bg-white/[0.07] flex items-center gap-2.5 text-left cursor-pointer"
      >
        <Star className={`w-3.5 h-3.5 ${isFavourite ? 'fill-[#D7FA79] text-[#D7FA79]' : 'text-[#C4C6BC]'}`} />
        {isFavourite ? 'Remove Favourite' : 'Add to Favourites'}
      </button>

      {collections.length > 0 && (
        <div className="px-3 py-1">
          <div className="text-[10px] text-[#7A7C74] uppercase tracking-wider mb-1 flex items-center gap-1">
            <BookmarkPlus className="w-3 h-3" /> Add to Collection
          </div>
          <div className="flex flex-wrap gap-1">
            {collections.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => { onAddToCollection(c.id); onClose(); }}
                className="px-2 py-0.5 rounded-md bg-white/[0.06] hover:bg-[#D7FA79] hover:text-[#141512] text-[10px] font-semibold cursor-pointer"
              >
                {c.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="my-1 h-px bg-white/[0.07]" />

      {canSwapWithId && (
        <button
          type="button"
          onClick={() => { onSwap(canSwapWithId); onClose(); }}
          className="w-full px-3 py-1.5 hover:bg-white/[0.07] flex items-center gap-2.5 text-left text-[#D7FA79] font-semibold cursor-pointer"
        >
          <ArrowLeftRight className="w-3.5 h-3.5" />
          Swap with Selected
        </button>
      )}

      {ownedTargets.length > 0 && (
        <div className="px-3 py-1 space-y-1.5">
          {pack.is_owned && (
            <div className="flex items-center gap-2.5 min-w-0">
              <FolderInput className="w-3.5 h-3.5 text-[#9C9E96] shrink-0" />
              <select
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) {
                    onMoveToPack(e.target.value);
                    onClose();
                  }
                }}
                className="flex-1 min-w-0 w-full truncate bg-[#0E0E11] border border-white/[0.09] hover:border-white/[0.18] rounded-lg px-2 py-1 text-[11px] text-white cursor-pointer focus:outline-none focus:border-[#D7FA79]/70"
              >
                <option value="" disabled>Move to pack...</option>
                {ownedTargets.map((p) => (
                  <option key={p.short_name} value={p.short_name}>
                    {p.title} ({p.stickers.length}/120)
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-center gap-2.5 min-w-0">
            <CopyPlus className="w-3.5 h-3.5 text-[#D7FA79] shrink-0" />
            <select
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) {
                  onCopyToPack(e.target.value);
                  onClose();
                }
              }}
              className="flex-1 min-w-0 w-full truncate bg-[#0E0E11] border border-white/[0.09] hover:border-white/[0.18] rounded-lg px-2 py-1 text-[11px] text-white cursor-pointer focus:outline-none focus:border-[#D7FA79]/70"
            >
              <option value="" disabled>Copy to pack...</option>
              {ownedTargets.map((p) => (
                <option key={p.short_name} value={p.short_name}>
                  {p.title} ({p.stickers.length}/120)
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {pack.is_owned && (
        <button
          type="button"
          onClick={() => { onSetAsCover(); onClose(); }}
          className="w-full px-3 py-1.5 hover:bg-white/[0.07] flex items-center gap-2.5 text-left cursor-pointer"
        >
          <ImageIcon className="w-3.5 h-3.5 text-[#C4C6BC]" />
          Set as Pack Cover
        </button>
      )}

      <a
        href={`/api/media/${sticker.doc_id}/original?download=true&pack=${encodeURIComponent(pack.short_name)}`}
        download
        onClick={onClose}
        className="w-full px-3 py-1.5 hover:bg-white/[0.07] flex items-center gap-2.5 text-left"
      >
        <Download className="w-3.5 h-3.5 text-[#C4C6BC]" />
        Download Original
      </a>

      {pack.is_owned && (
        <>
          <div className="my-1 h-px bg-white/[0.07]" />
          <button
            type="button"
            onClick={() => { onRemove(); onClose(); }}
            className="w-full px-3 py-1.5 hover:bg-rose-500/15 text-rose-300 flex items-center gap-2.5 text-left cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Remove from Pack
          </button>
        </>
      )}
    </div>
  );
};
