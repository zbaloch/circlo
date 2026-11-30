package com.circlo.server.shelf;

import com.circlo.server.posts.PostAccess;
import com.circlo.server.reading.ReadingImages;
import com.circlo.server.web.ApiException;
import com.circlo.server.web.Ids;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * My Shelf (owner decisions 2026-11-30) and what posts say about it. My items are only ever returned to me. Other
 * people see an item only through a post about it that they may see ({@link PostAccess#VISIBLE}), with the state of
 * the newest such post; changing an item on my Shelf without posting tells nobody, and removing it takes it off
 * everyone's view of my Shelf while the posts stay. Covers are the catalogues' addresses, handed out only as signed
 * Circlo links ({@link ReadingImages}); the app never supplies an image address.
 */
@Component
public class ShelfItems {

    public static final String KINDS = "book|film|series|album|song|game";
    public static final String STATES = "want|now|finished";
    public static final String SOURCES = "openlibrary|tmdb|musicbrainz|igdb";
    static final int MAX_ITEMS = 5_000;
    static final int MAX_TITLE = 300;

    /** An item to add (or move to `state`): a catalogue entry (`source`, `sourceId`) or a typed title. */
    public record NewItem(@NotNull @Pattern(regexp = KINDS) String kind, @NotNull @Pattern(regexp = STATES) String state,
            @Pattern(regexp = SOURCES) String source, @Pattern(regexp = "[A-Za-z0-9:_-]{1,100}") String sourceId,
            @Size(max = 4 * MAX_TITLE) String title, @Size(max = 4 * MAX_TITLE) String byline, @Min(1) @Max(2100) Integer year) {}

    /** What a new post is about: one of my items (`itemId`), or a new one as in {@link NewItem}, in `state`. */
    public record PostShelf(UUID itemId, @Pattern(regexp = KINDS) String kind, @NotNull @Pattern(regexp = STATES) String state,
            @Pattern(regexp = SOURCES) String source, @Pattern(regexp = "[A-Za-z0-9:_-]{1,100}") String sourceId,
            @Size(max = 4 * MAX_TITLE) String title, @Size(max = 4 * MAX_TITLE) String byline, @Min(1) @Max(2100) Integer year) {}

    /** The card on a post. `cover` is a signed Circlo path, or null. */
    public record ShelfView(String kind, String state, String title, String byline, Integer year, String cover) {}

    /** An item on my own Shelf; `postId` is my newest post about it, if any. */
    public record MyItem(UUID itemId, String kind, String state, String title, String byline, Integer year, String cover, UUID postId,
            Instant updatedAt) {}

    /** An item on someone else's Shelf, as the newest post about it that I may see says. */
    public record TheirItem(String kind, String state, String title, String byline, Integer year, String cover, UUID postId,
            Instant updatedAt) {}

    private final JdbcTemplate jdbc;
    private final ShelfCatalogs catalogs;
    private final ReadingImages images;

    public ShelfItems(JdbcTemplate jdbc, ShelfCatalogs catalogs, ReadingImages images) {
        this.jdbc = jdbc;
        this.catalogs = catalogs;
        this.images = images;
    }

    // ---------- the words (for older apps' text; the app has its own copy in lib/shelf) ----------

    private static final Map<String, List<String>> WORDS = Map.of(
            "book", List.of("Want to read", "Reading", "Finished reading"),
            "film", List.of("Want to watch", "Watching", "Watched"),
            "series", List.of("Want to watch", "Watching", "Watched"),
            "album", List.of("Want to listen to", "Listening to", "Listened to"),
            "song", List.of("Want to listen to", "Listening to", "Listened to"),
            "game", List.of("Want to play", "Playing", "Played"));

    static String words(String kind, String state) {
        return WORDS.get(kind).get(switch (state) {
            case "want" -> 0;
            case "now" -> 1;
            default -> 2;
        });
    }

    /** A post's text for apps that don't know Shelf: its line first ("Reading: Title, Author"), so it's never empty. */
    public static String withLine(String text, ShelfView s) {
        String line = words(s.kind(), s.state()) + ": " + s.title() + (s.byline() == null ? "" : ", " + s.byline());
        return text == null || text.isEmpty() ? line : line + "\n\n" + text;
    }

    // ---------- my Shelf ----------

    /** Adds an item to my Shelf, or moves the one already there to `state`. Returns its id. */
    public UUID add(byte[] me, NewItem n) {
        return Ids.uuid(upsert(me, n.kind(), n.state(), n.source(), n.sourceId(), n.title(), n.byline(), n.year()));
    }

    private byte[] upsert(byte[] me, String kind, String state, String source, String sourceId, String title, String byline, Integer year) {
        String cover = null;
        boolean fromCatalog = false;
        if (source != null || sourceId != null) {
            if (!kind.equals(ShelfCatalogs.kindOf(source, sourceId))) {
                throw ApiException.badRequest("invalid_source");
            }
            Optional<ShelfCatalogs.Found> found = catalogs.remembered(source, sourceId);
            if (found.isPresent()) {
                fromCatalog = true;
                title = found.get().title();
                byline = found.get().byline();
                year = found.get().year();
                cover = found.get().cover();
            }
        }
        String t = clean(title);
        if (t == null) {
            throw ApiException.badRequest("invalid_title");
        }
        String b = clean(byline);
        Timestamp now = Timestamp.from(Instant.now());
        List<byte[]> existing = source != null
                ? jdbc.query("SELECT id FROM shelf_items WHERE user_id = ? AND source = ? AND source_id = ? FOR UPDATE",
                        (rs, i) -> rs.getBytes(1), me, source, sourceId)
                : jdbc.query("SELECT id FROM shelf_items WHERE user_id = ? AND source IS NULL AND kind = ? AND LOWER(title) = LOWER(?) FOR UPDATE",
                        (rs, i) -> rs.getBytes(1), me, kind, t);
        if (!existing.isEmpty()) {
            byte[] id = existing.get(0);
            if (fromCatalog) {
                jdbc.update("UPDATE shelf_items SET title = ?, byline = ?, year_num = ?, cover_url = ? WHERE id = ?", t, b, year, cover, id);
            }
            jdbc.update("UPDATE shelf_items SET state = ?, updated_at = ? WHERE id = ?", state, now, id);
            return id;
        }
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM shelf_items WHERE user_id = ?", Integer.class, (Object) me);
        if (count != null && count >= MAX_ITEMS) {
            throw ApiException.badRequest("shelf_full");
        }
        byte[] id = Ids.bytes(Ids.newId());
        jdbc.update("""
                INSERT INTO shelf_items (id, user_id, kind, state, title, byline, year_num, source, source_id, cover_url, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""", id, me, kind, state, t, b, year, source, sourceId, cover, now, now);
        return id;
    }

    /** Trimmed, with runs of spaces made one; null when empty. Too long is refused. */
    private static String clean(String s) {
        if (s == null) {
            return null;
        }
        String t = s.strip().replaceAll("\\s+", " ");
        if (t.codePointCount(0, t.length()) > MAX_TITLE) {
            throw ApiException.badRequest("invalid_title");
        }
        return t.isEmpty() ? null : t;
    }

    /** Moves my item to another state. Someone else's item is 404. */
    public void changeState(byte[] me, UUID itemId, String state) {
        if (jdbc.update("UPDATE shelf_items SET state = ?, updated_at = ? WHERE id = ? AND user_id = ?", state, Timestamp.from(Instant.now()),
                Ids.bytes(itemId), me) != 1) {
            throw ApiException.notFound();
        }
    }

    /** Takes an item off my Shelf. Posts about it stay (their link to it is emptied). */
    public void remove(byte[] me, UUID itemId) {
        if (jdbc.update("DELETE FROM shelf_items WHERE id = ? AND user_id = ?", Ids.bytes(itemId), me) != 1) {
            throw ApiException.notFound();
        }
    }

    public MyItem mine(byte[] me, UUID itemId) {
        return mine(me, "AND i.id = ?", Ids.bytes(itemId)).stream().findFirst().orElseThrow(ApiException::notFound);
    }

    private List<MyItem> mine(byte[] me, String filter, Object... args) {
        Object[] all = new Object[args.length + 1];
        all[0] = me;
        System.arraycopy(args, 0, all, 1, args.length);
        Instant now = Instant.now();
        return jdbc.query("""
                SELECT i.id, i.kind, i.state, i.title, i.byline, i.year_num, i.cover_url, i.updated_at,
                       (SELECT ps.post_id FROM post_shelf ps JOIN posts p ON p.id = ps.post_id WHERE ps.item_id = i.id
                         ORDER BY p.created_at DESC LIMIT 1)
                  FROM shelf_items i WHERE i.user_id = ? """ + filter + " ORDER BY i.updated_at DESC",
                (rs, n) -> new MyItem(Ids.uuid(rs.getBytes(1)), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
                        rs.getObject(6, Integer.class), cover(rs.getString(7), now), rs.getBytes(9) == null ? null : Ids.uuid(rs.getBytes(9)),
                        rs.getTimestamp(8).toInstant()), all);
    }

    /**
     * A person's Shelf as `viewer` may see it: all of it for its owner; for anyone else, one entry per item that has a
     * post they may see (the newest such post), so circles decide, and a stranger sees nothing.
     */
    public List<?> shelfOf(byte[] viewer, UUID owner) {
        byte[] ownerId = Ids.bytes(owner);
        if (java.util.Arrays.equals(viewer, ownerId)) {
            return mine(viewer, "");
        }
        Instant now = Instant.now();
        Object[] args = new Object[5];
        args[0] = ownerId;
        System.arraycopy(PostAccess.visibleArgs(viewer), 0, args, 1, 4);
        Map<UUID, TheirItem> newest = new LinkedHashMap<>();
        jdbc.query("""
                SELECT ps.item_id, ps.kind, ps.state, ps.title, ps.byline, ps.year_num, ps.cover_url, p.created_at, p.id
                  FROM post_shelf ps JOIN posts p ON p.id = ps.post_id
                 WHERE p.author_id = ? AND ps.item_id IS NOT NULL AND """ + PostAccess.VISIBLE + " ORDER BY p.created_at DESC LIMIT 2000",
                rs -> {
                    newest.putIfAbsent(Ids.uuid(rs.getBytes(1)), new TheirItem(rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
                            (Integer) rs.getObject(6, Integer.class), cover(rs.getString(7), now), Ids.uuid(rs.getBytes(9)),
                            rs.getTimestamp(8).toInstant()));
                }, args);
        return List.copyOf(newest.values());
    }

    // ---------- posts ----------

    /** Puts what a new post is about on my Shelf (or moves my item) and keeps it with the post as posted. */
    public void attach(byte[] me, byte[] postId, PostShelf s) {
        byte[] item;
        if (s.itemId() != null) {
            item = Ids.bytes(s.itemId());
            if (jdbc.update("UPDATE shelf_items SET state = ?, updated_at = ? WHERE id = ? AND user_id = ?", s.state(),
                    Timestamp.from(Instant.now()), item, me) != 1) {
                throw ApiException.badRequest("unknown_shelf_item");
            }
        } else {
            if (s.kind() == null) {
                throw ApiException.badRequest("invalid_shelf");
            }
            item = upsert(me, s.kind(), s.state(), s.source(), s.sourceId(), s.title(), s.byline(), s.year());
        }
        jdbc.update("""
                INSERT INTO post_shelf (post_id, item_id, kind, state, title, byline, year_num, cover_url)
                SELECT ?, id, kind, ?, title, byline, year_num, cover_url FROM shelf_items WHERE id = ?""", postId, s.state(), item);
    }

    /** The cards of these posts (those that are about something). */
    public Map<UUID, ShelfView> ofPosts(Collection<UUID> postIds) {
        if (postIds.isEmpty()) {
            return Map.of();
        }
        Instant now = Instant.now();
        Map<UUID, ShelfView> out = new HashMap<>();
        jdbc.query("SELECT post_id, kind, state, title, byline, year_num, cover_url FROM post_shelf WHERE post_id IN ("
                + String.join(",", Collections.nCopies(postIds.size(), "?")) + ")",
                rs -> {
                    out.put(Ids.uuid(rs.getBytes(1)), new ShelfView(rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
                            (Integer) rs.getObject(6, Integer.class), cover(rs.getString(7), now)));
                }, postIds.stream().map(Ids::bytes).toArray());
        return out;
    }

    private String cover(String url, Instant now) {
        return url == null ? null : images.path(url, now);
    }

    /** A catalogue's cover address as a signed Circlo path (null stays null). */
    public String signedCover(String url) {
        return cover(url, Instant.now());
    }

    // ---------- export ----------

    /** My Shelf for the data export: everything I put there, with where each entry came from. */
    public List<Map<String, Object>> export(byte[] me) {
        List<Map<String, Object>> out = new ArrayList<>();
        jdbc.query("""
                SELECT kind, state, title, byline, year_num, source, source_id, created_at, updated_at FROM shelf_items
                 WHERE user_id = ? ORDER BY created_at""", rs -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("kind", rs.getString(1));
            m.put("state", rs.getString(2));
            m.put("title", rs.getString(3));
            m.put("byline", rs.getString(4));
            m.put("year", rs.getObject(5, Integer.class));
            m.put("source", rs.getString(6));
            m.put("sourceId", rs.getString(7));
            m.put("addedAt", rs.getTimestamp(8).toInstant());
            m.put("updatedAt", rs.getTimestamp(9).toInstant());
            out.add(m);
        }, (Object) me);
        return out;
    }

    /** What one of my posts is about, for the data export (no cover), or null. */
    public Map<String, Object> exportOfPost(byte[] postId) {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT kind, state, title, byline, year_num AS year FROM post_shelf WHERE post_id = ?",
                (Object) postId);
        return rows.isEmpty() ? null : rows.get(0);
    }
}
