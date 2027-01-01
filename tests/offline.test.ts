import { describe, expect, it } from 'vitest';
import {
  applyToFeed,
  applyToGroup,
  applyToGroupList,
  isLocalId,
  PendingOp,
  queueAdd,
  queueDelete,
  queueUpdate,
  removeOp,
  sendPending,
  uniqueTimestamp,
} from '../src/offline/pending';

const expense = (amount: number, extra = {}) => ({
  title: 'Tacos',
  amount,
  currency: 'ALL',
  amountInALL: amount,
  amountInGroupCurrency: amount,
  paidByMemberId: 'me',
  splitType: 'equal',
  splits: [
    { memberId: 'me', amountALL: amount / 2, amountGroup: amount / 2 },
    { memberId: 'gael', amountALL: amount / 2, amountGroup: amount / 2 },
  ],
  timestamp: 1_700_000_000_123,
  ...extra,
});
const payment = { fromMemberId: 'gael', toMemberId: 'me', amount: 30, amountALL: 30, amountInGroupCurrency: 30, currency: 'ALL' };
const group = (expenses: any[] = [], settlements: any[] = []) => ({
  group: { _id: 'g', name: 'Trip', currency: 'ALL' },
  members: [{ _id: 'me', name: 'Emmett', userId: 'u1' }, { _id: 'gael', name: 'Gael' }],
  expenses,
  settlements,
});

/** A stand-in server that can lose its answer, as a dropped connection or closed app would. */
function fakeServer() {
  const state = {
    online: true,
    loseNextAnswer: false,
    refuse: false,
    ops: [] as PendingOp[],
    expenses: [] as any[],
    settlements: [] as any[],
    calls: [] as string[],
  };
  let n = 0;
  const env = {
    read: () => state.ops,
    write: (change: (ops: PendingOp[]) => PendingOp[]) => {
      state.ops = JSON.parse(JSON.stringify(change(state.ops)));
    },
    canSend: () => state.online,
    fetchGroup: async () => group(state.expenses, state.settlements),
    send: async (op: PendingOp) => {
      state.calls.push(op.kind);
      if (state.refuse) throw new Error('Nope');
      const list = op.kind.endsWith('Expense') ? state.expenses : state.settlements;
      if (op.kind.startsWith('add')) {
        const _id = `real${++n}`;
        list.push({ _id, ...op.args });
        if (state.loseNextAnswer) {
          state.loseNextAnswer = false;
          state.online = false;
          return new Promise<string>(() => {});
        }
        return _id;
      }
      const i = list.findIndex((r) => r._id === op.targetId);
      if (i < 0) throw new Error('Not found');
      if (op.kind.startsWith('delete')) list.splice(i, 1);
      else list[i] = { ...list[i], ...op.args };
      return undefined;
    },
  };
  return { state, env };
}

describe('changes made offline', () => {
  it('show up straight away, with balances', () => {
    const ops = queueAdd([], 'addExpense', 'g', expense(100));
    const shown = applyToGroup(group(), ops);
    expect(shown.expenses).toHaveLength(1);
    expect(shown.expenses[0].pending).toBe(true);

    const list = [{ _id: 'g', myNetBalanceALL: 10, myNetBalanceGroup: 10 }, { _id: 'other', myNetBalanceALL: 5 }];
    const both = queueAdd(ops, 'addSettlement', 'g', payment);
    const [g, other] = applyToGroupList(list, both, 'u1', () => group());
    expect(g).toMatchObject({ myNetBalanceALL: 30, myNetBalanceGroup: 30 });
    expect(other).toBe(list[1]);

    const feed = applyToFeed([], both, 'u1', () => group()) as any[];
    expect(feed.map((a) => a.title).sort()).toEqual(['Gael paid Emmett', 'Tacos']);
  });

  it('sync in order and then disappear from the waiting list', async () => {
    const { state, env } = fakeServer();
    state.online = false;
    env.write((o) => queueAdd(o, 'addExpense', 'g', expense(100)));
    env.write((o) => queueAdd(o, 'addSettlement', 'g', payment));
    await sendPending(env);
    expect(state.calls).toEqual([]);
    state.online = true;
    await sendPending(env);
    expect(state.calls).toEqual(['addExpense', 'addSettlement']);
    expect(state.ops).toEqual([]);
  });

  it('send only the final version of something edited before it was sent', async () => {
    const { state, env } = fakeServer();
    env.write((o) => queueAdd(o, 'addExpense', 'g', expense(100)));
    env.write((o) => queueUpdate(o, 'updateExpense', 'g', o[0].targetId, { ...expense(80), customAccountId: null }));
    await sendPending(env);
    expect(state.calls).toEqual(['addExpense']);
    expect(state.expenses[0].amount).toBe(80);
    expect(state.expenses[0]).not.toHaveProperty('customAccountId');
  });

  it('send nothing for something added and deleted offline', () => {
    const ops = queueAdd([], 'addExpense', 'g', expense(100));
    expect(queueDelete(ops, 'deleteExpense', 'g', ops[0].targetId)).toEqual([]);
  });

  it('edit and delete records the server already has', async () => {
    const { state, env } = fakeServer();
    state.expenses.push({ _id: 'x', ...expense(100) }, { _id: 'y', ...expense(10, { timestamp: 5 }) });
    env.write((o) => queueUpdate(o, 'updateExpense', 'g', 'x', expense(60)));
    env.write((o) => queueDelete(o, 'deleteExpense', 'g', 'y'));
    const shown = applyToGroup(group(state.expenses), state.ops);
    expect(shown.expenses.map((e: any) => [e._id, e.amount])).toEqual([['x', 60]]);
    await sendPending(env);
    expect(state.expenses.map((e) => [e._id, e.amount])).toEqual([['x', 60]]);
    expect(state.ops).toEqual([]);
  });
});

