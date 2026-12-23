import React from 'react';

export const PeelLogo: React.FC<{ compact?: boolean; showStickerTag?: boolean }> = ({
  compact = false,
  showStickerTag = false,
}) => (
  <div className="flex items-center gap-2.5 select-none">
    <div className={`${compact ? 'w-9 h-9' : 'w-11 h-11'} shrink-0 relative`}>
      <svg viewBox="0 0 100 100" className="w-full h-full drop-shadow-[0_4px_12px_rgba(215,250,121,0.18)]">
        <g transform="translate(5 5) rotate(-8 45 45)">
          <path d="M0 14 Q0 0 14 0 H76 Q90 0 90 14 V58 L58 90 H14 Q0 90 0 76Z" fill="#D7FA79" />
          <path d="M58 90 V70 Q58 58 70 58 H90Z" fill="#8FAE42" />
          <ellipse cx="28" cy="33" rx="5.5" ry="8.5" fill="#141512" />
          <ellipse cx="61" cy="33" rx="5.5" ry="8.5" fill="#141512" />
          <path
            d="M28 49 Q44 67 61 49"
            stroke="#141512"
            strokeWidth="4.5"
            fill="none"
            strokeLinecap="round"
          />
        </g>
      </svg>
    </div>
    <div className="leading-none">
      <div className="flex items-start gap-1">
        <span
          className={`font-display font-extrabold text-[#F4F4F0] tracking-[-0.06em] ${
            compact ? 'text-[28px]' : 'text-[34px]'
          } leading-[0.88]`}
        >
          peel<span className="text-[#D7FA79]">.</span>
        </span>
        {/* Spark lines */}
        <svg viewBox="0 0 24 24" className="w-4 h-4 text-[#D7FA79] -mt-1">
          <path
            d="M4 16 L10 6 M11 17 L20 11 M13 21 L21 19"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </svg>
      </div>
      <div className="text-[9px] font-mono-code tracking-[0.22em] text-[#9C9E96] mt-1 uppercase">
        STICKERS. SORTED.
      </div>
      {showStickerTag && (
        <div className="mt-2 inline-block -rotate-3 px-2 py-0.5 rounded-[4px] bg-[#F2EEE4] text-[#141512] text-[9px] font-extrabold tracking-wider uppercase shadow">
          MADE TO STICK
        </div>
      )}
    </div>
  </div>
);

export const PeelCrownDoodle: React.FC<{ className?: string }> = ({ className = 'w-8 h-8' }) => (
  <svg viewBox="0 0 40 36" fill="none" className={className}>
    <path
      d="M5 12 L13 4 L14 15 L26 8 L20 22 L34 21 L23 30"
      stroke="#D7FA79"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const PeelMascotWatermark: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg
    viewBox="0 0 180 120"
    fill="none"
    className={`pointer-events-none select-none opacity-[0.13] ${className}`}
  >
    <g transform="translate(22 14) rotate(7 60 50)">
      <rect x="10" y="10" width="96" height="86" rx="18" stroke="#C4C6BC" strokeWidth="4.5" />
      {/* Cool sunglasses */}
      <rect x="22" y="34" width="34" height="22" rx="6" stroke="#C4C6BC" strokeWidth="4" />
      <rect x="64" y="34" width="34" height="22" rx="6" stroke="#C4C6BC" strokeWidth="4" />
      <path d="M56 43 H64" stroke="#C4C6BC" strokeWidth="4" />
      <path d="M40 72 Q58 84 74 70" stroke="#C4C6BC" strokeWidth="4" strokeLinecap="round" />
      {/* Waving hand */}
      <path
        d="M112 66 C125 58 134 45 126 36 C119 29 112 42 110 49"
        stroke="#C4C6BC"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path
        d="M116 74 C132 70 144 58 138 49 C133 42 122 52 116 58"
        stroke="#C4C6BC"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </g>
  </svg>
);

export const PeelCornerPeek: React.FC = () => (
  <div className="pointer-events-none select-none relative h-24 w-full overflow-hidden shrink-0">
    {/* Torn paper barcode strip on the left */}
    <div className="absolute -left-2 bottom-2 w-24 h-10 bg-[#F2EEE4] -rotate-12 rounded-[2px] shadow-lg flex items-center justify-center gap-[2px] px-2 opacity-90">
      {[2, 1, 3, 1, 2, 1, 1, 3, 2, 1, 2, 1, 3, 1, 2].map((w, i) => (
        <div
          key={i}
          className="h-6 bg-[#141512]"
          style={{ width: `${w * 1.6}px`, opacity: i % 3 === 0 ? 0.9 : 0.75 }}
        />
      ))}
    </div>
    {/* Peeking Peel lime mascot on the bottom-right */}
    <svg
      viewBox="0 0 110 110"
      className="absolute right-2 -bottom-7 w-28 h-28 drop-shadow-[0_-4px_18px_rgba(0,0,0,0.65)]"
    >
      <g transform="translate(8 8) rotate(-14 48 48)">
        <rect
          x="0"
          y="0"
          width="90"
          height="90"
          rx="18"
          fill="#D7FA79"
          stroke="#F2EEE4"
          strokeWidth="6"
        />
        <ellipse cx="30" cy="36" rx="5.5" ry="9" fill="#141512" />
        <ellipse cx="60" cy="36" rx="5.5" ry="9" fill="#141512" />
        <path
          d="M28 54 Q45 72 62 54"
          stroke="#141512"
          strokeWidth="4.5"
          fill="none"
          strokeLinecap="round"
        />
      </g>
    </svg>
  </div>
);
