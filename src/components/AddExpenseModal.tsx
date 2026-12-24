// src/components/AddExpenseModal.tsx
import React, { useState, useEffect, useMemo } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useUser } from '@clerk/clerk-react';
import { api } from '../../convex/_generated/api';
import { Id } from '../../convex/_generated/dataModel';
import {
  X,
  Receipt,
  Check,
  Calculator,
  PieChart,
  Users,
  AlertCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Trash2,
  CreditCard,
  Banknote,
  Calendar,
  Utensils,
} from 'lucide-react';
import { fetchExchangeRate, formatCurrency } from '../utils/currencies';
import { allocateByShares, reconstructSharesFromAmounts } from '../utils/splitMath';
import { ConfirmDialog } from './ConfirmDialog';

interface Member {
  _id: Id<'groupMembers'>;
  name: string;
  userId?: string;
}

interface AddExpenseModalProps {
  isOpen: boolean;
  onClose: () => void;
  groupId: Id<'groups'>;
  groupCurrency: string;
  allowedCurrencies?: string[];
  members: Member[];
  initialExpense?: any;
}

export type FundingBucket = 'travel' | 'savings' | 'investments' | 'sharing';

export const FUNDING_BUCKETS: ReadonlyArray<{ id: FundingBucket; label: string }> = [
  { id: 'travel', label: 'Travel / Dream' },
  { id: 'savings', label: 'Savings' },
  { id: 'investments', label: 'Investments' },
  { id: 'sharing', label: 'Sharing' },
];

interface PulseAccount {
  id: string;
  name: string;
  currency: string;
}

type SplitMode = 'equal' | 'exact' | 'shares';

export const DIVVY_CATEGORIES = [
  'Groceries',
  'Eating Out',
  'Housing & Bills',
  'Transport',
  'Shopping',
  'Personal',
  'Health & Wellness',
  'Social & Fun',
  'Other',
] as const;

/**
 * Buckets used to be offered as categories too. Older expenses, and ones logged
 * in Pulse, still carry these names, and Pulse reads the bucket from them.
 */
const BUCKET_CATEGORIES: Readonly<Record<string, FundingBucket>> = {
  Travel: 'travel',
  Savings: 'savings',
  Investments: 'investments',
  Sharing: 'sharing',
};

const FOOD_TYPES = ['Grocery', 'Ready Meal', 'Snack', 'Beverage'] as const;
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

function getVendorOptionsForCategory(category: string): string[] {
  if (category === 'Groceries') return ['Pazar', 'Supermarket', 'Bakery', 'Other'];
  if (category === 'Eating Out') return ['Café', 'Restaurant', 'Bakery', 'Other'];
  return [];
}

function normalizeDivvyCategory(raw?: string): string {
  if (!raw) return 'Other';
  const trimmed = raw.trim();
  const exact = [...DIVVY_CATEGORIES, ...Object.keys(BUCKET_CATEGORIES)].find((c) => c.toLowerCase() === trimmed.toLowerCase());
  if (exact) return exact;
  const s = trimmed.toLowerCase();
  if (s.includes('grocer')) return 'Groceries';
  if (s.includes('food') || s.includes('dining') || s.includes('eating')) return 'Eating Out';
  if (s.includes('housing') || s.includes('bill') || s.includes('utilit')) return 'Housing & Bills';
  if (s.includes('transport')) return 'Transport';
  if (s.includes('shop')) return 'Shopping';
  if (s.includes('personal')) return 'Personal';
  if (s.includes('health') || s.includes('wellness') || s.includes('gym')) return 'Health & Wellness';
  if (s.includes('social') || s.includes('fun') || s.includes('entertain')) return 'Social & Fun';
  if (s.includes('travel') || s.includes('accommod') || s.includes('hotel')) return 'Travel';
  if (s.includes('saving') || s.includes('reserve')) return 'Savings';
  if (s.includes('invest') || s.includes('stock') || s.includes('etf')) return 'Investments';
  if (s.includes('shar') || s.includes('gift') || s.includes('donat')) return 'Sharing';
  return 'Other';
}

