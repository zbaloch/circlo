package com.circlo.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.circlo.server.usage.UsageCounter;
import com.nimbusds.jose.util.JSONObjectUtils;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Anonymous usage counts (owner request 2026-11-29): the server tells NeatStats when someone did one of a short list of
 * things (posted, replied, opened the app, ...), as a path like /ios/posts/created, a time and a fixed user agent for
 * the platform. Never who, nothing from the request, no ids, no IP or real user agent; only successful actions; reads and background polling aren't counted.
 * Here a fake NeatStats on localhost receives them.
 */
class UsageCountsIT extends IntegrationTest {

    record Received(String method, String path, String authorization, String contentType, String body) {}

    static final List<Received> RECEIVED = new CopyOnWriteArrayList<>();
    static final HttpServer NEATSTATS = start();

    static HttpServer start() {
        try {
            HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            s.createContext("/", ex -> {
                RECEIVED.add(new Received(ex.getRequestMethod(), ex.getRequestURI().toString(),
                        ex.getRequestHeaders().getFirst("Authorization"), ex.getRequestHeaders().getFirst("Content-Type"),
                        new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8)));
                byte[] ok = "{\"http_response_code\":202}".getBytes(StandardCharsets.UTF_8);
                ex.sendResponseHeaders(202, ok.length);
                ex.getResponseBody().write(ok);
                ex.close();
            });
            s.start();
            return s;
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    @DynamicPropertySource
    static void neatstats(DynamicPropertyRegistry registry) {
        registry.add("circlo.usage.neatstats-key", () -> "test-key-not-secret");
        registry.add("circlo.usage.neatstats-site", () -> "usage.example.test");
        registry.add("circlo.usage.neatstats-url", () -> "http://127.0.0.1:" + NEATSTATS.getAddress().getPort());
    }

    @AfterAll
    void stop() {
        NEATSTATS.stop(0);
    }

    @Autowired
    UsageCounter usage;

    @BeforeEach
    void clear() {
        usage.flush();
        RECEIVED.clear();
    }

    /** Every view sent so far, in order. */
    @SuppressWarnings("unchecked")
    List<Map<String, Object>> views() throws Exception {
        usage.flush();
        return RECEIVED.stream().flatMap(r -> {
            try {
                return ((List<Map<String, Object>>) (List<?>) JSONObjectUtils.parse(r.body()).get("views")).stream();
            } catch (java.text.ParseException e) {
                throw new IllegalStateException(e);
            }
        }).toList();
    }

    List<String> paths() throws Exception {
        return views().stream().map(v -> (String) v.get("path")).toList();
    }

    @Test
    void countsActionsByPlatformAndNothingAboutAnyone() throws Exception {
        TestUser amna = user("us_amna");
        TestUser bilal = user("us_bilal");
        assertThat(amna.status("PUT", "/v1/devices/current", Map.of("kind", "ios"))).isEqualTo(200);
        assertThat(bilal.status("PUT", "/v1/devices/current", Map.of("kind", "web"))).isEqualTo(200);
        amna.befriend(bilal);
        String post = amna.post("secret words about Bilal", "everyone", List.of());
        assertThat(bilal.status("POST", "/v1/posts/" + post + "/replies", Map.of("text", "my private reply"))).isIn(200, 201);
        assertThat(bilal.status("PUT", "/v1/posts/" + post + "/like", null)).isIn(200, 204);

        List<Map<String, Object>> views = views();
        String ios = "Mozilla/5.0 (iPhone; CPU iPhone OS like Mac OS X) Circlo iOS app";
        String web = "Mozilla/5.0 (Web) Circlo web app";
        // The platform is a fixed user agent, never the request's own (this client sends Java's); account actions have none.
        assertThat(views).extracting(v -> v.get("path") + " " + v.get("user_agent")).containsExactly(
                "/account/created null", "/account/created null",
                "/ios/app/opened " + ios, "/web/app/opened " + web,
                "/web/friends/invite-used " + web, "/web/friends/requested " + web, "/ios/friends/connected " + ios,
                "/ios/posts/created " + ios, "/web/posts/replied " + web, "/web/posts/liked " + web);
        // Only those and when: no IP, referrer, country or anything else.
        assertThat(views).allSatisfy(v -> {
            assertThat(v.keySet()).isSubsetOf("path", "time", "user_agent");
            assertThat(((Number) v.get("time")).longValue()).isCloseTo(System.currentTimeMillis() / 1000, org.assertj.core.data.Offset.offset(120L));
        });

        Received r = RECEIVED.get(0);
        assertThat(r.method()).isEqualTo("POST");
        assertThat(r.path()).isEqualTo("/api/v1/sites/usage.example.test/views");
        assertThat(r.authorization()).isEqualTo("Bearer test-key-not-secret");
        assertThat(r.contentType()).startsWith("application/json");
        String all = String.join("\n", RECEIVED.stream().map(Received::body).toList());
        for (String never : List.of("us_amna", "us_bilal", "secret", "private", post,
                amna.userId.toString(), bilal.userId.toString(), amna.deviceId.toString(), bilal.deviceId.toString())) {
            assertThat(all).doesNotContain(never);
        }
    }

    @Test
    void readsFailuresAndUnlistedCallsAreNotCounted() throws Exception {
        TestUser chen = user("us_chen");
        views(); // the sign-up
        RECEIVED.clear();

        chen.get("/v1/feed");
        chen.call("GET", "/v1/me", null);
        assertThat(chen.status("PUT", "/v1/devices/current", Map.of("kind", "toaster"))).isEqualTo(400);
        assertThat(chen.status("POST", "/v1/posts", Map.of("text", "", "audience", Map.of("kind", "everyone", "circles", List.of()))))
                .isEqualTo(400);
        assertThat(chen.status("PUT", "/v1/me/notifications", Map.of("digestHour", 18))).isEqualTo(200);
        assertThat(call("POST", "/v1/posts", Map.of("text", "signed out"), null).getStatusCode().value()).isEqualTo(401);
        // A password that's wrong signs nobody in.
        assertThat(chen.login("us_chen", "wrong password").getStatusCode().value()).isEqualTo(401);

        assertThat(views()).isEmpty();
        assertThat(RECEIVED).isEmpty(); // nothing to send, so no request at all
    }

    @Test
    void appsThatNeverSaidWhichKindAreCountedWithoutAPlatform() throws Exception {
        TestUser dana = user("us_dana");
        dana.post("hello", "everyone", List.of());
        List<Map<String, Object>> views = views();
        assertThat(views).extracting(v -> v.get("path")).containsExactly("/account/created", "/unknown/posts/created");
        assertThat(views).allSatisfy(v -> assertThat(v).doesNotContainKey("user_agent"));
    }

    @Autowired
    org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping mappings;

    /** A renamed endpoint would silently stop being counted. */
    @Test
    void everyCountedRouteExists() {
        java.util.Set<String> routes = new java.util.HashSet<>();
        mappings.getHandlerMethods().keySet().forEach(info -> info.getMethodsCondition().getMethods().forEach(m ->
                info.getPatternValues().forEach(p -> routes.add(m.name() + " " + p))));
        assertThat(routes).containsAll(com.circlo.server.usage.UsageActions.ROUTES.keySet());
    }

    @Test
    void signingInIsCountedOnceItSucceeds() throws Exception {
        TestUser eli = user("us_eli");
        views();
        RECEIVED.clear();
        eli.loginAgain();
        assertThat(paths()).containsExactly("/account/signed-in");
    }
}
