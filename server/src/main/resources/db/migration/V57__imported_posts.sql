-- Posts brought in from another network's download (owner 2026-12-04, v1.4: Instagram first). imported_source names the
-- network; imported_key is a SHA-256 the app makes from the source and the item's id in the download, so the same
-- import run again, or resumed, never makes a second copy. Both are NULL for posts made in Circlo. An imported post
-- may carry up to 5,000 characters of text (its original caption), so the body grows.
ALTER TABLE posts
    MODIFY body VARCHAR(5000) NOT NULL,
    ADD COLUMN imported_source VARCHAR(16) NULL,
    ADD COLUMN imported_key BINARY(32) NULL,
    ADD UNIQUE INDEX ux_posts_imported (author_id, imported_key);
