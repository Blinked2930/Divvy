import React from 'react';
import { SignInButton, SignUpButton } from '@clerk/clerk-react';
import { BalanceBeam } from './BalanceBeam';

export const LandingScreen: React.FC = () => {
  return (
    <div className="min-h-screen bg-panel text-white">
      <div
        className="mx-auto flex min-h-screen max-w-md flex-col justify-between p-6"
        style={{ paddingTop: 'max(1.5rem, env(safe-area-inset-top))' }}
      >
        <p className="text-xl font-bold">Divvy</p>

        <main className="py-12">
          <h1 className="text-6xl font-bold leading-[0.95] tracking-tight">Split it and stay even.</h1>
          <p className="mt-5 max-w-xs text-[17px] leading-relaxed">
            Track what the group spends in any currency, then settle with the fewest payments.
          </p>
          <div className="mt-10">
            <BalanceBeam tone="panel" owes={3} owed={3} max={4} />
          </div>
        </main>

        <footer className="space-y-3 pb-4">
          <SignInButton mode="modal">
            <button
              type="button"
              className="h-14 w-full cursor-pointer rounded-2xl bg-white text-[17px] font-bold text-slate-900 transition-colors hover:bg-slate-100 focus-visible:outline-white"
            >
              Log in
            </button>
          </SignInButton>
          <SignUpButton mode="modal">
            <button
              type="button"
              className="h-14 w-full cursor-pointer rounded-2xl border border-white/50 text-[17px] font-semibold transition-colors hover:bg-white/10 focus-visible:outline-white"
            >
              Create an account
            </button>
          </SignUpButton>
          <p className="pt-1 text-center text-[13px]">Already use Pulse? Log in with the same account.</p>
        </footer>
      </div>
    </div>
  );
};

export default LandingScreen;
