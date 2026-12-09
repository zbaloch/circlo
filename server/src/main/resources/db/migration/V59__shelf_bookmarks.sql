-- Bookmarks on the Shelf (owner 2026-12-09): links I want to remember, saved with the page's title, a line about it
-- (description) and its picture (cover_url, signed before it's handed out), and seen by everyone, one circle or only
-- me as other items are. url is the address as saved; url_hash its SHA-256, so the same link is saved once per person.
-- They can't be posted about, so post_shelf doesn't take the kind.
ALTER TABLE shelf_items
    MODIFY kind ENUM('book', 'film', 'series', 'album', 'song', 'game', 'thing', 'bookmark') NOT NULL,
    ADD COLUMN description VARCHAR(500) NULL AFTER byline,
    ADD COLUMN url VARCHAR(2048) NULL AFTER source_id,
    ADD COLUMN url_hash BINARY(32) NULL AFTER url,
    ADD CONSTRAINT uq_shelf_items_url UNIQUE (user_id, url_hash);

-- My tags on my items (bookmarks), to make lists of them. Mine only: never returned to anyone else. The server keeps a
-- tag once whatever its case; the column compares exactly (utf8mb4_bin), so that is its rule alone. Tags go with their item.
CREATE TABLE shelf_tags (
    item_id  BINARY(16)  NOT NULL,
    tag      VARCHAR(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    position TINYINT UNSIGNED NOT NULL,
    PRIMARY KEY (item_id, tag),
    CONSTRAINT fk_shelf_tags_item FOREIGN KEY (item_id) REFERENCES shelf_items (id) ON DELETE CASCADE
);
