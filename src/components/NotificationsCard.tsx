// src/components/NotificationsCard.tsx
import React, { useEffect, useState } from 'react';
import { useConvexAuth, useMutation, useQuery } from 'convex/react';
import { Bell } from 'lucide-react';
import { api } from '../../convex/_generated/api';
import {
  getDeviceSubscription,
  getPushSupport,
  subscribeDevice,
  unsubscribeDevice,
} from '../pushNotifications';

/** Turns expense notifications on or off for this device. */
export const NotificationsCard: React.FC = () => {
  const { isAuthenticated } = useConvexAuth();
  const publicKey = useQuery(api.notifications.getPushPublicKey, {});
  const save = useMutation(api.notifications.savePushSubscription);
  const remove = useMutation(api.notifications.removePushSubscription);

  const [support] = useState(getPushSupport);
  const [enabled, setEnabled] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Re-save on launch, so the device follows whoever is signed in on it.
  useEffect(() => {
    if (!publicKey || !isAuthenticated) return;
    let cancelled = false;
    (async () => {
      const device = await getDeviceSubscription(publicKey);
      if (!device || cancelled) return;
      await save(device);
      if (!cancelled) setEnabled(true);
    })().catch((err) => console.warn('Could not refresh notifications:', err));
    return () => {
      cancelled = true;
    };
  }, [publicKey, isAuthenticated, save]);

  if (!publicKey || support === 'unsupported') return null;

  const handleToggle = async () => {
    setError(null);
    setIsBusy(true);
    try {
      if (enabled) {
        const endpoint = await unsubscribeDevice();
        setEnabled(false);
        if (endpoint) await remove({ endpoint });
      } else {
        await save(await subscribeDevice(publicKey));
        setEnabled(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change notifications.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="p-4 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-2">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 shrink-0 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
          <Bell className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <h4 className="font-bold text-slate-900 text-sm">Expense notifications</h4>
          <p className="text-xs text-slate-500">
            {support === 'needs-install'
              ? 'To get these, tap Share, then Add to Home Screen, and open Divvy from there.'
              : 'When someone adds an expense to your groups.'}
          </p>
        </div>
        {support === 'supported' && (
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Expense notifications"
            disabled={isBusy || !isAuthenticated}
            onClick={handleToggle}
            className={`relative w-12 h-7 shrink-0 rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
              enabled ? 'bg-emerald-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                enabled ? 'translate-x-5' : ''
              }`}
            />
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs font-semibold text-rose-600">
          {error}
        </p>
      )}
    </div>
  );
};
