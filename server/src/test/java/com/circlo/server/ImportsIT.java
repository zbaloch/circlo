package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.circlo.server.web.Ids;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Importers (owner 2026-12-04, v1.4; PLAN.md "Importers"): posts from someone's own Instagram download become their
 * Circlo posts, with the audience they chose, at the original date, without telling anyone, never twice, and all of
 * them can be removed in one go. Imported posts may hold up to 20 photos and videos together and 5,000 characters;
 * apps that don't say "albums" get what they can draw.
 */
class ImportsIT extends IntegrationTest {

    @Autowired
    JdbcTemplate jdbc;

    private final HttpClient client = HttpClient.newHttpClient();
    private static final String KEY = "a".repeat(64);
    private static final String NEW_APP = "shelf,dropped,groupcalls,albums";

    /** Uploads a file and its preview in one request, as the app does; returns their object keys. */
    private String[] upload(TestUser u, String mime, String content) throws Exception {
        String[][] files = {{mime, content}, {"image/jpeg", "preview of " + content}};
        var slots = u.list("POST", "/v1/media/uploads", Map.of("files", List.of(Map.of("size", files[0][1].length(), "mime", mime),
                Map.of("size", files[1][1].length(), "mime", "image/jpeg")), "forImport", true));
        assertThat(slots.getStatusCode().value()).isEqualTo(200);
        String[] keys = new String[2];
        for (int i = 0; i < 2; i++) {
            Map<String, Object> slot = slots.getBody().get(i);
            var put = client.send(HttpRequest.newBuilder(URI.create((String) slot.get("putUrl"))).header("Content-Type", files[i][0])
                    .PUT(HttpRequest.BodyPublishers.ofByteArray(files[i][1].getBytes())).build(), HttpResponse.BodyHandlers.discarding());
            assertThat(put.statusCode()).isEqualTo(200);
            keys[i] = (String) slot.get("objectKey");
        }
        return keys;
    }

    private Map<String, Object> photo(TestUser u, int n) throws Exception {
        String[] keys = upload(u, "image/jpeg", "photo " + n);
        return Map.of("type", "image", "objectKey", keys[0], "previewKey", keys[1], "width", 1080, "height", 1350, "durationMs", 0);
    }

    private Map<String, Object> video(TestUser u, int n) throws Exception {
        String[] keys = upload(u, "video/mp4", "video " + n);
        return Map.of("type", "video", "objectKey", keys[0], "previewKey", keys[1], "width", 1080, "height", 1920, "durationMs", 15_000);
    }

    private static Map<String, Object> imported(String text, String kind, String at, String key, List<Map<String, Object>> media) {
        Map<String, Object> body = new HashMap<>();
        body.put("text", text);
        body.put("audience", Map.of("kind", kind, "circles", List.of()));
        body.put("at", at);
        body.put("key", key);
        body.put("media", media);
        return body;
    }

    private int postsCounted(TestUser u) {
        return jdbc.queryForObject("SELECT COALESCE(SUM(posts), 0) FROM daily_digests WHERE user_id = ?", Integer.class, (Object) Ids.bytes(u.userId));
    }

    @Test
    void anImportedPostKeepsItsDateAndTellsNobody() throws Exception {
        TestUser a = user("imp_author");
        TestUser b = user("imp_friend");
        a.befriend(b);
        a.post("Made today", "everyone", List.of());
        for (int i = 0; i < 60 && postsCounted(b) == 0; i++) {
            Thread.sleep(50);
        }
        assertThat(postsCounted(b)).isEqualTo(1);

        var r = a.call("POST", "/v1/imports/instagram/posts", imported("Sunset in Muharraq", "everyone", "2019-05-01T18:30:00Z", KEY,
                List.of(photo(a, 1))));
        assertThat(r.getStatusCode().value()).isEqualTo(201);
        assertThat(r.getBody()).containsEntry("createdAt", "2019-05-01T18:30:00Z").containsEntry("importedFrom", "instagram")
                .containsEntry("text", "Sunset in Muharraq");

        // My friend sees it, below today's post (it's from 2019), and nothing counted it for their evening note.
        assertThat(b.feedTexts()).containsExactly("Made today", "Sunset in Muharraq");
        Thread.sleep(300);
        assertThat(postsCounted(b)).isEqualTo(1);
    }

