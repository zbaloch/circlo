-- Shelf items are seen by all my connections (owner decision 2026-12-01, replacing "only through posts"), except
-- those I mark Only me. Items already on a Shelf become visible to connections, the new default.

ALTER TABLE shelf_items ADD COLUMN only_me BOOLEAN NOT NULL DEFAULT FALSE;
