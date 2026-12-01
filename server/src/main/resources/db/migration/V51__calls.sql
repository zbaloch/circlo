-- Audio and video calls (owner request 2026-12-01). Calls themselves are peer-to-peer and live only in the server's
-- memory; every finished call is recorded as a chat message from the caller with a fixed text ("Missed voice call",
-- "Video call · 4:12"). These say how it ended, for how many seconds (answered calls only) and whether it was video.
ALTER TABLE chat_messages
    ADD COLUMN call_outcome ENUM('missed', 'declined', 'answered') NULL,
    ADD COLUMN call_seconds INT NULL,
    ADD COLUMN call_video BOOLEAN NULL;