    @Test
    void theSameItemIsNeverImportedTwice() throws Exception {
        TestUser a = user("imp_twice");
        String first = (String) a.call("POST", "/v1/imports/instagram/posts", imported("Once", "onlyMe", "2020-01-02T10:00:00Z", KEY,
                List.of(photo(a, 1)))).getBody().get("postId");
        // Run again (a resumed import): the post already there is the answer, and the new uploads are left unattached.
        var again = a.call("POST", "/v1/imports/instagram/posts", imported("Once", "onlyMe", "2020-01-02T10:00:00Z", KEY, List.of(photo(a, 2))));
        assertThat(again.getStatusCode().value()).isEqualTo(200);
        assertThat(again.getBody()).containsEntry("postId", first);
        assertThat(a.get("/v1/users/" + a.userId + "/posts")).hasSize(1);
        // Another person may import an item with the same key: keys are per person.
        TestUser c = user("imp_twice_other");
        assertThat(c.status("POST", "/v1/imports/instagram/posts", imported("Mine", "onlyMe", "2020-01-02T10:00:00Z", KEY, List.of()))).isEqualTo(201);
    }

    @Test
    void anImportHasItsOwnLimits() throws Exception {
        TestUser a = user("imp_limits").app(NEW_APP);
        // Up to 20 photos and videos together, and up to 5,000 characters.
        List<Map<String, Object>> twenty = new ArrayList<>();
        for (int i = 0; i < 18; i++) {
            twenty.add(photo(a, i));
        }
        twenty.add(video(a, 1));
        twenty.add(video(a, 2));
        var r = a.call("POST", "/v1/imports/instagram/posts", imported("x".repeat(5000), "onlyMe", "2021-03-04T05:06:07Z", "b".repeat(64), twenty));
        assertThat(r.getStatusCode().value()).isEqualTo(201);
        assertThat((List<?>) r.getBody().get("media")).hasSize(20);
        assertThat(a.call("POST", "/v1/imports/instagram/posts", imported("x".repeat(5001), "onlyMe", "2021-03-04T05:06:07Z", "c".repeat(64), List.of()))
                .getBody()).containsEntry("error", "invalid_text");
        List<Map<String, Object>> tooMany = new ArrayList<>();
        for (int i = 0; i < 21; i++) {
            tooMany.add(photo(a, 100 + i));
        }
        assertThat(a.status("POST", "/v1/imports/instagram/posts", imported("", "onlyMe", "2021-03-04T05:06:07Z", "d".repeat(64), tooMany))).isEqualTo(400);
        // Not in the future, not before 2004, a known source, a key that looks like one.
        assertThat(a.call("POST", "/v1/imports/instagram/posts", imported("Soon", "onlyMe", "2999-01-01T00:00:00Z", "e".repeat(64), List.of()))
                .getBody()).containsEntry("error", "invalid_date");
        assertThat(a.call("POST", "/v1/imports/instagram/posts", imported("Old", "onlyMe", "2003-12-31T00:00:00Z", "e".repeat(64), List.of()))
                .getBody()).containsEntry("error", "invalid_date");
        assertThat(a.status("POST", "/v1/imports/myspace/posts", imported("Hi", "onlyMe", "2019-01-01T00:00:00Z", "e".repeat(64), List.of()))).isEqualTo(404);
        assertThat(a.status("POST", "/v1/imports/instagram/posts", imported("Hi", "onlyMe", "2019-01-01T00:00:00Z", "not-a-key", List.of()))).isEqualTo(400);
        // A post made by hand keeps 4 photos or 1 video.
        assertThat(a.call("POST", "/v1/posts", Map.of("text", "", "audience", Map.of("kind", "onlyMe"), "media", List.of(photo(a, 200), video(a, 3))))
                .getBody()).containsEntry("error", "too_much_media");
    }

