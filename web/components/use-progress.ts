'use client';

import { useSyncExternalStore } from 'react';
import { getServerSnapshot, getSnapshot, subscribe, type ProgressState } from '@/lib/progress';

export function useProgress(): ProgressState {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/**
 * True once the client store has taken over from the SSG snapshot. Components
 * use this to avoid rendering "0 of 5 done" for a frame before localStorage
 * has been read.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}
