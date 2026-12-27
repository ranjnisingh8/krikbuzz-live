// Signing in, and requests that need it.
import type { AuthResponse, Prediction, User } from '@krikbuzz/contract';
import { createStore } from './store.ts';

const KEY = 'krikbuzz.token';
const KNOWN = 'krikbuzz.known';
/** Private browsing may refuse storage. Then the session lasts until the page closes. */
const stored = {
  read: () => { try { return localStorage.getItem(KEY); } catch { return null; } },
  write: (token: string | null) => {
    try { if (token) localStorage.setItem(KEY, token); else localStorage.removeItem(KEY); } catch { /* see above */ }
  },
};

/** Whether this browser has had an account before. Newcomers are offered a new account first. */
export const known = () => { try { return localStorage.getItem(KNOWN) !== null; } catch { return false; } };

let token = stored.read();
export const session = createStore<{ user: User | null; calls: Prediction[] | null; asking: null | { reason: string; then?: (() => void) | undefined } }>({
  user: null, calls: null, asking: null,
});

export class RequestFailed extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly fields: Record<string, string>, readonly retryAfter: number) {
    super(message);
  }
}
const OFFLINE = 'Could not reach the server. Check your connection and try again.';

export async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method, signal: AbortSignal.timeout(15_000),
      headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new RequestFailed(0, 'OFFLINE', OFFLINE, {}, 0);
  }
  const data = await res.json().catch(() => null);
  if (res.ok && data) return data as T;
  if (res.status === 401 && data?.error?.code === 'UNAUTHENTICATED' && token) signOut();
  throw new RequestFailed(res.status, data?.error?.code ?? 'INTERNAL', data?.error?.message ?? 'Something went wrong. Please try again.',
    data?.error?.fields ?? {}, Number(res.headers.get('retry-after')) || 0);
}
export const get = <T>(path: string) => request<T>('GET', path);

export async function loadCalls() {
  if (!token) return;
  const { predictions } = await get<{ predictions: Prediction[] }>('/me/predictions');
  if (session.get().user) session.set({ calls: predictions });
}
export const addCall = (p: Prediction) => session.set({ calls: [p, ...(session.get().calls ?? []).filter((c) => c.id !== p.id)] });

async function enter(path: string, body: object) {
  const reply = await request<AuthResponse>('POST', path, body);
  token = reply.token;
  stored.write(token);
  try { localStorage.setItem(KNOWN, '1'); } catch { /* see above */ }
  const then = session.get().asking?.then;
  session.set({ user: reply.user, calls: null, asking: null });
  loadCalls().catch(() => {});
  then?.();
}
export const signIn = (email: string, password: string) => enter('/auth/login', { email, password });
export const signUp = (name: string, email: string, password: string) => enter('/auth/signup', { name, email, password });
export function signOut() {
  token = null;
  stored.write(null);
  session.set({ user: null, calls: null });
}

/** Runs `action` now, or after the fan has signed in. Watching never needs an account. */
export function withAccount(reason: string, action: () => void) {
  if (session.get().user) action();
  else session.set({ asking: { reason, then: action } });
}

/** Returns to an earlier session, if there is one. */
export async function resume() {
  if (!token) return;
  try {
    const { user } = await get<{ user: User }>('/me');
    session.set({ user });
    await loadCalls();
  } catch {
    // An expired token was cleared by `request`. Offline: tried again when the network returns.
  }
}
