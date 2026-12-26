/** Browser side of push notifications: permission and this device's subscription. */

export type PushSupport = 'supported' | 'needs-install' | 'unsupported';

export interface DeviceSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export function getPushSupport(): PushSupport {
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) {
    return 'supported';
  }
  // iPhones and iPads only offer push to apps added to the Home Screen.
  const isIOS =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isInstalled = window.matchMedia('(display-mode: standalone)').matches;
  return isIOS && !isInstalled ? 'needs-install' : 'unsupported';
}

function decodeKey(key: string): Uint8Array<ArrayBuffer> {
  const binary = atob(key.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function usesKey(subscription: PushSubscription, key: Uint8Array): boolean {
  const current = subscription.options.applicationServerKey;
  if (!current) return false;
  const bytes = new Uint8Array(current);
  return bytes.length === key.length && bytes.every((byte, i) => byte === key[i]);
}

function toDevice(subscription: PushSubscription): DeviceSubscription {
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error('Incomplete push subscription.');
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

async function getSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** This device's subscription, if notifications are on and still valid. */
export async function getDeviceSubscription(publicKey: string): Promise<DeviceSubscription | null> {
  if (getPushSupport() !== 'supported' || Notification.permission !== 'granted') return null;
  const subscription = await getSubscription();
  return subscription && usesKey(subscription, decodeKey(publicKey)) ? toDevice(subscription) : null;
}

/** Asks for permission, so it must be called straight from a tap. */
export async function subscribeDevice(publicKey: string): Promise<DeviceSubscription> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notifications are blocked. Allow them for Divvy in your device or browser settings.');
  }
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration?.active) throw new Error('Divvy is still getting ready. Try again in a moment.');

  const key = decodeKey(publicKey);
  const existing = await registration.pushManager.getSubscription();
  if (existing) {
    if (usesKey(existing, key)) return toDevice(existing);
    await existing.unsubscribe();
  }
  return toDevice(
    await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }),
  );
}

/** Returns the endpoint that was turned off, so the server can forget it. */
export async function unsubscribeDevice(): Promise<string | null> {
  const subscription = await getSubscription();
  if (!subscription) return null;
  await subscription.unsubscribe();
  return subscription.toJSON().endpoint ?? null;
}
