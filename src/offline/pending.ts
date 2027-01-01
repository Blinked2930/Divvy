// src/offline/pending.ts
//
// Changes made on this device that the server hasn't confirmed yet. This file is
// plain logic (no React, no network) so it can be tested on its own.

export type OpKind =
  | 'addExpense'
  | 'updateExpense'
  | 'deleteExpense'
  | 'addSettlement'
  | 'updateSettlement'
  | 'deleteSettlement';

export interface PendingOp {
  id: string;
  kind: OpKind;
  groupId: string;
  /** The record this is about. For an add, a made-up id until the server gives a real one. */
  targetId: string;
  /** What the server call takes, without the record id. */
  args: Record<string, any>;
  /** It may already have reached the server, so it must not change or be sent blindly again. */
  attempted?: boolean;
  /** The server said no. Waits for the person to retry or remove it. */
  error?: string;
}

export const LOCAL_ID_PREFIX = 'local:';
export const isLocalId = (id: unknown): boolean =>
  typeof id === 'string' && id.startsWith(LOCAL_ID_PREFIX);

const newId = () => `${LOCAL_ID_PREFIX}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const isAdd = (op: PendingOp) => op.kind === 'addExpense' || op.kind === 'addSettlement';
const isExpenseOp = (op: PendingOp) => op.kind.endsWith('Expense');

/**
 * Adds are recognised on the server by their exact time, so each needs its own.
 * Past dates are all saved as noon; spread those over the following minute.
 */
export function uniqueTimestamp(timestamp: number | undefined, now = Date.now()): number {
  const ts = timestamp ?? now;
  return ts % 1000 === 0 ? ts + 1 + Math.floor(Math.random() * 59_998) : ts;
}

export function queueAdd(
  ops: PendingOp[],
  kind: 'addExpense' | 'addSettlement',
  groupId: string,
  args: Record<string, any>
): PendingOp[] {
  return [
    ...ops,
    {
      id: newId(),
      kind,
      groupId,
      targetId: newId(),
      args: { ...args, timestamp: uniqueTimestamp(args.timestamp) },
    },
  ];
}

export function queueUpdate(
  ops: PendingOp[],
  kind: 'updateExpense' | 'updateSettlement',
  groupId: string,
  targetId: string,
  args: Record<string, any>
): PendingOp[] {
  // Not sent yet: change what will be sent, so the group only ever hears of the final version.
  const index = ops.findIndex(
    (op) => op.targetId === targetId && !op.attempted && (isAdd(op) || op.kind === kind)
  );
  if (index >= 0) {
    const op = ops[index];
    const merged: Record<string, any> = { ...op.args, ...args };
    if (isAdd(op)) {
      if (merged.customAccountId === null) delete merged.customAccountId;
      merged.timestamp = uniqueTimestamp(args.timestamp ?? op.args.timestamp);
    }
    return ops.map((o, i) => (i === index ? { ...op, args: merged, error: undefined } : o));
  }
  return [...ops, { id: newId(), kind, groupId, targetId, args }];
}

export function queueDelete(
  ops: PendingOp[],
  kind: 'deleteExpense' | 'deleteSettlement',
  groupId: string,
  targetId: string
): PendingOp[] {
  const neverSent = ops.some((op) => op.targetId === targetId && isAdd(op) && !op.attempted);
  const rest = ops.filter((op) => op.targetId !== targetId || op.attempted);
  return neverSent ? rest : [...rest, { id: newId(), kind, groupId, targetId, args: {} }];
}

/** Drops a change, along with anything that was waiting on it. */
export function removeOp(ops: PendingOp[], opId: string): PendingOp[] {
  const op = ops.find((o) => o.id === opId);
  if (!op) return ops;
  return ops.filter((o) => o.id !== opId && !(isAdd(op) && o.targetId === op.targetId));
}

/** The server took it. Later changes to the same new record now need its real id. */
export function completeOp(ops: PendingOp[], opId: string, realId?: string): PendingOp[] {
  const op = ops.find((o) => o.id === opId);
  return ops
    .filter((o) => o.id !== opId)
    .map((o) => (op && realId && o.targetId === op.targetId ? { ...o, targetId: realId } : o));
}

export function patchOp(ops: PendingOp[], opId: string, patch: Partial<PendingOp>): PendingOp[] {
  return ops.map((o) => (o.id === opId ? { ...o, ...patch } : o));
}

/** The next change to send. Anything behind a rejected change to the same record waits with it. */
export function nextOp(ops: PendingOp[]): PendingOp | undefined {
  const blocked = new Set<string>();
  for (const op of ops) {
    if (op.error) blocked.add(op.targetId);
    else if (!blocked.has(op.targetId)) return op;
  }
  return undefined;
}

/** The server's copy of an add, if it got there even though we never heard back. */
export function findOnServer(op: PendingOp, details: any): any | undefined {
  const list = isExpenseOp(op) ? details?.expenses : details?.settlements;
  return list?.find((r: any) => r.timestamp === op.args.timestamp);
}

/** A group as it will look once everything waiting has synced. */
export function applyToGroup<T>(details: T, ops: PendingOp[]): T {
  const base = details as any;
  if (!base) return details;
  const mine = ops.filter((op) => op.groupId === base.group._id);
  if (mine.length === 0) return details;

  let expenses: any[] = base.expenses ?? [];
  let settlements: any[] = base.settlements ?? [];
  const change = (list: any[], op: PendingOp): any[] => {
    if (isAdd(op)) {
      // Just arrived from the server; don't show it twice.
      if (findOnServer(op, base)) return list;
      return [
        ...list,
        { ...op.args, _id: op.targetId, groupId: op.groupId, createdAt: op.args.timestamp, pending: true },
      ];
    }
    if (op.kind.startsWith('delete')) return list.filter((r) => r._id !== op.targetId);
    const args = { ...op.args };
    if (args.timestamp === undefined) delete args.timestamp;
    return list.map((r) => (r._id === op.targetId ? { ...r, ...args, pending: true } : r));
  };
  for (const op of mine) {
    if (isExpenseOp(op)) expenses = change(expenses, op);
    else settlements = change(settlements, op);
  }
  const newestFirst = (a: any, b: any) => b.timestamp - a.timestamp;
  return {
    ...base,
    expenses: [...expenses].sort(newestFirst),
    settlements: [...settlements].sort(newestFirst),
  };
}

function netOf(details: any, memberId: string): { all: number; group: number } {
  let all = 0;
  let group = 0;
  const add = (amountALL: number, amountGroup: number | undefined, sign: 1 | -1) => {
    all += sign * amountALL;
    group += sign * (amountGroup ?? amountALL);
  };
  for (const e of details.expenses) {
    if (e.payers?.length) {
      for (const p of e.payers) if (p.memberId === memberId) add(p.amountALL, p.amountGroup, 1);
    } else if (e.paidByMemberId === memberId) {
      add(e.amountInALL, e.amountInGroupCurrency, 1);
    }
    for (const s of e.splits) if (s.memberId === memberId) add(s.amountALL, s.amountGroup, -1);
  }
  for (const s of details.settlements) {
    if (s.fromMemberId === memberId) add(s.amountALL, s.amountInGroupCurrency, 1);
    if (s.toMemberId === memberId) add(s.amountALL, s.amountInGroupCurrency, -1);
  }
  return { all, group };
}

type DetailsLookup = (groupId: string) => any | undefined;

/** The group list, with your balances moved by whatever is waiting. */
export function applyToGroupList<T>(groups: T, ops: PendingOp[], userId: string, lookup: DetailsLookup): T {
  if (!Array.isArray(groups) || ops.length === 0) return groups;
  const cents = (n: number) => Math.round(n * 100) / 100;
  return groups.map((g: any) => {
    if (!ops.some((op) => op.groupId === g._id)) return g;
    const before = lookup(g._id);
    const me = before?.members.find((m: any) => m.userId === userId);
    if (!me) return g;
    const from = netOf(before, me._id);
    const to = netOf(applyToGroup(before, ops), me._id);
    return {
      ...g,
      myNetBalanceALL: cents((g.myNetBalanceALL ?? 0) + to.all - from.all),
      myNetBalanceGroup: cents((g.myNetBalanceGroup ?? 0) + to.group - from.group),
    };
  }) as T;
}

/** The activity list, with waiting changes included. */
export function applyToFeed<T>(feed: T, ops: PendingOp[], userId: string, lookup: DetailsLookup): T {
  if (!Array.isArray(feed) || ops.length === 0) return feed;
  const items = new Map<string, any>(feed.map((a: any) => [a.id, a]));
  for (const groupId of new Set(ops.map((op) => op.groupId))) {
    const base = lookup(groupId);
    if (!base) continue;
    const after = applyToGroup(base, ops) as any;
    const nameOf = (id: string) => base.members.find((m: any) => m._id === id)?.name ?? 'Someone';
    const me = base.members.find((m: any) => m.userId === userId)?._id;
    for (const op of ops) {
      if (op.groupId === groupId && op.kind.startsWith('delete')) items.delete(op.targetId);
    }
    const common = { groupId, groupName: base.group.name, groupCurrency: base.group.currency };
    for (const e of after.expenses) {
      if (!e.pending) continue;
      const payers = (e.payers ?? []).filter((p: any) => p.amountALL > 0).map((p: any) => nameOf(p.memberId));
      items.set(e._id, {
        ...items.get(e._id),
        ...e,
        ...common,
        id: e._id,
        type: 'expense',
        myShareALL: e.splits.find((s: any) => s.memberId === me)?.amountALL ?? 0,
        actorName: payers.length > 1 ? payers.join(' & ') : nameOf(e.paidByMemberId),
      });
    }
    for (const s of after.settlements) {
      if (!s.pending) continue;
      const from = nameOf(s.fromMemberId);
      items.set(s._id, {
        ...items.get(s._id),
        ...s,
        ...common,
        id: s._id,
        type: 'settlement',
        title: `${from} paid ${nameOf(s.toMemberId)}`,
        actorName: from,
      });
    }
  }
  return [...items.values()].sort((a, b) => b.timestamp - a.timestamp) as T;
}

/** What the sender needs from the outside world. */
export interface SyncEnv {
  read: () => PendingOp[];
  write: (change: (ops: PendingOp[]) => PendingOp[]) => void;
  /** False while there is no connection or sign-in. Sending then waits. */
  canSend: () => boolean;
  /** Runs the server call. Resolves with the new id for an add; rejects only if the server refused. */
  send: (op: PendingOp) => Promise<string | undefined>;
  fetchGroup: (groupId: string) => Promise<any>;
  /** A new record now has its real id. */
  onSynced?: (localId: string, realId: string) => void;
}

/** Sends everything waiting, oldest first. */
export async function sendPending(env: SyncEnv): Promise<void> {
  for (let op = nextOp(env.read()); op && env.canSend(); op = nextOp(env.read())) {
    const { id } = op;
    // Until we know whether an earlier try arrived, it must never be sent blindly.
    let attempted = Boolean(op.attempted);
    try {
      let realId: string | undefined;
      if (op.attempted && isAdd(op)) {
        realId = findOnServer(op, await env.fetchGroup(op.groupId))?._id;
      }
      if (!realId) {
        // Written first: if the app closes mid-send, the next launch knows to check.
        env.write((ops) => patchOp(ops, id, { attempted: true }));
        attempted = false; // From here, an error means the server itself said no.
        realId = await env.send(op);
      }
      if (realId) env.onSynced?.(op.targetId, realId);
      env.write((ops) => completeOp(ops, id, realId));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The server refused this change.';
      env.write((ops) => patchOp(ops, id, { attempted, error: message }));
    }
  }
}
