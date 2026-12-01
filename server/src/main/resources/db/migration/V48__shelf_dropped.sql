-- Shelf states (owner 2026-12-01): Dropped joins want / now / finished (books, films, TV, games, albums; not things),
-- and songs have just the one state, heard (finished).
ALTER TABLE shelf_items MODIFY state ENUM('want', 'now', 'finished', 'dropped') NOT NULL;
ALTER TABLE post_shelf MODIFY state ENUM('want', 'now', 'finished', 'dropped') NOT NULL;
UPDATE shelf_items SET state = 'finished' WHERE kind = 'song' AND state <> 'finished';
