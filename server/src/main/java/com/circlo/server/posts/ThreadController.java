package com.circlo.server.posts;

import com.circlo.server.auth.TokenService;
import com.circlo.server.notify.Notifier;
import com.circlo.server.social.People;
import com.circlo.server.web.ApiException;
import com.circlo.server.web.Ids;
import com.circlo.server.web.RateLimiter;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Replies and likes, on posts and on replies. Anyone who can see a post can add replies and likes, and nobody else.
 * Replies are seen only by people in exactly the same circles as their writer (PostAccess.replyVisibleTo), and replies from people I blocked are left out
 * for me. A person's replies are listed only where I could see them on the post.
 */
@RestController
public class ThreadController {

    static final int MAX_REPLY_CHARS = 500;

    private final JdbcTemplate jdbc;
    private final PostAccess access;
    private final People people;
    private final RateLimiter limiter;
    private final Notifier notifier;
    private final PostController posts;

    public ThreadController(JdbcTemplate jdbc, PostAccess access, People people, RateLimiter limiter, Notifier notifier, PostController posts) {
        this.jdbc = jdbc;
        this.access = access;
        this.people = people;
        this.limiter = limiter;
        this.notifier = notifier;
        this.posts = posts;
    }

    private static byte[] me(Jwt jwt) {
        return Ids.bytes(TokenService.userOf(jwt));
    }

    private byte[] visibleAuthor(byte[] me, UUID postId) {
        return access.visibleAuthor(me, postId).orElseThrow(ApiException::notFound);
    }

    // ---------- replies ----------

    /** `parentId`: the reply this answers, on the same post (optional). */
    public record NewReply(@NotNull @Size(max = 4 * MAX_REPLY_CHARS) String text, UUID parentId) {}

    /**
     * `parentId` and `replyingTo`: the reply this answers and who wrote it, only when I may see that reply (otherwise
     * both are null, so nobody learns who else is in the conversation).
     */
    public record ReplyView(UUID replyId, UUID authorId, People.Person author, String text, Instant createdAt, int likeCount,
            boolean likedByMe, UUID parentId, People.Person replyingTo, Instant editedAt) {}

    private record ReplyRow(UUID id, UUID post, UUID author, String body, Instant at, UUID parent, Instant editedAt) {}

    private static final String REPLY_COLUMNS = "r.id, r.post_id, r.author_id, r.body, r.created_at, r.parent_id, r.edited_at";

    private static ReplyRow replyRow(java.sql.ResultSet rs) throws java.sql.SQLException {
        byte[] parent = rs.getBytes(6);
        java.sql.Timestamp edited = rs.getTimestamp(7);
        return new ReplyRow(Ids.uuid(rs.getBytes(1)), Ids.uuid(rs.getBytes(2)), Ids.uuid(rs.getBytes(3)), rs.getString(4),
                rs.getTimestamp(5).toInstant(), parent == null ? null : Ids.uuid(parent), edited == null ? null : edited.toInstant());
    }

    /** Replies (already limited to what `viewer` may see) with their authors and likes, in the given order. */
    private List<ReplyView> replyViews(byte[] viewer, List<ReplyRow> rows) {
        if (rows.isEmpty()) {
            return List.of();
        }
        String marks = String.join(",", Collections.nCopies(rows.size(), "?"));
        Object[] ids = rows.stream().map(r -> Ids.bytes(r.id())).toArray();
        Map<UUID, Integer> likes = new HashMap<>();
        Object[] mineArgs = new Object[ids.length + 1];
        mineArgs[0] = viewer;
        System.arraycopy(ids, 0, mineArgs, 1, ids.length);
        // Only the likes this viewer may see (likes stay in their circle too).
        jdbc.query("SELECT rl.reply_id, COUNT(*) FROM reply_likes rl JOIN post_replies r ON r.id = rl.reply_id JOIN posts p ON p.id = r.post_id"
                + PostAccess.ME + "WHERE rl.reply_id IN (" + marks + ") AND " + PostAccess.likerVisible("rl.liker_id") + " GROUP BY rl.reply_id",
                rs -> {
                    likes.put(Ids.uuid(rs.getBytes(1)), rs.getInt(2));
                }, mineArgs);
        Set<UUID> liked = new HashSet<>(jdbc.query("SELECT reply_id FROM reply_likes WHERE liker_id = ? AND reply_id IN (" + marks + ")",
                (rs, i) -> Ids.uuid(rs.getBytes(1)), mineArgs));
        // The replies these answer, as far as I may see them, and who wrote them.
        List<UUID> parentIds = rows.stream().map(ReplyRow::parent).filter(Objects::nonNull).distinct().toList();
        Map<UUID, UUID> parentAuthor = new HashMap<>();
        if (!parentIds.isEmpty()) {
            jdbc.query("SELECT r.id, r.author_id FROM post_replies r JOIN posts p ON p.id = r.post_id WHERE r.id IN ("
                    + String.join(",", Collections.nCopies(parentIds.size(), "?")) + ") AND " + PostAccess.REPLY_VISIBLE
                    + " AND r.author_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?)",
                    rs -> {
                        parentAuthor.put(Ids.uuid(rs.getBytes(1)), Ids.uuid(rs.getBytes(2)));
                    }, PostAccess.withReplyArgs(parentIds.stream().map(Ids::bytes).toArray(), viewer, viewer));
        }
        List<UUID> everyone = new ArrayList<>(rows.stream().map(ReplyRow::author).toList());
        everyone.addAll(parentAuthor.values());
        Map<UUID, People.Person> authors = people.persons(everyone);
        return rows.stream().filter(r -> authors.containsKey(r.author()))
                .map(r -> {
                    UUID to = r.parent() == null ? null : parentAuthor.get(r.parent());
                    People.Person toPerson = to == null ? null : authors.get(to);
                    return new ReplyView(r.id(), r.author(), authors.get(r.author()), r.body(), r.at(), likes.getOrDefault(r.id(), 0),
                            liked.contains(r.id()), toPerson == null ? null : r.parent(), toPerson, r.editedAt());
                })
                .toList();
    }

