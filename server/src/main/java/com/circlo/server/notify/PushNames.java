package com.circlo.server.notify;

/**
 * How pushes name people: by their first name only (owner 2026-12-03: "it should take the first name and not full name
 * in push notifications, at least that's a bit better for privacy from Apple and Google"). Pushes pass through Apple
 * and Google; the app shows whole names once it's open.
 */
public final class PushNames {

    private PushNames() {}

    /** "Zaheer Baloch" → "Zaheer"; a username stays as it is; no name at all is "Someone". Pure. */
    public static String first(String name) {
        if (name == null || name.isBlank()) {
            return "Someone";
        }
        String s = name.strip();
        for (int i = 0; i < s.length(); i++) {
            if (Character.isWhitespace(s.charAt(i)) || Character.isSpaceChar(s.charAt(i))) {
                return s.substring(0, i);
            }
        }
        return s;
    }
}
