-- Pinned bookmarks (owner 2026-12-09): a bookmark I pin stays at the top of my bookmarks, the newest pin first.
-- When I pinned it, or NULL. Mine only: never returned to anyone else, and it doesn't change the Shelf's order for them.
ALTER TABLE shelf_items ADD COLUMN pinned_at DATETIME(6) NULL AFTER url_hash;
