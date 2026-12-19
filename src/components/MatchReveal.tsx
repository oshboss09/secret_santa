import { useEffect, useState, type CSSProperties } from 'react';
import { Gift } from 'lucide-react';

interface MatchRevealProps {
  onRevealed: () => void;
}

const CONFETTI_PIECES = [
  { tx: '-88px', ty: '-74px', rot: '-210deg', color: '#C89B2B', size: 'w-2 h-3' },
  { tx: '-62px', ty: '-98px', rot: '185deg', color: '#E3C365', size: 'w-2.5 h-2' },
  { tx: '-34px', ty: '-112px', rot: '-145deg', color: '#8F6B14', size: 'w-2 h-2.5' },
  { tx: '-12px', ty: '-122px', rot: '260deg', color: '#2B5240', size: 'w-2 h-2' },
  { tx: '18px', ty: '-116px', rot: '-240deg', color: '#D4AF37', size: 'w-2.5 h-2' },
  { tx: '44px', ty: '-104px', rot: '190deg', color: '#F0D88C', size: 'w-2 h-3' },
  { tx: '72px', ty: '-88px', rot: '-160deg', color: '#9E2A2B', size: 'w-2 h-2' },
  { tx: '92px', ty: '-62px', rot: '230deg', color: '#C89B2B', size: 'w-2.5 h-2' },
  { tx: '-74px', ty: '-40px', rot: '120deg', color: '#F0D88C', size: 'w-2 h-2' },
  { tx: '78px', ty: '-36px', rot: '-130deg', color: '#8F6B14', size: 'w-2 h-2.5' },
  { tx: '-48px', ty: '-68px', rot: '295deg', color: '#D4AF37', size: 'w-1.5 h-3' },
  { tx: '54px', ty: '-72px', rot: '-275deg', color: '#2B5240', size: 'w-1.5 h-2.5' },
];

export function MatchReveal({ onRevealed }: MatchRevealProps) {
  const [unwrapping, setUnwrapping] = useState(false);

  useEffect(() => {
    if (!unwrapping) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const delay = prefersReduced ? 0 : 880;
    const timer = window.setTimeout(onRevealed, delay);
    return () => window.clearTimeout(timer);
  }, [unwrapping, onRevealed]);

  function handleUnwrap() {
    if (unwrapping) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      onRevealed();
      return;
    }
    setUnwrapping(true);
  }

  return (
    <div className="py-10 flex flex-col items-center text-center space-y-6">
      <div className="relative h-36 w-36 flex items-end justify-center">
        {/* Subtle gold confetti burst */}
        {unwrapping &&
          CONFETTI_PIECES.map((piece, idx) => (
            <span
              key={idx}
              aria-hidden="true"
              className={`pointer-events-none absolute bottom-16 left-1/2 rounded-[1px] animate-confetti ${piece.size}`}
              style={
                {
                  backgroundColor: piece.color,
                  '--tx': piece.tx,
                  '--ty': piece.ty,
                  '--rot': piece.rot,
                } as CSSProperties
              }
            />
          ))}

        {/* Custom tasteful gold gift box */}
        <div
          className={`relative w-28 ${unwrapping ? 'animate-box-bounce' : ''}`}
          aria-hidden="true"
        >
          {/* Lid */}
          <div
            className={`relative z-20 mx-auto h-7 w-28 rounded-t-md border border-[#B08A28] bg-gradient-to-b from-[#DFC066] to-[#C89B2B] shadow-sm ${
              unwrapping ? 'animate-lid-pop' : ''
            }`}
          >
            {/* Vertical ribbon on lid */}
            <div className="absolute inset-y-0 left-1/2 w-4 -translate-x-1/2 bg-[#2B5240]" />
            {/* Bow */}
            <div className="absolute -top-3 left-1/2 flex -translate-x-1/2 items-center gap-0.5">
              <span className="h-3 w-4 -rotate-12 rounded-full border-2 border-[#2B5240] bg-[#366650]" />
              <span className="h-3 w-4 rotate-12 rounded-full border-2 border-[#2B5240] bg-[#366650]" />
            </div>
          </div>

          {/* Box body */}
          <div className="relative z-10 mx-auto h-20 w-24 rounded-b-md border border-t-0 border-[#B89333] bg-gradient-to-b from-[#FAF0D1] to-[#EFE0B0]">
            {/* Vertical ribbon on body */}
            <div className="absolute inset-y-0 left-1/2 w-4 -translate-x-1/2 bg-[#2B5240]" />
          </div>
        </div>
      </div>

      <div className="space-y-2 max-w-md">
        <h2 className="text-2xl font-semibold text-[#8F6B14]">
          Your Secret Santa match is wrapped &amp; waiting!
        </h2>
        <p className="text-sm leading-relaxed text-[#5B523F]">
          Ready to discover who you&apos;ll be surprising for IT LODHA Secret Santa?
          Only you can see your assigned recipient.
        </p>
      </div>

      <button
        type="button"
        onClick={handleUnwrap}
        disabled={unwrapping}
        className="inline-flex items-center gap-2 rounded-md bg-[#8F6B14] px-6 py-3 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#74550E] disabled:opacity-75 whitespace-nowrap"
      >
        <Gift className="h-4 w-4" />
        <span>{unwrapping ? 'Unwrapping…' : 'Unwrap your match'}</span>
      </button>
    </div>
  );
}
