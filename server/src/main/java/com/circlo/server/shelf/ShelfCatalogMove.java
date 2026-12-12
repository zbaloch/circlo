package com.circlo.server.shelf;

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
 * Leaving TMDB, IGDB and MusicBrainz (owner 2026-12-12): Shelf's films, games, albums and songs come from Wikidata and
 * its series from TVmaze, which are free for any use, so Circlo can take money without their commercial licences. What
 * is already on Shelves moves to them once, shortly after the server starts: the same entry, with the new catalogue's
 * title, byline, year and cover. One the free catalogues don't have stays on the Shelf as if typed by name (its details
 * can then be edited), without its old cover. Posts about them show the new cover too, or none. An entry that couldn't
 * be looked up waits for the next start. Nothing about anyone is sent: only old ids, and titles of entries.
 */
@Component
public class ShelfCatalogMove implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(ShelfCatalogMove.class);

    /** The covers of the old catalogues, which no item or post may keep. */
    static final List<String> OLD_COVERS = List.of("https://image.tmdb.org/%", "https://images.igdb.com/%", "https://coverartarchive.org/%");

    private final JdbcTemplate jdbc;
    private final ShelfCatalogs catalogs;

    public ShelfCatalogMove(JdbcTemplate jdbc, ShelfCatalogs catalogs) {
        this.jdbc = jdbc;
        this.catalogs = catalogs;
    }

    @Override
    public void run(ApplicationArguments args) {
        Thread.ofVirtual().name("shelf-catalog-move").start(() -> {
            try {
                moveAll();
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
                WHERE source IN ('tmdb', 'igdb', 'musicbrainz')""", rs -> {
            ShelfCatalogs.Old o = new ShelfCatalogs.Old(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
                    rs.getObject(6, Integer.class));
            olds.putIfAbsent(o.source() + ":" + o.sourceId(), o);
        });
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
        for (String cover : OLD_COVERS) {
            jdbc.update("""
                    UPDATE post_shelf p
                    SET p.cover_url = (SELECT i.cover_url FROM shelf_items i WHERE i.id = p.item_id),
                        p.cover_credit = (SELECT i.cover_credit FROM shelf_items i WHERE i.id = p.item_id)
                    WHERE p.cover_url LIKE ?
                      AND NOT EXISTS (SELECT 1 FROM shelf_items i WHERE i.id = p.item_id AND i.source IN ('tmdb', 'igdb', 'musicbrainz'))""",
                    cover);
        }
        log.info("Moved {} Shelf items off TMDB, IGDB and MusicBrainz", changed);
        return changed;
    }
}
