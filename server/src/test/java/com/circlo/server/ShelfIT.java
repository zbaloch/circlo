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
 * decide who sees what, as for everything else. Catalogues (Open Library, Wikidata, TVmaze, Commons; free for any use
 * since 2026-12-12) are served here by a local web server.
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
                // Series (owner 2026-12-12): TVmaze's search, one show, and its IMDb lookup (answered with a redirect).
                case "/search/shows" -> """
                        [{"score": 0.9, "show": {"id": 82, "name": "Game of Thrones", "premiered": "2011-04-17", "network": {"name": "HBO"},
                          "image": {"medium": "https://static.tvmaze.com/uploads/images/medium_portrait/498/1245274.jpg"}}}]""";
                case "/shows/82" -> """
                        {"id": 82, "name": "Game of Thrones", "premiered": "2011-04-17", "network": {"name": "HBO"},
                         "image": {"medium": "https://static.tvmaze.com/uploads/images/medium_portrait/498/1245274.jpg"},
                         "rating": {"average": 8.9}, "externals": {"imdb": "tt0944947"}}""";
                case "/lookup/shows" -> {
                    ex.getResponseHeaders().set("Location", "http://127.0.0.1:" + CATALOGS.getAddress().getPort() + "/shows/82");
                    ex.sendResponseHeaders(301, -1);
                    ex.close();
                    yield "";
                }
                // Wikidata and Commons share /w/api.php; the action says which.
                case "/w/api.php" -> wikimedia(ex.getRequestURI().getRawQuery());
                // Films, games and music (owner 2026-12-12): the Wikidata Query Service, for details, facts and where
                // old catalogues' entries went.
                case "/sparql" -> sparql(URLDecoder.decode(ex.getRequestURI().getRawQuery(), StandardCharsets.UTF_8));
                // Facts (owner 2026-12-02): a book's readers.
                case "/works/OL21745884W/ratings.json" -> """
                        {"summary": {"average": 4.38, "count": 310}}""";
                default -> null;
            };
            if (body != null && body.isEmpty()) {
                return; // answered above
            }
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
        registry.add("circlo.shelf.tvmaze-url", () -> base);
        registry.add("circlo.shelf.wikidata-url", () -> base);
        registry.add("circlo.shelf.wikidata-query-url", () -> base);
        registry.add("circlo.shelf.commons-url", () -> base);
    }

    private static String wikimedia(String raw) {
        String query = raw.toLowerCase(java.util.Locale.ROOT);
        if (query.contains("action=wbsearchentities") && query.contains("search=hail")) {
            return """
                    {"search": [{"id": "Q100", "label": "Project Hail Mary", "description": "2026 film directed by Phil Lord and Christopher Miller"},
                      {"id": "Q101", "label": "Project Hail Mary", "description": "2021 novel by Andy Weir"}]}""";
        }
        if (query.contains("action=wbsearchentities") && query.contains("search=slow")) { // the Query Service won't answer about Q999
            return """
                    {"search": [{"id": "Q999", "label": "Slow Film", "description": "1999 film directed by Jane Roe"}]}""";
        }
        if (query.contains("action=wbsearchentities") && query.contains("search=elden")) {
            return """
                    {"search": [{"id": "Q200", "label": "Elden Ring", "description": "2022 video game developed by FromSoftware"},
                      {"id": "Q201", "label": "Elden Ring", "description": "video game franchise"}]}""";
        }
        if (query.contains("action=wbsearchentities") && (query.contains("search=abbey") || query.contains("search=something"))) {
            return """
                    {"search": [{"id": "Q300", "label": "Abbey Road", "description": "1969 studio album by the Beatles"},
                      {"id": "Q301", "label": "Something", "description": "1969 single by the Beatles"}]}""";
        }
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

    /** What the Wikidata Query Service answers each of Circlo's questions with. */
    private static String sparql(String query) {
        if (query.contains("wd:Q999")) {
            return null; // down
        }
        if (query.contains("BIND(\"tmdb:movie\" AS ?kind)")) { // where old catalogues' entries went
            return """
                    {"results": {"bindings": [
                      {"kind": {"value": "tmdb:movie"}, "old": {"value": "687163"}, "item": {"value": "http://www.wikidata.org/entity/Q100"}},
                      {"kind": {"value": "tmdb:tv"}, "old": {"value": "1399"}, "item": {"value": "http://www.wikidata.org/entity/Q23572"},
                       "tvmaze": {"value": "82"}, "imdb": {"value": "tt0944947"}},
                      {"kind": {"value": "tmdb:tv"}, "old": {"value": "1400"}, "item": {"value": "http://www.wikidata.org/entity/Q23573"},
                       "imdb": {"value": "tt0944947"}},
                      {"kind": {"value": "musicbrainz"}, "old": {"value": "9162580e-5df4-32de-80cc-f45a8d8a9b1d"},
                       "item": {"value": "http://www.wikidata.org/entity/Q300"}}]}}""";
        }
        if (query.contains("?byName")) { // details: a film, a game, an album and a single
            return """
                    {"results": {"bindings": [
                      {"item": {"value": "http://www.wikidata.org/entity/Q100"}, "mark": {"value": "687163"}, "date": {"value": "2026-03-20T00:00:00Z"},
                       "by": {"value": "http://www.wikidata.org/entity/Q7"}, "byName": {"value": "Phil Lord", "xml:lang": "en"},
                       "label": {"value": "Project Hail Mary", "xml:lang": "en"}},
                      {"item": {"value": "http://www.wikidata.org/entity/Q100"}, "by": {"value": "http://www.wikidata.org/entity/Q8"},
                       "byName": {"value": "Christopher Miller", "xml:lang": "en"}},
                      {"item": {"value": "http://www.wikidata.org/entity/Q200"}, "date": {"value": "2022-02-25T00:00:00Z"},
                       "by": {"value": "http://www.wikidata.org/entity/Q9"}, "byName": {"value": "FromSoftware", "xml:lang": "en"},
                       "label": {"value": "Elden Ring", "xml:lang": "en"}},
                      {"item": {"value": "http://www.wikidata.org/entity/Q201"}, "label": {"value": "Elden Ring", "xml:lang": "en"}},
                      {"item": {"value": "http://www.wikidata.org/entity/Q300"}, "mark": {"value": "9162580e-5df4-32de-80cc-f45a8d8a9b1d"},
                       "date": {"value": "1969-09-26T00:00:00Z"}, "by": {"value": "http://www.wikidata.org/entity/Q1299"},
                       "byName": {"value": "The Beatles", "xml:lang": "en"}, "label": {"value": "Abbey Road", "xml:lang": "en"}},
                      {"item": {"value": "http://www.wikidata.org/entity/Q301"}, "date": {"value": "1969-10-06T00:00:00Z"},
                       "by": {"value": "http://www.wikidata.org/entity/Q1299"}, "byName": {"value": "The Beatles", "xml:lang": "en"},
                       "label": {"value": "Something", "xml:lang": "en"}}]}}""";
        }
        if (query.contains("wd:Q200")) { // the game's ratings and scores
            return """
                    {"results": {"bindings": [
                      {"country": {"value": "US"}, "rating": {"value": "Mature 17+", "xml:lang": "en"}},
                      {"country": {"value": "DE"}, "rating": {"value": "USK 16", "xml:lang": "en"}},
                      {"score": {"value": "96/100"}, "by": {"value": "http://www.wikidata.org/entity/Q150248"}, "n": {"value": "93"}}]}}""";
        }
        if (query.contains("wd:Q100")) { // the film's ratings and scores
            return """
                    {"results": {"bindings": [
                      {"country": {"value": "US"}, "rating": {"value": "PG-13", "xml:lang": "en"}},
                      {"country": {"value": "GB"}, "rating": {"value": "12A certificate", "xml:lang": "en"}},
                      {"score": {"value": "8.2/10"}, "by": {"value": "http://www.wikidata.org/entity/Q37312"}, "n": {"value": "1200"}},
                      {"score": {"value": "95%"}, "by": {"value": "http://www.wikidata.org/entity/Q105584"}, "n": {"value": "200"}}]}}""";
        }
        if (query.contains("\"tt0944947\"")) { // the series': Rotten Tomatoes only
            return """
                    {"results": {"bindings": [
                      {"score": {"value": "89%"}, "by": {"value": "http://www.wikidata.org/entity/Q105584"}, "n": {"value": "100"}}]}}""";
        }
        return """
                {"results": {"bindings": []}}""";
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
    void factsSayTheAgeRatingAndHowLiked() {
        TestUser me = user("sh_facts");
        // My country's rating when the catalogue has one, else the US one, saying whose; IMDb's and Rotten Tomatoes'
        // scores from Wikidata (owner 2026-12-12), in `scores`, so apps from before never take them for a book's.
        int asked = HITS.getOrDefault("/sparql", new AtomicInteger()).get();
        assertThat(facts(me, "source=wikidata&sourceId=film:Q100&country=gb")).containsEntry("ageRating", "12A").containsEntry("ratingCountry", "GB")
                .containsEntry("score", null).containsEntry("scores", List.of(Map.of("value", 8.2, "outOf", 10, "votes", 1200, "source", "imdb"),
                        Map.of("value", 95.0, "outOf", 100, "votes", 200, "source", "rottentomatoes")));
        assertThat(facts(me, "source=wikidata&sourceId=film:Q100&country=PK")).containsEntry("ageRating", "PG-13").containsEntry("ratingCountry", "US");
        // Wikidata was asked once for every country; my country was never sent to it.
        assertThat(HITS.get("/sparql").get()).isEqualTo(asked + 1);
        // A series: TVmaze gives its IMDb id, Wikidata its Rotten Tomatoes score; with no IMDb score there, TVmaze's own.
        assertThat(facts(me, "source=tvmaze&sourceId=82&country=US")).containsEntry("ageRating", null)
                .containsEntry("scores", List.of(Map.of("value", 89.0, "outOf", 100, "votes", 100, "source", "rottentomatoes"),
                        Map.of("value", 8.9, "outOf", 10, "votes", 0, "source", "tvmaze")));
        assertThat(facts(me, "source=openlibrary&sourceId=OL21745884W"))
                .containsEntry("score", Map.of("value", 4.4, "outOf", 5, "votes", 310, "source", "openlibrary"));
        // A game: ESRB, PEGI or USK and Metacritic's critics, from Wikidata.
        assertThat(facts(me, "source=wikidata&sourceId=game:Q200&country=DE")).containsEntry("ageRating", "USK 16").containsEntry("ratingCountry", "DE")
                .containsEntry("scores", List.of(Map.of("value", 96.0, "outOf", 100, "votes", 93, "source", "metacritic")));
        // Music has none (Deezer's explicit flag went with it, 2026-12-12).
        assertThat(facts(me, "source=wikidata&sourceId=album:Q300")).containsEntry("ageRating", null).containsEntry("explicit", null)
                .containsEntry("scores", List.of());
        // A catalogue that doesn't answer (TVmaze has no show 83 here): nothing, not an error.
        assertThat(facts(me, "source=tvmaze&sourceId=83")).containsEntry("ageRating", null).containsEntry("scores", List.of());
        // Not a Shelf catalogue entry (MusicBrainz's and TMDB's series no longer are), or not a country.
        assertThat(me.status("GET", "/v1/shelf/facts?source=tvmaze&sourceId=tv:82", null)).isEqualTo(400);
        assertThat(me.status("GET", "/v1/shelf/facts?source=tmdb&sourceId=tv:1399", null)).isEqualTo(400);
        // A TMDB film or IGDB game is one, but without their keys (as here) nothing is known about it.
        assertThat(facts(me, "source=tmdb&sourceId=movie:687163")).containsEntry("ageRating", null).containsEntry("score", null);
        assertThat(facts(me, "source=igdb&sourceId=1331")).containsEntry("ageRating", null);
        assertThat(me.status("GET", "/v1/shelf/facts?source=musicbrainz&sourceId=9162580e-5df4-32de-80cc-f45a8d8a9b1d", null)).isEqualTo(400);
        assertThat(me.status("GET", "/v1/shelf/facts?source=wikidata&sourceId=film:Q100&country=GBR", null)).isEqualTo(400);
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
    void searchFindsEveryKindWithCoversThroughCircloOnly() {
        TestUser me = user("sh_search");

        Map<String, Object> books = search(me, "book", "hail mary");
        assertThat(books.get("searchable")).isEqualTo(true);
        Map<String, Object> book = results(books).get(0);
        assertThat(book).containsEntry("source", "openlibrary").containsEntry("sourceId", "OL21745884W")
                .containsEntry("title", "Project Hail Mary").containsEntry("byline", "Andy Weir").containsEntry("year", 2021);
        // Covers come through Circlo's signed image links, so the catalogue never sees who looks.
        assertThat(coverAddress(book.get("cover"))).isEqualTo("https://covers.openlibrary.org/b/id/11200092-M.jpg");

        // Films from Wikidata: only what its description calls a film (not the novel), by its directors; no free poster
        // here, so no cover. Series from TVmaze, with who shows it and its poster.
        List<Map<String, Object>> films = results(search(me, "film", "hail mary"));
        assertThat(films).hasSize(1);
        assertThat(films.get(0)).containsEntry("source", "wikidata").containsEntry("sourceId", "film:Q100").containsEntry("year", 2026)
                .containsEntry("byline", "Christopher Miller, Phil Lord").containsEntry("cover", null);
        Map<String, Object> series = results(search(me, "series", "thrones")).get(0);
        assertThat(series).containsEntry("source", "tvmaze").containsEntry("sourceId", "82").containsEntry("byline", "HBO").containsEntry("year", 2011);
        assertThat(coverAddress(series.get("cover"))).isEqualTo("https://static.tvmaze.com/uploads/images/medium_portrait/498/1245274.jpg");
        // Games, albums and songs from Wikidata too (owner 2026-12-12), by developer and performer. Their covers aren't
        // free to show, so none.
        List<Map<String, Object>> games = results(search(me, "game", "elden ring"));
        assertThat(games).hasSize(1);
        assertThat(games.get(0)).containsEntry("source", "wikidata").containsEntry("sourceId", "game:Q200").containsEntry("title", "Elden Ring")
                .containsEntry("byline", "FromSoftware").containsEntry("year", 2022).containsEntry("cover", null);
        List<Map<String, Object>> albums = results(search(me, "album", "abbey road"));
        assertThat(albums).extracting(a -> a.get("sourceId")).containsExactly("album:Q300");
        assertThat(albums.get(0)).containsEntry("byline", "The Beatles").containsEntry("year", 1969).containsEntry("cover", null);
        List<Map<String, Object>> songs = results(search(me, "song", "something"));
        assertThat(songs).extracting(a -> a.get("sourceId")).containsExactly("song:Q301");
        assertThat(songs.get(0)).containsEntry("title", "Something").containsEntry("byline", "The Beatles");

        // The Query Service down (as it often is): what the label search said, not kept, so the next search asks again.
        int asked = HITS.get("/sparql").get();
        List<Map<String, Object>> slow = results(search(me, "film", "slow film"));
        assertThat(slow).hasSize(1);
        assertThat(slow.get(0)).containsEntry("sourceId", "film:Q999").containsEntry("title", "Slow Film").containsEntry("byline", "Jane Roe")
                .containsEntry("year", 1999).containsEntry("cover", null);
        search(me, "film", "slow film");
        assertThat(HITS.get("/sparql").get()).isEqualTo(asked + 2);

        // The same search again is answered from Circlo's own memory (shared by everyone), not the catalogue.
        int before = HITS.get("/search.json").get();
        search(user("sh_search_b"), "book", "Hail  Mary ");
        assertThat(HITS.get("/search.json").get()).isEqualTo(before);

        assertThat(me.status("GET", "/v1/shelf/search?kind=podcast&q=abc", null)).isEqualTo(400);
        assertThat(me.status("GET", "/v1/shelf/search?kind=book&q=a", null)).isEqualTo(400);
    }

    @Autowired
    private com.circlo.server.shelf.ShelfCatalogMove catalogMove;

    /** Makes a typed item into what a search of an old catalogue added before 2026-12-12. */
    private void wasFrom(String source, Object itemId, String sourceId, String cover) {
        jdbc.update("UPDATE shelf_items SET source = ?, source_id = ?, cover_url = ? WHERE id = ?", source, sourceId, cover,
                com.circlo.server.web.Ids.bytes(java.util.UUID.fromString((String) itemId)));
    }

    private void wasFromTmdb(Object itemId, String sourceId, String cover) {
        wasFrom("tmdb", itemId, sourceId, cover);
    }

    @Test
    void entriesFromTmdbIgdbAndMusicBrainzMoveToTheFreeCatalogues() {
        TestUser me = user("sh_tmdb");
        TestUser friend = user("sh_tmdb_friend");
        me.befriend(friend);
        Map<String, Object> film = add(me, body("kind", "film", "state", "finished", "title", "Project Hail Mary"));
        wasFromTmdb(film.get("itemId"), "movie:687163", "https://image.tmdb.org/t/p/w342/phm.jpg");
        Map<String, Object> series = add(me, body("kind", "series", "state", "now", "title", "Game of Thrones"));
        wasFromTmdb(series.get("itemId"), "tv:1399", "https://image.tmdb.org/t/p/w342/got.jpg");
        Map<String, Object> unknown = add(me, body("kind", "film", "state", "want", "title", "A Film Nobody Else Has", "year", 1999));
        wasFromTmdb(unknown.get("itemId"), "movie:999", "https://image.tmdb.org/t/p/w342/x.jpg");
        // A series Wikidata knows only by its IMDb id: TVmaze finds it from that.
        Map<String, Object> theirs = add(friend, body("kind", "series", "state", "want", "title", "Game of Thrones"));
        wasFromTmdb(theirs.get("itemId"), "tv:1400", "https://image.tmdb.org/t/p/w342/got.jpg");
        // Games and songs are found again by title, year and byline; albums by their MusicBrainz id, else by title.
        Map<String, Object> game = add(me, body("kind", "game", "state", "now", "title", "Elden Ring", "byline", "FromSoftware", "year", 2022));
        wasFrom("igdb", game.get("itemId"), "119133", "https://images.igdb.com/igdb/image/upload/t_cover_big/co4jni.jpg");
        Map<String, Object> album = add(me, body("kind", "album", "state", "finished", "title", "Abbey Road", "byline", "The Beatles"));
        wasFrom("musicbrainz", album.get("itemId"), "9162580e-5df4-32de-80cc-f45a8d8a9b1d",
                "https://coverartarchive.org/release-group/9162580e-5df4-32de-80cc-f45a8d8a9b1d/front-250");
        Map<String, Object> song = add(me, body("kind", "song", "state", "finished", "title", "Something", "byline", "The Beatles", "year", 1969));
        wasFrom("musicbrainz", song.get("itemId"), "recording:0b0c0d0e-0000-4000-8000-000000000001", null);
        // The same title by someone else isn't taken for it.
        Map<String, Object> cover = add(friend, body("kind", "song", "state", "finished", "title", "Something", "byline", "Shirley Bassey"));
        wasFrom("musicbrainz", cover.get("itemId"), "recording:0b0c0d0e-0000-4000-8000-000000000002", null);
        Map<String, Object> demo = add(me, body("kind", "album", "state", "want", "title", "Basement Demos", "byline", "Nobody"));
        wasFrom("musicbrainz", demo.get("itemId"), "0b0c0d0e-0000-4000-8000-000000000003", "https://coverartarchive.org/release-group/x/front-250");
        String filmPost = postAbout(me, "Loved it", body("itemId", film.get("itemId"), "state", "finished"), "everyone", List.of());
        String seriesPost = postAbout(me, "", body("itemId", series.get("itemId"), "state", "now"), "everyone", List.of());
        jdbc.update("UPDATE post_shelf SET cover_url = 'https://image.tmdb.org/t/p/w342/old.jpg' WHERE post_id IN (?, ?)",
                com.circlo.server.web.Ids.bytes(java.util.UUID.fromString(filmPost)), com.circlo.server.web.Ids.bytes(java.util.UUID.fromString(seriesPost)));

        String albumPost = postAbout(me, "", body("itemId", album.get("itemId"), "state", "finished"), "everyone", List.of());
        jdbc.update("UPDATE post_shelf SET cover_url = 'https://coverartarchive.org/release-group/x/front-250' WHERE post_id = ?",
                com.circlo.server.web.Ids.bytes(java.util.UUID.fromString(albumPost)));

        assertThat(catalogMove.moveAll()).isPositive();

        Map<String, Map<String, Object>> mine = new HashMap<>();
        shelf(me, me).forEach(i -> mine.put((String) i.get("itemId"), i));
        assertThat(mine.get(film.get("itemId"))).containsEntry("source", "wikidata").containsEntry("sourceId", "film:Q100")
                .containsEntry("title", "Project Hail Mary").containsEntry("byline", "Christopher Miller, Phil Lord").containsEntry("year", 2026)
                .containsEntry("cover", null).containsEntry("state", "finished");
        assertThat(mine.get(series.get("itemId"))).containsEntry("source", "tvmaze").containsEntry("sourceId", "82").containsEntry("byline", "HBO");
        assertThat(coverAddress(mine.get(series.get("itemId")).get("cover")))
                .isEqualTo("https://static.tvmaze.com/uploads/images/medium_portrait/498/1245274.jpg");
        // Not on the free catalogues: kept as typed (so its details can be edited), without TMDB's poster.
        assertThat(mine.get(unknown.get("itemId"))).containsEntry("source", null).containsEntry("sourceId", null)
                .containsEntry("title", "A Film Nobody Else Has").containsEntry("year", 1999).containsEntry("cover", null);
        assertThat(mine.get(game.get("itemId"))).containsEntry("source", "wikidata").containsEntry("sourceId", "game:Q200")
                .containsEntry("byline", "FromSoftware").containsEntry("cover", null).containsEntry("state", "now");
        assertThat(mine.get(album.get("itemId"))).containsEntry("sourceId", "album:Q300").containsEntry("year", 1969).containsEntry("cover", null);
        assertThat(mine.get(song.get("itemId"))).containsEntry("sourceId", "song:Q301").containsEntry("title", "Something");
        assertThat(mine.get(demo.get("itemId"))).containsEntry("source", null).containsEntry("title", "Basement Demos").containsEntry("cover", null);
        Map<String, Map<String, Object>> theirShelf = new HashMap<>();
        shelf(friend, friend).forEach(i -> theirShelf.put((String) i.get("itemId"), i));
        assertThat(theirShelf.get(theirs.get("itemId"))).containsEntry("source", "tvmaze").containsEntry("sourceId", "82");
        assertThat(theirShelf.get(cover.get("itemId"))).containsEntry("source", null).containsEntry("byline", "Shirley Bassey");

        // Posts show the new cover, or none: never TMDB's.
        @SuppressWarnings("unchecked")
        Map<String, Object> filmCard = (Map<String, Object>) newApp(friend, "GET", "/v1/posts/" + filmPost, null).getBody().get("shelf");
        assertThat(filmCard).containsEntry("cover", null);
        @SuppressWarnings("unchecked")
        Map<String, Object> seriesCard = (Map<String, Object>) newApp(friend, "GET", "/v1/posts/" + seriesPost, null).getBody().get("shelf");
        assertThat(coverAddress(seriesCard.get("cover"))).isEqualTo("https://static.tvmaze.com/uploads/images/medium_portrait/498/1245274.jpg");
        @SuppressWarnings("unchecked")
        Map<String, Object> albumCard = (Map<String, Object>) newApp(friend, "GET", "/v1/posts/" + albumPost, null).getBody().get("shelf");
        assertThat(albumCard).containsEntry("cover", null);
        assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM shelf_items WHERE source IN ('tmdb', 'igdb', 'musicbrainz') OR cover_url LIKE '%tmdb.org%'
                OR cover_url LIKE '%igdb.com%' OR cover_url LIKE '%coverartarchive.org%'""", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM post_shelf WHERE cover_url LIKE '%tmdb.org%' OR cover_url LIKE '%coverartarchive.org%'""", Integer.class))
                .isZero();
        // Once done, there's nothing left to move.
        assertThat(catalogMove.moveAll()).isZero();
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
        search(me, "series", "thrones");
        add(me, body("kind", "series", "state", "finished", "source", "tvmaze", "sourceId", "82", "title", "Game of Thrones"));
        add(me, body("kind", "book", "state", "now", "title", "Grandma's Recipes", "byline", "Grandma"));
        Map<String, Object> secret = add(me, body("kind", "game", "state", "want", "title", "Secret", "onlyMe", true));

        // What my friend sees of my series: enough to add it to theirs.
        Map<String, Object> film = shelf(friend, me).stream().filter(i -> "series".equals(i.get("kind"))).findFirst().orElseThrow();
        assertThat(film).containsEntry("source", "tvmaze").containsEntry("sourceId", "82").containsKey("itemId");

        // Their copy is theirs (as Want to), with my item's cover; the catalogue isn't asked again.
        Map<String, Object> copied = add(friend, body("kind", "series", "state", "want", "copyOf", film.get("itemId")));
        assertThat(copied).containsEntry("title", "Game of Thrones").containsEntry("state", "want").containsEntry("source", "tvmaze")
                .containsEntry("sourceId", "82").containsEntry("onlyMe", false);
        assertThat(copied.get("itemId")).isNotEqualTo(film.get("itemId"));
        assertThat(coverAddress(copied.get("cover"))).isEqualTo("https://static.tvmaze.com/uploads/images/medium_portrait/498/1245274.jpg");
        // Adding it again moves theirs rather than adding a second.
        add(friend, body("kind", "series", "state", "now", "copyOf", film.get("itemId")));
        assertThat(shelf(friend, friend)).hasSize(1);
        assertThat(shelf(friend, friend).get(0)).containsEntry("state", "now");

        // Something I typed copies too.
        Map<String, Object> book = shelf(friend, me).stream().filter(i -> "book".equals(i.get("kind"))).findFirst().orElseThrow();
        assertThat(add(friend, body("kind", "book", "state", "want", "copyOf", book.get("itemId"), "onlyMe", true)))
                .containsEntry("title", "Grandma's Recipes").containsEntry("byline", "Grandma").containsEntry("onlyMe", true);

        // Not what I keep to myself, and nothing for someone I'm not connected with.
        assertThat(friend.status("POST", "/v1/shelf", body("kind", "game", "state", "want", "copyOf", secret.get("itemId")))).isEqualTo(404);
        assertThat(stranger.status("POST", "/v1/shelf", body("kind", "series", "state", "want", "copyOf", film.get("itemId")))).isEqualTo(404);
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
        assertThat(me.status("POST", "/v1/shelf", body("kind", "book", "state", "now", "source", "wikidata", "sourceId", "film:Q1",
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
