// @vitest-environment edge-runtime
// Runs the real Convex functions against an in-memory database. Nothing live is touched.
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';
import schema from '../convex/schema';

const modules = import.meta.glob('../convex/**/*.*s');

// Notifications are queued on a timer. Frozen time means none are ever sent.
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

async function setup(currency = 'ALL') {
  const t = convexTest(schema, modules);
  const ana = t.withIdentity({ subject: 'user_ana' });
  const ben = t.withIdentity({ subject: 'user_ben' });
  const { groupId, inviteCode, memberId: anaId } = await ana.mutation(api.groups.createGroup, {
    name: 'Flat',
    currency,
    memberName: 'Ana',
    additionalMembers: ['Ben'],
  });
  const details = async () => (await ana.query(api.groups.getGroupDetails, { groupId }))!;
  const benId = (await details()).members.find((m) => m.name === 'Ben')!._id;
  return { t, ana, ben, groupId, inviteCode, anaId, benId, details };
}

type Setup = Awaited<ReturnType<typeof setup>>;
const dinner = ({ groupId, anaId, benId }: Setup, over: object = {}) => ({
  groupId,
  title: 'Dinner',
  amount: 3000,
  currency: 'ALL',
  amountInALL: 3000,
  paidByMemberId: anaId,
  splitType: 'exact' as const,
  splits: [
    { memberId: anaId, amountALL: 1000 },
    { memberId: benId, amountALL: 2000 },
  ],
  ...over,
});

describe('expenses', () => {
  it('saves a bill and its shares', async () => {
    const s = await setup();
    await s.ana.mutation(api.groups.addExpense, dinner(s));
    const [saved] = (await s.details()).expenses;
    expect(saved).toMatchObject({ amountInALL: 3000, amountInGroupCurrency: 3000, paidWith: 'Card' });
    expect(saved.splits.map((x) => x.amountGroup)).toEqual([1000, 2000]);
  });

  it('refuses shares that do not add up, and amounts of zero', async () => {
    const s = await setup();
    const add = (over: object) => s.ana.mutation(api.groups.addExpense, dinner(s, over));
    await expect(add({ splits: [{ memberId: s.anaId, amountALL: 1000 }] })).rejects.toThrow('do not sum');
    await expect(add({ payers: [{ memberId: s.anaId, amountALL: 1000 }] })).rejects.toThrow('do not sum');
    await expect(add({ amount: 0, amountInALL: 0 })).rejects.toThrow('greater than 0');
    await expect(add({ currency: 'EURO' })).rejects.toThrow('Invalid currency');
    expect((await s.details()).expenses).toEqual([]);
  });

  it('splits lek bills to the cent in a euro group', async () => {
    const s = await setup('EUR');
    await s.ana.mutation(
      api.groups.addExpense,
      dinner(s, {
        amount: 1000,
        amountInALL: 1000,
        amountInGroupCurrency: 10.01,
        splits: [
          { memberId: s.anaId, amountALL: 500 },
          { memberId: s.benId, amountALL: 500 },
        ],
      })
    );
    const [saved] = (await s.details()).expenses;
    const shares = saved.splits.map((x) => x.amountGroup!).sort();
    expect(saved.amountInGroupCurrency).toBe(10.01);
    expect(shares).toEqual([5, 5.01]);
  });

  it('updates and deletes', async () => {
    const s = await setup();
    const expenseId = await s.ana.mutation(api.groups.addExpense, dinner(s, { customAccountId: 'rev' }));
    const { groupId: _groupId, ...edit } = dinner(s, { title: 'Lunch', paidByMemberId: s.benId });
    await s.ana.mutation(api.groups.updateExpense, { expenseId, ...edit });
    expect((await s.details()).expenses).toMatchObject([
      { title: 'Lunch', paidByMemberId: s.benId, customAccountId: 'rev' },
    ]);
    await s.ana.mutation(api.groups.deleteExpense, { expenseId });
    expect((await s.details()).expenses).toEqual([]);
  });
});

