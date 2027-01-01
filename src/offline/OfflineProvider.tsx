// src/offline/OfflineProvider.tsx
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useAuth, useClerk, useUser } from '@clerk/clerk-react';
import { useConvex, useConvexAuth, useMutation, useQuery } from 'convex/react';
import { getFunctionName } from 'convex/server';
import type { FunctionReference } from 'convex/server';
import { api } from '../../convex/_generated/api';
import { isSafeToReload } from '../appUpdates';
import { fetchExchangeRate } from '../utils/currencies';
import {
  applyToFeed,
  applyToGroup,
  applyToGroupList,
  PendingOp,
  queueAdd,
  queueDelete,
  queueUpdate,
  patchOp,
  removeOp,
  sendPending,
} from './pending';
import {
  AppUser,
  changeQueue,
  clearCache,
  readCache,
  readQueue,
  readRememberedUser,
  rememberUser,
  subscribeToQueue,
  writeCache,
} from './storage';

const groupsApi = (api as any).groups;
/** Real ids of records synced since launch, for a form that was opened before they had one. */
const realIds = new Map<string, string>();
const currentId = (id: string) => realIds.get(id) ?? id;

const GROUP_LIST_ARGS = { includeArchived: true };

interface OfflineState {
  user: AppUser;
  ops: PendingOp[];
  /** Signed in and able to ask the server things. */
  isLive: boolean;
  isConnected: boolean;
  change: (change: (ops: PendingOp[]) => PendingOp[]) => void;
}

const OfflineContext = createContext<OfflineState | null>(null);

function useOffline(): OfflineState {
  const state = useContext(OfflineContext);
  if (!state) throw new Error('useOffline needs OfflineProvider');
  return state;
}

/**
 * Who is using the app. Signing in needs the internet, so until it has loaded
 * (or when it can't) this is whoever was last signed in on this device.
 */
export function useSession(): { user: AppUser | null; isSignedOut: boolean } {
  const { isLoaded, user } = useUser();
  const { isSignedIn } = useAuth();
  const { status } = useClerk() as { status?: string };
  const [remembered, setRemembered] = useState(readRememberedUser);

  // "Signed out" only counts when sign-in could actually check.
  const isSignedOut =
    isLoaded && !isSignedIn && navigator.onLine && status !== 'degraded' && status !== 'error';

  useEffect(() => {
    if (!user) return;
    const next = { id: user.id, fullName: user.fullName, firstName: user.firstName, username: user.username };
    rememberUser(next);
    setRemembered(next);
  }, [user]);

  useEffect(() => {
    if (!isSignedOut) return;
    // Changes that haven't synced stay, ready for when they sign back in.
    const last = readRememberedUser();
    if (last) clearCache(last.id);
    rememberUser(null);
    setRemembered(null);
  }, [isSignedOut]);

  return { user: user ?? (isSignedOut ? null : remembered), isSignedOut };
}

function useIsConnected(): boolean {
  const convex = useConvex();
  return useSyncExternalStore(
    useCallback(
      (onChange) => {
        window.addEventListener('online', onChange);
        window.addEventListener('offline', onChange);
        const stop = convex.subscribeToConnectionState(onChange);
        return () => {
          window.removeEventListener('online', onChange);
          window.removeEventListener('offline', onChange);
          stop();
        };
      },
      [convex]
    ),
    () => navigator.onLine && convex.connectionState().isWebSocketConnected
  );
}

/** Sign-in gives up if the app was opened offline, so start fresh once there is a connection. */
function useReloadWhenBackOnline(hasSignIn: boolean) {
  useEffect(() => {
    if (hasSignIn) return;
    // Long enough for a slow connection to finish signing in by itself.
    let delay = 30_000;
    let timer = 0;
    const check = async () => {
      if (navigator.onLine && document.visibilityState === 'visible') {
        try {
          await fetch(`${import.meta.env.VITE_CONVEX_URL}/version`, { cache: 'no-store', mode: 'no-cors' });
          if (isSafeToReload()) {
            window.location.reload();
            return;
          }
        } catch {
          // Still no real connection.
        }
        delay = 60_000;
      }
      timer = window.setTimeout(check, delay);
    };
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(check, 3000);
    };
    timer = window.setTimeout(check, delay);
    window.addEventListener('online', soon);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', soon);
    };
  }, [hasSignIn]);
}

