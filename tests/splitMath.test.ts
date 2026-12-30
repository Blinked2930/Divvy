import { describe, expect, it } from 'vitest';
import { allocateByShares, reconstructSharesFromAmounts } from '../src/utils/splitMath';

const cents = (split: Record<string, number>) =>
  Object.values(split).reduce((s, v) => s + Math.round(v * 100), 0);

describe('splitting a bill', () => {
  it('gives the leftover cent to someone instead of losing it', () => {
    expect(allocateByShares(100, { a: 1, b: 1, c: 1 })).toEqual({ a: 33.34, b: 33.33, c: 33.33 });
  });

  it('follows the shares and leaves out anyone with none', () => {
    expect(allocateByShares(90, { a: 2, b: 1, c: 0 })).toEqual({ a: 60, b: 30 });
    expect(allocateByShares(90, { a: 0 })).toEqual({});
  });

  it('handles zero and refunds', () => {
    expect(allocateByShares(0, { a: 1, b: 1 })).toEqual({ a: 0, b: 0 });
    expect(allocateByShares(-10, { a: 1, b: 1, c: 1 })).toEqual({ a: -3.34, b: -3.33, c: -3.33 });
  });

  it('always adds up to the exact total', () => {
    for (const total of [0.01, 0.05, 1, 9.99, 100, 1234.56, 99999.99]) {
      for (let people = 1; people <= 12; people++) {
        const weights = Object.fromEntries(
          Array.from({ length: people }, (_, i) => [`m${i}`, 1 + ((i * 7) % 4) / 2])
        );
        expect(cents(allocateByShares(total, weights))).toBe(Math.round(total * 100));
      }
    }
  });

  it('recovers whole shares from saved amounts', () => {
    const split = allocateByShares(100, { a: 1, b: 2, c: 3 });
    const saved = Object.entries(split).map(([memberId, amountALL]) => ({ memberId, amountALL }));
    expect(reconstructSharesFromAmounts([...saved, { memberId: 'd', amountALL: 0 }])).toEqual({
      a: 1,
      b: 2,
      c: 3,
      d: 0,
    });
  });
});
