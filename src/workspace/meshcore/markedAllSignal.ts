/**
 * "This device's Mark all as Read just ran", from the MeshCore sidebar to the
 * open thread (its sibling under the shell), as Classic's scrollToNewestSignal.
 * A window event carrying the source id; the thread scrolls to its newest.
 */
import { useEffect, useRef } from 'react';

const EVENT = 'meshmonitor:meshcore-marked-all';

export function announceMarkedAll(sourceId: string): void {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { sourceId } }));
}

/** Calls `onMarked` when this source's sidebar marks all read. */
export function useOnMarkedAll(sourceId: string | undefined, onMarked: () => void): void {
  const latest = useRef(onMarked);
  latest.current = onMarked;
  useEffect(() => {
    if (!sourceId) return;
    const on = (e: Event) => {
      if ((e as CustomEvent<{ sourceId: string }>).detail?.sourceId === sourceId) latest.current();
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, [sourceId]);
}
