package com.circlo.server.posts;

import com.circlo.server.auth.TokenService;
import com.circlo.server.notify.Notifier;
import com.circlo.server.media.Attachments;
import com.circlo.server.media.MediaSweeper;
import com.circlo.server.shelf.ShelfItems;
import com.circlo.server.social.CircleController;
import com.circlo.server.social.People;
import com.circlo.server.web.ApiException;
import com.circlo.server.web.ClientFeatures;
import com.circlo.server.web.Ids;
import com.circlo.server.web.RateLimiter;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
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
 * Posts: text up to 1,500 characters and up to 4 photos or 1 video (imported ones more: ImportController), shared with Only me, Everyone (all my friends) or
 * one or more of my circles. The audience is returned only to the author; readers never learn which circle a post
 * went to.
 */
@RestController
public class PostController {

    public static final int MAX_CHARS = 1500;

    private final JdbcTemplate jdbc;
    private final PostAccess access;
    private final People people;
    private final Attachments attachments;
    private final RateLimiter limiter;
    private final Notifier notifier;
    private final ShelfItems shelf;

    public PostController(JdbcTemplate jdbc, PostAccess access, People people, Attachments attachments, RateLimiter limiter,
            Notifier notifier, ShelfItems shelf) {
        this.shelf = shelf;
        this.jdbc = jdbc;
        this.access = access;
        this.people = people;
        this.attachments = attachments;
        this.limiter = limiter;
        this.notifier = notifier;
    }

    private static byte[] me(Jwt jwt) {
        return Ids.bytes(TokenService.userOf(jwt));
    }

    // ---------- create ----------

    /** `kind`: onlyMe, everyone or circles (with `circles`: one or more of my circle ids). */
    public record Audience(@NotNull @Pattern(regexp = "onlyMe|everyone|circles") String kind, @Size(max = CircleController.MAX_CIRCLES) List<Integer> circles) {}

    public record NewPost(@NotNull @Size(max = 4 * MAX_CHARS) String text, @NotNull @Valid Audience audience,
            @Size(max = Attachments.MAX_PER_ITEM) List<Attachments.@Valid NewAttachment> media, @Valid ShelfItems.PostShelf shelf) {}

    static String cleanText(String text, int max, boolean allowEmpty) {
        String t = text == null ? "" : text.strip();
        int n = t.codePointCount(0, t.length());
        if (n > max || (!allowEmpty && n == 0)) {
            throw ApiException.badRequest("invalid_text");
        }
        return t;
    }

    @PostMapping("/v1/posts")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public PostView create(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody NewPost p) {
        byte[] me = me(jwt);
        if (!limiter.tryAcquire("posts", me, 30, 60_000)) {
            throw ApiException.rateLimited();
        }
        List<Attachments.NewAttachment> media = p.media() == null ? List.of() : p.media();
        // A post about a Shelf item, like a photo post, doesn't need words.
        String text = cleanText(p.text(), MAX_CHARS, !media.isEmpty() || p.shelf() != null);
        Chosen chosen = chosen(me, p.audience());
        UUID postId = Ids.newId();
        byte[] id = Ids.bytes(postId);
        jdbc.update("INSERT INTO posts (id, author_id, body, audience, created_at) VALUES (?, ?, ?, ?, ?)", id, me, text, chosen.kind(),
                Timestamp.from(Instant.now()));
        for (int c : chosen.circles()) {
            jdbc.update("INSERT INTO post_circles (post_id, circle_id) VALUES (?, ?)", id, c);
        }
        attachments.attach(me, id, null, media);
        if (p.shelf() != null) {
            shelf.attach(me, id, p.shelf(), ShelfItems.forPost(chosen.kind(), chosen.circles()));
        }
        // Open timelines of everyone who may see it show "New posts" right away; it counts towards their evening reminder.
        List<UUID> readers = readers(me, id);
        notifier.changed(readers);
        notifier.posted(me, readers);
        return views(me, "WHERE p.id = ?", id).get(0);
    }

    /** An audience as stored: `kind` only_me, everyone or circles, and the circle ids (sorted, for circles only). */
    record Chosen(String kind, List<Integer> circles) {}

    /** Checks an audience against my circles; a circle choice needs one or more circles that are mine. */
    Chosen chosen(byte[] me, Audience a) {
        String kind = switch (a.kind()) {
            case "onlyMe" -> "only_me";
            case "everyone" -> "everyone";
            default -> "circles";
        };
        if (!kind.equals("circles")) {
            return new Chosen(kind, List.of());
        }
        Set<Integer> mine = new HashSet<>(jdbc.queryForList("SELECT id FROM circles WHERE owner_id = ?", Integer.class, (Object) me));
        List<Integer> circles = a.circles() == null ? List.of() : a.circles().stream().distinct().sorted().toList();
        if (circles.isEmpty() || !mine.containsAll(circles)) {
            throw ApiException.badRequest("invalid_audience");
        }
        return new Chosen(kind, circles);
    }

