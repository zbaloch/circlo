-- Replies marked as spam (owner 2026-12-17), like posts in V62: set by hand in the database. While set, only the
-- reply's writer sees it, through PostAccess.replyVisibleTo. Setting it back to NULL shows it again.
ALTER TABLE post_replies ADD COLUMN spam_at DATETIME(6) NULL;
