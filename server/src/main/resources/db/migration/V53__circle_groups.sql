-- Circle groups (owner request 2026-12-02): a group chat tied to one of its owner's circles. Its people are that
-- circle's people (the owner's friends in it), joining and leaving as the owner changes the circle; the circle's name
-- and id go to the owner only. Unset when the circle is deleted or the owner leaves: an ordinary group from then on.
ALTER TABLE chats
    ADD COLUMN circle_owner_id BINARY(16)       NULL,
    ADD COLUMN circle_id       TINYINT UNSIGNED NULL,
    ADD INDEX ix_chats_circle (circle_owner_id, circle_id),
    ADD CONSTRAINT fk_chats_circle_owner FOREIGN KEY (circle_owner_id) REFERENCES users (id) ON DELETE SET NULL;

-- People who left a circle group, or whom its owner took out: they stay out while still in the circle.
CREATE TABLE chat_left (
    chat_id BINARY(16) NOT NULL,
    user_id BINARY(16) NOT NULL,
    PRIMARY KEY (chat_id, user_id),
    CONSTRAINT fk_chat_left_chat FOREIGN KEY (chat_id) REFERENCES chats (id) ON DELETE CASCADE,
    CONSTRAINT fk_chat_left_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);
