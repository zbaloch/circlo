-- My own photo for a Shelf item that has no catalogue cover (owner 2026-12-01: something added by name), and the
-- same photo kept with posts about it. photo_key is an uploaded file (media_uploads): metadata stripped on the device,
-- private bucket, shown through short-lived signed links. The sweeper keeps a file while any item or post uses it.

ALTER TABLE shelf_items ADD COLUMN photo_key CHAR(64) NULL AFTER cover_credit, ADD INDEX ix_shelf_items_photo (photo_key);
ALTER TABLE post_shelf ADD COLUMN photo_key CHAR(64) NULL AFTER cover_credit, ADD INDEX ix_post_shelf_photo (photo_key);
