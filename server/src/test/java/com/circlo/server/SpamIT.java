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
 * Posts and replies marked as spam (owner request 2026-12-17, V62 and V63 `spam_at`, set by hand in the database): hidden from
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

    private void markReplySpam(String replyId, boolean spam) {
        jdbc.update("UPDATE post_replies SET spam_at = " + (spam ? "NOW(6)" : "NULL") + " WHERE id = ?",
                (Object) Ids.bytes(UUID.fromString(replyId)));
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> activity(TestUser u) {
        return (List<Map<String, Object>>) u.call("GET", "/v1/activity", null).getBody().get("items");
    }

    @Test
    void aReplyMarkedAsSpamIsSeenOnlyByItsWriter() {
        TestUser a = user("rspam_ana");
        TestUser b = user("rspam_ben");
        TestUser c = user("rspam_cat");
        a.befriend(b);
        a.befriend(c);
        b.befriend(c);
        String postId = a.post("what a day", "everyone", List.of());
        String nasty = (String) b.call("POST", "/v1/posts/" + postId + "/replies", Map.of("text", "you're awful")).getBody().get("replyId");
        c.call("POST", "/v1/posts/" + postId + "/replies", Map.of("text", "lovely"));
        assertThat(a.get("/v1/posts/" + postId + "/replies")).extracting(r -> r.get("text")).containsExactly("you're awful", "lovely");
        assertThat(activity(a)).anyMatch(item -> nasty.equals(item.get("replyId")));

        markReplySpam(nasty, true);

        // Gone for the post's author and everyone else: the thread, the reply count, the writer's Replies tab and activity.
        for (TestUser u : List.of(a, c)) {
            assertThat(u.get("/v1/posts/" + postId + "/replies")).extracting(r -> r.get("text")).containsExactly("lovely");
            assertThat(u.get("/v1/feed").get(0)).containsEntry("replyCount", 1);
            assertThat(u.get("/v1/users/" + b.userId + "/replies")).isEmpty();
            assertThat(u.status("PUT", "/v1/posts/" + postId + "/replies/" + nasty + "/like", null)).isEqualTo(404);
            assertThat(u.status("POST", "/v1/posts/" + postId + "/replies", Map.of("text", "what?", "parentId", nasty))).isEqualTo(404);
        }
        assertThat(activity(a)).noneMatch(item -> nasty.equals(item.get("replyId")));

        // Its writer sees it as before.
        assertThat(b.get("/v1/posts/" + postId + "/replies")).extracting(r -> r.get("text")).containsExactly("you're awful", "lovely");
        assertThat(b.get("/v1/users/" + b.userId + "/replies")).hasSize(1);

        markReplySpam(nasty, false);
        assertThat(a.get("/v1/posts/" + postId + "/replies")).extracting(r -> r.get("text")).containsExactly("you're awful", "lovely");
    }
}
