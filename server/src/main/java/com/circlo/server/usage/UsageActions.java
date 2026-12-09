package com.circlo.server.usage;

import java.util.Map;
import java.util.regex.Pattern;

/**
 * The only things counted: a successful call to one of these routes (method and route pattern, never the actual URL,
 * so no ids) is one count of its action. Reads and background calls aren't here on purpose: the app polls them, so they
 * would measure phones, not people. Keep `everyCountedRouteExists` in UsageCountsIT passing when routes change.
 */
public final class UsageActions {

    private UsageActions() {}

    public static final Map<String, String> ROUTES = Map.ofEntries(
            // Signed out, so no platform (see UsageCounter.path).
            Map.entry("POST /v1/auth/signup/verify", "account/created"),
            Map.entry("POST /v1/auth/login", "account/signed-in"), // 200 only: a 202 means "code emailed", not signed in yet
            Map.entry("POST /v1/auth/login/verify", "account/signed-in"),
            Map.entry("DELETE /v1/account", "account/deleted"),
            // The app says which kind it is on every launch (session.tsx), so this counts launches and web app loads.
            Map.entry("PUT /v1/devices/current", "app/opened"),
            Map.entry("POST /v1/posts", "posts/created"),
            Map.entry("POST /v1/shelf", "shelf/added"),
            Map.entry("POST /v1/posts/{postId}/replies", "posts/replied"),
            Map.entry("PUT /v1/posts/{postId}/like", "posts/liked"),
            Map.entry("PUT /v1/posts/{postId}/replies/{replyId}/like", "posts/liked"),
            Map.entry("POST /v1/chats", "messages/chat-started"),
            Map.entry("POST /v1/chats/{chatId}/messages", "messages/sent"),
            Map.entry("POST /v1/calls", "calls/started"),
            Map.entry("POST /v1/calls/{id}/answer", "calls/answered"),
            Map.entry("POST /v1/invites/join", "friends/invite-used"),
            Map.entry("POST /v1/invites/redeem", "friends/invite-used"),
            Map.entry("POST /v1/friends/requests", "friends/requested"),
            Map.entry("POST /v1/friends/{userId}/accept", "friends/connected"),
            Map.entry("POST /v1/circles", "circles/created"),
            Map.entry("PUT /v1/me/profile", "profile/edited"),
            Map.entry("PUT /v1/me/avatar", "profile/photo-set"),
            Map.entry("POST /v1/contacts", "rolodex/added"),
            Map.entry("POST /v1/contacts/{id}/notes", "rolodex/note-added"),
            Map.entry("POST /v1/todos/lists", "todos/list-created"),
            Map.entry("POST /v1/todos", "todos/created"),
            Map.entry("POST /v1/todos/{id}/complete", "todos/completed"),
            Map.entry("POST /v1/reading/sources", "feeds/followed"),
            Map.entry("POST /v1/reading/import", "feeds/imported"),
            Map.entry("PUT /v1/reading/articles/{id}/read", "feeds/article-read"),
            Map.entry("POST /v1/reports", "safety/reported"),
            Map.entry("POST /v1/blocks/{userId}", "safety/blocked"));

    static final Pattern ACTION = Pattern.compile("[a-z]+/[a-z-]+");

    static {
        ROUTES.values().forEach(a -> {
            if (!ACTION.matcher(a).matches()) {
                throw new IllegalStateException("usage action must be area/name in lowercase: " + a);
            }
        });
    }

    /** The action for a successful call, or null if it isn't counted. */
    static String of(String method, String routePattern) {
        return routePattern == null ? null : ROUTES.get(method + " " + routePattern);
    }
}
