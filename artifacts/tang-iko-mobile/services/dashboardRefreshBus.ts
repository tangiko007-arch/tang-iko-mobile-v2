/**
 * dashboardRefreshBus.ts  (FIX-017)
 *
 * Minimal pub/sub bus that lets _layout.tsx signal the interpreter dashboard
 * to refresh immediately when FCM emergency events arrive in the foreground.
 *
 * No React context, no external lib — just a module-level Set of callbacks.
 */

const subscribers = new Set<() => void>();

/**
 * Subscribe a refresh callback.
 * Returns an unsubscribe function — call it from a useEffect cleanup.
 */
export function subscribeToDashboardRefresh(fn: () => void): () => void {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

/**
 * Signal all active dashboard subscribers to refresh.
 * Called from _layout.tsx NotificationGate when relevant FCM types arrive.
 */
export function triggerDashboardRefresh(): void {
  subscribers.forEach((fn) => fn());
}
