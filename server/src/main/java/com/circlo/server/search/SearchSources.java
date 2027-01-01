package com.circlo.server.search;

import com.circlo.server.chats.ChatAccess;
import com.circlo.server.posts.PostAccess;
import com.circlo.server.reading.ReadingImages;
import com.circlo.server.search.SearchSource.Found;
import com.circlo.server.shelf.ShelfItems;
import com.circlo.server.storage.MediaUrlSigner;
import com.circlo.server.web.Ids;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * Everything search looks through and who may see it (PLAN.md, version 1.4.3), with the same rules as the endpoints that
 * open those things. Anything new here needs its place in SearchAccessIT.
 */
@Component
class SearchSources {

    private static final String CI = SearchSource.CI;

    /** Nobody blocked either way, for the user id in `column`. */
    private static String notBlocked(String column) {
        return column + " NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?) AND " + column
                + " NOT IN (SELECT blocker_id FROM user_blocks WHERE blocked_id = ?)";
    }

    private static final String POST = "(" + PostAccess.VISIBLE + ") AND " + notBlocked("p.author_id");

    /**
     * Me and my friends, joined first so the database reads only their posts, by index, however many everyone else has.
     * It decides nothing: {@link PostAccess#VISIBLE} still checks every post.
     */
    private static final String AUTHORS = "(SELECT user_b AS id FROM friendships WHERE user_a = ? AND status = 'accepted' "
            + "UNION SELECT user_a FROM friendships WHERE user_b = ? AND status = 'accepted' UNION SELECT id FROM users WHERE id = ?) au ";

    /** A chat's name: a group's own, else the others in it. */
    private static final String CHAT_NAME = "COALESCE(c.name, (SELECT GROUP_CONCAT(COALESCE(u.name, u.username) ORDER BY o.joined_at SEPARATOR ', ') "
            + "FROM chat_members o JOIN users u ON u.id = o.user_id WHERE o.chat_id = c.id AND o.user_id <> cm.user_id))";

    /** The other person in a chat of two. */
    private static final String CHAT_PERSON = "(SELECT IF(COUNT(*) = 1, MAX(o.user_id), NULL) FROM chat_members o WHERE o.chat_id = c.id AND o.user_id <> cm.user_id)";

    private final MediaUrlSigner signer;
    private final ReadingImages images;

    SearchSources(MediaUrlSigner signer, ReadingImages images) {
        this.signer = signer;
        this.images = images;
    }

    private String image(String url) {
        return url == null ? null : images.path(url, Instant.now());
    }

    private static UUID uuid(ResultSet rs, int column) throws SQLException {
        byte[] b = rs.getBytes(column);
        return b == null ? null : Ids.uuid(b);
    }

    private static Found byTime(Hit hit, UUID person, Timestamp at, byte[] id) {
        return new Found(hit, person, at, id);
    }

    private static Found byName(Hit hit, UUID person) {
        return new Found(hit, person, null, null);
    }

    List<SearchSource> all() {
        return List.of(posts(), replies(), people(), circles(), chats(), messages(), shelf(), rolodex(), lists(), todos(false), todos(true), feeds(),
                articles());
    }

    private SearchSource posts() {
        return new SearchSource("posts", "posts", null, "p.id, p.author_id, p.body, p.created_at, s.title",
                AUTHORS + "JOIN posts p ON p.author_id = au.id LEFT JOIN post_shelf s ON s.post_id = p.id", "TRUE", POST,
                "CONCAT_WS('\n', p.body, s.title)" + CI + "{w}", null, "p.created_at", "p.id", (rs, q) -> {
                    String body = rs.getString(3);
                    String text = body.isBlank() ? rs.getString(5) : body;
                    return byTime(new Hit("post", uuid(rs, 1).toString(), null, q.excerpt(text), null, null, rs.getString(5),
                            rs.getTimestamp(4).toInstant(), null, null, null, null), uuid(rs, 2), rs.getTimestamp(4), rs.getBytes(1));
                });
    }

    /** The post and the reply must both be ones I may see. */
    private SearchSource replies() {
        return new SearchSource("posts", "replies", null, "r.id, r.author_id, r.body, r.created_at, r.post_id",
                AUTHORS + "JOIN posts p ON p.author_id = au.id JOIN post_replies r ON r.post_id = p.id",
                "TRUE", POST + " AND " + PostAccess.REPLY_VISIBLE + " AND " + notBlocked("r.author_id"),
                "r.body" + CI + "{w}", null, "r.created_at", "r.id", (rs, q) -> byTime(new Hit("reply", uuid(rs, 1).toString(), null,
                        q.excerpt(rs.getString(3)), null, null, null, rs.getTimestamp(4).toInstant(), uuid(rs, 5), null, null, null),
                        uuid(rs, 2), rs.getTimestamp(4), rs.getBytes(1)));
    }

