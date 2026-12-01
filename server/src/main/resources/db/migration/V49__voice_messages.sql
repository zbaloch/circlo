-- Voice messages in chats (owner request 2026-11-30): an attachment can be one audio recording (audio/mp4), which has
-- no preview file (no thumbnail or poster frame), so preview_key is empty for audio only. duration_ms holds its length.
ALTER TABLE attachments
    MODIFY COLUMN type ENUM('image', 'video', 'audio') NOT NULL,
    MODIFY COLUMN preview_key CHAR(64) NULL;
