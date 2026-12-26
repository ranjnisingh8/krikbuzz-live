import { useMemo, useSyncExternalStore } from 'react';
import { createLive, type LiveState } from './live.ts';
import { get } from './session.ts';
import { createStore, useStore } from './store.ts';

export const MATCH = 'demo';
export const live = createLive({
  matchId: MATCH, get, socketUrl: `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`,
});
export const useLive = <U,>(pick: (state: LiveState) => U): U => useStore(live.store, pick);

/** The balls of one innings of the current match. */
export function useInnings(no: number) {
  const balls = useLive((s) => s.balls);
  return useMemo(() => balls.filter((b) => b.innings === no), [balls, no]);
}

export type Announce = 'all' | 'key' | 'off';
const saved = () => { try { return localStorage.getItem('krikbuzz.announce') as Announce | null; } catch { return null; } };
export const settings = createStore<{ announce: Announce }>({ announce: saved() ?? 'all' });
export function setAnnounce(announce: Announce) {
  settings.set({ announce });
  try { localStorage.setItem('krikbuzz.announce', announce); } catch { /* lasts until the page closes */ }
}

/** Room for the three columns. The same width as in styles.css. */
const wideQuery = matchMedia('(min-width: 1080px)');
export const useWide = () => useSyncExternalStore((on) => {
  wideQuery.addEventListener('change', on);
  return () => wideQuery.removeEventListener('change', on);
}, () => wideQuery.matches);
