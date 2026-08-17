/**
 * bookingRefreshBus.ts  (FIX-021)
 *
 * Minimal pub/sub bus that lets _layout.tsx signal the interpreter schedule
 * screen (and any other booking-aware screen) to refresh immediately when
 * FCM booking events arrive in the foreground.
 *
 * Mirrors the dashboardRefreshBus pattern introduced in FIX-017 — no React
 * context, no external lib, just a module-level Set of callbacks.
 */

const subscribers = new Set<() => void>();

/**
 * Subscribe a refresh callback.
 * Returns an unsubscribe function — call it from a useEffect cleanup.
 */
export function subscribeToBookingRefresh(fn: () => void): () => void {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

/**
 * Signal all active booking subscribers to refresh.
 * Called from _layout.tsx NotificationGate when booking FCM types arrive.
 */
export function triggerBookingRefresh(): void {
  subscribers.forEach((fn) => fn());
}
