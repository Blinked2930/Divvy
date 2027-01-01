// Divvy/src/components/GroupDetailView.tsx
import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { NotificationsButton } from './Notifications';
import { useAppUser, useGroupDetails, useLedger, useOnlineMutation } from '../offline/OfflineProvider';
import { PendingBadge, SyncStatus } from '../offline/SyncStatus';
import { api } from '../../convex/_generated/api';
import { Id } from '../../convex/_generated/dataModel';
import {
  ArrowLeft,
  Plus,
  Receipt,
  UserPlus,
  Scale,
  Share2,
  Check,
  PieChart,
  Wallet,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Settings2,
  Users,
  Handshake,
  Trash2,
  Crown,
} from 'lucide-react';
import { AddExpenseModal } from './AddExpenseModal';
import { AddMemberModal } from './AddMemberModal';
import { ConfirmDialog } from './ConfirmDialog';
import { SettleDebtModal } from './SettleDebtModal';
import { GroupSettingsModal } from './GroupSettingsModal';
import {
  simplifyDebts,
  calculateDirectPairwiseDebts,
  buildMemberMathLedgers,
} from '../utils/debtCalculator';
import { fetchExchangeRate, formatCurrency, EXCHANGE_RATES } from '../utils/currencies';

interface GroupDetailViewProps {
  groupId: Id<'groups'>;
  onBack: () => void;
  /** Open straight into the add-expense form. */
  startWithExpense?: boolean;
}

type GroupTab = 'transactions' | 'balances';

type GroupTransactionItem =
  | { kind: 'expense'; data: any; timestamp: number }
  | { kind: 'settlement'; data: any; timestamp: number };

function isMemberClaimed(m: any): boolean {
  if (typeof m?.isClaimed === 'boolean') return m.isClaimed;
  if (typeof m?.claimed === 'boolean') return m.claimed;
  return (
    typeof m?.userId === 'string' &&
    m.userId.trim().length > 0 &&
    m.userId !== 'anonymous'
  );
}

const STORAGE_GROUP_TAB_KEY = 'divvy:groupTab';

