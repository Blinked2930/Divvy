/**
 * Keeps an installed app on the latest deployed version, with no reinstall.
 *
 * A new service worker downloads in the background and takes over as soon as it
 * is ready (skipWaiting + clientsClaim in the Workbox build). The open page is
 * still running the old code at that point, so it has to reload, which we hold
 * back until nothing the user has entered would be lost.
 */
const CHECK_INTERVAL_MS = 30 * 60 * 1000;
const RETRY_MS = 1000;
const QUIET_MS = 2000;

let lastInteraction = 0;
const editedFields = new WeakSet<EventTarget>();

export function isSafeToReload(): boolean {
  if (Date.now() - lastInteraction < QUIET_MS) return false;
  if (document.querySelector('.fixed.inset-0, [role="dialog"], [aria-modal="true"]')) return false;

  // Tabs stay mounted while hidden, so a filled field only counts if it is on
  // screen, was typed into, or is marked as part of an unsaved entry. Dates are
  // always pre-filled, so they say nothing about whether an entry is under way.
  const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="date"]), textarea',
  );
  return !Array.from(fields).some(
    (field) =>
      field.value !== '' &&
      (field.offsetParent !== null || editedFields.has(field) || 'draft' in field.dataset),
  );
}

export function startAppUpdates(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const { serviceWorker } = navigator;

  const noteInteraction = () => {
    lastInteraction = Date.now();
  };
  window.addEventListener('pointerdown', noteInteraction, { passive: true });
  window.addEventListener('keydown', noteInteraction);
  document.addEventListener('input', (event) => {
    if (event.target) editedFields.add(event.target);
  });

  // The very first install also takes control of the page; that isn't an update.
  let hasController = serviceWorker.controller !== null;
  let reloadPending = false;
  serviceWorker.addEventListener('controllerchange', () => {
    if (!hasController) {
      hasController = true;
      return;
    }
    if (reloadPending) return;
    reloadPending = true;
    const reloadWhenSafe = () => {
      if (isSafeToReload()) window.location.reload();
      else window.setTimeout(reloadWhenSafe, RETRY_MS);
    };
    reloadWhenSafe();
  });

  const register = async () => {
    try {
      const registration = await serviceWorker.register('/sw.js', {
        scope: '/',
        updateViaCache: 'none',
      });
      const check = () => {
        // Failing while offline is expected; the next check will pick it up.
        if (document.visibilityState === 'visible') registration.update().catch(() => {});
      };
      check();
      // Phones keep installed apps suspended for days, so launch alone isn't enough.
      document.addEventListener('visibilitychange', check);
      window.addEventListener('pageshow', check);
      window.addEventListener('online', check);
      window.setInterval(check, CHECK_INTERVAL_MS);
    } catch (error) {
      console.warn('Automatic updates are unavailable:', error);
    }
  };
  if (document.readyState === 'complete') void register();
  else window.addEventListener('load', () => void register(), { once: true });
}
