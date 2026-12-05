package com.circlo.server.media;

import com.circlo.server.storage.MediaStore;
import com.circlo.server.storage.MediaUrlSigner;
import com.circlo.server.web.ApiException;
import com.circlo.server.web.Ids;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.OptionalLong;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Photos and videos on posts and chat messages, and voice messages in chats. A photo or video is two uploaded files: the
 * photo and its thumbnail, or the video and its poster frame. A voice message is one audio file (no preview, no width or
 * height) and nothing else, in a chat only. Files can only be attached by their uploader, once, and only after they've
 * been uploaded with the declared size. Readers get presigned GET URLs; the bucket itself is private.
 */
@Component
public class Attachments {

    public static final int MAX_PER_ITEM = 4;
    /** An imported post (owner 2026-12-04, v1.4): up to 20 photos and videos together, as an Instagram carousel. */
    public static final int MAX_IMPORTED = 20;
    /** What an app says (X-Circlo-Features) when it draws more than 4 items, and photos and videos together. */
    public static final String ALBUMS = "albums";
    /** A voice message lasts from 1 second to 5 minutes. */
    public static final int MIN_VOICE_MS = 1_000;
    public static final int MAX_VOICE_MS = 300_000;

    /** `previewKey`, `width` and `height`: required for a photo or video; audio has none (sizes 0 or left out). */
    public record NewAttachment(@NotNull @Pattern(regexp = "image|video|audio") String type,
            @NotNull @Pattern(regexp = "[0-9a-f]{64}") String objectKey,
            @Pattern(regexp = "[0-9a-f]{64}") String previewKey,
            @Min(0) @Max(20_000) Integer width, @Min(0) @Max(20_000) Integer height,
            @Min(0) @Max(3_600_000) int durationMs) {

        public NewAttachment {
            width = width == null ? 0 : width;
            height = height == null ? 0 : height;
        }

        public boolean audio() {
            return "audio".equals(type);
        }
    }

    /** True when these attachments include audio, i.e. are meant as a voice message (`attach` checks the rest). */
    public static boolean isVoice(List<NewAttachment> items) {
        return items != null && items.stream().anyMatch(NewAttachment::audio);
    }

    /** `previewKey` and `previewUrl` are null for audio, whose `width` and `height` are 0. */
    public record AttachmentView(String type, String mime, int width, int height, int durationMs, String objectKey, String url,
            String previewKey, String previewUrl) {}

    private final JdbcTemplate jdbc;
    private final MediaStore store;
    private final MediaUrlSigner signer;

    public Attachments(JdbcTemplate jdbc, MediaStore store, MediaUrlSigner signer) {
        this.jdbc = jdbc;
        this.signer = signer;
        this.store = store;
    }

    /**
     * Checks that I uploaded this file recently, it isn't attached to anything yet, and it's in the bucket with the size
     * I declared. Returns its type. Locks the row; call inside the transaction that attaches it.
     */
    public String claim(byte[] me, String objectKey) {
        List<Object[]> rows = jdbc.query("""
                SELECT size_bytes, mime FROM media_uploads
                WHERE object_key = ? AND owner_id = ? AND post_id IS NULL AND message_id IS NULL AND is_avatar = FALSE
                  AND created_at > ? FOR UPDATE""",
                (rs, i) -> new Object[] {rs.getLong(1), rs.getString(2)}, objectKey, me,
                Timestamp.from(Instant.now().minus(MediaSweeper.ATTACH_WINDOW)));
        if (rows.isEmpty()) {
            throw ApiException.badRequest("unknown_media");
        }
        OptionalLong stored = store.size(objectKey);
        if (stored.isEmpty() || stored.getAsLong() != (Long) rows.get(0)[0]) {
            throw ApiException.badRequest("media_not_uploaded");
        }
        return (String) rows.get(0)[1];
    }

    /** Validates and stores the attachments of a new post or message (exactly one of `postId` and `messageId`). */
    public void attach(byte[] me, byte[] postId, byte[] messageId, List<NewAttachment> items) {
        attach(me, postId, messageId, items, false);
    }

