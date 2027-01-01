package com.circlo.server.chats;

/**
 * Which chat messages someone may see, for every query that reads them (chats and search): beyond being in the chat,
 * and only after their `chat_members.cleared_seq`, which each query checks itself.
 */
public final class ChatAccess {

    private ChatAccess() {}

    /**
     * Messages the viewer sees, for `chat_messages` as `m` ("m." or ""): not from someone blocked either way (owner
     * 2026-12-03: like posts, two people who blocked each other don't see each other's messages, in groups too), and not
     * one the viewer deleted for themselves (`chat_hidden`, owner 2026-12-11). Takes the viewer three times.
     */
    public static String seenBy(String m) {
        return notBlocked(m) + " AND " + m + "id NOT IN (SELECT message_id FROM chat_hidden WHERE user_id = ?)";
    }

    /** Not from someone blocked either way; takes the viewer twice. */
    static String notBlocked(String m) {
        return " AND " + m + "sender_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?)"
                + " AND " + m + "sender_id NOT IN (SELECT blocker_id FROM user_blocks WHERE blocked_id = ?)";
    }
}
