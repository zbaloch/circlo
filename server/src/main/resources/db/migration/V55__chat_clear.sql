-- Deleting or clearing a chat for myself (owner 2026-12-03). Messages up to cleared_seq are gone for me (others keep
-- theirs); a 1:1 chat I deleted is also hidden from my inbox until someone writes in it again.
ALTER TABLE chat_members
    ADD COLUMN cleared_seq BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN hidden BOOLEAN NOT NULL DEFAULT FALSE;