    @PostMapping("/v1/posts/{postId}/replies")
    @ResponseStatus(HttpStatus.CREATED)
    public ReplyView reply(@AuthenticationPrincipal Jwt jwt, @PathVariable("postId") UUID postId, @Valid @RequestBody NewReply r) {
        byte[] me = me(jwt);
        byte[] postAuthor = visibleAuthor(me, postId);
        if (!limiter.tryAcquire("replies", me, 120, 60_000)) {
            throw ApiException.rateLimited();
        }
        String text = PostController.cleanText(r.text(), MAX_REPLY_CHARS, false);
        // Answering a reply: it must be on this post and one I can see. The answer stays in its circle (scope_author_id).
        byte[] parentAuthor = null;
        byte[] scope = null;
        if (r.parentId() != null) {
            record Parent(byte[] author, byte[] scope) {}
            Parent parent = jdbc.query("SELECT r.author_id, COALESCE(r.scope_author_id, r.author_id) FROM post_replies r "
                    + "JOIN posts p ON p.id = r.post_id WHERE r.id = ? AND r.post_id = ? AND " + PostAccess.REPLY_VISIBLE,
                    (rs, i) -> new Parent(rs.getBytes(1), rs.getBytes(2)),
                    PostAccess.withReplyArgs(new Object[] {Ids.bytes(r.parentId()), Ids.bytes(postId)}, me))
                    .stream().findFirst().orElseThrow(ApiException::notFound);
            parentAuthor = parent.author();
            scope = parent.scope();
        }
        UUID replyId = Ids.newId();
        Instant now = Instant.now();
        jdbc.update("INSERT INTO post_replies (id, post_id, author_id, body, created_at, parent_id, scope_author_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
                Ids.bytes(replyId), Ids.bytes(postId), me, text, Timestamp.from(now),
                r.parentId() == null ? null : Ids.bytes(r.parentId()), scope);
        notifier.changed(postAuthor);
        notifier.reply(postAuthor, me, postId, replyId);
        if (parentAuthor != null && !Arrays.equals(parentAuthor, postAuthor)) {
            notifier.changed(parentAuthor);
            notifier.reply(parentAuthor, me, postId, replyId);
        }
        UUID author = Ids.uuid(me);
        People.Person to = parentAuthor == null ? null : people.person(Ids.uuid(parentAuthor));
        return new ReplyView(replyId, author, people.person(author), text, now, 0, false, to == null ? null : r.parentId(), to, null);
    }

    @GetMapping("/v1/posts/{postId}/replies")
    public List<ReplyView> replies(@AuthenticationPrincipal Jwt jwt, @PathVariable("postId") UUID postId,
            @RequestParam(value = "after", required = false) Instant after,
            @RequestParam(value = "limit", defaultValue = "100") int limit) {
        byte[] me = me(jwt);
        visibleAuthor(me, postId);
        List<ReplyRow> rows = jdbc.query("SELECT " + REPLY_COLUMNS + " FROM post_replies r JOIN posts p ON p.id = r.post_id "
                + "WHERE r.post_id = ? AND r.created_at > ? AND r.author_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?) "
                + "AND " + PostAccess.REPLY_VISIBLE + " ORDER BY r.created_at, r.id LIMIT ?",
                (rs, i) -> replyRow(rs), PostAccess.withReplyArgs(
                        new Object[] {Ids.bytes(postId), Timestamp.from(after == null ? Instant.EPOCH : after), me}, me,
                        Math.max(1, Math.min(limit, 200))));
        return replyViews(me, rows);
    }