    /**
     * As above; an `album` (an imported post only) may hold up to {@link #MAX_IMPORTED} photos and videos together,
     * where anything else holds up to 4 photos or 1 video.
     */
    public void attach(byte[] me, byte[] postId, byte[] messageId, List<NewAttachment> items, boolean album) {
        if (isVoice(items)) {
            attachVoice(me, postId, messageId, items);
            return;
        }
        for (NewAttachment a : items) {
            // Photos and videos have a preview and a size (the bean constraints leave them optional for audio).
            if (a.previewKey() == null || a.width() < 1 || a.height() < 1) {
                throw ApiException.badRequest("invalid_request");
            }
        }
        long videos = items.stream().filter(a -> a.type().equals("video")).count();
        if (album ? items.size() > MAX_IMPORTED : (items.size() > MAX_PER_ITEM || videos > 1 || (videos == 1 && items.size() > 1))) {
            throw ApiException.badRequest("too_much_media");
        }
        Set<String> seen = new HashSet<>();
        int position = 0;
        for (NewAttachment a : items) {
            if (!seen.add(a.objectKey()) || !seen.add(a.previewKey())) {
                throw ApiException.badRequest("duplicate_media");
            }
            String mime = claim(me, a.objectKey());
            String previewMime = claim(me, a.previewKey());
            if (!mime.startsWith(a.type() + "/") || !previewMime.startsWith("image/")) {
                throw ApiException.badRequest("wrong_media_type");
            }
            jdbc.update("""
                    INSERT INTO attachments (id, post_id, message_id, position, type, object_key, preview_key, mime, width, height, duration_ms)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    Ids.bytes(Ids.newId()), postId, messageId, position++, a.type(), a.objectKey(), a.previewKey(), mime, a.width(),
                    a.height(), a.type().equals("video") ? a.durationMs() : 0);
            String column = postId != null ? "post_id" : "message_id";
            Object owner = postId != null ? postId : messageId;
            jdbc.update("UPDATE media_uploads SET " + column + " = ? WHERE object_key IN (?, ?)", owner, a.objectKey(), a.previewKey());
        }
    }

    /** A voice message: one audio file with no preview, 1 s to 5 min long, on a chat message only. */
    private void attachVoice(byte[] me, byte[] postId, byte[] messageId, List<NewAttachment> items) {
        if (postId != null) {
            throw ApiException.badRequest("wrong_media_type");
        }
        NewAttachment a = items.get(0);
        if (items.size() != 1 || !a.audio() || a.previewKey() != null) {
            throw ApiException.badRequest("invalid_voice_message");
        }
        if (a.durationMs() < MIN_VOICE_MS || a.durationMs() > MAX_VOICE_MS) {
            throw ApiException.badRequest("invalid_duration");
        }
        String mime = claim(me, a.objectKey());
        if (!mime.startsWith("audio/")) {
            throw ApiException.badRequest("wrong_media_type");
        }
        jdbc.update("""
                INSERT INTO attachments (id, post_id, message_id, position, type, object_key, preview_key, mime, width, height, duration_ms)
                VALUES (?, NULL, ?, 0, 'audio', ?, NULL, ?, 0, 0, ?)""",
                Ids.bytes(Ids.newId()), messageId, a.objectKey(), mime, a.durationMs());
        jdbc.update("UPDATE media_uploads SET message_id = ? WHERE object_key = ?", messageId, a.objectKey());
    }

    /**
     * What an app that doesn't draw albums (1.2, 1.3: no "albums") gets of a post's items: as they are when it could
     * have been made by hand (up to 4 photos, or 1 video); else its first 4 photos, or its first video when it has no
     * photo. Those apps drew 3 tiles for 5 photos or more, and only the video of a mix. Pure.
     */
    public static List<AttachmentView> forOlderApps(List<AttachmentView> items) {
        List<AttachmentView> photos = items.stream().filter(a -> a.type().equals("image")).toList();
        boolean byHand = photos.size() == items.size() ? items.size() <= MAX_PER_ITEM : items.size() == 1;
        if (byHand) {
            return items;
        }
        return photos.isEmpty() ? items.subList(0, 1) : photos.subList(0, Math.min(MAX_PER_ITEM, photos.size()));
    }

    /** Attachments of many posts (`post_id`) or messages (`message_id`), in order, with fresh download URLs. */
    public Map<UUID, List<AttachmentView>> of(String column, Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return Map.of();
        }
        if (!column.equals("post_id") && !column.equals("message_id")) {
            throw new IllegalArgumentException(column);
        }
        Map<UUID, List<AttachmentView>> out = new HashMap<>();
        jdbc.query("SELECT " + column + ", type, mime, width, height, duration_ms, object_key, preview_key FROM attachments WHERE "
                + column + " IN (" + String.join(",", Collections.nCopies(ids.size(), "?")) + ") ORDER BY " + column + ", position",
                rs -> {
                    out.computeIfAbsent(Ids.uuid(rs.getBytes(1)), k -> new ArrayList<>()).add(new AttachmentView(rs.getString(2),
                            rs.getString(3), rs.getInt(4), rs.getInt(5), rs.getInt(6), rs.getString(7), signer.url(rs.getString(7)),
                            rs.getString(8), signer.url(rs.getString(8))));
                },
                ids.stream().map(Ids::bytes).toArray());
        return out;
    }
}
