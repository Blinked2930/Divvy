// src/components/AmountInput.tsx
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { resolveAmount } from '../utils/mathExpression';

const OPERATORS = [
  { symbol: '+', label: 'Plus' },
  { symbol: '−', label: 'Minus' },
  { symbol: '×', label: 'Times' },
  { symbol: '÷', label: 'Divided by' },
];

const BAR_WIDTH = 176;

interface AmountInputProps {
  value: string;
  /** Always receives a plain number string, or '' while the math isn't valid. */
  onChange: (value: string) => void;
  className?: string;
  placeholder?: string;
  required?: boolean;
  ariaLabel?: string;
}

/** An amount field that also takes math, like 12.50+8 or 90/3. */
export const AmountInput: React.FC<AmountInputProps> = ({
  value,
  onChange,
  className,
  placeholder,
  required,
  ariaLabel,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const caretRef = useRef<number | null>(null);
  // What was typed, and the value it gave. If `value` moves on, the text is stale.
  const [draft, setDraft] = useState<{ text: string; result: string } | null>(null);
  const [barPosition, setBarPosition] = useState<{ left: number; top: number } | null>(null);
  const [focused, setFocused] = useState(false);

  const activeDraft = draft && draft.result === value ? draft : null;
  const text = activeDraft ? activeDraft.text : value;
  const isInvalid = Boolean(activeDraft && activeDraft.text.trim() && !activeDraft.result);
  const isMath = Boolean(activeDraft && /[^\d.\s]/.test(activeDraft.text));

  const update = (next: string) => {
    const result = resolveAmount(next);
    setDraft({ text: next, result });
    onChange(result);
  };

  const finish = () => {
    // Keep invalid math on screen so it can be fixed.
    if (!isInvalid) setDraft(null);
  };

  const insert = (symbol: string) => {
    const start = inputRef.current?.selectionStart ?? text.length;
    const end = inputRef.current?.selectionEnd ?? start;
    caretRef.current = start + symbol.length;
    update(text.slice(0, start) + symbol + text.slice(end));
  };

  useLayoutEffect(() => {
    if (caretRef.current === null) return;
    inputRef.current?.setSelectionRange(caretRef.current, caretRef.current);
    caretRef.current = null;
  }, [text]);

  useEffect(() => {
    inputRef.current?.setCustomValidity(isInvalid ? "This math doesn't work out. Please check it." : '');
  }, [isInvalid]);

  // The bar floats over the page, so showing or hiding it never moves the form
  // (or the Save button out from under a tap).
  useLayoutEffect(() => {
    if (!focused) return;
    const place = () => {
      const rect = inputRef.current?.getBoundingClientRect();
      if (!rect) return;
      setBarPosition({
        left: Math.max(8, Math.min(rect.left, window.innerWidth - BAR_WIDTH - 8)),
        top: rect.top - 6,
      });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [focused]);

  return (
    <>
      <input
        ref={inputRef}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        required={required}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={isInvalid || undefined}
        value={text}
        onChange={(e) => update(e.target.value.replace(/[^\d.,+\-−*×x/÷()\s]/gi, ''))}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          finish();
        }}
        onKeyDown={(e) => {
          // The first Enter works out the math; the next one submits the form.
          if (e.key === 'Enter' && isMath && !isInvalid) {
            e.preventDefault();
            finish();
          }
        }}
        className={className}
      />
      {focused &&
        barPosition &&
        createPortal(
          <div
            // Keep focus (and the phone keyboard) on the field.
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => e.stopPropagation()}
            style={{ left: barPosition.left, top: barPosition.top, width: BAR_WIDTH }}
            className="fixed z-[105] -translate-y-full p-1 rounded-2xl bg-slate-900 text-white shadow-xl font-sans"
          >
            {isMath && (
              <div
                aria-live="polite"
                className={`px-2 py-1 font-mono text-xs font-bold truncate ${
                  isInvalid ? 'text-rose-300' : 'text-emerald-300'
                }`}
              >
                {isInvalid ? 'Check the math' : `= ${value}`}
              </div>
            )}
            <div className="grid grid-cols-4 gap-1">
              {OPERATORS.map(({ symbol, label }) => (
                <button
                  key={symbol}
                  type="button"
                  tabIndex={-1}
                  aria-label={label}
                  onClick={() => insert(symbol)}
                  className="h-9 rounded-xl bg-slate-700 hover:bg-slate-600 active:bg-slate-500 text-base font-bold cursor-pointer"
                >
                  {symbol}
                </button>
              ))}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
