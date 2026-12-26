package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.circlo.server.shelf.ShelfCatalogMove;
import com.circlo.server.web.Ids;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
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
 * Shelf with TMDB's and IGDB's keys (owner 2026-12-26: "put igdb and tmdb back for now", for their posters while Circlo
 * takes no money). ShelfIT has it without keys, when films and games come from Wikidata. Both catalogues, Twitch's
 * tokens and Wikidata are served here by a local web server, which refuses anyone without the right key.
 */
class ShelfPostersIT extends IntegrationTest {

    private static final HttpServer CATALOGS;

    static {
        try {
            CATALOGS = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
        CATALOGS.createContext("/", ex -> {
            String path = ex.getRequestURI().getPath();
            String auth = String.valueOf(ex.getRequestHeaders().getFirst("Authorization"));
            String asked = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            String query = ex.getRequestURI().getRawQuery() == null ? "" : URLDecoder.decode(ex.getRequestURI().getRawQuery(), StandardCharsets.UTF_8);
            String body = null;
            if (path.equals("/oauth2/token") && query.contains("client_id=test-id") && query.contains("client_secret=test-secret")) {
                body = "{\"access_token\": \"twitch-token\", \"expires_in\": 5000}";
            } else if (path.startsWith("/3/") && auth.equals("Bearer test-tmdb")) {
                body = tmdb(path, query);
            } else if (path.equals("/v4/games") && auth.equals("Bearer twitch-token") && "test-id".equals(ex.getRequestHeaders().getFirst("Client-ID"))) {
                body = igdb(asked);
            } else if (path.equals("/sparql")) {
                body = sparql(query);
            }
            if (body == null) {
                ex.sendResponseHeaders(401, -1);
                ex.close();
                return;
            }
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(200, bytes.length);
            ex.getResponseBody().write(bytes);
            ex.close();
        });
        CATALOGS.start();
    }

    @DynamicPropertySource
    static void catalogs(DynamicPropertyRegistry registry) {
        String base = "http://127.0.0.1:" + CATALOGS.getAddress().getPort();
        for (String name : List.of("open-library-url", "tvmaze-url", "wikidata-url", "wikidata-query-url", "commons-url", "tmdb-url", "igdb-url", "twitch-url")) {
            registry.add("circlo.shelf." + name, () -> base);
        }
        registry.add("circlo.shelf.tmdb-token", () -> "test-tmdb");
        registry.add("circlo.shelf.igdb-client-id", () -> "test-id");
        registry.add("circlo.shelf.igdb-client-secret", () -> "test-secret");
    }

    private static final String LOBSTER = "\"id\": 254320, \"title\": \"The Lobster\", \"release_date\": \"2015-10-15\", \"poster_path\": \"/lobster.jpg\"";
    private static final String MINIMALISTS = "\"id\": 777, \"title\": \"The Minimalists: Less Is Now\", \"release_date\": \"2021-01-01\", \"poster_path\": \"/less.jpg\"";

    private static String tmdb(String path, String query) {
        return switch (path) {
            case "/3/search/movie" -> "{\"results\": [" + (query.contains("obster") ? "{" + LOBSTER + "}" : query.contains("inimalists") ? "{" + MINIMALISTS + "}" : "") + "]}";
            case "/3/movie/254320" -> "{" + LOBSTER + ", \"imdb_id\": \"tt3464902\", \"vote_average\": 7.0, \"vote_count\": 6000,"
                    + " \"release_dates\": {\"results\": [{\"iso_3166_1\": \"GB\", \"release_dates\": [{\"certification\": \"15\", \"type\": 3}]}]}}";
            default -> null;
        };
    }

    private static String igdb(String asked) {
        if (asked.contains("fields slug") && asked.contains("where id = 1331")) {
            return "[{\"id\": 1331, \"slug\": \"limbo\"}]";
        }
        return asked.contains("slug = \"limbo\"") || asked.contains("search \"limbo\"") ? """
                [{"id": 1331, "name": "Limbo", "first_release_date": 1279670400, "cover": {"image_id": "co1qrs"},
                  "involved_companies": [{"developer": false, "company": {"name": "Microsoft"}}, {"developer": true, "company": {"name": "Playdead"}}]}]""" : "[]";
    }

    private static String sparql(String query) {
        if (query.contains("wdt:P4947 ?mark")) {
            return """
                    {"results": {"bindings": [{"item": {"value": "http://www.wikidata.org/entity/Q16970789"}, "mark": {"value": "254320"}}]}}""";
        }
        if (query.contains("wdt:P5794 ?mark")) {
            return """
                    {"results": {"bindings": [{"item": {"value": "http://www.wikidata.org/entity/Q1257444"}, "mark": {"value": "limbo"}}]}}""";
        }
        if (query.contains("\"tt3464902\"")) {
            return """
                    {"results": {"bindings": [
                      {"country": {"value": "GB"}, "rating": {"value": "18", "xml:lang": "en"}},
                      {"country": {"value": "US"}, "rating": {"value": "R", "xml:lang": "en"}},
                      {"score": {"value": "7.1/10"}, "by": {"value": "http://www.wikidata.org/entity/Q37312"}, "n": {"value": "300000"}}]}}""";
        }
        if (query.contains("wdt:P5794 \"limbo\"")) {
            return """
                    {"results": {"bindings": [
                      {"country": {"value": "GB"}, "rating": {"value": "PEGI 18", "xml:lang": "en"}},
                      {"score": {"value": "88/100"}, "by": {"value": "http://www.wikidata.org/entity/Q150248"}, "n": {"value": "50"}}]}}""";
        }
        return "{\"results\": {\"bindings\": []}}";
    }

    @AfterAll
    void stopCatalogs() {
        CATALOGS.stop(0);
    }

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private ShelfCatalogMove catalogMove;

    // ---------- helpers ----------

    private static Map<String, Object> facts(TestUser u, String query) {
        ResponseEntity<Map<String, Object>> res = u.call("GET", "/v1/shelf/facts?" + query, null);
        assertThat(res.getStatusCode().value()).isEqualTo(200);
        return res.getBody();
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

    @SuppressWarnings("unchecked")
    private static Map<String, Object> first(TestUser u, String kind, String q) {
        ResponseEntity<Map<String, Object>> r = u.call("GET", "/v1/shelf/search?kind=" + kind + "&q=" + q, null);
        assertThat(r.getBody()).containsEntry("searchable", true);
        return ((List<Map<String, Object>>) r.getBody().get("results")).get(0);
    }

    /** Makes a typed item what it was before 2026-12-26: Wikidata's, or left as typed because Wikidata didn't have it. */
    private void before(Object itemId, String source, String sourceId) {
        jdbc.update("UPDATE shelf_items SET source = ?, source_id = ?, created_at = '2026-12-01' WHERE id = ?", source, sourceId,
                Ids.bytes(UUID.fromString((String) itemId)));
    }

    // ---------- tests ----------

    @Test
    void filmsAndGamesAreFoundWithTheirPosters() {
        TestUser me = user("sp_search");
        Map<String, Object> film = first(me, "film", "lobster");
        assertThat(film).containsEntry("source", "tmdb").containsEntry("sourceId", "movie:254320").containsEntry("year", 2015);
        assertThat(coverAddress(film.get("cover"))).isEqualTo("https://image.tmdb.org/t/p/w342/lobster.jpg");
        Map<String, Object> game = first(me, "game", "limbo");
        assertThat(game).containsEntry("source", "igdb").containsEntry("sourceId", "1331").containsEntry("byline", "Playdead").containsEntry("year", 2010);
        assertThat(coverAddress(game.get("cover"))).isEqualTo("https://images.igdb.com/igdb/image/upload/t_cover_big/co1qrs.jpg");

        // Added to my Shelf with the poster the catalogue gave.
        Map<String, Object> mine = add(me, body("kind", "film", "state", "want", "source", "tmdb", "sourceId", "movie:254320", "title", "The Lobster"));
        assertThat(coverAddress(mine.get("cover"))).isEqualTo("https://image.tmdb.org/t/p/w342/lobster.jpg");
    }

    @Test
    void factsComeFromTmdbAndWikidata() {
        TestUser me = user("sp_facts");
        // TMDB's rating where it has one, Wikidata's elsewhere. score is what 1.4.1 reads; IMDb's is in scores.
        Map<String, Object> film = facts(me, "source=tmdb&sourceId=movie:254320&country=GB");
        assertThat(film).containsEntry("ageRating", "15").containsEntry("ratingCountry", "GB");
        assertThat(String.valueOf(film.get("score"))).contains("source=tmdb").contains("value=7.0");
        assertThat(String.valueOf(film.get("scores"))).contains("source=imdb").contains("value=7.1");
        assertThat(facts(me, "source=tmdb&sourceId=movie:254320&country=FR")).containsEntry("ageRating", "R").containsEntry("ratingCountry", "US");
        Map<String, Object> game = facts(me, "source=igdb&sourceId=1331&country=GB");
        assertThat(game).containsEntry("ageRating", "PEGI 18").containsEntry("score", null);
        assertThat(String.valueOf(game.get("scores"))).contains("source=metacritic");
        // A film TMDB doesn't know: nothing, not an error.
        assertThat(facts(me, "source=tmdb&sourceId=movie:1&country=GB")).containsEntry("ageRating", null);
        assertThat(me.status("GET", "/v1/shelf/facts?source=tmdb&sourceId=tv:1", null)).isEqualTo(400);
    }

    @Test
    void whatWentToWikidataComesBackWithItsPoster() {
        TestUser me = user("sp_back");
        TestUser friend = user("sp_back_friend");
        me.befriend(friend);
        Object film = add(me, body("kind", "film", "state", "want", "title", "The Lobster", "byline", "Yorgos Lanthimos", "year", 2015)).get("itemId");
        before(film, "wikidata", "film:Q16970789");
        Object game = add(me, body("kind", "game", "state", "finished", "title", "Limbo", "byline", "Playdead", "year", 2010)).get("itemId");
        before(game, "wikidata", "game:Q1257444");
        // Wikidata didn't have it: left as typed. Found by the same title and year.
        Object typed = add(me, body("kind", "film", "state", "want", "title", "The Minimalists: Less Is Now", "year", 2021)).get("itemId");
        before(typed, null, null);
        // Another year is another film; no year is anyone's guess; one with my own photo is mine.
        Object otherYear = add(me, body("kind", "film", "state", "want", "title", "The Lobster", "year", 1999)).get("itemId");
        before(otherYear, null, null);
        Object noYear = add(me, body("kind", "game", "state", "want", "title", "Limbo")).get("itemId");
        before(noYear, null, null);
        Object photo = add(friend, body("kind", "film", "state", "want", "title", "The Lobster", "year", 2015)).get("itemId");
        before(photo, "wikidata", "film:Q16970789");
        jdbc.update("UPDATE shelf_items SET photo_key = ? WHERE id = ?", "a".repeat(64), Ids.bytes(UUID.fromString((String) photo)));
        // Typed since: never touched.
        Object today = add(friend, body("kind", "game", "state", "want", "title", "Limbo", "year", 2010)).get("itemId");
        String post = postAbout(me, "Odd and lovely", body("itemId", film, "state", "want"), "everyone", List.of());

        assertThat(catalogMove.moveAll()).isZero(); // nothing leaves TMDB or IGDB while they're in use
        assertThat(catalogMove.bringBack()).isPositive();

        Map<Object, Map<String, Object>> mine = new HashMap<>();
        shelf(me, me).forEach(i -> mine.put(i.get("itemId"), i));
        assertThat(mine.get(film)).containsEntry("source", "tmdb").containsEntry("sourceId", "movie:254320").containsEntry("byline", "Yorgos Lanthimos")
                .containsEntry("state", "want");
        assertThat(coverAddress(mine.get(film).get("cover"))).isEqualTo("https://image.tmdb.org/t/p/w342/lobster.jpg");
        assertThat(mine.get(game)).containsEntry("source", "igdb").containsEntry("sourceId", "1331").containsEntry("state", "finished");
        assertThat(coverAddress(mine.get(game).get("cover"))).endsWith("/co1qrs.jpg");
        assertThat(mine.get(typed)).containsEntry("source", "tmdb").containsEntry("sourceId", "movie:777");
        assertThat(coverAddress(mine.get(typed).get("cover"))).endsWith("/less.jpg");
        assertThat(mine.get(otherYear)).containsEntry("source", null).containsEntry("cover", null).containsEntry("year", 1999);
        assertThat(mine.get(noYear)).containsEntry("source", null).containsEntry("cover", null);
        assertThat(jdbc.queryForMap("SELECT source, cover_url, photo_key FROM shelf_items WHERE id = ?", (Object) Ids.bytes(UUID.fromString((String) photo))))
                .containsEntry("source", "tmdb").containsEntry("cover_url", null).containsEntry("photo_key", "a".repeat(64));
        assertThat(jdbc.queryForMap("SELECT source, cover_url FROM shelf_items WHERE id = ?", (Object) Ids.bytes(UUID.fromString((String) today))))
                .containsEntry("source", null).containsEntry("cover_url", null);

        // The post about it has the poster too, and there's nothing left to do.
        @SuppressWarnings("unchecked")
        Map<String, Object> card = (Map<String, Object>) newApp(friend, "GET", "/v1/posts/" + post, null).getBody().get("shelf");
        assertThat(coverAddress(card.get("cover"))).isEqualTo("https://image.tmdb.org/t/p/w342/lobster.jpg");
        assertThat(catalogMove.bringBack()).isZero();
        assertThat(catalogMove.moveAll()).isZero();
    }
}
