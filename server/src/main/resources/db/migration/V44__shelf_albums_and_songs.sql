-- Shelf kinds as the app names them (owner 2026-11-30): Books, Films, TV, Games, Albums and Songs. `music` (always an
-- album or EP) becomes `album`, and `song` is new. Entries already added keep their place.

ALTER TABLE shelf_items MODIFY kind ENUM('book', 'film', 'series', 'music', 'album', 'song', 'game') NOT NULL;
ALTER TABLE post_shelf MODIFY kind ENUM('book', 'film', 'series', 'music', 'album', 'song', 'game') NOT NULL;
UPDATE shelf_items SET kind = 'album' WHERE kind = 'music';
UPDATE post_shelf SET kind = 'album' WHERE kind = 'music';
ALTER TABLE shelf_items MODIFY kind ENUM('book', 'film', 'series', 'album', 'song', 'game') NOT NULL;
ALTER TABLE post_shelf MODIFY kind ENUM('book', 'film', 'series', 'album', 'song', 'game') NOT NULL;
