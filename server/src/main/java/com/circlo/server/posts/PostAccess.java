package com.circlo.server.posts;

import com.circlo.server.web.Ids;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Who may see a post: its author; for Everyone posts, the author's current friends; for circle posts, those of the
 * author's current friends who are in one of the chosen circles now (owner decision 2026-11-01: taking someone out of
 * a circle closes its posts to them, earlier ones too, and putting them in opens them). Replies and likes are seen only
 * by people connected with whoever wrote them, or put in exactly the same circles by the author ({@link #replyVisibleTo}).
 */
@Component
public class PostAccess {

    /** My accepted friends' ids (two parameters: me, me). */
    public static final String FRIENDS = "(SELECT user_b FROM friendships WHERE user_a = ? AND status = 'accepted' "
            + "UNION SELECT user_a FROM friendships WHERE user_b = ? AND status = 'accepted')";

    /**
     * True for posts `p` the viewer may see; bind with {@link #visibleArgs}. A post marked as spam (`spam_at`, owner
     * 2026-12-17) is seen only by its author.
     */
    public static final String VISIBLE = "(p.author_id = ? OR (p.spam_at IS NULL AND p.author_id IN " + FRIENDS + " AND (p.audience = 'everyone' OR "
            + "(p.audience = 'circles' AND EXISTS (SELECT 1 FROM post_circles pc JOIN circle_members cm ON cm.owner_id = p.author_id "
            + "AND cm.circle_id = pc.circle_id WHERE pc.post_id = p.id AND cm.member_id = ?)))))";

    public static Object[] visibleArgs(byte[] viewer) {
        return new Object[] {viewer, viewer, viewer, viewer};
    }

    /**
     * True for replies `r` on posts `p` that `viewer` (a column, or "?" for a bound id) may see, once they may see the
     * post (owner decisions 2026-11-06 and 2026-12-11): replies stay with the people they came from. The viewer sees
     * their own replies, the post author's, and replies from people they're connected with or the author has put in
     * exactly the same circles as them, as the circles are now; the post's author sees every reply. The same on circle posts and Everyone posts.
     * Without this, Close Friends would learn who in Family the post also went to, and someone sharing one circle
     * would meet people from the author's other circles. A reply marked as spam (`spam_at`, owner 2026-12-17) is seen
     * only by its writer, not even by the post's author.
     */
    public static String replyVisibleTo(String viewer) {
        // An answer to a reply (owner request 2026-11-07) must also pass for the writer of the top reply it hangs from,
        // so it stays in that reply's circle however deep it goes.
        return "((r.spam_at IS NULL OR r.author_id = " + viewer + ") AND " + writerVisibleTo(viewer, "r.author_id") + " AND (r.scope_author_id IS NULL OR "
                + writerVisibleTo(viewer, "r.scope_author_id") + "))";
    }

    /**
     * True when `viewer` may see what `writer` says under post `p` (the rule above, for one writer): the two are
     * connected with each other (owner 2026-12-11: they already know each other, so it introduces nobody), or the author
     * has put them in exactly the same circles, at least one (owner 2026-12-11: sharing one circle isn't enough, as for
     * {@code CircleMates}; Bilal's Mathematics circle mustn't show his family to his friends). Someone in none of the
     * author's circles, connected with nobody else there, sees only their own and the author's.
     */
    private static String writerVisibleTo(String viewer, String writer) {
        return "(p.author_id = " + viewer + " OR " + writer + " = " + viewer + " OR " + writer + " = p.author_id "
                + "OR EXISTS (SELECT 1 FROM friendships fw WHERE fw.status = 'accepted' AND ((fw.user_a = " + viewer
                + " AND fw.user_b = " + writer + ") OR (fw.user_a = " + writer + " AND fw.user_b = " + viewer + "))) "
                + "OR (EXISTS (SELECT 1 FROM circle_members cv WHERE cv.owner_id = p.author_id AND cv.member_id = " + viewer + ") "
                + "AND " + noCircleWithout(viewer, writer) + " AND " + noCircleWithout(writer, viewer) + "))";
    }

    /** True when every circle of post `p`'s author that `a` is in has `b` in it too. */
    private static String noCircleWithout(String a, String b) {
        return "NOT EXISTS (SELECT 1 FROM circle_members xa WHERE xa.owner_id = p.author_id AND xa.member_id = " + a + " "
                + "AND NOT EXISTS (SELECT 1 FROM circle_members xb WHERE xb.owner_id = xa.owner_id AND xb.circle_id = xa.circle_id "
                + "AND xb.member_id = " + b + "))";
    }

    /**
     * True when the viewer `me.v` may see that `liker` liked post `p` (security audit 2026-12-03): likes stay in their
     * circle like replies, so who liked a post (or how many) never tells one circle who else it went to; the liker must
     * still be the author or the author's friend, and nobody either of us blocked is counted. Needs `p` and
     * {@link #ME} in the query, with the viewer bound first.
     */
    public static String likerVisible(String liker) {
        return "(" + liker + " = me.v OR (" + writerVisibleTo("me.v", liker) + " AND (" + liker + " = p.author_id OR EXISTS ("
                + "SELECT 1 FROM friendships f WHERE f.status = 'accepted' AND ((f.user_a = p.author_id AND f.user_b = " + liker + ") "
                + "OR (f.user_b = p.author_id AND f.user_a = " + liker + "))))"
                + " AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_id = me.v AND ub.blocked_id = " + liker + ") "
                + "OR (ub.blocker_id = " + liker + " AND ub.blocked_id = me.v))))";
    }

    /** The viewer as a one-row table `me` (column `v`), for {@link #likerVisible}: bind the viewer's id first. */
    public static final String ME = " CROSS JOIN (SELECT ? AS v) me ";

    /** {@link #replyVisibleTo} for a bound viewer; bind with {@link #replyVisibleArgs}. */
    public static final String REPLY_VISIBLE = replyVisibleTo("?");

    /** How many times {@link #REPLY_VISIBLE} binds the viewer. */
    private static final int REPLY_VISIBLE_PARAMS = (int) REPLY_VISIBLE.chars().filter(c -> c == '?').count();

    public static Object[] replyVisibleArgs(byte[] viewer) {
        Object[] args = new Object[REPLY_VISIBLE_PARAMS];
        java.util.Arrays.fill(args, viewer);
        return args;
    }

    /** `first`, then the viewer's {@link #replyVisibleArgs}, then `rest`: for queries with REPLY_VISIBLE in the middle. */
    public static Object[] withReplyArgs(Object[] first, byte[] viewer, Object... rest) {
        Object[] reply = replyVisibleArgs(viewer);
        Object[] out = new Object[first.length + reply.length + rest.length];
        System.arraycopy(first, 0, out, 0, first.length);
        System.arraycopy(reply, 0, out, first.length, reply.length);
        System.arraycopy(rest, 0, out, first.length + reply.length, rest.length);
        return out;
    }

    /** The reply's post, if the viewer may see both the post and the reply; otherwise empty (callers answer 404). */
    public Optional<byte[]> visibleReplyPost(byte[] viewer, byte[] replyId) {
        List<byte[]> post = jdbc.query("SELECT r.post_id FROM post_replies r JOIN posts p ON p.id = r.post_id WHERE r.id = ? AND "
                + REPLY_VISIBLE, (rs, i) -> rs.getBytes(1), withReplyArgs(new Object[] {replyId}, viewer));
        return post.isEmpty() || !canSee(viewer, post.get(0)) ? Optional.empty() : Optional.of(post.get(0));
    }

    private final JdbcTemplate jdbc;

    public PostAccess(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public boolean canSee(byte[] viewer, byte[] postId) {
        Object[] args = new Object[5];
        args[0] = postId;
        System.arraycopy(visibleArgs(viewer), 0, args, 1, 4);
        return !jdbc.queryForList("SELECT 1 FROM posts p WHERE p.id = ? AND " + VISIBLE, args).isEmpty();
    }

    public Optional<byte[]> authorOf(byte[] postId) {
        return jdbc.query("SELECT author_id FROM posts WHERE id = ?", (rs, i) -> rs.getBytes(1), (Object) postId).stream().findFirst();
    }

    /** The post's author if the viewer may see it; otherwise empty (callers answer 404, as for a missing post). */
    public Optional<byte[]> visibleAuthor(byte[] viewer, java.util.UUID postId) {
        byte[] id = Ids.bytes(postId);
        return canSee(viewer, id) ? authorOf(id) : Optional.empty();
    }
}
