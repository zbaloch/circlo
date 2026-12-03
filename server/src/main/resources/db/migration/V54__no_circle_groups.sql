-- Circle groups are gone (owner 2026-12-03: "remove the group chat from the circles screen... the only way to start a
-- group chat is from new chat"). A group's people are now picked by hand, all from one of its starter's circles. Any
-- circle group already made carries on as an ordinary group.
ALTER TABLE chats DROP FOREIGN KEY fk_chats_circle_owner;
ALTER TABLE chats
    DROP INDEX ix_chats_circle,
    DROP COLUMN circle_owner_id,
    DROP COLUMN circle_id;
DROP TABLE chat_left;
