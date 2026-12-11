package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * Replies stay in the circle they came from (owner decision 2026-11-06): on a post shared with several circles, a
 * reply is seen by its author, the post's author, and the people who share one of the post's circles with whoever
 * wrote it. The post's author's own replies reach everyone who can see the post. Everyone posts too (owner
 * 2026-12-11): there every circle of the author's counts, and a friend in none of them sees only their own and the author's.
 */
class ReplyCirclesIT extends IntegrationTest {

    private static final int FAMILY = 1;
    private static final int CLOSE_FRIENDS = 2;

    private static List<Object> texts(List<Map<String, Object>> replies) {
        return replies.stream().map(r -> r.get("text")).toList();
    }

    private static int replyCount(TestUser u, String post) {
        return (Integer) u.call("GET", "/v1/posts/" + post, null).getBody().get("replyCount");
    }

    /** Security audit 2026-12-03: who liked a post, and how many, must not tell one circle who else the post went to. */
    @Test
    @SuppressWarnings("unchecked")
    void likesStayInTheirCircleToo() {
        TestUser me = user("lc_author");
        TestUser maira = user("lc_family");
        TestUser imran = user("lc_friend");
        TestUser both = user("lc_both");
        me.befriend(maira, List.of(FAMILY), List.of());
        me.befriend(imran, List.of(CLOSE_FRIENDS), List.of());
        me.befriend(both, List.of(FAMILY, CLOSE_FRIENDS), List.of());
        String post = me.post("family and close friends", "circles", List.of(FAMILY, CLOSE_FRIENDS));
        String reply = (String) me.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "from the author")).getBody().get("replyId");
        for (TestUser u : List.of(maira, imran, both)) {
            assertThat(u.status("PUT", "/v1/posts/" + post + "/like", null)).isEqualTo(200);
            assertThat(u.status("PUT", "/v1/posts/" + post + "/replies/" + reply + "/like", null)).isEqualTo(200);
        }
        java.util.function.Function<TestUser, List<Object>> likers = u -> u.get("/v1/posts/" + post + "/likes").stream()
                .map(p -> p.get("userId")).toList();
        java.util.function.Function<TestUser, Object> replyLikes = u -> u.get("/v1/posts/" + post + "/replies").get(0).get("likeCount");

        assertThat(likers.apply(me)).containsExactly(maira.userId.toString(), imran.userId.toString(), both.userId.toString());
        assertThat(likers.apply(imran)).containsExactly(imran.userId.toString(), both.userId.toString());
        assertThat(likers.apply(maira)).containsExactly(maira.userId.toString(), both.userId.toString());
        assertThat(me.call("GET", "/v1/posts/" + post, null).getBody()).containsEntry("likeCount", 3);
        assertThat(imran.call("GET", "/v1/posts/" + post, null).getBody()).containsEntry("likeCount", 2);
        assertThat(imran.get("/v1/feed").get(0)).containsEntry("likeCount", 2);
        assertThat(replyLikes.apply(me)).isEqualTo(3);
        assertThat(replyLikes.apply(imran)).isEqualTo(2);

        // Someone I blocked isn't listed for me.
        assertThat(imran.status("POST", "/v1/blocks/" + both.userId, null)).isEqualTo(200);
        assertThat(likers.apply(imran)).containsExactly(imran.userId.toString());
    }

    @Test
    void eachCircleSeesOnlyItsOwnReplies() {
        TestUser me = user("rc_author");
        TestUser maira = user("rc_family");
        TestUser imran = user("rc_friend");
        TestUser both = user("rc_both");
        me.befriend(maira, List.of(FAMILY), List.of());
        me.befriend(imran, List.of(CLOSE_FRIENDS), List.of());
        me.befriend(both, List.of(FAMILY, CLOSE_FRIENDS), List.of());
        String post = me.post("family and close friends", "circles", List.of(FAMILY, CLOSE_FRIENDS));

        String fromMaira = (String) maira.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "from family")).getBody().get("replyId");
        imran.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "from close friends"));
        both.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "from both"));
        me.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "from the author"));

        assertThat(texts(me.get("/v1/posts/" + post + "/replies")))
                .containsExactly("from family", "from close friends", "from both", "from the author");
        assertThat(texts(maira.get("/v1/posts/" + post + "/replies"))).containsExactly("from family", "from both", "from the author");
        assertThat(texts(imran.get("/v1/posts/" + post + "/replies"))).containsExactly("from close friends", "from both", "from the author");
        assertThat(texts(both.get("/v1/posts/" + post + "/replies")))
                .containsExactly("from family", "from close friends", "from both", "from the author");

        // Counts give nothing away either, in the feed, on the post, and in "See what they can see".
        assertThat(replyCount(me, post)).isEqualTo(4);
        assertThat(replyCount(imran, post)).isEqualTo(3);
        assertThat(imran.get("/v1/feed").get(0)).containsEntry("replyCount", 3);
        assertThat(me.get("/v1/me/preview/" + imran.userId).get(0)).containsEntry("replyCount", 3);

        // A reply from another circle doesn't exist for me: I can't like it, report it, or find it on their profile.
        assertThat(imran.status("PUT", "/v1/posts/" + post + "/replies/" + fromMaira + "/like", null)).isEqualTo(404);
        assertThat(imran.status("POST", "/v1/reports", Map.of("kind", "reply", "targetId", fromMaira, "reason", "harassment"))).isEqualTo(404);
        assertThat(imran.get("/v1/users/" + maira.userId + "/replies")).isEmpty();
        assertThat(both.get("/v1/users/" + maira.userId + "/replies")).hasSize(1);
        assertThat(both.status("PUT", "/v1/posts/" + post + "/replies/" + fromMaira + "/like", null)).isEqualTo(200);

        // Circles decide it now: put Imran in Family too and he sees Family's replies; take him out and they go.
        me.call("PUT", "/v1/friends/" + imran.userId + "/circles", Map.of("circles", List.of(FAMILY, CLOSE_FRIENDS)));
        assertThat(texts(imran.get("/v1/posts/" + post + "/replies"))).contains("from family");
        me.call("PUT", "/v1/friends/" + imran.userId + "/circles", Map.of("circles", List.of(CLOSE_FRIENDS)));
        assertThat(texts(imran.get("/v1/posts/" + post + "/replies"))).doesNotContain("from family");

        // Someone taken out of every circle of the post keeps their reply, seen only by the post's author.
        me.call("PUT", "/v1/friends/" + maira.userId + "/circles", Map.of("circles", List.of()));
        assertThat(texts(both.get("/v1/posts/" + post + "/replies"))).doesNotContain("from family");
        assertThat(texts(me.get("/v1/posts/" + post + "/replies"))).contains("from family");
    }

    /**
     * Owner decision 2026-12-11: Everyone posts keep replies in their circles too. A reader sees their own replies, the
     * post author's, and those of people who share any of the author's circles with them; a friend in none of my
     * circles sees only their own and mine, and my answer to someone's reply stays with that reply's circles.
     */
    @Test
    void everyonePostsKeepRepliesInTheirCircles() {
        TestUser me = user("re_author");
        TestUser maira = user("re_family");
        TestUser cousin = user("re_cousin");
        TestUser imran = user("re_friend");
        TestUser both = user("re_both");
        TestUser loose = user("re_nocircle");
        me.befriend(maira, List.of(FAMILY), List.of());
        me.befriend(cousin, List.of(FAMILY), List.of());
        me.befriend(imran, List.of(CLOSE_FRIENDS), List.of());
        me.befriend(both, List.of(FAMILY, CLOSE_FRIENDS), List.of());
        me.befriend(loose);
        String post = me.post("for everyone", "everyone", List.of());
        maira.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "from family"));
        cousin.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "from family too"));
        String fromImran = (String) imran.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "from close friends"))
                .getBody().get("replyId");
        both.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "from both"));
        String fromLoose = (String) loose.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "from no circle"))
                .getBody().get("replyId");
        me.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "from the author"));
        me.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "answer to no circle", "parentId", fromLoose));

        assertThat(texts(me.get("/v1/posts/" + post + "/replies"))).containsExactlyInAnyOrder("from family", "from family too",
                "from close friends", "from both", "from no circle", "from the author", "answer to no circle");
        assertThat(texts(maira.get("/v1/posts/" + post + "/replies")))
                .containsExactlyInAnyOrder("from family", "from family too", "from both", "from the author");
        assertThat(texts(imran.get("/v1/posts/" + post + "/replies")))
                .containsExactlyInAnyOrder("from close friends", "from both", "from the author");
        assertThat(texts(both.get("/v1/posts/" + post + "/replies")))
                .containsExactlyInAnyOrder("from family", "from family too", "from close friends", "from both", "from the author");
        assertThat(texts(loose.get("/v1/posts/" + post + "/replies")))
                .containsExactlyInAnyOrder("from no circle", "from the author", "answer to no circle");

        // Counts give nothing away, in the feed, on the post, and in "See what they can see".
        assertThat(replyCount(me, post)).isEqualTo(7);
        assertThat(replyCount(maira, post)).isEqualTo(4);
        assertThat(replyCount(loose, post)).isEqualTo(3);
        assertThat(loose.get("/v1/feed").get(0)).containsEntry("replyCount", 3);
        assertThat(me.get("/v1/me/preview/" + loose.userId).get(0)).containsEntry("replyCount", 3);

        // A reply from outside my circles doesn't exist for me: no liking, reporting or finding it on their profile.
        assertThat(maira.status("PUT", "/v1/posts/" + post + "/replies/" + fromImran + "/like", null)).isEqualTo(404);
        assertThat(maira.status("POST", "/v1/reports", Map.of("kind", "reply", "targetId", fromImran, "reason", "harassment"))).isEqualTo(404);
        assertThat(maira.get("/v1/users/" + imran.userId + "/replies")).isEmpty();
        assertThat(both.get("/v1/users/" + imran.userId + "/replies")).hasSize(1);

        // Circles decide it now: put the loose friend in Family and they see Family's replies.
        me.call("PUT", "/v1/friends/" + loose.userId + "/circles", Map.of("circles", List.of(FAMILY)));
        assertThat(texts(loose.get("/v1/posts/" + post + "/replies"))).contains("from family", "from both");
        assertThat(texts(maira.get("/v1/posts/" + post + "/replies"))).contains("from no circle", "answer to no circle");
    }
}
