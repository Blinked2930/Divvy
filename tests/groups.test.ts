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

/** The same, once Ben has claimed a name and can use the group. */
async function setupWithBen() {
  const s = await setup();
  await s.ben.mutation(api.groups.claimMember, { memberId: s.benId });
  return s;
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
    const s = await setupWithBen();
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
    const s = await setupWithBen();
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

describe('who can see and change a group', () => {
  async function full() {
    const s = await setupWithBen();
    // An unclaimed name used to open the whole group to anyone.
    await s.ana.mutation(api.groups.addMember, { groupId: s.groupId, name: 'Cam' });
    const expenseId = await s.ana.mutation(api.groups.addExpense, dinner(s));
    const payment = {
      fromMemberId: s.benId,
      toMemberId: s.anaId,
      currency: 'ALL',
      amountALL: 2000,
    };
    const settlementId = await s.ben.mutation(api.groups.settleGroupDebt, {
      groupId: s.groupId,
      ...payment,
    });
    return { ...s, expenseId, settlementId, payment };
  }
  type User = Setup['ana'];
  const visitors: [string, (s: Setup) => User][] = [
    ['someone signed out', (s) => s.t as unknown as User],
    // Same display name as an unclaimed member: a name is not proof.
    ['a signed-in stranger', (s) => s.t.withIdentity({ subject: 'user_eve', name: 'Cam' })],
  ];

  it.each(visitors)('shows nothing to %s', async (_who, as) => {
    const s = await full();
    const { groupId } = s;
    const user = as(s);
    expect(await user.query(api.groups.getGroupDetails, { groupId })).toBeNull();
    // Older app versions could pass someone else's id. It must not matter.
    for (const args of [{}, { userId: 'user_ana', includeArchived: true }]) {
      expect(await user.query(api.groups.getMyGroups, args)).toEqual([]);
      expect(await user.query(api.groups.listGroups, args)).toEqual([]);
      expect(await user.query(api.groups.getAllMyGroupDetails, args)).toEqual([]);
    }
    expect(await user.query(api.groups.getActivityFeed, { userId: 'user_ana' })).toEqual([]);
  });

  it.each(visitors)('lets %s change nothing', async (_who, as) => {
    const s = await full();
    const { groupId, expenseId, settlementId, payment } = s;
    const user = as(s);
    const { groupId: _groupId, ...edit } = dinner(s, { title: 'Hacked' });
    const everything = () =>
      s.t.run(async (ctx) => [
        await ctx.db.query('groups').collect(),
        await ctx.db.query('groupMembers').collect(),
        await ctx.db.query('groupExpenses').collect(),
        await ctx.db.query('groupSettlements').collect(),
      ]);
    const before = await everything();

    const attempts = {
      addMember: () => user.mutation(api.groups.addMember, { groupId, name: 'Eve', userId: 'user_eve' }),
      addExpense: () => user.mutation(api.groups.addExpense, dinner(s)),
      addGroupExpense: () => user.mutation(api.groups.addGroupExpense, dinner(s)),
      updateExpense: () => user.mutation(api.groups.updateExpense, { expenseId, ...edit }),
      deleteExpense: () => user.mutation(api.groups.deleteExpense, { expenseId }),
      settleGroupDebt: () => user.mutation(api.groups.settleGroupDebt, { groupId, ...payment }),
      addSettlement: () => user.mutation(api.groups.addSettlement, { groupId, ...payment }),
      updateSettlement: () => user.mutation(api.groups.updateSettlement, { settlementId, ...payment }),
      deleteSettlement: () => user.mutation(api.groups.deleteSettlement, { settlementId }),
      archiveGroup: () => user.mutation(api.groups.archiveGroup, { groupId }),
      unarchiveGroup: () => user.mutation(api.groups.unarchiveGroup, { groupId }),
      deleteGroup: () => user.mutation(api.groups.deleteGroup, { groupId }),
      updateGroupSettings: () =>
        user.mutation(api.groups.updateGroupSettings, {
          groupId,
          name: 'Hacked',
          currency: 'EUR',
          allowedCurrencies: [],
        }),
    };
    for (const [name, attempt] of Object.entries(attempts)) {
      await expect(attempt(), name).rejects.toThrow(/signed in|not a member|Only the group owner/);
    }
    expect(await everything()).toEqual(before);
  });

  it('needs an account to create, join or look up a group', async () => {
    const s = await setup();
    const code = { groupIdOrCode: s.inviteCode };
    expect(await s.t.query(api.groups.getUnclaimedMembers, code)).toBeNull();
    await expect(s.t.mutation(api.groups.joinGroup, { ...code, memberName: 'Eve' })).rejects.toThrow('signed in');
    await expect(
      s.t.mutation(api.groups.createGroup, { name: 'Trip', currency: 'ALL', memberName: 'Eve' })
    ).rejects.toThrow('signed in');
  });

  it('opens up once you claim your name from an invite', async () => {
    const s = await setup();
    expect(await s.ben.query(api.groups.getMyGroups, {})).toEqual([]);
    const invite = await s.ben.query(api.groups.getUnclaimedMembers, { groupIdOrCode: s.inviteCode });
    expect(invite).toMatchObject({ groupName: 'Flat', unclaimedMembers: [{ name: 'Ben' }] });
    await s.ben.mutation(api.groups.claimMember, { memberId: invite!.unclaimedMembers[0]._id });
    expect(await s.ben.query(api.groups.getMyGroups, {})).toMatchObject([{ name: 'Flat', isOwner: false }]);
  });

  it('gives members the full picture, with the right balances', async () => {
    const s = await full();
    await s.ben.mutation(api.groups.deleteSettlement, { settlementId: s.settlementId });
    const balance = async (user: User) => (await user.query(api.groups.getMyGroups, {}))[0].myNetBalanceALL;
    expect(await balance(s.ana)).toBe(2000);
    expect(await balance(s.ben)).toBe(-2000);
    expect(await s.ben.query(api.groups.getAllMyGroupDetails, {})).toMatchObject([
      { group: { name: 'Flat' }, expenses: [{ title: 'Dinner' }], settlements: [] },
    ]);
    expect(await s.ben.query(api.groups.getActivityFeed, {})).toMatchObject([
      { title: 'Dinner', actorName: 'Ana', myShareALL: 2000, youPaid: false },
    ]);
  });

  it('hides archived groups unless asked, and members can bring them back', async () => {
    const s = await full();
    const { groupId } = s;
    await s.ben.mutation(api.groups.archiveGroup, { groupId });
    expect(await s.ana.query(api.groups.getMyGroups, {})).toEqual([]);
    expect(await s.ana.query(api.groups.getMyGroups, { includeArchived: true })).toHaveLength(1);
    await s.ana.mutation(api.groups.unarchiveGroup, { groupId });
    expect(await s.ana.query(api.groups.getMyGroups, {})).toHaveLength(1);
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
