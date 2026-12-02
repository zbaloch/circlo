import type { Href } from 'expo-router';

import { CHAT_ENABLED } from './features';

/** Pure: which push service this device's token belongs to (Android: FCM; iPhone: per the build's entitlement). */
export function pushServiceFor(os: string, extra: { pushService?: string } | undefined): 'apns' | 'apns_sandbox' | 'fcm' {
  if (os === 'android') return 'fcm';
  return extra?.pushService === 'apns_sandbox' ? 'apns_sandbox' : 'apns';
}

/** Pure: which service this phone's call token belongs to (owner 2026-12-02: calls ring with Circlo closed). */
export function callServiceFor(type: 'APNS_VOIP' | 'FCM', extra: { pushService?: string } | undefined): 'apns_voip' | 'apns_voip_sandbox' | 'fcm' {
  if (type === 'FCM') return 'fcm';
  return extra?.pushService === 'apns_sandbox' ? 'apns_voip_sandbox' : 'apns_voip';
}

/**
 * Pure: where tapping a notification goes. Pushes carry a type and random ids (owner 2026-11-18): a reply opens the
 * thread at that reply, a message its chat, a request the friend requests, a Rolodex reminder
 * (birthday, catch-up) that person's page. A new friend ("friend"), the daily push
 * ("digest"), the server's test push and background-check notes open Notifications.
 */
export function pushRoute(data: Record<string, unknown> | null | undefined, chat = CHAT_ENABLED): Href {
  const str = (k: string) => (typeof data?.[k] === 'string' && /^[0-9a-f-]{36}$/i.test(data[k] as string) ? (data[k] as string) : null);
  const type = data?.type;
  if (type === 'reply' && str('postId') && str('replyId')) return { pathname: '/post/[id]', params: { id: str('postId')!, reply: str('replyId')! } };
  if (type === 'message' && chat && str('chatId')) return { pathname: '/chat/[id]', params: { id: str('chatId')! } };
  if (type === 'request') return { pathname: '/search', params: { section: 'friends' } };
  // A Rolodex reminder (scheduled on this phone): that person's page.
  if (type === 'people' && str('contactId')) return { pathname: '/rolodex/[id]', params: { id: str('contactId')! } };
  // Security alerts (new sign-in, password changed, a device signed out): the timeline, which shows a new sign-in in full.
  if (type === 'security') return '/';
  return '/notifications';
}

/** A screen that catches me up on some of the notifications on this phone. */
export type CaughtUp = { kind: 'chat'; chatId: string } | { kind: 'allMessages' } | { kind: 'post'; postId: string } | { kind: 'notifications' };

/** What the Notifications tab shows (security alerts and Rolodex reminders are left for me to read). */
const IN_NOTIFICATIONS = new Set(['reply', 'request', 'friend', 'digest', 'test', 'activity']);

/**
 * Pure (owner 2026-12-02): whether a notification on the phone is one this screen has caught me up on, so it can go.
 * `data` is the push's routing ids; a notification Android drew itself may come without them, and then its tag (the
 * push's type) is all there is.
 */
export function coveredBy(view: CaughtUp, n: { data: Record<string, unknown> | null | undefined; identifier: string }): boolean {
  const type = typeof n.data?.type === 'string' ? n.data.type : n.identifier;
  switch (view.kind) {
    case 'chat':
      return type === 'message' && n.data?.chatId === view.chatId;
    case 'allMessages':
      return type === 'message';
    case 'post':
      return type === 'reply' && n.data?.postId === view.postId;
    case 'notifications':
      return IN_NOTIFICATIONS.has(type);
  }
}
