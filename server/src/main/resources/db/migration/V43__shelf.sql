-- Shelf (owner decisions 2026-11-30): the books, films, series, albums and games I want to get to, am into now, or
-- have finished. My items are mine alone; other people only ever see an item through a post about it that they may
-- see, so who sees it and the conversation under it follow the post's audience.

-- My Shelf. source/source_id: the catalogue entry it came from (openlibrary, tmdb, musicbrainz, igdb), or NULL when
-- I typed it. cover_url is the catalogue's own image address: it is only ever shown through Circlo's signed image
-- links, never handed to the app as is.
CREATE TABLE shelf_items (
    id         BINARY(16)    NOT NULL PRIMARY KEY,
    user_id    BINARY(16)    NOT NULL,
    kind       ENUM('book', 'film', 'series', 'music', 'game') NOT NULL,
    state      ENUM('want', 'now', 'finished') NOT NULL,
    title      VARCHAR(300)  NOT NULL,
    byline     VARCHAR(300)  NULL,
    year_num   SMALLINT      NULL,
    source     VARCHAR(20)   NULL,
    source_id  VARCHAR(100)  NULL,
    cover_url  VARCHAR(1000) NULL,
    created_at DATETIME(6)   NOT NULL,
    updated_at DATETIME(6)   NOT NULL,
    CONSTRAINT uq_shelf_items_source UNIQUE (user_id, source, source_id),
    INDEX ix_shelf_items_user (user_id, updated_at),
    CONSTRAINT fk_shelf_items_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

-- What a post is about, as it was when posted (so a later change on my Shelf doesn't rewrite what friends read).
-- item_id is the Shelf item it came from; removing the item from my Shelf keeps the post and empties the link.
CREATE TABLE post_shelf (
    post_id   BINARY(16)    NOT NULL PRIMARY KEY,
    item_id   BINARY(16)    NULL,
    kind      ENUM('book', 'film', 'series', 'music', 'game') NOT NULL,
    state     ENUM('want', 'now', 'finished') NOT NULL,
    title     VARCHAR(300)  NOT NULL,
    byline    VARCHAR(300)  NULL,
    year_num  SMALLINT      NULL,
    cover_url VARCHAR(1000) NULL,
    INDEX ix_post_shelf_item (item_id),
    CONSTRAINT fk_post_shelf_post FOREIGN KEY (post_id) REFERENCES posts (id) ON DELETE CASCADE,
    CONSTRAINT fk_post_shelf_item FOREIGN KEY (item_id) REFERENCES shelf_items (id) ON DELETE SET NULL
);
