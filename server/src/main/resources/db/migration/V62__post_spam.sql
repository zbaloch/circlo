-- Posts marked as spam (owner 2026-12-17): set by hand in the database. While set, only the post's author sees it;
-- everyone else's reads skip it through PostAccess.VISIBLE. Setting it back to NULL shows it again.
ALTER TABLE posts ADD COLUMN spam_at DATETIME(6) NULL;
