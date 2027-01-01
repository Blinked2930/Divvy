// src/components/Dashboard.tsx
import React, { useState, useEffect } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { Id } from '../../convex/_generated/dataModel';
import {
  Plus,
  Users,
  ArrowUpRight,
  ArrowDownLeft,
  Sparkles,
  Loader2,
  Archive,
  RotateCcw,
} from 'lucide-react';
import { BottomNav, SplitTab } from './BottomNav';
import { CreateGroupModal } from './CreateGroupModal';
import { JoinGroupModal } from './JoinGroupModal';
import { GroupDetailView } from './GroupDetailView';
import { ActivityFeedView } from './ActivityFeedView';
import { NotificationsButton } from './Notifications';
import { useCachedQuery, useIsLive, useMyGroups, useOnlineMutation } from '../offline/OfflineProvider';
import { SyncStatus } from '../offline/SyncStatus';
import { formatCurrency, convertFromALL, fetchExchangeRate } from '../utils/currencies';

const BASE_CURRENCY_OPTIONS = [
  { code: 'USD', label: 'USD' },
  { code: 'ALL', label: 'ALL' },
  { code: 'EUR', label: 'EUR' },
] as const;

const STORAGE_ACTIVE_TAB_KEY = 'divvy:activeTab';
const STORAGE_SELECTED_GROUP_KEY = 'divvy:selectedGroupId';

