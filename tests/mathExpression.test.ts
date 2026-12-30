import { describe, expect, it } from 'vitest';
import { evaluateExpression, resolveAmount } from '../src/utils/mathExpression';

describe('typing sums into the amount field', () => {
  it.each([
    ['2+3*4', 14],
    ['(2+3)*4', 20],
    ['10-2-3', 5],
    ['100÷4×2', 50],
    ['-5+10', 5],
    ['12+', 12],
    ['(10+5', 15],
    ['12,50', 12.5],
    ['1,200', 1200],
    ['1,200.50', 1200.5],
    ['1.200,50', 1200.5],
    ['1.200.000', 1200000],
  ])('%s is %d', (input, result) => {
    expect(evaluateExpression(input)).toBe(result);
  });

  it.each(['', 'abc', '5/0', '5)', '1.2.3', '2(3)'])('rejects "%s"', (input) => {
    expect(evaluateExpression(input)).toBeNull();
    expect(resolveAmount(input)).toBe('');
  });

  it('rounds to cents', () => {
    expect(resolveAmount('10/3')).toBe('3.33');
    expect(resolveAmount('1.005*1')).toBe('1.01');
    expect(resolveAmount('5-5')).toBe('0');
  });
});
