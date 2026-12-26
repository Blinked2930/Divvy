// src/components/Notifications.tsx
import React, { createContext, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useConvexAuth, useMutation, useQuery } from 'convex/react';
import { Bell, BellOff } from 'lucide-react';
import { api } from '../../convex/_generated/api';
import {
  getDeviceSubscription,
  getPushSupport,
  subscribeDevice,
  unsubscribeDevice,
} from '../pushNotifications';

const STORAGE_DECLINED_KEY = 'divvy:notificationsDeclined';
const PROMPT_CHECK_MS = 1500;

function hasDeclined(): boolean {
  try {
    if (localStorage.getItem(STORAGE_DECLINED_KEY)) return true;
  } catch {
    // Without storage a "no" can't be remembered, so don't keep asking.
    return true;
  }
  return 'Notification' in window && Notification.permission === 'denied';
}

function rememberDeclined(declined: boolean): void {
  try {
    if (declined) localStorage.setItem(STORAGE_DECLINED_KEY, '1');
    else localStorage.removeItem(STORAGE_DECLINED_KEY);
  } catch {
    // ignore storage errors
  }
}

/** Don't cover another dialog or interrupt typing. */
function isGoodTimeToPrompt(): boolean {
  return (
    document.visibilityState === 'visible' &&
    !document.querySelector('.fixed.inset-0, [role="dialog"], [aria-modal="true"]') &&
    !document.activeElement?.matches('input, textarea, select')
  );
}

interface NotificationsState {
  isOn: boolean;
  open: () => void;
}

/** Null when this device or deployment can't do notifications. */
const NotificationsContext = createContext<NotificationsState | null>(null);

/** Asks once per device about expense notifications, and holds their settings panel. */
export const NotificationsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated } = useConvexAuth();
  const publicKey = useQuery(api.notifications.getPushPublicKey, {});
  const save = useMutation(api.notifications.savePushSubscription);
  const remove = useMutation(api.notifications.removePushSubscription);

  const [support] = useState(getPushSupport);
  const [status, setStatus] = useState<'checking' | 'on' | 'off'>('checking');
  const [isOpen, setIsOpen] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isAvailable = Boolean(publicKey) && isAuthenticated && support !== 'unsupported';
  const isOn = status === 'on';

  // Re-save on launch, so the device follows whoever is signed in on it.
  useEffect(() => {
    if (!publicKey || !isAvailable) return;
    let cancelled = false;
    (async () => {
      const device = await getDeviceSubscription(publicKey);
      if (cancelled) return;
      setStatus(device ? 'on' : 'off');
      if (device) await save(device);
    })().catch((err) => console.warn('Could not refresh notifications:', err));
    return () => {
      cancelled = true;
    };
  }, [publicKey, isAvailable, save]);

  useEffect(() => {
    if (!isAvailable || status !== 'off' || hasDeclined()) return;
    const timer = window.setInterval(() => {
      if (hasDeclined()) {
        window.clearInterval(timer);
      } else if (isGoodTimeToPrompt()) {
        window.clearInterval(timer);
        setIsOpen(true);
      }
    }, PROMPT_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [isAvailable, status]);

  const close = () => {
    if (!isOn) rememberDeclined(true);
    setIsOpen(false);
    setError(null);
  };

  const run = async (action: () => Promise<void>) => {
    setError(null);
    setIsBusy(true);
    try {
      await action();
      setIsOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change notifications.');
    } finally {
      setIsBusy(false);
    }
  };

  const turnOn = () =>
    run(async () => {
      if (!publicKey) return;
      await save(await subscribeDevice(publicKey));
      rememberDeclined(false);
      setStatus('on');
    });

  const turnOff = () =>
    run(async () => {
      rememberDeclined(true);
      const endpoint = await unsubscribeDevice();
      setStatus('off');
      if (endpoint) await remove({ endpoint });
    });

  const needsInstall = support === 'needs-install';
  const message = needsInstall
    ? 'Get notified when someone adds an expense to your groups. On iPhone and iPad, first tap Share, then Add to Home Screen, and open Divvy from there.'
    : isOn
      ? 'On for this device. You hear about it when someone adds an expense to your groups.'
      : 'Get notified on this device when someone adds an expense to your groups.';

  return (
    <NotificationsContext.Provider
      value={isAvailable ? { isOn, open: () => setIsOpen(true) } : null}
    >
      {children}
      {isAvailable &&
        isOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[150] flex items-end sm:items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-in fade-in"
            onClick={isBusy ? undefined : close}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="notifications-title"
              className="w-full max-w-sm bg-white rounded-3xl shadow-2xl p-5 space-y-4 animate-in slide-in-from-bottom-4 sm:slide-in-from-bottom-2"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl border bg-emerald-50 border-emerald-200 flex items-center justify-center shrink-0">
                  <Bell className="w-5 h-5 text-emerald-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 id="notifications-title" className="text-base font-bold text-slate-900">
                    Expense notifications
                  </h3>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">{message}</p>
                </div>
              </div>

              {error && (
                <p role="alert" className="text-xs font-semibold text-rose-600">
                  {error}
                </p>
              )}

              <div className={`grid gap-2 pt-1 ${needsInstall ? '' : 'grid-cols-2'}`}>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={isOn ? turnOff : close}
                  className="py-3 rounded-2xl bg-white border border-slate-200 text-slate-600 text-xs font-semibold cursor-pointer hover:bg-slate-50 transition-colors disabled:opacity-50"
                >
                  {isOn ? 'Turn off' : needsInstall ? 'Got it' : 'Not now'}
                </button>
                {!needsInstall && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={isOn ? close : turnOn}
                    className="py-3 rounded-2xl text-xs font-bold cursor-pointer transition-colors bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {isOn ? 'Keep on' : 'Turn on'}
                  </button>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </NotificationsContext.Provider>
  );
};

/** Top-bar button that opens the notification settings. */
export const NotificationsButton: React.FC = () => {
  const notifications = useContext(NotificationsContext);
  if (!notifications) return null;
  const { isOn, open } = notifications;
  const label = `Expense notifications: ${isOn ? 'on' : 'off'}`;
  const Icon = isOn ? Bell : BellOff;
  return (
    <button
      type="button"
      onClick={open}
      title={label}
      aria-label={label}
      className={`p-2 rounded-xl hover:bg-slate-100 transition-colors cursor-pointer ${
        isOn ? 'text-emerald-600' : 'text-slate-400'
      }`}
    >
      <Icon className="w-5 h-5" />
    </button>
  );
};
