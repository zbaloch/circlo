-- Things on a Shelf (owner 2026-12-01): stuff I want, have, or had (a car, a camera, a bag), found on Wikidata or
-- typed. Their photos come from Wikimedia Commons under their own licences, so each keeps its credit
-- ("Photo: name, CC BY-SA 4.0") to show beside it; other covers have none.

ALTER TABLE shelf_items MODIFY kind ENUM('book', 'film', 'series', 'album', 'song', 'game', 'thing') NOT NULL;
ALTER TABLE post_shelf MODIFY kind ENUM('book', 'film', 'series', 'album', 'song', 'game', 'thing') NOT NULL;
ALTER TABLE shelf_items ADD COLUMN cover_credit VARCHAR(300) NULL AFTER cover_url;
ALTER TABLE post_shelf ADD COLUMN cover_credit VARCHAR(300) NULL AFTER cover_url;
