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
  <div
    className="fixed inset-x-0 z-30 mx-auto max-w-md px-4 pointer-events-none"
    style={{ bottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
  >
    <nav className="pointer-events-auto rounded-3xl border border-slate-200 bg-white/90 backdrop-blur-xl shadow-lg shadow-slate-200/50">
      <div className="grid grid-cols-2 px-1.5 py-1.5 gap-1">
        {TABS.map(({ id, label, Icon }) => {
          const isActive = active === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onChange(id)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex flex-col items-center gap-0.5 py-2 rounded-2xl text-[10px] font-semibold leading-tight transition-colors cursor-pointer ${
                isActive ? 'bg-emerald-50 text-emerald-600' : 'text-slate-400 hover:text-slate-600'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  </div>
);
