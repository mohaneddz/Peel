import React, { useEffect, useRef, useState } from 'react';
import lottie, { type AnimationItem } from 'lottie-web';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Image as ImageIcon,
  Star,
  X,
} from 'lucide-react';
import type { StickerAnalysis, StickerItem } from '../types';

interface FullPreviewModalProps {
  sticker: StickerItem;
  packTitle: string;
  index: number;
  analysis?: StickerAnalysis;
  isFavourite: boolean;
  canSetCover: boolean;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onToggleFavourite: () => void;
  onSetAsCover: () => void;
}

export const FullPreviewModal: React.FC<FullPreviewModalProps> = ({
  sticker,
  packTitle,
  index,
  analysis,
  isFavourite,
  canSetCover,
  onClose,
  onPrev,
  onNext,
  onToggleFavourite,
  onSetAsCover,
}) => {
  const [backdrop, setBackdrop] = useState<'checker' | 'white' | 'dark'>('checker');
  const lottieContainerRef = useRef<HTMLDivElement | null>(null);
  const [lottieFailed, setLottieFailed] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft' && onPrev) {
        onPrev();
      } else if (e.key === 'ArrowRight' && onNext) {
        onNext();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onPrev, onNext]);

  useEffect(() => {
    setLottieFailed(false);
    if (!sticker.is_animated || !lottieContainerRef.current) return;
    let anim: AnimationItem | null = null;
    let cancelled = false;
    fetch(`/api/media/${sticker.doc_id}/lottie`)
      .then((r) => {
        if (!r.ok) throw new Error('No lottie');
        return r.json();
      })
      .then((data) => {
        if (cancelled || !lottieContainerRef.current) return;
        anim = lottie.loadAnimation({
          container: lottieContainerRef.current,
          renderer: 'svg',
          loop: true,
          autoplay: true,
          animationData: data,
        });
      })
      .catch(() => {
        if (!cancelled) setLottieFailed(true);
      });
    return () => {
      cancelled = true;
      anim?.destroy();
    };
  }, [sticker.doc_id, sticker.is_animated]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-6"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-[#121215] border border-white/[0.1] rounded-3xl shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="px-5 py-3.5 border-b border-white/[0.06] flex items-center justify-between">
          <div>
            <div className="text-sm font-bold text-white flex items-center gap-2">
              <span>{packTitle}</span>
              <span className="font-mono-code text-xs text-[#D7FA79]">#{index + 1}</span>
              {sticker.is_animated && (
                <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[10px] font-bold">
                  ANIMATED
                </span>
              )}
              {sticker.is_video && (
                <span className="px-1.5 py-0.5 rounded bg-fuchsia-500/20 text-fuchsia-300 text-[10px] font-bold">
                  VIDEO
                </span>
              )}
            </div>
            <div className="text-[11px] font-mono-code text-[#8A8C84] mt-0.5">
              {sticker.mime_type} &middot; {(sticker.file_size / 1024).toFixed(1)} KB
              {analysis?.width ? ` · ${analysis.width}×${analysis.height}` : ''}
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full text-[#8A8C84] hover:text-white hover:bg-white/[0.08] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Full-size preview stage */}
        <div className="relative p-6">
          <div
            className={`w-full h-[380px] rounded-2xl border border-white/[0.08] flex items-center justify-center p-4 overflow-hidden ${
              backdrop === 'checker'
                ? 'checkerboard'
                : backdrop === 'white'
                  ? 'bg-white'
                  : 'bg-[#09090B]'
            }`}
          >
            {sticker.is_video ? (
              <video
                key={sticker.doc_id}
                src={`/api/media/${sticker.doc_id}/original`}
                autoPlay
                loop
                muted
                playsInline
                className="max-w-full max-h-full object-contain"
              />
            ) : sticker.is_animated && !lottieFailed ? (
              <div ref={lottieContainerRef} className="w-72 h-72" />
            ) : (
              <img
                src={`/api/media/${sticker.doc_id}/original`}
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).src = sticker.preview_url;
                }}
                alt=""
                className="max-w-full max-h-full object-contain"
              />
            )}
          </div>

          {onPrev && (
            <button
              type="button"
              onClick={onPrev}
              className="absolute left-8 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/70 border border-white/15 text-white hover:border-[#D7FA79] cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          {onNext && (
            <button
              type="button"
              onClick={onNext}
              className="absolute right-8 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/70 border border-white/15 text-white hover:border-[#D7FA79] cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Footer controls */}
        <div className="px-5 py-3.5 border-t border-white/[0.06] bg-[#0E0E11] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1 bg-white/[0.04] p-0.5 rounded-xl border border-white/[0.07]">
            {(['checker', 'white', 'dark'] as const).map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setBackdrop(b)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize cursor-pointer ${
                  backdrop === b ? 'bg-[#D7FA79] text-[#141512]' : 'text-[#9C9E96] hover:text-white'
                }`}
              >
                {b}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleFavourite}
              className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                isFavourite
                  ? 'bg-[#D7FA79]/15 border-[#D7FA79] text-[#D7FA79]'
                  : 'bg-white/[0.04] border-white/[0.08] text-[#C4C6BC] hover:text-white'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${isFavourite ? 'fill-[#D7FA79]' : ''}`} />
              {isFavourite ? 'Favourited' : 'Favourite'}
            </button>

            {canSetCover && (
              <button
                type="button"
                onClick={onSetAsCover}
                className="px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-semibold text-[#C4C6BC] hover:text-white flex items-center gap-1.5 cursor-pointer"
              >
                <ImageIcon className="w-3.5 h-3.5 text-[#D7FA79]" />
                Set Cover
              </button>
            )}

            <a
              href={`/api/media/${sticker.doc_id}/original?download=true`}
              download
              className="px-3.5 py-1.5 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] text-[#141512] text-xs font-extrabold flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Original
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
