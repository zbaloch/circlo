package com.circlo.server.shelf;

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
 * Leaving TMDB (owner 2026-12-12): Shelf's films come from Wikidata and its series from TVmaze, which are free for any
 * use, so Circlo can take money without TMDB's commercial licence. Films and series already on Shelves move to them once,
 * shortly after the server starts: the same film or series, with the new catalogue's title, byline, year and cover. One
 * the free catalogues don't have stays on the Shelf as if typed by name (its details can then be edited), without its
 * TMDB poster. Posts about them show the new cover too, or none. An entry that couldn't be looked up waits for the next
 * start. Nothing about anyone is sent: only TMDB ids.
 */
@Component
public class ShelfTmdbMove implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(ShelfTmdbMove.class);

    private final JdbcTemplate jdbc;
    private final ShelfCatalogs catalogs;

    public ShelfTmdbMove(JdbcTemplate jdbc, ShelfCatalogs catalogs) {
        this.jdbc = jdbc;
        this.catalogs = catalogs;
    }

    @Override
    public void run(ApplicationArguments args) {
        Thread.ofVirtual().name("shelf-tmdb-move").start(() -> {
            try {
                moveAll();
            } catch (RuntimeException e) {
                log.warn("Moving Shelf's TMDB entries stopped: {}", e.getClass().getSimpleName());
            }
        });
    }

    /** Moves every TMDB entry it can now; returns how many Shelf items changed. */
    public int moveAll() {
        List<String> ids = jdbc.queryForList("SELECT DISTINCT source_id FROM shelf_items WHERE source = 'tmdb'", String.class);
        if (ids.isEmpty()) {
            return 0;
        }
        Map<String, Optional<ShelfCatalogs.Found>> found;
        try {
            found = catalogs.fromTmdb(ids);
        } catch (ShelfCatalogs.Unavailable e) {
            return 0;
        }
        int changed = 0;
        for (Map.Entry<String, Optional<ShelfCatalogs.Found>> e : found.entrySet()) {
            if (e.getValue().isPresent()) {
                ShelfCatalogs.Found f = e.getValue().get();
                // IGNORE: someone who already has the new entry keeps theirs; their old one becomes typed below.
                changed += jdbc.update("""
                        UPDATE IGNORE shelf_items SET source = ?, source_id = ?, title = ?, byline = ?, year_num = ?, cover_url = ?, cover_credit = ?
                        WHERE source = 'tmdb' AND source_id = ?""", f.source(), f.sourceId(), f.title(), f.byline(), f.year(), f.cover(),
                        f.credit(), e.getKey());
            }
            changed += jdbc.update("""
                    UPDATE shelf_items SET source = NULL, source_id = NULL, cover_url = NULL, cover_credit = NULL
                    WHERE source = 'tmdb' AND source_id = ?""", e.getKey());
        }
        // A post keeps the cover it was posted with: now its item's new one, or none. Never TMDB's.
        jdbc.update("""
                UPDATE post_shelf p
                SET p.cover_url = (SELECT i.cover_url FROM shelf_items i WHERE i.id = p.item_id),
                    p.cover_credit = (SELECT i.cover_credit FROM shelf_items i WHERE i.id = p.item_id)
                WHERE p.cover_url LIKE 'https://image.tmdb.org/%'
                  AND NOT EXISTS (SELECT 1 FROM shelf_items i WHERE i.id = p.item_id AND i.source = 'tmdb')""");
        log.info("Moved {} Shelf items off TMDB", changed);
        return changed;
    }
}