    /** My connections only: nobody else can be found (owner 2026-10-28), not even by their exact @username. */
    private SearchSource people() {
        String name = "COALESCE(u.name, u.username)";
        return new SearchSource("people", "people", null, "u.id, " + name + ", u.username", "users u",
                "u.id IN " + PostAccess.FRIENDS, "u.status = 'active' AND " + notBlocked("u.id"),
                "CONCAT_WS('\n', u.name, u.username)" + CI + "{w}", name, null, "u.id",
                (rs, q) -> byName(new Hit("person", uuid(rs, 1).toString(), rs.getString(2), null, null, null, "@" + rs.getString(3), null, null, null,
                        null, null), uuid(rs, 1)));
    }

    private SearchSource circles() {
        return new SearchSource("people", "circles", null, "ci.id, ci.name", "circles ci", "ci.owner_id = ?", "TRUE", "ci.name" + CI + "{w}", "ci.name", null,
                "ci.id", (rs, q) -> byName(new Hit("circle", Integer.toString(rs.getInt(1)), rs.getString(2), null, null, null, null, null, null, null,
                        null, null), null));
    }

    /** The chats in my inbox, by a group's name, or the others' names when it has none. */
    private SearchSource chats() {
        return new SearchSource("messages", "chats", null, "c.id, " + CHAT_NAME + ", " + CHAT_PERSON,
                "chat_members cm JOIN chats c ON c.id = cm.chat_id",
                "cm.user_id = ?", "(cm.hidden = FALSE OR EXISTS (SELECT 1 FROM chat_messages m WHERE m.chat_id = cm.chat_id AND m.seq > cm.cleared_seq"
                        + ChatAccess.seenBy("m.") + "))",
                "c.name" + CI + "{w} OR (c.name IS NULL AND EXISTS (SELECT 1 FROM chat_members o JOIN users u ON u.id = o.user_id "
                        + "WHERE o.chat_id = c.id AND o.user_id <> cm.user_id AND NOT EXISTS (SELECT 1 FROM user_blocks b "
                        + "WHERE (b.blocker_id = cm.user_id AND b.blocked_id = o.user_id) OR (b.blocker_id = o.user_id AND b.blocked_id = cm.user_id)) "
                        + "AND CONCAT_WS('\n', u.name, u.username)" + CI + "{w}))",
                CHAT_NAME, null, "c.id", (rs, q) -> byName(new Hit("chat", uuid(rs, 1).toString(), rs.getString(2), null, null, null, null, null, null,
                        null, null, null), uuid(rs, 3)));
    }

    /** Messages in chats I'm in now, as I see them there; never a call's record. */
    private SearchSource messages() {
        return new SearchSource("messages", "messages", null, "m.id, m.sender_id, m.body, m.created_at, m.chat_id, m.seq, " + CHAT_NAME,
                "chat_members cm JOIN chat_messages m ON m.chat_id = cm.chat_id JOIN chats c ON c.id = cm.chat_id",
                "cm.user_id = ?", "m.seq > cm.cleared_seq AND m.call_outcome IS NULL" + ChatAccess.seenBy("m."),
                "m.body" + CI + "{w}", null, "m.created_at", "m.id", (rs, q) -> byTime(new Hit("message", uuid(rs, 1).toString(), null,
                        q.excerpt(rs.getString(3)), null, null, rs.getString(7), rs.getTimestamp(4).toInstant(), uuid(rs, 5), rs.getLong(6), null, null),
                        uuid(rs, 2), rs.getTimestamp(4), rs.getBytes(1)));
    }

    /** My own Shelf only (owner 2026-12-31), my tags too. */
    private SearchSource shelf() {
        return new SearchSource("shelf", null, "i.kind",
                "i.id, i.kind, i.title, i.byline, i.photo_key, i.cover_url, i.updated_at, i.description, i.url", "shelf_items i",
                "i.user_id = ?", "TRUE" + ShelfItems.knownKinds(),
                "CONCAT_WS('\n', i.title, i.byline, i.description, i.url)" + CI
                        + "{w} OR EXISTS (SELECT 1 FROM shelf_tags t WHERE t.item_id = i.id AND t.tag" + CI + "{w})",
                null, "i.updated_at", "i.id", (rs, q) -> {
                    String photo = rs.getString(5);
                    return byTime(new Hit("shelf", uuid(rs, 1).toString(), rs.getString(3), q.excerpt(rs.getString(8)), null,
                            photo != null ? signer.url(photo) : image(rs.getString(6)), rs.getString(4), rs.getTimestamp(7).toInstant(), null, null,
                            rs.getString(2), null), null, rs.getTimestamp(7), rs.getBytes(1));
                });
    }

