package com.circlo.server.calls;

/** The fixed text of a call's chat message, so older apps and the export read it ("Voice call · 4:12"). */
public final class CallTexts {

    private CallTexts() {}

    public static String text(String outcome, int seconds, boolean video) {
        String kind = video ? "video call" : "voice call";
        return switch (outcome) {
            case "missed" -> "Missed " + kind;
            case "declined" -> "Declined " + kind;
            default -> (video ? "Video call" : "Voice call") + " · " + duration(seconds);
        };
    }

    /** m:ss, or h:mm:ss from an hour. */
    static String duration(int seconds) {
        int h = seconds / 3600;
        int m = seconds % 3600 / 60;
        int s = seconds % 60;
        return h > 0 ? "%d:%02d:%02d".formatted(h, m, s) : "%d:%02d".formatted(m, s);
    }
}
