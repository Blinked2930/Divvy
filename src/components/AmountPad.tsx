// src/components/AmountPad.tsx
import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Delete } from 'lucide-react';

const KEYS = ['1', '2', '3', '÷', '4', '5', '6', '×', '7', '8', '9', '−', '.', '0', 'delete', '+'];

const LABELS: Readonly<Record<string, string>> = {
  '÷': 'Divided by',
  '×': 'Times',
  '−': 'Minus',
  '+': 'Plus',
  '.': 'Decimal point',
  delete: 'Delete',
};

/** Modals read this to stay clear of the pad. */
const HEIGHT_VAR = '--amount-pad';
let heightOwner: symbol | null = null;

interface AmountPadProps {
  padRef: React.RefObject<HTMLDivElement>;
  /** The worked-out amount, or null when there is no math to show. */
  result: string | null;
  isInvalid: boolean;
  onKey: (key: string) => void;
  onDelete: () => void;
  onDone: () => void;
  /** Runs once the page has made room for the pad. */
  onOpen: () => void;
}

/** On-screen number pad with math keys, shown in place of the phone's keyboard. */
export const AmountPad: React.FC<AmountPadProps> = ({
  padRef,
  result,
  isInvalid,
  onKey,
  onDelete,
  onDone,
  onOpen,
}) => {
  const repeatTimer = useRef<number>();
  // Holding delete outlives a render, so always call the newest handler.
  const deleteRef = useRef(onDelete);
  deleteRef.current = onDelete;

  useLayoutEffect(() => {
    const owner = Symbol();
    const root = document.documentElement;
    heightOwner = owner;
    root.style.setProperty(HEIGHT_VAR, `${padRef.current?.offsetHeight ?? 0}px`);
    onOpen();
    return () => {
      // When moving between amounts, the next pad has already taken over.
      if (heightOwner !== owner) return;
      heightOwner = null;
      root.style.removeProperty(HEIGHT_VAR);
    };
  }, []);

  const stopRepeat = () => window.clearTimeout(repeatTimer.current);
  useEffect(() => stopRepeat, []);

  const press = (key: string) => {
    if (key !== 'delete') {
      onKey(key);
      return;
    }
    onDelete();
    const repeat = () => {
      deleteRef.current();
      repeatTimer.current = window.setTimeout(repeat, 80);
    };
    stopRepeat();
    repeatTimer.current = window.setTimeout(repeat, 450);
  };

  return createPortal(
    <div
      ref={padRef}
      role="group"
      aria-label="Number pad"
      // Keep the cursor in the amount field.
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => e.stopPropagation()}
      className="fixed inset-x-0 bottom-0 z-[105] select-none touch-manipulation bg-slate-200 border-t border-slate-300 px-2 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] font-sans"
    >
      <div className="mx-auto max-w-md space-y-2">
        <div className="flex items-center justify-between gap-3 pl-2">
          <span
            aria-live="polite"
            className={`min-w-0 truncate font-mono text-base font-bold ${
              isInvalid ? 'text-rose-600' : 'text-emerald-700'
            }`}
          >
            {isInvalid ? 'Check the math' : result !== null ? `= ${result}` : ''}
          </span>
          <button
            type="button"
            tabIndex={-1}
            onClick={onDone}
            className="shrink-0 h-10 px-5 rounded-xl text-sm font-bold text-emerald-700 active:bg-slate-300 cursor-pointer"
          >
            Done
          </button>
        </div>
        <div className="grid grid-cols-4 gap-1.5">
          {KEYS.map((key) => {
            const isOperator = '÷×−+'.includes(key);
            return (
              <button
                key={key}
                type="button"
                tabIndex={-1}
                aria-label={LABELS[key]}
                // Act on touch, not release, so fast typing doesn't drop digits.
                onPointerDown={(e) => {
                  if (e.button === 0) press(key);
                }}
                onPointerUp={stopRepeat}
                onPointerLeave={stopRepeat}
                onPointerCancel={stopRepeat}
                onContextMenu={(e) => e.preventDefault()}
                // Screen readers click without a pointer press.
                onClick={(e) => {
                  if (e.detail !== 0) return;
                  if (key === 'delete') onDelete();
                  else onKey(key);
                }}
                className={`h-12 rounded-xl text-xl font-semibold flex items-center justify-center shadow-xs cursor-pointer ${
                  isOperator
                    ? 'bg-emerald-600 text-white active:bg-emerald-800'
                    : key === 'delete'
                      ? 'bg-slate-300 text-slate-700 active:bg-slate-400'
                      : 'bg-white text-slate-900 active:bg-slate-300'
                }`}
              >
                {key === 'delete' ? <Delete className="w-6 h-6" /> : key}
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  );
};