    /** Everyone other than me who may see my post now. */
    private List<UUID> readers(byte[] me, byte[] postId) {
        String kind = jdbc.queryForObject("SELECT audience FROM posts WHERE id = ?", String.class, (Object) postId);
        return switch (kind) {
            case "only_me" -> List.of();
            case "everyone" -> jdbc.query(PostAccess.FRIENDS.substring(1, PostAccess.FRIENDS.length() - 1), (rs, i) -> Ids.uuid(rs.getBytes(1)), me, me);
            default -> jdbc.query("SELECT DISTINCT cm.member_id FROM post_circles pc JOIN circle_members cm ON cm.owner_id = ? "
                    + "AND cm.circle_id = pc.circle_id WHERE pc.post_id = ?", (rs, i) -> Ids.uuid(rs.getBytes(1)), me, postId);
        };
    }

    /**
     * Changes who may see my post (owner decision 2026-11-06), at once and everywhere, like moving people between
     * circles: added people see it with its replies, removed people lose it. Nobody is told. Only the author can do
     * this; for anyone else the post is "not found", so it gives nothing away.
     */
    @PutMapping("/v1/posts/{postId}/audience")
    @Transactional
    public PostView changeAudience(@AuthenticationPrincipal Jwt jwt, @PathVariable("postId") UUID postId, @Valid @RequestBody Audience a) {
        byte[] me = me(jwt);
        byte[] id = Ids.bytes(postId);
        if (jdbc.queryForList("SELECT 1 FROM posts WHERE id = ? AND author_id = ? FOR UPDATE", id, me).isEmpty()) {
            throw ApiException.notFound();
        }
        Chosen chosen = chosen(me, a);
        Set<UUID> affected = new HashSet<>(readers(me, id));
        jdbc.update("UPDATE posts SET audience = ? WHERE id = ?", chosen.kind(), id);
        jdbc.update("DELETE FROM post_circles WHERE post_id = ?", (Object) id);
        for (int c : chosen.circles()) {
            jdbc.update("INSERT INTO post_circles (post_id, circle_id) VALUES (?, ?)", id, c);
        }
        // Open apps of those who gained or lost it refresh, without being told why.
        affected.addAll(readers(me, id));
        notifier.changed(List.copyOf(affected));
        return views(me, "WHERE p.id = ?", id).get(0);
    }

    private static Object[] concat(Object[] a, Object[] b) {
        Object[] out = new Object[a.length + b.length];
        System.arraycopy(a, 0, out, 0, a.length);
        System.arraycopy(b, 0, out, a.length, b.length);
        return out;
    }

    // ---------- read ----------

    /** The audience of my own post. Never present on other people's posts. */
    public record AudienceView(String kind, List<Integer> circles) {}

    /**
     * `importedFrom`: the network an imported post came from (`instagram`), shown beside its date; null otherwise.
     * `editedAt`: when its author last changed its words; null if never.
     */
    public record PostView(UUID postId, UUID authorId, People.Person author, String text, Instant createdAt,
            List<Attachments.AttachmentView> media, int replyCount, int likeCount, boolean likedByMe, AudienceView audience,
            ShelfItems.ShelfView shelf, String importedFrom, Instant editedAt) {}

    private static final String SELECT = "SELECT p.id, p.author_id, p.body, p.audience, p.created_at, p.imported_source, p.edited_at FROM posts p ";

