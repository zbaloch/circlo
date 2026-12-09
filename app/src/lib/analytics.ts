import { init, trackEvent } from '@aptabase/react-native';
import type { Middleware } from 'openapi-fetch';
import { Platform } from 'react-native';

import { appVersion } from '@/lib/app-version';

/**
 * Usage counts in Aptabase (owner 2026-12-10, replacing the server's NeatStats counts): in the iPhone and Android apps
 * and the web app. An event is only the kind of thing done ("posts/created") and whether it was on iOS, Android or the
 * web; never ids, names, text or anything else about the person (Aptabase's terms forbid personal data in events too).
 * The SDK adds the app's version, the OS and its version, and a random session id kept in memory for an hour. The
 * website (www.hellocirclo.com) keeps NeatStats for page views.
 */
export const APTABASE_APP_KEY = 'A-EU-9332459720';

/**
 * What's counted: a successful call to one of these (method and the API's path template, never the real address, so
 * no ids). The same list the server counted (its usage.UsageActions, until 1.4.1). Reads and background calls aren't
 * here on purpose: the app polls them, so they'd measure phones, not people.
 */
export const USAGE_EVENTS: Readonly<Record<string, string>> = {
  'POST /v1/auth/signup/verify': 'account/created',
  'POST /v1/auth/login': 'account/signed-in', // 200 only: a 202 means "code emailed", not signed in yet
  'POST /v1/auth/login/verify': 'account/signed-in',
  'DELETE /v1/account': 'account/deleted',
  // The app says which kind it is on every launch (session.tsx), so this counts launches and web app loads.
  'PUT /v1/devices/current': 'app/opened',
  'POST /v1/posts': 'posts/created',
  'POST /v1/shelf': 'shelf/added',
  'POST /v1/posts/{postId}/replies': 'posts/replied',
  'PUT /v1/posts/{postId}/like': 'posts/liked',
  'PUT /v1/posts/{postId}/replies/{replyId}/like': 'posts/liked',
  'POST /v1/chats': 'messages/chat-started',
  'POST /v1/chats/{chatId}/messages': 'messages/sent',
  'POST /v1/calls': 'calls/started',
  'POST /v1/calls/{callId}/answer': 'calls/answered',
  'POST /v1/invites/join': 'friends/invite-used',
  'POST /v1/invites/redeem': 'friends/invite-used',
  'POST /v1/friends/requests': 'friends/requested',
  'POST /v1/friends/{userId}/accept': 'friends/connected',
  'POST /v1/circles': 'circles/created',
  'PUT /v1/me/profile': 'profile/edited',
  'PUT /v1/me/avatar': 'profile/photo-set',
  'POST /v1/contacts': 'rolodex/added',
  'POST /v1/contacts/{contactId}/notes': 'rolodex/note-added',
  'POST /v1/todos/lists': 'todos/list-created',
  'POST /v1/todos': 'todos/created',
  'POST /v1/todos/{todoId}/complete': 'todos/completed',
  'POST /v1/reading/sources': 'feeds/followed',
  'POST /v1/reading/import': 'feeds/imported',
  'PUT /v1/reading/articles/{articleId}/read': 'feeds/article-read',
  'POST /v1/reports': 'safety/reported',
  'POST /v1/blocks/{userId}': 'safety/blocked',
};

/** The event for a call's answer, or null if it isn't counted. Pure. */
export function usageEvent(method: string, schemaPath: string, status: number): string | null {
  if (status < 200 || status >= 300) return null;
  if (method === 'POST' && schemaPath === '/v1/auth/login' && status !== 200) return null;
  return USAGE_EVENTS[`${method} ${schemaPath}`] ?? null;
}

let started = false;

/** Counts one event (starting Aptabase the first time). Never throws: counting must not break what was done. */
export function count(event: string) {
  try {
    if (!started) {
      init(APTABASE_APP_KEY, { appVersion: appVersion() ?? undefined, enableWeb: true });
      started = true;
    }
    trackEvent(event, { platform: Platform.OS });
  } catch {
    // Nothing to do: a lost count is fine.
  }
}

/**
 * Counts successful calls in USAGE_EVENTS. Registered before the other middleware, so it sees the final answer (after a
 * renewed token's retry), since openapi-fetch runs onResponse in reverse order.
 */
export const usage: Middleware = {
  onResponse({ request, response, schemaPath }) {
    const event = usageEvent(request.method, schemaPath, response.status);
    if (event) count(event);
    return undefined;
  },
};
