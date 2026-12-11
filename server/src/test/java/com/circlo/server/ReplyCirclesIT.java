package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * Replies stay with the people they came from (owner decisions 2026-11-06 and 2026-12-11): a reply is seen by its
 * author, the post's author, and the people the post's author has put in exactly the same circles as whoever wrote it
 * (owner 2026-12-11: sharing one circle isn't enough, on circle posts and Everyone posts alike). The post's author's
 * own replies reach everyone who can see the post; a friend in none of the author's circles sees only their own and
 * the author's.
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

        // Like replies, only people in exactly the same circles as me (owner 2026-12-11): Both shares one circle with
        // each of the others, which isn't enough.
        assertThat(likers.apply(me)).containsExactly(maira.userId.toString(), imran.userId.toString(), both.userId.toString());
        assertThat(likers.apply(imran)).containsExactly(imran.userId.toString());
        assertThat(likers.apply(maira)).containsExactly(maira.userId.toString());
        assertThat(me.call("GET", "/v1/posts/" + post, null).getBody()).containsEntry("likeCount", 3);
        assertThat(imran.call("GET", "/v1/posts/" + post, null).getBody()).containsEntry("likeCount", 1);
        assertThat(imran.get("/v1/feed").get(0)).containsEntry("likeCount", 1);
        assertThat(replyLikes.apply(me)).isEqualTo(3);
        assertThat(replyLikes.apply(imran)).isEqualTo(1);

        // Put Imran in both circles too and he sees Both's likes; someone I blocked isn't listed for me.
        me.call("PUT", "/v1/friends/" + imran.userId + "/circles", Map.of("circles", List.of(FAMILY, CLOSE_FRIENDS)));
        assertThat(likers.apply(imran)).containsExactly(imran.userId.toString(), both.userId.toString());
        assertThat(imran.status("POST", "/v1/blocks/" + both.userId, null)).isEqualTo(200);
        assertThat(likers.apply(imran)).containsExactly(imran.userId.toString());
    }

    @Test
    void eachCircleSeesOnlyItsOwnReplies() {
        TestUser me = user("rc_author");
        TestUser maira = user("rc_family");
        TestUser cousin = user("rc_cousin");
        TestUser imran = user("rc_friend");
        TestUser both = user("rc_both");
        me.befriend(maira, List.of(FAMILY), List.of());
        me.befriend(cousin, List.of(FAMILY), List.of());
        me.befriend(imran, List.of(CLOSE_FRIENDS), List.of());
        me.befriend(both, List.of(FAMILY, CLOSE_FRIENDS), List.of());
        String post = me.post("family and close friends", "circles", List.of(FAMILY, CLOSE_FRIENDS));

        String fromMaira = (String) maira.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "from family")).getBody().get("replyId");
        cousin.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "from family too"));
        imran.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "from close friends"));
        both.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "from both"));
        me.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "from the author"));

        assertThat(texts(me.get("/v1/posts/" + post + "/replies")))
                .containsExactly("from family", "from family too", "from close friends", "from both", "from the author");
        assertThat(texts(maira.get("/v1/posts/" + post + "/replies"))).containsExactly("from family", "from family too", "from the author");
        assertThat(texts(imran.get("/v1/posts/" + post + "/replies"))).containsExactly("from close friends", "from the author");
        // Owner 2026-12-11: sharing one circle isn't enough; Both is in Family and Close Friends, nobody else is.
        assertThat(texts(both.get("/v1/posts/" + post + "/replies"))).containsExactly("from both", "from the author");

        // Counts give nothing away either, in the feed, on the post, and in "See what they can see".
        assertThat(replyCount(me, post)).isEqualTo(5);
        assertThat(replyCount(imran, post)).isEqualTo(2);
        assertThat(imran.get("/v1/feed").get(0)).containsEntry("replyCount", 2);
        assertThat(me.get("/v1/me/preview/" + imran.userId).get(0)).containsEntry("replyCount", 2);

        // A reply from other circles doesn't exist for me: I can't like it, report it, or find it on their profile.
        assertThat(imran.status("PUT", "/v1/posts/" + post + "/replies/" + fromMaira + "/like", null)).isEqualTo(404);
        assertThat(imran.status("POST", "/v1/reports", Map.of("kind", "reply", "targetId", fromMaira, "reason", "harassment"))).isEqualTo(404);
        assertThat(imran.get("/v1/users/" + maira.userId + "/replies")).isEmpty();
        assertThat(both.get("/v1/users/" + maira.userId + "/replies")).isEmpty();
        assertThat(both.status("PUT", "/v1/posts/" + post + "/replies/" + fromMaira + "/like", null)).isEqualTo(404);
        assertThat(cousin.get("/v1/users/" + maira.userId + "/replies")).hasSize(1);
        assertThat(cousin.status("PUT", "/v1/posts/" + post + "/replies/" + fromMaira + "/like", null)).isEqualTo(200);

        // Circles decide it now: put Imran in Family too, the same circles as Both, and he sees Both's reply and not
        // Family's; take him out again and it goes.
        me.call("PUT", "/v1/friends/" + imran.userId + "/circles", Map.of("circles", List.of(FAMILY, CLOSE_FRIENDS)));
        assertThat(texts(imran.get("/v1/posts/" + post + "/replies"))).contains("from both").doesNotContain("from family");
        me.call("PUT", "/v1/friends/" + imran.userId + "/circles", Map.of("circles", List.of(CLOSE_FRIENDS)));
        assertThat(texts(imran.get("/v1/posts/" + post + "/replies"))).doesNotContain("from both");

        // Someone taken out of every circle of mine keeps their reply, seen only by the post's author.
        me.call("PUT", "/v1/friends/" + maira.userId + "/circles", Map.of("circles", List.of()));
        assertThat(texts(cousin.get("/v1/posts/" + post + "/replies"))).doesNotContain("from family");
        assertThat(texts(me.get("/v1/posts/" + post + "/replies"))).contains("from family");
    }

    /**
     * The owner's example (2026-12-11): Bilal puts Zaheer in Family and Mathematics, Noman in School and Mathematics,
     * and Ayesha and Umair in Mathematics only. On a Mathematics post, Zaheer and Noman share a circle but not all of
     * them, so neither sees the other's reply, nor Bilal's answer to it; Ayesha and Umair see each other's. People
     * connected with each other see each other's replies too.
     */
    @Test
    void onlyPeopleInExactlyTheSameCirclesSeeEachOthersReplies() {
        int school = 3;
        TestUser bilal = user("rx_bilal");
        TestUser zaheer = user("rx_zaheer");
        TestUser noman = user("rx_noman");
        TestUser ayesha = user("rx_ayesha");
        TestUser umair = user("rx_umair");
        int maths = (Integer) bilal.call("POST", "/v1/circles", Map.of("name", "Mathematics")).getBody().get("id");
        bilal.befriend(zaheer, List.of(FAMILY, maths), List.of());
        bilal.befriend(noman, List.of(school, maths), List.of());
        bilal.befriend(ayesha, List.of(maths), List.of());
        bilal.befriend(umair, List.of(maths), List.of());

        List<String> posts = new java.util.ArrayList<>();
        for (String audience : List.of("circles", "everyone")) {
            String post = bilal.post("zero", audience, audience.equals("circles") ? List.of(maths) : List.of());
            posts.add(post);
            String fromNoman = (String) noman.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "noman")).getBody().get("replyId");
            zaheer.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "zaheer"));
            ayesha.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "ayesha"));
            umair.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "umair"));
            bilal.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "bilal to everyone"));
            bilal.call("POST", "/v1/posts/" + post + "/replies", Map.of("text", "bilal to noman", "parentId", fromNoman));

            assertThat(texts(zaheer.get("/v1/posts/" + post + "/replies"))).as(audience).containsExactlyInAnyOrder("zaheer", "bilal to everyone");
            assertThat(texts(noman.get("/v1/posts/" + post + "/replies"))).as(audience)
                    .containsExactlyInAnyOrder("noman", "bilal to everyone", "bilal to noman");
            assertThat(texts(ayesha.get("/v1/posts/" + post + "/replies"))).as(audience)
                    .containsExactlyInAnyOrder("ayesha", "umair", "bilal to everyone");
            assertThat(texts(bilal.get("/v1/posts/" + post + "/replies"))).as(audience).hasSize(6);
        }

        // Owner 2026-12-11: people connected with each other see each other's replies whatever their circles; they
        // already know each other. Noman, whom Zaheer doesn't know, stays hidden, with Bilal's answer to him.
        zaheer.befriend(umair);
        for (String post : posts) {
            assertThat(texts(zaheer.get("/v1/posts/" + post + "/replies"))).containsExactlyInAnyOrder("zaheer", "umair", "bilal to everyone");
            assertThat(texts(umair.get("/v1/posts/" + post + "/replies"))).containsExactlyInAnyOrder("ayesha", "umair", "zaheer", "bilal to everyone");
            assertThat(texts(noman.get("/v1/posts/" + post + "/replies"))).containsExactlyInAnyOrder("noman", "bilal to everyone", "bilal to noman");
            assertThat(replyCount(zaheer, post)).isEqualTo(3);
        }
        // Once they're no longer connected, it's the circles again.
        assertThat(zaheer.status("DELETE", "/v1/friends/" + umair.userId, null)).isEqualTo(200);
        assertThat(texts(zaheer.get("/v1/posts/" + posts.get(0) + "/replies"))).containsExactlyInAnyOrder("zaheer", "bilal to everyone");
    }

    /**
     * Owner decision 2026-12-11: Everyone posts keep replies in their circles too. A reader sees their own replies, the
     * post author's, and those of people the author put in exactly the same circles; a friend in none of my circles
     * sees only their own and mine, and my answer to someone's reply stays with that reply's circles.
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
                .containsExactlyInAnyOrder("from family", "from family too", "from the author");
        assertThat(texts(imran.get("/v1/posts/" + post + "/replies")))
                .containsExactlyInAnyOrder("from close friends", "from the author");
        // Owner 2026-12-11: only exactly the same circles; Both shares one with each of them, which isn't enough.
        assertThat(texts(both.get("/v1/posts/" + post + "/replies")))
                .containsExactlyInAnyOrder("from both", "from the author");
        assertThat(texts(loose.get("/v1/posts/" + post + "/replies")))
                .containsExactlyInAnyOrder("from no circle", "from the author", "answer to no circle");

        // Counts give nothing away, in the feed, on the post, and in "See what they can see".
        assertThat(replyCount(me, post)).isEqualTo(7);
        assertThat(replyCount(maira, post)).isEqualTo(3);
        assertThat(replyCount(loose, post)).isEqualTo(3);
        assertThat(loose.get("/v1/feed").get(0)).containsEntry("replyCount", 3);
        assertThat(me.get("/v1/me/preview/" + loose.userId).get(0)).containsEntry("replyCount", 3);

        // A reply from outside my circles doesn't exist for me: no liking, reporting or finding it on their profile.
        assertThat(maira.status("PUT", "/v1/posts/" + post + "/replies/" + fromImran + "/like", null)).isEqualTo(404);
        assertThat(maira.status("POST", "/v1/reports", Map.of("kind", "reply", "targetId", fromImran, "reason", "harassment"))).isEqualTo(404);
        assertThat(maira.get("/v1/users/" + imran.userId + "/replies")).isEmpty();
        assertThat(both.get("/v1/users/" + imran.userId + "/replies")).isEmpty();

        // Circles decide it now: put the loose friend in Family and they see Family's replies, and Family theirs.
        me.call("PUT", "/v1/friends/" + loose.userId + "/circles", Map.of("circles", List.of(FAMILY)));
        assertThat(texts(loose.get("/v1/posts/" + post + "/replies"))).contains("from family", "from family too").doesNotContain("from both");
        assertThat(texts(maira.get("/v1/posts/" + post + "/replies"))).contains("from no circle", "answer to no circle");
    }
}
