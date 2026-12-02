package com.circlo.server.chats;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Circle groups (owner request 2026-12-02): a group chat tied to one of its owner's circles (`chats.circle_owner_id`,
 * `chats.circle_id`). Its people are the owner's accepted friends in that circle, minus anyone blocked either way and
 * anyone who left or was taken out (`chat_left`). Whenever the circle's people change, {@link #sync} brings the group
 * in step: newcomers join (from the latest message on, like anyone added), and people no longer in it leave. The
 * circle's name and id are only ever shown to its owner.
 */
public final class CircleGroups {

    private CircleGroups() {}

    /** Whether `member` belongs in `owner`'s circle `circleId` group `chat`. */
    private static boolean belongs(JdbcTemplate jdbc, byte[] chat, byte[] owner, int circleId, byte[] member) {
        return !jdbc.queryForList("""
                SELECT 1 FROM circle_members cm
                JOIN friendships f ON f.status = 'accepted'
                  AND ((f.user_a = cm.owner_id AND f.user_b = cm.member_id) OR (f.user_b = cm.owner_id AND f.user_a = cm.member_id))
                WHERE cm.owner_id = ? AND cm.circle_id = ? AND cm.member_id = ?
                  AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = cm.owner_id AND b.blocked_id = cm.member_id)
                                                              OR (b.blocker_id = cm.member_id AND b.blocked_id = cm.owner_id))
                  AND NOT EXISTS (SELECT 1 FROM chat_left l WHERE l.chat_id = ? AND l.user_id = cm.member_id)""",
                owner, circleId, member, chat).isEmpty();
    }

    /** Brings each of `owner`'s circle groups in step for `member`: joins the ones whose circle they're now in, leaves the rest. */
    public static void sync(JdbcTemplate jdbc, byte[] owner, byte[] member) {
        if (java.util.Arrays.equals(owner, member)) {
            return;
        }
        record Group(byte[] chat, int circleId) {}
        List<Group> groups = jdbc.query("SELECT id, circle_id FROM chats WHERE circle_owner_id = ? AND circle_id IS NOT NULL",
                (rs, i) -> new Group(rs.getBytes(1), rs.getInt(2)), (Object) owner);
        for (Group g : groups) {
            boolean in = !jdbc.queryForList("SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?", g.chat(), member).isEmpty();
            boolean belongs = belongs(jdbc, g.chat(), owner, g.circleId(), member);
            if (belongs && !in) {
                Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM chat_members WHERE chat_id = ?", Integer.class, (Object) g.chat());
                if (count != null && count < ChatController.MAX_MEMBERS) {
                    join(jdbc, g.chat(), member);
                }
            } else if (!belongs && in) {
                jdbc.update("DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?", g.chat(), member);
            }
        }
    }

    /** Both ways: `a`'s groups for `b`, and `b`'s for `a` (a connection made or ended). */
    public static void syncPair(JdbcTemplate jdbc, byte[] a, byte[] b) {
        sync(jdbc, a, b);
        sync(jdbc, b, a);
    }

    /** The circle is gone: its groups carry on as ordinary groups. A new circle with the same id takes none of them over. */
    public static void circleDeleted(JdbcTemplate jdbc, byte[] owner, int circleId) {
        jdbc.update("UPDATE chats SET circle_owner_id = NULL, circle_id = NULL WHERE circle_owner_id = ? AND circle_id = ?", owner, circleId);
    }

    /** The people a new group for `owner`'s circle starts with: their friends in it, nobody blocked either way. */
    static List<byte[]> people(JdbcTemplate jdbc, byte[] owner, int circleId) {
        return jdbc.query("""
                SELECT cm.member_id FROM circle_members cm
                JOIN friendships f ON f.status = 'accepted'
                  AND ((f.user_a = cm.owner_id AND f.user_b = cm.member_id) OR (f.user_b = cm.owner_id AND f.user_a = cm.member_id))
                WHERE cm.owner_id = ? AND cm.circle_id = ?
                  AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = cm.owner_id AND b.blocked_id = cm.member_id)
                                                              OR (b.blocker_id = cm.member_id AND b.blocked_id = cm.owner_id))""",
                (rs, i) -> rs.getBytes(1), owner, circleId);
    }

    /** Adds someone from the latest message on (nothing earlier counts as unread). */
    static void join(JdbcTemplate jdbc, byte[] chat, byte[] member) {
        Long last = jdbc.queryForObject("SELECT COALESCE(MAX(seq), 0) FROM chat_messages WHERE chat_id = ?", Long.class, (Object) chat);
        jdbc.update("INSERT INTO chat_members (chat_id, user_id, joined_at, read_seq) VALUES (?, ?, ?, ?)", chat, member,
                Timestamp.from(Instant.now()), last);
    }
}