    @Test
    void olderAppsGetWhatTheyCanDraw() throws Exception {
        TestUser a = user("imp_older").app(NEW_APP);
        TestUser b = user("imp_older_friend");
        a.befriend(b);
        List<Map<String, Object>> carousel = new ArrayList<>(List.of(video(a, 1), photo(a, 1), photo(a, 2), photo(a, 3), photo(a, 4), photo(a, 5)));
        assertThat(a.status("POST", "/v1/imports/instagram/posts", imported("Trip", "everyone", "2022-07-01T09:00:00Z", "f".repeat(64), carousel)))
                .isEqualTo(201);
        assertThat(a.status("POST", "/v1/imports/instagram/posts", imported("Clips", "everyone", "2022-06-01T09:00:00Z", "0".repeat(64),
                List.of(video(a, 2), video(a, 3))))).isEqualTo(201);

        // 1.2 and 1.3 (no "albums"): the first 4 photos, never a mix; a carousel of videos only, its first video.
        List<Map<String, Object>> old = b.get("/v1/feed");
        assertThat(media(old.get(0))).extracting(m -> m.get("type")).containsExactly("image", "image", "image", "image");
        assertThat(media(old.get(1))).extracting(m -> m.get("type")).containsExactly("video");
        // 1.4: everything, in order.
        List<Map<String, Object>> now = b.app(NEW_APP).get("/v1/feed");
        assertThat(media(now.get(0))).hasSize(6).first().satisfies(m -> assertThat(m.get("type")).isEqualTo("video"));
        assertThat(media(now.get(1))).hasSize(2);
        // A thread shows the same.
        assertThat(media(b.app(null).call("GET", "/v1/posts/" + now.get(0).get("postId"), null).getBody())).hasSize(4);
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> media(Map<String, Object> post) {
        return (List<Map<String, Object>>) post.get("media");
    }

    @Test
    void everythingFromOneSourceCanBeRemoved() throws Exception {
        TestUser a = user("imp_remove");
        a.post("Made here", "onlyMe", List.of());
        for (int i = 0; i < 3; i++) {
            assertThat(a.status("POST", "/v1/imports/instagram/posts", imported("Old " + i, "onlyMe", "2018-01-0" + (i + 1) + "T00:00:00Z",
                    String.valueOf(i).repeat(64), List.of(photo(a, i))))).isEqualTo(201);
        }
        assertThat(a.get("/v1/imports")).containsExactly(Map.of("source", "instagram", "posts", 3));

        var removed = a.call("DELETE", "/v1/imports/instagram", null);
        assertThat(removed.getStatusCode().value()).isEqualTo(200);
        assertThat(removed.getBody()).containsEntry("removed", 3);
        assertThat(a.feedTexts()).containsExactly("Made here");
        assertThat(a.get("/v1/imports")).isEmpty();
        // Their files go to the sweeper.
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM media_uploads WHERE owner_id = ? AND post_id IS NOT NULL", Integer.class,
                (Object) Ids.bytes(a.userId))).isZero();
        // The same items can be imported again afterwards.
        assertThat(a.status("POST", "/v1/imports/instagram/posts", imported("Old 0", "onlyMe", "2018-01-01T00:00:00Z", "0".repeat(64), List.of())))
                .isEqualTo(201);
    }

    @Test
    void importsFitInTheFreeStorage() {
        TestUser a = user("imp_storage");
        jdbc.update("INSERT INTO media_uploads (object_key, owner_id, size_bytes, mime, created_at, post_id) VALUES (?, ?, ?, 'image/jpeg', '2025-01-01', ?)",
                "9".repeat(64), Ids.bytes(a.userId), 5L * 1024 * 1024 * 1024 - 100, Ids.bytes(java.util.UUID.randomUUID()));
        var full = a.call("POST", "/v1/media/uploads", Map.of("files", List.of(Map.of("size", 200, "mime", "image/jpeg")), "forImport", true));
        assertThat(full.getStatusCode().value()).isEqualTo(413);
        assertThat(full.getBody()).containsEntry("error", "storage_full");
        // Posting by hand isn't limited by it.
        assertThat(a.list("POST", "/v1/media/uploads", Map.of("files", List.of(Map.of("size", 200, "mime", "image/jpeg")))).getStatusCode().value())
                .isEqualTo(200);
    }

    @Test
    void someoneElsesImportIsTheirs() throws Exception {
        TestUser a = user("imp_owner");
        TestUser b = user("imp_stranger");
        assertThat(a.status("POST", "/v1/imports/instagram/posts", imported("Private", "onlyMe", "2019-01-01T00:00:00Z", KEY, List.of(photo(a, 1)))))
                .isEqualTo(201);
        assertThat(b.call("DELETE", "/v1/imports/instagram", null).getBody()).containsEntry("removed", 0);
        assertThat(a.feedTexts()).containsExactly("Private");
        assertThat(b.feedTexts()).isEmpty();
        // An Only me import stays mine; uploads can't be borrowed.
        Map<String, Object> mine = photo(a, 2);
        assertThat(b.call("POST", "/v1/imports/instagram/posts", imported("Hi", "onlyMe", "2019-01-01T00:00:00Z", "1".repeat(64), List.of(mine)))
                .getBody()).containsEntry("error", "unknown_media");
    }
}
