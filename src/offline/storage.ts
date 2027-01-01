// src/offline/storage.ts
import type { PendingOp } from './pending';

const PREFIX = 'divvy:offline:';
const memory = new Map<string, unknown>();

const cacheKey = (userId: string, name: string, args: object) =>
  `${PREFIX}cache:${userId}:${name}:${JSON.stringify(args)}`;
const queueKey = (userId: string) => `${PREFIX}queue:${userId}`;

function readJson(key: string): any {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** The last answer the server gave, or undefined if it was never asked on this device. */
export function readCache(userId: string, name: string, args: object): any {
  const key = cacheKey(userId, name, args);
  if (!memory.has(key)) memory.set(key, readJson(key));
  return memory.get(key);
}

export function writeCache(userId: string, name: string, args: object, value: unknown): void {
  const key = cacheKey(userId, name, args);
  if (memory.get(key) === value) return;
  memory.set(key, value);
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn('No room to keep an offline copy:', err);
  }
}

export function clearCache(userId: string): void {
  memory.clear();
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(`${PREFIX}cache:${userId}:`)) localStorage.removeItem(key);
    }
  } catch {
    // ignore
  }
}

const NO_OPS: PendingOp[] = [];
const queueListeners = new Set<() => void>();
const queueSnapshots = new Map<string, { raw: string | null; ops: PendingOp[] }>();

/** Always reads what is stored, so several open windows stay in step. */
export function readQueue(userId: string): PendingOp[] {
  const key = queueKey(userId);
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return NO_OPS;
  }
  const known = queueSnapshots.get(key);
  if (known && known.raw === raw) return known.ops;
  const ops = raw === null ? NO_OPS : ((readJson(key) as PendingOp[] | undefined) ?? NO_OPS);
  queueSnapshots.set(key, { raw, ops });
  return ops;
}

/** Throws if the phone can't store it, so nothing is ever reported as saved when it isn't. */
export function changeQueue(userId: string, change: (ops: PendingOp[]) => PendingOp[]): void {
  const next = change(readQueue(userId));
  try {
    localStorage.setItem(queueKey(userId), JSON.stringify(next));
  } catch {
    throw new Error("Couldn't save on this phone. Its storage may be full.");
  }
  queueListeners.forEach((listener) => listener());
}

export function subscribeToQueue(listener: () => void): () => void {
  queueListeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    queueListeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

export interface AppUser {
  id: string;
  fullName?: string | null;
  firstName?: string | null;
  username?: string | null;
}

const USER_KEY = `${PREFIX}user`;
export const readRememberedUser = (): AppUser | null => readJson(USER_KEY) ?? null;
export function rememberUser(user: AppUser | null): void {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(USER_KEY);
  } catch {
    // ignore
  }
}