    /** Posts matching `where` (which must already limit them to what `viewer` may see), with everything a card needs. */
    List<PostView> views(byte[] viewer, String where, Object... args) {
        record Row(UUID id, UUID author, String body, String audience, Instant createdAt, String importedFrom, Instant editedAt) {}
        List<Row> rows = jdbc.query(SELECT + where, (rs, i) -> new Row(Ids.uuid(rs.getBytes(1)), Ids.uuid(rs.getBytes(2)), rs.getString(3),
                rs.getString(4), rs.getTimestamp(5).toInstant(), rs.getString(6),
                rs.getTimestamp(7) == null ? null : rs.getTimestamp(7).toInstant()), args);
        if (rows.isEmpty()) {
            return List.of();
        }
        List<UUID> ids = rows.stream().map(Row::id).toList();
        String marks = String.join(",", Collections.nCopies(ids.size(), "?"));
        Object[] idArgs = ids.stream().map(Ids::bytes).toArray();
        Map<UUID, People.Person> authors = people.persons(rows.stream().map(Row::author).toList());
        Map<UUID, List<Attachments.AttachmentView>> media = attachments.of("post_id", ids);
        Map<UUID, ShelfItems.ShelfView> shelves = shelf.ofPosts(ids);
        // Only the replies this viewer may see, so the count doesn't tell them about other circles' replies.
        Map<UUID, Integer> replies = counts("SELECT r.post_id, COUNT(*) FROM post_replies r JOIN posts p ON p.id = r.post_id WHERE r.post_id IN ("
                + marks + ") AND " + PostAccess.REPLY_VISIBLE + " GROUP BY r.post_id", concat(idArgs, PostAccess.replyVisibleArgs(viewer)));
        // Only the likes this viewer may see (likes stay in their circle too).
        Map<UUID, Integer> likes = counts("SELECT l.post_id, COUNT(*) FROM post_likes l JOIN posts p ON p.id = l.post_id" + PostAccess.ME
                + "WHERE l.post_id IN (" + marks + ") AND " + PostAccess.likerVisible("l.liker_id") + " GROUP BY l.post_id",
                concat(new Object[] {viewer}, idArgs));
        Set<UUID> liked = new HashSet<>(jdbc.query("SELECT post_id FROM post_likes WHERE liker_id = ? AND post_id IN (" + marks + ")",
                (rs, i) -> Ids.uuid(rs.getBytes(1)), concat(new Object[] {viewer}, idArgs)));
        Map<UUID, List<Integer>> circles = new HashMap<>();
        jdbc.query("SELECT post_id, circle_id FROM post_circles WHERE post_id IN (" + marks + ") ORDER BY circle_id",
                rs -> {
                    circles.computeIfAbsent(Ids.uuid(rs.getBytes(1)), k -> new ArrayList<>()).add(rs.getInt(2));
                }, idArgs);
        UUID me = Ids.uuid(viewer);
        boolean albums = ClientFeatures.has(Attachments.ALBUMS);
        return rows.stream().filter(r -> authors.containsKey(r.author())).map(r -> {
            AudienceView audience = null;
            if (r.author().equals(me)) {
                audience = switch (r.audience()) {
                    case "only_me" -> new AudienceView("onlyMe", List.of());
                    case "everyone" -> new AudienceView("everyone", List.of());
                    default -> new AudienceView("circles", circles.getOrDefault(r.id(), List.of()));
                };
            }
            // An app that doesn't know this kind (before Shelf, or before Things) gets the line in the text instead of a
            // card it can't draw (an app given a kind it didn't know crashed: 2026-12-01), so the post is never empty.
            ShelfItems.ShelfView about = shelves.get(r.id());
            boolean card = about != null && ShelfItems.understood(about.kind(), about.state());
            String text = about != null && !card ? ShelfItems.withLine(r.body(), about) : r.body();
            List<Attachments.AttachmentView> items = media.getOrDefault(r.id(), List.of());
            return new PostView(r.id(), r.author(), authors.get(r.author()), text, r.createdAt(), albums ? items : Attachments.forOlderApps(items),
                    replies.getOrDefault(r.id(), 0), likes.getOrDefault(r.id(), 0), liked.contains(r.id()), audience, card ? about : null,
                    r.importedFrom(), r.editedAt());
        }).toList();
    }

    private Map<UUID, Integer> counts(String sql, Object[] ids) {
        Map<UUID, Integer> out = new HashMap<>();
        jdbc.query(sql, rs -> {
            out.put(Ids.uuid(rs.getBytes(1)), rs.getInt(2));
        }, ids);
        return out;
    }

    private static Timestamp cursor(Instant before) {
        return Timestamp.from(before == null ? Instant.now().plusSeconds(60) : before);
    }

    private static int clamp(int limit, int max) {
        return Math.max(1, Math.min(limit, max));
    }

    /** My posts and my friends' posts that I may see, newest first. */
    @GetMapping("/v1/feed")
    public List<PostView> feed(@AuthenticationPrincipal Jwt jwt, @RequestParam(value = "before", required = false) Instant before,
            @RequestParam(value = "limit", defaultValue = "30") int limit) {
        byte[] me = me(jwt);
        return views(me, "WHERE " + PostAccess.VISIBLE + " AND p.created_at < ? ORDER BY p.created_at DESC LIMIT ?",
                concat(PostAccess.visibleArgs(me), new Object[] {cursor(before), clamp(limit, 100)}));
    }

