// src/offline/SyncStatus.tsx
import React, { useEffect, useState } from 'react';
import { CloudOff, RefreshCw, TriangleAlert } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useSyncStatus } from './OfflineProvider';
import type { PendingOp } from './pending';

const changes = (n: number) => `${n} change${n === 1 ? '' : 's'}`;

function describe(op: PendingOp): string {
  const verb = op.kind.startsWith('add') ? 'New' : op.kind.startsWith('update') ? 'Edited' : 'Deleted';
  const what = op.kind.endsWith('Expense') ? 'expense' : 'payment';
  return op.args.title ? `${verb} ${what}: ${op.args.title}` : `${verb} ${what}`;
}

/** Small line under the header. Hidden whenever everything is online and synced. */
export const SyncStatus: React.FC = () => {
  const { isOnline, waiting, failed, retry, discard } = useSyncStatus();
  const [toDiscard, setToDiscard] = useState<string | null>(null);

  // Connecting and syncing usually take a moment; only mention them if they drag on.
  const state = !isOnline ? 'offline' : waiting > 0 ? 'syncing' : 'synced';
  const [shown, setShown] = useState('synced');
  useEffect(() => {
    const delay = state === 'synced' || (state === 'offline' && !navigator.onLine) ? 0 : 3000;
    const timer = window.setTimeout(() => setShown(state), delay);
    return () => window.clearTimeout(timer);
  }, [state]);

  return (
    <>
      {state !== 'synced' && shown === state && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded-2xl bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-600 flex items-center gap-2"
        >
          {state === 'offline' ? (
            <CloudOff className="w-4 h-4 shrink-0 text-slate-500" />
          ) : (
            <RefreshCw className="w-4 h-4 shrink-0 text-emerald-600 animate-spin" />
          )}
          <span>
            {state === 'syncing'
              ? `Syncing ${changes(waiting)}…`
              : waiting > 0
                ? `Offline. ${changes(waiting)} will sync when you reconnect.`
                : 'Offline. You can still add expenses.'}
          </span>
        </div>
      )}

      {failed.map((op) => (
        <div
          key={op.id}
          role="alert"
          className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-2"
        >
          <p className="flex items-start gap-2 font-semibold">
            <TriangleAlert className="w-4 h-4 shrink-0 text-rose-500" />
            <span className="min-w-0 break-words">Couldn&apos;t sync. {describe(op)}</span>
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => retry(op.id)}
              className="px-3 py-1.5 rounded-xl bg-white border border-rose-200 font-bold cursor-pointer"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => setToDiscard(op.id)}
              className="px-3 py-1.5 rounded-xl font-bold text-rose-600 cursor-pointer"
            >
              Remove
            </button>
          </div>
        </div>
      ))}

      <ConfirmDialog
        isOpen={toDiscard !== null}
        title="Remove this change?"
        message="It only exists on this phone, so it can't be brought back."
        confirmLabel="Remove"
        onConfirm={() => {
          if (toDiscard) discard(toDiscard);
          setToDiscard(null);
        }}
        onCancel={() => setToDiscard(null)}
      />
    </>
  );
};

export const PendingBadge: React.FC = () => {
  const { isOnline } = useSyncStatus();
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setIsSlow(true), 2000);
    return () => window.clearTimeout(timer);
  }, []);
  // Online it syncs in a blink, so don't flash this up.
  if (isOnline && !isSlow) return null;
  return (
    <span className="inline-flex align-top items-center gap-1 mt-1 mr-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 text-[10px] font-semibold">
      <CloudOff className="w-3 h-3" />
      Waiting to sync
    </span>
  );
};
