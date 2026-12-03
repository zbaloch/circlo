/**
 * The Rolodex's reminders (birthdays and other dates at 9 in the morning, and catch-ups when they come due) are pushed
 * by the server since 1.3 (owner 2026-12-03), at the hour the app sends as `peopleHour`, to phones that say
 * `peoplePush`; Settings → Notifications turns them off for all my phones. Versions before that scheduled them as local
 * notifications here ("kit:…"); this clears those, at every launch and at sign-out, so nothing comes twice.
 */
import * as Notifications from 'expo-notifications';

const PREFIX = 'kit:';

/** Cancels the People reminders an earlier version scheduled on this phone. */
export async function cancelPeopleReminders(): Promise<void> {
  const all = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(all.filter((n) => n.identifier.startsWith(PREFIX)).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));
}
