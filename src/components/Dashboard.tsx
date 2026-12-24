// src/components/Dashboard.tsx
import React, { useState, useEffect } from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { Id } from '../../convex/_generated/dataModel';
import {
  Plus,
  Users,
  ChevronRight,
  Loader2,
  Share2,
  Check,
  Archive,
  RotateCcw,
} from 'lucide-react';
import { BalanceBeam } from './BalanceBeam';
import { BottomNav, SplitTab } from './BottomNav';
import { CreateGroupModal } from './CreateGroupModal';
import { JoinGroupModal } from './JoinGroupModal';
import { GroupDetailView } from './GroupDetailView';
import { ActivityFeedView } from './ActivityFeedView';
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
      const saved = localStorage.getItem(STORAGE_SELECTED_GROUP_KEY);
      return saved ? (saved as Id<'groups'>) : null;
    } catch {
      return null;
    }
  });
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [showJoinGroup, setShowJoinGroup] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [deepLinkCode, setDeepLinkCode] = useState<string | undefined>(undefined);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [optimisticCurrency, setOptimisticCurrency] = useState<string | null>(null);

  const groups = useQuery((api as any).groups?.getMyGroups || (api as any).groups?.listGroups, {
    includeArchived: true,
  });

  const unarchiveGroupMutation = useMutation((api as any).groups?.unarchiveGroup);

  // Base currency preference (from Convex userPreferences).
  const prefs = useQuery((api as any).preferences?.getMyPreferences, {}) as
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
    if (!selectedGroupId || !Array.isArray(groups)) return;
    const exists = groups.some((g: any) => g._id === selectedGroupId);
    if (!exists) {
      setSelectedGroupId(null);
    }
  }, [groups, selectedGroupId]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const joinParam = params.get('join');
    if (joinParam) {
      setSelectedGroupId(null);
      setDeepLinkCode(joinParam.trim().toUpperCase());
      setShowJoinGroup(true);
    }
  }, []);

  const handleCopyInviteLink = (e: React.MouseEvent, codeOrId: string) => {
    e.stopPropagation();
    const inviteUrl = `${window.location.origin}?join=${codeOrId}`;
    navigator.clipboard.writeText(inviteUrl);
    setCopiedCode(codeOrId);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const handleUnarchive = async (e: React.MouseEvent, groupId: Id<'groups'>) => {
    e.stopPropagation();
    await unarchiveGroupMutation({ groupId });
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

  const overallNetPosition = totalReceivableALL - totalPayableALL;

  if (selectedGroupId) {
    return (
      <GroupDetailView
        groupId={selectedGroupId}
        onBack={() => setSelectedGroupId(null)}
      />
    );
  }

  return (
    <div className="min-h-screen bg-ground text-slate-900 pb-28 font-sans">
      <header
        className="w-full sticky top-0 z-20 bg-ground"
        style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}
      >
        <div className="max-w-md mx-auto pb-3 px-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <img src="/icons/logo.svg" alt="" className="h-8 w-8" />
            <span className="font-bold text-slate-900 text-xl tracking-tight">Divvy</span>
          </div>

          <div
            role="group"
            aria-label="Display currency"
            className="inline-flex items-center p-1 rounded-full bg-slate-200"
          >
            {BASE_CURRENCY_OPTIONS.map((opt) => {
              const active = baseCurrency === opt.code;
              return (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => handleSelectBaseCurrency(opt.code)}
                  className={`px-3 py-1.5 rounded-full text-[13px] font-semibold transition-all cursor-pointer ${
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
      </header>

      <main className="max-w-md mx-auto px-4 pt-4 space-y-4">
        <section
          className={`rounded-3xl p-5 text-white transition-colors duration-500 ${
            overallNetPosition < 0 ? 'bg-panel-over' : 'bg-panel'
          }`}
        >
          <h2 className="text-[15px] font-semibold">
            {overallNetPosition > 0
              ? "Overall, you're owed"
              : overallNetPosition < 0
                ? 'Overall, you owe'
                : 'Overall balance'}
          </h2>
          <p className="figure mt-1 text-6xl font-bold leading-none">
            {fmtBase(Math.abs(overallNetPosition))}
          </p>
          <div className="mt-6">
            <BalanceBeam
              tone="panel"
              owes={totalPayableALL}
              owed={totalReceivableALL}
              max={Math.max(totalPayableALL, totalReceivableALL)}
            />
          </div>
          <div className="mt-2.5 flex justify-between gap-4 text-[13px]">
            <p>
              You owe
              <span className="block text-[17px] font-bold">{fmtBase(totalPayableALL)}</span>
            </p>
            <p className="text-right">
              You get back
              <span className="block text-[17px] font-bold">{fmtBase(totalReceivableALL)}</span>
            </p>
          </div>
        </section>

        {activeTab === 'groups' && (
          <div className="space-y-4 animate-in fade-in">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setShowCreateGroup(true)}
                className="flex items-center justify-center gap-2 h-12 px-4 rounded-2xl bg-emerald-600 text-white font-bold text-[15px] hover:bg-emerald-700 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>New group</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeepLinkCode(undefined);
                  setShowJoinGroup(true);
                }}
                className="flex items-center justify-center gap-2 h-12 px-4 rounded-2xl border border-slate-300 text-slate-800 font-semibold text-[15px] hover:bg-white transition-colors cursor-pointer"
              >
                <Users className="w-4 h-4" />
                <span>Join group</span>
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-[17px] font-bold text-slate-900">Your groups</h3>
                <span className="text-[13px] text-slate-600">
                  {groups ? `${activeGroups.length} active` : 'Loading…'}
                </span>
              </div>

              {groups === undefined ? (
                <div className="p-8 rounded-3xl bg-white flex justify-center items-center">
                  <Loader2 className="w-5 h-5 text-emerald-500 animate-spin" />
                </div>
              ) : activeGroups.length === 0 ? (
                <div className="p-8 rounded-3xl bg-white text-center space-y-2">
                  <p className="text-sm font-bold text-slate-700">No active groups</p>
                  <p className="text-xs text-slate-400">Create or join a group to start splitting expenses.</p>
                </div>
              ) : (
                activeGroups.map((group: any) => {
                  const displayCode = group.inviteCode || group._id.slice(-6).toUpperCase();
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
                      className="p-4 rounded-3xl bg-white hover:border-slate-300 transition-all cursor-pointer space-y-3"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="w-11 h-11 shrink-0 rounded-full bg-slate-100 text-slate-700 font-bold flex items-center justify-center text-[17px]">
                            {group.name.trim().charAt(0).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <h4 className="truncate font-bold text-slate-900 text-[17px]">{group.name}</h4>
                            <p className="text-[13px] text-slate-500">{groupCurrency}</p>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <div className="text-right">
                            <p
                              className={`text-[17px] font-mono font-bold ${
                                netGroup > 0
                                  ? 'text-emerald-600'
                                  : netGroup < 0
                                  ? 'text-rose-600'
                                  : 'text-slate-400'
                              }`}
                            >
                              {formatCurrency(Math.abs(netGroup), groupCurrency)}
                            </p>
                            <p className="text-[11px] text-slate-400 font-medium">
                              {netGroup > 0 ? 'you get back' : netGroup < 0 ? 'you owe' : 'settled'}
                            </p>
                          </div>
                          <ChevronRight className="w-5 h-5 text-slate-300" />
                        </div>
                      </div>

                      <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                        <span className="text-[13px] text-slate-600">
                          Code <span className="font-bold text-slate-900 select-all">{displayCode}</span>
                        </span>
                        <button
                          type="button"
                          onClick={(e) => handleCopyInviteLink(e, displayCode)}
                          className="flex items-center gap-1.5 text-[13px] font-semibold text-emerald-700 hover:text-emerald-800 py-1 cursor-pointer"
                        >
                          {copiedCode === displayCode ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Link copied</span>
                            </>
                          ) : (
                            <>
                              <Share2 className="w-3.5 h-3.5" />
                              <span>Copy invite link</span>
                            </>
                          )}
                        </button>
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
                    className="flex items-center justify-between w-full text-[14px] font-semibold text-slate-600 px-1 cursor-pointer hover:text-slate-600"
                  >
                    <span className="flex items-center gap-1.5">
                      <Archive className="w-3.5 h-3.5" />
                      Archived groups ({archivedGroups.length})
                    </span>
                    <span>{showArchived ? 'Hide' : 'Show'}</span>
                  </button>

                  {showArchived &&
                    archivedGroups.map((group: any) => (
                      <div
                        key={group._id}
                        onClick={() => setSelectedGroupId(group._id)}
                        className="p-3.5 rounded-2xl border border-slate-300 text-slate-500 flex items-center justify-between cursor-pointer hover:bg-slate-100"
                      >
                        <div className="flex items-center gap-2.5">
                          <Archive className="w-4 h-4 text-slate-400" />
                          <span className="text-xs font-bold text-slate-700">{group.name}</span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => handleUnarchive(e, group._id)}
                          className="flex items-center gap-1 text-[11px] font-bold text-emerald-600 hover:bg-emerald-50 px-2 py-1 rounded-lg transition-colors cursor-pointer"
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