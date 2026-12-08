package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * Older posts on a profile (owner 2026-12-08: "the ability to order by ascending or descending dates... filter dates by
 * year and filter should show the years that the user has posts... so people can see people's older posts"): a
 * person's posts oldest first, between two times, and the years they have posts in, all of them only what I may see.
 */
class PostOrderIT extends IntegrationTest {

    private static int keys = 0;

    /** A post at a given time, through the importer (the only way to date one in the past). */
    private static String dated(TestUser u, String text, String audience, String at) {
        Map<String, Object> body = new HashMap<>();
        body.put("text", text);
        body.put("audience", Map.of("kind", audience, "circles", List.of()));
        body.put("at", at);
        body.put("key", String.format("%064x", ++keys));
        body.put("media", List.of());
        return (String) u.call("POST", "/v1/imports/instagram/posts", body).getBody().get("postId");
    }

    private static List<Object> texts(List<Map<String, Object>> posts) {
        return posts.stream().map(p -> p.get("text")).toList();
    }

    @Test
    void oldestFirstPagesForwardInTime() {
        TestUser a = user("order_ana");
        TestUser b = user("order_ben");
        a.befriend(b);
        dated(a, "2016", "everyone", "2016-03-01T10:00:00Z");
        dated(a, "2018", "everyone", "2018-03-01T10:00:00Z");
        dated(a, "2019 secret", "onlyMe", "2019-03-01T10:00:00Z");
        dated(a, "2020", "everyone", "2020-03-01T10:00:00Z");
        String path = "/v1/users/" + a.userId + "/posts";

        assertThat(texts(b.get(path))).containsExactly("2020", "2018", "2016");
        assertThat(texts(b.get(path + "?order=oldest"))).containsExactly("2016", "2018", "2020");
        // The next page starts after the last one shown.
        assertThat(texts(b.get(path + "?order=oldest&limit=2"))).containsExactly("2016", "2018");
        assertThat(texts(b.get(path + "?order=oldest&limit=2&after=2018-03-01T10:00:00Z"))).containsExactly("2020");
        // I see my own Only me post in its place.
        assertThat(texts(a.get(path + "?order=oldest"))).containsExactly("2016", "2018", "2019 secret", "2020");
        assertThat(b.status("GET", path + "?order=sideways", null)).isEqualTo(400);
    }

    @Test
    void aYearIsATimeRangeAndTheYearsAreOnlyThoseWithPostsICanSee() {
        TestUser a = user("years_ana");
        TestUser b = user("years_ben");
        TestUser stranger = user("years_stranger");
        a.befriend(b);
        dated(a, "new year's eve", "everyone", "2017-12-31T22:30:00Z");
        dated(a, "summer", "everyone", "2018-07-01T10:00:00Z");
        dated(a, "only me", "onlyMe", "2015-05-01T10:00:00Z");
        String path = "/v1/users/" + a.userId + "/posts";

        assertThat(texts(b.get(path + "?since=2018-01-01T00:00:00Z&until=2019-01-01T00:00:00Z"))).containsExactly("summer");
        assertThat(texts(b.get(path + "?order=oldest&since=2017-01-01T00:00:00Z&until=2018-01-01T00:00:00Z"))).containsExactly("new year's eve");

        // Years, newest first, with how many posts. 22:30 UTC on 31 December is already 2018 three hours east.
        assertThat(b.get(path + "/years")).containsExactly(Map.of("year", 2018, "count", 1), Map.of("year", 2017, "count", 1));
        assertThat(b.get(path + "/years?offset=180")).containsExactly(Map.of("year", 2018, "count", 2));
        // My own Only me post counts for me, not for my friend.
        assertThat(a.get(path + "/years")).extracting(y -> y.get("year")).containsExactly(2018, 2017, 2015);
        // On my own profile the years follow the audience filter.
        assertThat(a.get(path + "/years?audience=onlyMe")).containsExactly(Map.of("year", 2015, "count", 1));
        assertThat(b.status("GET", path + "/years?audience=onlyMe", null)).isEqualTo(400);
        // Someone who isn't connected learns nothing, not even that there are posts.
        assertThat(stranger.get(path + "/years")).isEmpty();
        assertThat(b.status("GET", path + "/years?offset=5000", null)).isEqualTo(400);
    }
}