    /** One of a person's replies, with the post it answers (as I see that post). */
    public record UserReply(ReplyView reply, PostController.PostView post) {}

    /** A person's replies on posts I may see, newest first (their profile's Replies tab). */
    @GetMapping("/v1/users/{userId}/replies")
    public List<UserReply> userReplies(@AuthenticationPrincipal Jwt jwt, @PathVariable("userId") UUID userId,
            @RequestParam(value = "before", required = false) Instant before,
            @RequestParam(value = "limit", defaultValue = "30") int limit) {
        byte[] me = me(jwt);
        String notBlocked = " NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?)";
        Object[] first = new Object[5];
        first[0] = Ids.bytes(userId);
        System.arraycopy(PostAccess.visibleArgs(me), 0, first, 1, 4);
        Object[] args = PostAccess.withReplyArgs(first, me, Timestamp.from(before == null ? Instant.now().plusSeconds(60) : before), me, me,
                Math.max(1, Math.min(limit, 100)));
        List<ReplyRow> rows = jdbc.query("SELECT " + REPLY_COLUMNS + " FROM post_replies r JOIN posts p ON p.id = r.post_id "
                + "WHERE r.author_id = ? AND " + PostAccess.VISIBLE + " AND " + PostAccess.REPLY_VISIBLE
                + " AND r.created_at < ? AND r.author_id" + notBlocked
                + " AND p.author_id" + notBlocked + " ORDER BY r.created_at DESC LIMIT ?", (rs, i) -> replyRow(rs), args);
        if (rows.isEmpty()) {
            return List.of();
        }
        List<UUID> postIds = rows.stream().map(ReplyRow::post).distinct().toList();
        Map<UUID, PostController.PostView> byId = new HashMap<>();
        for (PostController.PostView v : posts.views(me, "WHERE p.id IN (" + String.join(",", Collections.nCopies(postIds.size(), "?")) + ")",
                postIds.stream().map(Ids::bytes).toArray())) {
            byId.put(v.postId(), v);
        }
        Map<UUID, UUID> postOf = new HashMap<>();
        rows.forEach(r -> postOf.put(r.id(), r.post()));
        return replyViews(me, rows).stream().filter(v -> byId.containsKey(postOf.get(v.replyId())))
                .map(v -> new UserReply(v, byId.get(postOf.get(v.replyId())))).toList();
    }

    /**
     * Changes the words of my reply (owner 2026-12-08), on a post I can still see: up to the reply limit, never empty.
     * Only the reply's author (the post's author may delete it, not reword it); anyone else, 404. The old words aren't
     * kept.
     */
    @PutMapping("/v1/posts/{postId}/replies/{replyId}/text")
    @Transactional
    public ReplyView editReply(@AuthenticationPrincipal Jwt jwt, @PathVariable("postId") UUID postId, @PathVariable("replyId") UUID replyId,
            @Valid @RequestBody PostController.NewText t) {
        byte[] me = me(jwt);
        byte[] postAuthor = visibleAuthor(me, postId);
        if (!limiter.tryAcquire("replies", me, 120, 60_000)) {
            throw ApiException.rateLimited();
        }
        String text = PostController.cleanText(t.text(), MAX_REPLY_CHARS, false);
        if (jdbc.update("UPDATE post_replies SET body = ?, edited_at = ? WHERE id = ? AND post_id = ? AND author_id = ?", text,
                Timestamp.from(Instant.now()), Ids.bytes(replyId), Ids.bytes(postId), me) != 1) {
            throw ApiException.notFound();
        }
        notifier.changed(postAuthor);
        List<ReplyRow> rows = jdbc.query("SELECT " + REPLY_COLUMNS + " FROM post_replies r WHERE r.id = ?", (rs, i) -> replyRow(rs),
                (Object) Ids.bytes(replyId));
        return replyViews(me, rows).get(0);
    }