export const GroupDetailView: React.FC<GroupDetailViewProps> = ({
  groupId,
  onBack,
  startWithExpense = false,
}) => {
  const details = useGroupDetails(groupId);
  const ledger = useLedger();
  const claimMemberMutation = useOnlineMutation(api.groups.claimMember);

  const clerkUserId = useAppUser().id;

  const [activeTab, setActiveTab] = useState<GroupTab>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_GROUP_TAB_KEY);
      if (saved === 'transactions' || saved === 'balances') return saved;
    } catch {
      // ignore
    }
    return 'transactions';
  });
  const [showAddExpense, setShowAddExpense] = useState(startWithExpense);
  const [showAddMember, setShowAddMember] = useState(false);
  const [showSettle, setShowSettle] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [showDebtTransfersBreakdown, setShowDebtTransfersBreakdown] = useState(false);
  const [expandedPairKey, setExpandedPairKey] = useState<string | null>(null);
  const [claimingMemberId, setClaimingMemberId] = useState<string | null>(null);
  const [settlementToDelete, setSettlementToDelete] = useState<any | null>(null);
  const [copied, setCopied] = useState(false);

  const [editingExpense, setEditingExpense] = useState<any | null>(null);
  const [editingSettlement, setEditingSettlement] = useState<any | null>(null);

  const [settleFrom, setSettleFrom] = useState<string | undefined>();
  const [settleTo, setSettleTo] = useState<string | undefined>();
  const [settleAmount, setSettleAmount] = useState<number | undefined>();

  const groupCurrency: string = details?.group?.currency ?? 'ALL';

  const [rate, setRate] = useState<number>(() => {
    const fallback = EXCHANGE_RATES[groupCurrency];
    return fallback ? 1 / fallback : 1;
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_GROUP_TAB_KEY, activeTab);
    } catch {
      // ignore
    }
  }, [activeTab]);

  useEffect(() => {
    if (details === null) {
      onBack();
    }
  }, [details, onBack]);

  useEffect(() => {
    let cancelled = false;
    if (groupCurrency === 'ALL') {
      setRate(1);
      return;
    }
    fetchExchangeRate('ALL', groupCurrency)
      .then((r) => {
        if (!cancelled && typeof r === 'number' && r > 0) {
          setRate(r);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [groupCurrency]);

  const convertALLFallback = useCallback(
    (amountALL: number): number => Math.round(amountALL * rate * 100) / 100,
    [rate]
  );

  const getExpenseGroupAmount = useCallback(
    (exp: any): number => {
      if (typeof exp.amountInGroupCurrency === 'number') return exp.amountInGroupCurrency;
      if (exp.currency === groupCurrency) return exp.amount;
      return convertALLFallback(exp.amountInALL);
    },
    [groupCurrency, convertALLFallback]
  );

  const getSplitGroupAmount = useCallback(
    (split: any, exp: any): number => {
      if (typeof split.amountGroup === 'number') return split.amountGroup;
      if (exp.currency === groupCurrency && exp.amountInALL > 0) {
        return Math.round(((split.amountALL / exp.amountInALL) * exp.amount) * 100) / 100;
      }
      return convertALLFallback(split.amountALL);
    },
    [groupCurrency, convertALLFallback]
  );

  const getPayerGroupAmount = useCallback(
    (payer: any, exp: any): number => {
      if (typeof payer.amountGroup === 'number') return payer.amountGroup;
      if (exp.currency === groupCurrency && exp.amountInALL > 0) {
        return Math.round(((payer.amountALL / exp.amountInALL) * exp.amount) * 100) / 100;
      }
      return convertALLFallback(payer.amountALL);
    },
    [groupCurrency, convertALLFallback]
  );

  const getSettlementGroupAmount = useCallback(
    (set: any): number => {
      if (typeof set.amountInGroupCurrency === 'number') return set.amountInGroupCurrency;
      if (set.currency === groupCurrency && typeof set.amount === 'number') return set.amount;
      return convertALLFallback(set.amountALL);
    },
    [groupCurrency, convertALLFallback]
  );

  const fmtGroup = useCallback(
    (amountGroup: number, showSign = false): string => {
      return formatCurrency(Math.round(amountGroup * 100) / 100, groupCurrency, showSign);
    },
    [groupCurrency]
  );

  const balancesInGroup = useMemo(() => {
    const map = new Map<string, number>();
    if (!details) return map;

    for (const m of details.members) {
      map.set(m._id, 0);
    }

    for (const exp of details.expenses) {
      const expTotal = getExpenseGroupAmount(exp);
      if (Array.isArray(exp.payers) && exp.payers.length > 0) {
        for (const p of exp.payers) {
          const pAmt = getPayerGroupAmount(p, exp);
          map.set(p.memberId, (map.get(p.memberId) ?? 0) + pAmt);
        }
      } else {
        map.set(exp.paidByMemberId, (map.get(exp.paidByMemberId) ?? 0) + expTotal);
      }
      for (const split of exp.splits) {
        const share = getSplitGroupAmount(split, exp);
        map.set(split.memberId, (map.get(split.memberId) ?? 0) - share);
      }
    }

    for (const set of details.settlements || []) {
      const setAmt = getSettlementGroupAmount(set);
      map.set(set.fromMemberId, (map.get(set.fromMemberId) ?? 0) + setAmt);
      map.set(set.toMemberId, (map.get(set.toMemberId) ?? 0) - setAmt);
    }

    for (const [id, val] of map.entries()) {
      map.set(id, Math.round(val * 100) / 100);
    }

    return map;
  }, [details, getExpenseGroupAmount, getPayerGroupAmount, getSplitGroupAmount, getSettlementGroupAmount]);

  const directPairwiseDebts = useMemo(() => {
    if (!details) return [];
    return calculateDirectPairwiseDebts(
      details.members,
      details.expenses || [],
      details.settlements || [],
      getSplitGroupAmount,
      getSettlementGroupAmount,
      getPayerGroupAmount
    );
  }, [details, getSplitGroupAmount, getSettlementGroupAmount, getPayerGroupAmount]);

  const simplifiedDebts = useMemo(() => {
    if (!details) return [];
    return simplifyDebts(details.members, balancesInGroup);
  }, [details, balancesInGroup]);

  const memberMathLedgers = useMemo(() => {
    if (!details) return [];
    return buildMemberMathLedgers(
      details.members,
      details.expenses || [],
      details.settlements || [],
      getExpenseGroupAmount,
      getSplitGroupAmount,
      getSettlementGroupAmount,
      getPayerGroupAmount
    );
  }, [details, getExpenseGroupAmount, getSplitGroupAmount, getSettlementGroupAmount, getPayerGroupAmount]);

  const memberSpending = useMemo(() => {
    const map = new Map<string, number>();
    if (!details) return map;
    details.members.forEach((m: { _id: string }) => map.set(m._id, 0));
    details.expenses.forEach((exp: any) => {
      if (Array.isArray(exp.payers) && exp.payers.length > 0) {
        exp.payers.forEach((p: any) => {
          const cur = map.get(p.memberId) ?? 0;
          map.set(p.memberId, cur + getPayerGroupAmount(p, exp));
        });
      } else {
        const current = map.get(exp.paidByMemberId) ?? 0;
        map.set(exp.paidByMemberId, current + getExpenseGroupAmount(exp));
      }
    });
    return map;
  }, [details, getExpenseGroupAmount, getPayerGroupAmount]);

  const categoryTotals = useMemo(() => {
    if (!details) return [];
    const totals: Record<string, number> = {};
    let totalSpent = 0;
    details.expenses.forEach((exp: any) => {
      const cat = exp.category?.trim() || 'General';
      const amt = getExpenseGroupAmount(exp);
      totals[cat] = (totals[cat] || 0) + amt;
      totalSpent += amt;
    });
    return Object.entries(totals)
      .map(([category, amount]) => ({
        category,
        amount,
        percentage: totalSpent > 0 ? Math.round((amount / totalSpent) * 100) : 0,
      }))
      .sort((a, b) => b.amount - a.amount);
  }, [details, getExpenseGroupAmount]);

  const totalGroupSpent = useMemo(() => {
    if (!details) return 0;
    return details.expenses.reduce((sum: number, exp: any) => sum + getExpenseGroupAmount(exp), 0);
  }, [details, getExpenseGroupAmount]);

  const mergedTransactions = useMemo<GroupTransactionItem[]>(() => {
    if (!details) return [];
    const expItems: GroupTransactionItem[] = (details.expenses || []).map((exp: any) => ({
      kind: 'expense',
      data: exp,
      timestamp: exp.timestamp ?? exp.createdAt ?? 0,
    }));
    const setItems: GroupTransactionItem[] = (details.settlements || []).map((set: any) => ({
      kind: 'settlement',
      data: set,
      timestamp: set.timestamp ?? set.createdAt ?? 0,
    }));
    return [...expItems, ...setItems].sort((a, b) => b.timestamp - a.timestamp);
  }, [details]);

  if (!details) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-slate-400 font-medium text-sm">
        {navigator.onLine ? 'Loading group...' : "This group hasn't been saved on this phone yet."}
      </div>
    );
  }

  const { group, members } = details;

  const allowedCurrencies: string[] = (group as any).allowedCurrencies ?? ['ALL', 'EUR', 'USD'];
  const groupStatus: string = (group as any).status ?? 'active';
  const isArchived = groupStatus === 'archived';
  const isOwner = clerkUserId != null && (group as any).createdBy === clerkUserId;

  const currentUserAlreadyClaimedInGroup =
    clerkUserId != null &&
    members.some((m: any) => isMemberClaimed(m) && m.userId === clerkUserId);

  const handleInvite = async () => {
    const code = (group as any).inviteCode || group._id.slice(-6).toUpperCase();
    const url = `${window.location.origin}?join=${code}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: `Join ${group.name} on Divvy`, url });
        return;
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') return; // closed the share sheet
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Could not copy the invite link:', err);
    }
  };

  const selfMember = members.find((m: any) => clerkUserId != null && m.userId === clerkUserId);
  const myNet = selfMember ? balancesInGroup.get(selfMember._id) ?? 0 : 0;
  const myPayments = selfMember
    ? simplifiedDebts.filter(
        (d) => d.fromMemberId === selfMember._id || d.toMemberId === selfMember._id
      )
    : [];
  const otherPayments = simplifiedDebts.filter((d) => !myPayments.includes(d));
  const membersYouFirst = [...members].sort(
    (a: any, b: any) => Number(b._id === selfMember?._id) - Number(a._id === selfMember?._id)
  );

  const transactionDays: { label: string; entries: GroupTransactionItem[] }[] = [];
  for (const entry of mergedTransactions) {
    const label = new Date(entry.timestamp).toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    const lastDay = transactionDays[transactionDays.length - 1];
    if (lastDay?.label === label) lastDay.entries.push(entry);
    else transactionDays.push({ label, entries: [entry] });
  }

  const handleQuickSettle = (fromId: string, toId: string, amountGroup: number) => {
    setEditingSettlement(null);
    setSettleFrom(fromId);
    setSettleTo(toId);
    setSettleAmount(amountGroup);
    setShowSettle(true);
  };

  /** One debt, said once: who owes whom, how much, and the way to clear it. */
  const renderPayment = (debt: (typeof simplifiedDebts)[number]) => {
    const youOwe = debt.fromMemberId === selfMember?._id;
    const owedToYou = debt.toMemberId === selfMember?._id;
    return (
      <div
        key={`${debt.fromMemberId}-${debt.toMemberId}`}
        className="py-3 last:pb-0 flex items-center justify-between gap-3"
      >
        <div className="min-w-0">
          <p className="text-sm text-slate-500 break-words">
            <span className="font-bold text-slate-900">{youOwe ? 'You' : debt.fromName}</span>{' '}
            {youOwe ? 'owe' : 'owes'}{' '}
            <span className="font-bold text-slate-900">{owedToYou ? 'you' : debt.toName}</span>
          </p>
          <p
            className={`font-mono font-bold text-lg ${
              owedToYou ? 'text-emerald-600' : youOwe ? 'text-rose-600' : 'text-slate-700'
            }`}
          >
            {fmtGroup(debt.amountALL)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => handleQuickSettle(debt.fromMemberId, debt.toMemberId, debt.amountALL)}
          className="px-3 py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 font-bold text-xs cursor-pointer transition-colors shrink-0"
        >
          {owedToYou ? 'Mark received' : 'Mark paid'}
        </button>
      </div>
    );
  };

  /** Starts from a payment that is actually due: yours if you have one. */
  const handleOpenSettle = () => {
    const due = myPayments[0] ?? simplifiedDebts[0];
    if (due) {
      handleQuickSettle(due.fromMemberId, due.toMemberId, due.amountALL);
      return;
    }
    setEditingSettlement(null);
    setSettleFrom(undefined);
    setSettleTo(undefined);
    setSettleAmount(undefined);
    setShowSettle(true);
  };

  const handleConfirmDeleteSettlement = () => {
    if (!settlementToDelete) return;
    const settlementId = settlementToDelete._id;
    setSettlementToDelete(null);
    try {
      ledger.deleteSettlement(groupId, settlementId);
    } catch (err) {
      console.error('Failed to delete settlement:', err);
    }
  };

  const handleClaimMember = async (memberId: Id<'groupMembers'>) => {
    setClaimingMemberId(memberId);
    try {
      await claimMemberMutation({ groupId, memberId });
    } catch (err) {
      console.error('Failed to claim member:', err);
    } finally {
      setClaimingMemberId(null);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-32 font-sans">
      <header
        className="w-full sticky top-0 z-20 border-b border-slate-200 bg-white/80 backdrop-blur-md"
        style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}
      >
        <div className="max-w-md mx-auto pb-3 px-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            className="p-2 -ml-2 rounded-xl text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="text-center min-w-0 flex-1">
            <h2 className="font-bold text-slate-900 text-base truncate">{group.name}</h2>
            <p className="text-[10px] text-slate-400 font-medium">
              {members.length} member{members.length === 1 ? '' : 's'} · {group.currency}
              {isArchived && ' · Archived'}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <NotificationsButton />
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="p-2 rounded-xl text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
              title="Group settings"
            >
              <Settings2 className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={handleInvite}
              className="p-2 -mr-2 rounded-xl text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
              title="Share invite link"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Share2 className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-md mx-auto px-4 pt-4 space-y-4">
        <SyncStatus />
        <div className="p-1 rounded-2xl bg-slate-200/80 grid grid-cols-2 text-xs font-bold">
          <button
            type="button"
            onClick={() => setActiveTab('transactions')}
            className={`py-2 rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              activeTab === 'transactions'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            <Receipt className="w-3.5 h-3.5 text-emerald-600" />
            <span>Transactions ({mergedTransactions.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('balances')}
            className={`py-2 rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              activeTab === 'balances'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            <Users className="w-3.5 h-3.5 text-indigo-600" />
            <span>Balances</span>
          </button>
        </div>

        {activeTab === 'transactions' && (
          <>
            {selfMember && (
              <button
                type="button"
                onClick={() => setActiveTab('balances')}
                className="w-full p-4 rounded-3xl bg-white border border-slate-200 shadow-sm hover:border-slate-300 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
              >
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  {myNet > 0 ? 'You get back' : myNet < 0 ? 'You owe' : 'Your balance'}
                </span>
                <span className="flex items-center gap-1.5">
                  <span
                    className={`text-xl font-black font-mono ${
                      myNet > 0 ? 'text-emerald-600' : myNet < 0 ? 'text-rose-600' : 'text-slate-500'
                    }`}
                  >
                    {myNet === 0 ? 'Settled up' : fmtGroup(Math.abs(myNet))}
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </span>
              </button>
            )}

            <div className="p-4 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="p-2 rounded-xl bg-slate-100 text-slate-700 shrink-0">
                    <Wallet className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                      Total Group Volume
                    </p>
                    <p className="text-base font-black text-slate-900 font-mono truncate">
                      {fmtGroup(totalGroupSpent)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowBreakdown(!showBreakdown)}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-100 cursor-pointer transition-colors shrink-0"
                >
                  <PieChart className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Breakdown</span>
                  {showBreakdown ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              {showBreakdown && (
                <div className="pt-3 border-t border-slate-100 space-y-4 animate-in fade-in">
                  <div className="space-y-2">
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                      Categories
                    </p>
                    {categoryTotals.length === 0 ? (
                      <p className="text-xs text-slate-400 italic">No categorized expenses yet.</p>
                    ) : (
                      categoryTotals.map((cat) => (
                        <div key={cat.category} className="space-y-1">
                          <div className="flex justify-between text-xs font-semibold gap-2">
                            <span className="text-slate-700 truncate">{cat.category}</span>
                            <span className="font-mono text-slate-900 shrink-0">
                              {fmtGroup(cat.amount)} ({cat.percentage}%)
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                              style={{ width: `${cat.percentage}%` }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="space-y-2 pt-2 border-t border-slate-100">
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                      Total Paid Out Of Pocket
                    </p>
                    {members.map((m: { _id: string; name: string }) => {
                      const paidOut = memberSpending.get(m._id) ?? 0;
                      return (
                        <div key={m._id} className="flex items-center justify-between text-xs py-0.5 gap-2">
                          <span className="font-semibold text-slate-700 truncate">{m.name}</span>
                          <span className="font-mono font-bold text-slate-900 shrink-0">
                            {fmtGroup(paidOut)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2">
              {mergedTransactions.length === 0 ? (
                <div className="p-8 rounded-3xl bg-white border border-slate-200 text-center space-y-2">
                  <Receipt className="w-6 h-6 text-slate-300 mx-auto" />
                  <p className="text-xs text-slate-400">
                    No expenses yet. Add the first one below, or invite the others.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleInvite()}
                    className="mt-1 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold hover:bg-emerald-100 cursor-pointer transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    {copied ? 'Link copied' : 'Share invite link'}
                  </button>
                </div>
              ) : (
                transactionDays.map((day) => (
                  <div key={`${day.label}-${day.entries[0].data._id}`} className="space-y-2 pt-1">
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
                      {day.label}
                    </h3>
                    {day.entries.map((entry) => {
                  if (entry.kind === 'settlement') {
                    const set = entry.data;
                    const fromName =
                      members.find((m: any) => m._id === set.fromMemberId)?.name || 'Someone';
                    const toName =
                      members.find((m: any) => m._id === set.toMemberId)?.name || 'Someone';
                    const nativeAmount = typeof set.amount === 'number' ? set.amount : set.amountALL;
                    const isSameCurrency = set.currency === group.currency;
                    const setGroupAmt = getSettlementGroupAmount(set);

                    return (
                      <div
                        key={set._id}
                        onClick={() => {
                          setEditingSettlement(set);
                          setShowSettle(true);
                        }}
                        className="p-4 rounded-3xl bg-emerald-50/50 border border-emerald-200/80 hover:border-emerald-300 shadow-sm space-y-2 cursor-pointer transition-all"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                              <Handshake className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <h4 className="font-bold text-slate-900 text-sm truncate">
                                  {fromName} paid {toName}
                                </h4>
                              </div>
                              <p className="text-[10px] text-slate-500 font-medium">
                                Via {set.paidWith || 'Card'}
                              </p>
                              {set.pending && <PendingBadge />}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <div className="text-right">
                              <div className="font-mono font-bold text-emerald-700 text-sm">
                                {formatCurrency(nativeAmount, set.currency)}
                              </div>
                              {!isSameCurrency && (
                                <div className="font-mono text-[10px] text-slate-400">
                                  ≈ {fmtGroup(setGroupAmt)}
                                </div>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSettlementToDelete(set);
                              }}
                              className="p-1.5 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                              title="Delete settlement"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  const exp = entry.data;
                  const isSameCurrency = exp.currency === group.currency;
                  const paidByMember =
                    Array.isArray(exp.payers) && exp.payers.length > 1
                      ? exp.payers
                          .filter((p: any) => p.amountALL > 0)
                          .map((p: any) => members.find((m: any) => m._id === p.memberId)?.name || 'Someone')
                          .join(' & ')
                      : members.find((m: any) => m._id === exp.paidByMemberId)?.name || 'Someone';
                  const expGroupAmt = getExpenseGroupAmount(exp);
                  return (
                    <div
                      key={exp._id}
                      onClick={() => {
                        setEditingExpense(exp);
                        setShowAddExpense(true);
                      }}
                      className="p-4 rounded-3xl bg-white border border-slate-200 hover:border-slate-300 shadow-sm space-y-2 cursor-pointer transition-all"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <h4 className="font-bold text-slate-900 text-sm truncate">{exp.title}</h4>
                          <p className="text-[10px] text-slate-400 font-medium">
                            Paid by {paidByMember}
                          </p>
                          {exp.pending && <PendingBadge />}
                          {exp.category && (
                            <span className="inline-block align-top mt-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 text-[10px] font-semibold">
                              {exp.category}
                            </span>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-mono font-bold text-slate-900 text-sm">
                            {formatCurrency(exp.amount, exp.currency)}
                          </div>
                          {!isSameCurrency && (
                            <div className="font-mono text-[10px] text-slate-400">
                              ≈ {fmtGroup(expGroupAmt)}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                    })}
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {activeTab === 'balances' && (
          <div className="space-y-3">
            {simplifiedDebts.length === 0 ? (
              <div className="p-6 rounded-3xl bg-white border border-slate-200 shadow-sm flex flex-col items-center gap-2 text-center">
                <span className="p-2.5 rounded-2xl bg-emerald-50 text-emerald-600">
                  <Check className="w-5 h-5" />
                </span>
                <p className="text-sm font-bold text-slate-900">Everyone is settled up</p>
              </div>
            ) : (
              <>
                {selfMember && (
                  <div className="p-4 rounded-3xl bg-white border border-slate-200 shadow-sm">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">You</h3>
                    {myPayments.length === 0 ? (
                      <p className="pt-3 text-sm font-semibold text-slate-700">You&apos;re all settled up</p>
                    ) : (
                      <div className="divide-y divide-slate-100">{myPayments.map(renderPayment)}</div>
                    )}
                  </div>
                )}
                {otherPayments.length > 0 && (
                  <div className="p-4 rounded-3xl bg-white border border-slate-200 shadow-sm">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      {selfMember ? 'Between others' : 'Who owes what'}
                    </h3>
                    <div className="divide-y divide-slate-100">{otherPayments.map(renderPayment)}</div>
                  </div>
                )}
              </>
            )}

            <div className="p-4 rounded-3xl bg-white border border-slate-200 shadow-sm">
              <h3 className="pb-3 text-xs font-bold uppercase tracking-wider text-slate-500">Members</h3>
              <div className="flex flex-wrap gap-2">
                {membersYouFirst.map((m: any) => {
                  const claimed = isMemberClaimed(m);
                  return (
                    <div
                      key={m._id}
                      className={`max-w-full flex items-center gap-1.5 px-3 py-2 rounded-2xl border text-xs ${
                        claimed ? 'bg-slate-50 border-slate-200' : 'bg-amber-50 border-amber-200'
                      }`}
                    >
                      <span className="font-bold text-slate-900 truncate">{m.name}</span>
                      {m._id === selfMember?._id && <span className="text-slate-500 shrink-0">(you)</span>}
                      {claimed && m.userId != null && m.userId === (group as any).createdBy && (
                        <Crown className="w-3.5 h-3.5 text-indigo-500 shrink-0" aria-label="Group owner" />
                      )}
                      {!claimed && (
                        <span className="text-[10px] font-semibold text-amber-700 shrink-0">
                          Hasn&apos;t joined yet
                        </span>
                      )}
                      {!claimed && clerkUserId && !currentUserAlreadyClaimedInGroup && (
                        <button
                          type="button"
                          disabled={claimingMemberId === m._id}
                          onClick={() => handleClaimMember(m._id)}
                          className="px-2.5 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-[11px] font-bold cursor-pointer transition-colors disabled:opacity-50 shrink-0"
                        >
                          {claimingMemberId === m._id ? 'Claiming…' : "That's me"}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {mergedTransactions.length > 0 && (
              <button
                type="button"
                onClick={() => setShowDebtTransfersBreakdown((v) => !v)}
                aria-expanded={showDebtTransfersBreakdown}
                className="w-full py-2 flex items-center justify-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer transition-colors"
              >
                How this was worked out
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${showDebtTransfersBreakdown ? 'rotate-180' : ''}`}
                />
              </button>
            )}

            {showDebtTransfersBreakdown && (
              <div className="p-4 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-4 animate-in fade-in">
                <div className="space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Between each pair, before combining
                  </h4>
                  {directPairwiseDebts.length === 0 ? (
                    <p className="text-xs text-slate-400 italic">No direct pairwise balances.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {directPairwiseDebts.map((pair) => {
                        const pairKey = `${pair.fromMemberId}->${pair.toMemberId}`;
                        const isPairExpanded = expandedPairKey === pairKey;
                        return (
                          <div
                            key={pairKey}
                            className="rounded-2xl bg-slate-50 border border-slate-100 overflow-hidden"
                          >
                            <button
                              type="button"
                              onClick={() => setExpandedPairKey(isPairExpanded ? null : pairKey)}
                              className="w-full flex items-center justify-between px-3 py-2.5 text-xs gap-2 hover:bg-slate-100/70 transition-colors cursor-pointer"
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-bold text-rose-700 truncate">{pair.fromName}</span>
                                <span className="text-slate-400">owes</span>
                                <span className="font-bold text-emerald-700 truncate">
                                  {pair.toName}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="font-mono font-bold text-slate-800">
                                  {fmtGroup(pair.amount)}
                                </span>
                                {pair.items && pair.items.length > 0 && (
                                  <ChevronDown
                                    className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                                      isPairExpanded ? 'rotate-180' : ''
                                    }`}
                                  />
                                )}
                              </div>
                            </button>
                            {isPairExpanded && pair.items && pair.items.length > 0 && (
                              <div className="px-3 pb-2.5 pt-1.5 border-t border-slate-200/60 space-y-1 bg-white/70">
                                {pair.items.map((ev) => (
                                  <div
                                    key={ev.id}
                                    className="flex items-center justify-between text-[11px] gap-2"
                                  >
                                    <span className="text-slate-600 truncate">
                                      {ev.label}
                                      {ev.date ? ` · ${new Date(ev.date).toLocaleDateString()}` : ''}
                                    </span>
                                    <span
                                      className={`font-mono font-semibold shrink-0 ${
                                        ev.delta >= 0 ? 'text-rose-700' : 'text-emerald-700'
                                      }`}
                                    >
                                      {ev.delta >= 0 ? '+' : '−'}
                                      {fmtGroup(Math.abs(ev.delta))}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="space-y-2 pt-3 border-t border-slate-100">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    How each balance adds up
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Adding each member&apos;s entries below equals their exact net balance (+ = owed to them, - = they owe).
                  </p>
                  <div className="space-y-2">
                    {memberMathLedgers.map((ledger) => (
                      <div
                        key={ledger.memberId}
                        className="p-3 rounded-2xl bg-slate-50 border border-slate-100 space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between font-bold">
                          <span className="text-slate-900">{ledger.name}</span>
                          <span
                            className={`font-mono ${
                              ledger.netBalance > 0
                                ? 'text-emerald-600'
                                : ledger.netBalance < 0
                                  ? 'text-rose-600'
                                  : 'text-slate-500'
                            }`}
                          >
                            Net: {formatCurrency(ledger.netBalance, group.currency, true)}
                          </span>
                        </div>
                        {ledger.items.length === 0 ? (
                          <p className="text-[11px] text-slate-400 italic">No balance entries</p>
                        ) : (
                          <div className="space-y-1 pt-1 border-t border-slate-200/60">
                            {ledger.items.map((item) => (
                              <div
                                key={item.id}
                                className="flex items-center justify-between text-[11px] gap-2"
                              >
                                <span className="text-slate-600 truncate">{item.label}</span>
                                <span
                                  className={`font-mono font-semibold shrink-0 ${
                                    item.delta >= 0 ? 'text-emerald-700' : 'text-rose-700'
                                  }`}
                                >
                                  {formatCurrency(item.delta, group.currency, true)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      <div
        className="fixed inset-x-0 z-20 mx-auto max-w-md px-4 pointer-events-none"
        style={{ bottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
      >
        <div className="pointer-events-auto flex gap-1.5 p-1.5 rounded-3xl border border-slate-200 bg-white/90 backdrop-blur-xl shadow-lg shadow-slate-200/50">
          <button
            type="button"
            onClick={() => {
              setEditingExpense(null);
              setShowAddExpense(true);
            }}
            className="flex-[2] h-12 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add expense
          </button>
          <button
            type="button"
            onClick={handleOpenSettle}
            className="flex-1 h-12 rounded-2xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 font-bold text-sm transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Scale className="w-4 h-4 text-emerald-600" />
            Settle
          </button>
          <button
            type="button"
            aria-label="Add a person"
            title="Add a person"
            onClick={() => setShowAddMember(true)}
            className="w-12 h-12 shrink-0 rounded-2xl bg-slate-50 hover:bg-slate-100 border border-slate-200 transition-colors flex items-center justify-center cursor-pointer"
          >
            <UserPlus className="w-4 h-4 text-emerald-600" />
          </button>
        </div>
      </div>

      <ConfirmDialog
        isOpen={settlementToDelete !== null}
        title="Delete this payment?"
        message="The debt it settled will be owed again."
        confirmLabel="Delete"
        onConfirm={handleConfirmDeleteSettlement}
        onCancel={() => setSettlementToDelete(null)}
      />

      <AddExpenseModal
        isOpen={showAddExpense}
        onClose={() => {
          setShowAddExpense(false);
          setEditingExpense(null);
        }}
        groupId={groupId}
        groupCurrency={group.currency}
        allowedCurrencies={allowedCurrencies}
        members={members}
        initialExpense={editingExpense}
      />
      <AddMemberModal
        isOpen={showAddMember}
        onClose={() => setShowAddMember(false)}
        groupId={groupId}
        members={members}
        groupOwnerId={(group as any).createdBy}
      />
      <SettleDebtModal
        isOpen={showSettle}
        onClose={() => {
          setShowSettle(false);
          setEditingSettlement(null);
        }}
        groupId={groupId}
        groupCurrency={group.currency}
        allowedCurrencies={allowedCurrencies}
        members={members}
        initialFromMemberId={settleFrom}
        initialToMemberId={settleTo}
        initialAmount={settleAmount}
        initialSettlement={editingSettlement}
      />
      <GroupSettingsModal
        isOpen={showSettings}
        onClose={() => setShowSettings(false)}
        groupId={groupId}
        currentName={group.name}
        currentCurrency={group.currency}
        currentAllowedCurrencies={allowedCurrencies}
        isOwner={isOwner}
        isArchived={isArchived}
        onDeleted={onBack}
      />
    </div>
  );
};