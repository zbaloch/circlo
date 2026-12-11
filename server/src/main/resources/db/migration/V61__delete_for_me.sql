-- "Delete for me" (owner 2026-12-11): messages someone deleted for themselves only, theirs or anyone's. Gone for them in
-- every read, quote, unread count and their export, on all their devices; everyone else in the chat still has them.
CREATE TABLE chat_hidden (
    user_id    BINARY(16) NOT NULL,
    message_id BINARY(16) NOT NULL,
    PRIMARY KEY (user_id, message_id),
    INDEX ix_chat_hidden_message (message_id),
    CONSTRAINT fk_chat_hidden_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_chat_hidden_message FOREIGN KEY (message_id) REFERENCES chat_messages (id) ON DELETE CASCADE
);
