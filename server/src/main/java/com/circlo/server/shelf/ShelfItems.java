package com.circlo.server.shelf;

import com.circlo.server.media.Attachments;
import com.circlo.server.posts.PostAccess;
import com.circlo.server.storage.MediaUrlSigner;
import com.circlo.server.reading.ReadingImages;
import com.circlo.server.reading.UrlGuard;
import com.circlo.server.web.ApiException;
import com.circlo.server.web.ClientFeatures;
import com.circlo.server.web.Ids;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.net.URI;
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
 * My Shelf (owner decisions 2026-11-30) and what posts say about it. My connections (current friends) see my items,
 * except those I mark Only me (owner decision 2026-12-01, replacing "only through posts"); anyone else sees none. A
 * post about an item still goes to the post's audience as any post does, and links from the item for those who may
 * see it ({@link PostAccess#VISIBLE}). Removing an item takes it off my Shelf; the posts stay. Covers are the
 * catalogues' addresses, handed out only as signed Circlo links ({@link ReadingImages}); the app never supplies an
 * image address.
 */
@Component
public class ShelfItems {

    public static final String KINDS = "book|film|series|album|song|game|thing|bookmark";
    public static final String STATES = "want|now|finished|dropped";
    public static final String SOURCES = "openlibrary|musicbrainz|igdb|wikidata|tvmaze";
    static final int MAX_ITEMS = 5_000;
    static final int MAX_TITLE = 300;
    /** A tag's length, and how many an item may have (bookmarks, owner 2026-12-09). */
    static final int MAX_TAG = 40;
    static final int MAX_TAGS = 20;

    /**
     * An item to add (or move to `state`): a catalogue entry (`source`, `sourceId`) or a typed title. `onlyMe`: kept
     * from my connections (new items are seen by them unless this is true). A bookmark has its `url` (its title is the
     * page's unless given) and my `tags`.
     */
    public record NewItem(@NotNull @Pattern(regexp = KINDS) String kind, @NotNull @Pattern(regexp = STATES) String state,
            @Pattern(regexp = SOURCES) String source, @Pattern(regexp = "[A-Za-z0-9:_-]{1,100}") String sourceId,
            @Size(max = 4 * MAX_TITLE) String title, @Size(max = 4 * MAX_TITLE) String byline, @Min(1) @Max(2100) Integer year,
            Boolean onlyMe, UUID copyOf, @Pattern(regexp = "[0-9a-f]{64}") String photoKey, @jakarta.validation.Valid ItemAudience audience,
            @Size(max = 4096) String url, @Size(max = 100) List<@Size(max = 400) String> tags) {}

    /**
     * Who sees an item, as the app sends and gets it (owner 2026-12-01): `everyone` (my connections), `circle` (the
     * people in one of my circles, `circle` its id, as the circle is now) or `onlyMe`. Only ever returned to me.
     * Apps from before this send `onlyMe` alone.
     */
    public record ItemAudience(@NotNull @Pattern(regexp = "everyone|circle|onlyMe") String kind, Integer circle) {}

    /** Who sees an item, as stored: `only_me`, else `circle_id` (null: all my connections). */
    public record Visibility(boolean onlyMe, Integer circle) {
        public static final Visibility EVERYONE = new Visibility(false, null);
        public static final Visibility ONLY_ME = new Visibility(true, null);

        ItemAudience view() {
            return onlyMe ? new ItemAudience("onlyMe", null) : circle != null ? new ItemAudience("circle", circle) : new ItemAudience("everyone", null);
        }
    }

    /**
     * A new item's visibility from the post it came with: Only me or Everyone as the post; a post to one circle puts it
     * in that circle; a post to several (an item has at most one) keeps it to me, so it's never seen more widely.
     */
    public static Visibility forPost(String kind, List<Integer> circles) {
        return switch (kind) {
            case "only_me" -> Visibility.ONLY_ME;
            case "everyone" -> Visibility.EVERYONE;
            default -> circles.size() == 1 ? new Visibility(false, circles.get(0)) : Visibility.ONLY_ME;
        };
    }

    /**
     * What a request asks for: its `audience` (a circle must be one of mine, else 400 invalid_audience), else an older
     * app's `onlyMe`, else nothing (null).
     */
    public Visibility visibility(byte[] me, ItemAudience a, Boolean onlyMe) {
        if (a != null) {
            return switch (a.kind()) {
                case "onlyMe" -> Visibility.ONLY_ME;
                case "everyone" -> Visibility.EVERYONE;
                default -> {
                    if (a.circle() == null || jdbc.queryForList("SELECT 1 FROM circles WHERE owner_id = ? AND id = ?", me, a.circle()).isEmpty()) {
                        throw ApiException.badRequest("invalid_audience");
                    }
                    yield new Visibility(false, a.circle());
                }
            };
        }
        return onlyMe == null ? null : onlyMe ? Visibility.ONLY_ME : Visibility.EVERYONE;
    }

    /** True for items `i` a viewer may see by circle: in none, or in one the viewer is in now. Bind the viewer. */
    private static final String IN_CIRCLE = " AND (i.circle_id IS NULL OR EXISTS (SELECT 1 FROM circle_members cm"
            + " WHERE cm.owner_id = i.user_id AND cm.circle_id = i.circle_id AND cm.member_id = ?))";

    /** What a new post is about: one of my items (`itemId`), or a new one as in {@link NewItem}, in `state`. */
    public record PostShelf(UUID itemId, @Pattern(regexp = KINDS) String kind, @NotNull @Pattern(regexp = STATES) String state,
            @Pattern(regexp = SOURCES) String source, @Pattern(regexp = "[A-Za-z0-9:_-]{1,100}") String sourceId,
            @Size(max = 4 * MAX_TITLE) String title, @Size(max = 4 * MAX_TITLE) String byline, @Min(1) @Max(2100) Integer year,
            @Pattern(regexp = "[0-9a-f]{64}") String photoKey) {}

    /**
     * The card on a post. `cover` is a signed Circlo path, or null; `coverCredit` the photo's credit where its licence
     * asks for one (Wikimedia Commons), shown beside it.
     */
    public record ShelfView(String kind, String state, String title, String byline, Integer year, String cover, String coverCredit) {}

    /**
     * An item on my own Shelf; `postId` is my newest post about it, if any; `onlyMe`: kept from my connections;
     * `source`/`sourceId`: the catalogue entry it came from (null when typed), so the app can tell what's already there.
     * A bookmark's `url` and `description` (the page's line about itself); `tags`, mine only, in my order; `pinnedAt`,
     * mine only, when I pinned it to the top of my bookmarks (null: not pinned).
     */
    public record MyItem(UUID itemId, String kind, String state, String title, String byline, Integer year, String cover, UUID postId,
            Instant updatedAt, boolean onlyMe, String source, String sourceId, String coverCredit, boolean ownPhoto, ItemAudience audience,
            String url, String description, List<String> tags, Instant pinnedAt) {}

    /**
     * An item on a connection's Shelf; `postId` is their newest post about it that I may see, if any. Its id and
     * catalogue entry let me add it to my own Shelf (`NewItem.copyOf`) and tell whether I have it already. A bookmark's
     * `url` (so a tap opens it) and `description`; never its owner's tags.
     */
    public record TheirItem(UUID itemId, String kind, String state, String title, String byline, Integer year, String cover, UUID postId,
            Instant updatedAt, String coverCredit, String source, String sourceId, String url, String description) {}

    private final JdbcTemplate jdbc;
    private final ShelfCatalogs catalogs;
    private final ReadingImages images;
    private final MediaUrlSigner signer;
    private final Attachments uploads;

    public ShelfItems(JdbcTemplate jdbc, ShelfCatalogs catalogs, ReadingImages images, MediaUrlSigner signer, Attachments uploads) {
        this.signer = signer;
        this.uploads = uploads;
        this.jdbc = jdbc;
        this.catalogs = catalogs;
        this.images = images;
    }

    // ---------- the words (for older apps' text; the app has its own copy in lib/shelf) ----------

    // Want, now, finished, dropped, the way each kind says them (owner 2026-12-01).
    private static final Map<String, List<String>> WORDS = Map.of(
            "book", List.of("Want to read", "Reading", "Read", "Dropped"),
            "film", List.of("Watchlist", "Watching", "Watched", "Dropped"),
            "series", List.of("Watchlist", "Watching", "Watched", "Dropped"),
            "album", List.of("Want to listen", "Listening", "Listened", "Dropped"),
            // Songs have one state: heard.
            "song", List.of("Listened to", "Listened to", "Listened to", "Listened to"),
            "game", List.of("Backlog", "Playing", "Played", "Dropped"),
            // Things (owner 2026-12-01): stuff I want, have, or had (sold, given away, thrown out, stopped working). No Dropped.
            "thing", List.of("Want", "Have", "Had", "Had"),
            // Bookmarks (owner 2026-12-09): links, just saved.
            "bookmark", List.of("Saved", "Saved", "Saved", "Saved"));

    /**
     * The state an item of `kind` is kept in: a song is always heard (finished), a bookmark saved (finished); a thing can't be dropped. Anything
     * else as asked.
     */
    static String stateFor(String kind, String state) {
        if ("song".equals(kind) || "bookmark".equals(kind)) {
            return "finished";
        }
        if ("thing".equals(kind) && "dropped".equals(state)) {
            throw ApiException.badRequest("invalid_state");
        }
        return state;
    }

    /**
     * Whether the calling app can draw this kind: Shelf itself needs "shelf", Things "things" (X-Circlo-Features).
     * Apps are never sent a kind they don't know (owner 2026-12-01: an iPhone build from before Things crashed on one).
     */
    public static boolean understood(String kind, String state) {
        return ClientFeatures.has("shelf") && (!"thing".equals(kind) || ClientFeatures.has("things"))
                && (!"bookmark".equals(kind) || ClientFeatures.has("bookmarks"))
                && (!"dropped".equals(state) || ClientFeatures.has("dropped"));
    }

    /** Leaves out of a Shelf list the kinds and states the calling app doesn't know (`i` is shelf_items). */
    private static String knownKinds() {
        return (ClientFeatures.has("things") ? "" : " AND i.kind <> 'thing'") + (ClientFeatures.has("dropped") ? "" : " AND i.state <> 'dropped'")
                + (ClientFeatures.has("bookmarks") ? "" : " AND i.kind <> 'bookmark'");
    }

    static String words(String kind, String state) {
        return WORDS.get(kind).get(switch (state) {
            case "want" -> 0;
            case "now" -> 1;
            case "dropped" -> 3;
            default -> 2;
        });
    }

    /** A post's text for apps that don't know Shelf: its line first ("Reading: Title, Author"), so it's never empty. */
    public static String withLine(String text, ShelfView s) {
        String line = words(s.kind(), s.state()) + ": " + s.title() + (s.byline() == null ? "" : ", " + s.byline());
        return text == null || text.isEmpty() ? line : line + "\n\n" + text;
    }

    // ---------- my Shelf ----------

    /**
     * Adds an item to my Shelf, or moves the one already there to `state`. Returns its id. A bookmark comes with its
     * address as {@link #bookmarkUrl} made it and its `preview` (read before, outside any transaction).
     */
    public UUID add(byte[] me, NewItem n, URI url, LinkPreviews.Preview preview) {
        if (n.copyOf() == null && "bookmark".equals(n.kind())) {
            return addBookmark(me, n, url, preview);
        }
        if (n.copyOf() != null) {
            Copied c = copyable(me, n.copyOf());
            ShelfCatalogs.Found f = c.found();
            byte[] id = upsert(me, f.kind(), n.state(), f.source(), f.sourceId(), f.title(), f.byline(), f.year(),
                    visibility(me, n.audience(), n.onlyMe()), Visibility.EVERYONE, f);
            // Their own photo comes with it (the file stays while any item or post uses it), unless mine has one.
            if (c.photoKey() != null) {
                jdbc.update("UPDATE shelf_items SET photo_key = ? WHERE id = ? AND photo_key IS NULL AND cover_url IS NULL", c.photoKey(), id);
            }
            return Ids.uuid(id);
        }
        byte[] id = upsert(me, n.kind(), n.state(), n.source(), n.sourceId(), n.title(), n.byline(), n.year(),
                visibility(me, n.audience(), n.onlyMe()), Visibility.EVERYONE, null);
        if (n.photoKey() != null) {
            setPhoto(me, id, n.photoKey());
        }
        return Ids.uuid(id);
    }

    /** A bookmark's address from what the app sent: an absolute http(s) address, else 400 invalid_url. */
    public static URI bookmarkUrl(String given) {
        URI url = UrlGuard.parseInput(given);
        if (url == null) {
            throw ApiException.badRequest("invalid_url");
        }
        return url;
    }

    /**
     * Saves a link on my Shelf (owner 2026-12-09) with its page's preview, or changes the bookmark I already have of it
     * (its title if given, who sees it, my tags). The title is mine if I gave one, else the page's.
     */
    private UUID addBookmark(byte[] me, NewItem n, URI url, LinkPreviews.Preview preview) {
        String address = url.toString();
        if (address.length() > 2048) {
            throw ApiException.badRequest("invalid_url");
        }
        byte[] hash = sha256(address);
        String title = clean(n.title());
        List<String> tags = n.tags() == null ? null : tags(n.tags());
        Visibility seen = visibility(me, n.audience(), n.onlyMe());
        Timestamp now = Timestamp.from(Instant.now());
        List<byte[]> existing = jdbc.query("SELECT id FROM shelf_items WHERE user_id = ? AND url_hash = ? FOR UPDATE", (rs, i) -> rs.getBytes(1), me, hash);
        byte[] id;
        if (!existing.isEmpty()) {
            id = existing.get(0);
            if (title != null) {
                jdbc.update("UPDATE shelf_items SET title = ? WHERE id = ?", title, id);
            }
            jdbc.update("UPDATE shelf_items SET updated_at = ? WHERE id = ?", now, id);
            if (seen != null) {
                jdbc.update("UPDATE shelf_items SET only_me = ?, circle_id = ? WHERE id = ?", seen.onlyMe(), seen.circle(), id);
            }
        } else {
            Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM shelf_items WHERE user_id = ?", Integer.class, (Object) me);
            if (count != null && count >= MAX_ITEMS) {
                throw ApiException.badRequest("shelf_full");
            }
            Visibility v = seen != null ? seen : Visibility.EVERYONE;
            id = Ids.bytes(Ids.newId());
            jdbc.update("""
                    INSERT INTO shelf_items (id, user_id, kind, state, title, description, url, url_hash, cover_url, only_me, circle_id,
                      created_at, updated_at)
                    VALUES (?, ?, 'bookmark', 'finished', ?, ?, ?, ?, ?, ?, ?, ?, ?)""", id, me, title != null ? title : preview.title(),
                    preview.description(), address, hash, preview.image(), v.onlyMe(), v.circle(), now, now);
        }
        if (tags != null) {
            setTags(id, tags);
        }
        return Ids.uuid(id);
    }

    private static byte[] sha256(String s) {
        try {
            return java.security.MessageDigest.getInstance("SHA-256").digest(s.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * My tags as given, tidied: trimmed, runs of spaces made one, without a leading #, each once whatever its case (the
     * first spelling kept), in the order given; empty ones dropped. Longer than {@link #MAX_TAG} is 400 invalid_tag,
     * more than {@link #MAX_TAGS} 400 too_many_tags.
     */
    static List<String> tags(List<String> given) {
        Map<String, String> out = new LinkedHashMap<>();
        for (String g : given) {
            if (g == null) {
                continue;
            }
            String t = g.strip().replaceAll("\\s+", " ");
            while (t.startsWith("#")) {
                t = t.substring(1).strip();
            }
            if (t.isEmpty()) {
                continue;
            }
            if (t.codePointCount(0, t.length()) > MAX_TAG) {
                throw ApiException.badRequest("invalid_tag");
            }
            out.putIfAbsent(t.toLowerCase(java.util.Locale.ROOT), t);
        }
        if (out.size() > MAX_TAGS) {
            throw ApiException.badRequest("too_many_tags");
        }
        return List.copyOf(out.values());
    }

    private void setTags(byte[] itemId, List<String> tags) {
        jdbc.update("DELETE FROM shelf_tags WHERE item_id = ?", (Object) itemId);
        for (int i = 0; i < tags.size(); i++) {
            jdbc.update("INSERT INTO shelf_tags (item_id, tag, position) VALUES (?, ?, ?)", itemId, tags.get(i), i);
        }
    }

    /** My tags on my items, each item's in my order. */
    private Map<UUID, List<String>> tagsOf(byte[] me) {
        Map<UUID, List<String>> out = new HashMap<>();
        jdbc.query("SELECT t.item_id, t.tag FROM shelf_tags t JOIN shelf_items i ON i.id = t.item_id WHERE i.user_id = ? ORDER BY t.position",
                rs -> {
                    out.computeIfAbsent(Ids.uuid(rs.getBytes(1)), k -> new ArrayList<>()).add(rs.getString(2));
                }, (Object) me);
        return out;
    }

    /** A connection's item to copy: as the catalogue described it, and their own photo of it, if any. */
    private record Copied(ShelfCatalogs.Found found, String photoKey) {}

    /**
     * An item on a connection's Shelf that I may add to mine (owner 2026-12-01): theirs, not Only me, of a kind my app
     * knows. Copied as it is (title, byline, year, the catalogue's cover and its credit, or their own photo), so the
     * catalogue isn't asked again. Anything else is 404, as if it didn't exist; so is a bookmark (not copied for now).
     */
    private Copied copyable(byte[] me, UUID itemId) {
        return jdbc.query("""
                SELECT i.kind, i.source, i.source_id, i.title, i.byline, i.year_num, i.cover_url, i.cover_credit, i.photo_key FROM shelf_items i
                 WHERE i.id = ? AND i.only_me = FALSE AND i.kind <> 'bookmark' AND (i.user_id = ? OR EXISTS (SELECT 1 FROM friendships f WHERE f.status = 'accepted'
                   AND ((f.user_a = i.user_id AND f.user_b = ?) OR (f.user_b = i.user_id AND f.user_a = ?))))""" + IN_CIRCLE + knownKinds(),
                (rs, n) -> new Copied(new ShelfCatalogs.Found(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4),
                        rs.getString(5), rs.getObject(6, Integer.class), rs.getString(7), rs.getString(8)), rs.getString(9)),
                Ids.bytes(itemId), me, me, me, me).stream().findFirst().orElseThrow(ApiException::notFound);
    }

    /**
     * `seen`: when given, set on the item (new or already there); when null, a new item gets `ifNew` and one
     * already there keeps its own.
     */
    private byte[] upsert(byte[] me, String kind, String state, String source, String sourceId, String title, String byline, Integer year,
            Visibility seen, Visibility ifNew, ShelfCatalogs.Found given) {
        String cover = null;
        String credit = null;
        boolean fromCatalog = false;
        if (source != null || sourceId != null) {
            if (!kind.equals(ShelfCatalogs.kindOf(source, sourceId))) {
                throw ApiException.badRequest("invalid_source");
            }
            // Copied from a connection's item, else what a search answered in the last day.
            Optional<ShelfCatalogs.Found> found = given != null ? Optional.of(given) : catalogs.remembered(source, sourceId);
            if (found.isPresent()) {
                fromCatalog = true;
                title = found.get().title();
                byline = found.get().byline();
                year = found.get().year();
                cover = found.get().cover();
                credit = found.get().credit();
            }
        }
        state = stateFor(kind, state);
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
                jdbc.update("UPDATE shelf_items SET title = ?, byline = ?, year_num = ?, cover_url = ?, cover_credit = ? WHERE id = ?", t, b, year,
                        cover, credit, id);
            }
            jdbc.update("UPDATE shelf_items SET state = ?, updated_at = ? WHERE id = ?", state, now, id);
            if (seen != null) {
                jdbc.update("UPDATE shelf_items SET only_me = ?, circle_id = ? WHERE id = ?", seen.onlyMe(), seen.circle(), id);
            }
            return id;
        }
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM shelf_items WHERE user_id = ?", Integer.class, (Object) me);
        if (count != null && count >= MAX_ITEMS) {
            throw ApiException.badRequest("shelf_full");
        }
        byte[] id = Ids.bytes(Ids.newId());
        jdbc.update("""
                INSERT INTO shelf_items (id, user_id, kind, state, title, byline, year_num, source, source_id, cover_url, cover_credit, only_me,
                  circle_id, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""", id, me, kind, state, t, b, year, source, sourceId, cover, credit,
                (seen != null ? seen : ifNew).onlyMe(), (seen != null ? seen : ifNew).circle(), now, now);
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

    /**
     * Moves my item to another state and/or keeps it from my connections (or shows it again), and pins a bookmark or
     * not (only a bookmark: else 400 not_pinnable; pinning one already pinned keeps when it was). Only a new state
     * counts as a change for the Shelf's order. Someone else's item is 404.
     */
    public void change(byte[] me, UUID itemId, String state, Visibility seen, String photoKey, boolean removePhoto, List<String> tags,
            Boolean pinned) {
        byte[] id = Ids.bytes(itemId);
        List<String> kind = jdbc.query("SELECT kind FROM shelf_items WHERE id = ? AND user_id = ? FOR UPDATE", (rs, i) -> rs.getString(1), id, me);
        if (kind.isEmpty()) {
            throw ApiException.notFound();
        }
        if (pinned != null && !"bookmark".equals(kind.get(0))) {
            throw ApiException.badRequest("not_pinnable");
        }
        if (photoKey != null) {
            setPhoto(me, id, photoKey);
        } else if (removePhoto) {
            // The file stays while a post about it uses it; the sweeper lets it go once nothing does.
            jdbc.update("UPDATE shelf_items SET photo_key = NULL WHERE id = ?", (Object) id);
        }
        if (state != null) {
            jdbc.update("UPDATE shelf_items SET state = ?, updated_at = ? WHERE id = ?", stateFor(kind.get(0), state), Timestamp.from(Instant.now()), id);
        }
        if (seen != null) {
            jdbc.update("UPDATE shelf_items SET only_me = ?, circle_id = ? WHERE id = ?", seen.onlyMe(), seen.circle(), id);
        }
        if (tags != null) {
            setTags(id, tags(tags));
        }
        if (pinned != null) {
            jdbc.update("UPDATE shelf_items SET pinned_at = " + (pinned ? "COALESCE(pinned_at, ?)" : "NULL") + " WHERE id = ?",
                    pinned ? new Object[] {Timestamp.from(Instant.now()), id} : new Object[] {id});
        }
    }

    /** The title, byline and year of something I added by name (see ShelfController.details); a bookmark's title only. */
    public void details(byte[] me, UUID itemId, String title, String byline, Integer year) {
        byte[] id = Ids.bytes(itemId);
        record Item(String kind, boolean typed) {}
        Item item = jdbc.query("SELECT kind, source IS NULL FROM shelf_items WHERE id = ? AND user_id = ? FOR UPDATE",
                (rs, i) -> new Item(rs.getString(1), rs.getBoolean(2)), id, me).stream().findFirst().orElseThrow(ApiException::notFound);
        if (!item.typed()) {
            throw ApiException.badRequest("from_catalogue");
        }
        String t = clean(title);
        if (t == null) {
            throw ApiException.badRequest("invalid_title");
        }
        if ("bookmark".equals(item.kind())) {
            // Found by their address, so any two may share a title; they have no byline or year.
            jdbc.update("UPDATE shelf_items SET title = ? WHERE id = ?", t, id);
            return;
        }
        // Adding by name finds the item by kind and title, so two with the same title would be one I can't reach.
        Integer same = jdbc.queryForObject("SELECT COUNT(*) FROM shelf_items WHERE user_id = ? AND source IS NULL AND kind = ? AND LOWER(title) = LOWER(?) AND id <> ?",
                Integer.class, me, item.kind(), t, id);
        if (same != null && same > 0) {
            throw ApiException.conflict("already_on_shelf");
        }
        jdbc.update("UPDATE shelf_items SET title = ?, byline = ?, year_num = ? WHERE id = ?", t, clean(byline), year, id);
    }

    /**
     * My own photo for an item without a catalogue cover (something added by name, owner 2026-12-01): an image I
     * uploaded in the last day that nothing else uses yet. Replacing it lets the old one go (the sweeper keeps it while
     * a post about the item still shows it).
     */
    private void setPhoto(byte[] me, byte[] itemId, String photoKey) {
        List<String> cover = jdbc.query("SELECT cover_url FROM shelf_items WHERE id = ?", (rs, i) -> rs.getString(1), (Object) itemId);
        if (cover.isEmpty() || cover.get(0) != null) {
            throw ApiException.badRequest("has_cover");
        }
        String mime = uploads.claim(me, photoKey);
        if (!mime.startsWith("image/")) {
            throw ApiException.badRequest("wrong_media_type");
        }
        jdbc.update("UPDATE shelf_items SET photo_key = ? WHERE id = ?", photoKey, itemId);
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
        Map<UUID, List<String>> tags = tagsOf(me);
        return jdbc.query("""
                SELECT i.id, i.kind, i.state, i.title, i.byline, i.year_num, i.cover_url, i.updated_at,
                       (SELECT ps.post_id FROM post_shelf ps JOIN posts p ON p.id = ps.post_id WHERE ps.item_id = i.id
                         ORDER BY p.created_at DESC LIMIT 1), i.only_me, i.source, i.source_id, i.cover_credit, i.photo_key, i.circle_id,
                       i.url, i.description, i.pinned_at
                  FROM shelf_items i WHERE i.user_id = ? """ + filter + " ORDER BY i.updated_at DESC",
                (rs, n) -> {
                    UUID id = Ids.uuid(rs.getBytes(1));
                    return new MyItem(id, rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
                            rs.getObject(6, Integer.class), cover(rs.getString(14), rs.getString(7), now),
                            rs.getBytes(9) == null ? null : Ids.uuid(rs.getBytes(9)), rs.getTimestamp(8).toInstant(), rs.getBoolean(10),
                            rs.getString(11), rs.getString(12), rs.getString(13), rs.getString(14) != null,
                            new Visibility(rs.getBoolean(10), rs.getObject(15, Integer.class)).view(), rs.getString(16), rs.getString(17),
                            tags.getOrDefault(id, List.of()), rs.getTimestamp(18) == null ? null : rs.getTimestamp(18).toInstant());
                }, all);
    }

    /**
     * A person's Shelf as `viewer` may see it: all of it for its owner; for their connections, every item not marked
     * Only me, with the newest post about it the viewer may see (if any); for anyone else, nothing.
     */
    public List<?> shelfOf(byte[] viewer, UUID owner) {
        byte[] ownerId = Ids.bytes(owner);
        if (java.util.Arrays.equals(viewer, ownerId)) {
            return mine(viewer, knownKinds());
        }
        Instant now = Instant.now();
        List<Object> args = new ArrayList<>(List.of(PostAccess.visibleArgs(viewer)));
        args.addAll(List.of(ownerId, viewer, ownerId, ownerId, viewer));
        return jdbc.query("""
                SELECT i.kind, i.state, i.title, i.byline, i.year_num, i.cover_url, i.updated_at,
                       i.cover_credit, i.photo_key, i.id, i.source, i.source_id, i.url, i.description,
                       (SELECT ps.post_id FROM post_shelf ps JOIN posts p ON p.id = ps.post_id WHERE ps.item_id = i.id AND """
                + PostAccess.VISIBLE + """
                         ORDER BY p.created_at DESC LIMIT 1) AS newest_post
                  FROM shelf_items i
                 WHERE i.user_id = ? AND i.only_me = FALSE AND ? IN """ + PostAccess.FRIENDS + IN_CIRCLE + knownKinds()
                + " ORDER BY i.updated_at DESC LIMIT 5000",
                (rs, n) -> new TheirItem(Ids.uuid(rs.getBytes(10)), rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4),
                        rs.getObject(5, Integer.class), cover(rs.getString(9), rs.getString(6), now),
                        rs.getBytes(15) == null ? null : Ids.uuid(rs.getBytes(15)), rs.getTimestamp(7).toInstant(), rs.getString(8),
                        rs.getString(11), rs.getString(12), rs.getString(13), rs.getString(14)),
                args.toArray());
    }

    // ---------- posts ----------

    /**
     * Puts what a new post is about on my Shelf (or moves my item) and keeps it with the post as posted. A new item from
     * a post gets the post's audience as far as an item can have it ({@link #forPost}); an item already there keeps its own.
     */
    public void attach(byte[] me, byte[] postId, PostShelf s, Visibility ifNew) {
        byte[] item;
        if (s.itemId() != null) {
            item = Ids.bytes(s.itemId());
            List<String> kind = jdbc.query("SELECT kind FROM shelf_items WHERE id = ? AND user_id = ? FOR UPDATE", (rs, i) -> rs.getString(1),
                    item, me);
            if (kind.isEmpty()) {
                throw ApiException.badRequest("unknown_shelf_item");
            }
            if ("bookmark".equals(kind.get(0))) {
                throw ApiException.badRequest("invalid_shelf"); // bookmarks aren't posted about (yet)
            }
            jdbc.update("UPDATE shelf_items SET state = ?, updated_at = ? WHERE id = ?", stateFor(kind.get(0), s.state()),
                    Timestamp.from(Instant.now()), item);
            if (s.photoKey() != null) {
                setPhoto(me, item, s.photoKey());
            }
        } else {
            if (s.kind() == null || "bookmark".equals(s.kind())) {
                throw ApiException.badRequest("invalid_shelf");
            }
            item = upsert(me, s.kind(), s.state(), s.source(), s.sourceId(), s.title(), s.byline(), s.year(), null, ifNew, null);
            if (s.photoKey() != null) {
                setPhoto(me, item, s.photoKey());
            }
        }
        jdbc.update("""
                INSERT INTO post_shelf (post_id, item_id, kind, state, title, byline, year_num, cover_url, cover_credit, photo_key)
                SELECT ?, id, kind, state, title, byline, year_num, cover_url, cover_credit, photo_key FROM shelf_items WHERE id = ?""",
                postId, item);
    }

    /** The cards of these posts (those that are about something). */
    public Map<UUID, ShelfView> ofPosts(Collection<UUID> postIds) {
        if (postIds.isEmpty()) {
            return Map.of();
        }
        Instant now = Instant.now();
        Map<UUID, ShelfView> out = new HashMap<>();
        jdbc.query("SELECT post_id, kind, state, title, byline, year_num, cover_url, cover_credit, photo_key FROM post_shelf WHERE post_id IN ("
                + String.join(",", Collections.nCopies(postIds.size(), "?")) + ")",
                rs -> {
                    out.put(Ids.uuid(rs.getBytes(1)), new ShelfView(rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
                            (Integer) rs.getObject(6, Integer.class), cover(rs.getString(9), rs.getString(7), now), rs.getString(8)));
                }, postIds.stream().map(Ids::bytes).toArray());
        return out;
    }

    private String cover(String url, Instant now) {
        return url == null ? null : images.path(url, now);
    }

    /** My own photo (a signed link to the private bucket) if there is one, else the catalogue's cover, else null. */
    private String cover(String photoKey, String url, Instant now) {
        return photoKey != null ? signer.url(photoKey) : cover(url, now);
    }

    /** A catalogue's cover address as a signed Circlo path (null stays null). */
    public String signedCover(String url) {
        return cover(url, Instant.now());
    }

    // ---------- export ----------

    /** My Shelf for the data export: everything I put there, with where each entry came from. */
    public List<Map<String, Object>> export(byte[] me) {
        List<Map<String, Object>> out = new ArrayList<>();
        Map<UUID, List<String>> tags = tagsOf(me);
        jdbc.query("""
                SELECT i.kind, i.state, i.title, i.byline, i.year_num, i.source, i.source_id, i.created_at, i.updated_at, i.only_me, i.photo_key,
                       c.name, i.id, i.url, i.description, i.pinned_at FROM shelf_items i LEFT JOIN circles c ON c.owner_id = i.user_id AND c.id = i.circle_id
                 WHERE i.user_id = ? ORDER BY i.created_at""", rs -> {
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
            m.put("onlyMe", rs.getBoolean(10));
            m.put("circle", rs.getString(12));
            m.put("photo", rs.getString(11) == null ? null : signer.url(rs.getString(11)));
            if (rs.getString(14) != null) {
                m.put("url", rs.getString(14));
                m.put("description", rs.getString(15));
                m.put("pinnedAt", rs.getTimestamp(16) == null ? null : rs.getTimestamp(16).toInstant());
            }
            m.put("tags", tags.getOrDefault(Ids.uuid(rs.getBytes(13)), List.of()));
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