export const Dashboard: React.FC = () => {
  const [activeTab, setActiveTab] = useState<SplitTab>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_ACTIVE_TAB_KEY);
      if (saved === 'groups' || saved === 'activity') return saved;
    } catch {
      // ignore storage errors
    }
    return 'groups';
  });
  const [selectedGroupId, setSelectedGroupId] = useState<Id<'groups'> | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('join')) return null;
      const fromNotification = params.get('group');
      if (fromNotification) return fromNotification as Id<'groups'>;
      const saved = localStorage.getItem(STORAGE_SELECTED_GROUP_KEY);
      return saved ? (saved as Id<'groups'>) : null;
    } catch {
      return null;
    }
  });
  const [openWithExpense, setOpenWithExpense] = useState(false);
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [showJoinGroup, setShowJoinGroup] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [deepLinkCode, setDeepLinkCode] = useState<string | undefined>(undefined);
  const [optimisticCurrency, setOptimisticCurrency] = useState<string | null>(null);

  const groups = useMyGroups();
  const isLive = useIsLive();

  const unarchiveGroupMutation = useOnlineMutation((api as any).groups?.unarchiveGroup);

  // Base currency preference (from Convex userPreferences).
  const prefs = useCachedQuery((api as any).preferences?.getMyPreferences, {}) as
    | { baseCurrency: string }
    | undefined;
  const setBaseCurrencyMutation = useMutation((api as any).preferences?.setBaseCurrency);

  const baseCurrency: string = optimisticCurrency ?? prefs?.baseCurrency ?? 'ALL';

  useEffect(() => {
    if (optimisticCurrency && prefs?.baseCurrency === optimisticCurrency) {
      setOptimisticCurrency(null);
    }
  }, [prefs?.baseCurrency, optimisticCurrency]);

  const handleSelectBaseCurrency = async (nextCurrency: string) => {
    if (nextCurrency === baseCurrency) return;
    setOptimisticCurrency(nextCurrency);
    try {
      if (setBaseCurrencyMutation) {
        await setBaseCurrencyMutation({ baseCurrency: nextCurrency });
      }
    } catch (err) {
      console.error('Failed to update base currency:', err);
      setOptimisticCurrency(null);
    }
  };

  const [liveRates, setLiveRates] = useState<Record<string, number>>({ ALL: 1 });
  useEffect(() => {
    let cancelled = false;
    if (baseCurrency === 'ALL') {
      return;
    }
    fetchExchangeRate(baseCurrency, 'ALL')
      .then((r) => {
        if (!cancelled && typeof r === 'number' && r > 0) {
          setLiveRates((prev) => ({ ...prev, [baseCurrency]: r }));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [baseCurrency]);

  const fmtBase = (amountALL: number, showSign = false): string => {
    const inBase =
      baseCurrency === 'ALL'
        ? Math.round(amountALL)
        : convertFromALL(amountALL, baseCurrency, liveRates[baseCurrency]);
    return formatCurrency(inBase, baseCurrency, showSign);
  };

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_ACTIVE_TAB_KEY, activeTab);
    } catch {
      // ignore
    }
  }, [activeTab]);

  useEffect(() => {
    try {
      if (selectedGroupId) {
        localStorage.setItem(STORAGE_SELECTED_GROUP_KEY, selectedGroupId);
      } else {
        localStorage.removeItem(STORAGE_SELECTED_GROUP_KEY);
      }
    } catch {
      // ignore
    }
  }, [selectedGroupId]);

  useEffect(() => {
    // A group joined elsewhere may not be in this device's copy yet.
    if (!isLive || !selectedGroupId || !Array.isArray(groups)) return;
    const exists = groups.some((g: any) => g._id === selectedGroupId);
    if (!exists) {
      setSelectedGroupId(null);
    }
  }, [groups, selectedGroupId, isLive]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const joinParam = params.get('join');
    if (joinParam) {
      setSelectedGroupId(null);
      setDeepLinkCode(joinParam.trim().toUpperCase());
      setShowJoinGroup(true);
    }
  }, []);

  // A tapped notification opens its group: by URL on launch, by message if already open.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has('group')) {
      url.searchParams.delete('group');
      window.history.replaceState(window.history.state, '', url);
    }
    if (!('serviceWorker' in navigator)) return;
    const { serviceWorker } = navigator;
    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type !== 'open-group') return;
      setOpenWithExpense(false);
      setSelectedGroupId(event.data.groupId);
    };
    serviceWorker.addEventListener('message', handleMessage);
    return () => serviceWorker.removeEventListener('message', handleMessage);
  }, []);

  const handleUnarchive = async (e: React.MouseEvent, groupId: Id<'groups'>) => {
    e.stopPropagation();
    try {
      await unarchiveGroupMutation({ groupId });
    } catch (err) {
      console.error('Failed to restore group:', err);
    }
  };

  let totalReceivableALL = 0;
  let totalPayableALL = 0;

  const activeGroups: any[] = [];
  const archivedGroups: any[] = [];

  if (Array.isArray(groups)) {
    for (const group of groups) {
      if (group.status === 'archived') {
        archivedGroups.push(group);
      } else {
        activeGroups.push(group);
        const netALL = group.myNetBalanceALL ?? group.netBalanceALL ?? group.netBalance ?? 0;
        if (netALL > 0) totalReceivableALL += netALL;
        else if (netALL < 0) totalPayableALL += Math.abs(netALL);
      }
    }
  }

  // Groups with something to settle come first; the rest keep their order.
  const isSettled = (g: any) => (g.myNetBalanceALL ?? g.netBalanceALL ?? g.netBalance ?? 0) === 0;
  activeGroups.sort((a, b) => Number(isSettled(a)) - Number(isSettled(b)));

  const overallNetPosition = totalReceivableALL - totalPayableALL;

  if (selectedGroupId) {
    return (
      <GroupDetailView
        key={selectedGroupId}
        groupId={selectedGroupId}
        startWithExpense={openWithExpense}
        onBack={() => {
          setSelectedGroupId(null);
          setOpenWithExpense(false);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-28 font-sans">
      <header
        className="w-full sticky top-0 z-20 border-b border-slate-200 bg-white/80 backdrop-blur-md"
        style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}
      >
        <div className="max-w-md mx-auto pb-3 px-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-emerald-500 text-white flex items-center justify-center font-black text-sm shadow-sm">
              D
            </div>
            <span className="font-bold text-slate-900 text-lg tracking-tight">Divvy</span>
          </div>

          <div className="flex items-center gap-1">
            <NotificationsButton />
            <div
              role="group"
              aria-label="Display currency"
              className="inline-flex items-center p-0.5 rounded-xl bg-slate-100 border border-slate-200/80"
            >
              {BASE_CURRENCY_OPTIONS.map((opt) => {
                const active = baseCurrency === opt.code;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => handleSelectBaseCurrency(opt.code)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold tracking-wide transition-all cursor-pointer ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-md mx-auto px-4 pt-4 space-y-4">
        <SyncStatus />
        {activeTab === 'groups' && (
          <div className="space-y-4 animate-in fade-in">
        <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Overall Net Position</p>
              <h2
                className={`text-2xl font-black font-mono mt-0.5 ${
                  overallNetPosition > 0
                    ? 'text-emerald-600'
                    : overallNetPosition < 0
                    ? 'text-rose-600'
                    : 'text-slate-900'
                }`}
              >
                {overallNetPosition > 0 ? '+' : ''}
                {fmtBase(overallNetPosition)}
              </h2>
              <p className="text-[10px] text-slate-400 mt-1">in {baseCurrency}</p>
            </div>
            <div className="p-3 rounded-2xl bg-emerald-50 text-emerald-600">
              <Sparkles className="w-5 h-5" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
            <div className="flex items-center gap-2 p-2.5 rounded-2xl bg-emerald-50/60 border border-emerald-100">
              <div className="p-1.5 rounded-xl bg-emerald-100 text-emerald-700">
                <ArrowDownLeft className="w-4 h-4" />
              </div>
              <div>
                <p className="text-[10px] text-slate-500 font-medium">You get back</p>
                <p className="text-xs font-bold text-emerald-700 font-mono">
                  {fmtBase(totalReceivableALL)}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 p-2.5 rounded-2xl bg-rose-50/60 border border-rose-100">
              <div className="p-1.5 rounded-xl bg-rose-100 text-rose-700">
                <ArrowUpRight className="w-4 h-4" />
              </div>
              <div>
                <p className="text-[10px] text-slate-500 font-medium">You owe</p>
                <p className="text-xs font-bold text-rose-700 font-mono">
                  {fmtBase(totalPayableALL)}
                </p>
              </div>
            </div>
          </div>
        </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setShowCreateGroup(true)}
                className="flex items-center justify-center gap-2 py-3 px-4 rounded-2xl bg-emerald-600 text-white font-semibold text-xs shadow-sm hover:bg-emerald-700 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>New Group</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeepLinkCode(undefined);
                  setShowJoinGroup(true);
                }}
                className="flex items-center justify-center gap-2 py-3 px-4 rounded-2xl bg-white text-slate-700 font-semibold text-xs border border-slate-200 shadow-sm hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <Users className="w-4 h-4 text-emerald-600" />
                <span>Join Group</span>
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">Your Groups</h3>
                <span className="text-xs text-slate-500 font-medium">
                  {groups ? `${activeGroups.length} Active` : 'Loading...'}
                </span>
              </div>

              {groups === undefined ? (
                <div className="p-8 rounded-3xl bg-white border border-slate-200 flex justify-center items-center">
                  <Loader2 className="w-5 h-5 text-emerald-500 animate-spin" />
                </div>
              ) : activeGroups.length === 0 ? (
                <div className="p-8 rounded-3xl bg-white border border-slate-200 text-center space-y-2">
                  <p className="text-sm font-bold text-slate-700">No active groups</p>
                  <p className="text-xs text-slate-400">Create or join a group to start splitting expenses.</p>
                </div>
              ) : (
                activeGroups.map((group: any) => {
                  const groupCurrency = group.currency || 'ALL';
                  const netALL = group.myNetBalanceALL ?? group.netBalanceALL ?? group.netBalance ?? 0;
                  const netGroup =
                    typeof group.myNetBalanceGroup === 'number'
                      ? group.myNetBalanceGroup
                      : groupCurrency === 'ALL'
                        ? netALL
                        : convertFromALL(netALL, groupCurrency);

                  return (
                    <div
                      key={group._id}
                      onClick={() => setSelectedGroupId(group._id)}
                      className="p-4 rounded-3xl bg-white border border-slate-200 shadow-sm hover:border-slate-300 transition-all cursor-pointer space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-700 font-bold flex items-center justify-center text-sm">
                            👥
                          </div>
                          <div>
                            <h4 className="font-bold text-slate-900 text-sm">{group.name}</h4>
                            <p className="text-xs text-slate-400 font-medium">{groupCurrency}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="text-right whitespace-nowrap">
                            <p
                              className={`text-xs font-mono font-bold ${
                                netGroup > 0
                                  ? 'text-emerald-600'
                                  : netGroup < 0
                                  ? 'text-rose-600'
                                  : 'text-slate-400'
                              }`}
                            >
                              {netGroup > 0 ? '+' : ''}
                              {formatCurrency(netGroup, groupCurrency)}
                            </p>
                            <p className="text-[10px] text-slate-400 font-medium">
                              {netGroup > 0 ? 'get back' : netGroup < 0 ? 'you owe' : 'settled'}
                            </p>
                          </div>
                          <button
                            type="button"
                            aria-label={`Add an expense to ${group.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenWithExpense(true);
                              setSelectedGroupId(group._id);
                            }}
                            className="w-10 h-10 -mr-1 shrink-0 rounded-2xl bg-emerald-50 hover:bg-emerald-100 text-emerald-600 flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <Plus className="w-5 h-5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}

              {archivedGroups.length > 0 && (
                <div className="pt-4 space-y-2">
                  <button
                    type="button"
                    onClick={() => setShowArchived(!showArchived)}
                    className="flex items-center justify-between w-full text-xs font-bold text-slate-400 uppercase tracking-wider px-1 cursor-pointer hover:text-slate-600"
                  >
                    <span className="flex items-center gap-1.5">
                      <Archive className="w-3.5 h-3.5" />
                      Archived Groups ({archivedGroups.length})
                    </span>
                    <span>{showArchived ? 'Hide' : 'Show'}</span>
                  </button>

                  {showArchived &&
                    archivedGroups.map((group: any) => (
                      <div
                        key={group._id}
                        onClick={() => setSelectedGroupId(group._id)}
                        className="p-3.5 rounded-2xl bg-slate-100/80 border border-slate-200 text-slate-500 flex items-center justify-between cursor-pointer hover:bg-slate-100"
                      >
                        <div className="flex items-center gap-2.5">
                          <Archive className="w-4 h-4 text-slate-400" />
                          <span className="text-xs font-bold text-slate-700">{group.name}</span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => handleUnarchive(e, group._id)}
                          className="flex items-center gap-1 text-[10px] font-bold text-emerald-600 hover:bg-emerald-50 px-2 py-1 rounded-lg transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Restore
                        </button>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'activity' && (
          <ActivityFeedView onSelectGroup={(id) => setSelectedGroupId(id as any)} />
        )}
      </main>

      <CreateGroupModal
        isOpen={showCreateGroup}
        onClose={() => setShowCreateGroup(false)}
        onSuccess={(id: any) => setSelectedGroupId(id)}
      />

      <JoinGroupModal
        isOpen={showJoinGroup}
        onClose={() => setShowJoinGroup(false)}
        onSuccess={(id: any) => setSelectedGroupId(id)}
        initialCode={deepLinkCode}
      />

      <BottomNav active={activeTab} onChange={setActiveTab} />
    </div>
  );
};

export default Dashboard;