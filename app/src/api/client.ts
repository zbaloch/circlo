import createClient, { type Middleware } from 'openapi-fetch';
import { Platform } from 'react-native';

import { THINGS_ENABLED } from '@/lib/features';

import type { paths } from './schema';

/**
 * API base URL from app/.env (EXPO_PUBLIC_API_URL), baked in at build time. The Android emulator reaches the dev
 * machine at 10.0.2.2; the web app is built with its API host (e.g. https://api.hellocirclo.com).
 */
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:8080';

let accessToken: string | null = null;

/** Access tokens live in memory only; refresh tokens are in device storage (lib/storage). */
export function setAccessToken(token: string | null) {
  accessToken = token;
}

type Refresher = () => Promise<string | null>;
let refresher: Refresher | null = null;
let refreshing: Promise<string | null> | null = null;

/**
 * The session's way to get a new access token (rotating the refresh token). Called when the server says the access
 * token expired; one refresh at a time (and one across the web app's tabs, see withRefreshLock), because a refresh
 * token used twice revokes the session. The refresher reads the stored refresh token itself, inside the lock.
 */
export function setRefresher(fn: Refresher | null) {
  refresher = fn;
}

type WebLocks = { request<T>(name: string, callback: () => Promise<T>): Promise<T> };

/**
 * Runs a refresh-token rotation on its own across the web app's tabs. They share one stored refresh token, so without
 * this two tabs could spend the same token at once; under the lock (Web Locks API) a tab that waited reads the token the
 * other tab just stored, so `fn` must read the stored token itself. Phones run one copy of the app: `fn` runs at once.
 */
export function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = Platform.OS === 'web' ? (globalThis.navigator as { locks?: WebLocks } | undefined)?.locks : undefined;
  return locks?.request ? locks.request('circlo-refresh', fn) : fn();
}

function refreshOnce(): Promise<string | null> {
  const fn = refresher;
  if (!fn) return Promise.resolve(null);
  refreshing ??= withRefreshLock(fn).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

// Unsent copies of session-authenticated requests, so an expired-token 401 can be retried once.
const retryable = new WeakMap<Request, Request>();

const auth: Middleware = {
  onRequest({ request }) {
    if (request.headers.has('Authorization')) return request; // an explicit token
    const path = new URL(request.url).pathname;
    // Signup, login, refresh and password reset are public: never send the (possibly expired) session token with them.
    const publicAuth = path.startsWith('/v1/auth/') && path !== '/v1/auth/password/change' && path !== '/v1/auth/logout';
    if (accessToken && !publicAuth) request.headers.set('Authorization', `Bearer ${accessToken}`);
    // Session calls (not login/refresh themselves) can be retried once after renewing an expired or missing token. Kept
    // even before the session has set its renewal up (owner 2026-12-03: an invite link that opened the app asked before
    // it had, and failed): the answer uses whatever renewal there is by the time it comes.
    if (!path.startsWith('/v1/auth/')) retryable.set(request, request.clone());
    return request;
  },
  async onResponse({ request, response }) {
    const copy = retryable.get(request);
    retryable.delete(request);
    if (response.status !== 401 || !copy) return undefined; // unchanged (openapi-fetch wants undefined, not the same object)
    const token = await refreshOnce();
    if (!token) return undefined;
    copy.headers.set('Authorization', `Bearer ${token}`);
    return fetchOnceMore(copy);
  },
};

/**
 * What this app understands, on every call (a fixed list, the same for every copy of this version): the server keeps
 * older apps working by, for example, putting a Shelf post's line into its text for apps that don't say "shelf".
 */
export const CLIENT_FEATURES = THINGS_ENABLED ? 'shelf,things,dropped,groupcalls,albums,bookmarks' : 'shelf,dropped,groupcalls,albums,bookmarks';

const features: Middleware = {
  onRequest({ request }) {
    request.headers.set('X-Circlo-Features', CLIENT_FEATURES);
    return request;
  },
};

/**
 * iOS drops an app's connections while it sleeps, so the first request after a notification wakes it often fails
 * before reaching the server ("The network connection was lost"; owner 2026-12-10: a post's replies "almost always"
 * failed to load from a notification). A read that never got an answer is tried once more; anything that changes
 * something is not, since it may have arrived (a reply sent twice), and neither is a refresh (a refresh token used
 * twice ends the session). The global fetch is looked up per call, so tests can replace it.
 */
const RETRY_AFTER_MS = 400;

async function fetchOnceMore(request: Request): Promise<Response> {
  const copy = request.method === 'GET' ? request.clone() : null;
  try {
    return await globalThis.fetch(request);
  } catch (e) {
    if (!copy) throw e;
    await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
    return globalThis.fetch(copy);
  }
}

export const api = createClient<paths>({ baseUrl: API_URL, fetch: fetchOnceMore });
api.use(features);
api.use(auth);

/** Fixed details some errors carry (never request data). */
export type ErrorDetails = { attemptsLeft?: number; lockSeconds?: number; retryAfter?: number; email?: string };

/** A failed API call. `code` is the server's fixed error code (never contains request data). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details: ErrorDetails = {},
  ) {
    super(code);
  }

  /** Seconds until a lock or rate limit lifts, when the server says. */
  get retryAfter(): number | undefined {
    return this.details.retryAfter;
  }
}

/** Unwraps an openapi-fetch result, throwing ApiError on failure. */
export function ok<T>(result: { data?: T; error?: unknown; response: Response }): T {
  if (result.data !== undefined && result.response.ok) return result.data;
  const { error, ...details } = (result.error ?? {}) as { error?: string } & ErrorDetails;
  throw new ApiError(result.response.status, error ?? `http_${result.response.status}`, details);
}

/** Calls with a specific bearer token (a session that isn't stored yet) instead of the current session. */
export function withToken(token: string) {
  return { headers: { Authorization: `Bearer ${token}` } };
}
