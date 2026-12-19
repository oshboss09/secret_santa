import { useEffect, useState } from 'react';
import { formatShortDate } from '../lib/api.ts';

interface ExchangeCountdownProps {
  exchangeDate: string;
  compact?: boolean;
}

interface TimeRemaining {
  state: 'future' | 'today' | 'past';
  days: number;
  hours: number;
  minutes: number;
}

function computeRemaining(exchangeDate: string): TimeRemaining {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(exchangeDate)) {
    return { state: 'future', days: 0, hours: 0, minutes: 0 };
  }
  const [y, m, d] = exchangeDate.split('-').map(Number);
  const now = new Date();
  const targetStart = new Date(y, m - 1, d, 0, 0, 0);
  const targetEnd = new Date(y, m - 1, d, 23, 59, 59);

  if (now >= targetStart && now <= targetEnd) {
    return { state: 'today', days: 0, hours: 0, minutes: 0 };
  }
  if (now > targetEnd) {
    return { state: 'past', days: 0, hours: 0, minutes: 0 };
  }

  const diffMs = targetStart.getTime() - now.getTime();
  const totalMinutes = Math.max(0, Math.floor(diffMs / 60000));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  return { state: 'future', days, hours, minutes };
}

export function ExchangeCountdown({ exchangeDate, compact = false }: ExchangeCountdownProps) {
  const [remaining, setRemaining] = useState<TimeRemaining>(() =>
    computeRemaining(exchangeDate)
  );

  useEffect(() => {
    setRemaining(computeRemaining(exchangeDate));
    const id = window.setInterval(() => {
      setRemaining(computeRemaining(exchangeDate));
    }, 60_000);
    return () => window.clearInterval(id);
  }, [exchangeDate]);

  if (remaining.state === 'today') {
    return (
      <div className={compact ? 'text-sm font-semibold text-[#8F6B14]' : 'space-y-1'}>
        <div className="text-xs font-medium text-[#72674F]">Exchange countdown</div>
        <div className="text-lg font-semibold text-[#8F6B14]">It&apos;s gift exchange day!</div>
      </div>
    );
  }

  if (remaining.state === 'past') {
    return (
      <div className={compact ? 'text-sm text-[#5B523F]' : 'space-y-1'}>
        <div className="text-xs font-medium text-[#72674F]">Exchange countdown</div>
        <div className="text-base font-semibold text-[#5B523F]">
          Celebrated on {formatShortDate(exchangeDate)}
        </div>
      </div>
    );
  }

  if (compact) {
    return (
      <div className="font-mono text-xs text-[#74550E] tabular-nums whitespace-nowrap">
        {remaining.days}d {remaining.hours}h {remaining.minutes}m to exchange
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-[#E5DEC9] bg-gradient-to-br from-[#FFFFFF] via-[#FFFDF7] to-[#F7EFD8] px-6 py-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <div className="text-xs font-medium text-[#74550E]">
          Countdown to gift exchange · {formatShortDate(exchangeDate)}
        </div>
        <p className="mt-0.5 text-sm text-[#5B523F]">
          Get your gifts wrapped and ready to celebrate with IT LODHA.
        </p>
      </div>
      <div className="flex items-baseline gap-5 shrink-0 font-mono tabular-nums">
        <div>
          <span className="text-2xl font-semibold text-[#8F6B14]">{remaining.days}</span>
          <span className="ml-1 text-xs text-[#72674F]">days</span>
        </div>
        <div>
          <span className="text-2xl font-semibold text-[#8F6B14]">
            {String(remaining.hours).padStart(2, '0')}
          </span>
          <span className="ml-1 text-xs text-[#72674F]">hrs</span>
        </div>
        <div>
          <span className="text-2xl font-semibold text-[#8F6B14]">
            {String(remaining.minutes).padStart(2, '0')}
          </span>
          <span className="ml-1 text-xs text-[#72674F]">min</span>
        </div>
      </div>
    </div>
  );
}
