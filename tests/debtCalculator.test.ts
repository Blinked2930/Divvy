import { describe, expect, it } from 'vitest';
import {
  buildMemberMathLedgers,
  calculateBalances,
  calculateDirectPairwiseDebts,
  simplifyDebts,
} from '../src/utils/debtCalculator';
import { allocateByShares } from '../src/utils/splitMath';

const members = ['ana', 'ben', 'cam', 'dea'].map((id) => ({ _id: id, name: id }));

type Payers = Array<{ memberId: string; amountALL: number }>;
let nextId = 0;

const bill = (paidBy: string, splits: Record<string, number>, payers?: Payers) => {
  const total = Object.values(splits).reduce((s, v) => s + v, 0);
  return {
    _id: `x${++nextId}`,
    title: 'Bill',
    amount: total,
    amountInALL: total,
    paidByMemberId: paidBy,
    payers,
    splits: Object.entries(splits).map(([memberId, amountALL]) => ({ memberId, amountALL })),
  };
};
const paid = (from: string, to: string, amountALL: number) => ({
  _id: `s${++nextId}`,
  fromMemberId: from,
  toMemberId: to,
  amountALL,
});

const amount = (x: { amountALL: number }) => x.amountALL;
const pairwise = (bills: ReturnType<typeof bill>[], payments: ReturnType<typeof paid>[] = []) =>
  calculateDirectPairwiseDebts(members, bills, payments, amount, amount, amount).map((d) => [
    d.fromMemberId,
    d.toMemberId,
    d.amount,
  ]);

describe('who owes what', () => {
  const dinner = bill('ana', { ana: 100, ben: 100, cam: 100 });

  it('credits the payer and charges each share', () => {
    const b = calculateBalances(members, [dinner], []);
    expect(Object.fromEntries(b)).toEqual({ ana: 200, ben: -100, cam: -100, dea: 0 });
  });

  it('clears a debt once it is paid back', () => {
    const b = calculateBalances(members, [dinner], [paid('ben', 'ana', 100)]);
    expect(b.get('ben')).toBe(0);
    expect(b.get('ana')).toBe(100);
  });

  it('credits everyone who paid part of the bill', () => {
    const shared = bill('ana', { ana: 100, ben: 100, cam: 100 }, [
      { memberId: 'ana', amountALL: 200 },
      { memberId: 'ben', amountALL: 100 },
    ]);
    const b = calculateBalances(members, [shared], []);
    expect(Object.fromEntries(b)).toEqual({ ana: 100, ben: 0, cam: -100, dea: 0 });
  });

  it('nets debts between two people', () => {
    expect(pairwise([dinner])).toEqual([
      ['ben', 'ana', 100],
      ['cam', 'ana', 100],
    ]);
    expect(pairwise([dinner, bill('ben', { ana: 130 })])).toContainEqual(['ana', 'ben', 30]);
    expect(pairwise([dinner], [paid('ben', 'ana', 100)])).toEqual([['cam', 'ana', 100]]);
  });

  it('spreads a share over everyone who paid', () => {
    const shared = bill('ana', { ana: 100, ben: 100, cam: 100 }, [
      { memberId: 'ana', amountALL: 200 },
      { memberId: 'ben', amountALL: 100 },
    ]);
    // Ben owes Ana two thirds of a share, and Ana owes Ben one third of one.
    expect(pairwise([shared])).toEqual([
      ['ben', 'ana', 33.33],
      ['cam', 'ana', 66.67],
      ['cam', 'ben', 33.33],
    ]);
  });

  it('skips the middle person when simplifying', () => {
    // Ana owes Ben 50 and Ben owes Cam 50, so Ana can pay Cam directly.
    const b = calculateBalances(members, [bill('ben', { ana: 50 }), bill('cam', { ben: 50 })], []);
    expect(simplifyDebts(members, b)).toMatchObject([
      { fromMemberId: 'ana', toMemberId: 'cam', amountALL: 50 },
    ]);
  });
});

describe('a long messy group', () => {
  // Fixed seed: the same "random" history every run.
  let seed = 7;
  const pick = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
  const who = () => members[pick(4)]._id;

  const bills = Array.from({ length: 200 }, () => {
    const total = (1 + pick(500000)) / 100;
    const splits = allocateByShares(total, { ana: 1 + pick(3), ben: pick(3), cam: pick(3), dea: pick(2) });
    const payers = Object.entries(allocateByShares(total, { ana: pick(2), ben: 1 + pick(2) })).map(
      ([memberId, amountALL]) => ({ memberId, amountALL })
    );
    return bill(who(), splits, pick(3) === 0 ? payers : undefined);
  });
  const payments = Array.from({ length: 40 }, () => paid(who(), who(), 1 + pick(5000)));
  const balances = calculateBalances(members, bills, payments);

  it('never creates or loses money', () => {
    const total = [...balances.values()].reduce((s, v) => s + v, 0);
    expect(total).toBeCloseTo(0, 5);
  });

  it('leaves everyone at zero after the suggested payments', () => {
    const plan = simplifyDebts(members, balances);
    expect(plan.length).toBeLessThan(members.length);
    const after = calculateBalances(members, bills, [...payments, ...plan]);
    for (const left of after.values()) expect(Math.abs(left)).toBeLessThan(0.05);
  });

  it('shows the same balance in the detailed breakdown', () => {
    const ledgers = buildMemberMathLedgers(members, bills, payments, (e) => e.amountInALL, amount, amount, amount);
    for (const ledger of ledgers) expect(ledger.netBalance).toBeCloseTo(balances.get(ledger.memberId)!, 1);
  });
});
