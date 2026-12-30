import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { convertFromALL, convertToALL, formatCurrency } from '../src/utils/currencies';

it('converts to and from lek', () => {
  expect(convertToALL(12.345, 'eur')).toBe(1234.5);
  expect(convertToALL(10, 'EUR', 98.5)).toBe(985);
  expect(convertFromALL(985, 'EUR', 98.5)).toBe(10);
});

it('formats money', () => {
  expect(formatCurrency(1234.6)).toBe('1,235 L');
  expect(formatCurrency(-12.5, 'EUR')).toBe('-€12.50');
  expect(formatCurrency(5, 'USD', true)).toBe('+$5.00');
});

describe('live exchange rates', () => {
  // A fresh copy each time, so one test's remembered rate can't leak into the next.
  const load = async () => (await import('../src/utils/currencies')).fetchExchangeRate;
  const reply = (body: unknown, ok = true) => {
    const fetch = vi.fn(async () => ({ ok, json: async () => body }));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };

  beforeEach(() => {
    vi.resetModules();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('uses the live rate and remembers it', async () => {
    const fetch = reply({ rates: { ALL: 97.2 } });
    const rate = await load();
    expect(await rate('EUR', 'ALL')).toBe(97.2);
    expect(await rate('eur ', 'all')).toBe(97.2);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('falls back to the built-in rate when offline or given nonsense', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(await (await load())('EUR', 'ALL')).toBe(100);
    reply({ rates: { ALL: 0 } });
    expect(await (await load())('USD', 'ALL')).toBe(90);
    reply({}, false);
    expect(await (await load())('EUR', 'USD')).toBeCloseTo(100 / 90);
  });
});
