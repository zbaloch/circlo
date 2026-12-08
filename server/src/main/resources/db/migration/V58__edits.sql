-- Editing what I wrote (owner 2026-12-08): the words of my posts, replies and chat messages. edited_at is when they
-- were last changed (NULL: never); the old words aren't kept anywhere.
-- A chat's messages are fetched after the last one an app has, so an edit to an earlier one needs telling apart:
-- chats.edit_seq counts the chat's edits, and each edited message carries the count it was given (apps that are behind
-- ask for the messages edited since the count they've seen).
ALTER TABLE posts ADD COLUMN edited_at DATETIME(6) NULL;
ALTER TABLE post_replies ADD COLUMN edited_at DATETIME(6) NULL;
ALTER TABLE chats ADD COLUMN edit_seq BIGINT NOT NULL DEFAULT 0;
ALTER TABLE chat_messages
    ADD COLUMN edited_at DATETIME(6) NULL,
    ADD COLUMN edit_seq BIGINT NULL,
    ADD INDEX ix_chat_messages_edits (chat_id, edit_seq);
