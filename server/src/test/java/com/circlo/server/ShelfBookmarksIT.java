package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.RestClient;

/**
 * Bookmarks on the Shelf (owner 2026-12-09): links I want to remember, saved with the page's title, description and
 * picture (fetched by Circlo, the picture handed out as a signed Circlo link), tagged so I can make lists, and seen by
 * everyone (my connections), one circle or only me, as Things are. The address isn't shown in the app, but people who
 * may see a bookmark get it, so a tap opens the page. Tags are mine only. Apps that don't say "bookmarks" never get one.
 */
class ShelfBookmarksIT extends IntegrationTest {

    private static final int FAMILY = 1;
    private static final int WORK = 4;
    private static final HttpServer SITE;
    private static final AtomicInteger PAGE_HITS = new AtomicInteger();

    static {
        try {
            SITE = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
        SITE.createContext("/", ex -> {
            String path = ex.getRequestURI().getPath();
            String html = switch (path) {
                case "/tweak" -> {
                    PAGE_HITS.incrementAndGet();
                    yield """
                            <!doctype html><html><head>
                            <title>tweakcn — Theme Generator for shadcn/ui</title>
                            <meta property="og:title" content="tweakcn — Theme Editor">
                            <meta property="og:description" content="Customize shadcn/ui themes visually.">
                            <meta property="og:image" content="/og.png">
                            </head><body>secret body text</body></html>""";
                }
                case "/plain" -> "<html><head><title>  Just a\n title </title><meta name=\"description\" content=\"A plain page\"></head></html>";
                default -> null;
            };
            if (html == null) {
                ex.sendResponseHeaders(404, -1);
                ex.close();
                return;
            }
            byte[] bytes = html.getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", "text/html; charset=utf-8");
            ex.sendResponseHeaders(200, bytes.length);
            ex.getResponseBody().write(bytes);
            ex.close();
        });
        SITE.start();
    }

    @AfterAll
    void stopSite() {
        SITE.stop(0);
    }

    private static String site(String path) {
        return "http://127.0.0.1:" + SITE.getAddress().getPort() + path;
    }

    private static Map<String, Object> body(Object... kv) {
        Map<String, Object> m = new HashMap<>();
        for (int i = 0; i < kv.length; i += 2) {
            m.put((String) kv[i], kv[i + 1]);
        }
        return m;
    }

    /** A call from an app that knows bookmarks. */
    private ResponseEntity<Map<String, Object>> app(TestUser u, String method, String path, Object body) {
        return appWith("shelf,things,dropped,bookmarks", u, method, path, body);
    }

    @SuppressWarnings("unchecked")
    private ResponseEntity<Map<String, Object>> appWith(String features, TestUser u, String method, String path, Object body) {
        RestClient.RequestBodySpec spec = http().method(org.springframework.http.HttpMethod.valueOf(method)).uri(path)
                .header("Authorization", "Bearer " + u.accessToken).header("X-Circlo-Features", features);
        if (body != null) {
            spec = spec.contentType(MediaType.APPLICATION_JSON).body(body);
        }
        return (ResponseEntity<Map<String, Object>>) (ResponseEntity<?>) spec.retrieve().onStatus(s -> true, (req, res) -> {}).toEntity(Map.class);
    }

    private Map<String, Object> save(TestUser u, Map<String, Object> bookmark) {
        Map<String, Object> b = new HashMap<>(bookmark);
        b.put("kind", "bookmark");
        b.put("state", "finished");
        ResponseEntity<Map<String, Object>> r = app(u, "POST", "/v1/shelf", b);
        assertThat(r.getStatusCode().value()).as(String.valueOf(r.getBody())).isEqualTo(201);
        return r.getBody();
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> shelf(String features, TestUser viewer, TestUser owner) {
        ResponseEntity<Map<String, Object>> r = appWith(features, viewer, "GET", "/v1/users/" + owner.userId + "/shelf", null);
        assertThat(r.getStatusCode().value()).isEqualTo(200);
        return (List<Map<String, Object>>) r.getBody().get("items");
    }

    private List<Map<String, Object>> shelf(TestUser viewer, TestUser owner) {
        return shelf("shelf,things,dropped,bookmarks", viewer, owner);
    }

    @Test
    void aLinkIsPreviewedWithItsTitleDescriptionAndPicture() {
        TestUser me = user("bm_preview");
        ResponseEntity<Map<String, Object>> r = app(me, "GET", "/v1/shelf/bookmarks/preview?url=" + site("/tweak"), null);
        assertThat(r.getStatusCode().value()).isEqualTo(200);
        assertThat(r.getBody()).containsEntry("title", "tweakcn — Theme Editor").containsEntry("description", "Customize shadcn/ui themes visually.")
                .containsEntry("found", true);
        // The picture is a signed Circlo link, so the site never sees who looks; nothing else from the page comes back.
        assertThat((String) r.getBody().get("image")).startsWith("/v1/reading/image?");
        assertThat(r.getBody().toString()).doesNotContain("secret body text");

        // A page without Open Graph tags: its <title> and description.
        assertThat(app(me, "GET", "/v1/shelf/bookmarks/preview?url=" + site("/plain"), null).getBody())
                .containsEntry("title", "Just a title").containsEntry("description", "A plain page").containsEntry("image", null);
        // A page that can't be read is still saved, named after its site.
        assertThat(app(me, "GET", "/v1/shelf/bookmarks/preview?url=" + site("/gone"), null).getBody())
                .containsEntry("title", "127.0.0.1").containsEntry("found", false);
        // Not a web address.
        assertThat(app(me, "GET", "/v1/shelf/bookmarks/preview?url=javascript:alert(1)", null).getStatusCode().value()).isEqualTo(400);
        assertThat(app(me, "GET", "/v1/shelf/bookmarks/preview?url=file:///etc/passwd", null).getStatusCode().value()).isEqualTo(400);
    }

    @Test
    @SuppressWarnings("unchecked")
    void aBookmarkIsSavedWithItsPreviewAndMyTags() {
        TestUser me = user("bm_save");
        app(me, "GET", "/v1/shelf/bookmarks/preview?url=" + site("/tweak"), null);
        int hits = PAGE_HITS.get();
        Map<String, Object> saved = save(me, body("url", site("/tweak"), "title", "tweakcn", "tags", List.of("UI/UX", " design ", "#Tools", "ui/ux")));
        // Saving used the preview just made: the page wasn't read again.
        assertThat(PAGE_HITS.get()).isEqualTo(hits);
        assertThat(saved).containsEntry("kind", "bookmark").containsEntry("title", "tweakcn").containsEntry("url", site("/tweak"))
                .containsEntry("description", "Customize shadcn/ui themes visually.").containsEntry("audience", body("kind", "everyone", "circle", null));
        assertThat((String) saved.get("cover")).startsWith("/v1/reading/image?");
        // Tags: trimmed, without a leading #, the same tag once whatever its case, in the order given.
        assertThat((List<String>) saved.get("tags")).containsExactly("UI/UX", "design", "Tools");

        // Saving the same link again changes the bookmark already there instead of adding another.
        Map<String, Object> again = save(me, body("url", site("/tweak"), "tags", List.of("UI/UX")));
        assertThat(again).containsEntry("itemId", saved.get("itemId")).containsEntry("title", "tweakcn");
        assertThat((List<String>) again.get("tags")).containsExactly("UI/UX");
        assertThat(shelf(me, me)).hasSize(1);

        // Tags are changed on their own, or cleared.
        String id = (String) saved.get("itemId");
        assertThat((List<String>) app(me, "PATCH", "/v1/shelf/" + id, body("tags", List.of("Inspiration", "UI/UX"))).getBody().get("tags"))
                .containsExactly("Inspiration", "UI/UX");
        assertThat((List<String>) app(me, "PATCH", "/v1/shelf/" + id, body("tags", List.of())).getBody().get("tags")).isEmpty();
        // Too long, or too many.
        assertThat(app(me, "PATCH", "/v1/shelf/" + id, body("tags", List.of("x".repeat(41)))).getStatusCode().value()).isEqualTo(400);
        assertThat(app(me, "PATCH", "/v1/shelf/" + id, body("tags", java.util.stream.IntStream.range(0, 21).mapToObj(i -> "t" + i).toList()))
                .getStatusCode().value()).isEqualTo(400);

        // Its title can be changed; two bookmarks may share a title.
        assertThat(app(me, "PUT", "/v1/shelf/" + id + "/details", body("title", "Theme editor")).getBody()).containsEntry("title", "Theme editor");
        save(me, body("url", site("/plain"), "title", "Theme editor"));
        assertThat(shelf(me, me)).hasSize(2);

        // A bookmark without a title takes the page's; a link that isn't one is refused.
        TestUser other = user("bm_save_other");
        assertThat(save(other, body("url", site("/plain")))).containsEntry("title", "Just a title");
        assertThat(app(other, "POST", "/v1/shelf", body("kind", "bookmark", "state", "finished", "url", "ftp://example.com/x"))
                .getStatusCode().value()).isEqualTo(400);
        assertThat(app(other, "POST", "/v1/shelf", body("kind", "bookmark", "state", "finished")).getStatusCode().value()).isEqualTo(400);

        // It goes in my export, tags and all.
        Map<String, Object> export = app(me, "GET", "/v1/me/export", null).getBody();
        assertThat(export.toString()).contains(site("/tweak"), "Theme editor");
    }

    @Test
    void connectionsSeeABookmarkAsIChoseButNeverMyTags() {
        TestUser me = user("bm_aud");
        TestUser family = user("bm_aud_family");
        TestUser work = user("bm_aud_work");
        TestUser stranger = user("bm_aud_stranger");
        me.befriend(family, List.of(FAMILY), List.of());
        me.befriend(work, List.of(WORK), List.of());
        save(me, body("url", site("/tweak"), "tags", List.of("UI/UX")));
        save(me, body("url", site("/plain"), "title", "For the family", "audience", body("kind", "circle", "circle", FAMILY)));
        save(me, body("url", "https://example.com/mine", "title", "Just mine", "audience", body("kind", "onlyMe")));

        // They get the address (a tap opens it) and the preview; never my tags or who else sees it.
        List<Map<String, Object>> theirs = shelf(family, me);
        assertThat(theirs).extracting(i -> i.get("title")).containsExactlyInAnyOrder("tweakcn — Theme Editor", "For the family");
        assertThat(theirs).allSatisfy(i -> assertThat(i).doesNotContainKeys("tags", "audience", "onlyMe"));
        assertThat(theirs.stream().filter(i -> "For the family".equals(i.get("title"))).findFirst().orElseThrow())
                .containsEntry("url", site("/plain")).containsEntry("description", "A plain page");
        assertThat(shelf(work, me)).extracting(i -> i.get("title")).containsExactly("tweakcn — Theme Editor");
        assertThat(shelf(stranger, me)).isEmpty();

        // Apps that don't know bookmarks never get one, from anyone's Shelf, mine too.
        assertThat(shelf("shelf,things,dropped", family, me)).isEmpty();
        assertThat(shelf("shelf,things,dropped", me, me)).isEmpty();
    }

    @Test
    void aBookmarkCantBePostedAboutOrCopied() {
        TestUser me = user("bm_post");
        TestUser friend = user("bm_post_friend");
        me.befriend(friend);
        Map<String, Object> saved = save(me, body("url", site("/tweak")));
        assertThat(app(me, "POST", "/v1/posts", body("text", "look", "audience", body("kind", "everyone", "circles", List.of()),
                "shelf", body("itemId", saved.get("itemId"), "state", "finished"))).getStatusCode().value()).isEqualTo(400);
        assertThat(app(me, "POST", "/v1/posts", body("text", "look", "audience", body("kind", "everyone", "circles", List.of()),
                "shelf", body("kind", "bookmark", "state", "finished", "title", "x"))).getStatusCode().value()).isEqualTo(400);
        assertThat(app(friend, "POST", "/v1/shelf", body("kind", "bookmark", "state", "finished", "copyOf", saved.get("itemId")))
                .getStatusCode().value()).isEqualTo(404);
    }

    @Test
    void iPinBookmarksToTheTopAndOnlyISeeIt() {
        TestUser me = user("bm_pin");
        TestUser friend = user("bm_pin_friend");
        me.befriend(friend);
        String first = (String) save(me, body("url", site("/tweak"))).get("itemId");
        String second = (String) save(me, body("url", site("/plain"))).get("itemId");
        assertThat(app(me, "GET", "/v1/users/" + me.userId + "/shelf", null).getBody().toString()).contains("pinnedAt=null");

        // Pinning says when, so the newest pin goes first; it isn't a change for the Shelf's order.
        Map<String, Object> pinned = app(me, "PATCH", "/v1/shelf/" + first, body("pinned", true)).getBody();
        assertThat(pinned.get("pinnedAt")).isNotNull();
        assertThat(pinned.get("updatedAt")).isEqualTo(shelf(me, me).stream().filter(i -> first.equals(i.get("itemId"))).findFirst().orElseThrow().get("updatedAt"));
        assertThat(shelf(me, me)).extracting(i -> i.get("itemId")).containsExactly(second, first);
        // Pinning it again keeps when it was pinned; other changes keep the pin.
        assertThat(app(me, "PATCH", "/v1/shelf/" + first, body("pinned", true)).getBody()).containsEntry("pinnedAt", pinned.get("pinnedAt"));
        assertThat(app(me, "PATCH", "/v1/shelf/" + first, body("tags", List.of("UI/UX"))).getBody()).containsEntry("pinnedAt", pinned.get("pinnedAt"));
        assertThat(save(me, body("url", site("/tweak")))).containsEntry("pinnedAt", pinned.get("pinnedAt"));

        // My connections never learn what I pinned.
        assertThat(shelf(friend, me)).hasSize(2).allSatisfy(i -> assertThat(i).doesNotContainKey("pinnedAt"));
        assertThat(app(friend, "PATCH", "/v1/shelf/" + first, body("pinned", false)).getStatusCode().value()).isEqualTo(404);

        // It goes in my export; unpinning empties it.
        assertThat(app(me, "GET", "/v1/me/export", null).getBody().toString()).contains("pinnedAt=" + pinned.get("pinnedAt"));
        assertThat(app(me, "PATCH", "/v1/shelf/" + first, body("pinned", false)).getBody()).containsEntry("pinnedAt", null);

        // Only bookmarks are pinned.
        String book = (String) app(me, "POST", "/v1/shelf", body("kind", "book", "state", "want", "title", "A typed book")).getBody().get("itemId");
        assertThat(app(me, "PATCH", "/v1/shelf/" + book, body("pinned", true)).getBody()).containsEntry("error", "not_pinnable");
    }
}