    /**
     * One person's posts that I may see (mine, or a friend's), newest first, or oldest first with `order=oldest`
     * (owner 2026-12-08: so people can see someone's older posts), paged with `before` or `after` the last one shown.
     * `since` and `until` keep them to a time range (the app sends a year in the viewer's own time). On my own profile,
     * `audience` shows only the posts I shared with Only me (`onlyMe`), Everyone (`everyone`) or one of my circles (its
     * id). It's refused on anyone else's posts, since it would reveal their circles.
     */
    @GetMapping("/v1/users/{userId}/posts")
    public List<PostView> posts(@AuthenticationPrincipal Jwt jwt, @PathVariable("userId") UUID userId,
            @RequestParam(value = "before", required = false) Instant before,
            @RequestParam(value = "after", required = false) Instant after,
            @RequestParam(value = "order", defaultValue = "newest") String order,
            @RequestParam(value = "since", required = false) Instant since,
            @RequestParam(value = "until", required = false) Instant until,
            @RequestParam(value = "limit", defaultValue = "30") int limit,
            @RequestParam(value = "audience", required = false) String audience) {
        byte[] me = me(jwt);
        boolean oldest = switch (order) {
            case "newest" -> false;
            case "oldest" -> true;
            default -> throw ApiException.badRequest("invalid_order");
        };
        Filter f = authorFilter(jwt, me, userId, audience);
        String range = (since == null ? "" : " AND p.created_at >= ?") + (until == null ? "" : " AND p.created_at < ?");
        List<Object> args = new ArrayList<>(List.of(f.args()));
        if (since != null) {
            args.add(Timestamp.from(since));
        }
        if (until != null) {
            args.add(Timestamp.from(until));
        }
        String page;
        if (oldest) {
            page = " AND p.created_at > ? ORDER BY p.created_at ASC LIMIT ?";
            args.add(Timestamp.from(after == null ? Instant.EPOCH : after));
        } else {
            page = " AND p.created_at < ? ORDER BY p.created_at DESC LIMIT ?";
            args.add(cursor(before));
        }
        args.add(clamp(limit, 100));
        return views(me, "WHERE " + f.sql() + range + page, args.toArray());
    }

    /** One year someone has posts in that I may see, and how many. */
    public record YearCount(int year, int count) {}

    /**
     * The years a person has posts in that I may see, newest first, for the profile's year filter (owner 2026-12-08:
     * "filter should show the years that the user has posts"). `offset` is the viewer's distance from UTC in minutes,
     * so a post late on 31 December counts in the year it was where they are; it isn't kept. `audience` as for posts.
     */
    @GetMapping("/v1/users/{userId}/posts/years")
    public List<YearCount> years(@AuthenticationPrincipal Jwt jwt, @PathVariable("userId") UUID userId,
            @RequestParam(value = "offset", defaultValue = "0") int offset,
            @RequestParam(value = "audience", required = false) String audience) {
        byte[] me = me(jwt);
        if (Math.abs(offset) > 14 * 60) {
            throw ApiException.badRequest("invalid_offset");
        }
        Filter f = authorFilter(jwt, me, userId, audience);
        // Counted here, not with YEAR() in SQL: DATETIME holds the server's local time, Timestamp gives the true instant.
        ZoneOffset zone = ZoneOffset.ofTotalSeconds(offset * 60);
        Map<Integer, Integer> counts = new TreeMap<>(Comparator.reverseOrder());
        jdbc.query("SELECT p.created_at FROM posts p WHERE " + f.sql(), rs -> {
            counts.merge(rs.getTimestamp(1).toInstant().atOffset(zone).getYear(), 1, Integer::sum);
        }, f.args());
        return counts.entrySet().stream().map(e -> new YearCount(e.getKey(), e.getValue())).toList();
    }

    private record Filter(String sql, Object[] args) {}

    /** One author's posts that I may see, and on my own profile only those with the given audience. */
    private static Filter authorFilter(Jwt jwt, byte[] me, UUID userId, String audience) {
        String filter = "";
        Object[] filterArgs = {};
        if (audience != null) {
            if (!userId.equals(TokenService.userOf(jwt))) {
                throw ApiException.badRequest("invalid_audience");
            }
            if (audience.equals("onlyMe") || audience.equals("everyone")) {
                filter = " AND p.audience = ?";
                filterArgs = new Object[] {audience.equals("onlyMe") ? "only_me" : "everyone"};
            } else if (audience.matches("\\d{1,9}")) {
                filter = " AND p.audience = 'circles' AND EXISTS (SELECT 1 FROM post_circles fc WHERE fc.post_id = p.id AND fc.circle_id = ?)";
                filterArgs = new Object[] {Integer.parseInt(audience)};
            } else {
                throw ApiException.badRequest("invalid_audience");
            }
        }
        return new Filter("p.author_id = ? AND " + PostAccess.VISIBLE + filter,
                concat(concat(new Object[] {Ids.bytes(userId)}, PostAccess.visibleArgs(me)), filterArgs));
    }

