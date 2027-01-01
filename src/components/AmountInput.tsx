// src/components/AmountInput.tsx
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { resolveAmount } from '../utils/mathExpression';
import { AmountPad } from './AmountPad';

const OPERATORS = [
  { symbol: '+', label: 'Plus' },
  { symbol: '−', label: 'Minus' },
  { symbol: '×', label: 'Times' },
  { symbol: '÷', label: 'Divided by' },
];

const BAR_WIDTH = 176;

/** Phones and tablets get our own number pad, because theirs has no math keys. */
const usesPad = () => window.matchMedia('(pointer: coarse)').matches;

/** Hides the pad that is showing, so moving between amounts never shows two. */
let closeOpenPad: (() => void) | null = null;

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
  const [hasPad] = useState(usesPad);
  const [padOpen, setPadOpen] = useState(false);
  const padRef = useRef<HTMLDivElement>(null);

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

  const deleteBack = () => {
    const end = inputRef.current?.selectionEnd ?? text.length;
    let start = inputRef.current?.selectionStart ?? end;
    if (start === end) start = Math.max(0, start - 1);
    if (start === end) return;
    caretRef.current = start;
    update(text.slice(0, start) + text.slice(end));
  };

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (caretRef.current === null || !input) return;
    input.setSelectionRange(caretRef.current, caretRef.current);
    // Browsers only follow the cursor for real typing, so keep long math in view.
    if (caretRef.current === input.value.length) input.scrollLeft = input.scrollWidth;
    caretRef.current = null;
  });

  // Opening or closing the pad moves the form, so let the tap that caused it land
  // first. Otherwise the end of that tap hits whatever slid under the finger.
  // Taps open the pad from onClick; the timer covers focus that came another way.
  useEffect(() => {
    if (!hasPad) return;
    const timer = window.setTimeout(() => setPadOpen(focused), focused ? 300 : 150);
    return () => window.clearTimeout(timer);
  }, [hasPad, focused]);

  useLayoutEffect(() => {
    if (!padOpen) return;
    const close = () => setPadOpen(false);
    closeOpenPad?.();
    closeOpenPad = close;
    return () => {
      if (closeOpenPad === close) closeOpenPad = null;
    };
  }, [padOpen]);

  // iPhones leave the field focused when a button is tapped, so close the pad here.
  useEffect(() => {
    if (!hasPad || !focused) return;
    const closeOnOutsideTap = (e: MouseEvent) => {
      const target = e.target as Node;
      if (padRef.current?.contains(target) || inputRef.current?.contains(target)) return;
      inputRef.current?.blur();
    };
    document.addEventListener('click', closeOnOutsideTap, true);
    return () => document.removeEventListener('click', closeOnOutsideTap, true);
  }, [hasPad, focused]);

  useEffect(() => {
    inputRef.current?.setCustomValidity(isInvalid ? "This math doesn't work out. Please check it." : '');
  }, [isInvalid]);

  // On computers a small bar floats over the page, so showing or hiding it never
  // moves the form (or the Save button out from under a click).
  useLayoutEffect(() => {
    if (!focused || hasPad) return;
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
  }, [focused, hasPad]);

  return (
    <>
      <input
        ref={inputRef}
        type="text"
        inputMode={hasPad ? 'none' : 'decimal'}
        autoComplete="off"
        required={required}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={isInvalid || undefined}
        value={text}
        onChange={(e) => update(e.target.value.replace(/[^\d.,+\-−*×x/÷()\s]/gi, ''))}
        onFocus={() => setFocused(true)}
        onClick={() => setPadOpen(hasPad)}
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
      {padOpen && (
        <AmountPad
          padRef={padRef}
          result={isMath ? value : null}
          isInvalid={isInvalid}
          onKey={insert}
          onDelete={deleteBack}
          onDone={() => inputRef.current?.blur()}
          onOpen={() => inputRef.current?.scrollIntoView({ block: 'center' })}
        />
      )}
      {focused &&
        !hasPad &&
        barPosition &&
        createPortal(
          <div
            // Keep focus on the field.
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => e.stopPropagation()}
            style={{ left: barPosition.left, top: barPosition.top, width: BAR_WIDTH }}
            className="fixed z-[105] -translate-y-full p-1 rounded-2xl border border-slate-200 bg-white/80 backdrop-blur-xl shadow-xl font-sans"
          >
            {isMath && (
              <div
                aria-live="polite"
                className={`px-2 py-1 font-mono text-xs font-bold truncate ${
                  isInvalid ? 'text-rose-600' : 'text-emerald-700'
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
                  className="h-9 rounded-xl bg-emerald-100/80 hover:bg-emerald-200 text-emerald-700 transition-colors text-base font-bold cursor-pointer"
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