describe('when the app closes before the server answers', () => {
  it('never adds the expense twice, and later edits still land on it', async () => {
    const { state, env } = fakeServer();
    env.write((o) => queueAdd(o, 'addExpense', 'g', expense(100)));
    state.loseNextAnswer = true;
    void sendPending(env); // never finishes, like a closed app
    await new Promise((r) => setTimeout(r));
    expect(state.expenses).toHaveLength(1);
    expect(state.ops[0].attempted).toBe(true);
    // Shown once, not as both the server's copy and the waiting one.
    expect(applyToGroup(group(state.expenses), state.ops).expenses).toHaveLength(1);

    env.write((o) => queueUpdate(o, 'updateExpense', 'g', o[0].targetId, expense(70)));
    state.online = true;
    await sendPending(env);
    expect(state.calls).toEqual(['addExpense', 'updateExpense']);
    expect(state.expenses).toHaveLength(1);
    expect(state.expenses[0].amount).toBe(70);
    expect(state.ops).toEqual([]);
  });

  it('sends it again if it never arrived', async () => {
    const { state, env } = fakeServer();
    env.write((o) => queueAdd(o, 'addExpense', 'g', expense(100)).map((op) => ({ ...op, attempted: true })));
    await sendPending(env);
    expect(state.expenses).toHaveLength(1);
    expect(state.ops).toEqual([]);
  });

  it('keeps two identical expenses on the same past day apart', () => {
    const noon = new Date(2026, 0, 5, 12).getTime();
    const a = uniqueTimestamp(noon);
    expect(a).toBeGreaterThan(noon);
    expect(a - noon).toBeLessThan(60_000);
    expect(a % 1000 === 0 && uniqueTimestamp(a) === a).toBe(false);
    expect(uniqueTimestamp(1234)).toBe(1234);
  });
});

describe('when the server refuses a change', () => {
  it('keeps it, still sends the others, and lets it be fixed or removed', async () => {
    const { state, env } = fakeServer();
    env.write((o) => queueAdd(o, 'addExpense', 'g', expense(100)));
    state.refuse = true;
    await sendPending(env);
    expect(state.ops[0]).toMatchObject({ error: 'Nope', attempted: false });
    expect(isLocalId(state.ops[0].targetId)).toBe(true);

    state.refuse = false;
    env.write((o) => queueAdd(o, 'addSettlement', 'g', payment));
    await sendPending(env);
    expect(state.settlements).toHaveLength(1);
    expect(state.ops).toHaveLength(1);
    expect(removeOp(state.ops, state.ops[0].id)).toEqual([]);

    env.write((o) => queueUpdate(o, 'updateExpense', 'g', o[0].targetId, expense(90)));
    await sendPending(env);
    expect(state.expenses[0].amount).toBe(90);
    expect(state.ops).toEqual([]);
  });
});

describe('when checking for an earlier try fails', () => {
  it('still checks again next time instead of adding a duplicate', async () => {
    const { state, env } = fakeServer();
    env.write((o) => queueAdd(o, 'addExpense', 'g', expense(100)));
    state.loseNextAnswer = true;
    void sendPending(env);
    await new Promise((r) => setTimeout(r));
    state.online = true;
    await sendPending({ ...env, fetchGroup: async () => { throw new Error('Busy'); } });
    expect(state.ops[0]).toMatchObject({ attempted: true, error: 'Busy' });
    env.write((o) => o.map((op) => ({ ...op, error: undefined })));
    await sendPending(env);
    expect(state.expenses).toHaveLength(1);
    expect(state.ops).toEqual([]);
  });
});