function toLocalDateInputValue(ms: number): string {
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatDisplayDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function fromLocalDateInputValue(dateStr: string, referenceMs?: number): number {
  if (!dateStr) return referenceMs ?? Date.now();
  if (referenceMs && toLocalDateInputValue(referenceMs) === dateStr) {
    return referenceMs;
  }
  const now = Date.now();
  if (toLocalDateInputValue(now) === dateStr) {
    return now;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return referenceMs ?? now;
  return new Date(y, m - 1, d, 12, 0, 0).getTime();
}

export const AddExpenseModal: React.FC<AddExpenseModalProps> = ({
  isOpen,
  onClose,
  groupId,
  groupCurrency,
  allowedCurrencies = ['EUR', 'USD', 'ALL'],
  members,
  initialExpense,
}) => {
  const { user } = useUser();
  const addExpenseMutation = useMutation(
    (api as any).groups?.addExpense || (api as any).groups?.addGroupExpense
  );
  const updateExpenseMutation = useMutation((api as any).groups?.updateExpense);
  const deleteExpenseMutation = useMutation((api as any).groups?.deleteExpense);

  // The signed-in user's own Pulse auxiliary accounts, from their latest cycle.
  const pulseCycles = useQuery(api.budgetCycles.getRemoteBudgetCycles, isOpen ? {} : 'skip');
  const pulseAccounts = useMemo<PulseAccount[]>(() => {
    const latest = (pulseCycles ?? [])
      .filter((c) => !c.deleted)
      .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
    return latest?.customAccounts ?? [];
  }, [pulseCycles]);

  const memberIdsKey = members.map((m) => m._id).join('|');

  const [title, setTitle] = useState(initialExpense?.title || initialExpense?.description || '');
  const [amount, setAmount] = useState(initialExpense ? String(initialExpense.amount) : '');
  const [selectedCurrency, setSelectedCurrency] = useState<string>(
    initialExpense?.currency || groupCurrency
  );
  const [fxRateToGroup, setFxRateToGroup] = useState<string>('1');
  // Which currency each rate was loaded for. Saving waits until they match, since
  // the placeholder rates would record a wrong amount.
  const [fxRateFor, setFxRateFor] = useState<string | null>(null);
  const [groupRateFor, setGroupRateFor] = useState<string | null>(null);
  const [groupToALLRate, setGroupToALLRate] = useState<number>(groupCurrency === 'ALL' ? 1 : 100);
  const [category, setCategory] = useState(normalizeDivvyCategory(initialExpense?.category));
  const [expenseDate, setExpenseDate] = useState<string>(() =>
    toLocalDateInputValue(initialExpense?.timestamp ?? Date.now())
  );
  const [showDatePopover, setShowDatePopover] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState<Date>(() => {
    const base = new Date(initialExpense?.timestamp ?? Date.now());
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });

  const [paidByMemberId, setPaidByMemberId] = useState<string>(
    initialExpense?.paidByMemberId || members[0]?._id || ''
  );
  const [multiPayerMode, setMultiPayerMode] = useState<boolean>(
    Array.isArray(initialExpense?.payers) && initialExpense.payers.length > 1
  );
  const [payerAmounts, setPayerAmounts] = useState<Record<string, string>>({});
  const [paidWith, setPaidWith] = useState<'Card' | 'Cash'>(initialExpense?.paidWith || 'Card');
  const [fundingBucket, setFundingBucket] = useState<FundingBucket | undefined>(
    initialExpense?.fundingBucket
  );
  const [customAccountId, setCustomAccountId] = useState<string | undefined>(
    initialExpense?.customAccountId
  );
  const [showAdvancedDrawer, setShowAdvancedDrawer] = useState<boolean>(
    Boolean(
      initialExpense?.fundingBucket ||
        initialExpense?.customAccountId ||
        initialExpense?.syncToPulse === false
    )
  );
  const [syncToPulse, setSyncToPulse] = useState<boolean>(initialExpense?.syncToPulse !== false);

  const [showFoodAdvanced, setShowFoodAdvanced] = useState<boolean>(false);
  const [vendorType, setVendorType] = useState<string | undefined>(initialExpense?.vendorType);
  const [foodType, setFoodType] = useState<string | undefined>(initialExpense?.foodType);
  const [estimatedMeals, setEstimatedMeals] = useState<string>(
    initialExpense?.estimatedMeals ? String(initialExpense.estimatedMeals) : ''
  );

  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>(members.map((m) => m._id));
  const [splitMode, setSplitMode] = useState<SplitMode>(initialExpense?.splitType || 'equal');

  const [exactAmounts, setExactAmounts] = useState<Record<string, string>>({});
  const [sharesMap, setSharesMap] = useState<Record<string, number>>({});
  const [showCategoryPopover, setShowCategoryPopover] = useState(false);
  const [showPaidByPopover, setShowPaidByPopover] = useState(false);
  const [showCurrencyPopover, setShowCurrencyPopover] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const currencyChoices = useMemo(() => {
    const set = new Set<string>([groupCurrency, ...allowedCurrencies]);
    if (selectedCurrency) set.add(selectedCurrency);
    return Array.from(set);
  }, [groupCurrency, allowedCurrencies, selectedCurrency]);

  const selfMember = useMemo(() => {
    if (!user) return members[0];
    const byId = members.find((m) => m.userId && m.userId === user.id);
    if (byId) return byId;
    const explicitSelfExists = members.some((m) => m.userId && m.userId === user.id);
    if (explicitSelfExists) return undefined;
    const candidateNames = [user.fullName, user.firstName, user.username, 'You', 'Me']
      .filter((n): n is string => Boolean(n && n.trim()))
      .map((n) => n.trim().toLowerCase());
    return members.find((m) => candidateNames.includes(m.name.trim().toLowerCase()));
  }, [members, user]);

  const isPaidBySelf = useMemo(() => {
    if (multiPayerMode) {
      if (!selfMember) return false;
      return (parseFloat(payerAmounts[selfMember._id] || '0') || 0) > 0;
    }
    const payer = members.find((m) => m._id === paidByMemberId);
    if (!payer) return true;
    if (!user) return true;
    if (payer.userId && payer.userId === user.id) return true;
    const explicitSelfExists = members.some((m) => m.userId && m.userId === user.id);
    if (explicitSelfExists) return false;
    const candidateNames = [user.fullName, user.firstName, user.username, 'You', 'Me']
      .filter((n): n is string => Boolean(n && n.trim()))
      .map((n) => n.trim().toLowerCase());
    return candidateNames.includes(payer.name.trim().toLowerCase());
  }, [members, paidByMemberId, user, multiPayerMode, payerAmounts, selfMember]);

  useEffect(() => {
    if (!isOpen) return;

    const initialShares: Record<string, number> = {};
    const initialExacts: Record<string, string> = {};
    const initialPayerAmts: Record<string, string> = {};
    members.forEach((m) => {
      initialShares[m._id] = 1;
      initialExacts[m._id] = '';
      initialPayerAmts[m._id] = '';
    });

    if (initialExpense) {
      const expCurrency = initialExpense.currency || groupCurrency;
      const savedGroupTotal =
        initialExpense.amountInGroupCurrency ??
        (expCurrency === groupCurrency ? initialExpense.amount : undefined);
      const inferredGroupRate =
        initialExpense.fxRateToGroup ??
        (expCurrency === groupCurrency
          ? 1
          : initialExpense.amount > 0 && savedGroupTotal
            ? Math.round((savedGroupTotal / initialExpense.amount) * 10000) / 10000
            : undefined);

      const ts = initialExpense.timestamp ?? Date.now();
      const dt = new Date(ts);

      setTitle(initialExpense.title || initialExpense.description || '');
      setAmount(String(initialExpense.amount));
      setSelectedCurrency(expCurrency);
      if (inferredGroupRate) setFxRateToGroup(String(inferredGroupRate));
      setCategory(normalizeDivvyCategory(initialExpense.category));
      setExpenseDate(toLocalDateInputValue(ts));
      setCalendarMonth(new Date(dt.getFullYear(), dt.getMonth(), 1));
      setPaidByMemberId(initialExpense.paidByMemberId || members[0]?._id || '');
      const hasMultiPayers = Array.isArray(initialExpense.payers) && initialExpense.payers.length > 1;
      setMultiPayerMode(hasMultiPayers);
      if (hasMultiPayers && inferredGroupRate && inferredGroupRate > 0) {
        initialExpense.payers.forEach((p: any) => {
          const groupAmt = p.amountGroup ?? 0;
          const inNative = Math.round((groupAmt / inferredGroupRate) * 100) / 100;
          initialPayerAmts[p.memberId] = inNative > 0 ? String(inNative) : '';
        });
      }
      setPaidWith(initialExpense.paidWith || 'Card');
      setFundingBucket(initialExpense.fundingBucket);
      setCustomAccountId(initialExpense.customAccountId);
      setShowAdvancedDrawer(
        Boolean(
          initialExpense.fundingBucket ||
            initialExpense.customAccountId ||
            initialExpense.syncToPulse === false
        )
      );
      setSyncToPulse(initialExpense.syncToPulse !== false);
      setVendorType(initialExpense.vendorType);
      setFoodType(initialExpense.foodType);
      setEstimatedMeals(initialExpense.estimatedMeals ? String(initialExpense.estimatedMeals) : '');
      setShowFoodAdvanced(
        Boolean(
          initialExpense.vendorType || initialExpense.foodType || initialExpense.estimatedMeals
        )
      );
      setSplitMode(initialExpense.splitType || 'equal');

      const existingSplits: Array<{ memberId: string; amountGroup?: number; amountALL: number }> =
        initialExpense.splits ?? [];
      const activeIds = existingSplits
        .filter((s) => (s.amountGroup ?? s.amountALL) > 0)
        .map((s) => s.memberId);
      setSelectedMemberIds(activeIds.length > 0 ? activeIds : members.map((m) => m._id));

      if (initialExpense.splitType === 'shares') {
        const reconstructed = reconstructSharesFromAmounts(
          existingSplits.map((s) => ({
            memberId: s.memberId,
            amountALL: s.amountGroup ?? s.amountALL,
          }))
        );
        members.forEach((m) => {
          initialShares[m._id] = reconstructed[m._id] ?? 0;
        });
      } else if (initialExpense.splitType === 'exact' && inferredGroupRate && inferredGroupRate > 0) {
        existingSplits.forEach((s) => {
          const groupAmt = s.amountGroup ?? 0;
          const inNative = Math.round((groupAmt / inferredGroupRate) * 100) / 100;
          initialExacts[s.memberId] = inNative > 0 ? String(inNative) : '';
        });
      }
    } else {
      const defaultPayer =
        (user?.id && members.find((m) => m.userId === user.id)?._id) || members[0]?._id || '';
      const now = new Date();
      setTitle('');
      setAmount('');
      setSelectedCurrency(groupCurrency);
      setFxRateToGroup('1');
      setCategory('Other');
      setExpenseDate(toLocalDateInputValue(now.getTime()));
      setCalendarMonth(new Date(now.getFullYear(), now.getMonth(), 1));
      setPaidByMemberId(defaultPayer);
      setMultiPayerMode(false);
      setPaidWith('Card');
      setFundingBucket(undefined);
      setCustomAccountId(undefined);
      setShowAdvancedDrawer(false);
      setSyncToPulse(true);
      setVendorType(undefined);
      setFoodType(undefined);
      setEstimatedMeals('');
      setShowFoodAdvanced(false);
      setSelectedMemberIds(members.map((m) => m._id));
      setSplitMode('equal');
    }

    setSharesMap(initialShares);
    setExactAmounts(initialExacts);
    setPayerAmounts(initialPayerAmts);
    setShowDatePopover(false);
    setErrorMsg(null);
    // Keyed on who is in the group, not the array: every live update to the group
    // delivers a new array, and that must not wipe a half-filled form.
  }, [isOpen, groupCurrency, initialExpense, memberIdsKey, user?.id]);

  useEffect(() => {
    if (!isOpen) return;
    if (selectedCurrency === groupCurrency) {
      setFxRateToGroup('1');
      setFxRateFor(null);
      return;
    }
    if (
      initialExpense &&
      initialExpense.currency === selectedCurrency &&
      initialExpense.fxRateToGroup
    ) {
      setFxRateToGroup(String(initialExpense.fxRateToGroup));
      setFxRateFor(selectedCurrency);
      return;
    }
    let active = true;
    fetchExchangeRate(selectedCurrency, groupCurrency).then((rate: number) => {
      if (!active) return;
      setFxRateToGroup(String(Math.round(rate * 10000) / 10000));
      setFxRateFor(selectedCurrency);
    });
    return () => {
      active = false;
    };
  }, [isOpen, selectedCurrency, groupCurrency, initialExpense]);

  useEffect(() => {
    if (!isOpen) return;
    if (groupCurrency === 'ALL') {
      setGroupToALLRate(1);
      return;
    }
    let active = true;
    fetchExchangeRate(groupCurrency, 'ALL').then((rate: number) => {
      if (!active) return;
      setGroupToALLRate(rate);
      setGroupRateFor(groupCurrency);
    });
    return () => {
      active = false;
    };
  }, [isOpen, groupCurrency]);

  const ratesReady =
    (selectedCurrency === groupCurrency || fxRateFor === selectedCurrency) &&
    (groupCurrency === 'ALL' || groupRateFor === groupCurrency);
  const numAmount = parseFloat(amount) || 0;
  const numRateToGroup = selectedCurrency === groupCurrency ? 1 : parseFloat(fxRateToGroup) || 0;
  const amountInGroupCurrency = Math.round(numAmount * numRateToGroup * 100) / 100;
  const amountInALL =
    groupCurrency === 'ALL'
      ? amountInGroupCurrency
      : Math.round(amountInGroupCurrency * groupToALLRate * 100) / 100;

  const totalShares = selectedMemberIds.reduce((sum, id) => {
    return sum + (sharesMap[id] ?? 1);
  }, 0);

  const sharesAllocationGroup = useMemo(() => {
    if (splitMode !== 'shares' || selectedMemberIds.length === 0) return {};
    const weights: Record<string, number> = {};
    for (const mId of selectedMemberIds) weights[mId] = sharesMap[mId] ?? 1;
    return allocateByShares(amountInGroupCurrency, weights);
  }, [splitMode, selectedMemberIds, sharesMap, amountInGroupCurrency]);

  const calendarDays = useMemo(() => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const firstDayOfWeek = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const cells: Array<{ day: number | null; iso: string | null }> = [];
    for (let i = 0; i < firstDayOfWeek; i++) {
      cells.push({ day: null, iso: null });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const mm = String(month + 1).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      cells.push({ day, iso: `${year}-${mm}-${dd}` });
    }
    return cells;
  }, [calendarMonth]);

  if (!isOpen) return null;

  const showFoodMetadata = category === 'Groceries' || category === 'Eating Out';
  const vendorOptions = getVendorOptionsForCategory(category);
  const todayIso = toLocalDateInputValue(Date.now());

  // An older expense keeps its bucket category until someone picks another one.
  const savedCategory = normalizeDivvyCategory(initialExpense?.category);
  const categoryOptions: string[] =
    initialExpense && savedCategory in BUCKET_CATEGORIES
      ? [...DIVVY_CATEGORIES, savedCategory]
      : [...DIVVY_CATEGORIES];

  const handleSelectCategory = (nextCat: string) => {
    // Moving off a bucket category keeps the money coming from that bucket.
    if (category in BUCKET_CATEGORIES && !(nextCat in BUCKET_CATEGORIES) && !fundingBucket) {
      setFundingBucket(BUCKET_CATEGORIES[category]);
    }
    setCategory(nextCat);
    if (nextCat !== 'Groceries' && nextCat !== 'Eating Out') {
      setVendorType(undefined);
      setFoodType(undefined);
      setEstimatedMeals('');
      setShowFoodAdvanced(false);
    } else if (vendorType && !getVendorOptionsForCategory(nextCat).includes(vendorType)) {
      setVendorType(undefined);
    }
    setShowCategoryPopover(false);
  };

  const toggleMember = (id: string) => {
    if (selectedMemberIds.includes(id)) {
      if (selectedMemberIds.length > 1) {
        setSelectedMemberIds(selectedMemberIds.filter((mId) => mId !== id));
      }
    } else {
      setSelectedMemberIds([...selectedMemberIds, id]);
    }
  };

  const totalExactNative = members.reduce((sum, m) => {
    return sum + (parseFloat(exactAmounts[m._id] || '0') || 0);
  }, 0);

  const exactDifferenceNative = Math.round((numAmount - totalExactNative) * 100) / 100;

  const totalPayersNative = members.reduce((sum, m) => {
    return sum + (parseFloat(payerAmounts[m._id] || '0') || 0);
  }, 0);

  const payerDifferenceNative = Math.round((numAmount - totalPayersNative) * 100) / 100;

  const handleEvenPayers = () => {
    if (numAmount <= 0 || members.length === 0) return;
    const weights: Record<string, number> = {};
    for (const m of members) weights[m._id] = 1;
    const alloc = allocateByShares(numAmount, weights);
    const next: Record<string, string> = {};
    for (const m of members) next[m._id] = String(alloc[m._id] ?? 0);
    setPayerAmounts(next);
  };

  const handleDeleteConfirmed = async () => {
    const expId = initialExpense?._id || initialExpense?.id;
    if (!expId) return;
    setIsDeleting(true);
    try {
      await deleteExpenseMutation({ expenseId: expId as Id<'groupExpenses'> });
      setShowDeleteConfirm(false);
      onClose();
    } catch (err) {
      console.error('Failed to delete expense:', err);
      setErrorMsg('Failed to delete expense. Please try again.');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ratesReady || isSubmitting) return;
    setErrorMsg(null);

    if (!title.trim() || numAmount <= 0) {
      setErrorMsg('Please enter a description and amount greater than 0.');
      return;
    }

    if (numRateToGroup <= 0 || amountInGroupCurrency <= 0) {
      setErrorMsg(
        `Please enter a valid exchange rate from ${selectedCurrency} to ${groupCurrency}.`
      );
      return;
    }

    let groupSplits: Array<{ memberId: Id<'groupMembers'>; amountGroup: number }> = [];

    if (splitMode === 'equal') {
      const weights: Record<string, number> = {};
      for (const mId of selectedMemberIds) weights[mId] = 1;
      const allocation = allocateByShares(amountInGroupCurrency, weights);
      groupSplits = selectedMemberIds.map((mId) => ({
        memberId: mId as Id<'groupMembers'>,
        amountGroup: allocation[mId] ?? 0,
      }));
    } else if (splitMode === 'exact') {
      if (Math.abs(exactDifferenceNative) > 0.01) {
        setErrorMsg(
          `Exact splits must sum to ${numAmount} ${selectedCurrency}. Remaining: ${exactDifferenceNative} ${selectedCurrency}`
        );
        return;
      }

      const activeExact = members
        .map((m) => ({
          memberId: m._id,
          nativeValue: Math.round((parseFloat(exactAmounts[m._id] || '0') || 0) * 100) / 100,
        }))
        .filter((x) => x.nativeValue > 0);

      if (activeExact.length === 0) {
        setErrorMsg('Please enter an amount for at least one member.');
        return;
      }

      const converted = activeExact.map((x) => ({
        memberId: x.memberId,
        amountGroup: Math.round(x.nativeValue * numRateToGroup * 100) / 100,
      }));

      const sumConverted = converted.reduce((s, x) => s + x.amountGroup, 0);
      const drift = Math.round((amountInGroupCurrency - sumConverted) * 100) / 100;
      if (Math.abs(drift) >= 0.01) {
        let largestIdx = 0;
        for (let i = 1; i < converted.length; i++) {
          if (converted[i].amountGroup > converted[largestIdx].amountGroup) largestIdx = i;
        }
        converted[largestIdx].amountGroup =
          Math.round((converted[largestIdx].amountGroup + drift) * 100) / 100;
      }

      groupSplits = converted;
    } else if (splitMode === 'shares') {
      if (totalShares <= 0) {
        setErrorMsg('Total shares must be at least 1.');
        return;
      }
      groupSplits = selectedMemberIds
        .filter((mId) => (sharesMap[mId] ?? 1) > 0)
        .map((mId) => ({
          memberId: mId as Id<'groupMembers'>,
          amountGroup: sharesAllocationGroup[mId] ?? 0,
        }));
    }

    const weightsForALL: Record<string, number> = {};
    for (const s of groupSplits) weightsForALL[s.memberId] = Math.round(s.amountGroup * 100);
    const allocALL = allocateByShares(amountInALL, weightsForALL);

    const splits = groupSplits.map((s) => ({
      memberId: s.memberId,
      amountGroup: s.amountGroup,
      amountALL: allocALL[s.memberId] ?? 0,
    }));

    let resolvedPaidByMemberId = paidByMemberId as Id<'groupMembers'>;
    let resolvedPayers:
      | Array<{ memberId: Id<'groupMembers'>; amountGroup: number; amountALL: number }>
      | undefined = undefined;

    if (multiPayerMode) {
      if (Math.abs(payerDifferenceNative) > 0.01) {
        setErrorMsg(
          `Payer amounts must sum to ${numAmount} ${selectedCurrency}. Remaining: ${payerDifferenceNative} ${selectedCurrency}`
        );
        return;
      }

      const activePayers = members
        .map((m) => ({
          memberId: m._id,
          nativeValue: Math.round((parseFloat(payerAmounts[m._id] || '0') || 0) * 100) / 100,
        }))
        .filter((x) => x.nativeValue > 0);

      if (activePayers.length === 0) {
        setErrorMsg('Please enter a paid amount for at least one member.');
        return;
      }

      const convertedPayers = activePayers.map((x) => ({
        memberId: x.memberId,
        amountGroup: Math.round(x.nativeValue * numRateToGroup * 100) / 100,
      }));

      const sumConvertedPayers = convertedPayers.reduce((s, x) => s + x.amountGroup, 0);
      const payerDrift = Math.round((amountInGroupCurrency - sumConvertedPayers) * 100) / 100;
      if (Math.abs(payerDrift) >= 0.01) {
        let largestIdx = 0;
        for (let i = 1; i < convertedPayers.length; i++) {
          if (convertedPayers[i].amountGroup > convertedPayers[largestIdx].amountGroup) largestIdx = i;
        }
        convertedPayers[largestIdx].amountGroup =
          Math.round((convertedPayers[largestIdx].amountGroup + payerDrift) * 100) / 100;
      }

      const payerWeightsForALL: Record<string, number> = {};
      for (const p of convertedPayers) payerWeightsForALL[p.memberId] = Math.round(p.amountGroup * 100);
      const payerAllocALL = allocateByShares(amountInALL, payerWeightsForALL);

      resolvedPayers = convertedPayers.map((p) => ({
        memberId: p.memberId,
        amountGroup: p.amountGroup,
        amountALL: payerAllocALL[p.memberId] ?? 0,
      }));

      const largestPayer = resolvedPayers.reduce((best, cur) =>
        cur.amountALL > best.amountALL ? cur : best
      );
      resolvedPaidByMemberId = largestPayer.memberId;
    }

    const parsedMeals = parseFloat(estimatedMeals);
    const validMeals =
      showFoodMetadata && showFoodAdvanced && Number.isFinite(parsedMeals) && parsedMeals > 0
        ? parsedMeals
        : undefined;

    const resolvedTimestamp = fromLocalDateInputValue(expenseDate, initialExpense?.timestamp);

    // Payment method, bucket and account are private to whoever paid. When someone
    // else edits that expense, keep them; only drop them if you stopped being the payer.
    const initialPaidBySelf =
      Boolean(selfMember && initialExpense) &&
      (Array.isArray(initialExpense.payers) && initialExpense.payers.length > 0
        ? initialExpense.payers.some(
            (p: any) => p.memberId === selfMember?._id && p.amountALL > 0
          )
        : initialExpense.paidByMemberId === selfMember?._id);
    const keepPayerSettings = Boolean(initialExpense) && !initialPaidBySelf;

    setIsSubmitting(true);
    try {
      const fxRateToALL =
        numAmount > 0 ? Math.round((amountInALL / numAmount) * 1000000) / 1000000 : 1;

      const payload = {
        title: title.trim(),
        amount: numAmount,
        currency: selectedCurrency,
        amountInGroupCurrency,
        amountInALL,
        fxRateToGroup: numRateToGroup,
        fxRateToALL,
        category: category.trim() || 'Other',
        vendorType: showFoodMetadata && showFoodAdvanced ? vendorType : undefined,
        foodType: showFoodMetadata && showFoodAdvanced ? foodType : undefined,
        estimatedMeals: validMeals,
        paidByMemberId: resolvedPaidByMemberId,
        payers: resolvedPayers,
        ...(isPaidBySelf
          ? { paidWith, fundingBucket, syncToPulse }
          : keepPayerSettings
            ? {
                paidWith: initialExpense.paidWith,
                fundingBucket: initialExpense.fundingBucket,
                syncToPulse: initialExpense.syncToPulse,
              }
            : { paidWith: undefined, fundingBucket: undefined, syncToPulse: true }),
        isBigExpense: false,
        timestamp: resolvedTimestamp,
        splitType: splitMode,
        splits,
      };

      if (initialExpense?._id || initialExpense?.id) {
        await updateExpenseMutation({
          expenseId: (initialExpense._id || initialExpense.id) as Id<'groupExpenses'>,
          ...payload,
          // null clears it; undefined leaves the payer's choice untouched.
          customAccountId: isPaidBySelf
            ? customAccountId ?? null
            : keepPayerSettings
              ? undefined
              : null,
        });
      } else {
        await addExpenseMutation({
          groupId,
          ...payload,
          customAccountId: isPaidBySelf ? customAccountId : undefined,
        });
      }

      setTitle('');
      setAmount('');
      setErrorMsg(null);
      onClose();
    } catch (err: any) {
      console.error('Failed to save expense:', err);
      const serverMsg = err?.message?.replace(/^Uncaught Error:\s*/, '');
      setErrorMsg(serverMsg || 'Failed to save expense. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const paidByName = members.find((m) => m._id === paidByMemberId)?.name || 'Select member';
  const selectedAccount = pulseAccounts.find((a) => a.id === customAccountId);

  return (
    <>
      <div
        onClick={onClose}
        className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-2xl p-6 space-y-4 font-sans max-h-[85vh] overflow-y-auto overflow-x-hidden"
        >
          <div className="flex items-center justify-between pb-2 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-xl bg-emerald-50 text-emerald-600">
                <Receipt className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">
                {initialExpense ? 'Edit Group Expense' : 'Add Group Expense'}
              </h3>
            </div>
            <div className="flex items-center gap-1">
              {initialExpense && (
                <button
                  type="button"
                  onClick={() => setShowDeleteConfirm(true)}
                  disabled={isDeleting}
                  className="p-1.5 rounded-full text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                  title="Delete expense"
                >
                  <Trash2 className="w-5 h-5 text-rose-500" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4 min-w-0">
            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                Description *
              </label>
              <input
                type="text"
                required
                autoFocus={!initialExpense}
                placeholder="e.g. Dinner, Taxi, Groceries"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500 text-sm font-medium"
              />
            </div>

            <div className="grid grid-cols-2 gap-3 min-w-0">
              <div className="min-w-0">
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                  Amount *
                </label>
                <input
                  type="number"
                  step="any"
                  inputMode="decimal"
                  required
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full min-w-0 px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 text-slate-900 font-mono text-sm font-bold focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="min-w-0">
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                  Currency
                </label>
                <button
                  type="button"
                  onClick={() => setShowCurrencyPopover(true)}
                  className="w-full min-w-0 px-3 py-3 rounded-2xl bg-slate-50 border border-slate-200 text-slate-900 text-xs font-bold flex items-center justify-between cursor-pointer hover:border-slate-300 transition-colors"
                >
                  <span>{selectedCurrency}</span>
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                </button>
              </div>
            </div>

            {selectedCurrency !== groupCurrency && (
              <div className="p-3 rounded-2xl bg-amber-50/70 border border-amber-200/80 space-y-2 text-xs">
                <div className="flex items-center justify-between font-bold text-amber-900">
                  <span className="flex items-center gap-1">
                    <RefreshCw className="w-3.5 h-3.5 text-amber-600" />
                    Group Currency Equivalent ({groupCurrency})
                  </span>
                  <span className="font-mono">
                    {formatCurrency(amountInGroupCurrency, groupCurrency)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-amber-700 text-[10px]">1 {selectedCurrency} =</span>
                  <input
                    type="number"
                    step="any"
                    value={fxRateToGroup}
                    onChange={(e) => setFxRateToGroup(e.target.value)}
                    className="w-24 px-2 py-1 rounded-xl bg-white border border-amber-300 font-mono text-xs text-amber-900 focus:outline-none focus:border-amber-500"
                  />
                  <span className="text-amber-700 text-[10px]">{groupCurrency}</span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 min-w-0">
              <div className="min-w-0">
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                  Category
                </label>
                <button
                  type="button"
                  onClick={() => setShowCategoryPopover(true)}
                  className="w-full min-w-0 px-3 py-3 rounded-2xl bg-slate-50 border border-slate-200 text-slate-900 text-xs font-semibold flex items-center justify-between cursor-pointer hover:border-slate-300 transition-colors"
                >
                  <span className="truncate">{category}</span>
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                </button>
              </div>

              <div className="min-w-0">
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider">
                    Paid By *
                  </label>
                  {members.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setMultiPayerMode((prev) => {
                          const next = !prev;
                          if (next && numAmount > 0 && totalPayersNative === 0) {
                            setPayerAmounts((cur) => ({
                              ...cur,
                              [paidByMemberId || members[0]?._id]: String(numAmount),
                            }));
                          }
                          return next;
                        });
                      }}
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md cursor-pointer transition-colors ${
                        multiPayerMode
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'text-emerald-600 hover:bg-emerald-50'
                      }`}
                    >
                      {multiPayerMode ? 'Single Payer' : 'Multiple?'}
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => (multiPayerMode ? setMultiPayerMode(false) : setShowPaidByPopover(true))}
                  className="w-full min-w-0 px-3 py-3 rounded-2xl bg-slate-50 border border-slate-200 text-slate-900 text-xs font-semibold flex items-center justify-between cursor-pointer hover:border-slate-300 transition-colors"
                >
                  <span className="truncate">
                    {multiPayerMode
                      ? `${members.filter((m) => (parseFloat(payerAmounts[m._id] || '0') || 0) > 0).length} payers`
                      : paidByName}
                  </span>
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                </button>
              </div>
            </div>

            {multiPayerMode && (
              <div className="p-3.5 rounded-2xl bg-emerald-50/50 border border-emerald-200/80 space-y-2.5 animate-in fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold text-emerald-900 uppercase tracking-wider flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-emerald-600" />
                    Multiple Payers ({selectedCurrency})
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleEvenPayers}
                      className="px-2 py-0.5 rounded-lg bg-white border border-emerald-200 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                    >
                      Even
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const cleared: Record<string, string> = {};
                        members.forEach((m) => (cleared[m._id] = ''));
                        setPayerAmounts(cleared);
                      }}
                      className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-[10px] font-bold text-slate-500 hover:bg-slate-100 cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs px-0.5 font-medium">
                  <span className="text-slate-600">
                    Paid: {Math.round(totalPayersNative * 100) / 100} {selectedCurrency}
                  </span>
                  <span
                    className={
                      Math.abs(payerDifferenceNative) <= 0.01
                        ? 'text-emerald-700 font-bold'
                        : 'text-rose-600 font-bold'
                    }
                  >
                    {Math.abs(payerDifferenceNative) <= 0.01
                      ? 'Balanced'
                      : `${payerDifferenceNative} ${selectedCurrency} remaining`}
                  </span>
                </div>

                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {members.map((m) => (
                    <div key={m._id} className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-700 w-1/3 truncate">{m.name}</span>
                      <input
                        type="number"
                        step="any"
                        placeholder="0"
                        value={payerAmounts[m._id] || ''}
                        onChange={(e) =>
                          setPayerAmounts({
                            ...payerAmounts,
                            [m._id]: e.target.value,
                          })
                        }
                        className="w-2/3 px-3 py-1.5 rounded-xl bg-white border border-emerald-200 font-mono text-xs focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {showFoodMetadata && (
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                    <Utensils className="w-3 h-3 text-emerald-600" />
                    Food Insights
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowFoodAdvanced((v) => !v)}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-bold text-slate-600 hover:border-slate-300 cursor-pointer transition-colors"
                  >
                    {showFoodAdvanced ? 'Hide Advanced' : 'Advanced'}
                  </button>
                </div>

                {showFoodAdvanced && (
                  <div className="space-y-2.5 pt-1 border-t border-slate-200/60 animate-in fade-in">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold text-slate-500">
                        Estimated Meals
                      </span>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        placeholder="—"
                        value={estimatedMeals}
                        onChange={(e) => setEstimatedMeals(e.target.value)}
                        className="w-16 px-2 py-1 rounded-lg bg-white border border-slate-200 font-mono text-xs text-center text-slate-800 focus:outline-none focus:border-emerald-500"
                      />
                    </div>

                    {vendorOptions.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {vendorOptions.map((vOpt) => {
                          const active = vendorType === vOpt;
                          return (
                            <button
                              key={vOpt}
                              type="button"
                              onClick={() => setVendorType(active ? undefined : vOpt)}
                              className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold transition-all cursor-pointer ${
                                active
                                  ? 'bg-emerald-600 text-white shadow-xs'
                                  : 'bg-white border border-slate-200 text-slate-600 hover:border-slate-300'
                              }`}
                            >
                              {vOpt}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-200/60">
                      {FOOD_TYPES.map((fOpt) => {
                        const active = foodType === fOpt;
                        return (
                          <button
                            key={fOpt}
                            type="button"
                            onClick={() => setFoodType(active ? undefined : fOpt)}
                            className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold transition-all cursor-pointer ${
                              active
                                ? 'bg-slate-800 text-white shadow-xs'
                                : 'bg-white border border-slate-200 text-slate-600 hover:border-slate-300'
                            }`}
                          >
                            {fOpt}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Date */}
            <div className="min-w-0">
              <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                Date
              </label>
              <button
                type="button"
                onClick={() => {
                  const [y, m] = expenseDate.split('-').map(Number);
                  if (y && m) setCalendarMonth(new Date(y, m - 1, 1));
                  setShowDatePopover(true);
                }}
                className="w-full min-w-0 px-3 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-slate-300 text-slate-900 text-xs font-semibold flex items-center justify-between gap-1.5 cursor-pointer transition-colors"
              >
                <span className="flex items-center gap-1.5 min-w-0 truncate">
                  <Calendar className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span className="truncate">{formatDisplayDate(expenseDate)}</span>
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-100">
              <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider">
                Split Option
              </label>
              <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-2xl">
                <button
                  type="button"
                  onClick={() => setSplitMode('equal')}
                  className={`py-2 text-xs font-bold rounded-xl flex items-center justify-center gap-1 transition-all cursor-pointer ${
                    splitMode === 'equal'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  Equal
                </button>
                <button
                  type="button"
                  onClick={() => setSplitMode('exact')}
                  className={`py-2 text-xs font-bold rounded-xl flex items-center justify-center gap-1 transition-all cursor-pointer ${
                    splitMode === 'exact'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  <Calculator className="w-3.5 h-3.5" />
                  Exact
                </button>
                <button
                  type="button"
                  onClick={() => setSplitMode('shares')}
                  className={`py-2 text-xs font-bold rounded-xl flex items-center justify-center gap-1 transition-all cursor-pointer ${
                    splitMode === 'shares'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  <PieChart className="w-3.5 h-3.5" />
                  Shares
                </button>
              </div>
            </div>

            {splitMode === 'equal' && (
              <div className="space-y-2">
                {numAmount > 0 && selectedMemberIds.length > 0 && (
                  <p className="text-xs text-slate-500 px-1">
                    <span className="font-mono font-bold text-slate-700">
                      {formatCurrency(Math.round((numAmount / selectedMemberIds.length) * 100) / 100, selectedCurrency)}
                    </span>{' '}
                    each, split {selectedMemberIds.length} way{selectedMemberIds.length === 1 ? '' : 's'}
                  </p>
                )}
                <div className="grid grid-cols-2 gap-2">
                {members.map((m) => {
                  const isSelected = selectedMemberIds.includes(m._id);
                  return (
                    <button
                      key={m._id}
                      type="button"
                      onClick={() => toggleMember(m._id)}
                      className={`py-2.5 px-3 rounded-xl border text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                          : 'bg-slate-50 border-slate-200 text-slate-400'
                      }`}
                    >
                      <span>{m.name}</span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-emerald-600" />}
                    </button>
                  );
                })}
              </div>
              </div>
            )}

            {splitMode === 'exact' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs px-1 font-medium">
                  <span className="text-slate-500">
                    Allocated: {totalExactNative} {selectedCurrency}
                  </span>
                  <span
                    className={
                      Math.abs(exactDifferenceNative) <= 0.01
                        ? 'text-emerald-600 font-bold'
                        : 'text-rose-600 font-bold'
                    }
                  >
                    {exactDifferenceNative === 0
                      ? 'Balanced'
                      : `${exactDifferenceNative} ${selectedCurrency} remaining`}
                  </span>
                </div>
                <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                  {members.map((m) => (
                    <div key={m._id} className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-700 w-1/3 truncate">{m.name}</span>
                      <input
                        type="number"
                        step="any"
                        placeholder="0"
                        value={exactAmounts[m._id] || ''}
                        onChange={(e) =>
                          setExactAmounts({
                            ...exactAmounts,
                            [m._id]: e.target.value,
                          })
                        }
                        className="w-2/3 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono text-xs focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {splitMode === 'shares' && (
              <div className="space-y-2">
                <p className="text-[10px] text-slate-400 font-medium">
                  Set relative shares per person (e.g. 2 shares = double portion).
                </p>
                <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                  {members.map((m) => {
                    const currentShare = sharesMap[m._id] ?? 1;
                    const calculatedGroup = sharesAllocationGroup[m._id] ?? 0;
                    return (
                      <div key={m._id} className="flex items-center justify-between gap-2 text-xs">
                        <div className="w-1/2 truncate">
                          <span className="font-semibold text-slate-700 block">{m.name}</span>
                          <span className="text-[10px] text-slate-400 font-mono">
                            {formatCurrency(calculatedGroup, groupCurrency)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setSharesMap({
                                ...sharesMap,
                                [m._id]: Math.max(0, currentShare - 1),
                              })
                            }
                            className="w-7 h-7 rounded-lg bg-slate-100 text-slate-600 font-bold flex items-center justify-center hover:bg-slate-200 cursor-pointer"
                          >
                            -
                          </button>
                          <span className="font-mono font-bold w-4 text-center">{currentShare}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setSharesMap({
                                ...sharesMap,
                                [m._id]: currentShare + 1,
                              })
                            }
                            className="w-7 h-7 rounded-lg bg-slate-100 text-slate-600 font-bold flex items-center justify-center hover:bg-slate-200 cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Private Advanced Drawer: Payment Method + Pulse Budget + Daily/Bucket Account */}
            {isPaidBySelf && (
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider truncate">
                    {[
                      selectedAccount?.name ?? (paidWith === 'Cash' ? 'Cash' : 'Card / Bank'),
                      fundingBucket &&
                        `Bucket: ${FUNDING_BUCKETS.find((b) => b.id === fundingBucket)?.label}`,
                      syncToPulse ? 'Pulse Counted' : 'Pulse Excluded',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAdvancedDrawer((v) => !v)}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-bold text-slate-600 hover:border-slate-300 cursor-pointer transition-colors shrink-0"
                  >
                    {showAdvancedDrawer ? 'Hide Advanced' : 'Advanced'}
                  </button>
                </div>

                {showAdvancedDrawer && (
                  <div className="space-y-3 pt-2 border-t border-slate-200/60 animate-in fade-in">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                        Your Payment Method
                      </label>
                      <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-xl">
                        <button
                          type="button"
                          onClick={() => {
                            setPaidWith('Card');
                            setCustomAccountId(undefined);
                          }}
                          className={`py-1.5 text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                            paidWith === 'Card' && !selectedAccount
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-500 hover:text-slate-700'
                          }`}
                        >
                          <CreditCard className="w-3.5 h-3.5" />
                          Card / Bank
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPaidWith('Cash');
                            setCustomAccountId(undefined);
                          }}
                          className={`py-1.5 text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                            paidWith === 'Cash' && !selectedAccount
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-500 hover:text-slate-700'
                          }`}
                        >
                          <Banknote className="w-3.5 h-3.5" />
                          Cash
                        </button>
                      </div>

                      {pulseAccounts.length > 0 && (
                        <div className="pt-2 space-y-1">
                          <p className="text-[10px] text-slate-400">
                            Or another Pulse account. The group split stays the same.
                          </p>
                          <div className="grid grid-cols-2 gap-1.5">
                            {pulseAccounts.map((acc) => {
                              const active = acc.id === customAccountId;
                              return (
                                <button
                                  key={acc.id}
                                  type="button"
                                  aria-pressed={active}
                                  onClick={() => {
                                    setPaidWith('Card');
                                    setCustomAccountId(active ? undefined : acc.id);
                                  }}
                                  className={`py-2 px-2.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-1 min-w-0 cursor-pointer transition-all ${
                                    active
                                      ? 'bg-indigo-50 border-indigo-400 text-indigo-800'
                                      : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                                  }`}
                                >
                                  <span className="truncate">{acc.name}</span>
                                  <span className="font-mono text-[10px] opacity-70">{acc.currency}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                        Pulse Budget Sync
                      </label>
                      <button
                        type="button"
                        onClick={() => setSyncToPulse((v) => !v)}
                        className={`w-full py-2 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                          syncToPulse
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                            : 'bg-white border-slate-200 text-slate-500 hover:border-slate-300'
                        }`}
                      >
                        {syncToPulse && <Check className="w-3.5 h-3.5 shrink-0" />}
                        <span>{syncToPulse ? 'Counted in Pulse Budget' : 'Excluded from Pulse Budget'}</span>
                      </button>
                    </div>

                    <div className="space-y-2 pt-1 border-t border-slate-200/60">
                      <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                        Funding Pool
                      </label>
                      <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-xl">
                        <button
                          type="button"
                          onClick={() => setFundingBucket(undefined)}
                          className={`py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                            !fundingBucket
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-500 hover:text-slate-700'
                          }`}
                        >
                          Daily Spending
                        </button>
                        <button
                          type="button"
                          onClick={() => setFundingBucket(fundingBucket ?? 'travel')}
                          className={`py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                            fundingBucket
                              ? 'bg-indigo-600 text-white shadow-xs'
                              : 'text-slate-500 hover:text-slate-700'
                          }`}
                        >
                          Bucket Account
                        </button>
                      </div>

                      {fundingBucket && (
                        <div className="grid grid-cols-2 gap-1.5 pt-1">
                          {FUNDING_BUCKETS.map((b) => {
                            const active = fundingBucket === b.id;
                            return (
                              <button
                                key={b.id}
                                type="button"
                                onClick={() => setFundingBucket(b.id)}
                                className={`py-2 px-2.5 rounded-xl border text-xs font-bold text-left cursor-pointer transition-all ${
                                  active
                                    ? 'bg-indigo-50 border-indigo-400 text-indigo-800'
                                    : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                                }`}
                              >
                                {b.label}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Stays in view while the form scrolls behind it */}
            <div className="sticky -bottom-6 z-10 -mx-6 -mb-6 px-6 pt-3 pb-5 bg-white border-t border-slate-100 space-y-3">
            {errorMsg && (
              <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting || isDeleting || !ratesReady || !title.trim() || numAmount <= 0}
              className="w-full py-3.5 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-sm shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>
                {isSubmitting
                  ? 'Saving...'
                  : !ratesReady && numAmount > 0
                    ? 'Getting the exchange rate…'
                    : initialExpense
                      ? 'Update Expense'
                      : 'Save Expense'}
                {!isSubmitting && ratesReady && numAmount > 0 && ` · ${formatCurrency(numAmount, selectedCurrency)}`}
              </span>
            </button>
            </div>
          </form>

          {showDatePopover && (
            <div
              onClick={() => setShowDatePopover(false)}
              className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-xs bg-white rounded-3xl border border-slate-200 shadow-2xl p-4 space-y-3 font-sans"
              >
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarMonth(
                        (prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1)
                      )
                    }
                    className="p-1.5 rounded-xl text-slate-600 hover:bg-slate-100 cursor-pointer transition-colors"
                    title="Previous month"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <div className="text-xs font-bold text-slate-900">
                    {calendarMonth.toLocaleDateString(undefined, {
                      month: 'long',
                      year: 'numeric',
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarMonth(
                        (prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1)
                      )
                    }
                    className="p-1.5 rounded-xl text-slate-600 hover:bg-slate-100 cursor-pointer transition-colors"
                    title="Next month"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-7 gap-1 text-center">
                  {WEEKDAYS.map((wd) => (
                    <span
                      key={wd}
                      className="text-[10px] font-bold uppercase tracking-wider text-slate-400 py-1"
                    >
                      {wd}
                    </span>
                  ))}
                  {calendarDays.map((cell, idx) => {
                    if (!cell.day || !cell.iso) {
                      return <div key={`empty-${idx}`} className="h-8" />;
                    }
                    const isSelected = expenseDate === cell.iso;
                    const isToday = todayIso === cell.iso;
                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        onClick={() => {
                          setExpenseDate(cell.iso!);
                          setShowDatePopover(false);
                        }}
                        className={`h-8 rounded-xl text-xs font-bold flex items-center justify-center cursor-pointer transition-all ${
                          isSelected
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : isToday
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {cell.day}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      const now = new Date();
                      setExpenseDate(toLocalDateInputValue(now.getTime()));
                      setCalendarMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                      setShowDatePopover(false);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-bold hover:bg-emerald-100 cursor-pointer transition-colors"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowDatePopover(false)}
                    className="px-3 py-1.5 rounded-xl text-slate-500 text-xs font-bold hover:bg-slate-100 cursor-pointer transition-colors"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}

          {showCurrencyPopover && (
            <div
              onClick={() => setShowCurrencyPopover(false)}
              className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-xs bg-white rounded-3xl border border-slate-200 shadow-2xl p-4 space-y-2 font-sans"
              >
                <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider px-2 mb-2">
                  Allowed Currencies
                </h4>
                <div className="space-y-1 max-h-60 overflow-y-auto">
                  {currencyChoices.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        setSelectedCurrency(c);
                        setShowCurrencyPopover(false);
                      }}
                      className={`w-full text-left px-4 py-3 rounded-2xl text-xs font-bold transition-all cursor-pointer flex items-center justify-between ${
                        selectedCurrency === c
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span>{c}</span>
                      {selectedCurrency === c && <Check className="w-4 h-4 text-emerald-600" />}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {showCategoryPopover && (
            <div
              onClick={() => setShowCategoryPopover(false)}
              className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-xs bg-white rounded-3xl border border-slate-200 shadow-2xl p-4 space-y-2 font-sans"
              >
                <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider px-2 mb-2">
                  Select Category
                </h4>
                <div className="space-y-1 max-h-60 overflow-y-auto">
                  {categoryOptions.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => handleSelectCategory(cat)}
                      className={`w-full text-left px-4 py-3 rounded-2xl text-xs font-bold transition-all cursor-pointer flex items-center justify-between ${
                        category === cat
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span>{cat}</span>
                      {category === cat && <Check className="w-4 h-4 text-emerald-600" />}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {showPaidByPopover && (
            <div
              onClick={() => setShowPaidByPopover(false)}
              className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-xs bg-white rounded-3xl border border-slate-200 shadow-2xl p-4 space-y-2 font-sans"
              >
                <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider px-2 mb-2">
                  Select Member
                </h4>
                <div className="space-y-1 max-h-60 overflow-y-auto">
                  {members.map((m) => (
                    <button
                      key={m._id}
                      type="button"
                      onClick={() => {
                        setPaidByMemberId(m._id);
                        setShowPaidByPopover(false);
                      }}
                      className={`w-full text-left px-4 py-3 rounded-2xl text-xs font-bold transition-all cursor-pointer flex items-center justify-between ${
                        paidByMemberId === m._id
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span>{m.name}</span>
                      {paidByMemberId === m._id && <Check className="w-4 h-4 text-emerald-600" />}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        isOpen={showDeleteConfirm}
        title="Delete this expense?"
        message="This removes the expense from the group. Balances recalculate automatically."
        confirmLabel={isDeleting ? 'Deleting…' : 'Delete'}
        onConfirm={handleDeleteConfirmed}
        onCancel={() => setShowDeleteConfirm(false)}
      />
    </>
  );
};