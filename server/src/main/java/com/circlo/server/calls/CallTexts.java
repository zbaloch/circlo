package com.circlo.server.calls;

/**
 * The fixed text of a call's chat message, so older apps and the export read it ("Voice call · 4:12", "Missed group
 * video call").
 */
public final class CallTexts {

    private CallTexts() {}

    public static String text(String outcome, int seconds, boolean video) {
        return text(outcome, seconds, video, false);
    }

    public static String text(String outcome, int seconds, boolean video, boolean group) {
        String kind = (group ? "group " : "") + (video ? "video call" : "voice call");
        return switch (outcome) {
            case "missed" -> "Missed " + kind;
            case "declined" -> "Declined " + kind;
            default -> Character.toUpperCase(kind.charAt(0)) + kind.substring(1) + " · " + duration(seconds);
        };
    }

    /** Whether a call message's text is a group call's (these texts are only ever written by {@link #text}). */
    public static boolean isGroup(String text) {
        return text != null && (text.startsWith("Group ") || text.contains(" group "));
    }

    /** m:ss, or h:mm:ss from an hour. */
    static String duration(int seconds) {
        int h = seconds / 3600;
        int m = seconds % 3600 / 60;
        int s = seconds % 60;
        return h > 0 ? "%d:%02d:%02d".formatted(h, m, s) : "%d:%02d".formatted(m, s);
    }
}
