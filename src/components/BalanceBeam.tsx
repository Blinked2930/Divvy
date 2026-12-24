import React from 'react';

interface BalanceBeamProps {
  /** Pulls left of the centre line. */
  owes: number;
  /** Pulls right of the centre line. */
  owed: number;
  /** The amount that fills one whole side. */
  max: number;
  tone?: 'panel' | 'light';
}

const share = (amount: number, max: number) =>
  max > 0 && amount > 0 ? Math.max(2, Math.min(100, (amount / max) * 100)) : 0;

/**
 * A scale seen from the side: what someone owes pulls left, what they are owed
 * pulls right. Decorative; always place the amounts next to it as text.
 */
export const BalanceBeam: React.FC<BalanceBeamProps> = ({ owes, owed, max, tone = 'light' }) => {
  const onPanel = tone === 'panel';
  const track = onPanel ? 'bg-white/15' : 'bg-slate-100';
  const height = onPanel ? 'h-3' : 'h-2';
  return (
    <div className="relative flex items-center gap-[3px]" aria-hidden="true">
      <div className={`flex flex-1 justify-end overflow-hidden rounded-l-full ${height} ${track}`}>
        <div
          className={`h-full rounded-l-full transition-[width] duration-500 ${onPanel ? 'bg-rose-200' : 'bg-rose-500'}`}
          style={{ width: `${share(owes, max)}%` }}
        />
      </div>
      <div className={`w-0.5 shrink-0 rounded-full ${onPanel ? 'h-7 bg-white' : 'h-4 bg-slate-400'}`} />
      <div className={`flex-1 overflow-hidden rounded-r-full ${height} ${track}`}>
        <div
          className={`h-full rounded-r-full transition-[width] duration-500 ${onPanel ? 'bg-emerald-300' : 'bg-emerald-500'}`}
          style={{ width: `${share(owed, max)}%` }}
        />
      </div>
    </div>
  );
};