/** Keeps the app usable without a connection, and syncs when there is one. */
export const OfflineProvider: React.FC<{ user: AppUser; children: React.ReactNode }> = ({ user, children }) => {
  const userId = user.id;
  const convex = useConvex();
  const { user: signedInUser } = useUser();
  const { isAuthenticated } = useConvexAuth();
  const isConnected = useIsConnected();
  const isLive = isAuthenticated && signedInUser?.id === userId;
  const ops = useSyncExternalStore(subscribeToQueue, () => readQueue(userId));
  const change = useCallback(
    (next: (ops: PendingOp[]) => PendingOp[]) => changeQueue(userId, next),
    [userId]
  );

  useReloadWhenBackOnline(Boolean(signedInUser));

  const addExpense = useMutation(groupsApi.addExpense) as any;
  const updateExpense = useMutation(groupsApi.updateExpense) as any;
  const deleteExpense = useMutation(groupsApi.deleteExpense) as any;
  const addSettlement = useMutation(groupsApi.settleGroupDebt) as any;
  const updateSettlement = useMutation(groupsApi.updateSettlement) as any;
  const deleteSettlement = useMutation(groupsApi.deleteSettlement) as any;

  const canSend = isLive && isConnected;
  const canSendRef = useRef(canSend);
  canSendRef.current = canSend;
  const isSending = useRef(false);

  useEffect(() => {
    if (!canSend || ops.length === 0 || isSending.current) return;
    isSending.current = true;
    const run = () =>
      sendPending({
        read: () => readQueue(userId),
        write: change,
        canSend: () => canSendRef.current,
        onSynced: (localId, realId) => realIds.set(localId, realId),
        fetchGroup: (groupId) => convex.query(groupsApi.getGroupDetails, { groupId }),
        send: async ({ kind, groupId, targetId, args }) => {
          switch (kind) {
            case 'addExpense':
              return String(await addExpense({ ...args, groupId }));
            case 'addSettlement':
              return String(await addSettlement({ ...args, groupId }));
            case 'updateExpense':
              await updateExpense({ ...args, expenseId: targetId });
              return undefined;
            case 'deleteExpense':
              await deleteExpense({ expenseId: targetId });
              return undefined;
            case 'updateSettlement':
              await updateSettlement({ ...args, settlementId: targetId });
              return undefined;
            case 'deleteSettlement':
              await deleteSettlement({ settlementId: targetId });
              return undefined;
          }
        },
      });
    // One window at a time, or two could send the same change.
    const locked = navigator.locks ? navigator.locks.request(`divvy-sync-${userId}`, run) : run();
    Promise.resolve(locked)
      .catch((err) => console.error('Sync failed:', err))
      .finally(() => {
        isSending.current = false;
      });
  }, [canSend, ops, userId, change, convex]);

  // Keep a copy of every group, not just the ones that have been opened here.
  const groups = useQuery(groupsApi.getMyGroups, isLive ? GROUP_LIST_ARGS : 'skip') as any[] | undefined;
  const copied = useRef(new Map<string, string>());
  useEffect(() => {
    if (!isLive || !groups) return;
    const timer = window.setTimeout(async () => {
      for (const g of groups) {
        const version = JSON.stringify(g);
        if (copied.current.get(g._id) === version) continue;
        try {
          const details = await convex.query(groupsApi.getGroupDetails, { groupId: g._id });
          if (details) writeCache(userId, 'groups:getGroupDetails', { groupId: g._id }, details);
          copied.current.set(g._id, version);
        } catch {
          return; // Next change to the list tries again.
        }
      }
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [groups, isLive, userId, convex]);

  useEffect(() => {
    // Rates for later, and ask the phone not to clear our storage when it runs low.
    void fetchExchangeRate('EUR', 'ALL');
    void navigator.storage?.persist?.().catch(() => false);
  }, []);

  const value = useMemo(
    () => ({ user, ops, isLive, isConnected, change }),
    [user, ops, isLive, isConnected, change]
  );
  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
};

export const useAppUser = (): AppUser => useOffline().user;

/** Like useQuery, but answers from the copy on this device until the server does. */
export function useCachedQuery(ref: FunctionReference<'query'>, args: Record<string, any> | 'skip'): any {
  const { user, isLive } = useOffline();
  const live = useQuery(ref, isLive && args !== 'skip' ? args : 'skip');
  const name = getFunctionName(ref);
  if (args === 'skip') return undefined;
  // A saved "not found" may be out of date, so wait for the server on those.
  if (live === undefined) return readCache(user.id, name, args) ?? undefined;
  writeCache(user.id, name, args, live);
  return live;
}

const lookupGroup = (userId: string) => (groupId: string) =>
  readCache(userId, 'groups:getGroupDetails', { groupId });

export function useGroupDetails(groupId: string | undefined): any {
  const { ops } = useOffline();
  const details = useCachedQuery(groupsApi.getGroupDetails, groupId ? { groupId } : 'skip');
  return useMemo(() => applyToGroup(details, ops), [details, ops]);
}

export function useMyGroups(): any {
  const { ops, user } = useOffline();
  const groups = useCachedQuery(groupsApi.getMyGroups, GROUP_LIST_ARGS);
  return useMemo(() => applyToGroupList(groups, ops, user.id, lookupGroup(user.id)), [groups, ops, user.id]);
}

export function useActivityFeed(): any {
  const { ops, user } = useOffline();
  const feed = useCachedQuery(groupsApi.getActivityFeed, {});
  return useMemo(() => applyToFeed(feed, ops, user.id, lookupGroup(user.id)), [feed, ops, user.id]);
}

/** Saving, editing and deleting. All of these work offline: they return once stored on this device. */
export function useLedger() {
  const { change } = useOffline();
  return useMemo(
    () => ({
      addExpense: (groupId: string, args: Record<string, any>) =>
        change((ops) => queueAdd(ops, 'addExpense', groupId, args)),
      updateExpense: (groupId: string, id: string, args: Record<string, any>) =>
        change((ops) => queueUpdate(ops, 'updateExpense', groupId, currentId(id), args)),
      deleteExpense: (groupId: string, id: string) =>
        change((ops) => queueDelete(ops, 'deleteExpense', groupId, currentId(id))),
      addSettlement: (groupId: string, args: Record<string, any>) =>
        change((ops) => queueAdd(ops, 'addSettlement', groupId, args)),
      updateSettlement: (groupId: string, id: string, args: Record<string, any>) =>
        change((ops) => queueUpdate(ops, 'updateSettlement', groupId, currentId(id), args)),
      deleteSettlement: (groupId: string, id: string) =>
        change((ops) => queueDelete(ops, 'deleteSettlement', groupId, currentId(id))),
    }),
    [change]
  );
}

/** For things only the server can do, like making a group. Says so offline instead of hanging. */
export function useOnlineMutation(ref: FunctionReference<'mutation'>): (args?: any) => Promise<any> {
  const { isLive, isConnected } = useOffline();
  const mutate = useMutation(ref) as (args?: any) => Promise<any>;
  const canReach = isLive && isConnected;
  return useCallback(
    async (args) => {
      if (!canReach) throw new Error("You're offline. Connect to the internet to do this.");
      return mutate(args);
    },
    [canReach, mutate]
  );
}

/** True once the server has answered, rather than this device's copy. */
export const useIsLive = (): boolean => useOffline().isLive;

export function useSyncStatus() {
  const { ops, isLive, isConnected, change } = useOffline();
  return {
    isOnline: isLive && isConnected,
    waiting: ops.filter((op) => !op.error).length,
    failed: ops.filter((op) => op.error),
    retry: (id: string) => change((all) => patchOp(all, id, { error: undefined })),
    discard: (id: string) => change((all) => removeOp(all, id)),
  };
}
