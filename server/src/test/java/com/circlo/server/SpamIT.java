package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.circlo.server.web.Ids;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Posts marked as spam (owner request 2026-12-17, V62 `posts.spam_at`, set by hand in the database): hidden from
 * everyone but their author, everywhere a post is read, through {@code PostAccess.VISIBLE}. The author still sees it,
 * so nothing changes for them or in the apps. Clearing the mark shows it again.
 */
class SpamIT extends IntegrationTest {

    @Autowired
    JdbcTemplate jdbc;

    private void markSpam(String postId, boolean spam) {
        jdbc.update("UPDATE posts SET spam_at = " + (spam ? "NOW(6)" : "NULL") + " WHERE id = ?", (Object) Ids.bytes(UUID.fromString(postId)));
    }

    @Test
    void aPostMarkedAsSpamIsSeenOnlyByItsAuthor() {
        TestUser a = user("spam_ana");
        TestUser b = user("spam_ben");
        a.befriend(b);
        String spam = a.post("buy cheap followers", "everyone", List.of());
        a.post("hello friends", "everyone", List.of());
        String replyId = (String) b.call("POST", "/v1/posts/" + spam + "/replies", Map.of("text", "no thanks")).getBody().get("replyId");
        assertThat(b.feedTexts()).contains("buy cheap followers");

        markSpam(spam, true);

        // Gone for the friend: feed, profile, the post itself, its replies, likes and the reply's likes.
        assertThat(b.feedTexts()).containsExactly("hello friends");
        assertThat(b.get("/v1/users/" + a.userId + "/posts")).extracting(p -> p.get("text")).containsExactly("hello friends");
        assertThat(b.status("GET", "/v1/posts/" + spam, null)).isEqualTo(404);
        assertThat(b.status("GET", "/v1/posts/" + spam + "/replies", null)).isEqualTo(404);
        assertThat(b.status("POST", "/v1/posts/" + spam + "/replies", Map.of("text", "again"))).isEqualTo(404);
        assertThat(b.status("PUT", "/v1/posts/" + spam + "/like", null)).isEqualTo(404);
        assertThat(a.status("PUT", "/v1/posts/" + spam + "/replies/" + replyId + "/like", null)).isEqualTo(200);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> activity = (List<Map<String, Object>>) b.call("GET", "/v1/activity", null).getBody().get("items");
        assertThat(activity).noneMatch(item -> spam.equals(item.get("postId")));

        // The author sees it as before, with the friend's reply.
        assertThat(a.feedTexts()).contains("buy cheap followers", "hello friends");
        assertThat(a.status("GET", "/v1/posts/" + spam, null)).isEqualTo(200);
        assertThat(a.get("/v1/posts/" + spam + "/replies")).extracting(r -> r.get("text")).containsExactly("no thanks");

        markSpam(spam, false);
        assertThat(b.feedTexts()).contains("buy cheap followers", "hello friends");
    }
}
