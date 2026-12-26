package com.circlo.server.shelf;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Moves what's already on Shelves to the catalogues in use, shortly after the server starts. With TMDB's and IGDB's keys
 * (owner 2026-12-26: back for their posters while Circlo takes no money) Wikidata's films and games move to them
 * ({@link #bringBack}). Without a key, that catalogue's entries move to Wikidata, which is free for any use, so taking
 * the keys out and restarting is all it takes to leave them again before the first sale. MusicBrainz's albums and
 * songs, and TMDB's series (now TVmaze's), always move (owner 2026-12-12). Leaving: the same entry, with the new catalogue's
 * title, byline, year and cover. One the free catalogues don't have stays on the Shelf as if typed by name (its details
 * can then be edited), without its old cover. Posts about them show the new cover too, or none. An entry that couldn't
 * be looked up waits for the next start. Nothing about anyone is sent: only old ids, and titles of entries.
 */
@Component
public class ShelfCatalogMove implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(ShelfCatalogMove.class);

    private final JdbcTemplate jdbc;
    private final ShelfCatalogs catalogs;
    private final ShelfProperties props;

    public ShelfCatalogMove(JdbcTemplate jdbc, ShelfCatalogs catalogs, ShelfProperties props) {
        this.jdbc = jdbc;
        this.catalogs = catalogs;
        this.props = props;
    }

    /** The covers of the catalogues not in use, which no item or post may keep. */
    private List<String> oldCovers() {
        List<String> out = new ArrayList<>(List.of("https://coverartarchive.org/%"));
        if (!props.tmdb()) {
            out.add("https://image.tmdb.org/%");
        }
        if (!props.igdb()) {
            out.add("https://images.igdb.com/%");
        }
        return out;
    }

    @Override
    public void run(ApplicationArguments args) {
        Thread.ofVirtual().name("shelf-catalog-move").start(() -> {
            try {
                moveAll();
                bringBack();
            } catch (RuntimeException e) {
                log.warn("Moving Shelf's old catalogue entries stopped: {}", e.getClass().getSimpleName());
            }
        });
    }

    /** Moves every old entry it can now; returns how many Shelf items changed. */
    public int moveAll() {
        Map<String, ShelfCatalogs.Old> olds = new LinkedHashMap<>();
        jdbc.query("""
                SELECT source, source_id, kind, title, byline, year_num FROM shelf_items
                WHERE source = 'musicbrainz' OR (source = 'tmdb' AND (source_id LIKE 'tv:%' OR NOT ?)) OR (source = 'igdb' AND NOT ?)""", rs -> {
            ShelfCatalogs.Old o = new ShelfCatalogs.Old(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
                    rs.getObject(6, Integer.class));
            olds.putIfAbsent(o.source() + ":" + o.sourceId(), o);
        }, props.tmdb(), props.igdb());
        if (olds.isEmpty()) {
            return 0;
        }
        Map<String, Optional<ShelfCatalogs.Found>> found;
        try {
            found = catalogs.moved(olds.values());
        } catch (ShelfCatalogs.Unavailable e) {
            return 0;
        }
        int changed = 0;
        for (Map.Entry<String, Optional<ShelfCatalogs.Found>> e : found.entrySet()) {
            ShelfCatalogs.Old o = olds.get(e.getKey());
            if (o == null) {
                continue;
            }
            if (e.getValue().isPresent()) {
                ShelfCatalogs.Found f = e.getValue().get();
                // IGNORE: someone who already has the new entry keeps theirs; their old one becomes typed below.
                changed += jdbc.update("""
                        UPDATE IGNORE shelf_items SET source = ?, source_id = ?, title = ?, byline = ?, year_num = ?, cover_url = ?, cover_credit = ?
                        WHERE source = ? AND source_id = ?""", f.source(), f.sourceId(), f.title(), f.byline(), f.year(), f.cover(), f.credit(),
                        o.source(), o.sourceId());
            }
            changed += jdbc.update("""
                    UPDATE shelf_items SET source = NULL, source_id = NULL, cover_url = NULL, cover_credit = NULL
                    WHERE source = ? AND source_id = ?""", o.source(), o.sourceId());
        }
        // A post keeps the cover it was posted with: now its item's new one, or none. Never an old catalogue's.
        for (String cover : oldCovers()) {
            jdbc.update("""
                    UPDATE post_shelf p
                    SET p.cover_url = (SELECT i.cover_url FROM shelf_items i WHERE i.id = p.item_id),
                        p.cover_credit = (SELECT i.cover_credit FROM shelf_items i WHERE i.id = p.item_id)
                    WHERE p.cover_url LIKE ?
                      AND NOT EXISTS (SELECT 1 FROM shelf_items i WHERE i.id = p.item_id AND i.source IN ('tmdb', 'igdb', 'musicbrainz'))""",
                    cover);
        }
        log.info("Moved {} Shelf items off catalogues no longer used", changed);
        return changed;
    }

    /** Films and games added or moved before this may have been typed only because Wikidata didn't have them. */
    private static final String LEFT_TMDB = "2026-12-13";

    /**
     * Moves Wikidata's films and games to TMDB and IGDB, for their covers; returns how many Shelf items changed. One not
     * found there stays Wikidata's. Those {@link #moveAll} had left as typed (Wikidata didn't have them) come back too,
     * when the title and year are exactly the same. My own photo stays, and so does a byline (TMDB gives none). Posts
     * about them that have no cover get it.
     */
    public int bringBack() {
        if (!props.tmdb() && !props.igdb()) {
            return 0;
        }
        List<ShelfCatalogs.Old> olds = jdbc.query("""
                SELECT source, source_id, kind, MIN(title), MIN(byline), MIN(year_num) FROM shelf_items
                WHERE source = 'wikidata' AND ((? AND source_id LIKE 'film:%') OR (? AND source_id LIKE 'game:%'))
                GROUP BY source, source_id, kind""", ShelfCatalogMove::old, props.tmdb(), props.igdb());
        int changed = 0;
        if (!olds.isEmpty()) {
            try {
                for (Map.Entry<String, ShelfCatalogs.Found> e : catalogs.returned(olds).entrySet()) {
                    int colon = e.getKey().indexOf(':');
                    changed += give(e.getValue(), "source = ? AND source_id = ?", e.getKey().substring(0, colon), e.getKey().substring(colon + 1));
                }
            } catch (ShelfCatalogs.Unavailable e) {
                log.info("Wikidata didn't answer: Shelf's films and games are moved at the next start");
            }
        }
        List<ShelfCatalogs.Old> typed = jdbc.query("""
                SELECT DISTINCT NULL, NULL, kind, title, byline, year_num FROM shelf_items
                WHERE source IS NULL AND cover_url IS NULL AND photo_key IS NULL AND year_num IS NOT NULL AND created_at < ?
                  AND ((? AND kind = 'film') OR (? AND kind = 'game'))""", ShelfCatalogMove::old, LEFT_TMDB, props.tmdb(), props.igdb());
        for (ShelfCatalogs.Old o : typed) {
            try {
                Optional<ShelfCatalogs.Found> f = catalogs.withCover(o);
                if (f.isPresent()) {
                    changed += give(f.get(), "source IS NULL AND cover_url IS NULL AND photo_key IS NULL AND created_at < ? AND kind = ? AND title = ?"
                            + " AND byline <=> ? AND year_num = ?", LEFT_TMDB, o.kind(), o.title(), o.byline(), o.year());
                }
            } catch (ShelfCatalogs.Unavailable e) {
                // tried again at the next start
            }
        }
        if (changed > 0) {
            jdbc.update("""
                    UPDATE post_shelf p JOIN shelf_items i ON i.id = p.item_id
                    SET p.cover_url = i.cover_url, p.cover_credit = i.cover_credit
                    WHERE i.source IN ('tmdb', 'igdb') AND i.cover_url IS NOT NULL AND p.photo_key IS NULL
                      AND (p.cover_url IS NULL OR p.cover_url LIKE 'https://commons.wikimedia.org/%')""");
            log.info("Moved {} Shelf items to TMDB and IGDB", changed);
        }
        return changed;
    }

    private static ShelfCatalogs.Old old(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        return new ShelfCatalogs.Old(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5), rs.getObject(6, Integer.class));
    }

    /** Makes the items {@code where} this catalogue entry. IGNORE: someone who already has the entry keeps both as they are. */
    private int give(ShelfCatalogs.Found f, String where, Object... args) {
        List<Object> all = new ArrayList<>(java.util.Arrays.asList(f.source(), f.sourceId(), f.title(), f.byline(), f.year(), f.cover()));
        all.addAll(java.util.Arrays.asList(args));
        return jdbc.update("UPDATE IGNORE shelf_items SET source = ?, source_id = ?, title = ?, byline = COALESCE(byline, ?),"
                + " year_num = COALESCE(?, year_num), cover_url = IF(photo_key IS NULL, ?, NULL), cover_credit = NULL WHERE " + where, all.toArray());
    }
}