    /** The reply's author, or the post's author, may delete it. */
    @DeleteMapping("/v1/posts/{postId}/replies/{replyId}")
    @Transactional
    public Map<String, String> deleteReply(@AuthenticationPrincipal Jwt jwt, @PathVariable("postId") UUID postId,
            @PathVariable("replyId") UUID replyId) {
        byte[] me = me(jwt);
        byte[] author = visibleAuthor(me, postId);
        int n = Arrays.equals(me, author)
                ? jdbc.update("DELETE FROM post_replies WHERE id = ? AND post_id = ?", Ids.bytes(replyId), Ids.bytes(postId))
                : jdbc.update("DELETE FROM post_replies WHERE id = ? AND post_id = ? AND author_id = ?", Ids.bytes(replyId), Ids.bytes(postId), me);
        if (n != 1) {
            throw ApiException.notFound();
        }
        notifier.changed(author);
        return Map.of("status", "deleted");
    }

    // ---------- likes on replies ----------

    /** The reply's author, if the reply is on this post and I may see the post and the reply; otherwise 404. */
    private byte[] visibleReplyAuthor(byte[] me, UUID postId, UUID replyId) {
        visibleAuthor(me, postId);
        return jdbc.query("SELECT r.author_id FROM post_replies r JOIN posts p ON p.id = r.post_id WHERE r.id = ? AND r.post_id = ? AND "
                + PostAccess.REPLY_VISIBLE, (rs, i) -> rs.getBytes(1),
                PostAccess.withReplyArgs(new Object[] {Ids.bytes(replyId), Ids.bytes(postId)}, me))
                .stream().findFirst().orElseThrow(ApiException::notFound);
    }

    @PutMapping("/v1/posts/{postId}/replies/{replyId}/like")
    public Map<String, String> likeReply(@AuthenticationPrincipal Jwt jwt, @PathVariable("postId") UUID postId,
            @PathVariable("replyId") UUID replyId) {
        byte[] me = me(jwt);
        byte[] author = visibleReplyAuthor(me, postId, replyId);
        jdbc.update("INSERT IGNORE INTO reply_likes (reply_id, liker_id, created_at) VALUES (?, ?, ?)", Ids.bytes(replyId), me,
                Timestamp.from(Instant.now()));
        notifier.changed(author);
        return Map.of("status", "liked");
    }

    @DeleteMapping("/v1/posts/{postId}/replies/{replyId}/like")
    public Map<String, String> unlikeReply(@AuthenticationPrincipal Jwt jwt, @PathVariable("postId") UUID postId,
            @PathVariable("replyId") UUID replyId) {
        byte[] me = me(jwt);
        byte[] author = visibleReplyAuthor(me, postId, replyId);
        jdbc.update("DELETE FROM reply_likes WHERE reply_id = ? AND liker_id = ?", Ids.bytes(replyId), me);
        notifier.changed(author);
        return Map.of("status", "unliked");
    }

    // ---------- likes ----------

    @PutMapping("/v1/posts/{postId}/like")
    public Map<String, String> like(@AuthenticationPrincipal Jwt jwt, @PathVariable("postId") UUID postId) {
        byte[] me = me(jwt);
        byte[] author = visibleAuthor(me, postId);
        jdbc.update("INSERT IGNORE INTO post_likes (post_id, liker_id, created_at) VALUES (?, ?, ?)", Ids.bytes(postId), me,
                Timestamp.from(Instant.now()));
        notifier.changed(author);
        return Map.of("status", "liked");
    }

    @DeleteMapping("/v1/posts/{postId}/like")
    public Map<String, String> unlike(@AuthenticationPrincipal Jwt jwt, @PathVariable("postId") UUID postId) {
        byte[] me = me(jwt);
        byte[] author = visibleAuthor(me, postId);
        jdbc.update("DELETE FROM post_likes WHERE post_id = ? AND liker_id = ?", Ids.bytes(postId), me);
        notifier.changed(author);
        return Map.of("status", "unliked");
    }

    @GetMapping("/v1/posts/{postId}/likes")
    public List<People.Person> likes(@AuthenticationPrincipal Jwt jwt, @PathVariable("postId") UUID postId) {
        byte[] me = me(jwt);
        visibleAuthor(me, postId);
        List<UUID> ids = jdbc.query("SELECT l.liker_id FROM post_likes l JOIN posts p ON p.id = l.post_id" + PostAccess.ME
                + "WHERE l.post_id = ? AND " + PostAccess.likerVisible("l.liker_id") + " ORDER BY l.created_at",
                (rs, i) -> Ids.uuid(rs.getBytes(1)), me, Ids.bytes(postId));
        Map<UUID, People.Person> persons = people.persons(ids);
        return ids.stream().filter(persons::containsKey).map(persons::get).toList();
    }
}
