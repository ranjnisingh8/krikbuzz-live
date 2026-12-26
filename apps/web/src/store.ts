import { useSyncExternalStore } from 'react';

/** A value outside React that components can follow. */
export function createStore<T extends object>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(change: Partial<T>) {
      value = { ...value, ...change };
      listeners.forEach((l) => l());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
export type Store<T extends object> = ReturnType<typeof createStore<T>>;

/** `pick` must return a value that stays identical while nothing relevant changed. */
export const useStore = <T extends object, U>(store: Store<T>, pick: (value: T) => U): U =>
  useSyncExternalStore(store.subscribe, () => pick(store.get()));
