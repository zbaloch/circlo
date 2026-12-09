package com.circlo.server.posts;

import com.circlo.server.auth.TokenService;
import com.circlo.server.media.Attachments;
import com.circlo.server.media.MediaSweeper;
import com.circlo.server.web.ApiException;
import com.circlo.server.web.Ids;
import com.circlo.server.web.RateLimiter;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * Importers (owner 2026-12-04, v1.4; PLAN.md "Importers"). The app reads the person's own download from another network
 * on their device and sends each of their posts here, one at a time, with the audience they chose: the download itself
 * never reaches the server. An imported post is an ordinary post of theirs (same access checks, in their export, gone
 * with their account) except that it keeps its original date, so it sits in the past of every timeline; it never
 * notifies anyone or counts toward anyone's Sunday note; it may hold up to 20 photos and videos together and 5,000
 * characters; and its key (a SHA-256 the app makes from the source and the item's id) makes it impossible to import the
 * same item twice. Nothing about an import is logged.
 */
@RestController
public class ImportController {

    /** The networks Circlo imports from. Only Instagram is built so far; Facebook and Snapchat follow. */
    static final Set<String> SOURCES = Set.of("instagram", "facebook", "snapchat");
    public static final int MAX_CHARS = 5000;
    /** Nothing older is a real post from these networks (Facebook opened in 2004). */
    static final Instant EARLIEST = Instant.parse("2004-01-01T00:00:00Z");

    private final JdbcTemplate jdbc;
    private final PostController posts;
    private final Attachments attachments;
    private final RateLimiter limiter;

    public ImportController(JdbcTemplate jdbc, PostController posts, Attachments attachments, RateLimiter limiter) {
        this.jdbc = jdbc;
        this.posts = posts;
        this.attachments = attachments;
        this.limiter = limiter;
    }

    public record ImportedPost(@NotNull @Size(max = 4 * MAX_CHARS) String text, @NotNull @Valid PostController.Audience audience,
            @NotNull Instant at, @NotNull @Pattern(regexp = "[0-9a-f]{64}") String key,
            @Size(max = Attachments.MAX_IMPORTED) List<Attachments.@Valid NewAttachment> media) {}

    public record ImportSummary(String source, int posts) {}

    private static byte[] me(Jwt jwt) {
        return Ids.bytes(TokenService.userOf(jwt));
    }

    private static String source(String source) {
        if (!SOURCES.contains(source)) {
            throw ApiException.notFound();
        }
        return source;
    }

    /** 201 with the new post; 200 with the post already made from this item, if any (a repeated or resumed import). */
    @PostMapping("/v1/imports/{source}/posts")
    @Transactional
    public ResponseEntity<PostController.PostView> create(@AuthenticationPrincipal Jwt jwt, @PathVariable("source") String source,
            @Valid @RequestBody ImportedPost p) {
        byte[] me = me(jwt);
        String from = source(source);
        // A real import never comes close (each post waits for its uploads); this stops a runaway loop.
        if (!limiter.tryAcquire("imports", me, 300, 60_000)) {
            throw ApiException.rateLimited();
        }
        byte[] key = HexFormat.of().parseHex(p.key());
        List<byte[]> existing = jdbc.query("SELECT id FROM posts WHERE author_id = ? AND imported_key = ?", (rs, i) -> rs.getBytes(1), me, key);
        if (!existing.isEmpty()) {
            return ResponseEntity.ok(posts.views(me, "WHERE p.id = ?", (Object) existing.get(0)).get(0));
        }
        if (p.at().isBefore(EARLIEST) || p.at().isAfter(Instant.now().plusSeconds(300))) {
            throw ApiException.badRequest("invalid_date");
        }
        List<Attachments.NewAttachment> media = p.media() == null ? List.of() : p.media();
        if (Attachments.isVoice(media)) {
            throw ApiException.badRequest("wrong_media_type");
        }
        // A caption may be empty, as a photo post's may; a post with nothing at all may be a text-only status.
        String text = PostController.cleanText(p.text(), MAX_CHARS, true);
        if (text.isEmpty() && media.isEmpty()) {
            throw ApiException.badRequest("invalid_text");
        }
        PostController.Chosen chosen = posts.chosen(me, p.audience());
        UUID postId = Ids.newId();
        byte[] id = Ids.bytes(postId);
        jdbc.update("INSERT INTO posts (id, author_id, body, audience, created_at, imported_source, imported_key) VALUES (?, ?, ?, ?, ?, ?, ?)",
                id, me, text, chosen.kind(), Timestamp.from(p.at()), from, key);
        for (int c : chosen.circles()) {
            jdbc.update("INSERT INTO post_circles (post_id, circle_id) VALUES (?, ?)", id, c);
        }
        attachments.attach(me, id, null, media, true);
        // No "New posts", no Sunday note: an old post coming back isn't news (PLAN.md rule 5).
        return ResponseEntity.status(HttpStatus.CREATED).body(posts.views(me, "WHERE p.id = ?", id).get(0));
    }

    /** What I've imported, per network, for "Remove everything I imported". */
    @GetMapping("/v1/imports")
    public List<ImportSummary> mine(@AuthenticationPrincipal Jwt jwt) {
        return jdbc.query("SELECT imported_source, COUNT(*) FROM posts WHERE author_id = ? AND imported_source IS NOT NULL GROUP BY imported_source "
                + "ORDER BY imported_source", (rs, i) -> new ImportSummary(rs.getString(1), rs.getInt(2)), (Object) me(jwt));
    }

    /** Deletes every post I imported from this network, with its replies, likes and files (the sweeper removes those). */
    @DeleteMapping("/v1/imports/{source}")
    @Transactional
    public Map<String, Integer> remove(@AuthenticationPrincipal Jwt jwt, @PathVariable("source") String source) {
        byte[] me = me(jwt);
        String from = source(source);
        MediaSweeper.release(jdbc, "post_id IN (SELECT id FROM posts WHERE author_id = ? AND imported_source = ?)", me, from);
        int removed = jdbc.update("DELETE FROM posts WHERE author_id = ? AND imported_source = ?", me, from);
        return Map.of("removed", removed);
    }
}
