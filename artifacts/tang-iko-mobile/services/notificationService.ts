/**
 * notificationService.ts  (TypeScript type reference / Metro fallback)
 *
 * Metro resolves platform-split files at bundle time:
 *   .native.ts → Android / iOS builds
 *   .web.ts    → Expo Web / Replit preview
 *   .ts        → fallback (should not be reached; also what `tsc` type-checks)
 *
 * This file re-exports the native implementation so TypeScript sees a single
 * consistent type surface regardless of build target.  The native imports are
 * guarded at runtime and are never reached on web because Metro replaces this
 * file with notificationService.web.ts before bundling.
 */

export type {
  PermissionResult,
  NotificationSubscription,
} from './notificationService.native';

export {
  setupNotificationChannel,
  requestNotificationPermissions,
  registerPushToken,
  addIncomingCallListener,
  addNotificationResponseListener,
  dismissCallNotification,
} from './notificationService.native';
