import React from 'react';
import { Users, History } from 'lucide-react';

export type SplitTab = 'groups' | 'activity';

interface BottomNavProps {
  active: SplitTab;
  onChange: (tab: SplitTab) => void;
}

const TABS: { id: SplitTab; label: string; Icon: typeof Users }[] = [
  { id: 'groups', label: 'Groups', Icon: Users },
  { id: 'activity', label: 'Activity', Icon: History },
];

export const BottomNav: React.FC<BottomNavProps> = ({ active, onChange }) => (
  <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)]">
    <div className="mx-auto grid max-w-md grid-cols-2 px-4 pt-2 pb-1.5">
      {TABS.map(({ id, label, Icon }) => {
        const isActive = active === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onChange(id)}
            aria-current={isActive ? 'page' : undefined}
            className={`flex cursor-pointer flex-col items-center gap-1 rounded-xl pb-1 text-[12px] leading-tight transition-colors ${
              isActive ? 'font-bold text-slate-900' : 'font-medium text-slate-400 hover:text-slate-700'
            }`}
          >
            <span
              className={`flex h-8 w-14 items-center justify-center rounded-full transition-colors ${
                isActive ? 'bg-panel text-white' : ''
              }`}
            >
              <Icon className="h-5 w-5" />
            </span>
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  </nav>
);
