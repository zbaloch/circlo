/**
 * Product switches. Chat is on again (owner decision 2026-11-07, reversing 2026-11-01's "people chat elsewhere"):
 * the Messages tab, chats with one person or a group, with report and block on every message. Set this to false to
 * hide it again; the screens, lib/messaging and the server's /v1/chats stay intact either way.
 */
export const CHAT_ENABLED = true;

/**
 * Likes are hidden (owner decision 2026-11-01): counting approval is vanity; if something matters, people reply. The
 * like buttons, counts, "Liked by" lines, the Likes tab and like notifications are switched off here; the server's
 * likes and the app code behind them are kept intact.
 */
export const LIKES_ENABLED = false;

/**
 * The web app's "Get Circlo for iPhone" banner (components/app-banner). Off until App Store review approves 1.1:
 * 1.0 has no chat, so sending people there from the web app would be a step down. Turn on once 1.1 is live.
 */
export const APP_BANNER_ENABLED = false;

/**
 * Things on the Shelf (want, have, had): hidden for a while, back on (owner 2026-12-01). Off: the
 * picker and the Shelf's filters leave Thing out, and the app doesn't tell the server it understands Things (no
 * "things" in X-Circlo-Features), so the server holds back every Thing, ones already added too. Turn on to show them.
 */
export const THINGS_ENABLED = true;

/**
 * One-to-one voice and video calls (owner 2026-12-01, PLAN.md "Calls"). On, call buttons still show only when the
 * server takes calls (GET /v1/calls/config).
 */
export const CALLS_ENABLED = true;
