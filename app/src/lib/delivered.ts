import { type CaughtUp, coveredBy } from './push-route';

/**
 * Takes away the notifications on this phone that I've now caught up on (owner 2026-12-02: "the notifications that were
 * sent still show… at least on that specific device should go away"). Other devices keep theirs. expo-notifications is
 * loaded only when needed, so screens and tests that read chats don't start it.
 */
export async function clearDelivered(view: CaughtUp): Promise<void> {
  try {
    const Notifications = await import('expo-notifications');
    const shown = await Notifications.getPresentedNotificationsAsync();
    for (const n of shown) {
      if (coveredBy(view, { data: n.request.content.data, identifier: n.request.identifier })) {
        await Notifications.dismissNotificationAsync(n.request.identifier).catch(() => undefined);
      }
    }
  } catch {
    // Nothing shown, or no notifications here: nothing to take away.
  }
}