    /** My Rolodex; the person's own name and photo only while we're connected. */
    private SearchSource rolodex() {
        return new SearchSource("rolodex", "rolodex", null, "k.id, k.name, IF(k.linked_user_id IN " + PostAccess.FRIENDS + ", k.linked_user_id, NULL), "
                + "(SELECT n.body FROM contact_notes n WHERE n.contact_id = k.id AND {any:n.body} ORDER BY n.noted_at DESC LIMIT 1), "
                + "(SELECT d.label FROM contact_dates d WHERE d.contact_id = k.id AND {any:d.label} ORDER BY d.position LIMIT 1)",
                "contacts k", "k.user_id = ?", "TRUE",
                "k.name" + CI + "{w} OR EXISTS (SELECT 1 FROM contact_notes n WHERE n.contact_id = k.id AND n.body" + CI
                        + "{w}) OR EXISTS (SELECT 1 FROM contact_dates d WHERE d.contact_id = k.id AND d.label" + CI + "{w})",
                "k.name", null, "k.id", (rs, q) -> byName(new Hit("contact", uuid(rs, 1).toString(), rs.getString(2), q.excerpt(rs.getString(4)), null,
                        null, rs.getString(5), null, null, null, null, null), uuid(rs, 3)));
    }

    private SearchSource lists() {
        return new SearchSource("todos", "lists", null, "l.id, l.name", "todo_lists l", "l.user_id = ?", "TRUE", "l.name" + CI + "{w}", "l.name", null, "l.id",
                (rs, q) -> byName(new Hit("list", uuid(rs, 1).toString(), rs.getString(2), null, null, null, null, null, null, null, null, null), null));
    }

    /** Ticked ones as long as the app shows them (30 days). */
    private SearchSource todos(boolean done) {
        return new SearchSource("todos", done ? "completed" : "open", null, "t.id, t.title, l.name, t.created_at, t.list_id, "
                + "(SELECT n.body FROM todo_notes n WHERE n.todo_id = t.id AND {any:n.body} ORDER BY n.created_at DESC LIMIT 1)",
                "todos t JOIN todo_lists l ON l.id = t.list_id",
                "t.user_id = ?", "t.completed_at " + (done ? "> NOW(6) - INTERVAL 30 DAY" : "IS NULL"),
                "t.title" + CI + "{w} OR EXISTS (SELECT 1 FROM todo_notes n WHERE n.todo_id = t.id AND n.body" + CI + "{w})",
                null, "t.created_at", "t.id", (rs, q) -> byTime(new Hit("todo", uuid(rs, 1).toString(), rs.getString(2), q.excerpt(rs.getString(6)), null,
                        null, rs.getString(3), rs.getTimestamp(4).toInstant(), uuid(rs, 5), null, null, done), null, rs.getTimestamp(4), rs.getBytes(1)));
    }

    private SearchSource feeds() {
        return new SearchSource("feeds", "sources", null, "s.id, s.title, s.icon_url", "reading_follows f JOIN reading_sources s ON s.id = f.source_id",
                "f.user_id = ?", "TRUE", "s.title" + CI + "{w}", "s.title", null, "s.id", (rs, q) -> byName(new Hit("source", uuid(rs, 1).toString(),
                        rs.getString(2), null, null, image(rs.getString(3)), null, null, null, null, null, null), null));
    }

    private SearchSource articles() {
        return new SearchSource("feeds", "articles", null, "a.id, a.title, a.summary, s.title, s.icon_url, a.published_at, a.source_id",
                "reading_follows f JOIN reading_articles a ON a.source_id = f.source_id JOIN reading_sources s ON s.id = a.source_id",
                "f.user_id = ?", "TRUE", "CONCAT_WS('\n', a.title, a.summary)" + CI + "{w}", null, "a.published_at", "a.id",
                (rs, q) -> byTime(new Hit("article", uuid(rs, 1).toString(), rs.getString(2), q.excerpt(rs.getString(3)), null, image(rs.getString(5)),
                        rs.getString(4), rs.getTimestamp(6).toInstant(), uuid(rs, 7), null, null, null), null, rs.getTimestamp(6), rs.getBytes(1)));
    }
}
