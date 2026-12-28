// src/utils/mathExpression.ts

/** Read one typed number, allowing a decimal comma and thousands separators. */
function parseNumber(raw: string): number | null {
  let s = raw;
  if (/^[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(s)) {
    s = s.replace(/,/g, ''); // 1,200 or 1,200.50
  } else if (/^[1-9]\d{0,2}(\.\d{3})+,\d*$/.test(s) || /^[1-9]\d{0,2}(\.\d{3}){2,}$/.test(s)) {
    s = s.replace(/\./g, '').replace(',', '.'); // 1.200,50 or 1.200.000
  } else {
    s = s.replace(',', '.'); // 12,50
  }
  return /^(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : null;
}

/**
 * Evaluate + - * / and parentheses. Returns null if it isn't valid math.
 * Half-typed input still works: "12+" is 12, and open brackets are closed.
 */
export function evaluateExpression(input: string): number | null {
  const text = input
    .replace(/\s/g, '')
    .replace(/[×x]/gi, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/[-+*/(]+$/, '');
  const tokens = text.match(/[\d.,]+|[-+*/()]/g) ?? [];
  if (tokens.length === 0 || tokens.join('') !== text) return null;

  let pos = 0;

  const factor = (): number => {
    const token = tokens[pos++];
    if (token === '-') return -factor();
    if (token === '+') return factor();
    if (token === '(') {
      const inner = sum();
      if (pos < tokens.length && tokens[pos++] !== ')') return NaN;
      return inner;
    }
    return (token === undefined ? null : parseNumber(token)) ?? NaN;
  };

  const product = (): number => {
    let result = factor();
    while (tokens[pos] === '*' || tokens[pos] === '/') {
      result = tokens[pos++] === '*' ? result * factor() : result / factor();
    }
    return result;
  };

  const sum = (): number => {
    let result = product();
    while (tokens[pos] === '+' || tokens[pos] === '-') {
      result = tokens[pos++] === '+' ? result + product() : result - product();
    }
    return result;
  };

  const result = sum();
  return pos === tokens.length && Number.isFinite(result) ? result : null;
}

/** The value of an amount field as a plain number string, or '' if it isn't valid. */
export function resolveAmount(input: string): string {
  const text = input.trim();
  if (/^(\d+(\.\d+)?|\.\d+)$/.test(text)) return text;
  const result = evaluateExpression(text);
  if (result === null) return '';
  // toPrecision clears float noise first, so 1.005 * 100 style results round correctly.
  const rounded = Math.round(Number((result * 100).toPrecision(12))) / 100;
  return String(rounded === 0 ? 0 : rounded);
}