describe('settling up', () => {
  it('saves, corrects and removes a payment', async () => {
    const s = await setup();
    const pay = { fromMemberId: s.benId, toMemberId: s.anaId, currency: 'ALL' };
    const settlementId = await s.ben.mutation(api.groups.settleGroupDebt, {
      groupId: s.groupId,
      ...pay,
      amountALL: 2000,
    });
    await s.ben.mutation(api.groups.updateSettlement, { settlementId, ...pay, amountALL: 1500 });
    expect((await s.details()).settlements).toMatchObject([
      { amountALL: 1500, amountInGroupCurrency: 1500, paidWith: 'Cash' },
    ]);
    await s.ben.mutation(api.groups.deleteSettlement, { settlementId });
    expect((await s.details()).settlements).toEqual([]);
  });

  it('refuses a payment of zero', async () => {
    const s = await setup();
    await expect(
      s.ben.mutation(api.groups.settleGroupDebt, {
        groupId: s.groupId,
        fromMemberId: s.benId,
        toMemberId: s.anaId,
        currency: 'ALL',
        amountALL: 0,
      })
    ).rejects.toThrow('greater than 0');
  });
});

describe('groups and members', () => {
  it('joins by invite code once, however often it is opened', async () => {
    const s = await setup();
    const join = () =>
      s.ben.mutation(api.groups.joinGroup, {
        groupIdOrCode: ` ${s.inviteCode.toLowerCase()} `,
        memberName: 'Benny',
      });
    const first = await join();
    expect(await join()).toEqual(first);
    expect((await s.details()).members).toHaveLength(3);
    await expect(
      s.ben.mutation(api.groups.joinGroup, { groupIdOrCode: 'NOPE', memberName: 'Ben' })
    ).rejects.toThrow('not found');
  });

  it('lets one person claim a name, and only one', async () => {
    const s = await setup();
    await expect(s.t.mutation(api.groups.claimMember, { memberId: s.benId })).rejects.toThrow('signed in');
    await expect(s.ana.mutation(api.groups.claimMember, { memberId: s.benId })).rejects.toThrow(
      'already claimed'
    );
    await s.ben.mutation(api.groups.claimMember, { memberId: s.benId });
    const cam = s.t.withIdentity({ subject: 'user_cam' });
    await expect(cam.mutation(api.groups.claimMember, { memberId: s.benId })).rejects.toThrow(
      'claimed by another user'
    );
  });

  it('refuses a second group with the same name', async () => {
    const s = await setup();
    await expect(
      s.ana.mutation(api.groups.createGroup, { name: ' flat ', currency: 'ALL', memberName: 'Ana' })
    ).rejects.toThrow('already own');
  });

  it('lets only the owner delete a group, and leaves other groups alone', async () => {
    const s = await setup();
    await s.ana.mutation(api.groups.addExpense, dinner(s));
    const other = await s.ana.mutation(api.groups.createGroup, {
      name: 'Trip',
      currency: 'EUR',
      memberName: 'Ana',
    });
    await expect(s.ben.mutation(api.groups.deleteGroup, { groupId: s.groupId })).rejects.toThrow('Only the group owner');
    await s.ana.mutation(api.groups.deleteGroup, { groupId: s.groupId });
    const left = await s.t.run(async (ctx) => ({
      groups: await ctx.db.query('groups').collect(),
      members: await ctx.db.query('groupMembers').collect(),
      expenses: await ctx.db.query('groupExpenses').collect(),
    }));
    expect(left.groups.map((g) => g._id)).toEqual([other.groupId]);
    expect(left.members.map((m) => m.groupId)).toEqual([other.groupId]);
    expect(left.expenses).toEqual([]);
  });
});

describe('expense notifications', () => {
  const subscribe = (user: Setup['ben'], endpoint: string) =>
    user.mutation(api.notifications.savePushSubscription, { endpoint, p256dh: 'k', auth: 'a' });

  it('tells the others, not the person who added it', async () => {
    const s = await setup();
    await s.ben.mutation(api.groups.claimMember, { memberId: s.benId });
    await subscribe(s.ana, 'https://web.push.apple.com/ana');
    await subscribe(s.ben, 'https://web.push.apple.com/ben');
    const expenseId: Id<'groupExpenses'> = await s.ana.mutation(api.groups.addExpense, dinner(s));
    const messages = await s.t.query(internal.notifications.getExpenseMessages, {
      expenseId,
      actorUserId: 'user_ana',
    });
    expect(messages).toMatchObject([
      {
        subscription: { endpoint: 'https://web.push.apple.com/ben' },
        payload: { title: 'Flat', body: 'Ana added Dinner · 3,000 ALL\nYour share: 2,000 ALL' },
      },
    ]);
  });

  it('only accepts real push services', async () => {
    const s = await setup();
    await expect(subscribe(s.ben, 'https://push.apple.com.evil.example/x')).rejects.toThrow("isn't supported");
    await expect(subscribe(s.ben, 'http://web.push.apple.com/x')).rejects.toThrow("isn't supported");
  });
});