    /** "See what they can see": my posts exactly as this friend sees them (without my audience badges). */
    @GetMapping("/v1/me/preview/{friendId}")
    public List<PostView> previewAs(@AuthenticationPrincipal Jwt jwt, @PathVariable("friendId") UUID friendId,
            @RequestParam(value = "before", required = false) Instant before,
            @RequestParam(value = "limit", defaultValue = "30") int limit) {
        byte[] me = me(jwt);
        byte[] friend = Ids.bytes(friendId);
        if (!people.friends(me, friend)) {
            throw ApiException.notFound();
        }
        return views(friend, "WHERE p.author_id = ? AND " + PostAccess.VISIBLE + " AND p.created_at < ? ORDER BY p.created_at DESC LIMIT ?",
                concat(concat(new Object[] {me}, PostAccess.visibleArgs(friend)), new Object[] {cursor(before), clamp(limit, 100)}));
    }

    @GetMapping("/v1/posts/{postId}")
    public PostView post(@AuthenticationPrincipal Jwt jwt, @PathVariable("postId") UUID postId) {
        byte[] me = me(jwt);
        List<PostView> v = views(me, "WHERE p.id = ? AND " + PostAccess.VISIBLE, concat(new Object[] {Ids.bytes(postId)}, PostAccess.visibleArgs(me)));
        if (v.isEmpty()) {
            throw ApiException.notFound();
        }
        return v.get(0);
    }

    // ---------- edit ----------

    public record NewText(@NotNull @Size(max = 4 * ImportController.MAX_CHARS) String text) {}

    /**
     * Changes the words of my post (owner 2026-12-08). The same rules as when it was made: up to 1,500 characters (an
     * imported post 5,000), and not empty unless it has photos, a video or a Shelf item. Its date, photos and audience
     * stay; `editedAt` says it was changed; the old words aren't kept. Anyone else, or a post that isn't mine: 404.
     */
    @PutMapping("/v1/posts/{postId}/text")
    @Transactional
    public PostView editText(@AuthenticationPrincipal Jwt jwt, @PathVariable("postId") UUID postId, @Valid @RequestBody NewText t) {
        byte[] me = me(jwt);
        byte[] id = Ids.bytes(postId);
        record Mine(boolean imported, boolean hasMedia, boolean hasShelf) {}
        Mine post = jdbc.query("""
                SELECT p.imported_source IS NOT NULL,
                       EXISTS (SELECT 1 FROM attachments a WHERE a.post_id = p.id),
                       EXISTS (SELECT 1 FROM post_shelf s WHERE s.post_id = p.id)
                FROM posts p WHERE p.id = ? AND p.author_id = ?""",
                (rs, i) -> new Mine(rs.getBoolean(1), rs.getBoolean(2), rs.getBoolean(3)), id, me)
                .stream().findFirst().orElseThrow(ApiException::notFound);
        if (!limiter.tryAcquire("posts", me, 30, 60_000)) {
            throw ApiException.rateLimited();
        }
        String text = cleanText(t.text(), post.imported() ? ImportController.MAX_CHARS : MAX_CHARS, post.hasMedia() || post.hasShelf());
        jdbc.update("UPDATE posts SET body = ?, edited_at = ? WHERE id = ? AND author_id = ?", text, Timestamp.from(Instant.now()), id, me);
        notifier.changed(readers(me, id));
        return views(me, "WHERE p.id = ?", id).get(0);
    }

    /** Deletes my post with its replies and likes; its files are removed from the bucket by the sweeper. */
    @DeleteMapping("/v1/posts/{postId}")
    @Transactional
    public Map<String, String> delete(@AuthenticationPrincipal Jwt jwt, @PathVariable("postId") UUID postId) {
        byte[] id = Ids.bytes(postId);
        if (jdbc.update("DELETE FROM posts WHERE id = ? AND author_id = ?", id, me(jwt)) != 1) {
            throw ApiException.notFound();
        }
        MediaSweeper.release(jdbc, "post_id = ?", (Object) id);
        return Map.of("status", "deleted");
    }
}
