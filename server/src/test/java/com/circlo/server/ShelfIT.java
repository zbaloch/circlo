package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.web.client.RestClient;

/**
 * Shelf (owner decisions 2026-11-30): the books, films, series, albums and games I want to get to, am into now, or have
 * finished. My Shelf is mine; other people see an item only through a post about it that they may see, so circles
 * decide who sees what, as for everything else. Catalogues (Open Library, TMDB, MusicBrainz, IGDB) are served here by
 * a local web server; IGDB has no keys in this test, so games are add-by-name only.
 */
class ShelfIT extends IntegrationTest {

    private static final int FAMILY = 1;
    private static final int WORK = 4;

    private static final HttpServer CATALOGS;
    private static final Map<String, AtomicInteger> HITS = new ConcurrentHashMap<>();

    static {
        try {
            CATALOGS = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
        CATALOGS.createContext("/", ex -> {
            String path = ex.getRequestURI().getPath();
            HITS.computeIfAbsent(path, k -> new AtomicInteger()).incrementAndGet();
            String body = switch (path) {
                case "/search.json" -> """
                        {"docs": [{"key": "/works/OL21745884W", "title": "Project Hail Mary", "author_name": ["Andy Weir"],
                          "first_publish_year": 2021, "cover_i": 11200092}]}""";
                case "/3/search/movie" -> "Bearer test-tmdb-token".equals(ex.getRequestHeaders().getFirst("Authorization"))
                        ? """
                        {"results": [{"id": 687163, "title": "Project Hail Mary", "release_date": "2026-03-20", "poster_path": "/phm.jpg"}]}"""
                        : null;
                case "/3/search/tv" -> """
                        {"results": [{"id": 1399, "name": "Game of Thrones", "first_air_date": "2011-04-17", "poster_path": "/got.jpg"}]}""";
                // Wikidata and Commons share /w/api.php; the action says which.
                case "/w/api.php" -> wikimedia(ex.getRequestURI().getRawQuery());
                case "/ws/2/recording" -> """
                        {"recordings": [{"id": "rec-something", "title": "Something", "first-release-date": "1969-09-26",
                          "artist-credit": [{"name": "The Beatles"}], "releases": [{"release-group": {"id": "rg-abbey"}}]}]}""";
                // Facts (owner 2026-12-02): a film's ratings for every country, a book's readers, Deezer's explicit flag.
                case "/3/movie/687163" -> """
                        {"vote_average": 8.24, "vote_count": 1200, "release_dates": {"results": [
                          {"iso_3166_1": "US", "release_dates": [{"certification": "PG-13", "type": 3}]},
                          {"iso_3166_1": "GB", "release_dates": [{"certification": "12A", "type": 3}]}]}}""";
                case "/works/OL21745884W/ratings.json" -> """
                        {"summary": {"average": 4.38, "count": 310}}""";
                case "/search/album" -> """
                        {"data": [{"title": "Abbey Road", "explicit_lyrics": false, "artist": {"name": "The Beatles"}}]}""";
                case "/search/track" -> """
                        {"data": [{"title": "Something", "explicit_lyrics": true, "artist": {"name": "The Beatles"}}]}""";
                case "/ws/2/release-group" -> """
                        {"release-groups": [{"id": "rg-abbey", "title": "Abbey Road", "first-release-date": "1969-09-26",
                          "artist-credit": [{"name": "The Beatles"}]}]}""";
                default -> null;
            };
            if (body == null) {
                ex.sendResponseHeaders(401, -1);
                ex.close();
                return;
            }
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", "application/json");
            ex.sendResponseHeaders(200, bytes.length);
            ex.getResponseBody().write(bytes);
            ex.close();
        });
        CATALOGS.start();
    }

    @DynamicPropertySource
    static void catalogs(DynamicPropertyRegistry registry) {
        String base = "http://127.0.0.1:" + CATALOGS.getAddress().getPort();
        registry.add("circlo.shelf.open-library-url", () -> base);
        registry.add("circlo.shelf.tmdb-url", () -> base);
        registry.add("circlo.shelf.tmdb-token", () -> "test-tmdb-token");
        registry.add("circlo.shelf.music-brainz-url", () -> base);
        registry.add("circlo.shelf.igdb-client-id", () -> "");
        registry.add("circlo.shelf.wikidata-url", () -> base);
        registry.add("circlo.shelf.commons-url", () -> base);
        registry.add("circlo.shelf.deezer-url", () -> base);
        registry.add("circlo.shelf.igdb-client-secret", () -> "");
    }

    private static String wikimedia(String query) {
        if (query.contains("action=wbsearchentities")) {
            return """
                    {"search": [{"id": "Q1", "label": "Leica M6", "description": "35 mm rangefinder camera"}]}""";
        }
        if (query.contains("action=wbgetentities")) {
            return """
                    {"entities": {"Q1": {"claims": {"P18": [{"mainsnak": {"datavalue": {"value": "Leica M6.jpg"}}}]}}}}""";
        }
        return """
                {"query": {"pages": {"-1": {"title": "File:Leica M6.jpg", "imageinfo": [{"extmetadata": {
                  "Artist": {"value": "Jane Doe"}, "LicenseShortName": {"value": "CC BY 4.0"}}}]}}}}""";
    }

    @AfterAll
    void stopCatalogs() {
        CATALOGS.stop(0);
    }

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private com.circlo.server.media.MediaSweeper sweeper;

    private final java.net.http.HttpClient client = java.net.http.HttpClient.newHttpClient();

    /** Uploads `bytes` as a JPEG through a presigned slot, as the app does; returns the object key. */
    private String uploadPhoto(TestUser u, byte[] bytes) throws Exception {
        var slots = u.list("POST", "/v1/media/uploads", Map.of("files", List.of(Map.of("size", bytes.length, "mime", "image/jpeg"))));
        assertThat(slots.getStatusCode().value()).isEqualTo(200);
        Map<String, Object> slot = slots.getBody().get(0);
        var put = client.send(java.net.http.HttpRequest.newBuilder(java.net.URI.create((String) slot.get("putUrl"))).header("Content-Type", "image/jpeg")
                .PUT(java.net.http.HttpRequest.BodyPublishers.ofByteArray(bytes)).build(), java.net.http.HttpResponse.BodyHandlers.discarding());
        assertThat(put.statusCode()).isEqualTo(200);
        return (String) slot.get("objectKey");
    }

    private byte[] fetch(Object url) throws Exception {
        return client.send(java.net.http.HttpRequest.newBuilder(java.net.URI.create((String) url)).GET().build(),
                java.net.http.HttpResponse.BodyHandlers.ofByteArray()).body();
    }

    // ---------- helpers ----------

    private static Map<String, Object> facts(TestUser u, String query) {
        ResponseEntity<Map<String, Object>> res = u.call("GET", "/v1/shelf/facts?" + query, null);
        assertThat(res.getStatusCode().value()).isEqualTo(200);
        return res.getBody();
    }

    @Test
    void factsSayTheAgeRatingHowLikedAndWhetherExplicit() {
        TestUser me = user("sh_facts");
        // My country's rating when the catalogue has one, else the US one, saying whose.
        assertThat(facts(me, "source=tmdb&sourceId=movie:687163&country=gb")).containsEntry("ageRating", "12A").containsEntry("ratingCountry", "GB")
                .containsEntry("score", Map.of("value", 8.2, "outOf", 10, "votes", 1200, "source", "tmdb"));
        assertThat(facts(me, "source=tmdb&sourceId=movie:687163&country=PK")).containsEntry("ageRating", "PG-13").containsEntry("ratingCountry", "US");
        // TMDB was asked once for every country; my country was never sent to it.
        assertThat(HITS.get("/3/movie/687163").get()).isEqualTo(1);
        assertThat(facts(me, "source=openlibrary&sourceId=OL21745884W"))
                .containsEntry("score", Map.of("value", 4.4, "outOf", 5, "votes", 310, "source", "openlibrary"));
        Map<String, Object> album = facts(me, "source=musicbrainz&sourceId=rg-abbey&title=Abbey Road&byline=The Beatles");
        assertThat(album).containsEntry("explicit", false);
        assertThat(facts(me, "source=musicbrainz&sourceId=recording:rec-something&title=Something&byline=The Beatles"))
                .containsEntry("explicit", true);
        // A catalogue that doesn't answer (none for this series here): nothing, not an error.
        assertThat(facts(me, "source=tmdb&sourceId=tv:1399")).containsEntry("ageRating", null).containsEntry("score", null);
        // Not a Shelf catalogue entry, or not a country.
        assertThat(me.status("GET", "/v1/shelf/facts?source=tmdb&sourceId=person:1", null)).isEqualTo(400);
        assertThat(me.status("GET", "/v1/shelf/facts?source=tmdb&sourceId=movie:687163&country=GBR", null)).isEqualTo(400);
    }

    private static Map<String, Object> body(Object... kv) {
        Map<String, Object> m = new HashMap<>();
        for (int i = 0; i < kv.length; i += 2) {
            m.put((String) kv[i], kv[i + 1]);
        }
        return m;
    }

    /** A call from today's app, which knows Shelf, Things and Dropped (it says so in X-Circlo-Features). */
    private ResponseEntity<Map<String, Object>> newApp(TestUser u, String method, String path, Object body) {
        return appWith("shelf,things,dropped", u, method, path, body);
    }

    /** A call from an app that says it knows `features`. */
    @SuppressWarnings("unchecked")
    private ResponseEntity<Map<String, Object>> appWith(String features, TestUser u, String method, String path, Object body) {
        RestClient.RequestBodySpec spec = http().method(org.springframework.http.HttpMethod.valueOf(method)).uri(path)
                .header("Authorization", "Bearer " + u.accessToken).header("X-Circlo-Features", features);
        if (body != null) {
            spec = spec.contentType(MediaType.APPLICATION_JSON).body(body);
        }
        return (ResponseEntity<Map<String, Object>>) (ResponseEntity<?>) spec.retrieve().onStatus(s -> true, (req, res) -> {}).toEntity(Map.class);
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> search(TestUser u, String kind, String q) {
        ResponseEntity<Map<String, Object>> r = u.call("GET", "/v1/shelf/search?kind=" + kind + "&q=" + q.replace(" ", "+"), null);
        assertThat(r.getStatusCode().value()).as(String.valueOf(r.getBody())).isEqualTo(200);
        return r.getBody();
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> results(Map<String, Object> search) {
        return (List<Map<String, Object>>) search.get("results");
    }

    @SuppressWarnings("unchecked")
    /** A Shelf as today's app (Shelf and Things) sees it. */
    private List<Map<String, Object>> shelf(TestUser viewer, TestUser owner) {
        ResponseEntity<Map<String, Object>> r = newApp(viewer, "GET", "/v1/users/" + owner.userId + "/shelf", null);
        assertThat(r.getStatusCode().value()).isEqualTo(200);
        return (List<Map<String, Object>>) r.getBody().get("items");
    }

    private static Map<String, Object> add(TestUser u, Map<String, Object> item) {
        ResponseEntity<Map<String, Object>> r = u.call("POST", "/v1/shelf", item);
        assertThat(r.getStatusCode().value()).as(String.valueOf(r.getBody())).isIn(200, 201);
        return r.getBody();
    }

    private String postAbout(TestUser u, String text, Map<String, Object> shelf, String audience, List<Integer> circles) {
        ResponseEntity<Map<String, Object>> r = newApp(u, "POST", "/v1/posts",
                body("text", text, "audience", body("kind", audience, "circles", circles), "shelf", shelf));
        assertThat(r.getStatusCode().value()).as(String.valueOf(r.getBody())).isEqualTo(201);
        return (String) r.getBody().get("postId");
    }

    /** The address a signed cover link stands for. */
    private static String coverAddress(Object signedPath) {
        String path = (String) signedPath;
        assertThat(path).startsWith("/v1/reading/image?u=");
        String u = URLDecoder.decode(path.substring(path.indexOf("u=") + 2, path.indexOf('&')), StandardCharsets.UTF_8);
        return new String(Base64.getUrlDecoder().decode(u), StandardCharsets.UTF_8);
    }

    private static final Map<String, Object> HAIL_MARY = body("kind", "book", "source", "openlibrary", "sourceId", "OL21745884W",
            "title", "Project Hail Mary");

    // ---------- search ----------

    @Test
    void searchFindsBooksFilmsSeriesAndAlbumsWithCoversThroughCircloOnly() {
        TestUser me = user("sh_search");

        Map<String, Object> books = search(me, "book", "hail mary");
        assertThat(books.get("searchable")).isEqualTo(true);
        Map<String, Object> book = results(books).get(0);
        assertThat(book).containsEntry("source", "openlibrary").containsEntry("sourceId", "OL21745884W")
                .containsEntry("title", "Project Hail Mary").containsEntry("byline", "Andy Weir").containsEntry("year", 2021);
        // Covers come through Circlo's signed image links, so the catalogue never sees who looks.
        assertThat(coverAddress(book.get("cover"))).isEqualTo("https://covers.openlibrary.org/b/id/11200092-M.jpg");

        Map<String, Object> film = results(search(me, "film", "hail mary")).get(0);
        assertThat(film).containsEntry("sourceId", "movie:687163").containsEntry("year", 2026);
        assertThat(coverAddress(film.get("cover"))).isEqualTo("https://image.tmdb.org/t/p/w342/phm.jpg");
        assertThat(results(search(me, "series", "thrones")).get(0)).containsEntry("sourceId", "tv:1399");
        assertThat(results(search(me, "album", "abbey road")).get(0)).containsEntry("byline", "The Beatles").containsEntry("year", 1969);
        Map<String, Object> song = results(search(me, "song", "something")).get(0);
        assertThat(song).containsEntry("sourceId", "recording:rec-something").containsEntry("title", "Something");
        assertThat(coverAddress(song.get("cover"))).isEqualTo("https://coverartarchive.org/release-group/rg-abbey/front-250");

        // A catalogue without keys means adding by name only.
        assertThat(search(me, "game", "elden ring")).containsEntry("searchable", false);
        assertThat(results(search(me, "game", "elden ring"))).isEmpty();

        // The same search again is answered from Circlo's own memory (shared by everyone), not the catalogue.
        int before = HITS.get("/search.json").get();
        search(user("sh_search_b"), "book", "Hail  Mary ");
        assertThat(HITS.get("/search.json").get()).isEqualTo(before);

        assertThat(me.status("GET", "/v1/shelf/search?kind=podcast&q=abc", null)).isEqualTo(400);
        assertThat(me.status("GET", "/v1/shelf/search?kind=book&q=a", null)).isEqualTo(400);
    }

    @Test
    void thingsComeFromWikidataWithTheirPhotosCredited() {
        TestUser me = user("sh_thing");
        TestUser friend = user("sh_thing_friend");
        me.befriend(friend);
        Map<String, Object> camera = results(search(me, "thing", "leica m6")).get(0);
        assertThat(camera).containsEntry("source", "wikidata").containsEntry("sourceId", "Q1").containsEntry("title", "Leica M6")
                .containsEntry("byline", "35 mm rangefinder camera").containsEntry("coverCredit", "Photo: Jane Doe, CC BY 4.0 (Wikimedia Commons)");
        assertThat(coverAddress(camera.get("cover"))).isEqualTo("https://commons.wikimedia.org/wiki/Special:FilePath/Leica_M6.jpg?width=400");

        // Want, Have, Had: added as Have, then posted about as Had; the photo's credit goes wherever the photo does.
        Map<String, Object> item = add(me, body("kind", "thing", "state", "now", "source", "wikidata", "sourceId", "Q1", "title", "Leica M6"));
        assertThat(item).containsEntry("coverCredit", "Photo: Jane Doe, CC BY 4.0 (Wikimedia Commons)");
        assertThat(shelf(friend, me).get(0)).containsEntry("coverCredit", "Photo: Jane Doe, CC BY 4.0 (Wikimedia Commons)");
        String post = postAbout(me, "", body("itemId", item.get("itemId"), "state", "finished"), "everyone", List.of());
        @SuppressWarnings("unchecked")
        Map<String, Object> card = (Map<String, Object>) newApp(friend, "GET", "/v1/posts/" + post, null).getBody().get("shelf");
        assertThat(card).containsEntry("kind", "thing").containsEntry("state", "finished")
                .containsEntry("coverCredit", "Photo: Jane Doe, CC BY 4.0 (Wikimedia Commons)");
        assertThat(me.call("GET", "/v1/posts/" + post, null).getBody().get("text")).isEqualTo("Had: Leica M6, 35 mm rangefinder camera");

        // A thing typed by name has no photo and no credit.
        assertThat(add(me, body("kind", "thing", "state", "want", "title", "A red bicycle"))).containsEntry("coverCredit", null);
    }

    @Test
    void somethingWithoutACoverCanHaveMyOwnPhoto() throws Exception {
        TestUser me = user("sh_photo");
        TestUser friend = user("sh_photo_friend");
        TestUser other = user("sh_photo_other");
        me.befriend(friend);
        byte[] first = "first photo".getBytes();
        String firstKey = uploadPhoto(me, first);

        // Added by name with my own photo: I see it, my connections see it, and a post keeps it.
        Map<String, Object> watch = add(me, body("kind", "thing", "state", "now", "title", "Grandad's watch", "photoKey", firstKey));
        assertThat(watch).containsEntry("ownPhoto", true);
        assertThat(fetch(watch.get("cover"))).isEqualTo(first);
        assertThat(fetch(shelf(friend, me).get(0).get("cover"))).isEqualTo(first);
        String item = (String) watch.get("itemId");
        String post = postAbout(me, "", body("itemId", item, "state", "now"), "everyone", List.of());

        // Changed, then removed; the post keeps the photo it was posted with.
        byte[] second = "second photo".getBytes();
        String secondKey = uploadPhoto(me, second);
        Map<String, Object> changed = me.call("PATCH", "/v1/shelf/" + item, body("photoKey", secondKey)).getBody();
        assertThat(fetch(changed.get("cover"))).isEqualTo(second);
        Map<String, Object> removed = me.call("PATCH", "/v1/shelf/" + item, body("removePhoto", true)).getBody();
        assertThat(removed).containsEntry("cover", null).containsEntry("ownPhoto", false);
        @SuppressWarnings("unchecked")
        Map<String, Object> card = (Map<String, Object>) newApp(friend, "GET", "/v1/posts/" + post, null).getBody().get("shelf");
        assertThat(fetch(card.get("cover"))).isEqualTo(first);

        // Someone else's upload can't be used, and something with a catalogue cover keeps it.
        String theirs = uploadPhoto(other, "theirs".getBytes());
        assertThat(me.status("PATCH", "/v1/shelf/" + item, body("photoKey", theirs))).isEqualTo(400);
        search(me, "book", "hail mary");
        Map<String, Object> book = add(me, body("kind", "book", "state", "now", "source", "openlibrary", "sourceId", "OL21745884W",
                "title", "Project Hail Mary"));
        assertThat(me.status("PATCH", "/v1/shelf/" + book.get("itemId"), body("photoKey", uploadPhoto(me, "x".getBytes())))).isEqualTo(400);

        // The sweeper keeps a photo a post still uses and lets go of one nothing uses.
        jdbc.update("UPDATE media_uploads SET created_at = ? WHERE object_key IN (?, ?)", java.sql.Timestamp.from(java.time.Instant.EPOCH),
                firstKey, secondKey);
        sweeper.sweep();
        assertThat(jdbc.queryForList("SELECT object_key FROM media_uploads WHERE object_key IN (?, ?)", String.class, firstKey, secondKey))
                .containsExactly(firstKey);
    }

    @Test
    void appsFromBeforeThingsAreNeverSentOne() {
        // An iPhone build that knew Shelf but not Things crashed on a Thing (owner, 2026-12-01).
        TestUser me = user("sh_older");
        TestUser friend = user("sh_older_friend");
        me.befriend(friend);
        newApp(me, "POST", "/v1/shelf", body("kind", "book", "state", "now", "title", "Dune"));
        newApp(me, "POST", "/v1/shelf", body("kind", "thing", "state", "now", "title", "Leica M6"));
        String post = postAbout(me, "Love it", body("kind", "thing", "state", "now", "title", "Leica M6"), "everyone", List.of());

        @SuppressWarnings("unchecked")
        java.util.function.Function<ResponseEntity<Map<String, Object>>, List<Object>> titles =
                r -> ((List<Map<String, Object>>) r.getBody().get("items")).stream().map(i -> i.get("title")).toList();
        assertThat(titles.apply(appWith("shelf", me, "GET", "/v1/users/" + me.userId + "/shelf", null))).containsExactly("Dune");
        assertThat(titles.apply(appWith("shelf", friend, "GET", "/v1/users/" + me.userId + "/shelf", null))).containsExactly("Dune");
        assertThat(titles.apply(newApp(friend, "GET", "/v1/users/" + me.userId + "/shelf", null))).containsExactlyInAnyOrder("Dune", "Leica M6");

        // The post comes as words, with no card the older app couldn't draw.
        Map<String, Object> older = appWith("shelf", friend, "GET", "/v1/posts/" + post, null).getBody();
        assertThat(older).containsEntry("shelf", null).containsEntry("text", "Have: Leica M6\n\nLove it");
        assertThat(newApp(friend, "GET", "/v1/posts/" + post, null).getBody()).containsEntry("text", "Love it");
    }

    @Test
    void droppedIsAStateAndSongsAreAlwaysHeard() {
        // Owner 2026-12-01: Want to read, Reading, Read and Dropped (and the same for the other kinds); songs just heard.
        TestUser me = user("sh_dropped");
        TestUser friend = user("sh_dropped_friend");
        me.befriend(friend);
        Map<String, Object> dune = add(me, body("kind", "book", "state", "dropped", "title", "Dune"));
        assertThat(dune).containsEntry("state", "dropped");
        add(me, body("kind", "book", "state", "now", "title", "Emma"));
        Map<String, Object> song = add(me, body("kind", "song", "state", "want", "title", "Something", "byline", "The Beatles"));
        assertThat(song).containsEntry("state", "finished");
        assertThat(me.call("PATCH", "/v1/shelf/" + song.get("itemId"), body("state", "now")).getBody()).containsEntry("state", "finished");
        assertThat(me.status("POST", "/v1/shelf", body("kind", "thing", "state", "dropped", "title", "Old bike"))).isEqualTo(400);
        assertThat(me.call("PATCH", "/v1/shelf/" + dune.get("itemId"), body("state", "want")).getBody()).containsEntry("state", "want");
        me.call("PATCH", "/v1/shelf/" + dune.get("itemId"), body("state", "dropped"));
        String post = postAbout(me, "Gave up", body("itemId", dune.get("itemId"), "state", "dropped"), "everyone", List.of());

        // Today's app sees it; an app from before Dropped never gets one, and reads the post as words.
        assertThat(shelf(friend, me)).extracting(i -> i.get("title")).containsExactlyInAnyOrder("Dune", "Emma", "Something");
        @SuppressWarnings("unchecked")
        java.util.function.Function<ResponseEntity<Map<String, Object>>, List<Object>> titles =
                r -> ((List<Map<String, Object>>) r.getBody().get("items")).stream().map(i -> i.get("title")).toList();
        assertThat(titles.apply(appWith("shelf,things", friend, "GET", "/v1/users/" + me.userId + "/shelf", null)))
                .containsExactlyInAnyOrder("Emma", "Something");
        assertThat(titles.apply(appWith("shelf,things", me, "GET", "/v1/users/" + me.userId + "/shelf", null)))
                .containsExactlyInAnyOrder("Emma", "Something");
        assertThat(appWith("shelf,things", friend, "GET", "/v1/posts/" + post, null).getBody()).containsEntry("shelf", null)
                .containsEntry("text", "Dropped: Dune\n\nGave up");
        @SuppressWarnings("unchecked")
        Map<String, Object> card = (Map<String, Object>) newApp(friend, "GET", "/v1/posts/" + post, null).getBody().get("shelf");
        assertThat(card).containsEntry("state", "dropped");
    }

    @Test
    void iCanAddSomethingFromAConnectionsShelfToMine() {
        TestUser me = user("sh_copy");
        TestUser friend = user("sh_copy_friend");
        TestUser stranger = user("sh_copy_stranger");
        me.befriend(friend);
        search(me, "film", "hail mary");
        add(me, body("kind", "film", "state", "finished", "source", "tmdb", "sourceId", "movie:687163", "title", "Project Hail Mary"));
        add(me, body("kind", "book", "state", "now", "title", "Grandma's Recipes", "byline", "Grandma"));
        Map<String, Object> secret = add(me, body("kind", "game", "state", "want", "title", "Secret", "onlyMe", true));

        // What my friend sees of my film: enough to add it to theirs.
        Map<String, Object> film = shelf(friend, me).stream().filter(i -> "film".equals(i.get("kind"))).findFirst().orElseThrow();
        assertThat(film).containsEntry("source", "tmdb").containsEntry("sourceId", "movie:687163").containsKey("itemId");

        // Their copy is theirs (as Want to), with my item's cover; the catalogue isn't asked again.
        Map<String, Object> copied = add(friend, body("kind", "film", "state", "want", "copyOf", film.get("itemId")));
        assertThat(copied).containsEntry("title", "Project Hail Mary").containsEntry("state", "want").containsEntry("source", "tmdb")
                .containsEntry("sourceId", "movie:687163").containsEntry("onlyMe", false);
        assertThat(copied.get("itemId")).isNotEqualTo(film.get("itemId"));
        assertThat(coverAddress(copied.get("cover"))).isEqualTo("https://image.tmdb.org/t/p/w342/phm.jpg");
        // Adding it again moves theirs rather than adding a second.
        add(friend, body("kind", "film", "state", "now", "copyOf", film.get("itemId")));
        assertThat(shelf(friend, friend)).hasSize(1);
        assertThat(shelf(friend, friend).get(0)).containsEntry("state", "now");

        // Something I typed copies too.
        Map<String, Object> book = shelf(friend, me).stream().filter(i -> "book".equals(i.get("kind"))).findFirst().orElseThrow();
        assertThat(add(friend, body("kind", "book", "state", "want", "copyOf", book.get("itemId"), "onlyMe", true)))
                .containsEntry("title", "Grandma's Recipes").containsEntry("byline", "Grandma").containsEntry("onlyMe", true);

        // Not what I keep to myself, and nothing for someone I'm not connected with.
        assertThat(friend.status("POST", "/v1/shelf", body("kind", "game", "state", "want", "copyOf", secret.get("itemId")))).isEqualTo(404);
        assertThat(stranger.status("POST", "/v1/shelf", body("kind", "film", "state", "want", "copyOf", film.get("itemId")))).isEqualTo(404);
        assertThat(shelf(me, me)).hasSize(3);
    }

    // ---------- my Shelf ----------

    @Test
    void iAddThingsBySearchOrByNameAndMoveThemBetweenStates() {
        TestUser me = user("sh_add");
        search(me, "book", "hail mary");

        Map<String, Object> book = add(me, body("kind", "book", "state", "want", "source", "openlibrary", "sourceId", "OL21745884W",
                "title", "ignored when Circlo found it"));
        assertThat(book).containsEntry("title", "Project Hail Mary").containsEntry("byline", "Andy Weir").containsEntry("state", "want")
                .containsEntry("source", "openlibrary").containsEntry("sourceId", "OL21745884W");
        assertThat(coverAddress(book.get("cover"))).endsWith("11200092-M.jpg");
        Map<String, Object> typed = add(me, body("kind", "film", "state", "finished", "title", "  A Film Nobody Lists ", "year", 1999));
        assertThat(typed).containsEntry("title", "A Film Nobody Lists").containsEntry("year", 1999).containsEntry("cover", null);

        // Adding the same book again moves it rather than adding a second one.
        add(me, body("kind", "book", "state", "now", "source", "openlibrary", "sourceId", "OL21745884W", "title", "Project Hail Mary"));
        assertThat(shelf(me, me)).hasSize(2);
        assertThat(shelf(me, me).stream().filter(i -> "book".equals(i.get("kind"))).findFirst().orElseThrow())
                .containsEntry("state", "now").containsEntry("postId", null);

        String film = (String) typed.get("itemId");
        assertThat(me.call("PATCH", "/v1/shelf/" + film, body("state", "want")).getBody()).containsEntry("state", "want");

        // Someone else's item doesn't exist for me.
        TestUser other = user("sh_add_other");
        assertThat(other.status("PATCH", "/v1/shelf/" + film, body("state", "now"))).isEqualTo(404);
        assertThat(other.status("DELETE", "/v1/shelf/" + film, null)).isEqualTo(404);

        assertThat(me.status("POST", "/v1/shelf", body("kind", "book", "state", "now"))).isEqualTo(400); // no title
        assertThat(me.status("POST", "/v1/shelf", body("kind", "book", "state", "later", "title", "X"))).isEqualTo(400);
        assertThat(me.status("POST", "/v1/shelf", body("kind", "book", "state", "now", "source", "tmdb", "sourceId", "movie:1",
                "title", "Wrong kind"))).isEqualTo(400);

        assertThat(me.status("DELETE", "/v1/shelf/" + film, null)).isEqualTo(200);
        assertThat(shelf(me, me)).extracting(i -> i.get("kind")).containsExactly("book");
    }

    @Test
    void anythingOnMyShelfCanBeRemoved() throws Exception {
        // Owner 2026-12-02: "there is an error when trying to remove a thing from the shelf".
        TestUser me = user("sh_remove");
        TestUser friend = user("sh_remove_friend");
        me.befriend(friend, List.of(FAMILY), List.of());
        Map<String, Object> watch = add(me, body("kind", "thing", "state", "now", "title", "Grandad's watch", "photoKey",
                uploadPhoto(me, "watch".getBytes())));
        String post = postAbout(me, "", body("itemId", watch.get("itemId"), "state", "now"), "everyone", List.of());
        Map<String, Object> inCircle = add(me, body("kind", "book", "state", "want", "title", "Cookbook",
                "audience", body("kind", "circle", "circle", FAMILY)));
        Map<String, Object> secret = add(me, body("kind", "song", "state", "finished", "title", "Hum", "onlyMe", true));
        Map<String, Object> theirs = add(friend, body("kind", "game", "state", "now", "title", "Chess"));
        Map<String, Object> copied = add(me, body("kind", "game", "state", "want", "copyOf", theirs.get("itemId")));

        for (Map<String, Object> item : List.of(watch, inCircle, secret, copied)) {
            ResponseEntity<Map<String, Object>> r = newApp(me, "DELETE", "/v1/shelf/" + item.get("itemId"), null);
            assertThat(r.getStatusCode().value()).as(item.get("kind") + ": " + r.getBody()).isEqualTo(200);
        }
        assertThat(shelf(me, me)).isEmpty();
        // The post stays, with the photo it was posted with; the friend's own item is untouched.
        assertThat(newApp(friend, "GET", "/v1/posts/" + post, null).getStatusCode().value()).isEqualTo(200);
        assertThat(shelf(friend, friend)).hasSize(1);
    }

    // ---------- posts ----------

    @Test
    void postingAboutSomethingPutsItOnMyShelfOrMovesIt() {
        TestUser me = user("sh_post");
        search(me, "book", "hail mary");
        String first = postAbout(me, "", body("kind", "book", "state", "now", "source", "openlibrary", "sourceId", "OL21745884W",
                "title", "Project Hail Mary"), "onlyMe", List.of());

        Map<String, Object> view = newApp(me, "GET", "/v1/posts/" + first, null).getBody();
        assertThat(view.get("text")).isEqualTo("");
        @SuppressWarnings("unchecked")
        Map<String, Object> card = (Map<String, Object>) view.get("shelf");
        assertThat(card).containsEntry("kind", "book").containsEntry("state", "now").containsEntry("title", "Project Hail Mary")
                .containsEntry("byline", "Andy Weir");
        assertThat(coverAddress(card.get("cover"))).endsWith("11200092-M.jpg");

        List<Map<String, Object>> mine = shelf(me, me);
        assertThat(mine).hasSize(1);
        assertThat(mine.get(0)).containsEntry("state", "now").containsEntry("postId", first);

        // "Finished" through a post about the same item moves it; the earlier post keeps saying "Reading".
        String item = (String) mine.get(0).get("itemId");
        String second = postAbout(me, "Loved it", body("itemId", item, "state", "finished"), "onlyMe", List.of());
        assertThat(shelf(me, me).get(0)).containsEntry("state", "finished").containsEntry("postId", second);
        @SuppressWarnings("unchecked")
        Map<String, Object> earlier = (Map<String, Object>) newApp(me, "GET", "/v1/posts/" + first, null).getBody().get("shelf");
        assertThat(earlier).containsEntry("state", "now");

        // A post about a typed title works too, and a text-less post needs a Shelf item.
        postAbout(me, "", body("kind", "game", "state", "want", "title", "Elden Ring"), "onlyMe", List.of());
        assertThat(shelf(me, me)).hasSize(2);
        assertThat(newApp(me, "POST", "/v1/posts", body("text", "", "audience", body("kind", "onlyMe", "circles", List.of())))
                .getStatusCode().value()).isEqualTo(400);

        // Someone else's item can't be posted about.
        TestUser other = user("sh_post_other");
        assertThat(newApp(other, "POST", "/v1/posts", body("text", "", "audience", body("kind", "onlyMe", "circles", List.of()),
                "shelf", body("itemId", item, "state", "now"))).getStatusCode().value()).isEqualTo(400);
    }

    @Test
    void olderAppsReadTheShelfLineInThePostText() {
        TestUser me = user("sh_old");
        search(me, "book", "hail mary");
        String bare = postAbout(me, "", HAIL_MARY_NOW(), "onlyMe", List.of());
        String said = postAbout(me, "Can't put it down", body("kind", "album", "state", "finished", "title", "Abbey Road",
                "byline", "The Beatles"), "onlyMe", List.of());

        // An app that doesn't send X-Circlo-Features: shelf never shows an empty post.
        assertThat(me.call("GET", "/v1/posts/" + bare, null).getBody().get("text")).isEqualTo("Reading: Project Hail Mary, Andy Weir");
        assertThat(me.call("GET", "/v1/posts/" + said, null).getBody().get("text"))
                .isEqualTo("Listened: Abbey Road, The Beatles\n\nCan't put it down");
        assertThat(newApp(me, "GET", "/v1/posts/" + said, null).getBody().get("text")).isEqualTo("Can't put it down");
    }

    private static Map<String, Object> HAIL_MARY_NOW() {
        Map<String, Object> m = new HashMap<>(HAIL_MARY);
        m.put("state", "now");
        return m;
    }

    // ---------- who sees what ----------

    @Test
    void iCanShowAnItemToOneCircleOnly() {
        // Owner 2026-12-01: like posts, but simpler: everyone (my connections), one circle, or only me.
        TestUser me = user("sh_circle");
        TestUser family = user("sh_circle_family");
        TestUser work = user("sh_circle_work");
        me.befriend(family, List.of(FAMILY), List.of());
        me.befriend(work, List.of(WORK), List.of());

        Map<String, Object> book = add(me, body("kind", "book", "state", "now", "title", "Our Family Cookbook",
                "audience", body("kind", "circle", "circle", FAMILY)));
        assertThat(book).containsEntry("onlyMe", false).containsEntry("audience", body("kind", "circle", "circle", FAMILY));
        add(me, body("kind", "game", "state", "want", "title", "Elden Ring"));
        assertThat(shelf(me, me).stream().filter(i -> "game".equals(i.get("kind"))).findFirst().orElseThrow())
                .containsEntry("audience", body("kind", "everyone", "circle", null));

        // Only the circle's people see it, and nobody learns which circle (or that there is one).
        assertThat(shelf(family, me)).extracting(i -> i.get("title")).containsExactlyInAnyOrder("Our Family Cookbook", "Elden Ring");
        assertThat(shelf(family, me)).allSatisfy(i -> assertThat(i).doesNotContainKeys("audience", "onlyMe", "circle"));
        assertThat(shelf(work, me)).extracting(i -> i.get("title")).containsExactly("Elden Ring");
        // Not by id either.
        assertThat(work.status("POST", "/v1/shelf", body("kind", "book", "state", "want", "copyOf", book.get("itemId")))).isEqualTo(404);
        assertThat(family.status("POST", "/v1/shelf", body("kind", "book", "state", "want", "copyOf", book.get("itemId")))).isEqualTo(201);

        // As the circle is now: moving someone in or out changes what they see.
        me.call("PUT", "/v1/friends/" + work.userId + "/circles", body("circles", List.of(WORK, FAMILY)));
        assertThat(shelf(work, me)).hasSize(2);
        me.call("PUT", "/v1/friends/" + work.userId + "/circles", body("circles", List.of(WORK)));
        assertThat(shelf(work, me)).hasSize(1);

        // Changed later: to everyone, to only me, to a circle; a circle that isn't mine is refused.
        String id = (String) book.get("itemId");
        assertThat(me.call("PATCH", "/v1/shelf/" + id, body("audience", body("kind", "everyone"))).getBody())
                .containsEntry("audience", body("kind", "everyone", "circle", null));
        assertThat(shelf(work, me)).hasSize(2);
        assertThat(me.call("PATCH", "/v1/shelf/" + id, body("audience", body("kind", "onlyMe"))).getBody()).containsEntry("onlyMe", true);
        assertThat(shelf(family, me)).hasSize(1);
        assertThat(me.status("PATCH", "/v1/shelf/" + id, body("audience", body("kind", "circle", "circle", 99)))).isEqualTo(400);
        assertThat(me.status("PATCH", "/v1/shelf/" + id, body("audience", body("kind", "circle")))).isEqualTo(400);
        me.call("PATCH", "/v1/shelf/" + id, body("audience", body("kind", "circle", "circle", FAMILY)));
        assertThat(shelf(family, me)).hasSize(2);

        // Deleting the circle keeps its items to me, never shows them more widely.
        assertThat(me.status("DELETE", "/v1/circles/" + FAMILY, null)).isEqualTo(200);
        assertThat(shelf(family, me)).extracting(i -> i.get("title")).containsExactly("Elden Ring");
        assertThat(shelf(me, me).stream().filter(i -> "book".equals(i.get("kind"))).findFirst().orElseThrow())
                .containsEntry("onlyMe", true).containsEntry("audience", body("kind", "onlyMe", "circle", null));
    }

    @Test
    void somethingNewFromAPostGetsThePostsAudience() {
        TestUser me = user("sh_post_aud");
        TestUser family = user("sh_post_aud_family");
        TestUser work = user("sh_post_aud_work");
        me.befriend(family, List.of(FAMILY), List.of());
        me.befriend(work, List.of(WORK), List.of());
        postAbout(me, "", body("kind", "book", "state", "now", "title", "One Circle"), "circles", List.of(FAMILY));
        postAbout(me, "", body("kind", "book", "state", "now", "title", "Two Circles"), "circles", List.of(FAMILY, WORK));
        postAbout(me, "", body("kind", "book", "state", "now", "title", "Everyone"), "everyone", List.of());
        // One circle: that circle. Several: kept to me (an item has one circle at most, and is never shown more widely).
        assertThat(shelf(family, me)).extracting(i -> i.get("title")).containsExactlyInAnyOrder("One Circle", "Everyone");
        assertThat(shelf(work, me)).extracting(i -> i.get("title")).containsExactly("Everyone");
        assertThat(shelf(me, me).stream().filter(i -> "Two Circles".equals(i.get("title"))).findFirst().orElseThrow()).containsEntry("onlyMe", true);
        // An item already there keeps its own.
        String everyone = (String) shelf(me, me).stream().filter(i -> "Everyone".equals(i.get("title"))).findFirst().orElseThrow().get("itemId");
        postAbout(me, "", body("itemId", everyone, "state", "finished"), "circles", List.of(FAMILY));
        assertThat(shelf(work, me)).extracting(i -> i.get("title")).containsExactly("Everyone");
    }

    @Test
    void myConnectionsSeeMyShelfExceptWhatIKeepToMyself() {
        TestUser me = user("sh_vis");
        TestUser family = user("sh_vis_family");
        TestUser work = user("sh_vis_work");
        TestUser stranger = user("sh_vis_stranger");
        me.befriend(family, List.of(FAMILY), List.of());
        me.befriend(work, List.of(WORK), List.of());
        search(me, "book", "hail mary");

        // Owner decision 2026-12-01: what I add is seen by all my connections, unless I keep it to myself.
        Map<String, Object> game = add(me, body("kind", "game", "state", "want", "title", "Elden Ring"));
        assertThat(game).containsEntry("onlyMe", false);
        add(me, body("kind", "film", "state", "now", "title", "Secret Film", "onlyMe", true));
        assertThat(shelf(family, me)).extracting(i -> i.get("title")).containsExactly("Elden Ring");
        // Connections get the item's id and catalogue entry (to add it to their own Shelf), never whether I keep things to myself.
        assertThat(shelf(family, me).get(0)).containsEntry("state", "want").containsEntry("postId", null).containsKey("itemId")
                .doesNotContainKey("onlyMe");
        assertThat(shelf(work, me)).extracting(i -> i.get("title")).containsExactly("Elden Ring");
        assertThat(shelf(stranger, me)).isEmpty();

        // Posts about an item still go to their own audience; the Shelf links each viewer to the newest one they may see.
        String everyone = postAbout(me, "", HAIL_MARY_NOW(), "everyone", List.of());
        String item = (String) shelf(me, me).stream().filter(i -> "book".equals(i.get("kind"))).findFirst().orElseThrow().get("itemId");
        String familyPost = postAbout(me, "", body("itemId", item, "state", "finished"), "circles", List.of(FAMILY));
        Map<String, Object> familySees = shelf(family, me).stream().filter(i -> "book".equals(i.get("kind"))).findFirst().orElseThrow();
        assertThat(familySees).containsEntry("state", "finished").containsEntry("postId", familyPost);
        Map<String, Object> workSees = shelf(work, me).stream().filter(i -> "book".equals(i.get("kind"))).findFirst().orElseThrow();
        assertThat(workSees).containsEntry("state", "finished").containsEntry("postId", everyone);

        // Kept to myself later: off my connections' view of my Shelf; the posts are untouched.
        assertThat(me.call("PATCH", "/v1/shelf/" + item, body("onlyMe", true)).getBody()).containsEntry("onlyMe", true)
                .containsEntry("state", "finished");
        assertThat(shelf(work, me)).extracting(i -> i.get("title")).containsExactly("Elden Ring");
        @SuppressWarnings("unchecked")
        Map<String, Object> kept = (Map<String, Object>) newApp(family, "GET", "/v1/posts/" + familyPost, null).getBody().get("shelf");
        assertThat(kept).containsEntry("title", "Project Hail Mary").containsEntry("state", "finished");
        assertThat(me.call("PATCH", "/v1/shelf/" + item, body("onlyMe", false)).getBody()).containsEntry("onlyMe", false);
        assertThat(shelf(work, me)).hasSize(2);
        assertThat(me.status("PATCH", "/v1/shelf/" + item, body())).isEqualTo(400);

        // Something first added by a post for Only me stays mine.
        postAbout(me, "", body("kind", "film", "state", "finished", "title", "Private Film"), "onlyMe", List.of());
        assertThat(shelf(family, me)).extracting(i -> i.get("title")).doesNotContain("Private Film");

        // Unfriended: nothing.
        assertThat(me.status("DELETE", "/v1/friends/" + work.userId, null)).isEqualTo(200);
        assertThat(shelf(work, me)).isEmpty();

        // Removed from my Shelf: gone for everyone; the posts stay.
        assertThat(me.status("DELETE", "/v1/shelf/" + item, null)).isEqualTo(200);
        assertThat(shelf(family, me)).extracting(i -> i.get("title")).containsExactly("Elden Ring");
    }

    // ---------- export and deletion ----------

    @Test
    void myShelfIsInMyExportAndGoesWithMyAccount() {
        TestUser me = user("sh_export");
        add(me, body("kind", "game", "state", "want", "title", "Elden Ring"));
        postAbout(me, "Watching this", body("kind", "series", "state", "now", "title", "Slow Horses"), "onlyMe", List.of());

        Map<String, Object> export = me.call("GET", "/v1/me/export", null).getBody();
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> items = (List<Map<String, Object>>) export.get("shelf");
        assertThat(items).extracting(i -> i.get("title")).containsExactlyInAnyOrder("Elden Ring", "Slow Horses");
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> posts = (List<Map<String, Object>>) export.get("posts");
        @SuppressWarnings("unchecked")
        Map<String, Object> postShelf = (Map<String, Object>) posts.get(0).get("shelf");
        assertThat(postShelf).containsEntry("title", "Slow Horses").containsEntry("state", "now");
        assertThat(items).allSatisfy(i -> assertThat(i).containsKey("onlyMe"));

        assertThat(me.status("DELETE", "/v1/account", body("password", TestUser.PASSWORD))).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM shelf_items WHERE user_id = ?", Integer.class,
                (Object) com.circlo.server.web.Ids.bytes(me.userId))).isZero();
    }

    // ---------- limits ----------

    @Test
    void titlesAndYearsAreChecked() {
        TestUser me = user("sh_limits");
        assertThat(me.status("POST", "/v1/shelf", body("kind", "book", "state", "now", "title", "x".repeat(301)))).isEqualTo(400);
        assertThat(me.status("POST", "/v1/shelf", body("kind", "book", "state", "now", "title", "   "))).isEqualTo(400);
        assertThat(me.status("POST", "/v1/shelf", body("kind", "book", "state", "now", "title", "Ok", "year", 99999))).isEqualTo(400);
        List<String> ids = new ArrayList<>();
        ids.add((String) add(me, body("kind", "book", "state", "now", "title", "Ok", "year", 2020)).get("itemId"));
        assertThat(ids).doesNotContainNull();
    }

    // ---------- editing what I typed (owner 2026-12-08) ----------

    @Test
    void iEditTheDetailsOfSomethingITypedButNotACatalogueEntry() {
        TestUser me = user("sh_edit");
        TestUser friend = user("sh_edit_friend");
        me.befriend(friend);
        String typed = (String) add(me, body("kind", "book", "state", "now", "title", "Dun", "byline", "Frank Herbrt")).get("itemId");
        String postId = postAbout(me, "finally", body("itemId", typed, "state", "now"), "everyone", List.of());

        ResponseEntity<Map<String, Object>> r = me.call("PUT", "/v1/shelf/" + typed + "/details",
                body("title", "  Dune ", "byline", "Frank Herbert", "year", 1965));
        assertThat(r.getStatusCode().value()).as(String.valueOf(r.getBody())).isEqualTo(200);
        assertThat(r.getBody()).containsEntry("title", "Dune").containsEntry("byline", "Frank Herbert").containsEntry("year", 1965)
                .containsEntry("state", "now");
        assertThat(shelf(friend, me)).extracting(i -> i.get("title")).containsExactly("Dune");
        // A post about it keeps what it said when it was posted.
        assertThat(((Map<?, ?>) newApp(friend, "GET", "/v1/posts/" + postId, null).getBody().get("shelf")).get("title")).isEqualTo("Dun");
        // The byline and year can be cleared; the title can't.
        assertThat(me.call("PUT", "/v1/shelf/" + typed + "/details", body("title", "Dune")).getBody())
                .containsEntry("byline", null).containsEntry("year", null);
        assertThat(me.call("PUT", "/v1/shelf/" + typed + "/details", body("title", " ")).getBody()).containsEntry("error", "invalid_title");

        // Another typed book of mine already has that title: say so rather than have two.
        String other = (String) add(me, body("kind", "book", "state", "want", "title", "Children of Dune")).get("itemId");
        assertThat(me.call("PUT", "/v1/shelf/" + other + "/details", body("title", "dune")).getBody()).containsEntry("error", "already_on_shelf");

        // A catalogue entry's details are the catalogue's.
        String fromCatalogue = (String) add(me, new java.util.HashMap<>(Map.of("kind", "book", "state", "want", "source", "openlibrary",
                "sourceId", "OL21745884W", "title", "Project Hail Mary"))).get("itemId");
        assertThat(me.call("PUT", "/v1/shelf/" + fromCatalogue + "/details", body("title", "Mine now")).getBody())
                .containsEntry("error", "from_catalogue");
        // Only mine.
        assertThat(friend.status("PUT", "/v1/shelf/" + typed + "/details", body("title", "Hacked"))).isEqualTo(404);
    }
}
